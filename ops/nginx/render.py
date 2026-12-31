"""Render an isolated PeAS nginx http{} fragment to stdout. No live changes."""
import argparse
import ipaddress
import json
from pathlib import Path
import re

TEMPLATE = Path(__file__).with_name("peas.conf.template")
LANES = ("general", "essential", "health", "asset")
CLASSES = ("fallback", "auth", "optional", "search", "download", "inline",
           "render", "media", "detail", "export", "upload", "contact", "events", "write", "page")


def safe_path(value):
    # nginx has its own quoting, escape and variable expansion rules.
    if not re.fullmatch(r"(?:[A-Za-z]:)?/[-a-zA-Z0-9._/ ]+", value) or ".." in value.split("/"):
        raise ValueError("Use an absolute path with forward slashes")
    return '"' + value + '"'


def budget_rules(policy):
    if not isinstance(policy, dict) or set(policy) != {"site", *LANES, *CLASSES}:
        raise ValueError("Specify every budget exactly as in traffic.example.json")
    for name, limits in policy.items():
        if (not isinstance(limits, dict) or set(limits) != {"rate", "burst", "active"}
                or any(type(v) is not int or not 1 <= v <= 65535 for v in limits.values())):
            raise ValueError(f"Invalid {name} rate, burst or active budget")
    for field, total in policy["site"].items():
        if sum(policy[lane][field] for lane in LANES if lane != "asset") > total:
            raise ValueError(f"Site {field} must cover all dynamic lanes")

    zones, rules = [], []
    for name, limits in policy.items():
        key = f"$peas_key_{name}"
        zone = f"peas_budget_{name}"
        group = "$peas_lane" if name in LANES or name == "site" else "$peas_class"
        # Empty keys switch off only nonmatching zones. Existing IP rules still run.
        match = 'asset ""; default $server_name;' if name == "site" else f'default ""; {name} $server_name;'
        zones.append(f"map {group} {key} {{ {match} }}")
        zones.append(f"limit_req_zone {key} zone={zone}:1m rate={limits['rate']}r/s;")
        zones.append(f"limit_conn_zone {key} zone={zone}_active:1m;")
        rules.append(f"limit_req zone={zone} burst={limits['burst']} nodelay;")
        rules.append(f"limit_conn {zone}_active {limits['active']};")
    return "\n".join(zones), "\n        ".join(rules)


def render(host, upstream, certificate, key, access_log, policy=None, cache=None):
    if len(host) > 253 or not all(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", part)
                                  for part in host.split(".")):
        raise ValueError("Invalid hostname")
    outputs = [Path(path) for path in (certificate, key, access_log, cache) if path]
    if len(set(outputs)) < len(outputs):
        raise ValueError("Use distinct paths for TLS, traffic log and cache")
    address, _, port = upstream.rpartition(":")
    ip = ipaddress.ip_address(address.strip("[]"))
    if not (ip.is_loopback or ip.is_private) or ip.is_unspecified or ip.is_multicast or "%" in address:
        raise ValueError("Use a private upstream address")
    if not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise ValueError("Invalid upstream port")
    peer = f"[{ip}]" if ip.version == 6 else str(ip)
    text = TEMPLATE.read_text(encoding="utf-8")
    text = text.replace("{{PEAS_APP_PRIVATE_ADDRESS}}", f"{peer}:{int(port)}")
    text = text.replace("{{PEAS_PUBLIC_HOSTNAME}}", host)
    text = text.replace("{{TLS_CERTIFICATE_PATH}}", safe_path(certificate))
    text = text.replace("{{TLS_PRIVATE_KEY_PATH}}", safe_path(key))
    text = text.replace("# PEAS_ACCESS_LOG", f"access_log {safe_path(access_log)} peas_traffic buffer=32k flush=1s;")
    zones, rules = budget_rules(policy) if policy is not None else ("", "")
    if cache:
        zones += f"""
proxy_cache_path {safe_path(cache)} levels=1:2 keys_zone=peas_assets:10m max_size=256m inactive=1d;
map "$peas_class:$http_authorization:$http_cookie:$args:$http_range" $peas_skip_cache {{
    default 1;
    "asset::::" 0;
}}
map "$upstream_status:$upstream_http_cache_control" $peas_skip_store {{
    default 1;
    "200:public, max-age=31536000, immutable" 0;
}}
"""
        # nginx also rejects Set-Cookie, Vary: * and non-cacheable responses.
        # Keep proxy caching fully off for APIs including their conditional and Range headers.
        text = text.replace("# PEAS_CACHE_POLICY", r"""
    location ~ "^/react-ui/(chunks|assets)/[A-Za-z0-9._-]+-[a-zA-Z0-9_-]{8,}\\.(js|css|woff2?)$" {
        proxy_cache peas_assets;
        proxy_cache_key "$scheme://$server_name$request_uri";
        proxy_cache_lock on;
        proxy_cache_bypass $peas_skip_cache;
        proxy_no_cache $peas_skip_cache $peas_skip_store $upstream_http_set_cookie;
        # PEAS_LIMITS
        proxy_pass http://peas_native_app;
    }""")
    return text.replace("# PEAS_ZONES", zones).replace("# PEAS_LIMITS", rules or "# Observation only")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for argument in ("host", "upstream", "certificate", "key", "access-log"):
        cli.add_argument("--" + argument, required=True)
    cli.add_argument("--enforce", type=Path, help="Reviewed JSON budgets. Omit to observe.")
    cli.add_argument("--cache", help="Private asset cache directory. Omit to disable.")
    args = cli.parse_args()
    try:
        config = json.loads(args.enforce.read_text(encoding="utf-8")) if args.enforce else None
        if args.enforce and config is None:
            raise ValueError("Expected a budget object")
        print(render(args.host, args.upstream, args.certificate, args.key, args.access_log, config, args.cache), end="")
    except (OSError, ValueError) as exc:
        cli.error(str(exc))
