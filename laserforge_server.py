#!/usr/bin/env python3
"""LaserForge local server.

Serves the LaserForge page (app/) at http://localhost:8765, keeps your material library in
laserforge.db (SQLite) next to this file, and can drive the laser itself: the
server streams the G-code, so a job keeps running if the browser closes or crashes.

    pip install pyserial            (once; needed for the server to drive the laser)
    python laserforge_server.py
    python laserforge_server.py --lan   (also reachable from other computers on your network;
                                         they must enter the access code printed at startup)
    python laserforge_server.py --lan --code=MYCODE   (choose the access code yourself)
    python laserforge_server.py --plain (simple text output instead of the live dashboard)
    python laserforge_server.py --port=8766 --data=some/folder   (other port; library elsewhere)

Keep the app/ and vendor/ folders in the same folder as this script.
"""
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import shutil
import sqlite3
import sys
import threading
import time
import webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote

VERSION = "0.25"   # the only place the version is set; the page gets it from here


def arg_value(name, default=None):
    """--name=value from the command line."""
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), default)


HERE = Path(__file__).resolve().parent
DATA = Path(arg_value("data", HERE)).resolve()   # --data=DIR keeps the library and saved job elsewhere (the tests use this)
APP_DIR = HERE / "app"                        # the page: index.html, style.css and js/
APP = APP_DIR / "index.html"
DB = DATA / "laserforge.db"
SAVED = DATA / "laserforge_saved_job.json"   # a job stopped with "Save for later", resumable after a power-off
VENDOR = HERE / "vendor"                      # bundled React, htm, opentype.js and fonts (works offline)
ACCESS = DATA / "laserforge_access.json"      # the --lan access code
HOST, PORT = "127.0.0.1", int(arg_value("port", 8765))
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
LAN = "--lan" in sys.argv
CONTENT_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff": "font/woff", ".woff2": "font/woff2",
                 ".txt": "text/plain; charset=utf-8", ".css": "text/css; charset=utf-8"}


# ---------------- LAN access code ----------------
# Other computers on the network must enter a code before they can use LaserForge (the laser is
# dangerous; anyone on the Wi-Fi shouldn't be able to fire it). This computer itself never needs it.
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O or 1/I, easy to read aloud
COOKIE = "lf_access"


def normalize_code(code):
    return re.sub(r"[\s-]", "", str(code)).upper()


def load_access():
    """Returns (code, secret). --code=XYZ sets a new code; otherwise the saved one is reused, or one is made."""
    data = {}
    try:
        data = json.loads(ACCESS.read_text())
    except (OSError, ValueError):
        pass
    arg = arg_value("code")
    code = data.get("code")
    if arg is not None:
        if len(normalize_code(arg)) < 4:
            print("The access code must be at least 4 letters or digits.")
            sys.exit(1)
        code = arg.strip()
    if not code:
        raw = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
        code = raw[:4] + "-" + raw[4:]
    secret = data.get("secret") or secrets.token_hex(32)
    if data.get("code") != code or data.get("secret") != secret:
        try:
            ACCESS.parent.mkdir(parents=True, exist_ok=True)
            ACCESS.write_text(json.dumps({"code": code, "secret": secret}, indent=1))
        except OSError as e:
            print(f"Couldn't save the access code to {ACCESS.name}: {e}")
    return code, secret


ACCESS_CODE, ACCESS_SECRET = load_access() if LAN else ("", "")
# The cookie proves the code was entered; changing the code signs everyone out.
ACCESS_TOKEN = hmac.new(ACCESS_SECRET.encode(), normalize_code(ACCESS_CODE).encode(), hashlib.sha256).hexdigest() if LAN else ""
FAILED = {}                      # client IP -> recent failed-attempt times
FAILED_LOCK = threading.Lock()
MAX_TRIES, TRY_WINDOW = 5, 300   # 5 wrong codes per 5 minutes per computer

