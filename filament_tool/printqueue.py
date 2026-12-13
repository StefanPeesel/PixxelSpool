"""Print queue: sliced print files (from the print archive) waiting for a printer, worked through from the top.

An entry names an archived file, its plate, how many copies, a printer (or none: the next free printer of the model the
file was sliced for, with the nozzle it was sliced for) and the replacement colors chosen for it. Nothing here starts a
print: a free printer only says what comes next; the print is started by hand once the build plate is empty
("Print again" dialog), which then counts the copy as done.
"""
from __future__ import annotations

import json
import sqlite3
from typing import Optional

from . import archive

TABLE = """CREATE TABLE IF NOT EXISTS queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pos REAL NOT NULL,
    sha TEXT NOT NULL,
    plate INTEGER NOT NULL DEFAULT 1,
    printer TEXT,
    copies INTEGER NOT NULL DEFAULT 1,
    done INTEGER NOT NULL DEFAULT 0,
    prefer TEXT NOT NULL DEFAULT '{}',
    added TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
)"""
MAX_ENTRIES, MAX_COPIES = 200, 99
BUSY = ("prepare", "slicing", "running", "pause")


def ensure(conn: sqlite3.Connection) -> None:
    """The table, also in a database restored from a backup made before the queue existed."""
    conn.execute(TABLE)


def _norm(model) -> str:
    return str(model or "").lower().replace("bambu lab", "").strip()


def fits(file_model, printer_model) -> bool:
    """Sliced for this printer model (a model unknown on either side is allowed, as for "Print again")."""
    a, b = _norm(file_model), _norm(printer_model)
    return not a or not b or a == b


def _noz_fits(file_noz, printer_noz) -> bool:
    a, b = [n for n in file_noz or [] if n], [n for n in printer_noz or [] if n]
    return not a or not b or all(any(abs(x - y) < 0.01 for y in b) for x in a)


def _row(r) -> dict:
    d = dict(r)
    try:
        d["prefer"] = {str(k): int(v) for k, v in json.loads(d["prefer"] or "{}").items()}
    except (TypeError, ValueError, AttributeError):
        d["prefer"] = {}
    return d


def rows(conn: sqlite3.Connection) -> list:
    ensure(conn)
    return [_row(r) for r in conn.execute("SELECT * FROM queue ORDER BY pos, id")]


def shas(conn: sqlite3.Connection) -> set:
    ensure(conn)
    return {r[0] for r in conn.execute("SELECT DISTINCT sha FROM queue")}


def _clean_prefer(v) -> str:
    if not isinstance(v, dict):
        return "{}"
    out = {}
    for k, p in list(v.items())[:64]:
        try:
            if str(k).isdigit() and int(p) > 0:
                out[str(int(k))] = int(p)
        except (TypeError, ValueError):
            pass
    return json.dumps(out)


def _copies(v) -> int:
    try:
        return max(1, min(MAX_COPIES, int(v)))
    except (TypeError, ValueError):
        raise ValueError("Invalid request")


def add(conn: sqlite3.Connection, sha: str, plate, printer: Optional[str], copies=1, prefer=None) -> int:
    ensure(conn)
    m = archive.meta(sha)
    if not m:
        raise ValueError("The print file is no longer in the archive")
    plates = [p["plate"] for p in m.get("plates") or []]
    try:
        plate = int(plate) if plate not in (None, "") else (plates[0] if plates else 1)
    except (TypeError, ValueError):
        raise ValueError("Invalid request")
    if plate not in plates:
        raise ValueError("This plate is not in the print file")
    if conn.execute("SELECT COUNT(*) FROM queue").fetchone()[0] >= MAX_ENTRIES:
        raise ValueError("The queue is full")
    pos = (conn.execute("SELECT MAX(pos) FROM queue").fetchone()[0] or 0) + 1
    cur = conn.execute("INSERT INTO queue (pos, sha, plate, printer, copies, prefer) VALUES (?, ?, ?, ?, ?, ?)",
                       (pos, sha, plate, str(printer)[:64] if printer else None, _copies(copies), _clean_prefer(prefer)))
    return cur.lastrowid


def change(conn: sqlite3.Connection, qid: int, payload: dict) -> None:
    ensure(conn)
    r = conn.execute("SELECT * FROM queue WHERE id = ?", (qid,)).fetchone()
    if not r:
        raise ValueError("No longer in the queue")
    if "printer" in payload:
        p = payload["printer"]
        conn.execute("UPDATE queue SET printer = ? WHERE id = ?", (str(p)[:64] if p else None, qid))
    if "copies" in payload:
        conn.execute("UPDATE queue SET copies = ? WHERE id = ?", (max(_copies(payload["copies"]), r["done"] + 1), qid))
    if "prefer" in payload:
        conn.execute("UPDATE queue SET prefer = ? WHERE id = ?", (_clean_prefer(payload["prefer"]), qid))


