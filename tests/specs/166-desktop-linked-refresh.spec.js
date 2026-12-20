const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Disposable linked calls only.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(() => {
    plays = [{
      id: "linked", play: "Glitch", formation: "Rex", type: "Pass", personnel: "11", preShifts: "Hag",
      personnelVariants: [{ id: "heavy", personnel: "22", overrides: { formation: "Wing" } }],
    }];
    invalidateFilterCache();
    const local = { wristbandLinkId: "repair", personnelVariantId: "heavy", wristbandNumber: 17, cellPreShift: "Hag" };
    ensureCallSheetReady();
    callSheet["2nd-medium"].left = [copyPlayForCallSheet(plays[0], { ...local, cellNote: "Look left", cellBold: true })];
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [copyPlayWithSourceIdentity(plays[0], { ...local, _gpFlags: { jv: true } })];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    script = [copyPlayWithSourceIdentity(plays[0], {
      id: "rep", wristbandLinkId: "repair", scriptPersonnelVariantId: "heavy", scriptPreShift: "Hag", reps: 4,
      notes: "Team period", scriptCallOverride: "Signal only", playerAssignments: { Q: "QB1" },
    })];
    initWristband();
    setCurrentCardData(0, plays[0]);
    setWristbandCellCustomization("0-0", { personnelVariantId: "heavy", playPreShift: "Hag" });
  });
});

test("refresh updates approved versions once and keeps local coaching choices", async ({ page }) => {
  const result = await page.evaluate(() => {
    Object.assign(plays[0], { type: "Option", play: "Read", preferredDown: "3" });
    plays[0].personnelVariants[0].overrides.formation = "Bunch";
    invalidateFilterCache();
    const refresh = () => [refreshLinkedScriptPlaysFromPlaybook(plays[0]), refreshCallSheetFromPlaybook(), refreshGamePlanFromPlaybook()];
    const first = refresh();
    const again = refresh();
    const sheet = callSheet["2nd-medium"].left[0];
    const board = _gpEnsureBoard().assignments.Run[0];
    return {
      first, again, sheet, board, rep: script[0],
      calls: [getScriptDisplayPlay(script[0]), getCallSheetEffectivePlay(sheet), _gpBoxDisplayPlay(board),
        getWristbandOutputPlay(wristbandCards[0].data[0], cellCustomizations["0-0"])],
    };
  });
  expect(result.first).toEqual([1, 1, 1]);
  expect(result.again).toEqual([0, 0, 0]);
  for (const row of [result.rep, result.sheet, result.board]) expect(row.wristbandLinkId).toBe("repair");
  expect(result.sheet).toMatchObject({ playType: "Option", cellNote: "Look left", cellBold: true, wristbandNumber: 17, cellPreShift: "Hag" });
  expect(result.board).toMatchObject({ _gpFlags: { jv: true }, wristbandNumber: 17, cellPreShift: "Hag" });
  expect(result.rep).toMatchObject({ id: "rep", reps: 4, notes: "Team period", scriptPreShift: "Hag",
    scriptCallOverride: "Signal only", playerAssignments: { Q: "QB1" } });
  for (const call of result.calls) expect(call).toMatchObject({ type: "Option", personnel: "22", formation: "Bunch" });
  expect(result.calls.map((call) => call.play)).toEqual(["Read", "Read", "Read", "Glitch"]);
});

test("withdrawn packages retain the saved calls and numbers without becoming approved", async ({ page }) => {
  const result = await page.evaluate(() => {
    plays[0].personnelVariants = [];
    plays[0].play = "Replacement";
    invalidateFilterCache();
    const counts = [refreshLinkedScriptPlaysFromPlaybook(plays[0]), refreshCallSheetFromPlaybook(), refreshGamePlanFromPlaybook()];
    const sheet = callSheet["2nd-medium"].left[0];
    const board = _gpEnsureBoard().assignments.Run[0];
    openCellPopup(0, 0);
    const warning = document.getElementById("cellPersonnelVariantControls").textContent;
    applyCellStyle();
    return {
      counts, warning, board, sheet, custom: cellCustomizations["0-0"],
      linked: [_gpDraftSource(board), resolveScriptPracticeCall(script[0])],
      calls: [getScriptDisplayPlay(script[0]), getCallSheetEffectivePlay(sheet), _gpBoxDisplayPlay(board),
        getWristbandOutputPlay(wristbandCards[0].data[0], cellCustomizations["0-0"])],
    };
  });
  expect(result.counts).toEqual([0, 0, 0]);
  expect(result.linked).toEqual([null, null]);
  expect(result.warning).toContain("saved");
  expect(result.custom).toMatchObject({ personnelVariantId: "heavy", playPreShift: "Hag" });
  for (const row of [result.board, result.sheet]) expect(row).toMatchObject({ personnelVariantId: "heavy", wristbandNumber: 17 });
  for (const call of result.calls) expect(call).toMatchObject({ play: "Glitch", formation: "Wing", personnel: "22" });
});

