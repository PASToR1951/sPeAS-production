import { cleanAbstractSpacing } from "../../../../shared/abstractDraftFormatting";
import { AbstractDraftChecks } from "../upload/AbstractDraftChecks";
import { PublishedAbstractEditor } from "./PublishedAbstractEditor";
import { AbstractSourceReview } from "../upload/AbstractSourceReview";
import { InlineSkeleton, LoadingRows } from "../../components/ui/skeleton";
import { RecordUploadReviewLink } from "../upload/UploadFileReview";
import { useAdminIdentity } from "../../components/layout/AdminLayout";
import { formatPublicationDate } from "../../lib/formatters/date";
import type { PublicationDatePrecision } from "../../../../shared/imports";
import { createAbstractDraftKey, deleteUploadDraft, loadUploadDraft, saveUploadDraft, type AbstractReviewDraft } from "../upload/uploadDraftRecovery";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, CheckCircle2, ExternalLink, FileWarning, RefreshCw, Save, X, XCircle, ChevronLeft, ChevronRight, Minus, Plus, Maximize2, Minimize2, Search, Home } from "lucide-react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { AnimatePresence } from "motion/react";
import { DocumentAuthorPicker } from "../../components/forms/DocumentAuthorPicker";
import { DocumentClassificationEditor, type DocumentClassificationEditorValue } from "../../components/forms/DocumentClassificationEditor";
import { archiveDocument, fetchAbstractReviews, fetchExtractionDiagnostics, type ExtractionDiagnostics, fetchCategories, fetchChildDocuments, fetchDocuments, retryAbstractReview, reviewDocument, updateAbstractReview, updateDocumentMetadata, type AbstractReviewItem } from "../../lib/api/documents";
import { fetchAuthors } from "../../lib/api/authors";
import { fetchDocumentClassification, linkDocumentAuthors, updateDocumentClassification } from "../../lib/api/upload";
import { updateCompiledDocument as updateCompiledDocumentRecord } from "../../lib/api/compiled-documents";
import { CompiledWorkPreviewDialog } from "./CompiledWorkPreviewDialog";
import { ApiError, getErrorMessage } from "../../lib/api/http";
import type { AuthorRecord, CategoryCount, DocumentFilterState, DocumentRecord } from "../../lib/api/types";
import type { DocumentAuthorSelection } from "../../lib/authorSelection";
import type { DocumentCategory } from "../../lib/constants/categories";
import { CATEGORY_ORDER, getCategoryMeta } from "../../lib/constants/categories";
import { PeasDocumentCard, PeasCompiledDocumentCard } from "../../components/documents/DocumentCards";
import { PeasEmptyState, PeasErrorState, PeasLoadingState } from "../../components/feedback/PeasStates";
import { PdfPageLoading, usePdfRecovery } from "../../components/documents/SimplePdfReader";
import { PeasPagination } from "../../components/data-display/PeasPagination";
import { Reveal } from "../../components/motion/Reveal";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { PeasToaster, toast } from "../../components/ui/toast";
import { DocumentToolbar } from "./DocumentToolbar";
import { AdminPageHeader } from "../../components/layout/AdminPageHeader";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PAGE_SIZE = 10;

const DEFAULT_DOCUMENT_FILTER: DocumentFilterState = {
  page: 1,
  size: PAGE_SIZE,
  sort: "latest",
  category: "All",
  status: "approved",
  search: "",
};

