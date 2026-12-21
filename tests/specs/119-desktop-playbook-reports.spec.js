const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const wide = { id: "report-wide", type: "Run", personnel: "11", formation: "Trips", play: "Audit Wide Zone", basePlay: "Power",
  preferredDown: "1, 3rd, 1st", preferredDistance: "Short | Long | 1-3", preferredFieldPosition: "Fringe / High Red Zone", tempo: "Fast",
  constraint1: "Boot", constraint2: "  BOOT  ", keyPlayer1: "X", keyPlayerName2: "Audit Receiver", hitChart1: "Left" };
const tag = { ...wide, id: "report-tag", play: "Audit Power Pass", type: "Pass", preferredDown: "2nd", preferredDistance: "Medium",
  preferredFieldPosition: "Backed Up", keyPlayer1: "", keyPlayerName2: "", hitChart1: "", constraint1: "", constraint2: "" };
const fixture = [
  wide, { ...wide, id: "report-duplicate", preferredDown: "2", preferredDistance: "Medium", preferredFieldPosition: "Backed Up",
    keyPlayer1: "", keyPlayerName2: "", hitChart1: "", constraint1: "", constraint2: "" },
  tag, { ...tag, id: "report-near", personnel: "12" },
  { ...tag, id: "report-counter", type: "Run", formation: "Doubles", basePlay: "Counter", play: "Audit Counter" },
  { ...tag, id: "report-missing", type: "RPO", formation: "Doubles", basePlay: "Counter", play: "Audit Only Missing",
    preferredDown: "", preferredDistance: "", preferredFieldPosition: "" },
];
const surfaces = [
  ["openPlaybookBalanceReport", "Playbook Balance"],
  ["openPlaybookSituationCoverage", "Situation Coverage"],
  ["openPlaybookTouchReport", "Player Touches & Opportunities"],
  ["openPlaybookConstraintMap", "Constraint & Complement Map"],
  ["openPlaybookIdentityAlignment", "Identity Alignment"],
];
const analytics = (page) => page.getByRole("button", { name: "Open analytics reports menu", exact: true });
const search = (page) => page.locator("#searchPlay");
const rows = (page) => page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
const report = (page, title) => page.getByRole("dialog", { name: title, exact: true });
const summary = (dialog, text) => dialog.locator(".pb-balance-card, .pb-health-card").filter({ has: dialog.page().getByText(text, { exact: true }) });
const section = (dialog, title) => dialog.locator("section").filter({ has: dialog.page().getByRole("heading", { name: title, exact: true }) });

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop Playbook and practice for metrics.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed Reports Playbook.");
    script = [createScriptPlayFromPlaybook(plays[0])];
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, fixture);
  await goToTab(page, "playbook");
});

async function selectReportAction(page, action) {
  await analytics(page).press("Enter");
  await page.locator(`.tool-menu [data-action="${action}"]:visible`).press("Enter");
}

async function openReport(page, action, title) {
  await selectReportAction(page, action);
  const dialog = report(page, title);
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  return dialog;
}

async function closeReport(page, dialog) {
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(analytics(page)).toBeFocused();
}

test("All scoped reports respect a workflow filter, clear it, and return focus to Analytics", async ({ page }) => {
  const drawer = page.locator("#pbFilterDrawer");
  const close = drawer.getByRole("button", { name: "Close filters drawer", exact: true });
  for (const [action, title] of surfaces) {
    await page.locator("#pbFilterToggleBtn").press("Enter");
    await expect(close).toBeFocused();
    await drawer.locator('label[for="pbInWeekFilter"]').click();
    await close.press("Enter");
    await expect(rows(page)).toHaveText([wide.play]);
    const dialog = await openReport(page, action, title);
    await expect(summary(dialog, "Current View")).toContainText("1 of 6 plays");
    await dialog.getByRole("button", { name: "Clear Playbook Filters", exact: true }).press("Enter");
    await expect(summary(dialog, "Full Playbook")).toContainText("6 plays");
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await closeReport(page, dialog);
    await expect(rows(page)).toHaveCount(6);
  }
});

