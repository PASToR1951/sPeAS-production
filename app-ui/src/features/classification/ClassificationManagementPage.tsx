import { useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { PeasPagination } from "../../components/data-display/PeasPagination";
import { AdminPageHeader } from "../../components/layout/AdminPageHeader";
import { PeasToaster, toast } from "../../components/ui/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { LoadingRows } from "../../components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { fetchAdminTopics, fetchAdminKeywords, createAdminTopic, reviewAdminTopic, updateAdminKeyword, fetchClassificationMigrationReview, resolveClassificationMigrationReview, type AdminKeyword, type ClassificationMigrationReview } from "../../lib/api/upload";
import { apiFetch, getErrorMessage } from "../../lib/api/http";

type Topic = { id: number; name: string; status?: string };

const topicFilters = { all: "All", approved: "Active", retired: "Retired" } as const;
type TopicFilter = keyof typeof topicFilters;

function classificationViewFromHash() {
  const fragment = window.location.hash.slice(1);
  return fragment === "keywords" || fragment === "migration-review" ? fragment : "topics";
}

function useClassificationPagination<T>(items: T[], pageSize = 8) {
  const [requestedPage, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * pageSize;
  const rows = items.slice(start, start + pageSize);
  const pagination = { page, totalPages, totalCount: items.length, visibleCount: rows.length, onPageChange: setPage };
  return { rows, pagination, setPage };
}

export function ClassificationManagementPage() {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [keywords, setKeywords] = useState<AdminKeyword[]>([]);
  const [view, setView] = useState<string>(classificationViewFromHash);
  const [status, setStatus] = useState<TopicFilter>(() => {
    const requested = new URLSearchParams(window.location.search).get("topicStatus");
    return requested === "approved" || requested === "retired" ? requested : "all";
  });
  const [summary, setSummary] = useState({ missingDocuments: 0, pendingMigration: 0 });
  const [reviews, setReviews] = useState<ClassificationMigrationReview[]>([]);
  const [reviewTargets, setReviewTargets] = useState<Record<string, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [topicDraft, setTopicDraft] = useState("");
  const [keywordSearch, setKeywordSearch] = useState("");
  const [keywordEdit, setKeywordEdit] = useState<AdminKeyword | null>(null);
  const [keywordEditTerm, setKeywordEditTerm] = useState("");
  const [busy, setBusy] = useState(true);

  const activeTopics = topics.filter((topic) => topic.status === "approved");
  const visibleTopics = status === "all" ? topics : topics.filter((topic) => topic.status === status);
  const keywordQuery = keywordSearch.trim().toLocaleLowerCase();
  const visibleKeywords = keywords.filter((keyword) => keyword.term.toLocaleLowerCase().includes(keywordQuery));
  const topicPage = useClassificationPagination(visibleTopics);
  const keywordPage = useClassificationPagination(visibleKeywords);
  const reviewPage = useClassificationPagination(reviews, 4);

  async function load() {
    setBusy(true);
    try {
      const [nextTopics, nextKeywords, nextSummary, nextReviews] = await Promise.all([
        fetchAdminTopics(),
        fetchAdminKeywords(),
        apiFetch<typeof summary>("/api/admin/classification/summary"),
        fetchClassificationMigrationReview(),
      ]);
      setTopics(nextTopics);
      setKeywords(nextKeywords);
      setSummary(nextSummary);
      setReviews(nextReviews);
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    const onHashChange = () => setView(classificationViewFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  function changeView(nextView: string) {
    window.history.pushState(null, "", `#${nextView}`);
    setView(nextView);
  }

  async function addTopic() {
    if (!topicDraft.trim()) return;
    try {
      await createAdminTopic(topicDraft);
      setTopicDraft("");
      toast.success("Topic added.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  }

  async function reviewTopic(id: number, decision: "approve" | "reject") {
    try {
      await reviewAdminTopic(id, decision);
      toast.success(decision === "approve" ? "Topic reactivated." : "Topic retired.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  }

  function openKeywordEdit(keyword: AdminKeyword) {
    setKeywordEdit(keyword);
    setKeywordEditTerm(keyword.term);
  }

  async function saveKeywordEdit(event: FormEvent) {
    event.preventDefault();
    if (!keywordEdit || !keywordEditTerm.trim()) return;
    try {
      setBusy(true);
      await updateAdminKeyword(keywordEdit.id, keywordEditTerm);
      setKeywordEdit(null);
      toast.success("Keyword updated across all linked documents.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function resolveReview(review: ClassificationMigrationReview, selectedDecision: "topic" | "keyword" | "discard") {
    const key = `${review.document_id}-${review.legacy_research_agenda_id}`;
    const selectedTarget = Number(reviewTargets[key] ?? review.target_id ?? 0);
    try {
      await resolveClassificationMigrationReview(review.document_id, review.legacy_research_agenda_id, { decision: selectedDecision, targetId: selectedTarget || undefined, notes: reviewNotes[key] });
      toast.success("Migration item resolved.");
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  }

  return <main className="peas-admin-island peas-classification-management">
    <PeasToaster />
    <AdminPageHeader title="Classification Management" actions={<Button variant="outline" onClick={() => void load()} disabled={busy}><RefreshCw aria-hidden="true" /> Refresh</Button>} />
    {summary.missingDocuments > 0 ? (
      <p className="peas-classification-notice">
        <strong>{summary.missingDocuments}</strong>{" "}
        {summary.missingDocuments === 1 ? "public document missing required classification" : "public documents missing required classification"}
      </p>
    ) : null}
    <Tabs value={view} onValueChange={changeView} activationMode="manual">
      <TabsList className="peas-classification-view-tabs" aria-label="Classification views">
        <TabsTrigger value="topics">Topics</TabsTrigger>
        <TabsTrigger value="keywords">Keywords</TabsTrigger>
        <TabsTrigger value="migration-review">
          Migration review
          {summary.pendingMigration > 0 ? (
            <Badge tone="gold" aria-label={`${summary.pendingMigration} pending`}>{summary.pendingMigration}</Badge>
          ) : null}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="topics">
        <section className="peas-classification-management__section">
          <header><h2>Topics</h2></header>
          <form className="peas-classification-create-row" onSubmit={(event) => { event.preventDefault(); if (!busy) void addTopic(); }}>
            <Input aria-label="New topic" placeholder="Enter a topic name" value={topicDraft} onChange={(event) => setTopicDraft(event.currentTarget.value)} />
            <Button type="submit" disabled={busy || !topicDraft.trim()}><Plus aria-hidden="true" /> Add topic</Button>
          </form>
          <div className="peas-classification-tabs" role="group" aria-label="Topic status filter">
            {Object.entries(topicFilters).map(([value, label]) => (
              <Button key={value} size="sm" variant={status === value ? "default" : "outline"} aria-pressed={status === value} onClick={() => { setStatus(value as TopicFilter); topicPage.setPage(1); }}>{label}</Button>
            ))}
          </div>
          <div className="peas-classification-list">
            {topicPage.rows.length ? topicPage.rows.map((topic) => (
              <article className="peas-topic-row" key={topic.id}>
                <strong>{topic.name}</strong>
                <Badge tone={topic.status === "approved" ? "green" : "slate"}>
                  {topic.status === "approved" ? "Active" : topic.status === "retired" ? "Retired" : "Pending"}
                </Badge>
                <Button size="sm" variant="outline" onClick={() => void reviewTopic(topic.id, topic.status === "retired" ? "approve" : "reject")}>
                  {topic.status === "retired" ? "Reactivate" : "Retire"}
                </Button>
              </article>
            )) : busy ? <LoadingRows label="Loading topics…" /> : <p className="peas-classification-empty">{`No ${status === "all" ? "" : `${topicFilters[status].toLowerCase()} `}topics.`}</p>}
          </div>
          {visibleTopics.length > 0 ? <PeasPagination label="Topic pages" {...topicPage.pagination} /> : null}
        </section>
      </TabsContent>

      <TabsContent value="keywords">
        <section className="peas-classification-management__section">
          <header><div><h2>Keywords</h2><p>Renaming a keyword updates every document that uses it.</p></div></header>
          <div className="peas-classification-keyword-search">
            <Input type="search" aria-label="Search keywords" placeholder="Search keywords" value={keywordSearch} onChange={(event) => { setKeywordSearch(event.currentTarget.value); keywordPage.setPage(1); }} />
          </div>
          <div className="peas-classification-list">
            {keywordPage.rows.length ? keywordPage.rows.map((keyword) => (
              <div className="peas-classification-keyword-row" key={keyword.id}>
                <strong>{keyword.term}</strong>
                <span>{keyword.documentCount} linked {keyword.documentCount === 1 ? "document" : "documents"}</span>
                <Button size="sm" variant="outline" aria-label={`Edit ${keyword.term}`} onClick={() => openKeywordEdit(keyword)}>
                  <Pencil aria-hidden="true" /> Edit
                </Button>
              </div>
            )) : busy ? <LoadingRows label="Loading keywords…" /> : <p className="peas-classification-empty">{keywordQuery ? "No keywords match this search." : "No keywords have been added to documents yet."}</p>}
          </div>
          {visibleKeywords.length > 0 ? <PeasPagination label="Keyword pages" {...keywordPage.pagination} /> : null}
        </section>
      </TabsContent>

      <TabsContent value="migration-review">
        <section className="peas-classification-management__section" id="migration-review">
          <header><div><h2>Legacy migration review</h2><p>Choose how to classify each legacy value. Decisions are kept in the review history.</p></div></header>
          <div className="peas-classification-list">
            {reviewPage.rows.length ? reviewPage.rows.map((review) => {
              const key = `${review.document_id}-${review.legacy_research_agenda_id}`;
              return (
                <article className="peas-classification-review" key={key}>
                  <div>
                    <strong>{review.legacy_value}</strong>
                    <p>{review.document_title ?? "Document"} · suggested {review.suggested_type === "agenda" ? "legacy value" : review.suggested_type ?? "review"}</p>
                  </div>
                  <div className="peas-classification-review__actions">
                    {review.suggested_type === "topic" ? (
                      <div>
                        <select className="peas-ui-input" aria-label={`Migration target for ${review.legacy_value}`} value={reviewTargets[key] ?? ""} onChange={(event) => setReviewTargets({ ...reviewTargets, [key]: event.currentTarget.value })}>
                          <option value="">Choose topic</option>
                          {activeTopics.map((topic) => <option value={topic.id} key={topic.id}>{topic.name}</option>)}
                        </select>
                        <Button size="sm" disabled={!reviewTargets[key]} onClick={() => void resolveReview(review, "topic")}>Map topic</Button>
                      </div>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => void resolveReview(review, "keyword")}>Map keyword</Button>
                    <div>
                      <Input aria-label={`Discard reason for ${review.legacy_value}`} placeholder="Discard reason" value={reviewNotes[key] ?? ""} onChange={(event) => setReviewNotes({ ...reviewNotes, [key]: event.currentTarget.value })} />
                      <Button size="sm" variant="outline" disabled={!reviewNotes[key]?.trim()} onClick={() => void resolveReview(review, "discard")}>Discard</Button>
                    </div>
                  </div>
                </article>
              );
            }) : busy ? <LoadingRows label="Loading migration items…" /> : <p className="peas-classification-empty">No unresolved migration associations.</p>}
          </div>
          {reviews.length > 0 ? <PeasPagination label="Migration review pages" {...reviewPage.pagination} /> : null}
        </section>
      </TabsContent>
    </Tabs>
    <Dialog open={Boolean(keywordEdit)} onOpenChange={(open) => { if (!open) setKeywordEdit(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit keyword everywhere</DialogTitle><DialogDescription>This keyword is linked to {keywordEdit?.documentCount ?? 0} {keywordEdit?.documentCount === 1 ? "document" : "documents"}. Saving will update the displayed keyword on every linked document.</DialogDescription></DialogHeader>
        <form className="peas-edit-form" onSubmit={(event) => void saveKeywordEdit(event)}>
          <label className="peas-field"><span>Keyword</span><Input value={keywordEditTerm} minLength={2} maxLength={80} required onChange={(event) => setKeywordEditTerm(event.currentTarget.value)} /></label>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setKeywordEdit(null)}>Cancel</Button><Button type="submit" disabled={busy || keywordEditTerm.trim().length < 2}>Save everywhere</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </main>;
}
