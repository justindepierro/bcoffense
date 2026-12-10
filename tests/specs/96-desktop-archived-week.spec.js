const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, timezoneId: "America/New_York" });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable local Game Week.");

const opponent = "Archive Owls";
const archiveWeek = "Week 7";
const rematchWeek = "Week 11 Rematch";
const archivedAt = "2026-12-03T17:00:00.000Z";
const oldNotes = "Protect the edge.\nCheck <Mike> before motion.";
const rematchNotes = "Rematch changes with a new pressure check.";
const archived = {
  script: { title: "Thursday install archive", date: "2026-10-08", calls: ["Archive Cobra <Read> & Roll", "Archive Script Sweep"] },
  wristband: { title: "Archive Wristband", calls: ["Archive Wristband Toss", "Archive Wristband Screen", "Archive Wristband Boot"] },
  callsheet: { title: "Archive Call Sheet", calls: ["Archive Sheet Power", "Archive Sheet Reverse"] },
  gameplan: { title: "Archive Board", calls: ["Archive Board Open", "Archive Board Follow", "Archive Board Red", "Archive Board Alert"] },
};
const live = {
  script: { title: "Rematch Friday install", date: "2026-11-06", calls: ["Rematch Script Switch"] },
  wristband: { title: "Rematch Wristband", calls: ["Rematch Wristband Fly"] },
  callsheet: { title: "Rematch Call Sheet", calls: ["Rematch Sheet Sprint"] },
  gameplan: { title: "Rematch Board", calls: ["Rematch Board Split"] },
};
const artifacts = [
  ["script", /Script Calls/, "Archived Practice Script"],
  ["wristband", /Wristband/, "Archived Wristband"],
  ["callsheet", /Sheet Calls/, "Archived Call Sheet"],
  ["gameplan", /Board Calls/, "Archived Game Plan"],
];

const dashboard = (page) => page.locator("#dashboard");
const week = (page) => dashboard(page).locator("#dashWeekLabel");
const notes = (page) => dashboard(page).locator("#dashNotesArea");
const banner = (page) => dashboard(page).locator("#dashArchivedGameWeek");
const button = (page, name) => dashboard(page).getByRole("button", { name, exact: true });
const metric = (page, label) => dashboard(page).locator(".dash-command-metrics").getByRole("button", { name: label });

async function openDashboard(page) {
  await page.getByRole("button", { name: "More tools", exact: true }).press("Enter");
  await page.getByRole("menuitem", { name: "Dashboard", exact: true }).press("Enter");
  await expect(dashboard(page)).toHaveClass(/\bactive\b/);
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Desktop archive covers persistent app UI.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.fulfill({ body: "", contentType: "text/css" }));
  await page.clock.setFixedTime(new Date(archivedAt));
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.evaluate(({ opponent, archiveWeek, rematchWeek }) => {
    const opts = { skipCloudAutoPush: true };
    const opponents = [
      { id: "archive-owls", name: opponent, plays: [] },
      { id: "archive-hawks", name: "Archive Hawks", plays: [] },
    ];
    tendenciesOpponents = opponents;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents, opts);
    storageManager.set(STORAGE_KEYS.SCHEDULE, [
      { id: "rematch-date", opponent, week: rematchWeek, date: "2026-11-06", location: "Away" },
      { id: "archive-date", opponent, week: archiveWeek, date: "2026-10-09", location: "Home" },
    ], opts);
    setGameWeek(0, archiveWeek);
  }, { opponent, archiveWeek, rematchWeek });
});

