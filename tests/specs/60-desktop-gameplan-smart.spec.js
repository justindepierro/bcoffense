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
  await expect(spot).toContainText("2 matching plays in drafted buckets");
  await expect(redZone).toBeFocused();
  await thirdLong.press("Enter");
  await expect(library).toContainText("Audit High Mesh");
  await expect(library).not.toContainText("Audit Low Counter");
  await expect(spot).toContainText("1 matching play in drafted buckets");
  await firstDown.press("Enter");
  await expect(library).toContainText("Audit Low Counter");
  await expect(library).not.toContainText("Audit Fill Power");
  await spot.getByRole("button", { name: "Find More Plays (1)" }).click();
  await expect(library).toContainText("Audit Fill Power");
  await expect(library).not.toContainText("Audit Low Counter");
  await spot.getByRole("button", { name: "Back to Drafted" }).click();
  await expect(library).toContainText("Audit Low Counter");
  await expect(spot).toContainText("Preference · 1st Down");
  await expect(spot).toContainText("1 library only");
  await expect(library).not.toContainText("Audit High Mesh");
  await page.keyboard.press("Escape");
  await expect(spot).toHaveCount(0);

  await touches.locator("summary").click();
  await h.press("Enter");
  await expect(spot).toContainText("1 matching play in drafted buckets");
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
  await expect(choice).toContainText("Matches Type · Run");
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

const smartOpeningCalls = ["Alpha Audit Opener", "Zulu Audit Opener"];

async function openSmartTopPicks(page) {
  await page.evaluate(() => {
    plays = [
      { id: "audit-opening-zulu", type: "Run", formation: "Ace", play: "Zulu Audit Opener", preferredDown: "1", preferredSituation: "Opener" },
      { id: "audit-opening-alpha", type: "Run", formation: "Ace", play: "Alpha Audit Opener", preferredDown: "1", preferredSituation: "Opener" },
    ];
    invalidatePlaybookRuntimeIndex();
  });
  await page.getByRole("button", { name: "Build Plan", exact: true }).press("Enter");
  const picks = page.getByRole("dialog", { name: "Smart Game Plan Builder" }).locator(".gp-smart-builder-push");
  await expect(picks).toContainText("2 unique calls");
  return picks;
}

async function refuseNextSmartSave(page, storageKey) {
  await page.evaluate((storageKey) => {
    const set = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS[storageKey]) {
        storageManager.set = set;
        return false;
      }
      return set.call(this, key, ...args);
    };
  }, storageKey);
}