LOGIN_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>LaserForge</title>
<style>
:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#16181d;
color:#e6e6e6;font:15px system-ui,-apple-system,Segoe UI,sans-serif}
form{background:#20232a;border:1px solid #333842;border-radius:10px;padding:28px;width:min(340px,calc(100vw - 32px));box-sizing:border-box}
h1{margin:0 0 4px;font-size:22px}h1 b{color:#ff8a3d}p{color:#9aa0aa;margin:0 0 18px;line-height:1.4}
input{width:100%;box-sizing:border-box;padding:10px 12px;font:600 20px ui-monospace,monospace;letter-spacing:2px;
text-transform:uppercase;background:#16181d;color:#fff;border:1px solid #444a55;border-radius:6px}
button{margin-top:14px;width:100%;padding:10px;border:0;border-radius:6px;background:#ff8a3d;color:#111;font-weight:600;font-size:15px;cursor:pointer}
.err{color:#ff6b6b;margin:12px 0 0}
</style></head><body><form method="post" action="/login">
<h1>Laser<b>Forge</b></h1><p>Enter the access code shown in the LaserForge window on the laser computer.</p>
<input name="code" autocomplete="off" autofocus aria-label="Access code" placeholder="XXXX-XXXX">
<button>Open LaserForge</button>{msg}</form></body></html>"""

# Which settings each kind of preset stores (API name -> DB column).
OPS = {
    "line": ["speed", "power", "passes"],
    "fill": ["speed", "power", "passes", "interval"],
    "image": ["speed", "power", "passes", "lpmm", "dither", "minPower"],
}
COLS = {"speed": "speed", "power": "power", "passes": "passes", "interval": "interval",
        "lpmm": "lpmm", "dither": "dither", "minPower": "min_power"}
VALUE_COLS = list(COLS.values())
DITHERS = {"floyd", "threshold", "grayscale"}
OP_LABEL = {"line": "Cut / score", "fill": "Fill", "image": "Image"}
LEGACY_NAME = re.compile(r"^(.*?)(?:\s+(\d+(?:\.\d+)?)\s*mm)?\s+·\s+(.+)$")

SCHEMA = """
CREATE TABLE presets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    material   TEXT NOT NULL COLLATE NOCASE,
    thickness  REAL NOT NULL DEFAULT 0,          -- mm; 0 means "no thickness"
    title      TEXT NOT NULL COLLATE NOCASE,     -- e.g. "Cutting", "Engraving"
    op         TEXT NOT NULL CHECK (op IN ('line', 'fill', 'image')),
    speed      REAL,
    power      REAL,
    passes     INTEGER,
    interval   REAL,
    lpmm       REAL,
    dither     TEXT,
    min_power  REAL,
    notes      TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (material, thickness, title)
)"""


def split_legacy(name, op):
    """Older presets kept everything in one name: 'Bamboo 5mm · Cutting'."""
    m = LEGACY_NAME.match(name.strip())
    if m:
        return m.group(1).strip(), float(m.group(2) or 0), m.group(3).strip()
    return name.strip(), 0.0, OP_LABEL[op]


def connect():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    return con


SETTINGS_SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,                 -- "machine", "spots" or "align"
    value      TEXT NOT NULL,                    -- JSON
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)"""
# Machine settings the page may store (bed size, max power, jog and spot settings, the laser's port...).
MACHINE_KEYS = {"bedW", "bedH", "maxS", "origin", "baud", "overscan", "frameSpeed", "framePower", "frameMode",
                "jogStep", "jogSpeed", "spotPower", "spotFlashes", "spotOn", "spotOff", "spotPause", "serverPort"}


def clean_setting(key, value):
    """Check a setting the page wants to save. Returns the value to store, or raises ValueError."""
    if key == "machine":
        if not isinstance(value, dict):
            raise ValueError("Machine settings must be an object")
        out = {}
        for k, v in value.items():
            if k not in MACHINE_KEYS:
                continue
            if isinstance(v, bool) or not isinstance(v, (int, float, str)):
                raise ValueError(f"Bad value for {k}")
            if isinstance(v, float) and not math.isfinite(v):
                raise ValueError(f"Bad value for {k}")
            out[k] = v[:200] if isinstance(v, str) else v
        return out
    if key == "spots":
        if not isinstance(value, list) or len(value) > 500:
            raise ValueError("Spots must be a list")
        return value
    if key == "align":
        if not isinstance(value, dict):
            raise ValueError("Alignment must be an object")
        return value
    raise ValueError("Unknown setting")


def load_settings():
    con = connect()
    try:
        return {r["key"]: json.loads(r["value"]) for r in con.execute("SELECT key, value FROM settings")}
    finally:
        con.close()


def save_setting(key, value):
    con = connect()
    try:
        with con:
            con.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET "
                        "value = excluded.value, updated_at = CURRENT_TIMESTAMP", (key, json.dumps(value)))
    finally:
        con.close()


def init_db():
    con = connect()
    try:
        cols = {r["name"] for r in con.execute("PRAGMA table_info(presets)")}
        with con:
            con.execute(SETTINGS_SCHEMA)
            if not cols:
                con.execute(SCHEMA)
            elif "title" not in cols:
                # Upgrade a v0.4 library: split "Material 3mm · Name" into separate fields.
                old = con.execute("SELECT * FROM presets").fetchall()
                con.execute("ALTER TABLE presets RENAME TO presets_v1")
                con.execute(SCHEMA)
                for r in old:
                    material, thickness, title = split_legacy(r["material"], r["op"])
                    con.execute(
                        "INSERT OR IGNORE INTO presets (material, thickness, title, op, speed, power, passes, "
                        "interval, lpmm, dither, min_power, notes, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (material, thickness, title, r["op"], r["speed"], r["power"], r["passes"],
                         r["interval"], r["lpmm"], r["dither"], r["min_power"], r["notes"], r["updated_at"]))
                con.execute("DROP TABLE presets_v1")
                print(f"Upgraded {len(old)} presets to the material › thickness › name layout.")
    finally:
        con.close()


def to_api(row):
    p = {"id": row["id"], "material": row["material"], "thickness": row["thickness"],
         "title": row["title"], "op": row["op"], "notes": row["notes"]}
    for key in OPS[row["op"]]:
        p[key] = row[COLS[key]]
    return p


def clean(data):
    """Validate a preset from the browser. Returns a dict of DB columns."""
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object")
    material, op = data.get("material"), data.get("op")
    if not isinstance(material, str) or not material.strip():
        raise ValueError("Material name is required")
    if op not in OPS:
        raise ValueError("op must be line, fill or image")
    title = data.get("title")
    if isinstance(title, str) and title.strip():
        thickness = data.get("thickness") or 0
        if isinstance(thickness, bool) or not isinstance(thickness, (int, float)) \
                or not math.isfinite(thickness) or thickness < 0:
            raise ValueError("thickness must be a number of mm, or 0 for none")
        material, title = material.strip(), title.strip()
    else:
        material, thickness, title = split_legacy(material, op)
    notes = data.get("notes") or ""
    if not isinstance(notes, str):
        raise ValueError("notes must be text")
    row = {"material": material[:100], "thickness": round(float(thickness), 3), "title": title[:100],
           "op": op, "notes": notes[:500], **{c: None for c in VALUE_COLS}}
    for key in OPS[op]:
        v = data.get(key)
        if key == "dither":
            if v not in DITHERS:
                raise ValueError("Unknown dither mode")
        else:
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                raise ValueError(f"{key} must be a number")
            if key == "passes":
                v = max(1, int(round(v)))
        row[COLS[key]] = v
    return row


def fetch(con, preset_id):
    return con.execute("SELECT * FROM presets WHERE id = ?", (preset_id,)).fetchone()


# ---------------------------------------------------------------------------
# Laser connection (runs in the server, so a job keeps going if the browser closes or crashes)
# ---------------------------------------------------------------------------
try:
    import serial                      # pip install pyserial
    import serial.tools.list_ports
    HAVE_SERIAL = True
except ImportError:                    # the material library still works without it
    serial = None
    HAVE_SERIAL = False

ALARMS = {  # GRBL 1.1 alarm codes, in plain words
    "1": "Hard limit: the head hit a limit switch.",
    "2": "Soft limit: a move would have gone outside the machine's travel.",
    "3": "Reset while moving: the position may be lost.",
    "4": "Probe failed.", "5": "Probe failed.",
    "6": "Homing failed: it was reset during homing.",
    "7": "Homing failed: a door was opened.",
    "8": "Homing failed: it couldn't move off the limit switch.",
    "9": "Homing failed: it didn't find the limit switch.",
}
RX_BUFFER = 127                        # GRBL's serial receive buffer (character-counting flow control)
PLANNER_DEPTH = 15                     # moves GRBL keeps queued ahead of the one it is executing


def parse_status(line):
    parts = line[1:-1].split("|")
    st = {"state": parts[0]}
    for p in parts[1:]:
        if ":" not in p:
            continue
        k, v = p.split(":", 1)
        try:
            nums = [float(x) for x in v.split(",")]
        except ValueError:
            continue
        if k == "MPos":
            st["mpos"] = nums
        elif k == "WPos":
            st["wpos"] = nums
        elif k == "WCO":
            st["wco"] = nums
        elif k in ("FS", "F"):
            st["fs"] = nums
    return st


def seg_distance(g, p):
    """Distance from the head to a shape's path, and whether the closest point is its very end."""
    px, py = p[0], p[1]
    pts = g.get("pts")
    if pts and len(pts) > 1:
        d, at_end, n = float("inf"), False, len(pts)
        for i in range(1, n):
            (ax, ay), (bx, by) = pts[i - 1], pts[i]
            dx, dy = bx - ax, by - ay
            l2 = dx * dx + dy * dy
            t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2)) if l2 else 0.0
            di = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if di < d - 1e-6:
                d, at_end = di, (i == n - 1 and t > 0.999)
        return d, at_end
    x0, y0, x1, y1 = g.get("bb", [0, 0, 0, 0])
    return math.hypot(max(x0 - px, 0, px - x1), max(y0 - py, 0, py - y1)), False


