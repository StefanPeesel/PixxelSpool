"""Storage logic: slot assignment, scan handling and actions on spools."""
from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from datetime import datetime
from typing import Optional

from . import db

SPOOL_SELECT = """
SELECT s.*, p.color_name, p.name_en, p.name_de, p.colors, p.kind, p.bambu_no, p.hex, p.swatch, p.look AS look_p, l.look AS look_l, l.count_empty,
       p.line_id, l.name AS line, l.brand, l.spool_g, l.net_g, l.price AS line_price, l.shop_url,
       l.dry_temp, l.dry_hours, p.sku,
       sl.kind AS slot_kind, sl.cabinet AS slot_cab
FROM spools s
JOIN products p ON p.id = s.product_id
JOIN lines l ON l.id = p.line_id
LEFT JOIN slots sl ON sl.id = s.slot_id
"""


class InventoryError(Exception):
    """Domain error shown to the user (English text, translated in the browser). Mapped to HTTP 409."""


def _row(r: Optional[sqlite3.Row]) -> Optional[dict]:
    return dict(r) if r is not None else None


def log(conn: sqlite3.Connection, spool_id: Optional[int], action: str, detail: str = "") -> None:
    conn.execute("INSERT INTO events (spool_id, action, detail) VALUES (?, ?, ?)",
                 (spool_id, action, detail))


def get_spool(conn: sqlite3.Connection, spool_id: int) -> dict:
    r = conn.execute(SPOOL_SELECT + " WHERE s.id = ?", (spool_id,)).fetchone()
    if r is None:
        raise InventoryError("Spool not found")
    sp = {**dict(r), "last_used": last_used(conn, spool_id).get(spool_id)}
    if sp.get("opened_at") and sp.get("status") != "empty":
        from . import insights, settings
        st = settings.load()
        rate, why = insights.dry_rate(sp, st, insights._humidity_now(conn), insights._places(st))
        weeks = st["dry_weeks_dry"] if db.is_dry(sp["line"]) else st["dry_weeks_other"]
        sp["dry_clock"] = {"rate": rate, "why": why, "days": sp.get("exposure"), "limit": weeks * 7}
    return sp


def last_used(conn: sqlite3.Connection, spool_id: Optional[int] = None) -> dict:
    """When a spool was last used: the last time its remaining filament went down (reported by the AMS
    or found by weighing). {spool_id: "YYYY-MM-DD HH:MM:SS"}; spools never used are missing."""
    where = "WHERE spool_id = ?" if spool_id is not None else ""
    rows = conn.execute(
        "SELECT spool_id, MAX(ts) FROM (SELECT spool_id, ts, remain_pct, "
        "LAG(remain_pct) OVER (PARTITION BY spool_id ORDER BY id) AS prev FROM usage " + where + ") "
        "WHERE prev IS NOT NULL AND remain_pct < prev GROUP BY spool_id",
        (spool_id,) if spool_id is not None else ()).fetchall()
    return {r[0]: r[1] for r in rows}


def used_up(conn: sqlite3.Connection, limit: int = 2000) -> list:
    """Spools marked as empty, most recently emptied first (for Options › Used-up spools)."""
    rows = conn.execute(
        SPOOL_SELECT.replace("FROM spools s", ", (SELECT MAX(e.ts) FROM events e WHERE e.spool_id = s.id AND e.action = 'empty') "
                             "AS emptied_at FROM spools s")
        + " WHERE s.status = 'empty' ORDER BY COALESCE(emptied_at, s.updated_at) DESC, s.id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(r) for r in rows]


def cabinet_spool(conn: sqlite3.Connection, product_id: int) -> Optional[dict]:
    return _row(conn.execute(SPOOL_SELECT + " WHERE s.product_id = ? AND s.in_cabinet = 1",
                             (product_id,)).fetchone())


def multi_cabs() -> set:
    """Keys of the storages that take several spools of one color (option per storage, default: one per color)."""
    return {c["key"] for c in db.cabinets() if c.get("multi")}


def slot_multi(conn: sqlite3.Connection, slot_id: str) -> bool:
    r = conn.execute("SELECT cabinet FROM slots WHERE id = ? AND kind = 'cabinet'", (slot_id,)).fetchone()
    return bool(r) and r["cabinet"] in multi_cabs()


def color_blocks(conn: sqlite3.Connection, product_id: int, slot_id: str, skip: tuple = ()) -> Optional[dict]:
    """The spool of the same color that keeps this one off slot_id: a storage with one spool per color takes a color
    only while no other spool of it has a slot; a storage with several per color takes it always."""
    if slot_multi(conn, slot_id):
        return None
    same = [r for r in conn.execute(SPOOL_SELECT + " WHERE s.product_id = ? AND s.in_cabinet = 1", (product_id,))
            if r["id"] not in skip]
    return dict(same[0]) if same else None


def free_cabinet_slots(conn: sqlite3.Connection) -> list:
    return [r["id"] for r in conn.execute(
        "SELECT id FROM slots WHERE kind = 'cabinet' AND id NOT IN "
        "(SELECT slot_id FROM spools WHERE in_cabinet = 1) ORDER BY " + db.SLOT_ORDER)]


def lock_fit(lock: Optional[dict], product_id: int, line_id: int) -> int:
    """A slot's lock for a spool: 1 = not locked, 2 = kept for its line, 3 = kept for its color, 0 = for something else."""
    if not lock:
        return 1
    if lock["product_id"]:
        return 3 if lock["product_id"] == product_id else 0
    return 2 if lock["line_id"] == line_id else 0


def _line_id(conn: sqlite3.Connection, product_id: int) -> Optional[int]:
    r = conn.execute("SELECT line_id FROM products WHERE id = ?", (product_id,)).fetchone()
    return r["line_id"] if r else None


def _open_slots(conn: sqlite3.Connection, product_id: int, line: str) -> set:
    """Storage slots (free or not) that neither their material nor a lock keeps this color off."""
    opts, locks, lid = db.slot_opts_by_id(), db.slot_locks(conn), _line_id(conn, product_id)
    return {x for x in free_slots_ordered(conn) if db.slot_takes(opts.get(x), line) and lock_fit(locks.get(x), product_id, lid)}


def fitting_free_slots(conn: sqlite3.Connection, line: str, product_id: int) -> list:
    """Free storage slots this color may go on: slots that name its material first (in their storage), none that exclude
    it and none locked for another color."""
    opts, may = db.slot_opts_by_id(), _open_slots(conn, product_id, line)
    free = [s for s in free_cabinet_slots(conn) if s in may]
    return sorted(free, key=lambda s: -(db.slot_takes(opts.get(s), line) == 2))  # stable: storage order stays


def _line_of(conn: sqlite3.Connection, product_id: int) -> str:
    r = conn.execute("SELECT l.name FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?",
                     (product_id,)).fetchone()
    return r["name"] if r else ""


def ams_free_slot(conn: sqlite3.Connection, spool_id: int) -> None:
    """Option "Spools in the AMS give their slot free": the spool went into the AMS, its storage slot is free now."""
    from . import settings
    if settings.load().get("ams_frees"):
        row = conn.execute("SELECT slot_id, product_id FROM spools WHERE id = ?", (spool_id,)).fetchone()
        if row and lock_fit(db.slot_locks(conn).get(row["slot_id"]), row["product_id"], _line_id(conn, row["product_id"])) > 1:
            return          # locked for it: the slot waits
        conn.execute("UPDATE spools SET ams_from = slot_id, slot_id = NULL, in_cabinet = 0 "
                     "WHERE id = ? AND ams_slot IS NOT NULL AND slot_id IS NOT NULL", (spool_id,))


def ams_frees_switched(conn: sqlite3.Connection, on: bool) -> int:
    """The option was switched: it counts at once for the spools that are in the AMS already. On: their slots become
    free (returns how many). Off: they get their old slot back if nobody took it, else a free one or the reserve."""
    if on:
        rows = conn.execute("SELECT id FROM spools WHERE ams_slot IS NOT NULL AND slot_id IS NOT NULL").fetchall()
        for r in rows:
            ams_free_slot(conn, r["id"])
        return sum(conn.execute("SELECT slot_id IS NULL FROM spools WHERE id = ?", (r["id"],)).fetchone()[0] for r in rows)
    rows = conn.execute("SELECT id, product_id, ams_from FROM spools WHERE ams_slot IS NOT NULL AND slot_id IS NULL").fetchall()
    for r in rows:              # first all old slots, then a place for those whose slot is taken
        if r["ams_from"]:
            try:
                conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ?, ams_from = NULL WHERE id = ?",
                             (r["ams_from"], _check_target(conn, r["product_id"], r["ams_from"], r["id"]), r["id"]))
            except InventoryError:
                pass
    for r in rows:
        ams_back_slot(conn, r["id"])
    return 0


def ams_back_slot(conn: sqlite3.Connection, spool_id: int) -> None:
    """Out of the AMS without a slot (it gave its slot free): a free slot, else the reserve."""
    row = conn.execute("SELECT product_id, slot_id FROM spools WHERE id = ?", (spool_id,)).fetchone()
    if not row or row["slot_id"]:
        return
    try:
        slot, in_cab = propose_slot(conn, row["product_id"])
    except InventoryError:
        try:
            slot, in_cab = reserve_for(conn, _line_of(conn, row["product_id"])), 0
        except InventoryError:
            return
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ?, ams_from = NULL WHERE id = ?", (slot, in_cab, spool_id))


def _kept(conn: sqlite3.Connection, product_id: int, free: list) -> list:
    """Of these free slots the ones locked for this color, else those locked for its line (of one storage)."""
    locks, lid = db.slot_locks(conn), _line_id(conn, product_id)
    for want in (3, 2):
        mine = [x for x in free if lock_fit(locks.get(x), product_id, lid) == want]
        if mine:
            cab = lambda x: conn.execute("SELECT cabinet FROM slots WHERE id = ?", (x,)).fetchone()["cabinet"]
            return mine[:1] if want == 3 else [x for x in mine if cab(x) == cab(mine[0])]
    return []


def propose_slot(conn: sqlite3.Connection, product_id: int) -> tuple:
    """(slot_id, in_cabinet) for a new spool of this product.

    Color already on a rod -> its cabinet's shelf (reserve). Else the slot locked for it, then a free slot in the matching
    cabinet, then anywhere.
    """
    line = _line_of(conn, product_id)
    home = db.home_cabinet(line)
    if cabinet_spool(conn, product_id) is None:
        choice = _slot_choices(conn, product_id, line)
        if choice:
            return (choice[0] if len(choice) == 1 else _in_order(conn, product_id, choice)), 1
        try:            # no storage takes its material: the reserve, and only without any reserve a storage set for others
            return reserve_slot(conn, home, line), 0
        except InventoryError:
            choice = _slot_choices(conn, product_id, line, foreign=True)
            if choice:
                return choice[0], 1
            raise InventoryError("The storage is full and there is no reserve. Free a slot or add a reserve in the storage settings.")
    else:
        multi = _multi_slot(conn, product_id, line)
        if multi:
            return multi, 1
    try:
        return reserve_slot(conn, home, line), 0
    except InventoryError:
        raise InventoryError("A spool of this type is already in storage, and there is no reserve for further spools.")


def _slot_choices(conn: sqlite3.Connection, product_id: int, line: str, foreign: bool = False) -> list:
    """The free slots a new spool of this product may go to, all in one storage: the slots locked or kept for its
    color, else the free slots of the storage that suits it best (one that names this material, or has a free slot
    that does, first, then those that take everything; the home storage before its equals). A storage set for other
    materials only where a slot of it names this one ("What goes in here?"), or with foreign (no reserve at all)."""
    free = fitting_free_slots(conn, line, product_id)
    kept = _kept(conn, product_id, free)
    if kept:
        return kept
    home = db.home_cabinet(line)
    opts = db.slot_opts_by_id()
    if not foreign:
        shut = [db.cab_prefix(c["key"]) for c in db.cabinets() if not db.takes(c, line)]
        free = [x for x in free if db.slot_takes(opts.get(x), line) == 2 or not any(x.startswith(p) for p in shut)]
    named = [x for x in free if db.slot_takes(opts.get(x), line) == 2]
    rank = {c["key"]: (-2 if any(x.startswith(db.cab_prefix(c["key"])) for x in named) else -db.takes(c, line), c["key"] != home)
            for c in db.cabinets()}
    for key in sorted(rank, key=lambda k: rank[k]):
        mine = [x for x in free if x.startswith(db.cab_prefix(key))]
        if mine:
            return mine
    return free[:1]


# colors that stand for a metal: together in a line, whatever their hue (gold, silver, bronze, copper ...)
_METAL = re.compile(r"\b(gold|golden|silver|bronze|copper|brass|titan|titanium|chrome|aluminium|aluminum|steel)\b", re.I)


# pale tones that belong with white, whatever their hue (beige, ivory, bone white, cream)
_PALE = re.compile(r"\b(beige|ivory|bone|cream|elfenbein|knochen)", re.I)


_PINK = re.compile(r"(pink|rosa|rose|magenta|fuchsia|plum|pflaume)", re.I)
_METALS = ["gold", "silver", "bronze", "copper"]       # this order, then the other metals (titan, iron grey ...)


def _hue_key(hex_: str, name: str = "") -> tuple:
    """Colors in a line as on a color strip: first the neutral tones (white and the pale tones such as beige,
    then black and anthracite, then grey from dark to light, greyish blue included), then the colors as in a
    rainbow: red, orange, yellow, green, cyan, blue, purple, magenta and pink; then the browns and the metals
    (by name: gold, silver, bronze, copper, then the others). No color known: at the end."""
    h = str(hex_ or "").lstrip("#")[:6]
    try:
        r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)) if len(h) == 6 else (None,) * 3
    except ValueError:
        r = None
    if r is None:
        return (7, 0, 0)
    import colorsys
    hue, sat, val = colorsys.rgb_to_hsv(r, g, b)
    deg, light = hue * 360, colorsys.rgb_to_hls(r, g, b)[1]
    m = name and _METAL.search(name)
    if m:
        w = next((i for i, x in enumerate(_METALS) if m.group(1).lower().startswith(x[:4])), len(_METALS))
        return (6, w, -light)
    if name and _PALE.search(name):
        return (0, 0, -light)
    if sat < 0.15 or (sat < 0.3 and val < 0.7 and not 10 <= deg <= 60):
        # white, black, grey; a slightly warm pale tone counts as white, a greyish blue as grey
        warm = sat >= 0.04 and 15 <= deg <= 70
        if sat < 0.15 and (val > 0.93 or (warm and val > 0.75)):
            return (0, 0, -light)
        return (1, 0, light) if light < 0.3 else (2, 0, light)     # black and anthracite, then grey from dark to light
    if 10 <= deg <= 50 and (val < 0.72 or (sat < 0.35 and val < 0.9)):
        return (5, 0, -light)      # brown from light to dark: latte, caramel, cocoa, chocolate ...
    # the rainbow from red: a hue just below red (crimson, maroon) counts as red, pinks go to the end
    pos = deg - 360 if deg >= 335 else deg
    if name and _PINK.search(name) or (deg >= 285 and pos > 0):
        pos = 360 + (deg if deg < 335 else deg - 335 + 300) / 10
    return (3, round(pos / 10), -light)


def _spool_key(line: str, bambu_no, product_id, hex_=None, by_hue=None, name: str = "") -> tuple:
    """Order on the levels: line (LINE_ORDER), then color (by hue or Bambu number, see the option), spools of one
    color together."""
    if by_hue is None:
        from . import settings
        by_hue = settings.load().get("color_order", "hue") != "number"
    k = db.sort_key(line or "", bambu_no)
    if not by_hue and not bambu_no:      # other brands have no Bambu number: their colors still in color order
        return k + (_hue_key(hex_, name), product_id or 0)
    return k[:2] + ((_hue_key(hex_, name),) if by_hue else ()) + k[2:] + (product_id or 0,)


# looks that can stand as a block of their own when ordering by color (TIDY_GROUPS: the order of the blocks)
TIDY_GROUPS = ["clear", "silk", "sparkle", "metal", "multi", "glow", "wood"]


def _look(s: dict) -> str:
    """The look of a spool for the color order: clear (translucent), silk, sparkle (glitter, galaxy), metal, multi
    (several colors, gradient), glow, wood; "" for a plain color."""
    own = s.get("look_p") or s.get("look_l")      # other brands: set for the color or its line
    if own in TIDY_GROUPS or own == "plain":
        return "" if own == "plain" else own
    line, name = (s.get("line") or ""), (s.get("name_en") or s.get("color_name") or "")
    low = (line + " " + name).lower()
    if "translucent" in low or "transparent" in low or re.search(r"\bclear\b", low):
        return "clear"
    if (s.get("kind") or "single") != "single" or "multi-color" in low or "gradient" in low or "dynamic" in low:
        return "multi"
    if "silk" in low:
        return "silk"
    if "sparkle" in low or "galaxy" in low or "glitter" in low:
        return "sparkle"
    if "metal" in line.lower():         # a plain gold or silver (PLA Basic Gold) is no metal look
        return "metal"
    if "glow" in low:
        return "glow"
    if "wood" in low or "marble" in low:
        return "wood"
    return ""


