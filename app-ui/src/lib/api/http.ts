export const DEFAULT_BUSY_DELAY_MS = 5_000;

// Retry-After is either whole seconds or an HTTP date. Never truncate a long
// pause into an early retry, even when it exceeds the browser's timer limit.
export function retryAt(header: string | null, now = Date.now()) {
  const value = header?.trim() ?? "";
  if (/^\d+$/u.test(value)) return Math.min(Number.MAX_SAFE_INTEGER, now + Number(value) * 1000);
  if (/^[A-Za-z]{3,9},? .+\d{2}:\d{2}:\d{2}(?: GMT| \d{4})$/u.test(value)) {
    const date = Date.parse(value.endsWith(" GMT") ? value : value + " GMT");
    if (Number.isFinite(date)) return Math.max(now, date);
  }
  return now + DEFAULT_BUSY_DELAY_MS;
}

export class ApiError extends Error {
  status: number;
  payload: unknown;

  readonly retryAt?: number;

  constructor(message: string, status: number, payload: unknown, retryAfter: string | null = null) {
    const busy = status === 429 || status === 503;
    const detail = busy && (!payload || typeof payload === "string" || message === "Service Unavailable" || message === "Too Many Requests")
      ? "PeAS is temporarily busy. Please try again shortly."
      : message;
    super(detail);
    if (busy) this.retryAt = retryAt(retryAfter);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

type ApiFetchOptions = RequestInit & {
  json?: unknown;
};

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  let body = options.body;

  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }

  const response = await fetch(path, {
    ...options,
    body,
    headers,
    credentials: "include",
  });

  const text = await response.text();
  const payload = text ? safeJsonParse(text) : null;

  if (!response.ok) {
    throw new ApiError(resolveErrorMessage(payload, response.statusText), response.status, payload, response.headers.get("Retry-After"));
  }

  return payload as T;
}

export function getErrorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

function safeJsonParse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function resolveErrorMessage(payload: unknown, fallback: string) {
  if (payload && typeof payload === "object") {
    const maybePayload = payload as Record<string, unknown>;
    const message = maybePayload.message ?? maybePayload.error ?? maybePayload.details;
    if (typeof message === "string" && message.trim()) return message;
  }

  if (typeof payload === "string" && payload.trim()) return payload;
  return fallback || "Request failed.";
}
