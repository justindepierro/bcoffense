const fs = require("node:fs");
const path = require("node:path");
const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const target = { id: "signal-audit-counter", play: "Audit Signal Counter", formation: "Trips", motion: "Jet", shift: "Orbit", type: "Run", personnel: "11" };
const neighbor = { id: "signal-audit-counter-decoy", play: target.play, formation: "Bunch", type: "Run", personnel: "12" };
const publishedAt = "2026-12-11T12:00:00Z";
const teamId = "signal-selector-audit";
const clipBytes = fs.readFileSync(path.join(__dirname, "../fixtures/ui-qa-signal.mp4"));

function fixtureSignal(componentType, componentValue, clipId, notes, visibility = "published") {
  const compareKey = componentValue.toLowerCase();
  return {
    id: `${componentType}:${compareKey}`, componentType, componentValue, compareKey, visibility,
    clipCount: 1, clipKey: `signals/${componentType}/${compareKey}`, clipId, notes,
  };
}

const trips = fixtureSignal("formation", "Trips", "audit-trips", "Show the three-receiver surface first.");
const jet = fixtureSignal("motion", "Jet", "audit-jet", "Finish the Jet motion across the formation.");
const bunch = fixtureSignal("formation", "Bunch", "audit-bunch", "Signal the condensed Bunch set.");
const orbit = fixtureSignal("shift", "Orbit", "audit-private-orbit", "Private draft Orbit cue.", "draft");
const signals = [trips, jet, bunch, orbit];
const published = signals.filter((signal) => signal.visibility === "published");
const dialog = (page) => page.locator("#signalSelectorOverlay");
const close = (page) => dialog(page).getByRole("button", { name: "Close signals", exact: true });
const chip = (page, signal) => dialog(page).locator(`.signals-play-chip[data-arg="${signal.id}"]`);
const preview = (page) => dialog(page).locator("#signalsPlayPreview");
const playbookRow = (page, play) => page.locator("#playbookTable tbody tr[data-idx]").filter({
  has: page.locator(".col-formation").getByText(play.formation, { exact: true }),
});
const playbookSignal = (page, play) => playbookRow(page, play).locator(".pb-signal-badge");
const swipe = (page) => page.locator("#playPresentationOverlay");

function deferred() {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  return { waiting, release };
}

function sendVideo(route) {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || "");
  const headers = { "Accept-Ranges": "bytes" };
  const contentType = "video/mp4";
  if (!range) return route.fulfill({ body: clipBytes, contentType, headers });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), clipBytes.length - 1) : clipBytes.length - 1;
  return route.fulfill({ status: 206, contentType, body: clipBytes.subarray(start, end + 1), headers: {
    ...headers, "Content-Range": `bytes ${start}-${end}/${clipBytes.length}`,
  } });
}

async function installClips(page, { player = false, holdTrips = false, failFirstJet = false } = {}) {
  const files = [];
  const manifests = [];
  const started = deferred();
  const held = deferred();
  await page.route((url) => url.pathname === "/clips/sigs", (route) => route.fulfill({
    json: { ok: true, sigs: player ? published.map((signal) => signal.clipKey) : [] },
  }));
  await page.route((url) => url.pathname === "/clips/manifest", async (route) => {
    const key = new URL(route.request().url()).searchParams.get("sig");
    manifests.push(key);
    if (holdTrips && key === trips.clipKey) {
      holdTrips = false;
      started.release();
      await held.waiting;
    }
    if (failFirstJet && key === jet.clipKey) {
      failFirstJet = false;
      return route.fulfill({ status: 503, json: { error: "Fixture clip temporarily unavailable" } });
    }
    const record = published.find((signal) => signal.clipKey === key);
    return route.fulfill({ json: { ok: true, clips: record ? [{
      id: record.clipId, contentType: "video/mp4", size: clipBytes.length, duration: 1.5,
    }] : [] } });
  });
  await page.route((url) => url.pathname === "/clips/file", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const key = query.get("sig");
    const id = query.get("id");
    files.push([key, id]);
    if (!published.some((signal) => signal.clipKey === key && signal.clipId === id)) return route.fulfill({ status: 404 });
    return sendVideo(route);
  });
  return { files, manifests, started, held };
}

async function openCoach(page) {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async ({ target, neighbor, records }) => {
    const opts = { skipCloudAutoPush: true };
    if (!storageManager.set(STORAGE_KEYS.SIGNALS, records, opts)) throw new Error("Could not seed signal records.");
    _sigLoadRecords(true);
    plays = [neighbor, target];
    if (!await storageManager.setPlaybook(plays, opts)) throw new Error("Could not seed the playbook.");
    script = [
      { id: "signal-audit-period", isSeparator: true, label: "Signal Audit" },
      copyPlayWithSourceIdentity(neighbor, { id: "signal-audit-script-decoy", reps: 1 }),
      copyPlayWithSourceIdentity(target, { id: "signal-audit-script-target", reps: 3 }),
    ];
    invalidateFilterCache();
    populateFilters();
    filterPlays();
    renderScript();
  }, { target, neighbor, records: signals });
  await goToTab(page, "playbook");
}

