"""3D preview of a sliced plate: the paths the nozzle extrudes, read from the plate's G-code and packed for WebGL
(viewer3d in app.js). The start and end G-code, purges and travel moves are left out.

The result starts with a uint32 (little-endian) giving the length of a JSON head. The head holds:
- the colors of the filaments (by the slicer's T number);
- per layer, how many segments there are up to its end, and its height z;
- box, bed and origin in mm;
- the feature names;
- whether the paths were thinned out (big prints).

After the head, each segment is 16 bytes:
- x0, y0, x1, y1 and z as uint16, in 1/100 mm from the origin;
- the layer as uint16;
- width and layer height as uint8, in 1/100 mm;
- filament and feature (index into the head's "features") as uint8.

The result is computed once per plate. It is kept gzip-compressed beside the archived file (<sha>.p<plate>.v<VERSION>.bin)
and goes with it.
"""
from __future__ import annotations

import gzip
import io
import json
import logging
import math
import os
import re
import struct
import threading
import zipfile
from pathlib import Path
from typing import Optional

log = logging.getLogger("archive")
VERSION = 1
MAX_SEG = 300_000           # segments a phone still turns smoothly; bigger prints are thinned out
_REC = struct.Struct("<6H4B")
_ARG = re.compile(r"([XYZEIJ])\s*(-?\d*\.?\d*)")
_INNER = ("Sparse infill", "Internal infill", "FILL")
_SOLID = ("Internal solid infill", "Solid infill", "SKIN")
_WALLS = ("Inner wall", "Perimeter", "WALL-INNER")
# rounds for big prints: how far (mm) a point may lie off a straight line and still be left out, features left out
_ROUNDS = ((0.02, ()), (0.06, ()), (0.06, _INNER), (0.15, _INNER + _SOLID), (0.4, _INNER + _SOLID + _WALLS))
_build = threading.Lock()


def _num(v, default: float) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _bed(area) -> Optional[tuple]:
    """The printable area ("0x0", "325x0", …) as x0, y0, x1, y1."""
    pts = []
    for p in area if isinstance(area, list) else str(area or "").split(","):
        m = re.match(r"\s*(-?[\d.]+)x(-?[\d.]+)", str(p))
        if m:
            pts.append((float(m.group(1)), float(m.group(2))))
    if len(pts) < 3:
        return None
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


