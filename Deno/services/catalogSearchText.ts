const combiningMarks = "\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f";
const apostrophes = "‘’";
const marksPattern = new RegExp(`[${combiningMarks}]`, "gu");
const apostrophePattern = new RegExp(`[${apostrophes}]`, "gu");

export function foldSearchText(value: string): string {
  return value.normalize("NFKD").replace(marksPattern, "").replace(apostrophePattern, "'")
    .replace(/\s+/gu, " ").trim().toLowerCase();
}

// Keep the database comparison in step with foldSearchText. The expression is a trusted SQL column or expression.
export function foldedSearchColumn(expression: string): string {
  return `LOWER(BTRIM(REGEXP_REPLACE(TRANSLATE(REGEXP_REPLACE(NORMALIZE(${expression}, NFKD),
    '[${combiningMarks}]', '', 'g'), '${apostrophes}', REPEAT(CHR(39), 2)), '[[:space:]]+', ' ', 'g')))`;
}
