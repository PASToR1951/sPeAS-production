import { expect, test } from "@playwright/test";

test("desktop global search provides a persistent grouped workspace and closes cleanly", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "The expanded search workspace is desktop-only.");
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: null }));
  await page.route("**/api/experience/public", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/categories?*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents/years", (route) => route.fulfill({ json: { years: [] } }));
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));
  await page.route("**/api/page-visits/home-stats", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/news?*", (route) => route.fulfill({ json: { posts: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/trending-keywords*", (route) => route.fulfill({ json: [{ keyword: "sustainability" }] }));
  await page.route("**/api/search/suggestions?*", (route) => route.fulfill({ json: {
    query: "research",
    total: 3,
    suggestions: {
      work: [{ key: "work:document:1", type: "work", label: "Community Research", description: "THESIS · Author One", href: "/pages/guest-single.html?id=1" }],
      news: [{ key: "news:1", type: "news", label: "Research Week News", description: "News · Office of Research & Publications", href: "/news/research-week-news.html" }],
      author: [{ key: "author:a1", type: "author", label: "Author One", description: "Research · 1 public work", href: "/pages/authorprofile.html?id=a1" }],
      topic: [], keyword: [], agenda: [],
    },
  } }));

  await page.goto("/faq.html");
  await page.getByRole("searchbox", { name: "Search the repository from navigation" }).click();
  const dialog = page.getByRole("dialog", { name: "Search & Filter Archive" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("complementary", { name: "Search filter categories" })).toBeVisible();
  await expect(dialog.getByLabel("Filter by topic")).toBeVisible();

  await dialog.getByRole("combobox", { name: "Search the archive" }).fill("research");
  await expect(dialog.locator(".peas-public-search-overlay__result-group")).toHaveCount(3);
  await expect(dialog.getByRole("link", { name: /Community Research/ }).locator("mark")).toHaveText("Research");
  await expect(dialog.getByRole("link", { name: /Research Week News/ }).locator("mark")).toHaveText(["Research", "Research"]);

  await dialog.getByRole("button", { name: /News articles/ }).click();
  await expect(dialog.getByRole("link", { name: /Research Week News/ })).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Community Research/ })).toHaveCount(0);

  await dialog.getByRole("button", { name: "Authors" }).click();
  await expect(dialog.getByRole("link", { name: /Author One/ })).toBeVisible();

  await dialog.getByRole("button", { name: "Topics & Keywords" }).click();
  await expect(dialog.getByText("No matches in this category.")).toBeVisible();

  await dialog.getByRole("button", { name: "Close search" }).click();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(50);
  await expect(page.getByRole("dialog", { name: "Search & Filter Archive" })).toHaveCount(0);
});

test("home search docks and returns with the same draft and keyboard focus", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 393 : 1440, height: 850 });
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto("/index.html");
  const hero = page.locator(".peas-public-hero");
  const input = hero.getByRole("searchbox", { name: "Search documents" });
  const trigger = page.getByRole("button", { name: "Search the repository from navigation" });
  const category = hero.getByLabel("Filter search category");
  await expect(input).toBeVisible();
  await expect(trigger).toBeHidden();
  await category.selectOption("THESIS");
  await input.fill("water");
  await hero.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom));
  await expect(trigger).toBeInViewport();
  await expect(trigger).toBeFocused();
  await expect(input).toBeHidden();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Search & Filter Archive" });
  const archive = dialog.getByRole("combobox", { name: "Search the archive" });
  await expect(archive).toHaveValue("water");
  await expect(dialog.getByLabel("Filter by category")).toHaveValue("THESIS");
  await archive.fill("water quality");
  await archive.press("Escape");
  await expect(trigger).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("water quality");
  await expect(category).toHaveValue("THESIS");
  await expect(trigger).toBeHidden();
});

test("home search fades in place and honors reduced motion", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 393 : 1512, height: 850 });
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto("/index.html");
  const form = page.locator(".peas-public-hero-search");
  const trigger = page.locator(".peas-home-search-trigger");
  const slot = page.locator(".peas-home-search-slot");
  await expect(form).toBeVisible();
  await expect(trigger).toBeHidden();
  await form.evaluate((el) => {
    const header = document.querySelector("header")!.getBoundingClientRect();
    window.scrollBy(0, el.getBoundingClientRect().top - header.bottom + 24);
  });
  await expect(trigger).toHaveCSS("transition-property", "opacity, visibility");
  await expect(trigger).toHaveCSS("opacity", "1");
  await expect(form).toBeHidden();
  expect(await trigger.boundingBox()).toEqual(await slot.boundingBox());

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(form).toHaveCSS("transition-property", "opacity, visibility");
  await expect(form).toHaveCSS("opacity", "1");
  await expect(trigger).toBeHidden();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(form).toHaveCSS("transition-duration", "0s");
  await expect(trigger).toHaveCSS("transition-duration", "0s");
});

