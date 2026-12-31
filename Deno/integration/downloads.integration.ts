import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { createHash } from "node:crypto";
import { Application, join, Router } from "../deps.ts";
import { client } from "../db/denopost_conn.ts";
import { pool } from "../config/db.ts";
import { STORAGE_ROOT } from "../config/storage.ts";
import { routes } from "../routes/index.ts";
import { TrafficGuard } from "../middleware/traffic.ts";
import { TrafficMonitor } from "../services/trafficMonitor.ts";
import { parsePolicy } from "../services/trafficPolicy.ts";
import { sampleTrafficJobs } from "../services/trafficJobs.ts";
import { downloads } from "../services/downloadManager.ts";

if (
  Deno.env.get("DENO_ENV") !== "test" ||
  Deno.env.get("PGDATABASE") !== "peas_import_test" ||
  Deno.env.get("PGHOST") !== "127.0.0.1" ||
  !STORAGE_ROOT.includes("peas-import-test-")
) {
  throw new Error("Run with node scripts/run-import-tests.mjs downloads");
}

async function fixture(id: number, mib = 2) {
  const file = await PDFDocument.create();
  const page = file.addPage();
  page.drawText("Download test paper " + id);
  page.node.addContentStream(
    file.context.register(file.context.stream(" ".repeat(mib * 1024 * 1024))),
  );
  const bytes = await file.save();
  await Deno.writeFile(join(STORAGE_ROOT, "thesis", id + ".pdf"), bytes);
  const { rows } = await client.queryObject<{ public_id: string }>(
    "UPDATE documents SET file_path=$1 WHERE id=$2 RETURNING public_id",
    ["storage/thesis/" + id + ".pdf", id],
  );
  return {
    id: rows[0].public_id,
    bytes,
    digest: createHash("sha256").update(bytes).digest("hex"),
  };
}

