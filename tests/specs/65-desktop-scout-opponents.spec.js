const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const north = {
  id: "audit-scout-north",
  name: 'Audit North & "Varsity"',
  plays: [
    { _id: "audit-scout-run", week: "Week 1", game: "North Field", down: "1", distance: "10", offensePlayType: "Run", offenseFormation: "Trips", defFront: "Even", defCoverage: "Cover 3", defBlitz: "None" },
    { _id: "audit-scout-pass", week: "Week 1", game: "North Field", down: "2", distance: "7", offensePlayType: "Pass", offenseFormation: "Bunch <Wide>", defFront: "Odd <Boundary>", defCoverage: "Cover 2", defBlitz: "Edge" },
  ],
};
const south = { id: "audit-scout-south", name: "Audit South", plays: [] };

const scout = (page) => page.getByRole("tabpanel", { name: "Opponent Scout", exact: true });
const card = (page, name) => scout(page).getByRole("button", { name: `Open scouting report for ${name}`, exact: true });
const more = (page, name) => scout(page).getByRole("button", { name: `More actions for ${name}`, exact: true });
const add = (page) => scout(page).getByRole("button", { name: "＋ New Opponent", exact: true });
const activeBadge = (page, name) => card(page, name).locator(".td-opp-badge--active");

async function seedOpponents(page, opponents) {
  await page.evaluate((rows) => {
    saveTendencies(rows);
    setGameWeek(null, "Week 7");
    loadTendencies();
    tendenciesGoHome();
  }, opponents);
}

async function chooseOpponentAction(page, opponent, action) {
  await more(page, opponent).press("Enter");
  await page.getByRole("menu").getByRole("menuitem", { name: action }).press("Enter");
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Scout workspace.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "tendencies");
});

