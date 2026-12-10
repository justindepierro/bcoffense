const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({}, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses the local desktop shell.");
});

async function openAsCoach(page, tab) {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  if (tab === "playbook") {
    await page.evaluate(async () => {
      plays = [{ id: "help-audit-run", formation: "Trips", play: "Audit Power", type: "Run", personnel: "11" }];
      await storageManager.setPlaybook(plays);
      invalidatePlaybookRuntimeIndex();
      populateFilters();
      filterPlays();
    });
  }
  if (tab) await goToTab(page, tab);
}

const quickTools = (page) => page.getByRole("button", { name: "Open quick tools", exact: true });
const quickHelp = (page) => page.getByRole("button", { name: "Open help and tips", exact: true });
const help = (page) => page.locator("#helpOverlay");

test("Playbook context Help stays readable and keyboard-scrollable on a short desktop", async ({ page }, info) => {
  await openAsCoach(page, "playbook");
  await page.setViewportSize({ width: 1440, height: 460 });
  const launcher = quickTools(page);
  await launcher.press("Enter");
  await quickHelp(page).press("Enter");
  const panel = page.getByRole("dialog", { name: /Playbook — Shortcuts & Features/ });
  const close = panel.getByRole("button", { name: "Close help panel" });
  await expect(close).toBeFocused({ timeout: 3000 });
  await expect(panel.getByText("Playbook Flow", { exact: false })).toBeVisible();
  const topics = panel.locator("#helpPanelBody");
  await page.keyboard.press("Tab");
  await expect(topics).toBeFocused({ timeout: 3000 });
  await page.keyboard.press("End");
  await expect.poll(() => topics.evaluate((element) => element.scrollTop), { timeout: 3000 }).toBeGreaterThan(0);
  await expect(close).toBeInViewport();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("short-playbook-help.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("Quick Tools hands keyboard focus to its shortcuts and back to the launcher", async ({ page }) => {
  await openAsCoach(page, "script");
  const launcher = quickTools(page);
  await launcher.press("Enter");
  await expect(launcher).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#quickPrintFab")).toBeFocused({ timeout: 3000 });
  await page.keyboard.press("ArrowDown");
  await expect(quickHelp(page)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("#quickPrintFab")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(launcher).toHaveAttribute("aria-expanded", "false");
  await expect(launcher).toBeFocused();
  await expect(quickHelp(page)).toBeHidden();
});

test("Quick Tools Back to Top scrolls the desktop Playbook workbench", async ({ page }) => {
  await openAsCoach(page, "playbook");
  await page.evaluate(() => {
    plays = Array.from({ length: 48 }, (_, index) => ({
      id: `help-scroll-${index}`, formation: "Trips", play: `Audit Play ${index + 1}`, type: "Run", personnel: "11",
    }));
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  });
  const table = page.locator("#playbookContainer");
  await expect(table.locator("tbody tr")).toHaveCount(48);
  await table.locator("tbody tr").first().hover();
  await page.mouse.wheel(0, 1000);
  await expect.poll(() => table.evaluate((element) => element.scrollTop), { timeout: 3000 }).toBeGreaterThan(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const launcher = quickTools(page);
  await launcher.press("Enter");
  const backToTop = page.getByRole("button", { name: "Scroll to top", exact: true });
  await expect(backToTop).toBeVisible({ timeout: 3000 });
  await backToTop.press("Enter");
  await expect.poll(() => table.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(launcher).toBeFocused();
  await expect(page.getByTestId("tab-playbook")).toBeInViewport();
});

test("Quick Tools opens the current context and restores focus after Help or Script Display", async ({ page }) => {
  await openAsCoach(page, "script");
  const launcher = quickTools(page);
  await launcher.press("Enter");
  await quickHelp(page).press("Enter");
  const scriptContext = page.getByRole("dialog", { name: /Script Builder — Shortcuts & Features/ });
  await expect(scriptContext.getByRole("button", { name: "Close help panel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(scriptContext).toBeHidden();
  await expect(launcher).toBeFocused({ timeout: 3000 });

  await launcher.press("Enter");
  await page.getByRole("button", { name: "Open Script Display options" }).press("Enter");
  const display = page.getByRole("dialog", { name: "Script Display", exact: true });
  const closeDisplay = display.getByRole("button", { name: "Close script display panel" });
  await expect(closeDisplay).toBeFocused({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(display).toBeHidden();
  await expect(launcher).toBeFocused();

  await goToTab(page, "bulletinboard");
  await launcher.press("Enter");
  await quickHelp(page).click();
  await expect(help(page)).toHaveAccessibleName(/Bulletin Board/);
  await expect(help(page)).toContainText("Calendar");
  await help(page).getByRole("button", { name: "Close help panel" }).click();
  await expect(launcher).toBeFocused();
});

test("Signals, Quiz, and Offensive Identity have their own context Help", async ({ page }) => {
  await openAsCoach(page, "signals");
  for (const [tab, title, topic] of [
    ["signals", "Signals — Help & Tips", "Signal clips"],
    ["quiz", "Quiz — Help & Tips", "Study and practice"],
    ["identity", "Offensive Identity — Help & Tips", "Review the offense"],
  ]) {
    await goToTab(page, tab);
    await quickTools(page).press("Enter");
    await quickHelp(page).press("Enter");
    const panel = page.getByRole("dialog", { name: title, exact: true });
    await expect(panel.getByText(topic, { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(quickTools(page)).toBeFocused();
  }
});

test("The physical question-mark shortcut opens only the active workbench reference", async ({ page }) => {
  await openAsCoach(page, "playbook");
  const playbookHelp = page.getByRole("button", { name: "Open playbook help" });
  await playbookHelp.click();
  await expect(help(page).getByRole("button", { name: "Close help panel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(playbookHelp).toBeFocused();
  await playbookHelp.focus();
  await page.keyboard.press("Slash");
  const search = page.locator("#searchPlay");
  await expect(search).toBeFocused();
  await page.keyboard.press("Shift+Slash");
  await expect(search).toHaveValue("?");
  const playbookShortcuts = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  await expect(playbookShortcuts).toBeHidden();

  const data = page.getByRole("button", { name: "Open data management menu" });
  await data.press("Enter");
  await page.getByRole("menuitem", { name: "Shortcuts", exact: true }).click();
  await expect(playbookShortcuts.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(data).toBeFocused();

  await goToTab(page, "script");
  const scriptActions = page.locator("#script .page-actions-open-btn");
  await scriptActions.focus();
  await page.keyboard.press("Shift+Slash");
  const scriptShortcuts = page.getByRole("dialog", { name: "Script Keyboard Shortcuts", exact: true });
  await expect(scriptShortcuts.getByRole("button", { name: "Close", exact: true })).toBeFocused({ timeout: 3000 });
  await expect(playbookShortcuts).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(scriptShortcuts).toBeHidden();
  await expect(scriptActions).toBeFocused();

  await goToTab(page, "gameplan");
  const gamePlanActions = page.locator("#gpBoardActions");
  await gamePlanActions.focus();
  await page.keyboard.press("Shift+Slash");
  const gamePlanShortcuts = page.getByRole("dialog", { name: /Game Plan Shortcuts/ });
  await expect(gamePlanShortcuts).toBeVisible();
  await expect(playbookShortcuts).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(gamePlanShortcuts).toBeHidden();
  await expect(gamePlanActions).toBeFocused();
});

test("Page Actions moves focus into child views and returns to each originating action", async ({ page }, info) => {
  await openAsCoach(page, "script");
  await page.setViewportSize({ width: 1440, height: 540 });
  const scriptActions = page.locator("#script .page-actions-open-btn");
  await scriptActions.press("Enter");
  const scriptRoot = page.getByRole("dialog", { name: "Practice Script actions", exact: true });
  await expect(scriptRoot.getByRole("button", { name: "Close actions" })).toBeFocused();
  const load = scriptRoot.getByRole("button", { name: "Load", exact: true });
  await load.press("Enter");
  const loadView = page.getByRole("dialog", { name: "Load practice script", exact: true });
  const loadBack = loadView.getByRole("button", { name: "Back", exact: false });
  await expect(loadBack).toBeFocused({ timeout: 3000 });
  await loadBack.press("Enter");
  await expect(load).toBeFocused({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(scriptRoot).toBeHidden();
  await expect(scriptActions).toBeFocused();

  await goToTab(page, "gameplan");
  const boardActions = page.locator("#gpBoardActions");
  await boardActions.press("Enter");
  const boardRoot = page.getByRole("dialog", { name: "Game Plan actions", exact: true });
  const plans = boardRoot.getByRole("button", { name: /^Plans/ });
  await plans.press("Enter");
  const plansBack = page.getByRole("button", { name: /Back to actions/ });
  await expect(plansBack).toBeFocused();
  await plansBack.press("Enter");
  await expect(plans).toBeFocused();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("short-game-plan-actions.png"), animations: "disabled" });
  await boardRoot.getByRole("button", { name: "Close actions" }).click();
  await expect(boardRoot).toBeHidden();
  await expect(boardActions).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("About and Terms switch cleanly from the login screen and return pointer launch focus", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto("/");
  const screen = page.locator("#authLoginOverlay");
  const aboutTrigger = screen.getByRole("button", { name: "About BCOffense", exact: true });
  const termsTrigger = screen.getByRole("button", { name: "Terms of Use", exact: true });
  const about = page.getByRole("dialog", { name: "About BCOffense", exact: true });
  const terms = page.getByRole("dialog", { name: "Terms of Use", exact: true });
  await aboutTrigger.click();
  await expect(about.getByRole("button", { name: "Close About BCOffense" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  const readTerms = about.getByRole("button", { name: "Read Terms of Use", exact: true });
  await expect(readTerms).toBeFocused();
  await readTerms.press("Enter");
  await expect(about).toBeHidden();
  await expect(terms.getByRole("button", { name: "Close Terms of Use" })).toBeFocused();
  await expect(terms.getByRole("heading", { name: /Questions/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(terms).toBeHidden();
  await expect(aboutTrigger).toBeFocused({ timeout: 3000 });

  await termsTrigger.click();
  await page.locator("#bcOffenseTermsOverlay").click({ position: { x: 5, y: 5 } });
  await expect(terms).toBeHidden();
  await expect(termsTrigger).toBeFocused({ timeout: 3000 });
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("Compact signed-in overflow restores focus after About and Terms", async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 620 });
  await openAsCoach(page, "playbook");
  const more = page.getByRole("button", { name: "More actions", exact: true });
  await more.press("Enter");
  await page.getByRole("menuitem", { name: "About BCOffense", exact: true }).click();
  await expect(page.getByRole("button", { name: "Close About BCOffense" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  await more.press("Enter");
  await page.getByRole("menuitem", { name: "Terms of Use", exact: true }).click();
  await page.getByRole("button", { name: "Close Terms of Use" }).click();
  await expect(more).toBeFocused();
});
