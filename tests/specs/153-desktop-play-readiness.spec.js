const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const decoy = { id: "readiness-decoy", play: "Audit Power", type: "Run", formation: "Trips", personnel: "11" };
const target = { id: "readiness-target", play: "Audit Power", type: "Run", formation: "Bunch", personnel: "12" };
const note = "Read the first defender through contact.";
const oldNote = "Earlier walkthrough to keep separate.";
const row = (page, play) => page.locator("#playbookTable tbody tr[data-idx]").filter({
  has: page.locator(".col-formation").getByText(play.formation, { exact: true }),
});
const history = (page) => page.getByRole("dialog", { name: "Rep History", exact: true });
const log = (page) => page.getByRole("dialog", { name: "Log a Rep", exact: true });
const badge = (page, play) => row(page, play).locator(".play-readiness-badge--playbook-table");
const historyButton = (page, play) => row(page, play).getByRole("button", { name: `Open readiness for ${play.play}`, exact: true });
const editButton = (page, play) => row(page, play).getByRole("button", { name: `Edit ${play.play}`, exact: true });
const editor = (page) => page.getByRole("dialog", { name: "Edit Play", exact: true });
const swipe = (page) => page.locator("#playPresentationOverlay");
const score = (scope, value) => scope.getByRole("button", { name: new RegExp(`^Score ${value}/5:`) });
const savedRecords = (page) => page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAY_READINESS)?.records || {});

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Uses the disposable desktop readiness fixture.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

