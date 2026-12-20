import { Application, Assets, CanvasRenderer, Container, Graphics, Rectangle, Sprite, Text, Texture, Ticker } from "pixi.js";
import "pixi.js/browser";
import "./style.css";
import { logActivity, resetActivity, setupActivity, updateActivity } from "./activity";
import { api, deviceCommand } from "./api";
import { createHomeCommands } from "./home-commands";
import { brightnessPercent, formatRoomClimate, powerState, type HomeDevice, type HomeSnapshot, type SceneDevice, type SceneRoom } from "./home-state";
import { createSimulationControls } from "./simulation-controls";
import { createRoomReadings } from "./room-readings";
import { createLayoutEditor } from "./layout-editor";
import { compareScheduledActions } from "./state-changes";

type SceneTileset = { firstgid: number; image: string; columns: number; tilecount: number; tilewidth: number; tileheight: number };
type SceneTileLayer = { name: string; data: number[]; width: number; height: number; opacity: number };
type SceneTileAtlas = { image: string; columns: number; gids: number[]; tilewidth: number; tileheight: number };
type ResidentDirection = "down" | "left" | "right" | "up";
type ResidentAnimation = Record<ResidentDirection, number[]>;
type ResidentFrameTextures = Record<ResidentDirection, Texture[]>;
type SceneResident = {
  name: string;
  pos: [number, number];
  size: [number, number];
  asset: string;
  idle_asset: string;
  frame: { width: number; height: number; duration_ms: number };
  animations: { idle: ResidentAnimation; walk: ResidentAnimation };
};
type SceneCharacter = { id: string; name: string; asset: string; idle_asset: string };
type Scene = {
  grid: { w: number; h: number; tile: number };
  rooms: SceneRoom[];
  devices: SceneDevice[];
  tilesets?: SceneTileset[];
  tile_layers?: SceneTileLayer[];
  tile_atlas?: SceneTileAtlas;
  resident?: SceneResident;
  characters?: SceneCharacter[];
};
type DeviceView = {
  container: Container;
  icon: Graphics;
  sprite?: Sprite;
  halo: Graphics;
  labelBubble: Graphics;
  label: Text;
  alertBadge?: Container;
  device: HomeDevice;
  roomId: string;
  defaultPosition: [number, number];
};
type ResidentView = {
  container: Container;
  sprite: Sprite;
  nameTag: Text;
  bubbleText: Text;
  frames: { idle: ResidentFrameTextures; walk: ResidentFrameTextures };
  bounds: [number, number, number, number];
  waypoints: [number, number][];
  waypoint: number;
  direction: ResidentDirection;
  elapsed: number;
  frameElapsed: number;
  frameIndex: number;
  pause: number;
};

const UNIT = 54;
const FLOOR_INSET = 7;
const RESIDENT_RADIUS = 12;
// Rectangles are measured in Tiled grid units and follow the visible wall and
// large-furniture footprints in example_home.tmj. Doorway gaps are intentionally
// left open between the four rooms.
const COLLISION_RECTS: [number, number, number, number][] = [
  // Interior walls.
  [1.2, 5.18, 8.05, 0.34],
  [13.12, 2.12, 1.16, 3.15],
  [13.12, 5.92, 6.1, 0.48],
  [13.12, 9.18, 1.16, 3.82],
  // Kitchen counters and dining table.
  [1.28, 1.98, 0.94, 2.86],
  [2.14, 2.05, 7.12, 0.82],
  [3.38, 3.28, 2.76, 1.38],
  // Living-room media unit, plant, side table, and sofa.
  [2.86, 6.12, 4.72, 1.86],
  [2.22, 10.62, 0.92, 1.78],
  [4.52, 10.42, 1.34, 1.42],
  [3.05, 11.68, 4.28, 1.22],
  // Bedroom storage, bed, and desk.
  [14.34, 0.72, 1.98, 1.48],
  [17.42, 1.45, 1.5, 3.22],
  [17.15, 4.62, 1.86, 1.42],
  // Bathroom vanity, toilet, and bath.
  [15.22, 7.52, 2.2, 1.94],
  [18.22, 7.02, 0.94, 2.24],
  [17.52, 11.18, 1.42, 1.72],
];
const host = document.querySelector<HTMLDivElement>("#pixi-root")!;
const emptyState = document.querySelector<HTMLDivElement>("#empty-state")!;
const inspector = document.querySelector<HTMLElement>("#inspector")!;
const connection = document.querySelector<HTMLSpanElement>("#connection")!;
const virtualTime = document.querySelector<HTMLSpanElement>("#virtual-time")!;
const toast = document.querySelector<HTMLDivElement>("#toast")!;
const nearbyPrompt = document.querySelector<HTMLDivElement>("#nearby-prompt")!;
const openDevices = document.querySelector<HTMLButtonElement>("#open-devices")!;
const inspectDevice = document.querySelector<HTMLSelectElement>("#inspect-device")!;

const app = new Application<CanvasRenderer>();
const renderer = new CanvasRenderer();
const appReady = renderer.init({
  width: Math.max(host.clientWidth, 800),
  height: Math.max(host.clientHeight, 600),
  antialias: true,
  backgroundAlpha: 0,
  resolution: Math.min(devicePixelRatio, 2),
  manageImports: false,
}).then(() => {
  app.renderer = renderer;
});

const world = new Container();
const tileMapLayer = new Container();
const roomLayer = new Container();
const glowLayer = new Container();
const furnitureLayer = new Container();
const deviceLayer = new Container();
const roomCardLayer = new Container();
roomCardLayer.eventMode = "none";
const residentLayer = new Container();
world.addChild(tileMapLayer, glowLayer, furnitureLayer, roomLayer, deviceLayer, roomCardLayer, residentLayer);

let scene: Scene;
let snapshot: HomeSnapshot = {};
let selectedId: string | null = null;
const washCommandsInFlight = new Set<string>();
let toastTimer = 0;
let cameraScale = 1;
let cameraX = 0;
let cameraY = 0;
let residentView: ResidentView | null = null;
let residentManual = false;
let nearbyDeviceId: string | null = null;
let eventSource: EventSource | null = null;
const movementKeys = new Set<string>();
const deviceViews = new Map<string, DeviceView>();
const roomGlows = new Map<string, Graphics>();
const roomEnvironment = new Map<string, Text>();
const previousPower = new Map<string, boolean | null>();
const roomReadings = createRoomReadings(refreshSnapshot);
const alertCommandsInFlight = new Set<string>();

const titleCase = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
const compactName = (device: HomeDevice, authored?: SceneDevice) => titleCase(authored?.sprite || device.device_type);
const sceneDevice = (id: string) => scene.devices.find((device) => device.device_id === id);
function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2600);
}

async function drawTileMap(): Promise<void> {
  const tilesets = [...(scene.tilesets || [])].sort((a, b) => a.firstgid - b.firstgid);
  const atlas = scene.tile_atlas;
  if ((!tilesets.length && !atlas) || !scene.tile_layers?.length) return;

  const sheets = new Map<string, Texture>();
  if (atlas) sheets.set(atlas.image, await Assets.load<Texture>(atlas.image));
  else await Promise.all(tilesets.map(async (tileset) => sheets.set(tileset.image, await Assets.load<Texture>(tileset.image))));
  for (const sheet of sheets.values()) sheet.source.scaleMode = "nearest";
  const atlasIds = new Map(atlas?.gids.map((gid, index) => [gid, index]) || []);
  const textureCache = new Map<string, Texture>();
  const flipHorizontal = 0x80000000;
  const flipVertical = 0x40000000;
  const flipDiagonal = 0x20000000;
  const gidMask = ~(flipHorizontal | flipVertical | flipDiagonal);

  for (const layer of scene.tile_layers) {
    const layerView = new Container();
    layerView.label = layer.name;
    layerView.alpha = layer.opacity;
    layer.data.forEach((rawGid, index) => {
      if (!rawGid) return;
      const unsignedGid = rawGid >>> 0;
      const gid = (unsignedGid & gidMask) >>> 0;
      const tileset = [...tilesets].reverse().find((entry) => gid >= entry.firstgid && gid < entry.firstgid + entry.tilecount);
      const atlasId = atlasIds.get(gid);
      if (!tileset && atlasId === undefined) return;

      const tileId = atlasId ?? gid - tileset!.firstgid;
      const image = atlas?.image || tileset!.image;
      const columns = atlas?.columns || tileset!.columns;
      const tilewidth = atlas?.tilewidth || tileset!.tilewidth;
      const tileheight = atlas?.tileheight || tileset!.tileheight;
      const cacheKey = `${image}:${tileId}`;
      let texture = textureCache.get(cacheKey);
      if (!texture) {
        const sheet = sheets.get(image)!;
        texture = new Texture({
          source: sheet.source,
          frame: new Rectangle(
            (tileId % columns) * tilewidth,
            Math.floor(tileId / columns) * tileheight,
            tilewidth,
            tileheight,
          ),
        });
        textureCache.set(cacheKey, texture);
      }

      const tile = new Sprite(texture);
      tile.roundPixels = true;
      const column = index % layer.width;
      const row = Math.floor(index / layer.width);
      const horizontal = Boolean(unsignedGid & flipHorizontal);
      const vertical = Boolean(unsignedGid & flipVertical);
      const diagonal = Boolean(unsignedGid & flipDiagonal);
      tile.position.set((column + (horizontal ? 1 : 0)) * UNIT, (row + (vertical ? 1 : 0)) * UNIT);
      tile.scale.set((horizontal ? -1 : 1) * UNIT / tilewidth, (vertical ? -1 : 1) * UNIT / tileheight);
      if (diagonal) {
        tile.rotation = Math.PI / 2;
        tile.position.x += UNIT;
      }
      layerView.addChild(tile);
    });
    tileMapLayer.addChild(layerView);
  }
}

