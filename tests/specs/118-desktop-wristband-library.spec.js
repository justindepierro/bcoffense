const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const library = (page) => page.locator("#wbLibraryPane");
const search = (page) => library(page).getByRole("textbox", { name: "Search available plays" });
const names = (page) => library(page).locator(".wb-library-row .play-name");
const row = (page, name) => library(page).locator(".wb-library-row", { hasText: name });
const chip = (page, name) => library(page).getByRole("button", { name, exact: true });
const tabs = (page) => page.getByRole("tablist", { name: "Wristband cards" }).getByRole("tab");
const cell = (page, index) => page.locator(`#wristbandGrid [data-cell-idx="${index}"]`);
const actions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible');
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const toast = (page, text) => page.locator(".toast", { hasText: text }).last();
const play = (id, name, extra = {}) => ({ id, play: name, type: "Run", personnel: "11", formation: "Trips", ...extra });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop Wristband workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "admin", username: "admin" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
});

async function start(page, mode = "classic") {
  const launcher = page.locator(mode === "player"
    ? '#wbTypeChoice [data-action="startPlayerWristband"]'
    : '#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]');
  if (await launcher.isVisible()) await launcher.click();
}

async function useFixture(page, fixture, options = {}) {
  await start(page, options.mode);
  await page.evaluate(async ({ fixture, options }) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed the Playbook");
    if (!options.cards) {
      wristbandCards = [{ id: "audit-first-card", name: "Opening", data: createEmptyWristbandCardData() }];
    } else {
      wristbandCards = options.cards.map((calls, index) => {
        const data = createEmptyWristbandCardData();
        calls.forEach((call, slot) => { data[slot] = call; });
        return { id: `audit-card-${index}`, name: index ? `Audit Card ${index + 1}` : "Opening", data };
      });
    }
    currentCardIndex = 0;
    cellCustomizations = {};
    invalidateFilterCache();
    populateFilters();
    filterPlays();
    populateWristbandCheckboxFilters();
    refreshWristbandEditorView();
  }, { fixture, options });
}

async function openAction(page, name) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).press("Enter");
}

async function reloadWristband(page) {
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await start(page);
}

test("Actions Help opens the shortcut dialog and returns focus from each close control", async ({ page }, testInfo) => {
  await start(page);
  const help = dialog(page, "Wristband Shortcuts & Tips");
  const close = help.getByRole("button", { name: "Close wristband help", exact: true });
  const done = help.getByRole("button", { name: "Got it!", exact: true });

  await openAction(page, "Help");
  await expect(help).toBeVisible();
  await expect(help).toContainText("Keyboard Navigation");
  await expect(help).toContainText("Copy/Paste");
  await expect(help).toContainText("Ctrl/⌘+Shift+K");
  await expect(close).toBeFocused({ timeout: 3000 });
  await page.screenshot({ path: testInfo.outputPath("wristband-actions-help.png"), animations: "disabled", scale: "css" });
  await close.click();
  await expect(help).toBeHidden();
  await expect(actions(page)).toBeFocused();

  await openAction(page, "Help");
  await done.press("Enter");
  await expect(help).toBeHidden();
  await expect(actions(page)).toBeFocused();

  await openAction(page, "Help");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(actions(page)).toBeFocused();
});

