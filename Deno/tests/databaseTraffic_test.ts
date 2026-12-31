import assert, {
  deepStrictEqual as assertEquals,
  rejects as assertRejects,
} from "node:assert/strict";
import {
  CatalogBusyError,
  catalogSignal,
  databaseTraffic,
  monitorPool,
  validCatalogQuery,
} from "../services/databaseTraffic.ts";

const settings = { enforce: true, checkoutMs: 500, deadlineMs: 3000 };
const begin = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";

function fakeDb() {
  const events: string[] = [];
  const connection = {
    queryObject<T extends object>(sql: string) {
      events.push(sql);
      return Promise.resolve({ rows: [] as T[] });
    },
    queryArray(sql: string) {
      events.push(sql);
      return Promise.resolve();
    },
    end() {
      events.push("disconnect");
      return Promise.resolve();
    },
    release() {
      events.push("release");
    },
  };
  const driver = {
    available: 3,
    connect() {
      return Promise.resolve(connection);
    },
    end() {
      return Promise.resolve();
    },
  };
  return { driver, connection, events };
}

Deno.test("pool metrics account for ordinary checkouts, failed waits and reserve capacity", async () => {
  const { driver, connection } = fakeDb();
  let now = 0;
  const pool = monitorPool(driver, 3, settings, () => now);
  const wait = Promise.withResolvers<typeof connection>();
  driver.connect = () => wait.promise;
  const lease = pool.connect();
  assertEquals(databaseTraffic().waiting, 1);
  now = 100;
  wait.resolve(connection);
  await lease;
  driver.available = 1;
  assertEquals(databaseTraffic().inUse, 2);
  await assertRejects(
    () => pool.read(pool.budget(), () => Promise.resolve()),
    CatalogBusyError,
  );
  assertEquals(databaseTraffic().refused, 1);
  driver.connect = () => Promise.reject(new Error("network unavailable"));
  await assertRejects(() => pool.connect(), /network unavailable/);
  assertEquals(databaseTraffic().waiting, 0);
  assertEquals(databaseTraffic().checkouts, 1);
  assertEquals(databaseTraffic().waitSeconds, 0.1);
});

Deno.test("late leases are released once without running SQL and outstanding waits are bounded", async () => {
  const { driver, connection, events } = fakeDb();
  const wait = Promise.withResolvers<typeof connection>();
  driver.available = 2;
  driver.connect = () => wait.promise;
  const pool = monitorPool(driver, 2, { ...settings, checkoutMs: 10 });
  await assertRejects(
    () => pool.read(pool.budget(), (r) => r.queryObject("not run")),
    CatalogBusyError,
  );
  assertEquals(databaseTraffic().waiting, 1);
  await assertRejects(
    () => pool.read(pool.budget(), (r) => r.queryObject("not run")),
    CatalogBusyError,
  );
  assertEquals(databaseTraffic().checkoutTimeouts, 1);
  assertEquals(databaseTraffic().refused, 1);
  wait.resolve(connection);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(databaseTraffic().waiting, 0);
  assertEquals(events, ["release"]);
});

Deno.test("catalog siblings share one transaction and spend a declining deadline", async () => {
  const { driver, connection, events } = fakeDb();
  let now = 0;
  const pool = monitorPool(driver, 3, settings, () => now);
  const budget = pool.budget();
  now = 100;
  const query = connection.queryObject;
  connection.queryObject = (sql) => {
    now += 500;
    return query(sql);
  };
  await pool.read(budget, async (r) => {
    await Promise.all([
      r.queryObject("first"),
      r.queryObject("second"),
      r.queryObject("spelling", [], 1500),
    ]);
  });
  assertEquals(events, [
    begin,
    "SET LOCAL statement_timeout = 2900",
    "first",
    "SET LOCAL statement_timeout = 2400",
    "second",
    "SET LOCAL statement_timeout = 1500",
    "spelling",
    "COMMIT",
    "release",
  ]);
  now = 3100;
  await assertRejects(
    () => pool.read(budget, (r) => r.queryObject("fallback")),
    CatalogBusyError,
  );
  assertEquals(databaseTraffic().checkouts, 1);
});

