import { expect, test } from "@playwright/test";
import { source as axeSource } from "axe-core";

const routes = [
  "/index.html", "/news.html", "/faq.html", "/pages/searchResultsPage.html", "/contact.html",
  "/pages/miscellaneous/T&A-Public.html", "/pages/miscellaneous/Privacy.html",
  "/log-in.html", "/reset-password.html", "/pages/authorprofile.html",
  "/pages/guest-single.html", "/pages/guest-compiled.html",
];

for (const route of routes) {
  test(`${route} uses the shared public application`, async ({ page }) => {
    const response = await page.goto(route);
    expect(response?.status()).toBeLessThan(500);
    await expect(page.locator("#react-public-root")).toBeVisible();
    await expect(page.locator('script[src="/react-ui/main-public.js"]')).toHaveCount(1);
    const forbidden = await page.locator('script[src*="jquery"],script[src*="tailwindcss"],script[src*="flowbite"],script[src*="publicRuntime"],link[href*="fonts.googleapis"]').count();
    expect(forbidden).toBe(0);
  });
}

test("retired newsletter pages and APIs return a sanitized gone response", async ({ page }) => {
  for (const path of ["/newsletter.html#confirm=secret-token", "/admin/Components/newsletter.html"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(410);
    await expect(page.getByRole("heading", { name: "Repository updates discontinued" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("secret-token");
  }

  const apiResponse = await page.request.post("/api/newsletter/subscriptions", {
    data: { email: "person@example.test", token: "secret-token" },
  });
  expect(apiResponse.status()).toBe(410);
  expect(await apiResponse.json()).toEqual({
    error: "newsletter_retired",
    message: "PeAS Repository Updates has been discontinued. No further newsletter messages will be sent.",
    successor_url: "/news.html",
  });
});

test("public news and footer no longer expose newsletter controls", async ({ page }) => {
  await page.goto("/news.html");
  await expect(page.getByRole("heading", { name: "Repository updates" })).toHaveCount(0);
  await expect(page.getByLabel("Newsletter email address")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Subscribe" })).toHaveCount(0);
});

test("administrator password recovery sends the account email and accepts the magic-link token", async ({ page }) => {
  let resetRequest: Record<string, unknown> | null = null;
  let passwordUpdate: Record<string, unknown> | null = null;
  await page.route("**/api/auth/get-session", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "null",
  }));
  await page.route("**/api/auth/request-password-reset", (route) => {
    resetRequest = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: true }),
    });
  });

  await page.goto("/log-in.html");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Administrator email").fill("External.Admin@Example.com");
  await page.getByRole("button", { name: "Send reset instructions" }).click();

  expect(resetRequest).toEqual({
    email: "external.admin@example.com",
    redirectTo: "/reset-password.html",
  });
  await expect(page.getByRole("status")).toContainText("reset link has been sent");

  await page.route("**/api/auth/reset-password", (route) => {
    passwordUpdate = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: true }),
    });
  });
  await page.goto("/reset-password.html?token=single-use-token");
  await page.getByLabel("New password").fill("A-longer-password-2026");
  await page.getByLabel("Confirm password").fill("A-longer-password-2026");
  await page.getByRole("button", { name: "Reset password" }).click();

  expect(passwordUpdate).toEqual({
    newPassword: "A-longer-password-2026",
    token: "single-use-token",
  });
  await expect(page.getByRole("status")).toContainText("Password updated");
});

test("invalid password reset links fail closed", async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "null",
  }));
  await page.goto("/reset-password.html?error=INVALID_TOKEN");
  await expect(page.getByRole("alert")).toContainText("invalid or has expired");
  await expect(page.getByRole("button", { name: "Reset password" })).toBeDisabled();
});

test("FAQ page supports searchable, categorized, accessible answers", async ({ page }) => {
  await page.route("**/api/experience/public", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await page.goto("/faq.html");

  await expect(page).toHaveTitle("Frequently Asked Questions | PeAS");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", "Get quick answers about browsing, searching, downloading, and requesting support in the PeAS research repository.");
  await expect(page.getByRole("heading", { name: "Frequently asked questions", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "All topics", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Getting started", exact: true })).toBeVisible();
  await expect(page.getByText("What is PeAS and what can I find here?", { exact: true })).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Search frequently asked questions" });
  await search.fill("download a full paper");
  await expect(page.getByText("How do I download a full paper?", { exact: true })).toBeVisible();
  await expect(page.locator(".peas-faq-result-count")).toHaveText("1 answer");

  const question = page.getByRole("button", { name: "How do I download a full paper?" });
  await expect(question).toHaveAttribute("aria-expanded", "false");
  await question.click();
  await expect(question).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText(/choose Download PDF/i)).toBeVisible();

  await page.getByRole("button", { name: "Clear FAQ search" }).click();
  await page.getByRole("button", { name: "Downloads and access", exact: true }).click();
  await expect(page.getByRole("button", { name: "Downloads and access", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".peas-faq-group")).toHaveCount(1);
  await expect(page.locator(".peas-faq-item")).toHaveCount(1);

  await search.fill("not a real FAQ question");
  await expect(page.getByRole("status")).toContainText("No questions match");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("What is PeAS and what can I find here?", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Still have a question?").getByRole("link", { name: "Contact the office" })).toHaveAttribute("href", "/contact.html");

  await page.setViewportSize({ width: 375, height: 667 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await page.goto("/faq");
  expect(new URL(page.url()).pathname).toBe("/faq.html");
});

test("terms page provides a focused reading path", async ({ page }) => {
  await page.goto("/pages/miscellaneous/T&A-Public.html");

  await expect(page.getByRole("heading", { name: "Terms & Conditions", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Start reading/ })).toHaveAttribute("href", "#legal-0");
  await expect(page.getByRole("navigation", { name: "Terms & Conditions sections" }).getByRole("link")).toHaveCount(5);
  await expect(page.locator(".peas-legal-section")).toHaveCount(5);
  await expect(page.locator(".peas-legal-nav__links a.is-active")).toHaveText(/Introduction/);
  await expect(page.getByRole("link", { name: /Contact the office/ })).toHaveAttribute("href", "/contact.html");

  await page.setViewportSize({ width: 375, height: 667 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("status routes share one shader error page and preserve HTTP status codes", async ({ page }) => {
  const statuses = [400, 401, 403, 404, 408, 429, 500, 503] as const;

  for (const status of statuses) {
    const response = await page.goto(`/error/${status}`);
    expect(response?.status()).toBe(status);
    await expect(page.locator(".peas-error-page")).toBeVisible();
    await expect(page.getByText(`HTTP ${status}`, { exact: false })).toBeVisible();
    await expect(page.locator(".peas-error-page__shader")).toHaveAttribute("data-renderer", /webgl-fragment-shader|gradient-fallback/);
    await expect(page.locator(".peas-public-navbar")).toHaveCount(0);
    await expect(page.locator(".peas-public-footer")).toHaveCount(0);
    await expect(page.locator(".peas-error-page__logos img")).toHaveCount(2);
    await expect(page.locator(".peas-grid-motion__row")).toHaveCount(4);
    await expect(page.locator(".peas-grid-motion__item")).toHaveCount(28);
    expect(await page.evaluate(() => document.body.dataset.peasErrorStatus)).toBe(String(status));
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
  }

  const missingResponse = await page.goto("/a-page-that-does-not-exist");
  expect(missingResponse?.status()).toBe(404);
  await expect(page.getByText("HTTP 404", { exact: false })).toBeVisible();
  const firstMotionRow = page.locator(".peas-grid-motion__row").first();
  const initialTransform = await firstMotionRow.evaluate((row) => getComputedStyle(row).transform);
  await page.mouse.move((page.viewportSize()?.width ?? 800) - 1, 240);
  await expect.poll(() => firstMotionRow.evaluate((row) => getComputedStyle(row).transform)).not.toBe(initialTransform);
  await page.addScriptTag({ content: axeSource });
  const critical = await page.evaluate(async () => (await (window as any).axe.run()).violations.filter((item: any) => item.impact === "critical"));
  expect(critical).toEqual([]);

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/error/500");
  await expect(page.locator(".peas-error-page__primary")).toBeVisible();
  await expect(page.locator(".peas-error-page__secondary")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
});

test("missing document records use the shared 404 experience", async ({ page }) => {
  await page.route("**/api/guest/documents/missing", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await page.route("**/api/public/documents/missing", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await page.route("**/api/documents/missing?guest=true", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));

  await page.goto("/pages/guest-single.html?id=missing");

  await expect(page.locator(".peas-error-page")).toBeVisible();
  await expect(page.getByText("HTTP 404", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "There is no record at this address." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Search the repository" })).toHaveAttribute("href", "/pages/searchResultsPage.html");
  await expect(page.locator(".peas-public-navbar, .peas-public-footer")).toHaveCount(0);
  await expect(page.locator(".peas-grid-motion__item")).toHaveCount(28);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
});

test("guest compiled records render the collection overview and child works", async ({ page }) => {
  const requestedUrls: string[] = [];
  await page.route("**/api/auth/get-session", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "null",
  }));
  await page.route("**/api/guest/compiled-documents/53", (route) => {
    requestedUrls.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: 53,
        title: "CONFLUENCE Vol. 2 (2010-2012)",
        category: "CONFLUENCE",
        volume: 2,
        start_year: 2010,
        end_year: 2012,
        abstract: "A public collection overview.",
        foreword_download_available: true,
        cover_download_available: true,
        front_cover_page: 1,
        back_cover_page: 4,
        child_count: 1,
        classification: { researchAgendas: [], topics: [], keywords: [] },
      }),
    });
  });
  await page.route("**/api/guest/compiled-documents/53/children", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ children: [{
      id: 31,
      title: "Study One",
      document_type: "THESIS",
      publication_date: "2020-05-01",
      pages: 18,
      download_available: true,
      abstract: "This study examines a practical research problem through a structured review and analysis of the available evidence. The findings provide a useful reference for future researchers, institutional planning, and related community applications across the university.",
      authors: [{ id: "author-1", full_name: "Ana Reyes" }],
      classification: {
        researchAgendas: [{ id: 1, name: "Environmental Discipline and Stewardship" }],
        topics: [{ id: 2, name: "Sustainable construction" }],
        keywords: [{ id: 3, name: "rice hull" }],
      },
    }] }),
  }));
  await page.route("**/api/public/compiled-documents/53/cover/image/*", (route) => route.fulfill({
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aapoAAAAASUVORK5CYII=", "base64"),
  }));

  await page.goto("/pages/guest-compiled.html?id=53");

  await expect(page.getByRole("heading", { name: "CONFLUENCE Vol. 2 (2010-2012)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Collection overview" })).toBeVisible();
  await expect(page.getByText("A public collection overview.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Papers in this issue" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Study One" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ana Reyes" })).toHaveAttribute("href", "/pages/authorprofile.html?id=author-1");
  await expect(page.getByText("Publication date", { exact: true })).toBeVisible();
  await expect(page.getByText("Environmental Discipline and Stewardship", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sustainable construction" })).toHaveAttribute("href", "/pages/searchResultsPage.html?topic=2");
  await expect(page.getByRole("link", { name: "rice hull" })).toHaveAttribute("href", "/pages/searchResultsPage.html?keyword=3");
  await expect(page.getByRole("link", { name: "Read paper titled Study One" })).toHaveText("Read paper");
  await expect(page.getByRole("link", { name: "Read paper titled Study One" })).toHaveAttribute("href", "/pages/guest-single.html?id=31");
  await expect(page.getByRole("link", { name: "Download PDF for Study One" })).toHaveAttribute("href", "/api/public/documents/31/download");
  const abstractToggle = page.getByRole("button", { name: "Show full abstract" });
  await expect(abstractToggle).toHaveAttribute("aria-expanded", "false");
  await abstractToggle.click();
  await expect(page.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("link", { name: "Download foreword" })).toHaveAttribute("href", "/api/public/compiled-documents/53/foreword/download");
  await expect(page.getByRole("heading", { name: "Collection foreword" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download Confluence" })).toHaveAttribute("href", "/api/public/compiled-documents/53/compilation/download");
  const cover = page.getByRole("button", { name: "View cover" });
  const coverImage = cover.locator("img");
  const coverLabel = cover.getByText("View cover");
  await expect(coverImage).toHaveJSProperty("naturalWidth", 1);
  await expect(coverLabel).toBeVisible();
  const [imageBox, labelBox] = await Promise.all([coverImage.boundingBox(), coverLabel.boundingBox()]);
  expect(labelBox!.y).toBeGreaterThanOrEqual(imageBox!.y);
  expect(labelBox!.y + labelBox!.height).toBeLessThanOrEqual(imageBox!.y + imageBox!.height);
  await cover.focus();
  await page.keyboard.press("Enter");
  const gallery = page.getByRole("dialog", { name: "Publication covers" });
  await expect(gallery.getByRole("img", { name: /Front cover/ })).toHaveJSProperty("naturalWidth", 1);
  await expect(gallery.getByRole("img", { name: /Back cover/ })).toHaveJSProperty("naturalWidth", 1);
  await page.keyboard.press("Escape");
  await expect(cover).toBeFocused();
  await expect(page.getByText(/request access/i)).toHaveCount(0);
  await expect(page.locator(".peas-error-page")).toHaveCount(0);
  expect(requestedUrls).toContain("/api/guest/compiled-documents/53");
});

test("compiled records omit unavailable foreword downloads while retaining child detail links", async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.route("**/api/guest/compiled-documents/54", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ id: 54, title: "SYNERGY Vol. 3", category: "SYNERGY", foreword_download_available: false, child_count: 1 }),
  }));
  await page.route("**/api/guest/compiled-documents/54/children", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ children: [{ id: 32, title: "Available child record", document_type: "THESIS", authors: [] }] }),
  }));

  await page.goto("/pages/guest-compiled.html?id=54");
  await expect(page.getByRole("link", { name: "Download foreword" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View cover" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download Synergy" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Collection foreword" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Read paper titled Available child record" })).toHaveAttribute("href", "/pages/guest-single.html?id=32");
  await expect(page.getByRole("link", { name: "Download PDF for Available child record" })).toHaveCount(0);
});