async function loadResidentFrames(runAsset: string, idleAsset: string): Promise<{ idle: ResidentFrameTextures; walk: ResidentFrameTextures }> {
  const resident = scene.resident!;
  const [runSheet, idleSheet] = await Promise.all([
    Assets.load<Texture>(runAsset),
    Assets.load<Texture>(idleAsset),
  ]);
  runSheet.source.scaleMode = "nearest";
  idleSheet.source.scaleMode = "nearest";
  const textureFor = (sheet: Texture, id: number) => {
    const columns = Math.floor(sheet.source.width / resident.frame.width);
    return new Texture({
      source: sheet.source,
      frame: new Rectangle(
        (id % columns) * resident.frame.width,
        Math.floor(id / columns) * resident.frame.height,
        resident.frame.width,
        resident.frame.height,
      ),
    });
  };
  return {
    idle: Object.fromEntries(Object.entries(resident.animations.idle).map(([direction, ids]) => [direction, ids.map((id) => textureFor(idleSheet, id))])),
    walk: Object.fromEntries(Object.entries(resident.animations.walk).map(([direction, ids]) => [direction, ids.map((id) => textureFor(runSheet, id))])),
  } as { idle: ResidentFrameTextures; walk: ResidentFrameTextures };
}

async function createResident(): Promise<void> {
  const resident = scene.resident;
  if (!resident) return;
  const frames = await loadResidentFrames(resident.asset, resident.idle_asset);

  const container = new Container();
  container.position.set(resident.pos[0] * UNIT, resident.pos[1] * UNIT);
  container.eventMode = "static";
  container.cursor = "help";
  container.hitArea = new Rectangle(-30, -108, 60, 110);

  const shadow = new Graphics().ellipse(0, -2, 16, 7).fill({ color: 0x080b09, alpha: 0.36 });
  const sprite = new Sprite(frames.idle.down[0]);
  sprite.anchor.set(0.5, 1);
  sprite.width = 54;
  sprite.height = 108;
  sprite.roundPixels = true;

  const nameTag = new Container();
  const nameTagBack = new Graphics()
    .roundRect(-29, -104, 58, 17, 7)
    .fill({ color: 0x101713, alpha: 0.9 })
    .stroke({ color: 0xd8f36a, alpha: 0.42, width: 1 });
  const nameTagText = new Text({
    text: resident.name,
    style: { fill: 0xf1f7d4, fontFamily: "DM Sans", fontSize: 8, fontWeight: "700", align: "center" },
  });
  nameTagText.anchor.set(0.5);
  nameTagText.position.set(0, -95.5);
  nameTag.addChild(nameTagBack, nameTagText);

  const bubble = new Container();
  const bubbleBack = new Graphics()
    .roundRect(-52, -142, 104, 35, 9)
    .fill({ color: 0x0e1511, alpha: 0.94 })
    .stroke({ color: 0xd8f36a, alpha: 0.28, width: 1 });
  const bubbleText = new Text({
    text: `${resident.name}\nExploring home`,
    style: { fill: 0xf1f5ee, fontFamily: "DM Sans", fontSize: 9, fontWeight: "600", align: "center", lineHeight: 11 },
  });
  bubbleText.anchor.set(0.5, 0);
  bubbleText.position.set(0, -137);
  bubble.addChild(bubbleBack, bubbleText);
  bubble.visible = false;

  container.addChild(shadow, sprite, nameTag, bubble);
  container.on("pointerover", () => {
    bubble.visible = true;
    container.scale.set(1.04);
  });
  container.on("pointerout", () => {
    bubble.visible = false;
    container.scale.set(1);
  });
  residentLayer.addChild(container);

  const living = scene.rooms.find((room) => room.id.includes("living"));
  const [x, y, width, height] = living?.rect || [1, 5.3, 12, 7.7];
  residentView = {
    container,
    sprite,
    nameTag: nameTagText,
    bubbleText,
    frames,
    // Keyboard movement can explore the full authored map. The living-room
    // values above are only used for the automatic showcase waypoints.
    bounds: [1.25 * UNIT, 0.65 * UNIT, (scene.grid.w - 1.25) * UNIT, (scene.grid.h - 2.25) * UNIT],
    waypoints: [
      [x + width * 0.56, resident.pos[1]],
      [x + width * 0.84, resident.pos[1]],
    ].map(([px, py]) => [px * UNIT, py * UNIT]),
    waypoint: 0,
    direction: "down",
    elapsed: 0,
    frameElapsed: 0,
    frameIndex: 0,
    pause: 900,
  };
}

async function selectResident(characterId: string): Promise<void> {
  const view = residentView;
  const character = scene.characters?.find((entry) => entry.id === characterId);
  if (!view || !character) return;
  view.frames = await loadResidentFrames(character.asset, character.idle_asset);
  view.frameIndex = 0;
  view.frameElapsed = 0;
  view.nameTag.text = character.name;
  view.bubbleText.text = `${character.name}\nExploring home`;
  setResidentFrame(view, false, 0);
  showToast(`${character.name} is now home`);
}

function setupCharacterPicker(): void {
  const select = document.querySelector<HTMLSelectElement>("#character-select")!;
  for (const character of scene.characters || []) {
    const option = document.createElement("option");
    option.value = character.id;
    option.textContent = character.name;
    select.appendChild(option);
  }
  select.value = "adam";
  select.addEventListener("change", () => void selectResident(select.value));
}

function setResidentFrame(resident: ResidentView, moving: boolean, deltaMs: number): void {
  const animation = resident.frames[moving ? "walk" : "idle"][resident.direction];
  if (!moving) {
    resident.frameIndex = 0;
    resident.frameElapsed = 0;
  } else {
    resident.frameElapsed += deltaMs;
    if (resident.frameElapsed >= scene.resident!.frame.duration_ms) {
      resident.frameElapsed %= scene.resident!.frame.duration_ms;
      resident.frameIndex = (resident.frameIndex + 1) % animation.length;
    }
  }
  resident.sprite.texture = animation[resident.frameIndex % animation.length];
  resident.sprite.y = 0;
}

function residentCollides(x: number, y: number): boolean {
  for (const [tileX, tileY, tileWidth, tileHeight] of COLLISION_RECTS) {
    const left = tileX * UNIT;
    const top = tileY * UNIT;
    const right = (tileX + tileWidth) * UNIT;
    const bottom = (tileY + tileHeight) * UNIT;
    const closestX = Math.max(left, Math.min(x, right));
    const closestY = Math.max(top, Math.min(y, bottom));
    if ((x - closestX) ** 2 + (y - closestY) ** 2 < RESIDENT_RADIUS ** 2) return true;
  }
  return false;
}

function moveResident(resident: ResidentView, dx: number, dy: number): void {
  const [left, top, right, bottom] = resident.bounds;
  const nextX = Math.min(right, Math.max(left, resident.container.x + dx));
  if (!residentCollides(nextX, resident.container.y)) resident.container.x = nextX;
  const nextY = Math.min(bottom, Math.max(top, resident.container.y + dy));
  if (!residentCollides(resident.container.x, nextY)) resident.container.y = nextY;
}

