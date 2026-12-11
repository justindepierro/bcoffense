const { test, expect } = require("@playwright/test");
const { writeFile } = require("node:fs/promises");
const { dismissFirstUse, goToTab } = require("./helpers");

const admin = { role: "admin", username: "recovery-admin", teamId: "script-history-audit", d1UserId: "script-history-admin" };
const existingRevision = "a".repeat(64);
const restoredRevision = "b".repeat(64);
const releaseRevision = "c".repeat(64);
const sourceRevision = "d".repeat(64);
const wrongRevision = "e".repeat(64);
const workingCall = { id: "history-audit-counter", type: "Run", formation: "Trips", personnel: "11", play: "Device Counter" };
const restoredCall = { id: "history-audit-bender", type: "Pass", formation: "Doubles", personnel: "10", play: "Recovered Bender" };
const current = { id: "current-practice", name: "Published Tuesday", date: "2026-12-01", plays: [workingCall], playerVisible: false };
const recovered = { id: "archived-practice", name: "Archive Thursday", date: "2026-12-03", plays: [restoredCall], playerVisible: false };
const candidate = { scriptId: recovered.id, sourceRevision, name: recovered.name, date: recovered.date,
  savedAt: "2026-12-03T14:35:00Z", historicalRevisionAt: 1796308500, playCount: 1, alreadyInLibrary: false };
const otherCandidate = { ...candidate, scriptId: "other-practice", sourceRevision: wrongRevision, name: "Archive Saturday", date: "2026-12-05" };
const draft = { name: "Quarantined local history draft", savedAt: new Date().toISOString(), plays: [{ play: "Keep this device copy" }] };
const archive = (page) => page.getByRole("dialog", { name: "Script Trash & Recovery", exact: true });
const history = (page) => page.getByRole("dialog", { name: "Cloud Script History", exact: true });
const query = (page) => history(page).getByRole("searchbox", { name: "Search script title or date", exact: true });
const cloudHistory = (page) => archive(page).getByRole("button", { name: /Cloud history/ });
const search = (page) => history(page).getByRole("button", { name: "Search cloud history", exact: true });
const refresh = (page) => page.getByRole("button", { name: "Refresh data", exact: true }).filter({ visible: true });
const toolbar = (page) => page.getByRole("group", { name: "Primary script actions" });
const actions = (page) => page.getByRole("dialog", { name: "Practice Script actions", exact: true });
const name = (page) => page.getByRole("textbox", { name: "Practice Title", exact: true });
const candidateRow = (page, title = recovered.name) => history(page).locator(".custom-modal-list-item").filter({
  has: page.getByText(title, { exact: true }),
});

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });
test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Requires isolated desktop cloud history fixtures.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

function deferred() {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  return { waiting, release };
}

async function useHistoryFixture(page, handlePost) {
  const reads = [];
  const posts = [];
  const workspaceWrites = [];
  const revisions = [];
  let restored = false;
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: admin } }));
  await page.route((url) => url.pathname === "/admin/script-recovery", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      reads.push(new URL(request.url()).searchParams.get("query"));
      return route.fulfill({ json: { ok: true, candidates: [{ ...candidate, alreadyInLibrary: restored }, otherCandidate] } });
    }
    if (request.method() !== "POST") return route.fulfill({ status: 405 });
    posts.push(request.postDataJSON());
    const failure = await handlePost?.(posts.length);
    if (failure) return route.fulfill({ status: 409, json: { ok: false, error: failure } });
    restored = true;
    return route.fulfill({ json: { ok: true, script: { ...candidate, alreadyInLibrary: true },
      workspaceRevision: restoredRevision, playerReleaseRevision: releaseRevision } });
  });
  await page.route((url) => url.pathname === "/workspace/revision", (route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      workspaceWrites.push(request.method());
      return route.fulfill({ status: 405, json: { error: "Fixture expects Recovery as the only write." } });
    }
    const revision = restored ? restoredRevision : existingRevision;
    const etag = `"${revision}"`;
    const headers = { ETag: etag, "X-BC-Workspace-Season": "null", "Cache-Control": "no-store" };
    if (request.headers()["if-none-match"] === etag) return route.fulfill({ status: 304, headers });
    revisions.push(revision);
    const workspace = {
      app: "BCOffense", version: 3, teamName: JSON.stringify("History QA Team"), playbook: JSON.stringify([workingCall, restoredCall]),
      savedScripts: JSON.stringify(restored ? [current, recovered] : [current]),
    };
    return route.fulfill({ headers, json: { ok: true, revision, seasonId: null, workspace } });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="admin"]')).toBeAttached();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await expect.poll(() => savedIds(page)).toEqual([current.id]);
  return { reads, posts, workspaceWrites, revisions };
}

