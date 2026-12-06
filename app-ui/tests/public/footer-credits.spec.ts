import { expect, test, type Page } from "@playwright/test";

const issuePath = "/pages/guest-compiled.html?id=5f31be70-1edf-4079-adfa-f85754bc0f20";

async function scrollToFooter(page: Page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollHeight - root.clientHeight - root.scrollTop;
  })).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: null }));
  await page.route("**/api/guest/compiled-documents/*", (route) => route.fulfill({
    json: { id: 8, title: "SYNERGY Vol. 7", category: "SYNERGY", abstract: "Reviewed foreword.", children: [] },
  }));
  await page.goto(issuePath);
  await expect(page.getByRole("heading", { name: "SYNERGY Vol. 7" })).toBeVisible();
});

test("a separate downward wheel gesture reveals the credits at the footer", async ({ page }, testInfo) => {
  test.skip(Boolean(testInfo.project.use.hasTouch), "Wheel input is checked on desktop");
  const credits = page.getByText("Developed by", { exact: true });
  await page.mouse.move(350, 400);
  await page.mouse.wheel(0, 3000);
  await scrollToFooter(page);
  // Wait for the wheel gesture and any momentum to end.
  await page.waitForTimeout(230);
  await expect(credits).toBeHidden();

  await page.mouse.wheel(180, 0);
  await page.waitForTimeout(230);
  await expect(credits).toBeHidden();

  await page.mouse.wheel(0, 180);
  await expect(credits).toBeVisible();
  await expect(page.getByText("Christian James B. Anadon", { exact: true })).toBeVisible();
  await expect(page.getByText("James Dale A. Grafe", { exact: true })).toBeVisible();
  await expect(page.getByText("Kurt Dustine L. Yrad", { exact: true })).toBeVisible();
  await page.locator(".peas-public-footer__credits").screenshot({ path: testInfo.outputPath("developer-credits.png") });
  await expect(credits).toBeHidden();
});

test("Page Down at the footer reveals credits and scrolling up hides them", async ({ page }) => {
  const credits = page.getByText("Developed by", { exact: true });
  await scrollToFooter(page);
  await expect(credits).toBeHidden();
  await page.keyboard.press("PageDown");
  await expect(credits).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(credits).toBeHidden();
});

test("an extra upward touch swipe reveals credits at the footer", async ({ page, context, browserName }, testInfo) => {
  test.skip(browserName !== "chromium" || !testInfo.project.use.hasTouch, "Uses touch input via Chromium CDP");
  const credits = page.getByText("Developed by", { exact: true });
  await scrollToFooter(page);
  await expect(credits).toBeHidden();

  const touch = await context.newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: 550 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 180, y: 475 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(credits).toBeVisible();
});

test("reported native overscroll still clips the credit strip to the bounce distance", async ({ page }) => {
  await scrollToFooter(page);
  const credits = page.locator(".peas-public-footer__credits");
  await page.evaluate(() => {
    const root = document.scrollingElement!;
    Object.defineProperty(root, "scrollTop", { configurable: true, value: root.scrollHeight - root.clientHeight + 34 });
    window.dispatchEvent(new Event("scroll"));
  });
  await expect(credits).toHaveAttribute("data-overscrolling", "");
  await expect(credits).toHaveCSS("clip-path", "inset(calc(100% - 34px) 0px 0px)");
  await page.evaluate(() => {
    Reflect.deleteProperty(document.scrollingElement!, "scrollTop");
    window.dispatchEvent(new Event("scroll"));
  });
  await expect(credits).toBeHidden();
});