test("public author profiles render publication analytics and filterable works", async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.route("**/api/authors/author-1/profile", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      author: {
        id: "author-1",
        fullName: "Cj Anadon",
        profilePicture: null,
        department: "College of Arts and Sciences",
        affiliation: "St. Paul University Dumaguete",
        biography: "A public research author.",
        degreeProgram: "Master of Arts in Education (MAED)",
      },
      statistics: {
        publicWorksCount: 3,
        categoriesCount: 2,
        coAuthorsCount: 2,
        firstPublicationYear: 2018,
        latestPublicationYear: 2025,
      },
      categoryDistribution: [
        { category: "Thesis", worksCount: 2 },
        { category: "Confluence", worksCount: 1 },
      ],
      publicationsByYear: [{ year: 2018, worksCount: 1 }, { year: 2020, worksCount: 1 }, { year: 2025, worksCount: 1 }],
      works: [
        { id: 136, recordType: "document", title: "Recent thesis", category: "Thesis", abstract: "Recent abstract", publicationDate: "2025-01-01", startYear: null, endYear: null, topics: [{ id: 1, name: "art" }] },
        { id: 137, recordType: "document", title: "Older thesis", category: "Thesis", abstract: null, publicationDate: "2018-01-01", startYear: null, endYear: null, topics: [] },
        { id: 138, recordType: "compiled", title: "Research collection", category: "Confluence", abstract: "Collection abstract", publicationDate: null, startYear: 2020, endYear: 2021, topics: [] },
      ],
    }),
  }));

  await page.goto("/pages/authorprofile.html?id=author-1");
  await expect(page.getByRole("heading", { name: "Cj Anadon", exact: true })).toBeVisible();
  await expect(page.getByText("Research author", { exact: true })).toHaveCount(0);
  await expect(page.getByText("A public research author.", { exact: true })).toBeVisible();
  await expect(page.getByText("Degree program", { exact: true })).toBeVisible();
  await expect(page.getByText("Master of Arts in Education (MAED)", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /About Cj Anadon/ })).toHaveCount(0);
  await expect(page.getByText("3", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Public works", { exact: true })).toBeVisible();
  await expect(page.getByText("Distribution", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Works by category" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Publications by year" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Publications", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Works in PeAS", exact: true })).toHaveCount(0);
  await expect(page.locator(".peas-author-year-chart li")).toHaveCount(3);
  const sectionOrder = await page.evaluate(() => {
    const works = document.querySelector(".peas-author-works-section");
    const history = document.querySelector(".peas-author-timeline");
    const chart = document.querySelector(".peas-author-year-chart");
    const bar = document.querySelector(".peas-author-year-chart li strong");
    return {
      worksBeforeHistory: Boolean(works && history && works.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING),
      chartHeight: chart?.getBoundingClientRect().height ?? 0,
      barHeight: bar?.getBoundingClientRect().height ?? 0,
    };
  });
  expect(sectionOrder.worksBeforeHistory).toBe(true);
  expect(sectionOrder.barHeight).toBeLessThan(sectionOrder.chartHeight * 0.5);
  await expect(page.getByRole("link", { name: "art" })).toHaveAttribute("href", "/pages/searchResultsPage.html?topic=1");
  await expect(page.getByRole("link", { name: "View document" }).first()).toHaveAttribute("href", "/pages/guest-single.html?id=136");

  await page.getByRole("button", { name: /Confluence 1/ }).click();
  await expect(page.getByRole("heading", { name: "Research collection" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent thesis" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View document" })).toHaveAttribute("href", "/pages/guest-compiled.html?id=138");

  await page.setViewportSize({ width: 375, height: 667 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("an author profile with one public work uses the singular label", async ({ page }) => {
  await page.route("**/api/authors/single-work/profile", (route) => route.fulfill({ json: {
    author: { id: "single-work", fullName: "Jane Author" },
    statistics: { publicWorksCount: 1, categoriesCount: 1, coAuthorsCount: 0, firstPublicationYear: 2022, latestPublicationYear: 2022 },
    categoryDistribution: [{ category: "Thesis", worksCount: 1 }],
    publicationsByYear: [{ year: 2022, worksCount: 1 }],
    works: [{ id: 1, recordType: "document", title: "Living Through COVID-19", category: "Thesis", publicationDate: "2022-01-01", topics: [] }],
  } }));

  await page.goto("/pages/authorprofile.html?id=single-work");
  await expect(page.getByText("Public work", { exact: true })).toBeVisible();
  await expect(page.getByText("Degree program", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Public works", { exact: true })).toHaveCount(0);
});

test("navigation shows only the centered logo over the current page", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.goto("/faq.html");
  const home = page.locator(".peas-public-navbar .peas-public-brand");
  // Keep the current document available after the navigation listener runs.
  await home.evaluate((link) => link.addEventListener("click", (event) => event.preventDefault(), { once: true }));
  await home.click();
  const overlay = page.getByRole("status", { name: "Opening page" });
  const logo = overlay.locator(":scope > img:only-child");
  await expect(logo).toBeVisible();
  await expect(overlay).toHaveText("");
  await expect(logo).toHaveCSS("animation-name", "none");
  const offset = await logo.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return Math.hypot(box.x + box.width / 2 - innerWidth / 2, box.y + box.height / 2 - innerHeight / 2);
  });
  expect(offset).toBeLessThan(1);
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(overlay).toHaveCount(0);
});

test("guest document PDF requests leave the paper page usable", async ({ page }) => {
  const requestedDownloads: string[] = [];
  await page.route("**/api/auth/get-session", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "null",
  }));
  await page.route("**/api/guest/documents/132", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      success: true,
      document: {
        id: 132,
        title: "Image-only guest paper",
        document_type: "THESIS",
        abstract: "A public research preview.",
        pages: 2,
        download_available: true,
      },
    }),
  }));
  await page.route("**/api/guest/documents/132/authors", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ authors: [] }),
  }));
  await page.route("**/api/public/documents/132/download", (route) => {
    requestedDownloads.push(new URL(route.request().url()).pathname);
    // Keep this a page-state test. Native downloads can bypass Playwright routing.
    return route.fulfill({ status: 204 });
  });

  await page.goto("/pages/guest-single.html?id=132");

  const paperHeader = page.locator(".peas-document-hero");
  const readLink = paperHeader.getByRole("link", { name: /Read paper/ });
  const downloadLink = paperHeader.getByRole("link", { name: "Download PDF" });
  await expect(readLink).toHaveAttribute("href", "/api/public/documents/132/inline");
  await expect(paperHeader.getByRole("button", { name: "Copy citation" })).toBeVisible();
  await expect(downloadLink).toHaveAttribute("href", "/api/public/documents/132/download");
  const downloadColors = await downloadLink.evaluate((element) => {
    const style = getComputedStyle(element);
    return { foreground: style.color, background: style.backgroundColor };
  });
  expect(downloadColors.foreground).not.toBe(downloadColors.background);
  await expect(page.locator(".peas-document-request-form, .peas-access-request-form")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/request access/i)).toHaveCount(0);
  await downloadLink.click();
  await expect.poll(() => requestedDownloads).toEqual(["/api/public/documents/132/download"]);
  await expect(page).toHaveURL(/\/pages\/guest-single\.html\?id=132$/);
  await expect(page.getByRole("status", { name: "Opening page" })).toHaveCount(0);
});

