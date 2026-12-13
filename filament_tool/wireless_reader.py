"""Wireless NFC readers: small ESP32 boards with a PN532 that read a spool themselves and send it over Wi-Fi.

They run next to the USB/I2C reader in reader.py, so a handheld reader and a reader on a cable work at the same time.

Pairing: the options show a 6-digit code (valid for 10 minutes). The reader sends it once to /api/wreader/pair and
gets its own long token back. Only a hash of the token is stored (data/wireless_readers.json). With that token the
reader may only say hello (battery, firmware) and send scans, nothing else. Removing a reader makes its token invalid.

The reader does the NFC work itself (it derives the Bambu keys from the UID like bambu_tag.derive_keys) and sends
the UID and the raw blocks; decoding happens here, so every reader gives the same result as a reader on a cable.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
from typing import Callable, Optional

from . import db
from .bambu_tag import decode
from .reader import BLOCKS, plain_tag

log = logging.getLogger("wreader")
PATH = db.DATA_DIR / "wireless_readers.json"
CODE_SECONDS = 600          # a pairing code is valid this long
CODE_TRIES = 5              # wrong codes in a row before the current code is dropped
ONLINE_SECONDS = 75         # a reader counts as online this long after its last hello or scan (hello every 30 s)
SLEEP_MIN = max(1, int(os.environ.get("PIXXELSPOOL_WREADER_SLEEP_MIN") or 10))   # default idle minutes before a reader sleeps (env: tests)
SLEEP_CHOICES = (0, 5, 10, 30, 60)   # per reader in the options; 0 = never sleep (reader on a cable, no wake button)
LOW_BATTERY = 20            # % at or below which "Today" warns while the notice is off (settings.reader_low_pct = 0)
# newest reader firmware in firmware/esphome-reader (fw_version there); keep both in step, tools/i18n.py does not check it
FW_LATEST = "0.5.4-esphome"
FW_OTA_SINCE = (0, 5, 1)    # #129: from this version on a reader can update itself over Wi-Fi
# where the reader fetches its update (the browser installer's folder, built by .github/workflows/reader-firmware.yml)
FW_BASE = os.environ.get("PIXXELSPOOL_READER_FW_BASE") or "https://pixxelhoff.github.io/PixxelSpool/reader/"
OTA_SECONDS = 300           # an update counts as running this long after the reader got the order
OTA_RESULT_SECONDS = 900    # how long the options show "updated" or "did not arrive"
MAX_READERS = 20
_lock = threading.Lock()
_code: dict = {"code": "", "until": 0.0, "fails": 0}
_live: dict = {}            # id -> {"last_seen": time, "battery": %, "mv": ..., "rssi": ..., "fw": ...} (not saved)
_on_change: Callable[[], None] = lambda: None


class PairError(ValueError):
    pass


class BadScan(ValueError):
    """Malformed scan data from a reader (only logged, never shown)."""


def set_listener(fn: Callable[[], None]) -> None:
    """fn() is called when the list or the state of a reader changes (main.py broadcasts it to the open pages)."""
    global _on_change
    _on_change = fn


def _load() -> dict:
    try:
        data = json.loads(PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) and isinstance(data.get("readers"), list) else {"readers": []}
    except (OSError, ValueError):
        return {"readers": []}


def _save(data: dict) -> None:
    PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATH.with_suffix(".tmp")
    with open(os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    os.replace(tmp, PATH)


def _hash(token: str) -> str:
    # the token is 32 random bytes, so a plain SHA-256 is enough (no password stretching needed)
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _clean_name(name: str, fallback: str) -> str:
    name = re.sub(r"[\x00-\x1f]", "", str(name or "")).strip()[:40]
    return name or fallback


# ---------------------------------------------------------------- pairing (from the options page)

def new_code() -> dict:
    """A fresh 6-digit pairing code; an older one stops working."""
    with _lock:
        _code.update(code=f"{secrets.randbelow(1_000_000):06d}", until=time.time() + CODE_SECONDS, fails=0, burned=0)
        return {"code": _code["code"], "expires_in": CODE_SECONDS}


def cancel_code() -> None:
    with _lock:
        _code.update(code="", until=0.0, fails=0)


def code_active() -> bool:
    return bool(_code["code"]) and time.time() < _code["until"]


def pair(code: str, name: str = "", fw: str = "", hw: str = "") -> dict:
    """Called by the reader with the code it was given. Returns {"id", "token", "name"}."""
    code = re.sub(r"\D", "", str(code or ""))
    with _lock:
        if not code_active():
            raise PairError("No pairing code active. Start pairing in PixxelSpool first.")
        wrong = burned = False
        if not hmac.compare_digest(code, _code["code"]):
            wrong = True
            _code["fails"] += 1
            if _code["fails"] >= CODE_TRIES:
                _code.update(code="", until=0.0, fails=0, burned=time.time())
                burned = True
        else:
            data = _load()
            if len(data["readers"]) >= MAX_READERS:
                raise PairError("Too many wireless readers")
            rid = secrets.token_hex(4)
            token = secrets.token_urlsafe(32)
            n = len(data["readers"]) + 1
            entry = {"id": rid, "name": _clean_name(name, f"Wireless reader {n}"), "token": _hash(token),
                     "fw": str(fw or "")[:20], "hw": str(hw or "")[:60], "paired": int(time.time())}
            data["readers"].append(entry)
            _save(data)
            _code.update(code="", until=0.0, fails=0)
            _live[rid] = {"last_seen": time.time(), "fw": entry["fw"]}
    if burned:      # SIC-5: the options page shows at once that this code is gone (and says why)
        _on_change()
    if wrong:
        raise PairError("Wrong pairing code")
    log.info("Wireless reader paired: %s (%s)", entry["name"], entry["hw"])
    _on_change()
    return {"id": rid, "token": token, "name": entry["name"]}


def authenticate(header: str) -> Optional[dict]:
    """The reader entry for an "Authorization: Bearer <token>" header, or None."""
    m = re.match(r"\s*Bearer\s+(\S+)\s*$", header or "")
    if not m:
        return None
    h = _hash(m.group(1))
    for r in _load()["readers"]:
        if hmac.compare_digest(h, r.get("token", "")):
            return r
    return None


# ---------------------------------------------------------------- calls from the reader

def _num(v, lo, hi):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return max(lo, min(hi, v))


def _ip(v) -> str:
    v = str(v or "").strip()
    return v if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", v) else ""


def hello(reader: dict, payload: dict, client_ip: str = "") -> dict:
    """Reader is awake: remember battery, signal, firmware and its address. Returns what the reader should know."""
    rid = reader["id"]
    st = _live.setdefault(rid, {})
    was_online = online(rid)
    old = (st.get("battery"), st.get("charging"), st.get("nfc"), st.get("shaky"))
    pct, mv, rssi = _num(payload.get("battery"), 0, 100), _num(payload.get("mv"), 0, 6000), _num(payload.get("rssi"), -120, 0)
    # #127 (firmware 0.5.1): the reader says goodbye right before it goes to sleep: show "asleep" at once
    sleeping = payload.get("sleeping") is True
    st.update(last_seen=time.time() - ONLINE_SECONDS - 1 if sleeping else time.time(), battery=None if pct is None else int(pct), mv=None if mv is None else int(mv),
              rssi=None if rssi is None else int(rssi), charging=payload.get("charging") is True,
              fw=str(payload.get("fw") or reader.get("fw") or "")[:20],
              # firmware 0.5.2: false = the NFC module (PN532) does not answer (loose contact); None = older firmware
              nfc=payload["nfc"] if isinstance(payload.get("nfc"), bool) else None,
              # firmware 0.5.4: it answers, but with dropouts (loose contact)
              shaky=payload.get("shaky") is True)
    hw = str(payload.get("hw") or "")[:60]       # sent since firmware 0.4.0 (board can change after reflashing)
    ip = _ip(payload.get("ip")) or _ip(client_ip)   # #106: link to the reader's own page
    # #105 (firmware 0.5.0): the sleep time was changed on the reader's own page: that change is the newest
    local = _num(payload.get("sleep_min"), 0, 240) if payload.get("sleep_local") is True else None
    local = int(local) if local is not None and int(local) in SLEEP_CHOICES else None
    changes = {}
    if st["fw"] != reader.get("fw"):
        changes["fw"] = st["fw"]
    if hw and hw != reader.get("hw"):
        changes["hw"] = hw
    if ip and ip != reader.get("ip"):
        changes["ip"] = ip
    # #104: keep the last battery reading, so a sleeping reader still shows it (saved only when it changes)
    if st["battery"] is not None and st["battery"] != reader.get("bat"):
        changes.update(bat=st["battery"], bat_ts=int(time.time()))
    if local is not None and local != reader.get("sleep_min"):
        changes["sleep_min"] = local
    if changes:
        with _lock:
            data = _load()
            for r in data["readers"]:
                if r["id"] == rid:
                    r.update(changes)
            _save(data)
        reader.update(changes)
    if sleeping:
        st["off_told"] = st["last_seen"]
        st.pop("charging", None)
    ota = st.get("ota_until", 0) > time.time() and not st.get("ota_sent")
    if st.get("ota_until") and st["fw"] == FW_LATEST:      # updated: done
        st.pop("ota_until", None); st.pop("ota_sent", None)
        st["ota_result"] = ("ok", time.time())
        log.info("wireless reader %s: firmware updated to %s", rid, st["fw"])
        _on_change()
    elif st.get("ota_sent") and time.time() - st["ota_sent"] > 15 and not sleeping:
        # the reader is back with the old firmware: the download or the flashing failed (it does not send hellos
        # while it flashes), or it got the same version again
        st.pop("ota_until", None); st.pop("ota_sent", None)
        st["ota_result"] = ("failed", time.time())
        log.warning("wireless reader %s: firmware update did not arrive, still %s", rid, st["fw"])
        _on_change()
    elif sleeping or not was_online or old != (st.get("battery"), st.get("charging"), st.get("nfc"), st.get("shaky")) or "sleep_min" in changes or "ip" in changes or "hw" in changes:
        _on_change()
    out = {"ok": True, "name": reader["name"], "sleep_min": sleep_minutes(reader)}
    if ota and not sleeping:
        st["ota_sent"] = time.time()      # once: a failed update is not retried in a loop
        out["update"] = FW_BASE
        log.info("wireless reader %s: firmware update ordered", rid)
        _on_change()                      # the options show "installing" now
    return out


def _no_battery(reader: dict) -> bool:
    """A board without a battery (ESP32 DevKitC on a USB cable): it should never sleep."""
    return "devkit" in (reader.get("hw") or "").lower() or "no battery" in (reader.get("hw") or "").lower()


def sleep_minutes(reader: dict) -> int:
    """Idle minutes before this reader sleeps, 0 = never. Set per reader in the options, else by the board."""
    v = reader.get("sleep_min")
    if isinstance(v, int) and v in SLEEP_CHOICES:
        return v
    return 0 if _no_battery(reader) else SLEEP_MIN


def ota_capable(fw: str) -> bool:
    return bool(fw) and _fw_tuple(fw) >= FW_OTA_SINCE


def request_update(rid: str) -> None:
    """#129: the reader fetches the new firmware itself, with its next hello (every 30 s, or after a button press)."""
    r = next((r for r in _load()["readers"] if r["id"] == rid), None)
    if r is None:
        raise KeyError(rid)
    st = _live.setdefault(rid, {})
    if not ota_capable(st.get("fw") or r.get("fw", "")):
        raise ValueError("This reader can only be updated over the USB cable")
    # the new firmware is built and published after the release: until then the installer page still has the old
    # one, and the reader would only install that again
    pub = _published_version()
    if pub and pub != FW_LATEST:
        raise ValueError("The new reader firmware is still being published. Try again in a few minutes.")
    st.update(ota_until=time.time() + OTA_SECONDS, ota_sent=False, ota_at=time.time())
    st.pop("ota_result", None)
    _on_change()


