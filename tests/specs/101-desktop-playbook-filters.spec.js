const { test: baseTest, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

const calls = [
  {
    id: "filters-variant", play: "Audit Variant Counter", formation: "Ace", basePlay: "Counter", personnel: "11",
    type: "Run", back: "Duo", motion: "Flat", protection: "Slide", tempo: "Fast",
    personnelVariants: [{ id: "filters-heavy", personnel: "JUMBO", overrides: { formation: "Trips Open", motion: "Orbit", protection: "Max" } }],
  },
  {
    id: "filters-base", play: "Audit Base Counter", formation: "Trips Open", basePlay: "Counter", personnel: "11",
    type: "Run", back: "Duo", motion: "Orbit", protection: "Max", tempo: "Fast",
  },
  {
    id: "filters-scout", play: "Audit Scout Pitch", formation: "Wing", basePlay: "Pitch", personnel: "21",
    type: "Run", back: "Offset", motion: "Orbit", protection: "Slide", tempo: "Normal",
  },
  {
    id: "filters-pass", play: "Audit Tagged Mesh", formation: "Doubles", basePlay: "Mesh", personnel: "10",
    type: "Pass", back: "Duo", motion: "Fly", protection: "Slide", tempo: "Normal",
  },
];
const [variant, base, scout, tagged] = calls;
const names = calls.map((call) => call.play);
const opponent = "Audit Opponent";

const test = baseTest.extend({
  failInitialDiagramCheck: [false, { option: true }],
  diagramManifests: async ({ failInitialDiagramCheck }, use) => {
    await use({ available: !failInitialDiagramCheck, batches: [] });
  },
});

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page, diagramManifests }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses disposable local Playbook, Game Plan, and media fixtures.");
  const hasDiagram = new Set([`play:${variant.id}`, `play:${base.id}`]);
  const manifest = (sig) => ({ ok: true, sig, published: hasDiagram.has(sig), available: hasDiagram.has(sig), version: "audit", contentType: "image/png" });
  await page.route((url) => url.pathname === "/images/batch-manifest", (route) => {
    const { sigs } = route.request().postDataJSON();
    diagramManifests.batches.push({ sigs, available: diagramManifests.available });
    if (!diagramManifests.available) return route.fulfill({ status: 503, json: { ok: false } });
    return route.fulfill({ json: { ok: true, manifests: Object.fromEntries(sigs.map((sig) => [sig, manifest(sig)])) } });
  });
  await page.route((url) => url.pathname === "/images/manifest", (route) => {
    if (!diagramManifests.available) return route.fulfill({ status: 503, json: { ok: false } });
    return route.fulfill({ json: manifest(new URL(route.request().url()).searchParams.get("sig")) });
  });
  await page.route((url) => url.pathname === "/clips/sigs", (route) => route.fulfill({
    json: { ok: true, sigs: [`play:${variant.id}`, `play:${scout.id}`] },
  }));

  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async ({ calls, opponent }) => {
    const [variant, base, scout, tagged] = calls;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "filters-opp", name: opponent, plays: [] }]);
    setGameWeek(0, "Audit Week");
    plays = calls;
    await storageManager.setPlaybook(plays);
    invalidateFilterCache();

    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [{ ...variant, _gpFlags: { jv: true } }, base];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, { [opponent]: [playSignature(tagged)] });
    _tdScoutRecs = [{ play: variant }, { play: scout }];

    script = [{ isSeparator: true, id: "filters-period", label: "Audit Period" },
      copyPlayWithSourceIdentity(variant, { id: "script-filter-variant" })];
    ensureCallSheetReady();
    callSheet["2nd-medium"].left = [copyPlayForCallSheet(base)];
    populateFilters();
    filterPlays();
  }, { calls, opponent });
  await goToTab(page, "playbook");
});

const launcher = (page) => page.locator("#pbFilterToggleBtn");
const drawer = (page) => page.locator("#pbFilterDrawer");
const filterCount = (page) => page.locator("#pbFilterCount");
const remove = (page, label) => drawer(page).getByRole("button", { name: `Remove ${label} filter`, exact: true });
const clickSwitch = (page, id) => drawer(page).locator(`label[for="${id}"]`).click({ timeout: 5000 });

async function expectCalls(page, expected) {
  const rows = page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
  await expect.poll(async () => (await rows.allTextContents()).map((name) => name.trim()).sort()).toEqual([...expected].sort());
}

async function openFilters(page) {
  await launcher(page).press("Enter");
  await expect(launcher(page)).toHaveAttribute("aria-expanded", "true");
  await expect(drawer(page).getByRole("button", { name: "Close filters drawer" })).toBeFocused();
}

