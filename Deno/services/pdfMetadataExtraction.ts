import type {
  PdfEvidence,
  PdfMetadataCandidates,
  PdfNearbyDate,
  PdfPublicationDate,
} from "../../shared/pdfMetadata.ts";

export interface PdfMetadataPage {
  page: number;
  text: string;
  method: PdfEvidence<unknown>["method"];
}

export const METADATA_FIRST_PAGES = 3;
export const METADATA_MAX_PAGES = 6;
export const METADATA_OCR_PAGES = 2;
export const METADATA_TIMEOUT_MS = 30_000;

const MONTH_NAMES = [
  "January Enero",
  "February Pebrero",
  "March Marso",
  "April Abril",
  "May Mayo",
  "June Hunyo",
  "July Hulyo",
  "August Agosto",
  "September Setyembre",
  "October Oktubre",
  "November Nobyembre",
  "December Disyembre",
];
const monthNumbers = new Map(
  MONTH_NAMES.flatMap((names, i) =>
    names.split(" ").flatMap((name) => [
      [name.toLowerCase(), i + 1] as const,
      [name.slice(0, 3).toLowerCase(), i + 1] as const,
    ])
  ),
);
const monthPattern = [...monthNumbers.keys(), "sept"].sort((a, b) =>
  b.length - a.length
).join("|");
const monthYear = new RegExp(
  String
    .raw`(?:\b(?:[1-9]|[12]\d|3[01])\s+)?\b(${monthPattern})\.?[,]?\s+(?:(?:[1-9]|[12]\d|3[01])(?:,\s*|\s+))?((?:19|20)\d{2})\b`,
  "iu",
);
const publicationLabel =
  /\b(?:published(?:\s+(?:online|on|in))?|publication\s+date|date\s+of\s+publication|released\s+on)\b/iu;
const nearbyLabel =
  /\b(?:submitted(?:\s+(?:on|in))?|submission(?:\s+date)?|defen[cs]e(?:\s+date)?|defended(?:\s+on)?|approved(?:\s+on)?|approval(?:\s+date)?)\b/iu;
const otherDateLabel =
  /\b(?:received|revised|accepted|copyright|school\s+year|academic\s+year|submitted|defen[cs]e|defended|approved|approval)\b/iu;
const abstractHeading = /^a\s*b\s*s\s*t\s*r\s*a\s*c\s*t\b/iu;
const frontMatter =
  /^(?:table of contents|acknowledg(?:e)?ments?|dedication|certification|approval (?:sheet|page)|(?:chapter|references)\s*\b)/iu;
const institutionalLine =
  /^(?:(?:st\.?|saint) paul university\b|department of\b|college of\b|faculty of\b|graduate school\b|university of\b)/iu;
const affiliation =
  /\b(?:university|college|department|institute|faculty|affiliation|correspondence|orcid)\b|https?:|[\w.+-]+@/iu;
const masthead =
  /^(?:SPU\b.*\|.*\bJOURNAL\b|(?:THE\s+CONFLUENCE|SYNERGY):|\d{4}\s+.+city\b|(?:Dumaguete City|Philippines|Introduction|Case)\s*$|[ivxlcdm]+$|\d+$|[_\s-]+$)/iu;
const thesisMarker = /^a\s+(?:thesis|dissertation)\b/iu;
const degree = /^(?:masters?\b|doctor\b|major\s+in\b)/iu;
const adviser = /^(?:(?:research\s+)?advi[cs]er|supervisor|mentor)\b/iu;
const titleNoise =
  /^(?:a\s+(?:thesis|dissertation|research paper)|in partial fulfillment|presented to|submitted to|(?:volume|vol\.|issue|issn|doi|journal of)\s*\b)/iu;
const byLabel =
  /^(?:by(?:\s+|:\s*|$)|(?:authors?|researchers?)\s*(?::\s*|$))/iu;
const dateLine =
  /^(?:(?:\d{1,2}\s+)?[\p{L}.]+,?\s+(?:\d{1,2},?\s+)?\d{4}|\d{4}(?:-\d{2}(?:-\d{2})?)?)\s*$/u;
const credential =
  /^(?:Jr\.?|Sr\.?|II|III|IV|SPC|CARM\.(?:\s*O\.\s*L\.?)?|(?:O|S)\.\s*P\.|Ph\.?D\.?|Ed\.?D\.?|DIT|MBA|MA|MS|BS|RN|USRN|LPT|MD|R\.?N\.?)$/iu;

function spacedLetters(line: string) {
  const words = line.split(/\s+/u);
  const singleLetters = words.filter((word) => /^\p{L}$/u.test(word)).length;
  return singleLetters >= 7 && singleLetters / words.length >= 0.45;
}

