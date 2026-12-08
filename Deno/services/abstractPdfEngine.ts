import { createHash } from "node:crypto";
import type { PdfMetadataCandidates } from "../../shared/pdfMetadata.ts";
import { extractPdfMetadata, METADATA_FIRST_PAGES, METADATA_MAX_PAGES, METADATA_OCR_PAGES, METADATA_TIMEOUT_MS, type PdfMetadataPage, readableMetadataText } from "./pdfMetadataExtraction.ts";
import { PDFiumLibrary } from "npm:@hyzyla/pdfium@3.0.0";
import Tesseract from "npm:tesseract.js@7.0.0";
import englishData from "npm:@tesseract.js-data/eng@1.0.0";
import filipinoData from "npm:@tesseract.js-data/fil@1.0.0";
// @ts-types="npm:@types/pngjs@6.0.5"
import { PNG } from "npm:pngjs@7.0.0";
import { join } from "../deps.ts";
import {
  ABSTRACT_EMBEDDED_PAGE_LIMIT,
  ABSTRACT_MAX_TEXT_OUTPUT_BYTES,
  ABSTRACT_OCR_PAGE_LIMIT,
  extractAbstractFromText,
  inspectPdfBytes,
  recoverEmbeddedAbstract,
} from "./abstractExtractionService.ts";
import type {
  AbstractPdfRequest,
  AbstractPdfResult,
} from "./abstractPdfService.ts";

const MAX_PDF_BYTES = 100_000_000;
const MAX_RENDER_PIXELS = 16_000_000;
const OCR_SCALE = 300 / 72;

async function createOcrWorker(
  directory: string,
  languages: string[],
): Promise<Tesseract.Worker> {
  for (const language of languages) {
    const model = language === "eng" ? englishData : filipinoData;
    await Deno.copyFile(
      join(model.langPath, "../4.0.0_best_int", `${language}.traineddata.gz`),
      join(directory, `${language}.traineddata.gz`),
    );
  }
  // Explicit local model paths prevent CDN downloads and avoid writing to the checkout.
  return await Tesseract.createWorker(languages.join("+"), 1, {
    langPath: directory,
    cacheMethod: "none",
    errorHandler: () => {/* The enclosing job returns a sanitized failure. */},
  });
}

