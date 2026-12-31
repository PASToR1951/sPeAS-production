"""Estimate one candidate rate from reviewed, complete peas_traffic access logs."""
import argparse
from array import array
import json
from pathlib import Path

from edge_metrics import LABELS, parse_line

DAY = 86400
ESSENTIAL = ("auth", "write")


def matches(name, group):
    if name == "site":
        return group != "asset"
    if name == "general":
        return group not in (*ESSENTIAL, "asset", "health")
    if name == "essential":
        return group in ESSENTIAL
    return name == group


def propose(logs, name, start, end, busy, safe):
    if not 0 < end - start <= 31 * DAY or safe < 1:
        raise ValueError("Expected 1 second to 31 days of observation and a positive staging rate")
    counts = array("I", [0]) * (end - start)
    first, last = end, start
    for path in logs:
        with path.open("rb") as stream:
            for number, line in enumerate(stream, 1):
                record = parse_line(line.rstrip(b"\r\n"))
                if not record:
                    raise ValueError(f"Invalid traffic log line {number} in {path.name}")
                second, _, group, *_ = record
                first, last = min(second, first), max(second, last)
                if start <= second < end and matches(name, group):
                    counts[second - start] += 1

    windows, samples = [], []
    previous = start
    for left, right in sorted(busy):
        if not previous <= left < right <= end:
            raise ValueError("Busy windows must be disjoint and inside the observation period")
        previous = right
        window = counts[left - start:right - start]
        samples.extend(window)
        windows.append(window)
    if not windows:
        raise ValueError("Include at least one approved busy window")

    samples.sort()
    peak = samples[(99 * len(samples) - 1) // 100]
    need = (5 * peak + 3) // 4
    budget = 4 * safe // 5
    # Maximum excess in any interval up to 10 seconds, within a single window.
    excess = 0
    for window in windows:
        for index in range(len(window)):
            total = 0
            for second in range(index, min(index + 10, len(window))):
                total += window[second] - need
                excess = max(excess, total)

    reasons = []
    if end - start < 7 * DAY or first > start or last < end - 1:
        reasons.append("logs must span seven consecutive days and cover the observation period")
    if len(samples) < 100 or not peak:
        reasons.append("sparse busy-window samples")
    if need > budget:
        reasons.append("demand exceeds staging budget")
    return dict(decision="hold" if reasons else "candidate", reasons=reasons,
                group=name, busy_seconds=len(samples), busy_p99=peak,
                need=need, budget=budget, measured_burst_excess=excess,
                peak_per_minute=max(sum(counts[i:i + 60]) for i in range(0, len(counts), 60)))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("logs", type=Path, nargs="+")
    cli.add_argument("--group", required=True, choices=(*LABELS, "site", "general", "essential"))
    cli.add_argument("--safe", required=True, type=int, help="Sustained mixed-test requests per second")
    cli.add_argument("--window", required=True, type=int, nargs=2, metavar=("START", "END"))
    cli.add_argument("--busy", required=True, type=int, nargs=2, action="append", metavar=("START", "END"))
    args = cli.parse_args()
    try:
        result = propose(args.logs, args.group, *args.window, args.busy, args.safe)
    except (OSError, ValueError) as exc:
        cli.error(str(exc))
    print(json.dumps(result, indent=2))
    if result["reasons"]:
        raise SystemExit(1)
