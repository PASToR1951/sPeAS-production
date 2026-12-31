import { TrafficGuard } from "../middleware/traffic.ts";
import { databaseTraffic } from "./databaseTraffic.ts";
import { TrafficMonitor } from "./trafficMonitor.ts";
import {
  enforcedClasses,
  parsePolicy,
  readPolicy,
  trafficMode,
} from "./trafficPolicy.ts";

function privateV4(ip: string) {
  const fields = ip.split(".");
  if (
    fields.length !== 4 ||
    !fields.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) < 256)
  ) return false;
  const [a, b] = fields.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

export function scrapeSettings(
  portText?: string,
  hostname = "127.0.0.1",
  peer?: string,
) {
  if (!portText) return;
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1024 || port > 65535) {
    throw new Error("Invalid PEAS_METRICS_PORT");
  }
  if (hostname === "127.0.0.1" && (!peer || peer === hostname)) {
    return { port, hostname, peer: hostname };
  }
  if (!privateV4(hostname) || !peer || !privateV4(peer)) {
    throw new Error(
      "Metrics require loopback or an explicit private IPv4 bind and collector peer",
    );
  }
  return { port, hostname, peer };
}

// No client address headers are trusted here. Never register this on Oak.
export function scrape(
  request: Request,
  remote: string,
  peer: string,
  guard: TrafficGuard,
) {
  const url = new URL(request.url);
  if (
    remote !== peer || request.method !== "GET" ||
    url.pathname !== "/metrics" || url.search
  ) {
    return new Response(null, { status: 404 });
  }
  return new Response(guard.metrics(), {
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function reloadTrafficPolicy(
  monitor: TrafficMonitor,
  path: string,
) {
  try {
    const policy = await readPolicy(path);
    if (
      JSON.stringify(policy.override) !==
        JSON.stringify(monitor.policy.override)
    ) {
      console.warn(
        "[traffic] override updated",
        policy.override ?? "expired or removed",
      );
    }
    monitor.policy = policy;
    monitor.policyValid = true;
  } catch {
    if (monitor.policyValid) {
      console.error(
        "[traffic] policy reload rejected, retaining last valid settings",
      );
    }
    monitor.policyValid = false;
  }
}

export async function createTrafficRuntime() {
  const path = Deno.env.get("PEAS_TRAFFIC_POLICY_FILE");
  const policy = path ? await readPolicy(path) : parsePolicy("{}");
  const monitor = new TrafficMonitor(
    policy,
    trafficMode(),
    performance.now(),
    enforcedClasses(),
  );
  const guard = new TrafficGuard(monitor);
  const config = scrapeSettings(
    Deno.env.get("PEAS_METRICS_PORT"),
    Deno.env.get("PEAS_METRICS_HOST"),
    Deno.env.get("PEAS_METRICS_PEER"),
  );

  function start(
    ready: () => Promise<boolean>,
    sample: () => Promise<
      { jobs: Record<string, number>; heartbeats: Record<string, number> }
    >,
  ) {
    monitor.resetWindow();
    const timers = [setInterval(() => monitor.tick(), 1000)];
    // Slow or unavailable dependencies cannot build a backlog of sampler jobs.
    function poll(fn: () => Promise<void>) {
      let pending = false;
      const run = async () => {
        if (pending) return;
        pending = true;
        try {
          await fn();
        } finally {
          pending = false;
        }
      };
      void run();
      timers.push(setInterval(run, 15000));
    }
    if (path) poll(() => reloadTrafficPolicy(monitor, path));
    let server: Deno.HttpServer<Deno.NetAddr> | undefined;
    if (config) {
      const { port, hostname, peer } = config;
      try {
        server = Deno.serve({
          port,
          hostname,
          onListen() {
            console.info("[traffic] private metrics enabled");
          },
        }, (req, info) => scrape(req, info.remoteAddr.hostname, peer, guard));
      } catch {
        console.error(
          "[traffic] private metrics unavailable, check listener configuration",
        );
      }
      if (server) {
        // Check spare capacity before the readiness poll starts its own checkout.
        poll(async () => {
          const db = databaseTraffic();
          if (db.waiting || db.inUse >= db.limit * .8) return;
          try {
            const { jobs, heartbeats } = await sample();
            monitor.jobAge = jobs;
            monitor.heartbeats = heartbeats;
            monitor.jobSampleAt = Date.now() / 1000;
          } catch {
            // Leave the previous timestamp intact. The stale sample alert
            // covers timeouts, missing relations and a saturated pool.
          }
        });
        poll(async () => {
          const ok = await ready().catch(() => false);
          monitor.readinessFailures = ok ? 0 : monitor.readinessFailures + 1;
        });
      }
    }
    return async () => {
      timers.forEach(clearInterval);
      await server?.shutdown();
    };
  }
  return { middleware: guard.middleware, start };
}
