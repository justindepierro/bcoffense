const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Call Sheet.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.evaluate(async () => {
    const power = { id: "sideline-power", type: "Run", formation: "Ace", personnel: "11", play: "Audit Power", tempo: "Sugar", deadVs: "Cover 3", keyPlayerName1: "Test Runner" };
    const mesh = { id: "sideline-mesh", type: "Pass", formation: "Trips", personnel: "12", play: "Audit Mesh" };
    const screen = { id: "sideline-screen", type: "Screen", formation: "Bunch", personnel: "11", play: "Audit Screen" };
    const counter = { id: "sideline-counter", type: "Run", formation: "Ace", personnel: "11", play: "Audit Counter" };
    const outside = { id: "sideline-outside", type: "Run", formation: "Ace", personnel: "12", play: "Other Opponent Run" };
    plays = [power, mesh, screen, counter, outside];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    callSheet["2nd-medium"].left = [{ ...power }, { _blank: true }, { _divider: true, label: "Audit divider" }];
    callSheet["2nd-medium"].right = [{ ...power }];
    callSheet["2nd-long"].left = [{ id: "sideline-old", type: "Pass", personnel: "12", formation: "Trips", play: "Retired Call" }];
    saveCallSheet();
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Audit active plan";
    board.assignments.Run = [power];
    board.assignments.Pass = [mesh];
    board.assignments.Screen = [screen];
    board.assignments[GP_HOLDING_ID] = [counter];
    const otherBoard = _gpCreateEmptyBoard();
    otherBoard.assignments[GP_DEFAULT_BOXES[0].id] = [outside];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board, "Other Opponent": otherBoard });
    const card = { id: "sideline-band-card", name: "Audit card", data: [power, counter] };
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{ id: "sideline-band", title: "Audit wristband", cards: [card] }]);
    wristbandCards = [card];
    renderCallSheet();
  });
});

function actionsTrigger(page) {
  return page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true });
}

async function selectAction(page, name) {
  await actionsTrigger(page).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: typeof name === "string" }).click();
}

test("Call Sheet Stats and Not On Sheet distinguish real calls, spacers and dividers", async ({ page }) => {
  await selectAction(page, "Stats");
  const stats = page.locator("#csStatsPanel");
  await expect(stats).toBeVisible();
  await expect(stats.locator(".cs-stat-number").first()).toHaveText("3");
  await expect(stats.locator(".cs-stat-sub").first()).toHaveText("2 unique");
  await expect(stats.locator(".cs-stat-split")).toHaveText("2 / 1");
  await stats.getByText("Personnel Breakdown", { exact: true }).click();
  await expect(stats.locator("details[open]").getByText("67%", { exact: false }).last()).toBeVisible();
  await selectAction(page, "Stats");
  await expect(stats).toBeHidden();

  await selectAction(page, "Not On Sheet");
  const reconcile = page.locator("#csNotOnSheetPanel");
  await expect(reconcile.locator(".cs-nos-count")).toContainText("Playbook Plays Not on Call Sheet: 4 plays");
  await reconcile.getByRole("button", { name: /\bGP\b/ }).click();
  await expect(reconcile.getByRole("button", { name: /\bGP\b/ })).toBeFocused();
  await expect(reconcile.locator(".cs-nos-count")).toContainText("2 plays");
  await reconcile.getByText("Pass (1)", { exact: true }).click();
  await expect(reconcile.locator(".cs-nos-play").getByText("Trips Audit Mesh")).toBeVisible();
  await reconcile.getByRole("button", { name: /Wristband/ }).click();
  await reconcile.getByText("Run (1)", { exact: true }).click();
  await expect(reconcile.locator(".cs-nos-play").getByText("Ace Audit Counter")).toBeVisible();
  await reconcile.getByRole("button", { name: /Stale/ }).click();
  await expect(reconcile.locator(".cs-nos-stale")).toHaveCount(1);
  await expect(reconcile.locator(".cs-nos-stale")).toContainText("Retired Call");
  await reconcile.getByRole("button", { name: "Close", exact: true }).click();
  await expect(reconcile).toBeHidden();
});

