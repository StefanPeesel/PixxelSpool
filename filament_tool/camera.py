"""Camera image of the Bambu printer as small JPEG frames: X1/H2 series over RTSPS on port 322, A1/P1 series (#190)
as single JPEG pictures over TLS on port 6000 (about one per second, passed on as they come, no PyAV needed).

Only runs while someone is watching: every call to latest() keeps the stream alive, after IDLE seconds without
viewers the connection to the printer is closed. Two modes:
  "eco"    decode key frames only (about 1 frame per second, hardly any CPU)
  "smooth" decode every frame, output up to 5 frames per second (roughly one CPU core on a Pi)
  "max"    every frame the printer sends at its full resolution in high quality (up to 30 per second,
           several CPU cores on a Pi and much more network traffic)
In "eco" and "smooth" the preview is WIDTH pixels wide. While the large camera window is open (a viewer asks for
"hd"), those frames are also encoded at full resolution in high quality, as often as the mode allows.
The access code is part of the stream URL and is never logged or returned.
"""
from __future__ import annotations

import logging
import threading
import time
from fractions import Fraction
from typing import Callable, Optional

log = logging.getLogger(__name__)

try:
    import av  # PyAV, ships its own FFmpeg
except ImportError:  # pragma: no cover
    av = None

WIDTH = 640
IDLE = 20  # seconds without viewers before disconnecting
HD_IDLE = 6  # seconds without a full-resolution viewer before those frames are no longer encoded


def available() -> bool:
    return av is not None


JPEG_MODELS = ("A1", "A1 mini", "P1P", "P1S")      # #190: camera on TLS port 6000, single JPEG pictures
JPEG_PORT = 6000


def jpeg_camera(cfg: Optional[dict]) -> bool:
    from .bambu import model_name
    return model_name((cfg or {}).get("serial") or "") in JPEG_MODELS


