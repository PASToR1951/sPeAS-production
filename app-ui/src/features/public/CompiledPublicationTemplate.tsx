import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { CalendarDays, ZoomIn } from "lucide-react";
import { AuthorPreviewLink } from "../../components/public/AuthorPreviewLink";
import { Badge } from "../../components/ui/badge";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog";
import type { LooseRecord } from "../../lib/api/account";
import { formatPublicationDate } from "../../lib/formatters/date";
import type { PublicationDatePrecision } from "../../../../shared/imports";
import { PublicationActions } from "./PublicationActions";
import { CitationAction } from "./CitationAction";
import { citationRecord, printedRangeOf } from "./citation";
import "../../styles/document-preparation.css";

type DisplayAuthorReference = { id?: string; full_name: string };
type ClassificationParameter = "topic" | "keyword";

interface CompiledPublicationTemplateProps {
  id: string;
  record: LooseRecord;
  children: LooseRecord[];
}

/** Shared public collection template. */
export function CompiledPublicationTemplate({ id, record, children }: CompiledPublicationTemplateProps) {
  const title = titleOf(record);
  const classification = classificationOf(record);
  const period = collectionPeriodOf(record);
  const completeIssueAvailable = record.complete_download_available === true;
  const issueUrl = `/api/public/compiled-documents/${encodeURIComponent(id)}`;
  const downloadableCount = children.filter((child) => child.download_available === true).length;
  const downloadAvailable = completeIssueAvailable || downloadableCount > 0;
  const publicationName = publicationNameOf(record);
  const coverSides = record.cover_download_available === true
    ? (["front", "back"] as const).filter((side) => Number(record[`${side}_cover_page`]) > 0)
    : [];
  const [query, setQuery] = useState("");
  const [selectedAnchor, setSelectedAnchor] = useState(() => window.location.hash.slice(1));
  const papers = children.map((child, index) => ({
    child,
    anchorId: `issue-paper-${child.public_id || child.id || child.doc_id || `position-${index + 1}`}`,
  }));
  const filtered = papers.filter(({ child }) => `${titleOf(child)} ${authorReferencesOf(child).map(a => a.full_name).join(" ")}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));

  useEffect(() => {
    // The public record and its paper cards load after the browser resolves the initial URL.
    const anchorId = window.location.hash.slice(1);
    if (anchorId.startsWith("issue-paper-")) document.getElementById(anchorId)?.scrollIntoView();

    const updateSelectedAnchor = () => setSelectedAnchor(window.location.hash.slice(1));
    window.addEventListener("hashchange", updateSelectedAnchor);
    return () => window.removeEventListener("hashchange", updateSelectedAnchor);
  }, [id]);

  return <>
    <header className="peas-document-hero peas-compiled-hero">
      <div className="peas-compiled-hero__details">
        <h1>{title}</h1>
        {period ? <div className="peas-document-hero__meta"><span className="peas-document-hero__date"><CalendarDays aria-hidden="true" /> {period}</span></div> : null}
        <p>{record.issue_number ? `Issue ${record.issue_number} · ` : ""}{record.department ? `${record.department} · ` : ""}{children.length} research {children.length === 1 ? "paper" : "papers"}</p>
        <PublicationActions
          read={completeIssueAvailable ? {
            label: "Read issue",
            href: `${issueUrl}/complete/inline`,
            opensInNewTab: true,
          } : undefined}
          download={downloadAvailable ? {
            label: `Download ${publicationName}`,
            href: `${issueUrl}/${completeIssueAvailable ? "complete" : "compilation"}/download`,
            descriptionId: "compilation-download-details",
          } : undefined}
          citation={<CitationAction record={citationRecord("issue", record, id, [])} />}
        />
        {downloadAvailable ? (
          <p className="peas-compiled-hero__download-details" id="compilation-download-details">
            {completeIssueAvailable
              ? "One PDF with the papers in publication order and any covers and front matter from the published edition."
              : `A ZIP with ${downloadableCount} ${downloadableCount === 1 ? "paper PDF" : "paper PDFs"} in publication order, plus any available cover images and foreword. Extract the ZIP to open the files.`}
          </p>
        ) : <p className="peas-compiled-hero__download-details">A compilation download is currently unavailable.</p>}
        {!completeIssueAvailable && record.foreword_download_available === true
          ? <a className="peas-compiled-hero__foreword" href={`${issueUrl}/foreword/download`}>Download foreword</a>
          : null}
      </div>
      {coverSides.length ? <PublicationCover issueUrl={issueUrl} sides={coverSides} title={title} /> : null}
    </header>
    <section className="peas-document-abstract peas-issue-contents" aria-labelledby="compiled-publication-overview-title">
      <h2 id="compiled-publication-overview-title">Table of contents</h2>
      {children.length ? <ol>
        {papers.map(({ child, anchorId }) => {
          const title = titleOf(child);
          const authors = authorReferencesOf(child).map((author) => author.full_name).join(", ");
          const recordedDate = child.publication_year || child.year || child.publication_date || child.publicationDate;
          const year = String(recordedDate || "").match(/^\d{4}(?=-|$)/)?.[0];
          return <li key={anchorId}>
            <a href={`#${anchorId}`} aria-current={selectedAnchor === anchorId ? "location" : undefined} onClick={(event) => {
              if (!query || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              // Reveal a filtered-out card before the browser follows its fragment link.
              if (!document.getElementById(anchorId)) flushSync(() => setQuery(""));
            }}>{title}</a>
            <div className="peas-issue-contents__metadata">
              <span>{authors || "Unknown author"}</span>
              <span>{year || "Year unavailable"}</span>
            </div>
          </li>;
        })}
      </ol> : <p>No published papers are available in this issue.</p>}
    </section>
    <div className="peas-document-classification">
      <TermSection title="Topics across this collection" values={classification.topics} parameter="topic" />
      <TermSection title="Keywords across this collection" values={classification.keywords} parameter="keyword" />
    </div>
    <div className="peas-document-layout">
      <article>
        <section className="peas-document-collection" aria-labelledby="compiled-publication-contents-title">
          <div className="peas-document-collection-heading">
            <div><h2 id="compiled-publication-contents-title">Papers in this issue</h2><p>Read a paper or download only that paper's PDF. Papers appear in publication order.</p></div>
            <span>{children.length} {children.length === 1 ? "paper" : "papers"}</span>
          </div>
          {children.length > 5 ? <label className="peas-issue-filter">Find a paper by title or author<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label> : null}
          {children.length ? <><p role="status">{query ? `${filtered.length} matching papers` : ""}</p><div className="peas-document-children">{filtered.map(({ child, anchorId }) => <CompiledChildCard key={anchorId} child={child} issue={record} anchorId={anchorId} selected={selectedAnchor === anchorId} />)}</div>{!filtered.length ? <p>No papers match. Try a different title or author.</p> : null}</> : <p>No published papers are available in this issue.</p>}
        </section>
      </article>
    </div>
  </>;
}

