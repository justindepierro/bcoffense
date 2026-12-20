const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test("Pre-Shift options belong to the play and choices belong to individual calls", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    plays = [{ id: "rex", type: "Run", formation: "Rex", back: "Odell", play: "Glitch" }];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    invalidateFilterCache();
    openPlayEditor(0);
  });
  const input = page.locator("#pe-add-preShifts");
  await input.fill("Hag");
  await input.press("Enter");
  await input.fill("Zip, hag");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].preShifts)).toBe("Hag,Zip");

  await page.evaluate(() => {
    script = [{ ...plays[0] }, { ...plays[0] }];
    openScriptCallOverrideModal(0);
  });
  const choice = page.locator('select[name="preShift"]');
  await expect(choice).toHaveValue("");
  await choice.selectOption("Hag");
  await page.locator("[data-script-call-save]").click();
  expect(await page.evaluate(() => script.map((row) => getScriptPlaySummaryText(row))))
    .toEqual(["HAG → Rex Odell Glitch", "Rex Odell Glitch"]);

  await page.evaluate(() => {
    ensureCallSheetReady();
    callSheet["2nd-medium"] = { left: [copyPlayForCallSheet(plays[0])], right: [] };
    renderCallSheet();
    showPlayContextMenu(new MouseEvent("contextmenu", { clientX: 100, clientY: 100 }), "2nd-medium", "left", 0);
  });
  await page.locator("#csPreShift").selectOption("Zip");
  expect(await page.evaluate(() => {
    const cell = callSheet["2nd-medium"].left[0];
    return buildCallSheetPlayParts(cell, getCallSheetDisplayOptions()).join(" ");
  })).toContain("ZIP → Rex");

  await page.evaluate(() => {
    initWristband();
    wristbandCards[0].data[0] = { ...plays[0] };
    openCellPopup(0, 0);
  });
  await page.locator("#cellPreShift").selectOption("Hag");
  await page.locator("#cellPopupApplyBtn").click();
  expect(await page.evaluate(() => {
    const custom = cellCustomizations["0-0"];
    const text = document.createElement("div");
    text.innerHTML = renderWristbandCellCall(plays[0], { ...custom, preShift: "Old" });
    return text.textContent;
  })).toContain("(Old) HAG → Rex");

  const output = await page.evaluate(async () => {
    const card = _buildClassicWristbandPrintCard(wristbandCards[0], 0, getWristbandDisplayOptions(), new Map(), "standard");
    const sheet = renderPrintPlay(callSheet["2nd-medium"].left[0]);
    const blobs = [];
    const createUrl = URL.createObjectURL;
    const click = HTMLAnchorElement.prototype.click;
    try {
      URL.createObjectURL = (blob) => { blobs.push(blob); return createUrl.call(URL, blob); };
      HTMLAnchorElement.prototype.click = () => {};
      exportScriptCSV();
      exportCallSheetCSV();
      exportWristbandCSV();
    } finally {
      URL.createObjectURL = createUrl;
      HTMLAnchorElement.prototype.click = click;
    }
    return { card, sheet, files: await Promise.all(blobs.map((blob) => blob.text())) };
  });
  expect(output.card).toContain("HAG →");
  expect(output.sheet).toContain("ZIP →");
  expect(output.files).toHaveLength(3);
  output.files.forEach((file, i) => {
    const [header, row] = file.split("\n");
    expect(header).toContain("PreShift");
    expect(row).toContain(i === 1 ? "Zip" : "Hag");
  });

  expect(await page.evaluate(() => {
    const data = createEmptyWristbandCardData();
    const calls = [script[1], script[0], { ...script[0], scriptPreShift: "Zip" }];
    calls.forEach((row, index) => _placeScriptWristbandCall(data, 1, index, row));
    scriptWristband = { cards: [{ data: [] }, { data }], cellStyles: cellCustomizations };
    const linked = buildCallSheetWristbandPlays(scriptWristband);
    const sheetCalls = calls.map(_scriptCallSheetHandoffPlay);
    const numbers = calls.map(findPlayOnWristband);
    return {
      repeats: planCallSheetPlayTransfer(sheetCalls.map((play) => ({ play }))).repeats,
      distinct: new Set(numbers).size,
      matched: numbers.every((number, index) =>
        number != null && number === getWristbandNumberForPlay(sheetCalls[index], linked)),
      missing: findPlayOnWristband({ ...script[0], scriptPreShift: "Jet" }),
      indexCount: new Set(sheetCalls.map(_csIndexIdentity)).size,
      unique: _uniqueScriptIntegrationPlays(calls, _scriptIntegrationCallIdentity).length,
      oneWord: getScriptFullCallText({ ...script[0], oneWord: "Flash" }, { showOneWordOnly: true }),
    };
  })).toMatchObject({ repeats: 0, distinct: 3, matched: true, missing: null, indexCount: 3, unique: 3, oneWord: "HAG → Flash (Rex Odell Glitch)" });

  await page.evaluate(() => {
    plays[0].preShifts = "Zip";
    invalidateFilterCache();
    openScriptCallOverrideModal(0);
  });
  await expect(choice.locator("option:checked")).toHaveText("HAG → (saved)");
  await page.locator("[data-script-call-reset]").click();
  await page.locator("[data-script-call-save]").click();
  expect(await page.evaluate(() => [
    getScriptPlaySummaryText(script[0]), cellCustomizations["0-0"].playPreShift,
    callSheet["2nd-medium"].left[0].cellPreShift, getScriptPlaySummaryText(plays[0]),
  ])).toEqual(["Rex Odell Glitch", "Hag", "Zip", "Rex Odell Glitch"]);
});

