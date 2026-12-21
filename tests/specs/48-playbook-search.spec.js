const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test("desktop Playbook searches fields and tags from the first results page", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires a disposable desktop playbook.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = Array.from({ length: 70 }, (_, index) => ({
      id: `search-${index + 1}`,
      play: `${index < 60 ? "Counter" : "Sweep"} ${index + 1}`,
      type: "Run",
      formation: index === 2 ? "Split + Stack" : "Trips",
      formTag1: index === 3 ? "Formation North" : "",
      playTag1: index === 4 ? "Tagged & Ready" : "",
    }));
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });

  const pager = page.locator("#pbPagination");
  const rows = page.locator("#playbookTable tbody tr");
  const search = page.locator("#searchPlay");
  const clear = page.locator("#clearPbSearch");
  const count = page.locator("#playCount");
  await expect(count).toHaveText("Showing 1–50 of 70 plays (70 total)");
  await pager.getByRole("button", { name: /Next/ }).click();
  await expect(pager).toContainText("Page 2 of 2");
  await expect(rows).toHaveCount(20);
  await expect(pager.getByRole("button", { name: /Next/ })).toBeDisabled();

  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("counter");
  await expect(count).toHaveText("Showing 1–50 of 60 plays (70 total)");
  await expect(rows.first().locator(".col-play .search-highlight")).toHaveText("Counter");
  await pager.getByRole("button", { name: /Next/ }).click();
  await expect(count).toHaveText("Showing 51–60 of 60 plays (70 total)");
  await pager.getByRole("button", { name: /Prev/ }).click();
  await expect(count).toHaveText("Showing 1–50 of 60 plays (70 total)");

  for (const [query, expected, column] of [
    ["Split + Stack", "Counter 3", "formation"],
    ["Formation North", "Counter 4", "tags"],
    ["Tagged & Ready", "Counter 5", "play"],
  ]) {
    await search.fill(query);
    await expect(count).toHaveText("Showing 1 of 70 plays");
    await expect(rows.locator(".col-play strong")).toHaveText(expected);
    await expect(rows.locator(`.col-${column} .search-highlight`)).toHaveText(query);
  }

  await search.fill("no such assignment");
  await expect(page.getByText("No plays match your filters.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await clear.click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(clear).toBeHidden();
  await expect(count).toHaveText("Showing 1–50 of 70 plays (70 total)");
  await expect(pager.getByRole("button", { name: /Prev/ })).toBeDisabled();
});

test("desktop WebKit keeps Playbook rows visible when resizing a short viewport", async ({ playwright, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires local desktop WebKit.");
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 769, height: 600 } });
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      const sample = plays.slice();
      plays = Array.from({ length: 40 }, (_, index) => ({
        ...sample[index % sample.length],
        _id: `playbook-resize-${index}`,
        play: `Scout 769 ${index}`,
      }));
      invalidateFilterCache();
      filterPlays();
    });

    const body = page.locator("body");
    const tablePane = page.locator("#playbookContainer");
    const rows = tablePane.locator("tbody tr");
    const search = page.locator("#searchPlay");
    const settleLayout = () => page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    await rows.first().waitFor();
    await page.setViewportSize({ width: 590, height: 310 });
    await settleLayout();
    await page.mouse.move(530, 220);
    await page.mouse.wheel(0, 380);
    await settleLayout();
    await page.keyboard.press("/");
    await settleLayout();

    await page.setViewportSize({ width: 769, height: 600 });
    await settleLayout();
    const resized = await tablePane.evaluate((pane) => {
      const table = pane.querySelector("table");
      return {
        paneHeight: pane.clientHeight,
        tableHeight: table.getBoundingClientRect().height,
        rowHeight: table.tBodies[0].rows[0]?.getBoundingClientRect().height,
      };
    });
    expect(resized.paneHeight).toBeGreaterThan(0);
    expect(resized.tableHeight).toBeGreaterThan(resized.paneHeight);
    expect(resized.rowHeight).toBeGreaterThan(0);
    await expect(body).toHaveAttribute("data-scroll-owner", "panel");
    await expect(search).toBeFocused();
    await expect(rows).toHaveCount(40);
    await expect(rows.first()).toBeInViewport();
    await expect.poll(() => tablePane.evaluate((pane) => {
      const rect = pane.getBoundingClientRect();
      return Boolean(document.elementFromPoint(rect.left + 60, rect.top + 54)?.closest("tbody tr"));
    })).toBe(true);
    await tablePane.hover({ position: { x: 60, y: 54 } });
    await page.mouse.wheel(0, 380);
    await expect.poll(() => tablePane.evaluate((pane) => pane.scrollTop)).toBeGreaterThan(100);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  } finally {
    await browser.close();
  }
});

