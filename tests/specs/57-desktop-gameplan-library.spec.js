const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Game Plan.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async () => {
    plays = [
      { id: "gp-library-counter", formation: "Trips", play: "Trail Counter", personnel: "11", type: "Run", tempo: "Fast", preferredHash: "L", goodVsMan: true, goodVsBear: true, notes: "Library landmark" },
      { id: "gp-library-read", formation: "Trips", play: "Option Read", personnel: "12", type: "Run", tempo: "Fast", preferredHash: "R", goodVsMan: true, goodVsOkie: true },
      { id: "gp-library-bubble", formation: "Trips", play: "Loop Bubble", personnel: "11", type: "Screen", tempo: "Huddle", preferredHash: "Left", goodVsBear: true, goodVsOkie: true },
      { id: "gp-library-flood", formation: "Doubles", play: "Wide Flood", personnel: "11", type: "Pass", tempo: "Fast", preferredHash: "R", goodVsMan: true },
      { id: "gp-library-slant", formation: "Doubles", play: "Quick Slant", personnel: "10", type: "Quick", tempo: "Huddle", goodVsOkie: true },
    ];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.customBoxes = [{ id: "library-audit-box", label: "Third Down Review" }];
    board.assignments["library-audit-box"] = [];
    board.boxLabels.Pass = "Dropback Calls";
    board.hiddenBoxes = ["Movement"];
    board.assignments.Screen = [plays[2]];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
  });
  await goToTab(page, "gameplan");
});

function getLibrary(page) {
  return page.getByRole("region", { name: "Game Plan play library" });
}

test("Game Plan library combines filters and preserves advanced typing and keyboard focus", async ({ page }, testInfo) => {
  const library = getLibrary(page);
  const count = library.locator(".gp-library-count");
  const search = library.getByRole("searchbox", { name: "Search Game Plan library" });
  const filters = library.getByRole("region", { name: "Play filters" });
  const filterButton = library.getByRole("button", { name: /^Filter\b/ });
  await expect(count).toHaveText("5 of 5");
  await search.fill("WIDE FLOOD");
  await expect(count).toHaveText("1 of 5");
  await expect(search).toBeFocused();
  await search.fill("does not exist");
  await expect(library.getByText("No plays match the current filters.")).toBeVisible();
  await library.getByRole("button", { name: /Add all visible to/i }).press("Enter");
  await expect(page.locator(".toast")).toContainText("No visible plays to add");
  await search.fill("");
  await expect(count).toHaveText("5 of 5");

  await filterButton.press("Enter");
  const formation = filters.locator("#gpFilterFormation");
  await formation.focus();
  await formation.selectOption("Trips");
  await expect(count).toHaveText("3 of 5");
  await expect(formation).toBeFocused();
  const personnel = filters.getByRole("button", { name: /Any Personnel Groups/ });
  await personnel.press("Enter");
  await filters.getByRole("checkbox", { name: "11", exact: true }).check();
  await expect(library.locator(".gp-play-row")).toHaveText([/Trail Counter/, /Loop Bubble/]);
  await filters.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(count).toHaveText("3 of 5");
  await page.keyboard.press("Escape");
  await expect(personnel).toBeFocused();
  await filters.getByRole("button", { name: "Man", exact: true }).press("Space");
  await expect(count).toHaveText("2 of 5");
  await filters.getByRole("button", { name: "Bear", exact: true }).press("Space");
  await expect(count).toHaveText("1 of 5");
  await filters.getByRole("button", { name: "Okie", exact: true }).press("Space");
  await expect(count).toHaveText("0 of 5");
  await page.locator('.gp-chip[data-arg="goodVsOkie"]').click();
  await expect(count).toHaveText("1 of 5");

  await filters.getByRole("button", { name: "Advanced" }).press("Space");
  const advancedText = filters.getByPlaceholder("Play name contains");
  await advancedText.fill("bubb");
  await expect(count).toHaveText("0 of 5");
  await expect(advancedText).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("trail");
  await expect(advancedText).toHaveValue("trail");
  await expect(count).toHaveText("1 of 5");
  await filters.getByTitle("Preferred hash").selectOption("Left");
  await expect(count).toHaveText("1 of 5");
  await filters.locator('[data-arg="tempo"]').selectOption("Huddle");
  await expect(count).toHaveText("0 of 5");
  await filters.locator('[data-arg="tempo"]').selectOption("Fast");
  await expect(library.locator(".gp-play-row")).toHaveText([/Trail Counter/]);
  await expect(filterButton).toHaveText("Filter (6)");
  await expect(library.getByRole("checkbox", { name: /Trail Counter/ })).toBeInViewport({ ratio: 1 });
  await expect(library.getByRole("button", { name: /Add selected to/i })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("library-filters.png"), animations: "disabled", scale: "css" });

  await filters.getByRole("button", { name: "Reset" }).press("Enter");
  await expect(count).toHaveText("5 of 5");
  await expect(filterButton).toHaveText("Filter");
  await expect(filters).toBeVisible();
  await expect(filters.getByRole("button", { name: "Reset" })).toBeFocused();
});