async function openPlaybook(page, role, records = {}, { grading = true, practice = [] } = {}) {
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await page.evaluate(async ({ fixture, records, grading, practice }) => {
    const options = { skipCloudAutoPush: true };
    storageManager.set(STORAGE_KEYS.COACH_GRADING_TEST, grading, options);
    storageManager.set(STORAGE_KEYS.PLAY_READINESS, { version: 1, records }, options);
    plays = fixture;
    if (!await storageManager.setPlaybook(plays, options)) throw new Error("Could not seed readiness plays.");
    script = practice;
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, { fixture: [decoy, target], records, grading, practice });
  await goToTab(page, "playbook");
  await expect(row(page, target)).toBeVisible();
}

async function openGradingSettings(page) {
  await page.locator('.app-header-actions > [data-action="showUpload"]').press("Enter");
  const settings = page.getByRole("region", { name: "File upload and settings", exact: true });
  await expect(settings).toBeVisible();
  return settings;
}

test("Playbook logs a filtered row, cancels cleanly, and restores keyboard focus", async ({ page }, info) => {
  await openPlaybook(page, "admin");
  await row(page, target).locator(".col-formation").click();
  await expect(row(page, target)).toHaveClass(/\bselected\b/);
  await expect(page.locator("#playbookReadinessPanel")).toBeHidden();
  const search = page.getByTestId("search-input");
  await search.fill("Bunch");
  await expect(row(page, decoy)).toHaveCount(0);
  await expect(row(page, target)).toHaveAttribute("data-idx", "0");

  const openHistory = historyButton(page, target);
  await openHistory.press("Enter");
  await expect(history(page)).toContainText("No reps logged yet");
  await history(page).getByRole("button", { name: "Log Rep" }).press("Enter");
  await expect(log(page)).toContainText("Bunch Audit Power");
  const practiceType = log(page).getByLabel("Practice type");
  await expect(practiceType).toBeFocused();
  await log(page).getByRole("button", { name: /Score 5\/5/ }).press("Enter");
  await log(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(log(page)).toBeHidden();
  await expect(openHistory).toBeFocused();
  expect(await savedRecords(page)).toEqual({});

  await openHistory.press("Enter");
  await history(page).getByRole("button", { name: "Log Rep" }).press("Enter");
  await practiceType.selectOption("live");
  await log(page).getByLabel("Tier").selectOption("core");
  await log(page).getByRole("button", { name: /Score 4\/5/ }).press("Enter");
  await log(page).locator("summary").press("Enter");
  await log(page).getByLabel("Situation").fill("Third and short");
  await log(page).getByLabel("Defense").fill("Odd front");
  await log(page).getByLabel("Notes").fill(note);
  await page.screenshot({ path: info.outputPath("playbook-log-rep.png"), animations: "disabled", scale: "css" });
  await log(page).getByRole("button", { name: "Save Rep", exact: true }).press("Enter");
  await expect(log(page)).toBeHidden();
  await expect(badge(page, target)).toContainText("avg 4.0/5");
  await expect.soft(openHistory).toBeFocused({ timeout: 1000 });
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].installStatus).toBe("core");
  expect(records[target.id].logs).toHaveLength(1);
  expect(records[target.id].logs[0]).toMatchObject({ score: 4, type: "live", situation: "Third and short", defense: "Odd front", notes: note });

  await page.reload();
  await goToTab(page, "playbook");
  await page.getByTestId("search-input").fill("");
  await expect(badge(page, decoy)).toContainText("Not Yet Scored");
  await expect(historyButton(page, target)).toBeVisible();
  await historyButton(page, target).click();
  await expect(history(page)).toContainText("Bunch Audit Power");
  await expect(history(page)).toContainText("Third and short / Odd front");
  await expect(history(page)).toContainText(note);
  await expect(history(page).getByRole("button", { name: "Close", exact: true }).first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(history(page)).toBeHidden();
  await expect.soft(historyButton(page, target)).toBeFocused({ timeout: 1000 });
});

test("Playbook history edits and deletes only the intended rep and holds keyboard focus", async ({ page }, info) => {
  const older = { id: "old-rep", date: "2026-12-09", score: 2, type: "walkthrough", notes: oldNote };
  const recent = { id: "new-rep", date: "2026-12-10", score: 4, type: "live", notes: note };
  await openPlaybook(page, "admin", { [target.id]: { installStatus: "core", logs: [recent, older] } });
  const openHistory = historyButton(page, target);
  await openHistory.press("Enter");
  const recentRow = history(page).locator(".play-readiness-history-row").filter({ hasText: note });
  const oldRow = history(page).locator(".play-readiness-history-row").filter({ hasText: oldNote });
  const rescore = recentRow.getByRole("button", { name: "Update to 5/5", exact: true });
  await rescore.press("Enter");
  await expect(rescore).toHaveAttribute("aria-pressed", "true");
  await expect.soft(rescore).toBeFocused({ timeout: 1000 });
  expect((await savedRecords(page))[target.id].logs.map(({ id, score }) => [id, score])).toEqual([[recent.id, 5], [older.id, 2]]);

  const remove = oldRow.getByRole("button", { name: "Delete this rep", exact: true });
  const confirm = page.getByRole("dialog", { name: "Delete Rep", exact: true });
  await remove.click();
  await confirm.getByRole("button", { name: "Keep", exact: true }).press("Enter");
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  expect((await savedRecords(page))[target.id].logs).toHaveLength(2);

  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(oldRow).toHaveCount(0);
  await expect(recentRow).toBeVisible();
  await expect.soft(recentRow.getByRole("button", { name: "Delete this rep", exact: true })).toBeFocused({ timeout: 1000 });
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].logs.map(({ id, score }) => [id, score])).toEqual([[recent.id, 5]]);
  await page.screenshot({ path: info.outputPath("playbook-rep-history.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(history(page)).toBeHidden();
  await expect.soft(openHistory).toBeFocused({ timeout: 1000 });
});

test("full coaches do not get the admin grading-test controls", async ({ page }) => {
  await openPlaybook(page, "coach", {}, { practice: [{ ...target, reps: 2 }] });
  await row(page, target).locator(".col-formation").click();
  await expect(row(page, target)).toHaveClass(/\bselected\b/);
  await expect(badge(page, target)).toHaveCount(0);
  await expect(historyButton(page, target)).toHaveCount(0);
  await expect(page.locator("#playbookReadinessPanel")).toBeHidden();
  await expect(page.locator('.app-header-actions > [data-action="showUpload"]')).toBeHidden();
  await expect(editButton(page, target)).toHaveCount(0);
  await goToTab(page, "script");
  const scriptRow = page.locator('#scriptPlays .script-item[data-idx="0"]');
  await scriptRow.locator(".script-row-actions summary").press("Enter");
  await scriptRow.getByRole("button", { name: /^Edit play Bunch Audit Power/ }).press("Enter");
  await expect(editor(page)).toBeVisible();
  await expect(editor(page).getByRole("button", { name: "Readiness", exact: true })).toBeHidden();
  await editor(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await goToTab(page, "playbook");
  await row(page, target).getByRole("button", { name: /^Present / }).press("Enter");
  await swipe(page).getByRole("button", { name: "Coaches", exact: true }).press("Enter");
  await expect(swipe(page).getByRole("region", { name: "Play readiness scoring" })).toHaveCount(0);
  await expect(swipe(page).getByRole("complementary", { name: "Coach quick score" })).toHaveCount(0);
  expect(await savedRecords(page)).toEqual({});
});

test("Settings activates grading and the Play Editor logs a play outside the Script", async ({ page }, info) => {
  await openPlaybook(page, "admin", {}, { grading: false });
  await expect(badge(page, target)).toHaveCount(0);

  const settings = await openGradingSettings(page);
  const toggle = settings.locator("#coachGradingTestToggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveText("Coach grading TEST: On");
  await settings.getByTestId("back-to-app").press("Enter");
  await goToTab(page, "playbook");
  await expect(badge(page, target)).toBeVisible();
  const launch = editButton(page, target);
  await launch.press("Enter");
  await editor(page).getByRole("button", { name: "Readiness", exact: true }).press("Enter");
  await expect(log(page)).toContainText("Bunch Audit Power", { timeout: 2000 });
  await expect(log(page).getByLabel("Practice type")).toBeFocused();
  await log(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(log(page)).toBeHidden();
  await expect(launch).toBeFocused();
  expect(await savedRecords(page)).toEqual({});

  await launch.press("Enter");
  await editor(page).getByRole("button", { name: "Readiness", exact: true }).press("Enter");
  await log(page).getByLabel("Practice type").selectOption("air");
  await score(log(page), 3).press("Enter");
  await page.screenshot({ path: info.outputPath("play-editor-log-rep.png"), animations: "disabled", scale: "css" });
  await log(page).getByRole("button", { name: "Save Rep", exact: true }).press("Enter");
  await expect(badge(page, target)).toContainText("avg 3.0/5");
  await expect(launch).toBeFocused();
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].logs.map(({ score, type }) => [score, type])).toEqual([[3, "air"]]);

  await openGradingSettings(page);
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await settings.getByTestId("back-to-app").press("Enter");
  await goToTab(page, "playbook");
  await expect(badge(page, target)).toHaveCount(0);
  await launch.press("Enter");
  await expect(editor(page).getByRole("button", { name: "Readiness", exact: true })).toBeHidden();
  expect(await savedRecords(page)).toEqual(records);
});

test("Play Editor opens the matching Script widget even when it was already open", async ({ page }) => {
  await openPlaybook(page, "admin", {}, { practice: [{ ...decoy, reps: 2 }, { ...target, reps: 3 }] });
  await editButton(page, target).press("Enter");
  const readiness = editor(page).getByRole("button", { name: "Readiness", exact: true });
  await readiness.press("Enter");
  const targetRow = page.locator('#scriptPlays .script-item[data-idx="1"]');
  const decoyRow = page.locator('#scriptPlays .script-item[data-idx="0"]');
  const widget = targetRow.locator(".play-readiness-widget");
  await expect(targetRow).toHaveClass(/script-item--readiness-open/);
  await expect(decoyRow).not.toHaveClass(/script-item--readiness-open/);
  await expect(score(widget, 1)).toBeFocused();
  await widget.getByRole("button", { name: /Edit$/ }).press("Enter");
  await expect(editor(page)).toContainText("Bunch Audit Power");
  await readiness.press("Enter");
  await expect(targetRow).toHaveClass(/script-item--readiness-open/);
  await expect(score(widget, 1)).toBeFocused();
  await score(widget, 4).press("Enter");
  await expect(score(widget, 4)).toHaveAttribute("aria-pressed", "true");
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].logs.map(({ score, type }) => [score, type])).toEqual([[4, "scout"]]);
});

test("Swipe View scores and logs the visible call through Coaches and Minimum", async ({ page }, info) => {
  await openPlaybook(page, "admin");
  await row(page, target).getByRole("button", { name: /^Present / }).click();
  await expect(swipe(page).locator("#playPresentationCounter")).toHaveText("2 / 2");
  await swipe(page).getByRole("button", { name: "Coaches", exact: true }).press("Enter");
  const coachingCard = swipe(page).getByRole("region", { name: "Play readiness scoring", exact: true });
  await expect(coachingCard).toBeVisible();
  await score(coachingCard, 4).press("Enter");
  await expect(score(coachingCard, 4)).toHaveAttribute("aria-pressed", "true");
  await expect(score(coachingCard, 4)).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(score(coachingCard, 4)).toHaveAttribute("aria-pressed", "false");
  expect((await savedRecords(page))[target.id].logs).toEqual([]);
  await score(coachingCard, 4).press("Enter");
  await expect(score(coachingCard, 4)).toHaveAttribute("aria-pressed", "true");
  const historyLaunch = coachingCard.getByRole("button", { name: "History", exact: true });
  await historyLaunch.click();
  await expect(history(page)).toContainText("Bunch Audit Power");
  await expect(history(page)).toContainText("4/5");
  await expect(history(page).getByRole("button", { name: "Close", exact: true }).first()).toBeFocused({ timeout: 2000 });
  const remove = history(page).getByRole("button", { name: "Delete this rep", exact: true });
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "Delete Rep", exact: true });
  await confirm.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  expect((await savedRecords(page))[target.id].logs).toHaveLength(1);
  const beforeEscape = await page.evaluate(() => ({
    fullscreen: document.fullscreenElement?.id || null,
    layer: getActiveLayerState()?.id || null,
  }));
  expect(beforeEscape.layer).toBe("playReadinessModalOverlay");
  await page.keyboard.press("Escape");
  await expect(history(page)).toBeHidden();
  await expect(historyLaunch).toBeFocused();
  const afterEscape = await page.evaluate(() => ({
    fullscreen: document.fullscreenElement?.id || null,
    layer: getActiveLayerState()?.id || null,
  }));
  expect(afterEscape.layer).toBe("play-presentation");
  await info.attach("Readiness Escape transition", {
    contentType: "application/json",
    body: JSON.stringify({ beforeEscape, afterEscape }),
  });

  const logLaunch = coachingCard.getByRole("button", { name: "Log Rep", exact: true });
  await logLaunch.click();
  await expect(log(page).getByLabel("Practice type")).toBeFocused();
  await log(page).getByLabel("Practice type").selectOption("live");
  await score(log(page), 2).press("Enter");
  await log(page).locator("summary").press("Enter");
  await log(page).getByLabel("Notes").fill("Only the Bunch call in Swipe View.");
  await page.screenshot({ path: info.outputPath("swipe-view-log-rep.png"), animations: "disabled", scale: "css" });
  await log(page).getByRole("button", { name: "Save Rep", exact: true }).click({ timeout: 4000 });
  await expect(log(page)).toBeHidden();
  await expect(logLaunch).toBeFocused();
  await expect(swipe(page)).toBeVisible();
  expect((await savedRecords(page))[target.id].logs[0]).toMatchObject({
    score: 2, type: "live", notes: "Only the Bunch call in Swipe View.",
  });
  await historyLaunch.click();
  const loggedRep = history(page).locator(".play-readiness-history-row").filter({ hasText: "Only the Bunch call in Swipe View." });
  const rescore = loggedRep.getByRole("button", { name: "Update to 3/5", exact: true });
  await rescore.click({ timeout: 4000 });
  await expect(rescore).toHaveAttribute("aria-pressed", "true");
  await expect(rescore).toBeFocused();
  await history(page).getByRole("button", { name: "Close", exact: true }).first().click({ timeout: 4000 });
  await expect(historyLaunch).toBeFocused();

  await swipe(page).getByRole("button", { name: "Minimum", exact: true }).press("Enter");
  const minimum = swipe(page).getByRole("group", { name: "Score this play 1 to 5" });
  await score(minimum, 1).press("Enter");
  await expect(score(minimum, 1)).toBeFocused();
  await swipe(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(score(minimum, 1)).toHaveAttribute("aria-pressed", "false");
  await score(minimum, 5).press("Enter");
  await expect(score(minimum, 5)).toHaveAttribute("aria-pressed", "true");
  await expect(score(minimum, 5)).toBeFocused();
  await page.screenshot({ path: info.outputPath("swipe-view-minimum-score.png"), animations: "disabled", scale: "css" });
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].logs.map(({ score, type, notes }) => [score, type, notes])).toEqual([
    [5, "scout", ""], [3, "live", "Only the Bunch call in Swipe View."], [4, "scout", ""],
  ]);
  const lastUndo = swipe(page).locator(".toast").filter({ hasText: "5/5" });
  await expect(lastUndo).toBeVisible();
  await swipe(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(swipe(page)).toBeHidden();
  await expect(lastUndo).toBeHidden();
  await expect(lastUndo).toHaveCount(0, { timeout: 5500 });
});