class _Paths:
    """One pass over the G-code. Every extruding move becomes a segment; nearly straight runs are merged into one.
    False from run(): more segments than MAX_SEG (the next round thins out more)."""

    def __init__(self, tol: float, skip: tuple, bed: Optional[tuple], origin: tuple, cap: Optional[int]):
        self.tol2, self.skip, self.cap = tol * tol, set(skip) | {"Custom"}, cap
        self.lim = (bed[0] - 2, bed[1] - 2, bed[2] + 2, bed[3] + 2) if bed else None
        self.ox, self.oy = origin
        self.out = bytearray()
        self.n = 0
        self.layers, self.zs, self.features, self._fid = [], [], [], {}
        self.box = [math.inf, math.inf, math.inf, -math.inf, -math.inf, -math.inf]
        self.used = set()
        self.cut = False
        # the run being merged: its first point, the points left out since, the last point; and its kind
        self.a = self.last = None
        self.mid = []
        self.kind = None

    def _emit(self, a, b, kind) -> None:
        z, w, h, fil, feat = kind
        if self.lim and not (self.lim[0] <= a[0] <= self.lim[2] and self.lim[1] <= a[1] <= self.lim[3]
                             and self.lim[0] <= b[0] <= self.lim[2] and self.lim[1] <= b[1] <= self.lim[3]):
            return
        q = lambda v: min(65535, max(0, int(round(v * 100))))
        self.out += _REC.pack(q(a[0] - self.ox), q(a[1] - self.oy), q(b[0] - self.ox), q(b[1] - self.oy), q(z),
                              len(self.layers), min(255, q(w)), min(255, q(h)), min(255, fil), feat)
        self.n += 1
        bx = self.box
        bx[0], bx[1], bx[2] = min(bx[0], a[0], b[0]), min(bx[1], a[1], b[1]), min(bx[2], z - h)
        bx[3], bx[4], bx[5] = max(bx[3], a[0], b[0]), max(bx[4], a[1], b[1]), max(bx[5], z)
        self.used.add(fil)

    def _flush(self) -> None:
        if self.a is not None and self.last is not None:
            self._emit(self.a, self.last, self.kind)
        self.a = self.last = None
        self.mid = []

    def _off(self, a, q, p) -> bool:
        """p lies further than the tolerance from the line a→q, or outside it (the path turns back)."""
        dx, dy = q[0] - a[0], q[1] - a[1]
        l2 = dx * dx + dy * dy
        px, py = p[0] - a[0], p[1] - a[1]
        t = px * dx + py * dy
        if l2 < 1e-12 or t < 0 or t > l2:
            return True
        c = px * dy - py * dx
        return c * c > self.tol2 * l2

    def _point(self, p0, p1, kind) -> None:
        """An extruding move from p0 to p1."""
        if self.kind != kind or self.last is None or abs(self.last[0] - p0[0]) > 1e-3 or abs(self.last[1] - p0[1]) > 1e-3:
            self._flush()
            self.kind, self.a, self.last = kind, p0, p1
            return
        cand = self.mid + [self.last]
        if len(cand) <= 24 and not any(self._off(self.a, p1, p) for p in cand):
            self.mid.append(self.last)
        else:
            self._emit(self.a, self.last, kind)
            self.a, self.mid = self.last, []
        self.last = p1

    def _layer(self, z: Optional[float]) -> None:
        self._flush()
        if self.zs:
            self.layers.append(self.n)
        self.zs.append(z)

    def run(self, lines) -> bool:
        x = y = z = e = 0.0
        absxyz, rel_e = True, False
        w, h, fil, feat_name, feat = 0.45, 0.2, 0, "", 0
        body, ended = False, False
        for raw in lines:
            c0 = raw[:1]
            if c0 == ";":
                s = raw[1:].strip()
                if s.startswith(("CHANGE_LAYER", "LAYER_CHANGE", "LAYER:")):
                    if ended:
                        continue
                    body = True
                    self._layer(None)       # its height follows (Z_HEIGHT) or comes from its first path
                    if self.cap and self.n > self.cap:
                        return False
                elif s.startswith(("FEATURE:", "TYPE:")):
                    feat_name = s.split(":", 1)[1].strip()
                    if feat_name not in self._fid and len(self.features) < 255:
                        self._fid[feat_name] = len(self.features)
                        self.features.append(feat_name)
                    feat = self._fid.get(feat_name, 0)
                elif s.startswith(("LINE_WIDTH:", "WIDTH:")):
                    w = _num(s.split(":", 1)[1], w)
                elif s.startswith(("LAYER_HEIGHT:", "HEIGHT:")):
                    h = _num(s.split(":", 1)[1], h)
                elif s.startswith("Z_HEIGHT:"):
                    if self.zs and self.zs[-1] is None:
                        self.zs[-1] = _num(s.split(":", 1)[1], None)
                elif s.startswith("MACHINE_END_GCODE_START"):
                    ended = True
                    self._flush()
                continue
            if c0 == "T":
                m = re.match(r"T(\d+)", raw)
                if m and int(m.group(1)) < 255:
                    fil = int(m.group(1))
                continue
            if c0 not in "GM":
                continue
            code = raw.split(";", 1)[0].split()
            if not code:
                continue
            cmd = code[0]
            if cmd in ("G0", "G1", "G2", "G3"):
                args = {k: _num(v, 0.0) for k, v in _ARG.findall(raw.split(";", 1)[0]) if v not in ("", "-", ".")}
                nx, ny, nz = x, y, z
                if absxyz:
                    nx, ny, nz = args.get("X", x), args.get("Y", y), args.get("Z", z)
                else:
                    nx, ny, nz = x + args.get("X", 0.0), y + args.get("Y", 0.0), z + args.get("Z", 0.0)
                de = 0.0
                if "E" in args:
                    de = args["E"] if rel_e else args["E"] - e
                    e = e + args["E"] if rel_e else args["E"]
                moved = abs(nx - x) > 1e-4 or abs(ny - y) > 1e-4
                if moved and de > 1e-6 and body and not ended and feat_name not in self.skip:
                    kind = (nz, w, h, fil, feat)
                    if cmd in ("G2", "G3") and ("I" in args or "J" in args):
                        cx, cy = x + args.get("I", 0.0), y + args.get("J", 0.0)
                        r = math.hypot(x - cx, y - cy)
                        a0, a1 = math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
                        sweep = a1 - a0
                        if cmd == "G2" and sweep >= 0:
                            sweep -= 2 * math.pi
                        elif cmd == "G3" and sweep <= 0:
                            sweep += 2 * math.pi
                        steps = max(2, min(90, int(math.ceil(abs(sweep) * r / 0.4))))
                        prev = (x, y)
                        for i in range(1, steps + 1):
                            a = a0 + sweep * i / steps
                            pt = (nx, ny) if i == steps else (cx + r * math.cos(a), cy + r * math.sin(a))
                            self._point(prev, pt, kind)
                            prev = pt
                    else:
                        self._point((x, y), (nx, ny), kind)
                    if self.zs and self.zs[-1] is None:
                        self.zs[-1] = nz
                elif moved or abs(nz - z) > 1e-3:
                    self._flush()
                x, y, z = nx, ny, nz
            elif cmd == "G90":
                absxyz = True
            elif cmd == "G91":
                absxyz = False
            elif cmd == "M83":
                rel_e = True
            elif cmd == "M82":
                rel_e = False
            elif cmd == "G92":
                for k, v in _ARG.findall(raw.split(";", 1)[0]):
                    if v in ("", "-", "."):
                        continue
                    if k == "E":
                        e = _num(v, e)
                    elif k == "X":
                        x = _num(v, x)
                    elif k == "Y":
                        y = _num(v, y)
                    elif k == "Z":
                        z = _num(v, z)
        self._flush()
        if self.zs:
            self.layers.append(self.n)
        return True


