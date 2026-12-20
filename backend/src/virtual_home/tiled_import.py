"""Tiled `.tmj` -> `scene.json` import step for the virtual-home GUI.

This is an *import* step, not a runtime dependency. Tiled models static layout;
the 협약 requirement (A-1 가) is dynamic device state driving the visuals, so the
GUI renders from `scene.json` and the simulator's `/home/state`, never from the
`.tmj` directly. Re-run this only when the map is re-authored.

Coordinates are emitted in **tile units** rather than pixels, so the renderer is
resolution-independent and `sprite` stays a pure art hint the logic never reads.

Usage:
    python -m src.virtual_home.tiled_import assets/tiled/example_home.tmj scene.json
"""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

# Tiled packs orientation into the high bits of a GID.
FLIP_MASK = 0x80000000 | 0x40000000 | 0x20000000

# Tiled `tile.type` -> SimuHome `device_type`. Every value must exist in
# DEVICE_FACTORY; absent keys are treated as decor and skipped. The predecessor
# map in IITP_SmartHome predates the current catalog and flattened most
# appliances to `on_off_light` -- see the comments for what changed.
TYPE_MAP: dict[str, str] = {
    "ac": "air_conditioner",
    "oven": "oven",                       # was on_off_light; oven is a real type now
    "refrigerator": "refrigerator",
    "dish washer": "dishwasher",
    "washing machine": "laundry_washer",  # was "washing_machine", never a real type
    "robot vacuum": "rvc",                # was "robot_vacuum", never a real type
    "tv": "tv",
    "curtain": "window_covering_controller",
    "lamp": "dimmable_light",
    "hood": "on_off_light",
    "door lock": "door_lock",
    # Small appliances on a switched outlet, now that smart_plug exists.
    "toaster": "smart_plug",
    "coffee machine": "smart_plug",
    "microwave": "smart_plug",
    "multi cooker": "smart_plug",
}

# The authored map uses the 32 px editions of these licensed local packs.  The
# image files are served from ``assets/tiled/runtime`` but intentionally remain
# outside version control; users provide them from their own licensed archives.
TILESET_IMAGES: dict[str, dict[str, Any]] = {
    "Interiors_32x32.tsx": {
        "image": "tilesets/Interiors_32x32.png",
        "columns": 16,
        "tilecount": 17024,
    },
    "Modern_Office_32x32.tsx": {
        "image": "tilesets/Modern_Office_32x32.png",
        "columns": 16,
        "tilecount": 848,
    },
    "Room_Builder_32x32.tsx": {
        "image": "tilesets/Room_Builder_32x32.png",
        "columns": 76,
        "tilecount": 8588,
    },
}
MISSING_DEVICE_ART = {"curtain.png", "robot vacuum.png"}
RESIDENT_NAMES = (
    "Adam", "Alex", "Amelia", "Ash", "Bob", "Bruce", "Dan", "Edward",
    "Lucy", "Molly", "Pier", "Rob", "Roki", "Samuel",
)


def _snake(s: str) -> str:
    s = re.sub(r"[^A-Za-z0-9]+", "_", s.strip()).strip("_")
    return re.sub(r"_+", "_", s).lower()


def _gid_tiles(tmj: dict[str, Any]) -> dict[int, dict[str, Any]]:
    """Map global tile id to embedded tile metadata."""
    out: dict[int, dict[str, Any]] = {}
    for tileset in tmj["tilesets"]:
        first = tileset["firstgid"]
        for tile in tileset.get("tiles") or []:
            out[first + tile["id"]] = tile
    return out


def _visual_tilesets(tmj: dict[str, Any]) -> list[dict[str, Any]]:
    """Resolve known external Tiled tilesets to browser-loadable metadata."""
    resolved = []
    for tileset in tmj["tilesets"]:
        source = Path(tileset.get("source", "")).name
        spec = TILESET_IMAGES.get(source)
        if spec:
            resolved.append(
                {
                    "firstgid": tileset["firstgid"],
                    "image": f"/virtual-home-assets/{spec['image']}",
                    "columns": spec["columns"],
                    "tilecount": spec["tilecount"],
                    "tilewidth": tmj["tilewidth"],
                    "tileheight": tmj["tileheight"],
                }
            )
    return resolved


def _parse_rooms(objects: list[dict[str, Any]], tw: int, th: int) -> list[dict[str, Any]]:
    rooms = []
    for obj in objects:
        env = {p["name"]: p["value"] for p in (obj.get("properties") or [])}
        rooms.append(
            {
                "id": _snake(obj["name"]),
                "label": obj["name"],
                "rect": [
                    round(obj["x"] / tw, 2),
                    round(obj["y"] / th, 2),
                    round(obj["width"] / tw, 2),
                    round(obj["height"] / th, 2),
                ],
                "env": env,
            }
        )
    return rooms


def _room_containing(x: float, y: float, rooms: list[dict[str, Any]], tw: int, th: int) -> str | None:
    for room in rooms:
        rx, ry, rw, rh = room["rect"]
        if (rx * tw <= x <= (rx + rw) * tw) and (ry * th <= y <= (ry + rh) * th):
            return room["id"]
    return None


