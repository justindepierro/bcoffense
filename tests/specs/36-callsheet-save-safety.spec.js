const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  test.skip(testInfo.tags.includes("@chromium-desktop") && project !== "chromium-desktop", "Requires the Chromium desktop project.");
  test.skip(testInfo.tags.includes("@desktop") && !["chromium-desktop", "desktop-webkit"].includes(project), "Requires a desktop project.");
  test.skip(testInfo.tags.includes("@iphone") && project !== "iphone", "Requires the iPhone project.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
});

test("desktop WebKit category headers and controls retain layout after a reload", { tag: "@chromium-desktop" }, async ({ playwright }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local desktop WebKit regression.");
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1179, height: 780 } });
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "callsheet");
    await page.reload();
    await goToTab(page, "callsheet");
    const categories = await page.locator(".callsheet-category").evaluateAll((items) => items.map((item) => {
      const header = item.querySelector(".category-header");
      const add = item.querySelector('[data-action="openCallSheetPlayPicker"]');
      return {
        headerWidth: header?.getBoundingClientRect().width || 0,
        headerHeight: header?.getBoundingClientRect().height || 0,
        addWidth: add?.getBoundingClientRect().width || 0,
      };
    }));
    expect(categories.length).toBeGreaterThan(0);
    for (const category of categories) {
      expect(category.headerWidth).toBeGreaterThan(0);
      expect(category.headerHeight).toBeGreaterThan(0);
      expect(category.addWidth).toBeGreaterThan(0);
    }
  } finally {
    await browser.close();
  }
});

test("category actions work with a keyboard and preserve collapse state", { tag: "@chromium-desktop" }, async ({ page }) => {
  const category = page.locator('.callsheet-category[data-category="2nd-medium"]');
  const collapse = category.locator('[data-action="toggleCategoryCollapse"]');
  await collapse.focus();
  await page.keyboard.press("Enter");
  await expect(collapse).toHaveAttribute("aria-expanded", "false");
  await expect(collapse).toBeFocused();
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(collapse).toHaveAttribute("aria-expanded", "false");
  await collapse.focus();
  await page.keyboard.press("Space");
  await expect(collapse).toHaveAttribute("aria-expanded", "true");

  const menu = category.locator('[data-action="openCategoryMenu"]');
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".cs-context-menu button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cs-context-menu")).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await expect(page.locator(".cs-context-menu button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cs-context-menu")).toHaveCount(0);
  await expect(menu).toBeFocused();

  await category.locator('[data-action="openCallSheetPlayPicker"][data-hash="left"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#callSheetPickerOverlay")).toBeVisible();
});

test("a stale play picker cannot add a call to a replaced or deleted category", async ({ page }) => {
  const result = await page.evaluate(() => {
    const categoryId = "2nd-medium";
    openCallSheetPlayPicker(categoryId, "left");
    callSheet[categoryId] = { left: [{ play: "Newer call" }], right: [] };
    addCallSheetPlayFromPicker({ formation: "Trips", play: "Stale call" });
    const replaced = callSheet[categoryId].left.map((play) => play.play);
    const firstWarning = document.querySelector(".toast:last-child")?.textContent;
    openCallSheetPlayPicker(categoryId, "left");
    delete callSheet[categoryId];
    let error = "";
    try {
      addCallSheetPlayFromPicker({ formation: "Trips", play: "Stale call" });
    } catch (err) {
      error = String(err);
    }
    return {
      replaced, firstWarning, error,
      deleted: !Object.prototype.hasOwnProperty.call(callSheet, categoryId),
      pickerClosed: document.getElementById("callSheetPickerOverlay").classList.contains("hidden"),
      warning: document.querySelector(".toast:last-child")?.textContent,
    };
  });
  expect(result.replaced).toEqual(["Newer call"]);
  expect(result.firstWarning).toContain("changed");
  expect(result.error).toBe("");
  expect(result.deleted).toBe(true);
  expect(result.pickerClosed).toBe(true);
  expect(result.warning).toContain("changed");
});

test("a stale picker selection warns and leaves the newer sheet intact after reload", async ({ page }) => {
  await page.evaluate(() => {
    plays = [{ id: "picker-play", formation: "Trips", play: "Stale call" }];
    invalidatePlaybookRuntimeIndex();
    openCallSheetPlayPicker("2nd-medium", "left");
    callSheet["2nd-medium"] = { left: [{ play: "Newer call" }], right: [] };
    saveCallSheet();
  });
  await page.locator('#callSheetPickerOverlay [data-action="csPickerAddPlay"]').filter({ hasText: "Stale call" }).click();
  await expect(page.locator("#callSheetPickerOverlay")).toBeHidden();
  await expect(page.locator(".toast").last()).toContainText("category changed");
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((play) => play.play))).toEqual(["Newer call"]);
});

test("play picker rows support keyboard selection and persist calls", async ({ page }) => {
  await page.evaluate(() => {
    plays = [
      { id: "keyboard-one", formation: "Trips", play: "Power" },
      { id: "keyboard-two", formation: "Trips", play: "Counter" },
    ];
    invalidatePlaybookRuntimeIndex();
    openCallSheetPlayPicker("2nd-medium", "left");
  });
  const picker = page.locator("#callSheetPickerOverlay");
  const power = picker.getByRole("button", { name: /Power/ });
  await power.focus();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await page.evaluate(() => openCallSheetPlayPicker("2nd-medium", "left"));
  const counter = picker.getByRole("button", { name: /Counter/ });
  await counter.focus();
  await page.keyboard.press("Space");
  await expect(picker).toBeHidden();
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((play) => play.play))).toEqual(["Power", "Counter"]);
});

test("picker duplicates retain their category badges with approved personnel variants", async ({ page }) => {
  await page.evaluate(async () => {
    const sample = [{
      id: "picker-variant-power", formation: "Trips", personnel: "11", type: "Run", play: "Picker Power",
      personnelVariants: [{ id: "heavy", personnel: "21", overrides: { formation: "Bunch" } }],
    }];
    await storageManager.setPlaybook(sample);
    plays = sample;
    invalidatePlaybookRuntimeIndex();
  });

  const picker = page.getByRole("dialog", { name: "Add Play to Call Sheet" });
  const pickerRow = picker.getByRole("button", { name: /Picker Power/ });
  for (const [category, hash] of [["2nd-medium", "right"], ["2nd-long", "left"]]) {
    await page.locator(`#callSheetGrid [data-action="openCallSheetPlayPicker"][data-cat="${category}"][data-hash="${hash}"]`).click();
    if (category === "2nd-long") {
      await expect(pickerRow.locator(".cs-picker-chip-onsheet")).toHaveText("2nd Down Medium (4-6) - Right");
    }
    await pickerRow.click();
    await expect(picker).toBeHidden();

    const cell = page.locator(`#callSheetGrid .callsheet-play[data-category="${category}"][data-hash="${hash}"]`);
    await expect(cell).toHaveCount(1);
    await cell.getByRole("button", { name: "Format Trips Picker Power" }).press("Enter");
    const menu = page.locator(".cs-context-menu.cs-ctx-wide");
    await expect(menu.getByRole("button", { name: "Border color: None" })).toBeFocused();
    const personnel = menu.getByRole("combobox", { name: "Approved personnel for this call-sheet cell" });
    await personnel.focus();
    await personnel.selectOption("heavy");
    await expect(cell).toHaveAttribute("aria-label", "Bunch Picker Power");
    await expect(personnel).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(cell.getByRole("button", { name: "Format Bunch Picker Power" })).toBeFocused();
  }

  const badges = page.locator('#callSheetGrid [aria-label="Bunch Picker Power"] .cs-dupe-badge');
  await expect(badges).toHaveText(["×2", "×2"]);
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(badges).toHaveText(["×2", "×2"]);
});

test("the Call Sheet picker offers the linked Wristband's effective personnel and formation", { tag: "@desktop" }, async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable desktop picker.");
  await page.evaluate(async () => {
    plays = [
      {
        id: "picker-link-alpha", play: "Picker Alpha", formation: "Trips", personnel: "11", type: "Run", back: "Dot", tempo: "Fast",
        personnelVariants: [{ id: "picker-heavy", personnel: "22", overrides: { formation: "Heavy Bunch" } }],
      },
      { id: "picker-link-bravo", play: "Picker Bravo", formation: "Wing", personnel: "12", type: "Pass", back: "Gun", tempo: "Huddle" },
    ];
    if (!await storageManager.setPlaybook(plays)) throw Error("Could not save the fixture.");
    invalidatePlaybookRuntimeIndex();
    if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      id: "picker-effective-wristband", title: "Picker effective lineup", wristbandType: "classic", wristbandColumns: 2,
      cards: [{ name: "Opening calls", data: plays }],
      cellStyles: { "0-0": { personnelVariantId: "picker-heavy" } },
    }])) throw Error("Could not save the linked card fixture.");
  });
  await page.locator("#callsheet .cs-load-wristband-btn").click();
  const loader = page.locator("#loadWristbandModal");
  await loader.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: "Picker effective lineup" });
  await loader.getByRole("button", { name: "Link numbers", exact: true }).click();
  await expect(loader).toBeHidden();

  const addPlay = page.locator('#callSheetGrid [data-action="openCallSheetPlayPicker"][data-cat="2nd-medium"][data-hash="left"]');
  const picker = page.getByRole("dialog", { name: "Add Play to Call Sheet" });
  const personnel = picker.locator("#callSheetPickerPersonnel");
  const formation = picker.locator("#callSheetPickerFormation");
  const matches = picker.locator("#csPickerMatchCount");
  const rows = picker.locator('[data-action="csPickerAddPlay"]');
  await addPlay.click();
  await expect(personnel.locator("option")).toHaveText(["All Personnel", "11", "12", "22"]);
  await personnel.selectOption("22");
  await expect(matches).toHaveText("1 of 2 plays");
  await expect(rows).toContainText("Heavy Bunch Picker Alpha");
  await personnel.selectOption("11");
  await expect(matches).toHaveText("1 of 2 plays");
  await expect(rows).toContainText("Trips Picker Alpha");
  await picker.getByRole("radio", { name: /From Loaded Wristband/ }).check();
  await expect(personnel.locator("option")).toHaveText(["All Personnel", "11", "12", "22"]);
  await expect(personnel).toHaveValue("11");
  await expect(matches).toHaveText("0 of 2 plays");
  await personnel.selectOption("22");
  await expect(matches).toHaveText("1 of 2 plays");
  await expect(formation.locator("option")).toHaveText(["All Formations", "Heavy Bunch", "Wing"]);
  await formation.selectOption("Heavy Bunch");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Heavy Bunch Picker Alpha");
  await expect(rows.locator(".wristband-badge")).toHaveText("#11");
  await page.screenshot({ path: testInfo.outputPath("linked-wristband-effective-picker-filters.png"), animations: "disabled", scale: "css" });
  await picker.getByRole("button", { name: "Clear Filters", exact: false }).click();
  await expect(matches).toHaveText("2 plays");
  await expect(personnel.locator("option")).toHaveText(["All Personnel", "12", "22"]);
  await picker.locator("#callSheetPickerSort").selectOption("personnel");
  await expect(rows.locator(".cs-picker-play-text strong")).toHaveText(["Picker Bravo", "Picker Alpha"]);
  await picker.getByRole("button", { name: "Cancel" }).click();
  await addPlay.click();
  await expect(picker.locator("#callSheetPickerSort")).toHaveValue("personnel");
  await expect(rows.locator(".cs-picker-play-text strong")).toHaveText(["Picker Bravo", "Picker Alpha"]);
});

test("the Call Sheet picker keeps Not On Sheet counts scoped to the chosen source", async ({ page }) => {
  await page.evaluate(() => {
    plays = [
      { id: "picker-power", formation: "Trips", play: "Power", type: "Run" },
      { id: "picker-counter", formation: "Trips", play: "Counter", type: "Run" },
      { id: "picker-stick", formation: "Bunch", play: "Stick", type: "Pass" },
    ];
    invalidatePlaybookRuntimeIndex();
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      id: 3456,
      title: "Picker wristband",
      wristbandType: "classic",
      wristbandColumns: 2,
      cards: [{ name: "Card A", data: plays.slice(0, 2) }],
    }]);
  });

  const addPlay = page.locator('#callSheetGrid [data-action="openCallSheetPlayPicker"][data-cat="2nd-medium"][data-hash="left"]');
  const picker = page.locator("#callSheetPickerOverlay");
  const rows = picker.locator('[data-action="csPickerAddPlay"]');
  const count = picker.locator("#csPickerNotOnSheetCount");
  const matches = picker.locator("#csPickerMatchCount");
  const notOnSheet = picker.getByRole("checkbox", { name: /Not On Sheet/ });
  const playbookSource = picker.getByRole("radio", { name: /Playbook/ });
  const wristbandSource = picker.getByRole("radio", { name: /From Loaded Wristband/ });

  await addPlay.click();
  await rows.filter({ hasText: "Power" }).click();
  await expect(picker).toBeHidden();
  await addPlay.click();
  await notOnSheet.check();
  await expect(count).toHaveText("(2)");
  await expect(matches).toHaveText("2 of 3 plays");

  await wristbandSource.check();
  await expect(picker.locator("#callSheetPlayList")).toContainText("No wristband loaded");
  await expect(rows).toHaveCount(0);
  await expect(matches).toBeEmpty();
  await expect(count).toBeEmpty();
  await expect(notOnSheet).toBeChecked();

  await playbookSource.check();
  await expect(count).toHaveText("(2)");
  await expect(matches).toHaveText("2 of 3 plays");
  await expect(rows).toHaveCount(2);
  await picker.getByRole("button", { name: "Cancel" }).click();

  await page.locator("#callsheet .cs-load-wristband-btn").click();
  const loader = page.locator("#loadWristbandModal");
  const link = loader.getByRole("button", { name: "Link numbers", exact: true });
  await expect(link).toBeDisabled();
  await loader.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: "Picker wristband" });
  await link.click();
  await expect(loader).toBeHidden();

  await addPlay.click();
  await wristbandSource.check();
  await expect(count).toHaveText("(1)");
  await expect(matches).toHaveText("1 of 2 plays");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Counter");
  await expect(rows.locator(".wristband-badge")).toHaveText("#12");
  await notOnSheet.uncheck();
  await expect(matches).toHaveText("2 plays");
  await expect(rows).toHaveCount(2);
  await playbookSource.check();
  await expect(count).toHaveText("(2)");
  await expect(matches).toHaveText("3 plays");
});

const callSheetNumberedWristband = {
  id: 4242,
  title: "Two-card wristband",
  wristbandType: "classic",
  wristbandColumns: 2,
  cards: [
    { name: "Card A", data: [{ id: "numbered-counter", formation: "Trips", play: "Counter", type: "Run" }] },
    { name: "Card B", data: [{ id: "numbered-counter", formation: "Trips", play: "Counter", type: "Run" }] },
  ],
};

for (const [numberStyle, expectedNumber] of [["letters", "B11"], [undefined, "51"]]) {
  test(`the Call Sheet picker and print retain saved wristband number #${expectedNumber}`, { tag: "@chromium-desktop" }, async ({ page }) => {
    await page.evaluate((wristband) => {
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [wristband]);
    }, { ...callSheetNumberedWristband, numberStyle });

    await page.locator("#callsheet .cs-load-wristband-btn").click();
    const loader = page.locator("#loadWristbandModal");
    const link = loader.getByRole("button", { name: "Link numbers", exact: true });
    await expect(link).toBeDisabled();
    await loader.locator("#loadWristbandSelect").selectOption({ label: callSheetNumberedWristband.title });
    await expect(loader.locator("#loadWristbandCounts")).toHaveText("2 numbered plays across 2 cards. 0 matching calls on this sheet.");
    await link.click();
    await expect(loader).toBeHidden();

    await page.locator('#callSheetGrid [data-action="openCallSheetPlayPicker"][data-cat="2nd-medium"][data-hash="left"]').click();
    const picker = page.locator("#callSheetPickerOverlay");
    await picker.getByRole("radio", { name: /From Loaded Wristband/ }).check();
    await picker.getByRole("textbox", { name: "Search plays" }).fill(expectedNumber);
    const result = picker.locator('[data-action="csPickerAddPlay"]');
    await expect(result).toHaveCount(1);
    await expect(result).toContainText("Counter");
    await expect(result.locator(".wristband-badge")).toHaveText(`#${expectedNumber}`);
    await result.click();
    await expect(picker).toBeHidden();

    const row = page.locator('#callSheetGrid .callsheet-play[data-category="2nd-medium"]').filter({ hasText: "Counter" });
    await expect(row.locator(".cs-wristband-number")).toHaveText(`#${expectedNumber}`);

    await page.evaluate(() => {
      window.print = () => {
        const printed = document.querySelector("#callSheetPrintContent .print-wristband-number");
        document.body.dataset.testPrintedWristbandNumber = printed?.textContent || "";
        window.dispatchEvent(new Event("afterprint"));
      };
      openCallSheetPrintPreview({ pages: "front" });
    });
    const preview = page.locator(".cs-print-preview-overlay");
    await expect(preview.locator(".print-wristband-number")).toHaveText(`#${expectedNumber}`);
    await preview.getByRole("button", { name: "Print this job" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-test-printed-wristband-number", `#${expectedNumber}`);

    await page.reload();
    await goToTab(page, "callsheet");
    await expect(row.locator(".cs-wristband-number")).toHaveText(`#${expectedNumber}`);
  });
}

test("a reloaded Call Sheet uses the saved wristband numbering when its cached code is stale", async ({ page }) => {
  await page.evaluate((wristband) => {
    wristband.cards[0].data = [];
    const target = wristband.cards[1].data[0];
    const stale = { ...target, wristbandNumber: 51 };
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [wristband]);
    storageManager.set(STORAGE_KEYS.CALL_SHEET_SETTINGS, {
      ...callSheetSettings,
      loadedWristbandId: String(wristband.id),
      loadedWristbandName: wristband.title,
      loadedWristbandPlays: [stale],
    });
    storageManager.set(STORAGE_KEYS.CALL_SHEET, {
      ...callSheet,
      "2nd-medium": { left: [stale], right: [] },
    });
  }, { ...callSheetNumberedWristband, numberStyle: "letters" });

  await page.reload();
  await goToTab(page, "callsheet");
  const row = page.locator('#callSheetGrid .callsheet-play[data-category="2nd-medium"]').filter({ hasText: "Counter" });
  await expect(row.locator(".cs-wristband-number")).toHaveText("#B11");
});

for (const route of ["script", "period", "gameplan", "box", "filtered", "collection", "command"]) {
  test(`${route} handoff loads the existing Call Sheet before adding calls`, async ({ page }) => {
    const result = await page.evaluate(async (kind) => {
      callSheet["must-haves"].left = [{ play: "Existing call" }];
      saveCallSheet();
      callSheet = { "must-haves": { left: [{ play: "Stale memory" }], right: [] } };
      callSheetNeedsInit = true;
      const play = { id: "handoff-play", formation: "Trips", play: "New call", type: "Run", preferredDown: "1", preferredHash: "Right" };
      plays = [play];
      filteredPlays = [play];
      storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, [{ name: "Test", playKeys: [{ formation: "Trips", play: "New call" }] }]);
      script = [{ isSeparator: true, label: "Period" }, play];
      bulkSelectedRows.clear();
      _gpUpdateBoard((board) => { board.assignments.Run = [play]; });
      const oldChoice = window.showChoice;
      const oldConfirm = window.showConfirm;
      const oldPermission = window._canUseMutatingCommand;
      window.showChoice = async () => "option1";
      window.showConfirm = async () => true;
      if (kind === "command") window._canUseMutatingCommand = () => true;
      try {
        if (kind === "script") await sendScriptToCallSheet();
        if (kind === "period") await pushPeriodToCallSheet(0);
        if (kind === "gameplan") await pushGamePlanToCallSheet();
        if (kind === "box") await pushGamePlanBoxToCallSheet("Run");
        if (kind === "filtered") await sendFilteredToCallSheet();
        if (kind === "collection") await sendCollectionToCallSheet(0);
        if (kind === "command") await _commandAddPlayToCallSheet(play);
        return {
          existing: callSheet["must-haves"]?.left.map((row) => row.play),
          persisted: storageManager.get(STORAGE_KEYS.CALL_SHEET, {})["must-haves"]?.left.map((row) => row.play),
          placed: Object.values(callSheet).some((bucket) => [...(bucket.left || []), ...(bucket.right || [])].some((row) => row.play === "New call")),
          persistedPlaced: Object.values(storageManager.get(STORAGE_KEYS.CALL_SHEET, {})).some((bucket) => [...(bucket.left || []), ...(bucket.right || [])].some((row) => row.play === "New call")),
          right: callSheet["1st-down"]?.right.some((row) => row.play === "New call"),
        };
      } finally {
        window.showChoice = oldChoice;
        window.showConfirm = oldConfirm;
        window._canUseMutatingCommand = oldPermission;
      }
    }, route);
    expect(result.existing).toEqual(["Existing call"]);
    expect(result.persisted).toEqual(["Existing call"]);
    expect(result.placed).toBe(true);
    expect(result.persistedPlaced).toBe(true);
    if (route === "period") expect(result.right).toBe(true);
    await page.reload();
    await goToTab(page, "callsheet");
    const restored = await page.evaluate(() => ({
      existing: callSheet["must-haves"].left.map((row) => row.play),
      placed: Object.values(callSheet).some((bucket) => [...(bucket.left || []), ...(bucket.right || [])].some((row) => row.play === "New call")),
    }));
    expect(restored).toEqual({ existing: ["Existing call"], placed: true });
  });
}

