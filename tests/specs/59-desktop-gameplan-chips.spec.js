const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Game Plan.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await page.evaluate(async () => {
    const power = {
      id: "chip-power", play: "Audit Power", formation: "Ace", type: "Run", personnel: "12",
      personnelVariants: [
        { id: "audit-light", personnel: "10", overrides: { formation: "Empty" } },
        { id: "audit-heavy", personnel: "21", overrides: { formation: "Wing" } },
      ],
    };
    const trips = { id: "chip-zone", play: "Audit Zone", formation: "Trips", type: "Run", personnel: "11" };
    const bunch = { id: "chip-counter", play: "Audit Counter", formation: "Bunch", type: "Run", personnel: "20" };
    const pass = { id: "chip-pass", play: "Audit Mesh", formation: "Bunch", type: "Pass", personnel: "11" };
    const screen = { id: "chip-screen", play: "Audit Screen", formation: "Doubles", type: "Screen", personnel: "11" };
    const fast = { id: "chip-fast", play: "Audit Fast", formation: "Trips", type: "Pass", personnel: "11" };
    const library = [power, trips, bunch, pass, screen, fast];
    await storageManager.setPlaybook(library, { skipCloudAutoPush: true });
    plays = library;
    filteredPlays = library.slice();
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Audit chip board";
    board.customBoxes = [{ id: "hidden-audit", label: "Hidden audit bucket" }];
    board.hiddenBoxes = ["hidden-audit"];
    board.assignments.Run = [
      copyPlayWithSourceIdentity(power),
      copyPlayWithSourceIdentity(power, { personnelVariantId: "audit-heavy" }),
      copyPlayWithSourceIdentity(trips),
      copyPlayWithSourceIdentity(bunch),
    ];
    board.assignments.Pass = [pass, fast];
    board.assignments.Screen = [screen];
    board.assignments["hidden-audit"] = [pass, fast];
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true });
    renderGamePlan();
  });
});

function box(page, boxId) {
  return page.locator(`.gp-box[data-box-id="${boxId}"]`);
}

function chip(page, boxId, text) {
  return box(page, boxId).locator(".gp-box-play").filter({ hasText: text });
}

function calls(page, boxId) {
  return box(page, boxId).locator(".gp-box-play-call");
}

async function openChipMenu(chipRow) {
  await chipRow.locator(".gp-box-play-call").click({ button: "right" });
  const menu = chipRow.page().locator(".gp-play-context-menu");
  await expect(menu).toBeVisible();
  return menu;
}

test("Game Plan chip Discussion opens the exact thread and returns to its trigger", async ({ page }, testInfo) => {
  await expect(page.locator("#startupLoader")).toBeHidden();
  const threads = [
    { id: "20::Bunch::Audit Counter", title: "Bunch Audit Counter", note: "Set the edge on Counter." },
    { id: "11::Trips::Audit Zone", title: "Trips Audit Zone", note: "Watch the first step on Zone." },
  ];
  const requested = [];
  await page.route("**/api/threads/**", (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1));
    if (id === "batch-counts") return route.fulfill({ json: { ok: true, counts: {} } });
    requested.push(id);
    const entry = threads.find((item) => item.id === id);
    return route.fulfill({ json: {
      ok: true, thread: { id, total: entry ? 1 : 0, locked: false }, hasMore: false,
      posts: entry ? [{ id: `note-${id}`, authorName: "Fixture coach", authorRole: "coach",
        body: entry.note, postType: "comment", moderationStatus: "approved",
        createdAt: Math.floor(Date.now() / 1000) - 60, replies: [], reactions: [] }] : [],
    } });
  });
  const discussion = page.getByRole("dialog", { name: "Play Discussion", exact: true });
  const close = discussion.getByRole("button", { name: "Close discussion", exact: true });

  for (const [index, entry] of threads.entries()) {
    const trigger = chip(page, "Run", entry.title).getByRole("button", { name: "View discussion", exact: true });
    if (index === 0) await trigger.click();
    else await trigger.press("Enter");
    await expect(discussion.locator("#gpDiscModalTitle")).toContainText(entry.title);
    await expect(discussion.getByText(entry.note, { exact: true })).toBeVisible();
    await expect(close).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath(`game-plan-discussion-${index + 1}.png`), animations: "disabled", scale: "css" });
    if (index === 0) await close.click();
    else await page.keyboard.press("Escape");
    await expect(discussion).toBeHidden();
    await expect(trigger).toBeFocused({ timeout: 2500 });
  }
  expect([...new Set(requested)]).toEqual(threads.map(({ id }) => id));
});

