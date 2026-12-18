const { test, expect } = require("@playwright/test");

test.beforeEach(async ({ page }) => {
  await page.goto("/offline.html");
  await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
  await page.addScriptTag({ url: "/js/media-upload-outbox.js" });
  await page.evaluate(() => {
    window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async () => ({
      teamId: window.getCurrentAuthUser?.()?.teamId || "test-team",
      check: async () => {},
    });
  });
});

for (const operation of ["retry", "cleanup", "enqueue", "mark-retry", "complete", "remove"]) {
  for (const timing of ["exclusive", "lock-loss"]) {
    test(`outbox ${operation} respects the local gate: ${timing}`, async ({ page, context, browserName }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
      await page.evaluate(async (action) => {
        window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
        window.fetch = async () => new Response("{}");
        const job = await mediaUploadOutbox.enqueue({
          kind: "clip", target: "gate-test", originEvidence: { teamId: "team", seasonId: null },
          blob: new Blob(["original"]),
        });
        window.jobId = job.id;
        window.jobGeneration = job.generation;
        if (action === "retry") {
          await mediaUploadOutbox.markRetry(job.id, "offline", { generation: job.generation });
        } else if (action === "cleanup") {
          await mediaUploadOutbox.markComplete(job.id, {}, { generation: job.generation });
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open("bcoffense-media-upload-outbox");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction("jobs", "readwrite");
            const store = tx.objectStore("jobs");
            const request = store.get(job.id);
            request.onsuccess = () => store.put({ ...request.result, completedAt: "2000-01-01T00:00:00.000Z" });
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
          });
          db.close();
        }
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.runOutboxAction = () => {
          if (action === "retry") return mediaUploadOutbox.retryNow();
          if (action === "cleanup") return mediaUploadOutbox.clearExpiredCompleted();
          if (action === "enqueue") return mediaUploadOutbox.enqueue({
            kind: "clip", target: "new-job", blob: new Blob(["new"]),
          });
          if (action === "mark-retry") return mediaUploadOutbox.markRetry(window.jobId, "offline", { generation: window.jobGeneration });
          if (action === "complete") return mediaUploadOutbox.markComplete(window.jobId, {}, { generation: window.jobGeneration });
          return mediaUploadOutbox.remove(window.jobId, { generation: window.jobGeneration });
        };
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      }, operation);

      let other;
      if (timing === "exclusive") {
        await page.evaluate(() => {
          window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
            window.protectedStarted = true;
            await new Promise((resolve) => { window.releaseProtected = resolve; });
          });
        });
        await page.waitForFunction(() => window.protectedStarted);
        expect(await page.evaluate(() => runOutboxAction().then(() => "unexpected", (error) => error.code)))
          .toBe("BC_TAB_LOCK_BUSY");
      } else {
        other = await context.newPage();
        await other.goto("/offline.html");
        await other.evaluate(async () => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open("bcoffense-media-upload-outbox");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const tx = db.transaction("jobs", "readwrite");
          const store = tx.objectStore("jobs");
          window.releaseDbHold = false;
          const keepAlive = () => {
            const request = store.get("hold");
            request.onsuccess = () => { if (!window.releaseDbHold) keepAlive(); };
          };
          keepAlive();
          window.dbHoldDone = new Promise((resolve) => { tx.oncomplete = () => { db.close(); resolve(); }; });
        });
        await page.evaluate(() => {
          window.actionResult = runOutboxAction().then(() => "unexpected", (error) => error.code);
        });
        expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
          .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
        await other.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.lost);
        await other.evaluate(async () => { window.releaseDbHold = true; await window.dbHoldDone; });
        expect(await page.evaluate(() => window.actionResult)).toBe("BC_TAB_LOCK_LOST");
      }
      const state = await page.evaluate(async () => {
        const job = await mediaUploadOutbox.get(window.jobId, { includeBlob: true });
        return { state: job?.state, attempts: job?.attempts, bytes: job?.blob && await job.blob.text(),
          count: (await mediaUploadOutbox.list()).length };
      });
      expect(state).toEqual(operation === "cleanup"
        ? { state: "completed", attempts: 0, bytes: null, count: 1 }
        : { state: "queued", attempts: operation === "retry" ? 1 : 0, bytes: "original", count: 1 });
      if (timing === "exclusive") {
        await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
        await page.evaluate(() => runOutboxAction());
        const after = await page.evaluate(() => mediaUploadOutbox.get(window.jobId));
        if (operation === "retry") expect(after.attempts).toBe(0);
        else if (operation === "cleanup" || operation === "remove") expect(after).toBeNull();
        else if (operation === "complete") expect(after.state).toBe("completed");
        else if (operation === "mark-retry") expect(after.attempts).toBe(1);
        else expect(await page.evaluate(async () => (await mediaUploadOutbox.list()).length)).toBe(2);
      }
      if (other) await other.close();
    });
  }
}

test("retry does not unblock a job blocked after its initial snapshot", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  const result = await page.evaluate(async () => {
    const job = await mediaUploadOutbox.enqueue({ kind: "clip", target: "race", blob: new Blob(["original"]) });
    const originalGetAll = IDBObjectStore.prototype.getAll;
    let injected = false;
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = originalGetAll.apply(this, args);
      if (!injected) {
        injected = true;
        request.addEventListener("success", () => {
          window.blockingJob = mediaUploadOutbox.markRetry(job.id, "Needs review", {
            generation: job.generation, terminal: true,
          });
        });
      }
      return request;
    };
    try {
      const retried = await mediaUploadOutbox.retryNow();
      await window.blockingJob;
      const current = await mediaUploadOutbox.get(job.id, { includeBlob: true });
      return { retried: retried.length, state: current.state, bytes: await current.blob.text() };
    } finally {
      IDBObjectStore.prototype.getAll = originalGetAll;
    }
  });
  expect(result).toEqual({ retried: 0, state: "blocked", bytes: "original" });
});

test("startup cleanup deferred by a protected operation resumes afterward", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  await page.evaluate(async () => {
    const job = await mediaUploadOutbox.enqueue({ kind: "clip", target: "expired", blob: new Blob(["original"]) });
    await mediaUploadOutbox.markComplete(job.id, {}, { generation: job.generation });
    window.jobId = job.id;
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("bcoffense-media-upload-outbox");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction("jobs", "readwrite");
      const store = tx.objectStore("jobs");
      const request = store.get(job.id);
      request.onsuccess = () => store.put({ ...request.result, completedAt: "2000-01-01T00:00:00.000Z" });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    await workspaceTabCoordinator.startWorkspaceTabLease();
    window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
      window.protectedStarted = true;
      await new Promise((resolve) => { window.releaseProtected = resolve; });
    });
  });
  await page.waitForFunction(() => window.protectedStarted);
  await page.evaluate(() => window.dispatchEvent(new Event("DOMContentLoaded")));
  expect(await page.evaluate(async () => (await mediaUploadOutbox.get(window.jobId)).state)).toBe("completed");
  await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
  await expect.poll(() => page.evaluate(() => mediaUploadOutbox.get(window.jobId))).toBeNull();
});

for (const kind of ["diagram", "clip"]) {
  for (const timing of ["in-flight", "deferred", "before-send", "lock-loss", "network-error"]) {
    test(`queued ${kind} retry coordinates with a local protected operation: ${timing}`, async ({ page, context, browserName }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
      await page.evaluate((testTiming) => {
        const data = { cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } } };
        window.appStartup = { queueTask: () => {} };
        window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips", CLOUD_SYNC_SETTINGS: "cloud" };
        window.storageManager = {
          get: (key, fallback) => data[key] || fallback,
          set: (key, value) => { data[key] = value; },
        };
        window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
        window.canEditUser = () => true;
        window.mediaUploadOutbox.checkLocalRetryOrigin = async () => ({ ok: true });
        window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async () => {
          if (testTiming === "before-send") {
            await new Promise((resolve) => { window.finishPreflight = resolve; });
          }
          return { teamId: "team", check: async () => {} };
        };
        window.mediaStatuses = [];
        window.recordPlayerPublishStatus = (...args) => window.mediaStatuses.push(args);
        window.uploadCount = 0;
        window.fetch = async (url, opts = {}) => {
          if ((String(url).startsWith("/images/file") && opts.method === "PUT") ||
              (String(url).startsWith("/clips/manifest") && opts.method === "POST")) {
            window.uploadCount++;
            return new Promise((resolve, reject) => {
              window.finishUpload = () => {
                if (testTiming === "network-error") {
                  reject(new TypeError("Network unavailable"));
                } else {
                  resolve(new Response(JSON.stringify({
                    ok: true, published: true, version: "v1", clip: { id: "clip" },
                  }), { headers: { "Content-Type": "application/json" } }));
                }
              };
            });
          }
          return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
        };
      }, timing);
      await page.addScriptTag({ url: kind === "diagram" ? "/js/play-images.js" : "/js/play-clips.js" });
      await page.evaluate(async (mediaKind) => {
        await workspaceTabCoordinator.startWorkspaceTabLease();
        const job = await mediaUploadOutbox.enqueue({
          kind: mediaKind, target: "play:queued", originEvidence: { teamId: "team", seasonId: null },
          blob: new Blob(["original"], { type: mediaKind === "diagram" ? "image/png" : "video/mp4" }),
        });
        window.jobId = job.id;
        window.flushMedia = () => mediaKind === "diagram"
          ? playImages.flushQueuedDiagramUploads() : playClips.flushQueuedClipUploads();
        window.tabLockLost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
      }, kind);
      if (timing === "deferred") {
        await page.evaluate(() => {
          window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
            window.protectedStarted = true;
            await new Promise((resolve) => { window.releaseProtected = resolve; });
          });
        });
        await page.waitForFunction(() => window.protectedStarted);
        expect(await page.evaluate(() => window.flushMedia().then(() => "unexpected", (error) => error.code)))
          .toBe("BC_TAB_LOCK_BUSY");
        const held = await page.evaluate(async () => {
          const job = await mediaUploadOutbox.get(window.jobId, { includeBlob: true });
          return { state: job.state, bytes: await job.blob.text(), uploads: window.uploadCount };
        });
        expect(held).toEqual({ state: "queued", bytes: "original", uploads: 0 });
        await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
      } else {
        await page.evaluate(() => {
          window.flushResult = window.flushMedia().then(
            (result) => (window.flushOutcome = { result }),
            (error) => (window.flushOutcome = { error: error.code, message: error.message }),
          );
        });
      }
      if (timing === "before-send") {
        await page.waitForFunction(() => typeof window.finishPreflight === "function");
      } else {
        await page.waitForFunction(() => typeof window.finishUpload === "function" || window.flushOutcome);
        expect(await page.evaluate(async () => window.flushOutcome
          ? { ...window.flushOutcome, job: await mediaUploadOutbox.get(window.jobId) } : null)).toBeNull();
      }
      if (timing === "in-flight") {
        expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => "unexpected")
          .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
      }
      let other;
      if (timing === "lock-loss" || timing === "before-send") {
        other = await context.newPage();
        await other.goto("/offline.html");
        await other.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.tabLockLost);
      }
      await page.evaluate((testTiming) => {
        if (testTiming === "before-send") window.finishPreflight();
        else window.finishUpload();
      }, timing);
      if (timing !== "deferred") {
        const outcome = await page.evaluate(() => window.flushResult);
        if (timing === "lock-loss" || timing === "before-send") expect(outcome.error).toBe("BC_TAB_LOCK_LOST");
        else expect(outcome.result.pushed).toBe(timing === "network-error" ? 0 : 1);
      } else {
        await expect.poll(() => page.evaluate(async () => (await mediaUploadOutbox.get(window.jobId)).state)).toBe("completed");
      }
      const state = await page.evaluate(async () => {
        const job = await mediaUploadOutbox.get(window.jobId, { includeBlob: true });
        return { state: job.state, bytes: job.blob && await job.blob.text(), attempts: job.attempts,
          uploads: window.uploadCount, statuses: window.mediaStatuses.length };
      });
      if (timing === "lock-loss" || timing === "before-send") {
        expect(state).toEqual({ state: "queued", bytes: "original", attempts: 0, uploads: timing === "before-send" ? 0 : 1, statuses: 0 });
      } else if (timing === "network-error") {
        expect(state).toEqual({ state: "queued", bytes: "original", attempts: 1, uploads: 1, statuses: 0 });
      } else {
        expect(state.state).toBe("completed");
        expect(state.uploads).toBe(1);
      }
      if (other) await other.close();
    });
  }
}

for (const action of ["diagram-upload", "diagram-delete", "clip-prepared", "clip-upload", "clip-delete", "diagram-bulk"]) {
  for (const timing of ["exclusive", "before-send", "in-flight"]) {
    test(`direct ${action} respects the local gate: ${timing}`, async ({ page, context, browserName }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      test.skip(action === "diagram-bulk" && browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
      await page.evaluate((testTiming) => {
        const values = { cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } } };
        window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips", CLOUD_SYNC_SETTINGS: "cloud" };
        window.storageManager = {
          get: (key, fallback) => values[key] || fallback,
          set: (key, value) => { values[key] = value; return true; },
        };
        window.appStartup = { queueTask: () => {} };
        window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
        window.canEditUser = () => true;
        window.playSignature = () => "call";
        window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async () => {
          if (testTiming === "before-send") {
            await new Promise((resolve) => { window.finishMediaGuard = resolve; });
          }
          return { teamId: "team", check: async () => {} };
        };
        window.mediaWrites = 0;
        window.mediaStatuses = [];
        window.recordPlayerPublishStatus = (...args) => window.mediaStatuses.push(args);
        window.fetch = async (url, opts = {}) => {
          if (["PUT", "POST", "DELETE"].includes(opts.method) && !String(url).startsWith("/media/receipts")) {
            window.mediaWrites++;
            return new Promise((resolve) => {
              window.finishMediaWrite = () => resolve(new Response(JSON.stringify({
                ok: true, published: opts.method !== "DELETE", version: "v1", clip: { id: "c1" }, clips: [],
              }), { headers: { "Content-Type": "application/json" } }));
            });
          }
          return new Response(JSON.stringify({ ok: true, published: true, version: "v1", clips: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        };
      }, timing);
      await page.addScriptTag({ url: "/js/play-images.js" });
      await page.addScriptTag({ url: "/js/play-clips.js" });
      await page.evaluate(async (operation) => {
        const play = { id: "play", mediaId: "play" };
        const blob = new Blob(["original"], { type: operation.startsWith("diagram") ? "image/png" : "video/mp4" });
        if (operation === "diagram-bulk") await playImages.set("play", blob);
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.runDirectMedia = () => {
          if (operation === "diagram-upload") return playImages.pushRemote(play, blob);
          if (operation === "diagram-delete") return playImages.deleteRemote(play);
          if (operation === "diagram-bulk") return playImages.syncToRemote([play], { keys: ["play"] });
          if (operation === "clip-prepared") return playClips.uploadPreparedForSig("play", blob, "clip");
          if (operation === "clip-upload") return playClips.uploadPreparedWithRetryForSig("play", blob, "clip");
          return playClips.removeForSig("play", "c1");
        };
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      }, action);
      if (timing === "exclusive") {
        await page.evaluate(() => {
          window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
            window.protectedStarted = true;
            await new Promise((resolve) => { window.releaseProtected = resolve; });
          });
        });
        await page.waitForFunction(() => window.protectedStarted);
        expect(await page.evaluate(() => runDirectMedia().then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_LOCK_BUSY");
        expect(await page.evaluate(() => window.mediaWrites)).toBe(0);
        await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
        return;
      }
      await page.evaluate(() => {
        window.mediaResult = runDirectMedia().then(() => "unexpected", (error) => error.code);
      });
      if (timing === "before-send") {
        await page.waitForFunction(() => typeof window.finishMediaGuard === "function");
      } else {
        await page.waitForFunction(() => typeof window.finishMediaWrite === "function");
        expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
          .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
      }
      const sibling = await context.newPage();
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
      await page.evaluate((testTiming) => {
        if (testTiming === "before-send") window.finishMediaGuard();
        else window.finishMediaWrite();
      }, timing);
      expect(await page.evaluate(() => window.mediaResult)).toBe("BC_TAB_LOCK_LOST");
      expect(await page.evaluate(() => ({ writes: window.mediaWrites, statuses: window.mediaStatuses.length })))
        .toEqual({ writes: timing === "before-send" ? 0 : 1, statuses: 0 });
      await sibling.close();
    });
  }
}

test("bulk diagram sync waits for all in-flight requests after observed lock loss", async ({ page, context, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  await page.evaluate(() => {
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagrams" };
    window.storageManager = { get: (_key, fallback) => fallback, set: () => true };
    window.playSignature = () => "call";
    window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async () => ({ teamId: "team", check: async () => {} });
    window.pendingUploads = [];
    window.fetch = async (url, opts = {}) => {
      if (opts.method === "PUT" && String(url).startsWith("/images/file")) {
        return new Promise((resolve) => window.pendingUploads.push(() => resolve(new Response(JSON.stringify({
          ok: true, published: true, version: "v1",
        }), { headers: { "Content-Type": "application/json" } }))));
      }
      return new Response("{}");
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(async () => {
    await playImages.set("one", new Blob(["one"], { type: "image/png" }));
    await playImages.set("two", new Blob(["two"], { type: "image/png" }));
    await workspaceTabCoordinator.startWorkspaceTabLease();
    window.lost = false;
    document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
    window.syncSettled = false;
    window.syncResult = playImages.syncToRemote(
      [{ mediaId: "one" }, { mediaId: "two" }], { keys: ["one", "two"] },
    ).then(() => "unexpected", (error) => error.code).finally(() => { window.syncSettled = true; });
  });
  await page.waitForFunction(() => window.pendingUploads.length === 2);
  const sibling = await context.newPage();
  await sibling.goto("/offline.html");
  await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
  await page.waitForFunction(() => window.lost);
  await page.evaluate(() => window.pendingUploads[0]());
  expect(await page.evaluate(() => window.syncSettled)).toBe(false);
  await page.evaluate(() => window.pendingUploads[1]());
  expect(await page.evaluate(() => window.syncResult)).toBe("BC_TAB_LOCK_LOST");
  const bytes = await page.evaluate(async () => [
    await (await playImages.get("one")).text(), await (await playImages.get("two")).text(),
  ]);
  expect(bytes).toEqual(["one", "two"]);
  await sibling.close();
});

for (const action of ["diagram-upload", "diagram-delete", "clip-upload", "clip-delete", "signal-upload", "signal-delete"]) {
  for (const timing of ["before", "during", "response-body", "network-error", "unreadable", "clear"]) {
    test(`direct ${action} handles ${timing} review journal state`, async ({ page, context }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      const team = `media-hold-${crypto.randomUUID()}`;
      await page.addScriptTag({ url: "/js/utils.js" });
      await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await page.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(({ teamId, timing }) => {
        window.getCurrentAuthUser = () => ({ teamId, role: "coach", username: "test-coach" });
        window.canEditUser = () => true;
        window.appStartup = { queueTask: () => {} };
        storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
          workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: null },
        });
        window.mediaWrites = [];
        window.mediaStatuses = [];
        window.recordPlayerPublishStatus = (...args) => window.mediaStatuses.push(args);
        window.fetch = async (url, opts = {}) => {
          const method = opts.method || "GET";
          if (method === "PUT" || method === "POST" || method === "DELETE") {
            if (!String(url).startsWith("/media/receipts")) {
              window.mediaWrites.push({ method, team: opts.headers["X-BC-Expected-Team"] });
              return new Promise((resolve, reject) => {
                const payload = {
                  ok: true, published: method !== "DELETE", version: "v1",
                  clip: { id: "c1" }, clips: [],
                };
                window.finishMediaWrite = () => {
                  if (timing === "network-error") return reject(new TypeError("fetch failed"));
                  resolve(timing === "response-body"
                    ? { ok: true, status: 200, json: () => new Promise((finish) => {
                      window.finishMediaBody = () => finish(payload);
                    }) }
                    : new Response(JSON.stringify(payload), { headers: { "Content-Type": "application/json" } }));
                };
              });
            }
          }
          return new Response(JSON.stringify({ ok: true, published: true, version: "v1" }), {
            headers: { "Content-Type": "application/json" },
          });
        };
      }, { teamId: team, timing });
      await page.addScriptTag({ url: "/js/cloud-sync.js" });
      await page.addScriptTag({ url: "/js/play-images.js" });
      await page.addScriptTag({ url: "/js/play-clips.js" });
      const sibling = await context.newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.addScriptTag({ url: "/js/utils.js" });
        await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await sibling.addScriptTag({ url: "/js/storage.js" });
        const hold = () => sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
          teamId, intentId: "a".repeat(32), generation: 1, keys: [], reviewRequired: true,
        })), team);
        if (timing === "before") await hold();
        if (timing === "unreadable") {
          await page.evaluate(() => {
            storageManager.getPendingWorkspaceSyncLedger = async () => { throw new Error("read failed"); };
          });
        }
        await page.evaluate((operation) => {
          const play = { id: "play", mediaId: "play" };
          const blob = new Blob(["original"], { type: operation.startsWith("diagram") ? "image/png" : "video/mp4" });
          const run = () => {
            if (operation === "diagram-upload") return playImages.pushRemote(play, blob);
            if (operation === "diagram-delete") return playImages.deleteRemote(play);
            if (operation.endsWith("upload")) return playClips.uploadPreparedWithRetryForSig(
              operation === "signal-upload" ? "signals/motion/value" : "play", blob, "clip",
            );
            return playClips.removeForSig(operation === "signal-delete" ? "signals/motion/value" : "play", "c1");
          };
          window.mediaResult = run().catch((error) => ({ ok: false, error: error.message, code: error.code }));
        }, action);
        if (["during", "response-body", "network-error", "clear"].includes(timing)) {
          await page.waitForFunction(() => typeof window.finishMediaWrite === "function");
          if (timing === "during" || timing === "network-error") await hold();
          await page.evaluate(() => window.finishMediaWrite());
          if (timing === "response-body") {
            await page.waitForFunction(() => typeof window.finishMediaBody === "function");
            await hold();
            await page.evaluate(() => window.finishMediaBody());
          }
        }
        const result = await page.evaluate(async (operation) => {
          const outcome = await window.mediaResult;
          const jobs = await mediaUploadOutbox.pending(operation.startsWith("diagram") ? "diagram" : "clip");
          return {
            outcome, writes: window.mediaWrites, statuses: window.mediaStatuses,
            jobs: await Promise.all(jobs.map(async (job) => ({ state: job.state, bytes: await job.blob.text() }))),
          };
        }, action);
        expect(result.outcome.ok).toBe(timing === "clear");
        if (timing !== "clear") {
          expect(result.outcome.error).toContain(["during", "response-body", "network-error"].includes(timing) ? "may have completed"
            : timing === "before" ? "held for review" : "journal could not be checked");
          expect(result.statuses).toEqual([]);
          if (action.endsWith("upload")) {
            expect(result.outcome.queued).toBe(true);
            expect(result.jobs).toContainEqual({
              state: timing === "unreadable" ? "queued" : "blocked", bytes: "original",
            });
          }
        }
        expect(result.writes).toHaveLength(["during", "response-body", "network-error", "clear"].includes(timing) ? 1 : 0);
        if (result.writes.length) expect(result.writes[0].team).toBe(team);
      } finally {
        await sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
        await sibling.close();
      }
    });
  }
}

