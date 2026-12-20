import type { Workflow, WorkflowStep } from "./home-state";

function words(identifier: string): string {
  return identifier.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2");
}

function describeDevice(step: WorkflowStep): string {
  return step.device_id ? words(step.device_id.replace(/_[0-9a-f]{8}$|_\d+$/i, "")) : "Device";
}

function describeAction(step: WorkflowStep): string {
  if (step.cluster_id === "OnOff" && step.command_id === "Off") return "Turn off";
  if (step.cluster_id === "OnOff" && step.command_id === "On") return "Turn on";
  if (step.cluster_id === "LevelControl" && typeof step.level === "number") {
    return `Set brightness to ${Math.round(step.level * 100 / 254)}%`;
  }
  if (step.cluster_id === "Thermostat" && step.attribute_id === "OccupiedCoolingSetpoint" && typeof step.value === "number") {
    return `Set cooling target to ${step.value / 100}°C`;
  }
  if (step.command_id) return words(step.command_id);
  if (step.attribute_id) {
    const suffix = step.value === undefined ? "" : ` to ${step.value}`;
    return `Set ${words(step.attribute_id).toLowerCase()}${suffix}`;
  }
  return "Control device";
}

export function workflowActions(workflow: Workflow): string[] {
  if (workflow.steps?.length) return workflow.steps.map(step => `${describeDevice(step)} · ${describeAction(step)}`);
  return [workflow.description?.trim() || "Scheduled action"];
}

export function updateWorkflowCountdown(card: Element, workflow: Workflow, currentTime?: string, paused = false): void {
  const countdown = card.querySelector(".workflow-countdown");
  if (!countdown) return;
  let status = paused ? "Paused" : "";
  if (currentTime && workflow.start_time) {
    const parse = (time: string) => Date.parse(time.replace(" ", "T") + "Z");
    const seconds = Math.ceil((parse(workflow.start_time) - parse(currentTime)) / 1000);
    if (Number.isFinite(seconds)) {
      const minutes = Math.floor(seconds / 60);
      const timeLeft = seconds <= 0 ? "Due now" : minutes ? `${minutes}m ${seconds % 60}s left` : `${seconds}s left`;
      status = paused ? `Paused · ${timeLeft}` : timeLeft;
    }
  }
  if (countdown.textContent !== status) countdown.textContent = status;
}

export function renderWorkflowCard(workflow: Workflow): HTMLDivElement {
  const card = document.createElement("div");
  card.className = "workflow-card";
  const header = document.createElement("div");
  header.className = "workflow-header";
  const timing = document.createElement("div");
  const when = document.createElement("strong");
  if (workflow.start_time) {
    const time = document.createElement("time");
    time.dateTime = workflow.start_time.replace(" ", "T");
    time.textContent = workflow.start_time;
    when.append(time);
    const label = document.createElement("small");
    label.textContent = "Virtual time";
    timing.append(label);
  } else {
    when.textContent = workflow.laundry_trigger ? "When the wash finishes" : "Scheduled action";
  }
  timing.append(when);
  const status = document.createElement("span");
  status.className = "workflow-status";
  status.dataset.status = workflow.status;
  status.textContent = workflow.status;
  header.append(timing, status);
  card.append(header);
  if (workflow.status === "pending") {
    const countdown = document.createElement("p");
    countdown.className = "workflow-countdown";
    card.append(countdown);
  }

  if (workflow.steps?.length) {
    const steps = document.createElement("ol");
    steps.className = "workflow-steps";
    for (const step of workflow.steps) {
      const item = document.createElement("li");
      const device = document.createElement("span");
      device.className = "workflow-device";
      device.textContent = describeDevice(step);
      const action = document.createElement("strong");
      action.className = "workflow-action";
      action.textContent = describeAction(step);
      item.append(device, action);
      steps.append(item);
    }
    card.append(steps);
  } else if (workflow.description?.trim()) {
    const description = document.createElement("p");
    description.className = "workflow-description";
    description.textContent = workflow.description;
    card.append(description);
  }
  if (workflow.observed_changes?.length) {
    const results = document.createElement("div");
    results.className = "workflow-results";
    const heading = document.createElement("strong");
    heading.textContent = "Observed device changes";
    const list = document.createElement("ul");
    for (const change of workflow.observed_changes) {
      const item = document.createElement("li");
      item.textContent = `${change.target} · ${change.field}: ${change.before} → ${change.after}`;
      list.append(item);
    }
    results.append(heading, list);
    card.append(results);
  }
  if (workflow.error) {
    const error = document.createElement("p");
    error.className = "workflow-error";
    error.textContent = workflow.error;
    card.append(error);
  }
  return card;
}
