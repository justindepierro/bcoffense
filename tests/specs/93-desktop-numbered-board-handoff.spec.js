const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const title = "Audit Friday Coach Band";
const otherTitle = "Audit Alternate Coach Band";
const wide = {
  id: "handoff-wide", mediaId: "diagram:handoff-wide", formation: "Trips", play: "Audit Zulu Screen",
  type: "Pass", personnel: "11", protection: "Slide", preferredDown: "1", preferredHash: "left",
  personnelVariants: [{ id: "handoff-heavy", personnel: "12", overrides: { formation: "Heavy Audit", protection: "Max" } }],
};
const quick = {
  id: "handoff-quick", mediaId: "diagram:handoff-quick", formation: "Doubles", play: "Audit Alpha Stick",
  type: "Pass", personnel: "11", preferredDown: "1", preferredHash: "left",
};
const expected = [
  { id: wide.id, sourceId: wide.id, mediaId: wide.mediaId, variant: "handoff-heavy", formation: "Heavy Audit", personnel: "12", number: 11 },
  { id: quick.id, sourceId: quick.id, mediaId: quick.mediaId, variant: "base", formation: "Doubles", personnel: "11", number: 12 },
];

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop workbench and saved wristband fixtures.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await page.evaluate(async ({ wide, quick, otherTitle }) => {
    plays = [wide, quick];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const layout = { wristbandType: "classic", wristbandColumns: 3, numberStyle: "continuous" };
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      ...layout, id: "alternate-board-band", title: otherTitle,
      cards: [{ name: "Alternate", data: [quick, null, null, wide] }],
      cellStyles: { "0-3": { personnelVariantId: "handoff-heavy" } },
    }]);
    hydrateWristbandState({
      ...layout,
      cards: [{ name: "Friday Calls", data: [wide, null, null, quick] }],
      cellStyles: { "0-0": { personnelVariantId: "handoff-heavy" } },
    });
  }, { wide, quick, otherTitle });
});

async function saveBand(page, name) {
  await page.getByTestId("save-wristband").click();
  const save = page.getByRole("dialog", { name: "Save Wristband As" });
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "OK", exact: true }).click();
  await expect(save).toBeHidden();
  return page.evaluate((name) => storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS).find((record) => record.title === name), name);
}

async function action(page, tab, name) {
  await page.locator(`#${tab} .page-actions-open-btn`).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).click();
}

async function snapshot(page, source) {
  return page.evaluate((source) => {
    const board = _gpEnsureBoard();
    const rows = source === "board" ? board.assignments.Pass : source === "saved"
      ? board.loadedWristband.plays : callSheet["1st-down"].left;
    return rows.map((row) => {
      const effective = source === "saved" ? row : getCallSheetEffectivePlay(row);
      return {
        id: row.id, sourceId: getStablePlaySourceId(row), mediaId: getPlayMediaId(row), variant: row.personnelVariantId || "base",
        formation: effective.formation, personnel: effective.personnel, number: row.wristbandNumber ?? null,
      };
    });
  }, source);
}

async function loadBoardBand(page, name) {
  await action(page, "gameplan", "Load Wristband");
  const dialog = page.getByRole("dialog", { name: /Load Wristband/ });
  await dialog.getByRole("button", { name: new RegExp(name) }).click();
  await expect(dialog).toBeHidden();
}

async function sendBoardToCallSheet(page) {
  await action(page, "gameplan", "Send to Call Sheet");
  const review = page.getByRole("dialog", { name: "Send Game Plan to Call Sheet" });
  await expect(review.locator("[data-transfer-preview]")).toContainText("2 selected");
  await review.getByText("Play and category details").click();
  return review;
}

const sheetRows = (page) => page.locator('#callSheetGrid .callsheet-play[data-category="1st-down"][data-hash="left"]');

async function showFirstDown(page) {
  const sheet = page.locator("#callsheet.panel.active");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
}

async function expectReviewNumbers(review, firstNumber, secondNumber) {
  await expect(review.getByText(`#${firstNumber} 12 · Heavy Audit · ${wide.play} ·`).first()).toBeVisible();
  await expect(review.getByText(`#${secondNumber} 11 · Doubles · ${quick.play} ·`).first()).toBeVisible();
}

