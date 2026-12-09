const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const owl = { week: "Week 1", date: "Sep 3", opponent: "Audit Owls", location: "North Field" };
const wolf = { week: "Week 2", date: "Sep 10", opponent: "Audit Wolves", location: "South Field" };

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Dashboard.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  await page.evaluate((schedule) => {
    const opponents = [
      { id: "audit-dashboard-owls", name: "Audit Owls", plays: [{ down: "1", distance: "10", defFront: "Even", defCoverage: "Cover 3" }] },
      { id: "audit-dashboard-wolves", name: "Audit Wolves", plays: [] },
    ];
    tendenciesOpponents = opponents;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
    saveSchedule(schedule);
    setGameWeek(null, "");
    renderDashboard();
  }, [owl, wolf]);
});

const addGame = (page) => page.locator("#dashScheduleSection").getByRole("button", { name: /Add Game/ });
const scheduleRow = (page, name) => page.locator("#dashScheduleBody").getByRole("row", { name });

async function answerGamePrompt(page, placeholder, text) {
  const prompt = page.getByRole("dialog", { name: "Add Game", exact: true });
  const field = prompt.getByPlaceholder(placeholder);
  await expect(field).toBeFocused();
  await field.fill(text);
  await field.press("Enter");
}

test("Dashboard search, opponent selection, week label, and notes stay in sync", async ({ page }, testInfo) => {
  const dashboard = page.getByRole("tabpanel", { name: "Dashboard", exact: true });
  const search = dashboard.getByRole("textbox", { name: "Search dashboard opponents and schedule" });
  const select = dashboard.getByRole("combobox", { name: "Active Opponent:" });
  const week = dashboard.locator("#dashWeekLabel");
  const notes = dashboard.locator("#dashNotesArea");
  const command = dashboard.getByRole("region", { name: "Game week command center summary" });

  await search.fill("audit owls");
  await expect(select.locator("option").filter({ hasText: "Audit Wolves" })).toHaveCount(0);
  await expect(scheduleRow(page, /Audit Wolves/)).toHaveCount(0);
  await expect(search).toBeFocused();
  await select.selectOption({ label: "Audit Owls (1 play)" });
  await expect(command.getByRole("heading", { name: "Audit Owls", exact: true })).toBeVisible();
  await expect(page.locator("#gwBarOpponent")).toHaveText("Audit Owls");

  await search.fill("no matches expected");
  await expect(dashboard.getByText(/No schedule entries match/)).toBeVisible();
  await expect(select.locator("option:checked")).toHaveText("Audit Owls (1 play)");
  await search.clear();
  await expect(scheduleRow(page, /Audit Wolves/)).toBeVisible();

  await week.fill("Week 1");
  await page.evaluate(() => renderDashboard());
  await expect(week).toHaveValue("Week 1");
  await week.press("Tab");
  await expect(page.locator("#gwBarWeek")).toHaveText("— Week 1");
  await expect(command.locator(".dash-command-meta")).toContainText("Sep 3 • North Field");

  await notes.fill("Open with two runs. Check the boundary alert.");
  await expect(command.getByRole("button", { name: "Yes Notes", exact: true })).toBeVisible();
  await expect(command).toContainText("Open with two runs. Check the boundary alert.");
  await expect(notes).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("dashboard-summary.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  await expect(notes).toHaveValue("Open with two runs. Check the boundary alert.");
  await expect(week).toHaveValue("Week 1");
  await select.selectOption("");
  await expect(page.locator("#gameWeekBar")).toBeHidden();
  await expect(command.getByRole("heading", { name: "No opponent selected", exact: true })).toBeVisible();
});

test("Dashboard schedule add, activate, and remove reflect the same game as the summary", async ({ page }, testInfo) => {
  await addGame(page).press("Enter");
  const prompt = page.getByRole("dialog", { name: "Add Game", exact: true });
  await prompt.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(addGame(page)).toBeFocused();
  expect(await page.evaluate(() => getSchedule())).toEqual([owl, wolf]);

  await addGame(page).press("Enter");
  await answerGamePrompt(page, "e.g., Week 1", " Week 4 ");
  await answerGamePrompt(page, "e.g., Alabama", " audit owls ");
  await answerGamePrompt(page, "e.g., Sep 6", "Sep 24");
  await answerGamePrompt(page, "e.g., Home / @ Away", "Away");
  const rematch = scheduleRow(page, /Week 4.*audit owls/i);
  await expect(rematch).toContainText("Sep 24");
  await expect(rematch).toContainText("Away");

  const activate = rematch.getByRole("button", { name: /Set as active game week/ });
  await activate.press("Enter");
  await expect(rematch).toHaveClass(/dash-schedule-active/);
  await expect(activate).toHaveAttribute("aria-pressed", "true");
  await expect(activate).toBeFocused();
  await expect(scheduleRow(page, /Week 1.*Audit Owls/)).not.toHaveClass(/dash-schedule-active/);
  await expect(page.locator("#dashActiveOpponentBadge")).toContainText("Audit Owls — Week 4");
  await expect(page.locator("#dashCommandCenter .dash-command-meta")).toContainText("Sep 24 • Away");
  await page.screenshot({ path: testInfo.outputPath("active-schedule.png"), animations: "disabled", scale: "css" });
  const badge = page.locator("#dashActiveOpponentBadge .dash-opp-active");
  await badge.screenshot({ path: testInfo.outputPath("active-badge-light.png"), animations: "disabled" });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await badge.screenshot({ path: testInfo.outputPath("active-badge-dark.png"), animations: "disabled" });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", ""));

  const remove = rematch.getByRole("button", { name: /Remove/ });
  await remove.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Remove Game", exact: true });
  await expect(confirm).toContainText("Week 4 vs audit owls");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(rematch).toHaveCount(0);
  await expect(page.locator("#dashCommandCenter .dash-command-meta")).toContainText("No matching schedule entry");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  expect(await page.evaluate(() => getSchedule())).toEqual([owl, wolf]);
  await expect(page.locator("#dashActiveOpponentBadge")).toContainText("Audit Owls — Week 4");
});

test("Dashboard removal leaves intact a schedule changed during confirmation", async ({ page }) => {
  await scheduleRow(page, /Audit Owls/).getByRole("button", { name: /Remove/ }).click();
  const confirm = page.getByRole("dialog", { name: "Remove Game", exact: true });
  await expect(confirm).toContainText("Week 1 vs Audit Owls");
  const changed = [{ week: "Postseason", date: "Nov 4", opponent: "Audit Wolves", location: "Final Field" }, owl, wolf];
  await page.evaluate((next) => saveSchedule(next), changed);
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  expect(await page.evaluate(() => getSchedule())).toEqual(changed);
  await expect(page.getByText(/schedule changed/i).last()).toBeVisible();
  await expect(scheduleRow(page, /Postseason.*Final Field/)).toBeVisible();
});

test("Dashboard switching honors Stay and follows the selected opponent after a reorder", async ({ page }) => {
  const select = page.getByRole("combobox", { name: "Active Opponent:" });
  await select.selectOption({ label: "Audit Owls (1 play)" });
  await expect(page.locator("#gwBarOpponent")).toHaveText("Audit Owls");
  await page.evaluate(() => { scriptDirty = true; });

  const confirm = page.getByRole("dialog", { name: "Unsaved Changes" });
  await select.selectOption({ label: "Audit Wolves (0 plays)" });
  await confirm.getByRole("button", { name: "Stay", exact: true }).click();
  await expect(select.locator("option:checked")).toHaveText("Audit Owls (1 play)");

  await select.selectOption({ label: "Audit Wolves (0 plays)" });
  await expect(confirm).toBeVisible();
  await page.evaluate(() => {
    const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES);
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [...opponents].reverse());
  });
  await confirm.getByRole("button", { name: "Switch Anyway", exact: true }).click();
  await expect(page.locator("#gwBarOpponent")).toHaveText("Audit Wolves");
  await expect(select.locator("option:checked")).toHaveText("Audit Wolves (0 plays)");
});
