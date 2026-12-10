const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable playbook and practice data.");

const bulkCalls = Array.from({ length: 53 }, (_, index) => `Install Counter ${String(index + 1).padStart(2, "0")}`);
const initialPractice = ["Team Audit", "Team Warmup", "Group Audit", "Group Warmup"];
const practiceRows = (page) => page.locator("#scriptPlays .period-header-wrapper, #scriptPlays .script-item[data-idx]:not(.period-header)");
const libraryRows = (library) => library.locator("#availablePlays .script-library-row");
const periodDialog = (page) => page.getByRole("dialog", { name: /Add To Period/i });

async function visiblePractice(page) {
  return practiceRows(page).evaluateAll((rows) => rows.map((row) =>
    row.querySelector(".ph-label-input")?.value || row.querySelector(".full-call")?.textContent.trim(),
  ));
}

async function setRunFilter(library) {
  await library.locator("#toggleFiltersBtn").press("Enter");
  await library.locator(".checkbox-filters-title").filter({ hasText: "Play Type" }).click();
  const run = library.locator("#scriptTypeFilters").getByRole("checkbox", { name: "Run", exact: true });
  await run.press("Space");
  await expect(run).toBeChecked();
  return run;
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Play Library only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate((calls) => {
    plays = calls.map((play, index) => ({ id: `library-${index}`, formation: "Trips", play, type: "Run", personnel: "11" }));
    plays[0].personnelVariants = [{ id: "library-heavy", personnel: "12", overrides: { formation: "Heavy" } }];
    plays.push(
      { id: "library-pass", formation: "Trips", play: "Install Counter Throw", type: "Pass", personnel: "11" },
      { id: "library-wing", formation: "Wing", play: "Install Counter Wing", type: "Run", personnel: "21" },
    );
    invalidateFilterCache();
    populateFilters();
    script = [
      { id: "library-team", isSeparator: true, label: "Team Audit", minutes: 12 },
      { id: "library-team-warmup", play: "Team Warmup", reps: 1 },
      { id: "library-group", isSeparator: true, label: "Group Audit", minutes: 8 },
      { id: "library-group-warmup", play: "Group Warmup", reps: 1 },
    ];
    renderScript();
  }, bulkCalls);
  await goToTab(page, "script");
  if (!await page.locator("#scriptPlayRail").isVisible()) await page.locator("#scriptPlayRailToggle").click();
  await expect(page.locator("#scriptPlayRail")).toBeVisible();
});

test("the page checkbox and selected count keep different pages and hidden selections clear", async ({ page }, info) => {
  const library = page.locator("#scriptPlayRail");
  const rows = libraryRows(library);
  const search = library.locator("#scriptSearchPlay");
  await setRunFilter(library);
  await library.locator("#scriptFilterFormation").selectOption("Trips");
  await search.fill("Install Counter");
  const selectPage = library.locator("#selectAllAvailable");
  const addSelected = library.locator("#addSelectedBtn");
  const count = library.locator("#availableSelectionStatus");
  await expect(library.locator("#addAllFilteredBtn")).toContainText("(53)");
  await expect(count).toHaveText("53 ranked matches • 50 on this page");
  await expect(library.locator("#availPager")).toContainText("1–50 of 53");
  const first = rows.first().getByRole("checkbox");
  await first.press("Space");
  await expect(first).toBeChecked();
  await expect(first).toBeFocused();
  await selectPage.press("Space");
  await expect(selectPage).toHaveAccessibleName("Select page");
  await expect(addSelected).toContainText("(50)");

  await library.locator('#availPager [data-action="availPageNext"]').press("Enter");
  await expect(rows).toHaveCount(3);
  await expect(selectPage).not.toBeChecked();
  await expect(count).toHaveText("50 selected overall • 0 on this page");
  const previous = library.getByRole("button", { name: "Previous page" });
  await expect(previous).toBeFocused();
  await selectPage.press("Space");
  await expect(addSelected).toContainText("(53)");
  await selectPage.press("Space");
  await expect(addSelected).toContainText("(50)");
  await previous.press("Enter");
  await expect(selectPage).toBeChecked();
  await selectPage.press("Space");
  await expect(addSelected).toBeDisabled();

  await first.press("Space");
  await search.fill("Install Counter 53");
  await expect(rows.locator(".play-name")).toHaveText(["Trips Install Counter 53"]);
  await expect(count).toHaveText("1 selected overall • 0 on this page");
  await rows.getByRole("checkbox").press("Space");
  await expect(count).toHaveText("2 selected overall • 1 on this page");
  await addSelected.press("Enter");
  const picker = periodDialog(page);
  await expect(picker).toContainText("these 2 plays");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(addSelected).toBeFocused();
  await expect(addSelected).toContainText("(2)");
  expect(await visiblePractice(page)).toEqual(initialPractice);

  await addSelected.press("Enter");
  await picker.getByRole("button", { name: /Group Audit/ }).press("Enter");
  await expect(addSelected).toBeDisabled();
  await expect(library.locator("#addAllFilteredBtn")).toBeFocused();
  await expect(rows.getByText("✓ On")).toBeVisible();
  await expect(search).toHaveValue("Install Counter 53");
  await expect.poll(() => visiblePractice(page)).toEqual([
    ...initialPractice, "Trips Install Counter 01", "Trips Install Counter 53",
  ]);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("selected-calls-added-to-group.png"), animations: "disabled", scale: "css" });
  await library.getByRole("button", { name: "Clear search", exact: true }).press("Enter");
  await expect(search).toHaveValue("");
  await expect(library.locator("#addAllFilteredBtn")).toContainText("(53)");
});

