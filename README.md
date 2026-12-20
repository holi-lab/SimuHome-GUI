# SimuHome-GUI

[![License: CC BY-NC-ND 4.0](https://img.shields.io/badge/License-CC%20BY--NC--ND%204.0-lightgrey.svg)](LICENSE)

An interactive 2D virtual smart-home interface for [SimuHome](https://github.com/holi-lab/SimuHome), a temporal- and environment-aware simulator and benchmark for smart-home LLM agents.

![SimuHome-GUI running with the original four-room layout](docs/preview.png)

*Live simulator preview. Tile and character artwork by [LimeZu](https://limezu.itch.io/).*

## Features

- Interactive 2D floor plan with a movable resident and live device states.
- Device inspection, manual control, and configurable device placement.
- Room-level temperature, humidity, illuminance, and air-quality readings.
- Virtual clock control, scheduled actions, and appliance-completion scenarios.
- Optional natural-language control through an OpenAI-compatible model.
- Activity history, observed state changes, and JSON export.

The GUI connects to the simulator through HTTP APIs and server-sent events (SSE). Device state and environmental transitions are computed by SimuHome.

## Quick start

> [!NOTE]
> This repository provides the GUI and a backend compatibility patch. The original Tiled map and licensed artwork are supplied locally. An authorized compatible map and its artwork are required to render the original scene. See [assets and licensing](#assets-and-licensing).

### 1. Prerequisites

- Python 3.13+ and [uv](https://docs.astral.sh/uv/)
- Node.js 22.12+ (or 20.19+) and npm
- `ffmpeg` for generating the browser art atlas
- Git and authorized local copies of the Tiled map and artwork

### 2. Install the simulator

Clone the two repositories into the same parent directory and use the supported SimuHome revision. Apply the included patch in a dedicated simulator checkout.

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

### 3. Prepare the scene and start the simulator

Obtain the licensed [Modern Interiors](https://limezu.itch.io/moderninteriors) and [Modern Office](https://limezu.itch.io/modernoffice) archives, and an authorized compatible Tiled map. Place the files in the `SimuHome` checkout as follows:

```text
SimuHome/assets/
├── modern/
│   ├── moderninteriors-win.zip
│   └── Modern_Office_Revamped_v1.2.zip
└── tiled/
    └── example_home.tmj
```

The expected map structure and backend details are described in [backend/README.md](backend/README.md).

From the `SimuHome` root, generate the local browser assets and start the server:

```bash
uv run python -m src.virtual_home.build_art_atlas
uv run python -m uvicorn src.simulator.api.app:app --host 127.0.0.1 --port 8000
```

### 4. Start the GUI

In a second terminal, enter the `SimuHome-GUI` checkout:

```bash
cd SimuHome-GUI/frontend
npm ci
npm run dev
```

Open **[http://127.0.0.1:5173/virtual-home/](http://127.0.0.1:5173/virtual-home/)**.

The frontend proxies API and artwork requests to the simulator on port 8000. Use a dedicated simulator instance because loading or resetting the demo can change the connected home state.

### 5. Optional: connect a language model

Manual controls, room readings, and the laundry scenario work without a model. To enable **Conversation**, set the following environment variables in the simulator terminal before starting the server. Use an OpenAI-compatible endpoint and model that support structured JSON responses.

```bash
export SIMUHOME_GUI_AGENT_BASE_URL=http://127.0.0.1:9000/v1
export SIMUHOME_GUI_AGENT_MODEL=your-model-name
# Set SIMUHOME_GUI_AGENT_API_KEY securely in the server environment if required.
# Set SIMUHOME_GUI_AGENT_TEMPERATURE if your model requires a specific value.
uv run python -m uvicorn src.simulator.api.app:app --host 127.0.0.1 --port 8000
```

The model name appears in the Conversation panel when configured. Refresh the GUI after restarting the simulator with new settings. Never place credentials in frontend code.

## Usage examples

| Scenario | How to try it |
| --- | --- |
| Manual control | Select a device on the floor plan and change its available settings. |
| Environmental conditions | Open **Rooms** and update a room's temperature or humidity. |
| Simple command | `Turn on the living room air conditioner.` |
| Compound command | `Set the living room AC to cooling mode at 25°C and the light to 35% brightness.` |
| Scheduled action | `Turn off the living room light in one minute.` Use the virtual clock and **Activity** to observe execution. |
| Appliance completion | In **Setup**, choose **Laundry and lights**. Inspect the pending action, then select **Fast-forward to wash end**. |
| Export history | Open **Activity** to view environmental history and scheduled actions, then select **Export JSON**. |

Natural-language examples require a compatible model connection. Results depend on the selected model and its tool use.

## Production build

From the `SimuHome-GUI/frontend` directory, build the static bundle:

```bash
npm run build
```

Copy the generated `dist/` directory to `src/virtual_home/frontend/dist/` of the simulator checkout before starting the simulator. Open [http://127.0.0.1:8000/virtual-home/](http://127.0.0.1:8000/virtual-home/).

## Implementation and validation

The frontend is written in TypeScript using PixiJS and Vite. The simulator integration uses Python and FastAPI. The compatibility patch is scoped to GUI-related operations and preserves the default public benchmark device catalog.

The original four-room, 15-device GUI, room updates, activity history, JSON export, appliance-triggered reservation, and model-driven immediate and scheduled commands were validated locally with the patched public simulator. The installed artwork and map were available during validation. See [backend/README.md](backend/README.md) for implementation and verification details.

## Assets and licensing

The original interface uses third-party graphics by [LimeZu](https://limezu.itch.io/). Their asset licenses restrict redistribution, so the artwork archives and generated sprite files are kept outside this repository. Users must provide their own licensed copies. The original Tiled map is also excluded pending authorization from its authors.

The SimuHome-GUI source code is licensed under [CC BY-NC-ND 4.0](LICENSE), consistent with the upstream [SimuHome](https://github.com/holi-lab/SimuHome) repository. Third-party artwork depicted in the preview remains subject to its own license terms. The original Tiled map and raw artwork are excluded.
