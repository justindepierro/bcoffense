const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse } = require("./helpers");

test.describe("Desktop Game Plan library filters", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires a seeded local desktop workspace.");
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "gameplan");
    await page.getByRole("region", { name: "Game Plan play library" })
      .getByRole("button", { name: "Filter", exact: true }).click();
  });

  test("outside click keeps active play type and focuses the clicked search", async ({ page }) => {
    const filters = page.getByRole("region", { name: "Play filters" });
    const typeTrigger = filters.locator("[data-action='toggleGamePlanMultiFilterMenu'][data-arg='type']");
    const count = page.locator(".gp-library-count");
    const search = page.getByRole("searchbox", { name: "Search Game Plan library" });

    await typeTrigger.click();
    await filters.getByRole("checkbox", { name: "Run", exact: true }).check();
    await expect(count).toHaveText("1 of 3");
    await expect(typeTrigger).toHaveAttribute("aria-expanded", "true");

    await search.click();
    await expect(typeTrigger).toHaveAttribute("aria-expanded", "false");
    await expect(search).toBeFocused();
    await expect(count).toHaveText("1 of 3");
  });

  test("Escape closes the play-type menu without clearing its filter", async ({ page }) => {
    const filters = page.getByRole("region", { name: "Play filters" });
    const typeTrigger = filters.locator("[data-action='toggleGamePlanMultiFilterMenu'][data-arg='type']");
    const count = page.locator(".gp-library-count");
    const run = filters.getByRole("checkbox", { name: "Run", exact: true });

    await typeTrigger.press("Enter");
    await expect(typeTrigger).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(filters.getByRole("checkbox", { name: "Pass", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(run).toBeFocused();
    await page.keyboard.press("Space");
    await expect(run).toBeChecked();
    await expect(run).toBeFocused();
    await expect(count).toHaveText("1 of 3");

    await page.keyboard.press("Control+k");
    const commandPalette = page.locator("#commandPaletteOverlay");
    await expect(commandPalette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(commandPalette).toBeHidden();
    await expect(typeTrigger).toHaveAttribute("aria-expanded", "true");

    await page.keyboard.press("Escape");
    await expect(typeTrigger).toHaveAttribute("aria-expanded", "false");
    await expect(typeTrigger).toBeFocused();
    await expect(count).toHaveText("1 of 3");

    await page.keyboard.press("Enter");
    await expect(run).toBeChecked();
    await filters.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(typeTrigger).toHaveAttribute("aria-expanded", "true");
    await expect(run).not.toBeChecked();
    await expect(count).toHaveText("3 of 3");
  });
});
