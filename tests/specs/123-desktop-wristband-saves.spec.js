const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const dialog = (page, name) => page.getByRole("dialog", { name, exact: typeof name === "string" });
const manager = (page) => dialog(page, "Saved Wristbands");
const managerSearch = (page) => manager(page).getByRole("searchbox", { name: "Search saved wristbands" });
const actions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible');
const landingOpen = (page) => page.getByRole("button", { name: "Open Saved", exact: true });
const row = (page, name) => manager(page).locator(".saved-script-card", {
  has: page.locator(".saved-card-title", { hasText: name }),
});
const activeTitle = (page) => page.locator("#wbActiveSaveTitle");
const cardTabs = (page) => page.getByRole("tablist", { name: "Wristband cards" });
const cell = (page, index) => page.locator(`#wristbandGrid [data-cell-idx="${index}"]`);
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
});

async function openAction(page, name) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).press("Enter");
}

async function seedSaved(page) {
  await page.evaluate(() => {
    const record = (id, title, calls) => ({
      id, title, savedAt: "2026-10-15T09:30:00Z",
      wristbandType: "classic", wristbandColumns: 2,
      cards: [{ id: `${id}-card`, name: title, data: calls.map((play, index) => ({
        id: `${id}-play-${index}`, play, formation: "Trips", personnel: "11", type: "Run",
      })) }],
    });
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [
      record("legacy-fri", "Friday Band", ["Friday Power"]),
      record(701, "Monday Band", ["Monday Sweep", "Monday Counter"]),
    ]);
  });
}

async function seedTemplateCard(page) {
  await page.getByRole("button", { name: /3-Column Wristband/ }).press("Enter");
  await page.evaluate(() => {
    const data = createEmptyWristbandCardData();
    data[0] = { id: "template-power", play: "Template Power", personnel: "11", type: "Run", _scriptSource: true };
    data[59] = { id: "template-tail", play: "Tail Call", personnel: "11", type: "Run" };
    wristbandCards = [{ id: "template-card", name: "QB Calls", data, description: "Audit card layout", cardColor: "#dbeafe",
      _source: { type: "script", ts: 1 } }];
    currentCardIndex = 0;
    cellCustomizations = {
      "0-0": { bgColor: "#dbeafe", customWriteIn: "Keep only in full template" },
      "0-59": { textColor: "#b91c1c" },
    };
    refreshWristbandEditorView();
  });
}

async function fillPrompt(page, name, value) {
  const prompt = dialog(page, name);
  await prompt.getByRole("textbox").fill(value);
  await prompt.getByRole("textbox").press("Enter");
  await expect(prompt).toBeHidden();
}

async function saveTemplate(page, name, contents) {
  await openAction(page, "Save Template");
  await fillPrompt(page, "Save Wristband Template", name);
  await fillPrompt(page, "Template Group", "QB");
  await dialog(page, "Template Contents").getByRole("button", { name: contents }).press("Enter");
}

async function reachTemplateConfirm(page, name) {
  await openAction(page, "Load Templates");
  await dialog(page, /Wristband Templates/).getByRole("button", { name, exact: true }).press("Enter");
  await dialog(page, "Wristband Template").getByRole("button", { name: "Load as new wristband" }).press("Enter");
  return dialog(page, "Load Template");
}

async function failWrites(page, name) {
  await page.evaluate((name) => {
    const set = storageManager.set;
    storageManager.set = function (key, value, opts) {
      if (key === STORAGE_KEYS[name]) return false;
      return set.call(this, key, value, opts);
    };
    window.restoreAuditWristbandWrites = () => { storageManager.set = set; };
  }, name);
}

test("Saved manager keyboard, search and sort act on the exact string-ID record", async ({ page }, testInfo) => {
  await seedSaved(page);
  await landingOpen(page).press("Enter");
  await expect(managerSearch(page)).toBeFocused();
  await manager(page).getByRole("combobox", { name: "Sort saved wristbands" }).selectOption("plays");
  await expect(manager(page).locator(".saved-card-title")).toHaveText([/Monday Band/, /Friday Band/]);
  await managerSearch(page).fill("  Friday  ");
  await expect(manager(page).locator(".saved-card-title")).toHaveText([/Friday Band/]);
  await page.screenshot({ path: testInfo.outputPath("saved-wristband-manager.png"), animations: "disabled", scale: "css" });
  await managerSearch(page).press("Escape");
  await expect(manager(page)).toBeHidden({ timeout: 3000 });
  await expect(landingOpen(page)).toBeFocused();

  await landingOpen(page).press("Enter");
  const rename = () => row(page, "Friday Band").getByRole("button", { name: "Rename", exact: true });
  await rename().press("Enter");
  await dialog(page, "Rename").getByRole("textbox").press("Escape");
  await expect(rename()).toBeFocused();
  await rename().press("Enter");
  await fillPrompt(page, "Rename", "Friday Revised");
  await expect(row(page, "Friday Revised")).toBeVisible();
  await expect(row(page, "Friday Revised").getByRole("button", { name: "Rename", exact: true })).toBeFocused();
  await row(page, "Friday Revised").getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(manager(page)).toBeHidden();
  await expect(activeTitle(page)).toHaveText("Friday Revised");
  await expect(cell(page, 0)).toContainText("Friday Power");
  await expect(cardTabs(page).getByRole("tab", { selected: true })).toBeFocused();
});