test("Data Health reports full counts, opens the exact excluded call, and maintains the current filter", async ({ page }, info) => {
  await search(page).fill("Audit Only Missing");
  await expect(rows(page)).toHaveText(["Audit Only Missing"]);
  const openHealth = () => openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  let health = await openHealth();
  await expect(summary(health, "Total plays").locator("strong")).toHaveText("6");
  await expect(summary(health, "Exact duplicate groups").locator("strong")).toHaveText("1");
  await expect(summary(health, "Near-duplicate groups").locator("strong")).toHaveText("1");
  await expect(summary(health, "Plays missing critical fields").locator("strong")).toHaveText("1");
  for (const width of [1440, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => health.locator("#playbookDataHealthBody").evaluate((body) => {
      const edge = body.getBoundingClientRect().left + body.clientWidth;
      const contentFits = [...body.children].every((child) =>
        child.getBoundingClientRect().right + child.scrollWidth - child.clientWidth <= edge + 1,
      );
      return { contentFits, overflowX: getComputedStyle(body).overflowX };
    })).toEqual({ contentFits: true, overflowX: "hidden" });
    await page.screenshot({ path: info.outputPath(`data-health-${width}.png`), animations: "disabled", scale: "css" });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await section(health, "Exact Duplicates").getByRole("button", { name: "Edit first", exact: true }).press("Enter");
  const editor = report(page, "Edit Play");
  await expect(editor.locator("#pe-play")).toHaveValue(wide.play);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
  await expect(analytics(page)).toBeFocused();
  await expect(rows(page)).toHaveText(["Audit Only Missing"]);

  health = await openHealth();
  await health.locator('button[data-action="openPlaybookSanitizeField"][data-arg="preferredDown"]').first().press("Enter");
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup.locator("#playbookSanitizeField")).toHaveValue("preferredDown");
  await expect(cleanup).toContainText("Audit Only Missing");
  await cleanup.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(cleanup).toBeHidden();
  await expect(analytics(page)).toBeFocused();
  await expect(search(page)).toHaveValue("Audit Only Missing");
  await expect(rows(page)).toHaveCount(1);
});

const vocabularyPlays = [
  ["vocab-trips", "Audit Batch Trips Base", "Trips"],
  ["vocab-trips-variant", "Audit Batch Trips Variant", "trips"],
  ["vocab-trips-outside", "Audit Outside Trips Variant", "trips"],
  ["vocab-bunch", "Audit Batch Bunch Base", "Bunch"],
  ["vocab-bunch-variant", "Audit Batch Bunch Variant", "bunch"],
  ["vocab-doubles", "Audit Batch Doubles Base", "Doubles"],
  ["vocab-doubles-variant", "Audit Batch Doubles Variant", "doubles"],
].map(([id, play, formation]) => ({ ...tag, id, play, formation }));

async function openVocabularyCleanup(page) {
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed vocabulary cleanup.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
    const setPlaybook = storageManager.setPlaybook.bind(storageManager);
    window.vocabularyWrites = 0;
    storageManager.setPlaybook = (...args) => {
      window.vocabularyWrites++;
      return setPlaybook(...args);
    };
  }, vocabularyPlays);
  await search(page).fill("Audit Batch");
  await expect(rows(page)).toHaveCount(6);
  const health = await openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  const vocabulary = section(health, "Vocabulary Consistency");
  const issue = vocabulary.locator(".pb-health-vocab-card").filter({ has: page.getByText("Trips", { exact: true }) })
    .filter({ has: page.getByText("trips", { exact: true }) });
  await issue.getByRole("button", { name: "Cleanup", exact: true }).press("Enter");
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup.locator("#playbookSanitizeField")).toHaveValue("formation");
  const status = cleanup.locator("#playbookSanitizeStatus");
  await expect(status).toHaveText("3 focused plays for Formation");
  await cleanup.getByRole("checkbox", { name: "Only filtered plays" }).check();
  await expect(status).toHaveText("2 focused filtered plays for Formation");
  await expect(cleanup.locator(".pb-sanitize-input")).toHaveCount(2);
  await expect(cleanup.locator("#pbSanitizeInput-2")).toHaveCount(0);
  return cleanup;
}

const savedVocabulary = (page) => page.evaluate(async () => (await storageManager.getPlaybook())
  .map(({ id, play, formation }) => [id, play, formation]));
