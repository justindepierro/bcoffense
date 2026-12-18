// @ts-check
/**
 * Wristband cell display: word-by-word hide / vowel removal, whole-cell vowel
 * removal, and text color (including print and the red shift/motion options).
 */
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

async function seedCard(page, { redShiftMotion = false } = {}) {
  await page.evaluate((red) => {
    const data = Array.from({ length: CELLS_PER_CARD }, () => null);
    data[0] = {
      id: "wd-1", type: "Run", personnel: "11", formation: "Trips Right",
      play: "Inside Zone Right", basePlay: "IZ", shift: "Zoom", motion: "Jet",
    };
    data[1] = { id: "wd-2", type: "Run", personnel: "11", formation: "Trips Right", play: "Inside Zone Right", basePlay: "IZ" };
    wristbandCards = [{ id: "wd-card", name: "Word display", data }];
    currentCardIndex = 0;
    cellCustomizations = {};
    startClassicWristband();
    ["wbRedShifts", "wbRedMotions"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.checked = red;
    });
    handleWristbandDisplayOptionsChange?.();
  }, redShiftMotion);
  await expect(page.locator("#wristbandGrid [data-drag='wbCell']").first()).toBeVisible();
}

async function openCell(page, index) {
  await page.locator(`#wristbandGrid [data-drag='wbCell'][data-cell-idx='${index}']`).click();
  await expect(page.locator("#cellPopupOverlay")).toBeVisible();
}

const cellText = (page, index) =>
  page.locator(`#wristbandGrid [data-drag='wbCell'][data-cell-idx='${index}'] .cell-play-text`);

test("phone Wristband Library and Builder keep the active card and return to the added cell", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !/phone/.test(testInfo.project.name),
    "Uses the disposable phone Wristband library fixture.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach", password: "password" });
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await page.locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]').tap();
  await page.evaluate(() => {
    wristbandCards = ["Opening", "Closing"].map((name) => {
      const data = createEmptyWristbandCardData();
      data[0] = { id: `phone-view-${name}`, play: `${name} Sweep`, type: "Run" };
      return { id: `phone-view-card-${name}`, name, data };
    });
    currentCardIndex = 1;
    refreshWristbandCardView();
  });

  const toggle = page.getByRole("group", { name: "Wristband mobile view" });
  const libraryButton = toggle.getByRole("button", { name: "Library", exact: true });
  const builderButton = toggle.getByRole("button", { name: "Builder", exact: true });
  const library = page.getByRole("region", { name: "Wristband play library" });
  const preview = page.locator("#wristband .wristband-preview");
  const closing = page.getByRole("tab", { name: /^Closing/ });
  const search = library.getByRole("textbox", { name: "Search available plays" });

  await expect(builderButton).toHaveAttribute("aria-pressed", "true");
  await expect(library).toBeHidden();
  await expect(closing).toHaveAttribute("aria-selected", "true");
  await libraryButton.tap();
  await expect(libraryButton).toHaveAttribute("aria-pressed", "true");
  await expect(builderButton).toHaveAttribute("aria-pressed", "false");
  await expect(library).toBeVisible();
  await expect(preview).toBeHidden();
  await search.fill("Four Verts");
  const add = library.getByRole("button", { name: "Add Four Verts to next empty cell", exact: true });
  await expect(library.locator(".wb-library-row")).toHaveCount(1);
  await expect(add).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("phone-wristband-library.png"), animations: "disabled", scale: "css" });

  await builderButton.tap();
  await expect(builderButton).toHaveAttribute("aria-pressed", "true");
  await expect(libraryButton).toHaveAttribute("aria-pressed", "false");
  await expect(library).toBeHidden();
  await expect(closing).toHaveAttribute("aria-selected", "true");
  await expect(preview.getByRole("gridcell", { name: /Closing Sweep/ })).toBeVisible();
  await libraryButton.tap();
  await expect(search).toHaveValue("Four Verts");
  await add.press("Enter");

  await expect(builderButton).toHaveAttribute("aria-pressed", "true");
  await expect(libraryButton).toHaveAttribute("aria-pressed", "false");
  await expect(library).toBeHidden();
  await expect(closing).toHaveAttribute("aria-selected", "true");
  const added = preview.getByRole("gridcell", { name: /Four Verts/ });
  await expect(added).toBeInViewport();
  await expect(added).toHaveAttribute("data-cell-idx", "1");
  await expect.poll(() => added.evaluate((cell) => {
    const rect = cell.getBoundingClientRect();
    return cell.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
  const focusedAfterAdd = await added.evaluate((cell) => cell === document.activeElement);
  await page.screenshot({ path: testInfo.outputPath("phone-wristband-builder.png"), animations: "disabled", scale: "css" });

  const savedName = "Phone library view audit";
  await page.getByTestId("save-wristband").tap();
  const save = page.getByRole("dialog", { name: "Save Wristband As", exact: true });
  await save.getByRole("textbox").fill(savedName);
  await save.getByRole("button", { name: "OK", exact: true }).tap();
  await expect(save).toBeHidden();
  const savedSlots = await page.evaluate((name) => storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])
    .find((record) => record.title === name).cards.map(({ data }) => data.flatMap((play, index) =>
      play ? [{ index, play: play.play }] : [])), savedName);
  expect(savedSlots).toEqual([
    [{ index: 0, play: "Opening Sweep" }],
    [{ index: 0, play: "Closing Sweep" }, { index: 1, play: "Four Verts" }],
  ]);
  expect(focusedAfterAdd, "Adding from Library returns keyboard focus to the new cell").toBe(true);
});

