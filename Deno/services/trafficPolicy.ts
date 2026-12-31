import { readProtectedPolicy } from "./protectedPolicy.ts";

// Concurrent work per process. The attachment scheduler remains independent.
// These are staging starting points. Only enforce after measuring local demand.
export const defaultLimits = {
  health: 8,
  auth: 8,
  write: 8,
  upload: 2,
  export: 2,
  optional: 2,
  search: 4,
  detail: 16,
  page: 32,
  asset: 128,
  inline: 4,
  render: 2,
  media: 12,
  events: 8,
  contact: 4,
  fallback: 12,
};
export type TrafficClass = keyof typeof defaultLimits | "download";
export type Pressure = "normal" | "busy" | "overloaded";
export type TrafficMode = "observe" | "enforce";
export interface Policy {
  limits: typeof defaultLimits;
  inlinePerReader: number;
  override?: {
    state: Exclude<Pressure, "normal">;
    expires: number;
    operator: string;
    reason: string;
  };
  acknowledge?: string;
}

export function trafficMode(
  value = Deno.env.get("PEAS_TRAFFIC_MODE") ?? "observe",
): TrafficMode {
  if (value !== "observe" && value !== "enforce") {
    throw new Error("Invalid PEAS_TRAFFIC_MODE");
  }
  return value;
}

export function enforcedClasses(value = Deno.env.get("PEAS_TRAFFIC_CLASSES")) {
  const known = [...Object.keys(defaultLimits), "download"];
  const selected = value ? value.split(",").map((k) => k.trim()) : known;
  if (selected.some((k) => !known.includes(k))) {
    throw new Error("Invalid PEAS_TRAFFIC_CLASSES");
  }
  return new Set(selected as TrafficClass[]);
}

function record(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (
    !value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  ) throw new Error("Invalid traffic policy fields");
}

function limit(value: unknown): number {
  if (
    typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 ||
    value > 10000
  ) {
    throw new Error("Traffic limit must be an integer in 1..10000");
  }
  return value;
}

export function parsePolicy(raw: string, now = Date.now()): Policy {
  const input: unknown = JSON.parse(raw);
  record(input, ["limits", "inlinePerReader", "override", "acknowledge"]);
  const limits = { ...defaultLimits };
  if (input.limits !== undefined) {
    record(input.limits, Object.keys(defaultLimits));
    for (const [k, v] of Object.entries(input.limits)) {
      limits[k as keyof typeof limits] = limit(v);
    }
  }
  const policy: Policy = {
    limits,
    inlinePerReader: input.inlinePerReader === undefined
      ? 2
      : limit(input.inlinePerReader),
  };
  if (input.acknowledge !== undefined) {
    if (
      typeof input.acknowledge !== "string" ||
      !/^[a-f0-9-]{36}$/.test(input.acknowledge)
    ) {
      throw new Error("Invalid traffic recovery acknowledgement");
    }
    policy.acknowledge = input.acknowledge;
  }
  if (input.override !== undefined) {
    record(input.override, ["state", "operator", "reason", "expiresAt"]);
    const { state, operator, reason, expiresAt } = input.override;
    const expires = typeof expiresAt === "string" && expiresAt.endsWith("Z")
      ? Date.parse(expiresAt)
      : NaN;
    if (
      (state !== "busy" && state !== "overloaded") ||
      typeof operator !== "string" || !operator.trim() ||
      operator.length > 100 ||
      typeof reason !== "string" || !reason.trim() || reason.length > 300 ||
      !Number.isFinite(expires) || expires > now + 3600000
    ) {
      throw new Error(
        "Invalid traffic override (operator, reason and expiry within one hour required)",
      );
    }
    if (expires > now) policy.override = { state, operator, reason, expires };
  }
  return policy;
}

export async function readPolicy(path: string) {
  const { text, modifiedAt } = await readProtectedPolicy(path, 16384);
  const policy = parsePolicy(text);
  if (policy.override && policy.override.expires > modifiedAt + 3600000) {
    throw new Error("Override expiry exceeds the policy file's one-hour limit");
  }
  return policy;
}

// A missed window is different from an idle site. Unknown pressure must never
// count toward recovery. Acknowledgements are bound to a single incident.
export interface WindowSample {
  db: number;
  queue: number;
  p95?: number;
  failureRate?: number;
}

export class PressureController {
  state: Pressure = "normal";
  hold?: string;
  reason = "startup";
  private severe = 0;
  private warning = 0;
  private clear = 0;

  private reset() {
    this.severe = this.warning = this.clear = 0;
  }

