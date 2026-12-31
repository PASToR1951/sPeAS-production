import { expect, test, type Page } from "@playwright/test";
import { retryAt } from "../../src/lib/api/http";

const now = Date.UTC(2026, 0, 1);
const emptyResults = { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 };
const search = (page: Page) => page.getByRole("searchbox", { name: "Search by title, author, keyword, or topic" });

test("Retry-After accepts seconds and HTTP dates, with a five-second fallback", () => {
  expect(retryAt("12", now)).toBe(now + 12_000);
  expect(retryAt(new Date(now + 24_000).toUTCString(), now)).toBe(now + 24_000);
  expect(retryAt(new Date(now - 24_000).toUTCString(), now)).toBe(now);
  for (const invalid of [null, "", "-1", "1.5", "invalid"]) expect(retryAt(invalid, now)).toBe(now + 5000);
});

test.describe("traffic recovery", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: now });
    await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: null }));
    await page.route("**/api/categories?*", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/documents/years", (route) => route.fulfill({ json: { years: ["2025"] } }));
  });

  test("one delayed catalog retry preserves focus and filters, then waits for the reader", async ({ page }) => {
    let attempts = 0;
    await page.route("**/api/documents?*", (route) => {
      attempts++;
      if (attempts > 2) return route.fulfill({ json: emptyResults });
      return route.fulfill({
        status: attempts === 1 ? 429 : 503,
        headers: { "Retry-After": attempts === 1 ? "3" : new Date(now + 15_000).toUTCString() },
        contentType: "text/html",
        body: "<h1>Upstream unavailable</h1>",
      });
    });
    await page.goto("/pages/searchResultsPage.html?q=health&year=2025");
    const field = search(page);
    await expect(page.getByRole("status").filter({ hasText: "Retrying your search" })).toBeVisible();
    await field.focus();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.clock.fastForward(1000);
    expect(attempts).toBe(1);
    await page.clock.fastForward(3500);
    await expect(page.getByRole("alert")).toContainText("temporarily busy");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("health");
    await expect(page.getByLabel("Filter by publication year")).toHaveValue("2025");
    await expect(page.getByText("0 records found")).toHaveCount(0);
    await page.clock.fastForward(3000);
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toHaveCount(0);
    await page.clock.fastForward(60_000);
    await expect(retry).toBeVisible();
    expect(attempts).toBe(2);
    await retry.click();
    await expect(page.getByText("0 records found")).toBeVisible();
    expect(attempts).toBe(3);
  });

  test("an updated query cancels the old retry and unavailable suggestions stay optional", async ({ page }) => {
    const queries: string[] = [];
    let suggestions = 0;
    await page.route("**/api/documents?*", (route) => {
      const query = new URL(route.request().url()).searchParams.get("search")!;
      queries.push(query);
      return query === "old"
        ? route.fulfill({ status: 503, json: { code: "TRAFFIC_BUSY" } })
        : route.fulfill({ json: emptyResults });
    });
    await page.route("**/api/search/suggestions?*", (route) => {
      suggestions++;
      return route.fulfill({ status: 429, headers: { "Retry-After": "30" }, json: {} });
    });
    await page.goto("/pages/searchResultsPage.html?q=old");
    await expect(page.getByText(/Retrying your search/)).toBeVisible();
    await search(page).fill("new");
    await page.clock.fastForward(300);
    await expect(page.getByRole("status").filter({ hasText: "Press Enter to search" })).toBeVisible();
    await search(page).fill("new query");
    await page.clock.fastForward(300);
    await search(page).press("Enter");
    await expect(page.getByText("0 records found")).toBeVisible();
    await page.clock.fastForward(10_000);
    expect(queries).toEqual(["old", "new query"]);
    expect(suggestions).toBe(1);
  });

  test("a busy contact submission keeps the draft and never resends automatically", async ({ page }) => {
    let attempts = 0;
    await page.route("**/api/contact-inquiries", (route) => {
      attempts++;
      return route.fulfill({ status: 503, headers: { "Retry-After": "8" }, json: { code: "TRAFFIC_BUSY" } });
    });
    await page.goto("/contact.html");
    await page.locator("#contact-first-name").fill("Jane");
    await page.locator("#contact-last-name").fill("Doe");
    await page.locator("#contact-email").fill("jane@example.com");
    await page.locator("#contact-subject").fill("Repository access");
    const message = page.locator("#contact-message");
    await message.fill("Please help me access the record.");
    const send = page.getByRole("button", { name: "Send inquiry" });
    await send.click();
    await expect(page.getByRole("status").filter({ hasText: "duplicate inquiry" })).toBeVisible();
    await expect(send).toBeDisabled();
    await message.fill("Please help me access this record.");
    await page.clock.fastForward(10_000);
    await expect(send).toBeEnabled();
    await expect(message).toHaveValue("Please help me access this record.");
    expect(attempts).toBe(1);
  });
});
