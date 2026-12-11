const { test, expect } = require("@playwright/test");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { dismissFirstUse } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop recovery workspace.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== new URL(baseURL).origin) return route.abort();
    if (!["GET", "HEAD"].includes(request.method())) {
      return route.fulfill({ status: 405, json: { error: "Unexpected fixture write" } });
    }
    return route.continue();
  });
});

const teamId = "desktop-recovery-actions-fixture";
const actor = { role: "admin", username: "admin", d1UserId: "fixture-admin", teamId };
const initialRevision = "a".repeat(64);
const publishedRevision = "b".repeat(64);
const initialRelease = "c".repeat(64);
const publishedRelease = "d".repeat(64);
const play = { id: "recovery-power", mediaId: "play:recovery-power", play: "Recovery Power", type: "Run", formation: "Trips" };
const image = readFileSync(join(__dirname, "../../icons/icon-192.png"));
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const settings = (page) => page.getByRole("region", { name: "File upload and settings", exact: true });

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function recordEvidence(info, filename, data) {
  return writeFile(info.outputPath(filename), JSON.stringify(data, null, 2) + "\n");
}

async function installWorkspace(page, user = actor) {
  const state = {
    revision: initialRevision,
    release: initialRelease,
    data: { app: "BCOffense", version: 3, playbook: JSON.stringify([play]), teamName: JSON.stringify("Original Fixture Team") },
    writes: [],
  };
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route("**/workspace/revision", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const headers = request.headers();
      const outcome = {
        team: headers["x-bc-expected-team"],
        revision: headers["x-bc-expected-workspace-revision"],
        season: headers["x-bc-expected-workspace-season"],
        release: headers["x-bc-expected-player-release-revision"],
        data: request.postDataJSON(),
      };
      state.writes.push(outcome);
      if (!state.put) return route.fulfill({ status: 405 });
      return state.put(route, outcome);
    }
    return route.fulfill({
      headers: { ETag: `"${state.revision}"`, "X-BC-Workspace-Season": "null", "X-BC-Workspace-Release": state.release },
      json: { ok: true, revision: state.revision, seasonId: null, workspace: state.data },
    });
  });
  return state;
}

async function openSettings(page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.classList.contains("app-ready"));
  await expect.poll(() => page.evaluate(() => plays.map((item) => item.id))).toEqual([play.id]);
  await dismissFirstUse(page);
  await page.locator('.app-header-actions > [data-action="showUpload"]').press("Enter");
  await expect(settings(page)).toBeVisible();
}

async function queueHeldDiagrams(page) {
  return page.evaluate(async ({ imageBase64, team, mediaId }) => {
    const bytes = Uint8Array.from(atob(imageBase64), (character) => character.charCodeAt(0));
    const cases = [
      ["Selected Diagram", mediaId, { teamId: team, seasonId: null }],
      ["Neighbor Diagram", "play:recovery-neighbor", { teamId: team, seasonId: null }],
      ["Foreign Diagram", "play:recovery-foreign", { teamId: "foreign-fixture-team", seasonId: null }],
      ["Unknown Diagram", "play:recovery-unknown", null],
    ];
    const result = {};
    for (const [label, target, originEvidence] of cases) {
      const job = await mediaUploadOutbox.enqueue({
        kind: "diagram", target, label, originEvidence, blocked: true, lastError: "Fixture needs review",
        blob: new Blob([bytes], { type: "image/png" }),
        workspaceRevisionEvidence: "a".repeat(64),
        metadata: { createOnly: true },
      });
      result[label] = { id: job.id, generation: job.generation };
    }
    return result;
  }, { imageBase64: image.toString("base64"), team: teamId, mediaId: play.mediaId });
}

function heldState(page, id) {
  return page.evaluate(async (jobId) => {
    const job = await mediaUploadOutbox.get(jobId, { includeBlob: true });
    return job && { state: job.state, generation: job.generation, bytes: job.blob?.size || 0 };
  }, id);
}