test("guest document details place the abstract after the title and expose author previews", async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.route("**/api/guest/documents/133", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      success: true,
      document: {
        id: 133,
        title: "A public author paper",
        document_type: "THESIS",
        abstract: "The abstract follows the title card.",
        classification: {
          researchAgendas: [],
          topics: [{ id: 32, name: "art" }, { id: 33, name: "education" }],
          keywords: [],
          complete: true,
          source: "document",
        },
      },
    }),
  }));
  await page.route("**/api/guest/documents/133/authors", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ authors: [{ id: "author-1", full_name: "Dr. Ana Researcher", profile_picture: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", department: "College of Science", affiliation: "St. Paul University Dumaguete" }] }),
  }));
  await page.route("**/api/authors/author-1/preview", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ author: { id: "author-1", fullName: "Dr. Ana Researcher", profilePicture: null, department: "College of Science", affiliation: "St. Paul University Dumaguete", biography: "A public health researcher working with university and community partners.", publicWorksCount: 7, researchCategories: [{ name: "Thesis", worksCount: 6 }, { name: "Dissertation", worksCount: 1 }], viewerActivity: null } }),
  }));
  await page.goto("/pages/guest-single.html?id=133");
  await expect(page.getByRole("heading", { name: "Abstract" })).toBeVisible();
  const paperHeader = page.locator(".peas-document-hero");
  await expect(paperHeader.getByText("PDF unavailable for this record.")).toBeVisible();
  await expect(paperHeader.getByRole("button", { name: "Copy citation" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Read paper|Download PDF/ })).toHaveCount(0);
  await expect(page.getByText(/approval|request access/i)).toHaveCount(0);
  await expect(paperHeader.locator("+ .peas-document-abstract").getByRole("heading", { name: "Abstract" })).toBeVisible();
  await expect(page.getByRole("link", { name: "art" })).toHaveAttribute("href", "/pages/searchResultsPage.html?topic=32");

  const authorLink = page.getByRole("link", { name: "Dr. Ana Researcher" });
  await expect(authorLink).toHaveAttribute("href", "/pages/authorprofile.html?id=author-1");
  await expect(authorLink.locator("img, .peas-author-initials")).toHaveCount(1);
  await authorLink.focus();
  const preview = page.locator(".peas-author-preview-card:visible");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("7 works");
  await expect(preview).toContainText("A public health researcher");
  await expect(preview).toContainText("Thesis (6)");
  await expect(preview).not.toContainText("You saved");
  await expect(preview).not.toContainText("You viewed");
  const profileLink = preview.locator(":scope > .peas-author-preview-card__inner > .peas-author-preview-card__profile");
  await expect(profileLink).toHaveAttribute("href", "/pages/authorprofile.html?id=author-1");
  await profileLink.hover({ force: true });
  await expect(profileLink).toHaveCSS("background-color", "rgb(0, 106, 78)");
  await expect(profileLink).toHaveCSS("color", "rgb(255, 255, 255)");
});

test("public pages share the Home navbar transition in both scroll directions", async ({ page }) => {
  await page.route("**/api/news?*", (route) => route.fulfill({ json: { posts: [], page: 1, totalCount: 0, totalPages: 0 } }));
  for (const route of ["/index.html", "/news.html", "/faq.html", "/contact.html", "/contact"]) {
    await page.goto(route);
    const navbar = page.locator(".peas-public-navbar");
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(navbar).toHaveCSS("background-color", "rgb(250, 249, 246)");

    await page.evaluate(() => window.scrollTo(0, 80));
    await expect(navbar).toHaveClass(/is-scrolled/);
    await expect(navbar).toHaveCSS("background-color", "rgb(0, 106, 78)");

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(navbar).not.toHaveClass(/is-scrolled/);
    await expect(navbar).toHaveCSS("background-color", "rgb(250, 249, 246)");
  }
});

test("the visible navbar action follows the navbar contrast state", async ({ page }) => {
  await page.goto("/faq.html");
  const action = page.locator(".peas-public-nav-actions > :is(.peas-public-repository-button, .peas-public-mobile-toggle):visible");
  await expect(action).toBeVisible();
  const mobile = await action.getAttribute("aria-label") === "Open navigation";
  await expect(action).toHaveCSS("color", mobile ? "rgb(71, 85, 105)" : "rgb(255, 255, 255)");
  await page.evaluate(() => window.scrollTo(0, 80));
  await expect(action).toHaveCSS("color", mobile ? "rgb(230, 230, 230)" : "rgb(0, 84, 62)");
});

test("FAQ and contact share the News entrance and respect reduced motion", async ({ page }) => {
  for (const route of ["/news.html", "/faq.html", "/contact.html"]) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(route);
    const main = page.locator("#main-content");
    await expect(main).toHaveCSS("animation-name", "peas-public-route-enter");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(main).toHaveCSS("animation-name", "none");
    await expect(main).toHaveCSS("opacity", "1");
  }
});

test("FAQ shows placeholders until published answers arrive", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/experience/public", async (route) => {
    await pending;
    const faq = { type: "FaqBlock", props: {
      title: "Published FAQ",
      categories: [{ id: "reading", label: "Reading", items: [{ id: "cite", question: "How do I cite a paper?", answer: "Select Copy citation." }] }],
    } };
    await route.fulfill({ json: { schemaVersion: 6, pages: {
      landing: { data: { content: [] } }, login: { data: { content: [] } }, faq: { data: { content: [faq] } },
    } } });
  });
  try {
    await page.goto("/faq.html", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main-content .peas-ui-skeleton").first()).toBeVisible();
    await expect(page.locator(".peas-faq-question, .peas-faq-result-count")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { name: "Published FAQ" })).toBeVisible();
  await expect(page.locator(".peas-faq-question")).toHaveText("How do I cite a paper?");
  await expect(page.locator("#main-content .peas-ui-skeleton")).toHaveCount(0);
});

test("the mobile navigation drawer keeps links compact and contained", async ({ page }) => {
  const viewport = { width: 400, height: 1550 };
  await page.setViewportSize(viewport);
  await page.goto("/index.html");
  await page.getByRole("button", { name: "Open navigation" }).click();

  const panel = page.locator(".peas-public-mobile-panel");
  await expect(panel).toHaveRole("dialog");
  await expect(panel.getByRole("link")).toHaveText(["Home", "News", "FAQ", "Contact", "Browse Repository"]);
  const metrics = await panel.evaluate((element) => {
    const panelBox = element.getBoundingClientRect();
    const links = [...element.querySelectorAll(":scope > a")].map((link) => {
      const box = link.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, height: box.height };
    });
    return {
      panel: { left: panelBox.left, right: panelBox.right, top: panelBox.top, bottom: panelBox.bottom },
      links,
      display: getComputedStyle(element).display,
    };
  });

  expect(metrics.display).toBe("flex");
  expect(metrics.panel.left).toBeGreaterThanOrEqual(0);
  expect(metrics.panel.right).toBeLessThanOrEqual(viewport.width);
  expect(metrics.panel.top).toBeGreaterThanOrEqual(0);
  expect(metrics.panel.bottom).toBeLessThanOrEqual(viewport.height);
  expect(metrics.links.every((link) => link.height <= 56)).toBe(true);
  expect(metrics.links[2].top - metrics.links[0].top).toBeLessThan(180);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

  await panel.getByRole("button", { name: "Close navigation" }).click();
  await page.setViewportSize({ ...viewport, width: 1281 });
  const header = page.locator(".peas-public-navbar");
  await expect(header.getByRole("link", { name: "FAQ", exact: true })).toBeVisible();
  await expect(header.getByRole("link", { name: "Browse Repository", exact: true })).toBeVisible();
  await expect(header.getByRole("button", { name: "Open navigation" })).toBeHidden();
});

