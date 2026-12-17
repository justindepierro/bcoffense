const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test("Playbook recovery keeps the warning and actions readable and restores focus", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable admin workspace.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const initial = page.viewportSize();
  if (initial.width < initial.height) await page.setViewportSize({ width: initial.height, height: initial.width });
  const trigger = page.locator('#pbActionSheetToggle:visible, #playbook [aria-label="Open data management menu"]:visible').first();
  await trigger.click();
  const sheet = await trigger.getAttribute("id") === "pbActionSheetToggle";
  const menu = page.locator(sheet ? "#pbActionSheet" : "body > .tool-menu:visible");
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  if (touch) {
    const heights = await menu.locator("button:visible").evaluateAll(buttons => buttons.map(btn => btn.offsetHeight));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  }
  if (!sheet) {
    await page.keyboard.press("End");
    const last = menu.locator("button:visible:enabled").last();
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
  }
  await menu.locator('[data-action="openCloudSyncModal"]').click();
  const dialog = page.getByRole("dialog", { name: "Save & Recovery" });
  const summary = dialog.locator(".cloud-sync-ledger summary");
  await summary.click();
  if (touch) expect(await summary.evaluate(el => el.offsetHeight)).toBeGreaterThanOrEqual(44);
  await expect.poll(() => dialog.evaluate(el => {
    const body = el.querySelector(".cloud-sync-body");
    const bounds = body.getBoundingClientRect();
    const warning = el.querySelector(".cloud-sync-warning").getBoundingClientRect();
    const buttons = [...el.querySelectorAll(".cloud-sync-ledger button")];
    return warning.top >= bounds.top - 1 && warning.bottom <= bounds.bottom + 1 &&
      body.scrollWidth <= body.clientWidth + 1 && buttons.length > 0 && buttons.every(btn => {
        const r = btn.getBoundingClientRect();
        return r.top >= warning.bottom && r.bottom <= bounds.bottom + 1 &&
          btn.scrollWidth <= btn.clientWidth + 1 &&
          btn.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      });
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
