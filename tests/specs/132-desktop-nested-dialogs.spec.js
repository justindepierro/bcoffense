const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1181, height: 630 }, actionTimeout: 8_000 });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Requires a disposable desktop workspace.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
});

async function confirmKeyboardLoop(page, first, last) {
  await expect(first).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(last).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
}

async function expectReachable(page, button) {
  await expect(button).toBeInViewport({ ratio: 0.95 });
  await assertNoHorizontalOverflow(page);
}

test("New Script keeps the dirty practice and Workspace Tools through Cancel and Escape", async ({ page }, info) => {
  const practice = "Friday draft with unsaved counter changes";
  const call = "Friday Audit Counter";
  await goToTab(page, "script");
  await page.evaluate((call) => {
    script = [
      { isSeparator: true, id: "audit-tools-team", label: "Friday Team" },
      { id: "audit-tools-counter", formation: "Trips", play: call, type: "Run", personnel: "11", reps: 3 },
    ];
    renderScript();
  }, call);
  const practiceTitle = page.getByRole("textbox", { name: "Practice Title" });
  await practiceTitle.fill(practice);
  const actions = page.getByRole("group", { name: "Primary script actions" }).getByRole("button", { name: "Actions" });
  await actions.press("Enter");
  await page.getByRole("button", { name: "Workspace Tools", exact: true }).press("Enter");
  const tools = page.getByRole("dialog", { name: "Workspace tools" });
  await expect(tools.getByRole("button", { name: "Close script tools", exact: true })).toBeFocused();
  const newScript = tools.getByTestId("clear-script");
  await expect(newScript).toBeVisible();
  const choice = page.getByRole("dialog", { name: "New Script", exact: true });
  const saveAndNew = choice.getByRole("button", { name: /Save & New/ });
  const cancel = choice.getByRole("button", { name: "Cancel", exact: true });

  await newScript.click();
  await expect(choice).toBeVisible();
  await expectReachable(page, cancel);
  await confirmKeyboardLoop(page, saveAndNew, cancel);
  await page.screenshot({ path: info.outputPath("short-desktop-new-script-choice.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(choice).toBeHidden();
  await expect(tools).toBeVisible();
  await expect(newScript).toBeFocused();
  await expect(practiceTitle).toHaveValue(practice);

  await newScript.press("Enter");
  await cancel.press("Enter");
  await expect(choice).toBeHidden();
  await expect(tools).toBeVisible();
  await expect(newScript).toBeFocused();
  expect(await page.evaluate(() => script.filter((item) => !item.isSeparator).map((item) => [item.play, item.reps])))
    .toEqual([[call, 3]]);

  await newScript.press("Enter");
  await expect(choice).toBeVisible();
  await page.evaluate(() => { script[1].reps = 4; markScriptDirty(); });
  await choice.getByRole("button", { name: /New Without Saving/ }).press("Enter");
  await expect(choice).toBeHidden();
  await expect(newScript).toBeFocused();
  await expect(practiceTitle).toHaveValue(practice);
  expect(await page.evaluate(() => script[1].reps)).toBe(4);

  await newScript.press("Enter");
  await page.evaluate(() => {
    const write = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key !== STORAGE_KEYS.SAVED_SCRIPTS) return write.call(this, key, ...args);
      storageManager.set = write;
      return false;
    };
  });
  await saveAndNew.press("Enter");
  await expect(choice).toBeHidden();
  await expect(tools).toBeVisible();
  await expect(newScript).toBeFocused();
  await expect(practiceTitle).toHaveValue(practice);
  expect(await page.evaluate(() => getSavedScripts({ repair: false }).filter((record) => record.name === document.getElementById("scriptName").value)))
    .toEqual([]);

  await newScript.press("Enter");
  await saveAndNew.press("Enter");
  await expect(choice).toBeHidden();
  await expect(practiceTitle).toHaveValue("Practice Script");
  expect(await page.evaluate(({ practice, call }) => {
    const saved = getSavedScripts({ repair: false }).find((record) => record.name === practice);
    return saved?.plays.find((play) => play.play === call)?.reps;
  }, { practice, call })).toBe(4);
  await expect(page.locator("#scriptPlays .full-call")).toHaveCount(0);

  await tools.getByRole("button", { name: "Close script tools", exact: true }).press("Enter");
  const discardedName = "Disposable unfinished practice";
  await practiceTitle.fill(discardedName);
  await actions.press("Enter");
  await page.getByRole("button", { name: "Workspace Tools", exact: true }).press("Enter");
  await newScript.press("Enter");
  await choice.getByRole("button", { name: /New Without Saving/ }).press("Enter");
  await expect(newScript).toBeFocused();
  await expect(practiceTitle).toHaveValue("Practice Script");
  expect(await page.evaluate(() => getSavedScripts({ repair: false }).map((record) => record.name))).toEqual([practice]);
});

test("Index Card duplicate-name choice returns to the Library and saves only the selected copy", async ({ page }, info) => {
  const oldName = "Friday & Saturday Calls";
  const newDraft = "Sunday Call Card Draft";
  await goToTab(page, "callsheet");
  await page.evaluate(({ oldName, newDraft }) => {
    const oldCard = _csNewCard(oldName);
    oldCard.libraryId = "nested-audit-existing";
    oldCard.libraryName = oldName;
    oldCard.front.push({ id: "friday-look", label: "Friday situation" });
    const draft = _csNewCard(newDraft);
    draft.front.push({ id: "sunday-look", label: "Sunday situation" });
    callSheetSettings.indexCards = [oldCard, draft];
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [
      { id: oldCard.libraryId, name: oldName, card: _csSnapshotIndexCard(oldCard) },
    ]);
    saveCallSheetSettings();
  }, { oldName, newDraft });
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator(".cs-index-main-tabs").getByRole("button", { name: newDraft, exact: true }).click();
  const more = page.getByRole("button", { name: "More card actions" });
  await more.press("Enter");
  await page.getByRole("button", { name: /Open card library$/ }).press("Enter");
  const library = page.getByRole("dialog", { name: /Index Card Library/ });
  const input = library.getByRole("textbox", { name: "Index Card name" });
  await expect(input).toBeFocused();
  await input.fill(oldName);
  const link = library.getByRole("button", { name: /Save & link/ });
  const choice = page.getByRole("dialog", { name: "Save Index Card" });
  const update = choice.getByRole("button", { name: "Update saved copy", exact: true });
  const cancel = choice.getByRole("button", { name: "Cancel", exact: true });
  const libraryContents = () => page.evaluate(() =>
    storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, []).map((entry) => ({
      id: entry.id, name: entry.name, situation: entry.card.front[0].label,
    })));
  const previous = { id: "nested-audit-existing", name: oldName, situation: "Friday situation" };

  await link.click();
  await expect(choice).toContainText(oldName);
  await expectReachable(page, cancel);
  await confirmKeyboardLoop(page, update, cancel);
  await page.screenshot({ path: info.outputPath("nested-index-library-choice.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(choice).toBeHidden();
  await expect(library).toBeVisible();
  await expect(link).toBeFocused();
  await expect(input).toHaveValue(oldName);
  expect(await libraryContents()).toEqual([previous]);

  await link.press("Enter");
  await cancel.press("Enter");
  await expect(choice).toBeHidden();
  await expect(library).toBeVisible();
  await expect(link).toBeFocused();
  expect(await libraryContents()).toEqual([previous]);

  await link.press("Enter");
  await choice.getByRole("button", { name: "Keep both", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(more).toBeFocused();
  expect(await libraryContents()).toEqual([
    { id: expect.not.stringMatching(/^nested-audit-existing$/), name: oldName, situation: "Sunday situation" },
    previous,
  ]);
});

test("Cancelling a nested delete preserves a long Index Card Library's scroll and footer", async ({ page }, info) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const card = _csNewCard("Working Audit Card");
    const records = Array.from({ length: 25 }, (_, index) => {
      const name = `Audit library card ${index + 1}`;
      return { id: `audit-scroll-library-${index + 1}`, name, card: _csSnapshotIndexCard(card, name) };
    });
    callSheetSettings.indexCards = [card];
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, records);
    saveCallSheetSettings();
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  const more = page.getByRole("button", { name: "More card actions" });
  await more.press("Enter");
  await page.getByRole("button", { name: /Open card library$/ }).press("Enter");
  const library = page.getByRole("dialog", { name: /Index Card Library/ });
  const body = library.locator(".cs-sort-body");
  const footer = library.locator(".cs-sort-actions").getByRole("button", { name: "Close", exact: true });
  const remove = library.getByRole("button", { name: "Delete Audit library card 25", exact: true });
  const scrollTop = () => body.evaluate((element) => element.scrollTop);
  await expect(library.getByRole("textbox", { name: "Index Card name" })).toBeFocused();
  await body.hover();
  await page.mouse.wheel(0, 2200);
  await expect.poll(scrollTop).toBeGreaterThan(200);
  await expect(remove).toBeInViewport({ ratio: 0.95 });
  await expectReachable(page, footer);
  const scrollBefore = await scrollTop();

  await remove.press("Enter");
  const confirmation = page.getByRole("dialog", { name: "Delete saved card", exact: true });
  const cancel = confirmation.getByRole("button", { name: "Cancel", exact: true });
  await expect(confirmation).toContainText("Audit library card 25");
  await expect(cancel).toBeFocused();
  await cancel.press("Enter");
  await expect(confirmation).toBeHidden();
  await expect(remove).toBeFocused();
  await expect.poll(scrollTop).toBeCloseTo(scrollBefore, 0);
  await expect(library.locator(".cs-index-library-item")).toHaveCount(25);
  await expectReachable(page, footer);
  await page.screenshot({ path: info.outputPath("long-index-library-scroll-restored.png"), animations: "disabled", scale: "css" });
  await footer.press("Enter");
  await expect(library).toBeHidden();
  await expect(more).toBeFocused();
});
