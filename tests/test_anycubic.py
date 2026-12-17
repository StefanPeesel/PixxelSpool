"""Anycubic via Home Assistant: translation of the entities (values as seen on a Kobra 3 + ACE Pro) into a Bambu report,
and the polling thread against a fake Home Assistant. Run: python -m unittest tests.test_anycubic"""
import json
import os
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

os.environ.setdefault("PIXXELSPOOL_DATA", tempfile.mkdtemp())

from filament_tool import anycubic, bambu, homeassistant  # noqa: E402

ACE = "sensor.buro_anycubic_kobra_3_ace_pro_ace_spulen"
SPOOLS = [
    {"slot": 1, "material_type": "PLA Matte", "color_hex": "#68724D", "colors_hex": ["#68724D"], "sku": "AHYGDG-102", "spool_loaded": True},
    {"slot": 2, "material_type": "PLA Matte", "color_hex": "#FF9351", "colors_hex": ["#FF9351"], "sku": "AHYGVO-102", "spool_loaded": True},
    {"slot": 3, "material_type": "", "color_hex": "", "colors_hex": [], "sku": "", "spool_loaded": False},
    {"slot": 4, "material_type": "PETG", "color_hex": "#484A49", "colors_hex": ["#484A49"], "sku": "X", "spool_loaded": True},
]
STATES = {
    ACE: {"entity_id": ACE, "state": "active", "attributes": {"spool_info": SPOOLS, "box_info": {"loaded_slot": 4, "temperature": 35, "humidity": 0}}},
    "sensor.buro_anycubic_kobra_3_druckstatus": {"state": "printing"},
    "sensor.buro_anycubic_kobra_3_druckfortschritt": {"state": "84"},
    "sensor.buro_anycubic_kobra_3_restzeit": {"state": "5"},
    "sensor.buro_anycubic_kobra_3_druckauftrag": {"state": "grundplatte_PLA_0.2"},
    "sensor.buro_anycubic_kobra_3_aktuelle_schicht": {"state": "18"},
    "sensor.buro_anycubic_kobra_3_schichten_gesamt": {"state": "41"},
}


CALLS = []
PRE = "buro_anycubic_kobra_3"
STATES.update({
    f"button.{PRE}_druck_pausieren": {"state": "unknown"},
    f"button.{PRE}_ace_pro_trocknung_starten": {"state": "unknown"},
    f"number.{PRE}_ace_pro_trocknungsdauer": {"state": "360", "attributes": {"min": 10, "max": 1440}},
    f"number.{PRE}_ace_pro_trocknungstemperatur": {"state": "45", "attributes": {"min": 35, "max": 55}},
})


class FakeHA(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("/api/", 1)[-1]
        if path == "states":
            body = [dict(v, entity_id=k) for k, v in STATES.items()]
        else:
            body = STATES.get(path.replace("states/", "", 1))
        code = 200 if body is not None else 404
        data = json.dumps(body or {}).encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        CALLS.append((self.path.split("/api/services/", 1)[-1], json.loads(self.rfile.read(n) or b"{}")))
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"[]")

    def log_message(self, *a):
        pass