for (const timing of ["exclusive", "exclusive-account-change", "in-flight", "lock-loss", "account-change", "review", "publish-in-flight", "publish-account-change", "save-failure"]) {
  test(`signal reconciliation respects local workspace safety: ${timing}`, async ({ page, context }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
    await page.evaluate((testTiming) => {
      const values = { cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } } };
      window.STORAGE_KEYS = { SIGNALS: "signals", CLOUD_SYNC_SETTINGS: "cloud" };
      window.storageManager = {
        get: (key, fallback) => values[key] ?? fallback,
        set: (key, value) => {
          if (testTiming === "save-failure") return false;
          values[key] = value;
          return true;
        },
      };
      window.plays = [{ formation: "Trips" }];
      window.authUser = { teamId: "team", username: "coach-a", role: "coach" };
      window.getCurrentAuthUser = () => window.authUser;
      window.canEditUser = () => true;
      window.whenAuthReady = () => new Promise(() => {});
      window.reviewRequired = false;
      window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async () => {
        const principal = JSON.stringify(window.authUser);
        const check = async () => {
          if (JSON.stringify(window.authUser) !== principal) throw new Error("Session changed");
          if (window.reviewRequired) throw new Error("Review required");
        };
        await check();
        return { teamId: "team", check };
      };
      window.indexCalls = 0;
      window.playClips = { loadIndex: () => {
        window.indexCalls++;
        return new Promise((resolve) => {
          window.finishIndex = () => resolve(new Set(["signals/formation/trips"]));
        });
      } };
      window.publishCalls = 0;
      window.recordPlayerPublishStatus = () => {
        window.publishCalls++;
        return ["publish-in-flight", "publish-account-change"].includes(testTiming)
          ? new Promise((resolve) => { window.finishPublish = resolve; })
          : Promise.resolve(true);
      };
      window.readSignals = () => values.signals || [];
    }, timing);
    await page.addScriptTag({ url: "/js/signals.js" });
    await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      window.lost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
    });

    if (["exclusive", "exclusive-account-change"].includes(timing)) {
      await page.evaluate(() => {
        window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
          window.protectedStarted = true;
          await new Promise((resolve) => { window.releaseProtected = resolve; });
        });
      });
      await page.waitForFunction(() => window.protectedStarted);
      expect(await page.evaluate(() => reconcilePublishedSignalRecords().then(() => "unexpected", (error) => error.code)))
        .toBe("BC_TAB_LOCK_BUSY");
      expect(await page.evaluate(() => window.indexCalls)).toBe(0);
      await page.evaluate(async (testTiming) => {
        window.readyEvent = new Promise((resolve) => document.addEventListener("workspace-tab-write-ready", resolve, { once: true }));
        if (testTiming === "exclusive-account-change") {
          window.authUser = { teamId: "team", username: "coach-b", role: "coach" };
          window.dispatchEvent(new Event("bc-auth-context-changed"));
        }
        window.releaseProtected();
        await window.protectedTask;
        await window.readyEvent;
      }, timing);
    } else {
      await page.evaluate(() => {
        window.reconcileResult = reconcilePublishedSignalRecords().then(
          (result) => ({ result }), (error) => ({ error: error.code || error.message }),
        );
      });
    }

    if (timing === "exclusive-account-change") {
      expect(await page.evaluate(() => ({ reads: window.indexCalls, records: window.readSignals(), publishes: window.publishCalls })))
        .toEqual({ reads: 0, records: [], publishes: 0 });
      return;
    }
    await page.waitForFunction(() => typeof window.finishIndex === "function");
    if (timing === "in-flight") {
      expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
        .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
    }
    let sibling;
    if (timing === "lock-loss") {
      sibling = await context.newPage();
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
    }
    await page.evaluate((testTiming) => {
      if (testTiming === "account-change") window.authUser = { teamId: "team", username: "coach-b", role: "coach" };
      if (testTiming === "review") window.reviewRequired = true;
      window.finishIndex();
    }, timing);
    if (["publish-in-flight", "publish-account-change"].includes(timing)) {
      await page.waitForFunction(() => typeof window.finishPublish === "function");
      expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
        .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
      await page.evaluate((testTiming) => {
        if (testTiming === "publish-account-change") window.authUser = { teamId: "team", username: "coach-b", role: "coach" };
        window.finishPublish(true);
      }, timing);
    }
    if (timing === "exclusive") {
      await expect.poll(() => page.evaluate(() => window.publishCalls)).toBe(1);
    } else {
      const outcome = await page.evaluate(() => window.reconcileResult);
      if (timing === "lock-loss") expect(outcome.error).toBe("BC_TAB_LOCK_LOST");
      else if (timing === "account-change" || timing === "publish-account-change") expect(outcome.error).toBe("Session changed");
      else if (timing === "review") expect(outcome.error).toBe("Review required");
      else if (timing === "save-failure") expect(outcome.error).toBe("Signal records could not be saved.");
      else expect(outcome.result).toBe(true);
    }
    const result = await page.evaluate(() => ({ records: window.readSignals(), publishes: window.publishCalls }));
    if (["lock-loss", "account-change", "review", "save-failure"].includes(timing)) {
      expect(result).toEqual({ records: [], publishes: 0 });
    } else {
      expect(result.records).toHaveLength(1);
      expect(result.records[0]).toMatchObject({ componentType: "formation", compareKey: "trips", clipCount: 1 });
      expect(result.publishes).toBe(1);
    }
    if (sibling) await sibling.close();
  });
}

for (const timing of ["active-season", "missing-origin", "wrong-team", "season-change", "missing-after-read", "season-change-during-publish"]) {
  test(`automatic signal reconciliation requires a stable legacy season: ${timing}`, async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
    await page.evaluate((testTiming) => {
      window.values = {
        cloud: {
          workspaceTeamId: "team",
          workspaceSeasonOrigin: testTiming === "missing-origin" ? null
            : { teamId: testTiming === "wrong-team" ? "other" : "team", seasonId: testTiming === "active-season" ? "season-2" : null },
        },
      };
      window.STORAGE_KEYS = { SIGNALS: "signals", CLOUD_SYNC_SETTINGS: "cloud" };
      window.storageManager = {
        get: (key, fallback) => window.values[key] ?? fallback,
        set: (key, value) => { window.values[key] = value; return true; },
      };
      window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach", role: "coach" });
      window.canEditUser = () => true;
      window.whenAuthReady = () => new Promise(() => {});
      window.plays = [{ formation: "Trips" }];
      window.indexCalls = 0;
      window.playClips = { loadIndex: () => {
        window.indexCalls++;
        return new Promise((resolve) => {
          window.finishIndex = () => resolve(new Set(["signals/formation/trips"]));
        });
      } };
      window.publishCalls = 0;
      window.recordPlayerPublishStatus = () => {
        window.publishCalls++;
        return testTiming === "season-change-during-publish"
          ? new Promise((resolve) => { window.finishPublish = resolve; })
          : Promise.resolve(true);
      };
    }, timing);
    await page.addScriptTag({ url: "/js/signals.js" });
    await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      window.reconcileResult = reconcilePublishedSignalRecords().then(
        (result) => ({ result }), (error) => ({ error: error.code }),
      );
    });
    if (["season-change", "missing-after-read", "season-change-during-publish"].includes(timing)) {
      await page.waitForFunction(() => typeof window.finishIndex === "function");
      await page.evaluate((testTiming) => {
        if (testTiming === "season-change") window.values.cloud.workspaceSeasonOrigin = { teamId: "team", seasonId: "season-2" };
        if (testTiming === "missing-after-read") window.values.cloud.workspaceSeasonOrigin = null;
        window.finishIndex();
      }, timing);
      if (timing === "season-change-during-publish") {
        await page.waitForFunction(() => typeof window.finishPublish === "function");
        await page.evaluate(() => {
          window.values.cloud.workspaceSeasonOrigin = { teamId: "team", seasonId: "season-2" };
          window.finishPublish(true);
        });
      }
    }
    const result = await page.evaluate(async () => ({
      outcome: await window.reconcileResult,
      indexCalls: window.indexCalls,
      records: window.values.signals || [],
      publishes: window.publishCalls,
    }));
    expect(result.outcome.error).toBe("BC_SIGNAL_SEASON_REVIEW");
    expect(result.indexCalls).toBe(["active-season", "missing-origin", "wrong-team"].includes(timing) ? 0 : 1);
    expect(result.records).toHaveLength(timing === "season-change-during-publish" ? 1 : 0);
    expect(result.publishes).toBe(timing === "season-change-during-publish" ? 1 : 0);
  });
}

for (const state of ["changed-records", "invalid-records", "invalid-entry", "unreadable-records"]) {
  test(`signal reconciliation reads current saved records: ${state}`, async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
    await page.evaluate((testState) => {
      window.values = { cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } }, signals: [] };
      window.STORAGE_KEYS = { SIGNALS: "signals", CLOUD_SYNC_SETTINGS: "cloud" };
      window.storageManager = {
        get: (key, fallback, opts) => {
          if (testState === "unreadable-records" && key === "signals" && opts?.throwOnError) throw new Error("Cannot read signals");
          return window.values[key] ?? fallback;
        },
        set: (key, value) => { window.values[key] = value; return true; },
      };
      window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach", role: "coach" });
      window.canEditUser = () => true;
      window.whenAuthReady = () => new Promise(() => {});
      window.plays = [{ formation: "Trips" }];
      window.playClips = { loadIndex: async () => new Set(["signals/formation/trips"]) };
      window.publishCalls = 0;
      window.recordPlayerPublishStatus = async () => { window.publishCalls++; };
    }, state);
    await page.addScriptTag({ url: "/js/signals.js" });
    const result = await page.evaluate(async (testState) => {
      _sigLoadRecords();
      window.values.signals = testState === "invalid-records" ? { corrupt: true }
        : testState === "invalid-entry" ? [{ componentType: "motion" }] : [{
        componentType: "motion", compareKey: "jet", componentValue: "Jet", clipCount: 1, notes: "Keep",
      }];
      await workspaceTabCoordinator.startWorkspaceTabLease();
      const outcome = await reconcilePublishedSignalRecords().then(
        (value) => ({ value }), (error) => ({ error: error.message }),
      );
      return { outcome, records: window.values.signals, publishes: window.publishCalls };
    }, state);
    if (state === "changed-records") {
      expect(result.outcome.value).toBe(true);
      expect(result.records).toHaveLength(2);
      expect(result.records[0]).toMatchObject({ componentType: "motion", notes: "Keep" });
      expect(result.records[1]).toMatchObject({ componentType: "formation", compareKey: "trips" });
      expect(result.publishes).toBe(1);
    } else {
      expect(result.outcome.error).toBe(state === "invalid-records" ? "Signal records could not be read."
        : state === "invalid-entry" ? "Signal records contain invalid entries." : "Cannot read signals");
      expect(result.records).toEqual(state === "invalid-records" ? { corrupt: true }
        : state === "invalid-entry" ? [{ componentType: "motion" }] : [{
        componentType: "motion", compareKey: "jet", componentValue: "Jet", clipCount: 1, notes: "Keep",
      }]);
      expect(result.publishes).toBe(0);
    }
  });
}

for (const response of ["fresh", "http-error", "malformed", "network-error", "old-server", "missing-season", "active-season", "wrong-team", "wrong-actor"]) {
  test(`signal reconciliation uses a fresh verified index: ${response}`, async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
    await page.evaluate((responseKind) => {
      const values = { cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } } };
      window.STORAGE_KEYS = { SIGNALS: "signals", CLOUD_SYNC_SETTINGS: "cloud" };
      window.storageManager = {
        get: (key, fallback) => values[key] ?? fallback,
        set: (key, value) => { values[key] = value; return true; },
      };
      window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach", role: "coach" });
      window.canEditUser = () => true;
      window.whenAuthReady = () => new Promise(() => {});
      window.appStartup = { queueTask: () => {} };
      window.plays = [{ formation: "Trips" }];
      window.indexRequests = 0;
      window.fetch = async (url, opts = {}) => {
        if (String(url) !== "/clips/sigs") throw new Error("Unexpected request");
        window.indexRequests++;
        if (window.indexRequests === 1) return new Response(JSON.stringify({ ok: true, sigs: ["signals/formation/old"] }));
        window.indexHeaders = opts.headers;
        if (responseKind === "http-error") return new Response("unavailable", { status: 503 });
        if (responseKind === "malformed") return new Response(JSON.stringify({ ok: true, sigs: "invalid" }));
        if (responseKind === "network-error") throw new Error("Network unavailable");
        return new Response(JSON.stringify({
          ok: true, sigs: ["signals/formation/trips"],
          ...(responseKind === "old-server" ? {} : { context: {
            teamId: responseKind === "wrong-team" ? "other" : "team",
            actorId: responseKind === "wrong-actor" ? "other" : "coach",
            ...(responseKind === "missing-season" ? {} : { season: responseKind === "active-season" ? "active" : "legacy" }),
          } }),
        }));
      };
      window.publishCalls = 0;
      window.recordPlayerPublishStatus = async () => { window.publishCalls++; };
      window.readSignals = () => values.signals || [];
    }, response);
    await page.addScriptTag({ url: "/js/play-clips.js" });
    await page.addScriptTag({ url: "/js/signals.js" });
    const result = await page.evaluate(async () => {
      await playClips.loadIndex();
      await workspaceTabCoordinator.startWorkspaceTabLease();
      const outcome = await reconcilePublishedSignalRecords().then(
        (value) => ({ value }), (error) => ({ error: error.message }),
      );
      return {
        outcome, requests: window.indexRequests, records: window.readSignals(),
        publishes: window.publishCalls, cachedOld: playClips.has("signals/formation/old"), headers: window.indexHeaders,
      };
    });
    expect(result.requests).toBe(2);
    expect(result.cachedOld).toBe(true);
    expect(result.headers).toMatchObject({ "X-BC-Expected-Team": "team", "X-BC-Expected-Actor": "coach" });
    if (response === "fresh") {
      expect(result.outcome.value).toBe(true);
      expect(result.records).toHaveLength(1);
      expect(result.records[0]).toMatchObject({ componentType: "formation", compareKey: "trips", clipCount: 1 });
      expect(result.publishes).toBe(1);
    } else {
      expect(result.outcome.error).toBeTruthy();
      expect(result.records).toEqual([]);
      expect(result.publishes).toBe(0);
    }
  });
}

for (const timing of ["review", "account-change"]) {
  test(`signal reconciliation rechecks the real workspace guard: ${timing}`, async ({ page, context }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
    const team = `signal-reconcile-${crypto.randomUUID()}`;
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate((teamId) => {
      window.authUser = { teamId, username: "coach-a", role: "coach", loginAt: "session-a" };
      window.getCurrentAuthUser = () => window.authUser;
      window.canEditUser = () => true;
      window.whenAuthReady = () => new Promise(() => {});
      window.plays = [{ formation: "Trips" }];
      window.playClips = { loadIndex: () => new Promise((resolve) => {
        window.finishIndex = () => resolve(new Set(["signals/formation/trips"]));
      }) };
      window.publishCalls = 0;
      window.recordPlayerPublishStatus = async () => { window.publishCalls++; };
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: null },
      });
    }, team);
    await page.addScriptTag({ url: "/js/cloud-sync.js" });
    await page.addScriptTag({ url: "/js/signals.js" });
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(async () => {
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.reconcileResult = reconcilePublishedSignalRecords().then(
          (result) => ({ result }), (error) => ({ error: error.code || error.message }),
        );
      });
      await page.waitForFunction(() => typeof window.finishIndex === "function");
      if (timing === "review") {
        await sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
          teamId, intentId: "a".repeat(32), generation: 1, keys: [], reviewRequired: true,
        })), team);
      } else {
        await page.evaluate(() => {
          window.authUser = { ...window.authUser, username: "coach-b" };
          window.dispatchEvent(new Event("bc-auth-context-changed"));
        });
      }
      await page.evaluate(() => window.finishIndex());
      const result = await page.evaluate(async () => ({
        outcome: await window.reconcileResult,
        records: storageManager.get(STORAGE_KEYS.SIGNALS, []),
        publishes: window.publishCalls,
      }));
      expect(result.outcome.error).toBe(timing === "review" ? "BC_WORKSPACE_REVISION_REVIEW" : "BC_MEDIA_TEAM_CONTEXT_CHANGED");
      expect(result.records).toEqual([]);
      expect(result.publishes).toBe(0);
    } finally {
      await sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
      await sibling.close();
    }
  });
}