test("Smart Top Picks Call Sheet guards the preview and retries the exact refused entries", async ({ page }, testInfo) => {
  const picks = await openSmartTopPicks(page);
  const launch = picks.getByRole("button", { name: /Call Sheet$/ });
  const review = page.getByRole("dialog", { name: "Push Smart Picks to Call Sheet" });
  const saved = () => page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET));
  const before = await saved();
  await launch.press("Enter");
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(launch).toBeFocused();
  expect(await saved()).toEqual(before);

  await launch.press("Enter");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left[0].cellNote = "Changed after review opened";
    saveCallSheet();
  });
  const changed = await saved();
  await review.getByRole("button", { name: "Push", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("changed. Review");
  expect(await saved()).toEqual(changed);

  await launch.press("Enter");
  const removed = await page.evaluate(() => {
    const play = plays.pop();
    invalidatePlaybookRuntimeIndex();
    return play;
  });
  await review.getByRole("button", { name: "Push", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("changed. Review");
  expect(await saved()).toEqual(changed);
  await page.evaluate((play) => { plays.push(play); invalidatePlaybookRuntimeIndex(); }, removed);

  await launch.press("Enter");
  await review.getByText("Play and category details", { exact: true }).click();
  await expect(review.getByText(/Alpha Audit Opener/).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("smart-top-picks-sheet-preview.png"), animations: "disabled", scale: "css" });
  await refuseNextSmartSave(page, "CALL_SHEET");
  await review.getByRole("button", { name: "Push", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Call Sheet changes could not be saved");
  expect(await saved()).toEqual(changed);
  await page.locator(".toast").getByRole("button", { name: "Retry", exact: true }).click();
  const after = await saved();
  const newCategories = Object.fromEntries(Object.entries(after).flatMap(([id, bucket]) => {
    const calls = [...bucket.left, ...bucket.right].map(({ play }) => play).filter((name) => smartOpeningCalls.includes(name));
    return calls.length ? [[id, calls]] : [];
  }));
  expect(newCategories).toEqual(Object.fromEntries(["1st-down", "p-and-10", "openers", "base-run"].map((id) => [id, smartOpeningCalls])));
  expect(after["2nd-medium"]).toEqual(changed["2nd-medium"]);
  await launch.press("Enter");
  await expect(review).toContainText("2 already placed");
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await saved()).toEqual(after);
});

test("Smart Top Picks Script keeps exact periods on a refused save and saves once on retry", async ({ page }, testInfo) => {
  await page.evaluate(async () => {
    script = [{ isSeparator: true, id: 9100, label: "Existing Period" },
      { id: 9101, play: "Existing Script Call", formation: "Ace" }];
    document.getElementById("scriptName").value = "Audit Practice";
    await saveScript();
  });
  const picks = await openSmartTopPicks(page);
  const launch = picks.getByRole("button", { name: /Script$/ });
  const review = page.getByRole("dialog", { name: "Push Smart Picks to Script" });
  const state = () => page.evaluate(() => {
    const rows = (data) => data.map((row) => [row.label || row.play, row.playbookId || null]);
    return { open: rows(script), saved: rows(getSavedScripts().find(({ id }) => id === activeScriptSaveId).plays) };
  });
  const before = await state();
  await launch.press("Enter");
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(launch).toBeFocused();
  expect(await state()).toEqual(before);

  await launch.press("Enter");
  await page.evaluate(() => { script[0].label = "Updated Period"; });
  const changed = await state();
  await review.getByRole("button", { name: "Push", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("changed. Review");
  expect(await state()).toEqual(changed);

  await launch.press("Enter");
  await expect(review).toContainText("Smart Openers — vs Audit Owls");
  await expect(review.getByText(smartOpeningCalls[0], { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("smart-top-picks-script-preview.png"), animations: "disabled", scale: "css" });
  await refuseNextSmartSave(page, "SAVED_SCRIPTS");
  await review.getByRole("button", { name: "Push", exact: true }).click();
  const expected = [...changed.open, ["Smart Openers — vs Audit Owls", null],
    [smartOpeningCalls[0], "audit-opening-alpha"], [smartOpeningCalls[1], "audit-opening-zulu"]];
  await expect(page.locator(".toast")).toContainText("Use Save to retry");
  expect(await state()).toEqual({ open: expected, saved: before.saved });
  await expect(page.locator("#script.panel.active")).toBeVisible();
  await page.getByRole("group", { name: "Primary script actions" }).getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(state).toEqual({ open: expected, saved: expected });
});

test("Smart Top Picks Wristband rechecks capacity and preserves numbered calls on save retry", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    startClassicWristband(3);
    wbNumberStyle = "continuous";
    wristbandCards = [{ id: "audit-existing", name: "Existing Card", data: createEmptyWristbandCardData() }];
    wristbandCards[0].data[0] = { id: "audit-existing-call", play: "Existing Card Call" };
    currentCardIndex = 0;
    const record = buildWristbandSaveRecord("Audit Wristband");
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [record]);
    finalizeWristbandSave(record);
  });
  const picks = await openSmartTopPicks(page);
  const launch = picks.getByRole("button", { name: /Wristband$/ });
  const review = page.getByRole("dialog", { name: "Build Smart Wristband" });
  const state = () => page.evaluate(() => {
    const cards = (items, getNumber) => items.map(({ name, data }, cardIndex) => ({
      name,
      plays: data.flatMap((play, cellIndex) => play ? [[cellIndex, getNumber(cardIndex, cellIndex), play.play, play.playbookId || null]] : []),
    }));
    const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS)[0];
    return {
      open: cards(wristbandCards, getWristbandCellNumber),
      saved: cards(saved.cards, (cardIndex, cellIndex) => getWristbandRecordCellNumber(saved, cardIndex, cellIndex)),
    };
  });
  const before = await state();
  await launch.press("Enter");
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(launch).toBeFocused();
  expect(await state()).toEqual(before);

  await launch.press("Enter");
  const maximum = await page.evaluate(() => {
    while (wristbandCards.length < MAX_CARDS) {
      wristbandCards.push({ name: "Newly occupied card", data: createEmptyWristbandCardData() });
    }
    return MAX_CARDS;
  });
  await review.getByRole("button", { name: "Build Card", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("changed. Review");
  expect((await state()).open).toHaveLength(maximum);
  await launch.press("Enter");
  await expect(page.locator(".toast")).toContainText(`Maximum ${maximum} wristband cards reached`);
  await expect(review).toHaveCount(0);
  await page.evaluate(() => { wristbandCards.splice(1); });

  await launch.press("Enter");
  await expect(review.getByText(smartOpeningCalls[0], { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("smart-top-picks-wristband-preview.png"), animations: "disabled", scale: "css" });
  await refuseNextSmartSave(page, "SAVED_WRISTBANDS");
  await review.getByRole("button", { name: "Build Card", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Smart Game Plan Builder" })).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("Use Save to retry");
  await expect(page.locator("#wristband").getByRole("tab", { name: /Smart Plan vs Audit Owls/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("gridcell", { name: /Wristband number 71, Ace Alpha Audit Opener/ })).toBeVisible();
  await expect(page.getByRole("gridcell", { name: /Wristband number 72, Ace Zulu Audit Opener/ })).toBeVisible();
  const expected = [...before.open, { name: "Smart Plan vs Audit Owls", plays: [
    [0, 71, smartOpeningCalls[0], "audit-opening-alpha"],
    [3, 72, smartOpeningCalls[1], "audit-opening-zulu"],
  ] }];
  expect(await state()).toEqual({ open: expected, saved: before.saved });
  await page.getByTestId("save-wristband").click();
  await expect.poll(state).toEqual({ open: expected, saved: expected });
});

test("Third-down preferences filter the library without adding calls to the draft", async ({ page }) => {
  const before = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    const extra = { ...plays[4], preferredDown: "1, 3", preferredDistance: "Short / Long" };
    plays[4] = extra;
    invalidatePlaybookRuntimeIndex();
    plays[3].preferredDown = "3";
    plays[3].preferredDistance = "Long";
    board.hiddenBoxes = ["Pass"];
    board.assignments[GP_HOLDING_ID][0].preferredDown = "3";
    board.assignments[GP_HOLDING_ID][0].preferredDistance = "Long";
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    renderGamePlan();
    return _gpLoadBoards();
  });
  const tile = page.locator('button[data-action="applyGamePlanScenario"][data-arg="3rd-long"]');
  await expect(tile.locator(".gp-score-count")).toHaveText("1");
  await tile.click();
  await expect(page.locator(".gp-spotlight-banner")).toContainText("1 library only");
  const list = page.locator("#gpLibraryList");
  await expect(list).toContainText("Audit High Mesh");
  await expect(list).not.toContainText("Audit Fill Power");
  await page.getByRole("button", { name: "Find More Plays (1)" }).click();
  await expect(list).toContainText("Audit Fill Power");
  await expect(list).not.toContainText("Audit High Mesh");
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(before);
});

test("only exact distinct answers satisfy drafted constraints or earn Script pairing", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const source = { id: "a", type: "Run", play: "Power", basePlay: "Power", constraint1: "  Boot  Right ", constraint2: "BOOT RIGHT", constraint3: "Power", oppositeId: "b", canPlayId: "b", sameAsIds: ["c"] };
    const near = { id: "b", type: "Pass", play: "Boot Right Now", notes: "Boot Right", playFamily: "Boot Right" };
    const word = { id: "c", type: "Movement", play: "Flood", oneWord: "boot right" };
    const base = { id: "d", type: "Movement", play: "Sail", basePlay: "Boot Right" };
    const name = { id: "e", type: "Movement", play: "Boot Right" };
    plays = [source, near, word, base, name];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [source];
    board.assignments.Pass = [near];
    board.assignments[GP_HOLDING_ID] = [name];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    const snapshot = async () => JSON.stringify([plays, await storageManager.getPlaybook(), _gpLoadBoards()]);
    const before = await snapshot();
    const recs = _gpBuildSmartPlanRecommendations();
    const group = recs.groups.find((item) => item.id === "constraints");
    const gaps = recs.balance.missingComplements;
    const ids = (item) => item.candidates.map(({ play }) => play.id).sort();
    const checked = {
      targets: ids(group),
      missing: gaps.map((gap) => [gap.target, ids(gap)]),
      linked: [near, word, base, name, { ...source }, { ...source, id: "draft", sourcePlayId: source.id }]
        .map((p) => areConstraintLinked(p, source)),
      rank: [_playRank({ constraint1: "Core", oneWord: "Answer" }), _playRank({ playTag1: "Score" }), _playRank({ playTag2: "CORE" })],
      unchanged: before === await snapshot(),
    };
    board.assignments.Movement = [word];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    const updated = await snapshot();
    addSmartGamePlanBalanceComplement(JSON.stringify({ target: "Boot Right", sig: _gpPlaySignature(base) }));
    checked.staleBlocked = updated === await snapshot();
    checked.remaining = _gpBuildSmartPlanRecommendations().balance.missingComplements.map((gap) => gap.target);
    return checked;
  });
  expect(result).toEqual({
    targets: ["c", "d", "e"], missing: [["Boot Right", ["c", "d", "e"]], ["Power", []]],
    linked: [false, true, true, true, false, false], rank: [3, 3, 0], unchanged: true,
    staleBlocked: true, remaining: ["Power"],
  });
});

test("Game Plan records new placements once and leaves older calls untouched", async ({ page }) => {
  const result = await page.evaluate(() => {
    const before = _gpEnsureBoard();
    const sig = _gpPlaySignature(plays[4]);
    _gpAddSigsToBox([sig, sig], "Run");
    _gpMoveBetweenBoxes("Run", GP_HOLDING_ID, sig, 1);
    autoRouteHoldingBox();
    const after = _gpEnsureBoard();
    return { before, after };
  });
  expect(result.before.placementHistory).toBeUndefined();
  expect(result.after.assignments.Run[0]).toEqual(result.before.assignments.Run[0]);
  expect(result.after.placementHistory).toHaveLength(4);
  expect(result.after.placementHistory[1]).toMatchObject({ from: "Opening runs", to: "Holding", method: "Manual · Move" });
  await gamePlanAction(page, "Placement History");
  const log = page.locator(".gp-placement-history");
  await expect(log).toContainText("Manual · Library");
  await expect(log).toContainText("Automatic · Play type");
  await expect(log).toContainText("Audit Fill Power");
  await expect(log).not.toContainText("Audit Low Counter");
});

test("Bucket Audit explains overlapping rules and preserves manual placements", async ({ page }) => {
  const before = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.boxMeta = { Run: { criteria: { down: ["3"] } }, Pass: { criteria: { down: ["3"] } } };
    board.hiddenBoxes = ["Quick"];
    _gpSaveBoards({ ..._gpLoadBoards(), [_gpActiveOpponentKey()]: board });
    renderGamePlan();
    return JSON.stringify(_gpLoadBoards());
  });
  await gamePlanAction(page, "Bucket Audit");
  const audit = page.locator(".gp-placement-history");
  await expect(audit).toContainText("1 overlapping play");
  await expect(audit).toContainText("Quick · Type · Quick · Hidden");
  await audit.getByText(/Plays matching multiple rules \(/).click();
  await expect(audit).toContainText("Audit High Mesh → Pass · Also matches Opening runs");
  await audit.getByText(/Would go to Holding/).click();
  await expect(audit).toContainText("Audit Low Counter");
  expect(await page.evaluate(() => JSON.stringify(_gpLoadBoards()))).toBe(before);
  await page.keyboard.press("Escape");
  await expect(audit).toHaveCount(0);
  const row = page.locator(".gp-box-play").filter({ hasText: "Audit Low Counter" }).first();
  await row.click({ button: "right" });
  await page.getByText("Why is this here?", { exact: true }).last().click();
  await expect(audit).toContainText("Unknown. No linked placement record.");
  await expect(audit).toContainText("Holding · No matching bucket");
});

test("Automatic routing honors current editor values and never bypasses a configured rule", async ({ page }) => {
  const data = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.boxMeta = { Run: { criteria: { down: ["3"], distance: ["Short"] } } };
    const routes = [
      { ...plays[0], preferredDown: "3", preferredDistance: "Short" },
      { id: "new", type: "Run", preferredDown: "2, 3", preferredDistance: "Short" },
      { id: "new", type: "Run", preferredDown: "3", preferredDistance: "Long" },
      { id: "new", type: "Option" },
    ].map((play) => _gpAutoDestinationForPlay(play, board));
    _gpAddSigsToBox([_gpPlaySignature(plays[4])], "Run");
    const saved = _gpEnsureBoard();
    saved.boxLabels.Run = "Renamed bucket";
    _gpExplainPlacement(saved, "Run", plays[4]);
    return routes;
  });
  expect(data).toEqual(["__holding", "Run", "__holding", "Run Option"]);
  await expect(page.locator(".gp-placement-history")).toContainText("Manual · Library");
});

