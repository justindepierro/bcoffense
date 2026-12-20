const { readFile } = require("node:fs/promises");
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const buck = "Audit Buck Sweep";
const boot = "Audit Buck Boot";
const counter = "Audit Counter GT";
const drop = 'Audit "Flood", Drop';
const rpo = "Audit RPO";
const mesh = "Audit Shallow Mesh";
const sample = [
  { id: "ob-audit-buck-ace", play: buck, basePlay: "Buck Family", formation: "Ace Bunch", personnel: "11", type: "Run", motion: "Jet", constraint1: "Counter GT", constraint2: "Missing Trap", deadVs: "Odd Front", keyPlayer1: "RB", keyPlayerName1: "Taylor", hitChart1: "C Gap", playTag1: "Strong", notes: "Use the boundary." },
  { id: "ob-audit-buck-trips", play: buck, basePlay: "Buck Family", formation: "Trips Close", personnel: "12", type: "Run", motion: "Orbit", hitChart1: "C Gap", notes: "Use the boundary." },
  { id: "ob-audit-boot", play: boot, basePlay: "Buck Family", formation: "Pro Slot", personnel: "11", type: "Play Pass" },
  { id: "ob-audit-counter", play: counter, basePlay: "Counter GT", formation: "Wing", personnel: "22", type: "run option" },
  { id: "ob-audit-flood", play: drop, basePlay: "Flood", formation: "Bunch Wide", personnel: "10", type: "Drop" },
  { id: "ob-audit-rpo", play: rpo, basePlay: "Slant Read", formation: "Doubles", personnel: "10", type: "RPO" },
  { id: "ob-audit-mesh", play: mesh, basePlay: "Mesh", formation: "Trips Open", personnel: "11", type: "Pass" },
];

function builder(page) {
  return page.getByRole("tabpanel", { name: "Offense Builder" });
}

function playButton(page, name) {
  return builder(page).getByRole("button", { name: `Open details for ${name}`, exact: true });
}

function list(page) {
  return page.locator("#obPlayList");
}

function detail(page) {
  return page.locator("#obDetailPanel");
}

async function expectVisiblePlays(page, names) {
  await expect(list(page).locator(".ob-card-name")).toHaveText(names);
}

function rating(root, name, stars) {
  return root.getByRole("button", { name: `Set ${name} rating to ${stars} star${stars === 1 ? "" : "s"}`, exact: true });
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop workbench.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async (rows) => {
    plays = rows;
    filteredPlays = rows.slice();
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not save the audit playbook.");
    storageManager.set(STORAGE_KEYS.OB_PLAY_RATINGS, { "Audit Buck Sweep": 4, "Audit Shallow Mesh": 3, "Retired Audit Call": 5 });
    saveInstallationData({ installed: { play: ["Audit Buck Sweep"] }, order: {} });
  }, sample);
  await goToTab(page, "offensebuilder");
});

test("Offense Builder combines search, type aliases, and Rated Only", async ({ page }, testInfo) => {
  const search = builder(page).getByPlaceholder("Search plays, concepts, formations...");
  const type = builder(page).getByRole("combobox");
  const rated = builder(page).getByRole("checkbox", { name: "Rated only" });
  const all = [buck, mesh, drop, boot, counter, rpo];

  await expectVisiblePlays(page, all);
  await search.fill("SWEEP");
  await expectVisiblePlays(page, [buck]);
  await search.fill("buck family");
  await expectVisiblePlays(page, [buck, boot]);
  await search.fill("TRIPS CLOSE");
  await expectVisiblePlays(page, [buck]);
  await search.fill("  Pro Slot  ");
  await expectVisiblePlays(page, [boot]);
  await expect(search).toBeFocused();

  await search.fill("not a call");
  await expect(list(page).getByText("No plays match your filters")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expectVisiblePlays(page, all);

  await search.press("X");
  await search.press("Escape");
  await page.waitForTimeout(170);
  await expect(search).toHaveValue("");
  await expectVisiblePlays(page, all);

  await type.selectOption("run");
  await expectVisiblePlays(page, [buck, counter, rpo]);
  await type.selectOption("pass");
  await expectVisiblePlays(page, [mesh, drop, boot, rpo]);
  await search.fill("Flood");
  await expectVisiblePlays(page, [drop]);
  await rated.check();
  await expect(list(page).getByText("No plays match your filters")).toBeVisible();
  await search.clear();
  await expectVisiblePlays(page, [mesh]);
  await rated.uncheck();
  await expectVisiblePlays(page, [mesh, drop, boot, rpo]);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("offense-builder-filters.png"), animations: "disabled", scale: "css" });
});

