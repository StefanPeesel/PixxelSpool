"""Move spools over from Spoolman (https://github.com/Donkie/Spoolman).

Two sources, both read only:
  - the Spoolman address: GET <address>/api/v1/spool?allow_archived=true (nested spool -> filament -> vendor)
  - an export file from Spoolman: /api/v1/export/spools?fmt=json or fmt=csv (flat keys like "filament.vendor.name")

Flow: load() reads and normalizes the spools and keeps them for a while under a token, preview() proposes for each
spool what it becomes in PixxelSpool (Bambu catalog color, own brand/color, or skip), commit() takes over what the
user confirmed in one transaction. Every imported spool remembers its Spoolman id (spools.import_ref), so importing
again skips it. Nothing is ever written to Spoolman.
"""
from __future__ import annotations

import csv
import io
import json
import re
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from . import db
from .brands import DEFAULT_NET_G, MATERIALS
from .logic import InventoryError, _hex_dist, default_overflow, get_spool, log, propose_slot, reserve_slot

DEFAULT_PORT = 7912
TIMEOUT = 10
MAX_BYTES = 20 * 1024 * 1024
KEEP_S = 3600            # a loaded import is kept this long for preview and commit
REF = "spoolman:{0}"     # spools.import_ref
NEAR = 3 * 40 ** 2       # colour distance up to which a catalog colour counts as "similar"

_loaded: dict = {}
_lock = threading.Lock()


# ------------------------------------------------------------------ reading

def normalize_url(url: str) -> list:
    """Addresses to try for what the user typed ("192.168.1.20", "spoolman.local:7912/", a pasted API link …)."""
    u = (url or "").strip()
    if not u:
        raise InventoryError("Please enter the Spoolman address")
    if not re.match(r"^https?://", u, re.I):
        u = "http://" + u
    p = urllib.parse.urlsplit(u)
    if not p.hostname:
        raise InventoryError("Invalid address")
    path = re.sub(r"/api/v1.*$", "", p.path).rstrip("/")
    base = f"{p.scheme.lower()}://{p.netloc}{path}"
    out = [base]
    if p.port is None:              # Spoolman's own port when none was given
        out.append(f"{p.scheme.lower()}://{p.hostname}:{DEFAULT_PORT}{path}")
    return out


def _get(url: str):
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "PixxelSpool"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:     # noqa: S310 (address typed in by the user)
        blob = r.read(MAX_BYTES + 1)
    if len(blob) > MAX_BYTES:
        raise InventoryError("Too much data from Spoolman")
    return json.loads(blob.decode("utf-8"))


def fetch(url: str) -> tuple:
    """(spools, base address, Spoolman version) read from a running Spoolman."""
    last = None
    for base in normalize_url(url):
        try:
            data = _get(base + "/api/v1/spool?allow_archived=true")
        except (urllib.error.URLError, OSError, ValueError) as e:
            last = e
            continue
        if not isinstance(data, list):
            last = ValueError()
            continue
        version = ""
        try:
            version = str((_get(base + "/api/v1/info") or {}).get("version") or "")
        except Exception:           # the version is only shown, it is not needed
            pass
        return data, base, version
    if isinstance(last, ValueError):
        raise InventoryError("This address does not answer like Spoolman")
    raise InventoryError("Spoolman not reachable. Check the address (e.g. http://192.168.1.20:7912) and that this device is in the same network.")


_CSV_ESC = ("'=", "'+", "'-", "'@", "'\t", "'\r")


def _unflatten(row: dict) -> dict:
    """{"filament.vendor.name": "X"} -> {"filament": {"vendor": {"name": "X"}}}"""
    out: dict = {}
    for key, val in row.items():
        if key is None:
            continue
        parts = str(key).split(".")
        cur = out
        for part in parts[:-1]:
            nxt = cur.get(part)
            if not isinstance(nxt, dict):
                nxt = cur[part] = {}
            cur = nxt
        cur[parts[-1]] = val
    return out


def parse_file(blob: bytes) -> list:
    """Spools from a Spoolman export file (JSON or CSV), or from a saved answer of /api/v1/spool."""
    if not blob:
        raise InventoryError("No file received")
    if len(blob) > MAX_BYTES:
        raise InventoryError("The file is too large")
    text = blob.decode("utf-8-sig", errors="replace").strip()
    if text[:1] in "[{":
        try:
            data = json.loads(text)
        except ValueError:
            raise InventoryError("The file is not a Spoolman export (JSON could not be read)")
        if isinstance(data, dict):
            data = data.get("spools") or data.get("items") or []
        if not isinstance(data, list):
            raise InventoryError("The file is not a Spoolman export")
        return [_unflatten(x) if any("." in str(k) for k in x) else x for x in data if isinstance(x, dict)]
    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows or "id" not in rows[0]:
        raise InventoryError("The file is not a Spoolman export")
    out = []
    for r in rows:
        clean = {}
        for k, v in r.items():
            if isinstance(v, str) and v.startswith(_CSV_ESC):
                v = v[1:]           # Spoolman protects spreadsheet formulas with a leading quote
            clean[k] = None if v == "" else v
        out.append(_unflatten(clean))
    return out