  sample(data: WindowSample | null, acknowledgement?: string) {
    if (!data || !Number.isFinite(data.db) || !Number.isFinite(data.queue)) {
      this.reset();
      this.hold ??= crypto.randomUUID();
      this.reason = "stale";
      return;
    }
    if (this.hold && acknowledgement === this.hold) this.hold = undefined;
    const { db, queue, p95 = 0, failureRate = 0 } = data;
    const severe =
      [db >= .95, queue >= .90, p95 > 3, failureRate > .03].filter(Boolean)
        .length >= 2;
    const warning = db >= .8 || queue >= .7 || p95 > 1.5 || failureRate > .01;
    const clear = !this.hold && db < .7 && queue < .5 && p95 < 1 &&
      failureRate < .005;
    this.severe = severe ? this.severe + 1 : 0;
    this.warning = warning ? this.warning + 1 : 0;
    this.clear = clear ? this.clear + 1 : 0;
    const before = this.state;
    if (this.severe >= 2) this.state = "overloaded";
    else if (before === "normal" && this.warning >= 3) this.state = "busy";
    else if (before === "overloaded" && this.clear >= 5) this.state = "busy";
    else if (before === "busy" && this.clear >= 10) this.state = "normal";
    if (before !== this.state) {
      this.reason = severe ? "severe" : warning ? "warning" : "recovery";
      this.reset();
    }
  }

  effective(policy: Policy, now = Date.now()): Pressure {
    const manual = policy.override;
    if (!manual || manual.expires <= now || this.state === "overloaded") {
      return this.state;
    }
    return manual.state;
  }
}

// Keys below are fixed labels. Never put a request path, account, address,
// file name or query into metrics or policy keys.
export function trafficClass(method: string, url: URL): TrafficClass {
  const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";
  const read = method === "GET" || method === "HEAD";
  if (read && ["/health/live", "/health/ready", "/ping"].includes(path)) {
    return "health";
  }
  if (path.startsWith("/api/auth/")) return "auth";
  if (path === "/api/contact-inquiries") return "contact";
  if (
    /^\/api\/(search\/analytics|analytics\/.+|(?:page|author|document)-visits|security\/csp-report)$/
      .test(path)
  ) return "events";
  if (path.endsWith("/export") && path.startsWith("/api/")) return "export";
  if (!read) {
    if (
      method === "POST" && (
        /^\/api\/((content\/)?upload|content\/upload\/jobs\/[^/]+\/retry|admin\/news\/(media\/uploads|assets))$/
          .test(path) ||
        /^\/api\/admin\/import-batches(?:\/[^/]+\/(?:assets|items|revision\/prepare))?$/
          .test(path) ||
        /^\/api\/(compiled-documents|staff\/submissions)\/[^/]+\/complete\/prepare$/
          .test(path)
      )
    ) return "upload";
    // Existing upload parts, cancellation, finalization and staff saves have
    // their own bounded lane. This classification confers no privileges.
    return /^\/api\/(admin|staff|content|documents|compiled-documents|document-edit|document-classifications|user|authors)(\/|$)/
        .test(path)
      ? "write"
      : "fallback";
  }
  if (
    /^\/react-ui\/(chunks|assets)\/[a-z0-9._-]+-[a-z0-9_-]{8,}\.(js|css|woff2?)$/
      .test(path)
  ) return "asset";
  if (
    path === "/" || /^\/(pages\/[^?]+\.html|index\.html|news\.html)$/.test(path)
  ) return "page";
  if (!path.startsWith("/api/")) return "fallback";
  if (path === "/api/search/suggestions" || path.endsWith("/related")) {
    return "optional";
  }
  if (path === "/api/documents" || path === "/api/authors/search") {
    return "search";
  }
  if (/^\/api\/(admin\/)?news\/media\//.test(path)) return "media";
  if (/\/(pages|cover\/image)\/[^/]+$/.test(path)) return "render";
  if (
    /^\/api\/(?:(?:public\/)?(?:compiled-)?documents|admin\/import-batches|staff\/submissions)\/.+\/(?:inline|preview)$/
      .test(path) ||
    /^\/api\/content\/upload\/jobs\/[^/]+\/assets\/[^/]+$/.test(path)
  ) return "inline";
  const disposition = url.searchParams.get("disposition");
  if (
    /^\/api\/documents\/[^/]+\/download$/.test(path) &&
    (disposition === "inline" || url.searchParams.get("inline") === "true")
  ) return "inline";
  if (/^\/api\/papers\/[^/]+\/stream$/.test(path)) {
    return url.searchParams.get("download") === "true" ? "download" : "inline";
  }
  if (/^\/api\/compiled-documents\/[^/]+\/cover$/.test(path)) {
    return disposition === "attachment" ? "download" : "inline";
  }
  if (/^\/api\/compiled-documents\/[^/]+\/foreword$/.test(path)) {
    return disposition === "inline" ? "inline" : "download";
  }
  if (
    /^\/api\/(?:(?:public\/)?documents\/[^/]+|(?:public\/)?compiled-documents\/[^/]+\/(?:complete|compilation|cover|foreword)|admin\/import-batches\/[^/]+\/assets\/[^/]+)\/download$/
      .test(path) ||
    /^\/api\/admin\/import-batches\/[^/]+\/exports\/[^/]+$/.test(path)
  ) return "download";
  return /^\/api\/(?:(?:public|guest)\/)?(?:compiled-)?documents\/[^/]+(?:\/(?:authors|children|contents))?$/
      .test(path)
    ? "detail"
    : "fallback";
}
