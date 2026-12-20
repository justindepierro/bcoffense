const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const airCalls = ["Audit Alpha", "Audit Zulu"];
const draftedCalls = [...airCalls, "Audit Counter"];

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Game Plan.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await page.evaluate(async () => {
    const fields = { formation: "Doubles", personnel: "11", preferredDown: "1", preferredHash: "left" };
    const counter = { ...fields, id: "handoff-counter", type: "Run", play: "Audit Counter" };
    const alpha = { ...fields, id: "handoff-alpha", type: "Pass", play: "Audit Alpha", notes: "Playbook note", _gpFlags: { wb: true } };
    const zulu = { ...fields, id: "handoff-zulu", type: "Pass", play: "Audit Zulu" };
    const holding = { ...fields, id: "handoff-holding", type: "Quick", play: "Audit Holding", _gpFlags: { wb: true } };
    plays = [counter, zulu, alpha, holding];
    filteredPlays = plays.slice();
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [counter, alpha];
    board.assignments.Pass = [zulu, alpha];
    board.assignments[GP_HOLDING_ID] = [holding];
    board.boxLabels.Pass = "Audit Air";
    board.boxOrder = ["Pass", "Run"];
    board.sort.Pass = "play";
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    renderGamePlan();
  });
});

async function gamePlanAction(page, name) {
  await page.locator("#gameplan").getByRole("button", { name: "Actions", exact: true }).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: typeof name === "string" }).click();
}

async function snapshotScript(page) {
  return page.evaluate(() => script.map((row) => row.isSeparator ? row.label : row.play));
}

test("Game Plan creates Script periods in board order and skips duplicate calls", async ({ page }, testInfo) => {
  const before = await snapshotScript(page);
  await gamePlanAction(page, "Create Script");
  const review = page.getByRole("dialog", { name: "Create Script from Game Plan" });
  await expect(review).toContainText("3 plays in 2 new periods");
  await expect(review).toContainText("1 duplicate skipped");
  await expect(review).not.toContainText("Audit Holding");
  await page.screenshot({ path: testInfo.outputPath("script-review.png"), animations: "disabled", scale: "css" });
  await review.getByRole("button", { name: "Cancel" }).click();
  expect(await snapshotScript(page)).toEqual(before);

  await gamePlanAction(page, "Create Script");
  await review.getByRole("button", { name: "Create Periods" }).click();
  const save = page.getByRole("dialog", { name: "Save Script Destination?" });
  await save.getByRole("button", { name: "Save to Script Library" }).click();
  await expect(page.locator("#script.panel.active")).toBeVisible();
  expect(await snapshotScript(page)).toEqual([...before, "Audit Air", ...airCalls, "Run", "Audit Counter"]);
  await page.screenshot({ path: testInfo.outputPath("script-periods.png"), animations: "disabled", scale: "css" });

  await goToTab(page, "gameplan");
  await gamePlanAction(page, "Create Script");
  await expect(page.locator(".toast")).toContainText("already in this Script");
  expect(await snapshotScript(page)).toEqual([...before, "Audit Air", ...airCalls, "Run", "Audit Counter"]);
  expect(await page.evaluate(() => getSavedScripts().find(({ id }) => id === activeScriptSaveId)?.plays.map((row) => row.isSeparator ? row.label : row.play)))
    .toEqual([...before, "Audit Air", ...airCalls, "Run", "Audit Counter"]);
});

