const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local fixture only.");
  test.skip(!["phone-narrow", "webkit-iphone"].includes(testInfo.project.name), "Phone only.");
  await page.setViewportSize({ width: 360, height: 640 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
});

async function aboveNavigation(page, element) {
  await expect(element).toBeVisible();
  // Read both bounds in the same frame, including during media refreshes.
  await expect.poll(() => element.evaluate(el => {
    const box = el.getBoundingClientRect();
    const nav = document.getElementById("mobilePrimaryNav").getBoundingClientRect();
    return box.height > 0 && box.top >= 0 && box.bottom <= nav.top;
  })).toBe(true);
}

test("short play cards clear navigation and long calls wrap without clipping", async ({ page }) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = ["Power", "Counter", "LongCall".repeat(20)].map((play, i) => ({
      id: "phone-" + i, type: "Run", formation: "Trips", play,
    }));
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });
  await expect(page.locator("#playCount")).toHaveText("3 plays");
  await expect(page.locator("#statsBar .stat-item--total")).toBeHidden();
  const cards = page.locator("#pbCards .pb-card");
  await aboveNavigation(page, cards.nth(1));
  const workflow = cards.first().getByRole("button", { name: "Workflow", exact: true });
  await workflow.tap();
  await expect(page.locator("#pbWfPanelBody")).toContainText("Auto-route today");
  await page.locator("#pbWfPanelClose").tap();
  await expect(page.locator("#pbWorkflowPanel")).toBeHidden();
  const longCall = cards.last().locator(".pb-card-play");
  await expect(longCall).toContainText("LongCall".repeat(20));
  expect(await longCall.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.locator("#statsBar [data-arg='Run']").tap();
  await expect(page.locator("#statsBar .stat-item--total")).toBeVisible();
  await page.locator("#statsBar .stat-item--total").tap();
  await assertNoHorizontalOverflow(page);
});

test("Call Sheet setup expands without hiding sheet navigation or losing a category", async ({ page }) => {
  await goToTab(page, "callsheet");
  const setup = page.locator("#csPhoneSetup");
  const category = page.locator(".cs-mobile-card-header").first();
  await aboveNavigation(page, category);
  await expect(page.locator("#csSourceBar")).toBeHidden();
  await expect(page.locator("#callsheetUndoBtn")).toBeVisible();
  await expect(page.locator("#callsheetRedoBtn")).toBeVisible();
  await setup.tap();
  await expect(setup).toHaveAttribute("aria-expanded", "true");
  for (const selector of ["#csTemplateOpen", "#csAutoPopulate", ".csb-finalize-btn", "#csSourceBar .csb-wb--missing"]) {
    await page.locator(selector).tap({ trial: true });
  }
  await setup.tap();
  await expect(page.locator("#csTemplateOpen")).toBeHidden();
  for (const view of ["Back", "Personnel", "Front"]) {
    await page.locator("#callsheet" + view + "Btn").tap();
    await expect(setup).toHaveAttribute("aria-expanded", "false");
  }
  await expect(category).toBeVisible();
  await page.locator("#callsheetIndexCardsBtn").tap();
  await expect(setup).toBeHidden();
  await page.locator("#callsheetFullSheetBtn").tap();
  await expect(setup).toBeVisible();
  await assertNoHorizontalOverflow(page);
});

test("Practice preserves counts and previews the next call in Field mode", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(async () => {
    await addToScript(0, 0);
    await addToScript(1, 0);
  });
  await expect(page.locator("#statPlays")).toHaveText("2");
  await expect(page.locator("#statRun")).toHaveText("1");
  await expect(page.locator("#statPass")).toHaveText("1");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('#script [data-surface="field"]').tap();
  await expect(page.locator("#mobileScriptCoachCall")).toContainText("Buck Sweep");
  const next = page.locator("#mobileScriptCoachNext");
  await expect(next).toContainText("Four Verts");
  await aboveNavigation(page, next);
  await expect(page.locator('#script [data-action="openMobileScriptLoader"]:visible')).toHaveCount(1);
  await page.locator('#mobileScriptCoachNow [data-action="coachNextScriptCall"]').tap();
  await expect(page.locator("#mobileScriptCoachCall")).toContainText("Four Verts");
  await expect(next).toHaveText("End of practice");
  await assertNoHorizontalOverflow(page);
});