def convert(path: str | Path) -> tuple[dict[str, Any], list[tuple[str | None, str | None]]]:
    """Convert a Tiled map to a scene dict.

    Returns `(scene, skipped)`, where `skipped` lists `(tile_type, room_id)` for
    objects that were decor or fell outside every room rect.
    """
    tmj = json.loads(Path(path).read_text())
    tw, th = tmj["tilewidth"], tmj["tileheight"]
    gid_tiles = _gid_tiles(tmj)

    rooms: list[dict[str, Any]] = []
    raw_devices: list[dict[str, Any]] = []
    resident: dict[str, Any] | None = None
    for layer in tmj["layers"]:
        if layer.get("type") != "objectgroup":
            continue
        if layer["name"] == "Rooms":
            rooms = _parse_rooms(layer["objects"], tw, th)
        elif layer["name"] == "Devices":
            for obj in layer["objects"]:
                gid = obj.get("gid", 0) & ~FLIP_MASK
                tile = gid_tiles.get(gid, {})
                raw_devices.append(
                    {
                        "type": tile.get("type") if gid else obj.get("type"),
                        "image": tile.get("image"),
                        "x": obj["x"],
                        "y": obj["y"],
                        "w": obj.get("width", tw),
                        "h": obj.get("height", th),
                    }
                )
        elif layer["name"] == "Character" and layer.get("objects"):
            obj = layer["objects"][0]
            resident = {
                "name": "Resident",
                "pos": [round(obj["x"] / tw, 2), round(obj["y"] / th, 2)],
                "size": [round(obj.get("width", tw) / tw, 2), round(obj.get("height", th) / th, 2)],
                # Tiled owns the spawn point; this is the animated sheet its
                # external Premade_Character tileset references.  The compact
                # frame contract keeps Pixi independent of sheet internals.
                "asset": "/virtual-home-assets/characters/resident-adam-run.png",
                "idle_asset": "/virtual-home-assets/characters/resident-adam-idle.png",
                # The generator lays frames out on a 32x64 animation grid.
                # Treating the sheet as the nominal 32x32 Tiled grid samples
                # alternating halves of a sprite (head/body flicker).
                "frame": {"width": 32, "height": 64, "duration_ms": 90},
                "animations": {
                    "idle": {"left": [2], "up": [1], "right": [0], "down": [3]},
                    "walk": {
                        "left": [12, 13, 14, 15, 16, 17],
                        "up": [6, 7, 8, 9, 10, 11],
                        "right": [0, 1, 2, 3, 4, 5],
                        "down": [18, 19, 20, 21, 22, 23],
                    },
                },
            }

    counts: Counter[tuple[str, str]] = Counter()
    devices: list[dict[str, Any]] = []
    skipped: list[tuple[str | None, str | None]] = []
    for dev in raw_devices:
        device_type = TYPE_MAP.get(dev["type"] or "")
        # Tiled anchors tile objects at their bottom-left corner. Point
        # objects have zero size and use the position as-is.
        room_id = _room_containing(
            dev["x"] + dev["w"] / 2, dev["y"] - dev["h"] / 2, rooms, tw, th
        )
        if not device_type or not room_id:
            skipped.append((dev["type"], room_id))
            continue
        counts[(room_id, device_type)] += 1
        devices.append(
            {
                # Matches episode generation's `{room}_{type}_{index}` convention,
                # so an authored position also resolves for generated homes.
                "device_id": f"{room_id}_{device_type}_{counts[(room_id, device_type)]}",
                "device_type": device_type,
                "room_id": room_id,
                "pos": [round(dev["x"] / tw, 2), round(dev["y"] / th, 2)],
                "size": [round(dev["w"] / tw, 2), round(dev["h"] / th, 2)],
                "sprite": dev["type"],
                **(
                    {"asset": f"/virtual-home-assets/devices/{Path(dev['image']).name}"}
                    if dev.get("image")
                    and Path(dev["image"]).name not in MISSING_DEVICE_ART
                    else {}
                ),
            }
        )

    tile_layers = [
        {
            "name": layer["name"],
            "data": layer["data"],
            "width": layer["width"],
            "height": layer["height"],
            "opacity": layer.get("opacity", 1),
        }
        for layer in tmj["layers"]
        if layer.get("type") == "tilelayer"
        and layer.get("visible", True)
        and any(layer.get("data", []))
    ]
    atlas_gids = sorted(
        {
            raw_gid & ~FLIP_MASK
            for layer in tile_layers
            for raw_gid in layer["data"]
            if raw_gid
        }
    )
    scene = {
        "grid": {"w": tmj["width"], "h": tmj["height"], "tile": tw},
        "rooms": rooms,
        "devices": devices,
        "resident": resident,
        "characters": [
            {
                "id": name.lower(),
                "name": name,
                "asset": f"/virtual-home-assets/characters/resident-{name.lower()}-run.png",
                "idle_asset": f"/virtual-home-assets/characters/resident-{name.lower()}-idle.png",
            }
            for name in RESIDENT_NAMES
        ],
        "tilesets": _visual_tilesets(tmj),
        "tile_layers": tile_layers,
        "tile_atlas": {
            "image": "/virtual-home-assets/tilesets/home_atlas.png",
            "columns": 16,
            "gids": atlas_gids,
            "tilewidth": tw,
            "tileheight": th,
        },
    }
    return scene, skipped


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tmj", help="input Tiled .tmj map")
    parser.add_argument("out", help="output scene.json")
    args = parser.parse_args()

    scene, skipped = convert(args.tmj)
    Path(args.out).write_text(json.dumps(scene, indent=2, ensure_ascii=False))
    print(
        f"{args.out}: rooms={len(scene['rooms'])} "
        f"devices={len(scene['devices'])} skipped={len(skipped)}"
    )
    for tile_type, room_id in skipped:
        print(f"  skipped: type={tile_type!r} room={room_id!r}")


if __name__ == "__main__":
    main()
