import { expect, test } from "@playwright/test";
import { source as axeSource } from "axe-core";
import type { AbstractReviewItem } from "../../src/lib/api/documents";

const abstractReview: AbstractReviewItem = {
  targetType: "document", targetId: 2, title: "Pending publisher submission", documentType: "THESIS",
  status: "needs_review", currentAbstract: null, candidate: "Machine extracted candidate", method: "pdf_text",
  confidence: 0.8, qualityFlags: [], pageStart: 2, pageEnd: 2, attemptCount: 1, errorCode: null,
  sourceVerified: true, nextAttemptAt: null, processingStartedAt: null, updatedAt: "2026-08-04T00:00:00.000Z",
};

function createSinglePagePdf() {
  const contentStream = "BT /F1 18 Tf 45 90 Td (Compiled preview test) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(contentStream, "ascii")} >>\nstream\n${contentStream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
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

function createEmptyPdf(pageCount: number) {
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

test.beforeEach(async ({ page }) => {
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { authors: [
    { id: "author-1", full_name: "Cj Anadon" },
    { id: "author-2", full_name: "Another Researcher" },
  ] } }));
  await page.route("**/api/documents/*/classification", (route) => route.fulfill({ json: {
    classification: { researchAgendas: [], topics: [], keywords: [], complete: false, source: "manual" },
  } }));
  await page.route("**/api/admin/abstract-reviews?*", (route) => route.fulfill({ json: { items: [abstractReview] } }));
  await page.route("**/api/admin/abstract-reviews/diagnostics", (route) => route.fulfill({ json: { workerAvailable: true, extractionReady: true } }));
  await page.route("**/api/features/document-preparation", (route) => route.fulfill({ json: { imports: false, volumeReader: false } }));
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: {
    session: { id: "session-admin" },
    user: { id: "admin-01", name: "Admin M User", role: "admin", username: "admin-01" },
  } }));
  await page.route("**/api/user/profile", (route) => route.fulfill({ json: {
    id: "admin-01", first_name: "Admin", middle_name: "M", last_name: "User",
  } }));
  await page.route("**/api/admin/contact-inquiries/summary", (route) => route.fulfill({ json: {
    byStatus: { new: 0, read: 0, resolved: 0, spam: 0 }, failedNotifications: 0, recipientConfigured: true,
  } }));
  await page.route("**/api/admin/notifications", (route) => route.fulfill({ json: {
    notifications: [], summary: { total: 0, unread: 0, urgent: 0 },
  } }));
  await page.route("**/api/categories**", (route) => route.fulfill({ json: [
    { name: "THESIS", count: 1 },
    { name: "DISSERTATION", count: 0 },
    { name: "CONFLUENCE", count: 0 },
    { name: "SYNERGY", count: 0 },
  ] }));
  await page.route("**/api/documents?*", (route) => {
    const url = new URL(route.request().url());
    const status = url.searchParams.get("review_status") ?? "approved";
    const pending = status === "pending_review";
    return route.fulfill({ json: {
      documents: pending ? [{
        id: 2,
        title: "Pending publisher submission",
        document_type: "THESIS",
        authors: [{ full_name: "Publisher Author" }],
        publication_date: "2026-07-01",
        review_status: "pending_review",
      }] : [{
        id: 1,
        title: "Single Thesis Sample",
        is_public: true,
        document_type: "THESIS",
        authors: [{ full_name: "Cj Anadon" }],
        publication_date: "2000-01-01",
        review_status: "approved",
      }],
      totalCount: 1,
      totalPages: 1,
    } });
  });
});