test("desktop command palette finds an exact command title and runs it", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires local desktop navigation.");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "script");

  const palette = page.getByRole("dialog", { name: "Search app and commands" });
  const input = palette.getByRole("searchbox");
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await input.fill("Focus Playbook Search");
  await expect(palette.locator("[role='option'][aria-selected='true']")).toContainText("Focus Playbook Search");
  await input.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.locator("#tab-playbook")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#searchPlay")).toBeFocused();
});

test.describe("Universal search", () => {
  test.use({ serviceWorkers: "block", viewport: { width: 1500, height: 900 }, actionTimeout: 5000 });
  test.beforeEach(async ({ page }, info) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
      "Uses a disposable Playbook and saved documents.");
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await goToTab(page, "playbook");
    await page.evaluate(() => {
      const target = { id: "target", type: "Option", play: "Glitch", formation: "Rex", motion: "Odell",
        personnel: "11", preferredDown: "2nd / 3rd", preferredDistance: "Short", preferredSituation: "Shot Play",
        preferredFieldPosition: "Hi-RZ", preShifts: ["Hag", "Zip"],
        personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: "Bear" } }] };
      plays = [...Array.from({ length: 102 }, (_, i) => ({
        id: "noise-" + i, play: "Glitch Fake " + i, personnel: "11", type: "Run", formation: "Rex", notes: "3rd down short",
      })), target];
      invalidatePlaybookRuntimeIndex();
      invalidateFilterCache();
      populateFilters();
      filterPlays();
      const row = { ...target, personnelVariantId: "heavy" };
      const board = _gpCreateEmptyBoard();
      board.assignments[GP_HOLDING_ID] = [row];
      storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board });
      callSheetNeedsInit = false;
      callSheet = { [CALLSHEET_CATEGORIES[0].id]: { left: [row], right: [] } };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
        { id: "a", name: "Tuesday Indy", plays: [{ ...target, scriptPreShift: "Hag" }] },
        { id: "b", name: "Deleted Indy", deletedAt: "2026-01-01", plays: [target] },
      ]);
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [
        { id: "w", title: "Friday <em>Gold</em>", cards: [{ data: [target, { ...target, play: "Dive" }] }],
          cellStyles: { "0-0": { playPreShift: "Zip" } } },
      ]);
    });
    await page.keyboard.press("Control+k");
    await expect(page.locator("#commandPaletteInput")).toBeFocused();
  });

  test("search fields keep typed text clear of reset buttons", async ({ page }, info) => {
    await page.keyboard.press("Escape");
    const inspect = async (id) => {
      const input = page.locator("#" + id);
      await expect(input).toBeVisible();
      await input.fill("Glitch ".repeat(16));
      const wrap = input.locator("..");
      const clear = wrap.getByRole("button", { name: "Clear search" });
      await expect(clear).toBeVisible();
      await wrap.screenshot({ path: info.outputPath(id + ".png") });
      const geometry = await input.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const reset = el.parentElement.querySelector("button").getBoundingClientRect();
        const icon = el.parentElement.querySelector(".search-field-icon").getBoundingClientRect();
        const style = getComputedStyle(el);
        return { leftGap: parseFloat(style.paddingLeft) - (icon.right - box.left),
          reserve: parseFloat(style.paddingRight),
          required: box.right - reset.left, top: reset.top - box.top, bottom: box.bottom - reset.bottom };
      });
      expect.soft(geometry.leftGap, id).toBeGreaterThanOrEqual(3);
      expect.soft(geometry.reserve, id).toBeGreaterThanOrEqual(geometry.required + 2);
      expect.soft(Math.min(geometry.top, geometry.bottom), id).toBeGreaterThanOrEqual(-1);
      await clear.click();
      await expect(input).toHaveValue("");
      await expect(clear).toBeHidden();
    };
    await inspect("searchPlay");
    await goToTab(page, "script");
    if (!await page.locator("#scriptPlayRail").isVisible()) await page.locator("#scriptPlayRailToggle").click();
    await inspect("scriptSearchPlay");
    await goToTab(page, "wristband");
    await page.evaluate(() => startClassicWristband());
    if (!await page.locator("#wbLibraryPane").isVisible()) await page.locator("#wbLibraryRailToggle").click();
    await inspect("wbSearchPlay");
    await goToTab(page, "callsheet");
    await page.evaluate(() => openCallSheetPlayPicker(CALLSHEET_CATEGORIES[0].id, "left"));
    await inspect("callSheetPlaySearch");
    await page.keyboard.press("Escape");
    await page.evaluate(() => openGameplanDrawer());
    await inspect("gpDrawerSearch");
  });

  test.describe("Touch search layout", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 760 } });
    test("Playbook and global search keep touch controls inside the field and screen", async ({ page }) => {
      await page.getByRole("button", { name: "Close search", exact: true }).tap();
      await expect(page.locator("#commandPaletteOverlay")).toBeHidden();
      const input = page.locator("#searchPlay");
      await input.fill("Glitch ".repeat(10));
      const clear = page.locator("#clearPbSearch");
      await expect(clear).toBeVisible();
      const field = await input.boundingBox();
      const button = await clear.boundingBox();
      expect(button.width).toBeGreaterThanOrEqual(44);
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(button.y).toBeGreaterThanOrEqual(field.y - 1);
      expect(button.y + button.height).toBeLessThanOrEqual(field.y + field.height + 1);
      expect(parseFloat(await input.evaluate((el) => getComputedStyle(el).paddingRight))).toBeGreaterThanOrEqual(44);
      await clear.tap();
      await expect(input).toHaveValue("");
    });
  });

  test("search layout keeps result positions stable on narrow and short screens", async ({ page }, info) => {
    const input = page.locator("#commandPaletteInput");
    const popup = page.locator(".command-palette");
    await input.fill("Glitch");
    for (const [width, height] of [[1280, 640], [390, 740], [320, 480], [740, 320]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((dark) => document.documentElement.dataset.theme = dark ? "dark" : "light", width === 320);
      await input.press("ArrowUp");
      await popup.screenshot({ path: info.outputPath("layout" + width + ".png"), animations: "disabled" });
      const scopes = page.locator("#commandScopes");
      expect.soft(await scopes.evaluate((el) => el.scrollWidth - el.clientWidth), String(width)).toBeLessThanOrEqual(1);
      const second = page.locator("#commandPaletteResult-1");
      const before = await second.boundingBox();
      await input.press("ArrowDown");
      const after = await second.boundingBox();
      expect.soft(after.y, String(width)).toBeCloseTo(before.y, 0);
      const dims = await popup.evaluate((el) => ({
        bottom: el.getBoundingClientRect().bottom,
        overflow: el.scrollWidth - el.clientWidth,
        available: el.querySelector(".command-palette-results").clientHeight,
      }));
      expect.soft(dims.bottom).toBeLessThanOrEqual(height);
      expect.soft(dims.overflow).toBeLessThanOrEqual(1);
      expect.soft(dims.available).toBeGreaterThanOrEqual(80);
    }
  });

  test("uses editor values for football shorthand and keeps quoted phrases literal", async ({ page }) => {
    await page.evaluate(() => {
      plays[0].notes = "3rd & 2 Hag 12 personnel High Red Zone shot play";
      Object.assign(plays[1], { preferredDown: "3", preferredDistance: "4-6", type: "PA", preferredSituation: "2 Minute" });
      Object.assign(plays[2], { preferredDown: "3rd", preferredDistance: "Long", type: "Pass", preferredFieldPosition: "Lo-RZ" });
    });
    await page.locator('[data-command-scope="Plays"]').click();
    const input = page.locator("#commandPaletteInput");
    const list = page.locator("#commandPaletteResults");
    for (const [query, title] of [
      ["3rd & 2", "Glitch"], ["third and 3 yards", "Glitch"], ["3&short 12 personnel", "Glitch"],
      ["3rd & 4", "Glitch Fake 1"], ["3rd and 6", "Glitch Fake 1"], ["3&7", "Glitch Fake 2"],
      ["third & 10 low red zone", "Glitch Fake 2"], ["PA 2-minute", "Glitch Fake 1"],
      ["pre-shift Hag shot play", "Glitch"], ["high red zone", "Glitch"],
      ['"shot play"', "Glitch Fake 0"], ["pers: 12 form: Bear", "Glitch"],
    ]) {
      await input.fill(query);
      if (query === "3rd & 2") await expect(page.locator("#commandPaletteMeta")).toContainText("Short (1–3 yards)");
      if (!query.startsWith('"')) await expect(list.getByRole("option"), query).toHaveCount(1);
      await expect(list.locator(".command-palette-result-title"), query).toContainText(["Open " + title]);
    }
    await page.locator('[data-command-scope="All"]').click();
    await input.fill("PA");
    await expect(list.getByRole("option")).toHaveCount(1);
    await expect(list).toContainText("Glitch Fake 1");
    await input.fill("12 personnel Rex");
    await expect(list.getByRole("option")).toHaveCount(0);
  });

  test("ranks direct call matches over notes and reuses only unchanged search data", async ({ page }) => {
    await page.evaluate(() => {
      plays[0].notes = "Bear";
      plays.at(-1).notes = "Bear";
    });
    const input = page.locator("#commandPaletteInput");
    const selected = page.locator("#commandPaletteResults [aria-selected=true]");
    await input.fill("Bear");
    await expect(selected).toContainText("Open Glitch");
    await expect(selected).toContainText("12 pers");
    await input.fill("Tuesday");
    await expect(selected).toContainText("Tuesday Indy");
    await input.press("Escape");
    await page.evaluate(() => {
      plays.at(-1).personnelVariants[0].overrides.formation = "Bison";
      const records = getActiveSavedScripts({ repair: false });
      records[0].name = "Changed Indy";
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, records);
      const bands = getSavedWristbandRecords();
      bands[0].title = "Changed Gold";
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, bands);
    });
    await page.keyboard.press("Control+k");
    await input.fill("formation:Bison");
    await expect(selected).toContainText("12 pers");
    await input.fill("Changed");
    await expect(page.locator("#commandPaletteResults")).toContainText("Changed Indy");
    await expect(page.locator("#commandPaletteResults")).toContainText("Changed Gold");
    await input.fill("Tuesday");
    await expect(page.locator("#commandPaletteResults")).not.toContainText("Tuesday Indy");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("bc-auth-context-changed")));
    await expect(input).toBeHidden();
    expect(await page.evaluate(() => _commandIndex === null && _commandReuse === null)).toBe(true);
  });

  async function usageButtons(page) {
    const input = page.locator("#commandPaletteInput");
    await input.fill("pers:12 Bear");
    await input.press("Alt+Enter");
    const usage = page.locator("#commandPreview .command-usage-list");
    await expect(usage).toBeVisible();
    if (await usage.getAttribute("open") === null) await usage.locator(":scope > summary").click();
    return usage.locator("button[data-command-jump]");
  }

  for (const [label, selector] of [
    ["Holding", '.gp-box-play[data-raw-idx="0"]'],
    ["left", '.callsheet-play[data-hash="left"][data-index="0"]'],
    ["Row 1", '.script-item[data-idx="1"]'],
    ["Saved as Dive", '.wristband-cell[data-card="0"][data-cell-idx="1"]'],
  ]) {
    test("usage jump to " + label, async ({ page }) => {
      const buttons = await usageButtons(page);
      await buttons.filter({ hasText: label }).click();
      const target = page.locator(selector + ".command-placement-target");
      await expect(target).toBeFocused({ timeout: 4500 });
      await expect(target).toBeInViewport();
    });
  }

  test("usage jump expands the exact repeated row in a current draft", async ({ page }) => {
    await page.evaluate(() => {
      script = [{ isSeparator: true, label: "Indy", id: 22 },
        createScriptPlayFromPlaybook(plays.at(-1)), createScriptPlayFromPlaybook(plays.at(-1))];
      collapsedPeriods.add(22);
    });
    const buttons = await usageButtons(page);
    await buttons.filter({ hasText: "Row 3" }).click();
    await expect(page.locator('.script-item[data-idx="2"].command-placement-target')).toBeFocused();
    expect(await page.evaluate(() => script.length)).toBe(3);
  });

  test("usage jump opens the back page and the correct hash", async ({ page }) => {
    await page.evaluate(() => {
      const id = BASE_CALLSHEET_BACK[0].id;
      const play = plays.at(-1);
      callSheet[id] = { left: [play], right: [play, { ...play, cellPreShift: "Zip" }] };
      csCollapsed.add(id);
    });
    const buttons = await usageButtons(page);
    await buttons.filter({ hasText: "right · 2" }).click();
    await expect(page.locator('.callsheet-play[data-hash="right"][data-index="1"].command-placement-target')).toBeFocused();
    expect(await page.evaluate(() => callSheetSettings.currentPage)).toBe("back");
  });

  test("usage jump switches cards on a phone without loading a saved copy", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      const play = plays.at(-1);
      wristbandCards = [{ name: "First", data: [play] }, { name: "Second", data: [play, play] }];
      startClassicWristband();
    });
    const buttons = await usageButtons(page);
    await buttons.filter({ hasText: "Second · #B12" }).click();
    const cell = page.locator('.wristband-cell[data-card="1"][data-cell-idx="1"].command-placement-target');
    await expect(cell).toBeFocused();
    await expect(cell).toBeInViewport();
  });

  test("usage jump respects Cancel for an unnamed practice", async ({ page }) => {
    await page.keyboard.press("Escape");
    await goToTab(page, "script");
    await page.evaluate(() => {
      script.push(createScriptPlayFromPlaybook(plays[0]));
      scriptDirty = true;
    });
    await page.keyboard.press("Control+k");
    const buttons = await usageButtons(page);
    await buttons.filter({ hasText: "Row 1" }).press("Enter");
    await expect(page.getByRole("button", { name: "Discard & Load", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await page.evaluate(() => scriptDirty && script.at(-1).play)).toBe("Glitch Fake 0");
    await expect(page.locator(".command-placement-target")).toHaveCount(0);
  });

  test("usage jump rejects a replaced save and a changed live call", async ({ page }) => {
    const buttons = await usageButtons(page);
    await page.evaluate(() => {
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: "a", name: "Replacement", plays: [] }]);
    });
    await buttons.filter({ hasText: "Row 1" }).click();
    await expect(page.locator("#commandPreview")).toBeVisible();
    await page.evaluate(() => {
      callSheet[CALLSHEET_CATEGORIES[0].id].left[0].cellPreShift = "Hag";
    });
    await buttons.filter({ hasText: "left" }).click();
    await expect(page.locator("#commandPreview")).toBeHidden();
    await expect(page.locator("#commandPaletteInput")).toBeVisible();
    await expect(page.locator(".command-placement-target")).toHaveCount(0);
  });

  test("preview separates active and saved placements from editor choices", async ({ page }, info) => {
    await page.evaluate(() => {
      const play = plays.at(-1);
      const second = { ...play, id: "lookalike" };
      plays.push(second);
      invalidatePlaybookRuntimeIndex();
      script = [{ isSeparator: true, label: "Team <em>Red</em>" },
        { ...createScriptPlayFromPlaybook(play), scriptPreShift: "Hag", reps: 3 },
        { ...createScriptPlayFromPlaybook(second), scriptPreShift: "Ghost", reps: 99 }];
      wristbandCards = [{ name: "Open", data: [play, second] }];
      cellCustomizations = { "0-0": { playPreShift: "Zip", personnelVariantId: "heavy" } };
    });
    const input = page.locator("#commandPaletteInput");
    const panel = page.locator("#commandPreview");
    const list = page.locator("#commandPaletteResults");
    await input.fill("pers:12 Bear");
    await expect(list.locator("mark").first()).toHaveText("12");
    await input.press("Alt+Enter");
    await expect(panel.locator("h3")).toHaveText("Bear Odell Glitch");
    await expect(panel.locator("h3 mark")).toHaveText("Bear");
    await expect(panel).toContainText("Pre-Shift options");
    await expect(panel.locator(".command-shift")).toHaveText(["HAG →", "ZIP →"]);
    const usage = panel.getByRole("region", { name: "Where used" });
    await expect(usage.locator("li")).toHaveCount(7);
    await expect(usage).toContainText("#12 · Saved as Dive");
    await expect(usage).toContainText("3 reps");
    await expect(usage).toContainText("Holding");
    await expect(usage).toContainText("left");
    await expect(usage).toContainText("Team <em>Red</em>");
    await expect(usage.locator("em")).toHaveCount(0);
    await expect(usage).toContainText("Tuesday Indy");
    await expect(usage).toContainText("Friday <em>Gold</em>");
    await expect(usage).toContainText("12 pers · ZIP →");
    await expect(usage).toContainText("11 pers · HAG →");
    await expect(usage).not.toContainText("Ghost");
    await expect(usage).not.toContainText("Deleted");
    await page.locator(".command-palette").screenshot({ path: info.outputPath("preview.png") });
    await input.press("Escape");
    await page.setViewportSize({ width: 390, height: 760 });
    await input.press("Alt+Enter");
    await expect(usage.locator(".command-usage-list")).toHaveJSProperty("open", false);
    await expect(list.getByRole("option").first()).toBeInViewport();
    await page.locator(".command-palette").screenshot({ path: info.outputPath("preview-mobile.png") });
    await usage.locator(".command-usage-list > summary").click();
    await expect(usage.locator(".command-usage-list")).toHaveJSProperty("open", true);
    await expect(usage.locator("li").first()).toBeInViewport();
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await input.press("Escape");
    await page.evaluate(() => {
      activeScriptSaveId = "a";
      activeWristbandSaveId = "w";
      script = [];
      wristbandCards = [];
      callSheet = {};
      storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, {});
    });
    await input.press("Alt+Enter");
    await usage.locator(".command-usage-list > summary").click();
    await expect(usage).toContainText("No linked placements found");
    await expect(usage).not.toContainText("HAG");
    await input.press("Escape");
    await expect(panel).toBeEmpty();
  });

  test("explains a coach note match with an escaped excerpt", async ({ page }) => {
    await page.evaluate(() => { plays.at(-1).notes = "Extra words ".repeat(16) + "<b>Railroad</b>"; });
    const input = page.locator("#commandPaletteInput");
    await input.fill("railroad");
    const result = page.locator("#commandPaletteResults [aria-selected=true]");
    await expect(result.locator("mark")).toHaveText("Railroad");
    await expect(result).toContainText("Notes · …");
    await expect(result.locator("b")).toHaveCount(0);
    await input.press("Alt+Enter");
    await expect(page.locator("#commandPreview dd mark")).toHaveText("Railroad");
  });

  test("a late diagram cannot replace the newly selected play preview", async ({ page }) => {
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      const url = canvas.toDataURL();
      window.playImages.hasPublishedDiagramForPlay = () => true;
      window.ensurePlayImageUrl = (play) => play.id === "target"
        ? new Promise((resolve) => { window.releaseSearchDiagram = () => resolve(url); })
        : Promise.resolve(url);
    });
    const input = page.locator("#commandPaletteInput");
    await input.fill("Glitch");
    await input.press("Alt+Enter");
    await input.press("Escape");
    await input.fill("Glitch Fake 2");
    await input.press("Alt+Enter");
    await page.evaluate(() => window.releaseSearchDiagram());
    const diagram = page.locator("#commandPreview img");
    await expect(diagram).toHaveCount(1);
    await expect(diagram).toBeVisible();
    await expect(diagram).toHaveAttribute("alt", "Play diagram for Glitch Fake 2");
  });

  test("highlighting preserves accents and literal punctuation and returns to a later result", async ({ page }) => {
    await page.evaluate(() => { plays.at(-1).play = "Café <b>+[Cut]</b>"; });
    const input = page.locator("#commandPaletteInput");
    const list = page.locator("#commandPaletteResults");
    await input.fill("cafe +[cut]");
    const title = list.locator(".command-palette-result-title").first();
    await expect(title).toHaveText("Open Café <b>+[Cut]</b>");
    await expect(title.locator("mark")).toHaveText(["Café", "+[Cut]"]);
    await expect(title.locator("b")).toHaveCount(0);
    await input.fill("Glitch");
    await page.locator("#commandMore").click();
    const selected = list.locator('[aria-selected="true"]');
    const original = await selected.textContent();
    await input.press("Alt+Enter");
    await page.locator("[data-command-back]").click();
    expect(await selected.textContent()).toBe(original);
    await expect(selected).toBeInViewport();
  });

  test("suggests spelling, opens play actions and rejects a stale selection", async ({ page }, info) => {
    const input = page.locator("#commandPaletteInput");
    const list = page.locator("#commandPaletteResults");
    await page.locator(".command-palette").screenshot({ path: info.outputPath("home.png") });
    await page.locator('[data-command-example="pre:"]').click();
    await page.locator('[data-command-example="pre:Hag"]').click();
    await expect(list.getByRole("option")).toHaveCount(1);
    await input.fill("Glitchh");
    await expect(list.getByRole("option")).toHaveCount(0);
    await page.locator("#commandExamples").getByText("Glitch", { exact: true }).click();
    await expect(input).toHaveValue("Glitch");
    await list.getByRole("button", { name: "Preview and actions for Glitch", exact: true }).click();
    await expect(list).toContainText("Place Glitch on Call Sheet");
    await input.press("Escape");
    await expect(input).toBeFocused();
    await expect(list).not.toContainText("Place Glitch on Call Sheet");
    await input.fill("add Glitch to script");
    await expect(list.locator('[aria-selected="true"]')).toContainText("Add Glitch to Script");
    const before = await page.evaluate(() => {
      plays.at(-1).play = "Changed";
      return JSON.stringify(script);
    });
    await input.press("Enter");
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => JSON.stringify(script))).toBe(before);
    await input.fill("Changed");
    await input.press("Enter");
    await expect(page.locator("#searchPlay")).toHaveValue("Changed");
  });

  test("ranks late exact hits and keeps downs, placements and personnel separate", async ({ page }, info) => {
    const input = page.locator("#commandPaletteInput");
    const list = page.locator("#commandPaletteResults");
    const selected = list.locator('[aria-selected="true"]');
    await page.locator('[data-command-scope="Plays"]').click();
    await input.fill("Glitch");
    await expect(selected.locator(".command-palette-result-title")).toHaveText("Open Glitch");
    await expect(page.locator("#commandPaletteMeta")).toHaveText("20 of 103 results");
    await page.locator("#commandMore").click();
    await expect(list.getByRole("option")).toHaveCount(40);
    for (const query of ["3rd & short", "2nd down", "type:option pre:HAG", 'zone:"high red zone"', 'situation:"shot play"']) {
      await input.fill(query);
      await expect(list.getByRole("option")).toHaveCount(1);
      await expect(selected).toContainText("Open Glitch");
    }
    for (const query of ["pers:12 form:Rex", "in:sheet pers:11", "4th down", "3rd & long"]) {
      await input.fill(query);
      await expect(list.getByRole("option")).toHaveCount(0);
    }
    await input.fill("in:plan in:sheet pers:12");
    await expect(selected).toContainText("Plan ·");
    await expect(selected).toContainText("Sheet ·");
    await expect(selected).toContainText("Bear");
    await page.locator(".command-palette").screenshot({ path: info.outputPath("locations.png") });
    await input.press("Alt+Enter");
    await expect(list).toContainText("Add Glitch to Script");
    await expect(list).not.toContainText("Add Glitch to Game Plan");
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect.poll(() => page.evaluate(() => script.find((row) => row.play === "Glitch")?.scriptPersonnelVariantId)).toBe("heavy");
  });

  for (const [scope, query, key] of [
    ["Practices", "Tuesday", "SAVED_SCRIPTS"],
    ["Wristbands", "Friday", "SAVED_WRISTBANDS"],
  ]) {
    test("preserves an unnamed draft if " + scope + " changes during confirmation", async ({ page }) => {
      const practice = scope === "Practices";
      await page.keyboard.press("Escape");
      await goToTab(page, practice ? "script" : "wristband");
      await page.evaluate((practice) => {
        const draft = { ...plays[0], play: "Unsaved local call" };
        if (practice) {
          script.push(createScriptPlayFromPlaybook(draft));
          scriptDirty = true;
        } else {
          startClassicWristband();
          wristbandCards[0].data[0] = draft;
          wristbandDirty = true;
        }
      }, practice);
      await page.keyboard.press("Control+k");
      const input = page.locator("#commandPaletteInput");
      await input.fill(query);
      await input.press("Enter");
      const discard = page.getByRole("button", { name: "Discard & Load", exact: true });
      await expect(discard).toBeVisible({ timeout: 4500 });
      await page.evaluate((key) => {
        const records = storageManager.get(STORAGE_KEYS[key]);
        (records[0].plays?.[0] || records[0].cards[0].data[0]).play = "Replacement";
        storageManager.set(STORAGE_KEYS[key], records);
      }, key);
      await discard.click();
      await expect(page.locator(".toast").filter({ hasText: "saved document changed" }).last()).toBeVisible();
      expect(await page.evaluate((practice) => practice
        ? scriptDirty && script.at(-1)?.play
        : wristbandDirty && wristbandCards[0].data[0]?.play, practice)).toBe("Unsaved local call");
    });

    test("refreshes a changed " + scope + " result before leaving the current tab", async ({ page }) => {
      await page.locator(`[data-command-scope="${scope}"]`).click();
      const input = page.locator("#commandPaletteInput");
      await input.fill(query);
      await expect(page.locator("#commandPaletteResults")).toContainText(query);
      await page.evaluate((key) => {
        const records = storageManager.get(STORAGE_KEYS[key]);
        const row = records[0].plays?.[0] || records[0].cards[0].data[0];
        row.play = "Replacement";
        storageManager.set(STORAGE_KEYS[key], records);
      }, key);
      await input.press("Enter");
      await expect(page.locator("#tab-playbook")).toHaveAttribute("aria-selected", "true", { timeout: 1500 });
      await expect(input).toBeFocused();
      await input.fill("Replacement");
      await expect(page.locator("#commandPaletteResults")).toContainText(query);
    });
  }

  test("rejects an assignment removed after opening actions", async ({ page }) => {
    const input = page.locator("#commandPaletteInput");
    await input.fill("in:plan in:sheet");
    await input.press("Alt+Enter");
    await page.evaluate(() => { callSheet = {}; });
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toBeFocused({ timeout: 1500 });
    await expect(page.locator("#commandPaletteResults")).toContainText("No matches");
    expect(await page.evaluate(() => script.some((row) => row.play === "Glitch"))).toBe(false);
  });

  test("rechecks the opponent even when the new board uses identical placements", async ({ page }) => {
    const input = page.locator("#commandPaletteInput");
    await input.fill("in:plan");
    await expect(page.locator("#commandPaletteResults")).toContainText("Glitch");
    await page.evaluate(() => {
      const boards = _gpLoadBoards();
      boards.Next = boards[_gpActiveOpponentKey()];
      storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, boards);
      storageManager.set(STORAGE_KEYS.GAME_WEEK, { ...getGameWeek(), opponentName: "Next" });
    });
    await input.press("Enter");
    await expect(page.locator(".toast").filter({ hasText: "placement changed" }).last()).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("in:plan");
  });

  test("matches a letter and number on the same saved call, including extra search terms", async ({ page }) => {
    await page.evaluate(() => {
      const [band] = getSavedWristbandRecords();
      band.numberStyle = "letters";
      band.cards.push({ data: [{ ...plays[0], play: "Keeper" }] });
      storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [band]);
    });
    const input = page.locator("#commandPaletteInput");
    const list = page.locator("#commandPaletteResults");
    await input.fill("#b11 keeper");
    await expect(list).toContainText("#B11");
    for (const query of ["#11", "#B1", "#A11 keeper", "#B11 Glitch", "#B11 3rd down", "#B11 pre:Hag"]) {
      await input.fill(query);
      await expect(list.getByRole("option")).toHaveCount(0);
    }
  });

  test("a numbered lookup excludes plays with a number in their notes", async ({ page }) => {
    await page.evaluate(() => { plays[0].notes = "See #11"; });
    const input = page.locator("#commandPaletteInput");
    await input.fill("#11");
    await expect(page.locator("#commandPaletteResults [role=option]")).toHaveCount(1, { timeout: 1500 });
    await expect(page.locator("#commandPaletteResults")).toContainText("Friday");
  });

  test("opens the matching saved practice through the Script workspace", async ({ page }) => {
    const input = page.locator("#commandPaletteInput");
    await input.fill("Tuesday Glitch");
    await expect(page.locator("#commandPaletteResults [aria-selected=true]")).toContainText("Tuesday Indy");
    await input.press("Enter");
    await expect(page.locator("#tab-script")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#scriptName")).toHaveValue("Tuesday Indy");
    expect(await page.evaluate(() => script.find((row) => row.play === "Glitch")?.scriptPreShift)).toBe("Hag");
  });

  test("finds saved calls and exact wristband numbers without loading while typing", async ({ page }, info) => {
    const input = page.locator("#commandPaletteInput");
    const list = page.locator("#commandPaletteResults");
    const snapshot = () => page.evaluate(() => JSON.stringify([script, storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS),
      storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS)]));
    const before = await snapshot();
    await input.fill("Glitch");
    await page.locator(".command-palette").screenshot({ path: info.outputPath("global.png") });
    await page.locator('[data-command-scope="Practices"]').click();
    await input.fill("Tuesday Hag Glitch");
    await expect(list).toContainText("Tuesday Indy");
    await expect(list).toContainText("HAG →");
    await input.fill("Indy");
    await expect(list).not.toContainText("Deleted");
    await page.locator('[data-command-scope="Wristbands"]').click();
    await input.fill("Friday Zip Glitch");
    await expect(list).toContainText("Friday <em>Gold</em>");
    await expect(list.locator("em")).toHaveCount(0);
    const number = (await list.innerText()).match(/#[^ ]+/)[0];
    await input.fill(number + " Dive");
    await expect(list.getByRole("option")).toHaveCount(0);
    await input.fill(number);
    await expect(list).toContainText("ZIP →");
    expect(await snapshot()).toBe(before);
    await page.setViewportSize({ width: 390, height: 760 });
    await page.locator(".command-palette").screenshot({ path: info.outputPath("phone.png") });
    expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await input.press("Enter");
    await expect(page.locator("#tab-wristband")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => page.evaluate(() => wristbandCards[0]?.data?.[0]?.play)).toBe("Glitch");
  });
});