for (const kind of ["play", "signal"]) {
  for (const timing of ["exclusive", "in-flight", "before-send", "lock-loss"]) {
    test(`legacy ${kind} migration respects the local gate: ${timing}`, async ({ page, context }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      await page.evaluate((testTiming) => {
        const values = {};
        window.STORAGE_KEYS = { LEGACY_CLIP_MIGRATION_CONTINUATION: "continuation" };
        window.storageManager = {
          get: (key, fallback) => values[key] ?? fallback,
          set: (key, value) => { values[key] = value; return true; },
        };
        window.appStartup = { queueTask: () => {} };
        window.whenAuthReady = () => new Promise(() => {});
        window.isAdminUser = () => true;
        window.mediaUploadOutbox.createWorkspaceMediaWriteGuard = async () => {
          if (testTiming === "before-send") {
            await new Promise((resolve) => { window.finishMigrationGuard = resolve; });
          }
          return { teamId: "team", check: async () => {} };
        };
        window.migrationWrites = 0;
        window.fetch = async (url, opts = {}) => {
          if (opts.method === "POST" && String(url).startsWith("/media/migrate-legacy-")) {
            window.migrationWrites++;
            return new Promise((resolve) => {
              window.finishMigration = () => resolve(new Response(JSON.stringify({
                ok: true, migrated: [{ id: "one" }], complete: true, continuation: "next",
              }), { headers: { "Content-Type": "application/json" } }));
            });
          }
          return new Response("{}");
        };
      }, timing);
      await page.addScriptTag({ url: "/js/play-clips.js" });
      await page.addScriptTag({ url: "/js/signals.js" });
      await page.evaluate(async (type) => {
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.runMigration = () => type === "play"
          ? playClips.migrateLegacyPlayClipManifests() : _sigMigrateLegacySignalManifests();
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      }, kind);
      if (timing === "exclusive") {
        await page.evaluate(() => {
          window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
            window.protectedStarted = true;
            await new Promise((resolve) => { window.releaseProtected = resolve; });
          });
        });
        await page.waitForFunction(() => window.protectedStarted);
        expect(await page.evaluate(() => runMigration().then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_LOCK_BUSY");
        expect(await page.evaluate(() => window.migrationWrites)).toBe(0);
        await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
      } else {
        await page.evaluate(() => {
          window.migrationResult = runMigration().then((result) => ({ result }), (error) => ({ error: error.code }));
        });
      }
      if (timing === "before-send") {
        await page.waitForFunction(() => typeof window.finishMigrationGuard === "function");
      } else {
        await page.waitForFunction(() => typeof window.finishMigration === "function");
      }
      if (timing === "in-flight") {
        expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
          .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
      }
      let sibling;
      if (timing === "before-send" || timing === "lock-loss") {
        sibling = await context.newPage();
        await sibling.goto("/offline.html");
        await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.lost);
      }
      await page.evaluate((testTiming) => {
        if (testTiming === "before-send") window.finishMigrationGuard();
        else window.finishMigration();
      }, timing);
      if (timing !== "exclusive") {
        const outcome = await page.evaluate(() => window.migrationResult);
        if (timing === "before-send" || timing === "lock-loss") expect(outcome.error).toBe("BC_TAB_LOCK_LOST");
        else expect(outcome.result).toBe(1);
      } else if (kind === "play") {
        await expect.poll(() => page.evaluate(() => storageManager.get("continuation", null))).toBe("next");
      }
      expect(await page.evaluate(() => window.migrationWrites)).toBe(timing === "before-send" ? 0 : 1);
      if (kind === "play" && (timing === "before-send" || timing === "lock-loss")) {
        expect(await page.evaluate(() => storageManager.get("continuation", null))).toBeNull();
      }
      if (sibling) await sibling.close();
    });
  }
}

for (const kind of ["play", "signal"]) {
  for (const timing of ["before", "during"]) {
    test(`legacy ${kind} media migration pauses when review begins ${timing} its request`, async ({ page, context }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      const team = `media-migration-${crypto.randomUUID()}`;
      await page.addScriptTag({ url: "/js/utils.js" });
      await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await page.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate((teamId) => {
        window.getCurrentAuthUser = () => ({ teamId, role: "admin", username: "test-admin" });
        window.isAdminUser = () => true;
        window.appStartup = { queueTask: () => {} };
        storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
          workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: null },
        });
        window.migrationWrites = 0;
        window.fetch = async (url, opts = {}) => {
          if (opts.method === "POST" && String(url).startsWith("/media/migrate-legacy-")) {
            window.migrationWrites++;
            return new Promise((resolve) => {
              window.finishMigration = () => resolve(new Response(JSON.stringify({
                ok: true, migrated: [{ id: "one" }], complete: true, continuation: "next",
              }), { headers: { "Content-Type": "application/json" } }));
            });
          }
          return new Response("{}");
        };
      }, team);
      await page.addScriptTag({ url: "/js/cloud-sync.js" });
      await page.addScriptTag({ url: "/js/play-clips.js" });
      await page.addScriptTag({ url: "/js/signals.js" });
      const sibling = await context.newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.addScriptTag({ url: "/js/utils.js" });
        await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await sibling.addScriptTag({ url: "/js/storage.js" });
        const hold = () => sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
          teamId, intentId: "a".repeat(32), generation: 1, keys: [], reviewRequired: true,
        })), team);
        if (timing === "before") await hold();
        await page.evaluate((type) => {
          window.migrationResult = type === "play"
            ? playClips.migrateLegacyPlayClipManifests()
            : _sigMigrateLegacySignalManifests();
        }, kind);
        if (timing === "during") {
          await page.waitForFunction(() => typeof window.finishMigration === "function");
          await hold();
          await page.evaluate(() => window.finishMigration());
        }
        const result = await page.evaluate(async () => ({
          migrated: await window.migrationResult,
          writes: window.migrationWrites,
          continuation: storageManager.get(STORAGE_KEYS.LEGACY_CLIP_MIGRATION_CONTINUATION, null),
        }));
        expect(result).toEqual({ migrated: 0, writes: timing === "during" ? 1 : 0, continuation: null });
      } finally {
        await sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
        await sibling.close();
      }
    });
  }
}

test("clip optimization rejects without reading or mutating play and signal videos", async ({ page }) => {
  await page.evaluate(() => {
    window.canEditUser = () => true;
    window.appStartup = { queueTask: () => {} };
    window.requests = [];
    window.fetch = async (url, opts = {}) => {
      window.requests.push({ url: String(url), method: opts.method || "GET" });
      return new Response("unavailable", { status: 503 });
    };
  });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  const result = await page.evaluate(async () => {
    let progress = 0;
    const calls = [
      () => playClips.recompressClipForSig("play-media", { id: "original" }, { force: true }),
      () => playClips.recompressClipForSig("signals/motion/value", { id: "signal" }),
      ...["all", "playbook", "signals"].map((kind) =>
        () => playClips.recompressAllClips({ kind, force: true, onProgress: () => progress++ })),
    ];
    const outcomes = await Promise.all(calls.map(async (call) => {
      try {
        return { result: await call() };
      } catch (error) {
        return { error: error.message };
      }
    }));
    return { outcomes, progress, requests: window.requests };
  });
  expect(result.requests).toEqual([]);
  expect(result.progress).toBe(0);
  expect(result.outcomes).toHaveLength(5);
  for (const outcome of result.outcomes) {
    expect(outcome).toEqual({ error: expect.stringContaining("optimization is paused") });
  }
});

test("both clip optimizer actions explain the pause without claiming success", async ({ page }) => {
  await page.evaluate(() => {
    window.canEditUser = () => true;
    window.modals = [];
    window.showModal = async (message, options) => window.modals.push({ message, title: options.title });
    window.playClips = { recompressAllClips: () => { throw new Error("Must not run"); } };
  });
  await page.addScriptTag({ url: "/js/signals.js" });
  await page.addScriptTag({ url: "/js/media-inventory.js" });
  const modals = await page.evaluate(async () => {
    await recompressSignalClips();
    await window.optimizeAllClips();
    return window.modals;
  });
  expect(modals).toHaveLength(2);
  for (const modal of modals) {
    expect(modal.title).toBe("Clip Optimization Paused");
    expect(modal.message).toContain("paused to protect existing videos");
    expect(modal.message).not.toContain("already small");
  }
});

test("season import uses fresh media and never adopts or deletes matching legacy diagrams", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  const result = await page.evaluate(async () => {
    const old = { id: "old-play", mediaId: "old-media", type: "Run", personnel: "11", formation: "Trips", play: "Power" };
    const [imported] = _pbPlanSeasonImport([], [old], [0], "old-season", "a".repeat(64)).added;
    window.plays = [imported];
    const clone = copyPlayWithSourceIdentity(imported, { id: "script-row" });
    const staleClone = { ...clone, playbookId: old.id };
    window.getPlaybookRuntimeIndex = () => ({
      byPlay: new Map([[imported, {}]]),
      byId: new Map([[imported.id, { play: imported }]]),
    });
    const oldTag = getPlayIdentityKey(imported, "tag");
    await playImages.set(oldTag, new Blob(["legacy-content"]));
    await playImages.set("old-media", new Blob(["legacy-media"]));
    const noMedia = {
      signatures: playImages.signaturesForPlay(imported),
      display: playImages.displaySignaturesForPlay(imported),
      clone: playImages.displaySignaturesForPlay(clone),
      staleClone: playImages.displaySignaturesForPlay(staleClone),
      present: playImages.hasForPlay(imported),
      fast: playImages.hasDisplayForPlayFast(imported),
      clip: playClips.sigForPlay(imported),
      missingMediaId: playClips.sigForPlay({ ...imported, mediaId: "" }),
    };
    await playImages.set(imported.mediaId, new Blob(["new-media"]));
    const hasNew = playImages.hasDisplayForPlay(imported);
    const oldSignatures = playImages.signaturesForPlay(old);
    const oldDisplaySignatures = playImages.displaySignaturesForPlay(old);
    const syncPlan = await playImages.buildSyncPlan();
    window.getPlaybookRuntimeIndex = undefined;
    const oldWithoutIndex = playImages.displaySignaturesForPlay(old);
    const uploads = [];
    window.fetch = async (url, options) => {
      uploads.push({ sig: new URL(url, location.href).searchParams.get("sig"), bytes: await options.body.text() });
      return new Response(JSON.stringify({ ok: true, published: true, version: "v1" }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    };
    const sync = await playImages.syncToRemote([imported], {
      keys: [oldTag, "old-media", imported.mediaId], recoveryOnly: true,
    });
    await playImages.deleteForPlay(imported);
    const legacyMaster = { id: "legacy-master", mediaId: "legacy-canonical", formation: "Ace", play: "Counter" };
    window.plays.push(legacyMaster);
    const legacyFallback = playImages.signaturesForPlay({ formation: "Ace", play: "Counter" });
    return {
      id: imported.mediaId,
      noMedia,
      hasNew,
      oldSignatures,
      oldDisplaySignatures,
      oldWithoutIndex,
      oldTag,
      uploads,
      skipped: sync.skipped,
      legacyFallback,
      currentKeys: syncPlan.currentKeys,
      orphanKeys: syncPlan.orphanKeys,
      legacyContent: await (await playImages.get(oldTag)).text(),
      legacyMedia: await (await playImages.get("old-media")).text(),
      newMedia: await playImages.get(imported.mediaId),
    };
  });
  expect(result.noMedia).toEqual({
    signatures: [result.id], display: [result.id], clone: [result.id], staleClone: [result.id],
    present: false, fast: false, clip: result.id, missingMediaId: "",
  });
  expect(result.hasNew).toBe(true);
  expect(result.oldSignatures).not.toContain(result.id);
  expect(result.oldDisplaySignatures).not.toContain(result.id);
  expect(result.oldDisplaySignatures).not.toContain(result.oldTag);
  expect(result.oldWithoutIndex).not.toContain(result.id);
  expect(result.oldWithoutIndex).not.toContain(result.oldTag);
  expect(result.currentKeys).toEqual([result.id]);
  expect(result.orphanKeys).toEqual(expect.arrayContaining(["old-media"]));
  expect(result.uploads).toEqual([{ sig: result.id, bytes: "new-media" }]);
  expect(result.skipped).toBe(2);
  expect(result.legacyFallback).toContain("legacy-canonical");
  expect(result.legacyContent).toBe("legacy-content");
  expect(result.legacyMedia).toBe("legacy-media");
  expect(result.newMedia).toBeNull();
});

test("a stale diagram completion or retry cannot erase a newer queued blob", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = window.mediaUploadOutbox;
    const originEvidence = { teamId: "team", seasonId: null };
    const first = await outbox.enqueue({ kind: "diagram", target: "play:1", originEvidence, blob: new Blob(["first"]) });
    const second = await outbox.enqueue({ kind: "diagram", target: "play:1", originEvidence, blob: new Blob(["second"]) });
    const staleComplete = await outbox.markComplete(first.id, {}, { generation: first.generation });
    const staleRetry = await outbox.markRetry(first.id, "old failure", { generation: first.generation, terminal: true });
    const staleRemove = await outbox.remove(first.id, { generation: first.generation });
    const current = await outbox.get(second.id, { includeBlob: true });
    const completed = await outbox.markComplete(second.id, { saved: true }, { generation: second.generation });
    return {
      sameId: first.id === second.id,
      differentGeneration: first.generation !== second.generation,
      staleComplete,
      staleRetry,
      staleRemove,
      currentState: current.state,
      currentBytes: await current.blob.text(),
      completed: completed.state,
    };
  });
  expect(result).toEqual({
    sameId: true, differentGeneration: true, staleComplete: null, staleRetry: null,
    staleRemove: false, currentState: "queued", currentBytes: "second", completed: "completed",
  });
});

test("a new diagram cannot replace a blocked diagram in the same slot", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = window.mediaUploadOutbox;
    const originEvidence = { teamId: "team", seasonId: null };
    const first = await outbox.enqueue({ kind: "diagram", target: "play:blocked", originEvidence, blob: new Blob(["first"]) });
    await outbox.markRetry(first.id, "Conflict", { generation: first.generation, terminal: true });
    const second = await outbox.enqueue({ kind: "diagram", target: "play:blocked", originEvidence, blob: new Blob(["second"]) });
    const pending = await outbox.pending("diagram");
    return {
      distinct: first.id !== second.id,
      newState: second.state,
      error: second.lastError,
      jobs: await Promise.all(pending.map(async (job) => ({ state: job.state, bytes: await job.blob.text() }))),
    };
  });
  expect(result.distinct).toBe(true);
  expect(result.newState).toBe("blocked");
  expect(result.error).toContain("needs review");
  expect(result.jobs).toEqual(expect.arrayContaining([
    { state: "blocked", bytes: "first" },
    { state: "blocked", bytes: "second" },
  ]));
  expect(result.jobs).toHaveLength(2);
});

test("simultaneous diagram enqueues serialize and distinct clip uploads retain both blobs", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = window.mediaUploadOutbox;
    const diagrams = await Promise.all(["a", "b"].map((text) =>
      outbox.enqueue({ kind: "diagram", target: "play:2", originEvidence: { teamId: "team", seasonId: null }, blob: new Blob([text]) })
    ));
    const clips = await Promise.all(["one", "two"].map((text) =>
      outbox.enqueue({
        kind: "clip", target: "play:2", blob: new Blob([text]),
        metadata: { idempotencyKey: "same-retry-key" },
      })
    ));
    const pending = await outbox.pending();
    return {
      diagramIds: diagrams.map((job) => job.id),
      diagramCount: pending.filter((job) => job.kind === "diagram").length,
      clipIds: clips.map((job) => job.id),
      clipBytes: await Promise.all(pending.filter((job) => job.kind === "clip").map((job) => job.blob.text())),
    };
  });
  expect(result.diagramIds[0]).toBe(result.diagramIds[1]);
  expect(result.diagramCount).toBe(1);
  expect(result.clipIds[0]).not.toBe(result.clipIds[1]);
  expect(result.clipBytes.sort()).toEqual(["one", "two"]);
});

test("completed-job cleanup cannot delete a replacement upload", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = window.mediaUploadOutbox;
    const originEvidence = { teamId: "team", seasonId: null };
    const old = await outbox.enqueue({ kind: "diagram", target: "play:3", originEvidence, blob: new Blob(["old"]) });
    await outbox.markComplete(old.id, {}, { generation: old.generation });
    const replacement = await outbox.enqueue({ kind: "diagram", target: "play:3", originEvidence, blob: new Blob(["new"]) });
    const removed = await outbox.remove(old.id, { generation: old.generation, states: ["completed"] });
    const current = await outbox.get(replacement.id, { includeBlob: true });
    return { removed, state: current.state, bytes: await current.blob.text() };
  });
  expect(result).toEqual({ removed: false, state: "queued", bytes: "new" });
});

test("a late diagram response does not clear a newer queued upload", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.mediaUploadOutbox.checkWorkspaceJournal = async () => true;
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    data.cloud = { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } };
    window.fetch = (url) => {
      if (String(url).startsWith("/images/file")) {
        return new Promise((resolve) => {
          window.finishDiagramUpload = () => resolve(new Response(JSON.stringify({
            ok: true, published: true, version: "old-version",
          }), { status: 200, headers: { "Content-Type": "application/json" } }));
        });
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(async () => {
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "play:race", originEvidence: { teamId: "team", seasonId: null }, blob: new Blob(["old"], { type: "image/png" }),
    });
    window.storageManager.set("diagramQueue", [{
      localSig: "local", identityKey: job.target, outboxId: job.id,
      outboxGeneration: job.generation, queuedAt: "first",
    }]);
    window.diagramFlush = window.playImages.flushQueuedDiagramUploads();
  });
  await page.waitForFunction(() => typeof window.finishDiagramUpload === "function");
  await page.evaluate(async () => {
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "play:race", originEvidence: { teamId: "team", seasonId: null }, blob: new Blob(["new"], { type: "image/png" }),
    });
    window.storageManager.set("diagramQueue", [{
      localSig: "local", identityKey: job.target, outboxId: job.id,
      outboxGeneration: job.generation, queuedAt: "second",
    }]);
    window.finishDiagramUpload();
  });
  const result = await page.evaluate(async () => {
    const flush = await window.diagramFlush;
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    const mirror = window.storageManager.get("diagramQueue", []);
    return { pushed: flush.pushed, bytes: await jobs[0].blob.text(), queue: mirror[0].queuedAt };
  });
  expect(result).toEqual({ pushed: 0, bytes: "new", queue: "second" });
});

test("a conflicting queued video is preserved and does not retry automatically", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { CLIP_UPLOAD_QUEUE: "clipQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.mediaUploadOutbox.checkWorkspaceJournal = async () => true;
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    data.cloud = { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } };
    window.canEditUser = () => true;
    window.clipRequests = 0;
    window.fetch = (url) => {
      if (String(url).startsWith("/clips/manifest")) {
        window.clipRequests++;
        return Promise.resolve(new Response(JSON.stringify({ ok: false, error: "Play already has the maximum clips." }), {
          status: 409, headers: { "Content-Type": "application/json" },
        }));
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
  });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  const result = await page.evaluate(async () => {
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "play:full", originEvidence: { teamId: "team", seasonId: null },
      blob: new Blob(["video"], { type: "video/mp4" }),
    });
    window.storageManager.set("clipQueue", [{
      sig: job.target, outboxId: job.id, outboxGeneration: job.generation,
    }]);
    await window.playClips.flushQueuedClipUploads();
    await window.playClips.flushQueuedClipUploads();
    const pending = await window.mediaUploadOutbox.pending("clip");
    return {
      requests: window.clipRequests, state: pending[0].state,
      attempts: pending[0].attempts, bytes: await pending[0].blob.text(),
    };
  });
  expect(result).toEqual({ requests: 1, state: "blocked", attempts: 1, bytes: "video" });
});

test("a successful older direct upload does not remove a later queued diagram", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue" };
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.fetch = (url) => {
      if (String(url).startsWith("/images/file")) {
        return new Promise((resolve) => {
          window.finishDirectUpload = () => resolve(new Response(JSON.stringify({
            ok: true, published: true, version: "direct-version",
          }), { status: 200, headers: { "Content-Type": "application/json" } }));
        });
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(() => {
    window.directUpload = window.playImages.pushRemote(
      { mediaId: "play:direct" }, new Blob(["older"], { type: "image/png" }),
    );
  });
  await page.waitForFunction(() => typeof window.finishDirectUpload === "function");
  await page.evaluate(async () => {
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "play:direct", blob: new Blob(["newer"], { type: "image/png" }),
    });
    window.storageManager.set("diagramQueue", [{
      localSig: "local", identityKey: job.target, outboxId: job.id,
      outboxGeneration: job.generation, queuedAt: "newer",
    }]);
    await window.playImages.set(job.target, new Blob(["newer"], { type: "image/png" }));
    window.finishDirectUpload();
  });
  const result = await page.evaluate(async () => {
    const uploaded = await window.directUpload;
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    const mirror = window.storageManager.get("diagramQueue", []);
    const local = await window.playImages.get("play:direct");
    return { uploaded: uploaded.ok, bytes: await jobs[0].blob.text(), local: await local.text(), queue: mirror[0].queuedAt };
  });
  expect(result).toEqual({ uploaded: true, bytes: "newer", local: "newer", queue: "newer" });
});

