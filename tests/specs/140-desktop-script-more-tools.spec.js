const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable loopback practice scripts.");

const first = "East <Scout> Install";
const second = "West Install";
const archived = "Withdrawn Practice";
const current = "Current Install";
const date = "2026-12-09";
const scriptList = (page) => page.getByTestId("script-plays");
const toolbar = (page) => page.getByRole("group", { name: "Primary script actions" });
const hub = (page) => page.getByRole("dialog", { name: "Practice Script actions", exact: true });
const tools = (page) => page.getByRole("dialog", { name: "Workspace tools", exact: true });
const more = (page) => tools(page).getByRole("button", { name: /More Tools/ });
const notice = (page, title) => page.getByRole("dialog", { name: title, exact: true });

const period = (id, label, minutes = 8) => ({ id, isSeparator: true, label, minutes });
const call = (id, formation, play, reps = 1) => ({
  id, formation, play, reps, type: "Run", mediaId: `media-${id}`, playbookId: `source-${id}`,
});
const record = (id, name, plays, options = {}) => ({
  id, name, date, plays, savedAt: "2026-12-09T12:00:00Z", playerVisible: false, ...options,
});

const firstRecord = record("east-install", first, [
  period("east-period", "East Team"),
  call("east-shared", "Trips", "Shared Call"),
  call("east-drive", "Doubles", "Drive <Check>", 2),
]);
const secondRecord = record("west-install", second, [
  period("west-period", "West Team"),
  call("west-shared", "Trips", "Shared Call"),
  call("west-power", "Bunch", "Power"),
]);
const archivedRecord = record("archived-install", archived, [], { deletedAt: "2026-12-09T12:30:00Z" });
const originalRows = [
  period("p1", "First Team", 7),
  call("current-shared", "Trips", "Shared Call", 3),
  call("current-zone", "Bunch", "Zone"),
  period("p2", "Second Team", 9),
  call("current-slice", "Doubles", "Slice"),
  call("current-counter", "Wing", "Counter", 2),
  period("p3", "Water Break", 4),
];
const originalOrder = ["First Team", "Trips Shared Call", "Bunch Zone", "Second Team", "Doubles Slice", "Wing Counter", "Water Break"];

function rowOrder(page) {
  return scriptList(page).locator(".ph-label-input, .full-call").evaluateAll((elements) =>
    elements.map((element) => element.value ?? element.textContent.trim()));
}

function savedRows(page, id) {
  return page.evaluate((recordId) => getSavedScripts({ repair: false }).find((entry) => entry.id === recordId)?.plays, id);
}

async function seed(page, records, rows = originalRows) {
  await page.evaluate(({ records, rows }) => {
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, records)) throw new Error("Could not seed saved scripts");
    script = rows;
    renderScript();
    loadSavedScriptsList();
  }, { records, rows });
}

async function openTools(page) {
  await toolbar(page).getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await hub(page).getByRole("button", { name: "Workspace Tools", exact: true }).press("Enter");
  await expect(tools(page)).toBeVisible();
}

async function openMoreAction(page, name, pointer = false) {
  await more(page).press("Enter");
  const item = page.getByRole("menuitem", { name, exact: true });
  if (pointer) await item.click();
  else await item.press("Enter");
}

async function openHistory(page) {
  const summary = tools(page).locator('[data-script-tools-section="history"] summary');
  if (!await summary.evaluate((element) => element.parentElement.open)) await summary.press("Enter");
  return {
    undo: tools(page).getByRole("button", { name: "Undo", exact: true }),
    redo: tools(page).getByRole("button", { name: "Redo", exact: true }),
  };
}

async function saveWorkingPractice(page) {
  await page.getByRole("textbox", { name: "Practice Title" }).fill(current);
  await page.locator("#scriptDate").fill(date);
  await toolbar(page).getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(page.locator(".toast.show").filter({ hasText: `"${current}" saved` })).toBeVisible();
  return page.evaluate((title) => getActiveSavedScripts({ repair: false }).find((entry) => entry.name === title).id, current);
}

async function reloadWorkingPractice(page) {
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await toolbar(page).getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await hub(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await notice(page, "Load practice script").getByRole("button", { name: /^Current Install/ }).press("Enter");
  await expect(notice(page, "Load practice script")).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Practice Title" })).toHaveValue(current);
  await expect(page.locator("#scriptDate")).toHaveValue(date);
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script Tools only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
});

