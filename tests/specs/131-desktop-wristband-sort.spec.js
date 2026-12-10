const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const actions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible');
const layer = (page) => page.getByRole("dialog", { name: "Sort & Organize", exact: true });
const criterion = (page, index) => layer(page).getByRole("listitem").nth(index);
const field = (page, index) => criterion(page, index).getByRole("combobox", { name: "Sort field" });
const button = (page, name) => layer(page).getByRole("button", { name, exact: true });
const direction = (page, index) => criterion(page, index).locator(".sort-dir-btn");
const preset = (page) => layer(page).locator("#sortPresetDropdown");
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const cell = (page, index) => page.locator(`#wristbandGrid [data-cell-idx="${index}"]`);
const cardTab = (page, name) => page.getByRole("tablist", { name: "Wristband cards" }).getByRole("tab", { name });
const toast = (page, text) => page.locator(".toast", { hasText: text }).last();

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop Wristband workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await page.getByRole("button", { name: /^Classic Wristband/ }).press("Enter");
  await page.evaluate(async () => {
    const play = (id, name) => ({ id, play: name, type: "Run", personnel: "11", formation: "Trips" });
    const zulu = { ...play("sort-zulu", "Zulu Sweep"),
      personnelVariants: [{ id: "sort-heavy", personnel: "22", overrides: { formation: "Heavy Trips" } }] };
    plays = [zulu, play("sort-beta", "Beta Toss"), play("sort-gamma", "Gamma Counter"), play("sort-ace", "Ace Read")];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    const data = createEmptyWristbandCardData();
    const second = createEmptyWristbandCardData();
    [data[0], data[3], data[8]] = plays;
    second[7] = plays[3];
    wristbandCards = [
      { id: "sort-fixture", name: "Sort Audit", data },
      { id: "sort-second", name: "Second Card", data: second },
    ];
    currentCardIndex = 0;
    cellCustomizations = {
      "0-0": { personnelVariantId: "sort-heavy", borderColor: "#dc3545" },
      "1-6": { customWriteIn: "Keep this note" },
    };
    refreshWristbandEditorView();
  });
});

async function openSort(page) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Sort & Organize", exact: true }).press("Enter");
  await expect(layer(page)).toBeVisible();
}

async function namePreset(page, name) {
  await layer(page).locator('[data-action="saveSortPreset"]').press("Enter");
  const prompt = dialog(page, "Save Sort Preset");
  await prompt.getByRole("textbox").fill(name);
  await prompt.getByRole("textbox").press("Enter");
  await expect(prompt).toBeHidden();
}

async function addTwoCriteria(page) {
  await expect(field(page, 0)).toHaveValue("personnel");
  await button(page, "+ Add Sort Field").press("Enter");
  await field(page, 1).selectOption("play");
}

test("Two sorts follow visible personnel and rapid Apply produces one undo", async ({ page }, testInfo) => {
  await expect(cell(page, 0)).toContainText(/Heavy Trips.*Zulu Sweep/);
  await openSort(page);
  await addTwoCriteria(page);
  await expect(field(page, 1)).toBeFocused();
  await direction(page, 1).press("Enter");
  await expect(direction(page, 1)).toBeFocused();
  await expect(direction(page, 1)).toHaveAccessibleName(/Descending/);
  await criterion(page, 1).getByRole("button", { name: "Move sort field up" }).press("Enter");
  await expect(field(page, 0)).toHaveValue("play");
  await expect(field(page, 0)).toBeFocused();
  await criterion(page, 0).getByRole("button", { name: "Move sort field down" }).press("Enter");
  await expect(field(page, 1)).toHaveValue("play");
  await expect(field(page, 1)).toBeFocused();
  const controlSizes = await layer(page).locator("select, .sort-criteria-item button").evaluateAll(
    (controls) => controls.map((control) => control.getBoundingClientRect().height),
  );
  expect(Math.min(...controlSizes)).toBeGreaterThanOrEqual(30);
  await page.screenshot({ path: testInfo.outputPath("two-wristband-sort-criteria.png"), animations: "disabled", scale: "css" });
  await button(page, "Apply Sort").dblclick();
  await button(page, "Close wristband settings").press("Enter");
  await expect(actions(page)).toBeFocused();
  await expect(cell(page, 0)).toContainText("Gamma Counter");
  await expect(cell(page, 1)).toContainText("Beta Toss");
  await expect(cell(page, 2)).toContainText(/Heavy Trips.*Zulu Sweep/);
  await expect(cell(page, 2)).toHaveCSS("border-top-color", "rgb(220, 53, 69)");
  await page.locator("#wristbandUndoBtn").press("Enter");
  await expect(cell(page, 0)).toContainText(/Heavy Trips.*Zulu Sweep/);
  await expect(cell(page, 3)).toContainText("Beta Toss");
  await expect(cell(page, 8)).toContainText("Gamma Counter");
});

