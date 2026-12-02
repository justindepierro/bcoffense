const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
});

test("wristband component formatting applies independently on screen and in print", async ({ page }) => {
  await goToTab(page, "wristband");
  await page.evaluate(() => {
    const play = {
      id: "format-play", type: "Run", personnel: "11", formation: "Ace",
      formTag1: "Under", shift: "Shift", motion: "Orbit", play: "Power",
    };
    const data = Array(CELLS_PER_CARD).fill(null);
    data[0] = play;
    data[1] = play;
    wristbandCards = [{ id: "format-card", name: "Format", data }];
    currentCardIndex = 0;
    cellCustomizations = { "0-0": { componentNoVowels: ["shift"] } };
    document.getElementById("wbNoVowelsFormation").checked = true;
    document.getElementById("wbUnderEmoji").checked = true;
    startClassicWristband();
  });
  const first = page.locator("#wristbandGrid [data-cell-idx='0'] .cell-play-text");
  const second = page.locator("#wristbandGrid [data-cell-idx='1'] .cell-play-text");
  await expect(first).toContainText("🍑");
  await expect(first).toContainText("Ac");
  await expect(first).toContainText("Shft");
  await expect(second).toContainText("Shift");
  await expect(second).not.toContainText("Shft");

  const printed = await page.evaluate(() => {
    window.print = () => {};
    _executeClassicWristbandPrint([0], "one-per-page");
    return Array.from(document.querySelectorAll("#wristbandPrintCards .wristband-cell.filled .cell-play"))
      .slice(0, 2).map((cell) => cell.textContent);
  });
  expect(printed[0]).toContain("🍑");
  expect(printed[0]).toContain("Shft");
  expect(printed[1]).toContain("Shift");
  expect(printed[1]).not.toContain("Shft");
});

test("wristband variant, line-call and bulk ordering retain cell choices", async ({ page }) => {
  await goToTab(page, "wristband");
  const result = await page.evaluate(async () => {
    const play = {
      id: "variant-play", personnel: "11", formation: "Trips", play: "Power",
      lineCall: "Slide", personnelVariants: [
        { id: "alt", personnel: "10", overrides: { formation: "Doubles" } },
      ],
    };
    plays = [play];
    invalidatePlaybookRuntimeIndex();
    const data = Array(CELLS_PER_CARD).fill(null);
    data[0] = play;
    wristbandCards = [{ id: "format-card", name: "Format", data }];
    currentCardIndex = 0;
    cellCustomizations = { "0-0": { componentNoVowels: ["shift", "line-call", "write-in"], customWriteIn: "Alert" } };
    startClassicWristband();
    const variant = renderWristbandCellCall(play, { personnelVariantId: "alt" }, {});
    const lineOnly = renderWristbandCellCall(play, cellCustomizations["0-0"], { lineCallOnly: true, forceUppercase: true });
    const writeIn = renderWristbandCellWriteIn(cellCustomizations["0-0"]);
    const reorderedCustom = {
      componentOrder: ["play"], componentNoVowels: ["pre-shift", "write-in"],
      preShift: "Shift", customWriteIn: "Alert", formationTags: ["<img src=x>"],
    };
    const reordered = renderWristbandCellCall(play, reorderedCustom, { forceUppercase: true });
    const standalone = renderWristbandCellWriteIn(reorderedCustom);
    const emptyWriteIn = renderWristbandCellWriteIn(reorderedCustom, { forceStandalone: true });
    const lineOnlyWriteIn = renderWristbandCellWriteIn(reorderedCustom, { displayOptions: { lineCallOnly: true } });
    const legacyUnder = renderWristbandCellCall(
      { formation: "Trips", formTag1: "Wide", formTag2: "Under", play: "Power" },
      { formationTags: ["Custom"] },
      { underEmoji: true, componentNoVowels: ["form-tag-2"] },
    );
    pendingComponentOrder = ["formation", "play"];
    window.showConfirm = async () => true;
    await applyWbComponentOrderToAll();
    return { variant, lineOnly, writeIn, reordered, standalone, emptyWriteIn, lineOnlyWriteIn, legacyUnder, after: cellCustomizations["0-0"].componentNoVowels };
  });
  expect(result.variant).toContain("Doubles");
  expect(result.variant).not.toContain("Trips");
  expect(result.lineOnly).toContain("SLD");
  expect(result.writeIn).toContain("Alrt");
  expect(result.reordered).toContain("(SHFT)");
  expect(result.reordered).toContain("ALRT");
  expect(result.reordered).toContain("&lt;IMG SRC=X&gt;");
  expect(result.reordered).not.toContain("<img");
  expect(result.standalone).toBe("");
  expect(result.emptyWriteIn).toContain("Alrt");
  expect(result.lineOnlyWriteIn).toContain("Alrt");
  expect(result.legacyUnder).toContain("🍑");
  expect(result.legacyUnder).toContain("(Custom)");
  expect(result.after).toEqual(["shift", "line-call", "write-in"]);
});

