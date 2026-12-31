# PeAS production operations

## Supported topology

The live migration assumption is native Windows/nginx. Use
`ops/nginx/peas.conf.template`, bind the Deno service to a private explicit
address, and restrict its configured TCP port with
`scripts/configure-native-firewall.ps1`.
The Compose/Caddy files describe the target topology and must not be treated as
evidence that the live host has already migrated.

See [traffic controls](TRAFFIC.md) for the staged application rollout,
[nginx rendering](nginx/README.md) for site budgets and cache rules, and
[private monitoring](monitoring/README.md) for alert validation and routing.

## Release A

1. Build a checksumed native artifact with
   `scripts/New-PeasNativePackage.ps1`, then stage/activate it with
   `scripts/Install-PeasNativeRelease.ps1`. Retain only previously reviewed,
   authorization-hardened releases for rollback.
2. Configure the required production values in `.env.production.example`,
   especially `PEAS_CSP_MODE=report-only`, proxy ranges, security contact and
   expiry, explicit native bind address, and a stable public document ID.
3. Use `ops/nginx/render.py` with the approved site inputs, run `nginx -t`
   and perform a zero-downtime reload. On a native deployment with an
   externally managed edge, set `PEAS_APP_HSTS_PROXY` to the exact TLS proxy IP.
   This covers PeAS responses if the proxy overwrites `X-Forwarded-Proto`
   with the connection scheme and passes the upstream HSTS header. Use one
   issuer for the header. Responses generated at the edge need its own policy.
4. From an elevated PowerShell session, review then apply the scoped firewall:

   ```powershell
   .\scripts\configure-native-firewall.ps1 -ApplicationAddress 192.0.2.20 `
     -NginxAddress 192.0.2.10 -MonitoringAddress 192.0.2.11
   .\scripts\configure-native-firewall.ps1 -ApplicationAddress 192.0.2.20 `
     -NginxAddress 192.0.2.10 -MonitoringAddress 192.0.2.11 -Apply `
     -Confirmation 'ISOLATE PEAS PORT 8000'
   ```

5. Supervise the native application restart. Verify readiness locally, then run:

   ```powershell
   .\scripts\Test-PeasPublicEdge.ps1 -BaseUrl https://peas.spud.edu.ph `
     -CspMode report-only -PublicDocumentId 2 -CertificateMinDays 14
   ```

6. Confirm `Reporting-Endpoints` and both CSP reporting directives, then
   exercise public metadata/author/PDF flows and administrator sign-in,
   author-picker, upload, media, review, and PDF workflows. Record CSP reports
   for seven days and investigate every violation.

## Native application restart

Use the fail-closed restart wrapper when code or configuration changes need to
be loaded without rebooting Windows. It validates the current PeAS supervisor,
web listener, and Deno worker tree before requesting Administrator elevation.

```powershell
.\scripts\Restart-Peas.ps1 -WhatIf
.\scripts\Restart-Peas.ps1
```

The restart registers the SYSTEM boot supervisor before stopping the validated
application processes, then waits for database-backed readiness. Afterward,
run `Test-PeasPublicEdge.ps1` as described above and investigate any failed edge
control separately from the application restart.

Sanitized reports are accepted at `POST /api/security/csp-report`, written as
bounded NDJSON below `C:\ProgramData\PeAS\logs`, rotated daily, and retained for
14 days. The native recovery task creates a grouped daily summary without
persisting cookies, authorization values, query strings, fragments, or client
IP addresses.

Do not roll back by reopening author endpoints. Forward-fix an administrative
client if its dependency on public author data is discovered.

## Release B

After seven clean report-only days and an accepted Release A evidence record,
set `PEAS_CSP_MODE=enforce`, restart under supervision, and run the same verifier
with `-CspMode enforce`. Complete the recovery qualification in
`NATIVE_WINDOWS_RECOVERY.md` before production sign-off.

## Container command contract

On an approved container host, `peas-deploy` supports `install`, `configure`,
`configure-email`, `deploy`, `rollback`, `backup`, `restore`, `doctor`, `status`,
`logs`, and `verify`. Deployments require immutable image digests, run a backup
before changes, apply migrations, wait for health, and execute the full external
verifier. Restore targets new volumes and retains the previous volumes.

## Monitoring and rollback

The native 15-minute task checks backup age, each repository's configured
rotation age, any connected repository's BitLocker/health
state, database readiness, public endpoints, headers, and the TLS certificate. It
alerts only when the state or 30/14/7-day certificate bucket changes, then sends
a recovery message and suppresses duplicates until the next transition.

Rollback keeps the reviewed previous application and ingress configuration.
Never restore old code across incompatible migrations without the recorded
release and backup. Keep old data paths untouched until recovery acceptance.

## Search Analytics activation

Search Analytics has independent switches for recording public search
aggregates and serving administrator reports. After deploying the matching
server and UI, inspect both switches on the PeAS database.

```sql
SELECT search_analytics_writes_enabled, search_analytics_reads_enabled,
       search_analytics_started_at
