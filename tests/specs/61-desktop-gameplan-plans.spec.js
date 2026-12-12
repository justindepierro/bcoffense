const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const fixture = [
  { id: "audit-plan-power", play: "Audit Power", formation: "Ace", personnel: "11", type: "Run" },
  {
    id: "audit-plan-counter",
    play: "Audit Counter",
    formation: "Trips",
    personnel: "12",
    type: "Run",
    personnelVariants: [{ id: "audit-wing", personnel: "21", overrides: { formation: "Wing" } }],
  },
];

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Requires a disposable desktop workspace.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Opening Plan";
    board.boxLabels.Run = "Opening Calls";
    board.targets.Run = 4;
    board.notes.Run = "Read the backside linebacker";
    board.assignments.Run = [{ ...plays[0] }];
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board });
    renderGamePlan();
  }, fixture);
});

const actions = (page) => page.locator("#gameplan .gp-cmd-actions .page-actions-open-btn");
const sheet = (page) => page.locator("#pageActionsSheet");
const plan = (page, name) => sheet(page).locator(".gp-plan-center-item").filter({
  has: page.getByText(name, { exact: true }),
});
const runBox = (page) => page.locator('#gpBoxes .gp-box[data-box-id="Run"]');
const calls = (page) => runBox(page).locator(".gp-box-play-call");
const boardTitle = (page) => page.locator("#gameplan .gp-cmd-title");

async function openAction(page, name) {
  await actions(page).press("Enter");
  await sheet(page).getByRole("button", { name, exact: typeof name === "string" }).click();
}

async function fillName(page, title, name) {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("textbox").fill(name);
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
}