test("Game Plan previews Call Sheet membership, preserves sorted order, and cancels cleanly", async ({ page }, testInfo) => {
  await gamePlanAction(page, "Send to Call Sheet");
  const review = page.getByRole("dialog", { name: "Send Game Plan to Call Sheet" });
  await expect(review.locator("[data-transfer-preview]")).toContainText("4 selected");
  await expect(review.locator("[data-transfer-preview]")).toContainText("1 repeated in source");
  await review.getByText("Play and category details").click();
  await expect(review.getByText("Audit Holding")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("callsheet-review.png"), animations: "disabled", scale: "css" });
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  expect(await page.evaluate(() => callSheet["1st-down"].left.some((play) => play.play?.startsWith("Audit ")))).toBe(false);

  await gamePlanAction(page, "Send to Call Sheet");
  await review.getByRole("button", { name: "Append to Call Sheet" }).click();
  await expect(page.locator("#callsheet.panel.active")).toBeVisible();
  expect(await page.evaluate(() => callSheet["1st-down"].left.map((play) => play.play)
    .filter((name) => name?.startsWith("Audit ")))).toEqual(draftedCalls);
  await goToTab(page, "gameplan");
  await gamePlanAction(page, "Send to Call Sheet");
  await expect(review.locator("[data-transfer-preview]")).toContainText("3 already placed");
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("Game Plan builds an Index Card from unique drafted calls in source order", async ({ page }, testInfo) => {
  await gamePlanAction(page, /^Build Index Card/);
  const review = page.getByRole("dialog", { name: "Build Index Card" });
  await expect(review).toContainText("Game Day Call Card");
  await expect(review).toContainText("3 drafted calls");
  await expect(review).toContainText("1 repeated");
  await expect(review).not.toContainText("Audit Holding");
  await page.screenshot({ path: testInfo.outputPath("index-card-review.png"), animations: "disabled", scale: "css" });
  await review.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate(() => _csCards().length)).toBe(0);

  await gamePlanAction(page, /^Build Index Card/);
  await review.getByRole("button", { name: "Build Card" }).click();
  const callsheet = page.locator("#callsheet.panel.active");
  await expect(callsheet.getByRole("group", { name: "Index cards" })).toBeVisible();
  const calls = callsheet.locator(".cs-index-editor-stage .cs-index-play-text");
  await expect(calls).toHaveCount(3);
  for (const [index, name] of draftedCalls.entries()) await expect(calls.nth(index)).toContainText(name);
  await callsheet.locator('[data-action="previewCurrentCallSheetIndexCard"]:visible').click();
  const preview = page.getByRole("dialog", { name: "Index Card Print Preview" });
  await expect(preview).toBeVisible();
  await expect(preview).not.toContainText("Audit Holding");
  await page.screenshot({ path: testInfo.outputPath("index-card-preview.png"), animations: "disabled", scale: "css" });
  await preview.getByRole("button", { name: "Back", exact: true }).click();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).indexCards.map(({ name }) => name)))
    .toEqual(["Game Day Call Card"]);
});

test("Game Plan box handoffs keep the selected box and respect visible Call Sheet categories", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    script = [{ id: "handoff warmup", isSeparator: true, label: "Warmup" }, { id: "handoff team", isSeparator: true, label: "Team" }];
    ensureCallSheetReady();
    callSheet["base-run"].left = [{ play: "Existing hidden call" }];
    callSheetSettings.hiddenCategoryIds = ["base-run"];
    callSheetSettings.allowedPlayTypes = ["Run"];
    saveCallSheet();
    saveCallSheetSettings();
  });
  await page.locator('#gameplan [data-action="pushGamePlanBoxToCallSheet"][data-arg="Run"]:visible').click();
  const callSheetReview = page.getByRole("dialog", { name: "Push Box to Call Sheet" });
  await expect(callSheetReview.locator("[data-transfer-preview]")).toContainText("2 selected");
  await expect(callSheetReview.locator("[data-transfer-preview]")).toContainText("1 excluded by play type");
  await callSheetReview.getByText("Play and category details").click();
  await expect(callSheetReview).not.toContainText("Audit Zulu");
  await callSheetReview.getByRole("button", { name: "Replace Target Categories" }).click();
  await expect(page.locator(".toast")).toContainText("1 play added to Call Sheet");
  expect(await page.evaluate(() => ({
    hidden: callSheet["base-run"].left.map((play) => play.play),
    first: callSheet["1st-down"].left.map((play) => play.play),
  }))).toEqual({ hidden: ["Existing hidden call"], first: ["Audit Counter"] });

  await page.locator('#gameplan [data-action="loadGamePlanBoxIntoScript"][data-arg="Pass"]:visible').click();
  await page.getByRole("dialog", { name: "Load Audit Air" }).getByRole("button", { name: "Add", exact: true }).click();
  const period = page.getByRole("dialog", { name: /Add To Period/i });
  await period.getByRole("button", { name: /^Team/ }).click();
  await page.getByRole("dialog", { name: "Save Script Destination?" }).getByRole("button", { name: "Keep recovery draft" }).click();
  expect(await snapshotScript(page)).toEqual(["Warmup", "Team", ...airCalls]);
  await page.screenshot({ path: testInfo.outputPath("box-transfer.png"), animations: "disabled", scale: "css" });
});