_pub_cache = {"at": 0.0, "version": None}


def _published_version() -> Optional[str]:
    """Version of the firmware on the installer page (manifest.json), None when it can't be read (no internet:
    then the update is ordered anyway, the reader may still reach it)."""
    if time.time() - _pub_cache["at"] < 60:
        return _pub_cache["version"]
    import urllib.request
    try:
        with urllib.request.urlopen(FW_BASE + "manifest.json", timeout=5) as resp:
            version = json.loads(resp.read(65536).decode("utf-8")).get("version") or None
    except Exception:
        version = None
    _pub_cache.update(at=time.time(), version=version)
    return version


def set_sleep(rid: str, minutes: int) -> None:
    if minutes not in SLEEP_CHOICES:
        raise ValueError("Unknown sleep time")
    with _lock:
        data = _load()
        r = next((r for r in data["readers"] if r["id"] == rid), None)
        if r is None:
            raise KeyError(rid)
        r["sleep_min"] = minutes
        _save(data)
    _on_change()


def _fw_tuple(v: str) -> tuple:
    return tuple(int(x) for x in re.findall(r"\d+", (v or "").split("-")[0])[:3])


def fw_outdated(fw: str) -> bool:
    """True when the reader runs an ESPHome firmware older than the one in this PixxelSpool version."""
    return bool(fw) and "esphome" in fw and _fw_tuple(fw) < _fw_tuple(FW_LATEST)