class Anycubic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), FakeHA)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cfg = {"url": "http://127.0.0.1:%d" % cls.srv.server_port, "token": "t"}
        homeassistant.load_config = lambda: cfg

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_control(self):
        del CALLS[:]
        anycubic.control(ACE, "pause", {})
        self.assertEqual(CALLS[-1], ("button/press", {"entity_id": f"button.{PRE}_druck_pausieren"}))
        with self.assertRaises(ValueError):       # no such button in Home Assistant
            anycubic.control(ACE, "stop", {})
        del CALLS[:]
        anycubic.control(ACE, "dry", {"material": "PETG"})
        sets = {c[1]["entity_id"].rsplit("_", 1)[-1]: c[1]["value"] for c in CALLS if c[0] == "number/set_value"}
        self.assertLessEqual(sets["trocknungstemperatur"], 55)
        self.assertGreaterEqual(sets["trocknungstemperatur"], 35)
        self.assertEqual(CALLS[-1][0], "button/press")
        self.assertTrue(CALLS[-1][1]["entity_id"].endswith("trocknung_starten"))

    def test_prefix(self):
        self.assertEqual(anycubic.prefix_of(ACE), "buro_anycubic_kobra_3")

    def test_report(self):
        rep = anycubic.to_report(anycubic.read(ACE))
        tr = bambu.trays(rep)
        self.assertEqual([t["type"] for t in tr], ["PLA", "PLA", "", "PETG"])
        self.assertEqual(tr[0]["color"], "68724D")
        self.assertEqual(tr[0]["sub"], "PLA Matte")
        self.assertTrue(tr[3]["active"])
        self.assertFalse(tr[0]["active"])
        jb = bambu.job(rep)
        self.assertEqual((jb["state"], jb["progress"], jb["remaining_min"], jb["layer"], jb["layers"]), ("running", 84, 5, 18, 41))
        ha = bambu.ha_trays(rep)
        self.assertEqual(ha[2]["occupied"], False)
        self.assertIsNone(ha[0]["tray_uuid"])

    def test_idle_has_no_active_slot(self):
        rep = anycubic.to_report({"ace": STATES[ACE], "vals": {"status": "free"}})
        self.assertEqual(bambu.job(rep)["state"], "idle")
        self.assertFalse(any(t["active"] for t in bambu.trays(rep)))

    def test_find_and_save(self):
        self.assertEqual([e["entity"] for e in anycubic.find_ace_entities()], [ACE])
        res = anycubic.save_printer(None, "Kobra", ACE)
        self.assertEqual(res["summary"]["trays"], 4)
        cfg = bambu.get(res["id"])
        self.assertEqual(cfg["ha_entity"], ACE)
        with self.assertRaises(ValueError):
            anycubic.save_printer(None, "Other", ACE)
        self.assertEqual(bambu.public_config()["printers"][0]["type"], "anycubic")

    def test_auto_assign(self):
        from filament_tool import db, logic
        db.init()
        slots = anycubic.slot_meta(anycubic.read(ACE))
        self.assertEqual(slots[1], {"sku": "AHYGDG-102", "type": "PLA Matte", "hex": "#68724D"})
        rep = anycubic.to_report(anycubic.read(ACE))
        view = [dict(t, printer="p1", assignable=True) for t in bambu.ha_trays(rep)]
        for t in view:
            t["name"] = t["name"]          # "AMS 1 · Slot n"
        with db.session() as conn:
            done = anycubic.auto_assign(conn, view, slots)
            self.assertEqual(len(done), 3)       # slot 3 is empty
            rows = conn.execute("SELECT s.status, s.ams_slot, s.ams_auto, l.name, p.sku, p.hex FROM spools s JOIN products p ON p.id = s.product_id "
                                "JOIN lines l ON l.id = p.line_id WHERE l.brand = 'Anycubic' ORDER BY s.id").fetchall()
            self.assertEqual([r["name"] for r in rows], ["Anycubic PLA Matte", "Anycubic PLA Matte", "Anycubic PETG"])
            self.assertTrue(all(r["status"] == "in_use" and r["ams_auto"] == 1 for r in rows))
            # the same slots again: nothing new is made
            view2 = [dict(t, assignable=False) for t in view]
            self.assertEqual(anycubic.auto_assign(conn, view2, slots), [])
            # a spool taken out and put back: the stored spool of the same article number is used, none is made
            conn.execute("UPDATE spools SET status = 'stored', ams_slot = NULL, printer_id = NULL, ams_bound = 0")
            self.assertEqual(len(anycubic.auto_assign(conn, view, slots)), 3)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM spools s JOIN products p ON p.id = s.product_id "
                                          "WHERE p.sku IS NOT NULL").fetchone()[0], 3)

    def test_thread(self):
        pid = bambu.printers()[0]["id"] if bambu.printers() else anycubic.save_printer(None, "K2", ACE)["id"]
        got = []
        t = anycubic.AnycubicThread(pid, lambda p, r: got.append(r))
        t.start()
        for _ in range(50):
            if t.state.get("job"):
                break
            time.sleep(0.1)
        t.stop()
        self.assertEqual(t.state["status"], "connected")
        self.assertEqual(t.state["job"]["state"], "running")
        self.assertEqual(len(t.state["trays"]), 4)


if __name__ == "__main__":
    unittest.main()
