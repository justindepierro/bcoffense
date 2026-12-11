const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Call Sheet.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ play: "Zulu", personnel: "11" }, { play: "Alpha", personnel: "12", cellNote: "Check late rotation" }];
    callSheet["2nd-medium"].right = [{ play: "Beta", personnel: "12" }, { play: "Yankee", personnel: "11" }];
    callSheet["2nd-long"].left = [{ play: "Delta" }, { play: "Charlie" }];
    callSheet.openers.left = [{ play: "Wolf" }, { play: "Bear" }];
    saveCallSheet();
    renderCallSheet();
  });
});

const category = (page, id) => page.locator(`#callSheetGrid .callsheet-category[data-category="${id}"]`);
const sortButton = (page) => category(page, "2nd-medium").getByRole("button", { name: /^Sort plays in / });

async function layoutAction(page, name) {
  await page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Actions", exact: true }).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).click();
}

async function order(page, categoryId, hash) {
  return page.locator(`#callSheetGrid .callsheet-play[data-category="${categoryId}"][data-hash="${hash}"] .play-text`).allTextContents();
}

test("Call Sheet sort controls retain focus through edits, nested order, and Apply Sort", async ({ page }) => {
  const trigger = sortButton(page);
  await trigger.focus();
  await trigger.press("Enter");
  const sort = page.getByRole("dialog", { name: /Sort Plays/ });
  const field = sort.getByRole("combobox", { name: "Sort field 1" });
  await field.focus();
  await field.selectOption("play");
  await expect(field).toBeFocused();

  const direction = sort.locator(".sort-dir-btn");
  await direction.press("Enter");
  await expect(direction).toBeFocused();
  await direction.press("Enter");
  await expect(direction).toBeFocused();

  const custom = sort.locator(".custom-order-btn");
  await custom.press("Enter");
  const reorder = page.getByRole("dialog", { name: "Custom Order: Play Name" });
  await reorder.getByRole("button", { name: "Move Alpha down", exact: true }).click();
  await reorder.getByRole("button", { name: /Save Order/ }).click();
  await expect(reorder).toHaveCount(0);
  await expect(custom).toBeFocused();
  const valueOrder = () => page.evaluate(() => csSortCustomOrders.play);
  const savedOrder = await valueOrder();
  await page.evaluate(() => {
    callSheet.openers.left.push({ play: "New option" });
    saveCallSheet();
  });
  await custom.press("Enter");
  await expect(reorder.getByText("New option", { exact: true })).toBeVisible();
  await reorder.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(custom).toBeFocused();
  expect(await valueOrder()).toEqual(savedOrder);
  await custom.press("Enter");
  await reorder.getByRole("button", { name: /Clear Custom Order/ }).click();
  await expect(custom).toBeFocused();
  await expect(custom).toHaveAttribute("title", "Set custom value order");

  await sort.getByRole("button", { name: /Apply Sort/ }).press("Enter");
  await expect(sort).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await order(page, "2nd-medium", "left")).toEqual(["Alpha", "Zulu"]);
  expect(await order(page, "2nd-medium", "right")).toEqual(["Yankee", "Beta"]);
  await page.locator("#callsheetUndoBtn").click();
  expect(await order(page, "2nd-medium", "left")).toEqual(["Zulu", "Alpha"]);
  await page.locator("#callsheetRedoBtn").click();
  expect(await order(page, "2nd-medium", "left")).toEqual(["Alpha", "Zulu"]);
});

test("Call Sheet row copy lists the category's current face after layout changes", async ({ page }) => {
  await layoutAction(page, "Reorder Categories");
  const layout = page.getByRole("dialog", { name: /Reorder Call Sheet/ });
  const card = layout.locator('.cs-layout-card[data-category="2nd-medium"]');
  const controls = layout.getByRole("button", { name: "Apply Layout", exact: true });
  await expect(controls).toBeInViewport({ ratio: 1 });
  const footer = await controls.boundingBox();
  const scroller = layout.locator(".cs-layout-modal-body");
  await card.locator(".cs-layout-card-name").hover();
  await page.mouse.wheel(0, 560);
  await expect.poll(() => scroller.evaluate((body) => body.scrollTop)).toBeGreaterThan(0);
  expect((await controls.boundingBox()).y).toBe(footer.y);
  await card.getByRole("button", { name: "Move to Back", exact: true }).click();
  await controls.click();
  await expect(category(page, "2nd-medium")).toHaveCount(0);
  await page.locator("#callsheet .cs-toolbar").getByRole("button", { name: "Back", exact: true }).click();

  const row = category(page, "2nd-medium").getByRole("group", { name: "Alpha", exact: true });
  await row.getByRole("button", { name: "Format Alpha", exact: true }).click();
  const menu = page.locator(".cs-context-menu");
  const openers = menu.locator('[data-action="copy"][data-cat="openers"]');
  await expect(openers).toBeVisible();
  await expect(menu.locator('[data-action="copy"][data-cat="2nd-long"]')).toHaveCount(0);
  await openers.click();
  await expect(menu).toHaveCount(0);
  expect(await order(page, "openers", "left")).toEqual(["Wolf", "Bear"]);
  expect(await order(page, "openers", "right")).toEqual(["Alpha"]);
  expect(await order(page, "2nd-medium", "left")).toEqual(["Zulu", "Alpha"]);

  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  await expect(category(page, "openers")).toBeVisible();
  expect(await order(page, "openers", "right")).toEqual(["Alpha"]);
  await category(page, "openers").getByRole("button", { name: "Format Alpha", exact: true }).click();
  await expect(menu.getByRole("textbox", { name: "Cell Note" })).toHaveValue("Check late rotation");
});

