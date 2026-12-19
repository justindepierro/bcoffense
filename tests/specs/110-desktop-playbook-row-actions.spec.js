const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const first = { id: "audit-rows-first", play: "Audit Set Power", formation: "Ace", type: "Run", personnel: "11", preferredDown: "1", preferredHash: "left" };
const second = { id: "audit-rows-second", play: 'Audit Set Sweep, "Île"', formation: "Wing", type: "Run", personnel: "12", preferredDown: "1", preferredHash: "right" };
const excluded = { id: "audit-rows-excluded", play: "Audit Excluded Mesh", formation: "Trips", type: "Pass", personnel: "10", preferredDown: "1", preferredHash: "right" };
const original = { id: "audit-sheet-existing", play: "Existing Sheet Call", formation: "Ace", type: "Run", personnel: "11" };
const opponent = "Audit Row Opponent";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });

test.beforeEach(async ({ page, context, browserName }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses an isolated desktop Playbook, Script, Call Sheet and clipboard fixture.");
  const native = browserName === "chromium";
  if (native) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript((native) => {
    const browserClipboard = navigator.clipboard;
    window.auditPlaybookCopies = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(value) {
        if (native) await browserClipboard.writeText(value);
        window.auditPlaybookCopies.push(value);
      },
      readText: () => browserClipboard.readText(),
    } });
  }, native);
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async ({ fixture, opponent, original }) => {
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "audit-row-opp", name: opponent, plays: [] }]);
    setGameWeek(0, "Audit Rows Week");
    script = [
      { isSeparator: true, id: "audit-first-period", label: "Audit Individual" },
      { isSeparator: true, id: "audit-second-period", label: "Audit Team" },
    ];
    ensureCallSheetReady();
    callSheet["p-and-10"].left = [original];
    callSheet["p-and-10"].right = [];
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed the Playbook.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, { fixture: [first, second, excluded], opponent, original });
  await goToTab(page, "playbook");
});

const table = (page) => page.locator("#playbookContainer");
const rows = (page) => table(page).locator("#playbookTable tbody tr[data-idx]");
const row = (page, call) => rows(page).filter({ has: page.locator(".play-cell strong", { hasText: call.play }) });
const pencil = (page, call) => row(page, call).getByRole("button", { name: `Edit ${call.play}`, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: typeof name === "string" });
const menu = (page, call) => page.getByRole("menu", { name: `Actions for ${call.play}`, exact: true });
const item = (page, call, name) => menu(page, call).getByRole("menuitem", { name, exact: true });
const clipboard = (page) => page.evaluate(() => window.auditPlaybookCopies);
const selected = (page) => rows(page).filter({ has: page.locator(".play-cell") }).and(page.locator(".selected"));

async function rowMenu(page, call) {
  await row(page, call).locator(".col-formation").click({ button: "right" });
  await expect(menu(page, call)).toBeVisible({ timeout: 3000 });
}

async function scriptContents(page) {
  return page.evaluate(() => script.map((entry) => entry.isSeparator ? entry.label : getStablePlaySourceId(entry)));
}

async function openDrawer(page) {
  await page.locator("#pbFilterToggleBtn").press("Enter");
  const drawer = page.locator("#pbFilterDrawer");
  await expect(drawer.getByRole("button", { name: "Close filters drawer" })).toBeFocused();
  return drawer;
}