test("Plan Health separates taught components, planned reps and private rep history", async ({ page }, info) => {
  await openPlaybook(page, "admin", {
    [target.id]: { logs: [{ count: 4 }] },
    [decoy.id]: { logs: [{ count: 9 }] },
  });
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    const [trips, bunch] = plays;
    bunch.personnelVariants = [{ id: "heavy", personnel: "21", overrides: { formation: "Wing" } }];
    invalidatePlaybookRuntimeIndex();
    saveInstallationData({ installed: { formation: ["Bunch"], personnel: ["11", "12"], play: ["Audit Power"] } });
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [bunch, trips, { ...bunch, personnelVariantId: "heavy" }];
    board.assignments.Pass = [bunch, { ...trips, id: "deleted", play: "Old call" }];
    board.assignments[GP_HOLDING_ID] = [{ ...trips, id: "holding", play: "Undrafted" }];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    script = [{ isSeparator: true }, { ...trips, reps: 2 }, { ...bunch, reps: 3 },
      { ...bunch, id: "local", playbookId: bunch.id, play: "Old wording", reps: 2 },
      { ...bunch, scriptPersonnelVariantId: "heavy", reps: 6 }];
    document.getElementById("scriptName").value = "Tuesday";
    renderGamePlan();
  });
  const before = await savedRecords(page);
  const gauge = page.locator("#gameplan .gp-health");
  await gauge.click();
  const review = page.locator(".gp-teaching");
  await expect(review).toContainText("Needs teaching · 2 of 3 checked");
  await expect(review).toContainText("Tuesday");
  await expect(review).not.toContainText("Undrafted");
  await expect(review).toContainText("Old call");
  await review.locator("summary").filter({ hasText: "Missing components" }).press("Enter");
  const trips = review.locator("li").filter({ hasText: "Trips Audit Power" });
  await expect(trips).toBeVisible();
  await expect(trips).toContainText("Formations · Trips");
  await expect(trips).toContainText("2 planned reps");
  await expect(trips).toContainText("9 logged reps");
  await expect(review.locator("li").filter({ hasText: "Wing" })).toContainText("6 planned reps");
  await review.getByText(/Checklist complete/).click();
  const bunch = review.locator("li").filter({ hasText: "Bunch" });
  await expect(bunch).toHaveCount(1);
  await expect(bunch).toContainText("5 planned reps");
  await expect(bunch).toContainText("4 logged reps");
  await page.screenshot({ path: info.outputPath("teaching.png"), animations: "disabled" });
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(review).toBeVisible();
    expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Escape");
  await expect(gauge).toBeFocused();
  expect(await savedRecords(page)).toEqual(before);
  await page.evaluate(() => {
    storageManager.set(STORAGE_KEYS.COACH_GRADING_TEST, false);
    saveInstallationData({ installed: { formation: ["Bunch", "Trips"], personnel: ["11", "12"], play: ["Audit Power"] } });
    script = [];
  });
  await gauge.click();
  await expect(review).toContainText("Needs teaching · 1 of 3 checked");
  await expect(review).not.toContainText("logged");
  await expect(review).not.toContainText("0 planned reps");
});