test("catalog rows use labeled actions and dashboard-aligned metadata", async ({ page }) => {
  const catalogRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/documents");
  await page.goto("/admin/Components/documents_list.html");
  expect(new URL((await catalogRequest).url()).searchParams.get("include_review")).toBe("true");

  await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Find documents" })).toBeVisible();
  await expect(page.getByText("Single Thesis Sample", { exact: true })).toBeVisible();
  await expect(page.getByText("Publication date: newest", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "View" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Actions for Single Thesis Sample" })).toBeVisible();
  await expect(page.getByText("Archive document", { exact: true })).toHaveCount(0);
  await expect(page.locator(".peas-category-filter__icon svg")).toHaveCount(5);
  await expect(page.locator(".peas-document-card__title-row .peas-ui-badge")).toHaveCount(0);

  const categoryIconPalette = await page.locator(".peas-category-filter__icon").evaluateAll((nodes) => (
    nodes.map((node) => {
      const style = getComputedStyle(node);
      return `${style.color}|${style.backgroundColor}`;
    })
  ));
  expect(new Set(categoryIconPalette).size).toBe(5);

  const documentCardBorder = await page.locator(".peas-document-card").evaluate((node) => getComputedStyle(node).borderLeftWidth);
  expect(documentCardBorder).toBe("1px");
});

test("catalog pagination keeps all four pages reachable", async ({ page }) => {
  await page.route("**/api/documents?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const currentPage = Number(params.get("page"));
    const pageSize = Number(params.get("size"));
    const totalCount = 32;
    const offset = (currentPage - 1) * pageSize;
    const documents = Array.from({ length: Math.min(pageSize, totalCount - offset) }, (_, index) => {
      const id = offset + index + 1;
      return { id, title: `Document ${id}`, document_type: "THESIS", review_status: "approved" };
    });
    return route.fulfill({ json: { documents, totalCount, totalPages: Math.ceil(totalCount / pageSize), currentPage } });
  });
  await page.goto("/admin/Components/documents_list.html");

  const pagination = page.getByRole("navigation", { name: "Documents pagination" });
  const pageButtons = pagination.getByRole("button", { name: /^\d+$/ });
  await expect(pageButtons).toHaveText(["1", "2", "3", "4"]);
  await expect(pagination.getByRole("button", { name: "Previous" })).toBeDisabled();

  await pagination.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Document 11", { exact: true })).toBeVisible();
  await expect(pageButtons).toHaveText(["1", "2", "3", "4"]);
  await expect(pagination.getByRole("button", { name: "2", exact: true })).toHaveAttribute("aria-current", "page");

  await pagination.getByRole("button", { name: "4", exact: true }).click();
  await expect(page.getByText("Document 32", { exact: true })).toBeVisible();
  await expect(pageButtons).toHaveText(["1", "2", "3", "4"]);
  await expect(pagination.getByRole("button", { name: "Next" })).toBeDisabled();
});

test("a busy PDF waits for explicit retry before rendering the same preview", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/documents/1/download?disposition=inline", (route) => {
    requests++;
    return requests === 1
      ? route.fulfill({ status: 429, headers: { "Retry-After": "5" }, json: { code: "TRAFFIC_BUSY" } })
      : route.fulfill({ contentType: "application/pdf", body: createSinglePagePdf() });
  });
  await page.goto("/admin/Components/documents_list.html");
  await page.getByRole("button", { name: "View", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Single Thesis Sample" });
  const retry = dialog.getByRole("button", { name: "Retry PDF page" });
  await expect(retry).toBeDisabled();
  await expect(retry).toBeEnabled({ timeout: 8000 });
  expect(requests).toBe(1);
  await retry.click();
  await expect(dialog.locator("canvas").first()).toBeVisible();
  expect(requests).toBe(2);
});

test("document preview centers and fits the authenticated PDF", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/documents/1/download?disposition=inline", (route) => route.fulfill({ contentType: "application/pdf", body: createSinglePagePdf() }));
  await page.goto("/admin/Components/documents_list.html");
  await page.getByRole("button", { name: "View", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Single Thesis Sample" });
  await expect(dialog).toBeVisible();
  const openLink = dialog.getByRole("link", { name: "Open in new tab" });
  const closeButton = dialog.getByRole("button", { name: "Close dialog" });
  await expect(openLink).toHaveAttribute("href", "/api/documents/1/download?disposition=inline");

  const actionsAligned = async () => {
    const [link, close] = await Promise.all([openLink.boundingBox(), closeButton.boundingBox()]);
    return !!link && !!close && Math.abs(link.y - close.y) < 1 && link.x + link.width < close.x;
  };
  await expect.poll(actionsAligned).toBe(true);
  await closeButton.hover();
  await expect(closeButton).toHaveCSS("background-color", "rgb(220, 38, 38)");

  const stage = dialog.locator(".peas-simple-pdf-reader__stage");
  const fittedLayout = () => stage.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    const canvas = element.querySelector("canvas")!.getBoundingClientRect();
    const left = canvas.left - frame.left;
    const right = frame.right - canvas.right;
    const top = canvas.top - frame.top;
    const bottom = frame.bottom - canvas.bottom;
    return {
      centered: Math.abs(left - right) < 1 && Math.abs(top - bottom) < 1,
      fits: Math.min(left, right, top, bottom) >= 15,
      fillsAvailableSpace: Math.min(left, top) < 17,
      preservesAspectRatio: Math.abs(canvas.width / canvas.height - 595 / 842) < 0.01,
    };
  });
  const expectedFit = { centered: true, fits: true, fillsAvailableSpace: true, preservesAspectRatio: true };
  await expect.poll(fittedLayout).toEqual(expectedFit);

  await dialog.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(() => stage.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await dialog.getByRole("button", { name: "Fit page", exact: true }).click();
  await expect.poll(fittedLayout).toEqual(expectedFit);

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(openLink).toBeInViewport({ ratio: 1 });
  await expect(closeButton).toBeInViewport({ ratio: 1 });
  await expect.poll(actionsAligned).toBe(true);
  await expect.poll(fittedLayout).toEqual(expectedFit);
});

