const { expect, test } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 640, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable Game Plan workspaces.");

const teamId = "compact-bulk-audit";
const playbook = [
  ["hidden", "Hidden Counter", "Run"],
  ["mesh", "Bundle Mesh", "Pass"],
  ["flood", "Bundle Flood", "Pass"],
  ["existing", "Bundle Existing", "Run"],
  ["decoy", "Outside Decoy", "Quick"],
].map(([id, play, type]) => ({ id: `bulk-${id}`, mediaId: `play:bulk-${id}`, play, type, formation: "Trips", personnel: "11" }));

const gp = (page) => page.locator("#gameplan");
const library = (page) => gp(page).getByRole("region", { name: "Game Plan play library" });
const launcher = (page) => library(page).locator("#gpBulkSheetTrigger");
const bulk = (page) => page.getByRole("dialog", { name: "Bulk Actions", exact: true });
const bulkAction = (page, name) => bulk(page).getByRole("button", { name, exact: typeof name === "string" });
const picker = (page, name) => page.getByRole("dialog", { name, exact: true });
const search = (page) => library(page).getByRole("searchbox", { name: "Search Game Plan library" });
const count = (page) => library(page).locator(".gp-library-count");

test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Uses a desktop fine pointer.");
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    return route.continue();
  });
});

async function searchCommands(page, command) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search app and commands" });
  const input = palette.getByRole("searchbox");
  await expect(input).toBeFocused();
  await input.fill(command);
  return palette;
}

async function openGamePlan(page) {
  const palette = await searchCommands(page, "Game Plan");
  await palette.getByText("Game Plan", { exact: true }).click();
  await expect(gp(page)).toBeVisible();
  await expect(library(page)).toBeVisible();
}

async function seedCoachBoard(page) {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed compact Bulk playbook.");
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.customBoxes = [
      { id: "picked", label: "Chosen Calls" },
      { id: "visible", label: "Visible Calls" },
    ];
    board.assignments.Run = [plays[3]];
    board.assignments.picked = [];
    board.assignments.visible = [];
    board.hiddenBoxes = ["Movement"];
    if (!_gpSaveBoards({ [_gpActiveOpponentKey()]: board })) throw new Error("Could not seed compact Bulk board.");
  }, playbook);
  await openGamePlan(page);
  expect(await page.evaluate(() => ({
    width: innerWidth, fine: matchMedia("(pointer: fine)").matches,
    phone: document.body.classList.contains("shell-phone"),
  }))).toEqual({ width: 640, fine: true, phone: false });
}

async function storedCalls(page) {
  return page.evaluate(() => {
    const board = _gpLoadBoards()[_gpActiveOpponentKey()];
    return Object.fromEntries(["Run", "picked", "visible"].map((box) => [
      box, board.assignments[box].map((play) => getStablePlaySourceId(play)),
    ]));
  });
}

async function openBulk(page) {
  await expect(launcher(page)).toBeVisible();
  await launcher(page).press("Enter");
  await expect(bulkAction(page, "Close bulk actions")).toBeFocused();
}