class Machine:
    def __init__(self):
        self.lock = threading.RLock()
        self.wlock = threading.Lock()
        self.ser = None
        self.port = None
        self.baud = 115200
        self.log = deque(maxlen=1500)
        self.log_seq = 0
        self.trail = {}                 # (x, y) cell of the bed -> times the laser was seen firing there (for the dashboard map)
        self.bed_w, self.bed_h = 400.0, 415.0   # updated from $130/$131 when GRBL reports them
        self.stats = {"jobs": 0, "fire_s": 0.0, "travel_mm": 0.0}
        self.viewers = {}               # browser -> last time it asked for status
        self._last_pos, self._last_t, self._last_fire = None, None, False
        self.saved = self._load_saved()  # summary of the saved job, if any
        self.parking = False
        self._reset_link()
        self.status = None
        self.status_at = 0.0

    # ----- state -----
    def _reset_link(self):
        self.queue = deque()
        self.inflight = deque()
        self.used = 0
        self.job = None
        self.paused = False
        self.skipping = False
        self.gate = False          # True while a skip holds back new lines
        self.ack_at = 0.0
        self.expect_reset = False
        self.reset_seen = False
        self.skip_alarm = None
        self.heard = False
        self.raw = ""
        self.wco = [0.0, 0.0, 0.0]
        self.homed = False              # set once the laser has homed since connecting (its position is then trustworthy)
        self._homing = False

    def add_log(self, text, cls=""):
        with self.lock:
            self.log_seq += 1
            self.log.append({"seq": self.log_seq, "text": text, "cls": cls, "ts": time.time()})

    def snapshot(self):
        with self.lock:
            j = self.job
            job = None if not j else {k: j.get(k) for k in ("total", "acked", "errors", "sent", "done", "aborted", "skipCount", "started", "finished", "name", "estDone", "estLead", "estTotal")}
            if j:
                job["segCount"] = len(j["segs"])
            if j:
                job["parked"] = j.get("parked", False)
                job["resumedFrom"] = j.get("resumedFrom")
            return {"version": VERSION, "available": HAVE_SERIAL, "connected": self.ser is not None, "port": self.port, "baud": self.baud,
                    "status": self.status, "job": job, "paused": self.paused, "skipping": self.skipping, "parking": self.parking,
                    "homed": self.homed, "saved": self.saved, "logSeq": self.log_seq}

    def log_since(self, since):
        with self.lock:
            return {"seq": self.log_seq, "entries": [e for e in self.log if e["seq"] > since]}

    @staticmethod
    def ports():
        if not HAVE_SERIAL:
            return []
        out = []
        for p in serial.tools.list_ports.comports():
            out.append({"device": p.device, "description": p.description or "", "vid": p.vid, "pid": p.pid,
                        "likely": p.vid == 0x1A86 or "CH340" in (p.description or "").upper() or "USB" in (p.description or "").upper()})
        return out

    # ----- connection -----
    def connect(self, port, baud):
        if not HAVE_SERIAL:
            raise RuntimeError("The server can't talk to the laser yet: run  pip install pyserial  and restart it.")
        with self.lock:
            if self.ser:
                raise RuntimeError(f"Already connected to {self.port}.")
            try:
                self.ser = serial.Serial(port, int(baud), timeout=0.1, write_timeout=3)
            except Exception as e:
                self.ser = None
                msg = str(e)
                if "PermissionError" in msg or "Access is denied" in msg or "busy" in msg.lower():
                    msg += " (another program is probably using the port: close LightBurn, LaserGRBL or a browser tab connected directly)"
                raise RuntimeError(f"Couldn't open {port}: {msg}")
            self.port, self.baud = port, int(baud)
            self._reset_link()
            self.status = None
        self.add_log(f"Port {port} opened at {baud} baud by the LaserForge server. Waiting for GRBL…", "sy")
        threading.Thread(target=self._reader, daemon=True).start()
        threading.Thread(target=self._poller, daemon=True).start()
        threading.Thread(target=self._wake, daemon=True).start()

    def _wake(self):
        ser = self.ser
        time.sleep(0.4)
        if self.ser is ser and not self.heard:
            self.rt(b"\r\n")
        time.sleep(1.1)
        if self.ser is ser and not self.heard:
            self.rt(b"\x18")
        time.sleep(2.5)
        if self.ser is ser and not self.heard:
            if self.raw:
                self.add_log(f"Got data but it isn't GRBL text: {self.raw[:60]!r}. The baud rate is probably wrong; disconnect and use 115200.", "er")
            else:
                self.add_log("The port opened but the laser sent nothing back. Check that the laser is switched on, the baud is 115200, and this is the right port.", "er")

    def disconnect(self):
        with self.lock:
            ser, self.ser = self.ser, None
            self._reset_link()
            self.status = None
        if ser:
            try:
                ser.close()
            except Exception:
                pass
            self.add_log("Disconnected.", "sy")

    def _lost(self, why):
        with self.lock:
            if self.ser is None:
                return
            try:
                self.ser.close()
            except Exception:
                pass
            self.ser = None
            if self.job and not self.job["done"]:
                self.job["aborted"] = True
            self.status = None
        self.add_log(f"Connection to the laser lost: {why}", "er")

    def _write(self, data):
        ser = self.ser
        if not ser:
            return
        try:
            with self.wlock:
                ser.write(data)
        except Exception as e:
            threading.Thread(target=self._lost, args=(str(e),), daemon=True).start()

    def rt(self, data):
        """Real-time command (bypasses the queue): ? ! ~ ctrl-x."""
        self._write(data if isinstance(data, bytes) else data.encode("latin-1"))

    def _poller(self):
        ser = self.ser
        while self.ser is ser and ser is not None:
            self.rt(b"?")
            time.sleep(0.2)

    def _reader(self):
        ser, buf = self.ser, ""
        while self.ser is ser and ser is not None:
            try:
                data = ser.read(512)
            except Exception as e:
                self._lost(str(e))
                return
            if not data:
                continue
            chunk = data.decode("utf-8", errors="replace")
            if not self.heard and len(self.raw) < 200:
                self.raw += chunk
            buf += chunk
            while "\n" in buf:
                line, buf = buf.split("\n", 1)
                line = line.strip()
                if line:
                    self._on_line(line)

    def _on_line(self, line):
        with self.lock:
            if not self.heard and (line[0] == "<" or line == "ok" or re.match(r"^(Grbl|error|ALARM|\[)", line)):
                self.heard = True
                self.add_log("GRBL is responding. Ready.", "sy")
            if line[0] == "<":
                st = parse_status(line)
                if "wco" in st:
                    self.wco = st["wco"]
                if "wpos" not in st and "mpos" in st:
                    st["wpos"] = [v - (self.wco[i] if i < len(self.wco) else 0) for i, v in enumerate(st["mpos"])]
                self.status, self.status_at = st, time.time()
                if st["state"].startswith("Home"):
                    self._homing = True
                elif self._homing and st["state"].startswith("Idle"):
                    self._homing, self.homed = False, True
                    self.add_log("Homed: the laser knows where it is.", "sy")
                elif st["state"].startswith("Alarm"):
                    self.homed = False
                self._track(st)
                # finished = every line acknowledged AND the laser has worked through its buffer
                if self.job and self.job["sent"] and not self.job["done"] and not self.job["aborted"] and st["state"].startswith("Idle"):
                    self.job["done"] = True
                    self.job["finished"] = time.time()
                    self.stats["jobs"] += 1
                    self.add_log(f"Job finished ({fmt_time(time.time() - self.job['started'])}).", "sy")
                return
            if line.startswith("ALARM"):
                if self.skipping:
                    self.skip_alarm = line
                elif self.job and not self.job["done"] and not self.job["aborted"]:
                    # GRBL now rejects everything; stop instead of streaming the rest into errors
                    self.job["aborted"] = True
                    self.queue.clear()
                    self.paused = False
                    code = line.split(":", 1)[1].strip() if ":" in line else ""
                    self.add_log(f"{line}  {ALARMS.get(code, '')} The job was stopped. Check the machine, then press Home "
                                 "before running anything else: the position can't be trusted after an alarm.", "er")
                    return
            if line == "ok" or line.startswith("error"):
                self.ack_at = time.time()
                sent = self.inflight.popleft() if self.inflight else None
                if sent:
                    self.used -= sent["len"]
                if line.startswith("error"):
                    stopped = sent and sent["job"] and self.job and self.job["aborted"]
                    if not stopped:  # lines rejected after an alarm stopped the job aren't worth listing
                        self.add_log(f"{line}  ← {sent['text'] if sent else '?'}", "er")
                    if sent and sent["job"] and self.job and not stopped:
                        self.job["errors"] += 1
                if sent and sent["job"] and self.job:
                    self.job["acked"] += 1
                    self.job["estDone"] += sent.get("t", 0.0)
                    self.job["recent"].append(sent.get("t", 0.0))
                    self.job["estLead"] = sum(self.job["recent"])
                    if self.job["acked"] >= self.job["total"] and not self.job["sent"]:
                        self.job["sent"] = True
                self._pump()
                return
            if line.startswith("Grbl "):
                self.queue.clear(); self.inflight.clear(); self.used = 0
                if self.expect_reset:
                    self.reset_seen = True
                    return
                if self.job and not self.job["done"]:
                    self.job["aborted"] = True
            m = re.match(r"^\$13([01])=([\d.]+)", line)
            if m and float(m.group(2)) > 0:
                if m.group(1) == "0":
                    self.bed_w = float(m.group(2))
                else:
                    self.bed_h = float(m.group(2))
            self.add_log(line)

    def _track(self, st):
        """Running totals for the dashboard: head travel, laser-on time, and a coarse trail of where it fired."""
        now, pos = time.time(), st.get("wpos")
        if not pos:
            return
        fs = st.get("fs") or [0, 0]
        firing = len(fs) > 1 and fs[1] > 0 and not re.match(r"^(Hold|Alarm|Door|Sleep)", st["state"])
        if self._last_pos is not None:
            d = math.hypot(pos[0] - self._last_pos[0], pos[1] - self._last_pos[1])
            if d < 2000:
                self.stats["travel_mm"] += d
            if firing and self._last_t:
                self.stats["fire_s"] += min(1.0, now - self._last_t)
            # 1 mm cells along the path since the last report: 1 = burned, 0 = travelled
            if d < 2000 and (firing or (self.job and not self.job["done"])):
                burn = firing and self._last_fire
                n = max(1, int(d))
                for i in range(n + 1):
                    c = (round(self._last_pos[0] + (pos[0] - self._last_pos[0]) * i / n), round(self._last_pos[1] + (pos[1] - self._last_pos[1]) * i / n))
                    if burn:
                        self.trail[c] = 1
                    elif c not in self.trail:
                        self.trail[c] = 0
        self._last_pos, self._last_t, self._last_fire = pos, now, firing

    # ----- streaming -----
    def _pump(self):
        with self.lock:
            while self.queue and not self.gate:
                t = self.queue[0]
                n = len(t["text"]) + 1
                if self.used + n > RX_BUFFER and self.inflight:
                    break
                self.queue.popleft()
                self.used += n
                t["len"] = n
                self.inflight.append(t)
                self._write((t["text"] + "\n").encode("latin-1", errors="replace"))

    def send(self, text, job=False, seg=-1):
        if not self.ser:
            raise RuntimeError("The laser isn't connected.")
        if text.strip() == "$H":
            self.homed = False
        with self.lock:
            self.queue.append({"text": text, "job": job, "seg": seg, "t": 0.0})
            self._pump()

    def start_job(self, lines, segs, name=""):
        if not self.ser:
            raise RuntimeError("The laser isn't connected.")
        with self.lock:
            if self.job and not self.job["done"] and not self.job["aborted"]:
                raise RuntimeError("A job is already running.")
            ls = [{"text": str(l.get("text", "")).strip(), "seg": int(l.get("seg", -1)), "t": max(0.0, float(l.get("t") or 0))} for l in lines]
            ls = [l for l in ls if l["text"]]
            self.job = {"total": len(ls), "acked": 0, "base": 0, "errors": 0, "started": time.time(), "finished": None, "sent": False, "done": False, "aborted": False,
                        "estDone": 0.0, "estLead": 0.0, "recent": deque(maxlen=PLANNER_DEPTH), "estTotal": sum(l["t"] for l in ls),
                        "lines": ls, "segs": segs or [], "skipped": set(), "skipCount": 0, "name": name}
            self.paused = False
            self.trail = {}
            for l in ls:
                self.queue.append({"text": l["text"], "job": True, "seg": l["seg"], "t": l["t"]})
            self._pump()
        self.add_log(f"Job started: {len(ls):,} lines (streamed by the server)", "sy")

    # ----- save for later -----
    @staticmethod
    def _load_saved():
        try:
            d = json.loads(SAVED.read_text(encoding="utf-8"))
            return {k: d.get(k) for k in ("name", "savedAt", "index", "total", "estDone", "estTotal", "appVersion")}
        except Exception:
            return None

    def park(self):
        """Stop at an exact line and save the job to disk so it can be resumed later, even after a power-off.
        No new lines are sent; GRBL finishes what is already in its buffer, so the stopping line is known exactly."""
        with self.lock:
            j = self.job
            if not j or j["done"] or j["aborted"]:
                raise RuntimeError("There's no running job to save.")
            if self.skipping or self.parking:
                raise RuntimeError("Busy; try again in a moment.")
            self.parking = True
            self.queue.clear()                      # stop feeding; the laser finishes what it already has
        try:
            if self.paused:
                self.rt(b"~"); self.paused = False   # it has to run to empty its buffer
            self.add_log("Saving for later: finishing the moves already sent to the laser…", "sy")
            ok = self._wait(lambda: j["aborted"] or (not self.inflight and bool(self.status) and self.status["state"].startswith("Idle")), 180)
            if j["aborted"]:
                raise RuntimeError("The job stopped (alarm or Stop) before it could be saved.")
            if not ok:
                raise RuntimeError("The laser didn't finish its queued moves, so the job could not be saved. It is still running; use Stop if needed.")
            with self.lock:
                idx = j["acked"] - j["base"]         # every line before this one has been executed
                lines = j["lines"]
                done_t = j["estDone"]
                d = {"app": "LaserForge", "kind": "saved-job", "appVersion": VERSION, "name": j.get("name") or "", "savedAt": time.time(),
                     "index": idx, "total": len(lines), "lines": lines, "segs": j["segs"], "skipped": sorted(j["skipped"]),
                     "estDone": done_t, "estTotal": j["estTotal"]}
                tmp = SAVED.with_suffix(".tmp")
                tmp.write_text(json.dumps(d), encoding="utf-8")
                tmp.replace(SAVED)                   # atomic: never a half-written save file
                j["aborted"], j["parked"] = True, True
                self.saved = self._load_saved()
            self.send("M5")
            pct = 100.0 * idx / max(1, len(lines))
            self.add_log(f"Saved for later at line {idx:,} of {len(lines):,} ({pct:.0f}%). You can switch everything off. "
                         "Don't move the material. To continue: connect, Home, then Resume.", "sy")
            return self.saved
        finally:
            self.parking = False

    def discard_saved(self):
        try:
            SAVED.unlink()
        except FileNotFoundError:
            pass
        self.saved = None
        self.add_log("Discarded the saved job.", "sy")

    def resume_saved(self, force=False):
        if not self.ser:
            raise RuntimeError("Connect the laser first.")
        try:
            d = json.loads(SAVED.read_text(encoding="utf-8"))
        except Exception:
            self.saved = None
            raise RuntimeError("There's no saved job to resume.")
        if self.job and not self.job["done"] and not self.job["aborted"]:
            raise RuntimeError("A job is already running.")
        state = (self.status or {}).get("state", "")
        if state.startswith("Alarm"):
            raise RuntimeError("The laser is locked (Alarm). Press Home first so it knows where it is, then Resume.")
        if not self.homed and not force:
            raise RuntimeError("Press Home first so the laser knows exactly where it is. (Unlock alone isn't enough: the position would be wrong.)")
        lines, idx = d["lines"], int(d["index"])
        # Where the head was, and the speed/power in effect, at the stopping point
        x = y = f = sp = None
        for l in reversed(lines[:idx]):
            t = l["text"]
            if x is None and (m := re.search(r"X(-?[\d.]+)", t)): x = m.group(1)
            if y is None and (m := re.search(r"Y(-?[\d.]+)", t)): y = m.group(1)
            if f is None and (m := re.search(r"F([\d.]+)", t)): f = m.group(1)
            if sp is None and (m := re.search(r"S([\d.]+)", t)): sp = m.group(1)
            if None not in (x, y, f, sp):
                break
        pre = ["G21", "G90", "M4 S0"]
        if x is not None and y is not None:
            pre.append(f"G0 X{x} Y{y}")         # travel to the stopping point with the laser off
        if f is not None:
            pre.append(f"F{f}")
        if sp is not None:
            pre.append(f"S{sp}")
        rest = [{"text": t, "seg": -1, "t": 0.0} for t in pre] + lines[idx:]
        self.start_job(rest, d.get("segs") or [], d.get("name", ""))
        with self.lock:
            j = self.job
            j["skipped"] = set(d.get("skipped") or [])
            before = sum(l.get("t", 0.0) for l in lines[:idx])
            j["estDone"], j["estTotal"] = before, before + sum(l.get("t", 0.0) for l in lines[idx:])
            j["resumedFrom"] = idx / max(1, len(lines))
        try:
            SAVED.unlink()                         # it's running again; a new save will be written if it's stopped again
        except FileNotFoundError:
            pass
        self.saved = None
        self.add_log(f"Resumed '{d.get('name') or 'job'}' from line {idx:,} of {len(lines):,} ({100.0*idx/max(1,len(lines)):.0f}%).", "sy")

    def hold(self):
        self.rt(b"!"); self.paused = True

    def resume(self):
        self.rt(b"~"); self.paused = False

    def stop(self):
        with self.lock:
            if self.job:
                self.job["aborted"] = True
            self.expect_reset = False
            self.queue.clear()
        self.rt(b"!")
        def later():
            time.sleep(0.25)
            self.rt(b"\x18")
            with self.lock:
                self.inflight.clear(); self.used = 0; self.paused = False
                if self.job:
                    self.job["aborted"] = True
        threading.Thread(target=later, daemon=True).start()

    def _wait(self, cond, secs):
        end = time.time() + secs
        while time.time() < end:
            if cond():
                return True
            time.sleep(0.04)
        return cond()

    def skip_shape(self):
        """Stop burning the shape the head is on (and its later passes), then carry on with the rest.
        Feed hold -> find the shape from the head position -> soft reset while held (GRBL keeps position) -> resend the rest."""
        with self.lock:
            j = self.job
            if not j or j["done"] or j["aborted"] or self.skipping or not j["segs"]:
                return None
            self.skipping, self.skip_alarm = True, None
            # Send nothing more until the skip is done: if GRBL's buffer ran dry for a moment it would
            # report Idle, ignore the hold, and start moving again on the next line we sent.
            self.gate = True
        try:
            self.rt(b"!"); self.paused = True
            t_hold = [time.time()]

            def stopped():
                st = (self.status or {}).get("state", "")
                if st.startswith("Hold:0"):
                    return True
                if st.startswith("Idle") and not self.inflight and self.status_at > max(self.ack_at, t_hold[0]) + 0.05:
                    return True   # buffer empty, nothing left to start it again
                if st.startswith(("Run", "Jog")) and time.time() - t_hold[0] > 0.3:
                    self.rt(b"!"); t_hold[0] = time.time()   # it was Idle when the hold arrived; hold again
                return False
            if not self._wait(stopped, 8):
                raise RuntimeError("The laser did not come to a stop, so nothing was skipped. The job is paused; press Resume or Stop.")
            t0 = time.time()
            self._wait(lambda: self.status_at > t0 + 0.05, 1.5)
            with self.lock:
                pos = (self.status or {}).get("wpos") or [0, 0]
                acked = j["acked"] - j["base"]
                lo, hi = max(0, acked - 120), min(len(j["lines"]) - 1, max(0, acked - 1))
                cands, seen = [], set()
                for i in range(lo, hi + 1):
                    sg = j["lines"][i]["seg"]
                    if sg < 0 or sg in seen:
                        continue
                    seen.add(sg)
                    d, at_end = seg_distance(j["segs"][sg], pos)
                    cands.append((sg, d, at_end))
                if not cands:
                    raise RuntimeError("Couldn't tell which shape is burning, so nothing was skipped. The job is paused; press Resume or Stop.")
                dmin = min(c[1] for c in cands)
                near = [c for c in cands if c[1] <= dmin + 0.05]
                best = next((c for c in near if not c[2]), near[-1])[0]
                g = j["segs"][best]
                j["skipped"].add(g["key"])
                last = max(i for i, l in enumerate(j["lines"]) if l["seg"] == best)
                rest = [l for l in j["lines"][last + 1:] if l["seg"] < 0 or j["segs"][l["seg"]]["key"] not in j["skipped"]]
                nxt = next((l for l in rest if l["seg"] >= 0), None)
                self.expect_reset, self.reset_seen = True, False
                self.queue.clear(); self.inflight.clear(); self.used = 0
            self.rt(b"\x18")
            back = self._wait(lambda: self.reset_seen, 5)
            self.expect_reset = False
            if not back:
                j["aborted"] = True
                raise RuntimeError("GRBL did not come back after the reset. The job was stopped; check the machine and home it.")
            self._wait(lambda: self.status_at > time.time() - 0.3 and self.status, 1)
            time.sleep(0.15)
            if self.skip_alarm or (self.status and self.status["state"].startswith("Alarm")):
                j["aborted"] = True
                raise RuntimeError(f"GRBL raised an alarm during the skip{' (' + self.skip_alarm + ')' if self.skip_alarm else ''}. The job was stopped; home the machine before continuing.")
            with self.lock:
                if j["aborted"]:
                    return None
                lines = [{"text": "G21", "seg": -1, "t": 0.0}, {"text": "G90", "seg": -1, "t": 0.0}, {"text": "M4 S0", "seg": -1, "t": 0.0}] + rest
                j["lines"], j["base"], j["total"], j["sent"] = lines, j["acked"], j["acked"] + len(lines), False
                j["skipCount"] += 1
                j["estTotal"] = j["estDone"] + sum(l.get("t", 0.0) for l in lines)
                j["recent"].clear(); j["estLead"] = 0.0   # the reset emptied GRBL's planner
                self.paused = False
                self.gate = False
                for l in lines:
                    self.queue.append({"text": l["text"], "job": True, "seg": l["seg"], "t": l.get("t", 0.0)})
                self._pump()
            label = f"{g['name']} and its remaining passes" if g.get("passes", 1) > 1 else g["name"]
            return {"label": label, "next": j["segs"][nxt["seg"]]["label"] if nxt else None}
        except RuntimeError:
            raise
        except Exception as e:  # never leave the user guessing
            raise RuntimeError(f"The skip failed ({e}). The job is paused; press Resume or Stop.")
        finally:
            self.skipping = False
            self.expect_reset = False
            if self.gate:   # the skip failed: let the paused job carry on when Resume is pressed
                self.gate = False
                self._pump()