test("public search autocomplete supports keyboard submission and suggestion selection", async ({ page }) => {
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [{ name: "THESIS", count: 1 }] }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));
  await page.route("**/api/search/suggestions?*", (route) => route.fulfill({ json: {
      query: "th",
      total: 3,
      suggestions: {
        work: [{ key: "work:document:1", type: "work", label: "A viewed thesis", description: "THESIS · Author One", href: "/pages/guest-single.html?id=1" }],
        news: [{ key: "news:1", type: "news", label: "Research Week News", description: "News · Office of Research & Publications", href: "/news/research-week-news.html" }],
        author: [{ key: "author:a1", type: "author", label: "Author One", description: "Research · 1 public work", href: "/pages/authorprofile.html?id=a1" }],
      topic: [{ key: "topic:1", type: "topic", label: "Sustainability", description: "Approved topic · 1 public work", href: "/pages/searchResultsPage.html?topic=1" }],
      keyword: [],
      agenda: [],
    },
  } }));
  await page.route("**/api/search/analytics", (route) => route.fulfill({ status: 204, body: "" }));

  await page.goto("/pages/searchResultsPage.html");
  const input = page.getByRole("searchbox", { name: "Search by title, author, keyword, or topic" });
  await input.fill("th");
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Works" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "News" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Authors" })).toBeVisible();
  await expect(page.getByRole("option", { name: /A viewed thesis/ })).toHaveAttribute("href", "/pages/guest-single.html?id=1");
  await expect(page.getByRole("option", { name: /A viewed thesis/ }).locator("mark")).toHaveText(["th", "TH", "th"]);
  await expect(page.getByRole("option", { name: /Research Week News/ })).toHaveAttribute("href", "/news/research-week-news.html");
  const suggestions = page.getByRole("listbox", { name: "Search suggestions" });
  await input.press("Enter");
  await expect(page.getByRole("heading", { name: "Results for “th”" })).toBeVisible();
  await expect(suggestions).toBeHidden();
  await expect(input).not.toBeFocused();

  await input.focus();
  await expect(suggestions).toBeVisible();
  await input.press("Enter");
  await expect(suggestions).toBeHidden();
  await expect(input).not.toBeFocused();

  await input.focus();
  await input.press("ArrowDown");
  await input.press("Escape");
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toHaveCount(0);
  await expect(input).toHaveValue("th");
  await expect(input).toBeFocused();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/pages\/guest-single\.html\?id=1/);
});

test("suggestions keep the spinner alongside loading placeholders", async ({ page }) => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/search/suggestions?*", async (route) => {
    await ready;
    await route.fulfill({ json: { total: 0, suggestions: {} } });
  });
  await page.goto("/pages/searchResultsPage.html");
  const search = page.locator("main .peas-public-search-combobox");
  await search.getByRole("searchbox").fill("health");
  try {
    await expect(search.locator(".peas-public-search-combobox__status")).toBeVisible();
    await expect(search.locator(".peas-ui-skeleton").first()).toBeVisible();
  } finally {
    release();
  }
  await expect(search.getByText("No suggestions found. Press Enter to search.")).toBeVisible();
  await expect(search.locator(".peas-ui-skeleton, .peas-public-search-combobox__status")).toHaveCount(0);
});

test("autocomplete stays closed before two characters and can be dismissed", async ({ page }) => {
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));
  let releaseSuggestions!: () => void;
  const suggestionGate = new Promise<void>((resolve) => { releaseSuggestions = resolve; });
  await page.route("**/api/search/suggestions?*", async (route) => {
    await suggestionGate;
    await route.fulfill({ json: { query: "ab", total: 0, suggestions: {} } });
  });
  await page.goto("/pages/searchResultsPage.html");
  const input = page.getByRole("searchbox", { name: "Search by title, author, keyword, or topic" });
  await input.fill("a");
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toHaveCount(0);
  await input.fill("ab");
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toBeVisible();
  const suggestionResponse = page.waitForResponse("**/api/search/suggestions?*");
  await input.press("Escape");
  releaseSuggestions();
  await suggestionResponse;
  await expect(page.getByLabel("Loading suggestions")).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toHaveCount(0);
  await expect(input).toHaveValue("ab");
});

