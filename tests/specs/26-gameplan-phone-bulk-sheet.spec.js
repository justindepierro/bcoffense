// @ts-check
/**
 * T-011e — Game Plan's phone Bulk Actions uses a body-level blocking layer.
 * The sheet must survive Game Plan rerenders and safely nest the existing
 * shared list picker without becoming available at tablet widths.
 */
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a seeded loopback workspace.");

const BULK_FIXTURE_PLAYS = Array.from({ length: 34 }, (_, index) => ({
  id: `phone-bulk-${index + 1}`,
  type: ["Run", "Pass", "Screen", "Quick"][index % 4],
  personnel: ["10", "11", "12"][index % 3],
  formation: ["Trips", "Doubles", "Bunch"][index % 3],
  play: `Phone Bulk Call ${index + 1}`,
  basePlay: ["Buck", "Verts", "Bubble"][index % 3],
  preferredDown: String((index % 3) + 1),
  preferredDistance: ["Short", "Medium", "Long"][index % 3],
}));

async function seedPhoneBulkBoard(page) {
  await page.evaluate((fixture) => {
    plays = fixture.map((play) => ({ ...play }));
    filteredPlays = plays.slice();
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Phone bulk fixture";
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, {
      [_gpActiveOpponentKey()]: board,
    });
    _gpSelected.clear();
    _gpShowBulkSheet = false;
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof renderGamePlan === "function") renderGamePlan();
  }, BULK_FIXTURE_PLAYS);
}

async function readBulkLayerState(page) {
  return page.evaluate(() => {
    const overlay = document.getElementById("gpBulkSheetOverlay");
    const sheet = overlay?.querySelector(".gp-bulk-sheet");
    const body = overlay?.querySelector(".gp-bulk-sheet-body");
    const close = overlay?.querySelector(".gp-bulk-close");
    const rect = (element) => {
      const box = element?.getBoundingClientRect();
      return box ? {
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        left: box.left,
        width: box.width,
        height: box.height,
      } : null;
    };
    return {
      exists: Boolean(overlay),
      parentIsBody: overlay?.parentElement === document.body,
      insideGamePlan: Boolean(document.getElementById("gameplan")?.contains(overlay)),
      layerOpen: overlay?.dataset.layerOpen || "",
      layerActive: overlay?.classList.contains("app-layer-active") || false,
      bodyLocked: document.body.classList.contains("app-layer-locked"),
      scrollOwner: document.body.dataset.scrollOwner || "",
      focusedClose: document.activeElement === close,
      overlayOverflow: overlay ? getComputedStyle(overlay).overflowY : "",
      sheetOverflow: sheet ? getComputedStyle(sheet).overflowY : "",
      bodyOverflow: body ? getComputedStyle(body).overflowY : "",
      overlay: rect(overlay),
      sheet: rect(sheet),
      close: rect(close),
      selected: typeof _gpSelected !== "undefined" ? _gpSelected.size : 0,
    };
  });
}

