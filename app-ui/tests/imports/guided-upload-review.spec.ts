import { expect, test } from "@playwright/test";
import path from "node:path";
import { source as axeSource } from "axe-core";
const artifacts = process.env.IMPORT_TEST_ARTIFACTS;
test.skip(!artifacts, "Use the isolated import browser harness.");

test("guided upload retains sources, saves incomplete manuscripts privately and enforces the separate publication decision", async ({ page }) => {
  await page.addInitScript({ content: axeSource });
  await page.goto("/admin/Components/upload_document.html");
  await page.getByLabel("Document file", { exact: true }).setInputFiles([
    path.join(artifacts!, "front.pdf"),
    path.join(artifacts!, "appendix.pdf"),
  ]);
  const prepared = page.waitForResponse((r) =>
    new URL(r.url()).pathname === "/api/content/upload" &&
    r.request().method() === "POST"
  );
  await page.getByRole("button", {
    name: "Prepare PDF",
    exact: true,
  }).click();
  const result = await (await prepared).json();
  expect(result.uploadJobId).toBeTruthy();
  const review = page.getByRole("region", { name: "Converted PDF review" });
  await expect(
    page.getByRole("heading", { name: "Converted PDF and source review" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Review page 1", exact: true }))
    .toBeVisible();
  const originalsToggle = review.locator("summary").filter({ hasText: "Originals and conversion details" });
  await originalsToggle.press("Enter");
  const originals = review.getByRole("list", { name: "Original files in assembly order" });
  await expect(originals.getByRole("listitem").first()).toContainText("Assembled page 1");
  await expect(originals.getByRole("listitem").last()).toContainText("Assembled pages 2–3");
  await expect(originals.getByRole("link", { name: "Download appendix.pdf" })).toHaveAttribute(
    "href", `/api/content/upload/jobs/${result.uploadJobId}/assets/1.source`,
  );
  await review.getByText("Internal review and publication holds", { exact: true }).click();
  await review.getByRole("combobox", { name: "Completeness", exact: true })
    .selectOption(
      "missing_sections",
    );
  await review.getByRole("textbox", { name: "Internal remarks", exact: true })
    .fill(
      "Approval letter was not supplied with the original sources.",
    );
  await review.getByRole("textbox", {
    name: "Publication hold reason",
    exact: true,
  }).fill(
    "Awaiting approval letter",
  );
  await review.getByRole("combobox", { name: "Observation label", exact: true })
    .selectOption(
      "incomplete_sources",
    );
  await page.getByLabel(
    "I checked the converted pages against the originals.",
    { exact: true },
  ).check();
  await page.getByRole("button", { name: "Save internal review", exact: true })
    .click();
  await expect(page.getByText(/Internal review saved/)).toBeVisible();
  for (const width of [390, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    const critical = await page.evaluate(async () =>
      (await (window as any).axe.run(
        document.querySelector(".peas-file-review"),
      )).violations.filter((v: any) =>
        ["serious", "critical"].includes(v.impact)
      ).map((v: any) => ({ id: v.id, targets: v.nodes.map((node: any) => node.target) }))
    );
    expect(critical).toEqual([]);
    await page.locator(".peas-file-review").screenshot({
      path: test.info().outputPath(`converted-review-${width}.png`),
    });
    await review.locator(".peas-upload-review-notes").screenshot({
      path: test.info().outputPath(`review-form-${width}.png`),
    });
  }
  await page.getByRole("button", { name: "Add document details", exact: true }).click();
  await page.locator("#single-title").fill(
    "Guided fidelity review fixture",
  );
  await page.getByRole("radio", { name: /Manual entry/ }).check();
  await page.locator("#single-abstract").fill(
    "This is the complete administrator-confirmed abstract for the synthetic manuscript.",
  );
  await page.getByRole("combobox", { name: "Add author" }).click();
  await page.getByRole("option", {
    name: "Synthetic Browser Author",
    exact: true,
  }).click();
  await page.getByRole("combobox", { name: "Publication month" }).click();
  await page.getByRole("option", { name: "January", exact: true }).click();
  await page.locator("#single-year").fill("2027");
  await page.getByRole("button", { name: "Add classification", exact: true }).click();
  await page.getByRole("textbox", { name: "Search or add topics" }).fill(
    "Synthetic",
  );
  await page.getByRole("option", { name: "Synthetic education", exact: true })
    .click();
  await page.getByRole("button", { name: "Review upload", exact: true }).click();
  const saved = page.waitForResponse((r) =>
    new URL(r.url()).pathname === "/api/documents" &&
    r.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Save privately for review", exact: true })
    .click();
  const record = await (await saved).json();
  expect(record.review_status).toBe("pending_review");
  expect(record.is_public).toBe(false);
  expect(record.publication_date).toBe("2027-01-01T00:00:00.000Z");
  const denied = await page.request.put(`/api/documents/${record.id}/review`, {
    data: { decision: "approved", publish: true },
  });
  expect(denied.status()).toBe(422);
  expect(await denied.text()).toContain("Awaiting approval letter");
  const job = await (await page.request.get(
    `/api/content/upload/jobs/${result.uploadJobId}`,
  )).json();
  expect(job.documentId).toBe(record.id);
  expect(job.components.map((c: any) => c.name)).toEqual([
    "front.pdf",
    "appendix.pdf",
  ]);
  const manifest = await (await page.request.get(
    `/api/content/upload/jobs/${job.id}/assets/manifest`,
  )).json();
  expect(manifest.review.issueKind).toBe("incomplete_sources");
  expect(manifest.components).toHaveLength(2);
  const anonymous = await page.context().browser()!.newContext({
    storageState: { cookies: [], origins: [] },
  });
  expect(
    (await anonymous.request.get(
      `/api/content/upload/jobs/${job.id}/assets/0.source`,
    )).status(),
  ).toBe(401);
  expect(
    (await anonymous.request.get(
      `/storage/private-originals/${job.id}/0.source`,
    )).status(),
  ).toBe(403);
  expect(
    (await anonymous.request.get(`/api/public/documents/${record.id}/download`))
      .status(),
  ).toBe(404);
  expect(
    (await page.request.put(`/api/content/upload/jobs/${job.id}/review`, {
      data: { ...job.review, completeness: "complete", holdReason: "" },
    })).ok(),
  ).toBeTruthy();
  expect(
    (await page.request.put(`/api/documents/${record.id}/review`, {
      data: { decision: "approved", publish: true },
    })).ok(),
  ).toBeTruthy();
  expect(
    (await anonymous.request.get(`/api/public/documents/${record.id}/download`))
      .status(),
  ).toBe(200);
  await anonymous.close();
});

test("a skipped printed page number in one source can be verified and flagged after stitching", async ({ page }) => {
  await page.goto("/admin/Components/upload_document.html");
  const input = page.getByLabel("Document file", { exact: true });
  await expect(input).toBeEnabled();
  await input.setInputFiles(["front.pdf", "page-number-gap.pdf"].map(name => path.join(artifacts!, name)));
  const prepared = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/content/upload" && response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Prepare PDF", exact: true }).click();
  const { uploadJobId } = await (await prepared).json();
  const review = page.getByRole("region", { name: "Converted PDF review" });
  await expect(review.getByText("The preview counts physical PDF pages. Printed page numbers may differ.")).toBeVisible();
  const pageNumber = review.getByRole("spinbutton", { name: "Page number", exact: true });
  const renderedPage = review.locator(".textLayer");
  await review.getByRole("button", { name: /^Review page 4\b/ }).click();
  await expect(pageNumber).toHaveValue("4");
  await expect(renderedPage).toContainText("Printed page 4");

  await review.getByLabel("PDF preview").selectOption({ label: "page-number-gap.pdf (3 pages)" });
  await expect(review.getByText(/This file occupies pages 2–4 in the assembled PDF/)).toBeVisible();
  await review.getByRole("button", { name: /^Review page 2\b/ }).click();
  await expect(renderedPage).toContainText("Printed page 2");
  await review.getByRole("button", { name: /^Review page 3\b/ }).click();
  await expect(renderedPage).toContainText("Printed page 4");

  await review.getByText("Internal review and publication holds", { exact: true }).click();
  const remarks = "page-number-gap.pdf, PDF page 3 (assembled page 4): printed 4 after printed 2.";
  const holdReason = "Verify the jump from printed page 2 to 4 before publication.";
  await review.getByLabel("Observation label").selectOption("source_error");
  await review.getByLabel("Internal remarks").fill(remarks);
  await review.getByLabel("Publication hold reason").fill(holdReason);
  await review.getByRole("button", { name: "Save internal review", exact: true }).click();
  await expect(review.getByText(/Internal review saved/)).toBeVisible();
  const job = await (await page.request.get(`/api/content/upload/jobs/${uploadJobId}`)).json();
  expect(job.result.metadata.pageCount).toBe(4);
  expect(job.review).toMatchObject({ issueKind: "source_error", remarks, holdReason });
});

test("switching to an issue or batch preserves the selected paper", async ({ page }) => {
  await page.goto("/admin/Components/upload_document.html");
  const file = page.getByLabel("Document file", { exact: true });
  await expect(file).toBeEnabled();
  await file.setInputFiles(path.join(artifacts!, "front.pdf"));
  const order = page.getByRole("list", { name: "Document file reading order" });
  for (const [task, heading] of [
    ["Upload a complete issue PDF", "Select the issue PDF"],
    ["Import a batch", "Import a batch"],
  ]) {
    await page.getByRole("button", { name: "Change upload type" }).click();
    await page.getByRole("menuitem", { name: task, exact: true }).click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Change upload type" }).click();
    await page.getByRole("menuitem", { name: "Upload a paper", exact: true }).click();
    await expect(order).toContainText("front.pdf");
  }
});

test("immediate reload restores the latest reading order", async ({ page }) => {
  await page.goto("/admin/Components/upload_document.html");
  const file = page.getByLabel("Document file", { exact: true });
  await expect(file).toBeEnabled();
  await file.setInputFiles(["front.pdf", "appendix.pdf"].map(name => path.join(artifacts!, name)));
  await expect(page.getByText("Draft saved on this device", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Move appendix.pdf up" }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.reload();
  const rows = page.getByRole("list", { name: "Document file reading order" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("appendix.pdf");
  await expect(rows.last()).toContainText("front.pdf");
});
