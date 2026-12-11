const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable desktop practice.");

const periodName = "Team <Install>";
const modal = (page) => page.locator("#smartScriptModal");
const toolbar = (page) => page.getByRole("group", { name: "Primary script actions" });
const tools = (page) => page.getByRole("dialog", { name: "Workspace tools", exact: true });
const more = (page) => tools(page).getByRole("button", { name: /More Tools/ });
const actions = (page) => page.getByRole("dialog", { name: "Practice Script actions", exact: true });
const periodTools = (page, name = periodName) => page.getByLabel(`Organize and share ${name}`, { exact: true });
const currentOrder = ["p1", "zone", "counter", "p2", "drive", "mesh"];

async function captureReview(page, path) {
  await expect(page.locator(".toast.show").filter({ hasText: /^Logged in as / })).toHaveCount(0);
  await page.screenshot({ path, animations: "disabled" });
}

async function openTools(page) {
  await toolbar(page).getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await actions(page).getByRole("button", { name: "Workspace Tools", exact: true }).press("Enter");
  await expect(tools(page)).toBeVisible();
}

async function openForPeriod(page, name = periodName) {
  await periodTools(page, name).press("Enter");
  await page.getByRole("group", { name: `Actions for ${name}`, exact: true })
    .getByRole("button", { name: `Run Smart Script on ${name}`, exact: true }).click();
}

async function roll(button, randomValue) {
  await button.evaluate((element, value) => {
    element.addEventListener("click", () => {
      const original = Math.random;
      Math.random = () => value;
      setTimeout(() => { Math.random = original; }, 0);
    }, { capture: true, once: true });
  }, randomValue);
  await button.press("Enter");
}

const liveIds = (page) => page.evaluate(() => script.map((row) => row.id));
const previewCalls = (page) => modal(page).locator("tbody tr td:nth-child(6)");

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Practice Script only.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate((label) => {
    const period = (id, name, minutes) => ({ id, isSeparator: true, label: name, minutes });
    const call = (id, play, preferredHash, type) => ({ id, play, preferredHash, type, formation: "Trips", personnel: "11" });
    script = [
      period("p1", label, 7),
      { ...call("zone", "Power Zone", "Left", "Run"), hitChart1: "Runner Right", defCoverage: "Original coverage" },
      { ...call("counter", "Counter Back", "Right", "Run"), hitChart1: "Runner Middle", practiceCoverage: "Cover 3", reps: 2 },
      period("p2", "Pass Lab", 12),
      call("drive", "Drive Check", "Left", "Drop"),
      call("mesh", "Mesh Set", "Right", "Drop"),
    ];
    renderScript();
  }, periodName);
});

test("whole-practice Apply keeps the latest preview order and period boundaries", async ({ page }, info) => {
  const name = "Audited Smart Practice";
  await page.getByRole("textbox", { name: "Practice Title" }).fill(name);
  await toolbar(page).getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(page.locator(".toast.show").filter({ hasText: name })).toBeVisible();
  await openTools(page);
  await more(page).press("Enter");
  await page.getByRole("menuitem", { name: "Smart Script All", exact: true }).press("Enter");
  const dialog = modal(page);
  await expect(dialog).toBeVisible();
  await expect.soft(dialog.getByRole("checkbox", { name: /Hash Flow/ })).toBeFocused({ timeout: 1500 });
  const checkedIds = await dialog.locator('input[type="checkbox"]:checked').evaluateAll((boxes) => boxes.map((box) => box.id));
  for (const id of checkedIds) await dialog.locator(`#${id}`).uncheck();
  await roll(dialog.getByRole("button", { name: /Preview/ }), 0);
  await expect(previewCalls(page)).toHaveText(["Power Zone", "Counter Back", "Drive Check", "Mesh Set"]);
  await dialog.getByRole("slider", { name: "Hash Flow weight", exact: true }).press("ArrowLeft");
  await expect(previewCalls(page)).toHaveCount(0);
  await roll(dialog.getByRole("button", { name: /Re-Roll/ }), 0.99);
  await expect(previewCalls(page)).toHaveText(["Counter Back", "Power Zone", "Mesh Set", "Drive Check"]);
  await expect.soft(dialog.getByRole("cell", { name: periodName, exact: true })).toBeVisible({ timeout: 1500 });
  expect(await liveIds(page)).toEqual(currentOrder);
  await captureReview(page, info.outputPath("whole-practice-review.png"));

  await roll(dialog.getByRole("button", { name: /Apply Smart Script/ }), 0);
  await expect(dialog).toBeHidden();
  const reordered = ["p1", "counter", "zone", "p2", "mesh", "drive"];
  expect(await liveIds(page)).toEqual(reordered);
  await expect(more(page)).toBeFocused();
  const history = tools(page).locator('details[data-script-tools-section="history"]');
  if (!await history.evaluate((element) => element.open)) await history.locator("summary").press("Enter");
  await history.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  expect(await liveIds(page)).toEqual(currentOrder);
  await history.getByRole("button", { name: "Redo", exact: true }).press("Enter");
  expect(await liveIds(page)).toEqual(reordered);
  await page.keyboard.press("Escape");
  await expect(tools(page)).toBeHidden();
  await toolbar(page).getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(page.locator(".toast.show").filter({ hasText: name })).toBeVisible();
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "script");
  await toolbar(page).getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await actions(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => liveIds(page)).toEqual(reordered);
});