for (const route of ["script", "period", "gameplan", "box", "filtered", "collection"]) {
  test(`${route} handoff keeps the save-failure warning visible`, async ({ page }) => {
    const result = await page.evaluate(async (kind) => {
      const play = { id: "handoff-play", formation: "Trips", play: "New call", type: "Run", preferredDown: "1" };
      plays = [play];
      filteredPlays = [play];
      script = [{ isSeparator: true, label: "Period" }, play];
      bulkSelectedRows.clear();
      storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, [{ name: "Test", playKeys: [{ formation: "Trips", play: "New call" }] }]);
      _gpUpdateBoard((board) => { board.assignments.Run = [play]; });
      const oldSet = storageManager.set;
      const oldChoice = window.showChoice;
      const oldConfirm = window.showConfirm;
      storageManager.set = function (key, ...args) {
        return key === STORAGE_KEYS.CALL_SHEET ? false : oldSet.call(this, key, ...args);
      };
      window.showChoice = async () => "option1";
      window.showConfirm = async () => true;
      try {
        if (kind === "script") await sendScriptToCallSheet();
        if (kind === "period") await pushPeriodToCallSheet(0);
        if (kind === "gameplan") await pushGamePlanToCallSheet();
        if (kind === "box") await pushGamePlanBoxToCallSheet("Run");
        if (kind === "filtered") await sendFilteredToCallSheet();
        if (kind === "collection") await sendCollectionToCallSheet(0);
        return {
          pending: hasUnsavedCallSheetWrites(),
          message: document.querySelector(".toast")?.textContent,
          receipt: storageManager.get("_gpPushReceipt_callsheet", null),
        };
      } finally {
        storageManager.set = oldSet;
        window.showChoice = oldChoice;
        window.showConfirm = oldConfirm;
      }
    }, route);
    expect(result.pending).toBe(true);
    expect(result.message).toContain("could not be saved");
    expect(result.message).not.toContain("Undo");
    if (route === "gameplan") expect(result.receipt).toBeNull();
  });
}

for (const route of ["script", "period", "gameplan", "box"]) {
  test(`${route} handoff refuses changed source or account`, async ({ page }) => {
    for (const change of ["source", "account"]) {
      const result = await page.evaluate(async ({ kind, change }) => {
        const play = { id: "handoff-play", formation: "Trips", play: "Old source", type: "Run", preferredDown: "1" };
        script = [{ isSeparator: true, label: "Period" }, play];
        bulkSelectedRows.clear();
        _gpUpdateBoard((board) => { board.assignments.Run = [play]; });
        const alter = () => {
          if (change === "account") window.dispatchEvent(new Event("bc-auth-context-changed"));
          else if (kind === "gameplan" || kind === "box") _gpUpdateBoard((board) => { board.assignments.Run[0].play = "Changed source"; });
          else script[1].play = "Changed source";
        };
        const oldChoice = window.showChoice;
        const oldConfirm = window.showConfirm;
        window.showChoice = async () => { alter(); return "option2"; };
        window.showConfirm = async () => { alter(); return true; };
        try {
          if (kind === "script") await sendScriptToCallSheet();
          if (kind === "period") await pushPeriodToCallSheet(0);
          if (kind === "gameplan") await pushGamePlanToCallSheet();
          if (kind === "box") await pushGamePlanBoxToCallSheet("Run");
          return {
            rows: callSheet["1st-down"].left.map((row) => row.play),
            message: document.querySelector(".toast")?.textContent,
          };
        } finally {
          window.showChoice = oldChoice;
          window.showConfirm = oldConfirm;
        }
      }, { kind: route, change });
      expect(result.rows).toEqual([]);
      expect(result.message).toContain("changed");
    }
  });
}

test("handoff refuses unreadable stored Call Sheet data", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["must-haves"].left = [{ play: "Existing call" }];
    saveCallSheet();
    callSheetNeedsInit = true;
    script = [{ isSeparator: true, label: "Period" }, { play: "New call", type: "Run", preferredDown: "1" }];
    const oldGet = storageManager.get;
    storageManager.get = function (key, ...args) {
      if (key === STORAGE_KEYS.CALL_SHEET) throw new Error("read failed");
      return oldGet.call(this, key, ...args);
    };
    try {
      await sendScriptToCallSheet();
      return { needsInit: callSheetNeedsInit, message: document.querySelector(".toast")?.textContent };
    } finally { storageManager.get = oldGet; }
  });
  expect(result.needsInit).toBe(true);
  expect(result.message).toContain("Error initializing");
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET)["must-haves"].left[0].play)).toBe("Existing call");
});

test("handoff does not carry an old in-memory sheet into an empty workspace", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["must-haves"].left = [{ play: "Old workspace" }];
    storageManager.remove(STORAGE_KEYS.CALL_SHEET);
    storageManager.remove(STORAGE_KEYS.CALL_SHEET_SETTINGS);
    callSheetNeedsInit = true;
    script = [{ isSeparator: true, label: "Period" }, { play: "New call", type: "Run", preferredDown: "1" }];
    const original = window.showChoice;
    window.showChoice = async () => "option1";
    try {
      await sendScriptToCallSheet();
      return storageManager.get(STORAGE_KEYS.CALL_SHEET)["must-haves"].left;
    } finally { window.showChoice = original; }
  });
  expect(result).toEqual([]);
});

test("pending Call Sheet writes block a handoff without hiding retry", async ({ page }) => {
  const result = await page.evaluate(async () => {
    script = [{ isSeparator: true, label: "Period" }, { play: "New call", type: "Run", preferredDown: "1" }];
    const oldSet = storageManager.set;
    const oldChoice = window.showChoice;
    let prompted = false;
    storageManager.set = function (key, ...args) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : oldSet.call(this, key, ...args);
    };
    window.showChoice = async () => { prompted = true; return "option1"; };
    try {
      callSheet["must-haves"].left = [{ play: "Unsaved call" }];
      saveCallSheet();
      await sendScriptToCallSheet();
      return { prompted, rows: callSheet["must-haves"].left.map((row) => row.play), message: document.querySelector(".toast")?.textContent };
    } finally {
      storageManager.set = oldSet;
      window.showChoice = oldChoice;
    }
  });
  expect(result.prompted).toBe(false);
  expect(result.rows).toEqual(["Unsaved call"]);
  expect(result.message).toContain("retry");
});

test("a save failure during confirmation blocks the handoff and keeps retry visible", async ({ page }) => {
  const result = await page.evaluate(async () => {
    script = [{ isSeparator: true, label: "Period" }, { play: "Sent call", type: "Run", preferredDown: "1" }];
    const oldSet = storageManager.set;
    const oldChoice = window.showChoice;
    window.showChoice = async () => {
      storageManager.set = function (key, ...args) {
        return key === STORAGE_KEYS.CALL_SHEET ? false : oldSet.call(this, key, ...args);
      };
      callSheet["1st-down"].left = [{ play: "Unsaved call" }];
      saveCallSheet();
      return "option2";
    };
    try {
      await sendScriptToCallSheet();
      return {
        rows: callSheet["1st-down"].left.map((row) => row.play),
        pending: hasUnsavedCallSheetWrites(),
        message: document.querySelector(".toast")?.textContent,
      };
    } finally {
      storageManager.set = oldSet;
      window.showChoice = oldChoice;
    }
  });
  expect(result.rows).toEqual(["Unsaved call"]);
  expect(result.pending).toBe(true);
  expect(result.message).toContain("retry");
});

test("period handoff escapes its label in the confirmation", async ({ page }) => {
  const message = await page.evaluate(async () => {
    script = [{ isSeparator: true, label: '<img src=x onerror=alert(1)>' }, { play: "Call", type: "Run" }];
    const original = window.showConfirm;
    let text;
    window.showConfirm = async (value) => { text = value; return false; };
    try { await pushPeriodToCallSheet(0); } finally { window.showConfirm = original; }
    return text;
  });
  expect(message).toContain("&lt;img");
  expect(message).not.toContain("<img");
});

for (const route of ["script", "period", "gameplan", "box"]) {
  test(`${route} handoff refuses a stale confirmation`, async ({ page }) => {
    const result = await page.evaluate(async (kind) => {
      const play = { id: "handoff-play", formation: "Trips", play: "Old source", type: "Run", preferredDown: "1" };
      script = [{ isSeparator: true, label: "Period" }, play];
      bulkSelectedRows.clear();
      _gpUpdateBoard((board) => { board.assignments.Run = [play]; });
      const changeSheet = () => {
        callSheet["1st-down"].left = [{ play: "Newer call" }];
        saveCallSheet();
      };
      const oldChoice = window.showChoice;
      const oldConfirm = window.showConfirm;
      window.showChoice = async () => { changeSheet(); return "option2"; };
      window.showConfirm = async () => { changeSheet(); return true; };
      try {
        if (kind === "script") await sendScriptToCallSheet();
        if (kind === "period") await pushPeriodToCallSheet(0);
        if (kind === "gameplan") await pushGamePlanToCallSheet();
        if (kind === "box") await pushGamePlanBoxToCallSheet("Run");
        return {
          rows: callSheet["1st-down"].left.map((row) => row.play),
          message: document.querySelector(".toast")?.textContent,
        };
      } finally {
        window.showChoice = oldChoice;
        window.showConfirm = oldConfirm;
      }
    }, route);
    expect(result.rows).toEqual(["Newer call"]);
    expect(result.message).toContain("changed");
  });
}

for (const route of ["script", "gameplan"]) {
  test(`${route} handoff Undo persists when the sheet has not changed`, async ({ page }) => {
    await page.evaluate(async (kind) => {
      const play = { id: "handoff-play", formation: "Trips", play: "Sent call", type: "Run", preferredDown: "1" };
      callSheet["must-haves"].left = [{ play: "Existing call" }];
      saveCallSheet();
      script = [{ isSeparator: true, label: "Period" }, play];
      bulkSelectedRows.clear();
      _gpUpdateBoard((board) => { board.assignments.Run = [play]; });
      const original = window.showChoice;
      window.showChoice = async () => "option1";
      try {
        if (kind === "script") await sendScriptToCallSheet();
        else await pushGamePlanToCallSheet();
      } finally { window.showChoice = original; }
    }, route);
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    expect(await page.evaluate(() => ({
      rows: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left,
      existing: storageManager.get(STORAGE_KEYS.CALL_SHEET)["must-haves"].left.map((row) => row.play),
    }))).toEqual({ rows: [], existing: ["Existing call"] });
  });

  test(`${route} handoff Undo does not replace newer Call Sheet work`, async ({ page }) => {
    await page.evaluate(async (kind) => {
      const play = { id: "handoff-play", formation: "Trips", play: "Sent call", type: "Run", preferredDown: "1" };
      script = [{ isSeparator: true, label: "Period" }, play];
      bulkSelectedRows.clear();
      _gpUpdateBoard((board) => { board.assignments.Run = [play]; });
      const original = window.showChoice;
      window.showChoice = async () => "option1";
      try {
        if (kind === "script") await sendScriptToCallSheet();
        else await pushGamePlanToCallSheet();
      } finally { window.showChoice = original; }
      callSheet["1st-down"].left.push({ play: "Newer call" });
      saveCallSheet();
    }, route);
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    expect(await page.evaluate(() => callSheet["1st-down"].left.map((row) => row.play))).toContain("Newer call");
    await expect(page.locator(".toast")).toContainText("changed");
  });
}

test("handoff Undo rejects an account change and reports a failed undo save", async ({ page }) => {
  for (const mode of ["account", "failed-save"]) {
    await page.evaluate(async () => {
      script = [{ isSeparator: true, label: "Period" }, { play: "Sent call", type: "Run", preferredDown: "1" }];
      const original = window.showChoice;
      window.showChoice = async () => "option1";
      try { await sendScriptToCallSheet(); } finally { window.showChoice = original; }
    });
    const result = await page.evaluate((kind) => {
      if (kind === "account") window.dispatchEvent(new Event("bc-auth-context-changed"));
      const original = storageManager.set;
      if (kind === "failed-save") {
        storageManager.set = function (key, ...args) {
          return key === STORAGE_KEYS.CALL_SHEET ? false : original.call(this, key, ...args);
        };
      }
      try {
        document.querySelector(".toast button").click();
        return {
          message: document.querySelector(".toast")?.textContent,
          pending: hasUnsavedCallSheetWrites(),
          rows: callSheet["1st-down"].left.map((row) => row.play),
        };
      } finally { storageManager.set = original; }
    }, mode);
    if (mode === "account") {
      expect(result.message).toContain("changed");
      expect(result.rows).toContain("Sent call");
      await page.evaluate(() => { callSheet["1st-down"].left = []; saveCallSheet(); });
    } else {
      expect(result.message).toContain("could not be saved");
      expect(result.pending).toBe(true);
    }
  }
});

test("Wristband send preserves the saved sheet and lettered wristband number across reload", async ({ page }) => {
  await page.evaluate(async () => {
    callSheet["must-haves"].left = [{ play: "Existing call" }];
    saveCallSheet();
    callSheet = { "must-haves": { left: [{ play: "Stale memory" }], right: [] } };
    callSheetNeedsInit = true;
    wristbandCards = [
      { name: "Card A", data: [] },
      { name: "Card B", data: [null, { id: "wb-call", formation: "Trips", play: "New call", type: "Run", preferredDown: "1" }] },
    ];
    wbNumberStyle = "letters";
    currentCardIndex = 1;
    const original = window.showChoice;
    window.showChoice = async () => "option1";
    try { await sendWristbandToCallSheet(); } finally { window.showChoice = original; }
  });
  await page.reload();
  await goToTab(page, "callsheet");
  const result = await page.evaluate(() => ({
    existing: callSheet["must-haves"].left.map((row) => row.play),
    wristbandNumber: Object.values(callSheet).flatMap((bucket) => [...(bucket.left || []), ...(bucket.right || [])])
      .find((row) => row.play === "New call")?.wristbandNumber,
  }));
  expect(result).toEqual({ existing: ["Existing call"], wristbandNumber: "B12" });
});

for (const change of ["sheet", "card", "account", "numbering"]) {
  test(`Wristband send rejects a changed ${change} during confirmation`, async ({ page }) => {
    const result = await page.evaluate(async (changeType) => {
      wristbandCards = [
        { name: "Card A", data: [] },
        { name: "Card B", data: [{ id: "wb-call", play: "Old call", type: "Run", preferredDown: "1" }] },
      ];
      currentCardIndex = 1;
      wbNumberStyle = "letters";
      const original = window.showChoice;
      window.showChoice = async () => {
        if (changeType === "sheet") { callSheet["1st-down"].left = [{ play: "Newer call" }]; saveCallSheet(); }
        if (changeType === "card") wristbandCards[1].data[0].play = "Changed call";
        if (changeType === "account") window.dispatchEvent(new Event("bc-auth-context-changed"));
        if (changeType === "numbering") wbNumberStyle = "continuous";
        return "option2";
      };
      try {
        await sendWristbandToCallSheet();
        return { rows: callSheet["1st-down"].left.map((row) => row.play), message: document.querySelector(".toast")?.textContent };
      } finally { window.showChoice = original; }
    }, change);
    expect(result.rows).toEqual(change === "sheet" ? ["Newer call"] : []);
    expect(result.message).toContain("changed");
  });
}

test("Wristband send retains failed-save warning and does not offer Undo", async ({ page }) => {
  const result = await page.evaluate(async () => {
    wristbandCards = [{ name: "Card", data: [{ id: "wb-call", play: "New call", type: "Run", preferredDown: "1" }] }];
    currentCardIndex = 0;
    const oldChoice = window.showChoice;
    const oldSet = storageManager.set;
    window.showChoice = async () => "option1";
    storageManager.set = function (key, ...args) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : oldSet.call(this, key, ...args);
    };
    try {
      await sendWristbandToCallSheet();
      return { pending: hasUnsavedCallSheetWrites(), message: document.querySelector(".toast")?.textContent };
    } finally { storageManager.set = oldSet; window.showChoice = oldChoice; }
  });
  expect(result.pending).toBe(true);
  expect(result.message).toContain("could not be saved");
  expect(result.message).not.toContain("Undo");
});

test("Wristband send Undo cannot overwrite later sheet edits", async ({ page }) => {
  await page.evaluate(async () => {
    wristbandCards = [{ name: "Card", data: [{ id: "wb-call", play: "Sent call", type: "Run", preferredDown: "1" }] }];
    currentCardIndex = 0;
    const original = window.showChoice;
    window.showChoice = async () => "option1";
    try { await sendWristbandToCallSheet(); } finally { window.showChoice = original; }
    callSheet["1st-down"].left.push({ play: "Newer call" });
    saveCallSheet();
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  expect(await page.evaluate(() => callSheet["1st-down"].left.map((row) => row.play))).toContain("Newer call");
  await expect(page.locator(".toast")).toContainText("changed");
});

test("Wristband send Undo persists when no later edits were made", async ({ page }) => {
  await page.evaluate(async () => {
    callSheet["must-haves"].left = [{ play: "Existing call" }];
    saveCallSheet();
    wristbandCards = [{ name: "Card", data: [{ id: "wb-call", play: "Sent call", type: "Run", preferredDown: "1" }] }];
    currentCardIndex = 0;
    const original = window.showChoice;
    window.showChoice = async () => "option1";
    try { await sendWristbandToCallSheet(); } finally { window.showChoice = original; }
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => ({
    original: callSheet["must-haves"].left.map((row) => row.play),
    sent: callSheet["1st-down"].left.map((row) => row.play),
  }))).toEqual({ original: ["Existing call"], sent: [] });
});

for (const change of ["sheet", "account"]) {
  test(`Wristband load rejects a changed ${change} while its picker is open`, async ({ page }) => {
    const result = await page.evaluate((kind) => {
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
        id: "band", title: "Test band", cards: [{ data: [{ play: "Call" }] }],
      }]);
      openLoadWristbandModal();
      document.getElementById("loadWristbandSelect").value = "0";
      if (kind === "sheet") callSheetSettings.customNames["1st-down"] = "New name";
      else window.dispatchEvent(new Event("bc-auth-context-changed"));
      loadWristbandToCallSheet();
      return { name: callSheetSettings.loadedWristbandName, message: document.querySelector(".toast")?.textContent };
    }, change);
    expect(result.name).toBe("");
    expect(result.message).toContain("changed");
  });
}

test("Wristband load rejects a changed saved library while the picker is open", async ({ page }) => {
  const result = await page.evaluate(() => {
    const records = [
      { id: "first", title: "First", cards: [{ data: [{ play: "First play" }] }] },
      { id: "second", title: "Second", cards: [{ data: [{ play: "Second play" }] }] },
    ];
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, records);
    openLoadWristbandModal();
    document.getElementById("loadWristbandSelect").value = "0";
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, records.reverse());
    loadWristbandToCallSheet();
    return { name: callSheetSettings.loadedWristbandName, message: document.querySelector(".toast")?.textContent };
  });
  expect(result.name).toBe("");
  expect(result.message).toContain("changed");
});

test("Wristband load saves its numbered calls and auto category after retry", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheetSettings.wristbandAutoCategoryId = "base-pass";
    saveCallSheetSettings();
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      id: "band", title: "Test band", cards: [{ data: [{ id: "pass", formation: "Trips", play: "Mesh", type: "Pass" }] }],
    }]);
    openLoadWristbandModal();
    document.getElementById("loadWristbandSelect").value = "0";
    const oldSet = storageManager.set;
    storageManager.set = function (key, ...args) {
      return key === STORAGE_KEYS.CALL_SHEET_SETTINGS ? false : oldSet.call(this, key, ...args);
    };
    try {
      loadWristbandToCallSheet();
      const failed = { pending: hasUnsavedCallSheetWrites(), message: document.querySelector(".toast")?.textContent };
      storageManager.set = oldSet;
      const retried = retryCallSheetWrites();
      return { failed, retried };
    } finally { storageManager.set = oldSet; }
  });
  expect(result.failed.pending).toBe(true);
  expect(result.failed.message).toContain("could not be saved");
  expect(result.retried).toBe(true);
  await page.reload();
  await goToTab(page, "callsheet");
  const restored = await page.evaluate(() => ({
    name: callSheetSettings.loadedWristbandName,
    entries: [...callSheet["base-pass"].left, ...callSheet["base-pass"].right].map((play) => [play.play, play.wristbandNumber]),
  }));
  expect(restored).toEqual({ name: "Test band", entries: [["Mesh", 11]] });
});

