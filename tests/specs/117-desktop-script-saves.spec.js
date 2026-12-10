const { test: base, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");
const test = base.extend({ scriptAuditRole: ["admin", { option: true }] });

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 800 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable Script Library records.");

const sourceTitle = "Audit Tuesday Install";
const name = (page) => page.getByRole("textbox", { name: "Practice Title" });
const toolbar = (page) => page.getByRole("group", { name: "Primary script actions" });
const tools = (page) => page.getByRole("dialog", { name: "Workspace tools" });
const hub = (page) => page.getByRole("dialog", { name: "Practice Script actions", exact: true });
const library = (page) => page.getByRole("dialog", { name: "Load practice script", exact: true });
const card = (page, title) => tools(page).locator(".saved-script-card").filter({
  has: page.locator(".saved-card-title").getByText(title, { exact: true }),
});
const calls = (page) => page.locator("#scriptPlays .full-call");
const toast = (page) => page.locator(".toast.show");

async function openTools(page) {
  await toolbar(page).getByRole("button", { name: "Actions" }).press("Enter");
  await hub(page).getByRole("button", { name: "Workspace Tools" }).press("Enter");
  await expect(tools(page)).toBeVisible();
  return tools(page);
}

async function openLibrary(page) {
  await toolbar(page).getByRole("button", { name: "Actions" }).press("Enter");
  await hub(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
  return library(page);
}

async function saveCurrent(page) {
  await toolbar(page).getByRole("button", { name: "Save", exact: true }).press("Enter");
}

async function saveDayTemplate(page, title, contents) {
  const drawer = await openTools(page);
  await drawer.getByRole("button", { name: "More Tools" }).press("Enter");
  await page.getByRole("menuitem", { name: "Save Day Template" }).press("Enter");
  const prompt = page.getByRole("dialog", { name: "Save Script Template" });
  await expect(prompt.getByRole("textbox")).toHaveValue(sourceTitle);
  await prompt.getByRole("textbox").fill(title);
  await prompt.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Template Contents" }).getByRole("button", { name: contents }).press("Enter");
  await expect(toast(page)).toContainText(`Saved template "${title}"`);
  await page.keyboard.press("Escape");
}

async function savedPractices(page) {
  return page.evaluate(() => getSavedScripts({ repair: false }).map((record) => ({
    id: record.id,
    name: record.name,
    deleted: Boolean(record.deletedAt),
    playerVisible: record.playerVisible,
    calls: record.plays.filter((row) => !row.isSeparator).map((row) => row.play),
  })));
}

async function failNextLibraryWrite(page) {
  await page.evaluate(() => {
    const set = storageManager.set;
    storageManager.set = function (key, ...args) {
      if (key === STORAGE_KEYS.SAVED_SCRIPTS) {
        storageManager.set = set;
        return false;
      }
      return set.call(this, key, ...args);
    };
  });
}

test.beforeEach(async ({ page, scriptAuditRole }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script Library only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await login(page, { role: scriptAuditRole, username: scriptAuditRole });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [
      { id: "audit-day-team", isSeparator: true, label: "Team Review", minutes: 12 },
      { id: "audit-day-counter", formation: "Trips", play: "Counter Install", reps: 2, type: "Run" },
      { id: "audit-day-group", isSeparator: true, label: "Group Review", minutes: 8 },
      { id: "audit-day-mesh", formation: "Doubles", play: "Mesh Install", reps: 3, type: "Pass" },
    ];
    renderScript();
    document.getElementById("scriptDate").value = new Date().toISOString().slice(0, 10);
  });
  await name(page).fill(sourceTitle);
});

