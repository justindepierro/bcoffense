const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const landing = (page) => page.locator("#wbTypeChoice");
const grid = (page) => page.locator("#wristbandGrid");
const cell = (page, index) => grid(page).locator(`[data-cell-idx="${index}"]`);
const tab = (page, name) => page.getByRole("tablist", { name: "Wristband cards" }).getByRole("tab", { name });
const actions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible');
const printPreview = (page) => page.locator("#wbPrintPreviewOverlay");
const canvas = (page) => page.locator("#wbPrintPreviewCanvas");
const zoom = (page, level) => page.getByRole("group", { name: "Preview scale", exact: true }).getByRole("button", { name: level, exact: true });
const fullscreen = (page) => page.locator('#wristband [data-action="toggleWristbandFullscreen"]');

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop Wristband workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
});

async function openAction(page, name) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).press("Enter");
}

async function seedCards(page) {
  await page.evaluate(() => {
    const makeCall = (id, play, extra = {}) => ({ id, play, formation: "Trips", personnel: "11", type: "Run", ...extra });
    const opening = createEmptyWristbandCardData();
    const closing = createEmptyWristbandCardData();
    opening[0] = makeCall("navigation-opening", "Opening Sweep", { respQ: "Read first" });
    closing[0] = makeCall("navigation-closing", "Closing Power", { respQ: "Read closing", respF: "Lead closing" });
    closing[1] = makeCall("navigation-middle", "Closing Detour", { respF: "Read inside" });
    if (closing.length === 60) {
      closing[57] = makeCall("navigation-late-left", "Closing Late Left");
      closing[59] = makeCall("navigation-tail", "Closing Tail Call");
    }
    wristbandCards = [
      { id: "navigation-opening-card", name: "Opening", data: opening },
      { id: "navigation-closing-card", name: "Closing", data: closing },
      { id: "navigation-empty-card", name: "Empty", data: createEmptyWristbandCardData() },
    ];
    currentCardIndex = 0;
    cellCustomizations = {};
    refreshWristbandCardView();
  });
}

async function saveAndReload(page, name) {
  await page.getByTestId("save-wristband").press("Enter");
  const save = page.getByRole("dialog", { name: "Save Wristband As", exact: true });
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(save).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "wristband");
  const landingLibrary = page.locator('#wristband [data-action="openSavedWristbandManager"]:visible');
  if (await landingLibrary.isVisible()) await landingLibrary.press("Enter");
  else await openAction(page, "Load");
  const library = page.locator("#wbSavedManagerOverlay");
  await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
}

async function openPrint(page) {
  await openAction(page, "Print");
  await expect(printPreview(page)).toBeVisible();
}

async function closePrint(page) {
  await printPreview(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(printPreview(page)).toBeHidden();
}

test("Clear library selection clears hidden choices and keeps the saved cards", async ({ page }, testInfo) => {
  await landing(page).locator('[data-action="startClassicWristband"][data-arg="2"]').press("Enter");
  await seedCards(page);
  const name = "Wristband selection audit";
  await saveAndReload(page, name);

  const snapshot = () => page.evaluate((savedName) => ({
    current: getWristbandState(),
    saved: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []).find((record) => record.title === savedName),
  }), name);
  const before = await snapshot();
  expect(before.saved.cards.map(({ data }) => data.filter(Boolean).map(({ play }) => play))).toEqual([
    ["Opening Sweep"], ["Closing Power", "Closing Detour"], [],
  ]);

  const library = page.getByRole("region", { name: "Wristband play library" });
  const selectMode = library.getByRole("button", { name: "Select", exact: true });
  await selectMode.press("Enter");
  const search = library.getByRole("textbox", { name: "Search available plays" });
  const buck = library.getByRole("checkbox", { name: "Select Buck Sweep", exact: true });
  const verts = library.getByRole("checkbox", { name: "Select Four Verts", exact: true });
  const clear = library.getByRole("button", { name: "Clear", exact: true });
  await buck.press("Space");
  await search.fill("Four Verts");
  await expect(buck).toHaveCount(0);
  await verts.press("Space");
  await expect(verts).toBeChecked();
  await expect(library.getByRole("button", { name: "Add selected (2)" })).toBeEnabled();

  await clear.press("Enter");
  await expect(verts).not.toBeChecked();
  await expect(library.getByRole("button", { name: "Add selected (0)" })).toBeDisabled();
  await expect(clear).toBeDisabled();
  const focusRestored = await library.getByRole("button", { name: "Select all 1", exact: true })
    .evaluate((button) => button === document.activeElement);
  await page.screenshot({ path: testInfo.outputPath("wristband-library-clear.png"), animations: "disabled", scale: "css" });
  await search.fill("");
  await expect(buck).not.toBeChecked();
  await expect(verts).not.toBeChecked();
  expect(await snapshot()).toEqual(before);
  expect(focusRestored, "Clear returns focus to the remaining selection action").toBe(true);

  await buck.press("Space");
  await search.fill("No matching fixture call");
  await expect(buck).toHaveCount(0);
  await expect(library.getByRole("button", { name: "Select all 0", exact: true })).toBeDisabled();
  await clear.press("Enter");
  await expect(clear).toBeDisabled();
  await expect(selectMode).toBeFocused();
  await search.fill("");
  await expect(buck).not.toBeChecked();
  expect(await snapshot()).toEqual(before);
});

