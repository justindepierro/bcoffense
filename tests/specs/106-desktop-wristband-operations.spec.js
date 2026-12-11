const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const grid = (page) => page.locator("#wristbandGrid");
const cell = (page, index) => grid(page).locator(`[data-cell-idx="${index}"]`);
const card = (page, name) => page.getByRole("tablist", { name: "Wristband cards" }).getByRole("tab", { name });
const batch = (page) => page.locator("#wbBatchBar");
const actions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible');
const findDialog = (page) => page.getByRole("dialog", { name: "Find and Replace Plays", exact: true });
const editor = (page) => page.locator("#cellPopupOverlay");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop Wristband workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await page.locator('#wristband [data-action="startClassicWristband"][data-arg="3"]').click();
  await page.evaluate(async () => {
    const makePlay = (id, play, extra = {}) => ({ id, play, type: "Run", formation: "Trips", personnel: "11", ...extra });
    plays = [makePlay("ops-jet", "Jet (B) Jet (B)", {
      personnelVariants: [{ id: "ops-heavy", personnel: "22", overrides: { formation: "Heavy Trips" } }],
    }), makePlay("ops-decoy", "Jet B Decoy"),
      makePlay("ops-counter", "Counter Left", { cellNote: "Keep counter note" }), makePlay("ops-power", "Power Hold"),
      makePlay("ops-anchor", "Anchor Lock"), makePlay("ops-sweep", "jet (b) Sweep"), makePlay("ops-can", "Can Alert")];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed the playbook");
    const opening = createEmptyWristbandCardData();
    const closing = createEmptyWristbandCardData();
    opening[0] = { ...plays[0] };
    opening[1] = { ...plays[1] };
    opening[3] = { ...plays[2] };
    opening[6] = { ...plays[3] };
    closing[0] = { ...plays[4] };
    closing[3] = { ...plays[5] };
    wristbandCards = [
      { id: "ops-opening", name: "Opening", data: opening },
      { id: "ops-closing", name: "Closing", data: closing, merges: [0] },
    ];
    currentCardIndex = 0;
    cellCustomizations = { "0-3": { borderColor: "#dc3545" }, "0-6": { borderColor: "#007bff" }, "1-3": { customWriteIn: "Keep this note" } };
    refreshWristbandCardView();
  });
});

async function openAction(page, name) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).press("Enter");
}

async function saveAndReload(page, name) {
  await page.getByTestId("save-wristband").press("Enter");
  const save = page.getByRole("dialog", { name: "Save Wristband As", exact: true });
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(save).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "wristband");
  const landingLibrary = page.locator('#wristband [data-action="openSavedWristbandManager"]:visible');
  if (await landingLibrary.isVisible()) await landingLibrary.press("Enter");
  else await openAction(page, "Load");
  const library = page.locator("#wbSavedManagerOverlay");
  await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
}

