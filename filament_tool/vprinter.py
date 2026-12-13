"""Virtual printer (prototype): PixxelSpool shows up in Bambu Studio's device list like a printer in LAN mode. A file
sent to it ("Send" or "Print") is not printed: it goes into the print archive and the print queue.

What a printer in LAN mode offers, and so this does too:
- an announcement in the home network (UDP broadcast to port 2021), so the slicer lists it;
- MQTT over TLS on port 8883 (user "bblp", the access code as password): the slicer asks for the state and the
  versions and sends its commands; the state of a real printer of the same model is mirrored (AMS, nozzles, equipment; never its job), always idle;
- FTP with implicit TLS on port 990: the slicer uploads the sliced file (.gcode.3mf).
The slicer only trusts printer certificates of the CAs in its own certificate file: the CA made here has to be added
to it once (its file "printer.cer"). Everything received is logged, to see what a slicer version expects.
"""
from __future__ import annotations

import asyncio
import datetime
import errno
import ipaddress
import json
import logging
import os
import re
import secrets
import socket
import ssl
import tempfile
import threading
import time
from pathlib import Path
from typing import Optional

from . import db

log = logging.getLogger("vprinter")
DIR = db.DATA_DIR / "vprinter"
CONF = DIR / "vprinter.json"
MQTT_PORT, FTP_PORT, SSDP_PORT = 8883, 990, 2021
MAX_UPLOAD = 1024 ** 3
_BAD, _BIG = "bad packet length", "file too large"      # log only
# model code the slicer knows (its printers/<code>.json) -> serial prefix of that model (bambu.MODELS)
MODELS = {"N2S": ("A1", "039"), "N1": ("A1 mini", "030"), "C11": ("P1P", "01S"), "C12": ("P1S", "01P"), "N7": ("P2S", "22E"),
          "BL-P001": ("X1 Carbon", "00M"), "BL-P002": ("X1", "00W"), "C13": ("X1E", "03W"), "O1D": ("H2D", "094"),
          "O1C2": ("H2C", "31B"), "O1S": ("H2S", "093"), "O1E": ("H2D Pro", "239"), "N10": ("H3C", "32X"),
          "N11": ("P3C", "331"), "N6": ("X2D", "20P"), "N9": ("A2L", "26A")}
RENAMED = {"O1C": "O1C2"}     # the code the slicer's printer profile has now (with the older one it warns of another printer type)

# the name in the slicer's device list, in the language of PixxelSpool (one typed in the options wins)
NAMES = {"de": "PS: Warteschlange", "en": "PS: Queue", "es": "PS: Cola", "fr": "PS: File d'attente", "nl": "PS: Wachtrij"}
OLD_NAMES = {"PixxelSpool"} | set(NAMES.values())     # the defaults so far: they follow the language

# fields of the real printer that are not mirrored: its job, camera, network and errors
_NOT_MIRRORED = {"ipcam", "net", "xcam", "hms", "print_error", "job_id", "task_id", "subtask_id", "project_id", "profile_id",
                 "job_attr", "gcode_start_time", "mc_print_line_number", "s_obj", "stg", "percent", "remain_time", "layer_num",
                 "total_layer_num", "subtask_name", "gcode_file", "mc_percent", "mc_remaining_time", "prepare_per",
                 "upload", "sequence_id", "command", "msg", "plate_idx", "mess_production_state", "online", "sdcard_state",
                 "job", "file", "mapping", "plate_id", "plate_cnt", "lan_task_id", "batch_id", "canvas_id", "design_id",
                 "model_id", "fail_reason", "mc_print_error_code", "err", "err2", "mc_err", "ap_err", "queue", "queue_est",
                 "queue_sts", "queue_total", "stg_cd", "mc_action", "mc_stage", "2D", "3D"}

_state = {"running": False, "clients": 0, "last": None, "error": "", "events": [], "refused": None}
_loop: Optional[asyncio.AbstractEventLoop] = None
_thread: Optional[threading.Thread] = None
_lock = threading.Lock()
on_file = None        # set by main: on_file(path, name, plate) – a received print file


def _event(text: str) -> None:
    log.info(text)
    _state["events"] = (_state["events"] + [f"{time.strftime('%H:%M:%S')} {text}"])[-40:]


def _cert_refused(peer: str) -> None:
    """The slicer does not trust the virtual printer: remember it for the options and tell once a day."""
    first = not _state.get("refused")
    _state["refused"] = {"at": time.strftime("%Y-%m-%d %H:%M:%S"), "peer": peer}
    if first:
        _event(f"MQTT from {peer}: Bambu Studio does not know the certificate")
    try:
        from . import notices
        notices.add("print", f"vprinter-cert:{time.strftime('%Y-%m-%d')}",
                    "Bambu Studio does not trust the virtual printer – add its certificate again (an update of Bambu Studio removes it)",
                    None, "warn", "opt:vpopt")
    except Exception:
        log.exception("notice")


# ------------------------------------------------------------------ settings