test("script print uses each period's protection and display formatting", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [
      { id: "p1", isSeparator: true, label: "Hidden", hideProtection: true },
      { id: "s1", formation: "Trips", shift: "Shift", motion: "Orbit", protection: "Slide", play: "Power" },
      { id: "p2", isSeparator: true, label: "Shown", hideProtection: false },
      { id: "s2", formation: "Trips", shift: "Shift", motion: "Orbit", protection: "Slide", play: "Power" },
    ];
    for (const id of ["scriptBoldShifts", "scriptRedShifts", "scriptItalicMotions"]) {
      document.getElementById(id).checked = true;
      document.getElementById(id).dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  const rows = page.locator("#scriptPlays .script-item:not(.period-header) .full-call");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).not.toContainText("Slide");
  await expect(rows.nth(1)).toContainText("Slide");
  await expect(rows.nth(0).locator(".text-danger b")).toHaveText("Shift");
  await expect(rows.nth(0).locator("i")).toHaveText("Orbit");

  const printed = await page.evaluate(() => {
    const table = document.createElement("table");
    table.innerHTML = buildScriptPrintBodyMarkup(script, getScriptDisplayOptions());
    return Array.from(table.querySelectorAll(".script-print-play-row .script-table-cell--call"))
      .map((cell) => ({ text: cell.textContent, boldRed: Boolean(cell.querySelector(".text-danger b")), italic: Boolean(cell.querySelector("i")) }));
  });
  expect(printed).toHaveLength(2);
  expect(printed[0].text).not.toContain("Slide");
  expect(printed[1].text).toContain("Slide");
  expect(printed.every((row) => row.boldRed && row.italic)).toBe(true);
});

test("lineup and personnel controls are independently keyboard accessible", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "The lineup editor is hidden on the mobile shell.");
  await goToTab(page, "script");
  await page.evaluate(() => {
    setScriptControlsMode("advanced");
    script = [{
      id: "accessible-play", type: "Run", personnel: "11", formation: "Trips",
      play: "Power", personnelVariants: [{ id: "alt", personnel: "10", overrides: {} }],
    }];
    renderScript();
  });
  const grid = page.locator("#scriptPlays .script-player-grid").first();
  const details = grid.locator(".script-player-assignment-details");
  const summary = details.locator("summary");
  const personnel = grid.locator(":scope > .script-personnel-override-btn");
  await expect(summary.locator("button, a[href], input, select, textarea, [tabindex]")).toHaveCount(0);
  await expect(personnel).toBeVisible();
  await personnel.focus();
  await page.keyboard.press("Enter");
  const modal = page.locator("#scriptPersonnelOverrideModalOverlay");
  await expect(modal).toBeVisible();
  await expect(details).not.toHaveAttribute("open", "");
  await modal.locator('[data-personnel-variant-id="alt"]').click();
  await expect(modal).toHaveCount(0);
  await expect(personnel).toContainText("10");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
});

test("personnel border selectors have independent accessible names", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => openDisplayPanel());
  await expect(page.locator("#callsheetPersonnelBorder")).toHaveAccessibleName("Personnel marker");
  await expect(page.locator("#callsheetPersonnelBorderColor")).toHaveAccessibleName("Personnel border color");
});