test("a successful direct upload cannot erase a diagram blocked during the request", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    data.cloud = { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.fetch = (url) => {
      if (String(url).startsWith("/images/file")) {
        return new Promise((resolve) => {
          window.finishDirectUpload = () => resolve(new Response(JSON.stringify({
            ok: true, published: true, version: "direct-version",
          }), { status: 200, headers: { "Content-Type": "application/json" } }));
        });
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(async () => {
    const originEvidence = { teamId: "team", seasonId: null };
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "play:direct", originEvidence, blob: new Blob(["held"]),
    });
    window.heldJob = job;
    window.storageManager.set("diagramQueue", [{
      localSig: "local", identityKey: job.target, outboxId: job.id,
      outboxGeneration: job.generation, originEvidence, queuedAt: "before",
    }]);
    window.directUpload = window.playImages.pushRemote(
      { mediaId: "play:direct" }, new Blob(["new"], { type: "image/png" }),
    );
  });
  await page.waitForFunction(() => typeof window.finishDirectUpload === "function");
  await page.evaluate(async () => {
    await window.mediaUploadOutbox.markRetry(window.heldJob.id, "Conflict", {
      generation: window.heldJob.generation, terminal: true,
    });
    window.finishDirectUpload();
  });
  const result = await page.evaluate(async () => {
    const upload = await window.directUpload;
    const held = await window.mediaUploadOutbox.get(window.heldJob.id, { includeBlob: true });
    return {
      uploaded: upload.ok,
      state: held?.state,
      bytes: held && await held.blob.text(),
      mirrorCount: window.storageManager.get("diagramQueue", []).length,
    };
  });
  expect(result).toEqual({ uploaded: true, state: "blocked", bytes: "held", mirrorCount: 1 });
});

test("a failed new diagram upload reports when both versions need review", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    data.cloud = { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.fetch = async (url) => {
      if (String(url).startsWith("/images/file")) throw new Error("Offline");
      return new Response("{}", { status: 200 });
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  const result = await page.evaluate(async () => {
    const originEvidence = { teamId: "team", seasonId: null };
    const first = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "play:offline", originEvidence, blob: new Blob(["held"]),
      blocked: true, lastError: "Conflict",
    });
    window.storageManager.set("diagramQueue", [{
      localSig: "local", identityKey: first.target, outboxId: first.id,
      outboxGeneration: first.generation, originEvidence, queuedAt: "before", blocked: true,
    }]);
    const upload = await window.playImages.pushRemote(
      { mediaId: "play:offline" }, new Blob(["new"], { type: "image/png" }),
    );
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    const mirror = window.storageManager.get("diagramQueue", []);
    return {
      upload,
      jobs: await Promise.all(jobs.map(async (job) => ({ state: job.state, bytes: await job.blob.text() }))),
      mirrorStates: mirror.map((entry) => entry.blocked),
    };
  });
  expect(result.upload).toMatchObject({ ok: false, queued: true, blocked: true });
  expect(result.upload.error).toContain("needs review");
  expect(result.jobs).toEqual(expect.arrayContaining([
    { state: "blocked", bytes: "held" },
    { state: "blocked", bytes: "new" },
  ]));
  expect(result.jobs).toHaveLength(2);
  expect(result.mirrorStates).toEqual([true, true]);
});

test("diagram jobs keep distinct team, season, and unknown-origin evidence", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = window.mediaUploadOutbox;
    const evidence = [
      { teamId: "a", seasonId: null },
      { teamId: "a", seasonId: "s1" },
      { teamId: "b", seasonId: "s1" },
      null,
      null,
    ];
    const jobs = await Promise.all(evidence.map((originEvidence, index) => outbox.enqueue({
      kind: "diagram", target: "same-play", originEvidence, blob: new Blob([String(index)]),
    })));
    const pending = await outbox.pending("diagram");
    return {
      distinctIds: new Set(jobs.map((job) => job.id)).size,
      origins: pending.map((job) => job.originEvidence),
      bytes: (await Promise.all(pending.map((job) => job.blob.text()))).sort(),
    };
  });
  expect(result.distinctIds).toBe(5);
  expect(result.bytes).toEqual(["0", "1", "2", "3", "4"]);
  expect(result.origins.filter((origin) => origin === null)).toHaveLength(2);
  expect(result.origins).toContainEqual({ teamId: "a", seasonId: null });
  expect(result.origins).toContainEqual({ teamId: "a", seasonId: "s1" });
  expect(result.origins).toContainEqual({ teamId: "b", seasonId: "s1" });
});

test("origin evidence requires a matching signed-in team and explicit season marker", async ({ page }) => {
  const result = await page.evaluate(() => {
    window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "a" });
    let settings = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: null } };
    window.storageManager = { get: () => settings };
    const capture = window.mediaUploadOutbox.captureOriginEvidence;
    const preSeason = capture();
    settings = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a" } };
    const missingSeason = capture();
    settings = { workspaceTeamId: "b", workspaceSeasonOrigin: { teamId: "b", seasonId: "s1" } };
    const wrongTeam = capture();
    settings = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } };
    return { preSeason, missingSeason, wrongTeam, season: capture() };
  });
  expect(result).toEqual({
    preSeason: { teamId: "a", seasonId: null }, missingSeason: null, wrongTeam: null,
    season: { teamId: "a", seasonId: "s1" },
  });
});

test("diagram revision evidence is not inferred for unknown origin or malformed revisions", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const outbox = window.mediaUploadOutbox;
    const blob = new Blob(["diagram"]);
    const unknown = await outbox.enqueue({
      kind: "diagram", target: "unknown", blob, originEvidence: null, workspaceRevisionEvidence: "a".repeat(64),
    });
    const invalid = await outbox.enqueue({
      kind: "diagram", target: "invalid", blob, originEvidence: { teamId: "team", seasonId: "s1" },
      workspaceRevisionEvidence: "not-a-revision",
    });
    return [unknown.workspaceRevisionEvidence, invalid.workspaceRevisionEvidence];
  });
  expect(result).toEqual([null, null]);
});

test("holds a diagram if its origin changes while the upload is prepared", async ({ page }) => {
  await page.evaluate(() => {
    const data = {
      cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } },
    };
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.uploadRequests = 0;
    window.fetch = async (url, opts) => {
      if (String(url).startsWith("/images/file") && opts?.method === "PUT") window.uploadRequests++;
      return new Response(JSON.stringify({ ok: true, published: true, version: "v1" }), {
        headers: { "Content-Type": "application/json" },
      });
    };
    const blob = new Blob(["diagram"], { type: "image/png" });
    const read = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = async () => {
      await new Promise((resolve) => { window.finishDiagramPreparation = resolve; });
      return read();
    };
    window.testDiagramBlob = blob;
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(() => {
    window.uploadResult = window.playImages.pushRemote({ mediaId: "play:race" }, window.testDiagramBlob);
  });
  await page.waitForFunction(() => typeof window.finishDiagramPreparation === "function");
  await page.evaluate(() => {
    window.storageManager.set("cloud", { workspaceTeamId: "team", workspaceSeasonOrigin: null });
    window.finishDiagramPreparation();
  });
  const result = await page.evaluate(async () => {
    const upload = await window.uploadResult;
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    return {
      upload, requests: window.uploadRequests, count: jobs.length,
      state: jobs[0]?.state, bytes: jobs[0] && await jobs[0].blob.text(),
    };
  });
  expect(result.upload).toMatchObject({ ok: false, blocked: true, queued: true });
  expect(result.upload.error).toContain("before the diagram upload");
  expect(result).toMatchObject({ requests: 0, count: 1, state: "blocked", bytes: "diagram" });
});

test("holds an initially unverified diagram if its origin becomes known during preparation", async ({ page }) => {
  await page.evaluate(() => {
    const data = { cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: null } };
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.uploadRequests = 0;
    window.fetch = async () => {
      window.uploadRequests++;
      return new Response(JSON.stringify({ ok: true, published: true, version: "v1" }));
    };
    const blob = new Blob(["diagram"], { type: "image/png" });
    const read = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = async () => {
      await new Promise((resolve) => { window.finishDiagramPreparation = resolve; });
      return read();
    };
    window.testDiagramBlob = blob;
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(() => {
    window.uploadResult = window.playImages.pushRemote(
      { mediaId: "play:race" }, window.testDiagramBlob, { originEvidence: null },
    );
  });
  await page.waitForFunction(() => typeof window.finishDiagramPreparation === "function");
  await page.evaluate(() => {
    window.storageManager.set("cloud", {
      workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: "s1" },
    });
    window.finishDiagramPreparation();
  });
  const result = await page.evaluate(async () => {
    const upload = await window.uploadResult;
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    return { upload, requests: window.uploadRequests, state: jobs[0]?.state, bytes: await jobs[0]?.blob.text() };
  });
  expect(result.upload).toMatchObject({ ok: false, blocked: true, queued: true });
  expect(result).toMatchObject({ requests: 0, state: "blocked", bytes: "diagram" });
});

test("an offline diagram retains the workspace revision captured before preparation", async ({ page }) => {
  await page.evaluate(() => {
    const data = { cloud: {
      workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: "s1" },
      lastWorkspaceRevision: "a".repeat(64),
    } };
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.fetch = async () => new Response("offline", { status: 503 });
    const blob = new Blob(["diagram"], { type: "image/png" });
    const read = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = async () => {
      await new Promise((resolve) => { window.finishDiagramPreparation = resolve; });
      return read();
    };
    window.testDiagramBlob = blob;
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.evaluate(() => {
    window.uploadResult = window.playImages.pushRemote({ mediaId: "play:race" }, window.testDiagramBlob);
  });
  await page.waitForFunction(() => typeof window.finishDiagramPreparation === "function");
  await page.evaluate(() => {
    window.storageManager.set("cloud", {
      workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: "s1" },
      lastWorkspaceRevision: "b".repeat(64),
    });
    window.finishDiagramPreparation();
  });
  const result = await page.evaluate(async () => {
    const upload = await window.uploadResult;
    const [job] = await window.mediaUploadOutbox.pending("diagram");
    const queue = window.storageManager.get("diagramQueue", []);
    return {
      queued: upload.queued, revision: job.workspaceRevisionEvidence,
      queueRevision: queue[0].workspaceRevisionEvidence, bytes: await job.blob.text(),
    };
  });
  expect(result).toEqual({ queued: true, revision: "a".repeat(64), queueRevision: "a".repeat(64), bytes: "diagram" });
});

test("a 502 diagram upload preserves the file and server error in the retry queue", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist blobs in this environment.");
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.evaluate(() => {
    const data = {
      cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } },
    };
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.fetch = async (url, options) => {
      if (String(url).startsWith("/images/file") && options?.method === "PUT") {
        return new Response(JSON.stringify({ error: "Diagram upload could not be verified yet." }), {
          status: 502, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true, published: false }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  const result = await page.evaluate(async () => {
    const upload = await window.playImages.pushRemote(
      { id: "local", mediaId: "play:502" },
      new Blob(["original diagram"], { type: "image/png" }),
    );
    const [job] = await window.mediaUploadOutbox.pending("diagram");
    const queue = window.storageManager.get("diagramQueue", []);
    return { upload, bytes: await job.blob.text(), error: queue[0].lastError };
  });
  expect(result.upload).toMatchObject({
    ok: true, queued: true, error: "Diagram upload could not be verified yet.",
  });
  expect(result.bytes).toBe("original diagram");
  expect(result.error).toBe("Diagram upload could not be verified yet.");
});

for (const manifestStatus of ["unavailable", "unpublished"]) {
test(`a replacement square diagram previews locally when the cloud is ${manifestStatus}`, async ({ page, browserName }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(async ({ manifestStatus, browserName }) => {
    document.body.innerHTML = `<div><div id="peImagePreview" style="width:160px;height:120px"></div>
      <button data-target="peImageFile"></button><button id="peImageRemoveBtn"></button></div>
      <input id="peImageFile" type="file">`;
    window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach", role: "coach" });
    window.mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "team", seasonId: "s1" });
    window.mediaUploadOutbox.sameOriginEvidence = (a, b) =>
      Boolean(a && b && a.teamId === b.teamId && a.seasonId === b.seasonId);
    window.toasts = [];
    window.showToast = (message) => window.toasts.push(message);
    window.fetch = async () => manifestStatus === "unavailable"
      ? new Response("unavailable", { status: 503 })
      : new Response(JSON.stringify({ ok: true, published: false }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    window.playImages.pushRemote = async () => ({
      ok: true, queued: true, error: "Diagram upload could not be verified yet.",
    });
    if (browserName === "webkit") {
      // Playwright WebKit in this environment cannot persist blobs in IndexedDB.
      const blobs = new Map();
      window.playImages.set = async (sig, blob) => { blobs.set(sig, blob); };
      window.playImages.get = async (sig) => blobs.get(sig);
      window.playImages.ensureUrlForPlay = async (play) =>
        blobs.has(play.mediaId) ? URL.createObjectURL(blobs.get(play.mediaId)) : null;
    }
    const makeImage = async (color) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 702;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    };
    const play = { id: "local-play", mediaId: "play:canonical", play: "Test" };
    await window.playImages.set(play.mediaId, await makeImage("red"));
    if (browserName !== "webkit") await window.playImages.ensureDisplayReadinessForPlay(play);
    _wirePlayEditorImage(play, false);
    window.selectReplacementImage = async () => {
      const blob = await makeImage("blue");
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "square.png", { type: "image/png" }));
      const input = document.getElementById("peImageFile");
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
  }, { manifestStatus, browserName });
  await expect(page.locator("#peImagePreview canvas")).toHaveCount(1);
  await page.evaluate(() => window.selectReplacementImage());
  await expect.poll(() => page.evaluate(() => window.toasts.at(-1))).toContain("Image saved locally");
  expect(await page.evaluate(() => window.toasts.at(-1))).toContain("Diagram upload could not be verified yet.");
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector("#peImagePreview canvas");
    if (!canvas) return "";
    const pixel = canvas.getContext("2d").getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
    return pixel[2] > pixel[0] ? "blue" : "not-blue";
  })).toBe("blue");
  expect(await page.evaluate(async () => {
    const image = await window.playImages.get("play:canonical");
    const url = URL.createObjectURL(image);
    const decoded = new Image();
    decoded.src = url;
    await decoded.decode();
    URL.revokeObjectURL(url);
    return [decoded.naturalWidth, decoded.naturalHeight];
  })).toEqual([702, 702]);
});
}

test("the image editor explains when an isolated play has no media ID", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => {
    document.body.innerHTML = `<div><div id="peImagePreview"></div>
      <button data-target="peImageFile"></button><button id="peImageRemoveBtn"></button></div>
      <input id="peImageFile" type="file">`;
    window.playImages = {};
    _wirePlayEditorImage({ id: "legacy-id", seasonMediaIsolated: true }, false);
  });
  await expect(page.locator("#peImagePreview")).toContainText("stable media ID");
  await expect(page.locator('[data-target="peImageFile"]')).toBeDisabled();
});

for (const isNew of [false, true]) {
  test(`play editor ${isNew ? "new" : "existing"} image rejects a context change during preparation`, async ({ page }) => {
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/playbook-editor.js" });
    await page.evaluate((isNew) => {
      document.body.innerHTML = `<div><div id="peImagePreview"></div>
        <button data-target="peImageFile"></button><button id="peImageRemoveBtn"></button></div>
        <input id="peImageFile" type="file">`;
      let seasonId = "s1";
      window.changeImageContext = () => { seasonId = "s2"; };
      window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach" });
      window.mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "team", seasonId });
      window.mediaUploadOutbox.sameOriginEvidence = (a, b) =>
        Boolean(a && b && a.teamId === b.teamId && a.seasonId === b.seasonId);
      window.playSignature = () => "play";
      window.imageWrites = 0;
      window.imageUploads = 0;
      window.toasts = [];
      window.showToast = (message) => window.toasts.push(message);
      window.playImages = {
        compress: () => new Promise((resolve) => { window.finishImageCompression = resolve; }),
        set: async () => { window.imageWrites++; },
        pushRemote: async () => { window.imageUploads++; return { ok: true }; },
      };
      _wirePlayEditorImage({ mediaId: "play" }, isNew);
    }, isNew);
    await page.locator("#peImageFile").setInputFiles({
      name: "diagram.png", mimeType: "image/png", buffer: Buffer.from("image"),
    });
    await page.waitForFunction(() => typeof window.finishImageCompression === "function");
    await page.evaluate(() => {
      window.changeImageContext();
      window.finishImageCompression(new Blob(["image"], { type: "image/png" }));
    });
    await expect.poll(() => page.evaluate(() => window.toasts.length)).toBeGreaterThan(0);
    const result = await page.evaluate(() => ({
      writes: window.imageWrites, uploads: window.imageUploads,
      pending: Boolean(_pendingPlayEditorImage), message: window.toasts.at(-1),
    }));
    expect(result).toMatchObject({ writes: 0, uploads: 0, pending: false });
    expect(result.message).toContain("Keep the original file");
  });
}

test("a new play keeps its image selection context until attachment", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => {
    document.body.innerHTML = `<div><div id="peImagePreview"></div>
      <button data-target="peImageFile"></button><button id="peImageRemoveBtn"></button></div>
      <input id="peImageFile" type="file">`;
    let seasonId = "s1";
    window.changeImageContext = () => { seasonId = "s2"; };
    window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach" });
    window.mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "team", seasonId });
    window.mediaUploadOutbox.sameOriginEvidence = (a, b) =>
      Boolean(a && b && a.teamId === b.teamId && a.seasonId === b.seasonId);
    window.playSignature = () => "play";
    window.imageWrites = 0;
    window.imageUploads = 0;
    window.toasts = [];
    window.showToast = (message) => window.toasts.push(message);
    window.playImages = {
      compress: async () => new Blob(["image"], { type: "image/png" }),
      set: async () => { window.imageWrites++; },
      pushRemote: async () => { window.imageUploads++; return { ok: true }; },
    };
    _wirePlayEditorImage({ mediaId: "play" }, true);
  });
  await page.locator("#peImageFile").setInputFiles({
    name: "diagram.png", mimeType: "image/png", buffer: Buffer.from("image"),
  });
  await page.waitForFunction(() => Boolean(_pendingPlayEditorImage));
  await page.evaluate(() => {
    window.toasts = [];
    window.changeImageContext();
    _flushPendingPlayEditorMedia({ mediaId: "play" });
  });
  await expect.poll(() => page.evaluate(() => window.toasts.length)).toBe(1);
  const result = await page.evaluate(() => ({
    writes: window.imageWrites, uploads: window.imageUploads, message: window.toasts[0],
  }));
  expect(result).toMatchObject({ writes: 0, uploads: 0 });
  expect(result.message).toContain("Keep the original files");
});

test("the editor does not upload when the account changes during a local image save", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => {
    document.body.innerHTML = `<div><div id="peImagePreview"></div>
      <button data-target="peImageFile"></button><button id="peImageRemoveBtn"></button></div>
      <input id="peImageFile" type="file">`;
    let username = "coach";
    window.changeImageContext = () => { username = "other-coach"; };
    window.getCurrentAuthUser = () => ({ teamId: "team", username });
    window.mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "team", seasonId: "s1" });
    window.mediaUploadOutbox.sameOriginEvidence = (a, b) =>
      Boolean(a && b && a.teamId === b.teamId && a.seasonId === b.seasonId);
    window.playSignature = () => "play";
    window.imageUploads = 0;
    window.toasts = [];
    window.showToast = (message) => window.toasts.push(message);
    window.playImages = {
      compress: async () => new Blob(["image"], { type: "image/png" }),
      set: () => new Promise((resolve) => { window.finishImageSave = resolve; }),
      pushRemote: async () => { window.imageUploads++; return { ok: true }; },
    };
    _wirePlayEditorImage({ mediaId: "play" }, false);
  });
  await page.locator("#peImageFile").setInputFiles({
    name: "diagram.png", mimeType: "image/png", buffer: Buffer.from("image"),
  });
  await page.waitForFunction(() => typeof window.finishImageSave === "function");
  await page.evaluate(() => {
    window.changeImageContext();
    window.finishImageSave();
  });
  await expect.poll(() => page.evaluate(() => window.toasts.length)).toBe(1);
  expect(await page.evaluate(() => window.imageUploads)).toBe(0);
  expect(await page.evaluate(() => window.toasts[0])).toContain("Keep the original file");
});