test("A Call Sheet third-down label never assigns an identical play to Game Plan", async ({ page }) => {
  await openPlaybook(page, "coach");
  const result = await page.evaluate(() => {
    const first = { ...plays[0], preferredDown: "3", preferredDistance: "Long" };
    const second = { ...first, id: "separate" };
    plays = [first, second];
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [{ ...first, _gpFlags: { jv: true, wb: true } }];
    board.boxLabels.Run = "Third-down package";
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    callSheet["3rd-long"] = { left: [second], right: [] };
    script = [first];
    const usageCounts = getPlayUsageIndex();
    const picker = _csPickerBuildRefreshContext({ gamePlanOnly: true, jvOnly: true });
    const usage = _gpDrawerBuildUsageMap();
    return {
      assigned: plays.map(picker.gamePlanMembership),
      jv: plays.map(picker.isJv),
      wb: plays.map(getGamePlanFlagLookup("wb")),
      scriptCounts: plays.map((p) => usageCounts.get(p).script),
      locations: plays.map((p) => picker.locationsByKey.get(workflowLocationKey(p)) || []),
      board: plays.map((p) => _wfFindInGamePlan(p).label || ""),
      uses: plays.map((p) => _gpDrawerUseCount(p, usage)),
      onSheet: plays.map((p) => getCallSheetUsedPlayKeys().has(workflowLocationKey(p))),
      chips: plays.map((p) => _renderWorkflowChips(p, 0)),
      review: _gpTeachingReview(board),
    };
  });
  expect(result.assigned).toEqual([true, false]);
  expect(result.jv).toEqual([true, false]);
  expect(result.wb).toEqual([true, false]);
  expect(result.scriptCounts).toEqual([1, 0]);
  expect(result.locations[0]).toEqual([]);
  expect(result.locations[1][0]).toContain("3rd and Long");
  expect(result.board).toEqual(["Third-down package", ""]);
  expect(result.uses).toEqual([0, 1]);
  expect(result.onSheet).toEqual([false, true]);
  expect(result.chips[0]).not.toContain("3rd and Long");
  expect(result.chips[1]).toContain("Call Sheet · 3rd and Long");
  expect(result.chips[1]).not.toContain("pb-wf-script");
  expect(result.review).not.toContain("logged");
});

