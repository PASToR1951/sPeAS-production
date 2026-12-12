import { expect, test, type Locator } from "@playwright/test";
import { source as axeSource } from "axe-core";

const issue = "5f31be70-1edf-4079-adfa-f85754bc0f20";
const paper = "a713db79-7464-4c87-897c-5223db16b3c3";
const issueTitle = "SYNERGY Vol. 7 (2022-2023)";
const issueLabel = "SYNERGY · 2022-2023 · Vol. 7 · College of Arts and Science Education";
const paperTitle = "Implementing Group-based Flipped Classroom Approach to Enhance Conceptual Understanding and Satisfaction in Learning Science";

async function expectSingleActionRow(read: Locator, download: Locator) {
  await expect(read).toBeVisible();
  await expect(download).toBeVisible();
  const [readBox, downloadBox] = await Promise.all([read.boundingBox(), download.boundingBox()]);
  expect(downloadBox!.y).toBeCloseTo(readBox!.y);
  expect(downloadBox!.x).toBeGreaterThanOrEqual(readBox!.x + readBox!.width);
  expect(Math.min(readBox!.height, downloadBox!.height)).toBeGreaterThanOrEqual(44);
}

test.beforeEach(async ({ page }) => {
  if (test.info().project.name === "pixel-7") {
    await page.setViewportSize({ width: 320, height: 800 });
  }
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route(
    "**/api/auth/get-session",
    (route) => route.fulfill({ json: null }),
  );
  await page.route(
    "**/api/features/document-preparation",
    (route) => route.fulfill({ json: { volumeReader: false, imports: false } }),
  );
  await page.route(
    `**/api/guest/compiled-documents/${issue}`,
    (route) =>
      route.fulfill({
        json: {
          id: 8,
          public_id: issue,
          title: issueTitle,
          category: "SYNERGY",
          volume: 7,
          start_year: 2022,
          end_year: 2023,
          department: "CASE",
          complete_download_available: true,
          foreword_download_available: true,
        },
      }),
  );
  await page.route(
    `**/api/guest/compiled-documents/${issue}/children`,
    (route) =>
      route.fulfill({
        json: Array.from({ length: 6 }, (_, i) => ({
          id: i + 1,
          public_id: i === 0 ? paper : undefined,
          title: i === 0 ? paperTitle : `Paper ${i + 1}`,
          authors: [{
            id: "author",
            full_name: i === 0 ? "Renzil Jean A. Abrasado" : "Other researcher",
          }],
          abstract: "Reviewed abstract.",
          classification: i === 0 ? {
            topics: [{ id: 3, name: "Education" }],
            keywords: [{ id: 55, name: "Brand salience" }],
          } : undefined,
          publication_date: i === 0 ? "2023-04-05" : undefined,
          pages: i === 0 ? 17 : 12,
          download_available: i !== 5,
        })),
      }),
  );
});
test("issue paper tags stay readable on hover and keyboard focus", async ({ page, browserName }, testInfo) => {
  await page.goto(`/pages/guest-compiled.html?id=${issue}`);
  const card = page.getByRole("article", { name: paperTitle });
  const topic = card.getByRole("link", { name: "Education", exact: true });
  const keyword = card.getByRole("link", { name: "Brand salience", exact: true });

  if (!testInfo.project.use.hasTouch) {
    await topic.hover();
    await expect(topic).toHaveCSS("color", "rgb(255, 255, 255)");
    await keyword.hover();
    await expect(keyword).toHaveCSS("color", "rgb(255, 255, 255)");
    await card.locator(".peas-document-child-card__terms").last().screenshot({ path: testInfo.outputPath("keyword-hover.png") });
    await page.mouse.move(0, 0);
  }

  await topic.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(keyword).toBeFocused();
  await expect(keyword).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(keyword).toHaveCSS("outline-style", "solid");
});

