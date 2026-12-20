const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const categoryId = "2nd-medium";
const otherId = "2nd-long";
const fill = (page) => page.locator(`#dashCleanupSection [data-action="dashFillCategoryFromGamePlan"][data-arg="${categoryId}"]`);
const picker = (page) => page.getByRole("dialog", { name: 'Fill "2nd Down Medium (4-6)" from Game Plan', exact: true });
const button = (page, label) => picker(page).getByRole("button", { name: label, exact: true });
const sheet = (page) => page.evaluate(([target, other]) => {
  const ids = (category, hash) => callSheet[category][hash].map((play) => play.id);
  return { left: ids(target, "left"), right: ids(target, "right"), other: ids(other, "left") };
}, [categoryId, otherId]);
const initial = { left: ["fill-duplicate"], right: [], other: ["fill-other"] };
const filled = { left: ["fill-duplicate", "fill-left"], right: ["fill-right"], other: ["fill-other"] };

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop Dashboard workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "callsheet");
  await page.evaluate(async ([target, other]) => {
    const source = { type: "Run", personnel: "11", formation: "Trips", preferredDown: "2", preferredDistance: "Medium" };
    plays = [
      { ...source, id: "fill-duplicate", play: "Existing Counter", preferredHash: "Right" },
      { ...source, id: "fill-left", play: "Boundary Sweep", preferredHash: "Left" },
      { ...source, id: "fill-right", play: "Field Power", preferredHash: "R" },
      { ...source, id: "fill-other", play: "Keep Other Category", preferredDistance: "Long" },
      { ...source, id: "fill-other-opponent", play: "Other Opponent", preferredHash: "Right" },
    ];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    const opponents = [
      { id: "fill-owls", name: "Fill Owls", plays: [] },
      { id: "fill-wolves", name: "Fill Wolves", plays: [] },
    ];
    tendenciesOpponents = opponents;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, {
      "Fill Owls": [plays[4].id],
      "Fill Wolves": [plays[4].id],
    }, { skipCloudAutoPush: true });
    setGameWeek(0, "Fill week");
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = plays.slice(0, 4);
    board.assignments.Pass = [plays[1]];
    board.hiddenBoxes = ["Run"];
    board.assignments[GP_HOLDING_ID] = [plays[4]];
    _gpSaveBoards({ "Fill Owls": board });
    callSheet[target] = { left: [copyPlayForCallSheet(plays[0])], right: [] };
    callSheet[other] = { left: [copyPlayForCallSheet(plays[3])], right: [] };
    csTargets[target] = 4;
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets, { localOnly: true });
    saveCallSheet({ localOnly: true });
    resetCallSheetHistoryBaseline();
    renderCallSheet();
  }, [categoryId, otherId]);
  await goToTab(page, "dashboard");
});

