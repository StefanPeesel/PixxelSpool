"""App settings in data/settings.json, shared by all devices (browser-only preferences live in localStorage)."""
from __future__ import annotations

import copy
import functools
import json
import logging
import os
import re
import sqlite3
import threading
import time
from typing import Optional

from . import __version__, db

PATH = db.DATA_DIR / "settings.json"


# what the Home Assistant integration (pixxelspool-hacs) can offer; Options › Home Assistant switches each on or off
HA_ENTITIES = ("queue", "spools", "free_slots", "shopping", "used_today", "cost_today",
               "status", "progress", "time_left", "next_print", "current_spool", "ams_slots", "external_spools", "ready",
               "not_enough_filament", "start_next", "light",
               "pause_resume", "stop", "home", "bed", "speed",
               "event_print_finished", "event_print_failed", "event_queue_ready", "event_not_enough_filament",
               "event_spool_low", "event_spool_empty", "event_below_min")


DEFAULTS = {
    "cabinets": db.DEFAULT_CABINETS,
    # #174/beta.18: reserves, each on its own: [{"key", "code", "name", "areas", "dry", "cab"}]; "cab" = key of the storage
    # it belongs to (a spare compartment in that cabinet), "" = a place of its own (e.g. a box in the basement)
    "reserves": [],
    # letters in slot codes: {"res": reserve prefix, "back": back row, "front": front row}; fixed when the storage is
    # first saved (printed labels carry them). None: German (Ü/H/V) once set up, else by the chosen language
    "slot_letters": None,
    "app_version": "",        # the version that ran on this data last
    "tips_seen": [],          # one-time notes already shown (on any device), e.g. "reserves"
    "new_models_seen": [],    # printer models just out (NEW_MODELS in app.js) whose note "not tested yet" was shown
    "nopw_hint": {"n": 0, "at": 0},     # the bell note "no app password": how often shown (twice at most) and when last
    "low_remain_pct": 5,
    "tight_pct": 15,          # print check: "tight" when less than the need plus this many percent is left
    "ams_hum_max": 0,         # AMS humidity limit in % (0 = by the loaded material)
    "ams_hum_on": True,       # notice when an AMS is above that limit
    "reader_low_pct": 20,     # wireless reader: notice (and "Today") at or below this battery level (0 = no notice)
    "min_notice": True,       # notice when a color falls below its minimum stock
    "ask_empty": True,        # "Mark as empty" for one spool asks first ("Don't ask again" switches it off)
    "room_notice": True,      # #175: notice when CO₂ or fine dust in the room stay above their limit
    "return_min": 0,          # remind after this many minutes that a spool taken out of the AMS is not back yet (0 = off)
    "min_stock_all": 0,       # minimum spools for every color you own (0 = off); min_stock per color wins
    "backup_keep_days": 30,
    "ha_poll_seconds": 30,
    "dry_weeks_dry": 4,       # PETG/TPU/ABS … (dry zone): suggest drying after x weeks opened
    "dry_weeks_other": 12,    # PLA
    "dry_on": True,           # False: no drying hints at all (notices, spool details, storage view)
    "empty_spools": 0,        # empty Bambu spools available for refills
    "reader": "auto",         # auto | usb | pn532
    "pn532_bus": 1,
    "pn532_addr": 0x24,
    "scan_pause_ms": 500,     # the reader rests this long after a scan (no double read, no error beep)
    "log_detail": False,      # detailed log (DEBUG) for troubleshooting
    "log_rows": 5,            # entries in the history card of the storage view
    "pn532_port": "",         # serial port of a USB PN532 ("" = find it), e.g. COM3 or /dev/ttyUSB0
    "setup_done": False,      # setup wizard finished
    "lang": "",               # UI language: de | en | es ("" = not chosen yet: follow the browser, fall back to English)
    "ha_on": True,            # Home Assistant on/off, credentials are kept
    "climate": {},            # per cabinet: {"temp": entity_id, "hum": entity_id, "max_hum": 50}
    "ha_off": ["external_spools"],   # entities the Home Assistant integration leaves out (keys of HA_ENTITIES)
    "plugs": {},              # a plug of Home Assistant per printer: {printer id: "switch.…"}
    "room": {},               # #175: room air sensors {"temp", "hum", "co2", "pm25", "air": entity_id, "co2_max": 1000, "pm25_max": 25}
    "camera": "off",          # camera in the printer card: off | eco (1 fps) | smooth (5 fps) | max (all frames)
    "update_check": True,
    "show_discontinued": False,   # catalog: also show colours Bambu Lab no longer sells
    "hms_quiet": False,       # #110: also show printer codes without a text that are only "common"/"info"
    "fit_warn": True,
    "queue_hide": False,      # print queue hidden while the advanced control is off (it shows again with it)
    "show_reach": True,       # beta.19: "Lasts about …" for a color from the recent usage (spool card, shopping list)
    "color_order": "hue",     # colors within a line on the levels: "hue" (light to dark, around the wheel) or "number" (Bambu no.)
    "ams_frees": False,       # spools in the AMS give their storage slot free; back out of the AMS they get a slot proposed
    "containers": [],         # cans, boxes, vacuum bags: see clean_containers()
    "space_warn": True,       # beta.18: after an order, say when the storage has too few free slots for the new colors
    # #172: Bambu Lab volume discount while a sale runs: steps (from n spools pct %), counted per line or over all lines, lines without discount
    "bulk": {"on": False, "per": "all", "tiers": [{"n": 4, "pct": 25}, {"n": 6, "pct": 35}, {"n": 10, "pct": 43}, {"n": 14, "pct": 47}], "skip": [], "add": []},
    # #173: which hints the "Today" bar shows ({hint id: on/off}; missing = its default)
    "today": {},         # which hints the "Today" box shows (hint id -> on/off)
    "ams_view": "printer",    # AMS in the printer card ("printer") or in its own card ("card")
    "show_ext": True,
    "lan_control": False,     # advanced control of printers in LAN-only mode with developer mode (re-read AMS slots …)         # external spool holders in the printer card (a spool assigned there shows anyway)
    "job_done_h": 12,         # printer card: hide a finished/cancelled print after this many hours (0 = until the next print)
    "archive": True,          # keep the print files of prints, to print them again or download them (archive.py)
    "archive_gb": 5,          # room for them; the files printed longest ago go first
    "archive_backup": False,  # Home Assistant app: the print files also go into Home Assistant's backups
    "update_channel": "off",  # "off" = stable only, "beta" = also beta and rc, "alpha" = also alpha
    "pre_auto": False,        # the channel was set once automatically because a pre-release is installed
    "auto_security": True,    # Pi: install security releases by itself (daily check, rollback if it does not start)
    "spool_g_default": 250,   # empty Bambu spool weight for weighing; other brands set their own
    "currency": "€",
    "date_fmt": "auto",       # auto (by language) | dmy. | dmy/ | dmy- | mdy/ | ymd-
    "time_fmt": "auto",       # auto (by language) | 24 | 12
    "country": "",            # ISO code of the country ("" = not chosen yet); suggests the values below, each can be changed
    "store": "eu",            # Bambu Lab store for shop links: us ca eu uk au jp kr asia mx
    "weight_unit": "g",       # g (g/kg) | oz (oz/lb); only shown and typed in like that, stored in grams
    "temp_unit": "c",         # c | f; stored in °C
    "decimal": "auto",        # auto (by language) | , | .
    "paper": "a4",            # paper of the label sheets: a4 | letter
    "shop_list": [],          # colors put on the shopping list by hand: [{"id": product id, "since": "YYYY-MM-DD HH:MM:SS", "qty": n, "state": "cart"|"ordered"|"soldout", "refill": true}]
    "orders": [],             # #64: shop orders: date, items with prices, shipping, credits used / earned
    "credits": 0,             # #64: Bambu Lab credits you have (100 credits = 1 €)
    "credits_used_before": 0, # credits redeemed in orders that are not recorded here
    "parcels": [],            # #71: parcels of an order: [{"id", "order", "carrier", "tracking", "date"}]; shop_list entries point to one
    "min_stock": {},          # minimum number of spools per color: {"product id": n}; below it the color goes on the shopping list
    "shop_prices": "",        # date of the Bambu shop prices filled in as standard prices ("" = not yet)
    "donate_use_min": 0,      # minutes the app was open and visible (counted until the donation note was shown)
    "donate_done": False,     # donation note shown (keys renamed in 1.1.0-beta.2, so it comes once more)
}
DONATE_AFTER_MIN = 120        # the donation note appears once after two hours of use
_lock = threading.RLock()      # held while settings are read, changed and written again (see changes())
_log = logging.getLogger("settings")


