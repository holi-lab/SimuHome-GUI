import type { Workflow } from "./home-state";
import { api } from "./api";
import { renderWorkflowCard, updateWorkflowCountdown, workflowActions } from "./workflow-display";

type RoomState = Record<string, number>;
type Reading = { tick: number; time: string; rooms: Record<string, RoomState> };
type Entry = { time: string; kind: string; text: string; details?: unknown };

const dialog = document.querySelector<HTMLDialogElement>("#activity")!;
const roomPicker = document.querySelector<HTMLSelectElement>("#chart-room")!;
const metricPicker = document.querySelector<HTMLSelectElement>("#chart-metric")!;
const graph = document.querySelector<HTMLCanvasElement>("#environment-chart")!;
const summary = document.querySelector<HTMLParagraphElement>("#chart-summary")!;
const workflowList = document.querySelector<HTMLUListElement>("#workflow-list")!;
const workflowFeedback = document.querySelector<HTMLParagraphElement>("#workflow-feedback")!;
const logList = document.querySelector<HTMLOListElement>("#activity-log")!;
const metrics = {
  temperature: { label: "Temperature", unit: "°C", scale: 100 },
  humidity: { label: "Humidity", unit: "%", scale: 100 },
  illuminance: { label: "Illuminance", unit: "lx", scale: 1 },
  pm10: { label: "PM10", unit: "µg/m³", scale: 1 },
};
let readings: Reading[] = [];
let entries: Entry[] = [];
let workflows: Workflow[] = [];
const cancelling = new Set<string>();
let renderedWorkflows = "";
let clockPaused = false;

export function setupActivity(rooms: { id: string; label: string }[]): void {
  roomPicker.replaceChildren(...rooms.map(room => new Option(room.label, room.id)));
  metricPicker.replaceChildren(...Object.entries(metrics).map(([id, metric]) => new Option(metric.label, id)));
}

export function resetActivity(): void {
  readings = [];
  entries = [];
  workflows = [];
  workflowFeedback.hidden = true;
  render();
}

export function logActivity(entry: Entry): void {
  entries.push(entry);
  if (entries.length > 300) entries.shift();
  if (dialog.open) renderLog();
}

export function updateActivity(reading: Reading, nextWorkflows?: Workflow[], paused = false): void {
  clockPaused = paused;
  if (readings.at(-1)?.tick !== reading.tick) {
    readings.push(reading);
    if (readings.length > 240) readings.shift();
  }
  if (nextWorkflows) {
    for (const workflow of nextWorkflows) {
      const previous = workflows.find(item => item.workflow_id === workflow.workflow_id);
      if (previous?.status !== workflow.status) {
        logActivity({
          time: workflow.start_time ?? reading.time, kind: "workflow",
          text: `${workflowActions(workflow).join("; ")} · ${workflow.status}`,
          details: workflow,
        });
      }
    }
    workflows = nextWorkflows;
  }
  if (dialog.open) render();
}

function renderLog(): void {
  logList.replaceChildren(...entries.slice(-60).reverse().map(entry => {
    const item = document.createElement("li");
    item.textContent = `${entry.time} · ${entry.text}`;
    return item;
  }));
}

function renderChart(): void {
  const ctx = graph.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, graph.width, graph.height);
  const metric = metrics[metricPicker.value as keyof typeof metrics];
  if (!metric) return;
  const points = readings.flatMap(reading => {
    const raw = reading.rooms[roomPicker.value]?.[metricPicker.value];
    return typeof raw === "number" ? [{ ...reading, value: raw / metric.scale }] : [];
  });
  if (!points.length) {
    summary.textContent = "No readings yet.";
    return;
  }
  const first = points[0];
  const last = points.at(-1)!;
  const min = Math.min(...points.map(point => point.value));
  const max = Math.max(...points.map(point => point.value));
  const left = 48, right = graph.width - 10, top = 12, bottom = graph.height - 23;
  const span = max === min ? 1 : max - min;
  const y = (value: number) => max === min ? (top + bottom) / 2 : bottom - (value - min) / span * (bottom - top);
  ctx.font = "11px sans-serif";
  ctx.fillStyle = "#c3cfc5";
  ctx.fillText(max.toFixed(1), 4, y(max) + 4);
  if (max !== min) ctx.fillText(min.toFixed(1), 4, bottom + 4);
  ctx.fillText(first.time.slice(-8), left, graph.height - 4);
  ctx.textAlign = "right";
  ctx.fillText(last.time.slice(-8), right, graph.height - 4);
  ctx.textAlign = "left";
  ctx.strokeStyle = "#d8f36a";
  ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach((point, index) => {
    const x = left + (point.tick - first.tick) / Math.max(1, last.tick - first.tick) * (right - left);
    if (index) ctx.lineTo(x, y(point.value));
    else ctx.moveTo(x, y(point.value));
  });
  ctx.stroke();
  summary.textContent = `${metric.label}: ${first.value.toFixed(1)} → ${last.value.toFixed(1)} ${metric.unit} over the displayed period`;
}

async function cancelWorkflow(workflow: Workflow): Promise<void> {
  const id = workflow.workflow_id;
  if (cancelling.has(id)) return;
  cancelling.add(id);
  workflowFeedback.hidden = true;
  renderWorkflows();
  try {
    await api(`/api/schedule/workflow/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  } catch (error) {
    workflowFeedback.textContent = error instanceof Error ? error.message : "Could not cancel the scheduled action";
    workflowFeedback.hidden = false;
  } finally {
    cancelling.delete(id);
    renderWorkflows();
  }
}

function renderWorkflows(): void {
  const signature = JSON.stringify([workflows, [...cancelling]]);
  if (renderedWorkflows !== signature) renderWorkflowList();
  renderedWorkflows = signature;
  workflows.forEach((workflow, index) => {
    const item = workflowList.children[index];
    if (item) updateWorkflowCountdown(item, workflow, readings.at(-1)?.time, clockPaused);
  });
}

function renderWorkflowList(): void {
  if (!workflows.length) {
    const empty = document.createElement("li");
    empty.textContent = "No scheduled actions";
    workflowList.replaceChildren(empty);
    return;
  }
  workflowList.replaceChildren(...workflows.map(workflow => {
    const item = document.createElement("li");
    const card = renderWorkflowCard(workflow);
    item.append(card);
    if (workflow.status === "pending") {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Cancel";
      button.setAttribute("aria-label", `Cancel ${workflowActions(workflow)[0]}`);
      button.disabled = cancelling.has(workflow.workflow_id);
      button.addEventListener("click", () => void cancelWorkflow(workflow));
      card.append(button);
    }
    return item;
  }));
}

function render(): void {
  renderWorkflows();
  renderLog();
  renderChart();
}

document.querySelector("#open-activity")!.addEventListener("click", () => { dialog.showModal(); render(); });
document.querySelector("#close-activity")!.addEventListener("click", () => dialog.close());
roomPicker.addEventListener("change", renderChart);
metricPicker.addEventListener("change", renderChart);
document.querySelector("#download-activity")!.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ entries, workflows, readings }, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "simuhome-activity.json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});