async function installWorkingSet(page, fixture, isArchive) {
  await page.evaluate(({ fixture, isArchive }) => {
    const prefix = isArchive ? "archive" : "rematch";
    const opts = { skipCloudAutoPush: true };
    const makePlays = (entry, id) => entry.calls.map((play, index) => ({
      id: `${prefix}-${id}-${index}`, formation: "Trips", play, type: "Run", personnel: "11",
    }));

    const scriptPlays = makePlays(fixture.script, "script");
    script = [
      { id: `${prefix}-period-1`, isSeparator: true, label: isArchive ? "Archive Team period" : "Rematch Team period", minutes: 8 },
      scriptPlays[0],
      ...(isArchive ? [{ id: "archive-period-2", isSeparator: true, label: "Archive Group period", minutes: 5 }, scriptPlays[1]] : []),
    ];
    document.getElementById("scriptName").value = fixture.script.title;
    document.getElementById("scriptDate").value = fixture.script.date;
    requestRenderScript();

    wbPlayerCardMode = false;
    wbClassicColumns = 2;
    wbNumberStyle = "numeric";
    const cells = createEmptyWristbandCardData();
    const positions = isArchive ? [0, 4, 9] : [0];
    makePlays(fixture.wristband, "band").forEach((play, index) => { cells[positions[index]] = play; });
    currentCardIndex = 0;
    wristbandCards = [{ id: `${prefix}-card`, name: fixture.wristband.title, data: cells }];
    refreshWristbandEditorView();

    const sheetPlays = makePlays(fixture.callsheet, "sheet");
    callSheet = {
      "2nd-medium": { left: [sheetPlays[0], ...(isArchive ? [{ _divider: true, label: "Archive Divider" }, { _blank: true }] : [])], right: [] },
      openers: { left: [], right: isArchive ? [sheetPlays[1]] : [] },
    };
    callSheetSettings.activeSavedCallSheetName = fixture.callsheet.title;
    storageManager.set(STORAGE_KEYS.CALL_SHEET, callSheet, opts);
    renderCallSheet();

    const gamePlanPlays = makePlays(fixture.gameplan, "board");
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = fixture.gameplan.title;
    const labels = isArchive ? ["Archive Red Zone", "Archive Openers"] : ["Rematch Openers"];
    board.customBoxes = labels.map((label, index) => ({ id: `${prefix}-bucket-${index}`, label }));
    board.boxOrder = board.customBoxes.map((box) => box.id);
    board.boxOrder.forEach((id, index) => {
      board.assignments[id] = isArchive ? gamePlanPlays.slice(index * 2, index * 2 + 2) : gamePlanPlays;
    });
    const opponent = getGameWeek().opponentName;
    _gpSaveBoards({ ..._gpLoadBoards(), [opponent]: board }, opts);

    if (!isArchive) {
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
        id: "saved-rematch-script", name: "Independent saved practice", date: "2026-11-05",
        plays: [{ ...scriptPlays[0], play: "Named practice must stay independent" }],
      }], opts);
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
        ...buildWristbandSaveRecord("Independent saved wristband", { id: "saved-rematch-band" }),
        cards: [{ ...wristbandCards[0], data: [{ ...cells[0], play: "Named wristband must stay independent" }] }],
      }], opts);
      storageManager.set(STORAGE_KEYS.CALLSHEET_SNAPSHOTS, [{
        id: "saved-rematch-sheet", name: "Independent saved Call Sheet", savedAt: new Date().toISOString(),
        data: { "2nd-medium": { left: [{ ...sheetPlays[0], play: "Named Call Sheet must stay independent" }], right: [] } },
      }], opts);
      storageManager.set(STORAGE_KEYS.GAME_PLAN_SNAPSHOTS, {
        [opponent]: [{ id: "saved-rematch-board", name: "Independent saved board", board: { ...board, sheetTitle: "Named board must stay independent" } }],
      }, opts);
    }
    requestRenderDashboard();
  }, { fixture, isArchive });
}

async function readNamedRecords(page) {
  return page.evaluate(() => Object.fromEntries([
    "SAVED_SCRIPTS", "SAVED_WRISTBANDS", "CALLSHEET_SNAPSHOTS", "GAME_PLAN_SNAPSHOTS",
    "CALL_SHEET", "GAME_PLAN_BOARDS", "PUBLISH_ACTIVITY_LOG", "PLAYER_PUBLISH_STATUS",
  ].map((key) => [key, storageManager.get(STORAGE_KEYS[key], null)])));
}

async function readOpenCalls(page) {
  return page.evaluate(() => {
    const calls = (entries) => entries.filter((entry) => entry?.play).map((entry) => entry.play);
    return {
      script: calls(script),
      wristband: calls(wristbandCards.flatMap((card) => card.data)),
      callsheet: calls(Object.values(callSheet).flatMap((bucket) => [...bucket.left, ...bucket.right])),
      gameplan: calls(Object.values(_gpLoadBoards()[getGameWeek().opponentName].assignments).flat()),
    };
  });
}

async function restoreArchive(page, label) {
  await button(page, "Archives").press("Enter");
  const archive = page.getByRole("dialog", { name: "Game Week Archive", exact: true });
  await archive.getByRole("button", { name: new RegExp(`${opponent} — ${label}`) }).press("Enter");
  await page.getByRole("dialog", { name: "Restore Game Week", exact: true })
    .getByRole("button", { name: "Restore", exact: true }).press("Enter");
  await expect(week(page)).toHaveValue(label);
  await expect(banner(page)).toBeVisible();
}