test("Add Filtered can be cancelled at either step and marks the entire ordered result on Script", async ({ page }, info) => {
  const library = page.locator("#scriptPlayRail");
  const rows = libraryRows(library);
  const run = await setRunFilter(library);
  const formation = library.locator("#scriptFilterFormation");
  await formation.selectOption("Trips");
  const search = library.locator("#scriptSearchPlay");
  await search.fill("Install Counter");
  const filtered = library.locator("#addAllFilteredBtn");
  await expect(filtered).toContainText("(53)");
  await library.locator('#availPager [data-action="availPageNext"]').press("Enter");
  const confirmation = page.getByRole("dialog", { name: "Add All Plays" });
  const picker = periodDialog(page);

  await filtered.press("Enter");
  await expect(confirmation).toContainText("53 filtered plays");
  await confirmation.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(filtered).toBeFocused();
  expect(await visiblePractice(page)).toEqual(initialPractice);

  await filtered.press("Enter");
  await confirmation.getByRole("button", { name: "Add All" }).press("Enter");
  await expect(picker).toContainText("these 53 plays");
  await picker.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(filtered).toBeFocused();
  expect(await visiblePractice(page)).toEqual(initialPractice);

  await filtered.press("Enter");
  await confirmation.getByRole("button", { name: "Add All" }).press("Enter");
  await picker.getByRole("button", { name: /Team Audit/ }).press("Enter");
  await expect.poll(() => visiblePractice(page)).toEqual([
    "Team Audit", "Team Warmup", ...bulkCalls.map((call) => `Trips ${call}`), "Group Audit", "Group Warmup",
  ]);
  await expect(rows.locator(".in-script-badge:visible")).toHaveCount(3);
  await expect(library.locator("#availPager")).toContainText("51–53 of 53");
  await expect(search).toHaveValue("Install Counter");
  await expect(formation).toHaveValue("Trips");
  await expect(run).toBeChecked();
  await library.locator('#availPager [data-action="availPagePrev"]').click();
  await expect(rows.locator(".in-script-badge:visible")).toHaveCount(50);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("filtered-calls-added-to-team.png"), animations: "disabled", scale: "css" });
});

test("a library row adds the displayed personnel variant and marks only that version on Script", async ({ page }, info) => {
  const library = page.locator("#scriptPlayRail");
  const search = library.locator("#scriptSearchPlay");
  const row = libraryRows(library);
  await search.fill("personnel:12");
  await expect(row.locator(".play-name")).toHaveText(["Heavy Install Counter 01"]);
  const add = row.getByRole("button", { name: "Add Heavy Install Counter 01 to script" });
  await add.press("Enter");
  const rowMenu = page.locator(".available-add-menu");
  await expect(rowMenu.getByRole("button", { name: /Team Audit/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rowMenu).toBeHidden();
  await expect(add).toBeFocused();

  await add.press("Enter");
  await rowMenu.getByRole("button", { name: /Group Audit/ }).press("Enter");
  await expect(row.getByText("✓ On")).toBeVisible();
  await expect.poll(() => visiblePractice(page)).toEqual([...initialPractice, "Heavy Install Counter 01"]);
  await expect(add).toBeFocused();
  await search.fill("personnel:11 Install Counter 01");
  await expect(row.locator(".play-name")).toHaveText(["Trips Install Counter 01"]);
  await expect(row.getByText("✓ On")).toBeHidden();
  await search.fill("personnel:12");
  await expect(row.getByText("✓ On")).toBeVisible();
  await page.screenshot({ path: info.outputPath("approved-library-variant.png"), animations: "disabled", scale: "css" });
});

test("rapid filter submission and a changed destination cannot insert the wrong calls", async ({ page }) => {
  const library = page.locator("#scriptPlayRail");
  await expect(library.locator("#addAllFilteredBtn")).toContainText("(55)");
  // Submit in the same browser task as the input event to cover the debounce window.
  await page.evaluate(() => {
    const input = document.getElementById("scriptSearchPlay");
    input.value = "Install Counter 53";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("addAllFilteredBtn").click();
  });
  const confirmation = page.getByRole("dialog", { name: "Add All Plays" });
  await expect(confirmation).toContainText("1 filtered play");
  await confirmation.getByRole("button", { name: "Add All" }).press("Enter");
  const team = periodDialog(page).getByRole("button", { name: /Team Audit/ });
  await expect(team).toBeVisible();
  // Simulate a workspace update reordering the periods while the picker is open.
  await page.evaluate(() => {
    script = [...script.slice(2), ...script.slice(0, 2)];
    renderScript();
  });
  await team.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("The script changed while choosing a period");
  expect(await visiblePractice(page)).toEqual(["Group Audit", "Group Warmup", "Team Audit", "Team Warmup"]);
});
