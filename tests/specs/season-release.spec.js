const { test, expect } = require("@playwright/test");
const { readFileSync, readdirSync } = require("node:fs");
const { createServer, request: httpRequest } = require("node:http");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");
const { dismissFirstUse } = require("./helpers");

test.describe("new season release", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated loopback workspace.");

  test("creates an empty season, preserves old tabs, imports selected plays, and uploads fresh media", async ({
    browser, baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent,
  }) => {
    test.setTimeout(120000);
    expect(new URL(baseURL).hostname).toBe("127.0.0.1");
    const root = join(__dirname, "../..");
    const load = (file) => import(pathToFileURL(join(root, file)).href);
    const [auth, revisions, releases, seasons, workspace, clips, diagrams, clipIndex] = await Promise.all([
      load("functions/_lib/auth.js"), load("functions/_lib/workspace-revisions.js"),
      load("functions/_lib/player-release.js"), load("functions/workspace/seasons.js"),
      load("functions/workspace/revision.js"), load("functions/clips/manifest.js"),
      load("functions/images/file.js"), load("functions/clips/sigs.js"),
    ]);
    const db = new DatabaseSync(":memory:");
    for (const name of readdirSync(join(root, "migrations")).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
      db.exec(readFileSync(join(root, "migrations", name), "utf8"));
    }
    db.exec("PRAGMA foreign_keys = ON; INSERT INTO teams(id, name) VALUES ('team-a', 'Team A')");
    const DB = {
      prepare(sql) {
        return { bind(...values) { return {
          sql, values,
          async first() { return db.prepare(sql).get(...values) || null; },
          async all() { return { success: true, results: db.prepare(sql).all(...values) }; },
          async run() { return { success: true, meta: { changes: Number(db.prepare(sql).run(...values).changes) } }; },
        }; } };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const result = statements.map(({ sql, values }) => ({
            success: true, meta: { changes: Number(db.prepare(sql).run(...values).changes) },
          }));
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    };
    const objects = new Map();
    const CLIPS = {
      async get(key) { return objects.get(key) || null; },
      async head(key) { return objects.get(key) || null; },
      async put(key, value, options = {}) {
        if (options.onlyIf?.get("If-None-Match") === "*" && objects.has(key)) return null;
        const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
        const object = { size: bytes.byteLength, body: bytes, version: crypto.randomUUID(),
          customMetadata: options.customMetadata || {}, httpMetadata: options.httpMetadata || {},
          async text() { return new TextDecoder().decode(bytes); },
          async arrayBuffer() { return bytes.slice().buffer; } };
        objects.set(key, object);
        return object;
      },
    };
    const kv = new Map();
    const env = { DB, CLIPS, AUTH_PRIMARY_TEAM_ID: "team-a", AUTH_SESSION_SECRET: "isolated-season-release-test",
      SYNC_KV: {
        async get(key, options) { const text = kv.get(key) ?? null; return options?.type === "json" && text ? JSON.parse(text) : text; },
        async put(key, text) { kv.set(key, text); },
        async list() { return { keys: [], list_complete: true }; },
      } };
    const cookies = {
      admin: (await auth.createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0],
      coach: (await auth.createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0],
    };
    const oldPlays = [
      { id: "old", mediaId: "play:old", play: "Power", type: "Run", formation: "Trips", keyPlayerName1: "Former Player" },
      { id: "leave", mediaId: "play:leave", play: "Counter", type: "Run", formation: "Doubles" },
    ];
    const oldWorkspace = { app: "BCOffense", playbook: JSON.stringify(oldPlays), teamName: JSON.stringify("Team A"),
      teamRoster: JSON.stringify([{ id: "one", name: "Returning Player" }, { id: "two", name: "Former Player" }]) };
    await revisions.commitWorkspaceAndPlayerRelease(env, CLIPS, {
      teamId: "team-a", workspacePayload: JSON.stringify(oldWorkspace),
      playerReleasePayload: releases.serializePlayerRelease(await releases.buildPlayerRelease(oldWorkspace, { teamId: "team-a" })).text,
    });
    const routes = {
      "/workspace/seasons": { GET: seasons.onRequestGet, POST: seasons.onRequestPost },
      "/workspace/revision": { GET: workspace.onRequestGet, PUT: workspace.onRequestPut },
      "/clips/manifest": { GET: clips.onRequestGet, POST: clips.onRequestPost, DELETE: clips.onRequestDelete },
      "/clips/sigs": { GET: clipIndex.onRequestGet },
      "/images/file": { GET: diagrams.onRequestGet, PUT: diagrams.onRequestPut, DELETE: diagrams.onRequestDelete },
    };
    const requests = [];
    const server = createServer(async (req, res) => {
      const pathname = new URL(req.url, baseURL).pathname;
      const role = req.headers["x-season-test-role"] === "coach" ? "coach" : "admin";
      if (pathname === "/auth/me") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, user: { username: role, role, label: role, teamId: "team-a" } }));
        return;
      }
      const handler = routes[pathname]?.[req.method];
      if (handler) {
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = Buffer.concat(chunks);
          const request = new Request(new URL(req.url, `http://${req.headers.host}`), {
            method: req.method, headers: { ...req.headers, cookie: cookies[role] },
            ...(body.length ? { body } : {}),
          });
          const response = await handler({ request, env });
          requests.push({ path: pathname, method: req.method, status: response.status,
            season: req.headers["x-bc-expected-workspace-season"] });
          res.writeHead(response.status, Object.fromEntries(response.headers));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          res.destroy(error);
        }
        return;
      }
      const upstream = httpRequest(`${baseURL}${req.url}`, { method: req.method, headers: req.headers }, (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      });
      upstream.on("error", (error) => res.destroy(error));
      req.pipe(upstream);
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    let context;
    try {
      context = await browser.browserType().launchPersistentContext("", {
        baseURL: origin, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, serviceWorkers: "block",
      });
      await context.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.fulfill({ status: 200, body: "" }));
      const page = context.pages()[0] || await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin);
      await expect.poll(() => page.evaluate(() => Array.isArray(plays) ? plays.length : -1)).toBe(2);
      await page.waitForFunction(() => document.body.classList.contains("app-ready"));
      await dismissFirstUse(page);
      await expect(page.locator(".app-title + #teamSeasonSubtitle")).toHaveText("2026 Season");
      await expect(page.locator("#teamSeasonSubtitle")).toBeVisible();
      const oldTab = await context.newPage();
      await oldTab.goto(origin);
      await expect(oldTab.locator("#teamSeasonSubtitle")).toHaveText("2026 Season");
      await page.bringToFront();
      await page.evaluate(async () => { await flushCloudAutoPush(); showUpload(); });
      await page.getByRole("button", { name: "Create new season", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Create a new season" });
      await form.getByLabel("Name for the season being archived").fill("Previous 2025");
      await form.getByLabel("New season name").fill("Fall 2027");
      await form.getByRole("checkbox", { name: "Returning Player", exact: true }).check();
      await form.getByRole("button", { name: "Review plan" }).click();
      const review = page.getByRole("dialog", { name: "Review season plan" });
      await expect(review).toContainText("Start with 0 plays and 1 of 2 roster players");
      await review.getByRole("button", { name: "Create season", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "Confirm new season" });
      await confirm.getByRole("textbox").fill("Fall 2027");
      db.exec("INSERT INTO team_clip_legacy_writers VALUES ('team-a', 'signal-work', 'migrate-signal', 1)");
      await confirm.getByRole("button", { name: "OK", exact: true }).click();
      await expect(page.locator("#pbSeasonPlanStatus")).toContainText("signal-video migration");
      expect(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions").get().n).toBe(0);
      db.exec("DELETE FROM team_clip_legacy_writers WHERE team_id = 'team-a' AND write_id = 'signal-work'");
      await page.getByRole("button", { name: "Create new season", exact: true }).click();
      await page.getByRole("dialog", { name: "Resume season creation" }).getByRole("button", { name: "Resume", exact: true }).click();
      await expect(page).toHaveURL(/seasonId=/);
      await page.waitForLoadState("domcontentloaded");
      await page.waitForFunction(() => document.body.classList.contains("app-ready") && !document.body.classList.contains("app-booting"));
      await expect.poll(() => page.evaluate(() => plays.length)).toBe(0);
      await expect.poll(() => page.evaluate(() => storageManager.get(STORAGE_KEYS.TEAM_ROSTER, [])))
        .toEqual([{ id: "one", name: "Returning Player" }]);
      expect(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions").get().n).toBe(1);
      await dismissFirstUse(page);
      await expect(page.locator("#teamSeasonSubtitle")).toHaveText("2027 Season");
      await expect(page.locator("#teamSeasonSubtitle + #teamSubtitle")).toHaveText("Team A");
      await oldTab.bringToFront();
      await expect(oldTab.locator("#teamSeasonSubtitle")).toHaveText("2026 Season");
      await oldTab.close();
      await page.bringToFront();

      const coachContext = await browser.newContext({
        baseURL: origin, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, serviceWorkers: "block",
        extraHTTPHeaders: { "X-Season-Test-Role": "coach" },
      });
      try {
        await coachContext.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.fulfill({ status: 200, body: "" }));
        const coach = await coachContext.newPage();
        coach.on("pageerror", (error) => errors.push(error.message));
        await coach.goto(origin);
        await expect(coach).toHaveURL(/seasonId=/);
        await coach.waitForFunction(() => document.body.classList.contains("app-ready"));
        expect(await coach.evaluate(() => _bootstrapIsConfirmedEmptySeason())).toBe(true);
        await expect(coach.locator(".panel.active[role=tabpanel]")).toBeVisible();
        await expect(coach.locator("#teamSeasonSubtitle")).toHaveText("2027 Season");
        await expect(coach.locator("#teamSeasonSubtitle")).toBeVisible();
        expect(await coach.evaluate(() => storageManager.getPlaybook())).toEqual([]);
        expect(await coach.evaluate(() => storageManager.get(STORAGE_KEYS.TEAM_ROSTER, [])))
          .toEqual([{ id: "one", name: "Returning Player" }]);
      } finally {
        await coachContext.close();
      }

      const heldIntent = await page.evaluate(async () => {
        const origin = workspaceScope.origin;
        const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
        const intent = {
          v: 1, teamId: origin.teamId, seasonOrigin: origin,
          baseRevision: settings.lastWorkspaceRevision, seasonOriginConflict: false,
          reviewRequired: true, generation: 1, intentId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          // A review-only hold requires explicit resolution even when the team revision still matches.
          keys: [],
          queuedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          lastAttemptAt: "",
        };
        await storageManager.mutatePendingWorkspaceSyncLedger(origin.teamId, () => intent);
        return intent;
      });
      await page.reload();
      await page.waitForFunction(() => document.body.classList.contains("app-ready"));
      await expect(page.locator("#teamSeasonSubtitle")).toHaveText("2027 Season");
      await expect(page.locator("#mainApp")).not.toHaveClass(/hidden/);
      await expect(page.locator(".panel.active[role=tabpanel]")).toBeVisible();
      expect(await page.evaluate(() => _bootstrapIsConfirmedEmptySeason())).toBe(false);
      expect(await page.evaluate(() => _bootstrapCheckEmptySeason())).toBe(false);
      await page.evaluate(() => showTab("playbook"));
      await expect(page.locator("#playbook")).toBeVisible();
      await expect(page.locator("#playbook")).toContainText("Review the saved local work");
      await page.evaluate(() => showUpload());
      await expect(page.locator("#backToAppBtn")).toBeVisible();
      await page.locator("#backToAppBtn").click();
      await expect(page.locator("#playbook")).toBeVisible();
      const retainedIntent = await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger(workspaceScope.origin.teamId));
      // The background sync check can record an attempt without resolving the hold.
      expect({ ...retainedIntent, lastAttemptAt: "" }).toEqual(heldIntent);
      await page.evaluate(() => storageManager.mutatePendingWorkspaceSyncLedger(workspaceScope.origin.teamId, () => null));
      await page.reload();
      await page.waitForFunction(() => document.body.classList.contains("app-ready"));

      const stale = await context.newPage();
      await stale.goto(`${origin}/offline.html`);
      for (const file of ["utils", "lz-string.min", "workspace-scope", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage"]) {
        await stale.addScriptTag({ url: `${origin}/js/${file}.js` });
      }
      expect(await stale.evaluate(() => storageManager.getPlaybook())).toEqual(oldPlays);
      expect(await stale.evaluate(() => storageManager.get(STORAGE_KEYS.TEAM_ROSTER, []))).toEqual([
        { id: "one", name: "Returning Player" }, { id: "two", name: "Former Player" },
      ]);
      await stale.evaluate(async () => {
        await storageManager.setPlaybook([{ id: "unsaved-old", play: "Old tab work" }]);
        storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [{ id: "old-only", name: "Old roster" }]);
      });
      expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([]);
      expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.TEAM_ROSTER, []))).toEqual([{ id: "one", name: "Returning Player" }]);
      await page.reload();
      await page.waitForFunction(() => document.body.classList.contains("app-ready"));
      await expect(page.locator("#teamSeasonSubtitle")).toHaveText("2027 Season");
      await expect.poll(() => page.evaluate(() => plays.length)).toBe(0);
      await dismissFirstUse(page);
      await page.evaluate(() => showUpload());
      await page.getByRole("button", { name: "Import previous plays", exact: true }).click();
      await page.getByRole("button", { name: "Previous 2025", exact: true }).click();
      const importForm = page.getByRole("dialog", { name: "Import previous plays", exact: true });
      await importForm.getByRole("checkbox", { name: /Power/ }).check();
      await importForm.getByRole("button", { name: "Preview selected plays" }).click();
      await page.getByRole("dialog", { name: "Import previous plays", exact: true })
        .getByRole("button", { name: "Import plays", exact: true }).click();
      await expect.poll(() => page.evaluate(() => plays.length)).toBe(1);
      const imported = await page.evaluate(() => ({ ...plays[0] }));
      expect(imported.id).not.toBe("old");
      expect(imported.mediaId).not.toBe("play:old");
      expect(imported.keyPlayerName1 || "").toBe("");
      expect(imported.seasonImportOrigin.sourceId).toBe("old");

      const uploaded = await page.evaluate(async () => {
        const imageBytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
        const diagram = await playImages.pushRemote(plays[0], new Blob([imageBytes], { type: "image/png" }));
        const video = await playClips.uploadPreparedWithRetryForSig(plays[0].mediaId,
          { uploadFile: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" }), uploadType: "video/mp4" }, "New season clip");
        return { diagram, video, clips: await playClips.listForSig(plays[0].mediaId, { force: true }) };
      });
      expect(uploaded.diagram.ok, JSON.stringify(uploaded.diagram)).toBe(true);
      expect(uploaded.diagram.queued, JSON.stringify(uploaded.diagram)).not.toBe(true);
      expect(uploaded.video.ok, JSON.stringify(uploaded.video)).toBe(true);
      expect(uploaded.video.queued, JSON.stringify(uploaded.video)).not.toBe(true);
      expect(uploaded.clips).toHaveLength(1);
      expect(requests.filter((request) => request.method === "PUT" && request.path === "/images/file")
        .every((request) => request.status === 200 && Boolean(request.season))).toBe(true);
      expect(await stale.evaluate(() => storageManager.getPlaybook())).toEqual([{ id: "unsaved-old", play: "Old tab work" }]);
      await page.evaluate(() => setTeamName("Eagles Varsity"));
      await expect(page.locator("#teamSubtitle")).toHaveText("Eagles Varsity");
      await expect(page.locator("#teamSeasonSubtitle")).toHaveText("2027 Season");
      if (!isMobile) {
        const seasonUrl = page.url();
        page.once("dialog", (dialog) => dialog.dismiss());
        await page.evaluate(() => {
          scriptDirty = true;
          workspaceScope.enter(null);
        });
        await expect.poll(() => page.evaluate(() => workspaceScope.navigating)).toBe(false);
        expect(page.url()).toBe(seasonUrl);
        expect(await page.evaluate(() => { workspaceScope.assertWritable(); return plays.length; })).toBe(1);
        await page.evaluate(() => { scriptDirty = false; });
      }
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      if (context) await context.close();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  });

  test("a background release updates the waiting message on Player Home", async ({ page }) => {
    const user = { username: "player", role: "player", teamId: "team-a" };
    const release = {
      schema: "bcoffense.player-release/v1",
      release: { teamId: user.teamId, revision: "r1" },
      seasonName: null,
      team: { name: "Team A" },
      playbook: [{ id: "p1", play: "Power" }],
      scripts: [{ id: "s1", name: "Practice", playerVisible: true, plays: [{ id: "p1", play: "Power" }] }],
      media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
    };
    let published = false;
    let holdNextRelease = false;
    let releaseHeldRequest;
    let notifyHeldRequest;
    const heldRequestStarted = new Promise((resolve) => { notifyHeldRequest = resolve; });
    const heldRequest = new Promise((resolve) => { releaseHeldRequest = resolve; });
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
    await page.route("**/player/release", async (route) => {
      if (holdNextRelease) {
        holdNextRelease = false;
        notifyHeldRequest();
        await heldRequest;
        return route.fulfill({ status: 404, json: { error: "No release" } });
      }
      return published
        ? route.fulfill({ json: { ok: true, release } })
        : route.fulfill({ status: 404, json: { error: "No release" } });
    });
    await page.goto("/");
    await page.waitForFunction(() => document.body.classList.contains("app-ready"));
    await expect(page.locator(".player-home-refresh")).toContainText("No practice is published");
    await page.evaluate(() => {
      window.refreshNotificationStatus = () => new Promise((resolve) => {
        window.finishNotificationCheck = resolve;
      });
      window.pendingPlayerCheck = refreshPlayerTeamApp({ quiet: true });
    });
    await page.waitForFunction(() => typeof window.finishNotificationCheck === "function");
    published = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => page.evaluate(() =>
      storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {})?.revision,
    )).toBe("r1");
    await page.evaluate(async () => {
      window.finishNotificationCheck({ ok: true });
      await window.pendingPlayerCheck;
    });
    await expect(page.locator("#playerDashboardHome")).toContainText("Practice");
    await expect(page.locator(".player-home-refresh")).toHaveCount(0);

    published = false;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator(".player-home-refresh")).toContainText("No current coach release was found");
    await expect(page.locator(".player-home-refresh")).toContainText("Previously loaded practice");

    await page.evaluate(() => {
      openPlaybookPresentation(0);
      window.releaseDeferred = new Promise((resolve) => {
        document.addEventListener("player-release-deferred", resolve, { once: true });
      });
    });
    release.release.revision = "r2";
    published = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.evaluate(() => window.releaseDeferred);
    expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {})?.revision)).toBe("r1");
    await page.evaluate(() => closePlayPresentation());
    await expect.poll(() => page.evaluate(() =>
      storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {})?.revision,
    )).toBe("r2");
    await expect(page.locator(".player-home-refresh")).toHaveCount(0);

    holdNextRelease = true;
    await page.evaluate(() => {
      window.refreshNotificationStatus = async () => ({ ok: true });
      window.backgroundChecked = new Promise((resolve) => {
        document.addEventListener("player-release-background-checked", resolve, { once: true });
      });
      window.pendingPlayerCheck = refreshPlayerTeamApp({ quiet: true });
    });
    await heldRequestStarted;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.evaluate(() => window.backgroundChecked);
    releaseHeldRequest();
    await page.evaluate(() => window.pendingPlayerCheck);
    await expect(page.locator(".player-home-refresh")).toHaveCount(0);
  });

  test("player header keeps the applied season until a newer practice is shown", async ({ page }) => {
    const user = { username: "player", role: "player", teamId: "team-a" };
    const release = {
      schema: "bcoffense.player-release/v1", release: { teamId: user.teamId, revision: "r1" },
      seasonName: null, team: { name: "Team A" }, playbook: [{ id: "p1", play: "Power" }],
      scripts: [], media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
    };
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
    await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release } }));
    await page.goto("/");
    const season = page.locator("#teamSeasonSubtitle");
    await expect(season).toHaveText("2026 Season");
    await page.waitForFunction(() => document.body.classList.contains("app-ready"));
    await expect(season).toBeVisible();
    await expect(page.locator("#teamSubtitle")).toHaveText("Team A");
    const boxes = await page.locator(".app-title-group > *").evaluateAll((els) =>
      els.map((el) => { const { top, bottom } = el.getBoundingClientRect(); return { top, bottom }; }));
    expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top);
    expect(boxes[1].bottom).toBeLessThanOrEqual(boxes[2].top);
    const header = await page.locator(".app-header").boundingBox();
    expect(boxes[2].bottom).toBeLessThanOrEqual(header.y + header.height);
    if (await page.locator("body.shell-tablet").count()) expect(header.height).toBeLessThanOrEqual(64);
    await page.evaluate(() => openPlaybookPresentation(0));
    release.seasonName = "Spring Training";
    release.release.revision = "r2";
    expect(await page.evaluate(async () => (await refreshPlayerRelease({ force: true })).status)).toBe("deferred");
    await expect(season).toHaveText("2026 Season");
    await page.evaluate(() => closePlayPresentation());
    await expect(season).toHaveText("Spring Training");
    await page.route("**/player/release", (route) => route.abort("internetdisconnected"));
    await page.reload();
    await expect(season).toHaveText("Spring Training");
  });

  test.describe("deferred Quiz bundle", () => {
    test.use({ serviceWorkers: "block" });

    test("Player Home refresh completes during Quiz preload", async ({ page }) => {
      const user = { username: "player", role: "player", teamId: "team-a" };
      const play = { id: "p1", play: "Power" };
      const release = {
        schema: "bcoffense.player-release/v1",
        release: { teamId: user.teamId, revision: "quiz-loading-r1" },
        team: { name: "Team A" },
        playbook: [play],
        scripts: [{ id: "s1", name: "New Power Practice", playerVisible: true, plays: [play] }],
        media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
      };
      const initialReleaseRequested = Promise.withResolvers();
      const finishInitialRelease = Promise.withResolvers();
      const progressRequested = Promise.withResolvers();
      const releaseProgress = Promise.withResolvers();
      let published = false;
      await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
      await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
      await page.route("**/player/release", async (route) => {
        if (published) return route.fulfill({ json: { ok: true, release } });
        initialReleaseRequested.resolve();
        await finishInitialRelease.promise;
        return route.fulfill({ status: 404, json: { error: "No release" } });
      });
      await page.route((url) => url.pathname === "/js/script-quiz-progress.js", async (route) => {
        progressRequested.resolve();
        await releaseProgress.promise;
        await route.continue();
      });

      try {
        await page.goto("/");
        await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
        await progressRequested.promise;
        await initialReleaseRequested.promise;
        await expect(page.locator(".player-home-refresh")).toContainText("Checking for coach updates");
        finishInitialRelease.resolve();
        await page.waitForFunction(() => playerTeamRefreshPromise === null);
        await expect(page.locator(".player-home-refresh")).toContainText("No practice is published");
        expect(await page.evaluate(() => ({
          ready: quizSuiteReady,
          renderer: typeof _renderPlayerQuizHub,
          summary: typeof _summarizeQuizAttempts,
        }))).toEqual({ ready: false, renderer: "function", summary: "undefined" });

        published = true;
        expect(await page.evaluate(async () => {
          window.refreshNotificationStatus = async () => ({ ok: true });
          const result = await refreshPlayerTeamApp({ quiet: true });
          return { status: result.status, revision: result.data?.revision, quizReady: quizSuiteReady };
        })).toEqual({ status: "ready", revision: "quiz-loading-r1", quizReady: false });
        await expect(page.locator("#playerDashboardHome")).toContainText("New Power Practice");
        await expect(page.locator(".player-home-refresh")).toHaveCount(0);
      } finally {
        finishInitialRelease.resolve();
        releaseProgress.resolve();
      }
      await page.waitForFunction(() => quizSuiteReady);
      await expect(page.locator("#playerDashboardHome")).toContainText("New Power Practice");
      await expect(page.locator(".player-home-refresh")).toHaveCount(0);
    });
  });
});
