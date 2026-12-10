const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const tabs = (page) => page.getByRole("tablist", { name: "Wristband cards" });
const card = (page, name) => tabs(page).getByRole("tab", { name });
const grid = (page) => page.locator("#wristbandGrid");
const cell = (page, slot) => grid(page).locator(`[data-cell-idx="${slot}"]`);
const cardAction = (page, name) => tabs(page).getByRole("button", { name, exact: true });
const menu = (page) => page.getByRole("group", { name: "Wristband card actions" });
const names = (page) => tabs(page).locator(".card-tab-name");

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
});

async function seedCards(page) {
  await page.evaluate(() => {
    const newCard = (id, name, call) => {
      const data = createEmptyWristbandCardData();
      data[0] = { id: `${id}-play`, play: call, type: "Run", formation: "Trips", personnel: "11" };
      return { id, name, data };
    };
    const opening = { ...newCard("opening-id", "Opening", "Opening Power"),
      description: "First set vs the front", merges: [0], cardColor: "#dbeafe",
      columnColors: ["#dcfce7", "#fef3c7", ""], _source: { type: "script", ts: 100 } };
    opening.data[59] = { id: "opening-tail", play: "Far Column Alert", type: "Pass", formation: "Bunch", personnel: "11" };
    wristbandCards = [opening, newCard("red-zone-id", "Red Zone", "Red Zone Sweep"), newCard("finish-id", "Finish", "Finish Counter")];
    currentCardIndex = 0;
    cellCustomizations = {
      "0-0": { bgColor: "#fbcfe8", customWriteIn: "Opening only" },
      "0-59": { textColor: "#2196f3" },
      "2-0": { textColor: "#b91c1c" },
    };
    refreshWristbandCardView();
  });
}

test("Duplicate keeps card details, merged slots and independently styled cells", async ({ page }, testInfo) => {
  await seedCards(page);
  await expect(card(page, /^Opening/)).toContainText("First set vs the front");
  await expect(cell(page, 1)).toHaveCount(0);
  await tabs(page).getByRole("button", { name: "Duplicate", exact: true }).press("Enter");
  const copy = card(page, /^Opening \(Copy\)/);
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toContainText("Opening Power");
  await page.screenshot({ path: testInfo.outputPath("duplicated-card.png"), animations: "disabled", scale: "css" });
  await expect(copy).toContainText("First set vs the front", { timeout: 3500 });
  await expect(cell(page, 1)).toHaveCount(0);
  await expect(cell(page, 59)).toContainText("Far Column Alert");
  expect(await page.evaluate(() => ({
    original: wristbandCards[0].id,
    uniqueCopy: typeof wristbandCards[1].id === "string" && wristbandCards[1].id !== wristbandCards[0].id,
    independent: Boolean(wristbandCards[0]._source) && !wristbandCards[1]._source,
    color: wristbandCards[1].cardColor,
    columns: wristbandCards[1].columnColors,
    style: cellCustomizations["1-0"]?.customWriteIn,
    separateStyles: cellCustomizations["0-0"] !== cellCustomizations["1-0"],
  }))).toMatchObject({
    original: "opening-id", uniqueCopy: true, independent: true, color: "#dbeafe",
    columns: ["#dcfce7", "#fef3c7", ""], style: "Opening only", separateStyles: true,
  });
});

async function openWristbandAction(page, action) {
  await page.locator('#wristband [data-action="openPageActions"]:visible').press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name: action }).press("Enter");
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
  else await openWristbandAction(page, /^Load$/);
  const library = page.locator("#wbSavedManagerOverlay");
  await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
}

async function openReorder(page) {
  await cardAction(page, "Card Actions").press("Enter");
  await menu(page).getByRole("button", { name: "Reorder Cards", exact: true }).press("Enter");
  const order = page.getByRole("dialog", { name: "Reorder Wristband Cards", exact: true });
  await expect(order.getByRole("button", { name: "Close reorder modal" })).toBeFocused();
  return order;
}