test("Smart Builder checks target rules, hidden boxes and passing-only plans before ranking", async ({ page }) => {
  const result = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.customBoxes = [{ id: "Openers", label: "First series" }];
    const candidates = () => {
      _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
      return _gpBuildSmartPlanRecommendations().groups.find((g) => g.id === "openers")
        .candidates.map(({ play }) => play.type);
    };
    const initial = candidates();
    board.boxMeta.Openers = { criteria: { down: ["4"] } };
    const filtered = candidates();
    board.boxMeta = {};
    board.hiddenBoxes = ["Openers"];
    const hidden = candidates();
    board.hiddenBoxes = [];
    board.allowedPlayTypes = ["Pass"];
    const limited = candidates();
    return { initial, filtered, hidden, limited };
  });
  expect(result.initial).toContain("Run");
  expect(result.filtered).toEqual([]);
  expect(result.hidden).toEqual([]);
  expect(result.limited.every((type) => type === "Pass")).toBe(true);
});

test("Smart Builder blocks a changed film sample before a board write", async ({ page }) => {
  await page.getByRole("button", { name: "Build Plan", exact: true }).click();
  const builder = page.getByRole("dialog", { name: "Smart Game Plan Builder" });
  await expect(builder).toContainText("Audit Owls · All situations · 2 of 2 snaps");
  await expect(builder).toContainText("50% blitz · 1/2 marked");
  const before = await page.evaluate(() => {
    const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    opponents[0].plays[0].game = "New source";
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
    return _gpLoadBoards();
  });
  await builder.locator('[data-action="addSmartGamePlanTopPicks"]').click();
  await expect(page.locator(".toast.show")).toContainText("Scout report changed");
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(before);
});

