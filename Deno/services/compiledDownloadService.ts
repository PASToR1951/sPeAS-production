import { Zip, ZipPassThrough } from "npm:fflate@0.8.2";
import { client } from "../db/denopost_conn.ts";
import {
  PaperViewerError,
  renderPaperPageAsWebp,
} from "./paperViewerService.ts";
import {
  publicPdfFileName,
  storedPublicPdfSource,
} from "./publicPdfService.ts";

export async function publicCompilationFiles(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const { rows } = await client.queryObject<{
    category: string;
    volume: number;
    start_year: number;
    end_year: number;
    cover_file_path: string | null;
    front_cover_page: number | null;
    back_cover_page: number | null;
    foreword: string | null;
  }>(
    `
    SELECT category, volume, start_year, end_year, cover_file_path, front_cover_page, back_cover_page, foreword
    FROM compiled_documents
    WHERE id = $1 AND deleted_at IS NULL AND review_status = 'approved'
  `,
    [id],
  );
  return rows[0] ?? null;
}

type CompilationFiles = NonNullable<
  Awaited<ReturnType<typeof publicCompilationFiles>>
>;
export type CoverSide = "front" | "back";

export async function compiledCoverImage(
  id: number,
  compilation: CompilationFiles,
  side: CoverSide,
) {
  const page = side === "front"
    ? compilation.front_cover_page
    : compilation.back_cover_page;
  if (!page || page < 1) return null;
  const source = await storedPublicPdfSource(compilation.cover_file_path);
  if (!source) return null;
  try {
    return (await renderPaperPageAsWebp(
      `compiled-cover-${id}`,
      source.path,
      page,
    )).bytes;
  } catch (error) {
    if (!(error instanceof PaperViewerError) || error.status >= 500) {
      console.error("Compilation cover rendering failed", { id, side, error });
    }
    return null;
  }
}

export async function publicCompilationPdfs(
  id: number,
  foreword: string | null,
) {
  const { rows } = await client.queryObject<{
    id: number;
    title: string;
    file_path: string;
    position: number | null;
  }>(
    `
    SELECT d.id, d.title, d.file_path, item.position
    FROM documents d
    JOIN compiled_documents p ON p.id = d.compiled_parent_id
    LEFT JOIN compiled_document_items item ON item.document_id = d.id AND item.compiled_document_id = p.id
    WHERE p.id = $1 AND p.review_status = 'approved' AND p.deleted_at IS NULL AND NOT p.contents_needs_resolution
      AND d.deleted_at IS NULL AND d.review_status = 'approved' AND d.is_public = TRUE
    ORDER BY item.position NULLS LAST, d.id
  `,
    [id],
  );
  // Older compilations can link their papers through the parent ID alone.
  const papers = rows.some((row) => row.position !== null)
    ? rows.filter((row) => row.position !== null)
    : rows;
  // Bound concurrent signature checks as well as the ZIP stream itself.
  const files: { name: string; path: string; size: number }[] = [];
  for (const [index, paper] of papers.entries()) {
    const source = await storedPublicPdfSource(paper.file_path);
    if (source) files.push({
      ...source,
      name: `papers/${
        String(index + 1).padStart(String(papers.length).length, "0")
      }-${publicPdfFileName(paper.title, `paper-${paper.id}`)}`,
    });
  }
  if (!files.length) return files;
  const preface = await storedPublicPdfSource(foreword);
  return preface ? [{ ...preface, name: "foreword.pdf" }, ...files] : files;
}

type ArchiveEntry =
  & { name: string }
  & ({ path: string } | { bytes: Uint8Array });

export async function* streamCompilationZip(files: ArchiveEntry[]) {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const file of files) {
    const entry = new ZipPassThrough(file.name);
    zip.add(entry);
    yield* chunks.splice(0);
    if ("path" in file) {
      const source = await Deno.open(file.path);
      for await (const chunk of source.readable) {
        entry.push(chunk);
        yield* chunks.splice(0);
      }
      entry.push(new Uint8Array(), true);
    } else {
      entry.push(file.bytes, true);
    }
    yield* chunks.splice(0);
  }
  zip.end();
  yield* chunks;
}