test("preview dialogs repeatedly unmount and return focus to View", async ({ page }) => {
  await page.goto("/admin/Components/documents_list.html");
  for (const action of ["Close dialog", "Escape", "Close dialog"]) {
    const view = page.getByRole("button", { name: "View", exact: true });
    await view.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    if (action === "Escape") await page.keyboard.press("Escape");
    else await page.getByRole("button", { name: action, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".peas-ui-dialog-overlay")).toHaveCount(0);
    await expect(view).toBeFocused();
  }
});

test("month-only dates stay month-only in catalog and reader", async ({ page }) => {
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [{ id: 1, title: "Month precision fixture", document_type: "DISSERTATION", publication_date: "2021-05-01", publication_date_precision: "month", authors: [{ id: "author-1", full_name: "Synthetic Author" }], review_status: "approved" }], totalCount: 1, totalPages: 1 } }));
  await page.goto("/admin/Components/documents_list.html");
  await expect(page.locator(".peas-document-card__publication")).toHaveText("May 2021");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("May 2021");
  await expect(page.getByRole("dialog")).not.toContainText("May 1, 2021");
});

test("catalog cards keep readable identity columns on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 783 });
  await page.goto("/admin/Components/documents_list.html");
  await expect(page.getByText("Single Thesis Sample", { exact: true })).toBeVisible();

  const layout = await page.locator(".peas-document-card").evaluate((card) => {
    const identity = card.querySelector<HTMLElement>(".peas-document-card__identity")!;
    const title = card.querySelector<HTMLElement>("h3")!;
    const cardBox = card.getBoundingClientRect();
    const identityBox = identity.getBoundingClientRect();
    const titleBox = title.getBoundingClientRect();
    return {
      cardWidth: cardBox.width,
      identityWidth: identityBox.width,
      titleWidth: titleBox.width,
      titleHeight: titleBox.height,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });

  expect(layout.identityWidth).toBeGreaterThan(layout.cardWidth * 0.7);
  expect(layout.titleWidth).toBeGreaterThan(100);
  expect(layout.titleHeight).toBeLessThan(100);
  expect(layout.scrollWidth).toBeLessThanOrEqual(400);
});

test("compiled collection rows expose the same view action as documents", async ({ page }) => {
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: {
    documents: [{
      id: 3,
      title: "CONFLUENCE Vol. 3 (2017-2018)",
      document_type: "CONFLUENCE",
      is_compiled: true,
      child_count: 2,
      start_year: 2017,
      end_year: 2018,
      review_status: "approved",
    }],
    totalCount: 1,
    totalPages: 1,
  } }));

  await page.goto("/admin/Components/documents_list.html");

  const collection = page.locator(".peas-compiled-card");
  await expect(collection.getByText("CONFLUENCE Vol. 3 (2017-2018)", { exact: true })).toBeVisible();
  await expect(collection.getByRole("button", { name: "View", exact: true })).toBeVisible();
  await expect(collection.getByRole("button", { name: "Actions for CONFLUENCE Vol. 3 (2017-2018)" })).toBeVisible();
});

test("review status filter updates the request and URL", async ({ page }) => {
  await page.goto("/admin/Components/documents_list.html");

  await page.getByRole("combobox", { name: "Filter by review status" }).click();
  await page.getByRole("option", { name: "Pending review" }).click();

  await expect(page).toHaveURL(/status=pending_review/);
  await expect(page.getByText("Pending publisher submission", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Document catalog results").getByRole("img", { name: "Review status: Pending review" })).toBeVisible();
});

test("abstract review editor keeps typing stable when the current abstract is empty", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const editor = page.getByRole("textbox", { name: "Abstract to confirm" });
  await expect(page.getByRole("heading", { name: "Review abstracts", exact: true })).toBeFocused();
  await expect(editor).toHaveValue(abstractReview.candidate!);
  await editor.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".peas-abstract-source summary")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(editor).toBeFocused();
  await editor.fill("Administrator-confirmed abstract");
  await expect(editor).toHaveValue("Administrator-confirmed abstract");
  await page.getByRole("button", { name: "Use extracted text" }).click();
  await expect(editor).toHaveValue(abstractReview.candidate!);
  await editor.fill("Administrator-confirmed abstract");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review abstracts" })).toBeFocused();
  await page.getByRole("button", { name: "Review abstracts" }).click();
  await expect(editor).toHaveValue("Administrator-confirmed abstract");
  expect(pageErrors).toEqual([]);
});

