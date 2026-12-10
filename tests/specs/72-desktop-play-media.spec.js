const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const fixture = (name) => fs.readFileSync(path.join(__dirname, "../fixtures", name));
const clipBytes = fixture("ui-qa-signal.mp4");
const hlsInit = fixture("ui-qa-tutorial-init.mp4");
const hlsSegment = fixture("ui-qa-tutorial-segment.m4s");
const diagram = fs.readFileSync(path.join(__dirname, "../../icons/icon-192.png"));
const playsFixture = [
  { id: "audit-media", mediaId: "play:audit-media", formation: "Trips", play: "Audit Media Counter", personnel: "11", type: "Run" },
  { id: "audit-empty", mediaId: "play:audit-empty", formation: "Wing", play: "Audit Empty Pitch", personnel: "21", type: "Run" },
];

function sendMedia(route, bytes, contentType) {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || "");
  const headers = { "Accept-Ranges": "bytes" };
  if (!range) return route.fulfill({ body: bytes, contentType, headers });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
  headers["Content-Range"] = `bytes ${start}-${end}/${bytes.length}`;
  return route.fulfill({ status: 206, body: bytes.subarray(start, end + 1), contentType, headers });
}

async function prepareMedia(page, options = {}) {
  const checks = { diagramFile: 0, clips: 0, tutorials: 0, tokens: [], staleTutorials: 0 };
  await page.route((url) => url.pathname === "/images/manifest", (route) => {
    const published = new URL(route.request().url()).searchParams.get("sig") === "play:audit-media";
    return route.fulfill({ json: { ok: true, published, available: published, contentType: "image/png", version: "desktop-v1", size: diagram.length } });
  });
  await page.route((url) => url.pathname === "/images/file", (route) => {
    checks.diagramFile++;
    if (options.failImage) return route.fulfill({ status: 503, body: "Diagram unavailable" });
    return sendMedia(route, diagram, "image/png");
  });
  await page.route((url) => url.pathname === "/clips/sigs", (route) => route.fulfill({
    json: { ok: true, sigs: options.staleClips ? ["play:audit-media", "play:audit-empty"] : ["play:audit-media"] },
  }));
  await page.route((url) => url.pathname === "/clips/manifest", (route) => {
    if (new URL(route.request().url()).searchParams.get("sig") !== "play:audit-media") {
      return route.fulfill({ json: { ok: true, clips: [] } });
    }
    checks.clips++;
    if (options.failClips && checks.clips === 1) return route.fulfill({ status: 503, body: "Clips unavailable" });
    return route.fulfill({ json: { ok: true, clips: [
      { id: "wide", label: "Wide angle", duration: 1.5, contentType: "video/mp4", size: clipBytes.length },
      { id: "endzone", label: "End zone", duration: 1.5, contentType: "video/mp4", size: clipBytes.length },
    ] } });
  });
  await page.route((url) => url.pathname === "/clips/file", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (options.failEndZone && id === "endzone") return route.fulfill({ status: 503, body: "Clip file unavailable" });
    return sendMedia(route, clipBytes, "video/mp4");
  });
  await page.route((url) => url.pathname === "/videos/manifest", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("mediaId");
    if (!id) return route.fulfill({ json: { ok: true, mediaIds: ["play:audit-media", "play:audit-empty"] } });
    if (id === "play:audit-empty") return route.fulfill({ json: { ok: true, videos: [] } });
    checks.tutorials++;
    if (options.deferTutorials) {
      checks.staleTutorials++;
      await options.deferTutorials;
    }
    if (options.failTutorials && checks.tutorials === 1) return route.fulfill({ status: 500, json: { ok: false, error: "Tutorial list could not load" } });
    return route.fulfill({ json: { ok: true, videos: [
      { uid: "reads", label: "Quarterback reads", status: "ready", durationSeconds: 1.5, orientation: "landscape" },
      { uid: "protection", label: "Protection rules", status: "ready", durationSeconds: 1.5, orientation: "portrait" },
    ] } });
  });
  await page.route((url) => url.pathname === "/videos/token", (route) => {
    const uid = new URL(route.request().url()).searchParams.get("uid");
    checks.tokens.push(uid);
    if (options.failToken && checks.tokens.filter((item) => item === uid).length === 1 && uid === "protection") {
      return route.fulfill({ status: 502, json: { ok: false, error: "Playback could not start" } });
    }
    const origin = new URL(route.request().url()).origin;
    return route.fulfill({ json: {
      ok: true, token: "desktop-audit", expiresAt: Math.floor(Date.now() / 1000) + 900,
      playback: { hls: `${origin}/__audit-media/tutorial.m3u8` },
    } });
  });
  await page.route("**/__audit-media/tutorial.m3u8", (route) => route.fulfill({
    contentType: "application/vnd.apple.mpegurl",
    body: "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:1.5,\nvideo.m4s\n#EXT-X-ENDLIST\n",
  }));
  await page.route("**/__audit-media/init.mp4", (route) => sendMedia(route, hlsInit, "video/mp4"));
  await page.route("**/__audit-media/video.m4s", (route) => sendMedia(route, hlsSegment, "video/mp4"));

  const role = options.role || "coach";
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(calls);
    invalidatePlaybookRuntimeIndex();
    await Promise.all([playClips.loadIndex(true), playVideos.loadIndex(true)]);
    script = [{ isSeparator: true, label: "Audit Media Period", id: 900120 },
      ...calls.map((play, index) => ({ ...play, id: 900121 + index, originalPlayId: play.id }))];
    filterPlays();
    renderScript();
  }, playsFixture);
  return checks;
}

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses loopback media fixtures and a disposable desktop workspace.");
});

