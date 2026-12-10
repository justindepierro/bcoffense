const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const opponent = "Audit Film Log";
const charted = [
  { _id: "audit-a", week: "1", game: "North", quarter: 1, down: "1", distance: "10", offenseFormation: "Trips", offensePlayType: "Pass", defFront: "Even", defCoverage: "Cover 3", notes: "Boundary alert" },
  { _id: "audit-b", week: "2", game: "South", quarter: 2, down: "2", distance: "7", offenseFormation: "Wing", offensePlayType: "Run", defFront: "Bear", defCoverage: "Cover 1", notes: "Middle run" },
  { _id: "audit-c", week: "1", game: "North", quarter: 3, down: "1", distance: "5", offenseFormation: "Trips", offensePlayType: "Pass", defFront: "Bear", defCoverage: "Cover 1", notes: "Boundary motion" },
  { _id: "audit-d", week: "2", game: "South", quarter: 4, down: "3", distance: "12", offenseFormation: "Wing", offensePlayType: "Pass", defFront: "Bear", defCoverage: "Cover 3", notes: "Boundary switch" },
];

const scout = (page) => page.locator("#tendenciesContent");
const log = (page) => scout(page).locator("#tendenciesPlayLog");
const count = (page) => scout(page).locator(".td-play-count");
const numbers = (locator) => locator.locator(".td-play-num");

async function openFilmLog(page) {
  await goToTab(page, "tendencies");
  await scout(page).locator(".td-opponent-card").filter({ hasText: opponent })
    .locator('button[data-action="selectTendenciesOpponent"]').click();
  await scout(page).getByRole("button", { name: /Film Log/ }).first().click();
  await expect(count(page)).toHaveText("4 plays");
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Scout film log.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(({ opponent, charted }) => {
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "audit-film-log", name: opponent, plays: charted }]);
    loadTendencies();
    renderTendenciesHome();
  }, { opponent, charted });
  await openFilmLog(page);
});

test("Scout search and filters update visible rows, counts, and selected chips", async ({ page }, testInfo) => {
  const search = scout(page).locator("#tdSearchInput");
  const filter = scout(page).locator('button[data-action="toggleTdFilters"]').first();
  await search.fill(" boundary ");
  await expect(numbers(log(page))).toHaveText(["1", "3", "4"]);
  await expect(count(page)).toHaveText("3 of 4");
  await expect(filter.locator(".td-filter-badge")).toHaveText("1");
  await expect(search).toBeFocused();
  await filter.click();
  const panel = scout(page).getByRole("group", { name: "Play filters" });
  const bear = panel.getByRole("button", { name: "Bear 3", exact: true });
  const even = panel.getByRole("button", { name: "Even 1", exact: true });
  await bear.press("Space");
  await expect(bear).toHaveAttribute("aria-pressed", "true");
  await expect(bear).toBeFocused();
  await expect(numbers(log(page))).toHaveText(["3", "4"]);
  await expect(count(page)).toHaveText("2 of 4");
  await expect(filter.locator(".td-filter-badge")).toHaveText("2");
  await even.click();
  await expect(numbers(log(page))).toHaveText(["1", "3", "4"]);

  const coverOne = panel.getByRole("button", { name: "Cover 1 2", exact: true });
  await coverOne.click();
  await expect(numbers(log(page))).toHaveText("3");
  await page.screenshot({ path: testInfo.outputPath("scout-filters.png"), animations: "disabled", scale: "css" });
  await search.fill("unmatched term");
  await expect(log(page)).toContainText("No plays match your filters");
  await expect(count(page)).toHaveText("0 of 4");
  await log(page).getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(numbers(log(page))).toHaveText(["1", "2", "3", "4"]);
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(filter.locator(".td-filter-badge")).toBeHidden();
  await expect(coverOne).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(filter).toBeFocused();
});

