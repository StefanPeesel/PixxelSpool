"""Notifications (the bell): collect events with history and read/unread state.

Texts are stored as an English template plus arguments ({0}, {1} …) and translated in the browser.
Every notification has a key; the same key is never reported twice. New notifications are also sent as push.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import date, datetime
from typing import Callable, Optional

from . import bambu, db, insights, push, settings

log = logging.getLogger(__name__)

KEEP_DAYS = 90
CHECK_EVERY = 30        # seconds
LATE_WAITS = (30, 120, 600)     # seconds before each attempt to read a print file after the print
MORNING = 8             # what went wrong at night is reported from this hour on
EVENING = 22            # no shopping hints after this hour
MIN_EVERY = 600         # seconds between two looks at the minimum stock
ROOM_MINUTES = 10       # the room air has to be bad for this long


def add(kind: str, key: str, title: str, args: Optional[list] = None, level: str = "info", link: str = "",
        push_too: bool = True) -> bool:
    """Store a new notification. Returns False if the key already exists. push_too=False: only in the bell."""
    with db.session() as conn:
        cur = conn.execute("INSERT OR IGNORE INTO notices (kind, key, level, title, args, link) VALUES (?, ?, ?, ?, ?, ?)",
                           (kind, key, level, title, json.dumps(args or [], ensure_ascii=False), link))
        new = cur.rowcount > 0
    if new and push_too:
        push.notify(kind, title, args, level, link, key)
    return new


def remember(kind: str, key: str, title: str, args: Optional[list] = None) -> bool:
    """DRU-9: note an event only to know it later (also after a restart), not shown in the bell. False if it was
    noted before."""
    with db.session() as conn:
        cur = conn.execute("INSERT OR IGNORE INTO notices (kind, key, title, args, read, hidden) VALUES (?, ?, ?, ?, 1, 1)",
                           (kind, key, title, json.dumps(args or [], ensure_ascii=False)))
        return cur.rowcount > 0


def listing(limit: int = 60) -> dict:
    with db.session() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM notices WHERE hidden = 0 ORDER BY id DESC LIMIT ?", (limit,))]
        unread = conn.execute("SELECT COUNT(*) FROM notices WHERE read = 0 AND hidden = 0").fetchone()[0]
    for r in rows:
        try:
            r["args"] = json.loads(r["args"] or "[]")
        except ValueError:
            r["args"] = []
    return {"unread": unread, "items": rows}


def unread() -> dict:
    with db.session() as conn:
        n = conn.execute("SELECT COUNT(*) FROM notices WHERE read = 0 AND hidden = 0").fetchone()[0]
        last = conn.execute("SELECT MAX(id) FROM notices WHERE hidden = 0").fetchone()[0] or 0
    return {"unread": n, "last": last}


def mark_read(ids: Optional[list] = None) -> None:
    with db.session() as conn:
        if ids:
            q = ",".join("?" * len(ids))
            conn.execute(f"UPDATE notices SET read = 1 WHERE id IN ({q})", [int(i) for i in ids])
        else:
            conn.execute("UPDATE notices SET read = 1 WHERE read = 0")


def hide(notice_id: int) -> None:
    """Hide one notification. Its key stays, so the same event does not come back."""
    with db.session() as conn:
        conn.execute("UPDATE notices SET read = 1, hidden = 1 WHERE id = ?", (notice_id,))


def clear() -> None:
    """Hide everything. Keys are remembered so nothing pops up again right away."""
    with db.session() as conn:
        conn.execute("UPDATE notices SET read = 1, hidden = 1")


def _stamp() -> str:
    return datetime.now().isoformat(timespec="seconds")


def ams_hum_limit(trays: list) -> int:
    """Highest good humidity for what is loaded in one AMS (the page has the same rule: amsHumLimit)."""
    lim = 50
    for t in trays:
        m = f"{t.get('type') or ''} {t.get('sub') or ''}".upper()
        lim = min(lim, 20 if re.search(r"\b(PA|PC|TPU|PVA|PPA)", m) else 30 if re.search(r"\b(PET|ABS|ASA|HIPS)", m) else 50)
    return lim


def _spool_name(sp: dict) -> str:
    return " ".join(x for x in (sp.get("line"), sp.get("name_de") or sp.get("color_name") or sp.get("name_en")) if x)


class Watcher(threading.Thread):
    """Background thread: checks printer, stock and cabinet climate periodically and creates notifications."""

    def __init__(self, get_printers: Callable, get_pname: Callable, get_ha: Callable, get_job: Callable,
                 on_new: Callable[[], None]):
        """get_printers() -> {id: BambuThread}; get_pname(id) -> printer name or "" with a single printer;
        get_job(id) -> filament check of that printer's job."""
        super().__init__(daemon=True, name="notices")
        self.get_printers, self.get_pname, self.get_ha, self.get_job, self.on_new = get_printers, get_pname, get_ha, get_job, on_new
        self._job_state: dict = {}
        self._job_start: dict = {}
        self._seats: dict = {}       # printer -> AMS slot -> the spools in it during the running print, see _seat()
        self._wake = threading.Event()
        self._last_daily = None
        self._fine: set = set()      # see _lasting()
        self._room_since: Optional[float] = None
        self._min_at = 0.0

    def run(self) -> None:
        while True:
            self._wake.clear()
            try:
                if self.check():
                    self.on_new()
            except Exception as e:  # never let the thread die
                log.warning("Notifications: %s", e)
            self._wake.wait(CHECK_EVERY)

    def check(self) -> bool:
        """Run all checks once. Returns True if any new notification was created."""
        new = False
        for pid, b in self.get_printers().items():
            new |= self._printer(pid, b)
            new |= self._job(pid)
        new |= self._climate()
        new |= self._returns()
        new |= self._ams_humidity()
        new |= self._reader_battery()
        new |= self._room()
        new |= self._min_stock()
        new |= self._dryer()
        new |= self._rollback()
        new |= self._offsite()
        new |= self._setup()
        today = date.today().isoformat()
        if self._last_daily != today or new:
            new |= self._stock()
            new |= self._update()
            self._last_daily = today
            with db.session() as conn:
                conn.execute("DELETE FROM notices WHERE ts < datetime('now', 'localtime', ?)", (f"-{KEEP_DAYS} days",))
        return new

    # --- printer: print finished / failed, error messages
    def _printer(self, pid: str, b) -> bool:
        if not b or b.state.get("status") != "connected":
            return False
        from . import bambu
        j = bambu.job(b.snapshot())
        from . import jobnames
        st, task, raw = j["state"], j["task"] or j["name"], j["name"]
        name = jobnames.shown(raw) or "Druck"     # #192: readable, or the name the user gave it
        pn = self.get_pname(pid)
        # with several printers the texts name the printer: "Print finished on {1}: {0}"
        on = (lambda tpl: tpl.replace(": {0}", " on {1}: {0}")) if pn else (lambda tpl: tpl)
        args = [name, pn] if pn else [name]
        new = False
        prev, self._job_state[pid] = self._job_state.get(pid), st
        if st in ("prepare", "slicing", "running") and prev not in ("prepare", "slicing", "running", "pause"):
            self._job_start[pid] = time.strftime("%Y-%m-%d %H:%M")
            self._seats.pop(pid, None)
        if st in ("prepare", "slicing", "running", "pause") or st in ("finish", "failed") and prev in ("prepare", "slicing", "running", "pause"):
            self._seat(pid, 100 if st == "finish" else j.get("progress") or 0)
        if task.startswith("local:"):
            # #189: a print started on the printer has no id of its own: its start tells two prints of one file apart
            # (statistics, and the notices "finished", "failed", "file not readable" of each print)
            task += "@" + self._job_start.get(pid, "")
        if prev is not None and prev != st:
            # only a print PixxelSpool saw running is booked: after a restart (e.g. an update) the printer still
            # reports the last finished job, which must not be booked a second time
            if st in ("finish", "failed") and prev in ("prepare", "slicing", "running", "pause"):
                self._record(pid, task, name, st, j.get("progress") or 0, raw)
            if st == "finish":
                new |= add("print", f"finish:{task}", on("Print finished: {0}"), args, "ok")
            elif st == "failed":
                new |= add("print", f"failed:{task}", on("Print failed: {0}"), args, "bad")
            elif st == "pause" and prev == "running":
                new |= add("print", f"pause:{task}:{int(j['progress'] or 0)}", on("Print paused: {0}"), args, "warn")
            # a separate check: it must not swallow the "failed" notice above
            if st in ("finish", "failed") and prev in ("prepare", "slicing", "running", "pause"):
                new |= self._queue_note(pid, task, pn)
        from . import hms
        snap = b.snapshot().get("print") or {}
        msgs = hms.decode(snap.get("hms"), snap.get("print_error"), getattr(b, "_serial", ""), settings.lang())
        for m in msgs:   # every message once per print
            if m["text"]:
                tpl, a = ("Printer error {0} ({2}): {1}", [m["code"], m["text"], pn]) if pn else ("Printer error {0}: {1}", [m["code"], m["text"]])
            else:
                tpl, a = ("Printer error {0} ({1}) – please check the printer", [m["code"], pn]) if pn \
                    else ("Printer error {0} – please check the printer", [m["code"]])
            new |= add("printer", f"hms:{task}:{m['ecode']}", tpl, a, m["level"], "url:" + m["url"])
        return new

    def _queue_note(self, pid: str, task: str, pn: str) -> bool:
        """The printer is free and the print queue has something for it: say what, to start it once the plate is
        cleared (never started by itself: something is still on the build plate)."""
        try:
            from . import main
            nxt = main.queue_next(pid)
        except Exception:
            return False
        if not nxt:
            return False
        from . import jobnames
        name = jobnames.shown(nxt.rsplit(".gcode.3mf", 1)[0].rsplit(".3mf", 1)[0]) or nxt
        if pn:
            return add("print", f"queue:{task}", "Next in the queue on {1}: {0} – clear the build plate, then start it", [name, pn], "info", "queue:")
        return add("print", f"queue:{task}", "Next in the queue: {0} – clear the build plate, then start it", [name], "info", "queue:")

    def _seat(self, pid: str, progress: float) -> None:
        """Remember which spool sits in which AMS slot while printing: a spool changed during the print only used its share."""
        now = time.strftime("%Y-%m-%d %H:%M:%S")
        with db.session() as conn:
            here = {r["ams_slot"]: r for r in conn.execute("SELECT id, ams_slot, ams_bound FROM spools WHERE ams_slot IS NOT NULL "
                                                           "AND (printer_id = ? OR printer_id IS NULL)", (pid,))}
        seats = self._seats.setdefault(pid, {})
        for slot, segs in seats.items():
            if (slot not in here or here[slot]["id"] != segs[-1]["spool_id"]) and not segs[-1].get("until"):
                segs[-1]["until"] = now
        for slot, r in here.items():
            segs = seats.setdefault(slot, [])
            if not segs or segs[-1]["spool_id"] != r["id"]:
                segs.append({"spool_id": r["id"], "from": progress if segs else 0, "at": now})
            if segs[-1].pop("until", None):
                segs[-1]["at"] = now          # the same spool is back
            if r["ams_bound"]:
                segs[-1]["bound"] = True

    @staticmethod
    def _shares(rows: list, end: float, seats: dict) -> list:
        """The amounts per slot, split over the spools that were in it one after the other. end: progress at the end."""
        out = []
        with db.session() as conn:
            for r in rows:
                segs = []
                for s in seats.get(r.get("slot")) or []:
                    # a wrong guess, corrected since: it never was in there, the spool after it was
                    wrong = conn.execute(
                        "SELECT 1 FROM events WHERE spool_id = ? AND action = 'from_ams' AND ts >= ? "
                        "AND (detail LIKE 'corrected%' OR detail = 'assignment undone')", (s["spool_id"], s["at"])).fetchone()
                    if segs and segs[-1].get("wrong"):
                        s = {**s, "from": segs.pop()["from"]}
                    segs.append({**s, "wrong": True} if wrong else s)
                segs = [s for s in segs if not s.get("wrong")]
                if not segs:
                    out.append(r)
                    continue
                segs[0] = {**segs[0], "from": 0}
                for s, stop in zip(segs, [x["from"] for x in segs[1:]] + [end]):
                    part = (stop - s["from"]) / end if end > 0 else float(s is segs[-1])
                    if part > 0 or len(segs) == 1:
                        out.append({**r, "spool_id": s["spool_id"], "grams": (r.get("grams") or 0) * (part if len(segs) > 1 else 1),
                                    "bound": s.get("bound"), "until": s.get("until")})
        return out

    def _record(self, pid: str, task: str, name: str, state: str, progress: float, raw: str = "") -> None:
        """Record the print with usage and cost for the statistics (amount per AMS slot from the print file).
        raw: the file name as the printer reports it; a project given to the running print (#192) is taken over."""
        from . import bambu, jobnames, stats
        try:
            jv = self.get_job(pid) or {}
            rows = [{"slot": r.get("slot"), "spool_id": (r.get("spool") or {}).get("id"), "grams": r.get("need_g")}
                    for r in jv.get("rows") or []]
            end = 100 if state == "finish" else progress or 0
            seats = self._seats.get(pid) or {}
            rows = self._shares(rows, end, seats)
            key = f"{task}|{date.today().isoformat()}"
            # "copy": the print file was not readable, the amounts come from an earlier print of the same file
            note = ("copy" if jv.get("from") else "") if rows else "file"
            with db.session() as conn:
                new = stats.record_print(conn, key, name, state, rows, progress, bambu.name_of(pid), note,
                                         raw, jobnames.get(raw).get("project", ""),
                                         getattr(self.get_printers().get(pid), "total_min", None))
            if new:
                self._link_archive(self.get_printers().get(pid), task.split("@", 1)[0] if task.startswith("local:") else task, key)
            if new and note in ("file", "copy"):
                # with the spools of this print: one put in or assigned after it has nothing to do with it
                threading.Thread(target=self._late, args=(pid, task, key, name, end, seats),
                                 daemon=True, name="late-print-file").start()
        except Exception as e:
            log.warning("Print not recorded for statistics: %s", e)

    @staticmethod
    def _link_archive(thread, task: str, key: str) -> None:
        """The recorded print (key) gets its file in the print archive, if the printer kept that of this job."""
        from . import archive
        arc = getattr(thread, "archived", None) or {}
        if arc.get("sha") and arc.get("task") == task and archive.on() and archive.path(arc["sha"]):
            with db.session() as conn:
                conn.execute("UPDATE prints SET archive = ?, plate = ? WHERE task = ?", (arc["sha"], arc["plate"], key))
            archive.touch(arc["sha"])

    def _late(self, pid: str, task: str, key: str, name: str, end: float, seats: dict) -> None:
        """A print recorded without amounts (or with those of an earlier print): read its file once more now that the
        printer is idle; tell only if that fails."""
        from . import stats
        raw_task = task.split("@", 1)[0] if task.startswith("local:") else task
        try:
            for wait in LATE_WAITS:
                time.sleep(wait)
                b = self.get_printers().get(pid)
                if not b or not b.read_late(raw_task):
                    continue
                self._link_archive(b, raw_task, key)
                jv = self.get_job(pid) or {}
                rows = self._shares([{"slot": r.get("slot"), "spool_id": None, "grams": r.get("need_g")} for r in jv.get("rows") or []], end, seats)
                if rows and (jv.get("task") or raw_task) == raw_task:
                    with db.session() as conn:
                        stats.fill_print(conn, key, rows, max(0.0, min(1.0, end / 100)))
                    return
        except Exception as e:
            log.warning("Print file read after the print: %s", e)
        with db.session() as conn:
            r = conn.execute("SELECT note FROM prints WHERE task = ?", (key,)).fetchone()
        if r and r["note"] == "file":      # not filled in by hand or removed meanwhile
            if add("print", f"nofile:{task}", "Print file of {0} could not be read: amounts unknown. "
                   "Add them in Statistics › Recent prints.", [name], "warn", "view:statsview"):
                self.on_new()

    # --- filament check for the running print
    def _job(self, pid: str) -> bool:
        jv = self.get_job(pid)
        if not jv or not jv.get("active"):
            return False
        new = False
        for r in jv.get("rows") or []:
            if r["state"] not in ("tight", "short"):
                continue
            sp = r.get("spool") or {}
            what = _spool_name(sp) or r.get("label") or r["slot"]
            tpl = "Not enough filament: {0} ({1})" if r["state"] == "short" else "Filament running low: {0} ({1})"
            spare = r.get("spare")
            if spare:
                tpl += " – spare is at {2}"
            where = f"{jv['printer_name']} · {r['slot']}" if jv.get("printer_name") else r["slot"]
            new |= add("job", f"job:{pid}:{jv.get('name')}:{r['slot']}:{r['state']}", tpl,
                       [what, where, (spare or {}).get("slot_id", "")], "bad" if r["state"] == "short" else "warn",
                       f"spool:{sp['id']}" if sp.get("id") else "")
        return new

    # --- cabinet climate (Home Assistant)
    def _climate(self) -> bool:
        ha = self.get_ha()
        cl = (ha.state.get("climate") if ha else None) or {}
        if not cl:
            return False
        cabs = {c["key"]: c["name"] for c in settings.load().get("cabinets") or []}
        today = date.today().isoformat()
        new = False
        for key, v in cl.items():
            if v.get("hum") is not None and v["hum"] >= v.get("max_hum", 50):
                new |= add("climate", f"hum:{key}:{today}", "Cabinet {0}: humidity {1} % (limit {2} %)",
                           [cabs.get(key, key), round(v["hum"]), v.get("max_hum", 50)], "warn", "view:storage")
        return new

    # --- spool taken out of the AMS and not put back after a while (settings.return_min, off by default)
    def _returns(self) -> bool:
        mins = int(settings.load().get("return_min") or 0)
        if not mins:
            return False
        new = False
        with db.session() as conn:
            rows = [dict(r) for r in conn.execute(
                "SELECT s.id, MAX(e.ts) AS since FROM spools s JOIN events e ON e.spool_id = s.id AND e.action = 'from_ams' "
                "WHERE s.needs_return = 1 AND s.ams_slot IS NULL GROUP BY s.id "
                "HAVING MAX(e.ts) < datetime('now', 'localtime', ?)", (f"-{mins} minutes",))]
            sps = {r["id"]: dict(conn.execute(insights.SPOOL_SELECT + " WHERE s.id = ?", (r["id"],)).fetchone()) for r in rows}
        for r in rows:
            sp = sps[r["id"]]
            new |= add("removed", f"ret:{sp['id']}:{r['since']}", "Not put back yet: {0} belongs on slot {1}",
                       [_spool_name(sp), sp.get("slot_id") or "–"], "info", f"spool:{sp['id']}")
        return new

    # something that lasts (too humid, battery low …): reported when it starts, again only after `days`, and at once when
    # it was fine in between. `ok` tells the two apart, so a value that hovers around the limit does not report each time.
    def _lasting(self, prefix: str, bad: bool, ok: bool, days: float) -> bool:
        if ok:
            self._fine.add(prefix)
        if not bad:
            return False
        if prefix not in self._fine:
            with db.session() as conn:
                if conn.execute("SELECT 1 FROM notices WHERE substr(key, 1, ?) = ? AND ts > datetime('now', 'localtime', ?)",
                                (len(prefix) + 1, prefix + ":", f"-{int(days * 1440)} minutes")).fetchone():
                    return False
        self._fine.discard(prefix)
        return True

    # --- AMS humidity above the limit: from the options, or by the loaded material (settings.ams_hum_max = 0)
    def _ams_humidity(self) -> bool:
        st = settings.load()
        if not st.get("ams_hum_on", True):
            return False
        new, fixed = False, int(st.get("ams_hum_max") or 0)
        printers = self.get_printers()
        for pid, b in printers.items():
            if not b or b.state.get("status") != "connected":
                continue
            units: dict = {}
            for t in b.state.get("trays") or []:
                if t.get("ams"):
                    units.setdefault(str(t.get("name") or "").split(" · ")[0], []).append(t)
            for unit, ts in units.items():
                hum = next((t["humidity"] for t in ts if isinstance(t.get("humidity"), (int, float))), None)
                if hum is None:
                    continue
                lim = fixed or ams_hum_limit(ts)
                if self._lasting(f"amshum:{pid}:{unit}", hum > lim, hum < lim - 2, 7):
                    many = len(printers) > 1     # two printers: say which one
                    new |= add("climate", f"amshum:{pid}:{unit}:{_stamp()}", "{2}, {3}: humidity {0} % (limit {1} %) – check the desiccant"
                               if many else "{3}: humidity {0} % (limit {1} %) – check the desiccant",
                               [round(hum), lim, bambu.name_of(pid), unit], "warn", "view:printerview")
        return new

    # --- wireless reader: battery at or below the limit from the options
    def _reader_battery(self) -> bool:
        lim = int(settings.load().get("reader_low_pct") or 0)
        if not lim:
            return False
        from . import wireless_reader
        new = False
        for r in wireless_reader.listing()["readers"]:
            bat = r["battery"]
            if bat is not None and self._lasting(f"wrbat:{r['id']}", bat <= lim and not r["charging"], bat > lim + 10 or r["charging"], 14):
                new |= add("reader", f"wrbat:{r['id']}:{_stamp()}", "Reader battery low: {0} ({1} %)", [r["name"], bat], "warn", "opt:readertool")
        return new

    # --- #175: CO₂ or fine dust in the room above the limit for ROOM_MINUTES (a short peak says nothing)
    def _room(self) -> bool:
        ha = self.get_ha()
        r = (ha.state.get("room") if ha else None) or {}
        if not settings.load().get("room_notice", True) or not r:
            self._room_since = None
            return False
        co2, pm, co2_max, pm_max = r.get("co2"), r.get("pm25"), r.get("co2_max", 1000), r.get("pm25_max", 25)
        over = [x for x in (f"CO₂ {round(co2)} ppm" if co2 is not None and co2 > co2_max else "",
                            f"PM2.5 {round(pm)} µg/m³" if pm is not None and pm > pm_max else "") if x]
        if not over:
            self._room_since = None
        elif self._room_since is None:
            self._room_since = time.time()
        long_enough = bool(over) and time.time() - self._room_since >= ROOM_MINUTES * 60
        fine = (co2 is None or co2 < co2_max * .9) and (pm is None or pm < pm_max * .9)
        if not self._lasting("room", long_enough, fine, .25):
            return False
        return add("room", f"room:{_stamp()}", "Air the room: {0}", [" · ".join(over)], "warn", "view:storage")

    # --- colors below their minimum stock that are not on the shopping list yet: once until there is a new spool of the color
    def _min_stock(self) -> bool:
        if not settings.load().get("min_notice", True) or not MORNING <= datetime.now().hour < EVENING \
                or time.time() - self._min_at < MIN_EVERY:
            return False
        self._min_at = time.time()
        fresh = []
        with db.session() as conn:
            for p in insights.all_insights(conn)["shopping"]["below_min"]:
                last = conn.execute("SELECT MAX(id) FROM spools WHERE product_id = ?", (p["id"],)).fetchone()[0] or 0
                key = f"min:{p['id']}:{last}:{p['want']}"
                if conn.execute("INSERT OR IGNORE INTO notices (kind, key, level, title, args, read, hidden) "
                                "VALUES ('minstock', ?, 'info', '', '[]', 1, 1)", (key,)).rowcount:     # remembered without an entry of its own
                    fresh.append(p)
        if not fresh:
            return False
        names = ", ".join(_spool_name(p) for p in fresh[:3]) + (" …" if len(fresh) > 3 else "")
        return add("minstock", f"mingrp:{_stamp()}", "Below the minimum stock: {0}" if len(fresh) == 1 else "{1} colors below the minimum stock: {0}",
                   [names, len(fresh)], "warn", "shop:")

    # F: the time in the dryer is over
    def _dryer(self) -> bool:
        with db.session() as conn:
            done = insights.dryer_done(conn)
        new = False
        for sp in done:
            new |= add("dry", f"dryerdone:{sp['id']}:{sp['dryer_until']}", "Drying finished: {0}", [_spool_name(sp)], "ok", f"spool:{sp['id']}",
                       push_too=False)   # no immediate action needed, so only in the bell
        return new

    # --- stock: spools almost empty, drying recommended (once per spool)
    def _stock(self) -> bool:
        st = settings.load()
        with db.session() as conn:
            low = insights.shopping(conn, st)["low"]
            dry = insights.drying(conn, st)
        new = False
        # E: check the desiccant of cans and boxes every x weeks (only in the bell and under Today, never as push)
        for c in st.get("containers") or []:
            if c.get("check_weeks"):
                last = c.get("checked_at") or ""
                due = not last or (date.today() - date.fromisoformat(last)).days >= c["check_weeks"] * 7
                if due:
                    new |= add("care", f"desiccant:{c['id']}:{last}", "Check the desiccant: {0}", [c.get("name") or {"can": "Can", "box": "Dry box"}.get(c["kind"], "Can")], "info", "opt:layouttool")
        for sp in low:
            new |= add("stock", f"low:{sp['id']}", "Spool almost empty: {0} ({1} %), no spare in storage",
                       [_spool_name(sp), round(sp["remain_pct"])], "warn", f"spool:{sp['id']}")
        fresh = [sp for sp in dry if not _exists(f"dry:{sp['id']}:{sp.get('dried_at') or sp.get('opened_at')}")]
        if fresh:
            for sp in fresh:
                with db.session() as conn:   # remember the key without showing a separate entry
                    conn.execute("INSERT OR IGNORE INTO notices (kind, key, level, title, args, read, hidden) "
                                 "VALUES ('dry', ?, 'info', '', '[]', 1, 1)", (f"dry:{sp['id']}:{sp.get('dried_at') or sp.get('opened_at')}",))
            names = ", ".join(_spool_name(sp) for sp in fresh[:3]) + (" …" if len(fresh) > 3 else "")
            new |= add("dry", f"drygrp:{date.today().isoformat()}:{fresh[0]['id']}",
                       "Drying recommended: {0}" if len(fresh) == 1 else "Drying recommended for {1} spools: {0}",
                       # #191: a tap opens the spool; several: the list "Drying recommended" in the storage
                       [names, len(fresh)], "info", f"spool:{fresh[0]['id']}" if len(fresh) == 1 else "dry:")
        return new


    # --- new version on GitHub (once a day, can be switched off); security releases install themselves on the Pi
    def _update(self) -> bool:
        if not settings.load().get("update_check", True):
            return False
        from . import host, updater
        if host.KIND == "haapp":      # Home Assistant shows app updates itself, once the app repository has them
            return False
        info = updater.check()
        if not info.get("available"):
            return False
        sec = info.get("security")
        if sec and host.KIND == "pi":
            try:
                if updater.auto_security(host.restart if host.can_restart() else None):
                    return add("update", f"autoupd:{sec}", "Installing security update {0} automatically …", [sec],
                               "info", "opt:updatetool")
            except ValueError as e:
                log.warning("Automatic security update: %s", e)
        if sec:
            return add("update", f"secupdate:{sec}", "Security update available: PixxelSpool {0}. Please install it soon.",
                       [info["latest"]], "warn", "opt:updatetool")
        return add("update", f"update:{info['latest']}", "Update available: PixxelSpool {0}", [info["latest"]],
                   "info", "opt:updatetool")

    # --- a new version needs a new system step from install.sh (host.SETUP_LEVEL)
    def _setup(self) -> bool:
        from . import host
        if host.KIND != "pi" or host.setup_level() >= host.SETUP_LEVEL:
            return False
        return add("update", f"setup:{host.SETUP_LEVEL}",
                   "Please refresh the setup once: run ./install.sh again in the PixxelSpool folder on the Pi.", [],
                   "warn", "opt:updatetool")

    # --- the nightly network backup failed: once, and again every week while it keeps failing. It runs at night, so
    # the message waits for the morning
    def _offsite(self) -> bool:
        from . import offsite
        f = offsite.failed()
        if not f or datetime.now().hour < MORNING:
            return False
        try:
            days = (datetime.fromisoformat(f["ts"]) - datetime.fromisoformat(f["since"])).days
        except (KeyError, ValueError):
            return False
        return add("backup", f"offsite:{f['since']}:{days // 7}", "Network backup failed: {0}", [f.get("error") or "?"],
                   "warn", "opt:offsitetool")

    # --- the update guard went back to the old version (guard.py)
    def _rollback(self) -> bool:
        from . import guard
        r = guard.rollback_result()
        if not r or r.get("seen"):
            return False
        guard.mark_seen()
        if r.get("ok"):
            return add("update", f"rollback:{r.get('to')}:{int(r.get('ts') or 0)}",
                       "Version {0} did not start. PixxelSpool went back to {1} by itself; your data is unchanged.",
                       [r.get("to"), r.get("from")], "warn", "opt:updatetool")
        return add("update", f"rollbackfail:{r.get('to')}:{int(r.get('ts') or 0)}",
                   "Version {0} had trouble starting and going back to {1} did not work. Please check the log.",
                   [r.get("to"), r.get("from")], "bad", "opt:updatetool")


def _exists(key: str) -> bool:
    with db.session() as conn:
        return conn.execute("SELECT 1 FROM notices WHERE key = ?", (key,)).fetchone() is not None