test("Find and Replace applies literal text to the exact calls after confirming", async ({ page }) => {
  await cell(page, 0).press("Enter");
  await editor(page).getByRole("combobox", { name: "Active personnel variant" }).selectOption("ops-heavy");
  await editor(page).getByRole("button", { name: "Apply", exact: true }).press("Enter");
  await expect(cell(page, 0)).toContainText("Heavy Trips Jet (B) Jet (B)");
  await openAction(page, "Find/Replace");
  const dialog = findDialog(page);
  const find = dialog.getByRole("textbox", { name: "Find Play:" });
  const replace = dialog.getByRole("combobox", { name: "Replace With:" });
  const run = dialog.getByRole("button", { name: "Replace All", exact: true });
  await expect(find).toBeFocused();
  await run.press("Enter");
  await expect(page.locator(".toast")).toContainText("Enter a play name to find");
  await find.fill("miss (Q)");
  await replace.fill("<Flip> $&");
  await run.press("Enter");
  await expect(page.locator(".toast")).toContainText('No plays found matching "miss (Q)"');

  await find.fill("jet (B)");
  await run.press("Enter");
  const confirmation = page.getByRole("dialog", { name: "Find & Replace", exact: true });
  await expect(confirmation).toContainText("Replace 2 plays");
  await expect(confirmation).toContainText('with "<Flip> $&"');
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(run).toBeFocused();
  await expect(cell(page, 0)).toContainText("Jet (B) Jet (B)");

  await run.press("Enter");
  await confirmation.getByRole("button", { name: "Replace All", exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(cell(page, 0)).toContainText("Heavy Trips <Flip> $& <Flip> $&", { timeout: 3500 });
  await expect(cell(page, 1)).toContainText("Jet B Decoy");
  await expect(actions(page)).toBeFocused();
  await card(page, /^Closing/).press("Enter");
  await expect(cell(page, 3)).toContainText("<Flip> $& Sweep");
  await expect(cell(page, 3)).toContainText("Keep this note");
  await page.locator("#wristbandUndoBtn").press("Enter");
  await expect(cell(page, 0)).toContainText("Jet (B) Jet (B)");
  await page.locator("#wristbandRedoBtn").press("Enter");
  await expect(card(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 3)).toContainText("<Flip> $& Sweep");
  await card(page, /^Opening/).press("Enter");
  await expect(cell(page, 0)).toContainText("<Flip> $& <Flip> $&");
  await saveAndReload(page, "Literal Replacements");
  await card(page, /^Closing/).press("Enter");
  await expect(cell(page, 3)).toContainText("<Flip> $& Sweep");
  await expect(cell(page, 3)).toContainText("Keep this note");
  await card(page, /^Opening/).press("Enter");
  await expect(cell(page, 0)).toContainText("Heavy Trips <Flip> $& <Flip> $&");
});

test("Find and Replace contains focus and returns to Actions after Escape", async ({ page }) => {
  await openAction(page, "Find/Replace");
  const dialog = findDialog(page);
  const find = dialog.getByRole("textbox", { name: "Find Play:" });
  const close = dialog.getByRole("button", { name: "Close find and replace modal" });
  await expect(find).toBeFocused();
  await find.click();
  await expect(dialog).toBeVisible();
  await expect(find).toBeFocused();
  // Native Tab stops depend on the browser's keyboard navigation preference.
  await close.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Replace All", exact: true })).toBeFocused({ timeout: 3500 });
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(actions(page)).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  await openAction(page, "Find/Replace");
  await dialog.click({ position: { x: 4, y: 4 } });
  await expect(dialog).toBeHidden();
  await expect(actions(page)).toBeFocused();
});

test("Dragging highlights the exact drop cell, swaps styles, and cleans up", async ({ page }) => {
  await grid(page).evaluate((element) => {
    element.addEventListener("dragover", (event) => {
      const target = event.target.closest("[data-cell-idx]");
      if (!target) return;
      const dragging = element.querySelector(".dragging")?.dataset.cellIdx;
      window.__wbOperationDragOver = { dragging, target: target.dataset.cellIdx, highlighted: target.classList.contains("drag-over") };
    });
  });
  await cell(page, 3).dragTo(cell(page, 6));
  expect(await page.evaluate(() => window.__wbOperationDragOver)).toEqual({ dragging: "3", target: "6", highlighted: true });
  await expect(cell(page, 3)).toContainText("Power Hold");
  await expect(cell(page, 3)).toHaveCSS("border-top-color", "rgb(0, 123, 255)");
  await expect(cell(page, 6)).toContainText("Counter Left");
  await expect(cell(page, 6)).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  await expect(grid(page)).not.toHaveClass(/drag-over/);
  await expect(page.locator("#wristband :is(.dragging, .drag-over)")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cell(page, 3)).toContainText("Counter Left");
  await page.keyboard.press("ControlOrMeta+y");
  await expect(cell(page, 3)).toContainText("Power Hold");
  await cell(page, 3).dragTo(card(page, /^Closing/));
  await expect(page.locator("#wristband :is(.dragging, .drag-over)")).toHaveCount(0);
  await card(page, /^Closing/).press("Enter");
  await expect(cell(page, 6)).toContainText("Power Hold");
  await expect(cell(page, 6)).toHaveCSS("border-top-color", "rgb(0, 123, 255)");
  await cell(page, 0).dragTo(cell(page, 9));
  await expect(cell(page, 9)).toContainText("Anchor Lock");
  await expect(cell(page, 0)).toHaveAccessibleName(/empty/);
  await expect(cell(page, 1)).toHaveCount(0);
});

test("A copied call uses the live Can link to confirm a merge over an occupied neighbor", async ({ page }) => {
  await saveAndReload(page, "Saved Can Merge");
  await cell(page, 1).click({ modifiers: ["Shift"] });
  await expect(batch(page)).toContainText("1 cell selected");
  await cell(page, 0).press("Enter");
  await editor(page).locator('#cellPopupPlayInfo [data-arg="can"]').press("Enter");
  const picker = page.locator("#playRelationPickerOverlay");
  await picker.locator("#playRelationSearch").fill("Can Alert");
  await picker.getByRole("option", { name: /Can Alert/ }).click();
  await expect(picker).toBeHidden();
  await expect(cell(page, 0).locator(".play-can-line")).toContainText("Can Alert");
  const merge = editor(page).getByRole("button", { name: "Merge Can into next cell", exact: true });
  await expect(merge).toBeVisible({ timeout: 3500 });
  await merge.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Merge Can cell", exact: true });
  await expect(confirm).toContainText("The play in the cell to the right will be removed");
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(merge).toBeFocused();
  await expect(cell(page, 1)).toContainText("Jet B Decoy");
  await expect(cell(page, 1)).toHaveAttribute("aria-selected", "true");
  await merge.press("Enter");
  await confirm.getByRole("button", { name: "Merge", exact: true }).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toBeFocused();
  await expect(cell(page, 1)).toHaveCount(0);
  await expect(batch(page)).toBeHidden({ timeout: 3500 });
  await page.locator("#wristbandUndoBtn").press("Enter");
  await expect(cell(page, 1)).toContainText("Jet B Decoy");
  await page.locator("#wristbandRedoBtn").press("Enter");
  await expect(cell(page, 1)).toHaveCount(0);
  await cell(page, 0).press("Enter");
  await editor(page).getByRole("button", { name: "Unmerge cells", exact: true }).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 1)).toHaveAccessibleName(/empty/);
});