test("abstract review confirms the displayed text with the correct action", async ({ page }) => {
  const requests: Array<{ action: string; abstract?: string }> = [];
  await page.route("**/api/admin/abstract-reviews/document/2", async (route) => {
    const payload = route.request().postDataJSON();
    requests.push(payload);
    if (requests.length === 1) return route.fulfill({ status: 500, json: { error: "Review could not be saved" } });
    return route.fulfill({ json: { ...abstractReview, status: "accepted", currentAbstract: payload.abstract } });
  });
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const dialog = page.getByRole("dialog", { name: "Review abstracts" });
  await dialog.getByRole("button", { name: "Confirm abstract" }).click();
  await expect(page.getByText("Review could not be saved", { exact: true })).toBeVisible();
  expect(requests[0]).toEqual({ action: "accept_candidate" });
  const editor = dialog.getByRole("textbox", { name: "Abstract to confirm" });
  await editor.fill("The corrected abstract that the administrator has reviewed.");
  await dialog.getByRole("button", { name: "Confirm abstract" }).click();
  expect(requests[1]).toEqual({ action: "save_manual", abstract: "The corrected abstract that the administrator has reviewed." });
  await expect(dialog.getByRole("textbox", { name: "Confirmed abstract" })).toHaveValue(requests[1].abstract!);
  await expect(dialog.getByText("Abstract confirmed.", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Confirm abstract" })).toHaveCount(0);
});

test("abstract review keeps long text and actions usable on desktop and small screens", async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const candidate = "The study examines the role performance of master teachers and the support provided by school administrators. ".repeat(70);
  await page.route("**/api/admin/abstract-reviews?*", (route) => route.fulfill({ json: { items: [{ ...abstractReview, candidate, qualityFlags: ["non_text_characters_removed"] }] } }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const dialog = page.getByRole("dialog", { name: "Review abstracts" });
  await expect(dialog.getByRole("textbox", { name: "Abstract to confirm" })).toHaveValue(candidate);
  await expect(dialog).toHaveCSS("opacity", "1");
  await expect(dialog.getByText("Some non-text characters were removed.", { exact: false })).toBeVisible();
  await expect(dialog.locator(".peas-abstract-review-reference").first()).not.toHaveAttribute("open", "");
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => (await (window as any).axe.run(document.querySelector('[role="dialog"]'))).violations.filter((entry: any) => entry.impact === "serious" || entry.impact === "critical"));
  expect(violations).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("abstract-review-desktop.png"), animations: "disabled" });
  await dialog.getByText("View original extracted text", { exact: true }).click();
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 640, height: 400 }]) {
    await page.setViewportSize(viewport);
    await dialog.locator(".peas-abstract-review-body").evaluate((element) => { element.scrollTop = element.scrollHeight; });
    const title = await dialog.getByRole("heading", { name: "Review abstracts", exact: true }).boundingBox();
    const confirm = await dialog.getByRole("button", { name: "Confirm abstract" }).boundingBox();
    expect(title!.y).toBeGreaterThanOrEqual(0);
    expect(confirm!.y + confirm!.height).toBeLessThanOrEqual(viewport.height);
    expect(confirm!.height).toBeGreaterThanOrEqual(44);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    if (viewport.width === 390) {
      await dialog.locator(".peas-abstract-review-body").evaluate((element) => { element.scrollTop = 0; });
      await page.screenshot({ path: testInfo.outputPath("abstract-review-mobile.png"), animations: "disabled" });
    }
  }
});

test("abstract review validates length without truncating text and uses Unicode character counts", async ({ page }) => {
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const dialog = page.getByRole("dialog", { name: "Review abstracts" });
  const editor = dialog.getByRole("textbox", { name: "Abstract to confirm" });
  await editor.fill("a".repeat(10001));
  await expect(editor).toHaveValue("a".repeat(10001));
  await expect(editor).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("button", { name: "Confirm abstract" })).toBeDisabled();
  await editor.fill("𐐀".repeat(10000));
  await expect(dialog.locator("#abstract-review-count")).toHaveText("10,000 / 10,000 characters");
  await expect(dialog.getByRole("button", { name: "Confirm abstract" })).toBeEnabled();
  await editor.fill("  \n  ");
  await expect(dialog.getByRole("button", { name: "Confirm abstract" })).toBeDisabled();
});

test("abstract review separates load failures from empty reviews and can retry", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/admin/abstract-reviews?*", (route) => {
    attempts += 1;
    return attempts === 1 ? route.fulfill({ status: 500, json: { error: "Review service unavailable" } }) : route.fulfill({ json: { items: [] } });
  });
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const dialog = page.getByRole("dialog", { name: "Review abstracts" });
  await expect(dialog.getByText("Unable to load abstract review", { exact: true })).toBeVisible();
  await expect(dialog.getByText("No abstracts to review", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(dialog.getByText("No abstracts to review", { exact: true })).toBeVisible();
});