Deno.test("observe mode preserves the suggestion statement limit", async () => {
  const { driver, events } = fakeDb();
  const pool = monitorPool(driver, 3, { ...settings, enforce: false });
  assertEquals(pool.budget(), undefined);
  await pool.read(undefined, (r) => r.queryObject("suggestions"));
  assertEquals(events, [
    begin,
    "SET LOCAL statement_timeout = '3000ms'",
    "suggestions",
    "COMMIT",
    "release",
  ]);
});

Deno.test("query timeout skips siblings and retires a connection that cannot roll back", async () => {
  const { driver, connection, events } = fakeDb();
  connection.queryObject = (sql) => {
    events.push(sql);
    return Promise.reject({ fields: { code: "57014" } });
  };
  connection.queryArray = (sql) => {
    events.push(sql);
    return sql === "ROLLBACK"
      ? Promise.reject(new Error("disconnected"))
      : Promise.resolve();
  };
  const pool = monitorPool(driver, 3, settings, () => 0);
  await assertRejects(
    () =>
      pool.read(
        pool.budget(),
        (r) => Promise.all([r.queryObject("slow"), r.queryObject("skipped")]),
      ),
    CatalogBusyError,
  );
  assertEquals(events, [
    begin,
    "SET LOCAL statement_timeout = 3000",
    "slow",
    "ROLLBACK",
    "disconnect",
    "release",
  ]);
  assertEquals(databaseTraffic().statementTimeouts, 1);
  const response = new CatalogBusyError().response();
  assertEquals(response.status, 503);
  assertEquals(response.headers.get("Retry-After"), "5");
  assertEquals(response.headers.get("Cache-Control"), "private, no-store");
  assertEquals((await response.json()).code, "TRAFFIC_BUSY");
});

Deno.test("disconnect waits for active SQL before rollback and prevents extra queries", async () => {
  const { driver, connection, events } = fakeDb();
  const query = Promise.withResolvers<{ rows: never[] }>();
  const started = Promise.withResolvers<void>();
  connection.queryObject = (sql) => {
    events.push(sql);
    started.resolve();
    return query.promise;
  };
  const pool = monitorPool(driver, 3, settings, () => 0);
  const controller = new AbortController();
  const request = new Request("http://localhost", {
    signal: controller.signal,
  });
  const signal = catalogSignal({ request });
  const result = pool.read(
    pool.budget(signal),
    (r) => Promise.all([r.queryObject("active"), r.queryObject("skipped")]),
  );
  await started.promise;
  controller.abort();
  assertEquals(events.at(-1), "active");
  query.resolve({ rows: [] });
  await assertRejects(() => result, CatalogBusyError);
  assertEquals(events.slice(-3), ["active", "ROLLBACK", "release"]);
  assertEquals(databaseTraffic().statementTimeouts, 0);
  assertEquals(catalogSignal({}), undefined);
});

Deno.test("invalid SQL propagates as an error and does not count as load shedding", async () => {
  const { driver, connection, events } = fakeDb();
  connection.queryObject = () => Promise.reject(new Error("invalid SQL"));
  const pool = monitorPool(driver, 3, settings);
  await assertRejects(
    () => pool.read(pool.budget(), (r) => r.queryObject("broken")),
    /invalid SQL/,
  );
  assertEquals(events.slice(-2), ["ROLLBACK", "release"]);
  assertEquals(databaseTraffic().statementTimeouts, 0);
});

Deno.test("catalog input bounds preserve valid filters and reject unsafe numbers", () => {
  assert(
    validCatalogQuery(
      new URLSearchParams("size=100&page=10&topic=12&year=2024&agenda=5"),
    ),
  );
  for (
    const invalid of [
      "size=0",
      "size=101",
      "size=5junk",
      "page=0",
      "page=9999999999",
      "year=20200",
      "agenda=x",
      "topic=-1",
      "search=" + "a".repeat(501),
      "keyword=" + "b".repeat(257),
    ]
  ) {
    assertEquals(validCatalogQuery(new URLSearchParams(invalid)), false);
  }
});
