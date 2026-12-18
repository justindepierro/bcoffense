const { test, expect } = require("@playwright/test");

test.use({ serviceWorkers: "block" });
const season = "season-2027";
const teamId = "sync-fixture";
const url = "/?seasonTeam=" + teamId + "&seasonId=" + season;
const calls = (n) => Array.from({ length: n }, (_, i) => ({
  id: String(i), mediaId: "play:" + i, formation: "Trips", play: "Call " + i, type: "Run",
}));

for (const phase of ["untouched", "same tab", "late edit", "new target", "playbook written", "local edit", "partial", "another account", "untracked"]) {
  test("interrupted team pull with " + phase, async ({ context, page, baseURL }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || new URL(baseURL).hostname !== "127.0.0.1");
    let count = 177;
    let actor = "first";
    const writes = [];
    await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
    await context.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true,
      user: { username: "admin", role: "admin", teamId, d1UserId: actor } } }));
    await context.route("**/workspace/revision", (route) => {
      if (route.request().method() !== "GET") {
        writes.push(route.request().method());
        return route.abort();
      }
      return route.fulfill({
        headers: { "X-BC-Workspace-Season": encodeURIComponent(JSON.stringify(season)),
          "X-BC-Workspace-Storage-Scope": "season-v1", "X-BC-Workspace-Release": "f".repeat(64) },
        json: { ok: true, revision: String(count).padStart(64, "0"), seasonId: season,
          workspace: { app: "BCOffense", version: 3, exportDate: new Date().toISOString(),
            playbook: JSON.stringify(calls(count)), teamName: JSON.stringify("Team " + count) } },
      });
    });
    async function open(tab) {
      await tab.goto(url, { waitUntil: "domcontentloaded" });
      await tab.waitForFunction(() => window.appStartup?.getState().firstPaintReleased);
      return tab.evaluate(async () => {
        const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS);
        const plays = await storageManager.getPlaybook();
        return { count: plays.length, first: plays[0].play, season: settings.workspaceSeasonOrigin?.seasonId,
          team: storageManager.get(STORAGE_KEYS.TEAM_NAME), retry: Boolean(settings.interruptedPull) };
      });
    }
    expect(await open(page)).toMatchObject({ count, season });
    count = 181;
    // Close the tab between invalidating the season and finishing the data write.
    await page.evaluate((phase) => {
      const restore = storageManager.restoreAllData.bind(storageManager);
      storageManager.restoreAllData = async (...args) => {
        if (phase === "late edit") {
          storageManager.restoreAllData = async (...retryArgs) => {
            const rows = await storageManager.getPlaybook();
            rows[0].play = "Saved during retry";
            await storageManager.setPlaybook(rows, { skipCloudAutoPush: true });
            return restore(...retryArgs);
          };
          throw new Error("Simulated save failure");
        }
        if (phase === "playbook written") await restore(...args);
        if (phase === "partial") storageManager.set(STORAGE_KEYS.TEAM_NAME, "Team 181", { skipCloudAutoPush: true });
        window.pausedAtRestore = true;
        return new Promise(() => {});
      };
      void autoPullLatestCloudBackup({ bootstrap: true });
    }, phase);
    if (phase === "late edit") {
      await expect(page.locator(".toast")).toContainText("Team update stopped during a save");
      await page.evaluate(() => autoPullLatestCloudBackup({ bootstrap: true }));
      expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Saved during retry");
      expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS).workspaceSeasonOrigin)).toBeNull();
      expect(writes).toEqual([]);
      return;
    }
    await page.waitForFunction(() => window.pausedAtRestore);
    if (phase === "local edit") await page.evaluate(async () => {
      const rows = await storageManager.getPlaybook();
      rows[0].play = "Only on phone";
      await storageManager.setPlaybook(rows, { skipCloudAutoPush: true });
    });
    if (phase === "untracked") await page.evaluate(() => {
      const key = STORAGE_KEYS.CLOUD_SYNC_SETTINGS;
      const settings = storageManager.get(key);
      delete settings.interruptedPull;
      storageManager.set(key, settings, { skipCloudAutoPush: true });
    });
    if (phase === "new target") count = 182;
    if (phase !== "same tab") await page.close();
    if (phase === "another account") actor = "second";
    const next = phase === "same tab" ? page : await context.newPage();
    const result = await open(next);
    if (phase === "untouched" || phase === "same tab") {
      expect(result).toMatchObject({ count, season, team: "Team 181", retry: false });
      expect(await next.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS).pullHistory[0].event)).toBe("Retry completed");
      count = 182;
      await next.close();
      expect(await open(await context.newPage())).toMatchObject({ count, season, retry: false });
    } else {
      expect(result).toMatchObject({ count: phase === "playbook written" ? 181 : 177, first: phase === "local edit" ? "Only on phone" : "Call 0",
        team: ["partial", "playbook written"].includes(phase) ? "Team 181" : "Team 177" });
      await expect(next.locator(".toast")).toContainText("Review options");
    }
    expect(writes).toEqual([]);
  });
}
