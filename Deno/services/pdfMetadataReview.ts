import {
  PDF_METADATA_VERSION,
  type PdfDateOverride,
  type PdfMetadataSuggestions,
} from "../../shared/pdfMetadata.ts";
import { publicationDateValue } from "../../shared/imports.ts";

export const pdfMetadataEnabled = () =>
  Deno.env.get("PDF_METADATA_SUGGESTIONS_ENABLED") === "true";

export function confirmPdfDateOverride(
  input: unknown,
  suggestions: PdfMetadataSuggestions | undefined,
  existingSha256: string | null | undefined,
  date: unknown,
  precision: unknown,
  actorId: string,
): PdfDateOverride | null {
  if (
    !pdfMetadataEnabled() || !suggestions || suggestions.publicationDate ||
    suggestions.conflicts.includes("publicationDate") || !input ||
    typeof input !== "object" ||
    !("reason" in input) || typeof input.reason !== "string" ||
    !("sourceSha256" in input) || input.sourceSha256 !== existingSha256 ||
    input.sourceSha256 !== suggestions.sourceSha256 ||
    !("version" in input) || input.version !== PDF_METADATA_VERSION ||
    input.version !== suggestions.version ||
    !("nearbyDateIndex" in input) ||
    typeof input.nearbyDateIndex !== "number" ||
    !Number.isInteger(input.nearbyDateIndex)
  ) return null;
  const reason = input.reason.trim();
  const evidence = suggestions.nearbyDates[input.nearbyDateIndex];
  if (
    !reason || reason.length > 1000 || !evidence ||
    precision !== evidence.value.precision ||
    date !==
      publicationDateValue(evidence.value.value, evidence.value.precision)
  ) return null;
  return {
    value: evidence.value.value,
    precision: evidence.value.precision,
    evidence,
    sourceSha256: suggestions.sourceSha256,
    reason,
    confirmedBy: actorId,
    confirmedAt: new Date().toISOString(),
  };
}
