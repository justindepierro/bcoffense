const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Call Sheet.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
});

async function openDisplay(page) {
  await page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true }).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: /^Display\b/ }).click();
}

test("Call Sheet preset removal targets the named preset and restores keyboard focus", async ({ page }) => {
  const keepKey = "user_1000";
  const deleteKey = "user_2000";
  await page.evaluate(({ keepKey, deleteKey }) => {
    storageManager.set(STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS, [
      { key: keepKey, name: "Keep this preset", opts: {}, savedAt: "2026-10-01T00:00:00Z" },
      { key: deleteKey, name: "Remove this preset", opts: {}, savedAt: "2026-10-02T00:00:00Z" },
    ]);
    refreshPresetDropdown();
  }, { keepKey, deleteKey });
  await openDisplay(page);
  const preset = page.getByRole("combobox", { name: "Preset", exact: true });
  await preset.focus();
  await preset.selectOption("__manage");
  const dialog = page.getByRole("dialog", { name: /Manage Display Presets/ });
  const remove = dialog.locator(".cs-template-item", { hasText: "Remove this preset" }).getByRole("button");
  await expect(remove).toBeVisible();

  await page.evaluate(() => {
    const key = STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS;
    storageManager.set(key, storageManager.get(key, []).reverse());
    const set = storageManager.set;
    storageManager.set = function (record, ...args) {
      if (record === key) {
        this.set = set;
        return false;
      }
      return set.call(this, record, ...args);
    };
  });

  await remove.focus();
  await remove.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Could not delete the display preset.");
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS, []).map((entry) => entry.key))).toEqual([keepKey]);
  await expect(dialog).toBeVisible();
  await expect(remove).toHaveCount(0);
  const remaining = dialog.getByRole("button", { name: "Delete display preset Keep this preset" });
  await expect(remaining).toBeFocused();
  await expect(page.locator(".toast.show")).toContainText('Deleted "Remove this preset"');
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(preset).toBeFocused();
  await expect(preset.locator("option", { hasText: "Keep this preset" })).toHaveCount(1);
  await expect(preset.locator("option", { hasText: "Remove this preset" })).toHaveCount(0);

  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await openDisplay(page);
  await expect(preset.locator("option", { hasText: "Keep this preset" })).toHaveCount(1);
  await expect(preset.locator("option", { hasText: "Remove this preset" })).toHaveCount(0);
  await preset.selectOption("__manage");
  await remaining.click();
  await expect(dialog).toHaveCount(0);
  await expect(preset).toBeFocused();
  await expect(preset.locator('option[value="__manage"]')).toHaveCount(0);
});

