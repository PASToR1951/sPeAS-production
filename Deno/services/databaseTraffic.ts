import { enforcedClasses, trafficMode } from "./trafficPolicy.ts";
import { normalizePublicationDates } from "../utils/publicationDate.ts";

export interface CatalogReader {
  queryObject<T extends object = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
    maxMs?: number,
  ): Promise<{ rows: T[] }>;
}

interface Connection extends CatalogReader {
  queryArray(sql: string): Promise<unknown>;
  release(): void;
  end(): Promise<void>;
}

export class CatalogBusyError extends Error {
  constructor() {
    super("The catalog is busy. Please try again in a few seconds.");
  }

  response() {
    return Response.json(
      { code: "TRAFFIC_BUSY", error: "TRAFFIC_BUSY", message: this.message },
      {
        status: 503,
        headers: { "Retry-After": "5", "Cache-Control": "private, no-store" },
      },
    );
  }
}

// Oak only has a native AbortSignal on the adapters that expose a Request.
export function catalogSignal(native?: object) {
  return native && "request" in native && native.request instanceof Request
    ? native.request.signal
    : undefined;
}

export function validCatalogQuery(params: URLSearchParams) {
  function positiveInt(name: string, max: number) {
    const raw = params.get(name);
    return raw === null ||
      (/^\d{1,10}$/.test(raw) && Number(raw) >= 1 && Number(raw) <= max);
  }
  return positiveInt("size", 100) && positiveInt("page", 2_147_483_647) &&
    positiveInt("agenda", 2_147_483_647) &&
    positiveInt("topic", 2_147_483_647) &&
    (!params.has("year") || /^\d{4}$/.test(params.get("year")!)) &&
    (params.get("search")?.length ?? 0) <= 500 &&
    ["category", "keyword", "doc_types", "sort"].every((key) =>
      (params.get(key)?.length ?? 0) <= 256
    );
}

function milliseconds(name: string, fallback: number) {
  const n = Number(Deno.env.get(name) ?? fallback);
  if (!Number.isSafeInteger(n) || n < 1 || n > 60_000) {
    throw new Error(name + " must be an integer between 1 and 60000");
  }
  return n;
}

export function catalogSettings() {
  return {
    enforce: trafficMode() === "enforce" && enforcedClasses().has("search"),
    checkoutMs: milliseconds("PEAS_CATALOG_CHECKOUT_MS", 500),
    deadlineMs: milliseconds("PEAS_CATALOG_DEADLINE_MS", 3000),
  };
}

export type CatalogBudget = { deadline: number; signal?: AbortSignal };

const emptyCounters = {
  waiting: 0,
  checkouts: 0,
  waitSeconds: 0,
  checkoutTimeouts: 0,
  statementTimeouts: 0,
  refused: 0,
};
let snapshot = () => ({ ...emptyCounters, limit: 0, inUse: 0 });

// The metric reader may be imported before the pool is created or in DB-free tests.
export function databaseTraffic() {
  return snapshot();
}

export function monitorPool<T extends Connection>(
  raw: { available: number; connect(): Promise<T>; end(): Promise<void> },
  size: number,
  settings = catalogSettings(),
  now = () => performance.now(),
) {
  const counts = { ...emptyCounters };
  snapshot = () => ({ ...counts, limit: size, inUse: size - raw.available });

  async function connect() {
    const start = now();
    counts.waiting++;
    try {
      const conn = await raw.connect();
      counts.checkouts++;
      return conn;
    } finally {
      counts.waiting--;
      counts.waitSeconds += (now() - start) / 1000;
    }
  }

  function budget(signal?: AbortSignal): CatalogBudget | undefined {
    return settings.enforce
      ? { deadline: now() + settings.deadlineMs, signal }
      : undefined;
  }

  async function checkout(budget: CatalogBudget): Promise<T> {
    // A checkout can be pending before the driver decrements available. This
    // conservative check also bounds outstanding non-cancellable pool waits.
    if (
      raw.available - counts.waiting <= (size > 1 ? 1 : 0) ||
      budget.signal?.aborted
    ) {
      counts.refused++;
      throw new CatalogBusyError();
    }
    const wait = Math.min(settings.checkoutMs, budget.deadline - now());
    if (wait <= 0) {
      counts.checkoutTimeouts++;
      throw new CatalogBusyError();
    }
    const pending = connect();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = Promise.withResolvers<never>();
    const abort = () => stop.reject(new CatalogBusyError());
    try {
      timer = setTimeout(abort, wait);
      budget.signal?.addEventListener("abort", abort, { once: true });
      return await Promise.race([pending, stop.promise]);
    } catch (error) {
      if (error instanceof CatalogBusyError) {
        if (budget.signal?.aborted) counts.refused++;
        else counts.checkoutTimeouts++;
        // deno-postgres 0.17 cannot cancel connect(). Return a late lease once.
        void pending.then((conn) => conn.release(), () => {});
      }
      throw error;
    } finally {
      clearTimeout(timer);
      budget.signal?.removeEventListener("abort", abort);
    }
  }

  // Suggestions retain their existing three-second per-statement limit in
  // observation mode. Enforced reads share one transaction and one deadline,
  // including classification queries that callers may start in parallel.
  async function read<R>(
    budget: CatalogBudget | undefined,
    operation: (reader: CatalogReader) => Promise<R>,
  ): Promise<R> {
    const conn = await (budget ? checkout(budget) : connect());
    let tail: Promise<void> = Promise.resolve();
    let failed = false;
    function remaining() {
      const left = budget ? Math.floor(budget.deadline - now()) : 3000;
      if (budget?.signal?.aborted || left < 1) throw new CatalogBusyError();
      return left;
    }
    const reader: CatalogReader = {
      queryObject<T extends object>(
        sql: string,
        params: unknown[] = [],
        maxMs?: number,
      ) {
        // Serialize each SET LOCAL with its query. No sibling query can reset
        // the budget or run after a failed statement aborts the transaction.
        const task = tail.then(async () => {
          if (failed) throw new CatalogBusyError();
          if (budget) {
            const timeout = Math.min(remaining(), maxMs ?? Infinity);
            if (!Number.isSafeInteger(timeout) || timeout < 1) {
              throw new CatalogBusyError();
            }
            await conn.queryArray("SET LOCAL statement_timeout = " + timeout);
            remaining();
          }
          const result = await conn.queryObject<T>(sql, params);
          normalizePublicationDates(result.rows);
          return result;
        });
        tail = task.then(() => {}, () => {
          failed = true;
        });
        return task;
      },
    };
    try {
      remaining();
      await conn.queryArray("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      if (!budget) {
        await conn.queryArray("SET LOCAL statement_timeout = '3000ms'");
      }
      const result = await operation(reader);
      await tail;
      if (failed) throw new CatalogBusyError();
      remaining();
      await conn.queryArray("COMMIT");
      return result;
    } catch (error) {
      failed = true;
      await tail;
      try {
        await conn.queryArray("ROLLBACK");
      } catch {
        // Disconnect first. The driver's pool reconnects closed clients on checkout.
        await conn.end().catch(() => {});
      }
      if (
        error instanceof CatalogBusyError ||
        (error as { fields?: { code?: string } })?.fields?.code === "57014"
      ) {
        if (budget?.signal?.aborted) counts.refused++;
        else counts.statementTimeouts++;
        throw new CatalogBusyError();
      }
      throw error;
    } finally {
      conn.release();
    }
  }
  return { connect, end: () => raw.end(), read, budget };
}
