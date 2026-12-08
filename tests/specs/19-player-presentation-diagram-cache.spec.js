// @ts-check
const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse } = require("./helpers");

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9L+54AAAAASUVORK5CYII=",
  "base64",
);

test.describe("Player Presentation diagram cache", () => {
  test("uses the cached canonical diagram when a published file request temporarily fails", async ({ page }) => {
    const mediaId = "play:player-presentation-cache-regression";
    const imageRequests = [];

    // Start as coach so the production image runtime has not opened the
    // player cache yet. Chromium's test profile occasionally rejects Blob
    // writes to native IndexedDB (the existing player spec handles the same
    // test-environment limitation). The small in-memory player-only facade
    // below lets the real cache/readiness code run unchanged.
    await login(page, { role: "coach", username: "coach" });
    await page.waitForFunction(() =>
      Boolean(
        window.playImages &&
        typeof window.playImages.ready === "function" &&
        typeof window.openPlayPresentation === "function" &&
        window.getCurrentAuthUser?.()?.role === "coach",
      ),
    );

    await page.route("**/images/**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.get("sig") !== mediaId) {
        await route.continue();
        return;
      }
      imageRequests.push(`${requestUrl.pathname}?${requestUrl.searchParams}`);
      if (requestUrl.pathname === "/images/manifest") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            published: true,
            size: 68,
            contentType: "image/png",
            version: "published-v1",
          }),
        });
        return;
      }
      if (requestUrl.pathname === "/images/file") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, error: "Temporarily unavailable" }),
        });
        return;
      }
      await route.continue();
    });

    await page.evaluate(async ({ mediaId: canonicalMediaId }) => {
      const nativeIndexedDb = window.indexedDB;
      const entries = new Map();
      const success = (value) => {
        const request = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          request.result = value;
          request.onsuccess?.({ target: request });
        });
        return request;
      };
      const store = {
        put(value, key) {
          entries.set(String(key), value);
          return success(true);
        },
        get(key) { return success(entries.get(String(key)) || null); },
        delete(key) {
          entries.delete(String(key));
          return success(true);
        },
        clear() {
          entries.clear();
          return success(true);
        },
        getAllKeys() { return success([...entries.keys()]); },
      };
      const playerDatabase = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => store,
        transaction: () => ({ objectStore: () => store }),
      };
      const indexedDbFacade = Object.create(nativeIndexedDb);
      indexedDbFacade.open = function open(name, version) {
        if (name !== "bcoffense-player-images") {
          return nativeIndexedDb.open.call(nativeIndexedDb, name, version);
        }
        const request = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
        queueMicrotask(() => {
          request.result = playerDatabase;
          request.onsuccess?.({ target: request });
        });
        return request;
      };
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        value: indexedDbFacade,
      });
      const playerUser = { username: "player", role: "player", label: "Player" };
      window.getCurrentAuthUser = () => playerUser;
      window.whenAuthReady = () => Promise.resolve(playerUser);
      const cachedBlob = await fetch("/icons/icon-192.png").then((response) => response.blob());
      const play = {
        id: "player-presentation-cache-source",
        mediaId: canonicalMediaId,
        type: "Run",
        personnel: "11",
        formation: "Trips",
        play: "Cached Diagram Regression",
        respQ: "Secure the edge.",
      };
      await window.playImages.ready();
      await window.playImages.set(
        canonicalMediaId,
        cachedBlob,
        { emit: false },
      );
      window.openPlayPresentation([{ play, sourceIndex: 0 }], 0, "script");
    }, { mediaId });

    const presentation = page.locator("#playPresentationOverlay");
    await expect(presentation).toBeVisible();
    await expect(presentation.locator("#playPresentationDiagramStatus")).toContainText("Diagram ready");
    await expect(presentation.locator(".pp-diagram-canvas")).toBeVisible();
    await expect(presentation).not.toContainText(/connection is stable/i);
    const encodedMediaId = encodeURIComponent(mediaId);
    expect(imageRequests).toEqual(expect.arrayContaining([
      `/images/manifest?sig=${encodedMediaId}`,
      `/images/file?sig=${encodedMediaId}`,
    ]));
  });

  test("renders an authenticated download when the player IndexedDB cache write is rejected", async ({ page }) => {
    const mediaId = "play:player-presentation-private-idb-regression";
    const imageRequests = [];

    await login(page, { role: "coach", username: "coach" });
    await page.waitForFunction(() =>
      Boolean(
        window.playImages &&
        typeof window.openPlayPresentation === "function" &&
        window.getCurrentAuthUser?.()?.role === "coach",
      ),
    );

    await page.route("**/images/**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.get("sig") !== mediaId) {
        await route.continue();
        return;
      }
      imageRequests.push(`${requestUrl.pathname}?${requestUrl.searchParams}`);
      if (requestUrl.pathname === "/images/manifest") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            published: true,
            available: true,
            size: ONE_PIXEL_PNG.byteLength,
            contentType: "image/png",
            version: "published-v1",
          }),
        });
        return;
      }
      if (requestUrl.pathname === "/images/file") {
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: ONE_PIXEL_PNG,
        });
        return;
      }
      await route.continue();
    });

    await page.evaluate(({ canonicalMediaId }) => {
      const nativeIndexedDb = window.indexedDB;
      const failedRequest = () => {
        const request = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          request.error = new DOMException("Quota exceeded", "QuotaExceededError");
          request.onerror?.({ target: request });
        });
        return request;
      };
      const playerDatabase = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => null,
        transaction: () => ({
          objectStore: () => ({
            put: failedRequest,
            get: failedRequest,
            delete: failedRequest,
            clear: failedRequest,
            getAllKeys: failedRequest,
          }),
        }),
      };
      const indexedDbFacade = Object.create(nativeIndexedDb);
      indexedDbFacade.open = function open(name, version) {
        if (name !== "bcoffense-player-images") {
          return nativeIndexedDb.open.call(nativeIndexedDb, name, version);
        }
        const request = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
        queueMicrotask(() => {
          request.result = playerDatabase;
          request.onsuccess?.({ target: request });
        });
        return request;
      };
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        value: indexedDbFacade,
      });
      const playerUser = { username: "player", role: "player", label: "Player" };
      window.getCurrentAuthUser = () => playerUser;
      window.whenAuthReady = () => Promise.resolve(playerUser);
      window.playImages.clearRemoteManifestCache?.();
      window.openPlayPresentation([{
        play: {
          id: "player-presentation-private-idb-source",
          mediaId: canonicalMediaId,
          type: "Run",
          personnel: "11",
          formation: "Trips",
          play: "Private Cache Diagram Regression",
          respQ: "Secure the edge.",
        },
        sourceIndex: 0,
      }], 0, "script");
    }, { canonicalMediaId: mediaId });

    const presentation = page.locator("#playPresentationOverlay");
    await expect(presentation).toBeVisible();
    await expect(presentation.locator("#playPresentationDiagramStatus")).toContainText("Diagram ready");
    await expect(presentation.locator(".pp-diagram-canvas, .pp-diagram-image")).toBeVisible();
    await expect(presentation).not.toContainText(/connection is stable/i);
    await expect.poll(() => page.evaluate((canonicalMediaId) =>
      String(window.playImages.urlFor(canonicalMediaId) || "").startsWith("blob:"), mediaId,
    )).toBe(true);
    const encodedMediaId = encodeURIComponent(mediaId);
    expect(imageRequests).toEqual(expect.arrayContaining([
      `/images/manifest?sig=${encodedMediaId}`,
      `/images/file?sig=${encodedMediaId}`,
    ]));
  });

  test("shows a player-friendly unavailable state when the published manifest has no R2 binary", async ({ page }) => {
    const mediaId = "play:player-presentation-missing-r2-regression";
    const imageRequests = [];

    await login(page, { role: "coach", username: "coach" });
    await page.waitForFunction(() => Boolean(window.playImages && window.openPlayPresentation));
    await page.route("**/images/**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.get("sig") !== mediaId) {
        await route.continue();
        return;
      }
      imageRequests.push(`${requestUrl.pathname}?${requestUrl.searchParams}`);
      if (requestUrl.pathname === "/images/manifest") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            published: true,
            available: false,
            size: ONE_PIXEL_PNG.byteLength,
            contentType: "image/png",
            version: "published-missing-r2-v1",
          }),
        });
        return;
      }
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, error: "Diagram binary is unavailable." }),
      });
    });

    await page.evaluate((canonicalMediaId) => {
      const playerUser = { username: "player", role: "player", label: "Player" };
      window.getCurrentAuthUser = () => playerUser;
      window.whenAuthReady = () => Promise.resolve(playerUser);
      window.playImages.clearRemoteManifestCache?.();
      window.openPlayPresentation([{
        play: {
          id: "player-presentation-missing-r2-source",
          mediaId: canonicalMediaId,
          type: "Run",
          personnel: "11",
          formation: "Trips",
          play: "Missing R2 Diagram Regression",
          respQ: "Secure the edge.",
        },
        sourceIndex: 0,
      }], 0, "script");
    }, mediaId);

    const presentation = page.locator("#playPresentationOverlay");
    await expect(presentation).toBeVisible();
    await expect(presentation.locator("#playPresentationDiagramStatus")).toContainText("Diagram unavailable");
    await expect(presentation).toContainText(/not available right now/i);
    await expect(presentation).not.toContainText(/restore/i);
    await expect(presentation).not.toContainText(/connection is stable/i);
    const coachRecoveryCopy = await page.evaluate(() => {
      window.getCurrentAuthUser = () => ({ username: "coach", role: "coach", label: "Coach" });
      return getPlayPresentationDiagramStatusCopy("unavailable");
    });
    expect(coachRecoveryCopy.label).toBe("Diagram needs restore");
    expect(coachRecoveryCopy.message).toMatch(/cloud file needs to be restored by a coach/i);
    const encodedMediaId = encodeURIComponent(mediaId);
    expect(imageRequests).toEqual([`/images/manifest?sig=${encodedMediaId}`]);
  });

  test("uses a calm type-aware empty card for no diagram and keeps a dangling cloud file distinct", async ({ page }) => {
    const noDiagramMediaId = "play:player-card-no-diagram";
    const unavailableMediaId = "play:player-card-unavailable-diagram";
    const manifests = {
      [noDiagramMediaId]: { ok: true, published: false },
      [unavailableMediaId]: {
        ok: true,
        published: true,
        available: false,
        version: "published-missing-r2-v1",
      },
    };

    await login(page, { role: "player", username: "player" });
    await page.route("**/images/**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.pathname === "/images/batch-manifest") {
        const requestBody = JSON.parse(route.request().postData() || "{}");
        const requested = Array.isArray(requestBody.sigs) ? requestBody.sigs : [];
        const batch = Object.fromEntries(requested.map((sig) => [
          sig,
          { sig, ...(manifests[sig] || { ok: true, published: false }) },
        ]));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, manifests: batch }),
        });
        return;
      }
      if (requestUrl.pathname === "/images/manifest") {
        const sig = requestUrl.searchParams.get("sig") || "";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ sig, ...(manifests[sig] || { ok: true, published: false }) }),
        });
        return;
      }
      await route.continue();
    });

    await goToTab(page, "playbook");
    await page.evaluate((fixture) => {
      plays = fixture.map((play) => ({ ...play }));
      filteredPlays = plays.slice();
      currentPage = 0;
      window.playImages.clearRemoteManifestCache?.();
      if (typeof invalidateFilterCache === "function") invalidateFilterCache();
      if (typeof populateFilters === "function") populateFilters();
      if (typeof renderPlaybook === "function") renderPlaybook();
    }, [
      {
        id: "player-card-no-diagram-source",
        mediaId: noDiagramMediaId,
        type: "Run",
        back: "Black",
        personnel: "11",
        formation: "Trips",
        play: "No Diagram Run",
      },
      {
        id: "player-card-unavailable-source",
        mediaId: unavailableMediaId,
        type: "Pass",
        back: "Blue",
        personnel: "10",
        formation: "Doubles",
        play: "Unavailable Diagram Pass",
      },
    ]);

    const noDiagramCard = page.locator(".pb-card", { hasText: "No Diagram Run" });
    const noDiagramMedia = noDiagramCard.locator(".pb-card-media");
    await expect(noDiagramMedia).toHaveAttribute("data-pb-diagram-state", "unpublished");
    await expect(noDiagramMedia).toHaveClass(/pb-card-media--empty/);
    await expect(noDiagramMedia.locator(".pb-card-media__empty-icon use")).toHaveAttribute("href", /#ball-american-football$/);
    await expect(noDiagramMedia).toContainText("Run · Black");
    await expect(noDiagramMedia).toContainText("No diagram yet");
    await expect(noDiagramCard.locator("[data-pb-diagram-badge]")).toHaveText("No diagram");

    const unavailableCard = page.locator(".pb-card", { hasText: "Unavailable Diagram Pass" });
    const unavailableMedia = unavailableCard.locator(".pb-card-media");
    await expect(unavailableMedia).toHaveAttribute("data-pb-diagram-state", "unavailable");
    await expect(unavailableMedia).toHaveClass(/pb-card-media--unavailable/);
    await expect(unavailableMedia).toContainText("Diagram unavailable");
    await expect(unavailableCard.locator("[data-pb-diagram-badge]")).toHaveText("Diagram unavailable");
    await expect(unavailableCard).not.toContainText(/restore/i);
  });

  test("a terminal diagram upload failure does not stall later queued diagrams", async ({ page, browserName }) => {
    // Simulated WebKit cannot store fixture Blobs in IndexedDB (same limit as specs 32 and season-media-outbox).
    test.skip(browserName === "webkit" && process.env.BCOFFENSE_E2E_LOCAL === "1", "Playwright WebKit cannot persist the Blob in this environment.");
    const putTargets = [];
    await login(page, { role: "admin", username: "admin", password: "password" });
    await page.waitForFunction(() => Boolean(window.playImages && window.mediaUploadOutbox));
    await dismissFirstUse(page);

    await page.route("**/images/file**", async (route) => {
      if (route.request().method() !== "PUT") {
        await route.continue();
        return;
      }
      putTargets.push(route.request().url());
      if (putTargets.length === 1) {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, code: "version-conflict", error: "Stale version." }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, published: true, version: 1, size: 68, contentType: "image/png" }),
      });
    });

    const jobIds = await page.evaluate(async () => {
      const user = window.getCurrentAuthUser();
      window.getCurrentAuthUser = () => ({ ...user, teamId: "queue-team" });
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        ...settings,
        workspaceTeamId: "queue-team",
        workspaceSeasonOrigin: { teamId: "queue-team", seasonId: null },
      }, { skipCloudAutoPush: true });
      const ids = [];
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
      for (const target of ["play:first-diagram", "play:second-diagram"]) {
        const job = await window.mediaUploadOutbox.enqueue({
          kind: "diagram", target, blob: new Blob([bytes], { type: "image/png" }),
          originEvidence: { teamId: "queue-team", seasonId: null },
        });
        ids.push(job.id);
      }
      return ids;
    });

    await page.evaluate(() => window.playImages.flushQueuedDiagramUploads());

    expect(putTargets).toHaveLength(2);
    const states = await page.evaluate(async (ids) => {
      const out = [];
      for (const id of ids) out.push((await window.mediaUploadOutbox.get(id)).state);
      return out;
    }, jobIds);
    expect(states[0]).toBe("blocked");
    expect(states[1]).not.toBe("blocked");
  });

  test("a publish that lands mid-upload retries instead of holding the queue", async ({ page, browserName }) => {
    test.skip(browserName === "webkit" && process.env.BCOFFENSE_E2E_LOCAL === "1", "Playwright WebKit cannot persist the Blob in this environment.");
    const puts = [];
    await login(page, { role: "admin", username: "admin", password: "password" });
    await page.waitForFunction(() => Boolean(window.playImages && window.mediaUploadOutbox));
    await dismissFirstUse(page);

    await page.route("**/images/file**", async (route) => {
      if (route.request().method() !== "PUT") {
        await route.continue();
        return;
      }
      puts.push(new URL(route.request().url()).searchParams.get("sig"));
      // The first try of every file races a team publish.
      const attemptsForFile = puts.filter((sig) => sig === puts.at(-1)).length;
      if (attemptsForFile === 1) {
        await route.fulfill({
          status: 409, contentType: "application/json",
          body: JSON.stringify({ ok: false, code: "BC_MEDIA_WORKSPACE_ADVANCED", error: "The team workspace was just updated." }),
        });
        return;
      }
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ ok: true, published: true, version: "v1", size: 68, contentType: "image/png" }),
      });
    });

    const jobIds = await page.evaluate(async () => {
      const user = window.getCurrentAuthUser();
      window.getCurrentAuthUser = () => ({ ...user, teamId: "queue-team" });
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        ...settings,
        workspaceTeamId: "queue-team",
        workspaceSeasonOrigin: { teamId: "queue-team", seasonId: null },
      }, { skipCloudAutoPush: true });
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
      const ids = [];
      for (const target of ["play:race-a", "play:race-b", "play:race-c"]) {
        const job = await window.mediaUploadOutbox.enqueue({
          kind: "diagram", target, blob: new Blob([bytes], { type: "image/png" }),
          originEvidence: { teamId: "queue-team", seasonId: null },
        });
        ids.push(job.id);
      }
      return ids;
    });

    await page.evaluate(() => window.playImages.flushQueuedDiagramUploads());

    const states = await page.evaluate(async (ids) => {
      const out = [];
      for (const id of ids) out.push((await window.mediaUploadOutbox.get(id)).state);
      return out;
    }, jobIds);
    expect(states).toEqual(["completed", "completed", "completed"]);
    expect(puts).toHaveLength(6);
  });

  test("overlapping queue triggers send each file once", async ({ page, browserName }) => {
    test.skip(browserName === "webkit" && process.env.BCOFFENSE_E2E_LOCAL === "1", "Playwright WebKit cannot persist the Blob in this environment.");
    const puts = [];
    await login(page, { role: "admin", username: "admin", password: "password" });
    await page.waitForFunction(() => Boolean(window.playImages && window.mediaUploadOutbox));
    await dismissFirstUse(page);
    await page.route("**/images/file**", async (route) => {
      if (route.request().method() !== "PUT") {
        await route.continue();
        return;
      }
      puts.push(new URL(route.request().url()).searchParams.get("sig"));
      await route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ ok: true, published: true, version: "v1", size: 68, contentType: "image/png" }),
      });
    });
    const jobId = await page.evaluate(async () => {
      const user = window.getCurrentAuthUser();
      window.getCurrentAuthUser = () => ({ ...user, teamId: "queue-team" });
      const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        ...settings,
        workspaceTeamId: "queue-team",
        workspaceSeasonOrigin: { teamId: "queue-team", seasonId: null },
      }, { skipCloudAutoPush: true });
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
      const job = await window.mediaUploadOutbox.enqueue({
        kind: "diagram", target: "play:once", blob: new Blob([bytes], { type: "image/png" }),
        originEvidence: { teamId: "queue-team", seasonId: null },
      });
      await Promise.all([
        window.playImages.flushQueuedDiagramUploads(),
        window.playImages.flushQueuedDiagramUploads(),
        window.mediaUploadOutbox.retryDueMediaUploads(),
      ]);
      return job.id;
    });
    await expect.poll(() => page.evaluate(async (id) => (await window.mediaUploadOutbox.get(id)).state, jobId)).toBe("completed");
    await page.waitForTimeout(500);
    expect(puts).toEqual(["play:once"]);
  });
});
