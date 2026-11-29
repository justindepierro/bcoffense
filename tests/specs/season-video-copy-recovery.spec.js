const { test, expect } = require("@playwright/test");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");
const { createHash } = require("node:crypto");

test.describe("inactive reviewed season video recovery", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.use({ serviceWorkers: "block" });

  async function setup(page) {
    await page.goto("/offline.html");
    for (const file of ["utils", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage"]) await page.addScriptTag({ url: `/js/${file}.js` });
    await page.evaluate(async () => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      window.videoRequest = {
        confirmed: true, actorId: "coach", playerReleaseRevision: "b".repeat(64),
        target: { teamId: "team-a", seasonId: "new", workspaceRevision: "a".repeat(64),
          mediaId: "new-play", catalogEpoch: "epoch", expectedManifestRevision: null },
        review: { seasonId: "old", workspaceRevision: "c".repeat(64), sourceIndex: 2,
          sourceId: "old-play", sourceMediaId: "old-media", sourceClipId: "clip",
          sourceManifestRevision: "source-v1", checksum: "d".repeat(64) },
      };
      window.videoHead = { teamId: "team-a", seasonId: "new", workspaceRevision: "a".repeat(64),
        playerReleaseRevision: "b".repeat(64), catalogEpoch: "epoch", manifestRevision: null };
      window.videoOps = {
        actorId: "coach", assertSession() {}, assertDrained() {},
        async readHead() { return { ...videoHead }; },
        async submit() { throw new Error("not configured"); },
      };
    });
  }

  test("persists confirmation and retries the same request after a lost response", async ({ page }) => {
    await setup(page);
    const first = await page.evaluate(async () => {
      let submitted;
      videoOps.submit = async (body) => {
        submitted = body;
        videoHead.manifestRevision = body.review.writeId;
        throw new Error("response lost");
      };
      const error = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((e) => e.message);
      return { error, submitted, record: await _getSeasonVideoCopy("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(first.error).toContain("response lost");
    expect(first.record.writeId).toBe(first.submitted.review.writeId);
    expect(first.record.reviewedAt).toBe(first.submitted.review.reviewedAt);
    expect(first.record.receipt).toBeNull();
    expect(first.journal.reviewRequired).toBe(true);
    await page.reload();
    for (const file of ["utils", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage"]) await page.addScriptTag({ url: `/js/${file}.js` });
    const retry = await page.evaluate(async ({ submitted, request }) => {
      const head = { teamId: "team-a", seasonId: "new", workspaceRevision: "a".repeat(64),
        playerReleaseRevision: "b".repeat(64), catalogEpoch: "epoch", manifestRevision: submitted.review.writeId };
      let resent;
      const ops = { actorId: "coach", assertSession() {}, assertDrained() {},
        async readHead() { return { ...head }; },
        async submit(body) { resent = body; return { ok: true, committed: true, writeId: body.review.writeId, clipId: "idem-" + "e".repeat(64) }; } };
      const result = await _resumeSeasonVideoCopy(request, ops);
      head.manifestRevision = "other";
      const moved = await _resumeSeasonVideoCopy(request, ops);
      return { resent, result, moved, record: await _getSeasonVideoCopy("team-a"),
        clearing: await _clearWorkspaceSyncLedgerRecords().catch((e) => e.message) };
    }, { submitted: first.submitted, request: first.record.request });
    expect(retry.resent).toEqual(first.submitted);
    expect(retry.result).toMatchObject({ committed: true, receiptIsCurrent: true, recoveryRequired: true });
    expect(retry.moved.receiptIsCurrent).toBe(false);
    expect(retry.record.receipt.clipId).toBe("idem-" + "e".repeat(64));
    expect(retry.clearing).toContain("could not clear");
  });

  test("evidence blocks video review preparation and remains readable", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      let sends = 0;
      videoOps.submit = async () => { sends += 1; };
      const error = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((failure) => failure.message);
      return { error, sends, record: await _getSeasonVideoCopy("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.sends).toBe(0);
    expect(result.record).toBeNull();
    expect(result.journal).toBeNull();
  });

  test("evidence arriving after video preparation blocks sending while preserving the hold", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      let reads = 0;
      let sends = 0;
      videoOps.readHead = async () => {
        if (++reads === 2) await storageManager.appendBlockedEditorEvidence("wristband", { cards: [{ data: [] }] });
        return { ...videoHead };
      };
      videoOps.submit = async () => { sends += 1; };
      const error = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((failure) => failure.message);
      return { error, sends, record: await _getSeasonVideoCopy("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.sends).toBe(0);
    expect(result.record.receipt).toBeNull();
    expect(result.journal.reviewRequired).toBe(true);
  });

  test("evidence during video submission preserves the receipt and stops completion", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      videoOps.submit = async (body) => {
        await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
        videoHead.manifestRevision = body.review.writeId;
        return { ok: true, committed: true, writeId: body.review.writeId, clipId: "idem-" + "e".repeat(64) };
      };
      const error = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((failure) => failure.message);
      return { error, record: await _getSeasonVideoCopy("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.record.receipt.clipId).toBe("idem-" + "e".repeat(64));
    expect(result.journal.reviewRequired).toBe(true);
  });

  test("rejects stale reviews and competing requests without sending them", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let sends = 0;
      videoOps.submit = async () => { sends++; throw new Error("offline"); };
      videoHead.manifestRevision = "changed";
      const stale = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((e) => e.message);
      const noRecord = await _getSeasonVideoCopy("team-a");
      videoHead.manifestRevision = null;
      const wrongActor = await _resumeSeasonVideoCopy(videoRequest, { ...videoOps, actorId: "other" }).catch((e) => e.message);
      const offline = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((e) => e.message);
      const competing = await _resumeSeasonVideoCopy({ ...videoRequest,
        review: { ...videoRequest.review, sourceClipId: "other" } }, videoOps).catch((e) => e.message);
      videoHead.workspaceRevision = "f".repeat(64);
      const moved = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((e) => e.message);
      return { stale, noRecord, wrongActor, offline, competing, moved, sends,
        record: await _getSeasonVideoCopy("team-a") };
    });
    expect(result.stale).toContain("video list changed");
    expect(result.noRecord).toBeNull();
    expect(result.wrongActor).toContain("staff session");
    expect(result.offline).toBe("offline");
    expect(result.competing).toContain("Another video review");
    expect(result.moved).toContain("workspace or video catalog changed");
    expect(result.sends).toBe(1);
    expect(result.record.receipt).toBeNull();
  });

  test("refuses a changed hold before sending", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let reads = 0;
      let sends = 0;
      videoOps.readHead = async () => {
        if (++reads === 2) {
          await storageManager.mutatePendingWorkspaceSyncLedger("team-a", (record) => ({ ...record, generation: 2 }));
        }
        return { ...videoHead };
      };
      videoOps.submit = async () => { sends++; };
      const failure = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((e) => e.message);
      return { failure, sends };
    });
    expect(result.failure).toContain("local work changed");
    expect(result.sends).toBe(0);
  });

  test("retains a committed receipt if the session changes after the response", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let sessionValid = true;
      videoOps.assertSession = () => {
        if (!sessionValid) throw new Error("session changed");
      };
      videoOps.submit = async (body) => {
        videoHead.manifestRevision = body.review.writeId;
        sessionValid = false;
        return { ok: true, committed: true, writeId: body.review.writeId, clipId: "idem-" + "e".repeat(64) };
      };
      const error = await _resumeSeasonVideoCopy(videoRequest, videoOps).catch((e) => e.message);
      const record = await _getSeasonVideoCopy("team-a");
      sessionValid = true;
      const retry = await _resumeSeasonVideoCopy(videoRequest, videoOps);
      window.showToast = () => {};
      const cleared = await storageManager.clearAll(false);
      return { error, record, retry, cleared };
    });
    expect(result.error).toBe("session changed");
    expect(result.record.receipt.clipId).toBe("idem-" + "e".repeat(64));
    expect(result.retry).toMatchObject({ committed: true, receiptIsCurrent: true });
    expect(result.cleared).toBe(false);
  });

  test("bounds and validates authenticated archived video responses", async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
      window.testUser = { teamId: "team-a", role: "coach", username: "coach", d1UserId: "coach-id",
        managedCoach: true, permissions: ["feature:edit_workspace", "feature:media_upload"], loginAt: "session" };
      window.getCurrentAuthUser = () => window.testUser;
    });
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    await page.addScriptTag({ content: source.replace(anchor, `window.testVideoOperations = _cloudSeasonVideoCopyOperations;\n${anchor}`) });
    const outcomes = await page.evaluate(async () => {
      const ops = window.testVideoOperations("team-a", () => {});
      const input = { seasonId: "old season", sourceMediaId: "old/media", clipId: "clip" };
      const headers = { "Content-Length": "3", "Content-Type": "video/mp4",
        "X-BC-Archive-Ownership": "unverified", "X-BC-Archive-Manifest-Revision": "source%2Fv1",
        "X-BC-Archive-Clip-Checksum": "d".repeat(64) };
      let sent;
      const read = async (extra, body = new Uint8Array([1, 2, 3]), status = 200) => {
        window.fetch = async (url, opts) => {
          sent = { url, headers: opts.headers, cache: opts.cache, credentials: opts.credentials };
          return new Response(body, { status, headers: { ...headers, ...extra } });
        };
        return ops.readVideo(input).then(
          (video) => ({ size: video.blob.size, type: video.blob.type, revision: video.manifestRevision }),
          (error) => ({ error: error.message }),
        );
      };
      const valid = await read({});
      const captured = sent;
      const missingLength = await read({ "Content-Length": "" });
      const oversized = await read({ "Content-Length": "26214401" });
      const badOwnership = await read({ "X-BC-Archive-Ownership": "verified" });
      const badRevision = await read({ "X-BC-Archive-Manifest-Revision": "%zz" });
      const badChecksum = await read({ "X-BC-Archive-Clip-Checksum": "no" });
      const badType = await read({ "Content-Type": "text/html" });
      const truncated = await read({ "Content-Length": "4" });
      const excessive = await read({ "Content-Length": "2" });
      const denied = await read({}, new Uint8Array([1, 2, 3]), 403);
      const stream = new ReadableStream({
        pull(controller) {
          setTimeout(() => {
            testUser.loginAt = "different-session";
            controller.enqueue(new Uint8Array([1, 2, 3]));
            controller.close();
          }, 0);
        },
      });
      const changed = await read({}, stream);
      return { valid, captured, missingLength, oversized, badOwnership, badRevision,
        badChecksum, badType, truncated, excessive, denied, changed };
    });
    expect(outcomes.valid).toEqual({ size: 3, type: "video/mp4", revision: "source/v1" });
    expect(outcomes.captured.url).toContain("seasonId=old+season&sig=old%2Fmedia&id=clip");
    expect(outcomes.captured).toMatchObject({ cache: "no-store", credentials: "same-origin", headers: {
      "X-BC-Expected-Team": "team-a", "X-BC-Expected-Actor": "coach-id", "X-BC-Require-Media-Edit": "1" } });
    for (const key of ["missingLength", "oversized", "badOwnership", "badRevision", "badChecksum",
      "badType", "truncated", "excessive"]) {
      expect(outcomes[key].error).toMatch(/invalid/);
    }
    expect(outcomes.denied.error).toContain("403");
    expect(outcomes.changed.error).toContain("session");
  });

  test("recovers a lost reply through authenticated head and copy adapters", async ({ page }) => {
    const root = join(__dirname, "../..");
    const { handleReviewedSeasonClipRequest, handleReviewedSeasonClipHeadRequest } =
      await import(pathToFileURL(join(root, "functions/_lib/reviewed-season-clip-request.js")).href);
    const { onRequestGet: getArchive } = await import(pathToFileURL(join(root, "functions/workspace/seasons.js")).href);
    const { onRequestGet: getCurrent } = await import(pathToFileURL(join(root, "functions/workspace/revision.js")).href);
    const { onRequestGet: getClip } = await import(pathToFileURL(join(root, "functions/workspace/season-clip.js")).href);
    const disabled = await import(pathToFileURL(join(root, "functions/workspace/season-clip-copy.js")).href);
    const { createSessionCookie } = await import(pathToFileURL(join(root, "functions/_lib/auth.js")).href);
    const { idempotentClipId, idempotentClipObjectMetadata, canonicalClipR2Key } =
      await import(pathToFileURL(join(root, "functions/_lib/clip-identity.js")).href);
    const db = new DatabaseSync(":memory:");
    try {
      for (const name of readdirSync(join(root, "migrations")).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
        db.exec(readFileSync(join(root, "migrations", name), "utf8"));
      }
      db.exec(`
        PRAGMA foreign_keys = ON;
        INSERT INTO teams(id, name) VALUES ('team-a', 'Team A');
        INSERT INTO users(id, email, display_name, role, team_id)
          VALUES ('coach-id', 'coach@example.invalid', 'Coach', 'coach', 'team-a'),
                 ('other-id', 'other@example.invalid', 'Other', 'admin', 'team-a');
        INSERT INTO staff_access(user_id, team_id, permissions_json)
          VALUES ('coach-id', 'team-a', '["feature:edit_workspace","feature:media_upload"]');
        UPDATE team_clip_legacy_write_controls SET state = 'draining';
        UPDATE team_clip_legacy_write_controls SET state = 'frozen';
        INSERT INTO team_clip_catalogs VALUES ('team-a', 'epoch', 'ready');
      `);
      const objects = new Map();
      const database = {
        batch() {},
        prepare(sql) { return { bind(...args) { return {
          async first() { return db.prepare(sql).get(...args) || null; },
          async run() { return { success: true, meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
        }; } }; },
      };
      const bucket = {
        async get(key) {
          const item = objects.get(key);
          return item ? { ...item, size: item.data.length, body: {}, async arrayBuffer() { return item.data.slice().buffer; },
            async text() { return new TextDecoder().decode(item.data); } } : null;
        },
        async put(key, value, options) {
          if (objects.has(key)) return null;
          objects.set(key, { data: new Uint8Array(value), customMetadata: options.customMetadata, httpMetadata: options.httpMetadata });
          return {};
        },
      };
      const env = { DB: database, CLIPS: bucket, AUTH_SESSION_SECRET: "isolated-video-transport-test-secret" };
      const cookie = (await createSessionCookie({
        username: "coach", role: "coach", d1: true, d1_user_id: "coach-id",
      }, env)).split(";")[0];
      const otherCookie = (await createSessionCookie({
        username: "other", role: "admin", d1: true, d1_user_id: "other-id",
      }, env)).split(";")[0];
      const digest = (data) => createHash("sha256").update(data).digest("hex");
      const release = "d".repeat(64);
      db.prepare("INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES ('team-a', ?, 'release', ?, 1)")
        .run(release, release);
      function saveWorkspace(playbook) {
        const data = Buffer.from(JSON.stringify({ app: "BCOffense", playbook: JSON.stringify(playbook) }));
        const revision = digest(data);
        const key = `workspace:${revision}`;
        objects.set(key, { data: new Uint8Array(data) });
        db.prepare("INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES ('team-a', ?, ?, ?, ?)")
          .run(revision, key, revision, data.length);
        db.prepare("INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision) VALUES ('team-a', ?, ?)")
          .run(revision, release);
        return revision;
      }
      const archive = saveWorkspace([{ id: "old-play", mediaId: "old-media", play: "Power" }]);
      const currentPlays = [{ id: "new-play", mediaId: "new-play", play: "Power", seasonMediaIsolated: true,
        seasonImportOrigin: { seasonId: "old", workspaceRevision: archive, sourceIndex: 0, sourceId: "old-play" } }];
      const current = saveWorkspace(currentPlays);
      db.prepare("INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision) VALUES ('team-a', ?, ?)")
        .run(archive, release);
      const videoBytes = new Uint8Array([1, 2, 3, 4]);
      const videoKey = "archive-video-12345";
      const videoId = await idempotentClipId("team-a", "old-media", videoKey);
      const video = { id: videoId, r2key: canonicalClipR2Key("team-a", videoId), label: "Practice",
        contentType: "video/mp4", size: videoBytes.length, idempotencyKey: videoKey, checksum: digest(videoBytes) };
      objects.set(video.r2key, { data: videoBytes, customMetadata: idempotentClipObjectMetadata(video, "team-a", "old-media"),
        httpMetadata: { contentType: video.contentType } });
      const manifest = JSON.stringify([video]);
      db.prepare(`INSERT INTO team_clip_manifest_commits(team_id, sig, revision, catalog_epoch, manifest_json, checksum, committed_at)
        VALUES ('team-a', 'old-media', 'source-v1', 'epoch', ?, ?, 1)`).run(manifest, digest(manifest));
      db.prepare(`INSERT INTO team_season_transitions(team_id, transition_id, previous_season_id, previous_season_name,
        next_season_id, next_season_name, previous_workspace_revision, previous_release_revision,
        next_workspace_revision, next_release_revision, transitioned_at)
        VALUES ('team-a', 'transition', 'old', 'Old', 'new', 'New', ?, ?, ?, ?, 100)`)
        .run(archive, release, current, release);
      expect((await disabled.onRequestGet()).status).toBe(503);
      expect((await disabled.onRequestPost()).status).toBe(503);
      let activeCookie = cookie;
      let loseResponse = false;
      const requests = [];
      const forwardRead = async (route, handler) => {
        const incoming = route.request();
        const headers = incoming.headers();
        requests.push({ method: incoming.method(), path: new URL(incoming.url()).pathname, headers });
        const result = await handler({ env, request: new Request(incoming.url(), { headers: {
          ...headers, Cookie: activeCookie,
        } }) });
        await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers),
          body: Buffer.from(await result.arrayBuffer()) });
      };
      await page.route("**/workspace/revision", (route) => forwardRead(route, getCurrent));
      await page.route("**/workspace/seasons?**", (route) => forwardRead(route, getArchive));
      await page.route("**/workspace/season-clip?**", (route) => forwardRead(route, getClip));
      await page.route("**/workspace/season-clip-copy**", async (route) => {
        const incoming = route.request();
        const headers = incoming.headers();
        requests.push({ method: incoming.method(), path: "/workspace/season-clip-copy", headers, body: incoming.postData() });
        const handler = incoming.method() === "GET" ? handleReviewedSeasonClipHeadRequest : handleReviewedSeasonClipRequest;
        const result = await handler({ env, request: new Request(incoming.url(), {
          method: incoming.method(), headers: {
            Cookie: activeCookie, "X-BC-Expected-Team": headers["x-bc-expected-team"] || "",
            "X-BC-Expected-Actor": headers["x-bc-expected-actor"] || "",
            ...(incoming.method() === "POST" ? { "Content-Type": headers["content-type"] || "" } : {}),
          }, ...(incoming.method() === "POST" ? { body: incoming.postData() } : {}),
        }) });
        if (loseResponse && incoming.method() === "POST" && result.ok) {
          loseResponse = false;
          await route.abort("failed");
          return;
        }
        await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
      });
      await setup(page);
      for (const file of ["dom-helpers", "workspace-tab-coordinator", "playbook-import"]) {
        await page.addScriptTag({ url: `/js/${file}.js` });
      }
      await page.evaluate(async (currentPlays) => {
        window.plays = currentPlays;
        await _idbSetPlaybook(plays);
        await workspaceTabCoordinator.startWorkspaceTabLease();
      }, currentPlays);
      await page.evaluate(() => {
        window.testUser = { teamId: "team-a", role: "coach", username: "coach", d1UserId: "coach-id",
          managedCoach: true, permissions: ["feature:edit_workspace", "feature:media_upload"], loginAt: "session" };
        window.getCurrentAuthUser = () => window.testUser;
      });
      const source = readFileSync(join(root, "js/cloud-sync.js"), "utf8");
      const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
      expect(source).toContain(anchor);
      await page.addScriptTag({ content: source.replace(anchor, `window.testVideoCopy = _cloudResumeSeasonVideoCopy;
        window.testVideoReview = _cloudReviewSeasonVideoCopy;\n${anchor}`) });
      const input = {
        confirmed: true, actorId: "coach-id", playerReleaseRevision: release,
        target: { teamId: "team-a", seasonId: "new", workspaceRevision: current, mediaId: "new-play",
          catalogEpoch: "epoch", expectedManifestRevision: null },
        review: { seasonId: "old", workspaceRevision: archive, sourceIndex: 0, sourceId: "old-play",
          sourceMediaId: "old-media", sourceClipId: videoId, sourceManifestRevision: "source-v1", checksum: video.checksum },
      };
      const run = () => page.evaluate((request) =>
        workspaceTabCoordinator.withSingleWorkspaceTab((assertProtected) =>
          window.testVideoCopy(request, { assertDrained: assertProtected }))
          .then((result) => ({ result }), (error) => ({ error: error.message })), input);
      const startReview = () => page.evaluate(() => {
        window.reviewResult = null;
        workspaceTabCoordinator.withSingleWorkspaceTab((assertProtected) =>
          window.testVideoReview("team-a", { assertDrained: assertProtected })).then(
          (result) => { window.reviewResult = { result }; },
          (error) => { window.reviewResult = { error: error.message }; },
        );
      });
      activeCookie = otherCookie;
      expect((await run()).error).toContain("staff session changed");
      activeCookie = cookie;
      db.exec("UPDATE staff_access SET permissions_json = '[\"feature:edit_workspace\"]' WHERE user_id = 'coach-id'");
      expect((await run()).error).toContain("media access");
      db.exec("UPDATE staff_access SET permissions_json = '[\"feature:edit_workspace\",\"feature:media_upload\"]' WHERE user_id = 'coach-id'");
      await startReview();
      await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Power" }).click();
      await expect(page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Practice" })).toBeVisible();
      activeCookie = otherCookie;
      await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Practice" }).click();
      await page.waitForFunction(() => window.reviewResult !== null);
      expect((await page.evaluate(() => window.reviewResult)).error).toContain("409");
      expect(await page.evaluate(() => _getSeasonVideoCopy("team-a"))).toBeNull();
      activeCookie = cookie;
      await startReview();
      await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Power" }).click();
      await expect(page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Practice" })).toBeVisible();
      db.exec("UPDATE staff_access SET permissions_json = '[\"feature:edit_workspace\"]' WHERE user_id = 'coach-id'");
      await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Practice" }).click();
      await page.waitForFunction(() => window.reviewResult !== null);
      expect((await page.evaluate(() => window.reviewResult)).error).toContain("403");
      expect(await page.evaluate(() => _getSeasonVideoCopy("team-a"))).toBeNull();
      db.exec("UPDATE staff_access SET permissions_json = '[\"feature:edit_workspace\",\"feature:media_upload\"]' WHERE user_id = 'coach-id'");
      loseResponse = true;
      await startReview();
      await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Power" }).click();
      await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Practice" }).click();
      const dialog = page.locator(".custom-modal-overlay").filter({ has: page.locator("video") });
      await expect(dialog).toContainText("Archived play: Power");
      await expect(dialog).toContainText("Current play: Power");
      await dialog.locator("video").evaluate((player) => {
        player.dispatchEvent(new Event("playing"));
        player.closest(".custom-modal-overlay").querySelector('[data-choice-value="reviewed"]').click();
      });
      await page.waitForFunction(() => window.reviewResult !== null);
      expect((await page.evaluate(() => window.reviewResult)).error).toBeTruthy();
      const pending = await page.evaluate(() => _getSeasonVideoCopy("team-a"));
      expect(pending.receipt).toBeNull();
      expect(pending.request.review).toMatchObject({ seasonId: "old", workspaceRevision: archive,
        sourceIndex: 0, sourceId: "old-play", sourceMediaId: "old-media", sourceClipId: videoId,
        sourceManifestRevision: "source-v1", checksum: video.checksum });
      expect(db.prepare("SELECT count(*) AS n FROM team_season_reviewed_clip_copies").get().n).toBe(1);
      const resumed = (await run()).result;
      expect(resumed).toMatchObject({ committed: true, receiptIsCurrent: true, recoveryRequired: true });
      expect(resumed.receipt.writeId).toBe(pending.writeId);
      expect((await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).reviewRequired).toBe(true);
      const posts = requests.filter((item) => item.method === "POST");
      expect(posts).toHaveLength(2);
      expect(posts[0].body).toBe(posts[1].body);
      for (const item of requests) {
        expect(item.headers["x-bc-expected-team"]).toBe("team-a");
        expect(item.headers["x-bc-expected-actor"]).toBe("coach-id");
        if (item.path === "/workspace/season-clip") expect(item.headers["x-bc-require-media-edit"]).toBe("1");
        if (item.path === "/workspace/seasons" || item.path === "/workspace/revision") {
          expect(item.headers["x-bc-require-edit-workspace"]).toBe("1");
        }
        if (item.path === "/workspace/revision") expect(item.headers["x-bc-workspace-read-only"]).toBe("1");
      }
      expect(objects.get(video.r2key).data).toEqual(videoBytes);
    } finally {
      db.close();
    }
  });
});