async function seedLocalDraft(page) {
  await page.evaluate((record) => {
    if (!storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, record, { skipCloudAutoPush: true })) throw new Error("Could not seed local legacy draft");
  }, draft);
}

function savedIds(page) {
  return page.evaluate(() => getActiveSavedScripts({ repair: false }).map(({ id }) => id));
}

function storedDraft(page) {
  return page.evaluate(() => storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT));
}

async function openHistory(page) {
  await toolbar(page).getByRole("button", { name: "Actions" }).press("Enter");
  await actions(page).getByRole("button", { name: "Workspace Tools" }).press("Enter");
  const tools = page.getByRole("dialog", { name: "Workspace tools", exact: true });
  await tools.getByRole("button", { name: /Recovery/ }).press("Enter");
  await cloudHistory(page).press("Enter");
  await expect(query(page)).toBeFocused();
  await query(page).fill("Archive");
  await query(page).press("Enter");
  await expect(candidateRow(page)).toBeVisible();
}

async function closeLocalRecovery(page) {
  await archive(page).getByRole("button", { name: "Done", exact: true }).press("Enter");
  await page.keyboard.press("Escape");
}

test("Cloud restore holds the selected request, retries the same record, and preserves the working draft", async ({ page }, info) => {
  const request = deferred();
  const retryMessage = "The workspace changed while restoring. Search again and retry.";
  const fixture = await useHistoryFixture(page, async (attempt) => {
    if (attempt !== 1) return null;
    await request.waiting;
    return retryMessage;
  });
  const workingPlay = page.locator("#availablePlays .script-library-row").filter({ hasText: workingCall.play });
  if (!await workingPlay.isVisible()) await page.locator("#scriptPlayRailToggle").click();
  await workingPlay.getByRole("checkbox").check();
  await page.locator("#addSelectedBtn").click();
  await name(page).fill("Working device draft");
  await expect(page.locator("#scriptPlays .full-call")).toHaveText([`Trips ${workingCall.play}`]);
  await openHistory(page);

  const restore = candidateRow(page).getByRole("button", { name: "Restore", exact: true });
  const pending = candidateRow(page).getByRole("button", { name: "Restoring…", exact: true });
  try {
    await restore.press("Enter");
    await expect(pending).toBeDisabled();
    await expect.poll(() => fixture.posts).toEqual([{ sourceRevision, scriptId: recovered.id }]);
    await expect(candidateRow(page, otherCandidate.name).getByRole("button", { name: "Restore", exact: true })).toBeDisabled();
    await expect(search(page)).toBeDisabled();
    await expect(query(page)).toBeDisabled();
    await page.screenshot({ path: info.outputPath("cloud-restore-pending.png"), animations: "disabled", scale: "css" });
  } finally {
    request.release();
  }
  await expect(page.locator(".toast")).toContainText(retryMessage);
  await expect(restore).toBeEnabled();
  await expect(restore).toBeFocused();
  await expect(search(page)).toBeEnabled();
  await expect(history(page)).toBeVisible();
  await expect(name(page)).toHaveValue("Working device draft");
  await expect(page.locator("#scriptPlays .full-call")).toHaveText([`Trips ${workingCall.play}`]);
  expect(await savedIds(page)).toEqual([current.id]);

  await search(page).press("Enter");
  await expect(restore).toBeEnabled();
  await restore.press("Enter");
  await expect(history(page)).toBeHidden();
  await expect(page.locator(".toast")).toContainText(`${recovered.name} restored to the team cloud library.`);
  await expect(cloudHistory(page)).toBeFocused();
  expect(fixture.posts).toEqual([{ sourceRevision, scriptId: recovered.id }, { sourceRevision, scriptId: recovered.id }]);
  expect(fixture.reads).toEqual(["Archive", "Archive"]);
  expect(fixture.workspaceWrites).toEqual([]);
  await closeLocalRecovery(page);
  await refresh(page).press("Enter");
  const keepEditing = page.getByRole("dialog", { name: "Refresh data?", exact: true }).getByRole("button", { name: "Keep editing" });
  await expect(keepEditing).toBeFocused();
  await keepEditing.press("Enter");
  await expect(refresh(page)).toBeFocused();
  await expect(name(page)).toHaveValue("Working device draft");
  await expect(page.locator("#scriptPlays .full-call")).toHaveText([`Trips ${workingCall.play}`]);
  expect(await savedIds(page)).toEqual([current.id]);
  await writeFile(info.outputPath("held-restore-requests.json"), JSON.stringify(fixture, null, 2));
});

