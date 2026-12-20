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
