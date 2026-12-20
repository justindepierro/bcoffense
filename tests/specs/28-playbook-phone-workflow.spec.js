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

test("phone players use one filter button next to search", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "player", username: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");

  const panel = page.locator("#playbook.panel.active");
  const summary = panel.locator("#playerPlaybookSummary");
  const filter = panel.locator("#pbFilterToggleBtn");
  const search = panel.locator("#searchPlay");
  const cards = panel.locator("#pbCards .pb-card");
  const sheet = page.getByRole("dialog", { name: "Filter plays" });
  const visibleFilterTriggers = panel.locator(
    '#pbFilterToggleBtn, .pb-player-summary__actions [data-action="openPlayerPlaybookFilters"]',
  ).filter({ visible: true });

  await expect(cards).toHaveCount(3);
  await expect(visibleFilterTriggers).toHaveCount(1);
  await expect(filter).toHaveAttribute("aria-haspopup", "dialog");
  await expect(filter).not.toHaveAttribute("aria-controls", "pbFilterDrawer");
  await expectTouchSize(filter);
  await search.fill("Buck");
  await expect(cards).toHaveCount(1);
  await filter.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("#playerPlaybookFilterApply")).toHaveText("Show 1 play");
  await sheet.getByRole("button", { name: "Clear Filters", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(sheet.locator("#playerPlaybookFilterApply")).toHaveText("Show 3 plays");

  const run = sheet.locator('[data-filter-group="type"]').getByRole("button", { name: "Run", exact: true });
  await run.click();
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.locator("#playerPlaybookFilterApply")).toHaveText("Show 1 play");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(filter).toBeFocused();
  await expect(cards).toHaveCount(1);
  await expect(filter.locator("#pbFilterCount")).toHaveText("1");
  await summary.getByRole("button", { name: "Clear Filters", exact: true }).click();
  await expect(cards).toHaveCount(3);

  await summary.getByRole("button", { name: "Personnel", exact: true }).click();
  await expect(sheet.locator("[data-filter-group]").first()).toHaveAttribute("data-filter-group", "personnel");
  await sheet.getByRole("button", { name: "Close filters", exact: true }).click();
  await expect(sheet).toBeHidden();
  await assertNoHorizontalOverflow(page);
});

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
      top: button.getBoundingClientRect().top,
      toolsBottom: tools.bottom,
    }));
  });
  expect(cardLayout.length).toBeGreaterThanOrEqual(4);
  for (const action of cardLayout) {
    expect(action.clipped).toBe(false);
    expect(action.top).toBeGreaterThanOrEqual(action.toolsBottom);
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
  const actions = editor.locator(".pb-editor-actions button:visible");
  await expect(actions).toHaveText(["Save", "Cancel", "Opposite", "Same-As", "Delete Play"], { useInnerText: true });
  await expectTouchSize(actions, 5);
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

test("Edit Play keeps the active field and save controls above a panned keyboard", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow", "ipad-portrait", "ipad-landscape"].includes(testInfo.project.name), "Requires a touch project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.locator('#playbook [data-action="openPlayEditor"]').filter({ visible: true }).first().click();

  const editor = page.locator("#playEditorOverlay");
  const playName = editor.locator("#pe-play");
  const cancel = editor.getByRole("button", { name: "Cancel", exact: true });
  const save = editor.locator('[data-action="savePlayEditor"]');
  const secondary = editor.locator("#playEditorSaveAddOppositeBtn");
  await expect(editor).toBeVisible();
  const initialFocus = testInfo.project.name.startsWith("ipad-")
    ? editor.locator("#playEditorBody :is(input, select, textarea)").first()
    : editor.locator("#playEditorTitle");
  await expect(initialFocus).toBeFocused();
  await expect(secondary).toBeVisible();
  await playName.focus();
  await page.evaluate(() => {
    Object.defineProperties(window.visualViewport, {
      height: { configurable: true, value: 280 },
      offsetTop: { configurable: true, value: 104 },
    });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(() => playName.evaluate((element) => {
    const layer = element.closest("#playEditorOverlay");
    const { top, bottom } = layer.getBoundingClientRect();
    const scrollport = layer.querySelector("#playEditorBody").getBoundingClientRect();
    const activeField = element.getBoundingClientRect();
    const actions = layer.querySelector(".pb-editor-actions").getBoundingClientRect();
    return {
      top, bottom,
      fieldFits: activeField.top >= scrollport.top && activeField.bottom <= scrollport.bottom,
      actionsFit: actions.top >= scrollport.bottom - 1 && actions.bottom <= bottom + 1,
    };
  })).toEqual({ top: 104, bottom: 384, fieldFits: true, actionsFit: true });
  expect((await editor.locator("#playEditorBody").boundingBox()).height).toBeGreaterThanOrEqual(128);
  await expect(playName).toBeFocused();
  await expect(playName).toHaveAttribute("autocomplete", "off");
  await expect(secondary).toBeHidden();
  await expect.poll(async () => Math.min((await save.boundingBox())?.height || 0, (await cancel.boundingBox())?.height || 0))
    .toBeGreaterThanOrEqual(TAP_MIN);
  await expectTouchSize(save);
  await expectTouchSize(cancel);

  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport, "height");
    Reflect.deleteProperty(window.visualViewport, "offsetTop");
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(secondary).toBeVisible();
  await cancel.click();
  await expect(editor).toBeHidden();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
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

test("phone sort presets and collections remain usable inside filters", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.locator("#pbFilterToggleBtn").click();
  const drawer = page.locator("#pbFilterDrawer");
  await expectTouchSize(drawer.locator(".pb-sort-dir, .pb-sort-preset-row button"), 5);
  await drawer.locator("#pbSortPrimary").selectOption("formation");
  await drawer.locator("#pbSortPrimaryDir").click();
  await drawer.locator('[data-action="pbSaveSortPreset"]').click();
  let prompt = page.getByRole("dialog", { name: "Save Sort Preset" });
  await expect(prompt).toBeVisible();
  await prompt.locator("input").fill("Mobile sort");
  await prompt.getByRole("button", { name: "OK" }).click();
  await expect(drawer.locator("#pbSortPresetSelect")).toContainText("Mobile sort");
  await drawer.locator("#pbSortPrimary").selectOption("type");
  await drawer.locator('[data-action="pbLoadSortPreset"]').click();
  await expect(drawer.locator("#pbSortPrimary")).toHaveValue("formation");
  await expect(drawer.locator("#pbSortPrimaryDir")).toHaveAttribute("aria-label", /descending/i);

  await drawer.locator('[data-action="savePlayCollection"]').click();
  prompt = page.getByRole("dialog", { name: "Save Collection" });
  await expect(prompt).toBeVisible();
  await prompt.locator("input").fill("A very long mobile collection name for the playbook");
  await prompt.getByRole("button", { name: "Save" }).click();
  await drawer.locator('[data-action="toggleCollectionsPanel"]').click();
  const collections = page.locator("#pbCollectionsPanel");
  await expect(collections).toHaveClass(/open/);
  await expect(collections).toHaveAttribute("data-layer-open", "true");
  await expect(collections.locator(".pb-drawer-close")).toBeFocused();
  await expectTouchSize(collections.locator(".pb-coll-btn"), 4);
  expect(await collections.locator(".pb-drawer-body").evaluate((body) => body.scrollWidth <= body.clientWidth)).toBe(true);
  await expect(collections.locator(".pb-coll-name")).toHaveText("A very long mobile collection name for the playbook");
  expect(await collections.locator(".pb-coll-name").evaluate((name) =>
    name.scrollHeight <= name.clientHeight && getComputedStyle(name).whiteSpace === "normal",
  )).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(collections.getByRole("button", { name: /^Delete collection/ })).toBeFocused();
  await collections.getByRole("button", { name: /^Load collection/ }).click();
  await collections.getByRole("button", { name: /^Delete collection/ }).click();
  const confirm = page.getByRole("dialog", { name: "Delete Collection" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(collections.locator(".pb-coll-card")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(collections).not.toHaveClass(/open/);
  await expect(drawer.locator("#pbCollectionsTrigger")).toBeFocused();
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await drawer.locator("#pbCollectionsTrigger").click();
  await collections.getByRole("button", { name: /^Delete collection/ }).click();
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(collections.locator(".pb-collection-empty")).toBeVisible();
  await collections.locator(".pb-drawer-close").click();
  await drawer.locator(".pb-filter-drawer-close").click();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("phone collections reconcile their layer when the viewport changes", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(testInfo.project.name !== "phone-narrow", "Requires the resizable narrow-phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.locator("#pbFilterToggleBtn").click();
  await page.locator("#pbCollectionsTrigger").click();
  const panel = page.locator("#pbCollectionsPanel");
  await expect(panel).toHaveAttribute("data-layer-open", "true");
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  await expect(panel).toHaveAttribute("data-layer-open", "true");
  await expect(panel).toHaveClass(/open/);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await page.keyboard.press("Escape");
  await expect(panel).not.toHaveClass(/open/);
  await page.locator("#pbFilterDrawer .pb-filter-drawer-close").click();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("phone shortcuts dialog traps focus and returns to Actions", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.locator("#pbActionSheetToggle").click();
  await page.locator('#pbActionSheet [data-action="showKeyboardShortcuts"]').click();
  const shortcuts = page.locator("#shortcutsModal");
  await expect(shortcuts).toBeVisible();
  await expect(shortcuts).toHaveAttribute("data-layer-escape", "managed");
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  const close = shortcuts.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();
  await expectTouchSize(close);
  await expect(shortcuts).toContainText("Double-click");
  await expect(shortcuts).toContainText("Edit play");
  const content = shortcuts.locator(".shortcuts-modal");
  expect(await content.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shortcuts).not.toBeVisible();
  await expect(page.locator("#pbActionSheetToggle")).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  await page.locator("#pbFilterToggleBtn").click();
  await page.keyboard.press("?");
  await expect(shortcuts).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shortcuts).not.toBeVisible();
  await expect(page.locator("#pbFilterDrawer")).toHaveAttribute("aria-hidden", "false");
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  await page.locator("#pbActionSheetToggle").click();
  await page.locator('#pbActionSheet [data-action="showKeyboardShortcuts"]').click();
  await shortcuts.click({ position: { x: 2, y: 2 } });
  await expect(shortcuts).not.toBeVisible();
  await expect(shortcuts).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator("#pbActionSheetToggle")).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("phone analytics reports keep their close controls reachable", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Requires a phone project.");

  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const surfaces = [
    ["openPlaybookBalanceReport", "playbookBalanceOverlay"],
    ["openPlaybookSituationCoverage", "playbookSituationOverlay"],
    ["openPlaybookTouchReport", "playbookTouchOverlay"],
    ["openPlaybookClassificationAudit", "playbookClassificationOverlay"],
    ["openPlaybookConstraintMap", "playbookConstraintOverlay"],
    ["openPlaybookIdentityAlignment", "playbookIdentityOverlay"],
  ];
  for (const [action, id] of surfaces) {
    await page.locator("#pbActionSheetToggle").click();
    await page.locator(`#pbActionSheet [data-action="${action}"]`).click();
    const overlay = page.locator(`#${id}`);
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute("data-layer-escape", "managed");
    const close = overlay.locator(".modal-close");
    await expectTouchSize(close);
    await expectTouchSize(overlay.locator(".custom-modal-actions button"), 1);
    const body = overlay.locator(".pb-balance-body");
    expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect((await body.boundingBox()).height).toBeGreaterThanOrEqual(100);
    await overlay.getByRole("button", { name: "Done" }).click();
    await expect(overlay).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  }
});

const landscapePhones = [[568, 320], [667, 375], [844, 390], [932, 430]];

async function expectReadableActions(actions) {
  await expectTouchSize(actions);
  expect(await actions.evaluateAll((buttons) => buttons.every((button) => {
    const box = button.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && button.scrollWidth <= button.clientWidth + 1;
  }))).toBe(true);
}

test("phone staff keep play cards and usable editor fields after rotation", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["iphone", "webkit-iphone", "phone-narrow"].includes(testInfo.project.name));
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const editor = page.locator("#playEditorOverlay");
  const first = page.locator("#pbCards .pb-card").first();
  for (const [width, height] of landscapePhones) {
    await page.setViewportSize({ width, height });
    await expect(first).toBeVisible();
    await expect(page.locator("#playbookTable")).toBeHidden();
    await expectReadableActions(first.locator(".pb-card-actions button"));
    await page.locator("#pbFilterToggleBtn").tap();
    await expect(page.locator("#quickTools")).toBeHidden();
    await expectTouchSize(page.locator("#pbFilterDrawer select"), 4);
    await page.locator(".pb-filter-drawer-close").tap();
    await first.locator(".pb-card-action--edit").tap();
    await expect(editor).toBeVisible();
    await expect.poll(async () => (await editor.locator("#playEditorBody").boundingBox())?.height).toBeGreaterThan(140);
    await expect.poll(async () => (await editor.locator("#playEditorNext").boundingBox())?.width).toBeGreaterThanOrEqual(TAP_MIN);
    await expectTouchSize(editor.locator(".pb-editor-nav"), 2);
    await expectTouchSize(editor.locator("#pe-type"));
    await expectReadableActions(editor.locator(".pb-editor-actions button:visible"));
    await editor.locator("#playEditorNext").tap();
    await expect(editor.locator("#playEditorPos")).toHaveText("2 / 3");
    await editor.locator("#pe-play").tap();
    await expect(editor.locator("#pe-play")).toBeFocused();
    await editor.getByRole("button", { name: "Cancel" }).tap();
    await expect(editor).toBeHidden();
    await assertNoHorizontalOverflow(page);
  }
});

test("phone player study actions and filters fit narrow and landscape screens", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["iphone", "webkit-iphone", "phone-narrow"].includes(testInfo.project.name));
  await login(page, { role: "player", username: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  for (const [width, height] of [[320, 568], ...landscapePhones]) {
    await page.setViewportSize({ width, height });
    await expectReadableActions(page.locator("#pbCards .pb-card").first().locator(".pb-card-actions button"));
    await expectTouchSize(page.locator("#playerPlaybookSummary button:visible"), 3);
    await expect(page.locator(".pb-card-media__state.sr-only").first()).toHaveCSS("position", "absolute");
    await page.locator("#pbFilterToggleBtn").tap();
    const sheet = page.getByRole("dialog", { name: "Filter plays" });
    await expect(sheet).toBeVisible();
    await expectTouchSize(sheet.locator(".pb-player-filter-option"), 3);
    await expect.poll(async () => (await sheet.locator(".pb-player-filter-body").boundingBox())?.height).toBeGreaterThan(120);
    await expectReadableActions(sheet.locator(".pb-player-filter-footer button"));
    await sheet.getByRole("button", { name: "Close filters" }).tap();
    await expect(sheet).toBeHidden();
  }
});

test("phone players can distinguish an empty release from a search with no matches", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["webkit-iphone", "phone-narrow"].includes(testInfo.project.name),
    "Requires a local phone fixture.");
  await login(page, { role: "player", username: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const book = page.locator("#playbook");
  const search = book.locator("#searchPlay");
  const view = book.getByRole("button", { name: "View Plays", exact: true });
  const clear = book.getByRole("button", { name: "Clear Filters", exact: true });
  const setPlays = (rows) => page.evaluate((rows) => {
    plays = rows;
    invalidateFilterCache();
    filterPlays();
  }, rows);
  const original = await page.evaluate(() => plays);
  await expect(view).toBeVisible();
  for (const rows of [[], original.map(play => ({ ...play, playerHidden: true }))]) {
    await setPlays(rows);
    await expect(book.getByText("No plays available yet")).toBeVisible();
    await expect(book.getByText(/when your team shares them/)).toBeVisible();
    await expect(book.locator("#playerPlaybookSummary button:visible")).toHaveCount(1);
    await expect(book.locator("#pbFilterToggleBtn")).toBeHidden();
    await expect(search).toBeHidden();
    await expect(book.locator("#pbEmptyState")).toBeHidden();
    await expect(book.locator('[data-action="openSelectedPlaybookPresentation"]:visible')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  }
  await setPlays(original);
  await search.fill("unmatched play");
  await expect(book.getByText("No plays match your filters.")).toBeVisible();
  await expect(view).toBeHidden();
  await expect(book.locator("#pbFilterToggleBtn")).toBeVisible();
  await expectTouchSize(clear);
  await clear.tap();
  await expect(search).toHaveValue("");
  await expect(view).toBeVisible();
  await search.fill("Buck");
  await expect(book.locator("#pbCards .pb-card")).toHaveCount(1);
  await view.tap();
  await expect(page.locator("#playPresentationTitle")).toContainText(/Buck/i);
});
