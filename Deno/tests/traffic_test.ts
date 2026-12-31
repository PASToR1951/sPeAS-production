import assert, {
  deepStrictEqual as assertEquals,
  rejects as assertRejects,
  throws as assertThrows,
} from "node:assert/strict";
import type { Context } from "../deps.ts";
import { TrafficGuard } from "../middleware/traffic.ts";
import { admitInline, readerKey } from "../middleware/downloads.ts";
import { TrafficMonitor } from "../services/trafficMonitor.ts";
import {
  enforcedClasses,
  parsePolicy,
  PressureController,
  readPolicy,
  trafficClass,
  trafficMode,
} from "../services/trafficPolicy.ts";
import { databaseTraffic } from "../services/databaseTraffic.ts";
import {
  reloadTrafficPolicy,
  scrape,
  scrapeSettings,
} from "../services/trafficRuntime.ts";

const base = "https://example.invalid";
const inline = "/api/public/documents/123/inline";
function ctx(path: string, method = "GET", cookie = "", ip = "192.0.2.1") {
  return {
    state: {},
    request: {
      method,
      url: new URL(path, base),
      ip,
      headers: new Headers({ cookie }),
      originalRequest: {},
    },
    response: { headers: new Headers(), status: 200 },
  } as unknown as Context;
}
const testGuard = (raw = "{}", mode: "observe" | "enforce" = "enforce") =>
  new TrafficGuard(new TrafficMonitor(parsePolicy(raw), mode, 0));
const next = () => Promise.resolve();
function signedCookie() {
  const c = ctx(inline);
  readerKey(c);
  return c.response.headers.get("Set-Cookie")!.split(";")[0];
}

Deno.test("traffic classes preserve file aliases, reads, uploads and fallback", () => {
  for (
    const [method, path, expected] of [
      ["GET", "/api/documents/?search=example", "search"],
      ["GET", "/api/search/suggestions", "optional"],
      ["GET", "/api/guest/documents/abc/related", "optional"],
      ["GET", "/api/public/compiled-documents/1", "detail"],
      ["GET", "/api/public/compiled-documents/1/cover/image/left", "render"],
      ["GET", "/api/papers/a/stream?download=true", "download"],
      ["GET", "/api/papers/a/stream", "inline"],
      ["HEAD", "/api/documents/1/download?inline=true", "inline"],
      ["HEAD", inline, "inline"],
      [
        "GET",
        "/api/compiled-documents/x/foreword?disposition=inline",
        "inline",
      ],
      [
        "GET",
        "/api/compiled-documents/x/cover?disposition=attachment",
        "download",
      ],
      ["GET", "/api/public/compiled-documents/1/complete/download", "download"],
      ["GET", "/api/admin/import-batches/a/exports/1", "download"],
      ["GET", "/api/content/upload/jobs/a/assets/1", "inline"],
      ["POST", "/api/content/upload", "upload"],
      ["PUT", "/api/content/upload/jobs/a/review", "write"],
      ["GET", "/api/admin/reports/export", "export"],
      ["POST", "/api/auth/sign-in/email", "auth"],
      ["GET", "/api/news/media/2/3", "media"],
      ["GET", "/health/ready", "health"],
      ["GET", "/api/unknown/download", "fallback"],
      ["GET", "/metrics", "fallback"],
    ]
  ) assertEquals(trafficClass(method, new URL(path, base)), expected, path);
});

Deno.test("only valid finite policies load, expiry cannot relax automatic pressure", async () => {
  for (
    const raw of [
      "[]",
      '{"limits":{"unknown":1}}',
      '{"limits":{"auth":0}}',
      '{"inlinePerReader":1.2}',
      '{"limits":{"page":"5"}}',
      '{"override":{"state":"normal"}}',
    ]
  ) assertThrows(() => parsePolicy(raw));
  assertThrows(() => trafficMode("automatic"));
  const manual = (ms: number) =>
    JSON.stringify({
      override: {
        state: "busy",
        operator: "fixture",
        reason: "test",
        expiresAt: new Date(ms).toISOString(),
      },
    });
  assertThrows(() => parsePolicy(manual(3600001), 0));
  const valid = parsePolicy(manual(30000), 0);
  const p = new PressureController();
  assertEquals(p.effective(valid, 29000), "busy");
  assertEquals(p.effective(valid, 30000), "normal");
  p.state = "overloaded";
  assertEquals(p.effective(valid, 5000), "overloaded");
  const path = await Deno.makeTempFile();
  const monitor = testGuard().monitor;
  try {
    await Deno.writeTextFile(path, '{"limits":{"search":7}}');
    await reloadTrafficPolicy(monitor, path);
    assertEquals(monitor.policy.limits.search, 7);
    await Deno.writeTextFile(path, '{"limits":{"search":-3}}');
    await reloadTrafficPolicy(monitor, path);
    assertEquals(monitor.policy.limits.search, 7);
    assert(!monitor.policyValid);
    await Deno.writeTextFile(path, "{}");
    await reloadTrafficPolicy(monitor, path);
    assert(monitor.policyValid);
    await Deno.writeTextFile(path, " ".repeat(16385));
    await assertRejects(() => readPolicy(path));
    await assertRejects(() => readPolicy("./relative"));
  } finally {
    await Deno.remove(path);
  }
});

