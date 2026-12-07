import { expect, test, type Locator, type Page } from "@playwright/test";
import { source as axeSource } from "axe-core";

async function clickLocatorCenter(page: Page, locator: Locator) {
  const box = await locator.evaluate((element) => {
    element.scrollIntoView({ block: "center", inline: "nearest" });
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

function fieldCombobox(dialog: Locator, label: string) {
  return dialog.getByRole("combobox", { name: label });
}

async function openAuthorEditor(page: Page) {
  await expect(page.getByRole("button", { name: "Edit" })).toBeVisible({ timeout: 10000 });
  await page.getByRole("button", { name: "Edit" }).click();
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: { session: { id: "session-admin" }, user: { id: "admin-01", name: "Admin M User", role: "admin", username: "admin-01" } } }));
  await page.route("**/api/user/profile", (route) => route.fulfill({ json: { id: "admin-01", first_name: "Admin", middle_name: "M", last_name: "User" } }));
  await page.route("**/api/admin/contact-inquiries/summary", (route) => route.fulfill({ json: { byStatus: { new: 0, read: 0, resolved: 0, spam: 0 }, failedNotifications: 0, recipientConfigured: true } }));
  await page.route("**/api/admin/notifications", (route) => route.fulfill({ json: { notifications: [], summary: { total: 0, unread: 0, urgent: 0 } } }));
  await page.route("**/api/admin/author-reference-data", (route) => route.fulfill({ json: {
    departments: [{ id: 1, name: "College of Business Information Technology", code: "CBIT", authorCount: 1, documentCount: 0, userCount: 0 }],
    affiliations: [{ id: 1, name: "St. Paul University Dumaguete", authorCount: 1 }],
  } }));
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 1, authors: [{ id: "author-1", full_name: "Anna Author", spud_id: "SPUD-1", department: "College of Business Information Technology", affiliation: "St. Paul University Dumaguete", worksCount: 0 }] } }));
  await page.route("**/api/authors/author-1", async (route) => {
    if (route.request().method() === "PUT") return route.fulfill({ json: { message: "Author updated successfully" } });
    return route.fulfill({ json: {} });
  });
});

test("the author directory announces loading and identifies author creation", async ({ page }) => {
  let completeRequest!: () => void;
  const responseReady = new Promise<void>((resolve) => { completeRequest = resolve; });
  await page.route("**/api/authors/all*", async (route) => {
    await responseReady;
    await route.fallback();
  });
  await page.goto("/admin/Components/author-list.html");
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading author directory…" })).toBeAttached();
    await expect(page.getByText("0 records", { exact: true })).toHaveCount(0);
  } finally {
    completeRequest();
  }
  await expect(page.getByText("1 record", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New Author" }).click();
  const dialog = page.getByRole("dialog", { name: "New author" });
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter the author’s publication display name.");
});

test("authors with missing directory details get an informational reminder", async ({ page }) => {
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 2, authors: [
    { id: "author-complete", full_name: "Complete Author", profile_complete: true, worksCount: 0 },
    { id: "author-incomplete", full_name: "Incomplete Author", profile_complete: false, worksCount: 0 },
  ] } }));
  await page.goto("/admin/Components/author-list.html");
  await expect(page.getByRole("status").filter({ hasText: "1 author profile has no department or affiliation" })).toBeVisible();
  await expect(page.getByText("Directory details missing", { exact: true })).toBeVisible();
  await expect(page.getByText(/urgent attention|public citations/)).toHaveCount(0);
  await page.getByRole("button", { name: "Review profiles" }).click();
  await expect(page.locator(".peas-author-admin-card").filter({ hasText: "Incomplete Author" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Complete Author", exact: true })).toHaveCount(0);
});

test("incomplete author profiles remain saveable with completion guidance", async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 1, authors: [{ id: "author-1", full_name: "Incomplete Author", profile_complete: false, worksCount: 0 }] } }));
  await page.route("**/api/authors/author-1", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: {} });
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { message: "Author updated successfully" } });
  });
  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toContainText("Directory details missing");
  await expect(dialog).toContainText("You can save now and finish these details later.");
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect.poll(() => submitted).toMatchObject({ full_name: "Incomplete Author", department: null, affiliation: null, spud_id: "", email: "" });
});