# ------------------------------------------------------------------ normalizing

def _num(v) -> Optional[float]:
    if v in (None, ""):
        return None
    try:
        return float(str(v).replace(",", "."))
    except ValueError:
        return None


def _txt(v, maxlen: int = 200) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip()[:maxlen]


def _bool(v) -> bool:
    return v is True or str(v).strip().lower() in ("1", "true", "yes")


def _hex(v) -> Optional[str]:
    s = _txt(v).lstrip("#")
    return "#" + s[:6].lower() if re.fullmatch(r"[0-9a-fA-F]{6}([0-9a-fA-F]{2})?", s) else None


def _date(v) -> Optional[str]:
    m = re.match(r"(\d{4}-\d{2}-\d{2})", _txt(v))
    return m.group(1) if m else None


def _extra(v) -> dict:
    """Spoolman keeps extra fields as JSON-encoded text ("\\"abc\\"")."""
    out = {}
    for k, raw in (v or {}).items() if isinstance(v, dict) else []:
        val = raw
        if isinstance(raw, str):
            try:
                val = json.loads(raw)
            except ValueError:
                val = raw
        if val in (None, "", [], {}):
            continue
        out[_txt(k, 40)] = val if isinstance(val, str) else json.dumps(val, ensure_ascii=False)
    return out


def _tags(v) -> list:
    if isinstance(v, list):
        uids = [t.get("uid") if isinstance(t, dict) else t for t in v]
    else:
        uids = str(v or "").split(",")
    out = []
    for u in uids:
        u = re.sub(r"[^0-9A-Fa-f]", "", str(u or "")).upper()
        if 8 <= len(u) <= 20 and u not in out:
            out.append(u)
    return out


def normalize(raw: dict) -> Optional[dict]:
    """One Spoolman spool in a fixed shape; None when it has no id."""
    sid = raw.get("id")
    try:
        sid = int(float(sid))
    except (TypeError, ValueError):
        return None
    fil = raw.get("filament") if isinstance(raw.get("filament"), dict) else {}
    ven = fil.get("vendor") if isinstance(fil.get("vendor"), dict) else {}
    net = _num(fil.get("weight"))
    initial = _num(raw.get("initial_weight")) or net
    used = _num(raw.get("used_weight")) or 0.0
    remain = _num(raw.get("remaining_weight"))
    if remain is None and initial:
        remain = max(0.0, initial - used)
    pct = None
    if remain is not None and initial:
        pct = max(0, min(100, round(remain * 100 / initial)))
    multi = [h for h in (_hex(x) for x in str(fil.get("multi_color_hexes") or "").split(",")) if h]
    return {
        "sid": sid,
        "vendor": _txt(ven.get("name"), 64),
        "name": _txt(fil.get("name"), 64),
        "material": _txt(fil.get("material"), 32),
        "hex": _hex(fil.get("color_hex")) or (multi[0] if multi else None),
        "colors": multi,
        "article": _txt(fil.get("article_number"), 64),
        "external_id": _txt(fil.get("external_id"), 120),
        "net_g": round(net) if net else None,
        "initial_g": round(initial) if initial else None,
        "remain_g": round(remain) if remain is not None else None,
        "remain_pct": pct,
        "spool_g": _num(raw.get("spool_weight")) or _num(fil.get("spool_weight")) or _num(ven.get("empty_spool_weight")),
        "price": _num(raw.get("price")),
        "fil_price": _num(fil.get("price")),
        "location": _txt(raw.get("location"), 64),
        "lot": _txt(raw.get("lot_nr"), 64),
        "comment": _txt(raw.get("comment"), 1000),
        "archived": _bool(raw.get("archived")),
        "registered": _date(raw.get("registered")),
        "first_used": _date(raw.get("first_used")),
        "extra": _extra(raw.get("extra")),
        "tags": _tags(raw.get("tags")),
    }


