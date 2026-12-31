"""Private Prometheus endpoint for the sanitized peas_traffic nginx log."""
import argparse
from collections import Counter, defaultdict, deque
from http.server import BaseHTTPRequestHandler, HTTPServer
import ipaddress
import os
from pathlib import Path
import re
import time

from render import CLASSES

LABELS = (*CLASSES, "health", "asset")
BUCKETS = (0, 1, 2, 5, 10, 15, 20, 25, 40, 60, 80, 100, 125, 160, 200, 300, 500, 1000)
DELAY = 60  # Access logging happens at completion. Count late arrivals separately.
LINE = re.compile(rb"(\d{1,12})\.(\d{3}) (\d{1,8})\.(\d{3}) ([a-z]+) ([1-5]\d\d) (\d{1,16}) "
                  rb"(-|PASSED|DELAYED|REJECTED) (-|PASSED|REJECTED)")


def parse_line(line):
    record = LINE.fullmatch(line)
    if not record:
        return None
    end, frac, elapsed, ms, group, status, size, rate, conn = record.groups()
    group = group.decode()
    if group not in LABELS:
        return None
    outcome = "rate" if rate == b"REJECTED" else "connections" if conn == b"REJECTED" else "passed"
    duration = int(elapsed) * 1000 + int(ms)
    start = int(end) + (int(frac) - duration) // 1000
    return start, int(end), group, status.decode(), outcome, int(size), duration


class Metrics:
    def __init__(self, now):
        self.next_second = int(now) + 1
        self.invalid = self.late = self.seconds = 0
        self.requests, self.bytes, self.duration_ms = Counter(), Counter(), Counter()
        self.pending = defaultdict(Counter)
        self.hist = defaultdict(Counter)
        self.peaks = defaultdict(lambda: deque(maxlen=60))
        self.arrivals = Counter()

    def add(self, line, now):
        record = parse_line(line)
        if not record or record[1] > now + 1:
            self.invalid += 1
            return
        start, _, group, status, outcome, size, duration = record
        self.requests[group, status, outcome] += 1
        self.bytes[group] += size
        self.duration_ms[group] += duration
        if start < self.next_second:
            self.late += 1
        else:
            self.pending[start][group] += 1

    def advance(self, now):
        # Don't create fictitious zero-load data after a long process suspension.
        if now - self.next_second > DELAY + 120:
            self.late += sum(sum(v.values()) for v in self.pending.values())
            self.pending.clear()
            self.peaks.clear()
            self.next_second = int(now)
        while self.next_second < int(now) - DELAY:
            counts = self.pending.pop(self.next_second, {})
            self.next_second += 1
            self.seconds += 1
            for group in LABELS:
                value = counts.get(group, 0)
                self.arrivals[group] += value
                self.peaks[group].append(value)
                for bound in BUCKETS:
                    if value <= bound:
                        self.hist[group][bound] += 1

    def samples(self):
        yield f"peas_edge_invalid_lines_total {self.invalid}"
        yield f"peas_edge_late_arrivals_total {self.late}"
        yield "# TYPE peas_edge_requests_total counter"
        yield "# TYPE peas_edge_arrivals_per_second histogram"
        for (group, status, outcome), count in self.requests.items():
            yield f'peas_edge_requests_total{{class="{group}",status="{status}",outcome="{outcome}"}} {count}'
        for group in LABELS:
            label = f'class="{group}"'
            yield f'peas_edge_bytes_total{{{label}}} {self.bytes[group]}'
            yield f'peas_edge_duration_seconds_total{{{label}}} {self.duration_ms[group] / 1000}'
            peak = max(self.peaks[group], default=0)
            yield f'peas_edge_class_peak_per_second{{{label}}} {peak}'
            name = 'peas_edge_arrivals_per_second'
            for bound in BUCKETS:
                yield f'{name}_bucket{{{label},le="{bound}"}} {self.hist[group][bound]}'
            yield f'{name}_bucket{{{label},le="+Inf"}} {self.seconds}'
            yield f'{name}_count{{{label}}} {self.seconds}'
            yield f'{name}_sum{{{label}}} {self.arrivals[group]}'


class Tail:
    def __init__(self, path):
        self.path = path
        self.file = path.open("rb")
        self.file.seek(0, os.SEEK_END)
        self.partial = b""
        self.metrics = Metrics(time.time())
        self.ready = True

    def read(self, now):
        # At most 1 MiB per poll. Keep a bounded fragment until the next newline.
        chunk = self.file.read(1024 * 1024)
        lines = (self.partial + chunk).split(b"\n")
        self.partial = lines.pop()[:128]
        for line in lines:
            self.metrics.add(line, now)
        stat = self.path.stat()
        if len(chunk) < 1024 * 1024:
            if not os.path.samestat(stat, os.fstat(self.file.fileno())) or stat.st_size < self.file.tell():
                previous, self.file = self.file, self.path.open("rb")
                previous.close()
                self.metrics.invalid += int(bool(self.partial))
                self.partial = b""
        self.metrics.advance(now)


class Exporter(HTTPServer):
    def verify_request(self, request, address):
        request.settimeout(2)
        return address[0] == self.allowed

    def service_actions(self):
        try:
            self.tail.read(time.time())
            self.tail.ready = True
        except OSError:
            self.tail.ready = False
            self.tail.metrics.advance(time.time())


class Scrape(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Do not retain caller addresses or request paths.

    def do_GET(self):
        if self.path != "/metrics":
            self.send_error(404)
            return
        tail = self.server.tail
        body = ("peas_edge_log_ready " + str(int(tail.ready)) + "\n"
                + "\n".join(tail.metrics.samples()) + "\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def private_ip(value):
    ip = ipaddress.IPv4Address(value)
    if ip.is_loopback or any(ip in ipaddress.ip_network(net)
                             for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        return str(ip)
    raise ValueError("Use a private IPv4 address")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("log", type=Path)
    cli.add_argument("--bind", type=private_ip, default="127.0.0.1")
    cli.add_argument("--allow", type=private_ip, default="127.0.0.1", help="Exact scraper IP")
    cli.add_argument("--port", type=int, default=9465)
    args = cli.parse_args()
    with Exporter((args.bind, args.port), Scrape) as server:
        server.allowed = args.allow
        server.tail = Tail(args.log)
        server.serve_forever(poll_interval=0.25)
