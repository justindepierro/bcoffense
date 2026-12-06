// @ts-check
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

const TAP_MIN = 43.99;

async function expectTouchSize(locator, minimum = 1) {
  const boxes = await locator.evaluateAll((elements) => elements
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width && box.height)
    .map((box) => ({ width: box.width, height: box.height })));
  expect(boxes.length).toBeGreaterThanOrEqual(minimum);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(TAP_MIN);
    expect(box.height).toBeGreaterThanOrEqual(TAP_MIN);
  }
}

test("phone staff can search, filter, and edit without obscured controls", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const cards = page.locator("#pbCards .pb-card");
  await expect(cards).toHaveCount(3);

  const search = page.locator("#searchPlay");
  await search.fill("Buck");
  await expect(cards).toHaveCount(1);
  await search.fill("");
  await expect(cards).toHaveCount(3);

  const cardLayout = await page.locator("#pbCards .pb-card-actions--staff").first().evaluate((row) => {
    const tools = document.querySelector(".quick-tools-actions").getBoundingClientRect();
    return [...row.querySelectorAll("button")].map((button) => ({
      clipped: button.scrollWidth > button.clientWidth,
      right: button.getBoundingClientRect().right,
      toolsLeft: tools.left,
    }));
  });
  expect(cardLayout.length).toBeGreaterThanOrEqual(4);
  for (const action of cardLayout) {
    expect(action.clipped).toBe(false);
    expect(action.right).toBeLessThanOrEqual(action.toolsLeft + 1);
  }
  await expectTouchSize(page.locator("#pbCards .pb-card-actions--staff").first().locator("button"), 4);

  const drawer = page.locator("#pbFilterDrawer");
  await page.locator("#pbFilterToggleBtn").click();
  await page.locator("#pbMoreToggle").click();
  await expect(drawer.locator("#filterFormation")).toBeVisible();
  await expectTouchSize(drawer.locator("select"), 10);
  await drawer.locator("#filterFormation").selectOption("Trips");
  await drawer.locator(".pb-filter-drawer-close").click();
  await expect(cards).toHaveCount(2);
  await page.locator("#pbFilterToggleBtn").click();
  await drawer.locator("#filterFormation").selectOption("");
  await drawer.locator(".pb-filter-drawer-close").click();
  await expect(cards).toHaveCount(3);

  await page.locator("#pbActionSheetToggle").click();
  await expect(page.locator("#pbActionSheet")).toBeVisible();
  await page.locator("#pbActionSheet").getByRole("button", { name: "Close actions" }).click();
  await expect(page.locator("#pbActionSheetToggle")).toHaveAttribute("aria-expanded", "false");

  await page.locator(".pb-card-action--edit").first().click();
  const editor = page.locator("#playEditorOverlay");
  await expect(editor).toBeVisible();
  await expect.poll(async () => (await editor.locator(".pb-editor-nav").first().boundingBox())?.width).toBeGreaterThanOrEqual(TAP_MIN);
  await expectTouchSize(editor.locator(".pb-editor-nav"), 2);
  await expectTouchSize(editor.locator(".pb-personnel-variant-choice"));
  await expectTouchSize(editor.locator(".pb-editor-field select, .team-package-slot select"), 5);
  await expectTouchSize(editor.locator(".pb-editor-actions button:visible"), 6);
  if (testInfo.project.name === "phone-narrow") {
    expect((await editor.locator(".pb-editor-body").boundingBox()).height).toBeGreaterThanOrEqual(210);
  }

  const responsibilities = editor.getByRole("button", { name: /Player Responsibilities/ });
  await expectTouchSize(responsibilities);
  await responsibilities.focus();
  await page.keyboard.press("Enter");
  await expect(responsibilities).toHaveAttribute("aria-expanded", "true");
  await expect(editor.locator(".pb-resp-body")).toBeVisible();
  await responsibilities.press("Space");
  await expect(responsibilities).toHaveAttribute("aria-expanded", "false");

  await editor.locator("#pe-play").fill("Buck Sweep Mobile");
  await editor.getByRole("button", { name: /Save$/, exact: false }).first().click();
  await expect(editor).not.toBeVisible();
  await expect(cards.first()).toContainText("Buck Sweep Mobile");
  await page.locator(".pb-card-action--edit").first().click();
  await expect(editor.locator("#pe-play")).toHaveValue("Buck Sweep Mobile");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).not.toBeVisible();

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await expect(cards.first()).toBeVisible();
  await assertNoHorizontalOverflow(page);
});