test("Game Plan Wristband review respects source, destination, order, and duplicates", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    showWbTypeChoice();
    wbClassicColumns = 2;
    wristbandCards = [];
    currentCardIndex = 0;
    cellCustomizations = {};
  });
  await gamePlanAction(page, "Send to Wristband");
  const review = page.getByRole("dialog", { name: "Send Game Plan to Wristband" });
  const preview = review.locator("[data-transfer-preview]");
  await expect(preview).toContainText("3 to add");
  await expect(preview).toContainText("1 repeated in the Game Plan");
  await review.getByLabel("Plays").selectOption("marked");
  await expect(preview).toContainText("2 to add");
  await review.getByLabel("Plays").selectOption("box:Pass");
  await expect(review.getByLabel("Plays").locator("option:checked")).toHaveText("Audit Air (2)");
  await review.getByLabel("Destination").selectOption("new");
  await review.getByLabel("New card name").fill("Audit QB card");
  await page.screenshot({ path: testInfo.outputPath("wristband-review.png"), animations: "disabled", scale: "css" });
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await page.evaluate(() => wristbandCards.length)).toBe(0);

  await gamePlanAction(page, "Send to Wristband");
  await review.getByLabel("Plays").selectOption("box:Pass");
  await review.getByLabel("Destination").selectOption("new");
  await review.getByLabel("New card name").fill("Audit QB card");
  await review.getByRole("button", { name: "Send Plays" }).click();
  await page.getByRole("dialog", { name: /^Save Wristband/ }).getByRole("button", { name: "Keep Editing" }).click();
  await expect(page.locator("#wristband.panel.active")).toBeVisible();
  expect(await page.evaluate(() => wristbandCards.map(({ name, data }) => ({ name, plays: data.filter(Boolean).map((play) => play.play) }))))
    .toEqual([{ name: "Audit QB card", plays: airCalls }]);
  await goToTab(page, "gameplan");
  await gamePlanAction(page, "Send to Wristband");
  await review.getByLabel("Plays").selectOption("box:Pass");
  await review.getByLabel("Destination").selectOption("0");
  await expect(preview).toContainText("2 already on the selected cards");
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("Practice coverage filters planned reps and keeps unmatched calls out of transfers", async ({ page }) => {
  await page.evaluate(() => {
    const board = _gpLoadBoards()[_gpActiveOpponentKey()];
    board.assignments.Pass.push({ id: "gone", play: "Removed" });
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    script = [{ isSeparator: true, label: "Team" }, { ...plays[1], reps: 4 }, { ...plays[0], reps: 1 }];
    saveInstallationData({ installed: { personnel: ["11"], formation: ["Doubles"], play: ["Audit Alpha"] } });
    renderGamePlan();
  });
  await page.locator("#gameplan .gp-health").click();
  const panel = page.locator(".gp-practice");
  await panel.getByText("Practice coverage (2/3 scheduled)").click();
  const rows = panel.locator(".gp-practice-row:visible");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "Alpha" })).toContainText("Installed · unscheduled");
  await expect(rows.filter({ hasText: "Zulu" })).toContainText("Scheduled · needs teaching");
  await panel.locator("select").selectOption("Installed · unscheduled");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Audit Alpha");
  await panel.locator("select").selectOption("over");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Audit Zulu");
  await panel.locator("input").fill("4");
  await expect(rows).toHaveCount(0);
  await panel.locator("select").selectOption("under");
  await expect(rows).toHaveCount(2);
  await page.keyboard.press("Escape");
  const opener = page.locator('#gameplan [data-action="loadGamePlanBoxIntoScript"][data-arg="Pass"]:visible');
  await opener.click();
  const review = page.getByRole("dialog", { name: "Load Audit Air" });
  await expect(review).toContainText("1 unmatched");
  await review.getByText("Select none").click();
  await expect(review.locator("input:checked")).toHaveCount(0);
  await review.getByText("Select unscheduled").click();
  await expect(review.locator("input:checked")).toHaveCount(1);
  await expect(review.getByRole("checkbox", { name: /Zulu/ })).not.toBeChecked();
  await review.getByRole("button", { name: "Add", exact: true }).click();
  const period = page.getByRole("dialog", { name: /Add To Period/ });
  await expect(period).toContainText("Audit Alpha");
  await expect(period).not.toContainText("Audit Zulu");
  await page.evaluate(() => { script[1].reps = 8; });
  await period.getByRole("button", { name: /^Team/ }).click();
  await expect(page.locator(".toast")).toContainText("Review the transfer again");
  expect(await snapshotScript(page)).toEqual(["Team", "Audit Zulu", "Audit Counter"]);
});

