const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Game Plan.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async () => {
    plays = [
      { id: "gp-library-counter", formation: "Trips", play: "Trail Counter", personnel: "11", type: "Run", tempo: "Fast", preferredHash: "L", goodVsMan: true, goodVsBear: true, notes: "Library landmark" },
      { id: "gp-library-read", formation: "Trips", play: "Option Read", personnel: "12", type: "Run", tempo: "Fast", preferredHash: "R", goodVsMan: true, goodVsOkie: true },
      { id: "gp-library-bubble", formation: "Trips", play: "Loop Bubble", personnel: "11", type: "Screen", tempo: "Huddle", preferredHash: "Left", goodVsBear: true, goodVsOkie: true },
      { id: "gp-library-flood", formation: "Doubles", play: "Wide Flood", personnel: "11", type: "Pass", tempo: "Fast", preferredHash: "R", goodVsMan: true },
      { id: "gp-library-slant", formation: "Doubles", play: "Quick Slant", personnel: "10", type: "Quick", tempo: "Huddle", goodVsOkie: true },
    ];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.customBoxes = [{ id: "library-audit-box", label: "Third Down Review" }];
    board.assignments["library-audit-box"] = [];
    board.boxLabels.Pass = "Dropback Calls";
    board.hiddenBoxes = ["Movement"];
    board.assignments.Screen = [plays[2]];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
  });
  await goToTab(page, "gameplan");
});

function getLibrary(page) {
  return page.getByRole("region", { name: "Game Plan play library" });
}

const auditCalls = [
  {
    id: "gp-filter-alpha", play: "Audit Alpha", type: "Drop", personnel: "11", formation: " Trips ",
    playFamily: "#Cross, Quick Game, cross", playSubfamily: "Fast, Mesh", series: "Opener, Sail", formationFamily: "3 X 1",
    basePlay: " Trail ", tempo: " Fast ", preferredDown: 3, preferredDistance: " long ",
    preferredSituation: " Third Down ", preferredFieldPosition: " Green ", preferredHash: "r",
    formTag1: "Nasty", formTag2: "Stack", under: "Under", back: "Dot", shift: "Rock",
    motion: "Orbit", protection: "Slide", lineCall: "Heavy Bob", playTag1: "Alert",
    playTag2: "Boundary", oneWord: "Falcon", practiceFront: "Bear", practiceDefense: "Odd",
    practiceCoverage: "Cover 1", practiceBlitz: "Mike", practiceStunt: "Twist",
    keyPlayer2: "H", keyPlayerName3: "Elliot", constraint2: "Keep", hitChart3: "Seam",
    deadVs: "Cloud safety", notes: "Read the crease", opponent: "Previous Opponent",
    goodVsMan: true, goodVsBear: true,
    personnelVariants: [{ id: "gp-alpha-heavy", personnel: "22", overrides: { formation: "Wing" } }],
  },
  {
    id: "gp-filter-bravo", play: "Audit Bravo", type: "Pass", personnel: "12", formation: "Trips",
    playFamily: "Cross Field, quick game", series: "Cross",
    basePlay: "Sail", tempo: "Huddle", preferredDown: "2", preferredDistance: "Short",
    preferredSituation: "Two Minute", preferredFieldPosition: "Goal Line", preferredHash: "L",
    goodVsMan: true, goodVsOkie: true,
  },
  {
    id: "gp-filter-charlie", play: "Audit Charlie", type: "Run", personnel: "10", formation: "Wing",
    basePlay: "Power", tempo: "Huddle", preferredDown: "1", preferredDistance: "Medium",
    preferredSituation: "First Down", preferredFieldPosition: "Red Zone", preferredHash: "center",
    goodVsBear: true,
  },
  {
    id: "gp-filter-delta", play: "Audit Delta", type: "Play Pass", personnel: "20", formation: "Doubles",
    basePlay: "Boot", tempo: "Fast", preferredDown: "4", preferredDistance: "Long",
    preferredSituation: "Fourth Down", preferredFieldPosition: "Backed Up", preferredHash: "Right",
    goodVsOkie: true,
  },
];

