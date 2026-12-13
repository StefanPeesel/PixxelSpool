"""Derived views on the stock: shopping list, drying hints and usage."""
from __future__ import annotations

import itertools
import json
import re
import sqlite3
from typing import Optional

from datetime import date, datetime, timedelta

from . import brands, db, settings
from .logic import SPOOL_SELECT


def _day(v):
    if not v:
        return None
    try:
        return datetime.strptime(str(v)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _humidity_now(conn: sqlite3.Connection) -> dict:
    """Latest humidity per storage (readings of the last 2 hours only)."""
    since = (datetime.now() - timedelta(hours=2)).strftime("%Y-%m-%d %H:%M:%S")
    return {r[0]: r[1] for r in conn.execute(
        "SELECT cabinet, hum FROM climate c WHERE hum IS NOT NULL AND ts >= ? AND ts = (SELECT MAX(ts) FROM climate x WHERE x.cabinet = c.cabinet)", (since,))}


def dry_rate(sp: dict, st: dict, hum: dict, places: dict) -> tuple:
    """How fast the drying clock runs for a spool right now (1 = open, 0.5 = dry place, 0 = stands) and why.
    In the AMS or the printer it counts as open; in the dryer, a vacuum bag or a can/box with desiccant it stands;
    a storage whose humidity sensor reads below its limit stops it too; a dry place or a can without desiccant halves it."""
    if sp.get("dryer_until"):
        return 0.0, "dryer"
    if sp.get("ams_slot") or sp.get("status") == "in_use":
        return 1.0, "open"
    cont = {c["id"]: c for c in st.get("containers") or []}.get(sp.get("container") or "")
    if cont and (cont["kind"] == "vacuum" or cont.get("desiccant")):
        return 0.0, "vacuum" if cont["kind"] == "vacuum" else "desiccant"
    place = places.get(sp.get("slot_id") or "") or places.get(sp.get("slot_cab") or "") or {}
    key = place.get("climate_key") or ""
    limit = ((st.get("climate") or {}).get(key) or {}).get("max_hum", 50)
    if key in hum:
        if hum[key] <= limit:
            return 0.0, "sensor"
        return (0.5, "container") if cont else (1.0, "humid")
    if place.get("dry") or cont:
        return 0.5, "container" if cont else "dry_place"
    return 1.0, "open"


def _places(st: dict) -> dict:
    """Storage or reserve key -> its dry switch and the storage whose climate sensor counts for it."""
    out = {c["key"]: {"dry": bool(c.get("dry")), "climate_key": c["key"]} for c in st.get("cabinets") or []}
    for r in st.get("reserves") or []:
        out[r["key"]] = {"dry": bool(r.get("dry")), "climate_key": r.get("cab") or r["key"]}
    # single slots set up as a dry box (slot ids never look like storage keys)
    for c in st.get("cabinets") or []:
        for r, pos, o in db.special_slots(c):
            if o.get("dry"):
                out[db.slot_label(c, r, pos)] = {"dry": True, "climate_key": c["key"]}
    return out


def tick_exposure(conn: sqlite3.Connection, st: dict) -> None:
    """Count the drying clock up to today for every opened spool: whole days times the rate of the spool's place
    now. Opened or dried again: the clock starts from that day. Spools from before count the plain days once."""
    today = date.today()
    hum, places = _humidity_now(conn), _places(st)
    for r in conn.execute(SPOOL_SELECT + " WHERE s.status != 'empty' AND s.opened_at IS NOT NULL").fetchall():
        sp = dict(r)
        since = max(d for d in (_day(sp["opened_at"]), _day(sp.get("dried_at"))) if d) if _day(sp["opened_at"]) else None
        if not since:
            continue
        rate = dry_rate(sp, st, hum, places)[0]
        if sp.get("exposure_since") != since.isoformat() or sp.get("exposure") is None:
            # new start (opened, dried) or a spool from before this version: the days so far, as they were counted before
            exp, last = float(max(0, (today - since).days)) * (1.0 if sp.get("exposure") is None and sp.get("exposure_since") is None else rate), today
        else:
            last = _day(sp.get("exposure_day")) or today
            exp = float(sp["exposure"]) + max(0, (today - last).days) * rate
        if (today - last).days or sp.get("exposure_since") != since.isoformat() or sp.get("exposure") is None:
            conn.execute("UPDATE spools SET exposure = ?, exposure_day = ?, exposure_since = ? WHERE id = ?",
                         (round(exp, 2), today.isoformat(), since.isoformat(), sp["id"]))


def dryer_done(conn: sqlite3.Connection) -> list:
    """Spools whose time in the dryer is over: dried on that day, out of the dryer. Returns them (for the notice)."""
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    done = [dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.dryer_until IS NOT NULL AND s.dryer_until <= ?", (now,))]
    for sp in done:
        conn.execute("UPDATE spools SET dryer_until = NULL, dried_at = date(dryer_until) WHERE id = ?", (sp["id"],))
        conn.execute("INSERT INTO events (spool_id, action, detail) VALUES (?, 'dried', 'dryer')", (sp["id"],))
    return done


def drying(conn: sqlite3.Connection, st: dict) -> list:
    out = []
    if not st.get("dry_on", True):          # switched off in the options
        return out
    tick_exposure(conn, st)
    for r in conn.execute(SPOOL_SELECT + " WHERE s.status != 'empty' AND s.opened_at IS NOT NULL AND s.dryer_until IS NULL"):
        sp = dict(r)
        if sp.get("exposure") is None:
            continue
        weeks = st["dry_weeks_dry"] if db.is_dry(sp["line"]) else st["dry_weeks_other"]
        if sp["exposure"] >= weeks * 7:
            sp["open_days"] = int(sp["exposure"])
            out.append(sp)
    out.sort(key=lambda s: -s["open_days"])
    return out


# how much a material suffers from moisture: first in a can (PA/PC, PVA, TPU, then PETG, then ABS/ASA, PLA last)
_SENS = {"PA": 0, "SUP": 0, "TPU": 0, "PETG": 1, "ABS": 2, "OTHER": 2, "PLA": 3}


def containers(conn: sqlite3.Connection, st: dict) -> dict:
    """Cans and boxes: how many are used, which opened spools should go in (most sensitive, rarely used, much left
    first) and, when all are full, a swap with a less sensitive spool inside."""
    conts = [c for c in st.get("containers") or [] if c["kind"] != "vacuum"]
    cap = {c["id"]: c["count"] * c["per"] for c in conts}
    rows = [dict(r) for r in conn.execute(SPOOL_SELECT + " WHERE s.status = 'stored' AND s.opened_at IS NOT NULL AND s.ams_slot IS NULL")]
    last = {r[0]: r[1] for r in conn.execute("SELECT spool_id, MAX(ts) FROM usage GROUP BY spool_id")}
    # unopened spools take up room in a can too
    used = {r[0]: r[1] for r in conn.execute("SELECT container, COUNT(*) FROM spools WHERE status = 'stored' AND container IS NOT NULL GROUP BY container")}
    rank = lambda r: (_SENS.get(db.mat_group(r["line"]), 2), last.get(r["id"]) or "", -(r.get("remain_pct") or 100))
    inside = sorted([r for r in rows if r.get("container") in cap], key=rank)
    outside = sorted([r for r in rows if not r.get("container")], key=rank)
    free = sum(max(0, n - used.get(cid, 0)) for cid, n in cap.items())
    put = outside[:max(0, free)]
    swap = []
    if free <= 0 and inside and outside:
        worst = sorted(inside, key=rank)[::-1]
        for a, b in zip(outside, worst):
            if rank(a) < rank(b) and _SENS.get(db.mat_group(a["line"]), 2) < _SENS.get(db.mat_group(b["line"]), 2):
                swap.append({"in": a["id"], "out": b["id"]})
    pick = lambda r: {k: r.get(k) for k in ("id", "line", "color_name", "name_en", "name_de", "hex", "colors", "slot_id", "remain_pct")}
    return {"list": [{**c, "used": used.get(c["id"], 0), "capacity": c["count"] * c["per"]} for c in st.get("containers") or []],
            "put": [pick(r) for r in put[:30]], "swap": [{"in": pick(next(r for r in outside if r["id"] == x["in"])),
                                                          "out": pick(next(r for r in inside if r["id"] == x["out"]))} for x in swap[:3]]}


def shopping(conn: sqlite3.Connection, st: dict) -> dict:
    """Shopping list: spools running low without a spare, used-up colors and colors below their minimum stock."""
    low = []
    for r in conn.execute(SPOOL_SELECT + " WHERE s.status != 'empty' AND s.remain_pct IS NOT NULL AND s.remain_pct <= ?",
                          (st["low_remain_pct"],)):
        sp = dict(r)
        spare = conn.execute("SELECT COUNT(*) FROM spools WHERE product_id = ? AND id != ? AND status = 'stored'",
                             (sp["product_id"], sp["id"])).fetchone()[0]
        if not spare:
            low.append(sp)
    used_up = [dict(r) for r in conn.execute(
        "SELECT p.*, l.name AS line, MAX(s.updated_at) AS emptied FROM spools s JOIN products p ON p.id = s.product_id "
        "JOIN lines l ON l.id = p.line_id WHERE s.status = 'empty' "
        "AND NOT EXISTS (SELECT 1 FROM spools x WHERE x.product_id = p.id AND x.status != 'empty') "
        "GROUP BY p.id ORDER BY emptied DESC")]
    # minimum stock per color: fewer spools (not empty) than wanted -> on the list, also before the last one is used up
    below = []
    for pid, want in (st.get("min_stock") or {}).items():
        p = conn.execute("SELECT p.*, l.name AS line, l.brand, l.shop_url, (SELECT COUNT(*) FROM spools s WHERE s.product_id = p.id "
                         "AND s.status != 'empty') AS have FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?",
                         (int(pid),)).fetchone()
        if p and p["have"] < want:
            below.append({**dict(p), "want": want})
    # the same for every color you have (or had) a spool of, unless the color has its own minimum
    dflt = int(st.get("min_stock_all") or 0)
    if dflt:
        own = {str(k) for k in (st.get("min_stock") or {})}
        for p in conn.execute("SELECT p.*, l.name AS line, l.brand, l.shop_url, (SELECT COUNT(*) FROM spools s WHERE s.product_id = p.id "
                              "AND s.status != 'empty') AS have FROM products p JOIN lines l ON l.id = p.line_id "
                              "WHERE EXISTS (SELECT 1 FROM spools s WHERE s.product_id = p.id)"):
            if str(p["id"]) not in own and p["have"] < dflt:
                below.append({**dict(p), "want": dflt})
    below.sort(key=lambda p: (p["line"], p.get("bambu_no") or ""))
    ids = {p["id"] for p in below}
    low = [s for s in low if s["product_id"] not in ids]
    used_up = [p for p in used_up if p["id"] not in ids]
    return {"low": low, "used_up": used_up, "below_min": below}


def _open(e: dict) -> bool:
    """#69: an entry that is not ordered yet; per color there is at most one, next to any number of ordered ones."""
    return e.get("state") != "ordered"


def _match(e: dict, product_id: int, order: Optional[str]) -> bool:
    """The entry of a color that a request means: the ordered one of that order, else the one not ordered yet."""
    return e["id"] == product_id and (e.get("state") == "ordered" and (e.get("order") or "") == order if order is not None else _open(e))


def _got(conn: sqlite3.Connection, lst: list) -> list:
    """#69: spools added since each entry was listed, per entry. A color can be on the list more than once (ordered
    twice, or ordered and noted again): every new spool counts once, for the oldest order first, then the next one,
    and for the entry not ordered yet last."""
    got = [0] * len(lst)
    by = {}
    for i, e in enumerate(lst):
        by.setdefault(e["id"], []).append(i)
    for pid, idx in by.items():
        rows = conn.execute("SELECT created_at, order_id FROM spools WHERE product_id = ? AND not_ordered = 0 ORDER BY created_at", (pid,)).fetchall()
        new = [r["created_at"] for r in rows if not r["order_id"]]
        for i in idx:                           # spools known to come from an order count for that one only
            if not _open(lst[i]) and lst[i].get("order"):
                got[i] = sum(1 for r in rows if r["order_id"] == lst[i]["order"])
        if len(idx) == 1:
            got[idx[0]] += sum(1 for c in new if c > lst[idx[0]]["since"])
            continue
        taken = [False] * len(new)
        for i in sorted(idx, key=lambda i: (_open(lst[i]), lst[i].get("order") or "", lst[i]["since"])):
            want = int(lst[i].get("qty") or 1)
            for j, c in enumerate(new):
                if got[i] >= want:
                    break
                if not taken[j] and c > lst[i]["since"]:
                    taken[j] = True
                    got[i] += 1
    return got


def _cart_prices(conn: sqlite3.Connection, st: dict) -> dict:
    """BES-5: the price per spool last paid in the shop cart, per (line, refill), from the recorded orders (before
    shipping and credits, unlike the price a spool got)."""
    out = {}
    for o in st.get("orders") or []:            # oldest first: later orders win
        for it in (o.get("items") or []) if isinstance(o, dict) else []:
            if it.get("price") is None or not str(it.get("id", "")).isdigit():
                continue
            r = conn.execute("SELECT line_id FROM products WHERE id = ?", (int(it["id"]),)).fetchone()
            if r:
                out[(r["line_id"], bool(it.get("refill")))] = it["price"]
    return out


def noted(conn: sqlite3.Connection, st: dict) -> list:
    """Colors put on the shopping list by hand. An entry is done once a new spool of that color has been added."""
    out, keep, came = [], [], []
    lst = st.get("shop_list") or []
    got = _got(conn, lst)
    orders = {o.get("id"): o for o in st.get("orders") or [] if isinstance(o, dict)}
    parcels = {x.get("id"): x for x in st.get("parcels") or []}
    from .logic import line_info
    info = line_info().get("lines") or {}     # #172: shop list price (spool / refill) for the volume discount
    if str(st.get("currency") or "€").strip() not in ("€", "EUR"):
        info = {}       # the shop prices are euros: not with another currency (only the user's own prices count)
    cart = _cart_prices(conn, st) if lst else {}
    for e, g in zip(lst, got):
        p = conn.execute("SELECT p.*, l.name AS line, l.brand, l.shop_url FROM products p JOIN lines l ON l.id = p.line_id "
                         "WHERE p.id = ?", (e["id"],)).fetchone()
        if not p:
            continue
        # an entry is done once as many new spools of that color were added as were wanted (F11: count per item)
        want = int(e.get("qty") or 1)
        if g >= want:
            if e.get("state") == "ordered" and e.get("parcel"):
                came.append(e)          # remember its parcel in the order: the order still shows it as arrived
            continue
        keep.append(e)
        state = e.get("state") or ("cart" if e.get("cart") else "")
        o = orders.get(e.get("order")) if state == "ordered" else None
        out.append({**dict(p), "qty": want - g, "qty_total": want, "state": state,
                    # beta.15: colors Bambu Lab sells only one way are always bought that way
                    "refill": p["sold_as"] == "refill" or (p["sold_as"] != "spool" and bool(e.get("refill"))),
                    "price": e.get("price"), "order": e.get("order") or "",
                    # BES-5: suggested cart price per spool: as in the last order, else the list price, else the last one paid
                    "price_hint": next((v for v in (cart.get((p["line_id"], False)), None if p["brand"] else (info.get(p["line"]) or {}).get("uvp"))
                                        if v is not None), None) or brands.last_price(conn, e["id"]),
                    "price_hint_refill": next((v for v in (cart.get((p["line_id"], True)), None if p["brand"] else (info.get(p["line"]) or {}).get("uvp_refill"))
                                               if v is not None), None),
                    "uvp": None if p["brand"] else (info.get(p["line"]) or {}).get("uvp"),
                    "uvp_refill": None if p["brand"] else (info.get(p["line"]) or {}).get("uvp_refill"),
                    **({"order_date": o.get("date"), "order_total": o.get("total")} if o else {}),
                    **({"parcel": parcels[e["parcel"]]} if state == "ordered" and e.get("parcel") in parcels else {})})
    if len(keep) != len(lst):
        patch = {"shop_list": keep}
        if came:
            orders_l = [dict(o) if isinstance(o, dict) else o for o in st.get("orders") or []]
            for e in came:
                o = next((o for o in orders_l if isinstance(o, dict) and o.get("id") == e.get("order")), None)
                if o:
                    o["items"] = [{**it, "parcel": e["parcel"]} if it.get("id") == e["id"] and not it.get("parcel") else it
                                  for it in o.get("items") or []]
            patch["orders"] = orders_l
        with settings._lock:        # st was read a moment ago: when another device changed the list since, the next look does it
            now = settings.load()
            if now.get("shop_list") == lst and now.get("orders") == st.get("orders"):
                settings.save(patch)
    return out


def arrived(conn: sqlite3.Connection, st: dict, mine: list) -> list:
    """Spools of an order that is still on its way in part: what already came in, so the order shows it as arrived
    until the whole order is in (then the order leaves the list)."""
    left = {}
    for p in mine:
        if p["state"] == "ordered":
            left[(p["order"], p["id"])] = left.get((p["order"], p["id"]), 0) + int(p.get("qty") or 0)
    running = {k[0] for k in left}
    parcels = {x.get("id"): x for x in st.get("parcels") or []}
    busy = {(p["order"], p["parcel"]["id"]) for p in mine if p["state"] == "ordered" and p.get("parcel")}
    rest = {(p["order"], p["id"]): p["parcel"]["id"] for p in mine if p["state"] == "ordered" and p.get("parcel")}   # the others of this color
    used: dict = {}             # color -> spools already shown with an order: two orders never show the same one

    def where(o: dict, pid: int, n: int) -> list:
        mine = used.setdefault(pid, set())
        rows = conn.execute("SELECT id, slot_id, order_id FROM spools WHERE product_id = ? AND not_ordered = 0 "
                            "AND (order_id = ? OR (order_id IS NULL AND created_at >= ?)) ORDER BY order_id IS NULL, created_at, id",
                            (pid, o["id"], str(o.get("date") or ""))).fetchall()
        rows = [r for r in rows if r["id"] not in mine][:n]
        mine.update(r["id"] for r in rows)
        return [r["slot_id"] for r in rows]
    asked = {int(it["id"]) for o in st.get("orders") or [] if isinstance(o, dict) and o.get("id") in running
             for it in o.get("items") or [] if str(it.get("id")).isdigit()}
    out = []
    for o in st.get("orders") or []:
        if isinstance(o, dict) and o.get("id") not in running:      # complete: its spools are not those of a later order
            for it in o.get("items") or []:
                if str(it.get("id")).isdigit() and int(it["id"]) in asked:
                    where(o, int(it["id"]), int(it.get("qty") or 1))
        if not isinstance(o, dict) or o.get("id") not in running:
            continue
        # spools that came in before their parcel was remembered: the one parcel of the order with nothing left in it
        came = [x["id"] for x in parcels.values() if x.get("order") == o["id"] and (o["id"], x["id"]) not in busy]
        guess = came[0] if len(came) == 1 else None
        for it in o.get("items") or []:
            try:
                pid = int(it.get("id"))
            except (TypeError, ValueError):
                continue
            n = int(it.get("qty") or 1) - left.get((o["id"], pid), 0)
            if n <= 0:
                continue
            p = conn.execute("SELECT p.*, l.name AS line, l.brand FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (pid,)).fetchone()
            if p:
                # where they went: the spools known to come from this order, else the first ones added since the order day
                slots = where(o, pid, n)
                parcel = it.get("parcel") or rest.get((o["id"], pid)) or guess
                out.append({**dict(p), "qty": n, "order": o["id"], "refill": bool(it.get("refill")), "price": it.get("paid"), "slots": slots,
                            "arrived": True, **({"parcel": parcels[parcel]} if parcel in parcels else {})})
    return out


@settings.changes
def toggle_noted(conn: sqlite3.Connection, product_id: int, on: bool, qty: Optional[int] = None, order: Optional[str] = None) -> None:
    """Put a color on the shopping list (qty spools, default 1) or take it off. With qty on a listed color only the
    number changes; spools added since it was listed still count. #69: without order this is the entry not ordered
    yet (a new one even if the color is already ordered), with order the ordered entry of that order."""
    if not conn.execute("SELECT 1 FROM products WHERE id = ?", (product_id,)).fetchone():
        raise ValueError("Color not found")
    cur = settings.load().get("shop_list") or []
    i = next((k for k, e in enumerate(cur) if _match(e, product_id, order)), None)
    if order is not None and i is None:
        raise ValueError("Color not found")
    got = _got(conn, cur)[i] if i is not None else 0
    lst = [e for k, e in enumerate(cur) if k != i]
    if on and (qty is None or qty > 0):
        old = cur[i] if i is not None else None
        e = dict(old) if old and qty is not None else {"id": product_id, "since": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
        if qty is not None and old:
            e["qty"] = min(99, qty + got)       # qty is what is still to buy
        else:
            e["qty"] = min(99, qty or 1)
        if i is not None:
            lst.insert(i, e)                     # keeps its place (#68: sorted like the order)
        else:
            lst.append(e)
    elif order is not None and got == 0:
        # #135: an ordered color taken off by hand before any spool of it came in: it was not bought after all. Take
        # it out of the recorded order too; an order left empty goes away with its shipping and credits.
        orders = _drop_from_order(settings.load(), order, product_id)
        if orders is not None:
            settings.save({"shop_list": lst, **orders})
            _reshare(conn, order)                # BES-4: shipping and credits over the spools that are left
            return
    settings.save({"shop_list": lst})
    if order is not None and on and qty is not None and i is not None:
        _reshare(conn, order, product_id, e["qty"])     # BES-4: fewer (or more) spools of an ordered color


def _reshare(conn: sqlite3.Connection, oid: str, product_id: Optional[int] = None, qty: Optional[int] = None) -> None:
    """BES-4: after a color left a recorded order, or the number of spools of one changed (product_id, qty), share
    shipping and credits out again over what is left, like editing the order does."""
    orders = list(settings.load().get("orders") or [])
    k = next((n for n, o in enumerate(orders) if isinstance(o, dict) and o.get("id") == oid), None)
    if k is None:                                # gone with its last color
        return
    items = [dict(it) for it in orders[k].get("items") or []]
    if product_id is not None:
        it = next((x for x in items if str(x.get("id")) == str(product_id)), None)
        if it is None or int(it.get("qty") or 1) == qty:
            return
        n = max(1, int(it.get("qty") or 1))
        per = float(it["price"]) if it.get("price") is not None else (float(it["total"]) / n if it.get("total") is not None else None)
        it.update(qty=qty, total=round(per * qty, 2) if per is not None else None)
        orders[k] = {**orders[k], "items": items}
        settings.save({"orders": orders})
    edit_order(conn, oid, totals=[x.get("total") for x in items])


def _drop_from_order(st: dict, oid: str, product_id: int) -> Optional[dict]:
    """The settings patch that removes a color from recorded order oid (None if the order or the color is not in it):
    the order without it, or no order at all, and the credits balance without what an empty order changed."""
    orders = list(st.get("orders") or [])
    k = next((n for n, o in enumerate(orders) if isinstance(o, dict) and o.get("id") == oid), None)
    if k is None:
        return None
    o = orders[k]
    items = [it for it in o.get("items") or [] if str(it.get("id")) != str(product_id)]
    if len(items) == len(o.get("items") or []):
        return None
    if items:
        sub = round(sum(float(it.get("total") or 0) for it in items), 2)
        orders[k] = {**o, "items": items, "subtotal": sub,
                     "total": round(sub + float(o.get("shipping") or 0) - int(o.get("credits_used") or 0) / CREDITS_PER_UNIT, 2)}
        return {"orders": orders}
    orders.pop(k)
    credits = max(0, int(st.get("credits") or 0) + _taken(o) - (int(o.get("credits_earned") or 0) if _booked(o) else 0))
    return {"orders": orders, "credits": credits}


@settings.changes
def set_entry(product_id: int, state: Optional[str] = None, refill: Optional[bool] = None, order: Optional[str] = None) -> None:
    """#58/#62: status of a noted color ("" noted, "cart" in the Bambu Lab shop cart, "ordered" on the way, "soldout" not available right now) and whether
    it is bought as a refill. Only notes for you, nothing is sent to the shop. A scanned new spool still counts down.
    #69: order picks an ordered entry; marked "ordered" by hand, an entry gets an order of its own (without prices),
    and an ordered entry set back joins the color's entry not ordered yet."""
    lst = settings.load().get("shop_list") or []
    i = next((k for k, e in enumerate(lst) if _match(e, product_id, order)), None)
    if i is None:
        raise ValueError("Color not found")
    e = {k: v for k, v in lst[i].items() if k != "cart"}
    if refill is not None:
        e["refill"] = bool(refill)
    if state is not None:
        new = state if state in ("cart", "ordered", "soldout") else ""
        if new == "ordered" and _open(e):
            e = {**{k: v for k, v in e.items() if k != "price"}, "order": "m" + datetime.now().strftime("%Y%m%d%H%M%S")}
        elif new != "ordered" and not _open(e):
            e = {k: v for k, v in e.items() if k not in ("order", "price")}
            j = next((k for k, x in enumerate(lst) if k != i and _match(x, product_id, None)), None)
            if j is not None:                    # the color is noted again already: one entry with both counts
                o = lst[j]
                lst[j] = {**o, "qty": min(99, int(o.get("qty") or 1) + int(e.get("qty") or 1)), "since": min(o["since"], e["since"])}
                settings.save({"shop_list": [x for k, x in enumerate(lst) if k != i]})
                return
        e["state"] = new
    lst[i] = e
    settings.save({"shop_list": lst})


CREDITS_PER_UNIT = 100      # Bambu Lab: 100 credits = 1 € (or 1 unit of the shop currency)
CREDITS_DELAY_DAYS = 14     # #170: Bambu Lab books earned credits 14 days after the order arrived
CREDITS_RECENT_DAYS = 60    # orders older than this have long been credited


def _taken(o: dict) -> int:
    """The credits recording an order really took from the balance (never more than there were). Orders from before
    this was kept: all they used."""
    v = o.get("credits_taken")
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else int(o.get("credits_used") or 0)


def _booked(o: dict) -> bool:
    """Whether the credits earned with an order are in the balance already (orders from before #170: yes)."""
    return o.get("credits_booked", True) is not False


def pending_credits(st: dict) -> list:
    """#170: credits earned but not booked yet: [{"order", "credits", "due"}] (due None while the order is on the way)."""
    return [{"order": o.get("id"), "credits": int(o.get("credits_earned") or 0), "due": o.get("credits_due")}
            for o in st.get("orders") or [] if isinstance(o, dict) and not _booked(o) and int(o.get("credits_earned") or 0) > 0]


@settings.changes
def book_credits(st: Optional[dict] = None) -> bool:
    """#170: an order counts as arrived once none of its colors is on the shopping list as ordered any more; its
    earned credits are added to the balance 14 days after that. Returns True when something changed."""
    st = st or settings.load()
    listed = {str(e.get("order") or "") for e in st.get("shop_list") or [] if not _open(e)}
    today = datetime.now().date()
    orders, credits, changed = list(st.get("orders") or []), int(st.get("credits") or 0), False
    for k, o in enumerate(orders):
        if not isinstance(o, dict) or _booked(o):
            continue
        o = dict(o)
        if not o.get("credits_due") and o.get("kind") != "other" and o.get("id") not in listed:
            o["credits_due"] = (today + timedelta(days=CREDITS_DELAY_DAYS)).isoformat()
        if o.get("credits_due") and o["credits_due"] <= today.isoformat():
            credits += int(o.get("credits_earned") or 0)
            o["credits_booked"] = True
        if o != orders[k]:
            orders[k], changed = o, True
    if changed:
        settings.save({"orders": orders, "credits": max(0, credits)})
    return changed


def _received(conn: sqlite3.Connection, o: dict) -> Optional[date]:
    """The day the last spool of a recorded order came in (by its colors, since the order day), None if none did."""
    ids = [int(it["id"]) for it in o.get("items") or [] if str(it.get("id", "")).isdigit()]
    if not ids or not o.get("date"):
        return None
    r = conn.execute(f"SELECT MAX(created_at) FROM spools WHERE product_id IN ({','.join('?' * len(ids))}) AND created_at >= ? AND not_ordered = 0",
                     (*ids, str(o["date"]))).fetchone()[0]
    try:
        return date.fromisoformat(str(r)[:10]) if r else None
    except ValueError:
        return None


def _recent(o: dict) -> bool:
    try:
        return (datetime.now().date() - date.fromisoformat(str(o.get("date"))[:10])).days <= CREDITS_RECENT_DAYS
    except ValueError:
        return False


def credits_view(conn: sqlite3.Connection) -> dict:
    """The Bambu Lab credits as Bambu Lab lists them: available, pending (per order, with the expected day), redeemed.
    early: credits of recent orders that older versions added right when ordering; Bambu Lab most likely still holds them."""
    st = settings.load()
    early = 0
    for o in st.get("orders") or []:
        if "credits_booked" not in o and int(o.get("credits_earned") or 0) > 0 and _recent(o):
            got = _received(conn, o)
            if got is None or got + timedelta(days=CREDITS_DELAY_DAYS) > datetime.now().date():
                early += int(o["credits_earned"])
    pending = pending_credits(st)
    return {"credits": int(st.get("credits") or 0), "pending": pending, "pending_sum": sum(x["credits"] for x in pending),
            "redeemed": sum(int(o.get("credits_used") or 0) for o in st.get("orders") or []) + int(st.get("credits_used_before") or 0),
            "early": early}


@settings.changes
def reconcile_credits(conn: sqlite3.Connection, available, pending=None, redeemed=None) -> dict:
    """Take over the numbers of Bambu Lab's credits page. The balance is what is typed in; pending says which of the
    recorded orders Bambu Lab has not credited yet, so they are added later and not twice. Returns {"missing": pending
    credits no recorded order explains}."""
    blank = lambda v: v is None or str(v).strip() == ""
    whole = lambda v: int(_num(v, 0, 10 ** 7, "credits"))
    if blank(available):
        raise ValueError("Please enter the credits")
    st = settings.load()
    patch: dict = {"credits": whole(available)}
    missing = 0
    if not blank(pending):
        want, today = whole(pending), datetime.now().date()
        orders = [dict(o) for o in st.get("orders") or []]
        earned = [k for k, o in enumerate(orders) if int(o.get("credits_earned") or 0) > 0]
        open_ = [k for k in earned if not _booked(orders[k])]
        newest = lambda ks: sorted(ks, key=lambda k: (str(orders[k].get("credits_due") or "9999"), str(orders[k].get("date")), k), reverse=True)
        value = lambda ks: sum(int(orders[k]["credits_earned"]) for k in ks)
        # which orders add up to exactly that number? As they are now, else the newest ones of the last weeks
        cand = (newest(open_) + newest([k for k in earned if k not in open_ and _recent(orders[k])]))[:12]
        chosen = open_ if value(open_) == want else None
        if chosen is None:
            chosen = next((list(c) for n in range(len(cand) + 1) for c in itertools.combinations(cand, n) if value(c) == want), None)
        if chosen is None:                  # no match: keep what is pending anyway, as far as it fits
            chosen = []
            for k in newest(open_):
                if value(chosen) + int(orders[k]["credits_earned"]) <= want:
                    chosen.append(k)
            missing = want - value(chosen)
        for k in earned:
            o = orders[k]
            if k in chosen and _booked(o):
                got = _received(conn, o)
                o["credits_booked"] = False
                o.pop("credits_due", None)
                if got:
                    o["credits_due"] = max(got + timedelta(days=CREDITS_DELAY_DAYS), today + timedelta(days=1)).isoformat()
            elif k not in chosen:
                o["credits_booked"] = True
        patch["orders"] = orders
    if not blank(redeemed):
        patch["credits_used_before"] = max(0, whole(redeemed) - sum(int(o.get("credits_used") or 0) for o in st.get("orders") or []))
    settings.save(patch)
    return {"missing": missing}


def _num(v, lo: float, hi: float, what: str) -> float:
    s = str(v if v not in (None, "") else 0).strip()
    if what == "credits" and re.fullmatch(r"\d{1,3}(?:[.,'’\s]\d{3})+", s):
        s = re.sub(r"\D", "", s)               # BES-7: whole credits with a thousands separator ("1.000")
    try:
        n = float(s.replace(",", "."))
    except ValueError:
        raise ValueError("Please enter a number")
    if not lo <= n <= hi:
        raise ValueError("Value out of range")
    return n


def _paid(price: float, subtotal: float, extra: float) -> float:
    """What a spool really cost: shipping minus credits (extra) shared out over the goods of an order by price."""
    return round(max(0.0, price * (1 + extra / subtotal)), 2) if subtotal > 0 else round(price, 2)


@settings.changes
def record_order(conn: sqlite3.Connection, items: list, shipping=0, credits_used=0, credits_earned=0) -> dict:
    """#64: record a shop order for colors on the shopping list. items: [{id, qty, total, refill}] with the shop price
    of the line (all spools of that color). Shipping and the credits used are shared out over the spools by price, so each entry gets the price you
    really paid per spool; it is filled in when the new spool is scanned. The credits balance changes by
    earned − used. The entries become "ordered"."""
    ship, used, earned = _num(shipping, 0, 1000, "shipping"), int(_num(credits_used, 0, 10 ** 7, "credits")), int(_num(credits_earned, 0, 10 ** 7, "credits"))
    st = settings.load()
    lst = st.get("shop_list") or []
    by = {e["id"]: e for e in lst if _open(e)}      # #69: the entries not ordered yet
    rows = []
    for it in items or []:
        try:
            pid, qty = int(it["id"]), max(1, min(99, int(it.get("qty") or 1)))
        except (TypeError, ValueError, KeyError):
            continue
        if pid not in by:
            raise ValueError("Color not found")
        # #67: the price of the whole line as in the shop cart (2 spools with volume discount: 21.19 for both);
        # "price" per spool is still accepted
        total = brands._price(it.get("total")) if it.get("total") not in (None, "") else None
        if total is None and it.get("price") not in (None, ""):
            total = round(brands._price(it.get("price")) * qty, 2)
        rows.append({"id": pid, "qty": qty, "total": total, "price": round(total / qty, 4) if total is not None else None,
                     "refill": bool(it.get("refill"))})
    if not rows:
        raise ValueError("Nothing selected")
    subtotal = round(sum(r["total"] for r in rows if r["total"] is not None), 2)
    extra = ship - used / CREDITS_PER_UNIT
    stamp = oid = datetime.now().strftime("%Y%m%d%H%M%S")
    taken, n = {o.get("id") for o in st.get("orders") or [] if isinstance(o, dict)}, 1
    while oid in taken:         # two orders in the same second
        oid, n = f"{stamp}-{n}", n + 1
    names = {}
    for r in rows:
        if r["price"] is not None:
            r["paid"] = _paid(r["price"], subtotal, extra)
        else:
            r["paid"] = None
        p = conn.execute("SELECT p.*, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (r["id"],)).fetchone()
        names[r["id"]] = f"{p['line']} {p['name_de'] or p['color_name'] or ''}".strip() if p else str(r["id"])
    new = []
    for e, got in zip(lst, _got(conn, lst)):
        r = next((x for x in rows if x["id"] == e["id"]), None) if _open(e) else None
        if r:
            e = {**{k: v for k, v in e.items() if k not in ("price", "cart")}, "state": "ordered", "qty": min(99, r["qty"] + got),
                 "refill": r["refill"], "order": oid, **({"price": r["paid"]} if r["paid"] is not None else {})}
        new.append(e)
    total = round(subtotal + ship - used / CREDITS_PER_UNIT, 2)
    balance = int(st.get("credits") or 0)
    order = {"id": oid, "date": datetime.now().strftime("%Y-%m-%d"), "shipping": round(ship, 2), "credits_used": used,
             "credits_taken": min(balance, used), "credits_earned": earned, "credits_booked": earned == 0, "subtotal": subtotal, "total": total,
             "items": [{"id": r["id"], "name": names[r["id"]], "qty": r["qty"], "total": r["total"],
                       "price": round(r["price"], 2) if r["price"] is not None else None, "paid": r["paid"], "refill": r["refill"]} for r in rows]}
    settings.save({"shop_list": new, "orders": (st.get("orders") or []) + [order],
                   "credits": balance - order["credits_taken"]})     # #170: earned ones come later
    return order


@settings.changes
def record_other(name: str, day: str = "", amount=0, shipping=0, credits_used=0, credits_earned=0, arrived: str = "") -> dict:
    """#171: credits of an order without filament (nozzles, plates …), added by hand (the form only asks for the credits).
    arrived (YYYY-MM-DD, empty = still on the way) starts the 14 days until the earned credits are booked."""
    name = " ".join(str(name or "").split())[:80]
    amt, ship = _num(amount, 0, 100000, "amount"), _num(shipping, 0, 1000, "shipping")
    used, earned = int(_num(credits_used, 0, 10 ** 7, "credits")), int(_num(credits_earned, 0, 10 ** 7, "credits"))
    if not used and not earned:
        raise ValueError("Please enter the credits")
    valid = lambda d: bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(d or "")))
    day = day if valid(day) else datetime.now().strftime("%Y-%m-%d")
    st = settings.load()
    taken = {str(x.get("id")) for x in st.get("orders") or [] if isinstance(x, dict)}
    oid, n = "x" + datetime.now().strftime("%Y%m%d%H%M%S"), 1
    while oid in taken:                     # two in the same second
        oid, n = "x" + datetime.now().strftime("%Y%m%d%H%M%S") + str(n), n + 1
    balance = int(st.get("credits") or 0)
    o = {"id": oid, "kind": "other", "name": name, "date": day,
         "shipping": round(ship, 2), "credits_used": used, "credits_taken": min(balance, used), "credits_earned": earned, "credits_booked": earned == 0,
         "subtotal": round(amt, 2), "total": round(amt + ship - used / CREDITS_PER_UNIT, 2), "items": []}
    if valid(arrived) and earned:
        o["credits_due"] = (date.fromisoformat(arrived) + timedelta(days=CREDITS_DELAY_DAYS)).isoformat()
    settings.save({"orders": (st.get("orders") or []) + [o], "credits": balance - o["credits_taken"]})
    book_credits()
    return o


@settings.changes
def order_arrived(oid: str, day: str = "") -> None:
    """The day an order arrived (YYYY-MM-DD, empty = today): its earned credits come 14 days later. Also corrects the
    day of an order whose credits are in the balance already: they are taken out again if they are not due yet."""
    st = settings.load()
    orders = list(st.get("orders") or [])
    k = next((n for n, o in enumerate(orders) if isinstance(o, dict) and o.get("id") == oid), None)
    if k is None:
        raise ValueError("Order not found")
    today = datetime.now().date()
    try:
        got = date.fromisoformat(day) if day else today
    except ValueError:
        raise ValueError("Please choose a date")
    if got > today:
        raise ValueError("The date is in the future")
    if str(orders[k].get("date") or "")[:10] > got.isoformat():
        raise ValueError("That day is before the order date")      # BES-10: the credits would be booked at once
    due = got + timedelta(days=CREDITS_DELAY_DAYS)
    o, credits = {**orders[k], "credits_due": due.isoformat()}, int(st.get("credits") or 0)
    if _booked(o) and due > today and int(o.get("credits_earned") or 0) > 0:
        o["credits_booked"] = False
        credits = max(0, credits - int(o["credits_earned"]))
    orders[k] = o
    settings.save({"orders": orders, "credits": credits})
    book_credits()


def _order_spools(conn: sqlite3.Connection, st: dict, oid: str) -> dict:
    """The spools that came with a recorded order: {product id: rows}. Known from the spool, else (older versions) the
    first ones of the color since the order day that no earlier order took."""
    used, out = set(), {}
    for o in st.get("orders") or []:
        if not isinstance(o, dict):
            continue
        for it in o.get("items") or []:
            if not str(it.get("id", "")).isdigit():
                continue
            rows = conn.execute("SELECT id, price, created_at FROM spools WHERE product_id = ? AND not_ordered = 0 "
                                "AND (order_id = ? OR (order_id IS NULL AND created_at >= ?)) ORDER BY order_id IS NULL, created_at, id",
                                (int(it["id"]), o.get("id"), str(o.get("date") or ""))).fetchall()
            rows = [r for r in rows if r["id"] not in used][:max(1, int(it.get("qty") or 1))]
            used.update(r["id"] for r in rows)
            if o.get("id") == oid:
                out.setdefault(int(it["id"]), []).extend(rows)
    return out


@settings.changes
def edit_order(conn: sqlite3.Connection, oid: str, day=None, totals: Optional[list] = None, shipping=None, credits_used=None,
               credits_earned=None) -> dict:
    """Correct a recorded order: its day, the price of each line (totals, as the order lists them), shipping and credits;
    None leaves a value alone. The price per spool is shared out again and goes to the spools of the order, those still
    on the way included; a spool with a price of its own (entered by hand) keeps it.
    Returns {"order", "spools": spools with a new price, "kept": spools that kept theirs}."""
    st = settings.load()
    orders = list(st.get("orders") or [])
    k = next((n for n, o in enumerate(orders) if isinstance(o, dict) and o.get("id") == oid), None)
    if k is None:
        raise ValueError("Order not found")
    old, other = orders[k], orders[k].get("kind") == "other"
    o = {**old, "items": [dict(it) for it in old.get("items") or []]}
    mine = _order_spools(conn, st, oid)
    if day is not None:
        try:
            d = date.fromisoformat(str(day))
        except ValueError:
            raise ValueError("Please choose a date")
        if d > datetime.now().date():
            raise ValueError("The date is in the future")
        first = min((str(r["created_at"])[:10] for rows in mine.values() for r in rows), default="")
        if first and d.isoformat() > first and d.isoformat() != old.get("date"):
            raise ValueError("The first spool of this order came in before that day")
        o["date"] = d.isoformat()
    if shipping is not None:
        o["shipping"] = round(_num(shipping, 0, 1000, "shipping"), 2)
    was_used, was_earned = int(old.get("credits_used") or 0), int(old.get("credits_earned") or 0)
    used = was_used if credits_used is None else int(_num(credits_used, 0, 10 ** 7, "credits"))
    earned = was_earned if credits_earned is None else int(_num(credits_earned, 0, 10 ** 7, "credits"))
    if other and not used and not earned:
        raise ValueError("Please enter the credits")
    # BES-3: give back only what the order took, and take no more than there is
    have = int(st.get("credits") or 0) + _taken(old)
    o.update(credits_used=used, credits_earned=earned, credits_taken=_taken(old) if used == was_used else min(have, used))
    n = kept = 0
    lst = st.get("shop_list") or []
    if other:
        o["total"] = round(float(o.get("subtotal") or 0) + float(o.get("shipping") or 0) - used / CREDITS_PER_UNIT, 2)
    else:
        if totals is not None:
            if len(totals) != len(o["items"]):
                raise ValueError("The order has changed in the meantime")
            for it, t in zip(o["items"], totals):
                it["total"] = brands._price(t) if t not in (None, "") else None
                it["price"] = round(it["total"] / max(1, int(it.get("qty") or 1)), 2) if it["total"] is not None else None
        o["subtotal"] = sub = round(sum(float(it["total"]) for it in o["items"] if it.get("total") is not None), 2)
        extra = float(o.get("shipping") or 0) - used / CREDITS_PER_UNIT
        o["total"] = round(sub + extra, 2)
        if totals is not None or shipping is not None or used != was_used:
            for it in o["items"]:
                before = it.get("paid")
                it["paid"] = _paid(float(it["total"]) / max(1, int(it.get("qty") or 1)), sub, extra) if it.get("total") is not None else None
                if not str(it.get("id", "")).isdigit() or it["paid"] == before:
                    continue
                pid = int(it["id"])
                for r in mine.get(pid) or []:
                    if r["price"] is None or (before is not None and abs(float(r["price"]) - float(before)) < 0.006):
                        n += conn.execute("UPDATE spools SET price = ? WHERE id = ?", (it["paid"], r["id"])).rowcount
                    else:
                        kept += 1
                lst = [({**{a: b for a, b in e.items() if a != "price"}, **({"price": it["paid"]} if it["paid"] is not None else {})})
                       if _match(e, pid, oid) else e for e in lst]
    credits = have - o["credits_taken"]
    if was_earned and _booked(old):
        credits += earned - was_earned          # in the balance already: only the difference
    elif earned and not was_earned:             # earned credits added later: they come 14 days after the delivery as usual
        o["credits_booked"] = False
        if not other and not any(not _open(e) and e.get("order") == oid for e in lst):
            got = _received(conn, old) or date.fromisoformat(str(o["date"])[:10])
            o["credits_due"] = (got + timedelta(days=CREDITS_DELAY_DAYS)).isoformat()
    if not earned:
        o["credits_booked"] = True
        o.pop("credits_due", None)
    orders[k] = o
    settings.save({"orders": orders, "shop_list": lst, "credits": max(0, credits)})
    book_credits()
    return {"order": o, "spools": n, "kept": kept}


@settings.changes
def delete_order(conn: sqlite3.Connection, oid: str, keep: bool = False) -> int:
    """Remove a recorded order; the credits balance goes back as before. Its spools stay with their prices. What is still
    on the way leaves the shopping list, or with keep goes back on it as not ordered yet. Returns how many spools that were."""
    st = settings.load()
    o = next((x for x in st.get("orders") or [] if isinstance(x, dict) and x.get("id") == oid), None)
    if not o:
        raise ValueError("Order not found")
    lst = st.get("shop_list") or []
    out, back, n = [], [], 0
    for e, g in zip(lst, _got(conn, lst)):
        if _open(e) or (e.get("order") or "") != oid:
            out.append(e)
            continue
        left = int(e.get("qty") or 1) - g
        if left > 0:
            n += left
            back.append((e, left))
    for e, left in back if keep else []:
        j = next((i for i, x in enumerate(out) if _match(x, e["id"], None)), None)
        if j is not None:                       # the color is noted again already: one entry with both counts
            out[j] = {**out[j], "qty": min(99, int(out[j].get("qty") or 1) + left)}
        else:
            out.append({"id": e["id"], "since": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "qty": left,
                        **({"refill": True} if e.get("refill") else {})})
    # its spools must not count for another order of the same color now
    for rows in _order_spools(conn, st, oid).values():
        conn.executemany("UPDATE spools SET order_id = ? WHERE id = ? AND order_id IS NULL", [(oid, r["id"]) for r in rows])
    credits = int(st.get("credits") or 0) + _taken(o) - (int(o.get("credits_earned") or 0) if _booked(o) else 0)
    settings.save({"orders": [x for x in st.get("orders") or [] if x is not o], "shop_list": out, "credits": max(0, credits),
                   "parcels": [x for x in st.get("parcels") or [] if x.get("order") != oid]})
    return n


@settings.changes
def order_again(conn: sqlite3.Connection, oid: str) -> int:
    """#78: put the colors of a recorded order back on the shopping list (on top of what is noted already), with
    the same number of spools and refill choice. Returns the number of spools added."""
    o = next((x for x in settings.load().get("orders") or [] if x.get("id") == oid), None)
    if not o:
        raise ValueError("Order not found")
    n = 0
    for it in o.get("items") or []:
        try:
            pid, qty = int(it["id"]), max(1, min(99, int(it.get("qty") or 1)))
        except (TypeError, ValueError, KeyError):
            continue
        if not conn.execute("SELECT 1 FROM products WHERE id = ?", (pid,)).fetchone():
            continue
        cur = next((p for p in noted(conn, settings.load()) if p["id"] == pid and p["state"] != "ordered"), None)
        toggle_noted(conn, pid, True, min(99, (cur["qty"] if cur else 0) + qty))
        set_entry(pid, None, bool(it.get("refill")))
        n += qty
    return n


def spending(conn: sqlite3.Connection, frm: str = "", to: str = "") -> dict:
    """#77: what the spools cost: per month (by the day received), per line with the price per kg, and what the
    Bambu Lab credits saved. Uses the price paid per spool (entered per delivery, or filled in from an order).
    #86: frm/to (YYYY-MM-DD) limit it to a time range; without them the last 12 months (STA-5: calendar months,
    like the bars of the statistics, not the last 12 months that had spools)."""
    from .stats import period, _day, _months, _month_span
    custom = bool(_day(frm) or _day(to))
    frm, to = period(frm, to)
    lo, hi = frm or ("0000-00-00" if custom else _months()[0] + "-01"), to
    day = "COALESCE(s.received_at, substr(s.created_at, 1, 10))"
    months = [dict(r) for r in conn.execute(
        f"SELECT substr({day}, 1, 7) AS month, COUNT(*) AS spools, ROUND(SUM(s.price), 2) AS total FROM spools s "
        f"WHERE s.price IS NOT NULL AND {day} >= ? AND {day} <= ? GROUP BY month ORDER BY month DESC LIMIT ?",
        (lo, hi, 120))]
    # STA-5: months without a spool show as empty bars, as in the statistics: from the start of the range, but not
    # before PixxelSpool was used (first print recorded or spool received), to its end
    have = {m["month"]: m for m in months}
    used = [str(r[0])[:7] for r in conn.execute("SELECT MIN(ts) FROM prints UNION ALL SELECT MIN(received_at) FROM spools") if r[0]]
    first = max(lo[:7], min(used + list(have))) if used or have else ""
    if first:
        y, mo = int(hi[:4]), int(hi[5:7]) - 119          # at most the last 120 months
        first = max(first, f"{y + (mo - 1) // 12:04d}-{(mo - 1) % 12 + 1:02d}")
        months = [have.get(m) or {"month": m, "spools": 0, "total": 0} for m in reversed(_month_span(first, hi[:7]))]
    lines = []
    for r in conn.execute(
            "SELECT l.name AS line, l.net_g, COUNT(*) AS spools, ROUND(SUM(s.price), 2) AS total, AVG(s.price) AS avg, "
            "SUM(CASE WHEN s.bought_refill = 1 THEN 1 ELSE 0 END) AS refills "
            "FROM spools s JOIN products p ON p.id = s.product_id JOIN lines l ON l.id = p.line_id "
            f"WHERE s.price IS NOT NULL AND {day} >= ? AND {day} <= ? GROUP BY l.id ORDER BY total DESC", (lo, hi)):
        d = dict(r)
        d["per_kg"] = round(d.pop("avg") * 1000 / (d.pop("net_g") or 1000), 2)
        lines.append(d)
    unpriced = conn.execute("SELECT COUNT(*) FROM spools WHERE price IS NULL").fetchone()[0]
    orders = [o for o in settings.load().get("orders") or [] if lo <= str(o.get("date") or "") <= hi]
    other = [o for o in orders if o.get("kind") == "other"]
    return {"months": list(reversed(months)), "lines": lines, "unpriced": unpriced,
            "total": round(sum(m["total"] or 0 for m in months), 2),
            "credits_used": sum(int(o.get("credits_used") or 0) for o in orders),
            "credits_earned": sum(int(o.get("credits_earned") or 0) for o in orders),
            "shipping": round(sum(float(o.get("shipping") or 0) for o in orders), 2), "orders": len(orders),
            "other": round(sum(float(o.get("subtotal") or 0) for o in other), 2), "other_n": len(other)}


CARRIERS = ("dhl", "dpd", "ups", "gls", "hermes", "fedex", "post_at", "other")


@settings.changes
def set_parcel(order: str, ids: list, carrier: str = "", tracking: str = "", parcel: Optional[str] = None) -> None:
    """#71: Bambu Lab often ships one order in several parcels. Mark which colors of an order are in a parcel
    (ids = product ids) with the carrier and tracking number; a new parcel without parcel id, no ids = remove it."""
    st = settings.load()
    lst, parcels = st.get("shop_list") or [], list(st.get("parcels") or [])
    try:
        want = {int(x) for x in ids or []}
    except (TypeError, ValueError):
        raise ValueError("Color not found")
    order = str(order or "")
    if parcel and not any(x["id"] == parcel for x in parcels):
        raise ValueError("Parcel not found")
    pid = parcel or "p" + datetime.now().strftime("%Y%m%d%H%M%S%f")[:17]
    out = []
    for e in lst:
        if e.get("state") == "ordered" and (e.get("order") or "") == order:
            if e["id"] in want:
                e = {**e, "parcel": pid}
            elif e.get("parcel") == pid:
                e = {k: v for k, v in e.items() if k != "parcel"}
        out.append(e)
    used = {e.get("parcel") for e in out if e.get("parcel")}
    running = {e.get("order") or "" for e in out if e.get("state") == "ordered"}
    used |= {x["id"] for x in parcels if x.get("order") in running}     # arrived parcels stay while their order runs
    if want:
        p = {"id": pid, "order": order, "carrier": carrier if carrier in CARRIERS else "", "tracking": str(tracking or "").strip()[:60],
             "date": next((x["date"] for x in parcels if x["id"] == pid), datetime.now().strftime("%Y-%m-%d"))}
        parcels = [x for x in parcels if x["id"] != pid] + [p]
    parcels = [x for x in parcels if x["id"] in used]        # parcels whose spools have all arrived are dropped
    settings.save({"shop_list": out, "parcels": parcels})


@settings.changes
def reorder(ids: list) -> None:
    """#68: sort the shopping list like the shop order (ids first in that order, the rest behind)."""
    lst = settings.load().get("shop_list") or []
    pos = {}
    for i, x in enumerate(ids or []):
        try:
            pos.setdefault(int(x), i)
        except (TypeError, ValueError):
            continue
    settings.save({"shop_list": sorted(lst, key=lambda e: pos.get(e["id"], len(pos)) if _open(e) else len(pos))})


def next_order(conn: sqlite3.Connection, product_id: int, order: Optional[str] = None) -> Optional[dict]:
    """The oldest open order (or just this one) a spool of this color is still missing from: {"order", "price", "refill"}, or None."""
    lst = settings.load().get("shop_list") or []
    miss = [e for e, g in zip(lst, _got(conn, lst)) if e["id"] == product_id and not _open(e) and g < int(e.get("qty") or 1)
            and (order is None or (e.get("order") or "") == order)]
    if not miss:
        return None
    e = min(miss, key=lambda e: (e.get("order") or "", e["since"]))
    r = conn.execute("SELECT sold_as FROM products WHERE id = ?", (product_id,)).fetchone()
    sold = r["sold_as"] if r else None
    return {"order": e.get("order") or "", "price": e.get("price"), "refill": sold == "refill" or (sold != "spool" and bool(e.get("refill")))}


@settings.changes
def set_min_stock(conn: sqlite3.Connection, product_id: int, n: int) -> None:
    """Minimum number of spools of one color (0 = no minimum: on the list only when the last one is used up)."""
    if not conn.execute("SELECT 1 FROM products WHERE id = ?", (product_id,)).fetchone():
        raise ValueError("Color not found")
    ms = dict(settings.load().get("min_stock") or {})
    ms.pop(str(product_id), None)
    if n > 0:
        ms[str(product_id)] = min(99, int(n))
    settings.save({"min_stock": ms})


REACH_DAYS = 60


def consumption(conn: sqlite3.Connection) -> dict:
    """Usage from the recorded prints (per spool and month). The remaining-percent history is not used: weighing and
    corrections would count as printed filament."""
    months: dict = {}
    per_product: dict = {}
    per60: dict = {}        # grams per color in the last REACH_DAYS days, for "lasts about …"
    since30 = (datetime.now() - timedelta(days=30)).strftime("%Y-%m-%d")
    since60 = (datetime.now() - timedelta(days=REACH_DAYS)).strftime("%Y-%m-%d")
    for r in conn.execute("SELECT ts, grams, detail FROM prints ORDER BY ts"):
        months[r["ts"][:7]] = months.get(r["ts"][:7], 0) + (r["grams"] or 0)
        if r["ts"][:10] < since60:
            continue
        try:
            detail = json.loads(r["detail"] or "[]")
        except ValueError:
            continue
        for d in detail:
            sp = conn.execute("SELECT product_id FROM spools WHERE id = ?", (d.get("spool_id"),)).fetchone() if d.get("spool_id") \
                else {"product_id": d["product_id"]} if d.get("product_id") else None      # a deleted spool: its color (STA-2)
            if sp:
                per60[sp["product_id"]] = per60.get(sp["product_id"], 0) + (d.get("grams") or 0)
                if r["ts"][:10] >= since30:
                    per_product[sp["product_id"]] = per_product.get(sp["product_id"], 0) + (d.get("grams") or 0)
    top = []
    for pid, g in sorted(per_product.items(), key=lambda x: -x[1])[:10]:
        p = conn.execute("SELECT p.*, l.name AS line FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?",
                         (pid,)).fetchone()
        if p:
            top.append({**dict(p), "grams": round(g)})
    first = conn.execute("SELECT MIN(ts) FROM prints").fetchone()[0]
    # usage per day: over the last REACH_DAYS days, or since the first print (at least two weeks, so one big
    # print on day one does not make a spool "last 2 days")
    days = REACH_DAYS
    if first:
        try:
            days = max(14, min(REACH_DAYS, (datetime.now() - datetime.fromisoformat(str(first)[:19])).days or 0))
        except ValueError:
            pass
    rate = {str(pid): round(g / days, 2) for pid, g in per60.items() if g > 0}
    # STA-3: all prints of the last 30 days (top30 has only those with a spool), the same number as in the statistics
    grams30 = conn.execute("SELECT COALESCE(SUM(grams), 0) FROM prints WHERE ts >= datetime('now', 'localtime', '-30 days')").fetchone()[0] or 0
    return {"months": [{"month": m, "grams": round(g)} for m, g in sorted(months.items())][-12:],
            "top30": top, "grams30": round(grams30), "since": first, "rate": rate, "rate_days": days}


def all_insights(conn: sqlite3.Connection) -> dict:
    st = settings.load()
    shop, mine = shopping(conn, st), noted(conn, st)
    if book_credits():                      # #170: after noted(): arrived orders have left the list by now
        st = settings.load()
    # a color you put on the list yourself shows up there only, not a second time under low / used up / missing;
    # taken off the list again, it is back in its old place
    ids = {p["id"] for p in mine}
    # #56: below the minimum stays visible until the noted spools cover the gap ("need" = still missing after the
    # noted ones); the button there puts exactly that number on the list
    qty = {}
    for p in mine:                          # #69: a color can be on the list more than once (ordered and noted again)
        qty[p["id"]] = qty.get(p["id"], 0) + int(p.get("qty") or 0)
    below = []
    for p in shop["below_min"]:
        need = p["want"] - p["have"] - qty.get(p["id"], 0)
        if need > 0:
            below.append({**p, "noted": qty.get(p["id"], 0), "need": need})
    shop = {"below_min": below,
            "low": [s for s in shop["low"] if s["product_id"] not in ids],
            "used_up": [p for p in shop["used_up"] if p["id"] not in ids]}
    # #63: loose refills in storage (each needs an empty spool), for the spool balance at the top of the list
    refills = conn.execute("SELECT COUNT(*) FROM spools WHERE is_refill = 1 AND status = 'stored'").fetchone()[0]
    from .logic import line_info
    bulk_lines = sorted(k for k, v in (line_info().get("lines") or {}).items() if v.get("bulk"))   # lines with the shop's volume discount
    return {"shopping": {**shop, "noted": mine, "arrived": arrived(conn, st, mine), "refills_stored": refills, "bulk_lines": bulk_lines}, "drying": drying(conn, st), "containers": containers(conn, st), "usage": consumption(conn)}