test("jump to a situation on either sheet and keep it in view through edits", async ({ page }) => {
  await goToTab(page, "callsheet");
  const jump = page.locator("#csPhoneJump");
  const cards = page.locator(".cs-mobile-situation-card");
  for (const side of ["Front", "Back"]) {
    await page.locator("#callsheet" + side + "Btn").tap();
    await expect(jump).toBeVisible();
    await expect(jump.locator("option")).toHaveCount(await cards.count() + 1);
    const target = cards.nth(3);
    const heading = target.locator("h3");
    await expect(jump.locator("option").nth(4)).toHaveText(await heading.innerText());
    await jump.selectOption("3");
    await expect(target).toBeFocused();
    await aboveNavigation(page, heading);
    await expect(jump).toBeInViewport();
    const y = (await heading.boundingBox()).y;
    expect(y).toBeGreaterThanOrEqual((await jump.boundingBox()).height);
    await target.locator(".cs-add-blank-btn").first().tap();
    await expect(target.locator(".cs-mobile-reorder-controls").first()).toBeVisible();
    await expect.poll(async () => Math.abs((await heading.boundingBox()).y - y)).toBeLessThan(3);
    await jump.selectOption("0");
    await aboveNavigation(page, cards.first().locator("h3"));
  }
  await page.locator("#callsheetPersonnelBtn").tap();
  await expect(jump).toBeHidden();
});

test("Index Card jumps and edits retain only the current side's scroll", async ({ page }) => {
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    const card = _csNewCard("Practice");
    for (const side of ["front", "back"]) {
      card[side] = Array.from({ length: 30 }, (_, index) => ({
        id: side + index, label: side + " " + index, categoryId: "3rd-long", hash: "left",
      }));
    }
    const other = _csNewCard("Second");
    other.back = card.back.map(bucket => ({ ...bucket, id: "other-" + bucket.id }));
    callSheetSettings.indexCards = [card, other];
    switchCallSheetPage("index");
  });
  const grid = page.locator("#callSheetGrid .cs-index-grid");
  const jump = page.locator("#csPhoneJump");
  const offset = () => grid.evaluate(el => el.scrollTop);
  await expect(grid).toBeInViewport();
  for (const side of ["front", "back"]) {
    await expect(jump.locator("option").last()).toHaveText(side + " 29");
    await expect.poll(offset).toBe(0);
    await jump.selectOption("28");
    await expect(grid.locator(".cs-index-bucket").nth(28)).toBeInViewport();
    const before = await offset();
    expect(before).toBeGreaterThan(0);
    await page.evaluate(() => setCallSheetIndexCardTitle("Renamed"));
    await expect.poll(offset).toBe(before);
    if (side === "front") {
      await page.locator('#csIndexToolbarContext [data-action="setCallSheetIndexCardSide"][data-arg="back"]').tap();
    }
  }
  await page.locator('#csIndexToolbarContext [data-action="selectCallSheetIndexCard"]').last().tap();
  await expect.poll(offset).toBe(0);
});

