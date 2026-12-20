import { powerState, type Change, type HomeSnapshot, type WorkflowStep } from "./home-state";

const environmentMetrics = [
  { key: "temperature", label: "Temperature", scale: 100, digits: 1, unit: "°C" },
  { key: "humidity", label: "Humidity", scale: 100, digits: 0, unit: "% RH" },
  { key: "illuminance", label: "Illuminance", scale: 1, digits: 0, unit: "lx" },
  { key: "pm10", label: "PM10", scale: 1, digits: 0, unit: "µg/m³" },
];
const deviceMetrics = [
  { key: "1.LevelControl.CurrentLevel", label: "Brightness", scale: 2.54, digits: 0, unit: "%" },
  { key: "1.Thermostat.OccupiedCoolingSetpoint", label: "Cooling target", scale: 100, digits: 1, unit: "°C" },
  { key: "1.Thermostat.OccupiedHeatingSetpoint", label: "Heating target", scale: 100, digits: 1, unit: "°C" },
];

function readMetric(value: unknown, metric: { scale: number; digits: number; unit: string }): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? `${(value / metric.scale).toFixed(metric.digits)}${metric.unit === "%" ? "" : " "}${metric.unit}` : undefined;
}

const thermostatModes: Record<number, string> = { 0: "Off", 1: "Auto", 3: "Cooling", 4: "Heating" };

function readThermostatMode(value: unknown): string | undefined {
  return typeof value === "number" ? thermostatModes[value] ?? String(value) : undefined;
}

export function compareHome(before: HomeSnapshot, after: HomeSnapshot, targets?: ReadonlySet<string>): Change[] {
  const changes: Change[] = [];
  const deviceIds = new Map(Object.values(before.rooms ?? {}).flatMap(room =>
    (room.devices ?? []).map(device => [device.device_id, device] as const)));
  function record(target: string, field: string, prior?: string, next?: string): void {
    if (prior !== next && prior !== undefined && next !== undefined) {
      changes.push({ target: target.replaceAll("_", " "), field, before: prior, after: next });
    }
  }

  for (const [roomId, room] of Object.entries(after.rooms ?? {})) {
    for (const device of room.devices ?? []) {
      const prior = deviceIds.get(device.device_id);
      if (!prior || (targets && !targets.has(device.device_id))) continue;
      const power = (value: boolean | null) => value === null ? undefined : value ? "On" : "Off";
      record(device.device_id, "Power", power(powerState(prior)), power(powerState(device)));
      const mode = "1.Thermostat.SystemMode";
      record(device.device_id, "Mode", readThermostatMode(prior.attributes[mode]), readThermostatMode(device.attributes[mode]));
      for (const metric of deviceMetrics) {
        const previous = prior.attributes[metric.key];
        const current = device.attributes[metric.key];
        record(device.device_id, metric.label, previous === null ? "—" : readMetric(previous, metric),
          current === null ? "—" : readMetric(current, metric));
      }
    }
    if (targets) continue;
    for (const metric of environmentMetrics) {
      record(roomId, metric.label, readMetric(before.rooms?.[roomId]?.state?.[metric.key], metric),
        readMetric(room.state?.[metric.key], metric));
    }
  }
  return changes;
}

export function compareScheduledActions(before: HomeSnapshot, after: HomeSnapshot, steps: WorkflowStep[]): Change[] {
  const targets = new Set<string>();
  const observedFields = new Map<string, Set<string>>();
  for (const step of steps) {
    const id = step.device_id;
    if (!id) continue;
    const target = id.replaceAll("_", " ");
    const fields = observedFields.get(target) ?? new Set<string>();
    if (step.cluster_id === "OnOff") fields.add("Power");
    if (step.cluster_id === "LevelControl") {
      fields.add("Brightness");
      if (step.command_id?.endsWith("WithOnOff")) fields.add("Power");
    }
    if (step.cluster_id === "Thermostat") {
      if (step.attribute_id === "SystemMode") fields.add("Mode");
      if (step.attribute_id === "OccupiedCoolingSetpoint" || step.command_id === "SetpointRaiseLower") fields.add("Cooling target");
      if (step.attribute_id === "OccupiedHeatingSetpoint" || step.command_id === "SetpointRaiseLower") fields.add("Heating target");
    }
    targets.add(id);
    observedFields.set(target, fields);
  }
  return compareHome(before, after, targets).filter(change => observedFields.get(change.target)?.has(change.field));
}