test("author works use public record URLs and credential variants are flagged without merging", async ({ page }) => {
  const publicId = "f7939a3b-f1c2-4e25-be3d-34fb366b8142";
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 2, authors: [
    { id: "noay", full_name: "Erven Noay", worksCount: 0 },
    { id: "noay-ma", full_name: "Erven Noay, MA", worksCount: 2 },
  ] } }));
  await page.route("**/api/authors/noay-ma/works", (route) => route.fulfill({ json: { works: [
    { id: 15, publicId, title: "PaulSync Effectiveness", category: "Thesis" },
    { id: 36, title: "By-term Subject Loading", category: "Confluence" },
  ] } }));
  await page.route("**/pages/guest-single.html?*", (route) => route.fulfill({ body: "Public work" }));
  await page.goto("/admin/Components/author-list.html");
  const author = page.locator(".peas-author-admin-card").filter({ has: page.getByRole("heading", { name: "Erven Noay, MA", exact: true }) });
  await expect(author.getByText("Possible duplicate: Erven Noay", { exact: true })).toBeVisible();
  await expect(page.getByText("2 records", { exact: true })).toBeVisible();
  await author.getByRole("button", { name: "Works" }).click();
  await expect(author.getByRole("link", { name: /By-term Subject Loading/ })).toHaveAttribute("href", "/pages/guest-single.html?id=36");
  await author.getByRole("link", { name: /PaulSync Effectiveness/ }).click();
  await expect(page).toHaveURL(new RegExp(`/pages/guest-single\\.html\\?id=${publicId}$`));
});

test("optional SPUD ID and email do not mark an organization-backed profile incomplete", async ({ page }) => {
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 1, authors: [{ id: "author-1", full_name: "Department Author", department: "College of Business Information Technology", profile_complete: true, worksCount: 0 }] } }));
  await page.goto("/admin/Components/author-list.html");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toContainText("Complete");
  await expect(dialog).toContainText("SPUD ID and email are optional directory details.");
});

test("the author editor changes degree program independently of biography", async ({ page }) => {
  let degreeProgram = "Master of Arts in Nursing (MAN)";
  const biography = "Existing public biography.";
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 1, authors: [
    { id: "author-1", full_name: "Research Author", department: "Nursing", degree_program: degreeProgram, bio: biography, worksCount: 1 },
  ] } }));
  await page.route("**/api/authors/author-1", async (route) => {
    submitted = route.request().postDataJSON();
    degreeProgram = String(submitted?.degree_program ?? "");
    await route.fulfill({ json: { message: "Author updated successfully" } });
  });
  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const dialog = page.getByRole("dialog", { name: "Edit author" });
  const field = dialog.getByRole("textbox", { name: /Degree program/ });
  await expect(field).toHaveValue(degreeProgram);
  await field.fill("Doctor of Education (Ed.D.)");
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect.poll(() => submitted).toMatchObject({ degree_program: "Doctor of Education (Ed.D.)", bio: biography });
  await expect(dialog).toBeHidden();
  await openAuthorEditor(page);
  await expect(field).toHaveValue("Doctor of Education (Ed.D.)");
  await expect(dialog.getByRole("textbox", { name: /Biography/ })).toHaveValue(biography);
  await field.clear();
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect.poll(() => submitted).toMatchObject({ degree_program: "", bio: biography });
});

test("display name validation remains inline and saveable fields are not blocked by completeness guidance", async ({ page }) => {
  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  const name = dialog.getByLabel("Publication display name");
  await name.fill("");
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter the author’s publication display name.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
});

test("profile photo selection is staged until Save", async ({ page }) => {
  let uploadCount = 0;
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/upload", async (route) => {
    uploadCount += 1;
    return route.fulfill({ json: { filePath: "/storage/authors/profile-pictures/staged.png" } });
  });
  await page.route("**/api/authors/author-1", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: {} });
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { message: "Author updated successfully" } });
  });

  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('input[type="file"]').setInputFiles({ name: "portrait.png", mimeType: "image/png", buffer: Buffer.from("not-a-real-image") });
  await expect(dialog).toContainText("portrait.png");
  expect(uploadCount).toBe(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await openAuthorEditor(page);
  await dialog.locator('input[type="file"]').setInputFiles({ name: "portrait.png", mimeType: "image/png", buffer: Buffer.from("not-a-real-image") });
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect.poll(() => uploadCount).toBe(1);
  await expect.poll(() => submitted).toMatchObject({ profilePicUrl: "/storage/authors/profile-pictures/staged.png" });
});