test("The current numbered Wristband card carries variant, call order and media to Game Plan", async ({ page }, info) => {
  const grid = page.locator("#wristbandGrid");
  await expect(grid.locator(".num-cell").filter({ hasText: /^11$/ })).toBeVisible();
  await expect(grid.locator(".num-cell").filter({ hasText: /^12$/ })).toBeVisible();
  await expect(grid.getByText(/Heavy Audit/)).toBeVisible();
  const saved = await saveBand(page, title);
  expect(saved.cards[0].data[0]).toMatchObject({ id: wide.id, mediaId: wide.mediaId });
  expect(saved.cards[0].data[3]).toMatchObject({ id: quick.id, mediaId: quick.mediaId });
  expect(saved.cellStyles["0-0"].personnelVariantId).toBe("handoff-heavy");
  await action(page, "wristband", "Send to Game Plan");
  const transfer = page.getByRole("dialog", { name: /Send to Game Plan/ });
  await expect(transfer).toContainText("2 plays from Friday Calls");
  await transfer.getByRole("button", { name: "Auto-route by rules and type" }).click();
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  const rows = page.locator('#gameplan .gp-box-play[data-box-id="Pass"]');
  await expect(rows.locator(".gp-box-play-call")).toHaveText([/Heavy Audit.*Audit Zulu Screen/, /Doubles.*Audit Alpha Stick/]);
  await expect(rows.first().locator(".gp-box-play-personnel")).toContainText("12");
  expect(await snapshot(page, "board")).toEqual(expected);
  await page.screenshot({ path: info.outputPath("game-plan-card-handoff.png"), animations: "disabled" });

  const review = await sendBoardToCallSheet(page);
  await expectReviewNumbers(review, 11, 12);
  await review.getByRole("button", { name: "Append to Call Sheet" }).click();
  await showFirstDown(page);
  await expect(sheetRows(page).locator(".cs-wristband-number")).toHaveText(["#11", "#12"]);
  expect(await snapshot(page, "sheet")).toEqual(expected);

  await goToTab(page, "gameplan");
  await rows.first().locator(".gp-box-play-personnel").click();
  const personnel = page.getByRole("dialog", { name: "Game Plan Personnel" });
  await personnel.getByRole("button", { name: /11 · Primary/ }).click();
  expect((await snapshot(page, "board"))[0]).toMatchObject({ variant: "base", number: null });
});

test("Game Plan uses the selected saved card for Call Sheet numbers and preserves call identity", async ({ page }, info) => {
  const saved = await saveBand(page, title);
  await goToTab(page, "gameplan");
  await page.evaluate(({ wide, quick }) => {
    const board = _gpCreateEmptyBoard();
    board.assignments.Pass = [copyPlayWithSourceIdentity(getEffectivePlayVariant(wide, "handoff-heavy")), copyPlayWithSourceIdentity(quick)];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    renderGamePlan();
  }, { wide, quick });

  await loadBoardBand(page, otherTitle);
  expect(await page.evaluate(() => _gpEnsureBoard().loadedWristband.name)).toBe(otherTitle);
  await loadBoardBand(page, title);
  expect(await page.evaluate(() => _gpEnsureBoard().loadedWristband.id)).toBe(saved.id);
  expect(await snapshot(page, "saved")).toEqual(expected);

  const review = await sendBoardToCallSheet(page);
  await expect(review).toContainText(`Numbers come from ${title}`);
  await expectReviewNumbers(review, 11, 12);
  await page.screenshot({ path: info.outputPath("call-sheet-number-review.png"), animations: "disabled" });
  await review.getByRole("button", { name: "Append to Call Sheet" }).click();
  await showFirstDown(page);
  await expect(sheetRows(page).locator(".cs-wristband-number")).toHaveText(["#11", "#12"]);
  expect(await snapshot(page, "sheet")).toEqual(expected);
  const gamePlanSource = page.locator("#csSourceBar").getByRole("button", { name: /Game Plan/ });
  await expect(gamePlanSource).toContainText("2 placed · 0 ready");
  await page.screenshot({ path: info.outputPath("call-sheet-number-links.png"), animations: "disabled" });

  await page.reload();
  await goToTab(page, "callsheet");
  await showFirstDown(page);
  await expect(sheetRows(page).locator(".cs-wristband-number")).toHaveText(["#11", "#12"]);
  expect(await snapshot(page, "sheet")).toEqual(expected);
  await expect(gamePlanSource).toContainText("2 placed · 0 ready");

  // The destination's explicit link takes precedence over the board's card.
  await page.locator("#callsheet").getByRole("button", { name: "Wristband", exact: true }).click();
  const link = page.getByRole("dialog", { name: "Load Wristband to Call Sheet" });
  const picker = link.getByLabel("Saved wristband");
  const alternate = await picker.locator("option").filter({ hasText: otherTitle }).getAttribute("value");
  await picker.selectOption(alternate);
  await link.getByRole("button", { name: "Link numbers", exact: true }).click();
  await expect(sheetRows(page).locator(".cs-wristband-number")).toHaveText(["#12", "#11"]);
  await goToTab(page, "gameplan");
  await sendBoardToCallSheet(page);
  await expect(review).toContainText(`Numbers follow the Call Sheet’s linked wristband, ${otherTitle}`);
  await expectReviewNumbers(review, 12, 11);
  await review.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate(() => ({
    board: _gpEnsureBoard().loadedWristband.id,
    sheet: callSheetSettings.loadedWristbandId,
  }))).toEqual({ board: saved.id, sheet: "alternate-board-band" });
  expect(await snapshot(page, "sheet")).toEqual([{ ...expected[0], number: 12 }, { ...expected[1], number: 11 }]);
});