async function openMore(page) {
  const toggle = page.locator("#pbMoreToggle");
  await toggle.press("Enter");
  await expect(page.locator("#filterFormation")).toBeVisible();
  return toggle;
}

test("Advanced Playbook fields intersect one approved personnel version and retain their indicators", async ({ page }, info) => {
  await openFilters(page);
  const more = await openMore(page);
  for (const [id, value] of [
    ["filterFormation", "Trips Open"], ["filterBasePlay", "Counter"], ["pbFilterBack", "Duo"],
    ["pbFilterMotion", "Orbit"], ["pbFilterProtection", "Max"], ["pbFilterTempo", "Fast"],
  ]) await page.locator(`#${id}`).selectOption(value);
  await expectCalls(page, [variant.play, base.play]);
  const types = page.locator("#pbChipsType");
  await types.getByRole("button", { name: "Pass" }).press("Enter");
  await expectCalls(page, []);
  await types.getByRole("button", { name: "Pass" }).press("Enter");
  const packages = page.locator("#pbChipsPersonnel");
  const primary = packages.getByRole("button", { name: "11", exact: true });
  const jumbo = packages.getByRole("button", { name: "JUMBO", exact: true });
  await primary.press("Enter");
  await expectCalls(page, [base.play]);
  await primary.press("Enter");
  await expect(jumbo).toBeVisible({ timeout: 3000 });
  await jumbo.press("Enter");
  await expect(jumbo).toHaveAttribute("aria-pressed", "true");
  await expect(jumbo).toBeFocused();
  await expectCalls(page, [variant.play]);
  await expect(filterCount(page)).toHaveText("7");
  await expect(more.locator(".pb-more-count")).toHaveText("6");
  await expect(more).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(launcher(page)).toBeFocused();
  await goToTab(page, "gameplan");
  await goToTab(page, "playbook");
  await expectCalls(page, [variant.play]);
  await openFilters(page);
  await expect(jumbo).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#pbFilterProtection")).toHaveValue("Max");
  await page.screenshot({ path: info.outputPath("combined-staff-filters.png"), animations: "disabled", scale: "css" });
});

test("Workflow filter pills clear their switches and keep keyboard focus in the drawer", async ({ page }) => {
  await openFilters(page);
  const inWeek = page.locator("#pbInWeekFilter");
  const scoutRecs = page.locator("#pbScoutFilter");
  const unused = page.locator("#pbUnusedFilter");
  await clickSwitch(page, "pbInWeekFilter");
  await expectCalls(page, [variant.play, base.play]);
  await clickSwitch(page, "pbScoutFilter");
  await expectCalls(page, [variant.play]);
  await expect(filterCount(page)).toHaveText("2");
  await remove(page, "Scout Recs").press("Enter");
  await expect(scoutRecs).not.toBeChecked({ timeout: 3000 });
  await expect(remove(page, "In Week")).toBeFocused();
  await expectCalls(page, [variant.play, base.play]);
  await remove(page, "In Week").press("Enter");
  await expect(inWeek).not.toBeChecked();
  await expect(inWeek).toBeFocused();
  await expect(drawer(page).locator('label[for="pbInWeekFilter"]')).toHaveCSS("outline-style", "solid", { timeout: 3000 });

  await clickSwitch(page, "pbUnusedFilter");
  await expectCalls(page, [scout.play, tagged.play]);
  await remove(page, "Unused").press("Enter");
  await expect(unused).not.toBeChecked();
  await expectCalls(page, names);
  await expect(filterCount(page)).toBeHidden();
});

test("Game Plan membership includes the board and tags, and Game Plan and JV reload with removable indicators", async ({ page }) => {
  await page.evaluate(() => {
    const board = _gpEnsureBoard();
    const play = board.assignments.Run[0];
    board.assignments.Run[0] = getEffectivePlayVariant(play, "filters-heavy");
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
  });
  await openFilters(page);
  const gamePlan = page.locator("#pbGamePlanFilter");
  const jv = page.locator("#pbJvFilter");
  await clickSwitch(page, "pbGamePlanFilter");
  await expectCalls(page, [variant.play, base.play, tagged.play]);
  await clickSwitch(page, "pbJvFilter");
  await expectCalls(page, [variant.play]);
  await expect(page.locator("#playbookTable tbody .pb-jv-badge")).toHaveCount(1);
  await expect(filterCount(page)).toBeVisible({ timeout: 3000 });
  await expect(filterCount(page)).toHaveText("2");
  await expect(remove(page, "Game Plan")).toBeVisible();
  await expect(remove(page, "JV Only")).toBeVisible();

  await page.reload();
  await goToTab(page, "playbook");
  await expectCalls(page, [variant.play]);
  await expect(filterCount(page)).toHaveText("2");
  await openFilters(page);
  await expect(gamePlan).toBeChecked();
  await expect(jv).toBeChecked();
  await remove(page, "JV Only").press("Enter");
  await expect(jv).not.toBeChecked();
  await expectCalls(page, [variant.play, base.play, tagged.play]);
  await page.locator("#pbClearAll").press("Enter");
  await expect(gamePlan).not.toBeChecked();
  await expect(filterCount(page)).toBeHidden();
  await expectCalls(page, names);
});

