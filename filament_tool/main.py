"""Web server (FastAPI): REST API, live updates via server-sent events, the single-page UI and background threads.

User-facing texts are English; the browser translates them with filament_tool/locales/*.json (de, es, fr, nl).
"""
from __future__ import annotations

import asyncio
import io
import ipaddress
import json
import logging
import os
import re
import secrets
import sqlite3
import subprocess
import threading
import time
import zipfile
from pathlib import Path
from typing import Optional

from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import settings, insights
from . import db, jobnames, logic
from .reader import ReaderThread
from .homeassistant import HAThread
from . import anycubic, archive, auth, bambu, brands, camera, habuttons, hms, host, logs, notices, offsite, printqueue, push, remote, stats, updater, vprinter
from . import halink, wireless_reader

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
logs.setup()
logs.set_detail(bool(settings.load().get("log_detail")))
STATIC = Path(__file__).parent / "static"
LOCALES = Path(__file__).parent / "locales"
MOCK = os.environ.get("FILAMENT_MOCK") == "1"
_started = time.time()

app = FastAPI(title="PixxelSpool")
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.middleware("http")
async def no_stale_cache(request: Request, call_next):
    """Make the iPhone home-screen app always load the new UI after an update."""
    resp = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp

_OPEN_PATHS = ("/static/", "/api/auth")


def ingress_prefix(request: Request) -> str:
    """Path prefix when opened through Home Assistant's sidebar (ingress), e.g. /api/hassio_ingress/<token>; else "".
    The Supervisor strips it before the request arrives, so routes stay the same; only redirects and links need it."""
    p = request.headers.get("x-ingress-path", "")
    return p.rstrip("/") if p.startswith("/api/hassio_ingress/") and "\n" not in p and "\r" not in p else ""


SUPERVISOR_PEER = "172.30.32.2"   # Home Assistant's Supervisor: the only sender of ingress (sidebar) requests


def from_ha_sidebar(request: Request) -> bool:
    """True only for requests through Home Assistant's sidebar while PixxelSpool runs as a Home Assistant app.
    Needs all three, so a header alone from the network never counts."""
    return host.HAAPP and (request.client.host if request.client else "") == SUPERVISOR_PEER \
        and bool(ingress_prefix(request))


def ha_user(request: Request) -> str:
    """Id of the Home Assistant user behind a sidebar request (set by the Supervisor), else ""."""
    uid = request.headers.get("x-remote-user-id", "") if from_ha_sidebar(request) else ""
    return uid if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", uid) else ""


def _ha_key_path(request: Request) -> bool:
    return _HA_KEY_PATHS.get(request.url.path) == request.method or (request.method == "HEAD" and request.url.path in _HA_KEY_PATHS)


def ha_key_ok(request: Request) -> bool:
    """A paired integration's key, on a path the integration uses."""
    return _ha_key_path(request) and bool(halink.authenticate(request.headers.get("authorization", "")))


def sidebar_signed_in(request: Request) -> bool:
    """#194: Home Assistant signed the user in, but any Home Assistant user may open the sidebar (also one who is no
    administrator). With an app password, a Home Assistant user therefore signs in once with it; PixxelSpool then
    remembers that user. Without a password the sidebar is open, like the home network."""
    return from_ha_sidebar(request) and (not auth.enabled() or auth.ha_user_trusted(ha_user(request)))
# calls of wireless readers: they bring their own token (or the pairing code) instead of the login cookie
_READER_PATHS = ("/api/wreader/pair", "/api/wreader/hello", "/api/wreader/scan")
_HA_PAIR = "/api/ha/pair"     # Home Assistant sends the pairing code here, before it has its key (halink.py)
# what the paired integration may reach with its key (pixxelspool-hacs api.py), nothing more: a leaked key must not be a
# full login (backups with the printers' access codes, settings, factory reset, new pairing codes)
_HA_KEY_PATHS = {"/api/ha/state": "GET", "/api/events": "GET", "/api/auth": "GET", "/api/printer/ctl": "POST",
                 "/api/printer/move": "POST", "/api/printer/home": "POST", "/api/printer/light": "POST", "/api/queue/next": "POST"}
_api_log = logging.getLogger("api")


@app.middleware("http")
async def log_calls(request: Request, call_next):
    """Detailed log only: every API call that changes something, and failed ones (path and status, never the body)."""
    if not _api_log.isEnabledFor(logging.DEBUG) or not request.url.path.startswith("/api/"):
        return await call_next(request)
    t0 = time.monotonic()
    resp = await call_next(request)
    if request.method != "GET" or resp.status_code >= 400:
        _api_log.debug("%s %s -> %d (%d ms)", request.method, request.url.path, resp.status_code, (time.monotonic() - t0) * 1000)
    return resp


# Names under which PixxelSpool is reached at home: IP addresses, names without a dot ("pixxelspool") and names of
# the local network. Public domains are not, because they can be pointed at the Pi by a foreign web page (DNS
# rebinding, see below). Own names (reverse proxy, DynDNS) can be added: PIXXELSPOOL_HOSTS="spool.example.com,nas.de"
_LOCAL_SUFFIXES = (".local", ".lan", ".home", ".home.arpa", ".internal", ".intranet", ".localdomain", ".localhost",
                   ".fritz.box", ".speedport.ip", ".ts.net", ".test")


def _local_host(host: str) -> bool:
    h = host.strip().lower()
    if h.startswith("["):                       # [IPv6]:port
        h = h[1:h.find("]")] if "]" in h else h[1:]
    elif h.count(":") == 1:                     # name:port (a bare IPv6 address has several colons)
        h = h.rsplit(":", 1)[0]
    h = h.rstrip(".")
    if not h or "." not in h and ":" not in h:
        return True
    try:
        ipaddress.ip_address(h)
        return True
    except ValueError:
        pass
    if h.endswith(_LOCAL_SUFFIXES):
        return True
    own = [x.strip().lower().lstrip(".") for x in os.environ.get("PIXXELSPOOL_HOSTS", "").split(",") if x.strip()]
    return any(h == x or h.endswith("." + x) for x in own)


@app.middleware("http")
async def local_names_only(request: Request, call_next):
    """DNS rebinding: a foreign web page can point its own domain name at the Pi's address and then talk to
    PixxelSpool as if it were its own site, the browser lets it read the answers. Without an app password that would
    be everything (data, backups with the printer's access code, factory reset). So without a password only names of
    the home network are accepted. With a password the foreign name has no login cookie and gets nowhere anyway."""
    if not auth.enabled() and not _local_host(request.headers.get("host", "")) and not from_ha_sidebar(request):
        text = ("PixxelSpool: this address is not accepted without an app password. Open PixxelSpool by its IP "
                "address or its local name, or set an app password (Options › System), or add the name to "
                "PIXXELSPOOL_HOSTS.")
        if request.url.path.startswith("/api/"):
            return JSONResponse({"error": text}, status_code=403)
        from fastapi.responses import PlainTextResponse
        return PlainTextResponse(text, status_code=403)
    return await call_next(request)


_DIRECT = host.direct_access()


@app.middleware("http")
async def ha_direct_access(request: Request, call_next):
    """Home Assistant app with "Direct access" switched off in its options: only Home Assistant's sidebar gets in.
    The port in the home network answers with a note; the page's files stay open (Docker's health check fetches one).
    #196: wireless readers stay allowed: they sign in with their own token (or the pairing code) and only reach this port."""
    if not _DIRECT and not request.url.path.startswith("/static/") and request.url.path not in _READER_PATHS \
            and request.url.path != _HA_PAIR and not ha_key_ok(request) \
            and (request.client.host if request.client else "") != SUPERVISOR_PEER:
        text = ("PixxelSpool: direct access is switched off. Open PixxelSpool from the Home Assistant sidebar, or "
                "switch on “Direct access” in Home Assistant under Settings › Apps › PixxelSpool › Configuration.")
        if request.url.path.startswith("/api/"):
            return JSONResponse({"error": text}, status_code=403)
        from fastapi.responses import PlainTextResponse
        return PlainTextResponse(text, status_code=403)
    return await call_next(request)


@app.middleware("http")
async def same_origin_only(request: Request, call_next):
    """Changes only from PixxelSpool's own pages: a foreign web page open in the same browser must not be able to
    send requests that empty spools, start a bulk inventory and so on (CSRF). Browsers mark such requests with
    Sec-Fetch-Site; apps, scripts and Home Assistant send none. The Host header is not compared on purpose: reverse
    proxies often rewrite it.
    SIC-1/COD-7/OPT-15: "same-site" is blocked as well (another app on the same host, e.g. on another port). Browsers
    without Sec-Fetch-Site (Safari before 16.4) may post only what a foreign page cannot send without asking first:
    PixxelSpool's own page always sends JSON or a file type, a form or a plain-text post from elsewhere is blocked.
    Apps, scripts, wireless readers and Home Assistant send no browser headers and are not affected."""
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        h = request.headers
        sfs = h.get("sec-fetch-site", "")
        blocked = sfs in ("cross-site", "same-site") or h.get("origin") == "null"
        if not blocked and request.method == "POST" and sfs not in ("same-origin", "none") \
                and (h.get("origin") or h.get("referer") or "Mozilla/" in h.get("user-agent", "")):
            ctype = h.get("content-type", "").split(";")[0].strip().lower()
            blocked = not ctype or ctype in _SIMPLE_TYPES
        if blocked:
            return JSONResponse({"error": "Request from another website blocked"}, status_code=403)
    resp = await call_next(request)
    # no framing ban on purpose: people show PixxelSpool in a Home Assistant dashboard
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    return resp


# Size of a request body: files only where files are uploaded, everything else is small JSON. Checked by the
# Content-Length and while reading (a body sent in chunks has none), so nobody can fill the Pi's memory.
_BODY_MAX = 8 * 1024 * 1024
_UPLOADS = ((re.compile(r"^/api/(3mf(/jobs)?|archive/upload)$"), 150 * 1024 * 1024), (re.compile(r"^/api/backup/restore$"), 200 * 1024 * 1024),
            (re.compile(r"^/api/printer/[^/]+/image$"), 2 * 1024 * 1024))
# content types a foreign web page can send without asking the browser first (CORS "simple" requests)
_SIMPLE_TYPES = ("text/plain", "multipart/form-data", "application/x-www-form-urlencoded")


class BodyGuard:
    """Pure ASGI wrapper (it has to see the body before FastAPI reads it into memory). Also: file uploads must say
    what they are (PixxelSpool's own page always does), so an old browser without Sec-Fetch-Site cannot be made to
    post a backup from a foreign page either."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS"):
            return await self.app(scope, receive, send)
        path = scope.get("path", "")
        limit, upload = next(((n, True) for pat, n in _UPLOADS if pat.match(path)), (_BODY_MAX, False))
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        ctype = headers.get("content-type", "").split(";")[0].strip().lower()
        error = None
        if upload and (not ctype or ctype in _SIMPLE_TYPES):
            error = (415, str(logic.InventoryError("Unsupported file upload")))      # (InventoryError: for i18n.py)
        try:
            if int(headers.get("content-length") or 0) > limit:
                error = (413, str(logic.InventoryError("File too large")))
        except ValueError:
            error = (400, "Invalid request")
        if error:
            resp = JSONResponse({"error": error[1]}, status_code=error[0])
            return await resp(scope, receive, send)
        seen = 0

        async def counted():
            nonlocal seen
            msg = await receive()
            if msg["type"] == "http.request":
                seen += len(msg.get("body", b""))
                if seen > limit:              # stop reading: the request ends as if the client had gone away
                    return {"type": "http.disconnect"}
            return msg
        return await self.app(scope, counted, send)


@app.middleware("http")
async def require_login(request: Request, call_next):
    """With an app password (Options › System) everything except the page itself, its files and the login needs a
    valid login cookie. Without a password nothing changes."""
    path = request.url.path
    if _ha_key_path(request) and re.match(r"\s*Bearer\s+psk_", request.headers.get("authorization", "")) \
            and not halink.authenticate(request.headers.get("authorization", "")):
        # a key no link has (any more): also without an app password, so the integration notices and asks to pair again
        return JSONResponse({"error": "Pair Home Assistant again: Options › PixxelSpool → Home Assistant", "pair": True}, status_code=401)
    if path in ("/", "/sw.js", "/favicon.ico") or path in _READER_PATHS or path == _HA_PAIR or path.startswith(_OPEN_PATHS) \
            or sidebar_signed_in(request) or ha_key_ok(request):
        return await call_next(request)
    tok = request.cookies.get(auth.COOKIE, "")
    if auth.valid(tok):     # SIC-2: only cookies with a session; those from before sessions sign in once more
        return await call_next(request)
    if path.startswith("/api/"):
        return JSONResponse({"error": "login", "login": True}, status_code=401)
    from fastapi.responses import RedirectResponse
    return RedirectResponse(ingress_prefix(request) + "/")


app.add_middleware(BodyGuard)


def _client_key(request: Request) -> str:
    """SIC-4: who is guessing, for the brute-force lock (auth._throttle): the Home Assistant user in the sidebar, else
    the device's address. Behind a reverse proxy on the same machine the last X-Forwarded-For entry (set by the proxy)."""
    if from_ha_sidebar(request):
        return "ha:" + ha_user(request)
    peer = request.client.host if request.client else ""
    fwd = (request.headers.get("x-forwarded-for") or "").split(",")[-1].strip()
    if fwd and peer in ("127.0.0.1", "::1"):
        return fwd[:64]
    return peer


def _login_cookie(request: Request, resp, remember: bool = True):
    days = auth.DAYS if remember else 1
    resp.set_cookie(auth.COOKIE, auth.token(days), max_age=days * 86400 if remember else None, httponly=True,
                    samesite="lax", secure=(request.headers.get("x-forwarded-proto") or request.url.scheme) == "https")
    return resp


@app.get("/api/auth")
def auth_state(request: Request):
    on, sidebar = auth.enabled(), from_ha_sidebar(request)
    return {"enabled": on, "needed": password_needed(), "ok": sidebar_signed_in(request) or auth.valid(request.cookies.get(auth.COOKIE, "")),
            "sidebar": sidebar,  # opened in Home Assistant's sidebar: no cookie, no passkeys; one sign-in per HA user
            "host": host.KIND,   # the sign-in screen shows only the reset way that fits this platform
            "passkeys": auth.passkeys_count() if on else 0, "passkey_lib": auth.passkeys_available()}


@app.post("/api/auth/login")
def auth_login(request: Request, payload: dict = Body(...)):
    if not auth.enabled():
        return {"ok": True}
    try:
        ok = auth.check_password(str(payload.get("password") or ""), _client_key(request))
    except auth.Locked as e:
        raise logic.InventoryError(str(e))
    if not ok:
        raise logic.InventoryError("Wrong password")
    if ha_user(request):     # #194: no cookie for Home Assistant's address, PixxelSpool remembers the HA user
        auth.trust_ha_user(ha_user(request))
        return {"ok": True}
    return _login_cookie(request, JSONResponse({"ok": True}), bool(payload.get("remember", True)))


@app.post("/api/auth/logout")
def auth_logout(request: Request):
    auth.end_session(request.cookies.get(auth.COOKIE, ""))      # SIC-2: the cookie stops working on the server, too
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(auth.COOKIE)
    return resp


def _auth_change_allowed(request: Request, payload: dict) -> None:
    """Changing the password needs a valid login and, when one is set, the current password (also in Home Assistant's
    sidebar). A forgotten password is reset with the app option "Reset password" (supervisor.on_start)."""
    try:
        signed_in = sidebar_signed_in(request) or auth.valid(request.cookies.get(auth.COOKIE, ""))
        if auth.enabled() and not (signed_in and auth.check_password(str(payload.get("current") or ""), _client_key(request))):
            raise logic.InventoryError("Wrong password")
    except auth.Locked as e:
        raise logic.InventoryError(str(e))


def password_needed() -> bool:
    """Without an app password everyone in the network gets in. Not so in the Home Assistant app with direct access
    off: there only Home Assistant's sidebar opens it, behind Home Assistant's own sign-in (readers and the paired
    integration come in with their own keys)."""
    return not (host.KIND == "haapp" and not _DIRECT)


def _adv_pw_error() -> logic.InventoryError:
    return logic.InventoryError("Advanced control needs an app password: set one in Options › System first."
                                if host.KIND != "haapp" else
                                "Advanced control needs an app password, or direct access switched off in the app's configuration in Home Assistant.")


def _adv_why() -> str:
    """Why advanced control (starting prints, axes, heating …) can't be used right now, "" if it can. Checked at each
    use, not only when it is switched on: settings from a backup, or a password reset, must not leave the printers
    open to anyone in the network."""
    if not settings.load().get("lan_control"):
        return str(logic.InventoryError("Turn on advanced control in the options first"))
    if password_needed() and not auth.enabled():
        return str(_adv_pw_error())
    return ""


def adv_allowed() -> bool:
    return not _adv_why()


def _adv_check() -> None:
    why = _adv_why()
    if why:
        raise logic.InventoryError(why)


NOPW_KEYS = ("nopassword", "nopassword-adv", "nopassword-2", "nopassword-adv-2")
NOPW_AGAIN_DAYS = 7


def password_hint() -> bool:
    """A note in the bell while no app password is set. Removed from the bell it comes back once a week later, then
    no more (until a password was set and removed again). With advanced control on it says that anyone in the network
    can control the printers. True if a note was added."""
    st = settings.load()
    if auth.enabled() or not password_needed() or not st.get("setup_done"):
        return False
    with db.session() as conn:
        if conn.execute(f"SELECT 1 FROM notices WHERE hidden = 0 AND key IN ({','.join('?' * len(NOPW_KEYS))})", NOPW_KEYS).fetchone():
            return False        # still in the bell
    h, now = st.get("nopw_hint") or {}, int(time.time())
    n = int(h.get("n") or 0)
    if n >= 2 or (n == 1 and now - int(h.get("at") or 0) < NOPW_AGAIN_DAYS * 86400):
        return False
    adv, sfx = st.get("lan_control"), "-2" if n else ""
    if adv:
        new = notices.add("system", "nopassword-adv" + sfx, "Advanced control is on without an app password: anyone in your network can control your printers. Set a password in Options › System.",
                          level="warn", link="opt:authtool", push_too=False)
    else:
        new = notices.add("system", "nopassword" + sfx, "No app password set: anyone in your network can open PixxelSpool. Set one in Options › System if others use your network.",
                          level="info", link="opt:authtool", push_too=False)
    settings.save({"nopw_hint": {"n": n + 1, "at": now}})     # also when the key was there already (shown before)
    return new


def _password_hint_watch() -> None:
    """Looks now and then whether the note is due again (a week after it was removed from the bell)."""
    while True:
        time.sleep(6 * 3600)
        try:
            if password_hint():
                broadcast({"type": "notices", **notices.unread()})
        except Exception as e:  # never stop the loop
            logging.getLogger("auth").warning("Password note: %s", e)


def _password_hint_gone() -> None:
    with db.session() as conn:
        conn.execute(f"DELETE FROM notices WHERE key IN ({','.join('?' * len(NOPW_KEYS))})", NOPW_KEYS)
    settings.save({"nopw_hint": {"n": 0, "at": 0}})     # a password removed later: the note may come again
    broadcast({"type": "notices", **notices.unread()})