test("abstract review preserves individual collection drafts while extraction finishes", async ({ page }) => {
  let extracted = false;
  const queued = { ...abstractReview, candidate: null, status: "queued" };
  const foreword = { ...abstractReview, targetType: "compiled_foreword", targetId: 7, title: "Collection foreword", candidate: "Foreword summary" };
  await page.route("**/api/admin/abstract-reviews?*", (route) => route.fulfill({ json: { items: [extracted ? abstractReview : queued, foreword] } }));
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const dialog = page.getByRole("dialog", { name: "Review abstracts" });
  const editor = dialog.getByRole("textbox", { name: "Abstract to confirm" });
  await expect(editor).toHaveValue("");
  extracted = true;
  await expect(editor).toHaveValue(abstractReview.candidate!, { timeout: 6000 });
  await editor.fill("My document draft");
  await dialog.getByRole("combobox", { name: "Abstract to review" }).click();
  await page.getByRole("option", { name: /2\. Collection foreword/ }).click();
  await expect(editor).toHaveValue("Foreword summary");
  await editor.fill("My foreword draft");
  await dialog.getByRole("combobox", { name: "Abstract to review" }).click();
  await page.getByRole("option", { name: /1\. Pending publisher submission/ }).click();
  await expect(editor).toHaveValue("My document draft");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Review abstracts" }).click();
  await expect(editor).toHaveValue("My document draft");
  await dialog.getByRole("combobox", { name: "Abstract to review" }).click();
  await page.getByRole("option", { name: /2\. Collection foreword/ }).click();
  await expect(editor).toHaveValue("My foreword draft");
});

test("abstract review can retry a failed foreword and mark it unavailable", async ({ page }) => {
  let review: AbstractReviewItem = { ...abstractReview, targetType: "compiled_foreword", targetId: 7, status: "failed", candidate: null, errorCode: "PDF_ENCRYPTED" };
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [{ id: 7, title: "Pending collection", document_type: "CONFLUENCE", is_compiled: true, child_count: 0, review_status: "pending_review" }], totalCount: 1, totalPages: 1 } }));
  await page.route("**/api/admin/abstract-reviews?record_type=compiled&record_id=7", (route) => route.fulfill({ json: { items: [review] } }));
  await page.route("**/api/admin/abstract-reviews/compiled-foreword/7/retry", (route) => {
    review = { ...review, status: "queued", errorCode: null };
    return route.fulfill({ json: { status: "queued" } });
  });
  await page.route("**/api/admin/abstract-reviews/compiled-foreword/7", (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: "mark_unavailable" });
    review = { ...review, status: "unavailable", currentAbstract: null };
    return route.fulfill({ json: review });
  });
  await page.goto("/admin/Components/documents_list.html?status=pending_review");
  await page.getByRole("button", { name: "Review abstracts" }).click();
  const dialog = page.getByRole("dialog", { name: "Review abstracts" });
  await expect(dialog.getByText("Automatic extraction failed.", { exact: false })).toBeVisible();
  await dialog.getByText("Extraction details", { exact: true }).click();
  await dialog.getByRole("button", { name: "Retry extraction" }).click();
  await expect(dialog.getByText("Waiting for extraction", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Mark unavailable" }).click();
  await expect(dialog.getByText("Marked unavailable. This abstract review is resolved.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Confirm abstract" })).toHaveCount(0);
});

