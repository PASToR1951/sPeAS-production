# PeAS traffic controls and rollout

**Start in observation mode.** The example values are trial settings for one web process. No database migration is required. The native supervisor already passes the service environment to Deno. All new controls use PeAS, nginx, Python's standard library or self-hosted open-source monitoring tools. No hosted provider, paid feature or new runtime npm dependency is required.

```text
Internet → campus ISP and firewall → nginx HTTPS → private Deno/Oak web process
                                       │                ├─ class admission → API and catalog → PostgreSQL
                                       │                ├─ inline permit → permission-checked file stream
                                       │                └─ fair queue → attachment or compilation ZIP
                                       │
                              sanitized log → edge exporter :9465 ┐
                              private Deno metrics :9464 ─────────┼→ Prometheus → Alertmanager
                              optional Windows exporter ──────────┘
Protected local policy files → web controller and independent worker claim checks
```

The edge configuration assumes a direct connection to nginx. Restrict the Deno origin to the actual proxy and approved management sources. Set `TRUSTED_PROXY_RANGES` to the proxy addresses. Keep the metrics listeners private. An upstream link that is already saturated needs campus networking or ISP intervention. Record provider coverage, circuit capacity, contact procedure and the rollback route before any live change. Cloudflare, DNS changes, firewall changes and automatic provider failover are outside this installation. Do not put a new intermediary in front of this direct configuration without reviewing address trust, origin restrictions, site-specific authentication, privacy, upload limits and recovery.

## 1. Prepare and observe

1. Record the current release, proxy configuration, working backup, pool sizes, process count and known-good rollback version. Confirm whether the web process also claims media work. Count all pools across the web, authentication and worker processes against the PostgreSQL connection budget. Each web process has independent limits, counters, signing key and queue.
2. In staging, build the UI and use the native packaging workflow in [operations](README.md). Compare [the environment example](../.env.production.example) with the service configuration. Keep `PEAS_TRAFFIC_MODE=observe`. Preserve the existing [download settings](DOWNLOADS.md), IP rate limits, access checks, storage controls, scanning and audit writes.
3. Copy [traffic.example.json](traffic.example.json) to an operator-owned directory outside the web root. Set `PEAS_TRAFFIC_POLICY_FILE` to its absolute path. Without this variable the built-in limits apply and file-based overrides and acknowledgements are unavailable. The operator needs write access, the service needs read access. Restrict Windows ACLs on both file and parent directory. POSIX group/world-writable files, special files and symlinks are rejected. Write UTF-8 without a BOM to a restricted sibling and replace atomically. Keep a previous valid copy.
4. Configure [private monitoring](monitoring/README.md) and [the site proxy](nginx/README.md). Collect at least seven complete days including the busiest class period. Compare the rates, bytes, saturation, queue wait and observed refusals against isolated measurements. Do not add nginx counts to application counts.
5. Enable `PEAS_TRAFFIC_MODE=enforce` in staging. Use `PEAS_TRAFFIC_CLASSES=optional,export` for a first step, then add reviewed classes. Missing or blank selection means **all** classes. `observe` always wins. Restart for environment changes. Check `peas_class_enforcing` after each step. The new edge budgets have their own switch.

### Admission and recovery

The site and per-address controls apply before Oak. Every application request also gets one fixed class. Unknown paths use a bounded fallback. The class never grants access. The web controller counts concurrent handlers and retains inline, render and media permits for streaming bodies. Interactive work has no waiting queue. Attachments keep the existing scheduler, including its wait and stream idle timeouts. Observe mode counts proposed refusals. Enforced per-reader inline saturation gives 429 and class or state saturation gives 503. Both use `Retry-After: 5` and prevent shared caching.

| Work | Trial behavior |
| --- | --- |
| Health, authentication and writes | Separate limits of 8 each. Existing permission checks continue. A write may still be refused when its own class is full. |
| Search and suggestions | Four search slots and two optional slots. Enforcing `search` enables the shared public catalog and suggestion SQL budget. Default checkout is 500 ms and the total budget is 3,000 ms. Set `PEAS_CATALOG_CHECKOUT_MS` and `PEAS_CATALOG_DEADLINE_MS` in the range 1–60,000. Public catalog page size is at most 100, the query at most 500 characters and string filters at most 256. |
| Database | The catalog checks spare capacity before checkout, leaving one connection available when the web pool has more than one. This is a guard on catalog traffic. Other routes use the same pool. Late leases are returned. Active statements use local PostgreSQL timeouts and the permit stays held through cleanup. An unresponsive network can exceed the SQL time budget. |
| Reading | Inline starts at four simultaneous streams and two per account or signed browser, with IP fallback until a valid cookie arrives. Media and rendering have separate caps. Attachments keep 8 active, 128 waiting, 2 active and 4 waiting per reader by default. No automatic file replay. |
| Busy | Suppress new optional results and report or import export generation. Preserve explicit searches and already accepted work. |
| Overloaded | Also decline new attachment admissions, expensive renders and new upload preparations. Existing queue deadlines and admitted streams continue. Accepted media part writes and staff saves retain their own limits. |

A successful interactive read is a 2xx page, detail or search handler. The local p95 uses the upper bound of its histogram bucket. The controller samples the web pool and download queue each second and compares mean occupancy over non-overlapping 60-second windows. Latency and unexpected-error percentages require 100 relevant responses each. Deliberate 429 and 503 responses with retry guidance are tracked separately from unexpected errors. Health and asset responses stay outside the error denominator.

| Signal | Warning | Severe | Clear |
| --- | --- | --- | --- |
| Read p95 | >1.5 s | >3 s | <1 s |
| Pool use | ≥80% | ≥95% | <70% |
| Queue occupancy | ≥70% | ≥90% | <50% |
| Unexpected errors | >1% | >3% | <0.5% |

