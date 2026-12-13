"""3D preview of a sliced plate: the paths the nozzle extrudes, read from the plate's G-code and packed for WebGL
(viewer3d in app.js). The start and end G-code, purges and travel moves are left out.

The result starts with a uint32 (little-endian) giving the length of a JSON head. The head holds:
- the colors of the filaments (by the slicer's T number);
- per layer, how many segments there are up to its end, and its height z;
- box, bed and origin in mm;
- the feature names;
- whether the paths were thinned out (big prints), and what was left out ("hidden": the classes of _HIDDEN, 1 sparse
  infill, 2 solid infill, 3 inner walls; 0: the outside itself made coarser); "detail": the level it was built for (DETAIL); "full": at
  the highest level ("Show everything" has nothing more to show).

After the head, each segment is 16 bytes:
- x0, y0, x1, y1 and z as uint16, in 1/100 mm from the origin;
- the layer as uint16;
- width and layer height as uint8, in 1/100 mm;
- filament and feature (index into the head's "features") as uint8.

Nearly straight runs become one segment (TOL). A big print leaves out what is hidden inside, first the sparse infill, then
the solid infill, then the inner walls, until it fits into the level's limit (DETAIL: std MAX_SEG, ext EXT_SEG, max
FULL_MAX; chosen per device in Options › Appearance, "Show everything" asks for max).

The result is computed once per plate (one pass over the G-code). It is kept gzip-compressed beside the archived file
(<sha>.p<plate>.v<VERSION>.bin for std, <sha>.p<plate>.<ext|max>.v<VERSION>.bin) and goes with it (counts toward the
archive limit, archive._room).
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
VERSION = 3                 # ARC-6: 3 = capped at MAX_SEG (older, oversized previews are made again once)
MAX_SEG = 300_000           # segments a phone still turns smoothly
EXT_SEG = 600_000           # "Extended": what a computer or tablet still turns smoothly
FULL_MAX = 4_000_000        # "Maximum" / "Show everything": 64 MB of segments, what a desktop browser still draws
DETAIL = {"std": MAX_SEG, "ext": EXT_SEG, "max": FULL_MAX}
# mm a point may lie off a straight line and still be left out, by the size of the G-code (MB): a big print is
# seen from further away
TOL = ((15, 0.05), (40, 0.1), (None, 0.2))
_REC = struct.Struct("<6H4B")
# what a big print leaves out first (class 1), then (2), then (3); class 0 always stays
_HIDDEN = {"Sparse infill": 1, "Internal infill": 1, "FILL": 1,
           "Internal solid infill": 2, "Solid infill": 2,
           "Inner wall": 3, "Perimeter": 3, "WALL-INNER": 3}
_build = threading.Lock()


def _num(v, default):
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
    """One pass over the G-code: every extruding move becomes a segment, kept apart by class (_HIDDEN) with a mark
    at the end of every layer, so a big print can leave a class out afterwards."""

    def __init__(self, bed: Optional[tuple], origin: tuple, tol: float):
        self.tol2 = tol * tol
        self.lim = (bed[0] - 2, bed[1] - 2, bed[2] + 2, bed[3] + 2) if bed else None
        self.ox, self.oy = origin
        self.parts = [bytearray() for _ in range(4)]
        self.counts = [0, 0, 0, 0]
        self.marks = []             # per layer: counts per class at its end
        self.zs, self.features, self._fid, self._fcls = [], [], {}, []
        self.box = [math.inf, math.inf, math.inf, -math.inf, -math.inf, -math.inf]
        self.used = set()
        # the run being merged: its first point, the points left out since, the last point; and its kind
        self.a = self.last = None
        self.mid = []
        self.kind = None

    def _emit(self, a, b, kind) -> None:
        z, w, h, fil, feat = kind
        lim = self.lim
        if lim and not (lim[0] <= a[0] <= lim[2] and lim[1] <= a[1] <= lim[3] and lim[0] <= b[0] <= lim[2] and lim[1] <= b[1] <= lim[3]):
            return
        q = lambda v: min(65535, max(0, int(round(v * 100))))
        c = self._fcls[feat] if feat < len(self._fcls) else 0
        self.parts[c] += _REC.pack(q(a[0] - self.ox), q(a[1] - self.oy), q(b[0] - self.ox), q(b[1] - self.oy), q(z),
                                   len(self.marks), min(255, q(w)), min(255, q(h)), min(255, fil), feat)
        self.counts[c] += 1
        bx = self.box
        if a[0] < bx[0] or b[0] < bx[0]: bx[0] = min(a[0], b[0])
        if a[1] < bx[1] or b[1] < bx[1]: bx[1] = min(a[1], b[1])
        if a[0] > bx[3] or b[0] > bx[3]: bx[3] = max(a[0], b[0])
        if a[1] > bx[4] or b[1] > bx[4]: bx[4] = max(a[1], b[1])
        if z - h < bx[2]: bx[2] = z - h
        if z > bx[5]: bx[5] = z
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
        last = self.last
        if self.kind != kind or last is None or abs(last[0] - p0[0]) > 1e-3 or abs(last[1] - p0[1]) > 1e-3:
            self._flush()
            self.kind, self.a, self.last = kind, p0, p1
            return
        a = self.a
        if len(self.mid) < 24 and not self._off(a, p1, last) and not any(self._off(a, p1, p) for p in self.mid):
            self.mid.append(last)
        else:
            self._emit(a, last, kind)
            self.a, self.mid = last, []
        self.last = p1

    def _layer(self) -> None:
        self._flush()
        if self.zs:
            self.marks.append(tuple(self.counts))
        self.zs.append(None)    # its height follows (Z_HEIGHT) or comes from its first path

    def _feature(self, name: str) -> int:
        if name not in self._fid and len(self.features) < 255:
            self._fid[name] = len(self.features)
            self.features.append(name)
            self._fcls.append(_HIDDEN.get(name, 0))
        return self._fid.get(name, 0)

    def run(self, lines) -> None:
        x = y = z = e = 0.0
        absxyz, rel_e = True, False
        w, h, fil, feat_name, feat = 0.45, 0.2, 0, "", 0
        body = ended = False
        for raw in lines:
            c0 = raw[:1]
            if c0 == ";":
                s = raw[1:].strip()
                if s.startswith(("CHANGE_LAYER", "LAYER_CHANGE", "LAYER:")):
                    if not ended:
                        body = True
                        self._layer()
                elif s.startswith(("FEATURE:", "TYPE:")):
                    feat_name = s.split(":", 1)[1].strip()
                    feat = self._feature(feat_name)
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
            if c0 != "G" and c0 != "M":
                continue
            words = raw.split(";", 1)[0].split()
            if not words:
                continue
            cmd = words[0]
            if cmd in ("G1", "G0", "G2", "G3"):
                nx, ny, nz, de, ai, aj = x, y, z, 0.0, None, None
                for t in words[1:]:
                    k = t[:1]
                    if k not in "XYZEIJ":
                        continue
                    try:
                        v = float(t[1:])
                    except ValueError:
                        continue
                    if k == "X":
                        nx = v if absxyz else x + v
                    elif k == "Y":
                        ny = v if absxyz else y + v
                    elif k == "Z":
                        nz = v if absxyz else z + v
                    elif k == "E":
                        de, e = (v, e + v) if rel_e else (v - e, v)
                    elif k == "I":
                        ai = v
                    else:
                        aj = v
                moved = abs(nx - x) > 1e-4 or abs(ny - y) > 1e-4
                if moved and de > 1e-6 and body and not ended and feat_name != "Custom":
                    kind = (nz, w, h, fil, feat)
                    if cmd in ("G2", "G3") and (ai is not None or aj is not None):
                        cx, cy = x + (ai or 0.0), y + (aj or 0.0)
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
                for t in words[1:]:
                    k, v = t[:1], _num(t[1:], None)
                    if v is None:
                        continue
                    if k == "E":
                        e = v
                    elif k == "X":
                        x = v
                    elif k == "Y":
                        y = v
                    elif k == "Z":
                        z = v
        self._flush()
        if self.zs:
            self.marks.append(tuple(self.counts))

    def result(self, limit: int = MAX_SEG) -> tuple:
        """The segments layer by layer (the classes a big print leaves out are gone), the segments up to the end of
        each layer, whether something was left out and what (the classes; 0: the outside made coarser)."""
        keep = [0, 3, 2, 1]
        while len(keep) > 1 and sum(self.counts[c] for c in keep) > limit:
            keep.pop()
        out, ends, prev = bytearray(), [], (0, 0, 0, 0)
        for mark in self.marks:
            for c in keep:
                out += self.parts[c][prev[c] * 16:mark[c] * 16]
            ends.append(len(out) // 16)
            prev = mark
        hidden = [c for c in (1, 2, 3) if c not in keep and self.counts[c]]
        for _ in range(6):      # ARC-6: the outside alone still too much: longer segments, then fewer (limit holds)
            n = len(out) // 16
            if n <= limit:
                break
            out, ends = _coarser(out, ends, math.ceil(n / limit), merge=_ < 4)
            if 0 not in hidden:
                hidden.append(0)
        return out, ends, bool(hidden), hidden


def _coarser(data: bytes, ends: list, k: int, merge: bool = True) -> tuple:
    """Up to k segments in a row that join up (same layer, filament, feature, width) become one; merge False: only
    every k-th segment stays. Per layer, so the layer ends stay right."""
    out, new_ends, start = bytearray(), [], 0
    for end in ends:
        run, cnt = None, 0
        for i in range(start, end):
            r = _REC.unpack_from(data, i * 16)
            if not merge:
                if (i - start) % k == 0:
                    out += _REC.pack(*r)
                continue
            if run and cnt < k and r[0] == run[2] and r[1] == run[3] and r[4:] == tuple(run[4:]):
                run[2], run[3] = r[2], r[3]
                cnt += 1
                continue
            if run:
                out += _REC.pack(*run)
            run, cnt = list(r), 1
        if run:
            out += _REC.pack(*run)
        new_ends.append(len(out) // 16)
        start = end
    return out, new_ends


def build(f: Path, plate: int, detail: str = "std") -> tuple:
    """The preview of a plate of a print file (see above), not compressed, as head and segments (written one after
    the other, see cached). detail: the level (DETAIL), how many segments at most. KeyError: the plate has no G-code."""
    detail = detail if detail in DETAIL else "std"
    from . import threemf
    name = f"Metadata/plate_{int(plate)}.gcode"
    with zipfile.ZipFile(f) as z:
        info = z.getinfo(name)
        st = threemf._settings(z)
        colors = st.get("filament_colour") or []
        colors = [str(c)[:7] for c in (colors if isinstance(colors, list) else [colors])]
        bed = _bed(st.get("printable_area"))
        origin = (bed[0] - 5, bed[1] - 5) if bed else (-100.0, -100.0)
        tol = next(t for mb, t in TOL if mb is None or info.file_size < mb * 1e6)
        p = _Paths(bed, origin, tol)
        with z.open(info) as raw:
            p.run(io.TextIOWrapper(raw, encoding="utf-8", errors="replace"))
    data, layers, thinned, hidden = p.result(DETAIL[detail])
    p.parts = None      # the segments by class are not needed any more (a Pi has little memory)
    zs = p.zs[:len(layers)]
    while len(layers) > 1 and layers[-1] == layers[-2]:     # layers without a segment at the end (end G-code)
        layers.pop()
        zs.pop()
    n = len(data) // 16
    head = {"v": VERSION, "count": n, "colors": colors, "used": sorted(p.used), "layers": layers,
            "z": [round(v, 3) if v is not None else None for v in zs],
            "box": [round(v, 2) for v in p.box] if n else None, "bed": list(bed) if bed else None,
            "origin": list(origin), "features": p.features, "thinned": thinned, "hidden": hidden, "detail": detail,
            "full": detail == "max"}
    hb = json.dumps(head, separators=(",", ":")).encode()
    hb += b" " * (-len(hb) % 4)
    log.info("3D preview of %s, plate %d (%s): %d segments, %d layers%s", f.name, plate, detail, n,
             len(layers), ", inner parts left out" if thinned else "")
    return struct.pack("<I", len(hb)) + hb, data


def cached_path(f: Path, plate: int, detail: str = "std") -> Path:
    """The file with the preview gzip-compressed beside the archived one, built now if missing (one at a time: on a
    Pi a big print takes a while, the higher levels more memory). Every level has its own file, std the old name."""
    detail = detail if detail in DETAIL else "std"
    c = f.with_name(f"{f.stem}.p{int(plate)}{'' if detail == 'std' else '.' + detail}.v{VERSION}.bin")
    if c.exists():
        return c
    with _build:
        if c.exists():
            return c
        head, data = build(f, plate, detail)
        tmp = c.with_suffix(".tmp")
        try:
            with gzip.open(tmp, "wb", 6) as out:      # written as it is compressed, no second copy in memory
                out.write(head)
                out.write(data)
            del data
            os.replace(tmp, c)
        finally:
            tmp.unlink(missing_ok=True)
        return c


def cached(f: Path, plate: int, detail: str = "std") -> bytes:
    """The preview gzip-compressed (see cached_path)."""
    return cached_path(f, plate, detail).read_bytes()
