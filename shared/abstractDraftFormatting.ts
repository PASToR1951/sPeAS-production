export function cleanAbstractSpacing(text: string): string {
  return text.replace(/\r\n?/gu, "\n").split("\n").map((line) =>
    line.trim().replace(/[ \t\u00a0]+/gu, " ")
  ).join("\n").trim();
}

export interface AbstractDraftSuggestion {
  start: number;
  excerpt: string;
  message: string;
  replacement?: string;
}

export function findAbstractDraftSuggestions(text: string, title: string): AbstractDraftSuggestion[] {
  const suggestions: AbstractDraftSuggestion[] = [];
  const titledDraft = title.trim().split(/\s+/u).filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("\\s+");
  const titleMatch = titledDraft && text.match(new RegExp(`^\\s*${titledDraft}(?=\\s)`, "iu"));
  if (titleMatch) suggestions.push({
    start: 0,
    excerpt: titleMatch[0],
    message: "The opening repeats the paper title. Compare it with the abstract heading in the PDF.",
    replacement: "",
  });

  for (const match of text.matchAll(/[^.!?\s\n][ \t]*\n(?:[ \t]*\n)+[ \t]*(?:\p{L}|[.,;:](?=[ \n]|$))/gu)) {
    const start = match.index!;
    if (titleMatch && start < titleMatch[0].length) continue;
    const excerpt = match[0];
    if (/\p{Lu}$/u.test(excerpt) &&
        !/\b(?:and|or|of|the|for|in|to|with|using|from)[ \t]*$/iu.test(text.slice(Math.max(0, start - 12), start + 1))) continue;
    suggestions.push({
      start, excerpt,
      message: "Check whether this paragraph break interrupts a sentence or list.",
      replacement: excerpt.replace(/[ \t]*\n[\s]*/u, /[.,;:]$/u.test(excerpt) ? "" : " "),
    });
  }
  for (const match of text.matchAll(/\p{L}[-\u00ad][ \t]*\n[ \t]*\p{L}/gu)) {
    suggestions.push({
      start: match.index!, excerpt: match[0],
      message: "Check this word split against the source PDF.",
      replacement: match[0].replace(/[ \t]*\n[ \t]*/u, ""),
    });
  }
  for (const match of text.matchAll(/\d\.[ \t\u00a0]+\d+/gu)) {
    suggestions.push({
      start: match.index!, excerpt: match[0],
      message: "Check whether the space in this number is part of a decimal.",
    });
  }
  return suggestions;
}
