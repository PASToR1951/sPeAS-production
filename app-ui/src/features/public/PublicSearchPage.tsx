import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileSearch } from "lucide-react";
import { PeasPagination } from "../../components/data-display/PeasPagination";
import { PeasErrorState } from "../../components/feedback/PeasStates";
import { PublicDocumentResultCard } from "../../components/public/PublicDocumentResultCard";
import { PublicPageShell } from "../../components/public/PublicPageShell";
import { PublicSearchCombobox } from "../../components/public/PublicSearchCombobox";
import { usePublicSession } from "../../components/public/PublicSessionProvider";
import { InlineSkeleton, Skeleton } from "../../components/ui/skeleton";
import { Button } from "../../components/ui/button";
import { fetchAvailablePublicationYears, fetchCategories, fetchDocuments } from "../../lib/api/documents";
import { ApiError, getErrorMessage } from "../../lib/api/http";
import { useRetryBlocked } from "../../lib/useRetryBlocked";
import type { CategoryCount, DocumentsPageResult } from "../../lib/api/types";
import { CATEGORY_ORDER, getCategoryMeta, normalizeCategory, type DocumentCategory } from "../../lib/constants/categories";
import { fetchPublicStats, fetchPublicTopic } from "../../lib/api/public";
import { consumePendingSearch, markPendingSearch, recordSearchEvent } from "../../lib/api/search";

const PAGE_SIZE = 8;