const expectedVocabulary = (targetById = {}) => vocabularyPlays.map(({ id, play, formation }) => [id, play, targetById[id] ?? formation]);

test("Data Health vocabulary merge confirms the reviewed rows and keeps Show All in the filtered workset", async ({ page }, info) => {
  const cleanup = await openVocabularyCleanup(page);
  const target = cleanup.getByLabel("Merge to", { exact: true });
  const apply = cleanup.getByRole("button", { name: "Apply Merge", exact: true });
  const showAll = cleanup.getByRole("button", { name: "Show All", exact: true });
  const confirm = report(page, "Apply Cleanup Merge");
  await target.selectOption("trips");
  await expect(cleanup.locator("#pbSanitizeMergePreview")).toHaveText("1 row will change.");
  await apply.press("Enter");
  await expect(confirm).toContainText("Update 1 row so Formation becomes trips?");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(apply).toBeFocused();
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary());
  expect(await page.evaluate(() => window.vocabularyWrites)).toBe(0);

  await target.selectOption("Trips");
  await apply.press("Enter");
  await expect(confirm).toContainText("Update 1 row so Formation becomes Trips?");
  await confirm.getByRole("button", { name: "Apply Merge", exact: true }).press("Enter");
  await expect(apply).toBeDisabled();
  await expect(showAll).toBeFocused();
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary({ "vocab-trips-variant": "Trips" }));
  await page.screenshot({ path: info.outputPath("vocabulary-merged.png"), animations: "disabled", scale: "css" });

  await showAll.press("Enter");
  await expect(cleanup.getByRole("checkbox", { name: "Only filtered plays" })).toBeChecked();
  await expect(cleanup.locator(".pb-sanitize-input")).toHaveCount(6);
  await expect(cleanup.locator("#pbSanitizeInput-2")).toHaveCount(0);
  await expect(cleanup.locator("#playbookSanitizeField")).toBeFocused();
  await cleanup.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(analytics(page)).toBeFocused();
  await expect(search(page)).toHaveValue("Audit Batch");
});

test("Data Health vocabulary stays focused while its merge is unsaved and Show All retries it", async ({ page }) => {
  const cleanup = await openVocabularyCleanup(page);
  await cleanup.getByLabel("Merge to", { exact: true }).selectOption("Trips");
  await page.evaluate(() => {
    window.vocabularySave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  await cleanup.getByRole("button", { name: "Apply Merge", exact: true }).press("Enter");
  await report(page, "Apply Cleanup Merge").getByRole("button", { name: "Apply Merge", exact: true }).press("Enter");
  const notice = cleanup.locator("#playbookSanitizeSaveNotice");
  await expect(notice).toContainText("Could not confirm");
  await expect(cleanup.getByRole("button", { name: "Download Review" })).toBeVisible();
  await expect(cleanup.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary());
  expect(await page.evaluate(() => ({ formation: plays[1].formation, unsaved: hasUnsavedPlaybookCleanup() })))
    .toEqual({ formation: "Trips", unsaved: true });

  const showAll = cleanup.getByRole("button", { name: "Show All", exact: true });
  await showAll.press("Enter");
  await expect(cleanup.locator("#playbookSanitizeStatus")).toHaveText("2 focused filtered plays for Formation");
  await expect(notice).toBeVisible();
  await expect(showAll).toBeFocused();
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary());
  await page.evaluate(() => { storageManager.setPlaybook = window.vocabularySave; });
  await showAll.press("Enter");
  await expect(showAll).toBeHidden();
  await expect(notice).toBeHidden();
  await expect(cleanup.locator(".pb-sanitize-input")).toHaveCount(6);
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary({ "vocab-trips-variant": "Trips" }));
});