test("staff can search deep in the list, present by name and resume page two", async ({ page }) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = Array.from({ length: 140 }, (_, i) => ({
      id: "phone-" + i, formation: "Trips", type: "Run",
      play: (i < 120 ? "Power " : "Sweep ") + i,
    }));
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });
  const cards = page.locator("#pbCards .pb-card");
  const search = page.locator("#searchPlay");
  await expect(cards).toHaveCount(50);
  await page.evaluate(() => window.scrollTo(0, 1800));
  await expect(search).toBeInViewport();
  await expect(page.locator("#pbFilterToggleBtn")).toBeInViewport();
  await search.fill("Power");
  await search.press("Enter");
  await expect(search).not.toBeFocused();
  await expect(page.locator("#playCount")).toHaveText("1–50 of 120 plays");
  await expect(cards.first()).toBeInViewport();
  await page.locator('[data-action="pbPageNext"]').tap();
  await expect(page.locator("#playCount")).toHaveText("51–100 of 120 plays");
  await expect(cards.first()).toBeInViewport();
  const card = cards.nth(10);
  await card.evaluate(el => el.scrollIntoView({ block: "center" }));
  await card.locator(".pb-card-pills").tap();
  await expect(card).toHaveClass(/selected/);
  await expect(card).toHaveAttribute("aria-pressed", "true");
  const title = card.locator(".pb-card-play");
  // Locator.tap can center the moving title before touchstart, shifting
  // scrollY by 46px before the presenter has even received the tap.
  await expect(title).toBeInViewport();
  const point = await title.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, scroll: window.scrollY };
  });
  const y = point.scroll;
  await page.touchscreen.tap(point.x, point.y);
  await expect(page.locator("#playPresentationOverlay")).toBeVisible();
  await page.locator("#playPresentationClose").tap();
  await expect(title).toBeFocused();
  await expect(search).toHaveValue("Power");
  await expect(page.locator("#playCount")).toHaveText("51–100 of 120 plays");
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - y)).toBeLessThan(3);
  const filters = page.locator("#pbFilterToggleBtn");
  const close = page.locator("#pbFilterDrawer .pb-filter-drawer-close");
  // Locator.tap auto-scrolls sticky elements before touchstart. Tap the
  // visible button directly to measure the app's own scroll restoration.
  const tapFilters = async () => {
    await expect(filters).toBeInViewport();
    const rect = await filters.boundingBox();
    await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(close).toBeVisible();
  };
  await tapFilters();
  const print = page.locator("#pbPrintOptionsTrigger");
  await print.tap();
  await expect(page.locator("#pbPrintPanel")).toHaveClass(/open/);
  await page.keyboard.press("Escape");
  await expect(print).toBeFocused();
  await close.tap();
  await expect(filters).toBeFocused();
  await expect(page.locator("#playCount")).toHaveText("51–100 of 120 plays");
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - y)).toBeLessThan(3);
  await tapFilters();
  await page.locator("#pbMoreToggle").tap();
  await page.locator("#filterFormation").selectOption("Trips");
  await close.tap();
  await expect(page.locator("#playCount")).toHaveText("1–50 of 120 plays");
  await expect(cards.first()).toBeInViewport();
  await page.locator("#clearPbSearch").tap();
  await expect(page.locator("#playCount")).toHaveText("1–50 of 140 plays");
  await expect(cards.first()).toBeInViewport();
  await assertNoHorizontalOverflow(page);
});

test("Practice Actions restores focus on Back, Close and backdrop", async ({ page }) => {
  await goToTab(page, "script");
  const actions = page.locator("#pageActionsFab");
  const load = page.locator('#pageActionsBody [data-arg="verb:0"]');
  await expect(page.locator("#quickToolsFab .quick-tools-fab-label")).toBeVisible();
  await actions.tap();
  await load.tap();
  const back = page.locator(".page-actions-back");
  await expect(back).toBeFocused();
  await back.tap();
  await expect(load).toBeFocused();
  await page.locator(".page-actions-close").tap();
  await expect(actions).toBeFocused();
  await actions.tap();
  await expect(page.locator("#pageActionsSheet")).toHaveClass(/visible/);
  await expect(page.locator("#pageActionsSheet")).toHaveCSS("opacity", "1");
  await page.locator("#pageActionsSheet").tap({ position: { x: 150, y: 160 } });
  await expect(actions).toBeFocused();
  await expect(page.locator("#pageActionsSheet")).toBeHidden();
});

