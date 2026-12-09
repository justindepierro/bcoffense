const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Call Sheet.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const front = { id: "scope-front", formation: "Trips", play: "Front Counter", personnel: "11", type: "Run" };
    const back = { id: "scope-back", formation: "Tight", play: "Back Screen", personnel: "12", type: "Screen" };
    const run = { id: "scope-run", formation: "Ace", play: "Personnel Sweep", personnel: "21", type: "Run" };
    const pass = { id: "scope-pass", formation: "Empty", play: "Personnel Curl", personnel: "10", type: "Pass" };
    callSheet["2nd-medium"].left = [front];
    callSheet["1st-down"].right = [back];
    saveCallSheet();
    const board = _gpCreateEmptyBoard();
    const [first, second] = Object.keys(board.assignments);
    board.assignments[first] = [run, pass];
    board.assignments[second] = [run];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    const card = _csNewCard("Scope Card");
    card.front = [{ id: "scope-card-front", label: "Card Front", categoryId: "2nd-medium", hash: "left" }];
    card.back = [{ id: "scope-card-back", label: "Card Back", categoryId: "1st-down", hash: "right" }];
    callSheetSettings.indexCards = [card, _csNewCard("Other Card")];
    saveCallSheetSettings();
    renderCallSheet();
  });
});

