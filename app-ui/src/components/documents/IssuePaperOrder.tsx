import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2 } from "lucide-react";
import type { PublicVolumeContents } from "../../../../shared/imports";
import { apiFetch, getErrorMessage } from "../../lib/api/http";
import { Button } from "../ui/button";
import { LoadingRows } from "../ui/skeleton";
import { notifyIssueOutputChanged } from "../../lib/useIssueOutput";

export function IssuePaperOrder({ id, onSaved, onDirtyChange, onBusyChange, refreshKey = 0 }: { id: string; onSaved?: () => void; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void; refreshKey?: number }) {
  const [saved, setSaved] = useState<PublicVolumeContents | null>(null);
  const [papers, setPapers] = useState<PublicVolumeContents["papers"]>([]);
  const [history, setHistory] = useState<PublicVolumeContents["papers"][]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [retry, setRetry] = useState(0);
  const moveButtonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void apiFetch<PublicVolumeContents>(`/api/compiled-documents/${id}/contents`, { signal: controller.signal })
      .then(data => { setSaved(data); setPapers(data.papers); setHistory([]); })
      .catch(e => { if (!controller.signal.aborted) setError(getErrorMessage(e)); });
    return () => controller.abort();
  }, [id, retry, refreshKey]);
  const dirty = !!saved && papers.some((paper, index) => paper.id !== saved.papers[index]?.id);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useLayoutEffect(() => {
    const button = moveButtonRef.current;
    moveButtonRef.current = null;
    if (!button) return;
    const target = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>("button:enabled") : button;
    target?.focus();
  }, [papers]);

  const move = (index: number, direction: -1 | 1, button: HTMLButtonElement) => {
    const nextIndex = index + direction;
    setHistory(previous => [...previous, papers]);
    const next = [...papers];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    moveButtonRef.current = button;
    setPapers(next);
    setNotice("");
    setAnnouncement(`Moved ${next[nextIndex].title} to position ${nextIndex + 1} of ${next.length}.`);
  };
  async function saveOrder() {
    if (!saved) return;
    setBusy(true);
    setError("");
    setAnnouncement("");
    try {
      const updated = await apiFetch<PublicVolumeContents>(`/api/compiled-documents/${id}/contents`, {
        method: "PUT", json: { revision: saved.revision, paperIds: papers.map(paper => paper.id) },
      });
      // Keep the previous saved order recoverable after saving as well.
      setHistory(previous => [...previous, saved.papers]);
      setSaved(updated); setPapers(updated.papers); setNotice("Paper order saved. Undo is available.");
      notifyIssueOutputChanged(Number(id)); onSaved?.();
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  }

  return <section className="peas-preparation-surface peas-issue-order" aria-label="Order papers">
    <header className="peas-issue-order__intro">
      <h3>Order papers</h3>
      <p>Use the arrows to change the reading order. After saving, prepare and review the complete issue again.</p>
    </header>
    {!saved && (error ? <div className="peas-issue-order__load-error">
      <p role="alert">{error}</p>
      <Button variant="outline" onClick={() => setRetry(value => value + 1)}>Retry paper order</Button>
    </div> : <LoadingRows label="Loading paper order…" />)}
    {saved && papers.length === 0 ? <p>No papers are available to reorder.</p> : null}
    {papers.length > 0 ? <>
      <ol className="peas-issue-order-list" role="list">
        {papers.map((paper, index) => <li key={paper.id}>
          <span className="peas-issue-order__position" aria-hidden="true">{index + 1}</span>
          <span className="peas-issue-order__title">{paper.title}</span>
          <div className="peas-issue-order__moves">
            <Button variant="outline" size="icon" title="Move earlier" disabled={busy || index === 0} aria-label={`Move ${paper.title} earlier`} onClick={event => move(index, -1, event.currentTarget)}>
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button variant="outline" size="icon" title="Move later" disabled={busy || index === papers.length - 1} aria-label={`Move ${paper.title} later`} onClick={event => move(index, 1, event.currentTarget)}>
              <ArrowDown aria-hidden="true" />
            </Button>
          </div>
        </li>)}
      </ol>
      <span className="peas-visually-hidden" aria-live="polite">{announcement}</span>
      <footer className="peas-issue-order__footer">
        <div className="peas-issue-order__feedback">
          {error ? <p role="alert">{error}</p> : null}
          <p className="peas-issue-order__status" role="status">
            {!dirty && !busy ? <CheckCircle2 aria-hidden="true" /> : null}
            {busy ? "Saving paper order…" : dirty ? "Unsaved paper order" : notice || "Paper order is saved"}
          </p>
          {dirty && !busy ? <p className="peas-issue-order__hint">Save or discard before leaving the editor.</p> : null}
        </div>
        <div className="peas-issue-order__actions">
          <Button variant="ghost" aria-label="Undo order change" disabled={busy || !history.length} onClick={() => {
            setPapers(history[history.length - 1]); setHistory(previous => previous.slice(0, -1));
            setNotice(""); setAnnouncement("");
          }}>Undo</Button>
          <Button variant="outline" aria-label="Discard order changes" disabled={busy || !dirty} onClick={() => {
            setPapers(saved!.papers); setHistory([]); setError("");
            setNotice("Pending order changes discarded."); setAnnouncement("");
          }}>Discard</Button>
          <Button aria-label="Save paper order" disabled={busy || !dirty} onClick={() => void saveOrder()}>
            {busy ? "Saving…" : "Save paper order"}
          </Button>
        </div>
      </footer>
    </> : null}
  </section>;
}
