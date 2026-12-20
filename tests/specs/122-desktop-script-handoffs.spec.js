const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable loopback workspace.");

const period = "Inside Run";
const otherPeriod = "Team Pass";
const practice = "Direct Handoff Audit";
const opponent = "Audit Opponent";
const otherOpponent = "Other Audit Opponent";
const call = { id: "audit-handoff-counter", mediaId: "play:audit-handoff-counter", play: "Audit Counter", formation: "Doubles",
  personnel: "11", lineCall: "Base Bob", type: "Run", preferredDown: "1", preferredHash: "Left",
  personnelVariants: [{ id: "audit-heavy", personnel: "21", overrides: { formation: "Wing Tight", lineCall: "Heavy Bob" } }] };
const outside = { id: "audit-handoff-mesh", mediaId: "play:audit-handoff-mesh", play: "Outside Audit Mesh", formation: "Trips",
  personnel: "11", type: "Pass", preferredDown: "1", preferredHash: "Right" };
const sentinel = { id: "stored-audit-sentinel", play: "Stored Audit Sentinel", formation: "Bunch" };
const untouched = { id: "stored-audit-untouched", play: "Untouched Audit Call", formation: "Ace" };
const dialog = (page, name) => page.getByRole("dialog", { name, exact: typeof name === "string" });
const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
const periods = (page, name) => page.getByRole("region", { name: `${name} period`, exact: true });

async function usePeriodTool(page, name, action) {
  const menu = periods(page, name).locator(".period-tools-menu");
  if (!await menu.evaluate((element) => element.open)) await menu.locator("summary").press("Enter");
  await button(menu, action).press("Enter");
}

async function openHandoff(page, name) {
  const drawer = dialog(page, "Workspace tools");
  if (!await drawer.isVisible()) {
    await page.locator("#script .page-actions-open-btn:visible").press("Enter");
    await button(dialog(page, "Practice Script actions"), /^Workspace Tools/).press("Enter");
  }
  const integrations = drawer.locator('[data-script-tools-section="integrations"]');
  if (!await integrations.evaluate((element) => element.open)) await integrations.locator("summary").press("Enter");
  const trigger = button(integrations, name);
  await trigger.press("Enter");
  return trigger;
}

const expectedPair = ["base", call.personnelVariants[0].id]
  .map((variant) => [call.id, call.mediaId, variant, call.play]);

async function destinationRows(page, destination) {
  return page.evaluate((key) => {
    const rows = key === "gameplan" ? _gpEnsureBoard().assignments.Run : callSheet["1st-down"].left;
    return rows.map((entry) => [getStablePlaySourceId(entry), entry.mediaId || "", entry.personnelVariantId || "base", entry.play]);
  }, destination);
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script handoffs only.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(async ({ period, otherPeriod, practice, opponent, call, outside, sentinel, untouched }) => {
    plays = [call, outside];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: opponent }, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.CALL_SHEET, { "1st-down": { left: [sentinel], right: [] },
      "must-haves": { left: [untouched], right: [] } }, { skipCloudAutoPush: true });
    // Simulate opening Script first while the Call Sheet awaits hydration.
    callSheet = { "must-haves": { left: [{ play: "Stale memory" }], right: [] } };
    callSheetNeedsInit = true;
    script = [{ id: "inside-period", isSeparator: true, label: period },
      createScriptPlayFromPlaybook(call), createScriptPlayFromPlaybook(call),
      { id: "team-period", isSeparator: true, label: otherPeriod }, createScriptPlayFromPlaybook(outside)];
    document.getElementById("scriptName").value = practice;
    renderScript();
  }, { period, otherPeriod, practice, opponent, call, outside, sentinel, untouched });
  const second = page.locator("#scriptPlays [data-drag='scriptStart']").nth(1);
  await second.locator(".script-row-actions > summary").press("Enter");
  await button(second, /^Change script-only personnel color/).press("Enter");
  await button(dialog(page, "Script Personnel"), "21").press("Enter");
  await expect(second).toContainText("Wing Tight");
});