async function openShiftFixture(page) {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = [
      { id: "rex", type: "Pass", formation: "Rex", play: "Glitch", preShifts: "Hag,Zip", shift: "Flex", motion: "Jet" },
      { id: "other", type: "Pass", formation: "Rex", play: "Power", preShifts: "Fly" },
    ];
    invalidateFilterCache();
    ensureCallSheetReady();
    initWristband();
  });
}

test("Linked passes, picker locations and Script counts distinguish base, Hag and Zip", async ({ page }) => {
  await openShiftFixture(page);
  const result = await page.evaluate(() => {
    const calls = ["", "Hag", "Zip", " hag "].map((cellPreShift, i) =>
      copyPlayForCallSheet(plays[0], { cellPreShift, wristbandNumber: i + 1 }));
    callSheet["2nd-medium"] = { left: calls.slice(0, 2), right: [] };
    script = calls.slice(0, 3).map(({ cellPreShift }) => ({ ...plays[0], scriptPreShift: cellPreShift }));
    updateCSSourceBar();
    callSheet["2nd-long"] = {
      left: [{ ...calls[1], personnelVariantId: "heavy" }], right: [],
    };
    const picker = _csPickerBuildRefreshContext();
    wristbandCards[0].data[0] = plays[0];
    setWristbandCellCustomization("0-0", { playPreShift: "Zip" });
    updateNotOnSheetPanel("wristband");
    return {
      missing: document.querySelector("#csNotOnSheetPanel").textContent,
      numbers: collectCallSheetWristbandPassingPlays(calls).map((p) => p.wristbandNumber),
      places: picker.locationsByKey.size,
      hagLocations: picker.locationsByKey.get(_csPickerLocationKey(calls[1])).length,
      zipPlaced: picker.locationsByKey.has(_csPickerLocationKey(calls[2])),
      summary: document.querySelector("#csSourceBar").textContent,
    };
  });
  expect(result.numbers).toEqual([1, 2, 3]);
  expect(result.missing).toContain("ZIP → Rex Glitch");
  expect(result.places).toBe(2);
  expect(result.hagLocations).toBe(2);
  expect(result.zipPlaced).toBe(false);
  expect(result.summary).toContain("2 placed · 1 ready");
});

