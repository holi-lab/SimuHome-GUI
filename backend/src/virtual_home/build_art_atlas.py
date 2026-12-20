"""Build a compact browser atlas from the licensed local Tiled art sheets.

The full Modern Interiors sheet is taller than the browser canvas texture
limit.  This script decodes the locally supplied sheets with ffmpeg and packs
only the GIDs used by ``example_home.tmj`` into one small PNG.  Both source and
output art stay under ``assets/tiled/runtime`` and are intentionally ignored by
Git.
"""

from __future__ import annotations

import json
import struct
import subprocess
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).parents[2]
MAP_PATH = ROOT / "assets" / "tiled" / "example_home.tmj"
RUNTIME = ROOT / "assets" / "tiled" / "runtime" / "tilesets"
DEVICE_RUNTIME = ROOT / "assets" / "tiled" / "runtime" / "devices"
CHARACTER_RUNTIME = ROOT / "assets" / "tiled" / "runtime" / "characters"
OUTPUT = RUNTIME / "home_atlas.png"
TILE = 32
ATLAS_COLUMNS = 16
FLIP_MASK = 0xE0000000
INTERIORS_ARCHIVE = ROOT / "assets" / "modern" / "moderninteriors-win.zip"
OFFICE_ARCHIVE = ROOT / "assets" / "modern" / "Modern_Office_Revamped_v1.2.zip"
RESIDENT_NAMES = (
    "Adam", "Alex", "Amelia", "Ash", "Bob", "Bruce", "Dan", "Edward",
    "Lucy", "Molly", "Pier", "Rob", "Roki", "Samuel",
)
RESIDENT_MEMBERS = {
    f"resident-{name.lower()}-{animation}.png": (
        "2_Characters/Old/Single_Characters_Legacy/32x32/"
        f"{name}_{animation}_32x32.png"
    )
    for name in RESIDENT_NAMES
    for animation in ("run", "idle")
}

INTERIOR_MEMBERS = (
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/2_Living_Room_Singles_32x32/Living_Room_Singles_32x32_76.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/2_Living_Room_Singles_32x32/Living_Room_Singles_32x32_87.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/3_Bathroom_Singles_32x32/Bathroom_Singles_32x32_88.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_136.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_148.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_157.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_158.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_177.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_187.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_191.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/12_Kitchen_Singles_32x32/Kitchen_Singles_32x32_195.png",
    "1_Interiors/32x32/Theme_Sorter_Singles_32x32/14_Basement_Singles_32x32/Basement_Singles_32x32_164.png",
)

SHEETS = (
    {
        "firstgid": 1,
        "lastgid": 17024,
        "path": RUNTIME / "Interiors_32x32.png",
        "width": 512,
        "height": 34048,
        "columns": 16,
    },
    {
        "firstgid": 17025,
        "lastgid": 17872,
        "path": RUNTIME / "Modern_Office_32x32.png",
        "width": 512,
        "height": 1696,
        "columns": 16,
    },
    {
        "firstgid": 17889,
        "lastgid": 26476,
        "path": RUNTIME / "Room_Builder_32x32.png",
        "width": 2432,
        "height": 3616,
        "columns": 76,
    },
)


def extract_member(archive: Path, member: str, destination: Path) -> None:
    if not archive.is_file():
        raise SystemExit(f"Missing licensed archive: {archive}")
    with zipfile.ZipFile(archive) as package:
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(package.read(member))


def prepare_sources() -> None:
    """Extract only the sheets and device sprites used by the demo map."""
    extract_member(
        INTERIORS_ARCHIVE,
        "1_Interiors/32x32/Interiors_32x32.png",
        RUNTIME / "Interiors_32x32.png",
    )
    extract_member(
        INTERIORS_ARCHIVE,
        "1_Interiors/32x32/Room_Builder_32x32.png",
        RUNTIME / "Room_Builder_32x32.png",
    )
    for member in INTERIOR_MEMBERS:
        extract_member(INTERIORS_ARCHIVE, member, DEVICE_RUNTIME / Path(member).name)
    extract_member(
        OFFICE_ARCHIVE,
        "Modern_Office_32x32.png",
        RUNTIME / "Modern_Office_32x32.png",
    )
    for output_name, member in RESIDENT_MEMBERS.items():
        extract_member(INTERIORS_ARCHIVE, member, CHARACTER_RUNTIME / output_name)
    office_device = "4_Modern_Office_singles/32x32/Modern_Office_Singles_32x32_165.png"
    extract_member(OFFICE_ARCHIVE, office_device, DEVICE_RUNTIME / Path(office_device).name)


def used_gids() -> list[int]:
    tiled = json.loads(MAP_PATH.read_text())
    return sorted(
        {
            raw_gid & ~FLIP_MASK
            for layer in tiled["layers"]
            if layer.get("type") == "tilelayer"
            for raw_gid in layer["data"]
            if raw_gid
        }
    )


def decode_sheet(sheet: dict[str, object]) -> bytes:
    path = Path(sheet["path"])
    if not path.is_file():
        raise SystemExit(f"Missing licensed source sheet: {path}")
    result = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(path),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-",
        ],
        check=True,
        stdout=subprocess.PIPE,
    )
    expected = int(sheet["width"]) * int(sheet["height"]) * 4
    if len(result.stdout) != expected:
        raise SystemExit(f"Unexpected decoded size for {path}: {len(result.stdout)} != {expected}")
    return result.stdout


def png_chunk(kind: bytes, payload: bytes) -> bytes:
    body = kind + payload
    return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)


def write_png(path: Path, width: int, height: int, rgba: bytearray) -> None:
    scanlines = b"".join(b"\0" + bytes(rgba[y * width * 4 : (y + 1) * width * 4]) for y in range(height))
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", header)
        + png_chunk(b"IDAT", zlib.compress(scanlines, 9))
        + png_chunk(b"IEND", b"")
    )


def main() -> None:
    prepare_sources()
    gids = used_gids()
    rows = (len(gids) + ATLAS_COLUMNS - 1) // ATLAS_COLUMNS
    atlas_width = ATLAS_COLUMNS * TILE
    atlas_height = rows * TILE
    atlas = bytearray(atlas_width * atlas_height * 4)

    for sheet in SHEETS:
        sheet_gids = [gid for gid in gids if int(sheet["firstgid"]) <= gid <= int(sheet["lastgid"])]
        if not sheet_gids:
            continue
        source = decode_sheet(sheet)
        source_width = int(sheet["width"])
        columns = int(sheet["columns"])
        firstgid = int(sheet["firstgid"])
        for gid in sheet_gids:
            source_id = gid - firstgid
            source_x = (source_id % columns) * TILE
            source_y = (source_id // columns) * TILE
            atlas_id = gids.index(gid)
            target_x = (atlas_id % ATLAS_COLUMNS) * TILE
            target_y = (atlas_id // ATLAS_COLUMNS) * TILE
            for row in range(TILE):
                source_start = ((source_y + row) * source_width + source_x) * 4
                target_start = ((target_y + row) * atlas_width + target_x) * 4
                atlas[target_start : target_start + TILE * 4] = source[source_start : source_start + TILE * 4]

    RUNTIME.mkdir(parents=True, exist_ok=True)
    write_png(OUTPUT, atlas_width, atlas_height, atlas)
    print(f"{OUTPUT}: {len(gids)} tiles, {atlas_width}x{atlas_height}")


if __name__ == "__main__":
    main()
