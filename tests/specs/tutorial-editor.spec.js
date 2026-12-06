const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

test("tutorial failures remain removable and ready videos refresh the playbook", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local app.");
  await page.goto("/offline.html");
  await page.evaluate(() => {
    document.body.innerHTML = `
      <div id="peTutorialsList"></div><span id="peTutorialsCount"></span>
      <div id="peTutorialsActions"><input id="peTutorialFile" type="file">
      <button data-target="peTutorialFile">Add Tutorial Video…</button></div>`;
    window.TEAM_ROSTER_POSITION_OPTIONS = [];
    window.escapeHtml = (value) => String(value);
    window.showPrompt = async () => "Temporary test";
    window.showConfirm = async () => true;
    window.messages = [];
    window.showToast = (message) => window.messages.push(message);
    window.refreshes = 0;
    window.requestRenderPlaybook = () => { window.refreshes++; };
    window.tutorialRows = [];
    window.playVideos = {
      canManage: () => true,
      mediaIdFor: () => "play-1",
      listForMediaId: async () => window.tutorialRows,
      upload: async () => {
        window.tutorialRows = [{ uid: "test-uid", label: "Temporary test", status: "uploading" }];
        throw new Error("Upload failed");
      },
      remove: async () => { window.tutorialRows = []; return []; },
      invalidateIndex: () => {},
    };
    const originalTimeout = window.setTimeout;
    window.setTimeout = (fn, delay) => delay === 10000
      ? (window.runTutorialPoll = fn, 123)
      : originalTimeout(fn, delay);
  });
  await page.addScriptTag({ url: "/js/playbook-editor.js" });
  await page.evaluate(() => _wirePlayEditorTutorials({}, false));
  await page.locator("#peTutorialFile").setInputFiles({
    name: "test.webm", mimeType: "video/webm", buffer: Buffer.from("test"),
  });
  await expect(page.locator("#peTutorialsList")).toContainText("Temporary test");
  await expect(page.locator("#peTutorialsList")).toContainText("Uploading");
  await page.evaluate(() => {
    window.tutorialRows[0].status = "ready";
    window.runTutorialPoll();
  });
  await expect(page.locator("#peTutorialsList")).toContainText("Ready");
  await expect.poll(() => page.evaluate(() => window.refreshes)).toBe(1);
  await page.locator("#peTutorialsList").getByRole("button", { name: "Remove" }).click();
  await expect(page.locator("#peTutorialsList")).toContainText("No tutorial videos yet");
  await expect.poll(() => page.evaluate(() => window.refreshes)).toBe(2);
  expect(await page.evaluate(() => window.messages)).toContain("Tutorial video removed");
});

test("the viewer reports an unsupported codec instead of hanging", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local app.");
  await page.goto("/offline.html");
  await page.evaluate(() => {
    HTMLMediaElement.prototype.canPlayType = () => "";
    window.playVideos = {
      list: async () => [{ uid: "test", status: "ready" }],
      playback: async () => ({ token: "test", expiresAt: Date.now() / 1000 + 300, playback: { hls: "https://example.test/video.m3u8" } }),
    };
    window.Hls = class {
      static Events = { ERROR: "error" };
      static ErrorTypes = { MEDIA_ERROR: "mediaError" };
      static ErrorDetails = { MANIFEST_INCOMPATIBLE_CODECS_ERROR: "manifestIncompatibleCodecsError" };
      static isSupported() { return true; }
      constructor() { window.testHls = this; }
      on(_event, handler) { this.handler = handler; }
      loadSource() {}
      attachMedia() {}
      recoverMediaError() { window.recovered = true; }
      destroy() {}
    };
  });
  await page.addScriptTag({ url: "/js/play-video-viewer.js" });
  await page.evaluate(() => openPlayTutorialViewer({ play: "Test" }, ""));
  await expect.poll(() => page.evaluate(() => Boolean(window.testHls?.handler))).toBe(true);
  await page.evaluate(() => window.testHls.handler("error", {
    fatal: true, type: "mediaError", details: "manifestIncompatibleCodecsError",
  }));
  await expect(page.locator(".ptv-message")).toContainText("This browser cannot play");
  expect(await page.evaluate(() => Boolean(window.recovered))).toBe(false);
});