test("compact Game Plan keeps hidden selections separate from exact filtered bulk additions", async ({ page }, info) => {
  await seedCoachBoard(page);
  const addSelected = bulkAction(page, /Add selected to/);
  const addAll = bulkAction(page, /Add all visible to/);
  await search(page).fill("Hidden Counter");
  await expect(count(page)).toHaveText("1 of 5");
  await openBulk(page);
  await expect(addSelected).toBeDisabled();
  await bulkAction(page, "All visible").press("Enter");
  await expect(count(page)).toHaveText("1 of 5 • 1 selected");
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toBeFocused();

  await search(page).fill("Bundle");
  await expect(count(page)).toHaveText("3 of 5 • 1 selected");
  await openBulk(page);
  await bulkAction(page, /Invert/).press("Enter");
  await expect(count(page)).toHaveText("3 of 5 • 4 selected");
  await bulkAction(page, /Invert/).press("Enter");
  await expect(count(page)).toHaveText("3 of 5 • 1 selected");
  await addSelected.press("Enter");
  const selectedPicker = picker(page, "Add to Box");
  await expect(selectedPicker).toContainText("Add 1 selected play to which box?");
  await expect(selectedPicker.getByRole("button", { name: "Movement", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(selectedPicker).toBeHidden();
  await expect(addSelected).toBeFocused();
  expect(await storedCalls(page)).toEqual({ Run: ["bulk-existing"], picked: [], visible: [] });
  await addSelected.press("Enter");
  await selectedPicker.getByRole("button", { name: "Chosen Calls", exact: true }).press("Enter");
  await expect(selectedPicker).toBeHidden();
  await expect(bulkAction(page, "Close bulk actions")).toBeFocused();
  await expect(addSelected).toBeDisabled();
  expect(await storedCalls(page)).toEqual({ Run: ["bulk-existing"], picked: ["bulk-hidden"], visible: [] });

  await addAll.press("Enter");
  const visiblePicker = picker(page, "Add Visible to Box");
  await expect(visiblePicker).toContainText("Add all 3 visible plays to which box?");
  await expect.poll(() => visiblePicker.evaluate((dialog) => ({
    promptUsesNaturalHeight: dialog.querySelector(".custom-modal-body").clientHeight < 90,
    listUsesMoreSpace: dialog.querySelector(".custom-modal-list").clientHeight > 320,
  }))).toEqual({ promptUsesNaturalHeight: true, listUsesMoreSpace: true });
  await page.screenshot({ path: info.outputPath("compact-bulk-destination.png"), animations: "disabled", scale: "css" });
  await page.setViewportSize({ width: 640, height: 470 });
  const list = visiblePicker.locator(".custom-modal-list");
  const cancel = visiblePicker.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await list.hover();
  await page.mouse.wheel(0, 350);
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("compact-bulk-destination-short.png"), animations: "disabled", scale: "css" });
  await page.setViewportSize({ width: 640, height: 900 });
  await visiblePicker.getByRole("button", { name: "Visible Calls", exact: true }).press("Enter");
  await expect(visiblePicker).toBeHidden();
  await expect(page.locator(".toast")).toHaveText("Added 2 plays to Visible Calls (1 skipped)");
  expect(await storedCalls(page)).toEqual({ Run: ["bulk-existing"], picked: ["bulk-hidden"], visible: ["bulk-mesh", "bulk-flood"] });

  await bulkAction(page, "All visible").press("Enter");
  await expect(count(page)).toHaveText("3 of 5 • 3 selected");
  await bulkAction(page, /None/).press("Enter");
  await expect(count(page)).toHaveText("3 of 5");
  await expect(addSelected).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(launcher(page)).toBeFocused();
  await search(page).fill("no matches here");
  await expect(count(page)).toHaveText("0 of 5");
  await openBulk(page);
  await addAll.press("Enter");
  await expect(page.locator(".toast")).toContainText("No visible plays to add.");
  await expect(visiblePicker).toBeHidden();
  await expect(addAll).toBeFocused();
  await page.locator("#gpBulkSheetOverlay").click({ position: { x: 8, y: 8 } });
  await expect(bulk(page)).toBeHidden();
  await expect(launcher(page)).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("Game Plan destination picker hands focus across the 640 px breakpoint", async ({ page }, info) => {
  await seedCoachBoard(page);
  await search(page).fill("Hidden Counter");
  await expect(count(page)).toHaveText("1 of 5");
  await openBulk(page);
  await bulkAction(page, "All visible").press("Enter");
  const addSelected = bulkAction(page, /Add selected to/);
  await expect(addSelected).toBeEnabled();
  await addSelected.press("Enter");
  const selectedPicker = picker(page, "Add to Box");
  await expect(selectedPicker).toBeVisible();
  await page.setViewportSize({ width: 641, height: 900 });
  await expect(bulk(page)).toBeHidden();
  await expect(launcher(page)).toBeHidden();
  await expect(selectedPicker).toBeVisible();
  await page.screenshot({ path: info.outputPath("bulk-picker-641-window.png"), animations: "disabled", scale: "css" });
  await selectedPicker.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(selectedPicker).toBeHidden();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  const { layoutWidth, restoredScrollbar } = await page.evaluate(() => ({
    layoutWidth: document.documentElement.clientWidth,
    restoredScrollbar: innerWidth - document.documentElement.clientWidth,
  }));
  const edgeReturn = layoutWidth <= 640 ? launcher(page) : library(page).locator("#gpAddSelected");
  await expect(edgeReturn).toBeVisible();
  await expect(edgeReturn).toBeFocused();
  expect(await storedCalls(page)).toEqual({ Run: ["bulk-existing"], picked: [], visible: [] });
  await expect(count(page)).toHaveText("1 of 5 • 1 selected");

  // WebKit can restore a scrollbar while the dialog unlocks the viewport.
  const wideWindowWidth = 641 + restoredScrollbar;
  await page.setViewportSize({ width: wideWindowWidth, height: 900 });
  await expect.poll(() => page.evaluate(() => document.documentElement.clientWidth)).toBe(641);
  const inlineAddAll = library(page).locator("#gpAddAllVisible");
  await expect(inlineAddAll).toBeVisible();
  await expect(launcher(page)).toBeHidden();
  await search(page).fill("Bundle");
  await expect(count(page)).toHaveText("3 of 5 • 1 selected");
  await inlineAddAll.click();
  const visiblePicker = picker(page, "Add Visible to Box");
  await expect(visiblePicker).toBeVisible();
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(launcher(page)).toBeVisible();
  await expect(visiblePicker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(visiblePicker).toBeHidden();
  await expect(launcher(page)).toBeFocused();
  expect(await storedCalls(page)).toEqual({ Run: ["bulk-existing"], picked: [], visible: [] });

  await openBulk(page);
  await bulkAction(page, /Add all visible to/).press("Enter");
  await expect(visiblePicker).toBeVisible();
  await page.setViewportSize({ width: wideWindowWidth, height: 900 });
  await expect(bulk(page)).toBeHidden();
  await expect(visiblePicker).toBeVisible();
  await page.screenshot({ path: info.outputPath("bulk-picker-wide-handoff.png"), animations: "disabled", scale: "css" });
  await visiblePicker.getByRole("button", { name: "Visible Calls", exact: true }).press("Enter");
  await expect(visiblePicker).toBeHidden();
  await expect(inlineAddAll).toBeVisible();
  await expect(inlineAddAll).toBeFocused();
  await expect(count(page)).toHaveText("3 of 5");
  expect(await storedCalls(page)).toEqual({ Run: ["bulk-existing"], picked: [], visible: ["bulk-mesh", "bulk-flood"] });
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

for (const role of ["player", "managed coach"]) {
  test(`compact ${role} has no Game Plan authoring entry`, async ({ page }) => {
    const user = role === "player"
      ? { role, username: "Player fixture", d1UserId: "bulk-player", teamId }
      : { role: "coach", username: "Managed coach fixture", d1UserId: "bulk-managed-coach", teamId,
        managedCoach: true, permissions: ["tab:playbook", "tab:gameplan", "feature:edit_workspace"] };
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
    await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
      schema: "bcoffense.player-release/v1", release: { teamId, revision: "compact-bulk-r1", updatedAt: "2026-12-11T12:00:00Z" },
      team: { name: "Compact Bulk Audit" }, playbook, scripts: [], signals: [],
      media: { diagrams: [], diagramMediaIds: [], clipSigs: [] },
    } } }));
    await page.goto("/?tab=gameplan");
    await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
    await expect(page.locator("body")).toHaveAttribute("data-auth-role", user.role);
    if (user.managedCoach) await expect(page.locator("body")).toHaveAttribute("data-auth-managed-coach", "true");
    await dismissFirstUse(page);
    await expect(gp(page)).toBeHidden();
    await expect(page.getByRole("tab", { name: "Game Plan", exact: true })).toHaveCount(0);
    const palette = await searchCommands(page, "Game Plan");
    await expect(palette.getByText("Game Plan", { exact: true })).toHaveCount(0);
    await expect(page.locator("#gpBulkSheetOverlay")).toHaveCount(0);
  });
}