def load() -> dict:
    try:
        c = json.loads(CONF.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        c = {}
    return c if isinstance(c, dict) else {}


def base_name(c: dict) -> str:
    from . import settings
    n = str(c.get("name") or "")
    return n if n and n not in OLD_NAMES else NAMES.get(settings.load().get("lang") or "en", NAMES["en"])


def _codes(c: dict) -> list:
    """The models to show up as: one virtual printer per model of the printers set up (the slicer sends a file only
    to a printer of the model it was sliced for), else the model chosen in the options."""
    from . import bambu
    by_name = {v[0]: k for k, v in MODELS.items()}
    out = []
    for p in bambu.printers():
        code = by_name.get(bambu.model_name(p.get("serial") or ""))
        if code and code not in out:
            out.append(code)
    return out or [c.get("model") if c.get("model") in MODELS else "N2S"]


def devices(c: dict) -> list:
    """[{code, model, serial, name}] – what the slicer lists. All at this address, with the same access code."""
    codes, base = _codes(c), base_name(c)
    ser = c.get("serials") or {}
    return [{"code": k, "model": MODELS[k][0], "serial": ser.get(k, ""),
             "name": (base if len(codes) == 1 else f"{base} {MODELS[k][0]}")[:40]} for k in codes]


def save(payload: dict) -> dict:
    c = load()
    if "on" in payload:
        c["on"] = bool(payload["on"])
    if payload.get("model") in MODELS:
        c["model"] = payload["model"]
    c["model"] = RENAMED.get(c.get("model"), c.get("model"))
    for old, new in RENAMED.items():         # the same serial (already added in the slicer) under the new code
        if old in (c.get("serials") or {}) and new not in c["serials"]:
            c["serials"][new] = c["serials"].pop(old)
    if isinstance(payload.get("name"), str):
        n = payload["name"].strip()[:32]
        c["name"] = "" if not n or n in OLD_NAMES else n         # empty: follow the language
    c.setdefault("model", "N2S")
    ser = c.setdefault("serials", {})
    if c.get("serial") and c["model"] not in ser:         # the one serial of before stays with its model (already added in the slicer)
        ser[c["model"]] = c["serial"]
    for k in _codes(c):
        if not ser.get(k):
            ser[k] = MODELS[k][1] + "00" + "".join(secrets.choice("0123456789") for _ in range(10))
    c["serial"] = ser[_codes(c)[0]]
    if not re.fullmatch(r"\d{8}", str(c.get("code") or "")):
        c["code"] = "".join(secrets.choice("0123456789") for _ in range(8))
    DIR.mkdir(parents=True, exist_ok=True)
    tmp = CONF.with_suffix(".tmp")
    tmp.write_text(json.dumps(c), encoding="utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(CONF)
    return c


def public() -> dict:
    c = load()
    return {"on": bool(c.get("on")), "name": base_name(c), "name_own": bool(c.get("name")) and c.get("name") not in OLD_NAMES,
            "model": c.get("model") or "N2S", "models": {k: v[0] for k, v in MODELS.items()}, "devices": devices(c),
            "serial": c.get("serial") or "", "code": c.get("code") or "",
            "ip": local_ip(), "running": _state["running"], "clients": _state["clients"], "last": _state["last"],
            "error": _state["error"], "refused": _state.get("refused"), "events": _state["events"][-15:],
            "asks": _state.get("asks", 0), "original": original()}


def local_ip() -> str:
    """The address the printers (and the slicer) reach this server at."""
    from . import bambu
    target = next((p["ip"] for p in bambu.printers() if p.get("ip") and not str(p["ip"]).startswith("127.")), None) or "192.0.2.1"
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect((target, 9))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


# ------------------------------------------------------------------ certificates

def _certs(serial: str, ip: str, others: tuple = ()) -> tuple:
    """(CA pem path, server cert chain path, key path): a CA of its own (kept), a server certificate for this serial
    (with the serials of the other virtual printers at this address as further names)."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    DIR.mkdir(parents=True, exist_ok=True)
    ca_crt, ca_key, crt, key = DIR / "ca.pem", DIR / "ca.key", DIR / f"server-{serial}.pem", DIR / f"server-{serial}.key"
    names = [serial] + sorted(set(others) - {serial})
    now = datetime.datetime.now(datetime.timezone.utc)
    pem = serialization.Encoding.PEM
    nokey = lambda k: k.private_bytes(pem, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption())
    if not (ca_crt.exists() and ca_key.exists()):
        k = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        name = x509.Name([x509.NameAttribute(NameOID.ORGANIZATION_NAME, "PixxelSpool"),
                          x509.NameAttribute(NameOID.COMMON_NAME, "PixxelSpool virtual printer CA")])
        c = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(k.public_key())
             .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
             .not_valid_after(now + datetime.timedelta(days=3650 * 3))
             .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
             .add_extension(x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True, content_commitment=False,
                                          key_encipherment=False, data_encipherment=False, key_agreement=False,
                                          encipher_only=False, decipher_only=False), critical=True)
             .add_extension(x509.SubjectKeyIdentifier.from_public_key(k.public_key()), critical=False)
             .sign(k, hashes.SHA256()))
        _write(ca_key, nokey(k), 0o600)
        _write(ca_crt, c.public_bytes(pem))
    ca = x509.load_pem_x509_certificate(ca_crt.read_bytes())
    cak = serialization.load_pem_private_key(ca_key.read_bytes(), None)
    fresh = False
    try:
        cur = x509.load_pem_x509_certificate(crt.read_bytes())
        cn = cur.subject.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value
        ips = cur.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)
        dns = cur.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.DNSName)
        fresh = cn == serial and ipaddress.ip_address(ip) in ips and set(dns) == set(names) and cur.issuer == ca.subject and key.exists()
    except Exception:
        fresh = False
    if not fresh:
        k = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        c = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, serial)]))
             .issuer_name(ca.subject).public_key(k.public_key()).serial_number(x509.random_serial_number())
             .not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=3650))
             .add_extension(x509.SubjectAlternativeName([x509.DNSName(n) for n in names] + [x509.IPAddress(ipaddress.ip_address(ip))]), critical=False)
             .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
             .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
             .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(cak.public_key()), critical=False)
             .sign(cak, hashes.SHA256()))
        _write(key, nokey(k), 0o600)
        _write(crt, c.public_bytes(pem) + ca.public_bytes(pem))
    return ca_crt, crt, key


def _write(p: Path, data: bytes, mode: int = 0o644) -> None:
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_bytes(data)
    os.chmod(tmp, mode)
    tmp.replace(p)


ORIGINAL = DIR / "printer-original.cer"


def keep_original(raw: bytes) -> None:
    """The slicer's printer.cer before ours went in (only its own certificates: a file with ours in it is not kept)."""
    if len(raw) > 1024 * 1024 or b"-----BEGIN CERTIFICATE-----" not in raw:
        raise ValueError("This is not Bambu Studio's printer.cer.")
    norm = lambda b: re.sub(rb"\s+", b"", b)
    if norm(ca_pem().strip()) in norm(raw):
        return
    _write(ORIGINAL, raw)


def original() -> Optional[dict]:
    try:
        st = ORIGINAL.stat()
    except OSError:
        return None
    return {"at": time.strftime("%Y-%m-%d", time.localtime(st.st_mtime)), "kb": max(1, st.st_size // 1024)}


def ca_pem() -> bytes:
    c = load()
    if not c.get("serial"):
        c = save({})
    return _certs(c["serial"], local_ip())[0].read_bytes()


def _contexts(devs: list, ip: str) -> dict:
    """serial -> TLS context with its certificate. The slicer names the printer it means (SNI): the first context
    switches to that one's; without a name it keeps the first (its certificate names all serials anyway)."""
    out = {}
    for d in devs:
        _, crt, key = _certs(d["serial"], ip, tuple(x["serial"] for x in devs))
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(str(crt), str(key))
        # no TLS 1.3 session tickets: the slicer never reads them on the upload connection, so it closes that with a
        # reset, and Linux then drops the end of the file that was not read yet
        ctx.num_tickets = 0
        out[d["serial"]] = ctx
    first = out[devs[0]["serial"]]

    def pick(sslobj, name, _ctx):
        if name:
            _state["sni"] = name
            if name in out and out[name] is not first:
                sslobj.context = out[name]
    first.sni_callback = pick
    return out


# ------------------------------------------------------------------ start / stop

def start() -> None:
    """Start the services if switched on (again after a change)."""
    global _thread
    with _lock:            # one start at a time (start-up and a change in the options may come together)
        _stop()
        c = load()
        if not c.get("on"):
            return
        c = save({})
        _state.update(running=False, error="", clients=0)
        ready = threading.Event()
        _thread = threading.Thread(target=_run, args=(c, ready), daemon=True, name="vprinter")
        _thread.start()
        ready.wait(40)     # until it listens (or gave up), so a stop right after finds its loop


def stop() -> None:
    with _lock:
        _stop()


def _stop() -> None:
    global _loop, _thread
    lp, th = _loop, _thread
    if lp:
        try:
            lp.call_soon_threadsafe(lp.stop)
        except RuntimeError:       # already closed
            pass
    if th:
        th.join(timeout=10)
    _loop, _thread = None, None
    _state["running"] = False


def _run(c: dict, ready: threading.Event) -> None:
    global _loop
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    servers = []
    try:
        ip = local_ip()
        devs = [d for d in devices(c) if d["serial"]]
        ctxs = _contexts(devs, ip)
        srv = _Printer(c, ip, ctxs[devs[0]["serial"]], devs)
        servers.append(loop.run_until_complete(_listen(srv.mqtt_tls, MQTT_PORT)))     # TLS by hand: see mqtt_tls
        servers.append(loop.run_until_complete(_listen(srv.ftp, FTP_PORT, srv.ctx)))
        for port in (3000, 3002):        # bind handshake of newer slicers: only logged for now
            try:
                servers.append(loop.run_until_complete(_listen(srv.probe(port), port)))
            except OSError as e:
                _event(f"port {port} not open: {e}")
        loop.create_task(srv.announce())
        loop.create_task(srv.push_loop())
        _state["running"] = True
        _event("virtual printer " + ", ".join(f"{d['name']} ({d['model']})" for d in devs) + f" on {ip}")
        _loop = loop
        ready.set()
        loop.run_forever()
    except Exception as e:      # a port in use, no certificate …
        port = next((p for p in (MQTT_PORT, FTP_PORT) if f"', {p})" in str(e)), None)
        _state["error"] = f"port:{port}" if isinstance(e, OSError) and e.errno == errno.EADDRINUSE and port else str(e)
        _event(f"not started: {e}")
    finally:
        ready.set()
        _state["running"] = False
        for sv in servers:
            sv.close()
        try:
            for t in asyncio.all_tasks(loop):
                t.cancel()
            loop.run_until_complete(asyncio.sleep(0))
            loop.close()
        except Exception:
            pass


async def _listen(handler, port: int, ctx=None):
    """A port that was just given up (a restart) may still be in use for a few seconds: try again for a while."""
    for i in range(15):
        try:
            return await asyncio.start_server(handler, "0.0.0.0", port, ssl=ctx)
        except OSError as e:
            if e.errno != errno.EADDRINUSE or i == 14:
                raise
            await asyncio.sleep(1)


# ------------------------------------------------------------------ the printer

def nozzle_mapping(cmd: dict, seq) -> dict:
    """The answer to the slicer's "which nozzle prints which filament": only for its send dialog (the queue maps the
    filaments itself when the print starts). Version 1 asks per group of filaments ({id, ext: 1 right / 2 left}),
    version 0 per filament ({id: filament + 1, direction: 1 left / 2 right, nozzle_d, nozzle_v}) with the nozzles there
    ({pos: 0 right, 1 left, 16+ the rack, nozzle_d, nozzle_v}). The answer: a list, the position of the nozzle for each."""
    out = {"command": "get_auto_nozzle_mapping", "sequence_id": seq, "result": "success", "reason": "", "errno": 0, "type": "auto"}
    if cmd.get("version") == 1 or "group_info" in cmd:
        groups = [g for g in cmd.get("group_info") or [] if isinstance(g, dict) and isinstance(g.get("id"), int)]
        mapping = [0] * (max((g["id"] for g in groups), default=-1) + 1)
        for g in groups:
            mapping[g["id"]] = 1 if g.get("ext") == 2 else 0
        return {**out, "version": 1, "mapping": mapping}
    fils = [f for f in cmd.get("fila_info") or [] if isinstance(f, dict) and isinstance(f.get("id"), int) and f["id"] > 0]
    nozzles = [n for n in cmd.get("nozzle_info") or [] if isinstance(n, dict) and isinstance(n.get("pos"), int)]
    same = lambda n, f: (str(n.get("nozzle_d")) == str(f.get("nozzle_d"))
                         and (not f.get("nozzle_v") or n.get("nozzle_v") == f.get("nozzle_v")))
    mapping = [0] * max((f["id"] for f in fils), default=0)
    for f in fils:
        if f.get("direction") == 1:
            pos = 1
        else:       # right: its own nozzle when it fits, else a fitting one from the rack
            pos = next((n["pos"] for n in sorted(nozzles, key=lambda n: n["pos"]) if n["pos"] != 1 and same(n, f)), 0)
        mapping[f["id"] - 1] = pos
    return {**out, "version": 0, "mapping": mapping}


class _Printer:
    def __init__(self, c: dict, ip: str, ctx: ssl.SSLContext, devs: list):
        self.c, self.ip, self.ctx, self.devs = c, ip, ctx, devs
        self.by_sn = {d["serial"]: d for d in devs}
        self.sn = devs[0]["serial"]       # the first: for a connection that has not named its printer yet
        self.conn_sn: dict = {}           # writer -> the serial its slicer subscribed to
        self.clients: list = []        # (writer, mqtt level)
        self.pending: dict = {}        # file name -> plate from the print command
        self._done: dict = {}          # file name -> received file, until it goes into the queue

    # --- announcement (what the slicer's device list shows)
    async def announce(self) -> None:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        msgs = [("NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nServer: UPnP/1.0\r\n"
                 f"Location: {self.ip}\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nUSN: {d['serial']}\r\n"
                 "Cache-Control: max-age=1800\r\n"
                 f"DevModel.bambu.com: {d['code']}\r\nDevName.bambu.com: {d['name']}\r\n"
                 "DevSignal.bambu.com: -40\r\nDevConnect.bambu.com: lan\r\nDevBind.bambu.com: free\r\n"
                 "Devseclink.bambu.com: secure\r\nDevVersion.bambu.com: 01.04.00.00\r\nDevCap.bambu.com: 1\r\n\r\n").encode()
                for d in self.devs]
        while True:
            for msg in msgs:
                for dst in (("255.255.255.255", SSDP_PORT), ("239.255.255.250", 1990)):
                    try:
                        s.sendto(msg, dst)
                    except OSError:
                        pass
            await asyncio.sleep(5)

    # --- state the slicer asks for
    def status(self, full: bool = True, sn: str = "") -> dict:
        from . import main
        model = (self.by_sn.get(sn) or self.devs[0])["model"]
        base = {}
        for pid, t in list(main._printers.items()):
            if main.bambu.model_name((main.bambu.get(pid) or {}).get("serial") or "") == model:
                base = (t.snapshot().get("print") or {}) if t else {}
                break
        # everything the real printer reports (newer models describe their AMS, nozzles and extruders in many fields),
        # but never its job, camera or network, and always idle and cold (below)
        p = {k: v for k, v in base.items() if k not in _NOT_MIRRORED}
        if isinstance(p.get("device"), dict):
            dev = {k: v for k, v in p["device"].items() if k not in ("cam", "ctc")}
            if isinstance(dev.get("extruder"), dict) and isinstance(dev["extruder"].get("info"), list):
                dev["extruder"] = {**dev["extruder"], "info": [
                    {**e, **{k: 0 for k in ("htar", "spd") if k in e}, **({"temp": 25} if "temp" in e else {})}
                    if isinstance(e, dict) else e for e in dev["extruder"]["info"]]}
            if isinstance(dev.get("bed"), dict) and isinstance(dev["bed"].get("info"), dict):
                dev["bed"] = {**dev["bed"], "info": {**dev["bed"]["info"], "temp": 25}}
            p["device"] = dev
        if isinstance(p.get("ams"), dict):                  # the AMS at rest (not loading or drying)
            p["ams"] = {**p["ams"], "tray_now": "255", "tray_tar": "255", "tray_pre": "255"}
        p.update({"ams_status": 0, "stg_cur": 255, "mc_print_sub_stage": 0, "print_gcode_action": 0, "print_real_action": 0,
                  "gcode_file_prepare_percent": "0", "queue_number": 0, "spd_lvl": 2, "spd_mag": 100,
                  "cooling_fan_speed": "0", "heatbreak_fan_speed": "0", "big_fan1_speed": "0", "big_fan2_speed": "0",
                  "nozzle_target_temper": 0, "bed_target_temper": 0, "chamber_temper": 25})
        p.update({"command": "push_status", "msg": 0 if full else 1, "sequence_id": str(int(time.time()) % 100000),
                  "gcode_state": "IDLE", "mc_percent": 0, "mc_remaining_time": 0, "mc_print_stage": "1", "print_type": "idle",
                  "subtask_name": "", "gcode_file": "", "layer_num": 0, "total_layer_num": 0, "hms": [], "print_error": 0,
                  "wifi_signal": "-40dBm", "sdcard": True,
                  "home_flag": int(base.get("home_flag") or 0) | 0x100,
                  "cali_version": 0,       # without it the slicer asks for the calibrations (extrusion_cali_get) every second
                  "lights_report": base.get("lights_report") or [{"node": "chamber_light", "mode": "off"}],
                  "upgrade_state": base.get("upgrade_state") or {"status": "IDLE", "progress": "0", "message": ""}})
        p["nozzle_temper"], p["bed_temper"] = 25.0, 25.0
        if not p.get("nozzle_diameter"):
            p["nozzle_diameter"] = "0.4"
        if not p.get("nozzle_type"):        # without it the slicer reports invalid nozzle information
            p["nozzle_type"] = "stainless_steel"
        return {"print": p}

    def version(self, seq, sn: str = "") -> dict:
        sn = sn or self.sn
        mods = [{"name": "ota", "project_name": "", "sw_ver": "01.04.00.00", "hw_ver": "OTA", "sn": sn},
                {"name": "mc", "project_name": "", "sw_ver": "00.00.30.00", "hw_ver": "", "sn": sn}]
        return {"info": {"command": "get_version", "sequence_id": seq, "module": mods, "result": "success", "reason": ""}}

    async def push_loop(self) -> None:
        while True:
            await asyncio.sleep(5)
            for w, lvl in list(self.clients):
                self._send(w, lvl, self.status(full=False, sn=self.conn_sn.get(w, "")))

    # --- MQTT (3.1.1 and 5, only what the slicer uses)
    def _send(self, w, lvl: int, obj: dict) -> None:
        topic = f"device/{self.conn_sn.get(w) or self.sn}/report".encode()
        body = len(topic).to_bytes(2, "big") + topic + (b"\x00" if lvl == 5 else b"") + json.dumps(obj).encode()
        try:
            w.write(b"\x30" + _varint(len(body)) + body)
        except Exception:
            pass

    async def mqtt_tls(self, r: asyncio.StreamReader, w: asyncio.StreamWriter) -> None:
        """The slicer checks the printer certificate for this connection (not for the file upload). When it does not
        know our CA (not added yet, or removed by an update of the slicer) it breaks off the handshake: noticed here."""
        peer = (w.get_extra_info("peername") or ("?",))[0]
        try:
            await asyncio.wait_for(w.start_tls(self.ctx), 15)
        except (ssl.SSLError, ConnectionError, OSError, asyncio.TimeoutError) as e:
            text = str(e).lower()
            # Bambu Studio just drops the connection (no TLS alert) when it does not know the CA
            if isinstance(e, ConnectionResetError) or any(k in text for k in ("unknown ca", "certificate unknown", "bad certificate", "unsupported certificate")):
                _cert_refused(peer)
            else:
                _event(f"MQTT from {peer}: TLS failed ({type(e).__name__})")
            w.close()
            return
        sni = _state.pop("sni", None)       # which printer the slicer asked for (none: the first certificate)
        _event(f"MQTT from {peer}: TLS ok, for {self.by_sn[sni]['name'] if sni in self.by_sn else (sni or 'no name')}")
        await self.mqtt(r, w)

    async def mqtt(self, r: asyncio.StreamReader, w: asyncio.StreamWriter) -> None:
        peer = w.get_extra_info("peername")
        lvl, ok = 4, False
        try:
            while True:
                head = await r.readexactly(1)
                n = await _read_varint(r)
                if n > 4 * 1024 * 1024:
                    break
                body = await r.readexactly(n)
                kind = head[0] >> 4
                if kind == 1:        # CONNECT
                    i = 2 + int.from_bytes(body[:2], "big")
                    lvl, flags = body[i], body[i + 1]
                    i += 4
                    if lvl == 5:
                        pl, i = _varint_at(body, i)
                        i += pl
                    fields = []
                    while i < len(body):
                        L = int.from_bytes(body[i:i + 2], "big")
                        fields.append(body[i + 2:i + 2 + L])
                        i += 2 + L
                    # client id, [will…], user, password: the last two when the flags say so
                    user = fields[-2].decode(errors="replace") if flags & 0x80 and flags & 0x40 and len(fields) >= 3 else ""
                    pw = fields[-1].decode(errors="replace") if flags & 0x40 and fields else ""
                    ok = user == "bblp" and pw == self.c["code"]
                    if ok:
                        _state["refused"] = None
                    _event(f"MQTT connect from {peer[0]} (MQTT {lvl}, user {user or '-'}): {'ok' if ok else 'wrong access code'}")
                    w.write(b"\x20" + (b"\x03\x00" + (b"\x00" if ok else b"\x86") + b"\x00" if lvl == 5 else b"\x02\x00" + (b"\x00" if ok else b"\x05")))
                    if not ok:
                        break
                    self.clients.append((w, lvl))
                    _state["clients"] = len(self.clients)
                elif kind == 8:      # SUBSCRIBE
                    pid, i = body[:2], 2
                    if lvl == 5:
                        pl, i = _varint_at(body, i)
                        i += pl
                    topics = []
                    while i < len(body):
                        L = int.from_bytes(body[i:i + 2], "big")
                        topics.append(body[i + 2:i + 2 + L].decode(errors="replace"))
                        i += 3 + L
                    _event(f"MQTT subscribe {topics}")
                    for t in topics:        # device/<serial>/report: the virtual printer this slicer connection means
                        m = re.fullmatch(r"device/([^/]+)/report", t)
                        if m and m.group(1) in self.by_sn:
                            self.conn_sn[w] = m.group(1)
                    out = pid + (b"\x00" if lvl == 5 else b"") + b"\x00" * len(topics)
                    w.write(b"\x90" + _varint(len(out)) + out)
                    self._send(w, lvl, self.status(sn=self.conn_sn.get(w, "")))
                elif kind == 3:      # PUBLISH
                    qos = (head[0] >> 1) & 3
                    L = int.from_bytes(body[:2], "big")
                    topic, i = body[2:2 + L].decode(errors="replace"), 2 + L
                    if qos:
                        pid, i = body[i:i + 2], i + 2
                        w.write(b"\x40\x02" + pid if lvl != 5 else b"\x40\x03" + pid + b"\x00")
                    if lvl == 5:
                        pl, i = _varint_at(body, i)
                        i += pl
                    self.request(w, lvl, topic, body[i:])
                elif kind == 10:     # UNSUBSCRIBE
                    out = body[:2] + (b"\x00" if lvl == 5 else b"")
                    w.write(b"\xb0" + _varint(len(out)) + out)
                elif kind == 12:     # PINGREQ
                    w.write(b"\xd0\x00")
                elif kind == 14:     # DISCONNECT
                    break
                await w.drain()
        except (asyncio.IncompleteReadError, ConnectionError, ssl.SSLError, OSError) as e:
            if not ok:
                _event(f"MQTT from {peer[0] if peer else '?'} ended: {type(e).__name__} {e}")
        finally:
            self.clients = [x for x in self.clients if x[0] is not w]
            self.conn_sn.pop(w, None)
            _state["clients"] = len(self.clients)
            w.close()

    def request(self, w, lvl: int, topic: str, payload: bytes) -> None:
        try:
            msg = json.loads(payload)
        except ValueError:
            _event(f"MQTT {topic}: not JSON ({len(payload)} bytes)")
            return
        for part, cmd in ((k, v) for k, v in msg.items() if isinstance(v, dict)):
            name, seq = cmd.get("command"), cmd.get("sequence_id", "0")
            shown = {k: v for k, v in cmd.items() if k not in ("password", "access_code")}
            if name in ("extrusion_cali_get", "pushall", "get_version"):     # asked over and over: not into the log
                log.debug("MQTT %s.%s", part, name)
                _state["asks"] = _state.get("asks", 0) + 1
            else:
                _event(f"MQTT {part}.{name}: {json.dumps(shown)[:1500 if name == 'get_auto_nozzle_mapping' else 300]}")
            sn = self.conn_sn.get(w, "")
            if not sn:
                m = re.fullmatch(r"device/([^/]+)/request", topic)
                if m and m.group(1) in self.by_sn:
                    sn = self.conn_sn[w] = m.group(1)
            if part == "pushing" and name == "pushall":
                self._send(w, lvl, self.status(sn=sn))
            elif part == "info" and name == "get_version":
                self._send(w, lvl, self.version(seq, sn))
            elif part == "print" and name == "extrusion_cali_get":      # no calibrations: an empty list
                self._send(w, lvl, {"print": {"command": name, "sequence_id": seq, "nozzle_diameter": cmd.get("nozzle_diameter"),
                                              "filaments": [], "result": "success", "reason": ""}})
            elif part == "print" and name == "get_auto_nozzle_mapping":     # printers with a hotend rack (H2C)
                self._send(w, lvl, {"print": nozzle_mapping(cmd, seq)})
            elif part == "print" and name == "project_file":
                m = re.search(r"plate_(\d+)\.gcode", str(cmd.get("param") or ""))
                url = str(cmd.get("url") or "")
                fname = url.rsplit("/", 1)[-1]
                if fname:
                    self.pending[fname] = int(m.group(1)) if m else 1
                    self._file_plate(fname)
                self._send(w, lvl, {"print": {"command": name, "sequence_id": seq, "result": "success", "reason": ""}})
            else:
                self._send(w, lvl, {part: {"command": name, "sequence_id": seq, "result": "success", "reason": ""}})

    def _file_plate(self, fname: str) -> None:
        """The print command names the plate: the file uploaded just before gets it (see ftp)."""
        if on_file and fname in self.pending and fname in self._done:
            path = self._done.pop(fname)
            threading.Thread(target=on_file, args=(path, fname, self.pending.pop(fname)), daemon=True).start()

    # --- FTP with implicit TLS (upload only)
    async def ftp(self, r: asyncio.StreamReader, w: asyncio.StreamWriter) -> None:
        peer = w.get_extra_info("peername")
        say = lambda t: w.write((t + "\r\n").encode())
        user, authed, prot, pasv, cwd = "", False, False, None, "/"
        say("220 PixxelSpool")
        try:
            while True:
                line = (await asyncio.wait_for(r.readline(), 300)).decode(errors="replace").strip()
                if not line:
                    break
                cmd, _, arg = line.partition(" ")
                cmd = cmd.upper()
                if cmd != "PASS":
                    _event(f"FTP {cmd} {arg}"[:200])
                if cmd == "USER":
                    user = arg
                    say("331 Password required")
                elif cmd == "PASS":
                    authed = user == "bblp" and arg == self.c["code"]
                    _event(f"FTP login from {peer[0]}: {'ok' if authed else 'wrong access code'}")
                    say("230 Logged in" if authed else "530 Login incorrect")
                elif not authed and cmd not in ("QUIT", "FEAT", "SYST", "AUTH", "PBSZ", "PROT"):
                    say("530 Please log in")
                elif cmd in ("SYST",):
                    say("215 UNIX Type: L8")
                elif cmd == "FEAT":
                    w.write(b"211-Features:\r\n PASV\r\n EPSV\r\n SIZE\r\n PBSZ\r\n PROT\r\n UTF8\r\n211 End\r\n")
                elif cmd == "PBSZ":
                    say("200 PBSZ=0")
                elif cmd == "PROT":
                    prot = arg.upper() == "P"
                    say("200 Protection level set")
                elif cmd in ("TYPE", "MODE", "STRU", "OPTS", "ALLO"):
                    say("200 OK")
                elif cmd == "PWD":
                    say(f'257 "{cwd}"')
                elif cmd == "CWD":
                    cwd = arg if arg.startswith("/") else (cwd.rstrip("/") + "/" + arg)
                    say("250 OK")
                elif cmd in ("MKD", "DELE", "RMD"):
                    say("250 OK")
                elif cmd == "SIZE":
                    say("550 No such file")
                elif cmd in ("PASV", "EPSV"):
                    pasv = await _Passive.open(self.ctx if prot else None)
                    if cmd == "EPSV":
                        say(f"229 Entering Extended Passive Mode (|||{pasv.port}|)")
                    else:
                        say("227 Entering Passive Mode (%s,%d,%d)" % (self.ip.replace(".", ","), pasv.port >> 8, pasv.port & 255))
                elif cmd in ("LIST", "NLST", "MLSD"):
                    if not pasv:
                        say("425 Use PASV first")
                    else:
                        say("150 Listing")
                        await pasv.send(b"")
                        pasv = None
                        say("226 Done")
                elif cmd in ("STOR", "APPE"):
                    if not pasv:
                        say("425 Use PASV first")
                        continue
                    name = os.path.basename(arg.replace("\\", "/")) or "print.gcode.3mf"
                    say("150 Ready")
                    await w.drain()
                    path, size = await pasv.receive(DIR)
                    pasv = None
                    if path is None:
                        say("552 Upload failed")
                        continue
                    say("226 Transfer complete")
                    _event(f"received {name} ({size // 1024} KB)")
                    _state["last"] = {"name": name, "at": time.strftime("%Y-%m-%d %H:%M:%S"), "kb": size // 1024}
                    if name.lower().endswith(".3mf"):
                        self._done[name] = path
                        # "Send" has no print command: after a moment the file goes in with its first plate
                        asyncio.get_running_loop().call_later(8, self._settle, name)
                    else:
                        os.unlink(path)
                elif cmd == "QUIT":
                    say("221 Bye")
                    break
                elif cmd == "NOOP":
                    say("200 OK")
                else:
                    say("502 Not implemented")
                await w.drain()
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, ConnectionError, ssl.SSLError, OSError) as e:
            _event(f"FTP from {peer[0] if peer else '?'} ended: {type(e).__name__} {e}")
        finally:
            w.close()

    def _settle(self, name: str) -> None:
        if name in self._done and on_file:
            path = self._done.pop(name)
            plate = self.pending.pop(name, None)
            threading.Thread(target=on_file, args=(path, name, plate), daemon=True).start()
        elif name in self.pending:
            self._file_plate(name)

    def probe(self, port: int):
        """Adding a printer by its IP address: the slicer asks who is there ("detect"). Frames: A5 A5, the frame length
        (2 bytes, little-endian, all of it), JSON, A7 A7."""
        async def handle(r: asyncio.StreamReader, w: asyncio.StreamWriter) -> None:
            peer = w.get_extra_info("peername")
            buf = b""
            try:
                while True:
                    chunk = await asyncio.wait_for(r.read(4096), 30)
                    if not chunk:
                        break
                    buf += chunk
                    while len(buf) >= 6 and buf[:2] == b"\xa5\xa5":
                        n = int.from_bytes(buf[2:4], "little")
                        end = buf.find(b"\xa7\xa7", 4)
                        if end < 0:
                            break
                        n = n if 6 <= n <= end + 2 else end + 2
                        body, buf = buf[4:n - 2], buf[n:]
                        try:
                            cmd = (json.loads(body).get("login") or {})
                        except ValueError:
                            cmd = {}
                        _event(f"port {port} from {peer[0]}: {cmd.get('command')}")
                        if cmd.get("command") == "detect":
                            out = json.dumps({"login": {"command": "detect", "sequence_id": cmd.get("sequence_id", "0"),
                                                        "id": self.sn, "model": self.devs[0]["code"], "name": self.devs[0]["name"],
                                                        "version": "01.04.00.00", "bind": "free", "connect": "lan",
                                                        "dev_cap": 1}}, separators=(",", ":")).encode()
                            w.write(b"\xa5\xa5" + (len(out) + 6).to_bytes(2, "little") + out + b"\xa7\xa7")
                            await w.drain()
                    if len(buf) > 65536 or (len(buf) >= 2 and buf[:2] != b"\xa5\xa5"):
                        break
            except Exception as e:
                _event(f"port {port} from {peer[0] if peer else '?'}: {type(e).__name__}")
            finally:
                w.close()
        return handle


class _Passive:
    """One passive data connection (TLS when the client asked for PROT P)."""

    def __init__(self):
        self.port, self.server, self.conn = 0, None, None

    @classmethod
    async def open(cls, ctx) -> "_Passive":
        p = cls()
        p.conn = asyncio.get_running_loop().create_future()

        async def got(r, w):
            if not p.conn.done():
                p.conn.set_result((r, w))
            else:
                w.close()
        p.server = await asyncio.start_server(got, "0.0.0.0", 0, ssl=ctx)
        p.port = p.server.sockets[0].getsockname()[1]
        return p

    async def _wait(self):
        try:
            return await asyncio.wait_for(self.conn, 30)
        finally:
            self.server.close()

    async def send(self, data: bytes) -> None:
        try:
            r, w = await self._wait()
            w.write(data)
            await w.drain()
            w.close()
        except Exception:
            pass

    async def receive(self, folder: Path) -> tuple:
        folder.mkdir(parents=True, exist_ok=True)
        fd, path = tempfile.mkstemp(suffix=".3mf", dir=folder)
        size = 0
        try:
            r, w = await self._wait()
            with os.fdopen(fd, "wb") as fh:
                while True:
                    try:
                        chunk = await asyncio.wait_for(r.read(256 * 1024), 120)
                    except (ssl.SSLError, ConnectionResetError):
                        break           # a client that closes without close_notify, or with a reset (seen on Linux);
                                        # a cut-off file fails the 3MF check of the archive
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > MAX_UPLOAD:
                        raise OSError(_BIG)
                    fh.write(chunk)
            w.close()
            return path, size
        except Exception as e:
            _event(f"upload failed: {type(e).__name__} {e}")
            try:
                os.unlink(path)
            except OSError:
                pass
            return None, 0


def _varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


async def _read_varint(r) -> int:
    n, shift = 0, 0
    for _ in range(4):
        b = (await r.readexactly(1))[0]
        n |= (b & 0x7F) << shift
        if not b & 0x80:
            return n
        shift += 7
    raise ConnectionError(_BAD)


def _varint_at(buf: bytes, i: int) -> tuple:
    n, shift = 0, 0
    while True:
        b = buf[i]
        i += 1
        n |= (b & 0x7F) << shift
        if not b & 0x80:
            return n, i
        shift += 7
