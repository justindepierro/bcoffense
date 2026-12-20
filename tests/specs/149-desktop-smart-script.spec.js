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

test("Script totals, period ratios and Smart Script agree on legacy and current play types", async ({ page }, info) => {
  const mixedTypes = ["Run", "Run-Option", "Option", "Pass", "  Drop  ", "RPO", "Tricks"];
  const passTypes = ["Drop-Back", "Dropback", "Quick", " QUICK   GAME ", "Screen", "Play-Action", "Play Pass", "Movement", "Base Pass", "Uncharted"];
  await page.evaluate(({ mixedTypes, passTypes }) => {
    const makePeriod = (id, label, types) => [
      { id, isSeparator: true, label, minutes: 5 },
      ...types.map((type, index) => ({ id: `${id}-${index}`, type, play: `${label} ${index + 1}`, formation: "Trips", personnel: "11" })),
    ];
    script = [...makePeriod("mix", "Type Mix", mixedTypes), ...makePeriod("pass", "Pass Aliases", passTypes)];
    renderScript();
  }, { mixedTypes, passTypes });

  const stat = (name) => page.locator(`#stat${name}`);
  const meta = (id) => page.locator(`#scriptPlays [data-separator-id="${id}"] .ph-meta-span`);
  await expect(stat("Run")).toBeVisible();
  await expect.soft(stat("Run")).toHaveText("3", { timeout: 1500 });
  await expect.soft(stat("Pass")).toHaveText("11", { timeout: 1500 });
  await expect.soft(stat("Ratio")).toHaveText("0.3", { timeout: 1500 });
  await expect.soft(meta("mix")).toContainText("3R/2P", { timeout: 1500 });
  await expect.soft(meta("pass")).toContainText("0R/9P", { timeout: 1500 });

  const reps = page.getByRole("spinbutton", { name: "Reps for Trips Type Mix 1", exact: true });
  await reps.fill("3");
  await reps.press("Tab");
  await expect(stat("Reps")).toHaveText("19");
  await expect.soft(meta("mix")).toHaveText("7 plays • 9 reps • 5 min • 3R/2P", { timeout: 1500 });
  await expect.soft(stat("Pass")).toHaveText("11", { timeout: 1500 });
  await captureReview(page, info.outputPath("script-run-pass-totals.png"));

  await openTools(page);
  await more(page).press("Enter");
  await page.getByRole("menuitem", { name: "Smart Script All", exact: true }).press("Enter");
  const dialog = modal(page);
  await dialog.getByRole("button", { name: /Preview/ }).press("Enter");
  const previewRow = (call) => dialog.getByRole("row").filter({ has: page.getByRole("cell", { name: call, exact: true }) });
  for (const call of ["Type Mix 1", "Type Mix 2", "Type Mix 3"]) {
    await expect.soft(previewRow(call).getByRole("cell").nth(3)).toHaveText("🏃R", { timeout: 1500 });
  }
  for (const call of ["Type Mix 4", "Type Mix 5", ...passTypes.slice(0, 9).map((_, index) => `Pass Aliases ${index + 1}`)]) {
    await expect.soft(previewRow(call).getByRole("cell").nth(3)).toHaveText("🏈P", { timeout: 1500 });
  }
  for (const call of ["Type Mix 6", "Type Mix 7", "Pass Aliases 10"]) {
    await expect(previewRow(call).getByRole("cell").nth(3)).toHaveText("~");
  }
  await expect.soft(dialog.getByText(/3R \/ 2P \(60% run\)/)).toBeVisible({ timeout: 1500 });
  await expect.soft(dialog.getByText(/0R \/ 9P \(0% run\)/)).toBeVisible({ timeout: 1500 });
  await captureReview(page, info.outputPath("smart-run-pass-totals.png"));
  await page.setViewportSize({ width: 1181, height: 630 });
  const actions = dialog.locator(".smart-script-actions").getByRole("button");
  await expect(actions).toHaveCount(4);
  for (const action of await actions.all()) {
    await expect.soft(action).toBeInViewport({ ratio: 1, timeout: 1500 });
  }
  await captureReview(page, info.outputPath("smart-run-pass-short-desktop.png"));
  for (const section of [dialog.locator(".smart-script-rules"), dialog.locator("#smartScriptPreview")]) {
    await section.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => section.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  }
  await expect(dialog.getByRole("button", { name: /Apply Smart Script/ })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).map((row) => row.type)))
    .toEqual([...mixedTypes, ...passTypes]);
});