def parse_scan(payload: dict) -> dict:
    """The tag dict for on_tag() from what the reader sent: {"uid": "A1B2C3D4", "blocks": {"1": "<32 hex>", ...}}.
    Raises ValueError for anything malformed."""
    uid_hex = str(payload.get("uid") or "").strip()
    if not re.fullmatch(r"(?:[0-9A-Fa-f]{2}){4,10}", uid_hex):
        raise BadScan("bad uid")
    uid = bytes.fromhex(uid_hex)
    raw = payload.get("blocks")
    if len(uid) != 4 or not raw:
        return plain_tag(uid)
    if not isinstance(raw, dict):
        raise BadScan("bad blocks")
    blocks = {}
    for k, v in raw.items():
        try:
            blk = int(k)
        except (TypeError, ValueError):
            raise BadScan("bad block number")
        if blk not in BLOCKS or not re.fullmatch(r"[0-9A-Fa-f]{32}", str(v)):
            raise BadScan(f"bad block {k}")
        blocks[blk] = bytes.fromhex(v)
    missing = [b for b in BLOCKS if b not in blocks]
    if missing:
        raise BadScan(f"blocks missing: {missing}")
    return decode(uid, blocks).to_dict()


def seen(reader: dict) -> None:
    st = _live.setdefault(reader["id"], {})
    was_online = online(reader["id"])
    st["last_seen"] = time.time()
    if not was_online:
        _on_change()


