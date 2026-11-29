const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

async function acquireWorkspaceLease(page) {
  await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.startWorkspaceTabLease()
    .then(() => "ready", (error) => {
      if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
      throw error;
    }))).toBe("ready");
}

test.describe("guarded workspace recovery", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Recovery tests require the isolated local server.");

  test.beforeEach(async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await page.evaluate(async () => {
      const currentUser = getCurrentAuthUser();
      getCurrentAuthUser = () => ({ ...currentUser, teamId: "test-team" });
      const local = [{ id: "local", mediaId: "play:local", play: "Local play" }];
      if (!await storageManager.setPlaybook(local)) throw new Error("Fixture save failed.");
      plays = local;
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Local team");
      const backup = await storageManager.getAllData({ requireReliableRead: true });
      backup[STORAGE_KEYS.PLAYBOOK] = JSON.stringify([{ id: "cloud", mediaId: "play:cloud", play: "Cloud play" }]);
      backup[STORAGE_KEYS.TEAM_NAME] = JSON.stringify("Cloud team");
      window.stagedRestore.open({ backup });
    });
    await expect(page.locator("#stagedRestoreOverlay")).toBeVisible();
  });

  for (const change of ["playbook", "team name"]) {
    test(`recovery holds a competing ${change} change after its snapshot`, async ({ page }) => {
      const sibling = await page.context().newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.addScriptTag({ url: "/js/utils.js" });
        await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await sibling.addScriptTag({ url: "/js/storage.js" });
        await page.evaluate(() => {
          const original = window._idbSetPlaybookIfUnchanged;
          window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
            window.resumeRestore = () => original(...args).then(resolve, reject);
          });
          window.restoreResult = window.confirmStagedRestore();
        });
        await page.waitForFunction(() => typeof window.resumeRestore === "function");
        await page.evaluate(() => window.closeStagedRestoreModal());
        await expect(page.locator("#stagedRestoreOverlay")).toBeVisible();
        if (change === "playbook") {
          expect(await sibling.evaluate(() => storageManager.setPlaybook([{ id: "other", play: "Other tab" }]))).toBe(true);
        } else {
          expect(await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.TEAM_NAME, "Other team name"))).toBe(true);
        }
        const result = await page.evaluate(async () => {
          window.resumeRestore();
          return {
            restored: await window.restoreResult,
            playbook: await storageManager.getPlaybook(),
            team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
            snapshots: await window.stagedRestore.listSnapshots(),
          };
        });
        expect(result.restored).toBe(false);
        expect(result.snapshots.length).toBeGreaterThan(0);
        if (change === "playbook") {
          expect(result.playbook[0].play).toBe("Other tab");
          expect(result.team).toBe("Local team");
          await expect(page.locator(".staged-restore-error")).toContainText("No workspace fields were restored");
        } else {
          expect(result.playbook[0].play).toBe("Cloud play");
          expect(result.team).toBe("Other team name");
          await expect(page.locator(".staged-restore-error")).toContainText("playbook was restored, but other workspace fields were not");
        }
      } finally {
        await sibling.close();
      }
    });
  }

  test("recovery and undo restore the reviewed workspaces", async ({ page }) => {
    expect(await page.evaluate(() => window.confirmStagedRestore())).toBe(true);
    expect(await page.evaluate(async () => ({
      play: (await storageManager.getPlaybook())[0].play,
      team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
    }))).toEqual({ play: "Cloud play", team: "Cloud team" });
    expect(await page.evaluate(() => window.rollbackStagedRestore())).toBe(true);
    expect(await page.evaluate(async () => ({
      play: (await storageManager.getPlaybook())[0].play,
      team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
    }))).toEqual({ play: "Local play", team: "Local team" });
  });

  for (const mode of ["recovery", "undo"]) {
    test(`${mode} refuses to replace work after a blocked save`, async ({ page }) => {
      if (mode === "undo") expect(await page.evaluate(() => window.confirmStagedRestore())).toBe(true);
      await acquireWorkspaceLease(page);
      const result = await page.evaluate(async (mode) => {
        const conflict = await workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
          try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "Unsaved change"); }
          catch (error) { if (error.code !== "BC_TAB_LOCK_BUSY") throw error; }
        }).then(() => "unexpected", (error) => error.code);
        const restored = mode === "undo" ? await window.rollbackStagedRestore() : await window.confirmStagedRestore();
        return { conflict, restored, play: (await storageManager.getPlaybook())[0].play,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
      }, mode);
      expect(result).toEqual({ conflict: "BC_TAB_WRITE_CONFLICT", restored: false,
        play: mode === "undo" ? "Cloud play" : "Local play",
        team: mode === "undo" ? "Cloud team" : "Local team" });
      await expect(page.locator(".staged-restore-error")).toContainText("save was blocked");
    });
  }

  test("automatic recovery refuses to replace work after a blocked save", async ({ page }) => {
    await acquireWorkspaceLease(page);
    const result = await page.evaluate(async () => {
      const backup = await storageManager.getAllData({ requireReliableRead: true });
      backup.playbook = JSON.stringify([{ id: "remote", play: "Remote play" }]);
      backup.teamName = JSON.stringify("Remote team");
      await workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "Unsaved change"); }
        catch (error) { if (error.code !== "BC_TAB_LOCK_BUSY") throw error; }
      }).catch((error) => { if (error.code !== "BC_TAB_WRITE_CONFLICT") throw error; });
      const error = await window.applyCloudBackupImmediately({ backup }, {
        auto: true, confirm: false, reload: false, notify: false,
      }).then(() => "unexpected", (failure) => failure.code);
      return { error, play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    });
    expect(result).toEqual({ error: "BC_TAB_WRITE_CONFLICT", play: "Local play", team: "Local team" });
  });

  for (const mode of ["recovery", "undo"]) {
    test(`${mode} holds the protected gate and reports loss during its playbook write`, async ({ page, context }) => {
      if (mode === "undo") expect(await page.evaluate(() => window.confirmStagedRestore())).toBe(true);
      await page.evaluate(async (mode) => {
        await workspaceTabCoordinator.startWorkspaceTabLease();
        window.lost = false;
        document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeRestore = () => original(...args).then(resolve, reject);
        });
        window.restoreResult = mode === "undo" ? window.rollbackStagedRestore() : window.confirmStagedRestore();
      }, mode);
      await page.waitForFunction(() => typeof window.resumeRestore === "function");
      expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
        .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
      const sibling = await context.newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
        await page.waitForFunction(() => window.lost);
        const result = await page.evaluate(async () => {
          window.resumeRestore();
          return { restored: await window.restoreResult,
            playbook: await storageManager.getPlaybook(),
            team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
            snapshots: await window.stagedRestore.listSnapshots() };
        });
        expect(result.restored).toBe(false);
        expect(result.playbook[0].play).toBe(mode === "undo" ? "Local play" : "Cloud play");
        expect(result.team).toBe(mode === "undo" ? "Cloud team" : "Local team");
        expect(result.snapshots.length).toBeGreaterThan(0);
        await expect(page.locator(".staged-restore-error")).toContainText("may have changed part");
        await expect(page.locator(".staged-restore-result")).toContainText("needs review");
        await expect(page.locator('[data-action="confirmStagedRestore"]')).toHaveCount(0);
        await expect(page.locator('[data-action="rollbackStagedRestore"]')).toHaveCount(0);
        expect(await page.evaluate(() => window.rollbackStagedRestore())).toBe(false);
      } finally { await sibling.close(); }
    });
  }

  test("automatic recovery reports uncertainty after lock loss during an unguarded playbook write", async ({ page, context }) => {
    await page.evaluate(async () => {
      await workspaceTabCoordinator.startWorkspaceTabLease();
      window.lost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      const backup = await storageManager.getAllData({ requireReliableRead: true });
      backup.playbook = JSON.stringify([{ id: "remote", play: "Remote play" }]);
      backup.teamName = JSON.stringify("Remote team");
      const original = window._idbSetPlaybook;
      window._idbSetPlaybook = (...args) => new Promise((resolve, reject) => {
        window.resumeAutomaticRestore = () => original(...args).then(resolve, reject);
      });
      window.automaticResult = window.applyCloudBackupImmediately({ backup }, {
        auto: true, confirm: false, reload: false, notify: false,
      }).then(() => "unexpected success", (error) => error.message);
    });
    await page.waitForFunction(() => typeof window.resumeAutomaticRestore === "function");
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
      const result = await page.evaluate(async () => {
        window.resumeAutomaticRestore();
        return { error: await window.automaticResult, playbook: await storageManager.getPlaybook(),
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, "") };
      });
      expect(result.error).toContain("may have changed part");
      expect(result.playbook[0].play).toBe("Remote play");
      expect(result.team).toBe("Remote team");
    } finally { await sibling.close(); }
  });

  test("staged recovery holds the team update lock while it writes", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await page.evaluate(() => {
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeRestore = () => original(...args).then(resolve, reject);
        });
        window.restoreResult = window.confirmStagedRestore();
      });
      await page.waitForFunction(() => typeof window.resumeRestore === "function");
      const canPublish = () => sibling.evaluate(() =>
        navigator.locks.request("bcoffense-team-workspace-write-v1", { ifAvailable: true }, (lock) => Boolean(lock)));
      expect(await canPublish()).toBe(false);
      expect(await page.evaluate(async () => { window.resumeRestore(); return window.restoreResult; })).toBe(true);
      expect(await canPublish()).toBe(true);
    } finally {
      await sibling.close();
    }
  });

  test("undo cannot overwrite a playbook saved after its safety snapshot", async ({ page }) => {
    expect(await page.evaluate(() => window.confirmStagedRestore())).toBe(true);
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(() => {
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeUndo = () => original(...args).then(resolve, reject);
        });
        window.undoResult = window.rollbackStagedRestore();
      });
      await page.waitForFunction(() => typeof window.resumeUndo === "function");
      await sibling.evaluate(() => storageManager.setPlaybook([{ id: "new", play: "Later play" }]));
      expect(await page.evaluate(async () => { window.resumeUndo(); return window.undoResult; })).toBe(false);
      expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Later play");
      expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.TEAM_NAME, ""))).toBe("Cloud team");
      await expect(page.locator(".staged-restore-error")).toContainText("No workspace fields were restored");
      expect(await page.evaluate(async () => (await window.stagedRestore.listSnapshots()).some((snapshot) => snapshot.purpose === "before-undo"))).toBe(true);
    } finally {
      await sibling.close();
    }
  });

  test("a session change during recovery reports the partial write", async ({ page }) => {
    await page.evaluate(() => {
      const original = window._idbSetPlaybookIfUnchanged;
      window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
        window.resumeRestore = () => original(...args).then(resolve, reject);
      });
      window.restoreResult = window.confirmStagedRestore();
    });
    await page.waitForFunction(() => typeof window.resumeRestore === "function");
    const result = await page.evaluate(async () => {
      const user = getCurrentAuthUser();
      getCurrentAuthUser = () => ({ ...user, username: "different-coach", d1UserId: "different-coach" });
      window.resumeRestore();
      return {
        restored: await window.restoreResult,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
      };
    });
    expect(result).toEqual({ restored: false, play: "Cloud play", team: "Local team" });
    await expect(page.locator(".staged-restore-error")).toContainText("playbook was restored, but other workspace fields were not");
  });

  test("a failure after restore is not presented as an unmodified workspace", async ({ page }) => {
    await page.evaluate(() => {
      reloadAppFromStorage = async () => { throw new Error("Reload unavailable"); };
    });
    expect(await page.evaluate(() => window.confirmStagedRestore())).toBe(false);
    await expect(page.locator(".staged-restore-error")).toContainText("workspace was restored on this device");
    expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Cloud play");
  });

  test("a session change while opening the release cache does not clear the new session's playbook", async ({ page }) => {
    await page.evaluate(() => {
      const original = window._openPlayerReleaseDB;
      window.openReleaseDbForTest = original;
      window._openPlayerReleaseDB = () => new Promise((resolve, reject) => {
        window.resumeReleaseClear = () => original().then(resolve, reject);
      });
      window.restoreResult = window.confirmStagedRestore();
    });
    await page.waitForFunction(() => typeof window.resumeReleaseClear === "function");
    const result = await page.evaluate(async () => {
      const user = getCurrentAuthUser();
      getCurrentAuthUser = () => ({ ...user, username: "different-coach", d1UserId: "different-coach" });
      const db = await window.openReleaseDbForTest();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(_PLAYER_RELEASE_STORE, "readwrite");
        tx.objectStore(_PLAYER_RELEASE_STORE).put({ playbook: [{ play: "New session" }] }, "new-session");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      window.resumeReleaseClear();
      const restored = await window.restoreResult;
      const record = await new Promise((resolve, reject) => {
        const request = db.transaction(_PLAYER_RELEASE_STORE, "readonly")
          .objectStore(_PLAYER_RELEASE_STORE).get("new-session");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return { restored, record };
    });
    expect(result.restored).toBe(false);
    expect(result.record.playbook[0].play).toBe("New session");
    await expect(page.locator(".staged-restore-error")).toContainText("workspace may be partially restored");
  });

  test("recovery and undo handle an initially missing playbook", async ({ page }) => {
    await page.evaluate(async () => {
      window.closeStagedRestoreModal();
      await _idbClearPlaybook();
      plays = [];
      const backup = await storageManager.getAllData({ requireReliableRead: true });
      backup[STORAGE_KEYS.PLAYBOOK] = JSON.stringify([{ id: "cloud", mediaId: "play:cloud", play: "Cloud play" }]);
      window.stagedRestore.open({ backup });
    });
    await expect(page.locator("#stagedRestoreOverlay")).toBeVisible();
    expect(await page.evaluate(() => window.confirmStagedRestore())).toBe(true);
    expect(await page.evaluate(() => window.rollbackStagedRestore())).toBe(true);
    expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([]);
  });
});
