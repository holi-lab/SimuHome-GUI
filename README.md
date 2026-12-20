# SimuHome-GUI

A 2D virtual smart-home interface for [SimuHome](https://github.com/holi-lab/SimuHome).

The interface visualizes the simulated home, its devices, room conditions, and
virtual time. It supports manual device control, optional model-driven
conversation, scheduled actions, and activity history with JSON export.

## Run against a compatible simulator

The frontend uses the existing simulator API for all home state and device
operations. A running SimuHome backend with the 2D interface extension is
required. The original public SimuHome `main` does not yet provide that extension.
See [backend integration](backend/README.md) for the required backend capabilities.

1. Start the compatible simulator at `http://127.0.0.1:8000` with its authorized
   example home and locally generated art assets.
2. Install Node.js 22.12+ (or 20.19+) and run:

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

3. Open `http://127.0.0.1:5173/virtual-home/`. The development server proxies API
   and art requests to the simulator on port 8000.

To generate a production frontend, run `npm run build` from `frontend/`. The
original simulator application serves the compiled bundle under `/virtual-home/`
when it is installed at `src/virtual_home/frontend/dist/` in the simulator checkout.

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
server environment. Do not put credentials in this frontend.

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