test("Failed saved manager writes leave the exact record and current editor visible", async ({ page }) => {
  await seedSaved(page);
  await landingOpen(page).press("Enter");
  await row(page, "Monday Band").getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(activeTitle(page)).toHaveText("Monday Band");
  await failWrites(page, "SAVED_WRISTBANDS");
  await openAction(page, "Load");
  const friday = () => row(page, "Friday Band");
  await friday().getByRole("button", { name: "Copy", exact: true }).press("Enter");
  await expect(toast(page, /could not confirm.*copy/i)).toBeVisible({ timeout: 4500 });
  await expect(manager(page).locator(".saved-card-title")).toHaveCount(2);
  await friday().getByRole("button", { name: "Rename", exact: true }).press("Enter");
  await fillPrompt(page, "Rename", "Failed rename");
  await expect(toast(page, /could not confirm.*rename/i)).toBeVisible();
  await expect(friday()).toBeVisible();
  await friday().getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await dialog(page, "Delete Wristband").getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(toast(page, /could not confirm.*delet/i)).toBeVisible();
  await expect(friday()).toBeVisible();
  await expect(activeTitle(page)).toHaveText("Monday Band");
  await page.evaluate(() => window.restoreAuditWristbandWrites());
  await friday().getByRole("button", { name: "Copy", exact: true }).press("Enter");
  await expect(row(page, "Friday Band Copy")).toBeVisible();
  await row(page, "Friday Band Copy").getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await dialog(page, "Delete Wristband").getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(row(page, "Friday Band Copy")).toHaveCount(0);
  await expect(friday()).toHaveCount(1);
});

test("Save As cancellation and copy keep the existing names and distinct contents", async ({ page }) => {
  await seedSaved(page);
  await landingOpen(page).press("Enter");
  await row(page, "Monday Band").getByRole("button", { name: "Load", exact: true }).press("Enter");
  const collision = dialog(page, "Duplicate Name");
  await openAction(page, "Save As");
  await fillPrompt(page, "Save Wristband As", "  Friday Band  ");
  await collision.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(actions(page)).toBeFocused();
  await expect(activeTitle(page)).toHaveText("Monday Band");
  await openAction(page, "Save As");
  await fillPrompt(page, "Save Wristband As", "Friday Band");
  await collision.getByRole("button", { name: /Save as Copy/ }).press("Enter");
  await expect(activeTitle(page)).toHaveText("Friday Band Copy");
  await openAction(page, "Load");
  await expect(row(page, "Friday Band Copy").getByRole("button", { name: "Load" })).toBeVisible();
  const original = () => row(page, /^Friday Band(?! Copy)/);
  const overwrite = () => original().getByRole("button", { name: "Overwrite with current wristband" });
  await overwrite().press("Enter");
  await dialog(page, "Overwrite").getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(overwrite()).toBeFocused();
  await overwrite().press("Enter");
  await dialog(page, "Overwrite").getByRole("button", { name: "Overwrite" }).press("Enter");
  await expect(activeTitle(page)).toHaveText("Friday Band");
  await original().getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(cell(page, 0)).toContainText("Monday Sweep");
  const saved = await page.evaluate(() => storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS).map((record) => ({
    id: record.id, title: record.title, play: record.cards[0].data[0].play,
  })));
  expect(saved).toEqual([
    { id: "legacy-fri", title: "Friday Band", play: "Monday Sweep" },
    { id: 701, title: "Monday Band", play: "Monday Sweep" },
    { id: expect.any(Number), title: "Friday Band Copy", play: "Monday Sweep" },
  ]);
});

