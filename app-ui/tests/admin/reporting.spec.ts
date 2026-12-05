import { expect, test } from "@playwright/test";

const reportFixture = {
  meta: {
    dataVersion: 3,
    generatedAt: "2026-08-03T05:09:17.000Z",
    timezone: "Asia/Manila",
    range: { key: "30d", label: "Last 30 days", startInclusive: "2026-07-04T16:00:00.000Z", endExclusive: "2026-08-03T16:00:00.000Z", bucket: "day" },
    activityCoverageStartedAt: "2026-07-01T16:00:00.000Z",
    trafficV3StartedAt: "2026-08-01T16:00:00.000Z",
    coverage: { repository: { startedAt: "2026-07-01T16:00:00.000Z", hourlyStartedAt: "2026-08-01T16:00:00.000Z", precision: "mixed", isCompleteForSelectedRange: true, warning: null }, pageViews: { startedAt: "2026-07-01T16:00:00.000Z", hourlyStartedAt: "2026-08-01T16:00:00.000Z", precision: "mixed", isCompleteForSelectedRange: true, warning: null }, siteVisits: { startedAt: "2026-08-01T16:00:00.000Z", hourlyStartedAt: "2026-08-01T16:00:00.000Z", precision: "mixed", isCompleteForSelectedRange: true, warning: null }, home: { startedAt: null, hourlyStartedAt: null, precision: "daily", isCompleteForSelectedRange: true, warning: null }, authors: { startedAt: null, hourlyStartedAt: null, precision: "daily", isCompleteForSelectedRange: true, warning: null } },
  },
  inventory: { catalogEntries: 4, storedDocuments: 5, archivedCatalogEntries: 1, archivedDocuments: 2, authorRecords: 16, publishedAuthors: 4 },
  workflow: { pendingUploads: 1 },
  activity: { sitePageViews: { total: 20, guest: 9, registered: 11 }, siteVisits: { total: 12, guest: 4, registered: 8 }, homePageViews: { total: 12, guest: 4, registered: 8 }, uploadedEntries: 2, repositoryViews: 12, repositoryDownloads: 4, guestRepositoryViews: 5, registeredRepositoryViews: 7, authorProfileViews: 6, topicWorkViews: 10, guestViews: 5, registeredViews: 7, activeRegisteredUsers: 3, activeRegisteredReaders: 3, homeVisits: { total: 12, guest: 4, registered: 8 } },
  series: { uploads: [{ bucket: "2026-08-01T16:00:00.000Z", count: 2 }], repositoryActivity: [{ bucket: "2026-08-01T16:00:00.000Z", views: 12, downloads: 4 }], homeVisits: [{ bucket: "2026-08-01T16:00:00.000Z", guest: 4, registered: 8, total: 12 }], siteTraffic: [{ bucket: "2026-08-01T16:00:00.000Z", pageViews: 20, visits: 12, guestPageViews: 9, registeredPageViews: 11, guestVisits: 4, registeredVisits: 8 }] },
  rankings: { mostViewedEntries: [], mostDownloadedEntries: [], mostVisitedAuthors: [], mostViewedAuthors: [], trendingTopics: [] },
  distributions: { documentTypes: [{ label: "THESIS", count: 2 }] },
  registeredReaderSummary: { activeUsers: 3, views: 7, downloads: 3, averageInteractionsPerActiveUser: 3.33 },
  metricDefinitions: { catalog_entries: "Current catalog entries", repository_views: "Successful repository views", site_page_views: "Successful tracked public HTML page loads. Reloading counts again.", site_visits: "Whole-site browsing sessions.", active_registered_readers: "Distinct signed-in readers." },
};

async function mockAdmin(page: import("@playwright/test").Page) {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: { session: { id: "admin-session" }, user: { id: "admin-1", name: "Admin User", role: "admin" } } }));
  await page.route("**/api/user/profile", (route) => route.fulfill({ json: { id: "admin-1", first_name: "Admin", last_name: "User" } }));
  await page.route("**/api/admin/reports/operational?*", (route) => route.fulfill({ json: reportFixture }));
  await page.route("**/api/admin/dashboard?*", (route) => route.fulfill({ json: reportFixture }));
  await page.route("**/api/admin/contact-inquiries/summary", (route) => route.fulfill({ json: { byStatus: {}, failedNotifications: 0, recipientConfigured: true } }));
}