test("Call Sheet search clears before Escape closes and Enter keeps the match", async ({ page }) => {
  await goToTab(page, "callsheet");
  const add = page.locator('.cs-mobile-situation-card [data-action="openCallSheetPlayPicker"]').first();
  await add.tap();
  const input = page.locator("#callSheetPlaySearch");
  await expect(input).toBeVisible();
  await expect(input).not.toBeFocused();
  await input.fill("Buck");
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(input).toBeHidden();
  await expect(add).toBeFocused();
  await add.tap();
  await input.fill("Buck");
  await input.press("Enter");
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue("Buck");
  const row = page.locator('#callSheetPickerOverlay [data-action="csPickerAddPlay"]');
  await expect(row).toHaveCount(1);
  await input.focus();
  await row.tap();
  await expect(input).not.toBeFocused();
  await expect(page.locator(".cs-mobile-situation-card").first()).toContainText("Buck Sweep");
});

test("phone notifications clear navigation and preserve reachable warning controls", async ({ page }) => {
  await goToTab(page, "script");
  await page.setViewportSize({ width: 320, height: 568 });
  await assertNoHorizontalOverflow(page);
  await page.evaluate(() => {
    showToast("Warning ".repeat(100), { persistent: true, type: "warning", actionLabel: "Review", action: () => {} });
  });
  await aboveNavigation(page, page.locator(".toast"));
  const dismiss = page.locator(".toast-dismiss");
  expect((await dismiss.boundingBox()).width).toBeGreaterThanOrEqual(44);
  await page.locator(".toast .btn").tap({ trial: true });
  await dismiss.tap();
  await expect(page.locator(".toast")).toHaveCount(0);
});

for (const [tab, id] of [["script", "scriptSearchPlay"], ["wristband", "wbSearchPlay"], ["gameplan", "gpLibrarySearch"], ["callsheet", "gpDrawerSearch"]]) {
  test(tab + " library keeps queries on Enter and clears on Escape", async ({ page }) => {
    await goToTab(page, tab);
    const input = page.locator("#" + id);
    if (tab === "callsheet") await page.locator("#gpDrawerToggleBtn").tap();
    else if (!await input.isVisible() || await input.evaluate(el => !!el.closest("[inert]"))) {
      await page.locator('#pageLibraryFab:visible, [data-wb-mobile-view="library"]:visible').first().tap();
    }
    await expect(input).toBeVisible();
    if (tab === "script") await expect(page.locator("#addSelectedBtn")).toHaveText("Select plays first");
    await input.fill("Buck");
    await input.press("Enter");
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue("Buck");
    await input.press("Escape");
    await expect(input).toHaveValue("");
    await expect(input).toBeVisible();
  });
}

test("Home prioritizes pending questions and the current practice, with week changes tucked away", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(async () => {
    await addToScript(0, 0);
    document.getElementById("scriptName").value = "Monday <install>";
  });
  await goToTab(page, "dashboard");
  const practice = page.locator("#coachDailyPractice");
  await expect(practice).toContainText("Monday <install>");
  await expect(practice).toContainText("1 call");
  await page.evaluate(() => _qUpdateDashboardCard({ needsResponse: 2 }));
  const inbox = page.locator("#dashQuestionsCard");
  await expect(inbox).toContainText("2 items need attention");
  expect((await inbox.boundingBox()).y).toBeLessThan((await practice.boundingBox()).y);
  await aboveNavigation(page, page.locator("#dashOpponentSelect"));
  await expect(page.locator("#coachDailyPrepButton")).toBeHidden();
  const toggle = page.locator("#dashWeekActionsToggle");
  const actions = page.locator("#dashWeekActions");
  await expect(actions).toBeHidden();
  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  for (const name of ["Duplicate Week", "Archive Week", "Archives"]) {
    await actions.getByRole("button", { name, exact: true }).tap({ trial: true });
  }
  await toggle.tap();
  await expect(actions).toBeHidden();
  await practice.getByRole("button").tap();
  await expect(page.locator("#script")).toHaveClass(/active/);
  await expect(page.locator("#statPlays")).toHaveText("1");
});