test("Structure and full templates load independently, and Player keeps Classic width", async ({ page }, testInfo) => {
  await seedTemplateCard(page);
  await saveTemplate(page, "Audit Structure", "Structure only");
  await expect(toast(page, /Saved QB template "Audit Structure"/)).toBeVisible();
  await openAction(page, "Switch Format");
  await dialog(page, "Switch to Player Format?").getByRole("button", { name: "Switch Format", exact: true }).press("Enter");
  await saveTemplate(page, "Audit Player", /Include 2 plays/);
  await expect(toast(page, /Saved QB template "Audit Player"/)).toBeVisible();
  await page.getByTestId("save-wristband").press("Enter");
  await fillPrompt(page, "Save Wristband As", "Source Wristband");

  let confirm = await reachTemplateConfirm(page, "Audit Structure");
  await expect(confirm).toContainText("Cells will start empty");
  await confirm.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(activeTitle(page)).toHaveText("Untitled Wristband");
  await expect(cardTabs(page).getByRole("tab", { selected: true })).toContainText("0/60", { timeout: 4500 });
  await expect(cell(page, 0)).not.toContainText("Keep only in full template");
  await expect(cell(page, 0)).toHaveCSS("background-color", "rgb(219, 234, 254)");
  await expect(page.locator("#wbSourceBadge")).toBeHidden();

  confirm = await reachTemplateConfirm(page, "Audit Player");
  await expect(confirm).toContainText("2 saved plays");
  await confirm.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(cardTabs(page).getByRole("tab", { selected: true })).toContainText("1/20");
  await expect(cell(page, 0)).toContainText("Keep only in full template");
  await expect(page.locator("#wbSourceBadge")).toBeHidden();
  await openAction(page, "Switch Format");
  await expect(cardTabs(page).getByRole("tab", { selected: true })).toContainText("2/60");
  await expect(cell(page, 59)).toContainText("Tail Call");
  await page.screenshot({ path: testInfo.outputPath("restored-player-template-classic-width.png"), animations: "disabled", scale: "css" });
});

test("Template replace and delete report failed storage and can be retried", async ({ page }) => {
  await seedTemplateCard(page);
  await saveTemplate(page, "Retry Template", "Structure only");
  await expect(toast(page, /Saved QB template "Retry Template"/)).toBeVisible();
  await failWrites(page, "WRISTBAND_TEMPLATES");
  await saveTemplate(page, "Retry Template", /Include 2 plays/);
  await dialog(page, "Replace Template").getByRole("button", { name: "Replace", exact: true }).press("Enter");
  await expect(toast(page, /could not confirm.*template save/i)).toBeVisible();
  let confirm = await reachTemplateConfirm(page, "Retry Template");
  await expect(confirm).toContainText("Cells will start empty");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(actions(page)).toBeFocused();
  const reachDelete = async () => {
    await openAction(page, "Load Templates");
    await dialog(page, /Wristband Templates/).getByRole("button", { name: "Retry Template", exact: true }).press("Enter");
    await dialog(page, "Wristband Template").getByRole("button", { name: "Delete", exact: true }).press("Enter");
    return dialog(page, "Delete Template").getByRole("button", { name: "Delete", exact: true });
  };
  await (await reachDelete()).press("Enter");
  await expect(toast(page, /could not confirm.*template deletion/i)).toBeVisible();
  await page.evaluate(() => window.restoreAuditWristbandWrites());
  await saveTemplate(page, "Retry Template", /Include 2 plays/);
  await dialog(page, "Replace Template").getByRole("button", { name: "Replace", exact: true }).press("Enter");
  confirm = await reachTemplateConfirm(page, "Retry Template");
  await expect(confirm).toContainText("2 saved plays");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await (await reachDelete()).press("Enter");
  await expect(toast(page, /Template deleted/)).toBeVisible();
  await openAction(page, "Load Templates");
  await expect(toast(page, /No wristband templates yet/)).toBeVisible();
});

test("Applying a template retains an unconfirmed named Wristband edit and flushes on retry", async ({ page }) => {
  await seedTemplateCard(page);
  await saveTemplate(page, "Safe Template", "Structure only");
  await page.getByTestId("save-wristband").press("Enter");
  await fillPrompt(page, "Save Wristband As", "Active Named Wristband");
  await failWrites(page, "SAVED_WRISTBANDS");
  await cardTabs(page).getByRole("tab", { selected: true }).dblclick();
  await fillPrompt(page, "Rename Card", "Pending Card Name");
  let confirm = await reachTemplateConfirm(page, "Safe Template");
  await confirm.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(toast(page, /could not save.*before loading/i)).toBeVisible({ timeout: 4500 });
  await expect(activeTitle(page)).toHaveText("Active Named Wristband");
  await expect(cardTabs(page).getByRole("tab", { selected: true })).toContainText("Pending Card Name");
  await page.evaluate(() => window.restoreAuditWristbandWrites());
  confirm = await reachTemplateConfirm(page, "Safe Template");
  await confirm.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(activeTitle(page)).toHaveText("Untitled Wristband");
  await openAction(page, "Load");
  await row(page, "Active Named Wristband").getByRole("button", { name: "Load", exact: true }).press("Enter");
  const unsaved = dialog(page, "Unsaved Wristband");
  await unsaved.getByRole("button", { name: "Discard & Load", exact: true }).press("Enter");
  await expect(cardTabs(page).getByRole("tab", { selected: true })).toContainText("Pending Card Name");
});