for (const isNew of [false, true]) {
  test(`play editor ${isNew ? "new" : "existing"} image uploads with its captured origin`, async ({ page }) => {
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/playbook-editor.js" });
    await page.evaluate((isNew) => {
      document.body.innerHTML = `<div><div id="peImagePreview"></div>
        <button data-target="peImageFile"></button><button id="peImageRemoveBtn"></button></div>
        <input id="peImageFile" type="file">`;
      window.getCurrentAuthUser = () => ({ teamId: "team", username: "coach" });
      window.mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "team", seasonId: "s1" });
      window.mediaUploadOutbox.captureDiagramContextEvidence = () => ({
        originEvidence: { teamId: "team", seasonId: "s1" },
        workspaceRevisionEvidence: window.currentRevision || "a".repeat(64),
      });
      window.mediaUploadOutbox.sameOriginEvidence = (a, b) =>
        Boolean(a && b && a.teamId === b.teamId && a.seasonId === b.seasonId);
      window.playSignature = () => "legacy-play";
      window.toasts = [];
      window.showToast = (message) => window.toasts.push(message);
      window.playImages = {
        compress: async () => new Blob(["image"], { type: "image/png" }),
        set: async (sig) => { window.imageWriteSig = sig; window.imageWrites = (window.imageWrites || 0) + 1; },
        pushRemote: async (_play, _blob, options) => {
          window.uploadOrigin = options.originEvidence;
          window.uploadRevision = options.workspaceRevisionEvidence;
          return { ok: true };
        },
      };
      _wirePlayEditorImage({ mediaId: "play" }, isNew);
    }, isNew);
    await page.locator("#peImageFile").setInputFiles({
      name: "diagram.png", mimeType: "image/png", buffer: Buffer.from("image"),
    });
    if (isNew) {
      await page.waitForFunction(() => Boolean(_pendingPlayEditorImage));
      await page.evaluate(() => {
        window.currentRevision = "b".repeat(64);
        _flushPendingPlayEditorMedia({ mediaId: "play" });
      });
    }
    await expect.poll(() => page.evaluate(() => window.uploadOrigin)).toEqual({ teamId: "team", seasonId: "s1" });
    expect(await page.evaluate(() => window.uploadRevision)).toBe("a".repeat(64));
    expect(await page.evaluate(() => window.imageWrites)).toBe(1);
    expect(await page.evaluate(() => window.imageWriteSig)).toBe("play");
  });
}

for (const kind of ["diagram", "clip"]) {
  for (const isNew of [false, true]) {
    test(`${isNew ? "new" : "existing"} play ${kind} preparation blocks protected work and stops on lock loss`, async ({ page, context }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
      await page.addScriptTag({ url: "/js/utils.js" });
      await page.addScriptTag({ url: "/js/playbook-editor.js" });
      await page.evaluate(async ({ kind, isNew }) => {
        await window.workspaceTabCoordinator.startWorkspaceTabLease();
        document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
        document.body.innerHTML = `<div><div id="peImagePreview"></div><button id="peImageRemoveBtn"></button>
          <input id="peImageFile" type="file"></div>
          <div id="peClipsList"></div><div id="peClipsCount"></div>
          <div id="peClipsActions"><button data-target="peClipFile"></button></div><input id="peClipFile" type="file">`;
        window.playSignature = () => "play";
        window.mediaWrites = 0;
        window.toasts = [];
        window.showToast = (message) => window.toasts.push(message);
        window.showPrompt = () => new Promise((resolve) => { window.finishPreparation = () => resolve("Clip"); });
        window.playImages = {
          compress: () => new Promise((resolve) => { window.finishPreparation = () => resolve(new Blob(["image"])); }),
          set: async () => { window.mediaWrites++; },
          pushRemote: async () => { window.mediaWrites++; return { ok: true }; },
        };
        window.playClips = {
          MAX_CLIPS: 3, canManage: () => true, sigForPlay: () => "play", list: async () => [],
          upload: async () => { window.mediaWrites++; return { ok: true }; },
        };
        if (kind === "diagram") _wirePlayEditorImage({ mediaId: "play" }, isNew);
        else _wirePlayEditorClips({ mediaId: "play" }, isNew);
      }, { kind, isNew });
      await page.locator(kind === "diagram" ? "#peImageFile" : "#peClipFile").setInputFiles({
        name: kind === "diagram" ? "image.png" : "clip.mp4",
        mimeType: kind === "diagram" ? "image/png" : "video/mp4",
        buffer: Buffer.from("file"),
      });
      await page.waitForFunction(() => typeof window.finishPreparation === "function");
      expect(await page.evaluate(async () => {
        try { await window.workspaceTabCoordinator.withSingleWorkspaceTab(() => "unexpected"); }
        catch (error) { return error.code; }
      })).toBe("BC_TAB_WRITES_PENDING");
      const sibling = await context.newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.evaluate(() => navigator.locks.request(
          "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
        ));
        await page.waitForFunction(() => window.tabLockLost);
        await page.evaluate(() => window.finishPreparation());
        await expect.poll(() => page.evaluate(() => window.toasts.at(-1))).toContain("lost its coordination lock");
        expect(await page.evaluate(() => ({
          writes: window.mediaWrites, image: Boolean(_pendingPlayEditorImage), clips: _pendingPlayEditorClips.length,
        }))).toEqual({ writes: 0, image: false, clips: 0 });
      } finally {
        await sibling.close();
      }
    });
  }
}

for (const kind of ["diagram", "clip"]) {
  test(`existing ${kind} removal waits for confirmation and stops after lock loss`, async ({ page, context }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/playbook-editor.js" });
    await page.evaluate(async (kind) => {
      await window.workspaceTabCoordinator.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
      document.body.innerHTML = `<div><div id="peImagePreview"></div><button id="peImageRemoveBtn">Remove</button>
        <input id="peImageFile" type="file"></div><div id="peClipsList"></div>`;
      window.playSignature = () => "play";
      window.mediaDeletes = 0;
      window.toasts = [];
      window.showToast = (message) => window.toasts.push(message);
      window.showConfirm = () => new Promise((resolve) => { window.finishConfirmation = () => resolve(true); });
      window.playImages = { ensureUrlForPlay: async () => "data:image/png;base64," };
      window.ensurePlayImageUrl = async () => "data:image/png;base64,";
      window.deletePlayImage = async () => { window.mediaDeletes++; };
      window.playClips = {
        MAX_CLIPS: 3, canManage: () => true, sigForPlay: () => "play", fileUrl: () => "/clip",
        list: async () => [{ id: "clip", label: "Clip" }],
        remove: async () => { window.mediaDeletes++; return { clips: [] }; },
      };
      if (kind === "diagram") _wirePlayEditorImage({ mediaId: "play" }, false);
      else _wirePlayEditorClips({ mediaId: "play" }, false);
    }, kind);
    await page.locator(kind === "diagram" ? "#peImageRemoveBtn" : "[data-clip-remove]").click();
    await page.waitForFunction(() => typeof window.finishConfirmation === "function");
    expect(await page.evaluate(async () => {
      try { await window.workspaceTabCoordinator.withSingleWorkspaceTab(() => "unexpected"); }
      catch (error) { return error.code; }
    })).toBe("BC_TAB_WRITES_PENDING");
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request(
        "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
      ));
      await page.waitForFunction(() => window.tabLockLost);
      await page.evaluate(() => window.finishConfirmation());
      await expect.poll(() => page.evaluate(() => window.toasts.at(-1))).toContain("lost its coordination lock");
      expect(await page.evaluate(() => window.mediaDeletes)).toBe(0);
    } finally {
      await sibling.close();
    }
  });
}

for (const kind of ["diagram", "clip"]) {
  test(`existing ${kind} upload reports an uncertain result after lock loss`, async ({ page, context }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/playbook-editor.js" });
    await page.evaluate(async (kind) => {
      await window.workspaceTabCoordinator.startWorkspaceTabLease();
      document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
      document.body.innerHTML = `<div><div id="peImagePreview"></div><button id="peImageRemoveBtn"></button>
        <input id="peImageFile" type="file"></div><div id="peClipsList"></div>
        <div id="peClipsActions"><button data-target="peClipFile"></button></div><input id="peClipFile" type="file">`;
      window.playSignature = () => "play";
      window.toasts = [];
      window.showToast = (message) => window.toasts.push(message);
      window.showPrompt = async () => "Clip";
      window.playImages = {
        compress: async () => new Blob(["image"]), set: async () => {},
        pushRemote: () => new Promise((resolve) => { window.finishUpload = () => resolve({ ok: true }); }),
      };
      window.playClips = {
        MAX_CLIPS: 3, canManage: () => true, sigForPlay: () => "play", list: async () => [],
        upload: () => new Promise((resolve) => { window.finishUpload = () => resolve({ ok: true }); }),
      };
      if (kind === "diagram") _wirePlayEditorImage({ mediaId: "play" }, false);
      else _wirePlayEditorClips({ mediaId: "play" }, false);
    }, kind);
    await page.locator(kind === "diagram" ? "#peImageFile" : "#peClipFile").setInputFiles({
      name: kind === "diagram" ? "image.png" : "clip.mp4",
      mimeType: kind === "diagram" ? "image/png" : "video/mp4",
      buffer: Buffer.from("file"),
    });
    await page.waitForFunction(() => typeof window.finishUpload === "function");
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request(
        "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
      ));
      await page.waitForFunction(() => window.tabLockLost);
      await page.evaluate(() => window.finishUpload());
      await expect.poll(() => page.evaluate(() => window.toasts.at(-1))).toContain("media change may have completed");
      expect(await page.evaluate(() => window.toasts.some((message) =>
        message.startsWith("Image saved for players") || message === "Clip uploaded",
      ))).toBe(false);
    } finally {
      await sibling.close();
    }
  });
}

test("holds a prepared video if its captured origin no longer matches", async ({ page }) => {
  await page.evaluate(() => {
    const data = {
      cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: null },
    };
    window.STORAGE_KEYS = { CLIP_UPLOAD_QUEUE: "clipQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.canEditUser = () => true;
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.uploadRequests = 0;
    window.fetch = async (url, opts) => {
      if (String(url).startsWith("/clips/manifest") && opts?.method === "POST") window.uploadRequests++;
      return new Response(JSON.stringify({ ok: true, clip: { id: "clip" } }), {
        headers: { "Content-Type": "application/json" },
      });
    };
  });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  const result = await page.evaluate(async () => {
    const upload = await window.playClips.uploadPreparedWithRetryForSig(
      "play:race", { uploadFile: new Blob(["video"], { type: "video/mp4" }) }, "Clip",
      { originEvidence: { teamId: "team", seasonId: null } },
    );
    const jobs = await window.mediaUploadOutbox.pending("clip");
    return {
      upload, requests: window.uploadRequests, count: jobs.length,
      state: jobs[0]?.state, bytes: jobs[0] && await jobs[0].blob.text(),
    };
  });
  expect(result.upload).toMatchObject({ ok: false, queued: true });
  expect(result.upload.error).toContain("before the video upload");
  expect(result).toMatchObject({ requests: 0, count: 1, state: "blocked", bytes: "video" });
});

test("signal review keeps its original origin and reports a blocked upload", async ({ page }) => {
  await page.evaluate(() => {
    const data = {
      cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } },
    };
    window.STORAGE_KEYS = { CLIP_UPLOAD_QUEUE: "clipQueue", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.canEditUser = () => true;
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.mediaUploadOutbox.enqueue = async (job) => {
      window.heldSignalJob = job;
      return { id: "held", generation: "1", state: job.blocked ? "blocked" : "queued" };
    };
    window.uploadRequests = 0;
    window.fetch = async (url, opts) => {
      if (String(url).startsWith("/clips/manifest") && opts?.method === "POST") window.uploadRequests++;
      return new Response(JSON.stringify({ ok: true, clip: { id: "clip" } }), {
        headers: { "Content-Type": "application/json" },
      });
    };
    window.testToasts = [];
    window.showToast = (message, options) => window.testToasts.push({ message, type: options.type });
  });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  await page.addScriptTag({ url: "/js/signals.js" });
  await page.evaluate(() => {
    window._sigFindSummary = () => ({
      componentType: "formation", compareKey: "trips", componentLabel: "Formation", displayValue: "Trips",
    });
    window._sigProbeDuration = () => new Promise((resolve) => { window.finishSignalProbe = resolve; });
    window._sigRenderUploadReviewModal = () => {};
    window.renderSignals = () => {};
    _sigSelected = { componentType: "formation", compareKey: "trips" };
    window.signalReview = openSignalUploadReviewModal(new File(["video"], "signal.mp4", { type: "video/mp4" }));
  });
  await page.waitForFunction(() => typeof window.finishSignalProbe === "function");
  await page.evaluate(async () => {
    window.storageManager.set("cloud", { workspaceTeamId: "team", workspaceSeasonOrigin: null });
    window.finishSignalProbe(3);
    await window.signalReview;
    _sigPendingUpload.prepared = { uploadFile: _sigPendingUpload.file };
    await confirmSignalReviewedUpload();
  });
  const result = await page.evaluate(async () => ({
    requests: window.uploadRequests,
    origin: window.heldSignalJob?.originEvidence,
    blocked: window.heldSignalJob?.blocked,
    bytes: window.heldSignalJob && await window.heldSignalJob.blob.text(),
    toasts: window.testToasts,
  }));
  expect(result.requests).toBe(0);
  expect(result.origin).toEqual({ teamId: "team", seasonId: null });
  expect(result.blocked).toBe(true);
  expect(result.bytes).toBe("video");
  expect(result.toasts).toHaveLength(1);
  expect(result.toasts[0]).toMatchObject({ type: "warning" });
  expect(result.toasts[0].message).toContain("will not upload automatically");
});

for (const action of ["upload", "delete"]) {
  for (const timing of ["exclusive", "lock-loss"]) {
    test(`signal ${action} keeps its local follow-up behind the gate: ${timing}`, async ({ page, context }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
      await page.addScriptTag({ url: "/js/signals.js" });
      await page.evaluate(async (operation) => {
        window.canEditUser = () => true;
        const summary = { componentType: "formation", compareKey: "trips", componentLabel: "Formation", displayValue: "Trips" };
        window._sigFindSummary = () => summary;
        window._sigRenderUploadReviewModal = () => {};
        window.renderSignals = () => {};
        window.escapeHtml = (value) => value;
        window.showConfirm = async () => true;
        window.signalWrites = 0;
        window._sigUpsertRecord = () => { window.signalWrites++; };
        window._sigDeleteRecordIfEmpty = () => { window.signalWrites++; };
        window.signalToasts = [];
        window.showToast = (message, options) => window.signalToasts.push({ message, type: options.type });
        const pending = () => new Promise((resolve) => {
          window.finishSignalMedia = () => resolve({ ok: true, clip: {}, clips: [] });
        });
        window.playClips = { uploadPreparedWithRetryForSig: pending, removeForSig: pending };
        _sigSelected = { componentType: "formation", compareKey: "trips" };
        _sigPendingUpload = { summary, prepared: { uploadFile: new Blob(["video"]) }, stage: "ready" };
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.runSignal = () => operation === "upload" ? confirmSignalReviewedUpload() : deleteSignalClip("c1");
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      }, action);
      if (timing === "exclusive") {
        await page.evaluate(() => {
          window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
            window.protectedStarted = true;
            await new Promise((resolve) => { window.releaseProtected = resolve; });
          });
        });
        await page.waitForFunction(() => window.protectedStarted);
        await page.evaluate(() => runSignal());
        expect(await page.evaluate(() => typeof window.finishSignalMedia)).toBe("undefined");
        await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
      } else {
        await page.evaluate(() => { window.signalResult = runSignal(); });
        await page.waitForFunction(() => typeof window.finishSignalMedia === "function");
        expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
          .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
        const sibling = await context.newPage();
        await sibling.goto("/offline.html");
        await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.lost);
        await page.evaluate(async () => { window.finishSignalMedia(); await window.signalResult; });
        await sibling.close();
      }
      const state = await page.evaluate(() => ({
        writes: window.signalWrites, toasts: window.signalToasts, stage: _sigPendingUpload?.stage,
      }));
      expect(state.writes).toBe(0);
      expect(state.toasts.at(-1).type).toBe("error");
      if (action === "upload") expect(state.stage).toBe("ready");
    });
  }
}

test("signal review still reports a retryable queued upload", async ({ page }) => {
  await page.addScriptTag({ url: "/js/signals.js" });
  const result = await page.evaluate(async () => {
    window.canEditUser = () => true;
    window.playClips = { uploadPreparedWithRetryForSig: async () => ({ ok: true, queued: true }) };
    window._sigRenderUploadReviewModal = () => {};
    window.renderSignals = () => {};
    window.testToasts = [];
    window.showToast = (message, options) => window.testToasts.push({ message, type: options.type });
    _sigPendingUpload = {
      summary: { componentType: "formation", compareKey: "trips", componentLabel: "Formation", displayValue: "Trips" },
      prepared: { uploadFile: new Blob(["video"]) },
      originEvidence: null,
    };
    await confirmSignalReviewedUpload();
    return window.testToasts;
  });
  expect(result).toHaveLength(1);
  expect(result[0].type).toBe("info");
  expect(result[0].message).toContain("will upload automatically");
});

test("signal review keeps the selected file open when it cannot be queued", async ({ page }) => {
  await page.addScriptTag({ url: "/js/signals.js" });
  const result = await page.evaluate(async () => {
    window.canEditUser = () => true;
    window.playClips = { uploadPreparedWithRetryForSig: async () => { throw new Error("Cannot save video on this device."); } };
    window._sigRenderUploadReviewModal = () => {};
    window.testToasts = [];
    window.showToast = (message, options) => window.testToasts.push({ message, type: options.type });
    const blob = new Blob(["video"]);
    _sigPendingUpload = {
      summary: { componentType: "formation", compareKey: "trips", componentLabel: "Formation", displayValue: "Trips" },
      prepared: { uploadFile: blob },
      originEvidence: null,
    };
    await confirmSignalReviewedUpload();
    return {
      stage: _sigPendingUpload?.stage,
      bytes: await _sigPendingUpload.prepared.uploadFile.text(),
      toasts: window.testToasts,
    };
  });
  expect(result).toEqual({
    stage: "ready", bytes: "video",
    toasts: [{ type: "error", message: "Cannot save video on this device." }],
  });
});

for (const isNew of [false, true]) {
  for (const blocked of [false, true]) {
    test(`play editor ${isNew ? "new" : "existing"} clip reports ${blocked ? "held" : "retryable"} upload`, async ({ page }) => {
      await page.addScriptTag({ url: "/js/utils.js" });
      await page.addScriptTag({ url: "/js/playbook-editor.js" });
      await page.evaluate(({ isNew, blocked }) => {
        document.body.innerHTML = `<div id="peClipsList"></div><div id="peClipsCount"></div>
          <div id="peClipsActions"><button data-target="peClipFile"></button></div><input id="peClipFile" type="file">`;
        const data = {
          cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } },
        };
        window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud" };
        window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
        window.storageManager = {
          get: (key, fallback) => data[key] || fallback,
          set: (key, value) => { data[key] = value; },
        };
        window.showPrompt = () => new Promise((resolve) => { window.finishClipPrompt = resolve; });
        window.toasts = [];
        window.showToast = (message, options) => window.toasts.push({ message, type: options.type });
        window.playClips = {
          MAX_CLIPS: 3, canManage: () => true, sigForPlay: () => "play",
          list: async () => [],
          upload: async (play, file, label, options) => {
            window.uploadArgs = { label, origin: options.originEvidence };
            return blocked
              ? { ok: false, queued: true, error: "Origin changed." }
              : { ok: true, queued: true };
          },
        };
        _wirePlayEditorClips({ mediaId: "play" }, isNew);
      }, { isNew, blocked });
      await page.locator("#peClipFile").setInputFiles({
        name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("video"),
      });
      await page.waitForFunction(() => typeof window.finishClipPrompt === "function");
      await page.evaluate(() => {
        window.storageManager.set("cloud", { workspaceTeamId: "team", workspaceSeasonOrigin: null });
        window.finishClipPrompt("Clip");
      });
      if (isNew) {
        await page.waitForFunction(() => _pendingPlayEditorClips.length === 1);
        await page.evaluate(() => {
          window.toasts = [];
          _flushPendingPlayEditorMedia({ mediaId: "play" });
        });
      }
      await expect.poll(() => page.evaluate(() => window.toasts.length)).toBeGreaterThan(0);
      const result = await page.evaluate(() => ({
        upload: window.uploadArgs,
        toast: window.toasts.at(-1),
        enabled: !document.querySelector('[data-target="peClipFile"]').disabled,
      }));
      expect(result.upload).toEqual({ label: "Clip", origin: { teamId: "team", seasonId: null } });
      expect(result.toast.type).toBe(blocked ? "warning" : "info");
      expect(result.toast.message).toContain(blocked ? "will not upload automatically" : "will upload when");
      expect(result.enabled).toBe(true);
    });
  }
}