Three consecutive warning windows enter busy. Two consecutive windows with at least two severe signals enter overloaded. Recovery requires five clear minutes to busy and ten further clear minutes to normal. A sampling gap over five seconds, missing required gauges or insufficient samples holds recovery. After confirming local sampling is reliable, copy the current `recoveryHold` UUID from the protected web service log into the policy's top-level `acknowledge` field. A fresh window consumes the matching acknowledgement. Remove it afterward. A stale UUID cannot clear a new incident.

### Operator intervention

The web process reads the JSON at startup and every 15 seconds. A malformed startup policy stops startup. A failed reload preserves the last valid policy and sets `peas_policy_valid` to zero. Maximum size is 16 KiB. Limits are integers from 1 to 10,000. Add an `override` object only to tighten pressure. Replace the placeholder expiry with a UTC timestamp ending in Z within one hour of both the file update and current time.

```json
{
  "limits": {"search": 4, "inline": 4},
  "inlinePerReader": 2,
  "override": {
    "state": "busy",
    "operator": "on-call",
    "reason": "Investigating delayed catalog reads",
    "expiresAt": "<UTC timestamp>"
  }
}
```

Use `busy` or `overloaded`. An override cannot lower computed pressure. Removing it or reaching expiry restores computed state subject to the recovery hold. Keep reasons free of personal data. Review the admission counters and verify readiness, access, signed-in editing and queue drainage.

Worker pauses use an independent optional `PEAS_WORKER_PAUSE_FILE` and apply even during web observation. Point every consumer at the same protected absolute file on that host. A missing file resumes claims. An invalid replacement preserves the previous pause until expiry. Write at most 4 KiB using the same protection and UTC expiry rules.

```json
{
  "groups": ["abstract", "media", "import"],
  "operator": "on-call",
  "reason": "Free capacity while reviewing backlog",
  "expiresAt": "<UTC timestamp>"
}
```

Pauses take effect at claim boundaries. Abstract pauses include metadata processing. Import pauses leave staff submissions eligible. Running work, leases, cleanup and heartbeats continue. Resume one group at a time by removing it from the list and checking age and completion. Review the monitoring thresholds during a deliberate pause.

## 2. Verify locally

Use the repository's supported Node, Deno and PostgreSQL 17 tools. The integration runner creates a temporary cluster, fixture data and local storage. The traffic group starts the actual web entrypoint twice with loopback-only network permissions. The other groups cover the Oak routes, worker transactions and publication rules.

```sh
npm run check:ui
npm run build:ui
(cd Deno && deno task check && deno task test)
node scripts/run-import-tests.mjs traffic
PEAS_TRAFFIC_MODE=enforce node scripts/run-import-tests.mjs public-ids
PEAS_TRAFFIC_MODE=enforce node scripts/run-import-tests.mjs integration
for i in 1 2 3; do node scripts/run-import-tests.mjs downloads || exit 1; done
```

For Playwright, set `PEAS_BASE_URL` to an isolated local UI fixture with the rebuilt public and admin assets. These scenarios mock the affected API calls. Run the proxy and monitoring checks linked above separately.

```sh
npm run test:public -- traffic.spec.ts
npm run test:admin -- upload-document.spec.ts documents-catalog.spec.ts --grep 'busy preparation|uncertain save|busy PDF|document preview centers' --project=desktop --project=upload-webkit
```

### Local evidence and remaining release checks

The isolated implementation run used three repeats of the same-address download fixture. In each, 25, 50 and 100 signed sessions fetched one paper and ten members of each group fetched another. All checksums matched. The separate 100-request same-paper and mixed-paper scenarios each completed all 100. Under the single-reader burst 46 succeeded and 12 were refused. In each 160-request overload case 136 transfers succeeded, 24 received temporary refusals, peak active transfers were 8 and peak waiting was 128. Final active and waiting counts were zero. These are local handler and storage tests. The proxy's per-address policy can independently limit a shared campus connection.

The TLS test transferred twenty synthetic parts totalling 100,000,000 payload bytes plus the multipart envelope and checked the fixture origin digest. It also checked oversized body and media part rejection. Real file conversion, antivirus capacity, shared campus access, distinct routed address groups, assistive technology, production link capacity and staff notification delivery require separate site qualification.

## 3. Release and rollback

1. Before production enforcement, repeat a 30-minute authorized staging mix three times with equivalent fixtures and background work. Use 40% discovery, 25% details, 20% inline, 10% attachments and 5% staff work. Compare shared and distinct address groups. Include seek, withdrawal, interrupted ZIP and multipart transfers, uncertain saves and worker resume. Verify the actual storage contents, privacy and downstream effects.
2. At agreed normal demand require interactive p95 at most 1.5 seconds, queue wait p95 under 5 seconds and unexpected 5xx below 1%. Check for unexplained 429/503, leaked permits, incorrect access and duplicate writes. Record dates, owner, revision, policy hash, baselines, failures, remedy and rollback result. A local test pass cannot establish these production targets.
3. Release the application in observation mode before changing edge budgets. Pilot one class at a time. Watch the first 30 minutes, a busy class and the next 24 hours. Compare against the same workload. Confirm alert delivery through an approved test recipient and keep a backup escalation method.
4. For incorrect access, lost or duplicate writes, or stale withdrawn content, stop the rollout and reconcile affected data immediately. For unexplained rejections or two missed five-minute windows, restore the prior reviewed site configuration and validate nginx. Drain admitted work before restarting the web process in observe mode. Restore the previous application and UI together when needed. Recheck health, identity, permissions, signed downloads and accepted jobs. Preserve origin restrictions throughout.