function updateResident(deltaMs: number): void {
  const resident = residentView;
  if (!resident) return;

  const horizontal = Number(movementKeys.has("arrowright") || movementKeys.has("d"))
    - Number(movementKeys.has("arrowleft") || movementKeys.has("a"));
  const vertical = Number(movementKeys.has("arrowdown") || movementKeys.has("s"))
    - Number(movementKeys.has("arrowup") || movementKeys.has("w"));
  if (residentManual) {
    if (!horizontal && !vertical) {
      setResidentFrame(resident, false, deltaMs);
      return;
    }
    const magnitude = Math.hypot(horizontal, vertical);
    const step = 90 * deltaMs / 1000;
    moveResident(resident, horizontal / magnitude * step, vertical / magnitude * step);
    resident.direction = Math.abs(horizontal) >= Math.abs(vertical)
      ? (horizontal < 0 ? "left" : "right")
      : (vertical < 0 ? "up" : "down");
    setResidentFrame(resident, true, deltaMs);
    return;
  }
  if (resident.pause > 0) {
    resident.pause -= deltaMs;
    resident.sprite.y = 0;
    setResidentFrame(resident, false, deltaMs);
    return;
  }

  const [targetX, targetY] = resident.waypoints[resident.waypoint];
  const dx = targetX - resident.container.x;
  const dy = targetY - resident.container.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3) {
    resident.waypoint = (resident.waypoint + 1) % resident.waypoints.length;
    resident.pause = 900 + Math.random() * 1100;
    return;
  }

  // Keep the showcase walk side-on. The sheet's rear-facing frames are very
  // hair-heavy and read like a cropped head at UI scale.
  resident.direction = dx < 0 ? "left" : "right";
  const step = Math.min(distance, 30 * deltaMs / 1000);
  resident.container.x += dx / distance * step;
  resident.container.y += dy / distance * step;
  resident.elapsed += deltaMs;
  resident.sprite.y = 0;
  setResidentFrame(resident, true, deltaMs);
}

function distanceToDevice(view: DeviceView, x: number, y: number): number {
  const authored = sceneDevice(view.device.device_id);
  if (!authored?.asset) return Math.hypot(x - view.container.x, y - view.container.y);
  const width = authored.size[0] * UNIT;
  const height = authored.size[1] * UNIT;
  const closestX = Math.max(view.container.x, Math.min(x, view.container.x + width));
  const closestY = Math.max(view.container.y - height, Math.min(y, view.container.y));
  return Math.hypot(x - closestX, y - closestY);
}

function updateNearbyDevice(): void {
  const resident = residentView;
  let nextId: string | null = null;
  let nearest = 82;
  if (resident) {
    for (const [id, view] of deviceViews) {
      const distance = distanceToDevice(view, resident.container.x, resident.container.y);
      if (distance < nearest) {
        nearest = distance;
        nextId = id;
      }
    }
  }
  if (nextId === nearbyDeviceId) return;
  nearbyDeviceId = nextId;
  for (const [id, view] of deviceViews) {
    view.halo.visible = id === nearbyDeviceId || id === selectedId || powerState(view.device) === true;
  }
  nearbyPrompt.classList.toggle("show", nextId !== null);
  if (nextId) {
    const view = deviceViews.get(nextId)!;
    nearbyPrompt.querySelector("span")!.textContent = `Inspect ${compactName(view.device, sceneDevice(nextId))}`;
  }
}

// Positions in room-relative tiles keep the cards away from the demo's fixtures.
const roomCardPositions: Readonly<Record<string, [left: number, bottom: number]>> = {
  living_room: [0.42, 4.34],
  kitchen: [0.42, 0.28],
  bedroom: [0.92, 0.40],
  bathroom: [1.08, 0.36],
};

function drawRoomCard(room: SceneRoom): void {
  const [roomX, roomY, , roomHeight] = room.rect;
  const [left, bottom] = roomCardPositions[room.id] ?? [0.35, 0.35];
  const card = new Container();
  card.position.set((roomX + left) * UNIT, (roomY + roomHeight - bottom) * UNIT - 45);
  const plate = new Graphics()
    .roundRect(0, 0, 166, 45, 8)
    .fill({ color: 0x101713, alpha: 0.96 })
    .stroke({ color: 0xb8c9bb, alpha: 0.35, width: 1 });
  const title = new Text({
    text: room.label,
    resolution: 2,
    style: { fill: 0xffffff, fontFamily: "Inter, system-ui, sans-serif", fontSize: 17, fontWeight: "700" },
  });
  title.position.set(10, 4);
  const env = new Text({
    text: "—",
    resolution: 2,
    style: { fill: 0xd7e4d8, fontFamily: "Inter, system-ui, sans-serif", fontSize: 14, fontWeight: "600" },
  });
  env.position.set(10, 25);
  card.addChild(plate, title, env);
  roomCardLayer.addChild(card);
  roomEnvironment.set(room.id, env);
}

function drawRoom(room: SceneRoom): void {
  const [x, y, width, height] = room.rect.map((value) => value * UNIT);
  if (scene.tile_layers?.length) {
    const glow = new Graphics()
      .rect(x + 6, y + 6, width - 12, height - 12)
      .fill({ color: 0xffe39a, alpha: 0.13 })
      .rect(x + 18, y + 18, width - 36, height - 36)
      .fill({ color: 0xfff0b7, alpha: 0.08 });
    glow.visible = false;
    glowLayer.addChild(glow);
    roomGlows.set(room.id, glow);
    return;
  }
  const isWetRoom = room.id.includes("kitchen") || room.id.includes("bath");
  const floorColor = room.id.includes("bath") ? 0x8a948d : room.id.includes("kitchen") ? 0x8b877a : room.id.includes("bed") ? 0x8a725c : 0x806b55;
  const shadow = new Graphics().rect(x + 11, y + 14, width, height).fill({ color: 0x050806, alpha: 0.36 });
  const floor = new Graphics()
    .rect(x, y, width, height)
    .fill({ color: floorColor, alpha: 0.92 })
    .stroke({ color: 0xe4e1d5, alpha: 0.76, width: 10 });
  roomLayer.addChild(shadow, floor);

  const pattern = new Graphics();
  if (isWetRoom) {
    const tileSize = room.id.includes("bath") ? 23 : 32;
    for (let px = x + FLOOR_INSET; px < x + width - FLOOR_INSET; px += tileSize) {
      pattern.moveTo(px, y + FLOOR_INSET).lineTo(px, y + height - FLOOR_INSET);
    }
    for (let py = y + FLOOR_INSET; py < y + height - FLOOR_INSET; py += tileSize) {
      pattern.moveTo(x + FLOOR_INSET, py).lineTo(x + width - FLOOR_INSET, py);
    }
    pattern.stroke({ color: 0xf4f1e8, alpha: 0.11, width: 1 });
  } else {
    const plankHeight = 17;
    for (let py = y + FLOOR_INSET; py < y + height - FLOOR_INSET; py += plankHeight) {
      pattern.moveTo(x + FLOOR_INSET, py).lineTo(x + width - FLOOR_INSET, py);
      const row = Math.round((py - y) / plankHeight);
      for (let px = x + FLOOR_INSET + (row % 2 ? 46 : 13); px < x + width - FLOOR_INSET; px += 68) {
        pattern.moveTo(px, py).lineTo(px, Math.min(py + plankHeight, y + height - FLOOR_INSET));
      }
    }
    pattern.stroke({ color: 0x372a20, alpha: 0.13, width: 1 });
  }
  roomLayer.addChild(pattern);

  const architecture = new Graphics();
  // Windows and door swings make the authored rectangles read as a floor plan.
  const windowColor = 0xa9dce0;
  if (room.id.includes("kitchen") || room.id.includes("bed")) {
    architecture.rect(x + width * 0.32, y - 6, width * 0.34, 8).fill({ color: windowColor, alpha: 0.9 });
    architecture.moveTo(x + width * 0.32, y + 4).lineTo(x + width * 0.66, y + 4).stroke({ color: 0xffffff, alpha: 0.42, width: 2 });
  }
  if (room.id.includes("living")) {
    architecture.rect(x - 6, y + height * 0.35, 8, height * 0.34).fill({ color: windowColor, alpha: 0.9 });
  }
  const doorX = room.id.includes("living") || room.id.includes("kitchen") ? x + width - 4 : x - 4;
  const doorY = y + Math.min(height * 0.52, height - 58);
  architecture.rect(doorX - 7, doorY - 3, 15, 54).fill({ color: floorColor, alpha: 1 });
  const hingeX = room.id.includes("living") || room.id.includes("kitchen") ? doorX - 2 : doorX + 2;
  const direction = room.id.includes("living") || room.id.includes("kitchen") ? -1 : 1;
  architecture.moveTo(hingeX, doorY + 48).lineTo(hingeX + direction * 42, doorY + 48).stroke({ color: 0xf4eee0, alpha: 0.72, width: 3 });
  architecture.arc(hingeX, doorY + 48, 42, direction < 0 ? Math.PI : 0, -Math.PI / 2).stroke({ color: 0xf4eee0, alpha: 0.22, width: 1.5 });
  roomLayer.addChild(architecture);

  const glow = new Graphics().rect(x + 6, y + 6, width - 12, height - 12).fill({ color: 0xffe99a, alpha: 0.16 });
  glow.visible = false;
  glowLayer.addChild(glow);
  roomGlows.set(room.id, glow);
  drawFurniture(room);
}

