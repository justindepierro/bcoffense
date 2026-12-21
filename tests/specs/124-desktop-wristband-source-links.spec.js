const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });

const practiceA = "Audit Source Practice";
const practiceB = "Other Source Practice";
const practiceId = "wristband:source-practice";
const opponentA = "Eastside";
const opponentB = "Riverside";
const formation = "Doubles";
const tracked = {
  id: "source-a-counter", play: "Audit Counter", formation, type: "Run", personnel: "11", lineCall: "Base Bob",
  mediaId: "play:source-a-counter",
  personnelVariants: [{ id: "audit-heavy", personnel: "21", overrides: { formation: "Heavy Wing", lineCall: "Heavy Bob" } }],
};
const stale = { id: "source-a-stale", play: "Stale Sweep", formation, type: "Run", personnel: "11" };
const replacement = { id: "source-a-new", play: "New Trap", formation, type: "Run", personnel: "11" };
const decoy = { id: "source-b-other", play: "Other Dive", formation, type: "Run", personnel: "11" };

const wristbandActions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible, #pageActionsFab:visible').first();
const actionSheet = (page) => page.locator("#pageActionsSheet");
const grid = (page) => page.locator("#wristbandGrid");
const cardTabs = (page) => page.getByRole("tablist", { name: "Wristband cards" }).getByRole("tab");

async function runAction(page, label) {
  await wristbandActions(page).click();
  await actionSheet(page).getByRole("button", { name: label, exact: true }).click();
}

async function startClassic(page) {
  await goToTab(page, "wristband");
  await page.locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]').press("Enter");
}

async function loadScriptByButton(page, name) {
  await goToTab(page, "script");
  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Actions" }).press("Enter");
  await actionSheet(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
  const load = actionSheet(page).getByRole("button", { name: new RegExp(name) }).filter({ hasNotText: "Share" }).first();
  await load.press("Enter");
  await expect(page.locator("#scriptName")).toHaveValue(name);
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop workspace.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
});

test("Create from Script keeps the approved call and reconciles with the original saved practice", async ({ page }, testInfo) => {
  await page.evaluate(async ({ tracked, stale, decoy, replacement, practiceA, practiceB, practiceId }) => {
    const options = { skipCloudAutoPush: true };
    if (!await storageManager.setPlaybook([tracked, stale, replacement, decoy], options)) throw new Error("Could not seed source fixture.");
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
      { id: practiceId, name: practiceA, date: "2026-12-08", plays: [
        { id: "source-script-period", isSeparator: true, label: "Team" },
        { ...tracked, id: "source-script-heavy", scriptPreShift: "Hag", playbookId: tracked.id, scriptPersonnelVariantId: "audit-heavy" },
        { ...stale, id: "source-script-stale", playbookId: stale.id },
      ] },
      { id: "other:practice", name: practiceB, date: "2026-12-09", plays: [decoy] },
    ], options);
    await reloadAppFromStorage({ targetTab: "script" });
    setWorkspaceSurface("app", { initModules: true });
  }, { tracked, stale, decoy, replacement, practiceA, practiceB, practiceId });

  await loadScriptByButton(page, practiceA);
  await goToTab(page, "wristband");
  await page.getByRole("button", { name: "More wristband actions", exact: true }).click();
  await actionSheet(page).getByRole("button", { name: "Create from Script", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create Card from Script" });
  await expect(create.getByRole("textbox")).toHaveValue(practiceA);
  await create.getByRole("button", { name: "OK" }).press("Enter");
  await expect(grid(page).getByRole("gridcell", { name: /^Wristband number B11, 21 Hag to Heavy Wing Audit Counter Heavy Bob/ })).toBeVisible();
  await expect(page.locator("#wbSourceBadge")).toContainText(practiceA);
  const title = "Named Audit Wristband";
  await runAction(page, "Save As");
  const save = page.getByRole("dialog", { name: "Save Wristband As" });
  await save.getByRole("textbox").fill(title);
  await save.getByRole("button", { name: "OK" }).press("Enter");
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(title);

  await loadScriptByButton(page, practiceB);
  await page.evaluate(({ practiceId, replacement }) => {
    const records = getSavedScripts({ repair: false });
    const source = records.find((record) => record.id === practiceId);
    source.plays[2] = { ...replacement, id: "source-script-new", playbookId: replacement.id };
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, records, { skipCloudAutoPush: true });
  }, { practiceId, replacement });
  await goToTab(page, "wristband");
  await runAction(page, "Not Yet on Wristband");
  const missed = page.getByRole("dialog", { name: "Not Yet on Wristband (1)" });
  await expect(missed).toContainText(practiceA);
  await expect(missed).toContainText(replacement.play);
  await expect(missed).not.toContainText(decoy.play);
  await missed.getByRole("button", { name: "OK" }).press("Enter");
  await expect(wristbandActions(page)).toBeFocused();
  await runAction(page, "Reconcile with Source");
  const review = page.getByRole("dialog", { name: `Reconcile with ${practiceA}` });
  await expect(review).toContainText("1 new play to add");
  await expect(review).toContainText("1 stale play to remove");
  await review.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(grid(page)).toContainText(stale.play);
  await expect(wristbandActions(page)).toBeFocused();
  await runAction(page, "Reconcile with Source");
  await review.getByRole("button", { name: "Reconcile", exact: true }).press("Enter");
  await expect(grid(page).getByRole("gridcell", { name: /^Wristband number B12, .*New Trap/ })).toBeVisible();
  await expect(grid(page)).not.toContainText(stale.play);
  const readSavedCard = () => page.evaluate(({ title }) => {
    const record = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []).find((saved) => saved.title === title);
    const card = record?.cards[1];
    return { source: card?._source?.scriptId,
      calls: card?.data.filter(Boolean).map((call) => [getStablePlaySourceId(call), call.personnel, call.mediaId]) };
  }, { title });
  await expect.poll(readSavedCard).toEqual({ source: practiceId,
    calls: [[tracked.id, "21", tracked.mediaId], [replacement.id, "11", "play:source-a-new"]] });
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("linked-practice-reconciled.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "wristband");
  await page.getByRole("button", { name: "Open Saved", exact: true }).press("Enter");
  const library = page.getByRole("dialog", { name: /Saved Wristbands/i });
  await library.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(page.locator("#wbSourceBadge")).toContainText(practiceA);
  await expect(grid(page)).toContainText(replacement.play);
  await expect(grid(page)).toContainText("HAG →");
  await expect.poll(readSavedCard).toMatchObject({ source: practiceId });
});

