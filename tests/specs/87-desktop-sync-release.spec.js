const { expect, test } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const teamId = "desktop-sync-release-audit";
const admin = { role: "admin", username: "audit-admin", d1UserId: "audit-admin", teamId };
const player = { role: "player", username: "audit-player", d1UserId: "audit-player", teamId };
const initialRevision = "a".repeat(64);
const committedRevision = "b".repeat(64);
const initialRelease = "c".repeat(64);
const committedRelease = "d".repeat(64);
const committedReleasePointer = "e".repeat(64);
const publishName = "Exact Audit Practice";
const power = { _id: "sync-audit-power", id: "sync-audit-power", mediaId: "play:sync-audit-power", formation: "Trips", play: "Audit Power", personnel: "11", type: "Run" };
const counter = { _id: "sync-audit-counter", id: "sync-audit-counter", mediaId: "play:sync-audit-counter", formation: "Wing", play: "Audit Counter", personnel: "12", type: "Run" };
const image = readFileSync(join(__dirname, "../../icons/icon-192.png"));
const saveStatus = (page) => page.locator("#saveStatus");
const dock = (page) => page.locator("#workspaceSyncDock");
const syncDialog = (page) => page.getByRole("dialog", { name: "Team sync status" });
const presentation = (page) => page.locator("#playPresentationOverlay");

function fixture() {
  const date = new Date().toISOString().slice(0, 10);
  return {
    writes: [],
    releaseReads: [],
    readinessReads: [],
    alerts: [],
    revision: initialRevision,
    releaseRevision: initialRelease,
    releasePointer: initialRelease,
    workspace: {
      app: "BCOffense", version: 3, playbook: JSON.stringify([power, counter]), teamName: JSON.stringify("Sync Audit Team"),
      savedScripts: JSON.stringify([{ id: "sync-audit-practice", name: publishName, date, savedAt: `${date}T08:00:00Z`,
        playerVisible: false, plays: [{ ...power, reps: 3 }, { ...counter, reps: 2 }] }]),
      callSheet: JSON.stringify({ "1st-down": { left: [power], right: [] } }),
    },
  };
}

function releasedScripts(state) {
  return JSON.parse(state.workspace.savedScripts || "[]").filter((script) => script.playerVisible);
}

async function installRoutes(page, state, user) {
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: typeof user === "function" ? user() : user } }));
  await page.route("**/workspace/revision", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const payload = request.postDataJSON();
      state.writes.push({
        prior: request.headers()["x-bc-expected-workspace-revision"], team: request.headers()["x-bc-expected-team"], payload,
      });
      if (state.onWrite) {
        const response = await state.onWrite(state.writes.at(-1));
        if (response) return route.fulfill(response);
      }
      state.workspace = payload;
      state.revision = committedRevision;
      state.releaseRevision = committedRelease;
      state.releasePointer = committedReleasePointer;
      return route.fulfill({ json: {
        ok: true, revision: committedRevision, playerReleaseRevision: committedReleasePointer,
        updatedAt: new Date().toISOString(),
        release: { revision: committedRelease, diagramCount: 2, scriptCount: releasedScripts(state).length },
      } });
    }
    // A complete, unchanged 200 also covers the conditional-refresh path in
    // desktop WebKit, which does not support route.fulfill({ status: 304 }).
    if (state.onWorkspaceRead) await state.onWorkspaceRead();
    return route.fulfill({
      headers: { ETag: `"${state.revision}"`, "X-BC-Workspace-Season": "null", "X-BC-Workspace-Release": state.releasePointer },
      json: { ok: true, revision: state.revision, seasonId: null, workspace: state.workspace },
    });
  });
  await page.route("**/media/player-readiness", async (route) => {
    state.readinessReads.push(state.releaseRevision);
    if (state.readyGate) await state.readyGate;
    return route.fulfill({ json: {
      ok: true, teamId, seasonId: null, revision: state.releaseRevision, scripts: releasedScripts(state),
      signals: [{ visibility: "published", clipCount: 1 }], quizSourceSettings: { script: { state: "published" } },
      mediaIds: [power.mediaId, counter.mediaId],
    } });
  });
  await page.route("**/player/release", (route) => {
    state.releaseReads.push(state.releaseRevision);
    return route.fulfill({ json: {
      ok: true, release: {
        schema: "bcoffense.player-release/v1",
        release: { revision: state.releaseRevision, teamId, updatedAt: new Date().toISOString() },
        team: { name: "Sync Audit Team" },
        scripts: releasedScripts(state), playbook: [power, counter],
        media: { diagramMediaIds: state.revision === committedRevision ? [power.mediaId, counter.mediaId] : [], diagrams: [], clipSigs: [] },
      },
    } });
  });
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/notifications/broadcast", (route) => {
    state.alerts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/clips/sigs*", (route) => route.fulfill({
    json: { ok: true, teamId, sigs: [power.mediaId, counter.mediaId] },
  }));
  const manifest = (sig) => ({
    ok: true, published: true, available: sig === power.mediaId,
    version: "audit-diagram-v1", contentType: "image/png", size: image.length,
  });
  await page.route("**/images/batch-manifest", (route) => route.fulfill({ json: {
    manifests: Object.fromEntries(route.request().postDataJSON().sigs.map((sig) => [sig, manifest(sig)])),
  } }));
  await page.route("**/images/manifest?*", (route) => route.fulfill({
    json: manifest(new URL(route.request().url()).searchParams.get("sig")),
  }));
  await page.route("**/images/file?*", (route) => {
    const sig = new URL(route.request().url()).searchParams.get("sig");
    return sig === power.mediaId ? route.fulfill({ body: image, contentType: "image/png" }) : route.fulfill({ status: 404, body: "" });
  });
}