test("The real row menu works with a pointer and keyboard and acts on the exact call", async ({ page, browserName }, info) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  const openedRow = row(page, second);
  await rowMenu(page, second);
  const edit = item(page, second, "Edit Play");
  await expect(edit).toBeFocused();
  await page.screenshot({ path: info.outputPath("short-playbook-row-menu.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("ArrowDown");
  await expect(item(page, second, "Present Play")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const copy = item(page, second, "Copy Play Name");
  await expect(copy).toBeFocused();
  await copy.press("Enter");
  await expect.poll(() => clipboard(page)).toEqual([second.play]);
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(second.play);

  const trigger = pencil(page, second);
  await trigger.press("Shift+F10");
  await expect(edit).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page, second)).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press("Shift+F10");
  await item(page, second, "Present Play").press("Enter");
  await expect(page.locator("#playPresentationTitle")).toContainText(second.play);
  await page.locator("#playPresentationClose").press("Enter");
  await expect(trigger).toBeFocused();

  await rowMenu(page, second);
  await item(page, second, "Add to Game Plan").click();
  await expect(openedRow.getByRole("button", { name: "Remove from game plan", exact: true })).toBeVisible();
  await rowMenu(page, second);
  await item(page, second, "Remove from Game Plan").click();
  await expect(openedRow.getByRole("button", { name: "Add to game plan", exact: true })).toBeVisible();
  expect(await page.evaluate(({ id, opponent }) => getGamePlanTags()[opponent]?.includes(id), { id: second.id, opponent })).toBe(false);

  await rowMenu(page, second);
  await item(page, second, "Add to Script").press("Enter");
  await dialog(page, /Add To Period/i).getByRole("button", { name: /^Audit Team,/ }).press("Enter");
  await expect.poll(() => scriptContents(page)).toEqual(["Audit Individual", "Audit Team", second.id]);
  await rowMenu(page, second);
  await edit.press("Enter");
  await expect(page.locator("#pe-play")).toHaveValue(second.play);
});

test("Page, filter, and keyboard actions only target the visible Playbook selection", async ({ page }) => {
  const paged = Array.from({ length: 53 }, (_, offset) => {
    const n = offset + 1;
    return { id: `audit-page-${n}`, play: `Page Audit ${String(n).padStart(2, "0")}`, formation: "Ace", type: "Run", personnel: "11" };
  });
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed a paged Playbook.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, paged);
  await expect(rows(page)).toHaveCount(50);
  await row(page, paged[0]).locator(".col-formation").click();
  await expect(selected(page)).toContainText(paged[0].play);
  const pager = page.locator("#pbPagination");
  await pager.getByRole("button", { name: /Next/ }).press("Enter");
  await expect(rows(page)).toHaveCount(3);
  await expect(pager.getByRole("button", { name: /Prev/ })).toBeFocused();
  await expect(selected(page)).toHaveCount(0);
  const present = page.locator("#playbook").getByRole("button", { name: "Present selected play", exact: true });
  await present.press("Enter");
  await expect(page.locator("#playPresentationTitle")).toContainText(paged[50].play);
  await page.locator("#playPresentationClose").press("Enter");
  await expect(page.locator("#playPresentationOverlay")).toBeHidden();
  await expect(present).toBeFocused();
  await table(page).press("ArrowDown");
  await expect(selected(page)).toContainText(paged[50].play);
  await table(page).press("ArrowDown");
  await expect(selected(page)).toContainText(paged[51].play);
  await table(page).press("Control+c");
  await expect.poll(() => clipboard(page)).toEqual([paged[51].play]);

  await page.locator("#searchPlay").fill(paged[51].play);
  await expect(rows(page)).toHaveCount(1);
  await expect(selected(page)).toContainText(paged[51].play);
  await page.locator("#searchPlay").fill(paged[52].play);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(paged[52].play);
  await expect(selected(page)).toHaveCount(0);
  await table(page).press("Control+c");
  await expect.poll(() => clipboard(page)).toEqual([paged[51].play]);
});