test("Classic card actions preserve logical selection, contents and numbers through history and reload", async ({ page }, testInfo) => {
  await seedCards(page);
  await cardAction(page, "Add Card").press("Enter");
  await expect(names(page)).toHaveText(["Opening", "Red Zone", "Finish", "Card 4"]);
  await expect(card(page, /^Card 4/)).toBeFocused();
  await expect(card(page, /^Card 4/)).toContainText("0/60");

  await card(page, /^Red Zone/).dblclick();
  const rename = page.getByRole("dialog", { name: "Rename Card", exact: true });
  await expect(rename.getByRole("textbox")).toHaveValue("Red Zone");
  await rename.getByRole("textbox").fill("  Short Yardage <Check>  ");
  await rename.getByRole("textbox").press("Enter");
  const short = card(page, /^Short Yardage <Check>/);
  await expect(short).toBeFocused();
  await expect(short).toHaveAttribute("aria-selected", "true");

  const actions = cardAction(page, "Card Actions");
  await actions.press("Enter");
  await expect(menu(page).getByRole("button", { name: "Rename Card", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(actions).toBeFocused();

  await actions.press("Enter");
  await menu(page).getByRole("button", { name: "Rename Card", exact: true }).press("Enter");
  await rename.getByRole("textbox").fill("Discard rename");
  await page.keyboard.press("Escape");
  await expect(rename).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(short).toBeVisible();

  await short.click({ button: "right" });
  await menu(page).getByRole("button", { name: "Edit Description", exact: true }).click();
  const description = page.getByRole("dialog", { name: "Card Description", exact: true });
  await description.getByRole("textbox").fill("  Keep the right hash note  ");
  await description.getByRole("textbox").press("Enter");
  await expect(short).toContainText("Keep the right hash note");
  await expect(short).toBeFocused();

  await card(page, /^Opening/).press("Enter");
  await cardAction(page, "Duplicate").press("Enter");
  const originalOrder = ["Opening", "Opening (Copy)", "Short Yardage <Check>", "Finish", "Card 4"];
  const changedOrder = ["Opening", "Short Yardage <Check>", "Finish", "Opening (Copy)", "Card 4"];
  const copy = card(page, /^Opening \(Copy\)/);
  await expect(names(page)).toHaveText(originalOrder);
  await expect(cardAction(page, "Add Card")).toBeHidden();
  await expect(cardAction(page, "Duplicate")).toBeHidden();
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toHaveAttribute("aria-label", /^Wristband number B11,/);

  let order = await openReorder(page);
  await order.getByRole("button", { name: "Move Opening (Copy) down", exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  await expect(order).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(names(page)).toHaveText(originalOrder);

  order = await openReorder(page);
  const moveCopy = order.getByRole("button", { name: "Move Opening (Copy) down", exact: true });
  await expect(order.getByRole("button", { name: "Move Opening up", exact: true })).toBeDisabled();
  await moveCopy.press("Enter");
  await expect(moveCopy).toBeFocused();
  await moveCopy.click();
  await expect(order.locator(".order-value")).toHaveText(changedOrder);
  await page.screenshot({ path: testInfo.outputPath("reorder-cards.png"), animations: "disabled", scale: "css" });
  await order.getByRole("button", { name: /Save Order/ }).press("Enter");
  await expect(order).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(names(page)).toHaveText(changedOrder);
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toHaveAttribute("aria-label", /^Wristband number D11,/);
  await expect(cell(page, 59)).toHaveAttribute("aria-label", /^Wristband number D69,/);
  await expect(cell(page, 0)).toContainText("Opening only");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(names(page)).toHaveText(originalOrder);
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(names(page)).toHaveText(["Opening", "Short Yardage <Check>", "Finish", "Card 4"]);
  await expect(card(page, /^Opening/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ControlOrMeta+y");
  await page.keyboard.press("ControlOrMeta+y");
  await expect(names(page)).toHaveText(changedOrder);
  await expect(copy).toHaveAttribute("aria-selected", "true");

  await card(page, /^Card 4/).press("Enter");
  await cardAction(page, "Remove").press("Enter");
  const confirm = page.getByRole("dialog", { name: "Remove Card", exact: true });
  await expect(confirm).toContainText("Remove Card 4?");
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(cardAction(page, "Remove")).toBeFocused();
  await expect(names(page)).toHaveText(changedOrder);

  await cardAction(page, "Remove").click();
  await confirm.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(copy).toBeFocused();
  await expect(names(page)).toHaveText(changedOrder.slice(0, 4));
  await saveAndReload(page, "Classic card lifecycle audit");
  await expect(names(page)).toHaveText(changedOrder.slice(0, 4));
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toContainText("Opening only");
  await expect(cell(page, 59)).toHaveAttribute("aria-label", /^Wristband number D69,/);
  const countColor = await copy.locator(".card-count").evaluate((entry) => getComputedStyle(entry).color);
  await expect(copy.locator(".card-tab-desc")).toHaveCSS("color", countColor);
  const savedIds = await page.evaluate(() => wristbandCards.map((entry) => entry.id));
  expect(savedIds.slice(0, 3)).toEqual(["opening-id", "red-zone-id", "finish-id"]);
  expect(savedIds[3]).toEqual(expect.any(String));
  expect(savedIds[3]).not.toBe(savedIds[0]);
  await expect(short).toContainText("Keep the right hash note");
  await page.screenshot({ path: testInfo.outputPath("classic-cards-reloaded.png"), animations: "disabled", scale: "css" });
});

test("Player card operations preserve hidden Classic slots when the wristband is reopened", async ({ page }, testInfo) => {
  await seedCards(page);
  await openWristbandAction(page, /^Switch Format\b/);
  const change = page.getByRole("dialog", { name: "Switch to Player Format?", exact: true });
  await change.getByRole("button", { name: "Switch Format", exact: true }).press("Enter");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(20);
  await cardAction(page, "Duplicate").press("Enter");
  const copy = card(page, /^Opening \(Copy\)/);
  await expect(copy).toHaveAttribute("aria-selected", "true");
  const order = await openReorder(page);
  await order.getByRole("button", { name: "Move Opening (Copy) up", exact: true }).click();
  await order.getByRole("button", { name: /Save Order/ }).press("Enter");
  await expect(names(page)).toHaveText(["Opening (Copy)", "Opening", "Red Zone", "Finish"]);
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await saveAndReload(page, "Player card lifecycle audit");
  await expect(copy).toHaveAttribute("aria-selected", "true");
  await expect(grid(page).locator("[data-cell-idx]")).toHaveCount(20);
  await expect(cell(page, 0)).toContainText("Opening Power");
  await page.screenshot({ path: testInfo.outputPath("player-cards-reloaded.png"), animations: "disabled", scale: "css" });

  await openWristbandAction(page, /^Switch Format\b/);
  await expect(cell(page, 59)).toContainText("Far Column Alert");
  await expect(cell(page, 59)).toHaveCSS("color", "rgb(33, 150, 243)");
  await expect(cell(page, 1)).toHaveCount(0);
  await expect(cell(page, 59)).toHaveAttribute("aria-label", /^Wristband number A69,/);

  await copy.dblclick();
  const rename = page.getByRole("dialog", { name: "Rename Card", exact: true });
  await rename.getByRole("textbox").fill("Autosaved copy");
  await rename.getByRole("textbox").press("Enter");
  await expect(card(page, /^Autosaved copy/)).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => {
    const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])
      .find((entry) => entry.title === "Player card lifecycle audit");
    return {
      name: saved?.cards?.[0]?.name,
      style: saved?.cellStyles?.["0-59"]?.textColor,
      draft: storageManager.get(STORAGE_KEYS.WRISTBAND_DRAFT, null),
    };
  })).toEqual({ name: "Autosaved copy", style: "#2196f3", draft: null });
});

test("Removing a formatted card does not style its unformatted neighbor", async ({ page }, testInfo) => {
  await seedCards(page);
  const remove = tabs(page).getByRole("button", { name: "Remove", exact: true });
  await remove.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Remove Card", exact: true });
  await expect(confirm).toContainText("Remove Opening?");
  await confirm.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(confirm).toBeHidden();
  await expect(card(page, /^Red Zone/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toContainText("Red Zone Sweep");
  await page.screenshot({ path: testInfo.outputPath("after-remove.png"), animations: "disabled", scale: "css" });
  await expect(cell(page, 0)).not.toContainText("Opening only", { timeout: 3500 });
  expect(await page.evaluate(() => ({
    deletedStyle: cellCustomizations["0-0"] || null,
    survivorStyle: cellCustomizations["1-0"]?.textColor,
  }))).toEqual({ deletedStyle: null, survivorStyle: "#b91c1c" });

  await card(page, /^Finish/).press("Enter");
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(names(page)).toHaveText(["Red Zone"]);
  await expect(remove).toBeHidden();
  await expect(cell(page, 0)).toHaveAttribute("aria-label", /^Wristband number 11,/);
  await cardAction(page, "Card Actions").press("Enter");
  await expect(menu(page).getByRole("button", { name: "Reorder Cards", exact: true })).toBeDisabled();
});

test("dragging a cell onto another card moves the cell and its style without changing card order", async ({ page }) => {
  await seedCards(page);
  await card(page, /^Finish/).press("Enter");
  await cell(page, 0).dragTo(card(page, /^Red Zone/));
  await expect(names(page)).toHaveText(["Opening", "Red Zone", "Finish"]);
  await expect(card(page, /^Finish/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).not.toContainText("Finish Counter");
  await card(page, /^Red Zone/).press("Enter");
  await expect(cell(page, 0)).toContainText("Red Zone Sweep");
  await expect(cell(page, 3)).toContainText("Finish Counter");
  await expect(cell(page, 3)).toHaveCSS("color", "rgb(185, 28, 28)");
});