test("new play media failure asks the coach to keep the original file", async ({ page }) => {
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => {
    window.toasts = [];
    window.showToast = (message, options) => window.toasts.push({ message, type: options.type });
    window.playClips = { upload: async () => { throw new Error("Device storage unavailable."); } };
    _pendingPlayEditorClips = [{ file: new Blob(["video"]), label: "Clip", originEvidence: null }];
    _flushPendingPlayEditorMedia({ mediaId: "play" });
  });
  await expect.poll(() => page.evaluate(() => window.toasts.length)).toBe(1);
  const toast = await page.evaluate(() => window.toasts[0]);
  expect(toast.type).toBe("warning");
  expect(toast.message).toContain("Keep the original files");
  expect(toast.message).toContain("Device storage unavailable");
});

for (const kind of ["diagram", "clip"]) {
  test(`holds a queued ${kind} when origin changes after retry preflight`, async ({ page }) => {
    await page.evaluate(() => {
      // Let the explicit flush below own the retry, without a racing startup flush.
      window.appStartup = { queueTask: () => {} };
      const data = {
        cloud: { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } },
      };
      window.STORAGE_KEYS = {
        DIAGRAM_UPLOAD_QUEUE: "diagramQueue", CLIP_UPLOAD_QUEUE: "clipQueue", CLOUD_SYNC_SETTINGS: "cloud",
      };
      window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
      window.canEditUser = () => true;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      window.mediaUploadOutbox.checkLocalRetryOrigin = async () => {
        data.cloud = { workspaceTeamId: "team", workspaceSeasonOrigin: null };
        return { ok: true };
      };
      window.uploadRequests = 0;
      window.fetch = async (url, opts) => {
        if ((String(url).startsWith("/images/file") && opts?.method === "PUT") ||
            (String(url).startsWith("/clips/manifest") && opts?.method === "POST")) window.uploadRequests++;
        return new Response(JSON.stringify({ ok: true, published: true, version: "v1", clip: { id: "clip" } }), {
          headers: { "Content-Type": "application/json" },
        });
      };
    });
    await page.addScriptTag({ url: kind === "diagram" ? "/js/play-images.js" : "/js/play-clips.js" });
    const result = await page.evaluate(async (mediaKind) => {
      const job = await window.mediaUploadOutbox.enqueue({
        kind: mediaKind, target: "play:race", originEvidence: { teamId: "team", seasonId: null },
        blob: new Blob([mediaKind], { type: mediaKind === "diagram" ? "image/png" : "video/mp4" }),
      });
      const flushed = mediaKind === "diagram"
        ? await window.playImages.flushQueuedDiagramUploads()
        : await window.playClips.flushQueuedClipUploads();
      const held = await window.mediaUploadOutbox.get(job.id, { includeBlob: true });
      return { flushed, requests: window.uploadRequests, state: held?.state, bytes: held && await held.blob.text() };
    }, kind);
    expect(result.flushed.pushed).toBe(0);
    expect(result).toMatchObject({ requests: 0, state: "blocked", bytes: kind });
  });
}

test("retry origin checks the durable workspace journal and auth context", async ({ page }) => {
  await page.evaluate(() => {
    window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud" };
    window.authUser = { teamId: "a", role: "coach", username: "coach" };
    window.getCurrentAuthUser = () => window.authUser;
    window.testSettings = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } };
    window.testIntent = null;
    window.storageManager = {
      get: () => window.testSettings,
      migratePendingWorkspaceSyncLedger: async () => {},
      getPendingWorkspaceSyncLedger: async () => window.testIntent,
    };
  });
  await page.addScriptTag({ url: "/js/cloud-sync.js" });
  const result = await page.evaluate(async () => {
    const origin = { teamId: "a", seasonId: "s1" };
    const check = () => window.mediaUploadOutbox.checkLocalRetryOrigin(origin);
    const clean = await check();
    window.testIntent = { teamId: "a", intentId: "a".repeat(32), generation: 1, keys: ["playImages"], seasonOrigin: origin, seasonOriginConflict: true };
    const conflict = await check();
    window.testIntent = { teamId: "a", intentId: "a".repeat(32), generation: 1, keys: ["playImages"], seasonOrigin: origin, reviewRequired: true };
    const review = await check();
    window.testIntent = { teamId: "a", intentId: "a".repeat(32), generation: 1, keys: ["playImages"], seasonOrigin: null };
    const unknownJournal = await check();
    window.testIntent = { teamId: "a", intentId: "a".repeat(32), generation: 1, keys: ["playImages"], seasonOrigin: origin };
    const matchingJournal = await check();
    window.testIntent = { teamId: "a", generation: 1, keys: [], seasonOrigin: origin };
    const malformedJournal = await check();
    window.storageManager.getPendingWorkspaceSyncLedger = async () => { throw new Error("IDB unavailable"); };
    const unavailable = await check();
    window.storageManager.getPendingWorkspaceSyncLedger = async () => {
      window.authUser = { teamId: "b", role: "coach", username: "coach-b" };
      return null;
    };
    const switched = await check();
    return { clean, conflict, review, unknownJournal, matchingJournal, malformedJournal, unavailable, switched };
  });
  expect(result.clean.ok).toBe(true);
  expect(result.matchingJournal.ok).toBe(true);
  expect(result.conflict.ok).toBe(false);
  expect(result.review.ok).toBe(false);
  expect(result.unknownJournal.ok).toBe(false);
  expect(result.malformedJournal.ok).toBe(false);
  expect(result.unavailable).toMatchObject({ ok: false, retryable: true });
  expect(result.switched.ok).toBe(false);
});

test("in-flight health receipts block the local protected operation", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  await page.evaluate(async () => {
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.fetch = () => new Promise((resolve) => {
      window.finishReceipt = () => resolve(new Response("{}"));
    });
    await workspaceTabCoordinator.startWorkspaceTabLease();
    window.receiptJob = await mediaUploadOutbox.enqueue({
      kind: "clip", target: "receipt", originEvidence: { teamId: "team", seasonId: null },
      blob: new Blob(["original"]),
    });
  });
  expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
    .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
  await page.evaluate(() => window.finishReceipt());
  await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => "ready")
    .then((result) => result, (error) => error.code))).toBe("ready");
  expect(await page.evaluate(async () => (await mediaUploadOutbox.get(window.receiptJob.id, { includeBlob: true })).blob.text())).toBe("original");
});

test("observed lock loss during a health receipt preserves the local job", async ({ page, context, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  const warnings = [];
  page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
  await page.evaluate(async () => {
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.receiptCount = 0;
    window.fetch = () => {
      window.receiptCount++;
      return new Promise((resolve) => { window.finishReceipt = () => resolve(new Response("{}")); });
    };
    await workspaceTabCoordinator.startWorkspaceTabLease();
    window.receiptJob = await mediaUploadOutbox.enqueue({
      kind: "clip", target: "receipt", originEvidence: { teamId: "team", seasonId: null },
      blob: new Blob(["original"]),
    });
    window.lost = false;
    document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
  });
  const sibling = await context.newPage();
  await sibling.goto("/offline.html");
  await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
  await page.waitForFunction(() => window.lost);
  await page.evaluate(() => window.finishReceipt());
  await expect.poll(() => warnings.some((message) => message.includes("Media health receipt could not be reported"))).toBe(true);
  const state = await page.evaluate(async () => {
    const job = await mediaUploadOutbox.get(window.receiptJob.id, { includeBlob: true });
    return { state: job.state, bytes: await job.blob.text(), requests: window.receiptCount };
  });
  expect(state).toEqual({ state: "queued", bytes: "original", requests: 1 });
  await sibling.close();
});

for (const switchTo of ["different-team", "same-team"]) {
test(`deferred health receipt rechecks the job and session before resuming: ${switchTo}`, async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  await page.evaluate(async () => {
    window.authUser = { teamId: "a", username: "coach-a", role: "coach" };
    window.getCurrentAuthUser = () => window.authUser;
    window.receipts = [];
    window.fetch = async (url, opts = {}) => {
      if (String(url) === "/media/receipts") {
        window.receipts.push({ team: opts.headers["X-BC-Expected-Team"], body: JSON.parse(opts.body) });
      }
      return new Response("{}");
    };
    const job = await mediaUploadOutbox.enqueue({
      kind: "clip", target: "receipt", originEvidence: { teamId: "a", seasonId: null },
      blob: new Blob(["original"]),
    });
    window.jobId = job.id;
    await workspaceTabCoordinator.startWorkspaceTabLease();
    window.receipts = [];
    window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
      window.protectedStarted = true;
      await new Promise((resolve) => { window.releaseProtected = resolve; });
    });
  });
  await page.waitForFunction(() => window.protectedStarted);
  await page.evaluate(async (nextSession) => {
    await mediaUploadOutbox.restorePendingWorkspaceStatus();
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("bcoffense-media-upload-outbox");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction("jobs", "readwrite");
      const store = tx.objectStore("jobs");
      const request = store.get(window.jobId);
      request.onsuccess = () => store.put({ ...request.result, state: "blocked", lastError: "Needs review" });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (args[0] === window.jobId) {
        request.transaction.addEventListener("complete", () => { window.deferredReadDone = true; });
        IDBObjectStore.prototype.get = get;
      }
      return request;
    };
    window.authUser = { teamId: nextSession === "different-team" ? "b" : "a", username: "coach-b", role: "coach" };
    window.releaseProtected();
    await window.protectedTask;
  }, switchTo);
  await page.waitForFunction(() => window.deferredReadDone);
  expect(await page.evaluate(() => window.receipts)).toEqual([]);
  await page.evaluate(() => {
    window.authUser = { teamId: "a", username: "coach-a", role: "coach" };
    window.dispatchEvent(new Event("bc-auth-context-changed"));
  });
  await expect.poll(() => page.evaluate(() => window.receipts.length)).toBe(1);
  const result = await page.evaluate(async () => ({
    receipt: window.receipts[0],
    bytes: await (await mediaUploadOutbox.get(window.jobId, { includeBlob: true })).blob.text(),
  }));
  expect(result.receipt.team).toBe("a");
  expect(result.receipt.body).toMatchObject({ state: "blocked", lastError: "Needs review" });
  expect(result.bytes).toBe("original");
});
}

test("deleted deferred receipt jobs are not reported", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  await page.evaluate(async () => {
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.receiptCount = 0;
    window.fetch = async () => { window.receiptCount++; return new Response("{}"); };
    const job = await mediaUploadOutbox.enqueue({
      kind: "clip", target: "receipt", originEvidence: { teamId: "team", seasonId: null },
      blob: new Blob(["original"]),
    });
    await workspaceTabCoordinator.startWorkspaceTabLease();
    window.receiptCount = 0;
    window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
      window.protectedStarted = true;
      await new Promise((resolve) => { window.releaseProtected = resolve; });
    });
    window.jobId = job.id;
  });
  await page.waitForFunction(() => window.protectedStarted);
  await page.evaluate(async () => {
    await mediaUploadOutbox.restorePendingWorkspaceStatus();
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("bcoffense-media-upload-outbox");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction("jobs", "readwrite");
      tx.objectStore("jobs").delete(window.jobId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (args[0] === window.jobId) {
        request.transaction.addEventListener("complete", () => { window.deferredReadDone = true; });
        IDBObjectStore.prototype.get = get;
      }
      return request;
    };
    window.releaseProtected();
    await window.protectedTask;
  });
  await page.waitForFunction(() => window.deferredReadDone);
  expect(await page.evaluate(() => window.receiptCount)).toBe(0);
});

test("health receipt failure is reported without losing the queued file", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(browserName === "webkit", "Playwright WebKit cannot persist the Blob in this environment.");
  const warnings = [];
  page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
  const bytes = await page.evaluate(async () => {
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.fetch = async () => { throw new Error("offline"); };
    const job = await mediaUploadOutbox.enqueue({
      kind: "clip", target: "receipt", originEvidence: { teamId: "team", seasonId: null },
      blob: new Blob(["original"]),
    });
    return (await mediaUploadOutbox.get(job.id, { includeBlob: true })).blob.text();
  });
  expect(bytes).toBe("original");
  await expect.poll(() => warnings.some((message) => message.includes("Media health receipt could not be reported"))).toBe(true);
});

test("health receipts are sent only for the current matching team", async ({ page }) => {
  const result = await page.evaluate(async () => {
    window.authTeam = "a";
    window.getCurrentAuthUser = () => ({ teamId: window.authTeam, role: "coach" });
    window.receipts = [];
    window.fetch = (url, opts = {}) => {
      if (String(url) === "/media/receipts") {
        window.receipts.push({ team: opts.headers["X-BC-Expected-Team"], state: JSON.parse(opts.body).state });
      }
      return Promise.resolve(new Response("{}"));
    };
    const same = await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "same", originEvidence: { teamId: "a", seasonId: null }, blob: new Blob(["a"]),
    });
    await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "unknown", blob: new Blob(["unknown"]),
    });
    await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "foreign", originEvidence: { teamId: "b", seasonId: null }, blob: new Blob(["b"]),
    });
    await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "review", originEvidence: { teamId: "a", seasonId: null },
      blob: new Blob(["review"]), blocked: true, lastError: "Needs review",
    });
    window.authTeam = "b";
    await window.mediaUploadOutbox.markComplete(same.id, {}, { generation: same.generation });
    return window.receipts;
  });
  expect(result).toEqual([{ team: "a", state: "queued" }, { team: "a", state: "blocked" }]);
});

test("the workspace retry leaves review-only media blocked", async ({ page }) => {
  const result = await page.evaluate(async () => {
    let retry;
    window.queueWorkspaceSyncJob = (_kind, _name, options) => {
      retry = options.retry;
      return "media:durable-upload-outbox";
    };
    window.failWorkspaceSyncJob = () => {};
    window.playImages = { flushQueuedDiagramUploads: async () => {} };
    window.playClips = { flushQueuedClipUploads: async () => {} };
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "review", blob: new Blob(["original"]),
      blocked: true, lastError: "Needs review",
    });
    await window.mediaUploadOutbox.refreshHealth();
    await retry();
    const retained = await window.mediaUploadOutbox.get(job.id, { includeBlob: true });
    return { state: retained.state, error: retained.lastError, bytes: await retained.blob.text() };
  });
  expect(result).toEqual({ state: "blocked", error: "Needs review", bytes: "original" });
});

for (const kind of ["diagram", "clip"]) {
  test(`${kind} retries retain foreign and unknown jobs without sending them`, async ({ page }) => {
    await page.evaluate(() => {
      const data = {};
      window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips" };
      window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
      window.canEditUser = () => true;
      window.mediaUploadOutbox.checkWorkspaceJournal = async () => true;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      data.cloud = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } };
      window.mediaRequests = [];
      window.fetch = (url, opts = {}) => {
        if (String(url).startsWith("/images/file") || String(url).startsWith("/clips/manifest")) {
          window.mediaRequests.push({ url: String(url), team: opts.headers["X-BC-Expected-Team"] });
          return Promise.resolve(new Response(JSON.stringify({
            ok: true, published: true, version: "v1", clip: { id: "c1" },
          }), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      };
    });
    await page.addScriptTag({ url: kind === "diagram" ? "/js/play-images.js" : "/js/play-clips.js" });
    const result = await page.evaluate(async (mediaKind) => {
      for (const [target, originEvidence] of [
        ["foreign", { teamId: "b", seasonId: "s1" }],
        ["old", { teamId: "a", seasonId: "s0" }],
        ["unknown", null],
        ["current", { teamId: "a", seasonId: "s1" }],
      ]) {
        await window.mediaUploadOutbox.enqueue({
          kind: mediaKind, target, originEvidence,
          blob: new Blob([target], { type: mediaKind === "diagram" ? "image/png" : "video/mp4" }),
        });
      }
      const flushed = mediaKind === "diagram"
        ? await window.playImages.flushQueuedDiagramUploads()
        : await window.playClips.flushQueuedClipUploads();
      const jobs = await window.mediaUploadOutbox.pending(mediaKind);
      return {
        pushed: flushed.pushed, requests: window.mediaRequests,
        retained: await Promise.all(jobs.map(async (job) => ({ state: job.state, bytes: await job.blob.text() }))),
      };
    }, kind);
    expect(result.pushed).toBe(1);
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0]).toMatchObject({ team: "a" });
    expect(result.retained).toEqual(expect.arrayContaining([
      { state: "blocked", bytes: "foreign" },
      { state: "blocked", bytes: "old" },
      { state: "blocked", bytes: "unknown" },
    ]));
  });

  test(`${kind} retains a successful upload if the local team changes before its response`, async ({ page }) => {
    await page.evaluate(() => {
      const data = {};
      window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips" };
      window.authTeam = "a";
      window.getCurrentAuthUser = () => ({ teamId: window.authTeam, role: "coach" });
      window.canEditUser = () => true;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      data.cloud = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } };
      window.fetch = (url, opts = {}) => {
        if (String(url).startsWith("/images/file") || String(url).startsWith("/clips/manifest")) {
          window.requestTeam = opts.headers["X-BC-Expected-Team"];
          return new Promise((resolve) => {
            window.finishMediaUpload = () => resolve(new Response(JSON.stringify({
              ok: true, published: true, version: "v1", clip: { id: "c1" },
            }), { status: 200, headers: { "Content-Type": "application/json" } }));
          });

        }
        return Promise.resolve(new Response("{}", { status: 200 }));
      };
    });
    await page.addScriptTag({ url: kind === "diagram" ? "/js/play-images.js" : "/js/play-clips.js" });
    await page.evaluate((mediaKind) => {
      const blob = new Blob(["source"], { type: mediaKind === "diagram" ? "image/png" : "video/mp4" });
      window.testUpload = mediaKind === "diagram"
        ? window.playImages.pushRemote({ mediaId: "same-play" }, blob)
        : window.playClips.uploadPreparedWithRetryForSig("same-play", blob, "clip");
    }, kind);
    await page.waitForFunction(() => typeof window.finishMediaUpload === "function", null, { timeout: 5000 });
    await page.evaluate(async (mediaKind) => {
      if (mediaKind === "diagram") {
        await window.mediaUploadOutbox.enqueue({
          kind: "diagram", target: "same-play",
          originEvidence: { teamId: "a", seasonId: "s1" }, blob: new Blob(["newer"]),
        });
      }
      window.authTeam = "b";
      window.storageManager.set("cloud", { workspaceTeamId: "b", workspaceSeasonOrigin: { teamId: "b", seasonId: "s2" } });
      window.finishMediaUpload();
    }, kind);
    const result = await page.evaluate(async (mediaKind) => {
      const upload = await window.testUpload;
      const jobs = await window.mediaUploadOutbox.pending(mediaKind);
      return {
        upload, team: window.requestTeam,
        jobs: await Promise.all(jobs.map(async (job) => ({ state: job.state, bytes: await job.blob.text() }))),
      };
    }, kind);
    expect(result.upload).toMatchObject({ ok: false, queued: true });
    expect(result.team).toBe("a");
    expect(result.jobs).toContainEqual({ state: "blocked", bytes: "source" });
    if (kind === "diagram") expect(result.jobs).toContainEqual({ state: "queued", bytes: "newer" });
  });

  test(`${kind} retains an upload rejected by the server's team check`, async ({ page }) => {
    await page.evaluate(() => {
      const data = {};
      const enqueue = window.mediaUploadOutbox.enqueue;
      window.mediaUploadOutbox.enqueue = async (input) => {
        const job = await enqueue(input);
        window.initialMediaState = job.state;
        return job;
      };
      window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips" };
      window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
      window.canEditUser = () => true;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      data.cloud = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } };
      window.fetch = (url) => {
        if (String(url).startsWith("/images/file") || String(url).startsWith("/clips/manifest")) {
          return Promise.resolve(new Response(JSON.stringify({
            ok: false, code: "BC_MEDIA_TEAM_CONTEXT_CHANGED", error: "Team session changed.",
          }), { status: 409, headers: { "Content-Type": "application/json" } }));
        }
        return Promise.resolve(new Response("{}"));
      };
    });
    await page.addScriptTag({ url: kind === "diagram" ? "/js/play-images.js" : "/js/play-clips.js" });
    const result = await page.evaluate(async (mediaKind) => {
      const blob = new Blob(["original"], { type: mediaKind === "diagram" ? "image/png" : "video/mp4" });
      const upload = mediaKind === "diagram"
        ? await window.playImages.pushRemote({ mediaId: "play" }, blob)
        : await window.playClips.uploadPreparedWithRetryForSig("play", blob, "clip");
      const jobs = await window.mediaUploadOutbox.pending(mediaKind);
      return { upload, initialState: window.initialMediaState, state: jobs[0].state, bytes: await jobs[0].blob.text() };
    }, kind);
    expect(result.upload).toMatchObject({ ok: false, queued: true });
    expect(result.initialState).toBe("blocked");
    expect(result.state).toBe("blocked");
    expect(result.bytes).toBe("original");
  });
}

