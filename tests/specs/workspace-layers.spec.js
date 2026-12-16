const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a local sample practice.");
  if (info.project.name === "chromium-desktop") await page.setViewportSize({ width: 1280, height: 600 });
  if (info.project.name === "iphone") await page.setViewportSize({ width: 568, height: 320 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
});

async function expectClear(target) {
  await expect.poll(() => target.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && [0.25, 0.75].every(ratio => el.contains(
      document.elementFromPoint(r.x + r.width * ratio, r.y + r.height / 2),
    ));
  }), { message: target.toString() }).toBe(true);
}

async function openScriptAction(page, name) {
  await goToTab(page, "script");
  await page.locator("#script .page-actions-open-btn:visible, #pageActionsFab:visible").first().click();
  await page.locator("#pageActionsSheet").getByRole("button", { name }).click();
}

test("Workspace Tools opens in Run mode and More Tools sits above the drawer", async ({ page }) => {
  await openScriptAction(page, /Workspace Tools/i);
  const drawer = page.locator("#scriptToolsDrawer");
  const close = drawer.locator(".script-tools-drawer-close");
  await expectClear(close);
  const body = drawer.locator(".script-tools-drawer-body");
  expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const header = drawer.locator(".integration-header");
  await header.click();
  await expect(drawer.locator("#scriptWristbandSelect")).toBeHidden();
  await header.press("Enter");
  await expect(drawer.locator("#scriptWristbandSelect")).toBeVisible();
  const more = drawer.locator(".more-tools-btn");
  await more.click();
  const menu = page.locator("body > .script-workspace-tools-menu");
  await expectClear(menu.locator("button:visible").first());
  const last = menu.locator("button:visible").last();
  await last.scrollIntoViewIfNeeded();
  await expectClear(last);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expectClear(close);
  await close.click();
  await expect(drawer).toHaveAttribute("aria-hidden", "true");
});

test("Display closes above the tab bar even after scrolling", async ({ page }) => {
  await openScriptAction(page, /Display/i);
  const overlay = page.locator("#scriptDisplayOverlay");
  const close = overlay.locator(".help-close-btn");
  await expectClear(close);
  await overlay.locator(".script-display-panel-body").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expectClear(close);
  await close.click();
  await expect(overlay).toHaveAttribute("aria-hidden", "true");
});

test("Smart Script and period organization keep results and actions usable", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = Array.from({ length: 25 }, (_, i) => i % 5
      ? { ...plays[i % 3], id: "rep-" + i, reps: 2 }
      : { id: "period-" + i, isSeparator: true, label: "Third Down Review " + i, minutes: 9 });
    renderScript();
    openScriptPeriodManager();
  });
  const organizer = page.locator("#scriptPeriodManagerModal");
  await organizer.locator("#scriptPeriodManagerList button").last().scrollIntoViewIfNeeded();
  await expectClear(organizer.locator(".script-period-manager-close"));
  await expectClear(organizer.locator(".script-period-manager-done"));
  await organizer.locator(".script-period-manager-done").click();
  await page.evaluate(() => { void openSmartScript(); });
  const smart = page.locator("#smartScriptModal");
  await smart.locator('[data-action="previewSmartScript"]').first().click();
  for (const sel of [".smart-script-rules", "#smartScriptPreview"]) {
    const section = smart.locator(sel);
    await expect.poll(() => section.evaluate(el => el.clientHeight)).toBeGreaterThan(64);
    await section.evaluate(el => { el.scrollTop = el.scrollHeight; });
  }
  await expectClear(smart.locator('[data-action="applySmartScript"]'));
  await expectClear(smart.locator('[data-action="closeSmartScript"]'));
});

test("Category cleanup results and Call Sheet layout actions remain reachable", async ({ page }) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => { void openPlaybookCategoryCleanup(); });
  const row = page.locator("#catCleanupList .cat-cleanup-row").last();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeInViewport();
  await expectClear(page.locator("#playbookCatCleanupOverlay .custom-modal-actions button").last());
  await page.keyboard.press("Escape");
  await goToTab(page, "callsheet");
  await page.evaluate(() => openCallSheetLayoutModal());
  const layout = page.locator("#csLayoutOverlay");
  const pick = layout.locator(".cs-layout-pick-btn").first();
  await pick.scrollIntoViewIfNeeded();
  await expectClear(pick);
  expect(await layout.locator(".cs-layout-card").evaluateAll(cards =>
    cards.every(card => [...card.querySelectorAll("button, select")].every(control => {
      const bounds = card.getBoundingClientRect();
      const rect = control.getBoundingClientRect();
      return rect.left >= bounds.left && rect.right <= bounds.right + 1;
    })),
  )).toBe(true);
  expect(await layout.locator(".cs-layout-card-actions-row").first().evaluate(row => {
    const [up, down] = [...row.querySelectorAll(".cs-layout-nudge-btn")];
    return up.getBoundingClientRect().right <= down.getBoundingClientRect().left;
  })).toBe(true);
  await layout.locator(".cs-layout-color-select").last().scrollIntoViewIfNeeded();
  expect(await layout.locator(".cs-layout-modal-body").evaluate(el => el.clientHeight)).toBeGreaterThan(115);
  await expectClear(layout.locator(".cs-sort-close"));
  await expectClear(layout.locator(".cs-layout-actions button").last());
});

test("Logo Card keeps close and print actions on screen", async ({ page }) => {
  await goToTab(page, "wristband");
  await page.evaluate(() => { void openWbLogoCardModal(); });
  const dialog = page.locator("#wbLogoCardOverlay");
  const close = dialog.locator(".modal-header-row button");
  await expectClear(close);
  await dialog.locator(".wb-logo-card-layout").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expectClear(close);
  await expectClear(dialog.locator("#wbLogoPrintThreeBtn"));
});

test("Expiring Script feedback cannot clear the next action's status", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(async () => {
    setScriptToolbarStatus("Previous action", "info", 1);
    setScriptToolbarStatus("New action", "success", 0);
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  await expect(page.locator("#scriptSortStatus")).toHaveText("New action");
});