test("Game Plan sorts the displayed personnel and includes hidden buckets when sorting all", async ({ page }, testInfo) => {
  const runSort = box(page, "Run").getByRole("combobox", { name: "Sort plays in this box" });
  await runSort.selectOption("personnel");
  await expect(calls(page, "Run")).toHaveText([/Audit Zone/, /Ace Audit Power/, /Audit Counter/, /Wing Audit Power/]);
  await expect(box(page, "Run").locator(".gp-box-variety")).toHaveText("4 form • 4 pers");
  await expect(calls(page, "Pass")).toHaveText([/Audit Mesh/, /Audit Fast/]);

  const sortAll = page.getByRole("button", { name: "Sort All", exact: true });
  await sortAll.click();
  const dialog = page.getByRole("dialog", { name: "Sort All Buckets" });
  await dialog.getByLabel("Sort every bucket by").selectOption("play");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(runSort).toHaveValue("personnel");
  await sortAll.click();
  await dialog.getByLabel("Sort every bucket by").selectOption("play");
  await dialog.getByRole("button", { name: "Apply to All", exact: true }).click();
  await expect(calls(page, "Run")).toHaveText([/Audit Counter/, /Ace Audit Power/, /Wing Audit Power/, /Audit Zone/]);
  await expect(calls(page, "Pass")).toHaveText([/Audit Fast/, /Audit Mesh/]);
  expect(await page.evaluate(() => _gpEnsureBoard().sort["hidden-audit"])).toBe("play");
  await page.screenshot({ path: testInfo.outputPath("sorted-board.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await goToTab(page, "gameplan");
  await expect(calls(page, "Pass")).toHaveText([/Audit Fast/, /Audit Mesh/]);

  await sortAll.click();
  await expect(dialog.getByLabel("Sort every bucket by")).toHaveValue("play");
  await dialog.getByLabel("Sort every bucket by").selectOption("manual");
  await dialog.getByRole("button", { name: "Apply to All", exact: true }).click();
  await expect(calls(page, "Run")).toHaveText([/Ace Audit Power/, /Wing Audit Power/, /Audit Zone/, /Audit Counter/]);
  await expect(calls(page, "Pass")).toHaveText([/Audit Mesh/, /Audit Fast/]);
});

test("Game Plan chip actions preserve exact versions and flags through duplicate, drag, move, and removal", async ({ page }, testInfo) => {
  const wing = chip(page, "Run", "Wing Audit Power");
  await wing.getByRole("checkbox", { name: "Send to wristband" }).click();
  await expect(wing.getByRole("checkbox", { name: "Send to wristband" })).toHaveAttribute("aria-checked", "true");
  await expect(chip(page, "Run", "Ace Audit Power").getByRole("checkbox", { name: "Send to wristband" })).toHaveAttribute("aria-checked", "false");
  let menu = await openChipMenu(wing);
  await menu.getByRole("button", { name: "Mark as JV / freshmen" }).click();
  await expect(wing.getByRole("checkbox", { name: "JV / freshmen play" })).toHaveAttribute("aria-checked", "true");

  menu = await openChipMenu(wing);
  await menu.getByRole("button", { name: "Duplicate to other box…" }).click();
  const duplicate = page.getByRole("dialog", { name: "Duplicate Play" });
  await duplicate.getByRole("button", { name: "Pass", exact: true }).click();
  const copied = chip(page, "Pass", "Wing Audit Power");
  await expect(copied).toHaveCount(1);
  await expect(copied.getByRole("checkbox", { name: "Send to wristband" })).toHaveAttribute("aria-checked", "true");
  await expect(wing).toBeVisible();

  await wing.locator(".gp-box-play-grip").dragTo(box(page, "Screen").locator(".gp-box-body"));
  const moved = chip(page, "Screen", "Wing Audit Power");
  await expect(moved).toBeVisible();
  await expect(wing).toHaveCount(0);
  await expect(box(page, "Screen").locator(".gp-box-count")).toHaveText("2");
  await expect(moved.getByRole("checkbox", { name: "JV / freshmen play" })).toHaveAttribute("aria-checked", "true");

  const move = page.getByRole("dialog", { name: "Move Play" });
  await (await openChipMenu(moved)).getByRole("button", { name: "Move to box…" }).click();
  await move.getByRole("button", { name: "Pass", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("exact personnel version is already in the destination");
  await expect(moved).toBeVisible();
  await expect(move).toHaveCount(0);
  await (await openChipMenu(moved)).getByRole("button", { name: "Move to box…" }).click();
  await move.getByRole("button", { name: "Run", exact: true }).click();
  await expect(wing).toBeVisible();
  await expect(moved).toHaveCount(0);
  await wing.getByRole("button", { name: "Move up", exact: true }).click();
  await expect(calls(page, "Run")).toHaveText([/Ace Audit Power/, /Audit Zone/, /Wing Audit Power/, /Audit Counter/]);
  await (await openChipMenu(copied)).getByRole("button", { name: "Remove from box" }).click();
  await expect(copied).toHaveCount(0);
  await page.reload();
  await goToTab(page, "gameplan");
  await expect(calls(page, "Run")).toHaveText([/Ace Audit Power/, /Audit Zone/, /Wing Audit Power/, /Audit Counter/]);
  await expect(wing.getByRole("checkbox", { name: "Send to wristband" })).toHaveAttribute("aria-checked", "true");
  await expect(calls(page, "Pass")).toHaveCount(2);
  await expect(calls(page, "Screen")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("flags-and-destinations.png"), animations: "disabled", scale: "css" });
});

test("Game Plan applies and clears a local personnel label and adds only unused approved versions", async ({ page }, testInfo) => {
  const wing = chip(page, "Run", "Wing Audit Power");
  const personnel = page.getByRole("dialog", { name: "Game Plan Personnel" });
  await wing.locator(".gp-box-play-personnel").click();
  await personnel.getByRole("button", { name: /Use custom Game Plan-only personnel/ }).click();
  const custom = page.getByRole("dialog", { name: "Custom Game Plan Personnel" });
  await custom.getByRole("textbox").fill("04 Tempo");
  await custom.locator(".btn-primary").click();
  await expect(wing.locator(".gp-box-play-personnel")).toContainText("04 Tempo · GP");

  const sort = box(page, "Run").getByRole("combobox", { name: "Sort plays in this box" });
  await sort.selectOption("personnel");
  await expect(calls(page, "Run").first()).toContainText("Wing Audit Power");
  await wing.locator(".gp-box-play-personnel").click();
  await personnel.getByRole("button", { name: /Restore approved personnel/ }).click();
  await expect(wing.locator(".gp-box-play-personnel")).toContainText("21 *");
  await expect(calls(page, "Run").last()).toContainText("Wing Audit Power");

  await wing.locator(".gp-box-play-personnel").click();
  await personnel.getByRole("button", { name: /12 · Primary/ }).click();
  await expect(page.locator(".toast")).toContainText("personnel version is already in this box");
  await expect(wing.locator(".gp-box-play-personnel")).toContainText("21 *");

  const variants = page.getByRole("dialog", { name: "Add Personnel Versions" });
  await wing.getByRole("button", { name: "+ variants" }).click();
  await expect(variants.getByRole("checkbox")).toHaveCount(1);
  await expect(variants.getByRole("button", { name: "Add selected" })).toBeDisabled();
  await variants.getByRole("checkbox", { name: /10/ }).check();
  await expect(variants.getByRole("button", { name: "Add selected" })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("unused-personnel-variants.png"), animations: "disabled", scale: "css" });
  await variants.getByRole("button", { name: "Add selected" }).click();
  const light = chip(page, "Run", "Empty Audit Power");
  await expect(light.locator(".gp-box-play-personnel")).toContainText("10 *");
  await expect(calls(page, "Run").first()).toContainText("Empty Audit Power");

  await light.getByRole("button", { name: "Remove from box", exact: true }).click();
  await expect(light).toHaveCount(0);
  await wing.locator(".gp-box-play-personnel").click();
  await personnel.getByRole("button", { name: /10/ }).click();
  await expect(light.locator(".gp-box-play-personnel")).toContainText("10 *");
  await expect(wing).toHaveCount(0);
  await page.reload();
  await goToTab(page, "gameplan");
  await expect(calls(page, "Run").first()).toContainText("Empty Audit Power");
  expect(await page.evaluate(() => plays.find((play) => play.id === "chip-power").personnel)).toBe("12");
});

test("Game Plan chip menu opens by pointer or keyboard and Escape returns focus", async ({ page }) => {
  const wing = chip(page, "Run", "Wing Audit Power");
  const trigger = wing.getByRole("checkbox", { name: "Send to wristband" });
  await trigger.click({ button: "right" });
  const menu = page.locator(".gp-play-context-menu");
  await expect(menu.getByRole("button", { name: "Why is this here?" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press("Shift+F10");
  await expect(menu.getByRole("button", { name: "Why is this here?" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Game Plan move follows the chosen personnel version when its row moves during confirmation", async ({ page }) => {
  const wing = chip(page, "Run", "Wing Audit Power");
  await (await openChipMenu(wing)).getByRole("button", { name: "Move to box…" }).click();
  const move = page.getByRole("dialog", { name: "Move Play" });
  await expect(move.getByRole("button", { name: "Pass", exact: true })).toBeVisible();

  await page.evaluate(() => {
    _gpUpdateBoard((board) => {
      const calls = board.assignments.Run;
      [calls[0], calls[1]] = [calls[1], calls[0]];
    });
  });

  await move.getByRole("button", { name: "Pass", exact: true }).click();
  await expect(chip(page, "Run", "Ace Audit Power")).toBeVisible();
  await expect(wing).toHaveCount(0);
  await expect(chip(page, "Pass", "Wing Audit Power")).toBeVisible();
});

test("Same-name Game Plan rows keep separate sources in selection, print and filtered editing", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await loadDeferredFeature("gameplan-print", deferredFeatureSrc("js/gameplan-print.js"));
    const twins = ["Left", "Right"].map((side) => ({
      id: side, formation: "Twin", play: "Shared", type: "Run", personnel: "11",
      personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: side } }],
    }));
    plays = twins;
    filteredPlays = [twins[0]];
    invalidatePlaybookRuntimeIndex();
    const saved = { ...twins[1], play: "Old call", personnelVariantId: "heavy" };
    const legacy = { ...twins[0], id: undefined };
    _gpUpdateBoard((board) => { board.assignments.Run = []; });
    _gpAddSigsToBox(twins.map(_gpLibraryKey), "Run");
    renderGamePlan();
    return {
      ids: _gpEnsureBoard().assignments.Run.map(getStablePlaySourceId),
      legacyMatch: samePlayRef(legacy, twins[0]),
      fallback: _gpFindPlayBySig(_gpPlaySignature(twins[0])),
      board: _gpBoxDisplayPlay(saved).formation,
      print: _gpPrintDisplayPlay(saved).formation,
      removed: _gpPrintDisplayPlay({ ...saved, personnelVariantId: "gone" }).play,
    };
  });
  expect(result).toEqual({
    ids: ["Left", "Right"], legacyMatch: false, fallback: null,
    board: "Right", print: "Right", removed: "Old call",
  });
  const rows = page.locator(".gp-play-row").filter({ hasText: "Shared" });
  await rows.last().locator("input").check();
  await expect(rows.first().locator("input")).not.toBeChecked();
  const menu = await openChipMenu(chip(page, "Run", "Shared").last());
  await menu.getByRole("button", { name: "Edit play in playbook" }).click();
  expect(await page.evaluate(() => plays[_editingMasterIdx]?.id)).toBe("Right");
});