def _tidy_key(s: dict, how: dict) -> tuple:
    """Order key of a spool for tidying up. how["by"]: "line" (lines one after another, in a line the colors),
    "color" (per material all colors across the lines, the chosen looks as blocks of their own after the plain ones) or
    "mix" (like "color", but the materials mixed: only the color counts)."""
    by_hue = how.get("hue")
    if how.get("by") not in ("color", "mix"):
        return _spool_key(s["line"], s["bambu_no"], s["product_id"], s["hex"], by_hue, name=s.get("name_en") or "")
    mat = db.material(s["line"]) or s["line"]
    mats = list(dict.fromkeys(db.material(x) for x in db.LINE_ORDER))
    look = _look(s) if _look(s) in how.get("groups", ()) else ""
    col = _hue_key(s["hex"], s.get("name_en") or "") if by_hue is not False \
        else (0, str(s["bambu_no"])[2:], str(s["bambu_no"])) if s["bambu_no"] else (1, _hue_key(s["hex"], s.get("name_en") or ""))
    # by Bambu number across the lines: without the first two digits (the line) the number is the color family
    # (1 white/grey/black, 2 red/pink ... 8 brown) and the color in it, so 10100, 11100 and 17100 (white) stand
    # together; other brands after the numbers
    return ((0, "") if how.get("by") == "mix" else (mats.index(mat) if mat in mats else len(mats), mat), (TIDY_GROUPS.index(look) + 1) if look else 0, col,
            db.sort_key(s["line"], s["bambu_no"]), s["product_id"] or 0)


def _tidy_block(s: dict, how: dict):
    """What stands together as a block (a line, or a material with a look): a new block may start on a new level
    or after a free slot."""
    if how.get("by") not in ("color", "mix"):
        return s["line"]
    look = _look(s)
    return ("" if how.get("by") == "mix" else db.material(s["line"]) or s["line"], look if look in how.get("groups", ()) else "")


def _levels(conn: sqlite3.Connection, cab: str) -> dict:
    """Slot id -> its level in a storage (front and back row of a level count as levels of their own)."""
    return {r["id"]: (r["pos"] > 100, r["row"]) for r in conn.execute(
        "SELECT id, row, pos FROM slots WHERE kind = 'cabinet' AND cabinet = ?", (cab,))}


