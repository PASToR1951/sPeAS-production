import { useEffect, useState } from "react";
import { authorNameKey } from "../../../../shared/authorName";
import type {
  PdfDateOverrideInput,
  PdfEvidence,
  PdfMetadataJob,
  PdfMetadataSuggestions as Suggestions,
  PdfPublicationDate,
} from "../../../../shared/pdfMetadata";
import type { UploadJob } from "../../../../shared/uploadReview";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { apiFetch } from "../../lib/api/http";

type AuthorChoice = { id: string | number; fullName: string };
type ApplyField = "title" | "authors" | "publicationDate" | "override";
const DATE_LABELS = { submission: "Submission", defense: "Defense", approval: "Approval", title_page: "Title page" };
const FIELD_LABELS = { title: "title", authors: "authors", publicationDate: "publication date" };

export function useUploadMetadata(jobId: string | undefined) {
  const [result, setResult] = useState<{ id: string; job: PdfMetadataJob }>();
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const read = async () => {
      const job = await apiFetch<UploadJob>(`/api/content/upload/jobs/${encodeURIComponent(jobId)}`, {
        signal: controller.signal, cache: "no-store",
      }).catch(() => null);
      if (controller.signal.aborted) return;
      const metadata = job?.result?.metadataExtraction;
      if (metadata?.status === "ready" || metadata?.status === "unavailable") {
        setResult({ id: jobId, job: metadata });
      } else if (job && !metadata || Date.now() - started >= 40_000) {
        setResult({ id: jobId, job: { status: "unavailable" } });
      } else {
        timer = setTimeout(() => void read(), 2_000);
      }
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobId]);
  return jobId ? result?.id === jobId ? result.job : { status: "queued" as const } : undefined;
}

function exactAuthorMatches<T extends AuthorChoice>(names: string[], authors: T[]): T[] | undefined {
  const directory = new Map<string, T[]>();
  for (const author of authors) {
    const name = authorNameKey(author.fullName);
    const group = directory.get(name);
    if (group) group.push(author);
    else directory.set(name, [author]);
  }
  const matches = names.map(name => directory.get(authorNameKey(name)));
  if (matches.some(match => match?.length !== 1)) return;
  const resolved = matches.flatMap(match => match ?? []);
  if (new Set(resolved.map(author => String(author.id))).size === names.length) return resolved;
}

export function PdfMetadataSuggestions<T extends AuthorChoice>({
  suggestions, previewUrl, authors, current, onTitle, onAuthors, onDate, onFindAuthor,
}: {
  suggestions: Suggestions;
  previewUrl: string;
  authors: T[];
  current: { title: string; authors: boolean; publicationDate: string };
  onTitle: (value: string) => void;
  onAuthors: (value: T[]) => void;
  onDate: (value: PdfPublicationDate, override?: PdfDateOverrideInput) => void;
  onFindAuthor?: (name: string) => void;
}) {
  const [confirmReplace, setConfirmReplace] = useState<ApplyField>();
  const [nearby, setNearby] = useState<number>();
  const [reason, setReason] = useState("");
  const matches = suggestions.authors ? exactAuthorMatches(suggestions.authors.value, authors) : undefined;
  function apply(field: ApplyField, occupied: boolean, update: () => void) {
    if (occupied && confirmReplace !== field) {
      setConfirmReplace(field);
      return;
    }
    update();
    setConfirmReplace(undefined);
  }
  const evidence = (source: PdfEvidence<unknown>) => (
    <p><a href={`${previewUrl}#page=${source.page}`} target="_blank" rel="noreferrer">PDF page {source.page}</a>
      {" · "}{source.method === "ocr" ? "OCR" : "Embedded text"}{" · "}{source.excerpt}</p>
  );
  const buttonText = (field: ApplyField, normal: string) => confirmReplace === field ? "Confirm replacement" : normal;
  const date = suggestions.publicationDate;
  const override = nearby === undefined ? undefined : suggestions.nearbyDates[nearby];

  return <section className="grid gap-3 break-words" aria-label="PDF metadata suggestions">
    <h3>PDF metadata suggestions</h3>
    {suggestions.title ? <div>
      <strong>Title</strong>
      {evidence(suggestions.title)}
      <Button type="button" variant="outline" disabled={current.title === suggestions.title.value}
        onClick={() => apply("title", !!current.title.trim(), () => onTitle(suggestions.title!.value))}>
        {buttonText("title", "Apply title")}
      </Button>
    </div> : null}
    {suggestions.authors ? <div>
      <strong>Authors in printed order</strong>
      {evidence(suggestions.authors)}
      <ol>{suggestions.authors.value.map((name, index) => <li key={`${index}-${name}`}>
        {name}{onFindAuthor && !matches ? <>{" "}<Button type="button" variant="ghost" onClick={() => onFindAuthor(name)}>Search directory</Button></> : null}
      </li>)}</ol>
      {matches ? <Button type="button" variant="outline"
        onClick={() => apply("authors", current.authors, () => onAuthors(matches))}>
        {buttonText("authors", "Apply matched authors")}
      </Button> : <p>Use the author picker to resolve names without a unique directory match.</p>}
    </div> : null}
    {date ? <div>
      <strong>Publication date</strong>
      {evidence(date)}
      <Button type="button" variant="outline" disabled={current.publicationDate === date.value.value}
        onClick={() => apply("publicationDate", !!current.publicationDate, () => onDate(date.value))}>
        {buttonText("publicationDate", `Apply ${date.value.value}`)}
      </Button>
    </div> : null}
    {!date && !suggestions.conflicts.includes("publicationDate") && suggestions.nearbyDates.length ? <div>
      <strong>Other dates printed in the PDF</strong>
      {suggestions.nearbyDates.map((source, index) => <div key={index}>
        <span>{DATE_LABELS[source.value.label]} date · {source.value.value}</span>
        {evidence(source)}
        <Button type="button" variant="outline" onClick={() => {
          setNearby(index); setReason(""); setConfirmReplace(undefined);
        }}>Use as publication date</Button>
      </div>)}
      {override && nearby !== undefined ? <div>
        <label>Reason for using the {DATE_LABELS[override.value.label].toLowerCase()} date
          <Textarea value={reason} maxLength={1000} onChange={(event) => {
            setReason(event.target.value); setConfirmReplace(undefined);
          }} />
        </label>
        <Button type="button" variant="outline" disabled={!reason.trim()} onClick={() => {
          apply("override", !!current.publicationDate && current.publicationDate !== override.value.value, () => {
            onDate(override.value, {
              sourceSha256: suggestions.sourceSha256, version: suggestions.version,
              nearbyDateIndex: nearby, reason: reason.trim(),
            });
            setNearby(undefined); setReason("");
          });
        }}>{buttonText("override", "Apply date override")}</Button>
      </div> : null}
    </div> : null}
    {confirmReplace ? <p role="status">This will replace the current {confirmReplace === "override" ? "publication date" : FIELD_LABELS[confirmReplace]}.{" "}
      <Button type="button" variant="ghost" onClick={() => setConfirmReplace(undefined)}>Cancel replacement</Button></p> : null}
    {suggestions.conflicts.length ? <p>Conflicting evidence for {suggestions.conflicts.map((field) => FIELD_LABELS[field]).join(", ")}. Check the PDF and enter those fields manually.</p> : null}
    {!suggestions.title && !suggestions.authors && !date && !suggestions.nearbyDates.length && !suggestions.conflicts.length
      ? <p>Enter the metadata from the source PDF.</p> : null}
  </section>;
}
