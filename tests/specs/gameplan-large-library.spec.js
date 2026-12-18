const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(!["phone-narrow", "webkit-iphone", "iphone"].includes(info.project.name));
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || new URL(baseURL).hostname !== "127.0.0.1");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
});

async function seedLibrary(page, count) {
  await page.evaluate(size => {
    plays = Array.from({ length: size }, (_, index) => ({
      id: "audit-" + index, mediaId: "play:audit-" + index,
      formation: index % 2 ? "Trips" : "Wing", play: "Counter " + (index + 1),
      type: "Run", personnel: "11", motion: "Jet",
    }));
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    renderGamePlan();
  }, count);
}

test("measure Game Plan render and layout with 300 and 900 plays", async ({ page }) => {
  for (const count of [300, 900]) {
    await seedLibrary(page, count);
    const result = await page.evaluate(() => {
      const list = () => document.getElementById("gpLibraryList");
      const times = [];
      for (let i = 0; i < 7; i++) {
        const start = performance.now();
        renderGamePlan();
        void list().scrollHeight;
        times.push(performance.now() - start);
      }
      return { median: times.sort((a, b) => a - b)[3], rows: list().children.length,
        nodes: list().querySelectorAll("*").length, height: list().clientHeight, total: list().scrollHeight };
    });
    console.log(count, JSON.stringify(result));
    expect(result.rows).toBe(48);
    expect(result.total).toBeGreaterThan(result.height);
    await expect(page.locator(".gp-library-count")).toContainText(count + " of " + count);
    await assertNoHorizontalOverflow(page);
  }
});

test("scroll and keyboard reach every play and preserve focus on a board redraw", async ({ page }) => {
  await seedLibrary(page, 900);
  const list = page.locator("#gpLibraryList");
  const rows = list.locator(".gp-play-row");
  const inputs = list.locator("input");
  await expect(rows).toHaveCount(48);
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(rows).toHaveCount(96);
  await expect(rows.nth(48)).toContainText("Counter 49");
  await inputs.nth(95).focus();
  await inputs.nth(95).press("ArrowDown");
  await expect(inputs.nth(96)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(inputs.nth(95)).toBeFocused();
  await page.keyboard.press("End");
  await expect(inputs.nth(899)).toBeFocused();
  await expect(rows.last()).toContainText("Counter 900");
  await page.keyboard.press("Space");
  await expect(inputs.last()).toBeChecked();
  await expect(page.locator("#gpPhoneAssign")).toContainText("(1)");
  await page.evaluate(() => renderGamePlan());
  await expect(inputs.nth(899)).toBeFocused();
  await expect(inputs.nth(899)).toBeInViewport();
  await expect(inputs.nth(899)).toBeChecked();
  await page.keyboard.press("Home");
  await expect(inputs.first()).toBeFocused();
  const search = page.locator("#gpLibrarySearch");
  await search.fill("Counter 900");
  await expect(rows).toHaveCount(1);
  await expect(inputs.first()).toBeChecked();
  await search.fill("missing call");
  await expect(list).toContainText("No plays match");
  await search.fill("");
  await expect(rows).toHaveCount(48);
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0);
  await assertNoHorizontalOverflow(page);
});

test("phone bulk controls include filtered plays beyond the first batch", async ({ page }) => {
  await seedLibrary(page, 900);
  const count = page.locator(".gp-library-count");
  await page.locator("#gpLibrarySearch").fill("Trips");
  await expect(count).toHaveText("450 of 900");
  const trigger = page.locator("#gpBulkSheetTrigger");
  await trigger.tap();
  const overlay = page.locator("#gpBulkSheetOverlay");
  const bulk = action => overlay.locator('[data-action="' + action + '"]');
  await bulk("gpSelectAllVisible").tap();
  await expect(count).toContainText("450 selected");
  await expect(bulk("assignSelectedToGamePlanBox")).toBeEnabled();
  await bulk("gpInvertVisibleSelection").tap();
  await expect(count).toHaveText("450 of 900");
  await expect(bulk("assignSelectedToGamePlanBox")).toBeDisabled();
  await bulk("gpSelectAllVisible").tap();
  await bulk("gpAddAllVisibleToBox").tap();
  const picker = page.getByRole("dialog", { name: "Add Visible to Box" });
  await expect(picker).toContainText("450 visible");
  await picker.getByRole("button", { name: "Cancel" }).tap();
  await overlay.locator(".gp-bulk-close").tap();
  const rows = page.locator("#gpLibraryList .gp-play-row");
  await expect(rows).toHaveCount(48);
  await rows.first().locator("input").press("End");
  await expect(rows.last()).toContainText("Counter 900");
  await expect(rows.last().locator("input")).toBeChecked();
  await trigger.tap();
  await bulk("gpClearLibrarySelection").tap();
  await expect(count).toHaveText("450 of 900");
  await expect(rows.last().locator("input")).not.toBeChecked();
});
