const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const calls = [
  { id: "audit-run", play: "Audit Power", formation: "Ace", personnel: "11", type: "Run" },
  { id: "audit-pass", play: "Audit Flood", formation: "Trips", personnel: "12", type: "Pass" },
  { id: "audit-custom", play: "Audit Counter", formation: "Ace", personnel: "11", type: "Run" },
];

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Requires a disposable desktop workspace.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "gameplan");
  await page.evaluate(async (fixture) => {
    plays = fixture;
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [{ ...plays[0] }];
    board.assignments.Pass = [{ ...plays[1] }];
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true });
    renderGamePlan();
  }, calls);
});

const box = (page, id) => page.locator(`#gpBoxes .gp-box[data-box-id="${id}"]`);
const boxAction = (page, id, action) => box(page, id).locator(`[data-action="${action}"]:visible`);
const actions = (page) => page.locator("#gameplan .gp-cmd-actions .page-actions-open-btn");
const order = (page) => page.locator("#gpBoxes .gp-box").evaluateAll((elements) => elements.map((element) => element.dataset.boxId));

async function boardAction(page, name) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).click();
}

async function addBucket(page, name, id = name) {
  await boardAction(page, "Add Bucket");
  const picker = page.getByRole("dialog", { name: /Add Bucket/, includeHidden: true });
  await picker.getByRole("button", { name: /Must Haves/ }).click();
  const prompt = page.getByRole("dialog", { name: /Must Haves/ });
  const input = prompt.getByRole("textbox");
  await expect(input).toBeFocused();
  await input.fill(name);
  await expect(picker).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(name);
  await prompt.getByRole("button", { name: "OK", exact: true }).click();
  await expect(box(page, id)).toBeVisible();
}

async function promptBox(page, id, action, title, value) {
  await boxAction(page, id, action).press("Enter");
  const prompt = page.getByRole("dialog", { name: title });
  await prompt.getByRole("textbox").fill(value);
  await prompt.getByRole("button", { name: "OK", exact: true }).click();
}