test("Coverage uses distinct current editor answers while the original board stays intact", async ({ page }) => {
  const before = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.assignments.Run.push({ ...plays[1] }, { ...plays[1], id: "gone" },
      { ...plays[1], personnelVariantId: "retired" });
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    plays[1] = { ...plays[1], preferredDown: "2nd / 3rd", preferredDistance: "Short", type: "Option" };
    invalidatePlaybookRuntimeIndex();
    renderGamePlan();
    return _gpLoadBoards();
  });
  expect(await page.evaluate(() => {
    const board = _gpEnsureBoard();
    const previous = _gpFilters;
    try {
      _gpFilters = { ...previous, filterBoxes: true, preferredDown: "2", preferredDistance: "Short" };
      return _gpFilterBoxList(board.assignments.Run, board).map((p) => p.id);
    } finally {
      _gpFilters = previous;
    }
  })).toEqual(["audit-smart-high"]);
  const tile = (id) => page.locator(`.gp-score-tile[data-arg="${id}"]`);
  await expect(tile("3rd-long").locator(".gp-score-count")).toHaveText("0");
  await expect(tile("3rd-short").locator(".gp-score-count")).toHaveText("1");
  await tile("3rd-short").click();
  await expect(page.locator("#gpLibraryList")).toContainText("Audit High Mesh");
  await expect(page.locator(".gp-spotlight-banner")).toContainText("1 matching play in drafted buckets");
  await page.locator("#gameplan .gp-health").click();
  const review = page.locator(".gp-answer-review");
  await expect(review).toContainText("3 distinct Playbook calls");
  await expect(review).toContainText("2 placements excluded");
  await expect(review).toContainText("3rd & Long");
  await expect(review).not.toContainText("3rd & Short");
  await expect(review).toContainText("2/3");
  await page.keyboard.press("Escape");
  await gamePlanAction(page, "Coverage");
  for (const bucket of ["Opening runs", "Pass"]) {
    await expect(page.locator(`[title="${bucket} × 3rd & Short: 1"]`)).toHaveText("1");
  }
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(before);
});

