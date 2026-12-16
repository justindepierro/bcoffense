const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a temporary 162-play library.");
  if (info.project.name === "iphone") await page.setViewportSize({ width: 568, height: 320 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(() => {
    plays = Array.from({ length: 162 }, (_, i) => ({
      ...plays[0], id: "browse-" + i, play: (i % 2 ? "North" : "West") + " Call " + (i + 1),
      formation: "Trips", type: "Run", personnel: "11",
    }));
    invalidateFilterCache();
    populateFilters();
  });
});

async function openLibrary(page, tab, field) {
  await goToTab(page, tab);
  const search = page.locator(field);
  if (!(await search.isVisible()) || await search.evaluate(el => !!el.closest("[inert]"))) {
    const opener = tab === "script" ? "#scriptPlayRailToggle" : "#wbLibraryRailToggle";
    await page.locator('#pageLibraryFab:visible, [data-wb-mobile-view="library"]:visible, ' + opener + ':visible').first().click();
  }
  return search;
}

for (const [tab, field, list] of [
  ["wristband", "#wbSearchPlay", "#wbAvailablePlays"],
  ["gameplan", "#gpLibrarySearch", "#gpLibraryList"],
]) {
  test(tab + " shows the first new match and keeps the position on redraw", async ({ page }) => {
    const search = await openLibrary(page, tab, field);
    const results = page.locator(list);
    const first = results.locator(":scope > *").first();
    await expect(first).toContainText("West Call 1");
    for (const query of ["North", ""]) {
      const top = await results.evaluate(el => (el.scrollTop = 500, el.scrollTop));
      expect(top).toBeGreaterThan(400);
      await page.evaluate(tab => tab === "gameplan" ? renderGamePlan() : renderWristbandPlays(), tab);
      await expect.poll(() => results.evaluate(el => el.scrollTop)).toBe(top);
      await search.fill(query);
      await expect(first).toContainText(query ? "North Call 2" : "West Call 1");
      await expect.poll(() => results.evaluate(el => el.scrollTop)).toBe(0);
    }
  });
}

test("Script paging by pointer reveals the first new play with clear Add controls", async ({ page }) => {
  await openLibrary(page, "script", "#scriptSearchPlay");
  const first = page.locator("#availablePlays .script-library-row").first();
  for (const [action, number] of [["availPageNext", 51], ["availPagePrev", 1]]) {
    await page.locator('#availPager [data-action="' + action + '"]').click();
    await expect(first).toContainText("West Call " + number);
    await expect.poll(() => first.evaluate(row => {
      const add = row.querySelector(".available-add-menu-btn");
      const rect = add.getBoundingClientRect();
      const info = row.querySelector(".play-info").getBoundingClientRect();
      return rect.right <= info.left &&
        add.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
  }
});