test("Library Load More appends exact pages and leaves a usable focus target on the last page", async ({ page }, testInfo) => {
  const fixtures = Array.from({ length: 127 }, (_, index) =>
    play(`audit-page-${index + 1}`, `Audit Page ${String(index + 1).padStart(3, "0")}`));
  await useFixture(page, fixtures);
  const adds = library(page).locator(".wb-library-row .wb-add-play-btn");
  const expected = (count) => fixtures.slice(0, count).map((entry) => `Add ${entry.play} to next empty cell`);
  const assertRows = async (count) => {
    await expect(adds).toHaveCount(count);
    expect(await adds.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).toEqual(expected(count));
  };
  const status = library(page).getByRole("status");
  const more = library(page).locator("#wbLoadMore");

  await assertRows(60);
  await expect(status).toHaveText("Showing 60 of 127 plays");
  await expect(more).toHaveText("Load 60 more");
  await more.press("Enter");
  await assertRows(120);
  await expect(status).toHaveText("Showing 120 of 127 plays");
  await expect(more).toHaveText("Load 7 more");
  await expect(more).toBeFocused();
  await more.press("Enter");
  await assertRows(127);
  await expect(status).toHaveText("127 plays available");
  await expect(more).toBeHidden();
  const firstNew = adds.nth(120);
  await expect(firstNew).toBeFocused({ timeout: 3000 });
  await expect(firstNew).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("wristband-library-final-page.png"), animations: "disabled", scale: "css" });

  await search(page).fill("Audit Page 127");
  await expect(adds).toHaveCount(1);
  await expect(adds).toHaveAttribute("aria-label", expected(127).at(-1));
  await expect(status).toHaveText("1 play available");
  await expect(more).toBeHidden();
  await library(page).getByRole("button", { name: "Clear search", exact: true }).press("Enter");
  await assertRows(60);
  await expect(more).toHaveText("Load 60 more");
});

test("Auto-Fill counts the filtered library and Undo removes its overflow card", async ({ page }, testInfo) => {
  const fixtures = [play("fill-one", "Fill One"), play("fill-two", "Fill Two"), play("fill-other", "Unpinned Decoy")];
  const calls = Array.from({ length: 39 }, (_, index) => play(`existing-${index}`, `Existing ${index + 1}`));
  await useFixture(page, fixtures, { cards: [calls] });
  for (const entry of fixtures.slice(0, 2)) await row(page, entry.play).getByRole("button", { name: "Pin play" }).press("Enter");
  await chip(page, "Pinned").press("Enter");
  await expect(names(page)).toHaveText([/Fill One/, /Fill Two/]);
  await openAction(page, "Auto-Fill");
  const preview = dialog(page, "Auto-Fill Preview");
  await expect(preview).toContainText("2 of 2 plays");
  await expect(preview).toContainText("1 new card(s) will be created");
  await page.screenshot({ path: testInfo.outputPath("scoped-autofill-preview.png") });
  await preview.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(actions(page)).toBeFocused();
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).first()).toContainText("39/40");
  await openAction(page, "Auto-Fill");
  await preview.getByRole("button", { name: "Fill 2 Plays", exact: true }).press("Enter");
  await expect(tabs(page)).toHaveCount(2);
  await expect(tabs(page).first()).toContainText("40/40");
  await tabs(page).last().press("Enter");
  await expect(cell(page, 0)).toContainText("Fill Two");
  await page.locator("#wristbandUndoBtn").press("Enter");
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).first()).toContainText("39/40");
  await chip(page, "Recent").press("Enter");
  await expect(names(page)).toHaveText([/Fill Two/, /Fill One/]);
});

test("Pinned and Recent retain exact plays through normal Playbook deletion and reload", async ({ page }) => {
  const fixtures = [play("first-a", "First Delete"), play("stays-b", "Second Pinned"), play("stays-c", "Third Recent")];
  await useFixture(page, fixtures);
  await row(page, fixtures[1].play).getByRole("button", { name: "Pin play" }).press("Enter");
  for (const entry of [fixtures[2], fixtures[1]]) {
    await row(page, entry.play).getByRole("button", { name: /Add .* to next empty cell/ }).press("Enter");
  }
  await chip(page, "Recent").press("Enter");
  await expect(names(page)).toHaveText([/Second Pinned/, /Third Recent/]);
  await goToTab(page, "playbook");
  await page.getByRole("button", { name: "Edit First Delete", exact: true }).press("Enter");
  await page.locator("#playEditorOverlay").getByRole("button", { name: "Delete Play", exact: true }).press("Enter");
  await dialog(page, "Delete Play").getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit First Delete", exact: true })).toHaveCount(0);
  await reloadWristband(page);
  await chip(page, "Pinned").press("Enter");
  await expect(names(page)).toHaveText([/Second Pinned/]);
  await expect(row(page, "Second Pinned").getByRole("button", { name: "Unpin play" })).toHaveAttribute("aria-pressed", "true");
  await chip(page, "Recent").press("Enter");
  await expect(names(page)).toHaveText([/Second Pinned/, /Third Recent/]);
  await row(page, "Second Pinned").getByRole("button", { name: "Unpin play" }).press("Enter");
  await chip(page, "Pinned").press("Enter");
  await expect(names(page)).toHaveCount(0);
});