test("Play Workflow shows editor preferences, actual locations and planned reps without changing copies", async ({ page }) => {
  await goToTab(page, "playbook");
  const state = () => page.evaluate(() => [_gpLoadBoards(), script, wristbandCards,
    storageManager.get(STORAGE_KEYS.CALL_SHEET), storageManager.get(STORAGE_KEYS.PLAY_READINESS)]);
  await page.evaluate(() => {
    const copy = { ...plays[1], play: "Saved call" };
    plays[1].preferredDown = "2, 3";
    script = [{ isSeparator: true, label: "Team" }, { ...copy, reps: 4 }];
    callSheetNeedsInit = true;
    storageManager.set(STORAGE_KEYS.CALL_SHEET, { "2nd-medium": { left: [], right: [copy] } });
    wbNumberStyle = "letters";
    wristbandCards = [{ name: "Red", data: [copy, copy], merges: [0] }, { name: "Blue", data: [copy] }];
    renderPlaybook();
  });
  const before = await state();
  const row = page.locator("#playbookTable tbody tr").filter({ hasText: "Audit High Mesh" }).first();
  await expect(row.locator(".pb-wf-chips")).toBeVisible();
  await row.locator(".pb-wf-chips").click({ timeout: 5000 });
  const panel = page.locator("#pbWfPanelBody");
  await expect(panel).toContainText("Down 2 / 3");
  await expect(panel).toContainText("Auto-route today · Pass");
  await expect(panel).toContainText("4 reps in script");
  await expect(panel).toContainText("Team");
  await expect(panel).toContainText("2nd Down Medium (4-6) - Right");
  await expect(panel).toContainText("Red · #A11 / Blue · #B11");
  await expect(panel).not.toContainText("Practice history");
  await page.keyboard.press("Escape");
  expect(await state()).toEqual(before);
});