test("@reporting operational reports show current and selected-period sections", async ({ page }) => {
  await mockAdmin(page);
  await page.goto("/admin/Components/reports.html?range=30d");
  await expect(page.getByRole("heading", { name: "Operational Reports" })).toBeVisible();
  await expect(page.getByText("Current snapshot")).toBeVisible();
  await expect(page.getByText("Activity during selected period")).toBeVisible();
  await expect(page.getByRole("button", { name: "CSV" })).toBeEnabled();
  const panel = page.locator("article").filter({ has: page.getByRole("heading", { name: "Repository views and downloads" }) });
  await panel.getByText("View data table").click();
  await expect(panel.getByRole("columnheader", { name: "Period (Asia/Manila)" })).toBeVisible();
  await expect(panel.getByRole("cell", { name: "Aug 2, 2026" })).toBeVisible();
});

test("@reporting dashboard keeps the visible home split coherent", async ({ page }) => {
  await mockAdmin(page);
  await page.goto("/admin/dashboard.html");
  await expect(page.getByText("Visits · last 30 days")).toBeVisible();
  await expect(page.getByText(/4 guest \+ 8 registered-reader visits/)).toHaveCount(0);
  await page.getByRole("button", { name: "About Visits · last 30 days" }).focus();
  await expect(page.getByRole("tooltip")).toContainText("4 guest + 8 registered-reader visits");
});

test("@reporting dashboard controls and activity previews fit the mobile layout", async ({ page }) => {
  await mockAdmin(page);
  await page.setViewportSize({ width: 400, height: 783 });
  await page.goto("/admin/dashboard.html");
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();

  const metrics = await page.evaluate(() => {
    const header = document.querySelector<HTMLElement>(".peas-dashboard-page > .peas-admin-page-header")!.getBoundingClientRect();
    const actionsElement = document.querySelector<HTMLElement>(".peas-dashboard-header-actions")!;
    const actions = actionsElement.getBoundingClientRect();
    return {
      header: { left: header.left, right: header.right, width: header.width },
      actions: { left: actions.left, right: actions.right, width: actions.width },
      activity: [...document.querySelectorAll(".peas-top-activity__column")].map((column) => {
        const box = column.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width };
      }),
      position: getComputedStyle(document.querySelector<HTMLElement>(".peas-dashboard-page > .peas-admin-page-header")!).position,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });

  expect(metrics.position).toBe("static");
  expect(metrics.actions.width).toBeGreaterThanOrEqual(metrics.header.width - 40);
  expect(metrics.actions.left).toBeGreaterThanOrEqual(metrics.header.left);
  expect(metrics.actions.right).toBeLessThanOrEqual(metrics.header.right);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(400);
  expect(metrics.activity).toHaveLength(3);
  expect(new Set(metrics.activity.map((column) => column.top)).size).toBe(3);
  expect(metrics.activity.every((column) => column.left === metrics.header.left && column.width === metrics.header.width)).toBe(true);
});

test("@reporting normalizes an invalid range and keeps the report header readable across widths", async ({ page }) => {
  await mockAdmin(page);
  await page.goto("/admin/Components/reports.html?range=not-a-range");
  await expect(page).toHaveURL(/range=30d/);
  for (const width of [1440, 1280, 1100, 1024, 981, 980, 900, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>(".peas-reports-page > .peas-admin-page-header")!;
      const title = header.querySelector("h1")!;
      const box = header.getBoundingClientRect();
      const controls = [...header.querySelectorAll<HTMLElement>(".peas-report-actions > a, .peas-report-actions > button")];
      return {
        titleLines: title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight),
        headerHeight: box.height,
        controlsContained: controls.every((control) => {
          const bounds = control.getBoundingClientRect();
          return bounds.left >= box.left && bounds.right <= box.right;
        }),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(metrics.titleLines, `Title at ${width}px`).toBeLessThanOrEqual(2.1);
    expect(metrics.headerHeight, `Header at ${width}px`).toBeLessThan(320);
    expect(metrics.controlsContained, `Controls at ${width}px`).toBe(true);
    expect(metrics.overflow, `Overflow at ${width}px`).toBeLessThanOrEqual(1);
  }
});

test("@reporting range changes are restored by browser history", async ({ page }) => {
  await mockAdmin(page);
  await page.goto("/admin/Components/reports.html?range=30d");
  await page.getByRole("combobox", { name: "Report time range" }).click();
  await page.getByRole("option", { name: "Last 90 days" }).click();
  await expect(page).toHaveURL(/range=90d/);
  await page.goBack();
  await expect(page).toHaveURL(/range=30d/);
});

test("@reporting top activity previews expose dedicated detail links", async ({ page }) => {
  await mockAdmin(page);
  await page.goto("/admin/dashboard.html");
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "View details for Most viewed works" })).toHaveAttribute("href", /most-viewed-works\.html\?range=30d/);
  await expect(page.getByRole("link", { name: "View details for Most viewed authors" })).toHaveAttribute("href", /most-viewed-authors\.html\?range=30d/);
  await expect(page.getByRole("link", { name: "View details for Trending topics" })).toHaveAttribute("href", /trending-topics\.html\?range=30d/);
});
