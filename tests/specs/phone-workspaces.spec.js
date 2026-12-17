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
  const y = await page.evaluate(() => window.scrollY);
  await title.tap();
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