test("Global search benchmark across 5000 plays and 8000 saved calls", async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Requires a disposable local workspace.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const result = await page.evaluate(() => {
    plays = Array.from({ length: 5000 }, (_, i) => ({
      id: "large-" + i, type: i % 2 ? "Run" : "Pass", personnel: "11", formation: i % 3 ? "Trips" : "Rex",
      play: i === 4999 ? "Counter" : "Counter " + i, motion: "Odell", preShifts: "Hag, Zip",
      preferredDown: i % 3 ? "1st" : "2nd / 3rd", preferredDistance: "Short",
      ...(i % 5 ? {} : { personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: "Bear" } }] }),
    }));
    invalidatePlaybookRuntimeIndex();
    const practices = Array.from({ length: 60 }, (_, i) => ({
      id: "s" + i, name: "Tuesday " + i, plays: plays.slice(i * 80, i * 80 + 80),
    }));
    const bands = Array.from({ length: 80 }, (_, i) => ({
      id: "w" + i, title: "Friday " + i, cards: [{ data: plays.slice(i * 40, i * 40 + 40) }],
    }));
    const opts = { skipCloudAutoPush: true };
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, practices, opts) ||
        !storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, bands, opts)) throw new Error("Could not seed search benchmark");
    const input = document.getElementById("commandPaletteInput");
    const queries = ["co", "count", "counter", "3rd & short", "pers:12 formation:bear", "pre:hag", "#11", "Tuesday 59", "Rex Odell", "Counter 4998"];
    const samples = {};
    const hits = {};
    for (let pass = 0; pass < 5; pass++) {
      openCommandPalette();
      for (const term of ["c", ...queries]) {
        const start = performance.now();
        input.value = term;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.getElementById("commandPaletteResults").getBoundingClientRect();
        (samples[term] ||= []).push(performance.now() - start);
        hits[term] = document.getElementById("commandPaletteResult-0")?.textContent.trim().split("\n")[0];
      }
      closeCommandPalette({ restoreFocus: false });
    }
    const percentile = (data, p) => Math.round(data.slice().sort((a, b) => a - b)[Math.ceil(data.length * p) - 1] * 10) / 10;
    const warm = queries.flatMap((term) => samples[term]);
    return { hits, ms: { first: samples.c[0], reopenMedian: percentile(samples.c.slice(1), .5),
      warmMedian: percentile(warm, .5), warmP95: percentile(warm, .95),
      byQuery: Object.fromEntries(queries.map((term) => [term, percentile(samples[term], .5)])) } };
  });
  console.log("Search timings", JSON.stringify(result.ms));
  expect(result.hits.counter).toBe("Open Counter");
  expect(result.hits["Tuesday 59"]).toBe("Tuesday 59");
  expect(result.hits["Counter 4998"]).toBe("Open Counter 4998");
  expect(result.hits["#11"]).toMatch(/^Friday /);
});
