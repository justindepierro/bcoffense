const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable practice script and grading fixture.");

const title = "Rep Editing Audit";
const row = (page, name) => page.locator("#scriptPlays .script-item[data-idx]").filter({
  has: page.locator(".full-call").filter({ hasText: name }),
});
const field = (playRow, key) => playRow.locator(`[data-field="${key}"]`);
const badge = (playRow) => playRow.locator(".play-readiness-badge--script");
const widget = (playRow) => playRow.locator(".play-readiness-widget");
const actions = (page) => page.locator("#script .page-actions-open-btn");

async function savePractice(page) {
  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText(title);
}

async function reopenPractice(page) {
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  if (await row(page, "Audit Counter").count()) return;
  await actions(page).press("Enter");
  await page.getByRole("dialog", { name: "Practice Script actions", exact: true })
    .getByRole("button", { name: "Load", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Load practice script", exact: true })
    .getByRole("button", { name: new RegExp(title) }).first().click();
  await expect(row(page, "Audit Counter")).toBeVisible();
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop workbench only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(() => {
    const opts = { skipCloudAutoPush: true };
    storageManager.set(STORAGE_KEYS.COACH_GRADING_TEST, true, opts);
    storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
      { id: "audit-starter", name: "Alex Audit", number: "12", position: "QB" },
      { id: "audit-backup", name: "Jordan Audit", number: "14", position: "QB" },
    ], opts);
    _teamInvalidateReadCache(STORAGE_KEYS.TEAM_ROSTER);
    script = [
      { id: "audit-edit-team", isSeparator: true, label: "Team Audit", minutes: 8 },
      { id: "audit-counter", formation: "Trips", play: "Audit Counter", personnel: "11", type: "Run", reps: 2 },
      { id: "audit-power", formation: "Wing", play: "Audit Power", personnel: "11", type: "Run", reps: 2 },
      { id: "audit-edit-group", isSeparator: true, label: "Group Audit", minutes: 6 },
      { id: "audit-sweep", formation: "Doubles", play: "Audit Sweep", personnel: "11", type: "Run", reps: 1 },
    ];
    renderScript();
  });
  await page.locator("#scriptName").fill(title);
  await page.locator("#scriptControlsMode").selectOption("advanced");
});

test("rep counts stay positive and edited calls, defense, notes and lineup stay on the intended row", async ({ page }, info) => {
  const counter = row(page, "Audit Counter");
  const power = row(page, "Audit Power");
  const sweep = row(page, "Audit Sweep");
  const reps = field(counter, "reps");
  await reps.fill("-4");
  await reps.press("Tab");
  await expect(reps).toHaveValue("1", { timeout: 3000 });
  await reps.fill("0");
  await reps.press("Tab");
  await expect(reps).toHaveValue("1");
  await reps.fill("3.8");
  await reps.press("Tab");
  await expect(reps).toHaveValue("3");
  await field(counter, "hash").selectOption("R");

  const editedFields = {
    shift: "Trade Left", motion: "Jet Across", defFront: "Odd Stack", defCoverage: "Cover 3",
    defStunt: "Texas", defBlitz: "Field Pressure", notes: "Check the edge & finish the rep.",
  };
  for (const [key, text] of Object.entries(editedFields)) {
    const input = field(counter, key);
    await input.fill(text);
    await input.press("Tab");
  }
  await expect(counter.locator(".full-call")).toHaveText("Trips Trade Left Jet Across Audit Counter");
  const lineup = counter.locator(".script-player-assignment-details");
  await lineup.locator("summary").press("Enter");
  const quarterback = lineup.locator('[data-field="playerAssignment"][data-slot="qb"]');
  await quarterback.focus();
  await quarterback.selectOption("audit-backup");
  await expect(quarterback).toBeFocused();
  await expect(quarterback).toHaveValue("audit-backup");
  await expect(field(power, "notes")).toHaveValue("");

  const rail = page.locator("#scriptPlayRail");
  if (!await rail.isVisible()) await page.locator("#scriptPlayRailToggle").click();
  await rail.locator("#scriptSearchPlay").fill("No matching audit play");
  await expect(rail.locator(".script-library-row")).toHaveCount(0);
  await expect(counter).toBeVisible();
  await goToTab(page, "playbook");
  await goToTab(page, "script");
  await expect(field(counter, "defFront")).toHaveValue("Odd Stack");
  await savePractice(page);
  await reopenPractice(page);

  for (const [key, text] of Object.entries(editedFields)) await expect(field(counter, key)).toHaveValue(text);
  await expect(field(counter, "hash")).toHaveValue("R");
  await expect(reps).toHaveValue("3");
  await expect(field(power, "reps")).toHaveValue("2");
  await expect(field(sweep, "reps")).toHaveValue("1");
  await lineup.locator("summary").press("Enter");
  await expect(quarterback).toHaveValue("audit-backup");
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("script-rep-edits-after-reload.png"), animations: "disabled", scale: "css" });
});