def fmt_time(sec):
    sec = int(round(sec)); h, m, s = sec // 3600, sec % 3600 // 60, sec % 60
    return f"{h}h {m}m" if h else f"{m}m {s}s" if m else f"{s}s"


MACHINE = Machine()


# ---------------------------------------------------------------------------
# Console dashboard: a read-only live view in the server's own window (turn off with --plain)
# ---------------------------------------------------------------------------
ESC = "\x1b["
C = {"rst": ESC + "0m", "b": ESC + "1m", "dim": ESC + "2m", "red": ESC + "31m", "grn": ESC + "32m", "yel": ESC + "33m",
     "blu": ESC + "94m", "mag": ESC + "35m", "cyn": ESC + "36m", "org": ESC + "38;5;208m", "gry": ESC + "90m"}
ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
SPARK = "▁▂▃▄▅▆▇█"


def vlen(s):
    return len(ANSI_RE.sub("", s))


def fit(s, w):
    """Pad or cut a string with colour codes to exactly w visible characters."""
    out, n, i = [], 0, 0
    while i < len(s) and n < w:
        m = ANSI_RE.match(s, i)
        if m:
            out.append(m.group(0)); i = m.end(); continue
        out.append(s[i]); n += 1; i += 1
    return "".join(out) + C["rst"] + " " * (w - n)