export function PublicSearchPage() {
  const initial = useMemo(() => readSearchParams(), []);
  const { session } = usePublicSession();
  const [draftQuery, setQuery] = useState<string | null>(null);
  const [submittedQuery, setSubmittedQuery] = useState(initial.query);
  const [queryMode, setQueryMode] = useState<"search" | "keyword">(initial.mode);
  const [topicFilter, setTopicFilter] = useState(initial.topic);
  const [yearFilter, setYearFilter] = useState(initial.year);
  const [category, setCategory] = useState<DocumentCategory>(initial.category);
  const [sort, setSort] = useState<"latest" | "earliest">(initial.sort);
  const [page, setPage] = useState(initial.page);
  const [categories, setCategories] = useState<CategoryCount[] | null>();
  const [authorCount, setAuthorCount] = useState<number | null>();
  const [publicationYears, setPublicationYears] = useState<string[] | null>(null);
  const [topicName, setTopicName] = useState("");
  const [result, setResult] = useState<DocumentsPageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [retryAt, setRetryAt] = useState<number>();
  const retryBlocked = useRetryBlocked(retryAt);
  const activeRequest = useRef<AbortController | null>(null);
  const resultsSection = useRef<HTMLElement>(null);
  const resultsTitle = useRef<HTMLHeadingElement>(null);
  const scrollAfterPagination = useRef(false);
  const keywordName = result?.keywordName ?? (/^\d+$/u.test(submittedQuery) ? "" : submittedQuery);
  const query = draftQuery ?? (queryMode === "keyword" ? keywordName : submittedQuery);

  const loadResults = useCallback(() => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setError("");
    updateSearchUrl({ query: submittedQuery, mode: queryMode, topic: topicFilter, year: yearFilter, category, sort, page });

    const search = () => fetchDocuments({
      page,
      size: PAGE_SIZE,
      sort,
      category,
      search: queryMode === "search" ? submittedQuery : undefined,
      suggestSpelling: queryMode === "search",
      contextualSearch: queryMode === "search",
      keyword: queryMode === "keyword" ? submittedQuery : undefined,
      topic: topicFilter || undefined,
      year: yearFilter || undefined,
    }, controller.signal);
    setRetrying(false);
    setRetryAt(undefined);
    search()
      .catch((reason) => {
        // Only this public catalog GET is safe to replay. Long waits and
        // second failures always require an explicit action.
        if (controller.signal.aborted || !(reason instanceof ApiError) || !reason.retryAt) throw reason;
        const delay = Math.max(0, reason.retryAt - Date.now());
        if (delay > 30_000) throw reason;
        setRetrying(true);
        return new Promise<DocumentsPageResult>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            if (controller.signal.aborted || document.hidden) return reject(reason);
            setRetrying(false);
            resolve(search());
          }, delay + Math.floor(Math.random() * 1000));
          controller.signal.addEventListener("abort", () => {
            window.clearTimeout(timer);
            reject(reason);
          }, { once: true });
        });
      })
      .then((nextResult) => {
        if (controller.signal.aborted) return;
        setResult(nextResult);
        if (nextResult.currentPage !== page) setPage(nextResult.currentPage);
      })
      .catch((searchError) => {
        if (controller.signal.aborted) return;
        if (searchError instanceof ApiError && searchError.retryAt) {
          setRetryAt(searchError.retryAt);
          setError("The archive is temporarily busy. Your search and filters are still here.");
        } else {
          setError(getErrorMessage(searchError));
        }
        setResult(null);
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        activeRequest.current = null;
        setRetrying(false);
        setLoading(false);
      });
  }, [category, page, queryMode, sort, submittedQuery, topicFilter, yearFilter]);

  useEffect(() => {
    let mounted = true;
    void fetchCategories().then((payload) => {
      if (mounted) setCategories(payload);
    }).catch(() => { if (mounted) setCategories(null); });
    void fetchAvailablePublicationYears().then((years) => {
      if (mounted) setPublicationYears(years);
    }).catch(() => { if (mounted) setPublicationYears([]); });
    void fetchPublicStats().then((stats) => {
      if (mounted) setAuthorCount(stats.totalAuthors);
    }).catch(() => { if (mounted) setAuthorCount(null); });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    loadResults();
    return () => activeRequest.current?.abort();
  }, [loadResults]);

  useLayoutEffect(() => {
    if (loading || !scrollAfterPagination.current) return;
    if (error) {
      scrollAfterPagination.current = false;
      resultsSection.current?.style.removeProperty("padding-block-end");
      return;
    }
    scrollAfterPagination.current = false;
    const section = resultsSection.current;
    const title = resultsTitle.current;
    if (!section || !title) return;

    title.focus({ preventScroll: true });
    const viewport = document.documentElement;
    const reservedHeight = parseFloat(section.style.paddingBlockEnd) || 0;
    const offset = parseFloat(getComputedStyle(title).scrollMarginBlockStart);
    const maxScroll = viewport.scrollHeight - viewport.clientHeight - reservedHeight;
    const top = Math.max(0, Math.min(maxScroll, window.scrollY + title.getBoundingClientRect().top - offset));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduceMotion || Math.abs(window.scrollY - top) < 1) {
      section.style.removeProperty("padding-block-end");
      window.scrollTo({ top, behavior: "instant" });
      return;
    }

    const releaseSpace = () => {
      window.clearTimeout(fallback);
      document.removeEventListener("scrollend", releaseSpace);
      if (!scrollAfterPagination.current) section.style.removeProperty("padding-block-end");
    };
    const fallback = window.setTimeout(releaseSpace, 1500);
    document.addEventListener("scrollend", releaseSpace);
    window.scrollTo({ top, behavior: "smooth" });
    return releaseSpace;
  }, [loading, error]);

  useEffect(() => {
    const refreshVisibleCatalog = () => {
      if (document.visibilityState !== "visible" || activeRequest.current || error) return;
      void loadResults();
      void fetchCategories().then(setCategories).catch(() => undefined);
      void fetchAvailablePublicationYears().then(setPublicationYears).catch(() => undefined);
      void fetchPublicStats().then((stats) => setAuthorCount(stats.totalAuthors)).catch(() => undefined);
    };

    window.addEventListener("focus", refreshVisibleCatalog);
    document.addEventListener("visibilitychange", refreshVisibleCatalog);
    return () => {
      window.removeEventListener("focus", refreshVisibleCatalog);
      document.removeEventListener("visibilitychange", refreshVisibleCatalog);
    };
  }, [loadResults, error]);

  useEffect(() => {
    const topicId = Number(topicFilter);
    if (!topicFilter || !Number.isSafeInteger(topicId) || topicId <= 0) {
      setTopicName("");
      return;
    }
    let mounted = true;
    setTopicName("");
    fetchPublicTopic(topicId).then((topic) => {
      if (mounted) setTopicName(topic.name);
    }).catch(() => {
      if (mounted) setTopicName("");
    });
    return () => {
      mounted = false;
    };
  }, [topicFilter]);

  useEffect(() => {
    if (loading || error || !result || !submittedQuery) return;
    const pending = consumePendingSearch(submittedQuery);
    if (pending?.source) void recordSearchEvent({ query: submittedQuery, source: pending.source, action: "submit", resultCount: result?.totalCount ?? 0 });
  }, [loading, error, result, submittedQuery]);

  const totalCount = result?.totalCount ?? 0;
  const visibleCount = result?.documents.length ?? 0;
  const firstCategory = result?.documents[0]?.category;
  const showCategoryBadges = category === "All"
    && (result?.documents.some((document) => document.category !== firstCategory) ?? false);
  const paperCount = result?.paperCount ?? 0;
  const issueCount = result?.issueCount ?? 0;
  const resultBreakdown = [
    paperCount > 0 && `${paperCount} ${paperCount === 1 ? "paper" : "papers"}`,
    issueCount > 0 && `${issueCount} ${issueCount === 1 ? "issue" : "issues"}`,
  ].filter(Boolean).join(" · ");
  const spellingSuggestion = queryMode === "search" && query.trim() === submittedQuery ? result?.spellingSuggestion : undefined;
  const hasFilters = Boolean(submittedQuery || topicFilter || yearFilter || category !== "All" || sort !== "latest");
  const resultLabel = submittedQuery
    ? queryMode === "keyword" ? (keywordName ? `Keyword “${keywordName}”` : "Keyword") : `Results for “${submittedQuery}”`
    : topicFilter
        ? topicName ? `Topic “${topicName}”` : "Topic"
      : yearFilter
        ? `Research from ${yearFilter}`
      : category !== "All"
      ? `${getCategoryMeta(category).label} research`
      : "All repository entries";
  const clearFilters = () => {
    setQuery("");
    setSubmittedQuery("");
    setQueryMode("search");
    setTopicFilter("");
    setYearFilter("");
    setCategory("All");
    setSort("latest");
    setPage(1);
  };
  const submitSearch = (value: string) => {
    markPendingSearch(value, "results");
    if (error && page === 1 && queryMode === "search" && submittedQuery === value.trim()) {
      if (!retryBlocked) loadResults();
      return;
    }
    setPage(1);
    setQueryMode("search");
    setSubmittedQuery(value.trim());
  };

  return (
    <PublicPageShell mainClassName="peas-public-search-shell peas-public-search-page">
        <section className="peas-public-search-hero" aria-labelledby="public-search-title">
          <div className="peas-public-search-hero__copy">
            <h1 id="public-search-title">Search the research archive</h1>
            <p>Find theses, dissertations, journals, and institutional publications by title, author, keyword, or collection.</p>
          </div>
          <div className="peas-public-search-hero__summary" aria-live="polite">
            <div>
              <span>
                <strong>{loading ? <InlineSkeleton width="2.2em" label="Loading record count…" /> : result ? totalCount : "—"}</strong>
                <small>{hasFilters ? (totalCount === 1 ? "matching record" : "matching records") : (totalCount === 1 ? "record available" : "records available")}</small>
              </span>
            </div>
            <div>
              <span>
                <strong>{authorCount === undefined ? <InlineSkeleton width="2em" label="Loading author count…" /> : authorCount ?? "—"}</strong>
                <small>{authorCount === 1 ? "author represented" : "authors represented"}</small>
              </span>
            </div>
          </div>
        </section>

        <section className="peas-public-search-panel" aria-label="Search filters">
          <form
            className="peas-public-search-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitSearch(query);
            }}
          >
            <label className="peas-public-search-form__query">
              <span>Search research</span>
              <PublicSearchCombobox
                value={query}
                category={category}
                source="results"
                onChange={(next) => {
                  setQuery(next);
                  if (!next && submittedQuery) { setSubmittedQuery(""); setQueryMode("search"); setPage(1); }
                }}
                onSubmit={() => submitSearch(query)}
                ariaLabel="Search by title, author, keyword, or topic"
                placeholder="Try a title, author, keyword, or topic"
              />
            </label>
            <label>
              <span>Publication year</span>
              {publicationYears === null ? <Skeleton className="peas-year-loading" role="status" aria-label="Loading publication years…" /> : <select aria-label="Filter by publication year" value={yearFilter} onChange={(event) => { setPage(1); setYearFilter(event.currentTarget.value); }}>
                <option value="">Any publication year</option>
                {publicationYears.map((year) => <option value={year} key={year}>{year}</option>)}
              </select>}
            </label>
            <Button type="submit">
              Search
            </Button>
          </form>

          <div className="peas-public-search-collections">
            <div>
              <span id="collection-filter-label">Browse by collection</span>
              {categories ? <small>Counts show the full archive totals for each collection.</small> : null}
            </div>
            <div className="peas-public-search-categories" role="group" aria-labelledby="collection-filter-label">
              {CATEGORY_ORDER.map((item) => {
                const meta = getCategoryMeta(item);
                const count = !categories ? null : item === "All"
                  ? categories.reduce((sum, row) => sum + row.count, 0)
                  : categories.find((row) => row.name === item)?.count ?? 0;
                return (
                  <button
                    className={`peas-public-search-chip peas-category-tone-${meta.tone}${category === item ? " is-active" : ""}`}
                    type="button"
                    aria-label={count === null ? `Filter by ${meta.label}` : `Filter by ${meta.label}, ${count} ${count === 1 ? "record" : "records"} in the full archive`}
                    aria-pressed={category === item}
                    key={item}
                    onClick={() => {
                      setPage(1);
                      setCategory(item);
                    }}
                  >
                    <span>{meta.label}</span>
                    {categories === undefined ? <InlineSkeleton width="1.5em" /> : count !== null ? <small>{count}</small> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="peas-public-results" ref={resultsSection} aria-labelledby="public-results-title">
          <div className="peas-public-results-head">
            <div>
              <h2 id="public-results-title" ref={resultsTitle} tabIndex={-1}>{resultLabel}</h2>
              <p className="peas-public-results-summary">
                <span role="status">{retrying ? "The archive is busy. Retrying your search once shortly…" : loading ? <InlineSkeleton label="Searching the archive…" width="9em" /> : error ? null : `${totalCount} ${totalCount === 1 ? "record" : "records"} found`}</span>
                {!loading && resultBreakdown ? <><span aria-hidden="true">·</span><span>{resultBreakdown}</span></> : null}
              </p>
              {!loading && totalCount > 0 && result?.spellingSuggestion ? <p role="status">Showing results for “{result.spellingSuggestion}”.</p> : null}
            </div>
            <div className="peas-public-results-actions">
              {hasFilters ? (
                <Button
                  variant="outline"
                  className="peas-public-results-clear"
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              ) : null}
              <label className="peas-public-results-sort">
                <span>Sort results</span>
                <select
                  aria-label="Sort search results"
                  value={sort}
                  onChange={(event) => {
                    setPage(1);
                    setSort(event.currentTarget.value as "latest" | "earliest");
                  }}
                >
                  <option value="latest">Latest to Earliest</option>
                  <option value="earliest">Earliest to Latest</option>
                </select>
              </label>
            </div>
          </div>

          {loading ? (
            <SearchSkeleton />
          ) : error ? (
            <PeasErrorState title="Unable to load search results" message={retryBlocked ? `${error} Please wait before retrying.` : error} onRetry={retryBlocked ? undefined : loadResults} />
          ) : result && result.documents.length > 0 ? (
            <>
              <div className="peas-public-search-results-list">
                {result.documents.map((document) => (
                  <PublicDocumentResultCard
                    document={document}
                    session={session}
                    showDescription
                    variant="search"
                    showCategoryBadge={showCategoryBadges}
                    searchQuery={queryMode === "keyword" ? keywordName : result.spellingSuggestion ?? submittedQuery}
                    matchedKeyword={queryMode === "keyword" ? keywordName : undefined}
                    key={`${document.id}-${document.isCompiled}`}
                  />
                ))}
              </div>
              <PeasPagination
                page={result.currentPage}
                totalPages={result.totalPages}
                totalCount={result.totalCount}
                visibleCount={visibleCount}
                label="Search results pagination"
                onPageChange={(nextPage) => {
                  if (nextPage === page) return;
                  scrollAfterPagination.current = true;
                  const section = resultsSection.current;
                  if (section) {
                    // Preserve the scroll range while the results are replaced.
                    const previousReserve = parseFloat(section.style.paddingBlockEnd) || 0;
                    section.style.paddingBlockEnd = `${section.offsetHeight - previousReserve}px`;
                  }
                  setLoading(true);
                  setPage(nextPage);
                }}
              />
            </>
          ) : (
            <div className="peas-public-search-empty">
              <FileSearch aria-hidden="true" />
              <h3>No documents found</h3>
              {spellingSuggestion ? (
                <Button type="button" onClick={() => {
                  setQuery(spellingSuggestion);
                  submitSearch(spellingSuggestion);
                  requestAnimationFrame(() => resultsTitle.current?.focus());
                }}>Did you mean “{spellingSuggestion}”?</Button>
              ) : <p>Try a broader keyword, remove the collection filter, or browse all repository entries.</p>}
              {hasFilters ? <Button variant="outline" onClick={clearFilters}>Clear all filters</Button> : null}
            </div>
          )}
        </section>
    </PublicPageShell>
  );
}

function SearchSkeleton() {
  return (
    <div className="peas-public-search-results-list" aria-label="Loading search results">
      {Array.from({ length: 4 }).map((_, index) => (
        <div className="peas-public-search-skeleton" key={index}>
          <div className="peas-public-search-skeleton__copy">
            <Skeleton className="peas-public-search-skeleton__label" />
            <Skeleton className="peas-skeleton-line peas-skeleton-line--wide" />
            <Skeleton className="peas-skeleton-line" />
          </div>
          <Skeleton className="peas-public-search-skeleton__action" />
        </div>
      ))}
    </div>
  );
}

function readSearchParams() {
  const params = new URLSearchParams(window.location.search);
  const keyword = params.get("keyword") ?? "";
  const query = (params.get("q") || keyword).trim();
  const mode: "search" | "keyword" = keyword && !params.get("q") ? "keyword" : "search";
  const topic = params.get("topic") ?? "";
  const year = /^\d{4}$/u.test(params.get("year") ?? "") ? params.get("year") ?? "" : "";
  const category = normalizeCategory(params.get("category"));
  const sort: "latest" | "earliest" = params.get("sort") === "earliest" ? "earliest" : "latest";
  const requestedPage = Number(params.get("page"));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  return { query, category, sort, page, mode, topic, year };
}

function updateSearchUrl({
  query,
  mode,
  topic,
  year,
  category,
  sort,
  page,
}: {
  query: string;
  mode: "search" | "keyword";
  topic: string;
  year: string;
  category: DocumentCategory;
  sort: "latest" | "earliest";
  page: number;
}) {
  const params = new URLSearchParams();
  if (query.trim()) params.set(mode === "keyword" ? "keyword" : "q", query.trim());
  if (topic.trim()) params.set("topic", topic.trim());
  if (/^\d{4}$/u.test(year.trim())) params.set("year", year.trim());
  if (category !== "All") params.set("category", category);
  if (sort !== "latest") params.set("sort", sort);
  if (page > 1) params.set("page", String(page));
  const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
  window.history.replaceState(null, "", nextUrl);
}