async function seedFilterAudit(page, allDrafted = false) {
  await page.evaluate(async ({ calls, allDrafted }) => {
    plays = calls;
    if (!await storageManager.setPlaybook(plays)) throw Error("Could not seed the filter fixture.");
    invalidatePlaybookRuntimeIndex();
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [
      { id: "gp-filter-opponent", name: "Audit Bears", plays: [] },
    ]);
    if (!setGameWeek(0, "Audit Week")) throw Error("Could not set the fixture opponent.");
    if (togglePlayGamePlanTag(plays[1], "Audit Bears") !== true) throw Error("Could not tag the fixture call.");
    const board = _gpCreateEmptyBoard();
    board.assignments.Pass = allDrafted ? [plays[3], plays[1], plays[0], plays[2]] : [plays[0], plays[1]];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    requestRenderGamePlan();
  }, { calls: auditCalls, allDrafted });
  await expect(getLibrary(page).locator(".gp-library-count")).toHaveText("4 of 4");
}

test("Game Plan tests each rendered advanced filter against exact calls from legacy and current rows", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await seedFilterAudit(page);
  const library = getLibrary(page);
  const filters = library.getByRole("region", { name: "Play filters" });
  const rows = library.locator(".gp-play-row");
  const count = library.locator(".gp-library-count");
  const all = auditCalls.map(({ play }) => play);
  const show = async (matches, label) => {
    await expect(count, label).toHaveText(`${matches.length} of 4`);
    await expect(rows, label).toHaveText(matches.map((name) => new RegExp(name, "i")));
  };
  await library.getByRole("button", { name: "Filter", exact: true }).press("Enter");
  await filters.getByRole("button", { name: "Advanced", exact: true }).press("Enter");
  const alpha = [all[0]];
  const selectCases = {
    formationFamily: { "Trips (3x1)": alpha },
    playFamily: { Cross: alpha, "Quick Game": [all[0], all[1]], "Cross Field": [all[1]] },
    playSubfamily: { Fast: alpha, Mesh: alpha },
    series: { Opener: alpha, Sail: alpha, Cross: [all[1]] },
    basePlay: { Trail: alpha, Sail: [all[1]], Power: [all[2]], Boot: [all[3]] },
    tempo: { Fast: [all[0], all[3]], Huddle: [all[1], all[2]] },
    preferredDown: { 1: [all[2]], 2: [all[1]], 3: alpha, 4: [all[3]] },
    preferredDistance: { Short: [all[1]], Medium: [all[2]], Long: [all[0], all[3]] },
    preferredSituation: { "Third Down": alpha, "Two Minute": [all[1]], "First Down": [all[2]], "Fourth Down": [all[3]] },
    preferredFieldPosition: { Green: alpha, "Goal Line": [all[1]], "Red Zone": [all[2]], "Backed Up": [all[3]] },
    preferredHash: { Left: [all[1]], Middle: [all[2]], Right: [all[0], all[3]] },
    formTag1: { Nasty: alpha }, formTag2: { Stack: alpha }, under: { Under: alpha },
    back: { Dot: alpha }, shift: { Rock: alpha }, motion: { Orbit: alpha },
    protection: { Slide: alpha }, lineCall: { "Heavy Bob": alpha },
    playTag1: { Alert: alpha }, playTag2: { Boundary: alpha }, oneWord: { Falcon: alpha },
    keyPlayer: { H: alpha }, keyPlayerName: { Elliot: alpha },
    constraint: { Keep: alpha }, hitChart: { Seam: alpha },
    practiceFront: { Bear: alpha }, practiceDefense: { Odd: alpha }, practiceCoverage: { "Cover 1": alpha },
    practiceBlitz: { Mike: alpha }, practiceStunt: { Twist: alpha }, opponent: { "Previous Opponent": alpha },
  };
  await expect(filters.locator(".gp-toolbar-advanced select")).toHaveCount(Object.keys(selectCases).length);
  for (const [field, outcomes] of Object.entries(selectCases)) {
    const select = filters.locator(`select[data-arg="${field}"]`);
    const choices = await select.locator("option").evaluateAll((items) => items.map((item) => item.value).filter(Boolean).sort());
    expect(choices, field).toEqual(Object.keys(outcomes).sort());
    for (const [choice, matches] of Object.entries(outcomes)) {
      await select.selectOption({ value: choice });
      await show(matches, `${field} = ${choice}`);
    }
    await select.selectOption("");
    await show(all, `Clear ${field}`);
  }

  for (const [field, search] of Object.entries({ playName: " alpha ", deadVs: "CLOUD", notes: "Crease" })) {
    const input = filters.locator(`input[data-arg="${field}"]`);
    await input.fill(search);
    await show(alpha);
    await input.fill("");
    await show(all);
  }

  const chooseFormation = filters.getByLabel("Formation", { exact: true });
  await expect(chooseFormation.locator("option")).toHaveText(["All Formations", "Doubles", "Trips", "Wing"]);
  await chooseFormation.selectOption("Trips");
  await show([all[0], all[1]]);
  const type = filters.locator("#gpMultiFilter-type");
  await type.press("Enter");
  await expect(filters.locator(".gp-multi-filter-options input")).toHaveCount(3);
  await filters.getByRole("checkbox", { name: "Pass", exact: true }).check();
  await show([all[0], all[1]]);
  await page.keyboard.press("Escape");
  const personnel = filters.locator("#gpMultiFilter-personnel");
  await personnel.press("Enter");
  await filters.getByRole("checkbox", { name: "22", exact: true }).check({ timeout: 8000 });
  await show([], "22 is approved only in Wing, not Trips");
  await filters.getByRole("checkbox", { name: "12", exact: true }).check();
  await show([all[1]]);
  await page.keyboard.press("Escape");

  await filters.getByRole("checkbox", { name: "Only tagged for Audit Bears" }).check();
  await show([all[1]]);
  await filters.getByRole("checkbox", { name: "Filter bucket plays" }).check();
  await expect(page.locator('[data-box-drop="Pass"] .gp-box-play-call')).toHaveText([/Audit Bravo/i]);
  await filters.getByRole("checkbox", { name: "Hide already drafted" }).check();
  await show([]);
  await expect(library.getByText("No plays match the current filters.")).toBeVisible();
  await expect(page.locator('[data-box-drop="Pass"] .gp-box-play-call')).toHaveText([/Audit Bravo/i]);
  await filters.getByRole("checkbox", { name: "Hide already drafted" }).uncheck();
  await show([all[1]]);
  await page.screenshot({ path: testInfo.outputPath("game-plan-combined-filter.png"), animations: "disabled", scale: "css" });
  await filters.getByRole("button", { name: "Reset", exact: true }).press("Enter");
  await show(all);
  await expect(page.locator('[data-box-drop="Pass"] .gp-box-play-call')).toHaveText([/Audit Alpha/i, /Audit Bravo/i]);
});

