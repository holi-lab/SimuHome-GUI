import { api, deviceCommand } from "./api";
import { demoDeviceAttributes } from "./home-state";
import type { Attributes, ClockSettings, HomeSnapshot, InitialConditions, SceneDevice, SceneRoom } from "./home-state";

type SimulationScene = {
  rooms: SceneRoom[];
  devices: Pick<SceneDevice, "device_id" | "device_type" | "room_id">[];
};

type SimulationControlsContext = {
  getScene: () => SimulationScene | undefined;
  getSnapshot: () => HomeSnapshot;
  syncSnapshot: (snapshot: HomeSnapshot) => void;
  onReset: () => void;
  commandBusy: () => boolean;
  showToast: (message: string) => void;
};

export function createSimulationControls({
  getScene, getSnapshot, syncSnapshot, onReset, commandBusy, showToast,
}: SimulationControlsContext) {
  const pauseClock = document.querySelector<HTMLButtonElement>("#pause-clock")!;
  const clockSpeed = document.querySelector<HTMLSelectElement>("#clock-speed")!;
  const settings = document.querySelector<HTMLDialogElement>("#home-settings")!;
  const settingsForm = document.querySelector<HTMLFormElement>("#settings-form")!;
  const settingsSubmit = document.querySelector<HTMLButtonElement>("#apply-settings")!;
  const startTime = document.querySelector<HTMLInputElement>("#start-time")!;
  const scenarioPreset = document.querySelector<HTMLSelectElement>("#scenario-preset")!;

  let clockPending = false;
  let resetPending = false;
  let initialConditions: InitialConditions | undefined;
  let lastPreset = "";

  function renderClock(): void {
    const clock = getSnapshot().clock;
    pauseClock.disabled = clockSpeed.disabled = !clock?.running || clockPending || resetPending;
    pauseClock.textContent = clock?.paused ? "Resume" : "Pause";
    if (!clockPending) clockSpeed.value = String(clock?.speed ?? 1);
  }

  async function updateClock(change: Partial<ClockSettings>): Promise<void> {
    const clock = getSnapshot().clock;
    if (!clock?.running || clockPending || resetPending) return;
    const { paused, speed } = clock;
    clockPending = true;
    renderClock();
    try {
      const applied = await api<ClockSettings>("/api/virtual-home/clock", {
        method: "POST", body: JSON.stringify({ paused, speed, ...change }),
      });
      const currentClock = getSnapshot().clock;
      if (currentClock) Object.assign(currentClock, applied);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not update simulation clock");
    } finally {
      clockPending = false;
      renderClock();
    }
  }

  function localTimestamp(): string {
    const date = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
  }

  const environmentFields = [
    { key: "temperature", label: "Temperature (°C)", min: -40, max: 60, step: 0.01, scale: 100 },
    { key: "humidity", label: "Humidity (%)", min: 0, max: 100, step: 0.01, scale: 100 },
    { key: "illuminance", label: "Ambient light (lx)", min: 0, max: 100000, step: 1, scale: 1 },
    { key: "pm10", label: "PM10 (µg/m³)", min: 0, max: 1000, step: 1, scale: 1 },
  ];

  function defaultConditions(rooms: SceneRoom[]): InitialConditions {
    return {
      baseTime: localTimestamp(),
      states: Object.fromEntries(rooms.map((room, index) => [room.id, {
        temperature: 2200 + index * 125,
        humidity: 4400 + index * 180,
        illuminance: 180 + index * 55,
        pm10: room.env.pm10 ?? 14 + index * 3,
      }])),
    };
  }

  function openSettings(): void {
    const scene = getScene();
    if (!scene) return;
    scenarioPreset.value = "";
    renderSettings(scene.rooms, initialConditions ?? defaultConditions(scene.rooms));
    settings.showModal();
  }

  function renderSettings(rooms: SceneRoom[], conditions: InitialConditions): void {
    startTime.value = conditions.baseTime.replace(" ", "T");
    const roomSettings = document.querySelector("#room-settings")!;
    roomSettings.replaceChildren();
    for (const room of rooms) {
      const group = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = room.label;
      group.append(legend);
      for (const field of environmentFields) {
        const label = document.createElement("label");
        label.textContent = field.label;
        const input = document.createElement("input");
        input.type = "number";
        input.name = `${room.id}.${field.key}`;
        input.required = true;
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = String(field.step);
        input.value = String(conditions.states[room.id][field.key] / field.scale);
        label.append(input);
        group.append(label);
      }
      roomSettings.append(group);
    }
  }

  async function loadDemo(conditions?: InitialConditions, preset = lastPreset): Promise<boolean> {
    const scene = getScene();
    if (!scene || resetPending || clockPending || commandBusy()) return false;
    const config = conditions ?? initialConditions ?? defaultConditions(scene.rooms);
    resetPending = true;
    const buttons = document.querySelectorAll<HTMLButtonElement>("#load-demo, #load-demo-empty, #apply-settings");
    buttons.forEach((button) => { button.disabled = true; });
    renderClock();
    const rooms: Record<string, { state: Record<string, number>; devices: { device_id: string; device_type: string; attributes?: Attributes }[] }> = {};
    scene.rooms.forEach((room) => {
      rooms[room.id] = {
        state: config.states[room.id],
        devices: scene.devices.filter((device) => device.room_id === room.id).map(({ device_id, device_type }) => ({
          device_id,
          device_type,
          attributes: device_type.includes("light") && room.id !== "bedroom" && !(preset === "laundry" && room.id === "living_room")
            ? { "1.OnOff.OnOff": true }
            : demoDeviceAttributes(device_type),
        })),
      };
    });
    try {
      await api("/api/simulation/reset", {
        method: "POST",
        body: JSON.stringify({ tick_interval: 0.25, enable_aggregators: true, fast_forward: false, base_time: config.baseTime, rooms }),
      });
      initialConditions = config;
      lastPreset = preset;
      onReset();
      syncSnapshot(await api<HomeSnapshot>("/api/virtual-home/state"));
      if (preset === "laundry") {
        const washer = scene.devices.find(device => device.device_type === "laundry_washer");
        const light = scene.devices.find(device => device.room_id === "living_room"
          && ["on_off_light", "dimmable_light"].includes(device.device_type));
        if (!washer || !light) throw new Error("This scenario needs a washer and a living room light.");
        await deviceCommand(washer.device_id, "OnOff", "On");
        await api("/api/virtual-home/laundry-workflow", {
          method: "POST",
          body: JSON.stringify({ washer_id: washer.device_id, light_id: light.device_id }),
        });
        await deviceCommand(washer.device_id, "OperationalState", "Start");
      }
      showToast("Demo home is live");
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not load demo home");
      return false;
    } finally {
      resetPending = false;
      buttons.forEach((button) => { button.disabled = false; });
      renderClock();
    }
  }

  document.querySelector("#close-settings")!.addEventListener("click", () => settings.close());
  scenarioPreset.addEventListener("change", () => {
    const scene = getScene();
    if (!scene || !scenarioPreset.value) return;
    const conditions = defaultConditions(scene.rooms);
    if (scenarioPreset.value === "warm" && conditions.states.living_room) {
      Object.assign(conditions.states.living_room, { temperature: 3000, humidity: 7000 });
    }
    renderSettings(scene.rooms, conditions);
  });
  settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const scene = getScene();
    if (!scene) return;
    const values = new FormData(settingsForm);
    const states = Object.fromEntries(scene.rooms.map((room) => [room.id, Object.fromEntries(
      environmentFields.map((field) => [field.key, Math.round(Number(values.get(`${room.id}.${field.key}`)) * field.scale)]),
    )]));
    const timestamp = startTime.value.replace("T", " ");
    const baseTime = timestamp.length === 16 ? `${timestamp}:00` : timestamp;
    settingsSubmit.disabled = true;
    try {
      if (await loadDemo({ baseTime, states }, scenarioPreset.value)) settings.close();
    } finally {
      settingsSubmit.disabled = false;
    }
  });

  document.querySelector("#load-demo")!.addEventListener("click", async () => {
    if (await loadDemo()) settings.close();
  });
  document.querySelector("#load-demo-empty")!.addEventListener("click", () => void loadDemo());
  document.querySelector("#open-settings")!.addEventListener("click", openSettings);
  pauseClock.addEventListener("click", () => void updateClock({ paused: !getSnapshot().clock?.paused }));
  clockSpeed.addEventListener("change", () => void updateClock({ speed: Number(clockSpeed.value) }));

  return { loadDemo, renderClock, isResetting: () => resetPending };
}