test("a desktop-collapsed Library can still open below the phone breakpoint", async ({ page }, testInfo) => {
  await landing(page).locator('[data-action="startClassicWristband"][data-arg="2"]').press("Enter");
  await seedCards(page);
  await tab(page, /^Closing/).press("Enter");
  const library = page.locator("#wbLibraryPane");
  const search = library.getByRole("textbox", { name: "Search available plays" });
  const railToggle = page.locator("#wbLibraryRailToggle");
  await search.fill("Four Verts");
  await expect(library.locator(".wb-library-row")).toHaveCount(1);
  await railToggle.press("Enter");
  await expect(library).toBeHidden();

  await page.setViewportSize({ width: 550, height: 850 });
  const views = page.getByRole("group", { name: "Wristband mobile view" });
  const mobileLibrary = views.getByRole("button", { name: "Library", exact: true });
  const mobileBuilder = views.getByRole("button", { name: "Builder", exact: true });
  await expect(mobileBuilder).toHaveAttribute("aria-pressed", "true");
  await mobileLibrary.press("Enter");
  await expect(mobileLibrary).toHaveAttribute("aria-pressed", "true");
  await expect(grid(page)).toBeHidden();
  await expect(library).toBeVisible({ timeout: 3000 });
  await expect(library).toHaveAttribute("aria-hidden", "false");
  await expect(search).toHaveValue("Four Verts");
  await expect(library.getByRole("button", { name: "Add Four Verts to next empty cell", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("wristband-library-after-resize.png"), animations: "disabled", scale: "css" });
  await mobileBuilder.press("Enter");
  await expect(library).toBeHidden();
  await expect(library).toHaveAttribute("aria-hidden", "true");
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toContainText("Closing Power");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(views).toBeHidden();
  await expect(library).toBeHidden();
  await expect(railToggle).toHaveAttribute("aria-expanded", "false");
  await railToggle.press("Enter");
  await expect(search).toHaveValue("Four Verts");
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
});

test("Three-column Classic and Player preserve the active card, exact calls, and default preview", async ({ page }, testInfo) => {
  await expect(zoom(page, "Fit")).toBeHidden();
  await landing(page).getByRole("button", { name: /3-Column Wristband/ }).press("Enter");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(60);
  await seedCards(page);
  await tab(page, /^Closing/).press("Enter");
  await expect(cell(page, 1)).toHaveAccessibleName(/B31.*Closing Detour/);
  await expect(cell(page, 57)).toHaveAccessibleName(/B30.*Closing Late Left/);
  await expect(cell(page, 59)).toHaveAccessibleName(/B70.*Closing Tail Call/);
  await zoom(page, "75%").press("Enter");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 720, cardHeight: 302 });

  await openPrint(page);
  await expect(printPreview(page).locator('.wb-print-card-choice[value="1"]')).toBeChecked();
  await expect(printPreview(page).locator('.wb-print-card-choice[value="0"]')).not.toBeChecked();
  await expect(canvas(page)).toContainText("Closing Tail Call");
  await closePrint(page);

  const switchConfirm = page.getByRole("dialog", { name: "Switch to Player Format?", exact: true });
  await openAction(page, "Switch Format");
  await expect(switchConfirm).toContainText(/2 plays.*remain safely saved/);
  await expect(switchConfirm).toContainText("reading each Classic row from left to right");
  await switchConfirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(switchConfirm).toBeHidden();
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 59)).toContainText("Closing Tail Call");

  await openAction(page, "Switch Format");
  await switchConfirm.getByRole("button", { name: "Switch Format", exact: true }).press("Enter");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(20);
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 1)).toHaveAccessibleName(/B12.*Closing Detour/);
  await expect(cell(page, 57)).toHaveCount(0);
  await expect(zoom(page, "75%")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 504, cardHeight: 302 });
  await page.locator("#pcPosSelect").selectOption("respF");
  await expect(page.getByRole("textbox", { name: "Assignment for wristband number B11" })).toHaveValue("Lead closing");
  await openPrint(page);
  await expect(printPreview(page).locator('.wb-print-card-choice[value="1"]')).toBeChecked();
  await expect(canvas(page)).toContainText("Closing Power");
  await expect(canvas(page)).toContainText("Lead closing");
  await expect(canvas(page)).not.toContainText("Closing Tail Call");
  const positions = printPreview(page).getByRole("group", { name: "Positions", exact: true });
  await positions.getByRole("checkbox", { name: "F", exact: true }).uncheck();
  await expect(canvas(page)).toContainText("Read closing");
  await expect(canvas(page)).not.toContainText("Lead closing");
  await closePrint(page);

  await tab(page, /^Empty/).press("Enter");
  await openPrint(page);
  await expect(printPreview(page).locator('.wb-print-card-choice[value="0"]')).toBeChecked();
  await expect(printPreview(page).locator('.wb-print-card-choice[value="2"]')).toBeDisabled();
  await expect(canvas(page)).toContainText("Opening Sweep");
  await closePrint(page);
  await expect(tab(page, /^Empty/)).toHaveAttribute("aria-selected", "true");
  await tab(page, /^Closing/).press("Enter");

  await saveAndReload(page, "Closing format round-trip");
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(20);
  await openAction(page, "Switch Format");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(60);
  await expect(cell(page, 59)).toHaveAccessibleName(/B70.*Closing Tail Call/);

  await tab(page, /^Empty/).press("Enter");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(60);
  await openPrint(page);
  await expect(printPreview(page).locator('.wb-print-card-choice[value="2"]')).toBeDisabled();
  await expect(printPreview(page).locator('.wb-print-card-choice[value="0"]')).toBeChecked();
  await expect(canvas(page)).toContainText("Opening Sweep");
  await expect(page.locator("#wbPrintCardHelp")).toContainText(/first card with plays/);
  await page.screenshot({ path: testInfo.outputPath("empty-active-card-preview.png"), animations: "disabled", scale: "css" });
  await closePrint(page);
  await expect(tab(page, /^Empty/)).toHaveAttribute("aria-selected", "true");
});