test("Scout exposes every charted filter group with exact chip counts and matching rows", async ({ page }, testInfo) => {
  test.setTimeout(70_000);
  const options = {
    week: { 1: ["1", "3"], 2: ["2", "4"] },
    game: { North: ["1", "3"], South: ["2", "4"] },
    quarter: { 1: ["1"], 2: ["2"], 3: ["3"], 4: ["4"] },
    down: { 1: ["1", "3"], 2: ["2"], 3: ["4"] },
    hash: { L: ["1", "3"], M: ["2"], R: ["4"] },
    situation: { Base: ["1", "2"], "Two Minute": ["3", "4"] },
    offensePlayType: { Pass: ["1", "3", "4"], Run: ["2"] },
    offenseFormation: { Trips: ["1", "3"], Wing: ["2", "4"] },
    defFront: { Even: ["1"], Bear: ["2", "3", "4"] },
    defCoverage: { "Cover 1": ["2", "3"], "Cover 3": ["1", "4"] },
    defBlitz: { None: ["1", "4"], Mike: ["2", "3"] },
    defStunt: { None: ["1", "2"], Twist: ["3", "4"] },
    scoreState: { Tied: ["1", "2"], Ahead: ["3"], Behind: ["4"] },
    driveResult: { Punt: ["1", "4"], Touchdown: ["2", "3"] },
  };
  const details = [
    { hash: "L", situation: "Base", defBlitz: "None", defStunt: "None", scoreState: "Tied", driveResult: "Punt" },
    { hash: "M", situation: "Base", defBlitz: "Mike", defStunt: "None", scoreState: "Tied", driveResult: "Touchdown" },
    { hash: "L", situation: "Two Minute", defBlitz: "Mike", defStunt: "Twist", scoreState: "Ahead", driveResult: "Touchdown" },
    { hash: "R", situation: "Two Minute", defBlitz: "None", defStunt: "Twist", scoreState: "Behind", driveResult: "Punt" },
  ];
  await page.evaluate(({ opponent, calls }) => {
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "audit-film-log", name: opponent, plays: calls }]);
    loadTendencies();
    renderTendenciesHome();
  }, { opponent, calls: charted.map((call, index) => ({ ...call, ...details[index] })) });
  await openFilmLog(page);
  await scout(page).locator('#tdFiltersButton').press("Enter");
  const panel = scout(page).getByRole("group", { name: "Play filters" });
  await expect(panel.locator(".td-filter-section")).toHaveCount(Object.keys(options).length);
  const chip = (field, value) => panel.locator(`[data-key="${field}"][data-val="${value}"]`);
  for (const [field, choices] of Object.entries(options)) {
    await expect(panel.locator(`[data-key="${field}"]`), field).toHaveCount(Object.keys(choices).length);
    for (const [value, expected] of Object.entries(choices)) {
      const option = chip(field, value);
      await expect(option.getByText(String(expected.length), { exact: true })).toBeVisible();
      await option.click();
      await expect(option).toHaveAttribute("aria-pressed", "true");
      await expect(numbers(log(page)), `${field} = ${value}`).toHaveText(expected);
      await expect(count(page)).toHaveText(expected.length === 4 ? "4 plays" : `${expected.length} of 4`);
      await option.click();
      await expect(option).toHaveAttribute("aria-pressed", "false");
      await expect(numbers(log(page))).toHaveText(["1", "2", "3", "4"]);
    }
  }
  await chip("hash", "L").click();
  await chip("defBlitz", "Mike").click();
  await expect(numbers(log(page))).toHaveText("3");
  await chip("driveResult", "Punt").click();
  await expect(count(page)).toHaveText("0 of 4");
  await page.screenshot({ path: testInfo.outputPath("scout-filter-empty-intersection.png"), animations: "disabled", scale: "css" });
  await panel.getByRole("button", { name: "Clear All" }).click();
  await expect(numbers(log(page))).toHaveText(["1", "2", "3", "4"]);
  await expect(panel.locator(".td-filter-chip[aria-pressed='true']")).toHaveCount(0);
});