test("news cards use the branded editorial preview layout", async ({ page }) => {
  const posts = [
    {
      id: 1,
      title: "Research collaboration strengthens community partnerships",
      slug: "research-collaboration",
      excerpt: "Faculty and student researchers gathered to share new approaches to community-based inquiry.",
      body: "Article body",
      coverImageUrl: "/Components/images/peas-news-1-p-500.png",
      authorName: "Office of Research & Publications",
      status: "published",
      publishedAt: "2026-07-30T08:00:00.000Z",
      createdAt: "2026-07-30T08:00:00.000Z",
      updatedAt: "2026-07-30T08:00:00.000Z",
    },
    {
      id: 2,
      title: "New research leadership forum announced",
      slug: "research-leadership-forum",
      excerpt: "The university invites Paulinian researchers to its upcoming leadership forum.",
      body: "Article body",
      coverImageUrl: "/Components/images/peas-news-2-p-800.png",
      authorName: "Office of Research & Publications",
      status: "published",
      publishedAt: "2026-07-28T08:00:00.000Z",
      createdAt: "2026-07-28T08:00:00.000Z",
      updatedAt: "2026-07-28T08:00:00.000Z",
    },
    {
      id: 3,
      title: "Publication milestones from across the university",
      slug: "publication-milestones",
      excerpt: "Recent faculty and student publication achievements are now available to explore.",
      body: "Article body",
      coverImageUrl: "/Components/images/PeAS-news-3.png",
      authorName: "Office of Research & Publications",
      status: "published",
      publishedAt: "2026-07-25T08:00:00.000Z",
      createdAt: "2026-07-25T08:00:00.000Z",
      updatedAt: "2026-07-25T08:00:00.000Z",
    },
  ];

  await page.route("**/api/news?*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ posts, totalCount: posts.length, totalPages: 1, currentPage: 1 }),
  }));

  await page.goto("/news.html");

  const cards = page.locator(".peas-news-card");
  await expect(cards).toHaveCount(3);
  await expect(page.getByRole("link", { name: posts[0].title })).toHaveAttribute("href", "/news/research-collaboration.html");
  await expect(cards.first().locator(".peas-news-card__logos img")).toHaveCount(2);
  await expect(cards.first().locator(".peas-news-card__image > img")).toHaveAttribute("src", posts[0].coverImageUrl);

  const layout = await cards.first().evaluate((card) => {
    const body = card.querySelector(".peas-news-card__body")?.getBoundingClientRect();
    const image = card.querySelector(".peas-news-card__image")?.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    return {
      bodyBeforeImage: Boolean(body && image && body.bottom <= image.top + 1),
      height: bounds.height,
      width: bounds.width,
    };
  });

  expect(layout.bodyBeforeImage).toBe(true);
  expect(layout.height).toBeGreaterThan(layout.width * 1.2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

  await page.goto("/index.html");
  const homeNews = page.locator(".peas-public-news-preview");
  await expect(homeNews.getByRole("heading", { name: "Latest news" })).toBeVisible();
  await expect(homeNews.locator(".peas-news-card")).toHaveCount(3);
  await expect(homeNews.locator(".peas-news-card--compact")).toHaveCount(3);
  const compactLayout = await homeNews.locator(".peas-news-card").first().evaluate((card) => ({
    height: card.getBoundingClientRect().height,
    width: card.getBoundingClientRect().width,
  }));
  expect(compactLayout.height).toBeLessThan(layout.height);
  expect(compactLayout.height).toBeGreaterThan(compactLayout.width * 0.9);
  await expect(homeNews.getByRole("link", { name: "View all news" })).toHaveAttribute("href", "/news.html");

  await page.route("**/api/news/research-collaboration", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ post: posts[0] }),
  }));
  const transitionStarted = page.waitForFunction(() => document.documentElement.classList.contains("peas-news-route-leaving"));
  const articleLoaded = page.waitForURL("**/news/research-collaboration.html");
  await homeNews.getByRole("link", { name: posts[0].title }).click();
  await transitionStarted;
  await articleLoaded;
  await expect(page.locator(".peas-news-article").getByRole("heading", { name: posts[0].title })).toBeVisible();
  await expect(page.getByRole("navigation")).toBeVisible();
  await expect(page.getByRole("link", { name: "All news", exact: true })).toHaveAttribute("href", "/news.html");
  await page.getByRole("link", { name: "All news", exact: true }).click();
  await page.getByRole("link", { name: posts[0].title }).click();
  await expect(page).toHaveURL(/\/news\/research-collaboration\.html$/);
  await expect(page.getByRole("navigation")).toBeVisible();
});

test("formatted news articles render semantic, safe public content", async ({ page, baseURL }) => {
  await page.route("**/api/news/formatted-story", (route) => route.fulfill({ json: { post: {
    id: 8,
    title: "Research milestone",
    slug: "formatted-story",
    excerpt: "A formatted story from the research office.",
    body: `## What changed\n\n@[Dr. Elena Santos](author:d3f1b8a6-2e6f-4eb4-9b98-8d1d1382ee41) led the team that **completed** the study with [public resources](https://example.com). See [What changed](#what-changed), [the PeAS homepage](/index.html), and [more news](${new URL("/news.html", baseURL).href}).\n\n- Shared findings\n- New partnerships\n\n> Research should serve the community.\n\n[unsafe](javascript:alert(1))`,
    bodyFormat: "markdown",
    coverImageUrl: "/Components/images/peas-news-1-p-500.png",
    coverImageAlt: "Researchers presenting their findings to community partners",
    authorName: "Office of Research & Publications",
    status: "published",
    publishedAt: "2026-08-01T00:00:00.000Z",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    taggedAuthors: [{
      id: "d3f1b8a6-2e6f-4eb4-9b98-8d1d1382ee41",
      fullName: "Dr. Elena Santos",
      affiliation: "St. Paul University Dumaguete",
      department: "College of Arts and Sciences",
      biography: "A community health and participatory research specialist.",
      profilePicture: null,
      worksCount: 7,
    }],
    taggedWorks: [{
      id: 314,
      recordType: "document",
      title: "Community Health Research Handbook",
      category: "Book",
      description: "A practical guide for community research teams.",
      publicationDate: "2025-01-01T00:00:00.000Z",
      childCount: 0,
    }],
  } } }));

  await page.goto("/news/formatted-story.html");
  const article = page.locator(".peas-news-article");
  await expect(article.getByRole("heading", { name: "What changed" })).toBeVisible();
  await expect(article.locator("strong", { hasText: "completed" })).toBeVisible();
  await expect(article.locator("li", { hasText: "Shared findings" })).toBeVisible();
  await expect(article.getByRole("link", { name: "public resources" })).toHaveAttribute("href", "https://example.com");
  await expect(article.locator("blockquote")).toContainText("Research should serve the community.");
  await expect(article.locator("img.peas-news-article__cover")).toHaveAttribute("alt", "Researchers presenting their findings to community partners");
  await expect(article.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(article.getByRole("link", { name: "What changed" })).toHaveAttribute("href", "#what-changed");
  await expect(article.getByRole("heading", { name: "What changed" })).toHaveAttribute("id", "what-changed");
  await expect(article.getByText("the PeAS homepage", { exact: false })).toBeVisible();
  await expect(article.getByText("more news", { exact: false })).toBeVisible();
  await expect(article.locator(".peas-news-tagged-authors")).toContainText("Dr. Elena Santos");
  await expect(article.locator(".peas-news-author-reference.is-inline")).toContainText("@Dr. Elena Santos");
  await expect(article.getByRole("heading", { name: "Community Health Research Handbook" })).toBeVisible();
  await expect(article.getByRole("link")).toHaveCount(2);

  await page.goto("/news.html");
  await page.goto("/news/formatted-story.html");
  await expect(article.getByRole("link", { name: "the PeAS homepage" })).toHaveAttribute("href", "/index.html");
  await expect(article.getByRole("link", { name: "Dr. Elena Santos", exact: true })).toHaveAttribute("href", "/pages/authorprofile.html?id=d3f1b8a6-2e6f-4eb4-9b98-8d1d1382ee41");
  await expect(article.getByRole("link", { name: /Community Health Research Handbook/ })).toHaveAttribute("href", "/pages/guest-single.html?id=314");
});

test("the public browsing flag controls navigation on the same news URL", async ({ page, browser }) => {
  const articlePath = "/news/shared-story.html";
  const sharedPath = `${articlePath}?shared=1`;
  const post = {
    id: 19,
    title: "Shared research story",
    slug: "shared-story",
    excerpt: "An update from the research office.",
    body: "Article body",
    bodyFormat: "plain",
    authorName: "Office of Research & Publications",
    status: "published",
    publishedAt: "2026-08-01T00:00:00.000Z",
    taggedAuthors: [],
    taggedWorks: [],
  };
  await page.context().route("**/api/news/shared-story", (route) => route.fulfill({ json: { post } }));
  await page.context().route("**/api/auth/get-session", (route) => route.fulfill({
    json: null,
  }));
  const sessionRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/auth/get-session")) sessionRequests.push(request.url());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value: string) => sessionStorage.setItem("copied-article", value) },
    });
  });

  await page.goto(articlePath);
  await expect(page.getByRole("heading", { name: post.title })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("contentinfo")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "All news" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  expect(sessionRequests).toEqual([]);
  const shareButton = page.getByRole("button", { name: "Share", exact: true });
  await shareButton.click();
  const options = page.getByRole("group", { name: "Share options" });
  for (const name of ["Facebook", "LinkedIn", "X (Twitter)", "WhatsApp"]) {
    await expect(options.getByRole("button", { name, exact: true })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await options.getByRole("button", { name: "Copy link" }).click();
  const sharedUrl = new URL(sharedPath, page.url()).href;
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("copied-article"))).toBe(sharedUrl);
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(shareButton).toBeFocused();

  await page.goto("/news.html");
  await page.goto(articlePath);
  await expect(page.getByRole("heading", { name: post.title })).toBeVisible();
  await expect(page.getByRole("navigation")).toBeVisible();
  const copiedBrowsingAddress = page.url();
  await page.evaluate(() => sessionStorage.removeItem("copied-article"));
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("copied-article"))).toBe(sharedUrl);

  const secondTab = await page.context().newPage();
  await secondTab.goto(copiedBrowsingAddress);
  await expect(secondTab.getByRole("navigation")).toBeVisible();
  await secondTab.goto(sharedUrl);
  await expect(secondTab.getByRole("heading", { name: post.title })).toBeVisible();
  await expect(secondTab.getByRole("navigation")).toHaveCount(0);
  await secondTab.close();

  const freshContext = await browser.newContext();
  try {
    const recipient = await freshContext.newPage();
    await recipient.route("**/api/news/shared-story", (route) => route.fulfill({ json: { post } }));
    await recipient.goto(sharedUrl);
    await expect(recipient.getByRole("heading", { name: post.title })).toBeVisible();
    await expect(recipient.getByRole("navigation")).toHaveCount(0);
    await expect(recipient.getByRole("contentinfo")).toHaveCount(0);
    await expect(recipient.getByRole("link")).toHaveCount(1);
    await recipient.goto(copiedBrowsingAddress);
    await expect(recipient).toHaveURL(copiedBrowsingAddress);
    await expect(recipient.getByRole("heading", { name: post.title })).toBeVisible();
    await expect(recipient.getByRole("navigation")).toHaveCount(0);
    await recipient.goto(new URL("/news/out/shared-story.html?browse=1", sharedUrl).href);
    await expect(recipient.getByRole("heading", { name: post.title })).toBeVisible();
    await expect(recipient.getByRole("navigation")).toHaveCount(0);
    await recipient.goto(new URL("/index.html", sharedUrl).href);
    await expect(recipient.getByRole("navigation").getByRole("link", { name: "News", exact: true })).toBeVisible();
  } finally {
    await freshContext.close();
  }
});