test("Game Plan links to the Home picker and returns to the selected opponent", async ({ page }) => {
  await page.evaluate(() => storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [
    { id: "phone-west", name: "West", plays: [] },
  ]));
  await goToTab(page, "gameplan");
  await page.locator(".gp-phone-opponent").tap();
  const select = page.locator("#dashOpponentSelect");
  await expect(select).toBeFocused();
  await aboveNavigation(page, select);
  await select.selectOption("0");
  const prep = page.locator("#coachDailyPrepButton");
  await expect(prep).toHaveText(/Open game plan/);
  await prep.tap();
  await expect(page.locator(".gp-header-opponent")).toHaveText("vs West");
  await expect(page.locator(".gp-phone-opponent")).toBeHidden();
});

test("Game Plan assigns a checked play, jumps to its category and returns to the filtered library", async ({ page }) => {
  await goToTab(page, "gameplan");
  const search = page.locator("#gpLibrarySearch");
  const row = page.locator("#gpLibraryList .gp-play-row").first();
  await aboveNavigation(page, search);
  await aboveNavigation(page, row);
  await search.fill("Buck");
  await search.press("Enter");
  await expect(page.locator("#gpLibraryList .gp-play-row")).toHaveCount(1);
  await row.locator(".gp-library-select-target").tap();
  const assign = page.locator("#gpPhoneAssign");
  await expect(assign).toContainText("(1)");
  await assign.tap();
  const picker = page.getByRole("dialog", { name: "Add to Box" });
  await picker.getByRole("button", { name: "Run", exact: true }).tap();
  const run = page.locator('#gpBoxes > [data-box-id="Run"]');
  await expect(run.locator(".gp-box-play")).toHaveCount(1);
  await page.locator('#gpJumpBar [data-arg="Run"]').tap();
  await aboveNavigation(page, run.locator(".gp-box-title"));
  await expect(run.locator(".gp-box-title")).toBeFocused();
  const library = page.locator(".gp-phone-library");
  await expect(library).toBeInViewport();
  await library.tap();
  await aboveNavigation(page, search);
  await expect(search).toHaveValue("Buck");
  await expect(row.locator("input")).not.toBeChecked();
  await assertNoHorizontalOverflow(page);
});

test("Signals exposes recording and upload without expanding the coverage report", async ({ page }) => {
  await goToTab(page, "signals");
  const report = page.locator("#signalCoverageReport");
  const toggle = page.locator("#signalCoverageToggle");
  const chip = page.locator('.signals-chip[data-arg^="formation|"]').first();
  await expect(report).toBeHidden();
  await expect(page.locator("#sigRecompressBtn")).toBeHidden();
  await expect(page.locator(".signals-shortcuts-disclosure")).toBeHidden();
  await aboveNavigation(page, chip);
  await chip.tap();
  const modal = page.locator("#signalUploadModalOverlay");
  const record = modal.getByRole("button", { name: "Record Clip" });
  await expect(record).toBeInViewport();
  await expect(modal.getByRole("button", { name: "Upload Clip" })).toBeInViewport();
  const chooser = page.waitForEvent("filechooser");
  await record.tap();
  const file = await chooser;
  expect(await file.element().getAttribute("capture")).toBe("environment");
  await file.setFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("invalid") });
  await expect(page.locator(".toast")).toContainText("Choose a video file");
  await page.locator(".toast-dismiss").tap();
  await page.locator("#signalRecordClipFile").setInputFiles(require("node:path").resolve(__dirname, "../fixtures/ui-qa-signal.mp4"));
  const review = page.locator("#signalUploadReviewModalOverlay");
  await expect(review).toContainText("1.5s selected");
  await review.getByRole("button", { name: "Choose Different" }).tap();
  await expect(record).toBeFocused();
  await modal.getByRole("button", { name: "Close signal upload" }).tap();
  await expect(chip).toBeFocused();
  await toggle.tap();
  const missing = report.locator(".signals-coverage-missing").first();
  await missing.tap();
  await page.keyboard.press("Escape");
  await expect(missing).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.tap();
  await expect(report).toBeHidden();
  await assertNoHorizontalOverflow(page);
});