test("Scout columns align after toggles and reload and table headers sort by keyboard", async ({ page }, testInfo) => {
  const columns = scout(page).getByRole("button", { name: /Columns/ });
  const columnPanel = scout(page).locator("#tdColumnPanel");
  await expect(columnPanel).toBeHidden();
  await columns.press("Enter");
  await expect(columnPanel).toBeVisible();
  const hash = columnPanel.getByRole("checkbox", { name: "Hash", exact: true });
  const week = columnPanel.getByRole("checkbox", { name: "Wk", exact: true });
  await hash.uncheck();
  await week.check();
  await expect(log(page).getByRole("columnheader", { name: "Hash", exact: true })).toHaveCount(0);
  await expect(log(page).getByRole("columnheader", { name: "Wk", exact: true })).toBeVisible();
  await expect(log(page).locator('tbody tr:first-child td[data-label="Wk"]')).toHaveText("1");
  const down = log(page).getByRole("button", { name: "Down & Dist", exact: true });
  await down.press("Enter");
  await expect(log(page).getByRole("columnheader", { name: "Down & Dist", exact: true })).toHaveAttribute("aria-sort", "ascending");
  await expect(numbers(log(page))).toHaveText(["3", "1", "2", "4"]);
  await expect(down).toBeFocused();
  await down.press("Space");
  await expect(numbers(log(page))).toHaveText(["4", "2", "1", "3"]);
  await expect(log(page).getByRole("columnheader", { name: "Down & Dist", exact: true })).toHaveAttribute("aria-sort", "descending");

  const alignment = await log(page).locator("table").evaluate((table) => {
    const [header] = table.tHead.rows;
    const [body] = table.tBodies[0].rows;
    return [...header.cells].map((cell, i) => {
      const { left, right } = cell.getBoundingClientRect();
      const bodyCell = body.cells[i].getBoundingClientRect();
      return Math.max(Math.abs(left - bodyCell.left), Math.abs(right - bodyCell.right));
    });
  });
  expect(Math.max(...alignment)).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath("scout-columns-sort.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await dismissFirstUse(page);
  await openFilmLog(page);
  await expect(log(page).getByRole("columnheader", { name: "Hash", exact: true })).toHaveCount(0);
  await expect(log(page).getByRole("columnheader", { name: "Wk", exact: true })).toBeVisible();
});

test("Scout group selection and Select All Visible edit only the intended plays", async ({ page }, testInfo) => {
  const byGame = scout(page).getByRole("button", { name: /By Game/ });
  await byGame.click();
  await expect(byGame).toHaveAttribute("aria-pressed", "true");
  const north = log(page).locator(".td-game-group").filter({ hasText: "Wk 1 — North" });
  const south = log(page).locator(".td-game-group").filter({ hasText: "Wk 2 — South" });
  await expect(north.locator(".td-game-group-count")).toHaveText("2 plays");
  await expect(south.locator(".td-game-group-count")).toHaveText("2 plays");
  await expect(numbers(north)).toHaveText(["1", "3"]);
  await expect(numbers(south)).toHaveText(["2", "4"]);
  await scout(page).locator('button[data-action="enterBulkMode"]:visible').click();
  const bar = scout(page).locator(".td-bulk-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button", { name: /Bulk Edit Field/ })).toBeDisabled();
  const southHeader = south.locator("thead").getByRole("checkbox");
  await south.getByRole("checkbox", { name: "Select play 2", exact: true }).check();
  expect(await southHeader.evaluate((checkbox) => checkbox.indeterminate)).toBe(true);
  await southHeader.check();
  await expect(southHeader).toBeChecked();
  await expect(north.locator("tbody input:checked")).toHaveCount(0);
  await expect(south.locator("tbody input:checked")).toHaveCount(2);
  await expect(bar).toContainText("2 selected");
  await southHeader.uncheck();
  await expect(bar).toContainText("0 selected");
  await southHeader.check();
  await bar.getByRole("button", { name: "Deselect All", exact: true }).click();
  await expect(southHeader).not.toBeChecked();

  await scout(page).locator("#tdSearchInput").fill("boundary");
  await expect(count(page)).toHaveText("3 of 4");
  await bar.getByRole("button", { name: "Select All Visible", exact: true }).click();
  await expect(bar).toContainText("3 selected");
  await expect(log(page).locator("tbody input:checked")).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("scout-group-bulk.png"), animations: "disabled", scale: "css" });
  await bar.getByRole("button", { name: /Bulk Edit Field/ }).click();
  const fields = page.getByRole("dialog", { name: "Bulk Edit Field", exact: true });
  await fields.getByRole("button", { name: "Def Front", exact: true }).click();
  const values = page.getByRole("dialog", { name: "Bulk Edit", exact: true });
  await values.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(bar).toContainText("3 selected");
  expect(await page.evaluate(() => tendenciesOpponents[tendenciesCurrentOpponent].plays.map((play) => play.defFront))).toEqual(["Even", "Bear", "Bear", "Bear"]);
  await bar.getByRole("button", { name: /Bulk Edit Field/ }).click();
  await fields.getByRole("button", { name: "Def Front", exact: true }).click();
  await values.getByRole("button", { name: "Odd", exact: true }).click();
  await expect(bar).toBeHidden();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES)[0].plays.map((play) => play.defFront))).toEqual(["Odd", "Bear", "Odd", "Odd"]);

  await scout(page).locator('button[data-action="enterBulkMode"]:visible').click();
  await bar.getByRole("button", { name: "Select All Visible", exact: true }).click();
  await bar.getByRole("button", { name: /Bulk Edit Field/ }).click();
  await fields.getByRole("button", { name: "Game", exact: true }).click();
  await values.getByRole("textbox").fill("Updated film");
  await values.getByRole("textbox").press("Enter");
  await expect(bar).toBeHidden();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES)[0].plays.map((play) => play.game))).toEqual(["Updated film", "South", "Updated film", "Updated film"]);
});

