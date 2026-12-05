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

// Keep the database comparison in step with foldSearchText. The expression is a trusted SQL column or expression.
export function foldedSearchColumn(expression: string): string {
  // PostgreSQL NORMALIZE requires UTF-8. Keep the mark pattern ASCII on the wire for WIN1252 databases.
  return `LOWER(BTRIM(REGEXP_REPLACE(TRANSLATE(
    CASE WHEN GETDATABASEENCODING() = 'UTF8'
      THEN REGEXP_REPLACE(NORMALIZE(${expression}, NFKD), E'[${sqlCombiningMarks}]', '', 'g')
      ELSE TRANSLATE(${expression}, '${win1252Letters}\u00a0', '${win1252FoldedLetters} ')
    END, '${apostrophes}', REPEAT(CHR(39), 2)), '[[:space:]]+', ' ', 'g')))`;
}