export function DocumentsAdminPage() {
  const { userId } = useAdminIdentity();
  const [filter, setFilter] = useState<DocumentFilterState>(readDocumentFilter);
  const debouncedSearch = useDebouncedValue(filter.search, 250);
  const [categories, setCategories] = useState<CategoryCount[] | null>();
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [childrenByParent, setChildrenByParent] = useState<Record<number, DocumentRecord[]>>({});
  const [loadingChildren, setLoadingChildren] = useState<Set<number>>(new Set());
  const [archiveTarget, setArchiveTarget] = useState<DocumentRecord | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const [previewTarget, setPreviewTarget] = useState<DocumentRecord | null>(null);
  const [editTarget, setEditTarget] = useState<DocumentRecord | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [reviewBusyId, setReviewBusyId] = useState<number | null>(null);
  const publishedAbstractTrigger = useRef<HTMLButtonElement | undefined>(undefined);
  const [publishedAbstractTarget, setPublishedAbstractTarget] = useState<DocumentRecord | null>(null);
  const [abstractReviewTarget, setAbstractReviewTarget] = useState<DocumentRecord | null>(null);
  const abstractReviewTrigger = useRef<HTMLButtonElement | null>(null);
  const requestIdRef = useRef(0);

  const queryFilter = useMemo(
    () => ({
      ...filter,
      search: debouncedSearch,
    }),
    [debouncedSearch, filter],
  );

  useEffect(() => {
    let current = true;
    void fetchCategories(filter.status)
      .then((items) => { if (current) setCategories(items); })
      .catch(() => { if (current) setCategories(null); });
    return () => { current = false; };
  }, [filter.status, reloadKey]);

  const loadDocuments = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(null);

    try {
      const result = await fetchDocuments({ ...queryFilter, includeReview: true });
      if (requestId !== requestIdRef.current) return;
      setDocuments(result.documents);
      setTotalCount(result.totalCount);
      setTotalPages(result.totalPages);
    } catch (caughtError) {
      if (requestId !== requestIdRef.current) return;
      setDocuments([]);
      setTotalCount(0);
      setTotalPages(0);
      setError(getErrorMessage(caughtError));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [queryFilter]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments, reloadKey]);

  const updateFilter = useCallback((updates: Partial<DocumentFilterState>) => {
    setFilter((current) => ({
      ...current,
      ...updates,
      page: updates.page ?? 1,
    }));
  }, []);

  const handleCategoryChange = useCallback(
    (category: DocumentCategory) => updateFilter({ category }),
    [updateFilter],
  );

  const handleSearchChange = useCallback(
    (search: string) => updateFilter({ search }),
    [updateFilter],
  );

  const handleSortChange = useCallback(
    (sort: "latest" | "earliest") => updateFilter({ sort }),
    [updateFilter],
  );

  const handleStatusChange = useCallback(
    (status: DocumentFilterState["status"]) => updateFilter({ status }),
    [updateFilter],
  );

  const clearFilters = useCallback(() => setFilter({ ...DEFAULT_DOCUMENT_FILTER }), []);

  const handlePageChange = useCallback((page: number) => {
    setFilter((current) => ({ ...current, page }));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (filter.search.trim()) params.set("search", filter.search.trim());
    if (filter.category !== "All") params.set("category", filter.category);
    if (filter.status !== DEFAULT_DOCUMENT_FILTER.status) params.set("status", filter.status);
    if (filter.sort !== DEFAULT_DOCUMENT_FILTER.sort) params.set("sort", filter.sort);
    if (filter.page > 1) params.set("page", String(filter.page));
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
    window.history.replaceState({}, "", nextUrl);
  }, [filter]);

  const handleToggleChildren = useCallback(
    async (document: DocumentRecord) => {
      setExpandedIds((current) => {
        const next = new Set(current);
        if (next.has(document.id)) next.delete(document.id);
        else next.add(document.id);
        return next;
      });

      if (childrenByParent[document.id]) return;

      setLoadingChildren((current) => new Set(current).add(document.id));

      try {
        const children = await fetchChildDocuments(document.id);
        setChildrenByParent((current) => ({ ...current, [document.id]: children }));
      } catch (caughtError) {
        toast.error(getErrorMessage(caughtError));
      } finally {
        setLoadingChildren((current) => {
          const next = new Set(current);
          next.delete(document.id);
          return next;
        });
      }
    },
    [childrenByParent],
  );

  const handleEdit = useCallback((document: DocumentRecord) => {
    setEditTarget(document);
  }, []);

  const handleArchive = useCallback(async () => {
    if (!archiveTarget) return;

    setArchiveBusy(true);

    try {
      await archiveDocument({
        id: archiveTarget.id,
        isCompiled: archiveTarget.isCompiled,
        archiveChildren: archiveTarget.isCompiled,
      });
      toast.success(`${archiveTarget.title} was moved to the archive.`);
      setArchiveTarget(null);
      setReloadKey((current) => current + 1);
    } catch (caughtError) {
      toast.error(getErrorMessage(caughtError));
    } finally {
      setArchiveBusy(false);
    }
  }, [archiveTarget]);

  const handleSaveEdit = useCallback(async (payload: Record<string, unknown>, authors?: DocumentAuthorSelection[], classification?: DocumentClassificationEditorValue) => {
    if (!editTarget) return;

    setEditBusy(true);

    try {
      if (!editTarget.isCompiled && authors) {
        await linkDocumentAuthors(editTarget.id, authors);
        if (classification) {
          await updateDocumentClassification(editTarget.id, {
            topicIds: classification.topicIds,
            keywords: classification.keywords,
          });
        }
      }
      if (editTarget.isCompiled) {
        await updateCompiledDocumentRecord(editTarget.id, payload);
      } else {
        await updateDocumentMetadata(editTarget.id, payload);
      }
      toast.success(`${editTarget.title} was updated.`);
      setEditTarget(null);
      setReloadKey((current) => current + 1);
    } catch (caughtError) {
      toast.error(getErrorMessage(caughtError));
    } finally {
      setEditBusy(false);
    }
  }, [editTarget]);

  const handleReview = useCallback(async (
    document: DocumentRecord,
    decision: "approved" | "rejected",
    publish = false,
  ) => {
    setReviewBusyId(document.id);
    try {
      await reviewDocument(document.id, document.isCompiled, decision, publish);
      if (publish) await deleteUploadDraft(createAbstractDraftKey(userId, document.isCompiled ? "compiled" : "document", document.id));
      toast.success(
        decision === "rejected"
          ? `${document.title} was rejected.`
          : publish
            ? `${document.title} was approved and published.`
            : `${document.title} was approved as a private record.`,
      );
      setReloadKey((current) => current + 1);
    } catch (caughtError) {
      toast.error(getErrorMessage(caughtError));
    } finally {
      setReviewBusyId(null);
    }
  }, []);

  return (
    <main className="peas-admin-island peas-documents-page">
      <PeasToaster />
      <AdminPageHeader
        eyebrow="Repository catalog"
        title="Documents"
        description="Manage active catalog entries, publication, and review status."
        actions={<a className="peas-ui-button peas-ui-button--default peas-ui-button--size-default" href="/admin/Components/upload_document.html">Upload document</a>}
      />
      <DocumentToolbar
        filter={filter}
        categories={categories}
        totalCount={error ? undefined : totalCount}
        loading={loading}
        onClearFilters={clearFilters}
        onSearchChange={handleSearchChange}
        onSortChange={handleSortChange}
        onStatusChange={handleStatusChange}
        onCategoryChange={handleCategoryChange}
      />

      {loading && documents.length === 0 ? (
        <PeasLoadingState />
      ) : error && documents.length === 0 ? (
        <PeasErrorState message={error} onRetry={() => setReloadKey((current) => current + 1)} />
      ) : documents.length === 0 ? (
        <Reveal>
          <PeasEmptyState
            title={filter.search || filter.category !== "All" || filter.status !== "approved" ? "No matching documents" : "No documents yet"}
            description={filter.search || filter.category !== "All" || filter.status !== "approved" ? "Try a different search or clear one of the active filters." : "Upload a document to start building the repository catalog."}
            action={!filter.search && filter.category === "All" && filter.status === "approved" ? <a className="peas-ui-button peas-ui-button--default peas-ui-button--size-default" href="/admin/Components/upload_document.html">Upload document</a> : <Button variant="outline" onClick={clearFilters}>Clear filters</Button>}
          />
        </Reveal>
      ) : (
        <div className={`peas-document-results${loading ? " is-loading" : ""}`} aria-busy={loading}>
          {error ? <PeasErrorState title="Results may be out of date" message={error} onRetry={() => setReloadKey((current) => current + 1)} /> : null}
          <div className="peas-document-list" aria-label="Document catalog results">
          <AnimatePresence initial={false}>
            {documents.map((document, index) => (
              <Reveal key={`${document.id}-${document.isCompiled ? "compiled" : "single"}`} index={index}>
                <div className={document.reviewStatus === "pending_review" ? "peas-review-queue-item" : undefined}>
                  {document.isCompiled ? (
                    <PeasCompiledDocumentCard
                      document={document}
                      expanded={expandedIds.has(document.id)}
                      childrenDocuments={childrenByParent[document.id] ?? []}
                      loadingChildren={loadingChildren.has(document.id)}
                      onToggleChildren={handleToggleChildren}
                      onPreview={(record, trigger) => { previewTrigger.current = trigger ?? window.document.activeElement as HTMLElement; setPreviewTarget(record); }}
                      onEdit={handleEdit}
                      onEditAbstract={(record, trigger) => { publishedAbstractTrigger.current = trigger; setPublishedAbstractTarget(record); }}
                      onArchive={setArchiveTarget}
                    />
                  ) : (
                    <PeasDocumentCard
                      document={document}
                      onPreview={(record, trigger) => { previewTrigger.current = trigger ?? window.document.activeElement as HTMLElement; setPreviewTarget(record); }}
                      onEdit={handleEdit}
                      onEditAbstract={(record, trigger) => { publishedAbstractTrigger.current = trigger; setPublishedAbstractTarget(record); }}
                      onArchive={setArchiveTarget}
                    />
                  )}
                  {document.reviewStatus === "pending_review" ? (
                    <div className="peas-review-actions">
                      <div><strong>Pending administrator review</strong><span>Resolve required abstracts before publishing. The record remains private while extraction is running.</span></div>
                      <Button size="sm" variant="outline" onClick={(event) => { abstractReviewTrigger.current = event.currentTarget; setAbstractReviewTarget(document); }}>
                        <FileWarning aria-hidden="true" /> Review abstracts
                      </Button>
                      <Button size="sm" variant="outline" disabled={reviewBusyId === document.id} onClick={() => void handleReview(document, "rejected")}>
                        <XCircle aria-hidden="true" /> Reject
                      </Button>
                      <Button size="sm" variant="outline" disabled={reviewBusyId === document.id} onClick={() => void handleReview(document, "approved")}>
                        <CheckCircle2 aria-hidden="true" /> Approve Private
                      </Button>
                      <Button size="sm" disabled={reviewBusyId === document.id} onClick={() => void handleReview(document, "approved", true)}>
                        <CheckCircle2 aria-hidden="true" /> Approve &amp; Publish
                      </Button>
                    </div>
                  ) : null}
                </div>
              </Reveal>
            ))}
          </AnimatePresence>
          </div>
        </div>
      )}

      <PeasPagination
        page={filter.page}
        totalPages={totalPages}
        totalCount={totalCount}
        visibleCount={documents.length}
        label="Documents pagination"
        onPageChange={handlePageChange}
      />

      <ArchiveDocumentDialog
        document={archiveTarget}
        busy={archiveBusy}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
        onConfirm={handleArchive}
      />

      <EditDocumentDialog
        document={editTarget}
        busy={editBusy}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
        onSave={handleSaveEdit}
      />

      <PdfPreviewDialog onCloseAutoFocus={(event) => { event.preventDefault(); previewTrigger.current?.focus(); }} document={previewTarget} onOpenChange={(open) => !open && setPreviewTarget(null)} />

      {publishedAbstractTarget ? <PublishedAbstractEditor
        key={publishedAbstractTarget.id}
        document={publishedAbstractTarget}
        onClose={() => setPublishedAbstractTarget(null)}
        restoreFocus={() => publishedAbstractTrigger.current?.focus()}
        onSaved={() => setReloadKey((current) => current + 1)}
      /> : null}

      <AbstractReviewDialog
        document={abstractReviewTarget}
        onCloseAutoFocus={(event) => { event.preventDefault(); abstractReviewTrigger.current?.focus(); }}
        onOpenChange={(open) => {
          if (!open) setAbstractReviewTarget(null);
        }}
        onResolved={() => setReloadKey((current) => current + 1)}
      />
    </main>
  );
}