test("empty Scout opponents can be created and navigate Film Log, Stats, and Overview", async ({ page }, testInfo) => {
  await seedOpponents(page, []);
  await expect(scout(page).getByText(/No opponents yet/)).toBeVisible();
  await add(page).press("Enter");
  const dialog = page.getByRole("dialog", { name: "New Opponent" });
  const name = dialog.getByRole("textbox");
  await expect(name).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(add(page)).toBeFocused();
  await expect(scout(page).getByText(/No opponents yet/)).toBeVisible();

  await add(page).press("Enter");
  await name.fill("  Audit New Opponent  ");
  await name.press("Enter");
  const newCard = card(page, "Audit New Opponent");
  await expect(newCard).toContainText("0 plays");
  await expect(add(page)).toBeFocused();

  await newCard.press("Enter");
  await expect(scout(page).getByRole("heading", { name: /Audit New Opponent — Film Log/ })).toBeVisible();
  await expect(scout(page).getByText(/No plays charted yet/)).toBeVisible();
  const stats = scout(page).getByRole("button", { name: /Stats/ });
  await stats.press("Enter");
  await expect(scout(page).getByText("Chart some plays to see stats!")).toBeVisible();
  await expect(stats).toBeFocused();
  await stats.press("Enter");
  await expect(scout(page).getByText("Chart some plays to see stats!")).toBeHidden();
  await scout(page).getByRole("button", { name: /Overview/ }).press("Enter");
  await expect(scout(page).getByRole("heading", { name: "Audit New Opponent", exact: true })).toBeVisible();
  await expect(scout(page).getByRole("button", { name: /Chart First Play/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("empty-overview.png"), animations: "disabled", scale: "css" });
  await scout(page).getByRole("button", { name: "📋 Film Log", exact: true }).press("Enter");
  await expect(scout(page).getByRole("heading", { name: /Audit New Opponent — Film Log/ })).toBeVisible();
  await scout(page).getByRole("button", { name: /Back/ }).press("Enter");
  await expect(newCard).toBeFocused();
});

test("populated Scout overview, active opponent, and known stats stay connected through rename and reload", async ({ page }, testInfo) => {
  await seedOpponents(page, [north, south]);
  await expect(card(page, north.name)).toContainText("2 plays");
  await expect(card(page, north.name)).toContainText("1 game");
  await expect(card(page, north.name).locator(".td-opp-completeness-fill")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("opponent-home.png"), animations: "disabled", scale: "css" });
  await card(page, north.name).press("Enter");
  const overview = scout(page).getByRole("heading", { name: north.name, exact: true });
  await expect(overview).toBeVisible();
  await expect(scout(page).getByText("Run 50% (1)", { exact: false })).toBeVisible();
  await expect(scout(page).getByText("Pass 50% (1)", { exact: false })).toBeVisible();
  await expect(scout(page).getByRole("alert")).toContainText("2 plays");

  await scout(page).getByRole("button", { name: /Set Active/ }).press("Enter");
  await expect(page.locator("#gwBarOpponent")).toHaveText(north.name);
  await expect(page.locator("#gwBarWeek")).toHaveText("— Week 7");
  await expect(overview).toBeVisible({ timeout: 1500 });
  await expect(scout(page).getByRole("button", { name: /Active/ })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("active-overview.png"), animations: "disabled", scale: "css" });

  await scout(page).getByRole("button", { name: /View Full Film Log/ }).press("Enter");
  await expect(scout(page).getByRole("heading", { name: /— Film Log/ })).toBeVisible();
  await expect(scout(page).locator("#tendenciesPlayLog tbody tr[data-orig]")).toHaveCount(2);
  await scout(page).getByRole("button", { name: /Stats/ }).press("Enter");
  const stats = scout(page).getByRole("region", { name: "Scout statistics" });
  await expect(stats.getByRole("heading", { name: /Def Front Distribution/ })).toBeVisible();
  await expect(stats.locator(".td-dist-row").filter({ hasText: "Even" })).toContainText("1 (50%)");
  await expect(stats.locator(".td-dist-row").filter({ hasText: "Cover 3" })).toContainText("1 (50%)");
  await expect(stats.locator(".td-dist-row").filter({ hasText: "Edge" })).toContainText("1 (50%)");
  await expect(stats.getByText("Odd <Boundary>", { exact: true })).toBeVisible();
  await expect(stats.getByText("Bunch <Wide>", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("populated-stats.png"), animations: "disabled", scale: "css" });
  await scout(page).getByRole("button", { name: /Overview/ }).press("Enter");
  await expect(overview).toBeVisible();
  await scout(page).getByRole("button", { name: /Back/ }).press("Enter");

  const actions = more(page, north.name);
  await expect(card(page, north.name)).toBeFocused();
  await expect(actions).toBeInViewport();
  await actions.press("Enter");
  const renameAction = page.getByRole("menu").getByRole("menuitem", { name: /Rename/ });
  await expect(renameAction).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more(page, north.name)).toBeFocused();
  await chooseOpponentAction(page, north.name, /Rename/);
  const rename = page.getByRole("dialog", { name: "Rename", exact: true });
  await expect(rename.getByRole("textbox")).toHaveValue(north.name);
  await rename.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(more(page, north.name)).toBeFocused();
  await chooseOpponentAction(page, north.name, /Rename/);
  await rename.getByRole("textbox").fill("Audit North Updated");
  await page.evaluate(() => {
    const current = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    saveTendencies(current.reverse());
  });
  await rename.getByRole("textbox").press("Enter");
  await expect(more(page, "Audit North Updated")).toBeFocused();
  await expect(page.locator("#gwBarOpponent")).toHaveText("Audit North Updated");
  await expect(activeBadge(page, "Audit North Updated")).toBeVisible();
  expect(await page.evaluate(() => getGameWeek().opponentId)).toBe(north.id);
  await expect(card(page, south.name)).toContainText("0 plays");
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "tendencies");
  await expect(activeBadge(page, "Audit North Updated")).toBeVisible();
  await expect(card(page, "Audit North Updated")).toContainText("2 plays");
});