test("issue actions keep paper downloads distinct, filter contents and remain usable on narrow screens", async ({ context, page }) => {
  await page.goto(`/pages/guest-compiled.html?id=${issue}`);
  const contents = page.getByRole("region", { name: "Table of contents" });
  const entries = contents.getByRole("listitem");
  await expect(entries).toHaveCount(6);
  await expect(entries.first().getByRole("link", { name: paperTitle })).toHaveAttribute("href", `#issue-paper-${paper}`);
  await expect(entries.first()).toContainText("Renzil Jean A. Abrasado");
  await expect(entries.first().getByText("2023", { exact: true })).toBeVisible();
  await expect(entries.last()).toContainText("Paper 6");
  await expect(entries.last()).toContainText("Year unavailable");
  await expect(page.getByRole("heading", { name: "Papers in this issue" }))
    .toBeVisible();
  const complete = page.getByRole("link", {
    name: "Download Synergy",
  });
  await expect(complete).toHaveAttribute(
    "href",
    `/api/public/compiled-documents/${issue}/complete/download`,
  );
  const read = page.getByRole("link", { name: "Read issue (opens in a new tab)" });
  const inlinePdf = `/api/public/compiled-documents/${issue}/complete/inline`;
  await expectSingleActionRow(read, complete);
  await expect(read).toHaveAttribute("href", inlinePdf);
  await expect(read).toHaveAttribute("target", "_blank");
  await expect(read).toHaveAttribute("rel", "noopener");
  // Intercept the navigation so the test works without a browser PDF viewer.
  await context.route(`**${inlinePdf}`, (route) => route.fulfill({ body: "Issue PDF endpoint" }));
  const [issueTab] = await Promise.all([context.waitForEvent("page"), read.press("Enter")]);
  await expect(issueTab).toHaveURL(inlinePdf);
  await expect(page).toHaveURL(`/pages/guest-compiled.html?id=${issue}`);
  await issueTab.close();
  await expect(complete).toHaveAccessibleDescription(/One PDF with the papers in publication order/);
  await expect(page.getByRole("heading", { name: "Collection foreword" }))
    .toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download foreword" }))
    .toHaveCount(0);
  const download = page.getByRole("link", {
    name: /Download PDF for Implementing/,
  });
  await expect(download).toHaveAttribute(
    "href",
    `/api/public/documents/${paper}/download`,
  );
  await expectSingleActionRow(page.getByRole("link", { name: /Read paper titled Implementing/ }), download);
  await download.focus();
  await expect(download).toBeFocused();
  await page.getByRole("searchbox", { name: "Find a paper by title or author" })
    .fill("Abrasado");
  await expect(page.locator(".peas-document-child-card")).toHaveCount(1);
  await expect(entries).toHaveCount(6);
  await expect(page.getByText("1 matching papers", { exact: true }))
    .toBeVisible();
  expect(
    await page.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth
    ),
  ).toBe(true);
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () =>
    (await (window as any).axe.run("main", {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
    })).violations
  );
  expect(violations).toEqual([]);
  await page.screenshot({
    path: `test-results/issue-reader-${test.info().project.name}.png`,
    fullPage: true,
  });
});
test("issue contents jump to the matching card below the sticky header", async ({ page }) => {
  const issuePage = `/pages/guest-compiled.html?id=${issue}`;
  const firstAnchor = `#issue-paper-${paper}`;
  const lastAnchor = "#issue-paper-6";
  await page.goto(issuePage);
  const contents = page.getByRole("region", { name: "Table of contents" });
  const banner = page.getByRole("banner");
  const firstCard = page.locator(firstAnchor);
  const lastCard = page.locator(lastAnchor);

  await contents.getByRole("link", { name: paperTitle }).press("Enter");
  await expect(page).toHaveURL(issuePage + firstAnchor);
  await expect(firstCard).toBeFocused();
  await expect(firstCard.getByText("Selected paper", { exact: true })).toBeVisible();
  await expect(contents.getByRole("link", { name: paperTitle })).toHaveAttribute("aria-current", "location");
  await expect.poll(async () => (await firstCard.boundingBox())!.y - (await banner.boundingBox())!.height).toBeGreaterThan(0);
  await expect(firstCard).toBeInViewport();
  await expect(firstCard.getByRole("link", { name: `Read paper titled ${paperTitle}` })).toHaveAttribute("href", `/pages/guest-single.html?id=${paper}`);

  const filter = page.getByRole("searchbox", { name: "Find a paper by title or author" });
  await filter.fill("Abrasado");
  await expect(lastCard).toHaveCount(0);
  await contents.getByRole("link", { name: "Paper 6", exact: true }).click();
  await expect(filter).toHaveValue("");
  await expect(page).toHaveURL(issuePage + lastAnchor);
  await expect(lastCard).toBeInViewport();
  await expect(lastCard.getByText("Selected paper", { exact: true })).toBeVisible();
  await expect(firstCard.getByText("Selected paper", { exact: true })).toHaveCount(0);

  await page.goto("about:blank");
  await page.goto(issuePage + firstAnchor);
  await expect(firstCard).toBeInViewport();
  await expect(firstCard.getByText("Selected paper", { exact: true })).toBeVisible();
  await expect.poll(async () => (await firstCard.boundingBox())!.y - (await banner.boundingBox())!.height).toBeGreaterThan(0);
});

