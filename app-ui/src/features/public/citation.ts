import type { LooseRecord } from "../../lib/api/account";

export const citationStyles = ["APA", "MLA", "Chicago"] as const;
export type CitationStyle = typeof citationStyles[number];
export type CitationKind = "standalone" | "issue" | "paper";

type Credit = { written: string; inverted: string; initials: string };
type CitationPart = { text: string; italic?: boolean };
type CitationRecord = {
  kind: CitationKind;
  title: string;
  authors: string[];
  editors: string[];
  date: string;
  year: string;
  type: string;
  thesisDescription: string;
  awardingInstitution: string;
  repositoryName: string;
  issueTitle: string;
  publication: string;
  issueDate: string;
  volume: string;
  number: string;
  pages: string;
  url: string;
};

function field(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim().replace(/\s+/g, " ") : "";
}

function periodOf(record: LooseRecord) {
  const start = field(record.start_year);
  const end = field(record.end_year);
  return start && end && start !== end ? `${start}–${end}` : start || end;
}

function publicationDateOf(record: LooseRecord) {
  const iso = field(record.publication_date).match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  const year = iso?.slice(0, 4) || field(record.publication_year ?? record.year) || periodOf(record);
  const precision = record.publication_date_precision;
  if (iso && (precision === "month" || precision === "day") && Number.isFinite(Date.parse(iso))) {
    const date = new Intl.DateTimeFormat("en", {
      timeZone: "UTC",
      year: "numeric",
      month: "long",
      ...(precision === "day" ? { day: "numeric" } : {}),
    }).format(new Date(iso));
    return { year, date };
  }
  return { year, date: year };
}

export function printedRangeOf(item: LooseRecord) {
  const range = item.printed_page_range as { first?: string; last?: string } | undefined;
  const first = field(range?.first);
  const last = field(range?.last);
  return first && last ? (first === last ? first : `${first}–${last}`) : "";
}

export function citationRecord(
  kind: CitationKind,
  record: LooseRecord,
  id: string,
  authors: string[],
  parent?: LooseRecord,
): CitationRecord {
  const issue = kind === "issue" ? record : parent;
  const { date, year } = publicationDateOf(record);
  const issueDate = issue ? publicationDateOf(issue).date : "";
  const volume = field((issue ?? record).volume);
  const number = field((issue ?? record).issue_number ?? (issue ?? record).issue);
  const category = field(issue?.category);
  const recordedTitle = field(issue?.title);
  const catalogTitle = category && [
    category,
    volume ? `Vol. ${volume}` : "",
    issueDate ? `(${issueDate})` : "",
  ].filter(Boolean).join(" ");
  const issueTitle = recordedTitle || catalogTitle || field(issue?.label);
  const generatedPeriod = [field(issue?.start_year), field(issue?.end_year)].filter(Boolean).join("-");
  const generatedTitle = `${category}${volume ? ` Vol. ${volume}` : ""}${generatedPeriod ? ` (${generatedPeriod})` : ""}`;
  const publication = recordedTitle === generatedTitle || recordedTitle === catalogTitle
    ? category
    : recordedTitle || category || issueTitle;
  const type = field(record.document_type || record.category).toUpperCase();
  const path = kind === "issue" ? "guest-compiled" : "guest-single";
  return {
    kind,
    title: kind === "issue" ? issueTitle || "Compiled publication" : field(record.title || record.document_title),
    authors: authors.map(field).filter(Boolean),
    editors: Array.isArray(issue?.editors)
      ? issue.editors.map((editor: string | { full_name?: string }) => field(typeof editor === "string" ? editor : editor?.full_name)).filter(Boolean)
      : [],
    date,
    year,
    type: type === "THESIS" ? "Thesis" : type === "DISSERTATION" ? "Dissertation" : "",
    thesisDescription: field(record.thesis_description),
    awardingInstitution: field(record.awarding_institution),
    repositoryName: field(record.repository_name),
    issueTitle,
    publication,
    issueDate,
    volume,
    number,
    pages: printedRangeOf(record),
    url: new URL(`/pages/${path}.html?id=${encodeURIComponent(id)}`, window.location.origin).href,
  };
}

