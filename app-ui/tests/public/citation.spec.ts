import { expect, test, type Page } from "@playwright/test";
import { source as axeSource } from "axe-core";

const standaloneId = "e6f24c83-aeaa-47e0-9c11-a2bd5279baa1";
const issueId = "5f31be70-1edf-4079-adfa-f85754bc0f20";
const paperId = "a713db79-7464-4c87-897c-5223db16b3c3";
const issuePath = `/pages/guest-compiled.html?id=${issueId}`;
const paperPath = `/pages/guest-single.html?id=${paperId}`;
const issue = {
  id: 8, public_id: issueId, title: "SYNERGY Vol. 7 (2022-2023)",
  category: "SYNERGY", volume: 7, issue_number: 2, start_year: 2022, end_year: 2023,
};
const paper = {
  id: 4, public_id: paperId, title: "Learning through fieldwork",
  authors: [{ id: "a", full_name: "Ana M. de la Cruz" }, { id: "b", full_name: "Ben Lim" }],
  publication_date: "2023-01-01", publication_date_precision: "year",
  printed_page_range: { first: "103", last: "110" }, pages: 8, download_available: true,
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: null }));
});

async function chooseFormat(page: Page, style: string) {
  await page.getByRole("combobox", { name: "Format" }).click();
  await page.getByRole("option", { name: style, exact: true }).click();
}