function drawFurniture(room: SceneRoom): void {
  const [rx, ry, rw, rh] = room.rect.map((value) => value * UNIT);
  const g = new Graphics();
  const outline = { color: 0x25251f, alpha: 0.38, width: 2 };
  const linen = 0xc9bba7;
  const wood = 0x493b30;
  const darkWood = 0x302923;
  const porcelain = 0xd8ddd7;

  if (room.id.includes("living")) {
    // Woven rug, sofa with individual cushions, coffee table, media console and plant.
    g.roundRect(rx + rw * 0.26, ry + rh * 0.42, rw * 0.42, rh * 0.42, 5).fill({ color: 0xb39a79, alpha: 0.66 });
    for (let i = 0; i < 7; i++) g.moveTo(rx + rw * 0.27, ry + rh * (0.45 + i * 0.052)).lineTo(rx + rw * 0.67, ry + rh * (0.45 + i * 0.052));
    g.stroke({ color: 0xe7d9bf, alpha: 0.16, width: 2 });
    g.roundRect(rx + rw * 0.08, ry + rh * 0.37, rw * 0.25, rh * 0.42, 12).fill({ color: 0x64766b }).stroke(outline);
    g.roundRect(rx + rw * 0.10, ry + rh * 0.42, rw * 0.21, rh * 0.16, 7).fill({ color: 0x84958a }).stroke(outline);
    g.roundRect(rx + rw * 0.10, ry + rh * 0.60, rw * 0.21, rh * 0.15, 7).fill({ color: 0x7b8e82 }).stroke(outline);
    g.roundRect(rx + rw * 0.07, ry + rh * 0.34, rw * 0.27, rh * 0.07, 7).fill({ color: 0x52645a });
    g.roundRect(rx + rw * 0.44, ry + rh * 0.53, rw * 0.17, rh * 0.19, 10).fill({ color: wood }).stroke(outline);
    g.roundRect(rx + rw * 0.46, ry + rh * 0.55, rw * 0.13, rh * 0.15, 8).stroke({ color: 0xa88e72, alpha: 0.46, width: 1.5 });
    g.roundRect(rx + rw * 0.74, ry + rh * 0.38, rw * 0.16, rh * 0.09, 4).fill({ color: darkWood }).stroke(outline);
    g.circle(rx + rw * 0.85, ry + rh * 0.72, 17).fill({ color: 0x475f48 }).stroke(outline);
    g.circle(rx + rw * 0.82, ry + rh * 0.68, 9).fill({ color: 0x6f8d65 }).circle(rx + rw * 0.87, ry + rh * 0.66, 8).fill({ color: 0x789a70 });
  } else if (room.id.includes("kitchen")) {
    // Perimeter cabinets, counter, sink, island and stools.
    g.rect(rx + rw * 0.08, ry + rh * 0.27, rw * 0.67, rh * 0.18).fill({ color: 0x525d55 }).stroke(outline);
    g.rect(rx + rw * 0.08, ry + rh * 0.27, rw * 0.67, 7).fill({ color: 0xd2c9b7 });
    for (let i = 1; i < 5; i++) g.moveTo(rx + rw * (0.08 + i * 0.134), ry + rh * 0.32).lineTo(rx + rw * (0.08 + i * 0.134), ry + rh * 0.44);
    g.stroke({ color: 0x29312c, alpha: 0.4, width: 1.5 });
    g.roundRect(rx + rw * 0.40, ry + rh * 0.285, rw * 0.13, rh * 0.105, 7).fill({ color: 0x708688 }).stroke({ color: 0xe4ece9, alpha: 0.5, width: 2 });
    g.moveTo(rx + rw * 0.465, ry + rh * 0.29).bezierCurveTo(rx + rw * 0.465, ry + rh * 0.22, rx + rw * 0.50, ry + rh * 0.22, rx + rw * 0.50, ry + rh * 0.29).stroke({ color: 0xd6ded9, alpha: 0.8, width: 3 });
    g.roundRect(rx + rw * 0.30, ry + rh * 0.63, rw * 0.34, rh * 0.22, 6).fill({ color: 0x59675d }).stroke(outline);
    g.rect(rx + rw * 0.30, ry + rh * 0.63, rw * 0.34, 7).fill({ color: 0xd4ccbb });
    g.circle(rx + rw * 0.38, ry + rh * 0.92, 11).fill({ color: 0x3e4841 }).circle(rx + rw * 0.55, ry + rh * 0.92, 11).fill({ color: 0x3e4841 });
  } else if (room.id.includes("bed")) {
    // Bed with pillows and folded duvet, nightstands, runner and wardrobe.
    g.roundRect(rx + rw * 0.15, ry + rh * 0.30, rw * 0.56, rh * 0.59, 9).fill({ color: darkWood }).stroke(outline);
    g.roundRect(rx + rw * 0.18, ry + rh * 0.34, rw * 0.50, rh * 0.51, 7).fill({ color: linen });
    g.roundRect(rx + rw * 0.21, ry + rh * 0.37, rw * 0.20, rh * 0.15, 8).fill({ color: 0xeee7db }).stroke({ color: 0x8c8275, alpha: 0.25, width: 1 });
    g.roundRect(rx + rw * 0.44, ry + rh * 0.37, rw * 0.20, rh * 0.15, 8).fill({ color: 0xeee7db }).stroke({ color: 0x8c8275, alpha: 0.25, width: 1 });
    g.roundRect(rx + rw * 0.18, ry + rh * 0.56, rw * 0.50, rh * 0.29, 5).fill({ color: 0x71817a });
    for (const sx of [0.04, 0.75]) g.roundRect(rx + rw * sx, ry + rh * 0.39, rw * 0.14, rh * 0.20, 5).fill({ color: wood }).stroke(outline);
    g.rect(rx + rw * 0.77, ry + rh * 0.68, rw * 0.15, rh * 0.25).fill({ color: 0x9d866b, alpha: 0.75 });
  } else if (room.id.includes("bath")) {
    // Bathtub, vanity with basin, toilet and bath mat.
    g.roundRect(rx + rw * 0.10, ry + rh * 0.25, rw * 0.34, rh * 0.57, 18).fill({ color: porcelain }).stroke(outline);
    g.roundRect(rx + rw * 0.14, ry + rh * 0.31, rw * 0.26, rh * 0.44, 14).fill({ color: 0x879fa0 }).stroke({ color: 0xf3f5ee, alpha: 0.45, width: 3 });
    g.circle(rx + rw * 0.27, ry + rh * 0.30, 4).fill({ color: 0xbfcac7 });
    g.roundRect(rx + rw * 0.60, ry + rh * 0.25, rw * 0.28, rh * 0.22, 5).fill({ color: 0x59665e }).stroke(outline);
    g.ellipse(rx + rw * 0.74, ry + rh * 0.35, rw * 0.09, rh * 0.07).fill({ color: porcelain }).stroke({ color: 0xa7b2ad, alpha: 0.6, width: 2 });
    g.roundRect(rx + rw * 0.64, ry + rh * 0.61, rw * 0.18, rh * 0.24, 12).fill({ color: porcelain }).stroke(outline);
    g.ellipse(rx + rw * 0.73, ry + rh * 0.69, rw * 0.07, rh * 0.09).fill({ color: 0x829395 }).stroke({ color: 0xffffff, alpha: 0.55, width: 3 });
    g.roundRect(rx + rw * 0.47, ry + rh * 0.58, rw * 0.10, rh * 0.28, 3).fill({ color: 0xb89c78, alpha: 0.68 });
  }
  furnitureLayer.addChild(g);
}

