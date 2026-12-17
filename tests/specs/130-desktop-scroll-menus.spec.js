const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses the disposable desktop workspace.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async () => {
    plays = Array.from({ length: 180 }, (_, index) => ({
      id: `audit-scroll-${index + 1}`,
      play: `Audit Scroll ${String(index + 1).padStart(3, "0")}`,
      type: "Run", formation: "Trips", personnel: "11", preferredDown: "2", preferredDistance: "Medium",
    }));
    if (!await storageManager.setPlaybook(plays, { skipCloudAutoPush: true })) throw new Error("Could not seed Playbook rows.");
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  });
});

const scrollTop = (locator) => locator.evaluate((element) => element.scrollTop);
const columns = (page) => page.getByRole("button", { name: "Columns", exact: true });
const columnMenu = (page) => page.getByRole("group", { name: "Visible Playbook columns", exact: true });

async function expectPinnedTabs(page, tab) {
  await expect(page.getByTestId(`tab-${tab}`)).toBeInViewport();
  expect(await page.evaluate(() => ({ document: window.scrollY, shell: document.getElementById("mainApp").scrollTop })))
    .toEqual({ document: 0, shell: 0 });
}

async function backToTop(page, scroller) {
  const tools = page.getByRole("button", { name: "Open quick tools", exact: true });
  await tools.press("Enter");
  const top = page.getByRole("button", { name: "Scroll to top", exact: true });
  await expect(top).toBeVisible({ timeout: 3000 });
  await top.press("Enter");
  await expect.poll(() => scrollTop(scroller)).toBe(0);
  await expect(tools).toBeFocused();
}

test("Game Plan wheel scrolling stays within the library or board and Back to Top follows each", async ({ page }, info) => {
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = plays.slice(0, 60);
    if (!_gpSaveBoards({ [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true })) throw new Error("Could not seed the Game Plan.");
    renderGamePlan();
  });
  const board = page.locator("#gameplan .gp-board-scroll");
  const library = page.locator("#gpLibraryList");
  await expect(board.locator(".gp-box-play")).toHaveCount(60);
  await library.hover({ position: { x: 100, y: 30 } });
  const boardBeforeLibraryWheel = await scrollTop(board);
  await page.mouse.wheel(0, 800);
  await expect.poll(() => scrollTop(library)).toBeGreaterThan(400);
  expect(await scrollTop(board)).toBe(boardBeforeLibraryWheel);
  await expectPinnedTabs(page, "gameplan");
  await backToTop(page, library);

  await board.locator(".gp-box-play").first().hover();
  await page.mouse.wheel(0, 780);
  await expect.poll(() => scrollTop(board)).toBeGreaterThan(400);
  expect(await scrollTop(library)).toBe(0);
  await expectPinnedTabs(page, "gameplan");
  await page.screenshot({ path: info.outputPath("game-plan-board-scroll.png"), animations: "disabled", scale: "css" });
  await backToTop(page, board);
});

test("Call Sheet wheel scrolling keeps the app tabs in view and Back to Top returns to the first calls", async ({ page }, info) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    ensureCallSheetReady();
    callSheet["2nd-medium"].left = plays.slice(0, 75).map((play) => copyPlayForCallSheet(play));
    renderCallSheet();
  });
  const panel = page.locator("#callsheet.panel.active");
  await panel.getByRole("button", { name: "Front", exact: true }).click();
  const category = panel.locator('.callsheet-category[data-category="2nd-medium"]');
  const grid = panel.getByTestId("callsheet-grid");
  const calls = category.locator(".callsheet-play");
  await expect(calls).toHaveCount(75);
  await calls.first().hover();
  await page.mouse.wheel(0, 860);
  await expect.poll(() => scrollTop(grid)).toBeGreaterThan(400);
  expect(await scrollTop(panel)).toBe(0);
  await expectPinnedTabs(page, "callsheet");
  await page.screenshot({ path: info.outputPath("call-sheet-workbench-scroll.png"), animations: "disabled", scale: "css" });
  await backToTop(page, grid);
  await expect(calls.first()).toBeInViewport();
});

test("Columns stays open for checkboxes, yields focus on click-away, and restores focus on Escape", async ({ page }) => {
  await goToTab(page, "playbook");
  const trigger = columns(page);
  const menu = columnMenu(page);
  const search = page.getByTestId("search-input");
  await trigger.press("Enter");
  const type = menu.getByRole("checkbox", { name: "Type", exact: true });
  await type.uncheck();
  await expect(menu).toBeVisible();
  await expect(type).not.toBeChecked();
  await search.click();
  await expect(menu).toBeHidden();
  await expect(search).toBeFocused();
  await page.keyboard.type("Audit Scroll 080");
  const rows = page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
  await expect(rows).toHaveText(["Audit Scroll 080"]);

  await trigger.press("Enter");
  await expect(type).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("Tab leaves Columns in toolbar order in both directions", async ({ page }) => {
  await goToTab(page, "playbook");
  const trigger = columns(page);
  const menu = columnMenu(page);
  await trigger.press("Enter");
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("checkbox", { name: "Type", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await menu.getByRole("button", { name: "Reset Columns" }).press("Tab");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Open analytics reports menu" })).toBeFocused();
});

test("The header overflow remains inside a short viewport and scrolls without the workbench", async ({ page }, info) => {
  await goToTab(page, "playbook");
  await page.setViewportSize({ width: 590, height: 310 });
  const trigger = page.getByRole("button", { name: "More actions", exact: true });
  const menu = page.locator(".header-overflow-menu");
  const lastItem = menu.getByRole("menuitem", { name: "Log Out", exact: true });
  await trigger.press("Enter");
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { horizontal: left >= 0 && right <= window.innerWidth + 1, vertical: top >= 0 && bottom <= window.innerHeight + 1 };
  })).toEqual({ horizontal: true, vertical: true });
  await expect.poll(() => menu.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await menu.hover();
  await page.mouse.wheel(0, 680);
  await expect.poll(() => scrollTop(menu)).toBeGreaterThan(0);
  await expect(lastItem).toBeInViewport({ ratio: 1 });
  await expectPinnedTabs(page, "playbook");
  await page.screenshot({ path: info.outputPath("short-header-menu.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("A Scout card menu closes after the page wheel scroll moves its anchor off screen", async ({ page }) => {
  await goToTab(page, "tendencies");
  await page.evaluate(() => {
    const opponents = Array.from({ length: 24 }, (_, index) => ({
      id: `audit-scroll-scout-${index + 1}`, name: `Audit Scout ${index + 1}`, plays: [],
    }));
    saveTendencies(opponents);
    loadTendencies();
    tendenciesGoHome();
  });
  const anchor = page.getByRole("button", { name: "More actions for Audit Scout 1", exact: true });
  const menu = page.getByRole("menu", { name: "Actions for Audit Scout 1", exact: true });
  await anchor.press("Enter");
  await expect(menu).toBeVisible();
  await page.mouse.move(320, 700);
  await page.mouse.wheel(0, 850);
  await expect(anchor).not.toBeInViewport();
  await expect(menu).toBeHidden();
  await expect(anchor).toHaveAttribute("aria-expanded", "false");
});