test("Wristband load can add and link numbered plays from every saved card", async ({ page }) => {
  await page.evaluate(() => {
    callSheetSettings.wristbandAutoCategoryId = "base-pass";
    callSheet["base-pass"].left.push({ id: "previous-pass", play: "Previous Pass", type: "Pass" });
    saveCallSheetSettings();
    saveCallSheet();
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      id: "add-and-link",
      title: "Game Day",
      numberStyle: "letters",
      cards: [
        { name: "Card A", data: [{ id: "transfer-run", play: "Power", type: "Run" }] },
        { name: "Card B", data: [{ id: "transfer-pass", play: "Mesh", type: "Pass" }] },
      ],
    }]);
    openLoadWristbandModal();
  });
  const loader = page.getByRole("dialog", { name: "Load Wristband to Call Sheet" });
  await loader.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: "Game Day" });
  await expect(loader.getByRole("status")).toContainText("2 numbered plays across 2 cards");
  await expect(loader.getByRole("status")).toContainText(/“Link numbers” replaces .* with 1 matching pass/);
  await loader.getByRole("button", { name: "Add plays & link" }).click();
  const review = page.getByRole("dialog", { name: "Add Wristband Plays" });
  await review.getByRole("button", { name: /append|add.*play/i }).click();
  await expect(loader).toBeHidden();

  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => ({
    linked: callSheetSettings.loadedWristbandName,
    runs: [...callSheet["base-run"].left, ...callSheet["base-run"].right]
      .map((play) => [play.play, play.wristbandNumber]),
    passes: [...callSheet["base-pass"].left, ...callSheet["base-pass"].right]
      .map((play) => [play.play, play.wristbandNumber ?? null]),
  }))).toEqual({
    linked: "Game Day",
    runs: [["Power", "A11"]],
    passes: [["Previous Pass", null], ["Mesh", "B11"]],
  });
});

test("failed sheet and settings writes retain recovery and retry the latest edits", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    const failedKeys = new Set([STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALL_SHEET_SETTINGS]);
    storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, { timestamp: Date.now(), callSheet: { legacy: { left: [], right: [] } } });
    storageManager.set = function (key, value, options) {
      if (failedKeys.has(key)) return false;
      return originalSet.call(this, key, value, options);
    };
    callSheet["1st-down"].left = [{ play: "First" }];
    const first = saveCallSheet();
    callSheet["1st-down"].left.push({ play: "Latest" });
    saveCallSheet();
    callSheetSettings.customNames["1st-down"] = "Special";
    saveCallSheetSettings();
    failedKeys.delete(STORAGE_KEYS.CALL_SHEET_SETTINGS);
    saveCallSheetSettings();
    const retained = Boolean(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null));
    const pending = hasUnsavedCallSheetWrites();
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    const blockedLogout = logoutAuth();
    return blockedLogout.then((loggedOut) => {
      failedKeys.clear();
      const retried = retryCallSheetWrites();
      storageManager.set = originalSet;
      return {
        first, retained, pending, prevented: event.defaultPrevented, loggedOut, retried,
        saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left.map((play) => play.play),
        setting: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customNames["1st-down"],
        remaining: hasUnsavedCallSheetWrites(),
      };
    });
  });
  expect(result).toEqual({
    first: false, retained: true, pending: true, prevented: true, loggedOut: false,
    retried: true, saved: ["First", "Latest"], setting: "Special", remaining: false,
  });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["1st-down"].left.map((play) => play.play))).toEqual(["First", "Latest"]);
});

test("failed Call Sheet writes create account-scoped review evidence that survives forced tab close", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local device journal regression.");
  const identity = { role: "coach", username: "review-owner", teamId: "review-team" };
  await page.evaluate((user) => {
    window.getCurrentAuthUser = () => user;
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET || key === STORAGE_KEYS.CALLSHEET_NOTES
        ? false : originalSet.call(this, key, value, options);
    };
    callSheet["1st-down"].left = [{ play: "First" }];
    saveCallSheet();
    callSheet["1st-down"].left[0].play = "Latest";
    saveCallSheet();
    csNotes["1st-down"] = "Review note";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    storageManager.set = originalSet;
  }, identity);
  await expect.poll(() => page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
  await expect(page.locator(".toast")).toContainText("review copy was recorded");
  const context = page.context();
  await page.close({ runBeforeUnload: false });
  const reopened = await context.newPage();
  await login(reopened, { role: "coach", username: "coach" });
  await dismissFirstUse(reopened);
  await goToTab(reopened, "callsheet");
  await reopened.evaluate((user) => { window.getCurrentAuthUser = () => user; }, identity);
  const actionsFab = reopened.locator("#pageActionsFab");
  if (await actionsFab.isVisible()) {
    await actionsFab.click();
  } else {
    await reopened.locator("#callsheet").getByRole("button", { name: /Actions/ }).click();
  }
  await reopened.locator("#pageActionsSheet").getByRole("button", { name: /Review recovery copies/ }).click();
  const reviewPicker = reopened.getByRole("dialog", { name: "Blocked Editor Review" });
  await reviewPicker.getByRole("button", { name: "Call Sheet" }).click();
  const reviewChoice = reopened.getByRole("dialog", { name: "Download Editor Copy" });
  const downloadPromise = reopened.waitForEvent("download");
  await reviewChoice.getByRole("button", { name: "Download review copy" }).click();
  const download = await downloadPromise;
  const downloadedCopy = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(downloadedCopy.source).toBe("callsheet");
  expect(downloadedCopy.editor.records.callSheet["1st-down"].left[0].play).toBe("Latest");
  const result = await reopened.evaluate(async (user) => {
    window.getCurrentAuthUser = () => user;
    const records = await storageManager.listBlockedEditorEvidence();
    const file = storageManager.getBlockedEditorEvidenceReviewText(records[0]);
    const otherActorUser = { ...user, username: "other-coach" };
    window.getCurrentAuthUser = () => otherActorUser;
    const otherActor = await storageManager.listBlockedEditorEvidence();
    const otherTeamUser = { ...user, teamId: "other-team" };
    window.getCurrentAuthUser = () => otherTeamUser;
    const otherTeam = await storageManager.listBlockedEditorEvidence();
    window.getCurrentAuthUser = () => user;
    const clear = await storageManager.clearPendingWorkspaceSyncLedger()
      .then(() => "unexpected success", (error) => error.cause?.message || error.message);
    const wrongFile = await storageManager.removeVerifiedBlockedEditorEvidence(records[0], new Blob(["wrong"]))
      .then(() => "unexpected success", (error) => error.message);
    const retainedAfterMismatch = (await storageManager.listBlockedEditorEvidence()).length;
    await storageManager.removeVerifiedBlockedEditorEvidence(records[0], new Blob([file]));
    return {
      source: records[0].source,
      sheet: records[0].editor.records[STORAGE_KEYS.CALL_SHEET]["1st-down"].left[0].play,
      note: records[0].editor.records[STORAGE_KEYS.CALLSHEET_NOTES]["1st-down"],
      current: callSheet["1st-down"].left.map((play) => play.play),
      review: JSON.parse(file),
      otherActor, otherTeam, clear, wrongFile, retainedAfterMismatch,
      remaining: (await storageManager.listBlockedEditorEvidence()).length,
    };
  }, identity);
  expect(result.source).toBe("callsheet");
  expect(result.sheet).toBe("Latest");
  expect(result.note).toBe("Review note");
  expect(result.current).not.toContain("Latest");
  expect(result.review.notice).toContain("Do not automatically restore or publish");
  expect(result.otherActor).toEqual([]);
  expect(result.otherTeam).toEqual([]);
  expect(result.clear).toMatch(/blocked editor evidence needs recovery/i);
  expect(result.wrongFile).toContain("does not match");
  expect(result.retainedAfterMismatch).toBe(1);
  expect(result.remaining).toBe(0);
});

test("Call Sheet review capture records later failed edits without claiming they are saved", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local device journal regression.");
  await page.evaluate(() => {
    const user = { role: "coach", username: "review-owner", teamId: "review-team" };
    window.getCurrentAuthUser = () => user;
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
    };
    callSheet["1st-down"].left = [{ play: "First" }];
    saveCallSheet();
  });
  await expect.poll(() => page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
  await page.evaluate(() => {
    callSheet["1st-down"].left[0].play = "Intermediate";
    saveCallSheet();
    callSheet["1st-down"].left[0].play = "Latest";
    saveCallSheet();
  });
  await expect.poll(() => page.evaluate(async () =>
    (await storageManager.listBlockedEditorEvidence()).some((record) =>
      record.editor.records[STORAGE_KEYS.CALL_SHEET]["1st-down"].left[0].play === "Latest",
    ),
  )).toBe(true);
  expect(await page.evaluate(() => hasUnsavedCallSheetWrites())).toBe(true);
  await expect(page.locator(".toast")).toContainText("could not be saved");
});

test("Call Sheet captures serialize newer edits while an earlier capture is in flight", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local device journal regression.");
  await page.evaluate(() => {
    const user = { role: "coach", username: "review-owner", teamId: "review-team" };
    window.getCurrentAuthUser = () => user;
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
    };
    const append = storageManager.appendBlockedEditorEvidence.bind(storageManager);
    let first = true;
    storageManager.appendBlockedEditorEvidence = (source, editor) => {
      const result = append(source, editor);
      if (!first) return result;
      first = false;
      return result.then((record) => new Promise((resolve) => {
        window.releaseCallSheetCapture = () => resolve(record);
      }));
    };
    callSheet["1st-down"].left = [{ play: "First" }];
    saveCallSheet();
  });
  await page.waitForFunction(() => typeof window.releaseCallSheetCapture === "function");
  await page.evaluate(() => {
    callSheet["1st-down"].left[0].play = "Latest";
    saveCallSheet();
  });
  await page.waitForFunction(() => Boolean(blockedEditorCaptureQueues.get("callsheet")?.pending));
  await page.evaluate(() => window.releaseCallSheetCapture());
  await expect.poll(() => page.evaluate(async () =>
    (await storageManager.listBlockedEditorEvidence()).some((record) =>
      record.editor.records[STORAGE_KEYS.CALL_SHEET]["1st-down"].left[0].play === "Latest",
    ),
  )).toBe(true);
});

test("an account change during Call Sheet capture does not expose evidence to another account", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local device journal regression.");
  await page.evaluate(() => {
    const owner = { role: "coach", username: "review-owner", teamId: "review-team" };
    const other = { role: "coach", username: "other-coach", teamId: "review-team" };
    window.testCaptureOwner = owner;
    window.testCaptureOther = other;
    window.getCurrentAuthUser = () => owner;
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
    };
    const append = storageManager.appendBlockedEditorEvidence.bind(storageManager);
    storageManager.appendBlockedEditorEvidence = (source, editor) =>
      append(source, editor).then((record) => new Promise((resolve) => {
        window.releaseCallSheetCapture = () => resolve(record);
      }));
    callSheet["1st-down"].left = [{ play: "Private call" }];
    saveCallSheet();
  });
  await page.waitForFunction(() => typeof window.releaseCallSheetCapture === "function");
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => window.testCaptureOther;
    window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
    window.releaseCallSheetCapture();
  });
  const result = await page.evaluate(async () => {
    const other = await storageManager.listBlockedEditorEvidence();
    window.getCurrentAuthUser = () => window.testCaptureOwner;
    const owner = await storageManager.listBlockedEditorEvidence();
    return { other, owner, pending: hasUnsavedCallSheetWrites() };
  });
  expect(result.other).toEqual([]);
  expect(result.owner).toHaveLength(1);
  expect(result.owner[0].editor.records.callSheet["1st-down"].left[0].play).toBe("Private call");
  expect(result.pending).toBe(false);
});

test("Call Sheet evidence failure keeps the failed save visible and retryable", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local device journal regression.");
  await page.evaluate(() => {
    const user = { role: "coach", username: "review-owner", teamId: "review-team" };
    window.getCurrentAuthUser = () => user;
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
    };
    storageManager.appendBlockedEditorEvidence = async () => { throw new Error("Journal unavailable"); };
    callSheet["1st-down"].left = [{ play: "Unsaved" }];
    saveCallSheet();
    storageManager.set = originalSet;
  });
  const failureToast = page.locator(".toast").filter({ hasText: "review copy could not be confirmed" });
  await expect(failureToast).toHaveCSS("opacity", "1");
  expect(await page.evaluate(() => ({
    pending: hasUnsavedCallSheetWrites(),
    call: callSheet["1st-down"].left[0].play,
  }))).toEqual({ pending: true, call: "Unsaved" });
  await failureToast.getByRole("button", { name: "Retry" }).click();
  expect(await page.evaluate(() => hasUnsavedCallSheetWrites())).toBe(false);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["1st-down"].left[0].play)).toBe("Unsaved");
});

test("an expired session retries pending Call Sheet writes before locking", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    let fail = true;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET && fail
        ? false
        : originalSet.call(this, key, value, options);
    };
    try {
      callSheet["1st-down"].left = [{ play: "Session recovery" }];
      saveCallSheet();
      fail = false;
      window.dispatchEvent(new CustomEvent("bc-auth-session-required"));
      return {
        saved: storageManager.get(STORAGE_KEYS.CALL_SHEET, {})["1st-down"]?.left[0]?.play,
        user: getCurrentAuthUser(),
        pending: hasUnsavedCallSheetWrites(),
        overlay: Boolean(document.getElementById("authLoginOverlay")),
      };
    } finally {
      storageManager.set = originalSet;
    }
  });
  expect(result).toEqual({ saved: "Session recovery", user: null, pending: false, overlay: true });
});

test("an expired session warns on the login screen when Call Sheet retry fails", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
    };
    try {
      callSheet["1st-down"].left = [{ play: "Unsaved call" }];
      saveCallSheet();
      window.dispatchEvent(new CustomEvent("bc-auth-session-required"));
      return {
        user: getCurrentAuthUser(),
        message: document.getElementById("authLoginOverlay")?.textContent,
        pending: hasUnsavedCallSheetWrites(),
      };
    } finally {
      storageManager.set = originalSet;
    }
  });
  expect(result.user).toBeNull();
  expect(result.pending).toBe(false);
  expect(result.message).toContain("Call Sheet changes could not be saved");
});

test("reinitializing the Call Sheet preserves pending writes until retry and reload", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Previously saved" }];
    callSheetSettings.customNames["1st-down"] = "Old name";
    csNotes["1st-down"] = "Old note";
    csTargets["1st-down"] = 1;
    saveCallSheet();
    saveCallSheetSettings();
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
    persistCallSheetCategoryOrder();
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, []);
    document.getElementById("callsheetShowFormation").checked = true;
    saveCallSheetDisplayOptions();

    const originalSet = storageManager.set;
    const failures = new Set([
      STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALL_SHEET_SETTINGS,
      STORAGE_KEYS.CALLSHEET_NOTES, STORAGE_KEYS.CALLSHEET_TARGETS,
      STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER,
      STORAGE_KEYS.CALLSHEET_COLLAPSED, STORAGE_KEYS.CALLSHEET_DISPLAY_OPTIONS,
    ]);
    storageManager.set = function (key, value, options) {
      return failures.has(key) ? false : originalSet.call(this, key, value, options);
    };
    try {
      callSheet["1st-down"].left = [{ play: "Pending call" }];
      callSheetSettings.customNames["1st-down"] = "Pending name";
      csNotes["1st-down"] = "Pending note";
      csTargets["1st-down"] = 9;
      csCategoryOrder.front.reverse();
      csCollapsed.add("1st-down");
      document.getElementById("callsheetShowFormation").checked = false;
      saveCallSheet();
      saveCallSheetSettings();
      _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
      _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
      persistCallSheetCategoryOrder();
      _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, [...csCollapsed]);
      saveCallSheetDisplayOptions();

      callSheetNeedsInit = true;
      ensureCallSheetReady();
      const current = {
        play: callSheet["1st-down"].left[0].play,
        name: callSheetSettings.customNames["1st-down"],
        note: csNotes["1st-down"],
        target: csTargets["1st-down"],
        firstCategory: csCategoryOrder.front[0],
        collapsed: csCollapsed.has("1st-down"),
        formation: document.getElementById("callsheetShowFormation").checked,
        pending: hasUnsavedCallSheetWrites(),
      };
      failures.clear();
      return { current, retried: retryCallSheetWrites() };
    } finally {
      storageManager.set = originalSet;
    }
  });
  expect(result).toEqual({
    current: { play: "Pending call", name: "Pending name", note: "Pending note", target: 9, firstCategory: "must-haves", collapsed: true, formation: false, pending: true },
    retried: true,
  });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => ({
    play: callSheet["1st-down"].left[0].play,
    name: callSheetSettings.customNames["1st-down"],
    note: csNotes["1st-down"],
    target: csTargets["1st-down"],
    firstCategory: csCategoryOrder.front[0],
    collapsed: csCollapsed.has("1st-down"),
    formation: document.getElementById("callsheetShowFormation").checked,
  }))).toEqual({ play: "Pending call", name: "Pending name", note: "Pending note", target: 9, firstCategory: "must-haves", collapsed: true, formation: false });
});

test("failed metadata and linked Index Card library writes remain retryable", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const originalSet = storageManager.set;
    const failures = new Set([STORAGE_KEYS.CALLSHEET_NOTES, STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY]);
    storageManager.set = function (key, value, options) {
      if (failures.has(key)) return false;
      return originalSet.call(this, key, value, options);
    };
    csNotes["1st-down"] = "Review pressure";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    const card = _csNewCard("Friday");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    const input = document.createElement("input");
    input.id = "csIndexLibraryName";
    input.value = "Friday";
    document.body.appendChild(input);
    await saveCallSheetIndexCardToLibrary();
    const pending = hasUnsavedCallSheetWrites();
    const linked = Boolean(card.libraryId);
    failures.clear();
    const retried = retryCallSheetWrites();
    input.remove();
    storageManager.set = originalSet;
    return {
      pending, linked, retried,
      note: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES)["1st-down"],
      card: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].name,
      savedLink: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).indexCards[0].libraryId,
    };
  });
  expect(result.pending).toBe(true);
  expect(result.linked).toBe(true);
  expect(result.retried).toBe(true);
  expect(result.note).toBe("Review pressure");
  expect(result.card).toBe("Friday");
  expect(result.savedLink).toBeTruthy();
});

test("Index Card picker and moves update the linked library", async ({ page }) => {
  const result = await page.evaluate(() => {
    const card = _csNewCard("Linked");
    const source = { id: "source", categoryId: "2nd-medium", hash: "left", targetHash: "left", label: "Source", playKeys: [] };
    const target = { id: "target", categoryId: "2nd-medium", hash: "left", targetHash: "left", label: "Target", playKeys: [] };
    card.front = [source, target];
    card.libraryId = "library-card";
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    saveCallSheetSettings();
    const play = { id: "source-play", formation: "Trips", play: "Power" };
    callSheet["2nd-medium"].left = [];
    const identity = _csIndexIdentity(play);
    openCallSheetPlayPicker("2nd-medium", "left");
    _csIndexPickerBucketId = source.id;
    addCallSheetPlayFromPicker(play);
    const afterPicker = safeDeepClone(storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card);
    onCallSheetIndexCardDroppedPlay(play, target.id);
    onCallSheetIndexCardMovedPlay(play, source.id, target.id);
    const afterMove = safeDeepClone(storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card);
    return { identity, afterPicker, afterMove };
  });
  expect(result.afterPicker.front[0].playKeys).toEqual([result.identity]);
  expect(result.afterMove.front[0].playKeys).toEqual([]);
  expect(result.afterMove.front[1].playKeys).toEqual([result.identity]);
  await page.reload();
  await goToTab(page, "callsheet");
  const reloaded = await page.evaluate(() => ({
    library: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card.front.map((bucket) => bucket.playKeys),
    working: callSheetSettings.indexCards[0].front.map((bucket) => bucket.playKeys),
    calls: callSheet["2nd-medium"].left.map((play) => play.play),
  }));
  expect(reloaded.library).toEqual([[], [result.identity]]);
  expect(reloaded.working).toEqual(reloaded.library);
  expect(reloaded.calls).toEqual(["Power"]);
});

test("dropping a previously hidden call restores it to an unscoped Index Card bucket", async ({ page }) => {
  const result = await page.evaluate(() => {
    const card = _csNewCard("Linked");
    const play = { id: "play", formation: "Trips", play: "Power" };
    const identity = _csIndexIdentity(play);
    const bucket = { id: "target", categoryId: "2nd-medium", hash: "left", targetHash: "left", label: "Target", excludedPlayKeys: [identity] };
    card.front = [bucket];
    card.libraryId = "library-card";
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    callSheet["2nd-medium"].left = [play];
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    onCallSheetIndexCardDroppedPlay(play, bucket.id);
    return {
      rows: _csBucketRows(bucket).map((row) => row.play.play),
      excluded: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card.front[0].excludedPlayKeys,
    };
  });
  expect(result).toEqual({ rows: ["Power"], excluded: [] });
});