test("Scout confirms the named removal, preserves unrelated opponents, and rejects a changed report", async ({ page }) => {
  await seedOpponents(page, [north, south]);
  await card(page, north.name).press("Enter");
  await scout(page).getByRole("button", { name: /Set Active/ }).press("Enter");
  await scout(page).getByRole("button", { name: /Back/ }).press("Enter");

  await chooseOpponentAction(page, north.name, /Delete/);
  const confirmation = page.getByRole("dialog", { name: "Delete Opponent" });
  await expect(confirmation).toContainText(north.name);
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more(page, north.name)).toBeFocused();
  await expect(card(page, north.name)).toBeVisible();

  await chooseOpponentAction(page, north.name, /Delete/);
  await expect(confirmation).toBeVisible();
  await page.evaluate((id) => {
    const current = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    current.find((opponent) => opponent.id === id).plays.push({ _id: "audit-scout-new", down: "3" });
    saveTendencies(current.reverse());
  }, north.id);
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/opponent report changed/i).last()).toBeVisible({ timeout: 1500 });
  await expect(card(page, north.name)).toContainText("3 plays");
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES).map((opponent) => opponent.id))).toEqual([south.id, north.id]);

  await chooseOpponentAction(page, south.name, /Delete/);
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(card(page, south.name)).toHaveCount(0);
  await expect(activeBadge(page, north.name)).toBeVisible();
  await expect(card(page, north.name)).toContainText("3 plays");
  await expect(page.locator("#gwBarOpponent")).toHaveText(north.name);

  await chooseOpponentAction(page, north.name, /Delete/);
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(scout(page).getByText(/No opponents yet/)).toBeVisible();
  await expect(add(page)).toBeFocused();
  await expect(page.locator("#gameWeekBar")).toBeHidden();
  expect(await page.evaluate(() => getGameWeek().opponentId)).toBeNull();
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "tendencies");
  await expect(scout(page).getByText(/No opponents yet/)).toBeVisible();
});

test("Scout rolls back an active opponent rename when Game Week could not be saved", async ({ page }) => {
  await seedOpponents(page, [north, south]);
  await page.evaluate(() => {
    setGameWeek(0, "Week 7");
    renderTendenciesHome();
  });
  await chooseOpponentAction(page, north.name, /Rename/);
  const rename = page.getByRole("dialog", { name: "Rename", exact: true });
  await rename.getByRole("textbox").fill("New active opponent name");
  await page.evaluate(() => {
    const originalSet = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS.GAME_WEEK) {
        storageManager.set = originalSet;
        return false;
      }
      return originalSet.call(this, key, ...args);
    };
  });
  await rename.getByRole("textbox").press("Enter");
  await expect(page.getByText("The active opponent could not be updated. Try again.").last()).toBeVisible();
  await expect(activeBadge(page, north.name)).toBeVisible();
  await expect(page.locator("#gwBarOpponent")).toHaveText(north.name);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES))).toEqual([north, south]);
});

test("Scout card actions close on outside click and when their anchor scrolls away", async ({ page }) => {
  const roster = Array.from({ length: 24 }, (_, index) => ({
    id: `audit-scout-scroll-${index}`,
    name: `Audit Scout ${index + 1}`,
    plays: [],
  }));
  await seedOpponents(page, roster);
  const actions = more(page, roster[0].name);
  const menu = page.getByRole("menu", { name: `Actions for ${roster[0].name}` });
  await actions.press("Enter");
  await expect(menu).toBeVisible();
  await scout(page).getByRole("heading", { name: /Opponent Scout/ }).click();
  await expect(menu).toBeHidden();
  await expect(actions).toHaveAttribute("aria-expanded", "false");

  await actions.press("Enter");
  await expect(menu).toBeVisible();
  await page.mouse.move(320, 700);
  await page.mouse.wheel(0, 820);
  await expect(actions).not.toBeInViewport();
  await expect(menu).toBeHidden();
  await expect(actions).toHaveAttribute("aria-expanded", "false");
});