def changes(fn):
    """For functions that read the settings, change them and save them: one after another, so that two devices saving at
    the same moment don't undo each other (an order just recorded was gone). With a database connection the write lock
    of the database comes first, always in this order: nobody waits for the other."""
    @functools.wraps(fn)
    def run(*a, **kw):
        conn = a[0] if a and isinstance(a[0], sqlite3.Connection) else None
        if conn is not None and not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        with _lock:
            return fn(*a, **kw)
    return run


def _store(cur: dict) -> None:
    """Write the settings in one step: a power cut while saving must never leave half a file (the storages, orders and
    credits live here), and another thread never reads one."""
    PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATH.with_name("settings.json.tmp")
    # readable for this user only, like the other files in there (orders and prices are nobody else's business)
    with open(os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        f.write(json.dumps(cur, ensure_ascii=False, indent=2))
        f.flush()
        os.fsync(f.fileno())
    for n in range(20):
        try:
            os.replace(tmp, PATH)
            return
        except PermissionError:         # Windows: another thread is reading the file right now
            if n == 19:
                raise
            time.sleep(0.02)


def _read() -> dict:
    """The stored settings. A damaged file (older versions could leave one after a power cut) is replaced by the newest
    copy kept with the backups, instead of starting with an empty storage."""
    for n in range(20):
        try:
            text = PATH.read_text(encoding="utf-8")
            break
        except FileNotFoundError:
            return {}
        except UnicodeDecodeError:
            text = ""
            break
        except PermissionError:         # Windows: the file is being replaced, or a virus scanner holds it for a moment.
            if n == 19:                 # Never go on as if there were no settings: the next save would write them empty
                raise
            time.sleep(0.02)
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            return data
    except ValueError:
        pass
    for p in sorted((db.DATA_DIR / "backups").glob("inventory-*-settings.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and data:
            _log.warning("settings.json is damaged, using the copy from %s", p.name)
            try:
                os.replace(PATH, PATH.with_name("settings.damaged.json"))
                _store(data)
            except OSError as e:
                _log.warning("settings.json not repaired: %s", e)
            return data
    _log.warning("settings.json is damaged and there is no copy of it")
    return {}


def _bad(what: str) -> ValueError:
    """Only for the log: the page shows "The settings in the backup are damaged"."""
    return ValueError(what)


def check(blob: bytes) -> dict:
    """The settings of a backup, looked through before they replace anything: PixxelSpool would not start any more with
    storages it can't read. Raises ValueError when they are unusable; a single odd value falls back to its default."""
    data = json.loads(blob)
    if not isinstance(data, dict):
        raise _bad("settings")
    number = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    for k, dflt in DEFAULTS.items():
        v = data.get(k)
        if v is None or dflt is None or type(v) is type(dflt) or number(v) and number(dflt):
            continue
        if isinstance(dflt, (list, dict)):
            raise _bad(k)
        data.pop(k)
    for k in ("cabinets", "reserves", "orders", "shop_list", "parcels", "containers"):
        if not all(isinstance(x, dict) for x in data.get(k) or []):
            raise _bad(k)
    for c in list(data.get("cabinets") or []) + list(data.get("reserves") or []):
        if not re.fullmatch(r"[^\W\d_]{1,6}", str(c.get("code") or "")) or not re.fullmatch(r"[\w-]{1,24}", str(c.get("key") or "")):
            raise _bad("storage code")
        for k, hi in (("rows", 100), ("per_row", 100), ("areas", 100), ("shelves", 100)):
            if k in c and not (isinstance(c[k], int) and 0 <= c[k] <= hi):
                raise _bad(k)
    if any(not isinstance(c.get("rows"), int) or not isinstance(c.get("per_row"), int) for c in data.get("cabinets") or []):
        raise _bad("storage size")
    if "cabinets" in data and not data["cabinets"]:
        raise _bad("cabinets")
    if any(not str(e.get("id", "")).isdigit() for e in data.get("shop_list") or []):
        raise _bad("shop_list")
    if "containers" in data:
        data["containers"] = clean_containers(data["containers"])
    if data.get("min_stock"):
        data["min_stock"] = {k: v for k, v in data["min_stock"].items() if str(k).isdigit() and isinstance(v, int)}
    let = data.get("slot_letters")
    if let and not all(re.fullmatch(r"[^\W\d_]{1,2}", str(x)) for x in let.values()):
        data.pop("slot_letters")
    return data


def restore(blob: bytes) -> None:
    """Take over the settings file of a backup."""
    data = check(blob)
    with _lock:
        _store(data)


def note_version(version: str) -> None:
    """Remember which version ran on this data last (main.startup backs up before another one touches it)."""
    with _lock:
        cur = load()
        if cur.get("app_version") != version:
            cur["app_version"] = version
            _store(cur)


def load() -> dict:
    """Settings merged over DEFAULTS (missing keys get their default)."""
    data = _read()
    out = copy.deepcopy(DEFAULTS)
    if "update_channel" not in data and data.get("update_pre"):
        data = {**data, "update_channel": "alpha"}      # before beta.1 the switch offered alpha and beta together
    for k, v in data.items():
        if k in out and k not in ("climate", "min_stock", "today", "room", "plugs") and isinstance(out[k], dict) and isinstance(v, dict):
            out[k].update({kk: vv for kk, vv in v.items() if kk in out[k]})
        elif k in out:
            out[k] = v
    # running an alpha/beta/rc: the channel starts at that stage (once; changing it afterwards sticks)
    if not out["pre_auto"] and re.search(r"-(alpha|beta|rc)\b", __version__):
        out["update_channel"] = "alpha" if "-alpha" in __version__ else "beta"
        out["pre_auto"] = True
    if out["update_channel"] not in ("off", "beta", "alpha"):
        out["update_channel"] = "off"
    _migrate_mats(out)
    return out


UNITS = ("rod", "level", "box")
# Ü (Überlauf), H (hinten), V (vorne) mean nothing outside German. "RE" is not a valid storage code then, the
# reserve slots (RE-S1) would start like the slots of such a storage (RE-1-1).
SLOT_LETTERS = {"de": {"res": "Ü", "back": "H", "front": "V"},
                "en": {"res": "RE", "back": "B", "front": "F"},
                "es": {"res": "RE", "back": "T", "front": "D"},
                "fr": {"res": "RE", "back": "A", "front": "D"},      # arrière / devant
                "nl": {"res": "RE", "back": "A", "front": "V"}}      # achter / voor
# each letter can also be picked on its own (Options › Set up storage); the front letter only names the front row
SLOT_CHOICES = {"res": ("Ü", "R", "RE", "RS"), "back": ("H", "B", "T", "R", "A"), "front": ("V", "F", "D")}


def clean_slot_letters(raw) -> dict:
    """Validate letters picked in the UI. Raises ValueError with a user-facing message."""
    if not isinstance(raw, dict):
        raise ValueError("Unknown letters")
    out = {k: str(raw.get(k) or "").strip().upper() for k in SLOT_CHOICES}
    if any(out[k] not in SLOT_CHOICES[k] for k in SLOT_CHOICES):
        raise ValueError("Unknown letters")
    if out["back"] == out["front"]:
        raise ValueError("The back and front row need different letters")
    return out


_LET_CACHE: list = [None, None]   # (mtime, size) of settings.json -> letters: slot labels ask for them per slot


def slot_letters(cfg: Optional[dict] = None) -> dict:
    """The letters of the slot codes: the saved ones; an installation set up before they existed keeps the German
    ones; a new one takes those of its language."""
    if not cfg:
        try:
            st = PATH.stat()
            key = (st.st_mtime_ns, st.st_size)
        except OSError:
            key = None
        if key and _LET_CACHE[0] == key:
            return dict(_LET_CACHE[1])
        out = _slot_letters_of(load())
        if key:
            _LET_CACHE[:] = [key, dict(out)]
        return dict(out)
    return _slot_letters_of(cfg)


def _slot_letters_of(cfg: dict) -> dict:
    saved = cfg.get("slot_letters")
    if isinstance(saved, dict) and all(isinstance(saved.get(k), str) and saved.get(k) for k in ("res", "back", "front")):
        return saved
    if cfg.get("setup_done"):
        return SLOT_LETTERS["de"]
    return SLOT_LETTERS.get(cfg.get("lang") if cfg.get("lang") in LANGS else "en")


def store_slot_letters(letters: dict) -> None:
    with _lock:
        cur = load()
        cur["slot_letters"] = dict(letters)
        _store(cur)


def fix_slot_letters() -> dict:
    """Store the letters for good (on saving the storage: from now on labels may be printed)."""
    with _lock:
        cur = load()
        if not (isinstance(cur.get("slot_letters"), dict) and cur["slot_letters"].get("res")):
            cur["slot_letters"] = dict(slot_letters(cur))
            _store(cur)
        return cur["slot_letters"]
LANGS = ("de", "en", "es", "fr", "nl")


# the 9 Bambu Lab online stores (shop links and label QR codes lead there)
STORES = ("us", "ca", "eu", "uk", "au", "jp", "kr", "asia", "mx")


def store_url(q: str) -> str:
    """Search page of the chosen Bambu Lab store."""
    from urllib.parse import quote
    st = load().get("store") or "eu"
    return f"https://{st if st in STORES else 'eu'}.store.bambulab.com/search?q=" + quote(q)


def decimal_sep() -> str:
    d = load().get("decimal")
    return d if d in (",", ".") else "." if lang() == "en" else ","


def unit_text(text: str) -> str:
    """A text with grams or °C (notices, history, push) in the units from the options: "850 g" -> "1.87 lb", "55 °C" -> "131 °F".
    Stored values stay in grams and °C; only what is shown changes."""
    cfg = load()
    oz, fahr = cfg.get("weight_unit") == "oz", cfg.get("temp_unit") == "f"
    if not (oz or fahr) or not isinstance(text, str):
        return text
    dec = decimal_sep()

    def num(v: float, d: int) -> str:
        return f"{v:.{d}f}".replace(".", dec)
    if oz:
        def w(m):
            g = float(m.group(1).replace(",", ".")) * (1000 if m.group(2) == "kg" else 1)
            o = g / 28.349523125
            return num(o / 16, 2) + " lb" if o >= 16 else num(o, 0 if not o else 2 if o < 1 else 1 if o < 10 else 0) + " oz"
        text = re.sub(r"(\d+(?:[.,]\d+)?)[ \u00a0]?(kg|g)\b", w, text)
    if fahr:
        f = lambda c: str(round(float(c) * 9 / 5 + 32))
        text = re.sub(r"(\d+(?:[.,]\d+)?)(?:[ \u00a0]?[–-][ \u00a0]?(\d+(?:[.,]\d+)?))?[ \u00a0]?°C",
                      lambda m: f(m.group(1).replace(",", ".")) + ("–" + f(m.group(2).replace(",", ".")) if m.group(2) else "") + " °F", text)
    return text


def lang(accept: str = "") -> str:
    """UI language: the saved choice, else the best match from the browser's Accept-Language header, else English."""
    saved = load().get("lang")
    if saved in LANGS:
        return saved
    for part in (accept or "").split(","):
        code = part.split(";")[0].strip().lower()[:2]
        if code in LANGS:
            return code
    return "en"


def clean_cabinets(raw, taken=()) -> list:
    """Validate the cabinet layout coming from the UI. Raises ValueError with a user-facing message.
    taken: keys in use until now – a new storage never gets one of them (a removed one's spools, locks, sensor)."""
    if not isinstance(raw, list) or not raw:
        raise ValueError("There must be at least one storage unit")
    if len(raw) > 12:
        raise ValueError("At most 12 storage units")
    out, keys = [], set()
    for c in raw:
        if not isinstance(c, dict):
            raise ValueError("Invalid storage data")
        if _clamp(c.get("rows"), 1, 26, 0) == 0 or _clamp(c.get("per_row"), 1, 40, 0) == 0:   # no shape chosen yet
            raise ValueError("Choose whether it is a cabinet, a rod or boxes")
        code = str(c.get("code") or "").strip().upper()
        if not re.fullmatch(r"[A-ZÄÖ]{1,3}", code):
            raise ValueError(f"Code “{code or '–'}”: please use 1–3 letters (e.g. L, R, KE)")
        if code == slot_letters()["res"]:
            raise ValueError(f"Code “{code}” is used for the reserves, please choose another one")
        key = str(c.get("key") or "").strip()
        if not re.fullmatch(r"[\w-]{1,24}", key) or key in keys:
            key = "K" + str(max([int(k[1:]) for k in keys | set(taken) if re.fullmatch(r"K\d+", k)] + [2]) + 1)
        keys.add(key)
        name = _clean_text(c.get("name"), code)
        rows, per_row = _clamp(c.get("rows"), 1, 26, 5), _clamp(c.get("per_row"), 1, 40, 5)
        levels = _levels(c.get("levels"), rows, per_row)
        if levels:
            per_row = max(levels)
            if len(set(levels)) == 1:   # every level the same again: plain "slots per level"
                levels = []
        out.append({
            "key": key, "code": code, "name": name,
            "label": str(c.get("label") or "").strip()[:24],
            "unit": c.get("unit") if c.get("unit") in UNITS else "rod",
            "rows": rows,
            "per_row": per_row,           # with "levels": the most slots of a level
            # slots per level when they differ (empty = every level has per_row)
            "levels": levels,
            # options of single slots, "row-position" -> off (removed; with gap: the numbers go on without it), dry (dry box),
            # mats (only these materials); with two rows per level they count for the front and the back slot, unless the
            # back slot has its own ("row-<100 + position>")
            "slot_opts": _slot_opts(c.get("slot_opts"), rows, levels or [per_row] * rows, str(c.get("depth")) == "2"),
            "numbering": "alpha" if c.get("numbering") == "alpha" else "num",
            "shelves": 0,       # beta.18: reserves are entries of their own ("reserves", "cab" = this storage)
            "dry": bool(c.get("dry")),     # "dry place": closed, desiccant or dehumidifier (drying clock half as fast)
            "mats": _mats(c.get("mats")),
            "lower_from": _clamp(c.get("lower_from"), 0, 26, 0),
            # show the part below the divider to the right of the upper part when the screen is wide enough
            "lower_beside": bool(c.get("lower_beside")),
            # #177: two rows per level (front and back), the back slots get a letter (S-1-3H, see SLOT_LETTERS)
            "depth": 2 if str(c.get("depth")) == "2" else 1,
            # several spools of one color get slots here (next to each other) instead of going to the reserve
            "multi": bool(c.get("multi")),
            # tidy up / new spools: every line starts on a level of its own (a level holds one line)
            "line_rows": bool(c.get("line_rows")),
            # every slot stays with the color that lies there, also when the spool is empty (db.slot_locks)
            "lock": bool(c.get("lock")),
        })
    codes = [c["code"] for c in out]
    if len(set(codes)) != len(codes):
        raise ValueError("Each code may only be used once")
    for a in codes:
        for b in codes:
            if a != b and b.startswith(a):
                raise ValueError(f"Codes “{a}” and “{b}” are too similar (one starts like the other)")
    names = [c["name"].lower() for c in out]
    if len(set(names)) != len(names):
        raise ValueError("Every storage unit needs its own name")
    return out


def _levels(v, rows: int, per_row: int) -> list:
    """Slots per level, one number per level (empty: not given)."""
    if not isinstance(v, list) or len(v) != rows:
        return []
    return [_clamp(x, 1, 40, per_row) for x in v]


def _slot_opts(v, rows: int, levels: list, deep: bool = False) -> dict:
    """Options of single slots: only slots that exist and only options that are set. A back slot (deep) is only stored
    when it differs from the front slot, also when it has no options at all."""
    out, back = {}, {}
    if not isinstance(v, dict):
        return out
    for k, o in v.items():
        m = re.fullmatch(r"(\d+)-(\d+)", str(k))
        if not m or not isinstance(o, dict):
            continue
        r, p = int(m.group(1)), int(m.group(2))
        behind = p > db.BACK
        if not (1 <= r <= rows and 1 <= (p - db.BACK if behind else p) <= levels[r - 1]) or (behind and not deep):
            continue
        x = {}
        if o.get("off"):
            x["off"] = True
            if o.get("gap"):
                x["gap"] = True
        if o.get("dry"):
            x["dry"] = True
        if _mats(o.get("mats")):
            x["mats"] = _mats(o.get("mats"))
        if behind:
            back[f"{r}-{p}"] = x
        elif x:
            out[f"{r}-{p}"] = x
    for k, x in back.items():
        r, p = map(int, k.split("-"))
        if x != out.get(f"{r}-{p - db.BACK}", {}):
            out[k] = x
    return out


def _mats(v) -> list:
    """What goes into a storage: material groups (db.MAT_GROUPS), empty = everything."""
    if not isinstance(v, list):
        return []
    out = [g for g in db.MAT_GROUPS if g in v]
    return [] if len(out) == len(db.MAT_GROUPS) else out


def _migrate_mats(out: dict) -> None:
    """beta: the dry zone becomes "what goes in here": a storage with the dry zone takes the moisture-sensitive
    materials, one without it PLA if there is a dry zone besides, else everything. The dry switch stays as "dry place"."""
    cabs, res = out.get("cabinets") or [], out.get("reserves") or []
    if all("mats" in c for c in cabs) and all("mats" in r for r in res):
        return
    any_dry = any(c.get("dry") for c in cabs)
    for c in list(cabs) + list(res):
        if "mats" not in c:
            c["mats"] = list(db.SENSITIVE) if c.get("dry") else (["PLA"] if any_dry and c in cabs else [])


def clean_containers(raw) -> list:
    """Cans, boxes and vacuum bags (Options › Set up storage): kind, name, how many, spools per container, desiccant,
    reminder to check the desiccant every x weeks (0 = none) and when it was last checked."""
    out, ids = [], set()
    for c in raw if isinstance(raw, list) else []:
        if not isinstance(c, dict) or len(out) >= 20:
            continue
        cid = str(c.get("id") or "")
        if not re.fullmatch(r"c\d{1,4}", cid) or cid in ids:
            cid = "c" + str(max([int(x[1:]) for x in ids] + [int(str(x.get("id"))[1:]) for x in raw if isinstance(x, dict) and re.fullmatch(r"c\d{1,4}", str(x.get("id") or ""))] + [0]) + 1)
        ids.add(cid)
        kind = c.get("kind") if c.get("kind") in ("can", "box", "vacuum") else "can"
        checked = str(c.get("checked_at") or "")[:10]
        out.append({"id": cid, "kind": kind, "name": _clean_text(c.get("name"), "")[:24],
                    "count": _clamp(c.get("count"), 1, 99, 1), "per": _clamp(c.get("per"), 1, 20, 1),
                    "desiccant": bool(c.get("desiccant")) and kind != "vacuum",
                    "check_weeks": _clamp(c.get("check_weeks"), 0, 52, 0) if kind != "vacuum" else 0,
                    "checked_at": checked if re.fullmatch(r"\d{4}-\d{2}-\d{2}", checked) else ""})
    return out


def clean_reserves(raw, cabs: list, taken=()) -> list:
    """#174/beta.18: validate the reserves. A reserve belongs to a storage ("cab") or stands on its own. Its slot codes
    are Ü-<code><n> (RE-… in English and Spanish), so the codes only have to differ among the reserves. Raises ValueError with a user-facing message."""
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > 12:
        raise ValueError("At most 12 reserves")
    out, keys, cab_keys = [], {c["key"] for c in cabs}, {c["key"] for c in cabs}
    for c in raw:
        if not isinstance(c, dict):
            raise ValueError("Invalid storage data")
        code = str(c.get("code") or "").strip().upper()
        if not re.fullmatch(r"[A-ZÄÖ]{1,3}", code):
            raise ValueError(f"Code “{code or '–'}”: please use 1–3 letters (e.g. L, R, KE)")
        key = str(c.get("key") or "").strip()
        if not re.fullmatch(r"U\d+", key) or key in keys:
            key = "U" + str(max([int(k[1:]) for k in keys | set(taken) if re.fullmatch(r"U\d+", k)] + [0]) + 1)
        keys.add(key)
        out.append({"key": key, "code": code, "name": _clean_text(c.get("name"), code),
                    "areas": _clamp(c.get("areas"), 1, 99, 1), "dry": bool(c.get("dry")), "mats": _mats(c.get("mats")),
                    # also takes colors not printed for RARE_DAYS when the storage is full (idea with mohoel)
                    "rare": bool(c.get("rare")),
                    "rare_months": _clamp(c.get("rare_months"), 1, 12, 3),
                    "cab": c.get("cab") if c.get("cab") in cab_keys else ""})
    # a reserve may carry the code of a storage unit (its slots are Ü-<code><n>, the storage's <code>-…)
    codes = [c["code"] for c in out]
    if len(set(codes)) != len(codes):
        raise ValueError("Each code may only be used once")
    # #181: no check whether one code starts like another: codes are letters and the area numbers follow, so Ü-A11
    # (reserve A, area 11) and Ü-AB1 (reserve AB, area 1) can't be mixed up
    names = [c["name"].lower() for c in cabs] + [c["name"].lower() for c in out]
    if len(set(names)) != len(names):
        raise ValueError("Every storage unit needs its own name")
    return out


def store_cabinets(cabs: list, reserves: Optional[list] = None) -> dict:
    with _lock:
        cur = load()
        cur["cabinets"] = cabs
        if reserves is not None:
            cur["reserves"] = reserves
        # the sensor of a removed storage goes too: a new one may get its key
        keys = {c["key"] for c in cabs} | {r["key"] for r in cur.get("reserves") or []}
        cur["climate"] = {k: v for k, v in (cur.get("climate") or {}).items() if k in keys}
        cur.pop("cab_names", None); cur.pop("cab_labels", None)
        _store(cur)
        return cur


def _clean_text(v, fallback: str, n: int = 24) -> str:
    v = str(v or "").strip()[:n]
    return v or fallback


def _clamp(v, lo: int, hi: int, fallback: int) -> int:
    try:
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return fallback


def save(patch: dict) -> dict:
    with _lock:
        cur = load()
        if "low_remain_pct" in patch:
            cur["low_remain_pct"] = _clamp(patch["low_remain_pct"], 0, 50, 5)
        for k, lo, hi, d in (("tight_pct", 0, 100, 15), ("ams_hum_max", 0, 90, 0), ("return_min", 0, 1440, 0), ("min_stock_all", 0, 9, 0),
                             ("reader_low_pct", 0, 50, 20)):
            if k in patch:
                cur[k] = _clamp(patch[k], lo, hi, d)
        if "backup_keep_days" in patch:
            cur["backup_keep_days"] = _clamp(patch["backup_keep_days"], 3, 365, 30)
        if "ha_poll_seconds" in patch:
            cur["ha_poll_seconds"] = _clamp(patch["ha_poll_seconds"], 10, 600, 30)
        if "dry_weeks_dry" in patch:
            cur["dry_weeks_dry"] = _clamp(patch["dry_weeks_dry"], 1, 104, 4)
        if "dry_weeks_other" in patch:
            cur["dry_weeks_other"] = _clamp(patch["dry_weeks_other"], 1, 104, 12)
        if "empty_spools" in patch:
            cur["empty_spools"] = _clamp(patch["empty_spools"], 0, 999, 0)
        if "empty_spools_delta" in patch:
            cur["empty_spools"] = _clamp(cur["empty_spools"] + int(patch["empty_spools_delta"]), 0, 999, 0)
        if patch.get("reader") in ("auto", "usb", "pn532"):
            cur["reader"] = patch["reader"]
        if "pn532_bus" in patch:
            cur["pn532_bus"] = _clamp(patch["pn532_bus"], 0, 20, 1)
        if "pn532_addr" in patch:
            cur["pn532_addr"] = _clamp(patch["pn532_addr"], 0x08, 0x77, 0x24)
        if "scan_pause_ms" in patch:
            cur["scan_pause_ms"] = _clamp(patch["scan_pause_ms"], 0, 5000, 500)
        if "log_rows" in patch:
            cur["log_rows"] = _clamp(patch["log_rows"], 1, 50, 5)
        if "pn532_port" in patch:
            port = str(patch["pn532_port"] or "").strip()[:64]
            cur["pn532_port"] = port if re.fullmatch(r"[\w./\\:-]*", port) else ""
        if patch.get("date_fmt") in ("auto", "dmy.", "dmy/", "dmy-", "mdy/", "ymd-"):
            cur["date_fmt"] = patch["date_fmt"]
        if str(patch.get("time_fmt")) in ("auto", "24", "12"):
            cur["time_fmt"] = str(patch["time_fmt"])
        if "country" in patch and re.fullmatch(r"[A-Z]{2}|", str(patch["country"] or "")):
            cur["country"] = str(patch["country"] or "")
        for k, ok in (("store", STORES), ("weight_unit", ("g", "oz")), ("temp_unit", ("c", "f")), ("decimal", ("auto", ",", ".")), ("paper", ("a4", "letter"))):
            if patch.get(k) in ok:
                cur[k] = patch[k]
        if patch.get("color_order") in ("hue", "number"):
            cur["color_order"] = patch["color_order"]
        if patch.get("ams_view") in ("printer", "card"):
            cur["ams_view"] = patch["ams_view"]
        if patch.get("update_channel") in ("off", "beta", "alpha"):
            cur["update_channel"] = patch["update_channel"]
        for k in ("show_ext", "lan_control", "ha_on", "update_check", "auto_security", "dry_on", "ams_hum_on", "min_notice", "room_notice", "log_detail", "show_discontinued", "hms_quiet", "fit_warn", "space_warn", "show_reach", "queue_hide", "ams_frees", "ask_empty", "archive", "archive_backup"):
            if k in patch:
                cur[k] = bool(patch[k])
        if isinstance(patch.get("bulk"), dict):
            b = patch["bulk"]
            tiers = []
            for t in b.get("tiers") or []:
                try:
                    n, pct = int(t.get("n")), float(str(t.get("pct")).replace(",", "."))
                except (TypeError, ValueError, AttributeError):
                    continue
                if 1 <= n <= 999 and 0 < pct < 100 and n not in [x["n"] for x in tiers]:
                    tiers.append({"n": n, "pct": round(pct, 1)})
            cur["bulk"] = {"on": bool(b.get("on")), "per": "all" if b.get("per") == "all" else "line",
                           "tiers": sorted(tiers, key=lambda x: x["n"])[:10],
                           "skip": [str(x)[:60] for x in b.get("skip") or [] if isinstance(x, str)][:200],
                           "add": [str(x)[:60] for x in b.get("add") or [] if isinstance(x, str)][:200]}
        if "currency" in patch:     # € $ £ CHF or any short symbol (kr, zł …)
            c = re.sub(r"\s+", " ", re.sub(r"[<>&\"'`\\]", "", str(patch["currency"] or ""))).strip()[:4]
            if c.upper() in ("EUR", "EURO"):
                c = "€"
            if c:
                cur["currency"] = c
        if "containers" in patch:
            cur["containers"] = clean_containers(patch["containers"])
        if isinstance(patch.get("new_models_seen"), list):
            cur["new_models_seen"] = sorted({str(m)[:20] for m in patch["new_models_seen"] if isinstance(m, str)})[:20]
        if isinstance(patch.get("nopw_hint"), dict):
            h = patch["nopw_hint"]
            cur["nopw_hint"] = {"n": _clamp(h.get("n", 0), 0, 9, 0), "at": max(0, int(h.get("at") or 0))}
        if isinstance(patch.get("tips_seen"), list):
            cur["tips_seen"] = [str(x)[:30] for x in patch["tips_seen"] if isinstance(x, str)][:50]
        if isinstance(patch.get("today"), dict):
            cur["today"] = {str(k)[:20]: bool(v) for k, v in patch["today"].items() if re.fullmatch(r"[a-z]{2,20}", str(k))}
        if isinstance(patch.get("climate"), dict):
            keys = {c["key"] for c in cur["cabinets"]}
            clean = {}
            for k, v in patch["climate"].items():
                if k in keys and isinstance(v, dict):
                    ent = lambda x: x if isinstance(x, str) and re.fullmatch(r"sensor\.[\w.]+", x or "") else ""
                    mx = _clamp(v.get("max_hum"), 10, 95, 50)
                    clean[k] = {"temp": ent(v.get("temp")), "hum": ent(v.get("hum")), "max_hum": mx,
                                # green range in the chart: up to ok_hum, yellow from there up to the warning limit
                                "ok_hum": _clamp(v.get("ok_hum"), 5, mx - 1, max(5, mx - 10))}
            cur["climate"] = clean
        if isinstance(patch.get("ha_off"), list):
            cur["ha_off"] = sorted({x for x in patch["ha_off"] if x in HA_ENTITIES})
        if isinstance(patch.get("plugs"), dict):
            cur["plugs"] = {str(k)[:20]: v for k, v in patch["plugs"].items()
                            if re.fullmatch(r"p\d{1,3}", str(k)) and isinstance(v, str) and re.fullmatch(r"switch\.[\w.]{1,120}", v)}
        if isinstance(patch.get("room"), dict):
            r = patch["room"]
            ent = lambda x: x if isinstance(x, str) and re.fullmatch(r"sensor\.[\w.]+", x or "") else ""
            cur["room"] = {**{k: ent(r.get(k)) for k in ("temp", "hum", "co2", "pm25", "air")},
                           "co2_max": _clamp(r.get("co2_max"), 400, 5000, 1000), "pm25_max": _clamp(r.get("pm25_max"), 1, 500, 25)}
        if str(patch.get("job_done_h")) in ("0", "1", "3", "6", "12", "24"):
            cur["job_done_h"] = int(patch["job_done_h"])
        if str(patch.get("archive_gb")) in ("1", "2", "5", "10", "20", "50"):
            cur["archive_gb"] = int(patch["archive_gb"])
        if patch.get("camera") in ("off", "eco", "smooth", "max"):
            cur["camera"] = patch["camera"]
        if patch.get("lang") in LANGS:
            cur["lang"] = patch["lang"]
        if "setup_done" in patch:
            cur["setup_done"] = bool(patch["setup_done"])
        if isinstance(patch.get("shop_prices"), str):
            cur["shop_prices"] = patch["shop_prices"][:16]
        if isinstance(patch.get("shop_list"), list):
            clean, seen = [], set()
            for e in patch["shop_list"]:
                try:
                    pid, since = int(e["id"]), str(e.get("since") or "")[:19]
                except (TypeError, ValueError, KeyError):
                    continue
                try:
                    qty = max(1, min(99, int(e.get("qty") or 1)))
                except (TypeError, ValueError):
                    qty = 1
                # state: "" = noted, "cart" = in the shop cart, "ordered" = on the way; refill = buy as refill
                state = e.get("state") if e.get("state") in ("cart", "ordered", "soldout") else ("cart" if e.get("cart") is True else "")
                # #69: a color can be on the list once not ordered yet and once per order
                key = (pid, str(e.get("order") or "")[:20] if state == "ordered" else None)
                if key not in seen and re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d", since):
                    seen.add(key)
                    # #64: price per spool from a recorded order (shipping and credits included) and the order's id
                    try:
                        price = round(float(e["price"]), 2) if e.get("price") is not None and 0 <= float(e["price"]) <= 10000 else None
                    except (TypeError, ValueError):
                        price = None
                    order = str(e.get("order") or "")[:20]
                    parcel = str(e.get("parcel") or "")[:20] if state == "ordered" else ""    # #71: shipped in this parcel
                    clean.append({"id": pid, "since": since, "qty": qty, **({"state": state} if state else {}), **({"parcel": parcel} if parcel else {}),
                                  **({"refill": True} if e.get("refill") is True else {}),
                                  **({"price": price} if price is not None else {}), **({"order": order} if order else {})})
            cur["shop_list"] = clean[:300]
        # #64: recorded shop orders (written by insights.record_order) and the Bambu Lab credits balance
        if isinstance(patch.get("orders"), list):
            def _order(o: dict) -> dict:     # numbers stay numbers (the page shows them), the rest stays as written
                o = dict(o)
                for k in ("total", "shipping", "credits_used", "credits_taken", "credits_earned"):
                    if k in o and not (isinstance(o[k], (int, float)) and not isinstance(o[k], bool) and abs(o[k]) < 1e7):
                        o.pop(k)
                if not isinstance(o.get("items", []), list):
                    o["items"] = []
                return o
            cur["orders"] = [_order(o) for o in patch["orders"] if isinstance(o, dict)][-100:]
        for k in ("credits", "credits_used_before"):
            if k in patch:
                cur[k] = _clamp(patch.get(k), 0, 10 ** 7, 0)
        if isinstance(patch.get("parcels"), list):
            cur["parcels"] = [{"id": str(x.get("id") or "")[:20], "order": str(x.get("order") or "")[:20],
                               "carrier": str(x.get("carrier") or "")[:20], "tracking": str(x.get("tracking") or "").strip()[:60],
                               "date": str(x.get("date") or "")[:10]} for x in patch["parcels"] if isinstance(x, dict) and x.get("id")][-100:]
        if isinstance(patch.get("min_stock"), dict):
            ms = {}
            for k, v in patch["min_stock"].items():
                try:
                    k, v = str(int(k)), int(v)
                except (TypeError, ValueError):
                    continue
                if 1 <= v <= 99:
                    ms[k] = v
            cur["min_stock"] = dict(list(ms.items())[:500])
        _store(cur)
        return cur


def count_use(minutes, ready: bool) -> dict:
    """Add minutes of use. Once two hours are reached and the browser is ready (no dialog open), the donation note is due, exactly once."""
    with _lock:
        cur = load()
        if cur.get("donate_done"):
            return {"done": True, "show": False}
        cur["donate_use_min"] = _clamp(cur.get("donate_use_min"), 0, 10 ** 6, 0) + _clamp(minutes, 0, 5, 0)
        show = bool(ready) and cur["donate_use_min"] >= DONATE_AFTER_MIN
        cur["donate_done"] = show
        _store(cur)
        return {"done": show, "show": show}
