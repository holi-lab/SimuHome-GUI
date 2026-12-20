# SimuHome backend integration

The GUI runs against a dedicated SimuHome simulator checkout. The patch in
`simuhome-main.patch` targets public SimuHome commit
`83d28837b69f0cbf1bc02ed5334cb8b561a9d54d`. Use the installation commands in the
[main README](../README.md) to apply the patch and copy `backend/src/` into the
simulator's `src/` directory.

## Scope

| Component | Responsibility |
| --- | --- |
| `src/simulator/api/virtual_home.py` | GUI scene, live state and SSE, environment updates, virtual time, laundry workflow, security alerts and optional conversation |
| `src/simulator/api/app.py` | Mount the GUI API and static resources |
| `src/virtual_home/tiled_import.py` | Convert the authorized Tiled example map into the original scene |
| `src/virtual_home/build_art_atlas.py` | Generate local browser assets from licensed archives |
| `src/virtual_home/agent_prompt.py` | Existing GUI-specific system prompt |
| `simuhome-main.patch` | Core GUI queue operations, three additional explicit device types and optional ReAct history and prompt |

The patch preserves the public default 17-type benchmark catalog. Smart plugs,
door locks and ovens can be created explicitly for the original GUI map.
The public `/api/home/state` schema, benchmark data, evaluation scripts and
ReAct default prompt are retained. GUI-only state is exposed on its own API.

## Local resources

The original map and art files are excluded from this repository. Use a map
that you have permission to use and the graphics archives you have licensed.
The existing renderer expects the authored four-room example in Tiled JSON
format, with `Rooms`, `Devices`, and `Character` object layers and the tile
references consumed by `tiled_import.py` and `build_art_atlas.py`.

Place these files in the SimuHome simulator checkout:

```text
assets/
  tiled/
    example_home.tmj
  modern/
    moderninteriors-win.zip
    Modern_Office_Revamped_v1.2.zip
```

Run `uv run python -m src.virtual_home.build_art_atlas` from the simulator root.
The script uses `ffmpeg` and generates `assets/tiled/runtime/` locally. Artwork
by [LimeZu](https://limezu.itch.io/). The local art-pack licenses prohibit
redistribution and the Modern Interiors license requires credit. The original
map's redistribution permission remains to be confirmed. Git ignores these
local resources after the patch is applied.

## Verification

The backend patch was applied successfully to a fresh public checkout, and
`uv sync --locked` succeeded with a newly created Python environment. The existing
frontend compiled with the updated dependency lockfile and was exercised in
Chromium against the patched public simulator with the local map and locally installed artwork available. Verified the original four-room, 15-device layout, room
updates (27 °C and 61% relative humidity), environmental history and JSON export,
washer completion and its scheduled light action, smart-plug power control,
and simulated door-lock security alerts. The prior public `/api/home/state`
response schema remained available. Browser page errors: none.

The two existing simulator time-advance parity tests passed on both the public
baseline and patched backend using six present benchmark samples (the tests'
hard-coded fixture names include files absent from the public data; the sample
lists were overridden during the test invocation). The evaluation dataset and
test sources were unchanged.

With a locally configured OpenAI-compatible model endpoint, the GUI API also
executed a natural-language AC power command, a follow-up compound request
(cooling mode, 25 °C and light brightness 35%), and a timed light-off request.
The respective power, thermostat, brightness and scheduled workflow states
were confirmed in the simulator. No model credentials or conversation logs are
included in this repository.