test("a shared keyword URL resolves the label and recovers an out-of-range page", async ({ page }) => {
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [{ name: "THESIS", count: 24 }] }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("keyword")).toBe("20");
    expect(params.get("category")).toBe("THESIS");
    return route.fulfill({ json: {
      documents: [
        { id: 1, title: "A related thesis", document_type: "THESIS" },
        { id: 2, title: "Living Through COVID-19", document_type: "THESIS" },
      ],
      totalCount: 9, totalPages: 2, currentPage: 2, keywordName: "COVID-19",
    } });
  });
  await page.route("**/api/search/suggestions?*", (route) => route.fulfill({ json: { query: "COVID-19", total: 0, suggestions: {} } }));

  await page.goto("/pages/searchResultsPage.html?keyword=20&category=THESIS&page=99");
  const input = page.getByRole("searchbox", { name: "Search by title, author, keyword, or topic" });
  await expect(page).toHaveURL(/keyword=20&category=THESIS&page=2$/);
  await expect(page.getByRole("heading", { name: "Keyword “COVID-19”" })).toBeVisible();
  await expect(input).toHaveValue("COVID-19");
  const keywordOnlyCard = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "A related thesis" }) });
  await expect(keywordOnlyCard.getByText("Matched keyword: COVID-19")).toBeVisible();
  await expect(keywordOnlyCard.locator("mark")).toHaveText("COVID-19");
  const titleMatchCard = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Living Through COVID-19" }) });
  await expect(titleMatchCard.getByText(/Matched keyword/)).toHaveCount(0);
  await expect(titleMatchCard.locator("h3 mark")).toHaveText("COVID-19");
  await expect(page.getByText("9 records found")).toBeVisible();
  await expect(page.getByRole("button", { name: "Filter by Thesis, 24 records in the full archive" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("navigation", { name: "Search results pagination" })).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toHaveCount(0);
  await input.focus();
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toBeVisible();
});

test("spelling recovery keeps archive filters and displays only confirmed collection totals", async ({ page }) => {
  let releaseTotals!: () => void;
  const totalsReady = new Promise<void>((resolve) => { releaseTotals = resolve; });
  await page.route("**/api/categories?*", async (route) => {
    await totalsReady;
    await route.fulfill({ json: [{ name: "THESIS", count: 24 }, { name: "DISSERTATION", count: 0 }] });
  });
  await page.route("**/api/documents/years", (route) => route.fulfill({ json: { years: ["2022"] } }));
  await page.route("**/api/topics/5", (route) => route.fulfill({ json: { id: 5, name: "Health" } }));
  await page.route("**/api/search/suggestions?*", (route) => route.fulfill({ json: { total: 0, suggestions: {} } }));
  await page.route("**/api/search/analytics", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/documents?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("category")).toBe("THESIS");
    expect(params.get("year")).toBe("2022");
    expect(params.get("sort")).toBe("earliest");
    expect(params.get("topic")).toBe("5");
    expect(params.get("suggest_spelling")).toBe("true");
    const corrected = params.get("search") === "nursing";
    return route.fulfill({ json: {
      documents: corrected ? [{ id: 1, title: "Living Through COVID-19", document_type: "THESIS" }] : [],
      totalCount: corrected ? 1 : 0, totalPages: corrected ? 1 : 0, currentPage: 1,
      spellingSuggestion: params.get("search") === "nursnig" ? "nursing" : undefined,
    } });
  });

  await page.goto("/pages/searchResultsPage.html?q=nursnig&topic=5&year=2022&category=THESIS&sort=earliest");
  const collections = page.getByRole("group", { name: "Browse by collection" });
  await expect(collections.getByRole("button", { name: "Filter by Thesis", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(collections.getByRole("button", { name: /records in the full archive/ })).toHaveCount(0);

  await expect(collections.locator(".peas-ui-skeleton").first()).toBeVisible();
  const correction = page.getByRole("button", { name: "Did you mean “nursing”?" });
  await correction.press("Enter");
  const title = page.getByRole("heading", { name: "Results for “nursing”" });
  await expect(title).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Search by title, author, keyword, or topic" })).toHaveValue("nursing");
  await expect(page.getByText("Living Through COVID-19", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\?q=nursing&topic=5&year=2022&category=THESIS&sort=earliest$/);

  releaseTotals();
  await expect(collections.getByRole("button", { name: "Filter by Thesis, 24 records in the full archive" })).toHaveAttribute("aria-pressed", "true");
  await expect(collections.getByRole("button", { name: "Filter by Dissertation, 0 records in the full archive" })).toBeVisible();
});

test("home search suggestions are reachable below the hero", async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 600 });
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/search/suggestions?*", (route) => route.fulfill({ json: {
    query: "research",
    total: 6,
    suggestions: {
      work: Array.from({ length: 6 }, (_, index) => ({
        key: `work:document:${index + 1}`,
        type: "work",
        label: `Community Research Study ${index + 1}`,
        description: "THESIS · Author One",
        href: `/pages/guest-single.html?id=${index + 1}`,
      })),
    },
  } }));

  await page.goto("/index.html");
  const hero = page.locator(".peas-public-hero");
  await hero.getByRole("searchbox", { name: "Search documents" }).fill("research");
  const suggestions = hero.getByRole("listbox", { name: "Search suggestions" });
  await expect(suggestions.getByRole("option")).toHaveCount(6);

  // Bring the section boundary into view without scrolling the popup or hero.
  await hero.evaluate((section) => window.scrollBy(0, section.getBoundingClientRect().bottom - window.innerHeight / 2));
  await expect.poll(() => suggestions.evaluate((popup) => {
    const heroBottom = popup.closest(".peas-public-hero")!.getBoundingClientRect().bottom;
    const { x, width } = popup.getBoundingClientRect();
    return popup.contains(document.elementFromPoint(x + width / 2, heroBottom + 12));
  })).toBe(true);
  const input = hero.getByRole("searchbox", { name: "Search documents" });
  await input.press("Escape");
  await expect(suggestions).toHaveCount(0);
  await expect(input).toHaveValue("research");
});