test("missing and empty article links stay in the standalone view", async ({ page }) => {
  await page.route("**/api/news/unavailable-story", (route) => route.fulfill({ status: 404, json: { error: "News post not found" } }));
  for (const path of ["/news/unavailable-story.html", "/news.html?slug=unavailable-story", "/news.html?slug="]) {
    await page.goto(path);
    await expect(page.getByText("Article unavailable", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "All news" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  }
});

test("contact formats the message count with thousands separators", async ({ page }) => {
  await page.goto("/contact.html");
  const message = page.locator("#contact-message");
  const counter = page.locator("#contact-message-hint");

  await expect(counter).toHaveText("0/5,000 characters");
  await message.fill("a".repeat(999));
  await expect(counter).toHaveText("999/5,000 characters");
  await message.press("a");
  await expect(counter).toHaveText("1,000/5,000 characters");
  await message.fill("a".repeat(5000));
  await expect(counter).toHaveText("5,000/5,000 characters");
  await message.clear();
  await expect(counter).toHaveText("0/5,000 characters");
});

test("contact validates fields and preserves values after a failed submission", async ({ page }) => {
  await page.route("/api/contact-inquiries", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Temporarily unavailable" }) }));
  await page.goto("/contact.html");
  await page.locator("#contact-first-name").fill("Jane"); await page.locator("#contact-last-name").fill("Doe");
  await page.locator("#contact-email").fill("jane@example.com"); await page.locator("#contact-subject").fill("Repository access");
  await page.locator("#contact-message").fill("Please help me access the repository record.");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.locator(".peas-contact-error")).toBeVisible();
  await expect(page.locator("#contact-message")).toHaveValue("Please help me access the repository record.");
});

test("contact shows the reference code in a copyable confirmation dialog", async ({ page, context }) => {
  await page.route("**/api/contact-inquiries", (route) => route.fulfill({
    status: 201,
    contentType: "application/json",
    body: JSON.stringify({ referenceCode: "PEAS-20260803-ABC12345" }),
  }));
  await page.goto("/contact.html");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin }).catch(() => undefined);
  await page.locator("#contact-first-name").fill("Jane");
  await page.locator("#contact-last-name").fill("Doe");
  await page.locator("#contact-email").fill("jane@example.com");
  await page.locator("#contact-subject").fill("Repository access");
  await page.locator("#contact-message").fill("Please help me access the repository record.");
  await page.getByRole("button", { name: "Send inquiry" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("PEAS-20260803-ABC12345", { exact: true })).toBeVisible();
  const copyButton = dialog.getByRole("button", { name: "Copy code" });
  await copyButton.click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
});

test("home has no critical Axe violations and mobile navigation opens", async ({ page }, testInfo) => {
  await page.goto("/index.html");
  if (testInfo.project.name === "pixel-7") {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.locator(".peas-public-mobile-panel")).toBeVisible();
  }
  await page.addScriptTag({ content: axeSource });
  const critical = await page.evaluate(async () => (await (window as any).axe.run(document)).violations.filter((item: any) => item.impact === "critical"));
  expect(critical).toEqual([]);
});

test("home mission preserves published paragraph breaks and lists its values", async ({ page }) => {
  const title = "Advancing knowledge in service of the community";
  const paragraphs = [
    "The office supports research by faculty and students.",
    "Their research serves the university and its communities.",
    "The research agenda supports national sustainability goals.",
  ];
  await page.route("**/api/experience/public", (route) => route.fulfill({ json: {
    config: {
      schemaVersion: 6,
      pages: {
        landing: { data: { content: [{ type: "RichTextBlock", props: { title, body: paragraphs.join("\r\n\r\n") } }] } },
        login: { data: { content: [] } },
      },
    },
  } }));

  await page.goto("/index.html#mission");
  const mission = page.getByRole("region", { name: title });
  await expect(mission.getByRole("paragraph")).toHaveText(paragraphs);
  await expect(mission.getByRole("list", { name: "Mission values" }).getByRole("listitem")).toHaveText([
    "Paulinian formation", "Innovation and discovery", "Community partnership",
  ]);
});

test("home presents recent research as scannable repository cards", async ({ page }, testInfo) => {
  const documents = [
    {
      id: 133,
      title: "Community resilience and sustainable campus planning",
      document_type: "DISSERTATION",
      publication_date: "2026-07-30T08:00:00.000Z",
      authors: [{ full_name: "Juan Dela Cruz" }],
      description: "A study of community-led resilience practices in university planning.",
    },
    {
      id: 134,
      title: "Digital learning practices among Paulinian students",
      document_type: "THESIS",
      publication_date: "2026-07-28T08:00:00.000Z",
      authors: [{ full_name: "Maria Santos" }],
    },
    {
      id: 133,
      title: "SYNERGY Vol. 7 (2022-2023)",
      document_type: "SYNERGY",
      publication_date: null,
      authors: [{ full_name: "Juan Dela Cruz" }],
      is_compiled: true,
      child_count: 5,
      start_year: 2022,
      end_year: 2023,
      issue_author_names: [
        "Abegail Kyle C. Catacutan",
        "Elmie Q. Rosario",
        "John Kenneth Baldonado",
        "Lovella M. Janguin",
        "Renzil Jean A. Abrasado",
      ],
    },
  ];

  await page.route("**/api/documents?*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ documents, totalCount: documents.length, totalPages: 1, currentPage: 1 }),
  }));
  await page.route("**/api/experience/public", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      config: {
        schemaVersion: 2,
        pages: {
          landing: { data: { content: [] } },
          login: { data: { content: [] } },
        },
      },
    }),
  }));
  await page.route("**/api/news?*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ posts: [], totalCount: 0, totalPages: 0, currentPage: 1 }),
  }));

  const catalogRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/documents");
  await page.goto("/index.html");
  expect(new URL((await catalogRequest).url()).searchParams.has("include_review")).toBe(false);

  const overview = page.locator(".peas-overview");
  await expect(overview.getByRole("heading", { name: "A digital home for Paulinian research" })).toBeVisible();
  await expect(overview.getByRole("link", { name: "Explore the repository" })).toHaveAttribute("href", "/pages/searchResultsPage.html");
  const overviewTabs = overview.getByRole("tab");
  await expect(overviewTabs).toHaveCount(3);
  const preserve = overview.getByRole("tab", { name: "Preserve" });
  const discover = overview.getByRole("tab", { name: "Discover" });
  const access = overview.getByRole("tab", { name: "Access" });
  const activePanel = overview.getByRole("tabpanel");
  await expect(preserve).toHaveAttribute("aria-selected", "true");
  await expect(activePanel).toContainText("organized into four collections");
  await expect(activePanel.getByRole("list", { name: "Research collections" }).getByRole("link")).toHaveCount(4);
  await expect(activePanel.getByRole("link", { name: "Confluence" })).toHaveAttribute("href", /category=CONFLUENCE$/);
  if (testInfo.project.name === "pixel-7") {
    await discover.tap();
  } else {
    await discover.hover();
    await expect(preserve).toHaveAttribute("aria-selected", "true");
    await discover.click();
  }
  await expect(activePanel).toHaveAccessibleName("Discover");
  await expect(activePanel).toContainText("Search by title, author, topic, or keyword.");
  await expect(activePanel.getByRole("link", { name: "Browse research agendas" })).toHaveAttribute("href", "#research-agenda");
  await discover.press("ArrowRight");
  await expect(access).toBeFocused();
  await expect(activePanel).toHaveAccessibleName("Access");
  await expect(activePanel).toContainText("available PDFs");
  await expect(activePanel.getByRole("link", { name: "Download help" })).toHaveAttribute("href", "/faq.html#faq-category-accounts-and-access");
  await access.press("Home");
  await expect(preserve).toBeFocused();
  await expect(activePanel).toHaveAccessibleName("Preserve");
  await preserve.press("End");
  await expect(access).toBeFocused();
  await expect(activePanel).toHaveAccessibleName("Access");
  await access.press("Tab");
  await expect(activePanel).toBeFocused();

  const collectionSection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Browse by collection" }) });
  const collectionCards = collectionSection.locator(".peas-public-category-card");
  await expect(collectionCards).toHaveCount(4);
  const firstCollectionHref = await collectionCards.first().getAttribute("href");
  expect(new URL(firstCollectionHref ?? "", page.url()).pathname).toBe("/pages/searchResultsPage.html");
  expect(new URL(firstCollectionHref ?? "", page.url()).searchParams.get("category")).toBe("CONFLUENCE");
  await expect(collectionCards.first()).toHaveAccessibleName(/Explore Confluence collection/);
  await expect(collectionCards.first().getByText("Faculty Research Journal")).toBeVisible();
  await expect(collectionCards.locator("svg")).toHaveCount(0);

  const section = page.locator(".peas-public-latest");
  await expect(section.getByRole("heading", { name: "Recently added research" })).toBeVisible();
  await expect(section.getByRole("link", { name: "Browse all research" })).toHaveAttribute("href", "/pages/searchResultsPage.html");
  await expect(section.locator(".peas-public-recent-card")).toHaveCount(3);
  await expect(section.getByText("Newest", { exact: true })).toHaveCount(1);
  await expect(section.getByText("5 works", { exact: true })).toBeVisible();
  await expect(section.getByRole("link", { name: `View document: ${documents[0].title}` })).toHaveAttribute("href", "/pages/guest-single.html?id=133");
  const paperLink = page.getByRole("link", { name: `View document: ${documents[0].title}` });
  await expect(section.getByRole("article").filter({ has: paperLink })).toContainText("Juan Dela Cruz");
  const issueLink = page.getByRole("link", { name: `Browse issue: ${documents[2].title}` });
  await expect(issueLink).toHaveAttribute("href", "/pages/guest-compiled.html?id=133");
  const issueCard = section.getByRole("article").filter({ has: issueLink });
  await expect(issueCard).not.toContainText(/Juan Dela Cruz|Unknown author|Publication date not specified/);
  await expect(issueCard.getByText("SY 2022–2023", { exact: true })).toBeVisible();
  const count = issueCard.getByRole("button", { name: "5 authors" });
  const preview = page.getByRole("dialog", { name: "Issue authors" });
  await count.scrollIntoViewIfNeeded();
  if (testInfo.project.name === "pixel-7") {
    await count.tap();
  } else {
    await count.hover();
  }
  await expect(preview.getByRole("listitem")).toHaveText(documents[2].issue_author_names!);
  await page.screenshot({ path: testInfo.outputPath("issue-author-preview.png"), animations: "disabled" });
  if (testInfo.project.name === "desktop") {
    await preview.hover();
    await expect(preview).toBeVisible();
    await issueLink.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(count).toBeFocused();
    await expect(preview).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
  }

  const viewportWidth = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewportWidth);

  const cards = await section.locator(".peas-public-recent-card").evaluateAll((items) => items.map((item) => {
    const box = item.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width };
  }));

  if (testInfo.project.name !== "pixel-7") {
    expect(cards[1].x).toBeGreaterThan(cards[0].x);
    expect(cards[2].x).toBeGreaterThan(cards[1].x);
  } else {
    expect(cards[1].y).toBeGreaterThan(cards[0].y);
    expect(cards[2].y).toBeGreaterThan(cards[1].y);
  }

  await page.addScriptTag({ content: axeSource });
  const critical = await section.evaluate(async (element) => (
    await (window as any).axe.run(element)
  ).violations.filter((item: any) => item.impact === "critical"));
  expect(critical).toEqual([]);
});