def order(conn: sqlite3.Connection, ids: list) -> None:
    """The entries in this order (ids not named keep their place after them)."""
    ensure(conn)
    have = [r["id"] for r in conn.execute("SELECT id FROM queue ORDER BY pos, id")]
    want = []
    for i in ids if isinstance(ids, list) else []:
        try:
            i = int(i)
        except (TypeError, ValueError):
            continue
        if i in have and i not in want:
            want.append(i)
    for n, i in enumerate(want + [i for i in have if i not in want], 1):
        conn.execute("UPDATE queue SET pos = ? WHERE id = ?", (n, i))


def remove(conn: sqlite3.Connection, qid: int) -> None:
    ensure(conn)
    conn.execute("DELETE FROM queue WHERE id = ?", (qid,))


def started(conn: sqlite3.Connection, qid, sha: str, plate: int) -> bool:
    """A copy of this entry went to a printer: counted; the last one takes the entry out of the queue. Only when the
    file and plate printed are the entry's (an id from the page may be old or name another file). True if counted."""
    ensure(conn)
    try:
        qid = int(qid)
    except (TypeError, ValueError):
        return False
    if not conn.execute("UPDATE queue SET done = done + 1 WHERE id = ? AND sha = ? AND plate = ?", (qid, sha, int(plate))).rowcount:
        return False
    conn.execute("DELETE FROM queue WHERE id = ? AND done >= copies", (qid,))
    return True


def plan(entries: list, printers: list) -> dict:
    """When each entry prints and where. printers: [{id, name, model, nozzles: [diameter], online, state, left_min,
    pending, known}] (left_min: minutes until the running print ends; pending: a print was just started there and the
    printer has not taken it up yet; known: its state is known since it (re)connected). Every copy goes to the fitting
    printer free first (or its fixed printer); an entry whose file is gone, or with no fitting printer, waits without
    holding anything up. Returns {"entries": {id: {...}}, "printers": {id: {...}}}."""
    free, nxt = {}, {}
    for p in printers:
        busy = p.get("state") in BUSY or bool(p.get("pending"))
        free[p["id"]] = max(0.0, float(p.get("left_min") or 0)) if busy and p.get("online") else 0.0
    idle = dict(free)        # when each printer is done with what it prints now
    out = {}
    for e in entries:
        m = e.get("meta")
        info = {"fits": [], "start_in": None, "end_in": None, "printer_now": None, "why": ""}
        out[e["id"]] = info
        if not m:
            info["why"] = "The print file is no longer in the archive"
            continue
        pl = next((x for x in m.get("plates") or [] if x["plate"] == e["plate"]), None)
        minutes = float((pl or {}).get("minutes") or 0)
        same = [p for p in printers if fits(m.get("model"), p.get("model"))]
        cand = [p for p in same if _noz_fits(m.get("nozzles"), p.get("nozzles"))]
        info["fits"] = [p["id"] for p in cand]

        def unfit(p=None):      # why no printer (or this one) fits: the model, else the nozzle the file was sliced for
            if (p is None and not same) or (p is not None and p not in same):
                name = str(m.get("model") or "").replace("Bambu Lab", "").strip()
                if name:
                    info["why"], info["why_args"] = "Sliced for {0}", [name]
                else:
                    info["why"] = "Sliced for another printer model"
            else:
                noz = " / ".join(sorted({f"{n:g}" for n in m.get("nozzles") or [] if n}))
                info["why"], info["why_args"] = "Sliced for a {0} mm nozzle", [noz]
        if e.get("printer"):
            fixed = [p for p in printers if p["id"] == e["printer"]]
            if not fixed:
                info["why"] = "This printer is no longer set up"
                continue
            if fixed[0] not in cand:
                unfit(fixed[0])
                continue
            cand = fixed
        if not cand:
            unfit()
            continue
        online = [p for p in cand if p.get("online")]
        if not online:
            info["why"] = "No fitting printer is connected" if not e.get("printer") else "Printer is not connected"
            continue
        for k in range(max(1, e["copies"] - e["done"])):
            p = min(online, key=lambda x: (free[x["id"]], printers.index(x)))
            start = free[p["id"]]
            free[p["id"]] = start + minutes
            if k == 0:
                info.update(start_in=round(start), printer_now=p["id"])
                if p["id"] not in nxt:
                    nxt[p["id"]] = e["id"]
            info["end_in"] = round(start + minutes)
    pout = {p["id"]: {"next": nxt.get(p["id"]), "free_in": round(free.get(p["id"], 0)) if p.get("online") else None,
                      "idle_in": round(idle.get(p["id"], 0)) if p.get("online") else None,
                      "busy": p.get("state") in BUSY or bool(p.get("pending"))} for p in printers}
    # the first entry of a printer that is free now can be started (after the plate is cleared); not while its state
    # is unknown (just reconnected, nothing reported yet)
    known = {p["id"]: p.get("known", True) for p in printers}
    for pid, v in pout.items():
        if v["next"] is not None and not v["busy"] and known.get(pid) and out[v["next"]]["start_in"] == 0:
            out[v["next"]]["ready"] = pid
    return {"entries": out, "printers": pout}