function AbstractReviewDialog({
  document,
  onOpenChange,
  onCloseAutoFocus,
  onResolved,
}: {
  document: DocumentRecord | null;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
  onResolved: () => void;
}) {
  const { userId } = useAdminIdentity();
  const [diagnostics, setDiagnostics] = useState<ExtractionDiagnostics | null>(null);
  const draftKey = document ? createAbstractDraftKey(userId, document.isCompiled ? "compiled" : "document", document.id) : null;
  const [items, setItems] = useState<AbstractReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selectedKey, setSelectedKey] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const item = items.find((entry) => `${entry.targetType}:${entry.targetId}` === selectedKey) ?? items[0];
  const key = item ? `${item.targetType}:${item.targetId}` : "";
  const resolved = item?.status === "accepted" || item?.status === "unavailable";
  const draft = item ? resolved ? item.currentAbstract ?? "" : drafts[key] ?? item.currentAbstract ?? cleanAbstractSpacing(item.candidate ?? "") : "";
  const characterCount = Array.from(draft.replace(/\r\n?/gu, "\n").trim()).length;
  const resolvedCount = items.filter((entry) => entry.status === "accepted" || entry.status === "unavailable").length;

  useEffect(() => {
    if (!document) {
      setItems([]);
      setDrafts({});
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    setItems([]);
    setDrafts({});
    setSelectedKey("");
    setDiagnostics(null);
    void Promise.all([
      fetchAbstractReviews(document.isCompiled ? "compiled" : "document", document.id),
      loadUploadDraft<AbstractReviewDraft>(draftKey!),
      fetchExtractionDiagnostics().catch(() => null),
    ])
      .then(([result, saved, readiness]) => {
        if (active) setDiagnostics(readiness);
        if (!active) return;
        setItems(result.items);
        setDrafts(saved?.state.drafts ?? {});
      })
      .catch((error) => { if (active) setLoadError(getErrorMessage(error)); })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [document, draftKey, loadKey]);

  useEffect(() => {
    if (!document || busyKey || !items.some((item) => item.status === "queued" || item.status === "processing")) return;
    let active = true;
    const timer = window.setInterval(() => {
      void Promise.all([fetchAbstractReviews(document.isCompiled ? "compiled" : "document", document.id), fetchExtractionDiagnostics().catch(() => null)])
        .then(([result, readiness]) => { if (active) { setItems(result.items); setDiagnostics(readiness); } })
        .catch(() => undefined);
    }, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [document, busyKey, items.some((item) => item.status === "queued" || item.status === "processing")]);

  function changeDraft(value: string) {
    const state = { drafts: { ...drafts, [key]: value } };
    setDrafts(state.drafts);
    if (draftKey) void saveUploadDraft(draftKey, state, state).catch((error) => toast.error(getErrorMessage(error)));
  }

  async function closeReview(open: boolean) {
    if (open) return onOpenChange(true);
    if (busyKey) return;
    try {
      if (draftKey && !loading && !loadError) await saveUploadDraft(draftKey, { drafts }, { drafts });
      onOpenChange(false);
    } catch (error) { toast.error(`Keep this review open: ${getErrorMessage(error)}`); }
  }

  async function act(item: AbstractReviewItem, action: "accept_candidate" | "save_manual" | "mark_unavailable") {
    const key = `${item.targetType}:${item.targetId}`;
    setBusyKey(key);
    try {
      const updated = await updateAbstractReview(item.targetType === "compiled_foreword" ? "compiled-foreword" : "document", item.targetId, {
        action,
        ...(action === "save_manual" ? { abstract: drafts[key] ?? item.currentAbstract ?? cleanAbstractSpacing(item.candidate ?? "") } : {}),
      });
      setItems((current) => current.map((entry) => entry.targetType === item.targetType && entry.targetId === item.targetId ? updated : entry));
      setDrafts((current) => ({ ...current, [key]: updated.currentAbstract ?? "" }));
      toast.success(action === "mark_unavailable" ? "Abstract marked unavailable." : "Abstract confirmed.");
      onResolved();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setBusyKey(null);
    }
  }

  async function retry(item: AbstractReviewItem) {
    const key = `${item.targetType}:${item.targetId}`;
    setBusyKey(key);
    try {
      await retryAbstractReview(item.targetType === "compiled_foreword" ? "compiled-foreword" : "document", item.targetId);
      setItems((current) => current.map((entry) => entry.targetType === item.targetType && entry.targetId === item.targetId ? { ...entry, status: "queued", candidate: null, errorCode: null } : entry));
      toast.success("Abstract extraction queued again.");
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Dialog open={Boolean(document)} onOpenChange={(open) => void closeReview(open)}>
      {document ? <DialogContent className="peas-abstract-review-dialog" onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>Review abstracts</DialogTitle>
          <DialogDescription>Check the text and make any corrections before confirming. This does not publish the record.</DialogDescription>
        </DialogHeader>
        {items.length > 1 ? <div className="peas-abstract-review-selector">
          <label htmlFor="abstract-review-target">Abstract to review</label>
          <Select value={key} onValueChange={setSelectedKey} disabled={Boolean(busyKey)}>
            <SelectTrigger id="abstract-review-target"><SelectValue /></SelectTrigger>
            <SelectContent>{items.map((entry, index) => <SelectItem key={`${entry.targetType}:${entry.targetId}`} value={`${entry.targetType}:${entry.targetId}`}>{index + 1}. {entry.title} · {formatAbstractStatus(entry.status)}</SelectItem>)}</SelectContent>
          </Select>
          <span role="status">{resolvedCount} of {items.length} resolved</span>
        </div> : null}
        <div className="peas-abstract-review-body" aria-busy={loading}>
          {loading ? <PeasLoadingState /> : loadError ? <PeasErrorState title="Unable to load abstract review" message={loadError} onRetry={() => setLoadKey((current) => current + 1)} /> : !item ? <PeasEmptyState title="No abstracts to review" description="No abstract or foreword was found for this record." /> : <section className="peas-abstract-review-item" key={key}>
              <header className="peas-abstract-review-summary"><div><h3>{item.title}</h3><p>{item.targetType === "compiled_foreword" ? "Collection foreword" : getCategoryMeta(item.documentType).label}</p></div><Badge tone={resolved ? "green" : item.status === "failed" ? "rose" : "gold"}>{formatAbstractStatus(item.status)}</Badge></header>
              <p className="peas-abstract-review-status" role="status">{resolved ? item.status === "accepted" ? "Abstract confirmed. You can close this window and continue the publication review." : "Marked unavailable. This abstract review is resolved." : item.status === "queued" || item.status === "processing" ? "Automatic extraction is running. You can wait here or enter the abstract yourself; confirming your text will use it instead." : item.status === "failed" ? "Automatic extraction failed. Enter the abstract yourself or retry extraction below." : !item.candidate ? "No extracted abstract was found. Enter the text manually, or mark it unavailable if the source has no abstract." : "Review the full abstract below. You can edit the text directly."}</p>
              {!resolved && diagnostics && !diagnostics.extractionReady ? <p className="peas-abstract-review-notice">Automatic extraction is unavailable. Your PDF is saved; you can still enter and confirm an abstract manually.</p> : null}
              {!resolved && item.qualityFlags.length ? <div className="peas-abstract-review-notice"><strong>Check the extracted text</strong><ul>{item.qualityFlags.map((flag) => <li key={flag}>{formatAbstractQualityFlag(flag)}</li>)}</ul></div> : null}
              {item.status !== "unavailable" ? <div className="peas-abstract-review-editor">
                <div className="peas-abstract-review-editor-heading">
                  <label htmlFor="abstract-review-text">{resolved ? "Confirmed abstract" : "Abstract to confirm"}</label>
                  {!resolved && item.candidate && draft !== cleanAbstractSpacing(item.candidate) ? <Button size="sm" variant="ghost" disabled={Boolean(busyKey)} onClick={() => changeDraft(cleanAbstractSpacing(item.candidate!))}>Use extracted text</Button> : null}
                </div>
                <AbstractSourceReview item={item}/><p id="abstract-review-text-help">{resolved ? "This review has been saved." : "Check that the text is complete and matches the source PDF."}</p>
                <Textarea
                  id="abstract-review-text"
                  aria-describedby="abstract-review-text-help abstract-review-count"
                  aria-invalid={characterCount > 10000 || undefined}
                  value={draft}
                  rows={12}
                  readOnly={resolved}
                  disabled={Boolean(busyKey)}
                  placeholder="Enter the complete abstract here…"
                  onChange={(event) => changeDraft(event.currentTarget.value)}
                />
                {!resolved ? <AbstractDraftChecks title={item.title} text={draft} onChange={changeDraft} disabled={Boolean(busyKey)} /> : null}
                <span id="abstract-review-count" className={characterCount > 10000 ? "is-invalid" : undefined}>{characterCount.toLocaleString()} / 10,000 characters{characterCount > 10000 ? " — shorten the text to confirm" : ""}</span>
              </div> : null}
              {item.candidate && !resolved ? <details className="peas-abstract-review-reference"><summary>View original extracted text</summary><p>{item.candidate}</p></details> : null}
              <details className="peas-abstract-review-reference"><summary>Extraction details</summary><dl>
                <div><dt>Source</dt><dd>{{ pdf_text: "Embedded PDF text", ocr: "Scanned PDF (OCR)", manual: "Manual entry", none: "No extracted text" }[item.method]}</dd></div>
                {item.confidence !== null ? <div><dt>Abstract detection confidence</dt><dd>{Math.round(item.confidence * 100)}%</dd></div> : null}
                {item.pageStart ? <div><dt>Location</dt><dd>{item.pageStart === (item.pageEnd ?? item.pageStart) ? `Page ${item.pageStart}` : `Pages ${item.pageStart}–${item.pageEnd}`}</dd></div> : null}
                {item.errorCode ? <div><dt>Issue code</dt><dd>{item.errorCode}</dd></div> : null}
              </dl>{!resolved && ["failed", "needs_review"].includes(item.status) ? <Button variant="outline" disabled={Boolean(busyKey) || !diagnostics?.extractionReady} onClick={() => void retry(item)}><RefreshCw aria-hidden="true" /> Retry extraction</Button> : null}</details>
            </section>}
        </div>
        <DialogFooter className="peas-abstract-review-footer">
          <p>{busyKey ? "Saving your review…" : items.length > 0 && resolvedCount === items.length ? "All abstracts resolved. Close to continue the publication review." : "Close to keep unfinished edits on this browser."}</p>
          <div>
            <Button variant="outline" disabled={Boolean(busyKey)} onClick={() => void closeReview(false)}>Close</Button>
            {item && !loading && !loadError && !resolved ? <>
              <Button variant="ghost" disabled={Boolean(busyKey)} onClick={() => void act(item, "mark_unavailable")}>Mark unavailable</Button>
              <Button disabled={Boolean(busyKey) || !draft.trim() || characterCount > 10000} onClick={() => void act(item, item.status === "needs_review" && draft === cleanAbstractSpacing(item.candidate ?? "") && !item.qualityFlags.includes("candidate_too_long") ? "accept_candidate" : "save_manual")}><CheckCircle2 aria-hidden="true" /> {busyKey ? "Saving…" : "Confirm abstract"}</Button>
            </> : null}
          </div>
        </DialogFooter>
      </DialogContent> : null}
    </Dialog>
  );
}

function formatAbstractStatus(status: AbstractReviewItem["status"]): string {
  return { queued: "Waiting for extraction", processing: "Extracting text", needs_review: "Needs review", accepted: "Confirmed", unavailable: "Unavailable", failed: "Extraction failed" }[status];
}

function formatAbstractQualityFlag(flag: string): string {
  const messages: Record<string, string> = {
    non_text_characters_removed: "Some non-text characters were removed. Check for missing words or symbols.",
    garbled_text: "Some text may be unreadable. Compare it with the PDF.",
    table_of_contents_pattern: "The text may include a table of contents.",
    repeated_header_or_footer: "Repeated headers or footers may be included.",
    candidate_too_long: "The extracted text may be too long. Keep only the abstract.",
    abstract_not_found: "No reliable abstract was found in the PDF.",
  };
  return messages[flag] ?? flag.replace(/_/gu, " ");
}

function ArchiveDocumentDialog({
  document,
  busy,
  onOpenChange,
  onConfirm,
}: {
  document: DocumentRecord | null;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={Boolean(document)} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="peas-alert-icon">
            <Archive aria-hidden="true" />
          </div>
          <AlertDialogTitle>Archive {document?.isCompiled ? "compiled document" : "document"}?</AlertDialogTitle>
          <AlertDialogDescription>
            {document ? (
              <>
                <strong>{document.title}</strong> will be moved to Archive Documents. You can restore it later.
              </>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="peas-ui-button--destructive"
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              void onConfirm();
            }}
          >
            {busy ? "Archiving..." : "Archive"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function EditDocumentDialog({
  document,
  busy,
  onOpenChange,
  onSave,
}: {
  document: DocumentRecord | null;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (payload: Record<string, unknown>, authors?: DocumentAuthorSelection[], classification?: DocumentClassificationEditorValue) => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [publicationDate, setPublicationDate] = useState("");
  const [datePrecision, setDatePrecision] = useState<PublicationDatePrecision>("legacy");
  const [category, setCategory] = useState<DocumentCategory>("THESIS");
  const [startYear, setStartYear] = useState("");
  const [endYear, setEndYear] = useState("");
  const [volume, setVolume] = useState("");
  const [issue, setIssue] = useState("");
  const [authors, setAuthors] = useState<DocumentAuthorSelection[]>([]);
  const [classification, setClassification] = useState<DocumentClassificationEditorValue>({ topicIds: [], topicNames: [], keywords: [] });
  const [classificationLoading, setClassificationLoading] = useState(false);
  const [classificationLoaded, setClassificationLoaded] = useState(false);
  const [authorDirectory, setAuthorDirectory] = useState<AuthorRecord[]>([]);
  const [authorDirectoryLoading, setAuthorDirectoryLoading] = useState(false);
  const [authorDirectoryError, setAuthorDirectoryError] = useState<"unauthorized" | "forbidden" | "unavailable" | null>(null);
  const [authorDirectoryAttempt, setAuthorDirectoryAttempt] = useState(0);
  const initialValuesRef = useRef("");

  useEffect(() => {
    if (!document) {
      initialValuesRef.current = "";
      setClassificationLoading(false);
      return;
    }

    const documentClassification = document.classification;
    const nextClassification: DocumentClassificationEditorValue = {
      topicIds: documentClassification?.topics.map((item) => item.id).filter((id) => id > 0) ?? [],
      topicNames: documentClassification?.topics.map((item) => item.name).filter(Boolean) ?? [],
      keywords: documentClassification?.keywords.map((item) => item.name).filter(Boolean) ?? [],
    };

    const nextValues = {
      title: document.title,
      description: document.description ?? "",
      publicationDate: document.publicationDate ? new Date(document.publicationDate).toISOString().slice(0, 10) : "",
      datePrecision: document.datePrecision ?? "legacy",
      category: document.category === "All" ? "THESIS" : document.category,
      authors: document.authors
        .map((author) => ({
          id: author.id,
          fullName: author.full_name ?? author.name ?? "",
          source: "existing" as const,
        }))
        .filter((author) => author.fullName.trim()),
      classification: nextClassification,
      startYear: document.startYear ? String(document.startYear) : "",
      endYear: document.endYear ? String(document.endYear) : "",
      volume: document.volume ? String(document.volume) : "",
      issue: document.issue ? String(document.issue) : "",
    };

    setTitle(nextValues.title);
    setDescription(nextValues.description);
    setPublicationDate(nextValues.publicationDate);
    setDatePrecision(nextValues.datePrecision);
    setCategory(nextValues.category);
    setAuthors(nextValues.authors);
    setClassification(nextValues.classification);
    setStartYear(nextValues.startYear);
    setEndYear(nextValues.endYear);
    setVolume(nextValues.volume);
    setIssue(nextValues.issue);
    initialValuesRef.current = JSON.stringify(nextValues);

    let active = true;
    setClassificationLoaded(false);
    if (!document.isCompiled) {
      setClassificationLoading(true);
      void fetchDocumentClassification(document.id)
        .then((detail) => {
          if (!active) return;
          const raw = detail.classification;
          const loadedClassification: DocumentClassificationEditorValue = {
            topicIds: raw.topics.map((item) => item.id),
            topicNames: raw.topics.map((item) => item.name),
            keywords: raw.keywords.map((item) => item.name),
          };
          setClassification(loadedClassification);
          setClassificationLoaded(true);
          initialValuesRef.current = JSON.stringify({ ...nextValues, classification: loadedClassification });
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setClassificationLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [document]);

  useEffect(() => {
    if (!document || document.isCompiled) {
      setAuthorDirectory([]);
      setAuthorDirectoryLoading(false);
      setAuthorDirectoryError(null);
      return;
    }

    let active = true;
    setAuthorDirectory([]);
    setAuthorDirectoryLoading(true);
    setAuthorDirectoryError(null);
    void fetchAuthors()
      .then((nextAuthors) => {
        if (active) setAuthorDirectory(nextAuthors);
      })
      .catch((caughtError) => {
        if (active) setAuthorDirectoryError(caughtError instanceof ApiError && caughtError.status === 401
          ? "unauthorized"
          : caughtError instanceof ApiError && caughtError.status === 403 ? "forbidden" : "unavailable");
      })
      .finally(() => {
        if (active) setAuthorDirectoryLoading(false);
      });

    return () => {
      active = false;
    };
  }, [document, authorDirectoryAttempt]);

  const isCompiled = Boolean(document?.isCompiled);
  const authorSessionInvalid = authorDirectoryError === "unauthorized" || authorDirectoryError === "forbidden";
  const authorAccessPending = !isCompiled && (authorDirectoryLoading || authorSessionInvalid);
  const currentValues = JSON.stringify({ title, description, publicationDate, datePrecision, category, authors, classification, startYear, endYear, volume, issue });
  const isDirty = Boolean(document) && initialValuesRef.current !== currentValues;

  const handleOpenChange = (open: boolean) => {
    if (open) {
      onOpenChange(true);
      return;
    }

    if (!isDirty || window.confirm("Discard your unsaved document changes?")) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={Boolean(document)} onOpenChange={handleOpenChange}>
      <DialogContent className="peas-document-edit-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{isCompiled ? "Edit Compiled Document" : "Edit Document"}</DialogTitle>
        </DialogHeader>

        <form
          className="peas-document-edit-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!document || !isDirty || authorAccessPending) return;

            if (isCompiled) {
              onSave({
                category,
                start_year: numericOrNull(startYear),
                end_year: numericOrNull(endYear),
                volume: numericOrNull(volume),
                issue_number: numericOrNull(issue),
              });
              return;
            }

            onSave({
              title: title.trim(),
              description: description.trim(),
              publication_date: publicationDate || null,
              publication_date_precision: datePrecision,
              document_type: category,
            }, authors, classificationLoaded ? classification : undefined);
          }}
        >
          <div className="peas-document-edit-form__body">
            {isCompiled ? (
              <div className="peas-form-grid peas-form-grid--two">
                <label className="peas-field">
                  <span>Collection</span>
                  <Select value={category} onValueChange={(value) => setCategory(value as DocumentCategory)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CATEGORY_ORDER.filter((item) => item !== "All").map((item) => (
                        <SelectItem value={item} key={item}>
                          {getCategoryMeta(item).label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="peas-field">
                  <span>Volume</span>
                  <Input value={volume} onChange={(event) => setVolume(event.currentTarget.value)} inputMode="numeric" />
                </label>
                <label className="peas-field">
                  <span>Start Year</span>
                  <Input value={startYear} onChange={(event) => setStartYear(event.currentTarget.value)} inputMode="numeric" />
                </label>
                <label className="peas-field">
                  <span>End Year</span>
                  <Input value={endYear} onChange={(event) => setEndYear(event.currentTarget.value)} inputMode="numeric" />
                </label>
                <label className="peas-field">
                  <span>Issue Number</span>
                  <Input value={issue} onChange={(event) => setIssue(event.currentTarget.value)} inputMode="numeric" />
                </label>
              </div>
            ) : (
              <>
                <section className="peas-document-edit-form__section" aria-labelledby="edit-document-details">
                  <h3 id="edit-document-details">Document details</h3>
                  <div className="peas-field">
                    <label htmlFor="edit-document-title">Title</label>
                    <Textarea
                      id="edit-document-title"
                      className="peas-document-edit-form__title"
                      rows={2}
                      value={title}
                      onChange={(event) => setTitle(event.currentTarget.value.replace(/[\r\n]+/gu, " "))}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
                      }}
                      required
                    />
                  </div>
                  <div className="peas-field">
                    <span>Authors</span>
                    {authorDirectoryLoading ? <InlineSkeleton width="10em" label="Loading the author directory…" /> : null}
                    <DocumentAuthorPicker
                      id="edit-document-authors"
                      authors={authorDirectory}
                      value={authors}
                      disabled={busy || authorDirectoryLoading || Boolean(authorDirectoryError)}
                      onAuthorCreated={(author) => setAuthorDirectory((current) => current.some((item) => String(item.id) === String(author.id)) ? current : [...current, author])}
                      onChange={setAuthors}
                    />
                    {authorDirectoryError ? <>
                      <small className="peas-document-author-picker__status is-error" role="alert">
                        {authorSessionInvalid
                          ? `${authorDirectoryError === "unauthorized" ? "Your administrator session could not be verified." : "Administrator access is required to load authors."} Sign in in a new tab, then retry here. Your edits will stay in this dialog.`
                          : "The author directory could not be loaded. Retry to select authors. Existing author names can still be saved."}
                      </small>
                      <div className="peas-document-edit-form__author-recovery">
                        {authorSessionInvalid ? <a className="peas-ui-button peas-ui-button--secondary peas-ui-button--size-sm" href="/log-in.html" target="_blank" rel="noopener noreferrer">Sign in in a new tab</a> : null}
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => {
                          setAuthorDirectoryLoading(true);
                          setAuthorDirectoryAttempt((attempt) => attempt + 1);
                        }}><RefreshCw aria-hidden="true" /> Retry author list</Button>
                      </div>
                    </> : null}
                    {!authors.length ? <small className="peas-document-author-picker__status is-error">Select at least one author.</small> : null}
                  </div>
                  <div className="peas-form-grid peas-form-grid--three">
                    <label className="peas-field">
                      <span>Collection</span>
                      <Select value={category} onValueChange={(value) => setCategory(value as DocumentCategory)}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {CATEGORY_ORDER.filter((item) => item !== "All").map((item) => (
                            <SelectItem value={item} key={item}>
                              {getCategoryMeta(item).label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </label>
                    <label className="peas-field">
                      <span>Date format</span>
                      <Select value={datePrecision} onValueChange={(value) => {
                        const precision = value as PublicationDatePrecision;
                        setDatePrecision(precision);
                        if (publicationDate && precision === "year") setPublicationDate(`${publicationDate.slice(0, 4)}-01-01`);
                        if (publicationDate && precision === "month") setPublicationDate(`${publicationDate.slice(0, 7)}-01`);
                      }}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="year">Year only</SelectItem>
                          <SelectItem value="month">Month and year</SelectItem>
                          <SelectItem value="day">Exact date</SelectItem>
                          <SelectItem value="legacy">Unknown precision</SelectItem>
                        </SelectContent>
                      </Select>
                    </label>
                    <label className="peas-field">
                      <span>Publication date</span>
                      <Input
                        type={datePrecision === "month" ? "month" : datePrecision === "year" ? "text" : "date"}
                        inputMode={datePrecision === "year" ? "numeric" : undefined}
                        placeholder={datePrecision === "year" ? "YYYY" : datePrecision === "month" ? "YYYY-MM" : undefined}
                        value={datePrecision === "month" ? publicationDate.slice(0, 7) : datePrecision === "year" ? publicationDate.slice(0, 4) : publicationDate}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setPublicationDate(!value ? "" : datePrecision === "year" ? `${value}-01-01` : datePrecision === "month" ? `${value}-01` : value);
                        }}
                      />
                    </label>
                  </div>
                  <div className="peas-field">
                    <label htmlFor="edit-document-description">Description</label>
                    <Textarea id="edit-document-description" value={description} onChange={(event) => setDescription(event.currentTarget.value)} rows={3} />
                  </div>
                </section>
                <section className="peas-document-edit-form__section" aria-labelledby="edit-document-classification-heading">
                  <h3 id="edit-document-classification-heading">Classification</h3>
                  {classificationLoading ? (
                    <LoadingRows label="Loading classification…" rows={2} />
                  ) : classificationLoaded ? (
                    <DocumentClassificationEditor value={classification} disabled={busy} idPrefix="edit-document-classification" onChange={setClassification} />
                  ) : (
                    <small className="peas-document-author-picker__status" role="status">Classification could not be loaded. Existing topics and keywords will be kept.</small>
                  )}
                </section>
              </>
            )}
          </div>

          <DialogFooter className="peas-document-edit-form__footer">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !isDirty || authorAccessPending || (!isCompiled && (!title.trim() || !authors.length))}>
              <Save aria-hidden="true" />
              {busy ? "Saving..." : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PdfPreviewDialog(props: { document: DocumentRecord | null; onOpenChange: (open: boolean) => void; onCloseAutoFocus: (event: Event) => void }) {
  return props.document?.isCompiled
    ? <CompiledWorkPreviewDialog key={props.document.id} document={props.document} onCloseAutoFocus={props.onCloseAutoFocus} onOpenChange={props.onOpenChange} />
    : <SingularWorkPreviewDialog {...props} />;
}

function SingularWorkPreviewDialog({
  document,
  onOpenChange,
  onCloseAutoFocus,
}: {
  document: DocumentRecord | null;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [frameKey, setFrameKey] = useState(0);

  useEffect(() => {
    setFailed(false);
    setNotFound(false);
    setFrameKey((current) => current + 1);
  }, [document]);

  return (
    <Dialog open={Boolean(document)} onOpenChange={onOpenChange}>
      {document ? <DialogContent hideClose onCloseAutoFocus={onCloseAutoFocus} className="peas-pdf-dialog">
        <DialogHeader className="peas-pdf-dialog__header">
          <div>
            <DialogTitle>{document?.title ?? "Document preview"}</DialogTitle>
            <DialogDescription>
              {document ? `${document.authorsText} · ${formatPublicationDate(document.publicationDate, document.datePrecision)}` : "PDF preview from the current document record."}
            </DialogDescription>
          </div>
          <div className="peas-pdf-dialog__actions">
            <a className="peas-ui-button peas-ui-button--outline peas-ui-button--size-sm" href={`/api/documents/${document.id}/download?disposition=inline`} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" /> Open in new tab</a>
            <DialogClose className="peas-ui-dialog-close" aria-label="Close dialog"><X aria-hidden="true" /></DialogClose>
          </div>
        </DialogHeader>
        {document?<RecordUploadReviewLink documentId={document.id}/>:null}
        {document ? (
          failed ? (
            notFound ? <PdfNotFoundState /> :
            <div className="peas-pdf-dialog__fallback" role="alert">
              <FileWarning aria-hidden="true" />
              <div><strong>Preview unavailable</strong><span>We could not load this PDF preview.</span><Button variant="outline" size="sm" onClick={() => { setFailed(false); setFrameKey((current) => current + 1); }}><RefreshCw aria-hidden="true" /> Retry</Button></div>
            </div>
          ) : (
            <div className="peas-pdf-dialog__surface">
              <SimplePdfReader
                key={frameKey}
                documentId={document.id}
                title={document.title}
                onLoaded={() => setFailed(false)}
                onError={(missing) => { setFailed(true); setNotFound(missing); }}
              />
            </div>
          )
        ) : (
          <div className="peas-pdf-dialog__fallback">
            <FileWarning aria-hidden="true" />
            No document selected.
          </div>
        )}
      </DialogContent> : null}
    </Dialog>
  );
}

function PdfNotFoundState() {
  return <div className="peas-pdf-not-found" role="alert">
    <div className="peas-pdf-not-found__logos">
      <img src="/Components/images/spud_logo_s.png" alt="St. Paul University Dumaguete seal" />
      <img src="/Components/images/peas.png" alt="Office of Research and Publications logo" />
    </div>
    <p className="peas-pdf-not-found__eyebrow">HTTP 404 · PAGE NOT FOUND</p>
    <h2>There is no record at this address.</h2>
    <p className="peas-pdf-not-found__description">The PDF may have moved, the file may be missing, or the address may contain a typo.</p>
    <div className="peas-pdf-not-found__actions">
      <a href="/pages/searchResultsPage.html"><Search aria-hidden="true" /> Search the repository</a>
      <a href="/index.html"><Home aria-hidden="true" /> Return home</a>
    </div>
    <p className="peas-pdf-not-found__hint">If this keeps happening, contact the Office of Research &amp; Publications.</p>
  </div>;
}

function SimplePdfReader({ documentId, title, onLoaded, onError }: { documentId: number; title: string; onLoaded: () => void; onError: (notFound: boolean) => void }) {
  const readerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const url = `/api/documents/${documentId}/download?disposition=inline`;
  const { pauseOnBusy, busyPanel, retryAt } = usePdfRecovery(url);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const renderTaskRef = useRef<{ cancel: () => void; promise: Promise<unknown> } | null>(null);
  const onLoadedRef = useRef(onLoaded);
  const onErrorRef = useRef(onError);
  onLoadedRef.current = onLoaded;
  onErrorRef.current = onError;

  useEffect(() => { setPage(1); setZoom(1); }, [documentId]);
  useEffect(() => {
    let active = true;
    setPdf(null);
    if (retryAt) return;
    const loading = getDocument({ url, withCredentials: true, disableAutoFetch: true, disableStream: true, rangeChunkSize: 65536 });
    loading.promise
      .then((loaded) => { if (active) { setPdf(loaded); onLoadedRef.current(); } })
      .catch((error: unknown) => { if (active && !pauseOnBusy(error)) onErrorRef.current(error instanceof Error && ("status" in error ? Number((error as { status?: unknown }).status) === 404 : /404|not found/iu.test(error.message))); });
    return () => { active = false; renderTaskRef.current?.cancel(); void loading.destroy(); };
  }, [url, retryAt]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !pdf) return;
    let active = true;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      pdf.getPage(page).then((pdfPage) => {
        if (!active) return;
        const viewport = pdfPage.getViewport({ scale: 1 });
        setFitScale(Math.min(width / viewport.width, height / viewport.height));
      }).catch(() => undefined);
    });
    observer.observe(stage);
    return () => { active = false; observer.disconnect(); };
  }, [page, pdf]);

  useEffect(() => {
    if (!pdf || !canvasRef.current) return;
    let active = true;
    const render = async () => {
      const previousTask = renderTaskRef.current;
      if (previousTask) {
        previousTask.cancel();
        try { await previousTask.promise; } catch { /* cancellation is expected */ }
        if (!active) return;
      }
      const canvas = canvasRef.current;
      if (!canvas || !active) return;
      const pdfPage = await pdf.getPage(page);
      if (!active || !canvasRef.current) return;
      const viewport = pdfPage.getViewport({ scale: fitScale * zoom });
      const context = canvas.getContext("2d");
      if (!context) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const task = pdfPage.render({ canvas, canvasContext: context, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
      renderTaskRef.current = task;
      try { await task.promise; }
      finally { if (renderTaskRef.current === task) renderTaskRef.current = null; }
    };
    void render().catch((error) => { if (active) pauseOnBusy(error); });
    return () => {
      active = false;
      renderTaskRef.current?.cancel();
    };
  }, [fitScale, page, pdf, zoom]);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === readerRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await readerRef.current?.requestFullscreen();
  };
  const total = pdf?.numPages ?? 0;
  const actualZoom = fitScale * zoom;
  return <div ref={readerRef} className="peas-simple-pdf-reader" aria-label={`PDF reader for ${title}`}>
    <div className="peas-simple-pdf-reader__toolbar" role="toolbar" aria-label="PDF reader controls">
      <button type="button" aria-label="Previous page" disabled={!pdf || page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft aria-hidden="true" /></button>
      <label><span className="peas-visually-hidden">Page number</span><input aria-label="Page number" disabled={!pdf} type="number" min={1} max={total || 1} value={page} onChange={(event) => setPage(Math.min(total || 1, Math.max(1, Number(event.currentTarget.value) || 1)))} /><span>of {total || "—"}</span></label>
      <button type="button" aria-label="Next page" disabled={!pdf || page >= total} onClick={() => setPage((value) => Math.min(total, value + 1))}><ChevronRight aria-hidden="true" /></button>
      <span className="peas-simple-pdf-reader__divider" aria-hidden="true" />
      <button type="button" aria-label="Zoom out" disabled={zoom <= 0.7} onClick={() => setZoom((value) => Math.max(0.7, value - 0.1))}><Minus aria-hidden="true" /></button>
      <output aria-label="Zoom level">{Math.round(actualZoom * 100)}%</output>
      <button type="button" aria-label="Zoom in" disabled={zoom >= 2} onClick={() => setZoom((value) => Math.min(2, value + 0.1))}><Plus aria-hidden="true" /></button>
      <button type="button" aria-label="Fit page" aria-pressed={zoom === 1} onClick={() => setZoom(1)}>Fit</button>
      <button type="button" aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</button>
    </div>
    <div ref={stageRef} className="peas-simple-pdf-reader__stage">
      {busyPanel ?? (pdf ? <div className="peas-pdf-page"><canvas ref={canvasRef} /></div> : <PdfPageLoading />)}
    </div>
  </div>;
}



function numericOrNull(value: string) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && value.trim() ? numberValue : null;
}

function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedValue(value), delayMs);
    return () => window.clearTimeout(timeout);
  }, [delayMs, value]);

  return debouncedValue;
}

function readDocumentFilter(): DocumentFilterState {
  if (typeof window === "undefined") return { ...DEFAULT_DOCUMENT_FILTER };

  const params = new URLSearchParams(window.location.search);
  const category = params.get("category");
  const status = params.get("status");
  const sort = params.get("sort");

  return {
    ...DEFAULT_DOCUMENT_FILTER,
    search: params.get("search") ?? "",
    category: category === "THESIS" || category === "DISSERTATION" || category === "CONFLUENCE" || category === "SYNERGY" ? category : "All",
    status: status === "all" || status === "approved" || status === "pending_review" || status === "rejected" ? status : "approved",
    sort: sort === "earliest" ? "earliest" : "latest",
    page: Math.max(1, Number(params.get("page") ?? "1") || 1),
  };
}
