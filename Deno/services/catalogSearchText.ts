const combiningMarks = String.raw`\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f`;
const apostrophes = "‘’";
const marksPattern = new RegExp(`[${combiningMarks}]`, "gu");
const apostrophePattern = new RegExp(`[${apostrophes}]`, "gu");
const sqlCombiningMarks = combiningMarks.replaceAll("\\", "\\\\");
const win1252Letters = "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞàáâãäåçèéêëìíîïñòóôõöùúûüýÿŒŠšŸŽžªº";
const win1252FoldedLetters = Array.from(win1252Letters, foldSearchText).join("");

export function foldSearchText(value: string): string {
  return value.normalize("NFKD").replace(marksPattern, "").replace(apostrophePattern, "'")
    .replace(/\s+/gu, " ").trim().toLowerCase();
}

export function spellingPattern(term: string): string | undefined {
  // Limit suggestions to one edit in a single, folded word.
  if (!/^[a-z]{4,32}$/u.test(term)) return;

  const variants = new Set<string>([`[a-z]${term}`]);
  for (let index = 0; index < term.length; index++) {
    const prefix = term.slice(0, index);
    const current = term[index];
    const suffix = term.slice(index + 1);
    variants.add(prefix + suffix);
    variants.add(`${prefix}[a-z]${suffix}`);
    variants.add(`${prefix}${current}[a-z]${suffix}`);
    if (suffix && current !== suffix[0]) {
      variants.add(prefix + suffix[0] + current + suffix.slice(1));
    }
  }

  return String.raw`\m(?:${[...variants].join("|")})\M`;
}

export function contextualSearchText(term: string): string {
  return term.replace(/^(?:please )?(?:find(?: me)?|show me|look(?:ing)? for) (?:(?:research|studies|articles|papers)(?: (?:on|about))? )?/u, "").trim();
}

export function publicSearchDescription(paper: "d" | "child") {
  return `CASE WHEN ${paper}.use_custom_search_summary
    OR NULLIF(BTRIM(${paper}.abstract, E' \\t\\r\\n'), '') IS NULL
    THEN NULLIF(BTRIM(${paper}.description, E' \\t\\r\\n'), '') END`;
}

export function contextualPaperMatch(paper: "d" | "child", param: number, issueText: string) {
  const metadata = `CONCAT_WS(' ', ${paper}.title, ${publicSearchDescription(paper)}, ${paper}.abstract, ${issueText},
    (SELECT STRING_AGG(a.full_name, ' ') FROM document_authors da JOIN authors a ON a.id = da.author_id WHERE da.document_id = ${paper}.id),
    (SELECT STRING_AGG(ra.name, ' ') FROM document_research_agenda dra JOIN research_agenda ra ON ra.id = dra.research_agenda_id
      WHERE dra.document_id = ${paper}.id AND ra.is_official IS TRUE),
    (SELECT STRING_AGG(t.name, ' ') FROM document_topics dt JOIN topics t ON t.id = dt.topic_id
      WHERE dt.document_id = ${paper}.id AND t.status = 'approved'),
    (SELECT STRING_AGG(k.term, ' ') FROM document_keywords dk JOIN keywords k ON k.id = dk.keyword_id WHERE dk.document_id = ${paper}.id))`;
  return `CASE WHEN $${param}::text IS NOT NULL THEN
    TO_TSVECTOR('english', ${foldedSearchColumn(metadata)}) @@ PLAINTO_TSQUERY('english', $${param})
    ELSE FALSE END`;
}

// Keep the database comparison in step with foldSearchText. The expression is a trusted SQL column or expression.
export function foldedSearchColumn(expression: string): string {
  // PostgreSQL NORMALIZE requires UTF-8. Keep the mark pattern ASCII on the wire for WIN1252 databases.
  return `LOWER(BTRIM(REGEXP_REPLACE(TRANSLATE(
    CASE WHEN GETDATABASEENCODING() = 'UTF8'
      THEN REGEXP_REPLACE(NORMALIZE(${expression}, NFKD), E'[${sqlCombiningMarks}]', '', 'g')
      ELSE TRANSLATE(${expression}, '${win1252Letters}\u00a0', '${win1252FoldedLetters} ')
    END, '${apostrophes}', REPEAT(CHR(39), 2)), '[[:space:]]+', ' ', 'g')))`;
}