def online(rid: str) -> bool:
    return time.time() - _live.get(rid, {}).get("last_seen", 0) < ONLINE_SECONDS


def _watch() -> None:
    """#116: a reader that is unplugged or asleep sends nothing: notice it going offline and tell the open pages
    (otherwise they keep showing "online" and "charging" until something else changes)."""
    while True:
        time.sleep(5)
        try:
            gone = False
            for st in list(_live.values()):
                # an ordered update that never came back (reader asleep, or it never fetched the order)
                if st.get("ota_until") and time.time() > st["ota_until"]:
                    st.pop("ota_until", None)
                    if st.pop("ota_sent", None):
                        st["ota_result"] = ("failed", time.time())
                    gone = True
                seen_at = st.get("last_seen", 0)
                # told once per silence: a new hello or scan moves last_seen, so the next silence is told again
                if time.time() - seen_at >= ONLINE_SECONDS and st.get("off_told") != seen_at:
                    st["off_told"] = seen_at
                    st.pop("charging", None)
                    gone = True
            if gone:
                _on_change()
        except Exception:   # never let the watcher die
            pass


def start_watch() -> None:
    threading.Thread(target=_watch, daemon=True, name="wreader-watch").start()


# ---------------------------------------------------------------- list for the options page

def listing() -> dict:
    out = []
    for r in _load()["readers"]:
        st = _live.get(r["id"], {})
        fw = st.get("fw") or r.get("fw", "")
        on = online(r["id"])
        # #104: while it sleeps the last known value (also kept over a restart of PixxelSpool)
        bat = None if _no_battery(r) else st.get("battery") if on and st.get("battery") is not None else r.get("bat")
        out.append({"id": r["id"], "name": r["name"], "fw": fw, "hw": r.get("hw", ""),
                    "online": on, "last_seen": int(st["last_seen"]) if st.get("last_seen") else None,
                    "battery": bat, "battery_old": bat is not None and not (on and st.get("battery") is not None),
                    "charging": bool(st.get("charging")) and on and not _no_battery(r),
                    "rssi": st.get("rssi"), "sleep_min": sleep_minutes(r), "no_battery": _no_battery(r),
                    # gone quiet: asleep if it is set to sleep (also a reader on a power supply with a wake button),
                    # else really offline (unplugged, battery empty)
                    "asleep": not on and sleep_minutes(r) > 0,
                    "ip": r.get("ip", ""), "fw_update": fw_outdated(fw), "fw_ota": ota_capable(fw),
                    "updating": st.get("ota_until", 0) > time.time(), "nfc_missing": on and st.get("nfc") is False,
                    "nfc_shaky": on and st.get("nfc") is not False and st.get("shaky") is True,
                    # "waiting" until the reader picked the order up, then "installing" (since ota_sent)
                    "update_phase": ("installing" if st.get("ota_sent") else "waiting") if st.get("ota_until", 0) > time.time() else None,
                    "update_since": int(st.get("ota_sent") or st.get("ota_at") or 0) or None,
                    "update_result": st["ota_result"][0] if st.get("ota_result") and time.time() - st["ota_result"][1] < OTA_RESULT_SECONDS else None})
    return {"readers": out, "code_active": code_active(), "code_left": max(0, int(_code["until"] - time.time())) if code_active() else 0,
            # SIC-5: the last code was dropped after too many wrong tries (and no new one was made since)
            "code_burned": not code_active() and time.time() - _code.get("burned", 0) < CODE_SECONDS,
            "sleep_choices": list(SLEEP_CHOICES), "fw_latest": FW_LATEST}