async function openShell(page, role) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(`body.app-ready[data-auth-role="${role}"]`)).toBeAttached();
  await expect(page.locator("body")).not.toHaveClass(/app-booting/);
  await dismissFirstUse(page);
}

async function readIntent(page) {
  return page.evaluate((team) => storageManager.getPendingWorkspaceSyncLedger(team), teamId);
}

function deferred() {
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  return { gate, finish };
}

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Publishes only into local staff and player fixtures.");
});

test("Stored and current partial publish receipts point to the exact Media Inventory gap", async ({ page, baseURL }, info) => {
  const state = fixture();
  const scripts = JSON.parse(state.workspace.savedScripts);
  scripts[0].playerVisible = true;
  state.workspace.savedScripts = JSON.stringify(scripts);
  const blockedWrites = [];
  const fixtureWarmups = [];
  const inventoryReads = [];
  const fixtureOrigin = new URL(baseURL).origin;
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== fixtureOrigin) return route.abort();
    if (!["GET", "HEAD"].includes(request.method())) {
      blockedWrites.push({ path: url.pathname, method: request.method() });
      return route.fulfill({ status: 405, json: { error: "Unexpected fixture write" } });
    }
    return route.continue();
  });
  await installRoutes(page, state, admin);
  await page.route(/\/media\/migrate-legacy-(?:signal|play-clip)-manifests$/, (route) => {
    fixtureWarmups.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: { ok: true, complete: true, migrated: [], continuation: null } });
  });
  await page.route("**/clips/batch-manifest", (route) => route.fulfill({ json: { manifests: {} } }));
  await page.route("**/media/inventory", (route) => {
    inventoryReads.push(route.request().method());
    return route.fulfill({ json: {
      ok: true,
      diagrams: { counts: { total: 1, canonical: 1 }, objects: [{ kind: "canonical", mediaId: power.mediaId }] },
      clips: { clipCount: 2 },
    } });
  });
  const storedReceipt = {
    id: "stored-partial-diagrams", versionId: "pub-before-media-review", timestamp: "2026-07-15T08:00:00Z",
    actor: "Fixture Coach", result: "partial", domains: ["playbook", "diagrams"], failedDomain: "diagrams",
    retryAction: "Open Publish Media and retry failed diagrams.",
  };
  await openShell(page, "admin");
  await page.evaluate((receipt) => {
    storageManager.set(STORAGE_KEYS.PUBLISH_ACTIVITY_LOG, [receipt], { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, { scripts: { updatedAt: receipt.timestamp } }, { skipCloudAutoPush: true });
  }, storedReceipt);
  await goToTab(page, "dashboard");
  const ledger = page.getByRole("region", { name: "Latest published workspace", exact: true });
  const guidance = "In Playbook, open Analytics and choose Media Inventory to review the listed gaps.";
  await expect(ledger).toContainText(storedReceipt.versionId);
  await expect(ledger).toContainText("Published with gaps");
  await expect(ledger).toContainText(guidance);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.PUBLISH_ACTIVITY_LOG, []))).toEqual([storedReceipt]);
  await ledger.getByRole("button", { name: "Recovery Tools", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("stored-partial-receipt.png"), animations: "disabled", scale: "css" });

  await ledger.getByRole("button", { name: "Recovery Tools", exact: true }).press("Enter");
  const recovery = page.getByRole("dialog", { name: "Save & Recovery", exact: true });
  await recovery.getByText("Advanced administrator tools", { exact: true }).press("Enter");
  await recovery.getByRole("button", { name: "Republish local workspace", exact: true }).press("Enter");
  await expect(recovery.locator("#cloudSyncModalStatus")).toContainText("Media: warn - 1/2 diagrams ready");
  await recovery.getByRole("button", { name: "Close", exact: true }).press("Enter");
  await expect(ledger).toContainText("Published with gaps");
  await expect(ledger).toContainText(guidance);
  await expect(ledger).toContainText("Review domain");
  await expect(dock(page).getByRole("button", { name: "Retry", exact: true })).toBeHidden();
  const receipt = await page.evaluate(() => getLatestPublishActivity());
  expect(receipt).toMatchObject({ result: "partial", failedDomain: "media", releaseRevision: committedRelease });
  await page.screenshot({ path: info.outputPath("current-partial-receipt.png"), animations: "disabled", scale: "css" });

  await goToTab(page, "playbook");
  const analytics = page.getByRole("button", { name: "Open analytics reports menu", exact: true });
  await analytics.press("Enter");
  await page.getByRole("menuitem", { name: "Media Inventory", exact: true }).press("Enter");
  const media = page.getByRole("dialog", { name: "Media Inventory", exact: true });
  const readiness = media.locator(".pb-health-section").filter({ has: page.getByRole("heading", { name: "Player-Visible Readiness", exact: true }) });
  await expect(readiness).toContainText(counter.play);
  await expect(readiness).toContainText("Diagram pointer is published, but its cloud file is missing");
  await expect(readiness).not.toContainText(power.play);
  await readiness.getByText(counter.play, { exact: false }).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("partial-publish-exact-diagram.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(media).toBeHidden();
  await expect(analytics).toBeFocused();
  expect(state.writes.map(({ team, prior }) => ({ team, prior }))).toEqual([{ team: teamId, prior: initialRevision }]);
  expect(state.alerts).toEqual([]);
  expect(blockedWrites).toEqual([]);
  expect(inventoryReads).toEqual(["GET"]);
  const evidence = { receipt, workspaceWrites: state.writes.length, inventoryReads, readinessReads: state.readinessReads.length,
    alerts: state.alerts.length, blockedWrites, fixtureWarmups };
  await writeFile(info.outputPath("partial-publish-request-scope.json"), JSON.stringify(evidence, null, 2) + "\n");
});