async function zoomGeometry(page) {
  return page.locator("#wbCardViewport").evaluate((viewport) => {
    const card = viewport.querySelector("#wristbandCard");
    const rect = card.getBoundingClientRect();
    return {
      cardWidth: Math.round(rect.width),
      cardHeight: Math.round(rect.height),
      width: viewport.clientWidth,
      overflow: viewport.scrollWidth - viewport.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

test("Classic zoom fits or keeps its measured desktop size through library and window resizing", async ({ page }, testInfo) => {
  await landing(page).getByRole("button", { name: /Classic Wristband/ }).press("Enter");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(40);
  await expect(zoom(page, "Fit")).toHaveAttribute("aria-pressed", "true");
  await openAction(page, "Print");
  await expect(page.locator(".toast")).toContainText("No plays on the wristband to print.");
  await expect(printPreview(page)).toBeHidden();
  await seedCards(page);

  await zoom(page, "100%").press("Enter");
  await expect(zoom(page, "100%")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 672, cardHeight: 403 });
  await zoom(page, "75%").press("Enter");
  await expect(zoom(page, "75%")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 504, cardHeight: 302 });

  await page.setViewportSize({ width: 920, height: 650 });
  await zoom(page, "Fit").press("Enter");
  await expect.poll(async () => (await zoomGeometry(page)).cardWidth).toBeLessThan(672);
  await expect.poll(async () => (await zoomGeometry(page)).overflow).toBe(0);
  await zoom(page, "100%").press("Enter");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 672, cardHeight: 403, pageOverflow: 0 });
  await expect.poll(async () => (await zoomGeometry(page)).overflow).toBeGreaterThan(0);
  await expect(page.locator(".toast", { hasText: "Preview zoom set to 100%" })).toBeHidden();
  await cell(page, 12).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("zoom-100-narrow-window.png"), animations: "disabled", scale: "css" });
  await page.locator("#wbLibraryRailToggle").press("Enter");
  await expect.poll(async () => (await zoomGeometry(page)).overflow).toBe(0);
  await expect.poll(async () => (await zoomGeometry(page)).cardWidth).toBe(672);
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(zoom(page, "100%")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 672, cardHeight: 403, overflow: 0 });
  await zoom(page, "75%").press("Enter");
  await expect.poll(() => zoomGeometry(page)).toMatchObject({ cardWidth: 504, cardHeight: 302, overflow: 0 });
});

