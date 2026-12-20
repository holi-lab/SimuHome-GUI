import { api } from "./api";
import { demoDeviceAttributes } from "./home-state";
import type { SceneDevice, SceneRoom } from "./home-state";

type Position = [number, number];
type AddedDevice = Pick<SceneDevice, "device_id" | "device_type" | "room_id">;
type SelectedDevice = { id: string; roomId: string };

const storageKey = "simuhome.layout.v1";
const deviceTypes = {
  dimmable_light: "Dimmable light",
  air_conditioner: "Air conditioner",
  air_purifier: "Air purifier",
  fan: "Fan",
  smart_plug: "Smart plug",
  laundry_washer: "Washing machine",
  door_lock: "Door lock",
};

function readLayout(): { added: AddedDevice[]; positions: Record<string, Position> } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    const added = Array.isArray(saved.added) ? saved.added.filter((device: AddedDevice | null) =>
      device && typeof device.device_id === "string" && typeof device.room_id === "string"
      && Object.hasOwn(deviceTypes, device.device_type)) : [];
    const positions = Object.fromEntries(Object.entries(saved.positions ?? {}).filter(
      (entry): entry is [string, Position] => Array.isArray(entry[1])
        && entry[1].length === 2 && entry[1].every(v => typeof v === "number" && Number.isFinite(v)),
    ));
    return { added, positions };
  } catch {
    return { added: [], positions: {} };
  }
}

export function createLayoutEditor({
  getRooms, getSelected, onPosition, refresh, isBusy, showToast,
}: {
  getRooms: () => SceneRoom[];
  getSelected: () => SelectedDevice | undefined;
  onPosition: (id: string, position?: Position) => void;
  refresh: (id?: string) => Promise<void>;
  isBusy: () => boolean;
  showToast: (message: string) => void;
}) {
  const { added, positions } = readLayout();
  const dialog = document.querySelector<HTMLDialogElement>("#add-device-dialog")!;
  const form = document.querySelector<HTMLFormElement>("#add-device-form")!;
  const room = document.querySelector<HTMLSelectElement>("#add-device-room")!;
  const deviceType = document.querySelector<HTMLSelectElement>("#add-device-type")!;
  const error = document.querySelector<HTMLParagraphElement>("#layout-error")!;
  const submit = document.querySelector<HTMLButtonElement>("#submit-add-device")!;
  const move = document.querySelector<HTMLButtonElement>("#move-device")!;
  const reset = document.querySelector<HTMLButtonElement>("#reset-device-position")!;
  const remove = document.querySelector<HTMLButtonElement>("#remove-custom-device")!;
  const stage = document.querySelector<HTMLElement>("#pixi-root")!;
  let editing: SelectedDevice | undefined;
  let changing = false;

  function save(): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ added, positions }));
    } catch {
      showToast("Layout changed. This browser could not save it.");
    }
  }

  function sync(id: string): void {
    reset.hidden = !Object.hasOwn(positions, id);
    remove.hidden = !added.some(device => device.device_id === id);
    remove.disabled = changing;
  }

  function stopMoving(): void {
    editing = undefined;
    move.textContent = "Move on map";
    move.setAttribute("aria-pressed", "false");
    stage.classList.remove("placing-device");
  }

  move.addEventListener("click", () => {
    if (editing) return stopMoving();
    if (changing || isBusy()) return;
    editing = getSelected();
    if (!editing) return;
    move.textContent = "Cancel move";
    move.setAttribute("aria-pressed", "true");
    stage.classList.add("placing-device");
    showToast("Click a new position inside this device’s room. Press Esc to cancel.");
  });

  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && editing) stopMoving();
  });

  reset.addEventListener("click", () => {
    const device = getSelected();
    if (!device || changing || isBusy()) return;
    stopMoving();
    delete positions[device.id];
    onPosition(device.id);
    sync(device.id);
    save();
  });

  document.querySelector("#open-add-device")!.addEventListener("click", () => {
    if (changing || isBusy()) return;
    stopMoving();
    room.replaceChildren(...getRooms().map(item => new Option(item.label, item.id)));
    room.value = getSelected()?.roomId ?? room.value;
    deviceType.replaceChildren(...Object.entries(deviceTypes).map(([id, label]) => new Option(label, id)));
    error.hidden = true;
    dialog.showModal();
  });
  document.querySelector("#close-add-device")!.addEventListener("click", () => dialog.close());

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (changing || isBusy()) return;
    const newDevice = {
      room_id: room.value,
      device_type: deviceType.value,
      device_id: `${room.value}_${deviceType.value}_${crypto.randomUUID().slice(0, 8)}`,
    };
    changing = submit.disabled = true;
    error.hidden = true;
    try {
      await api("/api/devices/add", {
        method: "POST",
        body: JSON.stringify({ ...newDevice, attributes: demoDeviceAttributes(newDevice.device_type) }),
      });
      added.push(newDevice);
      save();
      dialog.close();
      await refresh(newDevice.device_id);
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : "Could not add the device";
      if (dialog.open) {
        error.textContent = message;
        error.hidden = false;
      } else showToast(message);
    } finally {
      changing = submit.disabled = false;
      const selected = getSelected();
      if (selected) sync(selected.id);
    }
  });

  remove.addEventListener("click", async () => {
    const device = getSelected();
    const index = added.findIndex(item => item.device_id === device?.id);
    if (!device || index < 0 || changing || isBusy()) return;
    stopMoving();
    changing = remove.disabled = true;
    try {
      await api(`/api/devices/${encodeURIComponent(device.id)}`, { method: "DELETE" });
      added.splice(index, 1);
      delete positions[device.id];
      save();
      await refresh();
    } catch (problem) {
      showToast(problem instanceof Error ? problem.message : "Could not remove the device");
    } finally {
      changing = remove.disabled = false;
    }
  });

  return {
    sync,
    stopMoving,
    added: () => added.filter(device => getRooms().some(item => item.id === device.room_id)),
    position: (id: string) => positions[id],
    busy: () => changing,
    place(x: number, y: number): boolean {
      if (!editing) return false;
      if (changing || isBusy()) return true;
      const selected = editing;
      const targetRoom = getRooms().find(item => item.id === selected.roomId);
      if (!targetRoom) { stopMoving(); return true; }
      const [left, top, width, height] = targetRoom.rect;
      if (x < left || x >= left + width || y < top || y >= top + height) {
        showToast("Choose a position inside the device’s room.");
        return true;
      }
      const position: Position = [Math.min(left + width - 0.75, Math.max(left + 0.75, x)),
        Math.min(top + height - 0.75, Math.max(top + 1.1, y))];
      positions[selected.id] = position;
      onPosition(selected.id, position);
      stopMoving();
      sync(selected.id);
      save();
      return true;
    },
  };
}