test("Offense Builder keeps keyboard focus and persists successful rating changes", async ({ page }, testInfo) => {
  await playButton(page, buck).press("Enter");
  await expect(playButton(page, buck)).toBeFocused();
  await expect(playButton(page, buck)).toHaveAttribute("aria-current", "true");
  await expect(detail(page).getByRole("heading", { name: buck })).toBeVisible();
  await expect(detail(page)).toContainText("2 variations");
  await expect(detail(page)).toContainText("2 formations");
  await expect(detail(page)).toContainText("Odd Front");
  await expect(detail(page)).toContainText("Taylor");
  await expect(detail(page)).toContainText("C Gap (2)");
  await expect(detail(page).getByText("Use the boundary.", { exact: true })).toHaveCount(1);
  await expect(detail(page).locator(".ob-play-installed")).toHaveCount(0);
  await expect(detail(page).getByRole("table").getByRole("row")).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("offense-builder-detail.png"), animations: "disabled", scale: "css" });

  await detail(page).getByRole("button", { name: "Open answer Counter GT · Audit Counter GT" }).press("Enter");
  const counterTitle = detail(page).getByRole("heading", { name: counter });
  await expect(counterTitle).toBeFocused();
  await playButton(page, buck).click();
  await detail(page).getByRole("button", { name: `Open related play ${boot}` }).click();
  await expect(detail(page).getByRole("heading", { name: boot })).toBeFocused();

  await rating(list(page), boot, 5).press("Space");
  await expect(rating(list(page), boot, 5)).toBeFocused();
  await expect(rating(list(page), boot, 5)).toHaveAttribute("aria-pressed", "true");
  await expect(rating(detail(page), boot, 5)).toHaveAttribute("aria-pressed", "true");
  await expect(list(page).locator(".ob-card-name").first()).toHaveText(boot);
  await rating(detail(page), boot, 2).press("Enter");
  await expect(rating(detail(page), boot, 2)).toBeFocused();

  await page.evaluate(() => {
    const save = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS.OB_PLAY_RATINGS) {
        storageManager.set = save;
        return false;
      }
      return save.call(this, key, ...args);
    };
  });
  await rating(detail(page), boot, 3).press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Error saving rating");
  await expect(rating(detail(page), boot, 3)).toBeFocused();
  await expect(rating(detail(page), boot, 2)).toHaveAttribute("aria-pressed", "true");

  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "offensebuilder");
  await expect(page.locator("#obStatRated")).toHaveText("3");
  await expect(rating(list(page), boot, 2)).toHaveAttribute("aria-pressed", "true");
  await builder(page).getByRole("checkbox", { name: "Rated only" }).check();
  await expectVisiblePlays(page, [buck, mesh, boot]);
  await list(page).getByRole("button", { name: `Clear rating for ${boot}`, exact: true }).press("Enter");
  await expectVisiblePlays(page, [buck, mesh]);
  await expect(builder(page).getByRole("checkbox", { name: "Rated only" })).toBeFocused();
  await expect(page.locator("#obStatRated")).toHaveText("2");
});