test("failed linked library updates from card moves retain the latest membership for retry", async ({ page }) => {
  const result = await page.evaluate(() => {
    const card = _csNewCard("Linked");
    const play = { formation: "Trips", play: "Power" };
    const identity = _csIndexIdentity(play);
    card.front = [
      { id: "source", categoryId: "2nd-medium", hash: "left", playKeys: [identity] },
      { id: "target", categoryId: "2nd-medium", hash: "left", playKeys: [] },
    ];
    card.libraryId = "library-card";
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    const originalSet = storageManager.set;
    try {
      storageManager.set = function (key, value, options) {
        return key === STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY ? false : originalSet.call(this, key, value, options);
      };
      onCallSheetIndexCardDroppedPlay(play, "target");
      onCallSheetIndexCardMovedPlay(play, "source", "target");
      const pending = hasUnsavedCallSheetWrites();
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      return {
        identity, pending, retried,
        membership: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card.front.map((bucket) => bucket.playKeys),
      };
    } finally {
      storageManager.set = originalSet;
    }
  });
  expect(result.pending).toBe(true);
  expect(result.retried).toBe(true);
  expect(result.membership).toEqual([[], [result.identity]]);
});

test("Index Card family formatting follows calls through canonical reorder and reload", async ({ page }) => {
  const expected = await page.evaluate(() => {
    const calls = [
      { id: "a", formation: "Trips", play: "One" },
      { id: "b", formation: "Trips", play: "Two" },
      { id: "c", formation: "Trips", play: "Three", wristbandNumber: 3 },
    ];
    callSheet["2nd-medium"].left = calls;
    const card = _csNewCard("Family");
    const bucket = { id: "family", label: "Family", categoryId: "2nd-medium", hash: "left", family: {} };
    card.front = [bucket];
    card.libraryId = "family-library";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    let row = _csBucketRows(bucket).find((item) => item.play.id === "c");
    _csIndexSetFamily(bucket, row, "indent");
    _csIndexSetFamily(bucket, row, "compact");
    _csPersistCards();
    callSheet["2nd-medium"].left = [calls[0], calls[2], calls[1]];
    calls[2].wristbandNumber = 9;
    saveCallSheet();
    row = _csBucketRows(bucket).find((item) => item.play.id === "c");
    return { family: _csIndexFamily(bucket, row), compact: _csIndexCompact(bucket, row) };
  });
  expect(expected).toEqual({ family: true, compact: true });
  await page.reload();
  await goToTab(page, "callsheet");
  const after = await page.evaluate(() => {
    const bucket = callSheetSettings.indexCards[0].front[0];
    const libraryBucket = storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card.front[0];
    const row = _csBucketRows(bucket).find((item) => item.play.id === "c");
    const markup = _csIndexBucketMarkup(bucket, false);
    return {
      family: _csIndexFamily(bucket, row),
      compact: _csIndexCompact(bucket, row),
      libraryFamily: _csIndexFamily(libraryBucket, row),
      libraryCompact: _csIndexCompact(libraryBucket, row),
      printedFamilyRows: (markup.match(/cs-index-play--family/g) || []).length,
    };
  });
  expect(after).toEqual({ family: true, compact: true, libraryFamily: true, libraryCompact: true, printedFamilyRows: 1 });
});

test("existing Index Card family formatting survives source reordering and remains editable", async ({ page }) => {
  const result = await page.evaluate(() => {
    const calls = [
      { id: "a", formation: "Trips", play: "One" },
      { id: "b", formation: "Trips", play: "Two" },
      { id: "c", formation: "Trips", play: "Three" },
    ];
    callSheet["2nd-medium"].left = calls;
    const card = _csNewCard("Legacy");
    const bucket = { id: "family", label: "Family", categoryId: "2nd-medium", hash: "left", family: {} };
    card.front = [bucket];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const oldKey = _csBucketRows(bucket)[2].key;
    bucket.family[oldKey] = { indent: true, compact: true };
    callSheet["2nd-medium"].left = [calls[0], calls[2], calls[1]];
    const row = _csBucketRows(bucket).find((item) => item.play.id === "c");
    const before = [_csIndexFamily(bucket, row), _csIndexCompact(bucket, row)];
    _csIndexSetFamily(bucket, row, "compact");
    const after = [_csIndexFamily(bucket, row), _csIndexCompact(bucket, row)];
    return { before, after };
  });
  expect(result.before).toEqual([true, true]);
  expect(result.after).toEqual([true, false]);
});

test("editing a source play's notes keeps its Index Card formatting", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["2nd-medium"].left = [
      { id: "a", formation: "Trips", play: "One" },
      { id: "b", formation: "Trips", play: "Two", notes: "Before" },
    ];
    const bucket = { id: "family", categoryId: "2nd-medium", hash: "left", family: {} };
    const row = _csBucketRows(bucket)[1];
    _csIndexSetFamily(bucket, row, "indent");
    _csIndexSetFamily(bucket, row, "compact");
    row.play.notes = "After";
    const updated = _csBucketRows(bucket)[1];
    const before = [_csIndexFamily(bucket, updated), _csIndexCompact(bucket, updated)];
    _csIndexSetFamily(bucket, updated, "compact");
    _csIndexSetFamily(bucket, updated, "indent");
    row.play.notes = "Before";
    const reverted = _csBucketRows(bucket)[1];
    return { before, after: [_csIndexFamily(bucket, reverted), _csIndexCompact(bucket, reverted)] };
  });
  expect(result).toEqual({ before: [true, true], after: [false, false] });
});

test("ambiguous legacy formatting is not reassigned after a source reorder", async ({ page }) => {
  const result = await page.evaluate(() => {
    const first = { id: "same", formation: "Trips", play: "Power", playTag1: "A" };
    const second = { id: "same", formation: "Trips", play: "Power", playTag1: "B" };
    callSheet["2nd-medium"].left = [{ play: "Other" }, { play: "Another" }, second];
    const bucket = { id: "family", categoryId: "2nd-medium", hash: "left", family: {} };
    bucket.family[_csBucketRows(bucket)[2].key] = { indent: true };
    callSheet["2nd-medium"].left = [first, second];
    return _csBucketRows(bucket).map((row) => _csIndexFamily(bucket, row));
  });
  expect(result).toEqual([false, false]);
});

test("editing one reordered variant does not remove another variant's formatting", async ({ page }) => {
  const result = await page.evaluate(() => {
    const first = { id: "same", formation: "Trips", play: "Power", playTag1: "A" };
    const second = { id: "same", formation: "Trips", play: "Power", playTag1: "B" };
    callSheet["2nd-medium"].left = [first, second];
    const bucket = { id: "family", categoryId: "2nd-medium", hash: "left", family: {} };
    const rows = _csBucketRows(bucket);
    rows.forEach((row) => _csIndexSetFamily(bucket, row, "indent"));
    _csIndexSetFamily(bucket, rows[1], "compact");
    callSheet["2nd-medium"].left = [second, first];
    const movedRows = _csBucketRows(bucket);
    _csIndexSetFamily(bucket, movedRows[1], "indent");
    return movedRows.map((row) => [_csIndexFamily(bucket, row), _csIndexCompact(bucket, row)]);
  });
  expect(result).toEqual([[true, true], [false, false]]);
});

test("choosing an Index Card's existing source preserves its family formatting", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Card");
    const bucket = { id: "bucket", categoryId: "2nd-medium", hash: "left", family: { existing: { indent: true, compact: true } } };
    card.front = [bucket];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const original = window.showListPicker;
    try {
      window.showListPicker = async () => "2nd-medium";
      await _csChangeSource(bucket.id);
      return bucket.family;
    } finally {
      window.showListPicker = original;
    }
  });
  expect(result).toEqual({ existing: { indent: true, compact: true } });
});

test("no-op and stale Index Card moves do not freeze an unscoped bucket", async ({ page }) => {
  const result = await page.evaluate(() => {
    const calls = [
      { formation: "Trips", play: "One" },
      { formation: "Trips", play: "Two" },
    ];
    callSheet["2nd-medium"].left = calls;
    const card = _csNewCard("Card");
    const bucket = { id: "bucket", label: "Calls", categoryId: "2nd-medium", hash: "left" };
    card.front = [bucket];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const first = _csIndexIdentity(calls[0]);
    const last = _csIndexIdentity(calls[1]);
    const selfDrop = _csReorderIndexBucketPlay(bucket.id, first, first, false);
    const staleDrop = _csReorderIndexBucketPlay(bucket.id, first, "missing-target", false);
    moveCallSheetIndexCardPlay(`${bucket.id}|${first}|up`);
    moveCallSheetIndexCardPlay(`${bucket.id}|${last}|down`);
    const scoped = Object.prototype.hasOwnProperty.call(bucket, "playKeys");
    calls.push({ formation: "Trips", play: "Three" });
    return { selfDrop, staleDrop, scoped, visible: _csBucketRows(bucket).map((row) => row.play.play) };
  });
  expect(result).toEqual({ selfDrop: false, staleDrop: false, scoped: false, visible: ["One", "Two", "Three"] });
});

test("Index Card reorder persists the intended order and linked library", async ({ page }) => {
  const result = await page.evaluate(() => {
    const calls = [
      { formation: "Trips", play: "One" },
      { formation: "Trips", play: "Two" },
      { formation: "Trips", play: "Three" },
    ];
    callSheet["2nd-medium"].left = calls;
    const card = _csNewCard("Card");
    const bucket = { id: "bucket", label: "Calls", categoryId: "2nd-medium", hash: "left" };
    card.front = [bucket];
    card.libraryId = "library-card";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const moved = _csReorderIndexBucketPlay(bucket.id, _csIndexIdentity(calls[2]), _csIndexIdentity(calls[0]), false);
    saveCallSheet();
    return { moved, order: _csBucketRows(bucket).map((row) => row.play.play) };
  });
  expect(result).toEqual({ moved: true, order: ["Three", "One", "Two"] });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => {
    const working = callSheetSettings.indexCards[0].front[0];
    const library = storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card.front[0];
    return [_csBucketRows(working).map((row) => row.play.play), _csBucketRows(library).map((row) => row.play.play)];
  })).toEqual([["Three", "One", "Two"], ["Three", "One", "Two"]]);
});

test("failed Index Card drag saves do not announce successful reorders", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["2nd-medium"].left = [
      { formation: "Trips", play: "One" },
      { formation: "Trips", play: "Two" },
    ];
    const card = _csNewCard("Card");
    card.front = [
      { id: "first", label: "First", categoryId: "2nd-medium", hash: "left" },
      { id: "second", label: "Second", categoryId: "3rd-medium", hash: "left" },
    ];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    switchCallSheetPage("index");
    const originalSet = storageManager.set;
    const originalToast = window.showToast;
    const messages = [];
    try {
      storageManager.set = function (key, value, options) {
        return key === STORAGE_KEYS.CALL_SHEET_SETTINGS ? false : originalSet.call(this, key, value, options);
      };
      window.showToast = function (message, options) {
        messages.push({ message, type: options?.type });
        return originalToast(message, options);
      };
      const transfer = new DataTransfer();
      const rows = [...document.querySelectorAll('.cs-index-bucket[data-cs-card-bucket="first"] .cs-index-play')];
      rows[0].querySelector(".cs-index-play-grip").dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
      const bounds = rows[1].getBoundingClientRect();
      rows[1].dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: bounds.bottom - 1 }));
      const playOrder = _csBucketRows(card.front[0]).map((row) => row.play.play);
      const headers = [...document.querySelectorAll(".cs-index-card--editor .cs-index-bucket header")];
      headers[0].dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer() }));
      const target = headers[1].closest(".cs-index-bucket");
      target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientY: target.getBoundingClientRect().bottom - 1 }));
      const bucketOrder = card.front.map((bucket) => bucket.id);
      const pending = hasUnsavedCallSheetWrites();
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      return { messages, pending, retried, playOrder, bucketOrder };
    } finally {
      storageManager.set = originalSet;
      window.showToast = originalToast;
    }
  });
  expect(result.pending).toBe(true);
  expect(result.retried).toBe(true);
  expect(result.playOrder).toEqual(["Two", "One"]);
  expect(result.bucketOrder).toEqual(["second", "first"]);
  expect(result.messages.some((item) => item.message.includes("could not be saved"))).toBe(true);
  expect(result.messages.some((item) => item.type === "success" && item.message.includes("reordered"))).toBe(false);
});

test("smart Index Card creation does not claim success when a save fails", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    const originalToast = window.showToast;
    const messages = [];
    try {
      storageManager.set = function (key, value, options) {
        return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
      };
      window.showToast = function (message, options) {
        messages.push({ message, type: options?.type });
        return originalToast(message, options);
      };
      const card = createSmartCallSheetIndexCard([{ formation: "Trips", play: "Power", type: "Run" }], { name: "Test" });
      const pending = hasUnsavedCallSheetWrites();
      const visible = [...card.front, ...card.back].flatMap((bucket) => _csBucketRows(bucket).map((row) => row.play.play));
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      return { pending, retried, visible, messages };
    } finally {
      storageManager.set = originalSet;
      window.showToast = originalToast;
    }
  });
  expect(result.pending).toBe(true);
  expect(result.retried).toBe(true);
  expect(result.visible).toEqual(["Power"]);
  expect(result.messages.some((item) => item.message.includes("could not be saved"))).toBe(true);
  expect(result.messages.some((item) => item.type === "success" && item.message.includes("Built Test"))).toBe(false);
});

test("smart Index Card creation fails explicitly if Call Sheet integration is missing", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalPush = window._gpPushPlayIntoCategory;
    const before = JSON.stringify({ sheet: callSheet, cards: callSheetSettings.indexCards });
    try {
      window._gpPushPlayIntoCategory = undefined;
      const card = createSmartCallSheetIndexCard([{ formation: "Trips", play: "Power", type: "Run" }]);
      return {
        card,
        changed: before !== JSON.stringify({ sheet: callSheet, cards: callSheetSettings.indexCards }),
        message: document.querySelector(".toast:last-child")?.textContent,
      };
    } finally {
      window._gpPushPlayIntoCategory = originalPush;
    }
  });
  expect(result.card).toBeNull();
  expect(result.changed).toBe(false);
  expect(result.message).toContain("integration is unavailable");
});

test("a custom Index Card bucket creates its Call Sheet category and opens the play picker directly", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Card");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "back";
    const originalList = window.showListPicker;
    const originalPrompt = window.showPrompt;
    const originalChoice = window.showChoice;
    let listCalls = 0;
    try {
      window.showListPicker = async () => { listCalls += 1; return ""; };
      window.showPrompt = async () => "Wildcat";
      await _csAddBucket();
      const bucket = card.back[0];
      const categoryId = bucket.categoryId;
      window.showChoice = async () => "play";
      window.showListPicker = async () => { throw new Error("Unexpected source picker"); };
      await openCallSheetIndexCardBucketPicker(bucket.id);
      const pickerOpen = !document.getElementById("callSheetPickerOverlay").classList.contains("hidden");
      addCallSheetPlayFromPicker({ formation: "Trips", play: "Power" });
      callSheet[categoryId].right.push({ formation: "Trips", play: "Counter" });
      saveCallSheet();
      return {
        categoryId, listCalls, pickerOpen,
        category: callSheetSettings.customCategories.back.find((item) => item.id === categoryId)?.name,
        sheetCalls: callSheet[categoryId].left.map((play) => play.play),
        cardCalls: _csBucketRows(bucket).map((row) => row.play.play),
      };
    } finally {
      window.showListPicker = originalList;
      window.showPrompt = originalPrompt;
      window.showChoice = originalChoice;
    }
  });
  expect(result.categoryId).toBeTruthy();
  expect(result).toMatchObject({ listCalls: 1, pickerOpen: true, category: "Wildcat", sheetCalls: ["Power"], cardCalls: ["Power", "Counter"] });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate((id) => ({
    category: callSheetSettings.customCategories.back.find((item) => item.id === id)?.name,
    cardCalls: _csBucketRows(callSheetSettings.indexCards[0].back[0]).map((row) => row.play.play),
    sheetCalls: callSheet[id].left.map((play) => play.play),
  }), result.categoryId)).toEqual({ category: "Wildcat", cardCalls: ["Power", "Counter"], sheetCalls: ["Power"] });
});

test("Index Card print capacity distinguishes sparse, filled and overflowing columns", async ({ page }) => {
  const result = await page.evaluate(() => {
    const card = _csNewCard("Capacity");
    card.front = [
      { id: "left", label: "Left", categoryId: "2nd-medium", hash: "left", printColumn: "left" },
      { id: "right", label: "Right", categoryId: "3rd-medium", hash: "left", printColumn: "right" },
    ];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    switchCallSheetPage("index");
    const measure = (count, rightCount = 1) => {
      callSheet["2nd-medium"].left = Array.from({ length: count }, (_, index) => ({ play: `Call ${index}` }));
      callSheet["3rd-medium"].left = Array.from({ length: rightCount }, (_, index) => ({ play: `Short ${index}` }));
      _csUpdateIndexCardFitStatus();
      const status = document.getElementById("csIndexCardFitStatus");
      return {
        percent: Number(status.textContent.match(/(\d+)%/)?.[1]),
        fill: parseFloat(getComputedStyle(status).getPropertyValue("--cs-index-fill")),
        overfull: status.classList.contains("is-overfull"),
      };
    };
    return { empty: measure(0, 0), sparse: measure(1), moderate: measure(15), overflow: measure(100) };
  });
  expect(result.empty.overfull).toBe(false);
  expect(result.empty.percent).toBeLessThan(100);
  expect(result.sparse.overfull).toBe(false);
  expect(result.sparse.fill).toBe(result.sparse.percent);
  expect(result.moderate.overfull).toBe(false);
  expect(result.sparse.percent).toBeLessThan(result.moderate.percent);
  expect(result.moderate.percent).toBeLessThan(100);
  expect(result.overflow.percent).toBeGreaterThan(100);
  expect(result.overflow.fill).toBe(100);
  expect(result.overflow.overfull).toBe(true);
});

test("Index Card fit status matches the physical print layout", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      document.documentElement.dataset.indexPrintRequested = "true";
    };
  });
  const frame = page.locator("iframe.isolated-print-frame");
  const printed = frame.contentFrame();
  const cases = [
    { count: 0 },
    { count: 15 },
    { count: 100 },
    { count: 1, fill: true },
    { count: 30, right: true, long: true },
  ];
  for (const scenario of cases) {
    await page.emulateMedia({ media: "screen" });
    const estimated = await page.evaluate(({ count, fill, right, long }) => {
      const card = _csNewCard("Print");
      card.front = [
        { id: "bucket", label: "Calls", categoryId: "2nd-medium", hash: "left", printColumn: "left", ...(fill ? { printHeight: "fill" } : {}) },
        ...(right ? [{ id: "right", label: "Right", categoryId: "3rd-medium", hash: "left", printColumn: "right" }] : []),
      ];
      callSheetSettings.indexCards = [card];
      _csIndexCardId = card.id;
      _csIndexSide = "front";
      const calls = Array.from({ length: count }, (_, index) => ({ play: long ? `Long wrapped offensive call number ${index} with multiple descriptive words` : `Call ${index}` }));
      callSheet["2nd-medium"].left = right ? [{ play: "Short" }] : calls;
      if (right) callSheet["3rd-medium"].left = calls;
      switchCallSheetPage("index");
      _csUpdateIndexCardFitStatus();
      const status = document.getElementById("csIndexCardFitStatus");
      const percent = Number(status.textContent.match(/(\d+)%/)?.[1]);
      _runCallSheetIndexCardsPrint({ cards: "current", sides: "front", copies: 1 });
      return {
        percent,
        overfull: status.classList.contains("is-overfull"),
        overflowLines: Number(status.textContent.match(/about (\d+) line/)?.[1] || 0),
      };
    }, scenario);
    await expect(printed.locator("html")).toHaveAttribute("data-index-print-requested", "true");
    await page.emulateMedia({ media: "print" });
    const actual = await printed.locator(".cs-index-print-root .cs-index-grid").evaluate((grid) => {
      const top = grid.getBoundingClientRect().top + grid.clientTop;
      const bottom = top + grid.clientHeight;
      const nodes = [...grid.querySelectorAll(".cs-index-bucket, .cs-index-bucket header, .cs-index-bucket ol, .cs-index-bucket li")];
      const contentBottom = nodes.reduce((value, element) => element.getClientRects().length ? Math.max(value, element.getBoundingClientRect().bottom) : value, top);
      const sample = grid.querySelector("li:not(.cs-index-no-calls)");
      const style = sample && getComputedStyle(sample);
      const lineHeight = style ? parseFloat(style.lineHeight) + parseFloat(style.marginBottom) : 1;
      return {
        percent: Math.round(((contentBottom - top) / grid.clientHeight) * 100),
        overfull: contentBottom - bottom > 2,
        overflowLines: contentBottom - bottom > 2 ? Math.ceil((contentBottom - bottom) / lineHeight) : 0,
      };
    });
    expect(estimated.overfull).toBe(actual.overfull);
    expect(Math.abs(estimated.percent - actual.percent)).toBeLessThanOrEqual(2);
    expect(Math.abs(estimated.overflowLines - actual.overflowLines)).toBeLessThanOrEqual(1);
    if (scenario.fill) expect(estimated.percent).toBeGreaterThanOrEqual(99);
    await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
    await expect(frame).toHaveCount(0);
  }
  await page.emulateMedia({ media: "screen" });
});