test("Formation standardization applies the chosen target from the second group only", async ({ page }, info) => {
  const cleanup = await openVocabularyCleanup(page);
  await cleanup.getByRole("button", { name: "Show All", exact: true }).press("Enter");
  const groups = cleanup.locator(".pb-sanitize-standardize-row");
  await expect(groups).toHaveCount(3);
  const second = groups.nth(1);
  await expect(second).toContainText("Doubles");
  await second.getByLabel("Standard", { exact: true }).selectOption("doubles");
  const apply = second.getByRole("button", { name: "Apply", exact: true });
  const confirm = report(page, "Standardize Field");
  await apply.press("Enter");
  await expect(confirm).toContainText("Update 1 row so Formation becomes doubles?");
  await expect(confirm).toContainText("Changing: Doubles (1)");
  await page.screenshot({ path: info.outputPath("vocabulary-standardization-confirm.png"), animations: "disabled", scale: "css" });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(apply).toBeFocused();
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary());
  expect(await page.evaluate(() => window.vocabularyWrites)).toBe(0);
  await apply.press("Enter");
  await confirm.getByRole("button", { name: "Apply Standard", exact: true }).press("Enter");
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toContainText("Bunch");
  await expect(groups.last()).toContainText("Trips");
  expect(await savedVocabulary(page)).toEqual(expectedVocabulary({ "vocab-doubles": "doubles" }));
  await expect(cleanup.locator("#playbookSanitizeField")).toBeFocused();
});

test("Reports show known full counts, multi-value situation coverage, Vision slots, and no-result states", async ({ page }, info) => {
  const balance = await openReport(page, ...surfaces[0]);
  await expect(summary(balance, "Top Formation")).toContainText("Trips (67%)");
  await expect(summary(balance, "Top Concept")).toContainText("Power (67%)");
  await closeReport(page, balance);

  const situations = await openReport(page, ...surfaces[1]);
  const downMatrix = section(situations, "Down / Distance");
  await expect(downMatrix).toContainText("5 of 12 cells covered");
  await expect(downMatrix.locator("tbody tr").nth(2).locator("td strong")).toHaveText(["1", "0", "1"]);
  const zones = section(situations, "Field Zones");
  await expect(zones).toContainText("3 of 10 core zones covered");
  await expect(zones.locator(".pb-situation-zone").filter({ hasText: "Fringe" })).toContainText("1 play");
  await page.screenshot({ path: info.outputPath("situation-matrix-multiple-values.png"), animations: "disabled", scale: "css" });
  await closeReport(page, situations);

  const complements = await openReport(page, ...surfaces[3]);
  await expect(summary(complements, "Complements").locator("strong")).toHaveText("1");
  await expect(complements).toContainText("No matching answer in the playbook for Boot.");
  await expect(summary(complements, "Concept Gaps").locator("strong")).toHaveText("2");
  await expect(section(complements, "Gaps")).toContainText("Thin complement menu • 4 plays");
  await expect(section(complements, "Gaps")).toContainText("No complements • 2 plays");
  await closeReport(page, complements);

  const identity = await openReport(page, ...surfaces[4]);
  await expect(section(identity, "Four-Picture Mix")).toContainText("Wide Zone");
  await expect(section(identity, "Identity Staples")).toContainText(wide.play);
  await expect(summary(identity, "Install Ready")).toContainText("0%");
  await closeReport(page, identity);

  await page.locator('.app-header [data-action="toggleVisionMode"]:visible').first().press("Enter");
  const touches = await openReport(page, ...surfaces[2]);
  await expect(summary(touches, "Weighted Pts").locator("strong")).toHaveText("5");
  const diego = section(touches, "Top Player Table").getByRole("row").filter({ hasText: "Diego" });
  await expect(diego.getByRole("cell").nth(4)).toHaveText("1");
  const opportunity = section(touches, "Opportunity Summary").getByRole("button", { name: /Diego/ });
  await opportunity.press("Enter");
  await expect(opportunity).toHaveAttribute("aria-expanded", "true");
  const detail = section(touches, "Opportunity Summary").locator(".ta-detail:visible");
  await expect(detail).toContainText("KP1: 1");
  await expect(detail).toContainText("Run 1");
  await expect(detail).toContainText("Left 1");
  await page.screenshot({ path: info.outputPath("vision-touch-breakdown.png"), animations: "disabled", scale: "css" });
  await closeReport(page, touches);

  await search(page).fill("No such audit call");
  await expect(rows(page)).toHaveCount(0);
  for (const [action, title] of surfaces) {
    const dialog = await openReport(page, action, title);
    await expect(summary(dialog, "Current View")).toContainText("0 of 6 plays");
    await expect(dialog.locator(".pb-balance-guidance")).toContainText("No plays in this scope");
    await closeReport(page, dialog);
  }
});