test("Game Plan reconciliation applies only to the linked transfer across its overflow cards", async ({ page }, testInfo) => {
  const runs = Array.from({ length: 41 }, (_, index) => ({
    id: `source-plan-${index + 1}`, play: `Plan Run ${index + 1}`, formation, personnel: "11", type: "Run",
  }));
  await page.evaluate(async ({ runs, decoy, replacement, opponentA, opponentB }) => {
    const opts = { skipCloudAutoPush: true };
    if (!await storageManager.setPlaybook([...runs, decoy, replacement], opts)) throw new Error("Could not seed Game Plan fixture.");
    await reloadAppFromStorage({ targetTab: "wristband" });
    setWorkspaceSurface("app", { initModules: true });
    const a = _gpCreateEmptyBoard();
    const b = _gpCreateEmptyBoard();
    a.assignments.Run = runs;
    b.assignments.Run = [decoy];
    _gpSaveBoards({ [opponentA]: a, [opponentB]: b });
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { ...getGameWeek(), opponentName: opponentA }, opts);
  }, { runs, decoy, replacement, opponentA, opponentB });
  await startClassic(page);
  await runAction(page, "Create from Game Plan");
  const transfer = page.getByRole("dialog", { name: "Send Game Plan to Wristband" });
  await expect(transfer.getByRole("combobox", { name: "Destination" })).toHaveValue("new");
  await transfer.getByRole("combobox", { name: "Plays" }).selectOption("box:Run");
  await expect(transfer.getByRole("status")).toContainText("41 to add. 2 new cards.");
  await transfer.getByRole("button", { name: "Send Plays" }).press("Enter");
  await page.getByRole("dialog", { name: "Save Wristband?" }).getByRole("button", { name: "Keep Editing" }).press("Enter");
  await expect(cardTabs(page)).toHaveCount(3);
  await expect(page.locator("#wbSourceBadge")).toContainText(opponentA);
  await page.evaluate(({ opponentA, opponentB, replacement }) => {
    wristbandCards[0].data[0] = copyPlayWithSourceIdentity(replacement);
    cellCustomizations["2-1"] = { customWriteIn: "Keep coach note" };
    refreshWristbandCardView();
    const boards = _gpLoadBoards();
    boards[opponentA].assignments.Run.pop();
    boards[opponentA].assignments.Run.push(replacement);
    _gpSaveBoards(boards);
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { ...getGameWeek(), opponentName: opponentB }, { skipCloudAutoPush: true });
  }, { opponentA, opponentB, replacement });
  await runAction(page, "Reconcile with Source");
  const review = page.getByRole("dialog", { name: /^Reconcile with Game Plan vs Eastside/ });
  await expect(review).toContainText("1 new play to add");
  await expect(review).toContainText("1 stale play to remove");
  await expect(review).toContainText("2 linked cards");
  await review.getByRole("button", { name: "Reconcile" }).press("Enter");
  await expect(grid(page)).toContainText(runs[0].play);
  await page.locator(".toast.show").getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => wristbandCards[2].data[0]?.play)).toBe(runs.at(-1).play);
  await runAction(page, "Reconcile with Source");
  await review.getByRole("button", { name: "Reconcile" }).press("Enter");
  await cardTabs(page).nth(2).press("Enter");
  await expect(grid(page).getByRole("gridcell", { name: /^Wristband number C11, .*New Trap/ })).toBeVisible();
  await expect(grid(page)).not.toContainText(runs.at(-1).play);
  await expect(grid(page)).not.toContainText(decoy.play);
  await expect(grid(page)).toContainText(/Keep coach note/i);
  await page.screenshot({ path: testInfo.outputPath("scoped-game-plan-overflow-reconciled.png"), animations: "disabled", scale: "css" });
  await expect.poll(() => page.evaluate(() => wristbandCards.map((card) =>
    card.data.filter(Boolean).map((play) => getStablePlaySourceId(play))))).toEqual([
    [replacement.id], runs.slice(0, 40).map(({ id }) => id), [replacement.id],
  ]);
});