test("keyword search shows one paper with a secondary link to its full issue", async ({ page, browserName }, testInfo) => {
  const keyword = "By-Term Scheme";
  const compiled = {
    id: 8,
    public_id: issue,
    title: "CONFLUENCE Vol. 12 (2021-2022)",
    document_type: "CONFLUENCE",
    is_compiled: true,
    volume: 12,
    issue: "1",
    start_year: 2021,
    end_year: 2022,
    child_count: 5,
    issue_author_names: ["Erven Noay", "Roel Jumawan"],
  };
  const matchingPaper = {
    id: 1,
    public_id: paper,
    title: "By-term Subject Loading: Its Perceived Advantages and Disadvantages among College Faculty",
    document_type: "CONFLUENCE",
    description: "This study aims to determine the advantages and disadvantages of by-term subject loading as perceived by college faculty.",
    publication_date: "2022-01-01",
    publication_date_precision: "year",
    authors: [{ full_name: "Roel Jumawan, Ed.D." }, { full_name: "Erven Noay, MA" }],
    parent_issue: { id: issue, label: "CONFLUENCE · 2021-2022 · Vol. 12 · No. 1" },
  };
  await page.route("**/api/documents?*", (route) => {
    const keywordSearch = new URL(route.request().url()).searchParams.get("keyword") === "74";
    return route.fulfill({
      json: keywordSearch
        ? { documents: [matchingPaper], keywordName: keyword, paperCount: 1, issueCount: 0 }
        : { documents: [compiled], paperCount: 0, issueCount: 1 },
    });
  });

  await page.goto("/pages/searchResultsPage.html?keyword=74");
  const issueResult = page.getByRole("link", { name: "Browse issue: CONFLUENCE Vol. 12", exact: true });
  const paperResult = page.getByRole("link", { name: `View paper: ${matchingPaper.title}`, exact: true });
  const fullIssueLink = page.getByRole("link", { name: `Browse full issue: ${matchingPaper.parent_issue.label}`, exact: true });
  const card = page.getByRole("article").filter({ has: paperResult });
  await expect(page.getByRole("heading", { name: `Keyword “${keyword}”` })).toBeVisible();
  await expect(page.getByText("1 record found", { exact: true })).toBeVisible();
  await expect(page.getByText("1 paper", { exact: true })).toBeVisible();
  await expect(issueResult).toHaveCount(0);
  await expect(paperResult).toHaveAttribute("href", `/pages/guest-single.html?id=${paper}`);
  await expect(paperResult).toHaveAccessibleDescription(`Published in ${matchingPaper.parent_issue.label}`);
  await expect(card.getByText(matchingPaper.description)).toBeVisible();
  await expect(card.getByText("Roel Jumawan, Ed.D., Erven Noay, MA")).toBeVisible();
  await expect(card.getByText("2022", { exact: true })).toBeVisible();
  await expect(fullIssueLink).toHaveAttribute("href", `/pages/guest-compiled.html?id=${issue}`);
  await paperResult.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(fullIssueLink).toBeFocused();
  await fullIssueLink.blur();
  await page.locator(".peas-public-search-results-list").screenshot({ path: testInfo.outputPath("issue-search-cards.png") });
  await fullIssueLink.click();
  await expect(page).toHaveURL(`/pages/guest-compiled.html?id=${issue}`);

  await page.goto(`/pages/searchResultsPage.html?q=${encodeURIComponent(compiled.title)}`);
  await expect(issueResult).toHaveAccessibleDescription("Issue 1 · SY 2021–2022 · 5 papers");
  await page.goto("/pages/searchResultsPage.html?category=CONFLUENCE");
  await expect(issueResult).toHaveAttribute("href", `/pages/guest-compiled.html?id=${issue}`);
  await expect(issueResult).toHaveAccessibleDescription("Issue 1 · SY 2021–2022 · 5 papers");
  const issueAuthors = page.getByRole("button", { name: "2 authors" });
  if (testInfo.project.name === "pixel-7") await issueAuthors.tap();
  else await issueAuthors.hover();
  await expect(page.getByRole("dialog", { name: "Issue authors" }).getByRole("listitem")).toHaveText(compiled.issue_author_names);
  await expect(page.getByText(/Unknown author|Publication date not specified/)).toHaveCount(0);
});

