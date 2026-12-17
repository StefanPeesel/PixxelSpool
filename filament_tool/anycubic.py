"""Anycubic printers with an ACE box (Kobra 3 + ACE Pro and similar), read through Home Assistant.

PixxelSpool's printer view is built on the Bambu Lab report (bambu.py: trays(), ha_trays(), job()). Instead of a second
data model this module reads the entities of the Home Assistant integration "hass-anycubic"
(github.com/Nino6689/hass-anycubic) and translates them into the same report shape, so display, job state and the
rest stay as they are. An AnycubicThread is a BambuThread whose "connection" is a poll of Home Assistant.

What the ACE reports per slot (entity "…_ace_spulen", attribute spool_info): material, colour, article number, loaded.
It does NOT report a real amount left (the integration shows a fixed estimate), so remain stays unknown, and a spool
has no tag we could recognise it by, so tray_uuid stays empty: the slots are shown, the stock is not synced yet.

Config: a printer entry of data/bambu.json with "type": "anycubic" and "ha_entity" (the ACE entity id).
"""
from __future__ import annotations

import json
import logging
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from . import bambu, homeassistant

log = logging.getLogger("anycubic")
POLL_SECONDS = 10
ENTITY_RE = re.compile(r"sensor\.[a-z0-9_]{3,120}")

# Printer entities share the prefix of the ACE entity ("sensor.buro_anycubic_kobra_3_ace_pro_ace_spulen" ->
# "buro_anycubic_kobra_3"). The integration names them in the language of Home Assistant: German and English here.
SUFFIXES = {
    "status": ("druckstatus", "print_status"),
    "progress": ("druckfortschritt", "print_progress"),
    "remaining": ("restzeit", "remaining_time", "time_remaining"),
    "job": ("druckauftrag", "print_job", "current_job", "job_name"),
    "layer": ("aktuelle_schicht", "current_layer"),
    "layers": ("schichten_gesamt", "total_layers"),
    "need_g": ("benotigtes_filament_fur_auftrag", "required_filament_for_job", "filament_required_for_job"),
}
# state of the print status entity -> gcode_state of a Bambu report
GCODE = {"printing": "RUNNING", "paused": "PAUSE", "pausing": "PAUSE", "preheating": "PREPARE", "prepare": "PREPARE",
         "checking": "PREPARE", "complete": "FINISH", "completed": "FINISH", "finished": "FINISH", "failed": "FAILED",
         "stopped": "FAILED", "canceled": "FAILED", "cancelled": "FAILED"}


# ---------------------------------------------------------------- Home Assistant
def _api(path: str, timeout: float = 8):
    cfg = homeassistant.load_config()
    if not cfg:
        raise ValueError("Home Assistant is not set up yet (Options › Home Assistant)")
    if cfg.get("managed"):
        from . import supervisor
        return supervisor.core_get("/api/" + path.lstrip("/"), timeout)
    req = urllib.request.Request(cfg["url"].rstrip("/") + "/api/" + path.lstrip("/"),
                                 headers={"Authorization": "Bearer " + cfg["token"]})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise ValueError("Token rejected by Home Assistant" if e.code == 401 else f"Home Assistant responds with {e.code}")
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise ValueError(f"Home Assistant not reachable ({getattr(e, 'reason', e)})")


def find_ace_entities() -> list:
    """ACE boxes found in Home Assistant: sensors whose attributes hold spool_info and box_info."""
    out = []
    for s in _api("states", timeout=15) or []:
        a = s.get("attributes") or {}
        if isinstance(a.get("spool_info"), list) and isinstance(a.get("box_info"), dict):
            out.append({"entity": s["entity_id"], "name": a.get("friendly_name") or s["entity_id"],
                        "slots": len(a["spool_info"])})
    return out


def prefix_of(entity: str) -> str:
    """"sensor.buro_anycubic_kobra_3_ace_pro_ace_spulen" -> "buro_anycubic_kobra_3"."""
    name = entity.split(".", 1)[-1]
    m = re.match(r"(.+?)_ace(?:_|$)", name)
    return m.group(1) if m else name


def _state(entity: str) -> Optional[dict]:
    try:
        return _api("states/" + urllib.parse.quote(entity, safe="._"))
    except ValueError as e:
        if "404" in str(e):
            return None
        raise


def read(entity: str, states: Optional[dict] = None) -> dict:
    """Everything the translation needs: the ACE entity and the printer's own values, fetched one by one."""
    ace = _state(entity)
    if ace is None:
        raise ValueError("Entity %s not found in Home Assistant" % entity)
    pre, vals = prefix_of(entity), {}
    for key, names in SUFFIXES.items():
        for n in names:
            st = _state(f"sensor.{pre}_{n}")
            if st is not None and st.get("state") not in (None, "unknown", "unavailable"):
                vals[key] = st["state"]
                break
    return {"ace": ace, "vals": vals}


# ---------------------------------------------------------------- translation to a Bambu report
def _hex(slot: dict) -> str:
    c = (slot.get("color_hex") or "").lstrip("#")
    return (c.upper() + "FF") if re.fullmatch(r"[0-9A-Fa-f]{6}", c) else "00000000"


