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
const activeSeason = "active-recovery-season";
const play = { id: "recovery-power", mediaId: "play:recovery-power", play: "Recovery Power", type: "Run", formation: "Trips" };
const image = readFileSync(join(__dirname, "../../icons/icon-192.png"));
const video = readFileSync(join(__dirname, "../fixtures/ui-qa-signal.mp4"));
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

async function installWorkspace(page, user = actor, { seasonId = null } = {}) {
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
      headers: {
        ETag: `"${state.revision}"`,
        "X-BC-Workspace-Season": encodeURIComponent(JSON.stringify(seasonId)),
        "X-BC-Workspace-Release": state.release,
        ...(seasonId && { "X-BC-Workspace-Storage-Scope": "season-v1" }),
      },
      json: { ok: true, revision: state.revision, seasonId, workspace: state.data },
    });
  });
  return state;
}

async function openSettings(page, seasonId = null) {
  const search = seasonId ? new URLSearchParams({ seasonTeam: teamId, seasonId }) : "";
  await page.goto(search ? `/?${search}` : "/", { waitUntil: "domcontentloaded" });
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

async function queueHeldVideos(page) {
  return page.evaluate(async ({ base64, team, season, mediaId, revision }) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const clip = new Blob([bytes], { type: "video/mp4" });
    const targets = [
      ["Selected Video", mediaId, season],
      ["Neighbor Video", "play:neighbor-video", season],
      ["Previous Season Video", "play:archived-video", "old-recovery-season"],
    ];
    const jobs = {};
    const mirror = [];
    for (const [label, target, seasonId] of targets) {
      const idempotencyKey = `clip-fixture-${target.replace("play:", "")}`;
      const originEvidence = { teamId: team, seasonId };
      const job = await mediaUploadOutbox.enqueue({
        kind: "clip", target, label, originEvidence, blob: clip, duration: 2,
        blocked: true, lastError: "Fixture video needs review", workspaceRevisionEvidence: revision,
        metadata: { idempotencyKey },
      });
      jobs[label] = { id: job.id, generation: job.generation, idempotencyKey, target };
      mirror.push({
        id: idempotencyKey, outboxId: job.id, outboxGeneration: job.generation,
        label, sig: target, originEvidence, idempotencyKey, uploadDuration: 2,
        uploadType: "video/mp4", blocked: true, lastError: "Fixture video needs review",
      });
    }
    storageManager.set(STORAGE_KEYS.CLIP_UPLOAD_QUEUE, mirror, { skipCloudAutoPush: true });
    return jobs;
  }, { base64: video.toString("base64"), team: teamId, season: activeSeason, mediaId: play.mediaId, revision: initialRevision });
}

