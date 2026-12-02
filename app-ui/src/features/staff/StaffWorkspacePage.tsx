import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, FileText, TriangleAlert } from "lucide-react";
import type { ImportBatch } from "../../../../shared/imports";
import { publicationHold } from "../../../../shared/uploadReview";
import { AdminPageHeader } from "../../components/layout/AdminPageHeader";
import { useAdminIdentity } from "../../components/layout/AdminLayout";
import { SimplePdfReader } from "../../components/documents/SimplePdfReader";
import { PeasEmptyState, PeasErrorState, PeasLoadingState } from "../../components/feedback/PeasStates";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "../../components/ui/alert-dialog";
import { apiFetch, getErrorMessage } from "../../lib/api/http";
import { fetchManagedUsers, type ManagedUser } from "../../lib/api/roles";
import { ImportPreparationWorkspace } from "../upload/ImportPreparationWorkspace";
import "./submission-review.css";

const queuePath = "/api/staff/submissions";

interface QueueEntry {
  id: string;
  mode: string;
  title: string;
  submittedBy: string;
  reviewerName: string | null;
}

interface ReviewSubmission extends ImportBatch {
  authors: { id: string; name: string }[];
  topics: { id: number; name: string }[];
}

export function StaffWorkspacePage() {
  const { role } = useAdminIdentity();

  if (role === "repository_assistant") {
    return <main className="peas-admin-island">
      <AdminPageHeader title="Repository submissions" description="Prepare papers and journal issues, then submit them for review." />
      <ImportPreparationWorkspace initialMode="single" />
    </main>;
  }
  if (role === "news_editor") {
    return <main className="peas-admin-island">
      <AdminPageHeader title="News workspace" description="Write department news drafts and add media for an administrator to publish."
        actions={<a className="peas-ui-button" href="/admin/Components/news.html">Open Department News</a>} />
    </main>;
  }
  return <SubmissionQueue admin={role === "admin"} />;
}

function SubmissionQueue({ admin }: { admin: boolean }) {
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const [reviewers, setReviewers] = useState<ManagedUser[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const queueHeading = useRef<HTMLDivElement>(null);
  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [queue, accounts] = await Promise.all([
        apiFetch<{ submissions: QueueEntry[] }>(queuePath, { cache: "no-store" }),
        admin ? fetchManagedUsers() : Promise.resolve([]),
      ]);
      setEntries(queue.submissions);
      setReviewers(accounts.filter(account => account.role === "manuscript_reviewer" && !account.password_setup_required));
    } catch (error) { setError(getErrorMessage(error)); }
    finally { setLoading(false); }
  }, [admin]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!selected && queueHeading.current) queueHeading.current.focus();
  }, [selected]);
  const close = (result?: string) => {
    setSelected("");
    if (result) setNotice(result);
    void reload();
  };

  return <main className="peas-admin-island peas-submission-review">
    {selected ? <SubmissionDetails key={selected} id={selected} admin={admin} reviewers={reviewers} onClose={close} />
      : <>
        <div ref={queueHeading} tabIndex={-1}>
          <AdminPageHeader title={admin ? "Submission Review" : "Assigned submissions"}
            description={admin ? "Assign reviewers or review and publish pending papers and issues." : "Review the papers and issues assigned to you."} />
        </div>
        {notice ? <p className="peas-submission-review__feedback" role="status">{notice}</p> : null}
        {loading ? <PeasLoadingState />
          : error ? <PeasErrorState title="Unable to load submissions" message={error} onRetry={() => void reload()} />
          : !entries.length ? <PeasEmptyState title="No submissions in your queue" />
          : <section className="peas-role-table-card" aria-label="Research submissions">
            <div className="peas-role-table-wrap"><table className="peas-role-table">
              <thead><tr><th>Submission</th><th>Submitted by</th>{admin ? <th>Reviewer</th> : null}<th>Action</th></tr></thead>
              <tbody>{entries.map(entry => <tr key={entry.id}>
                <td><strong>{entry.title}</strong><small>{entry.mode === "compiled" ? "Journal issue" : "Paper"}</small></td>
                <td>{entry.submittedBy}</td>{admin ? <td>{entry.reviewerName || "Unassigned"}</td> : null}
                <td><Button variant="outline" size="sm" onClick={() => { setNotice(""); setSelected(entry.id); }}>Open submission</Button></td>
              </tr>)}</tbody>
            </table></div>
          </section>}
      </>}
  </main>;
}