async function openPlayer(page) {
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { role: "player", username: "signal.player", d1UserId: "signal-audit-player", teamId },
  } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
    schema: "bcoffense.player-release/v1", release: { teamId, revision: "signals-r1", updatedAt: publishedAt },
    playbook: [neighbor, target], signals,
    scripts: [{ id: "signal-player-practice", name: "Signal Audit Practice", date: "2026-12-11", playerVisible: true, savedAt: publishedAt, plays: [neighbor, target] }],
    media: { diagramMediaIds: [], diagrams: [], clipSigs: published.map((signal) => signal.clipKey) },
  } } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
}

async function assertPreview(page, record) {
  const view = preview(page);
  await expect(chip(page, record)).toHaveClass(/\bactive\b/);
  await expect(view.locator(".signals-play-video-meta strong")).toHaveText(record.componentValue, { timeout: 4000 });
  await expect(view.locator(".signals-play-video-meta p")).toHaveText(record.notes);
  const video = view.locator("video");
  await expect(video).toHaveCount(1);
  const source = new URL(await video.getAttribute("src"), page.url());
  expect(source.pathname).toBe("/clips/file");
  expect([...source.searchParams]).toEqual([["sig", record.clipKey], ["id", record.clipId]]);
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0.05);
  expect(await video.evaluate((element) => [element.muted, element.loop, element.playsInline])).toEqual([true, true, true]);
}

async function assertTargetSelector(page, sourceLabel) {
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Trips Audit Signal Counter", exact: true })).toBeVisible();
  await expect(dialog(page).locator(".signals-play-kicker")).toHaveText(sourceLabel);
  await expect(dialog(page).locator(".signals-play-chip")).toHaveCount(2);
  await expect(chip(page, trips)).toHaveText("Trips Formation");
  await expect(chip(page, jet)).toHaveText("Jet Motion");
  await expect(chip(page, orbit)).toHaveCount(0);
  await expect(chip(page, bunch)).toHaveCount(0);
}

function inFullscreen(page) {
  return page.evaluate(() => document.fullscreenElement?.id === "playPresentationOverlay");
}

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses an isolated desktop Signals fixture.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

test("a late first manifest cannot replace a different play's preview after reopening", async ({ page }) => {
  const { started, held, files, manifests } = await installClips(page, { holdTrips: true });
  try {
    await openCoach(page);
    const first = playbookSignal(page, target);
    await first.press("Enter");
    await started.waiting;
    await expect(preview(page)).toContainText("Loading signal clip");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(first).toBeFocused();

    const second = playbookSignal(page, neighbor);
    await second.press("Enter");
    await expect(dialog(page).getByRole("heading", { name: "Bunch Audit Signal Counter", exact: true })).toBeVisible();
    await assertPreview(page, bunch);
    const finishedOldManifest = page.evaluate((key) => playClips.listForSig(key), trips.clipKey);
    held.release();
    await finishedOldManifest;
    await assertPreview(page, bunch);
    expect(manifests).toEqual([trips.clipKey, bunch.clipKey]);
    expect(new Set(files.map(([key, id]) => `${key}:${id}`))).toEqual(new Set([`${bunch.clipKey}:${bunch.clipId}`]));
    await close(page).click();
    await expect(second).toBeFocused();
  } finally {
    held.release();
  }
});

