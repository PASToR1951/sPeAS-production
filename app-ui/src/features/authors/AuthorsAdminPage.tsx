import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpenText, CheckCircle2, ChevronDown, ChevronRight, Edit3, GitMerge, ImagePlus, Plus, Search, Trash2 } from "lucide-react";
import { AuthorImage, normalizeAuthorImage } from "../../components/authors/AuthorImage";
import { PhotoPositionFields } from "../../../../shared/PhotoPositionFields";
import { photoObjectPosition, type PhotoPosition } from "../../../../shared/photoPosition";
import { frameProfilePhoto, usePhotoPreview } from "../../lib/profilePhoto";
import { AdminPageHeader } from "../../components/layout/AdminPageHeader";
import { PeasEmptyState, PeasErrorState, PeasLoadingState } from "../../components/feedback/PeasStates";
import { InlineSkeleton, LoadingRows } from "../../components/ui/skeleton";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../../components/ui/alert-dialog";
import { PeasSearchInput } from "../../components/forms/PeasSearchInput";
import { PeasActionMenu } from "../../components/navigation/PeasActionMenu";
import { PeasToaster, toast } from "../../components/ui/toast";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import {
  createAffiliation,
  createAuthor,
  createDepartment,
  deleteAuthor,
  deleteAffiliation,
  deleteDepartment,
  fetchAuthorReferenceData,
  fetchAuthors,
  fetchAuthorWorks,
  updateAffiliation,
  updateAuthor,
  updateDepartment,
  getAuthorUpdateFieldErrors,
  mergeAuthors,
} from "../../lib/api/authors";
import type { AffiliationReference, AuthorRecord, AuthorWorkRecord, DepartmentReference } from "../../lib/api/types";
import { ApiError, getErrorMessage } from "../../lib/api/http";
import { uploadAuthorProfilePicture } from "../../lib/api/upload";
import { authorNameWithoutCredentialsKey } from "../../../../shared/authorName";

const NONE = "__none__";
const ALL = "__all__";