test("Call Sheet wraps styled calls and preserves note drafts through personnel and display changes", async ({ page }, testInfo) => {
  const longCall = `Counter ${"ReplayCheck".repeat(8)} wide away from strength`;
  await page.evaluate(async (play) => {
    const source = {
      id: "display-long-call", personnel: "11", formation: "Trips", play, oneWord: "Lightning",
      shift: "Slide", motion: "Orbit", lineCall: "Mike",
      personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: "Heavy" } }],
    };
    const neighbor = { id: "display-neighbor", personnel: "11", formation: "Trips", play: "Power", oneWord: "Thunder", motion: "Jet" };
    plays = [source, neighbor];
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    callSheet["2nd-medium"].left = [{ ...source }];
    callSheet["2nd-medium"].right = [{ ...neighbor }];
    saveCallSheet();
    renderCallSheet();
  }, longCall);

  const drawer = page.locator("#csDisplayPanel");
  const paired = page.locator('.cs-column-mode-btn[data-arg="2nd-medium"]');
  const row = page.locator('#callSheetGrid .callsheet-play[data-category="2nd-medium"][data-hash="left"][data-index="0"]');
  const right = page.locator('#callSheetGrid .callsheet-play[data-category="2nd-medium"][data-hash="right"][data-index="0"]');
  const call = row.locator(".play-text");
  await openDisplay(page);
  const preset = drawer.getByRole("combobox", { name: "Preset", exact: true });
  await preset.selectOption("__gameday");
  await expect(drawer.locator("#callsheetUseSquares")).toBeChecked();
  await preset.selectOption("__print_friendly");
  await expect(drawer.locator("#callsheetUseSquares")).not.toBeChecked();
  await expect(drawer.locator("#callsheetBoldShifts")).toBeChecked();
  await preset.selectOption("__print_large_3col");
  await expect(drawer.locator("#callsheetShowMotion")).not.toBeChecked();
  await expect(drawer.locator("#callsheetShowLineCall")).toBeChecked();
  await preset.selectOption("__all");
  for (const id of ["callsheetBoldShifts", "callsheetRedShifts", "callsheetItalicMotions", "callsheetRedMotions", "callsheetForceUppercase"]) {
    await drawer.locator(`#${id}`).check();
  }
  await drawer.locator("#callsheetFont").selectOption("playbook");
  await drawer.getByRole("checkbox", { name: "Cell Notes", exact: true }).uncheck();
  await page.keyboard.press("Escape");
  await expect(call).toContainText(longCall.toUpperCase());
  await expect(call.locator(".cs-red-text b")).toHaveText("SLIDE");
  await expect(call.locator(".cs-red-text i")).toHaveText("ORBIT");
  await expect(call.locator(".cs-line-call")).toHaveText("[MIKE]");
  await expect(call).toHaveCSS("font-family", /IBM Plex Mono/);

  const pairedLayout = await call.evaluate((element) => {
    const { width } = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const bounds = element.getBoundingClientRect();
    const lines = [...range.getClientRects()];
    return {
      width,
      lineCount: new Set(lines.map((line) => Math.round(line.top))).size,
      contained: lines.every((line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1),
    };
  });
  expect(pairedLayout.lineCount).toBeGreaterThan(1);
  expect(pairedLayout.contained).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("paired-full-call.png"), animations: "disabled", scale: "css" });
  await paired.click();
  await expect(paired).toHaveAttribute("title", "Use left/right hash columns");
  expect((await call.boundingBox()).width).toBeGreaterThan(pairedLayout.width);
  await expect(right).toBeVisible();
  await expect(call).toContainText("AWAY FROM STRENGTH");
  await paired.click();
  await expect(paired).toHaveAttribute("title", "Use one full-width sequence column");

  const menu = page.locator(".cs-context-menu");
  const note = menu.locator("#csCellNote");
  const noteText = "Only from the left hash";
  await row.getByRole("button", { name: /^Format/ }).click();
  await note.fill(noteText);
  await menu.locator("#csPersonnelVariant").selectOption("heavy");
  await expect(note).toHaveValue(noteText);
  const override = menu.getByRole("button", { name: "Force full call even when global one-word is on" });
  await override.click();
  await expect(override).toHaveAttribute("aria-pressed", "true");
  await expect(note).toHaveValue(noteText);
  const actions = page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true });
  await actions.click();
  await expect(page.locator(".toast.show").filter({ hasText: "Save or discard the cell note" })).toBeVisible();
  await expect(note).toHaveValue(noteText);
  await expect(page.locator("#pageActionsSheet")).toHaveAttribute("aria-hidden", "true");
  await note.press("Enter");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(row.getByRole("img", { name: `Play note: ${noteText}` })).toBeVisible();

  await openDisplay(page);
  await drawer.getByRole("checkbox", { name: "One Word", exact: true }).check();
  await drawer.getByRole("checkbox", { name: "Cell Notes", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(right.locator(".cs-one-word-call")).toHaveText("THUNDER");
  await expect(call.locator(".cs-one-word-call")).toHaveCount(0);
  await expect(call).toContainText("HEAVY");
  await expect(call).toContainText("AWAY FROM STRENGTH");
  await expect(row.locator(".cs-cell-note")).toHaveText(noteText);
  await page.screenshot({ path: testInfo.outputPath("row-override-with-note.png"), animations: "disabled", scale: "css" });

  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await expect(right.locator(".cs-one-word-call")).toHaveText("THUNDER");
  await expect(call).toContainText("HEAVY");
  await expect(row.locator(".cs-cell-note")).toHaveText(noteText);
});
