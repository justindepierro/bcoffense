const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

async function openDashboard(page) {
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page.getByRole("menuitem", { name: "Dashboard", exact: true }).click();
  await expect(page.locator("#dashboard")).toHaveClass(/\bactive\b/);
  await expect(page.locator(".dash-week-actions")).toBeVisible();
}

async function reverseScoutOrder(page) {
  await page.evaluate(() => {
    const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []).reverse();
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
    tendenciesOpponents = opponents;
  });
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Game Week.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(() => {
    const opponents = [
      { name: "Audit North", plays: [] },
      { id: "audit-south", name: "Audit South", plays: [] },
    ];
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
    setGameWeek(0, "Week 7");
    const north = _gpCreateEmptyBoard();
    north.sheetTitle = "North game plan";
    const south = _gpCreateEmptyBoard();
    south.sheetTitle = "South game plan";
    _gpSaveBoards({ "Audit North": north, "Audit South": south });
  });
  await openDashboard(page);
});

test("Resume Week returns to the last work tab after visiting Dashboard", async ({ page }) => {
  const dashboard = page.locator("#dashboard");
  await dashboard.getByRole("button", { name: /Script Calls/ }).click();
  await expect(page.locator("#script")).toHaveClass(/\bactive\b/);
  await openDashboard(page);
  await dashboard.getByRole("button", { name: "Resume Week", exact: true }).click();
  await expect(page.locator("#script")).toHaveClass(/\bactive\b/);

  await openDashboard(page);
  const opponent = dashboard.locator("#dashOpponentSelect");
  await opponent.selectOption("1");
  await expect(page.locator("#gwBarOpponent")).toHaveText("Audit South");
  await opponent.selectOption("0");
  await expect(page.locator("#gwBarOpponent")).toHaveText("Audit North");
  await expect(page.locator("#script")).toHaveClass(/\bactive\b/);
});

