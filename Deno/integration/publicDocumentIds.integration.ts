import { assert, assertEquals, assertMatch, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { client } from "../db/denopost_conn.ts";
import { pool } from "../config/db.ts";
import { routes } from "../routes/index.ts";
import searchRoutes from "../routes/searchRoutes.ts";
import { authorRoutes } from "../routes/authorRoutes.ts";
import { DocumentModel } from "../models/documentModel.ts";
import { fetchDocuments } from "../services/documentService.ts";
import { listAbstractReviews, PublishedAbstractEditError, revisePublishedAbstract } from "../services/abstractReviewService.ts";
import { getSearchSuggestions } from "../services/searchSuggestionService.ts";
import { STORAGE_ROOT } from "../config/storage.ts";
import { Application, join } from "../deps.ts";
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import { unzipSync } from "npm:fflate@0.8.2";

if (Deno.env.get("DENO_ENV") !== "test" || Deno.env.get("PGDATABASE") !== "peas_import_test" ||
  !Deno.env.get("IMPORT_STAGING_ROOT")?.includes("peas-import-test-")) {
  throw new Error("Only the isolated test harness may run this suite");
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
async function request(pattern: string, reference: string | number = "", side?: string) {
  const [routePath] = pattern.split("?");
  const route = routes.find((r) => r.method === "GET" && r.path === routePath);
  assert(route, `Missing route ${pattern}`);
  const ctx = {
    params: { id: String(reference), side }, state: {},
    request: { url: new URL(`http://localhost${pattern.replace(":id", String(reference)).replace(":side", side ?? "")}`), headers: new Headers(), method: "GET" },
    response: { status: 200, headers: new Headers(), body: undefined as any },
  };
  await route.handler(ctx);
  return ctx.response;
}

Deno.test("public UUID migration and routes retain publication boundaries", async (t) => {
  try {
    await Deno.mkdir(join(STORAGE_ROOT, "thesis"), { recursive: true });
    const fixture = await PDFDocument.create();
    fixture.addPage([280, 380]).drawRectangle({ width: 280, height: 380, color: rgb(0.1, 0.5, 0.3) });
    fixture.addPage([280, 380]).drawRectangle({ width: 280, height: 380, color: rgb(0.2, 0.3, 0.6) });
    const pdf = await fixture.save();
    await Deno.writeFile(join(STORAGE_ROOT, "thesis/public-id.pdf"), pdf);
    await client.queryObject(`UPDATE compiled_documents SET foreword='storage/thesis/public-id.pdf',
      cover_file_path='storage/thesis/public-id.pdf', cover_page_count=2, front_cover_page=2, back_cover_page=1`);
    const documents = (await client.queryObject<{ id: number; public_id: string }>("SELECT id, public_id FROM documents ORDER BY id")).rows;
    const compilations = (await client.queryObject<{ id: number; public_id: string }>("SELECT id, public_id FROM compiled_documents ORDER BY id")).rows;
    const paper = (id: number) => documents.find((d) => d.id === id)!.public_id;
    const compiled = (id: number) => compilations.find((d) => d.id === id)!.public_id;

    await t.step("existing records receive distinct UUIDs and new uploads receive stable defaults", async () => {
      const allIds = [...documents, ...compilations].map((r) => r.public_id);
      for (const id of allIds) assertMatch(id, uuid);
      assertEquals(new Set(allIds).size, allIds.length);
      const inserted = (await client.queryObject<{ id: number; public_id: string }>(`INSERT INTO documents
        (title, file_path, document_type) VALUES ('New UUID fixture', '', 'THESIS') RETURNING id, public_id`)).rows[0];
      assertMatch(inserted.public_id, uuid);
      await client.queryObject("UPDATE documents SET title='Renamed UUID fixture' WHERE id=$1", [inserted.id]);
      assertEquals((await client.queryObject<{ public_id: string }>("SELECT public_id FROM documents WHERE id=$1", [inserted.id])).rows[0].public_id, inserted.public_id);
      await assertRejects(() => client.queryObject("UPDATE documents SET public_id=$1::uuid WHERE id=$2", [paper(6), inserted.id]));
    });

    await t.step("metadata, attribution, and PDFs accept both UUIDs and numeric citations", async () => {
      await client.queryObject(`UPDATE documents SET publication_date='2024-04-01', publication_date_precision='month',
        original_program='Master of Arts in Nursing', awarding_institution='Example University' WHERE id=6`);
      for (const reference of [paper(6), 6]) {
        for (const audience of ["guest", "public"]) {
          const response = await request(`/api/${audience}/documents/:id`, reference);
          assertEquals(response.status, 200);
          assertEquals(response.body.document.public_id, paper(6));
          assertEquals(new Date(response.body.document.publication_date).toISOString().slice(0, 10), "2024-04-01");
          assertEquals(response.body.document.publication_date_precision, "month");
          assertEquals(response.body.document.document_type, "THESIS");
          assertEquals(response.body.document.thesis_description, "Master’s thesis");
          assertEquals(response.body.document.awarding_institution, "Example University");
          assertEquals(response.body.document.repository_name, "Paulinian Electronic Archiving System");
          assertEquals(response.body.document.original_program, undefined);
          assertEquals((await request(`/api/${audience}/documents/:id/authors`, reference)).status, 200);
        }
        const response = await request("/api/public/documents/:id/download", reference);
        assertEquals(response.status, 200);
        assertEquals(response.headers.get("content-type"), "application/pdf");
        assert(response.body instanceof ReadableStream);
        assertEquals(response.headers.get("content-length"), String(pdf.length));
        assertEquals(await new Response(response.body).bytes(), pdf);
        const inline = await request("/api/public/documents/:id/inline", reference);
        assertEquals(inline.status, 200);
        assertEquals(inline.headers.get("content-type"), "application/pdf");
        assertEquals(inline.headers.get("content-disposition"), "inline");
        assertEquals(await new Response(inline.body).bytes(), pdf);
      }
    });

    await t.step("private, pending, deleted, and nonpublic-parent papers stay unavailable", async () => {
      for (const id of [7, 9, 10, 12, 13, 14, 15]) {
        for (const pattern of ["/api/guest/documents/:id", "/api/public/documents/:id", "/api/guest/documents/:id/authors", "/api/public/documents/:id/authors", "/api/public/documents/:id/download", "/api/public/documents/:id/inline"]) {
          assertEquals((await request(pattern, paper(id))).status, 404, `${pattern}: ${id}`);
        }
      }
      assertEquals((await request("/api/guest/documents/:id", crypto.randomUUID())).status, 404);
      assertEquals((await request("/api/public/documents/:id/download", "6 OR 1=1")).status, 404);
    });

    await t.step("compiled metadata, children, items, foreword, and cover accept UUIDs", async () => {
      for (const audience of ["guest", "public"]) {
        const publishedPaper = await request(`/api/${audience}/documents/:id`, paper(11));
        assertEquals(publishedPaper.body.document.parent_issue, {
          id: compiled(8), category: "CONFLUENCE", volume: 1, issue_number: null,
          start_year: 2024, end_year: 2025, label: "CONFLUENCE · 2024-2025 · Vol. 1",
        });
        const metadata = await request(`/api/${audience}/compiled-documents/:id`, compiled(8));
        assertEquals(metadata.status, 200);
        assertEquals(metadata.body.public_id, compiled(8));
        const children = await request(`/api/${audience}/compiled-documents/:id/children`, compiled(8));
        assertEquals(children.status, 200);
        assertEquals(children.body.map((d: any) => d.public_id), [paper(11)]);
        const items = await request(`/api/${audience}/compiled-documents/:id/items`, compiled(8));
        assertEquals(items.body.items.map((d: any) => d.document_id), [11]);
      }
      for (const suffix of ["foreword/download", "cover/download"]) {
        const response = await request(`/api/public/compiled-documents/:id/${suffix}`, compiled(8));
        assertEquals(response.status, 200);
        assertEquals(await new Response(response.body).bytes(), pdf);
      }
      for (const id of [9, 10]) {
        for (const suffix of ["", "/children", "/items", "/foreword/download", "/cover/download"]) {
          assertEquals((await request(`/api/public/compiled-documents/:id${suffix}`, compiled(id))).status, 404);
        }
      }
    });

    await t.step("legacy nested compilation metadata excludes private and pending children", async () => {
      const original = DocumentModel.getById;
      DocumentModel.getById = async (id) => {
        const row = await original.call(DocumentModel, id);
        return row && id === 8 ? { ...row, is_compiled: true } : row;
      };
      try {
        const response = await request("/api/guest/documents/:id", paper(8));
        assertEquals(response.status, 200);
        assertEquals(response.body.document.contained_documents.map((d: any) => d.public_id), [paper(11)]);
      } finally { DocumentModel.getById = original; }
    });

    await t.step("compilation ZIP and cover images use only published files", async () => {
      const coverRoute = "/api/public/compiled-documents/:id/cover/image/:side";
      const zipRoute = "/api/public/compiled-documents/:id/compilation/download";
      const front = await request(coverRoute, compiled(8), "front");
      const back = await request(coverRoute, 8, "back");
      for (const response of [front, back]) {
        assertEquals(response.status, 200);
        assertEquals(response.headers.get("content-type"), "image/webp");
        assertEquals(new TextDecoder().decode(response.body.subarray(8, 12)), "WEBP");
      }
      assert(front.body.some((byte: number, index: number) => byte !== back.body[index]));
      assertEquals((await request(coverRoute, compiled(8), "3")).status, 404);
      const download = await request(zipRoute, compiled(8));
      assertEquals(download.status, 200);
      assertEquals(download.headers.get("content-type"), "application/zip");
      assertMatch(download.headers.get("content-disposition")!, /attachment; filename="confluence-vol-1-2024-2025\.zip"/);
      const entries = unzipSync(new Uint8Array(await new Response(download.body).arrayBuffer()));
      assertEquals(Object.keys(entries), ["front-cover.webp", "back-cover.webp", "foreword.pdf", "papers/1-public-child-uuid-fixture.pdf"]);
      assertEquals(entries["front-cover.webp"], front.body);
      assertEquals(entries["back-cover.webp"], back.body);
      assertEquals(entries["papers/1-public-child-uuid-fixture.pdf"], pdf);
      for (const id of [9, 10]) {
        assertEquals((await request(coverRoute, compiled(id), "front")).status, 404);
        assertEquals((await request(zipRoute, compiled(id))).status, 404);
      }
    });

    await t.step("published corrections refresh paper and search together and retain revision history", async () => {
      const editor = "abstract-correction-fixture";
      await client.queryArray("INSERT INTO users (id, email, name, role) VALUES ($1, 'abstract-review@example.invalid', 'Abstract Editor Fixture', 'admin')", [editor]);
      const [historical] = await listAbstractReviews("document", 8);
      assertEquals(historical.publishedEdit?.customSummary, "Distinct historical summary");
      for (const id of [6, 11]) {
        const [original] = await listAbstractReviews("document", id);
        assert(original.publishedEdit);
        assertEquals(original.publishedEdit.customSummary, null);
        const edit = {
          version: original.publishedEdit.version, abstract: "Reviewed abstract with an improved phrase.",
          reason: "Compared the source page", customSummary: id === 11 ? "Intentional short summary" : null,
        };
        await assertRejects(() => revisePublishedAbstract(id, "unknown-reviewer-fixture", edit));
        const [retained] = await listAbstractReviews("document", id);
        assertEquals(retained.currentAbstract, "Before correction");
        assertEquals(retained.publishedEdit?.history, []);
        const changed = await revisePublishedAbstract(id, editor, edit);
        assertEquals(changed.currentAbstract, edit.abstract);
        assertEquals(changed.publishedEdit?.history[0].previousAbstract, "Before correction");
        assertEquals(changed.publishedEdit?.history[0].previousMethod, "pdf_text");
        assertEquals(changed.publishedEdit?.history[0].reason, edit.reason);
        assertEquals((await request("/api/guest/documents/:id", paper(id))).body.document.abstract, edit.abstract);
        const result = await fetchDocuments({ publicOnly: true, search: "improved phrase", limit: 100 });
        assertEquals(result.documents.find((doc) => doc.id === id && !doc.is_compiled)?.search_excerpt, edit.customSummary ?? edit.abstract);
        await assertRejects(() => revisePublishedAbstract(id, editor, { ...edit, abstract: "Stale edit" }), PublishedAbstractEditError, "changed");
        await assertRejects(() => revisePublishedAbstract(id, editor, { ...edit, reason: "" }), PublishedAbstractEditError);
        assertEquals((await request("/api/guest/documents/:id", paper(id))).body.document.abstract, edit.abstract);
      }
      assertEquals((await fetchDocuments({ publicOnly: true, search: "Before correction" })).documents.length, 0);
      await assertRejects(() => revisePublishedAbstract(7, editor, { version: "1", abstract: "Test", reason: "Test", customSummary: null }), PublishedAbstractEditError, "not found");
    });

    await t.step("browse and autocomplete publish UUID references", async () => {
      const result = await fetchDocuments({ publicOnly: true });
      assert(result.documents.length > 0);
      for (const record of result.documents) assertMatch(record.public_id!, uuid);
      const { suggestions } = await getSearchSuggestions("UUID");
      assert(suggestions.work.length > 0);
      for (const work of suggestions.work) assertMatch(new URL(work.href, "http://localhost").searchParams.get("id")!, uuid);
    });

    await t.step("topic search returns public papers and their issue as JSON", async () => {
      const { rows: [{ id: topicId }] } = await client.queryObject<{ id: number }>(`
        INSERT INTO topics (name, normalized_name, status)
        VALUES ('Education fixture', 'education fixture', 'approved') RETURNING id
      `);
      await client.queryObject(`
        INSERT INTO document_topics (document_id, topic_id)
        SELECT id, $1 FROM documents WHERE id IN (6, 7, 11, 12)
      `, [topicId]);

      const response = await request(`/api/documents?page=1&size=8&sort=latest&topic=${topicId}`);
      assertEquals(response.status, 200, response.body.message);
      assertEquals(response.body.paperCount, 2);
      assertEquals(response.body.issueCount, 1);
      assertEquals(response.body.documents.map((d: { public_id: string }) => d.public_id).sort(),
        [paper(6), paper(11), compiled(8)].sort());
      const child = response.body.documents.find((d: { public_id: string }) => d.public_id === paper(11));
      assertEquals(child.parent_compiled_id, 8);
      assertEquals(child.parent_issue.id, compiled(8));
    });

    await t.step("keyword links resolve by name and ID and only show matching public records", async () => {
      const { rows: [keyword, privateKeyword] } = await client.queryObject<{ id: number }>(`
        INSERT INTO keywords (term, normalized_term)
        VALUES ('Student Nurses', 'student nurses'), ('Private classification fixture', 'private classification fixture') RETURNING id
      `);
      await client.queryObject(`INSERT INTO document_keywords (document_id, keyword_id)
        VALUES (6, $1), (7, $1), (12, $1), (14, $1), (7, $2)`, [keyword.id, privateKeyword.id]);

      for (const term of ["Student+Nurses", String(keyword.id)]) {
        const { body } = await request(`/api/documents?keyword=${term}`);
        assertEquals(body.keywordName, "Student Nurses");
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [paper(6)]);
      }
      const { suggestions } = await getSearchSuggestions("Student    Nurses", "THESIS");
      assertEquals(suggestions.keyword[0]?.description, "Keyword · 1 public work");

      const { body: noMatches } = await request(`/api/documents?keyword=${keyword.id}&category=DISSERTATION&page=99`);
      assertEquals(noMatches.keywordName, "Student Nurses");
      assertEquals(noMatches.totalCount, 0);
      assertEquals(noMatches.currentPage, 1);
      const { body: privateMatches } = await request(`/api/documents?keyword=${privateKeyword.id}`);
      assertEquals(privateMatches.keywordName, undefined);
      assertEquals(privateMatches.totalCount, 0);

      await client.queryObject("INSERT INTO document_keywords (document_id, keyword_id) VALUES (11, $1)", [keyword.id]);
      const { body: matchingIssue } = await request(`/api/documents?keyword=${keyword.id}&category=CONFLUENCE&doc_types=compiled`);
      assertEquals(matchingIssue.documents.map((row: { public_id: string }) => row.public_id), [compiled(8)]);
      const { body: matchingTheses } = await request(`/api/documents?keyword=${keyword.id}&category=THESIS&doc_types=single`);
      assertEquals(matchingTheses.documents.map((row: { public_id: string }) => row.public_id), [paper(6), paper(11)]);
    });

    await t.step("query variants work in results and suggestions, and dates and paging share the same order", async () => {
      await client.queryObject(`UPDATE documents SET title='Students’ Perceived Progress', publication_date='2022-06-15' WHERE id=6`);
      await client.queryObject(`UPDATE documents SET publication_date='2024-08-15' WHERE id=8`);
      await client.queryObject(`WITH inserted AS (INSERT INTO authors(full_name) VALUES ('Jane Iñigo') RETURNING id)
        INSERT INTO document_authors(document_id, author_id, author_order) SELECT 6, id, 1 FROM inserted`);

      for (const query of ["Students’ Perceived", "Students' Perceived", "jAnE    Inigo"]) {
        const { body } = await request(`/api/documents?search=${encodeURIComponent(query)}`);
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [paper(6)]);
        const { suggestions } = await getSearchSuggestions(query);
        assertEquals(suggestions.work[0]?.label, "Students’ Perceived Progress");
        if (query.includes("Inigo")) {
          assertEquals(suggestions.author[0]?.label, "Jane Iñigo");
          assertMatch(suggestions.author[0].description, /1 public work$/);
        }
      }
      const searchApp = new Application();
      searchApp.use(searchRoutes.routes());
      const response = await searchApp.handle(
        new Request("http://localhost/api/search/suggestions?q=student&category=All&limit=8"),
      );
      assert(response);
      assertEquals(response.status, 200);
      const autocomplete = await response.json();
      assertEquals(autocomplete.suggestions.work[0]?.label, "Students’ Perceived Progress");
      assertEquals((await request("/api/documents?search=%25%25")).body.totalCount, 0);
      assertEquals((await getSearchSuggestions("%%")).total, 0);

      for (const [sort, expected] of [["latest", [compiled(8), paper(8), paper(6)]], ["earliest", [paper(6), paper(8), compiled(8)]]] as const) {
        const { body } = await request(`/api/documents?size=1&sort=${sort}&page=2`);
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [expected[1]]);
        const { body: all } = await request(`/api/documents?sort=${sort}`);
        assertEquals(all.documents.map((row: { public_id: string }) => row.public_id), [...expected]);
      }
      const { body } = await request("/api/documents?category=THESIS&size=1&sort=latest&page=99");
      assertEquals(body.totalCount, 2);
      assertEquals(body.currentPage, 2);
      assertEquals(body.documents[0].public_id, paper(6));
    });

    await t.step("spelling recovery offers a unique public match under the same filters", async () => {
      const { rows: [topic] } = await client.queryObject<{ id: number }>(`
        INSERT INTO topics (name, normalized_name, status)
        VALUES ('Nursing', 'nursing', 'approved') RETURNING id
      `);
      await client.queryObject("INSERT INTO document_topics (document_id, topic_id) VALUES (6, $1), (11, $1)", [topic.id]);
      await client.queryObject("UPDATE documents SET title='Riverton nursing record' WHERE id=7");
      const base = "/api/documents?suggest_spelling=true&category=THESIS&year=2022";
      for (const typo of ["nursnig", "nursng", "nurssing", "nursimg"]) {
        const { body } = await request(`${base}&topic=${topic.id}&search=${typo}`);
        assertEquals(body.totalCount, 0);
        assertEquals(body.spellingSuggestion, "nursing");
      }
      const { body: exact } = await request(`${base}&topic=${topic.id}&search=nursing`);
      assertEquals(exact.documents.map((row: { public_id: string }) => row.public_id), [paper(6)]);
      assertEquals(exact.spellingSuggestion, undefined);
      const issues = "/api/documents?suggest_spelling=true&category=CONFLUENCE&doc_types=compiled";
      assertEquals((await request(`${issues}&search=nursnig`)).body.spellingSuggestion, "nursing");
      const { body: correctedIssue } = await request(`${issues}&search=nursing`);
      assertEquals(correctedIssue.documents.map((row: { public_id: string }) => row.public_id), [compiled(8)]);
      for (const query of [
        "/api/documents?search=nursnig",
        "/api/documents?suggest_spelling=true&category=DISSERTATION&search=nursnig",
        "/api/documents?suggest_spelling=true&year=1900&search=nursnig",
        "/api/documents?suggest_spelling=true&search=rivertno",
        `${base}&search=nursnig+therapies`,
        `${base}&search=%CC%81`,
      ]) {
        const { body } = await request(query);
        assertEquals(body.totalCount, 0);
        assertEquals(body.spellingSuggestion, undefined);
      }

      await client.queryObject("UPDATE documents SET title='Caring and Daring research' WHERE id=6");
      assertEquals((await request(`${base}&search=varing`)).body.spellingSuggestion, undefined);
    });

    await t.step("autocomplete and submitted searches return contextual and corrected works", async () => {
      const { rows: [topic] } = await client.queryObject<{ id: number }>(`
        INSERT INTO topics (name, normalized_name, status)
        VALUES ('Education', 'education', 'approved') RETURNING id
      `);
      await client.queryObject("INSERT INTO document_topics (document_id, topic_id) VALUES (6, $1)", [topic.id]);
      await client.queryObject("UPDATE documents SET title='Barriers to learning', abstract='Pupils reported unequal access to classrooms.' WHERE id=6");
      const phrase = "Find studies about educational access";
      const base = "/api/documents?contextual_search=true&suggest_spelling=true&category=THESIS&year=2022";
      for (const [query, spelling, ids] of [[phrase, undefined, [6]], ["educatoin", "education", [6, 11]]] as const) {
        const { body } = await request(`${base}&search=${encodeURIComponent(query)}`);
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [paper(6)]);
        assertEquals(body.spellingSuggestion, spelling);

        const matches = await getSearchSuggestions(query, "THESIS");
        assertEquals(matches.suggestions.work.map((work) => work.href).sort(), ids.map((id) => `/pages/guest-single.html?id=${paper(id)}`).sort());
        assertEquals(matches.spellingSuggestion, spelling);
      }
      assertEquals((await getSearchSuggestions("educatoin", "DISSERTATION")).suggestions.work, []);
      assertEquals((await request("/api/documents?contextual_search=true&suggest_spelling=true&year=1900&search=educatoin")).body.totalCount, 0);
      assertEquals((await request(`${base}&search=education+astronomy`)).body.totalCount, 0);
      assertEquals((await request(`${base}&search=rivertno`)).body.totalCount, 0);
    });

    await t.step("public author profiles expose degree program independently of biography", async () => {
      const { rows: [author] } = await client.queryObject<{ id: string }>(`
        INSERT INTO authors (full_name, degree_program, biography, email)
        VALUES ('Author education fixture', 'Master of Arts in Nursing (MAN)', 'Public bio', 'private@example.test')
        RETURNING id::text
      `);
      await client.queryObject("INSERT INTO document_authors (document_id, author_id, author_order) VALUES (6, $1::uuid, 2)", [author.id]);
      const app = new Application();
      app.use(authorRoutes);
      const response = await app.handle(new Request(`http://localhost/api/authors/${author.id}/profile`));
      assertEquals(response?.status, 200);
      const { author: publicAuthor } = await response!.json();
      assertEquals(publicAuthor.degreeProgram, "Master of Arts in Nursing (MAN)");
      assertEquals(publicAuthor.biography, "Public bio");
      assertEquals(publicAuthor.email, undefined);
    });

    await t.step("public search shows matching papers once and keeps direct issue discovery", async () => {
      const { rows: [keyword] } = await client.queryObject<{ id: number }>(`
        INSERT INTO keywords (term, normalized_term)
        VALUES ('By-Term Scheme', 'by-term scheme') RETURNING id
      `);
      await client.queryObject("INSERT INTO document_keywords (document_id, keyword_id) VALUES (11, $1), (12, $1)", [keyword.id]);

      for (const filter of [`keyword=${keyword.id}`, "keyword=By-Term+Scheme", "search=By-Term+Scheme&contextual_search=true"]) {
        const { body } = await request(`/api/documents?${filter}&size=1`);
        assertEquals([body.totalCount, body.paperCount, body.issueCount, body.totalPages], [1, 1, 0, 1]);
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [paper(11)]);
        assertEquals(body.documents[0].parent_issue.id, compiled(8));
      }

      for (const filter of ["category=CONFLUENCE", `search=${encodeURIComponent("CONFLUENCE Vol. 1 (2024-2025)")}`]) {
        const { body } = await request(`/api/documents?${filter}`);
        assertEquals([body.totalCount, body.paperCount, body.issueCount], [1, 0, 1], filter);
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [compiled(8)]);
      }

      await client.queryObject("UPDATE documents SET is_public = TRUE WHERE id = 12");
      for (const page of [1, 2]) {
        const { body } = await request(`/api/documents?keyword=${keyword.id}&size=1&page=${page}`);
        assertEquals([body.totalCount, body.paperCount, body.issueCount, body.totalPages], [2, 2, 0, 2]);
        assertEquals(body.documents.map((row: { public_id: string }) => row.public_id), [paper(10 + page)]);
        assertEquals(body.documents[0].parent_issue.id, compiled(8));
      }
    });

    await t.step("browse counts distinct authors on public issue papers only", async () => {
      await client.queryObject(`
        WITH inserted AS (
          INSERT INTO authors(full_name)
          VALUES ('Standalone author fixture'), ('Public issue author fixture'), ('Private issue author fixture')
          RETURNING id, full_name
        )
        INSERT INTO document_authors(document_id, author_id, author_order)
        SELECT source.document_id, inserted.id, source.author_order
        FROM (VALUES
          (8, 'Standalone author fixture', 1),
          (11, 'Public issue author fixture', 1),
          (12, 'Public issue author fixture', 1),
          (13, 'Private issue author fixture', 1)
        ) source(document_id, full_name, author_order)
        JOIN inserted USING (full_name)
      `);
      const { body } = await request("/api/documents");
      const results = body.documents as Awaited<ReturnType<typeof fetchDocuments>>["documents"];
      assertEquals(results.find((row) => row.public_id === paper(8))?.authors.map((author) => author.full_name), ["Standalone author fixture"]);
      const issue = results.find((row) => row.public_id === compiled(8));
      assertEquals(issue?.authors, []);
      assertEquals(issue?.issue_author_names, ["Public issue author fixture"]);
    });
    await t.step("a thesis can recommend an individual Synergy paper and respects publication holds", async () => {
      const route = "/api/guest/documents/:id/related";
      const title = "Café botany orchid pollination";
      await client.queryObject("UPDATE compiled_documents SET category='SYNERGY' WHERE id=8");
      await client.queryObject("UPDATE documents SET document_type='SYNERGY' WHERE id=11");
      await client.queryObject("UPDATE documents SET title=$1, abstract='Orchid pollination in tropical botany' WHERE id IN (6,7,9,10,11,13,14,15)", [title]);
      await client.queryObject(`
        WITH keyword AS (
          INSERT INTO keywords(term, normalized_term)
          VALUES ('Orchid Pollination', 'orchid pollination') RETURNING id
        )
        INSERT INTO document_keywords(document_id, keyword_id)
        SELECT paper.id, keyword.id FROM keyword CROSS JOIN (VALUES (6), (11)) AS paper(id)
      `);
      const { rows: candidates } = await client.queryObject<{ public_id: string; year: number }>(`
        INSERT INTO documents(title, abstract, file_path, document_type, publication_date, review_status, is_public)
        SELECT $1, 'Orchid pollination in tropical botany', '', 'DISSERTATION', make_date(year, 1, 1), 'approved', TRUE
        FROM generate_series(2020, 2022) AS year
        RETURNING public_id, EXTRACT(YEAR FROM publication_date)::int AS year
      `, [title]);
      await client.queryObject(`
        INSERT INTO documents(title, file_path, document_type, is_public)
        SELECT 'Unconnected astronomy ' || n, '', 'THESIS', TRUE FROM generate_series(1, 15) AS n
      `);
      await client.queryObject(`
        WITH topic AS (
          INSERT INTO topics(name, normalized_name, status)
          VALUES ('Broad topic fixture', 'broad topic fixture', 'approved') RETURNING id
        )
        INSERT INTO document_topics(document_id, topic_id)
        SELECT paper.id, topic.id FROM topic CROSS JOIN (VALUES (6), (8)) AS paper(id)
      `);
      candidates.sort((a, b) => b.year - a.year);
      const { body, headers } = await request(route, paper(6));
      assertEquals(headers.get("cache-control"), "no-store");
      assertEquals(body.items.map((item: { publicId: string }) => item.publicId), [
        paper(11), candidates[0].public_id, candidates[1].public_id,
      ]);
      assertEquals(body.items[0], {
        publicId: paper(11), title, authors: ["Public issue author fixture"], year: null,
        sharedKeyword: "Orchid Pollination",
      });
      assertEquals(body.items[1].sharedKeyword, null);
      const { body: synergyPaper } = await request("/api/guest/documents/:id", body.items[0].publicId);
      assertEquals(synergyPaper.document.parent_issue.id, compiled(8));
      assertEquals(synergyPaper.document.parent_issue.category, "SYNERGY");
      assertEquals((await request(route, 6)).body, body);
      assertEquals((await request(route, paper(8))).body, { items: [] });
      for (const id of [7, 9, 10, 13, 14, 15]) {
        assertEquals((await request(route, paper(id))).status, 404);
      }

      await client.queryObject("UPDATE compiled_documents SET contents_needs_resolution = TRUE WHERE id = 8");
      assertEquals((await request(route, paper(11))).status, 404);
      const afterHold = await request(route, paper(6));
      assertEquals(afterHold.body.items.map((item: { publicId: string }) => item.publicId),
        candidates.map((candidate) => candidate.public_id));
    });
  } finally { await pool.end(); }
});
