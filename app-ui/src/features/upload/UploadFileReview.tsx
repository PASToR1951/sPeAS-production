import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FileText, FolderOpen } from "lucide-react";
import { ApiError, apiFetch, getErrorMessage } from "../../lib/api/http";
import {
  type UploadedFileResult,
  PendingUploadError,
  waitForUploadJob,
  uploadFile,
  type UploadTransferProgress,
  GUIDED_PDF_WORKAROUND,
} from "../../lib/api/upload";
import { useRetryBlocked } from "../../lib/useRetryBlocked";
import { documentExtension } from "../../../../shared/documentFormats";
import {
  emptyUploadReview,
  type UploadJob,
  type UploadReviewNotes,
} from "../../../../shared/uploadReview";
import { SimplePdfReader } from "../../components/documents/SimplePdfReader";
import { PdfReviewThumbnails } from "./PdfReviewThumbnails";
import { Button, buttonVariants } from "../../components/ui/button";
import { LoadingRows } from "../../components/ui/skeleton";
import { Textarea } from "../../components/ui/textarea";

const base = "/api/content/upload/jobs";
export function UploadFileReview({
  files,
  category,
  role = "document",
  jobId,
  onPrepared,
  onPreparing,
  disabled,
  compact,
  label = "Prepare PDF",
  nonPdfConversion = true,
}: {
  files: File[];
  category: string;
  role?: "document" | "cover" | "foreword";
  jobId?: string;
  onPrepared: (result: UploadedFileResult) => void;
  onPreparing: (busy: boolean) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
  nonPdfConversion?: boolean | null;
}) {
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState<{ message: string; files: File[]; category: string; pendingId?: string; retryAt?: number } | null>(null),
    [progress, setProgress] = useState<UploadTransferProgress | null>(null);
  const latest = useRef({ files, category, onPrepared });
  const preparedHere = useRef<string | undefined>(undefined);
  const previewRef = useRef<HTMLElement>(null);
  // A cover or foreword can legitimately be reused in another publication.
  const assetReviewContext = useRef(crypto.randomUUID());
  latest.current = { files, category, onPrepared };
  const blockedFile = nonPdfConversion !== true && files.find((file) => documentExtension(file.name) !== "pdf");
  const failedSelection = failure?.category === category && failure.files.length === files.length && failure.files.every((file, index) => file === files[index]) ? failure : null;
  const retryBlocked = useRetryBlocked(failedSelection?.retryAt);

  useEffect(() => {
    if (jobId && jobId === preparedHere.current) previewRef.current?.focus();
  }, [jobId]);

  async function prepare() {
    if (busy || disabled || retryBlocked || blockedFile || !files.length) return;
    setBusy(true);
    onPreparing(true);
    setFailure(null);
    setProgress(null);
    try {
      const result = failedSelection?.pendingId
        ? await waitForUploadJob(failedSelection.pendingId, setProgress)
        : await uploadFile(files, {
        storagePath: `storage/${category.toLowerCase()}${
          role === "document" ? "" : `/${role}s`
        }`,
        documentType: category,
        category,
        isForeword: role === "foreword",
        isCover: role === "cover",
        reviewContext: role === "document"
          ? undefined
          : assetReviewContext.current,
      }, setProgress);
      if (
        latest.current.category === category &&
        latest.current.files.length === files.length && files.every((file, i) =>
          latest.current.files[i] === file
        )
      ) {
        preparedHere.current = result.uploadJobId;
        latest.current.onPrepared(result);
      } else {
        setFailure({ message: "The selection changed during preparation. The earlier files are saved in the upload queue.", files: latest.current.files, category: latest.current.category });
      }
    } catch (e) {
      setFailure({
        message: getErrorMessage(e), files, category,
        pendingId: e instanceof PendingUploadError ? e.jobId : undefined,
        retryAt: e instanceof PendingUploadError || e instanceof ApiError ? e.retryAt : undefined,
      });
    } finally {
      setBusy(false);
      onPreparing(false);
    }
  }

  if (!files.length && !jobId) return null;

  return (
    <section className="peas-file-review">
      {!jobId
        ? (
          <>
            {!busy ? <Button type="button" disabled={disabled || retryBlocked || Boolean(blockedFile)} onClick={() => void prepare()}>
              {failedSelection?.pendingId ? "Check upload status" : failedSelection ? "Retry PDF preparation" : label}
            </Button> : null}
            {blockedFile && nonPdfConversion === false ? <p role="alert">{blockedFile.name}. {GUIDED_PDF_WORKAROUND}</p> : null}
          </>
        )
        : null}
      {busy
        ? (
          <div className="peas-file-preparation-status">
            <p role="status">{!progress ? "Starting PDF preparation…" : progress.job || progress.percent === 100 ? "Preparing PDF…" : "Uploading source files…"}</p>
            {progress && !progress.job && progress.percent < 100 ? <progress aria-label="Source file transfer" max={100} value={progress.percent} /> : null}
            {progress?.job ? <ConversionProgress job={progress.job} /> : null}
          </div>
        )
        : null}
      {failedSelection ? <p role="alert">{failedSelection.message}{retryBlocked ? " Please wait a moment." : ""}</p> : null}
      {jobId && compact ? (
        <details className="peas-upload-pdf-disclosure" open={preparedHere.current === jobId || undefined}>
          <summary ref={previewRef}>Preview prepared PDF</summary>
          <SavedUploadReview key={jobId} jobId={jobId} linkToSavedReview />
        </details>
      ) : jobId ? (
        <div ref={(element) => { previewRef.current = element; }} tabIndex={-1} role="group" aria-label="Prepared PDF">
          <SavedUploadReview key={jobId} jobId={jobId} linkToSavedReview />
        </div>
      ) : null}
    </section>
  );
}
export function ConversionProgress({ job }: { job: UploadJob }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (job.state === "ready" || job.state === "failed") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [job.state]);
  return (
    <>
      <ul>
        {job.components.map((c, i) => (
          <li key={i}>
            {i + 1}. {c.name} · {c.state}
            {c.pages
              ? ` · ${c.pages} pages · assembled ${c.firstPage}–${c.lastPage}`
              : ""}
            {c.startedAt
              ? ` · ${
                Math.max(
                  0,
                  Math.round(
                    ((c.finishedAt ? new Date(c.finishedAt).getTime() : now) -
                      new Date(c.startedAt).getTime()) / 1000,
                  ),
                )
              }s`
              : ""}
            {c.warnings?.length
              ? <ul>{c.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              : null}
          </li>
        ))}
      </ul>
      <a href={`?upload_review=${job.id}`}>Resume this conversion review</a>
    </>
  );
}
export function SavedUploadReview({ jobId, linkToSavedReview = false }: { jobId: string; linkToSavedReview?: boolean }) {
  const [job, setJob] = useState<UploadJob | null>(null),
    [notes, setNotes] = useState<UploadReviewNotes>(emptyUploadReview),
    [error, setError] = useState(""),
    [saveError, setSaveError] = useState(""),
    [message, setMessage] = useState(""),
    [preview, setPreview] = useState("final"),
    [seen, setSeen] = useState(false),
    [saving, setSaving] = useState(false);
  const load = async () => {
    const data = await apiFetch<UploadJob>(`${base}/${jobId}`);
    setJob(data);
    setNotes(data.review);
  };
  const selectedSource = preview === "final" ? undefined : job?.components[Number.parseInt(preview, 10)];
  useEffect(() => {
    void load().catch((e) => setError(getErrorMessage(e)));
  }, [jobId]);
  useEffect(() => {
    if (!job || job.state === "ready" || job.state === "failed") return;
    const timer = setInterval(
      () => void load().catch((e) => setError(getErrorMessage(e))),
      2000,
    );
    return () => clearInterval(timer);
  }, [job?.state, jobId]);
  async function save() {
    setSaving(true);
    setSaveError("");
    setMessage("");
    try {
      const updatedJob = await apiFetch<UploadJob>(`${base}/${jobId}/review`, {
        method: "PUT",
        json: notes,
      });
      setJob(updatedJob);
      setNotes(updatedJob.review);
      setMessage("Internal review saved.");
    } catch (e) {
      setSaveError(getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      className="peas-saved-upload-review"
      aria-label="Converted PDF review"
    >
      <h3>Converted PDF and source review</h3>
      {error ? <p role="alert">{error}</p> : null}
      {job
        ? (
          <>
            {job.state !== "ready" ? <ConversionProgress job={job} /> : null}
            {job.state === "failed" ||
                ["processing", "staging"].includes(job.state) &&
                  Date.now() - new Date(job.updatedAt).getTime() > 300000
              ? (
                <>
                  <p role="alert">
                    {job.error || "This conversion was interrupted."}
                  </p>
                  <Button
                    type="button"
                    onClick={() =>
                      void apiFetch(`${base}/${jobId}/retry`, {
                        method: "POST",
                      }).then(load).catch((e) => setError(getErrorMessage(e)))}
                  >
                    Retry retained sources
                  </Button>
                </>
              )
              : null}
            {job.state === "ready"
              ? (
                <>
                  <p>Compare the prepared PDF with the originals. Check the title and approval pages, scans, images, and printed page numbers.</p>
                  {job.components.some((component) => component.warnings?.length) ? (
                    <details open>
                      <summary>Conversion warnings</summary>
                      <ul>{job.components.flatMap((component) => component.warnings?.map((warning, index) => <li key={`${component.name}-${index}`}>{component.name} · {warning}</li>) ?? [])}</ul>
                    </details>
                  ) : null}
                  <label>
                    PDF preview{" "}
                    <select
                      value={preview}
                      onChange={(e) => {
                        setPreview(e.target.value);
                        setSeen(false);
                      }}
                    >
                      <option value="final">Assembled manuscript</option>
                      {job.components.map((c, i) => (
                        <option key={i} value={`${i}.pdf`}>
                          {c.name} ({c.pages} {c.pages === 1 ? "page" : "pages"})
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="peas-upload-inline-hint">
                    The preview counts physical PDF pages. Printed page numbers may differ.
                    {selectedSource?.firstPage && selectedSource.lastPage ? (
                      selectedSource.firstPage === selectedSource.lastPage
                        ? ` This file occupies page ${selectedSource.firstPage} in the assembled PDF.`
                        : ` This file occupies pages ${selectedSource.firstPage}–${selectedSource.lastPage} in the assembled PDF.`
                    ) : ""}
                  </p>
                  <div className="peas-review-pdf">
                    <PdfReviewThumbnails
                      key={preview}
                      url={`${base}/${jobId}/assets/${preview}`}
                      onSelectPage={(page) => {
                        document.getElementById(`review-page-${jobId}`)
                          ?.dispatchEvent(
                            new CustomEvent("review-page", { detail: page }),
                          );
                      }}
                    />
                    <ReviewReader
                      id={`review-page-${jobId}`}
                      url={`${base}/${jobId}/assets/${preview}`}
                      onLoaded={() => setSeen(true)}
                      onError={() =>
                        setError(
                          "Preview could not be read. Retry or replace the source before confirming layout.",
                        )}
                    />
                  </div>
                  <details className="peas-upload-review-section">
                    <summary>
                      <span>Originals and conversion details</span>
                      <span className="peas-upload-review-section__meta">{job.components.length} {job.components.length === 1 ? "file" : "files"}</span>
                      <ChevronDown aria-hidden="true" />
                    </summary>
                    <div className="peas-upload-review-section__body">
                      <ol className="peas-upload-originals" aria-label="Original files in assembly order" role="list">
                        {job.components.map((component, index) => (
                          <li key={index}>
                            <FileText aria-hidden="true" />
                            <div className="peas-upload-originals__file">
                              <strong>{component.name}</strong>
                              {component.firstPage && component.lastPage ? (
                                <small>{component.firstPage === component.lastPage
                                  ? `Assembled page ${component.firstPage}`
                                  : `Assembled pages ${component.firstPage}–${component.lastPage}`}</small>
                              ) : null}
                            </div>
                            <a
                              href={`${base}/${jobId}/assets/${index}.source`}
                              className={buttonVariants({ variant: "outline", size: "sm" })}
                              aria-label={`Download ${component.name}`}
                            >
                              <Download aria-hidden="true" />
                              Download
                            </a>
                          </li>
                        ))}
                      </ol>
                      <div className="peas-upload-review-section__links">
                        <a href={`${base}/${jobId}/assets/manifest`}>Download conversion manifest</a>
                        {linkToSavedReview ? <a href={`?upload_review=${job.id}`}>Open saved review</a> : null}
                      </div>
                    </div>
                  </details>
                  <details className="peas-upload-review-section peas-upload-review-notes">
                    <summary>
                      <span>Internal review and publication holds</span>
                      {job.review.holdReason.trim() ? <span className="peas-upload-review-section__meta">On hold</span> : null}
                      <ChevronDown aria-hidden="true" />
                    </summary>
                    <div className="peas-upload-review-section__body">
                      <details className="peas-upload-review-note-help">
                        <summary>How to record a page-number issue</summary>
                        <p>Note the filename, PDF page, and printed number. Choose <strong>Original source error</strong> if the issue appears in the original. Enter a hold reason if it must be fixed before publication.</p>
                      </details>
                      <ReviewNoteFields
                        notes={notes}
                        disabled={saving}
                        layoutEnabled={seen || notes.layoutReviewed}
                        onChange={(updatedNotes) => {
                          setNotes(updatedNotes);
                          setMessage("");
                          setSaveError("");
                        }}
                      />
                      <div className="peas-upload-review-section__actions">
                        <Button type="button" disabled={saving} onClick={() => void save()}>
                          {saving ? "Saving review…" : "Save internal review"}
                        </Button>
                        <p role="status">{message}</p>
                        {saveError ? <p role="alert">{saveError}</p> : null}
                      </div>
                    </div>
                  </details>
                </>
              )
              : null}
          </>
        )
        : !error ? <LoadingRows label="Loading saved conversion…" rows={2} /> : null}
    </section>
  );
}
function ReviewReader(
  { id, url, onLoaded, onError }: {
    id: string;
    url: string;
    onLoaded: () => void;
    onError: () => void;
  },
) {
  const [page, setPage] = useState(1);
  useEffect(() => {
    const el = document.getElementById(id),
      listener = (e: Event) => setPage((e as CustomEvent<number>).detail);
    el?.addEventListener("review-page", listener);
    return () => el?.removeEventListener("review-page", listener);
  }, [id]);
  useEffect(() => setPage(1), [url]);
  return (
    <div id={id}>
      <SimplePdfReader
        url={url}
        title="Converted manuscript"
        page={page}
        onPageChange={setPage}
        onLoaded={onLoaded}
        onError={onError}
      />
    </div>
  );
}
export function ReviewNoteFields(
  { notes, onChange, disabled = false, layoutEnabled = true }: {
    notes: UploadReviewNotes;
    onChange: (n: UploadReviewNotes) => void;
    disabled?: boolean;
    layoutEnabled?: boolean;
  },
) {
  return (
    <fieldset disabled={disabled} className="peas-review-notes">
      <legend>Internal manuscript review</legend>
      <label>
        Completeness
        <span className="peas-review-notes__select">
          <select
            value={notes.completeness}
            onChange={(e) =>
              onChange({
                ...notes,
                completeness: e.target.value as UploadReviewNotes["completeness"],
              })}
          >
            <option value="unchecked">Not checked</option>
            <option value="complete">Complete source set</option>
            <option value="missing_sections">
              Missing sections — private review only
            </option>
          </select>
          <ChevronDown aria-hidden="true" />
        </span>
      </label>
      <label>
        Observation label
        <span className="peas-review-notes__select">
          <select
            value={notes.issueKind}
            onChange={(e) =>
              onChange({
                ...notes,
                issueKind: e.target.value as UploadReviewNotes["issueKind"],
              })}
          >
            <option value="none">No issue recorded</option>
            <option value="source_error">Original source error</option>
            <option value="incomplete_sources">Incomplete source set</option>
            <option value="browser_interruption">Browser interruption</option>
            <option value="suspected_conversion">
              Suspected conversion issue
            </option>
            <option value="confirmed_defect">Confirmed PeAS defect</option>
          </select>
          <ChevronDown aria-hidden="true" />
        </span>
      </label>
      <label>
        Internal remarks<Textarea
          value={notes.remarks}
          maxLength={10000}
          onChange={(e) => onChange({ ...notes, remarks: e.target.value })}
        />
      </label>
      <label>
        Publication hold reason<Textarea
          value={notes.holdReason}
          maxLength={2000}
          onChange={(e) => onChange({ ...notes, holdReason: e.target.value })}
        />
      </label>
      <label className="peas-review-notes__confirmation">
        <input
          type="checkbox"
          disabled={!layoutEnabled}
          checked={notes.layoutReviewed}
          onChange={(e) =>
            onChange({ ...notes, layoutReviewed: e.target.checked })}
        />{" "}
        I checked the converted pages against the originals.
      </label>
    </fieldset>
  );
}
const draftStatus: Record<UploadJob["state"], string> = {
  staging: "Receiving files",
  processing: "Preparing PDF",
  ready: "Ready for document details",
  failed: "PDF preparation needs attention",
};

function attachedToRecord(job: UploadJob) {
  return Boolean(job.documentId || job.compiledDocumentId);
}

export function UploadReviewQueue({
  onResume, onBrowseWorkspaces, reviewId, disabled,
}: {
  onResume: (job: UploadJob) => string | undefined;
  onBrowseWorkspaces?: () => void;
  reviewId: string | null;
  disabled: boolean;
}) {
  const [jobs, setJobs] = useState<UploadJob[] | null>(null);
  const [selected, setSelected] = useState<string | null>(reviewId);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [resumeError, setResumeError] = useState<string>();
  const [open, setOpen] = useState(Boolean(reviewId));
  const preview = useRef<HTMLDivElement>(null);

  async function load() {
    if (loading) return;
    setLoading(true);
    setLoadError("");
    try {
      setJobs(await apiFetch<UploadJob[]>(base));
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) void load();
  }, [open]);

  useEffect(() => {
    if (selected) preview.current?.focus();
  }, [selected]);

  function resume(job: UploadJob) {
    const error = onResume(job);
    setResumeError(error);
    if (error) return;
    setOpen(false);
    setSelected(null);
  }

  function renderJob(job: UploadJob) {
    const filename = job.components[0]?.name || "Untitled upload";
    const attached = attachedToRecord(job);
    const status = attached
      ? job.documentId ? "Attached to a document" : "Attached to a publication"
      : draftStatus[job.state];
    const reviewAction = job.state === "ready" ? "Review PDF" : job.state === "failed" ? "View problem" : "Check progress";

    return (
      <li className="peas-upload-drafts__row" key={job.id}>
        <div className="peas-upload-drafts__copy">
          <strong>{filename}</strong>
          <small>{status}</small>
        </div>
        <div className="peas-upload-drafts__actions">
          <Button type="button" variant="ghost" size="sm" aria-label={`${reviewAction} for ${filename}`} onClick={() => {
            if (selected === job.id) preview.current?.focus();
            else setSelected(job.id);
          }}>
            {reviewAction}
          </Button>
          {!attached && job.state === "ready" ? (
            <Button type="button" size="sm" disabled={disabled} aria-label={`Continue draft for ${filename}`} onClick={() => resume(job)}>
              Continue draft
            </Button>
          ) : null}
        </div>
      </li>
    );
  }

  const drafts = jobs?.filter((job) => !attachedToRecord(job));
  const pastReviews = jobs?.filter(attachedToRecord) ?? [];

  return (
    <details className="peas-upload-drafts" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <FolderOpen className="peas-upload-drafts__icon" aria-hidden="true" />
        <span className="peas-upload-drafts__copy">
          <strong>Resume an upload</strong>
        </span>
        <ChevronDown className="peas-upload-drafts__chevron" aria-hidden="true" />
      </summary>
      <div className="peas-upload-drafts__content">
        {resumeError ? <p role="alert">{resumeError}</p> : null}
        {selected ? (
          <div ref={preview} tabIndex={-1} role="group" aria-label="Saved PDF review">
            <SavedUploadReview key={selected} jobId={selected} />
          </div>
        ) : null}
        <section aria-label="Prepared PDF drafts">
          <div className="peas-upload-drafts__toolbar">
            <h2>Prepared PDFs</h2>
            <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
              {loading ? "Refreshing…" : "Refresh drafts"}
            </Button>
          </div>
          {loadError ? <p role="alert">Couldn’t load the saved PDFs. {loadError}</p> : null}
          {!jobs && !loadError ? <LoadingRows label="Loading saved PDFs…" rows={2} /> : null}
          {drafts?.length ? <ul role="list">{drafts.map(renderJob)}</ul> : null}
          {drafts?.length === 0 ? <p>No prepared PDF drafts waiting to be continued.</p> : null}
        </section>
        {onBrowseWorkspaces ? (
          <div className="peas-upload-drafts__row">
            <div className="peas-upload-drafts__copy">
              <h2>Saved workspaces</h2>
              <small>Reopen a paper, journal issue, or batch with files already staged.</small>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onBrowseWorkspaces}>Browse workspaces</Button>
          </div>
        ) : null}
        {pastReviews.length ? (
          <details className="peas-upload-drafts__history">
            <summary>
              Past PDF reviews
              <ChevronDown className="peas-upload-drafts__chevron" aria-hidden="true" />
            </summary>
            <ul role="list">{pastReviews.map(renderJob)}</ul>
          </details>
        ) : null}
      </div>
    </details>
  );
}
export function RecordUploadReviewLink({ documentId }: { documentId: number }) {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    void apiFetch<{ id: string } | null>(`${base}/for-document/${documentId}`)
      .then((j) => setId(j?.id || null)).catch(() => undefined);
  }, [documentId]);
  return id
    ? (
      <a href={`/admin/Components/upload_document.html?upload_review=${id}`}>
        Review converted pages, completeness and publication hold
      </a>
    )
    : null;
}
