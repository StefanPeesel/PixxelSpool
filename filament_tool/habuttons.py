"""Buttons at the printers through Home Assistant: a wireless button (Zigbee, Hue, Matter …) that Home Assistant knows
starts the next print of the queue on its printer. Pressing it is the "build plate is empty".

PixxelSpool listens to Home Assistant's events itself (WebSocket API), so nothing has to be set up there. A button is
taught: "press it now", and the next button event that comes is stored for the printer:
- ZHA, Hue, deCONZ: their events (zha_event, hue_event, deconz_event) with the device and the command;
- Zigbee2MQTT and Matter buttons: their event entities (event.*), a change of state is a press.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import socket
import ssl
import threading
import time
import urllib.parse
from typing import Callable, Optional

from . import db

log = logging.getLogger("habuttons")
CONF = db.DATA_DIR / "habuttons.json"
EVENTS = ("zha_event", "hue_event", "deconz_event")
LEARN_SECONDS = 60
REPEAT_SECONDS = 5           # a second press within this time is the same press (some buttons send several events)
FRESH_SECONDS = 10           # an event entity's timestamp older than this is a restored state, not a press
FRESH_LOCAL_SECONDS = 120    # the same against our own clock (no time of the event from Home Assistant): clocks differ

_lock = threading.Lock()
_learn: dict = {}            # printer id -> until when the next press is taken for it
_learned: dict = {}          # printer id -> the button just taught (for the options to show)
_last: dict = {}             # binding key -> time of the last press
_last_ts: dict = {}          # event entity -> timestamp of the last press taken from it
_state = {"connected": False, "error": ""}
_thread: Optional[threading.Thread] = None
_ws = None                   # the listening connection
_stop = threading.Event()
on_press: Optional[Callable[[str, dict], None]] = None      # set by main: on_press(printer id, binding)


# ------------------------------------------------------------------ stored buttons

def load() -> list:
    try:
        b = json.loads(CONF.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [x for x in b if isinstance(x, dict) and x.get("printer") and x.get("command") not in ("attribute_updated", "attribute_report", "checkin")] \
        if isinstance(b, list) else []


def _save(items: list) -> None:
    CONF.parent.mkdir(parents=True, exist_ok=True)
    tmp = CONF.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
    tmp.replace(CONF)


def remove(printer: str) -> None:
    with _lock:
        _save([b for b in load() if b["printer"] != printer])
        _learned.pop(printer, None)
    _renew()


def public() -> dict:
    now = time.time()
    return {"connected": _state["connected"], "error": _state["error"], "buttons": load(),
            "learning": [p for p, t in _learn.items() if t > now]}


def learn(printer: str) -> None:
    """Take the next button press for this printer (for a minute)."""
    with _lock:
        _learn.clear()           # one at a time: the press goes to the printer asked last
        _learn[printer] = time.time() + LEARN_SECONDS
        _learned.pop(printer, None)
    _renew()
    start()


def _renew() -> None:
    """Listen anew (other subscriptions): the listening connection is closed, the loop opens the next one."""
    ws = _ws
    if ws:
        ws.close()


def stop_learning() -> None:
    with _lock:
        _learn.clear()
    _renew()


# ------------------------------------------------------------------ what a press looks like

def _press(ev: dict, teaching: bool = False) -> Optional[dict]:
    """A button press in a Home Assistant event, as a binding: {kind, ..., label}. None if it is none."""
    t, d = ev.get("event_type"), ev.get("data") or {}
    if t in EVENTS:
        dev = d.get("device_id") or d.get("device_ieee") or d.get("id") or ""
        cmd = d.get("command") or d.get("type") or d.get("event") or ""
        if t == "hue_event" and d.get("type") not in (None, "short_release", "initial_press"):
            return None
        # ZHA also reports attribute changes of a button (attribute_updated, e.g. after it rejoined): that is no press
        if cmd in ("attribute_updated", "attribute_report", "checkin"):
            return None
        if dev and cmd != "":
            sub = d.get("subtype") or d.get("endpoint_id") or ""
            return {"kind": "event", "event_type": t, "device": str(dev), "command": str(cmd), "sub": str(sub),
                    "label": f"{cmd}{' ' + str(sub) if sub not in ('', None) else ''}"}
    if t == "state_changed":
        eid = d.get("entity_id") or ""
        new, old = d.get("new_state") or {}, d.get("old_state") or {}
        if not eid.startswith("event.") or new.get("state") in (None, "unavailable", "unknown") or new.get("state") == old.get("state"):
            return None
        # back from unavailable (Home Assistant restarted, Zigbee/Matter reconnected) or just set up: the entity shows
        # its last press again, which must never start a print. A button never pressed before starts at "unknown":
        # only while teaching does that count (teaching starts nothing).
        if old.get("state") in (None, "unavailable") or (old.get("state") == "unknown" and not teaching):
            return None
        ts = _stamp(new.get("state"))
        # compare with the time Home Assistant fired the change (its own clock): ours may differ (Docker, a Pi)
        fired = _stamp(ev.get("time_fired"))
        ref, fresh = (fired, FRESH_SECONDS) if fired is not None else (time.time(), FRESH_LOCAL_SECONDS)
        if ts is None or abs(ref - ts) > fresh or ts <= _last_ts.get(eid, 0):
            return None
        _last_ts[eid] = ts
        et = (new.get("attributes") or {}).get("event_type") or ""
        name = (new.get("attributes") or {}).get("friendly_name") or eid
        return {"kind": "entity", "entity_id": eid, "command": str(et), "label": f"{name}{' · ' + et if et else ''}"}
    return None


def _from_trigger(ev: dict) -> dict:
    """A state trigger's event (subscribe_trigger) as the state change it reports."""
    tr = (ev.get("variables") or {}).get("trigger") or {}
    # a trigger has no time_fired: the new state was written then (Home Assistant's clock)
    return {"event_type": "state_changed", "time_fired": (tr.get("to_state") or {}).get("last_updated"),
            "data": {"entity_id": tr.get("entity_id"), "new_state": tr.get("to_state"), "old_state": tr.get("from_state")}}