test("duplicate source IDs cannot rewrite a practice row", async ({ page }) => {
  expect(await page.evaluate(() => {
    plays.push({ ...plays[0], play: "Duplicate" });
    invalidateFilterCache();
    return [refreshLinkedScriptPlaysFromPlaybook(plays[1]), script[0].play];
  })).toEqual([0, "Glitch"]);
});

test("a coach can replace a withdrawn package without losing local edits", async ({ page }) => {
  const result = await page.evaluate(() => {
    Object.assign(plays[0], { personnelVariants: [], personnel: "12", formation: "Split" });
    invalidateFilterCache();
    showPlayContextMenu({ clientX: 20, clientY: 20, preventDefault() {} }, "2nd-medium", "left", 0);
    const chooseBase = (id) => {
      const select = document.getElementById(id);
      const label = select.selectedOptions[0].textContent;
      select.value = "base";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return label;
    };
    const sheetLabel = chooseBase("csPersonnelVariant");
    document.querySelector(".cs-context-menu")?.remove();
    openCellPopup(0, 0);
    const cardLabel = chooseBase("cellPersonnelVariant");
    applyCellStyle();
    openScriptPersonnelOverrideModal(0);
    const dialog = document.getElementById("scriptPersonnelOverrideModalOverlay");
    const retired = !!dialog.querySelector('[data-personnel-variant-id="heavy"]');
    dialog.querySelector('[data-personnel-variant-id="base"]').click();
    return {
      sheetLabel, cardLabel, retired, rep: script[0], sheet: callSheet["2nd-medium"].left[0],
      card: wristbandCards[0].data[0],
      custom: cellCustomizations["0-0"],
    };
  });
  expect(result.retired).toBe(false);
  for (const label of [result.cardLabel, result.sheetLabel]) expect(label).toContain("no longer approved");
  expect(result.rep).toMatchObject({ personnel: "12", formation: "Split", notes: "Team period", reps: 4 });
  expect(result.rep.scriptPersonnelVariantId).toBeUndefined();
  expect(result.rep.wristbandLinkId).toBeUndefined();
  expect(result.sheet).toMatchObject({ personnel: "12", formation: "Split", cellPreShift: "Hag", cellNote: "Look left", cellBold: true });
  expect(result.sheet.personnelVariantId).toBeUndefined();
  expect(result.card).toMatchObject({ personnel: "12", formation: "Split", play: "Glitch" });
  expect(result.custom.personnelVariantId).toBeFalsy();
  expect(result.custom.playPreShift).toBe("Hag");
});

test("Game Plan checks a pending choice again and can repair the exact assignment", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const assignment = () => _gpEnsureBoard().assignments.Run[0];
    const arg = _gpBuildBoxPlayArg("Run", _gpPlaySignature(assignment()), 0);
    const original = showListPicker;
    try {
      showListPicker = async () => {
        Object.assign(plays[0], { personnel: "12", formation: "Split", personnelVariants: [] });
        invalidateFilterCache();
        return "base";
      };
      await openGamePlanPersonnelVariant(arg);
      const stale = assignment();
      showListPicker = async () => "base";
      await openGamePlanPersonnelVariant(arg);
      return { stale, repaired: assignment() };
    } finally {
      showListPicker = original;
    }
  });
  expect(result.stale).toMatchObject({ personnelVariantId: "heavy", wristbandNumber: 17 });
  expect(result.repaired).toMatchObject({ personnel: "12", formation: "Split", _gpFlags: { jv: true }, cellPreShift: "Hag" });
  expect(result.repaired.personnelVariantId).toBeUndefined();
  expect(result.repaired.wristbandNumber).toBeUndefined();
  expect(result.repaired.wristbandLinkId).toBeUndefined();
});

test("a real Play Editor save refreshes the working practice and leaves the saved copy alone", async ({ page }) => {
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    if (!await storageManager.setPlaybook(plays)) throw Error("Could not store the test play");
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: "archive", plays: script }]);
    filteredPlays = plays.slice();
    openPlayEditor(0);
  });
  await page.locator("#pe-play").fill("Glitch Updated");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  const result = await page.evaluate(() => ({
    working: script[0], saved: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS)[0].plays[0],
    number: wristbandCards[0].data[0].play,
  }));
  expect(result.working).toMatchObject({ play: "Glitch Updated", notes: "Team period", reps: 4,
    scriptPreShift: "Hag", scriptPersonnelVariantId: "heavy", scriptCallOverride: "Signal only" });
  expect(result.saved.play).toBe("Glitch");
  expect(result.number).toBe("Glitch");
});