test("Legacy positional pins and recents migrate before the first Wristband visit", async ({ page }) => {
  await useFixture(page, [play("legacy-a", "Legacy Delete"), play("legacy-b", "Legacy Pin"), play("legacy-c", "Legacy Recent")]);
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    storageManager.set(STORAGE_KEYS.WRISTBAND_FAVORITES, [1]);
    storageManager.set(STORAGE_KEYS.WRISTBAND_RECENT_PLAYS, [2, 1]);
  });
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.getByRole("button", { name: "Edit Legacy Delete", exact: true }).press("Enter");
  await page.locator("#playEditorOverlay").getByRole("button", { name: "Delete Play", exact: true }).press("Enter");
  await dialog(page, "Delete Play").getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit Legacy Delete", exact: true })).toHaveCount(0);
  await goToTab(page, "wristband");
  await start(page);
  await chip(page, "Pinned").press("Enter");
  await expect(names(page)).toHaveText([/Legacy Pin/]);
  await chip(page, "Recent").press("Enter");
  await expect(names(page)).toHaveText([/Legacy Recent/, /Legacy Pin/]);
});

test("Protected reload resolves legacy IDs without writing until the workspace is ready", async ({ page }) => {
  await useFixture(page, [play("reload-first", "Other Play"), play("reload-pin", "Protected Pin")]);
  const during = await page.evaluate(async () => {
    await reloadAppFromStorage({ refreshActiveTab: false });
    await workspaceTabCoordinator.startWorkspaceTabLease();
    storageManager.set(STORAGE_KEYS.WRISTBAND_FAVORITES, [1]);
    return workspaceTabCoordinator.withSingleWorkspaceTab(async (assertReady) => {
      await reloadAppFromStorage({ refreshActiveTab: false });
      assertReady();
      return {
        stored: storageManager.get(STORAGE_KEYS.WRISTBAND_FAVORITES, []),
        resolved: wbFavorites,
      };
    });
  });
  expect(during).toEqual({ stored: [1], resolved: ["play:reload-pin"] });
  await expect.poll(() => page.evaluate(() => storageManager.get(STORAGE_KEYS.WRISTBAND_FAVORITES, [])))
    .toEqual(["play:reload-pin"]);
  await goToTab(page, "wristband");
  await start(page);
  await chip(page, "Pinned").press("Enter");
  await expect(names(page)).toHaveText([/Protected Pin/]);
});

test("Duplicate prevention uses the canonical source for manual Add and Smart Fill", async ({ page }, testInfo) => {
  const alias = play("candidate-alias", "Same Source", { playbookId: "canonical-source", preferredDown: "1" });
  const distinct = play("distinct-call", "Different Source", { preferredDown: "1" });
  const against = play("other-situation", "Second Down Decoy", { preferredDown: "2", preferredDistance: "Short" });
  await useFixture(page, [alias, distinct, against], { cards: [[play("canonical-source", "Snapshot Call")]] });
  await chip(page, "Off Card").press("Enter");
  await expect(names(page)).toHaveText([/Different Source/, /Second Down Decoy/]);
  await chip(page, "All").press("Enter");
  const addAlias = () => row(page, alias.play).getByRole("button", { name: /Add .* to next empty cell/ });
  await expect(addAlias()).toHaveText("Added");
  await addAlias().press("Enter");
  await expect(toast(page, /already on a wristband card/i)).toBeVisible();
  await expect(tabs(page).first()).toContainText("1/40");
  await openAction(page, "Smart Fill");
  let picker = dialog(page, "Smart Fill by Situation");
  await picker.getByRole("button", { name: "1st Down", exact: true }).press("Enter");
  const confirm = dialog(page, "Smart Fill");
  await expect(confirm).toContainText('Add 1 of 1 "1st Down"');
  await page.screenshot({ path: testInfo.outputPath("smart-fill-preview.png") });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(actions(page)).toBeFocused();
  await expect(tabs(page).first()).toContainText("1/40");
  await openAction(page, "Smart Fill");
  picker = dialog(page, "Smart Fill by Situation");
  await picker.getByRole("button", { name: "1st Down", exact: true }).press("Enter");
  await confirm.getByRole("button", { name: "Fill 1 Plays", exact: true }).press("Enter");
  await expect(tabs(page).first()).toContainText("2/40");
  await expect(cell(page, 1)).toContainText("Different Source");
  await library(page).getByRole("checkbox", { name: "Prevent duplicates" }).uncheck();
  await addAlias().press("Enter");
  await expect(tabs(page).first()).toContainText("3/40");
  await expect(addAlias()).toHaveText("Add");
});