def _stamp(v) -> Optional[float]:
    """An event entity's state: the ISO time of its last event (None if it is not one)."""
    from datetime import datetime
    try:
        dt = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt.timestamp() if dt.tzinfo else None


def _key(b: dict) -> tuple:
    return (b.get("kind"), b.get("event_type"), b.get("device"), b.get("entity_id"), b.get("command"), b.get("sub"))


def _same(a: dict, b: dict) -> bool:
    if a.get("kind") != b.get("kind"):
        return False
    if a["kind"] == "entity":    # an event entity: the same entity, and the same kind of press when one was taught
        return a.get("entity_id") == b.get("entity_id") and (not a.get("command") or a.get("command") == b.get("command"))
    return _key(a) == _key(b)


def _device_name(dev: str) -> str:
    """The name Home Assistant gives the device, for the options (best effort)."""
    try:
        r = _command({"type": "config/device_registry/list"})
        for d in r.get("result") or []:
            if d.get("id") == dev or any(dev in (i[1] if len(i) > 1 else "") for i in d.get("identifiers") or []):
                return d.get("name_by_user") or d.get("name") or ""
    except Exception:
        pass
    return ""


def handle(ev: dict) -> None:
    now = time.time()
    with _lock:
        who = next((pid for pid, t in _learn.items() if t > now), None)
        p = _press(ev, teaching=bool(who))
        if not p:
            return
        if who:
            log.info("Button event while teaching: %s %s", ev.get("event_type"),
                     json.dumps({k: v for k, v in (ev.get("data") or {}).items() if k in ("command", "args", "params", "endpoint_id", "cluster_id", "type", "subtype", "event")})[:300])
            _learn.clear()
            if p["kind"] == "event":
                p["name"] = _device_name(p["device"])
            p["printer"] = who
            _save([b for b in load() if b["printer"] != who and not _same(b, p)] + [p])
            _learned[who] = p
            _last[_key(p)] = now
            log.info("Button taught for %s: %s", who, p.get("name") or p.get("entity_id") or p.get("device"))
            return
        b = next((b for b in load() if _same(b, p)), None)
        if not b or now - _last.get(_key(b), 0) < REPEAT_SECONDS:
            return
        _last[_key(b)] = now
    log.info("Button pressed for %s", b["printer"])
    if on_press:
        threading.Thread(target=on_press, args=(b["printer"], b), daemon=True).start()


# ------------------------------------------------------------------ the connection to Home Assistant

def start() -> None:
    """Listen while there are buttons (or one is being taught) and Home Assistant is connected."""
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_run, daemon=True, name="habuttons")
    _thread.start()


def _wanted() -> bool:
    return bool(load()) or any(t > time.time() for t in _learn.values())


def _endpoint() -> Optional[dict]:
    from . import homeassistant, supervisor
    cfg = homeassistant.load_config()
    if not cfg:
        return None
    if cfg.get("managed"):
        if supervisor.SOCKET and os.path.exists(supervisor.SOCKET):
            return {"unix": supervisor.SOCKET, "host": "localhost", "path": "/core/websocket", "token": supervisor.TOKEN}
        return {"addr": (supervisor.HOST, supervisor.PORT), "host": supervisor.HOST, "path": "/core/websocket", "token": supervisor.TOKEN}
    u = urllib.parse.urlparse(cfg["url"])
    tls = u.scheme == "https"
    port = u.port or (443 if tls else 80)
    return {"addr": (u.hostname, port), "host": u.netloc, "path": (u.path.rstrip("/") or "") + "/api/websocket",
            "token": cfg["token"], "tls": tls, "server_name": u.hostname}