test("An empty Playbook gives import guidance for each Analytics report", async ({ page }) => {
  await page.evaluate(async () => {
    plays = [];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not empty the disposable Playbook.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  });
  await expect(rows(page)).toHaveCount(0);
  for (const [action, title] of [["openPlaybookDataHealth", "Playbook Data Health"], ...surfaces]) {
    await selectReportAction(page, action);
    const toast = page.locator(".toast");
    await expect(toast).toHaveText("Import a playbook CSV first");
    await expect(report(page, title)).toBeHidden();
    await expect(analytics(page)).toBeFocused();
    await toast.evaluate((element) => element.remove());
  }
});

test("Classification Audit compares editor declarations, links and loaded placements without changing saved data", async ({ page }, info) => {
  await page.evaluate(async () => {
    const primary = { id: "audit-primary", play: "Audit Sweep", formation: "Ace", type: "Run", basePlay: "Sweep",
      preferredDown: "2", preferredSituation: "3rd Down", preferredDistance: "Short", constraint1: "Boot", constraint2: "Wrap", constraint3: "Sweep", oppositeId: "missing", playSubfamily: "Wide" };
    const good = { id: "audit-ok", play: "Audit Both", type: "Play Pass", preferredDown: "2,3", preferredDistance: "Short,Medium", playFamily: "One,Two" };
    plays = [primary, good, { id: "answer", type: "Pass", play: "Outside call", oneWord: "BOOT" },
      { id: "other", play: "Audit Sweep", formation: "Ace", type: "Pass", basePlay: "Sail" },
      { id: "manual", type: "Option", play: "Manual only" },
      ...Array.from({ length: 32 }, (_, i) => ({ id: "custom-" + i, play: "Legacy " + i, type: "Custom <b>type</b>" }))];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    populateFilters();
    filterPlays();
    storageManager.set(STORAGE_KEYS.CALL_SHEET, {
      "3rd-short-1-3": { left: [{ ...primary, preferredDown: "3" }, good, { ...plays[4], id: "retired" }] },
      "3rd-short-2down": { right: [plays[4]] },
    });
    callSheetNeedsInit = true;
  });
  await search(page).fill("Audit Sweep");
  await expect(rows(page)).toHaveCount(2);
  const snapshot = () => page.evaluate(async () => JSON.stringify([
    plays, await storageManager.getPlaybook(), filteredPlays, callSheet, storageManager.get(STORAGE_KEYS.CALL_SHEET),
    _gpLoadBoards(), script, wristbandCards,
  ]));
  const before = await snapshot();
  const audit = await openReport(page, "openPlaybookClassificationAudit", "Classification Audit");
  const entries = audit.locator(".pb-audit-row");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Play Type differs");
  await expect(entries.first()).toContainText("Situation “3rd Down” is separate from Down");
  await expect(entries.first()).toContainText("Base Play differs");
  await expect(entries.first()).toContainText("no Play Family");
  await expect(entries.first()).toContainText("matches only this call");
  await expect(entries.first()).toContainText("Wrap");
  await expect(entries.first()).not.toContainText("Boot");
  await expect(entries.first()).toContainText("target “missing”");
  await page.screenshot({ path: info.outputPath("classification.png"), animations: "disabled", scale: "css" });
  await audit.getByLabel("Audit scope").selectOption("all");
  await expect(entries).toHaveCount(30);
  await audit.getByRole("button", { name: "Show more plays" }).click();
  await expect(entries).toHaveCount(34);
  await expect(entries.last()).toContainText("Custom <b>type</b>");
  await audit.getByLabel("Finding category").selectOption("Call Sheet");
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("Editor down 2, distance Short");
  await expect(entries).toContainText("3rd and Short");
  await audit.getByLabel("Search audit").fill("absent");
  await expect(entries).toHaveCount(0);
  await closeReport(page, audit);
  await expect(search(page)).toHaveValue("Audit Sweep");
  expect(await snapshot()).toBe(before);
});