test("Batch selection, Apply, move and clear keep numbered slots and styles through history and reload", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const almostFull = createEmptyWristbandCardData();
    for (let index = 0; index < almostFull.length - 1; index++) almostFull[index] = { ...plays[4] };
    wristbandCards.push({ id: "ops-nearly-full", name: "Nearly Full", data: almostFull });
    refreshWristbandCardView();
  });

  await cell(page, 6).click({ modifiers: ["Shift"] });
  await cell(page, 3).press("s");
  await expect(batch(page)).toContainText("2 cells selected");
  await expect(cell(page, 3)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 6)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toHaveAttribute("aria-selected", "false");
  await batch(page).getByRole("button", { name: "Mint background", exact: true }).press("Enter");
  await batch(page).getByLabel("Marker:").selectOption("$");
  await batch(page).getByLabel("Personnel:").fill("Heavy Group");
  await batch(page).getByLabel("Pre Shift:").fill("Walkover");
  await batch(page).getByRole("button", { name: "Apply", exact: true }).press("Enter");
  await expect(batch(page)).toBeHidden();
  await expect(cell(page, 3)).toHaveCSS("background-color", "rgb(238, 255, 249)");
  await expect(cell(page, 6)).toHaveCSS("background-color", "rgb(220, 252, 231)");
  for (const selected of [3, 6]) {
    await expect(cell(page, selected)).toContainText(/💲.*Heavy Group.*Walkover/);
  }
  await expect(cell(page, 0)).not.toContainText("Heavy Group");
  await expect(cell(page, 3)).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  await expect(cell(page, 6)).toHaveCSS("border-top-color", "rgb(0, 123, 255)");

  await openAction(page, "Select Cells");
  await expect(page.locator("#wristband")).toHaveClass(/wb-selection-mode/);
  await cell(page, 6).press("Space");
  await cell(page, 3).press("Enter");
  await expect(batch(page)).toContainText("2 cells selected");
  await card(page, /^Closing/).press("Enter");
  await cell(page, 3).press("s");
  await card(page, /^Opening/).press("Enter");
  await expect(batch(page)).toContainText("3 cells selected");
  const destination = batch(page).getByLabel("Move to:");
  const move = batch(page).getByRole("button", { name: "Move", exact: true });
  await destination.selectOption({ label: "Nearly Full" });
  await move.press("Enter");
  await expect(page.locator(".toast")).toContainText("Nearly Full needs 2 more empty cells");
  await expect(batch(page)).toContainText("3 cells selected");
  await expect(cell(page, 6)).toContainText("Power Hold");
  await expect(cell(page, 3)).toContainText("Counter Left");
  await destination.selectOption({ label: "Closing" });
  await page.screenshot({ path: testInfo.outputPath("bulk-move-selection.png"), animations: "disabled", scale: "css" });
  await move.press("Enter");
  await expect(batch(page)).toBeHidden();
  await expect(card(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 1)).toHaveCount(0);
  await expect(cell(page, 6)).toHaveAccessibleName(/B13, .*Power Hold/);
  await expect(cell(page, 9)).toHaveAccessibleName(/B14, .*Counter Left/);
  await expect(cell(page, 6)).toHaveCSS("border-top-color", "rgb(0, 123, 255)");
  await expect(cell(page, 9)).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  await expect(cell(page, 9)).toContainText(/Heavy Group.*Walkover/);

  await page.locator("#wristbandUndoBtn").press("Enter");
  await expect(card(page, /^Opening/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 3)).toContainText("Counter Left");
  await page.locator("#wristbandRedoBtn").press("Enter");
  await expect(card(page, /^Closing/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 9)).toContainText("Counter Left");
  await cell(page, 6).press("ControlOrMeta+a");
  await expect(batch(page)).toContainText("59 cells selected");
  await batch(page).locator('[data-action="clearBatchSelect"]').press("Enter");
  await expect(batch(page)).toBeHidden();
  await cell(page, 6).press("s");
  await cell(page, 9).press("s");
  await batch(page).getByRole("button", { name: "Clear Selected", exact: true }).press("Enter");
  await expect(cell(page, 6)).toHaveAccessibleName(/B13, empty/);
  await expect(cell(page, 9)).toHaveAccessibleName(/B14, empty/);
  await expect(cell(page, 3)).toContainText("jet (b) Sweep");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cell(page, 6)).toContainText("Power Hold");
  await page.keyboard.press("ControlOrMeta+y");
  await expect(cell(page, 6)).toHaveAccessibleName(/empty/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cell(page, 6)).toContainText("Power Hold");

  await saveAndReload(page, "Bulk Operations Audit");
  await card(page, /^Closing/).press("Enter");
  await expect(cell(page, 6)).toHaveAccessibleName(/B13, .*Power Hold/);
  await expect(cell(page, 9)).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  await expect(cell(page, 9)).toContainText(/Heavy Group.*Walkover/);
  await expect(cell(page, 1)).toHaveCount(0);
  await card(page, /^Opening/).press("Enter");
  await expect(cell(page, 3)).toHaveAccessibleName(/empty/);
  await expect(cell(page, 6)).toHaveAccessibleName(/empty/);
});

