import { api } from "./api";
import type { HomeSnapshot, SceneRoom } from "./home-state";

const metrics = [
  { key: "temperature", label: "Temperature", unit: "°C", scale: 100, digits: 1 },
  { key: "humidity", label: "Humidity", unit: "% RH", scale: 100, digits: 0 },
  { key: "illuminance", label: "Illuminance", unit: "lx", scale: 1, digits: 0 },
  { key: "pm10", label: "PM10", unit: "µg/m³", scale: 1, digits: 0 },
];

export function createRoomReadings(refresh: () => Promise<void>) {
  const open = document.querySelector<HTMLButtonElement>("#open-rooms")!;
  const dialog = document.querySelector<HTMLDialogElement>("#room-readings")!;
  const grid = document.querySelector<HTMLDivElement>("#room-reading-grid")!;
  const form = document.querySelector<HTMLFormElement>("#room-environment-form")!;
  const room = document.querySelector<HTMLSelectElement>("#environment-room")!;
  const temperature = document.querySelector<HTMLInputElement>("#environment-temperature")!;
  const humidity = document.querySelector<HTMLInputElement>("#environment-humidity")!;
  const submit = form.querySelector<HTMLButtonElement>("button")!;
  const result = document.querySelector<HTMLParagraphElement>("#room-environment-result")!;
  const values = new Map<string, HTMLElement>();
  let snapshot: HomeSnapshot = {};
  let pending = false;

  function availableRooms(): string[] {
    return [...values.keys()].filter(id => {
      const state = snapshot.rooms?.[id]?.state;
      return typeof state?.temperature === "number" && typeof state?.humidity === "number";
    });
  }

  function loadFields(): void {
    const state = snapshot.rooms?.[room.value]?.state;
    temperature.value = state ? String(Number((state.temperature / 100).toFixed(2))) : "";
    humidity.value = state ? String(Number((state.humidity / 100).toFixed(2))) : "";
    result.textContent = "";
  }

  function render(): void {
    const available = availableRooms();
    form.hidden = !snapshot.clock?.running || !available.length;
    if (available.join() !== [...room.options].map(option => option.value).join()) {
      const current = room.value;
      room.replaceChildren(...available.map(id => new Option(values.get(id)!.querySelector("h3")!.textContent!, id)));
      if (available.includes(current)) room.value = current;
      loadFields();
    }
    for (const [roomId, card] of values) {
      const state = snapshot.rooms?.[roomId]?.state;
      for (const { key, unit, scale, digits } of metrics) {
        const value = state?.[key];
        const reading = typeof value === "number" && Number.isFinite(value)
          ? `${(value / scale).toFixed(digits)} ${unit}` : "—";
        const cell = card.querySelector<HTMLElement>(`[data-metric="${key}"]`)!;
        if (cell.textContent !== reading) cell.textContent = reading;
      }
    }
  }

  open.addEventListener("click", () => {
    render();
    if (!pending) loadFields();
    dialog.showModal();
  });
  room.addEventListener("change", loadFields);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (pending || form.hidden || !room.value) return;
    pending = submit.disabled = room.disabled = temperature.disabled = humidity.disabled = true;
    try {
      await api(`/api/virtual-home/rooms/${encodeURIComponent(room.value)}/environment`, {
        method: "PUT",
        body: JSON.stringify({
          temperature: Math.round(temperature.valueAsNumber * 100),
          humidity: Math.round(humidity.valueAsNumber * 100),
        }),
      });
      result.textContent = "Room environment updated";
      await refresh().catch(() => { /* Live updates will refresh the readings. */ });
    } catch (error) {
      result.textContent = error instanceof Error ? error.message : "Could not update room environment";
    } finally {
      pending = submit.disabled = room.disabled = temperature.disabled = humidity.disabled = false;
    }
  });

  return {
    initialize(rooms: SceneRoom[]): void {
      const cards = rooms.map(room => {
        const card = document.createElement("section");
        const title = document.createElement("h3");
        title.textContent = room.label;
        const readings = document.createElement("dl");
        for (const { key, label } of metrics) {
          const name = document.createElement("dt");
          name.textContent = label;
          const value = document.createElement("dd");
          value.dataset.metric = key;
          readings.append(name, value);
        }
        card.append(title, readings);
        values.set(room.id, card);
        return card;
      });
      grid.replaceChildren(...cards);
      open.disabled = cards.length === 0;
    },
    update(next: HomeSnapshot): void {
      snapshot = next;
      if (dialog.open) render();
    },
  };
}
