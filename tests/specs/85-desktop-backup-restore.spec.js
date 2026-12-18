const fs = require("node:fs/promises");
const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.use({ serviceWorkers: "block", acceptDownloads: true, viewport: { width: 1440, height: 900 } });

const teamId = "qa-portable-restore";
const play = (id, name) => ({ id, mediaId: `play:${id}`, play: name, formation: "Trips", type: "Run", personnel: "11" });
const current = { team: "QA Current Team", play: play("qa-current", "Current Counter"), script: "Current Practice" };
const exported = { team: "QA Exported Team", play: play("qa-exported", "Exported Sweep"), script: "Exported Practice" };
const remote = { team: "QA Published Team", play: play("qa-cloud", "Published Dive"), script: "Published Practice" };

function practice(workspace) {
  return [{ id: `script-${workspace.play.id}`, name: workspace.script, date: "2026-12-01", plays: [workspace.play] }];
}

function portableData(workspace) {
  return { app: "BCOffense", version: 3, exportDate: "2026-12-01T19:00:00Z", playbook: JSON.stringify([workspace.play]),
    teamName: JSON.stringify(workspace.team), savedScripts: JSON.stringify(practice(workspace)) };
}

async function openWorkspace(page) {
  const requests = [];
  let cloudCopy = null;
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true,
    user: { username: "admin", label: "Backup fixture admin", role: "admin", teamId, d1UserId: "qa-backup-admin" } } }));
  await page.route((url) => ["/workspace/revision", "/sync/backup"].includes(url.pathname), (route) => {
    const method = route.request().method();
    const { pathname } = new URL(route.request().url());
    requests.push({ pathname, method });
    if (pathname === "/workspace/revision" && method === "GET" && cloudCopy) {
      return route.fulfill({ json: { workspace: cloudCopy, revision: "a".repeat(64), updatedAt: cloudCopy.exportDate, size: JSON.stringify(cloudCopy).length } });
    }
    return route.fulfill({ status: method === "GET" ? 404 : 409, json: { error: "Disposable backup fixture has no remote writer." } });
  });
  const loginResponse = await page.request.post("/auth/login", {
    data: { username: "admin", password: "local-test" },
  });
  expect(loginResponse.ok()).toBe(true);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="admin"]')).toBeAttached();
  await dismissFirstUse(page);
  await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.startWorkspaceTabLease()
    .then(() => "ready", (error) => {
      if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
      throw error;
    }))).toBe("ready");
  return { requests, publishFixture: (backup) => { cloudCopy = backup; } };
}

async function seed(page, workspace) {
  await page.evaluate(async ({ fixture, scripts, identity }) => {
    const options = { skipCloudAutoPush: true };
    if (!(await storageManager.setPlaybook([fixture.play], options))) throw new Error("Backup fixture playbook could not be saved");
    storageManager.set(STORAGE_KEYS.TEAM_NAME, fixture.team, options);
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, scripts, options);
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      workspaceTeamId: identity, lastWorkspaceRevision: "fixture-current-revision",
      workspaceSeasonOrigin: { teamId: identity, seasonId: null },
    }, options);
    await reloadAppFromStorage({ targetTab: "playbook" });
    setWorkspaceSurface("app", { initModules: true });
  }, { fixture: workspace, scripts: practice(workspace), identity: teamId });
  await goToTab(page, "playbook");
  await expect(page.locator("#playbookTable tbody")).toContainText(workspace.play.play);
}

function stored(page) {
  return page.evaluate(async () => ({
    playbook: (await storageManager.getPlaybook())?.map(({ id, play }) => ({ id, play })),
    team: storageManager.get(STORAGE_KEYS.TEAM_NAME),
    scripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []).map(({ name, plays }) => ({ name, calls: plays.map(({ play }) => play) })),
    schedule: storageManager.get(STORAGE_KEYS.SCHEDULE, null),
    settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
    snapshots: (await stagedRestore.listSnapshots()).map(({ purpose, state, restoreKeys }) => ({ purpose, state, restoreKeys })),
  }));
}

