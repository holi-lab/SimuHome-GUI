"""FastAPI application factory for the simulator service."""

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .routes import get_home, router
from .virtual_home import router as virtual_home_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):  # pylint: disable=unused-argument
    """Manage the simulator lifecycle when the API starts and stops."""

    get_home().start_simulation()
    logger.info("SmartHome simulation started")
    try:
        yield
    finally:
        get_home().stop_simulation()
        logger.info("SmartHome simulation stopped")


def create_app() -> FastAPI:
    """Instantiate and configure the FastAPI application."""

    application = FastAPI(
        title="Virtual Smart Home", version="1.0.0", lifespan=lifespan
    )
    application.include_router(router)
    application.include_router(virtual_home_router)

    art_runtime = Path(__file__).parents[3] / "assets" / "tiled" / "runtime"
    if art_runtime.is_dir():
        application.mount(
            "/virtual-home-assets",
            StaticFiles(directory=art_runtime),
            name="virtual-home-assets",
        )

    frontend_dist = Path(__file__).parents[2] / "virtual_home" / "frontend" / "dist"
    if frontend_dist.is_dir():
        application.mount(
            "/virtual-home",
            StaticFiles(directory=frontend_dist, html=True),
            name="virtual-home",
        )
    return application


app = create_app()


def main() -> None:
    """Entry point used by ``python -m src.simulator.api.app``."""

    import uvicorn

    port = int(os.getenv("SERVER_PORT", "8000"))
    uvicorn.run("src.simulator.api.app:app", host="0.0.0.0", port=port, reload=False)


if __name__ == "__main__":
    main()