Deno.test("same-IP guest sessions share the real download routes under concurrent HTTP load", async () => {
  const app = new Application();
  const guard = new TrafficGuard(
    new TrafficMonitor(parsePolicy("{}"), "enforce"),
  );
  app.use(guard.middleware);
  const router = new Router();
  for (const route of routes) {
    if (
      route.method !== "GET" ||
      ![
        "/api/guest/documents/:id",
        "/api/public/documents/:id/download",
        "/api/public/documents/:id/inline",
      ]
        .includes(route.path)
    ) continue;
    const [first, ...rest] = route.middleware ?? [];
    assert(first, "Missing delivery policy for " + route.path);
    router.get(route.path, first, ...rest, route.handler);
  }
  app.use(router.routes());
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    async (req) =>
      (await app.handle(req)) ?? new Response(null, { status: 500 }),
  );
  const base = "http://127.0.0.1:" + server.addr.port;
  try {
    await Deno.mkdir(join(STORAGE_ROOT, "thesis"), { recursive: true });
    const papers = [await fixture(6), await fixture(11)];
    const url = (id: string) =>
      base + "/api/public/documents/" + id + "/download";
    const sessions: string[] = [];
    // Each browser gets its own signed cookie via the real detail endpoint.
    for (let i = 0; i < 160; i++) {
      const res = await fetch(base + "/api/guest/documents/" + papers[0].id);
      await res.bytes();
      assertEquals(res.status, 200);
      const cookie = res.headers.get("set-cookie")?.split(";")[0];
      assert(cookie?.startsWith("peas_delivery="));
      sessions.push(cookie!);
    }
    assertEquals(new Set(sessions).size, 160);
    const sample = await sampleTrafficJobs();
    assert(
      Object.values(sample.jobs).every((value) =>
        Number.isFinite(value) && value >= 0
      ),
    );
    assert(Object.values(sample.heartbeats).every(Number.isFinite));
    const headers = { cookie: sessions[0] };
    const inline = base + "/api/public/documents/" + papers[0].id + "/inline";
    const metadata = await fetch(inline, { headers, method: "HEAD" });
    assertEquals(metadata.status, 200);
    assertEquals(
      metadata.headers.get("content-length"),
      String(papers[0].bytes.length),
    );
    assertEquals(metadata.body, null);
    const range = await fetch(inline, {
      headers: { ...headers, Range: "bytes=0-65535" },
    });
    assertEquals(range.status, 206);
    assertEquals(await range.bytes(), papers[0].bytes.slice(0, 65536));
    const invalidRange = await fetch(inline, {
      headers: { ...headers, Range: "bytes=999999999-" },
    });
    await invalidRange.bytes();
    assertEquals(invalidRange.status, 416);
    assert(guard.metrics().includes('peas_active{class="inline"} 0'));
    for (const [id, status] of [["7", 404], ["invalid", 404]] as const) {
      const res = await fetch(url(id), { headers });
      await res.bytes();
      assertEquals(res.status, status);
    }
    const head = await fetch(url("6"), { headers, method: "HEAD" });
    assertEquals(head.status, 200);
    assertEquals(
      head.headers.get("content-length"),
      String(papers[0].bytes.length),
    );
    assertEquals(head.body, null);
    const partial = await fetch(url(papers[0].id), {
      headers: { ...headers, Range: "bytes=10-65546" },
    });
    assertEquals(partial.status, 206);
    assertEquals(partial.headers.get("content-length"), "65537");
    assertEquals(await partial.bytes(), papers[0].bytes.slice(10, 65547));
    const invalid = await fetch(url("6"), {
      headers: { ...headers, Range: "bytes=999999999-" },
    });
    await invalid.bytes();
    assertEquals(invalid.status, 416);
    assertEquals(
      invalid.headers.get("content-range"),
      "bytes */" + papers[0].bytes.length,
    );

    const receive = async (cookie: string, index: number) => {
      const paper = papers[index % 2];
      const start = performance.now();
      const response = await fetch(url(paper.id), {
        headers: { cookie },
        signal: AbortSignal.timeout(30000),
      });
      if (response.status !== 200) {
        await response.bytes();
        assertEquals(response.headers.get("retry-after"), "5");
      } else {
        assert(
          response.headers.get("content-disposition")?.startsWith(
            "attachment;",
          ),
        );
        const hash = createHash("sha256");
        let size = 0;
        for await (const chunk of response.body!) {
          hash.update(chunk);
          size += chunk.length;
        }
        assertEquals(size, paper.bytes.length);
        assertEquals(hash.digest("hex"), paper.digest);
      }
      return {
        status: response.status,
        ms: Math.round(performance.now() - start),
      };
    };
    for (const count of [25, 50, 100]) {
      const classGroup = sessions.slice(0, count);
      const first = await Promise.all(
        classGroup.map((cookie) => receive(cookie, 0)),
      );
      const second = await Promise.all(
        classGroup.slice(0, 10).map((cookie) => receive(cookie, 1)),
      );
      assert([...first, ...second].every((r) => r.status === 200));
      assertEquals(downloads.snapshot().active, 0);
      assertEquals(downloads.snapshot().waiting, 0);
    }
    for (const mode of ["same", "mixed", "burst", "overload"]) {
      const before = downloads.snapshot();
      const requests = mode === "burst"
        ? [...Array<string>(18).fill(sessions[0]), ...sessions.slice(1, 41)]
        : mode === "overload"
        ? sessions
        : sessions.slice(0, 100);
      const start = performance.now();
      const results = await Promise.all(
        requests.map((cookie, i) => receive(cookie, mode === "same" ? 0 : i)),
      );
      const elapsedMs = Math.round(performance.now() - start);
      const successes = results.filter((r) => r.status === 200);
      const latencies = successes.map((r) => r.ms).sort((a, b) => a - b);
      const after = downloads.snapshot();
      console.log(
        "DOWNLOAD_TEST",
        JSON.stringify({
          mode,
          elapsedMs,
          verified: successes.length,
          p95Ms: latencies[Math.ceil(.95 * latencies.length) - 1],
          rejected: after.rejected - before.rejected,
          stats: after,
        }),
      );
      if (mode === "burst") {
        assert(results.slice(0, 18).some((r) => r.status === 429));
        assert(
          results.slice(0, 18).every((r) => [429, 200].includes(r.status)),
        );
        assert(results.slice(18).every((r) => r.status === 200));
      } else if (mode === "overload") {
        assert(results.some((r) => r.status === 503));
        assert(results.every((r) => r.status === 200 || r.status === 503));
        assertEquals(after.peakWaiting, downloads.limits.waiting);
      } else assertEquals(successes.length, 100);
      assertEquals(after.active, 0);
      assertEquals(after.waiting, 0);
      assertEquals(after.finished - before.finished, successes.length);
      assertEquals(after.peakActive, downloads.limits.active);
      assert(after.peakWaiting > 0);
      assert(after.peakPerReader <= downloads.limits.activePerReader);
    }
    assertEquals((await receive(sessions[0], 0)).status, 200);
    assertEquals(downloads.snapshot().active, 0);
    assertEquals(downloads.snapshot().failed, 0);

    // Do not consume two large responses. Backpressure should keep both
    // slots busy while this browser's third request is still in the queue.
    const large = await fixture(6, 16);
    const waitFor = async (condition: () => boolean) => {
      const deadline = performance.now() + 3000;
      while (!condition() && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert(condition(), JSON.stringify(downloads.snapshot()));
    };
    const slow = await Promise.all(
      [1, 2].map(() => fetch(url(large.id), { headers })),
    );
    const controller = new AbortController();
    const pending = fetch(url(large.id), { headers, signal: controller.signal })
      .then(
        async (response) => {
          await response.body?.cancel();
          return false;
        },
        () => controller.signal.aborted,
      );
    try {
      await waitFor(() => downloads.snapshot().waiting === 1);
      assertEquals(downloads.snapshot().active, 2);
      assertEquals((await receive(sessions[1], 1)).status, 200);
      controller.abort();
      assert(await pending);
      await waitFor(() => downloads.snapshot().waiting === 0);
      const held = fetch(url(papers[1].id), { headers });
      await waitFor(() => downloads.snapshot().waiting === 1);
      await client.queryObject(
        "UPDATE documents SET is_public=false WHERE id=11",
      );
      await slow[0].body?.cancel();
      const denied = await held;
      await denied.bytes();
      assertEquals(denied.status, 404);
    } finally {
      controller.abort();
      await Promise.all(slow.map((response) => response.body?.cancel()));
    }
    await waitFor(() => downloads.snapshot().active === 0);
    assertEquals(downloads.snapshot().abandoned, 1);
    assertEquals(downloads.snapshot().cancelled, 2);
    console.log("DOWNLOAD_CLEANUP", JSON.stringify(downloads.snapshot()));
  } finally {
    await server.shutdown();
    await pool.end();
  }
});
