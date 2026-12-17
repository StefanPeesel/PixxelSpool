"""Direct connection to the Bambu Lab printer on the local network (MQTT over TLS, port 8883). Reads the state;
the only thing it changes on the printer so far is the chamber light (more controls are planned).

Access: IP address, serial number and LAN access code (shown on the printer's display), stored in
data/bambu.json (owner-readable only); the access code is never sent to the UI.

The printer publishes its state as JSON on device/<serial>/report. Some models only send changes, so everything
is merged into one full state (lists of objects are merged by their "id").
"""
from __future__ import annotations

import copy
import itertools
import json
import logging
import os
import re
import ssl
import threading
import time
from typing import Callable, Optional

from . import db

log = logging.getLogger("bambu")
CONFIG = db.DATA_DIR / "bambu.json"
PORT = 8883
USER = "bblp"
PUSHALL = {"pushing": {"sequence_id": "0", "command": "pushall", "version": 1, "push_target": 1}}
PUSHALL_EVERY = 300   # seconds: request the full state every now and then


# ---------------------------------------------------------------- configuration
# data/bambu.json: {"printers": [{"id", "name", "ip", "serial", "code", "on"}, ...]}
# Up to 1.18 the file held a single printer ({"ip", "serial", "code"}); it is read as printer "p1".

# first characters of the serial number -> model (used as the default name)
MODELS = {"00M": "X1 Carbon", "00W": "X1", "03W": "X1E", "01S": "P1P", "01P": "P1S", "030": "A1 mini", "039": "A1",
          "094": "H2D", "31B": "H2C", "093": "H2S", "239": "H2D Pro", "32X": "H3C", "331": "P3C", "20P": "X2D", "22E": "P2S",
          "26A": "A2L"}      # wiki.bambulab.com/en/general/find-sn
_cfg_lock = threading.Lock()


def model_name(serial: str) -> str:
    return MODELS.get((serial or "")[:3].upper(), "")


def _read() -> list:
    try:
        raw = json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    out = []
    for p in (raw.get("printers") if isinstance(raw, dict) else None) or []:
        if isinstance(p, dict) and p.get("id"):
            p.setdefault("on", True)
            p["name"] = (p.get("name") or "").strip() or model_name(p.get("serial") or "") or "Printer"
            out.append(p)
    return out


def _write(printers: list) -> None:
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG.with_suffix(".tmp")
    tmp.write_text(json.dumps({"printers": printers}, indent=2, ensure_ascii=False), encoding="utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(CONFIG)


def printers() -> list:
    """All configured printers, including the access code (server side only)."""
    return _read()


def get(pid: str) -> Optional[dict]:
    """One complete printer configuration, or None."""
    p = next((p for p in _read() if p["id"] == pid), None)
    if p and p.get("type") == "anycubic":       # Anycubic via Home Assistant (anycubic.py): no address or code
        return p if p.get("ha_entity") else None
    return p if p and p.get("ip") and p.get("serial") and p.get("code") else None


def name_of(pid: str) -> str:
    return next((p["name"] for p in _read() if p["id"] == pid), pid or "")


# #169: own picture per printer (data dir, written by main.py), None = the drawn standard printer
IMAGE_DIR = db.DATA_DIR / "printer-images"


def image_version(pid: str) -> Optional[int]:
    """Modification time of the printer's own picture, used as cache key in its URL."""
    try:
        return int((IMAGE_DIR / f"{pid}.img").stat().st_mtime) if re.fullmatch(r"[A-Za-z0-9_-]{1,40}", pid or "") else None
    except OSError:
        return None


def public_config() -> dict:
    """For the UI – without access codes."""
    return {"printers": [{"id": p["id"], "name": p["name"], "ip": p.get("ip") or "", "serial": p.get("serial") or "",
                          "has_code": bool(p.get("code")), "on": bool(p.get("on")), "model": model_name(p.get("serial") or ""),
                          "type": p.get("type") or "bambu", "ha_entity": p.get("ha_entity") or "",
                          "image": image_version(p["id"])}
                         for p in _read()]}


def _clean(ip: str, serial: str, code: str) -> tuple:
    ip = (ip or "").strip()
    serial = (serial or "").strip().upper()
    code = (code or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9.\-]{3,253}", ip):
        raise ValueError("Please enter the printer's IP address, e.g. 192.168.1.50")
    if not re.fullmatch(r"[A-Z0-9]{8,20}", serial):
        raise ValueError("The serial number consists of 8–20 letters and digits (printer › Settings › Device)")
    if not re.fullmatch(r"[A-Za-z0-9]{6,16}", code):
        raise ValueError("The access code has 8 characters (printer › Settings › Network › Access code)")
    return ip, serial, code


def save_printer(pid: Optional[str], name: str, ip: str, serial: str, code: Optional[str], test: bool = True) -> dict:
    """Add (pid None) or change a printer. An empty code keeps the stored one. The connection is tested first.
    Returns {"id", "summary"}."""
    with _cfg_lock:
        cur = _read()
    old = next((p for p in cur if p["id"] == pid), None) if pid else None
    if pid and old is None:
        raise ValueError("Printer not found")
    if old and not code and (ip or "").strip() != old.get("ip"):
        # the stored code only goes to the address it was entered for: whoever changes the address types it again
        raise ValueError("Please enter the access code again for the new address")
    code = code or (old or {}).get("code") or ""
    ip, serial, code = _clean(ip, serial, code)
    if any(p.get("serial") == serial and p["id"] != pid for p in cur):
        raise ValueError("This printer is already set up")
    summary = test_connection(ip, serial, code) if test else {}
    name = (name or "").strip()[:40] or model_name(serial) or "Printer"
    if any(p["name"].lower() == name.lower() and p["id"] != pid for p in cur):
        raise ValueError("Another printer already has this name")
    with _cfg_lock:
        cur = _read()
        if old is not None:
            for p in cur:
                if p["id"] == pid:
                    p.update(name=name, ip=ip, serial=serial, code=code)
        else:
            n = 1
            while any(p["id"] == f"p{n}" for p in cur):
                n += 1
            pid = f"p{n}"
            cur.append({"id": pid, "name": name, "ip": ip, "serial": serial, "code": code, "on": True})
        _write(cur)
    return {"id": pid, "summary": summary}


def set_on(pid: str, on: bool) -> None:
    with _cfg_lock:
        cur = _read()
        for p in cur:
            if p["id"] == pid:
                p["on"] = bool(on)
        _write(cur)


def delete_printer(pid: str) -> None:
    with _cfg_lock:
        cur = [p for p in _read() if p["id"] != pid]
        if cur:
            _write(cur)
        else:
            try:
                CONFIG.unlink()
            except FileNotFoundError:
                pass


# ---------------------------------------------------------------- MQTT

def _client(serial: str, code: str, on_message, on_connect=None, on_disconnect=None):
    import paho.mqtt.client as mqtt
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"pixxelspool-{os.getpid()}-{int(time.time()) % 10000}",
                    protocol=mqtt.MQTTv311)
    c.username_pw_set(USER, code)
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE   # the printer uses a self-signed certificate
    c.tls_set_context(ctx)
    c.on_message = on_message
    if on_connect:
        c.on_connect = on_connect
    if on_disconnect:
        c.on_disconnect = on_disconnect
    return c


def _rc_text(rc) -> str:
    v = getattr(rc, "value", rc)
    return {4: "Wrong access code", 5: "Access code rejected", 134: "Wrong access code",
            135: "Access denied (developer mode needed?)"}.get(v, f"Connection refused ({rc})")


def test_connection(ip: str, serial: str, code: str, timeout: float = 12) -> dict:
    """Connect once, request the full state and return a summary. Raises ValueError with a readable message."""
    got: dict = {}
    err: dict = {}
    done = threading.Event()

    def on_connect(c, _u, _f, rc, _p=None):
        if getattr(rc, "is_failure", False) or getattr(rc, "value", rc) != 0:
            err["msg"] = _rc_text(rc)
            done.set()
            return
        c.subscribe(f"device/{serial}/report")
        c.publish(f"device/{serial}/request", json.dumps(PUSHALL))

    def on_message(_c, _u, msg):
        try:
            data = json.loads(msg.payload)
        except ValueError:
            return
        merge(got, data)
        if "print" in got and (got["print"].get("ams") or got["print"].get("gcode_state")):
            done.set()

    c = _client(serial, code, on_message, on_connect)
    try:
        c.connect(ip, PORT, keepalive=30)
    except OSError as e:
        raise ValueError(f"Printer at {ip} not reachable ({e.strerror or e})")
    c.loop_start()
    try:
        if not done.wait(timeout):
            raise ValueError("Connected, but the printer sends no data. Is the serial number correct?")
        if err:
            raise ValueError(err["msg"])
    finally:
        c.loop_stop()
        try:
            c.disconnect()
        except Exception:
            pass
    return summarize(got)


def _tray_replaces(t: dict) -> bool:
    """An AMS tray report that describes the whole slot: an empty slot (only its id) or a complete spool.
    Merging those field by field would keep the previous spool's tray_uuid, so after moving a spool to
    another slot both slots showed the same spool."""
    return set(t) <= {"id", "state"} or "tray_uuid" in t or "tray_type" in t


def merge(dst: dict, src: dict) -> dict:
    """Merge a partial report into the full state. Lists of objects with 'id' are merged per id."""
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            merge(dst[k], v)
        elif (isinstance(v, list) and isinstance(dst.get(k), list) and v and all(isinstance(x, dict) and "id" in x for x in v)
              and all(isinstance(x, dict) and "id" in x for x in dst[k])):
            by_id = {x["id"]: x for x in dst[k]}
            for x in v:
                if x["id"] in by_id and k == "tray" and _tray_replaces(x):
                    by_id[x["id"]].clear()          # new spool or empty slot: drop what the old spool left behind
                    by_id[x["id"]].update(copy.deepcopy(x))
                elif x["id"] in by_id:
                    merge(by_id[x["id"]], x)
                else:
                    dst[k].append(copy.deepcopy(x))
        else:
            dst[k] = copy.deepcopy(v)
    return dst


# ---------------------------------------------------------------- interpretation