for (const [name, count] of [["Classic", 40], ["3-Column", 60], ["Player", 20]]) {
  test("Wristband offers " + name + " above navigation and exposes the empty slots", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await goToTab(page, "wristband");
    const formats = page.locator("#wbTypeChoice");
    await expect(page.locator("#pageLibraryFab")).toBeHidden();
    await expect(formats.locator(".wb-landing-more-btn")).toBeHidden();
    await aboveNavigation(page, formats.getByRole("button", { name: "Open Saved" }));
    await aboveNavigation(page, formats.getByRole("button", { name: "Templates" }));
    const button = formats.getByRole("button", { name: new RegExp(name + " Wristband") });
    await aboveNavigation(page, button);
    await button.tap();
    const slots = page.locator('#wristbandGrid [data-drag="wbCell"]');
    await expect(slots).toHaveCount(count);
    await expect(page.locator(".wb-phone-hint")).toBeVisible();
    await expect(page.locator(".wb-pointer-hint").first()).toBeHidden();
    const actions = page.locator("#wristbandCard .wb-empty-actions");
    await expect(actions).toBeVisible();
    expect((await actions.boundingBox()).y + (await actions.boundingBox()).height).toBeLessThanOrEqual((await slots.first().boundingBox()).y);
    await assertNoHorizontalOverflow(page);
  });
}

test("touch Add from a fresh library opens the new cell, preserves search and returns after editing", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await goToTab(page, "wristband");
  const library = page.locator('[data-wb-mobile-view="library"]');
  await library.tap();
  await expect(page.locator(".wb-library-format-hint")).toBeVisible();
  const search = page.locator("#wbSearchPlay");
  await search.fill("Buck");
  const add = page.locator("#wbAvailablePlays .wb-add-play-btn");
  await expect(add).toHaveCount(1);
  await add.tap();
  const cell = page.locator('#wristbandGrid [data-cell-idx="0"]');
  await aboveNavigation(page, cell);
  await expect(cell).toBeFocused();
  await expect(cell).toContainText("Buck Sweep");
  await cell.tap();
  const popup = page.locator("#cellPopupOverlay");
  await expect(popup.locator("#cellPopupTitle")).toContainText("#11");
  expect(await popup.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const apply = popup.locator("#cellPopupApplyBtn");
  await expect(apply).toBeInViewport();
  await popup.locator('[data-action="showPlaySelector"]').tap();
  await popup.locator("#cellPlaySearch").fill("Four Verts");
  await popup.locator(".cell-play-option").tap();
  await expect(apply).toBeFocused();
  await expect(popup.locator("#cellPopupPlayName")).toContainText("Four Verts");
  await apply.tap();
  await expect(cell).toBeFocused();
  await expect(cell).toContainText("Four Verts");
  await page.evaluate(() => window.scrollTo(0, 1800));
  await expect(library).toBeInViewport();
  const box = await library.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await aboveNavigation(page, search);
  await expect(search).toHaveValue("Buck");
  await assertNoHorizontalOverflow(page);
});

test("bulk add renders the library once and keeps batch cell selection separate from editing", async ({ page }) => {
  await goToTab(page, "wristband");
  await page.locator('[data-wb-mobile-view="library"]').tap();
  await page.locator("#wbLibrarySelectToggle").tap();
  await page.locator("#wbSelectAllBtn").tap();
  const renders = await page.evaluate(async () => {
    const original = renderWristbandPlays;
    let count = 0;
    renderWristbandPlays = () => { count++; original(); };
    try {
      await addSelectedWbLibraryPlays();
      return count;
    } finally {
      renderWristbandPlays = original;
    }
  });
  expect(renders).toBe(1);
  await expect(page.locator("#wbAddSelectedBtn")).toBeDisabled();
  await page.locator('[data-wb-mobile-view="builder"]').tap();
  await expect(page.locator("#wbStatPlays")).toHaveText("3");
  await page.evaluate(() => toggleWbSelectionMode());
  const first = page.locator(".wb-phone-editor-row").first();
  await first.tap();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#cellPopupOverlay")).toBeHidden();
  await expect(page.locator("#wbBatchCount")).toContainText("1 cell");
  await page.evaluate(() => toggleWbSelectionMode());
  await expect(first).toHaveAttribute("aria-selected", "false");
});