test("Game Plan bucket structure preserves calls, notes, targets and matching rules", async ({ page }, testInfo) => {
  await boardAction(page, "Add Bucket");
  await page.getByRole("dialog", { name: /Add Bucket/ }).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator("#gpBoxes .gp-box")).toHaveCount(9);
  const id = "Audit Situations";
  await addBucket(page, id);
  await boxAction(page, id, "addPlayToGamePlanBox").click();
  await page.getByRole("dialog", { name: "Add Play", exact: true }).getByRole("button", { name: /Audit Counter/ }).click();
  await expect(box(page, id).locator(".gp-box-play-call")).toContainText("Audit Counter");
  await promptBox(page, id, "renameAnyGamePlanBox", /Rename Box/, "Red Zone Review");
  await promptBox(page, id, "setGamePlanBoxTarget", "Box Target", "4");
  await promptBox(page, id, "editGamePlanBoxNote", "Box Note", "Look for late safety rotation");
  await expect(box(page, id).locator(".gp-box-count")).toHaveText("1/4");
  await expect(box(page, id).locator(".gp-box-note")).toContainText("Look for late safety rotation");

  const matching = () => page.getByRole("dialog", { name: /Matching Rules.*Red Zone Review/ });
  await boxAction(page, id, "editGamePlanBoxMatching").press("Enter");
  await matching().locator('input[data-meta-field="down"][value="3"]').check();
  await matching().locator('input[data-meta-field="type"][value="Run"]').check();
  await matching().locator("#gpMetaKeyPlayer").fill("Running Back");
  await matching().locator("#gpMetaKeyword").fill("counter | power");
  await matching().locator("#gpMetaCsCategory").selectOption("goal-line");
  await matching().getByRole("button", { name: "Save", exact: true }).click();
  await expect(boxAction(page, id, "editGamePlanBoxMatching")).toHaveClass(/gp-btn-active/);

  await boxAction(page, id, "hideGamePlanBox").click();
  await expect(box(page, id)).toHaveCount(0);
  await boardAction(page, "Manage Buckets");
  const manage = page.getByRole("dialog", { name: "Manage Box Visibility" });
  const item = manage.locator(`input[data-box-id="${id}"]`);
  await expect(item).not.toBeChecked();
  await item.check();
  await manage.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(box(page, id)).toHaveCount(0);
  await boardAction(page, "Manage Buckets");
  await item.check();
  await manage.getByRole("button", { name: "Save", exact: true }).click();
  await expect(box(page, id).locator(".gp-box-play-call")).toContainText("Audit Counter");

  const disclosure = box(page, id).locator(".gp-box-title");
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await disclosure.press("Enter");
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect(disclosure).toBeFocused();
  await expect(box(page, id)).toHaveClass(/is-collapsed/);
  await page.reload();
  await goToTab(page, "gameplan");
  await expect(box(page, id)).toHaveClass(/is-collapsed/);
  await expect(box(page, id).locator(".gp-box-title")).toContainText("Red Zone Review");
  await expect(box(page, id).locator(".gp-box-count")).toHaveText("1/4");
  await expect(box(page, id).locator(".gp-box-note")).toContainText("Look for late safety rotation");
  await boxAction(page, id, "editGamePlanBoxMatching").press("Enter");
  await expect(matching().locator('input[data-meta-field="down"][value="3"]')).toBeChecked();
  await expect(matching().locator('input[data-meta-field="type"][value="Run"]')).toBeChecked();
  await expect(matching().locator("#gpMetaKeyPlayer")).toHaveValue("Running Back");
  await expect(matching().locator("#gpMetaKeyword")).toHaveValue("counter | power");
  await expect(matching().locator("#gpMetaCsCategory")).toHaveValue("goal-line");
  await page.screenshot({ path: testInfo.outputPath("matching-rules-persisted.png"), animations: "disabled", scale: "css" });
  await matching().getByRole("button", { name: "Clear All", exact: true }).click();
  await matching().getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(boxAction(page, id, "editGamePlanBoxMatching")).toHaveClass(/gp-btn-active/);

  await boardAction(page, "Collapse All");
  await expect(page.locator("#gpBoxes .gp-box:not(.is-collapsed)")).toHaveCount(0);
  await boardAction(page, "Expand All");
  await expect(page.locator("#gpBoxes .gp-box.is-collapsed")).toHaveCount(0);
  await boxAction(page, id, "clearGamePlanBox").click();
  const clear = page.getByRole("dialog", { name: "Clear Box" });
  await clear.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(box(page, id).locator(".gp-box-play-call")).toContainText("Audit Counter");
  await boxAction(page, id, "clearGamePlanBox").click();
  await clear.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(box(page, id).locator(".gp-box-count")).toHaveText("0/4");
  await expect(box(page, "Run").locator(".gp-box-play-call")).toContainText("Audit Power");
  await expect(box(page, "Pass").locator(".gp-box-play-call")).toContainText("Audit Flood");

  await boxAction(page, id, "deleteGamePlanBox").click();
  const remove = page.getByRole("dialog", { name: "Delete Box" });
  await remove.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(box(page, id)).toBeVisible();
  await boxAction(page, id, "deleteGamePlanBox").click();
  await remove.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(box(page, id)).toHaveCount(0);
  await addBucket(page, id);
  await expect(box(page, id).locator(".gp-box-count")).toHaveText("0");
  await expect(box(page, id).locator(".gp-box-note")).toHaveCount(0);
  await expect(boxAction(page, id, "editGamePlanBoxMatching")).not.toHaveClass(/gp-btn-active/);
});

