const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

test.describe("workspace publish coordination", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the isolated local server.");

  test.beforeEach(async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    const instrumented = source.replace(anchor, `
      const actualPush = pushCloudBackupInternal;
      pushCloudBackupInternal = (opts) => {
        window.pushCount++;
        if (window.useActualPush) return actualPush(opts);
        return new Promise((resolve) => { window.finishPush = resolve; });
      };
      buildCloudBackupPayload = async () => ({});
      acquireCloudWorkspaceLease = async () => ({});
      releaseCloudWorkspaceLease = () => {};
      fetchCanonicalWorkspace = () => new Promise((resolve) => { window.finishHead = resolve; });
      reducePayloadIfNeeded = async (backup, payloadText, payloadSize) => ({ backup, payloadText, payloadSize });
      workspaceRevisionRequest = () => {
        window.putCount++;
        return new Promise((resolve) => { window.finishPut = resolve; });
      };
      workspaceFetchWithTimeout = (url) => {
        if (url !== "/admin/player-release") throw new Error("Unexpected request");
        window.rebuildRequests++;
        return new Promise((resolve) => { window.finishRebuildRequest = resolve; });
      };
      window.testTeamReadiness = buildTeamPublishReadinessReport;
      buildTeamPublishReadinessReport = async () => ({ items: [] });
      getPlayerReleaseReceipt = () => ({ label: "Published" });
      publishReadinessHasIssues = () => false;
      getPublishReadinessDomains = () => [];
      formatPublishReadinessSummary = () => "";
      recordPublishActivity = (activity) => window.activities.push(activity.result);
      updateCloudSyncModalStatus = () => {};
      showToast = (message) => window.messages.push(message);
      window.testLedger = {
        wait: waitForPendingWorkspaceSyncLedger,
        error: getPendingWorkspaceSyncLedgerError,
      };
      window.testWorkspaceReadFailure = async (mode, revision, failureAt) => {
        fetchCanonicalWorkspace = async () => ({
          revision: "remote", summary: { exportDate: "" }, updatedAt: "", size: 0,
          seasonOrigin: { teamId: window.user.teamId, seasonId: null },
        });
        getCloudSyncSettings = () => ({
          workspaceTeamId: window.user.teamId,
          workspaceSeasonOrigin: { teamId: window.user.teamId, seasonId: null },
          lastWorkspaceRevision: revision,
        });
        saveCloudSyncSettingsObject = () => {};
        _cloudNeedsSeasonScope = () => false;
        hasLocalTeamEditInProgress = () => false;
        hydratePendingWorkspaceSyncIntent = async () => null;
        let restores = 0;
        restoreCloudBackup = async () => { restores++; return true; };
        const read = window._idbGetPlaybook;
        let reads = 0;
        window._idbGetPlaybook = () => ++reads === failureAt
          ? Promise.reject(new Error("simulated playbook read failure"))
          : read();
        try {
          const result = mode === "startup"
            ? await autoPullLatestCloudBackup()
            : await refreshTeamWorkspaceOnForeground({ force: true });
          return { result, restores, reads };
        } finally {
          window._idbGetPlaybook = read;
        }
      };
      ${anchor}
    `);
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(() => {
      window.user = { teamId: "coordination-team", role: "coach", username: "coach" };
      window.getCurrentAuthUser = () => window.user;
      window.isAdminUser = () => window.user.role === "admin";
      window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
      window.pushCount = 0;
      window.putCount = 0;
      window.rebuildRequests = 0;
      window.activities = [];
      window.messages = [];
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: window.user.teamId,
        workspaceSeasonOrigin: { teamId: window.user.teamId, seasonId: null },
      });
    });
    await page.addScriptTag({ content: instrumented });
    await page.evaluate(async () => {
      await storageManager.mutatePendingWorkspaceSyncLedger(window.user.teamId, () => ({
        teamId: window.user.teamId, intentId: "a".repeat(32), generation: 1,
        keys: ["playbook"], seasonOrigin: { teamId: window.user.teamId, seasonId: null },
      }));
      await workspaceTabCoordinator.startWorkspaceTabLease();
    });
  });

  test("publish readiness uses the committed player release and surfaces failed checks", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const release = {
        scripts: [], quizSourceSettings: {}, signals: [],
      };
      let requestedRevision;
      let reportedScripts;
      window.playImages = {
        readPlayerReleaseForReadiness: async (revision) => { requestedRevision = revision; return release; },
        buildPlayerMediaPublishReport: async (options) => {
          reportedScripts = options.publishedScripts;
          return { rows: [], counts: {} };
        },
      };
      const report = await window.testTeamReadiness({ summary: { itemCount: 1 }, release: { revision: "released" } });
      window.playImages.readPlayerReleaseForReadiness = async () => { throw new Error("release changed"); };
      const failed = await window.testTeamReadiness({ release: { revision: "released" } });
      return { requestedRevision, reportedScripts, items: report.items, failed: failed.items };
    });
    expect(result.requestedRevision).toBe("released");
    expect(result.reportedScripts).toEqual([]);
    expect(result.items.find((item) => item.domain === "media").detail).toContain("No player-visible scripts");
    for (const domain of ["media", "quizzes", "signals"]) {
      expect(result.failed.find((item) => item.domain === domain)).toMatchObject({ status: "error", detail: "release changed" });
    }
  });

  for (const scenario of [
    { mode: "startup", revision: "remote", failureAt: 1 },
    { mode: "startup", revision: "remote", failureAt: 2 },
    { mode: "startup", revision: "previous", failureAt: 1 },
    { mode: "foreground", revision: "previous", failureAt: 1 },
  ]) {
    test(`unreadable playbook blocks ${scenario.mode} restore at read ${scenario.failureAt} (${scenario.revision})`, async ({ page }) => {
      await page.evaluate(() => _idbSetPlaybook([{ id: "local", play: "Keep me" }]));
      const result = await page.evaluate((input) => window.testWorkspaceReadFailure(input.mode, input.revision, input.failureAt), scenario);
      expect(result.restores).toBe(0);
      expect(result.reads).toBe(scenario.failureAt);
      expect(result.result).toBe(scenario.mode === "startup" ? false : null);
      expect(await page.evaluate(() => _idbGetPlaybook())).toEqual([{ id: "local", play: "Keep me" }]);
      if (scenario.mode === "startup") {
        expect(await page.evaluate(() => window.messages)).toContain("Team workspace update failed: simulated playbook read failure");
      }
    });
  }

  test("a reliable empty playbook still permits startup restore", async ({ page }) => {
    await page.evaluate(() => _idbSetPlaybook([]));
    const result = await page.evaluate(() => window.testWorkspaceReadFailure("startup", "remote", 0));
    expect(result.restores).toBe(1);
    expect(result.result).toBe(true);
  });

  test("a reliable existing playbook at the current revision is not replaced", async ({ page }) => {
    await page.evaluate(() => _idbSetPlaybook([{ id: "local", play: "Keep me" }]));
    const result = await page.evaluate(() => window.testWorkspaceReadFailure("startup", "remote", 0));
    expect(result.restores).toBe(0);
    expect(result.result).toBe(false);
  });

  test("startup can retry after the playbook becomes readable", async ({ page }) => {
    await page.evaluate(() => _idbSetPlaybook([]));
    const first = await page.evaluate(() => window.testWorkspaceReadFailure("startup", "remote", 1));
    const retry = await page.evaluate(() => window.testWorkspaceReadFailure("startup", "remote", 0));
    expect(first.restores).toBe(0);
    expect(retry.restores).toBe(1);
    expect(retry.result).toBe(true);
  });

  test("manual publish holds the gate until its journal is acknowledged", async ({ page }) => {
    await page.evaluate(() => {
      window.publish = publishTeamWorkspace({ silent: true, throwOnError: true });
    });
    await page.waitForFunction(() => typeof window.finishPush === "function");
    expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => true)
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
    const result = await page.evaluate(async () => {
      window.finishPush({ size: 1, release: {} });
      await window.publish;
      return storageManager.getPendingWorkspaceSyncLedger(window.user.teamId);
    });
    expect(result).toBeNull();
    expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => true))).toBe(true);
  });

  test("a saved edit holds the gate until its asynchronous journal commits", async ({ page }) => {
    await page.evaluate(() => {
      const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
      storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) =>
        new Promise((resolve, reject) => {
          window.finishEditJournal = () => original(teamId, mutate).then(resolve, reject);
        });
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "saved edit" }]);
    });
    await page.waitForFunction(() => typeof window.finishEditJournal === "function");
    const pending = await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => "started")
      .then(() => "unexpected", (error) => error.code));
    expect(pending).toBe("BC_TAB_WRITES_PENDING");
    await page.evaluate(() => window.finishEditJournal());
    await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => "ready")
      .then((result) => result, (error) => error.code))).toBe("ready");
    expect((await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))).keys)
      .toContain("savedScripts");
  });

  test("a failed edit keeps the gate occupied until its review hold settles", async ({ page }) => {
    await page.evaluate(() => {
      const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
      let attempts = 0;
      storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) => {
        attempts++;
        if (attempts === 1) return Promise.reject(new Error("journal failed"));
        if (attempts === 2) return new Promise((resolve, reject) => {
          window.finishEditHold = () => original(teamId, mutate).then(resolve, reject);
        });
        return original(teamId, mutate);
      };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "saved edit" }]);
    });
    await page.waitForFunction(() => typeof window.finishEditHold === "function");
    const state = await page.evaluate(async () => ({
      gate: await workspaceTabCoordinator.withSingleWorkspaceTab(() => "started")
        .then(() => "unexpected", (error) => error.code),
      error: window.testLedger.error(window.user.teamId)?.code,
    }));
    expect(state).toEqual({ gate: "BC_TAB_WRITES_PENDING", error: "BC_WORKSPACE_SYNC_UNJOURNALED" });
    await page.evaluate(() => window.finishEditHold());
    await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => "ready")
      .then((result) => result, (error) => error.code))).toBe("ready");
    expect((await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))).reviewRequired)
      .toBe(true);
  });

  test("lease loss during an edit journal retains local work and marks it for review", async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto("/offline.html");
    await page.evaluate(() => {
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
      let first = true;
      storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) => {
        if (first) {
          first = false;
          return new Promise((resolve, reject) => {
            window.finishEditJournal = () => original(teamId, mutate).then(resolve, reject);
          });
        }
        return original(teamId, mutate);
      };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "saved edit" }]);
    });
    await page.waitForFunction(() => typeof window.finishEditJournal === "function");
    await other.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.lost);
    await page.evaluate(() => window.finishEditJournal());
    await expect.poll(() => page.evaluate(async () =>
      (await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))?.reviewRequired)).toBe(true);
    const result = await page.evaluate(() => ({
      error: window.testLedger.error(window.user.teamId)?.code,
      saved: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
    }));
    expect(result).toEqual({ error: "BC_WORKSPACE_SYNC_UNJOURNALED", saved: [{ name: "saved edit" }] });
  });

  test("a failed edit journal stays in review even after storage recovers and another edit succeeds", async ({ page }) => {
      await page.evaluate(() => {
        const status = document.createElement("div");
        status.id = "cloudSyncStatus";
        document.body.appendChild(status);
        const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
        window.ledgerAttempts = 0;
        storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) => {
          window.ledgerAttempts++;
          if (window.ledgerAttempts <= 2) return Promise.reject(new Error("journal unavailable"));
          return original(teamId, mutate);
        };
        storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "first edit" }]);
      });
      await page.waitForFunction(() => window.ledgerAttempts >= 2 && window.testLedger.error(window.user.teamId)?.code === "BC_WORKSPACE_SYNC_UNJOURNALED");
      const before = await page.evaluate(async () => ({
        result: await flushCloudAutoPush(),
        manual: await publishTeamWorkspace({ silent: true, throwOnError: true }).then(() => "sent", (error) => error.code),
        pushes: window.pushCount,
        status: document.getElementById("cloudSyncStatus").textContent,
      }));
      expect(before.result).toBe(false);
      expect(before.manual).toBe("BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE");
      expect(before.pushes).toBe(0);
      expect(before.status).toContain("needs attention");

      await page.evaluate(() => storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "second edit" }]));
      await expect.poll(() => page.evaluate(async () => (await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))?.reviewRequired)).toBe(true);
      const after = await page.evaluate(async () => ({
        error: window.testLedger.error(window.user.teamId)?.code,
        auto: await flushCloudAutoPush(),
        manual: await publishTeamWorkspace({ silent: true, throwOnError: true }).then(() => "sent", (error) => error.code),
        saved: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
        pushes: window.pushCount,
        journal: await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId),
        status: document.getElementById("cloudSyncStatus").textContent,
      }));
      expect(after.error).toBe("BC_WORKSPACE_SYNC_UNJOURNALED");
      expect(after.auto).toBe(false);
      expect(after.manual).toBe("BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE");
      expect(after.pushes).toBe(0);
      expect(after.saved).toEqual([{ name: "second edit" }]);
      expect(after.journal.reviewRequired).toBe(true);
      expect(after.status).toContain("needs attention");
  });

  test("a journal failure after an account switch holds the original team, not the new team", async ({ page }) => {
    await page.evaluate(() => {
      const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
      let first = true;
      storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) => {
        if (first) {
          first = false;
          return new Promise((resolve, reject) => { window.rejectOldJournal = reject; });
        }
        return original(teamId, mutate);
      };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "old team edit" }]);
    });
    await page.waitForFunction(() => typeof window.rejectOldJournal === "function");
    await page.evaluate(() => {
      window.user = { teamId: "other-team", role: "coach", username: "other" };
      window.dispatchEvent(new Event("bc-auth-context-changed"));
      window.rejectOldJournal(new Error("journal unavailable"));
    });
    await expect.poll(() => page.evaluate(async () =>
      (await storageManager.getPendingWorkspaceSyncLedger("coordination-team"))?.reviewRequired)).toBe(true);
    const result = await page.evaluate(async () => ({
      oldError: window.testLedger.error("coordination-team")?.code,
      newError: window.testLedger.error("other-team"),
      newJournal: await storageManager.getPendingWorkspaceSyncLedger("other-team"),
    }));
    expect(result.oldError).toBe("BC_WORKSPACE_SYNC_UNJOURNALED");
    expect(result.newError).toBeNull();
    expect(result.newJournal).toBeNull();
  });

  test("a stalled review-hold write cannot leave publishing waiting on the journal", async ({ page }) => {
    await page.evaluate(() => {
      const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
      let attempts = 0;
      storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) => {
        attempts++;
        if (attempts === 1) return Promise.reject(new Error("journal unavailable"));
        if (attempts === 2) return new Promise((resolve) => {
          window.releaseReviewHold = () => resolve(original(teamId, mutate));
        });
        return original(teamId, mutate);
      };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "unrecorded edit" }]);
    });
    await page.waitForFunction(() => typeof window.releaseReviewHold === "function");
    const result = await page.evaluate(async () => ({
      manual: await publishTeamWorkspace({ silent: true, throwOnError: true }).then(() => "sent", (error) => error.code),
      auto: await flushCloudAutoPush(),
      pushes: window.pushCount,
    }));
    expect(result).toEqual({ manual: "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE", auto: false, pushes: 0 });
    await page.evaluate(() => window.releaseReviewHold());
    await expect.poll(() => page.evaluate(async () =>
      (await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))?.reviewRequired)).toBe(true);
  });

  for (const auto of [false, true]) {
    test(`a failed edit during ${auto ? "automatic" : "manual"} publish prevents acknowledgement of the old journal`, async ({ page }) => {
      await page.evaluate((auto) => {
        window.publish = auto
          ? flushCloudAutoPush()
          : publishTeamWorkspace({ silent: true, throwOnError: true }).then(() => "success", (error) => error.code);
      }, auto);
      await page.waitForFunction(() => typeof window.finishPush === "function");
      await page.evaluate(() => {
        const original = storageManager.mutatePendingWorkspaceSyncLedger.bind(storageManager);
        window.ledgerAttempts = 0;
        storageManager.mutatePendingWorkspaceSyncLedger = (teamId, mutate) => {
          window.ledgerAttempts++;
          if (window.ledgerAttempts <= 2) return Promise.reject(new Error("journal unavailable"));
          return original(teamId, mutate);
        };
        storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ name: "unrecorded edit" }]);
      });
      await page.waitForFunction(() => window.ledgerAttempts >= 2 && window.testLedger.error(window.user.teamId)?.code === "BC_WORKSPACE_SYNC_UNJOURNALED");
      const result = await page.evaluate(async () => {
        window.finishPush({ size: 1, release: {} });
        return {
          published: await window.publish,
          journal: await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId),
          activities: window.activities,
        };
      });
      expect(result.published).toBe(auto ? false : "BC_WORKSPACE_SYNC_UNJOURNALED");
      expect(result.journal).not.toBeNull();
      expect(result.activities).not.toContain("success");
    });
  }

  test("automatic publish waits for the gate and resumes without losing its journal", async ({ page }) => {
    await page.evaluate(() => {
      window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.releaseProtected = resolve; });
      });
    });
    await page.waitForFunction(() => window.protectedStarted);
    expect(await page.evaluate(() => flushCloudAutoPush())).toBe(false);
    expect(await page.evaluate(() => window.pushCount)).toBe(0);
    expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))).not.toBeNull();
    await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
    await page.waitForFunction(() => typeof window.finishPush === "function");
    await page.evaluate(() => window.finishPush({ size: 1, release: {} }));
    await expect.poll(() => page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger(window.user.teamId))).toBeNull();
    expect(await page.evaluate(() => window.pushCount)).toBe(1);
  });

  test("manual publish is refused while the gate is held", async ({ page }) => {
    await page.evaluate(() => {
      window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.releaseProtected = resolve; });
      });
    });
    await page.waitForFunction(() => window.protectedStarted);
    const result = await page.evaluate(async () => ({
      publish: await publishTeamWorkspace({ silent: true }),
      journal: await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId),
      pushes: window.pushCount, messages: window.messages,
    }));
    expect(result.publish).toBeNull();
    expect(result.journal).not.toBeNull();
    expect(result.pushes).toBe(0);
    expect(result.messages.join(" ")).toContain("protected operation");
    await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
  });

  test("a deferred automatic publish does not run under a different account", async ({ page }) => {
    await page.evaluate(() => {
      window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.releaseProtected = resolve; });
      });
    });
    await page.waitForFunction(() => window.protectedStarted);
    expect(await page.evaluate(() => flushCloudAutoPush())).toBe(false);
    await page.evaluate(async () => {
      window.user = { teamId: "other-team", role: "coach", username: "other" };
      window.dispatchEvent(new Event("bc-auth-context-changed"));
      window.releaseProtected();
      await window.protectedTask;
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(await page.evaluate(() => window.pushCount)).toBe(0);
    expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("coordination-team"))).not.toBeNull();
  });

  test("lease loss while acknowledgement is queued leaves the automatic journal intact", async ({ page, context }) => {
    await page.evaluate(() => {
      window.lost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      window.publish = flushCloudAutoPush();
    });
    await page.waitForFunction(() => typeof window.finishPush === "function");
    await page.evaluate(() => {
      const mutate = storageManager.mutatePendingWorkspaceSyncLedger;
      storageManager.mutatePendingWorkspaceSyncLedger = (team, callback) => new Promise((resolve, reject) => {
        window.releaseReceipt = () => mutate.call(storageManager, team, callback).then(resolve, reject);
      });
      window.finishPush({ size: 1, release: {} });
    });
    await page.waitForFunction(() => typeof window.releaseReceipt === "function");
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
      const result = await page.evaluate(async () => {
        window.releaseReceipt();
        const published = await window.publish;
        return {
          published, journal: await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId),
          activities: window.activities, messages: window.messages,
        };
      });
      expect(result.published).toBe(false);
      expect(result.journal).not.toBeNull();
      expect(result.activities).not.toContain("success");
      expect(result.messages.join(" ")).toContain("may have reached the server");
    } finally { await sibling.close(); }
  });

  for (const auto of [false, true]) {
  test(`account change before ${auto ? "automatic" : "manual"} acknowledgement preserves the old team's journal`, async ({ page }) => {
    await page.evaluate((auto) => {
      window.publish = auto ? flushCloudAutoPush() : publishTeamWorkspace({ silent: true });
    }, auto);
    await page.waitForFunction(() => typeof window.finishPush === "function");
    await page.evaluate(() => {
      const mutate = storageManager.mutatePendingWorkspaceSyncLedger;
      storageManager.mutatePendingWorkspaceSyncLedger = (team, callback) => new Promise((resolve, reject) => {
        window.releaseReceipt = () => mutate.call(storageManager, team, callback).then(resolve, reject);
      });
      window.finishPush({ size: 1, release: {} });
    });
    await page.waitForFunction(() => typeof window.releaseReceipt === "function");
    const result = await page.evaluate(async () => {
      window.user = { teamId: "other-team", role: "coach", username: "other" };
      window.dispatchEvent(new Event("bc-auth-context-changed"));
      window.releaseReceipt();
      const published = await window.publish;
      return {
        published, journal: await storageManager.getPendingWorkspaceSyncLedger("coordination-team"),
        activities: window.activities,
      };
    });
    if (auto) expect(result.published).toBe(false);
    else expect(result.published).toMatchObject({ authContextChanged: true, committed: true });
    expect(result.journal).not.toBeNull();
    expect(result.activities).not.toContain("success");
  });
  }

  test("lease loss during a publish retains the journal and reports uncertainty", async ({ page, context }) => {
    await page.evaluate(() => {
      window.lost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      window.publish = publishTeamWorkspace({ silent: true });
    });
    await page.waitForFunction(() => typeof window.finishPush === "function");
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
      const result = await page.evaluate(async () => {
        window.finishPush({ size: 1, release: {} });
        await window.publish;
        return {
          journal: await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId),
          activities: window.activities, messages: window.messages,
        };
      });
      expect(result.journal).not.toBeNull();
      expect(result.activities).not.toContain("success");
      expect(result.messages.join(" ")).toContain("may have reached the server");
    } finally { await sibling.close(); }
  });

  for (const phase of ["before PUT", "during PUT"]) {
    test(`observed lease loss ${phase} stops later publish steps`, async ({ page, context }) => {
      await page.evaluate(() => {
        window.useActualPush = true;
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
        window.publish = publishTeamWorkspace({ silent: true });
      });
      await page.waitForFunction(() => typeof window.finishHead === "function");
      if (phase === "during PUT") {
        await page.evaluate(() => window.finishHead(null));
        await page.waitForFunction(() => typeof window.finishPut === "function");
      }
      const sibling = await context.newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.lost);
        const result = await page.evaluate(async (phase) => {
          if (phase === "before PUT") window.finishHead(null);
          else window.finishPut({ revision: "server-revision" });
          await window.publish;
          return {
            puts: window.putCount,
            journal: await storageManager.getPendingWorkspaceSyncLedger(window.user.teamId),
            settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
            activities: window.activities,
            messages: window.messages,
          };
        }, phase);
        expect(result.puts).toBe(phase === "before PUT" ? 0 : 1);
        expect(result.journal).not.toBeNull();
        expect(result.settings.lastWorkspaceRevision).not.toBe("server-revision");
        expect(result.activities).not.toContain("success");
        expect(result.messages.join(" ")).toContain("may have reached the server");
      } finally { await sibling.close(); }
    });
  }

  test("player release refresh aborts when the same-team player account changes", async ({ page }) => {
    await page.evaluate(() => {
      window.user = { teamId: "coordination-team", role: "player", username: "first" };
      const actualFetch = window.fetch.bind(window);
      window.releaseFetchCalls = 0;
      window.releaseApplyCalls = 0;
      const applyRelease = storageManager.replacePlayerReleaseData.bind(storageManager);
      storageManager.replacePlayerReleaseData = (...args) => {
        window.releaseApplyCalls++;
        return applyRelease(...args);
      };
      window.fetch = (url, options = {}) => {
        if (url !== "/player/release") return actualFetch(url, options);
        window.releaseFetchCalls++;
        return new Promise((resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            window.releaseSignalAborted = options.signal.aborted;
            reject(new DOMException("Request aborted", "AbortError"));
          }, { once: true });
        });
      };
      window.releaseRefresh = window.refreshPlayerRelease({ force: true })
        .then(() => ({ status: "unexpected" }), (error) => ({ code: error.code }));
    });
    await page.waitForFunction(() => window.releaseFetchCalls === 1);
    await page.evaluate(() => {
      window.user = { teamId: "coordination-team", role: "player", username: "second" };
      window.dispatchEvent(new Event("bc-auth-context-changed"));
    });
    const result = await page.evaluate(async () => ({
      refresh: await window.releaseRefresh,
      signalAborted: window.releaseSignalAborted,
      applyCalls: window.releaseApplyCalls,
      releaseState: storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, null),
    }));

    expect(result).toEqual({
      refresh: { code: "BC_PLAYER_RELEASE_AUTH_CHANGED" },
      signalAborted: true,
      applyCalls: 0,
      releaseState: null,
    });
  });

  test("player release rebuild blocks protected work until its response is processed", async ({ page }) => {
    await page.evaluate(() => {
      window.user.role = "admin";
      window.rebuild = rebuildPlayerRelease();
    });
    await page.waitForFunction(() => typeof window.finishRebuildRequest === "function");
    expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => true)
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
    const result = await page.evaluate(async () => {
      window.finishRebuildRequest({
        ok: true, json: async () => ({ ok: true, release: { scriptCount: 2, diagramCount: 3 } }),
      });
      return { result: await window.rebuild, messages: window.messages };
    });
    expect(result.result).toBe(true);
    expect(result.messages).toContain("Player release rebuilt");
    expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => true))).toBe(true);
  });

  test("player release rebuild refuses a busy gate without sending a request", async ({ page }) => {
    await page.evaluate(() => {
      window.user.role = "admin";
      window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.releaseProtected = resolve; });
      });
    });
    await page.waitForFunction(() => window.protectedStarted);
    const result = await page.evaluate(async () => ({
      result: await rebuildPlayerRelease(),
      requests: window.rebuildRequests,
      messages: window.messages,
    }));
    expect(result.result).toBe(false);
    expect(result.requests).toBe(0);
    expect(result.messages.join(" ")).toContain("protected operation");
    await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
  });

  test("player release rebuild still requires administrator access", async ({ page }) => {
    const result = await page.evaluate(async () => ({
      result: await rebuildPlayerRelease(), requests: window.rebuildRequests, messages: window.messages,
    }));
    expect(result.result).toBe(false);
    expect(result.requests).toBe(0);
    expect(result.messages.join(" ")).toContain("admin-only");
  });

  test("player release rebuild reports a server failure", async ({ page }) => {
    await page.evaluate(() => {
      window.user.role = "admin";
      window.rebuild = rebuildPlayerRelease();
    });
    await page.waitForFunction(() => typeof window.finishRebuildRequest === "function");
    const result = await page.evaluate(async () => {
      window.finishRebuildRequest({ ok: false, status: 503, json: async () => ({ error: "Release unavailable" }) });
      return { result: await window.rebuild, messages: window.messages };
    });
    expect(result.result).toBe(false);
    expect(result.messages).toContain("Release unavailable");
    expect(result.messages).not.toContain("Player release rebuilt");
  });

  for (const phase of ["request", "response body"]) {
    test(`player release rebuild reports uncertainty after lease loss during ${phase}`, async ({ page, context }) => {
      await page.evaluate(() => {
        window.user.role = "admin";
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
        window.rebuild = rebuildPlayerRelease();
      });
      await page.waitForFunction(() => typeof window.finishRebuildRequest === "function");
      if (phase === "response body") {
        await page.evaluate(() => window.finishRebuildRequest({
          ok: true,
          json: () => new Promise((resolve) => { window.finishRebuildBody = resolve; }),
        }));
        await page.waitForFunction(() => typeof window.finishRebuildBody === "function");
      }
      const sibling = await context.newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.lost);
        const result = await page.evaluate(async (phase) => {
          if (phase === "request") {
            window.finishRebuildRequest({ ok: true, json: async () => ({ ok: true }) });
          } else {
            window.finishRebuildBody({ ok: true });
          }
          return { result: await window.rebuild, requests: window.rebuildRequests, messages: window.messages };
        }, phase);
        expect(result.result).toBe(false);
        expect(result.requests).toBe(1);
        expect(result.messages.join(" ")).toContain("may have reached the server");
        expect(result.messages).not.toContain("Player release rebuilt");
      } finally { await sibling.close(); }
    });
  }

  test("player release rebuild does not report success to a different account", async ({ page }) => {
    await page.evaluate(() => {
      window.user.role = "admin";
      window.rebuild = rebuildPlayerRelease();
    });
    await page.waitForFunction(() => typeof window.finishRebuildRequest === "function");
    const result = await page.evaluate(async () => {
      window.user = { teamId: "other-team", role: "admin", username: "other" };
      window.dispatchEvent(new Event("bc-auth-context-changed"));
      window.finishRebuildRequest({ ok: true, json: async () => ({ ok: true }) });
      return { result: await window.rebuild, messages: window.messages };
    });
    expect(result.result).toBe(false);
    expect(result.messages).not.toContain("Player release rebuilt");
  });
});
