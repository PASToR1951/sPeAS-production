import {
  enforcedClasses,
  type Policy,
  type Pressure,
  PressureController,
  type TrafficClass,
  type TrafficMode,
} from "./trafficPolicy.ts";
import { databaseTraffic } from "./databaseTraffic.ts";
import { downloads } from "./downloadManager.ts";

import { Histogram } from "./trafficHistogram.ts";

function newWindow() {
  return {
    reads: new Histogram(),
    total: 0,
    failed: 0,
    gauges: 0,
    db: 0,
    queue: 0,
  };
}
const interactive = new Set<TrafficClass>(["page", "detail", "search"]);
export class TrafficMonitor {
  readonly pressure = new PressureController();
  private readonly counts = new Map<string, number>();
  private readonly reads = new Map<TrafficClass, Histogram>();
  private minute = newWindow();
  private start: number;
  private previousTick: number;
  private lastState: Pressure = "normal";
  private lastHold?: string;
  policyValid = true;
  readinessFailures = 0;
  jobAge: Record<string, number> = {};
  jobSampleAt = 0;
  heartbeats: Record<string, number> = {};
  resetWindow(now = performance.now()) {
    this.start = this.previousTick = now;
    this.minute = newWindow();
  }

  constructor(
    public policy: Policy,
    readonly mode: TrafficMode,
    start = performance.now(),
    private readonly selected = enforcedClasses(""),
  ) {
    this.start = this.previousTick = start;
  }
  modeFor(type: TrafficClass): TrafficMode {
    return this.selected.has(type) ? this.mode : "observe";
  }
  get state() {
    return this.pressure.effective(this.policy);
  }
  inc(key: string) {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }
  complete(
    type: TrafficClass,
    status: number,
    duration: number,
    refusal: boolean,
  ) {
    const outcome = refusal ? "refused" : status >= 500 ? "error" : "served";
    this.inc(
      `peas_requests_total{class="${type}",status="${status}",outcome="${outcome}"}`,
    );
    if (type === "health" || type === "asset") return;
    if (!refusal) {
      this.minute.total++;
      if (status >= 500) this.minute.failed++;
    }
    if (interactive.has(type) && status >= 200 && status < 300) {
      this.minute.reads.observe(duration);
      const histogram = this.reads.get(type) ?? new Histogram();
      histogram.observe(duration);
      this.reads.set(type, histogram);
    }
  }

  // Monotonic, non-overlapping windows. Never recover on missing samples.
  tick(
    now = performance.now(),
    db = databaseTraffic(),
    queue = downloads.snapshot().waiting,
  ) {
    const w = this.minute;
    const stale = now - this.previousTick > 5000 || db.limit <= 0 ||
      !Number.isFinite(db.inUse) || db.inUse < 0 || db.inUse > db.limit ||
      !Number.isFinite(queue);
    this.previousTick = now;
    if (!stale) {
      w.gauges++;
      w.db += db.inUse;
      w.queue += queue;
    }
    if (stale || now - this.start >= 60000) {
      const missing = stale || w.gauges < 50;
      if (missing) {
        // A manual override must not silently relax during an observation gap.
        this.pressure.state = this.state;
      }
      this.pressure.sample(
        missing ? null : {
          db: w.db / (w.gauges * db.limit),
          queue: w.queue / (w.gauges * downloads.limits.waiting),
          p95: w.reads.count >= 100 ? w.reads.p95() : undefined,
          failureRate: w.total >= 100 ? w.failed / w.total : undefined,
        },
        this.policy.acknowledge,
      );
      this.start = now;
      this.minute = newWindow();
    }
    const state = this.state;
    if (state !== this.lastState || this.lastHold !== this.pressure.hold) {
      console.warn("[traffic] policy state", {
        at: new Date().toISOString(),
        mode: this.mode,
        from: this.lastState,
        to: state,
        reason: state !== this.pressure.state
          ? "operator"
          : this.pressure.reason,
        recoveryHold: this.pressure.hold ?? null,
      });
      this.lastHold = this.pressure.hold;
      this.lastState = state;
    }
  }

  metrics(active: ReadonlyMap<TrafficClass, number>) {
    const db = databaseTraffic(), jobs = downloads.snapshot();
    const values = {
      traffic_enforcing: Number(this.mode === "enforce"),
      policy_valid: Number(this.policyValid),
      recovery_hold: Number(!!this.pressure.hold),
      readiness_failures: this.readinessFailures,
      db_limit: db.limit,
      db_in_use: db.inUse,
      db_waiting: db.waiting,
      db_checkouts_total: db.checkouts,
      db_checkout_seconds_total: db.waitSeconds,
      db_checkout_timeouts_total: db.checkoutTimeouts,
      db_statement_timeouts_total: db.statementTimeouts,
      db_refused_total: db.refused,
      download_active: jobs.active,
      download_waiting: jobs.waiting,
      download_waiting_limit: downloads.limits.waiting,
      download_timeouts_total: jobs.timedOut,
      download_rejected_total: jobs.rejected,
      download_cancelled_total: jobs.cancelled,
      download_failed_total: jobs.failed,
      download_idle_total: jobs.idle,
      download_abandoned_total: jobs.abandoned,
      download_finished_total: jobs.finished,
      download_denied_total: jobs.denied,
      job_sample_timestamp_seconds: this.jobSampleAt,
    };
    const lines = Object.entries(values).map(([name, value]) =>
      `peas_${name} ${value}`
    );
    lines.push(
      "# TYPE peas_download_wait_seconds histogram",
      ...downloads.waits.lines("peas_download_wait_seconds"),
    );
    for (const [worker, value] of Object.entries(this.heartbeats)) {
      lines.push(
        'peas_worker_heartbeat_timestamp_seconds{worker="' + worker + '"} ' +
          value,
      );
    }
    for (const [worker, value] of Object.entries(this.jobAge)) {
      lines.push(`peas_oldest_job_seconds{worker="${worker}"} ${value}`);
    }
    for (const state of ["normal", "busy", "overloaded"]) {
      lines.push(`peas_mode{state="${state}"} ${Number(state === this.state)}`);
    }
    for (const type of [...Object.keys(this.policy.limits), "download"]) {
      lines.push(
        'peas_class_enforcing{class="' + type + '"} ' +
          Number(this.modeFor(type as TrafficClass) === "enforce"),
      );
    }
    for (const [type, limit] of Object.entries(this.policy.limits)) {
      lines.push(
        `peas_active{class="${type}"} ${active.get(type as TrafficClass) ?? 0}`,
        `peas_limit{class="${type}"} ${limit}`,
      );
    }
    for (const [key, count] of this.counts) lines.push(`${key} ${count}`);
    if (this.reads.size) lines.push("# TYPE peas_read_seconds histogram");
    for (const [type, hist] of this.reads) {
      lines.push(...hist.lines("peas_read_seconds", type));
    }
    return lines.join("\n") + "\n";
  }
}