const bookRow = (page, call) => page.locator("#playbookTable tbody tr").filter({ hasText: call });
const clipDialog = (page) => page.getByRole("dialog", { name: "Video clip viewer" });
const tutorialDialog = (page) => page.getByRole("dialog", { name: "Tutorial video viewer" });

async function verifyPlayback(video) {
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((element) => element.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(async (element) => {
    element.muted = true;
    await element.play();
  });
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0.05);
}

test("Playbook clips distinguish manifest failure, playback failure, and no clips", async ({ page }, testInfo) => {
  const options = { failClips: true, failEndZone: true, staleClips: true };
  await prepareMedia(page, options);
  await goToTab(page, "playbook");
  const trigger = bookRow(page, "Audit Media Counter").getByRole("button", { name: "Watch video clips" });
  await trigger.click();
  const viewer = clipDialog(page);
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Close video viewer" })).toBeFocused();
  await expect(viewer).toContainText(/clips could not be loaded/i);
  await viewer.getByRole("button", { name: "Try Again" }).click();
  await verifyPlayback(viewer.locator("video"));
  await expect(viewer.getByRole("combobox")).toHaveValue("0");
  await viewer.getByRole("button", { name: "Next clip" }).click();
  await expect(viewer).toContainText(/this clip could not be played/i);
  await page.screenshot({ path: testInfo.outputPath("clip-retry.png"), animations: "disabled", scale: "css" });
  options.failEndZone = false;
  await viewer.getByRole("button", { name: "Try Again" }).click();
  await verifyPlayback(viewer.locator("video"));
  await expect(viewer.getByRole("combobox")).toHaveValue("1");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(trigger).toBeFocused();

  const emptyTrigger = bookRow(page, "Audit Empty Pitch").getByRole("button", { name: "Watch video clips" });
  await emptyTrigger.click();
  await expect(viewer).toContainText("No video clips for this play yet.");
  await expect(viewer.getByRole("button", { name: "Try Again" })).toBeHidden();
  await viewer.getByRole("button", { name: "Close video viewer" }).click();
  await expect(emptyTrigger).toBeFocused();
});

test("Script tutorials defer their engine and recover from list and token failures", async ({ page }, testInfo) => {
  const checks = await prepareMedia(page, { failTutorials: true, failToken: true });
  await goToTab(page, "script");
  await page.locator('#scriptPlays summary[aria-label="More actions for Trips Audit Media Counter"]').click();
  const trigger = page.getByRole("button", { name: /Watch tutorial video for .*Audit Media Counter/ });
  await expect(page.locator('script[src*="play-video-viewer.js"]')).toHaveCount(0);
  await trigger.click();
  const viewer = tutorialDialog(page);
  await expect(viewer).toContainText("Tutorial list could not load");
  await expect(viewer.getByRole("button", { name: "Close tutorial viewer" })).toBeFocused();
  await viewer.getByRole("button", { name: "Try Again" }).click();
  await verifyPlayback(viewer.locator("video"));
  await expect(page.locator('script[src*="play-video-viewer.js"]')).toHaveCount(1);
  await expect(viewer.getByRole("combobox")).toHaveValue("0");
  await viewer.getByRole("button", { name: "Next tutorial" }).click();
  await expect(viewer).toContainText("Playback could not start");
  await expect(viewer.getByRole("combobox")).toHaveValue("1");
  await page.screenshot({ path: testInfo.outputPath("tutorial-retry.png"), animations: "disabled", scale: "css" });
  await viewer.getByRole("button", { name: "Try Again" }).click();
  await verifyPlayback(viewer.locator("video"));
  expect(checks.tokens).toEqual(["reads", "protection", "protection"]);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(trigger).toBeFocused();

  const scriptClip = page.getByRole("button", { name: /Watch video clips for .*Audit Media Counter/ });
  await scriptClip.click();
  await verifyPlayback(clipDialog(page).locator("video"));
  await page.keyboard.press("Escape");
  await expect(clipDialog(page)).toBeHidden();
  await expect(scriptClip).toBeFocused();

  const empty = page.getByRole("button", { name: /Watch tutorial video for .*Audit Empty Pitch/ });
  await page.locator('#scriptPlays summary[aria-label="More actions for Wing Audit Empty Pitch"]').click();
  await empty.click();
  await expect(viewer).toContainText("No tutorial videos for this play yet.");
  await viewer.getByRole("button", { name: "Close tutorial viewer" }).click();
  await expect(empty).toBeFocused();
});

