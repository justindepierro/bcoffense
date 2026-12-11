const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const decoy = { id: "readiness-decoy", play: "Audit Power", type: "Run", formation: "Trips", personnel: "11" };
const target = { id: "readiness-target", play: "Audit Power", type: "Run", formation: "Bunch", personnel: "12" };
const note = "Read the first defender through contact.";
const oldNote = "Earlier walkthrough to keep separate.";
const row = (page, play) => page.locator("#playbookTable tbody tr[data-idx]").filter({
  has: page.locator(".col-formation").getByText(play.formation, { exact: true }),
});
const history = (page) => page.getByRole("dialog", { name: "Rep History", exact: true });
const log = (page) => page.getByRole("dialog", { name: "Log a Rep", exact: true });
const badge = (page, play) => row(page, play).locator(".play-readiness-badge--playbook-table");
const historyButton = (page, play) => row(page, play).getByRole("button", { name: `Open readiness for ${play.play}`, exact: true });
const savedRecords = (page) => page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAY_READINESS)?.records || {});

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Uses the disposable desktop readiness fixture.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

async function openPlaybook(page, role, records = {}) {
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await page.evaluate(async ({ fixture, records }) => {
    const options = { skipCloudAutoPush: true };
    storageManager.set(STORAGE_KEYS.COACH_GRADING_TEST, true, options);
    storageManager.set(STORAGE_KEYS.PLAY_READINESS, { version: 1, records }, options);
    plays = fixture;
    if (!await storageManager.setPlaybook(plays, options)) throw new Error("Could not seed readiness plays.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, { fixture: [decoy, target], records });
  await goToTab(page, "playbook");
  await expect(row(page, target)).toBeVisible();
}

test("Playbook logs a filtered row, cancels cleanly, and restores keyboard focus", async ({ page }, info) => {
  await openPlaybook(page, "admin");
  await row(page, target).locator(".col-formation").click();
  await expect(row(page, target)).toHaveClass(/\bselected\b/);
  await expect(page.locator("#playbookReadinessPanel")).toBeHidden();
  const search = page.getByTestId("search-input");
  await search.fill("Bunch");
  await expect(row(page, decoy)).toHaveCount(0);
  await expect(row(page, target)).toHaveAttribute("data-idx", "0");

  const openHistory = historyButton(page, target);
  await openHistory.press("Enter");
  await expect(history(page)).toContainText("No reps logged yet");
  await history(page).getByRole("button", { name: "Log Rep" }).press("Enter");
  await expect(log(page)).toContainText("Bunch Audit Power");
  const practiceType = log(page).getByLabel("Practice type");
  await expect(practiceType).toBeFocused();
  await log(page).getByRole("button", { name: /Score 5\/5/ }).press("Enter");
  await log(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(log(page)).toBeHidden();
  await expect(openHistory).toBeFocused();
  expect(await savedRecords(page)).toEqual({});

  await openHistory.press("Enter");
  await history(page).getByRole("button", { name: "Log Rep" }).press("Enter");
  await practiceType.selectOption("live");
  await log(page).getByLabel("Tier").selectOption("core");
  await log(page).getByRole("button", { name: /Score 4\/5/ }).press("Enter");
  await log(page).locator("summary").press("Enter");
  await log(page).getByLabel("Situation").fill("Third and short");
  await log(page).getByLabel("Defense").fill("Odd front");
  await log(page).getByLabel("Notes").fill(note);
  await page.screenshot({ path: info.outputPath("playbook-log-rep.png"), animations: "disabled", scale: "css" });
  await log(page).getByRole("button", { name: "Save Rep", exact: true }).press("Enter");
  await expect(log(page)).toBeHidden();
  await expect(badge(page, target)).toContainText("avg 4.0/5");
  await expect.soft(openHistory).toBeFocused({ timeout: 1000 });
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].installStatus).toBe("core");
  expect(records[target.id].logs).toHaveLength(1);
  expect(records[target.id].logs[0]).toMatchObject({ score: 4, type: "live", situation: "Third and short", defense: "Odd front", notes: note });

  await page.reload();
  await goToTab(page, "playbook");
  await page.getByTestId("search-input").fill("");
  await expect(badge(page, decoy)).toContainText("Not Yet Scored");
  await historyButton(page, target).click();
  await expect(history(page)).toContainText("Bunch Audit Power");
  await expect(history(page)).toContainText("Third and short / Odd front");
  await expect(history(page)).toContainText(note);
  await expect(history(page).getByRole("button", { name: "Close", exact: true }).first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(history(page)).toBeHidden();
  await expect.soft(historyButton(page, target)).toBeFocused({ timeout: 1000 });
});

test("Playbook history edits and deletes only the intended rep and holds keyboard focus", async ({ page }, info) => {
  const older = { id: "old-rep", date: "2026-12-09", score: 2, type: "walkthrough", notes: oldNote };
  const recent = { id: "new-rep", date: "2026-12-10", score: 4, type: "live", notes: note };
  await openPlaybook(page, "admin", { [target.id]: { installStatus: "core", logs: [recent, older] } });
  const openHistory = historyButton(page, target);
  await openHistory.press("Enter");
  const recentRow = history(page).locator(".play-readiness-history-row").filter({ hasText: note });
  const oldRow = history(page).locator(".play-readiness-history-row").filter({ hasText: oldNote });
  const rescore = recentRow.getByRole("button", { name: "Update to 5/5", exact: true });
  await rescore.press("Enter");
  await expect(rescore).toHaveAttribute("aria-pressed", "true");
  await expect.soft(rescore).toBeFocused({ timeout: 1000 });
  expect((await savedRecords(page))[target.id].logs.map(({ id, score }) => [id, score])).toEqual([[recent.id, 5], [older.id, 2]]);

  const remove = oldRow.getByRole("button", { name: "Delete this rep", exact: true });
  const confirm = page.getByRole("dialog", { name: "Delete Rep", exact: true });
  await remove.click();
  await confirm.getByRole("button", { name: "Keep", exact: true }).press("Enter");
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  expect((await savedRecords(page))[target.id].logs).toHaveLength(2);

  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(oldRow).toHaveCount(0);
  await expect(recentRow).toBeVisible();
  await expect.soft(recentRow.getByRole("button", { name: "Delete this rep", exact: true })).toBeFocused({ timeout: 1000 });
  const records = await savedRecords(page);
  expect(Object.keys(records)).toEqual([target.id]);
  expect(records[target.id].logs.map(({ id, score }) => [id, score])).toEqual([[recent.id, 5]]);
  await page.screenshot({ path: info.outputPath("playbook-rep-history.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(history(page)).toBeHidden();
  await expect.soft(openHistory).toBeFocused({ timeout: 1000 });
});

test("full coaches do not get the admin grading-test controls", async ({ page }) => {
  await openPlaybook(page, "coach");
  await row(page, target).locator(".col-formation").click();
  await expect(row(page, target)).toHaveClass(/\bselected\b/);
  await expect(badge(page, target)).toHaveCount(0);
  await expect(historyButton(page, target)).toHaveCount(0);
  await expect(page.locator("#playbookReadinessPanel")).toBeHidden();
  expect(await savedRecords(page)).toEqual({});
});