test("sending a selected Script period fills only unreserved Wristband slots", async ({ page }, testInfo) => {
  await page.evaluate(async ({ tracked, stale, decoy }) => {
    const opts = { skipCloudAutoPush: true };
    if (!await storageManager.setPlaybook([tracked, stale, decoy], opts)) throw new Error("Could not seed Script fixture.");
    await reloadAppFromStorage({ targetTab: "wristband" });
    setWorkspaceSurface("app", { initModules: true });
  }, { tracked, stale, decoy });
  await startClassic(page);
  await page.evaluate(({ tracked, stale, decoy }) => {
    cellCustomizations["0-0"] = { customWriteIn: "Coach check" };
    refreshWristbandCardView();
    script = [
      { id: "selected-source-period", isSeparator: true, label: "Install Audit" },
      { ...tracked, id: "selected-source-alt", playbookId: tracked.id, scriptPersonnelVariantId: "audit-heavy" },
      { ...stale, id: "selected-source-second", playbookId: stale.id },
      { id: "excluded-source-period", isSeparator: true, label: "Group Audit" },
      { ...decoy, id: "excluded-source-decoy", playbookId: decoy.id },
    ];
    renderScript();
  }, { tracked, stale, decoy });
  await expect(grid(page)).toContainText(/Coach check/i);
  await goToTab(page, "script");
  await page.getByLabel("Organize and share Install Audit", { exact: true }).click();
  await page.getByRole("group", { name: "Actions for Install Audit" })
    .getByRole("button", { name: "Select or deselect plays in Install Audit", exact: true }).press("Enter");
  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Actions" }).press("Enter");
  await actionSheet(page).getByRole("button", { name: /^Workspace Tools/ }).press("Enter");
  const integrations = page.locator('#scriptToolsDrawer details[data-script-tools-section="integrations"]');
  if (!await integrations.evaluate((element) => element.open)) await integrations.locator("summary").click();
  const send = integrations.getByRole("button", { name: "Wristband", exact: true });
  const review = page.getByRole("dialog", { name: "Send Script to Wristband" });
  await send.press("Enter");
  await expect(review).toContainText("2 unique selected Script plays");
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await expect(send).toBeFocused();
  await send.press("Enter");
  await review.getByRole("button", { name: "Fill empty cells" }).press("Enter");
  await page.getByRole("dialog", { name: "Save Wristband?" }).getByRole("button", { name: "Keep Editing" }).press("Enter");
  await expect(grid(page).getByRole("gridcell", { name: /^Wristband number 12, 21 Heavy Wing Audit Counter Heavy Bob/ })).toBeVisible();
  await expect(grid(page).getByRole("gridcell", { name: /^Wristband number 13, .*Stale Sweep/ })).toBeVisible();
  await expect(grid(page)).not.toContainText(decoy.play);
  await expect(grid(page)).toContainText(/Coach check/i);
  expect(await page.evaluate(() => ({
    reserved: wristbandCards[0].data[0],
    calls: wristbandCards[0].data.filter(Boolean).map((play) => [getStablePlaySourceId(play), play.personnel]),
  }))).toEqual({ reserved: null, calls: [[tracked.id, "21"], [stale.id, "11"]] });
  await page.screenshot({ path: testInfo.outputPath("script-period-fills-open-slots.png"), animations: "disabled", scale: "css" });
});