test("Player Auto-Fill uses search with type and tempo, and both fill controls handle capacity", async ({ page }) => {
  const fixture = [
    play("eligible-run", "Filter Eligible", { type: "Run", tempo: "Fast", preferredDown: "1" }),
    play("outside-type", "Filter Wrong Type", { type: "Pass", tempo: "Fast" }),
    play("outside-tempo", "Filter Wrong Tempo", { type: "Run", tempo: "Slow" }),
    play("outside-search", "Other Call", { type: "Run", tempo: "Fast" }),
  ];
  await useFixture(page, fixture, { mode: "player" });
  await library(page).getByRole("button", { name: "Filters", exact: true }).press("Enter");
  await library(page).getByRole("combobox", { name: "Play type" }).selectOption("Run");
  await library(page).getByRole("button", { name: "Toggle tempo filters" }).press("Enter");
  await library(page).getByRole("checkbox", { name: "Fast", exact: true }).check();
  await search(page).fill("Filter");
  await expect(names(page)).toHaveText([/Filter Eligible/]);
  const emptyFill = page.locator(".wb-grid-empty-state").getByRole("button", { name: "Auto-Fill", exact: true });
  await emptyFill.press("Enter");
  await dialog(page, "Auto-Fill Preview").getByRole("button", { name: "Fill 1 Plays", exact: true }).press("Enter");
  await expect(tabs(page).first()).toHaveText(/1\/20/);
  await expect(tabs(page).first()).toBeFocused();
  await library(page).getByRole("button", { name: "Clear Filters", exact: true }).press("Enter");
  await expect(names(page)).toHaveCount(4);

  const fullCards = Array.from({ length: 5 }, (_, card) =>
    Array.from({ length: 20 }, (_, slot) => play(`full-${card}-${slot}`, `Full ${card} ${slot}`)));
  await useFixture(page, fixture, { mode: "player", cards: fullCards });
  await expect(tabs(page)).toHaveCount(5);
  await expect(tabs(page).first()).toHaveText(/20\/20/);
  await openAction(page, "Auto-Fill");
  await expect(toast(page, /No empty cells available/i)).toBeVisible();
  await expect(dialog(page, "Auto-Fill Preview")).toBeHidden();
  await openAction(page, "Smart Fill");
  await dialog(page, "Smart Fill by Situation").getByRole("button", { name: "1st Down", exact: true }).press("Enter");
  await expect(toast(page, /No empty cells — clear some first/i)).toBeVisible();
  await expect(dialog(page, "Smart Fill")).toBeHidden();
  await expect(tabs(page)).toHaveCount(5);
});