test("held-media removal confirms the exact file and preserves its neighbors", async ({ page }, info) => {
  const workspace = await installWorkspace(page);
  const mediaWrites = [];
  await page.route("**/images/file?*", (route) => {
    if (route.request().method() !== "GET") mediaWrites.push(route.request().url());
    return route.fulfill({ status: 404, json: { ok: false } });
  });
  await openSettings(page);
  const jobs = await queueHeldDiagrams(page);
  const selected = jobs["Selected Diagram"];
  const launch = settings(page).getByRole("button", { name: "Review held media", exact: true });
  const picker = dialog(page, "Review Held Media");
  const preview = dialog(page, "Diagram needs review");
  const confirmation = dialog(page, "Remove held file");
  const selectedButton = picker.getByRole("button", { name: "Diagram: Selected Diagram", exact: true });
  await launch.press("Enter");
  await expect(selectedButton).toBeFocused();
  await expect(picker.getByRole("button", { name: "Diagram: Foreign Diagram", exact: true })).toHaveCount(0);
  await picker.getByRole("button", { name: "Diagram: Unknown Diagram", exact: true }).press("Enter");
  await expect(preview.getByRole("button", { name: /Try uploading again/ })).toHaveCount(0);
  await preview.getByRole("button", { name: "Keep for now", exact: true }).press("Enter");
  await expect(preview).toBeHidden();
  await expect(launch).toBeFocused();
  // Continue from a fresh picker after choosing to keep the unverified file.
  await settings(page).getByRole("button", { name: "Export Backup", exact: true }).focus();
  await launch.click();
  await selectedButton.press("Enter");
  await expect(preview.getByRole("img", { name: "Pending diagram for review" })).toBeVisible();
  await preview.getByRole("button", { name: /Remove from this device/ }).press("Enter");
  await expect(confirmation.getByRole("button", { name: "Keep it", exact: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("held-media-remove-confirm.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(selectedButton).toBeVisible();
  expect(await heldState(page, selected.id)).toEqual({ state: "blocked", generation: selected.generation, bytes: image.length });
  await selectedButton.press("Enter");
  await preview.getByRole("button", { name: /Remove from this device/ }).press("Enter");
  await confirmation.getByRole("button", { name: "Remove for good", exact: true }).press("Enter");
  await expect(picker.getByRole("button", { name: "Diagram: Neighbor Diagram", exact: true })).toBeVisible();
  await expect(selectedButton).toHaveCount(0);
  await expect.poll(() => heldState(page, selected.id)).toBeNull();
  for (const [label, job] of Object.entries(jobs).filter(([label]) => label !== "Selected Diagram")) {
    expect(await heldState(page, job.id), label).toEqual({ state: "blocked", generation: job.generation, bytes: image.length });
  }
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(launch).toBeFocused();
  expect(mediaWrites).toEqual([]);
  expect(workspace.writes).toEqual([]);
  await recordEvidence(info, "held-media-removal.json", { removed: selected, jobs, mediaWrites, workspaceWrites: workspace.writes });
});

test("held-media retry uploads only the selected diagram and records server outcome", async ({ page }, info) => {
  const workspace = await installWorkspace(page);
  const writes = [];
  await page.route("**/images/file?*", async (route) => {
    const request = route.request();
    if (request.method() !== "PUT") return route.fulfill({ status: 404, json: { ok: false } });
    const headers = request.headers();
    writes.push({
      sig: new URL(request.url()).searchParams.get("sig"),
      team: headers["x-bc-expected-team"],
      season: headers["x-bc-expected-workspace-season"],
      revision: headers["x-bc-expected-workspace-revision"],
      expectedVersion: headers["x-bc-expected-version"],
      contentType: headers["content-type"],
      checksum: headers["x-bc-idempotency-key"],
    });
    if (writes.length === 1) return route.fulfill({ status: 409, json: { error: "Fixture rejected this media attempt" } });
    return route.fulfill({ json: { ok: true, published: true, available: true, version: "fixture-diagram-v1" } });
  });
  await openSettings(page);
  const jobs = await queueHeldDiagrams(page);
  const selected = jobs["Selected Diagram"];
  const launch = settings(page).getByRole("button", { name: "Review held media", exact: true });
  const picker = dialog(page, "Review Held Media");
  const selectedButton = picker.getByRole("button", { name: "Diagram: Selected Diagram", exact: true });
  const retry = dialog(page, "Diagram needs review").getByRole("button", { name: /Try uploading again/ });
  await launch.press("Enter");
  await selectedButton.press("Enter");
  await retry.press("Enter");
  const unfinished = dialog(page, "Upload not finished");
  await expect(unfinished).toContainText("Fixture rejected this media attempt");
  expect(await heldState(page, selected.id)).toEqual({ state: "blocked", generation: selected.generation, bytes: image.length });
  await page.screenshot({ path: info.outputPath("held-media-retry-rejected.png"), animations: "disabled", scale: "css" });
  await unfinished.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await selectedButton.press("Enter");
  await retry.press("Enter");
  await expect.poll(async () => (await heldState(page, selected.id))?.state).toBe("completed");
  await expect(picker.getByRole("button", { name: "Diagram: Neighbor Diagram", exact: true })).toBeVisible();
  await expect(selectedButton).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("Diagram uploaded and saved for players.");
  const receipt = await page.evaluate(async (id) => (await mediaUploadOutbox.get(id)).receipt, selected.id);
  expect(receipt.manifest).toMatchObject({ version: "fixture-diagram-v1", published: true });
  const expectedRequest = {
    sig: play.mediaId, team: teamId, season: undefined, revision: undefined, expectedVersion: "",
    contentType: "image/png", checksum: createHash("sha256").update(image).digest("hex"),
  };
  expect(writes).toEqual([expectedRequest, expectedRequest]);
  expect(await heldState(page, jobs["Neighbor Diagram"].id)).toEqual({
    state: "blocked", generation: jobs["Neighbor Diagram"].generation, bytes: image.length,
  });
  expect(workspace.writes).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(launch).toBeFocused();
  await recordEvidence(info, "held-media-retry.json", { selected, writes, receipt, workspaceWrites: workspace.writes });
});

for (const explicitLibrary of [false, true]) {
  test(`Republish retries against the guarded revision with a ${explicitLibrary ? "stored empty" : "missing"} Script Library`, async ({ page }, info) => {
    const state = await installWorkspace(page);
    if (explicitLibrary) state.data.savedScripts = "[]";
    const first = deferred();
    state.put = async (route, outcome) => {
      if (state.writes.length === 1) {
        await first.promise;
        return route.fulfill({ status: 503, json: { error: "Fixture could not publish the workspace" } });
      }
      state.data = outcome.data;
      state.revision = publishedRevision;
      state.release = publishedRelease;
      return route.fulfill({ json: {
        ok: true, revision: publishedRevision, playerReleaseRevision: publishedRelease,
        release: { revision: publishedRelease, scriptCount: 0, diagramCount: 0 },
      } });
    };
    await page.route("**/media/player-readiness", (route) => route.fulfill({ json: {
      ok: true, teamId, seasonId: null, revision: state.release, scripts: [], mediaIds: [],
      signals: [{ visibility: "published", clipCount: 1 }], quizSourceSettings: { script: { state: "published" } },
    } }));
    await openSettings(page);
    await page.evaluate((hasLibrary) => {
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Republished Fixture Team", { skipCloudAutoPush: true });
      storageManager.set(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, { scripts: { updatedAt: "2026-01-01T00:00:00Z" } }, { skipCloudAutoPush: true });
      if (hasLibrary) storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [], { skipCloudAutoPush: true });
    }, explicitLibrary);
    const launch = settings(page).locator('.team-settings-surface-nav [data-action="openCloudSyncModal"]');
    const recovery = dialog(page, "Save & Recovery");
    const publish = recovery.getByRole("button", { name: "Republish local workspace", exact: true });
    const close = recovery.getByRole("button", { name: "Close", exact: true });
    const status = recovery.locator("#cloudSyncModalStatus");
    await launch.press("Enter");
    await recovery.getByText("Advanced administrator tools", { exact: true }).press("Enter");
    try {
      await publish.press("Enter");
      await expect.poll(() => state.writes.length).toBe(1);
      await expect(status).toContainText("Publishing team workspace");
      await expect(publish).toBeDisabled();
      await expect(recovery.getByRole("button", { name: "Recover this device", exact: true })).toBeDisabled();
      await expect(close).toBeEnabled();
      await page.screenshot({ path: info.outputPath("republish-pending.png"), animations: "disabled", scale: "css" });
    } finally {
      first.resolve();
    }
    await expect(status).toContainText("Fixture could not publish the workspace");
    const failedToast = page.locator(".toast").filter({ hasText: "Fixture could not publish the workspace" });
    await expect(failedToast).toBeVisible();
    await expect(publish).toBeEnabled();
    expect(state.revision).toBe(initialRevision);
    expect(state.data.teamName).toBe(JSON.stringify("Original Fixture Team"));
    await publish.press("Enter");
    await expect(status).toContainText("Published and ready for players");
    await expect(failedToast).toHaveCount(0);
    expect(state.writes).toHaveLength(2);
    for (const write of state.writes) {
      expect(write).toMatchObject({ team: teamId, revision: initialRevision, season: "null", release: initialRelease });
      expect(JSON.parse(write.data.teamName)).toBe("Republished Fixture Team");
      if (explicitLibrary) expect(JSON.parse(write.data.savedScripts)).toEqual([]);
      else expect(write.data).not.toHaveProperty("savedScripts");
      expect(JSON.parse(write.data.playbook).map(({ id, mediaId }) => ({ id, mediaId }))).toEqual([{ id: play.id, mediaId: play.mediaId }]);
    }
    expect(state.revision).toBe(publishedRevision);
    expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS).lastWorkspaceRevision)).toBe(publishedRevision);
    await page.screenshot({ path: info.outputPath("republish-receipt.png"), animations: "disabled", scale: "css" });
    await page.keyboard.press("Escape");
    await expect(recovery).toBeHidden();
    await expect(launch).toBeFocused();
    await recordEvidence(info, "republish.json", { explicitLibrary, writes: state.writes, committedRevision: state.revision });
  });
}