test("index cards share call-sheet formats and return to the last sheet page", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const source = {
      id: "source", type: "Run", personnel: "11", formation: "Trips", play: "Power",
      tempo: "huddle", personnelVariants: [
        { id: "alt", personnel: "10", overrides: { formation: "Doubles" } },
      ],
    };
    plays = [source];
    invalidatePlaybookRuntimeIndex();
    callSheet = { "base-run": { left: [{ ...source, personnelVariantId: "alt", cellBold: true }], right: [] } };
    callSheetSettings.indexCards = [{
      id: "test-card", name: "Test", front: [{ id: "bucket", categoryId: "base-run", label: "Runs", hash: "left" }], back: [],
    }];
    document.getElementById("callsheetRedBorder").value = "run";
    document.getElementById("callsheetHighlightHuddle").checked = true;
    switchCallSheetPage("back");
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  const row = page.locator("#callSheetGrid .cs-index-bucket .cs-index-play").first();
  await expect(row).toContainText("Doubles");
  await expect(row).toHaveClass(/tempo-huddle/);
  await expect(row).toHaveCSS("font-weight", "800");
  const styles = await row.evaluate((el) => ({ border: el.style.borderColor, background: getComputedStyle(el).backgroundColor }));
  expect(styles.border).not.toBe("");
  expect(styles.background).not.toBe("rgba(0, 0, 0, 0)");
  const printed = await page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML = renderCallSheetIndexCardPrintPages({ cards: "current", sides: "front", copies: 1 });
    document.body.appendChild(host);
    const row = host.querySelector(".cs-index-bucket li");
    const result = { text: row.textContent, border: row.style.borderColor, tempo: row.classList.contains("tempo-huddle"), background: getComputedStyle(row).backgroundColor };
    host.remove();
    return result;
  });
  expect(printed.text).toContain("Doubles");
  expect(printed.border).not.toBe("");
  expect(printed.tempo).toBe(true);
  expect(printed.background).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.locator("#callsheetIndexCardsBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cs-sheet-page-toggle")).toBeHidden();
  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator("#callsheetBackBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cs-sheet-page-toggle")).toBeVisible();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS, {}).lastGridPage)).toBe("back");
  expect(await page.evaluate(() => document.getElementById("mainApp").scrollTop)).toBe(0);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator(".cs-index-close-editor").click();
  await expect(page.locator("#callsheetBackBtn")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#callsheetPersonnelBtn").click();
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator(".cs-index-close-editor").click();
  await expect(page.locator("#callsheetPersonnelBtn")).toHaveAttribute("aria-pressed", "true");
  const staleScrolls = await page.evaluate(() => {
    const originalFrame = window.requestAnimationFrame;
    const originalScroll = window.scrollElementWithinPanel;
    const frames = [];
    let scrolls = 0;
    window.requestAnimationFrame = (callback) => { frames.push(callback); return 1; };
    window.scrollElementWithinPanel = () => { scrolls += 1; };
    try {
      switchCallSheetPage("index");
      const indexScroll = frames[frames.length - 1];
      switchCallSheetPage("front");
      indexScroll();
      return scrolls;
    } finally {
      window.requestAnimationFrame = originalFrame;
      window.scrollElementWithinPanel = originalScroll;
    }
  });
  expect(staleScrolls).toBe(0);
});

test("cell formatting affects the visible call and survives reload and print", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "format", formation: "Trips", play: "Power" }];
    saveCallSheet();
    switchCallSheetPage("front");
  });
  const row = page.locator('.callsheet-play[data-category="2nd-medium"][data-hash="left"]').first();
  await row.evaluate((element) => scrollElementWithinPanel(element, { block: "center", behavior: "auto" }));
  const formatButton = row.locator('[data-action="openCallSheetCellMenu"]');
  if (await page.evaluate(() => document.body.classList.contains("is-touch-screen"))) {
    const box = await formatButton.boundingBox();
    expect(await formatButton.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element;
    })).toBe(true);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await formatButton.click();
  }
  await page.locator('.cs-context-menu [data-action="cellTextColor"][title="Red"]').click();
  await page.locator('.cs-context-menu [data-action="fontSize"][title="XL"]').click();
  await page.locator('.cs-context-menu [data-action="toggleStyle"][title="Bold"]').click();
  await page.locator('.cs-context-menu [data-action="highlight"][title="Cyan"]').click();
  const text = row.locator(".play-text");
  await expect(text).toHaveCSS("color", "rgb(220, 53, 69)");
  await expect(text).toHaveCSS("font-size", "14px");
  await expect(text).toHaveCSS("font-weight", "800");
  await expect(row).toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.locator('.cs-context-menu [data-action="cellBg"][title="Green"]').click();
  await expect(row).not.toHaveClass(/highlighted/);
  await expect(row).not.toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.locator('.cs-context-menu [data-action="highlight"][title="Cyan"]').click();
  await expect(row).toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.locator('.cs-context-menu [data-action="highlight"][title="None"]').click();
  await expect(row).toHaveCSS("background-color", "rgb(200, 230, 201)");
  await page.locator('.cs-context-menu [data-action="highlight"][title="Cyan"]').click();
  const printed = await page.evaluate(() => renderPrintPlay(callSheet["2nd-medium"].left[0], getCallSheetDisplayOptions(), {}));
  expect(printed).toContain("font-size: 14px");
  expect(printed).toContain("--cs-highlight-bg: #b2ebf2");
  const indexStyles = await page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML = _csIndexBucketMarkup({ categoryId: "2nd-medium", hash: "left", label: "Test" }, false);
    document.body.appendChild(host);
    const style = getComputedStyle(host.querySelector("li"));
    const result = { color: style.color, size: style.fontSize, weight: style.fontWeight, background: style.backgroundColor };
    host.remove();
    return result;
  });
  expect(indexStyles).toEqual({ color: "rgb(220, 53, 69)", size: "14px", weight: "800", background: "rgb(178, 235, 242)" });
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await expect(row.locator(".play-text")).toHaveCSS("font-size", "14px");
  await expect(row).toHaveCSS("background-color", "rgb(178, 235, 242)");
  await page.evaluate(() => showPlayContextMenu({ preventDefault() {}, clientX: 250, clientY: 100 }, "2nd-medium", "left", 0));
  await page.locator('.cs-context-menu [data-action="clearFormat"]').click();
  await expect(row.locator(".play-text")).toHaveCSS("font-weight", "700");
  await expect(row).not.toHaveClass(/highlighted/);
  expect(await page.evaluate(() => {
    const play = callSheet["2nd-medium"].left[0];
    return [play.cellFontSize, play.cellTextColor, play.cellBg, play.highlightColor, play.cellBold];
  })).toEqual([undefined, undefined, undefined, undefined, undefined]);
});