test("The active three-column card follows printed number order and skips absorbed legacy slots", async ({ page }) => {
  await page.evaluate(({ wide, quick }) => {
    const hidden = { id: "handoff-absorbed", play: "Audit absorbed slot", formation: "Hidden", type: "Pass" };
    hydrateWristbandState({
      wristbandType: "classic", wristbandColumns: 3, numberStyle: "continuous",
      cards: [{ name: "Merged Friday Calls", data: [null, hidden, quick, wide], merges: [0] }],
      cellStyles: { "0-3": { personnelVariantId: "handoff-heavy" } },
    });
    const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    saved.push({ id: "legacy-raw-band", title: "Audit legacy array card", cards: [[quick, wide]] });
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, saved);
  }, { wide, quick });
  await expect(page.locator("#wristbandGrid").getByText("Audit absorbed slot")).toHaveCount(0);
  await action(page, "wristband", "Send to Game Plan");
  const transfer = page.getByRole("dialog", { name: /Send to Game Plan/ });
  await expect(transfer).toContainText("2 plays from Merged Friday Calls");
  await transfer.getByRole("button", { name: "Pick a box" }).click();
  await page.getByRole("dialog", { name: /Send to Box/ }).getByRole("button", { name: "Pass", exact: true }).click();
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  expect(await snapshot(page, "board")).toEqual([{ ...expected[0], number: 12 }, { ...expected[1], number: 50 }]);

  await loadBoardBand(page, "Audit legacy array card");
  expect(await snapshot(page, "saved")).toEqual([
    { ...expected[1], number: 11 },
    { ...expected[0], variant: "base", formation: wide.formation, personnel: wide.personnel, number: 12 },
  ]);
});

test("Wristband review refuses a changed opponent or card before writing", async ({ page }) => {
  const review = page.getByRole("dialog", { name: /Send to Game Plan/ });
  await action(page, "wristband", "Send to Game Plan");
  await expect(review).toBeVisible();
  await page.evaluate(() => storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: "Late opponent" }));
  await review.getByRole("button", { name: "Auto-route by rules and type" }).click();
  await expect(review).toBeHidden();
  expect(await page.evaluate(() => _gpLoadBoards()["Late opponent"])).toBeUndefined();
  await action(page, "wristband", "Send to Game Plan");
  await review.getByRole("button", { name: "Pick a box" }).click();
  const picker = page.getByRole("dialog", { name: /Send to Box/ });
  await expect(picker).toBeVisible();
  await page.evaluate(() => { cellCustomizations["0-0"].playPreShift = "Hag"; });
  await picker.getByRole("button", { name: "Pass", exact: true }).click();
  await expect(picker).toBeHidden();
  expect(await page.evaluate(() => _gpLoadBoards()["Late opponent"]?.assignments.Pass || [])).toEqual([]);
  await expect(page.locator("#wristband.panel.active")).toBeVisible();
});

