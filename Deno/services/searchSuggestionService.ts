import { pool } from "../config/db.ts";
import { getNewsArticlePath } from "../../shared/newsArticlePaths.ts";
import { foldedSearchColumn, foldSearchText, publicSearchDescription } from "./catalogSearchText.ts";
import { fetchDocuments } from "./documentService.ts";

export type SuggestionType = "work" | "news" | "author" | "topic" | "keyword";
export interface SearchSuggestion {
  key: string;
  type: SuggestionType;
  label: string;
  description: string;
  href: string;
  historical?: boolean;
}

const CATEGORIES = new Set(["All", "THESIS", "DISSERTATION", "CONFLUENCE", "SYNERGY"]);

export function normalizeSuggestionQuery(value: unknown): string {
  return String(value ?? "").normalize("NFKC").trim().replace(/[\s]+/gu, " ");
}

export function validateSuggestionInput(query: string, category: string) {
  if (query.length < 2 || query.length > 160) throw new SuggestionValidationError("Search text must be between 2 and 160 characters.");
  if (!CATEGORIES.has(category)) throw new SuggestionValidationError("Invalid document category.");
}

export class SuggestionValidationError extends Error {}

function categoryClause(column: string, category: string, startIndex: number) {
  return category === "All" ? { sql: "", params: [] as unknown[] } : { sql: `AND ${column}::TEXT = $${startIndex}`, params: [category] };
}

function matchRank(column: string) {
  const folded = foldedSearchColumn(column);
  return `CASE WHEN STRPOS(${folded}, $1) = 1 THEN 0 WHEN STRPOS(${folded}, ' ' || $1) > 0 THEN 1 ELSE 2 END`;
}

function matchesSearch(column: string) {
  return `STRPOS(${foldedSearchColumn(column)}, NULLIF($1, '')) > 0`;
}

function publicWorksLabel(count: unknown) {
  const total = Number(count ?? 0);
  return `${total} public ${total === 1 ? "work" : "works"}`;
}