function clipMirrorIds(page) {
  return page.evaluate(() => storageManager.get(STORAGE_KEYS.CLIP_UPLOAD_QUEUE, []).map(({ outboxId }) => outboxId));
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

test("active-season held video retry preserves the scoped upload identity and selected receipt", async ({ page }, info) => {
  const workspace = await installWorkspace(page, actor, { seasonId: activeSeason });
  const mutations = [];
  const receipt = { id: "fixture-video-receipt", label: "Selected Video", contentType: "video/mp4", size: video.length, duration: 2 };
  await page.route("**/clips/manifest?*", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, clips: [] } });
    const headers = request.headers();
    mutations.push({
      method: request.method(), target: new URL(request.url()).searchParams.get("sig"),
      actor: headers["x-bc-expected-actor"], team: headers["x-bc-expected-team"],
      season: headers["x-bc-expected-workspace-season"], revision: headers["x-bc-expected-workspace-revision"],
      idempotencyKey: headers["x-bc-idempotency-key"], type: headers["content-type"],
      label: headers["x-clip-label"], duration: headers["x-clip-duration"],
    });
    if (mutations.length === 1) return route.fulfill({ status: 409, json: { error: "Fixture video rejected" } });
    return route.fulfill({ json: { ok: true, clip: receipt, clips: [receipt] } });
  });
  await openSettings(page, activeSeason);
  await expect.poll(() => page.evaluate(() => mediaUploadOutbox.captureOriginEvidence())).toEqual({ teamId, seasonId: activeSeason });
  const jobs = await queueHeldVideos(page);
  const selected = jobs["Selected Video"];
  const picker = dialog(page, "Review Held Media");
  const selectedRow = picker.getByRole("button", { name: "Video: Selected Video", exact: true });
  const detail = dialog(page, "Video needs review");
  const retry = detail.getByRole("button", { name: /Try uploading again/ });
  const launch = settings(page).getByRole("button", { name: "Review held media", exact: true });

  await launch.press("Enter");
  await selectedRow.press("Enter");
  await expect(detail).toContainText(`Recorded season: ${activeSeason}`);
  await expect.poll(() => detail.locator("video").evaluate((element) => element.videoWidth)).toBeGreaterThan(0);
  await retry.press("Enter");
  const unfinished = dialog(page, "Upload not finished");
  await expect(unfinished).toContainText("Fixture video rejected");
  expect(await heldState(page, selected.id)).toEqual({ state: "blocked", generation: selected.generation, bytes: video.length });
  expect(await clipMirrorIds(page)).toContain(selected.id);
  await page.screenshot({ path: info.outputPath("active-season-video-rejected.png"), animations: "disabled", scale: "css" });

  await unfinished.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await selectedRow.press("Enter");
  await retry.press("Enter");
  await expect.poll(async () => (await heldState(page, selected.id))?.state).toBe("completed");
  const savedReceipt = await page.evaluate(async (id) => (await mediaUploadOutbox.get(id)).receipt.clip, selected.id);
  expect(savedReceipt).toEqual(receipt);
  await expect(picker.getByRole("button", { name: "Video: Neighbor Video", exact: true })).toBeVisible();
  await expect(selectedRow).toHaveCount(0);
  for (const job of [jobs["Neighbor Video"], jobs["Previous Season Video"]]) {
    expect(await heldState(page, job.id)).toEqual({ state: "blocked", generation: job.generation, bytes: video.length });
  }
  expect(await clipMirrorIds(page)).toEqual([jobs["Neighbor Video"].id, jobs["Previous Season Video"].id]);
  const expected = {
    method: "POST", target: play.mediaId, actor: actor.d1UserId, team: teamId,
    season: encodeURIComponent(JSON.stringify(activeSeason)), revision: initialRevision,
    idempotencyKey: selected.idempotencyKey, type: "video/mp4", label: encodeURIComponent("Selected Video"), duration: "2",
  };
  expect(mutations).toEqual([expected, expected]);
  expect(workspace.writes).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(launch).toBeFocused();
  await recordEvidence(info, "active-season-video-retry.json", { mutations, savedReceipt, workspaceWrites: workspace.writes });
});

