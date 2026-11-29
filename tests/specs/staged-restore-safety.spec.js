const { test, expect } = require("@playwright/test");

test("recovery history can restore work saved before an undo", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Recovery tests require the isolated local server.");
  await page.goto("/offline.html");
  await page.addScriptTag({ url: "/js/utils.js" });
  await page.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
  await page.evaluate(() => {
    window.getCurrentAuthUser = () => ({ teamId: "team-a", role: "coach", username: "coach" });
    window.STORAGE_KEYS = {
      CLOUD_SYNC_SETTINGS: "cloud", PLAYBOOK: "playbook", SAVED_SCRIPTS: "savedScripts",
      CALL_SHEET: "callSheet", GAME_PLAN_BOARDS: "gamePlanBoards",
      GAME_PLAN_SNAPSHOTS: "gamePlanSnapshots", SIGNALS: "signals",
      TEAM_ROSTER: "teamRoster", TEAM_NAME: "teamName", PLAYER_PUBLISH_STATUS: "playerPublishStatus",
    };
    window.localWorkspace = { app: "BCOffense", playbook: '["original"]' };
    window.storageManager = {
      get: () => ({ workspaceTeamId: "team-a" }),
      getAllData: async () => structuredClone(window.localWorkspace),
      validateBackup: () => ({ valid: true, warnings: [] }),
    };
    window.buildCanonicalTeamWorkspace = (value) => structuredClone(value);
    window.getCanonicalTeamWorkspaceKeys = () => ["playbook"];
    window.applyCloudBackupImmediately = async (remote) => {
      window.localWorkspace = structuredClone(remote.backup);
      return true;
    };
    window.selectedHistoryLabels = [];
    window.showListPicker = async (_message, items) => {
      window.selectedHistoryLabels = items.map((item) => item.label);
      return items.find((item) => item.label.startsWith("Before undo")).value;
    };
    window.showToast = (message) => { throw new Error(message); };
  });

  await page.addScriptTag({ url: "/js/staged-restore.js" });
  const result = await page.evaluate(async () => {
    window.stagedRestore.open({ backup: { app: "BCOffense", playbook: '["cloud"]' } });
    while (!document.getElementById("stagedRestoreOverlay")) await new Promise((resolve) => setTimeout(resolve, 0));
    const restored = await window.confirmStagedRestore();
    window.localWorkspace.playbook = '["edit after recovery"]';
    const undone = await window.rollbackStagedRestore();
    const afterUndo = window.localWorkspace.playbook;
    window.closeStagedRestoreModal();
    window.stagedRestore.open({ backup: { app: "BCOffense", playbook: '["second cloud"]' } });
    while (!document.getElementById("stagedRestoreOverlay")?.isConnected ||
      document.getElementById("stagedRestoreOverlay")?.getAttribute("aria-hidden") === "true") {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const secondRestore = await window.confirmStagedRestore();
    window.closeStagedRestoreModal();
    await window.openStagedRestoreHistory();
    const historyUndo = await window.rollbackStagedRestore();
    return {
      restored, undone, afterUndo, secondRestore, historyUndo,
      restoredEdit: window.localWorkspace.playbook,
      labels: window.selectedHistoryLabels,
      snapshots: (await window.stagedRestore.listSnapshots()).map((item) => item.purpose),
    };
  });
  expect(result.restored).toBe(true);
  expect(result.undone).toBe(true);
  expect(result.afterUndo).toBe('["original"]');
  expect(result.secondRestore).toBe(true);
  expect(result.historyUndo).toBe(true);
  expect(result.restoredEdit).toBe('["edit after recovery"]');
  expect(result.labels).toEqual(expect.arrayContaining([
    expect.stringMatching(/^Before undo/),
    expect.stringMatching(/^Before recovery/),
  ]));
  expect(result.snapshots).toContain("before-undo");
});
