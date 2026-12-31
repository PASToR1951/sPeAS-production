import { Histogram } from "./trafficHistogram.ts";

// One scheduler per web process. Each nonempty FIFO gets one turn per pass.
export interface DownloadLimits {
  active: number;
  activePerReader: number;
  waiting: number;
  waitingPerReader: number;
  waitMs: number;
  idleMs: number;
}

export const defaults: DownloadLimits = {
  active: 8,
  activePerReader: 2,
  waiting: 128,
  waitingPerReader: 4,
  waitMs: 15_000,
  idleMs: 60_000,
};

function limit(name: string, fallback: number) {
  const value = Number(Deno.env.get("PEAS_DOWNLOAD_" + name) ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error("Invalid PEAS_DOWNLOAD_" + name);
  }
  return value;
}

type Outcome = "finished" | "cancelled" | "failed" | "denied" | "head";
type Release = (outcome: Outcome) => void;
type Admission = Release | 429 | 503 | "aborted";
type Waiter = (result: Admission) => void;

export class DownloadManager {
  readonly waits = new Histogram();
  private readonly running = new Map<string, number>();
  private readonly queues = new Map<string, Waiter[]>();
  private readonly stats = {
    active: 0,
    waiting: 0,
    peakActive: 0,
    peakWaiting: 0,
    peakPerReader: 0,
    admitted: 0,
    rejected: 0,
    timedOut: 0,
    idle: 0,
    abandoned: 0,
    finished: 0,
    cancelled: 0,
    failed: 0,
    denied: 0,
    head: 0,
  };

  constructor(readonly limits: DownloadLimits = defaults) {}

  recordIdle() {
    this.stats.idle++;
  }

  snapshot() {
    return { ...this.stats };
  }

  private available(key: string) {
    return this.stats.active < this.limits.active &&
      (this.running.get(key) ?? 0) < this.limits.activePerReader;
  }

  private start(key: string): Release {
    const count = (this.running.get(key) ?? 0) + 1;
    this.running.set(key, count);
    const s = this.stats;
    s.admitted++;
    s.active++;
    s.peakActive = Math.max(s.active, s.peakActive);
    s.peakPerReader = Math.max(count, s.peakPerReader);
    let released = false;
    return (outcome) => {
      if (released) return;
      released = true;
      s[outcome]++;
      s.active--;
      const remaining = this.running.get(key)! - 1;
      if (remaining) this.running.set(key, remaining);
      else this.running.delete(key);
      // A release frees one slot. Skip capped readers without blocking others.
      for (const [reader, queue] of this.queues) {
        if (!this.available(reader)) continue;
        const admit = queue.shift()!;
        this.queues.delete(reader);
        if (queue.length) this.queues.set(reader, queue);
        admit(this.start(reader));
        break;
      }
    };
  }

  async acquire(key: string, signal?: AbortSignal): Promise<Admission> {
    if (signal?.aborted) return "aborted";
    if (this.available(key)) {
      this.waits.observe(0);
      return this.start(key);
    }
    const queue = this.queues.get(key) ?? [];
    const s = this.stats;
    if (
      queue.length >= this.limits.waitingPerReader ||
      s.waiting >= this.limits.waiting
    ) {
      s.rejected++;
      return queue.length >= this.limits.waitingPerReader ? 429 : 503;
    }
    const queuedAt = performance.now();
    return await new Promise<Admission>((resolve) => {
      const finish: Waiter = (result) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        s.waiting--;
        if (typeof result === "function") this.waits.observe((performance.now() - queuedAt) / 1000);
        resolve(result);
      };
      const remove = (result: "aborted" | 503) => {
        queue.splice(queue.indexOf(finish), 1);
        if (!queue.length) this.queues.delete(key);
        if (result === 503) s.timedOut++;
        else s.abandoned++;
        finish(result);
      };
      const abort = () => remove("aborted");
      const timer = setTimeout(() => remove(503), this.limits.waitMs);
      signal?.addEventListener("abort", abort, { once: true });
      queue.push(finish);
      this.queues.set(key, queue);
      s.waiting++;
      s.peakWaiting = Math.max(s.peakWaiting, s.waiting);
    });
  }

  // The handler returns before the HTTP server consumes the file. Hold the
  // permit until the source ends, fails or is cancelled. Never buffer ahead.
  track(
    body: ReadableStream<Uint8Array>,
    release: Release,
    signal?: AbortSignal,
    onIdle?: () => void,
  ) {
    const reader = body.getReader();
    let timer: ReturnType<typeof setTimeout>;
    let ended = false;
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const finish = (result: Outcome) => {
      ended = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      release(result);
    };
    const cancel = async (reason: unknown) => {
      if (ended) return;
      finish("cancelled");
      await reader.cancel(reason).catch(() => {});
    };
    const abort = () => {
      if (ended) return;
      controller.error(new DOMException("Download interrupted", "AbortError"));
      void cancel("Download interrupted");
    };
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        onIdle?.();
        abort();
      }, this.limits.idleMs);
    };
    return new ReadableStream<Uint8Array>({
      start(output) {
        controller = output;
        if (signal?.aborted) return abort();
        signal?.addEventListener("abort", abort, { once: true });
        reset();
      },
      async pull(output) {
        try {
          const chunk = await reader.read();
          if (ended) return;
          if (chunk.done) {
            finish("finished");
            output.close();
          } else {
            output.enqueue(chunk.value);
            reset();
          }
        } catch (error) {
          if (ended) return;
          finish("failed");
          output.error(error);
        }
      },
      cancel,
    }, { highWaterMark: 0 });
  }
}

export const downloads = new DownloadManager({
  active: limit("ACTIVE", defaults.active),
  activePerReader: limit("ACTIVE_PER_READER", defaults.activePerReader),
  waiting: limit("WAITING", defaults.waiting),
  waitingPerReader: limit("WAITING_PER_READER", defaults.waitingPerReader),
  waitMs: limit("WAIT_MS", defaults.waitMs),
  idleMs: limit("IDLE_MS", defaults.idleMs),
});
