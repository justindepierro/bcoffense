const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6500 });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop coach workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
});

test("Call Sheet suggestions add the chosen calls to the exact category and hash", async ({ page }, info) => {
  await goToTab(page, "callsheet");
  await page.evaluate(async () => {
    const source = { type: "Run", personnel: "11", formation: "Trips", preferredDown: "2", preferredDistance: "Medium" };
    plays = [
      { ...source, id: "suggest-counter", play: "Check Counter", preferredDown: "2nd / 3rd", preferredDistance: "Medium / Long" },
      { ...source, id: "suggest-sweep", play: "Check Sweep" },
      { ...source, id: "outside", play: "Library only" },
      { ...source, id: "parked", play: "Parked call" },
    ];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const opponents = [{ id: "suggest-audit-owls", name: "Suggestion Owls", plays: [
      { down: "2", distance: "5", defFront: "Even", defCoverage: "Cover 3", defBlitz: "Mike" },
    ] }];
    tendenciesOpponents = opponents;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
    setGameWeek(0, "Suggestion week");
    const board = _gpCreateEmptyBoard();
    board.assignments[GP_HOLDING_ID] = [plays[3]];
    board.assignments.Run = [
      ...plays.slice(0, 2),
      { ...source, play: "Wrong down", preferredDown: "3" },
      { ...source, play: "Wrong distance", preferredDistance: "Long" },
    ];
    _gpSaveBoards({ "Suggestion Owls": board });
    callSheet["2nd-medium"] = { left: [], right: [] };
    callSheet["2nd-long"] = { left: [{ id: "suggest-decoy", play: "Keep Separate", type: "Run" }], right: [] };
    saveCallSheet();
    renderCallSheet();
  });
  await page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Scouting Intel", exact: true }).press("Enter");
  const category = page.locator('#callSheetGrid .callsheet-category[data-category="2nd-medium"]');
  const suggestions = category.getByRole("button", { name: "Smart play suggestions", exact: true });
  await suggestions.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Smart Suggestions — 2nd Down Medium (4-6)" });
  await expect(dialog.locator(".cs-suggest-intel")).toContainText("Suggestion Owls");
  await expect(dialog.locator(".cs-suggest-intel")).toContainText(/\b1 play\b/);
  await expect(dialog.locator(".cs-suggest-intel")).toContainText("Cover 3");
  const card = (name) => dialog.locator(".cs-suggest-item").filter({ hasText: name });
  await expect(dialog.locator(".cs-suggest-item")).toHaveCount(2);
  await expect(card("Check Counter").locator(".cs-suggest-score")).toHaveText("50");
  await dialog.getByRole("button", { name: "Find More Plays" }).click();
  await expect(dialog.locator(".cs-suggest-item")).toHaveCount(1);
  await expect(card("Library only")).toBeVisible();
  await dialog.getByRole("button", { name: "Back to Drafted" }).click();
  await card("Check Sweep").getByRole("button", { name: "← L", exact: true }).click();
  await expect(card("Check Sweep")).toContainText("On Sheet");
  await expect(card("Check Sweep").getByRole("button")).toHaveCount(0);
  await card("Check Counter").getByRole("button", { name: "R →", exact: true }).press("Enter");
  await expect(card("Check Counter")).toContainText("On Sheet");
  await expect(card("Check Counter").getByRole("button")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("smart-suggestions-after-add.png"), animations: "disabled", scale: "css" });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();

  const checkSavedRows = async () => {
    await expect(category.locator('[data-drop="csHashDrop"][data-hash="left"]')).toContainText("Check Sweep");
    await expect(category.locator('[data-drop="csHashDrop"][data-hash="right"]')).toContainText("Check Counter");
    expect(await page.evaluate(() => {
      const ids = (categoryId) => Object.fromEntries(["left", "right"].map((hash) =>
        [hash, callSheet[categoryId][hash].map((play) => play.id)]));
      return { selected: ids("2nd-medium"), untouched: ids("2nd-long") };
    })).toEqual({ selected: { left: ["suggest-sweep"], right: ["suggest-counter"] },
      untouched: { left: ["suggest-decoy"], right: [] } });
  };
  await checkSavedRows();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await checkSavedRows();
});