test("Custom Personnel order and two criteria survive preset save and reload", async ({ page }, testInfo) => {
  await openSort(page);
  await addTwoCriteria(page);
  const custom = () => criterion(page, 0).locator(".custom-order-btn");
  await custom().press("Enter");
  const reorder = dialog(page, "Custom Sort Order: Personnel");
  const up = reorder.getByRole("button", { name: "Move 22 up", exact: true });
  await expect(up).toBeVisible();
  await up.press("Enter");
  await expect(reorder.getByRole("listitem").first()).toContainText("22");
  await reorder.getByRole("button", { name: /Save Order/ }).press("Enter");
  await expect(reorder).toBeHidden();
  await expect(custom()).toBeFocused();
  await expect(custom()).toHaveAccessibleName(/Edit custom value order/);
  await custom().click();
  await expect(reorder).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reorder).toBeHidden();
  await expect(custom()).toBeFocused();
  await layer(page).getByRole("checkbox", { name: /Sort across all cards/ }).check();
  const name = "Friday <Blue>";
  await namePreset(page, name);
  await expect(preset(page)).toHaveValue(name);
  await button(page, "Apply Sort").press("Enter");
  await button(page, "Close wristband settings").press("Enter");
  await expect(cell(page, 0)).toContainText(/Heavy Trips.*Zulu Sweep/);
  await expect(cell(page, 1)).toContainText("Ace Read");
  await expect(cell(page, 2)).toContainText("Beta Toss");
  await expect(cell(page, 3)).toContainText("Gamma Counter");
  await cardTab(page, /^Second Card/).press("Enter");
  await expect(cell(page, 6)).toContainText("Keep this note");
  await expect(cell(page, 7)).toHaveAccessibleName(/empty/);

  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  const classic = page.getByRole("button", { name: /^Classic Wristband/ });
  if (await classic.isVisible()) await classic.press("Enter");
  await openSort(page);
  await expect(preset(page)).toHaveAccessibleName("Sort preset");
  await expect(preset(page).locator("option", { hasText: name })).toHaveCount(1);
  await preset(page).focus();
  await preset(page).selectOption(name);
  await expect(preset(page)).toBeFocused();
  await expect(field(page, 0)).toHaveValue("personnel");
  await expect(field(page, 1)).toHaveValue("play");
  await expect(layer(page).getByRole("checkbox", { name: /Sort across all cards/ })).toBeChecked();
  await expect(custom()).toHaveAccessibleName(/Edit custom value order/);
  await page.screenshot({ path: testInfo.outputPath("wristband-preset-restored.png"), animations: "disabled", scale: "css" });
  await custom().press("Enter");
  await reorder.getByRole("button", { name: /Clear Custom Order/ }).press("Enter");
  await expect(reorder).toBeHidden();
  await expect(custom()).toBeFocused();
  await expect(custom()).toHaveAccessibleName(/Set custom value order/);
});

test("Preset save and delete report local write failures and can retry", async ({ page }) => {
  await openSort(page);
  const original = "Existing order";
  await namePreset(page, original);
  await expect(preset(page)).toHaveValue(original);
  const save = button(page, "Save sort preset");
  await save.dblclick();
  const prompt = dialog(page, "Save Sort Preset");
  await expect(prompt).toHaveCount(1);
  await expect(page.locator('.wb-sort-panel [data-action="saveSortPreset"]')).toBeDisabled();
  await prompt.getByRole("textbox").fill(original);
  await prompt.getByRole("textbox").press("Enter");
  const overwrite = dialog(page, "Overwrite Preset");
  await expect(overwrite).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(overwrite).toBeHidden();
  await expect(save).toBeFocused();
  await expect(preset(page)).toHaveValue(original);
  await page.evaluate(() => {
    const oldSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.SORT_PRESETS) return false;
      return oldSet.call(this, key, value, options);
    };
    window.restoreSortPresetStorage = () => { storageManager.set = oldSet; };
  });
  const retry = "Retry order";
  await namePreset(page, retry);
  await expect(toast(page, /Could not save.*preset/i)).toBeVisible({ timeout: 4500 });
  await expect(preset(page)).toHaveValue(original);
  await expect(preset(page).locator("option", { hasText: retry })).toHaveCount(0);
  await expect(layer(page).locator('[data-action="saveSortPreset"]')).toBeFocused();

  const remove = () => layer(page).locator('[data-action="deleteSortPreset"]');
  await remove().press("Enter");
  const confirm = dialog(page, "Delete Preset");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(toast(page, /Could not delete.*preset/i)).toBeVisible();
  await expect(preset(page)).toHaveValue(original);
  await expect(remove()).toBeFocused();

  await page.evaluate(() => window.restoreSortPresetStorage());
  await namePreset(page, retry);
  await expect(preset(page)).toHaveValue(retry);
  await remove().press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(preset(page).locator("option", { hasText: retry })).toHaveCount(0);
  await expect(preset(page).locator("option", { hasText: original })).toHaveCount(1);
  await expect(remove()).toBeDisabled();
  await expect(preset(page)).toBeFocused();
});
