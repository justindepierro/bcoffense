const fs = require("node:fs");
const path = require("node:path");
const { expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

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

async function routeTutorialMedia(page, routeRoot) {
  await page.route(`**${routeRoot}/tutorial.m3u8`, (route) => route.fulfill({
    contentType: "application/vnd.apple.mpegurl",
    body: "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:1.5,\nvideo.m4s\n#EXT-X-ENDLIST\n",
  }));
  await page.route(`**${routeRoot}/init.mp4`, (route) => sendMedia(route, hlsInit, "video/mp4"));
  await page.route(`**${routeRoot}/video.m4s`, (route) => sendMedia(route, hlsSegment, "video/mp4"));
}

async function prepareMedia(page, options = {}) {
  const checks = { diagramFile: 0, diagramIds: [], clipIds: [], tutorialIds: [], clips: 0, tutorials: 0, tokens: [], staleTutorials: 0 };
  const diagramManifest = (sig) => ({
    ok: true,
    sig,
    published: sig === "play:audit-media",
    available: sig === "play:audit-media",
    contentType: "image/png",
    version: "desktop-v1",
    size: diagram.length,
  });
  await page.route((url) => url.pathname === "/images/manifest", (route) => route.fulfill({
    json: diagramManifest(new URL(route.request().url()).searchParams.get("sig")),
  }));
  await page.route((url) => url.pathname === "/images/batch-manifest", (route) => route.fulfill({
    json: { ok: true, manifests: Object.fromEntries(route.request().postDataJSON().sigs.map((sig) => [sig, diagramManifest(sig)])) },
  }));
  await page.route((url) => url.pathname === "/images/file", (route) => {
    checks.diagramFile++;
    checks.diagramIds.push(new URL(route.request().url()).searchParams.get("sig"));
    if (options.failImage) return route.fulfill({ status: 503, body: "Diagram unavailable" });
    return sendMedia(route, diagram, "image/png");
  });
  await page.route((url) => url.pathname === "/clips/sigs", (route) => route.fulfill({
    json: { ok: true, sigs: options.staleClips ? ["play:audit-media", "play:audit-empty"] : ["play:audit-media"] },
  }));
  await page.route((url) => url.pathname === "/clips/manifest", (route) => {
    const id = new URL(route.request().url()).searchParams.get("sig");
    checks.clipIds.push(id);
    if (id !== "play:audit-media") {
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
    checks.tutorialIds.push(id);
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
  await routeTutorialMedia(page, "/__audit-media");

  const role = options.role || "coach";
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await page.evaluate(async ({ calls, separatePeriods }) => {
    plays = calls;
    await storageManager.setPlaybook(calls);
    invalidatePlaybookRuntimeIndex();
    await Promise.all([playClips.loadIndex(true), playVideos.loadIndex(true)]);
    const period = { isSeparator: true, label: separatePeriods ? "Inside Run" : "Audit Media Period", id: 900120 };
    const rows = calls.map((play, index) => ({ ...play, id: 900121 + index, originalPlayId: play.id }));
    script = separatePeriods
      ? [period, rows[0], { isSeparator: true, label: "Goal Line", id: 900123 }, rows[1]]
      : [period, ...rows];
    filterPlays();
    renderScript();
  }, { calls: playsFixture, separatePeriods: options.separatePeriods === true });
  return checks;
}

async function verifyPlayback(video) {
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((element) => element.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(async (element) => {
    element.muted = true;
    await element.play();
  });
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0.05);
}

module.exports = { prepareMedia, routeTutorialMedia, verifyPlayback };
