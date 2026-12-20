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