test("a typo shows clickable research on Home and results on submission", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/search/suggestions?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("q")).toBe("educatoin");
    expect(params.get("category")).toBe("THESIS");
    return route.fulfill({ json: {
      query: "educatoin", spellingSuggestion: "education", total: 1,
      suggestions: { work: [{ key: "work:document:1", type: "work", label: "Inclusive education", description: "Thesis · Jane Author", href: "/pages/guest-single.html?id=1" }] },
    } });
  });
  await page.route("**/api/documents?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const typed = params.get("search");
    if (!typed) return route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } });
    expect(typed).toBe("educatoin");
    expect(params.get("category")).toBe("THESIS");
    expect(params.get("contextual_search")).toBe("true");
    return route.fulfill({ json: {
      documents: [{ id: 1, title: "Inclusive education", document_type: "THESIS" }],
      totalCount: 1, totalPages: 1, currentPage: 1, spellingSuggestion: "education",
    } });
  });
  await page.goto("/index.html");
  const hero = page.locator(".peas-public-hero");
  await hero.getByLabel("Filter search category").selectOption("THESIS");
  const input = hero.getByRole("searchbox", { name: "Search documents" });
  await input.fill("educatoin");
  const popup = hero.getByRole("listbox", { name: "Search suggestions" });
  await expect(popup.getByText("Showing matches for “education”.")).toBeVisible();
  const work = popup.getByRole("option", { name: /Inclusive education/ });
  await expect(work).toHaveAttribute("href", "/pages/guest-single.html?id=1");
  await expect(work.locator("mark")).toHaveText("education");

  const submit = hero.getByRole("button", { name: "Search", exact: true });
  if (page.viewportSize()!.width <= 720) {
    await expect.poll(async () => {
      const [menuBox, buttonBox] = await Promise.all([popup.boundingBox(), submit.boundingBox()]);
      return Boolean(menuBox && buttonBox && menuBox.y >= buttonBox.y + buttonBox.height);
    }).toBe(true);
  }
  await submit.click();
  await expect(page).toHaveURL(/\?q=educatoin&category=THESIS$/);
  await expect(page.getByText("Showing results for “education”.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Inclusive education" })).toBeVisible();
});

test("autocomplete replaces stale results and shows a readable empty state", async ({ page }) => {
  await page.route("**/api/categories*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/research-agendas*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/documents?*", (route) => route.fulfill({ json: { documents: [], totalCount: 0, totalPages: 0, currentPage: 1 } }));
  await page.route("**/api/search/suggestions?*", (route) => {
    const query = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({ json: {
      query,
      total: query === "ee" ? 1 : 0,
      suggestions: {
        work: query === "ee" ? [{ key: "work:document:1", type: "work", label: "Single Thesis Sample", description: "THESIS · Cj Anadon", href: "/pages/guest-single.html?id=1" }] : [],
        author: [], topic: [], keyword: [], agenda: [],
      },
    } });
  });

  await page.goto("/index.html");
  const input = page.getByRole("searchbox", { name: "Search documents" });
  await input.fill("ee");
  await expect(page.getByRole("option", { name: /Single Thesis Sample/ })).toBeVisible();
  await input.fill("eee");
  await expect(page.getByRole("option", { name: /Single Thesis Sample/ })).toHaveCount(0);
  const emptyState = page.locator(".peas-public-hero-search").getByText("No suggestions found. Press Enter to search.");
  await expect(emptyState).toBeVisible();
  await expect(emptyState).toHaveCSS("color", "rgb(100, 116, 139)");

  await page.locator(".peas-public-hero__content h1").click();
  await expect(page.getByRole("listbox", { name: "Search suggestions" })).toHaveCount(0);
});