async function confirm(page, title, button) {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("button", { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function addCounter(page) {
  await runBox(page).locator('[data-action="addPlayToGamePlanBox"]:visible').click();
  await page.getByRole("dialog", { name: "Add Play", exact: true })
    .getByRole("button", { name: /Audit Counter/ }).click();
  await expect(calls(page)).toHaveText([/Audit Power/, /Audit Counter/]);
}

async function closePlans(page) {
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  await expect(actions(page)).toBeFocused();
}

test("saved Game Plans compare calls and keep their renamed working copies after reload", async ({ page }, testInfo) => {
  await openAction(page, /^Plans/);
  await sheet(page).getByRole("button", { name: "Save current sheet" }).press("Enter");
  await expect(plan(page, "Opening Plan")).toHaveClass(/is-active/);
  await expect(sheet(page).getByRole("button", { name: "Update current plan" })).toBeFocused();
  await sheet(page).getByRole("button", { name: "Update current plan" }).click();
  await expect(sheet(page).locator(".gp-plan-center-item")).toHaveCount(1);
  await closePlans(page);

  await addCounter(page);
  await runBox(page).locator(".gp-box-play").filter({ hasText: "Audit Counter" })
    .locator(".gp-box-play-personnel").click();
  await page.getByRole("dialog", { name: "Game Plan Personnel" }).getByRole("button", { name: /21/ }).click();
  await expect(calls(page).last()).toContainText("Wing Audit Counter");
  await openAction(page, /^Plans/);
  await sheet(page).getByRole("button", { name: "Save As" }).click();
  await fillName(page, "Save Game Plan as New", "Blitz Answers");
  await expect(plan(page, "Blitz Answers")).toHaveClass(/is-active/);
  await expect(sheet(page).locator(".gp-plan-center-item")).toHaveCount(2);
  await closePlans(page);
  await expect(boardTitle(page)).toHaveText("Blitz Answers");

  await openAction(page, "Compare Plans");
  await page.getByRole("dialog", { name: /Compare Plans \(1\/2\)/ })
    .getByRole("button", { name: /Opening Plan/ }).click();
  await page.getByRole("dialog", { name: /Compare Plans \(2\/2\)/ })
    .getByRole("button", { name: /Blitz Answers/ }).click();
  const comparison = page.getByRole("dialog", { name: /Plan Comparison/ });
  await expect(comparison.locator(".gp-cmp-summary-stats")).toContainText("1 shared");
  await expect(comparison.locator(".gp-cmp-row-label")).toContainText("Opening Calls");
  await expect(comparison.locator(".gp-cmp-added")).toHaveText(/Wing Audit Counter \(21\)$/);
  await page.screenshot({ path: testInfo.outputPath("saved-plan-comparison.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(comparison).toBeHidden();

  await openAction(page, /^Plans/);
  await plan(page, "Blitz Answers").getByRole("button", { name: "Rename Blitz Answers" }).press("Enter");
  await fillName(page, "Rename Game Plan", "Game Day Answers");
  await expect(plan(page, "Game Day Answers")).toHaveClass(/is-active/);
  await expect(plan(page, "Game Day Answers").getByRole("button", { name: "Rename Game Day Answers" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("saved-plans-center.png"), animations: "disabled", scale: "css" });

  await plan(page, "Opening Plan").getByRole("button", { name: /^Load/ }).click();
  await confirm(page, "Load Plan", "Cancel");
  await expect(plan(page, "Game Day Answers")).toHaveClass(/is-active/);
  await plan(page, "Opening Plan").getByRole("button", { name: /^Load/ }).click();
  await confirm(page, "Load Plan", "Load");
  await expect(plan(page, "Opening Plan")).toHaveClass(/is-active/);
  await expect(calls(page)).toHaveText([/Audit Power/]);

  await plan(page, "Game Day Answers").getByRole("button", { name: /^Load/ }).click();
  await confirm(page, "Load Plan", "Load");
  await closePlans(page);
  await expect(boardTitle(page)).toHaveText("Game Day Answers");
  await expect(calls(page)).toHaveText([/Audit Power/, /Wing Audit Counter/]);

  await page.reload();
  await goToTab(page, "gameplan");
  await expect(boardTitle(page)).toHaveText("Game Day Answers");
  await expect(calls(page)).toHaveText([/Audit Power/, /Wing Audit Counter/]);
  await openAction(page, /^Plans/);
  await expect(plan(page, "Game Day Answers")).toHaveClass(/is-active/);
  await plan(page, "Opening Plan").getByRole("button", { name: "Delete Opening Plan" }).click();
  await confirm(page, "Delete Plan", "Cancel");
  await expect(plan(page, "Opening Plan")).toBeVisible();
  await plan(page, "Opening Plan").getByRole("button", { name: "Delete Opening Plan" }).click();
  await confirm(page, "Delete Plan", "Delete");
  await expect(plan(page, "Opening Plan")).toHaveCount(0);
  await expect(plan(page, "Game Day Answers")).toHaveClass(/is-active/);
});

async function saveTemplate(page, name, contents) {
  await openAction(page, "Save Template");
  await fillName(page, "Save Game Plan Template", name);
  await page.getByRole("dialog", { name: "Template Contents" })
    .getByRole("button", { name: contents, exact: true }).click();
}

async function chooseTemplate(page, name, action) {
  await openAction(page, "Templates");
  await page.getByRole("dialog", { name: /Game Plan Templates/ }).getByRole("button", { name }).click();
  if (action) {
    await page.getByRole("dialog", { name: "Game Plan Template", exact: true })
      .getByRole("button", { name: action, exact: true }).click();
  }
}

test("Game Plan templates keep structure separate from optional plays", async ({ page }, testInfo) => {
  await saveTemplate(page, "Audit Weekly Layout", "Structure only");
  await expect(page.locator(".toast")).toContainText('Saved template "Audit Weekly Layout"');
  await addCounter(page);
  await saveTemplate(page, "Audit Weekly Calls", "Include 2 plays");
  await expect(page.locator(".toast")).toContainText('Saved template "Audit Weekly Calls"');

  await chooseTemplate(page, /Audit Weekly Layout.*structure only/, "Load into current opponent");
  await confirm(page, "Load Template", "Cancel");
  await expect(calls(page)).toHaveCount(2);
  await chooseTemplate(page, /Audit Weekly Layout.*structure only/, "Load into current opponent");
  await confirm(page, "Load Template", "Load");
  await expect(runBox(page).locator(".gp-box-title")).toContainText("Opening Calls");
  await expect(runBox(page).locator(".gp-box-note")).toContainText("Read the backside linebacker");
  await expect(runBox(page).locator(".gp-box-count")).toHaveText("0/4");
  await expect(calls(page)).toHaveCount(0);

  await chooseTemplate(page, /Audit Weekly Calls.*2 plays/, "Load into current opponent");
  await confirm(page, "Load Template", "Load");
  await expect(calls(page)).toHaveText([/Audit Power/, /Audit Counter/]);
  await page.reload();
  await goToTab(page, "gameplan");
  await expect(calls(page)).toHaveText([/Audit Power/, /Audit Counter/]);

  await chooseTemplate(page, /Audit Weekly Layout/, "Delete");
  await confirm(page, "Delete Template", "Delete");
  await openAction(page, "Templates");
  const picker = page.getByRole("dialog", { name: /Game Plan Templates/ });
  await expect(picker.getByRole("button", { name: /Audit Weekly Layout/ })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: /Audit Weekly Calls.*2 plays/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("game-plan-templates.png"), animations: "disabled", scale: "css" });
  await picker.getByRole("button", { name: /7-on-7 Passing Sheet.*built in/ }).click();
  await confirm(page, "Load Template", "Load");
  await expect(boardTitle(page)).toHaveText("7-on-7 Passing Plan");
  await expect(page.locator('#gpBoxes .gp-box[data-box-id="7on7-openers"]')).toBeVisible();
  await expect(calls(page)).toHaveCount(0);
});

test("open plan and template confirmations protect newer working boards", async ({ page }) => {
  await openAction(page, /^Plans/);
  await sheet(page).getByRole("button", { name: "Save current sheet" }).press("Enter");
  await plan(page, "Opening Plan").getByRole("button", { name: "Reload Opening Plan" }).click();
  await expect(page.getByRole("dialog", { name: "Load Plan" })).toBeVisible();
  const replacement = await page.evaluate(() => {
    _gpUpdateBoard((board) => {
      board.assignments.Run.push({ ...plays[1] });
    });
    renderGamePlan();
    return _gpLoadBoards();
  });
  await confirm(page, "Load Plan", "Load");
  await expect(page.locator(".toast")).toContainText("The board or saved plan changed");
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(replacement);

  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  await openAction(page, "Templates");
  await page.getByRole("dialog", { name: /Game Plan Templates/ }).getByRole("button", { name: /7-on-7 Passing Sheet/ }).click();
  await expect(page.getByRole("dialog", { name: "Load Template" })).toBeVisible();
  const opponents = await page.evaluate(() => {
    const formerKey = _gpActiveOpponentKey();
    const boards = _gpLoadBoards();
    const opponent = "Audit Alternate Opponent";
    boards[opponent] = { ...safeDeepClone(boards[formerKey]), sheetTitle: "Alternate Plan" };
    _gpSaveBoards(boards);
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { ...getGameWeek(), opponentName: opponent });
    renderGamePlan();
    return _gpLoadBoards();
  });
  await confirm(page, "Load Template", "Load");
  await expect(page.locator(".toast")).toContainText("The board or template changed");
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(opponents);
  await expect(boardTitle(page)).toHaveText("Alternate Plan");
});

test("Playbook Load Plan and Reset Plan preserve the other opponent and saved plans", async ({ page }) => {
  await page.evaluate(async () => {
    plays = [...plays,
      { id: "audit-plan-tag", formation: "Bunch", play: "Audit Existing", type: "Run" },
      { id: "audit-plan-away", formation: "Wing", play: "Audit Away", type: "Run" },
    ];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const [, counter, existing, away] = plays;
    const homeBoard = _gpLoadBoards()[_gpActiveOpponentKey()];
    const awayBoard = { ..._gpCreateEmptyBoard(), sheetTitle: "Away Plan" };
    awayBoard.assignments.Run = [away];
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [
      { id: "audit-home", name: "Audit Home", plays: [] },
      { id: "audit-away", name: "Audit Away", plays: [] },
    ]);
    setGameWeek(0, "Audit Week");
    _gpSaveBoards({ "Audit Home": homeBoard, "Audit Away": awayBoard });
    storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, { "Audit Home": [existing.id], "Audit Away": [away.id] });
    const archived = _gpCreateEmptyBoard();
    archived.assignments.Run = [counter];
    archived.assignments.Pass = [counter];
    _gpSaveAllSnapshots({
      "Audit Home": [{ id: "home-plan", name: "Saved Home", savedAt: 0, board: archived }],
      "Audit Away": [{ id: "away-plan", name: "Saved Away", savedAt: 0, board: awayBoard }],
    });
    populateFilters();
    filterPlays();
  });
  await goToTab(page, "playbook");
  const filters = page.locator("#pbFilterToggleBtn");
  const load = page.getByRole("button", { name: "Load Plan", exact: true });
  const reset = page.getByRole("button", { name: "Reset Plan", exact: true });
  const choice = page.getByRole("dialog", { name: "Load Plan", exact: true });
  const picker = page.getByRole("dialog", { name: /Load Plan into Playbook/ });
  const current = page.locator("#pbGamePlanFilter");
  const read = () => page.evaluate(() => ({
    tags: getGamePlanTags(), boards: _gpLoadBoards(), saved: _gpLoadAllSnapshots(),
  }));
  const refuseSave = (key) => page.evaluate((name) => {
    const set = storageManager.set;
    storageManager.set = function (storedKey, ...args) {
      if (storedKey === STORAGE_KEYS[name]) {
        storageManager.set = set;
        return false;
      }
      return set.call(this, storedKey, ...args);
    };
  }, key);
  const expectRows = async (names) => {
    const rows = page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
    await expect.poll(async () => (await rows.allTextContents()).map((text) => text.trim()).sort()).toEqual([...names].sort());
  };
  const selectPlan = async () => {
    await load.press("Enter");
    await expect(picker.getByRole("button", { name: /Saved Away/ })).toHaveCount(0);
    await picker.getByRole("button", { name: /Saved Home/ }).press("Enter");
  };
  await filters.press("Enter");
  await expect(load).toBeVisible();
  const initial = await read();
  await load.press("Enter");
  await picker.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(load).toBeFocused();
  await selectPlan();
  await choice.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(load).toBeFocused();
  expect(await read()).toEqual(initial);
  await expect(current).not.toBeChecked();

  await selectPlan();
  await page.evaluate(() => setGameWeek(1));
  await choice.getByRole("button", { name: /^Replace/ }).press("Enter");
  await expect(page.locator(".toast.show")).toContainText("The opponent or saved plan changed");
  expect(await read()).toEqual(initial);
  await page.evaluate(() => setGameWeek(0));

  await selectPlan();
  await refuseSave("GAME_PLAN_TAGS");
  await choice.getByRole("button", { name: /^Append/ }).press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Could not load the plan");
  await expect(current).not.toBeChecked();
  expect(await read()).toEqual(initial);

  await selectPlan();
  await choice.getByRole("button", { name: /^Append/ }).press("Enter");
  await expect(current).toBeChecked();
  await expectRows(["Audit Counter", "Audit Existing", "Audit Power"]);
  expect(await read()).toEqual({ ...initial, tags: {
    ...initial.tags, "Audit Home": ["audit-plan-tag", "audit-plan-counter"],
  } });
  await expect(load).toBeFocused();
  await selectPlan();
  await choice.getByRole("button", { name: /^Replace/ }).press("Enter");
  await expectRows(["Audit Counter", "Audit Power"]);
  const replaced = { ...initial, tags: { ...initial.tags, "Audit Home": ["audit-plan-counter"] } };
  expect(await read()).toEqual(replaced);

  await page.reload();
  await goToTab(page, "playbook");
  await expectRows(["Audit Counter", "Audit Power"]);
  expect(await read()).toEqual(replaced);
  await filters.press("Enter");
  await reset.press("Enter");
  await confirm(page, "Reset Game Plan", "Cancel");
  await expect(reset).toBeFocused();
  expect(await read()).toEqual(replaced);
  await reset.press("Enter");
  await page.evaluate(() => setGameWeek(1));
  await confirm(page, "Reset Game Plan", "Reset");
  await expect(page.locator(".toast.show")).toContainText("The current game plan changed");
  expect(await read()).toEqual(replaced);
  await page.evaluate(() => setGameWeek(0));
  for (const key of ["GAME_PLAN_BOARDS", "GAME_PLAN_TAGS"]) {
    await reset.press("Enter");
    await refuseSave(key);
    await confirm(page, "Reset Game Plan", "Reset");
    await expect(page.locator(".toast.show")).toContainText("Could not reset the game plan");
    await expect(current).toBeChecked();
    expect(await read()).toEqual(replaced);
  }
  await reset.press("Enter");
  await confirm(page, "Reset Game Plan", "Reset");
  await expect(current).not.toBeChecked();
  await expectRows(["Audit Away", "Audit Counter", "Audit Existing", "Audit Power"]);
  await page.reload();
  await goToTab(page, "playbook");
  await expect(current).not.toBeChecked();
  await expectRows(["Audit Away", "Audit Counter", "Audit Existing", "Audit Power"]);
  const after = await read();
  expect(after.tags).toEqual({ "Audit Away": initial.tags["Audit Away"] });
  expect(after.boards["Audit Away"]).toEqual(initial.boards["Audit Away"]);
  const home = after.boards["Audit Home"];
  expect(Object.values(home?.assignments ?? {}).flat()).toEqual([]);
  expect(home?.targets ?? {}).toEqual({});
  expect(home?.notes ?? {}).toEqual({});
  expect(after.saved).toEqual(initial.saved);
});