test("Game Plan keeps selected approved reps in order and rejects a stale opponent review", async ({ page }, info) => {
  await usePeriodTool(page, period, `Select or deselect plays in ${period}`);
  await expect(page.locator("#bulkEditIndicator")).toHaveText("2 selected");
  const review = dialog(page, "Send Script to Game Plan");
  const trigger = await openHandoff(page, "Game Plan");
  await expect(review).toContainText("2 selected Script plays");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await openHandoff(page, "Game Plan");
  await button(review, "Auto-route by rules/type").press("Enter");
  await expect(button(review, "Send")).toBeVisible();
  await page.evaluate((name) => storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: name }), otherOpponent);
  await button(review, "Send").press("Enter");
  await expect(page.locator(".toast")).toContainText(/changed/i);
  expect(await destinationRows(page, "gameplan")).toEqual([]);
  await expect(page.locator("#script")).toBeVisible();

  await page.evaluate((name) => storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: name }), opponent);
  await openHandoff(page, "Game Plan");
  await button(review, "Pick one box").press("Enter");
  await button(dialog(page, "Send Script to Box"), "Run").press("Enter");
  await expect(review).toContainText("Send 2 plays from the Script");
  await button(review, "Send").press("Enter");
  const rows = page.locator('#gameplan .gp-box-play[data-box-id="Run"]');
  const headerCount = page.locator("#gameplan .gp-cmd-count");
  await expect(headerCount).toContainText(/^1 unique play · /);
  await expect(rows).toHaveCount(2);
  await expect(rows.locator(".gp-box-play-call")).toHaveText(["Doubles Audit Counter", "Wing Tight Audit Counter"]);
  await expect(rows.nth(0).locator(".gp-box-play-personnel")).toContainText("11");
  await expect(rows.nth(1).locator(".gp-box-play-personnel")).toContainText("21");
  expect(await page.evaluate(() => _gpEnsureBoard().assignments.Run.map((entry) => _gpBoxDisplayPlay(entry).lineCall)))
    .toEqual(["Base Bob", "Heavy Bob"]);
  expect(await destinationRows(page, "gameplan")).toEqual(expectedPair);
  expect(await page.evaluate(() => _gpEnsureBoard().placementHistory.map(({ method, call }) => [method, call])))
    .toEqual([
      ["Transfer · Script · Selected bucket", "11 · Doubles · Audit Counter"],
      ["Transfer · Script · Selected bucket", "21 · Wing Tight · Audit Counter"],
    ]);
  await page.screenshot({ path: info.outputPath("selected-script-game-plan.png"), animations: "disabled", scale: "css" });

  await goToTab(page, "script");
  await usePeriodTool(page, period, `Select or deselect plays in ${period}`);
  await openHandoff(page, "Game Plan");
  await expect(review).toContainText("3 Script plays");
  await button(review, "Auto-route by rules/type").press("Enter");
  await expect(review).toContainText("2 repeated, restricted, or already assigned plays will be skipped");
  await button(review, "Send").press("Enter");
  await expect(page.locator('#gameplan .gp-box-play[data-box-id="Pass"]')).toContainText(outside.play);
  await expect(headerCount).toContainText(/^2 unique plays · /);
  expect(await destinationRows(page, "gameplan")).toEqual(expectedPair);
});