export async function getSearchSuggestions(query: string, category = "All", limit = 8) {
  const normalized = normalizeSuggestionQuery(query);
  validateSuggestionInput(normalized, category);
  const safeLimit = Math.min(Math.max(Number(limit) || 8, 1), 8);
  const term = foldSearchText(normalized);
  let suggestions: Record<SuggestionType, SearchSuggestion[]>;
  const connection = await pool.connect();
  try {
    await connection.queryArray("BEGIN");
    await connection.queryArray("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await connection.queryArray("SET LOCAL statement_timeout = '3000ms'");
    const workCategory = categoryClause("w.category", category, 2);
    const workParams = [term, ...workCategory.params, safeLimit];
    const workRows = await connection.queryObject<Record<string, unknown>>(`
      WITH eligible_works AS (
        SELECT d.id::TEXT AS id, d.public_id, 'document'::TEXT AS record_type, d.title::TEXT AS title,
          d.document_type::TEXT AS category, d.publication_date::TEXT AS publication_date,
          COALESCE((SELECT string_agg(credited.full_name, ', ' ORDER BY attribution.author_order) FROM document_authors attribution JOIN authors credited ON credited.id=attribution.author_id WHERE attribution.document_id=d.id), '') AS authors,
          CONCAT_WS(' ', d.title, ${publicSearchDescription("d")}, d.abstract,
            (SELECT CONCAT_WS(' ',parent.category,'Vol. '||parent.volume,'No. '||parent.issue_number,'AY '||parent.start_year||'-'||parent.end_year,parent.department) FROM compiled_documents parent WHERE parent.id=d.compiled_parent_id),
            string_agg(DISTINCT a.full_name, ' '),
            string_agg(DISTINCT t.name, ' '), string_agg(DISTINCT k.term, ' ')) AS search_text
        FROM documents d
        LEFT JOIN document_authors da ON da.document_id = d.id
        LEFT JOIN authors a ON a.id = da.author_id
        LEFT JOIN document_topics dt ON dt.document_id = d.id
        LEFT JOIN topics t ON t.id = dt.topic_id AND t.status = 'approved'
        LEFT JOIN document_keywords dk ON dk.document_id = d.id
        LEFT JOIN keywords k ON k.id = dk.keyword_id
        WHERE d.deleted_at IS NULL AND d.review_status = 'approved' AND d.is_public IS TRUE AND (d.compiled_parent_id IS NULL OR EXISTS(SELECT 1 FROM compiled_documents parent WHERE parent.id=d.compiled_parent_id AND parent.deleted_at IS NULL AND parent.review_status='approved' AND NOT parent.contents_needs_resolution))
        GROUP BY d.id
        UNION ALL
        SELECT c.id::TEXT, c.public_id, 'compiled'::TEXT, CONCAT_WS(' ', c.category, 'Vol. ' || c.volume, '(' || c.start_year || '-' || c.end_year || ')'),
          COALESCE(c.category, 'CONFLUENCE')::TEXT, NULL::TEXT,
          COALESCE(string_agg(DISTINCT a.full_name, ', ' ORDER BY a.full_name), ''),
          CONCAT_WS(' ', c.category, 'Vol. '||c.volume, c.start_year||'-'||c.end_year, c.department, 'No. '||c.issue_number, string_agg(DISTINCT child.title, ' '), string_agg(DISTINCT a.full_name, ' '), string_agg(DISTINCT t.name, ' '), string_agg(DISTINCT k.term, ' '))
        FROM compiled_documents c
        JOIN compiled_document_items cdi ON cdi.compiled_document_id = c.id
        JOIN documents child ON child.id = cdi.document_id
        LEFT JOIN document_authors da ON da.document_id = child.id
        LEFT JOIN authors a ON a.id = da.author_id
        LEFT JOIN document_topics dt ON dt.document_id = child.id
        LEFT JOIN topics t ON t.id = dt.topic_id AND t.status = 'approved'
        LEFT JOIN document_keywords dk ON dk.document_id = child.id
        LEFT JOIN keywords k ON k.id = dk.keyword_id
        WHERE c.deleted_at IS NULL AND c.review_status = 'approved' AND NOT c.contents_needs_resolution AND child.deleted_at IS NULL AND child.review_status = 'approved' AND child.is_public IS TRUE
        GROUP BY c.id
      ), matched AS (
        SELECT w.*, ${matchRank("w.search_text")} AS match_rank
        FROM eligible_works w WHERE ${matchesSearch("w.search_text")} ${workCategory.sql}
      )
      SELECT id, public_id, record_type, title, category, authors, publication_date
      FROM matched ORDER BY match_rank, LENGTH(title), LOWER(title) LIMIT $${workParams.length}
    `, workParams);

    const newsRows = await connection.queryObject<Record<string, unknown>>(`
      SELECT id::TEXT, title, slug, excerpt, author_name,
        ${matchRank("title")} AS match_rank
      FROM news_posts
      WHERE status = 'published' AND deleted_at IS NULL
        AND published_at IS NOT NULL AND published_at <= CURRENT_TIMESTAMP
        AND (${matchesSearch("title")} OR ${matchesSearch("excerpt")} OR ${matchesSearch("body")})
      ORDER BY match_rank, LENGTH(title), LOWER(title)
      LIMIT $2
    `, [term, safeLimit]);

    const authorCategory = categoryClause("d.document_type", category, 2);
    const authorRows = await connection.queryObject<Record<string, unknown>>(`
      SELECT a.id::TEXT, a.full_name, a.department, a.affiliation, COUNT(DISTINCT d.id)::BIGINT AS public_work_count,
        ${matchRank("a.full_name")} AS match_rank
      FROM authors a JOIN document_authors da ON da.author_id = a.id
      JOIN documents d ON d.id = da.document_id
      WHERE d.deleted_at IS NULL AND d.review_status = 'approved' AND d.is_public IS TRUE AND (d.compiled_parent_id IS NULL OR EXISTS(SELECT 1 FROM compiled_documents parent WHERE parent.id=d.compiled_parent_id AND parent.deleted_at IS NULL AND parent.review_status='approved' AND NOT parent.contents_needs_resolution)) AND ${matchesSearch("a.full_name")} ${authorCategory.sql}
      GROUP BY a.id ORDER BY match_rank, public_work_count DESC, LOWER(a.full_name) LIMIT $${authorCategory.params.length + 2}
    `, [term, ...authorCategory.params, safeLimit]);

    const classificationCategory = categoryClause("d.document_type", category, 2);
    const topicRows = await connection.queryObject<Record<string, unknown>>(`
      SELECT t.id::TEXT, t.name, COUNT(DISTINCT d.id)::BIGINT AS public_work_count,
        ${matchRank("t.name")} AS match_rank
      FROM topics t JOIN document_topics dt ON dt.topic_id = t.id JOIN documents d ON d.id = dt.document_id
      WHERE t.status = 'approved' AND d.deleted_at IS NULL AND d.review_status = 'approved' AND d.is_public IS TRUE AND ${matchesSearch("t.name")} ${classificationCategory.sql}
      GROUP BY t.id ORDER BY match_rank, public_work_count DESC, LOWER(t.name) LIMIT $${classificationCategory.params.length + 2}
    `, [term, ...classificationCategory.params, safeLimit]);
    const keywordRows = await connection.queryObject<Record<string, unknown>>(`
      SELECT k.id::TEXT, k.term, COUNT(DISTINCT d.id)::BIGINT AS public_work_count,
        ${matchRank("k.term")} AS match_rank
      FROM keywords k JOIN document_keywords dk ON dk.keyword_id = k.id JOIN documents d ON d.id = dk.document_id
      WHERE d.deleted_at IS NULL AND d.review_status = 'approved' AND d.is_public IS TRUE AND (d.compiled_parent_id IS NULL OR EXISTS(SELECT 1 FROM compiled_documents parent WHERE parent.id=d.compiled_parent_id AND parent.deleted_at IS NULL AND parent.review_status='approved' AND NOT parent.contents_needs_resolution)) AND ${matchesSearch("k.term")} ${classificationCategory.sql}
      GROUP BY k.id ORDER BY match_rank, public_work_count DESC, LOWER(k.term) LIMIT $${classificationCategory.params.length + 2}
    `, [term, ...classificationCategory.params, safeLimit]);
    await connection.queryArray("COMMIT");

    suggestions = {
      work: workRows.rows.map((row) => ({ key: `work:${row.record_type}:${row.id}`, type: "work", label: String(row.title || "Untitled work"), description: `${String(row.category || "Research")} · ${String(row.authors || "Unknown author")}`, href: `/pages/${row.record_type === "compiled" ? "guest-compiled" : "guest-single"}.html?id=${encodeURIComponent(String(row.public_id))}` })),
      news: newsRows.rows.map((row) => ({ key: `news:${row.id}`, type: "news", label: String(row.title || "Untitled article"), description: `News · ${String(row.author_name || "Office of Research & Publications")}`, href: getNewsArticlePath(String(row.slug)) })),
      author: authorRows.rows.map((row) => ({ key: `author:${row.id}`, type: "author", label: String(row.full_name), description: `${String(row.department || row.affiliation || "Author")} · ${publicWorksLabel(row.public_work_count)}`, href: `/pages/authorprofile.html?id=${encodeURIComponent(String(row.id))}` })),
      topic: topicRows.rows.map((row) => ({ key: `topic:${row.id}`, type: "topic", label: String(row.name), description: `Approved topic · ${publicWorksLabel(row.public_work_count)}`, href: `/pages/searchResultsPage.html?topic=${encodeURIComponent(String(row.id))}` })),
      keyword: keywordRows.rows.map((row) => ({ key: `keyword:${row.id}`, type: "keyword", label: String(row.term), description: `Keyword · ${publicWorksLabel(row.public_work_count)}`, href: `/pages/searchResultsPage.html?keyword=${encodeURIComponent(String(row.term))}` })),
    };
  } catch (error) {
    await connection.queryArray("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }

  let spellingSuggestion: string | undefined;
  if (!suggestions.work.length && term.length >= 3 && /\p{L}/u.test(term)) {
    const catalog = await fetchDocuments({
      search: normalized, category, limit: safeLimit, sort: "publication_date", order: "DESC",
      contextualSearch: true, suggestSpelling: true, publicOnly: true,
    });
    suggestions.work = catalog.documents.flatMap((work) => {
      if (!work.public_id) return [];
      return [{
        key: `work:${work.is_compiled ? "compiled" : "document"}:${work.id}`,
        type: "work",
        label: work.title,
        description: `${work.document_type} · ${work.authors.map((author) => author.full_name).filter(Boolean).join(", ") || "Unknown author"}`,
        href: `/pages/${work.is_compiled ? "guest-compiled" : "guest-single"}.html?id=${encodeURIComponent(work.public_id)}`,
      }];
    });
    if (suggestions.work.length) spellingSuggestion = catalog.spellingSuggestion;
  }

  const caps: Record<SuggestionType, number> = { work: 3, news: 2, author: 2, topic: 1, keyword: 1 };
  const types: SuggestionType[] = ["work", "news", "author", "topic", "keyword"];
  let remaining = safeLimit;
  const trimmed = {} as Record<SuggestionType, SearchSuggestion[]>;
  for (const type of types) {
    trimmed[type] = suggestions[type].slice(0, Math.min(caps[type], remaining));
    remaining -= trimmed[type].length;
  }
  if (remaining > 0) {
    for (const type of types) {
      const extra = suggestions[type].slice(trimmed[type].length, trimmed[type].length + remaining);
      trimmed[type] = [...trimmed[type], ...extra];
      remaining -= extra.length;
      if (!remaining) break;
    }
  }
  return { query: normalized, suggestions: trimmed, total: Object.values(trimmed).flat().length, spellingSuggestion };
}