test("An applied JV filter refreshes when a flag changes on the Game Plan tab", async ({ page }) => {
  await openFilters(page);
  await clickSwitch(page, "pbJvFilter");
  await expectCalls(page, [variant.play]);
  await page.keyboard.press("Escape");

  await goToTab(page, "gameplan");
  const flag = page.locator("#gameplan .gp-box-play").filter({ hasText: variant.play })
    .getByRole("checkbox", { name: "JV / freshmen play" });
  await expect(flag).toHaveAttribute("aria-checked", "true");
  await flag.press("Enter");
  await expect(flag).toHaveAttribute("aria-checked", "false");
  await goToTab(page, "playbook");
  await expectCalls(page, []);
  await expect(filterCount(page)).toHaveText("1");
});

test("Combining diagram and clip filters preserves the active chip state and clears both selections", async ({ page }) => {
  await openFilters(page);
  const hasDiagram = drawer(page).getByRole("button", { name: "Has Diagram", exact: true });
  const noDiagram = drawer(page).getByRole("button", { name: "No Diagram", exact: true });
  const clips = drawer(page).getByRole("button", { name: "Has Clips", exact: true });
  await hasDiagram.press("Enter");
  await expectCalls(page, [variant.play, base.play]);
  await clips.press("Enter");
  await expectCalls(page, [variant.play]);
  await expect(clips).toHaveAttribute("aria-pressed", "true", { timeout: 3000 });
  await expect(remove(page, "Has diagram")).toBeVisible();
  await expect(remove(page, "Has clips")).toBeVisible();
  await noDiagram.press("Enter");
  await expectCalls(page, [scout.play]);
  await expect(noDiagram).toHaveAttribute("aria-pressed", "true");
  await expect(hasDiagram).toHaveAttribute("aria-pressed", "false");
  await expect(filterCount(page)).toHaveText("2");
  await page.locator("#pbClearAll").press("Enter");
  await expectCalls(page, names);
  await expect(noDiagram).toHaveAttribute("aria-pressed", "false");
  await expect(clips).toHaveAttribute("aria-pressed", "false");
});

test.describe("with an unavailable diagram manifest", () => {
  test.use({ failInitialDiagramCheck: true });

  for (const [label, restoredRows] of [
    ["Has Diagram", [variant.play, base.play]],
    ["No Diagram", [scout.play, tagged.play]],
  ]) {
    test(`Coach ${label} retries from its failure pill and keeps the filter focused`, async ({ page, diagramManifests }, info) => {
      await openFilters(page);
      const chip = drawer(page).getByRole("button", { name: label, exact: true });
      const failure = drawer(page).locator(".pb-pill").filter({ hasText: "Diagram check unavailable" });
      const retry = failure.getByRole("button", { name: "Retry", exact: true });
      const sigs = calls.map(({ id }) => `play:${id}`);
      await chip.press("Enter");
      await expect(retry).toBeVisible();
      await expectCalls(page, names);
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      expect(diagramManifests.batches).toContainEqual({ sigs, available: false });
      await page.screenshot({ path: info.outputPath("coach-diagrams-retry.png"), animations: "disabled", scale: "css" });

      diagramManifests.available = true;
      await retry.press("Enter");
      await expect(failure).toHaveCount(0);
      await expectCalls(page, restoredRows);
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      await expect(chip).toBeFocused();
      const recoveredBatches = diagramManifests.batches.filter(({ available }) => available);
      expect(recoveredBatches.length).toBeGreaterThan(0);
      for (const batch of recoveredBatches) expect(batch.sigs).toEqual(sigs);
      await page.screenshot({ path: info.outputPath("coach-diagrams-recovered.png"), animations: "disabled", scale: "css" });
    });
  }
});

test("Short desktop lets the last advanced filter clear without leaving a stale indicator", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  await openFilters(page);
  const more = await openMore(page);
  const formation = page.locator("#filterFormation");
  await formation.selectOption("Wing");
  await expectCalls(page, [scout.play]);
  await expect(more.locator(".pb-more-count")).toHaveText("1");
  await remove(page, "Formation: Wing").press("Enter");
  await expectCalls(page, names);
  await expect(more.locator(".pb-more-count")).toBeHidden({ timeout: 3000 });
  await expect(formation).toBeFocused();
  await expect(formation).toHaveAccessibleName("Formation");
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("short-filter-drawer.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toBeFocused();
});