class Camera:
    def __init__(self, get_cfg: Callable[[], Optional[dict]], get_mode: Callable[[], str]):
        self.get_cfg, self.get_mode = get_cfg, get_mode
        self.frame: Optional[bytes] = None
        self.seq = 0
        self.frame_hd: Optional[bytes] = None
        self.seq_hd = 0
        self._seen_hd = 0.0
        self.status, self.detail = "off", ""
        self.last_error = ""
        self._seen = 0.0
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.Lock()
        self._new = threading.Condition()

    def touch(self) -> None:
        """A viewer is present: start the stream or keep it alive."""
        self._seen = time.time()
        with self._lock:
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._run, daemon=True, name="camera")
                self._thread.start()

    def wait(self, seq: int, timeout: float = 5, hd: bool = False) -> tuple:
        """Wait for a frame newer than seq. Returns (seq, jpeg or None). hd: full resolution (large window)."""
        if hd and self.get_mode() == "max":
            hd = False   # every frame is full resolution already
        if hd:
            self._seen_hd = time.time()
        self.touch()
        with self._new:
            if hd:
                if self.seq_hd == seq:
                    self._new.wait(timeout)
                return self.seq_hd, self.frame_hd or self.frame   # the preview frame until the first full one
            if self.seq == seq:
                self._new.wait(timeout)
            return self.seq, self.frame

    def info(self) -> dict:
        return {"status": self.status, "detail": self.detail, "available": available(), "last_error": self.last_error}

    def _set(self, status: str, detail: str = "") -> None:
        self.status, self.detail = status, detail
        if status in ("error", "on"):      # DRU-4: the last error stays while it tries again ("starting")
            self.last_error = detail if status == "error" else ""

    def _run(self) -> None:
        while time.time() - self._seen < IDLE:
            cfg, mode = self.get_cfg(), self.get_mode()
            if not cfg or mode not in ("eco", "smooth", "max"):
                return self._set("off")
            jpeg = jpeg_camera(cfg)
            if not jpeg and not available():
                return self._set("error", "PyAV missing (pip install av)")
            try:
                (self._stream_jpeg if jpeg else self._stream)(cfg, mode)
            except Exception as e:  # connection error: wait a little and retry
                msg = str(e).replace(cfg["code"], "***")
                self._set("error", msg[:160] or type(e).__name__)
                log.info("Camera: %s", msg)
                time.sleep(5)
        self._set("off")
        self.frame = self.frame_hd = None

    def _stream(self, cfg: dict, mode: str) -> None:
        url = "rtsps://bblp:%s@%s:322/streaming/live/1" % (cfg["code"], cfg["ip"])
        self._set("starting")
        ct = av.open(url, options={"rtsp_transport": "tcp", "tls_verify": "0"}, timeout=10)
        try:
            vs = ct.streams.video[0]
            if mode == "eco":
                vs.codec_context.skip_frame = "NONKEY"
            else:
                vs.thread_type = "AUTO"
            enc, enc_hd, gap, last, last_hd = None, None, {"eco": 0, "smooth": 0.2}.get(mode, 0), 0.0, 0.0
            fails = fails_hd = 0   # JPEG encoding errors in a row (preview and full size count apart)
            for fr in ct.decode(vs):
                if time.time() - self._seen > IDLE or self.get_mode() != mode or self.get_cfg() != cfg:
                    return
                now = time.time()
                if mode != "max" and now - self._seen_hd < HD_IDLE and now - last_hd >= gap:
                    last_hd = now
                    if enc_hd is None or (enc_hd.width, enc_hd.height) != (fr.width // 2 * 2, fr.height // 2 * 2):
                        enc_hd = _Jpeg(fr.width // 2 * 2, fr.height // 2 * 2, 3)
                    try:
                        hd = enc_hd.encode(fr)
                        fails_hd = 0
                    except Exception as e:   # a hiccup of the encoder: a fresh one for the next frame, the connection stays
                        enc_hd, fails_hd = None, fails_hd + 1
                        if fails_hd > 10:
                            raise
                        log.debug("Camera: JPEG (full size) failed: %s", e)
                        continue
                    with self._new:
                        self.frame_hd, self.seq_hd = hd, self.seq_hd + 1
                        self._new.notify_all()
                elif now - self._seen_hd >= HD_IDLE:
                    self.frame_hd = None
                if now - last < gap:
                    continue
                last = now
                if mode == "max":   # the printer's full resolution, quality pinned high
                    w, h, q = fr.width // 2 * 2, fr.height // 2 * 2, 3
                else:
                    w, h, q = WIDTH, int(fr.height * WIDTH / fr.width) // 2 * 2, None
                if enc is None or (enc.width, enc.height) != (w, h):
                    enc = _Jpeg(w, h, q)
                try:
                    jpg = enc.encode(fr)
                    fails = 0
                except Exception as e:
                    enc, fails = None, fails + 1
                    if fails > 10:
                        raise
                    log.debug("Camera: JPEG failed: %s", e)
                    continue
                with self._new:
                    self.frame, self.seq = jpg, self.seq + 1
                    self._new.notify_all()
                if self.status != "on":
                    self._set("on")
        finally:
            ct.close()


    def _stream_jpeg(self, cfg: dict, mode: str) -> None:
        """#190: A1/P1 camera. After a 80-byte login (user bblp, the access code) the printer sends pictures one after
        another, each with a 16-byte head whose first 4 bytes (little endian) are its length. They are passed on as
        they are (the preview and the large window get the same picture); the modes don't change anything here."""
        import socket
        import ssl
        import struct
        self._set("starting")
        ctx = ssl.create_default_context()
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE    # the printer's own certificate
        raw = socket.create_connection((cfg["ip"], JPEG_PORT), timeout=10)
        s = ctx.wrap_socket(raw, server_hostname=cfg["ip"])
        try:
            s.sendall(struct.pack("<IIII", 0x40, 0x3000, 0, 0) + b"bblp".ljust(32, b"\0")
                      + str(cfg["code"]).encode()[:32].ljust(32, b"\0"))
            s.settimeout(15)

            def recv(n: int) -> bytes:
                buf = bytearray()
                while len(buf) < n:
                    chunk = s.recv(min(65536, n - len(buf)))
                    if not chunk:
                        raise ConnectionError("The printer closed the camera connection (access code right? LAN mode on?)")
                    buf += chunk
                return bytes(buf)

            while True:
                if time.time() - self._seen > IDLE or self.get_mode() != mode or self.get_cfg() != cfg:
                    return
                size = struct.unpack("<I", recv(16)[:4])[0]
                if not 0 < size < 8_000_000:
                    raise ValueError("Unexpected camera data from the printer")
                jpg = recv(size)
                if not jpg.startswith(b"\xff\xd8"):
                    continue
                with self._new:
                    self.frame, self.seq = jpg, self.seq + 1
                    self.frame_hd, self.seq_hd = jpg, self.seq_hd + 1
                    self._new.notify_all()
                if self.status != "on":
                    self._set("on")
        finally:
            s.close()


class _Jpeg:
    """MJPEG encoder for single pictures with a fixed quantizer (2 = best, 31 = worst). The "qscale" option is
    ignored by the encoder, so the quality is pinned with qmin/qmax. None keeps FFmpeg's default (small preview).

    The encoder wants rising timestamps, but the printer's camera stamps its frames unevenly: rescaled to the
    encoder's 1/30 s, two frames now and then got the same value and the encoder refused the second one
    ("avcodec_send_frame() returned 22", the picture stood still for seconds). Every JPEG stands on its own,
    so the encoder gets its own running count instead."""

    def __init__(self, width: int, height: int, quality: Optional[int] = None):
        self.width, self.height, self.count = width, height, 0
        self.ctx = av.CodecContext.create("mjpeg", "w")
        self.ctx.width, self.ctx.height, self.ctx.pix_fmt = width, height, "yuvj420p"
        self.ctx.time_base = Fraction(1, 30)
        if quality:
            self.ctx.qmin = self.ctx.qmax = quality

    def encode(self, fr) -> bytes:
        f = fr.reformat(width=self.width, height=self.height, format="yuvj420p")
        self.count += 1
        f.pts, f.time_base = self.count, self.ctx.time_base
        return b"".join(bytes(p) for p in self.ctx.encode(f))
