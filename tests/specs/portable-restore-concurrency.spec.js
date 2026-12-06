const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

test.describe("portable backup import", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Backup imports require the isolated local server.");

  test.beforeEach(async ({ page }) => {
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(async () => {
      const currentUser = getCurrentAuthUser();
      window.getCurrentAuthUser = () => ({ ...currentUser, teamId: "test-team" });
      const local = [{ id: "local", play: "Local play" }];
      if (!await storageManager.setPlaybook(local)) throw new Error("Fixture save failed.");
      plays = local;
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Local team");
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "test-team",
        workspaceSeasonOrigin: { teamId: "test-team", seasonId: "current-season" },
        lastWorkspaceRevision: "current-revision",
        pendingWorkspaceSyncByTeam: { "test-team": { marker: "preserve" } },
      });
      showConfirm = (message) => new Promise((resolve) => {
        window.confirmMessage = message;
        window.confirmImport = resolve;
      });
      showModal = async (message) => { window.importMessage = message; };
      reloadAppFromStorage = async () => {};
      const backup = {
        version: 3,
        playbook: JSON.stringify([{ id: "backup", play: "Backup play" }]),
        teamName: JSON.stringify("Backup team"),
        cloudSyncSettings: JSON.stringify({
          workspaceTeamId: "other-team",
          workspaceSeasonOrigin: { teamId: "other-team", seasonId: "old-season" },
          lastWorkspaceRevision: "old-revision",
        }),
      };
      window.testBackup = backup;
    });
    await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.startWorkspaceTabLease()
      .then(() => "ready", (error) => {
        if (error.code === "BC_TAB_WRITES_PENDING") return "pending";
        throw error;
      }))).toBe("ready");
    await page.evaluate(() => {
      const file = new File([JSON.stringify(window.testBackup)], "backup.json", { type: "application/json" });
      window.importPromise = importCompleteBackup({ target: { files: [file], value: "backup.json" } });
    });
    await page.waitForFunction(() => typeof window.confirmImport === "function");
  });

  test("backup confirmation holds the protected-operation gate", async ({ page }) => {
    expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => {})
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_WRITES_PENDING");
    await page.evaluate(async () => { window.confirmImport(false); await window.importPromise; });
    expect(await page.evaluate(() => workspaceTabCoordinator.withSingleWorkspaceTab(() => true))).toBe(true);
  });

  test("backup import cannot start while a protected operation holds the gate", async ({ page }) => {
    await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      window.protectedTask = workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.releaseProtected = resolve; });
      });
    });
    await page.waitForFunction(() => window.protectedStarted);
    const result = await page.evaluate(async () => {
      const file = new File([JSON.stringify({ version: 3, teamName: JSON.stringify("Other") })], "backup.json");
      await importCompleteBackup({ target: { files: [file], value: "backup.json" } });
      return { message: window.importMessage, team: storageManager.get(STORAGE_KEYS.TEAM_NAME, "") };
    });
    expect(result.message).toMatch(/Backup import stopped/);
    expect(result.team).toBe("Local team");
    await page.evaluate(async () => { window.releaseProtected(); await window.protectedTask; });
  });

  test("backup import refuses to replace work after a blocked save", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      const conflict = await workspaceTabCoordinator.withSingleWorkspaceTab(async () => {
        try { storageManager.set(STORAGE_KEYS.TEAM_NAME, "Unsaved change"); }
        catch (error) { if (error.code !== "BC_TAB_LOCK_BUSY") throw error; }
      }).then(() => "unexpected", (error) => error.code);
      const file = new File([JSON.stringify({ version: 3, teamName: JSON.stringify("Other") })], "backup.json");
      await importCompleteBackup({ target: { files: [file], value: "backup.json" } });
      return { conflict, message: window.importMessage, team: storageManager.get(STORAGE_KEYS.TEAM_NAME) };
    });
    expect(result.conflict).toBe("BC_TAB_WRITE_CONFLICT");
    expect(result.message).toContain("save was blocked");
    expect(result.team).toBe("Local team");
  });

  test("backup import stops after observed lease loss during confirmation", async ({ page, context }) => {
    await page.evaluate(() => {
      window.lost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
    });
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
      const result = await page.evaluate(async () => {
        window.confirmImport(true);
        await window.importPromise;
        return { message: window.importMessage, saved: await storageManager.getPlaybook(),
          settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}) };
      });
      expect(result.message).toMatch(/Backup import stopped/);
      expect(result.saved[0].play).toBe("Local play");
      expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
    } finally { await sibling.close(); }
  });

  test("backup import reports a possible partial restore after lease loss during a write", async ({ page, context }) => {
    await page.evaluate(() => {
      window.lost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.lost = true; });
      const original = window._idbSetPlaybookIfUnchanged;
      window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
        window.resumeImport = () => original(...args).then(resolve, reject);
      });
      window.confirmImport(true);
    });
    await page.waitForFunction(() => typeof window.resumeImport === "function");
    const sibling = await context.newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => navigator.locks.request("bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {}));
      await page.waitForFunction(() => window.lost);
      const result = await page.evaluate(async () => {
        window.resumeImport();
        await window.importPromise;
        return { message: window.importMessage, saved: await storageManager.getPlaybook(),
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""), snapshots: await window.stagedRestore.listSnapshots() };
      });
      expect(result.message).toContain("may have changed part");
      expect(result.saved[0].play).toBe("Backup play");
      expect(result.team).toBe("Local team");
      expect(result.snapshots.length).toBeGreaterThan(0);
    } finally { await sibling.close(); }
  });

  for (const change of ["playbook", "team name", "open playbook", "session", "sync settings"]) {
    test(`holds a change to the ${change} during confirmation`, async ({ page }) => {
      const sibling = await page.context().newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.addScriptTag({ url: "/js/utils.js" });
        await sibling.addScriptTag({ url: "/js/lz-string.min.js" });
        await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await sibling.addScriptTag({ url: "/js/storage.js" });
        if (change === "playbook") {
          expect(await sibling.evaluate(() => storageManager.setPlaybook([{ id: "other", play: "Other play" }]))).toBe(true);
        } else if (change === "team name") {
          expect(await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.TEAM_NAME, "Other team"))).toBe(true);
        } else if (change === "open playbook") {
          await page.evaluate(() => { plays[0].play = "Unsaved play"; });
        } else if (change === "session") {
          await page.evaluate(() => {
            const user = getCurrentAuthUser();
            getCurrentAuthUser = () => ({ ...user, username: "different-admin", d1UserId: "different-admin" });
          });
        } else {
          await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, { workspaceTeamId: "other-team" }));
        }
        const result = await page.evaluate(async () => {
          window.confirmImport(true);
          await window.importPromise;
          return {
            message: window.importMessage,
            saved: await storageManager.getPlaybook(),
            team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
            open: plays[0].play,
            settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
          };
        });
        expect(result.message).toMatch(/Backup import stopped/);
        expect(result.saved[0].play).toBe(change === "playbook" ? "Other play" : "Local play");
        expect(result.team).toBe(change === "team name" ? "Other team" : "Local team");
        expect(result.open).toBe(change === "open playbook" ? "Unsaved play" : "Local play");
        if (change !== "sync settings") {
          expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
        }
      } finally {
        await sibling.close();
      }
    });
  }

  for (const kind of ["script", "wristband", "playbook cleanup"]) {
    test(`holds the import when ${kind} becomes unsaved during confirmation`, async ({ page }) => {
      const result = await page.evaluate(async (kind) => {
        if (kind === "script") scriptDirty = true;
        if (kind === "wristband") wristbandDirty = true;
        if (kind === "playbook cleanup") window.hasUnsavedPlaybookCleanup = () => true;
        window.confirmImport(true);
        await window.importPromise;
        return {
          message: window.importMessage,
          play: (await storageManager.getPlaybook())[0].play,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
          settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
        };
      }, kind);
      expect(result.message).toContain("Save or finish the unsaved");
      expect(result.play).toBe("Local play");
      expect(result.team).toBe("Local team");
      expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
      expect(result.settings.lastWorkspaceRevision).toBe("current-revision");
    });
  }

  for (const editor of ["play editor", "scouting play"]) {
    test(`holds the import when a ${editor} opens during confirmation`, async ({ page }) => {
      const result = await page.evaluate(async (editor) => {
        if (editor === "play editor") {
          addNewPlay();
          document.getElementById("pe-play").value = "Unsaved editor call";
        } else {
          tendenciesOpponents = [{ name: "Opponent", plays: [] }];
          tendenciesCurrentOpponent = 0;
          startNewPlay();
          tendenciesCurrentPlay.notes = "Unsaved scouting note";
        }
        window.confirmImport(true);
        await window.importPromise;
        return {
          message: window.importMessage,
          play: (await storageManager.getPlaybook())[0].play,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
          settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
          editorValue: editor === "play editor"
            ? document.getElementById("pe-play").value : tendenciesCurrentPlay.notes,
        };
      }, editor);
      expect(result.message).toContain("Save or close the open play editor or scouting play");
      expect(result.play).toBe("Local play");
      expect(result.team).toBe("Local team");
      expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
      expect(result.editorValue).toBe(editor === "play editor" ? "Unsaved editor call" : "Unsaved scouting note");
    });
  }

  test("holds an already-unsaved script before opening the import confirmation", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      scriptDirty = true;
      window.importMessage = "";
      window.confirmMessage = "";
      const backup = new File([JSON.stringify({ version: 3, playbook: "[]" })], "backup.json", { type: "application/json" });
      await importCompleteBackup({ target: { files: [backup], value: "backup.json" } });
      return {
        message: window.importMessage,
        confirmation: window.confirmMessage,
        play: (await storageManager.getPlaybook())[0].play,
      };
    });
    expect(result.message).toContain("Save or finish the unsaved");
    expect(result.confirmation).toBe("");
    expect(result.play).toBe("Local play");
  });

  test("reports a partial restore if the script becomes unsaved during the playbook write", async ({ page }) => {
    await page.evaluate(() => {
      const original = window._idbSetPlaybookIfUnchanged;
      window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
        window.resumeImport = () => original(...args).then(resolve, reject);
      });
      window.confirmImport(true);
    });
    await page.waitForFunction(() => typeof window.resumeImport === "function");
    const result = await page.evaluate(async () => {
      scriptDirty = true;
      window.resumeImport();
      await window.importPromise;
      return {
        message: window.importMessage,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
        snapshots: await window.stagedRestore.listSnapshots(),
      };
    });
    expect(result.message).toContain("Save or finish the unsaved");
    expect(result.message).toContain("playbook was restored, but other workspace fields were not");
    expect(result.message).toContain("snapshot is available in Recovery Tools");
    expect(JSON.parse(result.snapshots[0].workspace.playbook)[0].play).toBe("Local play");
    expect(result.play).toBe("Backup play");
    expect(result.team).toBe("Local team");
  });

  test("holds a competing playbook write after confirmation", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/lz-string.min.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(() => {
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeImport = () => original(...args).then(resolve, reject);
        });
        window.confirmImport(true);
      });
      await page.waitForFunction(() => typeof window.resumeImport === "function");
      expect(await sibling.evaluate(() => storageManager.setPlaybook([{ id: "other", play: "Other play" }]))).toBe(true);
      const result = await page.evaluate(async () => {
        window.resumeImport();
        await window.importPromise;
        return {
          message: window.importMessage,
          play: (await storageManager.getPlaybook())[0].play,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
          settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
        };
      });
      expect(result.message).toContain("No workspace fields were restored");
      expect(result.play).toBe("Other play");
      expect(result.team).toBe("Local team");
      expect(result.settings.workspaceSeasonOrigin).toBeNull();
      expect(result.settings.lastWorkspaceRevision).toBe("");
      expect(result.message).toContain("season and revision identity may have changed");
    } finally {
      await sibling.close();
    }
  });

  test("reports a partial restore if another field changes during the playbook write", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/lz-string.min.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(() => {
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeImport = () => original(...args).then(resolve, reject);
        });
        window.confirmImport(true);
      });
      await page.waitForFunction(() => typeof window.resumeImport === "function");
      await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.TEAM_NAME, "Other team"));
      const result = await page.evaluate(async () => {
        window.resumeImport();
        await window.importPromise;
        return {
          message: window.importMessage,
          play: (await storageManager.getPlaybook())[0].play,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
        };
      });
      expect(result.message).toContain("playbook was restored, but other workspace fields were not");
      expect(result.play).toBe("Backup play");
      expect(result.team).toBe("Other team");
    } finally {
      await sibling.close();
    }
  });

  test("stops if sync identity changes during the playbook write", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/lz-string.min.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(() => {
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeImport = () => original(...args).then(resolve, reject);
        });
        window.confirmImport(true);
      });
      await page.waitForFunction(() => typeof window.resumeImport === "function");
      await sibling.evaluate(() => storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: "test-team",
        workspaceSeasonOrigin: { teamId: "test-team", seasonId: "other-season" },
        lastWorkspaceRevision: "other-revision",
      }));
      const result = await page.evaluate(async () => {
        window.resumeImport();
        await window.importPromise;
        return {
          message: window.importMessage,
          play: (await storageManager.getPlaybook())[0].play,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
          settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
        };
      });
      expect(result.message).toContain("cloud sync settings changed");
      expect(result.message).toContain("playbook was restored, but other workspace fields were not");
      expect(result.play).toBe("Backup play");
      expect(result.team).toBe("Local team");
      expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("other-season");
    } finally {
      await sibling.close();
    }
  });

  test("imports an unchanged workspace after confirmation", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(true);
      await window.importPromise;
      return {
        message: window.importMessage,
        confirmation: window.confirmMessage,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
        settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
      };
    });
    expect(result.message).toContain("Backup restored successfully");
    expect(result.play).toBe("Backup play");
    expect(result.team).toBe("Backup team");
    expect(result.confirmation).toContain("season and cloud sync identity cannot be verified");
    expect(result.confirmation).toContain("cannot detect unsaved work in other tabs");
    expect(result.settings.workspaceTeamId).toBe("test-team");
    expect(result.settings.workspaceSeasonOrigin).toBeNull();
    expect(result.settings.lastWorkspaceRevision).toBe("");
    expect(result.settings.pendingWorkspaceSyncByTeam["test-team"].marker).toBe("preserve");
  });

  test("keeps a recoverable team snapshot before importing", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(true);
      await window.importPromise;
      const snapshots = await window.stagedRestore.listSnapshots();
      const snapshot = snapshots.find((item) => item.purpose === "before-portable-import");
      await window.openStagedRestoreHistory();
      const undone = await window.rollbackStagedRestore();
      return {
        confirmation: window.confirmMessage,
        message: window.importMessage,
        snapshot,
        undone,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
      };
    });
    expect(result.confirmation).toContain("excludes diagrams, drafts, queues, and device settings");
    expect(result.message).toContain("local team-workspace snapshot");
    expect(result.snapshot.scope).toBe("team:test-team");
    expect(JSON.parse(result.snapshot.workspace.playbook)[0].play).toBe("Local play");
    expect(JSON.parse(result.snapshot.workspace.teamName)).toBe("Local team");
    expect(result.snapshot.workspace).not.toHaveProperty("cloudSyncSettings");
    expect(result.undone).toBe(true);
    expect(result.play).toBe("Local play");
    expect(result.team).toBe("Local team");
  });

  test("undo restores only imported fields and removes a previously absent field", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      storageManager.remove(STORAGE_KEYS.TEAM_NAME);
      showConfirm = async () => true;
      const backup = new File([JSON.stringify({
        version: 3, teamName: JSON.stringify("Imported team"),
      })], "backup.json", { type: "application/json" });
      await importCompleteBackup({ target: { files: [backup], value: "backup.json" } });
      const snapshot = (await window.stagedRestore.listSnapshots())[0];
      await storageManager.setPlaybook([{ id: "later", play: "Later play" }]);
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [{ name: "Later roster" }]);
      let playbookWrites = 0;
      const original = window._idbSetPlaybookIfUnchanged;
      window._idbSetPlaybookIfUnchanged = (...args) => {
        playbookWrites++;
        return original(...args);
      };
      await window.openStagedRestoreHistory();
      const text = document.getElementById("stagedRestoreOverlay").textContent;
      const undone = await window.rollbackStagedRestore();
      return {
        snapshot, text, undone, playbookWrites,
        team: localStorage.getItem(STORAGE_KEYS.TEAM_NAME),
        play: (await storageManager.getPlaybook())[0].play,
        roster: storageManager.get(STORAGE_KEYS.TEAM_ROSTER, []),
      };
    });
    expect(result.snapshot.restoreKeys).toEqual(["teamName"]);
    expect(result.text).toContain("only the team fields included in that backup");
    expect(result.text).toContain("overwriting any later changes");
    expect(result.undone).toBe(true);
    expect(result.team).toBeNull();
    expect(result.play).toBe("Later play");
    expect(result.roster[0].name).toBe("Later roster");
    expect(result.playbookWrites).toBe(0);
  });

  test("does not undo team fields for an image-only import snapshot", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      const snapshot = await window.stagedRestore.savePortableImportSnapshot({
        version: 3, playImages: { diagram: "data:image/png;base64,AA==" },
      }, {}, () => {});
      await window.openStagedRestoreHistory();
      const overlay = document.getElementById("stagedRestoreOverlay");
      const button = overlay.querySelector('[data-action="rollbackStagedRestore"]');
      const undone = await window.rollbackStagedRestore();
      return {
        snapshot, text: overlay.textContent, disabled: button.disabled, undone,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
      };
    });
    expect(result.snapshot.restoreKeys).toEqual([]);
    expect(result.text).toContain("Imported diagrams are kept");
    expect(result.disabled).toBe(true);
    expect(result.undone).toBe(false);
    expect(result.play).toBe("Local play");
    expect(result.team).toBe("Local team");
  });

  test("rejects a device-only key in a scoped rollback before changing data", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      const backup = await storageManager.getAllData({ requireReliableRead: true });
      let error = "";
      try {
        await window.applyCloudBackupImmediately({ backup }, {
          localRollback: true,
          restoreOnlyKeys: [STORAGE_KEYS.AUTH_SESSION],
          expectedLocalWorkspace: backup,
          assertRestoreContext: () => {},
        });
      } catch (caught) {
        error = caught.message;
      }
      return {
        error, settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
        play: (await storageManager.getPlaybook())[0].play,
      };
    });
    expect(result.error).toContain("recovery field selection is invalid");
    expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
    expect(result.play).toBe("Local play");
  });

  test("stops before changing identity if recovery storage is unavailable", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, ...args) => {
        if (name === "bcoffense-staged-restore") throw new Error("Recovery storage unavailable");
        return open(name, ...args);
      };
      window.confirmImport(true);
      await window.importPromise;
      return {
        message: window.importMessage,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
        settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
      };
    });
    expect(result.message).toContain("Recovery storage unavailable");
    expect(result.play).toBe("Local play");
    expect(result.team).toBe("Local team");
    expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
    expect(result.settings.lastWorkspaceRevision).toBe("current-revision");
  });

  test("stops before importing without a verified team session", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      const current = getCurrentAuthUser();
      window.getCurrentAuthUser = () => ({ ...current, teamId: "" });
      showConfirm = async () => true;
      const backup = new File([JSON.stringify({ version: 3, playbook: "[]" })], "backup.json", { type: "application/json" });
      await importCompleteBackup({ target: { files: [backup], value: "backup.json" } });
      return {
        message: window.importMessage,
        play: (await storageManager.getPlaybook())[0].play,
        settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
      };
    });
    expect(result.message).toContain("stable team session is required");
    expect(result.play).toBe("Local play");
    expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
  });

  test("keeps the snapshot but stops if the workspace changes while saving it", async ({ page }) => {
    await page.evaluate(() => {
      const getAllData = storageManager.getAllData.bind(storageManager);
      let captures = 0;
      storageManager.getAllData = async (...args) => {
        const result = await getAllData(...args);
        if (++captures === 1) {
          await new Promise((resolve) => { window.resumeSnapshot = resolve; });
        }
        return result;
      };
      window.confirmImport(true);
    });
    await page.waitForFunction(() => typeof window.resumeSnapshot === "function");
    const result = await page.evaluate(async () => {
      // Isolate a data change so this case reaches the snapshot comparison.
      // The separate sync-settings case exercises an earlier identity check.
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Changed during snapshot", { skipCloudAutoPush: true });
      window.resumeSnapshot();
      await window.importPromise;
      return {
        message: window.importMessage,
        snapshots: await window.stagedRestore.listSnapshots(),
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
        settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
      };
    });
    expect(result.message).toContain("changed while saving the recovery snapshot");
    expect(result.snapshots.some((item) => item.purpose === "before-portable-import")).toBe(true);
    expect(result.play).toBe("Local play");
    expect(result.team).toBe("Changed during snapshot");
    expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
  });

  test("does not compact unrelated device data during guarded import", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      const before = await sibling.evaluate(() => {
        const draft = JSON.stringify({ timestamp: 1, play: { notes: "Local scouting work" } });
        const roster = JSON.stringify([{ id: "local-player", name: "Local player" }]);
        localStorage.setItem("tendenciesDraft", draft);
        localStorage.setItem("teamRoster", roster);
        return { draft, roster };
      });
      const result = await page.evaluate(async () => {
        window.confirmImport(true);
        await window.importPromise;
        return {
          message: window.importMessage,
          draft: localStorage.getItem(STORAGE_KEYS.TENDENCIES_DRAFT),
          roster: localStorage.getItem(STORAGE_KEYS.TEAM_ROSTER),
        };
      });
      expect(result.message).toContain("Backup restored successfully");
      expect(result.draft).toBe(before.draft);
      expect(result.roster).toBe(before.roster);
    } finally {
      await sibling.close();
    }
  });

  test("preserves device-specific records from an older backup and tells the user", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
      const local = {
        authSession: { username: "current-user" },
        diagramUploadQueue: [{ id: "local-diagram" }],
        clipUploadQueue: [{ id: "local-clip" }],
        scriptDraft: { savedAt: new Date().toISOString(), script: [{ play: "Local work" }] },
        playerDeviceOwner: { username: "current-player" },
        playerQuizDraft: { answer: "local" },
      };
      for (const [key, value] of Object.entries(local)) {
        localStorage.setItem(key, JSON.stringify(value));
      }
      const backup = {
        version: 3,
        playbook: JSON.stringify([{ id: "backup", play: "Backup play" }]),
        teamName: JSON.stringify("Backup team"),
        authSession: JSON.stringify({ username: "old-user" }),
        diagramUploadQueue: JSON.stringify([{ id: "old-diagram" }]),
        clipUploadQueue: JSON.stringify([{ id: "old-clip" }]),
        scriptDraft: JSON.stringify({ script: [{ play: "Old work" }] }),
        playerDeviceOwner: JSON.stringify({ username: "old-player" }),
        playerQuizDraft: JSON.stringify({ answer: "old" }),
      };
      const original = JSON.stringify(backup);
      const file = new File([original], "old-backup.json", { type: "application/json" });
      showConfirm = async (message) => { window.confirmMessage = message; return true; };
      window.importMessage = "";
      await importCompleteBackup({ target: { files: [file], value: "old-backup.json" } });
      return {
        confirmation: window.confirmMessage,
        message: window.importMessage,
        records: Object.fromEntries(Object.keys(local).map((key) => [key, localStorage.getItem(key)])),
        expected: Object.fromEntries(Object.entries(local).map(([key, value]) => [key, JSON.stringify(value)])),
        originalIntact: (await file.text()) === original,
        savedPlaybook: await storageManager.getPlaybook(),
      };
    });
    expect(result.message).toContain("Backup restored successfully");
    for (const key of Object.keys(result.expected)) expect(result.confirmation).toContain(key);
    expect(result.confirmation).toContain("will not be imported");
    expect(result.confirmation).toContain("Keep the original backup file");
    expect(result.message).toContain("Device-specific fields not imported");
    expect(result.records).toEqual(result.expected);
    expect(result.originalIntact).toBe(true);
    expect(result.savedPlaybook[0].play).toBe("Backup play");
  });

  test("canceling an older backup import leaves device and workspace data unchanged", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      const localQueue = JSON.stringify([{ id: "local-clip" }]);
      localStorage.setItem(STORAGE_KEYS.CLIP_UPLOAD_QUEUE, localQueue);
      const originalSettings = localStorage.getItem(STORAGE_KEYS.CLOUD_SYNC_SETTINGS);
      window.confirmMessage = "";
      window.importMessage = "";
      showConfirm = async (message) => { window.confirmMessage = message; return false; };
      const backup = new File([JSON.stringify({
        version: 3,
        playbook: JSON.stringify([{ id: "backup", play: "Backup play" }]),
        clipUploadQueue: JSON.stringify([{ id: "old-clip" }]),
      })], "old-backup.json", { type: "application/json" });
      await importCompleteBackup({ target: { files: [backup], value: "old-backup.json" } });
      return {
        confirmation: window.confirmMessage,
        message: window.importMessage,
        queue: localStorage.getItem(STORAGE_KEYS.CLIP_UPLOAD_QUEUE),
        expectedQueue: localQueue,
        settingsUnchanged: localStorage.getItem(STORAGE_KEYS.CLOUD_SYNC_SETTINGS) === originalSettings,
        savedPlaybook: await storageManager.getPlaybook(),
      };
    });
    expect(result.confirmation).toContain("clipUploadQueue");
    expect(result.message).toBe("");
    expect(result.queue).toBe(result.expectedQueue);
    expect(result.settingsUnchanged).toBe(true);
    expect(result.savedPlaybook[0].play).toBe("Local play");
  });

  test("stops without changing data if a backup contains only device-specific fields", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      localStorage.setItem(STORAGE_KEYS.CLIP_UPLOAD_QUEUE, JSON.stringify([{ id: "local-clip" }]));
      window.confirmMessage = "";
      window.importMessage = "";
      showConfirm = async (message) => { window.confirmMessage = message; return true; };
      const backup = new File([JSON.stringify({
        version: 3,
        clipUploadQueue: JSON.stringify([{ id: "old-clip" }]),
      })], "old-backup.json", { type: "application/json" });
      await importCompleteBackup({ target: { files: [backup], value: "old-backup.json" } });
      return {
        message: window.importMessage,
        confirmation: window.confirmMessage,
        queue: localStorage.getItem(STORAGE_KEYS.CLIP_UPLOAD_QUEUE),
        savedPlaybook: await storageManager.getPlaybook(),
      };
    });
    expect(result.message).toContain("device-specific fields that cannot be imported automatically");
    expect(result.message).toContain("Keep the original file for review");
    expect(result.confirmation).toBe("");
    expect(result.queue).toBe(JSON.stringify([{ id: "local-clip" }]));
    expect(result.savedPlaybook[0].play).toBe("Local play");
  });

  test("canceling leaves season and revision identity unchanged", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.confirmImport(false);
      await window.importPromise;
      return storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
    });
    expect(result.workspaceSeasonOrigin.seasonId).toBe("current-season");
    expect(result.lastWorkspaceRevision).toBe("current-revision");
  });

  test("does not restore while another tab owns the team update lock", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => {
        window.heldLock = navigator.locks.request("bcoffense-team-workspace-write-v1", () =>
          new Promise((resolve) => { window.releaseLock = resolve; }));
      });
      await sibling.waitForFunction(() => typeof window.releaseLock === "function");
      const result = await page.evaluate(async () => {
        window.confirmImport(true);
        await window.importPromise;
        return {
          message: window.importMessage,
          play: (await storageManager.getPlaybook())[0].play,
          settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
        };
      });
      expect(result.message).toContain("Another open tab");
      expect(result.play).toBe("Local play");
      expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
      await sibling.evaluate(async () => { window.releaseLock(); await window.heldLock; });
    } finally {
      await sibling.close();
    }
  });

  test("does not publish while another tab owns the team update lock", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.evaluate(() => {
        window.heldLock = navigator.locks.request("bcoffense-team-workspace-write-v1", () =>
          new Promise((resolve) => { window.releaseLock = resolve; }));
      });
      await sibling.waitForFunction(() => typeof window.releaseLock === "function");
      const result = await page.evaluate(async () => {
        const user = getCurrentAuthUser();
        getCurrentAuthUser = () => ({ ...user, teamId: "test-team" });
        const original = window.fetch;
        const getAllData = storageManager.getAllData;
        let requests = 0;
        let payloads = 0;
        window.fetch = (...args) => { requests += 1; return original(...args); };
        storageManager.getAllData = (...args) => { payloads += 1; return getAllData.apply(storageManager, args); };
        try {
          await window.publishTeamWorkspace({
            silent: true, throwOnError: true,
            pendingWorkspaceSyncIntent: { teamId: "test-team", keys: ["playbook"], generation: 1 },
          });
          return { code: "unexpected-success", requests, payloads };
        } catch (error) {
          return { code: error.code, requests, payloads };
        }
      });
      expect(result.code).toBe("BC_WORKSPACE_LEASE_BUSY");
      expect(result.requests).toBe(0);
      expect(result.payloads).toBe(0);
      await sibling.evaluate(async () => { window.releaseLock(); await window.heldLock; });
    } finally {
      await sibling.close();
    }
  });

  test("holds the team update lock until restore completes", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await page.evaluate(() => {
        const original = window._idbSetPlaybookIfUnchanged;
        window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
          window.resumeImport = () => original(...args).then(resolve, reject);
        });
        window.confirmImport(true);
      });
      await page.waitForFunction(() => typeof window.resumeImport === "function");
      const canPublish = () => sibling.evaluate(() =>
        navigator.locks.request("bcoffense-team-workspace-write-v1", { ifAvailable: true }, (lock) => Boolean(lock)));
      expect(await canPublish()).toBe(false);
      await page.evaluate(async () => { window.resumeImport(); await window.importPromise; });
      expect(await canPublish()).toBe(true);
    } finally {
      await sibling.close();
    }
  });

  test("pauses without browser lock support", async ({ page }) => {
    const result = await page.evaluate(async () => {
      Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
      window.confirmImport(true);
      await window.importPromise;
      return {
        message: window.importMessage,
        play: (await storageManager.getPlaybook())[0].play,
        settings: storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
      };
    });
    expect(result.message).toContain("browser cannot coordinate");
    expect(result.play).toBe("Local play");
    expect(result.settings.workspaceSeasonOrigin.seasonId).toBe("current-season");
  });

  test("does not restore when identity markers cannot be cleared", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const original = storageManager.set;
      storageManager.set = function (key, value, options) {
        return key === STORAGE_KEYS.CLOUD_SYNC_SETTINGS ? false : original.call(this, key, value, options);
      };
      window.confirmImport(true);
      await window.importPromise;
      return {
        message: window.importMessage,
        play: (await storageManager.getPlaybook())[0].play,
        team: storageManager.get(STORAGE_KEYS.TEAM_NAME, ""),
      };
    });
    expect(result.message).toContain("identity could not be cleared");
    expect(result.play).toBe("Local play");
    expect(result.team).toBe("Local team");
  });

  test("reports a reload failure after the workspace was restored", async ({ page }) => {
    const result = await page.evaluate(async () => {
      reloadAppFromStorage = async () => { throw new Error("Reload unavailable"); };
      window.confirmImport(true);
      await window.importPromise;
      return { message: window.importMessage, play: (await storageManager.getPlaybook())[0].play };
    });
    expect(result.message).toContain("workspace was restored, but follow-up processing failed");
    expect(result.play).toBe("Backup play");
  });
});