test("Dashboard Fill stages eligible calls and saves the exact hashes with Undo and reload", async ({ page }, info) => {
  const opener = fill(page);
  const dialog = picker(page);
  const cancel = button(page, "Cancel");
  const add = button(page, "Add Selected");
  const duplicate = dialog.getByRole("checkbox", { name: /Existing Counter/ });
  const left = dialog.getByRole("checkbox", { name: /Boundary Sweep/ });
  const right = dialog.getByRole("checkbox", { name: /Field Power/ });
  await expect(opener).toHaveText(/Fill \(3\)/);
  await opener.click();
  await expect(dialog).toBeVisible();
  await expect(page.locator("#dashFillPickerOverlay")).toHaveAttribute("data-layer-open", "true");
  await expect(cancel).toBeFocused();
  await expect(dialog).toContainText("3 plays from Fill Owls");
  await expect(dialog.getByRole("checkbox")).toHaveCount(3);
  await expect(duplicate).toBeDisabled();
  await expect(duplicate).toHaveAccessibleName(/already added/);
  await expect(left).toBeChecked();
  await expect(right).toBeChecked();
  await button(page, "Select None").click();
  await expect(dialog.locator("input:checked")).toHaveCount(0);
  const emptySelectionWarning = page.locator(".toast.show", { hasText: "Nothing selected." });
  await add.click();
  await expect(emptySelectionWarning).toBeVisible();
  await left.check();
  await expect(emptySelectionWarning).toHaveCount(0);
  await button(page, "Select None").click();
  await add.click();
  await expect(emptySelectionWarning).toBeVisible();
  await button(page, "Select All").press("Enter");
  await expect(left).toBeChecked();
  await expect(right).toBeChecked();
  await expect(duplicate).not.toBeChecked();
  await expect(emptySelectionWarning).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("dashboard-fill-selection.png"), animations: "disabled", scale: "css" });
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(await sheet(page)).toEqual(initial);

  const getRevision = () => page.evaluate(() => getGameWeek().artifactVersions.callsheet || 0);
  const previousRevision = await getRevision();
  await opener.click();
  await add.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".toast.show")).toHaveText(/Added 2 plays to "2nd Down Medium/);
  await expect(opener).toBeFocused();
  expect(await sheet(page)).toEqual(filled);
  expect(await getRevision()).toBe(previousRevision + 1);
  await goToTab(page, "callsheet");
  const category = page.locator(`#callSheetGrid [data-category="${categoryId}"]`);
  await expect(category.getByRole("group", { name: "Left Hash" })).toContainText("Boundary Sweep");
  await expect(category.getByRole("group", { name: "Right Hash" })).toContainText("Field Power");
  await expect(page.locator("#callsheetUndoBtn")).toBeEnabled({ timeout: 2200 });
  await page.locator("#callsheetUndoBtn").click();
  expect(await sheet(page)).toEqual(initial);
  await page.locator("#callsheetRedoBtn").click();
  expect(await sheet(page)).toEqual(filled);
  await page.screenshot({ path: info.outputPath("dashboard-fill-call-sheet.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await goToTab(page, "callsheet");
  await expect.poll(() => sheet(page)).toEqual(filled);
});

test("Dashboard Fill refuses a replaced Call Sheet target and Escape dismisses its retry", async ({ page }, info) => {
  const opener = fill(page);
  await opener.click();
  await expect(picker(page)).toBeVisible();
  await page.evaluate((id) => {
    callSheet[id] = { left: [{ id: "fill-newer", play: "Newer Call", type: "Run" }], right: [] };
    saveCallSheet({ localOnly: true });
    renderCallSheet();
  }, categoryId);
  await button(page, "Add Selected").click();
  const newer = { left: ["fill-newer"], right: [], other: ["fill-other"] };
  expect(await sheet(page)).toEqual(newer);
  await expect(page.locator(".toast.show")).toContainText(/Call Sheet.*changed/);
  await expect(picker(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.screenshot({ path: info.outputPath("dashboard-fill-stale-target.png"), animations: "disabled", scale: "css" });
  await opener.press("Enter");
  await expect(button(page, "Cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.reload();
  await goToTab(page, "callsheet");
  await expect.poll(() => sheet(page)).toEqual(newer);
});

test("Dashboard Fill distinguishes an approved variant and focuses Cleanup when the target is filled", async ({ page }) => {
  await page.evaluate((id) => {
    const base = plays.find((play) => play.id === "fill-right");
    base.personnelVariants = [{ id: "fill-heavy", personnel: "22", overrides: { formation: "Heavy Trips" } }];
    callSheet[id].right = [getEffectivePlayVariant(base, "fill-heavy")];
    csTargets[id] = 3;
    saveCallSheet({ localOnly: true });
    renderDashCallSheetCleanup();
  }, categoryId);
  await fill(page).click();
  const primary = picker(page).getByRole("checkbox", { name: /Field Power/ });
  await expect(primary).toBeEnabled();
  await button(page, "Select None").click();
  await primary.check();
  await button(page, "Add Selected").click();
  await expect(picker(page)).toHaveCount(0);
  await expect(fill(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Call Sheet Cleanup", exact: true })).toBeFocused();
  expect(await page.evaluate((id) => callSheet[id].right.map(({ id, personnelVariantId }) => [id, personnelVariantId || "base"]), categoryId))
    .toEqual([["fill-right", "fill-heavy"], ["fill-right", "base"]]);
});

test("Why is this here separates placement records from current editor matches", async ({ page }) => {
  await fill(page).click();
  await button(page, "Add Selected").click();
  await expect(picker(page)).toBeHidden();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  const row = (text) => page.locator('#callSheetGrid .callsheet-play[data-category="2nd-medium"]').filter({ hasText: text });
  const explanation = page.locator(".cs-placement-info");
  const show = async (text) => {
    await row(text).locator('[data-action="openCallSheetCellMenu"]').click();
    await explanation.getByText("Why is this here?").click();
  };
  await show("Existing Counter");
  await expect(explanation).toContainText("Original placement was not recorded");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    plays.find((play) => play.id === "fill-left").preferredDown = "3";
    invalidatePlaybookRuntimeIndex();
  });
  const before = await page.evaluate(() => JSON.stringify(callSheet));
  await show("Boundary Sweep");
  await expect(explanation).toContainText("Dashboard · Drafted call");
  await expect(explanation).toContainText("Matched at placement · Down 2 + Medium");
  await expect(explanation).toContainText("Down 2 + Medium · No match");
  await expect(explanation).toContainText("Down · 3");
  expect(await page.evaluate(() => JSON.stringify(callSheet))).toBe(before);
});

test("Game-week coverage counts actual placements once across visible and hidden buckets", async ({ page }) => {
  await page.evaluate(() => {
    script = [{ ...plays[1], reps: 4 }, { ...plays[1], reps: 1 }, plays[4]];
    wristbandCards = [{ data: [plays[1], plays[1], plays[4], null] }];
    saveInstallationData({ installed: { personnel: ["11"], formation: ["Trips"], play: [plays[2].play] } });
    renderGamePlanSummary();
  });
  const panel = page.locator("#dashGamePlanSection .dash-plan-coverage");
  await expect(panel).toContainText("4 matched calls");
  const tile = (name) => panel.locator("button").filter({ hasText: name });
  await expect(tile("Practice")).toContainText("1/4");
  await expect(tile("Installed")).toContainText("1/4");
  await expect(tile("Call Sheet")).toContainText("2/4");
  await expect(tile("Wristband")).toContainText("1/4");
  await expect(tile("Plan Health")).toContainText("%");
  await page.evaluate(() => {
    callSheetSettings.hiddenCategoryIds = ["2nd-long"];
    plays[1].personnelVariants = [{ id: "heavy", personnel: "22" }];
    for (const cell of [0, 1]) cellCustomizations[getWristbandCellCustomizationKey(0, cell)] = { personnelVariantId: "heavy" };
    renderGamePlanSummary();
  });
  await expect(tile("Call Sheet")).toContainText("1/4");
  await expect(tile("Wristband")).toContainText("0/4");
  await tile("Practice").click();
  await expect(page.locator("#script.panel.active")).toBeVisible();
});