test("Bulk choices place exactly the filtered rows in Script and Call Sheet", async ({ page }) => {
  await page.locator("#searchPlay").fill("Audit Set");
  await expect(rows(page)).toHaveCount(2);
  await page.locator('#playbookTable th[data-arg="play"]').click();
  await page.locator('#playbookTable th[data-arg="play"]').click();
  await expect(rows(page).first().locator(".play-cell strong")).toHaveText(second.play);
  const drawer = await openDrawer(page);
  const bulk = drawer.locator("#pbBulkAddBtn");
  const destination = dialog(page, "Add All Filtered to Week");
  const period = dialog(page, /Add To Period/i);
  await bulk.press("Enter");
  await destination.getByRole("button", { name: "Practice Script (2 plays)", exact: true }).press("Enter");
  await period.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  expect(await scriptContents(page)).toEqual(["Audit Individual", "Audit Team"]);
  await bulk.press("Enter");
  await destination.getByRole("button", { name: "Practice Script (2 plays)", exact: true }).press("Enter");
  await period.getByRole("button", { name: /^Audit Team,/ }).press("Enter");
  await expect.poll(() => scriptContents(page)).toEqual(["Audit Individual", "Audit Team", second.id, first.id]);

  const send = drawer.getByRole("button", { name: /Send to Call Sheet/ });
  await send.press("Enter");
  const sheet = dialog(page, "Send to Call Sheet");
  await expect(sheet).toContainText("Auto-place 2 filtered plays");
  await sheet.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  expect(await page.evaluate(() => callSheet["p-and-10"].right)).toEqual([]);
  await bulk.press("Enter");
  await destination.getByRole("button", { name: "Call Sheet (2 plays)", exact: true }).press("Enter");
  await expect(sheet).toContainText("Auto-place 2 filtered plays");
  await sheet.getByRole("button", { name: "Place Plays", exact: true }).press("Enter");
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => ({
    left: callSheet["p-and-10"].left.map((play) => play.id),
    right: callSheet["p-and-10"].right.map((play) => play.id),
  }))).toEqual({ left: [original.id, first.id], right: [second.id] });
  await drawer.getByRole("button", { name: "Close filters drawer" }).press("Enter");
  await goToTab(page, "callsheet");
  await page.locator("#callsheet").getByRole("button", { name: "Back", exact: true }).click();
  const category = page.locator('#callSheetGrid .callsheet-category[data-category="p-and-10"]');
  await expect(category.getByRole("group", { name: "Left Hash" })).toContainText(original.play);
  await expect(category.getByRole("group", { name: "Right Hash" })).toContainText(second.play);
});

test("The editor creates a separate related copy and deletes only that confirmed record", async ({ page }) => {
  await pencil(page, second).press("Enter");
  const editor = page.locator("#playEditorOverlay");
  await editor.locator("#playEditorSaveAddSameAsBtn").press("Enter");
  const related = dialog(page, "Create same-as play");
  await expect(related.locator('[data-rel-field="formation"]')).toHaveValue(second.formation);
  const copy = { play: "Audit Linked Sweep Copy" };
  await related.locator('[data-rel-field="play"]').fill(copy.play);
  await related.locator('[data-action="submitPlayRelationCreate"]').press("Enter");
  await expect(related).toBeHidden();
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  const savedPair = await page.evaluate(async (name) => (await storageManager.getPlaybook()).find((play) => play.play === name), copy.play);
  expect(savedPair.id).not.toBe(second.id);
  expect(savedPair).toMatchObject({ formation: second.formation, sameAsIds: [second.id] });

  await pencil(page, copy).press("Enter");
  const remove = editor.getByRole("button", { name: "Delete Play", exact: true });
  await remove.press("Enter");
  const confirm = dialog(page, "Delete Play");
  await expect(confirm).toContainText(copy.play);
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(page.locator("#pe-play")).toHaveValue(copy.play);
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(row(page, copy)).toHaveCount(0);
  await expect(row(page, second)).toBeVisible();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await expect(row(page, copy)).toHaveCount(0);
  await expect(row(page, second)).toBeVisible();
  expect(await page.evaluate(async (id) => (await storageManager.getPlaybook()).find((play) => play.id === id)?.sameAsIds, second.id)).toBeUndefined();
});

test("Closing before fullscreen entry finishes returns focus to Playbook", async ({ page }) => {
  const present = page.getByRole("button", { name: "Present selected play", exact: true });
  await present.focus();
  const result = await page.evaluate(async () => {
    const overlay = document.getElementById("playPresentationOverlay");
    let active = null;
    let finishEntry;
    Object.defineProperty(document, "fullscreenElement", { get: () => active });
    overlay.requestFullscreen = () => new Promise((resolve) => {
      finishEntry = () => { active = overlay; resolve(); };
    });
    document.exitFullscreen = async () => { active = null; };
    openSelectedPlaybookPresentation();
    const closed = new Promise((resolve) => {
      document.addEventListener("play-presentation-closed", (event) => resolve(event.detail.fullscreenExit), { once: true });
    });
    closePlayPresentation();
    finishEntry();
    await closed;
    return document.fullscreenElement === null;
  });
  expect(result).toBe(true);
  await expect(present).toBeFocused();
});