test("an older blank Index Card bucket adds plays without a source picker", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Legacy");
    const bucket = { id: "blank", label: "Trick Plays", categoryId: "", hash: "both", playKeys: [], manualRows: [{ id: "note", kind: "writein", label: "Keep" }] };
    card.front = [bucket];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const originalChoice = window.showChoice;
    const originalList = window.showListPicker;
    try {
      window.showChoice = async () => "play";
      window.showListPicker = async () => { throw new Error("Unexpected source picker"); };
      await openCallSheetIndexCardBucketPicker(bucket.id);
      const pickerOpen = !document.getElementById("callSheetPickerOverlay").classList.contains("hidden");
      addCallSheetPlayFromPicker({ formation: "Trips", play: "Reverse" });
      return {
        pickerOpen,
        name: callSheetSettings.customCategories.front.find((item) => item.id === bucket.categoryId)?.name,
        plays: callSheet[bucket.categoryId].left.map((play) => play.play),
        manualRows: bucket.manualRows,
      };
    } finally {
      window.showChoice = originalChoice;
      window.showListPicker = originalList;
    }
  });
  expect(result).toEqual({ pickerOpen: true, name: "Trick Plays", plays: ["Reverse"], manualRows: [{ id: "note", kind: "writein", label: "Keep" }] });
});

test("custom Index Card buckets can be created and filled through the visible controls", async ({ page }) => {
  await page.evaluate(() => {
    plays = [{ id: "custom-play", formation: "Trips", play: "Reverse", type: "Run" }];
    invalidatePlaybookRuntimeIndex();
    const card = _csNewCard("Card");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    switchCallSheetPage("index");
  });
  await page.locator(".cs-index-add").click();
  await page.getByRole("button", { name: "Blank custom bucket" }).click();
  await page.locator(".custom-modal-overlay.visible .custom-modal-input").fill("Trick Plays");
  await page.locator('.custom-modal-overlay.visible button[id^="modalConfirmBtn"]').click();
  const bucket = page.locator(".cs-index-bucket").filter({ hasText: "Trick Plays" });
  await bucket.locator(".cs-index-bucket-add").click();
  await page.locator('.custom-modal-overlay.visible [data-choice-value="play"]').click();
  await expect(page.locator("#callSheetPickerOverlay")).toBeVisible();
  await page.locator('#callSheetPickerOverlay [data-action="csPickerAddPlay"]').filter({ hasText: "Reverse" }).click();
  await expect(bucket.locator(".cs-index-play")).toContainText("Reverse");
  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator(".callsheet-category").filter({ hasText: "Trick Plays" })).toContainText("Reverse");
  expect(await page.evaluate(() => {
    const categoryId = callSheetSettings.indexCards[0].front[0].categoryId;
    return { name: callSheetSettings.customCategories.front.find((item) => item.id === categoryId)?.name, calls: callSheet[categoryId].left.map((play) => play.play) };
  })).toEqual({ name: "Trick Plays", calls: ["Reverse"] });
});

test("loading a saved custom Index Card into another sheet restores its linked category", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Card");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const originalList = window.showListPicker;
    const originalPrompt = window.showPrompt;
    try {
      window.showListPicker = async () => "";
      window.showPrompt = async () => "Wildcat";
      await _csAddBucket();
    } finally {
      window.showListPicker = originalList;
      window.showPrompt = originalPrompt;
    }
    const sourceId = card.front[0].categoryId;
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: "saved-card", name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    callSheetSettings = getDefaultCallSheetSettings();
    callSheet = {};
    rebuildCallSheetCategoryRegistry();
    syncCallSheetCategoryData();
    csCategoryOrder = getDefaultCallSheetCategoryOrder();
    saveCallSheet();
    saveCallSheetSettings();
    loadCallSheetIndexCardFromLibrary("saved-card");
    const bucket = callSheetSettings.indexCards[0].front[0];
    return {
      sourceId, bucketSource: bucket.categoryId,
      categoryName: callSheetSettings.customCategories.front.find((item) => item.id === sourceId)?.name,
      sheetExists: Boolean(callSheet[sourceId]),
    };
  });
  expect(result).toMatchObject({ bucketSource: result.sourceId, categoryName: "Wildcat", sheetExists: true });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate((id) => ({
    category: callSheetSettings.customCategories.front.find((item) => item.id === id)?.name,
    source: callSheetSettings.indexCards[0].front[0].categoryId,
    sheetExists: Boolean(callSheet[id]),
  }), result.sourceId)).toEqual({ category: "Wildcat", source: result.sourceId, sheetExists: true });
});

test("failed custom bucket category saves remain retryable", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Card");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    const originalList = window.showListPicker;
    const originalPrompt = window.showPrompt;
    const originalSet = storageManager.set;
    const failures = new Set([STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALL_SHEET_SETTINGS, STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER]);
    try {
      window.showListPicker = async () => "";
      window.showPrompt = async () => "Wildcat";
      storageManager.set = function (key, value, options) {
        return failures.has(key) ? false : originalSet.call(this, key, value, options);
      };
      await _csAddBucket();
      const sourceId = card.front[0].categoryId;
      const pending = hasUnsavedCallSheetWrites();
      failures.clear();
      const retried = retryCallSheetWrites();
      return {
        sourceId, pending, retried,
        savedCardSource: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).indexCards[0].front[0].categoryId,
        categoryName: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customCategories.front.find((item) => item.id === sourceId)?.name,
        savedSheet: Boolean(storageManager.get(STORAGE_KEYS.CALL_SHEET)[sourceId]),
        savedOrder: storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER).front.includes(sourceId),
      };
    } finally {
      window.showListPicker = originalList;
      window.showPrompt = originalPrompt;
      storageManager.set = originalSet;
    }
  });
  expect(result).toMatchObject({ pending: true, retried: true, savedCardSource: result.sourceId, categoryName: "Wildcat", savedSheet: true, savedOrder: true });
});

test("cancelling a custom Index Card bucket does not create a category", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Card");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    const before = JSON.stringify([callSheet, callSheetSettings.customCategories, csCategoryOrder]);
    const originalList = window.showListPicker;
    const originalPrompt = window.showPrompt;
    try {
      window.showListPicker = async () => "";
      window.showPrompt = async () => null;
      await _csAddBucket();
      return { changed: before !== JSON.stringify([callSheet, callSheetSettings.customCategories, csCategoryOrder]), buckets: card.front.length };
    } finally {
      window.showListPicker = originalList;
      window.showPrompt = originalPrompt;
    }
  });
  expect(result).toEqual({ changed: false, buckets: 0 });
});

test("a conflicting saved custom Index Card source does not overwrite an existing category", async ({ page }) => {
  const result = await page.evaluate(() => {
    const card = _csNewCard("Card");
    card.front = [{
      id: "bucket", label: "Other", categoryId: "2nd-medium", hash: "both",
      indexCardSource: { id: "2nd-medium", name: "Other", page: "front" },
    }];
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: "conflict", name: card.name, card: _csSnapshotIndexCard(card),
    }]);
    const before = JSON.stringify([callSheet, callSheetSettings, csCategoryOrder]);
    loadCallSheetIndexCardFromLibrary("conflict");
    return {
      changed: before !== JSON.stringify([callSheet, callSheetSettings, csCategoryOrder]),
      message: document.querySelector(".toast:last-child")?.textContent,
    };
  });
  expect(result.changed).toBe(false);
  expect(result.message).toContain("conflicts");
});

test("the normal Call Sheet custom category form still saves and reloads", async ({ page }) => {
  await page.evaluate(() => openAddCallSheetCategoryModal());
  await page.locator("#csAddCategoryName").fill("Special Calls");
  await page.locator("#csAddCategoryPage").selectOption("back");
  await page.locator('#csAddCategoryOverlay [data-action="saveNewCallSheetCategory"]').click();
  await expect(page.locator("#csAddCategoryOverlay")).toHaveCount(0);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => {
    const category = callSheetSettings.customCategories.back.find((item) => item.name === "Special Calls");
    return { exists: Boolean(category), sheet: Boolean(callSheet[category?.id]), order: csCategoryOrder.back.includes(category?.id) };
  })).toEqual({ exists: true, sheet: true, order: true });
});

test("recreating a deleted custom category uses paired hashes and clears legacy layout remnants", async ({ page }) => {
  await page.evaluate(() => {
    _csRegisterCustomCategory({ id: "special-calls", name: "Special Calls", color: CS_COLORS.teal, custom: true, manual: true }, "front");
    toggleCallSheetCategoryColumns("special-calls");
  });
  const category = page.locator('[data-category="special-calls"]').filter({ has: page.locator('[data-action="openCategoryMenu"]') });
  await category.getByRole("button", { name: "Special Calls category options" }).click();
  await page.locator(".cs-context-menu").getByRole("button", { name: "Delete Category" }).click();
  await page.getByRole("dialog", { name: "Delete Category" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(category).toHaveCount(0);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).categoryColumnModes["special-calls"])).toBeUndefined();

  await page.evaluate(() => {
    // Simulate a category deleted by an older release that kept its column mode.
    callSheetSettings.categoryColumnModes["special-calls"] = "single";
    openAddCallSheetCategoryModal();
  });
  await page.locator("#csAddCategoryName").fill("Special Calls");
  await page.locator('#csAddCategoryOverlay [data-action="saveNewCallSheetCategory"]').click();
  await expect(category).toHaveCount(1);
  expect(await page.evaluate(() => getCallSheetCategoryColumnMode("special-calls"))).toBe("hashes");
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => getCallSheetCategoryColumnMode("special-calls"))).toBe("hashes");
});

test("a new custom category does not adopt orphaned Call Sheet data", async ({ page }) => {
  await page.evaluate(() => {
    callSheet["special-calls"] = { left: [{ play: "Recovered call" }], right: [] };
    callSheet["special-calls-2"] = { left: [{ play: "Another call" }], right: [] };
    callSheetSettings.indexCards = [{ id: "card", front: [{ id: "bucket", categoryId: "special-calls-3" }], back: [] }];
    csNotes["special-calls-4"] = "Recovered note";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: "saved-card", card: { front: [{ categoryId: "special-calls-5" }], back: [] },
    }]);
    csCollapsed.add("special-calls-6");
    saveCallSheet();
    saveCallSheetSettings();
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, [...csCollapsed]);
    openAddCallSheetCategoryModal();
  });
  await page.locator("#csAddCategoryName").fill("Special Calls");
  await page.locator('#csAddCategoryOverlay [data-action="saveNewCallSheetCategory"]').click();
  const expected = {
    id: "special-calls-7",
    newCalls: [],
    recovered: ["Recovered call"],
    other: ["Another call"],
    linkedSource: "special-calls-3",
    note: "Recovered note",
  };
  const read = () => {
    const category = callSheetSettings.customCategories.front.find((item) => item.name === "Special Calls");
    return {
      id: category?.id,
      newCalls: callSheet[category?.id]?.left.map((play) => play.play),
      recovered: callSheet["special-calls"].left.map((play) => play.play),
      other: callSheet["special-calls-2"].left.map((play) => play.play),
      linkedSource: callSheetSettings.indexCards[0].front[0].categoryId,
      note: csNotes["special-calls-4"],
    };
  };
  expect(await page.evaluate(read)).toEqual(expected);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(read)).toEqual(expected);
});

test("failed library save does not claim a current sheet copy was saved", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALLSHEET_TEMPLATES) return false;
      return originalSet.call(this, key, value, options);
    };
    const saved = saveCurrentCallSheet();
    const result = { saved, target: callSheetSettings.activeSavedCallSheetId, message: document.querySelector(".toast")?.textContent };
    storageManager.set = originalSet;
    return result;
  });
  expect(result.saved).toBe(false);
  expect(result.target).toBe("");
  expect(result.message).toContain("Could not save");
});

test("saving never replaces a same-named sheet when the active identity is missing", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Working call" }];
    callSheetSettings.activeSavedCallSheetId = "missing-sheet";
    callSheetSettings.activeSavedCallSheetName = "Friday";
    const other = buildCallSheetTemplate("Friday", { id: "other-sheet" });
    other.callSheet["1st-down"].left = [{ play: "Other saved call" }];
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [other]);
    const saved = saveCurrentCallSheet();
    return {
      saved,
      savedSheets: storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES).map((sheet) => ({
        id: sheet.id, play: sheet.callSheet["1st-down"].left[0].play,
      })),
      workingPlay: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left[0].play,
      activeId: callSheetSettings.activeSavedCallSheetId,
      message: document.querySelector(".toast")?.textContent,
    };
  });
  expect(result.saved).toBe(false);
  expect(result.savedSheets).toEqual([{ id: "other-sheet", play: "Other saved call" }]);
  expect(result.workingPlay).toBe("Working call");
  expect(result.activeId).toBe("missing-sheet");
  expect(result.message).toContain("no longer available");
});

test("current Save respects saved identities and legacy name-only sheets", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Updated" }];
    const first = buildCallSheetTemplate("Friday", { id: "first" });
    const second = buildCallSheetTemplate("Friday", { id: "second" });
    first.callSheet["1st-down"].left = [{ play: "First" }];
    second.callSheet["1st-down"].left = [{ play: "Second" }];
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [first, second]);
    callSheetSettings.activeSavedCallSheetId = "second";
    callSheetSettings.activeSavedCallSheetName = "Friday";
    const savedById = saveCurrentCallSheet();
    const byId = storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES).map((sheet) => sheet.callSheet["1st-down"].left[0].play);

    callSheetSettings.activeSavedCallSheetId = "";
    const ambiguous = saveCurrentCallSheet();
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [first]);
    const legacy = saveCurrentCallSheet();
    const legacyId = callSheetSettings.activeSavedCallSheetId;

    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [{ name: "Old unrelated", callSheet: {} }]);
    callSheetSettings.activeSavedCallSheetId = "";
    callSheetSettings.activeSavedCallSheetName = "";
    const created = saveCurrentCallSheet();
    const names = storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES).map((sheet) => sheet.name);
    return { savedById, byId, ambiguous, legacy, legacyId, created, names };
  });
  expect(result.savedById).toBe(true);
  expect(result.byId).toEqual(["First", "Updated"]);
  expect(result.ambiguous).toBe(false);
  expect(result.legacy).toBe(true);
  expect(result.legacyId).toBe("first");
  expect(result.created).toBe(true);
  expect(result.names).toHaveLength(2);
  expect(result.names).toContain("Old unrelated");
});

test("Save As Copy preserves the original when the copy has the same name", async ({ page }) => {
  await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Original call" }];
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [buildCallSheetTemplate("Friday", { id: "source-sheet" })]);
    callSheetSettings.activeSavedCallSheetId = "source-sheet";
    callSheet["1st-down"].left = [{ play: "Current call" }];
  });
  const mobileActions = page.locator("#pageActionsFab");
  const actions = await mobileActions.isVisible() ? mobileActions : page.locator("#callsheet .page-actions-open-btn");
  await actions.click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Save As Copy", exact: true }).click();
  const copy = page.getByRole("dialog", { name: "Save Call Sheet Copy" });
  await copy.getByRole("textbox", { name: "Call sheet name" }).fill("Friday");
  await copy.getByRole("button", { name: "Save As Copy", exact: true }).click();
  await page.getByRole("dialog", { name: "Template Contents" }).getByRole("button", { name: "Full sheet" }).click();
  const duplicate = page.getByRole("dialog", { name: "Duplicate Name" });
  await expect(duplicate.getByRole("button", { name: /Overwrite/ })).toHaveCount(0);
  await duplicate.getByRole("button", { name: "Save as Copy", exact: true }).click();
  await expect(copy.locator(".cs-template-item").filter({ hasText: "Friday" })).toHaveCount(2);
  const result = await page.evaluate(() => ({
    active: callSheetSettings.activeSavedCallSheetId,
    copies: storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES).map((sheet) => ({
      id: sheet.id, call: sheet.callSheet["1st-down"].left[0].play,
    })),
  }));
  expect(result.active).not.toBe("source-sheet");
  expect(result.copies).toEqual([{ id: result.active, call: "Current call" }, { id: "source-sheet", call: "Original call" }]);
});

test("saved sheet controls resolve the displayed records after the library is reordered", async ({ page }) => {
  await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Legacy call" }];
    const first = buildCallSheetTemplate("Legacy Friday");
    delete first.id;
    callSheet["1st-down"].left = [{ play: "Other call" }];
    const second = buildCallSheetTemplate("Saturday", { id: "saturday" });
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [first, second]);
  });
  await page.locator("#callsheet .cs-template-open-btn").click();
  const library = page.locator("#csTemplateOverlay");
  await library.getByRole("button", { name: "Manage Saves" }).click();
  await expect(library).toHaveCount(1);
  await expect(library.getByRole("dialog", { name: /Saved Call Sheets/ })).toBeVisible();
  const legacy = library.locator(".cs-template-item").filter({ hasText: "Legacy Friday" });
  const saturday = library.locator(".cs-template-item").filter({ hasText: "Saturday" });
  await page.evaluate(() => {
    const key = STORAGE_KEYS.CALLSHEET_TEMPLATES;
    storageManager.set(key, storageManager.get(key).reverse());
  });
  await saturday.getByRole("button", { name: "Delete", exact: true }).click();
  const remove = page.getByRole("dialog", { name: "Delete Template" });
  await expect(remove).toContainText('Delete "Saturday"?');
  await remove.getByRole("button", { name: "Cancel" }).click();
  await legacy.getByRole("button", { name: "Load", exact: true }).click();
  const load = page.getByRole("dialog", { name: "Load Template" });
  await expect(load).toContainText('Load "Legacy Friday"?');
  await load.getByRole("button", { name: "Load", exact: true }).click();
  await expect(library).toHaveCount(0);
  expect(await page.evaluate(() => callSheet["1st-down"].left[0].play)).toBe("Legacy call");
});

test("selected Full Sheet orientation survives reload and Index Card switching", async ({ page }) => {
  await page.locator("#callsheetPortraitBtn").click();
  await expect(page.locator("#callsheetPortraitBtn")).toHaveClass(/active/);
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(page.locator("#callsheetPortraitBtn")).toHaveClass(/active/);
  expect(await page.evaluate(() => callSheetSettings.orientation)).toBe("portrait");
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator("#callsheetPortraitBtn")).toHaveClass(/active/);
  await page.locator("#callsheetLandscapeBtn").click();
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(page.locator("#callsheetLandscapeBtn")).toHaveClass(/active/);
  expect(await page.evaluate(() => callSheetSettings.orientation)).toBe("landscape");
});

test("loading a saved sheet preserves draft and retries partial writes", async ({ page }) => {
  await page.evaluate(() => {
    const template = buildCallSheetTemplate("Saved", { id: "saved-sheet" });
    template.callSheet["1st-down"].left = [{ play: "Loaded" }];
    template.notes = { "1st-down": "New note" };
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [template, buildCallSheetTemplate("Other", { id: "other-sheet" })]);
    storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, { timestamp: Date.now(), callSheet: { legacy: { left: [], right: [] } } });
    const originalSet = storageManager.set;
    const originalAppend = storageManager.appendBlockedEditorEvidence;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALLSHEET_NOTES) return false;
      return originalSet.call(this, key, value, options);
    };
    storageManager.appendBlockedEditorEvidence = async () => { throw new Error("Journal unavailable"); };
    window.restoreCallSheetWrites = () => {
      storageManager.set = originalSet;
      storageManager.appendBlockedEditorEvidence = originalAppend;
    };
  });

  const templatesButton = page.locator("#callsheet .cs-template-open-btn");
  const library = page.locator("#csTemplateOverlay");
  await templatesButton.click();
  await library.locator(".cs-template-item").filter({ hasText: "Saved" }).getByRole("button", { name: "Load Call Sheet" }).click();
  const confirmation = page.getByRole("dialog", { name: "Load Template" });
  await confirmation.getByRole("button", { name: "Load", exact: true }).click();
  await expect(library).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("a review copy could not be confirmed");
  expect(await page.evaluate(() => ({
    retained: Boolean(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null)),
    pending: hasUnsavedCallSheetWrites(),
  }))).toEqual({ retained: true, pending: true });

  await templatesButton.click();
  await library.locator(".cs-template-item").filter({ hasText: "Other" }).getByRole("button", { name: "Load Call Sheet" }).click();
  await expect(confirmation).toHaveCount(0);
  await library.getByRole("button", { name: "Close call sheet templates modal" }).click();
  const retryToast = page.locator(".toast").filter({ hasText: "Retry the pending Call Sheet changes" });
  await expect(retryToast).toHaveCSS("opacity", "1");
  await page.evaluate(() => window.restoreCallSheetWrites());
  await retryToast.getByRole("button", { name: "Retry" }).click();
  expect(await page.evaluate(() => ({
    pending: hasUnsavedCallSheetWrites(),
    note: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES)["1st-down"],
    play: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left[0].play,
  }))).toEqual({ pending: false, note: "New note", play: "Loaded" });
});