test("a pending inline edit follows its Script row across a concurrent reorder", async ({ page }) => {
  const counter = row(page, "Audit Counter");
  const power = row(page, "Audit Power");
  await page.evaluate(() => {
    // Simulate a separate workbench update landing between the input event
    // and the deferred live-text update. The edit itself uses the real field.
    document.getElementById("scriptPlays").addEventListener("input", () => {
      requestAnimationFrame(() => movePlay(1, 1));
    }, { once: true });
  });
  await field(counter, "notes").fill("Only the counter needs this note.");
  await expect(counter).toHaveAttribute("data-idx", "2");
  await expect(field(counter, "notes")).toHaveValue("Only the counter needs this note.");
  await expect(field(power, "notes")).toHaveValue("");
  await savePractice(page);
  await reopenPractice(page);
  await expect(field(counter, "notes")).toHaveValue("Only the counter needs this note.");
  await expect(field(power, "notes")).toHaveValue("");
});

test("the Script readiness badge opens with the keyboard and Escape returns to the row", async ({ page }) => {
  const counter = row(page, "Audit Counter");
  await badge(counter).press("Enter");
  await expect(widget(counter)).toBeVisible({ timeout: 3000 });
  await expect(widget(counter).getByRole("button", { name: /Score 1\/5/ })).toBeFocused();
  const log = widget(counter).getByRole("button", { name: "Log Rep" });
  await log.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Log a Rep" });
  await expect(dialog.getByLabel("Practice type")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(log).toBeFocused();
  await widget(counter).getByRole("button", { name: "Close readiness panel" }).press("Enter");
  await expect(badge(counter)).toBeFocused();
});

test("Rep History logs against its Script call and survives a named save and reload", async ({ page }, info) => {
  const counter = row(page, "Audit Counter");
  const power = row(page, "Audit Power");
  await badge(counter).click();
  await widget(counter).getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Rep History" });
  await expect(history).toContainText("Audit Counter");
  await history.getByRole("button", { name: "Log Rep" }).click();
  const log = page.getByRole("dialog", { name: "Log a Rep" });
  await expect(log).toBeVisible({ timeout: 3000 });
  await expect(log).toContainText("Audit Counter");
  await log.getByRole("button", { name: /Score 4\/5/ }).click();
  await log.getByLabel("Practice type").selectOption("live");
  await log.getByText("More detail", { exact: false }).click();
  await log.getByLabel("Notes").fill("Won the edge after the shift.");
  await log.getByRole("button", { name: "Save Rep", exact: true }).click();
  await expect(log).toBeHidden();
  await expect(badge(counter)).toContainText("4/5");
  await expect(widget(counter).getByRole("button", { name: "History", exact: true })).toBeFocused();
  await expect(badge(power)).toContainText("Not Yet Scored");
  await savePractice(page);
  await reopenPractice(page);
  await expect(badge(counter)).toContainText("4/5");
  await badge(counter).click();
  await widget(counter).getByRole("button", { name: "History", exact: true }).click();
  await expect(history).toContainText("Live / Game Rep");
  await expect(history).toContainText("Won the edge after the shift.");
  const heading = await history.getByRole("heading", { name: "Rep History" }).boundingBox();
  const close = await history.locator(".modal-close-btn").boundingBox();
  expect(close.x).toBeGreaterThan(heading.x + heading.width);
  expect(close.y).toBeLessThan(heading.y + heading.height);
  await page.screenshot({ path: info.outputPath("script-rep-history-after-reload.png"), animations: "disabled", scale: "css" });
});