def _num(v, default=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def to_report(data: dict) -> dict:
    """A Bambu-style report ({"print": {...}}) from the Home Assistant values of read()."""
    a = (data.get("ace") or {}).get("attributes") or {}
    box = a.get("box_info") or {}
    vals = data.get("vals") or {}
    spools = [s for s in a.get("spool_info") or [] if isinstance(s, dict)]
    trays, exist = [], 0
    for s in spools:
        i = int(_num(s.get("slot"), 1)) - 1
        if not 0 <= i < 4:
            continue
        loaded = bool(s.get("spool_loaded"))
        exist |= (1 << i) if loaded else 0
        typ = (s.get("material_type") or "").strip()
        # "PLA Matte" -> type PLA, sub brand "PLA Matte" (the same split Bambu uses: tray_type / tray_sub_brands)
        t = {"id": str(i), "tray_type": typ.split(" ")[0].upper() if loaded and typ else "",
             "tray_sub_brands": typ if loaded else "", "tray_color": _hex(s) if loaded else "00000000",
             "tray_info_idx": "", "tray_uuid": "", "tag_uid": "", "remain": None, "tray_weight": None}
        if len(s.get("colors_hex") or []) > 1:
            t["cols"] = [(c.lstrip("#").upper() + "FF") for c in s["colors_hex"]]
        trays.append(t)
    loaded_slot = box.get("loaded_slot")
    state = GCODE.get(str(vals.get("status") or "").lower(), "IDLE")
    unit = {"id": "0", "info": "0", "tray": trays, "humidity_raw": None, "humidity": "0",
            "temp": str(box.get("temperature") or "0")}
    pr = {"gcode_state": state, "ams": {"ams": [unit], "tray_exist_bits": format(exist, "x"),
                                          "tray_read_done_bits": format(exist, "x"), "tray_reading_bits": "0",
                                          "tray_is_bbl_bits": "0",
                                          "tray_now": str(int(loaded_slot) - 1) if isinstance(loaded_slot, (int, float))
                                          and loaded_slot >= 1 and state in ("RUNNING", "PAUSE", "PREPARE") else "255"}}
    if "progress" in vals:
        pr["mc_percent"] = _num(vals["progress"], 0)
    if "remaining" in vals:
        pr["mc_remaining_time"] = _num(vals["remaining"], 0)
    if "layer" in vals:
        pr["layer_num"] = _num(vals["layer"], 0)
    if "layers" in vals:
        pr["total_layer_num"] = _num(vals["layers"], 0)
    if vals.get("job"):
        pr["subtask_name"] = vals["job"]
        pr["gcode_file"] = vals["job"]
    return {"print": pr}


# ---------------------------------------------------------------- configuration
def is_anycubic(cfg: Optional[dict]) -> bool:
    return bool(cfg) and cfg.get("type") == "anycubic"


def save_printer(pid: Optional[str], name: str, entity: str, test: bool = True) -> dict:
    """Add (pid None) or change an Anycubic printer by its ACE entity. Returns {"id", "summary"}."""
    entity = (entity or "").strip().lower()
    if not ENTITY_RE.fullmatch(entity):
        raise ValueError("Please enter the ACE entity from Home Assistant, e.g. sensor.my_kobra_3_ace_pro_ace_spulen")
    summary = {}
    if test:
        data = read(entity)
        rep = to_report(data)
        tr = bambu.trays(rep)
        summary = {"ams_units": 1, "trays": len(tr), "job": bambu.job(rep)}
    name = (name or "").strip()[:40] or "Anycubic"
    with bambu._cfg_lock:
        cur = bambu._read()
        if any(p["name"].lower() == name.lower() and p["id"] != pid for p in cur):
            raise ValueError("Another printer already has this name")
        if any(p.get("ha_entity") == entity and p["id"] != pid for p in cur):
            raise ValueError("This printer is already set up")
        old = next((p for p in cur if p["id"] == pid), None) if pid else None
        if pid and old is None:
            raise ValueError("Printer not found")
        if old is not None:
            old.update(name=name, type="anycubic", ha_entity=entity)
        else:
            n = 1
            while any(p["id"] == f"p{n}" for p in cur):
                n += 1
            pid = f"p{n}"
            cur.append({"id": pid, "name": name, "type": "anycubic", "ha_entity": entity, "on": True,
                        "ip": "", "serial": "", "code": ""})
        bambu._write(cur)
    return {"id": pid, "summary": summary}


# ---------------------------------------------------------------- thread
class AnycubicThread(bambu.BambuThread):
    """Polls Home Assistant instead of holding an MQTT connection; everything else is the Bambu thread's work."""

    def run(self) -> None:
        while not self._stop:
            self._reload.clear()
            cfg = bambu.get(self.pid)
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
                self._poll(cfg)
            except Exception as e:
                log.warning("Anycubic: %s", e)
                self._status("error", str(e)[:200])
                self.fresh = False
                self._reload.wait(30)

    def _poll(self, cfg: dict) -> None:
        self._serial = ""
        while not self._stop and not self._reload.is_set():
            rep = to_report(read(cfg["ha_entity"]))
            with self._lock:
                self.raw = rep
            self.fresh = True
            self._status("connected", "Home Assistant")
            self._changed()
            self._reload.wait(POLL_SECONDS)

    def command(self, payload: dict) -> None:
        pass

    def control(self, action: str, a: dict) -> dict:
        raise ValueError("Not available for Anycubic printers")

    def set_light(self, on: bool) -> None:
        raise ValueError("Not available for Anycubic printers")

    def _fetch_weights(self, jb: dict) -> None:
        # no print file to read: the grams per slot are not known
        self.state.update(weights={}, weights_task=jb["task"], weights_name=jb["name"])
        self._fetching = False
        self.on_change({"weights": True})