test("Compare and Merge use the active Practice Library and return focus from their empty states", async ({ page }) => {
  await seed(page, [archivedRecord]);
  await openTools(page);
  await openMoreAction(page, "Merge From Script");
  const noMerge = notice(page, "Merge");
  await expect(noMerge).toContainText("No saved scripts to merge from.", { timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(noMerge).toBeHidden();
  await expect(more(page)).toBeFocused();

  await seed(page, [firstRecord, archivedRecord]);
  await openMoreAction(page, "Compare Scripts", true);
  const noCompare = notice(page, "Compare Scripts");
  await expect(noCompare).toContainText("Need at least 2 saved scripts to compare.", { timeout: 3000 });
  await noCompare.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(noCompare).toBeHidden();
  await expect(more(page)).toBeFocused();
  await expect.poll(() => rowOrder(page)).toEqual(originalOrder);
});

test("Compare Scripts can cancel either picker and reports the exact visible differences", async ({ page }, info) => {
  await seed(page, [firstRecord, secondRecord]);
  await openTools(page);
  const picker = notice(page, "Compare Scripts");
  await openMoreAction(page, "Compare Scripts");
  await expect(picker.getByRole("button", { name: first, exact: true })).toBeFocused();
  await picker.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(picker).toBeHidden();
  await expect(more(page)).toBeFocused();

  await openMoreAction(page, "Compare Scripts");
  await picker.getByRole("button", { name: first, exact: true }).press("Enter");
  await expect(picker).toContainText("Select second script:");
  await expect(picker.getByRole("button", { name: first, exact: true })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: second, exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(more(page)).toBeFocused();

  await openMoreAction(page, "Compare Scripts", true);
  await picker.getByRole("button", { name: first, exact: true }).click();
  await picker.getByRole("button", { name: second, exact: true }).press("Enter");
  const report = page.getByRole("dialog", { name: /Script Comparison/ });
  await expect(report.locator(".custom-modal-body p")).toHaveText([
    "📊 SCRIPT COMPARISON", `"${first}" vs "${second}"`, "========================================",
    "Total Plays: 2 vs 2", "Common: 1", `Only in "${first}": 1`, `Only in "${second}": 1`,
    `--- Only in "${first}" ---`, "• Doubles Drive <Check>", `--- Only in "${second}" ---`, "• Bunch Power",
  ], { timeout: 3000 });
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("script-comparison.png"), scale: "css", animations: "disabled" });
  await report.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(report).toBeHidden();
  await expect(more(page)).toBeFocused();
  await expect.poll(() => rowOrder(page)).toEqual(originalOrder);
  expect(await savedRows(page, firstRecord.id)).toEqual(firstRecord.plays);
  expect(await savedRows(page, secondRecord.id)).toEqual(secondRecord.plays);
  await expect((await openHistory(page)).undo).toBeDisabled();
});

test("Merge adds all reps or only unique calls and preserves the named practice through undo and reload", async ({ page }, info) => {
  const mergeSource = { ...firstRecord, name: "East Install", plays: [
    ...firstRecord.plays.slice(0, 2),
    call("east-drive", "Doubles", "Drive", 2),
    call("east-repeat", "Doubles", "Drive", 5),
    call("east-other", "Bunch", "Drive", 3),
  ] };
  await seed(page, [mergeSource]);
  const targetId = await saveWorkingPractice(page);
  await openTools(page);
  const picker = notice(page, "Merge From Script");
  const choices = notice(page, "Merge Options");

  await openMoreAction(page, "Merge From Script");
  await picker.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(picker).toBeHidden();
  await expect(more(page)).toBeFocused();
  const chooseSource = async () => {
    await openMoreAction(page, "Merge From Script");
    await picker.getByRole("button", { name: mergeSource.name, exact: true }).press("Enter");
    await expect(choices.getByRole("button", { name: "Merge ALL (4)", exact: true })).toBeFocused();
  };
  await chooseSource();
  await choices.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(choices).toBeHidden();
  await expect(more(page)).toBeFocused();
  await expect.poll(() => rowOrder(page)).toEqual(originalOrder);
  const history = await openHistory(page);
  await expect(history.undo).toBeDisabled();

  await chooseSource();
  await choices.getByRole("button", { name: "Merge ALL (4)", exact: true }).press("Enter");
  await expect(choices).toBeHidden();
  await expect(more(page)).toBeFocused();
  await expect.poll(() => rowOrder(page)).toEqual([
    ...originalOrder, "Trips Shared Call", "Doubles Drive", "Doubles Drive", "Bunch Drive",
  ]);
  await history.undo.press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(originalOrder);
  await history.redo.press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    ...originalOrder, "Trips Shared Call", "Doubles Drive", "Doubles Drive", "Bunch Drive",
  ]);
  await history.undo.press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(originalOrder);

  await chooseSource();
  await choices.getByRole("button", { name: "Only unique plays", exact: true }).press("Enter");
  const uniqueOrder = [...originalOrder, "Doubles Drive", "Bunch Drive"];
  await expect.poll(() => rowOrder(page), { timeout: 3000 }).toEqual(uniqueOrder);
  await expect(more(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tools(page)).toBeHidden();
  await page.screenshot({ path: info.outputPath("script-merged-unique.png"), scale: "css", animations: "disabled" });

  await expect.poll(async () => (await savedRows(page, targetId)).length).toBe(9);
  const saved = await savedRows(page, targetId);
  expect(saved.slice(0, originalRows.length)).toEqual(originalRows);
  expect(saved.slice(-2)).toMatchObject([
    { play: "Drive", formation: "Doubles", reps: 2, mediaId: "media-east-drive" },
    { play: "Drive", formation: "Bunch", reps: 3, mediaId: "media-east-other" },
  ]);
  expect(new Set(saved.map((row) => row.id)).size).toBe(saved.length);
  expect(await savedRows(page, mergeSource.id)).toEqual(mergeSource.plays);

  await reloadWorkingPractice(page);
  await expect.poll(() => rowOrder(page)).toEqual(uniqueOrder);
  await openTools(page);
  await chooseSource();
  await choices.getByRole("button", { name: "Only unique plays", exact: true }).press("Enter");
  await expect(page.locator(".toast.show").filter({ hasText: "No new plays to merge" })).toBeVisible();
  await expect.poll(() => rowOrder(page)).toEqual(uniqueOrder);
  await expect((await openHistory(page)).undo).toBeDisabled();
  expect(await savedRows(page, targetId)).toEqual(saved);
});