function calendarDate(text: string): PdfPublicationDate | undefined {
  if (/\b(?:19|20)\d{2}\s*[-–—/]\s*(?:(?:19|20)\d{2}|[3-9]\d)\b/u.test(text)) {
    return;
  }
  const iso = /\b((?:19|20)\d{2})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?\b/u
    .exec(text);
  if (iso) {
    const isoDate = iso[0].length === 7 ? iso[0] + "-01" : iso[0];
    const date = new Date(isoDate + "T00:00:00Z");
    if (
      Number.isFinite(date.valueOf()) &&
      date.toISOString().slice(0, 10) === isoDate
    ) {
      return { value: iso[1] + "-" + iso[2], precision: "month" };
    }
    return;
  }
  const month = monthYear.exec(text);
  if (month) {
    const number = monthNumbers.get(month[1].toLowerCase()) ?? 9;
    return {
      value: month[2] + "-" + String(number).padStart(2, "0"),
      precision: "month",
    };
  }
  // Slash dates and invalid month tokens are ambiguous. A year-only result
  // requires a single year with no intervening date digits.
  if (/\d\s*[/.-]\s*\d/u.test(text)) return;
  const years = [...new Set(text.match(/\b(?:19|20)\d{2}\b/gu))];
  return years.length === 1
    ? { value: years[0], precision: "year" }
    : undefined;
}

function authorNames(text: string): string[] | undefined {
  const names: string[] = [];
  for (const raw of text.split(/\s*(?:,|;|&|\band\b)\s*/iu)) {
    const name = raw.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰*†‡]+$/u, "").trim();
    if (!name) continue;
    if (names.length && credential.test(name)) {
      names[names.length - 1] += ", " + name;
      continue;
    }
    const words = name.split(/\s+/u);
    if (
      words.length < 2 || words.length > 9 || affiliation.test(name) ||
      !/^\p{Lu}[\p{L}\p{M}.'’ -]+$/u.test(name) ||
      /\b(?:the|of|for|to|in|study|research|researcher|advisor|adviser|supervisor|experience|school|faculty|program|major|master|doctor)\b/iu
        .test(name) ||
      words.some((word) =>
        !/^\p{Lu}/u.test(word) &&
        !/^(?:de|dela|del|da|la|los|van|von|viuda|y)$/iu.test(word)
      )
    ) return;
    names.push(name);
  }
  return names.length > 0 && names.length <= 12 ? names : undefined;
}

function headerContent(lines: string[]) {
  const start = lines.findIndex((line) =>
    !institutionalLine.test(line) && !masthead.test(line)
  );
  return start >= 0 ? lines.slice(start) : [];
}

function paperHeader(lines: string[], abstractPresent: boolean) {
  const content = headerContent(lines);
  const thesis = content.findIndex((line) => thesisMarker.test(line));
  const explicitByline = content.findIndex((line) => byLabel.test(line));
  const thesisEnd = thesis > 0 && explicitByline < 0
    ? content.findIndex((line, i) =>
      i > thesis && dateLine.test(line) && !!calendarDate(line)
    )
    : -1;
  if (thesisEnd > thesis && thesisEnd > 0) {
    // The graduate-school title page has the byline between the degree information and the date.
    const author = content[thesisEnd - 1];
    const names = authorNames(author);
    const context = content.slice(thesis + 1, thesisEnd - 1);
    if (names && context.some((line) => degree.test(line))) {
      return {
        titleLines: content.slice(0, thesis),
        names,
        byline: author,
        titlePageDate: content[thesisEnd],
      };
    }
  }
  if (explicitByline > 0) {
    const inline = content[explicitByline].replace(byLabel, "").trim();
    const names = inline ? authorNames(inline) ?? [] : [];
    let end = explicitByline;
    while (end + 1 < content.length) {
      const next = authorNames(content[end + 1]);
      if (!next || adviser.test(content[end + 2] ?? "")) break;
      names.push(...next);
      end++;
    }
    return {
      titleLines: content.slice(
        0,
        thesis > 0 && thesis < explicitByline ? thesis : explicitByline,
      ),
      names,
      byline: content.slice(explicitByline, end + 1).join(" "),
    };
  }
  if (!abstractPresent || thesis >= 0) return;
  let end = content.length;
  while (end > 1) {
    const line = content[end - 1];
    if (adviser.test(line)) {
      end -= /^\s*(?:advi[cs]er|supervisor|mentor)\s*$/iu.test(line) &&
          authorNames(content[end - 2])
        ? 2
        : 1;
    } else if (
      publicationLabel.test(line) || otherDateLabel.test(line) ||
      dateLine.test(line) ||
      affiliation.test(line) && !authorNames(line)
    ) end--;
    else break;
  }
  let start = end;
  while (start > 1 && authorNames(content[start - 1])) start--;
  if (start === end) return;
  return {
    titleLines: content.slice(0, start),
    names: content.slice(start, end).flatMap((line) => authorNames(line) ?? []),
    byline: content.slice(start, end).join(" "),
  };
}