def load(spools: list, source: str) -> str:
    """Keep normalized spools for preview and commit; returns the token."""
    items = sorted((x for x in (normalize(r) for r in spools if isinstance(r, dict)) if x), key=lambda x: x["sid"])
    if not items:
        raise InventoryError("No spools found in Spoolman")
    token = secrets.token_urlsafe(12)
    with _lock:
        now = time.time()
        for k in [k for k, v in _loaded.items() if now - v["ts"] > KEEP_S]:
            del _loaded[k]
        _loaded[token] = {"ts": now, "items": items, "source": source}
    return token


def _get_loaded(token: str) -> dict:
    with _lock:
        got = _loaded.get(token or "")
    if not got:
        raise InventoryError("The import has expired. Please load it again.")
    return got


# ------------------------------------------------------------------ matching

def _words(s: str) -> list:
    s = re.sub(r"\(.*?\)", " ", (s or "").lower().replace("+", " plus "))
    return [w for w in re.split(r"[^0-9a-zäöüß]+", s) if w]


def is_bambu(vendor: str) -> bool:
    return bool(re.match(r"^\s*bambu", vendor or "", re.I))


def _catalog(conn: sqlite3.Connection) -> list:
    return [dict(r) for r in conn.execute(
        "SELECT p.id, p.color_name, p.name_en, p.name_de, p.bambu_no, p.sku, p.hex, p.discontinued, l.name AS line "
        "FROM products p JOIN lines l ON l.id = p.line_id WHERE l.brand IS NULL AND p.bambu_no IS NOT NULL")]


def _bambu_match(it: dict, cat: list) -> dict:
    """Best catalog colours for a Bambu spool: {"conf": "sure"|"check"|"none", "options": [product ids]}"""
    art = re.sub(r"\D", "", it["article"] or "")
    for p in cat:                               # 1. article number = Bambu number or SKU
        if (art and len(art) == 5 and art == p["bambu_no"]) or (it["article"] and p["sku"] and it["article"].lower() == p["sku"].lower()):
            return {"conf": "sure", "options": [p["id"]]}
    hay = _words(" ".join((it["material"], it["name"], it["external_id"].replace("_", " "))))
    hs = set(hay)
    lines: dict = {}
    for p in cat:
        lines.setdefault(p["line"], []).append(p)
    # 2. the line: the catalog line with the most words that all appear (PLA Basic Gradient beats PLA Basic)
    best_line, best_n = None, 0
    for ln in lines:
        lw = _words(ln)
        if lw and set(lw) <= hs and len(lw) > best_n:
            best_line, best_n = ln, len(lw)
    pool = lines[best_line] if best_line else [p for p in cat if _words(p["line"])[:1] == _words(it["material"])[:1]] or cat
    rest = set(hay) - set(_words(best_line or ""))

    def named(p) -> bool:
        for n in {p["name_en"], p["name_de"], p["color_name"]}:
            nw = _words(n or "")
            if nw and set(nw) <= rest:
                return True
        return False
    hexc = it["hex"] or ""
    ranked = sorted(pool, key=lambda p: (not named(p), _hex_dist(p["hex"] or "", hexc) if hexc else 0, p["discontinued"]))
    top = ranked[0] if ranked else None
    if top is None:
        return {"conf": "none", "options": []}
    sure = best_line is not None and named(top) and (not hexc or _hex_dist(top["hex"] or "", hexc) <= NEAR * 4)
    near = named(top) or (hexc and _hex_dist(top["hex"] or "", hexc) <= NEAR)
    return {"conf": "sure" if sure else "check" if near else "none", "options": [p["id"] for p in ranked[:8]]}


def _material(it: dict) -> tuple:
    """(material from the PixxelSpool list, extra words for the line name) for an own brand."""
    m = (it["material"] or "").strip()
    up = m.upper().replace(" ", "")
    for cand in sorted(MATERIALS, key=len, reverse=True):
        if cand != "Other" and up == cand.upper():
            return cand, ""
    first = (m.split() or [""])[0].upper()
    for cand in sorted(MATERIALS, key=len, reverse=True):
        if cand != "Other" and (first == cand.upper() or up.startswith(cand.upper())):
            extra = m[len(cand):].strip(" -+") if up.startswith(cand.upper()) else " ".join(m.split()[1:])
            return cand, extra[:30]
    return "Other", m[:30]


def custom_target(it: dict) -> dict:
    """The own brand line and colour a non-Bambu spool becomes."""
    brand = it["vendor"] or "Spoolman"
    mat, extra = _material(it)
    color = it["name"] or (it["hex"] or "").upper() or "?"
    name = " ".join(x for x in (brand[:30], mat, extra) if x)
    return {"brand": brand[:30], "material": mat, "extra": extra, "line": name, "color": color[:40], "hex": it["hex"]}