function CompiledChildCard({ child, issue, anchorId, selected }: { child: LooseRecord; issue: LooseRecord; anchorId: string; selected: boolean }) {
  const childId = String(child.public_id || child.id || child.doc_id || "");
  const detailsUrl = `/pages/guest-single.html?id=${encodeURIComponent(childId)}`;
  const title = titleOf(child);
  const abstract = abstractOf(child);
  const [expanded, setExpanded] = useState(false);
  const classification = classificationOf(child);
  const authors = authorReferencesOf(child);
  const canExpandAbstract = abstract.length > 260;
  const abstractId = `${anchorId}-abstract`;
  const headingId = `${anchorId}-title`;
  const category = String(child.category || child.document_type || "Research document");
  const downloadAvailable = child.download_available === true;

  return <article className="peas-document-child-card" id={anchorId} aria-labelledby={headingId} tabIndex={-1}>
    <div className="peas-document-child-card__body">
      <div>
        <div className="peas-document-child-card__labels">
          <span className="peas-document-child-card__category">{category}</span>
          {selected ? <Badge className="peas-document-child-card__selection" tone="green">Selected paper</Badge> : null}
        </div>
        <h3 id={headingId}><a href={detailsUrl}>{title}</a></h3>
      </div>
      <dl className="peas-document-child-card__metadata" aria-label={`${title} metadata`}>
        <div><dt>Authors</dt><dd>{authors.length ? <div className="peas-document-child-card__authors" aria-label={`Authors of ${title}`}>{authors.map((author, index) => <AuthorPreviewLink key={String(author.id ?? author.full_name ?? index)} author={author} />)}</div> : "Unknown author"}</dd></div>
        <div><dt>Publication date</dt><dd>{publicationDateOf(child)}</dd></div>
        {child.pages ? <div><dt>PDF pages</dt><dd>{String(child.pages)}</dd></div> : null}
        {printedRangeOf(child) ? <div><dt>Printed pages</dt><dd>{printedRangeOf(child)}</dd></div> : null}
      </dl>
      <div className="peas-document-child-card__abstract">
        <span className="peas-document-child-card__section-label">Abstract</span>
        {abstract ? <p id={abstractId} className={!expanded && canExpandAbstract ? "is-collapsed" : ""}>{abstract}</p> : <p className="is-muted">No abstract is available for this paper.</p>}
        {canExpandAbstract ? <button type="button" aria-controls={abstractId} aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? "Show less" : "Show full abstract"}</button> : null}
      </div>
      <ChildTermGroup label="Topics" values={classification.topics} parameter="topic" />
      <ChildTermGroup label="Keywords" values={classification.keywords} parameter="keyword" />
    </div>
    <div className="peas-document-child-card__actions">
      <PublicationActions
        read={{ label: "Read paper", accessibleLabel: `Read paper titled ${title}`, href: detailsUrl }}
        download={downloadAvailable ? { label: "Download PDF", accessibleLabel: `Download PDF for ${title}`, href: `/api/public/documents/${encodeURIComponent(childId)}/download` } : undefined}
        citation={childId && (child.title || child.document_title) ? (
          <CitationAction record={citationRecord("paper", child, childId, authors.map((author) => author.full_name), issue)} contextualLabel={title} />
        ) : undefined}
      />
      {downloadAvailable ? null : <p>Paper PDF unavailable</p>}
    </div>
  </article>;
}