test("Game Plan applies every bucket sort to known plays and restores the chosen order after reload", async ({ page }, testInfo) => {
  await seedFilterAudit(page, true);
  const sort = page.locator('select.gp-box-sort[data-arg="Pass"]');
  const calls = page.locator('[data-box-drop="Pass"] .gp-box-play-call');
  const order = {
    manual: "DBAC", type: "ABDC", formation: "DBAC", personnel: "CABD", basePlay: "DCBA",
    hash: "BCDA", down: "CBAD", distance: "BCDA", situation: "CDAB", field: "DBAC", play: "ABCD",
  };
  const expectOrder = (mode) => expect(calls).toHaveText([...order[mode]].map((letter) =>
    new RegExp(auditCalls[letter.charCodeAt(0) - 65].play, "i")));
  await expect(sort.locator("option")).toHaveCount(Object.keys(order).length);
  for (const mode of Object.keys(order)) {
    await sort.selectOption(mode);
    await expectOrder(mode);
  }
  await sort.selectOption("distance");
  await expectOrder("distance");
  await page.reload();
  await expect(getLibrary(page).locator(".gp-library-count")).toHaveText("4 of 4");
  await expect(sort).toHaveValue("distance");
  await expectOrder("distance");
  await page.screenshot({ path: testInfo.outputPath("game-plan-bucket-sort-reload.png"), animations: "disabled", scale: "css" });
  await sort.selectOption("manual");
  await expectOrder("manual");
});