test("Script and Wristband count exact calls once without losing lookalikes, shifts or reps", async ({ page }) => {
  await startClassic(page);
  const result = await page.evaluate(async (first) => {
    plays = [first, { ...first, id: "other", mediaId: "play:other" },
      { ...first, id: "season", seasonMediaIsolated: true, mediaId: first.id }];
    invalidateFilterCache();
    const rep = (i, fields = {}) => ({ ...createScriptPlayFromPlaybook(plays[i]), ...fields });
    script = [
      rep(0), rep(0, { notes: "another period", reps: 3 }), rep(1), rep(2),
      rep(0, { scriptPreShift: "Hag" }), rep(0, { scriptPreShift: " HAG " }),
      rep(0, { scriptPreShift: "Zip" }), rep(0, { scriptPersonnelVariantId: "audit-heavy" }),
      rep(0, { scriptFormationTags: "Nasty" }),
    ];
    const original = JSON.stringify(script);
    const outgoing = _getScriptIntegrationSource().plays.map(getScriptDisplayPlay);
    const unique = _uniqueScriptIntegrationPlays(outgoing, _scriptIntegrationCallIdentity);
    const prompt = showPrompt;
    const choice = showChoice;
    const confirm = confirmWristbandHandoffPersistence;
    try {
      showPrompt = async () => "Linked";
      showChoice = async () => "option2";
      confirmWristbandHandoffPersistence = async () => true;
      await createWristbandCardFromScript();
      const linked = readWristbandLinkedSource(wristbandCards[currentCardIndex]._source);
      const cells = _gpVisibleWristbandCalls([currentCardIndex]);
      const matches = linked.plays.map((play) => cells.filter((cell) => linked.matches(play, cell)).length);
      const count = () => wristbandCards.reduce((n, card) => n + card.data.filter(Boolean).length, 0);
      const created = count();
      await sendScriptToWristband();
      const repeated = count();
      wbPreventDuplicates = false;
      await sendScriptToWristband();
      return { unique: unique.length, matches, created, repeated, allowed: count(), intact: original === JSON.stringify(script) };
    } finally {
      showPrompt = prompt;
      showChoice = choice;
      confirmWristbandHandoffPersistence = confirm;
    }
  }, tracked);
  expect(result).toEqual({ unique: 7, matches: Array(7).fill(1), created: 7, repeated: 7, allowed: 14, intact: true });
});

test("Script presence respects seasons, unresolved IDs and ambiguous older calls", async ({ page }) => {
  await goToTab(page, "script");
  const result = await page.evaluate((first) => {
    plays = [first, { ...first, id: "other" }, { ...first, seasonMediaIsolated: true, mediaId: first.id }];
    invalidateFilterCache();
    populateFilters();
    const marked = (item) => {
      script = [item];
      renderAvailablePlays();
      return [...document.querySelectorAll("#availablePlays .script-library-row.in-script")].map((row) => row.dataset.idx);
    };
    const { id, mediaId, ...legacy } = first;
    return [marked(createScriptPlayFromPlaybook(first)), marked(legacy), marked({ ...first, id: "removed" }),
      marked(createScriptPlayFromPlaybook(plays[2])), marked({ ...first, scriptPersonnelVariantId: "withdrawn" })];
  }, tracked);
  expect(result).toEqual([["0"], [], [], ["2"], []]);
});

test("Game Plan and Call Sheet agree on personnel, shifted calls, and same-name sources", async ({ page }) => {
  const result = await page.evaluate((first) => {
    plays = [first, { ...first, id: "other", mediaId: "play:other" },
      { ...first, id: "season", seasonMediaIsolated: true, mediaId: first.id }];
    invalidateFilterCache();
    const calls = [
      ...plays, { ...first, notes: "Repeated rep" },
      { ...first, scriptPreShift: "Hag" }, { ...first, scriptPreShift: " hag " },
      { ...first, scriptPreShift: "Zip" }, { ...first, scriptPersonnelVariantId: "audit-heavy" },
      { ...first, scriptPersonnelVariantId: "audit-heavy", scriptPreShift: "Hag" },
    ].map(_scriptCallSheetHandoffPlay);
    const board = _gpCreateEmptyBoard();
    const plan = _gpPlanIncomingCalls(board, calls, "Run");
    board.assignments.Run = plan.byBox.Run;
    return {
      board: plan.count, retry: _gpPlanIncomingCalls(board, calls, "Run").count,
      sheet: new Set(calls.map(callSheetCountKey)).size,
      compact: new Set(calls.map(_csIndexIdentity)).size,
      wristband: _gpUniqueWristbandCalls(calls).length,
      withdrawn: _scriptCallSheetHandoffPlay({ ...first, scriptPersonnelVariantId: "retired" }).personnelVariantId,
    };
  }, tracked);
  expect(result).toEqual({ board: 7, retry: 0, sheet: 7, compact: 7, wristband: 7, withdrawn: "retired" });
});