test("Quick Search matches a trimmed line call and returns keyboard focus", async ({ page }, testInfo) => {
  await useFixture(page, [play("quick-one", "Keep Right", {
    lineCall: "Omaha Blue",
    personnelVariants: [{ id: "quick-heavy", personnel: "22", overrides: { lineCall: "Heavy Alert" } }],
  }), play("quick-two", "Other Call")]);
  await search(page).fill("  Omaha Blue  ");
  await expect(names(page)).toHaveText([/Keep Right/]);
  await search(page).press("Control+Shift+k");
  const quick = dialog(page, "Wristband quick search");
  const query = quick.getByRole("combobox", { name: "Search plays" });
  await expect(query).toBeFocused();
  expect((await query.boundingBox()).y).toBeGreaterThan(24);
  await query.fill("Heavy Alert");
  await expect(quick.getByRole("option")).toContainText("Matches 22 variant");
  await query.fill("  Omaha Blue  ");
  await expect(quick.getByText("Keep Right", { exact: false })).toBeVisible();
  await query.press("ArrowDown");
  await expect(quick.getByRole("option")).toHaveAttribute("aria-selected", "true");
  await expect(query).toHaveAttribute("aria-activedescendant", /wbQuickSearchOption/);
  await page.screenshot({ path: testInfo.outputPath("quick-search-keyboard.png") });
  await query.press("Escape");
  await expect(quick).toBeHidden();
  await expect(search(page)).toBeFocused();
  await search(page).press("Control+Shift+k");
  await query.fill("Heavy Alert");
  await expect(quick.getByRole("option")).toContainText("Matches 22 variant");
  await query.press("ArrowDown");
  await query.press("Enter");
  await expect(quick).toBeHidden();
  await expect(search(page)).toBeFocused();
  await expect(cell(page, 0)).toContainText("Keep Right");
  await expect(cell(page, 0)).not.toContainText("Heavy Alert");
});

test("Wristband labels and numbers follow visible cells and approved versions without rewriting cards", async ({ page }) => {
  const source = play("option", "Current", {
    type: "Option",
    personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: "Heavy" } }],
  });
  const hidden = play("hidden", "Hidden", { type: "Pass" });
  const old = play("option", "Friday wording", { type: "Pass" });
  await useFixture(page, [source, hidden, play("other", "Keep", { type: "Run Option" }), play("cleared", "Reset", { type: "" })],
    { cards: [[old, hidden, old]] });

  const result = await page.evaluate(() => {
    wristbandCards[0].merges = [0];
    cellCustomizations["0-0"] = { personnelVariantId: "heavy" };
    scriptWristband = { cards: wristbandCards, cellStyles: cellCustomizations, wristbandColumns: 2 };
    const before = JSON.stringify(scriptWristband);
    updateWbStats();
    const calls = buildCallSheetWristbandPlays(scriptWristband);
    const heavy = { ...plays[0], personnelVariantId: "heavy" };
    const missing = getWristbandOutputPlay(wristbandCards[0].data[0], { personnelVariantId: "retired" });
    const legacy = { play: "Friday wording", formation: "Trips" };
    return {
      calls: calls.map((p) => [p.play, p.type, p.personnel, p.wristbandNumber]),
      scriptNumbers: [heavy, plays[0], plays[1]].map(findPlayOnWristband),
      sheetNumbers: [heavy, plays[0], plays[1]].map((p) => getWristbandNumberForPlay(p, calls)),
      hiddenUsed: getWristbandPlayUsageMap().has(getWristbandUsageKey(plays[1])),
      missing: [missing.personnelVariantId, missing.type, getWristbandNumberForPlay(plays[0], [missing])],
      conflicting: getWristbandNumberForPlay({ ...legacy, playbookId: "a", id: "local" },
        [{ ...legacy, playbookId: "b", id: "local", wristbandNumber: 11 }]),
      ambiguous: getWristbandNumberForPlay(legacy, [11, 12].map((wristbandNumber) => ({ ...legacy, wristbandNumber }))),
      isolated: getWristbandOutputPlay({ ...plays[0], type: "Screen", seasonMediaIsolated: true, mediaId: "option" }).type,
      cleared: getWristbandOutputPlay({ id: "cleared", type: "Pass" }).type,
      unchanged: JSON.stringify(scriptWristband) === before,
    };
  });
  expect(result).toEqual({
    calls: [["Friday wording", "Option", "12", 11], ["Friday wording", "Option", "11", 12]],
    scriptNumbers: [11, 12, null], sheetNumbers: [11, 12, null],
    hiddenUsed: false, missing: ["retired", "Pass", null], conflicting: null, ambiguous: null, isolated: "Screen", cleared: "", unchanged: true,
  });
  await expect(page.locator("#wbStatRun")).toHaveText("2");
  await expect(page.locator("#wbStatPass")).toHaveText("0");
  await expect(page.locator("#wbStatEmpty")).toHaveText("37");
  await page.locator("#wbFilterType").selectOption("Run Option", { force: true });
  await expect(names(page)).toHaveCount(2);
});