test("Changing Pre-Shift in a scoped index card preserves its row, order and number", async ({ page }) => {
  await openShiftFixture(page);
  await page.evaluate(() => {
    const calls = plays.map((p) => copyPlayForCallSheet(p));
    callSheet["2nd-medium"] = { left: calls, right: [] };
    resetCallSheetHistoryBaseline();
    callSheetSettings.indexCards = [{ id: "test", front: [
      { id: "passes", categoryId: "2nd-medium", hash: "left", playKeys: [_csIndexIdentity(calls[0])] },
    ], back: [] }];
    callSheetSettings.loadedWristbandPlays = ["", "Hag"].map((cellPreShift, i) =>
      ({ ...plays[0], cellPreShift, wristbandNumber: 11 + i }));
    renderCallSheet();
    showPlayContextMenu(new MouseEvent("contextmenu"), "2nd-medium", "left", 0);
  });
  const selection = page.locator("#csPreShift");
  await expect(selection.locator("option")).toHaveCount(3);
  const read = () => page.evaluate(() => _csBucketRows(callSheetSettings.indexCards[0].front[0])
    .map(({ play }) => [play.cellPreShift || "", play.wristbandNumber]));
  await selection.selectOption("Hag");
  expect(await read()).toEqual([["Hag", 12]]);
  await selection.selectOption("Zip");
  expect(await read()).toEqual([["Zip", null]]);
  await selection.selectOption("");
  expect(await read()).toEqual([["", 11]]);
  await page.evaluate(() => undoCallSheet());
  expect(await read()).toEqual([["Zip", null]]);
  await page.evaluate(() => redoCallSheet());
  expect(await read()).toEqual([["", 11]]);
  await page.evaluate(() => showPlayContextMenu(new MouseEvent("contextmenu"), "2nd-medium", "left", 0));
  await selection.selectOption("Hag");
  await page.evaluate(() => {
    const base = copyPlayForCallSheet(plays[0], { wristbandNumber: 11 });
    callSheet["2nd-medium"].left.push(base);
    _csIndexSide = "front";
    onCallSheetIndexCardDroppedPlay(base, "passes");
  });
  expect(await read()).toEqual([["Hag", 12], ["", 11]]);
  await page.evaluate(() => {
    saveCallSheet();
    saveCallSheetSettings();
    callSheet = storageManager.get(STORAGE_KEYS.CALL_SHEET);
    callSheetSettings = storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS);
  });
  expect(await read()).toEqual([["Hag", 12], ["", 11]]);
});

test("Custom Wristband order keeps the editor prefix ahead of the call and legacy tags in place", async ({ page }) => {
  await openShiftFixture(page);
  const text = await page.evaluate(() => {
    const cell = document.createElement("div");
    cell.innerHTML = renderWristbandCellCall(plays[0], {
      componentOrder: ["formation", "play", "pre-shift"], playPreShift: "Hag", preShift: "Old",
    });
    return cell.textContent;
  });
  expect(text).toContain("HAG → Rex Glitch (Old)");
});

test("Open editors reject withdrawn options and stale cells without overwriting new work", async ({ page }) => {
  await openShiftFixture(page);
  await page.evaluate(() => {
    script = [{ ...plays[0] }];
    openScriptCallOverrideModal(0);
  });
  await page.locator('select[name="preShift"]').selectOption("Hag");
  await page.evaluate(() => { plays[0].preShifts = "Zip"; });
  await page.locator("[data-script-call-save]").click();
  expect(await page.evaluate(() => script[0].scriptPreShift)).toBeUndefined();

  await page.evaluate(() => {
    wristbandCards[0].data[0] = plays[0];
    openCellPopup(0, 0);
  });
  await page.locator("#cellPreShift").selectOption("Zip");
  await page.evaluate(() => { wristbandCards[0].data[0] = plays[1]; });
  await page.locator("#cellPopupApplyBtn").click();
  expect(await page.evaluate(() => [
    wristbandCards[0].data[0].id, cellCustomizations["0-0"]?.playPreShift || "",
  ])).toEqual(["other", ""]);

  await page.evaluate(() => {
    callSheet["2nd-medium"] = { left: [copyPlayForCallSheet(plays[0])], right: [] };
    showPlayContextMenu(new MouseEvent("contextmenu"), "2nd-medium", "left", 0);
    plays[0].preShifts = "";
  });
  await page.locator("#csPreShift").selectOption("Zip");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].cellPreShift)).toBeUndefined();
});

