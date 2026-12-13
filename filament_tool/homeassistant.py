"""Home Assistant: temperature and humidity sensors per cabinet (read-only).

Since 1.7.0 the Bambu data (AMS, print job) comes straight from the printer (bambu.py).
apply() below syncs AMS slots with the stock and is used from there.

As a Home Assistant app (host.HAAPP) the connection is "managed": Home Assistant answers through the Supervisor
(supervisor.py), there is no address or token to enter, and a homeassistant.json from a restored backup is ignored.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable, Optional

from . import db, host

log = logging.getLogger("homeassistant")
CONFIG = db.DATA_DIR / "homeassistant.json"
POLL_SECONDS = 30


def load_config() -> Optional[dict]:
    if host.HAAPP:
        return {"managed": True}
    try:
        cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not cfg.get("token") or not cfg.get("url"):
        return None
    return cfg


def public_config() -> dict:
    """For the UI: address and whether a token is stored – never the token itself."""
    if host.HAAPP:
        return {"url": "", "has_token": False, "managed": True}
    try:
        cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cfg = {}
    return {"url": cfg.get("url") or "", "has_token": bool(cfg.get("token"))}


def test_connection(url: str, token: str) -> None:
    req = urllib.request.Request(url.rstrip("/") + "/api/", headers={"Authorization": "Bearer " + token})
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            if r.status != 200:
                raise ValueError(f"Home Assistant responds with {r.status}")
    except urllib.error.HTTPError as e:
        raise ValueError("Token rejected by Home Assistant" if e.code == 401 else f"Home Assistant responds with {e.code}")
    except (urllib.error.URLError, OSError) as e:
        raise ValueError(f"Home Assistant not reachable ({getattr(e, 'reason', e)})")


def save_config(url: Optional[str], token: Optional[str]) -> dict:
    """Check and save address/token. An empty token keeps the stored one."""
    if host.HAAPP:
        raise ValueError("Connected through Home Assistant: nothing to set up")
    try:
        cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cfg = {}
    new_url = (url or cfg.get("url") or "").strip()
    if new_url and not re.match(r"^https?://", new_url, re.I):
        new_url = "http://" + new_url                      # "192.168.1.100:8123" without http:// is meant the same way
    if not (token or "").strip() and cfg.get("token") and cfg.get("url") \
            and urllib.parse.urlsplit(new_url).hostname != urllib.parse.urlsplit(cfg["url"]).hostname:
        # the stored token only goes to the server it was entered for (it controls the whole home)
        raise ValueError("Please enter the token again for the new address")
    new_token = (token or "").strip() or cfg.get("token") or ""
    if not re.match(r"^https?://[^\s/]+", new_url):
        raise ValueError("Please enter an address like http://192.168.1.100:8123")
    if not new_token:
        raise ValueError("Please enter a token")
    try:
        test_connection(new_url, new_token)
    except Exception:
        # an address without a port usually means Home Assistant's default port 8123
        m = re.match(r"^(https?://[^\s/:]+)/?$", new_url, re.I)
        if not m:
            raise
        try:
            test_connection(m.group(1) + ":8123", new_token)
        except Exception:
            test_connection(new_url, new_token)            # report the error of the address as entered
        new_url = m.group(1) + ":8123"
    if CONFIG.exists():
        bak = CONFIG.with_suffix(".json.bak")
        bak.write_bytes(CONFIG.read_bytes())
        bak.chmod(0o600)
    cfg.update(url=new_url.rstrip("/"), token=new_token)
    tmp = CONFIG.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    tmp.chmod(0o600)
    tmp.replace(CONFIG)
    return public_config()


def delete_config() -> None:
    """Forget address and token (the user turned Home Assistant off and chose "Delete data")."""
    for f in (CONFIG, CONFIG.with_suffix(".json.bak")):
        try:
            f.unlink()
        except FileNotFoundError:
            pass


def region() -> dict:
    """Country, currency and units as set in Home Assistant (Settings › System › General), to suggest them in PixxelSpool.
    Empty when Home Assistant is not connected or does not answer."""
    cfg = load_config()
    if not cfg:
        return {}
    try:
        if cfg.get("managed"):          # Home Assistant app: through the Supervisor, no address or token
            from . import supervisor
            c = supervisor.core_get("/api/config")
        else:
            req = urllib.request.Request(cfg["url"].rstrip("/") + "/api/config", headers={"Authorization": "Bearer " + cfg["token"]})
            with urllib.request.urlopen(req, timeout=6) as r:
                c = json.load(r)
        if not isinstance(c, dict):
            return {}
    except Exception:
        return {}
    us = c.get("unit_system") or {}
    return {"country": str(c.get("country") or "").upper()[:2], "currency": str(c.get("currency") or "")[:3],
            "temp": "f" if "F" in str(us.get("temperature") or "") else "c", "weight": "oz" if us.get("mass") in ("lb", "oz") else "g"}


def fetch_states(cfg: dict) -> list:
    if cfg.get("managed"):
        from . import supervisor
        states = supervisor.core_get("/api/states")
        if not isinstance(states, list):
            raise ValueError("Home Assistant sent an unreadable answer")
        return states
    req = urllib.request.Request(cfg["url"].rstrip("/") + "/api/states",
                                 headers={"Authorization": "Bearer " + cfg["token"]})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)


EMPTY_BACK_PCT = 5     # a spool marked empty that comes back into the AMS with more than this was not empty
REMAIN_STEP = 3        # the AMS value goes up and down by a few points while printing: smaller changes are not taken over
ZERO_FROM = 10         # 0 % for a spool that had more than this is usually an AMS that has not measured yet ...
ZERO_WAIT = 600        # ... and only counts once it has been reported for this many seconds
_zero: dict = {}       # spool id -> since when the AMS reports 0 %


def settled(spool_id: int, old, new):
    """The remaining percent to take over from the AMS, or None to keep the stored one."""
    if new is None:
        return None
    if new == 0 and (old is None or old > ZERO_FROM):
        return 0 if time.time() - _zero.setdefault(spool_id, time.time()) >= ZERO_WAIT else None
    _zero.pop(spool_id, None)
    if old is None or abs(new - old) >= REMAIN_STEP or new < old and new <= EMPTY_BACK_PCT:
        return new
    return None


def apply(conn, trays: list, printer_id: str = "p1", label: str = "") -> dict:
    """Mark spools found in this printer's AMS as in use, and spools that left it as 'to be put back' (removed).
    label: printer name for the history ("H2C · AMS 1 Slot 3"), empty with a single printer."""
    from .logic import _no_tag_tray
    seen, changed, removed = set(), [], []
    for t in trays:
        if not t["tray_uuid"]:
            continue
        sp = conn.execute("SELECT id, status, ams_slot, remain_pct, printer_id, is_refill, empty_ams FROM spools WHERE tray_uid = ?",
                          (t["tray_uuid"],)).fetchone()
        if sp is None or sp["id"] in seen:   # the same spool in two slots: keep the first
            continue
        remain = t["remain"] if isinstance(t["remain"], (int, float)) and t["remain"] >= 0 else None
        if sp["status"] == "empty":
            # marked empty, and the AMS still reports its tag: the bare spool sits there until it is taken out. Only a
            # spool that was out of the AMS and comes back with filament on it was marked by mistake
            if sp["empty_ams"] or (remain or 0) <= EMPTY_BACK_PCT:
                continue
            from .logic import _unempty, get_spool
            _unempty(conn, get_spool(conn, sp["id"]))
        seen.add(sp["id"])
        measures = t.get("measures", True)
        remain = settled(sp["id"], sp["remain_pct"], remain)
        if remain is not None and remain != sp["remain_pct"]:
            conn.execute("INSERT INTO usage (spool_id, remain_pct) VALUES (?, ?)", (sp["id"], int(remain)))
        if sp["ams_slot"] != t["name"] or sp["status"] != "in_use" or sp["printer_id"] != printer_id:
            changed.append(sp["id"])
            conn.execute("INSERT INTO events (spool_id, action, detail) VALUES (?, 'to_ams', ?)",
                         (sp["id"], f"{label} · {t['name']}" if label else t["name"]))
            if sp["is_refill"] and not sp["ams_slot"]:
                # a refill only fits the AMS on a spool: the browser asks whether it took an empty one from the stock
                conn.execute("UPDATE spools SET refill_ask = 1 WHERE id = ?", (sp["id"],))
        conn.execute(
            "UPDATE spools SET status = 'in_use', ams_slot = ?, printer_id = ?, remain_pct = COALESCE(?, remain_pct), "
            "needs_return = 0, opened_at = COALESCE(opened_at, date('now','localtime')), "
            "counted_since = CASE WHEN ? THEN NULL ELSE COALESCE(counted_since, datetime('now','localtime')) END, "
            "updated_at = datetime('now','localtime') WHERE id = ?",
            (t["name"], printer_id, remain, measures, sp["id"]))
        if not sp["ams_slot"]:
            from .logic import ams_free_slot
            conn.execute("UPDATE spools SET dryer_until = NULL WHERE id = ?", (sp["id"],))    # no longer in the dryer
            ams_free_slot(conn, sp["id"])
    tags = {t["tray_uuid"] for t in trays if t["tray_uuid"]}
    slots = {t["name"]: t for t in trays}
    for sp in conn.execute("SELECT id, tray_uid, empty_ams FROM spools WHERE status = 'empty' AND empty_ams IS NOT NULL "
                           "AND (printer_id = ? OR printer_id IS NULL)", (printer_id,)).fetchall():
        t = slots.get(sp["empty_ams"]) or {}
        if sp["tray_uid"] not in tags and not (_no_tag_tray(t) and (not sp["tray_uid"] or sp["tray_uid"].startswith("NFC-"))):
            conn.execute("UPDATE spools SET empty_ams = NULL WHERE id = ?", (sp["id"],))      # the bare spool was taken out
    # spools assigned by hand (no Bambu tag): they stay while their slot holds a spool without a tag
    by_name = {t["name"]: t for t in trays}
    for sp in conn.execute("SELECT id, ams_slot, status FROM spools WHERE ams_bound = 1 AND ams_slot IS NOT NULL "
                           "AND (printer_id = ? OR printer_id IS NULL)", (printer_id,)).fetchall():
        if sp["id"] in seen:          # its Bambu tag was read after all: from now on the tag counts
            conn.execute("UPDATE spools SET ams_bound = 0, ams_prev = NULL WHERE id = ?", (sp["id"],))
            continue
        t = by_name.get(sp["ams_slot"]) or {}
        if t.get("tray_uuid"):
            # refilled during a print and guessed: the AMS has now read the chip of another spool. The guessed one
            # goes back to where it was (no "put back" reminder), the read one counts
            from .logic import unbind_back
            unbind_back(conn, sp["id"])
            conn.execute("INSERT INTO events (spool_id, action, detail) VALUES (?, 'from_ams', 'corrected: the AMS read another spool')", (sp["id"],))
            # DRU-3: an automatic assignment taken back: its "assigned to" note in the bell goes, too
            conn.execute("UPDATE spools SET ams_auto = 0 WHERE id = ?", (sp["id"],))
            conn.execute("DELETE FROM notices WHERE kind = 'newspool' AND key LIKE ? AND read = 0", (f"autoassign:{sp['id']}:%",))
            changed.append(sp["id"])
            continue
        if t and _no_tag_tray(t) and sp["status"] != "empty":
            seen.add(sp["id"])
    for sp in conn.execute("SELECT id FROM spools WHERE ams_slot IS NOT NULL AND (printer_id = ? OR printer_id IS NULL)",
                           (printer_id,)).fetchall():
        if sp["id"] not in seen:
            changed.append(sp["id"])
            removed.append(sp["id"])
            _zero.pop(sp["id"], None)         # back in later, the waiting time for a 0 % starts anew
            conn.execute("UPDATE spools SET ams_slot = NULL, printer_id = NULL, needs_return = 1 WHERE id = ?", (sp["id"],))
            from .logic import ams_back_slot
            ams_back_slot(conn, sp["id"])     # it gave its slot free while in the AMS: a free slot, else the reserve
            from .logic import rare_back
            rare_back(conn, sp["id"])         # from the reserve for rarely used colors: back into storage if there is room
            conn.execute("INSERT INTO events (spool_id, action, detail) VALUES (?, 'from_ams', 'to put back')",
                         (sp["id"],))
    return {"matched": len(seen), "changed": changed, "removed": removed}


CLIMATE_EVERY = 600   # seconds between two stored climate readings
CLIMATE_KEEP_DAYS = 180


# #175: room air (CO₂, fine dust, air quality as number or as text such as "Schlecht")
AIR_KINDS = {"carbon_dioxide": "co2", "pm25": "pm25", "aqi": "air"}
_AIR_WORDS = ("air_quality", "luftqualitat", "luftqualität", "air quality", "calidad del aire")


def _kind(st: dict) -> Optional[str]:
    a = st.get("attributes") or {}
    dc = a.get("device_class")
    if dc in ("temperature", "humidity"):
        return dc
    if dc in AIR_KINDS:
        return AIR_KINDS[dc]
    text = (st["entity_id"] + " " + str(a.get("friendly_name") or "")).lower()
    if dc in (None, "enum") and any(w in text for w in _AIR_WORDS):
        return "air"
    return None


def sensors(states: list) -> list:
    """Temperature, humidity and room air sensors, for the pickers in the options."""
    out = []
    for st in states:
        a = st.get("attributes") or {}
        kind = _kind(st) if st["entity_id"].startswith("sensor.") else None
        if not kind:
            continue
        out.append({"entity": st["entity_id"], "name": a.get("friendly_name") or st["entity_id"], "kind": kind,
                    "state": st.get("state"), "unit": a.get("unit_of_measurement") or ""})
    return sorted(out, key=lambda x: (x["kind"], x["name"].lower()))


def switches(states: list) -> list:
    """Switches for the plug pickers in the options: plugs (device class outlet) first."""
    out = []
    for st in states:
        if not st["entity_id"].startswith("switch."):
            continue
        a = st.get("attributes") or {}
        out.append({"entity": st["entity_id"], "name": a.get("friendly_name") or st["entity_id"], "state": st.get("state"),
                    "outlet": a.get("device_class") == "outlet"})
    return sorted(out, key=lambda x: (not x["outlet"], x["name"].lower()))


def plugs(states_by_id: dict, picked: dict) -> dict:
    """The printers' plugs: {printer id: {entity, name, state "on" / "off" / "unavailable"}}."""
    out = {}
    for pid, ent in (picked or {}).items():
        st = states_by_id.get(ent or "")
        if ent and str(ent).startswith("switch."):
            out[pid] = {"entity": ent, "name": ((st or {}).get("attributes") or {}).get("friendly_name") or ent,
                        "state": (st or {}).get("state") or "unavailable"}
    return out