for (const mode of ["Smart Fill", "Auto-Fill"]) {
  test(mode + " protects write-ins and refuses changed calls or occupied slots", async ({ page }) => {
    await useFixture(page, [play("source", "Counter", { preferredDown: "2nd / 3rd", preferredDistance: "Short" })]);
    const next = await page.evaluate(() => {
      const [first, next] = getWristbandCellIndexesInNumberOrder();
      cellCustomizations[getWristbandCellCustomizationKey(0, first)] = { customWriteIn: "Timeout" };
      return next;
    });
    const preview = async () => {
      await openAction(page, mode);
      if (mode === "Smart Fill") {
        await dialog(page, "Smart Fill by Situation").getByRole("button", { name: "3rd & Short", exact: true }).click();
      }
      const modal = dialog(page, mode === "Smart Fill" ? mode : "Auto-Fill Preview");
      await expect(modal).toBeVisible();
      return modal.getByRole("button", { name: /Fill 1 Play/ });
    };
    const first = await preview();
    await page.evaluate((i) => { wristbandCards[0].data[i] = { id: "manual", play: "Manual" }; }, next);
    await first.click();
    expect(await page.evaluate(() => wristbandCards[0].data.filter(Boolean).map((p) => p.play))).toEqual(["Manual"]);
    await page.evaluate((i) => { wristbandCards[0].data[i] = null; }, next);
    const second = await preview();
    await page.evaluate(() => { plays[0].preferredDown = "1"; });
    await second.click();
    expect(await page.evaluate(() => wristbandCards[0].data.filter(Boolean))).toEqual([]);
    await page.evaluate(() => { plays[0].preferredDown = "3"; });
    await (await preview()).click();
    expect(await page.evaluate((i) => {
      plays[0].play = "Later edit";
      return [wristbandCards[0].data[0], cellCustomizations["0-0"].customWriteIn, wristbandCards[0].data[i]?.play];
    }, next)).toEqual([null, "Timeout", "Counter"]);
  });
}

test("Bulk add keeps the selection and a late write-in when the overflow preview changes", async ({ page }) => {
  const fixture = [play("first", "Power"), play("second", "Mesh")];
  const existing = Array.from({ length: 19 }, (_, i) => play("prior-" + i, "Saved " + i));
  await useFixture(page, fixture, { mode: "player", cards: [existing] });
  await page.evaluate(() => {
    plays.forEach((entry) => wbLibrarySelected.add(getWristbandUsageKey(entry)));
    void addSelectedWbLibraryPlays();
  });
  const choice = dialog(page, "Not enough room").getByRole("button", { name: /continue on new cards/ });
  await expect(choice).toBeVisible();
  await page.evaluate(() => { cellCustomizations["0-19"] = { customWriteIn: "Reserve" }; });
  await choice.click();
  expect(await page.evaluate(() => [wristbandCards.length, wristbandCards[0].data[19],
    cellCustomizations["0-19"].customWriteIn, wbLibrarySelected.size])).toEqual([1, null, "Reserve", 2]);
  await page.evaluate(() => { void addSelectedWbLibraryPlays(); });
  await choice.click();
  await expect(tabs(page)).toHaveCount(2);
  expect(await page.evaluate(() => [wristbandCards[0].data[19],
    ...wristbandCards[1].data.filter(Boolean).map((entry) => entry.play).sort()])).toEqual([null, "Mesh", "Power"]);
});
