"""Virtual-home layout and server-sent event endpoints."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from src.simulator.api.responses import ResponseBuilder
from src.simulator.domain.result import Result
from src.virtual_home.tiled_import import convert

from .routes import _queue_api, _result_or_raise, get_home

router = APIRouter(prefix="/api/virtual-home", tags=["virtual-home"])
logger = logging.getLogger(__name__)
EXAMPLE_MAP = Path(__file__).parents[3] / "assets" / "tiled" / "example_home.tmj"


class ClockSettings(BaseModel):
    paused: bool
    speed: Literal[1, 2, 5, 10]


class RoomEnvironment(BaseModel):
    temperature: int = Field(ge=-4000, le=6000)
    humidity: int = Field(ge=0, le=10000)


class SecurityAlert(BaseModel):
    active: bool


class LaundryWorkflow(BaseModel):
    washer_id: str
    light_id: str


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class AgentRequest(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    room: str | None = Field(default=None, max_length=100)
    history: list[ChatTurn] = Field(default_factory=list, max_length=12)


@router.get("/agent")
def get_agent_config() -> dict[str, Any]:
    model = os.getenv("SIMUHOME_GUI_AGENT_MODEL")
    return ResponseBuilder.from_result(Result.ok({
        "model": model if os.getenv("SIMUHOME_GUI_AGENT_BASE_URL") else None,
    }))


@router.post("/agent")
def run_agent(payload: AgentRequest, request: Request) -> dict[str, Any]:
    model = os.getenv("SIMUHOME_GUI_AGENT_MODEL")
    api_base = os.getenv("SIMUHOME_GUI_AGENT_BASE_URL")
    if not model or not api_base:
        raise HTTPException(503, "No model is configured for the virtual home.")

    from src.agents.providers.openai_provider import OpenAIChatProvider
    from src.agents.strategies.base import AgentExecutionError
    from src.agents.strategies.react_agent import ReActAgent, ReActConfig
    from src.agents.tools import ToolConfig, get_tool_config, set_tool_config
    from src.agents.types import ChatMessage
    from src.virtual_home.agent_prompt import VIRTUAL_HOME_SYSTEM_PROMPT

    port = request.scope["server"][1]
    simulator_url = os.getenv("SIMUHOME_GUI_SIMULATOR_URL", f"http://127.0.0.1:{port}/api")
    previous = get_tool_config()
    set_tool_config(ToolConfig(base_url=simulator_url))
    try:
        provider = OpenAIChatProvider(
            model=model, api_base=api_base, api_key=os.getenv("SIMUHOME_GUI_AGENT_API_KEY") or "local",
            temperature=float(os.getenv("SIMUHOME_GUI_AGENT_TEMPERATURE", "0")),
            timeout=30, max_retries=1,
        )
        agent = ReActAgent(provider, config=ReActConfig(
            max_steps=16, max_workflow_polls=1
        ))
        clock = _result_or_raise(_queue_api("get_current_time"))
        result = agent.run(
            payload.query,
            user_location=payload.room,
            current_time=clock["data"]["now"],
            history=[ChatMessage(turn.role, turn.content) for turn in payload.history],
            system_prompt=VIRTUAL_HOME_SYSTEM_PROMPT,
        )
    except AgentExecutionError as error:
        partial = getattr(error, "partial_result", None)
        tools = [call.tool for call in partial.tool_calls] if partial else []
        cause = error.__cause__
        logger.warning(
            "Virtual home request incomplete (cause: %s, tools: %s)",
            type(cause).__name__ if cause else type(error).__name__, tools,
        )
        if tools:
            detail = "The assistant stopped before finishing. Check the home's current state before retrying."
        elif cause is not None:
            detail = "The model did not return a usable response. Try again."
        else:
            detail = "The assistant stopped before finishing. Try a more specific request."
        raise HTTPException(502, detail) from None
    except HTTPException:
        raise
    except Exception as error:
        logger.error("Virtual home request failed (%s)", type(error).__name__)
        raise HTTPException(500, "The virtual home could not complete the request.") from None
    finally:
        set_tool_config(previous)
    return ResponseBuilder.from_result(Result.ok({
        "answer": result.final_answer,
        "tools": [call.to_dict() for call in result.tool_calls],
    }))


@router.post("/laundry-workflow")
def schedule_laundry_workflow(payload: LaundryWorkflow) -> dict[str, Any]:
    return _result_or_raise(_queue_api("schedule_laundry_completion", **payload.model_dump()))


@router.post("/clock")
def set_clock(settings: ClockSettings) -> dict[str, Any]:
    return _result_or_raise(_queue_api("set_clock", **settings.model_dump()))


@router.put("/rooms/{room_id}/environment")
def set_room_environment(room_id: str, environment: RoomEnvironment) -> dict[str, Any]:
    return _result_or_raise(_queue_api(
        "set_room_environment", room_id=room_id, state=environment.model_dump()
    ))


@router.put("/devices/{device_id}/security-alert")
def set_security_alert(device_id: str, alert: SecurityAlert) -> dict[str, Any]:
    return _result_or_raise(_queue_api(
        "set_security_alert", device_id=device_id, active=alert.active
    ))


@router.get("/state")
def get_virtual_home_state() -> dict[str, Any]:
    current_home = get_home()
    if current_home.is_running:
        return _result_or_raise(current_home.queue_api("get_virtual_home_state"))
    return ResponseBuilder.from_result(current_home._get_virtual_home_state())


def _snapshot() -> dict[str, Any]:
    try:
        return get_virtual_home_state()["data"]
    except HTTPException as error:
        return {"error": error.detail}


def encode_sse(snapshot: dict[str, Any]) -> str:
    """Encode a home snapshot as one SSE event."""

    event_id = snapshot.get("current_tick", 0)
    payload = json.dumps(
        jsonable_encoder(snapshot), separators=(",", ":"), ensure_ascii=False
    )
    return f"id: {event_id}\nevent: home-state\ndata: {payload}\n\n"


@router.get("/scene")
def get_virtual_home_scene() -> dict[str, Any]:
    """Return the canonical demo layout consumed by the browser renderer."""

    scene, skipped = convert(EXAMPLE_MAP)
    return ResponseBuilder.from_result(
        Result.ok({"scene": scene, "skipped": skipped})
    )


@router.get("/events")
async def stream_virtual_home_state() -> StreamingResponse:
    """Push current simulator state to the GUI over a reconnecting SSE stream."""

    async def events():
        yield "retry: 1500\n\n"
        while True:
            snapshot = await asyncio.to_thread(_snapshot)
            yield encode_sse(snapshot)
            await asyncio.sleep(0.5)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