test("action menus close before document dialogs open", async ({ page }) => {
  await page.route("**/api/documents/1/classification", (route) => route.fulfill({ json: {
    classification: { researchAgendas: [], topics: [], keywords: [{ id: 1, name: "COVID-19" }], complete: false, source: "manual" },
  } }));
  await page.goto("/admin/Components/documents_list.html");

  await page.getByRole("button", { name: "Actions for Single Thesis Sample" }).click();
  await page.getByRole("menuitem", { name: "Edit metadata" }).click();

  const dialog = page.getByRole("dialog", { name: "Edit Document" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save changes" })).toBeDisabled();
  const keyword = dialog.getByRole("textbox", { name: "Add keyword" });
  await keyword.fill("covid-19");
  await keyword.press("Enter");
  await expect(keyword).toHaveValue("");
  await expect(dialog.getByRole("button", { name: "Remove keyword COVID-19" })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await dialog.getByLabel("Title").fill("Updated title");
  await expect(dialog.getByRole("button", { name: "Save changes" })).toBeEnabled();
  page.once("dialog", (browserDialog) => browserDialog.dismiss());
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("the mobile metadata editor keeps a long title and save actions in view", async ({ page }) => {
  const title = "Academic Self-Efficacy and Self-Regulated Learning Among Students with Hearing Impairment";
  await page.setViewportSize({ width: 390, height: 640 });
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: {
    documents: [{
      id: 1, title, document_type: "THESIS", authors: [{ full_name: "Cj Anadon" }],
      publication_date: "2021-05-01", publication_date_precision: "month", review_status: "approved",
    }],
    totalCount: 1, totalPages: 1,
  } }));
  await page.goto("/admin/Components/documents_list.html");
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Edit metadata" }).click();

  const dialog = page.getByRole("dialog", { name: "Edit Document", exact: true });
  const save = dialog.getByRole("button", { name: "Save changes" });
  const titleField = dialog.getByRole("textbox", { name: "Title", exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(titleField).toHaveValue(title);
  expect(await titleField.evaluate((field) => field.scrollHeight <= field.clientHeight)).toBe(true);
  await expect(dialog.getByRole("combobox", { name: "Date format" })).toHaveText("Month and year");
  await expect(dialog.getByLabel("Publication date", { exact: true })).toHaveValue("2021-05");

  const keywords = dialog.getByRole("textbox", { name: "Add keywords" });
  await keywords.scrollIntoViewIfNeeded();
  await expect(dialog.getByText("Keywords", { exact: true })).toBeInViewport();
  await expect(save).toBeInViewport({ ratio: 1 });
});

for (const status of [401, 403]) {
  test(`metadata editing preserves changes and recovers after an author-list ${status}`, async ({ page }) => {
    let authorized = false;
    let authorRequests = 0;
    let classificationWrites = 0;
    let savedAuthors: unknown;
    let savedMetadata: unknown;
    await page.route("**/api/authors/all*", (route) => {
      authorRequests++;
      return route.fulfill(authorized
        ? { json: { authors: [{ id: "author-2", full_name: "Another Researcher" }] } }
        : { status, json: { error: status === 401 ? "Unauthorized" : "Forbidden" } });
    });
    await page.route("**/document-authors", (route) => {
      savedAuthors = route.request().postDataJSON();
      return route.fulfill({ json: { success: true } });
    });
    await page.route("**/api/documents/1/classification", (route) => {
      if (route.request().method() === "PUT") classificationWrites++;
      return route.fulfill(status === 401 && !authorized
        ? { status: 401, json: { error: "Unauthorized" } }
        : { json: { classification: { researchAgendas: [], topics: [], keywords: [], complete: false, source: "manual" } } });
    });
    await page.route("**/api/documents/1/metadata", (route) => {
      savedMetadata = route.request().postDataJSON();
      return route.fulfill({ json: { success: true } });
    });
    await page.goto("/admin/Components/documents_list.html");
    await page.getByRole("button", { name: "Actions for Single Thesis Sample" }).click();
    await page.getByRole("menuitem", { name: "Edit metadata" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit Document", exact: true });
    await expect(dialog.getByRole("alert")).toContainText(status === 401 ? "session could not be verified" : "Administrator access is required");
    await dialog.getByLabel("Title", { exact: true }).fill("Updated published paper");
    await expect(dialog.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await expect(dialog.getByRole("combobox", { name: "Add author" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Remove Cj Anadon" })).toBeDisabled();
    const signIn = dialog.getByRole("link", { name: "Sign in in a new tab" });
    await expect(signIn).toHaveAttribute("href", "/log-in.html");
    await expect(signIn).toHaveAttribute("target", "_blank");
    expect(authorRequests).toBe(1);
    expect(savedMetadata).toBeUndefined();
    if (status === 401) await expect(dialog.getByRole("status")).toContainText("Existing topics and keywords will be kept");

    authorized = true;
    await dialog.getByRole("button", { name: "Retry author list" }).click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("Updated published paper");
    await expect(dialog.getByRole("list", { name: "Selected authors" })).toContainText("Cj Anadon");
    await dialog.getByRole("combobox", { name: "Add author" }).click();
    await dialog.getByRole("option", { name: "Another Researcher", exact: true }).click();
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toHaveCount(0);
    expect(authorRequests).toBe(2);
    expect(classificationWrites).toBe(status === 401 ? 0 : 1);
    expect(savedAuthors).toEqual({ document_id: 1, authors: [{ full_name: "Cj Anadon" }, { id: "author-2", full_name: "Another Researcher" }] });
    expect(savedMetadata).toMatchObject({ title: "Updated published paper" });
  });
}

test("metadata author-list server errors offer a retry without prompting for sign-in", async ({ page }) => {
  await page.route("**/api/authors/all*", (route) => route.fulfill({ status: 500, json: { error: "Server unavailable" } }));
  await page.goto("/admin/Components/documents_list.html");
  await page.getByRole("button", { name: "Actions for Single Thesis Sample" }).click();
  await page.getByRole("menuitem", { name: "Edit metadata" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Document", exact: true });
  await expect(dialog.getByRole("alert")).toContainText("author directory could not be loaded");
  await expect(dialog.getByRole("link", { name: "Sign in in a new tab" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Retry author list" })).toBeEnabled();
  await expect(dialog.getByRole("combobox", { name: "Add author" })).toBeDisabled();
});

test("compiled view opens a collection manifest without treating the parent as a PDF", async ({ page }) => {
  const canvasErrors: string[] = [];
  page.on("pageerror", (error) => {
    if (/same canvas|multiple render/iu.test(error.message)) canvasErrors.push(error.message);
  });
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: {
    documents: [{
      id: 3,
      title: "CONFLUENCE Vol. 3 (2017-2018)",
      document_type: "CONFLUENCE",
      is_compiled: true,
      child_count: 2,
      start_year: 2017,
      end_year: 2018,
      review_status: "approved",
    }],
    totalCount: 1,
    totalPages: 1,
  } }));
  await page.route("**/api/compiled-documents/3/preview-manifest", (route) => route.fulfill({ json: {
    collection: {
      id: 3,
      title: "CONFLUENCE Vol. 3 (2017-2018)",
      category: "CONFLUENCE",
      volume: "3",
      issue: null,
      startYear: 2017,
      endYear: 2018,
      department: "Office of Research & Publications",
      overview: "A collection overview.",
      childCount: 2,
      hasForeword: true,
      hasCover: true,
      coverPageCount: 3,
      frontCoverPage: 2,
      backCoverPage: 3,
      classification: { researchAgendas: [], topics: [], keywords: [], complete: false, source: "aggregated_children" },
    },
    studies: [
      { id: 31, order: 1, title: "Study One", authors: [{ fullName: "Ana Reyes" }], category: "THESIS", publicationDate: "2017-04-01", pages: 10, abstract: "First abstract", hasPdf: true },
      { id: 32, order: 2, title: "Study Two", authors: [{ fullName: "Juan Cruz" }], category: "THESIS", publicationDate: "2018-05-01", pages: 12, abstract: null, hasPdf: false },
    ],
  } }));

  let parentPdfRequested = false;
  await page.route("**/api/documents/3/download*", (route) => {
    parentPdfRequested = true;
    return route.fulfill({ status: 404, json: { error: "Parent is not a study PDF" } });
  });
  await page.route("**/api/compiled-documents/3/cover?*", (route) => route.fulfill({ status: 200, contentType: "application/pdf", body: createEmptyPdf(3) }));
  let completeIssuePrepared = false;
  await page.route("**/api/compiled-documents/3/complete", (route) => route.fulfill({
    json: completeIssuePrepared ? { fingerprint: "compiled-issue", sha256: "issue-pdf", pages: 5, reviewed: true } : null,
  }));
  await page.route("**/api/compiled-documents/3/complete/inline", (route) => route.fulfill({ contentType: "application/pdf", body: createEmptyPdf(5) }));
  await page.route("**/api/documents/31/download*", (route) => route.fulfill({ status: 200, contentType: "application/pdf", body: createSinglePagePdf() }));

  await page.goto("/admin/Components/documents_list.html");
  await page.locator(".peas-compiled-card").getByRole("button", { name: "View", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "CONFLUENCE Vol. 3 (2017-2018)" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Collection overview" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByText("A collection overview.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Open .* PDF in new tab/ })).toHaveCount(0);
  expect(parentPdfRequested).toBe(false);

  await dialog.getByRole("tab", { name: /Front cover/ }).click();
  await expect(dialog.getByRole("heading", { name: "Front cover" })).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: "Page number" })).toHaveValue("2");
  await expect(dialog.getByRole("tab", { name: "Collection foreword" })).toBeVisible();

  completeIssuePrepared = true;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("peas:issue-output-changed", { detail: 3 })));
  await expect(dialog.getByRole("tab", { name: /Front cover/ })).toHaveCount(0);
  await expect(dialog.getByRole("tab", { name: "Collection foreword" })).toHaveCount(0);
  await expect(dialog.getByRole("tab", { name: /Whole issue/ })).toHaveAttribute("aria-selected", "true");
  const issuePage = dialog.getByRole("spinbutton", { name: "Page number" });
  await expect(issuePage).toHaveAttribute("max", "5");
  await expect(issuePage).toHaveValue("1");
  await dialog.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(issuePage).toHaveValue("2");
  await dialog.getByRole("tab", { name: /Back cover/ }).click();
  await expect(dialog.getByRole("spinbutton", { name: "Page number" })).toHaveValue("3");

  await dialog.getByRole("tab", { name: /1\. Study One/ }).click();
  await expect(dialog.getByRole("heading", { name: "Study One" })).toBeVisible();
  await expect(dialog.locator(".peas-simple-pdf-reader__stage canvas")).toHaveAttribute("width", /[1-9]/);
  await expect(dialog.locator('output[aria-label="Zoom level"]')).not.toHaveText("25%");
  await dialog.getByRole("button", { name: "Zoom in" }).click();
  await dialog.getByRole("button", { name: "Zoom out" }).click();
  await page.waitForTimeout(100);
  expect(canvasErrors).toEqual([]);
  const closeBox = await dialog.getByRole("button", { name: "Close dialog" }).boundingBox();
  const downloadBox = await dialog.getByRole("link", { name: /Download Study One PDF/ }).boundingBox();
  expect(closeBox).not.toBeNull();
  expect(downloadBox).not.toBeNull();
  expect((downloadBox?.x ?? 0) + (downloadBox?.width ?? 0)).toBeLessThanOrEqual((closeBox?.x ?? 0) - 4);
  expect(parentPdfRequested).toBe(false);
  await dialog.getByRole("tab", { name: /2\. Study Two/ }).click();
  await expect(dialog.getByText("This study’s PDF is not attached to the collection yet.", { exact: true })).toBeVisible();
});

test("compiled viewer keeps its contents navigator usable on a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 783 });
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: {
    documents: [{ id: 3, title: "CONFLUENCE Vol. 3 (2017-2018)", document_type: "CONFLUENCE", is_compiled: true, child_count: 1, start_year: 2017, end_year: 2018, review_status: "approved" }], totalCount: 1, totalPages: 1,
  } }));
  await page.route("**/api/compiled-documents/3/preview-manifest", (route) => route.fulfill({ json: {
    collection: { id: 3, title: "CONFLUENCE Vol. 3 (2017-2018)", category: "CONFLUENCE", volume: "3", startYear: 2017, endYear: 2018, childCount: 1, hasForeword: false, overview: "Overview", classification: { researchAgendas: [], topics: [], keywords: [], complete: false, source: "aggregated_children" } },
    studies: [{ id: 31, order: 1, title: "A long study title that should wrap instead of overflowing", authors: [{ fullName: "A long author name" }], category: "THESIS", publicationDate: null, pages: null, abstract: null, hasPdf: false }],
  } }));
  await page.goto("/admin/Components/documents_list.html");
  await page.locator(".peas-compiled-card").getByRole("button", { name: "View", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "CONFLUENCE Vol. 3 (2017-2018)" });
  await expect(dialog).toBeVisible();
  const contentsToggle = dialog.getByRole("button", { name: /Contents/ });
  await contentsToggle.click();
  await expect(contentsToggle).toHaveAttribute("aria-expanded", "false");
  await contentsToggle.click();
  await expect(contentsToggle).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(400);
});


test("published abstract corrections preserve the draft on a conflict", async ({ page }) => {
  let version = "1";
  let abstract = "Published wording.";
  let attempts = 0;
  await page.route("**/api/admin/abstract-reviews?record_type=document&record_id=1", (route) => route.fulfill({
    json: { items: [{ ...abstractReview, targetId: 1, status: "accepted",
      currentAbstract: abstract, publishedEdit: { version, description: "", customSummary: null, history: [] } }] },
  }));
  await page.route("**/api/admin/abstract-reviews/document/1", (route) => {
    const payload = route.request().postDataJSON();
    expect(payload.action).toBe("revise_published");
    expect(payload.abstract).toBe("Reviewed wording.");
    if (++attempts === 1) {
      version = "2";
      abstract = "A different administrator saved this wording.";
      return route.fulfill({ status: 409, json: { error: "The published paper has changed." } });
    }
    expect(payload.version).toBe("2");
    expect(payload.reason).toBe("Checked the PDF");
    return route.fulfill({ json: { currentAbstract: payload.abstract } });
  });
  await page.goto("/admin/Components/documents_list.html");
  await page.getByRole("button", { name: "Actions for Single Thesis Sample" }).click();
  await page.getByRole("menuitem", { name: "Edit abstract" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit abstract" });
  const draft = dialog.getByLabel("Revised abstract");
  await expect(draft).toHaveValue("Published wording.");
  await draft.fill("Reviewed wording.");
  await expect(dialog.getByRole("paragraph").filter({ hasText: "Reviewed wording." })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save correction" })).toBeDisabled();
  await dialog.getByLabel("Reason for correction").fill("Checked the PDF");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog.getByText("A different administrator saved this wording.")).toBeVisible();
  await expect(draft).toHaveValue("Reviewed wording.");
  await dialog.getByRole("button", { name: "Keep draft and use latest version for comparison" }).click();
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog).toBeHidden();
  expect(attempts).toBe(2);
});
