"""Pairing with the PixxelSpool integration in Home Assistant (HACS).

The options show a 6-digit code (valid for 10 minutes). Home Assistant sends it once, while the integration is set up,
to /api/ha/pair and gets its own long key back. Only a hash of the key is stored (data/ha_links.json). The integration
sends the key with every request (Authorization: Bearer …): it counts as signed in, also with an app password, and the
password never has to be typed into Home Assistant – but only for the few paths the integration uses (main._HA_KEY_PATHS).
Removing a link makes its key invalid.

Once a Home Assistant is paired, the data for the integration (/api/ha/state) is only given out with a key (or to a
signed-in browser with an app password), so nobody else in the network reads it along.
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
from typing import Callable

from . import db

log = logging.getLogger("halink")
PATH = db.DATA_DIR / "ha_links.json"
CODE_SECONDS = 600          # a pairing code is valid this long
CLIENT_TRIES = 5            # wrong codes from one address before it gets no further answer for this code
CODE_TRIES = 20             # wrong codes from all addresses together before the current code is dropped
MAX_LINKS = 10
_lock = threading.Lock()
_code: dict = {"code": "", "until": 0.0, "fails": 0, "burned": 0.0}
_seen: dict = {}            # id -> time of its last request (not saved)
_client_fails: dict = {}    # address -> wrong codes for the current code (one guesser can't burn the code for all)
_on_change: Callable[[], None] = lambda: None


class PairError(ValueError):
    pass


def set_listener(fn: Callable[[], None]) -> None:
    global _on_change
    _on_change = fn


def _load() -> dict:
    try:
        data = json.loads(PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) and isinstance(data.get("links"), list) else {"links": []}
    except (OSError, ValueError):
        return {"links": []}


def _save(data: dict) -> None:
    PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATH.with_suffix(".tmp")
    with open(os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    os.replace(tmp, PATH)


def _hash(key: str) -> str:
    # the key is 32 random bytes, so a plain SHA-256 is enough
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def new_code() -> dict:
    """A fresh 6-digit pairing code; an older one stops working."""
    with _lock:
        _code.update(code=f"{secrets.randbelow(1_000_000):06d}", until=time.time() + CODE_SECONDS, fails=0, burned=0.0)
        _client_fails.clear()
        return {"code": _code["code"], "expires_in": CODE_SECONDS}


def cancel_code() -> None:
    with _lock:
        _code.update(code="", until=0.0, fails=0)


def code_active() -> bool:
    return bool(_code["code"]) and time.time() < _code["until"]


def pair(code: str, name: str = "", client: str = "") -> dict:
    """Called by Home Assistant with the code from the options. Returns {"id", "key", "name"}. client: the caller's
    address; every failure answers the same, so a guesser does not learn whether a code is active at all."""
    code = re.sub(r"\D", "", str(code or ""))
    burned = locked = False
    with _lock:
        if not code_active() or _client_fails.get(client, 0) >= CLIENT_TRIES:
            raise PairError("Wrong pairing code")
        if not hmac.compare_digest(code, _code["code"]):
            _code["fails"] += 1
            _client_fails[client] = _client_fails.get(client, 0) + 1     # at most CODE_TRIES entries: then the code is gone
            locked = _client_fails[client] == CLIENT_TRIES      # this caller is out of tries: the options say so
            if _code["fails"] >= CODE_TRIES:
                _code.update(code="", until=0.0, fails=0, burned=time.time())
                burned = True
            entry = None
        else:
            data = _load()
            if len(data["links"]) >= MAX_LINKS:
                raise PairError("Too many paired Home Assistant installations")
            key = "psk_" + secrets.token_urlsafe(32)
            name = re.sub(r"[\x00-\x1f]", "", str(name or "")).strip()[:40] or "Home Assistant"
            entry = {"id": secrets.token_hex(4), "name": name, "key": _hash(key), "paired": int(time.time())}
            data["links"].append(entry)
            _save(data)
            _code.update(code="", until=0.0, fails=0)
            _seen[entry["id"]] = time.time()
    if entry is None:
        if burned or locked:
            _on_change()
        raise PairError("Wrong pairing code")
    log.info("Home Assistant paired: %s", entry["name"])
    _on_change()
    return {"id": entry["id"], "key": key, "name": entry["name"]}


def any_link() -> bool:
    return bool(_load()["links"])


def authenticate(header: str):
    """The link whose key is in this Authorization header, else None."""
    m = re.match(r"\s*Bearer\s+(psk_[\w-]{20,100})\s*$", str(header or ""))
    if not m:
        return None
    h = _hash(m.group(1))
    for link in _load()["links"]:
        if hmac.compare_digest(h, link.get("key", "")):
            _seen[link["id"]] = time.time()
            return link
    return None


def listing() -> dict:
    links = [{"id": x["id"], "name": x["name"], "paired": x.get("paired"), "last_seen": int(_seen[x["id"]]) if x["id"] in _seen else None}
             for x in _load()["links"]]
    return {"links": links, "code_active": code_active(), "code_left": max(0, int(_code["until"] - time.time())) if code_active() else 0,
            "code_burned": bool(_code.get("burned")) and not code_active(),
            # a caller used up its tries: the code still works for others, but Home Assistant (usually the only one)
            # gets no further answer for it
            "code_locked": code_active() and any(n >= CLIENT_TRIES for n in _client_fails.values())}


def remove(lid: str) -> None:
    with _lock:
        data = _load()
        data["links"] = [x for x in data["links"] if x["id"] != lid]
        _save(data)
        _seen.pop(lid, None)
    log.info("Home Assistant link removed")
    _on_change()