test("Staff retries an unconfirmed practice release and a second player sees the exact practice and media warning", async ({ page, browser, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  const state = fixture();
  const firstWrite = deferred();
  const readiness = deferred();
  state.readyGate = readiness.gate;
  state.onWrite = async () => {
    if (state.writes.length !== 1) return null;
    await firstWrite.gate;
    return { status: 502, json: { ok: false, error: "Fixture team service did not confirm this practice." } };
  };
  await installRoutes(page, state, admin);
  await openShell(page, "admin");
  await goToTab(page, "script");

  const audience = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  try {
    const playerPage = await audience.newPage();
    await installRoutes(playerPage, state, player);
    await openShell(playerPage, "player");
    const playerHome = playerPage.locator("#playerDashboardHome");
    const daily = playerHome.locator('[data-daily-task="practice"]');
    await expect(daily).toContainText("No practice published yet");
    await expect(dock(playerPage)).toBeHidden();

    await page.bringToFront();
    const actions = page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Actions" });
    await actions.press("Enter");
    await page.getByRole("button", { name: /^Workspace Tools/ }).press("Enter");
    const publishPanel = page.getByRole("region", { name: "Player publish status", exact: true });
    await expect(publishPanel).toContainText("0 scripts visible to players");
    const practiceCard = page.locator(".saved-script-card").filter({ hasText: publishName });
    await practiceCard.getByRole("checkbox", { name: "Player login" }).press("Space");
    try {
      await expect.poll(() => state.writes.length).toBe(1);
      await expect(saveStatus(page)).toHaveText("Syncing team");
      await expect(dock(page)).toBeHidden();
      await expect.poll(() => readIntent(page)).toMatchObject({ baseRevision: initialRevision, keys: expect.arrayContaining(["savedScripts"]) });
      expect(releasedScripts(state)).toEqual([]);
      expect(state.alerts).toEqual([]);
    } finally {
      firstWrite.finish();
    }

    await expect(saveStatus(page)).toHaveText("Needs attention");
    await expect(dock(page).getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(practiceCard).toContainText("Publish pending");
    await expect(publishPanel).toContainText("0 scripts visible to players");
    await page.keyboard.press("Escape");
    await saveStatus(page).press("Enter");
    const dialog = syncDialog(page);
    const retry = dialog.getByRole("button", { name: "Retry now" });
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toContainText("Your edits are saved on this device.");
    await expect(retry).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("desktop-sync-retry.png"), animations: "disabled", scale: "css" });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(saveStatus(page)).toBeFocused();
    expect(state.writes).toHaveLength(1);

    await saveStatus(page).press("Space");
    await retry.press("Enter");
    try {
      await expect.poll(() => state.writes.length).toBe(2);
      await expect.poll(() => state.readinessReads.at(-1)).toBe(committedRelease);
      await expect(saveStatus(page)).toHaveText("Syncing team");
      await expect(practiceCard).toContainText("Publish pending");
    } finally {
      readiness.finish();
    }

    await expect(saveStatus(page)).toHaveText("Player ready");
    await expect(saveStatus(page)).toHaveAttribute("title", new RegExp(committedRelease.slice(0, 12)));
    await expect(dock(page).getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
    await expect(practiceCard).toContainText("Published to players");
    await actions.press("Enter");
    await page.getByRole("button", { name: /^Workspace Tools/ }).press("Enter");
    await expect(publishPanel).toContainText(`${publishName} - 1 script visible to players`, { timeout: 4000 });
    await expect.poll(() => readIntent(page)).toBeNull();
    expect(state.writes.map((write) => write.prior)).toEqual([initialRevision, initialRevision]);
    expect(state.writes.every((write) => write.team === teamId)).toBe(true);
    expect(releasedScripts(state).map((script) => script.name)).toEqual([publishName]);
    const receipt = await page.evaluate(() => getLatestPublishActivity());
    expect(receipt).toMatchObject({ result: "partial", failedDomain: "media", releaseRevision: committedRelease });
    expect(receipt.summary).toMatch(/Media: warn/);
    await assertNoHorizontalOverflow(page);

    await playerPage.bringToFront();
    const checkPractice = daily.getByRole("button", { name: "Check practice" });
    if (await checkPractice.isVisible()) await checkPractice.press("Enter");
    await expect(daily).toContainText(publishName);
    await expect.poll(() => playerPage.evaluate(() => storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {}).revision))
      .toBe(committedRelease);
    expect(state.releaseReads).toEqual(expect.arrayContaining([initialRelease, committedRelease]));
    await daily.getByRole("button", { name: "Open practice" }).press("Enter");
    await expect(playerPage.locator("#playerScriptNowTitle")).toHaveText(publishName);
    await playerPage.locator("#script").getByRole("button", { name: "Open Swipe View", exact: true }).press("Enter");
    const presenter = presentation(playerPage);
    await expect(presenter.locator("#playPresentationTitle")).toContainText(power.play);
    await expect(presenter.locator("#playPresentationDiagramStatus")).toHaveText(/ready/i);
    await playerPage.keyboard.press("ArrowRight");
    await expect(presenter.locator("#playPresentationTitle")).toContainText(counter.play);
    await expect(presenter.getByText("This diagram is not available right now. You can still review the call and ask your coach.")).toBeVisible();
    await expect(presenter.locator("#playPresentationDiagramStatus")).toHaveText("Diagram unavailable");
    await playerPage.screenshot({ path: testInfo.outputPath("player-release-missing-diagram.png"), animations: "disabled", scale: "css" });
  } finally {
    firstWrite.finish();
    readiness.finish();
    await audience.close();
  }
});