test("legacy Admin Security submits and reissues only its intercepted fixture invitation", async ({ page }, info) => {
  await installWorkspace(page, { ...actor, d1UserId: null });
  const pending = deferred();
  const email = "audited-admin@example.invalid";
  const posts = [];
  let reads = 0;
  await page.route("**/auth/admin-bootstrap", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      reads++;
      const created = posts.length >= 2;
      return route.fulfill({ json: {
        ok: true, bootstrapRequired: !created, legacyStaffEnabled: true,
        ...(created ? { pendingInvite: { email, status: "invited" } } : {}),
      } });
    }
    if (request.method() !== "POST") return route.fulfill({ status: 405 });
    posts.push(request.postDataJSON());
    if (posts.length === 1) {
      await pending.promise;
      return route.fulfill({ status: 503, json: { error: "Fixture administrator invitation unavailable" } });
    }
    return route.fulfill({ json: {
      ok: true, email, inviteSent: false, inviteUrl: "/auth/accept-invite?token=disposable-fixture-token",
    } });
  });

  await openSettings(page);
  const launch = settings(page).locator("#adminBootstrapTrigger");
  const security = page.locator("#adminBootstrapOverlay");
  const emailInput = security.getByRole("textbox", { name: "Your email address", exact: true });
  const name = security.getByRole("textbox", { name: "Your display name", exact: true });
  const send = security.getByRole("button", { name: "Send my admin invitation", exact: true });
  await launch.press("Enter");
  await emailInput.fill("Audited-Admin@EXAMPLE.INVALID");
  await name.fill("Audit Admin");
  try {
    await send.press("Enter");
    await expect.poll(() => posts.length).toBe(1);
    await expect(security.getByRole("button", { name: "Creating invitation…", exact: true })).toBeDisabled();
    await expect(emailInput).toBeDisabled();
    await expect(name).toBeDisabled();
  } finally {
    pending.resolve();
  }
  await expect(security.getByRole("alert")).toContainText("Fixture administrator invitation unavailable");
  await security.getByRole("button", { name: "Try again", exact: true }).press("Enter");
  await expect(emailInput).toHaveValue(email);
  await expect(name).toHaveValue("Audit Admin");
  await send.press("Enter");
  const ready = security.getByRole("heading", { name: "Create your personal admin password next" });
  await expect(ready).toBeVisible();
  await expect(security.getByRole("button", { name: "Copy invitation link", exact: true })).toBeVisible();
  await security.getByRole("button", { name: "Check setup again", exact: true }).press("Enter");
  const resend = security.getByRole("button", { name: "Send a fresh invitation", exact: true });
  await expect(resend).toBeVisible();
  await resend.press("Enter");
  await expect(ready).toBeVisible();
  expect(reads).toBe(3);
  expect(posts).toEqual([{ email, displayName: "Audit Admin" }, { email, displayName: "Audit Admin" }, { email }]);
  await page.screenshot({ path: info.outputPath("admin-invite-fixture-reissued.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(security).toHaveAttribute("aria-hidden", "true");
  await expect(security).toHaveCSS("opacity", "0");
  await expect(launch).toBeFocused();
  await recordEvidence(info, "admin-invitation-fixture.json", { reads, posts });
});
