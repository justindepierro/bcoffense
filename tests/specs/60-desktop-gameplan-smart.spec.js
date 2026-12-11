const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Game Plan.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await page.evaluate(async () => {
    const low = { id: "audit-smart-low", type: "Run", personnel: "11", formation: "Ace", play: "Audit Low Counter", preferredFieldPosition: "Lo-RZ", preferredDown: "1", keyPlayer1: "H", practiceFront: "Even", practiceCoverage: "Cover 3" };
    const high = { id: "audit-smart-high", type: "Pass", personnel: "11", formation: "Trips", play: "Audit High Mesh", preferredFieldPosition: "Hi-RZ", preferredDown: "3", preferredDistance: "Long", keyPlayerName1: "Jordan", practiceFront: "Even", practiceCoverage: "Cover 3" };
    const goal = { id: "audit-smart-goal", type: "Pass", personnel: "12", formation: "Bunch", play: "Audit Goal Cross", preferredFieldPosition: "Goal Line", keyPlayerName1: "Jordan", practiceCoverage: "Cover 1" };
    const holding = { id: "audit-smart-holding", type: "Screen", personnel: "10", formation: "Empty", play: "Audit Holding Screen", preferredDown: "2" };
    const unused = { id: "audit-smart-fill", type: "Run", personnel: "11", formation: "Ace", play: "Audit Fill Power", preferredDown: "1" };
    plays = [low, high, goal, holding, unused];
    filteredPlays = plays.slice();
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const opponents = [{ id: "audit-smart-opponent", name: "Audit Owls", plays: [
      { down: "3", distance: "8", defFront: "Even", defCoverage: "Cover 3", defBlitz: "Mike" },
      { down: "3", distance: "9", defFront: "Even", defCoverage: "Cover 3", defBlitz: "None" },
    ] }, { id: "audit-smart-other", name: "Audit Wolves", plays: [] }];
    tendenciesOpponents = opponents;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
    setGameWeek(0, "Audit week");
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Audit plan";
    board.assignments.Run = [low];
    board.assignments.Pass = [high, goal];
    board.assignments[GP_HOLDING_ID] = [holding];
    board.boxLabels.Run = "Opening runs";
    board.boxOrder = ["Pass", "Run"];
    board.targets = { Run: 1, Pass: 3 };
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board, "Audit Wolves": _gpCreateEmptyBoard() });
    callSheet["2nd-medium"] = {
      left: [{ id: "audit-smart-cs-only", type: "Quick", formation: "Trips", play: "Separate sheet call", keyPlayerName1: "Sheet Player" }],
      right: [],
    };
    saveCallSheet();
    renderGamePlan();
  });
});

async function gamePlanAction(page, name) {
  await page.locator("#gameplan").getByRole("button", { name: "Actions", exact: true }).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: typeof name === "string" }).click();
}

test("Game Plan scenarios and touch tiles keep the same matches in the board and library", async ({ page }, testInfo) => {
  const library = page.locator("#gpLibraryList");
  const spot = page.locator(".gp-spotlight-banner");
  const redZone = page.locator('button[data-action="applyGamePlanScenario"][data-arg="rz"]');
  const thirdLong = page.locator('button[data-action="applyGamePlanScenario"][data-arg="3rd-long"]');
  const firstDown = page.locator('button[data-action="applyGamePlanScenario"][data-arg="1st-down"]');
  const touches = page.locator(".gp-touch-tracker");
  const h = touches.locator('button[data-arg="H"]');
  await expect(redZone.locator(".gp-score-count")).toHaveText("2");
  await redZone.press("Enter");
  await expect(library).toContainText("Audit Low Counter");
  await expect(library).toContainText("Audit High Mesh");
  await expect(library).not.toContainText("Audit Goal Cross");
  await expect(spot).toContainText("2 matching plays highlighted");
  await expect(redZone).toBeFocused();
  await thirdLong.press("Enter");
  await expect(library).toContainText("Audit High Mesh");
  await expect(library).not.toContainText("Audit Low Counter");
  await expect(spot).toContainText("1 matching play highlighted");
  await firstDown.press("Enter");
  await expect(library).toContainText("Audit Fill Power");
  await expect(library).not.toContainText("Audit High Mesh");
  await page.keyboard.press("Escape");
  await expect(spot).toHaveCount(0);

  await touches.locator("summary").click();
  await h.press("Enter");
  await expect(spot).toContainText("1 matching play highlighted");
  await expect(h).toBeFocused();
  await expect(h).toHaveAttribute("aria-pressed", "true");
  await expect(library).not.toContainText("Audit High Mesh");
  await expect(library).toContainText("Audit Low Counter");
  await page.screenshot({ path: testInfo.outputPath("touch-spotlight.png"), animations: "disabled", scale: "css" });
  await h.press("Enter");
  await expect(spot).toHaveCount(0);
  await expect(library).toContainText("Audit Goal Cross");
});