test.describe("Game Plan phone Bulk Actions layer", () => {
  test("is a managed phone-only body portal that survives bulk rerenders and nests the box picker", async ({ page }, testInfo) => {
    test.skip(
      !["iphone", "phone-narrow"].includes(testInfo.project.name),
      "This flow requires a phone-sized touch viewport.",
    );

    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedPhoneBulkBoard(page);
    await goToTab(page, "gameplan");

    const trigger = page.locator("#gpBulkSheetTrigger");
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    await trigger.click();

    const overlay = page.locator("#gpBulkSheetOverlay");
    const close = overlay.locator(".gp-bulk-close");
    const addSelected = overlay.locator('[data-action="assignSelectedToGamePlanBox"]');
    await expect(overlay).toBeVisible();
    await expect(close).toBeFocused();
    await expect(addSelected).toBeDisabled();
    // The production sheet has a short bottom-up transition. Inspect settled
    // safe geometry rather than its intentionally off-canvas first frame.
    await page.waitForTimeout(230);
    const opened = await readBulkLayerState(page);
    expect(opened.parentIsBody).toBe(true);
    expect(opened.insideGamePlan).toBe(false);
    expect(opened.layerOpen).toBe("true");
    expect(opened.layerActive).toBe(true);
    expect(opened.bodyLocked).toBe(true);
    expect(opened.scrollOwner).toBe("layer");
    expect(opened.overlayOverflow).toBe("hidden");
    expect(opened.sheetOverflow).toBe("hidden");
    expect(opened.bodyOverflow).toBe("auto");
    expect(opened.close?.width || 0).toBeGreaterThanOrEqual(44);
    expect(opened.close?.height || 0).toBeGreaterThanOrEqual(44);
    expect(opened.sheet?.bottom || 0).toBeLessThanOrEqual((opened.overlay?.bottom || 0) + 1);

    // This action renders Game Plan again. The sheet must remain a live,
    // managed layer above that newly replaced board root.
    await overlay.locator('[data-action="gpSelectAllVisible"]').click();
    await expect.poll(async () => (await readBulkLayerState(page)).selected).toBe(BULK_FIXTURE_PLAYS.length);
    const afterRerender = await readBulkLayerState(page);
    expect(afterRerender.layerOpen).toBe("true");
    expect(afterRerender.parentIsBody).toBe(true);
    await expect(overlay).toBeVisible();
    await expect(addSelected).toBeEnabled();

    // Existing `showListPicker()` is deliberately nonexclusive, so it layers
    // above (rather than destroys) the still-open Bulk Actions sheet.
    await overlay.locator('[data-action="gpAddAllVisibleToBox"]').click();
    const picker = page.locator(".custom-modal-overlay.visible").last();
    await expect(picker).toBeVisible();
    await expect(picker.getByRole("dialog", { name: /Add Visible to Box/i })).toBeVisible();
    expect((await readBulkLayerState(page)).layerOpen).toBe("true");
    await picker.getByRole("button", { name: "Cancel" }).click();
    await expect(picker).toBeHidden();
    await expect(overlay).toBeVisible();

    await overlay.locator('[data-action="gpClearLibrarySelection"]').click();
    await close.click();
    await expect(overlay).toBeHidden();
    const firstPlay = page.locator("#gpLibraryList .gp-play-row-checkbox").first();
    const selectedPlay = await firstPlay.evaluate((checkbox) => _gpFindPlayBySig(checkbox.dataset.arg).play);
    await firstPlay.check();
    await trigger.click();
    await addSelected.click();
    await expect(picker.getByRole("dialog", { name: "Add to Box" })).toBeVisible();
    await picker.getByRole("button", { name: "Run", exact: true }).click();
    await expect(picker).toBeHidden();
    const runBox = page.locator('#gpBoxes > [data-box-id="Run"]');
    await expect(runBox.locator(".gp-box-play")).toHaveCount(1);
    expect(await page.evaluate(() => _gpLoadBoards()[_gpActiveOpponentKey()].assignments.Run.map((play) => play.play)))
      .toEqual([selectedPlay]);
    await expect(addSelected).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(overlay).toBeHidden();
    await expect.poll(() => page.evaluate(() => ({
      focused: document.activeElement?.id || "",
      locked: document.body.classList.contains("app-layer-locked"),
      scrollOwner: document.body.dataset.scrollOwner || "",
    }))).toMatchObject({ focused: "gpBulkSheetTrigger", locked: false });
    expect((await page.evaluate(() => document.body.dataset.scrollOwner || ""))).not.toBe("layer");

    // A genuine backdrop click has the same explicit close path and focus
    // return; the close button is not a toggle hidden in the board root.
    await trigger.click();
    await expect(overlay).toBeVisible();
    await overlay.click({ position: { x: 8, y: 8 } });
    await expect(overlay).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id || "")).toBe("gpBulkSheetTrigger");
    await assertNoHorizontalOverflow(page);
  });

  test("cleans up on tab change and cannot open at a tablet width", async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "iphone",
      "One representative phone project covers lifecycle cleanup.",
    );

    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedPhoneBulkBoard(page);
    await goToTab(page, "gameplan");
    await page.locator("#gpBulkSheetTrigger").click();
    await expect(page.locator("#gpBulkSheetOverlay")).toBeVisible();

    await goToTab(page, "playbook");
    await expect(page.locator("#gpBulkSheetOverlay")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => ({
      locked: document.body.classList.contains("app-layer-locked"),
      scrollOwner: document.body.dataset.scrollOwner || "",
    }))).toMatchObject({ locked: false });

    await page.setViewportSize({ width: 810, height: 1080 });
    await page.waitForTimeout(120);
    await goToTab(page, "gameplan");
    await expect(page.locator("#gpBulkSheetTrigger")).toBeHidden();
    const tabletOpenResult = await page.evaluate(() => openGamePlanBulkSheet());
    expect(tabletOpenResult).toBe(false);
    await expect(page.locator("#gpBulkSheetOverlay")).toHaveCount(0);
  });
});

