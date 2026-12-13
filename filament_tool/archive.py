"""Print archive: the print files (.3mf) of recorded prints, kept to print them again or to download them.

One copy per file, named by its SHA-256; beside it a small .json with its name, the printer model it was sliced for,
its plates and when it was last printed, and the 3D previews of its plates once opened (toolpath.py). Past the size limit (option "archive_gb") the files printed longest ago go
first, and the disk always keeps MIN_FREE free. In the Home Assistant app the folder decides whether Home Assistant's
backups take the files (option "archive_backup"): "archive" is left out of them (backup_exclude), "archive-backup" not.
"""
from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import shutil
import threading
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Optional

from . import db, host, settings, toolpath

log = logging.getLogger("archive")
OUT, IN = db.DATA_DIR / "archive", db.DATA_DIR / "archive-backup"
MIN_FREE = 1024 ** 3        # bytes the disk keeps free whatever the limit
_lock = threading.RLock()
_SHA = re.compile(r"^[0-9a-f]{64}$")
MAX_FILAMENTS = 64          # filaments a print file may use (Bambu Studio: up to 32); more is a broken or crafted file


def on() -> bool:
    return settings.load().get("archive") is not False


def folder() -> Path:
    return IN if host.HAAPP and settings.load().get("archive_backup") else OUT


def limit() -> int:
    return int(settings.load().get("archive_gb") or 5) * 1024 ** 3


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _f(v) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def describe(z: zipfile.ZipFile) -> dict:
    """What a print file holds: the printer model it was sliced for, the number of filaments of the project and per
    sliced plate its grams, minutes and filaments (id, type, color, grams). No plates: not a sliced print file."""
    import xml.etree.ElementTree as ET
    from . import threemf
    model, count, fids, noz, costs = "", 0, [], [], []
    try:
        st = threemf._settings(z)
        model = str(st.get("printer_model") or "")
        noz = [n["diameter"] for n in threemf._nozzles(st) if n.get("diameter")]     # print queue: the nozzle it was sliced for
        count = min(MAX_FILAMENTS, len(st.get("filament_colour") or st.get("filament_type") or []))
        fids = st.get("filament_ids") if isinstance(st.get("filament_ids"), list) else []
        costs = threemf._lst(st.get("filament_cost"))      # price per kg set in the slicer: the last guess for the costs
    except (KeyError, ValueError, zipfile.BadZipFile, AttributeError):
        pass
    plates = []
    try:
        if z.getinfo("Metadata/slice_info.config").file_size <= 5 * 1024 * 1024:
            for p in ET.fromstring(z.read("Metadata/slice_info.config")).findall("plate"):
                meta = {m.get("key"): m.get("value") for m in p.findall("metadata")}
                if not str(meta.get("index") or "").isdigit():
                    continue
                fils = [{"id": int(_f(fe.get("id")) or 0), "type": (fe.get("type") or "").strip(),
                         "color": "#" + (fe.get("color") or "").lstrip("#")[:6].upper(), "grams": round(_f(fe.get("used_g")) or 0, 2)}
                        for fe in p.findall("filament")]
                fils = [x for x in fils if 0 < x["id"] <= MAX_FILAMENTS and x["grams"] > 0]     # COD-6: no id 10^9
                # RM-6: the Bambu filament id (e.g. GFA00 = PLA Basic) of each filament, from slice_info or the project
                # settings: with the color it names the product for "Print again" (entries without it work as before)
                idx = {int(_f(fe.get("id")) or 0): fe.get("tray_info_idx") for fe in p.findall("filament")}
                for x in fils:
                    fid = idx.get(x["id"]) or (fids[x["id"] - 1] if x["id"] <= len(fids) else "")
                    if isinstance(fid, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,24}", fid):
                        x["fid"] = fid
                    ck = _f(costs[x["id"] - 1]) if x["id"] <= len(costs) else None
                    if ck and 0 < ck < 10000:
                        x["cost_kg"] = ck
                sec = _f(meta.get("prediction"))
                plates.append({"plate": int(meta["index"]), "grams": round(_f(meta.get("weight")) or sum(x["grams"] for x in fils), 1),
                               "minutes": round(sec / 60) if sec else None, "filaments": fils})
                count = max([count] + [x["id"] for x in fils])
    except (KeyError, ET.ParseError):
        pass
    return {"model": model, "filaments": count, "plates": plates, "nozzles": noz}