Deno.test("pressure hysteresis counts consecutive windows and requires incident-specific recovery", () => {
  const p = new PressureController();
  const clear = { db: .6, queue: .2 },
    warning = { db: .8, queue: .2 },
    severe = { db: .95, queue: .9 };
  p.sample(warning);
  p.sample(clear);
  p.sample(warning);
  p.sample(warning);
  assertEquals(p.state, "normal");
  p.sample(warning);
  assertEquals(p.state, "busy");
  p.sample(severe);
  assertEquals(p.state, "busy");
  p.sample(severe);
  assertEquals(p.state, "overloaded");
  p.sample(null);
  const hold = p.hold;
  assert(hold);
  for (let i = 0; i < 15; i++) p.sample(clear, crypto.randomUUID());
  assertEquals(p.state, "overloaded");
  for (let i = 0; i < 4; i++) p.sample(clear, hold);
  assertEquals(p.state, "overloaded");
  p.sample(clear);
  assertEquals(p.state, "busy");
  for (let i = 0; i < 9; i++) p.sample(clear);
  assertEquals(p.state, "busy");
  p.sample(clear);
  assertEquals(p.state, "normal");
  p.sample(null);
  p.sample(clear, hold);
  assert(p.hold && p.hold !== hold);
});

Deno.test("clocked samples separate deliberate refusals, sparse reads, latency and stale telemetry", () => {
  const m = testGuard().monitor;
  let t = 0;
  const db = { ...databaseTraffic(), limit: 20, inUse: 1 };
  const minute = (requests: number, latency: number) => {
    for (let i = 0; i < requests; i++) {
      m.complete("search", 200, latency, false);
    }
    for (let i = 0; i < 100; i++) m.complete("search", 503, 0, true);
    for (let i = 0; i < 60; i++) m.tick(t += 1000, db, 0);
  };
  for (let i = 0; i < 3; i++) minute(99, 4);
  for (let i = 0; i < 3; i++) minute(100, .4);
  assertEquals(m.state, "normal");
  for (let i = 0; i < 3; i++) minute(100, 2);
  assertEquals(m.state, "busy");
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 5; j++) m.complete("search", 500, .2, false);
    minute(100, 4);
  }
  assertEquals(m.state, "overloaded");
  m.tick(t + 6000, db, 0);
  assert(m.pressure.hold);
  const text = m.metrics(new Map());
  assert(
    text.includes('peas_read_seconds_bucket{class="search",le="1.5"} 300'),
  );
  assert(text.includes("peas_recovery_hold 1"));
});

Deno.test("saturation has no interactive queue, isolates essential work and reports only in observe mode", async () => {
  for (const mode of ["observe", "enforce"] as const) {
    const guard = testGuard('{"limits":{"search":1}}', mode);
    const pending = Promise.withResolvers<void>();
    const first = guard.middleware(
      ctx("/api/documents"),
      () => pending.promise,
    );
    const second = ctx("/api/documents?search=private-query");
    await guard.middleware(second, next);
    assertEquals(second.response.status, mode === "enforce" ? 503 : 200);
    assert(guard.metrics().includes('reason="capacity"} 1'));
    assert(!guard.metrics().includes("private-query"));
    guard.monitor.pressure.state = "overloaded";
    for (
      const [path, method, status] of [
        ["/health/ready", "GET", 200],
        ["/api/auth/sign-in/email", "POST", 200],
        ["/api/documents/1", "PUT", 200],
        ["/api/search/suggestions", "GET", 503],
        ["/api/content/upload", "POST", 503],
        ["/api/public/documents/abc/download", "GET", 503],
        ["/api/papers/x/pages/3", "GET", 503],
      ] as const
    ) {
      const c = ctx(path, method);
      await guard.middleware(c, next);
      assertEquals(c.response.status, mode === "enforce" ? status : 200);
      if (c.response.status === 503) {
        assertEquals(c.response.headers.get("Retry-After"), "5");
        assert(c.response.headers.get("Cache-Control")?.includes("no-store"));
      }
    }
    pending.resolve();
    await first;
    await assertRejects(() =>
      guard.middleware(
        ctx("/api/documents"),
        () => Promise.reject(new Error("fixture")),
      )
    );
    assert(guard.metrics().includes('peas_active{class="search"} 0'));
  }
});