def _custom_product(conn: sqlite3.Connection, tgt: dict) -> Optional[int]:
    r = conn.execute("SELECT p.id FROM products p JOIN lines l ON l.id = p.line_id "
                     "WHERE l.name = ? AND lower(p.color_name) = lower(?)", (tgt["line"], tgt["color"])).fetchone()
    return r["id"] if r else None


# ------------------------------------------------------------------ preview

def _existing(conn: sqlite3.Connection) -> tuple:
    refs = {r["import_ref"]: r["id"] for r in conn.execute("SELECT id, import_ref FROM spools WHERE import_ref IS NOT NULL")}
    tags = {}
    for r in conn.execute("SELECT id, tray_uid, tag_uid FROM spools"):
        for t in (r["tag_uid"], (r["tray_uid"] or "").replace("NFC-", "")):
            if t:
                tags[t.upper()] = r["id"]
    return refs, tags


_UUID_KEYS = ("tag", "tray_uuid", "tray_uid", "bambu_tag", "rfid")


def _bambu_uuid(it: dict) -> Optional[str]:
    """Bambu tray UUID kept in an extra field by printer sync add-ons (e.g. extra "tag")."""
    for k, v in it["extra"].items():
        s = re.sub(r"[^0-9A-Fa-f]", "", str(v))
        if k.lower() in _UUID_KEYS and len(s) == 32:
            return s.upper()
    return None


def preview(conn: sqlite3.Connection, token: str) -> dict:
    got = _get_loaded(token)
    cat = _catalog(conn)
    byid = {p["id"]: p for p in cat}
    refs, tags = _existing(conn)
    rows = []
    for it in got["items"]:
        row = {k: it[k] for k in ("sid", "vendor", "name", "material", "hex", "colors", "remain_g", "remain_pct",
                                  "initial_g", "price", "location", "archived", "comment", "lot")}
        row["tag"] = bool(it["tags"] or _bambu_uuid(it))
        dup = refs.get(REF.format(it["sid"])) or next((tags[t] for t in it["tags"] + [_bambu_uuid(it) or ""] if t in tags), None)
        row["exists"] = dup
        if is_bambu(it["vendor"]):
            m = _bambu_match(it, cat)
            row["kind"], row["conf"] = "bambu", m["conf"]
            row["options"] = [{"id": i, "line": byid[i]["line"], "name_en": byid[i]["name_en"], "name_de": byid[i]["name_de"],
                               "color_name": byid[i]["color_name"], "bambu_no": byid[i]["bambu_no"], "hex": byid[i]["hex"]}
                              for i in m["options"]]
            row["choice"] = f"product:{m['options'][0]}" if m["options"] and m["conf"] != "none" else "custom"
        else:
            row["kind"], row["conf"], row["options"] = "custom", "sure", []
            row["choice"] = "custom"
        row["custom"] = custom_target(it)
        row["custom_new"] = _custom_product(conn, row["custom"]) is None
        if dup or (it["archived"] and it["remain_g"] in (None, 0)):
            row["default_skip"] = True
        rows.append(row)
    return {"token": token, "source": got["source"], "rows": rows}


# ------------------------------------------------------------------ commit

def _ensure_custom(conn: sqlite3.Connection, tgt: dict, it: dict) -> int:
    pid = _custom_product(conn, tgt)
    if pid:
        return pid
    ln = conn.execute("SELECT id FROM lines WHERE name = ?", (tgt["line"],)).fetchone()
    if ln:
        lid = ln["id"]
    else:
        net = it["net_g"] if it["net_g"] and 100 <= it["net_g"] <= 10000 else None
        spool_g = round(it["spool_g"]) if it["spool_g"] is not None and 0 <= it["spool_g"] <= 1500 else None
        cur = conn.execute("INSERT INTO lines (brand, name, spool_g, net_g, price, zone) VALUES (?, ?, ?, ?, ?, ?)",
                           (tgt["brand"], tgt["line"], spool_g, net, it["fil_price"], db.DEFAULT_ZONE))
        lid = cur.lastrowid
    colors = json.dumps(it["colors"]) if len(it["colors"]) > 1 else None
    cur = conn.execute("INSERT INTO products (line_id, color_name, name_de, name_en, hex, sku, colors, kind, in_catalog) "
                       "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)",
                       (lid, tgt["color"], tgt["color"], tgt["color"], tgt["hex"], it["article"] or None,
                        colors, "multi" if colors else None))
    return cur.lastrowid