test("search and paper details distinguish a paper from its parent issue", async ({ page }, testInfo) => {
  const parentIssue = { id: issue, label: issueLabel };
  await page.route("**/api/documents?*", (route) => route.fulfill({
    json: {
      documents: [
        { id: 1, public_id: paper, title: paperTitle, document_type: "SYNERGY", parent_issue: parentIssue },
        { id: 8, public_id: issue, title: issueTitle, document_type: "SYNERGY", is_compiled: true, child_count: 6 },
      ],
    },
  }));
  await page.route(
    `**/api/guest/documents/${paper}`,
    (route) =>
      route.fulfill({
        json: {
          document: {
            id: 1,
            public_id: paper,
            title: paperTitle,
            authors: [{ full_name: "Renzil Jean A. Abrasado" }],
            pages: 17,
            printed_page_range: { first: "1", last: "17" },
            download_available: true,
            parent_issue: parentIssue,
          },
        },
      }),
  );
  await page.goto(`/pages/searchResultsPage.html?q=${encodeURIComponent(paperTitle)}`);
  const paperResult = page.getByRole("link", { name: `View paper: ${paperTitle}` });
  const issueResult = page.getByRole("link", { name: `Browse issue: ${issueTitle}` });
  await expect(paperResult).toHaveAttribute("href", `/pages/guest-single.html?id=${paper}`);
  await expect(paperResult).toHaveAccessibleDescription(`Published in ${issueLabel}`);
  await expect(issueResult).toHaveAttribute("href", `/pages/guest-compiled.html?id=${issue}`);
  await paperResult.focus();
  await page.keyboard.press("Enter");

  await expect(page.getByText("Printed pages 1–17", { exact: true })).toBeVisible();
  await expect(page.getByText("17 PDF pages", { exact: true })).toHaveCount(0);
  const browseIssue = page.getByRole("link", { name: `Browse issue: ${issueLabel}` });
  await expect(browseIssue).toHaveAttribute("href", `/pages/guest-compiled.html?id=${issue}`);
  await expect(page.getByText("Published in", { exact: true })).toBeVisible();
  await expect(page.getByText(issueLabel, { exact: true })).toBeVisible();
  expect((await browseIssue.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  const read = page.getByRole("link", { name: "Read paper (opens in a new tab)", exact: true });
  const download = page.getByRole("link", { name: "Download PDF", exact: true });
  await expect(download).toHaveAttribute("href", `/api/public/documents/${paper}/download`);
  await expectSingleActionRow(read, download);
  await page.screenshot({ path: testInfo.outputPath("paper-details.png") });
  await page.getByRole("region", { name: "Paper actions" }).screenshot({
    path: testInfo.outputPath("paper-actions.png"),
  });
  const inlineUrl = `/api/public/documents/${paper}/inline`;
  await page.context().route(`**${inlineUrl}`, (route) => route.fulfill({ body: "Paper PDF response" }));
  const [paperTab] = await Promise.all([page.waitForEvent("popup"), read.press("Enter")]);
  await expect(paperTab).toHaveURL(inlineUrl);
  await expect(page).toHaveURL(`/pages/guest-single.html?id=${paper}`);
  await paperTab.close();

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await browseIssue.focus();
  await expect(browseIssue).toHaveCSS("outline-style", "solid");
  const arrow = browseIssue.locator("svg");
  await expect(arrow).not.toHaveCSS("transform", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(arrow).toHaveCSS("transform", "none");
  const navbar = (await page.getByRole("banner").boundingBox())!;
  expect((await browseIssue.boundingBox())!.y).toBeGreaterThanOrEqual(navbar.y + navbar.height);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/pages/guest-compiled.html?id=${issue}`);
  await expect(page.getByRole("heading", { name: issueTitle })).toBeVisible();
});
test("legacy collections offer a ZIP of available PDFs and preserve the table of contents", async ({ page }) => {
  await page.route(
    `**/api/guest/compiled-documents/${issue}`,
    (route) =>
      route.fulfill({
        json: {
          id: 8,
          public_id: issue,
          title: "Dissertation compilation",
          category: "DISSERTATION",
          complete_download_available: false,
          foreword_download_available: true,
        },
      }),
  );
  await page.goto(`/pages/guest-compiled.html?id=${issue}`);
  const compilation = page.getByRole("link", { name: "Download Dissertation" });
  await expect(compilation).toHaveAttribute("href", `/api/public/compiled-documents/${issue}/compilation/download`);
  await expect(compilation).toHaveAccessibleDescription(/A ZIP with 5 paper PDFs in publication order/);
  await expect(page.getByRole("link", { name: /^Read issue/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download foreword" }))
    .toHaveAttribute("href", `/api/public/compiled-documents/${issue}/foreword/download`);
  await expect(page.getByRole("heading", { name: "Collection foreword" }))
    .toHaveCount(0);
  await expect(
    page.getByRole("link", { name: /Download PDF for Implementing/ }),
  ).toBeVisible();
});