test("PeAS overview changes tabs without animation for reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/experience/public", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      config: {
        schemaVersion: 2,
        pages: {
          landing: { data: { content: [] } },
          login: { data: { content: [] } },
        },
      },
    }),
  }));

  await page.goto("/index.html");
  const overview = page.locator(".peas-overview");
  const discover = overview.getByRole("tab", { name: "Discover" });
  await discover.click();
  const panel = overview.getByRole("tabpanel", { name: "Discover" });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("animation-name", "none");
  await expect(discover).toHaveCSS("transition-duration", "0s");
});

test("repository search presents focused filters and scannable results", async ({ page }, testInfo) => {
  const documents = [
    {
      id: 201,
      title: "Community health initiatives in coastal communities",
      document_type: "THESIS",
      publication_date: "2026-06-12T08:00:00.000Z",
      authors: [{ full_name: "Ana Reyes" }],
      description: "An evaluation of participatory health programs led by coastal communities.",
    },
    {
      id: 202,
      title: "CONFLUENCE Vol. 5 (2025-2026)",
      document_type: "CONFLUENCE",
      publication_date: "2026-05-08T08:00:00.000Z",
      authors: [],
      is_compiled: true,
      child_count: 6,
    },
  ];

  await page.route("**/api/categories*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([
      { name: "THESIS", count: 1 },
      { name: "DISSERTATION", count: 0 },
      { name: "CONFLUENCE", count: 1 },
      { name: "SYNERGY", count: 0 },
    ]),
  }));
  await page.route("**/api/documents?*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ documents, totalCount: documents.length, totalPages: 1, currentPage: 1 }),
  }));

  await page.goto("/pages/searchResultsPage.html");

  await expect(page.getByRole("heading", { name: "Search the research archive" })).toBeVisible();
  const searchPanel = page.getByRole("region", { name: "Search filters" });
  const searchInput = searchPanel.getByRole("searchbox", { name: "Search by title, author, keyword, or topic" });
  await expect(searchInput).toBeVisible();
  await expect(searchPanel.getByRole("group", { name: "Browse by collection" }).getByRole("button")).toHaveCount(5);
  await expect(searchPanel.getByRole("group", { name: "Browse by collection" }).locator("svg")).toHaveCount(0);
  const resultBadges = page.locator(".peas-public-search-result-card__labels");
  await expect(page.locator(".peas-public-search-result-card")).toHaveCount(2);
  await expect(resultBadges).toHaveText(["Thesis · Paper", "Confluence · Issue"]);
  await expect(page.getByRole("link", { name: `View document: ${documents[0].title}` })).toHaveAttribute("href", "/pages/guest-single.html?id=201");
  await expect(page.getByText("6 papers", { exact: true })).toBeVisible();

  const thesisRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === "/api/documents" && url.searchParams.get("category") === "THESIS";
  });
  const thesisFilter = searchPanel.getByRole("button", { name: "Filter by Thesis, 1 record in the full archive" });
  await thesisFilter.click();
  await thesisRequest;
  await expect(thesisFilter).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".peas-public-search-result-card")).toHaveCount(2);
  await expect(resultBadges).toHaveCount(0);

  await searchInput.fill("community health");
  const queryRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === "/api/documents" && url.searchParams.get("search") === "community health";
  });
  await searchPanel.getByRole("button", { name: "Search", exact: true }).click();
  await queryRequest;
  await expect(page.getByRole("heading", { name: "Results for “community health”" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("q")).toBe("community health");

  const sortResults = page.getByRole("combobox", { name: "Sort search results" });
  await expect(searchPanel.getByRole("combobox", { name: "Sort search results" })).toHaveCount(0);
  await sortResults.selectOption("earliest");
  await expect(sortResults).toHaveValue("earliest");
  const clearFilters = page.getByRole("button", { name: "Clear filters" });
  await expect(clearFilters).toBeVisible();
  const actionOrder = await page.locator(".peas-public-results-actions").evaluate((actions) => Array.from(actions.children).map((child) => child.className));
  expect(actionOrder[0]).toContain("peas-public-results-clear");
  expect(actionOrder[1]).toContain("peas-public-results-sort");
  await clearFilters.click();
  await expect(sortResults).toHaveValue("latest");
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
  await expect(resultBadges).toHaveCount(2);

  const viewportWidth = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewportWidth);
  const cardLayout = await page.locator(".peas-public-search-result-card").first().evaluate((card) => {
    const content = card.querySelector(".peas-public-search-result-card__content")?.getBoundingClientRect();
    const action = card.querySelector(".peas-public-search-result-card__action")?.getBoundingClientRect();
    return { contentX: content?.x ?? 0, contentY: content?.y ?? 0, actionX: action?.x ?? 0, actionY: action?.y ?? 0 };
  });
  if (testInfo.project.name !== "pixel-7") {
    expect(cardLayout.actionX).toBeGreaterThan(cardLayout.contentX);
  } else {
    expect(cardLayout.actionY).toBeGreaterThan(cardLayout.contentY);
  }

  await page.addScriptTag({ content: axeSource });
  const critical = await page.evaluate(async () => (
    await (window as any).axe.run(document.querySelector(".peas-public-search-shell"))
  ).violations.filter((item: any) => item.impact === "critical"));
  expect(critical).toEqual([]);
});

test("repository search highlights literal matches across result fields", async ({ page }) => {
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: {
    documents: [{
      id: 201,
      title: "C++ compared with C",
      document_type: "CONFLUENCE",
      parent_issue: { id: "202", label: "C++ research issue" },
      description: "Using C++ and c++ in classroom research.",
      authors: [{ full_name: "C++ Research Group" }],
    }],
    totalCount: 1,
    totalPages: 1,
    currentPage: 1,
  } }));

  await page.goto("/pages/searchResultsPage.html?q=c%2B%2B");
  const card = page.getByRole("article").filter({ has: page.getByRole("link", { name: "View paper: C++ compared with C" }) });
  await expect(card.locator("mark")).toHaveText(["C++", "C++", "C++", "c++", "C++"]);
  await expect(card.getByRole("heading")).toHaveText("C++ compared with C");

  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(card).toBeVisible();
  await expect(card.locator("mark")).toHaveCount(0);
  await expect(card.locator(".peas-public-search-result-card__labels")).toHaveCount(0);
});

test("repository search reports represented public authors", async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "null",
  }));
  await page.route("**/api/categories*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([
      { name: "THESIS", count: 1 },
      { name: "DISSERTATION", count: 0 },
      { name: "CONFLUENCE", count: 0 },
      { name: "SYNERGY", count: 0 },
    ]),
  }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents/years", (route) => route.fulfill({ json: { years: [] } }));
  await page.route("**/api/page-visits/home-stats", (route) => route.fulfill({ json: { totalAuthors: 3 } }));
  await page.route("**/api/documents?*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ documents: [], totalCount: 1, totalPages: 1, currentPage: 1 }),
  }));

  await page.goto("/pages/searchResultsPage.html");

  const representedAuthors = page.locator(".peas-public-search-hero__summary > div").filter({ hasText: "authors represented" });
  await expect(representedAuthors.locator("strong")).toHaveText("3");
  await expect(representedAuthors.locator("small")).toHaveText("authors represented");
});

test("repository search refreshes catalog data when the visitor returns to the page", async ({ page }) => {
  let requestCount = 0;
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [
    { name: "THESIS", count: requestCount > 1 ? 1 : 0 },
    { name: "DISSERTATION", count: 0 },
    { name: "CONFLUENCE", count: requestCount > 1 ? 0 : 1 },
    { name: "SYNERGY", count: 0 },
  ] }));
  await page.route("**/api/documents?*", (route) => {
    requestCount += 1;
    const documents = requestCount > 1
      ? [{ id: 302, title: "Current approved thesis", document_type: "THESIS", publication_date: "2026-08-01", authors: [] }]
      : [{ id: 301, title: "Collection pending removal", document_type: "CONFLUENCE", is_compiled: true, child_count: 3, authors: [] }];
    return route.fulfill({ json: { documents, totalCount: 1, totalPages: 1, currentPage: 1 } });
  });

  await page.goto("/pages/searchResultsPage.html");
  await expect(page.getByText("Collection pending removal", { exact: true })).toBeVisible();

  const refreshed = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/documents");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refreshed;

  await expect(page.getByText("Current approved thesis", { exact: true })).toBeVisible();
  await expect(page.getByText("Collection pending removal", { exact: true })).toHaveCount(0);
});

test("home hero shuffles published photos and changes the opener on refresh", async ({ page }) => {
  const publishedImages = [2, 3, 4].map((number) => ({
    url: `/Components/images/${number}.jpg`,
    alt: `Research initiative ${number}`,
  }));
  const { promise: settingsReady, resolve: releaseSettings } = Promise.withResolvers<void>();
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/experience/public", async (route) => {
    await settingsReady;
    await route.fulfill({ json: { config: {
      schemaVersion: 6,
      pages: {
        landing: { data: { content: [{ type: "HeroBlock", props: { images: publishedImages } }] } },
        login: { data: { content: [] } },
        faq: { data: { content: [] } },
      },
    } } });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Repeat the same shuffle on each load to exercise the opening-photo check.
  await page.addInitScript(() => { Math.random = () => 0; });

  await page.goto("/index.html");
  const hero = page.locator(".peas-public-hero");
  const images = hero.locator(".peas-public-hero__image");
  const activeImage = hero.locator(".peas-public-hero__image.is-active");
  try {
    await expect(hero).toBeVisible();
    await expect(images).toHaveCount(0);
  } finally {
    releaseSettings();
  }

  await expect(images).toHaveCount(publishedImages.length);
  const displayedOrder = await images.evaluateAll((items) => items.map((image) => image.getAttribute("src")));
  const publishedOrder = publishedImages.map((image) => image.url);
  expect(displayedOrder).not.toEqual(publishedOrder);
  expect(displayedOrder.toSorted()).toEqual(publishedOrder.toSorted());

  for (let refresh = 0; refresh < 3; refresh += 1) {
    const previousOpening = await activeImage.getAttribute("src");
    await page.reload();
    await expect(images).toHaveCount(publishedImages.length);
    expect(await activeImage.getAttribute("src")).not.toBe(previousOpening);
  }
});

