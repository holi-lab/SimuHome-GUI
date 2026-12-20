# SimuHome backend integration

The files under `src/` are the existing GUI-specific Python integration sources,
with their original relative paths in the simulator repository. This directory
is provided for integration review. It is not a standalone simulator.

The public SimuHome baseline reviewed for this extraction was
`83d28837b69f0cbf1bc02ed5334cb8b561a9d54d`. The working GUI was implemented against
an extended simulator. Installing these Python files alone on the public baseline
is insufficient, because core device and state APIs differ.

The backend integration required to run the original interface includes:

| Component | Responsibility |
| --- | --- |
| `src/simulator/api/virtual_home.py` | GUI scene, live state and SSE, environment updates, virtual time, laundry workflow and optional conversation endpoints |
| `src/simulator/api/app.py` | Mount the GUI API and static resources |
| `src/virtual_home/tiled_import.py` | Convert an authorized `assets/tiled/example_home.tmj` into the scene |
| `src/virtual_home/build_art_atlas.py` | Generate local browser assets from licensed archives (requires `ffmpeg`) |
| Existing simulator `routes.py` and `domain/home.py` | Compatible queued API responses and the additional GUI operations |
| Extended device catalog and washer state | Smart plugs, door locks, ovens, laundry completion tracking, and the associated clusters |
| Existing ReAct model integration | Optional natural-language commands with conversation history |

Changes to the last three components are mixed with other research work in the
source simulator. They require separate review and integration with the public
SimuHome baseline. They have not been copied into this GUI repository.

The original map is at `assets/tiled/example_home.tmj` in the simulator root.
The art generator expects authorized local copies of `moderninteriors-win.zip`
and `Modern_Office_Revamped_v1.2.zip` under `assets/modern/` there. Run
`uv run python -m src.virtual_home.build_art_atlas` from the compatible simulator
root to generate the runtime assets. The GUI's original source and rendering
logic are retained; copyrighted asset files and the map are withheld from the
extraction pending review.

## Public backend compatibility review

The existing GUI uses three device types absent from the public baseline's
17-type catalog: `smart_plug`, `door_lock`, and `oven`. These occur in the
4-room, 15-device demo and are necessary to load the original map. The existing
public ReAct agent accepts neither the GUI's conversation history argument
nor its `virtual_home` prompt version. Manual device operations depend on
GUI-specific API queue messages and workflow details in `Home`.

The complete simulator-side dependency review therefore includes the following
files in addition to the GUI-specific files already extracted. Existing
benchmark data, evaluation scripts and default agent behavior need to remain
compatible when these changes are integrated.

- `src/simulator/domain/home.py`, `src/simulator/api/routes.py`,
  `src/simulator/domain/devices/laundry_washer.py`
- `src/simulator/application/device_factory.py`,
  `src/simulator/domain/devices/{smart_plug,door_lock,oven}.py`,
  `src/simulator/domain/clusters/{door_lock,oven_mode,oven_cavity_operational_state,onoff}.py`
- Optional agent connection: `src/agents/strategies/react_agent.py`,
  `src/agents/providers/openai_provider.py`, `src/agents/tools.py`,
  `src/agents/control_verification.py`, and `prompts/agents/react*.py`.
  Review these files for experimental prompt and evaluation changes before porting.

The original map in the source work is derived from an earlier IITP smart-home
Tiled layout. Its ownership and redistribution permission have not been
confirmed. The demo source itself has no replacement scene bundled in this
repository.

## Local verification

The extracted frontend was installed and built successfully with its updated
lockfile. A Chromium session connected it via Vite's proxy to the existing
extended simulator and verified the original four-room, 15-device scene, room
updates (27 °C and 61% relative humidity), environmental history (including JSON
export), and the laundry-triggered light action from pending to completed.
No browser page errors occurred. The optional model endpoint and a run against
the unmodified public SimuHome baseline were not verified.
