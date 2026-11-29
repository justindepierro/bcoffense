const { test, expect } = require("@playwright/test");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");
const { createHash } = require("node:crypto");

test.describe("inactive season playbook import recovery", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.use({ serviceWorkers: "block" });

  async function setup(page) {
    await page.goto("/offline.html");
    for (const file of ["utils", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage", "playbook-import"]) {
      await page.addScriptTag({ url: `/js/${file}.js` });
    }
    await page.evaluate(async () => {
      const keys = ["app", "version", "exportDate", STORAGE_KEYS.PLAYBOOK];
      window.getCanonicalTeamWorkspaceKeys = () => keys;
      window.buildCanonicalTeamWorkspace = (data) =>
        Object.fromEntries(keys.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]]));
      window.plays = [{ id: "current", play: "Sweep" }];
      await _idbSetPlaybook(plays);
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      window.importRequest = {
        confirmed: true, teamId: "team-a", actorId: "coach", seasonId: "new",
        workspaceRevision: "a".repeat(64), playerReleaseRevision: "b".repeat(64),
        archivedSeasonId: "old", archiveRevision: "c".repeat(64), selectedIndices: [0],
      };
      window.importArchive = { teamId: "team-a", seasonId: "old", workspaceRevision: "c".repeat(64),
        workspace: { playbook: JSON.stringify([{ id: "old-play", play: "Power",
          keyPlayer1: "H", keyPlayerName1: "Former player", playerAssignments: { H: "old-player" } }]) } };
      window.importHead = { teamId: "team-a", seasonId: "new", workspaceRevision: "a".repeat(64),
        playerReleaseRevision: "b".repeat(64), workspace: { playbook: JSON.stringify(plays) } };
      window.importOps = {
        assertSession() {}, assertDrained() {},
        async readArchive() { return importArchive; },
        async readCurrent() { return importHead; },
      };
    });
  }

  test("persists planned plays with isolated identities and a durable review hold", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const applied = await _pbApplyArchivedSeasonImport(importRequest, importOps);
      return { applied, record: await _getSeasonPlaybookImport("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.stored).toHaveLength(2);
    expect(result.stored[1]).toEqual(result.applied.added[0]);
    expect(result.stored[1]).toMatchObject({ play: "Power", keyPlayer1: "H", keyPlayerName1: "",
      seasonMediaIsolated: true, seasonImportOrigin: { seasonId: "old", sourceIndex: 0, sourceId: "old-play" } });
    expect(result.stored[1].playerAssignments).toBeUndefined();
    expect(result.stored[1].mediaId).toBe(result.stored[1].id);
    expect(result.record).toMatchObject({ phase: "applied", baseline: [{ id: "current", play: "Sweep" }] });
    expect(result.record.added).toEqual(result.applied.added);
    expect(result.journal).toMatchObject({ reviewRequired: true, keys: ["playbook"] });
    await page.reload();
    for (const file of ["utils", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage"]) {
      await page.addScriptTag({ url: `/js/${file}.js` });
    }
    expect((await page.evaluate(() => _getSeasonPlaybookImport("team-a"))).added).toEqual(result.applied.added);
  });

  test("evidence blocks import before the hold or playbook is written", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      const error = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (failure) => failure.message);
      return { error, record: await _getSeasonPlaybookImport("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.record).toBeNull();
    expect(result.journal).toBeNull();
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
  });

  test("evidence arriving after import preparation stops the playbook write", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "coach", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      let reads = 0;
      const error = await _pbApplyArchivedSeasonImport(importRequest, {
        ...importOps,
        async readCurrent() {
          if (++reads === 2) await storageManager.appendBlockedEditorEvidence("wristband", { cards: [{ data: [] }] });
          return importHead;
        },
      }).then(() => "unexpected success", (failure) => failure.message);
      return { error, record: await _getSeasonPlaybookImport("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.record.phase).toBe("writing");
    expect(result.journal.reviewRequired).toBe(true);
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
  });

  test("rejects stale head, local changes, and pending work before writing", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const run = (ops = importOps) => _pbApplyArchivedSeasonImport(importRequest, ops)
        .then(() => "unexpected success", (error) => error.message);
      const stale = await run({ ...importOps, readCurrent: async () => ({ ...importHead, seasonId: "other" }) });
      plays.push({ id: "unsaved" });
      const live = await run();
      plays.pop();
      await storageManager.mutatePendingWorkspaceSyncLedger("team-a", () => ({
        v: 1, teamId: "team-a", generation: 1, keys: ["teamName"], intentId: "f".repeat(32),
      }));
      const pending = await run();
      return { stale, live, pending, stored: await _idbGetPlaybook(), record: await _getSeasonPlaybookImport("team-a") };
    });
    expect(result.stale).toContain("moved");
    expect(result.live).toContain("active playbook");
    expect(result.pending).toContain("Pending team work");
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
    expect(result.record).toBeNull();
  });

  test("keeps the exact plan and hold if the head changes after preparation", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let reads = 0;
      const failure = await _pbApplyArchivedSeasonImport(importRequest, { ...importOps,
        async readCurrent() { return ++reads === 1 ? importHead : { ...importHead, workspaceRevision: "d".repeat(64) }; },
      }).then(() => "unexpected success", (error) => error.message);
      const retry = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (error) => error.message);
      const clearing = await _clearWorkspaceSyncLedgerRecords().then(() => "unexpected success", (error) => error.message);
      window.showToast = () => {};
      const cleared = await storageManager.clearAll(false);
      return { failure, retry, clearing, cleared, record: await _getSeasonPlaybookImport("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toContain("moved");
    expect(result.retry).toContain("season recovery");
    expect(result.clearing).toContain("could not clear");
    expect(result.cleared).toBe(false);
    expect(result.record.phase).toBe("writing");
    expect(result.record.added).toHaveLength(1);
    expect(result.journal.reviewRequired).toBe(true);
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
  });

  test("does not write a playbook if preparing the recovery record fails", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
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
              throw new Error("simulated journal failure");
            };
          }
          return store;
        };
        return tx;
      };
      const failure = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (error) => error.message);
      db.transaction = originalTransaction;
      return { failure, stored: await _idbGetPlaybook(),
        record: await _getSeasonPlaybookImport("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.failure).toContain("simulated journal failure");
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
    expect(result.record).toBeNull();
    expect(result.journal).toBeNull();
  });

  test("refuses a changed playbook after preparation", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let reads = 0;
      const failure = await _pbApplyArchivedSeasonImport(importRequest, { ...importOps,
        async readCurrent() {
          if (++reads === 2) await _idbSetPlaybook([{ id: "other-tab" }]);
          return importHead;
        },
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, record: await _getSeasonPlaybookImport("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toMatch(/changed|conflict/i);
    expect(result.record.phase).toBe("writing");
    expect(result.stored).toEqual([{ id: "other-tab" }]);
  });

  test("refuses a changed journal after preparation", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let reads = 0;
      const failure = await _pbApplyArchivedSeasonImport(importRequest, { ...importOps,
        async readCurrent() {
          if (++reads === 2) await storageManager.mutatePendingWorkspaceSyncLedger("team-a",
            (hold) => ({ ...hold, generation: hold.generation + 1 }));
          return importHead;
        },
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, stored: await _idbGetPlaybook(), record: await _getSeasonPlaybookImport("team-a"),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.failure).toContain("local work changed");
    expect(result.journal.reviewRequired).toBe(true);
    expect(result.record.phase).toBe("writing");
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
  });

  test("retains the plan when interrupted after the write and does not retry blindly", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const original = _idbSetPlaybookIfUnchanged;
      _idbSetPlaybookIfUnchanged = async (...args) => {
        await original(...args);
        throw new Error("Interrupted after write");
      };
      const failure = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (error) => error.message);
      _idbSetPlaybookIfUnchanged = original;
      const retry = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (error) => error.message);
      return { failure, retry, record: await _getSeasonPlaybookImport("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toContain("Interrupted");
    expect(result.retry).toContain("different local work");
    expect(result.record.phase).toBe("writing");
    expect(result.stored).toEqual(result.record.baseline.concat(result.record.added));
  });

  test("only one of two competing tabs can acquire the journal", async ({ page, context }) => {
    await setup(page);
    const other = await context.newPage();
    await setup(other);
    const outcomes = await Promise.all([page, other].map((tab) =>
      tab.evaluate(() => _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "fulfilled", () => "rejected"))));
    const result = await page.evaluate(async () => ({
      stored: await _idbGetPlaybook(), record: await _getSeasonPlaybookImport("team-a"),
    }));
    expect(outcomes.filter((status) => status === "fulfilled")).toHaveLength(1);
    expect(result.stored).toHaveLength(2);
    expect(result.record.phase).toBe("applied");
  });

  test("an import recovery record blocks a new season transition", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      return _prepareSeasonTransition({
        teamId: "team-a", actorId: "coach", expectedSeasonId: "new",
        expectedWorkspaceRevision: "a".repeat(64), expectedPlayerReleaseRevision: "b".repeat(64),
        previousSeasonName: "2026", nextSeasonName: "2027", selectedPlayerIds: [],
      }).then(() => "unexpected success", (error) => error.message);
    });
    expect(result).toContain("import needs recovery");
  });

  test("a pending transition blocks importing", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _prepareSeasonTransition({
        teamId: "team-a", actorId: "coach", expectedSeasonId: "new",
        expectedWorkspaceRevision: "a".repeat(64), expectedPlayerReleaseRevision: "b".repeat(64),
        previousSeasonName: "2026", nextSeasonName: "2027", selectedPlayerIds: [],
      });
      const failure = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (error) => error.message);
      return { failure, stored: await _idbGetPlaybook(), record: await _getSeasonPlaybookImport("team-a") };
    });
    expect(result.failure).toContain("season recovery");
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
    expect(result.record).toBeNull();
  });

  test("reviews and completes an interrupted import with its original planned IDs", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let reads = 0;
      const interruption = await _pbApplyArchivedSeasonImport(importRequest, { ...importOps,
        async readCurrent() {
          if (++reads === 2) throw new Error("offline after preparation");
          return importHead;
        },
      }).then(() => "unexpected success", (error) => error.message);
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const denied = await _recoverSeasonPlaybookImport("team-a", preview, "complete", importOps)
        .then(() => "unexpected success", (error) => error.message);
      const record = await _recoverSeasonPlaybookImport("team-a", preview, "complete",
        { ...importOps, confirmed: true, localOnly: true });
      return { interruption, preview, denied, record, stored: await _idbGetPlaybook(),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.interruption).toContain("offline after preparation");
    expect(result.preview.localState).toBe("baseline");
    expect(result.denied).toContain("confirm");
    expect(result.record.phase).toBe("applied");
    expect(result.record.added).toEqual(result.preview.record.added);
    expect(result.record.recoverySnapshot).toEqual(result.preview.currentPlaybook);
    expect(result.stored).toEqual(result.record.baseline.concat(result.record.added));
    expect(result.journal.reviewRequired).toBe(true);
  });

  for (const phase of ["before recovery", "after staging"]) {
    test(`blocked editor evidence ${phase} stops import recovery`, async ({ page }) => {
      await setup(page);
      const result = await page.evaluate(async (phase) => {
        let importReads = 0;
        const interruption = await _pbApplyArchivedSeasonImport(importRequest, { ...importOps,
          async readCurrent() {
            if (++importReads === 2) throw new Error("offline after preparation");
            return importHead;
          },
        }).then(() => "unexpected success", (failure) => failure.message);
        if (interruption !== "offline after preparation") throw new Error(`Unexpected import outcome: ${interruption}`);
        const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
        const owner = { role: "coach", username: "coach", teamId: "team-a" };
        window.getCurrentAuthUser = () => owner;
        const saveEvidence = () => storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
        if (phase === "before recovery") await saveEvidence();
        let reads = 0;
        const error = await _recoverSeasonPlaybookImport("team-a", preview, "complete", {
          ...importOps, confirmed: true, localOnly: true,
          async readCurrent() {
            if (++reads === 2 && phase === "after staging") await saveEvidence();
            return importHead;
          },
        }).then(() => "unexpected success", (failure) => failure.message);
        const stillReviewable = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
        return { error, stillReviewable, stored: await _idbGetPlaybook(),
          hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
      }, phase);
      expect(result.error).toMatch(/blocked editor evidence/i);
      expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
      expect(result.stillReviewable.record.phase).toBe(phase === "after staging" ? "recovering" : "writing");
      expect(result.hold.reviewRequired).toBe(true);
    });
  }

  test("evidence after an import recovery write preserves the snapshot and reports uncertainty", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      let reads = 0;
      const interruption = await _pbApplyArchivedSeasonImport(importRequest, { ...importOps,
        async readCurrent() {
          if (++reads === 2) throw new Error("offline after preparation");
          return importHead;
        },
      }).then(() => "unexpected success", (failure) => failure.message);
      if (interruption !== "offline after preparation") throw new Error(`Unexpected import outcome: ${interruption}`);
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const owner = { role: "coach", username: "coach", teamId: "team-a" };
      window.getCurrentAuthUser = () => owner;
      const original = _idbSetPlaybookIfUnchanged;
      _idbSetPlaybookIfUnchanged = async (...args) => {
        await original(...args);
        await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      };
      try {
        const error = await _recoverSeasonPlaybookImport("team-a", preview, "complete",
          { ...importOps, confirmed: true, localOnly: true })
          .then(() => "unexpected success", (failure) => failure.message);
        return { error, record: await _getSeasonPlaybookImport("team-a"),
          stored: await _idbGetPlaybook(), hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
      } finally {
        _idbSetPlaybookIfUnchanged = original;
      }
    });
    expect(result.error).toMatch(/blocked editor evidence/i);
    expect(result.record.phase).toBe("recovering");
    expect(result.record.recoverySnapshot).toEqual(result.record.baseline);
    expect(result.stored).toEqual(result.record.baseline.concat(result.record.added));
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("reconciles an import interrupted after its write without generating new IDs", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const original = _idbSetPlaybookIfUnchanged;
      _idbSetPlaybookIfUnchanged = async (...args) => {
        await original(...args);
        throw new Error("lost completion");
      };
      const failure = await _pbApplyArchivedSeasonImport(importRequest, importOps)
        .then(() => "unexpected success", (error) => error.message);
      _idbSetPlaybookIfUnchanged = original;
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const record = await _recoverSeasonPlaybookImport("team-a", preview, "complete",
        { ...importOps, confirmed: true, localOnly: true });
      return { failure, preview, record, stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toContain("lost completion");
    expect(result.preview.localState).toBe("imported");
    expect(result.record.phase).toBe("applied");
    expect(result.record.added).toEqual(result.preview.record.added);
    expect(result.stored).toEqual(result.preview.currentPlaybook);
  });

  test("undoes an applied import locally only after a fresh review", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const record = await _recoverSeasonPlaybookImport("team-a", preview, "undo",
        { ...importOps, confirmed: true, localOnly: true });
      return { preview, record, stored: await _idbGetPlaybook(),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.preview.localState).toBe("imported");
    expect(result.record.phase).toBe("rolledBack");
    expect(result.record.recoverySnapshot).toEqual(result.preview.currentPlaybook);
    expect(result.stored).toEqual(result.record.baseline);
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("shows divergent work without automatically overwriting it", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = [{ id: "other-edit", play: "Keep me" }];
      await _idbSetPlaybook(plays);
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const failure = await _recoverSeasonPlaybookImport("team-a", preview, "undo",
        { ...importOps, confirmed: true, localOnly: true })
        .then(() => "unexpected success", (error) => error.message);
      return { preview, failure, stored: await _idbGetPlaybook() };
    });
    expect(result.preview.localState).toBe("diverged");
    expect(result.failure).toContain("Review and confirm");
    expect(result.stored).toEqual([{ id: "other-edit", play: "Keep me" }]);
  });

  test("rejects stale reviews, unsaved memory, and changed server heads", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const opts = { ...importOps, confirmed: true, localOnly: true };
      const run = (options = opts) => _recoverSeasonPlaybookImport("team-a", preview, "undo", options)
        .then(() => "unexpected success", (error) => error.message);
      const staleHead = await run({ ...opts, readCurrent: async () => ({ ...importHead, seasonId: "later" }) });
      plays.push({ id: "unsaved" });
      const memory = await run();
      plays.pop();
      await _idbSetPlaybook([{ id: "newer" }]);
      const stalePlaybook = await run();
      return { staleHead, memory, stalePlaybook, record: await _getSeasonPlaybookImport("team-a"),
        stored: await _idbGetPlaybook() };
    });
    expect(result.staleHead).toContain("moved");
    expect(result.memory).toContain("changed after review");
    expect(result.stalePlaybook).toContain("changed after review");
    expect(result.record.phase).toBe("applied");
    expect(result.stored).toEqual([{ id: "newer" }]);
  });

  test("retains the recovery snapshot if interrupted after the guarded write", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const original = _idbSetPlaybookIfUnchanged;
      _idbSetPlaybookIfUnchanged = async (...args) => {
        await original(...args);
        throw new Error("interrupted recovery");
      };
      const opts = { ...importOps, confirmed: true, localOnly: true };
      const failure = await _recoverSeasonPlaybookImport("team-a", preview, "undo", opts)
        .then(() => "unexpected success", (error) => error.message);
      _idbSetPlaybookIfUnchanged = original;
      plays = await _idbGetPlaybook();
      const after = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      const retry = await _recoverSeasonPlaybookImport("team-a", after, "undo", opts)
        .then(() => "unexpected success", (error) => error.message);
      return { failure, retry, after, stored: await _idbGetPlaybook(),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.failure).toContain("interrupted recovery");
    expect(result.retry).toContain("Review and confirm");
    expect(result.after.record.phase).toBe("rollingBack");
    expect(result.after.localState).toBe("baseline");
    expect(result.after.record.recoverySnapshot).toEqual(result.after.record.baseline.concat(result.after.record.added));
    expect(result.hold.reviewRequired).toBe(true);
  });

  test("keeps the staged snapshot if the head changes during recovery", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      let reads = 0;
      const failure = await _recoverSeasonPlaybookImport("team-a", preview, "undo", {
        ...importOps, confirmed: true, localOnly: true,
        async readCurrent() {
          if (++reads === 2) return { ...importHead, playerReleaseRevision: "e".repeat(64) };
          return importHead;
        },
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, record: await _getSeasonPlaybookImport("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toContain("moved");
    expect(result.record.phase).toBe("rollingBack");
    expect(result.record.recoverySnapshot).toEqual(result.stored);
    expect(result.stored).toEqual(result.record.baseline.concat(result.record.added));
  });

  test("preserves the staged recovery if the journal changes before the write", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      let reads = 0;
      const failure = await _recoverSeasonPlaybookImport("team-a", preview, "undo", {
        ...importOps, confirmed: true, localOnly: true,
        async readCurrent() {
          if (++reads === 2) await storageManager.mutatePendingWorkspaceSyncLedger("team-a",
            (hold) => ({ ...hold, generation: hold.generation + 1 }));
          return importHead;
        },
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, record: await _getSeasonPlaybookImport("team-a"), stored: await _idbGetPlaybook(),
        journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") };
    });
    expect(result.failure).toContain("local work changed");
    expect(result.record.phase).toBe("rollingBack");
    expect(result.record.recoverySnapshot).toEqual(result.stored);
    expect(result.journal.reviewRequired).toBe(true);
  });

  test("does not overwrite a competing playbook write after staging recovery", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
      const preview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
      let reads = 0;
      const failure = await _recoverSeasonPlaybookImport("team-a", preview, "undo", {
        ...importOps, confirmed: true, localOnly: true,
        async readCurrent() {
          if (++reads === 2) await _idbSetPlaybook([{ id: "newer" }]);
          return importHead;
        },
      }).then(() => "unexpected success", (error) => error.message);
      return { failure, record: await _getSeasonPlaybookImport("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toMatch(/changed|conflict/i);
    expect(result.record.phase).toBe("rollingBack");
    expect(result.record.recoverySnapshot).toEqual(result.record.baseline.concat(result.record.added));
    expect(result.stored).toEqual([{ id: "newer" }]);
  });

  test("only one competing recovery can stage a snapshot", async ({ page, context }) => {
    await setup(page);
    await page.evaluate(async () => {
      await _pbApplyArchivedSeasonImport(importRequest, importOps);
      plays = await _idbGetPlaybook();
    });
    const other = await context.newPage();
    await other.goto("/offline.html");
    for (const file of ["utils", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage", "playbook-import"]) {
      await other.addScriptTag({ url: `/js/${file}.js` });
    }
    await other.evaluate(async () => {
      window.plays = await _idbGetPlaybook();
      const keys = ["app", "version", "exportDate", STORAGE_KEYS.PLAYBOOK];
      window.getCanonicalTeamWorkspaceKeys = () => keys;
      window.buildCanonicalTeamWorkspace = (data) =>
        Object.fromEntries(keys.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]]));
      window.importHead = { teamId: "team-a", seasonId: "new", workspaceRevision: "a".repeat(64),
        playerReleaseRevision: "b".repeat(64), workspace: { playbook: JSON.stringify([{ id: "current", play: "Sweep" }]) } };
      window.importOps = { assertSession() {}, assertDrained() {}, async readCurrent() { return importHead; } };
    });
    await Promise.all([page, other].map((tab) => tab.evaluate(async () => {
      window.recoveryPreview = await _previewSeasonPlaybookImportRecovery("team-a", importOps);
    })));
    const outcomes = await Promise.all([page, other].map((tab) => tab.evaluate(() =>
      _recoverSeasonPlaybookImport("team-a", recoveryPreview, "undo",
        { ...importOps, confirmed: true, localOnly: true }).then(() => "fulfilled", () => "rejected"))));
    const record = await page.evaluate(() => _getSeasonPlaybookImport("team-a"));
    expect(outcomes.filter((status) => status === "fulfilled")).toHaveLength(1);
    expect(record.phase).toBe("rolledBack");
    expect(record.recoverySnapshot).toEqual(record.baseline.concat(record.added));
  });

  test("preserves the import hold when the local session changes during a head read", async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
      window.testUser = { teamId: "team-a", role: "admin", username: "test-coach", d1UserId: "coach-id",
        loginAt: "test-session" };
      window.getCurrentAuthUser = () => window.testUser;
    });
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    await page.addScriptTag({ content: source.replace(anchor, `
      window.testSeasonImport = _cloudApplyArchivedSeasonImport;
      ${anchor}
    `) });
    const result = await page.evaluate(async () => {
      const request = { ...importRequest, actorId: "coach-id" };
      let headReads = 0;
      window.fetch = async (url) => {
        if (String(url).startsWith("/workspace/seasons?")) {
          return new Response(JSON.stringify({ ok: true, season: { id: "old", workspaceRevision: "c".repeat(64) },
            workspace: importArchive.workspace }), { status: 200 });
        }
        if (++headReads === 2) window.testUser = { ...window.testUser, d1UserId: "other-id" };
        return new Response(JSON.stringify({ ok: true, workspace: importHead.workspace,
          revision: "a".repeat(64), playerReleaseRevision: "b".repeat(64), seasonId: "new" }),
          { status: 200, headers: { "X-BC-Workspace-Season": encodeURIComponent(JSON.stringify("new")) } });
      };
      const failure = await window.testSeasonImport(request, { assertDrained() {} })
        .then(() => "unexpected success", (error) => error.code || error.message);
      return { failure, record: await _getSeasonPlaybookImport("team-a"),
        hold: await storageManager.getPendingWorkspaceSyncLedger("team-a"), stored: await _idbGetPlaybook() };
    });
    expect(result.failure).toBe("BC_WORKSPACE_AUTH_CONTEXT_CHANGED");
    expect(result.record.phase).toBe("writing");
    expect(result.hold.reviewRequired).toBe(true);
    expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
  });

  test("uses real authenticated archive and current routes for import and recovery", async ({ page }) => {
    const root = join(__dirname, "../..");
    const { onRequestGet: getArchive } = await import(pathToFileURL(join(root, "functions/workspace/seasons.js")).href);
    const { onRequestGet: getCurrent } = await import(pathToFileURL(join(root, "functions/workspace/revision.js")).href);
    const { createSessionCookie } = await import(pathToFileURL(join(root, "functions/_lib/auth.js")).href);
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
          VALUES ('coach-id', 'team-a', '["feature:edit_workspace"]');
      `);
      const database = {
        prepare(sql) {
          return { bind(...values) { return {
            async first() { return db.prepare(sql).get(...values) || null; },
            async all() { return { success: true, results: db.prepare(sql).all(...values) }; },
          }; } };
        },
        async batch() { throw new Error("Import reads must not mutate the server."); },
      };
      const objects = new Map();
      const bucket = {
        async get(key) {
          const text = objects.get(key);
          return text === undefined ? null : { size: Buffer.byteLength(text), async text() { return text; } };
        },
      };
      const env = { DB: database, CLIPS: bucket, AUTH_SESSION_SECRET: "isolated-import-transport-test-secret" };
      const cookie = (await createSessionCookie({
        username: "test-coach", role: "coach", d1: true, d1_user_id: "coach-id",
      }, env)).split(";")[0];
      const otherCookie = (await createSessionCookie({
        username: "other", role: "admin", d1: true, d1_user_id: "other-id",
      }, env)).split(";")[0];
      const release = "d".repeat(64);
      db.prepare("INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES (?, ?, ?, ?, ?)")
        .run("team-a", release, "release", release, 0);
      const save = (workspace) => {
        const text = JSON.stringify(workspace);
        const revision = createHash("sha256").update(text).digest("hex");
        const key = `workspace:team-a:${revision}`;
        objects.set(key, text);
        db.prepare("INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES (?, ?, ?, ?, ?)")
          .run("team-a", revision, key, revision, Buffer.byteLength(text));
        db.prepare("INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision) VALUES (?, ?, ?)")
          .run("team-a", revision, release);
        return revision;
      };
      const archiveRevision = save({ playbook: JSON.stringify([{ id: "old-play", play: "Power", keyPlayerName1: "Old" }]) });
      const currentRevision = save({ playbook: JSON.stringify([{ id: "current", play: "Sweep" }]) });
      db.prepare("INSERT INTO team_seasons(team_id, season_id, name, archived_at, workspace_revision, player_release_revision) VALUES (?, ?, ?, ?, ?, ?)")
        .run("team-a", "old", "Old", 1, archiveRevision, release);
      db.prepare("INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision) VALUES (?, ?, ?)")
        .run("team-a", currentRevision, release);
      db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new', 'New')");
      let activeCookie = cookie;
      const requests = [];
      const forward = async (route, handler) => {
        const headers = route.request().headers();
        requests.push({ path: new URL(route.request().url()).pathname, headers });
        const result = await handler({
          request: new Request(route.request().url(), { headers: {
            Cookie: activeCookie,
            "X-BC-Expected-Team": headers["x-bc-expected-team"] || "",
            "X-BC-Expected-Actor": headers["x-bc-expected-actor"] || "",
            "X-BC-Require-Edit-Workspace": headers["x-bc-require-edit-workspace"] || "",
            "X-BC-Workspace-Read-Only": headers["x-bc-workspace-read-only"] || "",
          } }),
          env,
        });
        await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
      };
      await page.route("**/workspace/seasons?**", (route) => forward(route, getArchive));
      await page.route("**/workspace/revision", (route) => forward(route, getCurrent));
      await setup(page);
      await page.evaluate(() => {
        window.testUser = { teamId: "team-a", role: "coach", username: "test-coach", d1UserId: "coach-id",
          managedCoach: true, permissions: ["feature:edit_workspace"], loginAt: "test-session" };
        window.getCurrentAuthUser = () => window.testUser;
      });
      const source = readFileSync(join(root, "js/cloud-sync.js"), "utf8");
      const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
      expect(source).toContain(anchor);
      await page.addScriptTag({ content: source.replace(anchor, `
        window.testSeasonImport = _cloudApplyArchivedSeasonImport;
        window.testSeasonImportPreview = _cloudPreviewSeasonImportRecovery;
        window.testSeasonImportRecover = _cloudRecoverSeasonPlaybookImport;
        ${anchor}
      `) });
      const request = { confirmed: true, teamId: "team-a", actorId: "coach-id", seasonId: "new",
        workspaceRevision: currentRevision, playerReleaseRevision: release,
        archivedSeasonId: "old", archiveRevision, selectedIndices: [0] };
      const guardedCurrent = () => page.evaluate(async () => (await fetch("/workspace/revision", { headers: {
        "X-BC-Expected-Team": "team-a", "X-BC-Expected-Actor": "coach-id",
        "X-BC-Require-Edit-Workspace": "1", "X-BC-Workspace-Read-Only": "1",
      } })).status);
      activeCookie = otherCookie;
      const wrongActor = await page.evaluate((input) =>
        window.testSeasonImport(input, { assertDrained() {} }).then(() => "unexpected success", (error) => error.message), request);
      expect(wrongActor).toContain("staff session changed");
      expect(await guardedCurrent()).toBe(409);
      activeCookie = cookie;
      db.exec("UPDATE staff_access SET permissions_json = '[]' WHERE user_id = 'coach-id'");
      const revoked = await page.evaluate((input) =>
        window.testSeasonImport(input, { assertDrained() {} }).then(() => "unexpected success", (error) => error.message), request);
      expect(revoked).toContain("edit access");
      expect(await guardedCurrent()).toBe(403);
      db.exec("UPDATE staff_access SET permissions_json = '[\"feature:edit_workspace\"]' WHERE user_id = 'coach-id'");
      const applied = await page.evaluate(async (input) => {
        const opts = { assertDrained() {} };
        const applied = await window.testSeasonImport(input, opts);
        plays = await _idbGetPlaybook();
        window.recoveryPreview = await window.testSeasonImportPreview(input.teamId, opts);
        return applied;
      }, request);
      activeCookie = otherCookie;
      const wrongRecoveryActor = await page.evaluate((teamId) =>
        window.testSeasonImportRecover(teamId, recoveryPreview, "undo",
          { assertDrained() {}, confirmed: true, localOnly: true })
          .then(() => "unexpected success", (error) => error.message), "team-a");
      expect(wrongRecoveryActor).toContain("staff session changed");
      activeCookie = cookie;
      const result = await page.evaluate(async (input) => {
        const recovered = await window.testSeasonImportRecover(input.teamId, recoveryPreview, "undo",
          { assertDrained() {}, confirmed: true, localOnly: true });
        return { recovered, stored: await _idbGetPlaybook(),
          hold: await storageManager.getPendingWorkspaceSyncLedger(input.teamId) };
      }, request);
      expect(applied.added[0]).toMatchObject({ play: "Power", keyPlayerName1: "" });
      expect(result.recovered.phase).toBe("rolledBack");
      expect(result.stored).toEqual([{ id: "current", play: "Sweep" }]);
      expect(result.hold.reviewRequired).toBe(true);
      expect(requests.length).toBeGreaterThanOrEqual(6);
      for (const item of requests) {
        expect(item.headers["x-bc-expected-team"]).toBe("team-a");
        expect(item.headers["x-bc-expected-actor"]).toBe("coach-id");
        expect(item.headers["x-bc-require-edit-workspace"]).toBe("1");
        if (item.path === "/workspace/revision") expect(item.headers["x-bc-workspace-read-only"]).toBe("1");
      }
      expect(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?").get("team-a").workspace_revision)
        .toBe(currentRevision);
    } finally {
      db.close();
    }
  });
});
