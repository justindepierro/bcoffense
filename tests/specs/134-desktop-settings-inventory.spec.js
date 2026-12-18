const { expect, test } = require("@playwright/test");
const { readFile, writeFile } = require("node:fs/promises");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const call = { id: "settings-inventory-call", type: "Run", formation: "Trips", personnel: "11", play: "Settings Audit Counter" };
const settings = (page) => page.getByRole("region", { name: "File upload and settings", exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const settingsHeader = (page) => page.locator('.app-header-actions > [data-action="showUpload"]');
const more = (page) => page.getByTestId("tab-utilities");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop Settings and recovery workspace.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

async function captureControls(page, info, surface, scope, outcome) {
  const controls = await scope.evaluate((root) => Array.from(root.querySelectorAll(
    "button, input, select, textarea, summary, a[href], [data-action], [data-onchange], [data-oninput]",
  )).map((el) => ({
    id: el.id || null,
    tag: el.tagName.toLowerCase(),
    label: (el.getAttribute("aria-label") || el.textContent.trim() || el.getAttribute("title") || "").replace(/\s+/g, " "),
    parameters: Object.fromEntries(Object.entries(el.dataset)),
    visible: el.getClientRects().length > 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
      getComputedStyle(el).visibility !== "hidden",
    disabled: el.matches(':disabled, [aria-disabled="true"]'),
    pressed: el.getAttribute("aria-pressed"),
    expanded: el.getAttribute("aria-expanded"),
    controls: el.getAttribute("aria-controls"),
    focused: el === document.activeElement,
  })));
  await writeFile(info.outputPath(`${surface}.json`), JSON.stringify({
    build: process.env.BCOFFENSE_GATE_COMMIT || null,
    engine: page.context().browser().browserType().name(),
    browserVersion: page.context().browser().version(),
    viewport: page.viewportSize(),
    theme: await page.locator("html").getAttribute("data-theme") || "light",
    surface,
    outcome,
    route: new URL(page.url()).pathname,
    role: await page.locator("body").getAttribute("data-auth-role"),
    managedCoach: await page.locator("body").getAttribute("data-auth-managed-coach"),
    controls,
  }, null, 2) + "\n");
}

async function openAdminSettings(page, { viaMore = false } = {}) {
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (play) => {
    if (!await storageManager.setPlaybook([play], { skipCloudAutoPush: true })) throw new Error("Could not seed Settings fixture.");
    plays = [play];
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, call);
  await goToTab(page, "playbook");
  if (viaMore) {
    await more(page).press("Enter");
    await page.getByRole("menuitem", { name: "Load New CSV", exact: true }).press("Enter");
  } else await settingsHeader(page).press("Enter");
  await expect(settings(page)).toBeVisible();
  await expect(page.locator("#mainApp")).toBeHidden();
}

async function chooseFile(page, button, file) {
  const event = page.waitForEvent("filechooser");
  await button.press("Enter");
  await (await event).setFiles(file);
}

test("Settings CSV Template supports keyboard download and returns focus after Escape", async ({ page, browserName }, info) => {
  await openAdminSettings(page);
  await captureControls(page, info, "admin-settings-header", settings(page), "Header Settings opened the admin workspace by keyboard");
  const template = settings(page).getByRole("button", { name: "CSV Template", exact: true });
  await template.press("Enter");
  const chooser = dialog(page, "CSV Column Templates");
  await expect(chooser).toBeVisible();
  const downloadButtons = chooser.getByRole("button", { name: /Download Template/ });
  const offense = downloadButtons.nth(0);
  const defense = downloadButtons.nth(1);
  const ok = chooser.getByRole("button", { name: "OK", exact: true });
  await expect(offense).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(ok).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(offense).toBeFocused();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 4500 }), page.keyboard.press("Enter")]);
  expect(download.suggestedFilename()).toBe("offensive_playbook_template.csv");
  const headers = (await readFile(await download.path(), "utf8")).trim().split(",");
  expect(headers).toHaveLength(43);
  expect(headers.slice(0, 3)).toEqual(["PlayType", "Personnel", "Formation"]);
  expect(headers.at(-1)).toBe("PlayerNotes");
  await expect(chooser).toBeVisible();
  await expect(offense).toBeFocused();
  await captureControls(page, info, "csv-template-dialog", chooser, "Enter downloaded the offensive template and kept the dialog open");
  await page.screenshot({ path: info.outputPath("settings-csv-template.png"), animations: "disabled", scale: "css" });
  // WebKit on macOS uses Option+Tab to include buttons in the default tab order.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(defense).toBeFocused();
  const [scoutingDownload] = await Promise.all([page.waitForEvent("download", { timeout: 4500 }), page.keyboard.press("Enter")]);
  expect(scoutingDownload.suggestedFilename()).toBe("defensive_tendencies_template.csv");
  const scoutingHeaders = (await readFile(await scoutingDownload.path(), "utf8")).trim().split(",");
  expect(scoutingHeaders).toHaveLength(35);
  expect(scoutingHeaders.slice(0, 3)).toEqual(["Opponent", "Week", "Game"]);
  await page.keyboard.press("Escape");
  await expect(chooser).toBeHidden();
  await expect(template).toBeFocused();
});