test("Call Sheet Game Plan drawer filters and places calls from the selected board", async ({ page }, testInfo) => {
  const sourceBar = page.locator("#csSourceBar");
  await expect(sourceBar).toContainText("1 placed · 2 ready");
  const trigger = page.getByRole("button", { name: "Game Plan Plays", exact: true });
  await trigger.press("Enter");
  const drawer = page.getByRole("complementary", { name: "Game Plan Plays" });
  const search = drawer.getByPlaceholder("Search game plan plays…");
  const rows = drawer.locator(".gp-drawer-row");
  await expect(search).toBeFocused();
  await expect(drawer).toContainText("Audit active plan");
  await expect(rows).toHaveCount(3);
  await drawer.getByRole("combobox", { name: "Sort" }).selectOption("uses-desc");
  await expect(rows.first()).toContainText("Audit Power");
  await expect(rows.first().locator(".gp-drawer-loc-chip")).toContainText("×2");
  await drawer.getByRole("button", { name: "All Opponents" }).click();
  await expect(rows.filter({ hasText: "Other Opponent Run" })).toBeVisible();
  await drawer.getByRole("button", { name: "Active Opponent" }).click();
  await expect(rows).toHaveCount(3);
  const unused = drawer.getByRole("checkbox", { name: /Not On Call Sheet/ });
  await unused.check();
  await expect(rows).toHaveCount(2);
  await drawer.getByRole("button", { name: /^Pass 1$/ }).click();
  await expect(rows).toHaveCount(1);
  await search.fill("not a real call");
  await expect(drawer.getByText("No plays match your search/filter.")).toBeVisible();
  await drawer.getByRole("button", { name: "Clear search" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Audit Mesh");
  await page.screenshot({ path: testInfo.outputPath("game-plan-drawer.png"), animations: "disabled", scale: "css" });

  const autoRoute = drawer.getByRole("button", { name: /Auto-route shown/ });
  await autoRoute.click();
  const review = page.getByRole("dialog", { name: /Auto-route Game Plan/ });
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await autoRoute.click();
  await review.getByRole("button", { name: "Auto-route", exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(sourceBar).toContainText("2 placed · 1 ready");
  await drawer.getByRole("button", { name: /^Screen 1$/ }).click();
  const dropZone = page.locator('#callSheetGrid [data-drop="csHashDrop"][data-cat="2nd-long"][data-hash="right"]');
  await rows.filter({ hasText: "Audit Screen" }).dragTo(dropZone);
  await expect(dropZone).toContainText("Audit Screen");
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator('#callSheetGrid [data-category="base-pass"].callsheet-play')).toContainText("Audit Mesh");
});

test("Call Sheet links a saved wristband and shows intel for the active opponent", async ({ page }, testInfo) => {
  const sourceBar = page.locator("#csSourceBar");
  const load = sourceBar.getByRole("button", { name: /Load wristband/i });
  const loader = page.getByRole("dialog", { name: "Load Wristband to Call Sheet" });
  await load.click();
  await expect(loader.getByRole("button", { name: "Link numbers", exact: true })).toBeDisabled();
  await loader.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(loader).toBeHidden();
  await selectAction(page, /^Load Wristband\b/);
  await loader.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: "Audit wristband" });
  await expect(loader.getByRole("status")).toContainText("2 numbered plays");
  await loader.getByRole("button", { name: "Link numbers", exact: true }).click();
  await expect(loader).toBeHidden();
  await expect(sourceBar).toContainText("Audit wristband · 2 plays");
  const rows = page.getByTestId("callsheet-grid").getByRole("group", { name: "Ace Audit Power", exact: true });
  await expect(rows.locator(".cs-wristband-number")).toHaveText(["#11", "#11"]);

  await selectAction(page, "Scouting Intel");
  const noOpponent = page.getByRole("dialog", { name: "No Opponent" });
  await expect(noOpponent).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(noOpponent).toBeHidden();
  await page.evaluate(() => {
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{
      id: "sideline-opponent", name: "Audit Owls", plays: [
        { down: "2", distance: "5", defFront: "Even", defCoverage: "Cover 3", defBlitz: "Mike" },
        { down: "2", distance: "5", defFront: "Even", defCoverage: "Cover 3", defBlitz: "None" },
        { down: "2", distance: "5", defFront: "Even", defCoverage: "Cover 3" },
      ],
    }]);
    setGameWeek(0, "Audit week");
  });
  await selectAction(page, "Scouting Intel");
  const scouting = page.getByTestId("callsheet-grid").locator(".cs-scouting-badge").filter({ hasText: "Cover 3" });
  await expect(scouting).toContainText("Cov: Cover 3 100%");
  await expect(scouting).toContainText("Blitz: 50% (1/2 marked)");
  await expect(scouting).toContainText("(n=3)");
  await expect(rows.first().getByRole("img", { name: /Scouting warning.*Cover 3/i })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("scouting-intel.png"), animations: "disabled", scale: "css" });
  await selectAction(page, "Scouting Intel");
  await expect(scouting).toHaveCount(0);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await expect(sourceBar).toContainText("Audit wristband · 2 plays");
  await expect(rows.locator(".cs-wristband-number")).toHaveText(["#11", "#11"]);
});

