const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

function scout(page) {
  return page.locator("#tendenciesContent");
}

function visibleAction(page, name) {
  return scout(page).locator(`[data-action="${name}"]:visible`);
}

function readChart(page) {
  return page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []).find((opponent) => opponent.id === "audit-chart").plays);
}

async function done(page) {
  await page.getByRole("dialog", { name: /Play Saved/ }).getByRole("button", { name: "Done", exact: true }).click();
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop scouting report.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "tendencies");
  await page.evaluate(() => {
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "audit-chart", name: "Chart Audit", plays: [] }]);
    loadTendencies();
    renderTendenciesHome();
  });
  await scout(page).locator('[data-action="selectTendenciesOpponent"]').click();
  await expect(scout(page).getByRole("heading", { name: /Chart Audit — Film Log/ })).toBeVisible();
});

test("Wizard supports keyboard controls, back and skip, and saves the charted values", async ({ page }, testInfo) => {
  const panel = scout(page);
  const wizard = panel.locator(".td-wizard");
  const stepTitle = wizard.locator(".td-step-title");
  await visibleAction(page, "startNewPlay").click();
  await expect(stepTitle).toContainText("Game Info");
  await wizard.getByPlaceholder("e.g. 1", { exact: true }).fill('Week "2" & <East>');
  await wizard.getByPlaceholder("e.g. vs State").fill("vs. Eagles");
  const quarter = wizard.locator('[data-action="setWizardField"][data-key="quarter"][data-val="2"]');
  await quarter.press("Enter");
  await expect(quarter).toHaveAttribute("aria-pressed", "true");
  await expect(quarter).toBeFocused();
  await expect(stepTitle).toContainText("Game Info");

  await wizard.getByRole("button", { name: /Next/ }).press("Enter");
  await expect(stepTitle).toContainText("Field Position");
  await wizard.locator('[data-key="down"][data-val="3"]').click();
  await wizard.getByRole("button", { name: "← Back", exact: true }).click();
  await expect(wizard.getByPlaceholder("e.g. 1", { exact: true })).toHaveValue('Week "2" & <East>');
  await expect(quarter).toHaveAttribute("aria-pressed", "true");
  await wizard.getByRole("button", { name: "Offense Info", exact: true }).press("Enter");
  await expect(stepTitle).toContainText("Offense Info");
  await wizard.getByRole("button", { name: /Skip/ }).press("Enter");
  await expect(stepTitle).toContainText("Defense Info");
  await wizard.locator('[data-key="defFront"][data-val="4-2-5"]').click();
  const customCoverage = wizard.locator("#custom_defCoverage");
  await customCoverage.fill('Quarter "Check" & <Cloud>');
  await customCoverage.press("Enter");
  await expect(customCoverage).toHaveValue('Quarter "Check" & <Cloud>');
  await expect(wizard.locator(".td-current-val").filter({ hasText: 'Quarter "Check" & <Cloud>' })).toBeVisible();
  await wizard.getByRole("button", { name: /Next/ }).click();
  await expect(stepTitle).toContainText("Key Players");
  await wizard.getByRole("button", { name: /Skip/ }).click();
  await expect(stepTitle).toContainText("Extras");
  await expect(wizard.getByRole("button", { name: /Skip/ })).toHaveCount(0);
  const notes = 'On <2 & 3>, call "Cloud".\nKeep the safety high.';
  await wizard.getByPlaceholder("Observations, tendencies, notes…").fill(notes);
  await page.screenshot({ path: testInfo.outputPath("charting-wizard-extras.png"), animations: "disabled" });
  await wizard.getByRole("button", { name: /Save Play/ }).press("Enter");
  await done(page);
  await expect(panel.locator(".td-table tbody tr")).toHaveCount(1);
  const [play] = await readChart(page);
  expect(play).toMatchObject({ week: 'Week "2" & <East>', game: "vs. Eagles", quarter: "2", down: "3", offensePlayType: "", defFront: "4-2-5", defCoverage: 'Quarter "Check" & <Cloud>', notes });
  expect(play._id).toBeTruthy();
});