test("Game Week actions retain the selected opponent and reopen the linked work", async ({ page }, testInfo) => {
  const dashboard = page.locator("#dashboard");
  const button = (name) => dashboard.getByRole("button", { name, exact: typeof name === "string" });
  const week = page.locator("#dashWeekLabel");
  const contextBar = page.locator("#gameWeekBar");
  await expect(contextBar).toContainText("Audit North");
  await button("Archives").click();
  const archive = page.getByRole("dialog", { name: "Game Week Archive" });
  await expect(archive).toContainText("No archived game weeks.");
  await archive.getByRole("button", { name: "OK" }).click();

  await button("Start New Week").click();
  const newWeekConfirm = page.getByRole("dialog", { name: "Start New Game Week" });
  await newWeekConfirm.getByRole("button", { name: "Keep Current" }).click();
  await expect(week).toHaveValue("Week 7");

  await button("Start New Week").click();
  await newWeekConfirm.getByRole("button", { name: "Start New Week" }).click();
  const newWeekInput = page.getByRole("dialog", { name: "New Game Week", exact: true }).getByRole("textbox");
  await expect(newWeekInput).toBeFocused();
  await newWeekInput.fill("  Week 8  ");
  await newWeekInput.press("Enter");
  const opponentPicker = page.getByRole("dialog", { name: "New Game Week — Opponent" });
  await expect(opponentPicker).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("new-week-opponent.png"), animations: "disabled", scale: "css" });
  // A synced scout list can reorder before a week action is confirmed.
  await reverseScoutOrder(page);
  await opponentPicker.getByRole("button", { name: "Audit South", exact: true }).press("Enter");
  await expect(week).toHaveValue("Week 8");
  await expect(contextBar).toContainText("Audit South");

  await button("Scouting").click();
  await expect(page.locator("#tendencies")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#tendenciesContent").getByRole("heading", { name: /Audit South — Film Log/ })).toBeVisible();
  await openDashboard(page);
  await button("Resume Week").click();
  await expect(page.locator("#tendenciesContent").getByRole("heading", { name: /Audit South — Film Log/ })).toBeVisible();
  await openDashboard(page);

  await button("Open Game Plan").click();
  await expect(page.locator("#gameplan .gp-cmd-title")).toHaveText("South game plan");
  await openDashboard(page);

  await button("Duplicate Week").click();
  const duplicate = page.getByRole("dialog", { name: "Duplicate Game Week" });
  await expect(duplicate.getByRole("textbox")).toHaveValue("Week 8 (Rematch)");
  await duplicate.getByRole("button", { name: "Cancel" }).click();
  await expect(week).toHaveValue("Week 8");
  await button("Duplicate Week").click();
  await duplicate.getByRole("textbox").fill("Week 12 Rematch");
  await reverseScoutOrder(page);
  await duplicate.getByRole("button", { name: "OK" }).click();
  await expect(week).toHaveValue("Week 12 Rematch");
  await expect(contextBar).toContainText("Audit South");

  const notes = dashboard.locator("#dashNotesArea");
  await notes.fill("Check South's third-down pressure.");
  await expect.poll(() => page.evaluate(() => getGameWeek().notes)).toBe("Check South's third-down pressure.");
  await button("Archive Week").click();
  await expect(page.locator(".toast.show")).toContainText("Game week archived");

  await reverseScoutOrder(page);
  await page.evaluate(() => {
    setGameWeek(1, "North rebuild");
    requestRenderDashboard();
  });
  await expect(week).toHaveValue("North rebuild");
  await expect(contextBar).toContainText("Audit North");
  await button(/Board Calls/).click();
  await expect(page.locator("#gameplan .gp-cmd-title")).toHaveText("North game plan");
  await openDashboard(page);

  const archivedWeek = archive.getByRole("button", { name: /Audit South — Week 12 Rematch/ });
  const restore = page.getByRole("dialog", { name: "Restore Game Week" });
  await button("Archives").click();
  await expect(archivedWeek).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("game-week-archive.png"), animations: "disabled", scale: "css" });
  await archivedWeek.click();
  await restore.getByRole("button", { name: "Cancel" }).click();
  await expect(week).toHaveValue("North rebuild");

  await button("Archives").click();
  await archivedWeek.click();
  await restore.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(week).toHaveValue("Week 12 Rematch");
  await expect(contextBar).toContainText("Audit North");
  await expect(notes).toHaveValue("Check South's third-down pressure.");
  expect(await page.evaluate(() => getGameWeek().opponentIndex)).toBe(1);

  await dashboard.locator("#dashCommandCenter").getByRole("button", { name: "Scouting", exact: true }).click();
  await expect(page.locator("#tendenciesContent").getByRole("heading", { name: /Audit South — Film Log/ })).toBeVisible();
  await expect(contextBar).toContainText("Audit North");
  await openDashboard(page);

  await button(/Board Calls/).click();
  const board = page.getByRole("dialog", { name: "Archived Game Plan", exact: true });
  await expect(board).toContainText("South game plan");
  await board.getByRole("button", { name: "Close", exact: true }).click();
  for (const [metric, title] of [[/Script Calls/, "Archived Practice Script"], [/Wristband/, "Archived Wristband"], [/Sheet Calls/, "Archived Call Sheet"]]) {
    await dashboard.locator(".dash-command-metrics").getByRole("button", { name: metric }).click();
    const preview = page.getByRole("dialog", { name: title, exact: true });
    await expect(preview).toBeVisible();
    await expect(dashboard).toHaveClass(/\bactive\b/);
    await preview.getByRole("button", { name: "Close", exact: true }).click();
  }

  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await expect(dashboard).toHaveClass(/\bactive\b/);
  await expect(week).toHaveValue("Week 12 Rematch");
  await expect(contextBar).toContainText("Audit North");
  await expect(notes).toHaveValue("Check South's third-down pressure.");
  await page.screenshot({ path: testInfo.outputPath("restored-game-week.png"), animations: "disabled", scale: "css" });
});