def switch(entity: str, on: bool) -> None:
    """Switch a plug in Home Assistant (only switch.* entities). Raises ValueError when that fails."""
    if not re.fullmatch(r"switch\.[\w.]{1,120}", entity or ""):
        raise ValueError("Not a switch")
    cfg = load_config()
    if not cfg:
        raise ValueError("Home Assistant is not connected")
    body, path = {"entity_id": entity}, "/api/services/switch/" + ("turn_on" if on else "turn_off")
    if cfg.get("managed"):
        from . import supervisor
        try:
            status, _ = supervisor.request("POST", "/core" + path, body)
        except OSError as e:
            raise ValueError(f"Home Assistant not reachable ({e})")
        if status != 200:
            raise ValueError(f"Home Assistant responds with {status}")
        return
    req = urllib.request.Request(cfg["url"].rstrip("/") + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + cfg["token"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            if r.status != 200:
                raise ValueError(f"Home Assistant responds with {r.status}")
    except urllib.error.HTTPError as e:
        raise ValueError(f"Home Assistant responds with {e.code}")
    except (urllib.error.URLError, OSError) as e:
        raise ValueError(f"Home Assistant not reachable ({getattr(e, 'reason', e)})")


def _pick(states_by_id: dict, entity: str, kind: str) -> Optional[dict]:
    """The state of a picked sensor, only if it really is a sensor of that kind: a saved entity ID never reads any
    other entity of Home Assistant (location, alarms …), whoever sent it."""
    st = states_by_id.get(entity or "")
    return st if st and str(st.get("entity_id", "")).startswith("sensor.") and _kind(st) == kind else None


def room(states_by_id: dict, cfg: dict) -> dict:
    """#175: current room air from the sensors picked in the options (numbers, the air quality also as text)."""
    out = {}
    for k, kind in (("temp", "temperature"), ("hum", "humidity"), ("co2", "co2"), ("pm25", "pm25")):
        v = _num(states_by_id, cfg.get(k) or "", kind)
        if v is not None:
            out[k] = v
    s = _pick(states_by_id, cfg.get("air") or "", "air")
    if s and str(s.get("state")) not in ("unknown", "unavailable", ""):
        out["air"] = str(s["state"])[:40]
    if out:
        out.update(co2_max=cfg.get("co2_max", 1000), pm25_max=cfg.get("pm25_max", 25))
    return out


def _num(states_by_id: dict, entity: str, kind: str) -> Optional[float]:
    """Number of a picked sensor; temperatures in °C (#183: a sensor in °F or K is converted, PixxelSpool keeps °C)."""
    st = _pick(states_by_id, entity, kind)
    try:
        v = float(st["state"]) if st else None
        if v is None:
            return None
    except (KeyError, TypeError, ValueError):
        return None
    unit = str((st.get("attributes") or {}).get("unit_of_measurement") or "").strip()
    if unit in ("°F", "℉", "F"):
        v = (v - 32) * 5 / 9
    elif unit == "K":
        v = v - 273.15
    return round(v, 1)


class HAThread(threading.Thread):
    """Polls Home Assistant and keeps the current cabinet values; stores a reading every 10 minutes."""

    def __init__(self, on_change: Callable[[dict], None]):
        super().__init__(daemon=True, name="homeassistant")
        self.on_change = on_change
        self.state = {"status": "off", "detail": "not set up (optional)", "climate": {}, "sensors": [], "room": {},
                      "switches": [], "plugs": {}}
        self._wake = threading.Event()
        self._saved = 0.0

    def reload(self) -> None:
        self._wake.set()

    def run(self) -> None:
        from . import settings
        while True:
            self._wake.clear()
            before = (self.state["status"], json.dumps([self.state.get("climate"), self.state.get("room"), self.state.get("plugs")], sort_keys=True))
            st = settings.load()
            cfg = load_config()
            if cfg is None:
                self.state.update(status="off", detail="not set up (optional)", climate={}, sensors=[], room={}, switches=[], plugs={})
            elif not st.get("ha_on", True):
                self.state.update(status="off", detail="switched off", climate={}, sensors=[], room={}, switches=[], plugs={})
            else:
                try:
                    states = fetch_states(cfg)
                    by_id = {x["entity_id"]: x for x in states}
                    climate = {}
                    for key, c in (st.get("climate") or {}).items():
                        t, h = _num(by_id, c.get("temp") or "", "temperature"), _num(by_id, c.get("hum") or "", "humidity")
                        if t is not None or h is not None:
                            climate[key] = {"temp": t, "hum": h, "max_hum": c.get("max_hum", 50)}
                    sens = sensors(states)
                    self.state.update(status="connected", detail=f"{len(sens)} sensors", climate=climate, sensors=sens,
                                      room=room(by_id, st.get("room") or {}), switches=switches(states),
                                      plugs=plugs(by_id, st.get("plugs") or {}))
                    seen = (len(sens), repr(climate))     # #184: only when something changed, not every 30 s
                    if seen != getattr(self, "_logged", None):
                        self._logged = seen
                        log.debug("Home Assistant: %d states, %d sensors, climate %s", len(states), len(sens), climate)
                    if climate and time.time() - self._saved >= CLIMATE_EVERY:
                        self._saved = time.time()
                        with db.session() as conn:
                            conn.executemany("INSERT INTO climate (cabinet, temp, hum) VALUES (?, ?, ?)",
                                             [(k, v["temp"], v["hum"]) for k, v in climate.items()])
                            conn.execute("DELETE FROM climate WHERE ts < datetime('now', 'localtime', ?)",
                                         (f"-{CLIMATE_KEEP_DAYS} days",))
                except Exception as e:  # network, token, ...
                    log.warning("Home Assistant: %s", e)
                    self.state.update(status="error", detail=str(e)[:200])
            self.state["polled"] = time.time()
            if (self.state["status"], json.dumps([self.state.get("climate"), self.state.get("room"), self.state.get("plugs")], sort_keys=True)) != before:
                self.on_change({"changed": []})
            try:
                wait = settings.load()["ha_poll_seconds"]
            except Exception:
                wait = POLL_SECONDS
            self._wake.wait(wait)


def history(conn, days: int = 7, points: int = 168) -> dict:
    """Readings per cabinet for the last days, averaged down to at most `points` values."""
    days = max(1, min(int(days), CLIMATE_KEEP_DAYS))
    bucket = max(600, days * 86400 // points)
    rows = conn.execute(
        "SELECT cabinet, CAST(strftime('%s', ts) AS INTEGER) / ? * ? AS b, AVG(temp), AVG(hum) FROM climate "
        "WHERE ts >= datetime('now', 'localtime', ?) GROUP BY cabinet, b ORDER BY b",
        (bucket, bucket, f"-{days} days")).fetchall()
    out: dict = {}
    for cab, b, t, h in rows:
        out.setdefault(cab, []).append([b, None if t is None else round(t, 1), None if h is None else round(h, 1)])
    return out