test("Quick Chart templates update visible controls, keep other values, and save", async ({ page }, testInfo) => {
  await visibleAction(page, "toggleRapidMode").click();
  await visibleAction(page, "startNewPlay").click();
  const rapid = scout(page).locator(".td-rapid");
  await expect(rapid.getByRole("heading", { name: /Rapid Chart — All Fields/ })).toBeVisible();
  const game = rapid.getByPlaceholder("e.g. vs State");
  await game.fill("vs. Knights");
  await game.press("Enter");
  await expect(game).toHaveValue("vs. Knights");
  await rapid.getByRole("button", { name: "4-3 / Cover 2", exact: true }).press("Enter");
  await expect(rapid.locator('[data-key="defFront"][data-val="4-3"]')).toHaveClass(/\bselected\b/);
  await expect(rapid.locator('[data-key="defCoverage"][data-val="Cover 2"]')).toHaveClass(/\bselected\b/);
  const template = rapid.getByRole("button", { name: "Odd / Quarters", exact: true });
  await template.press("Enter");
  await expect(template).toBeFocused();
  await expect(template).toHaveAttribute("aria-pressed", "true");
  await expect(rapid.locator('[data-key="defFront"][data-val="Odd"]')).toHaveAttribute("aria-pressed", "true");
  await expect(rapid.locator('[data-key="defCoverage"][data-val="Quarters"]')).toHaveAttribute("aria-pressed", "true");
  await expect(rapid.getByRole("button", { name: /Save Play/ })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("charting-rapid-template.png"), animations: "disabled" });
  const notes = rapid.getByRole("textbox", { name: "Notes", exact: true });
  const panel = page.locator("#tendencies");
  await panel.evaluate((element) => { element.scrollTop = element.scrollHeight / 2; });
  await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(500);
  await notes.fill("Near the boundary");
  await expect(rapid.getByRole("button", { name: /Save Play/ })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("charting-rapid-fields.png"), animations: "disabled" });
  await rapid.getByRole("button", { name: /Save Play/ }).click();
  await done(page);
  expect(await readChart(page)).toMatchObject([{ game: "vs. Knights", defFront: "Odd", defCoverage: "Quarters", notes: "Near the boundary" }]);
});

async function startWithRows(page) {
  await page.evaluate(() => {
    const opp = tendenciesOpponents[tendenciesCurrentOpponent];
    opp.plays = [
      { _id: "chart-first", offensePlayType: "Pass", defCoverage: "Cover 2", notes: "Opening play" },
      { _id: "chart-second", offensePlayType: "Run", defCoverage: "Cover 3", notes: "Second play" },
    ];
    saveTendencies();
    renderOpponentDetail();
  });
}

test("Edited, duplicated, and deleted plays stay correct through Undo, Redo, and reload", async ({ page }) => {
  await startWithRows(page);
  const panel = scout(page);
  const rows = panel.locator(".td-table tbody tr");
  await rows.nth(1).locator('[data-action="editTendenciesPlay"]').click();
  const wizard = panel.locator(".td-wizard");
  await expect(wizard).toContainText("Edit Play");
  await wizard.getByRole("button", { name: "Defense Info", exact: true }).click();
  await expect(wizard.locator('[data-key="defCoverage"][data-val="Cover 3"]')).toHaveAttribute("aria-pressed", "true");
  await wizard.getByRole("button", { name: /Skip/ }).click();
  await wizard.getByRole("button", { name: "Extras", exact: true }).click();
  const notes = wizard.getByPlaceholder("Observations, tendencies, notes…");
  await expect(notes).toHaveValue("Second play");
  await notes.fill("Updated second play");
  await wizard.getByRole("button", { name: /Save Play/ }).click();
  await done(page);
  expect(await readChart(page)).toMatchObject([{ _id: "chart-first", notes: "Opening play" }, { _id: "chart-second", defCoverage: "Cover 3", notes: "Updated second play" }]);

  await rows.nth(1).locator('[data-action="duplicateTendenciesPlay"]').click();
  await expect(rows).toHaveCount(3);
  const duplicate = (await readChart(page))[2];
  expect(duplicate).toMatchObject({ offensePlayType: "Run", defCoverage: "Cover 3", notes: "Updated second play" });
  expect(duplicate._id).toBeTruthy();
  expect(duplicate._id).not.toBe("chart-second");

  const remove = rows.nth(1).locator('[data-action="deleteTendenciesPlay"]');
  const confirm = page.getByRole("dialog", { name: "Delete Play", exact: true });
  await remove.press("Enter");
  await expect(confirm).toContainText("Delete play #2?");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remove).toBeFocused();
  await expect(rows).toHaveCount(3);
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rows).toHaveCount(2);
  expect((await readChart(page)).map((play) => play._id)).toEqual(["chart-first", duplicate._id]);

  await visibleAction(page, "undoTendencies").click();
  await expect(rows).toHaveCount(3);
  expect((await readChart(page)).map((play) => play._id)).toEqual(["chart-first", "chart-second", duplicate._id]);
  await visibleAction(page, "redoTendencies").click();
  await expect(rows).toHaveCount(2);
  expect((await readChart(page)).map((play) => play._id)).toEqual(["chart-first", duplicate._id]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "tendencies");
  expect((await readChart(page)).map((play) => play._id)).toEqual(["chart-first", duplicate._id]);
});

test("A pending row deletion keeps a newer film log intact", async ({ page }) => {
  await startWithRows(page);
  await scout(page).locator('.td-table tbody tr').nth(1).locator('[data-action="deleteTendenciesPlay"]').click();
  const confirm = page.getByRole("dialog", { name: "Delete Play", exact: true });
  await expect(confirm).toContainText("Delete play #2?");
  await page.evaluate(() => {
    const opp = tendenciesOpponents[tendenciesCurrentOpponent];
    opp.plays = [opp.plays[1], opp.plays[0], { _id: "chart-third", notes: "Synced after review" }];
    saveTendencies();
  });
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  expect((await readChart(page)).map((play) => play._id)).toEqual(["chart-second", "chart-first", "chart-third"]);
  await expect(page.getByText(/film log changed/i).last()).toBeVisible();
});