test("Cross-library search uses editor downs and a single approved package per result", async ({ page }) => {
  const results = await page.evaluate(() => {
    plays = [
      { ...plays[0], preferredDown: "2nd / 3rd", preferredDistance: "Short" },
      { ...plays[1], preferredDown: "1", preferredDistance: "Short", notes: "3rd Down" },
    ];
    invalidateFilterCache();
    populateFilters();
    populateCallSheetPickerFilters();
    const ids = (list) => list.map((p) => p.id).sort();
    function searchAll(search) {
      for (const id of ["searchPlay", "scriptSearchPlay", "callSheetPlaySearch"]) {
        document.getElementById(id).value = search;
      }
      filterPlays();
      _gpFilters.search = search;
      renderAvailablePlays();
      populateCallSheetPlayList();
      _gpDrawerState.search = search;
      return [
        ids(filteredPlays), ids(_gpFilteredLibrary(_gpEnsureBoard())),
        ids(currentFilteredPlayEntries.map((entry) => entry.play)),
        ids(getWristbandLibraryMatches({ search, selectedPersonnel: [], selectedTempos: [] }).map((entry) => entry.play)),
        ids(_csPickerFiltered), ids(_gpDrawerFilterAndSort(plays, new Map())),
      ];
    }
    const down = ["3rd down", "2nd", "third & short", "3rd and long"].map(searchAll);
    searchAll("Counter");
    const defaultPackage = currentFilteredPlayEntries.find((entry) => entry.playIdx === 0)?.personnelVariantId;
    const alternate = searchAll("JUMBO Trips");
    const scriptPackage = currentFilteredPlayEntries[0]?.personnelVariantId;
    const pickerPackage = _csPickerFiltered[0]?.personnelVariantId;
    searchAll("");
    _gpFilters.personnel = ["JUMBO"];
    _gpFilters.formation = "Ace";
    const mixed = ids(_gpFilteredLibrary(_gpEnsureBoard()));
    scriptSelectedPersonnel = ["JUMBO"];
    renderAvailablePlays();
    const scriptIds = ids(currentFilteredPlayEntries.map((entry) => entry.play));
    openCallSheetPlayPicker("2nd-medium", "left");
    document.getElementById("callSheetPickerPersonnel").value = "JUMBO";
    populateCallSheetPlayList();
    const pickerIds = ids(_csPickerFiltered);
    csPickerAddPlay(0);
    return { down, defaultPackage, alternate, scriptPackage, pickerPackage, mixed, scriptIds, pickerIds,
      added: callSheet["2nd-medium"].left.at(-1)?.personnelVariantId, original: plays[0].formation };
  });
  const hit = [variant.id];
  expect(results).toEqual({
    down: [Array(6).fill(hit), Array(6).fill(hit), Array(6).fill(hit), Array(6).fill([])],
    defaultPackage: "base", alternate: [...Array(5).fill(hit), []],
    scriptPackage: "filters-heavy", pickerPackage: "filters-heavy", mixed: [],
    scriptIds: hit, pickerIds: hit, added: "filters-heavy", original: "Ace",
  });
});

test("Call Sheet counts linked numbers and keeps their shifts and personnel separate", async ({ page }) => {
  const result = await page.evaluate(() => {
    const original = plays[0];
    callSheetSettings.loadedWristbandPlays = ["", "Hag", "Zip"].map((cellPreShift, index) =>
      copyPlayForCallSheet(original, { cellPreShift, wristbandNumber: index + 1, preferredDown: "1" }));
    original.preferredDown = "3";
    invalidateFilterCache();
    document.querySelector('input[name="callSheetSource"][value="wristband"]').checked = true;
    populateCallSheetPickerFilters();
    const search = (value) => {
      document.getElementById("callSheetPlaySearch").value = value;
      populateCallSheetPlayList();
      return _csPickerFiltered.map((play) => play.wristbandNumber);
    };
    return {
      numbers: search("3rd down"),
      gamePlan: document.getElementById("csPickerGamePlanCount").textContent.trim(),
      jv: document.getElementById("csPickerJvCount").textContent.trim(),
      shifted: search("Hag #2"),
      count: document.getElementById("csPickerMatchCount").textContent,
      absent: search("JUMBO"),
      saved: callSheetSettings.loadedWristbandPlays.map((play) => play.preferredDown),
    };
  });
  expect(result).toEqual({
    numbers: [1, 2, 3], gamePlan: "(3)", jv: "(3)", shifted: [2],
    count: "1 of 3 plays", absent: [], saved: ["1", "1", "1"],
  });
});