async function assertArchivedArtifacts(page, testInfo, takeScreenshot) {
  for (const [tab, label, dialogName] of artifacts) {
    const launch = metric(page, label);
    await expect(launch.locator("strong")).toHaveText(String(archived[tab].calls.length));
    await launch.press("Enter");
    const preview = page.getByRole("dialog", { name: dialogName, exact: true });
    const close = preview.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeFocused();
    await expect(dashboard(page)).toHaveClass(/\bactive\b/);
    await expect(preview.locator(".dash-archive-calls > li")).toHaveCount(archived[tab].calls.length);
    for (const call of archived[tab].calls) await expect(preview).toContainText(call);
    for (const call of live[tab].calls) await expect(preview).not.toContainText(call);
    await expect(preview).not.toContainText("must stay independent");
    if (tab === "script") {
      await expect(preview).toContainText(archived.script.title);
      await expect(preview).toContainText("Archive Team period");
      await expect(preview).toContainText("Archive Group period");
    }
    if (tab === "wristband") {
      await expect(preview.locator(".dash-archive-call-number")).toHaveText(["#11", "#15", "#20"]);
    }
    if (tab === "callsheet") await expect(preview).toContainText(archived.callsheet.title);
    if (tab === "gameplan") {
      await expect(preview).toContainText(archived.gameplan.title);
      await expect(preview).toContainText("Archive Red Zone");
      await expect(preview).toContainText("Archive Openers");
    }
    if (takeScreenshot) {
      await page.screenshot({ path: testInfo.outputPath(`archived-${tab}.png`), animations: "disabled", scale: "css" });
    }
    if (tab === "gameplan") await close.press("Enter");
    else await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(launch).toBeFocused();
  }
}