function ChildTermGroup({ label, values, parameter }: { label: string; values: Array<{ id?: number; name: string }>; parameter: ClassificationParameter }) {
  if (!values.length) return null;
  return <div className="peas-document-child-card__terms"><span>{label}</span><div>{values.map((value) => <a key={`${parameter}-${value.id ?? value.name}`} href={`/pages/searchResultsPage.html?${parameter}=${encodeURIComponent(String(value.id || value.name))}`}>{value.name}</a>)}</div></div>;
}

function TermSection({ title, values, parameter }: { title: string; values: Array<{ id?: number; name: string }>; parameter: ClassificationParameter }) {
  if (!values.length) return null;
  return <section className="peas-document-topics"><h2>{title}</h2><div className="peas-document-tags">{values.map((value) => <a key={`${parameter}-${value.id ?? value.name}`} href={`/pages/searchResultsPage.html?${parameter}=${encodeURIComponent(String(value.id || value.name))}`}>{value.name}</a>)}</div></section>;
}

type CoverSide = "front" | "back";
const coverLabels = { front: "Front cover", back: "Back cover" };

function PublicationCover({ issueUrl, sides, title }: { issueUrl: string; sides: CoverSide[]; title: string }) {
  const [failed, setFailed] = useState<CoverSide[]>([]);
  const preview = sides.find((side) => !failed.includes(side));
  const image = (side: CoverSide) => (
    <img src={`${issueUrl}/cover/image/${side}`} alt={`${coverLabels[side]} of ${title}`}
      onError={() => setFailed((previous) => previous.includes(side) ? previous : [...previous, side])} />
  );

  return <Dialog>
    {preview ? <DialogTrigger asChild>
      <button type="button" className="peas-compiled-cover" aria-label="View cover">
        {image(preview)}
        <span aria-hidden="true"><ZoomIn /></span>
      </button>
    </DialogTrigger> : <p className="peas-compiled-hero__download-details">Cover preview unavailable.</p>}
    <DialogContent className="peas-compiled-cover-dialog" aria-describedby={undefined}>
      <DialogTitle>Publication covers</DialogTitle>
      <div className="peas-compiled-cover-dialog__pages">
        {sides.map((side) => <figure key={side}>
          {failed.includes(side) ? <p>Image unavailable.</p> : image(side)}
          <figcaption>{coverLabels[side]}</figcaption>
        </figure>)}
      </div>
    </DialogContent>
  </Dialog>;
}

