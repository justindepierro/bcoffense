const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses local sample plays.");
  if (info.project.name === "chromium-desktop") await page.setViewportSize({ width: 1280, height: 600 });
  if (info.project.name === "iphone") await page.setViewportSize({ width: 568, height: 320 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(() => {
    const records = Array.from({ length: 20 }, (_, index) => {
      const name = `Week ${index + 1} • Red Zone / Third Down – Northwest Regional Championship`;
      return {
        id: `sample${index}`, name, title: name, savedAt: new Date().toISOString(),
        cards: [{ data: [] }], card: { name, sections: [] }, board: _gpCreateEmptyBoard(),
      };
    });
    for (const key of [STORAGE_KEYS.SAVED_WRISTBANDS, STORAGE_KEYS.WRISTBAND_TEMPLATES, STORAGE_KEYS.CALLSHEET_TEMPLATES,
      STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY]) storageManager.set(key, records);
    _gpSaveAllSnapshots({ [_gpActiveOpponentKey()]: records });
  });
});

async function expectReachable(control) {
  await expect.poll(() => control.evaluate((element) => {
    const r = element.getBoundingClientRect();
    return r.height > 0 && element.contains(document.elementFromPoint(
      r.left + r.width / 2, r.top + r.height / 2,
    ));
  }), { message: control.toString() }).toBe(true);
}

async function checkLastRow(list, rowSelector, close) {
  const row = list.locator(rowSelector).last();
  const action = row.locator("button").last();
  await action.scrollIntoViewIfNeeded();
  await expectReachable(action);
  await expectReachable(close);
  const metrics = await list.evaluate((el) => ({
    top: el.scrollTop, height: el.clientHeight, overflow: el.scrollWidth - el.clientWidth,
  }));
  expect(metrics.top).toBeGreaterThan(0);
  expect(metrics.height).toBeGreaterThan(90);
  expect(metrics.overflow).toBeLessThanOrEqual(1);
}

test("Saved Wristbands keeps search, sort and close in reach while browsing", async ({ page }) => {
  await goToTab(page, "wristband");
  await page.evaluate(() => openSavedWristbandManager());
  const list = page.locator("#savedWristbandsList");
  await checkLastRow(list, ".saved-script-card", page.locator("#wbSavedManagerOverlay button").first());
  const search = page.locator("#wbSavedManagerSearch");
  const sort = page.locator("#wbSavedManagerSort");
  await expectReachable(search);
  await expectReachable(sort);
  expect(await sort.evaluate((el) => el.offsetHeight)).toBeGreaterThanOrEqual(44);
  expect(await list.locator(".saved-card-main").last().evaluate((el) => el.clientWidth)).toBeGreaterThan(150);
  await sort.selectOption("name");
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  await search.fill("Week 17");
  await expect(list.locator(".saved-script-card")).toHaveCount(1);
  await expectReachable(list.locator(".saved-load-btn").first());
});

test("Saved Game Plans fit the sheet and open at the first record", async ({ page }) => {
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    openPageActions();
    const body = document.getElementById("pageActionsBody");
    body.scrollTop = body.scrollHeight;
    openGamePlanPlanCenter();
  });
  const list = page.locator("#pageActionsBody");
  await expectReachable(list.locator(".page-actions-back"));
  await checkLastRow(list, ".gp-plan-center-item", page.locator("#pageActionsSheet .page-actions-close"));
});

test("Call Sheet templates and Index Cards scroll in one pane", async ({ page }) => {
  await goToTab(page, "callsheet");
  for (const [id, row, open] of [
    ["csTemplateOverlay", ".cs-template-item", () => openLoadCallSheetModal()],
    ["csIndexCardLibraryOverlay", ".cs-index-library-item", () => openCallSheetIndexCardLibrary()],
  ]) {
    await page.evaluate(open);
    const dialog = page.locator("#" + id);
    const close = dialog.locator(".cs-sort-close");
    const body = dialog.locator(".cs-sort-body");
    await checkLastRow(body, row, close);
    expect(await body.evaluate((el) => [...el.querySelectorAll("*")].some((child) =>
      /auto|scroll/.test(getComputedStyle(child).overflowY) && child.scrollHeight > child.clientHeight + 1,
    ))).toBe(false);
    await close.click();
    await expect(dialog).toBeHidden();
  }
});

test("Template names have room beside badges and the prompt stays readable", async ({ page }) => {
  await goToTab(page, "wristband");
  await page.evaluate(() => { void openWristbandTemplatesMenu(); });
  const picker = page.locator(".custom-modal").filter({ hasText: "Pick a reusable wristband template" });
  const prompt = picker.locator(".custom-modal-body");
  await expectReachable(prompt);
  expect(await prompt.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  const item = picker.locator(".custom-modal-list-item").last();
  await item.scrollIntoViewIfNeeded();
  await expectReachable(item);
  await expectReachable(picker.locator(".custom-modal-cancel"));
  expect(await item.locator(".custom-modal-list-text").evaluate((el) => el.clientWidth)).toBeGreaterThan(140);
});
