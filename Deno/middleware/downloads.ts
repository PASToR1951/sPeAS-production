import { Buffer } from "node:buffer";
import type { Context } from "../deps.ts";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { clientIpFromContext } from "../utils/clientIp.ts";
import {
  type DownloadManager,
  downloads,
} from "../services/downloadManager.ts";

// Independent of analytics consent, login and authorization. No persistent
// guest registry. A process restart also expires all outstanding queue IDs.
const secret = randomBytes(32);
const sign = (value: string) =>
  createHmac("sha256", secret).update(value).digest("hex");
const cookieName = "peas_delivery";
function guest(ctx: Context) {
  const value = ctx.request.headers.get("cookie")?.split(";")
    .map((item) => item.trim()).find((item) =>
      item.startsWith(cookieName + "=")
    )
    ?.slice(cookieName.length + 1);
  const match = value && /^(\d{13}\.[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(value);
  if (
    match && Number(match[1].split(".")[0]) > Date.now() &&
    timingSafeEqual(
      Buffer.from(sign(match[1]), "hex"),
      Buffer.from(match[2], "hex"),
    )
  ) {
    return match[1];
  }
  const token = (Date.now() + 1800000) + "." + randomBytes(16).toString("hex");
  const secure = Deno.env.get("DENO_ENV")?.toLowerCase() === "production" ||
      ctx.request.url.protocol === "https:"
    ? "; Secure"
    : "";
  ctx.response.headers.append(
    "Set-Cookie",
    cookieName + "=" + token + "." + sign(token) +
      "; Path=/api/; Max-Age=1800; HttpOnly; SameSite=Lax" + secure,
  );
  ctx.response.headers.set("Cache-Control", "private, no-store");
  return null;
}

export function readerKey(ctx: Context) {
  const account = ctx.state.user?.id;
  if (account) return "account:" + account;
  const id = guest(ctx);
  return id ? "guest:" + id : "ip:" + clientIpFromContext(ctx);
}

export function requestSignal(ctx: Context) {
  // Oak 12 exposes the native Request only on Deno adapters.
  const native = ctx.request.originalRequest;
  return native && "request" in native && native.request instanceof Request
    ? native.request.signal
    : undefined;
}

export async function admitInline(ctx: Context, next: () => Promise<unknown>) {
  if (ctx.state.admitInline?.() !== false) await next();
}

export async function manageDownload(
  ctx: Context,
  next: () => Promise<unknown>,
  manager: DownloadManager = downloads,
) {
  const signal = requestSignal(ctx);
  const permit = await manager.acquire(readerKey(ctx), signal);
  if (permit === "aborted") return;
  if (typeof permit === "number") {
    ctx.response.status = permit;
    ctx.response.headers.set("Cache-Control", "no-store");
    ctx.response.headers.set("Retry-After", "5");
    ctx.response.body = {
      error: permit === 429
        ? "Too many downloads for this reader. Retry in 5 seconds."
        : "Downloads are busy. Retry in 5 seconds.",
    };
    return;
  }
  try {
    if (signal?.aborted) return permit("cancelled");
    await next();
    const body = ctx.response.body;
    if (ctx.request.method === "HEAD") {
      if (body instanceof ReadableStream) await body.cancel();
      ctx.response.body = null;
      return permit("head");
    }
    if (!(body instanceof ReadableStream)) {
      return permit(
        ctx.response.status >= 400 && ctx.response.status < 500
          ? "denied"
          : "failed",
      );
    }
    ctx.response.headers.set("X-Accel-Buffering", "no");
    ctx.response.body = manager.track(
      body,
      permit,
      signal,
      () => manager.recordIdle(),
    );
  } catch (error) {
    permit("failed");
    throw error;
  }
}

// Route middleware runs after the existing authentication/capability checks.
// Resolve UUIDs and check current publication access only after admission.
export function deliveryPolicy(path: string) {
  if (/^\/api\/(guest|public)\/(compiled-)?documents\/:id$/.test(path)) {
    return async (ctx: Context, next: () => Promise<unknown>) => {
      await next();
      if (ctx.response.status === 200) guest(ctx);
    };
  }
  if (/\/(inline|preview)$/.test(path)) return admitInline;
  if (
    path.endsWith("/download") || path.endsWith("/exports/:exportId") ||
    path === "/api/compiled-documents/:id/cover" ||
    path === "/api/compiled-documents/:id/foreword" ||
    path === "/api/papers/:id/stream"
  ) {
    return async (ctx: Context, next: () => Promise<unknown>) => {
      const query = ctx.request.url.searchParams;
      const inline = path.endsWith("/cover")
        ? query.get("disposition") !== "attachment"
        : path.endsWith("/stream")
        ? query.get("download") !== "true"
        : path === "/api/documents/:id/download"
        ? query.get("disposition") === "inline" ||
          query.get("inline") === "true"
        : path.endsWith("/foreword") && query.get("disposition") === "inline";
      if (inline) await admitInline(ctx, next);
      else await manageDownload(ctx, next);
    };
  }
}