test("Call Sheet append, category replacement, and period Push keep intended calls and hashes", async ({ page }, info) => {
  await usePeriodTool(page, period, `Select or deselect plays in ${period}`);
  const review = dialog(page, "Send Script to Call Sheet");
  const trigger = await openHandoff(page, "Call Sheet");
  await expect(review).toContainText("2 selected plays");
  await button(review, "Cancel").press("Enter");
  await expect(trigger).toBeFocused();
  await openHandoff(page, "Call Sheet");
  await button(review, "Append to existing").press("Enter");
  expect(await destinationRows(page, "callsheet")).toEqual([[sentinel.id, "", "base", sentinel.play], ...expectedPair]);
  const sheet = page.locator("#callsheet");
  await expect(sheet).toBeVisible();
  await button(sheet, "Full Sheet").click();
  await button(sheet, "Back").click();
  const rows = sheet.locator('#callSheetGrid .callsheet-play[data-category="1st-down"][data-hash="left"]');
  await expect(rows.nth(1)).toContainText("Base Bob");
  await expect(rows.nth(2)).toContainText("Wing Tight");
  await expect(rows.nth(2)).toContainText("Heavy Bob");
  await page.screenshot({ path: info.outputPath("selected-script-call-sheet.png"), animations: "disabled", scale: "css" });

  await goToTab(page, "script");
  await openHandoff(page, "Call Sheet");
  await button(review, "Replace categories").press("Enter");
  expect(await destinationRows(page, "callsheet")).toEqual(expectedPair);
  await button(page.locator(".toast"), "Undo").press("Enter");
  expect((await destinationRows(page, "callsheet"))[0][3]).toBe(sentinel.play);

  await page.evaluate(() => {
    // Clear the sent calls so the distinct period Push has its own assertion.
    callSheet["1st-down"].left = callSheet["1st-down"].left.slice(0, 1);
    saveCallSheet();
  });
  await goToTab(page, "script");
  // Select only the other period to ensure direct Push scopes to its own period.
  await usePeriodTool(page, period, `Select or deselect plays in ${period}`);
  await usePeriodTool(page, otherPeriod, `Select or deselect plays in ${otherPeriod}`);
  await expect(page.locator("#bulkEditIndicator")).toHaveText("1 selected");
  await usePeriodTool(page, period, `Push ${period} to call sheet`);
  const push = dialog(page, /Push to Call Sheet/);
  await expect(push).toContainText(`2 play(s) from ${period}`);
  await page.keyboard.press("Escape");
  await expect(button(periods(page, period), `Push ${period} to call sheet`)).toBeFocused();
  expect(await destinationRows(page, "callsheet")).toEqual([[sentinel.id, "", "base", sentinel.play]]);
  await usePeriodTool(page, period, `Push ${period} to call sheet`);
  await button(push, "Push").press("Enter");
  expect(await destinationRows(page, "callsheet")).toEqual([[sentinel.id, "", "base", sentinel.play], ...expectedPair]);
  expect(await page.evaluate(() => ({ right: callSheet["1st-down"].right, other: callSheet["must-haves"].left[0].play })))
    .toEqual({ right: [], other: untouched.play });
});

