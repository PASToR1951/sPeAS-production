import { formatPublicationDate } from "../../lib/formatters/date";
import type { PublicationDatePrecision } from "../../../../shared/imports";
import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, LibraryBig } from "lucide-react";
import { AuthorPreviewLink } from "../../components/public/AuthorPreviewLink";
import { PublicErrorPage, PublicPageShell } from "../../components/public/PublicPageShell";
import { LoadingRows, Skeleton } from "../../components/ui/skeleton";
import { PeasToaster } from "../../components/ui/toast";
import type { LooseRecord } from "../../lib/api/account";
import { keywordSearchUrl } from "../../lib/api/public";
import { fetchPublicDocumentDetail, fetchRelatedResearch, getPublicDocumentErrorStatus, type RelatedResearchItem } from "../../lib/api/publicDocument";
import type { DocumentRecord, PublicAuthorReference } from "../../lib/api/types";
import { CompiledPublicationTemplate } from "./CompiledPublicationTemplate";
import { PublicationActions } from "./PublicationActions";
import { CitationAction } from "./CitationAction";
import { citationRecord, printedRangeOf } from "./citation";

type DisplayAuthorReference = { id?: string; full_name: string };

export function PublicDocumentDetailPage() {
  const [id] = useState(() => new URLSearchParams(window.location.search).get("id") ?? new URLSearchParams(window.location.hash.replace(/^#/, "")).get("id") ?? "");
  const routeCompiled = window.location.pathname.includes("compiled");
  const [detail, setDetail] = useState<{ record: LooseRecord; children: LooseRecord[]; authors: PublicAuthorReference[]; compiled: boolean } | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  useEffect(() => {
    setErrorStatus(null);
    if (!id) { setErrorStatus(400); return; }
    let cancelled = false;
    fetchPublicDocumentDetail(id, routeCompiled)
      .then((loaded) => {
        if (cancelled) return;
        if (loaded.record.public_id) {
          const canonical = new URL(window.location.href);
          canonical.searchParams.set("id", String(loaded.record.public_id));
          const fragment = new URLSearchParams(canonical.hash.slice(1));
          if (fragment.has("id")) {
            fragment.delete("id");
            canonical.hash = fragment.toString();
          }
          window.history.replaceState(window.history.state, "", canonical);
        }
        setDetail(loaded);
      })
      .catch((caught) => { if (!cancelled) setErrorStatus(getPublicDocumentErrorStatus(caught)); });
    return () => { cancelled = true; };
  }, [id, routeCompiled]);

  if (errorStatus) return <PublicErrorPage status={errorStatus} />;

  return (
    <>
      <PublicPageShell mainClassName="peas-document-detail-page">
        {detail ? <DocumentContent id={String(detail.record.public_id || id)} detail={detail} /> : <DocumentLoading />}
      </PublicPageShell>
      <PeasToaster />
    </>
  );
}

function DocumentLoading() {
  return (
    <div className="peas-document-loading">
      <div className="peas-document-hero">
        <div className="sr-only" role="status">Loading document details…</div>
        <div className="peas-document-loading__identity" aria-hidden="true">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      </div>
      <div className="peas-document-abstract peas-document-loading__summary" aria-hidden="true">
        <Skeleton />
        <Skeleton />
        <Skeleton />
        <Skeleton />
      </div>
    </div>
  );
}

function DocumentContent({ id, detail }: { id: string; detail: { record: LooseRecord; children: LooseRecord[]; authors: PublicAuthorReference[]; compiled: boolean } }) {
  const item = detail.record;
  const title = titleOf(item);
  const authorReferences: DisplayAuthorReference[] = detail.authors.length ? detail.authors : authorNames(item).map((name) => ({ full_name: name }));
  const byline = authorReferences.map((author) => author.full_name.trim()).filter(Boolean).join(", ");
  useEffect(() => {
    document.title = byline ? `${title} | ${byline}` : title;
  }, [title, byline]);

  if (detail.compiled) return <CompiledPublicationTemplate id={id} record={detail.record} children={detail.children} />;

  const classification = classificationOf(item);
  const parentIssue = item.parent_issue as (NonNullable<DocumentRecord["parentIssue"]> & LooseRecord) | null | undefined;
  const printedRange = printedRangeOf(item);
  const pdfUrl = item.download_available === true ? `/api/public/documents/${encodeURIComponent(id)}` : undefined;
  const citation = citationRecord(parentIssue ? "paper" : "standalone", item, id, authorReferences.map((author) => author.full_name), parentIssue ?? undefined);
  return (
    <>
      {parentIssue?.id && parentIssue.label ? (
        <div className="peas-paper-issue">
          <LibraryBig aria-hidden="true" />
          <span className="peas-paper-issue__publication">
            <small>Published in</small>
            <strong>{parentIssue.label}</strong>
          </span>
          <a
            className="peas-paper-issue__action"
            href={`/pages/guest-compiled.html?id=${encodeURIComponent(parentIssue.id)}`}
            aria-label={`Browse issue: ${parentIssue.label}`}
          >
            Browse issue <ArrowRight aria-hidden="true" />
          </a>
        </div>
      ) : null}
      <header className="peas-document-hero peas-document-hero--paper">
        <div className="peas-document-hero__identity">
          <h1>{title}</h1>
          <div className="peas-document-hero__meta">
            <div className="peas-document-authors" aria-label="Authors">
              {authorReferences.map((author, index) => <AuthorPreviewLink key={String(author.id ?? author.full_name ?? index)} author={author} />)}
            </div>
            {item.publication_date || item.year || item.start_year ? (
              <span className="peas-document-hero__date">
                <CalendarDays aria-hidden="true" />
                {item.publication_date ? formatPublicationDate(String(item.publication_date), item.publication_date_precision as PublicationDatePrecision) : String(item.year || item.start_year)}
              </span>
            ) : null}
          </div>
          {printedRange ? <p>Printed pages {printedRange}</p> : null}
        </div>
        <section className="peas-document-hero__paper-actions" aria-label="Paper actions">
          {pdfUrl ? null : <p className="peas-document-hero__pdf-status">PDF unavailable for this record.</p>}
          <PublicationActions
            read={pdfUrl ? { label: "Read paper", href: `${pdfUrl}/inline`, opensInNewTab: true } : undefined}
            download={pdfUrl ? { label: "Download PDF", href: `${pdfUrl}/download` } : undefined}
            citation={<CitationAction record={citation} />}
          />
        </section>
      </header>
      <section className="peas-document-abstract">
        <h2>Abstract</h2>
        <p>{abstractOf(item) || "No abstract or overview is available for this record."}</p>
      </section>
      <div className="peas-document-classification">
        <TermSection title="Topics" values={classification.topics} parameter="topic" />
        <TermSection title="Keywords" values={classification.keywords} parameter="keyword" />
      </div>
      <RelatedResearch key={id} id={id} />
    </>
  );
}

function RelatedResearch({ id }: { id: string }) {
  const [items, setItems] = useState<RelatedResearchItem[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchRelatedResearch(id, controller.signal)
      .then((results) => { if (!controller.signal.aborted) setItems(results); })
      .catch(() => { if (!controller.signal.aborted) setItems([]); });
    return () => controller.abort();
  }, [id]);

  if (!items) return <div className="peas-related-research"><LoadingRows label="Loading related research…" rows={2} /></div>;
  if (!items.length) return null;

  return (
    <aside className="peas-related-research" aria-labelledby="related-research-title">
      <h2 id="related-research-title">Related research</h2>
      <ul role="list">
        {items.map((item) => (
          <li key={item.publicId}>
            <a
              className="peas-related-research__paper"
              href={`/pages/guest-single.html?id=${encodeURIComponent(item.publicId)}`}
            >
              <span className="peas-related-research__title">{item.title}</span>
              <ArrowRight className="peas-related-research__arrow" aria-hidden="true" />
            </a>
            {item.authors.length || item.year ? (
              <div className="peas-related-research__meta">
                {[item.authors.join(", "), item.year].filter(Boolean).join(" · ")}
              </div>
            ) : null}
            {item.sharedKeyword ? (
              <div className="peas-related-research__match">
                Shared keyword: <a href={keywordSearchUrl(item.sharedKeyword)}>{item.sharedKeyword}</a>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </aside>
  );
}

function TermSection({ title, values, parameter }: { title: string; values: Array<{ id?: number; name: string }>; parameter: "topic" | "keyword" }) {
  if (!values.length) return null;
  return <section className="peas-document-topics"><h2>{title}</h2><div className="peas-document-tags">{values.map((value) => <a key={`${parameter}-${value.id ?? value.name}`} href={`/pages/searchResultsPage.html?${parameter}=${encodeURIComponent(String(value.id || value.name))}`}>{value.name}</a>)}</div></section>;
}

function titleOf(item: LooseRecord) { return String(item.title || item.document_title || `${item.category || "Document"}${item.volume ? ` Volume ${item.volume}` : ""}`); }
function abstractOf(item: LooseRecord) { return String(item.abstract || item.abstract_foreword || item.foreword || item.description || "").trim(); }
function authorNames(item: LooseRecord) { const direct = arrayStrings(item.author_names); if (direct.length) return direct; const nested = item.authors ?? item.enhancedAuthors ?? item.document_authors; return Array.isArray(nested) ? nested.map((author: any) => String(author.full_name || author.name || author.author_name || author.author?.full_name || "")).filter(Boolean) : []; }
function arrayStrings(value: unknown): string[] { return Array.isArray(value) ? value.map((item: any) => typeof item === "string" ? item : String(item.name || item.keyword || item.text || "")).filter(Boolean) : []; }
function classificationOf(item: LooseRecord) {
  const raw = item.classification && typeof item.classification === "object" ? item.classification as LooseRecord : item;
  return {
    topics: termRecords(raw.topics),
    keywords: termRecords(raw.keywords),
  };
}
function termRecords(value: unknown) { return Array.isArray(value) ? value.map((item: any) => typeof item === "string" ? { name: item } : { id: Number(item.id || 0), name: String(item.name || item.term || item.keyword || "") }).filter((item) => item.name) : []; }