export function AuthorsAdminPage() {
  const [tab, setTab] = useState("authors");
  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [affiliationFilter, setAffiliationFilter] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [authors, setAuthors] = useState<AuthorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [referenceData, setReferenceData] = useState<{ departments: DepartmentReference[]; affiliations: AffiliationReference[] } | null>(null);
  const [referenceLoading, setReferenceLoading] = useState(true);
  const [referenceError, setReferenceError] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [works, setWorks] = useState<Record<string, AuthorWorkRecord[]>>({});
  const [loadingWorks, setLoadingWorks] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<AuthorRecord | null>(null);
  const [deleteAuthorTarget, setDeleteAuthorTarget] = useState<AuthorRecord | null>(null);
  const [mergeSource, setMergeSource] = useState<AuthorRecord | null>(null);
  const [departmentDraft, setDepartmentDraft] = useState<DepartmentReference | { id: null; name: string; code: string } | null>(null);
  const [affiliationDraft, setAffiliationDraft] = useState<AffiliationReference | { id: null; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "department" | "affiliation"; id: number; name: string } | null>(null);

  const loadReferences = useCallback(async () => {
    setReferenceLoading(true);
    setReferenceError("");
    try { setReferenceData(await fetchAuthorReferenceData()); }
    catch (caughtError) { setReferenceError(getErrorMessage(caughtError)); }
    finally { setReferenceLoading(false); }
  }, []);

  const load = useCallback(async (filters = { search, department: departmentFilter, affiliation: affiliationFilter }) => {
    setLoading(true);
    setError("");
    try { setAuthors(await fetchAuthors(filters)); }
    catch (caughtError) { setError(getErrorMessage(caughtError)); }
    finally { setLoading(false); }
  }, [search, departmentFilter, affiliationFilter]);

  useEffect(() => { void loadReferences(); }, [loadReferences]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const requestedAuthor = new URLSearchParams(window.location.search).get("author");
    if (!requestedAuthor || !authors.length) return;
    const target = authors.find((author) => String(author.id) === requestedAuthor);
    if (target) setEditing(target);
  }, [authors]);

  const toggle = async (author: AuthorRecord) => {
    const id = String(author.id);
    setExpanded((current) => { const next = new Set(current); next.has(id) ? next.delete(id) : next.add(id); return next; });
    if (works[id]) return;
    setLoadingWorks((current) => new Set(current).add(id));
    try {
      const nextWorks = await fetchAuthorWorks(author.id);
      setWorks((current) => ({ ...current, [id]: nextWorks }));
    } catch (caughtError) { toast.error(getErrorMessage(caughtError)); }
    finally { setLoadingWorks((current) => { const next = new Set(current); next.delete(id); return next; }); }
  };

  const refreshAfterReferenceChange = async () => {
    await loadReferences();
    await load();
  };

  const refreshAfterAuthorMutation = async () => {
    setExpanded(new Set());
    setWorks({});
    await Promise.all([load(), loadReferences()]);
  };

  const incompleteAuthors = authors.filter((author) => author.profileComplete === false);
  const visibleAuthors = attentionOnly ? incompleteAuthors : authors;
  const authorsByName = new Map<string, AuthorRecord[]>();
  for (const author of authors) {
    const key = authorNameWithoutCredentialsKey(author.fullName);
    const matches = authorsByName.get(key) ?? [];
    matches.push(author);
    authorsByName.set(key, matches);
  }

  return (
    <main className="peas-admin-island peas-authors-admin">
      <PeasToaster />
      <AdminPageHeader
        eyebrow="Repository people"
        title="Authors"
        description="Manage author directory records, departments, affiliations, and linked works."
        actions={<Button onClick={() => { setTab("authors"); setEditing({ id: "", fullName: "", worksCount: 0, raw: {} }); }}><Plus aria-hidden="true" /> New Author</Button>}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="peas-author-tabs" aria-label="Author directory sections">
          <TabsTrigger value="authors">Authors</TabsTrigger>
          <TabsTrigger value="departments">Departments</TabsTrigger>
          <TabsTrigger value="affiliations">Affiliations</TabsTrigger>
        </TabsList>
        <TabsContent value="authors">
          <section className="peas-authors-toolbar" aria-label="Author filters">
            <PeasSearchInput value={search} placeholder="Search name, department, or affiliation…" aria-label="Search authors" onChange={(event) => setSearch(event.currentTarget.value)} onClear={() => setSearch("")} />
            <Select value={departmentFilter || ALL} onValueChange={(value) => setDepartmentFilter(value === ALL ? "" : value)} disabled={referenceLoading || Boolean(referenceError)}>
              <SelectTrigger aria-label="Filter by department"><SelectValue placeholder="All departments" /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>All departments</SelectItem>{referenceData?.departments.map((department) => <SelectItem value={department.name} key={department.id}>{department.name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={affiliationFilter || ALL} onValueChange={(value) => setAffiliationFilter(value === ALL ? "" : value)} disabled={referenceLoading || Boolean(referenceError) || (!affiliationFilter && !referenceData?.affiliations.length)}>
              <SelectTrigger aria-label="Filter by affiliation"><SelectValue placeholder="All affiliations" /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>All affiliations</SelectItem>{referenceData?.affiliations.map((affiliation) => <SelectItem value={affiliation.name} key={affiliation.id}>{affiliation.name}</SelectItem>)}</SelectContent>
            </Select>
            {!loading && !error ? <span><Search aria-hidden="true" /> {authors.length} {authors.length === 1 ? "record" : "records"}</span> : null}
            {incompleteAuthors.length ? <Button variant={attentionOnly ? "default" : "outline"} size="sm" aria-pressed={attentionOnly} onClick={() => setAttentionOnly((current) => !current)}>{attentionOnly ? "Showing incomplete profiles" : `${incompleteAuthors.length} missing directory details`}</Button> : null}
          </section>
          {incompleteAuthors.length ? <section className="peas-authors-urgent-banner" role="status"><div><strong>{incompleteAuthors.length} author {incompleteAuthors.length === 1 ? "profile has" : "profiles have"} no department or affiliation</strong><p>Add a department or affiliation when you have verified directory information.</p></div><Button size="sm" onClick={() => setAttentionOnly(true)}>Review profiles</Button></section> : null}
          {referenceError ? <div className="peas-reference-error" role="alert">Unable to load department and affiliation lists. {referenceError} <Button variant="outline" size="sm" onClick={() => void loadReferences()}>Retry</Button></div> : null}
          {loading ? <PeasLoadingState label="Loading author directory…" /> : error ? <PeasErrorState title="Unable to load authors" message={error} onRetry={() => void load()} /> : visibleAuthors.length ? (
            <div className="peas-author-admin-list">
              {visibleAuthors.map((author) => {
                const id = String(author.id);
                const isExpanded = expanded.has(id);
                const similarAuthors = authorsByName.get(authorNameWithoutCredentialsKey(author.fullName))?.filter((candidate) => candidate.id !== author.id) ?? [];
                return (
                  <article className="peas-author-admin-card" key={id}>
                    <div className="peas-author-admin-card__summary">
                      <span className="peas-author-admin-avatar"><AuthorImage src={author.profilePicture} name={author.fullName} alt="" /></span>
                      <div>
                        <h2>{author.fullName}{author.profileComplete === false ? <span className="peas-author-incomplete-badge">Directory details missing</span> : null}</h2>
                        <p>{[author.department, author.affiliation].filter(Boolean).join(" · ") || "No department or affiliation"}</p>
                        <small>{author.worksCount} linked {author.worksCount === 1 ? "work" : "works"}{author.newsPostsCount ? ` · ${author.newsPostsCount} tagged news ${author.newsPostsCount === 1 ? "post" : "posts"}` : ""}</small>
                        {similarAuthors.length > 0 ? <p>
                          <span>Possible duplicate: {similarAuthors.map((candidate) => candidate.fullName).join(" · ")}</span>{" "}
                          <button type="button" className="peas-author-review-duplicates" aria-label={`Review possible duplicates for ${author.fullName}`} onClick={() => setMergeSource(author)}>Review</button>
                        </p> : null}
                      </div>
                      <div className="peas-author-admin-card__actions">
                        <Button variant="outline" size="sm" onClick={() => setEditing(author)}><Edit3 aria-hidden="true" /> Edit</Button>
                        <Button variant="ghost" size="sm" aria-expanded={isExpanded} onClick={() => void toggle(author)}>{isExpanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />} Works</Button>
                        <PeasActionMenu
                          label={`More actions for ${author.fullName}`}
                          items={[
                            { label: "Merge duplicate", icon: <GitMerge aria-hidden="true" />, onSelect: () => setMergeSource(author) },
                            { label: "Delete author", icon: <Trash2 aria-hidden="true" />, destructive: true, onSelect: () => setDeleteAuthorTarget(author) },
                          ]}
                        />
                      </div>
                    </div>
                    {isExpanded ? <AuthorWorks rows={works[id]} loading={loadingWorks.has(id)} /> : null}
                  </article>
                );
              })}
            </div>
          ) : <PeasEmptyState title="No author records found" description={search || departmentFilter || affiliationFilter ? "Try different search or filter values." : "Author records will appear after they are added to PeAS."} />}
        </TabsContent>
        <TabsContent value="departments">
          <ReferenceListHeader title="Departments" description="Manage canonical department names and their short codes." onAdd={() => setDepartmentDraft({ id: null, name: "", code: "" })} />
          <DepartmentList data={referenceData?.departments ?? []} loading={referenceLoading} error={referenceError} onRetry={() => void loadReferences()} onEdit={setDepartmentDraft} onDelete={(department) => setDeleteTarget({ kind: "department", id: department.id, name: department.name })} />
        </TabsContent>
        <TabsContent value="affiliations">
          <ReferenceListHeader title="Affiliations" description="Manage the affiliation choices available to author records." onAdd={() => setAffiliationDraft({ id: null, name: "" })} />
          <AffiliationList data={referenceData?.affiliations ?? []} loading={referenceLoading} error={referenceError} onRetry={() => void loadReferences()} onEdit={setAffiliationDraft} onDelete={(affiliation) => setDeleteTarget({ kind: "affiliation", id: affiliation.id, name: affiliation.name })} />
        </TabsContent>
      </Tabs>
      <AuthorEditDialog author={editing} references={referenceData} referenceError={referenceError} referenceLoading={referenceLoading} onRetryReferences={() => void loadReferences()} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
      <AuthorDeleteDialog
        target={deleteAuthorTarget}
        onClose={() => setDeleteAuthorTarget(null)}
        onDeleted={() => { setDeleteAuthorTarget(null); void refreshAfterAuthorMutation(); }}
        onMerge={(author) => { setDeleteAuthorTarget(null); setMergeSource(author); }}
      />
      {mergeSource ? <AuthorMergeDialog
        initialSource={mergeSource}
        suggestedProfiles={authorsByName.get(authorNameWithoutCredentialsKey(mergeSource.fullName)) ?? []}
        onClose={() => setMergeSource(null)}
        onMerged={() => { setMergeSource(null); void refreshAfterAuthorMutation(); }}
      /> : null}
      <DepartmentDialog draft={departmentDraft} onClose={() => setDepartmentDraft(null)} onSaved={() => { setDepartmentDraft(null); void refreshAfterReferenceChange(); }} />
      <AffiliationDialog draft={affiliationDraft} onClose={() => setAffiliationDraft(null)} onSaved={() => { setAffiliationDraft(null); void refreshAfterReferenceChange(); }} />
      <ReferenceDeleteDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} onDeleted={() => { setDeleteTarget(null); void refreshAfterReferenceChange(); }} />
    </main>
  );
}

function AuthorDeleteDialog({ target, onClose, onDeleted, onMerge }: { target: AuthorRecord | null; onClose: () => void; onDeleted: () => void; onMerge: (author: AuthorRecord) => void }) {
  const [busy, setBusy] = useState(false);
  const [dependencyConflict, setDependencyConflict] = useState<{ documents: number; newsPosts: number } | null>(null);
  useEffect(() => { if (target) { setBusy(false); setDependencyConflict(null); } }, [target]);
  const worksCount = dependencyConflict?.documents ?? target?.worksCount ?? 0;
  const newsPostsCount = dependencyConflict?.newsPosts ?? target?.newsPostsCount ?? 0;
  const blocked = worksCount > 0 || newsPostsCount > 0;
  const remove = async () => {
    if (!target || blocked) return;
    setBusy(true);
    try {
      await deleteAuthor(target.id);
      toast.success(`“${target.fullName}” was deleted.`);
      onDeleted();
    } catch (caughtError) {
      if (caughtError instanceof ApiError && caughtError.status === 409 && caughtError.payload && typeof caughtError.payload === "object") {
        const dependencies = (caughtError.payload as { dependencies?: Record<string, unknown> }).dependencies;
        if (dependencies) {
          setDependencyConflict({
            documents: Math.max(0, Number(dependencies.documents) || 0),
            newsPosts: Math.max(0, Number(dependencies.newsPosts) || 0),
          });
        }
      }
      toast.error(getErrorMessage(caughtError));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog open={Boolean(target)} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{blocked ? "Author is still linked" : `Delete “${target?.fullName}”?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {blocked
              ? `This author has ${worksCount} linked ${worksCount === 1 ? "work" : "works"} and ${newsPostsCount} tagged news ${newsPostsCount === 1 ? "post" : "posts"}. Merge the duplicate instead so those references are preserved.`
              : "This permanently removes the directory profile and its analytics. This action cannot be undone."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{blocked ? "Close" : "Cancel"}</AlertDialogCancel>
          {blocked && target
            ? <AlertDialogAction onClick={(event) => { event.preventDefault(); onMerge(target); }}><GitMerge aria-hidden="true" /> Merge instead</AlertDialogAction>
            : <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void remove(); }}>{busy ? "Deleting…" : "Delete author"}</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AuthorMergeDialog({ initialSource, suggestedProfiles, onClose, onMerged }: { initialSource: AuthorRecord; suggestedProfiles: AuthorRecord[]; onClose: () => void; onMerged: () => void }) {
  const [initialMatches] = useState(() => suggestedProfiles.filter((author) => author.id !== initialSource.id));
  const matchedProfile = initialMatches.length === 1 ? initialMatches[0] : null;
  const preferOpenedProfile = matchedProfile !== null &&
    initialSource.worksCount + (initialSource.newsPostsCount ?? 0) > matchedProfile.worksCount + (matchedProfile.newsPostsCount ?? 0);
  const [source, setSource] = useState(preferOpenedProfile ? matchedProfile : initialSource);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<AuthorRecord[]>([]);
  const [target, setTarget] = useState<AuthorRecord | null>(preferOpenedProfile ? initialSource : matchedProfile);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const result = await fetchAuthors({ search });
        if (current) setCandidates(result.filter((author) => String(author.id) !== String(source.id)));
      } catch (caughtError) {
        if (current) setError(getErrorMessage(caughtError));
      } finally {
        if (current) setLoading(false);
      }
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [search, source]);

  const submit = async () => {
    if (busy || !target || source.id === target.id) return;
    setBusy(true);
    try {
      const result = await mergeAuthors(source.id, target.id);
      toast.success(`Merged “${source.fullName}” into “${result.author.full_name}”.`);
      onMerged();
    } catch (caughtError) {
      toast.error(getErrorMessage(caughtError));
    } finally {
      setBusy(false);
    }
  };

  const possibleMatches = [...new Map(
    [...initialMatches, initialSource, ...candidates]
      .filter((author) => author.id !== source.id && authorNameWithoutCredentialsKey(author.fullName) === authorNameWithoutCredentialsKey(source.fullName))
      .map((author) => [String(author.id), author]),
  ).values()];
  const showingMatches = !search.trim() && possibleMatches.length > 0;
  const choices = showingMatches ? possibleMatches : candidates.filter((author) => author.id !== source.id);
  const copiedFields = target ? mergeCopiedFieldLabels(source, target) : [];
  const updateSearch = (value: string) => {
    setLoading(true);
    setError("");
    setSearch(value);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="peas-author-merge-dialog" onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Merge duplicate author</DialogTitle>
          <DialogDescription>Confirm that both profiles belong to the same person. The profile you keep receives the linked works, news posts, and analytics.</DialogDescription>
        </DialogHeader>
        <div className="peas-author-merge-dialog__body">
          <div className="peas-author-merge-comparison">
            {target ? <AuthorMergeSummary label="Profile to keep" author={target} keep /> : null}
            <AuthorMergeSummary label="Profile to remove" author={source} />
          </div>
          {target ? <div className="peas-author-merge-result">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => {
              setSource(target);
              setTarget(source);
              updateSearch("");
            }}>Swap profiles</Button>
            {copiedFields.length ? <p>Blank fields filled from the removed profile: {copiedFields.join(", ")}.</p> : null}
            <p>{source.worksCount ?? 0} linked {source.worksCount === 1 ? "work" : "works"} and {source.newsPostsCount ?? 0} tagged news {source.newsPostsCount === 1 ? "post" : "posts"} will be transferred. This cannot be undone.</p>
          </div> : null}
          <section className="peas-author-merge-picker" aria-labelledby="author-merge-target-heading">
            <div><h3 id="author-merge-target-heading">{showingMatches ? "Possible matches" : "Choose the profile to keep"}</h3><p>{showingMatches ? "Search the full directory to choose another profile." : "Search the full directory, including profiles hidden by your current filters."}</p></div>
            <PeasSearchInput disabled={busy} value={search} placeholder={showingMatches ? "Search other authors" : "Search authors"} aria-label="Search merge target" onChange={(event) => updateSearch(event.currentTarget.value)} onClear={() => updateSearch("")} />
            {error ? <p role="alert">{error}</p> : null}
            <div className="peas-author-merge-candidates" role="listbox" aria-label="Author profiles available to keep">
              {(!showingMatches && loading) ? <LoadingRows label="Loading authors…" rows={2} /> : choices.length ? choices.map((candidate) => (
                <button type="button" role="option" aria-selected={String(target?.id) === String(candidate.id)} className={String(target?.id) === String(candidate.id) ? "is-selected" : ""} disabled={busy} key={String(candidate.id)} onClick={() => setTarget(candidate)}>
                  <AuthorImage src={candidate.profilePicture} name={candidate.fullName} alt="" />
                  <span><strong>{candidate.fullName}</strong><small>{[candidate.department, candidate.affiliation].filter(Boolean).join(" · ") || "No department or affiliation"}</small></span>
                  <small>{authorRelationshipSummary(candidate)}</small>
                </button>
              )) : error ? null : <p>No other authors match this search.</p>}
            </div>
          </section>
        </div>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy || !target} onClick={() => void submit()}>{busy ? "Merging…" : target ? `Merge into ${target.fullName}` : "Choose an author"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AuthorMergeSummary({ label, author, keep = false }: { label: string; author: AuthorRecord; keep?: boolean }) {
  return <section aria-label={label} className={`peas-author-merge-summary${keep ? " is-kept" : ""}`}><span>{label}</span><div><AuthorImage src={author.profilePicture} name={author.fullName} alt="" /><div><strong>{author.fullName}</strong><small>{[author.department, author.affiliation].filter(Boolean).join(" · ") || "No department or affiliation"}</small><small>{authorRelationshipSummary(author)}</small></div></div></section>;
}

function authorRelationshipSummary(author: AuthorRecord) {
  const worksCount = author.worksCount ?? 0;
  const newsPostsCount = author.newsPostsCount ?? 0;
  return `${worksCount} ${worksCount === 1 ? "work" : "works"} · ${newsPostsCount} news ${newsPostsCount === 1 ? "post" : "posts"}`;
}

function mergeCopiedFieldLabels(source: AuthorRecord, target: AuthorRecord) {
  const fields: Array<[string, string | null | undefined, string | null | undefined]> = [
    ["SPUD ID", source.spudId, target.spudId],
    ["department", source.department, target.department],
    ["affiliation", source.affiliation, target.affiliation],
    ["email", source.email, target.email],
    ["biography", source.biography, target.biography],
    ["degree program", source.degreeProgram, target.degreeProgram],
    ["profile picture", source.profilePicture, target.profilePicture],
  ];
  return fields.filter(([, sourceValue, targetValue]) => Boolean(sourceValue?.trim()) && !targetValue?.trim()).map(([label]) => label);
}

function AuthorWorks({ rows, loading }: { rows?: AuthorWorkRecord[]; loading: boolean }) {
  if (loading) return <LoadingRows label="Loading linked works…" rows={2} />;
  if (!rows) return <p role="alert">Couldn’t load public works. Close and reopen Works to retry.</p>;
  if (!rows.length) return <PeasEmptyState title="No public works" description="No published works are available to open from this profile." />;
  return <div className="peas-author-admin-works">{rows.map((work) => <a href={work.href} key={work.id}><BookOpenText aria-hidden="true" /><span><strong>{work.title}</strong><small>{[work.category, formatWorkDate(work.publicationDate)].filter(Boolean).join(" · ")}</small></span></a>)}</div>;
}

function ReferenceListHeader({ title, description, onAdd }: { title: string; description: string; onAdd: () => void }) {
  return <div className="peas-reference-list-header"><div><h2>{title}</h2><p>{description}</p></div><Button onClick={onAdd}><Plus aria-hidden="true" /> Add {title.slice(0, -1)}</Button></div>;
}

function DepartmentList({ data, loading, error, onRetry, onEdit, onDelete }: { data: DepartmentReference[]; loading: boolean; error: string; onRetry: () => void; onEdit: (row: DepartmentReference) => void; onDelete: (row: DepartmentReference) => void }) {
  if (loading) return <PeasLoadingState label="Loading departments…" />;
  if (error) return <PeasErrorState title="Unable to load departments" message={error} onRetry={onRetry} />;
  if (!data.length) return <PeasEmptyState title="No departments" description="Add a department to make it available for author records." />;
  return <div className="peas-reference-list">{data.map((row) => <article className="peas-reference-card" key={row.id}><div><h2>{row.name}</h2><p>{row.code || "No code"}</p><small>{row.authorCount} authors · {row.documentCount} documents · {row.userCount} users</small></div><div><Button variant="outline" size="sm" onClick={() => onEdit(row)}><Edit3 aria-hidden="true" /> Edit</Button><Button variant="ghost" size="sm" disabled={Boolean(row.authorCount || row.documentCount || row.userCount)} title={row.authorCount || row.documentCount || row.userCount ? "Cannot delete a department in use" : "Delete department"} onClick={() => onDelete(row)}><Trash2 aria-hidden="true" /> Delete</Button></div></article>)}</div>;
}

function AffiliationList({ data, loading, error, onRetry, onEdit, onDelete }: { data: AffiliationReference[]; loading: boolean; error: string; onRetry: () => void; onEdit: (row: AffiliationReference) => void; onDelete: (row: AffiliationReference) => void }) {
  if (loading) return <PeasLoadingState label="Loading affiliations…" />;
  if (error) return <PeasErrorState title="Unable to load affiliations" message={error} onRetry={onRetry} />;
  if (!data.length) return <PeasEmptyState title="No affiliations" description="Add an affiliation to make it available for author records." />;
  return <div className="peas-reference-list">{data.map((row) => <article className="peas-reference-card" key={row.id}><div><h2>{row.name}</h2><small>{row.authorCount} authors</small></div><div><Button variant="outline" size="sm" onClick={() => onEdit(row)}><Edit3 aria-hidden="true" /> Edit</Button><Button variant="ghost" size="sm" disabled={Boolean(row.authorCount)} title={row.authorCount ? "Cannot delete an affiliation in use" : "Delete affiliation"} onClick={() => onDelete(row)}><Trash2 aria-hidden="true" /> Delete</Button></div></article>)}</div>;
}

type AuthorEditForm = {
  fullName: string;
  spudId: string;
  department: string;
  affiliation: string;
  email: string;
  biography: string;
  degreeProgram: string;
  profilePicture: string;
};

type AuthorEditField = keyof AuthorEditForm;
type AuthorEditErrors = Partial<Record<AuthorEditField, string>>;

const AUTHOR_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const AUTHOR_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function createAuthorEditForm(author: AuthorRecord): AuthorEditForm {
  return {
    fullName: author.fullName,
    spudId: author.spudId ?? "",
    department: author.department ?? "",
    affiliation: author.affiliation ?? "",
    email: author.email ?? "",
    biography: author.biography ?? "",
    degreeProgram: author.degreeProgram ?? "",
    profilePicture: author.profilePicture ?? "",
  };
}

function normalizeAuthorEditValue(value: string) {
  return value.trim().replace(/\s+/gu, " ");
}

function validateAuthorEditForm(form: AuthorEditForm): AuthorEditErrors {
  const errors: AuthorEditErrors = {};
  const fullName = normalizeAuthorEditValue(form.fullName);
  const spudId = normalizeAuthorEditValue(form.spudId);
  const email = normalizeAuthorEditValue(form.email);
  if (!fullName) errors.fullName = "Enter the author’s publication display name.";
  else if (fullName.length > 255) errors.fullName = "The publication display name must be 255 characters or fewer.";
  if (spudId.length > 50) errors.spudId = "The SPUD ID must be 50 characters or fewer.";
  if (email.length > 255) errors.email = "The email address must be 255 characters or fewer.";
  else if (email && !AUTHOR_EMAIL_PATTERN.test(email)) errors.email = "Enter a valid email address or leave this field empty.";
  if (normalizeAuthorEditValue(form.degreeProgram).length > 255) errors.degreeProgram = "The degree program must be 255 characters or fewer.";
  return errors;
}

function AuthorEditDialog({ author, references, referenceError, referenceLoading, onRetryReferences, onClose, onSaved }: { author: AuthorRecord | null; references: { departments: DepartmentReference[]; affiliations: AffiliationReference[] } | null; referenceError: string; referenceLoading: boolean; onRetryReferences: () => void; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<AuthorEditForm>(() => createAuthorEditForm(author ?? { id: "", fullName: "", worksCount: 0, raw: {} }));
  const [errors, setErrors] = useState<AuthorEditErrors>({});
  const [busy, setBusy] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPosition, setPhotoPosition] = useState<PhotoPosition>();
  const [editingPhotoPosition, setEditingPhotoPosition] = useState(false);
  const photoPreview = usePhotoPreview(photoFile);
  const photoSource = photoFile ? photoPreview : normalizeAuthorImage(form.profilePicture);
  const [discardOpen, setDiscardOpen] = useState(false);
  const initialFormRef = useRef(JSON.stringify(form));

  useEffect(() => {
    if (!author) return;
    const nextForm = createAuthorEditForm(author);
    setForm(nextForm);
    setErrors({});
    setPhotoFile(null);
    setPhotoPosition(undefined);
    setEditingPhotoPosition(false);
    initialFormRef.current = JSON.stringify(nextForm);
  }, [author]);

  const dirty = Boolean(author) && (photoFile !== null || Boolean(photoPosition) || JSON.stringify(form) !== initialFormRef.current);
  const organizationComplete = Boolean(form.department.trim() || form.affiliation.trim());
  const profileComplete = organizationComplete;

  const updateField = <Field extends AuthorEditField>(field: Field, value: AuthorEditForm[Field]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const validateField = (field: AuthorEditField) => {
    const nextErrors = validateAuthorEditForm(form);
    setErrors((current) => ({ ...current, [field]: nextErrors[field] }));
  };

  const requestClose = () => {
    if (busy) return;
    if (dirty) setDiscardOpen(true);
    else onClose();
  };

  const focusFirstError = (nextErrors: AuthorEditErrors) => {
    const field = (Object.keys(nextErrors) as AuthorEditField[]).find((key) => nextErrors[key]);
    if (!field) return;
    window.requestAnimationFrame(() => document.getElementById(`author-edit-${field}`)?.focus());
  };

  const choosePhoto = (file: File | undefined) => {
    if (!file) return;
    if (!AUTHOR_PHOTO_TYPES.has(file.type)) {
      setErrors((current) => ({ ...current, profilePicture: "Choose a JPG, PNG, or WebP image." }));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setErrors((current) => ({ ...current, profilePicture: "The author photo must be 8 MB or smaller." }));
      return;
    }
    setPhotoFile(file);
    setPhotoPosition(undefined);
    setEditingPhotoPosition(true);
    setErrors((current) => ({ ...current, profilePicture: undefined }));
  };

  const removePhoto = () => {
    setPhotoFile(null);
    setPhotoPosition(undefined);
    setEditingPhotoPosition(false);
    updateField("profilePicture", "");
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!author || busy) return;
    const nextErrors = validateAuthorEditForm(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      focusFirstError(nextErrors);
      return;
    }
    setBusy(true);
    try {
      let profilePicture = normalizeAuthorEditValue(form.profilePicture);
      const upload = photoPosition && photoSource ? await frameProfilePhoto(photoSource, photoPosition, photoFile) : photoFile;
      if (upload) {
        const result = await uploadAuthorProfilePicture(upload);
        profilePicture = result.filePath;
        setForm((current) => ({ ...current, profilePicture }));
        setPhotoFile(null);
        setPhotoPosition(undefined);
        setEditingPhotoPosition(false);
      }
      const payload = {
        full_name: normalizeAuthorEditValue(form.fullName),
        spud_id: normalizeAuthorEditValue(form.spudId),
        department: form.department || null,
        affiliation: form.affiliation || null,
        email: normalizeAuthorEditValue(form.email),
        bio: form.biography.trim(),
        degree_program: normalizeAuthorEditValue(form.degreeProgram),
        profilePicUrl: profilePicture,
      };
      if (author.id) {
        await updateAuthor(author.id, payload);
        toast.success(profileComplete ? "Author record updated." : "Author saved; profile still needs attention.");
      } else {
        await createAuthor({ ...payload, created_source: "author_directory" });
        toast.success(profileComplete ? "Author record created." : "Author created; profile still needs attention.");
      }
      onSaved();
    } catch (caughtError) {
      const fieldErrors = getAuthorUpdateFieldErrors(caughtError);
      setErrors((current) => ({ ...current, ...fieldErrors }));
      focusFirstError(fieldErrors);
      toast.error(getErrorMessage(caughtError));
    } finally {
      setBusy(false);
    }
  };

  const fieldProps = (field: AuthorEditField, descriptionId?: string) => ({
    id: `author-edit-${field}`,
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": [descriptionId, errors[field] ? `author-edit-${field}-error` : ""].filter(Boolean).join(" ") || undefined,
  });

  return (
    <>
      <Dialog open={Boolean(author)} onOpenChange={(open) => { if (!open) requestClose(); }}>
        <DialogContent className="peas-edit-dialog" style={{ pointerEvents: "auto" }} onInteractOutside={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{author?.id ? "Edit author" : "New author"}</DialogTitle>
            <DialogDescription>Enter the exact name and directory details used in PeAS citations and author profiles.</DialogDescription>
          </DialogHeader>
          <form className="peas-author-edit-form" onSubmit={(event) => void save(event)} noValidate>
            <div className="peas-author-edit-dialog__body">
              <section className="peas-author-edit-section" aria-labelledby="author-edit-identity-heading">
                <div className="peas-author-edit-section__heading"><div><h2 id="author-edit-identity-heading">Publication identity</h2><p>Use the complete name exactly as it should appear in repository citations.</p></div></div>
                <label className="peas-author-edit-field peas-author-edit-field--wide">
                  <span className="peas-author-edit-field__label">Publication display name <b>Required</b></span>
                  <Input {...fieldProps("fullName", "author-edit-fullName-help")} autoFocus maxLength={255} autoCapitalize="off" value={form.fullName} onChange={(event) => updateField("fullName", event.currentTarget.value)} onBlur={() => validateField("fullName")} />
                  <small id="author-edit-fullName-help">Preserve surnames, punctuation, credentials, and capitalization as published.</small>
                  {errors.fullName ? <span className="peas-author-edit-field__error" id="author-edit-fullName-error" role="alert">{errors.fullName}</span> : null}
                </label>
              </section>

              <section className="peas-author-edit-section" aria-labelledby="author-edit-directory-heading">
                <div className="peas-author-edit-section__heading"><div><h2 id="author-edit-directory-heading">Institutional and contact details</h2><p>These details help keep the directory record discoverable and complete.</p></div></div>
                {referenceError ? <div className="peas-author-edit-reference-error" role="alert"><strong>Reference choices unavailable.</strong><span>{referenceError}</span><Button type="button" variant="outline" size="sm" onClick={onRetryReferences}>Retry</Button></div> : null}
                <div className="peas-author-edit-grid">
                  <label className="peas-author-edit-field">
                    <span className="peas-author-edit-field__label">Department <small>Optional</small></span>
                    <Select value={form.department || NONE} onValueChange={(value) => updateField("department", value === NONE ? "" : value)} disabled={referenceLoading || Boolean(referenceError)}>
                      <SelectTrigger aria-label="Department">{referenceLoading ? <InlineSkeleton label="Loading departments…" /> : <SelectValue placeholder="No department" />}</SelectTrigger>
                      <SelectContent><SelectItem value={NONE}>No department</SelectItem>{references?.departments.map((department) => <SelectItem value={department.name} key={department.id}>{department.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <small>Recommended for a complete profile.</small>
                  </label>
                  <label className="peas-author-edit-field">
                    <span className="peas-author-edit-field__label">Affiliation <small>Optional</small></span>
                    <Select value={form.affiliation || NONE} onValueChange={(value) => updateField("affiliation", value === NONE ? "" : value)} disabled={referenceLoading || Boolean(referenceError)}>
                      <SelectTrigger aria-label="Affiliation">{referenceLoading ? <InlineSkeleton label="Loading affiliations…" /> : <SelectValue placeholder="No affiliation" />}</SelectTrigger>
                      <SelectContent><SelectItem value={NONE}>No affiliation</SelectItem>{references?.affiliations.map((affiliation) => <SelectItem value={affiliation.name} key={affiliation.id}>{affiliation.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <small>Recommended for a complete profile.</small>
                  </label>
                  <label className="peas-author-edit-field">
                    <span className="peas-author-edit-field__label">SPUD ID <small>Optional</small></span>
                    <Input {...fieldProps("spudId")} maxLength={50} autoComplete="off" value={form.spudId} onChange={(event) => updateField("spudId", event.currentTarget.value)} onBlur={() => validateField("spudId")} />
                    <small>Optional unique identifier for directory records.</small>
                    {errors.spudId ? <span className="peas-author-edit-field__error" id="author-edit-spudId-error" role="alert">{errors.spudId}</span> : null}
                  </label>
                  <label className="peas-author-edit-field">
                    <span className="peas-author-edit-field__label">Email <small>Optional</small></span>
                    <Input {...fieldProps("email")} type="email" maxLength={255} autoComplete="email" value={form.email} onChange={(event) => updateField("email", event.currentTarget.value)} onBlur={() => validateField("email")} />
                    <small>Optional contact address for directory records.</small>
                    {errors.email ? <span className="peas-author-edit-field__error" id="author-edit-email-error" role="alert">{errors.email}</span> : null}
                  </label>
                </div>
              </section>

              <section className="peas-author-edit-section" aria-labelledby="author-edit-profile-heading">
                <div className="peas-author-edit-section__heading"><div><h2 id="author-edit-profile-heading">Public profile</h2><p>Optional information shown on the author’s public profile.</p></div></div>
                <div className="peas-author-edit-photo-field">
                  <span className="peas-author-edit-field__label">Profile picture <small>Optional</small></span>
                  <div className="peas-author-edit-photo">
                    <AuthorImage src={photoSource} name={form.fullName} alt="Author profile preview" className="peas-author-edit-photo__avatar" style={{ objectPosition: photoObjectPosition(photoPosition) }} />
                    <div className="peas-author-edit-photo__details">
                      <strong>{photoFile?.name || (form.profilePicture ? "Current profile picture" : "No profile picture")}</strong>
                      <small>JPG, PNG, or WebP · up to 8 MB</small>
                      <div className="peas-author-edit-photo__actions">
                        <label className="peas-author-photo-upload"><ImagePlus aria-hidden="true" /> {photoFile || form.profilePicture ? "Replace photo" : "Choose photo"}
                          <input {...fieldProps("profilePicture")} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => {
                            choosePhoto(event.currentTarget.files?.[0]);
                            event.currentTarget.value = "";
                          }} />
                        </label>
                        {photoSource && !editingPhotoPosition ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setEditingPhotoPosition(true)}>Edit position</Button> : null}
                        {photoFile || form.profilePicture ? <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={removePhoto}>Remove</Button> : null}
                      </div>
                    </div>
                  </div>
                  {editingPhotoPosition && photoSource ? <PhotoPositionFields className="peas-photo-position" value={photoPosition} onChange={setPhotoPosition} disabled={busy} /> : null}
                  {errors.profilePicture ? <span className="peas-author-edit-field__error" id="author-edit-profilePicture-error" role="alert">{errors.profilePicture}</span> : null}
                </div>
                <label className="peas-author-edit-field peas-author-edit-field--wide">
                  <span className="peas-author-edit-field__label">Degree program <small>Optional</small></span>
                  <Input {...fieldProps("degreeProgram")} maxLength={255} value={form.degreeProgram} onChange={(event) => updateField("degreeProgram", event.currentTarget.value)} onBlur={() => validateField("degreeProgram")} />
                  {errors.degreeProgram ? <span className="peas-author-edit-field__error" id="author-edit-degreeProgram-error" role="alert">{errors.degreeProgram}</span> : null}
                </label>
                <label className="peas-author-edit-field peas-author-edit-field--wide">
                  <span className="peas-author-edit-field__label">Biography <small>Optional</small></span>
                  <Textarea {...fieldProps("biography")} rows={5} value={form.biography} onChange={(event) => updateField("biography", event.currentTarget.value)} />
                </label>
              </section>

              <div className={`peas-author-completeness${profileComplete ? " is-complete" : ""}`} role="status" aria-live="polite">
                <div className="peas-author-completeness__heading"><CheckCircle2 aria-hidden="true" /><div><strong>Profile completeness</strong><span>{profileComplete ? "Complete" : "Directory details missing"}</span></div></div>
                <ul><li className={organizationComplete ? "is-complete" : ""}><CheckCircle2 aria-hidden="true" />Department or affiliation</li></ul>
                {!profileComplete ? <p>You can save now and finish these details later. SPUD ID and email are optional.</p> : <p>SPUD ID and email are optional directory details.</p>}
              </div>
            </div>
            <DialogFooter className="peas-edit-dialog__footer"><Button type="button" variant="outline" onClick={requestClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save author"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle><AlertDialogDescription>Your edits will be lost if you close this author form.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep editing</AlertDialogCancel><AlertDialogAction onClick={onClose}>Discard changes</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DepartmentDialog({ draft, onClose, onSaved }: { draft: DepartmentReference | { id: null; name: string; code: string } | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: "", code: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (draft) setForm({ name: draft.name, code: draft.code }); }, [draft]);
  const save = async () => { if (!draft || !form.name.trim() || !form.code.trim()) return; setBusy(true); try { if (draft.id === null) await createDepartment(form); else await updateDepartment(draft.id, form); toast.success("Department saved."); onSaved(); } catch (caughtError) { toast.error(getErrorMessage(caughtError)); } finally { setBusy(false); } };
  return <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open) onClose(); }}><DialogContent><DialogHeader><DialogTitle>{draft?.id === null ? "Add department" : "Edit department"}</DialogTitle><DialogDescription>Department names are used as the canonical author value.</DialogDescription></DialogHeader><div className="peas-edit-form"><label className="peas-field"><span>Department name</span><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.currentTarget.value })} /></label><label className="peas-field"><span>Code</span><Input maxLength={10} value={form.code} onChange={(event) => setForm({ ...form, code: event.currentTarget.value.toUpperCase() })} /></label></div><DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !form.name.trim() || !form.code.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save department"}</Button></DialogFooter></DialogContent></Dialog>;
}

function AffiliationDialog({ draft, onClose, onSaved }: { draft: AffiliationReference | { id: null; name: string } | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (draft) setName(draft.name); }, [draft]);
  const save = async () => { if (!draft || !name.trim()) return; setBusy(true); try { if (draft.id === null) await createAffiliation({ name }); else await updateAffiliation(draft.id, { name }); toast.success("Affiliation saved."); onSaved(); } catch (caughtError) { toast.error(getErrorMessage(caughtError)); } finally { setBusy(false); } };
  return <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open) onClose(); }}><DialogContent><DialogHeader><DialogTitle>{draft?.id === null ? "Add affiliation" : "Edit affiliation"}</DialogTitle><DialogDescription>Affiliations are shared choices for author records.</DialogDescription></DialogHeader><div className="peas-edit-form"><label className="peas-field"><span>Affiliation name</span><Input value={name} onChange={(event) => setName(event.currentTarget.value)} /></label></div><DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save affiliation"}</Button></DialogFooter></DialogContent></Dialog>;
}

function ReferenceDeleteDialog({ target, onClose, onDeleted }: { target: { kind: "department" | "affiliation"; id: number; name: string } | null; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const remove = async () => { if (!target) return; setBusy(true); try { if (target.kind === "department") await deleteDepartment(target.id); else await deleteAffiliation(target.id); toast.success(`${target.kind === "department" ? "Department" : "Affiliation"} deleted.`); onDeleted(); } catch (caughtError) { toast.error(getErrorMessage(caughtError)); } finally { setBusy(false); } };
  return <AlertDialog open={Boolean(target)} onOpenChange={(open) => { if (!open) onClose(); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {target?.kind}?</AlertDialogTitle><AlertDialogDescription>Delete “{target?.name}”? Values still used by records cannot be deleted.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void remove(); }}>{busy ? "Deleting…" : "Delete"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>;
}

function formatWorkDate(value?: string | null) { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-PH", { year: "numeric", month: "short" }).format(date); }