test("retrying a failed save, copying, and renaming keep the correct Practice Library identity", async ({ page }, info) => {
  await failNextLibraryWrite(page);
  await saveCurrent(page);
  await expect(toast(page)).toContainText("Could not confirm the script save");
  await expect(name(page)).toHaveValue(sourceTitle);
  await expect(calls(page)).toHaveCount(2);
  expect(await savedPractices(page)).toEqual([]);

  await saveCurrent(page);
  await expect(toast(page)).toContainText(`"${sourceTitle}" saved`);
  const [source] = await savedPractices(page);
  const drawer = await openTools(page);
  await drawer.getByRole("button", { name: "Save a Copy" }).press("Enter");
  const copyName = `${sourceTitle} — Copy`;
  await expect(name(page)).toHaveValue(copyName);
  const copy = (await savedPractices(page)).find((record) => record.name === copyName);
  expect(copy.id).not.toBe(source.id);
  expect(copy.playerVisible).toBe(false);
  expect(copy.calls).toEqual(source.calls);

  const rename = card(page, copyName).getByTitle("Rename script");
  const prompt = page.getByRole("dialog", { name: "Rename", exact: true });
  await rename.press("Enter");
  await prompt.getByRole("textbox").fill("Uncommitted rename");
  await page.keyboard.press("Escape");
  await expect(rename).toBeFocused();
  await expect(name(page)).toHaveValue(copyName);

  await rename.press("Enter");
  await prompt.getByRole("textbox").fill(sourceTitle);
  await prompt.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(toast(page)).toContainText("already has this title and date");
  await expect(card(page, copyName)).toBeVisible();

  const renamed = "Audit Wednesday Install";
  await rename.press("Enter");
  await prompt.getByRole("textbox").fill(renamed);
  await prompt.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(name(page)).toHaveValue(renamed);
  await expect(card(page, renamed)).toContainText("Current");
  await expect(card(page, renamed).getByRole("button", { name: "Rename script" })).toBeFocused();
  await page.screenshot({ path: info.outputPath("named-script-copies.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await saveCurrent(page);
  await expect(toast(page)).toContainText(`"${renamed}" saved`);
  await expect.poll(() => savedPractices(page)).toEqual([source, { ...copy, name: renamed }]);
  await name(page).fill(sourceTitle);
  await saveCurrent(page);
  await expect(toast(page)).toContainText("already has this title and date");
  expect(await savedPractices(page)).toEqual([source, { ...copy, name: renamed }]);
  await name(page).fill(renamed);
  await saveCurrent(page);
  await expect(toast(page)).toContainText(`"${renamed}" saved`);

  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  const loader = await openLibrary(page);
  await loader.getByRole("button", { name: new RegExp(`^${renamed}`) }).press("Enter");
  await expect(name(page)).toHaveValue(renamed);
  await expect(calls(page)).toHaveText(["Trips Counter Install", "Doubles Mesh Install"]);
  await assertNoHorizontalOverflow(page);
  await openTools(page);
  const copySaved = card(page, sourceTitle).getByRole("button", { name: "Copy", exact: true });
  await failNextLibraryWrite(page);
  await copySaved.press("Enter");
  await expect(toast(page)).toContainText("Could not confirm the script copy");
  await expect(name(page)).toHaveValue(renamed);
  expect(await savedPractices(page)).toEqual([source, { ...copy, name: renamed }]);
  await copySaved.press("Enter");
  await expect(name(page)).toHaveValue(copyName);
  expect((await savedPractices(page)).find((record) => record.name === copyName).id).not.toBe(copy.id);
});

test("Trash excludes deleted scripts from Load and restores a failed write safely on retry", async ({ page }, info) => {
  await saveCurrent(page);
  await expect(toast(page)).toContainText(`"${sourceTitle}" saved`);
  const [source] = await savedPractices(page);
  const drawer = await openTools(page);
  const remove = card(page, sourceTitle).getByTitle("Delete script");
  const confirmation = page.getByRole("dialog", { name: "Move Script to Trash" });
  await remove.press("Enter");
  await confirmation.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(remove).toBeFocused();
  expect(await savedPractices(page)).toEqual([source]);

  await remove.press("Enter");
  await failNextLibraryWrite(page);
  await confirmation.getByRole("button", { name: "Move to Trash" }).press("Enter");
  await expect(toast(page)).toContainText("Could not confirm moving the script to Trash");
  await expect(card(page, sourceTitle)).toContainText("Current");
  expect(await savedPractices(page)).toEqual([source]);

  await remove.press("Enter");
  await confirmation.getByRole("button", { name: "Move to Trash" }).press("Enter");
  await expect(card(page, sourceTitle)).toHaveCount(0);
  await expect(toast(page)).toContainText("moved to Trash");
  expect(await page.evaluate(() => getPlayerPublishStatus().scripts || null)).toBeNull();
  expect(await savedPractices(page)).toEqual([{ ...source, deleted: true }]);
  await page.keyboard.press("Escape");
  const loader = await openLibrary(page);
  await expect(loader.getByRole("button", { name: new RegExp(sourceTitle) })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openTools(page);

  const recovery = drawer.getByRole("button", { name: /Recovery \(1\)/ });
  await recovery.press("Enter");
  const trash = page.getByRole("dialog", { name: "Script Trash & Recovery" });
  await expect(trash.getByRole("button", { name: "Done" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(recovery).toBeFocused();
  await recovery.press("Enter");
  await failNextLibraryWrite(page);
  await trash.getByRole("button", { name: "Restore", exact: true }).press("Enter");
  await expect(toast(page)).toContainText("Could not confirm the script restore");
  await expect(trash).toBeVisible();
  expect(await savedPractices(page)).toEqual([{ ...source, deleted: true }]);

  await trash.getByRole("button", { name: "Restore", exact: true }).press("Enter");
  await expect(trash).toBeHidden();
  await expect(card(page, sourceTitle)).toBeVisible();
  expect(await savedPractices(page)).toEqual([source]);
  await card(page, sourceTitle).getByRole("button", { name: "View version history" }).press("Enter");
  const history = page.getByRole("dialog", { name: `History: ${sourceTitle}` });
  await expect(history.getByRole("button", { name: "Restore copy" }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("saved-script-history.png"), animations: "disabled", scale: "css" });
  await history.getByRole("button", { name: "Restore copy" }).first().press("Enter");
  await expect(history).toBeHidden();
  const records = await savedPractices(page);
  expect(records[0]).toEqual(source);
  expect(records[1]).toMatchObject({ name: `${sourceTitle} — restored copy`, calls: source.calls, playerVisible: false });
  expect(records[1].id).not.toBe(source.id);
});

test("Admin can open Cloud Script History from an empty library and return to local Recovery", async ({ page }, info) => {
  const matches = [];
  await page.route("**/admin/script-recovery?**", (route) => {
    const query = new URL(route.request().url()).searchParams.get("query");
    matches.push(query);
    return route.fulfill({ json: { ok: true, candidates: [{
      scriptId: "local-history-copy", sourceRevision: "a".repeat(64),
      name: "December Archive Install", date: "2026-12-01", savedAt: "2026-12-01T12:00:00Z",
      playCount: 2, alreadyInLibrary: true,
    }] } });
  });
  const drawer = await openTools(page);
  const recovery = drawer.getByRole("button", { name: /Recovery/, exact: false });
  await expect(recovery).toBeVisible();
  await recovery.press("Enter");
  const trash = page.getByRole("dialog", { name: "Script Trash & Recovery", exact: true });
  await expect(trash).toContainText("Trash is empty");
  const cloud = trash.getByRole("button", { name: /Cloud history/ });
  await cloud.click();
  const history = page.getByRole("dialog", { name: "Cloud Script History", exact: true });
  const query = history.getByRole("searchbox", { name: "Search script title or date" });
  await expect(query).toBeFocused();
  await query.fill("D");
  await query.press("Enter");
  await expect(history).toContainText("Enter at least two characters");
  expect(matches).toEqual([]);
  await query.fill("December");
  await query.press("Enter");
  await expect(history).toContainText("December Archive Install");
  await expect(history).toContainText("Already restored");
  await expect(history.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  expect(matches).toEqual(["December"]);
  await page.screenshot({ path: info.outputPath("script-cloud-history.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await expect(cloud).toBeFocused();
  await trash.getByRole("button", { name: "Done" }).press("Enter");
  await expect(recovery).toBeFocused();
  expect(await savedPractices(page)).toEqual([]);
  await expect(name(page)).toHaveValue(sourceTitle);
  await expect(calls(page)).toHaveCount(2);
});

test.describe("Coach local archive", () => {
  test.use({ scriptAuditRole: "coach" });

  test("Coach keeps the local version and Trash controls without the admin Cloud History route", async ({ page }) => {
    await saveCurrent(page);
    await expect(toast(page)).toContainText(`"${sourceTitle}" saved`);
    const drawer = await openTools(page);
    const historyButton = card(page, sourceTitle).getByRole("button", { name: "View version history" });
    await historyButton.press("Enter");
    const history = page.getByRole("dialog", { name: `History: ${sourceTitle}` });
    await expect(history).toContainText("No earlier local versions yet");
    await page.keyboard.press("Escape");
    await expect(historyButton).toBeFocused();
    await drawer.getByRole("button", { name: /Recovery/ }).press("Enter");
    const trash = page.getByRole("dialog", { name: "Script Trash & Recovery", exact: true });
    await expect(trash).toContainText("Trash is empty");
    await expect(trash.getByRole("button", { name: /Cloud history/ })).toHaveCount(0);
  });
});

test("a Day Template loads as an unsaved draft and cannot overwrite the saved practice", async ({ page }, info) => {
  await saveCurrent(page);
  await expect(toast(page)).toContainText(`"${sourceTitle}" saved`);
  const [source] = await savedPractices(page);
  const fullTemplate = "Audit Template with Reps";
  await saveDayTemplate(page, fullTemplate, "Include 2 plays");
  await saveDayTemplate(page, sourceTitle, "Structure only");

  const loader = await openLibrary(page);
  await loader.getByRole("button", { name: /Day Templates/ }).press("Enter");
  const picker = page.getByRole("dialog", { name: /Script Templates/ });
  await picker.getByRole("button", { name: /Audit Tuesday Install.*structure only/ }).press("Enter");
  const choice = page.getByRole("dialog", { name: "Script Template", exact: true });
  await choice.getByRole("button", { name: "Load as new draft" }).press("Enter");
  const confirm = page.getByRole("dialog", { name: "Load Template", exact: true });
  await confirm.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(toast(page)).toContainText(`Loaded template "${sourceTitle}"`);
  await expect(page.locator("#scriptSaveStatus")).toContainText("Not in Script Library");
  await expect(calls(page)).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Name for Team Review" })).toHaveValue("Team Review");
  await expect(page.getByRole("textbox", { name: "Name for Group Review" })).toHaveValue("Group Review");
  expect(await savedPractices(page)).toEqual([source]);
  await saveCurrent(page);
  const copyName = `${sourceTitle} — Copy`;
  await expect(name(page)).toHaveValue(copyName);
  await expect(toast(page)).toContainText(`"${copyName}" saved`);
  const [original, copy] = await savedPractices(page);
  expect(original).toEqual(source);
  expect(copy).toMatchObject({ name: copyName, calls: [] });
  expect(copy.id).not.toBe(source.id);

  await openLibrary(page);
  await loader.getByRole("button", { name: /Day Templates/ }).press("Enter");
  await picker.getByRole("button", { name: new RegExp(sourceTitle) }).press("Enter");
  await choice.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Delete Template" }).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(toast(page)).toContainText("Template deleted");
  await openLibrary(page);
  await loader.getByRole("button", { name: /Day Templates/ }).press("Enter");
  await expect(picker.getByRole("button", { name: new RegExp(sourceTitle) })).toHaveCount(0);
  await picker.getByRole("button", { name: /Audit Template with Reps.*2 plays/ }).press("Enter");
  await choice.getByRole("button", { name: "Load as new draft" }).press("Enter");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(name(page)).toHaveValue(copyName);
  await expect(calls(page)).toHaveCount(0);
  await openLibrary(page);
  await loader.getByRole("button", { name: /Day Templates/ }).press("Enter");
  await picker.getByRole("button", { name: new RegExp(fullTemplate) }).press("Enter");
  await choice.getByRole("button", { name: "Load as new draft" }).press("Enter");
  await confirm.getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(name(page)).toHaveValue(fullTemplate);
  await expect(calls(page)).toHaveText(["Trips Counter Install", "Doubles Mesh Install"]);
  expect(await savedPractices(page)).toEqual([original, copy]);
  await page.screenshot({ path: info.outputPath("template-draft-saved-separately.png"), animations: "disabled", scale: "css" });
});
