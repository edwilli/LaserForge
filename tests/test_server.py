"""Server checks that don't need a browser: the --lan access code, host checks and vendor/ files.

    python3 -m unittest tests/test_server.py      (from the repo folder)
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = os.path.join(ROOT, "laserforge_server.py")


def lan_ip():
    """This computer's address on the network (not 127.x), or None."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))   # no packet is sent; this just picks the outgoing interface
        ip = s.getsockname()[0]
        return None if ip.startswith("127.") else ip
    except OSError:
        return None
    finally:
        s.close()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def call(url, data=None, headers=None):
    """Returns (status, headers, body) without raising on HTTP errors or following redirects."""
    req = urllib.request.Request(url, data=data, headers=headers or {})
    try:
        with OPENER.open(req, timeout=5) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def start(port, data, *args):
    proc = subprocess.Popen([sys.executable, SERVER, "--no-browser", "--plain", f"--port={port}", f"--data={data}", *args],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/machine", timeout=1)
            return proc
        except urllib.error.HTTPError:
            return proc          # answering (e.g. 401) counts as started
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError("server did not start")


class LocalOnly(unittest.TestCase):
    """Default mode: only this computer, and only through localhost (blocks DNS-rebinding tricks)."""

    @classmethod
    def setUpClass(cls):
        cls.data = tempfile.mkdtemp()
        cls.proc = start(8768, cls.data)
        cls.url = "http://127.0.0.1:8768"

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate(); cls.proc.wait()
        shutil.rmtree(cls.data, ignore_errors=True)

    def test_page_and_api(self):
        self.assertEqual(call(self.url + "/")[0], 200)
        self.assertEqual(call(self.url + "/api/presets")[0], 200)

    def test_foreign_host_header_refused(self):
        self.assertEqual(call(self.url + "/api/machine", headers={"Host": "evil.example:8768"})[0], 403)

    def test_vendor_files(self):
        status, headers, body = call(self.url + "/vendor/opentype.min.js")
        self.assertEqual(status, 200)
        self.assertIn("javascript", headers["Content-Type"])
        for path in ("/vendor/%2e%2e/laserforge_server.py", "/vendor/..%2f..%2fetc%2fpasswd", "/vendor/fonts", "/vendor/x.py"):
            self.assertEqual(call(self.url + path)[0], 404, path)

    def test_app_files(self):
        status, headers, body = call(self.url + "/")
        self.assertEqual(status, 200)
        self.assertNotIn(b"{{VERSION}}", body, "the server fills in the version")
        self.assertEqual(call(self.url + "/js/app.js")[0], 200)
        self.assertEqual(call(self.url + "/style.css")[1]["Content-Type"], "text/css; charset=utf-8")
        for path in ("/%2e%2e/laserforge_server.py", "/js/%2e%2e/%2e%2e/laserforge_server.py", "/laserforge.db",
                     "/js", "/js/nope.js", "/api/nope"):
            self.assertEqual(call(self.url + path)[0], 404, path)

    def test_old_address_redirects(self):
        status, headers, _ = call(self.url + "/laserforge.html")
        self.assertEqual((status, headers["Location"]), (301, "/"))

    def test_post_needs_json(self):
        self.assertEqual(call(self.url + "/api/machine/stop", data=b"x=1",
                              headers={"Content-Type": "application/x-www-form-urlencoded"})[0], 415)


@unittest.skipUnless(lan_ip(), "no network address to test LAN access from")
class LanAccessCode(unittest.TestCase):
    """--lan: other computers need the access code; this computer doesn't."""

    @classmethod
    def setUpClass(cls):
        cls.data = tempfile.mkdtemp()
        cls.proc = start(8769, cls.data, "--lan", "--code=test-2468")
        cls.local = "http://127.0.0.1:8769"
        cls.remote = f"http://{lan_ip()}:8769"

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate(); cls.proc.wait()
        shutil.rmtree(cls.data, ignore_errors=True)

    def login(self, code):
        return call(self.remote + "/login", data=f"code={code}".encode(),
                    headers={"Content-Type": "application/x-www-form-urlencoded"})

    def test_1_code_saved(self):
        with open(os.path.join(self.data, "laserforge_access.json")) as f:
            saved = json.load(f)
        self.assertEqual(saved["code"], "test-2468")

    def test_2_local_needs_no_code(self):
        self.assertEqual(call(self.local + "/api/presets")[0], 200)

    def test_3_remote_gets_login_page(self):
        status, _, body = call(self.remote + "/")
        self.assertEqual(status, 401)
        self.assertIn(b"access code", body)
        self.assertEqual(call(self.remote + "/api/machine")[0], 401)
        self.assertEqual(call(self.remote + "/vendor/htm.umd.js")[0], 401)
        self.assertEqual(call(self.remote + "/api/machine/stop", data=b"{}", headers={"Content-Type": "application/json"})[0], 401)

    def test_4_right_code_sets_cookie(self):
        status, headers, _ = self.login("TEST2468")   # case and dashes don't matter
        self.assertEqual(status, 303)
        cookie = headers["Set-Cookie"]
        for part in ("HttpOnly", "SameSite=Strict", "Path=/"):
            self.assertIn(part, cookie)
        token = cookie.split(";")[0]
        self.assertEqual(call(self.remote + "/", headers={"Cookie": token})[0], 200)
        self.assertEqual(call(self.remote + "/api/presets", headers={"Cookie": token})[0], 200)
        self.assertEqual(call(self.remote + "/api/presets", headers={"Cookie": "lf_access=forged"})[0], 401)

    def test_5_wrong_codes_are_rate_limited(self):
        for _ in range(5):
            self.assertEqual(self.login("WRONG")[0], 401)
        self.assertEqual(self.login("test-2468")[0], 429, "locked out even with the right code")
        self.assertEqual(call(self.local + "/api/presets")[0], 200, "this computer is never locked out")


if __name__ == "__main__":
    unittest.main()