class _WS:
    """A minimal WebSocket client (text frames) for Home Assistant's API."""

    def __init__(self, ep: dict, timeout: float = 15):
        if ep.get("unix"):
            s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            s.settimeout(timeout)
            s.connect(ep["unix"])
        else:
            s = socket.create_connection(ep["addr"], timeout)
            if ep.get("tls"):
                s = ssl.create_default_context().wrap_socket(s, server_hostname=ep["server_name"])
        self.s = s
        s.sendall((f"GET {ep['path']} HTTP/1.1\r\nHost: {ep['host']}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                   f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        self.f = s.makefile("rb")
        status = self.f.readline(1000).split()
        while self.f.readline(8000) not in (b"\r\n", b""):
            pass
        if len(status) < 2 or status[1] != b"101":
            raise ValueError("Home Assistant sent an unreadable answer")
        if self.recv().get("type") == "auth_required":
            self.send({"type": "auth", "access_token": ep["token"]})
            if self.recv().get("type") != "auth_ok":
                raise ValueError("Home Assistant refuses access")
        self.n = 0

    def send(self, obj: dict) -> int:
        if "type" in obj and obj.get("type") != "auth":
            self.n += 1
            obj = {"id": self.n, **obj}
        data = json.dumps(obj).encode()
        self._frame(1, data)
        return obj.get("id", 0)

    def _frame(self, op: int, data: bytes) -> None:
        n = len(data)
        size = bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + n.to_bytes(2, "big") if n < 65536 else bytes([0x80 | 127]) + n.to_bytes(8, "big")
        mask = os.urandom(4)
        self.s.sendall(bytes([0x80 | op]) + size + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv(self) -> dict:
        text = b""
        while True:
            head = self.f.read(2)
            if len(head) < 2:
                raise ConnectionResetError
            n = head[1] & 0x7F
            n = int.from_bytes(self.f.read(2), "big") if n == 126 else int.from_bytes(self.f.read(8), "big") if n == 127 else n
            if n > 50_000_000:
                raise ValueError("Home Assistant sent an unreadable answer")
            data, op = self.f.read(n), head[0] & 0x0F
            if op == 8:
                raise ConnectionResetError
            if op == 9:
                self._frame(10, data)
            elif op in (0, 1):
                text += data
                if head[0] & 0x80:
                    return json.loads(text)

    def close(self) -> None:
        self.closed = True
        try:
            self.s.shutdown(socket.SHUT_RDWR)      # wakes up a recv() in the listening thread
        except OSError:
            pass
        try:
            self.s.close()
        except OSError:
            pass


def _ws_closed(ws) -> bool:
    return bool(getattr(ws, "closed", False))


def _command(cmd: dict) -> dict:
    """One command on a connection of its own (the listening one only reads)."""
    ep = _endpoint()
    if not ep:
        raise OSError("Home Assistant is not connected")
    ws = _WS(ep)
    try:
        i = ws.send(cmd)
        while True:
            a = ws.recv()
            if a.get("id") == i and a.get("type") == "result":
                return a
    finally:
        ws.close()


def _run() -> None:
    wait = 5
    while not _stop.is_set():
        if not _wanted():
            _state.update(connected=False)
            time.sleep(3)
            if not _wanted():
                return            # started again when a button is taught
            continue
        ep = _endpoint()
        if not ep:
            _state.update(connected=False, error="Home Assistant is not connected")
            time.sleep(30)
            continue
        global _ws
        ws = None
        renewed = False
        try:
            ws = _WS(ep)
            ws.s.settimeout(None)
            for t in EVENTS:
                ws.send({"type": "subscribe_events", "event_type": t})
            learning = any(t > time.time() for t in _learn.values())
            entities = sorted({b["entity_id"] for b in load() if b.get("kind") == "entity"})
            if learning:            # every state change, only while a button is taught (a lot of traffic)
                ws.send({"type": "subscribe_events", "event_type": "state_changed"})
            elif entities:          # else only the taught event entities
                trig = ws.send({"type": "subscribe_trigger", "trigger": {"platform": "state", "entity_id": entities}})
            _ws = ws
            _state.update(connected=True, error="")
            wait = 5
            log.info("Listening to Home Assistant for printer buttons")
            until = max(_learn.values(), default=0)
            while not _stop.is_set():
                try:
                    m = ws.recv()
                except (OSError, ValueError):
                    renewed = _ws is None or ws is not _ws or _ws_closed(ws)
                    raise
                if m.get("type") == "event":
                    ev = m.get("event") or {}
                    if not learning and entities and m.get("id") == trig:      # a trigger: like a state change
                        ev = _from_trigger(ev)
                    # state changes of everything come in while teaching: only event entities matter
                    if ev.get("event_type") == "state_changed" and not str((ev.get("data") or {}).get("entity_id", "")).startswith("event."):
                        if learning and time.time() > until:
                            break           # taught nothing in time: listen without the flood again
                        continue
                    try:
                        handle(ev)
                    except Exception:
                        log.exception("button event")
                    if learning and not any(t > time.time() for t in _learn.values()):
                        break               # taught: listen without the flood again
                if not _wanted():
                    break
        except Exception as e:      # Home Assistant restarting, network … or closed on purpose (_renew)
            if renewed:
                continue
            _state.update(connected=False, error=str(e)[:200])
            log.info("Home Assistant events: %s, again in %d s", e, wait)
            time.sleep(wait)
            wait = min(wait * 2, 120)
        finally:
            if ws:
                ws.close()
            if _ws is ws:
                _ws = None
    _state.update(connected=False)
