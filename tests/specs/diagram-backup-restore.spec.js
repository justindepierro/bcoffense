const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

test.describe("backup diagram preservation", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Diagram tests require the isolated local server.");
  test.skip(({ browserName }) => browserName === "webkit", "Local WebKit cannot persist Blob fixtures in IndexedDB.");

  test.beforeEach(async ({ page }) => {
    await page.goto("/offline.html");
    await page.addScriptTag({ url: "/js/utils.js" });
    await page.addScriptTag({ url: "/js/play-images.js" });
  });

  test("keeps existing diagrams and atomically adds missing ones", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await playImages.set("existing", new Blob(["existing"], { type: "image/png" }));
      let preserved = 0;
      const count = await playImages.importAll({
        existing: "data:image/png;base64,YmFja3Vw",
        missing: "data:image/png;base64,bmV3",
      }, { preserveExisting: true, onPreserved: (value) => { preserved = value; } });
      return {
        count, preserved, hasMissing: playImages.has("missing"),
        existing: await (await playImages.get("existing")).text(),
        missing: await (await playImages.get("missing")).text(),
      };
    });
    expect(result).toEqual({ count: 1, preserved: 1, hasMissing: true, existing: "existing", missing: "new" });
  });

  test("invalid data and an aborted transaction leave existing diagrams intact", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await playImages.set("existing", new Blob(["existing"], { type: "image/png" }));
      const valid = "data:image/png;base64,bmV3";
      let invalidError = "";
      try {
        await playImages.importAll({ first: valid, broken: "not-an-image" }, { preserveExisting: true });
      } catch (error) { invalidError = error.message; }
      let checks = 0;
      let abortError = "";
      try {
        await playImages.importAll({ first: valid, second: valid }, {
          preserveExisting: true,
          assertContext: () => { if (++checks === 4) throw new Error("session changed"); },
        });
      } catch (error) { abortError = error.message; }
      return {
        invalidError, abortError,
        existing: await (await playImages.get("existing")).text(),
        first: await playImages.get("first"),
        second: await playImages.get("second"),
      };
    });
    expect(result.invalidError).toContain("No diagrams were imported");
    expect(result.abortError).toContain("session changed");
    expect(result.existing).toBe("existing");
    expect(result.first).toBeNull();
    expect(result.second).toBeNull();
  });

  test("keeps a diagram another tab saves while the backup is prepared", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/play-images.js" });
      await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = (...args) => new Promise((resolve, reject) => {
          window.resumeDiagramImport = () => original(...args).then(resolve, reject);
        });
        window.diagramImport = playImages.importAll(
          { shared: "data:image/png;base64,YmFja3Vw" },
          { preserveExisting: true, onPreserved: (count) => { window.preservedCount = count; } },
        );
      });
      await page.waitForFunction(() => typeof window.resumeDiagramImport === "function");
      await sibling.evaluate(() => playImages.set("shared", new Blob(["newer"], { type: "image/png" })));
      const result = await page.evaluate(async () => {
        window.resumeDiagramImport();
        return {
          count: await window.diagramImport,
          preserved: window.preservedCount,
          image: await (await playImages.get("shared")).text(),
        };
      });
      expect(result).toEqual({ count: 0, preserved: 1, image: "newer" });
    } finally {
      await sibling.close();
    }
  });
});

test("portable backup reports retained diagram conflicts", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Backup imports require the isolated local server.");
  test.skip(browserName === "webkit", "Local WebKit cannot persist Blob fixtures in IndexedDB.");
  await login(page, { role: "admin" });
  await dismissFirstUse(page);
  const result = await page.evaluate(async () => {
    // The local E2E session has no team; portable imports need a stable team
    // session to save the pre-import recovery snapshot.
    const currentUser = getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...currentUser, teamId: "test-team" });
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      workspaceTeamId: "test-team",
      workspaceSeasonOrigin: { teamId: "test-team", seasonId: "current-season" },
      lastWorkspaceRevision: "current-revision",
    });
    await playImages.set("existing", new Blob(["existing"], { type: "image/png" }));
    showConfirm = async () => true;
    showModal = async (message) => { window.resultMessage = message; };
    reloadAppFromStorage = async () => {};
    const backup = {
      version: 3,
      teamName: JSON.stringify("Backup"),
      playImages: {
        existing: "data:image/png;base64,YmFja3Vw",
        missing: "data:image/png;base64,bmV3",
      },
    };
    const file = new File([JSON.stringify(backup)], "backup.json", { type: "application/json" });
    await importCompleteBackup({ target: { files: [file], value: "backup.json" } });
    return {
      message: window.resultMessage,
      existing: await (await playImages.get("existing")).text(),
      missing: await (await playImages.get("missing")).text(),
    };
  });
  expect(result.message).toContain("Existing images kept without comparison: 1");
  expect(result.message).toContain("Images imported: 1");
  expect(result.existing).toBe("existing");
  expect(result.missing).toBe("new");
});