test("Game Plan Bucket Info describes the chosen bucket and returns focus to both launch methods", async ({ page }, info) => {
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    _gpUpdateBoard((board) => {
      board.boxLabels.Run = "Opening Runs";
      board.boxOrder = ["Run", "Pass"];
      board.targets = { Run: 4, Pass: 7 };
      board.notes = { Run: "Read the backside end", Pass: "Different bucket note" };
      board.assignments = {
        Run: [
          { id: "info-counter", type: "Run", personnel: "11", formation: "Trips", play: "Info Counter", keyPlayerName1: "Jordan" },
          { id: "info-power", type: "Run", personnel: "21", formation: "Wing", play: "Info Power", keyPlayerName1: "Jordan" },
        ],
        Pass: [{ id: "info-decoy", type: "Pass", personnel: "10", formation: "Empty", play: "Info Decoy", keyPlayerName1: "Decoy Player" }],
      };
    });
    renderGamePlan();
  });
  const opener = page.locator('#gpBoxes [data-box-id="Run"] [data-action="showGamePlanBoxInfo"]:visible');
  const dialog = page.locator('#gpBoxInfoOverlay [role="dialog"]');
  const close = dialog.getByRole("button", { name: "Close box info", exact: true });
  await page.locator("#tab-gameplan").focus();
  await opener.click();
  await expect(close).toBeFocused();
  await expect(dialog).toHaveAccessibleName("Opening Runs");
  await expect(dialog.locator(".gp-info-count-num")).toHaveText("2");
  await expect(dialog.locator(".gp-info-count-lbl")).toHaveText("plays drafted · target 4");
  await expect(dialog.locator(".gp-info-note")).toContainText("Read the backside end");
  const row = (label) => dialog.locator(".gp-info-row").filter({ has: page.getByText(label, { exact: true }) });
  await expect(row("Personnel").locator(".gp-info-chip strong")).toHaveText(["11", "21"]);
  await expect(row("Personnel").locator(".gp-info-chip-pct")).toHaveText(["50%", "50%"]);
  await expect(row("Touches (key player)").locator(".gp-info-chip")).toContainText("Jordan");
  await expect(row("Touches (key player)").locator(".gp-info-chip-count")).toHaveText("2");
  await expect(dialog).not.toContainText(/Different bucket note|Decoy Player/);
  await page.screenshot({ path: info.outputPath("game-plan-bucket-info.png"), animations: "disabled", scale: "css" });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(close).toBeFocused();
  await page.evaluate(() => new Promise((resolve) => {
    requestRenderGamePlan();
    requestAnimationFrame(resolve);
  }));
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("Suggestion review shows the exact sample and rejects changed film even when the call stays eligible", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const call = { id: "sample", play: "Test call", type: "Run", preferredDown: "3", preferredDistance: "Medium" };
    plays = [call];
    invalidatePlaybookRuntimeIndex();
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "owl", name: "Owls", plays: [
      { down: "3", distance: "6", defCoverage: "Cover 3", game: "North" },
      { down: "3", distance: "7", defCoverage: "Cover 1", game: "South" },
    ] }]);
    setGameWeek(0);
    const board = _gpCreateEmptyBoard();
    board.assignments.Run.push(call);
    _gpSaveBoards({ Owls: board });
    callSheet["3rd-medium"] = { left: [], right: [] };
    openSmartSuggestionsModal("3rd-medium");
  });
  const intel = page.locator(".cs-suggest-intel");
  await expect(intel).toContainText("Owls · Down 3 · 4–6 yards · 1 of 2 snaps · North");
  await expect(intel).not.toContainText("South");
  await page.evaluate(() => {
    const reports = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    reports[0].plays = [];
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, reports);
  });
  await page.locator('#csSuggestOverlay [data-hash="left"]').click();
  await expect(page.locator(".toast.show")).toContainText("Suggestions changed");
  expect(await page.evaluate(() => callSheet["3rd-medium"].left)).toEqual([]);
  await page.evaluate(() => openSmartSuggestionsModal("3rd-medium"));
  await expect(intel).toContainText("No charted snaps");
  await expect(intel).toContainText("Ranked by editor fields only");
});