test("Smart Builder needs editor evidence before ranking a situational call, opener or answer", async ({ page }) => {
  const result = await page.evaluate(() => {
    const base = { type: "Pass", formation: "Rex", oneWord: "Ace", keyPlayerName1: "Lucas", preferredHash: "Left" };
    plays = [
      { ...base, id: "scout", play: "Scout only", practiceFront: "Even", practiceCoverage: "Cover 3" },
      { ...base, id: "warning", play: "Shot", basePlay: "Pair", deadVs: "Man blitz" },
      { ...base, id: "partial", play: "Short only", basePlay: "Pair", preferredDistance: "Short", notes: "Manage clock" },
      { ...base, id: "option", play: "Pitch", type: "Option", preferredDown: "1" },
      { ...base, id: "both", play: "Hitch", preferredDown: "2nd / 3rd", preferredDistance: "Short" },
      { ...base, id: "red", play: "Sprint", preferredSituation: "Red Zone" },
      { ...base, id: "answer", play: "Mesh", goodVsMan: true },
    ];
    invalidatePlaybookRuntimeIndex();
    const before = JSON.stringify(plays);
    const groups = _gpBuildSmartPlanRecommendations().groups;
    return { groups: Object.fromEntries(groups.map((g) => [g.id, g.candidates.map((c) => c.play.id).sort()])),
      untouched: before === JSON.stringify(plays) };
  });
  expect(result.untouched).toBe(true);
  expect(result.groups.openers).toEqual(["option"]);
  expect(result.groups.situational).toEqual(["both", "red"]);
  expect(result.groups.answers).toEqual(["answer"]);
});

