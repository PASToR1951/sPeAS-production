export const PDF_METADATA_VERSION = 1;

export interface PdfEvidence<T> {
  value: T;
  page: number;
  excerpt: string;
  method: "pdf_text" | "ocr";
}
export interface PdfPublicationDate {
  value: string;
  precision: "year" | "month";
}
export interface PdfNearbyDate extends PdfPublicationDate {
  label: "submission" | "defense" | "approval" | "title_page";
}
export interface PdfMetadataCandidates {
  title?: PdfEvidence<string>;
  authors?: PdfEvidence<string[]>;
  publicationDate?: PdfEvidence<PdfPublicationDate>;
  nearbyDates: PdfEvidence<PdfNearbyDate>[];
  conflicts: ("title" | "authors" | "publicationDate")[];
}
export interface PdfMetadataSuggestions extends PdfMetadataCandidates {
  sourceSha256: string;
  version: number;
}
export interface PdfDateOverrideInput {
  sourceSha256: string;
  version: number;
  nearbyDateIndex: number;
  reason: string;
}
export interface PdfDateOverride extends PdfPublicationDate {
  sourceSha256: string;
  evidence: PdfEvidence<PdfNearbyDate>;
  reason: string;
  confirmedBy: string;
  confirmedAt: string;
}

export interface PdfMetadataJob {
  status: "queued" | "processing" | "ready" | "unavailable";
  suggestions?: PdfMetadataSuggestions;
}
