const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Requires a disposable desktop coach workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "callsheet");
});

const category = (page, id) => page.locator(`#callSheetGrid .callsheet-category[data-category="${id}"]`);
const actionButton = (page, name) => page.getByRole("button", { name, exact: true });

test("Call Sheet Actions creates the named Back category with its selected color", async ({ page }, testInfo) => {
  const actions = page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true });
  const add = page.locator("#pageActionsSheet").getByRole("button", { name: "Add Category", exact: true });
  const dialog = page.getByRole("dialog", { name: /Add Category/ });
  const name = dialog.getByRole("textbox", { name: "Name" });
  const openAdd = async () => {
    await actions.click();
    await add.click();
    await expect(name).toBeFocused();
  };
  await openAdd();
  await name.fill("Canceled category");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(category(page, "canceled-category")).toHaveCount(0);

  await openAdd();
  await name.fill("Tempo Checklist");
  await dialog.getByRole("combobox", { name: "Page", exact: true }).selectOption("back");
  const colorInput = dialog.getByRole("combobox", { name: "Header Color", exact: true });
  await colorInput.selectOption({ label: "Purple" });
  const color = await colorInput.inputValue();
  await dialog.getByRole("button", { name: "Add Category", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(category(page, "tempo-checklist")).toHaveCount(0);
  const assertBack = async () => {
    await actionButton(page, "Back").click();
    const newCategory = category(page, "tempo-checklist");
    await expect(newCategory).toContainText(/Tempo Checklist/i);
    await expect(newCategory.getByRole("group", { name: "Left Hash" })).toBeVisible();
    await expect(newCategory.getByRole("group", { name: "Right Hash" })).toBeVisible();
    expect(await newCategory.locator(".category-header").evaluate((element) => element.style.background)).toBe(
      await page.evaluate((value) => {
        const swatch = document.createElement("div");
        swatch.style.background = value;
        return swatch.style.background;
      }, color));
  };
  await assertBack();
  await page.screenshot({ path: testInfo.outputPath("back-category-added.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await goToTab(page, "callsheet");
  await assertBack();
});

test("Call Sheet category menu applies and clears exact hash presets and removes only its spacers", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const play = { type: "Run", personnel: "11", formation: "Trips", protection: "Half Slide" };
    callSheet["2nd-medium"] = {
      left: [{ ...play, id: "audit-left", play: "Hash Left", cellTextColor: "red" }, { _blank: true }, { _divider: true, label: "Keep divider" }],
      right: [{ ...play, id: "audit-right", play: "Hash Right", cellHideFormation: true }, { _blank: true }],
    };
    callSheet["2nd-long"] = { left: [{ ...play, id: "audit-separate", play: "Keep separate", cellHideFormation: true }, { _blank: true }], right: [] };
    saveCallSheet();
    renderCallSheet();
  });
  const target = category(page, "2nd-medium");
  const other = category(page, "2nd-long");
  const menuButton = target.locator('[data-action="openCategoryMenu"]');
  const menu = page.locator(".cs-context-menu");
  const choose = async (route) => {
    await menuButton.click();
    await menu.getByRole("button", { name: route, exact: true }).click();
  };
  await choose("Apply Display Preset");
  const scope = page.getByRole("dialog", { name: "Bulk Display Scope" });
  await scope.getByRole("button", { name: /^Left Hash/ }).click();
  const preset = page.getByRole("dialog", { name: "Display Preset" });
  await preset.getByRole("button", { name: /^Ultra Tight/ }).click();
  const inspect = () => page.evaluate(() => {
    const rows = (id, hash) => callSheet[id][hash].map((row) => ({
      id: row.id, blank: row._blank, divider: row.label, tight: row.cellHidePersonnel,
      hidesFormation: row.cellHideFormation, textColor: row.cellTextColor,
    }));
    return JSON.parse(JSON.stringify({
      left: rows("2nd-medium", "left"), right: rows("2nd-medium", "right"), other: rows("2nd-long", "left"),
    }));
  });
  const withSpacers = {
    left: [{ id: "audit-left", tight: true, textColor: "red" }, { blank: true }, { divider: "Keep divider" }],
    right: [{ id: "audit-right", hidesFormation: true }, { blank: true }],
    other: [{ id: "audit-separate", hidesFormation: true }, { blank: true }],
  };
  await expect.poll(inspect).toEqual(withSpacers);
  await expect(page.locator(".toast.show")).toHaveText("Ultra Tight applied to 1 play on Left Hash");
  await page.reload();
  await goToTab(page, "callsheet");
  await expect.poll(inspect).toEqual(withSpacers);
  await choose("Clear Side Display Overrides");
  const clear = page.getByRole("dialog", { name: "Clear Display Overrides" });
  await clear.getByRole("button", { name: /^Left Hash/ }).click();
  await expect(page.locator(".toast.show")).toHaveText("Cleared display overrides on 1 play in Left Hash");
  expect(await inspect()).toEqual({ ...withSpacers, left: [{ id: "audit-left", textColor: "red" }, { blank: true }, { divider: "Keep divider" }] });
  await choose("Remove 2 spacers");
  await expect(target.locator(".cs-blank-row")).toHaveCount(0);
  await expect(target.locator(".cs-divider-row")).toContainText("Keep divider");
  await expect(other.locator(".cs-blank-row")).toHaveCount(1);
  const cleaned = { ...withSpacers, left: [{ id: "audit-left", textColor: "red" }, { divider: "Keep divider" }], right: [{ id: "audit-right", hidesFormation: true }] };
  expect(await inspect()).toEqual(cleaned);
  await menuButton.click();
  await expect(menu.getByRole("button", { name: "Add Note", exact: true })).toBeFocused();
  await expect(menu.getByRole("button", { name: /Remove \d+ spacers?/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(menuButton).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("category-after-scoped-changes.png"), animations: "disabled", scale: "css" });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await inspect()).toEqual(cleaned);

  const cleared = { ...cleaned, right: [{ id: "audit-right" }] };
  const bothTight = [{ ...cleaned.left[0], tight: true }, cleaned.left[1]];
  for (const [label, count, left] of [
    ["Right Hash", "1 play", cleaned.left],
    ["Both Hashes", "2 plays", bothTight],
  ]) {
    const choice = { name: new RegExp(`^${label}`) };
    await choose("Apply Display Preset");
    await scope.getByRole("button", choice).click();
    await preset.getByRole("button", { name: /^Ultra Tight/ }).click();
    await expect(page.locator(".toast.show")).toHaveText(`Ultra Tight applied to ${count} on ${label}`);
    const applied = { ...cleaned, left, right: [{ id: "audit-right", tight: true }] };
    await expect.poll(inspect).toEqual(applied);
    await page.reload();
    await goToTab(page, "callsheet");
    await expect.poll(inspect).toEqual(applied);

    await choose("Clear Side Display Overrides");
    await clear.getByRole("button", choice).click();
    await expect(page.locator(".toast.show")).toHaveText(`Cleared display overrides on ${count} in ${label}`);
    await expect.poll(inspect).toEqual(cleared);
  }
  await page.reload();
  await goToTab(page, "callsheet");
  await expect.poll(inspect).toEqual(cleared);
});