test("active-season video removal preserves other seasons and only clears the confirmed file", async ({ page }, info) => {
  const workspace = await installWorkspace(page, actor, { seasonId: activeSeason });
  const clipWrites = [];
  await page.route("**/clips/manifest?*", (route) => {
    if (route.request().method() !== "GET") clipWrites.push({ method: route.request().method(), url: route.request().url() });
    return route.fulfill({ json: { ok: true, clips: [] } });
  });
  await openSettings(page, activeSeason);
  const jobs = await queueHeldVideos(page);
  const selected = jobs["Selected Video"];
  const picker = dialog(page, "Review Held Media");
  const selectedRow = picker.getByRole("button", { name: "Video: Selected Video", exact: true });
  const detail = dialog(page, "Video needs review");
  const removal = dialog(page, "Remove held file");
  const remove = detail.getByRole("button", { name: /Remove from this device/ });
  const launch = settings(page).getByRole("button", { name: "Review held media", exact: true });

  await launch.click();
  await selectedRow.press("Enter");
  await remove.press("Enter");
  await expect(removal.getByRole("button", { name: "Keep it", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(selectedRow).toBeVisible();
  expect(await heldState(page, selected.id)).toEqual({ state: "blocked", generation: selected.generation, bytes: video.length });
  expect(await clipMirrorIds(page)).toContain(selected.id);

  await selectedRow.press("Enter");
  await remove.press("Enter");
  await page.screenshot({ path: info.outputPath("active-season-video-remove.png"), animations: "disabled", scale: "css" });
  await removal.getByRole("button", { name: "Remove for good", exact: true }).press("Enter");
  await expect(picker.getByRole("button", { name: "Video: Neighbor Video", exact: true })).toBeVisible();
  await expect(selectedRow).toHaveCount(0);
  expect(await heldState(page, selected.id)).toBeNull();
  expect(await clipMirrorIds(page)).toEqual([jobs["Neighbor Video"].id, jobs["Previous Season Video"].id]);
  for (const job of [jobs["Neighbor Video"], jobs["Previous Season Video"]]) {
    expect(await heldState(page, job.id)).toEqual({ state: "blocked", generation: job.generation, bytes: video.length });
  }
  await picker.getByRole("button", { name: "Video: Previous Season Video", exact: true }).press("Enter");
  await expect(detail).toContainText("Recorded season: old-recovery-season");
  await expect(detail).toContainText("This device could not match the recorded season to the current workspace.");
  await expect(detail.getByRole("button", { name: "Download a copy", exact: false })).toBeVisible();
  await expect(remove).toBeVisible();
  await expect(detail.getByRole("button", { name: /Try uploading again/ })).toHaveCount(0);
  await detail.getByRole("button", { name: "Keep for now", exact: true }).press("Enter");
  await expect(launch).toBeFocused();
  expect(clipWrites).toEqual([]);
  expect(workspace.writes).toEqual([]);
  await recordEvidence(info, "active-season-video-removal.json", { selected, jobs, mirror: await clipMirrorIds(page), clipWrites, workspaceWrites: workspace.writes });
});

test("desktop Home note retry preserves the draft and restores editing focus", async ({ page }, info) => {
  const workspace = await installWorkspace(page);
  const original = "Previous fixture note.";
  const edited = "Bring the updated practice sheet.";
  workspace.data.motd = JSON.stringify(original);
  await openSettings(page);
  await page.evaluate(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
  await settings(page).getByRole("button", { name: /Player portal/ }).press("Enter");
  const note = settings(page).getByRole("textbox", { name: "Player Home note", exact: true });
  const retry = settings(page).getByRole("button", { name: "Retry note save", exact: true });
  const status = settings(page).locator("#portalMotdSaveStatus");
  const readIntent = () => page.evaluate((team) => storageManager.getPendingWorkspaceSyncLedger(team), teamId);
  await expect(note).toHaveValue(original);
  await expect.poll(readIntent).not.toBeNull();
  const pendingBefore = await readIntent();
  await page.evaluate(async ({ team, text }) => {
    const db = await workspaceRecoveryLedger.open();
    const { metadataStore, pendingStore } = workspaceRecoveryLedger.config;
    const transaction = db.transaction.bind(db);
    let failNextSave = true;
    db.transaction = (stores, mode, options) => {
      const tx = transaction(stores, mode, options);
      if (!failNextSave || mode !== "readwrite" || !tx.objectStoreNames.contains(metadataStore) || !tx.objectStoreNames.contains(pendingStore)) return tx;
      const objectStore = tx.objectStore.bind(tx);
      tx.objectStore = (name) => {
        const store = objectStore(name);
        if (name !== metadataStore) return store;
        const put = store.put.bind(store);
        store.put = (...args) => {
          const request = put(...args);
          const entry = args[0];
          if (entry?.key === `workspace-announcement-v1:${team}` && entry?.value === text) {
            request.addEventListener("success", () => {
              failNextSave = false;
              tx.abort();
            });
          }
          return request;
        };
        return store;
      };
      return tx;
    };
  }, { team: teamId, text: edited });

  await note.fill(edited);
  await expect(status).toHaveText("Could not save the Home note.");
  await expect(note).toHaveValue(edited);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.MOTD))).toBe(original);
  expect(await readIntent()).toEqual(pendingBefore);
  await expect(retry).toBeVisible();
  await page.screenshot({ path: info.outputPath("home-note-retry.png"), animations: "disabled", scale: "css" });

  await retry.press("Enter");
  await expect(status).toHaveText("Saved on this device.");
  await expect(retry).toBeHidden();
  await expect(note).toBeFocused();
  await expect(note).toHaveValue(edited);
  const persisted = await page.evaluate(async () => ({
    note: storageManager.get(STORAGE_KEYS.MOTD),
    intent: await storageManager.getPendingWorkspaceSyncLedger(getCurrentAuthUser().teamId),
  }));
  expect(persisted).toMatchObject({
    note: edited,
    intent: { teamId, intentId: pendingBefore.intentId, generation: pendingBefore.generation + 1, keys: [...pendingBefore.keys, "motd"] },
  });
  expect(workspace.writes).toEqual([]);
  await recordEvidence(info, "home-note-retry.json", { persisted, workspaceWrites: workspace.writes });
});
