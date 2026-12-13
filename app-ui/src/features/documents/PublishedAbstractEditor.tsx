import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { LoadingRows } from "../../components/ui/skeleton";
import { fetchAbstractReviews, revisePublishedAbstract, type AbstractReviewItem } from "../../lib/api/documents";
import { ApiError, getErrorMessage } from "../../lib/api/http";
import type { DocumentRecord } from "../../lib/api/types";
import { AbstractDraftChecks } from "../upload/AbstractDraftChecks";
import { AbstractSourceReview } from "../upload/AbstractSourceReview";

async function loadPublishedReview(id: number) {
  const { items } = await fetchAbstractReviews("document", id);
  const review = items[0];
  if (!review?.publishedEdit) throw new Error("This paper is no longer published.");
  return { ...review, publishedEdit: review.publishedEdit };
}

export function PublishedAbstractEditor({ document, onClose, onSaved, restoreFocus }: {
  document: DocumentRecord;
  onClose: () => void;
  onSaved: () => void;
  restoreFocus: () => void;
}) {
  const [review, setReview] = useState<AbstractReviewItem | null>(null);
  const [latest, setLatest] = useState<AbstractReviewItem | null>(null);
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const [custom, setCustom] = useState(false);
  const [summary, setSummary] = useState("");
  const [editingSummary, setEditingSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void loadPublishedReview(document.id).then((item) => {
      if (!active) return;
      setReview(item);
      setDraft(item.currentAbstract ?? "");
      setCustom(item.publishedEdit.customSummary !== null);
      setSummary(item.publishedEdit.customSummary ?? "");
    }).catch((error) => { if (active) setError(getErrorMessage(error)); });
    return () => { active = false; };
  }, [document.id]);

  const published = review?.publishedEdit;
  const canSave = Boolean(published && draft.trim() && Array.from(draft.trim()).length <= 10000 && reason.trim()
    && (!custom || summary.trim())
    && (draft.trim() !== (review?.currentAbstract ?? "") || (custom ? summary.trim() : null) !== published.customSummary));
  async function save() {
    if (!published || !canSave || busy || latest) return;
    setBusy(true);
    setError("");
    try {
      await revisePublishedAbstract(document.id, {
        abstract: draft,
        reason,
        version: published.version,
        customSummary: custom ? summary : null,
      });
      toast.success("Published abstract and search preview saved.");
      onSaved();
      onClose();
    } catch (error) {
      setError(getErrorMessage(error));
      if (error instanceof ApiError && error.status === 409) {
        try {
          setLatest(await loadPublishedReview(document.id));
        } catch (refreshError) {
          setError(getErrorMessage(refreshError));
        }
      }
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="peas-abstract-review-dialog" onCloseAutoFocus={(event) => {
      event.preventDefault();
      restoreFocus();
    }}>
      <DialogHeader>
        <DialogTitle>Edit abstract</DialogTitle>
        <DialogDescription>{document.title}</DialogDescription>
      </DialogHeader>
      <div className="peas-abstract-review-body">
        {error ? <p role="alert">{error}</p> : null}
        {latest ? <section>
          <h3>Latest published version</h3>
          <p style={{ whiteSpace: "pre-wrap" }}>{latest.currentAbstract}</p>
          {latest.publishedEdit?.customSummary ? <p>Search summary · {latest.publishedEdit.customSummary}</p> : null}
          <Button type="button" variant="outline" onClick={() => {
            setReview(latest);
            if (!editingSummary) {
              setCustom(latest.publishedEdit?.customSummary != null);
              setSummary(latest.publishedEdit?.customSummary ?? "");
            }
            setLatest(null);
            setError("");
          }}>Keep draft and use latest version for comparison</Button>
        </section> : null}
        {review && published ? <div className="peas-abstract-comparison">
          <div>
            <AbstractSourceReview item={review} />
            {!review.originalExtraction && review.candidate ? <details>
              <summary>Stored extraction candidate</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{review.candidate}</p>
            </details> : null}
            <details>
              <summary>Current published abstract</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{review.currentAbstract || published.description || "No abstract available."}</p>
            </details>
            {published.history.length > 0 ? <details>
              <summary>Recent corrections</summary>
              {published.history.map((entry, index) => <details key={index}>
                <summary>{new Date(entry.revisedAt).toLocaleString()} · {entry.reason}</summary>
                <p>Reviewer {entry.reviewerId} · Previous method {entry.previousMethod ?? "Unknown"}</p>
                <p style={{ whiteSpace: "pre-wrap" }}>{entry.previousAbstract || "No previous abstract."}</p>
                <p style={{ whiteSpace: "pre-wrap" }}>{entry.revisedAbstract}</p>
                {entry.previousSummary !== entry.revisedSummary ? <>
                  <p>Previous search summary · {entry.previousSummary || "From approved abstract"}</p>
                  <p>Revised search summary · {entry.revisedSummary || "From approved abstract"}</p>
                </> : null}
              </details>)}
            </details> : null}
          </div>
          <div className="peas-abstract-review-editor">
            <label htmlFor="published-abstract">Revised abstract</label>
            <Textarea id="published-abstract" value={draft} rows={8} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
            <AbstractDraftChecks title={document.title} text={draft} onChange={setDraft} disabled={busy} />
            <label htmlFor="published-abstract-reason">Reason for correction</label>
            <Textarea id="published-abstract-reason" value={reason} rows={2} maxLength={1000} disabled={busy} onChange={(event) => setReason(event.target.value)} />
            <label><input type="checkbox" checked={custom} disabled={busy} onChange={(event) => { setCustom(event.target.checked); setEditingSummary(true); }} /> Use custom search summary</label>
            {custom ? <>
              <label htmlFor="published-search-summary">Custom search summary</label>
              <Textarea id="published-search-summary" value={summary} rows={3} maxLength={10000} disabled={busy} onChange={(event) => { setSummary(event.target.value); setEditingSummary(true); }} />
            </> : null}
            <section>
              <h3>Search preview</h3>
              <p style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" }}>
                {(custom ? summary : draft).trim() || "No excerpt to preview."}
              </p>
            </section>
          </div>
        </div> : !error ? <LoadingRows label="Loading published abstract…" rows={2} /> : null}
      </div>
      <DialogFooter className="peas-abstract-review-footer">
        <div>
          <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
          <Button disabled={!canSave || busy || Boolean(latest)} onClick={() => void save()}>{busy ? "Saving…" : "Save correction"}</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