test("Plan and practice share only selected Installation components", async ({ page }) => {
  await openPlaybook(page, "coach");
  await goToTab(page, "gameplan");
  const initial = { installed: { personnel: ["11"], legacy: ["keep"] }, order: { formation: ["Trips", "Bunch"] }, extra: 7 };
  await page.evaluate((data) => {
    saveInstallationData(data);
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [plays[0], plays[1]];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    renderGamePlan();
  }, initial);
  const stored = () => page.evaluate(() => storageManager.get(STORAGE_KEYS.INSTALLATION));
  await page.locator("#gameplan .gp-health").click();
  const options = page.locator(".teaching-options");
  await options.locator("summary").click();
  await expect(options.locator("input")).toHaveCount(4);
  await options.locator("label").filter({ hasText: "Formations · Trips" }).click();
  await options.getByText("Save selected").click();
  initial.installed.formation = ["Trips"];
  await expect(page.getByText("Marked 1 component taught.")).toBeVisible();
  expect(await stored()).toEqual(initial);
  await page.keyboard.press("Escape");
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [{ isSeparator: true, label: "Inside Run" }, { ...plays[0], reps: 3 },
      { ...plays[1], play: "Old wording", reps: 2 }, { id: "gone", play: "Gone" }];
    openScriptToolsDrawer();
  });
  await page.getByRole("button", { name: "Review teaching" }).click();
  const practice = page.locator(".teaching-review-script");
  await expect(practice).toContainText("6 planned reps");
  await practice.getByText(/Inside Run/).click();
  await expect(practice).toContainText("No unique current Playbook match");
  await expect(practice).not.toContainText("Old wording");
  await practice.locator(".teaching-options summary").click();
  await expect(practice.locator("input")).toHaveCount(3);
  await practice.locator("label").filter({ hasText: "Formations · Bunch" }).click();
  await page.evaluate(() => saveInstallationData({ ...getInstallationData(), extra: 8 }));
  await practice.getByText("Save selected").click();
  await expect(practice).toContainText("Reopen the review");
  expect(await stored()).toEqual({ ...initial, extra: 8 });
  await expect(practice.locator("input:checked")).toHaveCount(1);
});

