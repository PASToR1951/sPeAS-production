import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cleanAbstractSpacing, findAbstractDraftSuggestions } from "../../shared/abstractDraftFormatting.ts";

Deno.test("safe abstract cleanup preserves paragraph structure and scientific notation", () => {
  assertEquals(cleanAbstractSpacing("  p = 0.05\u00a0   and  15 mg.\r\n\r\n  Mean: 3.  34."),
    "p = 0.05 and 15 mg.\n\nMean: 3. 34.");
});

Deno.test("draft checks suggest title and paragraph edits while leaving ambiguous numbers to the reviewer", () => {
  const title = "English Learning (ABM)";
  const draft = "ENGLISH LEARNING\n\n(ABM)\nThis paper studied learning using\n\nBlended activities. The mean was 3. 34.";
  const suggestions = findAbstractDraftSuggestions(draft, title);
  assertEquals(suggestions.map(({ replacement }) => replacement), ["", "g B", undefined]);
  assertEquals(findAbstractDraftSuggestions("The mean was 3.34.\n\nThe next paragraph is valid.", title), []);
});