test("cancelled category note and rename do not persist", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const id = "1st-down";
    csNotes[id] = "Original";
    storageManager.set(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    switchCallSheetPage("back");
    renderCallSheet();
    editCategoryNote(id);
    const note = document.querySelector(".cs-note-input");
    note.value = "Discarded";
    note.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    note.blur();
    await new Promise(requestAnimationFrame);
    editCategoryName(id);
    const name = document.querySelector(".cs-rename-input");
    name.value = "Discarded name";
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    name.blur();
    return { note: csNotes[id], name: callSheetSettings.customNames[id] || "" };
  });
  expect(result).toEqual({ note: "Original", name: "" });
});

test("category editors do not overwrite newer names or notes", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const id = "1st-down";
    switchCallSheetPage("back");
    renderCallSheet();
    editCategoryNote(id);
    const note = document.querySelector(".cs-note-input");
    note.value = "Old edit";
    csNotes[id] = "New note";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    note.blur();
    await new Promise(requestAnimationFrame);
    editCategoryName(id);
    const name = document.querySelector(".cs-rename-input");
    name.value = "Old name";
    callSheetSettings.customNames[id] = "New name";
    saveCallSheetSettings();
    name.blur();
    await new Promise(requestAnimationFrame);
    return {
      note: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES)[id],
      name: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customNames[id],
    };
  });
  expect(result).toEqual({ note: "New note", name: "New name" });
});

test("category target validates its range and persists valid edits", async ({ page }) => {
  await page.evaluate(() => {
    csTargets["1st-down"] = 6;
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
    setCategoryTarget("1st-down");
  });
  const popup = page.locator(".cs-target-popup");
  const input = popup.locator("input");
  for (const invalid of ["51", "-1", "2.5"]) {
    await input.fill(invalid);
    await popup.locator(".cs-target-save").click();
    await expect(popup).toBeVisible();
    expect(await page.evaluate(() => csTargets["1st-down"])).toBe(6);
  }
  await input.fill("50");
  await popup.locator(".cs-target-save").click();
  await expect(popup).toHaveCount(0);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => csTargets["1st-down"])).toBe(50);
  await page.evaluate(() => setCategoryTarget("1st-down"));
  await popup.locator("input").fill("0");
  await popup.locator(".cs-target-save").click();
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => csTargets["1st-down"])).toBeUndefined();
});

test("stale category target editors do not overwrite newer work", async ({ page }) => {
  await page.evaluate(() => {
    csTargets["1st-down"] = 6;
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
    setCategoryTarget("1st-down");
    csTargets["1st-down"] = 9;
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, csTargets);
  });
  let popup = page.locator(".cs-target-popup");
  await popup.locator("input").fill("3");
  await popup.locator(".cs-target-save").click();
  await expect(popup).toHaveCount(0);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALLSHEET_TARGETS)["1st-down"])).toBe(9);

  await page.evaluate(() => {
    setCategoryTarget("1st-down");
    callSheet["1st-down"] = { left: [{ play: "New sheet" }], right: [] };
  });
  popup = page.locator(".cs-target-popup");
  await popup.locator(".cs-target-clear").click();
  await expect(popup).toHaveCount(0);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALLSHEET_TARGETS)["1st-down"])).toBe(9);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => csTargets["1st-down"])).toBe(9);
});

test("a failed category target save remains visible and retryable", async ({ page }) => {
  await page.evaluate(() => {
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALLSHEET_TARGETS) return false;
      return originalSet.call(this, key, value, options);
    };
    window.__testRestoreTargetStorage = () => { storageManager.set = originalSet; };
    setCategoryTarget("1st-down");
  });
  const popup = page.locator(".cs-target-popup");
  await popup.locator("input").fill("12");
  await popup.locator(".cs-target-save").click();
  await expect(page.locator(".toast")).toContainText("could not be saved");
  expect(await page.evaluate(() => ({
    target: csTargets["1st-down"],
    pending: hasUnsavedCallSheetWrites(),
  }))).toEqual({ target: 12, pending: true });
  expect(await page.evaluate(() => {
    window.__testRestoreTargetStorage();
    delete window.__testRestoreTargetStorage;
    return retryCallSheetWrites();
  })).toBe(true);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => csTargets["1st-down"])).toBe(12);
});

test("an edited category target is not discarded by an outside click", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const outside = document.createElement("button");
    outside.id = "testOutsideTarget";
    outside.textContent = "Outside";
    outside.style.cssText = "position:fixed;top:0;left:0;z-index:1000000";
    outside.addEventListener("click", () => { document.body.dataset.testTargetOutside = "yes"; });
    document.body.appendChild(outside);
    setCategoryTarget("1st-down");
  });
  const popup = page.locator(".cs-target-popup");
  await popup.locator("input").fill("8");
  expect(await page.evaluate(() => {
    const input = document.querySelector(".cs-target-popup input");
    const draft = input.value;
    input.value = input.defaultValue;
    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    input.value = draft;
    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    return { clean: cleanEvent.defaultPrevented, dirty: dirtyEvent.defaultPrevented };
  })).toEqual({ clean: false, dirty: true });
  const outside = page.locator("#testOutsideTarget");
  const clickOutside = async () => {
    if (testInfo.project.use.hasTouch) {
      const box = await outside.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      await outside.click();
    }
  };
  await clickOutside();
  await expect(popup.locator("input")).toHaveValue("8");
  expect(await page.locator("body").getAttribute("data-test-target-outside")).toBeNull();
  await popup.locator(".cs-target-cancel").click();
  expect(await page.evaluate(() => hasUnsavedCallSheetTargetDraft())).toBe(false);
  await clickOutside();
  expect(await page.locator("body").getAttribute("data-test-target-outside")).toBe("yes");
  expect(await page.evaluate(() => csTargets["1st-down"])).toBeUndefined();
});

test("smart layout balances tall categories in the actual rendered columns", async ({ page }) => {
  const result = await page.evaluate(() => {
    switchCallSheetPage("front");
    const categories = getCallSheetCategoriesForPage("front");
    const tallIds = categories.slice(0, 3).map((cat) => cat.id);
    for (const id of tallIds) {
      callSheet[id].left = Array.from({ length: 25 }, (_, index) => ({ play: `${id}-${index}` }));
    }
    saveCallSheet();
    const backOrder = [...csCategoryOrder.back];
    smartReorderCategories();
    return {
      tallIds,
      columns: [...document.querySelectorAll("#callSheetGrid .callsheet-column")].map((column) =>
        [...column.querySelectorAll(".callsheet-category")].map((category) => category.dataset.category),
      ),
      count: categories.length,
      backOrder,
      newBackOrder: csCategoryOrder.back,
      savedOrder: storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER).front,
    };
  });
  expect(result.columns).toHaveLength(3);
  for (const column of result.columns) {
    expect(column.filter((id) => result.tallIds.includes(id))).toHaveLength(1);
  }
  const estimatedHeights = result.columns.map((column) =>
    column.reduce((height, id) => height + (result.tallIds.includes(id) ? 29 : 5), 0),
  );
  expect(Math.max(...estimatedHeights) - Math.min(...estimatedHeights)).toBeLessThanOrEqual(5);
  const flattened = result.columns.flat();
  expect(flattened).toHaveLength(result.count);
  expect(new Set(flattened).size).toBe(result.count);
  expect(flattened).toEqual(result.savedOrder);
  expect(result.newBackOrder).toEqual(result.backOrder);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => csCategoryOrder.front)).toEqual(result.savedOrder);
});

test("smart layout counts both hashes in a single-column category", async ({ page }) => {
  const result = await page.evaluate(() => {
    switchCallSheetPage("front");
    const ids = getCallSheetCategoriesForPage("front").slice(0, 4).map((cat) => cat.id);
    const makePlays = (length) => Array.from({ length }, (_, index) => ({ play: `Play ${index}` }));
    callSheetSettings.categoryColumnModes[ids[0]] = "single";
    callSheet[ids[0]].left = makePlays(20);
    callSheet[ids[0]].right = makePlays(20);
    callSheet[ids[1]].left = makePlays(30);
    callSheet[ids[2]].left = makePlays(30);
    callSheet[ids[3]].left = makePlays(21);
    smartReorderCategories();
    return {
      singleId: ids[0],
      mediumId: ids[3],
      columns: buildCallSheetColumns(getCallSheetCategoriesForPage("front"), 3)
        .map((column) => column.map((cat) => cat.id)),
    };
  });
  const singleColumn = result.columns.find((column) => column.includes(result.singleId));
  expect(singleColumn).not.toContain(result.mediumId);
});

test("smart layout does not modify a sheet from Index Cards or Personnel", async ({ page }) => {
  for (const currentPage of ["index", "personnel"]) {
    const result = await page.evaluate((view) => {
      callSheetSettings.currentPage = view;
      const before = JSON.stringify(csCategoryOrder);
      smartReorderCategories();
      return { before, after: JSON.stringify(csCategoryOrder) };
    }, currentPage);
    expect(result.after).toBe(result.before);
    await expect(page.locator(".toast").last()).toContainText("Front or Back");
  }
});

test("layout editor refuses to overwrite a newer layout or colors", async ({ page }) => {
  await page.evaluate(() => {
    openCallSheetLayoutModal();
    nudgeCallSheetCategory(`${csLayoutDraft.front[1]}|up`);
    csCategoryOrder.front.reverse();
    persistCallSheetCategoryOrder();
    callSheetSettings.customColors["2nd-medium"] = CS_COLORS.red;
    saveCallSheetSettings();
  });
  const newer = await page.evaluate(() => ({
    order: storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER),
    color: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customColors["2nd-medium"],
  }));
  await page.locator('#csLayoutOverlay [data-action="saveCallSheetLayoutModal"]').click();
  await expect(page.locator("#csLayoutOverlay")).toBeVisible();
  await expect(page.locator(".toast").last()).toContainText("layout changed");
  expect(await page.evaluate(() => ({
    order: storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER),
    color: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customColors["2nd-medium"],
  }))).toEqual(newer);
  await page.locator('#csLayoutOverlay [data-action="closeCallSheetLayoutModal"]').last().click();
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => ({
    order: csCategoryOrder,
    color: callSheetSettings.customColors["2nd-medium"],
  }))).toEqual(newer);

  await page.evaluate(() => {
    openCallSheetLayoutModal();
    callSheetSettings.customColors["2nd-medium"] = CS_COLORS.blue;
    saveCallSheetSettings();
  });
  await page.locator('#csLayoutOverlay [data-action="saveCallSheetLayoutModal"]').click();
  await expect(page.locator("#csLayoutOverlay")).toBeVisible();
  expect(await page.evaluate(() => callSheetSettings.customColors["2nd-medium"])).toBe(await page.evaluate(() => CS_COLORS.blue));
  await page.locator('#csLayoutOverlay [data-action="closeCallSheetLayoutModal"]').last().click();

  await page.evaluate(() => {
    openCallSheetLayoutModal();
    callSheet = safeDeepClone(callSheet);
  });
  await page.locator('#csLayoutOverlay [data-action="saveCallSheetLayoutModal"]').click();
  await expect(page.locator("#csLayoutOverlay")).toBeVisible();
  await page.locator('#csLayoutOverlay [data-action="closeCallSheetLayoutModal"]').last().click();
});

test("layout edits and colors persist after a failed order write is retried", async ({ page }) => {
  await page.evaluate(() => openCallSheetLayoutModal());
  const card = page.locator('#csLayoutOverlay .cs-layout-card[data-category="2nd-medium"]');
  const color = card.getByRole("combobox", { name: "Color" });
  await color.focus();
  await color.selectOption({ label: "Blue" });
  await expect(color).toBeFocused();
  await card.getByRole("button", { name: "Pick Up" }).press("Enter");
  const picked = card.getByRole("button", { name: "Selected" });
  await expect(picked).toBeFocused();
  await picked.press("Enter");

  await page.evaluate(() => {
    nudgeCallSheetCategory(`${csLayoutDraft.front[1]}|up`);
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER) return false;
      return originalSet.call(this, key, value, options);
    };
    window.__testRestoreLayoutStorage = () => { storageManager.set = originalSet; };
  });
  const intended = await page.evaluate(() => ({ order: [...csLayoutDraft.front], color: csLayoutColorDraft["2nd-medium"] }));
  await page.locator('#csLayoutOverlay [data-action="saveCallSheetLayoutModal"]').click();
  await expect(page.locator("#csLayoutOverlay")).toHaveCount(0);
  await expect(page.locator(".toast").last()).toContainText("could not be saved");
  expect(await page.evaluate(() => hasUnsavedCallSheetWrites())).toBe(true);
  expect(await page.evaluate(() => {
    window.__testRestoreLayoutStorage();
    delete window.__testRestoreLayoutStorage;
    return retryCallSheetWrites();
  })).toBe(true);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => ({
    order: csCategoryOrder.front,
    color: callSheetSettings.customColors["2nd-medium"],
  }))).toEqual(intended);
});

test("a stale load confirmation cannot replace newer edits", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const template = buildCallSheetTemplate("Saved", { id: "saved-sheet" });
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [template]);
    const originalConfirm = window.showConfirm;
    window.showConfirm = async () => {
      callSheet["1st-down"].left.push({ play: "Newer" });
      saveCallSheet();
      return true;
    };
    await applyCallSheetTemplate(template);
    window.showConfirm = originalConfirm;
    return callSheet["1st-down"].left.map((play) => play.play);
  });
  expect(result).toContain("Newer");
});

test("auto-populate rejects stale confirmations and preserves newer edits", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["1st-down"].left = [{ play: "Before" }];
    saveCallSheet();
    const originalConfirm = window.showConfirm;
    window.showConfirm = async () => {
      callSheet["1st-down"].left.push({ play: "Newer" });
      saveCallSheet();
      return true;
    };
    try {
      await autoPopulateCallSheet();
      return {
        plays: callSheet["1st-down"].left.map((play) => play.play),
        saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left.map((play) => play.play),
        message: document.querySelector(".toast")?.textContent,
      };
    } finally {
      window.showConfirm = originalConfirm;
    }
  });
  expect(result.plays).toEqual(["Before", "Newer"]);
  expect(result.saved).toEqual(["Before", "Newer"]);
  expect(result.message).toContain("changed");
});

test("auto-populate retains its final Vision result for retry without a success toast", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const originalSet = storageManager.set;
    const originalConfirm = window.showConfirm;
    const originalVision = window.isVisionMode;
    const originalPicture = window.getPlayPicture;
    const originalMatch = window.findMatchingCategories;
    const originalTargets = window.buildPlayerCategoryAutoFillTargets;
    window.showConfirm = async () => true;
    window.isVisionMode = () => true;
    window.getPlayPicture = () => null;
    window.findMatchingCategories = () => ["2nd-medium"];
    window.buildPlayerCategoryAutoFillTargets = () => [];
    plays = Array.from({ length: 14 }, (_, index) => ({ play: `Play ${index}`, formation: "Trips", preferredHash: "left" }));
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
    try {
      await autoPopulateCallSheet();
      const count = callSheet["2nd-medium"].left.length + callSheet["2nd-medium"].right.length;
      const pending = hasUnsavedCallSheetWrites();
      const message = document.querySelector(".toast")?.textContent;
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      const stored = storageManager.get(STORAGE_KEYS.CALL_SHEET)["2nd-medium"];
      return { count, pending, message, retried, savedCount: stored.left.length + stored.right.length };
    } finally {
      storageManager.set = originalSet;
      window.showConfirm = originalConfirm;
      window.isVisionMode = originalVision;
      window.getPlayPicture = originalPicture;
      window.findMatchingCategories = originalMatch;
      window.buildPlayerCategoryAutoFillTargets = originalTargets;
    }
  });
  expect(result.count).toBe(10);
  expect(result.pending).toBe(true);
  expect(result.message).toContain("could not be saved");
  expect(result.retried).toBe(true);
  expect(result.savedCount).toBe(10);
});

test("Vision auto-populate is undone in a single step", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["2nd-medium"].left = [{ play: "Before" }];
    saveCallSheet();
    const originalConfirm = window.showConfirm;
    const originalVision = window.isVisionMode;
    const originalPicture = window.getPlayPicture;
    const originalMatch = window.findMatchingCategories;
    const originalTargets = window.buildPlayerCategoryAutoFillTargets;
    window.showConfirm = async () => true;
    window.isVisionMode = () => true;
    window.getPlayPicture = () => null;
    window.findMatchingCategories = () => ["2nd-medium"];
    window.buildPlayerCategoryAutoFillTargets = () => [];
    plays = Array.from({ length: 14 }, (_, index) => ({ play: `Play ${index}`, formation: "Trips", preferredHash: "left" }));
    try {
      await autoPopulateCallSheet();
      const count = callSheet["2nd-medium"].left.length;
      undoCallSheet();
      return { count, restored: callSheet["2nd-medium"].left.map((play) => play.play) };
    } finally {
      window.showConfirm = originalConfirm;
      window.isVisionMode = originalVision;
      window.getPlayPicture = originalPicture;
      window.findMatchingCategories = originalMatch;
      window.buildPlayerCategoryAutoFillTargets = originalTargets;
    }
  });
  expect(result).toEqual({ count: 10, restored: ["Before"] });
});

test("clear sheet undo never overwrites newer work", async ({ page }) => {
  await page.evaluate(async () => {
    callSheet["1st-down"] = { left: [{ play: "Before" }], right: [], customName: "Kept" };
    saveCallSheet();
    await clearCallSheet();
    callSheet["1st-down"].left.push({ play: "Newer" });
    saveCallSheet();
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  const result = await page.evaluate(() => ({
    category: callSheet["1st-down"],
    saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"],
    message: document.querySelector(".toast")?.textContent,
  }));
  expect(result.category.left.map((play) => play.play)).toEqual(["Newer"]);
  expect(result.saved).toEqual(result.category);
  expect(result.category.customName).toBe("Kept");
  expect(result.message).toContain("changed");
});

test("clear sheet undo restores the sheet and reports a failed restore", async ({ page }) => {
  await page.evaluate(async () => {
    callSheet["1st-down"] = { left: [{ play: "Before" }], right: [], customName: "Kept" };
    saveCallSheet();
    await clearCallSheet();
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"])).toEqual({
    left: [{ play: "Before" }], right: [], customName: "Kept",
  });
  await page.evaluate(async () => {
    await clearCallSheet();
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast")).toContainText("could not be saved");
  expect(await page.evaluate(() => ({
    pending: hasUnsavedCallSheetWrites(),
    plays: callSheet["1st-down"].left.map((play) => play.play),
  }))).toEqual({ pending: true, plays: ["Before"] });
});

test("category clear retains category metadata and can be undone", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"] = { left: [{ play: "Before" }], right: [], customName: "Kept" };
    saveCallSheet();
    clearCategory("1st-down");
    const cleared = safeDeepClone(storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"]);
    undoCallSheet();
    return { cleared, restored: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"] };
  });
  expect(result.cleared).toEqual({ left: [], right: [], customName: "Kept" });
  expect(result.restored).toEqual({ left: [{ play: "Before" }], right: [], customName: "Kept" });
});

test("divider prompts cannot edit a replaced or reordered row", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const category = callSheet["2nd-medium"];
    category.left = [{ _divider: true, id: "original", label: "Original" }, { play: "Keep" }];
    saveCallSheet();
    const originalPrompt = window.showPrompt;
    try {
      window.showPrompt = async () => {
        category.left.reverse();
        return "";
      };
      await editCallSheetDivider("2nd-medium|left|0");
      window.showPrompt = async () => {
        category.left.push({ play: "Newer" });
        return "Divider";
      };
      await addCsDivider("2nd-medium:left");
      return { rows: category.left, message: document.querySelector(".toast")?.textContent };
    } finally {
      window.showPrompt = originalPrompt;
    }
  });
  expect(result.rows).toEqual([{ play: "Keep" }, { _divider: true, id: "original", label: "Original" }, { play: "Newer" }]);
  expect(result.message).toContain("changed");
});

test("stale Index Card actions cannot modify or delete another card", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const first = _csNewCard("First");
    const second = _csNewCard("Second");
    first.front.push({ id: "same", label: "First bucket", categoryId: "", hash: "both", family: {} });
    second.front.push({ id: "same", label: "Second bucket", categoryId: "", hash: "both", family: {} });
    callSheetSettings.indexCards = [first, second];
    _csIndexCardId = first.id;
    _csIndexSide = "front";
    saveCallSheetSettings();
    const originalChoice = window.showChoice;
    const originalPrompt = window.showPrompt;
    const originalConfirm = window.showConfirm;
    const originalList = window.showListPicker;
    try {
      window.showChoice = async () => { _csIndexCardId = second.id; return "delete"; };
      await manageCallSheetIndexCardBucket("same");
      _csIndexCardId = first.id;
      window.showPrompt = async () => { _csIndexCardId = second.id; return "Unexpected"; };
      await addCallSheetIndexManualRow("same|writein");
      _csIndexCardId = first.id;
      window.showListPicker = async () => "";
      await _csAddBucket();
      _csIndexCardId = first.id;
      window.showConfirm = async () => { first.name = "Newer"; return true; };
      await deleteCallSheetIndexCard();
      return { cards: safeDeepClone(callSheetSettings.indexCards), message: document.querySelector(".toast")?.textContent };
    } finally {
      window.showChoice = originalChoice;
      window.showPrompt = originalPrompt;
      window.showConfirm = originalConfirm;
      window.showListPicker = originalList;
    }
  });
  expect(result.cards.map((card) => card.name)).toEqual(["Newer", "Second"]);
  expect(result.cards.map((card) => card.front.map((bucket) => bucket.label))).toEqual([["First bucket"], ["Second bucket"]]);
  expect(result.cards[0].front[0].manualRows).toBeUndefined();
  expect(result.message).toContain("changed");
});