test("Withdrawing one published practice keeps checkbox focus and leaves the other release available", async ({ page, browser, baseURL }, testInfo) => {
  const state = fixture();
  const retainedTitle = "Retained Audit Practice";
  const retainedId = "sync-audit-retained";
  const [target] = JSON.parse(state.workspace.savedScripts);
  target.playerVisible = true;
  state.workspace.savedScripts = JSON.stringify([target, {
    id: retainedId, name: retainedTitle, date: "2026-01-01", savedAt: "2026-01-01T18:00:00Z", playerVisible: true,
    plays: [{ ...counter, id: "sync-audit-retained-rep", playbookId: counter.id, reps: 3 }],
  }]);
  await installRoutes(page, state, admin);
  await openShell(page, "admin");
  await goToTab(page, "script");
  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Actions" }).press("Enter");
  await page.getByRole("button", { name: /^Workspace Tools/ }).press("Enter");

  const audience = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  try {
    const playerPage = await audience.newPage();
    await installRoutes(playerPage, state, player);
    await openShell(playerPage, "player");
    await goToTab(playerPage, "script");
    const practiceList = playerPage.locator("#playerScriptLauncherList");
    await expect(practiceList).toContainText(publishName);
    await expect(practiceList).toContainText(retainedTitle);

    await page.bringToFront();
    const checkbox = page.locator(`.saved-script-card[data-saved-script-id="${target.id}"]`)
      .getByRole("checkbox", { name: "Player login" });
    const retained = page.locator(`.saved-script-card[data-saved-script-id="${retainedId}"]`)
      .getByRole("checkbox", { name: "Player login" });
    await expect(checkbox).toBeChecked();
    await expect(retained).toBeChecked();
    await page.evaluate((id) => {
      const write = storageManager.set;
      storageManager.set = function (key, value, options) {
        if (key === STORAGE_KEYS.SAVED_SCRIPTS && value.some((record) => record.id === id && !record.playerVisible)) {
          storageManager.set = write;
          return false;
        }
        return write.call(this, key, value, options);
      };
    }, target.id);
    await checkbox.press("Space");
    await expect(page.locator(".toast.show")).toContainText("Could not save the player access change");
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeFocused();
    expect(state.writes).toHaveLength(0);
    expect(releasedScripts(state).map(({ id }) => id)).toEqual([target.id, retainedId]);

    await checkbox.press("Space");
    await expect.poll(() => releasedScripts(state).map(({ id }) => id)).toEqual([retainedId]);
    await expect(saveStatus(page)).toHaveText("Player ready");
    await expect(checkbox).not.toBeChecked();
    await expect(checkbox).toBeFocused();
    await expect(retained).toBeChecked();
    await expect(page.locator(".toast.show")).toContainText(`Removed "${publishName}" from player logins.`);
    await expect.poll(() => state.alerts).toContainEqual(expect.objectContaining({
      type: "team_update",
      title: "Practice withdrawn",
      body: `${publishName} removed from player logins.`,
      deepLink: "dashboard",
      tag: `script-withdrawn-${target.id}`,
    }));
    await page.screenshot({ path: testInfo.outputPath("practice-withdrawn-while-retaining-other.png"), animations: "disabled", scale: "css" });

    await playerPage.bringToFront();
    await openShell(playerPage, "player");
    await goToTab(playerPage, "script");
    await expect(practiceList).toContainText(retainedTitle);
    await expect(practiceList).not.toContainText(publishName);
    const openRetained = practiceList.locator(`[data-action="openPlayerCurrentScriptPresentation"][data-arg="${retainedId}"]`);
    await openRetained.press("Enter");
    await expect(presentation(playerPage).locator("#playPresentationTitle")).toContainText(counter.play);
  } finally {
    await audience.close();
  }
});

