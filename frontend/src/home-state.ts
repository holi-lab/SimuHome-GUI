export type Change = { target: string; field: string; before: string; after: string };
export type WorkflowStep = {
  device_id?: string;
  cluster_id?: string;
  command_id?: string;
  attribute_id?: string;
  level?: number;
  value?: number | boolean;
};
export type Workflow = {
  workflow_id: string;
  description?: string | null;
  status: string;
  start_time?: string | null;
  error?: string | null;
  steps?: WorkflowStep[];
  observed_changes?: Change[];
  laundry_trigger?: { washer_id: string; light_id: string };
};
export type Attributes = Record<string, unknown>;
export type SceneRoom = { id: string; label: string; rect: [number, number, number, number]; env: Record<string, number> };
export type SceneDevice = {
  device_id: string;
  device_type: string;
  room_id: string;
  pos: [number, number];
  size: [number, number];
  sprite?: string;
  asset?: string;
};
export type HomeDevice = { device_id: string; device_type: string; attributes: Attributes };
export type HomeRoom = { state?: Record<string, number>; devices?: HomeDevice[] };
export type ClockSettings = { paused: boolean; speed: number };
export type InitialConditions = { baseTime: string; states: Record<string, Record<string, number>> };
export type HomeSnapshot = { current_tick?: number; current_time?: string; tick_interval?: number; clock?: ClockSettings & { running: boolean }; rooms?: Record<string, HomeRoom>; workflows?: Workflow[]; security_alerts?: string[]; error?: unknown };

export const powerState = (device: HomeDevice): boolean | null => {
  const key = Object.keys(device.attributes).find((name) => name.endsWith(".OnOff.OnOff"));
  return key ? Boolean(device.attributes[key]) : null;
};

export function demoDeviceAttributes(deviceType: string): Attributes | undefined {
  // Keep the heating target below the default cooling target.
  if (deviceType === "air_conditioner") return { "1.Thermostat.OccupiedHeatingSetpoint": 1800 };
}

export function brightnessPercent(device: HomeDevice): number | undefined {
  const level = device.attributes["1.LevelControl.CurrentLevel"];
  return device.device_type.includes("light") && typeof level === "number"
    ? Math.round(level * 100 / 254) : undefined;
}

export function formatRoomClimate(state: Record<string, number> = {}): string {
  const readings = [
    state.temperature === undefined ? "" : `${(state.temperature / 100).toFixed(1)} °C`,
    state.humidity === undefined ? "" : `${(state.humidity / 100).toFixed(0)}% RH`,
  ];
  return readings.filter(Boolean).join(" · ") || "—";
}