test("profile photo framing saves the part shown in the avatar preview", async ({ page }) => {
  let uploaded: { width: number; height: number; pixel: number[] } | undefined;
  await page.route("**/api/user/profile/picture", async (route) => {
    const response = new Response(route.request().postDataBuffer(), {
      headers: { "content-type": route.request().headers()["content-type"] },
    });
    const file = (await response.formData()).get("profilePicture") as File;
    const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    uploaded = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return { width: image.width, height: image.height, pixel: [...context.getImageData(0, 0, 1, 1).data] };
    }, base64);
    return route.fulfill({ json: { success: true, profilePicture: "storage/users/profile-picture/framed.png" } });
  });
  await page.goto("/admin/Components/admin_settings.html");
  await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
  const source = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 200;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "red";
    context.fillRect(0, 0, 100, 100);
    context.fillStyle = "blue";
    context.fillRect(0, 100, 100, 100);
    return canvas.toDataURL().split(",")[1];
  });
  await page.locator('input[type="file"]').setInputFiles({ name: "portrait.png", mimeType: "image/png", buffer: Buffer.from(source, "base64") });
  await page.getByRole("slider", { name: "Vertical position" }).press("End");
  await expect(page.locator(".peas-profile-settings-card__avatar img")).toHaveCSS("object-position", "50% 100%");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => uploaded).toEqual({ width: 100, height: 100, pixel: [0, 0, 255, 255] });
  await expect(page.getByText("Profile picture updated.")).toBeVisible();
});

test("author editor remains usable on a short mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const metrics = await page.locator('[role="dialog"]').evaluate((dialog) => {
    const rect = dialog.getBoundingClientRect();
    const footer = dialog.querySelector<HTMLElement>(".peas-edit-dialog__footer")?.getBoundingClientRect();
    return {
      viewportWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      dialogWidth: rect.width,
      footerBottom: footer?.bottom ?? 0,
      viewportHeight: window.innerHeight,
    };
  });
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth);
  expect(metrics.dialogWidth).toBeLessThanOrEqual(metrics.viewportWidth);
  expect(metrics.footerBottom).toBeLessThanOrEqual(metrics.viewportHeight + 1);
  await expect(page.getByRole("button", { name: "Save author" })).toBeVisible();
});

test("author editor has no serious or critical accessibility violations", async ({ page }) => {
  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  await expect.poll(() => dialog.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => (await (window as any).axe.run(document.querySelector('[role="dialog"]'))).violations.filter((item: any) => item.impact === "serious" || item.impact === "critical"));
  expect(violations).toEqual([]);
});

