import type { Context } from "../deps.ts";
import { downloads } from "../services/downloadManager.ts";
import { TrafficMonitor } from "../services/trafficMonitor.ts";
import { type TrafficClass, trafficClass } from "../services/trafficPolicy.ts";
import { readerKey, requestSignal } from "./downloads.ts";

const busyClasses = new Set<TrafficClass>(["optional", "export"]);
const overloadedClasses = new Set<TrafficClass>([
  "upload",
  "render",
  "download",
]);

function busy(ctx: Context, status: 429 | 503) {
  ctx.response.status = status;
  ctx.response.headers.set("Retry-After", "5");
  ctx.response.headers.set("Cache-Control", "private, no-store");
  const message = status === 429
    ? "Too many simultaneous requests. Try again in 5 seconds."
    : "The archive is busy. Try again in 5 seconds.";
  if (ctx.request.headers.get("Accept")?.includes("text/html")) {
    ctx.response.type = "text/plain";
    ctx.response.body = message;
  } else {
    ctx.response.type = "application/json";
    ctx.response.body = { code: "TRAFFIC_BUSY", error: message, message };
  }
}

// One bounded counter per class. Never allocate a waiting queue for interactive
// reads. Downloads retain their existing fair scheduler and abort semantics.
export class TrafficGuard {
  private readonly active = new Map<TrafficClass, number>();
  private readonly readers = new Map<string, number>();
  constructor(readonly monitor: TrafficMonitor) {}

  metrics() {
    return this.monitor.metrics(this.active);
  }

  middleware = async (ctx: Context, next: () => Promise<unknown>) => {
    const { request, response } = ctx;
    const type = trafficClass(request.method, request.url);
    const { state, policy } = this.monitor;
    const mode = this.monitor.modeFor(type);
    const started = performance.now();
    const active = this.active.get(type) ?? 0;
    const full = type !== "download" && active >= policy.limits[type];
    const pause = (state !== "normal" && busyClasses.has(type)) ||
      (state === "overloaded" && overloadedClasses.has(type));
    const refuse = (reason: "pressure" | "capacity" | "reader") => {
      this.monitor.inc(
        `peas_admission_total{class="${type}",mode="${mode}",reason="${reason}"}`,
      );
      if (mode === "observe") return false;
      busy(ctx, reason === "reader" ? 429 : 503);
      return true;
    };
    if ((pause || full) && refuse(pause ? "pressure" : "capacity")) {
      this.monitor.complete(type, response.status, 0, true);
      return;
    }
    let reader: string | undefined;
    // The route calls this after its own authentication and before resolving
    // the file. Use a signed browser key only for public reads.
    if (type === "inline") {
      ctx.state.admitInline = () => {
        if (reader) return true;
        const key = readerKey(ctx);
        const current = this.readers.get(key) ?? 0;
        if (current >= policy.inlinePerReader && refuse("reader")) return false;
        reader = key;
        this.readers.set(key, current + 1);
        return true;
      };
    }
    this.active.set(type, active + 1);
    const release = () => {
      this.active.set(type, this.active.get(type)! - 1);
      if (reader) {
        const remaining = this.readers.get(reader)! - 1;
        if (remaining) this.readers.set(reader, remaining);
        else this.readers.delete(reader);
      }
    };
    let streaming = false;
    let status = 500;
    try {
      await next();
      const body = response.body;
      if (
        (type === "inline" || type === "media" || type === "render") &&
        body instanceof ReadableStream
      ) {
        if (request.method === "HEAD") {
          await body.cancel();
          response.body = null;
        } else {
          // Keep the permit until the source closes, even when the Oak
          // handler has already returned. Do not buffer the response.
          response.headers.set("X-Accel-Buffering", "no");
          response.body = downloads.track(
            body,
            (outcome) => {
              release();
              this.monitor.inc(
                'peas_streams_total{class="' + type + '",outcome="' + outcome +
                  '"}',
              );
            },
            requestSignal(ctx),
            () => {
              this.monitor.inc('peas_stream_idle_total{class="' + type + '"}');
            },
          );
          streaming = true;
        }
      }
      status = response.status;
    } finally {
      if (!streaming) release();
      const refusal = status === 429 ||
        (status === 503 && response.headers.has("Retry-After"));
      this.monitor.complete(
        type,
        status,
        (performance.now() - started) / 1000,
        refusal,
      );
    }
  };
}