test("Classification Audit respects a loaded sheet, aliases and legitimate multiple labels", async ({ page }) => {
  await page.evaluate(() => {
    const play = { id: "multi", type: "Drop", formation: "Ace", play: "Flood", basePlay: "Sail",
      preferredDown: "2nd, 3rd", preferredSituation: "Third Down", preferredDistance: "Short, Long",
      playFamily: "Boot, Move", playSubfamily: "Outside", series: "One, Two", canPlayId: "answer" };
    plays = [play, { ...play, id: "answer", type: "Pass", canPlayId: "" }];
    invalidatePlaybookRuntimeIndex();
    filteredPlays = plays.slice();
    callSheetNeedsInit = false;
    callSheet["3rd-long"] = { left: [play] };
    callSheet["3rd-short-1-3"] = { right: [play] };
    callSheet["3rd-short-2down"] = { left: [play] };
  });
  const audit = await openReport(page, "openPlaybookClassificationAudit", "Classification Audit");
  await expect(audit).toContainText("Loaded Call Sheet");
  await expect(audit).toContainText("2 plays checked · 0 to review");
  await closeReport(page, audit);
});

test("Data Health opens all bucket gaps and refreshes the filtered audit after an editor save", async ({ page }) => {
  await page.evaluate(async () => {
    plays = [
      { id: "gap", type: "Legacy", formation: "Ace", personnel: "11", play: "Review Me", basePlay: "Power" },
      { id: "valid", type: "Option", formation: "Ace", personnel: "11", play: "Keep Me", basePlay: "Read" },
      { id: "third", type: "Pass", formation: "Ace", play: "Manual call", preferredDown: "2" },
    ];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    populateFilters();
    filterPlays();
    const board = _gpCreateEmptyBoard();
    board.customBoxes = [{ id: "third", label: "Money down" }];
    board.boxMeta.third = { criteria: { down: ["3"] } };
    board.assignments.third = [{ ...plays[2], preferredDown: "3" }];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
  });
  const saved = () => page.evaluate(async () => ({ board: _gpLoadBoards(), plays: await storageManager.getPlaybook() }));
  const before = await saved();
  await search(page).fill("Keep Me");
  await expect(rows(page)).toHaveCount(1);
  const health = await openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  await health.getByRole("button", { name: "Game Plan (2)" }).click();
  const audit = report(page, "Classification Audit");
  await expect(audit.getByLabel("Audit scope")).toHaveValue("all");
  await expect(audit).toContainText("Money down");
  await expect(audit).toContainText("Holding");
  const category = audit.getByLabel("Finding category");
  await category.selectOption("Aliases");
  await expect(audit).toContainText("“Option” is read as “Run Option”");
  await category.selectOption("Missing");
  await expect(audit.locator(".pb-audit-row")).toHaveCount(3);
  await category.selectOption("Game Plan");
  await audit.getByLabel("Search audit").fill("Review Me");
  const edit = audit.getByRole("button", { name: "Edit Play", exact: true });
  await edit.click();
  const editor = report(page, "Edit Play");
  await expect(editor.locator("#pe-play")).toHaveValue("Review Me");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(edit).toBeFocused();
  expect(await saved()).toEqual(before);
  await edit.click();
  await editor.locator("#pe-type").selectOption("Run");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(category).toHaveValue("Game Plan");
  await expect(audit.getByLabel("Search audit")).toHaveValue("Review Me");
  await expect(audit.locator(".pb-audit-row")).toHaveCount(0);
  await audit.getByRole("button", { name: "Done" }).click();
  await expect(health.getByRole("button", { name: "Game Plan (1)" })).toBeVisible();
  await closeReport(page, health);
  await expect(search(page)).toHaveValue("Keep Me");
  const after = await saved();
  expect(after.board).toEqual(before.board);
  expect(after.plays[0]).toMatchObject({ id: "gap", type: "Run" });
  expect(after.plays.slice(1)).toEqual(before.plays.slice(1));
});

test("An outdated audit row cannot open a replacement play at the same index", async ({ page }) => {
  const audit = await openReport(page, "openPlaybookClassificationAudit", "Classification Audit");
  await audit.getByLabel("Finding category").selectOption("Missing");
  const finding = audit.locator(".pb-audit-row");
  await expect(finding).toContainText("Audit Only Missing");
  await page.evaluate(() => {
    plays[plays.length - 1] = { id: "new", play: "Replacement", type: "Pass" };
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });
  await finding.getByRole("button", { name: "Edit Play" }).click();
  await expect(finding).toContainText("Replacement");
  await expect(report(page, "Edit Play")).toBeHidden();
  await closeReport(page, audit);
});