function expectedWorkspace(workspace) {
  return { playbook: [{ id: workspace.play.id, play: workspace.play.play }], team: workspace.team,
    scripts: [{ name: workspace.script, calls: [workspace.play.play] }] };
}

const dataMenu = (page) => page.getByRole("button", { name: "Open data management menu", exact: true });
const recovery = (page) => page.getByRole("dialog", { name: "Save & Recovery", exact: true });

async function dataAction(page, label) {
  await dataMenu(page).press("Enter");
  return page.getByRole("menuitem", { name: label, exact: true });
}

async function chooseBackup(page, buffer) {
  const importAction = await dataAction(page, "Import Backup");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), importAction.click()]);
  await chooser.setFiles({ name: "workspace-backup.json", mimeType: "application/json", buffer });
}

test.beforeEach(async ({ baseURL }, testInfo) => {
  const projects = testInfo.title.startsWith("Phone recovery") ? ["webkit-iphone"] : ["chromium-desktop", "desktop-webkit"];
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !projects.includes(testInfo.project.name), "Requires a disposable local recovery fixture.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
});

test("A downloaded backup can be previewed, canceled, applied, and selectively undone", async ({ page }, testInfo) => {
  const { requests } = await openWorkspace(page);
  await seed(page, exported);
  // Leave this section out of the downloaded fixture, with no queued schedule edit.
  await page.evaluate(() => localStorage.removeItem(_localStorageKeyFor(STORAGE_KEYS.SCHEDULE)));
  await page.locator('.app-header [data-action="showUpload"]:visible').click();
  const exportButton = page.getByTestId("export-backup");
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toMatch(/^bcoffense-workspace-backup-\d{4}-\d\d-\d\d\.json$/);
  const bytes = await fs.readFile(await download.path());
  const file = JSON.parse(bytes.toString());
  expect(file).toMatchObject({ app: "BCOffense", teamName: JSON.stringify(exported.team) });
  expect(JSON.parse(file.playbook)).toContainEqual(expect.objectContaining(exported.play));
  expect(JSON.parse(file.savedScripts)).toContainEqual(expect.objectContaining({ name: exported.script }));
  for (const field of ["schedule", "authSession", "cloudSyncSettings", "scriptDraft", "theme"]) expect(file).not.toHaveProperty(field);
  const exportedNotice = page.getByRole("dialog", { name: "Workspace Backup Exported" });
  await expect(exportedNotice).toContainText("Cloud video, accounts, drafts, and pending uploads");
  await page.keyboard.press("Escape");
  await expect(exportedNotice).toBeHidden();
  await expect(exportButton).toBeFocused();
  await page.getByTestId("back-to-app").click();

  await seed(page, current);
  const untouchedSchedule = [{ id: "qa-untouched-schedule", opponent: "Unaffected Opponent", date: "2026-12-12" }];
  await page.evaluate((schedule) => storageManager.set(STORAGE_KEYS.SCHEDULE, schedule, { skipCloudAutoPush: true }), untouchedSchedule);
  const before = await stored(page);
  await chooseBackup(page, Buffer.from("{broken"));
  const importError = page.getByRole("dialog", { name: "Import Error" });
  await expect(importError).toContainText("Invalid JSON");
  await importError.getByRole("button", { name: "OK" }).click();
  await expect(importError).toBeHidden();
  await expect(dataMenu(page)).toBeFocused();
  await chooseBackup(page, Buffer.from(JSON.stringify({ ...file, playbook: "not section JSON" })));
  await expect(importError).toContainText("playbook is not valid JSON");
  await page.keyboard.press("Escape");
  await expect(importError).toBeHidden();
  expect(await stored(page)).toEqual(before);

  await chooseBackup(page, bytes);
  const preview = page.getByRole("dialog", { name: "Restore Backup", exact: true });
  await expect(preview).toContainText(/Items: \d+/);
  await expect(preview).toContainText("Existing diagrams will be kept");
  await expect(preview.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("portable-restore-preview.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(dataMenu(page)).toBeFocused();
  expect(await stored(page)).toEqual(before);

  await chooseBackup(page, bytes);
  await preview.getByRole("button", { name: "Restore", exact: true }).click();
  const restored = page.getByRole("dialog", { name: "Restored", exact: true });
  await expect(restored).toContainText("Backup restored successfully");
  await expect(restored).toContainText("local team-workspace snapshot");
  await restored.getByRole("button", { name: "OK" }).click();
  await expect(restored).toBeHidden();
  await expect(dataMenu(page)).toBeFocused();
  await expect(page.locator("#teamSubtitle")).toHaveText(exported.team);
  await expect(page.locator("#playbookTable tbody")).toContainText(exported.play.play);
  const imported = await stored(page);
  expect(imported).toMatchObject({ ...expectedWorkspace(exported), schedule: untouchedSchedule,
    settings: { workspaceTeamId: teamId, workspaceSeasonOrigin: null, lastWorkspaceRevision: "" } });
  expect(imported.snapshots).toContainEqual(expect.objectContaining({ purpose: "before-portable-import",
    restoreKeys: expect.arrayContaining(["playbook", "teamName", "savedScripts"]) }));
  expect(imported.snapshots[0].restoreKeys).not.toContain("schedule");
  await page.reload();
  await goToTab(page, "playbook");
  await expect(page.locator("#playbookTable tbody")).toContainText(exported.play.play);
  expect(await stored(page)).toMatchObject(expectedWorkspace(exported));
  const laterSchedule = [{ ...untouchedSchedule[0], opponent: "Later Schedule Edit" }];
  await page.evaluate((schedule) => storageManager.set(STORAGE_KEYS.SCHEDULE, schedule, { skipCloudAutoPush: true }), laterSchedule);

  await (await dataAction(page, "Recovery Tools")).click();
  const undoAction = recovery(page).getByRole("button", { name: "Undo recovery", exact: true });
  await undoAction.click();
  const undo = page.getByRole("dialog", { name: "Undo device recovery", exact: true });
  await expect(undo).toContainText("Other team fields are kept");
  await expect(undo.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(undo).toBeHidden();
  await expect(undoAction).toBeFocused();
  expect(await stored(page)).toMatchObject(expectedWorkspace(exported));
  await undoAction.click();
  await undo.getByRole("button", { name: "Undo This Restore", exact: true }).click();
  await expect(undo).toContainText("Restore undone.");
  await expect(undo.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  await expect(page.locator("#teamSubtitle")).toHaveText(current.team);
  await expect(page.locator("#playbookTable tbody")).toContainText(current.play.play);
  expect(await stored(page)).toMatchObject({ ...expectedWorkspace(current), schedule: laterSchedule });
  await page.screenshot({ path: testInfo.outputPath("portable-backup-undone.png"), scale: "css", animations: "disabled" });
  await undo.getByRole("button", { name: "Done", exact: true }).click();
  await expect(undoAction).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(recovery(page)).toBeHidden();
  await expect(dataMenu(page)).toBeFocused();
  expect(requests.filter(({ method }) => method !== "GET")).toEqual([]);
});

test("Cloud recovery preview traps focus and can return or undo without leaving Recovery Tools", async ({ page }, testInfo) => {
  const fixture = await openWorkspace(page);
  await seed(page, current);
  const before = await stored(page);
  fixture.publishFixture(portableData(remote));
  await (await dataAction(page, "Recovery Tools")).click();
  const recover = recovery(page).getByRole("button", { name: "Recover this device", exact: true });
  await recover.click();
  const preview = page.getByRole("dialog", { name: "Review team workspace recovery", exact: true });
  const cancel = preview.getByRole("button", { name: "Cancel", exact: true });
  const apply = preview.getByRole("button", { name: "Save Snapshot & Restore", exact: true });
  await expect(preview).toContainText(/team-safe changes? detected/);
  await expect(preview).toContainText("1 → 1");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(apply).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(recover).toBeEnabled();
  await expect(recover).toBeFocused();
  await expect(recovery(page)).toContainText("Cloud workspace is available for recovery.");
  expect(await stored(page)).toEqual(before);

  await recover.click();
  await expect(cancel).toBeFocused();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("cloud-workspace-preview.png"), scale: "css", animations: "disabled" });
  await apply.click();
  await expect(preview).toContainText("Device workspace restored safely.");
  await expect(preview.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  await expect(page.locator("#teamSubtitle")).toHaveText(remote.team);
  await expect(page.locator("#playbookTable tbody")).toContainText(remote.play.play);
  expect(await stored(page)).toMatchObject(expectedWorkspace(remote));
  await preview.getByRole("button", { name: "Undo This Restore", exact: true }).click();
  await expect(preview).toContainText("Restore undone.");
  await expect(page.locator("#teamSubtitle")).toHaveText(current.team);
  await expect(page.locator("#playbookTable tbody")).toContainText(current.play.play);
  expect(await stored(page)).toMatchObject(expectedWorkspace(current));
  await preview.getByRole("button", { name: "Done", exact: true }).click();
  await expect(preview).toBeHidden();
  await expect(recover).toBeFocused();

  await recover.click();
  await apply.click();
  await preview.getByRole("button", { name: "Done", exact: true }).click();
  const undoAction = recovery(page).getByRole("button", { name: "Undo recovery", exact: true });
  await undoAction.click();
  const history = page.getByRole("dialog", { name: "Device recovery history", exact: true });
  await expect(history.getByRole("button", { name: /Before undo/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await expect(undoAction).toBeFocused();
  await undoAction.click();
  await history.getByRole("button", { name: /Before recovery/ }).press("Space");
  const restore = page.getByRole("dialog", { name: "Undo device recovery", exact: true });
  await expect(restore.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(restore).toBeHidden();
  await expect(undoAction).toBeFocused();
  expect(await stored(page)).toMatchObject(expectedWorkspace(remote));
  expect(fixture.requests.filter(({ method }) => method !== "GET")).toEqual([]);
  expect(fixture.requests.some(({ pathname }) => pathname === "/sync/backup")).toBe(false);
});

test("Cloud recovery refuses a different season before preview or snapshot", async ({ page }) => {
  const fixture = await openWorkspace(page);
  await seed(page, current);
  const before = await stored(page);
  await page.route("**/workspace/revision", (route) => route.fulfill({
    headers: { "X-BC-Workspace-Storage-Scope": "season-v1", "X-BC-Workspace-Season": encodeURIComponent(JSON.stringify("new-season")) },
    json: { workspace: portableData(remote), revision: "b".repeat(64) },
  }));
  await (await dataAction(page, "Recovery Tools")).click();
  await recovery(page).getByRole("button", { name: "Recover this device", exact: true }).click();
  await expect(recovery(page)).toContainText("Open the current season");
  await expect(page.getByRole("dialog", { name: "Review team workspace recovery" })).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
  expect(fixture.requests.some(({ pathname }) => pathname === "/sync/backup")).toBe(false);
});

test.describe("Phone recovery", () => {
  test.use({ viewport: { width: 393, height: 852 } });
  test("Phone recovery previews the 181-play revision instead of the 529-play legacy backup", async ({ page }) => {
    const fixture = await openWorkspace(page);
    const plays = Array.from({ length: 529 }, (_, i) => play(String(i), "Call " + i));
    await page.evaluate(async (local) => {
      await storageManager.setPlaybook(local, { skipCloudAutoPush: true });
      openCloudSyncModal();
    }, plays.slice(0, 177));
    let legacyReads = 0;
    await page.route("**/sync/backup", (route) => {
      legacyReads++;
      return route.fulfill({ json: { backup: { ...portableData(exported), playbook: JSON.stringify(plays) } } });
    });
    fixture.publishFixture({ ...portableData(remote), playbook: JSON.stringify(plays.slice(0, 181)) });
    await recovery(page).getByRole("button", { name: "Recover this device", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "Review team workspace recovery" });
    await expect(preview).toContainText("177 → 181");
    expect(legacyReads).toBe(0);
    await preview.getByRole("button", { name: "Cancel" }).click();
    expect((await stored(page)).playbook).toHaveLength(177);
  });
});