test("paused Index Card cloud recovery does not modify or request data", async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires disposable local Call Sheet records.");
  await page.evaluate(() => {
    const card = _csNewCard("Friday Card");
    card.front.push({ id: "keep", label: "Friday situation" });
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    saveCallSheetSettings();
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [
      { id: "keep", name: "Saved Friday Card", card: _csSnapshotIndexCard(card, "Saved Friday Card") },
    ], { localOnly: true });
    callSheet["2nd-medium"].left = [{ play: "Keep the full sheet" }];
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  const more = page.getByRole("button", { name: "More card actions" });
  await more.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  const recovery = page.getByRole("button", { name: /Cloud recovery paused/ });
  await expect(recovery).toBeVisible();
  await page.screenshot({ path: info.outputPath("index-card-cloud-recovery-menu.png"), animations: "disabled", scale: "css" });

  const snapshot = () => page.evaluate(() => JSON.stringify({
    settings: callSheetSettings,
    storedSettings: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS),
    library: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY),
    sheet: callSheet,
  }));
  const before = await snapshot();
  const recoveryRequests = [];
  await page.route("**/sync/backup*", (route) => {
    recoveryRequests.push(route.request().method());
    return route.fulfill({ status: 500, json: { error: "Unexpected recovery request" } });
  });
  await recovery.press("Enter");
  await expect(page.locator(".toast")).toContainText("Cloud Index Card recovery is temporarily paused");
  await expect(page.getByRole("button", { name: "Friday Card", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(await snapshot()).toBe(before);
  expect(recoveryRequests).toEqual([]);
});

test("play menu escapes category names and rejects a replaced call", async ({ page }) => {
  const result = await page.evaluate(() => {
    const original = { play: "Original" };
    callSheet["2nd-medium"].left = [original];
    callSheetSettings.customNames["2nd-long"] = '<img src=x onerror="window.csInjected=1">';
    showPlayContextMenu({ preventDefault() {}, clientX: 20, clientY: 20 }, "2nd-medium", "left", 0);
    const menu = document.querySelector(".cs-context-menu");
    const injected = menu.querySelector("img");
    const name = menu.querySelector('[data-action="copy"][data-cat="2nd-long"]').textContent;
    callSheet["2nd-medium"].left[0] = { play: "Replacement" };
    menu.querySelector('[data-action="clearFormat"]').click();
    return { injected: Boolean(injected), name, play: callSheet["2nd-medium"].left[0], message: document.querySelector(".toast")?.textContent };
  });
  expect(result.injected).toBe(false);
  expect(result.name).toContain("<img");
  expect(result.play).toEqual({ play: "Replacement" });
  expect(result.message).toContain("changed");
});

test("tag editors and Game Plan routing reject newer work", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const play = { play: "Original" };
    callSheet["2nd-medium"].left = [play];
    const originalEditor = window.showCustomTagEditorModal;
    const originalConfirm = window.showConfirm;
    try {
      window.showCustomTagEditorModal = async () => {
        play.cellNote = "Newer note";
        return ["Stale tag"];
      };
      showPlayContextMenu({ preventDefault() {}, clientX: 20, clientY: 20 }, "2nd-medium", "left", 0);
      document.querySelector('.cs-context-menu [data-action="editFormationTags"]').click();
      await Promise.resolve();
      const tagMessage = document.querySelector(".toast")?.textContent;
      window._gpDrawerVisiblePlays = [{ play: "Route", type: "Run" }];
      window.showConfirm = async () => {
        callSheet["2nd-medium"].right.push({ play: "Newer call" });
        return true;
      };
      await autoRouteGameplanDrawerPlays();
      return { play: safeDeepClone(play), right: safeDeepClone(callSheet["2nd-medium"].right), tagMessage, routeMessage: document.querySelector(".toast")?.textContent };
    } finally {
      window.showCustomTagEditorModal = originalEditor;
      window.showConfirm = originalConfirm;
    }
  });
  expect(result.play).toEqual({ play: "Original", cellNote: "Newer note" });
  expect(result.right).toEqual([{ play: "Newer call" }]);
  expect(result.tagMessage).toContain("changed");
  expect(result.routeMessage).toContain("changed");
});

test("save failures remain visible after cell, sort, and layout actions", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    const failedKeys = new Set([STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER]);
    callSheet["2nd-medium"].left = [{ play: "B" }, { play: "A" }];
    saveCallSheet();
    storageManager.set = function (key, value, options) {
      if (failedKeys.has(key)) return false;
      return originalSet.call(this, key, value, options);
    };
    try {
      showPlayContextMenu({ preventDefault() {}, clientX: 20, clientY: 20 }, "2nd-medium", "left", 0);
      document.querySelector(".cs-ctx-note-input").value = "Pressure";
      document.querySelector('.cs-context-menu [data-action="saveNote"]').click();
      const cellMessage = document.querySelector(".toast")?.textContent;
      applyCsSort("2nd-medium");
      const sortMessage = document.querySelector(".toast")?.textContent;
      resetCategoryOrder();
      const layoutMessage = document.querySelector(".toast")?.textContent;
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      return { cellMessage, sortMessage, layoutMessage, retried, pending: hasUnsavedCallSheetWrites() };
    } finally {
      storageManager.set = originalSet;
    }
  });
  expect(result.cellMessage).toContain("could not be saved");
  expect(result.sortMessage).toContain("could not be saved");
  expect(result.layoutMessage).toContain("could not be saved");
  expect(result.retried).toBe(true);
  expect(result.pending).toBe(false);
});

test("phone category menu edits name and note and saves them", { tag: "@iphone" }, async ({ page }) => {
  const category = page.locator('.cs-mobile-situation-card[data-category="2nd-medium"]');
  await category.locator('[data-action="openCategoryMenu"]').click();
  await page.locator('.cs-context-menu [data-action="editCategoryName"]').click();
  await category.locator(".cs-rename-input").fill("Third and special");
  await category.locator(".cs-rename-input").press("Enter");
  await expect(category.locator("h3")).toHaveText("Third and special");
  await category.locator('[data-action="openCategoryMenu"]').click();
  await page.locator('.cs-context-menu [data-action="editCategoryNote"]').click();
  await category.locator(".cs-note-input").fill("Watch pressure");
  await category.locator(".cs-note-input").press("Enter");
  await expect(category.locator(".cs-mobile-card-title p")).toHaveText("Watch pressure");
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(category.locator("h3")).toHaveText("Third and special");
  await expect(category.locator(".cs-mobile-card-title p")).toHaveText("Watch pressure");
});

test("undo and redo keep failed changes visible until retry", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Before" }];
    saveCallSheet();
    callSheet["1st-down"].left.push({ play: "After" });
    saveCallSheet();
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
    undoCallSheet();
    const undo = callSheet["1st-down"].left.map((play) => play.play);
    redoCallSheet();
    const redo = callSheet["1st-down"].left.map((play) => play.play);
    const pending = hasUnsavedCallSheetWrites();
    storageManager.set = originalSet;
    const retried = retryCallSheetWrites();
    return { undo, redo, pending, retried, saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left.map((play) => play.play) };
  });
  expect(result).toEqual({ undo: ["Before"], redo: ["Before", "After"], pending: true, retried: true, saved: ["Before", "After"] });
});

test("team publish waits for failed local Call Sheet writes", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const originalSet = storageManager.set;
    const originalUser = window.getCurrentAuthUser;
    const teamId = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}).workspaceTeamId || "callsheet-test-team";
    const user = { role: "coach", username: "callsheet-test", teamId };
    window.getCurrentAuthUser = () => user;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
    callSheet["1st-down"].left.push({ play: "Unsaved" });
    saveCallSheet();
    const published = await window.publishTeamWorkspace({ silent: true });
    const pending = hasUnsavedCallSheetWrites();
    window.getCurrentAuthUser = originalUser;
    storageManager.set = originalSet;
    const retried = retryCallSheetWrites();
    return { published, pending, retried };
  });
  expect(result).toEqual({ published: null, pending: true, retried: true });
});

test("sorting keeps opposite hash pairs together and preserves divider boundaries", async ({ page }) => {
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [
      { play: "Zulu" }, { _blank: true }, { _divider: true, label: "Section" },
      { play: "Gamma" }, { play: "Alpha" },
    ];
    callSheet["2nd-medium"].right = [
      { play: "Zulu R" }, { play: "Alpha R" }, { _divider: true, label: "Section" },
      { play: "Gamma R" },
    ];
    csSortCriteria = [{ field: "play", direction: "asc" }];
    openCsSortModal("2nd-medium");
  });
  await page.locator('#csSortOverlay [data-action="applyCsSort"]').click();
  const expected = {
    left: ["blank", "Zulu", "divider", "Alpha", "Gamma"],
    right: ["Alpha R", "Zulu R", "divider", "blank", "Gamma R"],
  };
  const current = async () => page.evaluate(() => {
    const bucket = callSheet["2nd-medium"];
    const names = (rows) => rows.map((row) => row._blank ? "blank" : row._divider ? "divider" : row.play);
    return { left: names(bucket.left), right: names(bucket.right) };
  });
  expect(await current()).toEqual(expected);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await current()).toEqual(expected);
});

test("paired sorting respects one-sided dividers and two-blank boundaries", async ({ page }) => {
  const result = await page.evaluate(() => {
    csSortCriteria = [{ field: "play", direction: "asc" }];
    return sortCallSheetHashPairs(
      [{ play: "Z" }, { play: "A" }, { _divider: true }, { play: "Y" }, { _blank: true }, { play: "B" }, { play: "A" }],
      [{ play: "Z R" }, { play: "A R" }, { play: "Boundary" }, { play: "Y R" }, { _blank: true }, { play: "B R" }, { play: "A R" }],
    );
  });
  expect(result.left).toEqual([
    { play: "A" }, { play: "Z" }, { _divider: true }, { play: "Y" },
    { _blank: true }, { play: "A" }, { play: "B" },
  ]);
  expect(result.right).toEqual([
    { play: "A R" }, { play: "Z R" }, { play: "Boundary" }, { play: "Y R" },
    { _blank: true }, { play: "A R" }, { play: "B R" },
  ]);
});

test("opening a legacy Call Sheet repairs its local records without journaling or retiring the draft", async ({ page }) => {
  const result = await page.evaluate(() => {
    const category = "2nd-medium";
    const draft = { timestamp: Date.now(), callSheet: { [category]: { left: [{ play: "Draft call" }] } } };
    const originalQueue = window.queueCloudAutoPush;
    const queued = [];
    window.queueCloudAutoPush = (key) => { queued.push(key); return true; };
    try {
      const localOnly = { skipCloudAutoPush: true };
      storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, draft, localOnly);
      storageManager.set(STORAGE_KEYS.CALL_SHEET_SETTINGS, { currentPage: "old-page", orientation: "old-format" }, localOnly);
      storageManager.set(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER, { front: ["old-category"] }, localOnly);
      storageManager.set(STORAGE_KEYS.CALL_SHEET, { [category]: { left: [{ playbookId: "linked-main", play: "Legacy call" }], right: [] } }, localOnly);
      plays = [{ id: "linked-main", play: "Current call" }];
      const initialized = initCallSheet();
      return {
        initialized,
        queued,
        settings: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS),
        order: storageManager.get(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER).front,
        saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)[category].left[0].play,
        draftPreserved: JSON.stringify(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT)) === JSON.stringify(draft),
      };
    } finally {
      window.queueCloudAutoPush = originalQueue;
    }
  });
  expect(result.initialized).toBe(true);
  expect(result.queued).toEqual([]);
  expect(result.settings).toMatchObject({ currentPage: "front", orientation: "landscape" });
  expect(result.order).toContain("2nd-medium");
  expect(result.order).not.toContain("old-category");
  expect(result.saved).toBe("Current call");
  expect(result.draftPreserved).toBe(true);
});

test("opening and refreshing the Call Sheet preserves a failed coach write until explicit retry", async ({ page }) => {
  const result = await page.evaluate(() => {
    const category = "2nd-medium";
    const draft = { timestamp: Date.now(), callSheet: {} };
    const originalQueue = window.queueCloudAutoPush;
    const originalSet = storageManager.set;
    const queued = [];
    window.queueCloudAutoPush = (key) => { queued.push(key); return true; };
    try {
      const localOnly = { skipCloudAutoPush: true };
      storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, draft, localOnly);
      storageManager.set(STORAGE_KEYS.CALL_SHEET, { [category]: { left: [{ play: "Previous saved call" }], right: [] } }, localOnly);
      callSheet[category].left = [{ playbookId: "linked-main", play: "My unsaved call" }];
      storageManager.set = function (key, value, options) {
        return key === STORAGE_KEYS.CALL_SHEET ? false : originalSet.call(this, key, value, options);
      };
      const failed = saveCallSheet();
      storageManager.set = originalSet;
      plays = [{ id: "linked-main", play: "Playbook call" }];
      initCallSheet();
      const refreshed = refreshCallSheetFromPlaybook();
      const beforeRetry = {
        pending: hasUnsavedCallSheetWrites(),
        call: callSheet[category].left[0].play,
        draftPreserved: JSON.stringify(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT)) === JSON.stringify(draft),
        queued: [...queued],
      };
      const retried = retryCallSheetWrites();
      return { failed, refreshed, beforeRetry, retried, queued, saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)[category].left[0].play };
    } finally {
      window.queueCloudAutoPush = originalQueue;
      storageManager.set = originalSet;
    }
  });
  expect(result).toMatchObject({
    failed: false, refreshed: 0, retried: true, saved: "My unsaved call",
    beforeRetry: { pending: true, call: "My unsaved call", draftPreserved: true, queued: [] },
  });
  expect(result.queued).toContain("callSheet");
});

test("refresh never replaces structural rows with a legacy empty play", async ({ page }) => {
  const result = await page.evaluate(() => {
    plays = [{ id: "legacy-empty" }];
    callSheet["2nd-medium"].left = [{ _blank: true }, { _divider: true, label: "Section" }, { playbookId: "legacy-empty" }];
    const updated = refreshCallSheetFromPlaybook();
    return { updated, rows: callSheet["2nd-medium"].left };
  });
  expect(result.updated).toBe(1);
  expect(result.rows[0]).toEqual({ _blank: true });
  expect(result.rows[1]).toEqual({ _divider: true, label: "Section" });
});

test("refresh preserves per-cell display choices and persists the refreshed play", async ({ page }) => {
  const result = await page.evaluate(() => {
    plays = [{ id: "linked-play", formation: "New formation", play: "Updated call", oneWord: "GO" }];
    callSheet["2nd-medium"].left = [{
      playbookId: "linked-play", formation: "Old formation", play: "Old call",
      cellHideFormation: true, cellForceUnderCenter: true, cellUseOneWord: true,
      cellBold: true, cellNote: "Coach note",
    }];
    refreshCallSheetFromPlaybook();
    return callSheet["2nd-medium"].left[0];
  });
  expect(result).toMatchObject({
    formation: "New formation", play: "Updated call", cellHideFormation: true,
    cellForceUnderCenter: true, cellUseOneWord: true, cellBold: true, cellNote: "Coach note",
  });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0])).toMatchObject({
    play: "Updated call", cellHideFormation: true, cellForceUnderCenter: true,
    cellUseOneWord: true, cellBold: true, cellNote: "Coach note",
  });
});

test("Playbook refresh keeps scoped calls, exclusions and formatting through undo and reload", async ({ page }) => {
  const result = await page.evaluate(() => {
    const first = { playbookId: "first", formation: "Trips", play: "One" };
    const oldPlay = { playbookId: "linked-play", formation: "Trips", play: "Power", notes: "Before" };
    const hidden = { playbookId: "hidden", formation: "Trips", play: "Hidden", notes: "Before" };
    callSheet["2nd-medium"].left = [first, oldPlay, hidden];
    const card = _csNewCard("Scoped");
    const bucket = { id: "scoped", categoryId: "2nd-medium", hash: "left", playKeys: [_csIndexIdentity(first), _csIndexIdentity(oldPlay)], family: {} };
    const unscoped = { id: "unscoped", categoryId: "2nd-medium", hash: "left", excludedPlayKeys: [_csIndexIdentity(hidden)], family: {} };
    card.front = [bucket, unscoped];
    card.libraryId = "linked-card";
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    _csIndexSetFamily(bucket, _csBucketRows(bucket)[1], "indent");
    _csIndexSetFamily(bucket, _csBucketRows(bucket)[1], "compact");
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [
      { id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card) },
      { id: "unlinked-card", name: card.name, card: _csSnapshotIndexCard(card) },
    ]);
    saveCallSheetSettings();
    saveCallSheet();
    resetCallSheetHistoryBaseline();
    plays = [
      { id: "first", formation: "Trips", play: "One" },
      { id: "linked-play", formation: "Trips", play: "Power Updated", notes: "After" },
      { id: "hidden", formation: "Trips", play: "Hidden", notes: "After" },
    ];
    refreshCallSheetFromPlaybook();
    const inspect = () => {
      const rows = _csBucketRows(bucket);
      return {
        calls: rows.map((row) => row.play.play),
        format: [_csIndexFamily(bucket, rows[1]), _csIndexCompact(bucket, rows[1])],
        unscoped: _csBucketRows(unscoped).map((row) => row.play.play),
      };
    };
    const refreshed = inspect();
    undoCallSheet();
    const undone = inspect();
    redoCallSheet();
    const redone = inspect();
    plays[1].play = "Power Final";
    refreshCallSheetFromPlaybook();
    const refreshedAgain = inspect();
    undoCallSheet();
    const undoneAgain = inspect();
    redoCallSheet();
    const savedCards = storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY);
    return {
      refreshed, undone, redone, refreshedAgain, undoneAgain,
      library: _csBucketRows(savedCards[0].card.front[0]).map((row) => row.play.play),
      unlinkedAliases: savedCards[1].card.front[0].identityAliases || [],
    };
  });
  expect(result).toEqual({
    refreshed: { calls: ["One", "Power Updated"], format: [true, true], unscoped: ["One", "Power Updated"] },
    undone: { calls: ["One", "Power"], format: [true, true], unscoped: ["One", "Power"] },
    redone: { calls: ["One", "Power Updated"], format: [true, true], unscoped: ["One", "Power Updated"] },
    refreshedAgain: { calls: ["One", "Power Final"], format: [true, true], unscoped: ["One", "Power Final"] },
    undoneAgain: { calls: ["One", "Power Updated"], format: [true, true], unscoped: ["One", "Power Updated"] },
    library: ["One", "Power Final"],
    unlinkedAliases: [],
  });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => {
    const bucket = callSheetSettings.indexCards[0].front[0];
    const rows = _csBucketRows(bucket);
    return { calls: rows.map((row) => row.play.play), format: [_csIndexFamily(bucket, rows[1]), _csIndexCompact(bucket, rows[1])], unscoped: _csBucketRows(callSheetSettings.indexCards[0].front[1]).map((row) => row.play.play) };
  })).toEqual({ calls: ["One", "Power Final"], format: [true, true], unscoped: ["One", "Power Final"] });
});

test("Index Card refresh aliases remain retryable after settings and library writes fail", async ({ page }) => {
  const result = await page.evaluate(() => {
    const oldPlay = { playbookId: "linked-play", play: "Before" };
    callSheet["2nd-medium"].left = [oldPlay];
    const card = _csNewCard("Card");
    card.front = [{ id: "bucket", categoryId: "2nd-medium", hash: "left", playKeys: [_csLegacyIndexIdentity(oldPlay)] }];
    card.libraryId = "linked-card";
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{ id: card.libraryId, name: card.name, card: _csSnapshotIndexCard(card) }]);
    const originalSet = storageManager.set;
    const originalQueue = window.queueCloudAutoPush;
    const queued = [];
    window.queueCloudAutoPush = (key) => { queued.push(key); return true; };
    const draft = { timestamp: Date.now(), callSheet: {} };
    storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, draft, { skipCloudAutoPush: true });
    const blocked = new Set([STORAGE_KEYS.CALL_SHEET_SETTINGS, STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY]);
    storageManager.set = function (key, value, options) {
      return blocked.has(key) ? false : originalSet.call(this, key, value, options);
    };
    try {
      plays = [{ id: "linked-play", play: "After" }];
      refreshCallSheetFromPlaybook();
      const visible = _csBucketRows(card.front[0]).map((row) => row.play.play);
      const pending = hasUnsavedCallSheetWrites();
      blocked.clear();
      const retried = retryCallSheetWrites();
      const library = storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].card;
      return { visible, pending, retried, queued, draftPreserved: JSON.stringify(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT)) === JSON.stringify(draft),
        savedLibrary: _csBucketRows(library.front[0]).map((row) => row.play.play) };
    } finally {
      storageManager.set = originalSet;
      window.queueCloudAutoPush = originalQueue;
    }
  });
  expect(result).toEqual({ visible: ["After"], pending: true, retried: true, queued: [], draftPreserved: true, savedLibrary: ["After"] });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => _csBucketRows(callSheetSettings.indexCards[0].front[0]).map((row) => row.play.play))).toEqual(["After"]);
});

