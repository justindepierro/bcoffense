const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Requires a disposable desktop coach workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "callsheet");
});

const category = (page, id) => page.locator(`#callSheetGrid .callsheet-category[data-category="${id}"]`);
const actionButton = (page, name) => page.getByRole("button", { name, exact: true });

test("Call Sheet Actions creates the named Back category with its selected color", async ({ page }, testInfo) => {
  const actions = page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true });
  const add = page.locator("#pageActionsSheet").getByRole("button", { name: "Add Category", exact: true });
  const dialog = page.getByRole("dialog", { name: /Add Category/ });
  const name = dialog.getByRole("textbox", { name: "Name" });
  const openAdd = async () => {
    await actions.click();
    await add.click();
    await expect(name).toBeFocused();
  };
  await openAdd();
  await name.fill("Canceled category");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(category(page, "canceled-category")).toHaveCount(0);

  await openAdd();
  await name.fill("Tempo Checklist");
  await dialog.getByRole("combobox", { name: "Page", exact: true }).selectOption("back");
  const colorInput = dialog.getByRole("combobox", { name: "Header Color", exact: true });
  await colorInput.selectOption({ label: "Purple" });
  const color = await colorInput.inputValue();
  await dialog.getByRole("button", { name: "Add Category", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(category(page, "tempo-checklist")).toHaveCount(0);
  const assertBack = async () => {
    await actionButton(page, "Back").click();
    const newCategory = category(page, "tempo-checklist");
    await expect(newCategory).toContainText(/Tempo Checklist/i);
    await expect(newCategory.getByRole("group", { name: "Left Hash" })).toBeVisible();
    await expect(newCategory.getByRole("group", { name: "Right Hash" })).toBeVisible();
    expect(await newCategory.locator(".category-header").evaluate((element) => element.style.background)).toBe(
      await page.evaluate((value) => {
        const swatch = document.createElement("div");
        swatch.style.background = value;
        return swatch.style.background;
      }, color));
  };
  await assertBack();
  await page.screenshot({ path: testInfo.outputPath("back-category-added.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await goToTab(page, "callsheet");
  await assertBack();
});

test("Call Sheet category menu applies and clears exact hash presets and removes only its spacers", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const play = { type: "Run", personnel: "11", formation: "Trips", protection: "Half Slide" };
    callSheet["2nd-medium"] = {
      left: [{ ...play, id: "audit-left", play: "Hash Left", cellTextColor: "red" }, { _blank: true }, { _divider: true, label: "Keep divider" }],
      right: [{ ...play, id: "audit-right", play: "Hash Right", cellHideFormation: true }, { _blank: true }],
    };
    callSheet["2nd-long"] = { left: [{ ...play, id: "audit-separate", play: "Keep separate", cellHideFormation: true }, { _blank: true }], right: [] };
    saveCallSheet();
    renderCallSheet();
  });
  const target = category(page, "2nd-medium");
  const other = category(page, "2nd-long");
  const menuButton = target.locator('[data-action="openCategoryMenu"]');
  const menu = page.locator(".cs-context-menu");
  const choose = async (route) => {
    await menuButton.click();
    await menu.getByRole("button", { name: route, exact: true }).click();
  };
  await choose("Apply Display Preset");
  const scope = page.getByRole("dialog", { name: "Bulk Display Scope" });
  await scope.getByRole("button", { name: /^Left Hash/ }).click();
  const preset = page.getByRole("dialog", { name: "Display Preset" });
  await preset.getByRole("button", { name: /^Ultra Tight/ }).click();
  const inspect = () => page.evaluate(() => {
    const rows = (id, hash) => callSheet[id][hash].map((row) => ({
      id: row.id, blank: row._blank, divider: row.label, tight: row.cellHidePersonnel,
      hidesFormation: row.cellHideFormation, textColor: row.cellTextColor,
    }));
    return JSON.parse(JSON.stringify({
      left: rows("2nd-medium", "left"), right: rows("2nd-medium", "right"), other: rows("2nd-long", "left"),
    }));
  });
  const withSpacers = {
    left: [{ id: "audit-left", tight: true, textColor: "red" }, { blank: true }, { divider: "Keep divider" }],
    right: [{ id: "audit-right", hidesFormation: true }, { blank: true }],
    other: [{ id: "audit-separate", hidesFormation: true }, { blank: true }],
  };
  await expect.poll(inspect).toEqual(withSpacers);
  await expect(page.locator(".toast.show")).toHaveText("Ultra Tight applied to 1 play on Left Hash");
  await page.reload();
  await goToTab(page, "callsheet");
  await expect.poll(inspect).toEqual(withSpacers);
  await choose("Clear Side Display Overrides");
  const clear = page.getByRole("dialog", { name: "Clear Display Overrides" });
  await clear.getByRole("button", { name: /^Left Hash/ }).click();
  await expect(page.locator(".toast.show")).toHaveText("Cleared display overrides on 1 play in Left Hash");
  expect(await inspect()).toEqual({ ...withSpacers, left: [{ id: "audit-left", textColor: "red" }, { blank: true }, { divider: "Keep divider" }] });
  await choose("Remove 2 spacers");
  await expect(target.locator(".cs-blank-row")).toHaveCount(0);
  await expect(target.locator(".cs-divider-row")).toContainText("Keep divider");
  await expect(other.locator(".cs-blank-row")).toHaveCount(1);
  const cleaned = { ...withSpacers, left: [{ id: "audit-left", textColor: "red" }, { divider: "Keep divider" }], right: [{ id: "audit-right", hidesFormation: true }] };
  expect(await inspect()).toEqual(cleaned);
  await menuButton.click();
  await expect(menu.getByRole("button", { name: "Add Note", exact: true })).toBeFocused();
  await expect(menu.getByRole("button", { name: /Remove \d+ spacers?/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(menuButton).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("category-after-scoped-changes.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await inspect()).toEqual(cleaned);

  const cleared = { ...cleaned, right: [{ id: "audit-right" }] };
  const bothTight = [{ ...cleaned.left[0], tight: true }, cleaned.left[1]];
  for (const [label, count, left] of [
    ["Right Hash", "1 play", cleaned.left],
    ["Both Hashes", "2 plays", bothTight],
  ]) {
    const choice = { name: new RegExp(`^${label}`) };
    await choose("Apply Display Preset");
    await scope.getByRole("button", choice).click();
    await preset.getByRole("button", { name: /^Ultra Tight/ }).click();
    await expect(page.locator(".toast.show")).toHaveText(`Ultra Tight applied to ${count} on ${label}`);
    const applied = { ...cleaned, left, right: [{ id: "audit-right", tight: true }] };
    await expect.poll(inspect).toEqual(applied);
    await page.reload();
    await goToTab(page, "callsheet");
    await expect.poll(inspect).toEqual(applied);

    await choose("Clear Side Display Overrides");
    await clear.getByRole("button", choice).click();
    await expect(page.locator(".toast.show")).toHaveText(`Cleared display overrides on ${count} in ${label}`);
    await expect.poll(inspect).toEqual(cleared);
  }
  await page.reload();
  await goToTab(page, "callsheet");
  await expect.poll(inspect).toEqual(cleared);
});

const reviewCategoryId = "audit-tempo-review";
const neighborCategoryId = "audit-tempo-neighbor";

async function seedCategoryReview(page) {
  await page.evaluate(({ id, neighbor }) => {
    for (const [categoryId, name, color] of [[id, "Audit Tempo", "#593f92"], [neighbor, "Audit Neighbor", "#205647"]]) {
      _csRegisterCustomCategory({ id: categoryId, name, color, manual: true, custom: true }, "front");
    }
    callSheet[id] = {
      left: [{ id: "review-counter", play: "Audit Counter", formation: "Trips", cellNote: "Keep left note" },
        { id: "review-divider", _divider: true, label: "Tempo divider" }],
      right: [{ id: "review-iso", play: "Audit Iso", formation: "Ace", cellBold: true }, { _blank: true }],
    };
    callSheet[neighbor] = { left: [{ id: "review-jet", play: "Audit Jet" }], right: [] };
    csNotes[neighbor] = "Neighbor note";
    csTargets[neighbor] = 4;
    csTargets[id] = 6;
    saveCallSheetSettings();
    persistCallSheetCategoryOrder();
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
    saveCallSheet();
    resetCallSheetHistoryBaseline();
    switchCallSheetPage("front");
    renderCallSheet();
  }, { id: reviewCategoryId, neighbor: neighborCategoryId });
}

function categoryReviewState(page) {
  return page.evaluate((ids) => {
    const sheet = storageManager.get(STORAGE_KEYS.CALL_SHEET, {});
    const settings = storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS, {});
    const notes = storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES, {});
    const targets = storageManager.get(STORAGE_KEYS.CALLSHEET_TARGETS, {});
    const order = storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER, {});
    return ids.map((id) => ({
      bucket: sheet[id] || null, custom: settings.customCategories?.front?.find((entry) => entry.id === id) || null,
      name: settings.customNames[id] || null, note: notes[id] || null, target: targets[id] ?? null,
      ordered: order.front?.includes(id) ?? false,
    }));
  }, [reviewCategoryId, neighborCategoryId]);
}

async function chooseCategoryAction(page, name) {
  const menu = page.locator(".cs-context-menu");
  const opener = category(page, reviewCategoryId).locator('[data-action="openCategoryMenu"]');
  await opener.press("Enter");
  await menu.getByRole("button", { name, exact: true }).press("Enter");
  return opener;
}

test("Call Sheet category menu saves Rename, Note, and Target on the selected category", async ({ page }, testInfo) => {
  await seedCategoryReview(page);
  const original = await categoryReviewState(page);
  const row = category(page, reviewCategoryId);
  const rename = row.getByRole("textbox", { name: "Rename category" });
  const open = await chooseCategoryAction(page, "Rename");
  await expect(rename).toBeFocused();
  await rename.fill("Discarded rename");
  await rename.press("Escape");
  await expect(open).toBeFocused();
  expect(await categoryReviewState(page)).toEqual(original);
  await chooseCategoryAction(page, "Rename");
  await rename.fill("Tempo Checked");
  await rename.press("Enter");
  await expect(open).toHaveAccessibleName("Tempo Checked category options");
  await expect(open).toBeFocused();

  await chooseCategoryAction(page, "Add Note");
  const note = row.getByRole("textbox", { name: "Category note" });
  await expect(note).toBeFocused();
  await note.fill("First note");
  await note.press("Enter");
  await expect(open).toBeFocused();
  await chooseCategoryAction(page, "Edit Note");
  await note.fill("Discarded note");
  await note.press("Escape");
  await expect(open).toBeFocused();
  await expect(row).toContainText("First note");
  await chooseCategoryAction(page, "Edit Note");
  await note.fill("Tempo note for Friday");
  await note.press("Enter");
  await expect(open).toBeFocused();

  const popup = page.getByRole("dialog", { name: "Category target", exact: true });
  const target = popup.getByRole("spinbutton");
  await chooseCategoryAction(page, "Edit Target (6)");
  await expect(target).toBeFocused();
  await target.fill("9");
  await popup.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(open).toBeFocused();
  expect((await categoryReviewState(page))[0].target).toBe(6);
  await chooseCategoryAction(page, "Edit Target (6)");
  await target.fill("51");
  await target.press("Enter");
  await expect(target).toBeFocused();
  await expect(popup).toBeVisible();
  await expect(target).toHaveAttribute("aria-invalid", "true");
  await expect(popup.getByRole("alert")).toHaveText("Enter a whole number from 0 to 50.");
  expect((await categoryReviewState(page))[0].target).toBe(6);
  await target.fill("9");
  await expect(popup.getByRole("alert")).toBeHidden();
  await target.press("Enter");
  await expect(popup).toHaveCount(0);
  await expect(open).toBeFocused();
  await chooseCategoryAction(page, "Edit Target (9)");
  await popup.getByRole("button", { name: "Clear", exact: true }).press("Enter");
  await expect(open).toBeFocused();
  expect((await categoryReviewState(page))[0].target).toBeNull();
  await chooseCategoryAction(page, "Set Target Count");
  await target.fill("9");
  await page.screenshot({ path: testInfo.outputPath("category-target-review.png"), animations: "disabled", scale: "css" });
  await target.press("Enter");
  await expect(open).toBeFocused();

  const expected = [{ ...original[0], name: "Tempo Checked", note: "Tempo note for Friday", target: 9 }, original[1]];
  expect(await categoryReviewState(page)).toEqual(expected);
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(open).toHaveAccessibleName("Tempo Checked category options");
  await expect(row).toContainText("Tempo note for Friday");
  expect(await categoryReviewState(page)).toEqual(expected);
});

test("Call Sheet category menu clears and undoes both hashes and guards custom deletion", async ({ page }, testInfo) => {
  await seedCategoryReview(page);
  await page.evaluate((id) => {
    callSheetSettings.customNames[id] = "Remove This Category";
    csNotes[id] = "Original note";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    saveCallSheetSettings();
    renderCallSheet();
  }, reviewCategoryId);
  const original = await categoryReviewState(page);

  const open = await chooseCategoryAction(page, "Clear Category");
  await expect(open).toBeFocused();
  expect(await categoryReviewState(page)).toEqual([{ ...original[0], bucket: { left: [], right: [] } }, original[1]]);
  await page.locator("#callsheetUndoBtn").press("Enter");
  expect(await categoryReviewState(page)).toEqual(original);
  await expect(category(page, reviewCategoryId)).toContainText("Audit Counter");
  await expect(category(page, reviewCategoryId)).toContainText("Audit Iso");

  const dialog = page.getByRole("dialog", { name: "Delete Category", exact: true });
  await chooseCategoryAction(page, "Delete Category");
  await expect(dialog).toContainText("Remove This Category");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(open).toBeFocused();
  expect(await categoryReviewState(page)).toEqual(original);

  await chooseCategoryAction(page, "Delete Category");
  await page.evaluate((id) => {
    csNotes[id] = "Newer note from another editor";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
  }, reviewCategoryId);
  const changed = [{ ...original[0], note: "Newer note from another editor" }, original[1]];
  await dialog.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(page.locator(".toast.show")).toContainText("The category changed");
  await expect(open).toBeFocused();
  await expect(category(page, reviewCategoryId)).toContainText("Newer note from another editor");
  expect(await categoryReviewState(page)).toEqual(changed);

  await chooseCategoryAction(page, "Delete Category");
  await page.screenshot({ path: testInfo.outputPath("delete-custom-category.png"), animations: "disabled", scale: "css" });
  await dialog.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(category(page, reviewCategoryId)).toHaveCount(0);
  await expect(page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true })).toBeFocused();
  const expected = [{ bucket: null, custom: null, name: null, note: null, target: null, ordered: false }, original[1]];
  expect(await categoryReviewState(page)).toEqual(expected);
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(category(page, reviewCategoryId)).toHaveCount(0);
  await expect(category(page, neighborCategoryId)).toContainText("Audit Jet");
  expect(await categoryReviewState(page)).toEqual(expected);
});

