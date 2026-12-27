import {
  assert,
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { defaults, DownloadManager } from "../services/downloadManager.ts";
import {
  deliveryPolicy,
  manageDownload,
  readerKey,
} from "../middleware/downloads.ts";
import type { Context } from "../deps.ts";

async function hold(manager: DownloadManager, name: string) {
  const release = await manager.acquire(name);
  assert(typeof release === "function");
  return release;
}

Deno.test("round-robin keeps FIFO order for each reader, even behind a burst", async () => {
  const manager = new DownloadManager({ ...defaults, active: 1 });
  const release = await hold(manager, "busy");
  const order: string[] = [];
  const tasks = ["a1", "a2", "a3", "b1", "b2", "c1"].map(async (id) => {
    const done = await hold(manager, id[0]);
    order.push(id);
    done("finished");
    done("cancelled");
  });
  release("finished");
  await Promise.all(tasks);
  assertEquals(order, ["a1", "b1", "c1", "a2", "b2", "a3"]);
  assertEquals(manager.snapshot().finished, 7);
  assertEquals(manager.snapshot().active, 0);
});

Deno.test("a capped reader does not block other readers or waste spare capacity", async () => {
  const manager = new DownloadManager({
    ...defaults,
    active: 2,
    activePerReader: 1,
  });
  const a = await hold(manager, "a");
  const next = hold(manager, "a");
  const b = await hold(manager, "b");
  const other = hold(manager, "c");
  b("finished");
  (await other)("finished");
  assertEquals(manager.snapshot().waiting, 1);
  a("finished");
  (await next)("finished");
  assertEquals(manager.snapshot().peakPerReader, 1);
});

Deno.test("full queues, wait deadlines and queued disconnects leave no stale waiters", async () => {
  const manager = new DownloadManager({
    ...defaults,
    active: 1,
    waiting: 2,
    waitingPerReader: 1,
    waitMs: 30,
  });
  const a = await hold(manager, "a");
  const abort = new AbortController();
  const b = manager.acquire("b", abort.signal);
  assertEquals(await manager.acquire("b"), 429);
  const c = manager.acquire("c");
  assertEquals(await manager.acquire("d"), 503);
  abort.abort();
  assertEquals(await b, "aborted");
  assertEquals(await c, 503);
  a("finished");
  assertEquals(manager.snapshot().waiting, 0);
  assertEquals(manager.snapshot().abandoned, 1);
  assertEquals(manager.snapshot().timedOut, 1);
  (await hold(manager, "d"))("finished");
});

Deno.test("slow transfers hold permits until end, cancellation, disconnect, error or idle timeout", async () => {
  const manager = new DownloadManager({ ...defaults, active: 1, idleMs: 30 });
  for (const kind of ["cancel", "disconnect", "error", "idle"]) {
    const abort = new AbortController();
    let cancelled = false;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (kind === "error") controller.error(new Error("read failed"));
        else controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        cancelled = true;
      },
    });
    const output = manager.track(
      source,
      await hold(manager, "a"),
      abort.signal,
    );
    const pending = hold(manager, "b");
    const reader = output.getReader();
    assertEquals(manager.snapshot().waiting, 1);
    if (kind === "error") {
      await assertRejects(() => reader.read(), Error, "read failed");
    } else {
      await reader.read();
      assertEquals(manager.snapshot().waiting, 1);
      if (kind === "disconnect") abort.abort();
      if (kind === "cancel") await reader.cancel();
      if (kind === "idle") await new Promise((r) => setTimeout(r, 55));
      if (kind !== "cancel") {
        await assertRejects(() => reader.read(), DOMException);
      }
      assert(cancelled);
    }
    (await pending)("finished");
  }
  assertEquals(manager.snapshot().cancelled, 3);
  assertEquals(manager.snapshot().failed, 1);
  assertEquals(manager.snapshot().active, 0);
});

function context(cookie = "", account?: string) {
  return {
    state: { user: account ? { id: account } : undefined },
    request: {
      url: new URL("https://localhost/api/public/documents/6/download"),
      method: "GET",
      ip: "192.0.2.42",
      originalRequest: {},
      headers: new Headers({ cookie }),
    },
    response: { headers: new Headers(), status: 200 },
  } as unknown as Context;
}

Deno.test("guest cookies are stable, signed, scoped and separate behind one IP, with authenticated IDs preferred", () => {
  const ctx = context();
  assertEquals(readerKey(ctx), "ip:192.0.2.42");
  const cookie = ctx.response.headers.get("set-cookie")!;
  for (
    const flag of [
      "Secure",
      "HttpOnly",
      "SameSite=Lax",
      "Path=/api/",
      "Max-Age=1800",
    ]
  ) assert(cookie.includes(flag));
  const pair = cookie.split(";")[0];
  const key = readerKey(context(pair));
  assert(key.startsWith("guest:"));
  assertEquals(readerKey(context(pair)), key);
  assertEquals(
    readerKey(context(pair.slice(0, -1) + (pair.endsWith("0") ? "1" : "0"))),
    "ip:192.0.2.42",
  );
  assertEquals(readerKey(context(pair, "staff-1")), "account:staff-1");
});

Deno.test("HTTP policy reports queue limits, releases on handler failure and skips inline viewing", async () => {
  const manager = new DownloadManager({
    ...defaults,
    active: 1,
    waiting: 1,
    waitingPerReader: 1,
  });
  const release = await hold(manager, "a");
  const b = hold(manager, "account:b");
  for (const [id, status] of [["b", 429], ["c", 503]] as const) {
    const ctx = context("", id);
    await manageDownload(ctx, () => {
      throw new Error("unexpected handler");
    }, manager);
    assertEquals(ctx.response.status, status);
    assertEquals(ctx.response.headers.get("retry-after"), "5");
  }
  release("finished");
  (await b)("finished");
  await assertRejects(() =>
    manageDownload(context(), () => {
      throw new Error("handler");
    }, manager)
  );
  assertEquals(manager.snapshot().active, 0);
  assertEquals(deliveryPolicy("/api/public/documents/:id/inline"), undefined);
  for (
    const path of [
      "documents/:id/download",
      "compiled-documents/:id/cover/download",
      "compiled-documents/:id/foreword/download",
      "compiled-documents/:id/compilation/download",
      "compiled-documents/:id/complete/download",
    ]
  ) assert(deliveryPolicy("/api/public/" + path));
});