def _meta_path(f: Path) -> Path:
    return f.with_suffix(".json")


def _read_meta(f: Path) -> Optional[dict]:
    try:
        return json.loads(_meta_path(f).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _write_meta(f: Path, meta: dict) -> None:
    tmp = _meta_path(f).with_suffix(".json.tmp")
    tmp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, _meta_path(f))


def keep(data, name: str, model: str = "") -> Optional[str]:
    """Put a print file into the archive (data: bytes or BytesIO). Returns its id (SHA-256); None when the archive is
    off, it is not a sliced print file or there is no room for it. model: the printer's, if the file does not say."""
    if not on() or data is None:
        return None
    raw = data.getvalue() if isinstance(data, io.BytesIO) else bytes(data)
    sha = hashlib.sha256(raw).hexdigest()
    with _lock:
        d = folder()
        f = d / f"{sha}.3mf"
        if f.exists() and _meta_path(f).exists():
            return sha
        try:
            info = describe(zipfile.ZipFile(io.BytesIO(raw)))
        except zipfile.BadZipFile:
            return None
        if not info["plates"]:
            return None
        try:
            d.mkdir(parents=True, exist_ok=True)
            if len(raw) > limit() or shutil.disk_usage(d).free - len(raw) < MIN_FREE:
                log.info("Print archive: no room for %s (%d MB)", name, len(raw) // 2 ** 20)
                return None
            tmp = d / f"{sha}.tmp"
            tmp.write_bytes(raw)
            os.replace(tmp, f)
            base = str(name or "").rsplit("/", 1)[-1] or "print"
            if not base.lower().endswith(".3mf"):
                base += ".gcode.3mf"
            _write_meta(f, {"name": base, "size": len(raw), "model": info["model"] or model, "filaments": info["filaments"],
                            "plates": info["plates"], "nozzles": info["nozzles"], "added": _now(), "used": _now()})
        except OSError as e:
            log.warning("Print archive: %s not kept: %s", name, e)
            return None
        log.info("Print archive: %s kept (%d KB)", name, len(raw) // 1024)
        _prune(keep_sha=sha)
    return sha


def path(sha: str) -> Optional[Path]:
    """The archived file of this id, None when it is not (or no longer) there."""
    if not _SHA.match(str(sha or "")):
        return None
    for d in (folder(), OUT, IN):
        f = d / f"{sha}.3mf"
        if f.is_file():
            return f
    return None


def meta(sha: str) -> Optional[dict]:
    f = path(sha)
    m = _read_meta(f) if f else None
    if m and ("nozzles" not in m or ("costs_read" not in m and m.get("plates"))):
        m = _add_nozzles(f, m)
    return {**m, "sha": sha} if m else None


def _add_nozzles(f: Path, m: dict) -> dict:
    """Files archived before the print queue knew nozzles and the slicer's prices: read them once and keep them with
    the file (also when the file does not say, so it is not read again)."""
    from . import threemf
    noz, costs = [], []
    try:
        with zipfile.ZipFile(f) as z:
            st = threemf._settings(z)
            noz = [n["diameter"] for n in threemf._nozzles(st) if n.get("diameter")]
            costs = threemf._lst(st.get("filament_cost"))
    except (OSError, KeyError, ValueError, zipfile.BadZipFile, AttributeError):
        pass
    with _lock:
        cur = _read_meta(f) or m
        if "nozzles" not in cur:
            cur["nozzles"] = noz
        for p in cur.get("plates") or []:
            for x in p.get("filaments") or []:
                i = int(x.get("id") or 0)
                ck = _f(costs[i - 1]) if 0 < i <= len(costs) else None
                if ck and 0 < ck < 10000 and "cost_kg" not in x:
                    x["cost_kg"] = ck
        cur["costs_read"] = True
        _write_meta(f, cur)
    return cur


def touch(sha: str) -> None:
    """Printed again: it goes last when room is needed."""
    with _lock:
        f = path(sha)
        m = _read_meta(f) if f else None
        if m:
            m["used"] = _now()
            _write_meta(f, m)


def _files() -> list:
    out = []
    for d in {OUT, IN}:
        for f in d.glob("*.3mf") if d.is_dir() else []:
            m = _read_meta(f)
            if m:
                out.append((f, m))
    return out


def intact(sha: str) -> bool:
    """Every part of the file reads back as it was written (zip checksums), not only its directory (ARC-9)."""
    import zlib
    f = path(sha)
    if not f:
        return False
    try:
        with zipfile.ZipFile(f) as z:
            return z.testzip() is None
    except (OSError, zipfile.BadZipFile, zlib.error, EOFError, ValueError):
        return False


def listing() -> list:
    """All archived files, last printed first: sha, name, size, model, plates, added, used and how often they were
    printed (recorded prints linked to them)."""
    counts, who = {}, {}
    with db.session() as conn:
        for r in conn.execute("SELECT archive, COUNT(*) AS n, MAX(ts) AS last FROM prints WHERE archive IS NOT NULL GROUP BY archive"):
            counts[r["archive"]] = (r["n"], r["last"])
        # the archive view: the printers it was printed on (last first) and the cost of the last print with a price
        for r in conn.execute("SELECT archive, printer, cost FROM prints WHERE archive IS NOT NULL ORDER BY ts DESC"):
            w = who.setdefault(r["archive"], {"printers": [], "cost": None})
            if r["printer"] and r["printer"] not in w["printers"]:
                w["printers"].append(r["printer"])
            if w["cost"] is None and r["cost"] is not None:
                w["cost"] = r["cost"]
    out = []
    for f, m in _files():
        sha = f.stem
        n, last = counts.get(sha, (0, None))
        w = who.get(sha) or {"printers": [], "cost": None}
        out.append({**m, "sha": sha, "prints": n, "last": last, "printers": w["printers"], "cost": w["cost"]})
    out.sort(key=lambda x: x.get("used") or x.get("added") or "", reverse=True)
    return out


def _room(f: Path, m: dict) -> int:
    """ARC-6: the room a file takes in the archive: the file and its 3D previews (they go with it)."""
    n = m.get("size") or 0
    for x in f.parent.glob(f"{f.stem}.p*.bin"):
        try:
            n += x.stat().st_size
        except OSError:
            pass
    return n


def usage() -> dict:
    fs = _files()      # bytes: what counts against the limit (with the 3D previews), file_bytes: the print files alone
    return {"count": len(fs), "bytes": sum(_room(f, m) for f, m in fs), "file_bytes": sum(m.get("size") or 0 for _, m in fs), "limit": limit()}


def _queued() -> set:
    """Files waiting in the print queue: they stay when room is needed."""
    from . import printqueue
    try:
        with db.session() as conn:
            return printqueue.shas(conn)
    except Exception:       # never let the queue keep the archive from making room
        return set()


def prune_plan(lim: Optional[int] = None, keep_sha: str = "") -> list:
    """ARC-1: the files that go to fit into lim bytes (default: the limit set): the ones printed longest ago first,
    but only as many as needed: one an older file's removal made room for anyway stays. [(path, meta, bytes)],
    printed longest ago first. The confirmation in Options › Printer lists exactly these."""
    lim = limit() if lim is None else lim
    queued = _queued()
    fs = sorted(((f, m, _room(f, m)) for f, m in _files()),
                key=lambda x: (x[1].get("used") or x[1].get("added") or "", x[0].stem))     # as Options › Printer shows it
    total = sum(x[2] for x in fs)
    gone = []
    for x in fs:
        if total <= lim:
            break
        if x[0].stem != keep_sha and x[0].stem not in queued:
            gone.append(x)
            total -= x[2]
    for x in reversed(gone[:]):     # the newest of them first: still fits without removing it → it stays
        if total + x[2] <= lim:
            gone.remove(x)
            total += x[2]
    return gone


def remove(sha: str) -> bool:
    with _lock:
        f = path(sha)
        if not f:
            return False
        f.unlink(missing_ok=True)
        _meta_path(f).unlink(missing_ok=True)
        for x in f.parent.glob(f"{sha}.p*.bin"):      # its 3D previews (toolpath.py)
            x.unlink(missing_ok=True)
        return True


def previews() -> dict:
    """The 3D previews kept beside the files (toolpath.py): how many and their size."""
    fs = [x for d in {OUT, IN} if d.is_dir() for x in d.glob("*.bin")]
    size = 0
    for x in fs:
        try:
            size += x.stat().st_size
        except OSError:
            pass
    return {"count": len(fs), "bytes": size}


def clear_previews() -> int:
    """All 3D previews gone: they are made again when a print is opened in 3D."""
    n = 0
    with _lock:
        for d in {OUT, IN}:
            for x in d.glob("*.bin") if d.is_dir() else []:
                x.unlink(missing_ok=True)
                n += 1
    return n


def clear() -> int:
    n = 0
    for f, _ in _files():
        n += remove(f.stem)
    return n


def _prune(keep_sha: str = "") -> None:
    """Past the limit, or when the disk runs short, the files printed longest ago go (ARC-1: past the limit only as
    many as needed, see prune_plan)."""
    for f, m, _n in prune_plan(keep_sha=keep_sha):
        remove(f.stem)
        log.info("Print archive: %s removed (room for newer ones)", m.get("name"))
    for f, m in sorted(_files(), key=lambda x: (x[1].get("used") or x[1].get("added") or "", x[0].stem)):
        try:
            short = shutil.disk_usage(f.parent).free < MIN_FREE
        except OSError:
            short = False
        if not short:
            break
        if f.stem == keep_sha or f.stem in _queued():
            continue
        remove(f.stem)
        log.info("Print archive: %s removed (the disk runs short)", m.get("name"))


def settle() -> None:
    """At the start and after a change of the options: the files in the folder the option asks for, leftovers of an
    interrupted write gone, and within the limit."""
    with _lock:
        d = folder()
        other = IN if d == OUT else OUT
        if other.is_dir():
            d.mkdir(parents=True, exist_ok=True)
            for f in list(other.iterdir()):
                if f.suffix in (".3mf", ".json"):
                    os.replace(f, d / f.name)
                else:
                    f.unlink(missing_ok=True)
            try:
                other.rmdir()
            except OSError:
                pass
        for x in (d.iterdir() if d.is_dir() else []):
            orphan = not (d / (x.name.split(".")[0] + ".3mf")).exists()
            if x.suffix == ".tmp" or x.suffix == ".3mf" and not _meta_path(x).exists() or x.suffix in (".json", ".bin") and orphan \
                    or x.suffix == ".bin" and not x.name.endswith(f".v{toolpath.VERSION}.bin"):
                x.unlink(missing_ok=True)
        _prune()


# ---------------------------------------------------------------- printing again

def _rgb(c: str) -> Optional[tuple]:
    c = str(c or "").lstrip("#")
    try:
        return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) if len(c) >= 6 else None
    except ValueError:
        return None


def _cdist(a: str, b: str) -> float:
    x, y = _rgb(a), _rgb(b)
    return sum((p - q) ** 2 for p, q in zip(x, y)) ** 0.5 if x and y else 999.0


def _same_type(a: str, b: str) -> bool:
    a, b = str(a or "").upper().replace("-", " ").split(), str(b or "").upper().replace("-", " ").split()
    return bool(a and b and a[0] == b[0] and (len(a) == 1 or len(b) == 1 or a == b))


def suggest(filaments: list, slots: list) -> dict:
    """A slot (gid) for each filament of a plate: one with the same material and the closest color.
    {filament id: gid or None}."""
    out, taken = {}, {}     # taken: gid -> color of the filament it was given to
    for fe in filaments:
        best = None
        for s in slots:
            if not s.get("type") or s["type"] == "Empty":
                continue
            # ARC-2: a slot already given to a filament of another color only when no free one of the material is left
            busy = s["gid"] in taken and _cdist(taken[s["gid"]], fe["color"]) > 40
            score = (0 if _same_type(fe["type"], s["type"]) else 1, busy, _cdist(fe["color"], s.get("color")))
            if score[0] == 0 and (best is None or score < best[0]):
                best = (score, s["gid"])
        out[fe["id"]] = best[1] if best else None
        if best:
            taken.setdefault(best[1], fe["color"])
    return out


def mapping(count: int, picked: dict) -> tuple:
    """The print command's slot mapping for a project with `count` filaments: ams_mapping (global slot number, -1 =
    not used) and ams_mapping2 ({ams_id, slot_id}; 255/255 = not used) as newer firmware takes it."""
    from .bambu import HT_BASE
    m1, m2 = [], []
    for i in range(1, min(MAX_FILAMENTS, max([count] + list(picked))) + 1):
        g = picked.get(i)
        if g is None:
            m1.append(-1)
            m2.append({"ams_id": 255, "slot_id": 255})
        elif g in (254, 255):
            m1.append(g)
            m2.append({"ams_id": g, "slot_id": 0})
        elif g >= HT_BASE:
            m1.append(g)
            m2.append({"ams_id": g, "slot_id": 0})
        else:
            m1.append(g)
            m2.append({"ams_id": g // 4, "slot_id": g % 4})
    return m1, m2