test("the phone editor lists three-column slots in numeric order and previews the selected print card", async ({ page }, testInfo) => {
  test.skip(!/phone/.test(testInfo.project.name), "The phone editor shows one column of calls.");
  await login(page, { role: "coach", username: "coach", password: "password" });
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await page.evaluate(() => {
    startClassicWristband(3);
    wristbandCards = ["A", "B"].map((letter) => {
      const data = Array.from({ length: 60 }, () => null);
      data[0] = { id: `phone-${letter}`, type: "Run", play: `Call ${letter}` };
      return { id: letter, name: `Card ${letter}`, data };
    });
    currentCardIndex = 1;
    wbNumberStyle = "letters";
    renderWristbandGrid();
  });

  const phoneNumbers = page.locator("#wristbandGrid .wb-phone-editor-num");
  await expect(phoneNumbers).toHaveCount(60);
  const values = await phoneNumbers.allTextContents();
  expect(values).toEqual(Array.from({ length: 60 }, (_, index) => `B${index + 11}`));
  await expect(page.locator("#wristbandGrid [data-cell-idx='3'] .wb-phone-editor-num")).toHaveText("B12");

  const firstCall = page.locator("#wristbandGrid [data-cell-idx='0']");
  await firstCall.tap();
  const editor = page.getByRole("dialog", { name: /Edit Cell #B11/ });
  await editor.getByRole("button", { name: /Change Play/ }).tap();
  await expect(editor.locator("#cellPlaySearch")).toBeFocused();
  await editor.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(editor).toBeHidden();
  await expect(firstCall).toContainText("Call B");

  await page.evaluate(() => openWristbandPrintPreview("classic"));
  const printGrid = page.locator("#wbPrintPreviewCanvas .wristband-grid");
  const printNumbers = printGrid.locator(".num-cell");
  await expect(printNumbers).toHaveCount(60);
  expect((await printNumbers.allTextContents()).slice(0, 6)).toEqual(["B11", "B31", "B51", "B12", "B32", "B52"]);
  expect(await printGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length)).toBe(6);
  await page.locator(".wb-print-card-choice[value='0']").check();
  // Including a second card for printing keeps the current preview selected.
  const previewCard = page.locator("#wbPrintPreviewCard");
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toHaveValue("1");
  await previewCard.selectOption("0");
  await expect(printNumbers.first()).toHaveText("A11");
});

test.describe("Wristband cell display", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(/phone/.test(testInfo.project.name), "Phones show the wristband phone editor list, not the classic grid these cell tests drive.");
    await login(page, { role: "coach", username: "coach", password: "password" });
    await dismissFirstUse(page);
    await goToTab(page, "wristband");
  });

  test("saved Player view restores three Classic columns and prints the last slot", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Uses a disposable desktop Wristband record.");
    const name = "Wristband three-column round trip";
    await page.locator('#wristband [data-action="startClassicWristband"][data-arg="3"]').click();
    await page.evaluate(() => {
      wristbandCards[0].data[0] = { ...plays[0], id: "audit-first", play: "Early Audit Call" };
      wristbandCards[0].data[59] = { ...plays[1], id: "audit-tail", play: "Late Audit Call" };
      renderWristbandGrid();
    });
    await expect(cellText(page, 59)).toContainText("Late Audit Call");

    const openAction = async (action) => {
      await page.locator('#wristband [data-action="openPageActions"]:visible').click();
      await page.locator("#pageActionsSheet").getByRole("button", { name: action }).click();
    };
    await openAction(/^Switch Format\b/);
    const confirmation = page.getByRole("dialog", { name: "Switch to Player Format?" });
    await confirmation.getByRole("button", { name: "Switch Format" }).click();
    await expect(page.locator("#wristbandGrid [data-cell-idx]")).toHaveCount(20);

    await page.getByTestId("save-wristband").click();
    const save = page.getByRole("dialog", { name: "Save Wristband As" });
    await save.getByRole("textbox").fill(name);
    await save.getByRole("button", { name: "OK", exact: true }).click();
    await expect(save).toBeHidden();

    await page.reload();
    await goToTab(page, "wristband");
    const landingLibrary = page.locator('#wristband [data-action="openSavedWristbandManager"]:visible');
    if (await landingLibrary.isVisible()) await landingLibrary.click();
    else await openAction(/^Load\b/);
    const library = page.locator("#wbSavedManagerOverlay");
    await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).click();
    await expect(library).toBeHidden();

    await openAction(/^Switch Format\b/);
    await expect(page.locator("#wristbandGrid [data-cell-idx]")).toHaveCount(60);
    await expect(cellText(page, 59)).toContainText("Late Audit Call");
    await openAction(/^Print\b/);
    await expect(page.locator("#wbPrintCardChoices")).toContainText("2 plays");
    await expect(page.locator("#wbPrintPreviewCanvas")).toContainText("Late Audit Call");
  });

  test("a single word can be hidden or have its vowels removed in one cell only", async ({ page }) => {
    await seedCard(page);
    await openCell(page, 0);

    const playGroup = page.locator("#cellWordControls .wb-word-group", { hasText: /^Play/ });
    const right = playGroup.locator(".wb-word-chip").nth(2);
    await right.click();
    await expect(right).toHaveClass(/wb-word-chip--vowels/);
    await expect(right).toHaveText("Rght");
    await expect(page.locator("#cellPopupPlayName")).toContainText("Inside Zone Rght");

    await right.click();
    await expect(right).toHaveClass(/wb-word-chip--hide/);
    await page.locator("#cellPopupApplyBtn").click();

    await expect(cellText(page, 0)).toContainText("Inside Zone");
    await expect(cellText(page, 0)).not.toContainText("Inside Zone Right");
    // The identical play in the next cell is untouched.
    await expect(cellText(page, 1)).toContainText("Inside Zone Right");

    // The rule is saved with the cell and re-opens in the same state.
    await openCell(page, 0);
    await expect(page.locator("#cellWordControls .wb-word-group", { hasText: /^Play/ })
      .locator(".wb-word-chip").nth(2)).toHaveClass(/wb-word-chip--hide/);
    await page.locator("#cellWordControls ~ button", { hasText: "Reset words" }).click();
    await page.locator("#cellPopupApplyBtn").click();
    await expect(cellText(page, 0)).toContainText("Inside Zone Right");
  });

  test("remove vowels applies to the whole cell and only that cell", async ({ page }) => {
    await seedCard(page);
    await openCell(page, 0);
    await page.locator("#cellNoVowelsAll").check();
    await page.locator("#cellPopupApplyBtn").click();
    await expect(cellText(page, 0)).toContainText("Insd Zn Rght");
    await expect(cellText(page, 1)).toContainText("Inside Zone Right");
    const saved = await page.evaluate(() => cellCustomizations["0-0"]);
    expect(saved.noVowelsAll).toBe(true);
  });

  test("text color swatches are visible, keep red shift and motion, and survive a background change", async ({ page }) => {
    await seedCard(page, { redShiftMotion: true });
    await openCell(page, 0);

    const swatches = page.locator("#textColorSwatches .color-swatch");
    expect(await swatches.count()).toBeGreaterThanOrEqual(8);
    const backgrounds = await swatches.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).backgroundColor));
    backgrounds.forEach((color) => expect(color, "every swatch shows its color").not.toBe("rgba(0, 0, 0, 0)"));

    await page.locator("#textColorSwatches .color-swatch[data-color='#2196f3']").click();
    await page.locator("#bgColorSwatches .color-swatch[data-color='#fef3c7']").click();
    await page.locator("#cellPopupApplyBtn").click();

    const colors = await page.evaluate(() => {
      const cell = document.querySelector("#wristbandGrid [data-cell-idx='0']");
      const rgb = (node) => getComputedStyle(node).color;
      return {
        cell: rgb(cell),
        play: rgb(cell.querySelector(".wristband-play-name")),
        dangers: Array.from(cell.querySelectorAll(".text-danger")).map(rgb),
        saved: cellCustomizations["0-0"],
      };
    });
    expect(colors.saved.textColor).toBe("#2196f3");
    expect(colors.cell).toBe("rgb(33, 150, 243)");
    expect(colors.play).toBe("rgb(33, 150, 243)");
    expect(colors.dangers.length).toBe(2);
    colors.dangers.forEach((color) => expect(color).not.toBe("rgb(33, 150, 243)"));
  });

  test("right-click opens the full editor and preserves manual text color when changing background", async ({ page }) => {
    await seedCard(page);
    await openCell(page, 0);
    await page.locator("#textColorSwatches .color-swatch[data-color='#2196f3']").click();
    await page.locator("#cellPopupApplyBtn").click();

    const cell = page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='0']");
    await cell.click({ button: "right" });
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
    await page.locator("#bgColorSwatches .color-swatch[data-color='#dbeafe']").click();
    await page.locator("#cellPopupApplyBtn").click();

    await expect(cell).toHaveCSS("background-color", "rgb(219, 234, 254)");
    await expect(cell).toHaveCSS("color", "rgb(33, 150, 243)");
    expect(await page.evaluate(() => cellCustomizations["0-0"])).toMatchObject({
      bgColor: "#dbeafe",
      textColor: "#2196f3",
    });
  });

  test("right-click Edit Style opens the popup and applies a cell text color", async ({ page }) => {
    await seedCard(page);
    const first = page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='0']");
    const menu = page.locator(".cs-context-menu");
    await page.locator("#cardTabs .card-tab").first().click({ button: "right" });
    await expect(menu.getByRole("button", { name: /Rename Card/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Edit Description/ })).toBeVisible();

    await first.click({ button: "right" });
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
    await page.locator("#textColorSwatches .color-swatch[data-color='#2196f3']").click();
    await page.locator("#cellPopupApplyBtn").click();
    await expect(first).toHaveCSS("color", "rgb(33, 150, 243)");
    expect(await page.evaluate(() => cellCustomizations["0-0"].textColor)).toBe("#2196f3");
  });

  test("single, double, and right click open the same cell editor", async ({ page }) => {
    await seedCard(page);
    const cell = page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='0']");

    await cell.click();
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
    await page.locator("#cellPopupApplyBtn").click();

    await cell.click({ button: "right" });
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
    await page.locator("#cellPopupApplyBtn").click();

    await cell.dblclick();
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
  });

  test("border colors round-trip through saved wristbands and print for wristband cells", async ({ page }) => {
    await seedCard(page);
    const cell = page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='0']");
    await cell.click({ button: "right" });
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
    await page.locator("#borderColorSwatches .color-swatch[data-color='#dc3545']").click();
    await page.locator("#cellPopupApplyBtn").click();

    await expect(cell).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
    await expect(cell).toHaveCSS("border-top-width", "2px");
    expect(await page.evaluate(() => cellCustomizations["0-0"].borderColor)).toBe("#dc3545");

    const printedStyle = await page.evaluate(() => {
      window.print = () => {};
      _executeClassicWristbandPrint([0], "one-per-page");
      return document.querySelector("#wristbandPrintCards .wristband-cell.filled")?.getAttribute("style");
    });
    expect(printedStyle).toContain("border:2px solid #dc3545");

    const savedRecord = await page.evaluate(() => buildWristbandSaveRecord("Border Test"));
    expect(savedRecord.cellStyles["0-0"].borderColor).toBe("#dc3545");
    const restoredBorder = await page.evaluate((record) => {
      hydrateWristbandState(record);
      return cellCustomizations["0-0"].borderColor;
    }, savedRecord);
    expect(restoredBorder).toBe("#dc3545");
    await expect(cell).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  });

  test("copy and paste remain available in the unified cell editor", async ({ page }) => {
    await seedCard(page);
    const first = page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='0']");
    const second = page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='1']");

    await first.click();
    await page.locator("#borderColorSwatches .color-swatch[data-color='#dc3545']").click();
    await page.locator("#cellPopupCopyBtn").click();
    await expect(page.locator("#cellPopupOverlay")).toBeHidden();

    await second.click({ button: "right" });
    await expect(page.locator("#cellPopupPasteBtn")).toBeEnabled();
    await page.locator("#cellPopupPasteBtn").click();
    await expect(second).toContainText("Inside Zone Right");
    expect(await page.evaluate(() => cellCustomizations["0-1"].borderColor)).toBe("#dc3545");
  });

  test("a chosen text color is not forced back to black when printing", async ({ page }) => {
    await seedCard(page);
    await openCell(page, 0);
    await page.locator("#textColorSwatches .color-swatch[data-color='#2196f3']").click();
    await page.locator("#cellPopupApplyBtn").click();
    const printed = await page.evaluate(() => {
      const cell = document.querySelector("#wristbandGrid [data-cell-idx='0']");
      const sheet = document.createElement("div");
      sheet.className = "wristband-print";
      const clone = cell.cloneNode(true);
      sheet.appendChild(clone);
      document.body.appendChild(sheet);
      document.body.dataset.printMode = "wristband";
      return clone.getAttribute("style");
    });
    expect(printed).toContain("color:#2196f3");
    await page.emulateMedia({ media: "print" });
    const color = await page.evaluate(() => getComputedStyle(document.querySelector(".wristband-print .wristband-cell")).color);
    expect(color).toBe("rgb(33, 150, 243)");
  });

  test("a 3-column wristband holds 60 plays, numbers them, saves, and prints on wide stock", async ({ page }) => {
    await page.evaluate(() => {
      wristbandType = "";
      wbPlayerCardMode = false;
      wbClassicColumns = 2;
      wristbandCards = [{ id: "c3", name: "Three", data: Array.from({ length: CELLS_PER_CARD }, () => null) }];
      cellCustomizations = {};
      currentCardIndex = 0;
      showWbTypeChoice();
    });
    await expect(page.locator("#wbTypeChoice [data-arg='3']")).toBeVisible();
    await page.locator("#wbTypeChoice [data-arg='3']").click();

    const cells = page.locator("#wristbandGrid [data-drag='wbCell']");
    await expect(cells).toHaveCount(60);
    const numbers = page.locator("#wristbandGrid .num-cell");
    await expect(numbers).toHaveCount(60);
    const screenNumbers = await numbers.allTextContents();
    expect(screenNumbers.slice(0, 6)).toEqual(["11", "31", "51", "12", "32", "52"]);
    expect(screenNumbers.slice(-3)).toEqual(["30", "50", "70"]);
    await expect(page.locator("#wbModeBadge")).toContainText("60 plays/card");
    const gridColumns = await page.evaluate(() => getComputedStyle(document.getElementById("wristbandGrid")).gridTemplateColumns.split(" ").length);
    expect(gridColumns).toBe(6);

    await page.evaluate(() => {
      plays = [
        { id: "t3-first", type: "Run", play: "First Added" },
        { id: "t3-second", type: "Pass", play: "Second Added" },
        { id: "t3-third", type: "Run", play: "Third Added" },
      ];
      addPlayToNextEmpty(0);
      addPlayToNextEmpty(1);
      addPlayToNextEmpty(2);
    });
    await expect(cellText(page, 0)).toContainText("First Added");
    await expect(cellText(page, 3)).toContainText("Second Added");
    await expect(cellText(page, 6)).toContainText("Third Added");
    for (const [index, number] of [[0, 11], [3, 12], [6, 13]]) {
      await expect(page.locator(`#wristbandGrid [data-cell-idx='${index}']`)).toHaveAttribute("aria-label", new RegExp(`Wristband number ${number},`));
    }

    // The play editor keeps each slot's physical position.
    await page.evaluate(() => {
      wristbandCards[0].data[2] = { id: "t3-a", type: "Run", personnel: "11", formation: "Trips", play: "Third Column" };
      wristbandCards[0].data[59] = { id: "t3-b", type: "Pass", personnel: "10", formation: "Doubles", play: "Last Slot" };
      renderWristbandGrid();
    });
    await expect(page.locator("#wristbandGrid [data-cell-idx='2'] .cell-play-text")).toContainText("Third Column");
    await expect(page.locator("#wristbandGrid [data-cell-idx='2']")).toHaveAttribute("aria-label", /Wristband number 51,/);
    await expect(page.locator("#wristbandGrid [data-cell-idx='59'] .cell-play-text")).toContainText("Last Slot");

    // Arrow keys move by a full row (3 cells).
    await page.locator("#wristbandGrid [data-cell-idx='2']").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#wristbandGrid [data-cell-idx='5']")).toBeFocused();

    // The layout is part of the saved record and survives a reload of the state.
    const roundTrip = await page.evaluate(() => {
      const record = buildWristbandSaveRecord("Three Column Test");
      wbClassicColumns = 2;
      hydrateWristbandState(JSON.parse(JSON.stringify(record)));
      startClassicWristband();
      return {
        saved: record.wristbandColumns,
        restored: wbClassicColumns,
        length: wristbandCards[0].data.length,
        last: wristbandCards[0].data[59]?.play,
      };
    });
    expect(roundTrip).toEqual({ saved: 3, restored: 3, length: 60, last: "Last Slot" });
    await expect(page.locator("#wristbandGrid [data-drag='wbCell']")).toHaveCount(60);

    // An older 40-slot record opens as 2 columns; the same card can grow to 3 without losing plays.
    const legacy = await page.evaluate(() => {
      const data = Array.from({ length: 40 }, () => null);
      data[39] = { id: "old", type: "Run", play: "Old Last" };
      hydrateWristbandState({ wristbandType: "classic", cards: [{ name: "Old", data }] });
      const twoColumns = wbClassicColumns;
      startClassicWristband(3);
      return { twoColumns, threeColumns: wbClassicColumns, length: wristbandCards[0].data.length, last: wristbandCards[0].data[39]?.play };
    });
    expect(legacy).toEqual({ twoColumns: 2, threeColumns: 3, length: 60, last: "Old Last" });

    // Printing uses three paired columns on the wide card profile.
    await page.evaluate(() => {
      hydrateWristbandState(buildWristbandSaveRecord("again"));
      wbClassicColumns = 3;
      startClassicWristband(3);
      wristbandCards[0].data[59] = { id: "t3-b", type: "Pass", play: "Last Slot" };
      window.print = () => {};
      _executeClassicWristbandPrint([0], "one-per-page", "wide");
    });
    const printed = await page.evaluate(() => {
      const container = document.getElementById("wristbandPrintCards");
      return {
        numbers: [...container.querySelectorAll(".wristband-cell.num-cell")].map((cell) => cell.textContent),
        threeColumn: Boolean(container.querySelector(".wristband-grid.wb-columns-3")),
      };
    });
    expect(printed).toEqual({ numbers: screenNumbers, threeColumn: true });

    // The 6 x 4 index card prints three columns on letter (two per sheet) or straight on card stock.
    const indexProfiles = await page.evaluate(() => {
      window.print = () => {};
      const result = {};
      for (const id of ["indexCard", "indexCardDirect"]) {
        _executeClassicWristbandPrint([0], "sheet", id);
        const container = document.getElementById("wristbandPrintCards");
        result[id] = {
          cells: container.querySelectorAll(".wristband-cell.num-cell").length,
          threeColumn: Boolean(container.querySelector(".wristband-grid.wb-columns-3")),
        };
      }
      const profile = _getWbPrintProfile("indexCardDirect");
      return { result, size: `${profile.width}x${profile.height}`, page: profile.page };
    });
    expect(indexProfiles.result).toEqual({
      indexCard: { cells: 60, threeColumn: true },
      indexCardDirect: { cells: 60, threeColumn: true },
    });
    expect(indexProfiles.size).toBe("6inx4in");
    expect(indexProfiles.page).toEqual({ width: "6in", height: "4in" });
  });

  test("Classic direct stock fills a 6-by-4-inch print layout without app chrome", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires local desktop printing.");
    await seedCard(page);
    await page.evaluate(() => openWristbandPrintPreview("classic"));
    await page.locator("#wbPrintSizeMode").selectOption("indexCardDirect");
    await expect(page.locator("#wbPrintPreviewSummary")).toContainText("6 x 4 in");
    await page.evaluate(() => {
      const schedule = window.setTimeout;
      window.setTimeout = () => 0;
      try {
        executeWristbandPrintPreview();
      } finally {
        window.setTimeout = schedule;
      }
    });

    await page.emulateMedia({ media: "print" });
    const print = page.locator("#wristbandPrint");
    await expect(page.locator("body")).toHaveCSS("width", "576px");
    await expect(print).toHaveCSS("width", "576px");
    await expect(print.locator(".wristband-card")).toHaveCSS("height", "384px");
    await expect(print.locator(".wristband-card")).toContainText("Inside Zone Right");
    await expect(page.locator("#mainApp")).toHaveCSS("display", "none");
  });

  test("merged cells preserve vertical numbering and their horizontal span in print", async ({ page }) => {
    await page.evaluate(() => {
      startClassicWristband(3);
      const data = Array.from({ length: 60 }, () => null);
      data[0] = { id: "span-first", type: "Run", play: "Merged Call" };
      data[2] = { id: "span-third", type: "Pass", play: "Third Column Call" };
      wristbandCards = [{ id: "span", name: "Merged", data }];
      currentCardIndex = 0;
      cellCustomizations = {};
      renderWristbandGrid();
      mergeWristbandCell(0, 0);
    });

    const liveNumbers = page.locator("#wristbandGrid .num-cell");
    await expect(liveNumbers).toHaveCount(59);
    const screenNumbers = await liveNumbers.allTextContents();
    expect(screenNumbers.slice(0, 5)).toEqual(["11", "50", "12", "31", "51"]);
    await expect(page.locator("#wristbandGrid [data-cell-idx='1']")).toHaveCount(0);

    const printed = await page.evaluate(() => {
      window.print = () => {};
      _executeClassicWristbandPrint([0], "one-per-page", "wide");
      const numbers = [...document.querySelectorAll("#wristbandPrintCards .num-cell")];
      const merged = numbers[0].nextElementSibling;
      return {
        numbers: numbers.map((cell) => cell.textContent),
        call: merged.textContent,
        span: merged.style.gridColumn,
      };
    });
    expect(printed.numbers).toEqual(screenNumbers);
    expect(printed.call).toContain("Merged Call");
    expect(printed.span).toMatch(/^span 3\b/);
  });

  test("each column can have its own color, rows alternate within a column, and it prints and saves", async ({ page }) => {
    await page.evaluate(() => {
      const data = Array.from({ length: 60 }, (_, i) => ({ id: `col-${i}`, type: "Pass", play: `Play ${i}` }));
      wristbandCards = [{ id: "col-card", name: "Columns", data }];
      currentCardIndex = 0;
      cellCustomizations = {};
      startClassicWristband(3);
      wristbandCards[0].data = data;
      renderWristbandGrid();
    });
    // The picker follows the card's column count and drives the card through the real input.
    // The picker lives in the collapsed appearance settings, so drive its input through the DOM.
    await expect(page.locator("#wbColumnColors .wb-column-color-input:not([hidden])")).toHaveCount(3);
    await page.evaluate(() => {
      const input = document.querySelector('#wbColumnColors [data-arg="1"]');
      input.value = "#cce5ff";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const shades = await page.evaluate(() => {
      const bg = (index) => document.querySelector(`#wristbandGrid [data-drag='wbCell'][data-cell-idx='${index}']`).style.background;
      return { saved: wristbandCards[0].columnColors, col0: bg(0), col1Row0: bg(1), col1Row1: bg(4), col2: bg(2) };
    });
    expect(shades.saved).toEqual(["", "#cce5ff", ""]);
    expect(shades.col0).toBe("");
    expect(shades.col2).toBe("");
    expect(shades.col1Row0).not.toBe("");
    expect(shades.col1Row1).not.toBe("");
    expect(shades.col1Row1, "alternate rows are offset from each other").not.toBe(shades.col1Row0);

    await page.evaluate(() => applyWristbandColumnTint());
    const tinted = await page.evaluate(() => {
      window.print = () => {};
      const record = buildWristbandSaveRecord("tinted");
      _executeClassicWristbandPrint([0], "one-per-page", "indexCard");
      const cells = [...document.querySelectorAll("#wristbandPrintCards .wristband-cell:not(.num-cell)")];
      return {
        saved: record.cards[0].columnColors,
        printed: [0, 1, 2].map((c) => new Set(cells.filter((_, i) => i % 3 === c).map((el) => el.style.background)).size),
        distinctColumns: new Set([0, 1, 2].map((c) => cells[c].style.background)).size,
      };
    });
    expect(tinted.saved).toEqual(["#dbeafe", "#dcfce7", "#fef3c7"]);
    expect(tinted.distinctColumns).toBe(3);
    expect(tinted.printed).toEqual([2, 2, 2]);

    await page.evaluate(() => clearWristbandColumnColors());
    expect(await page.evaluate(() => wristbandCards[0].columnColors)).toBeUndefined();
  });

  test("cards are lettered A11, B11... when there are several, or numbered continuously", async ({ page }) => {
    const numbers = () => page.evaluate(() => {
      const cells = [...document.querySelectorAll("#wristbandGrid .num-cell")];
      return {
        first: cells[0].textContent.trim(),
        last: cells.at(-1).textContent.trim(),
        firstRows: cells.slice(0, 6).map((cell) => cell.textContent.trim()),
        overflow: Math.max(...cells.map((cell) => cell.scrollWidth - cell.clientWidth)),
      };
    });
    await page.evaluate(() => {
      const card = (id) => ({ id, name: id, data: Array.from({ length: 60 }, (_, i) => ({ id: `${id}-${i}`, type: "Pass", play: `Play ${i}` })) });
      wristbandCards = [card("a"), card("b"), card("c")];
      currentCardIndex = 1;
      cellCustomizations = {};
      showWbTypeChoice();
      startClassicWristband(3);
      wristbandCards = [card("a"), card("b"), card("c")];
      currentCardIndex = 1;
      renderWristbandGrid();
    });
    // A new wristband letters its cards and restarts each one at 11.
    expect(await page.evaluate(() => wbNumberStyle)).toBe("letters");
    const lettered = await numbers();
    expect(lettered).toMatchObject({
      first: "B11",
      last: "B70",
      firstRows: ["B11", "B31", "B51", "B12", "B32", "B52"],
    });
    expect(lettered.overflow, "a lettered number fits the narrow column").toBeLessThanOrEqual(0);

    await page.evaluate(() => setWristbandNumberStyle("continuous"));
    expect(await numbers()).toMatchObject({ first: "71", last: "130" });

    await page.evaluate(() => { setWristbandNumberStyle("letters"); wristbandCards = [wristbandCards[0]]; currentCardIndex = 0; renderWristbandGrid(); });
    expect(await numbers(), "a single card never needs a letter").toMatchObject({ first: "11", last: "70" });

    const saved = await page.evaluate(() => {
      const record = buildWristbandSaveRecord("lettered");
      const three = { ...record, cards: [record.cards[0], record.cards[0], record.cards[0]] };
      const legacy = { ...three };
      delete legacy.numberStyle;
      return {
        style: record.numberStyle,
        lettered: getWristbandRecordCellNumber(three, 2, 0),
        legacy: getWristbandRecordCellNumber(legacy, 2, 0),
      };
    });
    expect(saved.style).toBe("letters");
    expect(saved.lettered).toBe("C11");
    expect(saved.legacy, "wristbands saved before lettering keep their continuous numbers").toBe(131);
  });

  test("a loaded call sheet and game plan renumber when the saved wristband is renumbered", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const mk = (i) => ({ id: `rn-${i}`, type: "Pass", personnel: "11", formation: "Trips", play: `Renumber ${i}` });
      const target = mk(1);
      const filler = Array.from({ length: 60 }, (_, i) => (i === 0 ? mk(0) : null));
      const second = Array.from({ length: 60 }, (_, i) => (i === 1 ? target : null));
      const record = {
        id: 4242, title: "Renumber", wristbandType: "classic", wristbandColumns: 3, numberStyle: "continuous",
        cards: [{ name: "A", data: filler }, { name: "B", data: second }],
      };
      plays = [mk(0), target];
      await storageManager.setPlaybook(plays);
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [record]);
      callSheetSettings.loadedWristbandId = "4242";
      callSheetSettings.loadedWristbandName = "Renumber";
      const cached = { ...target, wristbandNumber: 72 };
      callSheet["1st-down"] = { left: [cached], right: [] };
      saveCallSheetSettings();
      saveCallSheet();
      _gpUpdateBoard((board) => {
        board.loadedWristband = { id: 4242, name: "Renumber", plays: [cached] };
      });
      initCallSheet();
      initGamePlan();
      const reopened = {
        callSheet: callSheet["1st-down"].left[0].wristbandNumber,
        gamePlan: _gpLoadBoards()[_gpActiveOpponentKey()].loadedWristband.plays.find((p) => p.id === "rn-1").wristbandNumber,
      };
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{ ...record, numberStyle: "letters" }]);
      document.dispatchEvent(new CustomEvent("wristband-record-saved", { detail: { id: 4242 } }));
      await new Promise((resolve) => setTimeout(resolve, 900));
      return {
        reopened,
        callSheet: callSheet["1st-down"].left[0].wristbandNumber,
        gamePlan: _gpLoadBoards()[_gpActiveOpponentKey()].loadedWristband.plays.find((p) => p.id === "rn-1").wristbandNumber,
        ignored: (() => { document.dispatchEvent(new CustomEvent("wristband-record-saved", { detail: { id: 1 } })); return true; })(),
      };
    });
    expect(result.reopened).toEqual({ callSheet: 91, gamePlan: 91 });
    expect(result.callSheet).toBe("B31");
    expect(result.gamePlan).toBe("B31");
  });

  test("text size can be reduced on the card, in print, and is saved with the wristband", async ({ page }) => {
    await page.emulateMedia({ media: "print" });
    const result = await page.evaluate(() => {
      const data = Array.from({ length: 60 }, (_, i) => ({ id: `fs-${i}`, type: "Pass", play: `Play ${i}` }));
      wristbandCards = [{ id: "fs", name: "Size", data }];
      currentCardIndex = 0;
      cellCustomizations = {};
      startClassicWristband(3);
      wristbandCards[0].data = data;
      renderWristbandGrid();
      const px = (selector, root = document) => parseFloat(getComputedStyle(root.querySelector(selector)).fontSize);
      const before = { screen: px("#wristbandGrid .cell-play"), };
      setWristbandFontAdjust("-1");
      const after = { screen: px("#wristbandGrid .cell-play"), select: document.getElementById("wbFontAdjustSelect").value };
      window.print = () => {};
      _executeClassicWristbandPrint([0], "one-per-page", "indexCard");
      const printed = px("#wristbandPrintCards .wristband-cell:not(.num-cell)");
      const record = buildWristbandSaveRecord("sized");
      const legacy = { ...record }; delete legacy.fontAdjust;
      hydrateWristbandState(legacy);
      const afterLegacy = wbFontAdjust;
      hydrateWristbandState(record);
      return { before, after, printed, saved: record.fontAdjust, afterLegacy, restored: wbFontAdjust, invalid: normalizeWristbandFontAdjust("9") };
    });
    // −1pt is about 1.33px smaller on screen; the printed index card is 7pt − 1pt = 6pt = 8px.
    expect(result.before.screen - result.after.screen).toBeCloseTo(1.33, 1);
    expect(result.after.select).toBe("-1");
    expect(result.printed).toBeCloseTo(8, 1);
    expect(result.saved).toBe(-1);
    expect(result.afterLegacy, "wristbands saved before this setting keep the default size").toBe(0);
    expect(result.restored).toBe(-1);
    expect(result.invalid).toBe(0);
  });

  test("text size is also available in Display Options and the print preview, and they stay in sync", async ({ page }) => {
    await page.evaluate(() => {
      const data = Array.from({ length: 40 }, (_, i) => ({ id: `ps-${i}`, type: "Pass", play: `Play ${i}` }));
      wristbandCards = [{ id: "ps", name: "Size", data }];
      currentCardIndex = 0;
      cellCustomizations = {};
      startClassicWristband(2);
      wristbandCards[0].data = data;
      renderWristbandGrid();
      openWristbandPrintPreview("classic");
    });
    const overlay = page.locator("#wbPrintPreviewOverlay");
    await expect(overlay).toBeVisible();
    await expect(page.locator("#wbPrintFontAdjustField")).toBeVisible();
    await page.locator("#wbPrintFontAdjustSelect").selectOption("-1.5");
    const synced = await page.evaluate(() => ({
      values: [...document.querySelectorAll(".wb-font-adjust-select")].map((select) => select.value),
      state: wbFontAdjust,
      previewFont: parseFloat(getComputedStyle(document.querySelector("#wbPrintPreviewCanvas .cell-play")).fontSize),
    }));
    expect(synced.state).toBe(-1.5);
    expect(synced.values).toHaveLength(3);
    expect(new Set(synced.values)).toEqual(new Set(["-1.5"]));
    expect(synced.previewFont, "the preview is rebuilt at the smaller size").toBeLessThan(8);
    expect(await page.locator("#wbDisplayFontAdjustSelect").inputValue()).toBe("-1.5");
  });

  test("formation tags can be shortened alone and a leading number can join the formation", async ({ page }) => {
    const result = await page.evaluate(() => {
      const play = { id: "jn-1", type: "Pass", personnel: "11", formation: "2 Leo", formTag1: "Wide", formTag2: "Tight", play: "Gallop" };
      const text = (options, custom = {}) => {
        const el = document.createElement("div");
        el.innerHTML = renderWristbandCellCall(play, custom, { showEmoji: false, ...options });
        return el.textContent.replace(/\s+/g, " ").trim();
      };
      const ordered = { componentOrder: ["formation", "form-tag-1", "form-tag-2", "play"] };
      applyWristbandDisplaySettings({ joinLeadingNumber: true, componentNoVowels: ["form-tag-1", "form-tag-2"] });
      const fromControls = getWristbandDisplayOptions();
      applyWristbandDisplaySettings({});
      return {
        plain: text({}),
        joined: text({ joinLeadingNumber: true }),
        tagsOnly: text({ componentNoVowels: ["form-tag-1", "form-tag-2"] }),
        formationOnly: text({ componentNoVowels: ["formation"] }),
        joinedOrdered: text({ joinLeadingNumber: true }, ordered),
        tagsOrdered: text({ componentNoVowels: ["form-tag-1", "form-tag-2"] }, ordered),
        noNumber: (() => { const el = document.createElement("div"); el.innerHTML = renderWristbandCellCall({ ...play, formation: "Leo 2" }, {}, { joinLeadingNumber: true }); return el.textContent.replace(/\s+/g, " ").trim(); })(),
        controls: { join: fromControls.joinLeadingNumber, components: fromControls.componentNoVowels },
        presetClears: (() => { applyWbDisplayPreset("minimal"); return getWristbandDisplayOptions().joinLeadingNumber; })(),
      };
    });
    expect(result.plain).toContain("2 Leo Wide Tight");
    expect(result.joined).toContain("2Leo Wide Tight");
    expect(result.tagsOnly, "only the tags lose their vowels").toMatch(/2 Leo Wd Tght/);
    expect(result.formationOnly, "shortening the formation leaves its tags alone").toMatch(/Wide Tight/);
    expect(result.joinedOrdered).toContain("2Leo Wide Tight");
    expect(result.tagsOrdered).toMatch(/Leo Wd Tght/);
    expect(result.noNumber, "a number that is not at the start is left alone").toContain("Leo 2");
    expect(result.controls.join).toBe(true);
    expect(result.controls.components).toEqual(["form-tag-1", "form-tag-2"]);
    expect(result.presetClears).toBe(false);
  });

  test("opposite and same-as buttons on a cell place the chosen play in the next empty cell", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium-desktop", "The hover buttons are a fine-pointer affordance; touch uses the cell menu.");
    await page.evaluate(async () => {
      plays = [
        { id: "wr-rip", type: "Run", personnel: "11", formation: "Rip", play: "Inside Zone Rt" },
        { id: "wr-liz", type: "Run", personnel: "11", formation: "Liz", play: "Inside Zone Lt" },
        { id: "wr-deuce", type: "Run", personnel: "11", formation: "Deuce Hag", play: "Inside Zone Rt" },
      ].map((play) => ({ ...play }));
      if (!await storageManager.setPlaybook(plays)) throw new Error("fixture not saved");
      const data = Array.from({ length: CELLS_PER_CARD }, () => null);
      data[0] = plays[0];
      wristbandCards = [{ id: "rel-card", name: "Relations", data }];
      currentCardIndex = 0;
      cellCustomizations = {};
      startClassicWristband(2);
    });
    const first = page.locator("#wristbandGrid [data-cell-idx='0']");
    await first.hover();
    const opposite = first.locator('[data-action="wbRelateOpposite"]');
    await expect(opposite).toBeVisible();
    await expect(first.locator('[data-action="wbRelateSameAs"]')).toBeVisible();

    await opposite.click();
    // The buttons act on their own; they never open the cell editor.
    await expect(page.locator("#cellPopupOverlay")).toBeHidden();
    const picker = page.locator("#playRelationPickerOverlay");
    await expect(picker).toBeVisible();
    await expect(page.locator("#playRelationSearch")).toHaveValue("Liz Inside Zone Lt");
    await page.locator(".pb-rel-result").first().click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator("#wristbandGrid [data-cell-idx='1'] .cell-play-text")).toContainText("Liz");
    const linked = await page.evaluate(() => getPlayRelations(plays.find((play) => play.id === "wr-rip")).opposite?.id);
    expect(linked).toBe("wr-liz");

    await first.hover();
    await first.locator('[data-action="wbRelateSameAs"]').click();
    await expect(picker).toBeVisible();
    await page.locator("#playRelationSearch").fill("deuce");
    await page.locator(".pb-rel-result").first().click();
    await expect(page.locator("#wristbandGrid [data-cell-idx='2'] .cell-play-text")).toContainText("Deuce Hag");
  });

  test("the cell editor offers opposite and same-as without any hover", async ({ page }) => {
    await page.evaluate(async () => {
      plays = [
        { id: "po-rip", type: "Run", personnel: "11", formation: "Rip", play: "Inside Zone Rt" },
        { id: "po-liz", type: "Run", personnel: "11", formation: "Liz", play: "Inside Zone Lt" },
      ].map((play) => ({ ...play }));
      if (!await storageManager.setPlaybook(plays)) throw new Error("fixture not saved");
      const data = Array.from({ length: CELLS_PER_CARD }, () => null);
      data[0] = plays[0];
      wristbandCards = [{ id: "po-card", name: "Popup", data }];
      currentCardIndex = 0;
      cellCustomizations = {};
      startClassicWristband(2);
    });
    await page.locator("#wristbandGrid [data-drag='wbCell'][data-cell-idx='0']").click();
    await expect(page.locator("#cellPopupOverlay")).toBeVisible();
    await page.locator('#cellPopupOverlay [data-action="wbRelateFromPopup"][data-arg="opposite"]').click();
    const picker = page.locator("#playRelationPickerOverlay");
    await expect(picker).toBeVisible();
    await page.locator(".pb-rel-result").first().click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator("#wristbandGrid [data-cell-idx='1'] .cell-play-text")).toContainText("Liz");
  });

  test("select all in the play library adds every selected play, continuing on new cards", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium-desktop", "Library bulk selection is covered on desktop; touch targets are covered by the tablet specs.");
    await page.evaluate(async () => {
      plays = Array.from({ length: 70 }, (_, i) => ({
        id: `bulk-${i}`, type: i % 2 ? "Pass" : "Run", personnel: "11",
        formation: i < 5 ? "Special" : "Trips", play: `Bulk Play ${String(i).padStart(2, "0")}`,
      }));
      if (!await storageManager.setPlaybook(plays)) throw new Error("fixture not saved");
      wristbandCards = [{ id: "bulk-card", name: "Card 1", data: Array.from({ length: CELLS_PER_CARD }, () => null) }];
      cellCustomizations = {};
      currentCardIndex = 0;
      wbPreventDuplicates = true;
      startClassicWristband(2);
      resetWristbandLibraryLimit();
      renderWristbandPlays();
    });
    await expect(page.locator("#wbAvailablePlays .wb-library-row")).toHaveCount(60);

    await page.locator("#wbLibrarySelectToggle").click();
    const selectAll = page.locator("#wbSelectAllBtn");
    await expect(selectAll).toHaveText("Select all 70");
    await expect(page.locator("#wbAddSelectedBtn")).toBeDisabled();

    // A narrowed search selects only the matches (5 "Special" plays), including unloaded ones.
    await page.locator("#wbSearchPlay").fill("Special");
    await expect(selectAll).toHaveText("Select all 5");
    await selectAll.click();
    await expect(page.locator("#wbAddSelectedBtn")).toHaveText("Add selected (5)");
    await expect(selectAll).toHaveText("Deselect all");
    await selectAll.click();
    await expect(page.locator("#wbAddSelectedBtn")).toHaveText("Add selected (0)");

    await page.locator("#wbSearchPlay").fill("");
    await expect(selectAll).toHaveText("Select all 70");
    await selectAll.click();
    await expect(page.locator("#wbAddSelectedBtn")).toHaveText("Add selected (70)");
    // Clicking a row deselects it.
    await page.locator("#wbAvailablePlays .wb-library-row").first().click();
    await expect(page.locator("#wbAddSelectedBtn")).toHaveText("Add selected (69)");
    await page.locator("#wbAvailablePlays .wb-library-row").first().click();
    await expect(page.locator("#wbAddSelectedBtn")).toHaveText("Add selected (70)");

    await page.locator("#wbAddSelectedBtn").click();
    await page.locator(".custom-modal-btn", { hasText: "Fill this card, continue on new cards" }).click();

    const result = await page.evaluate(() => ({
      cards: wristbandCards.map((card) => card.data.filter(Boolean).length),
      first: wristbandCards[0].data[0].play,
      last: wristbandCards[1].data[29].play,
      selected: wbLibrarySelected.size,
    }));
    expect(result).toEqual({ cards: [40, 30], first: "Bulk Play 00", last: "Bulk Play 69", selected: 0 });

    // Everything is now on a card: select all again and nothing is added twice.
    await page.locator("#wbSelectAllBtn").click();
    await page.locator("#wbAddSelectedBtn").click();
    await expect(page.locator(".toast, #toast, [role='status']").filter({ hasText: /already on a wristband card/i }).first()).toBeVisible();
    const afterRepeat = await page.evaluate(() => wristbandCards.map((card) => card.data.filter(Boolean).length));
    expect(afterRepeat).toEqual([40, 30]);
  });
});
