#!/usr/bin/env python3
"""A small GRBL 1.1 simulator on a pseudo-terminal, for testing LaserForge without a laser.

    python3 grblsim.py PORT_FILE EXEC_LOG [SLOW] [alarm]

  PORT_FILE  the simulator writes the device path here (e.g. /dev/pts/3); connect LaserForge to it
  EXEC_LOG   every move the "machine" finishes is appended here, one line each, plus markers:
             <RESET> soft reset, <HOMED> homing done, <ALARM:n> an alarm stopped the machine,
             <REJECTED> line  G-code refused because the machine was in Alarm
  SLOW       0 (default) = every move takes 12 ms; otherwise real move time x SLOW (0.1 = 10x faster)
  alarm      start in the Alarm state, like a GRBL with homing enabled at power-up

Send the process SIGUSR1 to raise ALARM:1 (hard limit) in the middle of whatever it is doing.

What it models: the 127-byte-style flow control as a 15-block planner that only acknowledges a
line when there is room, feed hold (!), resume (~), soft reset (Ctrl-X; keeps the position when
the machine was held, raises ALARM:3 when it was moving), $H homing, $X unlock, status reports
(?) with WPos and FS, and error:9 for G-code sent while in Alarm.

Needs a POSIX system (Linux, macOS or WSL) for the pseudo-terminal.
"""
import os
import re
import signal
import sys
import threading
import time
import tty

master, slave = os.openpty()
tty.setraw(master)
tty.setraw(slave)
open(sys.argv[1], "w").write(os.ttyname(slave))   # tell the test which port to use
log = open(sys.argv[2], "w")
SLOW = float(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else 0
lock = threading.Lock()
st = {"state": "Alarm" if "alarm" in sys.argv[4:] else "Idle", "pos": [0.0, 0.0], "S": 0, "F": 1000.0}
planner, pending = [], []
moving = None
alarm_requested = threading.Event()


def say(text):
    os.write(master, (text + "\r\n").encode())


def note(marker):
    log.write(marker + "\n")
    log.flush()


def parse(line):
    x, y, s = re.search(r"X(-?[\d.]+)", line), re.search(r"Y(-?[\d.]+)", line), re.search(r"S(\d+)", line)
    return {"l": line, "x": float(x.group(1)) if x else None, "y": float(y.group(1)) if y else None,
            "s": int(s.group(1)) if s else None}


def admit():
    while pending and len(planner) < 15:
        planner.append(parse(pending.pop(0)))
        say("ok")


def raise_alarm(code):
    """Like a limit switch tripping: stop dead, forget everything queued, lock until $X or $H."""
    global moving
    planner.clear()
    pending.clear()
    moving = None
    st["state"], st["S"] = "Alarm", 0
    note(f"<ALARM:{code}>")
    say(f"ALARM:{code}")


def run():
    global moving
    while True:
        time.sleep(0.004)
        with lock:
            if alarm_requested.is_set():
                alarm_requested.clear()
                raise_alarm(1)
                continue
            if st["state"].startswith("Hold") or st["state"] == "Alarm":
                if st["state"] == "Hold:1":
                    st["state"] = "Hold:0"
                continue
            if not moving and planner:
                m = planner.pop(0)
                moving = dict(m, frm=st["pos"][:], t0=time.time())
                st["state"] = "Run"
                f = re.search(r"F([\d.]+)", m["l"])
                if f:
                    st["F"] = float(f.group(1))
                tx = m["x"] if m["x"] is not None else st["pos"][0]
                ty = m["y"] if m["y"] is not None else st["pos"][1]
                dist = ((tx - st["pos"][0]) ** 2 + (ty - st["pos"][1]) ** 2) ** 0.5
                rate = 6000.0 if m["l"].startswith("G0") else st["F"]
                moving["dur"] = dist / rate * 60 * SLOW if SLOW else 0.012
                if m["s"] is not None:
                    st["S"] = m["s"]
                if m["l"].startswith("M5"):
                    st["S"] = 0
                admit()
            if moving:
                k = min(1, (time.time() - moving["t0"]) / moving["dur"]) if moving["dur"] > 0 else 1
                tx = moving["x"] if moving["x"] is not None else moving["frm"][0]
                ty = moving["y"] if moving["y"] is not None else moving["frm"][1]
                st["pos"] = [moving["frm"][0] + (tx - moving["frm"][0]) * k, moving["frm"][1] + (ty - moving["frm"][1]) * k]
                if k >= 1:
                    note(moving["l"])
                    moving = None
                    if not planner and not pending:
                        st["state"] = "Idle"


# The handler only sets a flag: the machine thread raises the alarm, so no lock is taken in a signal handler.
signal.signal(signal.SIGUSR1, lambda *_: alarm_requested.set())
threading.Thread(target=run, daemon=True).start()
say("Grbl 1.1h ['$' for help]")
if st["state"] == "Alarm":
    say("[MSG:'$H'|'$X' to unlock]")

buf = ""
while True:
    try:
        data = os.read(master, 4096).decode(errors="replace")
    except InterruptedError:
        continue
    with lock:
        for ch in data:
            if ch == "?":
                p = st["pos"]
                say(f"<{st['state']}|WPos:{p[0]:.3f},{p[1]:.3f},0.000|FS:{st['F']:.0f},{st['S'] if st['state'] == 'Run' else 0}>")
                continue
            if ch == "!":
                if st["state"] == "Run":
                    st["state"] = "Hold:1"
                continue
            if ch == "~":
                if st["state"].startswith("Hold"):
                    st["state"] = "Run" if (planner or moving) else "Idle"
                continue
            if ch == "\x18":
                was_alarm = st["state"] == "Alarm"
                if st["state"] == "Run":
                    say("ALARM:3")
                planner.clear()
                pending.clear()
                moving = None
                st["state"] = "Alarm" if was_alarm else "Idle"
                note("<RESET>")
                threading.Timer(0.03, lambda: say("Grbl 1.1h ['$' for help]")).start()
                continue
            buf += ch
            if ch != "\n":
                continue
            line, buf = buf.strip(), ""
            if not line:
                continue
            if line == "$H":
                st["state"] = "Home"

                def homed():
                    with lock:
                        st["pos"], st["state"] = [0.0, 0.0], "Idle"
                        note("<HOMED>")
                    say("ok")
                threading.Timer(0.6, homed).start()
                continue
            if line == "$X":
                if st["state"] == "Alarm":
                    st["state"] = "Idle"
                    say("[MSG:Caution: Unlocked]")
                say("ok")
                continue
            if st["state"] == "Alarm":
                note(f"<REJECTED> {line}")   # GRBL refuses G-code while in Alarm
                say("error:9")
                continue
            pending.append(line)
            admit()