test("Game Plan analysis uses the drafted board and labels the Call Sheet report", async ({ page }, testInfo) => {
  await page.locator("#gameplan .gp-health").click();
  const health = page.getByRole("dialog", { name: /Plan Health Breakdown/ });
  await expect(health).toContainText("1 / 2");
  await expect(health).toContainText("2 types in mix");
  await expect(health).toContainText("1 unrouted");
  await health.getByRole("button", { name: "OK" }).click();

  await gamePlanAction(page, "Variety");
  const variety = page.getByRole("dialog", { name: /Variety.*3 drafted plays/ });
  await expect(variety).toBeVisible();
  await expect(variety).not.toContainText("Screen");
  await page.keyboard.press("Escape");
  await gamePlanAction(page, "Coverage");
  const matrix = page.getByRole("dialog", { name: /Coverage Matrix/ });
  const firstBox = matrix.locator("tbody tr").first();
  await expect(firstBox.getByRole("rowheader")).toHaveText("Pass");
  const run = matrix.getByRole("row", { name: /Opening runs/ });
  await expect(run.locator('[title="Opening runs × Red Zone: 1"]')).toHaveText("1");
  expect(await matrix.locator(".gp-cmx-scroll").evaluate((scroller) => {
    const heading = scroller.querySelector("th");
    return {
      fits: scroller.scrollWidth <= scroller.clientWidth + 1,
      readable: getComputedStyle(heading).color === getComputedStyle(scroller.closest(".custom-modal")).color,
    };
  })).toEqual({ fits: true, readable: true });
  await page.screenshot({ path: testInfo.outputPath("coverage-matrix.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");

  await gamePlanAction(page, "vs Defense");
  const mirror = page.getByRole("dialog", { name: /Tendency Mirror/ });
  await expect(mirror).toContainText("Audit Owls — 2 charted snaps");
  await expect(mirror).toContainText("Plan has 3 drafted plays");
  await expect(mirror.locator("li").filter({ hasText: "Cover 3" })).toContainText("2 / 2");
  await expect(mirror).toContainText("50% blitz");
  await page.keyboard.press("Escape");

  await gamePlanAction(page, /^Call Sheet Constraints/);
  const constraints = page.getByRole("dialog", { name: /Game Plan Constraints/ });
  await expect(constraints).toContainText("Sheet Player");
  await expect(constraints).not.toContainText("Jordan");
  await page.keyboard.press("Escape");
  await expect(page.locator("#gameplan .page-actions-open-btn")).toBeFocused();
});

test("Game Plan Smart Builder and Suggest use the displayed source and destination", async ({ page }, testInfo) => {
  await page.getByRole("button", { name: "Build Plan", exact: true }).click();
  const builder = page.getByRole("dialog", { name: "Smart Game Plan Builder" });
  await expect(builder).toContainText("5 playbook plays for Audit Owls");
  await expect(builder).toContainText("Cover 3");
  const openers = builder.locator(".gp-smart-builder-group").filter({ has: page.getByRole("heading", { name: /Openers/ }) });
  const recommendation = openers.locator(".gp-smart-builder-play").filter({ hasText: "Audit Fill Power" });
  await expect(recommendation).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("smart-builder.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(builder).toBeHidden();

  const suggest = page.locator('#gameplan [data-action="gpSuggestFillBox"][data-arg="Run"]:visible').first();
  await suggest.click();
  const fill = page.getByRole("dialog", { name: "Smart Fill" });
  const choice = fill.getByRole("button", { name: /Audit Fill Power/ });
  await expect(fill).toContainText("Opening runs");
  await expect(choice).toBeVisible();
  await expect(fill.getByRole("button", { name: /Audit Low Counter/ })).toHaveCount(0);
  await fill.getByRole("button", { name: "Cancel" }).click();
  await expect(fill).toBeHidden();
  await suggest.click();
  await page.evaluate(() => setGameWeek(1, "Other audit week"));
  await choice.click();
  await expect(page.locator(".toast.show")).toContainText("Game Plan changed");
  const saved = () => page.evaluate(() => Object.fromEntries(Object.entries(_gpLoadBoards()).map(([name, board]) => [name, board.assignments.Run.map((play) => play.id)])));
  expect(await saved()).toEqual({ "Audit Owls": ["audit-smart-low"], "Audit Wolves": [] });
  await page.evaluate(() => { setGameWeek(0, "Audit week"); renderGamePlan(); });
  await suggest.click();
  await choice.click();
  expect(await saved()).toEqual({ "Audit Owls": ["audit-smart-low", "audit-smart-fill"], "Audit Wolves": [] });

  await page.getByRole("button", { name: "Build Plan", exact: true }).click();
  await recommendation.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator('#gpBoxes [data-box-drop="Openers"]')).toContainText("Audit Fill Power");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await expect(page.locator('#gpBoxes [data-box-drop="Openers"]')).toContainText("Audit Fill Power");
});

test("Smart Builder Board reports a refused save and retries the same top picks once", async ({ page }) => {
  await page.evaluate(() => {
    plays = [
      { id: "audit-opening-zulu", type: "Run", formation: "Ace", play: "Zulu Audit Opener", preferredDown: "1" },
      { id: "audit-opening-alpha", type: "Run", formation: "Ace", play: "Alpha Audit Opener", preferredDown: "1" },
    ];
    invalidatePlaybookRuntimeIndex();
  });
  await page.getByRole("button", { name: "Build Plan", exact: true }).press("Enter");
  const builder = page.getByRole("dialog", { name: "Smart Game Plan Builder" });
  const board = builder.locator(".gp-smart-builder-push").getByRole("button", { name: /Board$/ });
  await expect(builder.locator(".gp-smart-builder-push")).toContainText("2 unique calls");
  await expect(builder.getByText("Ace Alpha Audit Opener", { exact: true })).toBeVisible();
  await expect(builder.getByText("Ace Zulu Audit Opener", { exact: true })).toBeVisible();

  const saved = () => page.evaluate(() => Object.fromEntries(Object.entries(_gpLoadBoards()).map(([opponent, value]) => [
    opponent, Object.fromEntries(Object.entries(value.assignments).map(([bucket, entries]) => [bucket, entries.map(({ id }) => id)])),
  ])));
  const before = await saved();
  await page.evaluate(() => {
    const set = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS.GAME_PLAN_BOARDS) {
        storageManager.set = set;
        return false;
      }
      return set.call(this, key, ...args);
    };
  });

  await board.press("Enter");
  expect(await saved()).toEqual(before);
  await expect(page.locator(".toast.show")).toContainText("Could not save the top picks");
  await expect(board).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Added 2 top picks to the board");
  const expected = {
    ...before, "Audit Owls": { ...before["Audit Owls"], Openers: ["audit-opening-alpha", "audit-opening-zulu"] },
  };
  expect(await saved()).toEqual(expected);
  await board.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("No top picks added");
  expect(await saved()).toEqual(expected);
});