test("A local Call Sheet edit queues, trips an offline cue, and holds a destructive conflict for review", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  const state = fixture();
  const comparison = deferred();
  await installRoutes(page, state, admin);
  await openShell(page, "admin");
  await goToTab(page, "callsheet");
  state.onWorkspaceRead = () => comparison.gate;
  const actions = page.locator("#callsheet [data-action='openPageActions']").filter({ visible: true });
  await actions.press("Enter");
  await page.getByRole("button", { name: "Clear Sheet", exact: true }).press("Enter");
  try {
    await expect(saveStatus(page)).toHaveText("Queued · saved here");
    await expect(dock(page)).toBeHidden();
    expect(state.writes).toHaveLength(0);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(saveStatus(page)).toHaveText("Offline · saved here");
    await expect(dock(page)).toContainText("Offline · saved on this device");
    await expect(dock(page)).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("desktop-sync-offline.png"), animations: "disabled", scale: "css" });
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(saveStatus(page)).toHaveText("Syncing team");
  } finally {
    comparison.finish();
  }

  await expect(saveStatus(page)).toHaveText("Needs attention");
  await expect.poll(() => readIntent(page)).toMatchObject({ reviewRequired: true, keys: expect.arrayContaining(["callSheet"]) });
  await expect(dock(page).getByRole("button", { name: "Review local work" })).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await saveStatus(page).press("Enter");
  await expect(syncDialog(page).getByRole("button", { name: "Review local work" })).toBeFocused();
  await expect(syncDialog(page).getByRole("button", { name: "Retry now" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(saveStatus(page)).toBeFocused();
  await saveStatus(page).press("Enter");
  await syncDialog(page).getByRole("button", { name: "Review local work" }).press("Enter");
  const held = page.getByRole("dialog", { name: "Review Local Work", exact: true });
  await expect(held).toBeVisible();
  await expect(held).toContainText(/call sheet|newer team copy/i);
  await page.keyboard.press("Escape");
  expect(state.writes).toHaveLength(0);
  expect(JSON.parse(state.workspace.callSheet)["1st-down"].left.map((play) => play.play)).toEqual([power.play]);
  const intent = await readIntent(page);
  await openShell(page, "admin");
  await expect.poll(() => readIntent(page)).toMatchObject({ intentId: intent.intentId, reviewRequired: true });
  await expect(saveStatus(page)).toHaveText("Needs attention");
  expect(state.writes).toHaveLength(0);
  await assertNoHorizontalOverflow(page);
});

test("A sync confirmation cannot retry a new account's work", async ({ page }) => {
  const state = fixture();
  await installRoutes(page, state, admin);
  await openShell(page, "admin");
  await goToTab(page, "dashboard");
  await page.evaluate(() => {
    const key = window.queueWorkspaceSyncJob("cloud", "previous-account");
    window.failWorkspaceSyncJob(key, new Error("Only the previous team saw this error."), {
      retry: () => { throw new Error("The previous account's retry must not run."); },
    });
  });
  await saveStatus(page).press("Enter");
  const dialog = syncDialog(page);
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText("Only the previous team saw this error.");
  // Isolate the in-document rollover used by expired sessions. The real
  // document navigation test above independently verifies the durable journal.
  await page.evaluate(() => {
    const previous = getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...previous, d1UserId: "other-user", username: "other-user", teamId: "other-team" });
    window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
    const key = window.queueWorkspaceSyncJob("cloud", "new-account");
    window.failWorkspaceSyncJob(key, new Error("New team only"), {
      label: "New team only",
      retry: () => { document.body.dataset.retriedOtherTeam = "true"; },
    });
  });
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Retry now" }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator("body")).not.toHaveAttribute("data-retried-other-team");
  await expect(saveStatus(page)).toHaveText("Needs attention");
  await expect(saveStatus(page)).toHaveAttribute("title", /New team only/);
});
