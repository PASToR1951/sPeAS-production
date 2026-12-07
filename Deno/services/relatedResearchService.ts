import { client } from "../db/denopost_conn.ts";
import { foldedSearchColumn } from "./catalogSearchText.ts";

interface ResearchPaper {
  id: number;
  public_id: string;
  title: string;
  authors: string[];
  year: number | null;
  title_terms: string[];
  abstract_terms: string[];
  topics: number[];
  keywords: Array<{ id: number; term: string }>;
}

export async function getRelatedResearch(documentId: number) {
  const { rows } = await client.queryObject<ResearchPaper>(`
    WITH eligible AS (
      SELECT d.id, d.public_id, d.title, d.abstract, d.publication_date
      FROM documents d
      WHERE d.deleted_at IS NULL AND d.review_status = 'approved' AND d.is_public IS TRUE
        AND (d.compiled_parent_id IS NULL OR EXISTS (
          SELECT 1 FROM compiled_documents parent WHERE parent.id = d.compiled_parent_id
            AND parent.deleted_at IS NULL AND parent.review_status = 'approved'
            AND NOT parent.contents_needs_resolution
        ))
    )
    SELECT d.id, d.public_id, d.title, EXTRACT(YEAR FROM d.publication_date)::int AS year,
      tsvector_to_array(to_tsvector('english', ${foldedSearchColumn("d.title")})) AS title_terms,
      tsvector_to_array(to_tsvector('english', ${foldedSearchColumn("COALESCE(d.abstract, '')")})) AS abstract_terms,
      ARRAY(SELECT dt.topic_id FROM document_topics dt JOIN topics t ON t.id = dt.topic_id
        WHERE dt.document_id = d.id AND t.status = 'approved') AS topics,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'term', k.term) ORDER BY k.id)
        FROM document_keywords dk JOIN keywords k ON k.id = dk.keyword_id
        WHERE dk.document_id = d.id), '[]'::jsonb) AS keywords,
      ARRAY(SELECT a.full_name FROM document_authors da JOIN authors a ON a.id = da.author_id
        WHERE da.document_id = d.id ORDER BY da.author_order, a.id) AS authors
    FROM eligible d WHERE EXISTS (SELECT 1 FROM eligible source WHERE source.id = $1)
  `, [documentId]);
  const source = rows.find((paper) => paper.id === documentId);
  if (!source) return null;

  const termCounts = new Map<string, number>();
  const keywordCounts = new Map<number, number>();
  for (const paper of rows) {
    for (const term of new Set([...paper.title_terms, ...paper.abstract_terms])) {
      termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
    }
    for (const { id } of paper.keywords) {
      keywordCounts.set(id, (keywordCounts.get(id) ?? 0) + 1);
    }
  }

  const termCutoff = Math.max(2, Math.floor(rows.length / 3));
  const keywordCutoff = Math.max(2, Math.floor(rows.length / 10));
  const sourceKeywordIds = new Set(source.keywords.map(({ id }) => id));
  const sourceTopics = new Set(source.topics);
  const sourceTitle = new Set(source.title_terms);
  const vectors = new Map(rows.map((paper) => {
    const weights = new Map<string, number>();
    for (const term of new Set(paper.abstract_terms)) {
      weights.set(term, 1);
    }
    for (const term of paper.title_terms) {
      weights.set(term, 2);
    }
    let squaredLength = 0;
    for (const [term, weight] of weights) {
      const frequency = termCounts.get(term)!;
      const weighted = weight * (1 + Math.log((rows.length + 1) / (frequency + 1)));
      weights.set(term, weighted);
      squaredLength += weighted ** 2;
    }
    return [paper.id, { weights, length: Math.sqrt(squaredLength) }];
  }));
  const sourceVector = vectors.get(source.id)!;
  const matches = [];
  for (const paper of rows) {
    if (paper.id === documentId) continue;

    const candidate = vectors.get(paper.id)!;
    const candidateTitle = new Set(paper.title_terms);
    let dotProduct = 0;
    let sharedDistinctiveTerms = 0;
    let sharesDistinctiveTitleTerm = false;
    for (const [term, weight] of candidate.weights) {
      const sourceWeight = sourceVector.weights.get(term);
      if (sourceWeight === undefined) continue;
      dotProduct += weight * sourceWeight;
      if (termCounts.get(term)! <= termCutoff && /\p{L}/u.test(term)) {
        sharedDistinctiveTerms++;
        sharesDistinctiveTitleTerm ||= sourceTitle.has(term) || candidateTitle.has(term);
      }
    }
    if (!sharesDistinctiveTitleTerm) continue;

    const sharedKeyword = paper.keywords
      .filter(({ id }) => sourceKeywordIds.has(id) && keywordCounts.get(id)! <= keywordCutoff)
      .sort((a, b) => keywordCounts.get(a.id)! - keywordCounts.get(b.id)! || a.id - b.id)[0]?.term ?? null;
    const similarity = dotProduct / (sourceVector.length * candidate.length);
    if (!sharedKeyword && (sharedDistinctiveTerms < 2 || similarity < 0.18)) continue;

    matches.push({
      publicId: paper.public_id,
      title: paper.title,
      authors: paper.authors,
      year: paper.year,
      sharedKeyword,
      score: similarity + (sharedKeyword ? 0.15 : 0) + (paper.topics.some((id) => sourceTopics.has(id)) ? 0.03 : 0),
    });
  }
  return matches.sort((a, b) =>
    b.score - a.score || (b.year ?? 0) - (a.year ?? 0) || a.publicId.localeCompare(b.publicId)
  ).slice(0, 3).map(({ publicId, title, authors, year, sharedKeyword }) =>
    ({ publicId, title, authors, year, sharedKeyword })
  );
}