test("Closing a first-load tutorial request prevents it from starting in the background", async ({ page }) => {
  let resolveRequest;
  const deferTutorials = new Promise((resolve) => { resolveRequest = resolve; });
  const checks = await prepareMedia(page, { deferTutorials });
  await goToTab(page, "playbook");
  const trigger = bookRow(page, "Audit Media Counter").getByRole("button", { name: "Watch tutorial video" });
  await trigger.press("Enter");
  const viewer = tutorialDialog(page);
  await expect(viewer).toContainText("Checking tutorial videos");
  await expect.poll(() => checks.staleTutorials).toBe(1);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  const response = page.waitForResponse((res) => res.url().includes("/videos/manifest?"));
  resolveRequest();
  await response;
  await expect.poll(() => page.evaluate(() => _ptvViewer.state.loadSeq)).toBeGreaterThan(0);
  const empty = bookRow(page, "Audit Empty Pitch").getByRole("button", { name: "Watch tutorial video" });
  await empty.press("Enter");
  await expect(viewer).toContainText("No tutorial videos for this play yet.");
  expect(checks.tokens).toEqual([]);
});

test("A diagram retries for the same presented play, and nested media returns to that play", async ({ page }, testInfo) => {
  const options = { failImage: true };
  await prepareMedia(page, options);
  await goToTab(page, "playbook");
  const trigger = bookRow(page, "Audit Media Counter").getByRole("button", { name: /Present .*Audit Media Counter/ });
  await trigger.press("Enter");
  const presenter = page.locator("#playPresentationOverlay");
  await expect(presenter).toBeVisible();
  const diagramFrame = presenter.locator("#playPresentationDiagram");
  await expect(diagramFrame).toContainText("Diagram could not be loaded");
  options.failImage = false;
  await presenter.getByRole("button", { name: "Retry diagram" }).click();
  await expect(presenter.locator(".pp-diagram-canvas")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("diagram-ready.png"), animations: "disabled", scale: "css" });

  const openClip = presenter.locator("#playPresentationClipsBtn");
  await openClip.click();
  await expect(clipDialog(page)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(clipDialog(page).getByRole("combobox")).toHaveValue("1");
  await expect(presenter.locator("#playPresentationHeaderTitle, #playPresentationTitle").first()).toContainText("Audit Media Counter");
  await page.keyboard.press("Escape");
  await expect(clipDialog(page)).toBeHidden();
  await expect(openClip).toBeFocused();

  const openTutorial = presenter.locator("#playPresentationTutorialsBtn");
  await openTutorial.click();
  await verifyPlayback(tutorialDialog(page).locator("video"));
  await page.keyboard.press("Escape");
  await expect(tutorialDialog(page)).toBeHidden();
  await expect(openTutorial).toBeFocused();
  await expect(presenter).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(presenter).toBeHidden();
  await expect(trigger).toBeFocused();

  const preview = bookRow(page, "Audit Media Counter").getByRole("button", { name: "Preview play diagram" });
  await preview.press("Enter");
  await expect(page.locator(".pb-img-popover img")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".pb-img-popover")).toBeHidden();
  await expect(preview).toBeFocused();

  await bookRow(page, "Audit Empty Pitch").getByRole("button", { name: /Present .*Audit Empty Pitch/ }).click();
  await expect(diagramFrame).toContainText("No diagram has been added");
  await expect(presenter.getByRole("button", { name: "Retry diagram" })).toBeHidden();
});

test("Play Editor watches the selected tutorial and restores its Watch button", async ({ page }) => {
  const checks = await prepareMedia(page, { role: "admin" });
  await goToTab(page, "playbook");
  await bookRow(page, "Audit Media Counter").getByRole("button", { name: "Edit Audit Media Counter", exact: true }).click();
  const editor = page.locator("#playEditorOverlay");
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("img", { name: "Play diagram preview" })).toBeVisible();
  const watch = editor.locator("[data-tutorial-uid='protection']").getByRole("button", { name: /Watch/ });
  await watch.click();
  const viewer = tutorialDialog(page);
  await verifyPlayback(viewer.locator("video"));
  await expect(viewer.getByRole("combobox")).toHaveValue("1");
  expect(checks.tokens).toEqual(["protection"]);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(watch).toBeFocused();
});