test("a failed diagram queue mirror cannot retry a review-only upload", async ({ page }) => {
  await page.evaluate(() => {
    const data = {
      cloud: { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } },
    };
    window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams" };
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: () => { throw new Error("Queue mirror unavailable"); },
    };
    window.fetch = (url) => String(url).startsWith("/images/file")
      ? Promise.resolve(new Response(JSON.stringify({
        ok: false, code: "BC_MEDIA_TEAM_CONTEXT_CHANGED", error: "Team session changed.",
      }), { status: 409, headers: { "Content-Type": "application/json" } }))
      : Promise.resolve(new Response("{}"));
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  const result = await page.evaluate(async () => {
    let error = "";
    try {
      await window.playImages.pushRemote(
        { mediaId: "play" }, new Blob(["original"], { type: "image/png" }),
      );
    } catch (err) {
      error = err.message;
    }
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    return {
      error,
      jobs: await Promise.all(jobs.map(async (job) => ({ state: job.state, bytes: await job.blob.text() }))),
    };
  });
  expect(result).toEqual({
    error: "Queue mirror unavailable",
    jobs: [{ state: "blocked", bytes: "original" }],
  });
});

for (const { status, code, state } of [
  { status: 409, code: "BC_CLIP_LEGACY_WRITE_FROZEN", state: "blocked" },
  { status: 503, code: "", state: "queued" },
]) {
  test(`video retains its bytes when clip coordination returns ${status}`, async ({ page }) => {
    await page.evaluate(({ status, code }) => {
      const data = {};
      window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", CLIP_UPLOAD_QUEUE: "clips" };
      window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
      window.canEditUser = () => true;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      data.cloud = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: null } };
      window.fetch = () => Promise.resolve(new Response(JSON.stringify({
        ok: false, code, error: "Video changes could not be saved.",
      }), { status, headers: { "Content-Type": "application/json" } }));
    }, { status, code });
    await page.addScriptTag({ url: "/js/play-clips.js" });
    const result = await page.evaluate(async () => {
      const blob = new Blob(["retained"], { type: "video/mp4" });
      const upload = await window.playClips.uploadPreparedWithRetryForSig("play", blob, "clip", { skipExistingCheck: true });
      const [job] = await window.mediaUploadOutbox.pending("clip");
      return { upload, state: job.state, bytes: await job.blob.text() };
    });
    expect(result.upload).toMatchObject({ queued: true });
    expect(result.state).toBe(state);
    expect(result.bytes).toBe("retained");
  });
}

for (const knownOrigin of [true, false]) {
  test(`diagram stays blocked when the server fences its ${knownOrigin ? "recorded" : "unknown"} season`, async ({ page }) => {
    await page.evaluate((known) => {
      const data = {};
      window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams" };
      window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
      window.canEditUser = () => true;
      window.syncFailures = [];
      window.queueWorkspaceSyncJob = () => "media:diagram-auto-upload";
      window.failWorkspaceSyncJob = (key, error, options) => window.syncFailures.push({ key, label: options.label, retry: options.retry });
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      if (known) data.cloud = { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: null } };
      window.uploadRequests = 0;
      window.fetch = (url, options) => { if (String(url).startsWith("/images/file") && options?.method === "PUT") window.uploadRequests += 1; return Promise.resolve(new Response(JSON.stringify({
        ok: false, code: "BC_DIAGRAM_SEASON_FENCE_REQUIRED", error: "Diagram changes are paused.",
      }), { status: 409, headers: { "Content-Type": "application/json" } })); };
    }, knownOrigin);
    await page.addScriptTag({ url: "/js/play-images.js" });
    const result = await page.evaluate(async () => {
      const upload = await window.playImages.pushRemote({ mediaId: "play" }, new Blob(["source"], { type: "image/png" }));
      await window.playImages.flushQueuedDiagramUploads();
      const [job] = await window.mediaUploadOutbox.pending("diagram");
      return { upload, state: job.state, bytes: await job.blob.text(), origin: job.originEvidence, requests: window.uploadRequests, failures: window.syncFailures };
    });
    expect(result.upload).toMatchObject({ ok: false, queued: true, blocked: true });
    expect(result.state).toBe("blocked");
    expect(result.bytes).toBe("source");
    expect(result.origin).toEqual(knownOrigin ? { teamId: "a", seasonId: null } : null);
    expect(result.requests).toBe(1);
    expect(result.failures).toContainEqual({ key: "media:diagram-auto-upload", label: "Diagram needs review — keep this device", retry: null });
  });
}

test("the editor tells coaches that a held diagram will not retry automatically", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.evaluate(() => {
    document.body.innerHTML = '<div><input id="peImageFile" type="file"><div id="peImagePreview"></div><button id="peImageRemoveBtn"></button></div>';
    window.toasts = [];
    window.showToast = (message) => window.toasts.push(message);
    window.escapeHtml = (value) => String(value);
    window.playSignature = () => "play";
    window.playImages = {
      compress: async (file) => file,
      set: async () => {},
      pushRemote: async () => ({ ok: false, queued: true, blocked: true }),
    };
  });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => window._wirePlayEditorImage({ mediaId: "play" }, false));
  await page.locator("#peImageFile").setInputFiles({
    name: "diagram.png", mimeType: "image/png", buffer: Buffer.from("diagram"),
  });
  await expect.poll(() => page.evaluate(() => window.toasts.at(-1))).toContain("will not upload automatically");
});

test("the editor shows a diagram removal failure", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.evaluate(() => {
    document.body.innerHTML = '<div><input id="peImageFile" type="file"><div id="peImagePreview"></div><button id="peImageRemoveBtn">Remove</button></div>';
    window.toasts = [];
    window.showToast = (message) => window.toasts.push(message);
    window.showConfirm = async () => true;
    window.playSignature = () => "play";
    window.escapeHtml = (value) => String(value);
    window.ensurePlayImageUrl = async () => "data:image/png;base64,";
    window.playImages = { ensureUrlForPlay: async () => "data:image/png;base64," };
    window.deletePlayImage = async () => { throw new Error("Keep the local image."); };
  });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => window._wirePlayEditorImage({ mediaId: "play" }, false));
  await page.locator("#peImageRemoveBtn").click();
  await expect.poll(() => page.evaluate(() => window.toasts.at(-1))).toBe("Keep the local image.");
});

for (const switchTeam of [false, true]) {
  test(`archived diagram review ${switchTeam ? "stops when the team changes" : "only previews the captured evidence"}`, async ({ page }) => {
    await page.evaluate((switchTeam) => {
      window.team = "a";
      window.getCurrentAuthUser = () => ({ teamId: window.team, role: "coach" });
      window.escapeAttr = (text) => String(text).replace(/"/g, "&quot;");
      window.escapeHtml = (text) => String(text);
      window.messages = [];
      window.showToast = (message) => window.messages.push(message);
      window.showModal = async (message) => window.messages.push(message);
      window.showChoice = async (message) => { window.messages.push(message); return "close"; };
      window.showListPicker = async (_message, items) => items[0].value;
      window.requests = [];
      window.fetch = async (url, opts) => {
        window.requests.push({ url: String(url), team: opts.headers["X-BC-Expected-Team"], method: opts.method || "GET" });
        if (String(url).includes("offset=")) {
          return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
        }
        if (String(url).includes("season-diagram")) {
          if (switchTeam) window.team = "b";
          return new Response(new Blob(["image"], { type: "image/png" }), { headers: { "X-BC-Archive-Ownership": "unverified" } });
        }
        return new Response(JSON.stringify({
          ok: true, workspace: { playbook: JSON.stringify([{ formation: "Trips", play: "Sweep", mediaId: "play:1" }]) },
        }));
      };
    }, switchTeam);
    await page.addScriptTag({ url: "/js/playbook-import.js" });
    const result = await page.evaluate(async () => {
      await window.reviewArchivedSeasonDiagram();
      return { messages: window.messages, requests: window.requests };
    });
    expect(result.requests).toHaveLength(3);
    expect(result.requests.every((request) => request.team === "a" && request.method === "GET")).toBe(true);
    expect(result.requests[2].url).toContain("seasonId=past&mediaId=play%3A1");
    if (switchTeam) {
      expect(result.messages.at(-1)).toContain("team session changed");
      expect(result.messages.join(" ")).not.toContain("<img");
    } else {
      expect(result.messages.at(-1)).toContain("not proof it belongs to this play");
      expect(result.messages.at(-1)).toContain("Trips Sweep");
      expect(result.messages.at(-1)).toContain("<img");
    }
  });
}

test("archived review renders a real image in the standard modal", async ({ page }) => {
  await page.addStyleTag({ url: "/css/playbook.css" });
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/dom-helpers.js" });
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.showListPicker = async (_message, items) => items[0].value;
    window.fetch = async (url) => {
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      if (String(url).includes("season-diagram")) {
        const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lxcAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
        return new Response(new Blob([bytes], { type: "image/png" }), { headers: { "X-BC-Archive-Ownership": "unverified" } });
      }
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"play":"Sweep","mediaId":"play"}]' } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  await page.evaluate(() => { window.reviewArchivedSeasonDiagram(); });
  const image = page.locator(".custom-modal .pb-archive-diagram-preview img");
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("alt", "Archived diagram for review");
  await expect(page.locator(".custom-modal-body")).toContainText("not proof it belongs to this play");
  await expect(page.getByRole("button", { name: "Download image" })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
});

test("archived video review renders controls without attaching or publishing", async ({ page }) => {
  await page.addStyleTag({ url: "/css/playbook.css" });
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/dom-helpers.js" });
  await page.evaluate(async () => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach", username: "coach" });
    window.showListPicker = async (_message, items) => items[0].value;
    window.requests = [];
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext("2d");
    ctx.fillRect(0, 0, 16, 16);
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const recorded = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    for (let frame = 0; frame < 8; frame++) {
      ctx.fillStyle = frame % 2 ? "red" : "blue";
      ctx.fillRect(0, 0, 16, 16);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    recorder.stop();
    await recorded;
    stream.getTracks().forEach((track) => track.stop());
    const clip = new Blob(chunks, { type: "video/webm" });
    window.fetch = async (url, opts) => {
      window.requests.push({ url: String(url), team: opts.headers["X-BC-Expected-Team"], method: opts.method || "GET" });
      if (String(url).includes("offset=")) return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      if (String(url).includes("season-clip") && String(url).includes("&id=")) {
        return new Response(clip, { headers: { "X-BC-Archive-Ownership": "unverified" } });
      }
      if (String(url).includes("season-clip")) return new Response(JSON.stringify({ ok: true, ownershipVerified: false, clips: [{ id: "clip", label: "Video", receiptPresent: true }] }));
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"play":"Sweep","mediaId":"play"}]' } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  await page.evaluate(() => { window.reviewArchivedSeasonVideo(); });
  const video = page.locator(".custom-modal video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("controls", "");
  await expect(video).toHaveAttribute("src", /^blob:/);
  await video.evaluate((element) => element.play());
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
  await expect(page.locator(".custom-modal-body")).toContainText("not proof it belongs to this play");
  await expect(page.locator(".custom-modal-body")).toContainText("does not attach or publish");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  const requests = await page.evaluate(() => window.requests);
  expect(requests).toHaveLength(4);
  expect(requests.every((item) => item.method === "GET" && item.team === "a")).toBe(true);
});

for (const change of ["team", "user", "receipt"]) {
  test(`archived video review stops for ${change} change`, async ({ page }) => {
    await page.evaluate((change) => {
      window.user = { teamId: "a", role: "coach", username: "first" };
      window.getCurrentAuthUser = () => window.user;
      window.showListPicker = async (_message, items) => items[0].value;
      window.messages = [];
      window.showToast = (message) => window.messages.push(message);
      window.showModal = async (message) => window.messages.push(message);
      window.requests = [];
      window.fetch = async (url) => {
        window.requests.push(String(url));
        if (String(url).includes("offset=")) return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
        if (String(url).includes("season-clip")) {
          if (change === "team") window.user = { ...window.user, teamId: "b" };
          if (change === "user") window.user = { ...window.user, username: "second" };
          return new Response(JSON.stringify({ ok: true, ownershipVerified: false, clips: [{ id: "clip", label: "Video", receiptPresent: false }] }));
        }
        return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"play":"Sweep","mediaId":"play"}]' } }));
      };
    }, change);
    await page.addScriptTag({ url: "/js/playbook-import.js" });
    const result = await page.evaluate(async () => {
      await window.reviewArchivedSeasonVideo();
      return { messages: window.messages, requests: window.requests };
    });
    expect(result.requests).toHaveLength(3);
    expect(result.messages.at(-1)).toContain(change === "receipt" ? "cannot be previewed" : "session changed");
  });
}

test("archived diagram review downloads the reviewed bytes without changing media", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/dom-helpers.js" });
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.showListPicker = async (_message, items) => items[0].value;
    window.requests = [];
    window.fetch = async (url, opts) => {
      window.requests.push({ url: String(url), method: opts.method || "GET", team: opts.headers["X-BC-Expected-Team"] });
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      if (String(url).includes("season-diagram")) {
        return new Response(new Blob(["archived diagram bytes"], { type: "image/png" }), { headers: { "X-BC-Archive-Ownership": "unverified" } });
      }
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"play":"Sweep","mediaId":"play"}]' } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  await page.evaluate(() => { window.reviewArchivedSeasonDiagram(); });
  await expect(page.locator(".custom-modal-body")).toContainText("Downloading does not attach or publish");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download image" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("bcoffense-archived-diagram.png");
  const contents = require("node:fs").readFileSync(await download.path(), "utf8");
  expect(contents).toBe("archived diagram bytes");
  const requests = await page.evaluate(() => window.requests);
  expect(requests).toHaveLength(3);
  expect(requests.every((request) => request.team === "a" && request.method === "GET")).toBe(true);
});

test("archived diagram download is cancelled if the team changes during review", async ({ page }) => {
  await page.evaluate(() => {
    window.team = "a";
    window.getCurrentAuthUser = () => ({ teamId: window.team });
    window.escapeAttr = (text) => String(text).replace(/"/g, "&quot;");
    window.escapeHtml = (text) => String(text);
    window.messages = [];
    window.showToast = (message) => window.messages.push(message);
    window.showListPicker = async (_message, items) => items[0].value;
    window.showChoice = async () => { window.team = "b"; return "download"; };
    window.fetch = async (url) => {
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      if (String(url).includes("season-diagram")) {
        return new Response(new Blob(["image"], { type: "image/png" }), { headers: { "X-BC-Archive-Ownership": "unverified" } });
      }
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"play":"Sweep","mediaId":"play"}]' } }));
    };
    window.clicks = 0;
    HTMLAnchorElement.prototype.click = () => { window.clicks++; };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  const result = await page.evaluate(async () => {
    await window.reviewArchivedSeasonDiagram();
    return { messages: window.messages, clicks: window.clicks };
  });
  expect(result.clicks).toBe(0);
  expect(result.messages.at(-1)).toContain("team session changed");
});

test("archived diagram review rejects a response without its ownership warning", async ({ page }) => {
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a" });
    window.messages = [];
    window.showToast = (message) => window.messages.push(message);
    window.showListPicker = async (_message, items) => items[0].value;
    window.showChoice = async () => { throw new Error("Unverified response must not be shown"); };
    window.fetch = async (url) => {
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      if (String(url).includes("season-diagram")) {
        return new Response(new Blob(["image"], { type: "image/png" }));
      }
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"play":"Sweep","mediaId":"play"}]' } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  const messages = await page.evaluate(async () => {
    await window.reviewArchivedSeasonDiagram();
    return window.messages;
  });
  expect(messages.at(-1)).toContain("response could not be verified");
});

test("archived plays can be reviewed across pages without changing the current playbook", async ({ page }) => {
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/dom-helpers.js" });
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.plays = [{ id: "current", play: "Current play" }];
    window.requests = [];
    window.fetch = async (url, opts) => {
      window.requests.push({ url: String(url), team: opts.headers["X-BC-Expected-Team"], method: opts.method || "GET" });
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      const playbook = Array.from({ length: 51 }, (_, index) => ({
        id: `old-${index}`, formation: "Trips", play: `Play ${index}`,
        keyPlayer1: "H", notes: index === 50 ? "<img src=x onerror=alert(1)>" : "",
      }));
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: JSON.stringify(playbook) } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  await page.evaluate(() => { window.reviewArchivedSeasonPlays(); });
  await page.getByRole("button", { name: "Past", exact: true }).click();
  await expect(page.getByText("This does not import or change anything.")).toBeVisible();
  await page.getByRole("button", { name: "More plays", exact: true }).click();
  await page.getByRole("button", { name: "Trips Play 50", exact: true }).click();
  const body = page.locator(".custom-modal-body").filter({ hasText: "Read-only review" });
  await expect(body).toContainText("Play: Play 50");
  await expect(body).toContainText("Key positions: H");
  await expect(body).toContainText("<img src=x onerror=alert(1)>");
  await expect(body.locator("img")).toHaveCount(0);
  await page.locator(".custom-modal-btn").filter({ hasText: "OK" }).click();
  await expect(page.getByRole("button", { name: "Trips Play 50", exact: true }).last()).toBeVisible();
  await page.locator(".custom-modal-cancel").last().click();
  const result = await page.evaluate(() => ({ plays: window.plays, requests: window.requests }));
  expect(result.plays).toEqual([{ id: "current", play: "Current play" }]);
  expect(result.requests).toHaveLength(2);
  expect(result.requests.every((request) => request.team === "a" && request.method === "GET")).toBe(true);
});