export async function runAbstractPdfRequest(
  request: AbstractPdfRequest,
  onMetadata?: (metadata: PdfMetadataCandidates) => void,
): Promise<AbstractPdfResult | null> {
  let library: PDFiumLibrary;
  try {
    library = await PDFiumLibrary.init();
  } catch {
    throw new Error("ABSTRACT_ENGINE_UNAVAILABLE");
  }
  const directory = request.tempDirectory;
  let ocr: Tesseract.Worker | null = null;
  let document: Awaited<ReturnType<PDFiumLibrary["loadDocument"]>> | null =
    null;
  try {
    if (request.action === "verify") {
      try {
        ocr = await createOcrWorker(directory, request.languages);
      } catch {
        throw new Error("ABSTRACT_ENGINE_UNAVAILABLE");
      }
      return null;
    }
    if ((await Deno.stat(request.pdfPath)).size > MAX_PDF_BYTES) {
      throw new Error("ABSTRACT_SOURCE_TOO_LARGE");
    }
    const bytes = await Deno.readFile(request.pdfPath);
    if (request.expectedSha256 &&
        createHash("sha256").update(bytes).digest("hex") !== request.expectedSha256) {
      throw new Error("ABSTRACT_SOURCE_CHANGED");
    }
    const inspection = await inspectPdfBytes(bytes);
    if (!inspection) throw new Error("PDF_INSPECTION_FAILED");
    if (inspection.encrypted) throw new Error("PDF_ENCRYPTED");
    try {
      document = await library.loadDocument(bytes);
    } catch {
      throw new Error("PDF_INSPECTION_FAILED");
    }
    const pageCount = document.getPageCount();
    if (pageCount !== inspection.pageCount) {
      throw new Error("PDF_INSPECTION_FAILED");
    }
    const pages: string[] = [];
    const ocrTextByPage = new Map<number, string>();
    let outputBytes = 0;
    const accountText = (text: string) => {
      outputBytes += new TextEncoder().encode(text).byteLength;
      if (outputBytes > ABSTRACT_MAX_TEXT_OUTPUT_BYTES) throw new Error("ABSTRACT_TEXT_OUTPUT_TOO_LARGE");
      return text;
    };
    const readPage = (number: number) => {
      const page = document!.getPage(number);
      try {
        return accountText(page.getText());
      } finally {
        page.close();
      }
    };
    const recognizePage = async (number: number) => {
      const cached = ocrTextByPage.get(number);
      if (cached !== undefined) return cached;
      ocr ??= await createOcrWorker(directory, request.languages);
      const page = document!.getPage(number);
      try {
        const { originalWidth, originalHeight } = page.getOriginalSize();
        const pixels = Math.floor(originalWidth * OCR_SCALE) * Math.floor(originalHeight * OCR_SCALE);
        if (!Number.isFinite(pixels) || pixels <= 0 || pixels > MAX_RENDER_PIXELS) {
          throw new Error("ABSTRACT_PAGE_TOO_LARGE");
        }
        const bitmap = await page.render({ scale: OCR_SCALE, transparent: false });
        const png = PNG.sync.write({ width: bitmap.width, height: bitmap.height, data: bitmap.data } as PNG);
        const text = accountText((await ocr.recognize(png)).data.text);
        ocrTextByPage.set(number, text);
        return text;
      } finally {
        page.close();
      }
    };
    let metadata: PdfMetadataCandidates | undefined;
    if (request.metadata) {
      const started = Date.now();
      const sources: PdfMetadataPage[] = [];
      const extend = (limit: number) => {
        for (let i = pages.length; i < Math.min(pageCount, limit); i++) {
          const value = readPage(i);
          pages.push(value);
          sources.push({ page: i + 1, method: "pdf_text", text: value });
        }
        return extractPdfMetadata(sources);
      };
      metadata = extend(METADATA_FIRST_PAGES);
      if (!metadata.title || !metadata.authors || !metadata.publicationDate && !metadata.nearbyDates.length) {
        metadata = extend(METADATA_MAX_PAGES);
      }
      onMetadata?.(metadata);
      // Capture near the front, where a paper or thesis header belongs.
      const unreadable = sources.filter((source) => !readableMetadataText(source.text));
      const missingField = () => !metadata?.title || !metadata.authors;
      const needsDateFromEarlierPage = (page: number) => !metadata?.publicationDate &&
        !metadata?.nearbyDates.length && page <= (metadata?.title?.page ?? METADATA_FIRST_PAGES);
      for (const { page } of unreadable.slice(0, METADATA_OCR_PAGES)) {
        if (Date.now() - started >= METADATA_TIMEOUT_MS) break;
        if (!missingField() && !needsDateFromEarlierPage(page)) continue;
        try {
          const value = await recognizePage(page - 1);
          sources.push({ page, method: "ocr", text: value });
          metadata = extractPdfMetadata(sources);
          onMetadata?.(metadata);
        } catch {
          // Keep embedded metadata and let staff fill missing fields.
          break;
        }
      }
      if (request.metadata === "only") return { pageCount, candidate: null, metadata };
    }
    for (let number = pages.length; number < Math.min(pageCount, ABSTRACT_EMBEDDED_PAGE_LIMIT); number++) {
      pages.push(readPage(number));
    }
    const embedded =
      extractAbstractFromText(pages.join("\f"), "pdf_text").candidate;
    if (embedded && /^\p{Ll}/u.test(embedded.text)) {
      embedded.qualityFlags.push("reading_order_needs_review");
      embedded.confidence = Math.min(embedded.confidence, 0.45);
    }
    // Detached drop capitals can leave a lowercase introduction at the start of
    // a candidate when PDF text objects have the wrong reading order. Try the
    // rendered order for that case or an unreadable continuation. Unmapped glyphs
    // alone retain their diagnostic flag without replacing otherwise useful text.
    if (
      embedded && !/^\p{Ll}/u.test(embedded.text) &&
      !embedded.qualityFlags.some((flag) =>
        flag === "continuation_page_unreadable"
      )
    ) return { pageCount, candidate: embedded, metadata };

    try {
      ocr ??= await createOcrWorker(directory, request.languages);
    } catch {
      throw new Error("ABSTRACT_ENGINE_UNAVAILABLE");
    }
    const recognizedPages: string[] = [];
    for (let number = 0; number < Math.min(pageCount, ABSTRACT_OCR_PAGE_LIMIT); number++) {
      recognizedPages.push(await recognizePage(number));
    }
    const recognized = extractAbstractFromText(recognizedPages.join("\f"), "ocr").candidate;
    const recovered = recognized ? recoverEmbeddedAbstract(recognized, pages) : null;
    if (recognized) {
      recognized.qualityFlags.push("ocr_transcription_requires_review");
      recognized.confidence = Math.min(recognized.confidence, 0.95);
    }
    return {
      pageCount,
      candidate: recovered ?? recognized ?? embedded,
      metadata,
    };
  } finally {
    try {
      if (ocr) await (ocr as Tesseract.Worker).terminate();
    } finally {
      document?.destroy();
      library.destroy();
    }
  }
}