test("view switching preserves the working sheet and template loads require confirmation", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "keep", play: "Keep me" }];
    saveCallSheet();
    switchCallSheetPage("back");
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  await expect(page.locator("#callsheetFullSheetBtn")).toHaveAttribute("aria-pressed", "false");
  await page.locator(".cs-template-open-btn").click();
  await expect(page.locator("#csTemplateOverlay")).toBeVisible();
  await expect(page.locator("#csTemplateOverlay")).toContainText("Save Current Call Sheet");
  await page.evaluate(() => { window.showConfirm = async () => false; });
  await page.locator('#csTemplateOverlay [data-action="loadBuiltInCallSheetTemplate"]').first().click();
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].play)).toBe("Keep me");
  await page.locator("#csTemplateOverlay [data-action='closeTemplateModal']").first().click();
  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator("#callsheetBackBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left[0].play)).toBe("Keep me");
});

test("grid spacers can be dragged and persist in the chosen position", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Desktop native drag regression.");
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "First" }, { play: "Second" }];
    saveCallSheet();
    switchCallSheetPage("front");
  });
  const category = page.locator('.callsheet-category[data-category="2nd-medium"]');
  await category.locator('[data-action="addCsBlankRow"][data-arg="2nd-medium:left"]').click();
  await category.locator(".cs-blank-row").dragTo(category.locator('.callsheet-play[data-hash="left"]').first(), { targetPosition: { x: 5, y: 1 } });
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((row) => row._blank ? "blank" : row.play))).toEqual(["blank", "First", "Second"]);
  await page.evaluate(() => {
    callSheet["2nd-medium"].left.push({ _divider: true, label: "Section" });
    saveCallSheet();
    renderCallSheet();
  });
  await category.locator(".cs-divider-row").dragTo(category.locator('.callsheet-play[data-hash="left"]').first(), { targetPosition: { x: 5, y: 1 } });
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((row) => row._blank ? "blank" : row._divider ? "divider" : row.play))).toEqual(["blank", "divider", "First", "Second"]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["2nd-medium"].left.map((row) => row._blank ? "blank" : row._divider ? "divider" : row.play))).toEqual(["blank", "divider", "First", "Second"]);
});

test("Index Card blank rows remain blank and distinct in print", async ({ page }) => {
  await goToTab(page, "callsheet");
  const result = await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "First" }, { play: "First" }, { _blank: true }, { _blank: true }, { play: "Second" }];
    const bucket = {
      id: "bucket", label: "Situations", categoryId: "2nd-medium", hash: "left",
      manualRows: [{ id: "manual", kind: "writein", label: "" }],
    };
    const host = document.createElement("div");
    host.innerHTML = _csIndexBucketMarkup(bucket, false);
    const rows = Array.from(host.querySelectorAll("ol > li")).map((item) => item.textContent.trim());
    return { rows, count: host.querySelector(".cs-index-bucket-count").textContent };
  });
  expect(result.rows).toEqual(["First", "", "", "Second", ""]);
  expect(result.count).toBe("2");
  const scopedRows = await page.evaluate(() => {
    const bucket = { categoryId: "2nd-medium", hash: "left" };
    _csIndexEnsurePlayKeys(bucket);
    return { keys: bucket.playKeys.length, rows: _csBucketRows(bucket).map((row) => row.play._blank ? "blank" : row.play.play) };
  });
  expect(scopedRows).toEqual({ keys: 2, rows: ["First", "blank", "blank", "Second"] });
});