test("archived play review stops when the team changes during selection", async ({ page }) => {
  await page.evaluate(() => {
    window.team = "a";
    window.getCurrentAuthUser = () => ({ teamId: window.team });
    window.messages = [];
    window.showToast = (message) => window.messages.push(message);
    window.showModal = async (message) => window.messages.push(message);
    window.showListPicker = async (_message, items) => {
      window.team = "b";
      return items[0].value;
    };
    window.requests = [];
    window.fetch = async (url) => {
      window.requests.push(String(url));
      return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  const result = await page.evaluate(async () => {
    await window.reviewArchivedSeasonPlays();
    return { messages: window.messages, requests: window.requests };
  });
  expect(result.requests).toHaveLength(1);
  expect(result.messages.at(-1)).toContain("team session changed");
});

async function loadSeasonImportPicker(page) {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../index.html"), "utf8");
  await page.evaluate((shell) => {
    const template = new DOMParser().parseFromString(shell, "text/html").getElementById("pbSeasonPlanSelection");
    document.body.append(document.importNode(template, true));
  }, html);
}

test("season import preview selects archived plays without saving or publishing", async ({ page }) => {
  await loadSeasonImportPicker(page);
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.plays = [{ id: "old-0", play: "Current play" }];
    window.requests = [];
    window.fetch = async (url, opts) => {
      window.requests.push({ url: String(url), team: opts.headers["X-BC-Expected-Team"], method: opts.method || "GET" });
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      return new Response(JSON.stringify({ ok: true, season: { id: "past", workspaceRevision: "a".repeat(64) }, workspace: { playbook: JSON.stringify([
        { id: "old-0", play: "Already present" },
        { id: "old-1", play: "Import candidate", keyPlayerName1: "Old player", notes: "Review" },
        { play: "Missing identity" },
        ...Array.from({ length: 51 }, (_, i) => ({ id: `extra-${i}`, play: `Extra call ${i}` })),
      ]) } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  await page.evaluate(() => { window.previewArchivedSeasonImport(); });
  await page.getByRole("button", { name: "Past", exact: true }).click();
  const group = page.getByRole("group", { name: "Archived plays" });
  await group.getByLabel("Select all matching").check();
  await group.getByLabel("Results page").selectOption("1");
  await expect(group.getByLabel("Extra call 50", { exact: true })).toBeChecked();
  await group.getByRole("searchbox").fill("Extra");
  await group.getByLabel("Select all matching").uncheck();
  await expect(group.getByRole("status")).toHaveText("3 selected · 51 matching");
  await page.getByRole("button", { name: "Preview selected plays", exact: true }).click();
  const body = page.locator(".custom-modal-body").filter({ hasText: "could be imported" });
  await expect(body).toContainText("1 could be imported; 1 already present, 1 missing identity, 0 invalid.");
  await expect(body).toContainText("no plays or media were imported");
  await expect(body).toContainText("notes and player rules still need review");
  const result = await page.evaluate(() => ({ plays: window.plays, requests: window.requests }));
  expect(result.plays).toEqual([{ id: "old-0", play: "Current play" }]);
  expect(result.requests).toHaveLength(2);
  expect(result.requests.every((request) => request.team === "a" && request.method === "GET")).toBe(true);
});

test("season import preview stops if the current playbook changes during selection", async ({ page }) => {
  await loadSeasonImportPicker(page);
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.plays = [{ id: "current", play: "Current" }];
    window.messages = [];
    window.showToast = (message) => window.messages.push(message);
    window.showModal = async (message) => window.messages.push(message);
    window.showListPicker = async (_message, items) => items[0].value;
    window.showChoice = async () => {
      window.plays.push({ id: "new", play: "Changed" });
      return "preview";
    };
    window.fetch = async (url) => new Response(JSON.stringify(
      String(url).includes("offset=")
        ? { ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }
        : { ok: true, season: { id: "past", workspaceRevision: "a".repeat(64) }, workspace: { playbook: '[{"id":"old","play":"Old"}]' } },
    ));
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  const result = await page.evaluate(async () => {
    await window.previewArchivedSeasonImport();
    return { plays: window.plays, messages: window.messages };
  });
  expect(result.plays).toEqual([{ id: "current", play: "Current" }, { id: "new", play: "Changed" }]);
  expect(result.messages.at(-1)).toContain("current playbook changed");
});

for (const badArchive of ["season", "revision"]) {
  test(`season import preview rejects an invalid archive ${badArchive}`, async ({ page }) => {
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.evaluate((invalid) => {
      window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
      window.plays = [];
      window.messages = [];
      window.showToast = (message) => window.messages.push(message);
      window.showListPicker = async (_message, items) =>
        items.find((item) => item.value.preview)?.value || items[0].value;
      window.fetch = async (url) => new Response(JSON.stringify(
        String(url).includes("offset=")
          ? { ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }
          : {
              ok: true,
              season: { id: invalid === "season" ? "other" : "past", workspaceRevision: invalid === "revision" ? "bad" : "a".repeat(64) },
              workspace: { playbook: '[{"id":"old","play":"Old"}]' },
            },
      ));
    }, badArchive);
    await page.addScriptTag({ url: "/js/playbook-import.js" });
    const result = await page.evaluate(async () => {
      await window.previewArchivedSeasonImport();
      return { plays: window.plays, messages: window.messages };
    });
    expect(result.plays).toEqual([]);
    expect(result.messages.at(-1)).toContain(badArchive === "season" ? "archived season" : "archive revision");
  });
}

test("season import preview stops if the team changes during selection", async ({ page }) => {
  await loadSeasonImportPicker(page);
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.evaluate(() => {
    window.team = "a";
    window.getCurrentAuthUser = () => ({ teamId: window.team, role: "coach" });
    window.plays = [];
    window.messages = [];
    window.showToast = (message) => window.messages.push(message);
    window.showModal = async (message) => window.messages.push(message);
    window.showListPicker = async (_message, items) => items[0].value;
    window.showChoice = async () => {
      window.team = "b";
      return "preview";
    };
    window.fetch = async (url) => new Response(JSON.stringify(
      String(url).includes("offset=")
        ? { ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }
        : { ok: true, season: { id: "past", workspaceRevision: "a".repeat(64) }, workspace: { playbook: '[{"id":"old","play":"Old"}]' } },
    ));
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  const result = await page.evaluate(async () => {
    await window.previewArchivedSeasonImport();
    return { plays: window.plays, messages: window.messages };
  });
  expect(result.plays).toEqual([]);
  expect(result.messages.at(-1)).toContain("team session changed");
});

test("archived review does not infer a media ID from a play identity", async ({ page }) => {
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
    window.showListPicker = async (_message, items) => items[0].value;
    window.messages = [];
    window.showModal = async (message) => window.messages.push(message);
    window.showToast = (message) => window.messages.push(message);
    window.requests = [];
    window.fetch = async (url) => {
      window.requests.push(String(url));
      if (String(url).includes("offset=")) {
        return new Response(JSON.stringify({ ok: true, seasons: [{ id: "past", name: "Past" }], nextOffset: null }));
      }
      return new Response(JSON.stringify({ ok: true, workspace: { playbook: '[{"id":"old-play","play":"Sweep"}]' } }));
    };
  });
  await page.addScriptTag({ url: "/js/playbook-import.js" });
  const result = await page.evaluate(async () => {
    await window.reviewArchivedSeasonDiagram();
    return { messages: window.messages, requests: window.requests };
  });
  expect(result.requests).toHaveLength(2);
  expect(result.messages.at(-1)).toContain("no recorded media IDs");
});

for (const scenario of ["unavailable", "stale-empty", "pending-upload", "team-switch"]) {
  test(`diagram removal retains local bytes when ${scenario}`, async ({ page }) => {
    await page.evaluate((mode) => {
      const data = {};
      window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams" };
      window.activeTeam = "a";
      window.getCurrentAuthUser = () => ({ teamId: window.activeTeam, role: "coach" });
      window.playSignature = (play) => play.mediaId;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      window.deleteRequests = [];
      window.fetch = async (url, options) => {
        if (String(url).startsWith("/images/manifest")) {
          if (mode === "unavailable") throw new Error("offline");
          return new Response(JSON.stringify({ ok: true, published: false }), { status: 200 });
        }
        if (String(url).startsWith("/images/file") && options?.method === "DELETE") {
          window.deleteRequests.push(options.headers);
          if (mode === "team-switch") window.activeTeam = "b";
          return new Response(JSON.stringify(mode === "stale-empty"
            ? { ok: false, error: "Diagram changed." }
            : { ok: true, published: false }), { status: mode === "stale-empty" ? 409 : 200 });
        }
        return new Response("{}", { status: 200 });
      };
    }, scenario);
    await page.addScriptTag({ url: "/js/play-images.js" });
    const result = await page.evaluate(async (mode) => {
      await window.playImages.set("play", new Blob(["local"]));
      if (mode === "pending-upload") {
        await window.mediaUploadOutbox.enqueue({ kind: "diagram", target: "play", blob: new Blob(["pending"]) });
      }
      let error = "";
      try { await window.deletePlayImage({ mediaId: "play" }); } catch (e) { error = e.message; }
      const local = await window.playImages.get("play");
      return { error, bytes: local && await local.text(), requests: window.deleteRequests };
    }, scenario);
    expect(result.error).toBeTruthy();
    expect(result.bytes).toBe("local");
    expect(result.requests.length).toBe(["stale-empty", "team-switch"].includes(scenario) ? 1 : 0);
    if (result.requests.length) expect(result.requests[0]["X-BC-Expected-Team"]).toBe("a");
  });
}

for (const published of [true, false]) {
  test(`confirmed ${published ? "published" : "absent"} diagram removal clears the local copy`, async ({ page }) => {
    await page.evaluate((isPublished) => {
      const data = {};
      window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagrams" };
      window.getCurrentAuthUser = () => ({ teamId: "a", role: "coach" });
      window.playSignature = (play) => play.mediaId;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      window.deleteHeaders = null;
      window.fetch = async (url, options) => {
        if (String(url).startsWith("/images/manifest")) {
          return new Response(JSON.stringify({ ok: true, published: isPublished, version: isPublished ? "v1" : "" }));
        }
        window.deleteHeaders = options.headers;
        return new Response(JSON.stringify({ ok: true, published: false }));
      };
    }, published);
    await page.addScriptTag({ url: "/js/play-images.js" });
    const result = await page.evaluate(async () => {
      await window.playImages.set("play", new Blob(["local"]));
      const deleted = await window.deletePlayImage({ mediaId: "play" });
      return { deleted, local: await window.playImages.get("play"), headers: window.deleteHeaders };
    });
    expect(result.deleted).toBe(true);
    expect(result.local).toBeFalsy();
    expect(result.headers["X-BC-Expected-Team"]).toBe("a");
    expect(result.headers["X-BC-Expected-Version"]).toBe(published ? "v1" : undefined);
  });
}

test("unknown legacy diagram and video jobs stay on the device", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips" };
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.canEditUser = () => true;
    window.reviewLabels = [];
    window.queueWorkspaceSyncJob = (channel, id) => `${channel}:${id}`;
    window.failWorkspaceSyncJob = (_key, _error, opts) => { window.reviewLabels.push(opts.label); };
    window.mediaRequests = 0;
    window.fetch = (url) => {
      if (String(url).startsWith("/images/file") || String(url).startsWith("/clips/manifest")) window.mediaRequests++;
      return Promise.resolve(new Response("{}"));
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  const result = await page.evaluate(async () => {
    await window.playImages.set("legacy", new Blob(["diagram"]));
    const cache = await caches.open("bcoffense-clip-upload-queue");
    const request = new Request("/__local/clip-upload/legacy-video");
    await cache.put(request, new Response(new Blob(["video"])));
    window.storageManager.set("diagrams", [{ localSig: "legacy", identityKey: "play", outboxId: "", queuedAt: "old" }]);
    window.storageManager.set("clips", [{ id: "legacy-video", sig: "play", outboxId: "" }]);
    await window.playImages.flushQueuedDiagramUploads();
    const clips = await window.playClips.flushQueuedClipUploads();
    return {
      requests: window.mediaRequests, diagram: await (await window.playImages.get("legacy")).text(),
      video: await (await cache.match(request)).text(), pending: clips.pending,
      diagramBlocked: window.storageManager.get("diagrams", [])[0].blocked,
      videoBlocked: window.storageManager.get("clips", [])[0].blocked,
      labels: window.reviewLabels,
    };
  });
  expect(result).toMatchObject({ requests: 0, diagram: "diagram", video: "video", pending: 1, diagramBlocked: true, videoBlocked: true });
  expect(result.labels).toContain("Diagram needs review — keep this device");
  expect(result.labels).toContain("Video needs review — keep this device");
});

for (const kind of ["diagram", "clip"]) {
  test(`${kind} queues the workspace evidence captured before an account switch`, async ({ page }) => {
    await page.evaluate(() => {
      const data = {};
      window.STORAGE_KEYS = {
        CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams", CLIP_UPLOAD_QUEUE: "clips",
      };
      window.authTeam = "a";
      window.getCurrentAuthUser = () => ({ teamId: window.authTeam });
      window.canEditUser = () => true;
      window.storageManager = {
        get: (key, fallback) => data[key] || fallback,
        set: (key, value) => { data[key] = value; },
      };
      window.storageManager.set("cloud", { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } });
      window.fetch = (url) => {
        if (String(url).startsWith("/images/file") || String(url).startsWith("/clips/manifest")) {
          return new Promise((resolve) => {
            window.finishFailedUpload = () => resolve(new Response(JSON.stringify({
              ok: false, error: "Network temporarily unavailable.",
            }), { status: 503, headers: { "Content-Type": "application/json" } }));
          });
        }

        return Promise.resolve(new Response("{}", { status: 200 }));
      };
    });
    await page.addScriptTag({ url: kind === "diagram" ? "/js/play-images.js" : "/js/play-clips.js" });
    await page.evaluate((mediaKind) => {
      const blob = new Blob(["source"], { type: mediaKind === "diagram" ? "image/png" : "video/mp4" });
      window.testUpload = mediaKind === "diagram"
        ? window.playImages.pushRemote({ mediaId: "same-play" }, blob)
        : window.playClips.uploadPreparedWithRetryForSig("same-play", blob, "clip");
    }, kind);
    await page.waitForFunction(() => typeof window.finishFailedUpload === "function");
    await page.evaluate(() => {
      window.authTeam = "b";
      window.storageManager.set("cloud", { workspaceTeamId: "b", workspaceSeasonOrigin: { teamId: "b", seasonId: "s2" } });
      window.finishFailedUpload();
    });
    const result = await page.evaluate(async (mediaKind) => {
      const upload = await window.testUpload;
      const jobs = await window.mediaUploadOutbox.pending(mediaKind);
      return { queued: upload.queued, origin: jobs[0].originEvidence, bytes: await jobs[0].blob.text() };
    }, kind);
    expect(result).toEqual({ queued: true, origin: { teamId: "a", seasonId: "s1" }, bytes: "source" });
  });
}

test("a successful diagram upload does not discard another team's or an unknown job", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams" };
    window.getCurrentAuthUser = () => ({ teamId: "a" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.storageManager.set("cloud", { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: "s1" } });
    window.fetch = () => Promise.resolve(new Response(JSON.stringify({
      ok: true, published: true, version: "uploaded",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  const result = await page.evaluate(async () => {
    const foreign = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "same-play", originEvidence: { teamId: "b", seasonId: "s1" }, blob: new Blob(["foreign"]),
    });
    const unknown = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "same-play", blob: new Blob(["unknown"]),
    });
    window.storageManager.set("diagrams", [foreign, unknown].map((job) => ({
      localSig: "same-play", identityKey: job.target, outboxId: job.id,
      outboxGeneration: job.generation, originEvidence: job.originEvidence, queuedAt: job.id,
    })));
    const upload = await window.playImages.pushRemote(
      { mediaId: "same-play" }, new Blob(["current"], { type: "image/png" }),
    );
    const pending = await window.mediaUploadOutbox.pending("diagram");
    return {
      uploaded: upload.ok,
      bytes: (await Promise.all(pending.map((job) => job.blob.text()))).sort(),
      mirrorCount: window.storageManager.get("diagrams", []).length,
    };
  });
  expect(result).toEqual({ uploaded: true, bytes: ["foreign", "unknown"], mirrorCount: 2 });
});

test("a legacy diagram conflict remains blocked after moving into the durable outbox", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { DIAGRAM_UPLOAD_QUEUE: "diagrams", CLOUD_SYNC_SETTINGS: "cloud" };
    window.getCurrentAuthUser = () => ({ teamId: "team", role: "coach" });
    window.mediaUploadOutbox.checkWorkspaceJournal = async () => true;
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    data.cloud = { workspaceTeamId: "team", workspaceSeasonOrigin: { teamId: "team", seasonId: null } };
    window.diagramRequests = 0;
    window.fetch = (url) => {
      if (String(url).startsWith("/images/file")) {
        window.diagramRequests++;
        return Promise.resolve(new Response(JSON.stringify({ ok: false, error: "Diagram changed." }), {
          status: 409, headers: { "Content-Type": "application/json" },
        }));
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  const result = await page.evaluate(async () => {
    await window.playImages.set("legacy", new Blob(["original"], { type: "image/png" }));
    window.storageManager.set("diagrams", [{
      localSig: "legacy", identityKey: "same-play", outboxId: "", queuedAt: "old",
      originEvidence: { teamId: "team", seasonId: null },
    }]);
    await window.playImages.flushQueuedDiagramUploads();
    await window.playImages.flushQueuedDiagramUploads();
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    const mirror = window.storageManager.get("diagrams", []);
    return {
      requests: window.diagramRequests, state: jobs[0].state,
      origin: jobs[0].originEvidence, bytes: await jobs[0].blob.text(),
      mirrorCount: mirror.length, blocked: mirror[0].blocked,
    };
  });
  expect(result).toEqual({
    requests: 1, state: "blocked", origin: { teamId: "team", seasonId: null }, bytes: "original", mirrorCount: 1, blocked: true,
  });
});

test("queueing a new diagram retains unlinked legacy retry records at the mirror limit", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { CLOUD_SYNC_SETTINGS: "cloud", DIAGRAM_UPLOAD_QUEUE: "diagrams" };
    window.getCurrentAuthUser = () => ({ teamId: "a" });
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.storageManager.set("cloud", { workspaceTeamId: "a", workspaceSeasonOrigin: { teamId: "a", seasonId: null } });
    window.storageManager.set("diagrams", Array.from({ length: 101 }, (_, index) => ({
      localSig: index === 0 ? "same-play" : `legacy-${index}`,
      identityKey: index === 0 ? "same-play" : `legacy-${index}`,
      outboxId: "", queuedAt: String(index),
    })));
    window.fetch = () => Promise.resolve(new Response(JSON.stringify({
      ok: false, error: "Network temporarily unavailable.",
    }), { status: 503, headers: { "Content-Type": "application/json" } }));
  });
  await page.addScriptTag({ url: "/js/play-images.js" });
  const result = await page.evaluate(async () => {
    const upload = await window.playImages.pushRemote(
      { mediaId: "same-play" }, new Blob(["new"], { type: "image/png" }),
    );
    const mirror = window.storageManager.get("diagrams", []);
    const jobs = await window.mediaUploadOutbox.pending("diagram");
    return {
      queued: upload.queued, legacyCount: mirror.filter((entry) => !entry.outboxId).length,
      originalPresent: mirror.some((entry) => entry.queuedAt === "0"),
      jobBytes: await jobs[0].blob.text(),
    };
  });
  expect(result).toEqual({ queued: true, legacyCount: 101, originalPresent: true, jobBytes: "new" });
});

test("queueing a video retains unlinked legacy retry records at the mirror limit", async ({ page }) => {
  await page.evaluate(() => {
    const data = {};
    window.STORAGE_KEYS = { CLIP_UPLOAD_QUEUE: "clips" };
    window.canEditUser = () => true;
    window.storageManager = {
      get: (key, fallback) => data[key] || fallback,
      set: (key, value) => { data[key] = value; },
    };
    window.storageManager.set("clips", Array.from({ length: 21 }, (_, index) => ({
      id: `legacy-${index}`, sig: "same-play", outboxId: "",
    })));
    window.fetch = () => Promise.resolve(new Response(JSON.stringify({
      ok: false, error: "Network temporarily unavailable.",
    }), { status: 503, headers: { "Content-Type": "application/json" } }));
  });
  await page.addScriptTag({ url: "/js/play-clips.js" });
  const result = await page.evaluate(async () => {
    const upload = await window.playClips.uploadPreparedWithRetryForSig(
      "same-play", new Blob(["new-video"], { type: "video/mp4" }), "clip",
    );
    const mirror = window.storageManager.get("clips", []);
    const jobs = await window.mediaUploadOutbox.pending("clip");
    return {
      queued: upload.queued, legacyCount: mirror.filter((entry) => !entry.outboxId).length,
      originalPresent: mirror.some((entry) => entry.id === "legacy-0"),
      jobBytes: await jobs[0].blob.text(),
    };
  });
  expect(result).toEqual({ queued: true, legacyCount: 21, originalPresent: true, jobBytes: "new-video" });
});
