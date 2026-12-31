import { expect, test, type Page, type Route } from "@playwright/test";
import { source as axeSource } from "axe-core";
import { emptyUploadReview, type UploadJob } from "../../../shared/uploadReview";

function createPdf(pageCount = 2) {
  const pageIds = Array.from({ length: pageCount }, (_, index) => index + 3);
  const contentIds = Array.from({ length: pageCount }, (_, index) => pageCount + index + 3);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`,
    ...pageIds.map((_, index) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentIds[index]} 0 R >>`),
    ...contentIds.map(() => "<< /Length 3 >>\nstream\nq Q\nendstream"),
  ];
  let source = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(source, "ascii"));
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(source, "ascii");
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  source += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(source, "ascii");
}

test.describe("guided upload workflow", () => {
  test.beforeEach(async ({ page }) => {
    await mockWorkspace(page, "admin");
    await mockUploadApis(page);
  });

  test("a busy preparation checks the upload ID before allowing another transfer", async ({ page }) => {
    let sent = 0;
    let uploadId = "";
    await page.route("**/api/content/upload", async (route) => {
      sent++;
      uploadId = route.request().headers()["x-upload-id"];
      await route.fulfill({ status: 503, headers: { "Retry-After": "1" }, json: { code: "TRAFFIC_BUSY" } });
    });
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await page.getByLabel("Document file", { exact: true }).setInputFiles({ name: "shared.pdf", mimeType: "application/pdf", buffer: createPdf() });
    await page.getByRole("button", { name: "Prepare PDF", exact: true }).click();
    const check = page.getByRole("button", { name: "Check upload status" });
    await expect(check).toBeDisabled();
    expect(uploadId).toBeTruthy();
    const checked = page.waitForRequest((request) => request.url().endsWith("/api/content/upload/jobs/" + uploadId));
    await check.click();
    expect((await checked).method()).toBe("GET");
    await expect(page.getByRole("button", { name: "Retry PDF preparation" })).toBeEnabled();
    expect(sent).toBe(1);
  });

  test("an uncertain save reconciles the linked record without a duplicate write", async ({ page }) => {
    let sent = 0;
    await prepareSingleDocument(page, "Recovery fixture");
    await page.route("**/api/documents", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent++;
      const id = route.request().postDataJSON().upload_job_id;
      mockJobs.get(page)!.get(id).documentId = 42;
      await route.fulfill({ status: 503, headers: { "Retry-After": "1" }, json: { code: "TRAFFIC_BUSY" } });
    });
    const save = page.getByRole("button", { name: "Save privately for review" });
    await save.click();
    const check = page.getByRole("button", { name: "Check saved record" });
    await expect(check).toBeDisabled();
    await expect(save).toBeDisabled();
    await check.click();
    await expect(page.getByText(/Record 42 already exists/)).toBeVisible();
    await expect(save).toBeDisabled();
    expect(sent).toBe(1);
  });

  test("applies metadata field by field and confirms replacing a title", async ({ page }) => {
    await page.route("**/api/content/upload/capabilities", (route) => route.fulfill({ json: {
      uploadReview: true, stitching: true, nonPdfConversion: true, metadataSuggestions: true,
    } }));
    await page.route("**/api/content/upload/jobs/**", async (route) => {
      const id = new URL(route.request().url()).pathname.split("/")[5];
      const job = mockJobs.get(page)?.get(id);
      if (!job?.result || route.request().method() !== "GET" || route.request().url().includes("/assets/")) {
        return route.fallback();
      }
      const evidence = { page: 1, method: "pdf_text" as const, excerpt: "Printed source evidence" };
      return route.fulfill({ json: {
        ...job,
        result: { ...job.result, metadataExtraction: { status: "ready", suggestions: {
          version: 1, sourceSha256: "fixture", conflicts: [], nearbyDates: [],
          title: { ...evidence, value: "Printed Paper Title" },
          authors: { ...evidence, value: ["Juan Dela Cruz", "Maria Santos"] },
          publicationDate: { ...evidence, value: { value: "2024", precision: "year" } },
        } } },
      } });
    });
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);
    const suggestions = page.getByRole("region", { name: "PDF metadata suggestions" });
    await expect(suggestions.getByRole("link", { name: "PDF page 1" }).first()).toHaveAttribute("href", /#page=1$/);
    await expect(page.locator("#single-title")).toHaveValue("");
    await page.locator("#single-title").fill("Staff-entered title");
    await suggestions.getByRole("button", { name: "Apply title" }).click();
    await expect(page.locator("#single-title")).toHaveValue("Staff-entered title");
    await suggestions.getByRole("button", { name: "Confirm replacement" }).click();
    await expect(page.locator("#single-title")).toHaveValue("Printed Paper Title");
    await suggestions.getByRole("button", { name: "Apply matched authors" }).click();
    const names = page.getByRole("list", { name: "Selected authors" }).getByRole("listitem");
    await expect(names.nth(0)).toContainText("Juan Dela Cruz");
    await expect(names.nth(1)).toContainText("Maria Santos");
    await suggestions.getByRole("button", { name: "Apply 2024" }).click();
    await expect(page.locator("#single-year")).toHaveValue("2024");
    await expect(page.getByRole("combobox", { name: "Publication month" })).toContainText("Year only");
    await page.getByRole("button", { name: "Add classification" }).click();
    await expect(page.getByRole("heading", { name: "Classification" })).toBeVisible();
  });

  test("single document validates and saves privately with month precision", async ({ page }) => {
    let abstractStatusRequests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/admin/abstract-reviews")) abstractStatusRequests += 1;
    });
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);
    await expect(page.getByRole("heading", { name: "Document details" })).toBeVisible();
    await expect(page.locator("#single-abstract")).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /Automatic extraction/ })).toBeChecked();
    await expect(page.getByText("Estimated processing time: up to about 3 minutes", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Add classification" }).click();
    await expect(page.getByText("Enter a title.", { exact: true })).toBeVisible();
    await expect(page.locator("#single-title")).toBeFocused();

    await page.locator("#single-title").fill("Community Health Survey");
    await page.getByRole("combobox", { name: "Add author" }).click();
    await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
    await page.getByRole("combobox", { name: "Add author" }).click();
    await page.getByRole("button", { name: "Add new author" }).click();
    await page.locator("#single-authors-new-name").fill("simon riley");
    await page.getByRole("button", { name: "Add author" }).click();
    await expect(page.getByRole("list", { name: "Selected authors" })).toContainText("Juan Dela Cruz");
    await expect(page.getByRole("list", { name: "Selected authors" })).toContainText("Simon Riley");
    await expect(page.getByRole("combobox", { name: "Add author" })).toBeFocused();
    await page.getByRole("combobox", { name: "Add author" }).press("Escape");
    await page.getByRole("radio", { name: /Manual entry/ }).check();
    await page.getByRole("button", { name: "Add classification" }).click();
    await expect(page.locator("#single-abstract")).toBeFocused();
    await page.locator("#single-abstract").fill("A manually confirmed abstract for the community health survey.");
    await page.getByRole("combobox", { name: "Publication month" }).click();
    await page.getByRole("option", { name: "August" }).click();
    await page.locator("#single-year").fill("2026");
    await page.getByRole("button", { name: "Add classification" }).click();
    await expect(page.getByRole("heading", { name: "Classification" })).toBeVisible();
    await expect(page.getByText("Research agendas", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Primary research agenda" })).toHaveCount(0);

    await page.locator("#single-topic-search").fill("waste");
    await expect(page.getByRole("option", { name: "Waste-material-based concrete paving blocks" })).toBeVisible();
    await page.locator("#single-topic-search").press("Enter");
    await page.getByRole("button", { name: "Review upload" }).click();
    await page.getByRole("button", {name:/Files and PDF preview/}).click();
    await expect(page.getByRole("heading", { name: "Choose your files", level: 2 })).toBeVisible();
    await expect(page.getByRole("group", { name: "Abstract method" })).toHaveCount(0);
    let fileUploadRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname==="/api/content/upload"&&request.method()==="POST") fileUploadRequests += 1;
    });
    await expect.poll(() => fileUploadRequests).toBe(0);
    await page.getByRole("button",{name:"Remove abstract-fixture.pdf",exact:true}).click();
    await page.getByLabel("Document file", { exact: true }).setInputFiles({ name: "community-health.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("mock document source") });
    await prepareVisiblePdfs(page);
    await advanceSingleReview(page);
    await expect(page.getByRole("heading", { name: "Review your document" })).toBeVisible();
    await expect(page.locator(".peas-upload-review").getByText("community-health.docx", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save privately for review" })).toBeVisible();

    const documentRequest = page.waitForRequest((request) => request.url().includes("/api/documents") && request.method() === "POST");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    const documentPayload = (await documentRequest).postDataJSON();
    expect(fileUploadRequests).toBe(1);
    expect(documentPayload.publication_date).toBe("2026-08-01");
    expect(documentPayload.publication_date_precision).toBe("month");
    expect(documentPayload.is_public).toBe(false);
    expect(documentPayload.review_status).toBe("pending_review");
    expect(documentPayload.abstract).toBe("A manually confirmed abstract for the community health survey.");
    expect(documentPayload.classification).toEqual({ topicIds: [32], keywords: [] });
    expect(documentPayload.authors).toEqual([
        { id: "author-1", full_name: "Juan Dela Cruz" },
        { id: "author-new", full_name: "Simon Riley" },
    ]);
    await expect(page.locator(".peas-upload-completion").getByRole("heading", { name: "Files saved for review" })).toBeVisible();
    await expect(page.locator(".peas-upload-completion").getByRole("button", { name: "View documents" })).toBeVisible();
    expect(abstractStatusRequests).toBe(0);

    await page.reload();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: "Choose your files", level: 2 })).toBeVisible();
    await expect(page.locator(".peas-upload-draft-status")).toHaveCount(0);
  });

  test("multiple documents retain reading order through draft recovery and one upload", async ({ page }) => {
    let uploadCount = 0;
    let multipart = "";
    await page.route("**/api/content/upload", async (route) => {
      uploadCount++;
      multipart = route.request().postDataBuffer()?.toString() ?? "";
      await fulfillPreparedUpload(page,route,"/storage/stitched.pdf",3);
    });
    await prepareSingleDocument(page, "Stitched document");
    uploadCount=0;
    await page.getByRole("button", { name: /Document details/ }).click();
    await page.getByRole("radio", { name: /Manual entry/ }).check();
    await page.locator("#single-abstract").fill("Abstract for the stitched document.");
    await page.getByRole("button", {name:/Files and PDF preview/}).click();
    await page.getByLabel("Document file", { exact: true }).setInputFiles([
      { name: "chapter.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("chapter source") },
      { name: "appendix.rtf", mimeType: "application/rtf", buffer: Buffer.from("{\\rtf1 appendix}") },
    ]);
    await page.getByRole("button", { name: "Remove abstract-fixture.pdf", exact: true }).click();
    await page.getByRole("button", { name: "Move appendix.rtf up", exact: true }).click();
    const order = page.getByRole("list", { name: "Document file reading order" });
    await expect(order.getByRole("listitem").first()).toContainText("appendix.rtf");
    await expect(page.locator(".peas-upload-draft-status")).toContainText("Draft saved on this device");
    await page.reload();
    await waitForWorkspace(page);
    await expect(order.getByRole("listitem")).toHaveCount(2);
    await expect(order.getByRole("listitem").first()).toContainText("appendix.rtf");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `output/document-stitching-${test.info().project.name}.png`, fullPage: true });
    await prepareVisiblePdfs(page);
    await advanceSingleReview(page);
    await expect(page.locator(".peas-upload-review")).toContainText("1. appendix.rtf → 2. chapter.docx (one stitched PDF)");
    const save = page.getByRole("button", { name: "Save privately for review" });
    const saveBounds = await save.boundingBox();
    expect(saveBounds!.x).toBeGreaterThanOrEqual(0);
    expect(saveBounds!.x + saveBounds!.width).toBeLessThanOrEqual(390);
    expect(uploadCount).toBe(1);
    const record = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/documents" && request.method() === "POST");
    await save.click();
    const payload = (await record).postDataJSON();
    expect(uploadCount).toBe(1);
    expect(multipart.indexOf('filename="appendix.rtf"')).toBeGreaterThan(-1);
    expect(multipart.indexOf('filename="chapter.docx"')).toBeGreaterThan(multipart.indexOf('filename="appendix.rtf"'));
    expect(payload.file_path).toBe("/storage/stitched.pdf");
    expect(payload.pages).toBe(3);
  });

  test("multiple documents are not submitted to an older backend", async ({ page }) => {
    let uploads = 0;
    page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/content/upload" && request.method() === "POST") uploads++; });
    await prepareSingleDocument(page, "Compatibility fixture");
    uploads=0;
  await page.route("**/api/content/upload/capabilities", (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));

    await page.getByRole("button", {name:/Files and PDF preview/}).click();
    await page.getByLabel("Document file", { exact: true }).setInputFiles({ name: "part.txt", mimeType: "text/plain", buffer: Buffer.from("second part") });
    await page.getByRole("button", {name:"Prepare PDF"}).click();
    await expect(page.locator(".peas-file-review")).toContainText("Document stitching is temporarily unavailable");
    expect(uploads).toBe(0);

    await expect(page.getByRole("list", { name: "Document file reading order" }).getByRole("listitem")).toHaveCount(2);
  });

  test("compiled foreword and study can each stitch multiple documents", async ({ page }) => {
    await prepareCompiledPublication(page);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByLabel("Foreword file", { exact: true }).setInputFiles({ name: "foreword-part.txt", mimeType: "text/plain", buffer: Buffer.from("foreword continuation") });
    await page.getByLabel("Study 1 file", { exact: true }).setInputFiles({ name: "study-part.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("study continuation") });
    await expect(page.getByRole("list", { name: "Foreword file reading order" }).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("list", { name: "Study 1 file reading order" }).getByRole("listitem")).toHaveCount(2);
    const requests: string[] = [];
    await page.route("**/api/content/upload", async (route) => {
      requests.push(route.request().postDataBuffer()?.toString() ?? "");
      await fulfillPreparedUpload(page,route,"/storage/compiled.pdf",4);
    });
    await prepareVisiblePdfs(page);
    await page.getByRole("button", { name: "Review upload" }).click();
    await expect(page.locator(".peas-upload-review")).toContainText("foreword-part.txt");
    await expect(page.locator(".peas-upload-review")).toContainText("study-part.docx");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[0]).toContain('filename="foreword.pdf"');
    expect(requests[0]).toContain('filename="foreword-part.txt"');
    expect(requests[1]).toContain('filename="study.pdf"');
    expect(requests[1]).toContain('filename="study-part.docx"');
  });

  test("automatic abstract extraction is confirmed before publication", async ({ page }) => {
    let reviewPayload: Record<string, unknown> | null = null;
    let reviewAttempts = 0;
    let abstractAction: Record<string, unknown> | null = null;
    let statusRequests = 0;
    let documentCreates = 0;
    await page.route("**/api/documents", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      documentCreates += 1;
      return route.fulfill({ json: { id: 42, review_status: "pending_review" } });
    });
    await page.route("**/api/admin/abstract-reviews?record_type=document&record_id=42", (route) => {
      statusRequests += 1;
      const ready = statusRequests > 1;
      return route.fulfill({ json: { items: [{
        targetType: "document", targetId: 42, title: "Extraction fixture", documentType: "THESIS",
        status: ready ? "needs_review" : "processing", currentAbstract: null,
        candidate: ready ? "Extracted abstract candidate." : null, method: ready ? "pdf_text" : "none",
        confidence: ready ? 0.92 : null, qualityFlags: [], pageStart: ready ? 1 : null, pageEnd: ready ? 1 : null,
        attemptCount: 1, errorCode: null, updatedAt: "2026-08-13T00:00:00Z",
      }] } });
    });
    await page.route("**/api/admin/abstract-reviews/document/42", async (route) => {
      abstractAction = route.request().postDataJSON();
      await route.fulfill({ json: {
        targetType: "document", targetId: 42, title: "Extraction fixture", documentType: "THESIS",
        status: "accepted", currentAbstract: "Extracted abstract candidate.", candidate: "Extracted abstract candidate.",
        method: "pdf_text", confidence: 0.92, qualityFlags: [], pageStart: 1, pageEnd: 1,
        attemptCount: 1, errorCode: null, updatedAt: "2026-08-13T00:00:00Z",
      } });
    });
    await page.route("**/api/documents/42/review", async (route) => {
      reviewAttempts += 1;
      reviewPayload = route.request().postDataJSON();
      if (reviewAttempts === 1) {
        await route.fulfill({ status: 500, json: { error: "Temporary publication failure" } });
        return;
      }
      await route.fulfill({ json: { document: { id: 42, review_status: "approved", is_public: true } } });
    });

    await prepareSingleDocument(page, "Extraction fixture");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    await expect(page.getByRole("heading", { name: "Confirm extracted abstracts" })).toBeVisible();
    await expect(page.locator(".peas-upload-draft-status")).toContainText("Draft saved on this device");
    expect(documentCreates).toBe(1);
    await expect(page.locator(".peas-upload-extraction__editor textarea")).toHaveValue("Extracted abstract candidate.", { timeout: 8_000 });
    await page.getByRole("button", { name: "Confirm abstract" }).click();
    await expect(page.getByRole("button", { name: "Publish document" })).toBeVisible();
    expect(reviewAttempts).toBe(0);
    await page.getByRole("button", { name: "Publish document" }).click();
    await expect(page.getByRole("button", { name: "Retry publication" })).toBeVisible();
    await page.getByRole("button", { name: "Retry publication" }).click();
    await expect(page.getByRole("heading", { name: "Your upload is published" })).toBeVisible();
    expect(abstractAction).toEqual({ action: "accept_candidate" });
    expect(reviewPayload).toEqual({ decision: "approved", publish: true });
    expect(reviewAttempts).toBe(2);
  });

  test("failed extraction can retry and start another upload without publishing or uploading twice", async ({ page }) => {
    let retried = false;
    let uploads = 0;
    let records = 0;
    let publications = 0;
    page.on("request", (request) => {
      if (request.method() !== "POST") return;
      const pathname = new URL(request.url()).pathname;
      if (pathname === "/api/content/upload") uploads++;
      if (pathname === "/api/documents") records++;
      if (pathname === "/api/documents/42/review") publications++;
    });
    await page.route("**/api/documents", (route) => route.fulfill({ json: { id: 42, review_status: "pending_review", is_public: false } }));
    await page.route("**/api/admin/abstract-reviews?record_type=document&record_id=42", (route) => route.fulfill({ json: { items: [{
      targetType: "document", targetId: 42, title: "Failed extraction fixture", documentType: "THESIS",
      status: retried ? "needs_review" : "failed", currentAbstract: null,
      candidate: retried ? "Recovered abstract candidate." : null, method: retried ? "pdf_text" : "none",
      confidence: retried ? 0.8 : null, qualityFlags: [], pageStart: retried ? 6 : null, pageEnd: retried ? 6 : null,
      attemptCount: retried ? 1 : 3, errorCode: retried ? null : "ABSTRACT_DEPENDENCY_UNAVAILABLE", updatedAt: "2026-10-23T00:00:00Z",
    }] } }));
    await page.route("**/api/admin/abstract-reviews/document/42/retry", (route) => {
      retried = true;
      return route.fulfill({ json: { status: "queued" } });
    });
    await prepareSingleDocument(page, "Failed extraction fixture");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    await expect(page.getByText("The local abstract extraction engine is unavailable.", { exact: false }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Save for review and start another upload" })).toBeEnabled();
    await page.getByRole("button", { name: "Retry extraction", exact: true }).click();
    await expect(page.locator(".peas-upload-extraction__editor textarea")).toHaveValue("Recovered abstract candidate.");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Save for review and start another upload" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("extraction-retry-ready.png") });
    await page.getByRole("button", { name: "Save for review and start another upload" }).click();
    await expect(page.getByRole("heading", { name: "Choose your files", level: 2 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Change upload type" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("next-upload-ready.png") });
    expect(retried).toBe(true);
    expect(uploads).toBe(1);
    expect(records).toBe(1);
    expect(publications).toBe(0);
  });

  test("manual entry becomes available after one minute and supersedes extraction", async ({ page }) => {
    await page.clock.install();
    let abstractAction: Record<string, unknown> | null = null;
    await page.route("**/api/documents", (route) => route.request().method() === "POST" ? route.fulfill({ json: { id: 42, review_status: "pending_review" } }) : route.continue());
    await page.route("**/api/admin/abstract-reviews?record_type=document&record_id=42", (route) => route.fulfill({ json: { items: [{
      targetType: "document", targetId: 42, title: "Slow extraction fixture", documentType: "THESIS",
      status: "processing", currentAbstract: null, candidate: null, method: "none", confidence: null,
      qualityFlags: [], pageStart: null, pageEnd: null, attemptCount: 1, errorCode: null, updatedAt: "2026-08-13T00:00:00Z",
    }] } }));
    await page.route("**/api/admin/abstract-reviews/document/42", async (route) => {
      abstractAction = route.request().postDataJSON();
      await route.fulfill({ json: {
        targetType: "document", targetId: 42, title: "Slow extraction fixture", documentType: "THESIS",
        status: "accepted", currentAbstract: "Manually entered after waiting.", candidate: null, method: "manual",
        confidence: null, qualityFlags: [], pageStart: null, pageEnd: null, attemptCount: 1, errorCode: null, updatedAt: "2026-08-13T00:01:00Z",
      } });
    });
    await page.route("**/api/documents/42/review", (route) => route.fulfill({ json: { document: { id: 42, review_status: "approved", is_public: true } } }));

    await prepareSingleDocument(page, "Slow extraction fixture");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    await expect(page.getByRole("heading", { name: "Confirm extracted abstracts" })).toBeVisible();
    await expect(page.getByText("Verifying PDF", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enter manually instead" })).toHaveCount(0);
    await page.clock.fastForward(60_000);
    await expect(page.getByRole("button", { name: "Enter manually instead" })).toBeVisible();
    await page.getByRole("button", { name: "Enter manually instead" }).click();
    await page.getByLabel("Manual abstract").fill("Manually entered after waiting.");
    await page.getByRole("button", { name: "Use this manual abstract" }).click();
    await expect(page.getByRole("button", { name: "Publish document" })).toBeVisible();
    await page.getByRole("button", { name: "Publish document" }).click();
    await expect(page.getByRole("heading", { name: "Your upload is published" })).toBeVisible();
    expect(abstractAction).toEqual({ action: "save_manual", abstract: "Manually entered after waiting." });
  });

  test("compiled foreword and study abstracts are both confirmed before publication", async ({ page }) => {
    const actions: Array<{ target: string; payload: Record<string, unknown> }> = [];
    await page.route("**/api/compiled-documents", (route) => route.request().method() === "POST" ? route.fulfill({ json: { id: 77, reviewStatus: "approved" } }) : route.continue());
    await page.route("**/api/documents", (route) => route.request().method() === "POST" ? route.fulfill({ json: { id: 42, review_status: "pending_review" } }) : route.continue());
    const reviewItems = [
      { targetType: "compiled_foreword", targetId: 77, title: "Confluence", documentType: "CONFLUENCE", status: "needs_review", currentAbstract: null, candidate: "Foreword overview candidate.", method: "pdf_text", confidence: 0.9, qualityFlags: [], pageStart: 1, pageEnd: 1, attemptCount: 1, errorCode: null, updatedAt: "2026-08-13T00:00:00Z" },
      { targetType: "document", targetId: 42, title: "Compiled study", documentType: "CONFLUENCE", status: "needs_review", currentAbstract: null, candidate: "Study abstract candidate.", method: "pdf_text", confidence: 0.88, qualityFlags: [], pageStart: 1, pageEnd: 1, attemptCount: 1, errorCode: null, updatedAt: "2026-08-13T00:00:00Z" },
    ];
    await page.route("**/api/admin/abstract-reviews?record_type=compiled&record_id=77", (route) => route.fulfill({ json: { items: reviewItems } }));
    for (const [target, targetId] of [["compiled-foreword", 77], ["document", 42]] as const) {
      await page.route(`**/api/admin/abstract-reviews/${target}/${targetId}`, async (route) => {
        actions.push({ target, payload: route.request().postDataJSON() });
        const source = reviewItems.find((item) => item.targetId === targetId)!;
        await route.fulfill({ json: { ...source, status: "accepted", currentAbstract: source.candidate } });
      });
    }
    await page.route("**/api/compiled-documents/77/review", (route) => route.fulfill({ json: { compiled: { id: 77, review_status: "approved" } } }));

    await prepareCompiledPublication(page);
    const compiledRequest = page.waitForRequest((request) => request.url().endsWith("/api/compiled-documents") && request.method() === "POST");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    const compiledPayload = (await compiledRequest).postDataJSON();
    expect(compiledPayload.compiledDoc).toMatchObject({
      review_status: "pending_review",
      cover_file_path: "/storage/test.pdf",
      cover_page_count: 4,
      front_cover_page: 1,
      back_cover_page: 2,
    });
    await expect(page.getByRole("heading", { name: "Confirm extracted abstracts" })).toBeVisible();
    await expect(page.getByText("0 of 2 confirmed", { exact: true })).toBeVisible();
    const confirmButtons = page.getByRole("button", { name: "Confirm abstract" });
    await expect(confirmButtons).toHaveCount(2);
    await confirmButtons.first().click();
    await page.getByRole("button", { name: "Confirm abstract" }).click();
    await expect(page.getByRole("button", { name: "Publish publication" })).toBeVisible();
    await page.getByRole("button", { name: "Publish publication" }).click();
    await expect(page.getByRole("heading", { name: "Your upload is published" })).toBeVisible();
    expect(actions).toEqual([
      { target: "compiled-foreword", payload: { action: "accept_candidate" } },
      { target: "document", payload: { action: "accept_candidate" } },
    ]);
  });

  for (const status of ["processing", "failed"] as const) {
    test(`a ${status} review can be saved while a fresh upload starts`, async ({ page }, testInfo) => {
      await page.route("**/api/admin/abstract-reviews?record_type=document&record_id=42", (route) => route.fulfill({ json: { items: [{
        targetType: "document", targetId: 42, title: "Saved review fixture", documentType: "THESIS", status,
        currentAbstract: null, candidate: null, method: "none", confidence: null, qualityFlags: [], pageStart: null, pageEnd: null,
        attemptCount: 3, errorCode: status === "failed" ? "ABSTRACT_DEPENDENCY_UNAVAILABLE" : null, updatedAt: "2026-08-13T00:00:00Z",
      }] } }));
      await prepareSingleDocument(page, "Saved review fixture");
      await page.getByRole("button", { name: "Save privately for review" }).click();
      if (status === "failed") {
        await expect(page.locator(".peas-upload-progress-status summary")).toContainText("Extraction failed");
        await page.getByLabel("Manual abstract").fill("Keep this unsaved abstract text.");
        await page.setViewportSize({ width: 1265, height: 850 });
        await page.screenshot({ path: testInfo.outputPath("failed-extraction-desktop.png"), fullPage: true, animations: "disabled" });
        await page.setViewportSize({ width: 400, height: 850 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await expect.poll(() => page.getByRole("button", { name: "Save for review and start another upload" }).evaluate((button) => button.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath("failed-extraction-mobile.png"), fullPage: true, animations: "disabled" });
      }
      await page.getByRole("button", { name: "Save for review and start another upload" }).click();
      await expect(page.getByRole("heading", { name: "Choose your files", level: 2 })).toBeVisible();
      await expect(page.getByRole("button", { name: "Change upload type" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Resume review in Documents" })).toBeVisible();
      const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("peas-upload-recovery:admin:admin-01:abstract:document:42") || "null"));
      if (status === "failed") expect(draft.state.drafts["document:42"]).toBe("Keep this unsaved abstract text.");
      await page.reload();
      await waitForWorkspace(page);
      await expect(page.getByRole("heading", { name: "Choose your files", level: 2 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Confirm extracted abstracts" })).toHaveCount(0);
    });
  }

  test("reloading a saved job offers recovery without locking the next upload", async ({ page }) => {
    await page.route("**/api/admin/abstract-reviews?record_type=document&record_id=42", (route) => route.fulfill({ json: { items: [] } }));
    await prepareSingleDocument(page, "Recovered review fixture");
    await page.getByRole("button", { name: "Save privately for review" }).click();
    await expect(page.getByRole("heading", { name: "Confirm extracted abstracts" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("peas-upload-recovery:admin:admin-01") || "null")?.state?.extractionSession?.documentId)).toBe(42);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await waitForWorkspace(page);
    await expect(page.getByRole("link", { name: "Resume review in Documents" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Choose your files", level: 2 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Change upload type" })).toBeVisible();
  });

  test("author dialogs repeatedly dismiss with Cancel, Close and Escape", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);
    for (const action of ["Cancel", "Close dialog", "Escape", "Cancel"]) {
      await page.getByRole("combobox", { name: "Add author" }).click();
      await page.getByRole("button", { name: "Add new author" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      if (action === "Escape") await page.keyboard.press("Escape");
      else await page.getByRole("button", { name: action, exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".peas-ui-dialog-overlay")).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: "Add author" })).toBeFocused();
    }
  });

  test("document details validate the publication date and keep file controls focused on the next action", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);
    await page.locator("#single-title").fill("Paper details fixture");
    await page.getByRole("combobox", { name: "Add author" }).click();
    await page.getByRole("option", { name: "Juan Dela Cruz" }).click();

    const addClassification = page.getByRole("button", { name: "Add classification" });
    const month = page.getByRole("combobox", { name: "Publication month" });
    await addClassification.click();
    await expect(month).toBeFocused();
    await expect(page.getByText("Choose a publication month.", { exact: true })).toBeVisible();
    await expect(page.getByText("Enter a four-digit year.", { exact: true })).toBeVisible();
    await month.click();
    await page.getByRole("option", { name: "August" }).click();
    await page.locator("#single-year").fill("2026");
    await addClassification.click();
    await expect(page.getByRole("heading", { name: "Classification", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(month).toHaveText("August");
    await expect(page.locator("#single-year")).toHaveValue("2026");

    await page.getByRole("button", {name: "Files and PDF preview"}).click();
    await page.getByRole("button", {name: "Remove abstract-fixture.pdf", exact: true}).click();
    const prepare = page.getByRole("button", { name: "Prepare PDF", exact: true });
    const next = page.getByRole("button", { name: "Add document details" });
    await expect(prepare).toHaveCount(0);
    await expect(next).toHaveCount(0);
    const input = page.getByLabel("Document file", { exact: true });
    await input.setInputFiles({ name: "chapter.exe", mimeType: "application/octet-stream", buffer: Buffer.from("unsupported document") });
    await expect(page.getByRole("alert")).toContainText("chapter.exe. Choose a supported document format.");
    await expect(prepare).toHaveCount(0);

    await input.setInputFiles({ name: "valid.pdf", mimeType: "application/pdf", buffer: createPdf() });
    await page.route("**/api/content/upload", route => route.fulfill({ status: 503, json: { error: "Temporary preparation failure" } }), { times: 1 });
    await prepare.click();
    await expect(page.getByRole("alert")).toContainText("Temporary preparation failure");
    await expect(page.getByRole("list", { name: "Document file reading order" })).toContainText("valid.pdf");
    await page.getByRole("button", { name: "Retry PDF preparation" }).click();
    await expect(next).toBeEnabled();
  });

  test("author picker stages multiple names, prevents normalized duplicates, and removes chips", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);

    const picker = page.getByRole("combobox", { name: "Add author" });
    await picker.click();
    await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
    await expect(page.getByRole("option", { name: "Juan Dela Cruz" })).toHaveCount(0);
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await picker.click();
    await page.getByRole("button", { name: "Add new author" }).click();
    await page.locator("#single-authors-new-name").fill("simon riley");
    await page.getByRole("button", { name: "Add author" }).click();

    const selected = page.getByRole("list", { name: "Selected authors" });
    await expect(selected).toContainText("Juan Dela Cruz");
    await expect(selected).toContainText("Simon Riley");
    await expect(picker).toBeFocused();

    await picker.click();
    await expect(page.getByRole("option", { name: "Juan Dela Cruz" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Remove Simon Riley" }).click();
    await expect(selected).toContainText("Juan Dela Cruz");
    await expect(selected).not.toContainText("Simon Riley");
  });

  test("new topics are added immediately without an approval step", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);

    await page.locator("#single-title").fill("Community resilience study");
    await page.getByRole("combobox", { name: "Add author" }).click();
    await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
    await page.getByRole("combobox", { name: "Publication month" }).click();
    await page.getByRole("option", { name: "August" }).click();
    await page.locator("#single-year").fill("2026");
    await page.getByRole("button", { name: "Add classification" }).click();

    const topicInput = page.getByRole("textbox", { name: "Search or add topics" });
    await topicInput.fill("Community resilience planning");
    const addTopicRequest = page.waitForRequest((request) => request.url().endsWith("/api/topics") && request.method() === "POST");
    await page.getByRole("button", { name: "Add “Community resilience planning”" }).click();
    expect((await addTopicRequest).postDataJSON()).toEqual({ name: "Community resilience planning" });
    await expect(page.getByRole("list", { name: "Selected topics" })).toContainText("Community resilience planning");
    await expect(page.getByText(/approval|awaiting approval/i)).toHaveCount(0);

    await page.getByRole("button", { name: "Review upload" }).click();
    await expect(page.getByRole("heading", { name: "Review your document", level: 2 })).toBeVisible();
  });

  test("recovers form details and a selected PDF after an offline interruption and refresh", async ({ page, context }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await startSingleDetails(page);
    await page.locator("#single-title").fill("Connection recovery study");
    await page.getByRole("combobox", { name: "Add author" }).click();
    await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
    await page.getByRole("combobox", { name: "Publication month" }).click();
    await page.getByRole("option", { name: "August" }).click();
    await page.locator("#single-year").fill("2026");
    await page.getByRole("button", { name: "Add classification" }).click();
    await page.locator("#single-topic-search").fill("waste");
    await expect(page.getByRole("option", { name: "Waste-material-based concrete paving blocks" })).toBeVisible();
    await page.locator("#single-topic-search").press("Enter");
    await page.getByRole("button", { name: "Review upload" }).click();
    await page.getByRole("button",{name:/Files and PDF preview/}).click();
    await page.getByRole("button",{name:"Remove abstract-fixture.pdf",exact:true}).click();
    await page.getByLabel("Document file", { exact: true }).setInputFiles({ name: "recovery-study.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 recovery") });
    await prepareVisiblePdfs(page);
    await page.getByRole("button", { name: "Add document details" }).click();
    await page.getByRole("radio", { name: /Manual entry/ }).check();

    await context.setOffline(true);
    await page.locator("#single-abstract").fill("This abstract was entered while the connection was unavailable.");
    const recoveryStatus = page.locator(".peas-upload-draft-status");
    await expect(recoveryStatus).toContainText("Draft saved on this device");
    await context.setOffline(false);

    page.once("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: "Document details", level: 2 })).toBeVisible();
    await expect(page.locator(".peas-upload-draft-status")).toContainText("Draft restored on this device");
    await expect(page.locator("#single-abstract")).toHaveValue("This abstract was entered while the connection was unavailable.");
    await page.getByRole("button", { name: /Files and PDF preview/ }).click();
    await expect(page.getByRole("list", { name: "Document file reading order" })).toContainText("recovery-study.pdf");
  });

  test("restores an older publication-date draft into document details", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await expect(page.getByRole("button", { name: "Change upload type" })).toBeEnabled();
    await page.evaluate(async () => {
      const id = "admin:admin-01";
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("peas-upload-recovery", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "id" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const source = (name: string) => ({
        __peasUploadFile: 1, name, type: "application/pdf", lastModified: 0,
        bytes: new TextEncoder().encode("%PDF-1.4 fixture").buffer,
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("drafts", "readwrite");
        transaction.objectStore("drafts").put({
          id, version: 1, savedAt: Date.now(), filesIncluded: true,
          state: {
            mode: "single", step: 3, stepsByMode: { single: 3, compiled: 1 },
            singleForm: {
              title: "Saved paper", abstract: "", abstractMode: "auto", authors: [], pubMonth: "08", pubYear: "2026",
              topicIds: [], topicNames: [], keywords: [], category: "THESIS",
              file: source("manuscript.pdf"), additionalFiles: [source("appendix.pdf")],
            },
            compiledForm: { forewordAbstract: "", sections: [{ id: "study", title: "", authors: [], abstract: "", topicIds: [], topicNames: [], keywords: [] }] },
            extractionSession: null, abstractDrafts: {}, manualEntryTargets: {},
          },
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
    });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Document details" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Publication month" })).toHaveText("August");
    await expect(page.locator("#single-year")).toHaveValue("2026");
    await page.getByRole("button", { name: "Files and PDF preview" }).click();
    const rows = page.getByRole("list", { name: "Document file reading order" }).getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("manuscript.pdf");
    await expect(rows.last()).toContainText("appendix.pdf");
  });

  test("compiled publications expose conditional fields and study status", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await openGuidedIssue(page);
    await page.getByRole("combobox", { name: "Compiled document category" }).click();
    await page.getByRole("option", { name: "Synergy" }).click();
    await expect(page.getByRole("combobox", { name: "Synergy department" })).toBeVisible();
    await expect(page.getByLabel("Issue number")).toHaveCount(0);
    await page.locator("#compiled-start-year").fill("2024");
    await page.locator("#compiled-end-year").fill("2023");
    await expect(page.getByText("Start year must not be later than the end year.", { exact: true })).toBeVisible();
    await expect(page.getByText("End year must not be earlier than the start year.", { exact: true })).toBeVisible();
    await page.locator("#compiled-end-year").fill("2025");
    await expect(page.getByText("Start year must not be later than the end year.", { exact: true })).toHaveCount(0);
    await expect(page.getByText("End year must not be earlier than the start year.", { exact: true })).toHaveCount(0);
    await page.locator("#compiled-volume").fill("1");

    await page.getByRole("button", { name: "Add study details" }).click();
    await expect(page.getByRole("heading", { name: "Study details" })).toBeVisible();
    await expect(page.getByText("Study 1", { exact: true })).toBeVisible();
    const studyAuthorsField = page.locator('[data-upload-field$=".authors"]');
    await expect(studyAuthorsField).toBeVisible();
    await expect(studyAuthorsField).not.toContainText("Optional");
    const studyTitleBox = await page.getByLabel("Study title").first().boundingBox();
    const studyAuthorsBox = await page.getByRole("combobox", { name: "Add author" }).boundingBox();
    expect(studyTitleBox).not.toBeNull();
    expect(studyAuthorsBox).not.toBeNull();
    expect(studyAuthorsBox!.x).toBeCloseTo(studyTitleBox!.x, 0);
    expect(studyAuthorsBox!.width).toBeCloseTo(studyTitleBox!.width, 0);
    const studyAuthorPicker = page.getByRole("combobox", { name: "Add author" });
    await studyAuthorPicker.click();
    const authorMenuBox = await page.getByRole("listbox").boundingBox();
    const studyAuthorPickerBox = await studyAuthorPicker.boundingBox();
    const abstractBox = await page.locator('textarea[id^="study-abstract-"]').boundingBox();
    expect(authorMenuBox).not.toBeNull();
    expect(studyAuthorPickerBox).not.toBeNull();
    expect(abstractBox).not.toBeNull();
    expect(authorMenuBox!.y).toBeGreaterThanOrEqual(studyAuthorPickerBox!.y + studyAuthorPickerBox!.height);
    expect(abstractBox!.y).toBeGreaterThanOrEqual(authorMenuBox!.y + authorMenuBox!.height - 1);
    await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
    await page.getByLabel("Study title").fill("Student research study");
    await page.getByRole("button", { name: "Add study" }).click();
    await expect(page.getByText("Study 2", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Study title")).toBeFocused();

    await page.getByRole("button", { name: "Remove study" }).last().click();
    await expect(page.getByText("Study 2", { exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Classify studies" }).click();
    await expect(page.getByRole("heading", { name: "Study classification" })).toBeVisible();
    await page.getByLabel("Search or add topics").fill("waste");
    await expect(page.getByRole("option", { name: "Waste-material-based concrete paving blocks" })).toBeVisible();
    await page.getByLabel("Search or add topics").press("Enter");
    await page.getByRole("button", { name: "Add issue files" }).click();
    await expect(page.getByRole("heading", { name: "Issue files" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Review upload" })).toBeDisabled();
    await page.getByLabel("Front and back cover PDF").setInputFiles({ name: "synergy-cover.pdf", mimeType: "application/pdf", buffer: createPdf(3) });
    await expect(page.getByRole("combobox", { name: "Front cover page" })).toHaveText("Page 1");
    await expect(page.getByRole("combobox", { name: "Back cover page" })).toHaveText("Page 3");
    await page.getByRole("combobox", { name: "Back cover page" }).click();
    await page.getByRole("option", { name: "Page 1", exact: true }).click();
    await expect(page.getByText("Front and back covers must use different PDF pages.", { exact: true })).toHaveCount(1);
    await page.getByRole("combobox", { name: "Back cover page" }).click();
    await page.getByRole("option", { name: "Page 2", exact: true }).click();
    await expect(page.getByText("Front and back covers must use different PDF pages.", { exact: true })).toHaveCount(0);
    await page.getByLabel("Study 1 file").setInputFiles({ name: "study.pdf", mimeType: "application/pdf", buffer: createPdf(2) });
    await prepareVisiblePdfs(page);
    await page.getByRole("button", { name: "Review upload" }).click();
    await expect(page.getByRole("heading", { name: "Review your publication" })).toBeVisible();
    await expect(page.locator(".peas-upload-review__row").filter({ hasText: "Study authors" })).toContainText("Student research study");
    await expect(page.locator(".peas-upload-review__row").filter({ has: page.getByText("Studies", { exact: true }) })).toContainText("1 PDF prepared");
    await expect(page.locator(".peas-upload-review__row").filter({ hasText: "Cover page mapping" })).toContainText("Front: page 1 · Back: page 2");
  });

  test("file selection is visible on entry and alternate tasks are discoverable", async ({ page }) => {
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: "Upload a paper" })).toBeVisible();
    const menu = page.getByRole("button", { name: "Change upload type" });
    const issue = page.getByRole("menuitem", { name: "Upload an issue from separate files" });
    await expect(issue).toBeHidden();
    await menu.focus();
    await page.keyboard.press("Space");
    await expect(issue).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await openGuidedIssue(page);
    await expect(page.locator("#compiled-start-year")).toBeVisible();
    await chooseUploadType(page, "Upload a paper");
    await expect(page.getByLabel("Document file", { exact: true })).toBeEnabled();
  });

  test("resumes a prepared PDF from above the upload form", async ({ page }) => {
    const now = new Date().toISOString();
    const draft: UploadJob = {
      id: "prepared-draft",
      state: "ready",
      createdAt: now,
      updatedAt: now,
      components: [{ name: "thesis-draft.pdf", state: "ready", size: 100, sha256: "fixture", pages: 2 }],
      review: emptyUploadReview(),
      error: null,
    };
    const filed: UploadJob = {
      ...draft,
      id: "filed-paper",
      documentId: 49,
      components: [{ ...draft.components[0], name: "filed-paper.pdf", pages: 1, firstPage: 1, lastPage: 1 }],
    };
    mockJobs.get(page)!.set(draft.id, draft);
    mockJobs.get(page)!.set(filed.id, filed);

    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    const drafts = page.locator(".peas-upload-drafts");
    const chooseFiles = page.getByRole("heading", { name: "Choose your files" });
    await expect(drafts).toBeInViewport();
    await expect(chooseFiles).toBeVisible();
    expect((await drafts.boundingBox())!.y).toBeLessThan((await chooseFiles.boundingBox())!.y);

    await drafts.getByText("Resume an upload", { exact: true }).click();
    await expect(drafts.getByText("Ready for document details")).toBeVisible();
    const filedReview = drafts.getByRole("button", { name: "Review PDF for filed-paper.pdf" });
    await expect(filedReview).toBeHidden();
    await drafts.getByText("Past PDF reviews").click();
    await expect(drafts.getByText("Attached to a document")).toBeVisible();
    await filedReview.click();
    const review = drafts.getByRole("region", { name: "Converted PDF review" });
    await expect(review).toBeVisible();
    await review.getByLabel("PDF preview").selectOption({ label: "filed-paper.pdf (1 page)" });
    await expect(review.getByText(/occupies page 1 in the assembled PDF/)).toBeVisible();

    await page.goto("/admin/Components/upload_document.html?upload_review=filed-paper");
    await expect(drafts).toHaveJSProperty("open", true);
    await expect(drafts.getByRole("region", { name: "Converted PDF review" })).toBeVisible();
    await drafts.getByRole("button", { name: "Continue draft for thesis-draft.pdf" }).click();
    await expect(drafts).toHaveJSProperty("open", false);
    await expect(page.getByRole("heading", { name: "Document details" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Title" })).toBeFocused();
  });

  test("PDF-only upload explains how to use a Word source and keeps accepted files", async ({ page }) => {
    await page.route("**/api/content/upload/capabilities", route => route.fulfill({
      json: { uploadReview: true, stitching: true, nonPdfConversion: false },
    }));
    await page.goto("/admin/Components/upload_document.html");
    const input = page.getByLabel("Document file", { exact: true });
    await expect(input).toHaveAttribute("accept", ".pdf,application/pdf");
    await expect(page.getByText(/PDF. Non-PDF conversion is unavailable/)).toBeVisible();
    await input.setInputFiles([
      { name: "paper.pdf", mimeType: "application/pdf", buffer: createPdf(1) },
      { name: "appendix.docx", mimeType: "application/octet-stream", buffer: Buffer.from("fixture") },
    ]);
    await expect(page.getByRole("alert")).toContainText("appendix.docx");
    await expect(page.getByRole("alert")).toContainText("Export the source as a PDF");
    const order = page.getByRole("list", { name: "Document file reading order" });
    await expect(order.getByRole("listitem")).toHaveCount(1);
    await expect(order).toContainText("paper.pdf");
  });

  test("mobile upload page has no critical accessibility issues or overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript({ content: axeSource });
    await page.goto("/admin/Components/upload_document.html");
    await waitForWorkspace(page);
    await expect(page.locator(".peas-file-dropzone").first()).toBeInViewport();
    const critical = await page.evaluate(async () => (await (window as any).axe.run(document)).violations.filter((item: any) => item.impact === "critical"));
    expect(critical).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

async function mockWorkspace(page: Page, role: "admin" | "publisher") {
  await page.route("**/api/features/document-preparation", (route) => route.fulfill({ json: { imports: false, volumeReader: false } }));
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: { session: { id: `session-${role}` }, user: { id: `${role}-01`, name: role === "admin" ? "Admin M User" : "Content Publisher", role, username: `${role}-01` } } }));
  await page.route("**/api/user/profile", (route) => route.fulfill({ json: role === "admin" ? { id: "admin-01", first_name: "Admin", middle_name: "M", last_name: "User" } : { id: "publisher-01", first_name: "Content", last_name: "Publisher" } }));
  await page.route("**/api/admin/contact-inquiries/summary", (route) => route.fulfill({ json: { byStatus: { new: 0, read: 0, resolved: 0, spam: 0 }, failedNotifications: 0, recipientConfigured: true } }));
  await page.route("**/api/admin/notifications", (route) => route.fulfill({ json: { notifications: [], summary: { total: 0, unread: 0, urgent: 0 } } }));
}

async function waitForWorkspace(page: Page) {
  await expect(page.locator(".peas-admin-user")).toBeVisible();
  await expect(page.getByText("Checking your workspace access…", { exact: true })).toHaveCount(0);
}

async function prepareSingleDocument(page: Page, title: string) {
  await page.goto("/admin/Components/upload_document.html");
  await waitForWorkspace(page);
  await startSingleDetails(page);
  await page.locator("#single-title").fill(title);
  await page.getByRole("combobox", { name: "Add author" }).click();
  await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
  await page.getByRole("combobox", { name: "Publication month" }).click();
  await page.getByRole("option", { name: "August" }).click();
  await page.locator("#single-year").fill("2026");
  await page.getByRole("button", { name: "Add classification" }).click();
  await page.locator("#single-topic-search").fill("waste");
  await expect(page.getByRole("option", { name: "Waste-material-based concrete paving blocks" })).toBeVisible();
  await page.locator("#single-topic-search").press("Enter");
  await page.getByRole("button", { name: "Review upload" }).click();
  await expect(page.getByRole("heading", { name: "Review your document" })).toBeVisible();
}

async function chooseUploadType(page: Page, name: string) {
  await page.getByRole("button", { name: "Change upload type" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function openGuidedIssue(page: Page) {
  await chooseUploadType(page, "Upload an issue from separate files");
}

async function prepareCompiledPublication(page: Page) {
  await page.goto("/admin/Components/upload_document.html");
  await waitForWorkspace(page);
  await openGuidedIssue(page);
  await page.locator("#compiled-start-year").fill("2025");
  await page.locator("#compiled-end-year").fill("2026");
  await page.locator("#compiled-volume").fill("1");
  await page.getByRole("button", { name: "Add study details" }).click();
  await page.getByLabel("Study title").fill("Compiled study");
  await page.getByRole("combobox", { name: "Add author" }).click();
  await page.getByRole("option", { name: "Juan Dela Cruz" }).click();
  await page.getByRole("button", { name: "Classify studies" }).click();
  await page.getByLabel("Search or add topics").fill("waste");
  await expect(page.getByRole("option", { name: "Waste-material-based concrete paving blocks" })).toBeVisible();
  await page.getByLabel("Search or add topics").press("Enter");
  await page.getByRole("button", { name: "Add issue files" }).click();
  await page.getByLabel("Front and back cover PDF").setInputFiles({ name: "cover.pdf", mimeType: "application/pdf", buffer: createPdf(2) });
  await expect(page.getByRole("combobox", { name: "Back cover page" })).toHaveText("Page 2");
  await page.getByLabel("Foreword file").setInputFiles({ name: "foreword.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await page.getByLabel("Study 1 file").setInputFiles({ name: "study.pdf", mimeType: "application/pdf", buffer: createPdf(2) });
  await prepareVisiblePdfs(page);
  await page.getByRole("button", { name: "Review upload" }).click();
  await expect(page.getByRole("heading", { name: "Review your publication" })).toBeVisible();
}

const mockJobs=new WeakMap<Page,Map<string,any>>();
async function fulfillPreparedUpload(page:Page,route:Route,filePath="/storage/test.pdf",pageCount=4){
  const id=route.request().headers()["x-upload-id"]||"test-job";
  const names=[...(route.request().postDataBuffer()?.toString()||"").matchAll(/filename="([^"]+)"/g)].map(m=>m[1]);
  const result={filePath,metadata:{pageCount,abstract:null},uploadJobId:id};
  mockJobs.get(page)!.set(id,{id,state:"ready",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),components:names.map(name=>({name,state:"ready",pages:pageCount,firstPage:1,lastPage:pageCount,size:100,sha256:"fixture"})),review:{completeness:"unchecked",remarks:"",holdReason:"",issueKind:"none",layoutReviewed:false},error:null,result});
  await route.fulfill({json:result});
}
async function startSingleDetails(page: Page) {
  await page.getByLabel("Document file", { exact: true }).setInputFiles({ name: "abstract-fixture.pdf", mimeType: "application/pdf", buffer: createPdf() });
  await prepareVisiblePdfs(page);
  await page.getByRole("button", { name: "Add document details" }).click();
}

async function prepareVisiblePdfs(page: Page) {
  const prepare = page.getByRole("button", { name: /^Prepare (?:PDF|cover PDF|foreword PDF|study \d+ PDF)$/ });
  while (await prepare.count()) {
    const count = await prepare.count();
    await prepare.first().click();
    await expect(prepare).toHaveCount(count - 1);
    await expect(page.getByText("Starting PDF preparation…", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Preparing PDF…", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Uploading source files…", { exact: true })).toHaveCount(0);
  }
}

async function advanceSingleReview(page: Page) {
  for (const name of ["Add document details", "Add classification", "Review upload"]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
}

async function mockUploadApis(page: Page, reviewStatus: "approved" | "pending_review" = "pending_review") {
    mockJobs.set(page,new Map());
  await page.route("**/api/content/upload/jobs",route=>route.fulfill({json:[...mockJobs.get(page)!.values()]}));
  await page.route("**/api/content/upload/jobs/**",route=>{const u=new URL(route.request().url());const id=u.pathname.split("/")[5];const job=mockJobs.get(page)!.get(id);if(u.pathname.includes("/assets/"))return route.fulfill({contentType:"application/pdf",body:createPdf(2)});if(u.pathname.endsWith("/review")&&job){job.review=route.request().postDataJSON();return route.fulfill({json:job});}return job?route.fulfill({json:job}):route.fulfill({status:404,json:{error:"Not found"}});});
  await page.route("**/api/content/upload/capabilities", (route) => route.fulfill({ json: { uploadReview:true, stitching: true, nonPdfConversion: true, maxFiles: 20, maxBytes: 100_000_000 } }));
  await page.route("**/api/admin/abstract-reviews/diagnostics", (route) => route.fulfill({ json: { workerAvailable: true, extractionReady: true, errorCode: null, checkedAt: new Date().toISOString() } }));
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: {
    count: 2,
    authors: [
      { id: "author-1", full_name: "Juan Dela Cruz", worksCount: 0 },
      { id: "author-2", full_name: "Maria Santos", worksCount: 0 },
    ],
  } }));
  await page.route("**/authors", (route) => route.fulfill({ json: { author: { id: "author-new", full_name: "Simon Riley", works_count: 0 } }, status: 201 }));
  await page.route("**/api/content/upload", (route) => fulfillPreparedUpload(page,route));
  await page.route("**/api/topics**", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const payload = request.postDataJSON() as { name: string };
      return route.fulfill({ status: 201, json: { id: 33, name: payload.name, status: "approved" } });
    }
    const query = new URL(request.url()).searchParams.get("q") ?? "";
    return route.fulfill({ json: query.toLocaleLowerCase().includes("waste") ? [{ id: 32, name: "Waste-material-based concrete paving blocks", status: "approved" }] : [] });
  });
  await page.route("**/api/documents", (route) => route.request().method() === "POST" ? route.fulfill({ json: { id: 42, review_status: reviewStatus } }) : route.continue());
  await page.route("**/api/compiled-documents", (route) => route.request().method() === "POST" ? route.fulfill({ json: { id: 77, reviewStatus } }) : route.continue());
  await page.route("**/api/compiled-documents/add-documents", (route) => route.fulfill({ json: { success: true } }));
  await page.route(/document-authors/, async (route) => {
    await route.fulfill({ json: { success: true } });
  });
}