test("Game Plan Smart Detect saves common rules and Save clears every matching field", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    const common = { preferredDown: "2;2", preferredDistance: "Medium", preferredSituation: "Opener", preferredFieldPosition: "Green" };
    board.assignments.Run = [
      { ...plays[0], ...common, type: "Play Pass", practiceCoverage: "Cov 3" },
      { ...plays[1], ...common, type: "play action", practiceCoverage: "Cover 3" },
      { ...plays[2], preferredDown: "4;4", preferredDistance: "Long", type: "Run", practiceCoverage: "Cover 1" },
    ];
    board.boxMeta.Run = { criteria: { down: ["1"], keyword: "counter", keyPlayer: "Jordan" }, callSheetCategoryId: "goal-line" };
    board.boxMeta.Pass = { criteria: { down: ["3"] }, callSheetCategoryId: "base-pass" };
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true });
    renderGamePlan();
  });
  const opener = boxAction(page, "Run", "editGamePlanBoxMatching");
  const matching = page.getByRole("dialog", { name: "Matching Rules — Run" });
  const activeChecks = () => matching.locator("input[data-meta-field]:checked").evaluateAll((checks) =>
    checks.map((check) => `${check.dataset.metaField}:${check.value}`));
  const detect = matching.locator("#gpMetaSmartBtn");
  const save = matching.getByRole("button", { name: "Save", exact: true });
  const inferred = ["down:2", "distance:medium", "situation:opener", "fieldPosition:green", "type:Play Action", "coverage:cover 3"];
  await opener.click();
  await detect.click();
  expect(await activeChecks()).toEqual(inferred);
  await expect(matching.locator("#gpMetaCsCategory")).toHaveValue("goal-line");
  await expect(matching.locator("#gpMetaKeyword")).toHaveValue("counter");
  await expect(matching.locator("#gpMetaKeyPlayer")).toHaveValue("Jordan");
  await page.screenshot({ path: testInfo.outputPath("matching-smart-detect.png"), animations: "disabled", scale: "css" });
  await save.click();
  await expect(matching).toBeHidden();
  await expect(opener).toBeFocused();
  await page.reload();
  await goToTab(page, "gameplan");
  await opener.click();
  expect(await activeChecks()).toEqual(inferred);
  await matching.getByRole("button", { name: "Clear All", exact: true }).press("Enter");
  expect(await activeChecks()).toEqual([]);
  for (const control of ["#gpMetaCsCategory", "#gpMetaKeyword", "#gpMetaKeyPlayer"]) {
    await expect(matching.locator(control)).toHaveValue("");
  }
  await save.click();
  await expect(matching).toBeHidden();
  await page.reload();
  await goToTab(page, "gameplan");
  await expect(opener).not.toHaveClass(/gp-btn-active/);
  await expect(boxAction(page, "Pass", "editGamePlanBoxMatching")).toHaveClass(/gp-btn-active/);
  await opener.click();
  expect(await activeChecks()).toEqual([]);
  expect(await page.evaluate(() => _gpEnsureBoard().assignments.Run.map(({ id }) => id))).toEqual(calls.map(({ id }) => id));
});

test("Game Plan Manage Buckets stages visibility and saves exact default and custom memberships", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.customBoxes = [{ id: "Visibility Custom", label: "Visibility Custom" }, { id: "Hidden Custom", label: "Hidden Custom" }];
    board.hiddenBoxes = ["Pass", "Hidden Custom"];
    board.assignments["Visibility Custom"] = [plays[2]];
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true });
    renderGamePlan();
  });
  const baseline = await order(page);
  const manage = page.getByRole("dialog", { name: "Manage Box Visibility" });
  const checked = () => manage.locator(".gp-mgb-cb:checked").evaluateAll((inputs) => inputs.map((input) => input.dataset.boxId));
  const rowOpacity = () => manage.locator(".gp-mgb-row").evaluateAll((rows) =>
    rows.map((row) => getComputedStyle(row).opacity));
  await boardAction(page, "Manage Buckets");
  await expect(manage).toBeVisible();
  const all = await manage.locator(".gp-mgb-cb").evaluateAll((inputs) => inputs.map((input) => input.dataset.boxId));
  await manage.getByRole("button", { name: /Hide All Defaults/ }).click();
  expect(await checked()).toEqual(["Visibility Custom"]);
  await manage.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => order(page)).toEqual(baseline);

  await boardAction(page, "Manage Buckets");
  await manage.getByRole("button", { name: /Hide All Defaults/ }).press("Enter");
  expect(await checked()).toEqual(["Visibility Custom"]);
  expect(await rowOpacity()).toEqual(all.map((id) => id === "Visibility Custom" ? "1" : "0.5"));
  await page.screenshot({ path: testInfo.outputPath("manage-defaults-hidden.png"), animations: "disabled", scale: "css" });
  await manage.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => order(page)).toEqual(["__holding", "Visibility Custom"]);
  await page.reload();
  await goToTab(page, "gameplan");
  await expect.poll(() => order(page)).toEqual(["__holding", "Visibility Custom"]);
  await boardAction(page, "Manage Buckets");
  await manage.getByRole("button", { name: /Show All/ }).click();
  expect(await checked()).toEqual(all);
  expect(await rowOpacity()).toEqual(all.map(() => "1"));
  await page.screenshot({ path: testInfo.outputPath("manage-all-shown.png"), animations: "disabled", scale: "css" });
  await manage.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => order(page)).toEqual(["__holding", ...all]);
  await page.reload();
  await goToTab(page, "gameplan");
  await expect.poll(() => order(page)).toEqual(["__holding", ...all]);
  await expect(box(page, "Run").locator(".gp-box-play-call")).toContainText("Audit Power");
  await expect(box(page, "Pass").locator(".gp-box-play-call")).toContainText("Audit Flood");
  await expect(box(page, "Visibility Custom").locator(".gp-box-play-call")).toContainText("Audit Counter");
});