test("phone bucket actions fit the board and keep Add Play, sort, reorder, and print reachable", async ({ page, browserName }, testInfo) => {
  test.skip(!["iphone", "phone-narrow", "webkit-iphone"].includes(testInfo.project.name), "Phone Game Plan layout.");

  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await seedPhoneBulkBoard(page);
  await page.evaluate(() => {
    const board = _gpEnsureBoard();
    board.assignments.Run = plays.slice(0, 2);
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board });
  });
  await page.locator("#mobilePrimaryNav [data-mobile-more]").click();
  await page.locator('#mobilePrimaryMoreOverlay [data-arg="gameplan"]').click();

  const bucket = page.locator('#gpBoxes > [data-box-id="Run"]');
  const header = bucket.locator(".gp-box-header");
  const add = header.getByRole("button", { name: /Add Play/ });
  const more = header.getByRole("button", { name: /More/ });
  const options = header.getByRole("group", { name: /More actions for/ });
  const firstAction = options.getByRole("button", { name: /Suggest/ });
  await expect(add).toHaveCount(1);
  await expect(header.locator(".gp-box-actions:not(.gp-box-tablet-actions)")).toBeHidden();
  await expect(options).toBeHidden();

  await add.click();
  const addDialog = page.getByRole("dialog", { name: "Add Play" });
  await expect(addDialog).toBeVisible();
  await addDialog.getByRole("button", { name: "Cancel" }).click();

  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(more).toBeFocused();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(firstAction).toBeFocused();

  const geometry = await options.evaluate((group) => ({
    clipped: group.scrollWidth > group.clientWidth,
    targets: [...group.querySelectorAll("button, select")].map((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { width, height };
    }),
  }));
  expect(geometry.clipped).toBe(false);
  expect(geometry.targets.length).toBeGreaterThan(10);
  for (const target of geometry.targets) {
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
  }

  const sort = options.getByRole("combobox", { name: "Sort plays in this box" });
  await sort.selectOption("formation");
  await expect(sort).toHaveValue("formation");
  await options.getByRole("button", { name: /Move down/ }).click();
  await expect(page.locator("#gpBoxes > .gp-box:not(.gp-box-holding)").first()).toHaveAttribute("data-box-id", "Pass");

  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(more).toBeFocused();
  await page.locator("#pageActionsFab").click();
  const actions = page.locator("#pageActionsSheet");
  await expect(actions.getByText("Save", { exact: true })).toBeVisible();
  await actions.getByText("Print", { exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Print Game Plan Board" })).toBeVisible();
  await page.locator("#gpPrintCancel").click();
  await assertNoHorizontalOverflow(page);
});