def _place(conn: sqlite3.Connection, product_id: int, where: str) -> tuple:
    """(slot_id, in_cabinet) like "Add spool manually"; falls back to the other choice, then any reserve."""
    from .logic import _line_of
    home = db.home_cabinet(_line_of(conn, product_id))
    tries = [lambda: (reserve_slot(conn, home, _line_of(conn, product_id)), 0), lambda: propose_slot(conn, product_id)]
    if where != "reserve":
        tries.reverse()
    tries.append(lambda: (default_overflow(conn), 0))
    for t in tries:
        try:
            return t()
        except InventoryError:
            continue
    return None, 0


def _note(it: dict, labels: dict) -> Optional[str]:
    parts = [it["comment"]] if it["comment"] else []
    if it["location"]:
        parts.append(f"{labels.get('location') or 'Location'}: {it['location']}")
    if it["lot"]:
        parts.append(f"{labels.get('lot') or 'Lot'}: {it['lot']}")
    for k, v in it["extra"].items():
        if k.lower() in _UUID_KEYS:
            continue
        parts.append(f"{k}: {v}"[:200])
    parts.append(f"Spoolman #{it['sid']}")
    return " · ".join(parts)[:1000]


def commit(conn: sqlite3.Connection, token: str, choices: dict, where: str = "auto", labels: Optional[dict] = None) -> dict:
    """Take over the chosen spools. choices: {sid: "product:<id>" | "custom" | "skip"} (missing = skip)."""
    got = _get_loaded(token)
    labels = labels or {}
    refs, tags = _existing(conn)
    added, skipped, noplace = [], 0, 0
    for it in got["items"]:
        ch = str(choices.get(str(it["sid"])) or choices.get(it["sid"]) or "skip")
        if ch == "skip" or REF.format(it["sid"]) in refs:
            skipped += 1
            continue
        if ch.startswith("product:"):
            try:
                pid = int(ch.split(":", 1)[1])
            except ValueError:
                raise InventoryError("Invalid choice")
            if not conn.execute("SELECT 1 FROM products WHERE id = ?", (pid,)).fetchone():
                raise InventoryError("Color not found")
            bambu = True
        elif ch == "custom":
            pid = _ensure_custom(conn, custom_target(it), it)
            bambu = False
        else:
            raise InventoryError("Invalid choice")
        # tag: retrofitted NFC sticker for own brands, Bambu tray UUID from a sync add-on; never one in use
        tray_uid = tag_uid = None
        uuid = _bambu_uuid(it)
        if bambu and uuid and uuid not in tags:
            tray_uid = uuid
        elif not bambu and it["tags"] and it["tags"][0] not in tags:
            tag_uid = it["tags"][0]
            tray_uid = "NFC-" + tag_uid
        empty = it["archived"]
        slot, in_cab = (None, 0) if empty else _place(conn, pid, where)
        if not empty and slot is None:
            noplace += 1
        net = conn.execute("SELECT l.net_g FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (pid,)).fetchone()["net_g"]
        weight = it["initial_g"] if it["initial_g"] and 100 <= it["initial_g"] <= 10000 and it["initial_g"] != (net or DEFAULT_NET_G) else None
        pct = 0 if empty and it["remain_pct"] is None else it["remain_pct"]
        opened = it["first_used"] or (it["registered"] if pct is not None and pct < 98 else None)
        cur = conn.execute(
            "INSERT INTO spools (product_id, tray_uid, tag_uid, weight_g, status, slot_id, in_cabinet, note, price, "
            "remain_pct, received_at, opened_at, import_ref, not_ordered, created_at) "      # older stock, not a delivery
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, COALESCE(?, datetime('now', 'localtime')))",
            (pid, tray_uid, tag_uid, weight, "empty" if empty else "stored", slot, in_cab, _note(it, labels),
             round(it["price"], 2) if it["price"] is not None and 0 <= it["price"] < 10000 else None,
             pct, it["registered"], opened, REF.format(it["sid"]),
             f"{it['registered']} 12:00:00" if it["registered"] else None))
        sp_id = cur.lastrowid
        if pct is not None:
            conn.execute("INSERT INTO usage (spool_id, remain_pct) VALUES (?, ?)", (sp_id, pct))
        log(conn, sp_id, "import", f"Spoolman #{it['sid']}" + (f" -> {slot}" if slot else ""))
        refs[REF.format(it["sid"])] = sp_id
        if tray_uid:
            tags[(tag_uid or tray_uid).upper()] = sp_id
        added.append(sp_id)
    return {"added": len(added), "skipped": skipped, "noplace": noplace,
            "spools": [get_spool(conn, i) for i in added[:500]]}