test("Game Plan reorder follows bucket identity and shows current labels", async ({ page }, testInfo) => {
  await addBucket(page, "Run", "Run 2");
  const custom = box(page, "Run 2");
  await expect(custom).toBeVisible();
  await promptBox(page, "Pass", "renameAnyGamePlanBox", /Rename Box/, "Dropback Calls");

  const original = await order(page);
  await boardAction(page, "Reorder Buckets");
  const reorder = page.getByRole("dialog", { name: /Reorder Boxes/ });
  await expect(reorder.locator(".order-value").filter({ hasText: "Dropback Calls" })).toBeVisible();
  await expect(reorder.getByRole("button", { name: "Move Run (Run 2) up", exact: true })).toBeVisible();
  await reorder.locator(".reorder-modal-item").last().locator('[data-reorder-move="up"]').press("Enter");
  await reorder.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => order(page)).toEqual(original);
  await boardAction(page, "Reorder Buckets");
  await reorder.locator(".reorder-modal-item").last().locator('[data-reorder-move="up"]').press("Enter");
  await page.screenshot({ path: testInfo.outputPath("identified-reorder.png"), animations: "disabled", scale: "css" });
  await reorder.getByRole("button", { name: /Save Order/ }).click();
  const expected = original.slice();
  [expected[expected.length - 2], expected[expected.length - 1]] = [expected.at(-1), expected.at(-2)];
  await expect.poll(() => order(page)).toEqual(expected);
  await expect(actions(page)).toBeFocused();
  await expect(box(page, "Run").locator(".gp-box-play-call")).toContainText("Audit Power");
  await expect(box(page, "Pass").locator(".gp-box-play-call")).toContainText("Audit Flood");

  await boardAction(page, "Manage Buckets");
  const manage = page.getByRole("dialog", { name: "Manage Box Visibility" });
  await expect(manage.locator(".gp-mgb-label").filter({ hasText: "Dropback Calls" })).toBeVisible();
  await manage.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  await goToTab(page, "gameplan");
  await expect.poll(() => order(page)).toEqual(expected);
});

test("Game Plan bucket confirmations protect replacement and opponent boards", async ({ page }) => {
  await boxAction(page, "Run", "clearGamePlanBox").click();
  const clear = page.getByRole("dialog", { name: "Clear Box" });
  await expect(clear).toBeVisible();
  const replacement = await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Replacement draft";
    board.assignments.Run = [{ ...plays[2] }];
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    renderGamePlan();
    return _gpLoadBoards();
  });
  await clear.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear).toBeHidden();
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(replacement);
  await expect(page.locator(".toast")).toContainText("Review the current bucket before clearing it.");

  await addBucket(page, "Audit Matchup");
  await boxAction(page, "Audit Matchup", "deleteGamePlanBox").click();
  const remove = page.getByRole("dialog", { name: "Delete Box" });
  await expect(remove).toBeVisible();
  const opponentBoards = await page.evaluate(() => {
    const original = _gpActiveOpponentKey();
    const boards = _gpLoadBoards();
    const next = "Audit Opponent";
    boards[next] = boards[original];
    _gpSaveBoards(boards);
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { ...getGameWeek(), opponentName: next });
    renderGamePlan();
    return _gpLoadBoards();
  });
  await remove.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(remove).toBeHidden();
  expect(await page.evaluate(() => _gpLoadBoards())).toEqual(opponentBoards);
  await expect(page.locator(".toast")).toContainText("Review the current bucket before deleting it.");
});