test("Cloud restore receipt points to Refresh and only the recovered script joins the local library", async ({ page }, info) => {
  const fixture = await useHistoryFixture(page);
  await seedLocalDraft(page);
  await openHistory(page);
  const restore = candidateRow(page).getByRole("button", { name: "Restore", exact: true });
  await restore.press("Enter");
  await expect(history(page)).toBeHidden();
  await expect(page.locator(".toast")).toContainText(`${recovered.name} restored to the team cloud library. Refresh this page to load it here.`);
  await expect(cloudHistory(page)).toBeFocused();
  expect(fixture.posts).toEqual([{ sourceRevision, scriptId: recovered.id }]);
  expect(await savedIds(page)).toEqual([current.id]);
  expect(await storedDraft(page)).toEqual(draft);
  await page.screenshot({ path: info.outputPath("cloud-restore-receipt.png"), animations: "disabled", scale: "css" });

  await closeLocalRecovery(page);
  const navigation = page.waitForEvent("framenavigated", { predicate: (frame) => frame === page.mainFrame() });
  await refresh(page).press("Enter");
  await navigation;
  await expect(page.locator('body.app-ready[data-auth-role="admin"]')).toHaveAttribute("data-active-tab", "script");
  await expect.poll(() => savedIds(page)).toEqual([current.id, recovered.id]);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS)?.lastWorkspaceRevision)).toBe(restoredRevision);
  expect(await storedDraft(page)).toEqual(draft);
  await toolbar(page).getByRole("button", { name: "Actions" }).press("Enter");
  await actions(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
  const library = page.getByRole("dialog", { name: "Load practice script", exact: true });
  await expect(library.getByRole("button", { name: new RegExp(`^${current.name}`) })).toBeVisible();
  const recoveredEntry = library.getByRole("button", { name: new RegExp(`^${recovered.name}`) });
  await expect(recoveredEntry).toHaveCount(1);
  await recoveredEntry.press("Enter");
  await expect(name(page)).toHaveValue(recovered.name);
  await expect(page.locator("#scriptPlays .full-call")).toHaveText([`Doubles ${restoredCall.play}`]);
  // Startup and foreground refresh can read the same head concurrently.
  const revisionChanges = fixture.revisions.filter((revision, index) => revision !== fixture.revisions[index - 1]);
  expect(revisionChanges).toEqual([existingRevision, restoredRevision]);
  expect(fixture.workspaceWrites).toEqual([]);
  await writeFile(info.outputPath("refreshed-recovery.json"), JSON.stringify(fixture, null, 2));
});

test("A held restore can finish after dismissal without closing a newly opened History view", async ({ page }) => {
  const request = deferred();
  const fixture = await useHistoryFixture(page, () => request.waiting);
  await seedLocalDraft(page);
  await openHistory(page);
  try {
    await candidateRow(page).getByRole("button", { name: "Restore", exact: true }).press("Enter");
    await expect(candidateRow(page).getByRole("button", { name: "Restoring…", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(cloudHistory(page)).toBeFocused();
    await cloudHistory(page).press("Enter");
    await expect(history(page)).toContainText("Restoring a saved script…");
    await expect(query(page)).toBeDisabled();
    await expect(history(page).getByRole("button", { name: "Done", exact: true })).toBeFocused();
  } finally {
    request.release();
  }
  await expect(page.locator(".toast")).toContainText(`${recovered.name} restored to the team cloud library.`);
  await expect(history(page)).toBeVisible();
  await expect(query(page)).toBeEnabled();
  await query(page).fill("Archive");
  await query(page).press("Enter");
  await expect(candidateRow(page)).toContainText("Already restored");
  await expect(candidateRow(page).getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  expect(fixture.posts).toEqual([{ sourceRevision, scriptId: recovered.id }]);
  expect(await storedDraft(page)).toEqual(draft);
});