Deno.test("inline permits survive handler exit and isolate signed readers at a shared address", async () => {
  const guard = testGuard('{"limits":{"inline":3},"inlinePerReader":2}');
  const a = signedCookie(), b = signedCookie();
  const open = async (cookie: string, method = "GET") => {
    const c = ctx(inline, method, cookie);
    await guard.middleware(c, () =>
      admitInline(c, () => {
        c.response.body = new ReadableStream<Uint8Array>();
        return Promise.resolve();
      }));
    return c.response;
  };
  const first = await open(a), second = await open(a);
  const refused = await open(a);
  assertEquals(refused.status, 429);
  const third = await open(b);
  assertEquals(third.status, 200);
  assertEquals((await open(b)).status, 503);
  for (const r of [first, second, third]) {
    await (r.body as ReadableStream).cancel();
  }
  const head = await open(a, "HEAD");
  assertEquals(head.body, null);
  assert(guard.metrics().includes('peas_active{class="inline"} 0'));
  assert(!guard.metrics().includes(a));
});

Deno.test("private metrics require a direct approved peer and never trust forwarded values", async () => {
  assertEquals(scrapeSettings(), undefined);
  const local = scrapeSettings("9464")!;
  assertEquals(local.peer, "127.0.0.1");
  for (const host of ["0.0.0.0", "::", "192.0.2.5", "10.4.5.6", "10.00.0.1"]) {
    assertThrows(() => scrapeSettings("9464", host));
  }
  assertThrows(() => scrapeSettings("90000"));
  const { peer } = scrapeSettings("9464", "10.4.5.6", "192.168.3.1")!;
  const guard = testGuard();
  const request = new Request(base + "/metrics", {
    headers: { "X-Forwarded-For": peer },
  });
  assertEquals(scrape(request, "192.168.3.2", peer, guard).status, 404);
  assertEquals(
    scrape(new Request(base + "/metrics?path"), peer, peer, guard).status,
    404,
  );
  assertEquals(
    scrape(
      new Request(base + "/metrics", { method: "POST" }),
      peer,
      peer,
      guard,
    ).status,
    404,
  );
  const response = scrape(request, peer, peer, guard);
  assertEquals(response.status, 200);
  const text = await response.text();
  assert(text.includes("peas_download_wait_seconds_bucket"));
  assert(!text.includes(peer));
});

Deno.test("phased rollout enforces only named classes, observation overrides selection", () => {
  const classes = enforcedClasses("optional, inline");
  assertThrows(() => enforcedClasses("badclass"));
  const monitor = new TrafficMonitor(parsePolicy("{}"), "enforce", 0, classes);
  assertEquals(monitor.modeFor("optional"), "enforce");
  assertEquals(monitor.modeFor("download"), "observe");
  assertEquals(monitor.modeFor("inline"), "enforce");
  assertEquals(
    new TrafficMonitor(parsePolicy("{}"), "observe", 0, classes).modeFor(
      "inline",
    ),
    "observe",
  );
});

Deno.test("a gap during an operator override retains its state and pool threshold comparisons are exact", () => {
  const m = testGuard().monitor;
  const db = { ...databaseTraffic(), limit: 20, inUse: 16 };
  for (let t = 1000; t <= 180000; t += 1000) m.tick(t, db, 0);
  assertEquals(m.state, "busy");
  m.policy.override = {
    state: "overloaded",
    expires: Date.now() + 10000,
    operator: "fixture",
    reason: "smoke",
  };
  m.tick(190000, db, 0);
  delete m.policy.override;
  assertEquals(m.state, "overloaded");
  assert(m.pressure.hold);
});