function drawIcon(graphics: Graphics, type: string, active: boolean | null): void {
  graphics.clear();
  const strokeColor = active ? 0xe6f879 : 0xe6e9e3;
  const body = active ? 0xaac158 : 0x768179;
  const line = { color: strokeColor, alpha: active ? 0.95 : 0.72, width: 2 };
  // Every appliance gets a grounded shadow, but no generic circular UI badge.
  graphics.ellipse(2, 17, 18, 6).fill({ color: 0x070907, alpha: 0.28 });

  if (type.includes("light")) {
    graphics.circle(0, -3, 17).fill({ color: active ? 0xffe896 : 0x56605a, alpha: active ? 0.24 : 0.24 });
    graphics.moveTo(-12, 13).lineTo(-7, -2).quadraticCurveTo(0, -16, 7, -2).lineTo(12, 13).closePath().fill({ color: active ? 0xf2dfa1 : 0xa7aaa2 }).stroke(line);
    graphics.rect(-14, 13, 28, 4).fill({ color: 0x4c514c });
    graphics.circle(0, -3, 4).fill({ color: active ? 0xfff3b0 : 0x626b64 });
  } else if (type === "tv") {
    graphics.roundRect(-21, -14, 42, 27, 3).fill({ color: 0x171b19 }).stroke({ color: 0x8c958f, alpha: 0.75, width: 3 });
    graphics.roundRect(-17, -10, 34, 19, 1).fill({ color: active ? 0x789fa3 : 0x26302d });
    if (active) graphics.moveTo(-14, 5).lineTo(-3, -5).lineTo(5, 1).lineTo(15, -7).stroke({ color: 0xd9f1d4, alpha: 0.54, width: 2 });
    graphics.moveTo(0, 13).lineTo(0, 18).moveTo(-9, 18).lineTo(9, 18).stroke({ color: 0x979e99, alpha: 0.8, width: 3 });
  } else if (type.includes("air_conditioner")) {
    graphics.roundRect(-23, -12, 46, 23, 6).fill({ color: 0xd6dbd6 }).stroke({ color: 0x66706a, alpha: 0.8, width: 2 });
    graphics.rect(-18, 3, 36, 5).fill({ color: 0x65716c });
    graphics.circle(15, -5, 2).fill({ color: active ? 0xcce85e : 0x788079 });
    if (active) for (const x of [-12, 0, 12]) graphics.moveTo(x, 12).bezierCurveTo(x - 4, 18, x + 5, 19, x, 24).stroke({ color: 0x9bdde1, alpha: 0.72, width: 2 });
  } else if (type.includes("oven") || type.includes("dishwasher") || type.includes("washer")) {
    const isDishwasher = type.includes("dishwasher");
    graphics.roundRect(-18, -21, 36, 40, 4).fill({ color: 0xb8c0bb }).stroke({ color: 0x59635d, alpha: 0.9, width: 2 });
    graphics.rect(-14, -16, 28, 5).fill({ color: 0x555f59 });
    graphics.circle(11, -14, 2).fill({ color: active ? 0xd8f36a : 0x737c76 });
    if (isDishwasher) {
      graphics.moveTo(-12, -7).lineTo(12, -7).stroke({ color: 0x69736d, alpha: 0.7, width: 2 });
      graphics.roundRect(-11, -2, 22, 14, 3).fill({ color: 0x8e9a94 });
    } else {
      graphics.circle(0, 3, 11).fill({ color: 0x465653 }).stroke({ color: 0xe0e5df, alpha: 0.6, width: 3 });
      graphics.circle(-3, 0, 4).fill({ color: 0x718d91, alpha: 0.75 });
    }
  } else if (type.includes("refrigerator") || type.includes("freezer")) {
    graphics.roundRect(-16, -25, 32, 47, 5).fill({ color: 0xc5cbc6 }).stroke({ color: 0x59635d, alpha: 0.88, width: 2 });
    graphics.moveTo(-16, -5).lineTo(16, -5).stroke({ color: 0x68726c, alpha: 0.72, width: 2 });
    graphics.roundRect(8, -18, 2.5, 10, 1).fill({ color: 0x5b625e });
    graphics.roundRect(8, 0, 2.5, 8, 1).fill({ color: 0x5b625e });
    graphics.circle(-9, -18, 2).fill({ color: active ? 0xd8f36a : 0x77817a });
  } else if (type === "rvc") {
    graphics.circle(0, 0, 18).fill({ color: 0x3e4742 }).stroke({ color: 0xaeb6b0, alpha: 0.7, width: 2.5 });
    graphics.arc(0, 0, 13, 0.15, Math.PI - 0.15).stroke({ color: body, alpha: 0.9, width: 3 });
    graphics.circle(0, -4, 4).fill({ color: active ? 0xd8f36a : 0x68736c });
    graphics.moveTo(-10, 11).lineTo(10, 11).stroke({ color: 0x1e2421, alpha: 0.8, width: 3 });
  } else if (type === "door_lock") {
    graphics.roundRect(-13, -20, 26, 38, 5).fill({ color: 0x34453d }).stroke(line);
    graphics.arc(0, -7, 5, Math.PI, 2 * Math.PI).stroke({ color: 0xe6e9e3, width: 2 });
    graphics.roundRect(-7, -7, 14, 12, 2).fill({ color: 0xe6e9e3 });
    graphics.circle(0, -2, 2).fill({ color: 0x34453d });
  } else if (type.includes("plug")) {
    graphics.roundRect(-12, -17, 24, 31, 6).fill({ color: 0xd5d8d2 }).stroke({ color: 0x59625d, alpha: 0.8, width: 2 });
    graphics.circle(-4, -6, 2).fill(0x4c544f).circle(4, -6, 2).fill(0x4c544f);
    graphics.moveTo(0, 1).lineTo(0, 7).stroke({ color: 0x4c544f, width: 2 });
    graphics.circle(8, 8, 2).fill({ color: active ? 0xd8f36a : 0x78817b });
  } else {
    graphics.roundRect(-16, -20, 32, 38, 7).fill({ color: 0x7b8980 }).stroke(line);
    graphics.rect(-10, -13, 20, 12).fill({ color: 0x39463f });
    graphics.circle(0, 8, 5).fill({ color: active ? 0xd8f36a : 0x5c6861 });
  }
}

function autoPosition(room: SceneRoom, index: number): [number, number] {
  const [x, y, width, height] = room.rect;
  const columns = Math.max(2, Math.floor(width / 2.2));
  return [x + 1.3 + (index % columns) * 1.65, y + 1.45 + Math.floor(index / columns) * 1.55];
}

function createDeviceView(roomId: string, device: HomeDevice, index: number): DeviceView {
  const authored = sceneDevice(device.device_id);
  const room = scene.rooms.find((entry) => entry.id === roomId) || scene.rooms[0];
  const authoredPos = authored?.pos || autoPosition(room, index);
  const [roomX, roomY, roomWidth, roomHeight] = room.rect;
  // Tiled tile objects use their bottom-left corner as the origin. Preserve that
  // authored position exactly; applying the fallback margins here moves wall and
  // counter-mounted devices away from the artwork they were placed against.
  const pos: [number, number] = authored
    ? authoredPos
    : [
        Math.min(roomX + roomWidth - 0.65, Math.max(roomX + 0.65, authoredPos[0])),
        Math.min(roomY + roomHeight - 0.78, Math.max(roomY + 1.15, authoredPos[1])),
      ];
  const container = new Container();
  const placed = layout.position(device.device_id) ?? pos;
  container.position.set(placed[0] * UNIT, placed[1] * UNIT);
  container.eventMode = "static";
  container.cursor = "pointer";
  const authoredScale = UNIT / scene.grid.tile;
  const authoredWidth = (authored?.size[0] || 1) * UNIT;
  const authoredHeight = (authored?.size[1] || 1) * UNIT;
  container.hitArea = authored?.asset
    ? new Rectangle(0, -authoredHeight, authoredWidth, authoredHeight)
    : new Rectangle(-30, -32, 60, 68);

  const halo = authored?.asset
    ? new Graphics().roundRect(-5, -authoredHeight - 5, authoredWidth + 10, authoredHeight + 10, 8).fill({ color: 0xffe995, alpha: 0.16 }).stroke({ color: 0xd8f36a, alpha: 0.6, width: 2 })
    : new Graphics().circle(0, 0, 30).fill({ color: 0xffe995, alpha: 0.13 }).stroke({ color: 0xd8f36a, alpha: 0.46, width: 1.5 });
  halo.visible = false;
  const icon = new Graphics();
  let sprite: Sprite | undefined;
  if (authored?.asset) {
    sprite = new Sprite(Texture.from(authored.asset));
    sprite.texture.source.scaleMode = "nearest";
    sprite.anchor.set(0, 1);
    sprite.scale.set(authoredScale);
    sprite.roundPixels = true;
  }
  const label = new Text({
    text: compactName(device, authored),
    style: { fill: 0xf3f5ef, fontFamily: "DM Sans", fontSize: 9, fontWeight: "600", align: "center" },
  });
  label.anchor.set(0.5, 0);
  label.position.set(authored?.asset ? authoredWidth / 2 : 0, authored?.asset ? 5 : 30);
  label.visible = false;
  const labelBubble = new Graphics()
    .roundRect(label.position.x - label.width / 2 - 8, label.position.y - 4, label.width + 16, 22, 7)
    .fill({ color: 0x0e1511, alpha: 0.92 })
    .stroke({ color: 0xffffff, alpha: 0.13, width: 1 });
  labelBubble.visible = false;
  container.addChild(halo);
  if (sprite) container.addChild(sprite);
  else container.addChild(icon);
  container.addChild(labelBubble, label);
  let alertBadge: Container | undefined;
  if (device.device_type === "door_lock") {
    alertBadge = new Container();
    alertBadge.position.set(14, -20);
    const badge = new Graphics().circle(0, 0, 10).fill(0xa82935).stroke({ color: 0xffc2c7, width: 2 });
    const mark = new Text({ text: "!", style: { fill: 0xffffff, fontSize: 13, fontWeight: "700" } });
    mark.anchor.set(0.5);
    alertBadge.addChild(badge, mark);
    alertBadge.visible = false;
    container.addChild(alertBadge);
  }
  container.on("pointerover", () => {
    halo.visible = true;
    labelBubble.visible = true;
    label.visible = true;
    container.scale.set(selectedId === device.device_id ? 1.06 : 1.035);
  });
  container.on("pointerout", () => {
    const selected = selectedId === device.device_id;
    halo.visible = selected || nearbyDeviceId === device.device_id || powerState(device) === true;
    labelBubble.visible = selected;
    label.visible = selected;
    container.scale.set(selectedId === device.device_id ? 1.06 : 1);
  });
  deviceLayer.addChild(container);
  return { container, icon, sprite, halo, labelBubble, label, alertBadge, device, roomId, defaultPosition: pos };
}

