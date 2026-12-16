const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a temporary practice.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(() => {
    if (document.body.matches(".is-phone-screen:not(.mobile-script-editing)")) toggleMobileScriptEditMode();
    script = Array.from({ length: 36 }, (_, i) => i % 3
      ? { ...plays[i % 3], id: "rep-" + i, reps: 2 }
      : { id: "group-" + i, isSeparator: true, label: "Third Down and Goal Line Review – Group " + (i / 3 + 1), minutes: 7 });
    renderScript();
  });
});

async function expectExposed(control) {
  await expect.poll(() => control.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && [0.2, 0.8].every(x =>
      el.contains(document.elementFromPoint(r.left + x * r.width, r.top + r.height / 2)));
  }), { message: control.toString() }).toBe(true);
}

async function expectMenuFits(menu) {
  await expect.poll(() => menu.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.right <= innerWidth + 1 &&
      r.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
  }), { message: menu.toString() }).toBe(true);
}

async function checkPeriodCommands(page) {
  for (const selector of [".period-header-more", ".period-tools-menu", ".period-personnel-menu"]) {
    const menu = page.locator("#scriptPlays " + selector).first();
    const trigger = menu.locator("summary");
    await trigger.evaluate(el => el.scrollIntoView({ block: "end" }));
    await trigger.click();
    const actions = menu.locator("button:visible");
    await expectExposed(trigger);
    await expectExposed(actions.first());
    await expectExposed(actions.last());
    if (selector === ".period-tools-menu") {
      const original = page.viewportSize();
      if (original.width === 320) {
        await page.setViewportSize({ width: original.height, height: original.width });
        await expectExposed(actions.last());
        await page.setViewportSize(original);
        await expectExposed(trigger);
      }
      const reorder = menu.locator('[data-action="openPeriodReorderModal"]');
      await reorder.press("Enter");
      const dialog = page.getByRole("dialog", { name: /^Reorder / });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(reorder).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(menu).not.toHaveAttribute("open", "");
    await expect(trigger).toBeFocused();
  }
}

test("Period disclosures reveal the commands from the bottom of the practice view", async ({ page }) => {
  await checkPeriodCommands(page);
});

test("A short desktop can scroll past the timeline to the period actions", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Desktop window resize.");
  await page.setViewportSize({ width: 1024, height: 540 });
  await checkPeriodCommands(page);
});

test("Move and Add menus stay usable when the viewport shrinks", async ({ page }) => {
  const original = page.viewportSize();
  const resized = original.width < 600
    ? { width: original.height, height: original.width }
    : { width: Math.min(960, original.width), height: 415 };
  for (const kind of ["move", "add"]) {
    const trigger = page.locator(kind === "move" ? ".script-move-menu-btn" : ".available-add-menu-btn").first();
    if (kind === "add" && (!await trigger.isVisible() || await trigger.evaluate(el => !!el.closest("[inert]")))) {
      await page.locator("#pageLibraryFab:visible, #scriptPlayRailToggle:visible").first().click();
    }
    await trigger.evaluate(el => el.scrollIntoView({ block: "end" }));
    await trigger.click();
    const menu = page.locator(kind === "move" ? ".script-move-menu" : ".available-add-menu");
    await expectMenuFits(menu);
    await page.setViewportSize(resized);
    await expectMenuFits(menu);
    const last = menu.locator("button").last();
    if (kind === "add") await expect(last).toContainText("Group 12");
    await last.scrollIntoViewIfNeeded();
    await expectExposed(last);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.setViewportSize(original);
  }
});
