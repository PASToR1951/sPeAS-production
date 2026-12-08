import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { extractPdfMetadata } from "../services/pdfMetadataExtraction.ts";
import { confirmPdfDateOverride } from "../services/pdfMetadataReview.ts";
import { PDF_METADATA_VERSION } from "../../shared/pdfMetadata.ts";

const page = (
  text: string,
  number = 1,
  method: "pdf_text" | "ocr" = "pdf_text",
) => ({ text, page: number, method });

Deno.test("title page evidence preserves byline order and distinguishes submission", () => {
  const result = extractPdfMetadata([page(
    "ST. PAUL UNIVERSITY DUMAGUETE\nLearning Strategies Across Grade Levels\nA Thesis\n" +
      "Presented to the Graduate School\nBy\nSr. Helen Malubay, SPC\nMaría Reyes\n" +
      "Defense date: June 2024\nSubmitted: August 2024\nAbstract\nThe study found improvements.",
    2,
  )]);
  assertEquals(result.title?.value, "Learning Strategies Across Grade Levels");
  assertEquals(result.title?.page, 2);
  assertEquals(result.authors?.value, [
    "Sr. Helen Malubay, SPC",
    "María Reyes",
  ]);
  assertEquals(result.publicationDate, undefined);
  assertEquals(result.nearbyDates.map((date) => date.value), [
    { value: "2024-06", precision: "month", label: "defense" },
    { value: "2024-08", precision: "month", label: "submission" },
  ]);
});

Deno.test("publication labels preserve month and year precision", () => {
  for (
    const [line, expected] of [
      ["Publication date: 2022", { value: "2022", precision: "year" }],
      ["Published online: 2022-09", { value: "2022-09", precision: "month" }],
      ["Published 15 Mayo 2022", { value: "2022-05", precision: "month" }],
      ["Published Sep. 2022", { value: "2022-09", precision: "month" }],
      ["Publication date: 2021–2022", undefined],
      ["Publication date: 2022/05", undefined],
      ["Published on 2022-02-31", undefined],
      ["School year: 2021–2022", undefined],
      ["2024 PDF Creation Date", undefined],
    ] as const
  ) {
    assertEquals(
      extractPdfMetadata([page(line)]).publicationDate?.value,
      expected,
      line,
    );
  }
});

Deno.test("header parsing excludes abstract and front matter and preserves OCR evidence", () => {
  const result = extractPdfMetadata([
    page("Acknowledgments\nPublished 2021", 1),
    page(
      "Environmental Education in Ilocos\nBy Ana Dela Cruz and Luis Reyes\nAbstract\nPublished studies from 2020",
      2,
      "ocr",
    ),
  ]);
  assertEquals(result.title?.method, "ocr");
  assertEquals(result.authors?.value, ["Ana Dela Cruz", "Luis Reyes"]);
  assertEquals(result.publicationDate, undefined);
});

Deno.test("conflicting source pages suppress competing values", () => {
  const result = extractPdfMetadata([
    page(
      "School Programs for Young Learners\nAuthors: Ana Reyes\nPublished 2022\nAbstract",
    ),
    page(
      "Student Leadership and Service\nAuthors: Julio Perez\nPublished June 2023\nAbstract",
      2,
    ),
  ]);
  assertEquals(result.title, undefined);
  assertEquals(result.authors, undefined);
  assertEquals(result.publicationDate, undefined);
  assertEquals(result.conflicts, ["title", "authors", "publicationDate"]);
});

Deno.test("date overrides validate source, version, precision, value and reason", () => {
  const flag = Deno.env.get("PDF_METADATA_SUGGESTIONS_ENABLED");
  Deno.env.set("PDF_METADATA_SUGGESTIONS_ENABLED", "true");
  try {
    const suggestions = {
      ...extractPdfMetadata([page("Defense date: June 2024", 3)]),
      sourceSha256: "current",
      version: PDF_METADATA_VERSION,
    };
    const input = {
      sourceSha256: "current",
      version: PDF_METADATA_VERSION,
      nearbyDateIndex: 0,
      reason: "Confirmed with repository staff.",
    };
    const override = confirmPdfDateOverride(
      input,
      suggestions,
      "current",
      "2024-06-01",
      "month",
      "staff-id",
    );
    assertEquals(override?.confirmedBy, "staff-id");
    assertEquals(override?.evidence.page, 3);
    assertEquals(
      confirmPdfDateOverride(
        input,
        suggestions,
        "different",
        "2024-06-01",
        "month",
        "staff-id",
      ),
      null,
    );
    assertEquals(
      confirmPdfDateOverride(
        input,
        suggestions,
        "current",
        "2024-07-01",
        "month",
        "staff-id",
      ),
      null,
    );
    assertEquals(
      confirmPdfDateOverride(
        { ...input, reason: "" },
        suggestions,
        "current",
        "2024-06-01",
        "month",
        "staff-id",
      ),
      null,
    );
  } finally {
    if (flag === undefined) Deno.env.delete("PDF_METADATA_SUGGESTIONS_ENABLED");
    else Deno.env.set("PDF_METADATA_SUGGESTIONS_ENABLED", flag);
  }
});