test("Smart Builder refuses unseen picks after an editor change", async ({ page }) => {
  const picks = await openSmartTopPicks(page);
  const before = await page.evaluate(() => {
    plays[0].play = "Replacement after preview";
    invalidatePlaybookRuntimeIndex();
    return _gpLoadBoards();
  });
  await picks.locator('[data-action="addSmartGamePlanTopPicks"]').click();
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(before);
  await expect(page.locator(".toast.show")).toContainText(/changed/i);
});

test("Player auto-fill keeps each starting shift and skips only exact repeats", async ({ page }) => {
  const result = await page.evaluate(() => {
    const base = { ...plays[0], keyPlayerName1: "Lucas" };
    const calls = [base, { ...base, cellPreShift: "Hag" }, { ...base, cellPreShift: "HAG" }];
    const targets = (existingSheet) => buildPlayerCategoryAutoFillTargets(calls, { existingSheet })
      .map((set) => set.has("player1"));
    return [targets({}), targets({ player1: { left: [base] } })];
  });
  expect(result).toEqual([[true, true, false], [false, true, false]]);
});

test("Smart Builder saves a new box and its call together or leaves the board untouched", async ({ page }) => {
  await openSmartTopPicks(page);
  const add = page.locator(".gp-smart-builder-play").filter({ hasText: "Alpha Audit Opener" })
    .getByRole("button", { name: "Add", exact: true }).first();
  const before = await page.evaluate(() => _gpLoadBoards());
  await refuseNextSmartSave(page, "GAME_PLAN_BOARDS");
  await add.click();
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(before);
  await expect(page.locator(".toast.show")).toContainText(/could not save/i);
  await add.click();
  const board = await page.evaluate(() => _gpLoadBoards()[_gpActiveOpponentKey()]);
  expect(board.customBoxes.filter(({ id }) => id === "Openers")).toHaveLength(1);
  expect(board.assignments.Openers.map(({ play }) => play)).toEqual(["Alpha Audit Opener"]);
});

test("Suggest rejects an edited call even if its ID and bucket eligibility still match", async ({ page }) => {
  await page.locator('#gameplan [data-action="gpSuggestFillBox"][data-arg="Run"]:visible').first().click();
  const choice = page.getByRole("dialog", { name: "Smart Fill" }).getByRole("button", { name: /Audit Fill Power/ });
  await expect(choice).toBeVisible();
  const before = await page.evaluate(() => {
    plays[4].formation = "Replacement";
    return _gpLoadBoards();
  });
  await choice.click();
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(before);
  await expect(page.locator(".toast.show")).toContainText(/changed/i);
});