def enable_ansi():
    if os.name != "nt":
        return True
    try:  # turn on colour/cursor codes in the Windows console
        import ctypes
        k = ctypes.windll.kernel32
        h = k.GetStdHandle(-11)
        mode = ctypes.c_uint32()
        if not k.GetConsoleMode(h, ctypes.byref(mode)):
            return False
        return bool(k.SetConsoleMode(h, mode.value | 0x0004))
    except Exception:
        return False


def bar(frac, w, full="█", empty="░", col="org"):
    frac = max(0.0, min(1.0, frac))
    n = int(round(frac * w))
    return C[col] + full * n + C["gry"] + empty * (w - n) + C["rst"]


class Dashboard:
    def __init__(self, machine, url):
        self.m, self.url, self.t0 = machine, url, time.time()
        self.rates = deque(maxlen=60)          # lines acknowledged per second, last minute
        self.last_acked, self.last_tick = 0, time.time()
        self.eta_samples = deque()             # (time, estimated seconds burned) while running
        self.eta_key = None

    def start(self):
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        sys.stdout.write("\x1b[?25l\x1b[2J")  # hide cursor, clear
        while True:
            try:
                frame = self.render()
                sys.stdout.write("\x1b[H" + "\n".join(frame) + "\x1b[J")
                sys.stdout.flush()
            except Exception as e:  # never take the server down for a drawing problem
                sys.stdout.write(f"\x1b[H\x1b[2Jdashboard error: {e}\n")
            time.sleep(0.25)

    @staticmethod
    def restore():
        sys.stdout.write("\x1b[0m\x1b[?25h\n")
        sys.stdout.flush()

    def time_left(self, j, state):
        if not j or not j.get("estTotal") or j["done"] or j["aborted"]:
            return None
        now, done = time.time(), max(0.0, j["estDone"] - j.get("estLead", 0.0))
        if self.eta_key != j["started"]:
            self.eta_key, self.eta_samples = j["started"], deque()
        s = self.eta_samples
        if state.startswith("Run") and not self.m.paused and (not s or now - s[-1][0] >= 0.2):
            s.append((now, done))
        while s and now - s[0][0] > 180:
            s.popleft()
        rate = 1.0
        if len(s) > 2:
            dt, de = s[-1][0] - s[0][0], s[-1][1] - s[0][1]
            if dt >= 3 and de > 0:
                w = min(1.0, dt / 10)
                rate = (1 - w) + w * max(0.1, min(5.0, de / dt))
        return max(0.0, (j["estTotal"] - done) / rate)

    def render(self):
        m = self.m
        cols, rows = shutil.get_terminal_size((100, 32))
        W = max(60, cols - 1)
        with m.lock:
            st = dict(m.status) if m.status else None
            j = m.job
            job = None if not j else {k: j.get(k) for k in ("total", "acked", "errors", "done", "aborted", "skipCount", "started", "finished", "name", "estDone", "estLead", "estTotal", "sent", "parked")}
            saved = m.saved
            log = list(m.log)[-8:]
            trail, bed = dict(m.trail), (m.bed_w, m.bed_h)
            jb = None
            if j and j["segs"]:
                bbs = [g["bb"] for g in j["segs"] if g.get("bb")]
                if bbs:
                    jb = [min(b[0] for b in bbs), min(b[1] for b in bbs), max(b[2] for b in bbs), max(b[3] for b in bbs)]
            stats = dict(m.stats)
            connected, port, baud, paused = m.ser is not None, m.port, m.baud, m.paused
            viewers = sum(1 for t in m.viewers.values() if time.time() - t < 3)
        now = time.time()
        if now - self.last_tick >= 1.0:  # throughput sample once a second
            acked = job["acked"] if job else 0
            self.rates.append(max(0, acked - self.last_acked) / (now - self.last_tick) if job else 0)
            self.last_acked, self.last_tick = acked, now
        state = (st or {}).get("state", "—")
        fs = (st or {}).get("fs") or [0, 0]
        firing = connected and len(fs) > 1 and fs[1] > 0 and not re.match(r"^(Hold|Alarm|Door|Sleep)", state)
        pos = (st or {}).get("wpos") or [0, 0, 0]

        L = []
        title = f" {C['b']}Laser{C['org']}Forge{C['rst']}{C['dim']} v{VERSION}{C['rst']} "
        lan = f"  LAN code {C['b']}{ACCESS_CODE}{C['rst']}" if LAN else ""
        right = f" {self.url}{lan}  {time.strftime('%H:%M:%S')} "
        L.append("╭─" + title + "─" * max(1, W - 4 - vlen(title) - vlen(right)) + right + "─╮")
        row = lambda s: "│ " + fit(s, W - 4) + " │"
        sep = lambda name: "├─" + f" {C['dim']}{name}{C['rst']} " + "─" * max(1, W - 5 - len(name)) + "┤"

        # ---- laser
        if connected:
            scol = "grn" if state.startswith("Idle") else "yel" if re.match(r"^(Run|Jog|Home|Hold)", state) else "red"
            fire = f"{C['blu']}{C['b']}◉ FIRING{C['rst']}" if firing else f"{C['gry']}○ laser off{C['rst']}"
            L.append(row(f"{C['grn']}● Connected{C['rst']} {port} @ {baud}    State {C[scol]}{C['b']}{state}{C['rst']}{'  (paused)' if paused else ''}    {fire}"))
            pw = (fs[1] / 1000.0) if len(fs) > 1 else 0
            L.append(row(f"Head  X {C['b']}{pos[0]:8.2f}{C['rst']}  Y {C['b']}{pos[1]:8.2f}{C['rst']}    Feed {fs[0]:5.0f} mm/min    Power {bar(pw, 20, col='blu' if firing else 'gry')} {pw*100:3.0f}%"))
        else:
            hint = "ready: connect from the browser" if HAVE_SERIAL else f"{C['yel']}not available: pip install pyserial{C['rst']}"
            L.append(row(f"{C['gry']}○ Laser not connected{C['rst']}    Server laser control {hint}"))
            L.append(row(""))

        # ---- job
        L.append(sep("JOB"))
        if job:
            frac = job["acked"] / max(1, job["total"])
            label = "Saved" if job.get("parked") else "Stopped" if job["aborted"] else "Finished" if job["done"] else "Paused" if paused else "Finishing" if job["sent"] else "Running"
            lcol = "red" if job["aborted"] else "grn" if job["done"] else "yel" if paused else "org"
            name = job.get("name") or "untitled"
            L.append(row(f"{C[lcol]}{C['b']}{label:<9}{C['rst']} {name[:30]:<30}  {bar(frac, max(10, W - 66))} {frac*100:5.1f}%"))
            left = self.time_left(job, state)
            el = (job["finished"] or now) - job["started"]
            t = f"{C['b']}{fmt_time(left)}{C['rst']} left" if left is not None else f"took {C['b']}{fmt_time(el)}{C['rst']}" if job["done"] else ""
            L.append(row(f"          {job['acked']:,} / {job['total']:,} lines    {t}    {fmt_time(el)} elapsed    {job['skipCount']} skipped    {job['errors']} errors"))
        else:
            L.append(row(f"{C['gry']}No job yet. Press Start in the browser.{C['rst']}"))
            L.append(row(""))
        if saved and not (job and not job["done"] and not job["aborted"]):
            pct = 100.0 * saved["index"] / max(1, saved["total"])
            L.append(row(f"{C['yel']}{C['b']}Saved for later{C['rst']}  {(saved.get('name') or 'untitled')[:30]}  {pct:.0f}% done  "
                         f"(saved {time.strftime('%a %H:%M', time.localtime(saved['savedAt']))}). Connect, Home, then Resume in the browser."))

        # ---- throughput + bed map side by side
        L.append(sep("ACTIVITY"))
        map_w = max(0, min(64, W - 4 - 52))           # bed map beside the stats when there's room
        if map_w < 24:
            map_w = 0
        map_h = max(6, min(rows - 22, int(map_w * (bed[1] / max(1, bed[0])) / 2))) if map_w else 0
        left_lines = []
        rs = list(self.rates)
        peak = max(rs) if rs and max(rs) > 0 else 1
        spark = "".join(SPARK[min(7, int(v / peak * 7.999))] for v in rs[-(W - map_w - 30):]) if rs else ""
        left_lines.append(f"Lines/s  {C['cyn']}{spark}{C['rst']}  {rs[-1] if rs else 0:5.0f}/s")
        left_lines.append("")
        up = now - self.t0
        left_lines.append(f"Uptime          {C['b']}{fmt_time(up)}{C['rst']}")
        left_lines.append(f"Jobs finished   {C['b']}{stats['jobs']}{C['rst']}")
        left_lines.append(f"Laser on        {C['b']}{fmt_time(stats['fire_s'])}{C['rst']}")
        left_lines.append(f"Head travel     {C['b']}{stats['travel_mm']/1000:.2f} m{C['rst']}")
        left_lines.append(f"Browsers        {C['b']}{viewers}{C['rst']} watching")
        mp = []
        if map_w:
            # view: the job's area (padded) while there is a job, else the whole bed; characters are ~2x taller than wide
            if jb and jb[2] > jb[0] and jb[3] > jb[1]:
                pad = max(3.0, 0.08 * max(jb[2] - jb[0], jb[3] - jb[1]))
                vx0, vy0, vx1, vy1 = jb[0] - pad, jb[1] - pad, jb[2] + pad, jb[3] + pad
                lab = f" job area {jb[2]-jb[0]:.0f}×{jb[3]-jb[1]:.0f} mm "
            else:
                vx0, vy0, vx1, vy1 = 0.0, 0.0, bed[0], bed[1]
                lab = f" bed {bed[0]:.0f}×{bed[1]:.0f} mm "
            sc = max((vx1 - vx0) / map_w, (vy1 - vy0) / (map_h * 2))      # mm per column (rows are 2*sc)
            cx0, cy1 = (vx0 + vx1) / 2 - sc * map_w / 2, (vy0 + vy1) / 2 + sc * map_h      # top-left corner of the view
            burned, seen = {}, set()
            for (tx, ty), b in trail.items():
                gx, gy = int((tx - cx0) / sc), int((cy1 - ty) / (2 * sc))
                if 0 <= gx < map_w and 0 <= gy < map_h:
                    if b:
                        burned[(gx, gy)] = burned.get((gx, gy), 0) + 1
                    seen.add((gx, gy))
            cap = max(1.0, sc * 2 * sc)                                          # 1 mm cells that fit in one character
            grid = [[" "] * map_w for _ in range(map_h)]
            for (gx, gy) in seen:
                f = burned.get((gx, gy), 0) / cap
                grid[gy][gx] = (C["org"] + ("░" if f < 0.25 else "▒" if f < 0.5 else "▓" if f < 0.8 else "█") + C["rst"]) if f > 0 else C["gry"] + "·" + C["rst"]
            if connected:
                hx, hy = int((pos[0] - cx0) / sc), int((cy1 - pos[1]) / (2 * sc))
                if 0 <= hx < map_w and 0 <= hy < map_h:
                    grid[hy][hx] = (C["blu"] + C["b"] + "◉" if firing else C["grn"] + "+") + C["rst"]
            mp.append(C["gry"] + "┌" + lab + "─" * max(0, map_w - len(lab)) + "┐" + C["rst"])
            for r in grid:
                mp.append(C["gry"] + "│" + C["rst"] + "".join(r) + C["gry"] + "│" + C["rst"])
            mp.append(C["gry"] + "└" + "─" * map_w + "┘" + C["rst"])
        n = max(len(left_lines), len(mp))
        lw = W - 4 - (map_w + 4 if map_w else 0)
        for i in range(n):
            a = left_lines[i] if i < len(left_lines) else ""
            b = mp[i] if i < len(mp) else ""
            L.append(row(fit(a, lw) + ("  " + b if map_w else "")))

        # ---- log
        L.append(sep("LOG"))
        room = max(3, rows - len(L) - 3)
        for e in log[-room:]:
            col = {"er": "red", "sy": "gry", "tx": "cyn"}.get(e["cls"], "rst")
            L.append(row(f"{C['dim']}{time.strftime('%H:%M:%S', time.localtime(e.get('ts', now)))}{C['rst']} {C[col]}{e['text']}{C['rst']}"))
        L.append("╰" + "─" * (W - 2) + "╯")
        L.append(f"{C['dim']} Ctrl+C stops the server (and any running job). Start with --plain for simple output.{C['rst']}")
        return [fit(x, cols - 1) for x in L[: max(5, rows - 1)]]