function publicationNameOf(record: LooseRecord) {
  switch (String(record.category || record.document_type || "").toUpperCase()) {
    case "CONFLUENCE": return "Confluence";
    case "SYNERGY": return "Synergy";
    case "DISSERTATION": return "Dissertation";
    default: return "compilation";
  }
}
function titleOf(item: LooseRecord) { return String(item.title || item.document_title || `${item.category || "Document"}${item.volume ? ` Volume ${item.volume}` : ""}`); }
function abstractOf(item: LooseRecord) { return String(item.abstract || item.abstract_foreword || item.foreword || item.description || "").trim(); }
function collectionPeriodOf(item: LooseRecord) {
  if (item.start_year || item.end_year) return `${item.start_year || item.end_year}${item.end_year && item.end_year !== item.start_year ? `–${item.end_year}` : ""}`;
  if (item.publication_date || item.year) return String(item.year || new Date(String(item.publication_date)).getFullYear());
  return "";
}
function publicationDateOf(item: LooseRecord) {
  const date = item.publication_date || item.publicationDate;
  if (date) return formatPublicationDate(String(date), item.publication_date_precision as PublicationDatePrecision);
  const year = item.publication_year || item.year;
  if (year) return String(year);
  if (item.start_year || item.end_year) return `${item.start_year || ""}${item.end_year ? `–${item.end_year}` : ""}`;
  return "Unknown date";
}
function authorReferencesOf(item: LooseRecord): DisplayAuthorReference[] {
  const nested = item.authors ?? item.enhancedAuthors ?? item.document_authors;
  if (Array.isArray(nested)) {
    const references = nested.map((author: any) => {
      if (typeof author === "string") return { full_name: author.trim() };
      const id = String(author?.id ?? author?.author_id ?? author?.author?.id ?? "").trim();
      const fullName = String(author?.full_name || author?.name || author?.author_name || author?.author?.full_name || "").trim();
      return fullName ? { ...(id ? { id } : {}), full_name: fullName } : null;
    }).filter((author): author is DisplayAuthorReference => author !== null);
    if (references.length) return references;
  }
  return arrayStrings(item.author_names).map((full_name) => ({ full_name }));
}
function classificationOf(item: LooseRecord) {
  const raw = item.classification && typeof item.classification === "object" ? item.classification as LooseRecord : item;
  return { topics: termRecords(raw.topics), keywords: termRecords(raw.keywords) };
}
function arrayStrings(value: unknown): string[] { return Array.isArray(value) ? value.map((item: any) => typeof item === "string" ? item : String(item.name || item.keyword || item.text || "")).filter(Boolean) : []; }
function termRecords(value: unknown) { return Array.isArray(value) ? value.map((item: any) => typeof item === "string" ? { name: item } : { id: Number(item.id || 0), name: String(item.name || item.term || item.keyword || "") }).filter((item) => item.name) : []; }