test("Game Plan library combines filters and preserves advanced typing and keyboard focus", async ({ page }, testInfo) => {
  const library = getLibrary(page);
  const count = library.locator(".gp-library-count");
  const search = library.getByRole("searchbox", { name: "Search Game Plan library" });
  const filters = library.getByRole("region", { name: "Play filters" });
  const filterButton = library.getByRole("button", { name: /^Filter\b/ });
  await expect(count).toHaveText("5 of 5");
  await search.fill("WIDE FLOOD");
  await expect(count).toHaveText("1 of 5");
  await expect(search).toBeFocused();
  await search.fill("does not exist");
  await expect(library.getByText("No plays match the current filters.")).toBeVisible();
  await library.getByRole("button", { name: /Add all visible to/i }).press("Enter");
  await expect(page.locator(".toast")).toContainText("No visible plays to add");
  await search.fill("");
  await expect(count).toHaveText("5 of 5");

  await filterButton.press("Enter");
  const formation = filters.locator("#gpFilterFormation");
  await formation.focus();
  await formation.selectOption("Trips");
  await expect(count).toHaveText("3 of 5");
  await expect(formation).toBeFocused();
  const personnel = filters.getByRole("button", { name: /Any Personnel Groups/ });
  await personnel.press("Enter");
  await filters.getByRole("checkbox", { name: "11", exact: true }).check();
  await expect(library.locator(".gp-play-row")).toHaveText([/Trail Counter/, /Loop Bubble/]);
  await filters.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(count).toHaveText("3 of 5");
  await page.keyboard.press("Escape");
  await expect(personnel).toBeFocused();
  await filters.getByRole("button", { name: "Man", exact: true }).press("Space");
  await expect(count).toHaveText("2 of 5");
  await filters.getByRole("button", { name: "Bear", exact: true }).press("Space");
  await expect(count).toHaveText("1 of 5");
  await filters.getByRole("button", { name: "Okie", exact: true }).press("Space");
  await expect(count).toHaveText("0 of 5");
  await page.locator('.gp-chip[data-arg="goodVsOkie"]').click();
  await expect(count).toHaveText("1 of 5");

  await filters.getByRole("button", { name: "Advanced" }).press("Space");
  const advancedText = filters.getByPlaceholder("Play name contains");
  await advancedText.fill("bubb");
  await expect(count).toHaveText("0 of 5");
  await expect(advancedText).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("trail");
  await expect(advancedText).toHaveValue("trail");
  await expect(count).toHaveText("1 of 5");
  await filters.getByTitle("Preferred hash").selectOption("Left");
  await expect(count).toHaveText("1 of 5");
  await filters.locator('[data-arg="tempo"]').selectOption("Huddle");
  await expect(count).toHaveText("0 of 5");
  await filters.locator('[data-arg="tempo"]').selectOption("Fast");
  await expect(library.locator(".gp-play-row")).toHaveText([/Trail Counter/]);
  await expect(filterButton).toHaveText("Filter (6)");
  await expect(library.getByRole("checkbox", { name: /Trail Counter/ })).toBeInViewport({ ratio: 1 });
  await expect(library.getByRole("button", { name: /Add selected to/i })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("library-filters.png"), animations: "disabled", scale: "css" });

  await filters.getByRole("button", { name: "Reset" }).press("Enter");
  await expect(count).toHaveText("5 of 5");
  await expect(filterButton).toHaveText("Filter");
  await expect(filters).toBeVisible();
  await expect(filters.getByRole("button", { name: "Reset" })).toBeFocused();
});

test("Game Plan library adds only the chosen selection and uses current board labels", async ({ page }, testInfo) => {
  const library = getLibrary(page);
  const count = library.locator(".gp-library-count");
  const search = library.getByRole("searchbox", { name: "Search Game Plan library" });
  const addSelected = library.getByRole("button", { name: /Add selected to/i });
  await expect(addSelected).toBeDisabled();
  await search.fill("trail");
  await expect(count).toHaveText("1 of 5");
  await library.getByRole("button", { name: "All visible", exact: true }).click();
  await expect(count).toHaveText("1 of 5 • 1 selected");
  await search.fill("option");
  await expect(count).toHaveText("1 of 5 • 1 selected");
  await library.getByRole("button", { name: /Invert/ }).click();
  await expect(count).toHaveText("1 of 5 • 2 selected");
  await library.getByRole("button", { name: /Invert/ }).click();
  await expect(count).toHaveText("1 of 5 • 1 selected");

  await addSelected.press("Enter");
  const picker = page.getByRole("dialog", { name: "Add to Box" });
  await expect(picker).toContainText("Add 1 selected play to which box?");
  await expect(picker.getByRole("button", { name: "Dropback Calls" })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Movement" })).toHaveCount(0);
  const originalAdd = await addSelected.elementHandle();
  await page.evaluate(() => requestRenderGamePlan());
  await expect.poll(() => originalAdd.evaluate((element) => element.isConnected)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("selected-destination.png"), animations: "disabled", scale: "css" });
  await picker.getByRole("button", { name: "Cancel" }).click();
  await expect(picker).toBeHidden();
  await expect(count).toHaveText("1 of 5 • 1 selected");
  await expect(addSelected).toBeFocused();
  await addSelected.press("Enter");
  await picker.getByRole("button", { name: "Third Down Review" }).press("Enter");
  await expect(picker).toBeHidden();
  const destination = page.locator('.gp-box[data-box-id="library-audit-box"]');
  await expect(destination.locator(".gp-box-play")).toHaveText([/Trail Counter/]);
  await expect(count).toHaveText("1 of 5");

  await search.fill("");
  await expect(count).toHaveText("5 of 5");
  const option = library.getByRole("checkbox", { name: /Option Read/ });
  await option.press("Space");
  await expect(option).toBeChecked();
  await expect(option).toBeFocused();
  await library.getByRole("button", { name: /None/ }).click();
  await expect(addSelected).toBeDisabled();
  await library.getByRole("button", { name: /^Filter\b/ }).click();
  await library.getByRole("checkbox", { name: "Hide already drafted" }).check();
  await expect(count).toHaveText("3 of 5");
  await expect(library.locator(".gp-play-row")).toHaveText([/Option Read/, /Wide Flood/, /Quick Slant/]);

  await page.reload();
  await goToTab(page, "gameplan");
  await expect(destination.locator(".gp-box-play")).toHaveText([/Trail Counter/]);
});