test("period Call Sheet import uses the chosen categories and restores keyboard focus", async ({ page }) => {
  const toolName = `Import call sheet plays into ${otherPeriod}`;
  const opener = button(periods(page, otherPeriod), toolName);
  const picker = page.locator(".cs-import-modal");
  const selectAll = button(picker, "Select All");
  const clear = button(picker, "Clear");
  const importSelected = button(picker, "Import Selected");
  const categories = picker.getByRole("checkbox");
  const checkedCategories = picker.locator(".cs-import-cat-cb:checked");
  const practiceRows = () => page.evaluate(() => script.map((entry) => entry.isSeparator ? entry.label : entry.play));
  const initial = await practiceRows();

  await usePeriodTool(page, otherPeriod, toolName);
  await expect(picker).toBeVisible();
  await expect(selectAll).toBeFocused();
  await expect(picker).toHaveRole("dialog");
  await expect(picker).toHaveAccessibleName(`📋 Import from Call Sheet → ${otherPeriod}`);
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await expect(categories).toHaveCount(2);
  await selectAll.press("Enter");
  await expect(checkedCategories).toHaveCount(2);
  await clear.press("Enter");
  await expect(checkedCategories).toHaveCount(0);
  await importSelected.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Select at least one category");
  await expect(importSelected).toBeFocused();
  expect(await practiceRows()).toEqual(initial);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.press("Enter");
  await button(picker, "Cancel").press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.press("Enter");
  await page.locator("#scriptCallSheetImportOverlay").click({ position: { x: 8, y: 8 } });
  await expect(picker).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(await practiceRows()).toEqual(initial);

  await opener.press("Enter");
  await picker.locator('input[value="1st-down"]').check();
  await importSelected.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(page.locator(".toast.show")).toContainText("Imported 1 play(s) from call sheet");
  expect(await practiceRows()).toEqual([...initial, sentinel.play]);
  await expect(periods(page, otherPeriod).locator(".period-tools-menu > summary")).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("Script Index Card hydrates the saved Sheet and groups both approved reps", async ({ page }, info) => {
  await usePeriodTool(page, period, `Select or deselect plays in ${period}`);
  await openHandoff(page, "Index Card");
  await button(dialog(page, "Build Index Card"), "Build Card").press("Enter");
  const card = page.locator("#callsheet .cs-index-card--editor");
  await expect(card.getByRole("textbox", { name: "Index Card title" })).toHaveValue(`${practice} Selected Calls`);
  const rows = card.locator(".cs-index-play-text");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Doubles");
  await expect(rows.nth(1)).toContainText("Wing Tight");
  expect(await destinationRows(page, "callsheet")).toEqual([[sentinel.id, "", "base", sentinel.play], ...expectedPair]);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET)["must-haves"].left.map((entry) => entry.play)))
    .toEqual([untouched.play]);
  await page.screenshot({ path: info.outputPath("selected-script-index-card.png"), animations: "disabled", scale: "css" });
});

test("A Run type never borrows the Run box destination on a Script transfer", async ({ page }) => {
  expect(await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.boxMeta.Run = { callSheetCategoryId: "3rd-short-2down" };
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    const play = plays[0];
    const route = (entry) => planCallSheetPlayTransfer([entry]).categories.map(({ id }) => id);
    const explicit = route({ play, sourceBoxId: "Run" });
    const plain = route({ play });
    callSheetSettings.hiddenCategoryIds = ["3rd-short-2down"];
    const hidden = route({ play, sourceBoxId: "Run" });
    callSheetSettings.hiddenCategoryIds = [];
    return [explicit, plain, hidden].map((ids) => ids.includes("3rd-short-2down"));
  })).toEqual([true, false, false]);
  await openHandoff(page, "Call Sheet");
  const review = dialog(page, "Send Script to Call Sheet");
  await expect(review).not.toContainText("3rd and Short (2 Down)");
  await button(review, "Append to existing").press("Enter");
  await expect(page.locator("#callsheet")).toBeVisible();
  expect(await page.evaluate(() => {
    const bucket = callSheet["3rd-short-2down"];
    return [...(bucket?.left || []), ...(bucket?.right || [])];
  })).toEqual([]);
});

test("Roster links, duplicate names and starter changes stay distinct from manual overrides", async ({ page }) => {
  const result = await page.evaluate(() => {
    saveTeamRoster([{ id: "linked", name: "Lucas" }, { id: "a", name: "Marco" }, { id: "b", name: "Marco" }]);
    const linked = { ...plays[0], keyPlayerName1: "Old", keyPlayerRosterId1: "linked" };
    const targets = buildPlayerCategoryAutoFillTargets([
      linked, { ...linked, id: "missing", keyPlayerName1: "Lucas", keyPlayerRosterId1: "missing" },
      { ...linked, id: "ambiguous", keyPlayerName1: "Marco", keyPlayerRosterId1: "a" },
      { ...linked, id: "second" },
    ]);
    const original = getBasePlayerAssignments;
    try {
      getBasePlayerAssignments = () => ({ qb: "first" });
      const row = createScriptPlayFromPlaybook(plays[0]);
      const manual = createScriptPlayFromPlaybook({ ...plays[0], playerAssignments: { qb: "manual" } });
      getBasePlayerAssignments = () => ({ qb: "next" });
      return [targets.map((set) => [...set]), getScriptPlayerAssignments(row).qb, getScriptPlayerAssignments(manual).qb];
    } finally {
      getBasePlayerAssignments = original;
    }
  });
  expect(result).toEqual([[["player1"], [], [], ["player1"]], "next", "manual"]);
});