test("media inventory shows partial Stream scans without false missing totals", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local app.");
  let complete = false;
  const pointers = Array.from({ length: 12 }, (_, index) => ({
    uid: `video-${index}`, mediaId: `play:retained-${index}`,
    label: index === 0 ? '<img src=x onerror="alert(1)">' : `Retained ${index}`,
    status: "ready",
  }));
  await page.route("**/media/player-readiness", (route) => route.fulfill({
    json: { ok: true, teamId: "", seasonId: null, revision: "released", scripts: [],
      mediaIds: ["play:retained-1"], quizSourceSettings: {}, signals: [] },
  }));
  await page.route("**/media/health", (route) => route.fulfill({
    json: { ok: true, available: true, health: { status: "attention", completedAt: 1,
      detail: { tutorials: { available: true, complete: false, stuckCount: 1,
        issues: [{ label: "Scheduled tutorial", detail: "Tutorial has remained processing for at least 15 minutes." }] } } } },
  }));
  await page.route("**/videos/inventory", (route) => route.fulfill({
    json: complete
      ? { ok: true, complete: true, pointerCount: 0, assetCount: 0,
          missingCount: 0, orphanCount: 0, stuckCount: 0, issues: [] }
      : { ok: true, complete: false, pointersComplete: false, pointers, pointerCount: 12, assetCount: 1,
          missingCount: null, orphanCount: null, stuckCount: 1,
          issues: [{ label: "Example tutorial", detail: "Tutorial has remained processing for at least 15 minutes." }] },
  }));
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(() => { plays[0].mediaId = "play:retained-1"; });
  await page.evaluate(() => window.openMediaInventoryReport());
  const section = page.locator(".pb-health-section").filter({ hasText: "Stream Tutorial Inventory" });
  const automatic = page.locator(".pb-health-section").filter({ hasText: "Automatic Cloud Health" });
  await expect(automatic).toContainText("scheduled tutorial scan was partial");
  await expect(automatic).toContainText("Scheduled tutorial");
  await expect(automatic).not.toContainText("Automatic server checks are clear");
  await expect(section).toContainText("Partial scan");
  await expect(section).toContainText("Example tutorial");
  await expect(section).toContainText("missing and unlinked totals are unavailable");
  await expect(section.locator(".pb-health-card").filter({ hasText: "Pointers not found" })).toContainText("—");
  await section.locator("summary").click();
  await expect(section).toContainText("Retained 11");
  await expect(section).toContainText("On this device: Trips Jet Buck Sweep");
  await expect(section).toContainText("Included in the checked player release");
  await expect(section).toContainText("Not in the checked player release");
  await expect(section).toContainText("Not found in this device's playbook or saved scripts");
  await expect(section).toContainText("do not establish whether a tutorial is safe to remove");
  await expect(section).toContainText("Only the first 1,000 pointers are shown");
  await expect(section.locator("img")).toHaveCount(0);
  await expect(section.getByRole("button", { name: /remove|delete/i })).toHaveCount(0);
  complete = true;
  await page.evaluate(() => window.openMediaInventoryReport());
  for (const label of ["Tutorial pointers", "Team Stream assets", "Pointers not found", "Unlinked tutorials", "Stuck tutorials"]) {
    await expect(section.locator(".pb-health-card").filter({ hasText: label }).locator("strong")).toHaveText("0");
  }
});

test("media inventory reports released scripts and surfaces an unavailable release", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local app.");
  let release = { ok: true, teamId: "", seasonId: null, revision: "released", scripts: [], mediaIds: [], quizSourceSettings: {}, signals: [] };
  await page.route("**/media/player-readiness", (route) => route.fulfill(
    release ? { json: release } : { status: 503, json: { ok: false, error: "Release check unavailable" } },
  ));
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  const play = await page.evaluate(() => {
    getPlayerPublishedScripts = () => [{ id: "local-only", plays: [plays[0]] }];
    return { ...plays[0], mediaId: getPlayMediaId(plays[0]) };
  });
  await page.evaluate(() => window.openMediaInventoryReport());
  const section = page.locator(".pb-health-section").filter({ hasText: "Player-Visible Readiness" });
  await expect(section).toContainText("No scripts are published to players");
  await expect(page.locator(".pb-health-card").filter({ hasText: "Player scripts" }).locator("strong")).toHaveText("0");

  release = { ...release, scripts: [{ id: "released", name: "Released script", plays: [play] }] };
  await page.evaluate(() => window.openMediaInventoryReport());
  await expect(page.locator(".pb-health-card").filter({ hasText: "Player scripts" }).locator("strong")).toHaveText("1");
  await expect(section).not.toContainText("No scripts are published to players");

  await page.route("**/clips/sigs?readiness=1", (route) => route.fulfill({
    status: 503, json: { ok: false, error: "Clip check unavailable" },
  }));
  await page.evaluate(() => window.openMediaInventoryReport());
  await expect(section).toContainText("Clip check unavailable");
  await expect(page.locator(".pb-health-card").filter({ hasText: "Player scripts" }).locator("strong")).toHaveText("1");
  await expect(page.locator(".pb-health-card").filter({ hasText: "Local diagrams" })).toBeVisible();

  release = null;
  await page.evaluate(() => window.openMediaInventoryReport());
  await expect(section).toContainText("Release check unavailable");
  await expect(page.locator(".pb-health-card").filter({ hasText: "Player scripts" }).locator("strong")).toHaveText("—");
});