test("Game Plan library rejects a destination picker from a replaced board", async ({ page }) => {
  const library = getLibrary(page);
  await library.getByRole("searchbox", { name: "Search Game Plan library" }).fill("trail");
  await expect(library.locator(".gp-library-count")).toHaveText("1 of 5");
  await library.getByRole("button", { name: /Add all visible to/i }).press("Enter");
  const picker = page.getByRole("dialog", { name: "Add Visible to Box" });
  const target = picker.getByRole("button", { name: "Third Down Review" });
  await expect(target).toBeVisible();
  await page.evaluate(() => {
    const replacement = _gpCreateEmptyBoard();
    replacement.sheetTitle = "Replacement Draft";
    _gpSaveBoards({ [_gpActiveOpponentKey()]: replacement });
    renderGamePlan();
  });
  await target.press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.locator(".toast")).toContainText("Game Plan changed");
  expect(await page.evaluate(() => _gpEnsureBoard().assignments["library-audit-box"])).toBeUndefined();
});

test("Game Plan counts independent editor groups without rewriting the board or playbook", async ({ page }) => {
  await seedFilterAudit(page);
  const result = await page.evaluate(async () => {
    const snapshot = async () => JSON.stringify([await storageManager.getPlaybook(), plays, _gpLoadBoards()]);
    const before = await snapshot();
    const sample = [
      { play: "A", basePlay: " Inside   Zone, Left ", playFamily: "Zone, #Power, zone", series: "Power" },
      { play: "B", basePlay: "inside zone, left", playFamily: "Power" },
      { play: "C", basePlay: "Inside Zone", playFamily: "Zone, Gap" },
      { play: "D", playFamily: "Gap" },
    ];
    const ranked = _gpSmartRankCandidates(sample.map((play, i) => ({ play, sig: play.play, score: 10 - i })), 4);
    showGamePlanBoxInfo("Pass");
    return {
      stats: _gpComputeBoxStats(sample),
      picks: ranked.map(({ sig }) => sig),
      missing: _gpSmartConceptLabel(sample[3]),
      unchanged: before === await snapshot(),
    };
  });
  expect(result.stats.basePlay).toEqual([["Inside Zone, Left", 2], ["Inside Zone", 1]]);
  expect(result.stats.playFamily).toEqual([["Zone", 2], ["Power", 2], ["Gap", 2]]);
  expect(result.stats.series).toEqual([["Power", 1]]);
  expect(result.picks.slice(0, 2)).toEqual(["A", "C"]);
  expect(result.missing).toBe("");
  expect(result.unchanged).toBe(true);
  const families = page.locator("#gpBoxInfoOverlay .gp-info-row").filter({ hasText: "Play Family" });
  await expect(families.locator(".gp-info-chip").filter({ hasText: "Quick Game" })).toContainText("100%");
  await expect(families.locator(".gp-info-chip").filter({ hasText: "Cross Field" })).toContainText("50%");
});