test("phone cleanup and report dialogs keep controls readable and reachable", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const sheet = page.locator("#pbActionSheet");
  async function openAction(action, overlay) {
    await page.locator("#pbActionSheetToggle").click();
    await sheet.locator(`[data-action="${action}"]`).click();
    await expect(overlay).toBeVisible();
    await page.waitForTimeout(300);
  }

  const health = page.locator("#playbookDataHealthOverlay");
  await openAction("openPlaybookDataHealth", health);
  const links = health.locator(".pb-health-play-link");
  await expectTouchSize(links);
  expect(await links.first().evaluate((element) => {
    const style = getComputedStyle(element);
    return style.whiteSpace;
  })).toBe("normal");
  await health.locator(".modal-close").click();
  await expect(health).toHaveCount(0);

  const category = page.locator("#playbookCatCleanupOverlay");
  await openAction("openPlaybookCategoryCleanup", category);
  await expectTouchSize(category.locator("#catCleanupSelect, .cat-cleanup-search-clear, .cat-cleanup-pill"), 5);
  expect(await category.locator(".cat-cleanup-body").evaluate((body) => body.scrollWidth <= body.clientWidth)).toBe(true);
  await category.locator("#catCleanupSearch").fill("Buck");
  await expect(category.locator("#catCleanupList")).toContainText("Buck Sweep");
  await category.locator(".cat-cleanup-search-clear").click();
  await expect(category.locator("#catCleanupSearch")).toHaveValue("");
  await category.locator(".modal-close").click();
  await expect(category).toHaveCount(0);

  const cleanup = page.locator("#playbookSanitizeOverlay");
  await openAction("openPlaybookSanitize", cleanup);
  await expectTouchSize(cleanup.locator(".pb-sanitize-close-btn, .pb-sanitize-field-picker, .pb-sanitize-toggle"), 4);
  await cleanup.locator("#playbookSanitizeField").selectOption("formation");
  await expect(cleanup.locator("#playbookSanitizeField")).toHaveValue("formation");
  await cleanup.locator("#playbookSanitizeHideToggle").uncheck();
  const cleanupList = cleanup.locator("#playbookSanitizeBody");
  expect((await cleanupList.boundingBox()).height).toBeGreaterThanOrEqual(80);
  expect(await cleanup.locator(".pb-sanitize-modal").evaluate((modal) => modal.scrollWidth <= modal.clientWidth)).toBe(true);
  const cleanupEdit = cleanup.locator(".pb-sanitize-edit-btn").first();
  await expectTouchSize(cleanupEdit);
  await cleanupEdit.click();
  const nestedEditor = page.locator("#playEditorOverlay");
  await expect(nestedEditor).toBeVisible();
  await expect(cleanup).not.toBeVisible();
  await nestedEditor.getByRole("button", { name: "Cancel" }).click();
  await expect(cleanup).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await expect(cleanupEdit).toBeFocused();
  await cleanup.locator(".pb-sanitize-close-btn").click();
  await expect(cleanup).not.toBeVisible();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  await expect(page.locator("#pbActionSheetToggle")).toBeFocused();

  const responsibilities = page.locator("#playbookRespCleanupOverlay");
  await openAction("openPlaybookResponsibilitiesCleanup", responsibilities);
  await expectTouchSize(responsibilities.locator("#rcScope"));
  await responsibilities.locator("#rcScope").selectOption("all");
  await expect(responsibilities.locator("#rcScope")).toHaveValue("all");
  await responsibilities.locator(".modal-close").click();
  await expect(responsibilities).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
});

test("phone filter and print controls stay tappable above navigation", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.locator("#pbFilterToggleBtn").click();
  await expect(page.locator("#mobilePrimaryNav")).toBeHidden();
  await expect(page.locator("#quickTools")).toBeHidden();
  await page.locator("#pbPrintOptionsTrigger").click();

  const print = page.locator("#pbPrintPanel");
  await expect(print).toHaveClass(/open/);
  await expect.poll(async () => (await print.locator(".pb-drawer-close").boundingBox())?.width).toBeGreaterThanOrEqual(TAP_MIN);
  await expectTouchSize(print.locator(".pb-drawer-close, .pb-print-options-grid label, .pb-print-actions button"), 17);
  await expectTouchSize(print.locator(".sort-criteria-item select, .sort-criteria-item button"), 4);
  await print.getByRole("button", { name: /Add Field/ }).click();
  await expect(print.locator(".sort-criteria-item")).toHaveCount(2);
  await print.getByRole("combobox", { name: "Sort field 1" }).selectOption("type");
  await print.getByRole("button", { name: "Ascending (A→Z)" }).first().click();
  await expect(print.getByRole("button", { name: "Descending (Z→A)" })).toBeVisible();
  await print.getByRole("button", { name: "Remove sort field 2" }).click();
  await expect(print.locator(".sort-criteria-item")).toHaveCount(1);
  await print.getByRole("button", { name: "All", exact: true }).click();
  await expect(print.locator("#pbShowEmoji")).toBeChecked();
  await print.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(print.locator("#pbShowEmoji")).not.toBeChecked();
  await print.locator(".pb-drawer-close").click();
  await expect(print).not.toHaveClass(/open/);
  await page.locator("#pbFilterDrawer .pb-filter-drawer-close").click();
  await expect(page.locator("#mobilePrimaryNav")).toBeVisible();
  await expect(page.locator("#quickTools")).toBeVisible();
  await assertNoHorizontalOverflow(page);
});