test("phone navigation and five coach actions fit across narrow screens", async ({ page }, info) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays.forEach((play, i) => { play.mediaId = "play:" + i; });
    window.canPublishTeamStream = () => true;
    invalidatePlaybookRuntimeIndex();
    invalidateFilterCache();
    filterPlays();
  });
  const nav = page.locator("#mobilePrimaryNav");
  const actions = page.locator("#pbCards .pb-card-actions--staff").first().locator("button");
  await expect(actions).toHaveCount(5);
  for (const width of [320, 360, 390, 440]) {
    await page.setViewportSize({ width, height: 640 });
    for (const group of [nav.locator("button:visible"), actions]) {
      await expect.poll(() => group.evaluateAll(buttons => buttons.length >= 5 && buttons.every(button => {
        const box = button.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= innerWidth &&
          button.scrollWidth <= button.clientWidth && box.top === buttons[0].getBoundingClientRect().top;
      }))).toBe(true);
    }
    if (width === 360) {
      await aboveNavigation(page, page.locator("#pbCards .pb-card").nth(1));
      await page.screenshot({path: info.outputPath("coach-cards.png"), scale: "css", animations: "disabled"});
    }
  }
  await nav.getByRole("button", { name: "Practice" }).tap();
  await expect(nav.locator('[aria-current="page"]')).toHaveText("Practice");
  await nav.getByRole("button", { name: "Plays" }).tap();
  await expect(nav.locator('[aria-current="page"]')).toHaveText("Plays");
});

test("Edit Sheet opens the current call, supports touch selection and moves, then returns to Field", async ({ page }, info) => {
  await goToTab(page, "script");
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) await addToScript(i % 2, 0);
    window.scrollTo(0, 0);
  });
  await page.locator('#script [data-surface="field"]').tap();
  await page.locator('#mobileScriptCoachNow [data-action="coachNextScriptCall"]').tap();
  const edit = page.locator("#mobileScriptEditToggle");
  await edit.tap();
  await expect(page.locator("#script")).toHaveAttribute("data-controls-mode", "basic");
  const row = page.locator("#scriptPlays .script-item:has(.script-select-tools)").nth(1);
  await expect(row).toContainText("Four Verts");
  await aboveNavigation(page, row);
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 640 });
    await assertNoHorizontalOverflow(page);
    for (const selector of [".script-select-target", ".script-move-menu-btn", ".script-disc-badge"]) {
      const box = await row.locator(selector).boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
  await row.locator(".script-select-target").tap({ position: { x: 4, y: 4 } });
  await expect(row.locator(".bulk-select-cb")).toBeChecked();
  await row.locator(".script-move-menu-btn").tap();
  await page.locator(".script-move-menu button").filter({ hasText: /Move .* up$/ }).tap();
  await expect(row).toContainText("Buck Sweep");
  await expect(page.locator("#mobileScriptCoachCall")).toContainText("Four Verts");
  await page.locator("#scriptPlays .ph-label-input").first().scrollIntoViewIfNeeded();
  await page.screenshot({path: info.outputPath("practice-edit.png"), scale: "css", animations: "disabled"});
  await edit.tap();
  await expect(page.locator("#script")).toHaveAttribute("data-controls-mode", "field");
});

