import { api } from "./api";
import { logActivity } from "./activity";
import { compareHome } from "./state-changes";
import type { Change, HomeSnapshot, SceneRoom } from "./home-state";
import { renderWorkflowCard, updateWorkflowCountdown } from "./workflow-display";

type ChatTurn = { role: "user" | "assistant"; content: string };
type AgentToolCall = { tool: string; params?: { device_id?: string } };

type CommandContext = {
  getSnapshot: () => HomeSnapshot;
  getRooms: () => SceneRoom[];
  getResidentRoom: () => string | undefined;
  isResetting: () => boolean;
  onOpenCompactConversation: () => void;
  showToast: (message: string) => void;
};

export function createHomeCommands({ getSnapshot, getRooms, getResidentRoom, isResetting, onOpenCompactConversation, showToast }: CommandContext) {
  const conversation = document.querySelector<HTMLElement>("#home-conversation")!;
  const conversationLog = document.querySelector<HTMLDivElement>("#conversation-log")!;
  const emptyConversation = document.querySelector("#conversation-empty") as HTMLParagraphElement;
  const pending = document.querySelector<HTMLParagraphElement>("#conversation-pending")!;
  const toggleConversation = document.querySelector<HTMLButtonElement>("#toggle-conversation")!;
  const homeCommandForm = document.querySelector<HTMLFormElement>("#home-command-form")!;
  const homeCommandInput = document.querySelector<HTMLInputElement>("#home-command-input")!;
  const homeCommandSubmit = document.querySelector<HTMLButtonElement>("#home-command-submit")!;
  const commandModel = document.querySelector<HTMLElement>("#command-model")!;
  const commandRoom = document.querySelector<HTMLSelectElement>("#command-room")!;
  const advanceLaundry = document.querySelector<HTMLButtonElement>("#advance-laundry")!;
  const workflowSummary = document.querySelector<HTMLElement>("#workflow-summary")!;
  const workflowPreview = document.querySelector<HTMLDetailsElement>("#workflow-preview")!;
  const workflowPreviewTitle = document.querySelector("#workflow-preview-title")!;

  let chatHistory: ChatTurn[] = [];
  let modelName: string | null = null;
  let submitting = false;
  let renderedWorkflow = "";
  let previewedWorkflowId: string | undefined;

  function showCompactConversation(open: boolean): void {
    conversation.classList.toggle("compact-open", open);
    toggleConversation.setAttribute("aria-expanded", String(open));
    if (open) conversationLog.scrollTop = conversationLog.scrollHeight;
  }

  function appendMessage(role: "user" | "assistant" | "error", content: string): void {
    const message = document.createElement("div");
    message.className = `conversation-message ${role}`;
    const speaker = document.createElement("strong");
    speaker.textContent = role === "user" ? "You" : role === "assistant" ? modelName : "Request failed";
    const body = document.createElement("p");
    body.textContent = content;
    message.append(speaker, body);
    emptyConversation.hidden = true;
    conversationLog.hidden = false;
    conversationLog.append(message);
    conversationLog.scrollTop = conversationLog.scrollHeight;
  }

  function showDeviceChanges(changes: Change[]): void {
    if (!changes.length) return;
    const section = document.createElement("section");
    section.className = "conversation-changes";
    section.setAttribute("aria-label", "Observed device changes");
    const heading = document.createElement("strong");
    heading.textContent = "Observed device changes";
    section.append(heading);
    const groups = new Map<string, HTMLDListElement>();
    for (const change of changes) {
      let list = groups.get(change.target);
      if (!list) {
        const device = document.createElement("p");
        device.className = "change-device";
        device.textContent = change.target;
        list = document.createElement("dl");
        groups.set(change.target, list);
        section.append(device, list);
      }
      const field = document.createElement("dt");
      field.textContent = change.field;
      const values = document.createElement("dd");
      values.textContent = `${change.before} → ${change.after}`;
      list.append(field, values);
    }
    conversationLog.append(section);
    conversationLog.scrollTop = conversationLog.scrollHeight;
  }

  function pendingWashSeconds(): number | undefined {
    const snapshot = getSnapshot();
    const trigger = snapshot.workflows?.find(item => item.status === "pending" && item.laundry_trigger)?.laundry_trigger;
    if (!trigger) return;
    const washer = Object.values(snapshot.rooms ?? {}).flatMap(room => room.devices ?? [])
      .find(device => device.device_id === trigger.washer_id);
    if (washer?.attributes["1.OperationalState.OperationalState"] !== 1) return;
    const seconds = washer.attributes["1.OperationalState.CountdownTime"];
    if (typeof seconds === "number" && seconds > 0) return seconds;
  }

  async function advanceWash(): Promise<void> {
    const seconds = pendingWashSeconds();
    const { tick_interval, current_tick } = getSnapshot();
    if (seconds === undefined || !tick_interval || current_tick === undefined || isResetting()) return;
    advanceLaundry.disabled = true;
    const before = getSnapshot();
    try {
      const after = await api<HomeSnapshot>("/api/simulation/fast_forward_to", {
        method: "POST", body: JSON.stringify({ to_tick: current_tick + Math.ceil((seconds + 1) / tick_interval) }),
      });
      recordComparison(before, after);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not advance the wash");
    } finally {
      advanceLaundry.disabled = false;
    }
  }

  function recordComparison(before: HomeSnapshot, after: HomeSnapshot): void {
    const changes = compareHome(before, after);
    if (!changes.length) return;
    const details = changes.map(change => `${change.target} ${change.field}: ${change.before} → ${change.after}`);
    const summary = details.slice(0, 3).join(" · ");
    logActivity({
      time: after.current_time ?? "—", kind: "comparison",
      text: `Observed changes · ${summary}${details.length > 3 ? ` · ${details.length - 3} more in export` : ""}`,
      details: changes,
    });
  }

  async function submitHomeCommand(): Promise<void> {
    const query = homeCommandInput.value.trim();
    if (!query || !modelName || isResetting() || submitting) return;
    submitting = true;
    homeCommandInput.disabled = true;
    homeCommandSubmit.disabled = true;
    appendMessage("user", query);
    pending.hidden = false;
    pending.textContent = `Waiting for ${modelName} to respond…`;
    const before = getSnapshot();
    const time = before.current_time ?? "—";
    logActivity({ time, kind: "user", text: query });
    try {
      const { answer, tools } = await api<{ answer: string; tools: AgentToolCall[] }>("/api/virtual-home/agent", {
        method: "POST",
        body: JSON.stringify({ query, room: commandRoom.value || getResidentRoom(), history: chatHistory }),
      });
      for (const call of tools) logActivity({ time, kind: "tool", text: call.tool, details: call });
      chatHistory.push({ role: "user", content: query }, { role: "assistant", content: answer });
      chatHistory = chatHistory.slice(-12);
      logActivity({ time: getSnapshot().current_time ?? time, kind: "assistant", text: answer });
      appendMessage("assistant", answer);
      homeCommandInput.value = "";
      const targets = new Set(tools.flatMap(({ tool, params }) =>
        (tool === "execute_command" || tool === "write_attribute") && params?.device_id ? [params.device_id] : [],
      ));
      if (targets.size) pending.textContent = "Checking device state…";
      const after = await api<HomeSnapshot>("/api/home/state").catch(() => undefined);
      if (after) {
        recordComparison(before, after);
        if (targets.size) showDeviceChanges(compareHome(before, after, targets));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "I couldn't complete that request.";
      logActivity({ time, kind: "error", text: message });
      appendMessage("error", message);
    } finally {
      pending.hidden = true;
      pending.textContent = "";
      submitting = false;
      homeCommandInput.disabled = false;
      homeCommandSubmit.disabled = false;
      homeCommandInput.focus();
    }
  }

  toggleConversation.addEventListener("click", () => {
    const open = !conversation.classList.contains("compact-open");
    if (open) onOpenCompactConversation();
    showCompactConversation(open);
  });
  advanceLaundry.addEventListener("click", () => void advanceWash());
  homeCommandForm.addEventListener("submit", event => {
    event.preventDefault();
    void submitHomeCommand();
  });

  return {
    initialize() {
      commandRoom.append(...getRooms().map(room => new Option(room.label, room.id)));
      void api<{ model: string | null }>("/api/virtual-home/agent").then(({ model }) => {
        modelName = model;
        commandModel.textContent = model ? `Model: ${model}` : "No model configured";
        homeCommandInput.placeholder = model ? "Ask your home to do something…" : "Configure a model to send commands";
        homeCommandInput.disabled = homeCommandSubmit.disabled = commandRoom.disabled = !modelName;
      }).catch(() => {
        commandModel.textContent = "Could not load model configuration";
        homeCommandInput.placeholder = "Reload to check model configuration";
      });
    },
    update(next: HomeSnapshot) {
      if (next.workflows) {
        const workflow = next.workflows.filter(item => item.status === "pending" || item.status === "running").at(-1)
          ?? next.workflows.at(-1);
        const signature = workflow ? JSON.stringify(workflow) : "";
        if (signature !== renderedWorkflow) {
          renderedWorkflow = signature;
          workflowPreview.hidden = !workflow;
          if (workflow?.workflow_id !== previewedWorkflowId) {
            previewedWorkflowId = workflow?.workflow_id;
            workflowPreview.open = workflow?.status === "pending" || workflow?.status === "running";
          }
          workflowPreviewTitle.textContent = workflow ? `Scheduled action · ${workflow.status}` : "Scheduled action";
          workflowSummary.replaceChildren(...(workflow ? [renderWorkflowCard(workflow)] : []));
        }
        if (workflow) updateWorkflowCountdown(workflowSummary, workflow, next.current_time, next.clock?.paused);
      }
      advanceLaundry.hidden = pendingWashSeconds() === undefined;
    },
    reset() {
      chatHistory = [];
      homeCommandInput.value = "";
      conversationLog.replaceChildren();
      conversationLog.hidden = true;
      emptyConversation.hidden = false;
      renderedWorkflow = "";
      previewedWorkflowId = undefined;
      workflowPreview.hidden = true;
      workflowPreview.open = false;
      workflowSummary.replaceChildren();
    },
    busy: () => submitting || advanceLaundry.disabled,
    closeCompactConversation: () => showCompactConversation(false),
  };
}
