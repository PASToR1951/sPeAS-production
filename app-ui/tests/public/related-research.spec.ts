import { expect, test } from "@playwright/test";

const paperId = "a713db79-7464-4c87-897c-5223db16b3c3";
const matchId = "5f31be70-1edf-4079-adfa-f85754bc0f20";
const paperPath = `/pages/guest-single.html?id=${paperId}`;

for (const paperType of ["thesis", "issue paper"]) {
  test(`related research loads independently for each ${paperType}`, async ({ page, browserName }) => {
    const issue = paperType === "issue paper" ? { id: matchId, label: "Confluence" } : null;
    await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
    await page.route(`**/api/guest/documents/${paperId}`, (route) => route.fulfill({
      json: { document: {
        public_id: paperId, title: "Source paper", download_available: true, parent_issue: issue,
      } },
    }));
    let release: () => void = () => {};
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/guest/documents/*/related", async (route) => {
      await blocked;
      if (!issue) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { items: [
        { publicId: matchId, title: "Teaching Science", authors: ["Sample Author"], year: 2023, sharedKeyword: "Learning Science" },
      ] } });
    });

    const relatedResponse = page.waitForResponse((response) => response.url().endsWith("/related"));
    await page.goto(paperPath);
    const placeholders = page.locator(".peas-related-research .peas-ui-skeleton");
    try {
      await expect(placeholders.first()).toBeVisible();
      await expect(page.getByRole("region", { name: "Paper actions" })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Read paper/ })).toBeVisible();
      await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Copy .*citation/i })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Related research" })).toHaveCount(0);
    } finally {
      release();
    }
    expect((await relatedResponse).status()).toBe(issue ? 200 : 503);
    await expect(placeholders).toHaveCount(0);
    if (issue) {
      const link = page.getByRole("link", { name: "Teaching Science" });
      await expect(link).toHaveAttribute("href", `/pages/guest-single.html?id=${matchId}`);
      const keyword = page.getByRole("link", { name: "Learning Science", exact: true });
      await expect(keyword).toBeVisible();
      await page.getByRole("button", { name: /Copy .*citation/i }).focus();
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      await expect(link).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        await page.evaluate(() => window.innerWidth),
      );
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      await expect(keyword).toBeFocused();
      const searchRequest = page.waitForRequest((request) =>
        new URL(request.url()).pathname === "/api/documents" &&
        new URL(request.url()).searchParams.get("keyword") === "Learning Science"
      );
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/searchResultsPage\.html\?keyword=Learning\+Science$/);
      await searchRequest;
    } else {
      await expect(page.getByRole("heading", { name: "Related research" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
    }
  });
}