type ReviewAction = "assign" | "save" | "prepare" | "confirm" | "publish" | "return";

function SubmissionDetails({ id, admin, reviewers, onClose }: {
  id: string;
  admin: boolean;
  reviewers: ManagedUser[];
  onClose: (message?: string) => void;
}) {
  const path = `${queuePath}/${id}`;
  const [submission, setSubmission] = useState<ReviewSubmission | null>(null);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const [checks, setChecks] = useState<string[]>([]);
  const [reviewerId, setReviewerId] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<ReviewAction | null>(null);
  const [error, setError] = useState("");
  const errorFeedback = useRef<HTMLDivElement>(null);
  const [output, setOutput] = useState<{ fingerprint: string; pages: number } | null>(null);
  const [issueSeen, setIssueSeen] = useState(false);
  const [issueReviewed, setIssueReviewed] = useState(false);
  const [issueError, setIssueError] = useState(false);
  const load = useCallback(async () => {
    const data = await apiFetch<ReviewSubmission>(path, { cache: "no-store" });
    setSubmission(data);
    setReviewerId(data.assignedReviewerId ?? "");
  }, [path]);
  const loadDetails = useCallback(() => {
    setError("");
    void load().catch(error => setError(getErrorMessage(error)));
  }, [load]);
  useEffect(loadDetails, [loadDetails]);
  useEffect(() => {
    if (error) errorFeedback.current?.focus();
  }, [error]);

  const act = async (kind: ReviewAction, action: () => Promise<void>) => {
    setError("");
    setPending(kind);
    try { await action(); }
    catch (error) { setError(getErrorMessage(error)); }
    finally { setPending(null); }
  };

  const busy = pending !== null;
  const papers = (submission?.items ?? []).filter(item => item.state !== "ignored").map(item => {
    const notes = item.metadata.reviewNotes;
    return { item, hold: notes ? publicationHold({ ...notes, layoutReviewed: Boolean(item.review.pdfSha256) }) : null };
  });
  const reviewedCount = papers.filter(({ item }) => checks.includes(item.id)).length;
  const allChecked = papers.length > 0 && reviewedCount === papers.length;
  const committed = papers.length > 0 && papers.every(({ item }) => item.state === "committed");
  const compiled = submission?.mode === "compiled";
  const showPaperTitles = compiled || papers.length > 1;
  const onHold = papers.some(({ hold }) => hold !== null);
  const issueReviewPending = compiled && !issueReviewed;
  const canPublish = allChecked && committed && !onHold && !issueReviewPending;
  const issue = submission?.collection;
  const title = compiled && issue
    ? `${issue.category} · Vol. ${issue.volume}`
    : papers[0]?.item.metadata.title || "Review submission";
  const publishHint = onHold ? "Resolve the publication hold before publishing."
    : !papers.length ? "There are no papers available to review."
    : !allChecked ? "Confirm review of every paper to continue."
    : !committed ? "Save the reviewed papers privately before publishing."
    : issueReviewPending ? "Prepare and review the complete issue PDF before publishing."
    : "Publishing makes this submission visible in the public repository.";

  const openPreview = (trigger: HTMLButtonElement, url: string, label: string) => {
    previewTrigger.current = trigger;
    setPreviewError(false);
    setPreview({ url, label });
  };

  return <>
    <header className="peas-submission-review__header">
      <Button variant="ghost" autoFocus disabled={busy} onClick={() => onClose()}>
        <ArrowLeft aria-hidden="true" /> Back to submissions
      </Button>
      <h1>{title}</h1>
    </header>
    {error ? <div ref={errorFeedback} className="peas-submission-review__feedback" tabIndex={-1}>
      <PeasErrorState title={submission ? "Review action failed" : "Unable to load submission"} message={error}
        onRetry={submission ? undefined : loadDetails} />
    </div> : null}
    {!submission ? error ? null : <PeasLoadingState /> : <div className="peas-submission-review__layout">
      <div className="peas-submission-review__column">
        {admin ? <form className="peas-submission-review__panel peas-submission-review__assignment peas-staff-form" onSubmit={event => {
          event.preventDefault();
          void act("assign", async () => {
            await apiFetch(`${path}/assignment`, { method: "PUT", json: { reviewerId, revision: submission.revision } });
            onClose("Reviewer assigned.");
          });
        }}>
          <label>Manuscript reviewer<select value={reviewerId} onChange={event => setReviewerId(event.currentTarget.value)} disabled={busy}>
            <option value="">Select a reviewer</option>
            {reviewers.map(reviewer => <option key={reviewer.id} value={reviewer.id}>{reviewer.name}</option>)}
          </select></label>
          <Button type="submit" variant="outline" disabled={busy || !reviewerId || reviewerId === submission.assignedReviewerId}>
            {pending === "assign" ? "Assigning…" : "Assign reviewer"}
          </Button>
        </form> : null}
        <section className="peas-submission-review__panel peas-submission-review__papers" aria-labelledby="submission-papers">
          <h2 id="submission-papers">{showPaperTitles ? "Papers to review" : "Paper details"}</h2>
          {papers.map(({ item, hold }, index) => {
            const checked = checks.includes(item.id);
            const content = <div className="peas-submission-paper__body">
              {hold ? <div className="peas-submission-paper__hold">
                <TriangleAlert aria-hidden="true" />
                <div><strong>Publication hold</strong><p>{hold}</p></div>
              </div> : null}
              <dl className="peas-submission-paper__metadata">
                <div>
                  <dt>Publication</dt>
                  <dd>{[item.metadata.documentType, item.metadata.publicationDate].filter(Boolean).join(" · ") || "Unavailable"}</dd>
                </div>
                <div>
                  <dt>Authors</dt>
                  <dd>{item.metadata.authorIds.map(id => submission.authors.find(author => author.id === id)?.name || "Unavailable author").join(", ") || "None listed"}</dd>
                </div>
                <div>
                  <dt>Topics</dt>
                  <dd>{item.metadata.topicIds.map(id => submission.topics.find(topic => topic.id === id)?.name || "Unavailable topic").join(", ") || "None listed"}</dd>
                </div>
                <div className="peas-submission-paper__abstract">
                  <dt>Abstract</dt>
                  <dd>{item.review.abstractText || "Marked unavailable"}</dd>
                </div>
              </dl>
              <div className="peas-submission-paper__files">
                <Button variant="secondary" onClick={event => openPreview(event.currentTarget, `${path}/papers/${item.id}/preview`, item.metadata.title)}>
                  <FileText aria-hidden="true" /> Preview paper PDF
                </Button>
                {item.recipe.parts.filter(part => part.included).map(part => {
                  const label = submission.assets.find(asset => asset.id === part.assetId)?.relativePath || "Source PDF";
                  return <Button key={part.assetId} variant="outline" onClick={event => openPreview(event.currentTarget, `${path}/assets/${part.assetId}/preview`, label)}>
                    Preview {label}
                  </Button>;
                })}
              </div>
              <label className="peas-submission-paper__check">
                <input type="checkbox" checked={checked} disabled={busy} onChange={event => {
                  const next = event.currentTarget.checked;
                  setChecks(current => next ? [...current, item.id] : current.filter(value => value !== item.id));
                }} />
                <span>I reviewed this paper’s PDF, metadata, and abstract.</span>
              </label>
            </div>;

            return showPaperTitles ? <details key={item.id} className="peas-submission-paper" open={index === 0}>
              <summary>
                <span>{item.metadata.title}</span>
                {hold ? <Badge tone="gold">On hold</Badge> : null}
                {checked ? <Badge tone="green">Reviewed</Badge> : null}
                <ChevronDown aria-hidden="true" />
              </summary>
              {content}
            </details> : <div key={item.id}>{content}</div>;
          })}
          {!papers.length ? <p>No papers are available in this submission.</p> : null}
        </section>
        {compiled && committed ? <section className="peas-submission-review__panel" aria-labelledby="submission-issue">
          <h2 id="submission-issue">Complete issue PDF</h2>
          {!output ? <>
            <p>Assemble the saved papers and issue materials into a single PDF for review.</p>
            <Button disabled={busy || !allChecked} onClick={() => void act("prepare", async () => {
              setOutput(await apiFetch(`${path}/complete/prepare`, { method: "POST", json: {} }));
            })}>{pending === "prepare" ? "Preparing…" : "Prepare complete issue"}</Button>
          </> : <>
            <p>{output.pages} {output.pages === 1 ? "page" : "pages"}. Check covers, front matter, paper order, and page boundaries.</p>
            {issueError ? <PeasErrorState title="Unable to open the complete issue" message="Try opening the PDF again."
              onRetry={() => setIssueError(false)} /> : <div className="peas-submission-review__issue-reader">
              <SimplePdfReader url={`${path}/complete/inline`} title="Complete issue output" onLoaded={() => setIssueSeen(true)}
                onError={() => { setIssueSeen(false); setIssueError(true); }} />
            </div>}
            <Button disabled={busy || !issueSeen || issueReviewed} onClick={() => void act("confirm", async () => {
              await apiFetch(`${path}/complete/review`, { method: "PUT", json: { confirm: true, fingerprint: output.fingerprint } });
              setIssueReviewed(true);
            })}>{issueReviewed ? "Complete issue reviewed" : pending === "confirm" ? "Confirming…" : "Confirm complete issue review"}</Button>
          </>}
        </section> : null}
      </div>

      <div className="peas-submission-review__column">
        <section className="peas-submission-review__panel peas-submission-review__decision" aria-labelledby="submission-decision">
          <h2 id="submission-decision">Review decision</h2>
          <p className="peas-submission-review__progress" role="status">
            <span><strong>{reviewedCount} of {papers.length}</strong> {papers.length === 1 ? "paper" : "papers"} reviewed</span>
            {committed ? <Badge tone="green">Saved privately</Badge> : null}
          </p>
          {!committed ? <Button disabled={!allChecked || busy} onClick={() => void act("save", async () => {
            await apiFetch(`${path}/commit`, { method: "POST", json: { confirm: true, revision: submission.revision } });
            await load();
          })}>{pending === "save" ? "Saving privately…" : "Save reviewed papers privately"}</Button> : null}
          <div className="peas-submission-review__publish">
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant={committed ? "default" : "outline"} aria-describedby="submission-publish-hint"
                  disabled={busy || !canPublish}>
                  {pending === "publish" ? "Publishing…" : "Publish submission"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Publish submission?</AlertDialogTitle>
                  <AlertDialogDescription>“{title}” will be visible in the public repository.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void act("publish", async () => {
                    await apiFetch(`${path}/publish`, { method: "POST", json: { revision: submission.revision, confirm: true, reviewedPaperIds: checks } });
                    onClose("Submission published.");
                  })}>Publish submission</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <p id="submission-publish-hint">{publishHint}</p>
          </div>
        </section>
        <form className="peas-submission-review__panel peas-staff-form" aria-labelledby="submission-corrections" onSubmit={event => {
          event.preventDefault();
          void act("return", async () => {
            await apiFetch(`${path}/return`, { method: "POST", json: { revision: submission.revision, note } });
            onClose("Submission returned for corrections.");
          });
        }}>
          <h2 id="submission-corrections">Request corrections</h2>
          <label>Corrections to make<textarea value={note} required maxLength={4000} disabled={busy} rows={3}
            placeholder="Describe what the submitter needs to update." onChange={event => setNote(event.currentTarget.value)} /></label>
          <Button variant="outline" type="submit" disabled={busy || !note.trim()}>
            {pending === "return" ? "Returning…" : "Return for corrections"}
          </Button>
        </form>
      </div>
    </div>}
    <Dialog open={preview !== null} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className="peas-submission-review__preview" aria-describedby={undefined} onCloseAutoFocus={event => {
        event.preventDefault();
        previewTrigger.current?.focus();
      }}>
        <DialogHeader><DialogTitle>{preview?.label}</DialogTitle></DialogHeader>
        {preview ? previewError ? <PeasErrorState title="Unable to open the PDF" message="Try opening the preview again."
          onRetry={() => setPreviewError(false)} /> : <SimplePdfReader key={preview.url} url={preview.url} title={preview.label}
          onLoaded={() => undefined} onError={() => setPreviewError(true)} /> : null}
      </DialogContent>
    </Dialog>
  </>;
}