function evidence<T>(
  source: PdfMetadataPage,
  value: T,
  excerpt: string,
): PdfEvidence<T> {
  return {
    value,
    page: source.page,
    method: source.method,
    excerpt: excerpt.slice(0, 500),
  };
}

function select<T>(values: PdfEvidence<T>[], key: (value: T) => string) {
  const best = values.some((value) => value.method === "pdf_text")
    ? values.filter((value) => value.method === "pdf_text")
    : values;
  const unique = new Set(best.map((item) => key(item.value)));
  return {
    candidate: unique.size === 1 ? best[0] : undefined,
    conflict: unique.size > 1,
  };
}

export function readableMetadataText(text: string) {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return !text.split(/\r?\n|\r/u).some(spacedLetters) && letters >= 25 &&
    letters > 8 * (text.match(/[\uFFFD\uE000-\uF8FF]/gu)?.length ?? 0);
}

export function extractPdfMetadata(
  pages: PdfMetadataPage[],
): PdfMetadataCandidates {
  const titles: PdfEvidence<string>[] = [];
  const bylines: PdfEvidence<string[]>[] = [];
  const dates: PdfEvidence<PdfPublicationDate>[] = [];
  const nearbyDates: PdfEvidence<PdfNearbyDate>[] = [];
  for (const source of pages) {
    const lines = source.text.slice(0, 65_536).normalize("NFC").split(
      /\r?\n|\r/u,
    )
      .map((line) => line.replace(/\s+/gu, " ").trim()).filter(Boolean);
    const abstractAt = lines.findIndex((line) => abstractHeading.test(line));
    const header = lines.slice(
      0,
      Math.min(abstractAt < 0 ? lines.length : abstractAt, 32),
    );
    if (!header.length || frontMatter.test(headerContent(header)[0] ?? "")) {
      continue;
    }

    for (const [index, line] of header.entries()) {
      const label = publicationLabel.exec(line);
      const nearby = nearbyLabel.exec(line);
      if (!label && !nearby) continue;
      const anchor = label ?? nearby!;
      const tail =
        line.slice(anchor.index + anchor[0].length).split(/[;|]/u)[0];
      const dateText = tail.length <= 3 ? header[index + 1] ?? "" : tail;
      const value = calendarDate(dateText);
      if (!value) continue;
      const quote = dateText === tail ? line : line + " " + dateText;
      if (
        label && !otherDateLabel.test(tail) &&
        !/\b(?:not\s+published|unpublished)\b/iu.test(line)
      ) dates.push(evidence(source, value, quote));
      if (!label && nearby) {
        const kind = /^def/iu.test(nearby[0])
          ? "defense"
          : /^approv/iu.test(nearby[0])
          ? "approval"
          : "submission";
        nearbyDates.push(evidence(source, { ...value, label: kind }, quote));
      }
    }

    const paper = paperHeader(header, abstractAt >= 0);
    if (!paper || !paper.names.length || paper.names.length > 12) continue;
    const titleLines = paper.titleLines.filter((line) =>
      !titleNoise.test(line) && !masthead.test(line) &&
      !publicationLabel.test(line) && line.length > 3
    );
    const title = titleLines.join(" ").replace(/^title\s*:\s*/iu, "");
    if (
      title.length >= 12 && title.length <= 255 && titleLines.length <= 5 &&
      title.split(" ").length >= 3 && !titleLines.some(spacedLetters)
    ) {
      titles.push(evidence(source, title, title));
    }
    bylines.push(evidence(source, paper.names, paper.byline));
    if ("titlePageDate" in paper && paper.titlePageDate) {
      const value = calendarDate(paper.titlePageDate);
      if (value) {
        nearbyDates.push(
          evidence(
            source,
            { ...value, label: "title_page" },
            paper.titlePageDate,
          ),
        );
      }
    }
  }

  const norm = (value: string) => value.toLowerCase().replace(/\s+/gu, " ");
  const title = select(titles, norm);
  const authors = select(bylines, (names) => names.map(norm).join("|"));
  const monthDates = dates.filter((item) => item.value.precision === "month");
  const publicationDate = select(monthDates, (date) => date.value);
  const years = select(dates, (date) => date.value.slice(0, 4));
  const dateConflict = publicationDate.conflict || years.conflict;
  return {
    title: title.candidate,
    authors: authors.candidate,
    publicationDate: dateConflict
      ? undefined
      : publicationDate.candidate ?? years.candidate,
    nearbyDates: nearbyDates.slice(0, 6),
    conflicts: [
      ...(title.conflict ? ["title" as const] : []),
      ...(authors.conflict ? ["authors" as const] : []),
      ...(dateConflict ? ["publicationDate" as const] : []),
    ],
  };
}
