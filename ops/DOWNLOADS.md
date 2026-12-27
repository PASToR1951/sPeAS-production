# PeAS repository downloads

The web process admits up to eight simultaneous downloads by default. The ninth request waits if there is room. Queued readers take turns in round-robin order. Requests from one reader retain arrival order. This allocates starts fairly and does not promise equal bandwidth or completion order.

## What the limits cover

The same scheduler handles public papers, forewords, covers, complete issue PDFs, compilation ZIPs, protected repository downloads and import asset downloads and exports. Inline viewers, upload review previews and report exports have separate paths. Existing staff authentication runs before scheduling. UUID lookup and publication checks run after the wait so that a withdrawn paper stays unavailable.

Protected routes use the authenticated account. Public routes use a signed, random, 30-minute HttpOnly cookie named `peas_delivery`, scoped to `/api/` and marked Secure in production. Opening the record prepares that cookie. Direct requests without a valid cookie initially share the trusted client IP. Browsers behind campus NAT can therefore take separate turns after loading a record. A cookie represents a browser session, can be reset and grants no file access. Configure `TRUSTED_PROXY_RANGES` for the actual proxy.

File responses read at most 64 KiB per pull and support a single byte range. An unverifiable If-Range gets a full response. A ZIP is built progressively and requires a fresh request if interrupted. Each active slot covers preparation and stream consumption by the HTTP server. The process releases it on end, cancellation, error or stream inactivity.

## Starting configuration

| Process environment variable | Default | Purpose |
| --- | ---: | --- |
| PEAS_DOWNLOAD_ACTIVE | 8 | Simultaneous requests in preparation or streaming |
| PEAS_DOWNLOAD_ACTIVE_PER_READER | 2 | Active slots per reader |
| PEAS_DOWNLOAD_WAITING | 128 | Total waiting requests |
| PEAS_DOWNLOAD_WAITING_PER_READER | 4 | Waiting requests per reader |
| PEAS_DOWNLOAD_WAIT_MS | 15000 | Maximum queue wait in milliseconds |
| PEAS_DOWNLOAD_IDLE_MS | 60000 | Maximum time between stream pulls or chunks in milliseconds |

Use positive integers and restart the web process to apply changes. The queue is in memory and resets on restart. With multiple processes each has its own limits, signing key and counters. Reassess routing and shared admission before adding replicas. No database migration is needed.

PeAS returns HTTP 429 for an individual full queue and 503 for a full process queue or expired wait. Both include `Retry-After: 5`. Clients can retry after the indicated delay with jitter. The server does not reissue downloads on its own. See [HTTP 429](https://www.rfc-editor.org/rfc/rfc6585.html#section-4) and [HTTP 503](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6.4).

## Rollout and monitoring

1. Deploy the web service before increasing the public proxy allowance. Keep the previous configuration for rollback. The [nginx template](nginx/peas.conf.template) matches UUID and numeric links and disables response buffering for these downloads. It keeps 60 requests per minute per IP with a larger burst allowance of 100 and a separate ceiling of 100 simultaneous requests per IP, up from 20 and 4 respectively. Edge rejections can occur before the application sees a request.
2. Render the template with the site's actual addresses and certificates. Validate with `nginx -t` before reloading. Check a public PDF, a byte range, a ZIP, a denied record and simultaneous clients from a shared network. If rolling back, restore the previous proxy limits before reverting the application.
3. Inspect `GET /api/admin/downloads/status` as an administrator. It reports process totals and peaks without reader identifiers. A finished stream means the server consumed the source. Client persistence is unknown. Review rejected, timedOut, abandoned, cancelled, denied and failed separately. Check proxy 429 logs alongside these counters.
4. Tune against representative file sizes, available outbound bandwidth, process memory, disk latency, queue waits and timeouts on staging. Increase concurrency only while throughput improves without harming normal page requests. The defaults are starting values and the local timings below are not a capacity estimate.

## Reproducible local test

From the repository root run `node scripts/run-import-tests.mjs downloads` with Deno, Node and PostgreSQL 17 available. The harness starts a disposable loopback cluster and HTTP listener, uses synthetic files, runs the real Oak route chain with the default limits and checks each successful full response against the original size and SHA-256. It requires no production credentials or target URL.

Three local repetitions used 160 separate guest cookies on the same IP and two approximately 2 MiB PDFs. Each repetition produced these results.

| Simultaneous requests | Outcome in each run | 95th percentile for successful responses |
| --- | --- | --- |
| 100 sessions, one paper | 100 verified | 170–171 ms |
| 100 sessions, two papers | 100 verified | 156–161 ms |
| 18 requests from one session plus 40 other sessions | All 40 other sessions and 6 from the burst verified, 12 HTTP 429 | 73–78 ms |
| 160 sessions, two papers | 136 verified, 24 HTTP 503 | 215–217 ms |

The maximum was eight active, 128 waiting and two active per reader. After saturation a new request succeeded. Two stalled 16 MiB transfers were cancelled and one waiting request disconnected. A separate paper withdrawn while queued returned 404. Each run ended with zero active, waiting or failed transfers.

A separate loopback TLS check used a rendered nginx template in front of the test routes. All 100 concurrent sessions received correct files, with a 372 ms 95th percentile. Nine of ten immediate follow-up requests received edge 429 with a retry hint. This separate check is outside the automated direct HTTP test.