test("a same-opponent rematch preserves exact archived work and newer live artifacts", async ({ page }, testInfo) => {
  const publication = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && /(?:workspace\/revision|player\/release|publish)/.test(new URL(request.url()).pathname)) {
      publication.push(request.url());
    }
  });
  await installWorkingSet(page, archived, true);
  await goToTab(page, "script");
  await openDashboard(page);
  await expect(dashboard(page).locator(".dash-command-meta")).toContainText("2026-10-09");
  await notes(page).fill(oldNotes);
  await expect.poll(() => page.evaluate(() => getGameWeek().notes)).toBe(oldNotes);
  await button(page, "Archive Week").press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Game week archived.");

  await page.clock.setFixedTime(new Date("2026-12-10T17:00:00.000Z"));
  await button(page, "Duplicate Week").press("Enter");
  const duplicate = page.getByRole("dialog", { name: "Duplicate Game Week", exact: true });
  await duplicate.getByRole("textbox").fill(rematchWeek);
  await duplicate.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(week(page)).toHaveValue(rematchWeek);
  await expect(dashboard(page).locator(".dash-command-meta")).toContainText("2026-11-06");
  await installWorkingSet(page, live, false);
  await notes(page).fill(rematchNotes);
  await expect.poll(() => page.evaluate(() => getGameWeek().notes)).toBe(rematchNotes);
  await page.evaluate(() => {
    const reordered = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES).reverse();
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, reordered, { skipCloudAutoPush: true });
    tendenciesOpponents = reordered;
    const changed = getSchedule().map((game) => game.id === "archive-date"
      ? { ...game, date: "2026-10-10", location: "Moved after archiving" }
      : game);
    storageManager.set(STORAGE_KEYS.SCHEDULE, changed, { skipCloudAutoPush: true });
  });
  const liveCalls = await readOpenCalls(page);
  const liveWeek = await page.evaluate(() => getGameWeek());
  const library = await readNamedRecords(page);
  expect(liveCalls).toEqual(Object.fromEntries(artifacts.map(([tab]) => [tab, live[tab].calls])));

  await restoreArchive(page, archiveWeek);
  await expect(banner(page)).toContainText("Archived week");
  await expect(button(page, "Archive Week")).toBeHidden();
  await expect(button(page, "Duplicate Week")).toBeHidden();
  await expect(banner(page).locator("time")).toHaveAttribute("datetime", archivedAt);
  await expect(dashboard(page).locator(".dash-command-meta")).toContainText("2026-10-09");
  await expect(dashboard(page).locator(".dash-command-meta")).toContainText("Home");
  await expect(dashboard(page).locator(".dash-command-meta")).not.toContainText("Moved after archiving");
  await expect(notes(page)).toHaveValue(oldNotes);
  await expect(week(page)).toHaveJSProperty("readOnly", true);
  await expect(notes(page)).toHaveJSProperty("readOnly", true);
  await expect(page.locator("#gwBarOpponent")).toHaveText(opponent);
  await dashboard(page).locator("#dashArchiveResumeWeek").press("Enter");
  const resumed = page.getByRole("dialog", { name: "Archived Practice Script", exact: true });
  await expect(resumed).toContainText(archived.script.calls[0]);
  await page.keyboard.press("Escape");
  await expect(resumed).toBeHidden();
  await assertArchivedArtifacts(page, testInfo, false);
  expect(await readOpenCalls(page)).toEqual(liveCalls);
  expect(await page.evaluate(() => getGameWeek())).toEqual(liveWeek);
  expect(await readNamedRecords(page)).toEqual(library);

  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await expect(week(page)).toHaveValue(archiveWeek);
  await expect(notes(page)).toHaveValue(oldNotes);
  await expect(banner(page).locator("time")).toHaveAttribute("datetime", archivedAt);
  await expect(dashboard(page).locator(".dash-command-meta")).toContainText("2026-10-09");
  await assertArchivedArtifacts(page, testInfo, true);
  expect(await page.evaluate(() => getGameWeek())).toEqual(liveWeek);
  expect(await readNamedRecords(page)).toEqual(library);
  const archives = await page.evaluate(async () => {
    const key = STORAGE_KEYS.GAME_WEEK_LOCAL_ARCHIVE;
    const backup = await storageManager.getAllData();
    return {
      local: JSON.stringify(storageManager.get(key)),
      backup: JSON.stringify(backup),
      workspace: JSON.stringify(await buildCanonicalTeamWorkspace(backup)),
    };
  });
  expect(archives.local).toContain(archived.wristband.calls[0]);
  for (const exported of [archives.backup, archives.workspace]) {
    expect(exported).not.toContain("gameWeekLocalArchive");
    expect(exported).not.toContain(archived.wristband.calls[0]);
  }

  await banner(page).getByRole("button", { name: "Show current work", exact: true }).press("Enter");
  await expect(banner(page)).toBeHidden();
  await expect(button(page, "Archives")).toBeFocused();
  await expect(button(page, "Archive Week")).toBeVisible();
  await expect(button(page, "Duplicate Week")).toBeVisible();
  await expect(week(page)).toHaveValue(rematchWeek);
  await expect(notes(page)).toHaveValue(rematchNotes);
  await expect(dashboard(page).locator(".dash-command-meta")).toContainText("2026-11-06");
  await metric(page, /Board Calls/).press("Enter");
  await expect(page.locator("#gameplan.active .gp-cmd-title")).toHaveText(live.gameplan.title);
  await expect(page.locator("#gameplan.active")).toContainText(live.gameplan.calls[0]);
  expect(await readNamedRecords(page)).toEqual(library);
  expect(publication).toEqual([]);
});

test("a legacy week without a local archive shows missing artifacts instead of current work", async ({ page }, testInfo) => {
  await installWorkingSet(page, live, false);
  await page.evaluate(({ opponent, date }) => {
    storageManager.set(STORAGE_KEYS.GAME_WEEK_ARCHIVE, [{
      opponentId: "archive-owls", opponentIndex: 0, opponentName: opponent, weekLabel: "Legacy Week",
      archivedAt: date, notes: "Legacy notes remain readable.",
    }], { skipCloudAutoPush: true });
  }, { opponent, date: "2026-09-15T17:00:00.000Z" });
  await openDashboard(page);
  await restoreArchive(page, "Legacy Week");
  await expect(notes(page)).toHaveValue("Legacy notes remain readable.");
  for (const [tab, label, dialogName] of artifacts) {
    const launch = metric(page, label);
    await expect(launch.locator("strong")).toHaveText("—");
    await launch.press("Enter");
    const preview = page.getByRole("dialog", { name: dialogName, exact: true });
    await expect(preview).toContainText(/This archive has no saved .* copy on this device\./);
    await expect(preview).not.toContainText(live[tab].calls[0]);
    if (tab === "script") await page.screenshot({ path: testInfo.outputPath("legacy-missing-archive.png"), scale: "css" });
    await preview.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(preview).toBeHidden();
    await expect(launch).toBeFocused();
  }
  expect(await readOpenCalls(page)).toEqual(Object.fromEntries(artifacts.map(([tab]) => [tab, live[tab].calls])));
});