test("Smart Script reads current editor downs and approved versions without rewriting practice copies", async ({ page }) => {
  const before = await page.evaluate(() => {
    const source = { id: "editor", play: "Current Option", type: "Option", preferredDown: "2, 3",
      preferredHash: "Right", practiceCoverage: "Cover 2", practiceFront: "Even", personnel: "11",
      formation: "Trips", hitChart1: "Right flat",
      personnelVariants: [{ id: "heavy", personnel: "22", overrides: { formation: "Wing" } }] };
    plays = [source, { ...source, id: "other", play: "Other", preferredDown: "", type: "Pass" }];
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [{ ...source, personnelVariantId: "heavy" }];
    board.assignments.Pass = [...board.assignments.Run];
    board.assignments[GP_HOLDING_ID] = [plays[1]];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    saveInstallationData({ installed: { formation: ["Trips"], play: ["Current Option"], personnel: ["22"] } });
    Object.assign(script[1], { playbookId: source.id, type: "Pass", scriptPersonnelVariantId: "heavy",
      preferredDown: "1", hash: "L", reps: "3", notes: "Keep me" });
    Object.assign(script[2], { playbookId: "other", preferredDown: "3", practiceCoverage: "Stale look" });
    renderScript();
    return JSON.stringify(script);
  });
  await expect(page.locator("#statRun")).toHaveText("1");
  await expect(page.locator("#statReps")).toHaveText("7");
  await expect(page.locator("#scriptTimeline .script-timeline-card").first()).toHaveAttribute("aria-label", /2nd Down.*3rd Down/);
  await openForPeriod(page);
  const dialog = modal(page);
  await dialog.getByRole("button", { name: /Preview/ }).click();
  const current = dialog.getByRole("row").filter({ hasText: "Current Option" });
  await expect(current).toContainText("2nd / 3rd");
  await expect(current).toContainText("Wing");
  await expect(current).toContainText("22");
  await expect(current).toContainText("Needs teaching · Wing");
  await expect(current.locator(".hash-arrow")).toHaveText("→ Right");
  await expect(current.getByRole("cell").nth(1)).toHaveText("Left");
  await expect(dialog.locator(".smart-preview-coverage")).toContainText("1 of 1 drafted calls · 3 planned reps");
  const other = dialog.getByRole("row").filter({ has: page.getByRole("cell", { name: "Other", exact: true }) });
  await expect(other.getByRole("cell").nth(7)).toHaveText("-");
  await expect(other).toContainText("Outside plan");
  expect(await page.evaluate(() => JSON.stringify(script))).toEqual(before);
  await dialog.getByRole("button", { name: /Apply Smart Script/ }).click();
  const rows = await page.evaluate(() => script.slice(1, 3).sort((a, b) => b.id.localeCompare(a.id)));
  expect(rows[0]).toMatchObject({ id: "zone", play: "Power Zone", type: "Pass", preferredDown: "1",
    hash: "L", defCoverage: "Original coverage", defFront: "Even", notes: "Keep me", reps: "3" });
  expect(rows[1].defCoverage).toBe("Cover 2");
});

test("Down bonuses require explicit matches and a changed editor invalidates the preview", async ({ page }) => {
  await page.evaluate(() => {
    plays = [{ ...script[1], preferredDown: "2 / 3" }];
    invalidatePlaybookRuntimeIndex();
  });
  await openForPeriod(page);
  const dialog = modal(page);
  await dialog.locator("#ssDownTarget").selectOption("4");
  expect(await page.evaluate(() => {
    const config = { ...getSmartScriptConfig(), _returnBreakdown: true };
    config.downProgression = { ...config.downProgression, cycle: 2, weight: 6 };
    return ["", "3", "2 / 4", "4th"].map((preferredDown) =>
      scoreCandidate({ preferredDown }, 1, [{}], config).breakdown.downProg);
  })).toEqual([0, 0, 60, 60]);
  await dialog.getByRole("button", { name: /Preview/ }).click();
  await page.evaluate(() => { plays[0].preferredDown = ""; });
  await dialog.getByRole("button", { name: /Apply Smart Script/ }).click();
  await expect(page.locator(".toast.show")).toContainText("Playbook updated");
  expect(await liveIds(page)).toEqual(currentOrder);
});

test("Apply Preferred fills empty fields only and refuses a stale selection", async ({ page }) => {
  await page.evaluate(() => {
    plays = [{ ...script[1], preferredHash: "Middle", practiceFront: "Even", practiceCoverage: "Cover 2" },
      { ...script[2], practiceCoverage: "" }];
    script[1].hash = "R";
    invalidatePlaybookRuntimeIndex();
    void applyPreferredForPeriod(0);
  });
  const apply = page.getByRole("dialog", { name: "Apply Preferred" }).getByRole("button", { name: "Apply", exact: true });
  await apply.click();
  await expect(page.locator(".toast.show")).toContainText("Applied preferred fields");
  const rows = await page.evaluate(() => script.slice(1, 3));
  expect(rows[0]).toMatchObject({ hash: "R", defCoverage: "Original coverage", defFront: "Even" });
  expect(rows[1].defCoverage).toBeUndefined();
  await page.evaluate(() => { void applyPreferredFields(); });
  await expect(apply).toBeVisible();
  await page.evaluate(() => { script[4].notes = "Later edit"; });
  await apply.click();
  await expect(page.locator(".toast.show")).toContainText("Practice or Playbook changed");
  expect(await page.evaluate(() => script[4].hash)).toBeUndefined();
});