test("Player fullscreen control reports its state and preserves card and zoom on exit", async ({ page }, testInfo) => {
  await landing(page).getByRole("button", { name: /Player Wristband/ }).press("Enter");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(20);
  await seedCards(page);
  await tab(page, /^Closing/).press("Enter");
  await zoom(page, "75%").press("Enter");
  await fullscreen(page).click();
  await expect(fullscreen(page)).toHaveAttribute("aria-pressed", "true", { timeout: 3500 });
  await expect(fullscreen(page)).toHaveAccessibleName(/Exit.*full screen/i);
  testInfo.annotations.push({ type: "fullscreen", description: await page.evaluate(() => document.fullscreenElement ? "native" : "in-app fallback") });
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toContainText("Closing Power");
  await cell(page, 0).click();
  const editor = page.locator("#cellPopupOverlay");
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "Cancel", exact: true }).click({ timeout: 3500 });
  await expect(editor).toBeHidden();
  await fullscreen(page).click();
  await expect(fullscreen(page)).toHaveAttribute("aria-pressed", "false");
  await expect(fullscreen(page)).toBeFocused();
  await expect(zoom(page, "75%")).toHaveAttribute("aria-pressed", "true");
  await expect(tab(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
});

test("A rejected fullscreen request expands the builder in-app and Escape restores focus", async ({ page }, testInfo) => {
  await landing(page).getByRole("button", { name: /Player Wristband/ }).press("Enter");
  const builder = page.locator("#wristband .wristband-preview");
  await page.evaluate(() => {
    const request = () => Promise.reject(new DOMException("Fullscreen is unavailable", "NotAllowedError"));
    Object.defineProperty(document.documentElement, "requestFullscreen", { value: request, configurable: true });
  });
  await fullscreen(page).click();
  await expect(fullscreen(page)).toHaveAttribute("aria-pressed", "true", { timeout: 3500 });
  await expect.poll(() => builder.evaluate((node) => {
    const bounds = node.getBoundingClientRect();
    return Math.abs(bounds.left) <= 1 && Math.abs(bounds.top) <= 1 &&
      Math.abs(bounds.width - innerWidth) <= 1 && Math.abs(bounds.height - innerHeight) <= 1;
  })).toBe(true);
  await expect.poll(() => builder.evaluate((node) => node.contains(document.elementFromPoint(12, 12))), { timeout: 3500 }).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("player-builder-fullscreen-fallback.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(fullscreen(page)).toHaveAttribute("aria-pressed", "false");
  await expect(fullscreen(page)).toBeFocused();
  await expect(page.getByTestId("save-wristband")).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document.documentElement, "requestFullscreen", { value: undefined, configurable: true });
  });
  await fullscreen(page).click();
  await expect(fullscreen(page)).toHaveAttribute("aria-pressed", "true");
  await fullscreen(page).click();
  await expect(fullscreen(page)).toHaveAttribute("aria-pressed", "false");
  await expect(fullscreen(page)).toBeFocused();
});