test("a refreshed scoped call can be removed and re-added without duplication", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const oldPlay = { playbookId: "linked-play", play: "Before" };
    callSheet["2nd-medium"].left = [oldPlay];
    const card = _csNewCard("Card");
    const bucket = { id: "bucket", label: "Calls", categoryId: "2nd-medium", hash: "left", playKeys: [_csIndexIdentity(oldPlay)] };
    card.front = [bucket];
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    plays = [{ id: "linked-play", play: "After" }];
    refreshCallSheetFromPlaybook();
    removeCallSheetIndexPlay(`${bucket.id}|${_csBucketRows(bucket)[0].key}`);
    const removed = _csBucketRows(bucket).length;
    const originalChoice = window.showChoice;
    try {
      window.showChoice = async () => "play";
      await openCallSheetIndexCardBucketPicker(bucket.id);
      addCallSheetPlayFromPicker(plays[0]);
    } finally {
      window.showChoice = originalChoice;
    }
    return {
      removed,
      visible: _csBucketRows(bucket).map((row) => row.play.play),
      sheet: callSheet["2nd-medium"].left.map((play) => play.play),
    };
  });
  expect(result).toEqual({ removed: 0, visible: ["After"], sheet: ["After"] });
});

test("ambiguous refreshed Index Card identities are not reassigned to another play", async ({ page }) => {
  const result = await page.evaluate(() => {
    const first = { playbookId: "first", formation: "Trips", play: "Power" };
    const second = { playbookId: "second", formation: "Trips", play: "Power" };
    callSheet["2nd-medium"].left = [first, second];
    const card = _csNewCard("Card");
    card.front = [{ id: "bucket", categoryId: "2nd-medium", hash: "left", playKeys: [_csLegacyIndexIdentity(first)] }];
    callSheetSettings.indexCards = [card];
    plays = [{ id: "first", formation: "Trips", play: "Power A" }, { id: "second", formation: "Trips", play: "Power B" }];
    refreshCallSheetFromPlaybook();
    return {
      aliases: card.front[0].identityAliases || [],
      calls: _csBucketRows(card.front[0]).map((row) => row.play.play),
      message: document.querySelector(".toast:last-child")?.textContent,
    };
  });
  expect(result.aliases).toEqual([]);
  expect(result.calls).toEqual([]);
  expect(result.message).toContain("could not be matched");
});

test("personnel variants retain cell display choices over source values", async ({ page }) => {
  const effective = await page.evaluate(() => {
    plays = [{
      id: "variant-play", play: "Call", personnel: "11", cellHideFormation: false,
      personnelVariants: [{ id: "heavy", personnel: "12", overrides: {} }],
    }];
    return getCallSheetEffectivePlay({
      playbookId: "variant-play", play: "Call", personnelVariantId: "heavy",
      cellHideFormation: true,
    });
  });
  expect(effective).toMatchObject({ personnel: "12", cellHideFormation: true });
});

test("saved-sheet play count excludes layout rows without dropping spacer-only sheets", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["2nd-medium"].left = [{ _blank: true }, { _divider: true, label: "Section" }];
    callSheet["2nd-medium"].right = [];
    const originalChoice = window.showChoice;
    const originalPrompt = window.showPrompt;
    const originalConfirm = window.showConfirm;
    let choiceAsked = false;
    window.showChoice = async () => { choiceAsked = true; return "option1"; };
    window.showPrompt = async () => "Spacer sheet";
    window.showConfirm = async () => true;
    try {
      await saveCallSheetTemplate();
      const saved = storageManager.get(STORAGE_KEYS.CALLSHEET_TEMPLATES, []).find((item) => item.name === "Spacer sheet");
      callSheet["2nd-medium"].left = [{ play: "Temporary" }];
      saveCallSheet();
      await applyCallSheetTemplate(saved);
      return { choiceAsked, saved, restored: callSheet["2nd-medium"].left };
    } finally {
      window.showChoice = originalChoice;
      window.showPrompt = originalPrompt;
      window.showConfirm = originalConfirm;
    }
  });
  expect(result.choiceAsked).toBe(true);
  expect(result.saved).toMatchObject({
    includePlays: true, playCount: 0,
    callSheet: { "2nd-medium": { left: [{ _blank: true }, { _divider: true, label: "Section" }] } },
  });
  expect(result.restored).toEqual([{ _blank: true }, { _divider: true, label: "Section" }]);
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left)).toEqual([
    { _blank: true }, { _divider: true, label: "Section" },
  ]);
});

test("saved-sheet library corrects older counts that included spacers", async ({ page }) => {
  await page.evaluate(() => {
    const saved = buildCallSheetTemplate("Old sheet");
    saved.callSheet["2nd-medium"].left = [{ _blank: true }, { _divider: true }, { play: "A" }];
    saved.playCount = 3;
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [saved]);
    openTemplatesModal();
  });
  const savedSheet = page.locator(".cs-template-item").filter({ hasText: "Old sheet" });
  await expect(savedSheet).toContainText("1 play");
  await expect(savedSheet).not.toContainText("3 plays");
});

test("refreshing wristband numbers leaves spacers and dividers unchanged", async ({ page }) => {
  const rows = await page.evaluate(() => {
    callSheetSettings.loadedWristbandPlays = [{ play: "Real call", wristbandNumber: 7 }];
    callSheet["2nd-medium"].left = [
      { _blank: true }, { _divider: true, label: "Section" }, { play: "Real call" },
    ];
    refreshWristbandNumbers();
    return callSheet["2nd-medium"].left;
  });
  expect(rows).toEqual([
    { _blank: true }, { _divider: true, label: "Section" },
    { play: "Real call", wristbandNumber: 7 },
  ]);
});

test("sorting can still explicitly use independent hashes", async ({ page }) => {
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "Zulu" }, { play: "Alpha" }];
    callSheet["2nd-medium"].right = [{ play: "Bravo" }, { play: "Charlie" }];
    csSortCriteria = [{ field: "play", direction: "asc" }];
    openCsSortModal("2nd-medium");
  });
  await expect(page.locator("#csSortIndependently")).toBeDisabled();
  await page.locator("#csSortKeepPairs").uncheck();
  await expect(page.locator("#csSortIndependently")).toBeEnabled();
  await page.locator('#csSortOverlay [data-action="applyCsSort"]').click();
  expect(await page.evaluate(() => ({
    left: callSheet["2nd-medium"].left.map((row) => row.play),
    right: callSheet["2nd-medium"].right.map((row) => row.play),
  }))).toEqual({ left: ["Alpha", "Zulu"], right: ["Bravo", "Charlie"] });
});

test("structural rows are excluded from play-use and duplicate indexes", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ _blank: true }, { _divider: true, label: "A" }];
    callSheet["2nd-long"].left = [{ _divider: true, label: "B" }];
    callSheet["2nd-medium"].right = [{ play: "Real call" }];
    const emptyKey = callSheetCountKey({});
    return {
      used: getCallSheetUsedPlayKeys().has(emptyKey),
      duplicate: buildDuplicateMap()[emptyKey] || 0,
      pickerLocations: _csPickerBuildRefreshContext().locationsByKey.has(emptyKey),
      onSheet: isPlayOnCallSheet({}, "2nd-medium"),
      locations: getCallSheetPlayLocations({}),
      realOnSheet: isPlayOnCallSheet({ play: "Real call" }, "2nd-medium"),
      realLocations: getCallSheetPlayLocations({ play: "Real call" }).length,
      differentMotion: getCallSheetPlayLocations({ play: "Real call", motion: "Jet" }).length,
      missingSource: getCallSheetPlayLocations({ id: "deleted", play: "Real call" }).length,
    };
  });
  expect(result).toEqual({
    used: false, duplicate: 0, pickerLocations: false, onSheet: false,
    locations: [], realOnSheet: true, realLocations: 1, differentMotion: 0, missingSource: 0,
  });
});

test("CSV export rejects a sheet containing only layout rows", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet = { "2nd-medium": { left: [{ _blank: true }, { _divider: true, label: "Section" }], right: [] } };
    const originalToast = window.showToast;
    const originalCreate = URL.createObjectURL;
    let message = "";
    let downloads = 0;
    window.showToast = (text) => { message = text; };
    URL.createObjectURL = () => { downloads += 1; return "blob:test"; };
    try {
      exportCallSheetCSV();
      return { message, downloads };
    } finally {
      window.showToast = originalToast;
      URL.createObjectURL = originalCreate;
    }
  });
  expect(result.downloads).toBe(0);
  expect(result.message).toContain("nothing to export");
});

test("Game Plan sends every drafted call across Wristband cards and into the Call Sheet", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a synthetic team workspace.");

  await page.evaluate(() => {
    const runs = Array.from({ length: 40 }, (_, index) => ({
      id: `transfer-run-${index + 1}`, formation: "Trips", type: "Run", play: `Transfer run ${index + 1}`,
    }));
    const unmatched = { id: "transfer-unmatched", formation: "Doubles", play: "Unclassified call" };
    _gpUpdateBoard((board) => {
      board.assignments.Run = runs;
      board.assignments.Pass = [{ ...runs[0] }];
      board.assignments[GP_HOLDING_ID] = [{ id: "transfer-holding", play: "Holding call", type: "Pass" }];
      board.customBoxes = [{ id: "transfer-custom", label: "Unclassified" }];
      board.assignments["transfer-custom"] = [unmatched];
    });
    callSheet["base-run"].left = [copyPlayForCallSheet(runs[0], { cellNote: "Keep this note" })];
    saveCallSheet();
    showWbTypeChoice();
    wbClassicColumns = 2;
    wristbandCards = [];
    currentCardIndex = 0;
    cellCustomizations = {};
  });

  const runAction = async (tab, label) => {
    await page.locator(`#${tab} [data-action="openPageActions"]:visible, #pageActionsFab:visible`).first().click();
    await page.locator("#pageActionsSheet").getByRole("button", { name: label, exact: true }).click();
  };

  await goToTab(page, "gameplan");
  await runAction("gameplan", "Send to Wristband");
  const toWristband = page.getByRole("dialog", { name: "Send Game Plan to Wristband" });
  await expect(toWristband.getByLabel("Plays")).toHaveValue("all");
  await expect(toWristband.getByLabel("Destination")).toHaveValue("append");
  await expect(toWristband.locator("[data-transfer-preview]")).toContainText("41 to add");
  await expect(toWristband.locator("[data-transfer-preview]")).toContainText("1 repeated in the Game Plan");
  await expect(toWristband.locator("[data-transfer-preview]")).toContainText("2 new cards");
  await toWristband.getByRole("button", { name: "Send Plays" }).click();
  await page.getByRole("dialog", { name: /^Save Wristband/ })
    .getByRole("button", { name: "Keep Editing" }).click();
  await expect(page.locator("#wristband.panel.active")).toBeVisible();

  const runIds = Array.from({ length: 40 }, (_, index) => `transfer-run-${index + 1}`);
  const allIds = [...runIds, "transfer-unmatched"];
  expect(await page.evaluate(() => wristbandCards.map(({ data }) =>
    data.filter(Boolean).map((play) => play.sourcePlayId)))).toEqual([runIds, ["transfer-unmatched"]]);

  await runAction("wristband", "Send to Call Sheet");
  const toCallSheet = page.getByRole("dialog", { name: "Send Wristband to Call Sheet" });
  const cards = toCallSheet.getByLabel("Cards");
  await expect(cards.locator("option:checked")).toHaveText("All cards (41 plays)");
  await cards.selectOption("2");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("1 selected");
  await cards.selectOption({ label: "All cards (41 plays)" });
  await expect(toCallSheet.getByLabel("Category for unmatched plays")).toHaveValue("");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("1 without a category");
  await toCallSheet.getByLabel("Category for unmatched plays").selectOption("must-haves");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("40 to add");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("1 already placed");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("1 existing row");
  await expect(toCallSheet.getByLabel("Category for unmatched plays")).toHaveValue("must-haves");
  await toCallSheet.getByRole("button", { name: "Append to Call Sheet" }).click();
  await expect(page.locator("#callsheet.panel.active")).toBeVisible();

  await goToTab(page, "wristband");
  await runAction("wristband", "Send to Call Sheet");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("0 to add");
  await toCallSheet.getByLabel("Category for unmatched plays").selectOption("must-haves");
  await expect(toCallSheet.locator("[data-transfer-preview]")).toContainText("41 already placed");
  await toCallSheet.getByRole("button", { name: "Append to Call Sheet" }).click();
  await expect(toCallSheet).toBeHidden();

  await page.reload();
  await goToTab(page, "callsheet");
  const result = await page.evaluate(() => {
    const rows = (category) => [...callSheet[category].left, ...callSheet[category].right];
    const firstCall = rows("base-run").find((play) => play.sourcePlayId === "transfer-run-1");
    return {
      ids: Object.keys(callSheet).flatMap((category) => rows(category).map((play) => play.sourcePlayId)),
      firstCall: { note: firstCall.cellNote, number: firstCall.wristbandNumber },
      fallback: rows("must-haves").map((play) => ({ id: play.sourcePlayId, number: play.wristbandNumber })),
    };
  });
  expect(result.ids.sort()).toEqual(allIds.sort());
  expect(result.firstCall).toEqual({ note: "Keep this note", number: "A11" });
  expect(result.fallback).toEqual([{ id: "transfer-unmatched", number: "B11" }]);
});

test("Auto-Populate previews only additions and preserves coaching edits, hidden and manual buckets", async ({ page }) => {
  const before = await page.evaluate(() => {
    plays = [
      { id: "keep", play: "Original", type: "Pass", preferredDown: "3", preferredDistance: "Short" },
      { id: "new", play: "New call", type: "Pass", preferredDown: "2, 3", preferredDistance: "Short" },
      { id: "no", play: "Unmatched", type: "Tricks" },
    ];
    invalidatePlaybookRuntimeIndex();
    callSheetSettings.hiddenCategoryIds = ["base-pass"];
    callSheet["base-pass"].right = [{ play: "Hidden" }];
    callSheet["3rd-short-2down"].left = [{ play: "Manual" }];
    callSheet["3rd-short-1-3"].right = [
      { _divider: true, label: "Start" }, { _blank: true },
      copyPlayForCallSheet(plays[0], { cellNote: "Keep", cellBold: true }),
    ];
    saveCallSheet();
    return safeDeepClone(callSheet);
  });
  const open = async () => {
    const setup = page.locator('#csPhoneSetup[aria-expanded="false"]');
    if (await setup.isVisible()) await setup.click();
    await page.locator("#csAutoPopulate").click();
  };
  const review = page.getByRole("dialog", { name: "Auto-Populate Call Sheet" });
  await open();
  await review.locator("summary").click();
  await expect(review).toContainText("New call");
  await expect(review).toContainText("Original");
  await expect(review).toContainText("Without a category");
  await expect(review).not.toContainText("Base Pass");
  await review.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate(() => callSheet)).toEqual(before);
  await open();
  await review.getByRole("button", { name: "Add 1 entry" }).click();
  const after = await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET));
  const added = after["3rd-short-1-3"].left.pop();
  expect(added.play).toBe("New call");
  expect(after).toEqual(before);
  await open();
  await expect(review.getByRole("button", { name: "Close" })).toBeVisible();
});

test("Game Plan placements follow current editor fields and only deliberate box targets", async ({ page }) => {
  const result = await page.evaluate(() => {
    plays = [{ id: "live", play: "Mesh", type: "Pass", preferredDown: "2", preferredDistance: "Short" }];
    invalidatePlaybookRuntimeIndex();
    const play = { ...plays[0], type: "Run", preferredDown: "3" };
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = [play];
    const route = () => planCallSheetPlayTransfer([{ play, sourceBoxId: "Run", sourceBoard: board }]);
    const ids = (plan) => plan.categories.map((cat) => cat.id).sort();
    const plain = ids(route());
    board.boxMeta.Run = { callSheetCategoryId: "3rd-short-2down" };
    board.assignments.Pass = [play];
    board.boxMeta.Pass = { callSheetCategoryId: "openers" };
    const multiple = planCallSheetPlayTransfer(_gpDrawerTransferEntries([play], [board]));
    const preview = renderCallSheetPlayTransferPreview(multiple);
    callSheetSettings.hiddenCategoryIds = ["3rd-short-2down"];
    return { plain, multiple: ids(multiple), hidden: ids(route()), preview };
  });
  expect(result.plain).toEqual(["base-pass"]);
  expect(result.multiple).toEqual(["3rd-short-2down", "base-pass", "openers"]);
  expect(result.hidden).toEqual(["base-pass"]);
  expect(result.preview).toContain("Coach-selected Game Plan targets");
});

test("Index Card planning leaves restricted, unmatched and overflow calls off the sheet", async ({ page }) => {
  const result = await page.evaluate(() => {
    const types = ["Run", "Pass", "Screen", "Quick", "RPO", "Movement", "Play Action", "Tricks"];
    const entries = types.map((type) => ({ id: "index-" + type, type, play: "Card " + type }));
    callSheetSettings.hiddenCategoryIds = ["must-haves"];
    const full = _csSmartIndexPlan(entries);
    callSheetSettings.allowedPlayTypes = ["Pass"];
    const restricted = _csSmartIndexPlan(entries);
    return [full, restricted].map((plan) => ({
      count: plan.playCount, skipped: plan.skipped.length, ids: plan.groups.map(([id]) => id),
    }));
  });
  expect(result[0]).toMatchObject({ count: 6, skipped: 2 });
  expect(result[0].ids).not.toContain("must-haves");
  expect(result[1]).toEqual({ count: 1, skipped: 7, ids: ["base-pass"] });
});

test("Index Card identities separate lookalikes and preserve the selected source across edits", async ({ page }) => {
  const result = await page.evaluate(() => {
    const first = { id: "first", formation: "Rex", play: "Glitch", personnel: "11" };
    const second = { ...first, id: "second" };
    const isolated = { ...first, seasonMediaIsolated: true, mediaId: first.id };
    const shifted = { ...first, cellPreShift: "Hag" };
    const heavy = { ...first, personnelVariantId: "heavy" };
    const rows = [first, second, isolated, shifted, heavy, { ...first, notes: "Same call" }];
    callSheet["2nd-medium"].left = rows;
    const bucket = { id: "bucket", categoryId: "2nd-medium", hash: "left" };
    const scoped = { ...bucket, playKeys: [_csIndexIdentity(second)] };
    const visible = _csBucketRows(bucket).map(({ play }) => play.id);
    const before = _csBucketRows(scoped).map(({ play }) => play.id);
    const card = _csNewCard("Linked");
    card.front = [scoped];
    callSheetSettings.indexCards = [card];
    callSheet["2nd-medium"].left = [second, first];
    plays = [{ ...second, play: "New name" }, first];
    invalidateFilterCache();
    refreshCallSheetFromPlaybook();
    const after = _csBucketRows(scoped).map(({ play }) => play.id);
    return { visible, before, after };
  });
  expect(result).toEqual({ visible: ["first", "second", "first", "first", "first"], before: ["second"], after: ["second"] });
});

test("Index Card reads stored wording aliases and exclusions without rewriting them", async ({ page }) => {
  expect(await page.evaluate(() => {
    const old = { playbookId: "old", formation: "Trips", play: "Counter", cellPreShift: "Hag" };
    const current = { ...old, play: "Counter Updated" };
    const excluded = { playbookId: "hide", play: "Mesh" };
    const legacy = _csLegacyIndexIdentity(old);
    const bucket = {
      id: "bucket", categoryId: "2nd-medium", hash: "left",
      playKeys: [legacy, _csLegacyIndexIdentity(excluded)], excludedPlayKeys: [_csLegacyIndexIdentity(excluded)],
      family: { ["play:" + legacy]: { compact: true } },
      identityAliases: [{ key: legacy, sourceId: "old", identities: [legacy, _csLegacyIndexIdentity(current)] }],
    };
    callSheet["2nd-medium"].left = [excluded, { ...current, playbookId: "lookalike" }, current];
    const before = JSON.stringify(bucket);
    const rows = _csBucketRows(bucket);
    return [rows.map((row) => row.play.playbookId), _csIndexCompact(bucket, rows[0]), JSON.stringify(bucket) === before];
  })).toEqual([["old"], true, true]);
});