test("Scout bulk deletion preserves edits made while confirmation is open", async ({ page }) => {
  await scout(page).locator('button[data-action="enterBulkMode"]:visible').click();
  const bar = scout(page).locator(".td-bulk-bar");
  await log(page).getByRole("checkbox", { name: "Select play 2", exact: true }).check();
  await bar.getByRole("button", { name: /Delete Selected/ }).click();
  const dialog = page.getByRole("dialog", { name: "Bulk Delete", exact: true });
  await expect(dialog).toContainText("Delete 1 selected play?");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(bar).toContainText("1 selected");
  await expect(count(page)).toHaveText("4 plays");

  await bar.getByRole("button", { name: /Delete Selected/ }).click();
  await page.evaluate(() => {
    tendenciesOpponents[tendenciesCurrentOpponent].plays[1].notes = "New concern from the film session";
    saveTendencies();
  });
  await dialog.getByRole("button", { name: "Delete All", exact: true }).click();
  await expect(page.locator(".toast").filter({ hasText: "The selected plays changed. Review the Film Log and try again." })).toBeVisible();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES)[0].plays)).toHaveLength(4);
  await expect(bar).toBeHidden();

  await scout(page).locator('button[data-action="enterBulkMode"]:visible').click();
  await log(page).getByRole("checkbox", { name: "Select play 2", exact: true }).check();
  await bar.getByRole("button", { name: /Delete Selected/ }).click();
  await dialog.getByRole("button", { name: "Delete All", exact: true }).click();
  await expect(count(page)).toHaveText("3 plays");
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES)[0].plays.map((play) => play._id))).toEqual(["audit-a", "audit-c", "audit-d"]);
});