@app.post("/api/auth/password")
def auth_password(request: Request, payload: dict = Body(...)):
    """Turn the password on or change it. Returns the new recovery code (shown once)."""
    _auth_change_allowed(request, payload)
    try:
        code = auth.set_password(str(payload.get("password") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    _password_hint_gone()
    if ha_user(request):     # no cookie for Home Assistant's address: remember the HA user instead
        auth.trust_ha_user(ha_user(request))
        return {"ok": True, "code": code}
    return _login_cookie(request, JSONResponse({"ok": True, "code": code}))


@app.post("/api/auth/recovery-code")
def auth_recovery_code(request: Request, payload: dict = Body(...)):
    _auth_change_allowed(request, payload)
    return {"code": auth.new_recovery_code()}


@app.post("/api/auth/off")
def auth_off(request: Request, payload: dict = Body(...)):
    if settings.load().get("lan_control") and password_needed():
        raise logic.InventoryError("Turn off advanced control first (Options › Printer): without a password anyone in your network could control your printers.")
    if _remote_serving():
        raise logic.InventoryError("Turn off remote access first (Options › System): without a password anyone with its address could open PixxelSpool.")
    _auth_change_allowed(request, payload)
    auth.disable()
    password_hint()
    return {"ok": True}


def _remote_serving() -> bool:
    """PixxelSpool's remote access (Tailscale HTTPS address) is on. Not known (Tailscale missing or not answering): off."""
    try:
        return bool(remote._ts()) and remote.serve_on()
    except Exception:       # noqa: BLE001 - Tailscale not answering
        return False


# ------------------------------------------------------------ passkeys (only while the password is on)
def _rp(request: Request) -> tuple:
    """The address the browser uses (e.g. pi.tail1234.ts.net behind Tailscale HTTPS): passkeys are bound to it."""
    hostport = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip().lower()
    name = hostport
    if name.startswith("["):
        name = name[1:].split("]", 1)[0]
    elif name.count(":") == 1:
        name = name.split(":", 1)[0]
    return name, hostport


def _passkeys_ready() -> None:
    if not auth.enabled():
        raise logic.InventoryError("Passkeys can only be used while the password is on")
    if not auth.passkeys_available():
        raise logic.InventoryError("Passkeys are not available: a package is missing. Please run the update again.")


def _need_login(request: Request) -> None:
    _passkeys_ready()
    if not auth.valid(request.cookies.get(auth.COOKIE, "")):
        raise logic.InventoryError("Please sign in first")


@app.post("/api/auth/passkey/options")
def auth_passkey_options(request: Request):
    """Sign-in with a passkey, step 1: a fresh challenge for the browser."""
    _passkeys_ready()
    return auth.passkey_login_options(_rp(request)[0])


@app.post("/api/auth/passkey/login")
def auth_passkey_login(request: Request, payload: dict = Body(...)):
    """Sign-in with a passkey, step 2: check the browser's answer, then the same login cookie as with the password."""
    _passkeys_ready()
    rp_id, hostport = _rp(request)
    try:
        auth.passkey_login(rp_id, hostport, str(payload.get("ticket") or ""), payload.get("credential") or {}, _client_key(request))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    return _login_cookie(request, JSONResponse({"ok": True}), bool(payload.get("remember", True)))


@app.get("/api/auth/passkeys")
def auth_passkeys(request: Request):
    _need_login(request)
    return {"passkeys": auth.passkeys_list(), "rp_id": _rp(request)[0]}


@app.post("/api/auth/passkeys/options")
def auth_passkeys_add_options(request: Request, payload: dict = Body(...)):
    """Add a passkey, step 1: needs the current password, like every other change of the sign-in."""
    _need_login(request)
    _auth_change_allowed(request, payload)
    return auth.passkey_register_options(_rp(request)[0])


@app.post("/api/auth/passkeys")
def auth_passkeys_add(request: Request, payload: dict = Body(...)):
    """Add a passkey, step 2: the ticket from step 1 shows that the password was entered."""
    _need_login(request)
    rp_id, hostport = _rp(request)
    try:
        return auth.passkey_register(rp_id, hostport, str(payload.get("ticket") or ""), payload.get("credential") or {},
                                     str(payload.get("name") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))


@app.patch("/api/auth/passkeys/{pk_id}")
def auth_passkeys_rename(request: Request, pk_id: int, payload: dict = Body(...)):
    _need_login(request)
    try:
        auth.passkey_rename(pk_id, str(payload.get("name") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    return {"ok": True}


@app.delete("/api/auth/passkeys/{pk_id}")
def auth_passkeys_remove(request: Request, pk_id: int):
    _need_login(request)
    auth.passkey_remove(pk_id)
    return {"ok": True}


@app.post("/api/auth/recover")
def auth_recover(request: Request, payload: dict = Body(...)):
    """Forgotten password: recovery code plus a new password."""
    try:
        code = auth.recover(str(payload.get("code") or ""), str(payload.get("password") or ""), _client_key(request))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    if ha_user(request):
        auth.trust_ha_user(ha_user(request))
        return {"ok": True, "code": code}
    return _login_cookie(request, JSONResponse({"ok": True, "code": code}))


_subscribers: "set[asyncio.Queue]" = set()
_loop: Optional[asyncio.AbstractEventLoop] = None
_watch = None
# as a Home Assistant app there is no reader on a cable, only wireless ones
_reader_state = {"status": "simulated" if MOCK else "missing" if host.HAAPP else "starting", "detail": "", "kind": None}
_reader: Optional[ReaderThread] = None
_last_scan: Optional[dict] = None


def broadcast(msg: dict) -> None:
    """Send an event to all open pages (thread-safe)."""
    data = json.dumps(msg, ensure_ascii=False, default=str)
    if _loop is None:
        return
    for q in list(_subscribers):
        _loop.call_soon_threadsafe(q.put_nowait, data)


_batch: dict = {"active": False, "tags": [], "items": []}
_BATCH_FILE = db.DATA_DIR / "batch.json"     # the spools scanned so far, so a restart does not lose them
_batch_lock = threading.Lock()      # a scan and storing the list never at the same time
_BATCH_UNDO = db.DATA_DIR / "batch-undo.json"     # the list stored last, to discard it from the preview (also after a restart)


def _batch_save() -> None:
    try:
        if _batch["active"]:
            tmp = _BATCH_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps({"active": True, "tags": _batch["tags"]}, ensure_ascii=False, default=str), encoding="utf-8")
            tmp.replace(_BATCH_FILE)
        elif _BATCH_FILE.exists():
            _BATCH_FILE.unlink()
    except OSError as e:
        logging.getLogger("batch").warning("Scanned spools not saved: %s", e)


def _batch_set(**kw) -> None:
    """Change the bulk inventory, keep it on disk and tell every open page."""
    _batch.update(**kw)
    _batch_save()
    broadcast({"type": "batch", **_batch_state()})


def _batch_load() -> None:
    try:
        data = json.loads(_BATCH_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    tags = [t for t in (data.get("tags") or []) if isinstance(t, dict) and t.get("tray_uid")] if isinstance(data, dict) else []
    if not (isinstance(data, dict) and data.get("active")):
        return
    with db.session() as conn:      # read again: the storage may have changed since
        items = [logic.batch_preview(conn, t, tags[:i]) for i, t in enumerate(tags)]
    _batch.update(active=True, tags=tags, items=items)
_ha = None
_printers: dict = {}      # printer id -> bambu.BambuThread (one connection per printer)
# printer id -> {"key": [state, task, file], "since": when it ended, "hidden": hidden with its ×} of the finished or
# failed print the printer still shows. Kept in data/job_done.json: a restart (every update) no longer starts the
# hours of "Show finished prints" again.
_JOB_DONE = db.DATA_DIR / "job_done.json"
_job_done_lock = threading.Lock()


def _job_done_load() -> dict:
    try:
        d = json.loads(_JOB_DONE.read_text(encoding="utf-8"))
        return {k: v for k, v in d.items() if isinstance(v, dict)} if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _job_done_save() -> None:
    try:
        tmp = _JOB_DONE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(_job_done), encoding="utf-8")
        tmp.replace(_JOB_DONE)
    except OSError as e:
        logging.getLogger("printer").warning("Finished print not saved: %s", e)


_job_done: dict = _job_done_load()


def _sync_printers(reload: str = "") -> None:
    """Start threads for new printers, stop removed ones; reload one printer after its settings changed."""
    ids = [p["id"] for p in bambu.printers()]
    for pid in list(_printers):
        if pid not in ids:
            _printers.pop(pid).stop()
            _cameras.pop(pid, None)
    for pid in ids:
        if pid not in _printers:
            cls = anycubic.AnycubicThread if (bambu.get(pid) or {}).get("type") == "anycubic" \
                else (bambu.MockPrinter if MOCK else bambu.BambuThread)
            t = cls(pid, _bambu_changed)
            t.start()
            _printers[pid] = t
        elif pid == reload:
            _printers[pid].reload()


def _multi() -> bool:
    return len(_printers) > 1


def _pname(pid: str) -> str:
    """Printer name for labels, empty with a single printer (the UI then shows no printer names)."""
    return bambu.name_of(pid) if _multi() else ""


# reached: the furthest slot gone to (going back does not make the slots after it unchecked); uids: the unknown tags;
# free: spools lying on free slots, asked once at the end (None = not asked yet, "on" = scanning them, "done");
# guess: an unknown tag that may belong to an unscanned spool on another slot, until the page answers
_audit: dict = {"active": False, "order": [], "idx": 0, "reached": 0, "seen": {}, "unknown": 0, "last": None, "skipped": [], "uids": [],
                "free": None, "guess": None}
_AUDIT_KEYS = ("active", "order", "idx", "reached", "seen", "unknown", "last", "skipped", "free")


def _audit_state() -> dict:
    return {k: _audit[k] for k in _AUDIT_KEYS}


_AUDIT_FILE = db.DATA_DIR / "audit.json"     # the stock check so far, so a restart does not lose it


def _audit_changed() -> None:
    """Keep the stock check on disk and tell every open page."""
    try:
        if _audit["active"]:
            tmp = _AUDIT_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(_audit, ensure_ascii=False, default=str), encoding="utf-8")
            tmp.replace(_AUDIT_FILE)
        elif _AUDIT_FILE.exists():
            _AUDIT_FILE.unlink()
    except OSError as e:
        logging.getLogger("audit").warning("Stock check not saved: %s", e)
    broadcast({"type": "audit", **_audit_state()})


def _audit_load() -> None:
    try:
        data = json.loads(_AUDIT_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if isinstance(data, dict) and data.get("active") and isinstance(data.get("order"), list):
        _audit_fresh(True, data["order"])
        _audit.update({k: data[k] for k in ("idx", "reached", "seen", "unknown", "skipped", "uids", "free") if k in data})


def _audit_fresh(active: bool = False, order: list = ()) -> None:
    _audit.update(active=active, order=list(order), idx=0, reached=0, seen={}, unknown=0, last=None, skipped=[], uids=[],
                  free=None, guess=None)


def _audit_seeds(conn: sqlite3.Connection, tag: dict) -> list:
    """Unscanned spools (in a place, not in the AMS) of the color a tag PixxelSpool doesn't know yet stands for."""
    if tag.get("plain") or not tag.get("variant_id"):
        return []
    m = (conn.execute("SELECT product_id FROM tag_map WHERE variant_id = ?", (tag["variant_id"],)).fetchone()
         or conn.execute("SELECT id AS product_id FROM products WHERE variant_id = ?", (tag["variant_id"],)).fetchone())
    return [dict(r) for r in conn.execute(
        "SELECT id, slot_id FROM spools WHERE product_id = ? AND tray_uid IS NULL AND status != 'empty' AND ams_slot IS NULL "
        "AND slot_id IS NOT NULL ORDER BY in_cabinet DESC, is_refill, id", (m["product_id"],))] if m else []


def _audit_apply(conn: sqlite3.Connection, spool_id: int, tag: dict):
    """Link the tag to that spool (as a normal scan would do, only with the right spool)."""
    logic._apply_tag(conn, spool_id, tag)
    logic.log(conn, spool_id, "linked", f"Tag {tag['tray_uid'][:8]}")
    return conn.execute(logic.SPOOL_SELECT + " WHERE s.id = ?", (spool_id,)).fetchone()


def _audit_link(conn: sqlite3.Connection, tag: dict, here: Optional[str]):
    """A tag PixxelSpool doesn't know yet: an unscanned spool of its color is expected on this slot? Then it is that
    one, the tag is linked to it. One on another slot only: the page asks whether it is that one (guess)."""
    seeds = _audit_seeds(conn, tag) if here else []
    seed = next((x for x in seeds if x["slot_id"] == here), None)
    if seed:
        return _audit_apply(conn, seed["id"], tag)
    # asked once per tag: after "No" it is an unknown tag. Several such spools on other slots: all are offered
    # (those not checked yet first)
    others = [x for x in seeds if str(x["id"]) not in _audit["seen"]] + [x for x in seeds if str(x["id"]) in _audit["seen"]]
    others = [x for i, x in enumerate(others) if x["slot_id"] not in [y["slot_id"] for y in others[:i]]]  # one per slot
    if others and tag.get("tray_uid") not in _audit["uids"]:
        _audit["guess"] = {"tag": tag, "spool_id": others[0]["id"], "spool_ids": [x["id"] for x in others[:12]],
                           "found_at": here}
    return None


def _audit_rename(rename: dict) -> None:
    """Slot codes changed while a stock check runs: its slots and findings move along."""
    if not (_audit["active"] and rename):
        return
    _audit["order"] = [rename.get(x, x) for x in _audit["order"]]
    _audit["skipped"] = [rename.get(x, x) for x in _audit["skipped"]]
    for st in _audit["seen"].values():
        st["found_at"] = rename.get(st.get("found_at"), st.get("found_at"))
    _audit["last"] = None
    _audit_changed()


def _audit_done(conn: sqlite3.Connection, slot: Optional[str]) -> bool:
    """Every spool expected on this slot (not in the AMS, not taken out) is checked already."""
    ids = [r["id"] for r in conn.execute("SELECT id FROM spools WHERE slot_id = ? AND status = 'stored' AND ams_slot IS NULL",
                                         (slot,))]
    return bool(ids) and all(str(i) in _audit["seen"] for i in ids)


def _audit_unknown(uid) -> None:
    if uid not in _audit["uids"]:       # the same tag twice is still one unknown spool
        _audit["uids"].append(uid)
    _audit["unknown"] = len(_audit["uids"])


def _audit_scan(tag: dict) -> None:
    free = _audit.get("free") == "on"        # spools from free slots: found, but on no slot of the walk
    here = None if free else _audit["order"][_audit["idx"]] if _audit["order"] else None
    if _audit.get("guess"):                  # a question left open: that tag counts as unknown, as before
        _audit_unknown(_audit["guess"]["tag"].get("tray_uid"))
        _audit["guess"] = None
    guess = None
    with db.session() as conn:
        r = conn.execute(logic.SPOOL_SELECT + " WHERE s.tray_uid = ?", (tag.get("tray_uid"),)).fetchone()
        linked = r is None and not free and _audit_link(conn, tag, here)
        r = r or linked
        if r is None and _audit.get("guess"):
            g = _audit["guess"]
            guess = [dict(x) for i in (g.get("spool_ids") or [g["spool_id"]])
                     for x in [conn.execute(logic.SPOOL_SELECT + " WHERE s.id = ?", (i,)).fetchone()] if x]
        nxt = _audit["idx"] + 1
        if (not free and r is not None and r["slot_id"] != here and nxt < len(_audit["order"]) and _audit["order"][nxt] == r["slot_id"]
                and _audit_done(conn, here)):
            # this slot is complete and the spool belongs on the next one: the walk was on its way there already
            _audit["idx"], _audit["reached"] = nxt, max(_audit["reached"], nxt)
            here = r["slot_id"]
    if linked:
        broadcast({"type": "changed"})
    if r is None and guess:             # "Is this the spool from …?"
        _audit["last"] = {"kind": "guess", "spool": guess[0], "spools": guess, "found_at": here}
    elif r is None:
        _audit_unknown(tag.get("tray_uid"))
        _audit["last"] = {"kind": "unknown"}
    elif r["status"] == "empty":        # marked as empty, but here it is: the page offers to store it again
        _audit["last"] = {"kind": "empty", "spool": dict(r), "found_at": here}
    else:
        sp = dict(r)
        kind = "free" if free else "ok" if sp["slot_id"] == here else "misplaced"
        _audit["seen"][str(sp["id"])] = {"kind": kind, "found_at": here}
        # on its slot, but taken out or in the AMS according to PixxelSpool: the page offers "Put back"
        out = kind == "ok" and (sp["status"] == "in_use" or sp["ams_slot"])
        _audit["last"] = {"kind": "out" if out else kind, "spool": sp, "found_at": here}
    _audit_changed()


_reader_test = {"until": 0.0}
_link_next = {"spool_id": None, "until": 0.0}   # "retrofit tag": the next sticker placed belongs to this spool


def _plain_scan(tag: dict) -> None:
    """Retrofitted tag (NTAG sticker): show the linked spool, or offer to link it."""
    global _last_scan
    import time as _t
    if _batch["active"]:
        broadcast({"type": "toast", "text": "Sticker tags don't work while storing several spools"})
        return
    with db.session() as conn:
        sid = _link_next["spool_id"] if _t.time() < _link_next["until"] else None
        _link_next.update(spool_id=None, until=0.0)
        if sid is not None:
            try:
                result = {"kind": "linked", "tag": None, "spool": logic.link_plain(conn, sid, tag)}
            except logic.InventoryError as e:
                result = {**logic.plain_scan(conn, tag), "msg": str(e)}
        else:
            result = logic.plain_scan(conn, tag)
    _last_scan = result
    if result["kind"] in ("known", "linked") and result.get("spool"):
        _recent_plain.update(spool_id=result["spool"]["id"], at=_t.time())
    broadcast({"type": "scan", "result": result})
    if result["kind"] == "linked":
        broadcast({"type": "changed"})


def on_tag(tag: dict) -> None:
    global _last_scan
    import time as _t
    if _t.time() < _reader_test["until"] or not settings.load().get("setup_done"):
        # read test (options / setup): only show the result, do not touch the stock
        broadcast({"type": "testscan", "tag": tag})
        return
    if _audit["active"] and not (tag.get("plain") and _t.time() < _link_next["until"]):   # a sticker being linked goes on
        _audit_scan(tag)
        return
    if tag.get("plain"):
        _plain_scan(tag)
        return
    if _batch["active"]:
        with _batch_lock:       # while the list is being stored, a scan waits and then counts as a scan of its own
            if _batch["active"]:
                if any(t["tray_uid"] == tag["tray_uid"] for t in _batch["tags"]):
                    broadcast({"type": "batch", "dup": True, **_batch_state()})
                    return
                with db.session() as conn:
                    preview = logic.batch_preview(conn, tag, _batch["tags"])
                _batch_set(tags=_batch["tags"] + [tag], items=_batch["items"] + [preview])
                return
    with db.session(write=True) as conn:
        result = logic.handle_scan(conn, tag, ask_order=True)
    _last_scan = result
    broadcast({"type": "scan", "result": result})


def on_status(status: str, detail: str) -> None:
    if status == "read_error":  # short glitch while placing a spool, the reader stays ready
        broadcast({"type": "readerror", "detail": detail})
        return
    _reader_state.update(status=status, detail=detail, kind=_reader.kind if _reader else None)
    broadcast({"type": "reader", **_reader_state})


@app.on_event("startup")
async def startup() -> None:
    threading.Thread(target=vprinter.start, daemon=True, name="vprinter-start").start()
    if habuttons.load():
        habuttons.start()
    global _loop
    _loop = asyncio.get_running_loop()
    host.secure_data_dir()
    from . import __version__
    db.before_version(__version__)
    db.init()
    settings.note_version(__version__)
    if host.HAAPP:
        from . import supervisor
        supervisor.on_start()
    with db.session() as conn:
        brands.fill_shop_prices(conn)
    global _reader
    if not MOCK:
        _reader = ReaderThread(on_tag, on_status, settings.load, quiet_missing=host.HAAPP)
        _reader.start()
    global _ha
    _ha = HAThread(lambda res: broadcast({"type": "changed"}))
    _ha.start()
    _sync_printers()
    if host.KIND != "pi":   # the Pi uses a systemd timer for this
        threading.Thread(target=_daily_backups, daemon=True, name="daily-backup").start()
    global _watch
    _watch = notices.Watcher(lambda: dict(_printers), _pname, lambda: _ha, _job_view,
                             lambda: broadcast({"type": "notices", **notices.unread()}))
    _watch.start()
    password_hint()
    threading.Thread(target=_password_hint_watch, daemon=True, name="password-note").start()
    wireless_reader.start_watch()
    _batch_load()
    _audit_load()
    if host.KIND == "pi":
        threading.Thread(target=_confirm_update, daemon=True, name="update-guard").start()
    from . import power
    power.check_and_start()
    threading.Thread(target=archive.settle, daemon=True, name="print-archive").start()
    if not MOCK:
        threading.Thread(target=_thumbs_backfill, daemon=True, name="print-pictures").start()


def _thumbs_backfill() -> None:
    """Pictures, and with the print archive on the print files, of prints recorded before PixxelSpool kept them:
    read from the printer once, as long as the files are still there (any folder of its SD card), and only while that
    printer is not printing. A print's file is found by its name, else by a plate that used as much filament and
    shares a word with the print's name. Done for good once every printer was asked (a marker in the picture
    folder); a printer that was busy or not reachable is asked again later."""
    import zipfile
    log = logging.getLogger("bambu")
    done = stats.THUMBS / ".filled5"         # 5: the files into the print archive too
    if done.exists():
        return
    time.sleep(90)                      # the printers connect first
    busy = lambda t: not t.snapshot() or bambu.job(t.snapshot())["state"] in ("prepare", "running", "pause")
    for _ in range(12):                 # at most a few hours of attempts, then again at the next start
        later, keep = False, archive.on()
        with db.session() as conn:
            rows = [dict(r) for r in conn.execute("SELECT id, task, name, file, printer, grams, minutes, archive FROM prints "
                                                  "ORDER BY id DESC LIMIT 300")]
        first, todo = next(iter(_printers), ""), {}
        for r in rows:
            if (r.get("file") or r.get("name")) and (not stats.thumb_file(r) or keep and not archive.path(r.get("archive"))):
                pid = next((p for p in list(_printers) if bambu.name_of(p) == r.get("printer")), first if not r.get("printer") else "")
                todo.setdefault(pid, []).append(r)
        for pid, rs in todo.items():
            cfg, t = bambu.get(pid) if pid else None, _printers.get(pid)
            if not cfg or not t:
                continue                 # that printer is gone: nothing to read
            if busy(t):
                later = True             # printing (or not connected): this printer's files wait
                continue
            try:
                files = bambu.list_print_files(cfg)
            except Exception as e:
                later = True
                log.info("Print pictures, %s: %s", bambu.name_of(pid), e)
                continue
            hits, missing = {}, []       # print id -> (path, plate; 0 = the plate the file was sliced for)
            for r in rs:
                path = bambu.match_print_file(files, r.get("file"), r.get("name"))
                if path:
                    hits[r["id"]] = (path, bambu.plate_of(r.get("name")))
                else:
                    missing.append(r)
            # no file of that name: a print's job name often is not its file's name. A plate that used as much
            # filament and shares a word with the name is that print's (every file read once)
            rest = [r for r in missing if (r.get("grams") or 0) >= 1]
            plates = {}
            for path in (files if rest else []):
                if busy(t):
                    later = True
                    break
                try:
                    plates[path] = bambu.print_file_plates(cfg, path)
                except Exception as e:
                    log.info("Print file %s: %s", path, e)
                time.sleep(1)
            for r in rest if plates else []:
                hit = bambu.match_by_content(plates, r.get("name") or r.get("file"), r.get("grams"), r.get("minutes"))
                if hit:
                    hits[r["id"]] = hit
                    missing.remove(r)
                    log.debug("Print file of %s: %s plate %d (by amount)", r.get("name"), *hit)
            # each file read once: the picture of the print's plate, the file into the archive
            byid, got, kept = {r["id"]: r for r in rs}, 0, 0
            for path in dict.fromkeys(p for p, _ in hits.values()):
                if busy(t):
                    later = True
                    break
                try:
                    data = bambu.download_print_file(cfg, path=path)
                    z = zipfile.ZipFile(data)
                    m = bambu.model_name(cfg.get("serial") or "")
                    sha = archive.keep(data, path, "Bambu Lab " + m if m else "") if keep else None
                except bambu.NotYet:
                    missing += [byid[i] for i, (p, _) in hits.items() if p == path]
                    continue
                except Exception as e:
                    later = True
                    log.info("Print file %s: %s", path, e)
                    continue
                for i, (p, plate) in hits.items():
                    if p != path:
                        continue
                    r = byid[i]
                    plate = plate if plate and "Metadata/plate_%d.png" % plate in z.namelist() else bambu.sliced_plate(z)
                    if not stats.thumb_file(r):
                        big, small = bambu.plate_pngs(z, plate)
                        stats.save_thumb(r.get("task"), r.get("file"), big, small, print_id=r["id"])
                        got += big is not None
                    if sha:
                        with db.session() as conn:
                            conn.execute("UPDATE prints SET archive = ?, plate = ? WHERE id = ?", (sha, plate, r["id"]))
                        kept += 1
                time.sleep(2)
            log.info("Print pictures, %s: %d pictures, %d print files kept, of %d prints (%d print files on the printer)%s",
                     bambu.name_of(pid), got, kept, len(rs), len(files),
                     "; no file for: " + ", ".join(dict.fromkeys(r.get("name") or r.get("file") for r in missing)) if missing else "")
        if not later:
            try:
                stats.THUMBS.mkdir(parents=True, exist_ok=True)
                done.write_text("1")
            except OSError:
                pass
            return
        time.sleep(900)


@app.on_event("shutdown")
async def shutdown() -> None:
    from . import power
    power.clean_stop()


def _confirm_update() -> None:
    """A freshly updated version that runs for a while works: the update guard is no longer needed (guard.py)."""
    from . import __version__, guard
    time.sleep(guard.CONFIRM_AFTER)
    g = guard.confirm(__version__)
    if g and g.get("auto"):
        notices.add("update", f"autodone:{g.get('to')}", "Security update {0} was installed automatically.",
                    [g.get("to")], "info", "opt:updatetool")


def _daily_backups() -> None:
    """Nightly backup without systemd (Windows app, desktop): at 3:30, or soon after start when today's is missing."""
    from datetime import datetime, timedelta
    from . import daily_backup
    time.sleep(120)
    while True:
        try:
            if not (db.DATA_DIR / "backups" / f"inventory-{datetime.now():%Y-%m-%d}.db").exists():
                daily_backup.run(settings.load()["backup_keep_days"])
                offsite.run()
        except Exception as e:
            logging.getLogger("backup").warning("Daily backup failed: %s", e)
        now = datetime.now()
        nxt = now.replace(hour=3, minute=30, second=0, microsecond=0)
        if nxt <= now:
            nxt += timedelta(days=1)
        time.sleep(min((nxt - now).total_seconds(), 6 * 3600))


@app.exception_handler(logic.InventoryError)
async def inventory_error(_: Request, exc: logic.InventoryError):
    return JSONResponse({"error": str(exc)}, status_code=409)


# a request body with a missing field or a wrong type (e.g. {"slot_id": "x"}) is the caller's mistake: answer 400
# instead of an "Internal Server Error"; the log keeps the details in case it was a bug after all
@app.exception_handler(KeyError)
@app.exception_handler(TypeError)
@app.exception_handler(ValueError)
@app.exception_handler(AttributeError)
@app.exception_handler(OverflowError)            # a number larger than the database can hold
@app.exception_handler(sqlite3.InterfaceError)    # a list or object where a text or number belongs
@app.exception_handler(sqlite3.ProgrammingError)
async def bad_request(request: Request, exc: Exception):
    _api_log.warning("Bad request %s %s: %r", request.method, request.url.path, exc, exc_info=exc)
    return JSONResponse({"error": str(logic.InventoryError("Invalid request"))}, status_code=400)   # (InventoryError: so i18n.py finds the text)


# two screens (or the AMS and a screen) changing the same thing at once: the database turned the later change down
# (slot taken, spool or color deleted in the meantime, database busy): a clear 409 instead of an "Internal Server Error"
@app.exception_handler(sqlite3.IntegrityError)
@app.exception_handler(sqlite3.OperationalError)
async def changed_meanwhile(request: Request, exc: Exception):
    if isinstance(exc, sqlite3.OperationalError) and not any(w in str(exc) for w in ("locked", "busy")):
        _api_log.error("Database error %s %s: %r", request.method, request.url.path, exc, exc_info=exc)
        return JSONResponse({"error": "Internal Server Error"}, status_code=500)
    _api_log.warning("Conflict %s %s: %r", request.method, request.url.path, exc, exc_info=exc)
    return JSONResponse({"error": str(logic.InventoryError("Changed elsewhere at the same time. Please try again."))}, status_code=409)


# donation pages for the app (Options › About and the one-time note). Empty = no button.
DONATE_LINKS = {
    "github": "pixxelhoff",   # GitHub Sponsors user name -> https://github.com/sponsors/<name>
    "kofi": "pixxelhoff",   # Ko-fi page name -> https://ko-fi.com/<name>
}


@app.get("/")
def index(request: Request):
    from fastapi.responses import HTMLResponse
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    ver = str(int(max(f.stat().st_mtime for f in STATIC.iterdir())))
    from . import __version__
    html = html.replace("__PM_RELEASE__", __version__).replace("__PM_REPO__", updater.REPO)
    # language: inline the dictionary so the UI starts already translated
    lang = settings.lang(request.headers.get("accept-language", ""))
    words = {}
    if lang != "en":
        try:
            words = json.loads((LOCALES / f"{lang}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            lang, words = "en", {}
    donate = {k: v for k, v in DONATE_LINKS.items() if v}
    boot = "<script>window.PS_LANG=%s;window.PS_DICT=%s;window.PS_DONATE=%s;</script>" % (
        json.dumps(lang), json.dumps(words, ensure_ascii=False).replace("<", "\\u003c"), json.dumps(donate))
    html = html.replace('<html lang="en">', f'<html lang="{lang}">').replace("<script src=\"static/app.js", boot + "<script src=\"static/app.js", 1)
    return HTMLResponse(html.replace("VERSION", ver), headers={"Cache-Control": "no-cache"})


LABEL_TEXTS = ["Labels", "Labels for your storage slots. The QR code opens the slot in PixxelSpool.", "Storage", "all",
               "Reserve areas too", "Size", "Custom", "Content", "Storage name", "Purpose / label", "Position (level and slot)",
               "QR code", "Logo in the QR code", "Look", "Colored strip", "Color", "Rounded corners", "Cut lines", "Sheet",
               "Gap between labels", "Page margin", "Skip fields at the start",
               "For a sheet that is already partly used: the first fields stay empty.", "Print",
               "In the print dialog choose: paper A4, scale 100 % (not “fit to page”), margins “none” and no headers and footers.",
               "Reset settings", "1 label", "{0} labels", "{0} per page", "1 page", "{0} pages", "QR opens {0}",
               "Safari: switch off “Print headers and footers” in the print dialog, otherwise the labels do not fit on the page.",
               "QR code opens", "The .local name keeps working when the router gives PixxelSpool a new IP address.",
               "Direct access is switched off in Home Assistant: a phone can't open these QR codes. Switch on “Direct access” in the app's configuration in Home Assistant.",
               "Printing does not work in the Home Screen app. Copy the link and open it in Safari to print.",
               "Copy link", "Link copied", "Storage slots", "Spools",
               "Labels to stick on your spools. The QR code opens the spool in PixxelSpool.", "Print on", "Label printer",
               "A4 sheet", "Continuous tape: the first number is the tape width, the second the length of one label.",
               "Material", "Brand", "Color name", "Color dot", "Article number", "Hex code", "Storage slot", "Filament left",
               "Received", "Price", "Drying", "Black only (thermal printers)",
               "In the print dialog choose your label printer, the paper size of your labels (continuous tape: its width), "
               "scale 100 % and margins “none”.",
               "not in storage", "1 spool selected", "{0} spools selected", "Search", "Select none", "Select all",
               "Nothing found.", "There are no spools in storage yet.", "Tick the spools you want labels for.",
               "Colors", "One label per color, for example for samples or a box. Tick the colors below.", "QR code leads to",
               "The spool", "The color", "Shop page", "Opens the color in PixxelSpool: stock, your spools, shopping list.",
               "QR opens the shop page", "1 color selected", "{0} colors selected", "Only colors you have",
               "Tick the colors you want labels for.", "Landscape", "Portrait", "Open as PDF", "Download PDF",
               "For label printers with their own app (e.g. Niimbot): open the PDF and share it to the app. One page per label, in exactly the label size.",
               "Generate labels ({0})", "Preview of the first label", "Example", "Back to the preview", "1 slot selected",
               "{0} slots selected", "Tick the slots you want labels for.", "Reserve",
               "A PDF with the A4 pages, to print or keep.", "Spool number", "Box {0} · {1} spools"]


def _label_bases(request: Request, addr_choice: str):
    """Addresses a label's QR code can open: the one the page was opened with (on the PC itself: its LAN address)
    and the device's .local name. Returns (bases, chosen base, local)."""
    addr = request.headers.get("host") or "pixxelspool.local:8000"
    scheme = request.headers.get("x-forwarded-proto") or request.url.scheme
    name, _, port = addr.partition(":") if addr.count(":") <= 1 else (addr, "", "")
    if name in ("localhost", "127.0.0.1"):   # opened on the PC or Mac itself: a phone can't reach that address
        addr = host.lan_ip() + (f":{port}" if port else "")
    elif ingress_prefix(request):   # opened in Home Assistant's sidebar: the host header is the internal proxy address
        own = (request.scope.get("server") or (None, None))[1]
        addr, scheme = host.lan_ip() + (f":{own}" if own and str(own) != "80" else ""), "http"
        name = addr.partition(":")[0]
    here = f"{scheme}://{addr}/"
    # the QR code may also open the device's .local name: it stays valid when the router hands out a new IP address
    mdns = host.mdns_name()
    # PixxelSpool itself answers plain http on its own port: behind Tailscale HTTPS the browser's scheme and port
    # (https, 443) belong to the proxy and would not work on the .local name
    own_port = (request.scope.get("server") or (None, None))[1] or port
    local = f"http://{mdns}" + (f":{own_port}" if own_port and str(own_port) != "80" else "") + "/" if mdns and name != mdns else ""
    bases = [{"key": "", "url": here}] + ([{"key": "local", "url": local}] if local else [])
    base = local if addr_choice == "local" and local else here
    return bases, base, local


def _shop_url(brand: str, shop_url: str, line: str, name_en: str, color_name: str) -> str:
    """Shop page of a color, as in the app: Bambu Lab store search, other brands their shop link (else a web search)."""
    from urllib.parse import quote
    if brand:
        return shop_url or "https://www.google.com/search?q=" + quote(f"{line} {color_name or ''} filament")
    return settings.store_url(f"{line} {name_en or color_name or ''}")


def _color_targets(conn, ids: list) -> dict:
    """product id -> shop page, for the QR codes of color labels."""
    if not ids:
        return {}
    q = ("SELECT p.id, p.name_en, p.color_name, l.name AS line, l.brand, l.shop_url FROM products p JOIN lines l ON l.id = p.line_id "
         f"WHERE p.id IN ({','.join('?' * len(ids))})")
    return {r["id"]: _shop_url(r["brand"] or "", r["shop_url"] or "", r["line"], r["name_en"] or "", r["color_name"] or "")
            for r in conn.execute(q, ids)}


@app.get("/labels/qr")
def label_qrs(request: Request, target: str = "color", ids: str = "", logo: int = 1, addr: str = ""):
    """QR codes for the labels page, fetched only for the labels that are made (#143: making every code with the page
    was too much work for a Pi): target "slot" opens a storage slot, "spool" a spool, "color" a color in PixxelSpool
    (#130), "shop" a color's shop page."""
    _, base, _ = _label_bases(request, addr)
    raw = [x.strip() for x in ids.split(",") if x.strip()][:500]
    if target == "slot":
        keys = [x for x in raw if re.fullmatch(r"[\w.\-]{1,40}", x)]
    else:
        keys = [int(x) for x in raw if x.isdigit()]
    with db.session() as conn:
        shop = _color_targets(conn, keys) if target == "shop" else {}
    out = {}
    for k in keys:
        url = (shop.get(k) if target == "shop" else base + "#slot=" + k if target == "slot"
               else base + f"#spool={k}" if target == "spool" else base + f"#color={k}")
        if url:
            out[k] = remote.qr_label_svg(url, logo=bool(logo) and target != "shop", accent="currentColor")
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/labels")
def labels(request: Request, cab: str = "", logo: int = 1, addr: str = "", fmt: str = "", mode: str = "", spool: int = 0):
    """Printable labels (static/labels.html): slot labels on an A4 sheet, spool labels (mode=spools) or color labels
    (mode=colors, #130: one per color, e.g. for samples) for a label printer or an A4 sheet. The QR codes come from here."""
    from fastapi.responses import HTMLResponse
    from html import escape
    bases, base, local = _label_bases(request, addr)
    cabs = {c["key"]: c for c in settings.load()["cabinets"]}
    mode = mode if mode in ("spools", "colors") else "slots"
    _t = push._tr

    def where_of(c: dict, kind: str, row: int, pos: int) -> str:
        if kind != "cabinet":
            return _t("Reserve")
        unit = _t("Rod") if c.get("unit") == "rod" else _t("Box") if c.get("unit") == "box" else _t("Level")
        n = db.slot_number(c, row, pos)
        if pos > db.BACK:      # #177: back row
            return _t("{0} {1} · slot {2} · back").format(unit, db.row_label(c, row) if c else row, n)
        return _t("{0} {1} · slot {2}").format(unit, db.row_label(c, row) if c else row, n)

    items = []
    with db.session() as conn:
        if mode == "slots":
            boxes_seen = set()
            for r in conn.execute("SELECT * FROM slots ORDER BY cabinet, kind, row, pos"):
                c = cabs.get(r["cabinet"], {})
                if c.get("unit") == "box" and r["kind"] == "cabinet":
                    # a box is the place: one label per box ("B-3", Box 3 · 4 spools); its QR code opens the first slot
                    if (r["cabinet"], r["row"]) not in boxes_seen:
                        boxes_seen.add((r["cabinet"], r["row"]))
                        items.append({"id": r["id"], "show": f"{c.get('code')}-{db.row_label(c, r['row'])}", "cab": r["cabinet"],
                                      "cabName": str(c.get("name") or r["cabinet"]), "purpose": str(c.get("label") or ""),
                                      "where": _t("Box {0} · {1} spools").format(db.row_label(c, r["row"]), db.usable_slots(c, r["row"]) if c.get("per_row") else 1), "res": False})
                    continue
                items.append({"id": r["id"], "cab": r["cabinet"], "cabName": str(c.get("name") or r["cabinet"]),
                              "purpose": str(c.get("label") or ""), "where": where_of(c, r["kind"], r["row"], r["pos"]),
                              "res": r["kind"] != "cabinet"})
        elif mode == "colors":
            lang = settings.lang()
            for r in conn.execute(
                    "SELECT p.id, p.bambu_no, p.sku, p.name_en, p.name_de, p.color_name, p.hex, p.colors, p.discontinued, "
                    "l.name AS line, l.brand, (SELECT COUNT(*) FROM spools s WHERE s.product_id = p.id AND s.status != 'empty') AS owned "
                    "FROM products p JOIN lines l ON l.id = p.line_id ORDER BY l.brand IS NOT NULL AND l.brand != '', l.brand, l.name, p.bambu_no"):
                items.append({"id": r["id"], "line": r["line"] or "", "brand": r["brand"] or "Bambu Lab",
                              "color": (r["name_de"] if lang == "de" else r["name_en"]) or r["color_name"] or "",
                              "no": r["sku"] or (str(r["bambu_no"]) if r["bambu_no"] else ""),
                              "hex": "#" + str(r["hex"] or "888888").lstrip("#")[:6], "colors": r["colors"] or "",
                              "owned": r["owned"], "disc": bool(r["discontinued"])})
        else:
            lang = settings.lang()
            rows = conn.execute(logic.SPOOL_SELECT.replace("sl.cabinet AS slot_cab", "sl.cabinet AS slot_cab, "
                                                           "sl.row AS slot_row, sl.pos AS slot_pos")
                                + " WHERE s.status != 'empty' ORDER BY sl.cabinet IS NULL, sl.cabinet, sl.kind, sl.row, sl.pos, s.id")
            for r in rows:
                r = dict(r)
                c = cabs.get(r["slot_cab"] or "", {})
                cname = (r["name_de"] if lang == "de" else r["name_en"]) or r["color_name"] or ""
                net = r["net_g"] or 1000
                pct = r["remain_pct"]
                left = round(net * pct / 100) if pct is not None else (None if r["status"] == "in_use" else net)
                items.append({
                    "id": r["id"], "cab": r["slot_cab"] or "", "cabName": str(c.get("name") or r["slot_cab"] or ""),
                    "slot": r["slot_id"] or "", "where": where_of(c, r["slot_kind"], r["slot_row"], r["slot_pos"]) if r["slot_id"] else "",
                    "res": bool(r["slot_id"]) and r["slot_kind"] != "cabinet", "ams": r["ams_slot"] or "",
                    "line": r["line"] or "", "color": cname, "brand": r["brand"] or "Bambu Lab",
                    "no": r["sku"] or (str(r["bambu_no"]) if r["bambu_no"] else ""),
                    "hex": "#" + str(r["hex"] or "888888").lstrip("#")[:6], "colors": r["colors"] or "",
                    "left": left, "net": net, "received": (r["received_at"] or "")[:10],
                    "price": r["price"] if r["price"] is not None else r["line_price"],
                    "dry": settings.unit_text(f"{r['dry_temp']} °C · {r['dry_hours']:g} h") if r["dry_temp"] and r["dry_hours"] else "",
                    "refill": bool(r["is_refill"]), "pid": r["product_id"]})
    data = {"mode": mode, "spool": spool, "base": base, "bases": bases, "addr": "local" if base == local and local else "",
            "qr_blocked": host.HAAPP and not _DIRECT,    # #196: the QR codes lead to the port that is switched off
            "logo": bool(logo), "cab": cab if cab in cabs else "", "items": items, "currency": settings.load().get("currency") or "€",
            # how the page shows dates, numbers, weights and temperatures, and the paper of the sheets
            "fmt": {k: settings.load().get(k) for k in ("date_fmt", "weight_unit", "temp_unit", "paper")} | {"dec": settings.decimal_sep()},
            "cabs": [{"key": k, "name": str(c.get("name") or k)} for k, c in cabs.items()],
            "T": {k: _t(k) for k in LABEL_TEXTS}}
    if fmt == "json":   # the page switches the QR address, logo or mode without reloading itself
        return JSONResponse(data, headers={"Cache-Control": "no-store"})
    page = (Path(__file__).parent / "static" / "labels.html").read_text(encoding="utf-8")
    page = (page.replace("__LANG__", settings.lang()).replace("__TITLE__", escape("PixxelSpool " + _t("Labels")))
            .replace("__DATA__", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")))
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})


@app.get("/api/events")
async def events(request: Request):
    q: asyncio.Queue = asyncio.Queue()
    _subscribers.add(q)

    async def stream():
        try:
            yield f"data: {json.dumps({'type': 'reader', **_reader_state})}\n\n"
            while not await request.is_disconnected():
                try:
                    data = await asyncio.wait_for(q.get(), timeout=15)
                    yield f"data: {data}\n\n"
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            _subscribers.discard(q)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache"})


@app.get("/api/overview")
def overview():
    with db.session() as conn:
        data = logic.overview(conn)
        data["prints_today"] = conn.execute("SELECT COUNT(*) FROM prints WHERE substr(ts, 1, 10) = date('now', 'localtime')").fetchone()[0]
        # #173: filament used today (finished prints) and spools in storage untouched for half a year, for the "Today" bar
        g, c = conn.execute("SELECT SUM(grams), SUM(cost) FROM prints WHERE substr(ts, 1, 10) = date('now', 'localtime')").fetchone()
        data["used_today"] = {"grams": round(g or 0, 1), "cost": round(c, 2) if c is not None else None}
        data["idle_spools"] = conn.execute(
            "SELECT COUNT(*) FROM spools s WHERE s.status = 'stored' AND COALESCE((SELECT MAX(u.ts) FROM usage u WHERE u.spool_id = s.id), "
            "s.opened_at, s.created_at) < datetime('now', 'localtime', '-180 days')").fetchone()[0]
    data["reader"] = _reader_state
    data["wreaders"] = wireless_reader.summary()
    data["ha"] = {k: v for k, v in (_ha.state if _ha else {}).items() if k not in ("sensors",)}
    data["printers"] = [{"id": pid, "name": bambu.name_of(pid), "status": t.state.get("status"), "detail": t.state.get("detail")}
                        for pid, t in _printers.items()]
    # summary for the status menu: connected if any printer is
    conn_ = [p for p in data["printers"] if p["status"] == "connected"]
    data["bambu"] = {"status": "connected", "detail": ", ".join(p["detail"] for p in conn_)} if conn_ else \
        {k: v for k, v in (data["printers"][0] if data["printers"] else {"status": "off"}).items() if k in ("status", "detail")}
    data["ams"] = _ams_view()
    data["jobs"] = [j for j in (_job_view(pid) for pid in _printers) if j]
    data["job"] = next((j for j in data["jobs"] if j["active"]), data["jobs"][0] if data["jobs"] else None)
    data["settings"] = cfg = settings.load()
    cfg["slot_letters"] = settings.slot_letters(cfg)      # the ones in use (also before they are fixed)
    data["notices"] = notices.unread()
    data["host"] = host.info()
    return data


@app.get("/api/phone")
def phone_link(request: Request, home: bool = False, addr: str = ""):
    """The address a phone opens PixxelSpool at, with a QR code: the remote access address (HTTPS) when it runs,
    otherwise (or with home) the local one, which only works in the home network. addr: a Tailscale address typed in
    by hand (Docker, where Tailscale runs on the server and PixxelSpool cannot ask it)."""
    if addr:
        m = re.fullmatch(r"(?:https?://)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)/?", addr.strip().lower())
        if not m:
            raise logic.InventoryError("Please enter the address that ends in .ts.net")
        return {"url": f"https://{m[1]}/", "local": False, "qr": remote.qr_svg(f"https://{m[1]}/", omitsize=True)}
    st = {} if home or not remote._ts() else remote.status()
    if st.get("url"):
        url, local = st["url"].rstrip("/") + "/", False
    else:
        _, url, _ = _label_bases(request, "")
        local = True
    return {"url": url, "local": local, "qr": remote.qr_svg(url, omitsize=True)}


@app.get("/api/remote")
def remote_status():
    return remote.status()


@app.post("/api/remote")
def remote_action(request: Request, payload: dict = Body(...)):
    """Remote access: {"action": "login" | "https_on" | "https_off" | "on" | "off" | "logout"}."""
    act = payload.get("action")
    if act in ("login", "on", "https_on") and not auth.enabled():
        raise logic.InventoryError("Remote access needs an app password: set one in Options › System first.")
    try:
        if act == "login":
            return remote.login()
        if act == "https_on":
            return remote.enable_https((request.scope.get("server") or (None, 8000))[1] or 8000)
        if act == "https_off":
            return remote.disable_https()
        if act in ("on", "off"):
            return remote.set_on(act == "on")
        if act == "logout":
            return remote.logout()
    except (ValueError, OSError, subprocess.SubprocessError) as e:
        raise logic.InventoryError(str(e))
    raise logic.InventoryError("Unknown action")


@app.get("/api/whatsnew")
def whatsnew(since: str = ""):
    """Release notes between the version a device saw last and the running one."""
    from . import __version__
    return {"version": __version__, "notes": updater.local_notes(since)}


@app.get("/api/upgrade")
def upgrade_info():
    """For the welcome after the step to 1.2: what was taken over and when the copy of the old state was made."""
    from . import __version__
    st = settings.load()
    with db.session() as conn:
        one = lambda q: conn.execute(q).fetchone()[0]
        spools, prints = one("SELECT COUNT(*) FROM spools WHERE status != 'empty'"), one("SELECT COUNT(*) FROM prints")
    copy = next((b for b in db.list_backups() if b["kind"] == "before-update" and b["detail"] == __version__), None)
    return {"version": __version__, "spools": spools, "prints": prints, "storages": len(st["cabinets"]), "reserves": len(st.get("reserves") or []),
            "orders": len(st.get("orders") or []), "backup": copy["time"] if copy else "",
            "credits": any(int(o.get("credits_earned") or 0) for o in st.get("orders") or []) or bool(st.get("credits"))}


@app.get("/api/system")
def system_info():
    """Raspberry Pi: system version, automatic security updates and live values (Options › Raspberry Pi)."""
    if host.KIND != "pi":
        return {"pi": False}
    return {"pi": True, "started": _started, **host.os_info(), "stats": host.system_stats()}


@app.get("/api/update")
def update_status():
    return updater.status()


@app.post("/api/update")
def update_action(payload: dict = Body(...)):
    """Updates: {"action": "check"} | {"action": "install"} | {"action": "rollback", "version": "v1.10.1"}."""
    act = payload.get("action")
    restart = host.restart if host.can_restart() else None
    try:
        if act == "check":
            updater.check(force=True)
            return updater.status()
        if act == "install":
            return updater.start("latest", restart)
        if act == "rollback":
            return updater.start(str(payload.get("version") or ""), restart)
    except (ValueError, OSError) as e:
        raise logic.InventoryError(str(e))
    raise logic.InventoryError("Unknown action")


# ------------------------------------------------------------------ brands, prices, weighing, statistics

@app.get("/api/brands")
def brands_list():
    with db.session() as conn:
        return {"lines": brands.custom_lines(conn), "materials": brands.MATERIALS}


@app.post("/api/brands/line")
def brands_line(payload: dict = Body(...)):
    with db.session() as conn:
        ln = brands.save_line(conn, payload)
    broadcast({"type": "changed"})
    return ln


@app.delete("/api/brands/line/{line_id}")
def brands_line_delete(line_id: int):
    with db.session() as conn:
        brands.delete_line(conn, line_id)
    broadcast({"type": "changed"})
    return {"ok": True}


@app.post("/api/brands/color")
def brands_color(payload: dict = Body(...)):
    with db.session() as conn:
        p = brands.save_color(conn, payload)
    broadcast({"type": "changed"})
    return p


@app.delete("/api/brands/color/{product_id}")
def brands_color_delete(product_id: int):
    with db.session() as conn:
        brands.delete_color(conn, product_id)
    broadcast({"type": "changed"})
    return {"ok": True}


# ------------------------------------------------------------------ import from Spoolman (read only there)

@app.post("/api/spoolman/fetch")
def spoolman_fetch(payload: dict = Body(...)):
    from . import spoolman
    data, base, version = spoolman.fetch(str(payload.get("url") or ""))
    token = spoolman.load(data, base + (f" · Spoolman {version}" if version else ""))
    with db.session() as conn:
        return spoolman.preview(conn, token)


@app.post("/api/spoolman/file")
async def spoolman_file(request: Request):
    from . import spoolman
    data = spoolman.parse_file(await request.body())
    token = spoolman.load(data, "file")
    with db.session() as conn:
        return spoolman.preview(conn, token)


@app.post("/api/spoolman/commit")
def spoolman_commit(payload: dict = Body(...)):
    from . import spoolman
    choices = payload.get("choices") if isinstance(payload.get("choices"), dict) else {}
    labels = payload.get("labels") if isinstance(payload.get("labels"), dict) else {}
    if not any(str(v) != "skip" for v in choices.values()):
        raise logic.InventoryError("Nothing selected")
    db.backup("before-import", series=False)
    with db.session() as conn:
        res = spoolman.commit(conn, str(payload.get("token") or ""), choices,
                              "reserve" if payload.get("where") == "reserve" else "auto",
                              {k: str(v)[:30] for k, v in labels.items() if k in ("location", "lot")})
    broadcast({"type": "changed"})
    return res


@app.get("/api/propose/{product_id}")
def propose_get(product_id: int):
    """BES-2: where a new spool of this color would go now (the proposal of a scan, asked again)."""
    with db.session() as conn:
        r = conn.execute("SELECT l.name FROM products p JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (product_id,)).fetchone()
        if not r:
            raise logic.InventoryError("Color not found")
        return logic.proposal(conn, product_id, r["name"] or "")


@app.get("/api/prices")
def prices_get():
    with db.session() as conn:
        return brands.price_list(conn)


@app.put("/api/prices")
def prices_put(payload: dict = Body(...)):
    with db.session() as conn:
        brands.set_prices(conn, payload.get("items") or [])
        return brands.price_list(conn)


@app.get("/api/prices/last/{product_id}")
def price_last(product_id: int, standard: bool = False):
    """Last price paid for the line, or with standard=1 the line's standard price."""
    with db.session() as conn:
        return {"price": (brands.line_price if standard else brands.last_price)(conn, product_id)}


@app.get("/api/deliveries")
def deliveries_get():
    with db.session() as conn:
        return brands.deliveries(conn)


@app.put("/api/deliveries")
def deliveries_put(payload: dict = Body(...)):
    with db.session() as conn:
        if "set_refill" in payload:
            n = brands.set_delivery_refill(conn, payload.get("day"), payload.get("line_id"), bool(payload.get("refill")),
                                           bool(payload.get("set_refill")))
        else:
            rf = payload.get("refill")
            n = brands.set_delivery_price(conn, payload.get("day"), payload.get("line_id"), payload.get("price"),
                                          None if rf is None else bool(rf))
        out = brands.deliveries(conn)
    broadcast({"type": "changed"})
    return {"updated": n, "items": out}


@app.post("/api/spools/{spool_id}/price")
def spool_price(spool_id: int, payload: dict = Body(...)):
    with db.session() as conn:
        return brands.set_spool_price(conn, spool_id, payload.get("price"))


@app.post("/api/spools/{spool_id}/weigh")
def spool_weigh(spool_id: int, payload: dict = Body(...)):
    with db.session() as conn:
        res = brands.weigh(conn, spool_id, payload.get("gross_g"), payload.get("net_g"))
    broadcast({"type": "changed"})
    return res


@app.get("/api/stats")
def stats_get(frm: str = Query("", alias="from"), to: str = "", printer: str = ""):
    with db.session() as conn:
        return stats.overview(conn, frm, to, printer[:80])


@app.post("/api/job/name")
def job_name(payload: dict = Body(...)):
    """#192: name and project for a print while it runs (or for its file next time). {"file", "name", "project"}."""
    try:
        r = jobnames.put(str(payload.get("file") or ""), str(payload.get("name") or ""), str(payload.get("project") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return r


@app.get("/api/prints")
def prints_get(month: str = "", printer: str = ""):
    """Recorded prints of one month (YYYY-MM), e.g. to remove a wrong value from the statistics."""
    with db.session() as conn:
        return stats.prints_of(conn, month, printer[:80])


@app.patch("/api/prints/{print_id}")
def print_rename(print_id: int, payload: dict = Body(...)):
    """Rename one recorded print, or put it into a project (payload "project", empty = none)."""
    with db.session() as conn:
        if "name" in payload and not stats.rename_print(conn, print_id, payload.get("name")):
            raise logic.InventoryError("Print not found")
        if "project" in payload and not stats.set_project(conn, print_id, payload.get("project")):
            raise logic.InventoryError("Print not found")
    return {"ok": True}


@app.put("/api/prints/{print_id}/usage")
def print_usage(print_id: int, payload: dict = Body(...)):
    """Amounts per spool for a print whose print file could not be read: entered by hand or taken from a .gcode.3mf."""
    with db.session() as conn:
        try:
            ok = stats.set_usage(conn, print_id, payload.get("rows") or [])
        except (ValueError, KeyError, TypeError):
            raise logic.InventoryError("Invalid amounts")
        if not ok:
            raise logic.InventoryError("Print not found")
    return {"ok": True}


@app.delete("/api/prints/{print_id}")
def print_delete(print_id: int):
    """Remove one recorded print: its filament and cost no longer count in the statistics.
    The spools themselves are not changed."""
    with db.session() as conn:
        if not stats.delete_print(conn, print_id):
            raise logic.InventoryError("Print not found")
    return {"ok": True}


@app.get("/api/prints/{print_id}/thumb")
def print_thumb(print_id: int, big: int = 0):
    """The plate picture of a recorded print, from its print file (small unless big=1)."""
    with db.session() as conn:
        row = conn.execute("SELECT id, task, name, file FROM prints WHERE id = ?", (print_id,)).fetchone()
    p = stats.thumb_file(dict(row), small=not big) if row else None
    if not p:
        return JSONResponse({"detail": "No picture"}, status_code=404)
    return FileResponse(p, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


# ---------------------------------------------------------------- print archive (archive.py)

@app.get("/api/archive")
def archive_list(fit: int = 0):
    """fit (GB, ARC-1): also the files that would go with this much room ("gone"), as the confirmation lists them"""
    out = {"files": archive.listing(), **archive.usage(), "on": archive.on()}
    if fit > 0:
        out["gone"] = [{"sha": f.stem, "name": m.get("name"), "size": n} for f, m, n in archive.prune_plan(fit * 1024 ** 3)]
    return out


@app.delete("/api/archive")
def archive_clear():
    return {"removed": archive.clear()}


@app.get("/api/cache")
def cache_usage():
    """Options › System: what PixxelSpool keeps besides the data, each to delete: 3D previews and print files."""
    return {"previews": archive.previews(), "archive": archive.usage()}


@app.delete("/api/cache/previews")
def cache_clear_previews():
    return {"removed": archive.clear_previews()}


def _archived(sha: str) -> dict:
    m = archive.meta(sha)
    if not m:
        raise logic.InventoryError("The print file is no longer in the archive")
    return m


@app.get("/api/archive/{sha}/file")
def archive_file(sha: str):
    m = _archived(sha)
    return FileResponse(archive.path(sha), media_type="application/octet-stream", filename=m["name"])


@app.get("/api/archive/{sha}/thumb")
def archive_thumb(sha: str, plate: int = 0, big: int = 0):
    import zipfile
    from fastapi.responses import Response
    m, f = archive.meta(sha), archive.path(sha)
    if not m or not f:
        return JSONResponse({"detail": "No picture"}, status_code=404)
    try:
        with zipfile.ZipFile(f) as z:
            png = bambu.plate_pngs(z, plate or (m["plates"][0]["plate"] if m.get("plates") else 1))
    except (OSError, zipfile.BadZipFile, EOFError, ValueError):       # ARC-9: a damaged file has no picture, no 500
        png = (None, None)
    data = png[0] if big or not png[1] else png[1]
    if not data:
        return JSONResponse({"detail": "No picture"}, status_code=404)
    return Response(data, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/archive/{sha}/toolpath")
def archive_toolpath(sha: str, plate: int = 0, gz: int = 0, detail: str = "std"):
    """The 3D preview of a plate (toolpath.py); gz=1: gzip-compressed as kept, the browser unpacks it; detail: std,
    ext or max – how much of the infill and inner walls of a big print it keeps (each kept apart)."""
    import gzip
    import zipfile
    import zlib
    from fastapi.responses import Response
    from . import toolpath
    m = _archived(sha)
    try:
        data = toolpath.cached(archive.path(sha), plate or (m["plates"][0]["plate"] if m.get("plates") else 1), detail)
    except (KeyError, OSError):
        raise logic.InventoryError("The print file has no paths for this plate")
    except (zipfile.BadZipFile, zlib.error, EOFError, ValueError):      # ARC-9: damaged inside (the directory alone was fine); ValueError: threemf.TooLarge
        raise logic.InventoryError("The print file is damaged")
    return Response(data if gz else gzip.decompress(data), media_type="application/octet-stream",
                    headers={"Cache-Control": "no-cache"})


@app.delete("/api/archive/{sha}")
def archive_remove(sha: str):
    _archived(sha)
    return {"ok": archive.remove(sha)}


def _noz_fits(m: dict, t) -> bool:
    """The nozzle(s) the file was sliced for are on the printer (mounted, or in the H2C's hotend rack)."""
    return printqueue._noz_fits(m.get("nozzles"), bambu.nozzle_sizes(t.snapshot()))


def _model_fits(model: str, cfg: dict) -> bool:
    """A print file is only printed on the printer model it was sliced for."""
    norm = lambda s: str(s or "").lower().replace("bambu lab", "").strip()
    mine = norm(bambu.model_name(cfg.get("serial") or ""))
    return not norm(model) or not mine or norm(model) == mine     # ARC-10: a model PixxelSpool does not know yet: allowed


@app.get("/api/archive/{sha}/plan")
def archive_plan(sha: str):
    """For "Print again": the file's plates, and per printer whether it can print it now (why not) with its loaded
    slots and a slot for each filament of each plate."""
    m = _archived(sha)
    out = []
    for pid in list(_printers):
        cfg, t = bambu.get(pid) or {}, _printers.get(pid)
        why = ""
        if not _model_fits(m.get("model"), cfg):
            why = "Sliced for another printer model"
        elif t and not _noz_fits(m, t):
            why = str(logic.InventoryError("Sliced for another nozzle size"))
        elif _adv_why():
            why = _adv_why()
        elif not t or t.state.get("status") != "connected":
            why = "Printer is not connected"
        elif bambu.signed(t.snapshot().get("print") or {}) or t.state.get("locked"):
            why = "The printer allows this only in LAN-only mode with developer mode"
        elif bambu.job(t.snapshot())["state"] in ("prepare", "running", "pause", "slicing"):
            why = "Not while the printer is printing"
        elif _starting(pid):
            why = str(logic.InventoryError("A print file is on its way to this printer already"))
        elif not bambu.startable(t):
            why = str(logic.InventoryError("The printer has not reported its state yet"))
        slots = []
        if t and not why:
            for x in bambu.ha_trays(t.snapshot(), bambu.model_name(cfg.get("serial") or "")):
                if x.get("type") and x["type"] != "Empty":
                    slots.append({"gid": int(x["entity"].split(":", 1)[1]), "name": x["name"], "type": x["type"],
                                  "color": x["color"], "label": x.get("label") or "", "fid": x.get("filament_id") or ""})
        out.append({"id": pid, "name": bambu.name_of(pid), "model": bambu.model_name(cfg.get("serial") or ""), "why": why,
                    "slots": slots, "pick": {p["plate"]: archive.suggest(p["filaments"], slots) for p in m.get("plates") or []} if slots else {}})
    # RM: per plate the spools of the last print of this file (with their product), so the dialog maps each filament
    # to the spool used last time (in the AMS) or says where it lies in the storage
    last: dict = {}
    with db.session() as conn:
        for r in conn.execute("SELECT plate, detail FROM prints WHERE archive = ? ORDER BY ts DESC, id DESC", (sha,)):
            try:
                rows = [d for d in json.loads(r["detail"] or "[]") if isinstance(d, dict) and d.get("spool_id")]
            except (TypeError, ValueError):
                continue
            k = r["plate"] or (m["plates"][0]["plate"] if m.get("plates") else 1)
            if rows and k not in last:
                last[k] = []
                for d in rows:
                    sp = conn.execute(logic.SPOOL_SELECT + " WHERE s.id = ?", (d["spool_id"],)).fetchone()
                    if sp:
                        last[k].append({"spool_id": sp["id"], "grams": d.get("grams") or 0, "product_id": sp["product_id"], "line": sp["line"],
                                        "hex": sp["hex"], "bambu_no": sp["bambu_no"], "color_name": sp["color_name"],
                                        "name_en": sp["name_en"], "name_de": sp["name_de"], "status": sp["status"]})
        # RM-6: a filament with its Bambu filament id (kept since 1.2): the product of that line with the closest color,
        # so a file never printed still finds the same product (Bambu color number) in the AMS or the storage
        plates = []
        for p in m.get("plates") or []:
            fils = []
            for fe in p.get("filaments") or []:
                fe = dict(fe)
                if fe.get("fid"):
                    best = min(((archive._cdist(fe["color"], r["hex"]), r) for r in conn.execute(
                        "SELECT id, bambu_no, hex FROM products WHERE material_id = ? AND hex IS NOT NULL", (fe["fid"],))), default=None, key=lambda t: t[0])
                    if best and best[0] <= 24:
                        fe.update(product_id=best[1]["id"], bambu_no=best[1]["bambu_no"])
                fils.append(fe)
            plates.append({**p, "filaments": fils})
    return {**m, "plates": plates, "printers": out, "last": last}


@app.post("/api/archive/{sha}/print")
def archive_print(sha: str, payload: dict = Body(...)):
    """Print an archived file again: {printer, plate, slots: {filament id: slot gid}, bed_leveling, timelapse}.
    The file goes onto the printer's SD card first (unless it is there already)."""
    m = _archived(sha)
    plate, slots = payload.get("plate"), payload.get("slots") or {}
    # ARC-13: wrong types are a plain "Invalid request", not a traceback; a plate number with a fraction is not taken
    if not isinstance(payload.get("printer"), str) or not isinstance(slots, dict) \
            or isinstance(plate, bool) or not isinstance(plate, (int, float, str)) or not re.fullmatch(r"\d+", str(plate).removesuffix(".0")):
        raise logic.InventoryError("Invalid request")
    if payload["printer"] not in _printers:
        raise logic.InventoryError("Printer is not connected")
    t = _ctl_printer(payload)
    cfg = bambu.get(t.pid) or {}
    if not _model_fits(m.get("model"), cfg):
        raise logic.InventoryError("Sliced for another printer model")
    if not _noz_fits(m, t):
        raise logic.InventoryError("Sliced for another nozzle size")
    pl = next((p for p in m.get("plates") or [] if p["plate"] == int(str(plate).removesuffix(".0"))), None)
    if not pl:
        raise logic.InventoryError("This plate is not in the print file")
    trays = {int(x["entity"].split(":", 1)[1]): x for x in bambu.ha_trays(t.snapshot(), bambu.model_name(cfg.get("serial") or ""))
             if x.get("type") and x["type"] != "Empty"}
    try:
        picked = {int(k): int(v) for k, v in slots.items() if v not in (None, "")}
    except (TypeError, ValueError):
        picked = {}
    if any(picked.get(fe["id"]) not in trays for fe in pl["filaments"]):
        raise logic.InventoryError("Choose a loaded slot for every filament")
    # ARC-2: a slot with another material only after the user said yes to it in the dialog (force)
    if not payload.get("force") and any(not archive._same_type(fe["type"], trays[picked[fe["id"]]]["type"]) for fe in pl["filaments"]):
        raise logic.InventoryError("A slot holds another material than the print file asks for")
    m1, m2 = archive.mapping(m.get("filaments") or 0, {fe["id"]: picked[fe["id"]] for fe in pl["filaments"]})
    if not archive.intact(sha):     # ARC-9: a damaged file is not sent to the printer
        raise logic.InventoryError("The print file is damaged")
    with _reprint_lock:         # ARC-3: the same printer is not sent a second file while the first one is still on its way
        if t.pid in _reprinting or _starting(t.pid):    # _starting: checked again here, a second request may have waited
            raise logic.InventoryError("A print file is on its way to this printer already")
        _reprinting.add(t.pid)
    try:
        try:
            remote = bambu.upload_print_file(cfg, archive.path(sha), m["name"], sha[:6])
        except Exception as e:
            logging.getLogger("bambu").warning("Print file %s not sent to the printer: %s", m["name"], e)
            raise logic.InventoryError("The print file could not be sent to the printer")
        base = remote.rsplit("/", 1)[-1]
        name = base[:-len(".gcode.3mf")] if base.lower().endswith(".gcode.3mf") else base.rsplit(".", 1)[0]
        jb = bambu.job(t.snapshot())       # the state and task before the start: any change of them is the printer's answer
        r = t.start_print(remote, name, pl["plate"], m1, m2, payload.get("bed_leveling") is not False, bool(payload.get("timelapse")))
        if r["ok"]:
            # Q4: busy until the printer reports the print (see _starting)
            _start_pending[t.pid] = {"at": time.time(), "state": jb["state"], "task": jb["task"]}
    finally:
        with _reprint_lock:
            _reprinting.discard(t.pid)
    if not r["ok"]:
        logging.getLogger("bambu").warning("Printer refused to print %s: %s", remote, r["reason"])
        if r.get("locked"):
            raise logic.InventoryError("The printer allows this only in LAN-only mode with developer mode")
        raise logic.InventoryError("The printer refused the command")
    archive.touch(sha)
    if payload.get("queue") not in (None, ""):         # started from the print queue: one copy of it done
        # S9: only when it is this entry's file and plate (model and nozzle were checked above)
        with db.session(write=True) as conn:
            printqueue.started(conn, payload["queue"], sha, pl["plate"])
        broadcast({"type": "queue"})
    return {"ok": True}


_reprint_lock, _reprinting = threading.Lock(), set()


# ---------------------------------------------------------------- print queue (printqueue.py)

_ARCHIVE_UPLOADS_MAX = 2       # files of up to 150 MB each in memory at once: more would fill a Pi's memory
_archive_uploads = [0]
_archive_uploads_lock = threading.Lock()


class _UploadSlot:
    """One of the few uploads into the archive at a time (taken before the file is read into memory)."""

    def __enter__(self):
        with _archive_uploads_lock:
            if _archive_uploads[0] >= _ARCHIVE_UPLOADS_MAX:
                raise logic.InventoryError("Other files are being analyzed right now. Please try again in a moment.")
            _archive_uploads[0] += 1

    def __exit__(self, *_a):
        with _archive_uploads_lock:
            _archive_uploads[0] -= 1


@app.post("/api/archive/upload")
async def archive_upload(request: Request, name: str = ""):
    """A sliced print file (.gcode.3mf) into the print archive, to print it or put it into the queue."""
    with _UploadSlot():
        blob = await request.body()
        if not blob:
            raise logic.InventoryError("No file received")
        if len(blob) > 150 * 1024 * 1024:
            raise logic.InventoryError("The file is too large (max. 150 MB)")
        return await _archive_blob(blob, name)


@app.post("/api/archive/checked/{token}")
async def archive_checked(token: str, name: str = ""):
    """The print file just checked (3MF check) into the print archive, without uploading it again."""
    f = _tmf_file(token)
    with _UploadSlot():
        return await _archive_blob(await asyncio.to_thread(f.read_bytes), name)


async def _archive_blob(blob: bytes, name: str) -> dict:
    if not archive.on():
        raise logic.InventoryError("Turn on the print archive in the options first")
    import io, zipfile
    from . import threemf
    try:
        info = await asyncio.to_thread(archive.describe, zipfile.ZipFile(io.BytesIO(blob)))
    except threemf.TooLarge:
        raise logic.InventoryError("The file is too large.")
    except (zipfile.BadZipFile, ValueError):
        raise logic.InventoryError("This is not a valid 3MF file.")
    if not info["plates"]:
        raise logic.InventoryError("This file is not sliced yet: in Bambu Studio choose File › Export › Export plate sliced file and load the .gcode.3mf.")
    sha = await asyncio.to_thread(archive.keep, blob, str(name or "print")[:200])
    if not sha:
        raise logic.InventoryError("There is no room left in the print archive for this file")
    broadcast({"type": "archive"})
    return archive.meta(sha)


def _queue_printers() -> list:
    out = []
    for pid in list(_printers):
        cfg, t = bambu.get(pid) or {}, _printers.get(pid)
        snap = t.snapshot() if t else {}
        jb = bambu.job(snap) if t else {}
        noz = bambu.nozzle_sizes(snap) if t else []      # mounted, and on the H2C also those in its hotend rack
        out.append({"id": pid, "name": bambu.name_of(pid), "model": bambu.model_name(cfg.get("serial") or ""), "nozzles": noz,
                    "online": bool(t and t.state.get("status") == "connected"), "state": jb.get("state") or "",
                    "left_min": jb.get("remaining_min") or 0, "job": jb.get("name") or "",
                    "pending": _starting(pid), "known": bool(t and bambu.startable(t))})
    return out


def _queue_view() -> dict:
    with db.session() as conn:
        rows = printqueue.rows(conn)
    prs = _queue_printers()
    metas = {}
    for e in rows:
        if e["sha"] not in metas:
            metas[e["sha"]] = archive.meta(e["sha"])
        e["meta"] = metas[e["sha"]]
    pl = printqueue.plan(rows, prs)
    # ready only when the button would start it: the slots must be picked without asking anyone (as queue_start_next
    # picks). Else it waits for a person (held: the printer it would start on, the "Start" in the queue still opens the
    # dialog), and Home Assistant does not say "the next print waits".
    for e in rows:
        info = pl["entries"][e["id"]]
        if info.get("ready"):
            why = _queue_pick(e, info["ready"])[1]
            if why in _QUEUE_HOLD:
                info.update(ready=None, held=info["ready"], why=why)
    out = []
    for e in rows:
        m = e.pop("meta") or {}
        plate = next((x for x in m.get("plates") or [] if x["plate"] == e["plate"]), {})
        out.append({**e, **pl["entries"][e["id"]], "name": m.get("name") or "", "model": m.get("model") or "", "nozzles": m.get("nozzles") or [], "gone": not m,
                    "plates": len(m.get("plates") or []), "grams": plate.get("grams"), "minutes": plate.get("minutes"),
                    "filaments": plate.get("filaments") or []})
    return {"entries": out, "printers": [{"id": p["id"], "name": p["name"], "model": p["model"], "nozzles": p.get("nozzles") or [], "online": p["online"],
                                          "state": p["state"], "job": p["job"], **pl["printers"][p["id"]]} for p in prs]}


@app.get("/api/queue")
def queue_get():
    return _queue_view()


@app.post("/api/queue")
def queue_add(payload: dict = Body(...)):
    """{sha, plate, printer (none: the next free fitting one), copies, prefer: {filament id: product id}}"""
    if not isinstance(payload.get("sha"), str):
        raise logic.InventoryError("Invalid request")
    try:
        with db.session(write=True) as conn:
            qid = printqueue.add(conn, payload["sha"], payload.get("plate"), payload.get("printer"), payload.get("copies", 1), payload.get("prefer"))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "queue"})
    return {"id": qid, **_queue_view()}


@app.patch("/api/queue/{qid}")
def queue_change(qid: int, payload: dict = Body(...)):
    try:
        with db.session(write=True) as conn:
            printqueue.change(conn, qid, payload)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "queue"})
    return _queue_view()


@app.put("/api/queue/order")
def queue_order(payload: dict = Body(...)):
    with db.session(write=True) as conn:
        printqueue.order(conn, payload.get("ids"))
    broadcast({"type": "queue"})
    return _queue_view()


@app.delete("/api/queue/{qid}")
def queue_remove(qid: int):
    with db.session(write=True) as conn:
        printqueue.remove(conn, qid)
    broadcast({"type": "queue"})
    return _queue_view()


# ---------------------------------------------------------------- virtual printer (vprinter.py, prototype)

_VP_MAX = 150 * 1024 * 1024     # as an upload into the archive
_vp_one = threading.Lock()      # one received file at a time in memory (each one comes in a thread of its own)


def _vp_file(path: str, name: str, plate) -> None:
    """A print file sent from the slicer to the virtual printer: into the archive and the queue."""
    with _vp_one:
        _vp_file_one(path, name, plate)


def _vp_file_one(path: str, name: str, plate) -> None:
    size, raw = 0, None
    try:
        size = os.path.getsize(path)
        if size <= _VP_MAX:
            raw = Path(path).read_bytes()
    except OSError:
        pass
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
    if raw is None:
        vprinter._event(f"{name}: too large ({size // 2 ** 20} MB, at most {_VP_MAX // 2 ** 20} MB) or not readable, not queued")
        return
    try:
        zipfile.ZipFile(io.BytesIO(raw)).testzip()
    except Exception:
        vprinter._event(f"{name}: the file arrived incomplete ({len(raw) // 1024} KB), not queued")
        return
    sha = archive.keep(raw, name)
    if not sha:
        vprinter._event(f"{name}: not sliced, the print archive is off or has no room, not queued")
        return
    m = archive.meta(sha) or {}
    plates = [p["plate"] for p in m.get("plates") or []]
    try:
        with db.session(write=True) as conn:
            printqueue.add(conn, sha, plate if plate in plates else (plates[0] if plates else 1), None, 1)
    except ValueError as e:
        vprinter._event(f"{name}: {e}")
        return
    vprinter._event(f"{name} is in the print queue")
    notices.add("print", f"vprinter:{sha[:12]}:{int(time.time())}", "Received from the slicer: {0} – it is in the print queue",
                [name.rsplit(".gcode.3mf", 1)[0].rsplit(".3mf", 1)[0]], "info", "queue:")
    broadcast({"type": "queue"})
    broadcast({"type": "archive"})


vprinter.on_file = _vp_file


def _vp_refresh() -> None:
    """The virtual printers follow the models of the printers and the language: start them again (in the background,
    a start waits until it listens)."""
    if vprinter.load().get("on"):
        threading.Thread(target=vprinter.start, daemon=True, name="vprinter-refresh").start()


@app.get("/api/vprinter")
def vprinter_get(request: Request):
    # the port this server answers on: for the link that opens the page outside Home Assistant (downloads)
    return {**vprinter.public(), "port": (request.scope.get("server") or (None, 8000))[1]}


@app.put("/api/vprinter")
def vprinter_put(payload: dict = Body(...)):
    vprinter.save(payload)
    vprinter.start()        # waits until it listens or gave up
    return vprinter.public()


@app.get("/api/vprinter/ca.pem")
def vprinter_ca():
    from fastapi.responses import Response
    return Response(vprinter.ca_pem(), media_type="application/x-pem-file",
                    headers={"Content-Disposition": 'attachment; filename="pixxelspool-virtual-printer-ca.pem"'})


@app.put("/api/vprinter/original")
def vprinter_original_put(payload: dict = Body(...)):
    """The slicer's own printer.cer ({"text"}), as it was before the certificate of PixxelSpool went in: kept to put it back."""
    text = str(payload.get("text") or "")
    if not _pem_certs(text):
        raise logic.InventoryError("This is not a certificate file (printer.cer)")
    try:
        vprinter.keep_original(text.encode())
    except ValueError as e:
        raise logic.InventoryError(str(e))
    return vprinter.public()


_PEM = r"-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+?-----END CERTIFICATE-----"


def _pem_certs(text: str) -> bool:
    """S7: one or more valid X.509 certificates in PEM form and nothing else (the file is offered for download and
    goes back into the slicer's folder later)."""
    from cryptography import x509
    blocks = re.findall(_PEM, text)
    if not blocks or len(blocks) > 50 or re.sub(r"\s", "", re.sub(_PEM, "", text)):
        return False
    try:
        for b in blocks:
            x509.load_pem_x509_certificate(b.encode())
    except ValueError:
        return False
    return True


@app.get("/api/vprinter/original")
def vprinter_original_get():
    from fastapi.responses import Response
    p = vprinter.ORIGINAL
    if not p.exists():
        raise HTTPException(404, "No original kept")
    return Response(p.read_bytes(), media_type="application/x-x509-ca-cert",
                    headers={"Content-Disposition": 'attachment; filename="printer.cer"'})


# why the button cannot start an entry that is next: a person has to pick the slots ("Start" in the queue)
_QUEUE_HOLD = (str(logic.InventoryError("No loaded slot with the right material for every filament: start it in PixxelSpool")),
               str(logic.InventoryError("Start it in PixxelSpool: the colours do not match the AMS")))


def _queue_pick(e: dict, pid: str) -> tuple:
    """The slots for a queue entry on this printer without asking anyone: ({filament id: gid}, "") or (None, why)."""
    try:
        p = next((x for x in archive_plan(e["sha"])["printers"] if x["id"] == pid), None)
        plate = next((x for x in (archive.meta(e["sha"]) or {}).get("plates") or [] if x["plate"] == e["plate"]), {})
    except logic.InventoryError as ex:
        return None, str(ex)
    if not p or p["why"]:
        return None, p["why"] if p else "Printer is not connected"
    if not plate or any(not any(archive._same_type(fe["type"], s["type"]) for s in p["slots"]) for fe in plate.get("filaments") or []):
        return None, _QUEUE_HOLD[0]
    # Q3: as the "Print again" dialog picks: the replacement colours chosen for the entry, else the same material in a
    # close colour, one colour per slot. Anything less sure is left to a person.
    spools = {x.get("name"): (x.get("spool") or {}).get("product_id") for x in _ams_view(pid)}
    pick = archive.auto_pick(plate.get("filaments") or [], [{**x, "product_id": spools.get(x["name"])} for x in p["slots"]], e.get("prefer"))
    return (pick, "") if pick is not None else (None, _QUEUE_HOLD[1])


def queue_start_next(pid: str) -> str:
    """Start the next print of the queue on this printer (a button at the printer, taught here or pressed via the Home
    Assistant integration: pressing it says the build plate is empty). Only what "Start" in the queue would start; the slots are picked by material and color. Returns its name."""
    v = _queue_view()
    pr = next((p for p in v["printers"] if p["id"] == pid), None)
    if not pr:
        raise logic.InventoryError("Printer is not connected")
    e = next((x for x in v["entries"] if x.get("ready") == pid), None)
    if not e:
        held = next((x for x in v["entries"] if x.get("held") == pid), None)
        if held:
            raise logic.InventoryError(held["why"])
        if pr.get("busy"):
            raise logic.InventoryError("The printer is still printing")
        if not pr.get("online"):
            raise logic.InventoryError("Printer is not connected")
        if not bambu.startable(_printers.get(pid)):
            raise logic.InventoryError("The printer has not reported its state yet")
        raise logic.InventoryError("Nothing in the queue for this printer")
    pick, why = _queue_pick(e, pid)
    if pick is None:
        raise logic.InventoryError(why)
    archive_print(e["sha"], {"printer": pid, "plate": e["plate"], "slots": {str(k): v for k, v in pick.items()},
                             "bed_leveling": True, "timelapse": False, "queue": e["id"]})
    return e["name"]


# ---------------------------------------------------------------- buttons at the printers (habuttons.py)

def _button_press(pid: str, b: dict) -> None:
    """A taught button was pressed: the build plate is empty, the next print of the queue starts."""
    who = bambu.name_of(pid)
    try:
        name = queue_start_next(pid)
    except logic.InventoryError as e:
        notices.add("print", f"button:{pid}:{int(time.time())}", "Button at {0}: {1}", [who, str(e)], "warn", "queue:")
        broadcast({"type": "queue"})
        return
    except Exception:
        logging.getLogger("habuttons").exception("start from a button")
        notices.add("print", f"button:{pid}:{int(time.time())}", "Button at {0}: {1}", [who, "The printer refused the command"], "warn", "queue:")
        return
    notices.add("print", f"button:{pid}:{int(time.time())}", "Started with the button on {1}: {0}", [name, who], "info", "queue:")
    broadcast({"type": "queue"})


habuttons.on_press = _button_press


@app.get("/api/habuttons")
def habuttons_get():
    return habuttons.public()


@app.post("/api/habuttons/learn")
def habuttons_learn(payload: dict = Body(...)):
    pid = str(payload.get("printer") or "")
    if pid not in _printers:
        raise logic.InventoryError("Printer is not connected")
    if not habuttons._endpoint():
        raise logic.InventoryError("Connect Home Assistant first")
    habuttons.learn(pid)
    return habuttons.public()


@app.post("/api/habuttons/stop")
def habuttons_stop():
    habuttons.stop_learning()
    return habuttons.public()


@app.delete("/api/habuttons/{pid}")
def habuttons_remove(pid: str):
    habuttons.remove(pid)
    return habuttons.public()


@app.post("/api/queue/next")
def queue_next_start(payload: dict = Body(...)):
    """Start the next print of the queue on a printer ({printer}): the "Start next print" button of the Home Assistant
    integration."""
    if "start_next" in (settings.load().get("ha_off") or []):     # the entity switched off in Options › Home Assistant
        raise logic.InventoryError("“Start next print” is switched off in PixxelSpool (Options › Home Assistant)")
    return {"ok": True, "name": queue_start_next(str(payload.get("printer") or ""))}


def queue_next(pid: str) -> Optional[str]:
    """The name of the print that comes next on this printer (for the notice when a print has finished)."""
    try:
        v = _queue_view()
    except Exception:
        return None
    nid = next((p["next"] for p in v["printers"] if p["id"] == pid), None)
    e = next((x for x in v["entries"] if x["id"] == nid), None)
    return e["name"] if e else None     # printers a print file is being sent to right now (archive_print)


@app.get("/api/prints/trash")
def prints_trash():
    """Removed prints of the last 30 days (Statistics › Recent prints › Deleted)."""
    with db.session() as conn:
        return stats.trash(conn)


@app.post("/api/prints/{print_id}/restore")
def print_restore(print_id: int):
    """Undo the removal of a print: back from the trash (or, removed before there was one, from the newest backup)."""
    with db.session() as conn:
        if not stats.restore_print(conn, print_id):
            row = stats.print_from_backups(print_id)
            if not row or not stats.restore_print(conn, print_id, row):
                raise logic.InventoryError("Print not found")
    return {"ok": True}


# ------------------------------------------------------------------ backup to a network share

@app.get("/api/offsite")
def offsite_get():
    return offsite.public()


@app.put("/api/offsite")
def offsite_put(payload: dict = Body(...)):
    try:
        return offsite.save(payload)
    except ValueError as e:
        raise logic.InventoryError(str(e))


@app.delete("/api/offsite")
def offsite_delete():
    offsite.delete()
    return offsite.public()


@app.post("/api/offsite/run")
def offsite_run():
    res = offsite.run(force=True)
    if res is None:
        raise logic.InventoryError("Not set up yet")
    return {**offsite.public(), "result": res}


@app.get("/api/logs")
def api_logs(level: str = "", q: str = "", limit: int = 500):
    """Recent log lines for the viewer in Options › System, newest first (secrets redacted)."""
    return {"lines": logs.lines(level, q, max(1, min(limit, 2000)))}


def _diag() -> dict:
    """Facts for a bug report: version, platform, printer models, reader. No names, addresses, codes or tokens."""
    import platform
    from . import __version__
    try:
        models = [p.get("model") or "?" for p in bambu.printers()]
    except Exception:       # noqa: BLE001 - a broken printer config must not break the bug report
        models = []
    st = settings.load()
    return {"version": __version__, "platform": host.KIND, "os": f"{platform.system()} {platform.release()} ({platform.machine()})",
            "python": platform.python_version(), "printers": models, "reader": _reader_state.get("kind") or "",
            "reader_status": _reader_state.get("status") or "", "lang": st.get("lang") or "",
            "update_channel": st.get("update_channel"), "ha": bool(st.get("ha_on")), "mock": MOCK}


@app.get("/api/export/{what}.csv")
def api_export(what: str):
    """Spools or prints as a CSV file for Excel / Numbers (semicolon, decimal comma for German, UTF-8 with BOM)."""
    import csv
    import io
    from fastapi.responses import Response
    de = settings.decimal_sep() == ","     # OPT-9: the decimal separator from the options (then ";" between cells)
    num = (lambda v: "" if v is None else (f"{v:.2f}".replace(".", ",") if de else f"{v:.2f}"))

    def txt(v) -> str:      # SIC-3/OPT-10: a text cell starting like a formula is shown as text in Excel/Numbers
        v = "" if v is None else str(v)
        return "'" + v if v[:1] in ("=", "+", "-", "@", "\t", "\r") else v
    out = io.StringIO()
    w = csv.writer(out, delimiter=";" if de else ",")
    with db.session() as conn:
        if what == "spools":
            # price = the price paid (entered); list_price = the line's list price (OPT-9), note at the end (OPT-3)
            w.writerow(["id", "brand", "line", "color", "bambu_no", "status", "slot", "ams", "remaining_pct", "price", "received", "opened",
                        "refill", "list_price", "note"])
            for r in conn.execute(logic.SPOOL_SELECT + " ORDER BY l.name, p.bambu_no, s.id"):
                name = (r["name_de"] if settings.lang() == "de" else r["name_en"]) or r["color_name"]
                w.writerow([r["id"], txt(r["brand"] or "Bambu Lab"), txt(r["line"]), txt(name), txt(r["bambu_no"]), r["status"],
                            txt(r["slot_id"]), txt(r["ams_slot"]), "" if r["remain_pct"] is None else r["remain_pct"],
                            num(r["price"]), r["received_at"] or "", r["opened_at"] or "",
                            1 if r["is_refill"] else 0, num(r["line_price"]), txt(r["note"])])
        elif what == "prints":
            w.writerow(["id", "date", "name", "state", "printer", "project", "grams", "cost"])
            for r in conn.execute("SELECT * FROM prints ORDER BY ts"):
                w.writerow([r["id"], r["ts"], txt(r["name"]), txt(r["state"]), txt(r["printer"]), txt(r["project"]),
                            num(r["grams"]), num(r["cost"])])
        else:
            return JSONResponse({"error": "Not found"}, status_code=404)
    name = f"pixxelspool-{what}-{time.strftime('%Y%m%d')}.csv"
    return Response("\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/api/diag")
def api_diag():
    return _diag()


@app.get("/api/logs/download")
def api_logs_download():
    """The log file as plain text for support requests (secrets redacted), with the facts of _diag() on top."""
    from fastapi.responses import PlainTextResponse
    from . import __version__
    d = _diag()
    head = (f"# PixxelSpool {__version__} · {time.strftime('%Y-%m-%d %H:%M:%S')}\n"
            + "".join(f"# {k}: {', '.join(v) if isinstance(v, list) else v}\n" for k, v in d.items() if k != "version") + "\n")
    name = f"pixxelspool-log-{time.strftime('%Y%m%d-%H%M')}.txt"
    return PlainTextResponse(head + logs.export_text(), headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/sw.js")
def service_worker(request: Request):
    """Service worker for push notifications; served from the root so its scope covers the whole app. #195: in Home
    Assistant's sidebar the app lives inside HA's page, so a tap on a notification opens that page."""
    from fastapi.responses import Response
    js = (STATIC / "sw.js").read_text(encoding="utf-8")
    if from_ha_sidebar(request) and host.ha_panel():
        js = js.replace('const PANEL = "";', f"const PANEL = {json.dumps(host.ha_panel())};", 1)
    return Response(js, media_type="application/javascript", headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})


def _push_state() -> dict:
    return {"key": push.public_key(), "devices": push.devices(), "kinds": push.kinds(), "ha_phones": len(push.ha_load().get("phones") or [])}


@app.get("/api/push")
def push_get():
    return _push_state()


@app.post("/api/push/subscribe")
def push_subscribe(payload: dict = Body(...)):
    try:
        res = push.subscribe(payload.get("subscription") or {}, payload.get("name") or "")
    except ValueError as e:
        raise logic.InventoryError(str(e))
    return {**_push_state(), "id": res["id"]}


@app.post("/api/push/unsubscribe")
def push_unsubscribe(payload: dict = Body(...)):
    push.unsubscribe(str(payload.get("id") or ""), str(payload.get("endpoint") or ""))
    return _push_state()


@app.post("/api/push/test")
def push_test(payload: dict = Body(default={})):
    res = push.send("✅ " + push._tr("Push works"), push._tr("This is how PixxelSpool messages look."), "/", "test", "normal",
                    str(payload.get("id") or ""))
    if not res["sent"]:
        raise logic.InventoryError("The message could not be delivered")
    return {**_push_state(), "result": res}


@app.get("/api/push/ha")
def push_ha_get():
    """Phones with the Home Assistant app; asks Home Assistant, so it can take a moment."""
    from . import hapush
    return hapush.state()


@app.put("/api/push/ha")
def push_ha_put(payload: dict = Body(...)):
    from . import hapush
    try:
        hapush.choose(str(payload.get("id") or ""), bool(payload.get("on")), str(payload.get("origin") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    return hapush.state()


@app.post("/api/push/ha/test")
def push_ha_test(payload: dict = Body(...)):
    from . import hapush
    res = hapush.send("✅ " + push._tr("Push works"), push._tr("This is how PixxelSpool messages look."), "/", "test", "normal",
                      str(payload.get("id") or "-"))
    if not res["sent"]:
        raise logic.InventoryError("The message could not be delivered")
    return hapush.state()


@app.put("/api/push/kinds")
def push_kinds(payload: dict = Body(...)):
    push.set_kinds(payload.get("kinds") or [])
    return _push_state()


@app.get("/api/notices")
def get_notices(limit: int = 60):
    return notices.listing(max(1, min(limit, 200)))


@app.post("/api/notices/read")
def read_notices(payload: dict = Body(default={})):
    notices.mark_read(payload.get("ids"))
    return notices.unread()


@app.delete("/api/notices")
def clear_notices():
    notices.clear()
    return notices.unread()


@app.delete("/api/notices/{notice_id}")
def delete_notice(notice_id: int):
    notices.hide(notice_id)
    return notices.unread()


ACTIVE_JOB = {"prepare", "running", "pause", "slicing", "init"}


def _direct(pid: str) -> bool:
    """Is this printer connected directly and are AMS data available? A printer without an AMS counts once its
    full report has arrived (only the external holder), so its prints are checked and recorded as well."""
    t = _printers.get(pid)
    trays = (t.state.get("trays") or []) if t else []
    return bool(t and t.state.get("status") == "connected" and trays
                and (t.state.get("ams_known") or any(x["name"].startswith("AMS") for x in trays)))


def _bambu_changed(pid: str, res: dict) -> None:
    # DRU-2: the next print runs: the last finished one is forgotten now, not only when someone looks at the card
    # (the same file again from the printer has the same task "local::<file>" and would count as long finished)
    t = _printers.get(pid)
    if pid in _job_done and t is not None and ((getattr(t, "state", None) or {}).get("job") or {}).get("state") in ("prepare", "slicing", "running", "pause"):
        with _job_done_lock:
            _job_done.pop(pid, None)
            _job_done_save()
    if res.get("trays") and _direct(pid):
        from .homeassistant import apply as apply_trays
        try:
            with db.session() as conn:
                r = apply_trays(conn, _printers[pid].state["trays"], pid, _pname(pid))
            if r["removed"]:
                t = threading.Timer(REMOVED_PUSH_DELAY, _push_removed, args=(r["removed"],))
                t.daemon = True
                t.start()
            _push_new_spools(pid)
            _auto_assign(pid)
        except Exception as e:
            logging.getLogger("bambu").warning("Stock sync (%s): %s", pid, e)
    broadcast({"type": "changed"})


REMOVED_PUSH_DELAY = 30   # seconds: a spool only moved to another AMS slot is back (and its tag read) before that


_new_seen: set = set()   # Bambu tags already announced as "new spool in the AMS" since the start

# a spool with a sticker tag, scanned on the reader shortly before an AMS slot without a Bambu tag fills up: it is the
# one put in there. PixxelSpool assigns it by itself (and, with advanced control, tells the printer); the note has an undo.
SCAN_FOR_AMS = 300   # seconds
_recent_plain: dict = {"spool_id": None, "at": 0.0}
_untagged_seen: dict = {}   # printer -> AMS slots holding a spool without a Bambu tag, seen last time


def _auto_assign(pid: str) -> None:
    view = [t for t in _ams_view(pid) if str(t.get("name", "")).startswith("AMS ")]
    th = _printers.get(pid)
    if isinstance(th, anycubic.AnycubicThread):
        # an ACE sends no tag id: spools are told apart by article number and colour (anycubic.auto_assign)
        with db.session() as conn:
            done = anycubic.auto_assign(conn, view, th.slots)
        if done:
            broadcast({"type": "changed"})
        return
    occ = {t["entity"] for t in view if logic._no_tag_tray(t) and not t.get("reading")}    # DRU-3: tag still being read
    before, _untagged_seen[pid] = _untagged_seen.get(pid), occ
    # only a slot that just filled up (not one whose spool was unassigned by hand)
    new = [t for t in view if before is not None and t["entity"] in occ - before and t.get("assignable")]
    sid = _recent_plain["spool_id"]
    if len(new) != 1 or not sid or time.time() - _recent_plain["at"] > SCAN_FOR_AMS:
        return
    _recent_plain.update(spool_id=None)
    try:
        with db.session() as conn:
            sp = logic.assign_ams(conn, new[0], sid)
            conn.execute("UPDATE spools SET ams_auto = 1 WHERE id = ?", (sid,))      # shown as "assigned by PixxelSpool"
    except logic.InventoryError:
        return
    broadcast({"type": "changed"})
    pname = _pname(pid)     # DRU-5: with several printers the toast and the bell say which one
    broadcast({"type": "autoassign", "spool": sp, "slot": new[0]["name"], "printer_name": pname})
    # also in the bell (and as push): the note below goes after a few seconds; the spool's sheet can undo it
    what = f"{sp.get('line') or ''} {sp.get('color_name') or ''}".strip()
    if pname:
        notices.add("newspool", f"autoassign:{sid}:{int(time.time())}", "{0} assigned to {1} ({2}).",
                    [what, new[0]["name"], pname], link=f"spool:{sid}")
    else:
        notices.add("newspool", f"autoassign:{sid}:{int(time.time())}", "{0} assigned to {1}.", [what, new[0]["name"]],
                    link=f"spool:{sid}")
    _send_slot(new[0])


def _push_new_spools(pid: str) -> None:
    """Push "new spool in the AMS" once per unknown Bambu tag (the app shows its own dialog)."""
    for t in _ams_view(pid):
        uuid = t.get("tray_uuid")
        if not uuid or t.get("spool") or uuid in _new_seen:
            continue
        _new_seen.add(uuid)
        m = t.get("match")
        name = f"{m['line']} {m['color']}".strip() if m else t.get("label") or t.get("type") or ""
        title, args = "New spool in the AMS: {0} in {1}. Add it to storage?", [name, t["name"]]
        if notices.remember("newspool", f"newspool:{uuid}", title, args):     # DRU-9: once, also over a restart
            push.notify("newspool", title, args, key=f"newspool:{uuid}")


def _push_removed(ids: list) -> None:
    """Push "taken out of the AMS" with the storage slot the spool belongs to (push kind "removed", off by default)."""
    if "removed" not in push.kinds():
        return
    de = settings.lang() == "de"
    with db.session() as conn:
        for sid in ids:
            r = conn.execute(logic.SPOOL_SELECT + " WHERE s.id = ?", (sid,)).fetchone()
            if not r or r["ams_slot"] or not r["needs_return"]:
                continue   # back in the AMS (moved to another slot) or already put back
            color = (r["name_de"] if de else r["name_en"]) or r["color_name"] or ""
            name = " ".join(x for x in (r["line"], color) if x)
            if r["slot_id"]:
                push.notify("removed", "Taken out of the AMS: {0} goes back to slot {1}", [name, r["slot_id"]],
                            link="slot:" + r["slot_id"], key=f"removed:{sid}")
            else:
                push.notify("removed", "Taken out of the AMS: {0} has no storage slot yet", [name], key=f"removed:{sid}")


def _current_job(pid: str) -> Optional[dict]:
    """Print job from the printer: state, progress and grams per slot (from the print file)."""
    if not _direct(pid):
        return None
    st = _printers[pid].state
    j = st.get("job") or {}
    weights = st.get("weights") or {}
    if not weights or st.get("weights_task") != j.get("task"):
        return None
    return {"weights": weights, "from": st.get("weights_from"), "status": j.get("state"), "progress": j.get("progress"), "task": j.get("task"),
            "name": jobnames.shown(j.get("name")), "file": j.get("name"), "remaining_min": j.get("remaining_min"), "layer": j.get("layer"), "layers": j.get("layers")}


def _line_issues(li: dict, cand: list, model: str, slot: Optional[str] = None) -> list:
    """What speaks against a Bambu Lab line (entry of bambu_linien.json) on these nozzles and this printer model.
    The nozzle rules only apply when every candidate nozzle is affected (unknown which one prints). slot: the AMS
    rules too (None = where the spool goes is not known yet)."""
    every = lambda test: bool(cand) and all(test(n) for n in cand)
    issues = []
    if li.get("n02") in ("no", "norec") and every(lambda n: n.get("diameter") is not None and abs(n["diameter"] - 0.2) < 0.01):
        issues.append({"code": "n02", "level": li["n02"]})
    if li.get("steel") in ("hard", "norec") and every(lambda n: n.get("material") == "stainless"):
        issues.append({"code": "steel", "level": "no" if li["steel"] == "hard" else "norec"})
    if li.get("encl") and model in bambu.NO_ENCLOSURE:
        issues.append({"code": "encl", "level": "no"})
    if slot is not None and slot.startswith("AMS"):
        ams = li.get("ams")
        if ams in ("external", "none"):
            issues.append({"code": "ams", "level": "no"})
        elif ams == "ht" and not slot.startswith("AMS HT"):
            issues.append({"code": "ht", "level": "no"})
        elif ams == "nolite" and model in bambu.AMS_LITE:
            issues.append({"code": "lite", "level": "no"})
    return issues


def _fit_issues(pid: str, slots: list, by_name: dict) -> list:
    """Filament that does not suit the nozzle or the printer (data per Bambu Lab line, bambu_linien.json): 0.2 mm
    nozzle, stainless steel nozzle, no enclosure, AMS lite, AMS at all, only the AMS HT. One entry per slot with its
    problems; "no" = not suitable, "norec" = not recommended."""
    info = (logic.line_info().get("lines") or {})
    t = _printers.get(pid)
    if not t:
        return []
    model = bambu.model_name(t._serial)
    noz = bambu.slot_nozzles(t.state)
    out = []
    for slot in slots:
        tr = by_name.get(slot) or {}
        sp = tr.get("spool") or {}
        if sp and sp.get("brand"):      # lines of other brands: no data
            continue
        line = sp.get("line") or (tr.get("match") or {}).get("line")
        li = info.get(line or "")
        if not li:
            continue
        issues = _line_issues(li, noz.get(slot) or noz.get("*") or [], model, slot)
        if issues:
            color = ((sp.get("name_de") if settings.lang() == "de" else sp.get("name_en")) or sp.get("color_name")) if sp else (tr.get("match") or {}).get("color")
            out.append({"slot": slot, "line": line, "color": color or "",
                        "hex": sp.get("hex") or tr.get("color"), "issues": issues})
    return out


def _job_view(pid: str) -> Optional[dict]:
    """Check this printer's job against the filament left in its AMS and suggest a replacement spool when short."""
    job = _current_job(pid)
    if not job or not job.get("weights"):
        return None
    active = job.get("status") in ACTIVE_JOB
    prog = (job.get("progress") or 0) if active else 0
    trays = _ams_view(pid)
    by_name = {t["name"]: t for t in trays}
    tight = 1 + settings.load().get("tight_pct", 15) / 100
    left = lambda grams: round(grams * (1 - min(max(prog, 0), 100) / 100), 1)

    def have_of(t: dict) -> Optional[float]:
        remain = t.get("remain") if isinstance(t.get("remain"), (int, float)) and t.get("remain") >= 0 else None
        try:
            full = float(t.get("tray_weight") or 0) or 1000.0
        except (TypeError, ValueError):
            full = 1000.0
        sp = t.get("spool") or {}
        if sp and sp["status"] != "empty":
            if remain is None and (sp["ams_bound"] or t.get("measures") is False):
                # assigned by hand or in an AMS lite: the AMS can't measure it, PixxelSpool counts along
                remain = sp["remain_pct"] if sp["remain_pct"] is not None else 100
                full = float(sp["weight_g"] or sp["net_g"] or 1000)
            elif remain == 0 and sp["remain_pct"]:      # just put in and not measured yet (homeassistant.settled)
                remain = sp["remain_pct"]
        return round(full * remain / 100) if remain is not None else None

    def same_filament(a: dict, b: dict) -> bool:
        """The AMS switches to another slot with the same filament when one runs out (AMS filament backup)."""
        pa, pb = (a.get("spool") or {}).get("product_id"), (b.get("spool") or {}).get("product_id")
        if pa and pb:
            return pa == pb
        return bool(a.get("material_id")) and a.get("material_id") == b.get("material_id") and a.get("color") == b.get("color")

    def state_of(have, need) -> str:
        return "unknown" if have is None else "ok" if have >= need * tight + 5 else "tight" if have >= need else "short"

    rows = []
    with db.session() as conn:
        for slot, grams in job["weights"].items():
            t = by_name.get(slot) or {}
            need = left(grams)
            have = own = have_of(t)
            state = state_of(have, need)
            backup = []
            if state in ("tight", "short") and t.get("ams"):
                # filament backup: same filament in another AMS slot takes over, minus what the job needs from it itself
                for o in trays:
                    if o is t or not o.get("ams") or not same_filament(t, o):
                        continue
                    oh = have_of(o)
                    if oh is None:
                        continue
                    spare_g = oh - left(job["weights"].get(o["name"], 0))
                    if spare_g > 0:
                        backup.append(o["name"]); have += spare_g
                if backup:
                    state = state_of(have, need)
            sp = t.get("spool")
            spare = None
            if sp and state in ("tight", "short"):
                r = conn.execute(logic.SPOOL_SELECT + " WHERE s.product_id = ? AND s.id != ? AND s.status = 'stored' "
                                 "ORDER BY s.in_cabinet DESC, s.id LIMIT 1", (sp["product_id"], sp["id"])).fetchone()
                spare = dict(r) if r else None
            rows.append({"slot": slot, "need_g": need, "have_g": own, "state": state,
                         "spool": sp, "label": t.get("label"), "spare": spare, "backup": backup})
    return {"printer": pid, "printer_name": _pname(pid), "status": job.get("status"), "progress": job.get("progress"),
            "active": active, "rows": rows, "task": job.get("task"), "fit": _fit_issues(pid, list(job["weights"]), by_name), "name": job.get("name"), "remaining_min": job.get("remaining_min"),
            "layer": job.get("layer"), "layers": job.get("layers"), "from": job.get("from"), "file": job.get("file"),
            "project": jobnames.get(job.get("file")).get("project", "")}


def _ams_match(conn, tray: dict) -> Optional[dict]:
    prods = logic.ams_products(conn, tray)
    if not prods:
        return None
    p = conn.execute("SELECT p.id, p.color_name, p.name_en, p.name_de, p.bambu_no, l.name AS line FROM products p "
                     "JOIN lines l ON l.id = p.line_id WHERE p.id = ?", (prods[0],)).fetchone()
    seed = conn.execute("SELECT slot_id FROM spools WHERE product_id = ? AND tray_uid IS NULL AND status != 'empty' "
                        "AND ams_slot IS NULL ORDER BY in_cabinet DESC, (opened_at IS NOT NULL) DESC, is_refill, id LIMIT 1",
                        (p["id"],)).fetchone()
    de = settings.lang() == "de"
    return {"product_id": p["id"], "line": p["line"], "bambu_no": p["bambu_no"],
            "color": (p["name_de"] if de else p["name_en"]) or p["color_name"] or "",
            "color_name": p["color_name"], "name_en": p["name_en"], "name_de": p["name_de"],
            "seed_slot": seed["slot_id"] if seed else None, "has_seed": seed is not None}


def _ams_view(only: str = "") -> list:
    """AMS slots of all connected printers (or only one), each with the spool from the stock if known."""
    out = []
    with db.session() as conn:
        for pid, t in list(_printers.items()):
            if (only and pid != only) or not _direct(pid):
                continue
            name = _pname(pid)
            mine = []
            for tr in t.state.get("trays") or []:
                sp = None
                extra = {}
                if tr.get("tray_uuid"):
                    r = conn.execute(logic.SPOOL_SELECT + " WHERE s.tray_uid = ?", (tr["tray_uuid"],)).fetchone()
                    sp = dict(r) if r else None
                    if sp is None:   # unknown Bambu spool: which color it is and whether an unscanned spool waits for it
                        extra = {"match": _ams_match(conn, tr),     # DRU-9: "Not now" on any device, also over a restart
                                 "skipped": conn.execute("SELECT 1 FROM notices WHERE key = ?",
                                                         (f"newspool-skip:{tr['tray_uuid']}",)).fetchone() is not None}
                elif logic._no_tag_tray(tr):   # no Bambu tag: a spool assigned by hand?
                    r = conn.execute(logic.SPOOL_SELECT + " WHERE s.ams_bound = 1 AND s.ams_slot = ? AND s.printer_id = ? "
                                     "AND s.status != 'empty'", (tr["name"], pid)).fetchone()
                    sp = dict(r) if r else None
                    extra = {"assignable": sp is None}
                mine.append({**tr, "spool": sp, "printer": pid, "printer_name": name, **extra})
            # #166: a loaded filament that does not suit the nozzle or the printer gets its reasons along (⚠ in the slot)
            try:
                fit = {f["slot"]: f["issues"] for f in _fit_issues(pid, [x["name"] for x in mine if x.get("name")], {x["name"]: x for x in mine if x.get("name")})}
            except Exception:  # noqa: BLE001 - a hint must never break the AMS view
                fit = {}
            out.extend({**x, "fit": fit.get(x.get("name"), [])} for x in mine)
    return out


@app.get("/api/search")
def search(q: str = ""):
    with db.session() as conn:
        return logic.search(conn, q) if q.strip() else {"spools": [], "missing": []}


@app.get("/api/ha")
def ha_status():
    return _ha.state if _ha else {"status": "off", "trays": []}


@app.get("/api/reorg")
def reorg(mode: str = "zones"):
    with db.session() as conn:
        return logic.sort_plan(conn) if mode == "sort" else logic.reorg_plan(conn)


@app.get("/api/tidy")
def tidy(cab: str = "", keep: int = 0, reserve: int = 0, by: str = "", groups: str = "", gap: int = 0,
         rows: str = "", hue: str = "", pin: str = "", hold: str = "", orders: int = 0, gaps: int = 0, only: str = "",
         prefer: str = "", asis: int = 0):
    """by: "line", "color" or "mix" (colors with the materials mixed); groups: looks as blocks of their own (comma list); rows/hue: "" = the storage's settings;
    pin: JSON {spool id: slot} moved by hand in the preview; hold: spool ids that stay (comma list);
    gaps: only the spools waiting in the reserve go to free slots, the storage stays as it is (bulk inventory; only: just
    these spool ids, comma list); prefer: spool ids whose colors come in from the reserve first (scanned now, comma list);
    asis: each storage in the way it is ordered now (by, groups and gap only count when equal)."""
    try:
        pins = {int(k): str(v) for k, v in (json.loads(pin) if pin else {}).items()}
    except (ValueError, AttributeError):
        raise HTTPException(400, "Invalid pin")
    how = {"by": by or "line", "groups": [g for g in groups.split(",") if g in logic.TIDY_GROUPS], "gap": max(0, min(9, gap)),
           "rows": None if rows == "" else rows == "1", "hue": None if hue == "" else hue == "1", "pin": pins,
           "hold": [int(x) for x in hold.split(",") if x.strip().isdigit()], "orders": bool(orders),
           "only": [int(x) for x in only.split(",") if x.strip().isdigit()],
           "prefer": [int(x) for x in prefer.split(",") if x.strip().isdigit()], "asis": bool(asis)}
    with db.session() as conn:
        return logic.gaps_plan(conn, how) if gaps else logic.tidy_plan(conn, cab, bool(keep), bool(reserve), how)


@app.get("/api/tidy/way")
def tidy_way(by: str = "", groups: str = "", hue: str = ""):
    """The order the storage has now (by, groups, hue), for ordering anew in that same way; by/groups/hue: the way set
    for tidying up, first when equal."""
    own = {"by": by, "groups": [g for g in groups.split(",") if g in logic.TIDY_GROUPS], "hue": None if hue == "" else hue == "1"}
    with db.session() as conn:
        w = logic.storage_way(conn, own if by in ("line", "color", "mix") else None)
    return {"by": w["by"], "groups": list(w.get("groups") or []), "hue": w.get("hue")}


@app.post("/api/tidy/back")
def tidy_back(payload: dict = Body(...)):
    """Tidying up stopped halfway: the moves that take the spools back to where they were ({"target": {spool id: slot}})."""
    raw = payload.get("target")
    if not isinstance(raw, dict) or len(raw) > 5000:
        raise HTTPException(400, "Invalid target")
    try:
        target = {int(k): str(v) for k, v in raw.items() if v}
    except (TypeError, ValueError):
        raise HTTPException(400, "Invalid target")
    with db.session() as conn:
        return {"steps": logic.tidy_steps(conn, target)[0]}


@app.get("/api/catalog")
def catalog():
    with db.session() as conn:
        return logic.catalog(conn)


@app.get("/api/events/recent")
def recent():
    with db.session() as conn:
        return logic.recent_events(conn)


@app.get("/api/products")
def products():
    with db.session() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT p.*, l.name AS line, l.brand, l.shop_url, l.net_g, l.price AS line_price FROM products p JOIN lines l ON l.id = p.line_id "
            "ORDER BY l.name, p.bambu_no")]


@app.get("/api/usedup")
def used_up():
    """Spools marked as empty, newest first (Options › Used-up spools)."""
    with db.session() as conn:
        return logic.used_up(conn)


@app.get("/api/spools/{spool_id}")
def spool(spool_id: int):
    with db.session() as conn:
        return logic.get_spool(conn, spool_id)


_TAG_NUM = {"weight_g": int, "drying_temp_c": int, "drying_time_h": int, "bed_temp_c": int, "hotend_max_c": int,
            "hotend_min_c": int, "length_m": int, "color_count": int, "diameter_mm": float, "spool_width_mm": float}


def _client_tag(t) -> dict:
    """A tag the page sends back (it got it from a scan): numbers as numbers, ids as hex, texts short and plain.
    The page shows these fields and they go into the database, so nothing else may come in this way."""
    if not isinstance(t, dict):
        raise ValueError()
    out = dict(t)
    for k, typ in _TAG_NUM.items():
        if k in out:
            v = out[k]
            out[k] = typ(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) < 1e9 else typ(0)
    for k in ("uid", "tray_uid", "color_rgba", "second_color_rgba"):
        if out.get(k) is not None and not re.fullmatch(r"[0-9A-Fa-f]{1,64}", str(out[k])):
            raise ValueError()
    for k in ("variant_id", "material_id", "filament_type", "detailed_type", "production"):
        if out.get(k) is not None:
            out[k] = re.sub(r"[<>\"'&\x00-\x1f]", "", str(out[k]))[:40]
    return out


@app.post("/api/map")
def map_variant(payload: dict = Body(...)):
    """Map a variant id to a product (or create a new product) and handle the scan again."""
    tag = _client_tag(payload["tag"])
    with db.session() as conn:
        product_id = payload.get("product_id")
        if not product_id:
            np = payload["new_product"]
            product_id = logic.create_product(conn, np["line"], np["color_name"],
                                              np.get("bambu_no"), "#" + tag["color_rgba"][:6])
        logic.map_variant(conn, tag["variant_id"], int(product_id))
        result = logic.handle_scan(conn, tag, ask_order=True)
    broadcast({"type": "scan", "result": result})
    return result


def _order_arg(payload: dict) -> Optional[str]:
    """The order a page names for a spool ("order"), None when it leaves the choice to PixxelSpool."""
    return str(payload["order"])[:20] if payload.get("order") is not None else None


@app.post("/api/spools")
def store(payload: dict = Body(...)):
    with db.session(write=True) as conn:
        if payload.get("link"):      # not from the open order: it is the unscanned spool of this color already in storage
            r = logic.handle_scan(conn, _client_tag(payload["tag"]))
            if r["kind"] == "linked":
                broadcast({"type": "changed"})
                return {**r["spool"], "linked": True}
        if payload.get("auto"):      # delivery scan, "store automatically": slot, price and refill are chosen here
            s, new = logic.store_auto(conn, _client_tag(payload["tag"]), int(payload["product_id"]), payload["auto"] == "reserve",
                                      str(payload.get("prefer") or "")[:20])
            if new:
                broadcast({"type": "changed"})
            return s
        price = brands._price(payload.get("price"))
        # #64: no price typed: the price from the recorded order the spool came with (the oldest one unless the page says which)
        o = None if payload.get("not_ordered") else insights.next_order(conn, int(payload["product_id"]), _order_arg(payload))
        if price is None and o:
            price = o["price"]
        sw = payload.get("swap")   # storage full: a rarely used color goes into the reserve first, its slot is free
        if isinstance(sw, dict) and sw.get("spool_id") and sw.get("slot_id") == payload.get("slot_id"):
            row = conn.execute("SELECT slot_id, status, ams_slot FROM spools WHERE id = ? AND in_cabinet = 1", (int(sw["spool_id"]),)).fetchone()
            if row and row["slot_id"] == payload["slot_id"]:
                # taken out or locked since the suggestion (as rare_swap): it is not moved behind the user's back
                if row["status"] != "stored" or row["ams_slot"] is not None or payload["slot_id"] in db.slot_locks(conn):
                    raise logic.InventoryError("The suggestion is out of date. Please scan the spool again.")
                logic.rare_out(conn, int(sw["spool_id"]), str(sw["reserve_id"]))
        s = logic.store_new(conn, _client_tag(payload["tag"]), int(payload["product_id"]),
                            payload["slot_id"], bool(payload.get("is_refill")), price,
                            bool(payload.get("manual")), bool(payload.get("not_ordered")), (o or {}).get("order") or "", bool(payload.get("force")))
    broadcast({"type": "changed"})
    return s


def _action(fn, spool_id: int, *args):
    with db.session(write=True) as conn:
        res = fn(conn, spool_id, *args)
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/{spool_id}/take")
def take(spool_id: int):
    return _action(logic.take, spool_id)


@app.post("/api/spools/{spool_id}/return")
def put_back(spool_id: int):
    return _action(logic.put_back, spool_id)


@app.post("/api/spools/{spool_id}/empty")
def empty(spool_id: int):
    return _action(logic.mark_empty, spool_id)


@app.delete("/api/spools/{spool_id}")
def delete_spool(spool_id: int):
    """Remove a single spool for good (added by mistake, given away ...). Unlike "empty",
    the counter of empty spools stays as it is. The database is backed up first."""
    with db.session() as conn:
        logic.get_spool(conn, spool_id)          # 404-style error if it does not exist
    db.backup("before-delete")
    with db.session() as conn:
        logic.delete_spool(conn, spool_id)
    broadcast({"type": "changed"})
    return {"ok": True}


def _unlock_arg(payload: dict) -> list:
    """{"unlock": [slot ids]}: locks lifted in the same go as the move, so they stay when the move fails."""
    u = payload.get("unlock")
    if u is None:
        return []
    if not isinstance(u, list) or len(u) > 20:
        raise logic.InventoryError("Invalid request")
    return [str(x) for x in u]


@app.post("/api/spools/{spool_id}/move")
def move(spool_id: int, payload: dict = Body(...)):
    un = _unlock_arg(payload)
    if not un:
        return _action(logic.move, spool_id, payload["slot_id"], bool(payload.get("manual")), bool(payload.get("force")))
    with db.session(write=True) as conn:
        logic.lock_slots(conn, un, None)
        res = logic.move(conn, spool_id, payload["slot_id"], bool(payload.get("manual")), bool(payload.get("force")))
    broadcast({"type": "changed"})
    return res


@app.post("/api/slots/lock")
def slots_lock(payload: dict = Body(...)):
    """Keep slots for what lies there: {"slots": [ids], "for": "color" | "line" | null (unlock)}."""
    ids, what = payload.get("slots"), payload.get("for")
    if not isinstance(ids, list) or not ids or len(ids) > 2000 or what not in ("color", "line", None):
        raise logic.InventoryError("Invalid request")
    with db.session() as conn:
        n = logic.lock_slots(conn, [str(x) for x in ids], what)
    broadcast({"type": "changed"})
    return {"ok": True, "count": n}


@app.post("/api/spools/{spool_id}/refill-on-spool")
def refill_on_spool(spool_id: int, payload: dict = Body(...)):
    return _action(logic.refill_on_spool, spool_id, bool(payload.get("used_empty_spool")))


@app.patch("/api/spools/{spool_id}")
def patch(spool_id: int, payload: dict = Body(...)):
    return _action(logic.update_spool, spool_id, payload)


def _batch_state() -> dict:
    return {"active": _batch["active"], "items": _batch["items"], "uids": [t.get("tray_uid") for t in _batch["tags"]]}


@app.get("/api/batch")
def batch_get():
    return _batch_state()


@app.post("/api/batch/start")
def batch_start():
    if _audit["active"]:
        raise logic.InventoryError("A stock check is running. Finish or cancel it first.")
    if not _batch["active"]:        # already running (another page, before a restart): the list stays
        _batch_set(active=True, tags=[], items=[])
        _BATCH_UNDO.unlink(missing_ok=True)       # the list before can no longer be discarded
    return _batch_state()


@app.post("/api/batch/cancel")
def batch_cancel():
    _batch_set(active=False, tags=[], items=[])
    return _batch_state()


@app.post("/api/batch/remove")
def batch_remove(payload: dict = Body(...)):
    """Take one scanned spool off the list again (tray_uid)."""
    uid = str((payload or {}).get("uid") or "")
    with _batch_lock:
        tags = [t for t in _batch["tags"] if t.get("tray_uid") != uid]
        with db.session() as conn:      # the ones after it may read differently now (a further spool of its color)
            items = [logic.batch_preview(conn, t, tags[:i]) for i, t in enumerate(tags)]
        _batch_set(tags=tags, items=items)
    return _batch_state()


@app.post("/api/batch/finish")
def batch_finish(payload: dict = Body(default={})):
    """Store the scanned spools. reserve: the new ones go to the reserve first, to be put in their slots from there
    (falls back to free slots when there is no reserve; "reserve" in the answer says which). restore: tray uids of
    spools marked as empty that are stored again."""
    reserve = bool((payload or {}).get("reserve"))
    restore = tuple(u for u in (payload or {}).get("restore") or [] if isinstance(u, str))
    db.backup("before-batch")
    with _batch_lock:       # a scan meanwhile waits, then counts as a scan of its own (not dropped with the list)
        with db.session() as conn:
            reserve = reserve and logic.has_reserve(conn)
            result = logic.batch_commit(conn, _batch["tags"], reserve, bool((payload or {}).get("from_order")), restore)
        _batch_set(active=False, tags=[], items=[])
        try:
            _BATCH_UNDO.write_text(json.dumps([x for x in result if x["action"] in ("new", "linked", "restored")],
                                              ensure_ascii=False, default=str), encoding="utf-8")
        except OSError as e:
            logging.getLogger("batch").warning("Stored list not kept for discarding: %s", e)
    broadcast({"type": "changed"})
    return {"items": result, "reserve": reserve}


@app.post("/api/batch/discard")
def batch_discard():
    """Discard the list stored last ("Discard the scans" in the preview): as if it was never scanned (see
    logic.batch_discard). {"ok": false} when there is none (stored before this existed)."""
    with _batch_lock:
        try:
            items = json.loads(_BATCH_UNDO.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"ok": False}
        db.backup("before-batch-discard", series=False)
        with db.session() as conn:
            out = logic.batch_discard(conn, items if isinstance(items, list) else [])
        _BATCH_UNDO.unlink(missing_ok=True)
    broadcast({"type": "changed"})
    return {"ok": True, **out}


@app.post("/api/ha/sync")
def ha_sync():
    """Poll Home Assistant now instead of waiting for the next interval."""
    if _ha is None:
        raise logic.InventoryError("Home Assistant is not active")
    before = _ha.state.get("polled")
    _ha.reload()
    end = time.time() + 15
    while time.time() < end and _ha.state.get("polled") == before:
        time.sleep(0.2)
    return {k: v for k, v in _ha.state.items() if k != "sensors"}


# ---------------------------------------------------------------- the Home Assistant integration (pixxelspool-hacs)

def _ha_spool(sp: Optional[dict], lang: str) -> Optional[dict]:
    """A spool as the integration shows it."""
    if not sp:
        return None
    color = (sp.get("name_de") if lang == "de" else sp.get("name_en")) or sp.get("color_name") or ""
    pct = sp.get("remain_pct")
    full = float(sp.get("weight_g") or sp.get("net_g") or 0) or None
    return {"id": sp.get("id"), "name": " ".join(x for x in (sp.get("line"), color) if x), "line": sp.get("line"),
            "color_name": color, "hex": sp.get("hex"), "bambu_no": sp.get("bambu_no"), "remain_pct": pct,
            "remain_g": round(full * pct / 100) if full and pct is not None else None, "slot": sp.get("slot_id")}


@app.get("/api/ha/state")
def ha_state(request: Request):
    """Everything the Home Assistant integration shows, in one answer (it asks every 30 s and when something changed).
    Once a Home Assistant is paired, only with a key (or for a signed-in browser with an app password)."""
    from . import __version__
    if halink.any_link() and not halink.authenticate(request.headers.get("authorization", "")) \
            and not (auth.enabled() and (sidebar_signed_in(request) or auth.valid(request.cookies.get(auth.COOKIE, "")))):
        return JSONResponse({"error": "Pair Home Assistant again: Options › PixxelSpool → Home Assistant", "pair": True}, status_code=401)
    st, lang = settings.load(), settings.lang()
    ov = overview()
    stats = ov.get("stats") or {}
    q = _queue_view()
    with db.session() as conn:
        shop = insights.all_insights(conn)["shopping"]
        gone = [r for r in logic.used_up(conn, 10) if (r.get("emptied_at") or r.get("updated_at") or "") >= time.strftime("%Y-%m-%d", time.localtime(time.time() - 86400))]
    nm = lambda p: " ".join(x for x in (p.get("line"), (p.get("name_de") if lang == "de" else p.get("name_en")) or p.get("color_name")) if x)
    buy = [{"name": nm(p), "hex": p.get("hex"), "why": "below_min"} for p in shop.get("below_min") or []] \
        + [{"name": nm(p), "hex": p.get("hex"), "why": "low"} for p in shop.get("low") or []] \
        + [{"name": nm(p), "hex": p.get("hex"), "why": "used_up"} for p in shop.get("used_up") or []] \
        + [{"name": nm(p), "hex": p.get("hex"), "why": "ordered" if p.get("state") == "ordered" else "noted", "qty": p.get("qty")}
           for p in shop.get("noted") or []]       # on the shopping list by hand (Shop › Shopping list)
    cards = {c["id"]: c for c in printer_status()["printers"]}
    jobs = {j.get("printer"): j for j in ov.get("jobs") or []}
    printers = []
    for qp in q["printers"]:
        pid, c = qp["id"], cards.get(qp["id"]) or {}
        trays = [t for t in ov.get("ams") or [] if t.get("printer") == pid]
        slots = [{"key": str(t.get("entity") or "").split(":", 1)[-1], "name": t.get("name"), "external": not t.get("ams"),
                  "type": t.get("type") if t.get("type") not in (None, "", "Empty") else None, "color": (t.get("color") or "")[:7] or None,
                  "active": bool(t.get("active")), "spool": _ha_spool(t.get("spool"), lang)} for t in trays]
        cur = next((x for x in slots if x["active"]), None)
        nxt = next((e for e in q["entries"] if e["id"] == qp.get("next")), None)
        job = jobs.get(pid) or {}
        short = [{"slot": r["slot"], "need_g": r["need_g"], "have_g": r["have_g"], "spool": (_ha_spool(r.get("spool"), lang) or {}).get("name")}
                 for r in job.get("rows") or [] if r.get("state") == "short"] if job.get("active") else []
        printers.append({"id": pid, "name": qp["name"], "model": qp["model"], "connected": bool(c.get("connected")),
                         "state": c.get("state") or ("offline" if not c.get("connected") else "idle"), "progress": c.get("progress"),
                         "remaining_min": c.get("remaining_min"), "job": c.get("name") or None, "layer": c.get("layer"), "layers": c.get("layers"),
                         "light": c.get("light"), "speed": (c.get("ctl") or {}).get("speed"), "locked": bool(c.get("locked")),
                         "plug": c.get("plug"), "current": cur, "slots": slots, "short": short,
                         "ready": bool(nxt and nxt.get("ready") == pid),
                         "next": {"id": nxt["id"], "name": nxt["name"], "plate": nxt.get("plate"), "grams": nxt.get("grams"),
                                  "minutes": nxt.get("minutes")} if nxt else None})
    return {"version": __version__, "advanced": adv_allowed(), "currency": st.get("currency") or "EUR",
            "off": st.get("ha_off") or [],
            "emptied": [{"id": r["id"], "name": nm(r), "hex": r.get("hex")} for r in gone],     # spools used up in the last day
            "stock": {"spools": stats.get("spools"), "slots": stats.get("cabinet_slots"), "used": stats.get("cabinet_used"),
                      "free": max(0, (stats.get("cabinet_slots") or 0) - (stats.get("cabinet_used") or 0)),
                      "overflow": stats.get("overflow"), "in_ams": stats.get("in_ams"), "unscanned": stats.get("unscanned")},
            "today": {"grams": (ov.get("used_today") or {}).get("grams"), "cost": (ov.get("used_today") or {}).get("cost"),
                      "prints": ov.get("prints_today")},
            "shopping": buy,
            "queue": [{"id": e["id"], "name": e["name"], "plate": e.get("plate"), "printer": e.get("printer"),
                       "ready": e.get("ready"), "grams": e.get("grams"), "minutes": e.get("minutes")} for e in q["entries"]],
            "printers": printers}


@app.get("/api/ha/switches")
def ha_switches():
    """Switches from Home Assistant (plugs first) for assigning a plug to a printer."""
    return (_ha.state.get("switches") if _ha else None) or []


@app.get("/api/ha/sensors")
def ha_sensors():
    """Temperature and humidity sensors from Home Assistant for assigning them to cabinets."""
    return (_ha.state.get("sensors") if _ha else None) or []


@app.get("/api/climate")
def climate(days: int = 7):
    from . import homeassistant
    with db.session() as conn:
        series = homeassistant.history(conn, days)
        last = dict(conn.execute("SELECT cabinet, MAX(ts) FROM climate GROUP BY cabinet").fetchall())
    now = (_ha.state.get("climate") if _ha else None) or {}
    st = settings.load()
    out = []
    for c in st["cabinets"]:
        cfg = (st.get("climate") or {}).get(c["key"]) or {}
        if not (cfg.get("temp") or cfg.get("hum")) and c["key"] not in series:
            continue
        out.append({"key": c["key"], "name": c["name"], "max_hum": cfg.get("max_hum", 50),
                    "ok_hum": cfg.get("ok_hum", cfg.get("max_hum", 50) - 10),
                    "now": now.get(c["key"]), "series": series.get(c["key"], []), "last": last.get(c["key"])})
    return {"days": days, "cabinets": out, "room": (_ha.state.get("room") if _ha else None) or {}}


@app.get("/api/ha/region")
def ha_region():
    """Country, currency and units from Home Assistant, as a suggestion for Land und Einheiten."""
    from . import homeassistant
    return homeassistant.region()


@app.get("/api/ha/config")
def ha_config_get():
    from . import homeassistant
    return homeassistant.public_config()


@app.put("/api/ha/config")
async def ha_config_put(payload: dict = Body(...)):
    from . import homeassistant
    try:
        res = await asyncio.to_thread(homeassistant.save_config, payload.get("url"), payload.get("token"))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return res


@app.delete("/api/ha/config")
def ha_config_delete():
    """Home Assistant switched off with "Delete data": address, token and sensor assignments go, the switch stays off."""
    from . import homeassistant
    homeassistant.delete_config()
    settings.save({"ha_on": False, "climate": {}})
    if _ha:
        _ha.reload()
    broadcast({"type": "changed"})
    return homeassistant.public_config()


@app.post("/api/3mf")
async def threemf_analyze(request: Request):
    from . import threemf
    blob = await request.body()
    if not blob:
        raise logic.InventoryError("No file received")
    if len(blob) > 150 * 1024 * 1024:
        raise logic.InventoryError("The file is too large (max. 150 MB)")
    try:
        return await asyncio.to_thread(threemf.analyze, blob)
    except threemf.ThreeMFError as e:
        raise logic.InventoryError(str(e))
    except Exception as e:  # broken or unusual file
        raise logic.InventoryError(f"Could not read the file ({type(e).__name__})")


# --- 3MF analysis as a background job with progress (large models take a while, above all on a Pi)
_tmf_jobs: dict = {}
_tmf_lock = threading.Lock()
_tmf_one = threading.Lock()         # ARC-5: one analysis at a time (memory); the next waits its turn instead of cancelling it
_TMF_GONE = 20                      # s without a look at a job: its page is gone, it makes room when another one waits


_tmf_kept: dict = {}         # token -> (time, file): the sliced print file just checked, on disk for a while
_TMF_KEEP_S, _TMF_KEEP_N = 3600, 3
_TMF_DIR = db.DATA_DIR / "3mf-check"     # with its 3D preview beside it (toolpath.cached_path)


def _tmf_drop(tok: str) -> None:
    t = _tmf_kept.pop(tok, None)
    if t:
        for f in _TMF_DIR.glob(f"{tok}.*"):
            f.unlink(missing_ok=True)


def _tmf_keep(blob: bytes) -> str:
    with _tmf_lock:
        now = time.time()
        for k, (t, _) in list(_tmf_kept.items()):
            if now - t > _TMF_KEEP_S:
                _tmf_drop(k)
        while len(_tmf_kept) >= _TMF_KEEP_N:
            _tmf_drop(min(_tmf_kept, key=lambda k: _tmf_kept[k][0]))
        if not _tmf_kept and _TMF_DIR.is_dir():       # left over from before a restart
            for f in _TMF_DIR.iterdir():
                f.unlink(missing_ok=True)
        tok = secrets.token_hex(8)
        _TMF_DIR.mkdir(parents=True, exist_ok=True)
        f = _TMF_DIR / f"{tok}.3mf"
        f.write_bytes(blob)
        _tmf_kept[tok] = (now, f)
        return tok


def _tmf_file(tok: str):
    with _tmf_lock:
        kept = _tmf_kept.get(tok) if re.fullmatch(r"[0-9a-f]{16}", tok or "") else None
    if not kept or not kept[1].exists():
        raise logic.InventoryError("Load the file again")
    return kept[1]


@app.get("/api/3mf/kept/{tok}/thumb")
def threemf_kept_thumb(tok: str, plate: int = 1, big: int = 1):
    """The plate picture of the print file just checked (3MF check), as in the print archive."""
    import zipfile
    from fastapi.responses import Response
    try:
        with zipfile.ZipFile(_tmf_file(tok)) as z:
            png = bambu.plate_pngs(z, plate or 1)
    except (OSError, zipfile.BadZipFile, EOFError, ValueError):
        png = (None, None)
    data = png[0] if big or not png[1] else png[1]
    if not data:
        return JSONResponse({"detail": "No picture"}, status_code=404)
    return Response(data, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/3mf/kept/{tok}/toolpath")
def threemf_kept_toolpath(tok: str, plate: int = 1, gz: int = 0, detail: str = "std"):
    """The 3D preview of a plate of the print file just checked (as /api/archive/{sha}/toolpath)."""
    import gzip
    import zipfile
    import zlib
    from fastapi.responses import Response
    from . import toolpath
    try:
        data = toolpath.cached(_tmf_file(tok), plate or 1, detail)
    except (KeyError, OSError):
        raise logic.InventoryError("The print file has no paths for this plate")
    except (zipfile.BadZipFile, zlib.error, EOFError, ValueError):   # ValueError: threemf.TooLarge
        raise logic.InventoryError("The print file is damaged")
    return Response(data if gz else gzip.decompress(data), media_type="application/octet-stream",
                    headers={"Cache-Control": "no-cache"})


def _tmf_extra(res: dict, blob: bytes) -> None:
    """For the picture of the check: a sliced file names its plates (time, grams; picture and 3D come from the kept
    file), a project file brings the slicer's plate picture along (small, as a data URL)."""
    import base64
    import io
    import zipfile
    if not res:
        return
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            if res.get("sliced"):
                res["plates"] = [{k: p.get(k) for k in ("plate", "grams", "minutes")} for p in archive.describe(z).get("plates") or []]
            else:
                big, small = bambu.plate_pngs(z, 1)
                png = big if big and len(big) < 600_000 else small
                if png:
                    res["thumb"] = "data:image/png;base64," + base64.b64encode(png).decode()
    except (OSError, KeyError, ValueError, zipfile.BadZipFile, EOFError):
        pass


def _tmf_run(job: dict, blob: bytes) -> None:
    from . import threemf

    def stop() -> bool:
        return job["cancel"] or (time.time() - job["seen"] > _TMF_GONE
                                 and any(not j["done"] and j is not job for j in list(_tmf_jobs.values())))

    def prog(frac: float) -> None:
        if stop():
            raise threemf.Cancelled("Cancelled")
        job["progress"] = round(frac, 3)
    try:
        while not _tmf_one.acquire(timeout=0.5):
            if stop():
                raise threemf.Cancelled("Cancelled")
        try:
            job["result"] = threemf.analyze(blob, prog)
        finally:
            _tmf_one.release()
        if (job["result"] or {}).get("sliced"):     # "Add to queue" / "Print now" take it from here: no second upload
            job["result"]["keep"] = _tmf_keep(blob)
        _tmf_extra(job["result"], blob)
    except threemf.Cancelled:
        job["error"] = "Cancelled"
    except threemf.ThreeMFError as e:
        job["error"] = str(e)
    except MemoryError:
        job["error"] = "Not enough free memory on this device for such a large model. Slice it in Bambu Studio and load the .gcode.3mf instead: it is much smaller."
    except Exception as e:  # broken or unusual file
        logging.getLogger("3mf").warning("3MF analysis failed: %r", e)
        job["error"] = f"Could not read the file ({type(e).__name__})"
    finally:
        job["progress"], job["done"], job["ended"] = 1.0, True, time.time()


@app.post("/api/3mf/jobs")
async def threemf_job_start(request: Request):
    blob = await request.body()
    if not blob:
        raise logic.InventoryError("No file received")
    if len(blob) > 150 * 1024 * 1024:
        raise logic.InventoryError("The file is too large (max. 150 MB)")
    with _tmf_lock:
        for jid, j in list(_tmf_jobs.items()):
            if j["done"] and time.time() - j["ended"] > 600:
                _tmf_jobs.pop(jid, None)
        if sum(not j["done"] for j in _tmf_jobs.values()) >= 3:      # files waiting take memory too
            raise logic.InventoryError("Other files are being analyzed right now. Please try again in a moment.")
        jid = secrets.token_hex(8)
        job = _tmf_jobs[jid] = {"progress": 0.0, "done": False, "cancel": False, "result": None, "error": None, "ended": 0,
                                "seen": time.time()}
    threading.Thread(target=_tmf_run, args=(job, blob), daemon=True, name="3mf").start()
    return {"id": jid}


@app.post("/api/fit")
def fit_check(payload: dict = Body(...)):
    """#167: do these Bambu Lab lines suit the printer? With "printer"/"nozzles" (from a 3MF file) against those,
    else against the connected printers: a line is only reported when it suits none of them. Returns {line: issues}."""
    info = logic.line_info().get("lines") or {}
    lines = [x for x in (payload.get("lines") or []) if isinstance(x, str)][:100]
    if payload.get("printer") or payload.get("nozzles"):
        model = re.sub(r"^Bambu Lab\s+", "", str(payload.get("printer") or "")).strip()
        cand = []
        for n in payload.get("nozzles") or []:
            if isinstance(n, dict):
                try:
                    d = float(n["diameter"]) if n.get("diameter") is not None else None
                except (TypeError, ValueError):
                    d = None
                cand.append({"diameter": d, "material": str(n.get("material") or "")})
        targets = [(model, cand)]
    else:
        targets = [(bambu.model_name(t._serial), bambu.slot_nozzles(t.state).get("*") or [])
                   for pid, t in list(_printers.items()) if _direct(pid)]
    out = {}
    for name in lines:
        li = info.get(name)
        if not li or not targets:
            continue
        per = [_line_issues(li, cand, model) for model, cand in targets]
        if all(per):
            out[name] = per[0]
    return out


@app.get("/api/3mf/jobs/{jid}")
def threemf_job_get(jid: str):
    job = _tmf_jobs.get(jid)
    if not job:
        raise logic.InventoryError("Unknown job")
    job["seen"] = time.time()
    out = {"progress": job["progress"], "done": job["done"]}
    if job["done"]:
        out["error"], out["result"] = job["error"], job["result"]
        _tmf_jobs.pop(jid, None)
    return out


@app.delete("/api/3mf/jobs/{jid}")
def threemf_job_cancel(jid: str):
    job = _tmf_jobs.pop(jid, None)
    if job:
        job["cancel"] = True
    return {"ok": True}


@app.get("/api/audit")
def audit_get():
    return _audit_state()


@app.post("/api/audit/start")
def audit_start(payload: dict = Body(default={})):
    """Start the stock check. A running check is never started over (another page joins it), and spools scanned for
    the bulk inventory are only dropped with drop_batch=true (the page asks first)."""
    if _audit["active"]:
        raise logic.InventoryError("A stock check is running. Finish or cancel it first.")
    if _batch["active"] and _batch["tags"] and not (payload or {}).get("drop_batch"):
        raise logic.InventoryError("A bulk inventory is running. Finish or cancel it first.")
    with db.session() as conn:
        rows = conn.execute("SELECT DISTINCT s.slot_id, sl.kind, sl.cabinet, sl.row, sl.pos FROM spools s "
                            "JOIN slots sl ON sl.id = s.slot_id WHERE s.status != 'empty'").fetchall()
    # the storages, then the reserves, each in the order of the settings (as the storage page shows them)
    rank = {c["key"]: i for i, c in enumerate(db.cabinets() + db.reserves())}
    rows = sorted(rows, key=lambda r: (r["kind"] != "cabinet", rank.get(r["cabinet"], len(rank)), r["cabinet"], r["row"], r["pos"]))
    _batch_set(active=False, tags=[], items=[])     # the bulk inventory bar must go away on every screen
    db.backup("before-audit")       # what the check books, swaps or empties can be undone as a whole
    _audit_fresh(True, [r[0] for r in rows])
    _audit_changed()
    return _audit_state()


@app.post("/api/audit/goto")
def audit_goto(payload: dict = Body(...)):
    """Go to a slot. skip=true: the current slot stays unchecked (not counted as missing in the result)."""
    cur = _audit["order"][_audit["idx"]] if _audit["order"] else None
    if payload.get("skip") and cur and cur not in _audit["skipped"]:
        _audit["skipped"].append(cur)
    elif not payload.get("skip") and cur in _audit["skipped"] and int(payload.get("idx", 0)) > _audit["idx"]:
        _audit["skipped"].remove(cur)
    _audit["idx"] = max(0, min(int(payload.get("idx", 0)), max(len(_audit["order"]) - 1, 0)))
    _audit["reached"] = max(_audit.get("reached", 0), _audit["idx"])
    _audit["last"] = None
    if _audit.get("guess"):        # walked on without answering: an unknown tag, as before
        _audit_unknown(_audit["guess"]["tag"].get("tray_uid"))
        _audit["guess"] = None
    _audit_changed()
    return _audit_state()


@app.post("/api/audit/confirm")
def audit_confirm(payload: dict = Body(...)):
    sid, at = payload.get("spool_id"), payload.get("found_at")
    # only while a stock check runs, for a spool id and a slot code (nothing else lands in the state sent to every page)
    if not _audit["active"] or not isinstance(sid, int) or isinstance(sid, bool) \
            or not (at is None or isinstance(at, str) and len(at) <= 40):
        raise logic.InventoryError("Invalid request")
    sid = str(sid)
    if not payload.get("undo"):
        with db.session() as conn:
            logic.get_spool(conn, int(sid))       # "Spool not found"
    if payload.get("undo"):
        _audit["seen"].pop(sid, None)
    elif payload.get("missing"):      # "Missing": the spool is not on its slot
        _audit["seen"][sid] = {"kind": "missing", "found_at": None, "manual": True}
    else:
        _audit["seen"][sid] = {"kind": "ok", "found_at": payload.get("found_at"), "manual": True}
    last = _audit["last"] or {}
    if last.get("kind") == "unknown" or str((last.get("spool") or {}).get("id")) == sid:   # dealt with: the walk goes on
        _audit["last"] = None
    _audit_changed()
    return _audit_state()


@app.post("/api/audit/guess")
def audit_guess(payload: dict = Body(...)):
    """The answer to "Is this the spool from …?": yes = the tag is linked to that spool (spool_id: the one picked of
    several), found here; no = unknown tag."""
    g = _audit.get("guess")
    if not _audit["active"] or not g:
        raise logic.InventoryError("Invalid request")
    cands = g.get("spool_ids") or [g["spool_id"]]
    pick = payload.get("spool_id")
    pick = int(pick) if isinstance(pick, (int, str)) and str(pick).isdigit() else None if pick is None else -1
    if payload.get("yes") is True and pick is not None and pick not in cands:
        raise logic.InventoryError("Invalid request")
    pick = cands[0] if pick is None else pick
    _audit["guess"], uid = None, g["tag"].get("tray_uid")
    sp = None
    if payload.get("yes") is True:
        with db.session() as conn:
            free = conn.execute("SELECT 1 FROM spools WHERE id = ? AND tray_uid IS NULL", (pick,)).fetchone()
            taken = conn.execute("SELECT 1 FROM spools WHERE tray_uid = ?", (uid,)).fetchone()
            sp = dict(_audit_apply(conn, pick, g["tag"])) if free and not taken else None
    if sp:
        kind = "ok" if sp["slot_id"] == g["found_at"] else "misplaced"
        _audit["seen"][str(sp["id"])] = {"kind": kind, "found_at": g["found_at"]}
        _audit["last"] = {"kind": kind, "spool": sp, "found_at": g["found_at"]}
        broadcast({"type": "changed"})
    else:
        _audit_unknown(uid)
        _audit["last"] = {"kind": "unknown"}
    _audit_changed()
    return _audit_state()


@app.post("/api/audit/free")
def audit_free(payload: dict = Body(...)):
    """End of the walk: scan the spools lying on free slots now (on=true), or that part is done (on=false)."""
    if not _audit["active"]:
        raise logic.InventoryError("Invalid request")
    _audit["free"], _audit["last"] = ("on" if payload.get("on") is True else "done"), None
    _audit_changed()
    return _audit_state()


@app.post("/api/audit/stop")
def audit_stop():
    _audit_fresh()
    _audit_changed()
    return _audit_state()


@app.post("/api/reset")
def reset(payload: dict = Body(...)):
    if payload.get("confirm") != logic.RESET_WORD:
        raise logic.InventoryError(f"Please type {logic.RESET_WORD} to confirm")
    backup = db.backup("before-reset")
    with db.session() as conn:
        n = logic.reset_storage(conn)
    broadcast({"type": "changed"})
    return {"removed": n, "backup": backup.name}


@app.post("/api/factory-reset")
def factory_reset(payload: dict = Body(...)):
    """Reset PixxelSpool to a new installation: the data files are deleted on the next start (db._factory_reset).
    No backup is made; the interface recommends downloading one first."""
    if payload.get("confirm") != logic.RESET_WORD:
        raise logic.InventoryError(f"Please type {logic.RESET_WORD} to confirm")
    db.RESET_MARKER.write_text("reset requested\n", encoding="utf-8")
    if host.can_restart():
        threading.Timer(1.0, host.restart, kwargs={"must": True}).start()
        return {"restart": True}
    return {"restart": False}


@app.post("/api/simulate")
def simulate(tag: dict = Body(...)):
    """Trigger a scan without a reader (test server only)."""
    if not MOCK:
        return JSONResponse({"error": "Not found"}, status_code=404)
    on_tag(tag)
    return _last_scan


@app.post("/api/system")
def system_action(payload: dict = Body(...)):
    """Shut down or reboot the Pi, or only restart PixxelSpool (Linux only)."""
    import subprocess
    action = payload.get("action")
    if action not in ("poweroff", "reboot", "restart"):
        raise logic.InventoryError("Unknown action")
    if action == "restart":
        # systemd (Pi) or the Windows app start PixxelSpool again
        if not host.can_restart():
            raise logic.InventoryError("Restart only works when PixxelSpool runs as a service")
        threading.Timer(1.0, host.restart).start()
        return {"ok": True}
    if host.KIND != "pi":
        raise logic.InventoryError("Only works on the Raspberry Pi")
    try:
        from . import daily_backup
        daily_backup.run()
    except Exception:
        pass
    subprocess.Popen(["systemctl", action])
    return {"ok": True}


@app.post("/api/usage")
def count_usage(payload: dict = Body(...)):
    """The browser reports each minute it is open and visible; after two hours it gets the donation note once."""
    return settings.count_use(payload.get("minutes", 1), payload.get("ready", False))


@app.get("/api/settings")
def get_settings():
    cfg = settings.load()
    return {**cfg, "slot_letters": settings.slot_letters(cfg)}


@app.put("/api/settings")
def put_settings(payload: dict = Body(...)):
    old = settings.load()
    # bool(): settings.save stores bool(value), so 1 or "yes" switch it on as well
    if bool(payload.get("lan_control")) and not old.get("lan_control") and password_needed() and not auth.enabled():
        raise _adv_pw_error()
    cur = settings.save(payload)
    if cur.get("lang") != old.get("lang"):
        _vp_refresh()           # its name in the slicer follows the language
    if cur.get("lan_control") and not old.get("lan_control"):     # switched on again: try every printer once more
        for t in list(_printers.values()):
            t.state.pop("locked", None)
    if cur.get("currency") != old.get("currency"):
        with db.session() as conn:
            brands.currency_changed(conn, old.get("currency"), cur.get("currency"))
    if cur.get("containers") != old.get("containers"):      # a removed can: its spools lie open again (a new can may get its number)
        ids = [c["id"] for c in cur.get("containers") or []]
        with db.session() as conn:
            conn.execute(f"UPDATE spools SET container = NULL WHERE container IS NOT NULL AND container NOT IN ({','.join('?' * len(ids))})", ids)
    freed = 0
    if bool(cur.get("ams_frees")) != bool(old.get("ams_frees")):
        with db.session() as conn:
            freed = logic.ams_frees_switched(conn, bool(cur.get("ams_frees")))
    if any(cur.get(k) != old.get(k) for k in ("archive_gb", "archive_backup")):
        threading.Thread(target=archive.settle, daemon=True, name="print-archive").start()
    if cur.get("log_detail") != old.get("log_detail"):
        logs.set_detail(bool(cur.get("log_detail")))
        logging.getLogger("logs").info("Detailed log %s", "on" if cur.get("log_detail") else "off")
    if _ha and any(cur.get(k) != old.get(k) for k in ("ha_on", "climate", "room", "plugs", "ha_poll_seconds")):
        _ha.reload()
    if _reader and any(cur.get(k) != old.get(k) for k in ("reader", "pn532_bus", "pn532_addr", "pn532_port")):
        _reader_state.update(status="starting", detail="Switching reader …")
        broadcast({"type": "reader", **_reader_state})
        _reader.reload()
    broadcast({"type": "changed"})
    return {**cur, "slot_letters": settings.slot_letters(cur), **({"slots_freed": freed} if freed else {})}


@app.get("/api/backup/download")
def backup_download(ha: int = 0):
    """Backup as ZIP: database and settings. Credentials only go into the file with a password (POST below)."""
    from datetime import datetime
    from starlette.background import BackgroundTask
    if ha:
        raise logic.InventoryError("Credentials are only backed up with a password")
    tmpzip = _backup_zip(0)
    return FileResponse(tmpzip, media_type="application/zip", filename=_backup_name(datetime.now(), ".zip"),
                        background=BackgroundTask(os.unlink, tmpzip))


@app.post("/api/backup/download")
def backup_download_locked(payload: dict = Body(...)):
    """Same backup, encrypted with a password of the user's choice (file ending .pspbackup)."""
    from datetime import datetime
    from fastapi.responses import Response
    tmpzip = _backup_zip(int(bool(payload.get("ha"))))
    try:
        blob = auth.encrypt_file(Path(tmpzip).read_bytes(), str(payload.get("password") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    finally:
        os.unlink(tmpzip)
    return Response(blob, media_type="application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{_backup_name(datetime.now(), ".pspbackup")}"'})


def _backup_name(now, ext: str) -> str:
    word = {"de": "Sicherung", "es": "copia", "fr": "sauvegarde", "nl": "back-up"}.get(settings.lang(), "backup")   # file name says what and when
    return f"PixxelSpool-{word}-{now:%Y-%m-%d_%H-%M}{ext}"


def _backup_zip(ha: int) -> str:
    """Write the backup ZIP to a temporary file and return its path."""
    import sqlite3, tempfile, zipfile
    from datetime import datetime
    fd, tmpdb = tempfile.mkstemp(suffix=".db"); os.close(fd)
    src, dst = db.connect(), sqlite3.connect(tmpdb)
    try:
        src.backup(dst)
    finally:
        dst.close(); src.close()
    fd, tmpzip = tempfile.mkstemp(suffix=".zip"); os.close(fd)
    with zipfile.ZipFile(tmpzip, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(tmpdb, "inventory.db")
        if settings.PATH.exists():
            z.write(settings.PATH, "settings.json")
        if (db.DATA_DIR / "job_names.json").exists():
            z.write(db.DATA_DIR / "job_names.json", "job_names.json")
        ha_file = db.DATA_DIR / "homeassistant.json"
        if ha and ha_file.exists():
            z.write(ha_file, "homeassistant.json")
        if ha and bambu.CONFIG.exists():
            z.write(bambu.CONFIG, "bambu.json")
            for img in sorted(bambu.IMAGE_DIR.glob("*.img")) if bambu.IMAGE_DIR.exists() else []:   # #169: belong to the printers
                z.write(img, f"printer-images/{img.name}")
        z.writestr("pixxelspool.json", json.dumps({"app": "PixxelSpool", "created": datetime.now().isoformat(timespec="seconds"),
                                                  "with_ha": bool(ha and ha_file.exists())}))
    os.unlink(tmpdb)
    return tmpzip


@app.post("/api/backup/restore")
async def backup_restore(request: Request):
    """Restore a backup (ZIP from above, its password-protected form or a single .db). The current state is backed up first."""
    import io, zipfile
    from urllib.parse import unquote
    blob = await request.body()
    if not blob or len(blob) > 200 * 1024 * 1024:
        raise logic.InventoryError("No file or file too large")
    files = {}
    if blob[:8] == auth.MAGIC:                     # password-protected backup
        pw = request.headers.get("x-backup-password", "")
        if not pw:
            return JSONResponse({"error": "This backup is protected with a password.", "need_password": True}, status_code=409)
        try:
            blob = auth.decrypt_file(blob, unquote(pw))
        except ValueError as e:
            raise logic.InventoryError(str(e))
    if blob[:4] == b"PK\x03\x04":
        try:
            with zipfile.ZipFile(io.BytesIO(blob)) as z:
                for name in ("inventory.db", "settings.json", "homeassistant.json", "bambu.json", "job_names.json"):
                    if name in z.namelist():
                        # a tiny ZIP can unpack to gigabytes and take the device down: check the size first
                        if z.getinfo(name).file_size > (500 if name == "inventory.db" else 5) * 1024 * 1024:
                            raise logic.InventoryError("This is not a PixxelSpool backup (inventory.db missing)")
                        files[name] = z.read(name)
                if "bambu.json" in files:      # #169: own printer pictures
                    for name in z.namelist():
                        if re.fullmatch(r"printer-images/[A-Za-z0-9_-]{1,40}\.img", name) and z.getinfo(name).file_size <= 512 * 1024:
                            files[name] = z.read(name)
        except zipfile.BadZipFile:
            raise logic.InventoryError("The ZIP file is damaged")
    elif blob[:16] == b"SQLite format 3\x00":
        files["inventory.db"] = blob
    return _restore(files)


@app.get("/api/backups")
def backups_list():
    """Automatic backups on this device (nightly, before updates and before risky actions), newest first."""
    return db.list_backups()


@app.post("/api/backups/restore")
def backups_restore(payload: dict = Body(...)):
    """Restore one of the automatic backups listed above (by its name from the list, nothing else)."""
    name = str(payload.get("name") or "")
    if name not in {b["name"] for b in db.list_backups()}:
        raise logic.InventoryError("Backup not found")
    path = db.DATA_DIR / name
    files = {"inventory.db": path.read_bytes()}
    companion = path.with_name(path.stem + "-settings.json")   # settings saved next to a "before-restore" copy
    if companion.exists():
        files["settings.json"] = companion.read_bytes()
    remove = ()
    kept = path.with_name(path.stem + "-files.zip")    # OPT-4: printers, Home Assistant, print names, printer pictures
    if kept.exists():
        import zipfile
        try:
            with zipfile.ZipFile(kept) as z:
                for name in z.namelist():
                    if name in _CRED_FILES or re.fullmatch(r"printer-images/[A-Za-z0-9_-]{1,40}\.img", name):
                        files[name] = z.read(name)
                if "absent.json" in z.namelist():
                    remove = tuple(n for n in json.loads(z.read("absent.json")) if n in _CRED_FILES)
        except (zipfile.BadZipFile, OSError, ValueError) as e:
            logging.getLogger("backup").warning("Saved printer and Home Assistant files not usable: %s", e)
    return _restore(files, remove)


_CRED_FILES = ("homeassistant.json", "bambu.json", "job_names.json")


def _keep_cred_files(pre: Path) -> None:
    """OPT-4: printers, Home Assistant, print names and printer pictures as they are now, next to the "before restore"
    copy (owner-readable only), so restoring that copy really brings back the state before. Files that do not exist
    are listed as "absent": restoring removes them again."""
    import zipfile
    target = pre.with_name(pre.stem + "-files.zip")
    try:
        with open(os.open(str(target), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as fh, \
                zipfile.ZipFile(fh, "w", zipfile.ZIP_DEFLATED) as z:
            absent = []
            for name in _CRED_FILES:
                f = db.DATA_DIR / name
                if f.exists():
                    z.write(f, name)
                else:
                    absent.append(name)
            for img in sorted(bambu.IMAGE_DIR.glob("*.img")) if bambu.IMAGE_DIR.exists() else []:
                z.write(img, f"printer-images/{img.name}")
            z.writestr("absent.json", json.dumps(absent))
    except OSError as e:
        logging.getLogger("backup").warning("Printer and Home Assistant files not saved with the backup: %s", e)


def _restore(files: dict, remove: tuple = ()) -> dict:
    """Replace database (and settings/credentials if given) with the files of a backup. The current state is backed up first.
    remove: files of _CRED_FILES that did not exist in the state restored (OPT-4, "before restore" copies)."""
    import sqlite3, tempfile
    from . import __version__
    if "inventory.db" not in files:
        raise logic.InventoryError("This is not a PixxelSpool backup (inventory.db missing)")
    fd, tmp = tempfile.mkstemp(suffix=".db"); os.close(fd)
    Path(tmp).write_bytes(files["inventory.db"])
    try:
        chk = sqlite3.connect(tmp)
        tables = {r[0] for r in chk.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        ok = chk.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        chk.close()
        if not {"spools", "slots", "products"} <= tables or not ok:
            raise logic.InventoryError("The database in the backup is incomplete or damaged")
        for name in ("settings.json", "homeassistant.json", "bambu.json", "job_names.json"):
            if name in files and not isinstance(json.loads(files[name]), dict):
                raise ValueError(name)
        if "settings.json" in files:
            settings.check(files["settings.json"])       # before anything is replaced
        pre = db.backup("before-restore")
        if remove or any(n in files for n in _CRED_FILES):
            _keep_cred_files(pre)
        srcc, dstc = sqlite3.connect(tmp), db.connect()
        try:
            srcc.backup(dstc)
        finally:
            srcc.close(); dstc.close()
        if "settings.json" in files:
            settings.restore(files["settings.json"])
            if settings.load().get("lan_control") and password_needed() and not auth.enabled():
                settings.save({"lan_control": False})       # no printer control without a password from a backup
        if "job_names.json" in files:
            (db.DATA_DIR / "job_names.json").write_bytes(files["job_names.json"])
        for name in remove:
            if name in _CRED_FILES and name not in files:
                (db.DATA_DIR / name).unlink(missing_ok=True)
        if "homeassistant.json" in files:
            ha_file = db.DATA_DIR / "homeassistant.json"
            ha_file.write_bytes(files["homeassistant.json"]); ha_file.chmod(0o600)
        if "bambu.json" in files or "bambu.json" in remove:
            if "bambu.json" in files:
                bambu.CONFIG.write_bytes(files["bambu.json"]); bambu.CONFIG.chmod(0o600)
            for old in bambu.IMAGE_DIR.glob("*.img") if bambu.IMAGE_DIR.exists() else []:
                old.unlink(missing_ok=True)
            for name, blob in files.items():
                if name.startswith("printer-images/"):
                    bambu.IMAGE_DIR.mkdir(parents=True, exist_ok=True)
                    (bambu.IMAGE_DIR / name.split("/", 1)[1]).write_bytes(blob)
            for t in _printers.values():
                t.reload()
            _sync_printers()
        try:
            db.init()
        except Exception as e:      # a backup PixxelSpool can't work with: everything as it was, instead of an app that does not start
            logging.getLogger("backup").warning("Restored backup not usable: %r", e, exc_info=e)
            srcc, dstc = sqlite3.connect(pre), db.connect()
            try:
                srcc.backup(dstc)
            finally:
                srcc.close(); dstc.close()
            kept = pre.with_name(pre.stem + "-settings.json")
            if "settings.json" in files and kept.exists():
                settings.PATH.write_bytes(kept.read_bytes())
            db.init()
            raise logic.InventoryError("The backup can't be used. Your data is unchanged.")
        settings.note_version(__version__)
    except ValueError:
        raise logic.InventoryError("The settings in the backup are damaged")
    finally:
        os.unlink(tmp)
    # OPT-1: a stock check or bulk inventory of the state before does not fit the restored one: both end
    if _audit["active"]:
        _audit_fresh()
        _audit_changed()
    with _batch_lock:
        if _batch["active"]:
            _batch_set(active=False, tags=[], items=[])
        _BATCH_UNDO.unlink(missing_ok=True)
    broadcast({"type": "changed"})
    return {"ok": True, "restored": sorted(n for n in files if "/" not in n), "previous": pre.name}


@app.get("/api/setup")
def setup_info():
    """For the setup wizard: what is connected and what is configured."""
    usb = []
    try:
        from smartcard.System import readers
        from .reader import usable_readers
        usb = usable_readers([str(r) for r in readers()])
    except Exception:
        pass
    cfg = settings.load()
    from .homeassistant import public_config
    return {
        "setup_done": cfg["setup_done"], "reader": cfg["reader"], "state": _reader_state,
        "usb_readers": usb, "i2c": os.path.exists(f"/dev/i2c-{cfg['pn532_bus']}"),
        "ha": public_config(),
    }


@app.get("/api/reader/ports")
def reader_ports():
    """USB serial ports for a PN532 board (radio sticks left out) and the one set in the options."""
    from . import reader
    return {**reader.port_choices(), "current": settings.load().get("pn532_port") or ""}


@app.post("/api/reader/test")
def reader_test(payload: dict = Body(...)):
    import time as _t
    _reader_test["until"] = _t.time() + 120 if payload.get("on") else 0.0
    return {"on": bool(payload.get("on"))}


# ---------------------------------------------------------------- wireless readers (ESP32 + PN532 over Wi-Fi)

_wlog = logging.getLogger("wreader")


def _wreader_changed() -> None:
    broadcast({"type": "wreaders", **wireless_reader.summary()})


wireless_reader.set_listener(_wreader_changed)
halink.set_listener(lambda: broadcast({"type": "halinks"}))


@app.get("/api/ha/links")
def ha_links():
    """Home Assistant installations paired with the integration, and whether a pairing code is running."""
    return halink.listing()


@app.post("/api/ha/links/code")
def ha_links_code(payload: dict = Body(default={})):
    if payload.get("cancel"):
        halink.cancel_code()
        return halink.listing()
    return halink.new_code()


@app.delete("/api/ha/links/{lid}")
def ha_links_remove(lid: str):
    halink.remove(lid)
    return halink.listing()


@app.post(_HA_PAIR)
def ha_pair(request: Request, payload: dict = Body(...)):
    """Called by the integration while it is set up, with the code from the options: gives its key."""
    try:
        return halink.pair(payload.get("code"), payload.get("name"), _client_key(request))
    except halink.PairError as e:
        return JSONResponse({"error": str(e)}, status_code=403)


def _wreader_auth(request: Request):
    r = wireless_reader.authenticate(request.headers.get("authorization", ""))
    if r is None:
        return None, JSONResponse({"error": "unknown reader"}, status_code=401)
    return r, None


@app.get("/api/wreader")
def wreader_list(request: Request):
    """Paired readers, plus the addresses a reader can reach PixxelSpool on (its setup page asks for one)."""
    port = (request.scope.get("server") or (None, None))[1]
    suffix = f":{port}" if port and str(port) != "80" else ""
    addrs = [f"http://{host.lan_ip()}{suffix}"] + ([f"http://{host.mdns_name()}{suffix}"] if host.mdns_name() else [])
    # web installer for the reader firmware (env PIXXELSPOOL_READER_INSTALLER: a local copy, e.g. web/build.sh --serve)
    installer = os.environ.get("PIXXELSPOOL_READER_INSTALLER") or "https://pixxelhoff.github.io/PixxelSpool/reader/"
    return {**wireless_reader.listing(), "addresses": addrs, "installer": installer}


@app.post("/api/wreader/code")
def wreader_code(payload: dict = Body(default={})):
    """Start pairing: a 6-digit code the user types into the reader's setup page (or cancel it with {"cancel": true})."""
    if payload.get("cancel"):
        wireless_reader.cancel_code()
        return {"ok": True}
    return wireless_reader.new_code()


@app.patch("/api/wreader/{rid}")
def wreader_rename(rid: str, payload: dict = Body(...)):
    """{"name": "..."} renames a reader, {"sleep_min": 0|5|10|30|60} sets when it goes to sleep (0 = never)."""
    try:
        if "name" in payload:
            wireless_reader.rename(rid, str(payload.get("name") or ""))
        if "sleep_min" in payload:
            try:
                wireless_reader.set_sleep(rid, int(payload["sleep_min"]))
            except (TypeError, ValueError):
                return JSONResponse({"error": "Unknown sleep time"}, status_code=400)
    except KeyError:
        return JSONResponse({"error": "Reader not found"}, status_code=404)
    return wireless_reader.listing()


@app.post("/api/wreader/{rid}/update")
def wreader_update(rid: str):
    """#129: order a firmware update over Wi-Fi; the reader picks it up with its next hello."""
    try:
        wireless_reader.request_update(rid)
    except KeyError:
        return JSONResponse({"error": "Reader not found"}, status_code=404)
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    return wireless_reader.listing()


@app.delete("/api/wreader/{rid}")
def wreader_remove(rid: str):
    wireless_reader.remove(rid)
    return wireless_reader.listing()


@app.post("/api/wreader/pair")
def wreader_pair(payload: dict = Body(...)):
    try:
        return wireless_reader.pair(payload.get("code"), payload.get("name"), payload.get("fw"), payload.get("hw"))
    except wireless_reader.PairError as e:
        return JSONResponse({"error": str(e)}, status_code=403)


@app.post("/api/wreader/hello")
def wreader_hello(request: Request, payload: dict = Body(default={})):
    r, err = _wreader_auth(request)
    return err or wireless_reader.hello(r, payload, request.client.host if request.client else "")


@app.post("/api/wreader/scan")
def wreader_scan(request: Request, payload: dict = Body(...)):
    """A spool on a wireless reader. Answers with what happened, so the reader can beep accordingly:
    "ok" (known, put away, test scan …), "attention" (new or unknown spool: look at the screen), "error"."""
    r, err = _wreader_auth(request)
    if err:
        return err
    wireless_reader.seen(r)
    try:
        tag = wireless_reader.parse_scan(payload)
    except Exception as e:      # malformed data or a tag that is not a Bambu tag
        _wlog.info("Wireless reader %s: unreadable scan (%s)", r["name"], e)
        broadcast({"type": "readerror", "detail": "Tag not readable (not a Bambu tag, or slipped)"})
        return {"ok": False, "result": "error"}
    before = _last_scan
    try:
        on_tag(tag)
    except Exception as e:
        _wlog.warning("Wireless reader %s: scan failed: %s", r["name"], e)
        return {"ok": False, "result": "error"}
    res = _last_scan if _last_scan is not before else None
    kind = (res or {}).get("kind")
    return {"ok": True, "result": "attention" if kind in ("new", "unmapped", "plain") else "ok", "kind": kind}


UPGRADE_TIPS = ("up12",)      # the welcome in app.js (welcome12): only for installations from before


@app.post("/api/setup/done")
def setup_done():
    settings.fix_slot_letters()     # before setup_done: unsaved letters would fall back to the German ones after it
    # notes about a change are for people who used an older version: a new installation has never seen the old way
    seen = list(settings.load().get("tips_seen") or [])
    cur = settings.save({"setup_done": True, "tips_seen": seen + [t for t in UPGRADE_TIPS if t not in seen]})
    password_hint()
    broadcast({"type": "changed"})
    return cur


@app.get("/api/bambu/config")
def bambu_config_get():
    """Configured printers (without access codes) with their connection state."""
    cfg = bambu.public_config()
    for p in cfg["printers"]:
        st = _printers[p["id"]].state if p["id"] in _printers else {}
        p["state"] = {k: v for k, v in st.items() if k in ("status", "detail")}
    return cfg


@app.put("/api/bambu/config")
def bambu_config_put(payload: dict = Body(...)):
    """Add a printer (no "id") or change one: {"id"?, "name", "ip", "serial", "code"}. The connection is tested first."""
    try:
        if str(payload.get("serial") or "").strip().lower().startswith("sensor."):
            # Anycubic with ACE box through Home Assistant: the ACE entity is entered in the serial number field
            res = anycubic.save_printer(payload.get("id") or None, payload.get("name") or "", payload.get("serial"),
                                        test=not MOCK)
        else:
            res = bambu.save_printer(payload.get("id") or None, payload.get("name") or "", payload.get("ip"),
                                     payload.get("serial"), payload.get("code"), test=not MOCK)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    _cameras.pop(res["id"], None)
    _sync_printers(reload=res["id"])
    _vp_refresh()
    broadcast({"type": "changed"})
    return {"ok": True, **res, **bambu.public_config()}


@app.post("/api/bambu/printers/{pid}/on")
def bambu_printer_on(pid: str, payload: dict = Body(...)):
    """Switch the connection to one printer on or off; credentials are kept."""
    bambu.set_on(pid, bool(payload.get("on")))
    _sync_printers(reload=pid)
    broadcast({"type": "changed"})
    return bambu.public_config()


@app.delete("/api/bambu/config")
def bambu_config_delete(printer: str = ""):
    """Remove a printer (default: the only one). Spools in its AMS are marked 'to be put back'."""
    pid = printer or next(iter(_printers), "")
    bambu.delete_printer(pid)
    _vp_refresh()
    _pimg_path(pid).unlink(missing_ok=True)     # #169: a new printer may get the same id
    # Q8: ids are used again: its button, its plug and queue entries fixed to it must not pass to the next printer
    habuttons.remove(pid)
    plugs = dict(settings.load().get("plugs") or {})
    if plugs.pop(pid, None):
        settings.save({"plugs": plugs})
    _start_pending.pop(pid, None)
    with db.session() as conn:
        conn.execute("UPDATE spools SET ams_slot = NULL, printer_id = NULL, needs_return = 1 "
                     "WHERE printer_id = ? AND ams_slot IS NOT NULL", (pid,))
        printqueue.ensure(conn)
        conn.execute("UPDATE queue SET printer = NULL WHERE printer = ?", (pid,))
    _sync_printers()
    broadcast({"type": "changed"})
    return {"ok": True, **bambu.public_config()}


# ------------------------------------------------------------ camera (opt-in, Options › Printer)
_cameras: dict = {}       # printer id -> camera.Camera, created on first use


def _pid(printer: str) -> str:
    """Printer id from a request parameter; empty means the first printer (pages from before several printers). An id
    that is not known gives "" (no printer), never another printer: a command must not reach the wrong one."""
    if not printer:
        return next(iter(_printers), "")
    return printer if printer in _printers else ""


def _cam(pid: str) -> camera.Camera:
    if pid not in _cameras:
        _cameras[pid] = camera.Camera(lambda: (lambda c: c if c and c.get("on", True) else None)(bambu.get(pid)),
                                      lambda: settings.load().get("camera", "off"))
    return _cameras[pid]


@app.get("/api/camera")
def camera_info(printer: str = ""):
    return {**_cam(_pid(printer)).info(), "mode": settings.load().get("camera", "off")}


@app.get("/api/camera/snapshot")
def camera_snapshot(printer: str = ""):
    from fastapi.responses import Response
    cam = _cam(_pid(printer))
    seq, jpg = cam.seq, cam.frame
    end = time.time() + 12
    while not jpg and time.time() < end:
        seq, jpg = cam.wait(seq, timeout=2)
    if not jpg:
        return JSONResponse({"error": cam.detail or "No camera image"}, status_code=503)
    return Response(jpg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/camera/stream")
def camera_stream(printer: str = "", hd: int = 0, raw: int = 0):
    """MJPEG stream for an <img>. Ends after 10 minutes; the page reconnects. hd=1: full resolution (large window).
    raw=1: the same bytes with a neutral type, read by the page itself in Home Assistant's sidebar. Home Assistant cuts
    the boundary off a multipart type, and Safari refuses to hand a multipart answer to a script."""
    pid = _pid(printer)
    cfg = bambu.get(pid)
    if settings.load().get("camera", "off") == "off" or not cfg or not cfg.get("on", True):
        return JSONResponse({"error": "Camera is switched off"}, status_code=404)
    cam = _cam(pid)

    def gen():
        start = last = time.time()
        seq = -1
        while time.time() < start + 600:
            new, jpg = cam.wait(seq, timeout=5, hd=bool(hd))
            fresh = new != seq and jpg
            seq = new
            if not fresh:
                if cam.status == "off" and time.time() > start + 5:
                    return
                # DRU-4: no picture for 20 s and the camera is not running (error, still connecting): end, so the
                # page notices it, asks /api/camera why and shows that
                if cam.status != "on" and time.time() - last > 20:
                    return
                continue
            last = time.time()
            yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(jpg)).encode() + b"\r\n\r\n" + jpg + b"\r\n"

    return StreamingResponse(gen(), media_type="application/octet-stream" if raw else "multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


def _onoff(v) -> bool:
    """"on" of a request from outside (the Home Assistant integration, scripts): true/false, 1/0 or "on"/"off".
    Anything else is an error: the text "off" must never switch something on."""
    if isinstance(v, bool):
        return v
    if v in (0, 1):
        return bool(v)
    if isinstance(v, str) and v.strip().lower() in ("on", "off", "true", "false"):
        return v.strip().lower() in ("on", "true")
    raise logic.InventoryError("“on” must be true or false")


@app.post("/api/printer/light")
def printer_light(payload: dict = Body(...)):
    """Switch a printer's chamber light: {"on": true|false, "printer": id}."""
    t = _printers.get(_pid(payload.get("printer") or ""))
    if not t:
        raise logic.InventoryError("Printer is not connected")
    on = _onoff(payload.get("on"))
    try:
        t.set_light(on)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    return {"ok": True, "light": "on" if on else "off"}


@app.post("/api/printer/plug")
def printer_plug(payload: dict = Body(...)):
    """Switch the printer's plug in Home Assistant (Options › Home Assistant): {"printer": id, "on": bool, "force"}.
    Off while it prints only with force (the page asks first)."""
    pid = _pid(payload.get("printer") or "")
    ent = (settings.load().get("plugs") or {}).get(pid)
    if not ent:
        raise logic.InventoryError("No plug for this printer")
    on = _onoff(payload.get("on"))
    t = _printers.get(pid)
    # S10: off without asking only while the printer surely does not print: connected, its state reported since then
    # and idle, finished or failed. Not connected or not known yet: it could be printing, so the page asks first.
    if not on and not payload.get("force") and not (t and bambu.startable(t)):
        if t and t.state.get("status") == "connected" and bambu.job(t.snapshot())["state"] in ("prepare", "running", "pause", "slicing"):
            raise logic.InventoryError("The printer is printing")
        raise logic.InventoryError("The printer's state is unknown: switch it off anyway?")
    from . import homeassistant
    try:
        homeassistant.switch(ent, on)
    except ValueError as e:
        logging.getLogger("homeassistant").warning("Plug %s not switched: %s", ent, e)
        raise logic.InventoryError("Home Assistant did not switch the plug")
    if _ha:
        p = (_ha.state.get("plugs") or {}).get(pid)
        if p:
            p["state"] = "on" if on else "off"       # until the next poll says it
        _ha.reload()
    broadcast({"type": "changed"})
    return {"ok": True, "state": "on" if on else "off"}


@app.post("/api/printer/reread")
def printer_reread(payload: dict = Body(...)):
    """Let the AMS read a slot's tag again: {"printer": id, "entity": "bambu:<slot>"} (not the external holders).
    Advanced control: only with the option "lan_control" (the printer in LAN-only mode with developer mode)."""
    _adv_check()
    t = _printers.get(_pid(payload.get("printer") or ""))
    if not t:
        raise logic.InventoryError("Printer is not connected")
    ent = str(payload.get("entity") or "")
    try:
        gid = int(ent.split(":", 1)[1]) if ent.startswith("bambu:") else -1
    except ValueError:
        gid = -1
    if gid < 0 or gid in (254, 255) or (16 <= gid < bambu.HT_BASE) or gid > bambu.HT_BASE + 7:
        raise logic.InventoryError("Only AMS slots can be read again")
    try:
        r = t.reread_slot(gid)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    if not r["ok"]:
        logging.getLogger("bambu").info("Printer refused to read %s again: %s", ent, r["reason"])
        raise logic.InventoryError("The printer allows this only in LAN-only mode with developer mode" if r.get("locked")
                                   else "The printer refused the command")
    return {"ok": True}


def _ctl_printer(payload: dict, printing: bool = False):
    """The printer for an advanced control command: the option on (with a password where one is needed), connected,
    not printing (unless printing). Not printing also means: its state is known since it connected, and no print
    just sent to it is still on its way."""
    _adv_check()
    t = _printers.get(_pid(payload.get("printer") or ""))
    if not t:
        raise logic.InventoryError("Printer is not connected")
    if bambu.signed(t.snapshot().get("print") or {}):
        raise logic.InventoryError("The printer allows this only in LAN-only mode with developer mode")
    if not printing:
        if bambu.job(t.snapshot())["state"] in ("prepare", "running", "pause", "slicing"):
            raise logic.InventoryError("Not while the printer is printing")
        if _starting(t.pid):
            raise logic.InventoryError("A print file is on its way to this printer already")
        if t.state.get("status") != "connected":
            raise logic.InventoryError("Printer is not connected")
        if not bambu.startable(t):
            raise logic.InventoryError("The printer has not reported its state yet")
    return t


# Q4: a print just started: the printer takes a few seconds to report it (until then it still says "finish"), and in
# that time nothing may start a second one (a double press, the queue's next entry)
START_PENDING_S = 90
_start_pending: dict = {}       # printer id -> {at: when a print was sent, state, task: the printer's job state and task then}


def _starting(pid: str) -> bool:
    sp = _start_pending.get(pid)
    if sp is None:
        return False
    t = _printers.get(pid)
    jb = bambu.job(t.snapshot()) if t else {}
    # any change of the state after the start (also to failed, finish or idle: the printer refused it or was done at
    # once) is the printer's answer; a new task id alone is not (some firmware reports it while still showing "finish",
    # and a second start in that moment is what this marker prevents)
    if time.time() - sp["at"] > START_PENDING_S or (t and jb["state"] != sp["state"]):
        _start_pending.pop(pid, None)       # the printer took it up (or never will): its own state counts again
        return False
    return True


def _slot_setting(conn, tray: dict) -> Optional[dict]:
    """The spool assigned by hand to a slot, as the printer should know it (ams_filament_setting)."""
    r = conn.execute("SELECT p.hex, p.material_id, l.name AS line FROM spools s JOIN products p ON p.id = s.product_id "
                     "JOIN lines l ON l.id = p.line_id WHERE s.ams_slot = ? AND s.printer_id = ? AND s.ams_bound = 1",
                     (tray["name"], tray.get("printer") or "p1")).fetchone()
    return bambu.filament_setting(db.material(r["line"]) or "PLA", r["hex"], r["material_id"] or "") if r else None


def _send_slot(tray: dict) -> None:
    """A spool assigned by hand: with advanced control on, the printer (and so Bambu Studio) is told what it is,
    instead of showing an unknown filament. In the background, a refusal only goes to the log."""
    t = _printers.get(tray.get("printer") or "")
    if not adv_allowed() or not t or not str(tray.get("entity", "")).startswith("bambu:") \
            or bambu.signed(t.snapshot().get("print") or {}):
        return

    def run():
        # not during a print (that could change what the running print uses): afterwards, checked every minute
        for _ in range(24 * 60):
            if bambu.job(t.snapshot())["state"] not in ("prepare", "running", "pause", "slicing"):
                break
            time.sleep(60)
        with db.session() as conn:
            s = _slot_setting(conn, tray)     # still assigned there?
        if not s or not adv_allowed():
            return
        try:
            r = t.control("slot_info", {"gid": int(tray["entity"].split(":")[1]), **s})
            if not r["ok"]:
                logging.getLogger("bambu").info("Printer did not take the spool for %s: %s", tray["name"], r["reason"])
        except Exception as e:     # noqa: BLE001 - only a convenience
            logging.getLogger("bambu").info("Could not send the spool for %s: %s", tray["name"], e)
    threading.Thread(target=run, daemon=True).start()


# what may be sent while a print runs (moving, the extruder and loading may not)
CTL_PRINTING = ("pause", "resume", "stop", "speed", "temp", "fan", "airduct", "dry", "dry_stop")


@app.post("/api/printer/ctl")
def printer_ctl(payload: dict = Body(...)):
    """Advanced control as in Bambu Studio's device tab: {"printer", "action", ...} (see BambuThread.control).
    Slots by "entity" (bambu:<gid>); "slot_info" sends the spool assigned to it; "dry" takes the presets."""
    act = str(payload.get("action") or "")
    t = _ctl_printer(payload, printing=act in CTL_PRINTING)
    a = dict(payload)
    try:
        if act in ("load", "unload", "slot_info"):
            ent = str(payload.get("entity") or "")
            if not re.fullmatch(r"bambu:\d{1,3}", ent):      # DRU-7: no "bambu:-5" or "bambu:x"
                raise ValueError("Invalid request")
            a["gid"] = int(ent.split(":")[1])
        if act == "slot_info":
            tray = next((x for x in _ams_view() if x.get("entity") == payload.get("entity") and x["printer"] == _pid(payload.get("printer") or "")), None)
            with db.session() as conn:
                s = _slot_setting(conn, tray) if tray else None
            if not s:
                raise ValueError("No spool is assigned to this slot")
            a.update(s)
        return _ctl_answer(t.control(act, a))     # "dry": the softening point comes from the preset (COD-4)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    except (TypeError, KeyError):
        raise logic.InventoryError("Invalid request")


def _ctl_answer(r: dict) -> dict:
    if not r["ok"]:
        logging.getLogger("bambu").info("Printer refused a command: %s", r["reason"])
        raise logic.InventoryError("The printer allows this only in LAN-only mode with developer mode" if r.get("locked")
                                   else "The printer refused the command")
    return {"ok": True}


@app.post("/api/anycubic/ctl")
def anycubic_ctl(payload: dict = Body(...)):
    """Anycubic with ACE (through Home Assistant): {"printer", "action": pause|resume|stop|dry|dry_stop, "material"?}.
    Needs the advanced control option (and its password), like every command to a printer."""
    _adv_check()
    t = _printers.get(_pid(payload.get("printer") or ""))
    if not isinstance(t, anycubic.AnycubicThread):
        raise logic.InventoryError("Not an Anycubic printer")
    try:
        return t.control(str(payload.get("action") or ""), payload)
    except (ValueError, KeyError) as e:
        raise logic.InventoryError(str(e))


@app.post("/api/printer/move")
def printer_move(payload: dict = Body(...)):
    """Move an axis (advanced control): {"printer": id, "axis": "X" | "Y" | "Z" (default, the bed), "step": -10 | -1 | 1 | 10}
    (the bed: minus is up, as in Bambu Studio)."""
    t = _ctl_printer(payload)
    step, axis = payload.get("step"), payload.get("axis") or "Z"
    if step not in (-10, -1, 1, 10) or axis not in ("X", "Y", "Z"):
        raise logic.InventoryError("Invalid request")
    try:
        return _ctl_answer(t.move_axis(axis, float(step)))
    except ValueError as e:
        raise logic.InventoryError(str(e))


@app.post("/api/printer/home")
def printer_home(payload: dict = Body(...)):
    """Home all axes (advanced control): {"printer": id}."""
    t = _ctl_printer(payload)
    try:
        return _ctl_answer(t.go_home())
    except ValueError as e:
        raise logic.InventoryError(str(e))


# ------------------------------------------------------------ #169: own picture per printer
# The browser scales the picture down to card size (about 160 px) before upload, so only small files arrive here.
PIMG_DIR = bambu.IMAGE_DIR
_PIMG_TYPES = {b"RIFF": "image/webp", b"\x89PNG": "image/png", b"\xff\xd8\xff": "image/jpeg"}


def _pimg_path(pid: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", pid or ""):
        raise logic.InventoryError("Unknown printer")
    return PIMG_DIR / f"{pid}.img"


@app.get("/api/printer/{pid}/image")
def printer_image_get(pid: str):
    p = _pimg_path(pid)
    if not p.exists():
        return JSONResponse({"detail": "No picture"}, status_code=404)
    head = p.read_bytes()[:4]
    kind = next((v for k, v in _PIMG_TYPES.items() if head.startswith(k)), "application/octet-stream")
    return FileResponse(p, media_type=kind, headers={"Cache-Control": "private, max-age=31536000"})   # the URL carries ?v=<mtime>


@app.put("/api/printer/{pid}/image")
async def printer_image_put(pid: str, request: Request):
    if pid not in {p["id"] for p in bambu.public_config()["printers"]}:
        raise logic.InventoryError("Unknown printer")
    blob = await request.body()
    if not blob or not any(blob.startswith(k) for k in _PIMG_TYPES) or (blob.startswith(b"RIFF") and blob[8:12] != b"WEBP"):
        raise logic.InventoryError("Please choose a picture (PNG, JPEG or WebP)")
    if len(blob) > 512 * 1024:
        raise logic.InventoryError("The picture is too large")
    PIMG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = _pimg_path(pid).with_suffix(".tmp")
    tmp.write_bytes(blob)
    os.replace(tmp, _pimg_path(pid))
    broadcast({"type": "changed"})
    return {"ok": True, "image": bambu.image_version(pid)}


@app.delete("/api/printer/{pid}/image")
def printer_image_delete(pid: str):
    _pimg_path(pid).unlink(missing_ok=True)
    broadcast({"type": "changed"})
    return {"ok": True}


def _printer_card(pid: str, t) -> dict:
    head = {"id": pid, "printer_name": bambu.name_of(pid), "status": t.state.get("status", "off"), "detail": t.state.get("detail", ""),
            "image": bambu.image_version(pid), "brand": "anycubic" if (bambu.get(pid) or {}).get("type") == "anycubic" else "bambu",
            **({"ha_url": anycubic.ha_link(), "dry_left": getattr(t, "dry_left", None)} if (bambu.get(pid) or {}).get("type") == "anycubic" else {})}
    plug = ((_ha.state.get("plugs") if _ha else None) or {}).get(pid)
    if plug:        # its plug in Home Assistant: switchable also while the printer is off
        head["plug"] = plug
    if t.state.get("status") != "connected":
        return {**head, "connected": False}
    snap = t.snapshot()
    # refuses commands of others (Bambu's authorization control): said by the printer itself, or found out by a refusal
    head["locked"] = bool(t.state.get("locked")) or bambu.signed(snap.get("print") or {})
    pv = bambu.printer_view(snap, bambu.model_name(t._serial))
    pr = snap.get("print") or {}
    pv["messages"] = hms.decode(pr.get("hms"), pr.get("print_error"), t._serial, settings.lang(), bool(settings.load().get("hms_quiet")))
    ids = {n["filament_id"] for n in pv["mounted"] + pv["rack"] if n.get("filament_id")}
    if ids:
        with db.session() as conn:
            names = {}
            for fid in ids:
                r = conn.execute("SELECT l.name FROM products p JOIN lines l ON l.id = p.line_id WHERE p.material_id = ? LIMIT 1",
                                 (fid,)).fetchone()
                if r:
                    names[fid] = r["name"]
        for n in pv["mounted"] + pv["rack"]:
            fid = n.get("filament_id") or ""
            n["filament"] = names.get(fid) or bambu.generic_name(fid) or fid
    pv["model"] = pv.get("model") or bambu.model_name(t._serial)
    # #192: readable name, or the one given while it ran; "file" is what the printer reports (renaming is keyed by it)
    pv["file"] = pv.get("name") or ""
    pv["name"], pv["project"] = jobnames.shown(pv["file"]), jobnames.get(pv["file"]).get("project", "")
    # a finished or cancelled print stays on the printer until the next one starts; hide it after a while (Options ›
    # Printer › Show finished prints) or at once with its × until the next print. Its end counts, not the moment
    # someone looked: the time the print was booked (prints.ts), else when it was first seen like this.
    st = pv.get("state")
    if st in ("finish", "failed"):
        jb = bambu.job(snap)
        key = [st, jb["task"] or jb["name"], pv["file"]]       # not the shown name: renaming the job keeps the time
        with _job_done_lock:
            seen = _job_done.get(pid)
            if not seen or seen.get("key") != key:
                seen = _job_done[pid] = {"key": key, "since": _job_end(key[1]) or time.time(), "hidden": False}
                _job_done_save()
        hide_h = settings.load().get("job_done_h", 12)   # 0 = keep it until the next print
        pv["job_done_old"] = bool(seen.get("hidden")) or (bool(hide_h) and time.time() - float(seen.get("since") or 0) > hide_h * 3600)
    elif st in ("prepare", "slicing", "running", "pause") and pid in _job_done:   # the next print runs: forget the last one (not on a gap in the data)
        with _job_done_lock:
            _job_done.pop(pid, None)
            _job_done_save()
    return {**head, "connected": True, **pv}


def _job_end(task: str) -> float:
    """When the print with this task id ended: the time it was booked for the statistics (notices.Watcher books it
    when the printer reports the end, whether or not anyone looks at the card), 0 if unknown. Not for a print started
    on the printer without a job id ("local::<file>"): an earlier print of the same file would answer."""
    if not task or task.startswith("local::"):
        return 0
    try:
        with db.session() as conn:
            like = re.sub(r"([\\%_])", r"\\\1", task)      # booked as "<task>|<day>" or "<task>@<start>|<day>"
            r = conn.execute("SELECT ts FROM prints WHERE task LIKE ? ESCAPE '\\' OR task LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 1",
                             (like + "|%", like + "@%")).fetchone()
        t = time.mktime(time.strptime(r["ts"], "%Y-%m-%d %H:%M:%S")) if r and r["ts"] else 0
        return t if 0 < t <= time.time() else 0
    except (sqlite3.Error, ValueError, OverflowError):
        return 0


@app.post("/api/printer/{pid}/job_done/hide")
def printer_job_hide(pid: str):
    """The × on a finished or failed print in the printer card: hidden until the next print starts."""
    with _job_done_lock:
        seen = _job_done.get(pid)
        if not seen:
            raise logic.InventoryError("No finished print to hide")
        seen["hidden"] = True
        _job_done_save()
    broadcast({"type": "changed"})
    return {"ok": True}


@app.get("/api/printer")
def printer_status():
    """Printer cards: one entry per configured printer (details only while connected)."""
    return {"printers": [_printer_card(pid, t) for pid, t in list(_printers.items())]}


@app.get("/api/bambu/raw")
def bambu_raw(printer: str = ""):
    """A printer's full state as reported (for debugging)."""
    t = _printers.get(_pid(printer))
    return t.snapshot() if t else {}


@app.get("/api/layout")
def layout_get():
    st = settings.load()
    return {"cabinets": st["cabinets"], "reserves": st.get("reserves") or []}


@app.post("/api/slot_letters")
def slot_letters_set(payload: dict = Body(...)):
    """Switch the letters of the slot codes (a set like Ü/H/V, RE/B/F, RE/T/D or single letters): every slot is renamed, the spools and the history
    move along. A backup is made first. Printed labels show the old codes afterwards."""
    if "letters" in payload:        # each letter picked on its own
        try:
            new = settings.clean_slot_letters(payload["letters"])
        except ValueError as e:
            raise logic.InventoryError(str(e))
    else:
        new = settings.SLOT_LETTERS.get(str(payload.get("set") or ""))
    if not new:
        raise logic.InventoryError("Unknown letters")
    old = settings.slot_letters()
    if new == old:
        return {"ok": True, "renamed": 0, "slot_letters": old}
    if any(c["code"] == new["res"] for c in db.cabinets()):
        raise logic.InventoryError(f"Code “{new['res']}” is used for the reserves, please choose another one")
    pre = db.backup("before-layout-change")
    settings.store_slot_letters(new)
    try:
        with db.session() as conn:
            res = db.apply_layout(conn, db.cabinets(), db.reserves())
            if not res["ok"]:       # cannot happen (only names change), but never leave half of it
                conn.rollback()
                raise logic.InventoryError("The slot codes could not be changed")
    except Exception:
        settings.store_slot_letters(old)
        raise
    _audit_rename(res.pop("map", {}))
    broadcast({"type": "changed"})
    return {**res, "backup": pre.name, "slot_letters": new}


@app.post("/api/layout")
def layout_apply(payload: dict = Body(...)):
    settings.fix_slot_letters()     # from the first saved storage on, the letters stay (printed labels)
    # keys in use until now: a storage or reserve added while another is removed must not take over its key
    st = settings.load()
    with db.session() as conn:
        taken = {r[0] for r in conn.execute("SELECT DISTINCT cabinet FROM slots")}
    taken |= {c.get("key") for c in (st.get("cabinets") or []) + (st.get("reserves") or [])} | set(st.get("climate") or {})
    taken = {str(k) for k in taken if k}
    try:
        cabs = settings.clean_cabinets(payload.get("cabinets"), taken)
        # #174: reserves without storage unit (left out = keep the saved ones)
        resv = payload["reserves"] if "reserves" in payload else settings.load().get("reserves")
        # a reserve in a storage that is saved together with it: "tmp" stands for the key the storage has just got
        new = {str(c["tmp"]): k["key"] for c, k in zip(payload["cabinets"], cabs) if c.get("tmp") and not c.get("key")}
        if new and isinstance(resv, list):
            resv = [{**r, "cab": new.get(str(r.get("cab")), r.get("cab"))} if isinstance(r, dict) else r for r in resv]
        resv = settings.clean_reserves(resv, cabs, taken)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    if payload.get("check"):        # only what the change would do, for asking first; nothing is saved
        with db.session() as conn:
            res = _layout_check(conn, cabs, resv)
            conn.rollback()
        return res
    pre = db.backup("before-layout-change")
    with db.session(write=True) as conn:
        res = db.apply_layout(conn, cabs, resv)
        if not res["ok"]:
            conn.rollback()
            pre.unlink(missing_ok=True)
            pre.with_name(pre.stem + "-settings.json").unlink(missing_ok=True)
            return res
        settings.store_cabinets(cabs, resv)
    _audit_rename(res.pop("map", {}))
    broadcast({"type": "changed"})
    return {**res, "backup": pre.name, "cabinets": cabs, "reserves": resv}


def _layout_check(conn, cabs: list, resv: list) -> dict:
    """What saving this layout would do beyond the obvious (runs it, the caller rolls back): slot codes that change
    ("renamed", printed labels), slots kept free for a color that go ("kept"), colors lying more than once in a storage
    that no longer takes several per color ("dups"), spools of a material the storage no longer takes ("mats")."""
    old = {c["key"]: c for c in db.cabinets()}
    what = "l.name || ' ' || p.color_name"
    dups, mats = [], []
    for c in cabs:
        o = old.get(c["key"])
        if not o:
            continue
        if o.get("multi") and not c.get("multi"):
            dups += [{"cab": c["name"], "what": r[0], "n": r[1]} for r in conn.execute(
                f"SELECT {what}, COUNT(*) FROM spools s JOIN slots sl ON sl.id = s.slot_id JOIN products p ON p.id = s.product_id "
                "JOIN lines l ON l.id = p.line_id WHERE s.in_cabinet = 1 AND sl.kind = 'cabinet' AND sl.cabinet = ? "
                "GROUP BY s.product_id HAVING COUNT(*) > 1", (c["key"],))]
        if (o.get("mats") or []) != (c.get("mats") or []):
            n = sum(1 for r in conn.execute("SELECT l.name FROM spools s JOIN slots sl ON sl.id = s.slot_id JOIN products p ON p.id = s.product_id "
                                            "JOIN lines l ON l.id = p.line_id WHERE s.in_cabinet = 1 AND sl.kind = 'cabinet' AND sl.cabinet = ?", (c["key"],))
                    if db.takes(o, r[0]) and not db.takes(c, r[0]))
            if n:
                mats.append({"cab": c["name"], "n": n})
    locks = conn.execute("SELECT k.cabinet, k.row, k.pos, sl.id, COALESCE(l2.name || ' ' || p.color_name, l.name) FROM slot_locks k "
                         "JOIN slots sl ON sl.kind = 'cabinet' AND sl.cabinet = k.cabinet AND sl.row = k.row AND sl.pos = k.pos "
                         "LEFT JOIN products p ON p.id = k.product_id LEFT JOIN lines l2 ON l2.id = p.line_id "
                         "LEFT JOIN lines l ON l.id = k.line_id").fetchall()
    res = db.apply_layout(conn, cabs, resv)
    if not res["ok"]:
        return res
    have = {tuple(r) for r in conn.execute("SELECT cabinet, row, pos FROM slots WHERE kind = 'cabinet'")}
    kept = [{"slot": r[3], "what": r[4] or ""} for r in locks if (r[0], r[1], r[2]) not in have]
    return {"ok": True, "check": True, "renamed": sorted(res["map"].items()), "removed": res["removed"], "kept": kept, "dups": dups, "mats": mats}


@app.get("/api/insights")
def get_insights():
    with db.session() as conn:
        return insights.all_insights(conn)


@app.post("/api/shoplist")
def shoplist_toggle(payload: dict = Body(...)):
    """Put a color on the shopping list by hand or take it off again."""
    try:
        pid = int(payload.get("product_id"))
    except (TypeError, ValueError):
        raise logic.InventoryError("Color not found")
    with db.session() as conn:
        try:
            q = payload.get("qty")
            o = str(payload["order"])[:20] if payload.get("order") is not None else None   # #69: an ordered entry ("" = older ones)
            if "state" in payload or "refill" in payload:     # #58/#62: only status / refill of a listed color change
                r = payload.get("refill")
                insights.set_entry(pid, payload.get("state") if "state" in payload else None, bool(r) if r is not None else None, o)
                if o and payload.get("state") is not None and payload["state"] != "ordered":     # no order any more: its spools count for the color
                    conn.execute("UPDATE spools SET order_id = NULL WHERE order_id = ? AND product_id = ?", (o, pid))
            else:
                insights.toggle_noted(conn, pid, bool(payload.get("on", True)), int(q) if q is not None else None, o)
        except ValueError as e:
            raise logic.InventoryError(str(e))
        res = insights.all_insights(conn)
    broadcast({"type": "changed"})
    return res


@app.post("/api/orders")
def order_record(payload: dict = Body(...)):
    """#64: record a shop order for colors on the shopping list (prices, shipping, Bambu Lab credits)."""
    with db.session() as conn:
        try:
            order = insights.record_order(conn, payload.get("items") or [], payload.get("shipping"),
                                          payload.get("credits_used"), payload.get("credits_earned"))
        except ValueError as e:
            raise logic.InventoryError(str(e))
        res = insights.all_insights(conn)
    broadcast({"type": "changed"})
    return {**res, "order": order}


@app.post("/api/parcels")
def parcel_set(payload: dict = Body(...)):
    """#71: a parcel of an order: {"order": order id, "ids": product ids in it, "carrier", "tracking", "id": parcel to change}."""
    try:
        insights.set_parcel(payload.get("order") or "", payload.get("ids") or [], str(payload.get("carrier") or ""),
                            str(payload.get("tracking") or ""), str(payload["id"]) if payload.get("id") else None)
    except ValueError as e:
        raise logic.InventoryError(str(e))
    with db.session() as conn:
        res = insights.all_insights(conn)
    broadcast({"type": "changed"})
    return res


@app.post("/api/shoplist/order")
def shoplist_order(payload: dict = Body(...)):
    """#68: the order of the shopping list (dragged in "Record an order")."""
    insights.reorder(payload.get("ids") or [])
    with db.session() as conn:
        return insights.all_insights(conn)


@app.post("/api/orders/{oid}/again")
def order_again(oid: str):
    """#78: put a recorded order back on the shopping list."""
    with db.session() as conn:
        try:
            n = insights.order_again(conn, oid[:20])
        except ValueError as e:
            raise logic.InventoryError(str(e))
        res = insights.all_insights(conn)
    broadcast({"type": "changed"})
    return {**res, "added": n}


@app.post("/api/orders/other")
def order_other(payload: dict = Body(...)):
    """#171: record an order without filament (for the credits and the spending)."""
    try:
        o = insights.record_other(payload.get("name"), str(payload.get("date") or ""), payload.get("amount"), payload.get("shipping"),
                                  payload.get("credits_used"), payload.get("credits_earned"), str(payload.get("arrived") or ""))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return o


@app.post("/api/orders/{oid}/arrived")
def order_arrived(oid: str, payload: dict = Body(default={})):
    try:
        insights.order_arrived(oid[:20], str(payload.get("day") or "")[:10])
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return {"ok": True}


@app.patch("/api/orders/{oid}")
def order_edit(oid: str, payload: dict = Body(...)):
    """Correct a recorded order: {"date", "totals": [price of each line], "shipping", "credits_used", "credits_earned"}."""
    totals = payload.get("totals")
    with db.session() as conn:
        try:
            res = insights.edit_order(conn, oid[:20], payload.get("date"), totals if isinstance(totals, list) else None, payload.get("shipping"),
                                      payload.get("credits_used"), payload.get("credits_earned"))
        except ValueError as e:
            raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return res


@app.delete("/api/orders/{oid}")
def order_delete(oid: str, keep: bool = False):
    """Remove a recorded order; keep: what is still on the way goes back on the shopping list as not ordered."""
    with db.session() as conn:
        try:
            n = insights.delete_order(conn, oid[:20], keep)
        except ValueError as e:
            raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return {"ok": True, "open": n}


@app.get("/api/spending")
def spending_get(frm: str = Query("", alias="from"), to: str = ""):
    """#77: spending per month and line, credits saved (#86: in a time range)."""
    with db.session() as conn:
        return insights.spending(conn, frm, to)


@app.get("/api/orders")
def orders_get():
    if insights.book_credits():
        broadcast({"type": "changed"})
    with db.session() as conn:
        # newest first by their date (an older one can be added later)
        orders = sorted(reversed(settings.load().get("orders") or []), key=lambda o: str(o.get("date") or ""), reverse=True)
        return {"orders": orders, **insights.credits_view(conn)}


@app.post("/api/credits")
def credits_reconcile(payload: dict = Body(...)):
    """Compare the credits with Bambu Lab's page: available, pending and redeemed as shown there."""
    try:
        with db.session() as conn:
            res = insights.reconcile_credits(conn, payload.get("available"), payload.get("pending"), payload.get("redeemed"))
    except ValueError as e:
        raise logic.InventoryError(str(e))
    broadcast({"type": "changed"})
    return res


@app.post("/api/minstock")
def min_stock(payload: dict = Body(...)):
    """Set the minimum stock of a color: {"product_id": id, "n": spools (0 = none)}."""
    try:
        pid, n = int(payload.get("product_id")), int(payload.get("n") or 0)
    except (TypeError, ValueError):
        raise logic.InventoryError("Color not found")
    with db.session() as conn:
        try:
            insights.set_min_stock(conn, pid, max(0, n))
        except ValueError as e:
            raise logic.InventoryError(str(e))
        res = insights.all_insights(conn)
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/{spool_id}/container")
def spool_container(spool_id: int, payload: dict = Body(...)):
    """B: the can, box or vacuum bag a spool lies in ("" = open). Its storage slot stays."""
    cid = str(payload.get("container") or "")
    if cid and cid not in {c["id"] for c in settings.load().get("containers") or []}:
        raise logic.InventoryError("Container not found")
    with db.session() as conn:
        if not conn.execute("UPDATE spools SET container = ? WHERE id = ?", (cid or None, spool_id)).rowcount:
            raise logic.InventoryError("Spool not found")
        name = next((c.get("name") or c["kind"] for c in settings.load().get("containers") or [] if c["id"] == cid), "")
        logic.log(conn, spool_id, "container", name or "open")
        sp = logic.get_spool(conn, spool_id)
    broadcast({"type": "changed"})
    return sp


@app.post("/api/spools/{spool_id}/dryer")
def spool_dryer(spool_id: int, payload: dict = Body(...)):
    """F: the spool goes into the filament dryer for so many hours (0 = taken out early). No device is controlled:
    PixxelSpool only keeps the time and marks the spool as dried when it is over."""
    try:
        hours = float(str(payload.get("hours") or 0).replace(",", "."))
    except ValueError:
        raise logic.InventoryError("Please enter the hours")
    if not 0 <= hours <= 48:
        raise logic.InventoryError("Please enter 0 to 48 hours")     # OPT-13: say the limit
    from datetime import datetime, timedelta
    until = (datetime.now() + timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S") if hours else None
    with db.session() as conn:
        if not conn.execute("UPDATE spools SET dryer_until = ? WHERE id = ?", (until, spool_id)).rowcount:
            raise logic.InventoryError("Spool not found")
        logic.log(conn, spool_id, "dryer", f"{hours:g} h" if hours else "stopped")
        sp = logic.get_spool(conn, spool_id)
    broadcast({"type": "changed"})
    return sp


@app.post("/api/containers/{cid}/checked")
def container_checked(cid: str):
    """E: the desiccant of these cans or boxes was checked or renewed today."""
    from datetime import date
    conts = settings.load().get("containers") or []
    if not any(c["id"] == cid for c in conts):
        raise logic.InventoryError("Container not found")
    settings.save({"containers": [{**c, "checked_at": date.today().isoformat()} if c["id"] == cid else c for c in conts]})
    broadcast({"type": "changed"})
    return {"ok": True}


@app.post("/api/spools/{spool_id}/dried")
def dried(spool_id: int):
    with db.session() as conn:
        if not conn.execute("UPDATE spools SET dried_at = date('now','localtime') WHERE id = ?", (spool_id,)).rowcount:
            raise logic.InventoryError("Spool not found")
        logic.log(conn, spool_id, "dried", "")
        sp = logic.get_spool(conn, spool_id)
    broadcast({"type": "changed"})
    return sp


@app.post("/api/ams/adopt")
def ams_adopt(payload: dict = Body(...)):
    trays = _ams_view()
    tray = next((t for t in trays if t.get("entity") == payload.get("entity")
                 and (not payload.get("printer") or t["printer"] == payload["printer"])), None)
    if tray is None:
        raise logic.InventoryError("AMS slot not found")
    pid = payload.get("product_id")
    with db.session() as conn:
        fo = payload.get("from_order")      # the answer to "did it come with your order?", missing when no order is open
        sp = logic.adopt_ams(conn, tray, int(pid) if pid else None, fo if isinstance(fo, bool) else None, _order_arg(payload))
    broadcast({"type": "changed"})
    return sp


@app.post("/api/ams/skip")
def ams_skip(payload: dict = Body(...)):
    """DRU-9: "Not now" in the dialog "New spool detected": the server remembers it for this Bambu tag, so no device
    asks again (also after a restart). Adding the spool by hand or scanning it still works."""
    uuid = str(payload.get("tray_uuid") or "").strip()
    if not re.fullmatch(r"[0-9A-Fa-f]{8,64}", uuid):
        raise logic.InventoryError("AMS slot not found")
    notices.remember("newspool", f"newspool-skip:{uuid}", "New spool detected", [])
    broadcast({"type": "changed"})
    return {"ok": True}


@app.get("/api/ams/assign")
def ams_assign_list(entity: str, printer: str = ""):
    """Spools from storage to choose from for an AMS slot without a Bambu tag."""
    tray = next((t for t in _ams_view() if t.get("entity") == entity and (not printer or t["printer"] == printer)), None)
    if tray is None:
        raise logic.InventoryError("AMS slot not found")
    # refilled during a print: the AMS reads the chip only later, so a Bambu spool from the reserve is the likely one
    pid = tray.get("printer") or "p1"
    printing = _direct(pid) and ((_printers[pid].state.get("job") or {}).get("state") or "") in ACTIVE_JOB
    with db.session() as conn:
        return {"tray": tray, "printing": bool(printing), "spools": logic.assign_candidates(conn, tray, refill=bool(printing))}


@app.post("/api/ams/assign")
def ams_assign(payload: dict = Body(...)):
    tray = next((t for t in _ams_view() if t.get("entity") == payload.get("entity")
                 and (not payload.get("printer") or t["printer"] == payload["printer"])), None)
    if tray is None:
        raise logic.InventoryError("AMS slot not found")
    with db.session() as conn:
        sp = logic.assign_ams(conn, tray, int(payload.get("spool_id") or 0))
    broadcast({"type": "changed"})
    _send_slot(tray)
    return sp


@app.post("/api/spools/{spool_id}/unassign")
def ams_unassign(spool_id: int):
    with db.session() as conn:
        sp = logic.unassign_ams(conn, spool_id)
    broadcast({"type": "changed"})
    return {"spool": sp}


@app.get("/api/ams/candidates")
def ams_candidates(entity: str, printer: str = ""):
    """Colors to choose from when an AMS spool's color is not in the catalog."""
    tray = next((t for t in _ams_view() if t.get("entity") == entity and (not printer or t["printer"] == printer)), None)
    if tray is None:
        raise logic.InventoryError("AMS slot not found")
    with db.session() as conn:
        return {"tray": tray, "candidates": logic.ams_candidates(conn, tray)}


@app.post("/api/spools/{spool_id}/swapwith")
def swap_with(spool_id: int, body: dict):
    other = body.get("other")
    if not isinstance(other, int) or isinstance(other, bool):       # a spool id, not true or 1.7
        raise logic.InventoryError("Invalid request")
    un = _unlock_arg(body)
    with db.session(write=True) as conn:
        if un:
            logic.lock_slots(conn, un, None)
        res = logic.swap_spools(conn, spool_id, other, bool(body.get("force")))
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/{spool_id}/swap")
def swap(spool_id: int):
    with db.session(write=True) as conn:
        res = logic.swap_with_cabinet(conn, spool_id)
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/{spool_id}/reserve")
def reserve(spool_id: int):
    with db.session(write=True) as conn:
        res = logic.to_reserve(conn, spool_id)
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/{spool_id}/live")
def live(spool_id: int):
    with db.session(write=True) as conn:
        res = logic.to_live(conn, spool_id)
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/{spool_id}/linktag")
def link_tag(spool_id: int, payload: dict = Body(default={})):
    """With "tag": link this sticker. Without: the next sticker placed within 90 s belongs to the spool."""
    import time as _t
    with db.session() as conn:
        if payload.get("tag"):
            sp = logic.link_plain(conn, spool_id, payload["tag"])
            broadcast({"type": "changed"})
            return {"spool": sp}
        sp = logic.get_spool(conn, spool_id)
        if sp["tray_uid"]:
            raise logic.InventoryError("This spool already has a tag")
    _link_next.update(spool_id=spool_id, until=_t.time() + 90)
    return {"waiting": True, "seconds": 90}


@app.post("/api/linktag/cancel")
def link_tag_cancel():
    _link_next.update(spool_id=None, until=0.0)
    return {"ok": True}


@app.post("/api/spools/{spool_id}/notmine")
def not_mine(spool_id: int, payload: dict = Body(...)):
    """EIN-10: a scan linked the tag to this unscanned spool, but it is a new one: unlinked again, the scanned spool
    is stored as new ({"tag"}: the tag of the scan). Returns the new spool."""
    try:
        tag = _client_tag(payload.get("tag"))
    except ValueError:
        raise logic.InventoryError("Invalid request")
    with db.session(write=True) as conn:
        sp = logic.unlink_new(conn, spool_id, tag)
    broadcast({"type": "changed"})
    return sp


@app.post("/api/spools/{spool_id}/unlinktag")
def unlink_tag(spool_id: int):
    with db.session() as conn:
        sp = logic.unlink_plain(conn, spool_id)
    broadcast({"type": "changed"})
    return {"spool": sp}


@app.post("/api/spools/bulk")
def spools_bulk(payload: dict = Body(...)):
    ids = payload.get("ids") or []
    if not isinstance(ids, list) or not ids:
        raise logic.InventoryError("No spools selected")
    if not all(isinstance(i, int) and not isinstance(i, bool) for i in ids):     # spool ids, not 1.5 or true
        raise logic.InventoryError("Invalid request")
    if payload.get("action") == "delete":
        db.backup("before-delete", series=False)      # several spools at once: always a fresh backup
    global _bulk_undo
    with db.session(write=True) as conn:
        res = logic.bulk(conn, ids, str(payload.get("action") or ""), payload.get("price"))
    # the undo data stays on the server; the page only gets a token for the "Rückgängig" button
    undo = res.pop("undo", None)
    _bulk_undo = {"token": secrets.token_hex(8), "ts": time.time(), **undo} if undo else None
    res["undo_token"] = _bulk_undo["token"] if _bulk_undo else None
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/moves")
def spools_moves(payload: dict = Body(...)):
    """Several moves in one go and in this order, e.g. "All done" after tidying up: {"moves": [{"id", "slot_id"}]}
    ({"id", "reserve": true}: into the reserve; {"id", "hold": true}: held in the hand, no slot until its next move;
    "manual": true with a slot: put there on purpose, as for one move). All or none: when one cannot be made, the others are undone as well. One backup before, one refresh after.
    A plan made earlier may name spools used up or deleted since: they are left out, never brought back ("skipped")."""
    items = payload.get("moves")
    if not isinstance(items, list) or not items or len(items) > 5000 \
            or not all(isinstance(x, dict) and isinstance(x.get("id"), int) and not isinstance(x.get("id"), bool)
                       and ("slot_id" in x or x.get("reserve") is True or x.get("hold") is True) for x in items):
        raise logic.InventoryError("Invalid request")
    db.backup("before-tidy", series=False)
    skipped = set()
    with db.session(write=True) as conn:
        for x in items:         # {"id", "reserve": true}: into the reserve of its storage (tidying up: emptied first)
            sid = x["id"]
            row = conn.execute("SELECT status FROM spools WHERE id = ?", (sid,)).fetchone()
            if row is None or row["status"] == "empty":
                skipped.add(sid)
            elif x.get("hold") is True:
                logic.lift(conn, sid)
            elif x.get("reserve") is True:
                logic.to_reserve(conn, sid)
            else:
                logic.move(conn, sid, str(x["slot_id"]), x.get("manual") is True)
    broadcast({"type": "changed"})
    return {"ok": True, "count": len(items), "skipped": len(skipped)}


_bulk_undo: Optional[dict] = None
UNDO_SECONDS = 600


@app.post("/api/spools/bulk/undo")
def spools_bulk_undo(payload: dict = Body(...)):
    global _bulk_undo
    u = _bulk_undo
    if not u or payload.get("token") != u["token"] or time.time() - u["ts"] > UNDO_SECONDS:
        raise logic.InventoryError("Nothing left to undo")
    with db.session(write=True) as conn:
        res = logic.bulk_undo(conn, u)
    _bulk_undo = None
    broadcast({"type": "changed"})
    return res


@app.post("/api/spools/manual")
def add_manual(payload: dict = Body(...)):
    with db.session(write=True) as conn:
        fo = payload.get("from_order")
        sp = logic.add_manual(conn, int(payload["product_id"]), bool(payload.get("reserve")), brands._price(payload.get("price")),
                              fo if isinstance(fo, bool) else None, _order_arg(payload))
    broadcast({"type": "changed"})
    return sp