test("Call Sheet Sideline View keeps calls readable and returns to the editor", async ({ page }, testInfo) => {
  const grid = page.getByTestId("callsheet-grid");
  const play = grid.getByRole("group", { name: "Ace Audit Power" }).first();
  const format = play.getByRole("button", { name: /Format/ });
  await expect(format).toBeVisible();
  const fontSize = await play.locator(".play-text").evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  await selectAction(page, "Sideline View");
  await expect(page.locator("#callsheet")).toHaveClass(/cs-sideline-mode/);
  const exit = page.getByRole("button", { name: "Edit View", exact: true });
  await expect(exit).toBeVisible();
  await expect(exit).toBeFocused();
  await expect(format).toBeHidden();
  await expect(page.locator("#gpDrawerToggleBtn")).toBeHidden();
  await expect(grid.getByText("Drop plays here", { exact: true })).toHaveCount(0);
  await expect(grid.getByText("Audit divider", { exact: true })).toBeVisible();
  expect(await play.locator(".play-text").evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThan(fontSize);
  await play.locator(".play-text").click({ button: "right" });
  await play.locator(".play-text").click();
  await expect(page.locator(".cs-context-menu")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("sideline-view.png"), animations: "disabled", scale: "css" });

  await exit.press("Enter");
  await expect(exit).toBeHidden();
  await expect(actionsTrigger(page)).toBeFocused();
  await expect(format).toBeVisible();
  await format.press("Enter");
  await expect(page.locator(".cs-context-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(grid.getByText("Audit divider", { exact: true })).toBeVisible();
});

test("Call Sheet Constraints expands a bucket by keyboard and returns to Actions", async ({ page }, testInfo) => {
  await selectAction(page, "Check Constraints");
  const dialog = page.getByRole("dialog", { name: /Game Plan Constraints/ });
  await expect(dialog.getByRole("button", { name: "Close constraints" })).toBeFocused();
  const row = dialog.locator('button[data-bucket="2nd-medium"]');
  await expect(row).toContainText("2 plays");
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await row.press("Enter");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.locator("#cr-detail-2nd-medium")).toBeVisible();
  const runner = dialog.locator(".ta-panel").first().getByRole("button", { name: /Test Runner/ });
  await expect(runner.locator(".ta-player-flat")).toHaveText("2 plays");
  await runner.press("Enter");
  await expect(runner).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.locator(".ta-panel").first().getByText(/Priority Slots/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("constraints-expanded.png"), animations: "disabled", scale: "css" });
  await row.press("Space");
  await expect(dialog.locator("#cr-detail-2nd-medium")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(actionsTrigger(page)).toBeFocused();
});

test("editor types agree across destinations and checks without changing saved calls", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const snapshot = async () => JSON.stringify([
      plays, await storageManager.getPlaybook(), _gpLoadBoards(), callSheet,
      storageManager.get(STORAGE_KEYS.CALL_SHEET), wristbandCards, script,
    ]);
    const before = await snapshot();
    const board = _gpCreateEmptyBoard();
    const rows = ["Pass", "Drop", " Drop-Back ", "Play Pass", "P.A.", "Option",
      "Base Run", "Quick Game", "Boot", "Screen", "RPO", "Bypass", "PA Custom", "Runway", "Screenwriter", ""]
      .map((type) => {
        const play = Object.freeze({ type, play: "Test" });
        const check = categorizePlay(play);
        return [_gpAutoDestinationForPlay(play, board), findMatchingCategories(play),
          classifyRunPass(type), check.category, check.isShot,
          _gpIsPassingPlay(play), isCallSheetPassingPlay(play)];
      });
    const power = categorizePlay({ type: "Run", playFamily: "Power", notes: "Do not use mesh", play: "Test" });
    return {
      rows, power,
      multi: categorizePlay({ type: "Pass", playFamily: "Spacing, Cross" }).isCross,
      across: categorizePlay({ type: "Pass", play: "Across" }).isCross,
      boot: categorizePlay({ type: "Run", play: "Bootstrap" }).isQBRun,
      shot: categorizePlay({ type: "Pass", preferredSituation: "Shot Play" }).isShot,
      border: getPlayBorderColor({ type: "Pass" }, { redBorder: "playaction" }),
      unchanged: before === await snapshot(),
    };
  });
  const pass = (box, id, category) => [box, [id], "pass", category, false, true, true];
  const drop = pass("Pass", "base-pass", "dropback");
  const action = pass("Play Action", "play-action", "pa");
  const unknown = ["__holding", [], "either", "unknown", false, false, false];
  expect(result.rows).toEqual([
    drop, drop, drop, action, action,
    ["Run Option", ["run-options"], "run", "run", false, false, false],
    ["Run", ["base-run"], "run", "run", false, false, false],
    pass("Quick", "quick", "quick"), pass("Movement", "movement", "movement"),
    pass("Screen", "screen", "screen"),
    ["RPO", ["rpos"], "either", "rpo", false, false, false],
    unknown, unknown, unknown, unknown, unknown,
  ]);
  expect(result.power).toMatchObject({ family: "Power", category: "run", touches: [], isCross: false });
  expect(result).toMatchObject({ shot: true, multi: true, across: false, boot: false });
  expect(result.border).toBeNull();
  expect(result.unchanged).toBe(true);
});