test("Reconcile adds selected calls to one period and retains older Script work", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [{ isSeparator: true, label: "Inside" }, { id: "old", play: "Old GP", _gpSource: true },
      { isSeparator: true, label: "Team" }, { ...plays[1], reps: 3 }];
    renderScript();
    updateScriptReconcileStatus();
  });
  const badge = page.locator("#scriptGpSyncBadge");
  await expect(badge).toContainText("2 unscheduled");
  await badge.click();
  const review = page.getByRole("dialog", { name: "Load Game Plan" });
  await expect(review).toContainText("1 repeated");
  await expect(review).not.toContainText("Holding");
  await review.getByRole("checkbox", { name: /Counter/ }).uncheck();
  await review.getByRole("button", { name: "Add", exact: true }).click();
  const period = page.getByRole("dialog", { name: /Add To Period/ });
  await period.getByRole("button", { name: /^Inside/ }).click();
  await page.getByRole("button", { name: "Keep recovery draft" }).click();
  expect(await snapshotScript(page)).toEqual(["Inside", "Old GP", "Audit Alpha", "Team", "Audit Zulu"]);
  await expect(badge).toContainText("1 unscheduled");
});

test("To Period preserves approved versions and cancel leaves an empty Script untouched", async ({ page }) => {
  await page.evaluate(() => {
    const source = plays[2];
    source.personnelVariants = [{ id: "heavy", personnel: "22", overrides: { formation: "Wing" } }];
    invalidatePlaybookRuntimeIndex();
    const board = _gpLoadBoards()[_gpActiveOpponentKey()];
    board.assignments.Pass = [
      { ...source, gamePlanPersonnelOverride: "Coach label" },
      { ...source, personnelVariantId: "heavy", play: "Old name" },
      { ...source, personnelVariantId: "gone" },
      { ...source, seasonMediaIsolated: true },
    ];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    script = [];
    renderGamePlan();
  });
  const opener = page.locator('#gameplan [data-action="loadGamePlanBoxIntoScript"][data-arg="Pass"]:visible');
  const review = page.getByRole("dialog", { name: "Load Audit Air" });
  const period = page.getByRole("dialog", { name: /Add To Period/ });
  await opener.click();
  await expect(review).toContainText("2 unmatched");
  await expect(review).not.toContainText("Old name");
  await expect(review).not.toContainText("Coach label");
  await expect(review.getByRole("checkbox")).toHaveCount(2);
  await review.getByRole("button", { name: "Add", exact: true }).click();
  await period.getByRole("button", { name: "Cancel" }).click();
  expect(await snapshotScript(page)).toEqual([]);
  await opener.click();
  await review.getByRole("checkbox", { name: /Doubles/ }).uncheck();
  await review.getByRole("button", { name: "Add", exact: true }).click();
  await period.getByRole("button", { name: /Create Period 1/ }).click();
  await page.getByRole("button", { name: "Keep recovery draft" }).click();
  expect(await page.evaluate(() => ({
    variant: script[1].scriptPersonnelVariantId,
    source: script[1].playbookId,
    boxes: script[1]._gpSource.boxes.map((box) => box.id),
    planned: [..._gpPracticeCoverage(_gpLoadBoards()[_gpActiveOpponentKey()]).groups.values()]
      .filter((group) => group.planned).map((group) => group.variant),
  }))).toEqual({ variant: "heavy", source: "handoff-alpha", boxes: ["Pass"], planned: ["heavy"] });
});