function updateView(view: DeviceView, device: HomeDevice): void {
  view.device = device;
  const active = powerState(device);
  if (view.alertBadge) view.alertBadge.visible = snapshot.security_alerts?.includes(device.device_id) ?? false;
  if (view.sprite) {
    view.sprite.alpha = active === false ? 0.72 : 1;
    view.sprite.tint = active === false ? 0xc6cec8 : 0xffffff;
  } else {
    drawIcon(view.icon, device.device_type, active);
  }
  view.halo.visible = active === true || selectedId === device.device_id || nearbyDeviceId === device.device_id;
  view.halo.scale.set(active ? 1 + Math.sin(performance.now() / 600) * 0.045 : 1);
  view.label.style.fill = active ? 0xf1f7d4 : 0xc9d3cb;
}

function syncSnapshot(next: HomeSnapshot): void {
  if (next.error) {
    connection.className = "connection error";
    connection.innerHTML = "<i></i> Simulator error";
    return;
  }
  const previousAlerts = new Set(snapshot.security_alerts);
  const alerts = new Set(next.security_alerts);
  const previousWorkflows = new Map(snapshot.workflows?.map(workflow => [workflow.workflow_id, workflow]));
  for (const workflow of next.workflows ?? []) {
    const previous = previousWorkflows.get(workflow.workflow_id);
    if (!previous) continue;
    if (previous.observed_changes) {
      workflow.observed_changes = previous.observed_changes;
    } else if (workflow.steps && (previous.status === "pending" || previous.status === "running") &&
      (workflow.status === "completed" || workflow.status === "failed")) {
      workflow.observed_changes = compareScheduledActions(snapshot, next, workflow.steps);
    }
  }
  snapshot = next;
  roomReadings.update(next);
  simulation.renderClock();
  connection.className = "connection live";
  connection.innerHTML = "<i></i> Live";
  virtualTime.textContent = next.current_time || "—";

  const rooms = next.rooms || {};
  const time = next.current_time ?? "—";
  const liveIds = new Set<string>();
  for (const [roomId, environment] of roomEnvironment) {
    const reading = formatRoomClimate(rooms[roomId]?.state);
    if (environment.text !== reading) environment.text = reading;
  }
  Object.entries(rooms).forEach(([roomId, room]) => {
    const glow = roomGlows.get(roomId);
    if (glow) {
      const levels = (room.devices ?? []).filter(device => device.device_type.includes("light") && powerState(device) === true);
      const brightest = Math.max(0, ...levels.map(device => brightnessPercent(device) ?? 100));
      glow.visible = brightest > 0;
      glow.alpha = 0.15 + 0.85 * brightest / 100;
    }

    (room.devices || []).forEach((device, index) => {
      liveIds.add(device.device_id);
      let view = deviceViews.get(device.device_id);
      if (!view && !scene.rooms.some((room) => room.id === roomId)) return;
      if (!view) {
        view = createDeviceView(roomId, device, index);
        deviceViews.set(device.device_id, view);
      }
      const currentPower = powerState(device);
      const priorPower = previousPower.get(device.device_id);
      if (priorPower !== undefined && priorPower !== currentPower && currentPower !== null) {
        showToast(`${compactName(device, sceneDevice(device.device_id))} turned ${currentPower ? "on" : "off"}`);
        logActivity({ time, kind: "device", text: `${titleCase(device.device_id)}: ${priorPower ? "on" : "off"} → ${currentPower ? "on" : "off"}` });
      }
      previousPower.set(device.device_id, currentPower);
      if (alerts.has(device.device_id) !== previousAlerts.has(device.device_id)) {
        const text = `${titleCase(roomId)} door lock: ${alerts.has(device.device_id) ? "simulated security alert" : "security alert cleared"}`;
        showToast(text);
        logActivity({ time, kind: "security", text, details: { device_id: device.device_id, active: alerts.has(device.device_id) } });
      }
      updateView(view, device);
    });
  });

  for (const [id, view] of deviceViews) {
    if (!liveIds.has(id)) {
      view.container.destroy({ children: true });
      deviceViews.delete(id);
      previousPower.delete(id);
    }
  }
  emptyState.classList.toggle("hidden", liveIds.size > 0);
  openDevices.disabled = deviceViews.size === 0;
  if (Array.from(inspectDevice.options, (option) => option.value).join("\n") !== [...deviceViews.keys()].join("\n")) {
    inspectDevice.replaceChildren(...Array.from(deviceViews, ([id, view]) =>
      new Option(`${titleCase(view.roomId)} · ${titleCase(id.slice(view.roomId.length + 1))}`, id)));
  }
  if (selectedId && deviceViews.has(selectedId)) renderInspector(deviceViews.get(selectedId)!);
  else if (selectedId) document.querySelector<HTMLButtonElement>("#close-inspector")!.click();
  if (next.current_tick !== undefined) {
    updateActivity({ tick: next.current_tick, time, rooms: Object.fromEntries(
      Object.entries(rooms).flatMap(([id, room]) => room.state ? [[id, room.state]] : []),
    ) }, next.workflows, next.clock?.paused);
  }
  commands.update(next);
}

function selectDevice(id: string): void {
  layout.stopMoving();
  inspectDevice.value = id;
  selectedId = id;
  for (const [deviceId, view] of deviceViews) {
    const selected = deviceId === id;
    view.container.scale.set(selected ? 1.06 : 1);
    view.halo.visible = selected || deviceId === nearbyDeviceId || powerState(view.device) === true;
    view.labelBubble.visible = selected;
    view.label.visible = selected;
  }
  const view = deviceViews.get(id);
  if (view) renderInspector(view);
  inspector.classList.add("open");
  commands.closeCompactConversation();
}