test("Call Sheet scopes preserve a pending row note across orientation, retry, and reload", async ({ page }, testInfo) => {
  const grid = page.locator("#callSheetGrid");
  const scopes = page.getByRole("group", { name: "Full Sheet page" });
  const front = scopes.getByRole("button", { name: "Front", exact: true });
  const back = scopes.getByRole("button", { name: "Back", exact: true });
  const personnel = scopes.getByRole("button", { name: "Personnel", exact: true });
  const portrait = page.locator("#callsheetPortraitBtn");
  const landscape = page.locator("#callsheetLandscapeBtn");
  const notes = page.locator("#csCellNote");

  await expect(front).toHaveAttribute("aria-pressed", "true");
  await expect(grid.getByRole("group", { name: "Trips Front Counter" })).toBeVisible();
  await expect(grid.getByRole("group", { name: "Tight Back Screen" })).toHaveCount(0);
  await landscape.click();
  await expect(grid).toHaveClass(/callsheet-landscape/);
  await grid.getByRole("button", { name: "Format Trips Front Counter" }).click();
  await notes.fill("Front hash note through rotation");
  await portrait.press("Space");
  await expect(grid).toHaveClass(/callsheet-landscape/);
  await expect(notes).toHaveValue("Front hash note through rotation");
  await expect(notes).toBeFocused();
  await back.press("Enter");
  await expect(front).toHaveAttribute("aria-pressed", "true");
  await expect(notes).toHaveValue("Front hash note through rotation");
  await expect(page.locator(".toast")).toContainText("Save or discard the cell note before continuing");

  await page.evaluate(() => {
    const set = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return set.call(this, key, ...args);
    };
    window.restoreAuditCallSheetWrite = () => { storageManager.set = set; };
  });
  await notes.press("Enter");
  await expect.poll(() => page.evaluate(() => hasUnsavedCallSheetWrites())).toBe(true);
  await portrait.press("Space");
  await expect(grid).toHaveClass(/callsheet-portrait/);
  await expect(portrait).toBeFocused();
  await back.click();
  await expect(back).toHaveAttribute("aria-pressed", "true");
  await expect(grid.getByRole("group", { name: "Tight Back Screen" })).toBeVisible();
  await expect(grid.getByRole("group", { name: "Trips Front Counter" })).toHaveCount(0);
  expect(await page.evaluate(() => ({
    currentNote: callSheet["2nd-medium"].left[0].cellNote,
    savedNote: storageManager.get(STORAGE_KEYS.CALL_SHEET)["2nd-medium"].left[0].cellNote || "",
    pending: hasUnsavedCallSheetWrites(),
  }))).toEqual({ currentNote: "Front hash note through rotation", savedNote: "", pending: true });
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await page.evaluate(() => window.restoreAuditCallSheetWrite());
  await retry.click();
  await expect.poll(() => page.evaluate(() => hasUnsavedCallSheetWrites())).toBe(false);
  await personnel.press("Space");
  await expect(personnel).toHaveAttribute("aria-pressed", "true");
  await expect(grid.locator(".cs-personnel-package header")).toHaveText(["21 Personnel", "10 Personnel"]);
  await expect(grid.locator(".cs-personnel-play")).toHaveText([/Personnel Sweep/, /Personnel Curl/]);
  await expect(grid).not.toContainText("Back Screen");
  await page.screenshot({ path: testInfo.outputPath("personnel-scope.png"), animations: "disabled", scale: "css" });

  await page.reload();
  await goToTab(page, "callsheet");
  await expect(personnel).toHaveAttribute("aria-pressed", "true");
  await expect(grid.locator(".cs-personnel-play")).toHaveCount(2);
  await expect(grid).toHaveClass(/callsheet-portrait/);
  await front.press("Enter");
  await expect(grid.getByRole("img", { name: "Play note: Front hash note through rotation" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Full Sheet orientation" }).getByRole("button", { name: "Portrait" })).toHaveAttribute("aria-pressed", "true");
  await expect(landscape).toHaveAttribute("aria-pressed", "false");
});

test("Call Sheet keyboard selection stays on the chosen Index Card and face", async ({ page, browserName }, testInfo) => {
  const grid = page.locator("#callSheetGrid");
  const views = page.getByRole("group", { name: "Call Sheet view" });
  const scopes = page.getByRole("group", { name: "Full Sheet page" });
  const cards = page.getByRole("group", { name: "Index cards", exact: true });
  const sides = page.getByRole("group", { name: "Card side", exact: true });
  const card = cards.getByRole("button", { name: "Scope Card", exact: true });
  const other = cards.getByRole("button", { name: "Other Card", exact: true });
  const front = sides.getByRole("button", { name: "Front", exact: true });
  const back = sides.getByRole("button", { name: "Back", exact: true });

  await scopes.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator("#callsheetLandscapeBtn").click();
  await views.getByRole("button", { name: "Index Cards", exact: true }).press("Enter");
  await expect(views.getByRole("button", { name: "Index Cards", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(scopes).toBeHidden();
  await expect(page.locator("#callsheetLandscapeBtn")).toBeHidden();
  await expect(grid).toHaveClass(/callsheet-portrait/);
  await expect(grid.locator(".cs-index-play-text")).toHaveText([/Front Counter/]);
  await back.press("Space");
  await expect(grid.locator(".cs-index-play-text")).toHaveText([/Back Screen/]);
  await expect(back).toBeFocused({ timeout: 2000 });
  await expect(back).toHaveAttribute("aria-pressed", "true");
  await expect(front).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: testInfo.outputPath("index-back-scope.png"), animations: "disabled", scale: "css" });
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  const more = sides.getByRole("button", { name: "More card actions" });
  await expect(more).toBeFocused();
  await more.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press(tab);
  await expect(sides.getByRole("button", { name: /Save & link to card library/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await other.press("Enter");
  await expect(grid.locator(".cs-index-play-text")).toHaveCount(0);
  await expect(other).toBeFocused();
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await card.press("Space");
  await expect(grid.locator(".cs-index-play-text")).toHaveText([/Back Screen/]);
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute("aria-pressed", "true");

  const index = views.getByRole("button", { name: "Index Cards", exact: true });
  const full = views.getByRole("button", { name: "Full Sheet", exact: true });
  await page.locator('#callsheet [data-action="returnToCallSheetFromIndex"]').press("Enter");
  await expect(scopes.getByRole("button", { name: "Back", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toHaveClass(/callsheet-landscape/);
  await expect(full).toBeFocused({ timeout: 2000 });
  await index.click();
  await expect(grid.locator(".cs-index-play-text")).toHaveText([/Back Screen/]);

  await page.reload();
  await goToTab(page, "callsheet");
  await expect(cards.getByRole("button")).toHaveCount(2);
  await expect(grid.locator(".cs-index-play-text")).toHaveText([/Front Counter/]);
  await back.click();
  await expect(grid.locator(".cs-index-play-text")).toHaveText([/Back Screen/]);
  await full.press("Enter");
  await expect(scopes.getByRole("button", { name: "Back", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toHaveClass(/callsheet-landscape/);
  await expect(grid.getByRole("group", { name: "Tight Back Screen" })).toBeVisible();
});