test("home hero covers the initial viewport without a trailing gap", async ({ page }, testInfo) => {
  const viewport = testInfo.project.name !== "pixel-7"
    ? { width: 1536, height: 900 }
    : { width: 342, height: 764 };
  await page.route("**/api/**", (route) => {
    if (new URL(route.request().url()).pathname !== "/api/experience/public") {
      return route.fulfill({ status: 503, json: {} });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        config: {
          schemaVersion: 2,
          pages: {
            landing: {
              data: {
                content: [{
                  type: "HeroBlock",
                  props: {
                    eyebrow: "St. Paul University Dumaguete",
                    title: "Welcome to the Office of Research & Publications",
                    body: "Sharing the institution's research activities, initiatives, and publications - innovations and scientific discoveries that expand human knowledge and serve the broader community.",
                    images: [1, 2, 3, 4].map((number) => ({
                      url: `/Components/images/${number}.jpg`,
                      alt: `Research initiative ${number}`,
                    })),
                  },
                }],
              },
            },
            login: { data: { content: [] } },
            faq: { data: { content: [] } },
          },
        },
      }),
    });
  });
  await page.setViewportSize(viewport);
  await page.goto("/index.html");

  const navbar = page.locator(".peas-public-navbar");
  const hero = page.locator(".peas-public-hero");
  const heroImages = hero.locator(".peas-public-hero__image");
  const slideshowControls = hero.locator(".peas-public-hero-slideshow-controls");
  const [navbarBox, heroBox, controlsBox, pageWidth] = await Promise.all([
    navbar.boundingBox(),
    hero.boundingBox(),
    slideshowControls.boundingBox(),
    page.evaluate(() => document.documentElement.scrollWidth),
  ]);

  expect(navbarBox).not.toBeNull();
  expect(heroBox).not.toBeNull();
  expect(controlsBox).not.toBeNull();
  expect(pageWidth).toBeLessThanOrEqual(viewport.width);
  expect(heroBox?.y ?? 0).toBeCloseTo(navbarBox?.height ?? 0, 0);
  expect((heroBox?.y ?? 0) + (heroBox?.height ?? 0)).toBeGreaterThanOrEqual(viewport.height - 1);
  expect((controlsBox?.x ?? 0) - (heroBox?.x ?? 0)).toBeGreaterThanOrEqual(20);
  expect((controlsBox?.x ?? 0) - (heroBox?.x ?? 0)).toBeLessThanOrEqual(90);
  expect(
    (heroBox?.y ?? 0) + (heroBox?.height ?? 0) - ((controlsBox?.y ?? 0) + (controlsBox?.height ?? 0)),
  ).toBeGreaterThanOrEqual(18);
  expect(
    (heroBox?.y ?? 0) + (heroBox?.height ?? 0) - ((controlsBox?.y ?? 0) + (controlsBox?.height ?? 0)),
  ).toBeLessThanOrEqual(36);

  if (testInfo.project.name === "pixel-7") {
    const [kickerBox, headingBox, bodyBox, searchBox, categoriesBox] = await Promise.all([
      hero.locator(".peas-public-hero-kicker").boundingBox(),
      hero.getByRole("heading", { name: "Welcome to the Office of Research & Publications" }).boundingBox(),
      hero.locator(".peas-public-hero__content > p").boundingBox(),
      hero.locator(".peas-public-hero-search").boundingBox(),
      hero.getByRole("navigation", { name: "Browse repository by category" }).boundingBox(),
    ]);
    for (const box of [kickerBox, headingBox, bodyBox, searchBox, categoriesBox]) {
      expect(box).not.toBeNull();
      expect(box?.y ?? 0).toBeGreaterThanOrEqual(heroBox?.y ?? 0);
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((heroBox?.y ?? 0) + (heroBox?.height ?? 0));
    }
    const placeholderFits = await hero.getByRole("searchbox", { name: "Search documents" }).evaluate((input) => {
      const searchInput = input as HTMLInputElement;
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) return false;
      context.font = getComputedStyle(searchInput).font;
      return context.measureText(searchInput.placeholder).width <= searchInput.clientWidth;
    });
    expect(placeholderFits).toBe(true);
    expect(controlsBox?.y ?? 0).toBeGreaterThanOrEqual((categoriesBox?.y ?? 0) + (categoriesBox?.height ?? 0) + 12);
  }

  const categoryShortcuts = hero.getByRole("navigation", { name: "Browse repository by category" });
  await expect(categoryShortcuts.getByRole("link")).toHaveCount(4);
  for (const [label, value] of [
    ["Confluence", "CONFLUENCE"],
    ["Synergy", "SYNERGY"],
    ["Dissertation", "DISSERTATION"],
    ["Thesis", "THESIS"],
  ]) {
    const href = await categoryShortcuts.getByRole("link", { name: label }).getAttribute("href");
    expect(new URL(href ?? "", page.url()).searchParams.get("category")).toBe(value);
  }

  if (testInfo.project.name !== "pixel-7") {
    await expect(heroImages).toHaveCount(4);
    const [galleryBox, imageBoxes] = await Promise.all([
      hero.locator(".peas-public-hero__images").boundingBox(),
      heroImages.evaluateAll((images) =>
        images.map((image) => {
          const box = image.getBoundingClientRect();
          return { height: box.height, width: box.width };
        })
      ),
    ]);
    expect(galleryBox).not.toBeNull();
    expect(galleryBox?.x ?? 0).toBeCloseTo(heroBox?.x ?? 0, 0);
    expect(galleryBox?.width ?? 0).toBeCloseTo(heroBox?.width ?? 0, 0);
    expect(galleryBox?.height ?? 0).toBeCloseTo(heroBox?.height ?? 0, 0);
    imageBoxes.forEach((box) => {
      expect(box.width).toBeGreaterThanOrEqual(heroBox?.width ?? 0);
      expect(box.height).toBeGreaterThanOrEqual(heroBox?.height ?? 0);
    });

    const secondSlideControl = hero.getByRole("button", { name: "Show background photo 2" });
    await expect(hero.getByRole("button", { name: "Show background photo 1" })).toHaveAttribute("aria-pressed", "true");
    await secondSlideControl.click();
    await expect(secondSlideControl).toHaveAttribute("aria-pressed", "true");
    await expect(heroImages.nth(1)).toHaveClass(/is-active/);

    const pauseControl = hero.getByRole("button", { name: "Pause background slideshow" });
    await pauseControl.click();
    await expect(hero.getByRole("button", { name: "Play background slideshow" })).toBeVisible();
  }
});

test("repository topic filters display the topic name instead of its ID", async ({ page }) => {
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/topics/2", (route) => route.fulfill({ json: { id: 2, name: "Sustainable construction" } }));
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));

  await page.goto("/pages/searchResultsPage.html?topic=2");

  await expect(page.getByRole("heading", { name: "Topic “Sustainable construction”" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Topic 2" })).toHaveCount(0);
});

test("legacy agenda query parameters are ignored by repository search", async ({ page }) => {
  let agendaForwarded = false;
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents?*", (route) => {
    agendaForwarded = new URL(route.request().url()).searchParams.has("agenda");
    return route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } });
  });

  await page.goto("/pages/searchResultsPage.html?agenda=4");

  await expect(page.getByRole("heading", { name: "All repository entries" })).toBeVisible();
  await expect(page.getByLabel("Filter by research agenda")).toHaveCount(0);
  await expect(page).not.toHaveURL(/agenda=/u);
  expect(agendaForwarded).toBe(false);
});

test("repository keyword filters display the keyword name", async ({ page }) => {
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));

  await page.goto("/pages/searchResultsPage.html?keyword=rice%20hull");

  await expect(page.getByRole("heading", { name: "Keyword “rice hull”" })).toBeVisible();
});

test("login uses paired branding and a centered university seal on the campus facade", async ({ page }, testInfo) => {
  await page.route("/api/experience/public", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      source: "published",
      config: {
        schemaVersion: 2,
        pages: {
          landing: { data: { content: [] } },
          login: {
            data: {
              content: [{
                type: "LoginShellBlock",
                props: {
                  title: "Welcome back",
                  subtitle: "Sign in to access PeAS.",
                  schoolIdLabel: "School ID",
                  passwordLabel: "Passcode",
                  passwordPlaceholder: "Use your legacy passcode",
                  backgroundImageUrl: "/Components/images/2.jpg",
                },
              }],
            },
          },
        },
      },
    }),
  }));

  await page.goto("/log-in.html");
  await expect(page.getByRole("heading", { name: "PeAS staff sign in" })).toBeVisible();
  await expect(page.locator(".peas-login-art__image")).toHaveAttribute("src", "/Components/images/spud_facade.jpg");
  const distortionCanvas = page.locator(".peas-login-art__canvas");
  await expect(distortionCanvas).toHaveCount(1);
  await expect(distortionCanvas).toHaveAttribute("aria-hidden", "true");
  await expect(distortionCanvas).toHaveAttribute("data-effect", "grid-distortion");
  if (await distortionCanvas.evaluate((canvas) => Boolean((canvas as HTMLCanvasElement).getContext("webgl2")))) {
    await expect(distortionCanvas).toHaveClass(/is-ready/);
    const canvasBounds = await distortionCanvas.boundingBox();
    const beforePointerMove = await distortionCanvas.screenshot();
    if (canvasBounds) {
      await page.mouse.move(canvasBounds.x + canvasBounds.width * 0.3, canvasBounds.y + canvasBounds.height * 0.45);
      await page.mouse.move(canvasBounds.x + canvasBounds.width * 0.58, canvasBounds.y + canvasBounds.height * 0.52, { steps: 6 });
      await page.waitForTimeout(100);
      const afterPointerMove = await distortionCanvas.screenshot();
      expect(afterPointerMove.equals(beforePointerMove)).toBe(false);
    }
  }
  await expect(page.locator(".peas-login-art")).toBeVisible();
  await expect(page.locator(".peas-login-brand__logos img")).toHaveCount(2);
  await expect(page.locator(".peas-login-brand__logos img").nth(1)).toHaveAttribute("src", "/Components/images/spud_logo_s.png");
  await expect(page.locator(".peas-login-art__caption img")).toHaveCount(0);

  const artSeal = page.locator(".peas-login-art__seal");
  await expect(artSeal).toHaveAttribute("src", "/Components/images/spud_logo_s.png");
  const sealLayout = await artSeal.evaluate((seal) => {
    const sealBox = seal.getBoundingClientRect();
    const artBox = seal.closest(".peas-login-art")?.getBoundingClientRect();
    return {
      centerOffsetX: artBox ? Math.abs(sealBox.left + sealBox.width / 2 - (artBox.left + artBox.width / 2)) : Infinity,
      centerOffsetY: artBox ? Math.abs(sealBox.top + sealBox.height / 2 - (artBox.top + artBox.height / 2)) : Infinity,
      width: sealBox.width,
    };
  });
  expect(sealLayout.centerOffsetX).toBeLessThanOrEqual(1);
  expect(sealLayout.centerOffsetY).toBeLessThanOrEqual(1);
  expect(sealLayout.width).toBeGreaterThanOrEqual(testInfo.project.name !== "pixel-7" ? 160 : 80);
  await expect(page.locator(".peas-auth-home")).toHaveCount(0);
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("placeholder", "Enter your password");
  await expect(page.getByLabel("Username", { exact: true })).toHaveAttribute("placeholder", "Enter your username");
  await expect(page.locator(".peas-login-form button[type='submit']")).toHaveCount(1);

  const viewportWidth = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewportWidth);

  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Forgot Password?" })).toBeVisible();
  await expect(page.getByLabel("Administrator email")).toBeVisible();
  await page.getByRole("button", { name: "Back to sign in" }).click();
  await expect(page.getByLabel("Username", { exact: true })).toBeVisible();

  await page.evaluate(axeSource);
  const critical = await page.evaluate(async () => (await (window as any).axe.run(document)).violations.filter((item: any) => item.impact === "critical"));
  expect(critical).toEqual([]);
});