test("Exact call comparisons distinguish motion, tags and protection but ignore coaching preferences", async ({ page }) => {
  await openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  expect(await page.evaluate(() => {
    const base = { formation: "Rex", play: "Glitch", type: "Run", personnel: "11" };
    const rows = [base, { ...base, preferredDown: "3", notes: "Review" },
      { ...base, motion: "Orbit" }, { ...base, playTag1: "Orbit" }, { ...base, protection: "Max" }];
    return [_pbHealthExactKey, callSheetCountKey].map((key) => new Set(rows.map((row) => key(row))).size);
  })).toEqual([4, 4]);
});

test("Saved Calls checks editor changes across documents without rewriting placements", async ({ page }) => {
  await page.evaluate(() => {
    const live = plays[0];
    live.preShifts = ["Zip"];
    live.personnelVariants = [{ id: "big", personnel: "12", overrides: { formation: "Heavy" } }];
    const old = { ...live, formation: "Rex", preShifts: ["Hag", "Zip"] };
    const rep = { ...createScriptPlayFromPlaybook(old), scriptPreShift: "Hag", notes: "Keep" };
    const other = { ...live, id: "deleted-source" };
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
      { id: "a", name: "Tuesday <em>test</em>", plays: [{ isSeparator: true }, rep, { ...live, notes: "Local", scriptPreShift: " ZIP " }] },
      { id: "b", name: "Deleted", deletedAt: "2026-01-01", plays: [rep] },
    ]);
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      id: "w", title: "Friday", cards: [{ data: [old, old, live] }],
      cellStyles: { "0-0": { personnelVariantId: "big" }, "0-1": { playPreShift: "Hag", personnelVariantId: "gone" },
        "0-2": { preShift: "Manual" } },
    }]);
    callSheetNeedsInit = false;
    callSheet = { scout: { left: [{ _blank: true }, { ...live, cellPreShift: "HAG" }], right: [{ _divider: true }] } };
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, {
      Away: { assignments: { scout: [other, { ...live, personnel: "10" }] } },
      Home: { assignments: { scout: [{ ...live, personnelVariantId: "gone" }] } },
    });
  });
  const health = await openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  const panel = section(health, "Saved Calls");
  const snapshot = () => page.evaluate(() => JSON.stringify([plays, callSheet, ...[
    STORAGE_KEYS.SAVED_SCRIPTS, STORAGE_KEYS.SAVED_WRISTBANDS, STORAGE_KEYS.GAME_PLAN_BOARDS,
  ].map((key) => storageManager.get(key))]));
  const before = await snapshot();
  const check = panel.getByRole("button", { name: "Check saved calls" });
  await check.click();
  await expect(panel.getByRole("status")).toHaveText("6 of 9 placements to review.");
  await expect(panel.locator("details")).toHaveCount(5);
  await expect(panel.locator("em")).toHaveCount(0);
  for (const summary of await panel.locator("summary").all()) await summary.click();
  await expect(panel).toContainText("Row 2 · HAG →");
  await expect(panel).toContainText("Rex → Trips");
  await expect(panel).toContainText("Personnel package unavailable · gone");
  await expect(panel).toContainText("Pre-Shift “HAG” removed");
  await expect(panel).toContainText("No unique Playbook match");
  await expect(panel).toContainText("10 → 11");
  await check.click();
  expect(await snapshot()).toBe(before);
});

test("Saved Calls reports incomplete reads and never guesses an ambiguous legacy source", async ({ page }) => {
  const health = await openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  const panel = section(health, "Saved Calls");
  await page.evaluate(() => {
    const legacy = { ...plays[0] };
    delete legacy.id;
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [
      { title: "Unreadable" },
      { title: "Good", cards: [{ data: [legacy, { ...plays[0], seasonMediaIsolated: true, mediaId: plays[0].id }] }] },
    ]);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole("button", { name: "Check saved calls" }).click();
  await expect(panel.getByRole("status")).toContainText("Incomplete check");
  await expect(panel.getByRole("status")).toContainText("Unreadable");
  await panel.locator("summary").filter({ hasText: "Good" }).click();
  await expect(panel.getByText("No unique Playbook match", { exact: true })).toHaveCount(2);
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
