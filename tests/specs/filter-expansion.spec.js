const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses local sample plays.");
  if (info.project.name === "chromium-desktop") await page.setViewportSize({ width: 1280, height: 600 });
  if (info.project.name === "iphone") await page.setViewportSize({ width: 667, height: 375 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
});

// A click would silently scroll a covered field into view. Check the actual
// hit target before interacting, including sticky navigation and drawer edges.
async function expectReachable(control) {
  await expect.poll(() => control.evaluate((element) => {
    const r = element.getBoundingClientRect();
    return r.height > 0 && [0.2, 0.8].every((y) =>
      element.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * y)));
  }), { message: control.toString() }).toBe(true);
}

test("Game Plan Advanced reveals fields and preserves the library while refining", async ({ page }) => {
  await goToTab(page, "gameplan");
  await page.locator("#gpLibraryFilterToggle").click();
  const advanced = page.locator("#gpAdvancedFiltersToggle");
  await advanced.click();
  await expect(advanced).toHaveAttribute("aria-expanded", "true");
  await expectReachable(advanced);
  await expectReachable(page.locator("#gpFilter-basePlay"));
  const down = page.locator("#gpFilter-preferredDown");
  await down.selectOption("1");
  await expect(advanced.locator(".gp-adv-badge")).toHaveText("1");
  await expect(down).toHaveValue("1");
  await expectReachable(down);
  await expect.poll(async () => (await page.locator("#gpLibraryList").boundingBox())?.height).toBeGreaterThan(44);
  const last = page.locator("#gpFilter-filterBoxes");
  await last.check();
  await expect(advanced.locator(".gp-adv-badge")).toHaveText("2");
  await expectReachable(last);
  await advanced.click();
  await expect(advanced).toHaveAttribute("aria-expanded", "false");
  await expectReachable(advanced);
});

test("Playbook More reveals the first field without moving the shell", async ({ page }) => {
  await checkPlaybookMore(page);
});

test("Playbook More keeps its toggle on short landscape phones", async ({ page }, info) => {
  test.skip(info.project.name !== "webkit-iphone", "Small landscape WebKit drawer");
  await page.setViewportSize({ width: 568, height: 320 });
  await checkPlaybookMore(page);
});

async function checkPlaybookMore(page) {
  await goToTab(page, "playbook");
  await page.locator("#pbFilterToggleBtn").click();
  const more = page.locator("#pbMoreToggle");
  await more.click();
  await expectReachable(more);
  await expectReachable(page.locator("#filterFormation"));
  await more.click();
  await expectReachable(more);
  expect(await page.locator("#mainApp").evaluate((el) => el.scrollTop)).toBe(0);
}

test("Script and Wristband filter sections keep controls and results reachable", async ({ page }) => {
  for (const tab of ["script", "wristband"]) {
    await goToTab(page, tab);
    const script = tab === "script";
    const toggle = page.locator(script ? "#toggleFiltersBtn" : "#toggleWbFiltersBtn");
    if (!await toggle.isVisible() || await toggle.evaluate(el => Boolean(el.closest("[inert]")))) {
      const opener = script ? "#scriptPlayRailToggle" : "#wbLibraryRailToggle";
      await page.locator('#pageLibraryFab:visible, [data-wb-mobile-view="library"]:visible, ' + opener + ':visible').first().click();
    }
    await toggle.click();
    const filters = page.locator(script ? "#scriptFiltersContainer" : "#wbFiltersContainer");
    const group = filters.locator(".checkbox-filters-title").first();
    await expectReachable(group);
    await group.click();
    await expectReachable(filters.locator(".filter-content label").first());
    const results = page.locator(script ? "#availablePlays" : "#wbAvailablePlays");
    await expect.poll(async () => (await results.boundingBox())?.height).toBeGreaterThan(44);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  }
});

test("Scout opens the first filter and Call Sheet keeps picker controls scrollable", async ({ page }) => {
  await goToTab(page, "tendencies");
  await page.evaluate(() => {
    saveTendencies([{ id: "filter-test", name: "Sample", plays: [
      { _id: "sample", week: "1", game: "South", offensePlayType: "Run", down: "1", defFront: "Bear" },
    ] }]);
    loadTendencies();
    selectTendenciesOpponent(0);
  });
  await page.getByRole("button", { name: /Film Log/ }).first().click();
  await page.locator("#tdFiltersButton").click();
  await expectReachable(page.locator("#tdFilterPanel .td-filter-chip").first());
  await page.locator("#tdFilterPanel .td-filter-close").click();

  await goToTab(page, "callsheet");
  await page.evaluate(() => openCallSheetPlayPicker("1st-down", "left"));
  const picker = page.locator("#callSheetPickerOverlay");
  await expect(picker).toBeVisible();
  if (await page.locator("body.is-mobile-screen").count()) {
    await expect.poll(() => picker.locator("select").evaluateAll((items) =>
      Math.min(...items.map((item) => item.getBoundingClientRect().height)))).toBeGreaterThanOrEqual(43.99);
  }
  await picker.locator("#callSheetPickerFormation").selectOption({ label: "Trips" });
  await expect(picker.locator("#csPickerMatchCount")).toContainText("2");
  await picker.getByRole("button", { name: "Cancel" }).click();
  await expect(picker).toBeHidden();
});