test("Shuffle keeps each period's calls and metadata through undo, redo and reload", async ({ page }, info) => {
  await seed(page, [], [period("p3", "Water Break", 4)]);
  await openTools(page);
  await openMoreAction(page, "Shuffle");
  await expect(page.locator("#scriptSortStatus")).toHaveText("No plays to shuffle");
  await expect(more(page)).toBeFocused();
  await expect((await openHistory(page)).undo).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(tools(page)).toBeHidden();

  await seed(page, []);
  const targetId = await saveWorkingPractice(page);
  await openTools(page);
  await more(page).press("Enter");
  const shuffle = page.getByRole("menuitem", { name: "Shuffle", exact: true });
  // Keep the random draw deterministic just for this real click.
  await shuffle.evaluate((menuItem) => {
    menuItem.addEventListener("click", () => {
      const random = Math.random;
      Math.random = () => 0;
      setTimeout(() => { Math.random = random; }, 0);
    }, { once: true, capture: true });
  });
  await shuffle.click();
  await expect(page.locator("#scriptSortStatus")).toHaveText("Shuffled within periods");
  await expect(more(page)).toBeFocused();
  const shuffledRows = [originalRows[0], originalRows[2], originalRows[1], originalRows[3], originalRows[5], originalRows[4], originalRows[6]];
  const shuffledOrder = ["First Team", "Bunch Zone", "Trips Shared Call", "Second Team", "Wing Counter", "Doubles Slice", "Water Break"];
  await expect.poll(() => rowOrder(page)).toEqual(shuffledOrder);
  const { undo, redo } = await openHistory(page);
  await undo.press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(originalOrder);
  await expect(undo).toBeDisabled();
  await redo.press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(shuffledOrder);
  await expect(redo).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(tools(page)).toBeHidden();
  await page.screenshot({ path: info.outputPath("script-shuffled-periods.png"), scale: "css", animations: "disabled" });

  await expect.poll(() => savedRows(page, targetId)).toEqual(shuffledRows);
  await reloadWorkingPractice(page);
  await expect.poll(() => rowOrder(page)).toEqual(shuffledOrder);
});