for (const autoCategory of [false, true]) {
  test(`Call Sheet clears the linked Wristband ${autoCategory ? "with an auto category" : "without an auto category"}`, async ({ page }, testInfo) => {
    await page.evaluate(async (autoCategory) => {
      const mesh = { id: "unlink-mesh", play: "Unlink Mesh", formation: "Trips", personnel: "11", type: "Pass", preferredHash: "right",
        personnelVariants: [{ id: "unlink-heavy", personnel: "22", overrides: { formation: "Heavy Bunch" } }] };
      const counter = { id: "unlink-counter", play: "Unlink Counter", formation: "Ace", personnel: "12", type: "Run" };
      const separate = { id: "unlink-jet", play: "Independent Jet", formation: "Wing", personnel: "10", type: "Run", cellBold: true };
      plays = [mesh, counter, separate];
      await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
      invalidatePlaybookRuntimeIndex();
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
        id: "unlink-band", title: "Audit Linked Calls", wristbandType: "classic", wristbandColumns: 2, numberStyle: "letters",
        cards: [{ name: "Air", data: [mesh] }, { name: "Ground", data: [counter] }],
        cellStyles: { "0-0": { personnelVariantId: "unlink-heavy" } },
      }], { skipCloudAutoPush: true });
      callSheetSettings.wristbandAutoCategoryId = autoCategory ? "base-pass" : "";
      callSheet["2nd-medium"] = {
        left: [copyPlayForCallSheet(mesh, { personnelVariantId: "unlink-heavy" }), { _divider: true, label: "Keep divider" }],
        right: [copyPlayForCallSheet(counter), { _blank: true }],
      };
      callSheet["2nd-long"] = { left: [copyPlayForCallSheet(separate, { cellBold: true })], right: [] };
      callSheet["base-pass"] = { left: [copyPlayForCallSheet({ ...counter, id: "manual-base-pass", play: "Independent Back Call" })], right: [] };
      csNotes["base-pass"] = "Keep the passing note";
      csTargets["base-pass"] = 5;
      _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
      _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
      saveCallSheetSettings();
      saveCallSheet();
      renderCallSheet();
    }, autoCategory);
    const source = page.locator("#csSourceBar");
    const loader = page.getByRole("dialog", { name: "Load Wristband to Call Sheet" });
    await source.getByRole("button", { name: /Load wristband/i }).click();
    await loader.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: "Audit Linked Calls" });
    await expect(loader.getByRole("status")).toContainText("2 numbered plays across 2 cards");
    await loader.getByRole("button", { name: "Link numbers", exact: true }).click();
    await expect(source).toContainText("Audit Linked Calls · 2 plays");
    const numbers = category(page, "2nd-medium").locator(".cs-wristband-number");
    await expect(numbers).toHaveText(["#A11", "#B11"]);
    await expect(category(page, "2nd-medium")).toContainText("Heavy Bunch Unlink Mesh");

    const read = () => page.evaluate(() => ({
      settings: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS),
      sheet: storageManager.get(STORAGE_KEYS.CALL_SHEET),
      bands: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS),
      notes: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES),
      targets: storageManager.get(STORAGE_KEYS.CALLSHEET_TARGETS),
    }));
    const linked = await read();
    expect(linked.settings.loadedWristbandPlays.map(({ formation, personnel, wristbandNumber }) => [formation, personnel, wristbandNumber]))
      .toEqual([["Heavy Bunch", "22", "A11"], ["Ace", "12", "B11"]]);
    if (autoCategory) {
      expect(linked.sheet["base-pass"].left).toEqual([]);
      expect(linked.sheet["base-pass"].right.map(({ play, formation, wristbandNumber }) => [play, formation, wristbandNumber]))
        .toEqual([["Unlink Mesh", "Heavy Bunch", "A11"]]);
    }
    const clear = source.getByRole("button", { name: "Clear loaded wristband", exact: true });
    await expect(clear).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("linked-wristband-clear.png"), animations: "disabled", scale: "css" });

    await page.evaluate((autoCategory) => {
      const set = storageManager.set;
      const queue = window.queueCloudAutoPush;
      const writes = [STORAGE_KEYS.CALL_SHEET_SETTINGS, STORAGE_KEYS.CALL_SHEET];
      const refused = autoCategory ? STORAGE_KEYS.CALL_SHEET : STORAGE_KEYS.CALL_SHEET_SETTINGS;
      document.documentElement.dataset.unlinkQueued = "[]";
      window.queueCloudAutoPush = (key, reason) => {
        if (!writes.includes(key)) return queue(key, reason);
        const root = document.documentElement;
        root.dataset.unlinkQueued = JSON.stringify([...JSON.parse(root.dataset.unlinkQueued), key]);
        return true;
      };
      storageManager.set = function (key, value, options) {
        if (key === refused) {
          storageManager.set = set;
          return false;
        }
        return set.call(this, key, value, options);
      };
    }, autoCategory);
    const queued = () => page.evaluate(() => JSON.parse(document.documentElement.dataset.unlinkQueued));
    await clear.press("Enter");
    await expect(page.locator(".toast.show")).toContainText("Could not unlink the Wristband");
    await expect(clear).toBeFocused();
    await expect(numbers).toHaveText(["#A11", "#B11"]);
    expect(await read()).toEqual(linked);
    expect(await queued()).toEqual([]);
    expect(await page.evaluate(() => hasUnsavedCallSheetWrites())).toBe(false);

    await page.keyboard.press("Enter");
    const load = source.getByRole("button", { name: /Load wristband/i });
    await expect(load).toBeFocused();
    await expect(numbers).toHaveCount(0);
    await expect(page.locator(".toast.show")).toContainText("Wristband unloaded");
    expect((await queued()).sort()).toEqual(["callSheet", "callSheetSettings"]);
    const expected = {
      ...linked,
      settings: { ...linked.settings, loadedWristbandName: "", loadedWristbandId: "", loadedWristbandPlays: [] },
      sheet: {
        ...linked.sheet,
        "2nd-medium": {
          left: [{ ...linked.sheet["2nd-medium"].left[0], wristbandNumber: null }, linked.sheet["2nd-medium"].left[1]],
          right: [{ ...linked.sheet["2nd-medium"].right[0], wristbandNumber: null }, linked.sheet["2nd-medium"].right[1]],
        },
        "base-pass": autoCategory ? { left: [], right: [] } : linked.sheet["base-pass"],
      },
    };
    expect(await read()).toEqual(expected);
    await page.reload();
    await goToTab(page, "callsheet");
    await expect(load).toBeVisible();
    await expect(numbers).toHaveCount(0);
    await expect(category(page, "2nd-medium")).toContainText("Heavy Bunch Unlink Mesh");
    await expect(category(page, "2nd-long")).toContainText("Independent Jet");
    expect(await read()).toEqual(expected);
  });
}

test("Call Sheet can clear a linked Wristband with no numbered calls", async ({ page }) => {
  await page.evaluate(() => storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
    id: "empty-band", title: "Empty Audit Card", wristbandType: "classic", cards: [{ name: "Empty", data: [] }],
  }], { skipCloudAutoPush: true }));
  const source = page.locator("#csSourceBar");
  const load = source.getByRole("button", { name: /Load wristband/i });
  const loader = page.getByRole("dialog", { name: "Load Wristband to Call Sheet" });
  await load.click();
  await loader.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: "Empty Audit Card" });
  await loader.getByRole("button", { name: "Link numbers", exact: true }).click();
  await expect(source).toContainText("Empty Audit Card · 0 plays");
  await source.getByRole("button", { name: "Clear loaded wristband", exact: true }).press("Enter");
  await expect(load).toBeFocused();
  const settings = await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS));
  expect(settings).toMatchObject({ loadedWristbandName: "", loadedWristbandId: "", loadedWristbandPlays: [] });
});
