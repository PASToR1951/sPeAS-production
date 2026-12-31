"""Unit tests plus optional local-only TLS smoke checks with PEAS_TEST_NGINX."""
from contextlib import closing
from http.client import HTTPConnection, HTTPSConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import tempfile
from threading import Thread
import time
import unittest

from edge_metrics import Exporter, Metrics, Scrape, Tail, private_ip
from size import DAY, propose
from render import budget_rules, render

NGINX = os.getenv("PEAS_TEST_NGINX")
BASE = ("localhost", "127.0.0.1:8000", "/tmp/public.pem", "/tmp/key.pem", "/tmp/log")
POLICY = Path(__file__).with_name("traffic.example.json")


class PolicyTests(unittest.TestCase):
    def test_existing_limits_remain_in_observation_and_enforcement(self):
        for policy in (None, json.loads(POLICY.read_text())):
            text = render(*BASE, policy)
            self.assertNotIn("dry_run", text)
            self.assertIn("limit_req zone=peas_download burst=100 nodelay;", text)
            self.assertIn("limit_conn peas_download_connections 100;", text)
            self.assertIn("limit_req zone=peas_mutation burst=10 nodelay;", text)
            self.assertNotIn("{{PEAS_", text)
            self.assertNotIn("$request_uri", text.split("log_format peas_traffic")[1].split(";")[0])
            self.assertEqual(text.count("limit_req zone=peas_budget_site "),
                             text.count("proxy_pass ") if policy else 0)
            self.assertIn("proxy_cache off;", text)

    def test_invalid_configuration(self):
        for ip in ("0.0.0.0", "203.0.113.3", "::", "8.8.8.8"):
            with self.assertRaises(ValueError):
                private_ip(ip)
        for host in ("a;#x", "a\n", "$host", "*.example.org"):
            with self.assertRaises(ValueError):
                render(host, *BASE[1:])
        with self.assertRaises(ValueError):
            render(*BASE, cache="/tmp/one;include foo")
        for invalid in (1, 0, "300", 12.5, True):
            policy = json.loads(POLICY.read_text())
            policy["site"]["active"] = invalid
            with self.assertRaises(ValueError):
                budget_rules(policy)

    def test_class_arrivals_include_zero_seconds_and_exclude_identifiers(self):
        stats = Metrics(100)
        stats.add(b"103.000 1.200 search 200 10 PASSED PASSED", 103)
        stats.add(b"101.800 0.300 search 429 5 REJECTED -", 103)
        stats.add(b"102.000 0.000 /private 200 1 - -", 103)
        stats.advance(164)
        self.assertEqual(stats.seconds, 3)
        self.assertEqual(stats.hist["search"][0], 2)
        self.assertEqual(stats.hist["search"][2], 3)
        self.assertEqual(stats.bytes["search"], 15)
        self.assertEqual(stats.duration_ms["search"], 1500)
        self.assertEqual(stats.invalid, 1)
        self.assertNotIn("/private", "\n".join(stats.samples()))
        stats.add(b"170.000 69.000 search 200 20 - -", 170)
        self.assertEqual(stats.late, 1)
        self.assertEqual(stats.arrivals["search"], 2)

    def test_hold_if_measurements_are_sparse_or_exceed_headroom(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "traffic.log"
            end = 7 * DAY + 1
            log.write_text("1.000 0.000 asset 200 1 - -\n"
                           + "".join(f"{second}.005 0.005 search 200 1 - -\n" * 12
                                     for second in range(10, 110))
                           + f"{end}.000 0.000 health 200 1 - -\n")
            result = propose([log], "search", 1, end, [(10, 110)], 24)
            self.assertEqual(result["decision"], "candidate")
            self.assertEqual(result["need"], 15)
            self.assertEqual(result["budget"], 19)
            self.assertEqual(propose([log], "general", 1, end, [(10, 110)], 15)["decision"], "hold")
            self.assertEqual(propose([log], "site", 1, end, [(10, 60)], 24)["decision"], "hold")
            with self.assertRaises(ValueError):
                propose([log], "search", 1, end, [(10, 100), (90, 120)], 24)

    def test_rotation_and_partial_lines(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "traffic.log"
            path.write_bytes(b"ignored\n")
            tail = Tail(path)
            try:
                with path.open("ab") as stream:
                    stream.write(b"101.200 0.100 inline 429 72 ")
                tail.read(time.time())
                self.assertFalse(tail.metrics.requests)
                with path.open("ab") as stream:
                    stream.write(b"- REJECTED\n")
                path.rename(path.with_suffix(".old"))
                path.write_bytes(b"102.800 0.400 search 200 24 - -\n")
                tail.read(time.time())
                tail.read(time.time())
                self.assertEqual(tail.metrics.requests["inline", "429", "connections"], 1)
                self.assertEqual(tail.metrics.bytes["search"], 24)
                self.assertEqual(tail.metrics.invalid, 0)
            finally:
                tail.file.close()


class Origin(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        pending = int(self.headers["Content-Length"])
        digest = hashlib.sha256()
        while pending:
            chunk = self.rfile.read(min(65536, pending))
            if not chunk:
                return
            digest.update(chunk)
            pending -= len(chunk)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(digest.hexdigest().encode())

    def do_GET(self):
        self.server.hits += 1
        self.server.headers_seen = self.headers
        self.send_response(200)
        self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        if "session" in self.path:
            self.send_header("Set-Cookie", "sample=test")
        self.end_headers()
        self.wfile.write(str(self.server.hits).encode())


@unittest.skipUnless(NGINX, "Set PEAS_TEST_NGINX to a local nginx executable")
class NginxTests(unittest.TestCase):
    def test_private_metrics(self):
        with tempfile.TemporaryDirectory() as tmp, Exporter(("127.0.0.1", 0), Scrape) as server:
            path = Path(tmp) / "traffic.log"
            path.touch()
            server.tail = Tail(path)
            server.allowed = "127.0.0.1"
            path.write_text("101.800 0.300 search 429 5 REJECTED -\n")
            server.service_actions()
            Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
            try:
                with closing(HTTPConnection("127.0.0.1", server.server_port, timeout=3)) as client:
                    client.request("GET", "/metrics")
                    result = client.getresponse()
                    self.assertEqual(result.status, 200)
                    self.assertIn(b'peas_edge_requests_total{class="search",status="429",outcome="rate"} 1',
                                  result.read())
            finally:
                server.shutdown()
                server.tail.file.close()

    def test_tls_policy(self):
        with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(("127.0.0.1", 0), Origin) as origin:
            origin.hits = 0
            Thread(target=origin.serve_forever, daemon=True).start()
            try:
                self.exercise(Path(tmp).resolve(), origin)
            finally:
                origin.shutdown()

    def exercise(self, folder, origin):
        with socket.socket() as s, socket.socket() as http:
            http.bind(("127.0.0.1", 0))
            http_port = http.getsockname()[1]
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        (folder / "logs").mkdir()
        cert, key, log = (str(folder / f) for f in ("cert.pem", "key.pem", "traffic.log"))
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-days", "1", "-subj", "/CN=localhost", "-keyout", key,
                        "-out", cert], check=True, stderr=subprocess.PIPE)
        policy = json.loads(POLICY.read_text())
        policy["search"].update(rate=1, burst=1)
        command = [NGINX, "-p", str(folder) + "/", "-c", str(folder / "nginx.conf"), "-e", "stderr"]
        header = ("pid logs/nginx.pid; error_log logs/error.log; events {} http {\n"
                  "access_log off; client_body_temp_path body; proxy_temp_path proxy;\n"
                  "scgi_temp_path scgi; fastcgi_temp_path fastcgi; uwsgi_temp_path uwsgi;\n")
        for settings in (None, policy):
            text = render("localhost", f"127.0.0.1:{origin.server_port}", cert, key, log,
                          settings, str(folder / "cache") if settings else None)
            text = text.replace("listen 80;", f"listen 127.0.0.1:{http_port};").replace("listen [::]:80;", "")
            text = text.replace("listen 443 ssl;", f"listen 127.0.0.1:{port} ssl;").replace("listen [::]:443 ssl;", "")
            (folder / "nginx.conf").write_text(header + text + "\n}")
            subprocess.run(command + ["-t"], check=True)

        def request(path, method="GET", headers=None):
            client = HTTPSConnection("127.0.0.1", port, context=ssl._create_unverified_context(), timeout=4)
            try:
                client.request(method, path, headers=headers or {})
                result = client.getresponse()
                return result.status, result.read(), result.getheader("Retry-After")
            finally:
                client.close()

        proxy = subprocess.Popen(command + ["-g", "daemon off;"])
        try:
            for _ in range(100):
                try:
                    if request("/health/ready")[0] == 200:
                        break
                except ConnectionRefusedError:
                    time.sleep(.02)
            else:
                self.fail("nginx failed to start")
            self.assertEqual([request("/api/documents?q=private")[0] for _ in range(3)], [200, 200, 429])
            self.assertEqual(request("/health/live")[0], 200)
            self.assertEqual(request("/api/documents")[2], "5")
            self.assertEqual(request("/api/public/documents/abc-123/download")[0], 200)
            self.assertEqual(request("/api/public/documents/abc-123/inline",
                                     headers={"Range": "bytes=0-256"})[0], 200)
            self.assertEqual(origin.headers_seen.get("Range"), "bytes=0-256")
            self.assertEqual(request("/api/public/documents/abc-123/pages/1")[0], 200)
            self.assertEqual(request("/api/papers/abc-123/stream?download=true")[0], 200)
            self.assertEqual(request("/api/search/suggestions", "HEAD")[0], 501)  # fixture has no HEAD
            # Verify the actual TLS body up to the fixture origin. Send each file
            # in chunks so the client and test handler do not buffer 100 MB.
            def parts():
                chunk = b"x" * 50000
                for i in range(20):
                    yield (f'--test\r\nContent-Disposition: form-data; name="file"; filename="{i}.pdf"\r\n'
                           'Content-Type: application/pdf\r\n\r\n').encode()
                    for _ in range(100):
                        yield chunk
                    yield b"\r\n"
                yield b'--test\r\nContent-Disposition: form-data; name="title"\r\n\r\nTest\r\n--test--\r\n'
            size = sum(map(len, parts()))
            self.assertTrue(100_000_000 < size < 110_000_000)
            client = HTTPSConnection("127.0.0.1", port, context=ssl._create_unverified_context(), timeout=20)
            try:
                digest = hashlib.sha256()
                client.putrequest("POST", "/api/content/upload")
                client.putheader("Content-Type", "multipart/form-data; boundary=test")
                client.putheader("Content-Length", str(size))
                client.endheaders()
                for chunk in parts():
                    client.send(chunk)
                    digest.update(chunk)
                response = client.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.read(), digest.hexdigest().encode())
            finally:
                client.close()
            self.assertEqual(request("/api/content/upload", "POST", {"Content-Length": "110000001"})[0], 413)
            self.assertEqual(request("/api/admin/news/media/uploads/abc/parts/1", "PUT",
                                     {"Content-Length": str(16 * 1024**2 + 1)})[0], 413)
            self.assertEqual(request("/newsletter.html?token=mytoken")[0], 410)
            asset = "/react-ui/chunks/app-H3g7Rh09.js"
            first = request(asset)[1]
            self.assertEqual(request(asset)[1], first)
            self.assertNotEqual(request(asset, headers={"Cookie": "user=sample"})[1], first)
            for path in ("/api/user", "/react-ui/chunks/session-H3g7Rh09.js", "/react-ui/main-public.js"):
                self.assertNotEqual(request(path)[1], request(path)[1])
            request("/", headers={"X-Forwarded-For": "192.0.2.8", "CF-Connecting-IP": "192.0.2.8"})
            self.assertEqual(origin.headers_seen.get("X-Forwarded-For"), "127.0.0.1")
            self.assertIsNone(origin.headers_seen.get("CF-Connecting-IP"))
        finally:
            proxy.terminate()
            proxy.wait(timeout=8)
        lines = Path(log).read_text()
        for secret in ("private", "mytoken", "127.0.0.1", "192.0.2.8", "abc-123", "sample"):
            self.assertNotIn(secret, lines)
        for group in ("search", "health", "upload", "download", "inline", "render", "optional", "asset"):
            self.assertIn(f" {group} ", lines)
        stats = Metrics(time.time() - 5)
        for line in lines.splitlines():
            stats.add(line.encode(), time.time())
        self.assertEqual(stats.invalid, 0, lines)


if __name__ == "__main__":
    unittest.main()