test("phone editor jumps to collapsed sections without losing unsaved changes", async ({ page }, info) => {
  await goToTab(page, "playbook");
  await page.locator(".pb-card-action--edit").first().tap();
  const editor = page.locator("#playEditorOverlay");
  const jump = editor.locator("#playEditorSectionJump");
  await expect(jump).toBeVisible();
  await expect.poll(async () => (await jump.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: info.outputPath("editor.png"), animations: "disabled", scale: "css" });
  await editor.locator("#pe-play").fill("Sweep check");
  await jump.selectOption({ label: "Player Responsibilities" });
  const responsibilities = editor.locator(".pb-resp-toggle");
  await expect(responsibilities).toBeFocused();
  await expect(responsibilities).toHaveAttribute("aria-expanded", "true");
  const rule = editor.locator(".pb-resp-body textarea").first();
  await expect(rule).toBeInViewport();
  await rule.fill("Block the edge");
  await jump.selectOption({ label: "Tags" });
  await expect(editor.locator(".pb-editor-section-toggle").filter({ hasText: "Tags" })).toHaveAttribute("aria-expanded", "true");
  await jump.selectOption({ label: "Core" });
  await expect(editor.locator("#pe-play")).toHaveValue("Sweep check");
  await expect(rule).toHaveValue("Block the edge");
  await jump.selectOption({ label: "Player Responsibilities" });
  await expect(rule).toBeInViewport();
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(editor.locator('[data-action="savePlayEditor"]')).toBeInViewport();
  await assertNoHorizontalOverflow(page);
});

test("phone situation arrows follow the current sheet after jumping and editing", async ({ page }, info) => {
  await goToTab(page, "callsheet");
  const jump = page.locator("#csPhoneJump");
  const prev = page.getByRole("button", { name: "Previous situation", exact: true });
  const next = page.getByRole("button", { name: "Next situation", exact: true });
  // Locator.tap centers sticky controls, scrolling the sheet before touchstart.
  const tapArrow = async button => {
    await aboveNavigation(page, button);
    const box = await button.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };
  const cards = page.locator(".cs-mobile-situation-card");
  for (const side of ["Front", "Back"]) {
    await page.locator("#callsheet" + side + "Btn").tap();
    await jump.selectOption("3");
    await tapArrow(next);
    await expect(cards.nth(4)).toBeFocused();
    await aboveNavigation(page, cards.nth(4).locator("h3"));
    await cards.nth(4).locator(".cs-add-blank-btn").first().tap();
    await tapArrow(prev);
    await expect(cards.nth(3)).toBeFocused();
    await aboveNavigation(page, cards.nth(3).locator("h3"));
    if (side === "Front") await page.screenshot({ path: info.outputPath("situations.png"), animations: "disabled", scale: "css" });
    await page.setViewportSize({ width: 440, height: 956 });
    await jump.selectOption("0");
    await tapArrow(prev);
    await expect(cards.last()).toBeFocused();
    await tapArrow(next);
    await expect(cards.first()).toBeFocused();
    await page.setViewportSize({ width: 360, height: 640 });
  }
  await page.locator("#callsheetIndexCardsBtn").tap();
  await expect(prev).toBeHidden();
  await expect(next).toBeHidden();
});

test("phone assigned play menu offers touch actions and returns focus", async ({ page }, info) => {
  await goToTab(page, "gameplan");
  await page.locator("#gpLibraryList .gp-library-select-target").first().tap();
  await page.locator("#gpPhoneAssign").tap();
  await page.getByRole("dialog", { name: "Add to Box" }).getByRole("button", { name: "Run", exact: true }).tap();
  await page.locator('#gpJumpBar [data-arg="Run"]').tap();
  const row = page.locator('#gpBoxes > [data-box-id="Run"] .gp-box-play').first();
  const actions = row.getByRole("button", { name: "Actions for this play" });
  await expect(actions).toBeInViewport();
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 640 });
    await expect.poll(() => row.evaluate(el => el.scrollWidth <= el.clientWidth &&
      [...el.querySelectorAll("button")].filter(b => b.offsetWidth).every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44))).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("assigned-play.png"), animations: "disabled", scale: "css" });
  await actions.tap();
  const menu = page.locator(".gp-play-context-menu");
  await expect(menu.getByText("Remove from box")).toBeVisible();
  await expect(menu.getByText("Move to box…")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await actions.tap();
  await menu.getByText("Mark for wristband").tap();
  await expect(row.getByRole("checkbox", { name: "Send to wristband" })).toBeChecked();
});