function renderInspector(view: DeviceView): void {
  layout.sync(view.device.device_id);
  const authored = sceneDevice(view.device.device_id);
  document.querySelector<HTMLElement>("#device-room")!.textContent = titleCase(view.roomId);
  document.querySelector<HTMLElement>("#device-name")!.textContent = compactName(view.device, authored);
  const status = document.querySelector<HTMLDivElement>("#device-status")!;
  const power = powerState(view.device);
  const isDoorLock = view.device.device_type === "door_lock";
  const alert = snapshot.security_alerts?.includes(view.device.device_id) ?? false;
  const locked = view.device.attributes["1.DoorLock.LockState"];
  const level = brightnessPercent(view.device);
  const statusText = alert ? "Simulated security alert"
    : isDoorLock ? locked === 1 ? "Locked" : locked === 2 ? "Unlocked" : "Lock state unknown"
    : power === null ? "Connected to simulator" : power && level !== undefined ? `Powered on · ${level}%`
    : power ? "Powered on" : "Powered off";
  status.classList.toggle("active", power === true);
  status.classList.toggle("alarm", alert);
  if (status.textContent !== statusText) status.textContent = statusText;

  const controls = document.querySelector<HTMLDivElement>("#device-controls")!;
  if (controls.dataset.deviceId !== view.device.device_id) {
    controls.dataset.deviceId = view.device.device_id;
    controls.replaceChildren();
    if (power !== null) {
      for (const [label, command] of [["Turn on", "On"], ["Turn off", "Off"]] as const) {
        const button = document.createElement("button");
        button.textContent = label;
        button.dataset.powerCommand = command;
        button.addEventListener("click", () => sendPowerCommand(view.device.device_id, command));
        controls.appendChild(button);
      }
    }
    if (view.device.device_type === "air_conditioner") {
      const hint = document.createElement("p");
      hint.id = "temperature-power-hint";
      hint.textContent = "Turn on the air conditioner to change its temperature settings.";
      const temperature = document.createElement("fieldset");
      temperature.dataset.temperatureControls = "";
      temperature.setAttribute("aria-label", "Temperature settings");
      addNumericControls(temperature, view.device);
      controls.append(hint, temperature);
    } else {
      addNumericControls(controls, view.device);
    }
    if (isDoorLock) {
      const button = document.createElement("button");
      button.dataset.securityAlert = "";
      button.addEventListener("click", () => void toggleSecurityAlert(view.device.device_id));
      controls.append(button);
    }
    if (view.device.device_type === "laundry_washer") {
      const cycle = document.createElement("p");
      cycle.className = "washer-status";
      cycle.dataset.washerStatus = "";
      controls.append(cycle);
      for (const action of ["Start", "Pause", "Resume", "Stop"]) {
        const button = document.createElement("button");
        button.dataset.washerCommand = action;
        button.textContent = action === "Start" ? "Start wash" : action;
        button.addEventListener("click", () => void sendWashCommand(view.device.device_id, action));
        controls.append(button);
      }
    }
  }
  controls.querySelectorAll<HTMLButtonElement>("[data-power-command]").forEach((button) => {
    const isOnButton = button.dataset.powerCommand === "On";
    button.disabled = isOnButton ? power === true : power === false;
    button.classList.toggle("on", isOnButton && power === true);
  });
  const temperature = controls.querySelector<HTMLFieldSetElement>("[data-temperature-controls]");
  if (temperature) {
    temperature.disabled = power !== true;
    const hint = controls.querySelector<HTMLElement>("#temperature-power-hint")!;
    hint.hidden = !temperature.disabled;
    if (temperature.disabled) temperature.setAttribute("aria-describedby", hint.id);
    else temperature.removeAttribute("aria-describedby");
  }
  const alertButton = controls.querySelector<HTMLButtonElement>("[data-security-alert]");
  if (alertButton) {
    alertButton.textContent = alert ? "Clear simulated alert" : "Simulate security alert";
    alertButton.disabled = alertCommandsInFlight.has(view.device.device_id) || simulation.isResetting();
  }
  controls.querySelectorAll<HTMLInputElement>("[data-attribute]").forEach((input) => {
    const live = view.device.attributes[input.dataset.attribute!];
    if (typeof live !== "number") return;
    const value = input.step === "1" ? String(Math.round(live * 100 / 254)) : (live / 100).toFixed(2);
    if (input.value === input.defaultValue && document.activeElement !== input) input.value = value;
    input.defaultValue = value;
  });
  const washerStatus = controls.querySelector<HTMLElement>("[data-washer-status]");
  if (washerStatus) {
    const state = view.device.attributes["1.OperationalState.OperationalState"];
    const remaining = view.device.attributes["1.OperationalState.CountdownTime"];
    const label = state === 1 ? "Washing" : state === 2 ? "Cycle paused" : state === 3 ? "Washer error" : "Idle";
    const countdown = typeof remaining === "number"
      ? ` · ${Math.floor(remaining / 60)}m ${remaining % 60}s left` : "";
    if (washerStatus.textContent !== label + countdown) washerStatus.textContent = label + countdown;
    controls.querySelectorAll<HTMLButtonElement>("[data-washer-command]").forEach(button => {
      const action = button.dataset.washerCommand;
      button.hidden = !(action === "Start" && state === 0 || action === "Pause" && state === 1 ||
        action === "Resume" && state === 2 || action === "Stop" && (state === 1 || state === 2));
      button.disabled = power !== true || washCommandsInFlight.has(view.device.device_id) || simulation.isResetting();
    });
  }

  const attrs = document.querySelector<HTMLDListElement>("#device-attributes")!;
  attrs.replaceChildren();
  Object.entries(view.device.attributes).slice(0, 18).forEach(([key, value]) => {
    const term = document.createElement("dt");
    term.textContent = key.split(".").slice(1).join(" · ");
    term.title = key;
    const description = document.createElement("dd");
    description.textContent = typeof value === "object" ? JSON.stringify(value) : String(value);
    attrs.append(term, description);
  });
}

async function toggleSecurityAlert(id: string): Promise<void> {
  const view = deviceViews.get(id);
  if (!view || alertCommandsInFlight.has(id) || simulation.isResetting()) return;
  alertCommandsInFlight.add(id);
  renderInspector(view);
  try {
    await api(`/api/virtual-home/devices/${encodeURIComponent(id)}/security-alert`, {
      method: "PUT", body: JSON.stringify({ active: !snapshot.security_alerts?.includes(id) }),
    });
    await refreshSnapshot().catch(() => { /* Live updates will reflect the alert. */ });
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not update security alert");
  } finally {
    alertCommandsInFlight.delete(id);
    const current = deviceViews.get(id);
    if (current && selectedId === id) renderInspector(current);
  }
}

async function sendWashCommand(id: string, action: string): Promise<void> {
  const view = deviceViews.get(id);
  if (!view || powerState(view.device) !== true || washCommandsInFlight.has(id) || simulation.isResetting()) return;
  washCommandsInFlight.add(id);
  if (id === selectedId) renderInspector(view);
  try {
    await deviceCommand(id, "OperationalState", action);
    await refreshSnapshot();
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Washer command failed");
  } finally {
    washCommandsInFlight.delete(id);
    const current = deviceViews.get(id);
    if (current && id === selectedId) renderInspector(current);
  }
}

function addNumericControls(target: HTMLElement, device: HomeDevice): void {
  for (const key of Object.keys(device.attributes)) {
    const [endpoint, cluster, attribute] = key.split(".");
    const brightness = device.device_type.includes("light") && cluster === "LevelControl" && attribute === "CurrentLevel";
    const setpoint = cluster === "Thermostat" && ["OccupiedCoolingSetpoint", "OccupiedHeatingSetpoint"].includes(attribute);
    if (!brightness && !setpoint) continue;

    const form = document.createElement("form");
    const label = document.createElement("label");
    label.textContent = brightness ? "Brightness (%)" : attribute.includes("Cooling") ? "Cooling target (°C)" : "Heating target (°C)";
    const input = document.createElement("input");
    input.type = "number";
    input.min = brightness ? "1" : "7";
    input.max = brightness ? "100" : "32";
    input.step = brightness ? "1" : "0.01";
    input.required = true;
    input.dataset.attribute = key;
    label.append(input);
    const apply = document.createElement("button");
    apply.textContent = "Set";
    form.append(label, apply);
    target.append(form);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (input.matches(":disabled") || apply.disabled) return;
      apply.disabled = true;
      const endpoint_id = Number(endpoint);
      const prefix = `/api/devices/${encodeURIComponent(device.device_id)}`;
      try {
        if (brightness) {
          await api(`${prefix}/commands`, { method: "POST", body: JSON.stringify({
            endpoint_id, cluster_id: cluster, command_id: "MoveToLevelWithOnOff",
            args: { Level: Math.max(1, Math.round(input.valueAsNumber * 254 / 100)), TransitionTime: 0 },
          }) });
        } else {
          await api(`${prefix}/attributes/write`, { method: "POST", body: JSON.stringify({
            endpoint_id, cluster_id: cluster, attribute_id: attribute, value: Math.round(input.valueAsNumber * 100),
          }) });
        }
        input.value = input.defaultValue;
        showToast("Setting updated");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Could not update device");
      } finally {
        apply.disabled = false;
      }
    });
  }
}

async function sendPowerCommand(deviceId: string, command: "On" | "Off"): Promise<void> {
  const controls = document.querySelectorAll<HTMLButtonElement>("#device-controls [data-power-command]");
  controls.forEach((button) => (button.disabled = true));
  try {
    await api(`/api/devices/${encodeURIComponent(deviceId)}/commands`, {
      method: "POST",
      body: JSON.stringify({ endpoint_id: 1, cluster_id: "OnOff", command_id: command, args: {} }),
    });
    showToast(`${command === "On" ? "Turning on" : "Turning off"} ${titleCase(deviceId)}`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Command failed");
    const view = deviceViews.get(deviceId);
    if (view && selectedId === deviceId) renderInspector(view);
  }
}

function resetCamera(): void {
  const worldWidth = scene.grid.w * UNIT;
  const worldHeight = scene.grid.h * UNIT;
  const header = document.querySelector(".topbar")!;
  const topSafe = Math.max(104, header.getBoundingClientRect().bottom + 12);
  document.querySelector<HTMLElement>("#app-shell")!.style.setProperty("--workspace-top", `${topSafe}px`);
  const bottomSafe = 64;
  cameraScale = Math.max(0.05, Math.min((app.screen.width - 28) / worldWidth, (app.screen.height - topSafe - bottomSafe) / worldHeight, 1.2));
  cameraX = (app.screen.width - worldWidth * cameraScale) / 2;
  cameraY = topSafe + (app.screen.height - topSafe - bottomSafe - worldHeight * cameraScale) / 2;
  world.scale.set(cameraScale);
  world.position.set(cameraX, cameraY);
}

function setupCamera(): void {
  let dragging = false;
  let pointer: number | undefined;
  let lastX = 0;
  let lastY = 0;
  app.canvas.addEventListener("pointerdown", (event) => {
    if (pointer !== undefined || event.button !== 0) return;
    pointer = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
  });
  app.canvas.addEventListener("pointermove", (event) => {
    if (pointer !== event.pointerId) return;
    if (!dragging) {
      if (Math.hypot(event.clientX - lastX, event.clientY - lastY) < 5) return;
      dragging = true;
      app.canvas.setPointerCapture(event.pointerId);
    }
    cameraX += event.clientX - lastX;
    cameraY += event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    world.position.set(cameraX, cameraY);
  });
  app.canvas.addEventListener("pointerup", (event) => {
    if (pointer !== event.pointerId) return;
    if (!dragging) {
      const rect = app.canvas.getBoundingClientRect();
      const point = {
        x: (event.clientX - rect.left) * app.screen.width / rect.width,
        y: (event.clientY - rect.top) * app.screen.height / rect.height,
      };
      const tile = world.toLocal(point);
      if (!layout.place(tile.x / UNIT, tile.y / UNIT)) {
        for (const [id, view] of [...deviceViews].reverse()) {
          const local = view.container.toLocal(point);
          if (view.container.hitArea?.contains(local.x, local.y)) {
            selectDevice(id);
            break;
          }
        }
      }
    }
    pointer = undefined;
    dragging = false;
  });
  app.canvas.addEventListener("pointercancel", () => { pointer = undefined; dragging = false; });
  app.canvas.addEventListener("pointerleave", () => { if (!dragging) pointer = undefined; });
  app.canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = app.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const previous = cameraScale;
    cameraScale = Math.min(2.2, Math.max(0.45, cameraScale * Math.exp(-event.deltaY * 0.001)));
    cameraX = px - ((px - cameraX) / previous) * cameraScale;
    cameraY = py - ((py - cameraY) / previous) * cameraScale;
    world.scale.set(cameraScale);
    world.position.set(cameraX, cameraY);
  }, { passive: false });
}

