// Invoked only by the disposable Postgres integration runner.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";

export async function checkTraffic(root, env, temporary, freePort) {
  assert.equal(env.DENO_ENV, "test");
  assert.equal(env.PGHOST, "127.0.0.1");
  assert.equal(env.PGDATABASE, "peas_import_test");
  assert.equal(env.STORAGE_ROOT, path.join(temporary, "storage"));
  const webPort = await freePort();
  let metricsPort = await freePort();
  while (metricsPort === webPort) metricsPort = await freePort();
  const origin = `http://127.0.0.1:${webPort}`;
  const stats = `http://127.0.0.1:${metricsPort}`;
  const policy = path.join(temporary, "traffic.json");
  const staticRoot = path.join(temporary, "static");
  await mkdir(staticRoot);
  const get = (url) =>
    fetch(url, { redirect: "error", signal: AbortSignal.timeout(4000) });
  for (const mode of ["observe", "enforce"]) {
    await writeFile(
      policy,
      JSON.stringify({
        override: {
          state: "overloaded",
          operator: "fixture",
          reason: "local smoke",
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        },
      }),
      { mode: 0o600 },
    );
    const child = spawn("deno", [
      "run",
      "--allow-env",
      "--allow-read",
      "--allow-write",
      "--allow-net=127.0.0.1",
      "server.ts",
    ], {
      stdio: "inherit",
      cwd: path.join(root, "Deno"),
      env: {
        ...env,
        HOST: "127.0.0.1",
        PORT: String(webPort),
        PUBLIC_APP_URL: origin,
        BETTER_AUTH_URL: origin,
        PEAS_TEST_STATIC_ROOT: staticRoot,
        TRUSTED_PROXY_RANGES: "127.0.0.1",
        PEAS_RECOVERY_MODE: "true",
        NEWS_MEDIA_WORKER_ENABLED: "false",
        SMTP_HOST: "",
        PEAS_METRICS_PORT: String(metricsPort),
        PEAS_METRICS_HOST: "127.0.0.1",
        PEAS_METRICS_PEER: "127.0.0.1",
        PEAS_TRAFFIC_CLASSES: "",
        PEAS_TRAFFIC_MODE: mode,
        PEAS_TRAFFIC_POLICY_FILE: policy,
        DB_POOL_SIZE: "5",
      },
    });
    const exited = once(child, "exit");
    try {
      let ready = false;
      for (let i = 0; i < 100 && child.exitCode === null; i++) {
        const res = await get(origin + "/health/ready").catch(() => null);
        if (res) {
          await res.text();
          if (res.status === 200) {
            ready = true;
            break;
          }
        }
        await wait(150);
      }
      assert(ready, "PeAS did not become ready");
      const publicMetrics = await get(origin + "/metrics");
      assert.equal(publicMetrics.status, 404);
      assert(!(await publicMetrics.text()).includes("peas_db_limit"));
      assert.equal((await get(stats + "/health/live")).status, 404);
      const catalog = await get(
        origin + "/api/documents?size=5&search=synthetic-private-query",
      );
      assert.equal(catalog.status, 200);
      assert(Array.isArray((await catalog.json()).documents));
      const extra = await get(origin + "/api/search/suggestions?q=research");
      assert.equal(extra.status, mode === "enforce" ? 503 : 200);
      if (mode === "enforce") {
        assert.equal(extra.headers.get("retry-after"), "5");
      }
      await extra.text();
      const denied = await get(origin + "/api/admin/downloads/status");
      assert([401, 403].includes(denied.status));
      await denied.text();
      const response = await get(stats + "/metrics");
      assert.equal(response.status, 200);
      let text = await response.text();
      for (
        let i = 0;
        i < 30 && text.includes("peas_job_sample_timestamp_seconds 0");
        i++
      ) {
        await wait(100);
        text = await (await get(stats + "/metrics")).text();
      }
      assert(
        text.includes("peas_traffic_enforcing " + Number(mode === "enforce")),
      );
      assert(text.includes('peas_mode{state="overloaded"} 1'));
      assert(
        text.includes(
          'peas_admission_total{class="optional",mode="' + mode +
            '",reason="pressure"} 1',
        ),
      );
      assert(text.includes("peas_db_limit 5"));
      assert(!text.includes("synthetic-private-query"));
      assert.match(text, /peas_job_sample_timestamp_seconds [1-9]/);
      console.log("TRAFFIC_SMOKE", mode, "passed");
    } finally {
      if (child.exitCode === null) child.kill();
      await exited;
    }
  }
}
