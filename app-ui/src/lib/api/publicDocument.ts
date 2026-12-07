import type { LooseRecord } from "./account";
import type { PublicAuthorReference } from "./types";

const PUBLIC_DOCUMENT_ERROR_STATUSES = [400, 401, 403, 404, 408, 429, 500, 503] as const;

export class PublicDocumentLoadError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "PublicDocumentLoadError";
  }
}

export function getPublicDocumentErrorStatus(error: unknown) {
  return error instanceof PublicDocumentLoadError ? error.status : 500;
}

export async function fetchPublicDocumentDetail(id: string, compiled: boolean) {
  const reference = encodeURIComponent(id);
  const path = compiled
    ? `/api/guest/compiled-documents/${reference}`
    : `/api/guest/documents/${reference}`;
  // React detail pages use exactly one canonical metadata endpoint. Compatibility
  // aliases remain server-side only, so a failed request cannot trigger a second
  // request that might record a duplicate readership event.
  const payload = await fetchCanonical(path);
  const record = payload?.document ?? payload?.compiled_document ?? payload;
  const actualCompiled = compiled || record.is_compiled === true || String(record.document_type ?? "").toLowerCase() === "compiled" || Number(record.child_count ?? 0) > 0;
  const children = actualCompiled ? await fetchChildren(id, record) : [];
  const authors = !actualCompiled ? await fetchAuthors(id) : [];
  return { record, children, authors, compiled: actualCompiled };
}

export interface RelatedResearchItem {
  publicId: string;
  title: string;
  authors: string[];
  year: number | null;
  sharedKeyword: string | null;
}

export async function fetchRelatedResearch(id: string, signal: AbortSignal): Promise<RelatedResearchItem[]> {
  const response = await fetch(`/api/guest/documents/${encodeURIComponent(id)}/related`, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return [];
  const { items } = await response.json();
  return Array.isArray(items) ? items : [];
}

async function fetchChildren(id: string, record: LooseRecord): Promise<LooseRecord[]> {
  const embedded = record.children ?? record.child_documents ?? record.contained_documents;
  if (Array.isArray(embedded)) return embedded as LooseRecord[];
  const path = `/api/guest/compiled-documents/${encodeURIComponent(id)}/children`;
  try {
    const payload = await fetchCanonical(path);
    if (Array.isArray(payload)) return payload;
    const nested = payload.documents ?? payload.children;
    return Array.isArray(nested) ? nested as LooseRecord[] : [];
  } catch { return []; }
}

async function fetchAuthors(id: string): Promise<PublicAuthorReference[]> {
  const path = `/api/guest/documents/${encodeURIComponent(id)}/authors`;
  try {
    const payload = await fetchCanonical(path);
    if (!Array.isArray(payload.authors)) return [];
    return payload.authors
      .map((author: unknown) => toPublicAuthorReference(author))
      .filter((author: PublicAuthorReference | null): author is PublicAuthorReference => author !== null);
  } catch {
    return [];
  }
}

function toPublicAuthorReference(value: unknown): PublicAuthorReference | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = String(row.id ?? "").trim();
  const fullName = String(row.full_name ?? "").trim();
  return id && fullName ? { id, full_name: fullName } : null;
}

async function fetchCanonical(path: string): Promise<any> {
  const response = await fetch(path, { credentials: "include", headers: { Accept: "application/json" } });
  const lastStatus = response.status;
  if (response.ok) return await response.json();
  const status = PUBLIC_DOCUMENT_ERROR_STATUSES.includes(lastStatus as typeof PUBLIC_DOCUMENT_ERROR_STATUSES[number])
    ? lastStatus
    : lastStatus >= 500 ? 500 : 400;
  const message = status === 404
    ? "Document not found or no longer available."
    : status === 401
      ? "Sign in to view this document."
      : status === 403
        ? "This document is not available with your current access."
        : "Unable to load this document.";
  throw new PublicDocumentLoadError(status, message);
}