test("Numbered calls keep base, shifted and approved versions on the board and back to a card", async ({ page }) => {
  await page.evaluate(() => {
    const data = wristbandCards[0].data;
    data[3] = data[6] = data[9] = data[0];
    cellCustomizations["0-0"].playPreShift = "Hag";
    cellCustomizations["0-3"] = { personnelVariantId: "handoff-heavy" };
    cellCustomizations["0-9"] = { personnelVariantId: "handoff-heavy", playPreShift: "HAG" };
  });
  await action(page, "wristband", "Send to Game Plan");
  await page.getByRole("button", { name: "Auto-route by rules and type" }).click();
  await expect(page.locator("#gameplan.panel.active")).toBeVisible();
  const result = await page.evaluate(() => {
    const board = _gpEnsureBoard();
    const entries = board.assignments.Pass;
    const auto = _gpCreateEmptyBoard();
    auto.wristbandAutoBoxId = "Pass";
    _gpSyncLoadedWristbandBox(auto, buildCallSheetWristbandPlays(getLiveWristbandTransferRecord()));
    const summary = (list) => list.map((row) => [_gpAssignmentVariantId(row), row.cellPreShift || "", row.wristbandNumber]);
    return { direct: summary(entries), linked: summary(auto.assignments.Pass),
      planned: summary(_gpPlanWristbandTransfer(entries, "new").plays) };
  });
  const calls = [["handoff-heavy", "Hag", 11], ["handoff-heavy", "", 12], ["base", "", 13]];
  expect(result.direct).toEqual(calls);
  expect(result.linked).toEqual(calls);
  expect(result.planned).toEqual(calls);
  const coverage = await page.evaluate(async () => {
    await loadDeferredFeature("gameplan-print", "js/gameplan-print.js");
    const board = _gpEnsureBoard();
    const [shifted] = board.assignments.Pass;
    const reps = _gpScriptCandidates(board).calls.map(({ play }) => createScriptPlayFromGamePlan(play, { board }));
    script = [reps[0]];
    callSheetNeedsInit = false;
    callSheet = { "1st-down": { left: [copyPlayForCallSheet(shifted)], right: [] } };
    const usage = _gpDrawerBuildUsageMap();
    updateCSSourceBar();
    return {
      shifts: reps.map((row) => row.scriptPreShift || ""),
      scheduled: _gpScriptCandidates(board).calls.map((call) => call.planned),
      sheet: _gpDrawerSourcePlays().map((row) => _gpDrawerUseCount(row, usage)),
      bar: document.getElementById("csSourceBar").textContent,
      dashboard: _dashPlanCoverage(board),
      printed: _gpRenderPrintPlay(shifted, board),
      personnel: renderPersonnelCallSheet(),
    };
  });
  expect(coverage.shifts).toEqual(["Hag", "", ""]);
  expect(coverage.scheduled).toEqual([1, 0, 0]);
  expect(coverage.sheet).toEqual([1, 0, 0]);
  expect(coverage.bar).toContain("1 placed · 2 ready");
  expect(coverage.dashboard).toMatch(/Call Sheet<\/span><strong>1\/3/);
  expect(coverage.dashboard).toMatch(/Wristband<\/span><strong>3\/3/);
  expect(coverage.printed).toContain("HAG →");
  expect(coverage.personnel).toContain("HAG →");
  const rows = page.locator('#gameplan .gp-box-play[data-box-id="Pass"] .gp-box-play-call');
  await expect(rows.first()).toContainText("HAG →");
  await expect(rows.nth(1)).not.toContainText("HAG");
  await action(page, "gameplan", "Send to Wristband");
  const review = page.getByRole("dialog", { name: "Send Game Plan to Wristband" });
  await review.getByLabel("Destination").selectOption("new");
  await review.getByRole("button", { name: "Send Plays" }).click();
  await expect(page.locator("#wristband.panel.active")).toBeVisible();
  expect(await page.evaluate(() => _gpVisibleWristbandCalls([currentCardIndex])
    .map((row) => [row.personnelVariantId || "base", row.scriptPreShift || "", row.formation, row.protection])))
    .toEqual([
      ["handoff-heavy", "Hag", "Heavy Audit", "Max"],
      ["handoff-heavy", "", "Heavy Audit", "Max"],
      ["base", "", "Trips", "Slide"],
    ]);
});
