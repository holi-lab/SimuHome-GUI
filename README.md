# SimuHome-GUI

A 2D virtual smart-home interface for [SimuHome](https://github.com/holi-lab/SimuHome).

![SimuHome-GUI running with the original four-room layout](docs/preview.png)

*Live simulator preview. Tile and character artwork by [LimeZu](https://limezu.itch.io/).*

The interface visualizes the simulated home, its devices, room conditions, and
virtual time. It supports manual device control, optional model-driven
conversation, scheduled actions, and activity history with JSON export.

## Installation

Requirements: Python 3.13+, `uv`, Node.js 22.12+ (or 20.19+), `ffmpeg`, and
an authorized Tiled map and licensed artwork for the original scene.

Set up the simulator from the supported public SimuHome commit and apply the
included backend patch in a dedicated checkout:

```bash
git clone https://github.com/holi-lab/SimuHome-GUI.git
git clone https://github.com/holi-lab/SimuHome.git
cd SimuHome
git switch --detach 83d28837b69f0cbf1bc02ed5334cb8b561a9d54d
git apply --check ../SimuHome-GUI/backend/simuhome-main.patch
git apply ../SimuHome-GUI/backend/simuhome-main.patch
cp -R ../SimuHome-GUI/backend/src/. src/
uv sync --locked
```

Provide the locally licensed art archives and an authorized map as described
in [backend integration](backend/README.md). From the simulator root:

```bash
uv run python -m src.virtual_home.build_art_atlas
uv run python -m uvicorn src.simulator.api.app:app --host 127.0.0.1 --port 8000
```

In a separate terminal, start the GUI from the SimuHome-GUI repository:

```bash
cd frontend
npm ci
npm run dev
```

Open [http://127.0.0.1:5173/virtual-home/](http://127.0.0.1:5173/virtual-home/).
The frontend proxies API and art requests to the simulator on port 8000.
Use a dedicated simulator instance because opening or resetting the demo can
initialize or change the connected simulator's home state.

To serve a production frontend, run `npm run build` inside `frontend/`, then
copy its `dist/` directory into `src/virtual_home/frontend/dist/` of the simulator
checkout before starting the simulator. Open `/virtual-home/` on port 8000.

## Use the interface

- Load the demo home and select a device to inspect or control it.
- Open **Rooms** to view or update room temperature and humidity.
- Open **Setup** to choose initial conditions, set the virtual clock, or run
  the laundry-and-lights scenario. **Activity** displays pending and completed
  actions, recent room readings and device changes.
- With a configured model, use **Conversation** to request actions such as
  `Turn on the living room air conditioner` or `Turn off the living room light in five minutes`.

Model settings belong on the simulator server. Use an OpenAI-compatible endpoint
with structured JSON support. Set `SIMUHOME_GUI_AGENT_BASE_URL`,
`SIMUHOME_GUI_AGENT_MODEL`, and, if needed, `SIMUHOME_GUI_AGENT_API_KEY` in the
server environment. Set `SIMUHOME_GUI_AGENT_TEMPERATURE` if your model requires
a particular temperature (the default is `0`). Do not put credentials in this
frontend.

## Assets and licensing

The original implementation uses LimeZu Modern Interiors and Modern Office art.
The licenses included in the local art packs prohibit redistribution of the
assets. Modern Interiors requires credit. Artwork by [LimeZu](https://limezu.itch.io/).
Use your own licensed copies of the archives to generate the runtime assets.
The existing Tiled map is also withheld pending authorization from its authors.
An authorized map and its artwork must be available on the simulator server
for the original scene to render.

The source and asset license scope needs to be confirmed by the maintainers
before publication. The linked SimuHome repository declares CC BY-NC-ND 4.0;
this snapshot does not assign that license to new source or third-party art.