test("reference data endpoint rejects unauthenticated access", async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/api/admin/author-reference-data`);
  expect(response.status()).toBe(401);
});

test("author management uses shared reference tabs and dropdown values", async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/authors/author-1", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: {} });
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { message: "Author updated successfully" } });
  });

  await page.goto("/admin/Components/author-list.html");
  await expect(page.getByRole("tab", { name: "Authors" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Departments" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Affiliations" })).toBeVisible();

  const departmentRequest = page.waitForRequest((request) => request.url().includes("/api/authors/all?") && request.url().includes("department="));
  await page.getByRole("combobox", { name: "Filter by department" }).click();
  await page.getByRole("option", { name: "College of Business Information Technology" }).click();
  expect((await departmentRequest).url()).toContain("department=College+of+Business+Information+Technology");

  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  await expect(fieldCombobox(dialog, "Department")).toBeVisible();
  await fieldCombobox(dialog, "Department").click();
  await page.getByRole("option", { name: "No department" }).click();
  await fieldCombobox(dialog, "Affiliation").click();
  await page.getByRole("option", { name: "No affiliation" }).click();
  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect.poll(() => submitted).toMatchObject({ department: null, affiliation: null });

  await page.getByRole("tab", { name: "Departments" }).click();
  await expect(page.getByText("College of Business Information Technology", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Affiliations" }).click();
  await expect(page.getByText("St. Paul University Dumaguete", { exact: true })).toBeVisible();
});

test("author edit modal preserves the exact publication name and protects unsaved changes", async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  let updateCount = 0;
  await page.route("**/api/authors/author-1", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: {} });
    updateCount += 1;
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { message: "Author updated successfully" } });
  });

  await page.goto("/admin/Components/author-list.html");
  await openAuthorEditor(page);
  const dialog = page.locator('[role="dialog"]');
  const fullName = dialog.getByLabel("Publication display name");
  await expect(dialog.getByText("Profile completeness", { exact: true })).toBeVisible();
  await fullName.fill("ANNA MARIE CATACUTAN, AUSTERO, MAEd, BGC");
  await dialog.locator("#author-edit-spudId").fill("DRAFT-123");

  await fieldCombobox(dialog, "Department").click();
  await expect(dialog).toBeVisible();
  await expect(fullName).toHaveValue("ANNA MARIE CATACUTAN, AUSTERO, MAEd, BGC");
  await expect(page.getByRole("option", { name: "College of Business Information Technology", exact: true })).toBeVisible();
  await page.getByRole("option", { name: "College of Business Information Technology", exact: true }).click();

  await fieldCombobox(dialog, "Affiliation").click();
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("option", { name: "St. Paul University Dumaguete", exact: true })).toBeVisible();
  await page.getByRole("option", { name: "St. Paul University Dumaguete", exact: true }).click();

  await page.locator(".peas-ui-dialog-overlay").click({ position: { x: 10, y: 10 } });
  await expect(dialog).toBeVisible();
  await expect(fullName).toHaveValue("ANNA MARIE CATACUTAN, AUSTERO, MAEd, BGC");

  await dialog.getByRole("button", { name: "Save author" }).click();
  await expect.poll(() => updateCount).toBe(1);
  await expect.poll(() => submitted).toMatchObject({
    full_name: "ANNA MARIE CATACUTAN, AUSTERO, MAEd, BGC",
    spud_id: "DRAFT-123",
    department: "College of Business Information Technology",
    affiliation: "St. Paul University Dumaguete",
  });
  await expect(dialog).toHaveCount(0);

  await openAuthorEditor(page);
  await dialog.getByLabel("Publication display name").fill("Draft without saving");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const discardDialog = page.getByRole("alertdialog");
  await expect(discardDialog).toContainText("Discard unsaved changes?");
  await discardDialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toHaveCount(0);

  await openAuthorEditor(page);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toHaveCount(0);
});

test("department management submits normalized reference data", async ({ page }) => {
  let created: Record<string, unknown> | undefined;
  await page.route("**/api/admin/author-reference-data/departments", async (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: {} });
    created = route.request().postDataJSON();
    return route.fulfill({ status: 200, json: { id: 2, name: "College of Nursing", code: "CON" } });
  });
  await page.goto("/admin/Components/author-list.html");
  await page.getByRole("tab", { name: "Departments" }).click();
  await page.getByRole("button", { name: "Add Department" }).click();
  const dialog = page.getByRole("dialog", { name: "Add department" });
  await dialog.getByLabel("Department name").fill("College of Nursing");
  await dialog.getByLabel("Code").fill("con");
  await dialog.getByRole("button", { name: "Save department" }).click();
  await expect.poll(() => created).toEqual({ name: "College of Nursing", code: "CON" });
});

test("an unlinked author can be permanently deleted from the action menu", async ({ page }) => {
  let deleted = false;
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: {
    count: deleted ? 0 : 1,
    authors: deleted ? [] : [{ id: "author-1", full_name: "Anna Author", profile_complete: true, worksCount: 0, newsPostsCount: 0 }],
  } }));
  await page.route("**/authors/author-1", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    deleted = true;
    return route.fulfill({ json: { deleted: { id: "author-1", fullName: "Anna Author" } } });
  });

  await page.goto("/admin/Components/author-list.html");
  await page.getByRole("button", { name: "More actions for Anna Author" }).click();
  await page.getByRole("menuitem", { name: "Delete author" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("Delete “Anna Author”?");
  await confirmation.getByRole("button", { name: "Delete author" }).click();
  await expect(page.getByText("“Anna Author” was deleted.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Anna Author" })).toHaveCount(0);
});

test("linked authors are directed to merge without issuing a delete", async ({ page }) => {
  let deleteRequests = 0;
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 1, authors: [{
    id: "author-1", full_name: "Linked Author", profile_complete: true, worksCount: 2, newsPostsCount: 1,
  }] } }));
  await page.route("**/authors/author-1", async (route) => {
    if (route.request().method() === "DELETE") deleteRequests += 1;
    return route.fulfill({ json: {} });
  });

  await page.goto("/admin/Components/author-list.html");
  await page.getByRole("button", { name: "More actions for Linked Author" }).click();
  await page.getByRole("menuitem", { name: "Delete author" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("2 linked works and 1 tagged news post");
  await confirmation.getByRole("button", { name: "Merge instead" }).click();
  await expect(page.getByRole("dialog", { name: "Merge duplicate author" })).toBeVisible();
  expect(deleteRequests).toBe(0);
});

test("a stale unlinked count keeps delete busy-safe and surfaces the server conflict", async ({ page }) => {
  let deleteRequests = 0;
  let releaseDelete: (() => void) | undefined;
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 1, authors: [{
    id: "author-1", full_name: "Linked Elsewhere", profile_complete: true, worksCount: 0, newsPostsCount: 0,
  }] } }));
  await page.route("**/authors/author-1", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    deleteRequests += 1;
    await new Promise<void>((resolve) => { releaseDelete = resolve; });
    return route.fulfill({
      status: 409,
      json: { error: "This author is still linked to repository content. Merge the profile into the correct author instead.", dependencies: { documents: 1, newsPosts: 0 } },
    });
  });

  await page.goto("/admin/Components/author-list.html");
  await page.getByRole("button", { name: "More actions for Linked Elsewhere" }).click();
  await page.getByRole("menuitem", { name: "Delete author" }).click();
  const confirmation = page.getByRole("alertdialog");
  await confirmation.getByRole("button", { name: "Delete author" }).click();
  await expect(confirmation.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  expect(deleteRequests).toBe(1);
  releaseDelete?.();
  await expect(page.getByText("This author is still linked to repository content. Merge the profile into the correct author instead.")).toBeVisible();
  await expect(confirmation).toContainText("Author is still linked");
  await expect(confirmation.getByRole("button", { name: "Merge instead" })).toBeVisible();
  await confirmation.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("heading", { name: "Linked Elsewhere" })).toBeVisible();
});

test("duplicate authors can be merged into a searched surviving profile", async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  let merged = false;
  const source = { id: "author-source", full_name: "Erven Noay, MA", department: "", affiliation: "", email: "source@example.test", profile_complete: false, worksCount: 2, newsPostsCount: 1 };
  const target = { id: "author-target", full_name: "Erven Noay", department: "College of Nursing", affiliation: "St. Paul University Dumaguete", email: "target@example.test", profile_complete: true, worksCount: 3, newsPostsCount: 0 };
  await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: merged ? 1 : 2, authors: merged ? [target] : [source, target] } }));
  await page.route("**/authors/author-source/merge", async (route) => {
    submitted = route.request().postDataJSON();
    merged = true;
    return route.fulfill({ json: {
      author: target,
      mergedSource: { id: source.id, fullName: source.full_name },
      transferred: { documents: 2, newsPosts: 1 },
    } });
  });

  await page.goto("/admin/Components/author-list.html");
  await page.getByRole("button", { name: "More actions for Erven Noay, MA" }).click();
  await page.getByRole("menuitem", { name: "Merge duplicate" }).click();
  const dialog = page.getByRole("dialog", { name: "Merge duplicate author" });
  await dialog.getByRole("searchbox", { name: "Search merge target" }).fill("Erven Noay");
  await dialog.getByRole("option", { name: /Erven Noay.*College of Nursing/ }).click();
  await expect(dialog).toContainText("1 tagged news post will be transferred");
  await dialog.getByRole("button", { name: "Merge into Erven Noay" }).click();
  await expect.poll(() => submitted).toEqual({ targetAuthorId: "author-target" });
  await expect(page.getByText("Merged “Erven Noay, MA” into “Erven Noay”.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Erven Noay, MA" })).toHaveCount(0);
});

test("reviewing a flagged duplicate shows the match and lets the administrator reverse the merge", async ({ page }, testInfo) => {
  const source = { id: "noay-unlinked", full_name: "Erven Noay", worksCount: 0, newsPostsCount: 0 };
  const candidate = { id: "noay-ma", full_name: "Erven Noay, MA", worksCount: 2, newsPostsCount: 1 };
  const unrelated = { id: "other", full_name: "Another Author", worksCount: 1, newsPostsCount: 0 };
  let request: { route: string; body: unknown } | undefined;
  await page.route("**/api/authors/all*", (route) => route.fulfill({
    json: { count: 3, authors: [unrelated, source, candidate] },
  }));
  await page.route("**/authors/*/merge", async (route) => {
    request = { route: new URL(route.request().url()).pathname, body: route.request().postDataJSON() };
    await route.fulfill({ json: { author: source } });
  });
  await page.goto("/admin/Components/author-list.html");
  await page.getByRole("button", { name: "Review possible duplicates for Erven Noay", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Merge duplicate author" });
  const keep = dialog.getByRole("region", { name: "Profile to keep", exact: true });
  const remove = dialog.getByRole("region", { name: "Profile to remove", exact: true });
  await expect(dialog.getByRole("heading", { name: "Possible matches" })).toBeVisible();
  await expect(keep).toContainText("Erven Noay, MA");
  await expect(keep).toContainText("2 works");
  await expect(remove.getByText("Erven Noay", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("option", { name: /Another Author/ })).toHaveCount(0);
  await dialog.screenshot({ path: testInfo.outputPath("suggested-duplicate.png") });
  expect(request).toBeUndefined();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Review possible duplicates for Erven Noay, MA", exact: true }).click();
  await expect(keep).toContainText("Erven Noay, MA");
  await expect(remove.getByText("Erven Noay", { exact: true })).toBeVisible();
  expect(request).toBeUndefined();
  await dialog.getByRole("button", { name: "Swap profiles" }).click();
  await expect(keep.getByText("Erven Noay", { exact: true })).toBeVisible();
  await expect(remove).toContainText("Erven Noay, MA");
  await expect(dialog).toContainText("2 linked works and 1 tagged news post will be transferred");
  expect(request).toBeUndefined();
  await dialog.getByRole("button", { name: "Merge into Erven Noay", exact: true }).click();
  await expect.poll(() => request).toEqual({ route: "/authors/noay-ma/merge", body: { targetAuthorId: "noay-unlinked" } });
});

test("author deletion and merge endpoints reject unauthenticated access", async ({ request, baseURL }) => {
  const authorId = "00000000-0000-4000-8000-000000000001";
  const deleteResponse = await request.delete(`${baseURL}/authors/${authorId}`);
  expect(deleteResponse.status()).toBe(401);
  const mergeResponse = await request.post(`${baseURL}/authors/${authorId}/merge`, {
    data: { targetAuthorId: "00000000-0000-4000-8000-000000000002" },
  });
  expect(mergeResponse.status()).toBe(401);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 640 }]) {
  test(`author merge dialog keeps profile names and actions readable at ${viewport.width}px`, async ({ page }, testInfo) => {
    const source = "Erven Noay";
    const target = "Erven Nicolás de la Cruz Noay, Master of Arts";
    await page.setViewportSize(viewport);
    await page.route("**/api/authors/all*", (route) => route.fulfill({ json: { count: 2, authors: [
      { id: "author-1", full_name: source, profile_complete: true, worksCount: 0, newsPostsCount: 0 },
      { id: "author-2", full_name: target, profile_complete: true, worksCount: 2, newsPostsCount: 0 },
    ] } }));
    await page.goto("/admin/Components/author-list.html");
    await page.getByRole("button", { name: `More actions for ${source}`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Merge duplicate" }).click();
    const dialog = page.getByRole("dialog", { name: "Merge duplicate author" });
    const option = dialog.getByRole("option", { name: new RegExp(target) });
    await expect(option).toBeVisible();
    await expect.poll(() => dialog.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    const sizes = await dialog.locator(".peas-author-initials").evaluateAll(elements =>
      elements.map(element => ({ width: element.clientWidth, height: element.clientHeight })));
    expect(sizes).toEqual([{ width: 40, height: 40 }, { width: 40, height: 40 }]);
    const body = dialog.locator(".peas-author-merge-dialog__body");
    for (const name of [body.getByText(source, { exact: true }), option.getByText(target, { exact: true })]) {
      await expect(name).toBeVisible();
      const fits = await name.evaluate(element => element.scrollWidth <= element.clientWidth + 1);
      expect(fits).toBe(true);
    }
    await option.click();
    await expect(dialog.getByRole("region", { name: "Profile to keep", exact: true })).toContainText(target);
    const warning = dialog.getByText(/This cannot be undone/);
    await warning.scrollIntoViewIfNeeded();
    await expect(warning).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: `Merge into ${target}`, exact: true })).toBeInViewport({ ratio: 1 });
    const metrics = await dialog.evaluate(element => ({
      viewport: innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      dialogOverflows: element.scrollWidth > element.clientWidth + 1,
    }));
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewport);
    expect(metrics.dialogOverflows).toBe(false);
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => (await (window as any).axe.run(document.querySelector('[role="dialog"]'))).violations.filter((item: any) => item.impact === "serious" || item.impact === "critical"));
    expect(violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath("author-merge-dialog.png") });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
}