def _front_first(conn: sqlite3.Connection, free: list) -> list:
    """Of these free slots the ones in a front row while there are any: back rows only when the front is full."""
    back = {r[0] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet' AND pos > ?", (db.BACK,))}
    return [x for x in free if x not in back] or free


def _in_order(conn: sqlite3.Connection, product_id: int, free: list) -> str:
    """Of these free slots of one storage, the one where a spool of this product keeps line and color order best:
    fewest spools on the wrong side of it, then closest to its own line. Slots that name the material come first."""
    p = conn.execute("SELECT p.bambu_no, p.hex, p.name_en, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?",
                     (product_id,)).fetchone()
    if not p or len(free) == 1:
        return free[0]
    opts = db.slot_opts_by_id()
    best = max(db.slot_takes(opts.get(x), p["line"]) for x in free)
    cand = _front_first(conn, [x for x in free if db.slot_takes(opts.get(x), p["line"]) == best])
    cab = conn.execute("SELECT cabinet FROM slots WHERE id = ?", (free[0],)).fetchone()["cabinet"]
    order = [r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet' AND cabinet = ? ORDER BY "
                                           + db.SLOT_ORDER, (cab,))]
    pos = {x: i for i, x in enumerate(order)}
    key = _spool_key(p["line"], p["bambu_no"], product_id, p["hex"], name=p["name_en"] or "")
    rows = [r for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1 AND sl.cabinet = ?", (cab,)) if r["slot_id"] in pos]
    occ = [(pos[r["slot_id"]], _spool_key(r["line"], r["bambu_no"], r["product_id"], r["hex"], name=r["name_en"] or ""), r["line"]) for r in rows]
    # option "each line on a level of its own": a level with another line counts as a mix
    lv = _levels(conn, cab) if next((c for c in db.cabinets() if c["key"] == cab), {}).get("line_rows") else {}
    lines_on = {}
    for r in rows:
        lines_on.setdefault(lv.get(r["slot_id"]), set()).add(r["line"])

    def cost(x):
        i = pos.get(x, 1 << 20)
        mix = bool(lv) and bool(lines_on.get(lv.get(x), set()) - {p["line"]})
        wrong = sum(1 for j, k, _ in occ if (j < i and k > key) or (j > i and k < key))
        near = min((abs(i - j) for j, _, ln in occ if ln == p["line"]), default=0)
        return (mix, wrong, near, i)
    return min(cand, key=cost)


def _waiting(conn: sqlite3.Connection, keep_manual: bool = False, only: Optional[set] = None) -> list:
    """Spools in the reserve whose color has no place in the storage yet (a delivery scanned into the reserve, say): one
    per color, an opened one first. Not colors in the AMS: their spool comes back to the storage.
    After them the further spools of a color where a storage with several spools per color takes their material
    ("_extra": only into such a storage). only: just these spool ids."""
    has = {r[0] for r in conn.execute("SELECT product_id FROM spools WHERE in_cabinet = 1 OR status = 'in_use' OR ams_slot IS NOT NULL")}
    multi = [c for c in db.cabinets() if c.get("multi")]
    out: dict = {}
    more = []
    for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 0 AND s.status = 'stored' AND s.slot_id IS NOT NULL ORDER BY s.opened_at IS NULL, s.id"):
        if (keep_manual and r["manual_place"]) or (only is not None and r["id"] not in only):
            continue
        if r["product_id"] not in has and r["product_id"] not in out:
            out[r["product_id"]] = dict(r)
        elif any(db.takes(c, r["line"]) for c in multi):
            more.append({**dict(r), "_extra": True})
    return list(out.values()) + more


def _on_order(conn: sqlite3.Connection) -> list:
    """Colors on the way (shopping list: ordered) that have no place in the storage and are not waiting in the
    reserve: one stand-in each (id = -product id), so tidying up keeps a slot free for it."""
    from . import settings
    pids = [int(e["id"]) for e in settings.load().get("shop_list") or [] if e.get("state") == "ordered" and str(e.get("id", "")).isdigit()]
    if not pids:
        return []
    has = {r[0] for r in conn.execute("SELECT product_id FROM spools WHERE in_cabinet = 1 OR status = 'in_use' OR slot_id IS NOT NULL")}
    out = []
    for pid in dict.fromkeys(pids):
        if pid in has:
            continue
        p = conn.execute("SELECT p.id AS product_id, p.bambu_no, p.hex, p.name_en, p.name_de, p.color_name, p.kind, p.colors, "
                         "p.look AS look_p, l.look AS look_l, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (pid,)).fetchone()
        if p:
            out.append({**dict(p), "id": -pid, "slot_id": None, "status": "ordered", "in_cabinet": 0, "manual_place": 0})
    return out


def tidy_layout(conn: sqlite3.Connection, cab: str = "", tight: Optional[list] = None, keep_manual: bool = False,
                reserve: bool = False, left: Optional[list] = None, how: Optional[dict] = None,
                waiting_home: Optional[dict] = None) -> dict:
    """Storage in order: in every storage (or only this one) the lines one after another, in a line the colors,
    close together from the first slot, the free slots at the end (see _pack).
    Spools in use (AMS) stay, and so do dry boxes, locked slots and slots kept for certain materials with what lies in them.
    reserve: spools waiting in the reserve get their place in the same go, as many as fit (left: those that don't; see
    _wait_places; waiting_home: {spool id: storage} where each would go).
    how: the way of ordering (see _tidy_key; None: the storage's settings), "gap": free slots after every block (a number),
    "rows": each block from a new level (None: the storage's setting), "pin": {spool id: slot} put there by hand
    in the preview, "hold": spool ids that stay where they are, "prefer": spool ids whose colors come in first (scanned now),
    "asis": each storage in the way it is ordered now (by, groups and hue; the ones given first when equal), the spools
    moved as little as possible (gaps and levels as they are)."""
    how = dict(how or {})
    if how.get("hue") is None:
        from . import settings
        how["hue"] = settings.load().get("color_order", "hue") != "number"
    pin = {int(k): v for k, v in (how.get("pin") or {}).items()}
    hold = {int(x) for x in how.get("hold") or ()}
    # a slot put by hand only counts on a storage slot that may change (not a dry box, a locked slot or one kept for
    # materials, not where a spool in use or one kept stays), and only once per slot
    _o, _l = db.slot_opts_by_id(), db.slot_locks(conn)
    # ... in a storage that is being tidied up and takes the spool's material
    _cab = {r["id"]: r["cabinet"] for r in conn.execute("SELECT id, cabinet FROM slots WHERE kind = 'cabinet'")}
    _cabs = {c["key"]: c for c in db.cabinets()}
    _all = {r["id"]: dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1 OR s.slot_id IS NOT NULL")}
    _stay = {r["slot_id"] for r in _all.values() if r["in_cabinet"] and (r["id"] in hold or (keep_manual and r["manual_place"]))}
    ok_pin: dict = {}
    for sid, x in pin.items():
        sp = _all.get(sid)
        here = sp and sp["in_cabinet"] and sp["slot_id"]     # a spool in a dry box, a locked or a material slot stays there
        if here and (here in _l or (_o.get(here) or {}).get("dry") or (_o.get(here) or {}).get("mats")):
            continue
        if sp and x in _cab and (not cab or _cab[x] == cab) and db.takes(_cabs.get(_cab[x]) or {}, sp["line"]) \
                and x not in _stay and x not in _l and not (_o.get(x) or {}).get("dry") and not (_o.get(x) or {}).get("mats") \
                and x not in ok_pin.values() and sid not in hold:
            ok_pin[sid] = x
    pin = ok_pin
    pool = [s for s in _waiting(conn, keep_manual) if s["id"] not in pin and s["id"] not in hold]   # held: stays in the reserve
    prefer = {_all[i]["product_id"] for i in (int(x) for x in how.get("prefer") or ()) if i in _all}
    pool.sort(key=lambda s: s["product_id"] not in prefer)     # the spools scanned now before those that waited already
    orders = _on_order(conn) if how.get("orders") else []
    opts, locks = db.slot_opts_by_id(), db.slot_locks(conn)
    target: dict = {}
    per: dict = {}          # every storage: its slots, the ones to fill in order, what moves, the free kept slots, the room
    for c in db.cabinets():
        slots = [r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet' AND cabinet = ? ORDER BY "
                                               + db.SLOT_ORDER, (c["key"],))]
        here = [dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1 AND sl.cabinet = ?", (c["key"],))]
        special = {x for x in slots if (opts.get(x) or {}).get("dry") or (opts.get(x) or {}).get("mats") or x in locks}
        fixed = {s["slot_id"] for s in here if s["id"] not in pin and (s["slot_id"] in special
                 or (keep_manual and s.get("manual_place")) or s["id"] in hold)}     # spools put there by hand stay, if wanted
        pinned = {sid: x for sid, x in pin.items() if x in slots and x not in fixed and x not in special}
        taken = {s["slot_id"] for s in here}
        out: dict = {}      # one spool per color (option switched off later): the further ones go to the reserve
        if not c.get("multi"):
            seen = set()
            for s in sorted(here, key=lambda s: (s["slot_id"] not in fixed and s["id"] not in pin, slots.index(s["slot_id"]) if s["slot_id"] in slots else 0)):
                if s["product_id"] in seen and s["id"] not in pin and s["slot_id"] not in fixed:
                    try:
                        out[s["id"]] = reserve_for(conn, s["line"])
                    except InventoryError:      # no reserve: it stays where it is
                        fixed.add(s["slot_id"])
                seen.add(s["product_id"])
        here = [s for s in here if s["id"] not in pin and s["id"] not in out]
        seq = [x for x in slots if x not in special and x not in fixed and x not in pinned.values()]
        stay = [s for s in here if s["slot_id"] not in fixed]
        per[c["key"]] = {"c": c, "slots": slots, "seq": seq, "stay": stay, "pinned": pinned, "out": out, "room": max(0, len(seq) - len(stay)),
                         "free": [x for x in slots if x in special and x not in taken]}
    homes, kept, could = _wait_places(conn, pool + orders, per)
    if waiting_home is not None:        # where each waiting spool would go (or the storage it belongs to when full)
        waiting_home.update({w["id"]: homes.get(w["id"]) or (could.get(w["id"]) or [None])[0] for w in pool})
    wait = pool + orders if reserve else orders
    if not reserve:
        homes, kept, could = _wait_places(conn, orders, per)
    if left is not None:
        left.extend(s for s in wait if s["id"] not in homes and (not cab or cab in could.get(s["id"], ())))
    for key, p in per.items():
        if cab and key != cab:
            continue
        c, slots, seq, stay, pinned = p["c"], p["slots"], p["seq"], p["stay"], p["pinned"]
        target.update(p["out"])
        idx = {x: i for i, x in enumerate(slots)}
        target.update({s["id"]: kept[s["id"]] for s in wait if kept.get(s["id"]) in slots})     # onto the slot kept for it
        new = [s for s in wait if homes.get(s["id"]) == key and s["id"] not in kept]
        # "asis": each storage in the way it is ordered now (own first when equal), see below
        hw = {**how, **_gap_way(key, _cab_rows(conn, key)[1], how, {})} if how.get("asis") else how
        mov = sorted(stay + new, key=lambda s: (_tidy_key(s, hw), idx.get(s["slot_id"], 0)))
        for s in mov:
            s["_blk"] = _tidy_block(s, hw)
        if len(mov) > len(seq):
            if pinned:              # spools put here by hand from elsewhere leave too little room: without them
                for lst in (tight, left):
                    if lst is not None:
                        lst.clear()
                return tidy_layout(conn, cab, tight, keep_manual, reserve, left, {**how, "pin": {k: v for k, v in pin.items() if k not in pinned}},
                                   waiting_home)
            continue                # does not fit (should not happen): this storage stays as it is
        target.update(pinned)
        if not mov:
            continue
        lv = _levels(conn, c["key"])
        rows = c.get("line_rows") if hw.get("rows") is None else hw["rows"]
        gap = int(hw.get("gap") or 0)
        # "asis": the order kept so that most spools stay, free slots between the blocks and blocks on levels of
        # their own stay where they are
        place = _arrange(mov, seq, None) if hw.get("asis") else None
        place = place or _pack(mov, seq, lv if rows else None, gap)
        if place is None:
            if rows and tight is not None:
                tight.append(c["name"])  # not enough levels for one block each: blocks share levels here
            place = _pack(mov, seq, lv if rows else None, gap, fill=True)   # as many as fit
        target.update(place or {})
    return target


def _wait_places(conn: sqlite3.Connection, wait: list, per: dict) -> tuple:
    """Where spools waiting in the reserve go when tidying up (per: storage key -> its free kept slots "free" and its
    "room"), in turn: a free slot kept for one (locked for its color or line, or naming its material), else a storage
    with room left: one that names its material, then one that takes everything, the home storage first (a further
    spool of a color: only a storage with several per color, the one holding the color first).
    ({spool id: storage key}, {spool id: kept slot}, {spool id: [the storages that take it]})"""
    opts, locks, cabs = db.slot_opts_by_id(), db.slot_locks(conn), db.cabinets()
    multi = {c["key"] for c in cabs if c.get("multi")}
    free = [x for p in per.values() for x in p["free"]]
    cab_of = {x: k for k, p in per.items() for x in p["slots"]}
    room = {k: p["room"] for k, p in per.items()}
    has: dict = {}
    for r in conn.execute("SELECT s.product_id, sl.cabinet FROM spools s JOIN slots sl ON sl.id = s.slot_id WHERE s.in_cabinet = 1"):
        has.setdefault(r[0], set()).add(r[1])
    homes, kept, could = {}, {}, {}
    for w in wait:
        pid, line = w["product_id"], w["line"]
        mine = [] if w.get("_extra") else _kept(conn, pid, free) or \
            [x for x in free if db.slot_takes(opts.get(x), line) == 2 and lock_fit(locks.get(x), pid, _line_id(conn, pid))]
        if mine:
            kept[w["id"]] = mine[0]
            free.remove(mine[0])
            homes[w["id"]] = cab_of[mine[0]]
            could[w["id"]] = [cab_of[mine[0]]]
            has.setdefault(pid, set()).add(cab_of[mine[0]])
            continue
        home = db.home_cabinet(line)
        ok = sorted((c["key"] for c in cabs if db.takes(c, line) and (not w.get("_extra") or c["key"] in multi)),
                    key=lambda k: (bool(w.get("_extra")) and k not in has.get(pid, ()), -db.takes(next(c for c in cabs if c["key"] == k), line), k != home))
        could[w["id"]] = ok
        for k in ok:
            if room.get(k, 0) > 0:
                room[k] -= 1
                homes[w["id"]] = k
                has.setdefault(pid, set()).add(k)
                break
    return homes, kept, could


def _pack(mov: list, seq: list, lv: Optional[dict], gap: int = 0, fill: bool = False) -> Optional[dict]:
    """Spools (in order) on slots (in order), close together from the first slot: a block (s["_blk"]: a line, or a
    material with its look) right after the one before, gap: that many free slots between two blocks, lv (slot -> level):
    every block from the start of the next level. The free slots that are left stay together at the end.
    None if it does not fit. fill: when not every block gets that, as many as fit, from the first block on: a block
    starts on a new level only when the spools after it still fit (with gap: and the free slots before every later
    block), else after the free slots (gap) while there is room."""
    out, j, m, n = {}, 0, len(seq), len(mov)
    starts = [k for k in range(m) if k == 0 or (lv is not None and lv.get(seq[k - 1]) != lv.get(seq[k]))]
    blk = [s.get("_blk", s["line"]) for s in mov]
    bounds = [i for i in range(1, n) if blk[i] != blk[i - 1]]
    later = {b: len(bounds) - x - 1 for x, b in enumerate(bounds)}      # block starts after this one
    for i, s in enumerate(mov):
        if i in later:
            k = next((k for k in starts if k >= j), m) if lv is not None else j
            slack = m - j - (n - i)         # free slots left if the rest stands close together
            if lv is not None and (not fill or slack - (k - j) >= later[i] * gap):
                j = k
            elif gap and (lv is None or fill) and (not fill or slack >= 1):
                j += min(gap, slack) if fill else gap
        if j >= m:
            return None
        out[s["id"]] = seq[j]
        j += 1
    return out


def _arrange(mov: list, seq: list, lv: Optional[dict], gap: int = 0) -> Optional[dict]:
    """Spools (in order) on slots (in order), keeping the order, so that most spools stay where they are. A line
    stands together without gaps; free slots stay between the lines (room for the next spool of a line).
    lv (slot -> level): every line starts on a level after the one the line before ended on. None if impossible.
    gap: at least that many free slots between two blocks (if the next block does not start on a new level anyway).
    A block is s["_blk"] (the line, or what _tidy_block says). best[i][j]: most staying with spool i on slot j (-1: impossible)."""
    blk = [s.get("_blk", s["line"]) for s in mov]
    n, m = len(mov), len(seq)
    NEG = -1
    best = [[NEG] * m for _ in range(n)]
    back = [[-1] * m for _ in range(n)]
    for i in range(n):
        first = lv is not None and i > 0 and blk[i] != blk[i - 1]
        run, arg = NEG, -1      # best of the spool before on a slot before j (and on an earlier level if first)
        k = 0
        for j in range(m):
            stay = int(mov[i]["slot_id"] == seq[j])
            if i == 0:          # the first line starts at the first slot, no gap in front
                best[i][j] = stay if j == 0 else NEG; continue
            if first and j > 0 and lv.get(seq[j - 1]) == lv.get(seq[j]):   # a line starts at the start of a level
                # (still collect what lies before for the slots further on)
                while k < j and lv.get(seq[k]) != lv.get(seq[j]):
                    if best[i - 1][k] > run:
                        run, arg = best[i - 1][k], k
                    k += 1
                continue
            if first:
                while k < j and lv.get(seq[k]) != lv.get(seq[j]):
                    if best[i - 1][k] > run:
                        run, arg = best[i - 1][k], k
                    k += 1
            elif not first and i > 0 and blk[i] != blk[i - 1]:   # a new line: free slots may lie between
                d = 1 + int(gap)
                if j >= d and best[i - 1][j - d] > run:
                    run, arg = best[i - 1][j - d], j - d
            else:                                    # within a line: right after the spool before, no gap
                run, arg = (best[i - 1][j - 1], j - 1) if j > 0 else (NEG, -1)
            if run >= 0:
                best[i][j], back[i][j] = run + stay, arg
    j = max(range(m), key=lambda x: (best[n - 1][x], -x))
    if best[n - 1][j] < 0:
        return None
    out = {}
    for i in range(n - 1, -1, -1):
        out[mov[i]["id"]] = seq[j]; j = back[i][j]
    return out


def tidy_plan(conn: sqlite3.Connection, cab: str = "", keep_manual: bool = False, reserve: bool = False,
              how: Optional[dict] = None) -> dict:
    """The moves that put the storage in order (see tidy_layout), to carry out one after another."""
    tight: list = []
    left: list = []
    wh: dict = {}
    target = tidy_layout(conn, cab, tight, keep_manual, reserve, left, how, wh)
    ordered = {slot: dict(conn.execute("SELECT p.id, p.hex, p.bambu_no, p.name_en, p.name_de, p.color_name, l.name AS line FROM products p "
                                       "JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (-sid,)).fetchone())
               for sid, slot in target.items() if sid < 0}       # slots kept free for colors on the way
    target = {sid: slot for sid, slot in target.items() if sid > 0}
    steps, spools = tidy_steps(conn, target)
    # spools put on their slot by hand that would move: the page asks whether they move along
    manual = sum(1 for sid, t in target.items() if spools.get(sid, {}).get("manual_place") and spools[sid]["slot_id"] != t)
    return {"steps": steps, "target": {str(k): v for k, v in target.items()}, "tight": tight, "manual": manual,
            "ordered": ordered, "on_order": len(_on_order(conn)),
            "reserve": sum(1 for sid in target if not spools[sid]["in_cabinet"]),
            # spools in the reserve without a slot; colors on order (id < 0) that find no free slot are counted apart
            "left": sum(1 for s in left if s["id"] > 0), "left_orders": sum(1 for s in left if s["id"] < 0),
            "waiting": len(_waiting(conn)),
            "waiting_home": {str(w["id"]): wh.get(w["id"], db.home_cabinet(w["line"])) for w in _waiting(conn)},
            "line_order": db.LINE_ORDER}


def has_reserve(conn: sqlite3.Connection) -> bool:
    return conn.execute("SELECT 1 FROM slots WHERE kind = 'overflow' LIMIT 1").fetchone() is not None


def gaps_plan(conn: sqlite3.Connection, how: Optional[dict] = None) -> dict:
    """Bulk inventory, "only into gaps": the spools waiting in the reserve go to free slots (where a new spool of their
    color would go, see propose_slot), everything else stays where it is. Same answer as tidy_plan.
    how: "pin" {spool id: slot} put on a free slot by hand in the preview, "hold" spool ids left in the reserve,
    "only" spool ids: just these (the spools scanned now)."""
    how = how or {}
    pin = {int(k): str(v) for k, v in (how.get("pin") or {}).items()}
    hold = {int(x) for x in how.get("hold") or ()}
    only = {int(x) for x in how.get("only") or ()}
    # only: just the spools scanned now, not what waited in the reserve before
    waiting = _waiting(conn, only=only or None)
    waiting.sort(key=lambda r: _tidy_key(r, {"by": "mix"}))
    ids = {w["id"] for w in waiting}
    target: dict = {}
    left = 0
    ways: dict = {}
    began = not conn.in_transaction
    if began:       # the write lock right away: waits for another change instead of failing as "locked"
        conn.execute("BEGIN IMMEDIATE")
    conn.execute("SAVEPOINT gaps")      # each spool takes its slot, so the next one sees it taken; undone at the end
    try:
        free = set(free_cabinet_slots(conn))
        for sid, slot in pin.items():
            if sid in ids and sid not in hold and slot in free:
                conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 1 WHERE id = ?", (slot, sid))
                free.discard(slot)
                target[sid] = slot
        for w in waiting:
            if w["id"] in target or w["id"] in hold:
                continue
            if cabinet_spool(conn, w["product_id"]) is None:
                choice = _slot_choices(conn, w["product_id"], w["line"])
            else:       # a further spool of a color: beside it in a storage with several per color
                choice = [x for x in [_multi_slot(conn, w["product_id"], w["line"])] if x]
            if not choice:
                left += 1
                continue
            slot = choice[0] if len(choice) == 1 else _gap_slot(conn, w, choice, how, ways)
            conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 1 WHERE id = ?", (slot, w["id"]))
            target[w["id"]] = slot
    finally:
        conn.execute("ROLLBACK TO gaps")
        conn.execute("RELEASE gaps")
        if began:
            conn.rollback()
    _gaps_in_turn(conn, target, {w["id"]: w for w in waiting}, how, ways, {k for k, v in pin.items() if target.get(k) == v})
    steps, _spools = tidy_steps(conn, target)
    return {"steps": steps, "target": {str(k): v for k, v in target.items()}, "tight": [], "manual": 0, "ordered": {},
            "on_order": 0, "reserve": len(target), "left": left, "waiting": len(waiting), "waiting_home": {},
            "line_order": db.LINE_ORDER}


def _gaps_in_turn(conn: sqlite3.Connection, target: dict, spools: dict, how: dict, ways: dict, keep: set) -> None:
    """Spools put into one gap one after the other can stand the wrong way round among themselves (the first one took
    the slot beside a spool): in every gap (free slots side by side on one level) they are put in the storage's order,
    where each of them fits the others' slots just as well. keep: spools placed by hand. Changes target."""
    opts, locks = db.slot_opts_by_id(), db.slot_locks(conn)
    taken = {r[0] for r in conn.execute("SELECT slot_id FROM spools WHERE in_cabinet = 1")} | {target[k] for k in keep if k in target}
    at = {slot: sid for sid, slot in target.items() if sid not in keep and sid in spools}
    fit = lambda s, x: (db.slot_takes(opts.get(x), s["line"]), lock_fit(locks.get(x), s["product_id"], s["line_id"]))
    for c in db.cabinets():
        order = [r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet' AND cabinet = ? ORDER BY "
                                               + db.SLOT_ORDER, (c["key"],))]
        if sum(1 for x in order if x in at) < 2:
            continue
        lv, runs, way = _levels(conn, c["key"]), [[]], None
        for x in order:
            if x in taken or (runs[-1] and lv.get(x) != lv.get(runs[-1][-1])):
                runs.append([])
            if x not in taken:
                runs[-1].append(x)
        for run in runs:
            slots = [x for x in run if x in at]
            group = [spools[at[x]] for x in slots]
            if len(slots) < 2 or any(fit(s, x) != fit(s, target[s["id"]]) for s in group for x in slots):
                continue
            way = way or _gap_way(c["key"], _cab_rows(conn, c["key"])[1], how, ways)
            for x, s in zip(slots, sorted(group, key=lambda s: _tidy_key(s, way))):
                target[s["id"]] = x


# the ways a storage may be ordered: the one its spools follow best is the order it has now
_WAYS = [{"by": b, "hue": h} for b in ("mix", "color", "line") for h in (True, False)]     # hue: by hue, or by number


def _cab_rows(conn: sqlite3.Connection, cab: str) -> tuple:
    """(slot position by id, the spools of this storage in slot order)"""
    order = [r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet' AND cabinet = ? ORDER BY "
                                           + db.SLOT_ORDER, (cab,))]
    pos = {x: i for i, x in enumerate(order)}
    rows = sorted((dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1 AND sl.cabinet = ?", (cab,))
                   if r["slot_id"] in pos), key=lambda r: pos[r["slot_id"]])
    return pos, rows


def _out_of_turn(rows: list, way: dict) -> int:
    """How many pairs of spools stand the wrong way round for this order."""
    ks = [_tidy_key(r, way) for r in rows]
    return sum(1 for i in range(len(ks)) for j in range(i + 1, len(ks)) if ks[i] > ks[j])


def _ways(own: Optional[dict]) -> list:
    own = {k: own[k] for k in ("by", "groups", "hue") if own and own.get(k) is not None}
    return ([own] if own.get("by") else []) + _WAYS


def storage_way(conn: sqlite3.Connection, own: Optional[dict] = None) -> dict:
    """The order the storage has now, over all its storages: by color across the lines ("mix"), by color per material,
    by line; by hue or by number. The way with the fewest spools out of turn; own (the way set for tidying up) first
    when equal."""
    rows = [_cab_rows(conn, c["key"])[1] for c in db.cabinets()]
    return _with_looks(rows, min(_ways(own), key=lambda w: sum(_out_of_turn(r, w) for r in rows)))


def _with_looks(rows: list, way: dict) -> dict:
    """The way with the looks that stand as blocks of their own (rows: the spools of each storage, in slot order):
    one look after the other, while that puts fewer spools out of turn."""
    if way.get("by") == "line":
        return way
    looks = sorted({_look(r) for rs in rows for r in rs} - {""} - set(way.get("groups") or ()))
    cost = lambda w: sum(_out_of_turn(rs, w) for rs in rows)
    best = cost(way)
    while looks and best:
        n, lk = min((cost({**way, "groups": [*(way.get("groups") or []), x]}), x) for x in looks)
        if n >= best:
            break
        way, best = {**way, "groups": [*(way.get("groups") or []), lk]}, n
        looks.remove(lk)
    return way


def _gap_way(cab: str, rows: list, how: dict, ways: dict) -> dict:
    """The order a storage has now (rows: its spools), worked out once per plan (ways: by storage)."""
    if cab not in ways:
        ways[cab] = _with_looks([rows], min(_ways(how), key=lambda w: _out_of_turn(rows, w)))
    return ways[cab]


def _gap_slot(conn: sqlite3.Connection, s: dict, free: list, how: dict, ways: dict) -> str:
    """Of these free slots of one storage, the one where the spool s fits the order the storage has now: the storage
    is not ordered anew, so its own order counts (by color across the lines, by line, by number ...: the way its
    spools follow with the fewest out of turn; the way set for tidying up first when equal). Then the fewest spools
    on the wrong side of the slot, then right beside a spool rather than amid free slots, then the first."""
    opts = db.slot_opts_by_id()       # slots that name its material first (as for a single new spool)
    best = max(db.slot_takes(opts.get(x), s["line"]) for x in free)
    free = _front_first(conn, [x for x in free if db.slot_takes(opts.get(x), s["line"]) == best])
    cab = conn.execute("SELECT cabinet FROM slots WHERE id = ?", (free[0],)).fetchone()["cabinet"]
    pos, rows = _cab_rows(conn, cab)
    way = _gap_way(cab, rows, how, ways)
    key = _tidy_key(s, way)
    occ = [(pos[r["slot_id"]], _tidy_key(r, way)) for r in rows]
    # by line, with "each line on a level of its own": a level with another line counts as a mix
    lv = _levels(conn, cab) if way.get("by") == "line" and next((c for c in db.cabinets() if c["key"] == cab), {}).get("line_rows") else {}
    lines_on: dict = {}
    for r in rows:
        lines_on.setdefault(lv.get(r["slot_id"]), set()).add(r["line"])

    def cost(x):
        i = pos.get(x, 1 << 20)
        mix = bool(lv) and bool(lines_on.get(lv.get(x), set()) - {s["line"]})
        wrong = sum(1 for j, k in occ if (j < i and k > key) or (j > i and k < key))
        near = min((abs(i - j) for j, _ in occ), default=0)
        return (mix, wrong, near, i)
    return min(free, key=cost)


def _lock_ok(conn: sqlite3.Connection, product_id: int, slot_id: str) -> bool:
    try:
        _check_lock(conn, product_id, slot_id)
        return True
    except InventoryError:
        return False


def lift(conn: sqlite3.Connection, spool_id: int) -> None:
    """Tidying up without a place to park: the spool is held in the hand, in the data it has no slot until its next
    move (rings of spools that wait for each other's slots)."""
    s = get_spool(conn, spool_id)
    if s["slot_id"] is None:
        return
    conn.execute("UPDATE spools SET slot_id = NULL, in_cabinet = 0, updated_at = datetime('now','localtime') WHERE id = ?", (spool_id,))
    log(conn, spool_id, "moved", f"{s['slot_id']} -> hand")


def tidy_steps(conn: sqlite3.Connection, target: dict) -> tuple:
    """The moves, one after another, that bring spools to the slots in target {spool id: slot}: a spool goes where
    the slot is free; a ring (each spool waits for the next one's slot) is opened by holding one spool in the hand.
    Also takes the spools back when tidying up is stopped (target: where they were). (steps, spools by id)"""
    spools = {r["id"]: dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1 OR s.slot_id IS NOT NULL "
                                                     "OR (s.status = 'stored' AND s.slot_id IS NULL)")}     # held in the hand (lift)
    target = {sid: t for sid, t in target.items() if sid in spools}
    cur = {sid: s["slot_id"] for sid, s in spools.items()}
    order = {x: i for i, x in enumerate(free_slots_ordered(conn))}
    pending = {sid: t for sid, t in target.items() if cur.get(sid) != t}
    occ = {slot: sid for sid, slot in cur.items() if slot in order}
    steps = []
    # spools in the AMS that get another slot: their slot is free in the storage already; in the data they leave it
    # first (into the reserve, like a spool held in the hand) and get their new slot when it is free
    for sid in sorted((x for x in pending if spools[x]["status"] == "in_use" and cur[x] in order), key=lambda x: order[cur[x]]):
        try:
            park = reserve_for(conn, spools[sid]["line"])
        except InventoryError:
            park = None
        steps.append({"spool": spools[sid], "from": cur[sid], "to": "hand", "hold": True, "park": park, "ams": True})
        occ.pop(cur[sid], None); cur[sid] = "hand"
    while pending:
        moved = False
        for sid, t in sorted(pending.items(), key=lambda x: order.get(x[1], 0)):
            if t in occ:
                continue
            occ.pop(cur[sid], None); occ[t] = sid
            steps.append({"spool": spools[sid], "from": cur[sid], "to": t, "hold": False, "ams": spools[sid]["status"] == "in_use"})
            cur[sid] = t; del pending[sid]; moved = True
        if moved:
            continue
        # only rings are left (each spool waits for the next one's slot): one spool comes out and is held in the hand
        ring = [x for x in pending if cur[x] in order]
        if not ring:        # nothing left that can move (should not happen): the rest are plain moves
            steps += [{"spool": spools[x], "from": cur[x], "to": t, "hold": False} for x, t in pending.items()]
            break
        sid = min(ring, key=lambda x: order[cur[x]])
        try:
            park = reserve_for(conn, spools[sid]["line"])
        except InventoryError:
            park = next((x for x in order if x not in occ and x not in target.values() and _lock_ok(conn, spools[sid]["product_id"], x)), None)
        steps.append({"spool": spools[sid], "from": cur[sid], "to": "hand", "hold": True, "park": park})
        occ.pop(cur[sid], None); cur[sid] = "hand"
    return steps, spools


def _multi_slot(conn: sqlite3.Connection, product_id: int, line: str) -> Optional[str]:
    """A further spool of a color: a free slot in a storage with several spools per color that takes this material,
    the storage that already holds the color first, there the free slot closest to it."""
    keys = multi_cabs()
    if not keys:
        return None
    cabs = [c for c in db.cabinets() if c["key"] in keys and db.takes(c, line)]
    if not cabs:
        return None
    order = free_slots_ordered(conn)
    pos = {s: i for i, s in enumerate(order)}
    sib = [r["slot_id"] for r in conn.execute("SELECT slot_id FROM spools WHERE product_id = ? AND in_cabinet = 1",
                                              (product_id,)) if r["slot_id"] in pos]
    free = set(fitting_free_slots(conn, line, product_id))
    kept = _kept(conn, product_id, [s for s in order if s in free and s in {r["id"] for r in conn.execute(
        "SELECT id, cabinet FROM slots WHERE kind = 'cabinet'") if r["cabinet"] in keys}])
    if kept:
        return kept[0]
    cab_of = {r["id"]: r["cabinet"] for r in conn.execute("SELECT id, cabinet FROM slots WHERE kind = 'cabinet'")}
    home = {cab_of.get(s) for s in sib}
    for c in sorted(cabs, key=lambda c: (c["key"] not in home, -db.takes(c, line))):
        cand = [s for s in order if s in free and cab_of.get(s) == c["key"]]
        if cand:
            near = [pos[s] for s in sib if cab_of.get(s) == c["key"]]
            if not near:        # the color is not in this storage yet: where it keeps the order, as a new color
                return _in_order(conn, product_id, cand)
            return min(cand, key=lambda s: (min((abs(pos[s] - n), pos[s] < n) for n in near), pos[s]))
    return None


# a color counts as rarely used when it was not printed for this many months (set per reserve, default 3)
RARE_MONTHS = 3


def _rare_reserve(conn: sqlite3.Connection, home: str) -> Optional[tuple]:
    """A reserve that also takes rarely used colors: the one of this storage first, then any other.
    (reserve slot id, days without printing after which a color counts as rarely used)"""
    res = [r for r in db.reserves() if r.get("rare")]
    for r in sorted(res, key=lambda r: (r.get("cab") != home, bool(r.get("cab")))):
        if conn.execute("SELECT 1 FROM slots WHERE id = ?", (db.overflow_id(r["key"]),)).fetchone():
            return db.overflow_id(r["key"]), 30 * int(r.get("rare_months") or RARE_MONTHS)
    return None


def idle_days(conn: sqlite3.Connection, spool_ids: list) -> dict:
    """Days since a spool was last printed with: filament went down, or it was in the AMS; never printed:
    since it came in. {spool_id: days}"""
    if not spool_ids:
        return {}
    used = last_used(conn)
    q = ",".join("?" * len(spool_ids))
    ams = {r[0]: r[1] for r in conn.execute(
        f"SELECT spool_id, MAX(ts) FROM events WHERE action IN ('to_ams', 'from_ams') AND spool_id IN ({q}) GROUP BY spool_id", spool_ids)}
    since = {r[0]: r[1] for r in conn.execute(
        f"SELECT id, COALESCE(received_at, created_at) FROM spools WHERE id IN ({q})", spool_ids)}
    today = datetime.now()
    out = {}
    for sid in spool_ids:
        ts = max((t for t in (used.get(sid), ams.get(sid), since.get(sid)) if t), default=None)
        try:
            out[sid] = (today - datetime.fromisoformat(str(ts)[:19])).days if ts else 0
        except ValueError:
            out[sid] = 0
    return out


def rare_swap(conn: sqlite3.Connection, product_id: int) -> Optional[dict]:
    """Storage full and a new color comes: the spool of a color not printed for a while goes into a reserve that
    takes rarely used colors, its slot is free for the new one. None when there is no such reserve or spool."""
    line = _line_of(conn, product_id)
    home = db.home_cabinet(line)
    found = _rare_reserve(conn, home)
    if not found:
        return None
    res, rare_days = found
    cabs = {c["key"]: c for c in db.cabinets()}
    opts = db.slot_opts_by_id()
    rows = [dict(r) for r in conn.execute(
        SPOOL_SELECT + " WHERE s.in_cabinet = 1 AND s.status = 'stored' AND s.ams_slot IS NULL AND sl.kind = 'cabinet'")]
    locks = db.slot_locks(conn)        # a locked slot never makes room
    rows = [r for r in rows if db.takes(cabs.get(r["slot_cab"]) or {}, line) and db.slot_takes(opts.get(r["slot_id"]), line)
            and r["slot_id"] not in locks]
    idle = idle_days(conn, [r["id"] for r in rows])
    rows = [r for r in rows if idle.get(r["id"], 0) >= rare_days]
    if not rows:
        return None
    r = max(rows, key=lambda r: (r["slot_cab"] == home, idle[r["id"]]))
    # the area of that reserve as for a spare spool: the one with most spools of its line, else the emptiest
    key = conn.execute("SELECT cabinet FROM slots WHERE id = ?", (res,)).fetchone()
    res = (_reserve_area(conn, key[0], r["line"]) if key else None) or res
    return {"spool_id": r["id"], "slot_id": r["slot_id"], "reserve_id": res, "days": idle[r["id"]],
            "name": f"{r['line']} {r.get('name_de') or r['color_name']}", "hex": r.get("hex")}


def rare_out(conn: sqlite3.Connection, spool_id: int, reserve_id: str) -> None:
    """Carry out a rare_swap: the rarely used spool goes into the reserve, its slot is free."""
    # RM-9: the reserve comes from the browser: only an area of a reserve that takes rarely used colors
    sl = conn.execute("SELECT kind, cabinet FROM slots WHERE id = ?", (reserve_id,)).fetchone()
    if not sl or sl["kind"] != "overflow" or not any(r.get("rare") and r["key"] == sl["cabinet"] for r in db.reserves()):
        raise InventoryError("This is not a reserve for rarely used colors. Please scan the spool again.")
    s = get_spool(conn, spool_id)
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 0, updated_at = datetime('now','localtime') WHERE id = ?",
                 (reserve_id, spool_id))
    log(conn, spool_id, "moved", f"{s['slot_id']} -> {reserve_id} (rarely used)")


def rare_back(conn: sqlite3.Connection, spool_id: int) -> None:
    """A spool from a reserve for rarely used colors was printed again: it gets a free slot in storage, if there is
    one and its color has none yet. It comes out of the AMS with "put back", so the new slot is shown there."""
    row = conn.execute("SELECT s.product_id, s.slot_id, sl.kind, sl.cabinet FROM spools s JOIN slots sl ON sl.id = s.slot_id "
                       "WHERE s.id = ?", (spool_id,)).fetchone()
    if not row or row["kind"] != "overflow":
        return
    if not any(r.get("rare") and r["key"] == row["cabinet"] for r in db.reserves()):
        return
    if cabinet_spool(conn, row["product_id"]) is not None:
        return
    free = fitting_free_slots(conn, _line_of(conn, row["product_id"]), row["product_id"])
    if not free:
        return
    slot, in_cab = propose_slot(conn, row["product_id"])
    if not in_cab:
        return
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 1 WHERE id = ?", (slot, spool_id))
    log(conn, spool_id, "moved", f"{row['slot_id']} -> {slot} (printed again)")


def reserve_slot(conn: sqlite3.Connection, home: str, line: str = "") -> str:
    """The reserve for a spare spool of a storage: a reserve that belongs to that storage, then one in a place of its
    own (the one matching the dry zone first), then one of another storage. line: the spool's line – a reserve that
    names its material comes first, then one that takes everything, one set for other materials only last.
    Raises when there is no reserve at all: then a second spool of a color already on a rod has no place."""
    res = db.reserves()
    mats = next((c.get("mats") or [] for c in db.cabinets() if c["key"] == home), [])
    fit = lambda r: (0 if not r.get("mats") else 1 if set(r["mats"]) & set(mats or db.MAT_GROUPS) else 2)
    order = ([r for r in res if r.get("cab") == home]
             + sorted([r for r in res if not r.get("cab")], key=fit)
             + sorted([r for r in res if r.get("cab") and r.get("cab") != home], key=fit))
    if line:
        order.sort(key=lambda r: -db.takes(r, line))     # stable: the order above stays within each group
    for r in order:
        area = _reserve_area(conn, r["key"], line)
        if area:
            return area
    r = conn.execute("SELECT id FROM slots WHERE kind = 'overflow' ORDER BY cabinet, row LIMIT 1").fetchone()
    if r:
        return r["id"]
    raise InventoryError("There is no reserve yet. You can add one in the storage settings.")


def _reserve_area(conn: sqlite3.Connection, key: str, line: str = "") -> Optional[str]:
    """The area (box, shelf) of a reserve for a spare spool: the one that already holds the most spools of its line,
    else the one with the fewest spools (the first one when equal). None when the reserve has no slots."""
    areas = [r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'overflow' AND cabinet = ? ORDER BY row", (key,))]
    if len(areas) <= 1:
        return areas[0] if areas else None
    q = ",".join("?" * len(areas))
    n, same = {a: 0 for a in areas}, {a: 0 for a in areas}
    for r in conn.execute("SELECT s.slot_id, l.name FROM spools s JOIN products p ON p.id = s.product_id JOIN lines l ON l.id = p.line_id "
                          f"WHERE s.status != 'empty' AND s.slot_id IN ({q})", areas):
        n[r[0]] += 1
        same[r[0]] += r[1] == line
    if line and any(same.values()):
        return max(areas, key=lambda a: same[a])      # max keeps the first of equals
    return min(areas, key=lambda a: n[a])


def reserve_for(conn: sqlite3.Connection, line: str) -> str:
    """The reserve for a spare spool of this line (see reserve_slot)."""
    return reserve_slot(conn, db.home_cabinet(line), line)


def default_overflow(conn: sqlite3.Connection) -> str:
    r = conn.execute("SELECT id FROM slots WHERE kind = 'overflow' ORDER BY cabinet, row LIMIT 1").fetchone()
    if not r:
        raise InventoryError("There is no reserve yet. You can add one in the storage settings.")
    return r["id"]


def ideal_layout(conn: sqlite3.Connection) -> dict:
    """Ideal layout: every spool in its home cabinet; a spool keeps its slot where possible. Spools in use keep
    their slot."""
    spools = [dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1")]
    fixed = {s["slot_id"] for s in spools if s["status"] == "in_use"}
    target: dict = {}
    homeless = [s for s in spools if s["status"] != "in_use"]
    used = set(fixed)
    for s in homeless:   # keep the current slot if it stays free
        if s["slot_id"] not in used:
            target[s["id"]] = s["slot_id"]; used.add(s["slot_id"])
    for s in homeless:
        if s["id"] in target:
            continue
        home = db.home_cabinet(s["line"])
        taken = {target[o["id"]] for o in spools if o["id"] in target and o["product_id"] == s["product_id"]}
        multi = multi_cabs()
        one = {r["id"] for r in conn.execute("SELECT id, cabinet FROM slots WHERE kind = 'cabinet'") if r["cabinet"] not in multi}
        may = _open_slots(conn, s["product_id"], s["line"])
        cand = [x for x in free_slots_ordered(conn) if x not in used and not (taken and x in one) and x in may]
        pick = next((x for x in cand if x.startswith(db.cab_prefix(home))), cand[0] if cand else s["slot_id"])
        target[s["id"]] = pick; used.add(pick)
    return target


def free_slots_ordered(conn: sqlite3.Connection) -> list:
    return [r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet' ORDER BY " + db.SLOT_ORDER)]


def plan_moves(conn: sqlite3.Connection, target: dict) -> list:
    """Moves that can be carried out one after another. For circular swaps one spool is parked briefly on a
    free slot (or the shelf)."""
    spools = {s["id"]: dict(s) for s in conn.execute(SPOOL_SELECT + " WHERE s.in_cabinet = 1")}
    cur = {sid: s["slot_id"] for sid, s in spools.items()}
    occ = {slot: sid for sid, slot in cur.items()}
    all_slots = [r["id"] for r in conn.execute(
        "SELECT id FROM slots WHERE kind = 'cabinet' ORDER BY " + db.SLOT_ORDER)]
    pending = [sid for sid, t in sorted(target.items(), key=lambda x: all_slots.index(x[1]))
               if cur.get(sid) != t]
    steps = []

    def do(sid, to, temp=False):
        frm = cur[sid]
        occ.pop(frm, None)
        if not to.startswith(db.res_prefix()):
            occ[to] = sid
        cur[sid] = to
        steps.append({"spool": spools[sid], "from": frm, "to": to, "temp": temp})

    guard = 0
    while pending and guard < 10000:
        guard += 1
        movable = [sid for sid in pending if target[sid] not in occ]
        if movable:
            for sid in movable:
                if target[sid] not in occ:
                    do(sid, target[sid]); pending.remove(sid)
            continue
        sid = pending[0]   # break up a circular swap
        spare = next((x for x in all_slots if x not in occ and x not in target.values()), None)
        do(sid, spare or reserve_for(conn, spools[sid]['line']), temp=True)
    now_free = set(free_cabinet_slots(conn))
    seen = set()
    for st in steps:   # doable now: target is free and it is this spool's first step
        sid = st["spool"]["id"]
        st["ready"] = sid not in seen and (st["to"].startswith(db.res_prefix()) or st["to"] in now_free)
        seen.add(sid)
    return steps


def sort_plan(conn: sqlite3.Connection) -> list:
    return plan_moves(conn, ideal_layout(conn))


def reorg_plan(conn: sqlite3.Connection) -> list:
    """Required moves: spools that are not in their home cabinet. Reserve spools on the wrong shelf are included."""
    spools = [dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.status != 'empty' AND s.slot_id IS NOT NULL")]
    occupied = {s["slot_id"] for s in spools if s["in_cabinet"]}
    target = {}
    opts, locks = db.slot_opts_by_id(), db.slot_locks(conn)
    for s in spools:
        if not s["in_cabinet"] or s["status"] == "in_use" or s.get("manual_place"):
            continue
        if db.slot_takes(opts.get(s["slot_id"]), s["line"]) == 2:
            continue        # its slot is kept for this material
        if s["slot_id"] in locks:
            continue        # locked: it stays there
        if not s["slot_id"].startswith(db.cab_prefix(db.home_cabinet(s["line"]))):
            home = db.home_cabinet(s["line"])
            may = _open_slots(conn, s["product_id"], s["line"])
            bs_free = [x for x in free_slots_ordered(conn) if x.startswith(db.cab_prefix(home)) and x in may and x not in occupied
                       and x not in target.values()]
            if bs_free:
                target[s["id"]] = bs_free[0]
    steps = plan_moves(conn, {**{s["id"]: s["slot_id"] for s in spools if s["in_cabinet"]}, **target}) if target else []
    for s in spools:
        if s["in_cabinet"] or s.get("manual_place"):
            continue
        try:   # #174: the reserve it belongs to may be one without storage unit
            dest = reserve_for(conn, s['line'])
        except InventoryError:
            continue
        if not s["slot_id"].startswith(re.sub(r"\d+$", "", dest)):
            steps.append({"spool": s, "from": s["slot_id"], "to": dest, "temp": False, "ready": True})
    return steps


# ---------------------------------------------------------------- scanning

def handle_scan(conn: sqlite3.Connection, tag: dict, ask_order: bool = False) -> dict:
    """Handle a scanned tag. Only changes data when the result is unambiguous. ask_order: an unscanned spool of a color
    that is in an open order is not linked right away, the page asks whether this one came with the order."""
    known = conn.execute(SPOOL_SELECT + " WHERE s.tray_uid = ?", (tag["tray_uid"],)).fetchone()
    if known is not None:
        if not known["tag_json"] and "hotend_min_c" in tag:
            conn.execute("UPDATE spools SET tag_json = ? WHERE id = ?", (json.dumps(tag), known["id"]))
        return {"kind": "known", "tag": tag, "spool": dict(known)}

    m = conn.execute("SELECT product_id FROM tag_map WHERE variant_id = ?",
                     (tag["variant_id"],)).fetchone()
    if m is None:  # the Bambu catalog knows the tag's variant id
        m = conn.execute("SELECT id AS product_id FROM products WHERE variant_id = ?",
                         (tag["variant_id"],)).fetchone()
    if m is None:
        return {"kind": "unmapped", "tag": tag, "candidates": candidates_for(conn, tag)}

    product_id = m["product_id"]
    if tag.get("color_rgba"):
        conn.execute("UPDATE products SET hex = ? WHERE id = ? AND hex IS NULL",
                     ("#" + tag["color_rgba"][:6], product_id))

    # An unscanned spool from the initial stock? Then link it (rod spool first).
    # (not one assigned by hand to an AMS slot: that one sits in the printer, not on the reader)
    seed = conn.execute(
        "SELECT id FROM spools WHERE product_id = ? AND tray_uid IS NULL AND status != 'empty' AND ams_slot IS NULL "
        "ORDER BY in_cabinet DESC, is_refill, id LIMIT 1", (product_id,)).fetchone()
    def link():
        _LINKED[seed["id"]] = dict(conn.execute("SELECT tag_uid, weight_g, production, tag_json, received_at FROM spools WHERE id = ?",
                                                (seed["id"],)).fetchone())      # for "No, it's a new spool" (unlink_new)
        _apply_tag(conn, seed["id"], tag)
        log(conn, seed["id"], "linked", f"Tag {tag['tray_uid'][:8]}")
        return {"kind": "linked", "tag": tag, "spool": get_spool(conn, seed["id"])}
    if seed is not None:
        from . import insights
        if not (ask_order and insights.next_order(conn, product_id)):
            return link()

    product = dict(conn.execute(
        "SELECT p.*, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id "
        "WHERE p.id = ?", (product_id,)).fetchone())
    try:
        prop = proposal(conn, product_id, product.get("line") or "")
    except InventoryError as e:     # no reserve: same color already on a rod, or the storage is full
        if seed is not None:
            return link()
        return {"kind": "duplicate", "tag": tag, "product": product, "msg": str(e)}
    prop["seed_slot"] = (get_spool(conn, seed["id"])["slot_id"] or "–") if seed is not None else None
    return {"kind": "new", "tag": tag, "product": product, "proposal": prop}


def proposal(conn: sqlite3.Connection, product_id: int, line: str) -> dict:
    """Where a new spool of this color goes (the proposal of a scan). BES-2: asked again when the slot proposed at the
    scan was taken meanwhile. Raises InventoryError when there is no place."""
    slot, in_cab = propose_slot(conn, product_id)
    try:            # where it would go as a spare (delivery scan: "to reserve")
        spare = slot if not in_cab else reserve_for(conn, line)
    except InventoryError:
        spare = None
    swap = None
    if not in_cab and cabinet_spool(conn, product_id) is None:
        # storage full and a new color: a rarely used color can make room (reserve with "rarely used colors")
        swap = rare_swap(conn, product_id)
        if swap:
            slot, in_cab = swap["slot_id"], 1
    older = None        # a stored spool of this color waits in a reserve: that one should get the slot first
    if in_cab and not swap:
        r = conn.execute("SELECT s.slot_id FROM spools s JOIN slots sl ON sl.id = s.slot_id WHERE s.product_id = ? AND s.in_cabinet = 0 "
                         "AND s.status = 'stored' AND sl.kind = 'overflow' ORDER BY s.id LIMIT 1", (product_id,)).fetchone()
        older = r["slot_id"] if r else None
    return {"slot_id": slot, "in_cabinet": in_cab, "reserve_id": spare, "swap": swap, "older": older,
            "full": not in_cab and cabinet_spool(conn, product_id) is None,
            # not full: the free slots are kept for other colors or take other materials
            "blocked": not in_cab and cabinet_spool(conn, product_id) is None and bool(free_cabinet_slots(conn))}


# spool id -> its tag fields before a scan linked it to an unscanned spool (gone after a restart)
_LINKED: dict = {}


def unlink_new(conn: sqlite3.Connection, spool_id: int, tag: dict) -> dict:
    """A scan linked this tag to an unscanned spool, but the spool scanned is a new one: the old spool gets back its
    state from before (no tag), the scanned one is stored as a new spool (see store_auto). Returns the new spool."""
    s = get_spool(conn, spool_id)
    last = conn.execute("SELECT action FROM events WHERE spool_id = ? ORDER BY id DESC LIMIT 1", (spool_id,)).fetchone()
    if not tag.get("tray_uid") or s["tray_uid"] != tag["tray_uid"] or not last or last["action"] != "linked":
        raise InventoryError("This spool was not just linked with that tag")
    b = _LINKED.get(spool_id) or {"tag_uid": None, "weight_g": s["weight_g"], "production": s["production"], "tag_json": None,
                                  "received_at": s["received_at"]}
    conn.execute("UPDATE spools SET tray_uid = NULL, tag_uid = ?, weight_g = ?, production = ?, tag_json = ?, received_at = ?, "
                 "updated_at = datetime('now', 'localtime') WHERE id = ?",
                 (b["tag_uid"], b["weight_g"], b["production"], b["tag_json"], b["received_at"], spool_id))
    log(conn, spool_id, "tag_released", tag["tray_uid"][:8])
    new, _ = store_auto(conn, tag, s["product_id"])
    _LINKED.pop(spool_id, None)
    return new


def _apply_tag(conn: sqlite3.Connection, spool_id: int, tag: dict) -> None:
    conn.execute(
        "UPDATE spools SET tray_uid = ?, tag_uid = ?, weight_g = ?, production = ?, "
        "tag_json = COALESCE(?, tag_json), "
        "received_at = COALESCE(received_at, date('now', 'localtime')), "
        "updated_at = datetime('now', 'localtime') WHERE id = ?",
        (tag["tray_uid"], tag.get("uid"), tag.get("weight_g"), tag.get("production"),
         json.dumps(tag) if "hotend_min_c" in tag else None, spool_id))


def candidates_for(conn: sqlite3.Connection, tag: dict) -> list:
    """Products that might match the tag: same line first, unmapped ones first."""
    rows = conn.execute(
        "SELECT p.id, p.color_name, p.name_en, p.name_de, p.bambu_no, p.hex, l.name AS line, "
        "  (SELECT COUNT(*) FROM tag_map t WHERE t.product_id = p.id) AS mapped "
        "FROM products p JOIN lines l ON l.id = p.line_id "
        "ORDER BY (l.name = ?) DESC, mapped, l.name, p.bambu_no",
        (tag.get("detailed_type", ""),)).fetchall()
    return [dict(r) for r in rows]


def map_variant(conn: sqlite3.Connection, variant_id: str, product_id: int) -> None:
    conn.execute("INSERT OR REPLACE INTO tag_map (variant_id, product_id) VALUES (?, ?)",
                 (variant_id, product_id))
    log(conn, None, "assigned", f"{variant_id} -> product {product_id}")


def create_product(conn: sqlite3.Connection, line: str, color_name: str,
                   bambu_no: Optional[str], hex_color: Optional[str]) -> int:
    """Create a product (and its line if needed). Returns the product id."""
    from .db import ZONES, DEFAULT_ZONE
    bambu_no = (bambu_no or "").strip() or None
    if bambu_no and not re.fullmatch(r"[0-9A-Za-z-]{1,16}", bambu_no):
        raise InventoryError("Please enter the Bambu Lab number as on the label (digits)")
    if hex_color and not re.fullmatch(r"#[0-9A-Fa-f]{6}", hex_color):
        hex_color = None
    conn.execute("INSERT OR IGNORE INTO lines (name, zone) VALUES (?, ?)",
                 (line, ZONES.get(line, DEFAULT_ZONE)))
    line_id = conn.execute("SELECT id FROM lines WHERE name = ?", (line,)).fetchone()["id"]
    cur = conn.execute("INSERT INTO products (line_id, color_name, name_de, name_en, bambu_no, hex) "
                       "VALUES (?, ?, ?, ?, ?, ?)",
                       (line_id, color_name, color_name, color_name, bambu_no or None, hex_color))
    return cur.lastrowid


def store_new(conn: sqlite3.Connection, tag: dict, product_id: int, slot_id: str,
              is_refill: bool = False, price: Optional[float] = None, manual: bool = False, not_ordered: bool = False, order: str = "",
              force: bool = False) -> dict:
    """Store a new (scanned) spool. manual: the user picked another slot than the suggested one.
    not_ordered (#180): an older spool scanned for the first time, it does not count as delivered for an open order.
    order: the recorded order it came with. force: also on a slot locked for something else."""
    if conn.execute("SELECT 1 FROM spools WHERE tray_uid = ?", (tag["tray_uid"],)).fetchone():
        raise InventoryError("This spool is already registered")
    in_cab = _check_target(conn, product_id, slot_id, None, force)
    cur = conn.execute(
        "INSERT INTO spools (product_id, is_refill, bought_refill, slot_id, in_cabinet, price, manual_place, not_ordered, order_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (product_id, 1 if is_refill else 0, 1 if is_refill else 0, slot_id, in_cab, price, 1 if manual else 0, 1 if not_ordered else 0, order or None))
    _apply_tag(conn, cur.lastrowid, tag)
    log(conn, cur.lastrowid, "stored", slot_id)
    return get_spool(conn, cur.lastrowid)


def store_auto(conn: sqlite3.Connection, tag: dict, product_id: int, reserve: bool = False, prefer: str = "") -> tuple:
    """Store a scanned spool without asking (spool, newly stored). The slot is chosen now, not when it was scanned: two spools
    scanned quickly one after the other would get the same one. prefer: the order being scanned, before all others."""
    old = conn.execute(SPOOL_SELECT + " WHERE s.tray_uid = ?", (tag["tray_uid"],)).fetchone()
    if old is not None:         # scanned twice (both sides of a spool), or another screen was faster
        return dict(old), False
    from . import insights
    o = (insights.next_order(conn, product_id, prefer) if prefer else None) or insights.next_order(conn, product_id) or {}
    slot = reserve_for(conn, _line_of(conn, product_id)) if reserve else propose_slot(conn, product_id)[0]
    return store_new(conn, tag, product_id, slot, bool(o.get("refill")), o.get("price"), order=o.get("order") or ""), True


def _check_target(conn: sqlite3.Connection, product_id: int, slot_id: str,
                  spool_id: Optional[int], force: bool = False) -> int:
    slot = conn.execute("SELECT * FROM slots WHERE id = ?", (slot_id,)).fetchone()
    if slot is None:
        raise InventoryError(f"Slot {slot_id} doesn't exist")
    if slot["kind"] == "overflow":
        return 0
    holder = conn.execute("SELECT id FROM spools WHERE slot_id = ? AND in_cabinet = 1",
                          (slot_id,)).fetchone()
    if holder is not None and holder["id"] != spool_id:
        raise InventoryError(f"Slot {slot_id} is occupied")
    same = color_blocks(conn, product_id, slot_id, (spool_id,))
    if same is not None:
        raise InventoryError(f"This filament is already in the cabinet ({same['slot_id']}). Further spools belong on the shelves.")
    if not force:
        _check_lock(conn, product_id, slot_id)
    return 1


def _check_lock(conn: sqlite3.Connection, product_id: int, slot_id: str) -> None:
    if not lock_fit(db.slot_locks(conn).get(slot_id), product_id, _line_id(conn, product_id)):
        raise InventoryError(f"Slot {slot_id} is locked for another filament")


def _pos_of(conn: sqlite3.Connection, slot_id: str) -> tuple:
    r = conn.execute("SELECT cabinet, row, pos FROM slots WHERE id = ? AND kind = 'cabinet'", (slot_id,)).fetchone()
    if r is None:
        raise InventoryError(f"Slot {slot_id} doesn't exist")
    return tuple(r)


def lock_slots(conn: sqlite3.Connection, slot_ids: list, what: Optional[str]) -> int:
    """Lock slots for what lies there: what = "color" (only this color may go there again) or "line" (every color of that
    line); a locked slot without a spool keeps what it was locked for. None = unlock."""
    n, locks = 0, db.slot_locks(conn)
    for sid in dict.fromkeys(slot_ids):
        pos = _pos_of(conn, sid)
        if what is None:
            n += conn.execute("DELETE FROM slot_locks WHERE cabinet = ? AND row = ? AND pos = ?", pos).rowcount
            continue
        r = conn.execute("SELECT s.product_id, p.line_id FROM spools s JOIN products p ON p.id = s.product_id "
                         "WHERE s.slot_id = ? AND s.in_cabinet = 1", (sid,)).fetchone()
        old = locks.get(sid) or {}
        pid = r["product_id"] if r else old.get("product_id")
        lid = r["line_id"] if r else old.get("line_id") or (_line_id(conn, pid) if pid else None)
        if not (pid if what == "color" else lid):
            raise InventoryError("Only a slot with a spool can be locked")
        conn.execute("INSERT OR REPLACE INTO slot_locks VALUES (?, ?, ?, ?, ?, 0)", (*pos, pid if what == "color" else None, lid if what != "color" else None))
        n += 1
    return n


def _lock_cab(conn: sqlite3.Connection, slot_id: str) -> bool:
    """The slot is in a storage with the option "lock" (each slot keeps its color)."""
    return conn.execute("SELECT 1 FROM slots WHERE id = ? AND cabinet IN (SELECT cabinet FROM lock_cabs)", (slot_id,)).fetchone() is not None


def _carry_locks(conn: sqlite3.Connection, moves: list, locks: dict) -> None:
    """Spools changed their storage slot by hand ([(product, from, to)]): a lock for their color goes along, the old slot
    is free. locks: how it was before. A slot that is locked for a line or for another color keeps its lock.
    A lock from the option "lock" of a storage only goes along into a storage with that option, else it stays."""
    cab = {r["id"] for r in conn.execute("SELECT id FROM slots WHERE kind = 'cabinet'")}
    own = [(pid, a, b) for pid, a, b in moves if a and b and a != b and (locks.get(a) or {}).get("product_id") == pid
           and (not locks[a]["auto"] or _lock_cab(conn, b))]
    gone = {a for _, a, _ in own}
    own = [(pid, a, b) for pid, a, b in own if b in cab and (b not in locks or b in gone or locks[b]["product_id"] == pid)]
    for _, a, _ in own:
        conn.execute("DELETE FROM slot_locks WHERE cabinet = ? AND row = ? AND pos = ?", _pos_of(conn, a))
    for pid, a, b in own:
        conn.execute("INSERT OR REPLACE INTO slot_locks VALUES (?, ?, ?, ?, NULL, ?)", (*_pos_of(conn, b), pid, locks[a]["auto"]))
    for pid, a, b in moves:     # a storage with the option "lock": who takes over a slot that got free that way
        if b in cab and b in gone and not any(b == x for _, _, x in own):
            conn.execute("INSERT OR IGNORE INTO slot_locks (cabinet, row, pos, product_id, auto) SELECT cabinet, row, pos, ?, 1 FROM slots "
                         "WHERE id = ? AND cabinet IN (SELECT cabinet FROM lock_cabs)", (pid, b))


# ---------------------------------------------------------------- actions

def take(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Take a spool out for printing; it keeps its slot and is marked as in use."""
    s = get_spool(conn, spool_id)
    if s["status"] == "empty":
        raise InventoryError("Spool is marked as empty")
    conn.execute("UPDATE spools SET status = 'in_use', updated_at = datetime('now','localtime'), "
                 "opened_at = COALESCE(opened_at, date('now','localtime')) WHERE id = ?", (spool_id,))
    log(conn, spool_id, "taken_out", s["slot_id"] or "")
    return get_spool(conn, spool_id)


def put_back(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Put a spool back into storage; spools without a slot get a new one."""
    s = get_spool(conn, spool_id)
    _unempty(conn, s)
    if s["status"] == "empty" or s["slot_id"] is None:
        slot, in_cab = propose_slot(conn, s["product_id"])
        conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ? WHERE id = ?",
                     (slot, in_cab, spool_id))
    conn.execute("UPDATE spools SET status = 'stored', needs_return = 0, ams_slot = NULL, "
                 "updated_at = datetime('now','localtime') WHERE id = ?", (spool_id,))
    _still_in_ams(conn, s)
    s = get_spool(conn, spool_id)
    log(conn, spool_id, "put_back", s["slot_id"])
    return s


def _count_empty(conn: sqlite3.Connection, n: int) -> None:
    """Change the count of empty spools (settings) once the action is saved: an action that fails changes nothing."""
    from . import settings
    db.after_commit(conn, lambda: settings.save({"empty_spools_delta": n}))


def _unempty(conn: sqlite3.Connection, s: dict) -> None:
    """A spool marked as empty by mistake comes back: the empty spool counted then is taken back (mark_empty)."""
    if s["status"] != "empty":
        return
    if s["empty_counted"] if s["empty_counted"] is not None else not s["is_refill"]:
        _count_empty(conn, -1)
    conn.execute("UPDATE spools SET empty_counted = NULL, empty_ams = NULL WHERE id = ?", (s["id"],))


def _still_in_ams(conn: sqlite3.Connection, s: dict) -> None:
    """Undo of "empty" for a spool (s: as it was while empty) that never left the AMS: it is in its AMS slot again."""
    if s["status"] == "empty" and s["empty_ams"]:
        hand = not s["tray_uid"] or s["tray_uid"].startswith("NFC-")      # assigned by hand, the AMS can't read it
        conn.execute("UPDATE spools SET status = 'in_use', ams_slot = ?, ams_bound = ? WHERE id = ?", (s["empty_ams"], 1 if hand else 0, s["id"]))
        ams_free_slot(conn, s["id"])


def mark_empty(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Spool used up: its slot becomes free. Returns a successor suggestion from the reserve."""
    s = get_spool(conn, spool_id)
    if s["status"] == "empty" and not (s["slot_id"] or s["in_cabinet"] or s["ams_slot"]):
        return {"spool": s, "freed_slot": None, "successor": None}      # already empty (double tap, two screens): nothing again
    freed = s["slot_id"] if s["in_cabinet"] else None
    conn.execute("UPDATE spools SET status = 'empty', in_cabinet = 0, slot_id = NULL, needs_return = 0, ams_slot = NULL, "
                 "updated_at = datetime('now','localtime') WHERE id = ?", (spool_id,))
    log(conn, spool_id, "empty", s["slot_id"] or "")
    conn.execute("UPDATE spools SET refill_ask = 0 WHERE id = ?", (spool_id,))
    if s["status"] != "empty":
        # a loose refill has no spool to give back; other brands only if their spools take refills (setting of the line)
        counted = (not s["is_refill"] or bool(s["ams_slot"])) and (not s["brand"] or bool(s["count_empty"]))
        if counted:
            _count_empty(conn, 1)   # the empty spool can now take a refill
        # still in the AMS: it keeps reporting the tag, the spool stays empty all the same (homeassistant.apply)
        conn.execute("UPDATE spools SET empty_counted = ?, empty_ams = ?, dryer_until = NULL WHERE id = ?", (1 if counted else 0, s["ams_slot"], spool_id))
    successor = None
    if not freed and s["ams_slot"] and cabinet_spool(conn, s["product_id"]) is None:
        # it gave its slot free in the AMS: the next one from the reserve gets a free slot instead
        if conn.execute("SELECT 1 FROM spools WHERE product_id = ? AND in_cabinet = 0 AND status = 'stored'", (s["product_id"],)).fetchone():
            try:
                slot, in_cab = propose_slot(conn, s["product_id"])
                freed = slot if in_cab else None
            except InventoryError:
                pass
    if freed:
        r = conn.execute(SPOOL_SELECT + " WHERE s.product_id = ? AND s.in_cabinet = 0 "
                         "AND s.status = 'stored' ORDER BY s.is_refill, s.id LIMIT 1",
                         (s["product_id"],)).fetchone()
        successor = _row(r)
    return {"spool": get_spool(conn, spool_id), "freed_slot": freed, "successor": successor}


def move(conn: sqlite3.Connection, spool_id: int, slot_id: str, manual: bool = False, force: bool = False) -> dict:
    """Move a spool to another slot (the target must be free or a shelf). manual: the user picked the slot
    on purpose, so "Reorganize" does not suggest moving it away again. force: also onto a slot locked for something else."""
    s = get_spool(conn, spool_id)
    in_cab = _check_target(conn, s["product_id"], slot_id, spool_id, force)
    locks = db.slot_locks(conn)
    _unempty(conn, s)
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ?, manual_place = ?, "
                 "status = CASE status WHEN 'empty' THEN 'stored' ELSE status END, "
                 "updated_at = datetime('now','localtime') WHERE id = ?",
                 (slot_id, in_cab, 1 if manual else 0, spool_id))
    if in_cab and s["in_cabinet"]:
        _carry_locks(conn, [(s["product_id"], s["slot_id"], slot_id)], locks)
    _still_in_ams(conn, s)
    log(conn, spool_id, "moved", f"{s['slot_id'] or 'hand'} -> {slot_id}")     # STA-9: from the hand, not "None"
    return get_spool(conn, spool_id)


def update_spool(conn: sqlite3.Connection, spool_id: int, fields: dict) -> dict:
    allowed = {"is_refill", "note", "received_at", "opened_at"}
    fields = {k: v for k, v in fields.items() if k in allowed or k == "used_empty_spool"}
    # checked first, so nothing is half saved: is_refill yes/no (also 1/0), a day not after today, a note of plain text
    if "is_refill" in fields and fields["is_refill"] not in (True, False):      # (1 == True, 0 == False)
        raise InventoryError("Invalid request")
    for k in ("received_at", "opened_at"):
        if k in fields and fields[k] is not None:
            v = str(fields[k])
            try:
                ok = bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", v)) and datetime.strptime(v, "%Y-%m-%d") <= datetime.now()
            except ValueError:
                ok = False
            if not ok:
                raise InventoryError("Invalid date")
            fields[k] = v
    if "note" in fields:
        if fields["note"] is not None and not isinstance(fields["note"], str):
            raise InventoryError("Invalid request")
        fields["note"] = fields["note"][:1000] if fields["note"] is not None else None
    if "is_refill" in fields:
        before = get_spool(conn, spool_id)["is_refill"]
        now = fields["is_refill"] = 1 if fields["is_refill"] else 0
        if now != before:
            conn.execute("UPDATE spools SET refill_ask = 0 WHERE id = ?", (spool_id,))
            # only the way back (refill now on an empty spool from the stock) uses up an empty spool,
            # and only when the user says so (asked in the browser)
            used = bool(not now and fields.get("used_empty_spool"))
            if used:
                _count_empty(conn, -1)
            # in the history, so a changed count of empty spools can be traced back
            log(conn, spool_id, "refill_on" if now else "refill_off", "empty spools −1" if used else "")
    for k, v in fields.items():
        if k in allowed:
            conn.execute(f"UPDATE spools SET {k} = ? WHERE id = ?", (v, spool_id))
    return get_spool(conn, spool_id)


# ---------------------------------------------------------------- queries

def overview(conn: sqlite3.Connection) -> dict:
    """Everything the storage view needs: slots with their spools, counts and spools to put back."""
    slots = [dict(r) for r in conn.execute("SELECT * FROM slots ORDER BY kind, cabinet, row, pos")]
    spools = [dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.status != 'empty' "
                                            "ORDER BY l.name, p.bambu_no")]
    used = last_used(conn)
    by_slot: dict = {}
    for sp in spools:
        sp["last_used"] = used.get(sp["id"])
        if sp["slot_id"]:
            by_slot.setdefault(sp["slot_id"], []).append(sp)
    for sl in slots:
        sl["spools"] = by_slot.get(sl["id"], [])
    locks = db.slot_locks(conn)
    if locks:            # what a locked slot is kept for (an empty one shows it)
        names = {r["id"]: dict(r) for r in conn.execute("SELECT p.*, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id "
                 "WHERE p.id IN (SELECT product_id FROM slot_locks)")}
        lines = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM lines WHERE id IN (SELECT line_id FROM slot_locks)")}
        for sl in slots:
            k = locks.get(sl["id"])
            if k:
                sl["lock"] = {"auto": k["auto"], "line_id": k["line_id"], "line": lines.get(k["line_id"]),
                              "product": names.get(k["product_id"])}
    stats = {
        "cabinet_slots": sum(1 for s in slots if s["kind"] == "cabinet"),
        "cabinet_used": sum(1 for s in spools if s["in_cabinet"]),
        # locked slots without a spool: not free for other colors
        "cabinet_locked": sum(1 for sl in slots if sl.get("lock") and not sl["spools"]),
        "spools": len(spools),
        "overflow": sum(1 for s in spools if not s["in_cabinet"] and s["slot_id"]),
        "unscanned": sum(1 for s in spools if not s["tray_uid"]),
        "to_return": sum(1 for s in spools if s.get("needs_return")),
        "in_ams": sum(1 for s in spools if s.get("ams_slot")),
        "in_use": sum(1 for s in spools if s["status"] == "in_use"),
    }
    # without a slot: in the AMS with the option "give their slot free" (or the storage is full). Lists have to show them too
    return {"slots": slots, "stats": stats, "loose": [sp for sp in spools if not sp["slot_id"]]}


def search(conn: sqlite3.Connection, q: str) -> dict:
    """Search by color, number, line or slot. Returns own spools and matching products not in stock."""
    m = re.fullmatch(r"#\s*(\d{1,7})", q.strip())
    if m:       # the spool number from the label (#27), also an empty spool
        sp = conn.execute(SPOOL_SELECT + " WHERE s.id = ?", (int(m.group(1)),)).fetchone()
        return {"spools": [dict(sp)] if sp else [], "missing": []}
    # BES-9: compared case-folded in Python (SQLite's LIKE folds ASCII only: "ü-s1", "GRÜN"); % and _ are plain characters
    conn.create_function("fold", 1, lambda v: str(v).casefold() if v is not None else None, deterministic=True)
    like = "%" + re.sub(r"([\\%_])", r"\\\1", q.strip().casefold()) + "%"
    lk = lambda x: f"fold({x}) LIKE ? ESCAPE '\\'"
    match = "(" + " OR ".join(lk(x) for x in ("p.name_de", "p.name_en", "p.bambu_no", "l.name",
                                              "(l.name || ' ' || p.name_de)", "(l.name || ' ' || p.name_en)")) + ")"
    spools = [dict(r) for r in conn.execute(
        SPOOL_SELECT + f" WHERE s.status != 'empty' AND ({match} OR {lk('s.slot_id')} OR {lk('s.note')}) "     # OPT-3: the note
        "ORDER BY s.in_cabinet DESC, l.name, p.bambu_no", (like,) * 8)]
    missing = [dict(r) for r in conn.execute(
        "SELECT p.*, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id "
        f"WHERE {match} AND NOT EXISTS (SELECT 1 FROM spools s WHERE s.product_id = p.id "
        "AND s.status != 'empty') ORDER BY l.name, p.bambu_no LIMIT 30", (like,) * 6)]
    return {"spools": spools, "missing": missing}


def catalog(conn: sqlite3.Connection) -> list:
    """All lines with all colors and the user's stock for each."""
    rows = conn.execute(
        "SELECT p.id, p.bambu_no, p.name_en, p.name_de, p.color_name, p.hex, p.colors, p.kind, "
        "  p.in_catalog, p.discontinued, p.sold_as, l.name AS line, l.shop_url, l.brand, "
        "  (SELECT COUNT(*) FROM spools s WHERE s.product_id = p.id AND s.status != 'empty') AS owned, "
        "  (SELECT slot_id FROM spools s WHERE s.product_id = p.id AND s.in_cabinet = 1) AS cabinet_slot, "
        "  EXISTS (SELECT 1 FROM spools s WHERE s.product_id = p.id) AS ever "      # had a spool once: default minimum applies
        "FROM products p JOIN lines l ON l.id = p.line_id WHERE COALESCE(l.brand, '') = '' "   # Bambu Lab lines only
        "ORDER BY l.name, p.bambu_no").fetchall()
    lines: dict = {}
    for r in rows:
        lines.setdefault(r["line"], []).append(dict(r))
    info = line_info()
    order = {n: i for i, n in enumerate(info.get("order", []))}
    out = []
    for name, products in lines.items():
        # colours Bambu Lab no longer sells do not count as missing (only shown when switched on in the options)
        active = [p for p in products if not p["discontinued"]]
        owned = sum(1 for p in active if p["owned"])
        out.append({"line": name, "total": len(active), "owned": owned,
                    "complete": owned == len(active), "products": products,
                    "info": {**info["lines"][name], "as_of": info.get("as_of")} if name in info.get("lines", {}) else None})
    # beta.15: material groups (PLA, PETG, ABS/ASA, TPU, engineering, supports), lines Bambu Lab no longer sells last in their group
    out.sort(key=lambda x: (order.get(x["line"], len(order)), x["line"]))
    return out


_LINE_INFO: dict = {}


def line_info() -> dict:
    """RRP, notes and order of the Bambu Lab lines (bambu_linien.json, as listed in the Bambu Lab store)."""
    if not _LINE_INFO:
        try:
            with open(Path(__file__).resolve().parent / "bambu_linien.json", encoding="utf-8") as f:
                _LINE_INFO.update(json.load(f))
        except (OSError, ValueError):
            pass
    return _LINE_INFO


def recent_events(conn: sqlite3.Connection, limit: int = 300) -> list:
    """The latest history entries (enough that a big rearrangement still fits, the page shows it as one entry)."""
    return [dict(r) for r in conn.execute(
        "SELECT e.*, p.color_name, p.name_en, p.name_de, p.hex, p.colors, s.is_refill, l.name AS line FROM events e "
        "LEFT JOIN spools s ON s.id = e.spool_id LEFT JOIN products p ON p.id = s.product_id "
        "LEFT JOIN lines l ON l.id = p.line_id ORDER BY e.id DESC LIMIT ?", (limit,))]


# ---------------------------------------------------------------- reset, bulk inventory

RESET_WORD = "RESET"


def reset_storage(conn: sqlite3.Connection) -> int:
    """Remove all spools. Catalog, tag mappings and slots stay."""
    n = conn.execute("SELECT COUNT(*) FROM spools").fetchone()[0]
    conn.execute("UPDATE events SET spool_id = NULL")
    conn.execute("DELETE FROM spools")
    conn.execute("DELETE FROM slot_locks")
    log(conn, None, "reset", f"{n} spools removed")
    return n


def batch_preview(conn: sqlite3.Connection, tag: dict, before: list = ()) -> dict:
    """Like handle_scan but without changing anything (for the bulk inventory list). before: the tags scanned earlier
    in the same list; those of the same color are stored first as batch_commit does, so a second spool of a color shows
    as new (not as the same unscanned spool of the stock) or as having no place."""
    began = not conn.in_transaction
    if began:       # the write lock right away: waits while the list is being stored instead of failing as "locked"
        conn.execute("BEGIN IMMEDIATE")
    conn.execute("SAVEPOINT preview")
    try:
        reserve = has_reserve(conn)
        for t in before:
            if t.get("tray_uid") == tag.get("tray_uid") or t.get("variant_id") != tag.get("variant_id"):
                continue
            p = handle_scan(conn, t)        # links an unscanned spool of the stock
            if p["kind"] == "new":
                try:
                    slot = reserve_for(conn, p["product"].get("line") or "") if reserve else propose_slot(conn, p["product"]["id"])[0]
                    store_new(conn, t, p["product"]["id"], slot)
                except InventoryError:
                    pass
        r = handle_scan(conn, tag)
    finally:
        conn.execute("ROLLBACK TO preview")
        conn.execute("RELEASE preview")
        if began:
            conn.rollback()
    return r


_TAG_FIELDS = ("tray_uid", "tag_uid", "weight_g", "production", "tag_json", "received_at")     # what _apply_tag sets


def batch_discard(conn: sqlite3.Connection, items: list) -> dict:
    """Undo a stored list ("Discard the scans", before anything was put away) as if it was never scanned. items:
    batch_commit's results. New spools are deleted, spools of the stock linked now lose the tag again, spools stored
    again are empty again. Only spools that still carry the scanned tag (changed meanwhile: left as they are)."""
    out = {"deleted": 0, "unlinked": 0, "emptied": 0}
    for x in items:
        sp, b = x.get("spool") or {}, x.get("before")
        row = conn.execute("SELECT * FROM spools WHERE id = ?", (sp.get("id"),)).fetchone()
        if row is None or not row["tray_uid"] or row["tray_uid"] != sp.get("tray_uid"):
            continue
        if x.get("action") == "new":
            delete_spool(conn, row["id"])
            out["deleted"] += 1
        elif x.get("action") == "linked" and b:
            conn.execute("UPDATE spools SET " + ", ".join(f"{k} = ?" for k in _TAG_FIELDS) + ", updated_at = datetime('now','localtime') "
                         "WHERE id = ?", (*(b.get(k) for k in _TAG_FIELDS), row["id"]))
            log(conn, row["id"], "tag_released", f"Tag {row['tray_uid'][:8]}")
            out["unlinked"] += 1
        elif x.get("action") == "restored" and b and row["status"] != "empty":
            conn.execute("UPDATE spools SET status = 'empty', slot_id = NULL, in_cabinet = 0, needs_return = ?, ams_slot = ?, "
                         "empty_counted = ?, empty_ams = ?, manual_place = ?, updated_at = datetime('now','localtime') WHERE id = ?",
                         (b.get("needs_return") or 0, b.get("ams_slot"), b.get("empty_counted"), b.get("empty_ams"),
                          b.get("manual_place") or 0, row["id"]))
            if b.get("empty_counted") if b.get("empty_counted") is not None else not row["is_refill"]:
                _count_empty(conn, 1)       # as _unempty took it back
            log(conn, row["id"], "empty", row["slot_id"] or "")
            out["emptied"] += 1
    return out


def batch_commit(conn: sqlite3.Connection, tags: list, reserve: bool = False, from_order: bool = False,
                 restore: tuple = ()) -> list:
    """Store all collected spools, sorted by line and number so neighbours on the rods match.
    reserve: all new spools go to the reserve of their storage instead of a slot.
    from_order: spools of colors in an open order came with it (price and refill from there), else they are older stock.
    restore: tray uids of spools marked as empty that are stored again (the page asked), like new ones ("restored").
    Returns the placement list sorted by slot; linked and restored spools carry "before" (for batch_discard)."""
    from . import insights
    results = []
    previews = [(t, batch_preview(conn, t)) for t in tags]
    untagged = {r["id"]: dict(r) for r in conn.execute(        # spools of the stock that a scan may link now
        "SELECT id, " + ", ".join(_TAG_FIELDS) + " FROM spools WHERE tray_uid IS NULL")}

    def order(item):
        r = item[1]
        prod = r.get("product") or r.get("spool") or {}
        return db.sort_key(prod.get("line") or "", prod.get("bambu_no"))

    for tag, _ in sorted(previews, key=order):
        r = handle_scan(conn, tag, ask_order=from_order)
        if r["kind"] == "new":
            if reserve:
                slot = reserve_for(conn, r["product"].get("line") or _line_of(conn, r["product"]["id"]))
            else:
                slot, _cab = propose_slot(conn, r["product"]["id"])
            o = insights.next_order(conn, r["product"]["id"])
            mine = (o or {}) if from_order else {}
            spool = store_new(conn, tag, r["product"]["id"], slot, bool(mine.get("refill")), mine.get("price"),
                              not_ordered=bool(o) and not from_order, order=mine.get("order") or "")
            results.append({"action": "new", "spool": spool})
        elif r["kind"] == "duplicate":
            results.append({"action": "duplicate", "tag": tag, "product": r["product"]})
        elif r["kind"] == "known" and r["spool"]["status"] == "empty" and tag["tray_uid"] in restore:
            sp = r["spool"]
            try:
                slot = reserve_for(conn, sp["line"]) if reserve else propose_slot(conn, sp["product_id"])[0]
            except InventoryError:          # no place at all: it stays marked as empty
                results.append({"action": "known", "spool": sp})
                continue
            before = {k: sp[k] for k in ("needs_return", "ams_slot", "empty_counted", "empty_ams", "manual_place")}
            _unempty(conn, sp)
            conn.execute("UPDATE spools SET status = 'stored', slot_id = ?, in_cabinet = ?, needs_return = 0, ams_slot = NULL, "
                         "updated_at = datetime('now','localtime') WHERE id = ?", (slot, _check_target(conn, sp["product_id"], slot, sp["id"]), sp["id"]))
            log(conn, sp["id"], "put_back", slot)
            results.append({"action": "restored", "spool": get_spool(conn, sp["id"]), "before": before})
        elif r["kind"] == "linked":
            results.append({"action": "linked", "spool": r["spool"], "before": untagged.get(r["spool"]["id"])})
        elif r["kind"] == "known":
            results.append({"action": "known", "spool": r["spool"]})
        else:
            results.append({"action": "unknown", "tag": tag})

    def place(x):
        sid = (x.get("spool") or {}).get("slot_id") or "ZZZ"
        s = conn.execute("SELECT kind, cabinet, row, pos FROM slots WHERE id = ?", (sid,)).fetchone()
        return (0, s["cabinet"], s["row"], s["pos"]) if s and s["kind"] == "cabinet" else \
               (1, s["cabinet"], s["row"], 0) if s else (2, "", 0, 0)
    results.sort(key=place)
    return results


def _hex_dist(a: str, b: str) -> int:
    try:
        x, y = bytes.fromhex(a.lstrip("#")[:6]), bytes.fromhex(b.lstrip("#")[:6])
    except (ValueError, AttributeError):
        return 10 ** 6
    if len(x) != 3 or len(y) != 3:
        return 10 ** 6
    return sum((i - j) ** 2 for i, j in zip(x, y))


def ams_products(conn: sqlite3.Connection, tray: dict) -> list:
    """Products matching an AMS spool exactly (same Bambu material id and color)."""
    hexc = (tray.get("color") or "")[:7].lower()
    return [r["id"] for r in conn.execute(
        "SELECT p.id FROM products p WHERE p.material_id = ? AND lower(p.hex) = ? ORDER BY p.in_catalog DESC, p.id",
        (tray.get("filament_id"), hexc)).fetchall()]


def ams_candidates(conn: sqlite3.Connection, tray: dict, limit: int = 30) -> list:
    """Products to pick from when the AMS color is not in the catalog: same material first, then by color."""
    hexc = (tray.get("color") or "")[:7].lower()
    rows = [dict(r) for r in conn.execute(
        "SELECT p.id, p.color_name, p.name_en, p.name_de, p.bambu_no, p.hex, p.material_id, l.name AS line "
        "FROM products p JOIN lines l ON l.id = p.line_id WHERE p.in_catalog = 1 OR EXISTS "
        "(SELECT 1 FROM spools s WHERE s.product_id = p.id)").fetchall()]
    same = tray.get("filament_id") or ""
    typ = (tray.get("type") or "").upper()
    for r in rows:
        r["same"] = bool(same) and r["material_id"] == same
        r["dist"] = _hex_dist(r["hex"] or "", hexc)
    # nothing with the same material id: fall back to lines named like the AMS type (e.g. "PLA")
    if not any(r["same"] for r in rows) and typ:
        for r in rows:
            r["same"] = (r["line"] or "").upper().split(" ")[0] == typ.split(" ")[0]
    rows.sort(key=lambda r: (not r["same"], r["dist"]))
    return [{k: r[k] for k in ("id", "color_name", "name_en", "name_de", "bambu_no", "hex", "line", "same")}
            for r in rows[:limit]]


def adopt_ams(conn: sqlite3.Connection, tray: dict, product_id: Optional[int] = None, from_order: Optional[bool] = None,
              order: Optional[str] = None) -> dict:
    """Take over a spool that sits in the AMS without scanning it (the AMS has read its Bambu tag).

    An unscanned spool of the same color already in storage is linked (no second spool). Otherwise a new spool
    is added with a storage slot. product_id: chosen by the user when the color is not in the catalog.
    from_order: the color is in an open order and the spool came with it (True: always a new spool, with the price and
    refill of the order) or not (False: it does not count as delivered). order: which one, with several."""
    from . import insights
    uuid = (tray.get("tray_uuid") or "").upper()
    if not uuid:
        raise InventoryError("There is no spool with a Bambu tag in this AMS slot")
    if conn.execute("SELECT 1 FROM spools WHERE tray_uid = ?", (uuid,)).fetchone():
        raise InventoryError("This spool is already in storage")
    if product_id is None:
        prods = ams_products(conn, tray)
        if not prods:
            hexc = (tray.get("color") or "")[:7].lower()
            raise InventoryError(f"Color {hexc} ({tray.get('label') or tray.get('type')}) not found in the catalog")
        product_id = prods[0]
    elif conn.execute("SELECT 1 FROM products WHERE id = ?", (product_id,)).fetchone() is None:
        raise InventoryError("Color not found")
    try:
        weight = int(float(tray.get("tray_weight") or 0)) or None
    except ValueError:
        weight = None
    tag = {"tray_uid": uuid, "uid": (tray.get("tag_uid") or "")[:8].upper() or None, "weight_g": weight, "production": None}
    # an unscanned spool of this color (added by hand or from the initial stock): link it, rod spool first
    seed = conn.execute(
        "SELECT id FROM spools WHERE product_id = ? AND tray_uid IS NULL AND status != 'empty' AND ams_slot IS NULL "
        "ORDER BY in_cabinet DESC, (opened_at IS NOT NULL) DESC, is_refill, id LIMIT 1", (product_id,)).fetchone()
    if seed is not None and not from_order:
        sid = seed["id"]
        _apply_tag(conn, sid, tag)
        if not conn.execute("SELECT slot_id FROM spools WHERE id = ?", (sid,)).fetchone()["slot_id"]:
            slot, in_cab = propose_slot(conn, product_id)
            conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ? WHERE id = ?", (slot, in_cab, sid))
        log(conn, sid, "linked", f"Tag {uuid[:8]}")
        linked = True
    else:
        slot, in_cab = propose_slot(conn, product_id)
        o = (insights.next_order(conn, product_id, order) if from_order is not False else None) or {}
        refill = 1 if o.get("refill") else 0
        cur = conn.execute("INSERT INTO spools (product_id, slot_id, in_cabinet, price, is_refill, bought_refill, not_ordered, order_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                           (product_id, slot, in_cab, o.get("price"), refill, refill, 1 if from_order is False else 0, o.get("order") or None))
        sid = cur.lastrowid
        _apply_tag(conn, sid, tag)
        log(conn, sid, "stored", f"{slot} (taken over from AMS)")
        linked = False
    remain = tray.get("remain")
    conn.execute("UPDATE spools SET status = 'in_use', ams_slot = ?, printer_id = ?, needs_return = 0, "
                 "opened_at = COALESCE(opened_at, date('now','localtime')), "
                 "remain_pct = COALESCE(?, remain_pct) WHERE id = ?",
                 (tray.get("name"), tray.get("printer") or "p1",
                  remain if isinstance(remain, (int, float)) and remain > 0 else None, sid))      # 0 %: just put in, not measured yet
    if not linked:
        sib = cabinet_sibling(conn, sid)
        if sib and not sib["opened_at"] and sib["status"] == "stored":
            swap_with_cabinet(conn, sid)
    log(conn, sid, "to_ams", tray.get("name") or "")
    conn.execute("UPDATE spools SET refill_ask = 1 WHERE id = ? AND is_refill = 1", (sid,))
    ams_free_slot(conn, sid)
    return {**get_spool(conn, sid), "linked": linked}


def _no_tag_tray(tray: dict) -> bool:
    """An occupied AMS slot or external holder whose spool has no Bambu tag (the printer only knows the material
    set by hand). An AMS slot also counts when the AMS reports a spool but no material is set for it."""
    typ = (tray.get("type") or "").strip()
    name = str(tray.get("name") or "")
    if tray.get("tray_uuid") or not (name.startswith("AMS ") or name.startswith("External spool")):
        return False
    if name.startswith("External spool"):   # #111: no sensor there, a spool can be assigned even without a material set
        return True
    return (bool(typ) and typ.lower() != "empty") or (name.startswith("AMS ") and tray.get("occupied") is True)


def assign_candidates(conn: sqlite3.Connection, tray: dict, refill: bool = False) -> list:
    """Spools from storage that may sit in this AMS slot: not empty, not in an AMS. Spools without a Bambu tag first,
    then the same material (AMS type vs. line name), then the closest color.
    refill: put in during a print (the AMS reads a chip only afterwards): spools from the reserve first, oldest first,
    the same color first; once the AMS reads the chip, PixxelSpool corrects a wrong guess by itself."""
    hexc = (tray.get("color") or "")[:7].lower()
    typ = (tray.get("type") or "").upper().split(" ")[0]
    rows = [dict(r) for r in conn.execute(
        SPOOL_SELECT + " WHERE s.status != 'empty' AND s.ams_slot IS NULL").fetchall()]
    for r in rows:
        uid = r["tray_uid"] or ""
        r["chip"] = bool(uid) and not uid.startswith("NFC-")
        r["same"] = bool(typ) and typ in (r["line"] or "").upper().replace("-", " ").split(" ")
        r["dist"] = _hex_dist(r["hex"] or "", hexc)
    if refill:
        for r in rows:
            r["reserve"] = bool(r["slot_id"]) and not r["in_cabinet"]
        rows.sort(key=lambda r: (not r["reserve"], r["dist"] > 3000 if hexc else False, not r["same"], r["received_at"] or "9999", r["id"]))
    else:
        rows.sort(key=lambda r: (r["chip"], not r["same"], r["dist"], r["id"]))
    return [{k: r.get(k) for k in ("id", "line", "brand", "color_name", "name_en", "name_de", "hex", "colors", "slot_id",
                                   "remain_pct", "status", "tray_uid", "same", "chip", "opened_at", "weight_g", "net_g", "reserve")}
            for r in rows]


def assign_ams(conn: sqlite3.Connection, tray: dict, spool_id: int) -> dict:
    """Tell PixxelSpool which stored spool sits in an AMS slot without a Bambu tag. The spool then counts
    as in the AMS (its storage slot stays reserved) until the slot is empty again; finished prints use it up."""
    if not _no_tag_tray(tray):
        raise InventoryError("Only a spool without a Bambu tag in an AMS slot can be assigned")
    pid = tray.get("printer") or "p1"
    if conn.execute("SELECT 1 FROM spools WHERE ams_slot = ? AND printer_id = ? AND ams_bound = 1",
                    (tray["name"], pid)).fetchone():
        raise InventoryError("A spool is already assigned to this AMS slot")
    s = get_spool(conn, spool_id)
    if s["status"] == "empty":
        raise InventoryError("Spool is marked as empty")
    if s["ams_slot"]:
        raise InventoryError("This spool is already in the AMS")
    # what it was before, with its slot ("stored@S-1-2"), for a wrong choice (unbind_back)
    conn.execute("UPDATE spools SET ams_prev = (CASE WHEN needs_return = 1 THEN 'return' ELSE status END) || COALESCE('@' || slot_id, ''), "
                 "status = 'in_use', ams_slot = ?, printer_id = ?, ams_bound = 1, ams_auto = 0, dryer_until = NULL, "
                 "needs_return = 0, updated_at = datetime('now','localtime') WHERE id = ?", (tray["name"], pid, spool_id))
    if s["slot_id"] is None:
        slot, in_cab = propose_slot(conn, s["product_id"])
        conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ? WHERE id = ?", (slot, in_cab, spool_id))
    log(conn, spool_id, "to_ams", tray["name"])
    ams_free_slot(conn, spool_id)
    return get_spool(conn, spool_id)


def unbind_back(conn: sqlite3.Connection, spool_id: int) -> None:
    """A spool assigned by hand to an AMS slot was the wrong one: it is where it was before, on its old slot too."""
    s = get_spool(conn, spool_id)
    prev, _, slot = str(s["ams_prev"] or "").partition("@")
    prev = prev if prev in ("stored", "in_use", "return") else "stored"
    conn.execute("UPDATE spools SET status = ?, ams_slot = NULL, printer_id = NULL, needs_return = ?, ams_bound = 0, ams_prev = NULL, "
                 "updated_at = datetime('now','localtime') WHERE id = ?",
                 ("in_use" if prev == "return" else prev, 1 if prev == "return" else 0, spool_id))
    if not s["slot_id"]:        # it had given its slot free (option "ams_frees")
        if slot:
            try:
                conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ? WHERE id = ?",
                             (slot, _check_target(conn, s["product_id"], slot, spool_id), spool_id))
            except InventoryError:
                pass
        ams_back_slot(conn, spool_id)


def unassign_ams(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Undo a wrong assignment: the spool is back where it was before, no "put back" reminder."""
    s = get_spool(conn, spool_id)
    if not s["ams_bound"] or not s["ams_slot"]:
        raise InventoryError("This spool was not assigned by hand")
    unbind_back(conn, spool_id)
    log(conn, spool_id, "from_ams", "assignment undone")
    return get_spool(conn, spool_id)


def use_grams(conn: sqlite3.Connection, spool_id: int, grams: float) -> None:
    """A print used this many grams of a spool the AMS can't measure (no Bambu tag): lower its remaining percent.
    Unknown remaining amount counts as a full spool, like in the statistics."""
    s = get_spool(conn, spool_id)
    if grams <= 0 or s["status"] == "empty":
        return
    net = float(s["weight_g"] or s["net_g"] or 1000)
    base = float(s["remain_pct"]) if s["remain_pct"] is not None else 100.0
    pct = round(max(0.0, base - grams * 100 / net), 1)
    conn.execute("UPDATE spools SET remain_pct = ?, opened_at = COALESCE(opened_at, date('now','localtime')), "
                 "updated_at = datetime('now','localtime') WHERE id = ?", (pct, spool_id))
    conn.execute("INSERT INTO usage (spool_id, remain_pct) VALUES (?, ?)", (spool_id, pct))


def refill_on_spool(conn: sqlite3.Connection, spool_id: int, used_empty_spool: bool) -> dict:
    """A refill was found in the AMS, so it now sits on a spool: it is no longer a refill. used_empty_spool:
    the user took that spool from the stock of empty spools (counter −1)."""
    s = get_spool(conn, spool_id)
    conn.execute("UPDATE spools SET refill_ask = 0, is_refill = 0 WHERE id = ?", (spool_id,))
    if s["is_refill"]:
        if used_empty_spool:
            _count_empty(conn, -1)
        log(conn, spool_id, "refill_off", "empty spools −1" if used_empty_spool else "")
    return get_spool(conn, spool_id)


def cabinet_sibling(conn: sqlite3.Connection, spool_id: int) -> Optional[dict]:
    s = get_spool(conn, spool_id)
    if s["in_cabinet"] or s["status"] == "empty":
        return None
    return _row(conn.execute(SPOOL_SELECT + " WHERE s.product_id = ? AND s.in_cabinet = 1 AND s.id != ?",
                             (s["product_id"], spool_id)).fetchone())


def swap_with_cabinet(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Put this spool on the rod and the current rod spool of the same color in its place (e.g. the shelf)."""
    s = get_spool(conn, spool_id)
    if s["status"] == "empty":
        raise InventoryError("Spool is marked as empty")
    other = cabinet_sibling(conn, spool_id)
    if other is None:
        raise InventoryError("No spool of the same color on a rod")
    cab_slot, my_slot = other["slot_id"], s["slot_id"] or default_overflow(conn)
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 0, updated_at = datetime('now','localtime') WHERE id = ?",
                 (my_slot, other["id"]))
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 1, updated_at = datetime('now','localtime') WHERE id = ?",
                 (cab_slot, spool_id))
    log(conn, spool_id, "swapped", f"{my_slot} -> {cab_slot}")
    log(conn, other["id"], "swapped", f"{cab_slot} -> {my_slot}")
    return {"spool": get_spool(conn, spool_id), "other": get_spool(conn, other["id"])}


def swap_spools(conn: sqlite3.Connection, spool_id: int, other_id: int, force: bool = False) -> dict:
    """Exchange the places of two spools (moving a spool onto an occupied rod slot). Locks for their colors go along.
    force: also onto a slot that stays locked for something else."""
    a, b = get_spool(conn, spool_id), get_spool(conn, other_id)
    if "empty" in (a["status"], b["status"]):      # an empty spool has no place to give
        raise InventoryError("Spool is marked as empty")
    if a["id"] == b["id"] or not b["slot_id"]:
        raise InventoryError("Swapping only works with another spool in a place")
    a_slot, b_slot = a["slot_id"] or default_overflow(conn), b["slot_id"]
    if a_slot == b_slot:
        raise InventoryError("Both spools are already in the same place")
    kind = {r["id"]: r["kind"] for r in conn.execute("SELECT id, kind FROM slots WHERE id IN (?, ?)", (a_slot, b_slot))}
    for sp, slot in ((a, b_slot), (b, a_slot)):
        if kind.get(slot) == "cabinet":        # one rod spool per filament: a third spool of that color blocks it
            same = color_blocks(conn, sp["product_id"], slot, (a["id"], b["id"]))
            if same is not None:
                raise InventoryError(f"This filament is already in the cabinet ({same['slot_id']}). Further spools belong on the shelves.")
    locks, moves = db.slot_locks(conn), [(a["product_id"], a_slot, b_slot), (b["product_id"], b_slot, a_slot)]
    both = kind.get(a_slot) == kind.get(b_slot) == "cabinet"
    for (pid, frm, to), (other, _, _) in zip(moves, reversed(moves)):
        # the other color's lock goes along to frm (_carry_locks), unless frm stays locked for a line or a third color
        goes = both and (locks.get(to) or {}).get("product_id") == other \
            and (frm not in locks or locks[frm]["product_id"] in (pid, other)) and (not locks[to]["auto"] or _lock_cab(conn, frm))
        if not force and not goes:
            _check_lock(conn, pid, to)
    # rod slots are unique: free the first one before the two spools change places
    conn.execute("UPDATE spools SET slot_id = NULL, in_cabinet = 0 WHERE id = ?", (a["id"],))
    for sp, slot in ((b, a_slot), (a, b_slot)):
        conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ?, updated_at = datetime('now','localtime') WHERE id = ?",
                     (slot, 1 if kind.get(slot) == "cabinet" else 0, sp["id"]))
    if both:
        _carry_locks(conn, moves, locks)
    log(conn, a["id"], "swapped", f"{a_slot} -> {b_slot}")
    log(conn, b["id"], "swapped", f"{b_slot} -> {a_slot}")
    return {"spool": get_spool(conn, a["id"]), "other": get_spool(conn, b["id"])}


_KEEP_IN_PRINT = ("product_id", "line", "brand", "color_name", "name_en", "name_de", "hex", "colors", "swatch", "bambu_no")


def _forget_in_prints(conn: sqlite3.Connection, s: dict) -> None:
    """Prints that used a spool being deleted keep its line and color as text (like the history does) instead of its id:
    a new spool may later get the same id and the old prints would show it, its price and its color (STA-2)."""
    like = f'%"spool_id": {int(s["id"])}%'
    keep = {k: s.get(k) for k in _KEEP_IN_PRINT}

    def forget(detail: list) -> bool:
        hit = False
        for d in detail:
            if isinstance(d, dict) and d.get("spool_id") == s["id"]:
                d.update(keep, spool_id=None)
                hit = True
        return hit
    for r in conn.execute("SELECT id, detail FROM prints WHERE detail LIKE ?", (like,)).fetchall():
        try:
            detail = json.loads(r["detail"] or "[]")
        except ValueError:
            continue
        if forget(detail):
            conn.execute("UPDATE prints SET detail = ? WHERE id = ?", (json.dumps(detail), r["id"]))
    for r in conn.execute("SELECT id, row FROM prints_trash WHERE row LIKE ?", (like.replace('"', '\\"'),)).fetchall():
        try:
            row = json.loads(r["row"])
            detail = json.loads(row.get("detail") or "[]")
        except (ValueError, AttributeError):
            continue
        if forget(detail):
            row["detail"] = json.dumps(detail)
            conn.execute("UPDATE prints_trash SET row = ? WHERE id = ?", (json.dumps(row), r["id"]))


def delete_spool(conn: sqlite3.Connection, spool_id: int) -> None:
    """Delete a spool completely (e.g. added by mistake). History entries are kept as text."""
    s = get_spool(conn, spool_id)
    conn.execute("DELETE FROM usage WHERE spool_id = ?", (spool_id,))
    conn.execute("UPDATE events SET spool_id = NULL WHERE spool_id = ?", (spool_id,))
    _forget_in_prints(conn, s)
    conn.execute("DELETE FROM spools WHERE id = ?", (spool_id,))
    log(conn, None, "deleted", f"{s['line']} {s.get('color_name') or ''} ({s['slot_id'] or '–'})".strip())


BULK_ACTIONS = ("price", "empty", "reserve", "dried", "delete")


def bulk(conn: sqlite3.Connection, ids: list, action: str, price=None) -> dict:
    """Apply one action to several spools. Spools where it is not possible are skipped and reported."""
    if action not in BULK_ACTIONS:
        raise InventoryError("Unknown action")
    if action == "price":
        from .brands import _price
        price = _price(price)
    done, skipped = 0, []
    undo = []           # what the action overwrote, so it can be taken back (price, dried, reserve)
    first_event = conn.execute("SELECT COALESCE(MAX(id), 0) FROM events").fetchone()[0]
    for sid in dict.fromkeys(int(i) for i in ids or []):
        try:
            if action in ("price", "dried", "reserve"):
                before = get_spool(conn, sid)
                undo.append({"id": sid, "price": before.get("price"), "dried_at": before.get("dried_at"),
                             "slot_id": before.get("slot_id"), "in_cabinet": before.get("in_cabinet")})
            if action == "price":
                get_spool(conn, sid)
                conn.execute("UPDATE spools SET price = ? WHERE id = ?", (price, sid))
            elif action == "empty":
                mark_empty(conn, sid)
            elif action == "reserve":
                to_reserve(conn, sid)
            elif action == "dried":
                get_spool(conn, sid)
                conn.execute("UPDATE spools SET dried_at = date('now','localtime') WHERE id = ?", (sid,))
                log(conn, sid, "dried", "")
            elif action == "delete":
                delete_spool(conn, sid)
            done += 1
        except InventoryError as e:
            if undo and undo[-1]["id"] == sid:
                undo.pop()
            skipped.append({"id": sid, "error": str(e)})
    return {"done": done, "skipped": skipped, "undo": {"action": action, "items": undo, "after_event": first_event} if undo else None}


def bulk_undo(conn: sqlite3.Connection, data: dict) -> dict:
    """Take back the last bulk action: restore price / drying date, or move spools back from the reserve
    onto their rod if it is still free. The history entries the action wrote are removed again."""
    action, items, after = data["action"], data["items"], int(data.get("after_event") or 0)
    done, skipped = 0, []
    for it in items:
        sid = int(it["id"])
        now = conn.execute("SELECT product_id, status, in_cabinet FROM spools WHERE id = ?", (sid,)).fetchone()
        if now is None:         # deleted in the meantime
            skipped.append({"id": sid, "error": "Spool not found"})
            continue
        if action == "price":
            conn.execute("UPDATE spools SET price = ? WHERE id = ?", (it["price"], sid))
        elif action == "dried":
            conn.execute("UPDATE spools SET dried_at = ? WHERE id = ?", (it["dried_at"], sid))
            conn.execute("DELETE FROM events WHERE id > ? AND spool_id = ? AND action = 'dried'", (after, sid))
        elif action == "reserve":
            # changed since (used up, back on a rod), or its slot is gone, taken, locked or its color lies there by now: as it is
            try:
                if now["status"] == "empty":
                    raise InventoryError("Spool is marked as empty")
                if now["in_cabinet"]:
                    raise InventoryError("Spool is already on a rod")
                in_cab = _check_target(conn, now["product_id"], it["slot_id"], sid)
            except InventoryError as e:
                skipped.append({"id": sid, "error": str(e)})
                continue
            conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = ?, updated_at = datetime('now','localtime') WHERE id = ?",
                         (it["slot_id"], in_cab, sid))
            conn.execute("DELETE FROM events WHERE id > ? AND spool_id = ? AND action = 'to_reserve'", (after, sid))
        done += 1
    return {"done": done, "skipped": skipped}


def to_reserve(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Move a spool from its rod to its cabinet's shelf (reserve); the rod slot becomes free."""
    s = get_spool(conn, spool_id)
    if not s["in_cabinet"]:
        raise InventoryError("Spool is already in the reserve")
    target = reserve_for(conn, s['line'])
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 0, updated_at = datetime('now','localtime') WHERE id = ?",
                 (target, spool_id))
    log(conn, spool_id, "to_reserve", f"{s['slot_id']} -> {target}")
    return {"spool": get_spool(conn, spool_id), "freed": s["slot_id"]}


def to_live(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Move a spool from the reserve onto a rod: swaps with the same color or takes a free slot."""
    s = get_spool(conn, spool_id)
    if s["status"] == "empty":
        raise InventoryError("Spool is marked as empty")
    if s["in_cabinet"]:
        raise InventoryError("Spool is already on a rod")
    slot, in_cab = propose_slot(conn, s["product_id"])
    if not in_cab and cabinet_sibling(conn, spool_id):
        return swap_with_cabinet(conn, spool_id)
    if not in_cab:
        raise InventoryError("No free rod found")
    conn.execute("UPDATE spools SET slot_id = ?, in_cabinet = 1, updated_at = datetime('now','localtime') WHERE id = ?",
                 (slot, spool_id))
    log(conn, spool_id, "to_live", f"{s['slot_id']} -> {slot}")
    return {"spool": get_spool(conn, spool_id), "other": None}


def add_manual(conn: sqlite3.Connection, product_id: int, reserve: bool = False, price: Optional[float] = None,
               from_order: Optional[bool] = None, order: Optional[str] = None) -> dict:
    """Add a spool without scanning (e.g. still sealed in foil). When it is scanned later, handle_scan links
    the tag to it instead of creating a duplicate. from_order, order: as in adopt_ams."""
    from . import insights
    if not conn.execute("SELECT 1 FROM products WHERE id = ?", (product_id,)).fetchone():
        raise InventoryError("Color not found")     # e.g. an own color deleted on another screen
    o = (insights.next_order(conn, product_id, order) if from_order is not False else None) or {}
    refill = 1 if o.get("refill") else 0
    price = o.get("price") if price is None else price
    line = _line_of(conn, product_id)
    slot, in_cab = (reserve_for(conn, line), 0) if reserve else propose_slot(conn, product_id)
    cur = conn.execute("INSERT INTO spools (product_id, slot_id, in_cabinet, note, received_at, price, is_refill, bought_refill, not_ordered, order_id) "
                       "VALUES (?, ?, ?, NULL, date('now','localtime'), ?, ?, ?, ?, ?)",
                       (product_id, slot, in_cab, price, refill, refill, 1 if from_order is False else 0, o.get("order") or None))
    log(conn, cur.lastrowid, "stored", f"{slot} (manual, not scanned yet)")
    return get_spool(conn, cur.lastrowid)


# ------------------------------------------------------------------ retrofitted tags (NTAG stickers)

def unlinked_spools(conn: sqlite3.Connection) -> list:
    """Spools without a tag that can get a sticker."""
    return [dict(r) for r in conn.execute(
        SPOOL_SELECT + " WHERE s.tray_uid IS NULL AND s.status != 'empty' ORDER BY l.name, p.color_name, s.id")]


def plain_scan(conn: sqlite3.Connection, tag: dict) -> dict:
    known = conn.execute(SPOOL_SELECT + " WHERE s.tray_uid = ?", (tag["tray_uid"],)).fetchone()
    if known is not None:
        return {"kind": "known", "tag": None, "spool": dict(known)}
    return {"kind": "plain", "tag": tag, "unlinked": unlinked_spools(conn)}


def link_plain(conn: sqlite3.Connection, spool_id: int, tag: dict) -> dict:
    """Link a retrofitted sticker (NFC-<UID>) to a spool without a tag."""
    uid = str(tag.get("uid") or "").upper()
    if not uid or not re.fullmatch(r"[0-9A-F]{8,20}", uid) or tag.get("tray_uid") != "NFC-" + uid:
        raise InventoryError("Invalid tag")
    sp = get_spool(conn, spool_id)
    if sp["tray_uid"]:
        raise InventoryError("This spool already has a tag")
    other = conn.execute("SELECT id FROM spools WHERE tray_uid = ?", (tag["tray_uid"],)).fetchone()
    if other is not None:
        raise InventoryError("This tag already belongs to another spool")
    conn.execute("UPDATE spools SET tray_uid = ?, tag_uid = ?, updated_at = datetime('now', 'localtime') WHERE id = ?",
                 (tag["tray_uid"], uid, spool_id))
    log(conn, spool_id, "linked", f"Tag {uid[:8]}")
    return get_spool(conn, spool_id)


def unlink_plain(conn: sqlite3.Connection, spool_id: int) -> dict:
    """Release a retrofitted sticker from its spool (Bambu tags cannot be released)."""
    sp = get_spool(conn, spool_id)
    if not str(sp["tray_uid"] or "").startswith("NFC-"):
        raise InventoryError("Only added sticker tags can be removed")
    conn.execute("UPDATE spools SET tray_uid = NULL, tag_uid = NULL, updated_at = datetime('now', 'localtime') WHERE id = ?",
                 (spool_id,))
    log(conn, spool_id, "tag_released", sp["tray_uid"][4:12])
    return get_spool(conn, spool_id)