test("Sort & Organize reorders visible calls by printed slot and keeps cell formatting", async ({ page }) => {
  await openAction(page, "Sort & Organize");
  const sort = page.getByRole("dialog", { name: "Sort & Organize", exact: true });
  await sort.getByRole("combobox", { name: "Sort field" }).selectOption("play");
  await sort.getByRole("button", { name: "Apply Sort", exact: true }).press("Enter");
  await sort.getByRole("button", { name: "Close wristband settings" }).press("Enter");
  await expect(sort).toBeHidden();
  await expect(cell(page, 0)).toHaveAccessibleName(/A11, .*Counter Left/);
  await expect(cell(page, 0)).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  await expect(cell(page, 9)).toHaveAccessibleName(/A14, .*Power Hold/);
  await expect(cell(page, 9)).toHaveCSS("border-top-color", "rgb(0, 123, 255)");
  await card(page, /^Closing/).press("Enter");
  await expect(cell(page, 0)).toHaveAccessibleName(/B11, .*Anchor Lock/);
  await expect(cell(page, 1)).toHaveCount(0);
  await expect(cell(page, 3)).toContainText("Keep this note");
});

test("Bulk actions stay visible while selecting and scrolling a full 60-slot card", async ({ page }, info) => {
  await page.evaluate(() => {
    const card = wristbandCards[currentCardIndex];
    card.data = card.data.map((entry, index) => entry || { ...plays[4], play: `Anchor ${index + 1}` });
    refreshWristbandCardView();
  });
  await expect(grid(page).locator('[data-drag="wbCell"].filled')).toHaveCount(60);
  await cell(page, 0).click({ modifiers: ["Shift"] });
  await cell(page, 3).press("s");
  await expect(batch(page)).toContainText("2 cells selected");
  await expect(page.locator(".toast.show").filter({ hasText: /^Logged in as / })).toHaveCount(0);
  const apply = batch(page).getByRole("button", { name: "Apply", exact: true });
  const move = batch(page).getByRole("button", { name: "Move", exact: true });
  const clear = batch(page).getByRole("button", { name: "Clear Selected", exact: true });
  const expectActionsVisible = async () => {
    for (const button of [apply, move, clear]) {
      await expect.soft(button).toBeInViewport({ ratio: 1, timeout: 1500 });
    }
  };
  await expectActionsVisible();
  await page.screenshot({ path: info.outputPath("bulk-actions-wide.png"), animations: "disabled", scale: "css" });
  await page.setViewportSize({ width: 1181, height: 630 });
  await expectActionsVisible();
  await page.screenshot({ path: info.outputPath("bulk-actions-short.png"), animations: "disabled", scale: "css" });

  const preview = page.locator("#wristband .wristband-preview");
  const bounds = await preview.boundingBox();
  await page.mouse.move(bounds.x + 20, bounds.y + bounds.height - 40);
  await page.mouse.wheel(0, 515);
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(50);
  await expect(cell(page, 59)).toBeInViewport();
  await cell(page, 59).click({ modifiers: ["Shift"] });
  await expect(batch(page)).toContainText("3 cells selected");
  await cell(page, 59).click({ modifiers: ["Shift"] });
  await expect(batch(page)).toContainText("2 cells selected");
  await expectActionsVisible();
  await page.screenshot({ path: info.outputPath("bulk-actions-scrolled.png"), animations: "disabled", scale: "css" });

  await clear.click();
  await expect(batch(page)).toBeHidden();
  await expect(cell(page, 0)).toHaveAccessibleName(/empty/);
  await expect(cell(page, 3)).toHaveAccessibleName(/empty/);
  await expect(cell(page, 59)).toContainText("Anchor 60");
});