class Handler(BaseHTTPRequestHandler):
    server_version = "LaserForge"

    def log_message(self, fmt, *args):  # keep the terminal quiet
        pass

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def is_local(self):
        ip = self.client_address[0]
        return ip == "::1" or ip.startswith("127.") or ip.startswith("::ffff:127.")

    def has_access_cookie(self):
        for part in self.headers.get("Cookie", "").split(";"):
            name, _, value = part.strip().partition("=")
            if name == COOKIE and hmac.compare_digest(value, ACCESS_TOKEN):
                return True
        return False

    def host_ok(self):
        """May this request use LaserForge? Sends the error (or the login page) itself when not."""
        if self.is_local():
            # Blocks other websites from reaching this server through DNS tricks.
            if self.headers.get("Host", "") in ALLOWED_HOSTS:
                return True
            if not LAN:
                self.send_json(403, {"error": "Forbidden host"})
                return False
            # In LAN mode someone on this computer may use its network name; treat them like a LAN visitor.
        if LAN and self.has_access_cookie():
            return True
        if not LAN:
            self.send_json(403, {"error": "Forbidden"})
        elif self.command == "GET" and not self.path.startswith(("/api/", "/vendor/")):
            self.send_login(401)
        else:
            self.send_json(401, {"error": "Enter the access code first: reload the page."})
        return False

    def send_login(self, code, message=""):
        body = LOGIN_PAGE.replace("{msg}", f'<p class="err">{message}</p>' if message else "").encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def login(self):
        ip = self.client_address[0]
        now = time.time()
        with FAILED_LOCK:
            tries = FAILED[ip] = [t for t in FAILED.get(ip, []) if now - t < TRY_WINDOW]
            locked = len(tries) >= MAX_TRIES
        if locked:
            wait = int(TRY_WINDOW - (now - tries[0])) // 60 + 1
            return self.send_login(429, f"Too many wrong codes. Try again in about {wait} minute{'s' if wait != 1 else ''}.")
        try:
            length = int(self.headers.get("Content-Length") or 0)
            form = parse_qs(self.rfile.read(min(length, 2000)).decode("utf-8", "replace"))
        except ValueError:
            form = {}
        entered = normalize_code((form.get("code") or [""])[0])
        if entered and hmac.compare_digest(entered.encode(), normalize_code(ACCESS_CODE).encode()):
            with FAILED_LOCK:
                FAILED.pop(ip, None)
            self.send_response(303)
            self.send_header("Location", "/")
            self.send_header("Set-Cookie", f"{COOKIE}={ACCESS_TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        with FAILED_LOCK:
            FAILED.setdefault(ip, []).append(now)
        time.sleep(0.5)  # slows down guessing
        self.send_login(401, "That code isn't right. Check the LaserForge window on the laser computer.")

    def send_static(self, folder, rel, cache):
        """Serve a file from folder (app/ or vendor/), never anything outside it."""
        root = folder.resolve()
        try:
            target = (root / unquote(rel)).resolve()
        except (OSError, ValueError):
            return self.send_json(404, {"error": "Not found"})
        ctype = CONTENT_TYPES.get(target.suffix.lower())
        if root not in target.parents or not ctype or not target.is_file():
            return self.send_json(404, {"error": "Not found"})
        body = target.read_bytes()
        if target == APP.resolve():
            body = body.replace(b"{{VERSION}}", VERSION.encode())
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def read_preset(self):
        """Parse and validate the JSON body. Returns the row dict, or None after sending an error."""
        # Requiring JSON means another website can't send this without the browser blocking it.
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            self.send_json(415, {"error": "Expected application/json"})
            return None
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 100_000:
                raise ValueError("Request too large")
            return clean(json.loads(self.rfile.read(length) or b"null"))
        except ValueError as e:  # includes bad JSON
            self.send_json(400, {"error": str(e)})
            return None

    def preset_id(self):
        prefix = "/api/presets/"
        if not self.path.startswith(prefix):
            self.send_json(404, {"error": "Not found"})
            return None
        try:
            return int(self.path[len(prefix):])
        except ValueError:
            self.send_json(400, {"error": "Bad preset id"})
            return None

    def do_GET(self):
        if not self.host_ok():
            return
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            self.send_static(APP_DIR, "index.html", "no-store")
        elif path == "/laserforge.html":   # the page's address before 0.22; keep old bookmarks working
            self.send_response(301)
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif path.startswith("/vendor/"):
            self.send_static(VENDOR, path[len("/vendor/"):], "max-age=86400")
        elif path == "/api/machine":
            MACHINE.viewers[(self.client_address[0], self.headers.get("User-Agent", ""))] = time.time()
            self.send_json(200, MACHINE.snapshot())
        elif path == "/api/machine/ports":
            self.send_json(200, {"available": HAVE_SERIAL, "ports": MACHINE.ports()})
        elif path == "/api/machine/log":
            q = self.path.split("?", 1)[1] if "?" in self.path else ""
            since = int(re.search(r"since=(\d+)", q).group(1)) if re.search(r"since=(\d+)", q) else 0
            self.send_json(200, MACHINE.log_since(since))
        elif path == "/api/settings":
            self.send_json(200, load_settings())
        elif path == "/api/presets":
            con = connect()
            try:
                rows = con.execute("SELECT * FROM presets ORDER BY material, thickness, title").fetchall()
            finally:
                con.close()
            self.send_json(200, [to_api(r) for r in rows])
        elif not path.startswith("/api/"):
            self.send_static(APP_DIR, path.lstrip("/"), "no-cache")   # style.css, js/*.js
        else:
            self.send_json(404, {"error": "Not found"})

    def read_json(self, limit, obj=True):
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            self.send_json(415, {"error": "Expected application/json"})
            return None
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > limit:
                raise ValueError("Request too large")
            data = json.loads(self.rfile.read(length) or b"{}")
            if obj and not isinstance(data, dict):
                raise ValueError("Expected a JSON object")
            return data
        except ValueError as e:
            self.send_json(400, {"error": str(e)})
            return None

    def machine_post(self, action):
        data = self.read_json(400_000_000 if action == "job" else 100_000)
        if data is None:
            return
        try:
            if action == "connect":
                MACHINE.connect(str(data.get("port", "")).strip(), int(data.get("baud", 115200)))
            elif action == "disconnect":
                MACHINE.disconnect()
            elif action == "send":
                line = str(data.get("line", "")).strip()
                if line:
                    MACHINE.send(line)
            elif action == "realtime":
                ch = str(data.get("ch", ""))
                if ch not in ("?", "!", "~", "\x18", "\r\n", "\x85"):
                    raise ValueError("Unknown real-time command")
                MACHINE.rt(ch.encode("latin-1"))
            elif action == "job":
                lines, segs = data.get("lines"), data.get("segs") or []
                if not isinstance(lines, list) or not isinstance(segs, list):
                    raise ValueError("Expected lines and segs lists")
                MACHINE.start_job(lines, segs, str(data.get("name", ""))[:100])
            elif action == "hold":
                MACHINE.hold()
            elif action == "resume":
                MACHINE.resume()
            elif action == "stop":
                MACHINE.stop()
            elif action == "park":
                return self.send_json(200, {"saved": MACHINE.park()})
            elif action == "resume-saved":
                MACHINE.resume_saved(bool(data.get("force")))
            elif action == "discard-saved":
                MACHINE.discard_saved()
            elif action == "skip":
                return self.send_json(200, {"result": MACHINE.skip_shape()})
            else:
                return self.send_json(404, {"error": "Not found"})
        except (RuntimeError, ValueError) as e:
            return self.send_json(409, {"error": str(e)})
        self.send_json(200, MACHINE.snapshot())

    def do_POST(self):
        """Machine commands, or create/replace a preset with the same material + thickness + name."""
        if LAN and self.path == "/login":
            return self.login()
        if not self.host_ok():
            return
        if self.path.startswith("/api/machine/"):
            return self.machine_post(self.path[len("/api/machine/"):])
        if self.path != "/api/presets":
            return self.send_json(404, {"error": "Not found"})
        row = self.read_preset()
        if row is None:
            return
        cols = list(row)
        updates = ", ".join(f"{c} = excluded.{c}" for c in cols)
        sql = (f"INSERT INTO presets ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))}) "
               f"ON CONFLICT (material, thickness, title) DO UPDATE SET {updates}, updated_at = CURRENT_TIMESTAMP")
        con = connect()
        try:
            with con:
                con.execute(sql, list(row.values()))
            saved = con.execute("SELECT * FROM presets WHERE material = ? AND thickness = ? AND title = ?",
                                (row["material"], row["thickness"], row["title"])).fetchone()
        finally:
            con.close()
        self.send_json(200, to_api(saved))

    def do_PUT(self):
        """Change one existing preset (rename it, or replace its settings), or save a setting."""
        if not self.host_ok():
            return
        if self.path.startswith("/api/settings/"):
            data = self.read_json(1_000_000, obj=False)
            if data is None:
                return
            key = self.path[len("/api/settings/"):]
            try:
                value = clean_setting(key, data)
            except ValueError as e:
                return self.send_json(404 if str(e) == "Unknown setting" else 400, {"error": str(e)})
            save_setting(key, value)
            return self.send_json(200, {key: value})
        preset_id = self.preset_id()
        if preset_id is None:
            return
        row = self.read_preset()
        if row is None:
            return
        con = connect()
        try:
            if not fetch(con, preset_id):
                return self.send_json(404, {"error": "That preset no longer exists"})
            try:
                with con:
                    con.execute(f"UPDATE presets SET {', '.join(f'{c} = ?' for c in row)}, "
                                f"updated_at = CURRENT_TIMESTAMP WHERE id = ?", [*row.values(), preset_id])
            except sqlite3.IntegrityError:
                return self.send_json(409, {"error": "Another preset already has that material, thickness and name"})
            self.send_json(200, to_api(fetch(con, preset_id)))
        finally:
            con.close()

    def do_DELETE(self):
        if not self.host_ok():
            return
        preset_id = self.preset_id()
        if preset_id is None:
            return
        con = connect()
        try:
            with con:
                deleted = con.execute("DELETE FROM presets WHERE id = ?", (preset_id,)).rowcount
        finally:
            con.close()
        self.send_json(200 if deleted else 404, {"deleted": deleted})


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        # A browser tab closing mid-request is normal; don't print a traceback for it.
        if isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def main():
    if not APP.exists():
        print(f"Can't find app/index.html. Keep the app/ folder in the same folder as this script: {HERE}")
        sys.exit(1)
    DATA.mkdir(parents=True, exist_ok=True)
    init_db()
    try:
        server = Server(("0.0.0.0" if LAN else HOST, PORT), Handler)
    except OSError:
        print(f"Port {PORT} is already in use. Is LaserForge already running in another window?")
        sys.exit(1)
    url = f"http://localhost:{PORT}/"
    dash = sys.stdout.isatty() and "--plain" not in sys.argv and enable_ansi()
    print(f"LaserForge v{VERSION} is running at {url}")
    print(f"Material library is saved in {DB}")
    print("Open that address in Chrome or Edge. Press Ctrl+C here to stop.")
    if LAN:
        print(f"LAN mode: other computers can open http://<this computer's name>:{PORT}/")
        print(f"          Access code for other computers: {ACCESS_CODE}   (change it with --code=NEWCODE)")
    if not (VENDOR / "react.production.min.js").exists():
        print(f"Note: the {VENDOR.name}/ folder is missing, so the page will need the internet to load its libraries.")
    print("Laser control by the server:", "ready" if HAVE_SERIAL else "not available (run: pip install pyserial)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    if dash:
        time.sleep(1.2)  # let the startup lines be read for a moment
        Dashboard(MACHINE, url).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        if dash:
            Dashboard.restore()
            sys.stdout.write("\x1b[2J\x1b[H")
        if MACHINE.job and not MACHINE.job["done"] and not MACHINE.job["aborted"]:
            print("\nA job is still running; it will stop when the server exits.")
        MACHINE.disconnect()
        print("\nStopped.")


if __name__ == "__main__":
    main()
