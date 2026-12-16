// @ts-check
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow, installRuntimeErrorGuards } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(!["iphone", "webkit-iphone", "phone-narrow"].includes(testInfo.project.name));
  await installRuntimeErrorGuards(page);
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
});

async function checkTools(page, expectedLabels) {
  const trigger = page.locator("#quickToolsFab");
  await trigger.tap();
  const tools = page.locator("#quickToolsMenu button:visible");
  await expect(tools).toHaveText(expectedLabels);
  await expect.poll(() => tools.evaluateAll((buttons) => buttons.every((button) => {
    const label = button.querySelector(".quick-tool-label");
    const menu = button.parentElement.getBoundingClientRect();
    const r = button.getBoundingClientRect();
    return r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight &&
      r.left >= menu.left - 1 && r.right <= menu.right + 1 &&
      label.scrollWidth <= label.clientWidth &&
      button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

test("landscape Tools stays readable and tappable through rotation and scroll", async ({ page }) => {
  for (const [width, height] of [[568, 320], [667, 375], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await goToTab(page, "dashboard");
    await page.evaluate(() => window.scrollTo(0, 0));
    await checkTools(page, ["Print Studio", "Help & Tips"]);
    await page.evaluate(() => window.scrollTo(0, 600));
    await checkTools(page, ["Print Studio", "Help & Tips", "Back to Top"]);
    await goToTab(page, "script");
    await checkTools(page, ["Print Studio", "Help & Tips", "Script Display"]);
    await assertNoHorizontalOverflow(page);
  }
  await expect(page.locator("#tab-script")).toHaveCSS("flex-shrink", "0");
  await page.setViewportSize({ width: 393, height: 852 });
  await checkTools(page, ["Print Studio", "Help & Tips", "Script Display"]);
});

test("phone coach controls have usable touch targets and checkbox padding selects a play", async ({ page }) => {
  for (const [width, height] of [[320, 568], [568, 320], [667, 375], [844, 390]]) {
    await page.setViewportSize({ width, height });
    for (const [tab, selector] of [
      ["dashboard", "#dashOpponentSelect"],
      ["script", "#statHealthBtn"],
      ["offensebuilder", ".ob-star, .ob-toggle-label"],
      ["gameplan", ".gp-library-select-target"],
    ]) {
      await goToTab(page, tab);
      const controls = page.locator(selector);
      await expect(controls.first()).toBeVisible();
      await expect.poll(() => controls.evaluateAll((items) => items.every((item) => {
        const rect = item.getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44;
      }))).toBe(true);
      await assertNoHorizontalOverflow(page);
    }
    const filter = page.locator("#gpLibraryFilterToggle");
    const checkbox = page.locator(".gp-play-row-checkbox").first();
    for (const expanded of ["true", "false"]) {
      await filter.tap();
      await expect(filter).toHaveAttribute("aria-expanded", expanded);
      const selected = await checkbox.isChecked();
      await page.locator(".gp-library-select-target").first().tap({ position: { x: 5, y: 22 } });
      await expect(checkbox).toBeChecked({ checked: !selected });
    }
  }
});