FROM public.operational_analytics_state
WHERE state_id = TRUE;
```

To activate Search Analytics on an approved deployment, run this as the
database operator. The statement should return one row.

```sql
INSERT INTO public.operational_analytics_state AS state
  (state_id, search_analytics_writes_enabled, search_analytics_reads_enabled,
   search_analytics_started_at)
VALUES (TRUE, TRUE, TRUE, CURRENT_TIMESTAMP)
ON CONFLICT (state_id) DO UPDATE
SET search_analytics_writes_enabled = TRUE,
    search_analytics_reads_enabled = TRUE,
    search_analytics_started_at =
      COALESCE(state.search_analytics_started_at, EXCLUDED.search_analytics_started_at)
RETURNING search_analytics_writes_enabled, search_analytics_reads_enabled,
          search_analytics_started_at;
```

Open Search Analytics as an administrator and verify that Last 7 days and Last
30 days load. Terms become reportable after three aggregate searches in the
selected filters and period. Verify CSV after reportable terms appear.

## Retiring legacy document-access requests

New installations apply the full checksummed production migration chain.
Migration `0005_admin_only_access.sql` introduced the former request workflow.
Migration `0008_remove_document_access_requests.sql` removes its tables, embargo
and requestability fields, notifications, and identified request-delivery audit
data. Preserve the production baseline and applied migration files.

When upgrading an installation with request-era data:

1. Drain and stop the old application so it cannot create new requests or jobs.
2. Back up the installation and verify a restore in an isolated environment.
3. Set `PEAS_DESTRUCTIVE_MIGRATION_CONFIRMATION=RESTORABLE_BACKUP_VERIFIED` for
   the migration and log purge. From `Deno/`, run `deno task db:migrate:apply`
   and `deno task logs:purge-document-access`. The purge redacts request-only
   email and job records and preserves unrelated operational logs.
4. Deploy the matching server and UI, then clear the confirmation value.
5. Verify anonymous downloads for approved public work, protected administrator
   previews and publication review, reporting totals, the `410 Gone` response
   for legacy requests, and rejection of direct document storage URLs.

See [Repository downloads](DOWNLOADS.md) for queue limits, nginx rollout order, monitoring and the isolated load test.

Public PDFs are served through `/api/public/documents/:id/download` and
`/api/public/compiled-documents/:id/foreword/download`, subject to publication
and file checks. Keep the legacy `/api/document-requests` tombstones and the
`document-access.js` and `document-request.css` compatibility paths until two
completed production releases record zero requests under the
[legacy-route policy](../ReadMe.md#release-and-legacy-route-policy).

## Newsletter retirement window

Release 1 disables newsletter signup and delivery, cancels open newsletter
jobs, removes the worker and application surfaces, and retains the dormant
schema for seven days. Container deployments remove any old newsletter worker
identified by the `peas-prod` Compose project/service labels before taking the
deployment backup. Native Windows never launches that worker.

Do not delete the existing newsletter token-secret file until the separately
approved Release 2 purge has completed. During the rollback window, old
newsletter page and API links return `410 Gone`; pre-retirement code may be
restored only while the paused schema remains available.