test("standalone citation switches styles and copies the preview and style-independent details", async ({ page, context, browserName }, testInfo) => {
  if (testInfo.project.name === "pixel-7") await page.setViewportSize({ width: 320, height: 800 });
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  } else {
    await page.addInitScript(() => {
      const nativeClipboard = navigator.clipboard;
      Object.defineProperty(navigator, "clipboard", { value: {
        write: async (items: ClipboardItem[]) => {
          await nativeClipboard.write(items);
          const blob = await items[0].getType("text/plain");
          sessionStorage.setItem("copied-citation", await blob.text());
        },
        writeText: async (value: string) => {
          await nativeClipboard.writeText(value);
          sessionStorage.setItem("copied-citation", value);
        },
      } });
    });
  }
  const readClipboard = () => page.evaluate((actual) => actual
    ? navigator.clipboard.readText()
    : sessionStorage.getItem("copied-citation"), browserName === "chromium");

  await page.route("**/api/guest/documents/6", (route) => route.fulfill({ json: { document: {
    id: 6, public_id: standaloneId, title: "Life along the coast",
    author_names: ["Lina Santos"], publication_date: "2024-04-01",
    publication_date_precision: "month", document_type: "THESIS", download_available: false,
    thesis_description: "Master’s thesis", awarding_institution: "Example University",
    repository_name: "Example Research Repository",
  } } }));
  await page.goto("/pages/guest-single.html?id=6&viewer=1#notes");
  // The portaled dialog must stay readable with a light page foreground.
  await page.addStyleTag({ content: "body { color: white; }" });
  const trigger = page.getByRole("button", { name: "Copy citation", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Copy citation" });
  const toasts = page.getByRole("region", { name: /Notifications/ }).getByRole("listitem");
  const preview = dialog.getByRole("group", { name: "Preview" }).locator("p");
  const format = dialog.getByRole("combobox", { name: "Format" });
  const titleColor = await dialog.getByRole("heading").evaluate((title) => getComputedStyle(title).color);
  await expect(preview).toHaveCSS("color", titleColor);
  const copiedUrl = new URL(`/pages/guest-single.html?id=${standaloneId}`, page.url()).href;
  await expect(format).toHaveText("APA");
  const apa = `Santos, L. (2024). Life along the coast [Master’s thesis, Example University]. Example Research Repository. ${copiedUrl}`;
  await expect(preview).toHaveText(apa);
  await expect(preview.locator("em")).toHaveText("Life along the coast");
  await dialog.getByRole("button", { name: "Copy citation" }).click();
  await expect(toasts).toHaveText("Citation copied.");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await expect.poll(readClipboard).toBe(apa);
  await page.screenshot({ path: testInfo.outputPath("citation-toast.png"), animations: "disabled" });

  await format.press("ArrowDown");
  const formats = page.getByRole("listbox", { name: "Format" });
  await expect(formats.getByRole("option", { name: "APA", selected: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(formats.getByRole("option", { name: "MLA" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(format).toBeFocused();
  await expect(format).toHaveText("MLA");
  await expect(preview).toHaveText(`Santos, Lina. Life along the coast. April 2024. Thesis. ${copiedUrl}`);
  await dialog.getByRole("button", { name: "Copy citation" }).click();
  await expect(toasts).toHaveText("Citation copied.");
  await expect.poll(readClipboard).toBe(await preview.textContent());
  if (browserName === "chromium") {
    const html = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return (await item.getType("text/html")).text();
    });
    expect(html).toContain("Life along the coast</em>");
  }

  const details = `Title: Life along the coast\nAuthors: Lina Santos\nPublication date: April 2024\nDocument type: Thesis\nPublic link: ${copiedUrl}`;
  for (const style of ["MLA", "Chicago", "APA"]) {
    await chooseFormat(page, style);
    await dialog.getByRole("button", { name: "Copy record details" }).click();
    await expect(toasts).toHaveText("Record details copied.");
    await expect.poll(readClipboard).toBe(details);
  }
  await chooseFormat(page, "Chicago");
  await expect(preview).toHaveText(`Santos, Lina. “Life along the coast.” Thesis, 2024. ${copiedUrl}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.addScriptTag({ content: axeSource });
  expect(await page.evaluate(async () => (await (window as any).axe.run("[role=dialog]", {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
  })).violations)).toEqual([]);
  await format.press("ArrowDown");
  await expect(formats.getByRole("option", { name: "Chicago", selected: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(format).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("APA preserves ambiguous catalog names and still initials an inverted name", async ({ page }) => {
  await page.route(`**/api/guest/documents/${paperId}`, (route) => route.fulfill({ json: {
    document: { ...paper, author_names: ["Sr. Helen Malubay, SPC", "Santos, Lina"], parent_issue: issue },
  } }));
  await page.goto(paperPath);
  await page.getByRole("button", { name: "Copy paper citation", exact: true }).click();
  const preview = page.getByRole("group", { name: "Preview" }).locator("p");
  await expect(preview).toHaveText(`Sr. Helen Malubay, SPC, & Santos, L. (2023). Learning through fieldwork. SYNERGY, 7(2), 103–110. ${page.url()}`);
});

test("an issue with no cataloged papers has an issue citation with its own link and recorded credits", async ({ page }) => {
  await page.route(`**/api/guest/compiled-documents/${issueId}`, (route) => route.fulfill({ json: {
    ...issue, complete_download_available: true, children: [],
    editors: [{ full_name: "Rain Rivera" }],
  } }));
  await page.goto(issuePath);
  await expect(page.getByRole("link", { name: "Read issue (opens in a new tab)" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Copy paper citation/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Copy issue citation" }).click();
  const dialog = page.getByRole("dialog", { name: "Copy issue citation" });
  const preview = dialog.getByRole("group", { name: "Preview" }).locator("p");
  await expect(preview).toHaveText(`Rivera, R. (Ed.). (2022–2023). SYNERGY, 7(2). ${page.url()}`);
  await chooseFormat(page, "MLA");
  await expect(preview).toHaveText(`Rivera, Rain, editor. SYNERGY, vol. 7, no. 2, 2022–2023. ${page.url()}`);
  await chooseFormat(page, "Chicago");
  await expect(preview).toHaveText(`Rivera, Rain, ed. SYNERGY 7, no. 2 (2022–2023). ${page.url()}`);
});

test("an issue paper citation uses the paper date, link, and published pages from either entry point", async ({ page }) => {
  await page.route(`**/api/guest/compiled-documents/${issueId}`, (route) => route.fulfill({ json: {
    ...issue, editors: ["Rain Rivera"], children: [paper],
  } }));
  await page.route(`**/api/guest/documents/${paperId}`, (route) => route.fulfill({ json: {
    document: { ...paper, parent_issue: { ...issue, label: "SYNERGY · 2022-2023 · Vol. 7" } },
  } }));
  await page.goto(issuePath);
  await page.getByRole("button", { name: `Copy paper citation for ${paper.title}` }).click();
  const preview = page.getByRole("group", { name: "Preview" }).locator("p");
  const paperUrl = new URL(paperPath, page.url()).href;
  const apa = `de la Cruz, A. M., & Lim, B. (2023). Learning through fieldwork. SYNERGY, 7(2), 103–110. ${paperUrl}`;
  await expect(preview).toHaveText(apa);
  await chooseFormat(page, "MLA");
  await expect(preview).toHaveText(`de la Cruz, Ana M., and Ben Lim. “Learning through fieldwork.” SYNERGY, vol. 7, no. 2, 2023, pp. 103–110. ${paperUrl}`);
  await chooseFormat(page, "Chicago");
  await expect(preview).toHaveText(`de la Cruz, Ana M. and Ben Lim. “Learning through fieldwork.” SYNERGY 7, no. 2 (2023): 103–110. ${paperUrl}`);
  await page.goto(paperUrl);
  await expect(page.getByRole("heading", { name: paper.title })).toBeVisible();
  await page.getByRole("button", { name: "Copy paper citation", exact: true }).click();
  await expect(preview).toHaveText(apa);
});

test("missing metadata and a denied clipboard leave usable citation and details text", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async () => { throw new Error("Clipboard denied"); },
    } });
  });
  await page.route(`**/api/guest/compiled-documents/${issueId}`, (route) => route.fulfill({ json: {
    id: 8, public_id: issueId, title: "Field reports", start_year: 2022, end_year: 2023,
    children: [{ id: 4, public_id: paperId, title: paper.title, pages: 8 }],
  } }));
  await page.goto(issuePath);
  await page.getByRole("button", { name: `Copy paper citation for ${paper.title}` }).click();
  const dialog = page.getByRole("dialog", { name: "Copy paper citation" });
  const paperUrl = new URL(paperPath, page.url()).href;
  const manualCopy = dialog.getByRole("textbox", { name: "Text to copy" });
  await dialog.getByRole("button", { name: "Copy citation" }).click();
  await expect(dialog.getByRole("status")).toContainText("Clipboard unavailable.");
  await expect(manualCopy).toHaveValue(`Learning through fieldwork. (n.d.). Field reports. ${paperUrl}`);
  await dialog.getByRole("button", { name: "Copy record details" }).click();
  await expect(manualCopy).toHaveValue(`Title: Learning through fieldwork\nPublished in: Field reports\nIssue publication date: 2022–2023\nPublic link: ${paperUrl}`);
});