test("Period import keeps both personnel versions and skips only repeated versions", async ({ page }) => {
  await page.evaluate(() => {
    const heavy = { ...plays[0], personnelVariantId: "audit-heavy" };
    storageManager.set(STORAGE_KEYS.CALL_SHEET, {
      "1st-down": { left: [plays[0], heavy], right: [heavy] },
    }, { skipCloudAutoPush: true });
  });
  await usePeriodTool(page, otherPeriod, `Import call sheet plays into ${otherPeriod}`);
  const picker = page.locator(".cs-import-modal");
  await picker.locator('input[value="1st-down"]').check();
  await button(picker, "Import Selected").press("Enter");
  await expect(picker).toHaveCount(0);
  expect(await page.evaluate(() => script.slice(5).map((row) => [
    getStablePlaySourceId(row), getScriptPersonnelVariantId(row), getScriptDisplayPlay(row).formation,
  ]))).toEqual([[call.id, "base", "Doubles"], [call.id, "audit-heavy", "Wing Tight"]]);
});

test("Holding does not block a Script draft and hidden drafted calls still count", async ({ page }) => {
  await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    board.assignments[GP_HOLDING_ID] = [plays[0]];
    board.assignments.Pass = [plays[1]];
    board.hiddenBoxes = ["Pass"];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
  });
  await openHandoff(page, "Game Plan");
  const review = dialog(page, "Send Script to Game Plan");
  await button(review, "Auto-route by rules/type").press("Enter");
  await expect(review).toContainText("Send 2 plays from the Script");
  await button(review, "Send").press("Enter");
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  expect(await destinationRows(page, "gameplan")).toEqual(expectedPair);
  expect(await page.evaluate(() => _gpEnsureBoard().assignments[GP_HOLDING_ID].length)).toBe(1);
});

test("Shifted reps survive a Script round trip and an editor change cancels pending placement", async ({ page }) => {
  await page.evaluate(() => {
    const shifted = { ...script[1], id: "hag-rep", scriptPreShift: "Hag" };
    script.push(shifted, { ...shifted, id: "repeat", scriptPreShift: "HAG" });
    renderScript();
  });
  const review = dialog(page, "Send Script to Game Plan");
  await openHandoff(page, "Game Plan");
  await button(review, "Auto-route by rules/type").click();
  await expect(review).toContainText("Send 4 plays from the Script");
  await page.evaluate(() => { plays[0].type = "Option"; });
  await button(review, "Send").click();
  await expect(page.locator(".toast")).toContainText(/changed/i);
  expect(await destinationRows(page, "gameplan")).toEqual([]);

  await openHandoff(page, "Game Plan");
  await button(review, "Auto-route by rules/type").click();
  await button(review, "Send").click();
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  const result = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    return {
      drafted: board.assignments["Run Option"].map((play) => [play.type, play.cellPreShift || ""]),
      planned: _gpScriptCandidates(board, { boxId: "Run Option" }).calls.map((call) => call.planned),
      explicit: _gpPlanIncomingCalls(board, board.assignments["Run Option"], "Pass").count,
      repeated: _gpPlanIncomingCalls(board, board.assignments["Run Option"], "Run Option").count,
      history: board.placementHistory.map(({ call }) => call),
    };
  });
  expect(result.drafted).toEqual([["Option", ""], ["Option", ""], ["Option", "Hag"]]);
  expect(result.planned).toEqual([1, 1, 2]);
  expect(result.explicit).toBe(3);
  expect(result.repeated).toBe(0);
  expect(result.history.filter((label) => label.includes("HAG →"))).toHaveLength(1);
});