test("Practice starts a checklist explicitly and retries an exact play without smart siblings", async ({ page }) => {
  await openPlaybook(page, "admin");
  await goToTab(page, "script");
  const before = await page.evaluate(() => {
    installSmartBasePlays = true;
    plays[0].play = "Power (Left)";
    plays[1].play = "Power (Right)";
    invalidatePlaybookRuntimeIndex();
    script = [{ ...plays[0], reps: 4 }];
    openScriptTeachingReview();
    return JSON.stringify(script);
  });
  const review = page.locator(".teaching-review-script");
  await review.getByText(/Mark components taught/).click();
  await review.locator("label").filter({ hasText: "Plays · Power (Left)" }).click();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.INSTALLATION))).toBeNull();
  await page.evaluate(() => {
    const original = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key !== STORAGE_KEYS.INSTALLATION) return original.call(this, key, ...args);
      storageManager.set = original;
      return false;
    };
  });
  await review.getByText("Save selected").click();
  await expect(review).toContainText("Could not save");
  await expect(review.locator("input:checked")).toHaveCount(1);
  await review.getByText("Save selected").click();
  await expect(review).toContainText("Marked 1 component taught");
  expect(await page.evaluate(() => getInstallationData().installed)).toEqual({ play: ["Power (Left)"] });
  expect(await page.evaluate(() => JSON.stringify(script))).toBe(before);
});

test("Play workflow separates a linked call's logged history from its open practice", async ({ page }) => {
  const records = {
    [target.id]: { logs: [{ id: "staff-log", type: "live", count: 4, score: 3, date: "2026-12-10" }] },
    [decoy.id]: { logs: [{ count: 9 }] },
  };
  await openPlaybook(page, "admin", records, { practice: [{ ...target, reps: 2 }] });
  await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    board.assignments.Pass = [{ ...plays[1], preferredDown: "3" }];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
  });
  await goToTab(page, "gameplan");
  await page.locator('.gp-box[data-box-id="Pass"] .gp-box-play-call').click({ button: "right" });
  await page.locator(".gp-play-context-menu").getByText("Play workflow").click();
  const panel = page.locator("#pbWfPanelBody");
  await expect(panel).toContainText("4 logged reps");
  await expect(panel).toContainText("Average 3/5");
  await expect(panel).toContainText("2 reps in script");
  await expect(panel).toContainText("Auto-route today · Run");
  await expect(panel.locator(".pb-wf-section").filter({ hasText: "Game Plan" }).locator(".pb-wf-s-ok")).toHaveText("Pass");
  await page.keyboard.press("Escape");
  expect(await savedRecords(page)).toEqual(records);
});
