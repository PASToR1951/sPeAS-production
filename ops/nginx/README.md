# PeAS site policy

Use the Python 3 standard library and nginx with TLS, HTTP/2, request limits and connection limits. The generated fragment belongs inside `http { }` on the direct PeAS proxy. The sample hostname and local address are placeholders. Keep renderer output outside the active include directory until reviewed.

```sh
python3 ops/nginx/render.py \
  --host archive.example.edu --upstream 127.0.0.1:8000 \
  --certificate /etc/peas/tls/fullchain.pem --key /etc/peas/tls/key.pem \
  --access-log /var/log/nginx/peas-traffic.log > peas-staging.conf
```

Use forward slashes in absolute paths, including Windows paths. Keep the log, TLS key and optional cache in distinct restricted locations. Review the effective configuration of the whole proxy with its owner. Restrict the backend to this proxy and retain a rollback copy. Validate the candidate within a complete staging nginx configuration using `nginx -t -c /absolute/path/to/nginx.conf`. Check the exact host and adjacent virtual hosts before the coordinated reload.

- **Observe by default.** The renderer keeps the per-address protection in force and writes a seven-field log of end time, duration, class, status, bytes and the two limiter outcomes. It adds site-scoped retry headers on nginx limiter refusals. Existing header replacement, route-specific body ceilings and 413 handling are active. Keep ordinary nginx error logs protected because they can include request details.
- **Enforce separately.** Add `--enforce /absolute/path/to/reviewed.json` for the proposed per-site, lane and class limits. [traffic.example.json](traffic.example.json) is a staging example. Each rate is in requests per second, burst is the additional request allowance and active is concurrent work. The site budget covers the sum of the general, essential and health lanes. Fingerprinted assets get a separate lane. Budget keys use the site name. The per-address zones can reject earlier, including when several classrooms share one IP.
- **Optional cache.** Add `--cache /absolute/private/cache` only after testing. Cache admission requires a matching fingerprinted public asset and a 200 response with the expected immutable cache policy. Authorization, cookies, query parameters and ranges bypass it. Check the deployed app's actual Cache-Control header and verify hits. HTML, dynamic APIs, media, ZIPs and PDF ranges remain outside the cache.
- **Direct peer only.** The template replaces forwarding headers and removes provider-specific identity headers. Do not enable provider header trust without a verified origin restriction and a separate ingress review. A service on a private IP still needs firewall controls.

## Size from actual measurements

Run `python3 ops/nginx/edge_metrics.py /var/log/nginx/peas-traffic.log` after the log exists. It starts at the end, follows rotation, and listens on loopback port 9465. For a separate collector set `--bind` to a private IPv4 address and `--allow` to the exact collector address, then restrict that port at the host firewall. See [monitoring](../monitoring/README.md).

Keep the complete sequence of sanitized log files, including rotations. The exporter reconstructs arrival seconds from completion time and duration with a 60-second lag. Check late, invalid and missing data. Use the offline helper for slower transfers and the final sizing decision. In this example the observation spans seven days and the busy interval is one hour. Replace epoch seconds and safe rate with reviewed measurements.

```sh
python3 ops/nginx/size.py /var/log/nginx/peas-traffic.log \
  --group search --window 1800000000 1800604800 \
  --busy 1800010000 1800013600 --safe 40
```

Repeat `--busy` for disjoint periods. The helper includes idle seconds. It compares 1.25 times busy p99, rounded up, against 80% of the sustained safe staging rate, rounded down. It reports short burst excess and peak minute totals. A hold exits with status 1. Verify coverage separately because a silent gap can also mean a stopped logger. Review active concurrency against actual memory, disk, bandwidth and queue limits.

## Isolated checks

```sh
python3 -B -m unittest discover -s ops/nginx -v
PEAS_TEST_NGINX=/absolute/path/to/nginx python3 -B -m unittest discover -s ops/nginx -v
```

The second command enables the loopback TLS and private collector tests. It requires OpenSSL, a local nginx executable and temporary space for the multipart body. Revert by validating and restoring the previous entire fragment. Avoid globally enabling dry-run options on existing limiters.