test("filtered Playbook and Script row Signals show the selected component and restore pointer focus", async ({ page }, info) => {
  const { files, manifests } = await installClips(page, { failFirstJet: true });
  await openCoach(page);
  const search = page.getByTestId("search-input");
  await search.fill("Trips");
  await expect(playbookRow(page, neighbor)).toHaveCount(0);
  await expect(playbookRow(page, target)).toHaveAttribute("data-idx", "0");
  const playbookTrigger = playbookSignal(page, target);
  await playbookTrigger.click();
  await assertTargetSelector(page, "Playbook Signals");
  await expect(close(page)).toBeFocused();
  await assertPreview(page, trips);
  await chip(page, jet).click();
  await expect(preview(page)).toContainText("Clip list request failed (503).");
  await expect(preview(page).locator("video")).toHaveCount(0);
  await chip(page, jet).click();
  await assertPreview(page, jet);
  await page.screenshot({ path: info.outputPath("playbook-selected-motion.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(playbookTrigger).toBeFocused({ timeout: 1500 });

  await goToTab(page, "script");
  const scriptRow = page.locator('#scriptPlays .script-item[data-idx="2"]');
  await expect(scriptRow.locator(".full-call")).toContainText("Trips");
  await scriptRow.locator(".script-row-actions > summary").press("Enter");
  const scriptTrigger = scriptRow.locator(".script-signal-btn");
  await scriptTrigger.click();
  await assertTargetSelector(page, "Script Signals");
  await chip(page, jet).press("Enter");
  await assertPreview(page, jet);
  await close(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(scriptTrigger).toBeFocused({ timeout: 1500 });
  expect(manifests).toEqual([trips.clipKey, jet.clipKey, jet.clipKey]);
  expect(new Set(files.map(([key, id]) => `${key}:${id}`))).toEqual(new Set([
    `${trips.clipKey}:${trips.clipId}`, `${jet.clipKey}:${jet.clipId}`,
  ]));
});

test("Swipe View Signals accepts pointer input in native fullscreen and after returning to the in-app view", async ({ page }, info) => {
  const { files, manifests } = await installClips(page);
  await openCoach(page);
  await playbookRow(page, target).getByRole("button", { name: "Present Trips Audit Signal Counter", exact: true }).click();
  await expect(swipe(page).locator("#playPresentationTitle")).toHaveText("Trips Audit Signal Counter");
  await expect.poll(() => inFullscreen(page)).toBe(true);
  const trigger = swipe(page).locator("#playPresentationSignalsBtn");
  await trigger.click();
  await assertTargetSelector(page, "Swipe View Signals");
  await expect(swipe(page).locator("#signalSelectorOverlay")).toHaveCount(1);
  await expect(close(page)).toBeFocused({ timeout: 2000 });
  await chip(page, jet).click({ timeout: 2500 });
  await assertPreview(page, jet);
  await page.screenshot({ path: info.outputPath("swipe-native-signals.png"), scale: "css", animations: "disabled" });
  await close(page).click();
  await expect(trigger).toBeFocused();
  await expect.poll(() => inFullscreen(page)).toBe(true);
  await trigger.press("Enter");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(swipe(page)).toBeVisible();

  const fullscreenAfterEscape = await inFullscreen(page);
  if (fullscreenAfterEscape) await swipe(page).locator("#playPresentationFullscreenBtn").click();
  await expect.poll(() => inFullscreen(page)).toBe(false);
  await swipe(page).locator("#playPresentationDetailBtn").press("Enter");
  const detail = swipe(page).getByRole("dialog", { name: "Play detail", exact: true });
  const detailsWatch = detail.getByRole("button", { name: "Watch", exact: true });
  await detailsWatch.click();
  await assertTargetSelector(page, "Swipe View Signals");
  await expect(swipe(page).locator("#signalSelectorOverlay")).toHaveCount(1);
  await chip(page, jet).click();
  await assertPreview(page, jet);
  await page.screenshot({ path: info.outputPath("swipe-in-app-signals.png"), scale: "css", animations: "disabled" });
  await close(page).click();
  await expect(detailsWatch).toBeFocused();
  await expect(detail).toBeVisible();
  expect(manifests.filter((key) => key?.startsWith("signals/"))).toEqual([trips.clipKey, jet.clipKey]);
  expect(new Set(files.map(([key, id]) => `${key}:${id}`))).toEqual(new Set([
    `${trips.clipKey}:${trips.clipId}`, `${jet.clipKey}:${jet.clipId}`,
  ]));
  const resultsPath = info.outputPath("swipe-signal-results.json");
  fs.writeFileSync(resultsPath, JSON.stringify({ fullscreenAfterEscape, manifests, files }, null, 2));
  await info.attach("swipe-signal-results", { path: resultsPath, contentType: "application/json" });
});

test("player filtered release opens only that play's published signal clips", async ({ page }, info) => {
  const { files, manifests } = await installClips(page, { player: true });
  await openPlayer(page);
  await page.getByTestId("search-input").fill("Trips");
  await expect(playbookRow(page, neighbor)).toHaveCount(0);
  const signal = playbookSignal(page, target);
  await signal.press("Enter");
  await assertTargetSelector(page, "Playbook Signals");
  await expect(dialog(page).getByRole("button", { name: /Upload Clip|Delete|Save Details/ })).toHaveCount(0);
  await chip(page, jet).press("Enter");
  await assertPreview(page, jet);
  await page.screenshot({ path: info.outputPath("player-published-component.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(signal).toBeFocused();
  expect(manifests).toEqual([trips.clipKey, jet.clipKey]);
  expect(new Set(files.map(([key, id]) => `${key}:${id}`))).toEqual(new Set([
    `${trips.clipKey}:${trips.clipId}`, `${jet.clipKey}:${jet.clipId}`,
  ]));
});