test("Call Sheet keyboard placement saves the exact order and Reset Default can be canceled", async ({ page }, info) => {
  const layout = page.getByRole("dialog", { name: /Reorder Call Sheet/ });
  const card = (id) => layout.locator(`.cs-layout-card[data-category="${id}"]`);
  const layoutOrder = (face) => layout.locator(`.cs-layout-card[data-page="${face}"]`).evaluateAll((cards) => cards
    .sort((left, right) => Number(left.querySelector(".cs-layout-card-order").textContent) -
      Number(right.querySelector(".cs-layout-card-order").textContent))
    .map((element) => element.dataset.category));
  const defaultOrder = await page.evaluate(() => getDefaultCallSheetCategoryOrder());
  const savedOrder = () => page.evaluate(() => _csReadWorkingRecord(STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER, null));
  const savedColor = () => page.evaluate(() => _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET_SETTINGS, {}).customColors?.["2nd-medium"]);
  const medium = card("2nd-medium");
  const long = card("2nd-long");
  const color = medium.getByRole("combobox", { name: "Color" });
  const apply = layout.getByRole("button", { name: "Apply Layout", exact: true });
  const reset = layout.getByRole("button", { name: "Reset Default", exact: true });

  await layoutAction(page, "Reorder Categories");
  await expect(layout).toBeVisible();
  expect(await layoutOrder("front")).toEqual(defaultOrder.front);
  await long.getByRole("button", { name: "Pick Up", exact: true }).press("Enter");
  await expect(long.getByRole("button", { name: "Selected", exact: true })).toBeFocused();
  await medium.getByRole("button", { name: "Place Before", exact: true }).press("Enter");
  expect((await layoutOrder("front")).slice(0, 2)).toEqual(["2nd-long", "2nd-medium"]);
  await expect(medium.getByRole("button", { name: "Pick Up", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await layout.getByRole("button", { name: "Place At End Of Back", exact: true }).press("Enter");
  const placed = {
    front: defaultOrder.front.filter((id) => id !== "2nd-medium"),
    back: [...defaultOrder.back, "2nd-medium"],
  };
  expect(await layoutOrder("front")).toEqual(placed.front);
  expect(await layoutOrder("back")).toEqual(placed.back);
  await expect(medium.getByRole("button", { name: "Pick Up", exact: true })).toBeFocused();
  await color.selectOption("#007bff");
  await expect(color).toHaveValue("#007bff");
  await apply.click();
  await expect(layout).toHaveCount(0);
  expect(await savedOrder()).toEqual(placed);
  expect(await savedColor()).toBe("#007bff");

  await layoutAction(page, "Reorder Categories");
  await color.selectOption("#28a745");
  await reset.press("Enter");
  expect(await layoutOrder("front")).toEqual(defaultOrder.front);
  expect(await layoutOrder("back")).toEqual(defaultOrder.back);
  await expect(color).toHaveValue("#007bff");
  await page.screenshot({ path: info.outputPath("layout-reset-draft.png"), animations: "disabled", scale: "css" });
  await layout.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await savedOrder()).toEqual(placed);

  await layoutAction(page, "Reorder Categories");
  await expect(layout).toBeVisible();
  expect(await layoutOrder("back")).toEqual(placed.back);
  await reset.click();
  await apply.click();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
  expect(await savedOrder()).toEqual(defaultOrder);
  expect(await savedColor()).toBe("#007bff");
  await expect(category(page, "2nd-medium")).toBeVisible();
  expect(await order(page, "2nd-medium", "left")).toEqual(["Zulu", "Alpha"]);
});

test("Call Sheet sort rejects a draft opened before the working sheet was replaced", async ({ page }) => {
  await sortButton(page).click();
  const sort = page.getByRole("dialog", { name: /Sort Plays/ });
  await sort.getByRole("combobox", { name: "Sort field 1" }).selectOption("play");
  await page.evaluate(() => {
    callSheet = { ...callSheet, "2nd-medium": { left: [{ play: "New Zulu" }, { play: "New Alpha" }], right: [] } };
    saveCallSheet();
    renderCallSheet();
  });
  await sort.getByRole("button", { name: /Apply Sort/ }).click();
  expect(await order(page, "2nd-medium", "left")).toEqual(["New Zulu", "New Alpha"]);
  await expect(page.locator(".toast.show")).toContainText("The Call Sheet changed. Reopen Sort Plays");
  await expect(sort).toHaveCount(0);
  await expect(sortButton(page)).toBeFocused();
});
