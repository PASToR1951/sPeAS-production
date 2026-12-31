# Private PeAS monitoring

Use self-hosted Prometheus, Alertmanager and optionally windows_exporter. Keep the monitoring interfaces off public routes. Default sample configurations assume one host. Set the web service's `PEAS_METRICS_PORT=9464` to start the separate Deno listener. Set up [the nginx log exporter](../nginx/README.md) on port 9465. Both serve `GET /metrics`. The web listener remains off if the port is missing or blank.

For a private collector elsewhere, specify the exact RFC 1918 IPv4 bind address in `PEAS_METRICS_HOST` and exact collector source address in `PEAS_METRICS_PEER`. Configure the edge exporter equivalently and update scrape targets. Restrict both ports by firewall. These are plaintext listeners. Prefer loopback or an authenticated encrypted tunnel across any untrusted segment. Neither service uses forwarded client headers for scrape authorization.

## Check before use

Run the following in this directory with the Prometheus and Alertmanager tools available. The rule tests use synthetic time series and do not send notifications.

```sh
promtool check config prometheus.yml
promtool test rules traffic.test.yml
amtool check-config alertmanager.yml
```

For a local rehearsal use restricted data directories and loopback-only services. Start each process separately under an unprivileged account.

```sh
alertmanager --config.file=alertmanager.yml --web.listen-address=127.0.0.1:9093 --cluster.listen-address="" --storage.path=./alert-data
prometheus --config.file=prometheus.yml --web.listen-address=127.0.0.1:9090 --storage.tsdb.path=./prom-data --storage.tsdb.retention.time=15d
```

Check the targets every 15 seconds. Confirm the public application has no metrics route and verify the collector from its approved network. Keep any data folders out of the checkout. The example receiver has **no external destination**. Use a protected deployment copy to configure the approved mail relay, credential file and recipient. Validate the copy and verify delivery plus recovery with a planned test alert before relying on it. Maintain a separate check for total collector loss and the campus link. A stopped Prometheus cannot issue its own alert.

## Interpret the signals

| Question | PromQL or inspection |
| --- | --- |
| Which limits are actually active? | `peas_class_enforcing`, `peas_mode == 1`, `sum by (class, mode, reason) (increase(peas_admission_total[5m]))` |
| Is the proxy limiting the classroom? | `sum by (class, outcome) (increase(peas_edge_requests_total{status="429"}[5m]))`. A passed request may still receive an application 429. |
| How fast are successful reads? | `peas:interactive_p95_seconds:5m` alongside `sum by (class) (increase(peas_read_seconds_count[5m]))` |
| How long before a transfer starts? | `peas:download_wait_p95_seconds:5m` includes immediate starts at zero. Review `peas_download_timeouts_total` and waiting counts separately. |
| Is the pool under pressure? | `peas_db_in_use / peas_db_limit`, `peas_db_waiting`, `rate(peas_db_checkout_seconds_total[5m]) / rate(peas_db_checkouts_total[5m])` and statement timeouts |
| Are workers progressing? | `peas_oldest_job_seconds` measures eligible work. Compare import and abstract heartbeats, `time() - peas_job_sample_timestamp_seconds` and operator pauses. Contact and media expose backlog age only. |
| Are the logs reliable? | `peas_edge_log_ready`, `peas_edge_invalid_lines_total`, `peas_edge_late_arrivals_total` and `up` by target |

The application samples worker age in one read-only transaction with a local 500 ms statement timeout. Sampling skips a busy pool. Scraping makes no SQL calls. The readiness poll reuses the existing coalescing database probe. Request totals describe the handler response. Check stream outcomes and download completion separately. The latency histogram counts handler time for successful interactive reads. Neither source confirms a browser saved a file.

The [rules](traffic.rules.yml) include 5-minute nginx refusals above 2% at 100 or more requests, pool pressure over 80% for three minutes, three consecutive failed readiness samples, repeated queue expiries, stale data and missing targets. Set worker deadlines per group after measuring normal processing times. Enable the commented Windows target only after restricting it to the collector and validating the volume labels. Monitor campus utilization, packet loss, provider mitigation and host resource pressure separately. Escalate sustained link saturation with loss or service impact to campus networking.