function setupResidentControls(): void {
  const supported = new Set(["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"]);
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    const target = event.target as HTMLElement | null;
    if (target?.matches("input, select, textarea, button, summary, #conversation-log, #workflow-summary")) return;
    if (key === "e") {
      if (!event.repeat && nearbyDeviceId) selectDevice(nearbyDeviceId);
      event.preventDefault();
      return;
    }
    if (!supported.has(key)) return;
    event.preventDefault();
    residentManual = true;
    movementKeys.add(key);
  });
  window.addEventListener("keyup", (event) => {
    const key = event.key.toLowerCase();
    if (movementKeys.delete(key)) event.preventDefault();
  });
  window.addEventListener("blur", () => movementKeys.clear());
}

function disconnectLiveUpdates(): void {
  eventSource?.close();
  eventSource = null;
}

function connectLiveUpdates(): void {
  if (eventSource || document.hidden) return;
  const source = new EventSource("/api/virtual-home/events");
  eventSource = source;
  source.addEventListener("home-state", (event) => syncSnapshot(JSON.parse((event as MessageEvent).data) as HomeSnapshot));
  source.onopen = () => {
    if (eventSource !== source) return;
    connection.className = "connection live";
    connection.innerHTML = "<i></i> Live";
  };
  source.onerror = () => {
    if (eventSource !== source) return;
    connection.className = "connection disconnected";
    connection.innerHTML = "<i></i> Reconnecting";
  };
}

async function resumeLiveUpdates(): Promise<void> {
  if (document.hidden) return;
  try {
    await refreshSnapshot();
  } catch { /* EventSource will retry after transient failures. */ }
  connectLiveUpdates();
}

async function refreshSnapshot(): Promise<void> {
  syncSnapshot(await api<HomeSnapshot>("/api/virtual-home/state"));
}

function setupLiveUpdates(): void {
  connectLiveUpdates();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) disconnectLiveUpdates();
    else void resumeLiveUpdates();
  });
  window.addEventListener("pagehide", disconnectLiveUpdates);
  window.addEventListener("pageshow", () => void resumeLiveUpdates());
}

async function start(): Promise<void> {
  try {
    const payload = await api<{ scene: Scene }>("/api/virtual-home/scene");
    scene = payload.scene;
    setupActivity(scene.rooms);
    roomReadings.initialize(scene.rooms);
    commands.initialize();
    const deviceAssets = scene.devices.flatMap((device) => device.asset ? [device.asset] : []);
    await Promise.all([
      drawTileMap(),
      deviceAssets.length ? Assets.load(deviceAssets) : Promise.resolve(),
      createResident(),
    ]);
    setupCharacterPicker();
    for (const room of scene.rooms) {
      drawRoom(room);
      drawRoomCard(room);
    }
    document.querySelector<HTMLButtonElement>("#open-settings")!.disabled = false;
    resetCamera();
    setupCamera();
    const resize = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = host;
      if (width <= 0 || height <= 0) return;
      if (app.screen.width !== width || app.screen.height !== height) renderer.resize(width, height);
      resetCamera();
    });
    resize.observe(host);
    resize.observe(document.querySelector(".topbar")!);
    setupResidentControls();
    try {
      const current = await api<HomeSnapshot>("/api/virtual-home/state");
      syncSnapshot(current);
      const hasDevices = Object.values(current.rooms || {}).some((room) => (room.devices?.length || 0) > 0);
      if (!hasDevices) await simulation.loadDemo();
    } catch { /* SSE reconnects. */ }

    setupLiveUpdates();
  } catch (error) {
    connection.className = "connection error";
    connection.innerHTML = "<i></i> Setup failed";
    showToast(error instanceof Error ? error.message : "Virtual home failed to start");
  }
}

openDevices.addEventListener("click", () => {
  if (inspectDevice.value) selectDevice(inspectDevice.value);
});
inspectDevice.addEventListener("change", () => selectDevice(inspectDevice.value));
document.querySelector<HTMLButtonElement>("#reset-view")!.addEventListener("click", resetCamera);
const closeInspector = document.querySelector<HTMLButtonElement>("#close-inspector")!;
closeInspector.addEventListener("click", () => {
  layout.stopMoving();
  inspector.classList.remove("open");
  selectedId = null;
  for (const view of deviceViews.values()) {
    view.container.scale.set(1);
    view.halo.visible = view.device.device_id === nearbyDeviceId || powerState(view.device) === true;
    view.labelBubble.visible = false;
    view.label.visible = false;
  }
});

const commands = createHomeCommands({
  getSnapshot: () => snapshot,
  getRooms: () => scene.rooms,
  getResidentRoom: () => {
    if (!residentView) return undefined;
    const x = residentView.container.x / UNIT, y = residentView.container.y / UNIT;
    return scene.rooms.find(({ rect: [rx, ry, w, h] }) => x >= rx && x <= rx + w && y >= ry && y <= ry + h)?.id;
  },
  isResetting: () => simulation.isResetting(),
  onOpenCompactConversation: () => {
    if (inspector.classList.contains("open")) closeInspector.click();
  },
  showToast,
});

const simulation = createSimulationControls({
  getScene: () => scene && ({ rooms: scene.rooms, devices: [...scene.devices, ...layout.added()] }),
  getSnapshot: () => snapshot,
  syncSnapshot,
  onReset: () => {
    layout.stopMoving();
    commands.reset();
    resetActivity();
    previousPower.clear();
    delete document.querySelector<HTMLDivElement>("#device-controls")!.dataset.deviceId;
  },
  commandBusy: () => commands.busy() || layout.busy() || washCommandsInFlight.size > 0 || alertCommandsInFlight.size > 0,
  showToast,
});

const layout = createLayoutEditor({
  getRooms: () => scene.rooms,
  getSelected: () => {
    const view = selectedId ? deviceViews.get(selectedId) : undefined;
    return view && { id: view.device.device_id, roomId: view.roomId };
  },
  onPosition: (id, position) => {
    const view = deviceViews.get(id);
    if (view) {
      const [x, y] = position ?? view.defaultPosition;
      view.container.position.set(x * UNIT, y * UNIT);
    }
  },
  refresh: async (id) => {
    await refreshSnapshot();
    if (id && deviceViews.has(id)) selectDevice(id);
  },
  isBusy: simulation.isResetting,
  showToast,
});

async function bootstrap(): Promise<void> {
  await appReady;
  host.appendChild(app.canvas);
  app.stage.addChild(world);
  const ticker = new Ticker();
  ticker.add((frameTicker) => {
    updateResident(frameTicker.deltaMS);
    updateNearbyDevice();
    for (const view of deviceViews.values()) {
      if (powerState(view.device) === true) view.halo.scale.set(1 + Math.sin(performance.now() / 600) * 0.045);
    }
    app.render();
  });
  ticker.start();
  await start();
}

void bootstrap().catch((error: unknown) => {
  connection.className = "connection error";
  connection.innerHTML = "<i></i> Setup failed";
  showToast(error instanceof Error ? error.message : "Virtual home failed to start");
});