def build(f: Path, plate: int) -> bytes:
    """The preview of a plate of a print file (see above), not compressed. KeyError: the plate has no G-code."""
    from . import threemf
    name = f"Metadata/plate_{int(plate)}.gcode"
    with zipfile.ZipFile(f) as z:
        info = z.getinfo(name)
        st = threemf._settings(z)
        colors = st.get("filament_colour") or []
        colors = [str(c)[:7] for c in (colors if isinstance(colors, list) else [colors])]
        bed = _bed(st.get("printable_area"))
        origin = (bed[0] - 5, bed[1] - 5) if bed else (-100.0, -100.0)
        big = info.file_size / 1e6
        first = 0 if big < 40 else 1 if big < 100 else 2
        rounds = list(enumerate(_ROUNDS))[first:]
        for i, (tol, skip) in rounds:
            final = i == len(_ROUNDS) - 1
            p = _Paths(tol, skip, bed, origin, None if final else MAX_SEG)
            with z.open(info) as raw:
                if p.run(io.TextIOWrapper(raw, encoding="utf-8", errors="replace")):
                    break
    layers, zs = p.layers, p.zs
    while layers and len(layers) > 1 and layers[-1] == layers[-2]:   # layers without a segment at the end (end G-code)
        layers.pop()
        zs.pop()
    head = {"v": VERSION, "count": p.n, "colors": colors, "used": sorted(p.used), "layers": layers,
            "z": [round(v, 3) if v is not None else None for v in zs[:len(layers)]],
            "box": [round(v, 2) for v in p.box] if p.n else None, "bed": list(bed) if bed else None,
            "origin": list(origin), "features": p.features, "thinned": i > 0}
    hb = json.dumps(head, separators=(",", ":")).encode()
    hb += b" " * (-len(hb) % 4)
    log.info("3D preview of %s, plate %d: %d segments, %d layers, round %d", f.name, plate, p.n, len(layers), i)
    return struct.pack("<I", len(hb)) + hb + bytes(p.out)


def cached(f: Path, plate: int) -> bytes:
    """The preview gzip-compressed, from the file beside the archived one or built now (one at a time)."""
    c = f.with_name(f"{f.stem}.p{int(plate)}.v{VERSION}.bin")
    if c.exists():
        return c.read_bytes()
    with _build:
        if c.exists():
            return c.read_bytes()
        data = gzip.compress(build(f, plate), 6)
        tmp = c.with_suffix(".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, c)
        return data