function credit(name: string): Credit {
  const suffixPattern = /^(?:Jr\.?|Sr\.?|I{2,3}|IV|V)$/i;
  const givenNameWord = /^(?:\p{Lu}\.?|\p{Lu}\p{Ll}[\p{L}\p{M}]*(?:[-’']\p{L}+)*)$/u;
  const honorificPattern = /^(?:Dr|Sr|Fr|Br|Rev)\.?\s/i;
  const [first, second, third, ...remaining] = name.split(/\s*,\s*/);
  const surnameFirst = second !== undefined && !suffixPattern.test(second);
  const ambiguousSuffix = third !== undefined && (!surnameFirst || !suffixPattern.test(third));
  const ambiguousGivenNames = surnameFirst && (honorificPattern.test(first) ||
    !second.split(/\s+/).every((word) => givenNameWord.test(word)));
  // Preserve ambiguous catalog strings when a comma may introduce a credential.
  if (!first || remaining.length || ambiguousSuffix || ambiguousGivenNames) {
    return { written: name, inverted: name, initials: name };
  }
  const words = (surnameFirst ? second : first).split(/\s+/);
  const suffix = (surnameFirst ? third : second)
    ?? (words.length > 2 && suffixPattern.test(words[words.length - 1]) ? words.pop() : undefined);
  const surname = surnameFirst ? [first] : [words.pop()!];
  while (!surnameFirst && words.length > 1 && /^(?:de|del|dela|la|las|los|van|von|der|den|da|dos|di|bin|binti)$/i.test(words[words.length - 1])) {
    surname.unshift(words.pop()!);
  }
  const family = surname.join(" ");
  const given = words.join(" ");
  const initials = words.map((word) => word.split("-").map((part) => part ? `${part[0]}.` : "").join("-")).join(" ");
  return {
    written: [given, family, suffix].filter(Boolean).join(" "),
    inverted: [family, given, suffix].filter(Boolean).join(", "),
    initials: [family, initials, suffix].filter(Boolean).join(", "),
  };
}

function creditsFor(style: CitationStyle, names: string[]) {
  const [first, ...rest] = names.map(credit);
  if (!first) return "";
  if (style === "APA") {
    const credits = [first, ...rest].map((name) => name.initials);
    const last = credits[credits.length - 1];
    if (credits.length > 20) return `${credits.slice(0, 19).join(", ")}, … ${last}`;
    return credits.length > 1 ? `${credits.slice(0, -1).join(", ")}, & ${last}` : last;
  }
  if (style === "MLA" && names.length > 2) {
    return `${first.inverted}, et al.`;
  }
  const others = rest.map((name) => name.written);
  if (style === "Chicago" && names.length > 6) {
    return `${[first.inverted, ...others.slice(0, 2)].join(", ")}, et al.`;
  }
  if (!others.length) return first.inverted;
  if (others.length === 1) return `${first.inverted}${style === "MLA" ? ", " : " "}and ${others[0]}`;
  return `${[first.inverted, ...others.slice(0, -1)].join(", ")}, and ${others[others.length - 1]}`;
}

function sentence(text: string) {
  return !text || /[.!?]$/.test(text) ? text : `${text}.`;
}

export function formatCitation(record: CitationRecord, style: CitationStyle): CitationPart[] {
  const { title, kind, publication, volume, number, pages, type, year, date, url } = record;
  const inIssue = kind === "paper";
  const isIssue = kind === "issue";
  const names = isIssue ? record.editors : record.authors;
  const credits = creditsFor(style, names);
  const source = (inIssue || isIssue) && publication ? publication : title;
  const labeledVolume = volume ? `vol. ${volume}` : "";
  const labeledNumber = number ? `no. ${number}` : "";
  const issueNumber = number ? `(${number})` : "";
  const parts: CitationPart[] = [];
  const add = (text: string, italic = false) => { if (text) parts.push({ text, italic }); };
  const prefix = (text: string) => { if (text) add(`${sentence(text)} `); };

  if (style === "APA") {
    const apaDate = `(${year || "n.d."}). `;
    if (credits) prefix(`${credits}${isIssue ? names.length === 1 ? " (Ed.)" : " (Eds.)" : ""}`);
    if (credits) add(apaDate);
    if (inIssue) {
      prefix(title);
      if (!credits) add(apaDate);
      add(source, true);
      if (volume) add(`, ${volume}`, true);
      add(issueNumber);
      if (pages) add(`, ${pages}`);
      add(". ");
    } else {
      add(source, true);
      if (isIssue && volume) add(`, ${volume}`, true);
      if (isIssue) add(issueNumber);
      if (!isIssue && type) {
        const description = [record.thesisDescription || type, record.awardingInstitution].filter(Boolean).join(", ");
        add(` [${description}]`);
      }
      add(!isIssue && !type && /[.!?]$/.test(source) ? " " : ". ");
      if (!credits) add(apaDate);
      if (!isIssue && type) prefix(record.repositoryName);
    }
  } else if (style === "MLA") {
    prefix(isIssue && credits ? `${credits}, ${names.length === 1 ? "editor" : "editors"}` : credits);
    if (inIssue) add(`“${sentence(title)}” `);
    add(source, true);
    const details = [
      isIssue || inIssue ? labeledVolume : "",
      isIssue || inIssue ? labeledNumber : "",
      date,
      inIssue && pages ? `${pages.includes("–") ? "pp." : "p."} ${pages}` : "",
      kind === "standalone" ? type : "",
    ].filter(Boolean);
    if (!inIssue && !isIssue) {
      add(/[.!?]$/.test(source) ? " " : ". ");
      details.forEach(prefix);
    } else {
      add(details.length ? `, ${details.join(", ")}. ` : ". ");
    }
  } else {
    prefix(isIssue && credits ? `${credits}, ${names.length === 1 ? "ed." : "eds."}` : credits);
    if (inIssue || (!isIssue && type)) add(`“${sentence(title)}” `);
    if (inIssue || isIssue || !type) add(source, true);
    if (inIssue || isIssue) {
      if (volume) add(` ${volume}`);
      if (number) add(`${volume ? "," : ""} ${labeledNumber}`);
      if (date) add(` (${date})`);
      if (inIssue && pages) add(`: ${pages}`);
      add(". ");
    } else if (type) {
      prefix([type, year].filter(Boolean).join(", "));
    } else {
      add(`${/[.!?]$/.test(source) ? "" : "."} `);
      prefix(year);
    }
  }
  add(url);
  return parts;
}

export function formatRecordDetails(record: CitationRecord) {
  const { kind, title, authors, editors, date, type, issueTitle, issueDate, volume, number, pages, url } = record;
  return [
    ["Title", title],
    ["Authors", authors.join("; ")],
    [kind === "paper" ? "Issue editors" : "Editors", editors.join("; ")],
    ["Publication date", date],
    ["Document type", type],
    ["Published in", kind === "paper" ? issueTitle : ""],
    ["Issue publication date", kind === "paper" ? issueDate : ""],
    ["Volume", volume],
    ["Issue number", number],
    ["Published pages", pages],
    ["Public link", url],
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n");
}