test("Game Plan library adds only the chosen selection and uses current board labels", async ({ page }, testInfo) => {
  const library = getLibrary(page);
  const count = library.locator(".gp-library-count");
  const search = library.getByRole("searchbox", { name: "Search Game Plan library" });
  const addSelected = library.getByRole("button", { name: /Add selected to/i });
  await expect(addSelected).toBeDisabled();
  await search.fill("trail");
  await expect(count).toHaveText("1 of 5");
  await library.getByRole("button", { name: "All visible", exact: true }).click();
  await expect(count).toHaveText("1 of 5 • 1 selected");
  await search.fill("option");
  await expect(count).toHaveText("1 of 5 • 1 selected");
  await library.getByRole("button", { name: /Invert/ }).click();
  await expect(count).toHaveText("1 of 5 • 2 selected");
  await library.getByRole("button", { name: /Invert/ }).click();
  await expect(count).toHaveText("1 of 5 • 1 selected");

  await addSelected.press("Enter");
  const picker = page.getByRole("dialog", { name: "Add to Box" });
  await expect(picker).toContainText("Add 1 selected play to which box?");
  await expect(picker.getByRole("button", { name: "Dropback Calls" })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Movement" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("selected-destination.png"), animations: "disabled", scale: "css" });
  await picker.getByRole("button", { name: "Cancel" }).click();
  await expect(picker).toBeHidden();
  await expect(count).toHaveText("1 of 5 • 1 selected");
  await expect(addSelected).toBeFocused();
  await addSelected.press("Enter");
  await picker.getByRole("button", { name: "Third Down Review" }).press("Enter");
  await expect(picker).toBeHidden();
  const destination = page.locator('.gp-box[data-box-id="library-audit-box"]');
  await expect(destination.locator(".gp-box-play")).toHaveText([/Trail Counter/]);
  await expect(count).toHaveText("1 of 5");

  await search.fill("");
  await expect(count).toHaveText("5 of 5");
  const option = library.getByRole("checkbox", { name: /Option Read/ });
  await option.press("Space");
  await expect(option).toBeChecked();
  await expect(option).toBeFocused();
  await library.getByRole("button", { name: /None/ }).click();
  await expect(addSelected).toBeDisabled();
  await library.getByRole("button", { name: /^Filter\b/ }).click();
  await library.getByRole("checkbox", { name: "Hide already drafted" }).check();
  await expect(count).toHaveText("3 of 5");
  await expect(library.locator(".gp-play-row")).toHaveText([/Option Read/, /Wide Flood/, /Quick Slant/]);

  await page.reload();
  await goToTab(page, "gameplan");
  await expect(destination.locator(".gp-box-play")).toHaveText([/Trail Counter/]);
});

test("Game Plan library rejects a destination picker from a replaced board", async ({ page }) => {
  const library = getLibrary(page);
  await library.getByRole("searchbox", { name: "Search Game Plan library" }).fill("trail");
  await expect(library.locator(".gp-library-count")).toHaveText("1 of 5");
  await library.getByRole("button", { name: /Add all visible to/i }).press("Enter");
  const picker = page.getByRole("dialog", { name: "Add Visible to Box" });
  const target = picker.getByRole("button", { name: "Third Down Review" });
  await expect(target).toBeVisible();
  await page.evaluate(() => {
    const replacement = _gpCreateEmptyBoard();
    replacement.sheetTitle = "Replacement Draft";
    _gpSaveBoards({ [_gpActiveOpponentKey()]: replacement });
    renderGamePlan();
  });
  await target.press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.locator(".toast")).toContainText("Game Plan changed");
  expect(await page.evaluate(() => _gpEnsureBoard().assignments["library-audit-box"])).toBeUndefined();
});