test("period rules update accessibly and apply only the reviewed period", async ({ page }, info) => {
  await openForPeriod(page);
  const dialog = modal(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(`🧠 Smart Script — ${periodName}`);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(periodTools(page)).toBeFocused();
  await openForPeriod(page);
  const weights = {
    "Hash Flow": "HashFlow", "Down Progression": "DownProg", "Play Type Variety": "TypeVariety",
    "Personnel Clustering": "Personnel", "Tempo Variety": "Tempo", "Formation Spread": "Formation",
    "Run/Pass Balance": "RunPassBal", "Constraint Pairing": "Constraint",
  };
  for (const [label, id] of Object.entries(weights)) {
    await dialog.getByRole("slider", { name: `${label} weight`, exact: true }).press("Home");
    await expect(dialog.locator(`#ssWeight${id}Val`)).toHaveText("1");
  }
  await dialog.getByLabel("Target run %:").press("End");
  await expect(dialog.locator("#ssRunPctVal")).toHaveText("80%");
  await dialog.getByLabel("Start on:").selectOption("Right");
  for (const label of [/Down Progression/, /Play Type Variety/, /Run\/Pass Balance/, /Constraint Pairing/, /Hash Flow/]) {
    await dialog.getByRole("checkbox", { name: label }).uncheck();
  }
  await dialog.getByRole("button", { name: /Preview/ }).press("Enter");
  await expect(previewCalls(page)).toHaveText(["Counter Back", "Power Zone"]);
  await expect(dialog.locator("tbody tr td:nth-child(2)")).toHaveText(["Right", "Middle"]);
  await expect(dialog.getByText("Pass Lab", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/2R \/ 0P \(100% run\)/)).toBeVisible();
  await captureReview(page, info.outputPath("period-scope-review.png"));
  await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect.soft(periodTools(page)).toBeFocused({ timeout: 1500 });
  expect(await liveIds(page)).toEqual(currentOrder);

  await openForPeriod(page);
  await dialog.getByRole("button", { name: /Apply Smart Script/ }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(periodTools(page)).toBeFocused();
  expect(await page.evaluate(() => script.map(({ id, minutes, hash, defCoverage, reps }) =>
    ({ id, minutes, hash, defCoverage, reps })))).toEqual([
    { id: "p1", minutes: 7 }, { id: "counter", hash: "R", defCoverage: "Cover 3", reps: 2 },
    { id: "zone", hash: "M", defCoverage: "Original coverage" }, { id: "p2", minutes: 12 },
    { id: "drive" }, { id: "mesh" },
  ]);
});

test("a stale period review cannot apply to a different practice order", async ({ page }) => {
  await openForPeriod(page);
  const dialog = modal(page);
  await dialog.getByRole("button", { name: /Preview/ }).press("Enter");
  await expect(previewCalls(page)).toHaveCount(2);
  await page.evaluate(() => {
    script = [...script.slice(3), ...script.slice(0, 3)];
    markScriptDirty();
    renderScript();
  });
  await dialog.getByRole("button", { name: /Apply Smart Script/ }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".toast.show")).toContainText("Practice changed");
  expect(await liveIds(page)).toEqual(["p2", "drive", "mesh", "p1", "zone", "counter"]);
  await expect(periodTools(page)).toBeFocused();
});