test("login keeps the mobile composition compact on tall viewports", async ({ page }) => {
  const mobileViewport = { width: 400, height: 1550 };
  await page.setViewportSize(mobileViewport);
  await page.goto("/log-in.html");
  await page.locator(".peas-login-page").waitFor();

  const metrics = await page.evaluate(() => {
    const art = document.querySelector<HTMLElement>(".peas-login-art")!.getBoundingClientRect();
    const panel = document.querySelector<HTMLElement>(".peas-login-panel")!.getBoundingClientRect();
    const content = document.querySelector<HTMLElement>(".peas-login-panel__content")!.getBoundingClientRect();
    return {
      art: { bottom: art.bottom, height: art.height },
      panel: { top: panel.top, height: panel.height },
      content: { top: content.top },
      scrollWidth: document.documentElement.scrollWidth,
    };
  });

  expect(metrics.art.height).toBeLessThanOrEqual(200);
  expect(metrics.panel.top).toBeCloseTo(metrics.art.bottom, 0);
  expect(metrics.content.top - metrics.panel.top).toBeLessThanOrEqual(44);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(mobileViewport.width);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/log-in.html");
  await page.locator(".peas-login-page").waitFor();
  const desktopArt = await page.locator(".peas-login-art").boundingBox();
  expect(desktopArt?.x ?? 0).toBeGreaterThan(0);
  expect(desktopArt?.width ?? 0).toBeGreaterThan(0);
});

test("login keeps the static campus image when reduced motion is requested", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/log-in.html");

  await expect(page.locator(".peas-login-art__image")).toBeVisible();
  await expect(page.locator(".peas-login-art__canvas")).toHaveCSS("display", "none");
});

test("login error notice animates into view", async ({ page }) => {
  await page.route("/api/auth/sign-in/username", (route) => route.fulfill({
    status: 401,
    contentType: "application/json",
    body: JSON.stringify({ message: "Invalid username or password" }),
  }));

  await page.goto("/log-in.html");
  await page.getByLabel("Username", { exact: true }).fill("invalid-user");
  await page.locator("#password").fill("invalid-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  const errorNotice = page.getByRole("alert");
  await expect(errorNotice).toContainText("Invalid username or password");
  await expect(errorNotice).toHaveCSS("animation-name", "peas-login-error-enter");
});

test("home renders published organization-chart content", async ({ page }) => {
  await page.route("/api/experience/public", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      source: "published",
      config: {
        schemaVersion: 2,
        pages: {
          landing: {
            data: {
              content: [{
                type: "ImageFeatureBlock",
                props: {
                  id: "org-chart",
                  title: "Our research leadership",
                  body: "Meet the people supporting university research.",
                  roles: [{
                    id: "director-orp",
                    title: "Research Office Director",
                    label: "Director",
                    caption: "Research Leadership",
                    name: "Dr. Ada Paul",
                    summary: "Coordinates the university research program.",
                  }, {
                    id: "technical-board",
                    name: "",
                  }],
                },
              }],
            },
          },
          login: { data: { content: [] } },
        },
      },
    }),
  }));

  await page.goto("/index.html");
  await expect(page.getByRole("heading", { name: "Our research leadership" })).toBeVisible();
  const director = page.locator(".peas-org-node").filter({ hasText: "Dr. Ada Paul" });
  await expect(director).toBeVisible();
  await expect(director).toContainText("Research Office Director");
  await expect(director).toContainText("Research Leadership");
  const board = page.locator(".peas-org-node").filter({ hasText: "Technical Board" });
  await expect(board.locator("strong.peas-org-node__title")).toHaveText("Technical Board");
  await expect(page.locator(".peas-org-chart button")).toHaveCount(0);
  await expect(page.getByText("Coordinates the university research program.")).toHaveCount(0);
});

test("organization chart stays within the responsive layout", async ({ page }, testInfo) => {
  const desktop = testInfo.project.name === "desktop";
  const mobile = testInfo.project.name === "pixel-7";
  const viewport = mobile ? { width: 390, height: 844 } : { width: desktop ? 1440 : 820, height: 1180 };
  await page.setViewportSize(viewport);
  await page.route("**/api/experience/public", (route) => route.fulfill({ status: 404 }));
  await page.goto("/index.html#org-chart");

  if (!desktop) {
    const menu = page.getByRole("button", { name: "Open navigation" });
    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(viewport.width - (menuBox?.x ?? 0) - (menuBox?.width ?? 0)).toBeLessThanOrEqual(20);
  }

  const chart = page.locator(".peas-org-chart");
  await expect(chart.locator("strong.peas-org-node__name:first-child")).toHaveText([
    "Sr. Mila Grace A. Silab, SPC",
    "Dr. Maricar Flores",
    "Dr. Roel O. Jumawan",
    "Ms. Chesa R. Filosofo",
    "Ms. Dell Louise A. Cadalso",
    "Dr. Roel O. Jumawan",
    "Mr. Sami Gregg T. Managbanag",
    "Dr. Mary Francis V. Laquinon",
  ]);
  await expect(chart.locator(".peas-org-node__name + .peas-org-node__title")).toHaveText([
    "University President",
    "Vice President, Student Affairs",
    "Director, Office of Research and Publications",
    "Research Assistant",
    "Administrative Assistant",
    "Editor-in-Chief",
    "Technical Board",
    "Research Ethics Committee",
  ]);
  await expect(chart.locator(".peas-org-caption")).toHaveText([
    "Administration",
    "Office Support",
    "Office Support",
    "Publications",
    "Research Review",
    "Ethics Review",
  ]);
  const portraits = chart.getByRole("img");
  await expect(portraits).toHaveCount(3);
  for (const portrait of await portraits.all()) {
    await portrait.scrollIntoViewIfNeeded();
    await expect.poll(() => portrait.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  const figures = await chart.locator(".peas-org-node > .peas-org-figure:first-child").evaluateAll((elements) =>
    elements.map((element) => {
      const figure = element.getBoundingClientRect();
      const card = element.parentElement!.getBoundingClientRect();
      return {
        width: figure.width,
        centerOffset: Math.abs((figure.left + figure.width / 2) - (card.left + card.width / 2)),
      };
    })
  );
  expect(figures).toHaveLength(8);
  figures.forEach(({ width, centerOffset }) => {
    expect(width).toBeGreaterThanOrEqual(mobile ? 72 : 88);
    expect(centerOffset).toBeLessThan(1);
  });

  const tree = page.locator(".peas-org-tree");
  const units = page.locator(".peas-org-units");
  const unitNodes = units.locator(".peas-org-node");
  const [chartBox, treeBox, unitBoxes, connectorBoxes, pageWidth] = await Promise.all([
    chart.boundingBox(),
    tree.boundingBox(),
    unitNodes.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, right: box.right, width: box.width };
    })),
    unitNodes.evaluateAll((elements) => elements.map((element) => {
      const connector = getComputedStyle(element.closest(".peas-org-unit")!, "::before");
      return {
        width: Number.parseFloat(connector.width),
        height: Number.parseFloat(connector.height),
      };
    })),
    page.evaluate(() => document.documentElement.scrollWidth),
  ]);

  expect(pageWidth).toBeLessThanOrEqual(viewport.width);
  expect(chartBox).not.toBeNull();
  expect(treeBox).not.toBeNull();
  expect(unitBoxes).toHaveLength(5);
  const distinctX = new Set(unitBoxes.map((box) => Math.round(box.x))).size;
  expect(distinctX).toBe(mobile ? 1 : desktop ? 5 : 2);
  if (desktop) {
    expect(chartBox?.width ?? 0).toBeGreaterThan(1300);
    expect(Math.min(...unitBoxes.map((box) => box.width))).toBeGreaterThan(220);
  }
  unitBoxes.forEach((box) => {
    expect(box.x).toBeGreaterThanOrEqual((chartBox?.x ?? 0) - 1);
    expect(box.right).toBeLessThanOrEqual((chartBox?.x ?? 0) + (chartBox?.width ?? 0) + 1);
  });
  if (mobile) {
    connectorBoxes.forEach((connector) => {
      expect(connector.width).toBeLessThanOrEqual(20);
      expect(connector.height).toBeLessThanOrEqual(2);
    });
  }
});

test("protected account route redirects with a same-origin return path", async ({ page }) => {
  await page.goto("/pages/SavedDocument.html");
  await expect(page).toHaveURL(/\/log-in\.html\?redirect=/);
});