test("A saved shift can be retained or cleared but never follows a replacement play", async ({ page }) => {
  await openShiftFixture(page);
  await page.evaluate(() => {
    plays[0].preShifts = "";
    wristbandCards[0].data[0] = plays[0];
    setWristbandCellCustomization("0-0", { playPreShift: "Hag", preShift: "Old" });
    openCellPopup(0, 0);
  });
  const choice = page.locator("#cellPreShift");
  await expect(choice.locator("option:checked")).toHaveText("HAG → (saved)");
  await page.locator("#cellPopupApplyBtn").click();
  expect(await page.evaluate(() => cellCustomizations["0-0"].playPreShift)).toBe("Hag");
  await page.evaluate(() => { openCellPopup(0, 0); selectPlayForCell(1); });
  await expect(choice).toHaveValue("");
  await expect(choice.locator("option")).toHaveCount(2);
  await choice.selectOption("Fly");
  await page.locator("#cellPopupApplyBtn").click();
  expect(await page.evaluate(() => cellCustomizations["0-0"].playPreShift)).toBe("Fly");
  await page.evaluate(() => openCellPopup(0, 0));
  await choice.selectOption("");
  await page.locator("#cellPopupApplyBtn").click();
  expect(await page.evaluate(() => [
    cellCustomizations["0-0"].playPreShift || "", cellCustomizations["0-0"].preShift,
  ])).toEqual(["", "Old"]);
});

test("Building an index card shows every distinct starting shift once in the preview and printed rows", async ({ page }) => {
  await openShiftFixture(page);
  const result = await page.evaluate(() => {
    const calls = ["", "Hag", "Zip", "Hag"].map((scriptPreShift) =>
      _scriptCallSheetHandoffPlay({ ...plays[0], preferredDown: "1st", scriptPreShift }));
    const plan = _csSmartIndexPlan(calls);
    const preview = _csIndexPlanPreview(plan);
    const card = createSmartCallSheetIndexCard(calls);
    const rows = [...card.front, ...card.back].flatMap(_csBucketRows);
    return {
      preview,
      shifts: rows.map(({ play }) => play.cellPreShift || ""),
      printed: rows.map(({ play }) => renderPrintPlay(play)),
    };
  });
  expect(result.preview).toContain("HAG →");
  expect(result.preview).toContain("ZIP →");
  expect(result.shifts).toEqual(["", "Hag", "Zip"]);
  expect(result.printed[0]).not.toContain("→");
  expect(result.printed[1]).toContain("HAG →");
  expect(result.printed[2]).toContain("ZIP →");
});

test("A single period round-trips shifted calls without dropping options or repeating the base", async ({ page }) => {
  await openShiftFixture(page);
  const sent = await page.evaluate(async () => {
    plays[0].preferredDown = "1";
    const period = { id: "team", label: "Team", isSeparator: true };
    const reps = ["", "Hag", "Zip", "Hag"].map((scriptPreShift, index) =>
      ({ ...plays[0], id: "rep" + index, playbookId: "rex", hash: "Right", scriptPreShift }));
    script = [period, ...reps];
    const confirm = window.showConfirm;
    window.showConfirm = async () => true;
    try { await pushPeriodToCallSheet(0); } finally { window.showConfirm = confirm; }
    const calls = callSheet["1st-down"].right;
    script = [period, reps[0]];
    await importFromCallSheet(0);
    return calls.map((play) => play.cellPreShift || "");
  });
  expect(sent).toEqual(["", "Hag", "Zip"]);
  await page.locator("#scriptCallSheetImportOverlay .cs-import-cat-cb[value='1st-down']").check();
  await page.locator('[data-action="doImportFromCallSheet"]').click();
  const returned = await page.evaluate(() => script.slice(1).map((play) => [
    play.scriptPreShift || "", play.cellPreShift || "", getStablePlaySourceId(play),
  ]));
  expect(returned).toEqual([["", "", "rex"], ["Hag", "", "rex"], ["Zip", "", "rex"]]);
});
