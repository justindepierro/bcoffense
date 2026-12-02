// @ts-check
/**
 * Browser-level regression for the device-only automatic-save journal.
 * IndexedDB transaction scheduling is a browser primitive, so this complements
 * the static contract with two real same-origin tabs mutating one team record.
 */
const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { login, dismissFirstUse } = require("./helpers");

const E2E_LOCAL = process.env.BCOFFENSE_E2E_LOCAL === "1";

async function enableBlockedEditorCaptureForTest(page) {
  await page.route("**/js/app-session.js?*", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const disabled = "const BLOCKED_EDITOR_AUTO_CAPTURE_ENABLED = false;";
    expect(body.split(disabled)).toHaveLength(2);
    await route.fulfill({ response, body: body.replace(disabled, "const BLOCKED_EDITOR_AUTO_CAPTURE_ENABLED = true;") });
  });
}

test.describe("pending workspace sync ledger", () => {
  test.skip(!E2E_LOCAL, "The device-only ledger regression requires the local app server.");

  test("blocked editor evidence survives reload, stays actor-scoped, and blocks normal clearing", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/");
      await sibling.waitForFunction(() => typeof window.storageManager?.appendBlockedEditorEvidence === "function");
      for (const target of [page, sibling]) {
        await target.evaluate((identity) => { window.getCurrentAuthUser = () => identity; }, user);
      }
      const [scriptRecord, wristbandRecord] = await Promise.all([
        page.evaluate(() => {
          const editor = { name: "Review", plays: [{ play: "Power" }], workspace: { version: 1 } };
          const pending = storageManager.appendBlockedEditorEvidence("script", editor);
          editor.plays[0].play = "Later change";
          return pending;
        }),
        sibling.evaluate(() => storageManager.appendBlockedEditorEvidence("wristband", {
          title: "Review", cards: [{ data: [{ play: "Counter" }] }],
        })),
      ]);
      expect(scriptRecord.id).not.toBe(wristbandRecord.id);
      expect(scriptRecord.provenance).toBe("unverified");
      await page.reload();
      await page.waitForFunction(() => typeof window.storageManager?.listBlockedEditorEvidence === "function");
      const result = await page.evaluate(async (identity) => {
        window.getCurrentAuthUser = () => identity;
        const records = await storageManager.listBlockedEditorEvidence();
        const actor = { ...identity, username: "another-coach" };
        window.getCurrentAuthUser = () => actor;
        const otherActor = await storageManager.listBlockedEditorEvidence();
        const team = { ...identity, teamId: "another-team" };
        window.getCurrentAuthUser = () => team;
        const otherTeam = await storageManager.listBlockedEditorEvidence();
        window.getCurrentAuthUser = () => identity;
        const clear = await storageManager.clearPendingWorkspaceSyncLedger()
          .then(() => "unexpected success", (error) => error.cause?.message || error.message);
        storageManager.set(STORAGE_KEYS.TEAM_NAME, "Do not delete");
        const clearAll = await storageManager.clearAll(false);
        const teamName = storageManager.get(STORAGE_KEYS.TEAM_NAME, "");
        const stillPresent = await storageManager.listBlockedEditorEvidence();
        return { records, otherActor, otherTeam, clear, clearAll, teamName, stillPresent };
      }, user);
      expect(result.records.map((record) => record.id).sort()).toEqual([scriptRecord.id, wristbandRecord.id].sort());
      expect(result.records.find((record) => record.source === "script").editor.plays[0].play).toBe("Power");
      expect(result.records.find((record) => record.source === "wristband").editor.cards[0].data[0].play).toBe("Counter");
      expect(result.otherActor).toEqual([]);
      expect(result.otherTeam).toEqual([]);
      expect(result.clear).toMatch(/blocked editor evidence needs recovery/i);
      expect(result.clearAll).toBe(false);
      expect(result.teamName).toBe("Do not delete");
      expect(result.stillPresent).toHaveLength(2);
    } finally {
      await sibling.close();
    }
  });

  test("blocked editor evidence rejects invalid data and changed sessions", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      const cyclic = { plays: [] };
      cyclic.self = cyclic;
      const invalid = await storageManager.appendBlockedEditorEvidence("script", cyclic)
        .then(() => "unexpected success", (error) => error.message);
      const hidden = { plays: [] };
      Object.defineProperty(hidden, "toJSON", { value: () => ({ plays: [] }) });
      const unsupported = await storageManager.appendBlockedEditorEvidence("script", hidden)
        .then(() => "unexpected success", (error) => error.message);
      const sparse = await storageManager.appendBlockedEditorEvidence("script", { plays: Array(1) })
        .then(() => "unexpected success", (error) => error.message);
      const badSource = await storageManager.appendBlockedEditorEvidence("other", { plays: [] })
        .then(() => "unexpected success", (error) => error.message);
      const pending = storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Power" }] });
      window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
      const changed = await pending.then(() => "unexpected success", (error) => error.message);
      const records = await storageManager.listBlockedEditorEvidence();
      const originalIssuedAdd = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (value) {
        const request = originalIssuedAdd.call(this, value);
        window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
        return request;
      };
      let uncertain;
      try {
        uncertain = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Issued" }] })
          .then(() => "unexpected success", (error) => error.message);
      } finally {
        IDBObjectStore.prototype.add = originalIssuedAdd;
      }
      const retained = await storageManager.listBlockedEditorEvidence();
      const originalAdd = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = () => { throw new Error("Evidence storage failed"); };
      let failed;
      try {
        failed = await storageManager.appendBlockedEditorEvidence("script", { plays: [] })
          .then(() => "unexpected success", (error) => error.message);
      } finally {
        IDBObjectStore.prototype.add = originalAdd;
      }
      const afterFailure = await storageManager.listBlockedEditorEvidence();
      window.getCurrentAuthUser = () => ({ role: "player", username: "player", teamId: "evidence-team" });
      const player = await storageManager.listBlockedEditorEvidence()
        .then(() => "unexpected success", (error) => error.message);
      return { invalid, unsupported, sparse, badSource, changed, count: records.length,
        uncertain, retained, failed, afterFailure, player };
    });
    expect(result.invalid).toMatch(/only JSON data/i);
    expect(result.unsupported).toMatch(/only JSON data/i);
    expect(result.sparse).toMatch(/sparse arrays/i);
    expect(result.badSource).toMatch(/evidence is invalid/i);
    expect(result.changed).toMatch(/account changed/i);
    expect(result.count).toBe(0);
    expect(result.uncertain).toMatch(/may have been saved under the previous account/i);
    expect(result.retained).toHaveLength(1);
    expect(result.retained[0].editor.plays[0].play).toBe("Issued");
    expect(result.failed).toBe("Evidence storage failed");
    expect(result.afterFailure).toEqual(result.retained);
    expect(result.player).toMatch(/coach or admin is required/i);
  });

  test("the device-wide copy limit serializes competing tabs and retains existing evidence", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const user = { role: "coach", username: "owner", teamId: "evidence-team" };
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/");
      await sibling.waitForFunction(() => typeof window.storageManager?.appendBlockedEditorEvidence === "function");
      for (const target of [page, sibling]) {
        await target.evaluate((identity) => { window.getCurrentAuthUser = () => identity; }, user);
      }
      await page.evaluate(async () => {
        const db = await _openWorkspaceSyncLedgerDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction("metadata", "readwrite");
          const store = tx.objectStore("metadata");
          for (let i = 0; i < 99; i += 1) {
            const id = crypto.randomUUID();
            store.add({
              key: "blocked-editor-evidence-v1:" + id, schema: "bcoffense.blocked-editor-evidence/v1",
              id, teamId: "other-team", actorId: "other", role: "coach", source: "script",
              provenance: "unverified", capturedAt: new Date().toISOString(), editor: { plays: [] },
            });
          }
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
      });
      const attempts = await Promise.all([page, sibling].map((target) => target.evaluate(() =>
        storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] })
          .then((record) => ({ status: "captured", record }), (error) => ({ status: "failed", message: error.message }))
      )));
      expect(attempts.filter((attempt) => attempt.status === "captured")).toHaveLength(1);
      expect(attempts.find((attempt) => attempt.status === "failed").message).toMatch(/limit is full.*existing copies were kept/i);
      const result = await page.evaluate(async () => {
        const owned = await storageManager.listBlockedEditorEvidence();
        const db = await _openWorkspaceSyncLedgerDB();
        const count = await new Promise((resolve, reject) => {
          const tx = db.transaction("metadata", "readonly");
          const req = tx.objectStore("metadata").count(IDBKeyRange.bound("blocked-editor-evidence-v1:", "blocked-editor-evidence-v1:\uffff"));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const copy = new Blob([storageManager.getBlockedEditorEvidenceReviewText(owned[0])]);
        await storageManager.removeVerifiedBlockedEditorEvidence(owned[0], copy);
        const replacement = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Later" }] });
        return { count, replacement, owned: await storageManager.listBlockedEditorEvidence() };
      });
      expect(result.count).toBe(100);
      expect(result.owned).toHaveLength(1);
      expect(result.replacement.editor.plays[0].play).toBe("Later");
    } finally {
      await sibling.close();
    }
  });

  test("the recovery-copy byte limit allows the exact boundary and rejects the next copy", async ({ page }) => {
    test.setTimeout(120_000);
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      const exampleId = crypto.randomUUID();
      const example = {
        key: "blocked-editor-evidence-v1:" + exampleId, schema: "bcoffense.blocked-editor-evidence/v1",
        id: exampleId, teamId: user.teamId, actorId: user.username, role: user.role, source: "script",
        provenance: "unverified", capturedAt: new Date().toISOString(), editor: { plays: [{ play: "" }] },
      };
      const max = 25 * 1024 * 1024;
      const overhead = new TextEncoder().encode(JSON.stringify(example)).byteLength;
      const first = await storageManager.appendBlockedEditorEvidence("script", {
        plays: [{ play: "x".repeat(max - overhead) }],
      });
      const actual = new TextEncoder().encode(JSON.stringify(first)).byteLength;
      const second = await storageManager.appendBlockedEditorEvidence("script", { plays: [] })
        .then(() => "unexpected success", (error) => error.message);
      const records = await storageManager.listBlockedEditorEvidence();
      return { actual, second, count: records.length, firstLength: records[0].editor.plays[0].play.length };
    });
    expect(result.actual).toBe(25 * 1024 * 1024);
    expect(result.second).toMatch(/limit is full.*existing copies were kept/i);
    expect(result.count).toBe(1);
    expect(result.firstLength).toBeGreaterThan(0);
  });

  test("invalid existing recovery evidence blocks new captures without deleting it", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      const db = await _openWorkspaceSyncLedgerDB();
      const key = "blocked-editor-evidence-v1:\uffffoutside-previous-range";
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        tx.objectStore("metadata").put({ key, unexpected: true });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const failure = await storageManager.appendBlockedEditorEvidence("script", { plays: [] })
        .then(() => "unexpected success", (error) => error.message);
      const reviewFailure = await storageManager.listBlockedEditorEvidence()
        .then(() => "unexpected success", (error) => error.message);
      const recoveryPresent = await storageManager.hasSeasonRecoveryRecords();
      const clearFailure = await storageManager.clearPendingWorkspaceSyncLedger()
        .then(() => "unexpected success", (error) => error.cause?.message || error.message);
      const retained = await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readonly");
        const req = tx.objectStore("metadata").get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return { failure, reviewFailure, recoveryPresent, clearFailure, retained };
    });
    expect(result.failure).toMatch(/evidence is invalid/i);
    expect(result.reviewFailure).toMatch(/evidence is invalid/i);
    expect(result.recoveryPresent).toBe(true);
    expect(result.clearFailure).toMatch(/evidence needs recovery/i);
    expect(result.retained).toEqual({
      key: "blocked-editor-evidence-v1:\uffffoutside-previous-range", unexpected: true,
    });
  });

  test("blocked journal upgrades fail admission without changing evidence, and a retry can read it", async ({ page }) => {
    const blocker = await page.context().newPage();
    try {
      await blocker.goto("/offline.html");
      await blocker.evaluate(async () => {
        window.blockerDb = await new Promise((resolve, reject) => {
          const req = indexedDB.open("bcoffense-workspace-sync-ledger", 1);
          req.onupgradeneeded = () => {
            req.result.createObjectStore("pendingWorkspaceSync", { keyPath: "teamId" });
            req.result.createObjectStore("metadata", { keyPath: "key" });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        window.blockerDb.onversionchange = () => {};
        await new Promise((resolve, reject) => {
          const tx = window.blockerDb.transaction("metadata", "readwrite");
          tx.objectStore("metadata").put({ key: "blocked-editor-evidence-v1:preserve" });
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
      });
      await page.goto("/offline.html");
      await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await page.addScriptTag({ url: "/js/storage.js" });
      await page.addScriptTag({ content: "let blockedArtifactReviewAuthGeneration = 0;" });
      await page.addScriptTag({ url: "/js/app-bootstrap.js" });
      const first = await page.evaluate(async () => {
        const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
        window.getCurrentAuthUser = () => owner;
        window.originalLedgerOpen = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, version) => window.originalLedgerOpen(
          name, name === "bcoffense-workspace-sync-ledger" ? 2 : version,
        );
        return _bootstrapCheckSeasonAdmission().then(
          () => "unexpected success", (error) => ({ code: error.code, message: error.message }),
        );
      });
      expect(first.code).toBe("BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE");
      expect(first.message).toContain("blocked by another tab");
      await page.evaluate(() => {
        indexedDB.open = window.originalLedgerOpen;
        window.retryAdmission = _bootstrapCheckSeasonAdmission().then(
          () => "unexpected success", (error) => error.code,
        );
      });
      await blocker.evaluate(() => window.blockerDb.close());
      const retry = await page.evaluate(async () => {
        const result = await window.retryAdmission;
        const db = await _openWorkspaceSyncLedgerDB();
        const retained = await new Promise((resolve, reject) => {
          const tx = db.transaction("metadata", "readonly");
          const req = tx.objectStore("metadata").get("blocked-editor-evidence-v1:preserve");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        return { result, version: db.version, retained };
      });
      expect(retry).toEqual({
        result: "BC_STARTUP_RECOVERY_REQUIRED",
        version: 1,
        retained: { key: "blocked-editor-evidence-v1:preserve" },
      });
    } finally {
      await blocker.close();
    }
  });

  test("a synchronous journal open failure does not poison later recovery checks", async ({ page }) => {
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    const result = await page.evaluate(async () => {
      const originalOpen = indexedDB.open;
      try {
        indexedDB.open = () => { throw new Error("IndexedDB open denied"); };
        const error = await storageManager.hasSeasonRecoveryRecords()
          .then(() => "unexpected success", (failure) => failure.message);
        indexedDB.open = originalOpen;
        const retry = await storageManager.hasSeasonRecoveryRecords();
        return { error, retry };
      } finally {
        indexedDB.open = originalOpen;
      }
    });
    expect(result).toEqual({ error: "IndexedDB open denied", retry: false });
  });

  test("startup admission holds a tab lease and rejects every kind of device recovery record", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
    });
    await expect.poll(() => page.evaluate(() => _bootstrapCheckSeasonAdmission()
      .then(() => "ready", (error) => {
        if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
        throw error;
      }))).toBe("ready");
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.evaluate(() => workspaceTabCoordinator.startWorkspaceTabLease());
      expect(await sibling.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => "unexpected success")
        .then((value) => value, (error) => error.code))).toBe("BC_TAB_LOCK_BUSY");
    } finally {
      await sibling.close();
    }
    const result = await page.evaluate(async () => {
      const db = await _openWorkspaceSyncLedgerDB();
      const prefixes = [
        "blocked-editor-evidence-v1:", "season-transition-v1:",
        "season-playbook-import-v1:", "season-video-copy-v1:",
      ];
      const failures = [];
      for (const prefix of prefixes) {
        const key = prefix + "\uffffoutside-previous-range";
        await new Promise((resolve, reject) => {
          const tx = db.transaction("metadata", "readwrite");
          tx.objectStore("metadata").put({ key });
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        failures.push(await _bootstrapCheckSeasonAdmission().then(() => "unexpected success", (error) => error.code));
        const retained = await new Promise((resolve, reject) => {
          const tx = db.transaction("metadata", "readwrite");
          const store = tx.objectStore("metadata");
          const req = store.get(key);
          let value;
          req.onsuccess = () => { value = req.result; store.delete(key); };
          tx.oncomplete = () => resolve(value);
          tx.onabort = () => reject(tx.error);
        });
        if (!retained) throw new Error("Preflight removed recovery evidence.");
      }
      return failures;
    });
    expect(result).toEqual(Array(4).fill("BC_STARTUP_RECOVERY_REQUIRED"));
  });

  test("startup admission fails closed when storage or the signed-in account changes", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.evidenceOwner = owner;
      window.getCurrentAuthUser = () => owner;
    });
    await expect.poll(() => page.evaluate(() => _bootstrapCheckSeasonAdmission()
      .then(() => "ready", (error) => {
        if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
        throw error;
      }))).toBe("ready");
    const result = await page.evaluate(async () => {
      const original = storageManager.hasSeasonRecoveryRecords;
      const originalOpenCursor = IDBObjectStore.prototype.openCursor;
      try {
        IDBObjectStore.prototype.openCursor = () => { throw new Error("Recovery storage unavailable"); };
        const unavailable = await _bootstrapCheckSeasonAdmission().then(() => "unexpected success", (error) => error.message);
        IDBObjectStore.prototype.openCursor = originalOpenCursor;
        let started;
        const checking = new Promise((resolve) => { started = resolve; });
        let finish;
        storageManager.hasSeasonRecoveryRecords = () => new Promise((resolve) => { finish = resolve; started(); });
        const admission = _bootstrapCheckSeasonAdmission().then(() => "unexpected success", (error) => error.message);
        await checking;
        window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
        finish(false);
        return { unavailable, account: await admission };
      } finally {
        IDBObjectStore.prototype.openCursor = originalOpenCursor;
        storageManager.hasSeasonRecoveryRecords = original;
      }
    });
    expect(result.unavailable).toBe("Recovery storage unavailable");
    expect(result.account).toContain("signed-in account changed");
  });

  test("startup admission waits for an exclusive operation and checks its recovery evidence", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
    });
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.evaluate(async () => {
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.exclusive = workspaceTabCoordinator.withSingleWorkspaceTab(() =>
          new Promise((resolve) => { window.finishExclusive = resolve; }));
      });
      await expect.poll(() => sibling.evaluate(() => typeof window.finishExclusive)).toBe("function");
      await page.evaluate(() => {
        window.admissionState = "waiting";
        window.pendingAdmission = _bootstrapCheckSeasonAdmission().then(
          () => { window.admissionState = "unexpected success"; },
          (error) => { window.admissionState = error.code; },
        );
      });
      await page.evaluate(async () => {
        const db = await _openWorkspaceSyncLedgerDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction("metadata", "readwrite");
          tx.objectStore("metadata").put({ key: "blocked-editor-evidence-v1:foreign" });
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
      });
      expect(await page.evaluate(() => window.admissionState)).toBe("waiting");
      await sibling.evaluate(async () => { window.finishExclusive(); await window.exclusive; });
      await expect.poll(() => page.evaluate(() => window.admissionState)).toBe("BC_STARTUP_RECOVERY_REQUIRED");
    } finally {
      await sibling.close();
    }
  });

  test("startup admission rejects a lease lost while recovery storage is being read", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
    });
    await expect.poll(() => page.evaluate(() => _bootstrapCheckSeasonAdmission()
      .then(() => "ready", (error) => {
        if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
        throw error;
      }))).toBe("ready");
    await page.evaluate(() => {
      storageManager.hasSeasonRecoveryRecords = () => new Promise((resolve) => { window.finishAdmissionCheck = resolve; });
      window.pendingAdmission = _bootstrapCheckSeasonAdmission()
        .then(() => "unexpected success", (error) => error.code);
    });
    await expect.poll(() => page.evaluate(() => typeof window.finishAdmissionCheck)).toBe("function");
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request(
        "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
      ));
      await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.hasBlockedWorkspaceWrites())).toBe(true);
      expect(await page.evaluate(async () => {
        window.finishAdmissionCheck(false);
        return window.pendingAdmission;
      })).toBe("BC_TAB_LOCK_LOST");
    } finally {
      await sibling.close();
    }
  });

  for (const source of ["script", "wristband"]) {
    test(`captures a blocked ${source} editor as an immutable review snapshot`, async ({ page }) => {
      await login(page, { role: "coach", username: "coach", password: "password" });
      const result = await page.evaluate(async (kind) => {
        const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
        window.getCurrentAuthUser = () => user;
        if (kind === "script") {
          activeScriptSaveId = 101;
          document.getElementById("scriptName").value = "Unsaved practice";
          document.getElementById("scriptDate").value = "2026-08-17";
          script = [{ play: "First edit" }];
          markScriptDirty();
        } else {
          activeWristbandSaveId = 102;
          activeWristbandTitle = "Unsaved wristband";
          wristbandCards = [{ id: "card", data: [{ play: "First edit" }] }];
          markWristbandDirty();
        }
        window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
        const pending = captureBlockedEditorEvidence(kind);
        if (kind === "script") script[0].play = "Later edit";
        else wristbandCards[0].data[0].play = "Later edit";
        const record = await pending;
        const stored = await storageManager.listBlockedEditorEvidence();
        return { record, stored, dirty: kind === "script" ? scriptDirty : wristbandDirty };
      }, source);
      expect(result.dirty).toBe(true);
      expect(result.record.source).toBe(source);
      expect(result.stored).toEqual([result.record]);
      expect(source === "script" ? result.record.editor.plays[0].play : result.record.editor.cards[0].data[0].play).toBe("First edit");
      if (source === "script") {
        expect(result.record.editor).toMatchObject({ activeSaveId: 101, name: "Unsaved practice", date: "2026-08-17", workspace: { version: 1 } });
      } else {
        expect(result.record.editor).toMatchObject({ activeSaveId: 102, title: "Unsaved wristband" });
        expect(result.record.editor.displaySettings).toBeTruthy();
        expect(result.record.editor.cellStyles).toBeTruthy();
      }
    });
  }

  for (const source of ["script", "wristband"]) {
    test(`rejects ${source} editor data that a normal clone would silently omit`, async ({ page }) => {
      await login(page, { role: "coach", username: "coach", password: "password" });
      const result = await page.evaluate(async (kind) => {
        const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
        window.getCurrentAuthUser = () => user;
        const play = { play: "Unsaved" };
        let getterCalls = 0;
        Object.defineProperty(play, "hidden", { enumerable: false, value: "Do not lose" });
        Object.defineProperty(play, "computed", { enumerable: true, get() { getterCalls += 1; return "Do not invoke"; } });
        if (kind === "script") {
          script = [play];
          markScriptDirty();
        } else {
          wristbandCards = [{ id: "card", data: [play] }];
          markWristbandDirty();
        }
        window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
        const originalClone = window.structuredClone;
        window.structuredClone = undefined;
        let failure;
        let toast;
        let downloads = 0;
        const originalClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = () => { downloads += 1; };
        try {
          failure = await captureBlockedEditorEvidence(kind).then(() => "unexpected success", (error) => error.message);
          createBlockedArtifactReviewDownload(kind)();
          toast = document.querySelector(".toast")?.textContent;
        } finally {
          window.structuredClone = originalClone;
          HTMLAnchorElement.prototype.click = originalClick;
        }
        return {
          failure, toast, downloads, getterCalls,
          records: await storageManager.listBlockedEditorEvidence(),
          dirty: kind === "script" ? scriptDirty : wristbandDirty,
        };
      }, source);
      expect(result.failure).toMatch(/only JSON data/i);
      expect(result.toast).toMatch(/only JSON data/i);
      expect(result.downloads).toBe(0);
      expect(result.getterCalls).toBe(0);
      expect(result.records).toEqual([]);
      expect(result.dirty).toBe(true);
    });
  }

  for (const source of ["script", "wristband"]) {
    test(`queued ${source} captures retain the first and newest snapshots`, async ({ page }) => {
      await login(page, { role: "coach", username: "coach", password: "password" });
      await page.evaluate((kind) => {
        const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
        window.getCurrentAuthUser = () => user;
        if (kind === "script") {
          script = [{ play: "First" }];
          markScriptDirty();
        } else {
          wristbandCards = [{ id: "card", data: [{ play: "First" }] }];
          markWristbandDirty();
        }
        window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
        const append = storageManager.appendBlockedEditorEvidence.bind(storageManager);
        let calls = 0;
        storageManager.appendBlockedEditorEvidence = (source, editor) => {
          const issued = append(source, editor);
          if (++calls !== 1) return issued;
          return issued.then((record) => new Promise((resolve) => {
            window.finishFirstCapture = () => resolve(record);
          }));
        };
        window.captureFirst = queueBlockedEditorEvidenceCapture(kind);
        if (kind === "script") script[0].play = "Intermediate";
        else wristbandCards[0].data[0].play = "Intermediate";
        window.captureIntermediate = queueBlockedEditorEvidenceCapture(kind);
        if (kind === "script") script[0].play = "Newest";
        else wristbandCards[0].data[0].play = "Newest";
        window.captureNewest = queueBlockedEditorEvidenceCapture(kind);
      }, source);
      await page.waitForFunction(() => typeof window.finishFirstCapture === "function");
      const result = await page.evaluate(async () => {
        const intermediate = await window.captureIntermediate;
        const before = await storageManager.listBlockedEditorEvidence();
        window.finishFirstCapture();
        const first = await window.captureFirst;
        const newest = await window.captureNewest;
        const after = await storageManager.listBlockedEditorEvidence();
        return { intermediate, before, first, newest, after };
      });
      expect(result.intermediate).toEqual({ status: "superseded" });
      expect(result.before).toHaveLength(1);
      expect(result.first.status).toBe("captured");
      expect(result.newest.status).toBe("captured");
      expect(result.after).toHaveLength(2);
      const play = (record) => source === "script" ? record.editor.plays[0].play : record.editor.cards[0].data[0].play;
      expect(play(result.first.record)).toBe("First");
      expect(play(result.newest.record)).toBe("Newest");
      expect(result.after.map(play).sort()).toEqual(["First", "Newest"]);
    });
  }

  test("queued captures never write a previous account's pending editor under a new account", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.evidenceOwner = owner;
      window.getCurrentAuthUser = () => owner;
      script = [{ play: "First" }];
      markScriptDirty();
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      const append = storageManager.appendBlockedEditorEvidence.bind(storageManager);
      storageManager.appendBlockedEditorEvidence = (source, editor) => append(source, editor).then((record) =>
        new Promise((resolve) => { window.finishFirstCapture = () => resolve(record); })
      );
      window.captureFirst = queueBlockedEditorEvidenceCapture("script").then(
        () => "unexpected success", (error) => error.message,
      );
      script[0].play = "Pending";
      window.capturePending = queueBlockedEditorEvidenceCapture("script").then(
        () => "unexpected success", (error) => error.message,
      );
    });
    await page.waitForFunction(() => typeof window.finishFirstCapture === "function");
    const result = await page.evaluate(async () => {
      const other = { role: "coach", username: "other", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => other;
      window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
      window.finishFirstCapture();
      const first = await window.captureFirst;
      const pending = await window.capturePending;
      const otherRecords = await storageManager.listBlockedEditorEvidence();
      window.getCurrentAuthUser = () => window.evidenceOwner;
      const ownerRecords = await storageManager.listBlockedEditorEvidence();
      return { first, pending, otherRecords, ownerRecords };
    });
    expect(result.first).toMatch(/may have been saved under the previous account/i);
    expect(result.pending).toMatch(/account changed/i);
    expect(result.otherRecords).toEqual([]);
    expect(result.ownerRecords).toHaveLength(1);
    expect(result.ownerRecords[0].editor.plays[0].play).toBe("First");
  });

  test("a failed queued capture is reported while the newest pending snapshot can still be saved", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      script = [{ play: "First" }];
      markScriptDirty();
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      const append = storageManager.appendBlockedEditorEvidence.bind(storageManager);
      let rejectFirst;
      let calls = 0;
      storageManager.appendBlockedEditorEvidence = (source, editor) => {
        if (++calls === 1) return new Promise((resolve, reject) => { rejectFirst = reject; });
        return append(source, editor);
      };
      const first = queueBlockedEditorEvidenceCapture("script").then(
        () => "unexpected success", (error) => error.message,
      );
      script[0].play = "Newest";
      const newest = queueBlockedEditorEvidenceCapture("script");
      rejectFirst(new Error("Evidence storage failed"));
      return { first: await first, newest: await newest, records: await storageManager.listBlockedEditorEvidence(), dirty: scriptDirty };
    });
    expect(result.first).toBe("Evidence storage failed");
    expect(result.newest.status).toBe("captured");
    expect(result.records).toHaveLength(1);
    expect(result.records[0].editor.plays[0].play).toBe("Newest");
    expect(result.dirty).toBe(true);
  });

  for (const source of ["script", "wristband"]) {
    test(`enabled automatic capture records blocked ${source} changes without saving the library`, async ({ page }) => {
      await enableBlockedEditorCaptureForTest(page);
      await login(page, { role: "coach", username: "coach", password: "password" });
      await page.evaluate((kind) => {
        const user = { role: "coach", username: "owner", teamId: "evidence-team" };
        window.getCurrentAuthUser = () => user;
        if (kind === "script") {
          storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
            normalizeSavedScriptRecord({ id: 101, name: "Original", date: "", plays: [] }),
          ]);
          activeScriptSaveId = 101;
          script = [{ play: "First" }];
          markScriptDirty();
        } else {
          wristbandCards = [{ id: "card", data: [{ play: "Original" }] }];
          storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [buildWristbandSaveRecord("Original", { id: 102 })]);
          activeWristbandSaveId = 102;
          wristbandCards[0].data[0].play = "First";
          markWristbandDirty();
        }
      }, source);
      await expect.poll(() => page.evaluate(() => workspaceSync.startWorkspaceTabLease()
        .then(() => "ready", (error) => {
          if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
          throw error;
        }))).toBe("ready");
      await page.evaluate(() => {
        window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
          window.protectedStarted = true;
          await new Promise((resolve) => { window.finishProtected = resolve; });
        }).then(() => "unexpected success", (error) => {
          window.protectedStartError = error.code || error.message;
          return error.code;
        });
      });
      await expect.poll(() => page.evaluate(() =>
        window.protectedStarted ? "started" : window.protectedStartError || "waiting",
      )).toBe("started");
      await page.evaluate((kind) => {
        if (kind === "script") {
          scheduleScriptAutosave();
          script[0].play = "Latest";
          markScriptDirty();
          scheduleScriptAutosave();
        } else {
          scheduleWristbandAutosave();
          wristbandCards[0].data[0].play = "Latest";
          markWristbandDirty();
          scheduleWristbandAutosave();
        }
      }, source);
      await expect.poll(() => page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
      const result = await page.evaluate(async (kind) => {
        const records = await storageManager.listBlockedEditorEvidence();
        window.finishProtected();
        return {
          records, outcome: await window.protectedOperation,
          dirty: kind === "script" ? scriptDirty : wristbandDirty,
          stored: kind === "script"
            ? storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [])[0].name
            : storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].play,
        };
      }, source);
      expect(result.outcome).toBe("BC_TAB_WRITE_CONFLICT");
      expect(result.dirty).toBe(true);
      expect(result.stored).toBe("Original");
      expect(source === "script" ? result.records[0].editor.plays[0].play : result.records[0].editor.cards[0].data[0].play).toBe("Latest");
    });
  }

  test("dashboard reads leave legacy scripts unchanged during a protected operation", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await expect.poll(() => page.evaluate(() => workspaceSync.startWorkspaceTabLease()
        .then(() => "ready", (error) => {
          if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
          throw error;
        }))).toBe("ready");
      const legacy = [{ id: 101, name: "Legacy", savedAt: "2020-01-01T00:00:00.000Z", plays: [{ play: "Power" }] }];
      await sibling.evaluate((record) => storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, record), legacy);
      await page.evaluate(() => {
        window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
          window.protectedStarted = true;
          await new Promise((resolve) => { window.finishProtected = resolve; });
        }).then(() => "completed", (error) => {
          window.protectedStartError = error.code;
          return error.code;
        });
      });
      await expect.poll(() => page.evaluate(() =>
        window.protectedStarted ? "started" : window.protectedStartError || "waiting",
      )).toBe("started");
      const result = await page.evaluate(async () => {
        const items = _dashBuildActionQueue({ scriptCount: 0, wristbandCount: 0 }, {});
        const stored = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
        window.finishProtected();
        return { items, stored, outcome: await window.protectedOperation };
      });
      expect(result.items).toEqual(expect.arrayContaining([
        expect.objectContaining({
          label: "Old saved script",
          detail: expect.stringContaining("Legacy"),
        }),
      ]));
      expect(result.stored).toEqual(legacy);
      expect(result.outcome).toBe("completed");
    } finally {
      await sibling.close();
    }
  });

  test("a blocked non-editor write schedules both dirty editors for capture", async ({ page }) => {
    await enableBlockedEditorCaptureForTest(page);
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      script = [{ play: "Unsaved script" }];
      wristbandCards = [{ id: "card", data: [{ play: "Unsaved wristband" }] }];
      markScriptDirty();
      markWristbandDirty();
    });
    await expect.poll(() => page.evaluate(() => workspaceSync.startWorkspaceTabLease()
      .then(() => "ready", (error) => {
        if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
        throw error;
      }))).toBe("ready");
    await page.evaluate(() => {
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "unexpected success", (error) => error.code);
    });
    await page.waitForFunction(() => window.protectedStarted);
    expect(await page.evaluate(() => {
      try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "Blocked"); return "unexpected success"; }
      catch (error) { return error.code; }
    })).toBe("BC_TAB_LOCK_BUSY");
    await expect.poll(() => page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(2);
    const result = await page.evaluate(async () => {
      const records = await storageManager.listBlockedEditorEvidence();
      window.finishProtected();
      return {
        records, outcome: await window.protectedOperation,
        scriptDirty, wristbandDirty, teamName: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
      };
    });
    expect(result.outcome).toBe("BC_TAB_WRITE_CONFLICT");
    expect(result.scriptDirty).toBe(true);
    expect(result.wristbandDirty).toBe(true);
    expect(result.teamName).not.toBe("Blocked");
    expect(result.records.find((record) => record.source === "script").editor.plays[0].play).toBe("Unsaved script");
    expect(result.records.find((record) => record.source === "wristband").editor.cards[0].data[0].play).toBe("Unsaved wristband");
  });

  test("an observed tab lease loss schedules dirty editor capture", async ({ page }) => {
    await enableBlockedEditorCaptureForTest(page);
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      script = [{ play: "Before loss" }];
      markScriptDirty();
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      document.dispatchEvent(new CustomEvent("workspace-tab-lease-lost"));
    });
    await expect.poll(() => page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
    expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence())[0].editor.plays[0].play)).toBe("Before loss");
  });

  test("automatic capture is disabled in the unmodified app", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      script = [{ play: "Unsaved" }];
      markScriptDirty();
      scheduleScriptAutosave();
    });
    await page.waitForTimeout(1200);
    expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(0);
  });

  test("enabled automatic capture warns and retains dirty work when storage fails", async ({ page }) => {
    await enableBlockedEditorCaptureForTest(page);
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      storageManager.appendBlockedEditorEvidence = async () => { throw new Error("Evidence storage failed"); };
      script = [{ play: "Unsaved" }];
      markScriptDirty();
      scheduleScriptAutosave();
    });
    await expect(page.locator(".toast-persistent")).toContainText("could not be confirmed");
    await expect(page.locator(".toast-persistent").getByRole("button", { name: "Download review copy" })).toBeVisible();
    expect(await page.evaluate(() => ({ dirty: scriptDirty, play: script[0].play }))).toEqual({ dirty: true, play: "Unsaved" });
  });

  test("enabled automatic capture reports a full device without deleting existing copies", async ({ page }) => {
    await enableBlockedEditorCaptureForTest(page);
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      const db = await _openWorkspaceSyncLedgerDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        const store = tx.objectStore("metadata");
        for (let i = 0; i < 100; i += 1) {
          const id = crypto.randomUUID();
          store.add({
            key: "blocked-editor-evidence-v1:" + id, schema: "bcoffense.blocked-editor-evidence/v1",
            id, teamId: owner.teamId, actorId: owner.username, role: owner.role, source: "script",
            provenance: "unverified", capturedAt: new Date().toISOString(), editor: { plays: [] },
          });
        }
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      script = [{ play: "Latest unsaved" }];
      markScriptDirty();
    });
    await expect(page.locator(".toast-persistent")).toContainText("limit is full");
    await expect(page.locator(".toast-persistent")).toContainText("Existing copies were kept");
    await expect(page.locator(".toast-persistent").getByRole("button", { name: "Download review copy" })).toBeVisible();
    const result = await page.evaluate(async () => ({
      records: (await storageManager.listBlockedEditorEvidence()).length, dirty: scriptDirty, play: script[0].play,
    }));
    expect(result).toEqual({ records: 100, dirty: true, play: "Latest unsaved" });
  });

  test("enabled automatic capture bounds the delay during continuous edits", async ({ page }) => {
    await enableBlockedEditorCaptureForTest(page);
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(() => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      script = [{ play: "Start" }];
      markScriptDirty();
      let counter = 0;
      window.continuousEdits = setInterval(() => {
        script[0].play = `Edit ${++counter}`;
        markScriptDirty();
      }, 200);
    });
    await expect.poll(() => page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length), {
      timeout: 8000,
    }).toBeGreaterThan(0);
    await page.evaluate(() => {
      clearInterval(window.continuousEdits);
      script[0].play = "Final";
      markScriptDirty();
    });
    await expect.poll(() => page.evaluate(async () =>
      (await storageManager.listBlockedEditorEvidence()).some((record) => record.editor.plays[0].play === "Final")
    )).toBe(true);
    expect(await page.evaluate(() => scriptDirty)).toBe(true);
  });

  test("an account change cancels enabled automatic capture before it starts", async ({ page }) => {
    await enableBlockedEditorCaptureForTest(page);
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      const other = { role: "coach", username: "other", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      script = [{ play: "Unsaved" }];
      markScriptDirty();
      window.getCurrentAuthUser = () => other;
      window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const otherRecords = await storageManager.listBlockedEditorEvidence();
      window.getCurrentAuthUser = () => owner;
      const ownerRecords = await storageManager.listBlockedEditorEvidence();
      return { ownerRecords, otherRecords, message: document.querySelector(".toast-persistent")?.textContent };
    });
    expect(result.ownerRecords).toEqual([]);
    expect(result.otherRecords).toEqual([]);
    expect(result.message).toMatch(/may not have been recorded/i);
  });

  test("blocked editor capture rejects clean, unblocked, unavailable, and changed-session cases", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => false;
      script = [{ play: "Unsaved" }];
      markScriptDirty();
      const unblocked = await captureBlockedEditorEvidence("script").then(() => "unexpected success", (error) => error.message);
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      markScriptClean();
      const clean = await captureBlockedEditorEvidence("script").then(() => "unexpected success", (error) => error.message);
      const invalid = await captureBlockedEditorEvidence("other").then(() => "unexpected success", (error) => error.message);
      markScriptDirty();
      const originalAdd = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = () => { throw new Error("Evidence storage unavailable"); };
      let failed;
      try {
        failed = await captureBlockedEditorEvidence("script").then(() => "unexpected success", (error) => error.message);
      } finally {
        IDBObjectStore.prototype.add = originalAdd;
      }
      const pending = captureBlockedEditorEvidence("script");
      window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
      const changed = await pending.then(() => "unexpected success", (error) => error.message);
      const records = await storageManager.listBlockedEditorEvidence();
      return { unblocked, clean, invalid, failed, changed, records };
    });
    expect(result.unblocked).toMatch(/no blocked unsaved work/i);
    expect(result.clean).toMatch(/no blocked unsaved work/i);
    expect(result.invalid).toMatch(/practice script or wristband/i);
    expect(result.failed).toBe("Evidence storage unavailable");
    expect(result.changed).toMatch(/account changed/i);
    expect(result.records).toEqual([]);
  });

  test("a captured editor copy survives reload and can be reviewed without being applied", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: 101, name: "Saved", date: "", plays: [] }]);
      activeScriptSaveId = 101;
      document.getElementById("scriptName").value = "Unsaved";
      script = [{ play: "Captured call" }];
      markScriptDirty();
      window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
      await captureBlockedEditorEvidence("script");
    });

    await page.reload();
    await page.waitForFunction(() => typeof window.storageManager?.listBlockedEditorEvidence === "function");
    await page.evaluate(() => {
      const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      window.savedBeforeReview = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    const dialog = page.getByRole("dialog", { name: "Download Editor Copy" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download review copy" }).click(),
    ]);
    const copy = JSON.parse(await readFile(await download.path(), "utf8"));
    expect(copy.editor.plays[0].play).toBe("Captured call");
    const result = await page.evaluate(async () => ({
      saved: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
      before: window.savedBeforeReview,
      records: await storageManager.listBlockedEditorEvidence(),
    }));
    expect(result.saved).toEqual(result.before);
    expect(result.saved).toMatchObject([{ id: 101, name: "Saved", date: "", plays: [] }]);
    expect(result.records).toHaveLength(1);
  });

  test("Admin Recovery Tools opens the blocked editor review without applying its copy", async ({ page }) => {
    await login(page, { role: "admin", username: "admin", password: "password" });
    await page.evaluate(async () => {
      const user = {
        role: "admin",
        username: "evidence-admin",
        d1UserId: "evidence-admin",
        teamId: "evidence-team",
      };
      window.getCurrentAuthUser = () => user;
      window.isAdminUser = () => true;
      await storageManager.appendBlockedEditorEvidence("script", {
        name: "Review only",
        plays: [{ play: "Protected call" }],
        workspace: { version: 1 },
      });
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: 101, name: "Current", plays: [] }]);
      window.savedScriptsBeforeEvidenceReview = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [])
        .map(({ id, name, plays }) => ({ id, name, plays }));
      openCloudSyncModal();
    });

    await page.getByRole("button", { name: "Review blocked copies" }).click();
    await page.getByRole("button", { name: "Practice script" }).click();
    await page.getByRole("button", { name: "Keep on this device" }).click();

    const result = await page.evaluate(async () => ({
      records: await storageManager.listBlockedEditorEvidence(),
      savedScripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [])
        .map(({ id, name, plays }) => ({ id, name, plays })),
      before: window.savedScriptsBeforeEvidenceReview,
    }));
    expect(result.records).toHaveLength(1);
    expect(result.records[0].editor.plays[0].play).toBe("Protected call");
    expect(result.savedScripts).toEqual(result.before);
    expect(result.savedScripts).toEqual([{ id: 101, name: "Current", plays: [] }]);
  });

  for (const source of ["script", "wristband"]) {
    test(`review downloads recorded ${source} evidence without changing it`, async ({ page }) => {
      await login(page, { role: "coach", username: "coach", password: "password" });
      await page.evaluate(async (kind) => {
        const user = { role: "coach", username: "evidence-coach", teamId: "evidence-team" };
        window.getCurrentAuthUser = () => user;
        const editor = kind === "script"
          ? { name: "Review", plays: [{ play: "Unsaved" }] }
          : { title: "Review", cards: [{ data: [{ play: "Unsaved" }] }] };
        await storageManager.appendBlockedEditorEvidence(kind, editor);
        window.evidenceReview = reviewBlockedEditorEvidence();
      }, source);
      await page.getByRole("button", { name: source === "script" ? "Practice script" : "Wristband" }).click();
      const dialog = page.getByRole("dialog", { name: "Download Editor Copy" });
      await expect(dialog).toContainText("not a complete backup");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        dialog.getByRole("button", { name: "Download review copy" }).click(),
      ]);
      const copy = JSON.parse(await readFile(await download.path(), "utf8"));
      expect(copy.schema).toBe("bcoffense.blocked-editor-review/v1");
      expect(copy.source).toBe(source);
      expect(copy.context.provenance).toBe("unverified");
      expect(source === "script" ? copy.editor.plays[0].play : copy.editor.cards[0].data[0].play).toBe("Unsaved");
      expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
    });
  }

  test("a verified download and explicit confirmation remove only the selected device copy", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      await storageManager.appendBlockedEditorEvidence("wristband", { cards: [{ data: [] }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    const first = page.getByRole("dialog", { name: "Download Editor Copy" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      first.getByRole("button", { name: "Download review copy" }).click(),
    ]);
    await page.evaluate(() => { window.evidenceReview = reviewBlockedEditorEvidence(); });
    await page.getByRole("button", { name: "Practice script" }).click();
    await page.getByRole("dialog", { name: "Download Editor Copy" }).getByRole("button", { name: "Verify file and remove device copy" }).click();
    const picker = page.getByRole("dialog", { name: "Verify Downloaded Copy" });
    await picker.getByLabel("Downloaded review copy").setInputFiles(await download.path());
    await picker.getByRole("button", { name: "Verify file" }).click();
    const confirm = page.getByRole("dialog", { name: "Remove Device Copy" });
    await expect(confirm).toContainText("cannot guarantee");
    expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(2);
    await confirm.getByRole("button", { name: "Remove device copy" }).click();
    await expect.poll(() => page.evaluate(async () =>
      (await storageManager.listBlockedEditorEvidence()).map((record) => record.source)
    )).toEqual(["wristband"]);
    expect(JSON.parse(await readFile(await download.path(), "utf8")).editor.plays[0].play).toBe("Unsaved");
  });

  test("an incorrect review file never removes evidence", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const altered = await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      const record = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
      return storageManager.getBlockedEditorEvidenceReviewText(record).replace("Unsaved", "Changed");
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    await page.getByRole("dialog", { name: "Download Editor Copy" }).getByRole("button", { name: "Verify file and remove device copy" }).click();
    const picker = page.getByRole("dialog", { name: "Verify Downloaded Copy" });
    await picker.getByLabel("Downloaded review copy").setInputFiles({
      name: "wrong.json", mimeType: "application/json", buffer: Buffer.from(altered),
    });
    await picker.getByRole("button", { name: "Verify file" }).click();
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("does not match");
    expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
    await expect(page.getByRole("dialog", { name: "Remove Device Copy" })).toHaveCount(0);
  });

  test("cancelling removal after verification retains the device copy", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const text = await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      const record = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
      return storageManager.getBlockedEditorEvidenceReviewText(record);
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    await page.getByRole("dialog", { name: "Download Editor Copy" }).getByRole("button", { name: "Verify file and remove device copy" }).click();
    const picker = page.getByRole("dialog", { name: "Verify Downloaded Copy" });
    await picker.getByLabel("Downloaded review copy").setInputFiles({
      name: "review.json", mimeType: "application/json", buffer: Buffer.from(text),
    });
    await picker.getByRole("button", { name: "Verify file" }).click();
    await page.getByRole("dialog", { name: "Remove Device Copy" }).getByRole("button", { name: "Keep device copy" }).click();
    expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence()).length)).toBe(1);
  });

  test("verification and removal reject another account and report an issued removal as uncertain after an account change", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      const other = { role: "coach", username: "other", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      const record = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      const file = new Blob([storageManager.getBlockedEditorEvidenceReviewText(record)], { type: "application/json" });
      window.getCurrentAuthUser = () => other;
      const foreign = await storageManager.removeVerifiedBlockedEditorEvidence(record, file)
        .then(() => "unexpected success", (error) => error.message);
      window.getCurrentAuthUser = () => owner;
      const originalDelete = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (key) {
        const request = originalDelete.call(this, key);
        window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
        return request;
      };
      let uncertain;
      try {
        uncertain = await storageManager.removeVerifiedBlockedEditorEvidence(record, file)
          .then(() => "unexpected success", (error) => error.message);
      } finally {
        IDBObjectStore.prototype.delete = originalDelete;
      }
      const remaining = await storageManager.listBlockedEditorEvidence();
      return { foreign, uncertain, remaining };
    });
    expect(result.foreign).toMatch(/different account/i);
    expect(result.uncertain).toMatch(/may have been removed/i);
    expect(result.remaining).toEqual([]);
  });

  test("an account change while choosing a verification file cancels removal", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.evidenceOwner = owner;
      window.getCurrentAuthUser = () => owner;
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    await page.getByRole("dialog", { name: "Download Editor Copy" }).getByRole("button", { name: "Verify file and remove device copy" }).click();
    await expect(page.getByRole("dialog", { name: "Verify Downloaded Copy" })).toBeVisible();
    await page.evaluate(() => {
      window.getCurrentAuthUser = () => ({ role: "coach", username: "other", teamId: "evidence-team" });
      window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
    });
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("signed-in account changed");
    const remaining = await page.evaluate(async () => {
      window.getCurrentAuthUser = () => window.evidenceOwner;
      return storageManager.listBlockedEditorEvidence();
    });
    expect(remaining).toHaveLength(1);
  });

  test("changing a record during removal confirmation prevents deletion", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      window.evidenceRecord = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Original" }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    const first = page.getByRole("dialog", { name: "Download Editor Copy" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      first.getByRole("button", { name: "Download review copy" }).click(),
    ]);
    await page.evaluate(() => { window.evidenceReview = reviewBlockedEditorEvidence(); });
    await page.getByRole("button", { name: "Practice script" }).click();
    await page.getByRole("dialog", { name: "Download Editor Copy" }).getByRole("button", { name: "Verify file and remove device copy" }).click();
    const picker = page.getByRole("dialog", { name: "Verify Downloaded Copy" });
    await picker.getByLabel("Downloaded review copy").setInputFiles(await download.path());
    await picker.getByRole("button", { name: "Verify file" }).click();
    const confirm = page.getByRole("dialog", { name: "Remove Device Copy" });
    await expect(confirm).toBeVisible();
    await page.evaluate(async () => {
      const db = await _openWorkspaceSyncLedgerDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        tx.objectStore("metadata").put({ ...window.evidenceRecord, editor: { plays: [{ play: "Changed" }] } });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    });
    await confirm.getByRole("button", { name: "Remove device copy" }).click();
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("changed or is unavailable");
    expect(await page.evaluate(async () => (await storageManager.listBlockedEditorEvidence())[0].editor.plays[0].play)).toBe("Changed");
  });

  test("evidence review does not expose another account and refuses a changed session", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const owner = { role: "coach", username: "owner", teamId: "evidence-team" };
      const other = { role: "coach", username: "other", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => owner;
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Private" }] });
      window.getCurrentAuthUser = () => other;
      window.evidenceReview = reviewBlockedEditorEvidence();
      window.evidenceOwner = owner;
      window.evidenceOther = other;
    });
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("No recorded blocked editor copies");
    await page.getByRole("dialog", { name: "Blocked Editor Review" }).getByRole("button", { name: "OK", exact: true }).click();
    await page.evaluate(() => {
      window.getCurrentAuthUser = () => window.evidenceOwner;
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    const dialog = page.getByRole("dialog", { name: "Download Editor Copy" });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      window.getCurrentAuthUser = () => window.evidenceOther;
      window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
      window.evidenceDownloadClicks = 0;
      HTMLAnchorElement.prototype.click = () => { window.evidenceDownloadClicks += 1; };
    });
    await dialog.getByRole("button", { name: "Download review copy" }).click();
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("signed-in account changed");
    expect(await page.evaluate(() => window.evidenceDownloadClicks)).toBe(0);
  });

  test("evidence review refuses a record changed during confirmation", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      window.evidenceRecord = await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Original" }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    const dialog = page.getByRole("dialog", { name: "Download Editor Copy" });
    await expect(dialog).toBeVisible();
    await page.evaluate(async () => {
      const db = await _openWorkspaceSyncLedgerDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("metadata", "readwrite");
        tx.objectStore("metadata").put({ ...window.evidenceRecord, editor: { plays: [{ play: "Changed" }] } });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      window.evidenceDownloadClicks = 0;
      HTMLAnchorElement.prototype.click = () => { window.evidenceDownloadClicks += 1; };
    });
    await dialog.getByRole("button", { name: "Download review copy" }).click();
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("changed or is unavailable");
    expect(await page.evaluate(() => window.evidenceDownloadClicks)).toBe(0);
  });

  test("evidence review reports storage failures without starting a download", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await page.evaluate(async () => {
      const user = { role: "coach", username: "owner", teamId: "evidence-team" };
      window.getCurrentAuthUser = () => user;
      await storageManager.appendBlockedEditorEvidence("script", { plays: [{ play: "Unsaved" }] });
      window.evidenceReview = reviewBlockedEditorEvidence();
    });
    await page.getByRole("button", { name: "Practice script" }).click();
    const dialog = page.getByRole("dialog", { name: "Download Editor Copy" });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      storageManager.listBlockedEditorEvidence = async () => { throw new Error("Evidence storage unavailable"); };
      window.evidenceDownloadClicks = 0;
      HTMLAnchorElement.prototype.click = () => { window.evidenceDownloadClicks += 1; };
    });
    await dialog.getByRole("button", { name: "Download review copy" }).click();
    await expect(page.getByRole("dialog", { name: "Blocked Editor Review" })).toContainText("Evidence storage unavailable");
    expect(await page.evaluate(() => window.evidenceDownloadClicks)).toBe(0);
  });

  test("serializes same-team tab mutations and preserves a newer generation during clear", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await dismissFirstUse(page);
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/");
      await sibling.waitForFunction(() => typeof window.storageManager?.mutatePendingWorkspaceSyncLedger === "function");

      const teamId = `ledger-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      // This test owns only its random record. Do not clear the whole
      // device-only ledger: another browser test may legitimately be
      // exercising a different team's pending automatic-save receipt.
      await page.evaluate((team) => (
        storageManager.mutatePendingWorkspaceSyncLedger(team, () => null)
      ), teamId);
      const writeKey = async (target, key) => target.evaluate(async ({ team, nextKey }) => (
        storageManager.mutatePendingWorkspaceSyncLedger(team, (current) => ({
          teamId: team,
          generation: Number(current?.generation || 0) + 1,
          keys: [...new Set([...(current?.keys || []), nextKey])],
        }))
      ), { team: teamId, nextKey: key });

      await Promise.all([
        writeKey(page, "savedScripts"),
        writeKey(sibling, "callSheet"),
      ]);
      const first = await page.evaluate((team) => storageManager.getPendingWorkspaceSyncLedger(team), teamId);
      expect(first?.keys || []).toEqual(expect.arrayContaining(["savedScripts", "callSheet"]));
      expect(first?.generation).toBe(2);

      const snapshotGeneration = first.generation;
      await Promise.all([
        page.evaluate(async ({ team, generation }) => (
          storageManager.mutatePendingWorkspaceSyncLedger(team, (current) => (
            current?.generation === generation ? null : current
          ))
        ), { team: teamId, generation: snapshotGeneration }),
        writeKey(sibling, "gamePlanBoards"),
      ]);
      const final = await page.evaluate((team) => storageManager.getPendingWorkspaceSyncLedger(team), teamId);
      expect(final).not.toBeNull();
      expect(final?.keys || []).toContain("gamePlanBoards");

      await page.evaluate((team) => (
        storageManager.mutatePendingWorkspaceSyncLedger(team, () => null)
      ), teamId);
    } finally {
      await sibling.close();
    }
  });

  test("preserves an unreadable stored record instead of clearing or replacing it", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    const result = await page.evaluate(async () => {
      const team = `ledger-invalid-${crypto.randomUUID()}`;
      await storageManager.getPendingWorkspaceSyncLedger(team);
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("bcoffense-workspace-sync-ledger");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = (mode, action) => new Promise((resolve, reject) => {
        const tx = db.transaction("pendingWorkspaceSync", mode);
        const request = action(tx.objectStore("pendingWorkspaceSync"));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
      try {
        const invalid = { teamId: team };
        invalid.cycle = invalid;
        await transaction("readwrite", (store) => store.put(invalid));
        const readError = await storageManager.getPendingWorkspaceSyncLedger(team).then(() => "", (err) => err.code);
        let callbackCalled = false;
        const writeError = await storageManager.mutatePendingWorkspaceSyncLedger(team, () => {
          callbackCalled = true;
          return null;
        }).then(() => "", (err) => err.code);
        const retained = await transaction("readonly", (store) => store.get(team));
        return { readError, writeError, callbackCalled, retained: retained.cycle === retained };
      } finally {
        await transaction("readwrite", (store) => store.delete(team));
        db.close();
      }
    });
    expect(result).toEqual({
      readError: "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE",
      writeError: "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE",
      callbackCalled: false,
      retained: true,
    });
  });

  test("a delayed acknowledgement cannot clear a recreated journal", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    const instrumented = source.replace(anchor, `
      window.testLedger = {
        load: loadPendingWorkspaceSyncIntentForTeam,
        clear: clearPendingWorkspaceSyncIntentIfMatching,
        mark: markPendingWorkspaceSyncAttempt,
        write(team, key) {
          return queuePendingWorkspaceSyncLedgerMutation(team, (current) =>
            buildNextPendingWorkspaceSyncIntent(current, team, key, {
              workspaceSeasonOrigin: { teamId: team, seasonId: null },
            }));
        },
      };
      ${anchor}
    `);
    const teamId = `ledger-aba-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sibling = await page.context().newPage();
    try {
      for (const tab of [page, sibling]) {
        await tab.goto("/offline.html");
        await tab.addScriptTag({ url: "/js/utils.js" });
        await tab.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await tab.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await tab.addScriptTag({ url: "/js/storage.js" });
        await tab.evaluate((team) => {
          window.getCurrentAuthUser = () => ({ teamId: team, role: "coach", username: "test-coach" });
        }, teamId);
        await tab.addScriptTag({ content: instrumented });
      }
      await page.evaluate((team) => storageManager.mutatePendingWorkspaceSyncLedger(team, () => ({
        teamId: team, generation: 1, keys: ["playbook"],
        seasonOrigin: { teamId: team, seasonId: null },
      })), teamId);
      const [old, other] = await Promise.all([
        page.evaluate((team) => window.testLedger.load(team), teamId),
        sibling.evaluate((team) => window.testLedger.load(team), teamId),
      ]);
      expect(old.intentId).toMatch(/^[0-9a-f]{32}$/);
      expect(other.intentId).toBe(old.intentId);
      expect(await page.evaluate((snapshot) => window.testLedger.clear(snapshot), old)).toBe(true);

      const replacement = await sibling.evaluate((team) => window.testLedger.write(team, "savedScripts"), teamId);
      expect(replacement.generation).toBe(old.generation);
      expect(replacement.intentId).not.toBe(old.intentId);
      expect(await page.evaluate((snapshot) => window.testLedger.clear(snapshot), old)).toBe(false);
      await page.evaluate((snapshot) => window.testLedger.mark(snapshot), old);
      const retained = await sibling.evaluate((team) => storageManager.getPendingWorkspaceSyncLedger(team), teamId);
      expect(retained.intentId).toBe(replacement.intentId);
      expect(retained.keys).toEqual(["savedScripts"]);
      expect(retained.lastAttemptAt).toBe("");
      expect(await sibling.evaluate((snapshot) => window.testLedger.clear(snapshot), replacement)).toBe(true);
    } finally {
      await page.evaluate((team) => storageManager.mutatePendingWorkspaceSyncLedger(team, () => null), teamId);
      await sibling.close();
    }
  });

  for (const code of ["BC_WORKSPACE_SEASON_ORIGIN_CONFLICT", "BC_WORKSPACE_REVISION_REVIEW"]) {
    test(`${code} holds the journal across tabs and prevents media retry`, async ({ page }) => {
      const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
      const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
      expect(source).toContain(anchor);
      const instrumented = source.replace(anchor, `
        window.testPushCount = 0;
        pushCloudBackupInternal = async () => {
          window.testPushCount++;
          const error = new Error("Workspace conflict");
          error.code = window.testConflictCode;
          throw error;
        };
        recordPublishActivity = () => {};
        updateCloudSyncModalStatus = () => {};
        window.testClearReview = clearPendingWorkspaceSyncIntentIfMatching;
        ${anchor}
      `);
      const team = `ledger-review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const sibling = await page.context().newPage();
      try {
        for (const tab of [page, sibling]) {
          await tab.goto("/offline.html");
          await tab.addScriptTag({ url: "/js/utils.js" });
          await tab.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
          await tab.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
          await tab.addScriptTag({ url: "/js/storage.js" });
          await tab.addScriptTag({ url: "/js/media-upload-outbox.js" });
          await tab.evaluate(({ teamId, conflictCode }) => {
            window.getCurrentAuthUser = () => ({ teamId, role: "coach", username: "test-coach" });
            window.testConflictCode = conflictCode;
            window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
            storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
              workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: "season" },
            });
          }, { teamId: team, conflictCode: code });
          await tab.addScriptTag({ content: instrumented });
        }
        const intent = await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
          teamId, intentId: "a".repeat(32), generation: 1, keys: ["playbook"],
          seasonOrigin: { teamId, seasonId: "season" },
        })), team);
        const origin = { teamId: team, seasonId: "season" };
        expect((await sibling.evaluate((value) => mediaUploadOutbox.checkLocalRetryOrigin(value), origin)).ok).toBe(true);
        expect(await page.evaluate(async (snapshot) => {
          try { await publishTeamWorkspace({ silent: true, throwOnError: true, pendingWorkspaceSyncIntent: snapshot }); }
          catch (error) { return error.code; }
        }, intent)).toBe(code);
        const held = await sibling.evaluate((teamId) => storageManager.getPendingWorkspaceSyncLedger(teamId), team);
        expect(held).toMatchObject({ generation: 2, reviewRequired: true, intentId: intent.intentId });
        expect((await sibling.evaluate((value) => mediaUploadOutbox.checkLocalRetryOrigin(value), origin)).ok).toBe(false);
        expect(await sibling.evaluate((snapshot) => window.testClearReview(snapshot), intent)).toBe(false);
        expect(await sibling.evaluate((snapshot) => window.testClearReview(snapshot), held)).toBe(false);
        expect(await sibling.evaluate(async (snapshot) => {
          try { await publishTeamWorkspace({ silent: true, throwOnError: true, pendingWorkspaceSyncIntent: snapshot }); }
          catch (error) { return error.code; }
        }, intent)).toBe("BC_WORKSPACE_REVISION_REVIEW");
        expect(await sibling.evaluate(() => window.testPushCount)).toBe(0);
        await page.reload();
        await page.addScriptTag({ url: "/js/utils.js" });
        await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await page.addScriptTag({ url: "/js/storage.js" });
        expect(await page.evaluate((teamId) => storageManager.getPendingWorkspaceSyncLedger(teamId), team))
          .toMatchObject({ generation: 2, reviewRequired: true });
      } finally {
        await sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
        await sibling.close();
      }
    });
  }

  for (const auto of [false, true]) {
    test(`a review hold arriving during ${auto ? "automatic" : "manual"} publish prevents a clean acknowledgement`, async ({ page }) => {
      const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
      const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
      const instrumented = source.replace(anchor, `
        pushCloudBackupInternal = () => new Promise((resolve) => { window.finishTestPush = resolve; });
        buildTeamPublishReadinessReport = async () => ({ items: [] });
        getPlayerReleaseReceipt = () => ({ label: "Published" });
        publishReadinessHasIssues = () => false;
        getPublishReadinessDomains = () => [];
        formatPublishReadinessSummary = () => "";
        window.testActivities = [];
        recordPublishActivity = (activity) => window.testActivities.push(activity.result);
        updateCloudSyncModalStatus = () => {};
        window.testHoldReview = markPendingWorkspaceSyncForReview;
        ${anchor}
      `);
      const team = `ledger-publish-review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const sibling = await page.context().newPage();
      try {
        for (const tab of [page, sibling]) {
          await tab.goto("/offline.html");
          await tab.addScriptTag({ url: "/js/utils.js" });
          await tab.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
          await tab.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
          await tab.addScriptTag({ url: "/js/storage.js" });
          await tab.evaluate((teamId) => {
            window.getCurrentAuthUser = () => ({ teamId, role: "coach", username: "test-coach" });
            window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
            storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
              workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: "season" },
            });
          }, team);
          await tab.addScriptTag({ content: instrumented });
        }
        const intent = await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
          teamId, intentId: "b".repeat(32), generation: 1, keys: ["playbook"],
          seasonOrigin: { teamId, seasonId: "season" },
        })), team);
        await page.evaluate(({ intent, auto }) => {
          window.publishResult = publishTeamWorkspace({
            silent: true, throwOnError: true, auto, pendingWorkspaceSyncIntent: intent,
          }).then(() => "unexpected success", (error) => error.code);
        }, { intent, auto });
        await page.waitForFunction(() => typeof window.finishTestPush === "function");
        await sibling.evaluate((teamId) => window.testHoldReview(teamId), team);
        await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
          workspaceTeamId: "another-team",
        }));
        expect(await page.evaluate(async () => {
          window.finishTestPush({ size: 1, release: {} });
          return window.publishResult;
        })).toBe("BC_WORKSPACE_REVISION_REVIEW");
        expect(await sibling.evaluate((teamId) => storageManager.getPendingWorkspaceSyncLedger(teamId), team))
          .toMatchObject({ generation: 2, reviewRequired: true });
        expect(await page.evaluate(() => window.testActivities)).not.toContain("success");
      } finally {
        await sibling.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
        await sibling.close();
      }
    });
  }

  test("a conflict without a journal creates a durable team review hold", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    const instrumented = source.replace(anchor, `
      window.testPushCount = 0;
      pushCloudBackupInternal = async () => {
        window.testPushCount++;
        const error = new Error("Workspace conflict");
        error.code = "BC_WORKSPACE_REVISION_REVIEW";
        throw error;
      };
      recordPublishActivity = () => {};
      updateCloudSyncModalStatus = () => {};
      ${anchor}
    `);
    const team = `ledger-no-review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let sibling = null;
    const setup = async (tab) => {
      await tab.goto("/offline.html");
      await tab.addScriptTag({ url: "/js/utils.js" });
      await tab.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await tab.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await tab.addScriptTag({ url: "/js/storage.js" });
      await tab.addScriptTag({ url: "/js/media-upload-outbox.js" });
      await tab.evaluate((teamId) => {
        window.getCurrentAuthUser = () => ({ teamId, role: "coach", username: "test-coach" });
        window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
      }, team);
      await tab.addScriptTag({ content: instrumented });
    };
    try {
      await setup(page);
      await page.evaluate((teamId) => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: "season" },
      }), team);
      const result = await page.evaluate(async (teamId) => {
        const origin = { teamId, seasonId: "season" };
        const mediaBefore = await mediaUploadOutbox.checkLocalRetryOrigin(origin);
        const publish = () => publishTeamWorkspace({ silent: true, throwOnError: true })
          .then(() => ({ code: "success" }), (error) => ({ code: error.code, message: error.message }));
        const first = await publish();
        const second = await publish();
        const mediaAfter = await mediaUploadOutbox.checkLocalRetryOrigin(origin);
        return { first, second, mediaBefore, mediaAfter, pushes: window.testPushCount };
      }, team);
      expect(result.first.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
      expect(result.first.message).not.toContain("review hold could not be saved");
      expect(result.second.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
      expect(result.mediaBefore.ok).toBe(true);
      expect(result.mediaAfter.ok).toBe(false);
      expect(result.pushes).toBe(1);
      const held = await page.evaluate((teamId) => storageManager.getPendingWorkspaceSyncLedger(teamId), team);
      expect(held).toMatchObject({ reviewRequired: true, keys: [], generation: 1, seasonOrigin: null });

      sibling = await page.context().newPage();
      await setup(sibling);
      await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "another-team",
      }));
      const siblingResult = await sibling.evaluate(async (teamId) => ({
        publish: await publishTeamWorkspace({ silent: true, throwOnError: true })
          .then(() => "success", (error) => error.code),
        media: await mediaUploadOutbox.checkLocalRetryOrigin({ teamId, seasonId: "season" }),
        pushes: window.testPushCount,
      }), team);
      expect(siblingResult.publish).toBe("BC_WORKSPACE_REVISION_REVIEW");
      expect(siblingResult.media.ok).toBe(false);
      expect(siblingResult.pushes).toBe(0);
      await sibling.close();
      sibling = null;

      await setup(page);
      await page.evaluate((teamId) => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: teamId, workspaceSeasonOrigin: { teamId, seasonId: "season" },
      }), team);
      expect(await page.evaluate(async () => publishTeamWorkspace({ silent: true, throwOnError: true })
        .then(() => "success", (error) => error.code))).toBe("BC_WORKSPACE_REVISION_REVIEW");
      await page.evaluate(() => queueCloudAutoPush("playbook"));
      await expect.poll(() => page.evaluate((teamId) => storageManager.getPendingWorkspaceSyncLedger(teamId), team))
        .toMatchObject({ reviewRequired: true, keys: ["playbook"], intentId: held.intentId, seasonOrigin: null });
    } finally {
      await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
      if (sibling) await sibling.close();
    }
  });

  test("a review-only hold and another tab's first edit cannot erase each other", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    const instrumented = source.replace(anchor, `
      window.testHoldReview = markPendingWorkspaceSyncForReview;
      window.testWrite = (team) => queuePendingWorkspaceSyncLedgerMutation(team, (current) =>
        buildNextPendingWorkspaceSyncIntent(current, team, "playbook", {
          workspaceSeasonOrigin: { teamId: team, seasonId: "season" },
        }));
      ${anchor}
    `);
    const team = `ledger-review-race-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sibling = await page.context().newPage();
    try {
      for (const tab of [page, sibling]) {
        await tab.goto("/offline.html");
        await tab.addScriptTag({ url: "/js/utils.js" });
        await tab.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await tab.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await tab.addScriptTag({ url: "/js/storage.js" });
        await tab.addScriptTag({ content: instrumented });
      }
      await Promise.all([
        page.evaluate((teamId) => window.testHoldReview(teamId), team),
        sibling.evaluate((teamId) => window.testWrite(teamId), team),
      ]);
      const current = await page.evaluate((teamId) => storageManager.getPendingWorkspaceSyncLedger(teamId), team);
      expect(current).toMatchObject({ reviewRequired: true, keys: ["playbook"], generation: 2 });
      expect(current.intentId).toMatch(/^[0-9a-f]{32}$/);
    } finally {
      await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
      await sibling.close();
    }
  });

  test("a failed review-hold transaction preserves the journal and pauses this session", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    const instrumented = source.replace(anchor, `
      window.testPushCount = 0;
      pushCloudBackupInternal = async () => {
        window.testPushCount++;
        const error = new Error("Workspace conflict");
        error.code = "BC_WORKSPACE_REVISION_REVIEW";
        throw error;
      };
      recordPublishActivity = () => {};
      updateCloudSyncModalStatus = () => {};
      ${anchor}
    `);
    const team = `ledger-failed-review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate((teamId) => {
      window.getCurrentAuthUser = () => ({ teamId, role: "coach", username: "test-coach" });
      window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
    }, team);
    await page.addScriptTag({ content: instrumented });
    const intent = await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
      teamId, intentId: "c".repeat(32), generation: 1, keys: ["playbook"],
      seasonOrigin: { teamId, seasonId: "season" },
    })), team);
    try {
      const result = await page.evaluate(async ({ teamId, intent }) => {
        const original = storageManager.mutatePendingWorkspaceSyncLedger;
        storageManager.mutatePendingWorkspaceSyncLedger = async () => { throw new Error("IDB write failed"); };
        try {
          const publish = () => publishTeamWorkspace({ silent: true, throwOnError: true, pendingWorkspaceSyncIntent: intent })
            .then(() => ({ code: "success" }), (error) => ({ code: error.code, message: error.message }));
          const first = await publish();
          const second = await publish();
          const stored = await storageManager.getPendingWorkspaceSyncLedger(teamId);
          return { first, second, stored, pushes: window.testPushCount };
        } finally {
          storageManager.mutatePendingWorkspaceSyncLedger = original;
        }
      }, { teamId: team, intent });
      expect(result.first.message).toContain("review hold could not be saved");
      expect(result.second.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
      expect(result.stored).toEqual(intent);
      expect(result.pushes).toBe(1);
    } finally {
      await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
    }
  });

  for (const outcome of ["success", "lost-response", "interrupted", "interrupted-other-team", "concurrent-edit", "stale-head", "journal-failure", "receipt-failure", "auto-success", "auto-concurrent-edit", "pilot-interrupted"]) {
    test(`recovery publish ${outcome} protects its durable receipt`, async ({ page }) => {
      const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
      const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
      const instrumented = source.replace(anchor, `
        buildCloudBackupPayload = async () => ({ app: "BCOffense" });
        acquireCloudWorkspaceLease = async () => null;
        releaseCloudWorkspaceLease = () => {};
        fetchCanonicalWorkspace = async () => ({
          revision: (window.testOutcome === "stale-head" ? "b" : "a").repeat(64), playerReleaseRevision: "release",
          seasonOrigin: { teamId: window.testTeam, seasonId: null },
        });
        reducePayloadIfNeeded = async (backup, payloadText, payloadSize) => ({ backup, payloadText, payloadSize });
        workspaceRevisionRequest = async () => {
          window.testRequests++;
          window.testAttemptAtRequest = await storageManager.getPendingWorkspaceSyncLedger(window.testTeam);
          if (window.testOutcome === "lost-response") throw new Error("response lost");
          if (window.testOutcome.startsWith("interrupted")) return new Promise(() => {});
          if (window.testOutcome.endsWith("concurrent-edit")) {
            await storageManager.mutatePendingWorkspaceSyncLedger(window.testTeam, (current) => ({
              ...current, generation: current.generation + 1, keys: [...current.keys, "savedScripts"],
            }));
          }
          if (window.testOutcome === "receipt-failure") {
            const originalSet = storageManager.set;
            storageManager.set = function (key, value, options) {
              return key === STORAGE_KEYS.CLOUD_SYNC_SETTINGS ? false : originalSet.call(this, key, value, options);
            };
          }
          return { revision: "b".repeat(64) };
        };
        buildTeamPublishReadinessReport = async () => ({ items: [] });
        getPlayerReleaseReceipt = () => ({ label: "Published" });
        publishReadinessHasIssues = () => false;
        getPublishReadinessDomains = () => [];
        formatPublishReadinessSummary = () => "";
        recordPublishActivity = () => {};
        updateCloudSyncModalStatus = () => {};
        if (window.testOutcome === "pilot-interrupted") {
          const realPilotAllowed = recoveryPilotControlAllowed;
          recoveryPilotControlAllowed = (context) => realPilotAllowed(context, "https://bcoffense-recovery-test.pages.dev");
          window.armPilotPause = (intent) => {
            recoveryPilotPublishPause = { intentId: intent.intentId, generation: intent.generation, contextKey: getWorkspaceAuthContext().key };
          };
          window.showModal = async () => {
            window.testPilotPaused = true;
            return new Promise(() => {});
          };
        }
        ${anchor}
      `);
      const team = outcome === "pilot-interrupted" ? "recovery-test-team" : `ledger-recovery-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const setup = async () => {
        await page.goto("/offline.html");
        await page.addScriptTag({ url: "/js/utils.js" });
        await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await page.addScriptTag({ url: "/js/storage.js" });
        await page.evaluate(({ teamId, testOutcome }) => {
          window.testTeam = teamId;
          window.testOutcome = testOutcome;
          window.testRequests = 0;
          window.getCurrentAuthUser = () => ({ teamId, role: "admin", username: "test-admin" });
          window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
          storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
            workspaceTeamId: teamId, lastWorkspaceRevision: "a".repeat(64),
            workspaceSeasonOrigin: { teamId, seasonId: null },
          });
        }, { teamId: team, testOutcome: outcome });
        await page.addScriptTag({ content: instrumented });
      };
      await setup();
      try {
        await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => ({
          teamId, v: 2, baseRevision: "a".repeat(64), intentId: "c".repeat(32),
          generation: 1, keys: ["playbook"], reviewRequired: false,
          seasonOrigin: { teamId, seasonId: null },
        })), team);
        if (outcome === "journal-failure") {
          await page.evaluate(() => {
            const original = storageManager.mutatePendingWorkspaceSyncLedger;
            storageManager.mutatePendingWorkspaceSyncLedger = () => Promise.reject(new Error("journal unavailable"));
            window.restoreTestJournal = () => { storageManager.mutatePendingWorkspaceSyncLedger = original; };
          });
        }
        if (outcome === "pilot-interrupted") {
          await page.evaluate(async (teamId) => window.armPilotPause(await storageManager.getPendingWorkspaceSyncLedger(teamId)), team);
        }
        await page.evaluate(() => {
          window.testPublish = window.testOutcome.startsWith("auto-")
            ? flushCloudAutoPush().then((ok) => ok ? "success" : "BC_WORKSPACE_REVISION_REVIEW")
            : publishTeamWorkspace({ silent: true, throwOnError: true })
              .then(() => "success", (error) => error.code || error.message);
        });
        if (outcome === "stale-head" || outcome === "journal-failure") {
          const result = await page.evaluate(async () => ({
            code: await window.testPublish,
            requests: window.testRequests,
            journal: await storageManager.getPendingWorkspaceSyncLedger(window.testTeam),
          }));
          expect(result.requests).toBe(0);
          if (outcome === "stale-head") {
            expect(result.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
            expect(result.journal.reviewRequired).toBe(true);
          } else {
            expect(result.code).toContain("journal unavailable");
            expect(result.journal.recoveryAttemptId).toBeUndefined();
            await page.evaluate(() => window.restoreTestJournal());
          }
          return;
        }
        await page.waitForFunction(() => window.testAttemptAtRequest);
        const attempted = await page.evaluate(() => window.testAttemptAtRequest);
        expect(attempted.recoveryAttemptId).toMatch(/^[a-f0-9]{32}$/);
        if (outcome === "pilot-interrupted") {
          await page.waitForFunction(() => window.testPilotPaused);
          expect(await page.evaluate(() => window.testRequests)).toBe(1);
        }
        if (outcome.startsWith("interrupted") || outcome === "pilot-interrupted") {
          await setup();
          if (outcome === "interrupted-other-team") {
            await page.evaluate(() => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
              workspaceTeamId: "another-team",
            }));
          }
          const result = await page.evaluate(async () => {
            const code = await publishTeamWorkspace({ silent: true, throwOnError: true })
              .then(() => "success", (error) => error.code);
            return { code, requests: window.testRequests, journal: await storageManager.getPendingWorkspaceSyncLedger(window.testTeam) };
          });
          expect(result.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
          expect(result.requests).toBe(0);
          expect(result.journal).toMatchObject({ reviewRequired: true, recoveryAttemptId: attempted.recoveryAttemptId });
        } else {
          const result = await page.evaluate(async () => ({
            code: await window.testPublish,
            journal: await storageManager.getPendingWorkspaceSyncLedger(window.testTeam),
          }));
          if (outcome === "success" || outcome === "auto-success") {
            expect(result.code).toBe("success");
            expect(result.journal).toBeNull();
          } else {
            expect(result.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
            expect(result.journal).toMatchObject({ reviewRequired: true, recoveryAttemptId: attempted.recoveryAttemptId });
            if (outcome.endsWith("concurrent-edit")) expect(result.journal.keys).toContain("savedScripts");
          }
        }
      } finally {
        await page.evaluate(() => window.restoreTestJournal?.());
        await page.evaluate((teamId) => storageManager.mutatePendingWorkspaceSyncLedger(teamId, () => null), team);
      }
    });
  }

  test("resolving a recovery hold does not rebase onto a changed team workspace", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    const instrumented = source.replace(anchor, `
      _cloudCaptureLocalReview = async (context) => ({
        source: {
          journalAvailable: true, originStatus: "recorded",
          seasonOrigin: { teamId: context.teamId, seasonId: null },
          pendingIntent: await storageManager.getPendingWorkspaceSyncLedger(context.teamId),
        },
        workspace: {}, drafts: {},
      });
      buildCloudBackupPayload = async () => ({ app: "BCOffense" });
      acquireCloudWorkspaceLease = async () => null;
      releaseCloudWorkspaceLease = () => {};
      fetchCanonicalWorkspace = async () => ({
        revision: "b".repeat(64), playerReleaseRevision: "release",
        seasonOrigin: { teamId: window.testTeam, seasonId: null },
      });
      workspaceRevisionRequest = async () => { window.testRequests++; };
      recordPublishActivity = () => {};
      updateCloudSyncModalStatus = () => {};
      ${anchor}
    `);
    const teamId = `ledger-resolve-${Date.now()}`;
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate((team) => {
      window.testTeam = team;
      window.testRequests = 0;
      window.getCurrentAuthUser = () => ({ teamId: team, role: "admin", username: "test-admin" });
      window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
      window.showChoice = async () => "option2";
      window.showConfirm = async (message) => { window.testConfirmation = message; return true; };
      window.showToast = () => {};
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: team, lastWorkspaceRevision: "a".repeat(64),
        workspaceSeasonOrigin: { teamId: team, seasonId: null },
      });
    }, teamId);
    await page.addScriptTag({ content: instrumented });
    try {
      await page.evaluate((team) => storageManager.mutatePendingWorkspaceSyncLedger(team, () => ({
        teamId: team, v: 2, baseRevision: "a".repeat(64), intentId: "c".repeat(32),
        recoveryAttemptId: "d".repeat(32), generation: 1, keys: ["playbook"], reviewRequired: true,
        seasonOrigin: { teamId: team, seasonId: null },
      })), teamId);
      const result = await page.evaluate(async () => {
        await reviewLocalSeasonWork();
        const resolved = await storageManager.getPendingWorkspaceSyncLedger(window.testTeam);
        const code = await publishTeamWorkspace({ silent: true, throwOnError: true })
          .then(() => "success", (error) => error.code);
        return { resolved, code, requests: window.testRequests, held: await storageManager.getPendingWorkspaceSyncLedger(window.testTeam), confirmation: window.testConfirmation };
      });
      expect(result.confirmation).toContain("held for review again");
      expect(result.resolved).toMatchObject({ v: 2, reviewRequired: false, baseRevision: "a".repeat(64) });
      expect(result.resolved.recoveryAttemptId).toBeUndefined();
      expect(result.code).toBe("BC_WORKSPACE_REVISION_REVIEW");
      expect(result.requests).toBe(0);
      expect(result.held).toMatchObject({ reviewRequired: true, baseRevision: "a".repeat(64) });
    } finally {
      await page.evaluate((team) => storageManager.mutatePendingWorkspaceSyncLedger(team, () => null), teamId);
    }
  });

  test("manual publish fails closed if the review journal cannot be read", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    const instrumented = source.replace(anchor, `
      window.testPushCount = 0;
      pushCloudBackupInternal = async () => { window.testPushCount++; };
      ${anchor}
    `);
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate(() => {
      window.getCurrentAuthUser = () => ({ teamId: "unreadable-team", role: "coach", username: "test-coach" });
      window.workspaceSync = { withTeamWorkspaceWriteLock: async (operation) => operation() };
      window.showToast = (message) => { window.testWarning = message; };
      storageManager.getPendingWorkspaceSyncLedger = async () => { throw new Error("read failed"); };
    });
    await page.addScriptTag({ content: instrumented });
    const result = await page.evaluate(async () => {
      const code = await publishTeamWorkspace({ silent: true, throwOnError: true })
        .then(() => "success", (error) => error.code);
      const returned = await publishTeamWorkspace({ silent: true });
      return { code, returned, warning: window.testWarning, pushes: window.testPushCount };
    });
    expect(result.code).toBe("BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE");
    expect(result.returned).toBeNull();
    expect(result.warning).toContain("Publishing is paused");
    expect(result.pushes).toBe(0);
  });

  test("a player handoff waits for a newer journal generation than the in-flight publish", async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8");
    const anchor = "  window.openCloudSyncModal = openCloudSyncModal;";
    expect(source).toContain(anchor);
    const instrumented = source.replace(anchor, `
      window.testPublishes = [];
      window.testCompletedPlayers = 0;
      window.completePlayerPublishJobs = () => { window.testCompletedPlayers += 1; };
      publishTeamWorkspace = (opts) => new Promise((resolve) => {
        window.testPublishes.push({ generation: opts.pendingWorkspaceSyncIntent.generation, resolve });
      });
      window.stopTestCloudSync = resetCloudAutoPushVolatileState;
      ${anchor}
    `);
    const teamId = `ledger-publish-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await page.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await page.addScriptTag({ url: "/js/storage.js" });
    await page.evaluate((team) => {
      window.getCurrentAuthUser = () => ({ teamId: team, role: "coach", username: "test-coach" });
      window.workspaceSync = {};
    }, teamId);
    await page.addScriptTag({ content: instrumented });
    try {
      await page.evaluate(() => {
        window.queueCloudAutoPush("playbook");
        window.firstTestPublish = window.flushCloudAutoPush();
      });
      await page.waitForFunction(() => window.testPublishes.length === 1);
      await page.evaluate(() => {
        window.testHandoff = window.requestImmediateTeamPublish("script", { awaitCompletion: true });
        window.testPublishes[0].resolve({ release: { revision: "first" } });
      });
      await page.waitForFunction(() => window.testPublishes.length === 2);
      const interim = await page.evaluate(async (team) => ({
        first: await window.firstTestPublish,
        generations: window.testPublishes.map((publish) => publish.generation),
        completed: window.testCompletedPlayers,
        pending: await storageManager.getPendingWorkspaceSyncLedger(team),
      }), teamId);
      expect(interim.first).toBe(true);
      expect(interim.generations[1]).toBeGreaterThan(interim.generations[0]);
      expect(interim.completed).toBe(0);
      expect(interim.pending.generation).toBe(interim.generations[1]);
      const final = await page.evaluate(async (team) => {
        window.testPublishes[1].resolve({ release: { revision: "second" } });
        return {
          handoff: await window.testHandoff,
          completed: window.testCompletedPlayers,
          pending: await storageManager.getPendingWorkspaceSyncLedger(team),
        };
      }, teamId);
      expect(final).toEqual({ handoff: true, completed: 1, pending: null });
    } finally {
      await page.evaluate(async (team) => {
        window.stopTestCloudSync();
        await storageManager.mutatePendingWorkspaceSyncLedger(team, () => null);
      }, teamId);
    }
  });
});
