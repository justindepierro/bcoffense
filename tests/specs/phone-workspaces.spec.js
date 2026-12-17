const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local fixture only.");
  test.skip(!["phone-narrow", "webkit-iphone"].includes(testInfo.project.name), "Phone only.");
  await page.setViewportSize({ width: 360, height: 640 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
});

async function aboveNavigation(page, element) {
  await expect(element).toBeVisible();
  const box = await element.boundingBox();
  const nav = await page.locator("#mobilePrimaryNav").boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
}

test("short play cards clear navigation and long calls wrap without clipping", async ({ page }) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = ["Power", "Counter", "LongCall".repeat(20)].map((play, i) => ({
      id: "phone-" + i, type: "Run", formation: "Trips", play,
    }));
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });
  await expect(page.locator("#playCount")).toHaveText("3 plays");
  await expect(page.locator("#statsBar .stat-item--total")).toBeHidden();
  const cards = page.locator("#pbCards .pb-card");
  await aboveNavigation(page, cards.nth(1));
  const longCall = cards.last().locator(".pb-card-play");
  await expect(longCall).toContainText("LongCall".repeat(20));
  expect(await longCall.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.locator("#statsBar [data-arg='Run']").tap();
  await expect(page.locator("#statsBar .stat-item--total")).toBeVisible();
  await page.locator("#statsBar .stat-item--total").tap();
  await assertNoHorizontalOverflow(page);
});

test("Call Sheet setup expands without hiding sheet navigation or losing a category", async ({ page }) => {
  await goToTab(page, "callsheet");
  const setup = page.locator("#csPhoneSetup");
  const category = page.locator(".cs-mobile-card-header").first();
  await aboveNavigation(page, category);
  await expect(page.locator("#csSourceBar")).toBeHidden();
  await expect(page.locator("#callsheetUndoBtn")).toBeVisible();
  await expect(page.locator("#callsheetRedoBtn")).toBeVisible();
  await setup.tap();
  await expect(setup).toHaveAttribute("aria-expanded", "true");
  for (const selector of ["#csTemplateOpen", "#csAutoPopulate", ".csb-finalize-btn", "#csSourceBar .csb-wb--missing"]) {
    await page.locator(selector).tap({ trial: true });
  }
  await setup.tap();
  await expect(page.locator("#csTemplateOpen")).toBeHidden();
  for (const view of ["Back", "Personnel", "Front"]) {
    await page.locator("#callsheet" + view + "Btn").tap();
    await expect(setup).toHaveAttribute("aria-expanded", "false");
  }
  await expect(category).toBeVisible();
  await page.locator("#callsheetIndexCardsBtn").tap();
  await expect(setup).toBeHidden();
  await page.locator("#callsheetFullSheetBtn").tap();
  await expect(setup).toBeVisible();
  await assertNoHorizontalOverflow(page);
});

test("Practice preserves counts and previews the next call in Field mode", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(async () => {
    await addToScript(0, 0);
    await addToScript(1, 0);
  });
  await expect(page.locator("#statPlays")).toHaveText("2");
  await expect(page.locator("#statRun")).toHaveText("1");
  await expect(page.locator("#statPass")).toHaveText("1");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('#script [data-surface="field"]').tap();
  await expect(page.locator("#mobileScriptCoachCall")).toContainText("Buck Sweep");
  const next = page.locator("#mobileScriptCoachNext");
  await expect(next).toContainText("Four Verts");
  await aboveNavigation(page, next);
  await expect(page.locator('#script [data-action="openMobileScriptLoader"]:visible')).toHaveCount(1);
  await page.locator('#mobileScriptCoachNow [data-action="coachNextScriptCall"]').tap();
  await expect(page.locator("#mobileScriptCoachCall")).toContainText("Four Verts");
  await expect(next).toHaveText("End of practice");
  await assertNoHorizontalOverflow(page);
});