def summary() -> dict:
    """For the status line: how many wireless readers are paired and online, lowest battery of the online ones."""
    rs = listing()["readers"]
    on = [r for r in rs if r["online"]]
    bats = [r["battery"] for r in on if r["battery"] is not None and not r["battery_old"]]
    # #104: no reader with a battery awake: the lowest last known value, shown greyed out
    old = [r["battery"] for r in rs if r["battery"] is not None]
    # last known battery, also of sleeping readers: a reader that went to sleep almost empty should still warn
    from . import settings
    limit = int(settings.load().get("reader_low_pct") or LOW_BATTERY)
    low = [{"id": r["id"], "name": r["name"], "battery": r["battery"]} for r in rs
           if r["battery"] is not None and r["battery"] <= limit and not r["charging"]]
    # #126: offline readers that are set to sleep are asleep, the others are really gone (unplugged)
    return {"paired": len(rs), "online": len(on), "asleep": sum(1 for r in rs if r["asleep"]),
            "offline": sum(1 for r in rs if not r["online"] and not r["asleep"]),
            "battery": min(bats) if bats else min(old) if old else None,
            "battery_old": not bats and bool(old), "charging": any(r["charging"] for r in on), "low": low,
            "nfc_missing": [r["name"] for r in on if r["nfc_missing"]],
            "nfc_shaky": [r["name"] for r in on if r["nfc_shaky"]],
            # beta.18: a newer firmware can be installed (shown under "Today"); not while an update runs
            "fw_update": [r["name"] for r in rs if r["fw_update"] and not r["updating"]]}


def rename(rid: str, name: str) -> None:
    with _lock:
        data = _load()
        r = next((r for r in data["readers"] if r["id"] == rid), None)
        if r is None:
            raise KeyError(rid)
        r["name"] = _clean_name(name, r["name"])
        _save(data)
    _on_change()


def remove(rid: str) -> None:
    with _lock:
        data = _load()
        data["readers"] = [r for r in data["readers"] if r["id"] != rid]
        _save(data)
        _live.pop(rid, None)
    _on_change()