def _f(v, default=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _unit_climate(unit: dict) -> tuple:
    """(humidity in %, temperature) of an AMS. An AMS without these sensors (AMS lite) sends 0 for both: None then."""
    return _f(unit.get("humidity_raw")) or None, _f(unit.get("temp")) or None


def _measures(unit: dict, model: str) -> bool:
    """Can this AMS measure how much is left? The AMS lite can't: it reports 100 % for every Bambu spool. It is told by
    its type (lowest 4 bits of "info": 2) or by its printer (an A1 can also have a real AMS, which has climate sensors)."""
    if _unit_climate(unit) != (None, None):
        return True
    try:
        kind = int(str(unit.get("info") or "0"), 16) & 0xF
    except ValueError:
        kind = 0
    return not (kind == 2 or model in AMS_LITE)


def trays(state: dict) -> list:
    """AMS slots (and external spools) in one uniform shape."""
    p = state.get("print") or {}
    ams = p.get("ams") or {}
    now = _active(p)
    out = []
    for unit in _units(ams):
        uid = int(_f(unit.get("id"), 0))
        hum_raw, temp = _unit_climate(unit)
        for t in unit.get("tray") or []:
            tid = int(_f(t.get("id"), 0))
            gid = _gid(uid, tid)
            t = t if _present(ams, gid) else {"id": t.get("id")}
            out.append({
                "ams": uid + 1, "slot": tid + 1, "name": _slot_name(uid, tid),
                "tray_uuid": (t.get("tray_uuid") or "").upper(), "tag_uid": t.get("tag_uid") or "",
                "type": t.get("tray_type") or "", "sub": t.get("tray_sub_brands") or "",
                "color": (t.get("tray_color") or "")[:6].upper(), "cols": [c[:6].upper() for c in t.get("cols") or []],
                "material_id": t.get("tray_info_idx") or "", "remain": _f(t.get("remain")),
                "weight": _f(t.get("tray_weight")), "active": str(gid) in now,
                "humidity": int(_f(unit.get("humidity"), 0)) or None,
                "humidity_pct": hum_raw, "temp": temp,
                "dry_time": _f(unit.get("dry_time")),
            })
    for i, ext in enumerate(_ext_trays(p)):
        out.append({
            "ams": 0, "slot": int(_f(ext.get("id"), 254 + i)), "name": _ext_name(ext.get("id"), i),
            "tray_uuid": (ext.get("tray_uuid") or "").upper(), "tag_uid": ext.get("tag_uid") or "",
            "type": ext.get("tray_type") or "", "sub": ext.get("tray_sub_brands") or "",
            "color": (ext.get("tray_color") or "")[:6].upper(), "cols": [],
            "material_id": ext.get("tray_info_idx") or "", "remain": _f(ext.get("remain")),
            "weight": _f(ext.get("tray_weight")), "active": str(ext.get("id")) in now,
            "humidity": None, "humidity_pct": None, "temp": None, "dry_time": None,
        })
    return out


EMPTY_UUID = "0" * 32


def _ext_trays(p: dict) -> list:
    """External spool holders: H2 models report them in vir_slot (two holders), older models in vt_tray."""
    vir = [x for x in p.get("vir_slot") or [] if isinstance(x, dict)]
    return vir or ([p["vt_tray"]] if isinstance(p.get("vt_tray"), dict) else [])


def _ext_name(tid, i: int = 0) -> str:
    """Name of an external holder by its id (254, 255), the same names the print file mapping uses (job_weights)."""
    n = int(_f(tid, 254 + i))
    return "External spool 2" if n == 255 else "External spool"


HT_BASE = 128   # AMS HT units report ids 128-135, one slot each; tray_now and the print mapping use that id
_SEQ = itertools.count(int(time.time()) % 100000 * 1000)    # sequence_id of our commands (COD-5)


def _gid(uid: int, tid: int) -> int:
    """Global slot number as tray_now and the print mapping use it: uid * 4 + slot, the unit id for an AMS HT."""
    return uid if uid >= HT_BASE else uid * 4 + tid


def _units(ams: dict) -> list:
    """AMS units in id order: with a Filament Track Switch the H2C reports them in another order (unit 1 first)."""
    return sorted((u for u in ams.get("ams") or [] if isinstance(u, dict)), key=lambda u: _f(u.get("id"), 0))


def _own_power(unit: dict) -> bool:
    """#113: the AMS runs on its own power supply. In the unit's "info" (hex) bits 12-15 are 2 with a power supply of
    its own and 1 when the printer powers it (H2C with AMS 2 Pro, seen by pulling the plug)."""
    try:
        return (int(str(unit.get("info") or "0"), 16) >> 12) & 0xF == 2
    except ValueError:
        return False


def _loaded(p: dict) -> set:
    """Global slot numbers (as strings) whose filament sits in a nozzle now. H2 series: per extruder "snow" =
    (unit << 8) | slot, 0xFFFF none; others: ams.tray_now (255 none)."""
    ext = (((p.get("device") or {}).get("extruder") or {}).get("info")) or []
    out = set()
    for e in ext:
        s = int(_f(e.get("snow"), 0xFFFF) or 0)
        uid, tid = s >> 8, s & 0xFF
        if s != 0xFFFF and uid < 0xFE and tid != 0xFF:
            out.add(str(_gid(uid, tid)))
    if not ext:
        now = str((p.get("ams") or {}).get("tray_now") or "255")
        if now not in ("254", "255"):
            out.add(now)
    return out


def _drying(unit: dict):
    """The AMS dries right now (AMS 2 Pro, AMS HT): {"min": minutes left, "temp": °C, "filament": what for}, else None.
    Seen on an H2C: dry_time counts down in minutes, dry_setting holds what was set on the printer."""
    left = _f(unit.get("dry_time"), 0) or 0
    if left <= 0:
        return None
    ds = unit.get("dry_setting") if isinstance(unit.get("dry_setting"), dict) else {}
    t = _f(ds.get("dry_temperature"))
    return {"min": int(left), "temp": t if t and t > 0 else None, "filament": ds.get("dry_filament") or ""}


def _slot_name(uid: int, tid: int) -> str:
    return f"AMS HT {uid - HT_BASE + 1}" if uid >= HT_BASE else f"AMS {uid + 1} · Slot {tid + 1}"


def _split_slot(v: int):
    """#134: H2 models (always in the nozzle info, with a Filament Track Switch also in the print mapping) name a slot
    as (unit id << 8) + slot, e.g. 258 = unit 1, slot 2. Returns (unit, slot), or None for "nothing"."""
    hi, lo = v >> 8, v & 0xFF
    if v < 0 or hi == 0xFF or lo == 0xFF:      # 65535 and 65279 (0xFEFF): nothing loaded
        return None
    return hi, lo


def _map_name(m: int) -> str:
    """Slot name for a value of the print mapping (0-15 AMS, 128-135 AMS HT, 254/255 external holders, or from 256 on
    (unit << 8) + slot, see _split_slot)."""
    if m in (254, 255):
        return _ext_name(m)
    if m >= 256:
        us = _split_slot(m)
        if us is None:
            return ""
        u, t = us
        return _ext_name(u) if u in (254, 255) else _slot_name(u, t)
    return _slot_name(m, 0) if m >= HT_BASE else _slot_name(m // 4, m % 4)


def _active(p: dict) -> set:
    """Global ids (as strings, see _gid) of the slots feeding a nozzle right now. H2 models report this per nozzle
    (extruder info "snow"); their tray_now then only holds the slot number without the unit (#134: with a Filament
    Track Switch tray_now "2" meant unit 1, slot 2). Other models: tray_now."""
    ext = ((p.get("device") or {}).get("extruder") or {}).get("info") or []
    snow = [e.get("snow") for e in ext if isinstance(e, dict) and isinstance(e.get("snow"), (int, float))]
    if not snow:
        return {str((p.get("ams") or {}).get("tray_now", ""))}
    # external holders: still by tray_now (254/255); the nozzle info is not known for them yet
    now = str((p.get("ams") or {}).get("tray_now", ""))
    out = {now} if now in ("254", "255") else set()
    for v in snow:
        us = _split_slot(int(v))
        if us and us[0] not in (254, 255):
            out.add(str(_gid(*us)))
    return out


def _present(ams: dict, gid: int) -> bool:
    """Does the printer report a spool in this AMS slot? tray_exist_bits is a hex bit mask (bit = uid * 4 + slot);
    without it every slot counts as present."""
    bits = ams.get("tray_exist_bits")
    if gid >= HT_BASE:      # the bit mask only covers the 4-slot units: an AMS HT slot counts by its tray data
        return True
    try:
        return bool(int(str(bits), 16) >> gid & 1) if bits not in (None, "") else True
    except ValueError:
        return True


def _bit(mask, gid: int) -> bool:
    try:
        return bool(int(str(mask), 16) >> gid & 1) if mask not in (None, "") else False
    except ValueError:
        return False


def ha_trays(state: dict, model: str = "") -> list:
    """Slots in the same shape as homeassistant.fetch_trays, so stock sync and display stay the same."""
    p = state.get("print") or {}
    ams = p.get("ams") or {}
    now = _active(p)
    out = []

    def one(t: dict, name: str, gid: str, unit: Optional[dict] = None, ams_no: int = 0) -> dict:
        """One AMS tray or external spool as a slot dict."""
        uuid = (t.get("tray_uuid") or "").upper()
        typ = t.get("tray_type") or ""
        sub = t.get("tray_sub_brands") or ""
        label = ("Bambu " + sub if sub and uuid and uuid != EMPTY_UUID else sub or typ) or "Empty"
        remain = t.get("remain")
        d = {
            "entity": f"bambu:{gid}", "name": name,
            "tray_uuid": uuid if uuid and uuid != EMPTY_UUID else None,
            "remain": remain if isinstance(remain, (int, float)) and uuid and uuid != EMPTY_UUID else -1,
            "active": gid in now, "type": typ or "Empty",
            "color": "#" + (t.get("tray_color") or "00000000").upper(),
            # "ams" (unit number, 0 = external) and "material_id" as in trays(): the print check needs them for the AMS backup
            "ams": ams_no, "filament_id": t.get("tray_info_idx") or "", "material_id": t.get("tray_info_idx") or "",
            "tag_uid": t.get("tag_uid") or "",
            "tray_weight": t.get("tray_weight") or 0, "label": label, "state": label,
        }
        if unit is not None:
            hum, temp = _unit_climate(unit)
            d.update(humidity=hum, humidity_level=int(_f(unit.get("humidity"), 0)) or None,
                     ams_temp=temp, own_power=_own_power(unit), drying=_drying(unit),
                     can_dry=_can_dry(p, unit), loaded=gid in _loaded(p), measures=_measures(unit, model))
            if not d["measures"]:
                d["remain"] = -1        # an AMS lite says 100 % whatever is left: not known
        return d

    for i, ext in enumerate(_ext_trays(p)):
        out.append(one(ext, _ext_name(ext.get("id"), i), str(ext.get("id", 254 + i))))
    for unit in _units(ams):
        uid = int(_f(unit.get("id"), 0))
        for t in unit.get("tray") or []:
            tid = int(_f(t.get("id"), 0))
            gid = _gid(uid, tid)
            present = _present(ams, gid)
            if not present:
                t = {"id": t.get("id")}
            d = one(t, _slot_name(uid, tid), str(gid), unit, uid + 1)
            # the AMS reports a spool here (bit mask), but no material is set for it (no Bambu tag, not set on the
            # printer): occupied, not empty. Without the bit mask nothing is known about it.
            d["occupied"] = present if ams.get("tray_exist_bits") not in (None, "") and gid < HT_BASE else None
            # DRU-3: the AMS is still reading this slot's tag: not yet known whether it is a Bambu spool
            d["reading"] = present and gid < HT_BASE and _bit(ams.get("tray_reading_bits"), gid)
            if d["occupied"] and d["type"] == "Empty" and not d["tray_uuid"]:
                d.update(type="", label="", state="")
            out.append(d)
    return out


def job(state: dict) -> dict:
    p = state.get("print") or {}
    return {
        "state": (p.get("gcode_state") or "").lower(),          # idle, prepare, running, pause, finish, failed
        "progress": _f(p.get("mc_percent")),
        "remaining_min": _f(p.get("mc_remaining_time")),
        "layer": _f(p.get("layer_num")), "layers": _f(p.get("total_layer_num")),
        "name": p.get("subtask_name") or "", "file": p.get("gcode_file") or "",
        "errors": len(p.get("hms") or []), "print_error": p.get("print_error") or 0,
        "task": _task_id(p), "plate": int(_f(p.get("plate_idx"), 1) or 1),
        "mapping": [m for m in _mapping(p) if isinstance(m, (int, float))],
        "slots": [_map_name(int(m)) for m in _mapping(p) if isinstance(m, (int, float)) and int(m) >= 0 and int(m) != 65535],
    }


def pr_has_state(data) -> bool:
    """A report that carries the job state (a full report, or a change of the state)."""
    return isinstance(data, dict) and isinstance(data.get("print"), dict) and bool(data["print"].get("gcode_state"))


_odd_states: set = set()     # (printer id, gcode_state) already logged as neither busy nor startable


def startable(t) -> bool:
    """The printer's job state is known from this connection and lets a new print (or a move) start: idle, finished
    or failed. An empty or unknown state, or one kept from before a reconnect, does not."""
    if not (bool(t) and t.state.get("status") == "connected" and bool(getattr(t, "fresh", False))):
        return False
    st = job(t.snapshot())["state"]
    if st in ("idle", "finish", "failed"):
        return True
    key = (getattr(t, "pid", ""), st)
    if st and st not in ("prepare", "running", "pause", "slicing") and key not in _odd_states:
        _odd_states.add(key)     # a state this firmware reports that we do not know: once per printer and state
        log.info("Printer %s reports the job state %r: not taken as free", key[0], st)
    return False


def _mapping(p: dict) -> list:
    """#187: the A1 (and other models without the H2's Filament Track Switch) report only ams_mapping (-1 = unused)."""
    return p.get("mapping") or p.get("ams_mapping") or []


def _task_id(p: dict) -> str:
    """Id of the print job. #189: a print started on the printer itself (or from its SD card) reports subtask and task id
    "0" for every print; then the job id (if any) and the file name tell the prints apart."""
    t = next((str(v) for v in (p.get("subtask_id"), p.get("task_id")) if v not in (None, "", 0, "0")), "")
    if t or not p.get("subtask_name"):
        return t
    jid = p.get("job_id")
    return f"local:{jid if jid not in (None, '', 0, '0') else ''}:{p['subtask_name']}"


STATE_TEXT = {"idle": "Ready", "prepare": "Preparing", "slicing": "Preparing", "running": "Printing", "pause": "Paused",
            "finish": "Finished", "failed": "Failed", "init": "Starting", "offline": "Offline"}


def _temp(v):
    """H2 models pack current and target value into one number: (target << 16) | current."""
    try:
        v = int(v)
    except (TypeError, ValueError):
        return None, None
    return v & 0xFFFF, v >> 16


# air duct mode of the H2 series (device.airduct.modeCur), names as in Bambu Studio
AIR_MODES = {0: "Cooling", 1: "Heating", 2: "Exhaust", 3: "Full cooling"}


def printer_view(state: dict, printer: str = "") -> dict:
    """Compact status for the printer card (including the hotend rack on the H2C). printer: the model by serial number."""
    p = state.get("print") or {}
    dev = p.get("device") or {}
    jb = job(state)
    ext = ((dev.get("extruder") or {}).get("info")) or []
    noz = ((dev.get("nozzle") or {}).get("info")) or []
    rack_ids = sorted(int(n.get("id", -1)) for n in noz if int(n.get("id", -1)) >= 16)
    has_rack = bool(rack_ids)
    model = "H2C" if has_rack else "H2D" if len(ext) > 1 else ""
    temps = []
    if ext:
        # H2 series: extruder 0 is the right nozzle, 1 the left one; show left first
        for e in sorted(ext, key=lambda e: -int(e.get("id", 0))):
            cur, tar = _temp(e.get("temp"))
            if cur is not None:
                label = ("Nozzle R" if int(e.get("id", 0)) == 0 else "Nozzle L") if len(ext) > 1 else "Nozzle"
                temps.append({"label": label, "cur": cur, "tar": tar})
    else:
        temps.append({"label": "Nozzle", "cur": _f(p.get("nozzle_temper")), "tar": _f(p.get("nozzle_target_temper"))})
    temps.append({"label": "Bed", "cur": _f(p.get("bed_temper")), "tar": _f(p.get("bed_target_temper"))})
    ch = ((dev.get("ctc") or {}).get("info") or {}).get("temp")
    if ch is None:
        ch = p.get("chamber_temper")
    if ch is not None and printer not in NO_CHAMBER_SENSOR:
        temps.append({"label": "Chamber", "cur": _f(ch), "tar": None})

    def nozzle(n: dict) -> dict:
        # type code of the H2 series, e.g. "HS01": the first two letters are the flow (HS standard, HH high flow),
        # the digits the nozzle material (00 stainless steel, 01 hardened steel). A stock H2C reports HS01 for its
        # 0.4/0.6 mm hotends and HS00 for the 0.2 mm one. Before, "H…" was read as hardened and "…01" as high flow.
        typ = (n.get("type") or "").upper()
        chip = n.get("sn") not in (None, "", "N/A")
        return {"id": int(n.get("id", -1)), "diameter": _f(n.get("diameter")), "type": typ,
                "material": {"00": "stainless steel", "01": "hardened steel"}.get(typ[2:4], ""),
                "flow": {"HH": "High Flow", "HS": "Standard"}.get(typ[:2], ""),
                # a hotend without a chip (the left one of the H2C) has no running time
                "hours": round((_f(n.get("p_t"), 0) or 0) / 3600, 1) if chip or _f(n.get("p_t"), 0) else None,
                "filament_id": n.get("fila_id") or "",
                "color": "#" + (n.get("color_m") or "00000000")[:6] if (n.get("color_m") or "00000000")[6:8] not in ("00", "") else None,
                "sn": n.get("sn") if n.get("sn") not in (None, "N/A") else ""}
    # on the nozzles: id 0 is the right one, 1 the left one (H2 series); left first, as the temperatures
    two = len(ext) > 1 or sum(1 for n in noz if int(n.get("id", -1)) < 16) > 1
    side = lambda i: ("Nozzle R" if i == 0 else "Nozzle L") if two else "Nozzle"
    mounted = [dict(nozzle(n), where=side(int(n["id"])))
               for n in sorted((n for n in noz if int(n.get("id", -1)) < 16), key=lambda n: -int(n["id"]))]
    if not mounted and (_f(p.get("nozzle_diameter")) is not None or p.get("nozzle_type")):
        # one nozzle without the H2 list (A1, P1, X1): its diameter and kind ("stainless_steel", "hardened_steel")
        mat = _noz_material(p.get("nozzle_type"))
        mounted = [{"id": 0, "diameter": _f(p.get("nozzle_diameter")), "type": str(p.get("nozzle_type") or ""),
                    "material": {"stainless": "stainless steel", "hardened": "hardened steel"}.get(mat, ""), "flow": "",
                    "hours": None, "filament_id": "", "color": None, "sn": "", "where": "Nozzle"}]
    rack = []
    if has_rack:
        by = {int(n.get("id")): n for n in noz}
        # the rack slot the hotend on the right nozzle was taken from (src_id), when that slot is empty now
        src = int(_f((dev.get("nozzle") or {}).get("src_id"), -1) or -1)
        src = src if 16 <= src < 22 and src not in by else None
        for pos in range(16, 22):
            n = by.get(pos)
            rack.append(dict(nozzle(n), where=f"Rack {pos - 15}") if n else
                        dict({"id": pos, "where": f"Rack {pos - 15}", "empty": True}, **({"on": side(0)} if pos == src else {})))
        for m in mounted:
            if m["id"] == 0 and src:
                m["from"] = f"Rack {src - 15}"
    hms = p.get("hms") or []
    duct = dev.get("airduct") or {}
    air = AIR_MODES.get(duct.get("modeCur")) if isinstance(duct, dict) and duct.get("modeList") else None
    return {
        "model": model, "state": jb["state"], "state_text": STATE_TEXT.get(jb["state"], jb["state"] or "–"),
        "name": jb["name"], "progress": jb["progress"], "remaining_min": jb["remaining_min"],
        "layer": jb["layer"], "layers": jb["layers"], "temps": temps,
        "errors": len(hms), "print_error": jb["print_error"], "wifi": p.get("wifi_signal") or "",
        "light": next((l.get("mode") for l in p.get("lights_report") or [] if l.get("node") == "chamber_light"), None),
        "lights": [l.get("node") for l in p.get("lights_report") or [] if l.get("node")],
        "speed": {1: "Silent", 2: "Standard", 3: "Sport", 4: "Turbo"}.get(int(_f(p.get("spd_lvl"), 0) or 0), ""),
        "mounted": mounted, "rack": rack, "air": air, "switch": track_switch(p),
        # bed control (advanced): homed Z axis (home_flag bit 2; 0 = not reported, counts as homed, as in Bambu Studio);
        # on an A1 the bed does not move up and down, the Z axis is the gantry
        "home_z": _home_z(p), "slinger": printer in BED_SLINGER,
        "ctl": _ctl_view(p, dev, duct, printer),
    }


def _ctl_view(p: dict, dev: dict, duct: dict, printer: str) -> dict:
    """What the advanced control offers: the heaters with their extruder, the fans (0-100 %), the air duct modes,
    the print speed level. Fans: the H2 series lists them in device.airduct.parts (id >> 4: 1 part cooling,
    2 auxiliary, 3 chamber), older printers report cooling/big_fan1/big_fan2 in steps of 0-15."""
    ext = ((dev.get("extruder") or {}).get("info")) or []
    heat = [{"part": "nozzle", "nozzle": int(e.get("id", 0)), "label": ("Nozzle R" if int(e.get("id", 0)) == 0 else "Nozzle L")
             if len(ext) > 1 else "Nozzle", "cur": _temp(e.get("temp"))[0], "tar": _temp(e.get("temp"))[1]}
            for e in sorted(ext, key=lambda e: -int(e.get("id", 0)))] or \
           [{"part": "nozzle", "nozzle": 0, "label": "Nozzle", "cur": _f(p.get("nozzle_temper")), "tar": _f(p.get("nozzle_target_temper"))}]
    heat.append({"part": "bed", "label": "Bed", "cur": _f(p.get("bed_temper")), "tar": _f(p.get("bed_target_temper"))})
    if dev.get("ctc"):
        cur, tar = _temp(((dev.get("ctc") or {}).get("info") or {}).get("temp"))
        heat.append({"part": "chamber", "label": "Chamber", "cur": cur, "tar": tar})
    names = {1: "Part cooling fan", 2: "Auxiliary fan", 3: "Chamber fan"}
    if isinstance(duct, dict) and duct.get("parts"):
        fans = [{"id": int(x.get("id", 0)) >> 4, "name": names[int(x.get("id", 0)) >> 4], "pct": int(_f(x.get("state"), 0) or 0)}
                for x in duct["parts"] if int(x.get("id", 0)) >> 4 in names]
        modes = [{"id": m.get("modeId"), "name": AIR_MODES[m.get("modeId")]} for m in duct.get("modeList") or []
                 if m.get("modeId") in AIR_MODES and int(duct.get("modeVisable", 0xFF) or 0) >> int(m.get("modeId")) & 1]
    else:
        keys = {1: "cooling_fan_speed"} if printer in BED_SLINGER else {1: "cooling_fan_speed", 2: "big_fan1_speed", 3: "big_fan2_speed"}
        fans = [{"id": i, "name": names[i], "pct": min(100, round((_f(p.get(k), 0) or 0) / 15 * 10) * 10)} for i, k in keys.items()]
        modes = []
    return {"heat": heat, "fans": fans, "air_modes": modes, "air_mode": duct.get("modeCur") if modes else None,
            "speed": int(_f(p.get("spd_lvl"), 0) or 0), "dry": {m: v[:4] for m, v in DRY_PRESETS.items()}}


# printers without an enclosure, and the ones whose AMS is an AMS lite
NO_ENCLOSURE = ("A1", "A1 mini", "P1P")
AMS_LITE = ("A1", "A1 mini")
# not CoreXY: the bed moves along Y, the gantry along Z (Bambu Studio turns Y and Z round for them)
BED_SLINGER = ("A1", "A1 mini")


def _home_z(p: dict) -> bool:
    hf = int(_f(p.get("home_flag"), 0) or 0)
    return hf == 0 or bool(hf >> 2 & 1)


def signed(p: dict) -> bool:
    """The printer takes only commands signed by Bambu (authorization control; developer mode off), read from its own
    status without sending anything: bit 29 of "fun", or bit 4 of "flag3" on firmware that reports no "fun" (A1)."""
    if p.get("fun"):
        return _fun_bit(p, 29)
    f3 = p.get("flag3")
    return isinstance(f3, int) and bool(f3 >> 4 & 1)


def _fun_bit(p: dict, bit: int, key: str = "fun") -> bool:
    """A capability bit of the printer's "fun" / "fun2" (hex) field, as Bambu Studio reads it."""
    try:
        return bool(int(str(p.get(key)), 16) >> bit & 1) if p.get(key) else False
    except ValueError:
        return False


def _can_dry(p: dict, unit: dict) -> bool:
    """The AMS can dry from afar: the printer says so ("fun2" bit 5), the unit has a heater (AMS 2 Pro, AMS HT:
    they report dry_setting)."""
    return _fun_bit(p, 5, "fun2") and isinstance(unit.get("dry_setting"), dict)


# drying in the AMS per material, after Bambu Lab's filament profiles: °C in an AMS 2 Pro and in an AMS HT, hours in
# each, and the softening point (sent along as the cooling temperature, as Bambu Studio does)
DRY_PRESETS = {
    "PLA": (45, 45, 12, 12, 50), "PETG": (65, 65, 12, 12, 60), "PET": (65, 65, 12, 12, 60),
    "ABS": (65, 80, 12, 8, 80), "ASA": (65, 80, 12, 8, 85), "HIPS": (65, 80, 12, 12, 80),
    "TPU": (65, 75, 12, 18, 50), "PA": (65, 85, 12, 12, 150), "PC": (65, 80, 12, 8, 90), "PVA": (65, 85, 12, 18, 75),
}
DRY_MAX = {False: 65, True: 85}       # AMS 2 Pro, AMS HT


def dry_preset(material: str, ht: bool) -> dict:
    m = (material or "").upper().split("-")[0].split(" ")[0]
    m = "PA" if m.startswith("PA") else m
    t2, tht, h2, hht, soft = DRY_PRESETS.get(m, (45, 45, 8, 8, 50))
    return {"temp": tht if ht else t2, "hours": hht if ht else h2, "soft": soft, "max": DRY_MAX[ht]}


# a spool for an AMS slot that has no Bambu Lab tag: the filament as the printer knows it. Bambu Lab's generic
# profiles (their filament ids) and nozzle ranges
GENERIC = {"PLA": ("GFL99", 190, 240), "PETG": ("GFG99", 220, 260), "PET": ("GFG99", 220, 260),
           "ABS": ("GFB99", 240, 280), "ASA": ("GFB98", 240, 280), "HIPS": ("GFS98", 220, 270),
           "TPU": ("GFU99", 200, 250), "PA": ("GFN99", 260, 300), "PC": ("GFC99", 260, 290), "PVA": ("GFS99", 190, 240)}


def generic_name(fid: str) -> str:
    """Bambu's id of a generic profile as Bambu names it (GFL99 -> "Generic PLA"), else ""."""
    return next((f"Generic {m}" for m, g in GENERIC.items() if g[0] == fid and m != "PET"), "")


def filament_setting(material: str, hex_: str, material_id: str = "") -> dict:
    """What "ams_filament_setting" needs for a spool: type, filament id, color (RRGGBBAA), nozzle range."""
    m = (material or "PLA").upper()
    m = "PA" if m.startswith("PA") else m
    fid, lo, hi = GENERIC.get(m, GENERIC["PLA"])
    return {"tray_type": m if m in GENERIC else "PLA", "tray_info_idx": material_id or fid,
            "tray_color": ((hex_ or "#FFFFFF").lstrip("#")[:6].upper() or "FFFFFF") + "FF",
            "nozzle_temp_min": lo, "nozzle_temp_max": hi}
# no temperature sensor in the chamber: they send a fixed 5 °C
NO_CHAMBER_SENSOR = ("A1", "A1 mini", "P1P", "P1S")


def _noz_material(t: str) -> str:
    """"stainless" or "hardened" from nozzle_type ("stainless_steel", "hardened_steel") or an H2 type code (HS00/HS01)."""
    t = (t or "").lower()
    if "stainless" in t or (len(t) >= 4 and t[:1] == "h" and t[2:4] == "00"):
        return "stainless"
    if "hardened" in t or (len(t) >= 4 and t[:1] == "h" and t[2:4] == "01"):
        return "hardened"
    return ""


def slot_nozzles(state: dict) -> dict:
    """Which nozzle(s) may feed each slot, for the filament check at print start: {slot name: [{"diameter", "material"}]}
    plus "*" for all nozzles of the printer. H2 series: an AMS is tied to one nozzle (bits 8-11 of its "info":
    0 right, 1 left, 14 = through a Filament Track Switch, then the switch tells where a loaded slot goes). Slots whose
    nozzle is unknown (external holders, a slot not in the switch) get all nozzles."""
    p = state.get("print") or {}
    dev = p.get("device") or {}
    noz = [n for n in ((dev.get("nozzle") or {}).get("info") or []) if int(_f(n.get("id"), -1)) < 16]
    by_ext = {int(_f(n.get("id"), 0)): {"diameter": _f(n.get("diameter")), "material": _noz_material(n.get("type"))} for n in noz}
    if not by_ext:   # one nozzle
        d = _f(p.get("nozzle_diameter"))
        if d is None and not p.get("nozzle_type"):
            return {}
        one = [{"diameter": d, "material": _noz_material(p.get("nozzle_type"))}]
        return {"*": one}
    out = {"*": list(by_ext.values())}
    fs = dev.get("fila_switch") if isinstance(dev.get("fila_switch"), dict) else {}
    lanes = {}
    for i, v in enumerate((fs.get("in") or [])[:2]):
        us = _split_slot(int(v)) if isinstance(v, (int, float)) and v >= 0 else None
        o = (fs.get("out") or [None, None])[i] if i < len(fs.get("out") or []) else None
        if us and o in by_ext:
            lanes[us] = by_ext[o]
    for u in _units(p.get("ams") or {}):
        uid = int(_f(u.get("id"), 0))
        try:
            ext = (int(str(u.get("info") or "0"), 16) >> 8) & 0xF
        except ValueError:
            ext = None
        for tr in u.get("tray") or []:
            tid = int(_f(tr.get("id"), 0))
            n = by_ext.get(ext) if ext in (0, 1) else lanes.get((uid, tid))
            if n:
                out[_slot_name(uid, tid)] = [n]
    return out


def nozzle_sizes(state: dict) -> list:
    """Every nozzle diameter the printer can print with: the mounted ones and, on the H2C, the hotends in its rack (it
    changes them by itself during a print). For the print queue: a file sliced for a 0.2 mm nozzle fits when one lies
    in the rack."""
    p = state.get("print") or {}
    info = (((p.get("device") or {}).get("nozzle") or {}).get("info")) or []
    out = {_f(n.get("diameter")) for n in info if isinstance(n, dict)}
    out |= {n.get("diameter") for n in slot_nozzles(state).get("*") or []}
    return sorted(d for d in out if d)


def track_switch(p: dict):
    """#112: Filament Track Switch (H2 series), None without one. device.fila_switch: "in" = the slot in each of its
    two inputs ((unit << 8) + slot, -1 = empty), "out" = the extruder each input leads to (0 right, 1 left, 14 = none).
    Seen on an H2C: idle {in:[-1,-1], out:[14,14], stat:1}, printing from AMS 2 slot 3 {in:[258,-1], out:[0,1], stat:0}."""
    fs = (p.get("device") or {}).get("fila_switch")
    if not isinstance(fs, dict):
        return None
    ins, outs = fs.get("in") or [], fs.get("out") or []
    lanes = []
    for i, v in enumerate(ins[:2]):
        us = _split_slot(int(v)) if isinstance(v, (int, float)) and v >= 0 else None
        o = outs[i] if i < len(outs) else None
        lanes.append({"slot": (_ext_name(us[0]) if us[0] in (254, 255) else _slot_name(*us)) if us else "",
                      "nozzle": {0: "right", 1: "left"}.get(o, "")})
    return {"lanes": lanes}


def summarize(state: dict) -> dict:
    p = state.get("print") or {}
    ts = trays(state)
    return {
        "printer": state.get("_model") or "",
        "job": job(state),
        "trays": len([t for t in ts if t["ams"]]),
        "ams_units": len((p.get("ams") or {}).get("ams") or []),
        "nozzle": f"{p.get('nozzle_diameter', '')} {p.get('nozzle_type', '')}".strip(),
        "firmware": (state.get("info") or {}).get("module", [{}])[0].get("sw_ver", "") if state.get("info") else "",
    }


# ---------------------------------------------------------------- print file via FTPS (grams per filament)

import ftplib


class _ImplicitFTP(ftplib.FTP_TLS):
    """FTPS with implicit TLS (port 990), as spoken by Bambu printers."""

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self._sock = None

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value)
        self._sock = value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            conn = self.context.wrap_socket(conn, session=self.sock.session)
        return conn, size


def _ftp(cfg: dict):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    f = _ImplicitFTP(context=ctx, timeout=60)
    f.connect(cfg["ip"], 990)
    f.login(USER, cfg["code"])
    f.prot_p()
    return f


WEIGHT_WAITS = (20, 40, 60, 120, 180, 300)    # seconds between attempts to read a print file (#188)
MAP_FRESH = 300     # seconds: an ams_mapping older than this at the start of a print belongs to an earlier one


class NotYet(Exception):
    """#188: the print file is not (yet) there or the slot mapping not (yet) reported: ask again a little later."""


def same_time(a: Optional[float], b: Optional[float]) -> bool:
    """Two durations in minutes that can belong to the same print (False if one is unknown)."""
    return bool(a and b) and abs(a - b) <= max(3, 0.05 * max(a, b))


def guess_slots(fils: list, loaded: list, used: set) -> dict:
    """Slots for the filaments of a print file when the printer doesn't report the mapping (the A1 only sends it once,
    at the start of a print: lost when PixxelSpool starts later). Only if there is no doubt, otherwise {}.
    fils: [(type, RRGGBB, grams)], loaded: trays(), used: names of the slots seen feeding the nozzle in this print."""
    have = [t for t in loaded if t.get("type")]
    if len(fils) == 1 and len(used) == 1:       # one filament and one slot in use: that is the one, whatever its colour
        return {next(iter(used)): fils[0][2]}
    out = {}
    for typ, color, g in fils:
        hit = [t["name"] for t in have if t["type"].upper() == typ.upper() and t.get("color") == color]
        if len(hit) > 1:
            hit = [n for n in hit if n in used]
        if len(hit) != 1 or hit[0] in out:
            return {}
        out[hit[0]] = g
    return out if used <= set(out) else {}      # a slot the file doesn't explain: the colours were assigned differently


def plate_pngs(z, plate) -> tuple:
    """The plate picture of a print file (big, small): what the slicer shows of the plate; (None, None) if there is none."""
    import zipfile
    import zlib

    def png(n: str) -> Optional[bytes]:
        try:
            if z.getinfo(n).file_size > 3 * 1024 * 1024:
                return None
            b = z.read(n)
        except (KeyError, OSError, ValueError, RuntimeError, EOFError, zipfile.BadZipFile, zlib.error):    # ARC-9: damaged file
            return None
        return b if b.startswith(b"\x89PNG") else None
    n = int(plate or 1)
    big = png(f"Metadata/plate_{n}.png") or png("Metadata/plate_1.png")
    return big, png(f"Metadata/plate_{n}_small.png") if big else None


def download_print_file(cfg: dict, name: str = "", path: str = ""):
    """The .3mf of a print from the printer (its SD card or USB stick) as a BytesIO: the file at path, else the one
    named name in /cache or /. Raises NotYet if it is not there."""
    import io
    f = _ftp(cfg)
    try:
        if not path:
            cands = []
            for d in ("/cache", "/"):
                try:
                    for n in f.nlst(d):
                        base = n.rsplit("/", 1)[-1]
                        if base.lower().endswith(".3mf") and base.startswith(name):
                            exact = base in (f"{name}.gcode.3mf", f"{name}.3mf", name)
                            # #187: the A1 lists bare names, the H2C full paths
                            cands.append((exact, d == "/cache", n if n.startswith("/") else d.rstrip("/") + "/" + base))
                except ftplib.Error:
                    pass
            if not cands:
                raise NotYet("no print file named %s on the printer" % name)
            cands.sort(reverse=True)
            path = cands[0][2]
        buf = io.BytesIO()

        def take(chunk: bytes) -> None:      # a print file is a few MB; anything far bigger is not one (or not the printer)
            if buf.tell() + len(chunk) > 400 * 1024 * 1024:
                raise ValueError("Print file too large")
            buf.write(chunk)
        try:
            f.retrbinary("RETR " + path, take)
        except ftplib.error_perm as e:
            raise NotYet("%s: %s" % (path, e))
    finally:
        try:
            f.quit()
        except Exception:
            pass
    buf.seek(0)
    buf.path = path         # where it lies on the printer (its real file name)
    return buf


def upload_print_file(cfg: dict, local, name: str, tag: str) -> str:
    """Put a print file onto the printer's SD card (top folder) for printing it; one of that name and size already
    there is taken as it is, another of that name stays and the file gets a name of its own (with tag, a short id of
    the file). Returns its path there."""
    size = os.path.getsize(local)
    stem = name[:-len(".gcode.3mf")] if name.lower().endswith(".gcode.3mf") else name.rsplit(".", 1)[0]
    own = "%s (%s).gcode.3mf" % (stem, tag)
    f = _ftp(cfg)
    try:
        f.voidcmd("TYPE I")
        try:
            there = {n.rstrip("/").rsplit("/", 1)[-1] for n in f.nlst("/")}
        except ftplib.Error:
            there = {name, own}         # not known: no file of the user's is overwritten
        target = "/" + own              # both names taken: the copy under its own name is renewed
        for alt in (name, own):
            if alt not in there:
                target = "/" + alt
                break
            try:
                if f.size("/" + alt) == size:
                    return "/" + alt
            except ftplib.Error:
                pass
        conn = f.transfercmd("STOR " + target)
        try:
            with open(local, "rb") as src:
                while True:
                    chunk = src.read(256 * 1024)
                    if not chunk:
                        break
                    conn.sendall(chunk)
            try:
                conn.settimeout(10)
                conn.unwrap()       # some printers never answer the TLS shutdown: the file is complete anyway
            except (OSError, ValueError):
                pass
        finally:
            conn.close()
        f.voidresp()
        return target
    finally:
        try:
            f.quit()
        except Exception:
            pass


# folders on the SD card without print files (camera, logs): not searched
_NO_PRINT_DIRS = {"timelapse", "ipcam", "logger", "log", "logs", "image", "images", "recorder", "corelogger", "fwupdate",
                  "verify_job", "lost+found"}


def list_print_files(cfg: dict) -> list:
    """Paths of all print files (.3mf) on the printer's SD card or USB stick, up to three folders deep."""
    f = _ftp(cfg)
    out: list = []
    seen: set = set()

    def walk(d: str, depth: int) -> None:
        try:
            names = f.nlst(d)
        except ftplib.Error:
            return
        for n in names:
            base = n.rstrip("/").rsplit("/", 1)[-1]
            path = n if n.startswith("/") else d.rstrip("/") + "/" + base      # #187: bare names or full paths
            if base in ("", ".", "..") or path in seen or len(seen) > 5000:
                continue
            seen.add(path)
            if base.lower().endswith(".3mf"):
                out.append(path)
            elif "." not in base and depth < 3 and base.lower() not in _NO_PRINT_DIRS:
                walk(path, depth + 1)
    try:
        walk("/", 0)
    finally:
        try:
            f.quit()
        except Exception:
            pass
    return out


def _file_key(s: str) -> str:
    """A file or job name to compare: no folder, no extension, case and separators ignored."""
    s = str(s or "").rsplit("/", 1)[-1].lower()
    for ext in (".gcode.3mf", ".3mf", ".gcode"):
        if s.endswith(ext):
            s = s[:-len(ext)]
            break
    return re.sub(r"[\s_\-.]+", " ", s).strip()


def match_print_file(files: list, *names: str) -> Optional[str]:
    """The print file among files (paths) that belongs to a print with these names (its file and job name): the same
    name, else one that has more in its name, else one whose name the job name starts with (e.g. "… Plate 1")."""
    keys: dict = {}
    for p in files:
        keys.setdefault(_file_key(p), []).append(p)
    pick = lambda ps: sorted(ps, key=lambda p: ("/cache/" in p, p))[0]      # a kept file before a cached copy
    wanted = [k for k in dict.fromkeys(_file_key(n) for n in names if n) if k]
    for k in wanted:
        if k in keys:
            return pick(keys[k])
    for k in wanted:
        c = [key for key in keys if key.startswith(k + " ")] if len(k) >= 6 else []
        if c:
            return pick(keys[min(c, key=len)])
    for k in wanted:
        c = [key for key in keys if len(key) >= 6 and k.startswith(key + " ")]
        if c:
            return pick(keys[max(c, key=len)])
    return None


def plate_of(name: str) -> int:
    """The plate a job name ends with ("… Plate 2", "…_Platte 1"), 0 if none."""
    m = re.search(r"(?:plate|platte|plaque|placa|plaat)[\s_]*(\d+)\s*$", str(name or ""), re.I)
    return int(m.group(1)) if m else 0


def print_file_plates(cfg: dict, path: str) -> list:
    """The plates sliced in a print file on the printer: plate, grams, minutes and its picture (big, small)."""
    import zipfile
    import xml.etree.ElementTree as ET
    z = zipfile.ZipFile(download_print_file(cfg, path=path))
    try:
        if z.getinfo("Metadata/slice_info.config").file_size > 5 * 1024 * 1024:
            return []
        root = ET.fromstring(z.read("Metadata/slice_info.config"))
    except (KeyError, ET.ParseError):
        return []
    out = []
    for p in root.findall("plate"):
        meta = {m.get("key"): m.get("value") for m in p.findall("metadata")}
        if not str(meta.get("index") or "").isdigit():
            continue
        grams = _f(meta.get("weight")) or sum(_f(x.get("used_g")) or 0.0 for x in p.findall("filament"))
        sec = _f(meta.get("prediction"))
        out.append({"plate": int(meta["index"]), "grams": grams or 0.0, "minutes": sec / 60 if sec else None,
                    "png": plate_pngs(z, int(meta["index"]))})
    return out


# words that say nothing about what was printed
_NO_WORDS = {"stl", "gcode", "3mf", "plate", "platte", "plaque", "placa", "plaat", "test", "final", "druck", "print", "copy",
             "kopie", "and", "und", "the", "for", "mit", "with", "h2c", "h2d", "h2s", "x1c", "p1s", "p1p", "a1", "pla", "petg",
             "basic", "matte", "silk", "obj", "model", "version", "new", "neu"}


def _words(s: str) -> set:
    s = _file_key(s).translate(str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"}))
    return {w for w in re.split(r"[^a-z0-9]+", s) if len(w) >= 3 and w not in _NO_WORDS and not w.isdigit()}


def match_by_content(plates: dict, name: str, grams: float, minutes: Optional[float] = None) -> Optional[tuple]:
    """(path, plate) of the print file whose plate used as much filament as the print (and took as long, if known)
    and shares a word with the print's name. None when nothing fits or two files fit equally well."""
    if not grams or grams < 1:
        return None
    tol, want = max(0.6, 0.04 * grams), _words(name)
    cands = []
    for path, ps in plates.items():
        for pl in ps:
            if not pl["png"][0] or abs(pl["grams"] - grams) > tol:
                continue
            if minutes and pl["minutes"] and abs(pl["minutes"] - minutes) > max(3.0, 0.05 * minutes):
                continue
            cands.append((len(want & _words(path)), -abs(pl["grams"] - grams), path, pl["plate"]))
    cands.sort(reverse=True)
    if not cands or cands[0][0] < 1:
        return None
    if len(cands) > 1 and cands[1][:2] == cands[0][:2] and cands[1][2] != cands[0][2]:
        return None             # two files fit equally well: rather no picture than a wrong one
    return cands[0][2], cands[0][3]


def sliced_plate(z) -> int:
    """The plate of a print file that was sliced on its own (the only one in slice_info), else 1."""
    import xml.etree.ElementTree as ET
    try:
        if z.getinfo("Metadata/slice_info.config").file_size <= 5 * 1024 * 1024:
            ps = ET.fromstring(z.read("Metadata/slice_info.config")).findall("plate")
            idx = [m.get("value") for p in ps for m in p.findall("metadata") if m.get("key") == "index"]
            if len(ps) == 1 and idx and str(idx[0]).isdigit():
                return int(idx[0])
    except (KeyError, ET.ParseError):
        pass
    return 1


def job_weights(cfg: dict, name: str, plate: int, mapping: list, early: bool = False, loaded: Optional[list] = None,
                used: Optional[set] = None, info: Optional[dict] = None) -> dict:
    """Grams per AMS slot for the running print, read from the .3mf on the printer (its SD card or USB stick).
    Raises NotYet while the file or the slot mapping is missing (a cloud print is still downloading at the start).
    loaded, used: stand in for a mapping the printer doesn't report, see guess_slots().
    info: takes "minutes", the duration of the print according to the file."""
    import zipfile
    import xml.etree.ElementTree as ET
    if not name:
        return {}
    buf = download_print_file(cfg, name)
    z = zipfile.ZipFile(buf)
    if z.getinfo("Metadata/slice_info.config").file_size > 5 * 1024 * 1024:     # a few KB normally: no zip bomb
        raise ValueError("Print file not readable")
    if info is not None:
        info["png"] = plate_pngs(z, plate)
        info["data"] = buf          # for the print archive
    root = ET.fromstring(z.read("Metadata/slice_info.config"))
    plates = root.findall("plate")
    pl = next((p for p in plates if any(m.get("key") == "index" and m.get("value") == str(plate) for m in p.findall("metadata"))),
              plates[0] if plates else None)
    if pl is None:
        return {}
    if info is not None:
        sec = next((_f(m.get("value")) for m in pl.findall("metadata") if m.get("key") == "prediction"), None)
        info["minutes"] = sec / 60 if sec else None
    fils = pl.findall("filament")
    if fils and not mapping and early:      # while preparing; a printer without AMS may never report one
        raise NotYet("printer has not reported the slot mapping yet")
    if not mapping:
        need = [((fe.get("type") or "").strip(), (fe.get("color") or "").lstrip("#")[:6].upper(), round(_f(fe.get("used_g")), 2))
                for fe in fils]
        need = [x for x in need if x[2] > 0]
        out = guess_slots(need, loaded or [], used or set()) if need else {}
        if need and not out:
            raise NotYet("printer does not report the slot mapping and the loaded filaments do not tell")
        return out
    out = {}
    for i, fe in enumerate(fils):
        fid = int(fe.get("id") or 0)
        if len(mapping) == len(fils):
            m = mapping[i]
        elif 0 < fid <= len(mapping):
            m = mapping[fid - 1]
        else:
            continue
        try:
            m = int(m)
            g = float(fe.get("used_g") or 0)
        except (TypeError, ValueError):
            continue
        if m < 0 or m == 65535 or g <= 0:
            continue
        slot = _map_name(m)
        out[slot] = round(out.get(slot, 0) + g, 2)
    return out


# ---------------------------------------------------------------- persistent connection

MOVE_WAIT = 1.0   # seconds to wait for a refusal of a move or of homing (they are not answered otherwise)


class BambuThread(threading.Thread):
    """Keeps the connection, merges the state and reports changes (on_change)."""

    def __init__(self, pid: str, on_change: Callable[[str, dict], None]):
        super().__init__(daemon=True, name=f"bambu-{pid}")
        self.pid = pid
        self._notify = on_change
        self._stop = False
        self.state = {"status": "off", "detail": "not set up (optional)"}
        self.raw: dict = {}
        self._reload = threading.Event()
        self._lock = threading.Lock()
        self._sig = None
        self._fetching = False
        self._wtry = (None, 0, 0.0)  # print file: (task, failed attempts, next attempt not before)
        self._was_active = False     # the last report showed a print running
        self._used: set = set()      # slots seen feeding the nozzle in the running (or last) print
        self.total_min: Optional[float] = None      # duration of the whole print, as the printer announced it
        self._jstate = ""            # job state of the last report
        self._sure = True            # the print file was read while it certainly was the one being printed
        self._again = False          # read it once more
        self._map_at = 0.0           # when the printer last sent ams_mapping
        self.archived: Optional[dict] = None     # the running print's file in the print archive (task, name, sha, plate)
        self._mqtt = None        # active client while connected
        self._serial = ""
        self._bits = None        # AMS presence/reading bits of the last report
        self._soon: list = []    # times at which to ask for the full state again (after a spool change)
        self._replies: dict = {}  # COD-5: the printer's answers to commands of ours: sequence_id -> (result, reason)
        # the job state came in since this connection began: until then the state kept from before the (re)connect
        # may be old (a print may have started meanwhile), so nothing is started on it
        self.fresh = False

    def command(self, payload: dict) -> None:
        """Send a command to the printer (only while connected)."""
        c = self._mqtt
        if c is None or self.state.get("status") != "connected":
            raise ValueError("Printer is not connected")
        info = c.publish(f"device/{self._serial}/request", json.dumps(payload))
        info.wait_for_publish(5)

    def reread_slot(self, gid: int) -> dict:
        """Read the tag of an AMS slot again, as "re-read" in Bambu Studio. Printers with the newer protocol (their report
        has cfg/fun/aux/stat, or bit 9 of flag3; H2 series, newer A1/P1/X1 firmware) take "ams_get_rfid" with unit and
        slot, older ones the G-code M620 R<global slot>. Waits a few seconds for the answer: {"ok", "reason"}; without
        an answer ok (the printer does not always answer). A printer with Bambu's authorization control (not in LAN-only mode
        with developer mode) answers "failed" / "mqtt message verify failed": noted in state["locked"], the button then hides."""
        uid, tid = (gid, 0) if gid >= HT_BASE else (gid // 4, gid % 4)
        with self._lock:
            np = self._np(self.raw.get("print") or {})
        return self.request({"print": {"command": "ams_get_rfid", "ams_id": uid, "slot_id": tid}} if np else
                            {"print": {"command": "gcode_line", "param": f"M620 R{gid}\n"}})

    def _np(self, p: dict) -> bool:
        """Newer protocol: the report has cfg/fun/aux/stat, or bit 9 of flag3 (H2 series, newer A1/P1/X1 firmware)."""
        return all(k in p for k in ("cfg", "fun", "aux", "stat")) or bool(int(_f(p.get("flag3"), 0) or 0) >> 9 & 1)

    def control(self, action: str, a: dict) -> dict:
        """Advanced control, with the commands Bambu Studio's device tab sends (JSON on newer firmware, G-code
        before). action: pause/resume/stop, speed {level 1-4}, temp {part nozzle/bed/chamber, nozzle, value},
        fan {fan 1-3, value 0-100}, airduct {mode}, extrude {nozzle, value -10/10}, load/unload {gid},
        dry {ams, filament, temp, hours, soft}, dry_stop {ams}, slot_info {gid, + filament_setting()}."""
        with self._lock:
            p = dict(self.raw.get("print") or {})
        dev = p.get("device") or {}
        np = self._np(p)
        cmd = lambda **kw: self.request({"print": kw})
        gcode = lambda g: self.request({"print": {"command": "gcode_line", "param": g}})
        def num(k):     # DRU-7: a number, else "Invalid request" (not Python's own error text)
            try:
                v = float(a.get(k))
                if v != v or v in (float("inf"), float("-inf")):
                    raise ValueError
                return int(v)
            except (TypeError, ValueError, OverflowError):
                raise ValueError("Invalid request")
        ext_ids = {int(_f(x.get("id"), -1)) for x in ((dev.get("extruder") or {}).get("info")) or []}
        if action in ("pause", "resume", "stop"):
            return cmd(command=action, param="")
        if action == "speed":
            if num("level") not in (1, 2, 3, 4):
                raise ValueError("Invalid request")
            return cmd(command="print_speed", param=str(num("level")))
        if action == "temp":
            v, part = num("value"), a.get("part")
            if not 0 <= v <= {"nozzle": 350, "bed": 120, "chamber": 65}.get(part, -1):
                raise ValueError("Temperature out of range")
            if part == "bed":
                return cmd(command="set_bed_temp", temp=v) if _fun_bit(p, 39) else gcode(f"M140 S{v}\n")
            if part == "chamber":
                return cmd(command="set_ctt", ctt_val=v)
            if len(((dev.get("extruder") or {}).get("info")) or []) > 1:
                if num("nozzle") not in ext_ids:        # COD-4: only extruders the printer reports
                    raise ValueError("Invalid request")
                return cmd(command="set_nozzle_temp", extruder_index=num("nozzle"), target_temp=v)
            return gcode(f"M104 S{v}\n")
        if action == "fan":
            f, v = num("fan"), num("value")
            if f not in (1, 2, 3) or not 0 <= v <= 100:
                raise ValueError("Invalid request")
            v = v // 10 * 10
            if np and (dev.get("airduct") or {}).get("parts"):
                return cmd(command="set_fan", fan_index=f, speed=v)
            return gcode(f"M106 P{f} S{int(v * 2.55)} \n")
        if action == "airduct":
            duct = dev.get("airduct")
            modes = (duct.get("modeList") or []) if isinstance(duct, dict) else []
            if num("mode") not in {m.get("modeId") for m in modes if isinstance(m, dict)}:
                raise ValueError("Invalid request")     # COD-4: only the modes the printer offers
            return cmd(command="set_airduct", modeId=num("mode"), submode=-1)
        if action == "extrude":
            v, n = num("value"), (num("nozzle") if a.get("nozzle") is not None else 0)
            ext = ((dev.get("extruder") or {}).get("info")) or []
            if ext and n not in ext_ids or not ext and n != 0:
                raise ValueError("Invalid request")
            e = next((x for x in ext if int(x.get("id", 0)) == n), None)
            cur = _temp(e.get("temp"))[0] if e else _f(p.get("nozzle_temper"), 0)
            if v not in (-10, 10):
                raise ValueError("Invalid request")
            if (cur or 0) < 170:
                raise ValueError("Heat the nozzle to at least 170° first")
            return cmd(command="set_extrusion_length", extruder_index=n, length=v) if np else self.move_axis("E", v)
        if action in ("load", "unload", "slot_info"):
            gid = num("gid")
            # DRU-7: AMS slots 0-15, AMS HT 128-135, the external holders (254/255) only for the slot's filament
            if not (0 <= gid < 16 or HT_BASE <= gid <= HT_BASE + 7 or gid in (254, 255) and action == "slot_info"):
                raise ValueError("Only AMS slots")
            uid, tid = (gid, 0) if gid >= HT_BASE or gid >= 254 else (gid // 4, gid % 4)
            tray = next((t for u in _units(p.get("ams") or {}) if int(_f(u.get("id"), -1)) == uid
                         for t in u.get("tray") or [] if int(_f(t.get("id"), -1)) == tid), {})
            mid = lambda t: (int(_f(t.get("nozzle_temp_min"), 0) or 0) + int(_f(t.get("nozzle_temp_max"), 0) or 0)) // 2 or -1
            if action == "slot_info":
                keys = ("tray_type", "tray_info_idx", "tray_color", "nozzle_temp_min", "nozzle_temp_max")
                return cmd(command="ams_filament_setting", ams_id=uid, slot_id=tid, tray_id=254 if gid >= 254 else tid,
                           setting_id="", **{k: a[k] for k in keys})
            if gid >= 254:
                raise ValueError("Only AMS slots")
            if action == "load":
                # with a Filament Track Switch the printer needs the nozzle to feed (extruder 0 right, 1 left), as
                # Bambu Studio asks for it; the temperature of what sits in the nozzle now (-1 unknown), as there
                ext = a.get("extruder")
                if ext is not None and (num("extruder") not in ext_ids):   # COD-4: an extruder the printer reports
                    raise ValueError("Invalid request")
                now = next((x for x in ((dev.get("extruder") or {}).get("info") or []) if ext is not None and int(x.get("id", -1)) == int(ext)), None)
                s = int(_f((now or {}).get("snow"), 0xFFFF) or 0)
                cur = next((t for u in _units(p.get("ams") or {}) if int(_f(u.get("id"), -1)) == s >> 8
                            for t in u.get("tray") or [] if int(_f(t.get("id"), -1)) == s & 0xFF), {}) if s != 0xFFFF else {}
                return cmd(command="ams_change_filament", ams_id=uid, target=gid, slot_id=tid, curr_temp=mid(cur), tar_temp=mid(tray),
                           **({"extruder_id": int(ext)} if ext is not None else {}))
            return cmd(command="ams_change_filament", ams_id=uid, target=255, slot_id=255, curr_temp=mid(tray), tar_temp=mid(tray))
        if action in ("dry", "dry_stop"):
            uid = num("ams")
            unit = next((u for u in _units(p.get("ams") or {}) if int(_f(u.get("id"), -1)) == uid), None)
            if not unit or not _can_dry(p, unit):
                raise ValueError("This AMS cannot dry")
            if action == "dry_stop":
                return cmd(command="ams_filament_drying", ams_id=uid, mode=0, filament="", temp=0, duration=0, humidity=0,
                           rotate_tray=False, cooling_temp=0, close_power_conflict=False)
            t, h = num("temp"), num("hours")
            if not 35 <= t <= DRY_MAX[uid >= HT_BASE]:
                raise ValueError("Temperature out of range")
            if not 1 <= h <= 24:        # DRU-6: its own message
                raise ValueError("Please enter 1 to 24 hours")
            fil = str(a.get("filament") or "PLA")
            if fil not in DRY_PRESETS:  # COD-4: only the materials of the presets; the softening point from there, too
                raise ValueError("Invalid request")
            return cmd(command="ams_filament_drying", ams_id=uid, mode=1, filament=fil, temp=t,
                       duration=h, humidity=0, rotate_tray=False, cooling_temp=dry_preset(fil, uid >= HT_BASE)["soft"],
                       close_power_conflict=False)
        raise ValueError("Invalid request")

    # moves are not answered: a refusal comes within a fraction of a second, so the button is free again after this
    def move_axis(self, axis: str, step: float, speed: int = 900) -> dict:
        """Move an axis as the device tab of Bambu Studio does (DevAxis::Ctrl_Axis). The bed: Z, -10/-1 up, 1/10 down.
        Printers with "fun" bit 38 take the JSON command "xyz_ctrl" (direction, mode 1 = 10 mm, 0 = 1 mm), the others
        relative G-code with the soft limits on. Y and Z are turned round on printers that are not CoreXY (A1)."""
        if axis not in ("X", "Y", "Z", "E"):
            raise ValueError("Unknown axis")
        with self._lock:
            p = dict(self.raw.get("print") or {})
        flip = model_name(self._serial) in BED_SLINGER and axis in ("Y", "Z")
        if _fun_bit(p, 38):
            d = (1 if step > 0 else -1) * (-1 if flip else 1)
            return self.request({"print": {"command": "xyz_ctrl", "axis": axis, "dir": d, "mode": 1 if abs(step) >= 10 else 0}}, MOVE_WAIT)
        v = -step if flip else step
        return self.request({"print": {"command": "gcode_line", "param":
                             f"M211 S \nM211 X1 Y1 Z1\nM1002 push_ref_mode\nG91 \nG1 {axis}{v:.1f} F{speed}\nM1002 pop_ref_mode\nM211 R\n"}}, MOVE_WAIT)

    def go_home(self) -> dict:
        """Home all axes (Bambu Studio: "back_to_center" with "fun" bit 32, else G28)."""
        with self._lock:
            p = dict(self.raw.get("print") or {})
        return self.request({"print": {"command": "back_to_center"}} if _fun_bit(p, 32) else
                            {"print": {"command": "gcode_line", "param": "G28 \n"}}, MOVE_WAIT)

    def request(self, payload: dict, wait: float = 4) -> dict:
        """Send a control command and wait for the printer's answer to it (matched by sequence_id): {"ok", "reason",
        "locked"}. No answer within `wait` seconds counts as ok (not every command is answered). The ground for all
        advanced control (option "lan_control"): Bambu's authorization control refuses it unless the printer runs in
        LAN-only mode with developer mode ("failed" / "mqtt message verify failed"); that is kept in state["locked"]."""
        seq = str(next(_SEQ) % 1000000000)        # COD-5: unique per command, also for two in the same millisecond
        body = next(iter(payload.values()))
        body["sequence_id"] = seq
        self.command(payload)
        end = time.time() + wait
        while time.time() < end:
            r = self._replies.pop(seq, None)       # each command reads only its own answer
            if r:
                r = (seq,) + r
                if not r[1].startswith("FAIL"):
                    self.state.pop("locked", None)
                    return {"ok": True, "reason": ""}
                locked = "verify" in r[2].lower()
                if locked:
                    self.state["locked"] = True
                return {"ok": False, "reason": r[2], "locked": locked}
            time.sleep(0.2)
        return {"ok": True, "reason": ""}

    def set_light(self, on: bool) -> None:
        """Switch the chamber light on or off (all reported lights, e.g. chamber_light and chamber_light2)."""
        mode = "on" if on else "off"
        with self._lock:
            reps = self.raw.get("print", {}).get("lights_report") or []
            nodes = [l.get("node") for l in reps if str(l.get("node", "")).startswith("chamber_light")] or ["chamber_light"]
        for node in nodes:
            self.command({"system": {"sequence_id": "0", "command": "ledctrl", "led_node": node, "led_mode": mode,
                                     "led_on_time": 500, "led_off_time": 500, "loop_times": 0, "interval_time": 0}})
        with self._lock:   # show it right away; the printer's next report confirms it
            for l in reps:
                if l.get("node") in nodes:
                    l["mode"] = mode
        self._changed()

    def on_change(self, res: dict) -> None:
        self._notify(self.pid, res)

    def reload(self) -> None:
        self._reload.set()

    def stop(self) -> None:
        """End the thread (printer removed)."""
        self._stop = True
        self._reload.set()

    def _status(self, status: str, detail: str = "") -> None:
        if (status, detail) != (self.state.get("status"), self.state.get("detail")):
            self.state.update(status=status, detail=detail)
            self.on_change({"status": status})

    def run(self) -> None:
        while not self._stop:
            self._reload.clear()
            cfg = get(self.pid)
            if cfg is None:
                self._status("off", "not set up (optional)")
                self._reload.wait(30)
                continue
            if not cfg.get("on", True):
                self.raw = {}
                self.state = {"status": "off", "detail": "switched off"}
                self.on_change({"status": "off"})
                self._reload.wait(3600)
                continue
            try:
                self._session(cfg)
            except Exception as e:
                log.warning("Bambu: %s", e)
                self._status("error", str(e)[:200])
            if self._reload.wait(15):
                continue

    def _session(self, cfg: dict) -> None:
        serial = cfg["serial"]
        self.fresh = False
        connected = threading.Event()
        lost = threading.Event()
        fail: dict = {}

        def on_connect(c, _u, _f, rc, _p=None):
            if getattr(rc, "is_failure", False) or getattr(rc, "value", rc) != 0:
                fail["msg"] = _rc_text(rc)
                lost.set()
                return
            log.debug("MQTT connected, subscribing")
            c.subscribe(f"device/{serial}/report")
            c.publish(f"device/{serial}/request", json.dumps(PUSHALL))
            connected.set()

        def on_disconnect(*_a):
            lost.set()

        def on_message(_c, _u, msg):
            try:
                data = json.loads(msg.payload)
            except ValueError:
                return
            with self._lock:
                merge(self.raw, data)
            pr = data.get("print") if isinstance(data, dict) else None
            if isinstance(pr, dict) and pr.get("result") and pr.get("command") not in (None, "push_status"):
                self._replies[str(pr.get("sequence_id", ""))] = (str(pr.get("result")).upper(), str(pr.get("reason") or json.dumps(
                {k: v for k, v in pr.items() if k not in ("command", "sequence_id", "result")})[:300]))
                while len(self._replies) > 50:      # answers nobody waits for (other apps' commands, late ones)
                    self._replies.pop(next(iter(self._replies)), None)
            if isinstance(data, dict) and isinstance(data.get("print"), dict) and data["print"].get("ams_mapping"):
                self._map_at = time.time()
            if pr_has_state(data):
                self.fresh = True
            self._changed()

        c = _client(serial, cfg["code"], on_message, on_connect, on_disconnect)
        try:
            c.connect(cfg["ip"], PORT, keepalive=30)
        except OSError as e:
            raise ValueError(f"Printer at {cfg['ip']} not reachable ({e.strerror or e})")
        c.loop_start()
        try:
            if not connected.wait(15):
                raise ValueError(fail.get("msg") or "No response from the printer")
            self._mqtt, self._serial = c, serial
            self._status("connected", f"{cfg['ip']}")
            last_push = time.time()
            while not lost.is_set() and not self._reload.is_set() and not self._stop:
                time.sleep(1)
                due = [x for x in self._soon if x <= time.time()]
                if due or time.time() - last_push > PUSHALL_EVERY:
                    self._soon = [x for x in self._soon if x > time.time()]
                    c.publish(f"device/{serial}/request", json.dumps(PUSHALL))
                    last_push = time.time()
            if fail:
                raise ValueError(fail["msg"])
            if lost.is_set():
                raise ValueError("Connection to the printer lost (switched off?)")
        finally:
            self._mqtt = None
            self.fresh = False
            c.loop_stop()
            try:
                c.disconnect()
            except Exception:
                pass

    def _changed(self) -> None:
        with self._lock:
            pr = self.raw.get("print") or {}
            if not self._was_active and pr.get("ams_mapping") and time.time() - self._map_at > MAP_FRESH \
                    and (pr.get("gcode_state") or "").lower() in ("prepare", "running", "pause"):
                # sent once at the start of a print, so this one belongs to an earlier print (the new one was started
                # on the printer itself): better none than the wrong slots
                pr.pop("ams_mapping")
            ts, jb, ht = trays(self.raw), job(self.raw), ha_trays(self.raw, model_name(self._serial))
            a = (self.raw.get("print") or {}).get("ams") or {}
            bits = [a.get(k) for k in ("tray_exist_bits", "tray_read_done_bits", "tray_reading_bits", "tray_is_bbl_bits")]
            # an AMS's own power supply plugged in or out later: the slots must be sent again, nothing else changes there
            pwr = [_own_power(u) for u in _units(a)]
            # drying: on/off and the time left in steps of 5 minutes (not every minute: each change redraws the slots)
            pwr += [(d["min"] + 4) // 5 if (d := _drying(u)) else 0 for u in _units(a)]
            pwr += sorted(_loaded(pr))       # the slot whose filament sits in a nozzle (load/unload)
        if bits != self._bits:
            log.debug("AMS bits (exist, read done, reading, bambu): %s", bits)
        if bits != self._bits and self._bits is not None and self._mqtt is not None:
            # a spool was inserted, removed or its tag read: fetch the full slot data right away instead of
            # waiting for the next periodic refresh (reading the tag takes a few seconds, so ask a few times)
            now = time.time()
            self._soon = [now + 1.5, now + 6, now + 15]
        self._bits = bits
        sig = json.dumps([[(t["name"], t["tray_uuid"], t["remain"], t["active"], t["humidity"], t["type"], t["color"])
                           for t in ts], bits, pwr, jb["state"], int(jb["progress"] or 0), jb["errors"]])
        active = jb["state"] in ("prepare", "running", "pause")
        if active and not self._was_active:
            # a new print: read its file again even if it has the same id as the last one (#189: a local print of the
            # same file again, perhaps with other slots)
            self.state.pop("weights_task", None)
            self._wtry = (None, 0, 0.0)
            self._used = set()
            self.total_min, self._sure, self._again = None, False, False
            self.archived = None        # COD-3: the file of the last print is not this one's (same name, not archived)
        self._was_active = active
        if jb["state"] == "running" and self._jstate in ("prepare", "slicing") and not self._sure:
            # a file of the same name from an earlier print may have been on the printer until the new one had arrived
            self._again, self._wtry = True, (None, 0, 0.0)
        self._jstate = jb["state"]
        left, done = jb["remaining_min"] or 0, jb["progress"] or 0
        if jb["state"] == "running" and left > 0:       # while preparing it may still be the value of the last print
            if done <= 2:
                self.total_min = left
            elif self.total_min is None and done < 90:
                self.total_min = left / (1 - done / 100)
        if jb["state"] == "running" and (jb["progress"] or 0) >= 1:     # before that the last print's slot may still show
            self._used |= {t["name"] for t in ts if t["active"]}
        retry = self._wtry[0] == jb["task"] and 0 < self._wtry[1] <= len(WEIGHT_WAITS)
        if active and jb["task"] and jb["name"] and not self._fetching \
                and (self.state.get("weights_task") != jb["task"] or retry or self._again) \
                and not (self._wtry[0] == jb["task"] and time.time() < self._wtry[2]):
            self._fetching, self._again = True, False
            threading.Thread(target=self._fetch_weights, args=(dict(jb),), daemon=True).start()
        if sig != self._sig:
            log.debug("Printer %s: job %s %s %%, trays %s", self.pid, jb["state"], int(jb["progress"] or 0),
                      "; ".join(f'{t["name"]} {t["type"] or "-"} {t["color"] or ""} {t["remain"]} % uuid {(t["tray_uuid"] or "")[:8]}' for t in ts))
            self._sig = sig
            # a full report has arrived: printers without an AMS report an empty unit list, the external
            # holder is then all there is (main._direct)
            self.state.update(trays=ht, job=jb, ams_known=isinstance(a.get("ams"), list))
            self.on_change({"trays": True})

    def _fetch_weights(self, jb: dict) -> None:
        try:
            cfg, info, early = get(self.pid), {}, jb["state"] == "prepare"
            w = job_weights(cfg, jb["name"], jb["plate"], jb["mapping"], early=early,
                            loaded=self._trays(), used=set(self._used), info=info) if cfg else {}
            fits = same_time(jb["remaining_min"], info.get("minutes"))
            if early and jb["remaining_min"] and info.get("minutes") and not fits:
                raise NotYet("the file of this name is another print (%d min, the printer says %d)"
                             % (info["minutes"], jb["remaining_min"]))
            self._sure = fits or not early
            if info.get("png") and (fits or not early):
                from . import stats
                stats.save_thumb(jb["task"] or jb["name"], jb["name"], *info["png"])
            if fits or not early:
                self._archive(jb, cfg, info)
            self.state.update(weights=w, weights_task=jb["task"], weights_name=jb["name"], weights_from=None)
            self._wtry = (jb["task"], 0, 0.0)      # read: no more attempts for this job
            log.info("Print file %s: %s", jb["name"], w)
            self.on_change({"weights": True})
        except Exception as e:
            # #188: at the start of a cloud print the file is still downloading (NotYet), and while printing the FTP
            # sometimes times out: one budget of attempts over a few minutes for both
            n = (self._wtry[1] if self._wtry[0] == jb["task"] else 0) + 1
            if self.state.get("weights_task") != jb["task"] or not self.state.get("weights"):
                self._earlier(jb)    # meanwhile the amounts of an earlier print of the same file (even for a short print)
            if n <= len(WEIGHT_WAITS):
                self._wtry = (jb["task"], n, time.time() + WEIGHT_WAITS[n - 1])
                log.info("Print file %s (attempt %d): %s, trying again", jb["name"], n, e)
            else:
                self._wtry = (jb["task"], n, 0.0)
                log.warning("Print file %s: %s", jb["name"], e)
        finally:
            self._fetching = False

    def _trays(self) -> list:
        with self._lock:
            return trays(self.raw)

    def _archive(self, jb: dict, cfg: dict, info: dict) -> None:
        """The print file into the print archive; self.archived then names it for the print's record."""
        from . import archive
        data, m = info.pop("data", None), model_name(cfg.get("serial") or "")
        try:
            sha = archive.keep(data, getattr(data, "path", "") or jb["name"], "Bambu Lab " + m if m else "")
        except Exception as e:
            log.info("Print archive: %s", e)
            return
        if sha:
            self.archived = {"task": jb["task"], "name": jb["name"], "sha": sha, "plate": jb["plate"]}

    def start_print(self, remote: str, name: str, plate: int, ams_mapping: list, ams_mapping2: list,
                    bed_leveling: bool = True, timelapse: bool = False) -> dict:
        """Print a file on the printer's SD card (remote: its path there), as Bambu Studio does in the LAN: plate,
        the slot of each filament (see archive.mapping), bed leveling and timelapse. {"ok", "reason", "locked"}.
        The A1 and P1 series take the file as file:///sdcard/…, the others (X1, H2 …) as ftp:///… (0500_4002
        "unsupported file path or name" otherwise); the H2 series takes the calibration switches as 0/1. An error the
        printer still shows (e.g. of a print that did not start) is cleared first, else it answers "ERROR STATE"."""
        model = model_name(self._serial or "")
        h2 = model.startswith("H2")
        with self._lock:
            err = int(_f((self.raw.get("print") or {}).get("print_error"), 0) or 0)
        if err:
            self.command({"print": {"sequence_id": "0", "command": "clean_print_error", "subtask_id": "", "print_error": err}})
            self.command({"system": {"sequence_id": "0", "command": "uiop", "name": "print_error", "action": "close",
                                     "source": 1, "type": "dialog", "err": "%08X" % err}})
            time.sleep(1.5)
        flag = (lambda v: int(bool(v))) if h2 else bool
        payload = {"print": {
            "command": "project_file", "param": f"Metadata/plate_{int(plate)}.gcode",
            "url": ("file:///sdcard" if model.startswith(("A1", "P1")) else "ftp://") + remote, "file": remote,
            "subtask_name": name, "project_id": "0", "profile_id": "0", "task_id": "0", "subtask_id": "0", "md5": "",
            "bed_type": "auto", "bed_leveling": flag(bed_leveling), "timelapse": bool(timelapse), "flow_cali": flag(True),
            "vibration_cali": flag(True), "layer_inspect": flag(True),
            "use_ams": any(m >= 0 and m not in (254, 255) for m in ams_mapping),
            "ams_mapping": ams_mapping, "ams_mapping2": ams_mapping2}}
        log.info("Printer %s: print %s, plate %d, slots %s%s", self.pid, payload["print"]["url"], plate, ams_mapping,
                 ", error %08X cleared first" % err if err else "")
        return self.request(payload, 8)

    def read_late(self, task: str) -> bool:
        """The print is over and its file was never read: the file is still on the printer, which is no longer busy.
        True = state now holds the amounts of this job."""
        jb = job(self.snapshot())
        cfg = get(self.pid)
        if not cfg or not jb["name"] or (jb["task"] or jb["name"]) != task or jb["state"] not in ("finish", "failed", "idle"):
            return False
        info: dict = {}
        try:
            w = job_weights(cfg, jb["name"], jb["plate"], jb["mapping"], loaded=self._trays(), used=set(self._used), info=info)
        except Exception as e:
            log.info("Print file %s (after the print): %s", jb["name"], e)
            return False
        if info.get("png"):
            from . import stats
            stats.save_thumb(jb["task"] or jb["name"], jb["name"], *info["png"])
        self._archive(jb, cfg, info)
        if not w or job(self.snapshot())["task"] != jb["task"]:
            return False
        log.info("Print file %s (after the print): %s", jb["name"], w)
        self.state.update(weights=w, weights_task=jb["task"], weights_name=jb["name"], weights_from=None)
        self.on_change({"weights": True})
        return True

    def _earlier(self, jb: dict) -> None:
        """#189: the print file can't be read (yet); the same file printed on this printer before (finished, with
        amounts per slot) gives the amounts. Amounts entered by hand name the spool, not the slot: its AMS slot on
        this printer stands in. A print whose slots or duration don't match what the printer reports now is not the
        same print (a changed model often keeps its file name)."""
        w, when = {}, None
        try:
            with db.session() as conn:
                # #192: matched by the file name (the shown name may be the user's own); older prints only have the name
                rows = conn.execute("SELECT ts, detail, minutes FROM prints WHERE (file = ? OR (file IS NULL AND name = ?)) "
                                    "AND state = 'finish' AND grams > 0 AND (printer = ? OR printer IS NULL) ORDER BY ts DESC LIMIT 10",
                                    (jb["name"], jb["name"], name_of(self.pid) or None)).fetchall()
                for r in rows:
                    if not same_time(self.total_min, r["minutes"]):
                        continue
                    cand, ok = {}, True
                    for d in json.loads(r["detail"] or "[]"):
                        g, slot = float(d.get("grams") or 0), d.get("slot")
                        if g <= 0:
                            continue
                        if not slot and d.get("spool_id"):
                            sp = conn.execute("SELECT ams_slot FROM spools WHERE id = ? AND (printer_id = ? OR printer_id IS NULL)",
                                              (d["spool_id"], self.pid)).fetchone()
                            slot = sp["ams_slot"] if sp else None
                        if not slot:
                            ok = False
                            break
                        cand[slot] = round(cand.get(slot, 0) + g, 2)
                    if ok and cand and (not jb.get("slots") or set(cand) == set(jb["slots"])):
                        w, when = cand, r["ts"]
                        break
        except Exception as e:
            log.info("Earlier print of %s: %s", jb["name"], e)
        if w:
            log.info("Print file %s: amounts from the print of %s: %s", jb["name"], when, w)
        self.state.update(weights=w, weights_task=jb["task"], weights_name=jb["name"], weights_from=when)
        if w:
            self.on_change({"weights": True})

    def snapshot(self) -> dict:
        with self._lock:
            return copy.deepcopy(self.raw)


class MockPrinter(BambuThread):
    """Simulated printer for the test instance (FILAMENT_MOCK=1): replays a saved state from
    data/mock-printer-<id>.json or data/mock-printer.json and slowly advances the print progress."""

    def run(self) -> None:
        while not self._stop:
            self._reload.clear()
            cfg = get(self.pid) or next((p for p in printers() if p["id"] == self.pid), None)
            if cfg is None or not cfg.get("on", True):
                self.raw = {}
                self.state = {"status": "off", "detail": "switched off" if cfg else "not set up (optional)"}
                self.on_change({"status": "off"})
                self._reload.wait(3600)
                continue
            for f in (db.DATA_DIR / f"mock-printer-{self.pid}.json", db.DATA_DIR / "mock-printer.json"):
                if f.exists():
                    with self._lock:
                        self.raw = json.loads(f.read_text(encoding="utf-8"))
                    break
            self._serial = cfg.get("serial") or ""
            self.fresh = bool((self.raw.get("print") or {}).get("gcode_state"))
            self._status("connected", cfg.get("ip") or "")
            self._changed()
            while not self._reload.wait(10) and not self._stop:
                with self._lock:
                    pr = self.raw.setdefault("print", {})
                    if pr.get("gcode_state") == "RUNNING":
                        pr["mc_percent"] = min(100, int(pr.get("mc_percent") or 0) + 1)
                self._changed()

    def command(self, payload: dict) -> None:
        pass

    def _fetch_weights(self, jb: dict) -> None:
        self.state.update(weights=self.raw.get("_mock_weights") or {}, weights_task=jb["task"], weights_name=jb["name"])
        self._fetching = False
        self.on_change({"weights": True})
