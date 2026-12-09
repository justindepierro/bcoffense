const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop",
    "Uses the local desktop play library fixtures.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
});

async function openScriptLibrary(page) {
  await goToTab(page, "script");
  const library = page.locator("#scriptPlayRail");
  if (!await library.isVisible()) await page.locator("#scriptPlayRailToggle").click();
  await expect(library).toBeVisible();
  return library;
}

test("Script advanced filters follow native checkbox activation", async ({ page }) => {
  const library = await openScriptLibrary(page);
  await library.locator("#toggleFiltersBtn").click();
  await library.locator("#scriptFiltersContainer .checkbox-filters-title").filter({ hasText: "Play Type" }).click();
  const run = library.locator("#scriptTypeFilters").getByRole("checkbox", { name: "Run", exact: true });
  const badge = library.locator("#activeFilterCount");
  const plays = library.locator("#availablePlays .play-name");

  await run.click();
  await expect(run).toBeChecked();
  await expect(badge).toHaveText("1");
  await expect(plays).toHaveText([/Buck Sweep/]);

  await run.press("Space");
  await expect(run).not.toBeChecked();
  await expect(badge).toBeHidden();
  await expect(plays).toHaveCount(3);

  await library.locator('#scriptTypeFilters label[data-filter-value="Run"]').click();
  await expect(run).toBeChecked();
  await expect(badge).toHaveText("1");
  await expect(plays).toHaveText([/Buck Sweep/]);

  // Earlier builds could save the same filter twice when its label was clicked.
  await page.evaluate(() => restoreSavedScriptWorkspace({ filters: { selectedTypes: ["Run", "Run"] } }));
  await expect(run).toBeChecked();
  await expect(badge).toHaveText("1");
  await run.press("Space");
  await expect(badge).toBeHidden();
  await expect(plays).toHaveCount(3);
});

test("Script adds the selected personnel version after library filters change", async ({ page }) => {
  await page.evaluate(() => {
    plays[0].personnelVariants = [{ id: "qa-heavy", personnel: "12", overrides: { formation: "Heavy" } }];
    invalidateFilterCache();
    populateFilters();
  });
  const library = await openScriptLibrary(page);
  const search = library.locator("#scriptSearchPlay");
  const rows = library.locator("#availablePlays .script-library-row");
  const selectFiltered = library.locator("#selectAllAvailable");
  await search.fill("personnel:12");
  await expect(rows).toHaveText([/Heavy Slide Buck Sweep/]);
  await selectFiltered.click();
  await expect(library.locator("#addSelectedBtn")).toHaveText(/\(1\)/);

  await search.fill("personnel:11");
  const baseRowCheckbox = rows.filter({ hasText: "Trips Slide Buck Sweep" }).getByRole("checkbox");
  await expect(baseRowCheckbox).not.toBeChecked();
  await expect(library.locator("#addSelectedBtn")).toHaveText(/\(1\)/);

  await search.fill("No QA match");
  await expect(library.getByText("No plays match the current filters.")).toBeVisible();
  await expect(selectFiltered).not.toBeChecked();
  await expect(selectFiltered).toBeDisabled();
  await expect(library.locator("#availableSelectionStatus")).toHaveText(/1 selected overall.*0 on this page/i);

  await search.fill("Four Verts");
  await expect(rows).toHaveText([/Four Verts/]);
  await expect(selectFiltered).toBeEnabled();
  await library.locator("#addSelectedBtn").click();
  await expect(page.locator("#scriptPlays")).toContainText("Buck Sweep");
  await expect(page.locator("#scriptPlays")).toContainText("Heavy");
});

test("Wristband tempo checkboxes follow native activation and stay checked after returning to the tab", async ({ page }) => {
  await goToTab(page, "wristband");
  const classic = page.locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]');
  if (await classic.isVisible()) await classic.click();
  const library = page.locator("#wbLibraryPane");
  if (!await library.isVisible()) await page.locator("#wbLibraryRailToggle").click();
  await library.locator("#toggleWbFiltersBtn").click();
  await library.getByRole("button", { name: "Toggle tempo filters" }).click();
  const fast = library.locator("#wbTempoFilters").getByRole("checkbox", { name: "Fast", exact: true });
  const badge = library.locator("#wbActiveFilterCount");
  const plays = library.locator("#wbAvailablePlays .play-name");

  await fast.click();
  await expect(fast).toBeChecked();
  await expect(badge).toHaveText("1");
  await expect(plays).toHaveText([/Buck Sweep/, /Bubble/]);

  await goToTab(page, "playbook");
  await goToTab(page, "wristband");
  await expect(fast).toBeChecked();
  await expect(badge).toHaveText("1");
  await expect(plays).toHaveText([/Buck Sweep/, /Bubble/]);

  await fast.press("Space");
  await expect(fast).not.toBeChecked();
  await expect(badge).toBeHidden();
  await expect(plays).toHaveCount(3);
});