test("Offense Builder recommendations and CSV describe the current playbook", async ({ page }, testInfo) => {
  const recs = builder(page).locator(".ob-recs");
  await expect(page.locator("#obStatTotal")).toHaveText("6");
  await expect(page.locator("#obStatRated")).toHaveText("2");
  await expect(page.locator("#obStatGaps")).toHaveText("1");
  await expect(recs.locator(".ob-rec-msg").first()).toHaveText('Constraint "Missing Trap" has no matching answer in the playbook');
  await expect(recs).toContainText('"Buck Family" is dead vs Odd Front');
  await expect(recs).toContainText('"Audit Buck Sweep" depends on one player at RB: Taylor');
  await expect(recs).not.toContainText("skew heavily");

  await list(page).getByRole("button", { name: `Clear rating for ${mesh}`, exact: true }).click();
  await expect(recs).toContainText("skew heavily run (100%)");
  await rating(list(page), drop, 5).click();
  await expect(recs).not.toContainText("skew heavily");
  await expect(recs).toContainText("is rated 5 stars but only runs from 1 formation");
  await recs.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("offense-builder-recommendations.png"), animations: "disabled", scale: "css" });

  await builder(page).getByRole("combobox").selectOption("pass");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    builder(page).locator('button[data-action="exportOffenseBuilderCSV"]').click(),
  ]);
  expect(download.suggestedFilename()).toBe("offense_builder.csv");
  const [header, ...rows] = (await readFile(await download.path(), "utf8")).trim().split(/\r?\n/);
  expect(header).toBe("Play,Rating,Types,Formations,Personnel,Constraints,Dead Vs");
  expect(rows).toHaveLength(6);
  expect(rows).toContain('"Audit ""Flood"", Drop",5,"Drop","Bunch Wide","10","",""');
  expect(rows).toContain('"Audit Buck Sweep",4,"Run","Ace Bunch; Trips Close","11; 12","Counter GT; Missing Trap","Odd Front"');
  expect(rows.some((row) => row.includes("Retired Audit Call"))).toBe(false);
});

test("Offense Builder keeps both work panes reachable on a short desktop", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  await playButton(page, buck).click();
  const bounds = await builder(page).evaluate((panel) => {
    const library = panel.querySelector("#obPlayList");
    const sidebar = panel.querySelector("#obSidebar");
    return {
      panelBottom: panel.getBoundingClientRect().bottom,
      libraryBottom: library.getBoundingClientRect().bottom,
      sidebarBottom: sidebar.getBoundingClientRect().bottom,
    };
  });
  expect(bounds.libraryBottom).toBeLessThanOrEqual(bounds.panelBottom);
  expect(bounds.sidebarBottom).toBeLessThanOrEqual(bounds.panelBottom);

  const scrolled = await builder(page).evaluate((panel) => {
    const library = panel.querySelector("#obPlayList");
    const sidebar = panel.querySelector("#obSidebar");
    library.scrollTop = 90;
    sidebar.scrollTop = 120;
    return { library: library.scrollTop, sidebar: sidebar.scrollTop, panel: panel.scrollTop };
  });
  expect(scrolled.library).toBeGreaterThan(0);
  expect(scrolled.sidebar).toBeGreaterThan(0);
  expect(scrolled.panel).toBe(0);
  await expect(builder(page).getByRole("combobox", { name: "Play type" })).toBeInViewport();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("offense-builder-short-desktop.png"), animations: "disabled", scale: "css" });
});

test("Offense Builder lists each exact named answer and flags self-only references", async ({ page }) => {
  const result = await page.evaluate(() => {
    plays = [
      { id: "a", play: "Power", constraint1: "Power", constraint2: "Boot", constraint3: "  BOOT " },
      { id: "b", play: "Boot Right", notes: "Boot" },
      { id: "c", play: "Boot" },
      { id: "d", play: "Flood", oneWord: "boot" },
    ];
    _obRebuildMaps();
    const gaps = obAnalyzeGaps(_obPlayMap, _obConceptMap, { Power: 5 });
    return gaps.filter((rec) => rec.type === "missing-constraint").map((rec) => rec.message);
  });
  expect(result).toEqual(['Constraint "Power" has no matching answer in the playbook']);
  await page.evaluate(() => obSelectPlay("Power"));
  await expect(detail(page).getByRole("button", { name: /^Open answer Boot · / })).toHaveCount(2);
  await detail(page).getByRole("button", { name: "Open answer Boot · Flood" }).click();
  await expect(detail(page).locator("h3")).toContainText("Flood");
});