test("More opens Settings and its CSV chooser previews the intended call before Cancel", async ({ page }, info) => {
  await openAdminSettings(page, { viaMore: true });
  await captureControls(page, info, "admin-settings-more", settings(page), "More > Load New CSV reached the same Settings controls");
  const button = settings(page).getByRole("button", { name: "Choose CSV File", exact: true });
  await chooseFile(page, button, { name: "settings-review.csv", mimeType: "text/csv", buffer: Buffer.from("PlayType,Personnel,Formation,Play\nPass,11,Wing,Previewed Settings Play") });
  const review = dialog(page, "Import Playbook CSV");
  await expect(review).toContainText("Previewed Settings Play");
  await captureControls(page, info, "settings-csv-review", review, "Keyboard file chooser reached review without writing");
  await review.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(review).toBeHidden();
  await expect(settings(page)).toBeVisible();
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([call]);
});

test("Settings exports a portable backup and its own Import Backup returns focus after Cancel or error", async ({ page }, info) => {
  await openAdminSettings(page);
  const exportButton = settings(page).getByRole("button", { name: "Export Backup", exact: true });
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.press("Enter")]);
  const exported = dialog(page, "Workspace Backup Exported");
  await expect(exported).toContainText("Cloud video, accounts, drafts, and pending uploads are outside this export.");
  const bytes = await readFile(await download.path());
  const file = JSON.parse(bytes.toString());
  expect(JSON.parse(file.playbook)).toEqual([call]);
  expect(file).not.toHaveProperty("scriptDraft");
  await page.keyboard.press("Escape");
  await expect(exported).toBeHidden();
  await expect(exportButton).toBeFocused();

  const importButton = settings(page).getByRole("button", { name: "Import Backup", exact: true });
  await chooseFile(page, importButton, { name: "settings-restore.json", mimeType: "application/json", buffer: bytes });
  const preview = dialog(page, "Restore Backup");
  await expect(preview.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await captureControls(page, info, "settings-restore-preview", preview, "Settings import preview placed focus on Cancel");
  await page.screenshot({ path: info.outputPath("settings-restore-preview.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(importButton).toBeFocused();

  await chooseFile(page, importButton, { name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{broken") });
  const error = dialog(page, "Import Error");
  await expect(error).toContainText("Invalid JSON");
  await captureControls(page, info, "settings-restore-error", error, "Malformed backup was rejected before any restore");
  await page.keyboard.press("Escape");
  await expect(error).toBeHidden();
  await expect(importButton).toBeFocused();
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([call]);
});

test("Admin recovery exposes an empty history and disables retrieval while a request is pending", async ({ page }, info) => {
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: {
    role: "admin", username: "admin", d1UserId: "settings-recovery-admin", teamId: "settings-recovery-team",
  } } }));
  await openAdminSettings(page);
  const drafts = settings(page).getByRole("button", { name: "Review old drafts", exact: true });
  await drafts.press("Enter");
  const legacy = dialog(page, "Review Legacy Recovery");
  await expect(legacy).toContainText("No legacy recovery drafts are stored on this device.");
  await expect(legacy.getByRole("button", { name: /Discard/ })).toHaveCount(0);
  await captureControls(page, info, "settings-recovery-empty-drafts", legacy, "Empty device had no destructive draft actions");
  await page.keyboard.press("Escape");
  await expect(legacy).toBeHidden();
  await expect(drafts).toBeFocused();

  const advanced = settings(page).getByRole("button", { name: "Advanced admin tools", exact: true });
  await advanced.press("Enter");
  const recovery = dialog(page, "Save & Recovery");
  const close = recovery.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  const undo = recovery.getByRole("button", { name: "Undo recovery", exact: true });
  await undo.press("Enter");
  await expect(page.locator(".toast")).toContainText("No local recovery snapshot is available");
  await expect(recovery).toBeVisible();

  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const requests = [];
  await page.route("**/workspace/revision", async (route) => {
    requests.push(route.request().method());
    await hold;
    await route.fulfill({ status: 503, json: { error: "Audit recovery service unavailable" } });
  });
  const recover = recovery.getByRole("button", { name: "Recover this device", exact: true });
  try {
    await recover.press("Enter");
    await expect(recover).toBeDisabled();
    await expect(recovery.locator("#cloudSyncModalStatus")).toContainText("Fetching team workspace");
    await captureControls(page, info, "settings-recovery-pending", recovery, "Recovery retrieval was disabled during the pending read");
  } finally {
    release();
  }
  await expect(recovery.locator("#cloudSyncModalStatus")).toContainText("Audit recovery service unavailable");
  await expect(recover).toBeEnabled();
  await expect(recover).toBeFocused();
  expect(requests).toEqual(["GET"]);
  await captureControls(page, info, "settings-recovery-retry", recovery, "Failed read re-enabled and refocused recovery for retry");
  await page.keyboard.press("Escape");
  await expect(recovery).toBeHidden();
  await expect(advanced).toBeFocused();
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([call]);
});

for (const access of ["signed-out", "coach", "managed-coach", "player"]) {
  test(`${access} has no reachable admin Settings or recovery launchers`, async ({ page }, info) => {
    if (access === "managed-coach") {
      await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: {
        role: "coach", username: "settings-managed", d1UserId: "settings-managed", teamId: "team-e2e",
        managedCoach: true, permissions: ["feature:edit_workspace", "feature:media_upload"],
      } } }));
      await page.goto("/");
      await expect(page.locator("body")).toHaveAttribute("data-auth-managed-coach", "true");
    } else if (access === "signed-out") {
      await page.goto("/");
      await expect(page.locator("#authLoginOverlay")).toBeVisible();
    } else await login(page, { role: access, username: access });
    if (access !== "signed-out") {
      await expect(page.locator("body")).toHaveAttribute("data-auth-role", access === "managed-coach" ? "coach" : access);
      await expect(page.locator("#startupLoader")).toBeHidden();
      await dismissFirstUse(page);
      if (access === "coach") {
        await expect(more(page)).toBeVisible();
        await more(page).press("Enter");
        await expect(page.getByRole("menuitem", { name: "Load New CSV", exact: true })).toHaveCount(0);
        await captureControls(page, info, `${access}-more`, page.getByRole("menu", { name: "More tools", exact: true }), "Admin CSV entry was absent");
        await page.keyboard.press("Escape");
      } else {
        await expect(more(page)).toBeHidden();
      }
    }
    await expect(settingsHeader(page)).toBeHidden();
    await expect(settings(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Review old drafts", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Advanced admin tools", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Import Backup", exact: true })).toHaveCount(0);
    await captureControls(page, info, `${access}-header`, page.locator(".app-header-actions"), "Header Settings was unavailable");
    await captureControls(page, info, `${access}-settings`, page.locator("#uploadSection"), "Admin Settings remained outside the rendered focus path");
  });
}
