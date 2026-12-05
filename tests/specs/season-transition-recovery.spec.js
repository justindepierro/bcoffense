const { test, expect } = require("@playwright/test");
const { readFileSync, readdirSync } = require("node:fs");
const { createServer, request: httpRequest } = require("node:http");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");
const { login, dismissFirstUse } = require("./helpers");

test.describe("season transition device recovery", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.use({ serviceWorkers: "block" });

  async function load(page) {
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
  }

  const input = {
    teamId: "team-a", actorId: "coach-id", expectedSeasonId: null,
    expectedWorkspaceRevision: "a".repeat(64), expectedPlayerReleaseRevision: "b".repeat(64),
    previousSeasonName: "2025", nextSeasonName: "2026", selectedPlayerIds: ["two", "one"],
  };
  const response = {
    committed: true, conflict: false, previousSeasonId: "past", nextSeasonId: "new",
    workspace: { revision: "c".repeat(64) }, playerRelease: { revision: "d".repeat(64) },
  };

  test("evidence on this device blocks transition preparation even for another team", async ({ page }) => {
    await load(page);
    const result = await page.evaluate(async (request) => {
      const owner = { role: "coach", username: "other-coach", teamId: "other-team" };
      window.getCurrentAuthUser = () => owner;
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      let submissions = 0;
      const error = await storageManager.resumeSeasonTransition(request, {
        assertSession() {},
        async submit() { submissions += 1; },
        async readHead() { throw new Error("Unexpected head read"); },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, submissions, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, input);
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.submissions).toBe(0);
    expect(result.record).toBeNull();
    expect(result.hold).toBeNull();
  });

  test("unreadable evidence also blocks transition preparation", async ({ page }) => {
    await load(page);
    const result = await page.evaluate(async (request) => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      const db = await _openWorkspaceSyncLedgerDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        tx.objectStore("metadata").put({ key: "blocked-editor-evidence-v1:\uffffoutside-previous-range" });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const error = await _prepareSeasonTransition(request).then(() => "unexpected success", (failure) => failure.message);
      return { error, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, input);
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.record).toBeNull();
    expect(result.hold).toBeNull();
  });

  test("evidence arriving after preparation prevents submit and keeps the existing hold", async ({ page }) => {
    await load(page);
    const result = await page.evaluate(async (request) => {
      const owner = { role: "coach", username: "coach-id", teamId: request.teamId };
      window.getCurrentAuthUser = () => owner;
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      let checks = 0;
      let submissions = 0;
      const error = await storageManager.resumeSeasonTransition(request, {
        async assertSession() {
          if (++checks === 2) await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
        },
        async submit() { submissions += 1; },
        async readHead() { throw new Error("Unexpected head read"); },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, submissions, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, input);
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.submissions).toBe(0);
    expect(result.record.receipt).toBeNull();
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("a changed transition hold prevents submission", async ({ page }) => {
    await load(page);
    const result = await page.evaluate(async (request) => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      let checks = 0;
      let submissions = 0;
      const error = await storageManager.resumeSeasonTransition(request, {
        async assertSession() {
          if (++checks === 2) {
            await storageManager.mutatePendingWorkspaceSyncLedger(request.teamId, (current) => ({
              ...current, generation: 2, keys: ["savedScripts"],
            }));
          }
        },
        async submit() { submissions += 1; },
        async readHead() { throw new Error("Unexpected head read"); },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, submissions, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, input);
    expect(result.error).toMatch(/hold changed/i);
    expect(result.submissions).toBe(0);
    expect(result.record.receipt).toBeNull();
    expect(result.hold.generation).toBe(2);
    expect(result.hold.keys).toEqual(["savedScripts"]);
  });

  test("evidence arriving during submit retains the receipt and stops completion", async ({ page }) => {
    await load(page);
    const result = await page.evaluate(async ({ request, reply }) => {
      const owner = { role: "coach", username: "coach-id", teamId: request.teamId };
      window.getCurrentAuthUser = () => owner;
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      const error = await storageManager.resumeSeasonTransition(request, {
        assertSession() {},
        async submit(value) {
          await storageManager.appendBlockedEditorEvidence("wristband", { cards: [{ data: [] }] });
          return { ...reply, transitionId: value.transitionId };
        },
        async readHead() {
          return { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
            playerReleaseRevision: "d".repeat(64) };
        },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, { request: input, reply: response });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.record.receipt.nextSeasonId).toBe("new");
    expect(result.hold.reviewRequired).toBe(true);
  });

  async function prepareLocalApplication(page) {
    await load(page);
    await page.evaluate(async ({ request, reply }) => {
      const keys = ["app", "version", "exportDate", STORAGE_KEYS.PLAYBOOK, STORAGE_KEYS.TEAM_NAME];
      window.getCanonicalTeamWorkspaceKeys = () => keys;
      window.buildCanonicalTeamWorkspace = (data) =>
        Object.fromEntries(keys.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]]));
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Old team");
      storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, { title: "Keep draft" });
      await _idbSetPlaybook([{ id: "old", play: "Power" }]);
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      await storageManager.resumeSeasonTransition(request, {
        assertSession() {},
        async submit(value) { return { ...reply, transitionId: value.transitionId }; },
        async readHead() {
          return { teamId: request.teamId, seasonId: "new",
            workspaceRevision: "c".repeat(64), playerReleaseRevision: "d".repeat(64) };
        },
      });
    }, { request: input, reply: response });
  }

  async function applyLocalSeason(page) {
    await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      await storageManager.applyConfirmedSeasonTransition(request.teamId, {
        assertSession() {}, assertDrained() {},
        async readArchive() { return archive; }, async readCurrent() { return remote; },
      });
    }, input);
  }

  for (const phase of ["before application", "after staging", "after restore"]) {
    test(`blocked editor evidence ${phase} stops season application`, async ({ page }) => {
      await prepareLocalApplication(page);
      const result = await page.evaluate(async ({ request, phase }) => {
        const owner = { role: "coach", username: "coach-id", teamId: request.teamId };
        window.getCurrentAuthUser = () => owner;
        const saveEvidence = () => storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
        const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
          workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
        const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
          playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
        let reads = 0;
        if (phase === "before application") await saveEvidence();
        const original = _seasonTransitionRestoreWorkspace;
        if (phase === "after restore") {
          _seasonTransitionRestoreWorkspace = async (...args) => {
            await original(...args);
            await saveEvidence();
          };
        }
        try {
          const error = await storageManager.applyConfirmedSeasonTransition(request.teamId, {
            assertSession() {}, assertDrained() {},
            async readArchive() { return archive; },
            async readCurrent() {
              if (++reads === 2 && phase === "after staging") await saveEvidence();
              return remote;
            },
          }).then(() => "unexpected success", (failure) => failure.message);
          return { error, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
            playbook: await storageManager.getPlaybook(),
            record: await storageManager.getPendingSeasonTransition(request.teamId),
            hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
        } finally {
          _seasonTransitionRestoreWorkspace = original;
        }
      }, { request: input, phase });
      expect(result.error).toMatch(/blocked editor evidence/i);
      expect(result.hold.reviewRequired).toBe(true);
      if (phase === "before application") {
        expect(result.record.application).toBeUndefined();
      } else {
        expect(result.record.application.phase).toBe("applying");
        expect(result.record.application.snapshot.teamName).toBe('"Old team"');
      }
      expect(result.name).toBe(phase === "after restore" ? "New team" : "Old team");
      expect(result.playbook).toEqual(phase === "after restore" ? [] : [{ id: "old", play: "Power" }]);
    });
  }

  test("evidence blocks season handoff but leaves rollback preview available", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach-id", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      window.plays = [];
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: "new" },
        lastWorkspaceRevision: "c".repeat(64),
      });
      await storageManager.appendBlockedEditorEvidence("wristband", { cards: [{ data: [] }] });
      const checks = { assertSession() {}, assertDrained() {} };
      const rollback = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      const handoff = await storageManager.previewSeasonTransitionHandoff("team-a", {
        ...checks, async readCurrent() { throw new Error("Unexpected head read"); },
      }).then(() => "unexpected success", (failure) => failure.message);
      const undo = await storageManager.rollbackSeasonTransition("team-a", rollback, {
        ...checks, confirmed: true, serverTransitionRemains: true,
      }).then(() => "unexpected success", (failure) => failure.message);
      return { rollback, handoff, undo, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        record: await storageManager.getPendingSeasonTransition("team-a") };
    });
    expect(result.handoff).toMatch(/blocked editor evidence/i);
    expect(result.undo).toMatch(/blocked editor evidence/i);
    expect(result.rollback.phase).toBe("applied");
    expect(result.record.application.phase).toBe("applied");
    expect(result.name).toBe("New team");
  });

  test("evidence arriving during handoff prevents a ready preview", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach-id", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      window.plays = [];
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: "new" },
        lastWorkspaceRevision: "c".repeat(64),
      });
      const remote = { teamId: "team-a", seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      let reads = 0;
      return storageManager.previewSeasonTransitionHandoff("team-a", {
        assertSession() {}, assertDrained() {},
        async readCurrent() {
          if (++reads === 2) await storageManager.appendBlockedEditorEvidence("script", { plays: [] });
          return remote;
        },
      }).then(() => "unexpected success", (failure) => failure.message);
    });
    expect(result).toMatch(/blocked editor evidence/i);
  });

  test("evidence during rollback retains both snapshots and reports uncertainty", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach-id", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      const checks = { assertSession() {}, assertDrained() {} };
      const preview = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      const original = _seasonTransitionRestoreWorkspace;
      _seasonTransitionRestoreWorkspace = async (...args) => {
        await original(...args);
        await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      };
      try {
        const error = await storageManager.rollbackSeasonTransition("team-a", preview, {
          ...checks, confirmed: true, serverTransitionRemains: true,
        }).then(() => "unexpected success", (failure) => failure.message);
        return { error, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
          record: await storageManager.getPendingSeasonTransition("team-a"),
          hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
      } finally {
        _seasonTransitionRestoreWorkspace = original;
      }
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.name).toBe("Old team");
    expect(result.record.application.phase).toBe("rollingBack");
    expect(result.record.application.snapshot.teamName).toBe('"Old team"');
    expect(result.record.application.recoverySnapshot.teamName).toBe('"New team"');
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("applies a verified current season only after saving its old workspace and retaining the hold", async ({ page }) => {
    await prepareLocalApplication(page);
    const result = await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      let reads = 0;
      const applied = await storageManager.applyConfirmedSeasonTransition(request.teamId, {
        assertSession() {}, assertDrained() {},
        async readArchive() { return archive; },
        async readCurrent() {
          reads++;
          if (reads === 2) {
            const pending = await storageManager.getPendingSeasonTransition(request.teamId);
            if (pending.application?.phase !== "applying" || pending.application.snapshot.playbook !== archive.workspace.playbook) {
              throw new Error("Preimage was not saved before applying.");
            }
          }
          return remote;
        },
      });
      return { applied, reads, playbook: await storageManager.getPlaybook(),
        name: storageManager.get(STORAGE_KEYS.TEAM_NAME), draft: storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, input);
    expect(result.reads).toBe(2);
    expect(result.applied.application.phase).toBe("applied");
    expect(result.applied.application.snapshot.teamName).toBe('"Old team"');
    expect(result.playbook).toEqual([]);
    expect(result.name).toBe("New team");
    expect(result.draft).toEqual({ title: "Keep draft" });
    expect(result.hold.reviewRequired).toBe(true);
    await load(page);
    expect((await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"))).application.phase).toBe("applied");
  });

  test("handoff preview refuses stale, unhydrated, locally changed, or undrained work", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const target = { teamId: "team-a", seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      const ops = { assertSession() {}, assertDrained() {}, async readCurrent() { return target; } };
      const run = (options = ops) => storageManager.previewSeasonTransitionHandoff("team-a", options)
        .then(() => "unexpected success", (error) => error.message);
      window.plays = [];
      const missingMarkers = await run();
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: "new" },
        lastWorkspaceRevision: "c".repeat(64),
      });
      const stale = await run({ ...ops, readCurrent: async () => ({ ...target, workspaceRevision: "e".repeat(64) }) });
      const undrained = await run({ ...ops, assertDrained() { return false; } });
      let reads = 0;
      const movedDuringReview = await run({ ...ops, async readCurrent() {
        return ++reads === 1 ? target : { ...target, playerReleaseRevision: "e".repeat(64) };
      } });
      window.plays = [{ id: "unsaved" }];
      const unhydrated = await run();
      window.plays = [];
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "new local edit");
      const changed = await run();
      return { missingMarkers, stale, undrained, movedDuringReview, unhydrated, changed,
        record: await storageManager.getPendingSeasonTransition("team-a"),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.missingMarkers).toContain("markers");
    expect(result.stale).toContain("moved");
    expect(result.undrained).toContain("no longer valid");
    expect(result.movedDuringReview).toContain("changed during");
    expect(result.unhydrated).toContain("open playbook");
    expect(result.changed).toContain("workspace changed");
    expect(result.record.application.phase).toBe("applied");
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("handoff preview preserves the old snapshot and still blocks selective import", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    await page.addScriptTag({ url: "/js/playbook-import.js" });
    const result = await page.evaluate(async () => {
      window.plays = [];
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: "new" },
        lastWorkspaceRevision: "c".repeat(64),
      });
      const target = { teamId: "team-a", seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      const ops = { assertSession() {}, assertDrained() {}, async readCurrent() { return target; } };
      const pending = await storageManager.getPendingSeasonTransition("team-a");
      const preview = await storageManager.previewSeasonTransitionHandoff("team-a", ops);
      const activeAfter = await storageManager.getPendingSeasonTransition("team-a");
      const holdAfter = await storageManager.getPendingWorkspaceSyncLedger("team-a");
      const clear = await storageManager.clearPendingWorkspaceSyncLedger()
        .then(() => "unexpected success", (error) => error.message);
      const importError = await _pbApplyArchivedSeasonImport({
        confirmed: true, teamId: "team-a", actorId: "coach-id", seasonId: "new",
        workspaceRevision: "c".repeat(64), playerReleaseRevision: "d".repeat(64),
        archivedSeasonId: "past", archiveRevision: "a".repeat(64), selectedIndices: [0],
      }, {
        ...ops,
        async readArchive() { return { teamId: "team-a", seasonId: "past", workspaceRevision: "a".repeat(64),
          workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } }; },
      }).then(() => "unexpected success", (error) => error.message);
      return { pending, preview, activeAfter, holdAfter, clear, importError,
        stored: await _idbGetPlaybook(), importHold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.preview.previousWorkspace.playbook).toBe('[{"id":"old","play":"Power"}]');
    expect(result.preview.transitionId).toBe(result.pending.transitionId);
    expect(result.activeAfter).toEqual(result.pending);
    expect(result.holdAfter.reviewRequired).toBe(true);
    expect(result.clear).toContain("could not clear");
    expect(result.importError).toContain("recovery must be resolved");
    expect(result.stored).toEqual([]);
    expect(result.importHold).toEqual(result.holdAfter);
  });

  test("a blocked local save stops an in-flight transition before it replaces workspace data", async ({ page }) => {
    await prepareLocalApplication(page);
    const result = await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      let blocked;
      const error = await workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
        storageManager.applyConfirmedSeasonTransition("team-a", {
          assertSession() {}, assertDrained,
          async readArchive() {
            try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "new unsaved edit"); }
            catch (failure) { blocked = failure.code; }
            return { teamId: "team-a", seasonId: "past", workspaceRevision: "a".repeat(64),
              workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
          },
          async readCurrent() { throw new Error("unexpected head read"); },
        }),
      ).then(() => "unexpected success", (failure) => failure.code);
      return { blocked, error, name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        playbook: await storageManager.getPlaybook(),
        record: await storageManager.getPendingSeasonTransition("team-a"),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.blocked).toBe("BC_TAB_LOCK_BUSY");
    expect(result.error).toBe("BC_TAB_WRITE_CONFLICT");
    expect(result.name).toBe("Old team");
    expect(result.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(result.record.application).toBeUndefined();
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("refuses a stale head, different local work, or a changed journal before replacing data", async ({ page }) => {
    await prepareLocalApplication(page);
    const results = await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      const run = (head) => storageManager.applyConfirmedSeasonTransition(request.teamId, {
        assertSession() {}, assertDrained() {},
        async readArchive() { return archive; }, async readCurrent() { return head; },
      }).then(() => "unexpected success", (error) => error.message);
      const stale = await run({ ...remote, playerReleaseRevision: "f".repeat(64) });
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Unpublished edit");
      const local = await run(remote);
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Old team");
      await storageManager.mutatePendingWorkspaceSyncLedger(request.teamId, (hold) => ({
        ...hold, generation: hold.generation + 1, keys: ["playbook"],
      }));
      const journal = await run(remote);
      return { stale, local, journal, playbook: await storageManager.getPlaybook(),
        record: await storageManager.getPendingSeasonTransition(request.teamId) };
    }, input);
    expect(results.stale).toContain("moved");
    expect(results.local).toContain("different local work");
    expect(results.journal).toContain("local work changed");
    expect(results.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(results.record.application).toBeUndefined();
  });

  test("retains the preimage and blocks automatic retries after a partial restore", async ({ page }) => {
    await prepareLocalApplication(page);
    const result = await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      const original = _idbSetPlaybookIfUnchanged;
      let playbookWritten = false;
      _idbSetPlaybookIfUnchanged = async (...args) => {
        await original(...args);
        playbookWritten = true;
      };
      const options = {
        assertSession() {}, assertDrained() { if (playbookWritten) throw new Error("writer lease lost"); },
        async readArchive() { return archive; }, async readCurrent() { return remote; },
      };
      const failure = await storageManager.applyConfirmedSeasonTransition(request.teamId, options)
        .then(() => "unexpected success", (error) => error.message);
      _idbSetPlaybookIfUnchanged = original;
      const retry = await storageManager.applyConfirmedSeasonTransition(request.teamId, {
        ...options, assertDrained() {},
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, retry, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId),
        playbook: await storageManager.getPlaybook(), name: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    }, input);
    expect(result.failure).toContain("playbook was restored");
    expect(result.retry).toContain("cannot be retried automatically");
    expect(result.record.application.phase).toBe("applying");
    expect(result.record.application.snapshot.playbook).toBe('[{"id":"old","play":"Power"}]');
    expect(result.hold.reviewRequired).toBe(true);
    expect(result.playbook).toEqual([]);
    expect(result.name).toBe("Old team");
    const restored = await page.evaluate(async () => {
      const checks = { assertSession() {}, assertDrained() {} };
      const preview = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      const record = await storageManager.rollbackSeasonTransition("team-a", preview, {
        ...checks, confirmed: true, serverTransitionRemains: true,
      });
      return { record, playbook: await storageManager.getPlaybook(),
        name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        draft: storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(restored.record.application.phase).toBe("rolledBack");
    expect(restored.record.application.recoverySnapshot.playbook).toBe("[]");
    expect(restored.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(restored.name).toBe("Old team");
    expect(restored.draft).toEqual({ title: "Keep draft" });
    expect(restored.hold.reviewRequired).toBe(true);
    await load(page);
    const saved = await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"));
    expect(saved.application.phase).toBe("rolledBack");
    expect(saved.application.snapshot.playbook).toBe('[{"id":"old","play":"Power"}]');
    expect(saved.application.recoverySnapshot.playbook).toBe("[]");
  });

  test("requires confirmation and a current review before local rollback", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const checks = { assertSession() {}, assertDrained() {} };
      const preview = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      const missingConfirmation = await storageManager.rollbackSeasonTransition("team-a", preview, checks)
        .then(() => "unexpected success", (error) => error.message);
      const wrongTeam = await storageManager.rollbackSeasonTransition("other-team", preview, {
        ...checks, confirmed: true, serverTransitionRemains: true,
      }).then(() => "unexpected success", (error) => error.message);
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "New edit");
      const changed = await storageManager.rollbackSeasonTransition("team-a", preview, {
        ...checks, confirmed: true, serverTransitionRemains: true,
      }).then(() => "unexpected success", (error) => error.message);
      const fresh = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      await storageManager.mutatePendingWorkspaceSyncLedger("team-a", (hold) => ({
        ...hold, generation: hold.generation + 1, keys: ["teamName"],
      }));
      const pending = await storageManager.rollbackSeasonTransition("team-a", fresh, {
        ...checks, confirmed: true, serverTransitionRemains: true,
      }).then(() => "unexpected success", (error) => error.message);
      return { missingConfirmation, wrongTeam, changed, pending,
        name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        record: await storageManager.getPendingSeasonTransition("team-a") };
    });
    expect(result.missingConfirmation).toContain("server season will not change");
    expect(result.wrongTeam).toContain("server season will not change");
    expect(result.changed).toContain("changed after review");
    expect(result.pending).toContain("local work changed");
    expect(result.name).toBe("New edit");
    expect(result.record.application.phase).toBe("applied");
    expect(result.record.application.recoverySnapshot).toBeUndefined();
  });

  test("an interrupted rollback keeps both snapshots and cannot be blindly retried", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const checks = { assertSession() {}, assertDrained() {} };
      const preview = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      const original = _idbSetPlaybookIfUnchanged;
      let playbookWritten = false;
      _idbSetPlaybookIfUnchanged = async (...args) => {
        await original(...args);
        playbookWritten = true;
      };
      const failure = await storageManager.rollbackSeasonTransition("team-a", preview, {
        assertSession() {}, assertDrained() { if (playbookWritten) throw new Error("writer lease lost"); },
        confirmed: true, serverTransitionRemains: true,
      }).then(() => "unexpected success", (error) => error.message);
      _idbSetPlaybookIfUnchanged = original;
      const retry = await storageManager.rollbackSeasonTransition("team-a", preview, {
        ...checks, confirmed: true, serverTransitionRemains: true,
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, retry, record: await storageManager.getPendingSeasonTransition("team-a"),
        playbook: await storageManager.getPlaybook(), name: storageManager.get(STORAGE_KEYS.TEAM_NAME),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.failure).toContain("playbook was restored");
    expect(result.retry).toContain("preview changed");
    expect(result.record.application.phase).toBe("rollingBack");
    expect(result.record.application.snapshot.playbook).toBe('[{"id":"old","play":"Power"}]');
    expect(result.record.application.recoverySnapshot.playbook).toBe("[]");
    expect(result.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(result.name).toBe("New team");
    expect(result.hold.reviewRequired).toBe(true);
    await load(page);
    expect((await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"))).application.phase).toBe("rollingBack");
  });

  test("failed recovery snapshot storage leaves the applied workspace unchanged", async ({ page }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const result = await page.evaluate(async () => {
      const checks = { assertSession() {}, assertDrained() {} };
      const preview = await storageManager.previewSeasonTransitionRollback("team-a", checks);
      const db = await _openWorkspaceSyncLedgerDB();
      const originalTransaction = db.transaction;
      db.transaction = function (...args) {
        const tx = originalTransaction.apply(this, args);
        const originalStore = tx.objectStore;
        tx.objectStore = function (name) {
          const store = originalStore.call(this, name);
          if (name === "metadata") {
            const put = store.put.bind(store);
            store.put = (value) => {
              if (value.application?.phase === "rollingBack") throw new Error("recovery snapshot storage failed");
              return put(value);
            };
          }
          return store;
        };
        return tx;
      };
      let error;
      try {
        await storageManager.rollbackSeasonTransition("team-a", preview, {
          ...checks, confirmed: true, serverTransitionRemains: true,
        });
      } catch (failure) { error = failure.message; }
      finally { db.transaction = originalTransaction; }
      return { error, record: await storageManager.getPendingSeasonTransition("team-a"),
        playbook: await storageManager.getPlaybook(), name: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    });
    expect(result.error).toBe("recovery snapshot storage failed");
    expect(result.record.application.phase).toBe("applied");
    expect(result.playbook).toEqual([]);
    expect(result.name).toBe("New team");
  });

  test("competing rollback attempts cannot replace each other's recovery snapshot", async ({ page, context }) => {
    await prepareLocalApplication(page);
    await applyLocalSeason(page);
    const second = await context.newPage();
    await load(second);
    await second.evaluate(() => {
      const keys = ["app", "version", "exportDate", STORAGE_KEYS.PLAYBOOK, STORAGE_KEYS.TEAM_NAME];
      window.getCanonicalTeamWorkspaceKeys = () => keys;
      window.buildCanonicalTeamWorkspace = (data) =>
        Object.fromEntries(keys.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]]));
    });
    const preview = (tab) => tab.evaluate(() => storageManager.previewSeasonTransitionRollback("team-a", {
      assertSession() {}, assertDrained() {},
    }));
    const previews = await Promise.all([preview(page), preview(second)]);
    const rollback = (tab, reviewed) => tab.evaluate((value) =>
      storageManager.rollbackSeasonTransition("team-a", value, {
        assertSession() {}, assertDrained() {}, confirmed: true, serverTransitionRemains: true,
      }).then(() => "restored", (error) => error.message), reviewed);
    const results = await Promise.all([rollback(page, previews[0]), rollback(second, previews[1])]);
    expect(results.filter((value) => value === "restored")).toHaveLength(1);
    expect(results.filter((value) => value.includes("preview changed"))).toHaveLength(1);
    const record = await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"));
    expect(record.application.phase).toBe("rolledBack");
    expect(record.application.recoverySnapshot.playbook).toBe("[]");
  });

  test("does not restore when saving the recovery preimage fails", async ({ page }) => {
    await prepareLocalApplication(page);
    const result = await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      const db = await _openWorkspaceSyncLedgerDB();
      const originalTransaction = db.transaction;
      db.transaction = function (...args) {
        const tx = originalTransaction.apply(this, args);
        const originalStore = tx.objectStore;
        tx.objectStore = function (name) {
          const store = originalStore.call(this, name);
          if (name === "metadata") {
            const put = store.put.bind(store);
            store.put = (value) => {
              if (value.application) throw new Error("snapshot storage failed");
              return put(value);
            };
          }
          return store;
        };
        return tx;
      };
      const error = await storageManager.applyConfirmedSeasonTransition(request.teamId, {
        assertSession() {}, assertDrained() {},
        async readArchive() { return archive; }, async readCurrent() { return remote; },
      }).then(() => "unexpected success", (failure) => failure.message);
      db.transaction = originalTransaction;
      return { error, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId),
        playbook: await storageManager.getPlaybook(), name: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    }, input);
    expect(result.error).toBe("snapshot storage failed");
    expect(result.record.application).toBeUndefined();
    expect(result.hold.reviewRequired).toBe(true);
    expect(result.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(result.name).toBe("Old team");
  });

  test("retains the snapshot if the team head moves after it was saved", async ({ page }) => {
    await prepareLocalApplication(page);
    const result = await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      let reads = 0;
      const error = await storageManager.applyConfirmedSeasonTransition(request.teamId, {
        assertSession() {}, assertDrained() {},
        async readArchive() { return archive; },
        async readCurrent() {
          reads++;
          return reads === 1 ? remote : { ...remote, workspaceRevision: "f".repeat(64) };
        },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, record: await storageManager.getPendingSeasonTransition(request.teamId),
        playbook: await storageManager.getPlaybook(), name: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    }, input);
    expect(result.error).toContain("changed before local application");
    expect(result.record.application.phase).toBe("applying");
    expect(result.record.application.snapshot.teamName).toBe('"Old team"');
    expect(result.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(result.name).toBe("Old team");
  });

  test("does not replace local data if new work enters the journal after the snapshot", async ({ page }) => {
    await prepareLocalApplication(page);
    const result = await page.evaluate(async (request) => {
      const archive = { teamId: request.teamId, seasonId: "past", workspaceRevision: request.expectedWorkspaceRevision,
        workspace: { playbook: '[{"id":"old","play":"Power"}]', teamName: '"Old team"' } };
      const remote = { teamId: request.teamId, seasonId: "new", workspaceRevision: "c".repeat(64),
        playerReleaseRevision: "d".repeat(64), workspace: { playbook: "[]", teamName: '"New team"' } };
      let reads = 0;
      const error = await storageManager.applyConfirmedSeasonTransition(request.teamId, {
        assertSession() {}, assertDrained() {},
        async readArchive() { return archive; },
        async readCurrent() {
          if (++reads === 2) {
            await storageManager.mutatePendingWorkspaceSyncLedger(request.teamId, (hold) => ({
              ...hold, generation: hold.generation + 1, keys: ["playbook"],
            }));
          }
          return remote;
        },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, record: await storageManager.getPendingSeasonTransition(request.teamId),
        playbook: await storageManager.getPlaybook(), name: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    }, input);
    expect(result.error).toContain("local work changed");
    expect(result.record.application.phase).toBe("applying");
    expect(result.playbook).toEqual([{ id: "old", play: "Power" }]);
    expect(result.name).toBe("Old team");
  });

  test("persists one request and a hold before sending, then recovers a lost response", async ({ page }) => {
    await load(page);
    await page.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
    const first = await page.evaluate(async (request) => {
      try {
        await storageManager.resumeSeasonTransition(request, {
          assertSession() {},
          async submit(value) {
            const record = await storageManager.getPendingSeasonTransition(value.teamId);
            const hold = await storageManager.getPendingWorkspaceSyncLedger(value.teamId);
            if (record.transitionId !== value.transitionId || !hold.reviewRequired || hold.intentId !== record.holdIntentId) {
              throw new Error("Request was sent before the intent and hold committed.");
            }
            throw new Error("response lost after server commit");
          },
          readHead() { throw new Error("Unexpected head read"); },
        });
      } catch (error) {
        return { error: error.message, record: await storageManager.getPendingSeasonTransition(request.teamId) };
      }
    }, input);
    expect(first.error).toContain("response lost");
    expect(first.record.request.selectedPlayerIds).toEqual(["one", "two"]);
    expect(first.record.receipt).toBeNull();
    await load(page);
    const result = await page.evaluate(async ({ request, reply }) => {
      const saved = await storageManager.getPendingSeasonTransition(request.teamId);
      let submitted;
      const outcome = await storageManager.resumeSeasonTransition(saved.request, {
        assertSession() {},
        async submit(value) {
          submitted = value;
          return { ...reply, transitionId: value.transitionId, replayed: true };
        },
        async readHead() {
          return { teamId: request.teamId, seasonId: "later-season",
            workspaceRevision: "e".repeat(64), playerReleaseRevision: "f".repeat(64) };
        },
      });
      return { submitted, outcome, saved: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, { request: input, reply: response });
    expect(result.submitted.transitionId).toBe(first.record.transitionId);
    expect(result.outcome.receiptIsCurrent).toBe(false);
    expect(result.outcome.currentHead.seasonId).toBe("later-season");
    expect(result.saved.receipt.transitionId).toBe(first.record.transitionId);
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("competing tabs cannot create different requests or lose the hold", async ({ context }) => {
    const first = await context.newPage();
    const second = await context.newPage();
    await Promise.all([load(first), load(second)]);
    await first.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
    const prepare = (page, request) => page.evaluate(async (value) => {
      try {
        return await storageManager.resumeSeasonTransition(value, {
          assertSession() {},
          submit() { throw new Error("sent"); },
          readHead() { throw new Error("unexpected"); },
        });
      } catch (error) {
        return error.message;
      }
    }, request);
    const competing = await Promise.all([
      prepare(first, input), prepare(second, { ...input, nextSeasonName: "different" }),
    ]);
    expect(competing.filter((value) => value === "sent")).toHaveLength(1);
    expect(competing.filter((value) => value.includes("needs recovery"))).toHaveLength(1);
    const record = await first.evaluate(() => storageManager.getPendingSeasonTransition("team-a"));
    const same = await prepare(second, record.request);
    expect(same).toBe("sent");
    const after = await second.evaluate(() => storageManager.getPendingSeasonTransition("team-a"));
    expect(after.transitionId).toBe(record.transitionId);
  });

  test("unmigrated or pending work blocks sending without replacing the journal", async ({ page }) => {
    await load(page);
    const attempt = (request) => page.evaluate(async (value) => {
      let sent = false;
      try {
        await storageManager.resumeSeasonTransition(value, {
          assertSession() {}, submit() { sent = true; }, readHead() {},
        });
      } catch (error) {
        return { message: error.message, sent };
      }
    }, request);
    expect((await attempt(input)).message).toContain("must be migrated");
    await page.evaluate(async () => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      await storageManager.mutatePendingWorkspaceSyncLedger("team-a", () => ({
        teamId: "team-a", v: 1, generation: 1, keys: ["playbook"],
      }));
    });
    const blocked = await attempt(input);
    expect(blocked.sent).toBe(false);
    expect(blocked.message).toContain("Pending team work");
    expect((await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).keys).toEqual(["playbook"]);
    expect(await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"))).toBeNull();
  });

  test("ordinary Clear All still clears local data when no transition is pending", async ({ page }) => {
    await load(page);
    const result = await page.evaluate(async () => {
      localStorage.setItem(STORAGE_KEYS.TEAM_NAME, JSON.stringify("Team"));
      window.showToast = () => {};
      const cleared = await storageManager.clearAll(false);
      return { cleared, teamName: localStorage.getItem(STORAGE_KEYS.TEAM_NAME) };
    });
    expect(result).toEqual({ cleared: true, teamName: null });
  });

  test("keeps the receipt and hold across failed head checks and clear attempts", async ({ page }) => {
    await load(page);
    await page.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
    const result = await page.evaluate(async ({ request, reply }) => {
      try {
        await storageManager.resumeSeasonTransition(request, {
          assertSession() {},
          async submit(value) { return { ...reply, transitionId: value.transitionId }; },
          async readHead() { throw new Error("offline"); },
        });
      } catch (error) {
        return { message: error.message, record: await storageManager.getPendingSeasonTransition(request.teamId) };
      }
    }, { request: input, reply: response });
    expect(result.message).toBe("offline");
    expect(result.record.receipt.nextSeasonId).toBe("new");
    const retry = await page.evaluate(async ({ request }) => {
      let submitted = false;
      const result = await storageManager.resumeSeasonTransition(request, {
        assertSession() {}, submit() { submitted = true; },
        async readHead() {
          return { teamId: request.teamId, seasonId: "new",
            workspaceRevision: "c".repeat(64), playerReleaseRevision: "d".repeat(64) };
        },
      });
      return { result, submitted };
    }, { request: input });
    expect(retry.submitted).toBe(false);
    expect(retry.result.receiptIsCurrent).toBe(true);
    const clearing = await page.evaluate(async () => {
      localStorage.setItem(STORAGE_KEYS.TEAM_NAME, JSON.stringify("Keep me"));
      window.showToast = () => {};
      let ledgerError = "";
      try { await storageManager.clearPendingWorkspaceSyncLedger(); } catch (error) { ledgerError = error.message; }
      const cleared = await storageManager.clearAll(false);
      return { ledgerError, cleared, teamName: localStorage.getItem(STORAGE_KEYS.TEAM_NAME),
        record: await storageManager.getPendingSeasonTransition("team-a") };
    });
    expect(clearing.ledgerError).toContain("could not clear");
    expect(clearing.cleared).toBe(false);
    expect(clearing.teamName).toBe('"Keep me"');
    expect(clearing.record.receipt.nextSeasonId).toBe("new");
  });

  test("aborts both intent and hold when their shared transaction fails", async ({ page }) => {
    await load(page);
    await page.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
    const result = await page.evaluate(async (request) => {
      const db = await _openWorkspaceSyncLedgerDB();
      const originalTransaction = db.transaction;
      db.transaction = function (...args) {
        const tx = originalTransaction.apply(this, args);
        const originalStore = tx.objectStore;
        tx.objectStore = function (name) {
          const store = originalStore.call(this, name);
          if (name === "metadata") {
            const put = store.put.bind(store);
            store.put = (value) => {
              put(value);
              throw new Error("simulated write failure");
            };
          }
          return store;
        };
        return tx;
      };
      let sent = false;
      let message;
      try {
        await storageManager.resumeSeasonTransition(request, {
          assertSession() {}, submit() { sent = true; }, readHead() {},
        });
      } catch (error) {
        message = error.message;
      } finally {
        db.transaction = originalTransaction;
      }
      return { message, sent, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, input);
    expect(result.message).toBe("simulated write failure");
    expect(result.sent).toBe(false);
    expect(result.record).toBeNull();
    expect(result.hold).toBeNull();
  });

  test("preserves the receipt when the session changes after a response", async ({ page }) => {
    await load(page);
    await page.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
    const result = await page.evaluate(async ({ request, reply }) => {
      let current = true;
      let readHead = false;
      try {
        await storageManager.resumeSeasonTransition(request, {
          assertSession() { if (!current) throw new Error("session changed"); },
          async submit(value) { current = false; return { ...reply, transitionId: value.transitionId }; },
          readHead() { readHead = true; },
        });
      } catch (error) {
        return { message: error.message, readHead, record: await storageManager.getPendingSeasonTransition(request.teamId) };
      }
    }, { request: input, reply: response });
    expect(result.message).toBe("session changed");
    expect(result.readHead).toBe(false);
    expect(result.record.receipt.nextSeasonId).toBe("new");
  });

  test("rejects malformed acknowledgements and preserves a changed hold for recovery", async ({ page }) => {
    await load(page);
    await page.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
    const result = await page.evaluate(async (request) => {
      let message;
      try {
        await storageManager.resumeSeasonTransition(request, {
          assertSession() {}, submit: async () => ({ committed: true, conflict: false, transitionId: "wrong" }),
          readHead() { throw new Error("unexpected"); },
        });
      } catch (error) { message = error.message; }
      const record = await storageManager.getPendingSeasonTransition(request.teamId);
      await storageManager.mutatePendingWorkspaceSyncLedger(request.teamId, (current) => ({
        ...current, intentId: "a".repeat(32),
      }));
      const holdError = await storageManager.getPendingSeasonTransition(request.teamId)
        .then(() => "", (error) => error.message);
      return { message, receipt: record.receipt, holdError };
    }, input);
    expect(result.message).toContain("response is invalid");
    expect(result.receipt).toBeNull();
    expect(result.holdError).toContain("hold is unavailable");
  });

  test("the transition hold blocks current cloud and media writers", async ({ page }) => {
    await load(page);
    await page.addScriptTag({ url: "/js/media-upload-outbox.js" });
    await page.evaluate((request) => {
      window.getCurrentAuthUser = () => ({ teamId: request.teamId, role: "coach", username: "test-coach" });
      window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: request.teamId,
        workspaceSeasonOrigin: { teamId: request.teamId, seasonId: null },
      });
    }, input);
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    await page.addScriptTag({ content: source.replace(anchor, `
      window.testPushCount = 0;
      pushCloudBackupInternal = async () => { window.testPushCount++; };
      recordPublishActivity = () => {};
      updateCloudSyncModalStatus = () => {};
      ${anchor}
    `) });
    const result = await page.evaluate(async (request) => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      try {
        await storageManager.resumeSeasonTransition(request, {
          assertSession() {}, submit() { throw new Error("offline"); }, readHead() {},
        });
      } catch (error) {
        if (error.message !== "offline") throw error;
      }
      const publish = await publishTeamWorkspace({ silent: true, throwOnError: true })
        .then(() => "success", (error) => error.code);
      const media = await mediaUploadOutbox.checkLocalRetryOrigin({ teamId: request.teamId, seasonId: null });
      return { publish, media, pushes: window.testPushCount };
    }, input);
    expect(result.publish).toBe("BC_WORKSPACE_REVISION_REVIEW");
    expect(result.media.ok).toBe(false);
    expect(result.pushes).toBe(0);
  });

  test("the browser transport keeps its intent on disabled, conflict, and session-change responses", async ({ page }) => {
    await load(page);
    await page.evaluate(() => {
      window.testUser = { teamId: "team-a", role: "admin", username: "test-coach",
        d1UserId: "coach-id", loginAt: "test-session" };
      window.getCurrentAuthUser = () => window.testUser;
    });
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    await page.addScriptTag({ content: source.replace(anchor, `
      window.testResumeSeasonTransition = _cloudResumeSeasonTransition;
      ${anchor}
    `) });
    const result = await page.evaluate(async ({ request, reply }) => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      const originalFetch = window.fetch;
      const sent = [];
      const options = { assertDrained() {} };
      let phase = "disabled";
      window.fetch = async (url, options) => {
        sent.push({ url, team: options.headers["X-BC-Expected-Team"], body: JSON.parse(options.body) });
        if (phase === "disabled") {
          return new Response(JSON.stringify({ ok: false, code: "BC_SEASON_CREATION_NOT_READY", error: "Not available" }), { status: 503 });
        }
        if (phase === "conflict") {
          return new Response(JSON.stringify({ ok: false, committed: false, conflict: true }), { status: 409 });
        }
        window.testUser = { ...window.testUser, d1UserId: "different-coach" };
        return new Response(JSON.stringify({ ...reply, ok: true, transitionId: sent[0].body.transitionId }), { status: 200 });
      };
      const missingDrain = await window.testResumeSeasonTransition(request)
        .then(() => "unexpected success", (error) => error.message);
      const wrongActor = await window.testResumeSeasonTransition({ ...request, actorId: "different-coach" }, options)
        .then(() => "unexpected success", (error) => error.message);
      const disabled = await window.testResumeSeasonTransition(request, options)
        .then(() => "unexpected success", (error) => error.code);
      phase = "conflict";
      const conflict = await window.testResumeSeasonTransition(request, options);
      phase = "session-change";
      const changed = await window.testResumeSeasonTransition(request, options)
        .then(() => "unexpected success", (error) => error.code);
      window.fetch = originalFetch;
      return { missingDrain, wrongActor, disabled, conflict, changed, sent,
        record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, { request: input, reply: response });
    expect(result.missingDrain).toContain("drained writers");
    expect(result.wrongActor).toContain("current session");
    expect(result.disabled).toBe("BC_SEASON_CREATION_NOT_READY");
    expect(result.conflict).toMatchObject({ committed: false, conflict: true, recoveryRequired: true });
    expect(result.changed).toBe("BC_WORKSPACE_AUTH_CONTEXT_CHANGED");
    expect(result.sent).toHaveLength(3);
    expect(result.sent.every((entry) => entry.team === "team-a")).toBe(true);
    expect(new Set(result.sent.map((entry) => entry.body.transitionId)).size).toBe(1);
    expect(result.record.receipt).toBeNull();
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("a lost drain during transition submission retains the request without trusting the response", async ({ page }) => {
    await load(page);
    await page.evaluate(() => {
      window.testUser = { teamId: "team-a", role: "admin", username: "test-coach",
        d1UserId: "coach-id", loginAt: "test-session" };
      window.getCurrentAuthUser = () => window.testUser;
    });
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    await page.addScriptTag({ content: source.replace(anchor, `
      window.testResumeSeasonTransition = _cloudResumeSeasonTransition;
      ${anchor}
    `) });
    const result = await page.evaluate(async ({ request, reply }) => {
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      let drained = true;
      const sent = [];
      window.fetch = async (_url, options) => {
        const payload = JSON.parse(options.body);
        sent.push(payload.transitionId);
        drained = false;
        return new Response(JSON.stringify({ ...reply, ok: true, transitionId: payload.transitionId }));
      };
      const error = await window.testResumeSeasonTransition(request, {
        assertDrained() { if (!drained) throw new Error("writer drain lost"); },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, sent, record: await storageManager.getPendingSeasonTransition(request.teamId),
        hold: await storageManager.getPendingWorkspaceSyncLedger(request.teamId) };
    }, { request: input, reply: response });
    expect(result.error).toContain("writer drain lost");
    expect(result.sent).toEqual([result.record.transitionId]);
    expect(result.record.receipt).toBeNull();
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("rejects stale season plans and dismisses roster selections on account change", async ({ page }) => {
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      window.getCurrentAuthUser = () => ({ teamId: "team-a", role: "admin", username: "coach-id" });
      showUpload();
    });
    let revision = input.expectedWorkspaceRevision;
    await page.route("**/workspace/revision", (route) => {
      if (route.request().headers()["x-bc-workspace-read-only"] !== "1") return route.continue();
      return route.fulfill({ json: { ok: true, revision, playerReleaseRevision: input.expectedPlayerReleaseRevision,
        seasonId: "active", workspace: { app: "BCOffense", playbook: '[{"id":"one","play":"Power"}]', teamRoster: "[]" } } });
    });
    const saved = { schema: "bcoffense.season-plan/v1", transition: { ...input, expectedSeasonId: "active", selectedPlayerIds: [] },
      carryover: [{ sourceIndex: 0, sourceId: "another" }], skipped: [] };
    const reopen = () => page.locator("#pbSeasonPlanFile").setInputFiles({
      name: "season-plan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(saved)),
    });
    const downloads = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    await reopen();
    const notice = (text) => page.locator(".toast").filter({ hasText: text });
    await expect(notice("The selections in this plan do not match the published roster or playbook.")).toBeVisible();
    saved.carryover = [];
    revision = "d".repeat(64);
    await reopen();
    await expect(notice("This plan belongs to a different account, season, or published revision")).toBeVisible();
    const open = page.getByRole("button", { name: "Plan without changing data" });
    const form = page.getByRole("dialog", { name: "Plan a new season" });
    await open.click();
    await expect(form.getByLabel("Name for the season being archived")).toBeHidden();
    await form.getByLabel("New season name").fill("Fresh start");
    await form.getByRole("button", { name: "Review plan" }).click();
    const review = page.getByRole("dialog", { name: "Review season plan" });
    await expect(review).toContainText("Optional carryover after reset: 0 eligible");
    revision = "e".repeat(64);
    await review.getByRole("button", { name: "Download plan" }).click();
    await expect(notice("The published workspace changed. Reopen the planner")).toBeVisible();
    await open.click();
    await expect(form).toBeVisible();
    await page.evaluate(() => {
      window.getCurrentAuthUser = () => ({ teamId: "team-a", role: "player", username: "other" });
      window.dispatchEvent(new Event("bc-auth-context-changed"));
    });
    await expect(form).toHaveCount(0);
    await page.evaluate(() => openSeasonSetupPlan());
    await expect(notice("Sign in as a team administrator to plan a new season.")).toBeVisible();
    expect(downloads).toEqual([]);
  });

  test("an ordinary empty playbook still requires import without a completed handoff", async ({ page }) => {
    await load(page);
    await page.evaluate(async () => {
      await _idbSetPlaybook([]);
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: "new" },
        lastWorkspaceRevision: "c".repeat(64),
      });
    });
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true,
      user: { teamId: "team-a", role: "admin", username: "test-coach", d1UserId: "coach-id" } } }));
    await page.route("**/workspace/revision", (route) => route.fulfill({ status: 503, json: { error: "Offline fixture" } }));
    await page.goto("/");
    await page.waitForFunction(() => document.body.classList.contains("app-ready"));
    await dismissFirstUse(page);
    await page.evaluate(() => showTab("playbook"));
    await expect(page.getByRole("button", { name: "Import or Restore" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add your first play" })).toHaveCount(0);
    await page.evaluate(() => addNewPlay());
    await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
    await expect(page.locator(".toast-error").filter({ hasText: "Import a playbook CSV first" })).toBeVisible();
    expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([]);
  });

  test("first-season edits can queue after first paint but never during a critical restore", async ({ page }) => {
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/startup-orchestrator.js" });
    expect(await page.evaluate(async () => {
      const canQueue = (reason) => !appStartup.shouldSuppressCloudAutoPush("playbook", reason);
      const before = canQueue("first-season-play");
      appStartup.markFirstPaintReleased({ stabilizeMs: 60000 });
      return { before, after: canQueue("first-season-play"), backfill: canQueue("set"),
        restoring: await appStartup.runCritical("restore", () => canQueue("first-season-play")) };
    })).toEqual({ before: false, after: true, backfill: false, restoring: false });
  });

  test("normal edits can queue after a post-startup storage reload settles", async ({ page }) => {
    await page.clock.install();
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/startup-orchestrator.js" });
    await page.evaluate(() => appStartup.markFirstPaintReleased());
    await page.clock.fastForward(5000);
    expect(await page.evaluate(() => appStartup.shouldSuppressCloudAutoPush("playbook", "set"))).toBe(false);
    await page.evaluate(() => appStartup.runCritical("storage-reload", () => {}));
    expect(await page.evaluate(() => appStartup.shouldSuppressCloudAutoPush("playbook", "set"))).toBe(true);
    await page.clock.fastForward(5000);
    expect(await page.evaluate(() => appStartup.shouldSuppressCloudAutoPush("playbook", "set"))).toBe(false);
  });

  for (const completeHandoff of [false, true]) test(completeHandoff
    ? "finishes the real internal transition on the originating device and edits the new season"
    : "recovers a lost reply from the real internal transition and reloads the actual head", async ({
    page: defaultPage, browser, baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent,
  }) => {
    const root = join(__dirname, "../..");
    const revisions = await import(pathToFileURL(join(root, "functions/_lib/workspace-revisions.js")).href);
    const releases = await import(pathToFileURL(join(root, "functions/_lib/player-release.js")).href);
    const { handleSeasonTransitionRequest, onRequestGet: getArchive } = await import(pathToFileURL(join(root, "functions/workspace/seasons.js")).href);
    const { onRequestGet: getWorkspace, onRequestPut: putWorkspace } = await import(pathToFileURL(join(root, "functions/workspace/revision.js")).href);
    const { createSessionCookie } = await import(pathToFileURL(join(root, "functions/_lib/auth.js")).href);
    const db = new DatabaseSync(":memory:");
    let originatingDevice;
    try {
      // WebKit needs a disk-backed profile to persist actual IndexedDB blobs.
      if (completeHandoff) originatingDevice = await browser.browserType().launchPersistentContext("", {
        baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, serviceWorkers: "block",
      });
      const page = originatingDevice ? originatingDevice.pages()[0] || await originatingDevice.newPage() : defaultPage;
      for (const name of readdirSync(join(root, "migrations")).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
        db.exec(readFileSync(join(root, "migrations", name), "utf8"));
      }
      db.exec(`
        PRAGMA foreign_keys = ON;
        INSERT INTO teams(id, name) VALUES ('team-a', 'Team A');
        INSERT INTO users(id, email, display_name, role, team_id)
          VALUES ('coach-id', 'coach@example.invalid', 'Coach', 'admin', 'team-a');
        UPDATE team_clip_legacy_write_controls SET state = 'draining';
        UPDATE team_clip_legacy_write_controls SET state = 'frozen';
        INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('team-a', 'epoch', 'ready');
      `);
      const database = {
        prepare(sql) {
          return { bind(...values) { return {
            sql, values,
            async first() { return db.prepare(sql).get(...values) || null; },
            async all() { return { success: true, results: db.prepare(sql).all(...values) }; },
          }; } };
        },
        async batch(statements) {
          db.exec("BEGIN");
          try {
            const results = statements.map(({ sql, values }) => ({
              meta: { changes: Number(db.prepare(sql).run(...values).changes) },
            }));
            db.exec("COMMIT");
            return results;
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        },
      };
      const objects = new Map();
      const bucket = {
        async head(key) { return objects.get(key) || null; },
        async get(key) { return objects.get(key) || null; },
        async put(key, value, options) {
          const bytes = new Uint8Array(value);
          objects.set(key, { size: bytes.byteLength, body: bytes, customMetadata: options.customMetadata,
            async text() { return new TextDecoder().decode(bytes); },
            async arrayBuffer() { return bytes.slice().buffer; } });
        },
      };
      const env = { DB: database, CLIPS: bucket, AUTH_SESSION_SECRET: "isolated-season-transition-test-secret" };
      const cookie = (await createSessionCookie({
        username: "test-coach", role: "admin", d1: true, d1_user_id: "coach-id",
      }, env)).split(";")[0];
      const oldPlays = [{ id: "old", play: "Power", keyPlayer1: "H", keyPlayerName1: "Previous player" },
        { id: "leave", play: "Counter" }];
      const oldRoster = [{ id: "one", name: "Returning Player" }, { id: "two", name: "Former Player" }];
      const oldWorkspace = {
        app: "BCOffense", playbook: JSON.stringify(oldPlays),
        teamName: JSON.stringify("Team A"), teamRoster: JSON.stringify(oldRoster),
      };
      const initialRelease = await releases.buildPlayerRelease(oldWorkspace, { teamId: "team-a" });
      const initial = await revisions.commitWorkspaceAndPlayerRelease(env, bucket, {
        teamId: "team-a", workspacePayload: JSON.stringify(oldWorkspace),
        playerReleasePayload: releases.serializePlayerRelease(initialRelease).text,
      });
      const reads = [];
      // WebKit cannot fulfill a mocked 304. Serve the handler's real response
      // over loopback and forward everything else to the local app fixture.
      expect(new URL(baseURL).hostname).toBe("127.0.0.1");
      const plannerServer = createServer(async (req, res) => {
        if (req.url === "/workspace/revision" && req.headers["x-bc-workspace-read-only"] === "1") {
          try {
            const result = await getWorkspace({
              request: new Request(new URL(req.url, baseURL), {
                method: req.method, headers: { ...req.headers, cookie },
              }), env,
            });
            reads.push([result.status, req.method, req.headers["x-bc-expected-team"],
              req.headers["x-bc-expected-actor"], req.headers["x-bc-require-edit-workspace"]]);
            res.writeHead(result.status, Object.fromEntries(result.headers));
            res.end(await result.text());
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
        plannerServer.once("error", reject);
        plannerServer.listen(0, "127.0.0.1", resolve);
      });
      let plannerDevice;
      let plan;
      try {
        plannerDevice = await browser.newContext({ baseURL: `http://127.0.0.1:${plannerServer.address().port}`,
          serviceWorkers: "block", viewport, isMobile, hasTouch, deviceScaleFactor, userAgent });
        const planner = await plannerDevice.newPage();
        await login(planner, { role: "admin", username: "admin" });
        await dismissFirstUse(planner);
        await planner.evaluate(() => {
          window.getCurrentAuthUser = () => ({ teamId: "team-a", role: "admin", username: "test-coach", d1UserId: "coach-id" });
          showUpload();
        });
        await planner.getByRole("button", { name: "Plan without changing data" }).click();
        const form = planner.getByRole("dialog", { name: "Plan a new season" });
        await form.getByLabel("Name for the season being archived").fill(input.previousSeasonName);
        await form.getByLabel("New season name").fill(input.nextSeasonName);
        await form.getByRole("checkbox", { name: "Returning Player", exact: true }).check();
        const calls = form.getByRole("group", { name: "Plays to bring back after the reset" });
        await calls.getByRole("searchbox").fill("pow");
        await calls.getByLabel("Select all matching").check();
        await form.getByRole("button", { name: "Review plan" }).click();
        const review = planner.getByRole("dialog", { name: "Review season plan" });
        await expect(review).toContainText("Start with 0 plays and 1 of 2 roster players");
        await expect(review).toContainText("Optional carryover after reset: 1 eligible");
        await review.getByRole("button", { name: "Edit selections" }).click();
        await expect(calls.getByRole("checkbox", { name: "Power" })).toBeChecked();
        await form.getByRole("button", { name: "Review plan" }).click();
        const download = planner.waitForEvent("download");
        await review.getByRole("button", { name: "Download plan" }).click();
        const planPath = await (await download).path();
        plan = JSON.parse(readFileSync(planPath, "utf8"));
        expect(plan.transition).toEqual({ ...input, expectedWorkspaceRevision: initial.workspace.revision,
          expectedPlayerReleaseRevision: initial.playerRelease.revision, selectedPlayerIds: ["one"] });
        expect(plan.carryover).toEqual([{ sourceIndex: 0, sourceId: "old", label: "Power" }]);
        await planner.locator("#pbSeasonPlanFile").setInputFiles(planPath);
        await expect(form.getByLabel("New season name")).toHaveValue(input.nextSeasonName);
        await expect(form.getByRole("checkbox", { name: "Returning Player", exact: true })).toBeChecked();
        await expect(calls.getByRole("checkbox", { name: "Power" })).toBeChecked();
        await expect(calls.getByRole("checkbox", { name: "Counter" })).not.toBeChecked();
        await form.getByRole("button", { name: "Cancel" }).click();
        expect(reads).toEqual([200, 304, 200].map((status) => [status, "GET", "team-a", "coach-id", "1"]));
        expect(db.prepare("SELECT count(*) AS n FROM team_season_transitions").get().n).toBe(0);
      } finally {
        try { await plannerDevice?.close(); }
        finally { await new Promise((resolve) => plannerServer.close(resolve)); }
      }
      const request = plan.transition;
      const sent = [];
      const serveSeasons = async (route) => {
        if (route.request().method() === "GET") {
          const headers = route.request().headers();
          const result = await getArchive({
            request: new Request(route.request().url(), { headers: {
              Cookie: cookie, "X-BC-Expected-Team": headers["x-bc-expected-team"],
              "X-BC-Expected-Actor": headers["x-bc-expected-actor"],
              "X-BC-Require-Edit-Workspace": headers["x-bc-require-edit-workspace"],
            } }),
            env,
          });
          return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
        }
        const body = route.request().postDataJSON();
        sent.push(body);
        const result = await handleSeasonTransitionRequest({
          request: new Request("https://bcoffense.example/workspace/seasons", {
            method: "POST",
            headers: { Cookie: cookie, "Content-Type": route.request().headers()["content-type"],
              "X-BC-Expected-Team": route.request().headers()["x-bc-expected-team"] },
            body: JSON.stringify(body),
          }),
          env,
        });
        if (sent.length === 1) return route.abort("failed");
        return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
      };
      let allowPublish = false;
      const serveWorkspace = async (route) => {
        const method = route.request().method();
        if (method !== "GET" && !(allowPublish && method === "PUT")) {
          return route.fulfill({ status: 503, json: { error: "Local publish paused" } });
        }
        const headers = new Headers(route.request().headers());
        headers.set("Cookie", cookie);
        headers.delete("If-None-Match"); // WebKit's routed responses cannot fulfill 304.
        const result = await (method === "PUT" ? putWorkspace : getWorkspace)({
          request: new Request(route.request().url(), { method, headers, body: route.request().postDataBuffer() }),
          env,
        });
        return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
      };
      await page.route("**/workspace/seasons**", serveSeasons);
      await page.route("**/workspace/revision", serveWorkspace);
      await load(page);
      await page.evaluate(async ({ oldPlays, oldRoster, request }) => {
        await _idbSetPlaybook(oldPlays);
        storageManager.set(STORAGE_KEYS.TEAM_NAME, "Team A");
        storageManager.set(STORAGE_KEYS.TEAM_ROSTER, oldRoster);
        storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
          workspaceTeamId: request.teamId, workspaceSeasonOrigin: { teamId: request.teamId, seasonId: request.expectedSeasonId },
          lastWorkspaceRevision: request.expectedWorkspaceRevision, lastPullAt: "preserve-this-setting",
        });
      }, { oldPlays, oldRoster, request });
      const loadTransport = async (target = page) => {
        await target.evaluate(() => {
          window.testUser = {
            teamId: "team-a", role: "admin", username: "test-coach",
            d1UserId: "coach-id", loginAt: "test-session",
          };
          window.getCurrentAuthUser = () => window.testUser;
        });
        const source = readFileSync(join(root, "js/cloud-sync.js"), "utf8");
        const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
        expect(source).toContain(anchor);
        await target.addScriptTag({ content: source.replace(anchor, `
          window.testResumeSeasonTransition = _cloudResumeSeasonTransition;
          window.testApplySeasonTransition = _cloudApplyConfirmedSeasonTransition;
          window.testPrepareSeasonHandoff = _cloudPreviewSeasonTransitionHandoff;
          window.testFinishSeasonHandoff = _cloudFinishSeasonTransitionHandoff;
          window.testCarryover = _cloudApplyArchivedSeasonImport;
          window.testLatchUnjournaled = () => pendingWorkspaceSyncUnjournaledErrors.set("team-a", new Error("Unjournaled work"));
          ${anchor}
        `) });
        await target.evaluate(() => workspaceTabCoordinator.startWorkspaceTabLease());
      };
      await loadTransport();
      await page.evaluate(() => storageManager.migratePendingWorkspaceSyncLedger([]));
      const run = (savedRequest) => page.evaluate(async (value) => {
        try {
          return await workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
            window.testResumeSeasonTransition(value, { assertDrained }));
        } catch (error) { return { error: error.message }; }
      }, savedRequest);
      expect((await run(request)).error).toBeTruthy();
      expect(db.prepare("SELECT count(*) AS n FROM team_season_transitions WHERE team_id = 'team-a'").get().n).toBe(1);
      await load(page);
      await loadTransport();
      const saved = await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"));
      const recovered = await run(saved.request);
      expect(sent).toHaveLength(2);
      expect(sent[1].transitionId).toBe(sent[0].transitionId);
      expect(recovered.committed).toBe(true);
      expect(recovered.receiptIsCurrent).toBe(true);
      expect(recovered.recoveryRequired).toBe(true);
      expect(db.prepare("SELECT count(*) AS n FROM team_season_transitions WHERE team_id = 'team-a'").get().n).toBe(1);
      const current = await revisions.readCurrentWorkspaceRevision(env, bucket, "team-a");
      const workspace = JSON.parse(await current.payload.text());
      expect(JSON.parse(workspace.playbook)).toEqual([]);
      expect(JSON.parse(workspace.teamRoster)).toEqual([oldRoster[0]]);
      expect(JSON.parse(workspace.teamName)).toBe("Team A");
      const invalidDrain = await page.evaluate(() =>
        window.testApplySeasonTransition("team-a", { assertDrained: async () => {} })
          .then(() => "unexpected success", (error) => error.message));
      expect(invalidDrain).toContain("must be synchronous");
      const wrongActor = await page.evaluate(async () => {
        window.testUser = { ...window.testUser, d1UserId: "another-coach" };
        try {
          return await workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
            window.testApplySeasonTransition("team-a", { assertDrained }))
            .then(() => "unexpected success", (error) => error.message);
        } finally {
          window.testUser = { ...window.testUser, d1UserId: "coach-id" };
        }
      });
      expect(wrongActor).toContain("current session");
      const noPermission = await page.evaluate(async () => {
        window.testUser = { ...window.testUser, role: "coach", managedCoach: true, permissions: [] };
        try {
          return await workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
            window.testApplySeasonTransition("team-a", { assertDrained }))
            .then(() => "unexpected success", (error) => error.message);
        } finally {
          window.testUser = { ...window.testUser, role: "admin", managedCoach: false };
        }
      });
      expect(noPermission).toContain("edit access");
      expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual(oldPlays);
      const archiveObject = objects.get(initial.workspace.r2Key);
      objects.set(initial.workspace.r2Key, { ...archiveObject, async text() { return "corrupt archive"; } });
      const corrupt = await page.evaluate(() =>
        workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
          window.testApplySeasonTransition("team-a", { assertDrained }))
          .then(() => "unexpected success", (error) => error.message));
      expect(corrupt).toMatch(/integrity|invalid/i);
      expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual(oldPlays);
      expect((await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"))).application).toBeUndefined();
      objects.set(initial.workspace.r2Key, archiveObject);
      const applied = await page.evaluate(async () => {
        const record = await workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
          window.testApplySeasonTransition("team-a", { assertDrained }));
        return { record, playbook: await storageManager.getPlaybook(),
          roster: storageManager.get(STORAGE_KEYS.TEAM_ROSTER),
          hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
      });
      expect(applied.record.application.phase).toBe("applied");
      expect(JSON.parse(applied.record.application.snapshot.playbook)).toEqual(oldPlays);
      expect(applied.playbook).toEqual([]);
      expect(applied.roster).toEqual([oldRoster[0]]);
      expect(applied.hold.reviewRequired).toBe(true);
      if (completeHandoff) {
        await page.addScriptTag({ url: "/js/media-upload-outbox.js" });
        const upload = await page.evaluate(() => mediaUploadOutbox.enqueue({
          kind: "clip", target: "previous-season", blob: new Blob(["original clip"]),
        }));
        await load(page);
        for (const owner of ["workspace-sync", "media-upload-outbox", "discussion-outbox"]) {
          await page.addScriptTag({ url: `/js/${owner}.js` });
        }
        await loadTransport();
        await page.exposeFunction("checkIsolatedClients", () => page.context().pages().length === 1);
        const id = applied.record.transitionId;
        const finish = () => page.evaluate((id) =>
          window.testFinishSeasonHandoff("team-a", id, window.checkIsolatedClients), id);
        const other = await page.context().newPage();
        try {
          await other.goto("/offline.html");
          await expect(finish()).rejects.toThrow(/other app or recovery tabs/);
        } finally { await other.close(); }
        const draft = { title: "Keep practice", savedAt: new Date().toISOString() };
        expect(await page.evaluate((draft) => storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, draft, { skipCloudAutoPush: true }), draft)).toBe(true);
        await expect(finish()).rejects.toThrow(/draft before switching seasons/);
        expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT))).toEqual(draft);
        await page.evaluate(() => storageManager.remove(STORAGE_KEYS.SCRIPT_DRAFT));
        await expect(finish()).rejects.toThrow(/pending uploads or messages/i);
        expect(await page.evaluate(async (id) => {
          const job = await mediaUploadOutbox.get(id, { includeBlob: true });
          return [job.generation, job.state, await job.blob.text()];
        }, upload.id)).toEqual([upload.generation, "queued", "original clip"]);
        expect(await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"))).toEqual(applied.record);
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toEqual(applied.hold);
        await page.evaluate(({ id, generation }) => mediaUploadOutbox.remove(id, { generation }), upload);
        expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS).workspaceSeasonOrigin.seasonId)).toBeNull();
        // Abort the last transaction after the separate marker store has advanced.
        await page.evaluate(() => {
          const add = IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add = function (value, ...args) {
            if (value?.key?.startsWith("completed-season-transition-v1:")) {
              IDBObjectStore.prototype.add = add;
              throw new Error("Checkpoint unavailable");
            }
            return add.call(this, value, ...args);
          };
        });
        await expect(finish()).rejects.toThrow(/Checkpoint unavailable/);
        expect(await page.evaluate(() => storageManager.getPendingSeasonTransition("team-a"))).toEqual(applied.record);
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toEqual(applied.hold);
        expect((await finish()).previousWorkspace).toEqual(applied.record.application.snapshot);
        expect(await page.evaluate(() => storageManager.hasSeasonRecoveryRecords())).toBe(false);
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toBeNull();
        expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS))).toMatchObject({
          lastPullAt: "preserve-this-setting", lastWorkspaceRevision: applied.record.receipt.workspaceRevision,
          workspaceSeasonOrigin: { teamId: "team-a", seasonId: applied.record.receipt.nextSeasonId },
        });
        await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true,
          user: { teamId: "team-a", role: "admin", username: "test-coach", d1UserId: "coach-id" } } }));
        await page.goto("/");
        await page.waitForFunction(() => document.body.classList.contains("app-ready") &&
          window.getCurrentAuthUser()?.teamId === "team-a");
        await dismissFirstUse(page);
        expect(await page.evaluate(() => ({ plays, roster: storageManager.get(STORAGE_KEYS.TEAM_ROSTER) })))
          .toEqual({ plays: [], roster: [oldRoster[0]] });
        await page.evaluate(() => showTab("playbook"));
        await page.getByRole("button", { name: "Add your first play" }).click();
        const editor = page.locator("#playEditorOverlay");
        await editor.locator('[data-field="play"]').fill("New season only");
        const settings = await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS));
        const expectSaveRefused = async () => {
          expect(await page.evaluate(() => savePlayEditor())).toBe(false);
          await expect(editor.locator('[data-field="play"]')).toHaveValue("New season only");
          expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([]);
        };
        await page.evaluate((settings) => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
          ...settings, workspaceSeasonOrigin: { teamId: "team-a", seasonId: "different-season" },
        }, { skipCloudAutoPush: true }), settings);
        await expectSaveRefused();
        await page.evaluate((settings) => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, settings, { skipCloudAutoPush: true }), settings);
        expect(await page.evaluate(async () => {
          const current = window.getCurrentAuthUser;
          window.getCurrentAuthUser = () => ({ ...current(), teamId: "team-b" });
          try { return await savePlayEditor(); }
          finally { window.getCurrentAuthUser = current; }
        })).toBe(false);
        expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([]);
        await page.evaluate((hold) => storageManager.mutatePendingWorkspaceSyncLedger("team-a", () => hold), applied.hold);
        await expectSaveRefused();
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toEqual(applied.hold);
        await page.evaluate((hold) => storageManager.mutatePendingWorkspaceSyncLedger("team-a", (current) => {
          if (current?.intentId !== hold.intentId) throw new Error("Unexpected test journal");
          return null;
        }), applied.hold);
        await editor.locator('[data-action="savePlayEditor"]').click();
        await expect.poll(() => page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.play)))
          .toEqual(["New season only"]);
        await expect.poll(() => page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a")))
          .toMatchObject({ baseRevision: applied.record.receipt.workspaceRevision,
            seasonOrigin: { teamId: "team-a", seasonId: applied.record.receipt.nextSeasonId }, keys: expect.arrayContaining(["playbook"]) });
        const checkpoint = await page.evaluate(async (seasonId) => {
          const db = await workspaceRecoveryLedger.open();
          return new Promise((resolve, reject) => {
            const read = db.transaction("metadata").objectStore("metadata").get(_seasonHandoffCheckpointKey("team-a", seasonId));
            read.onsuccess = () => resolve(read.result);
            read.onerror = () => reject(read.error);
          });
        }, applied.record.receipt.nextSeasonId);
        expect(checkpoint.record).toEqual(applied.record);
        expect(checkpoint.hold).toEqual(applied.hold);
        allowPublish = true;
        expect(await page.evaluate(() => flushCloudAutoPush())).toBe(true);
        const published = await revisions.readCurrentWorkspaceRevision(env, bucket, "team-a");
        const nextWorkspace = JSON.parse(await published.payload.text());
        expect(published.pointer.seasonId).toBe(applied.record.receipt.nextSeasonId);
        expect(published.pointer.workspaceRevision).not.toBe(applied.record.receipt.workspaceRevision);
        expect(JSON.parse(nextWorkspace.playbook).map((play) => play.play)).toEqual(["New season only"]);
        expect(JSON.parse(nextWorkspace.teamRoster)).toEqual([oldRoster[0]]);
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toBeNull();
        await page.route("**/js/cloud-sync.js*", async (route) => {
          const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
          const source = readFileSync(join(root, "js/cloud-sync.js"), "utf8");
          expect(source).toContain(anchor);
          await route.fulfill({ contentType: "application/javascript",
            body: source.replace(anchor, `  window.testCarryover = _cloudApplyArchivedSeasonImport;\n${anchor}`) });
        });
        await page.goto("/");
        await page.waitForFunction(() => document.body.classList.contains("app-ready") &&
          plays.length === 1 && plays[0].play === "New season only");
        await page.evaluate(() => workspaceTabCoordinator.startWorkspaceTabLease());
        expect(await page.evaluate(async (server) => {
          const local = buildCanonicalTeamWorkspace(await storageManager.getAllData({ requireReliableRead: true }));
          return getCanonicalTeamWorkspaceKeys().filter((key) => !["app", "version", "exportDate"].includes(key) &&
            JSON.stringify(local[key]) !== JSON.stringify(server[key]));
        }, nextWorkspace)).toEqual([]);
        const imported = await page.evaluate(({ receipt, head, plan }) =>
          workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) => window.testCarryover({
            confirmed: true, teamId: plan.transition.teamId, actorId: plan.transition.actorId,
            seasonId: head.seasonId, workspaceRevision: head.workspaceRevision, playerReleaseRevision: head.playerReleaseRevision,
            archivedSeasonId: receipt.previousSeasonId, archiveRevision: plan.transition.expectedWorkspaceRevision,
            selectedIndices: plan.carryover.map((row) => row.sourceIndex),
          }, { assertDrained })), { receipt: applied.record.receipt, head: published.pointer, plan });
        expect(imported.added).toHaveLength(1);
        expect(imported.added[0]).toMatchObject({ play: "Power", keyPlayerName1: "", seasonMediaIsolated: true });
        expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.play)))
          .toEqual(["New season only", "Power"]);
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toMatchObject({
          baseRevision: published.pointer.workspaceRevision, reviewRequired: true,
          seasonOrigin: { teamId: "team-a", seasonId: published.pointer.seasonId },
        });
        expect(sent).toHaveLength(2);
        return;
      }
      // Exercise the post-transition import on an independently hydrated device;
      // the originating device must keep its recovery record and publish hold.
      const carryDevice = await browser.newContext({ baseURL, serviceWorkers: "block" });
      try {
        const clean = await carryDevice.newPage();
        await load(clean);
        await clean.route("**/workspace/seasons**", serveSeasons);
        await clean.route("**/workspace/revision", serveWorkspace);
        await clean.addScriptTag({ url: "/js/playbook-import.js" });
        await clean.evaluate(async (next) => {
          window.plays = JSON.parse(next.playbook);
          await _idbSetPlaybook(plays);
          storageManager.set(STORAGE_KEYS.TEAM_NAME, JSON.parse(next.teamName));
          storageManager.set(STORAGE_KEYS.TEAM_ROSTER, JSON.parse(next.teamRoster));
          await storageManager.migratePendingWorkspaceSyncLedger([]);
        }, workspace);
        await loadTransport(clean);
        const imported = await clean.evaluate(({ receipt, transition, carryover }) =>
          workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) => window.testCarryover({
            confirmed: true, teamId: transition.teamId, actorId: transition.actorId,
            seasonId: receipt.nextSeasonId, workspaceRevision: receipt.workspaceRevision,
            playerReleaseRevision: receipt.playerReleaseRevision, archivedSeasonId: receipt.previousSeasonId,
            archiveRevision: transition.expectedWorkspaceRevision, selectedIndices: carryover.map((row) => row.sourceIndex),
          }, { assertDrained })), { receipt: applied.record.receipt, ...plan });
        expect(imported.skipped).toEqual([]);
        expect(imported.added).toHaveLength(1);
        expect(imported.added[0]).toMatchObject({
          play: "Power", keyPlayer1: "H", keyPlayerName1: "", seasonMediaIsolated: true,
          seasonImportOrigin: { sourceId: "old", sourceIndex: 0, workspaceRevision: initial.workspace.revision },
        });
        await load(clean);
        expect(await clean.evaluate(() => storageManager.getPlaybook())).toEqual(imported.added);
        expect((await clean.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).reviewRequired).toBe(true);
        expect(await page.evaluate(() => storageManager.getPendingWorkspaceSyncLedger("team-a"))).toEqual(applied.hold);
        expect(sent).toHaveLength(2);
      } finally { await carryDevice.close(); }
      const handoff = await page.evaluate(async () => {
        window.plays = [];
        const record = await storageManager.getPendingSeasonTransition("team-a");
        storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
          workspaceTeamId: "team-a",
          workspaceSeasonOrigin: { teamId: "team-a", seasonId: record.receipt.nextSeasonId },
          lastWorkspaceRevision: record.receipt.workspaceRevision,
        });
        const run = () => workspaceTabCoordinator.withSingleWorkspaceTab((assertDrained) =>
          window.testPrepareSeasonHandoff("team-a", { assertDrained }));
        window.testUser = { ...window.testUser, d1UserId: "another-coach" };
        const wrongActor = await run().then(() => "unexpected success", (error) => error.message);
        window.testUser = { ...window.testUser, d1UserId: "coach-id" };
        const preview = await run();
        window.testLatchUnjournaled();
        const unjournaled = await run().then(() => "unexpected success", (error) => error.message);
        return { wrongActor, preview, unjournaled,
          record: await storageManager.getPendingSeasonTransition("team-a"),
          hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
      });
      expect(handoff.wrongActor).toContain("current session");
      expect(handoff.preview.transitionId).toBe(applied.record.transitionId);
      expect(handoff.preview.previousWorkspace).toEqual(applied.record.application.snapshot);
      expect(handoff.unjournaled).toContain("Unjournaled work");
      expect(handoff.record).toEqual(applied.record);
      expect(handoff.hold).toEqual(applied.hold);
      const restored = await page.evaluate(async () => {
        const checks = { assertSession() {}, assertDrained() {} };
        const preview = await storageManager.previewSeasonTransitionRollback("team-a", checks);
        const record = await storageManager.rollbackSeasonTransition("team-a", preview, {
          ...checks, confirmed: true, serverTransitionRemains: true,
        });
        return { record, playbook: await storageManager.getPlaybook(),
          roster: storageManager.get(STORAGE_KEYS.TEAM_ROSTER),
          hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
      });
      expect(restored.record.application.phase).toBe("rolledBack");
      expect(restored.playbook).toEqual(oldPlays);
      expect(restored.roster).toEqual(oldRoster);
      expect(restored.hold.reviewRequired).toBe(true);
      expect(await revisions.readCurrentWorkspacePointer(env, "team-a")).toEqual(current.pointer);
    } finally {
      db.close();
      await originatingDevice?.close();
    }
  });
});