test("Teaching distinguishes formations under one shared rating and preserves unknown checklists", async ({ page }) => {
  await page.evaluate(() => {
    saveInstallationData({ installed: { play: ["Audit Buck Sweep"], formation: ["Ace Bunch"],
      personnel: ["11", "12"], motion: ["Jet", "Orbit"], basePlay: ["Buck Family"] }, order: {} });
  });
  await playButton(page, buck).click();
  const rows = detail(page).locator("tbody tr");
  await expect(rows.first()).toContainText("Complete");
  await expect(rows.last()).toContainText("4/5 taught");
  await rows.last().locator("summary").click();
  await expect(rows.last()).toContainText("Formations · Trips Close");
  await page.evaluate(() => {
    storageManager.remove(STORAGE_KEYS.INSTALLATION);
    obRenderSidebar();
  });
  await expect(detail(page)).toContainText("checklist unavailable");
  await expect(rows.first()).toContainText("Unchecked");
  await expect(rows.last()).toContainText("Unchecked");
});

test("Shortlist saves only reviewed variations and answers without changing ratings or filters", async ({ page }) => {
  await page.locator("#obSearchInput").fill(buck);
  const open = builder(page).getByRole("button", { name: "Build shortlist" });
  const modal = page.getByRole("dialog", { name: "Build a Playbook collection" });
  const data = () => page.evaluate(() => ({
    ratings: obLoadRatings(), collection: storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []),
    filters: _captureFilterState(), board: _gpLoadBoards(), plays,
  }));
  const before = await data();
  await open.click();
  await expect(modal.getByRole("checkbox")).toHaveCount(3);
  await expect(modal).toContainText("Missing answer · Missing Trap");
  await expect(modal).toContainText("Answers Audit Buck Sweep · Counter GT");
  await expect(modal.getByRole("button", { name: "Save collection" })).toBeDisabled();
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeFocused();
  expect(await data()).toEqual(before);
  await open.click();
  await modal.getByLabel("Collection name").fill("Weekly calls");
  await modal.getByRole("checkbox", { name: /Trips Close/ }).check();
  await modal.getByRole("checkbox", { name: /Wing/ }).check();
  await expect(modal).toContainText("2 selected");
  await modal.getByRole("button", { name: "Save collection" }).click();
  await expect(modal).toBeHidden();
  const after = await data();
  expect(after.collection.at(-1).playKeys.map((key) => key.sourceId)).toEqual([sample[1].id, sample[3].id]);
  expect({ ...after, collection: before.collection }).toEqual(before);
  await expect(page.locator("#obSearchInput")).toHaveValue(buck);
  await page.reload();
  await goToTab(page, "playbook");
  expect(await page.evaluate(() => {
    const saved = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
    loadCollection(saved.length - 1);
    return filteredPlays.map((play) => play.id).sort();
  })).toEqual([sample[1].id, sample[3].id].sort());
});

test("Builder guards stale reviews, ambiguous legacy rows and failed writes", async ({ page }) => {
  const open = builder(page).getByRole("button", { name: "Build shortlist" });
  const modal = page.getByRole("dialog", { name: "Build a Playbook collection" });
  const save = modal.getByRole("button", { name: "Save collection" });
  const review = async () => {
    await open.click();
    await modal.getByLabel("Collection name").fill("Friday");
    await modal.getByRole("checkbox", { name: /Ace Bunch/ }).first().check();
  };
  const collections = () => page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []));
  const before = await collections();
  await review();
  await page.evaluate(() => { plays[0].play = "Renamed Sweep"; });
  await save.click();
  await expect(page.locator(".toast.show")).toContainText("Reopen the shortlist");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    delete plays[0].id;
    plays.push({ ...plays[0], motion: "Ambiguous" });
  });
  await review();
  await save.click();
  await expect(page.locator(".toast.show")).toContainText("no unique Playbook match");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    plays.pop();
    const write = storageManager.set.bind(storageManager);
    let fail = true;
    storageManager.set = (key, ...args) => {
      if (fail && key === STORAGE_KEYS.PLAY_COLLECTIONS) {
        fail = false;
        return false;
      }
      return write(key, ...args);
    };
  });
  await review();
  await save.click();
  await expect(modal).toContainText("1 selected");
  expect(await collections()).toEqual(before);
  await save.click();
  await expect(modal).toBeHidden();
  const saved = await collections();
  expect(saved).toHaveLength(before.length + 1);
  expect(saved.at(-1).playKeys).toEqual([expect.objectContaining({ sourceId: "", play: "Renamed Sweep" })]);
});
