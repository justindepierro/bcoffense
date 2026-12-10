const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

// A 1.5-second silent synthetic H.264 clip. Both players can decode the same fixture.
const sample = resolve(__dirname, "../fixtures/ui-qa-signal.mp4");
const clipBytes = readFileSync(sample).toString("base64");
const testPlays = [
  { id: "sig-audit-1", personnel: "11", formation: "Trips", play: "Power", playTag1: "Alert", protection: "Slide", lineCall: "Scoot", motion: "Jet" },
  { id: "sig-audit-2", personnel: "11", formation: "Trips", play: "Counter", playTag1: "Alert", protection: "Slide", motion: "jet" },
  { id: "sig-audit-3", personnel: "12", formation: "Bunch", play: "Sweep", motion: "Orbit" },
];

async function seedSignals(page) {
  await page.evaluate(({ bytes, samplePlays }) => {
    const clipUrl = URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" }));
    const makeClip = (id, label) => ({ id, label, url: clipUrl, duration: 1.5, size: 2148 });
    const clips = new Map([
      ["signals/formation/trips", [makeClip("trips-audit", "Trips example")]],
      ["signals/motion/orbit", [makeClip("orbit-audit", "Orbit draft example")]],
    ]);
    const uploads = [];
    const removals = [];
    window.signalAudit = { uploads, removals, failNextUpload: false };
    window.playClips = {
      ...window.playClips,
      listForSig: async (key) => clips.get(key) || [],
      prepareSilentVideoUpload: async (file) => ({ uploadFile: file, uploadDuration: 1.5 }),
      async uploadPreparedWithRetryForSig(key, prepared, label, options) {
        if (window.signalAudit.failNextUpload) {
          window.signalAudit.failNextUpload = false;
          throw new Error("Fixture connection interrupted");
        }
        const clip = makeClip(`signal-audit-upload-${uploads.length + 1}`, label);
        uploads.push({ key, file: prepared.uploadFile.name, replaceExisting: options.replaceExisting });
        clips.set(key, options.replaceExisting ? [clip] : [...(clips.get(key) || []), clip]);
        window.dispatchEvent(new CustomEvent("play-clips-changed", { detail: { sig: key } }));
        return { clip };
      },
      async removeForSig(key, clipId) {
        removals.push({ key, clipId });
        const next = (clips.get(key) || []).filter(({ id }) => id !== clipId);
        clips.set(key, next);
        window.dispatchEvent(new CustomEvent("play-clips-changed", { detail: { sig: key } }));
        return { clips: next };
      },
    };
    plays = samplePlays.map((play) => ({ ...play }));
    filteredPlays = plays.slice();
    const board = _gpCreateEmptyBoard();
    board.assignments.Run = samplePlays.slice(0, 2);
    _gpSaveBoards({ [_gpActiveOpponentKey()]: board });
    _sigSelected = null;
    _sigSaveRecords([
      { componentType: "formation", compareKey: "trips", componentValue: "Trips", clipCount: 1, visibility: "published" },
      { componentType: "motion", compareKey: "orbit", componentValue: "Orbit", clipCount: 1, visibility: "draft", notes: "Orbit stays private" },
    ]);
  }, { bytes: clipBytes, samplePlays: testPlays });
  await goToTab(page, "signals");
}

const signalChip = (page, component) => page.locator(`.signals-chip[data-arg="${component}"]`);
const detail = (page) => page.getByRole("complementary", { name: "Signal detail" });
const dialog = (page, id) => page.locator(`#${id}`).getByRole("dialog");
const chooser = (page) => dialog(page, "signalUploadModalOverlay");
const review = (page) => dialog(page, "signalUploadReviewModalOverlay");
const watch = (page) => dialog(page, "signalClipModalOverlay");
const getRecord = (page, id) => page.evaluate((recordId) => storageManager.get(STORAGE_KEYS.SIGNALS, []).find((record) => record.id === recordId), id);

async function expectMutedLoop(video) {
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((node) => ({
    decoded: node.readyState >= 2 && node.videoWidth > 0,
    playing: !node.paused && node.currentTime > 0,
    loop: node.loop,
    muted: node.muted,
  }))).toEqual({ decoded: true, playing: true, loop: true, muted: true });
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Requires a disposable desktop workspace.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await seedSignals(page);
});

test("Signal categories report known clip coverage and let a coach clear a Game Plan exception", async ({ page }, testInfo) => {
  const categories = page.getByRole("main", { name: "Signal component categories" });
  for (const category of ["CORE", "TAGS", "BLOCKING", "MOTIONS"]) {
    await expect(categories.getByRole("heading", { name: category, exact: true })).toBeVisible();
  }
  const coverage = page.getByRole("region", { name: "Signal coverage report" });
  await expect(coverage.getByRole("heading", { name: "10% signal coverage" })).toBeVisible();
  await expect(coverage.locator(".signals-coverage-stats")).toContainText("1 covered");
  await expect(coverage.locator(".signals-coverage-stats")).toContainText("9 missing");
  await expect(coverage.locator(".signals-coverage-stats")).toContainText("1 drafts");
  const jet = signalChip(page, "motion|jet");
  await expect(jet).toContainText("2");
  await expect(jet).toHaveAttribute("title", /2 spelling variants grouped/);
  const gaps = page.locator(".signals-stat-warning strong");
  await expect(gaps).toHaveText("⚠ 6");
  await jet.click({ modifiers: ["Shift"] });
  await expect(jet).toHaveClass(/has-signal-exception/);
  await expect(jet.locator(".signals-gameplan-covered")).toHaveAttribute("aria-label", "No signal needed");
  await expect(gaps).toHaveText("⚠ 5");
  await expect.poll(() => getRecord(page, "motion:jet")).toMatchObject({ coverageStatus: { noSignalNeeded: true } });
  await jet.click({ modifiers: ["Shift"] });
  await expect(jet).toHaveClass(/needs-gameplan-signal/);
  await expect(gaps).toHaveText("⚠ 6");
  await jet.click({ modifiers: ["Meta"] });
  await expect(jet.locator(".signals-gameplan-covered")).toHaveAttribute("aria-label", "Covered on wristband");
  await jet.click({ modifiers: ["Shift", "Meta"] });
  await expect(jet.locator(".signals-gameplan-covered")).toHaveAttribute("aria-label", "No signal needed; covered on wristband");
  await jet.click({ modifiers: ["Shift", "Meta"] });
  await expect(gaps).toHaveText("⚠ 6");
  await signalChip(page, "personnel|11").press("Enter");
  await expect(detail(page).getByRole("heading", { name: "11", exact: true })).toBeVisible();
  await expect(detail(page)).toContainText(/handled as a Verbal \/ board cue/i);
  await expect(detail(page).getByRole("button", { name: "Upload Clip", exact: true })).toHaveCount(0);
  expect(await detail(page).evaluate((panel) => panel.scrollWidth)).toBeLessThanOrEqual(
    await detail(page).evaluate((panel) => panel.clientWidth + 1),
  );
  await page.screenshot({ path: testInfo.outputPath("signals-coverage-and-cue.png"), animations: "disabled", scale: "css" });
});

test("Signal upload and Watch dialogs dismiss from the keyboard and return focus to their origin", async ({ page }, testInfo) => {
  const missing = page.getByRole("region", { name: "Signal coverage report" }).getByRole("button", { name: /Alert/ });
  await missing.press("Enter");
  await expect(chooser(page)).toHaveAccessibleName("Alert");
  await expect(chooser(page).getByRole("button", { name: "Close signal upload" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toHaveCount(0);
  await expect(missing).toBeFocused();

  const trips = signalChip(page, "formation|trips");
  await trips.press("Enter");
  const watchCurrent = chooser(page).getByRole("button", { name: "Watch Current", exact: true });
  await watchCurrent.press("Enter");
  await expect(watch(page)).toHaveAccessibleName("Trips example");
  await expectMutedLoop(watch(page).locator("video"));
  await page.screenshot({ path: testInfo.outputPath("signals-watch.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(watch(page)).toHaveCount(0);
  await expect(watchCurrent).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chooser(page)).toHaveCount(0);
  await expect(trips).toBeFocused();
  await expect(detail(page).getByRole("heading", { name: "Trips", exact: true })).toBeVisible();
  const watchDetail = detail(page).getByRole("button", { name: "Watch", exact: true });
  await watchDetail.press("Enter");
  await expectMutedLoop(watch(page).locator("video"));
  await watch(page).getByRole("button", { name: "Close signal clip", exact: true }).click();
  await expect(watchDetail).toBeFocused();
});

test("Signal review plays source and final clip, retries and replaces only the selected clip", async ({ page }, testInfo) => {
  await signalChip(page, "motion|jet").press("Enter");
  const file = page.locator("#signalUploadClipFile");
  await file.setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("not a video") });
  await expect(page.locator(".toast.show")).toContainText("Choose a video file");
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await expect(chooser(page)).toBeVisible();
  await file.setInputFiles(sample);
  await expect(review(page)).toContainText("1.5s selected");
  await expectMutedLoop(review(page).locator("video"));
  await review(page).getByRole("button", { name: "Choose Different", exact: true }).click();
  await expect(chooser(page)).toHaveAccessibleName(/^jet$/i);
  await expect(review(page)).toHaveCount(0);
  await file.setInputFiles(sample);
  const preview = review(page).getByRole("button", { name: "Preview Final Clip", exact: true });
  await preview.press("Enter");
  const confirmUpload = review(page).getByRole("button", { name: "Upload This Clip", exact: true });
  await expect(confirmUpload).toBeFocused();
  await expect(review(page)).toContainText("1.5s final");
  await expectMutedLoop(review(page).locator("video"));
  await page.screenshot({ path: testInfo.outputPath("signals-final-preview.png"), animations: "disabled", scale: "css" });
  await page.evaluate(() => { window.signalAudit.failNextUpload = true; });
  await confirmUpload.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Fixture connection interrupted");
  await expect(confirmUpload).toBeFocused();
  await confirmUpload.press("Enter");
  await expect(chooser(page)).toContainText("1 clip attached");
  await chooser(page).getByRole("button", { name: "Details", exact: true }).click();
  await expect.poll(() => getRecord(page, "motion:jet")).toMatchObject({ visibility: "published", clipCount: 1, durationMs: 1500 });
  await detail(page).getByLabel("Notes").fill("Roll both hands before the snap");
  await detail(page).getByLabel("Visibility").selectOption("draft");
  await detail(page).getByRole("button", { name: "Save Details", exact: true }).press("Enter");
  await expect.poll(() => getRecord(page, "motion:jet")).toMatchObject({ visibility: "draft", notes: "Roll both hands before the snap" });

  await signalChip(page, "motion|jet").press("Enter");
  await file.setInputFiles({ name: "replacement.mp4", mimeType: "video/mp4", buffer: Buffer.from(clipBytes, "base64") });
  await preview.press("Enter");
  await confirmUpload.press("Enter");
  await expect(chooser(page)).toContainText("1 clip attached");
  await chooser(page).getByRole("button", { name: "Details", exact: true }).click();
  await expect(detail(page).locator(".signals-clip")).toHaveCount(1);
  await expect.poll(() => getRecord(page, "motion:jet")).toMatchObject({ visibility: "draft", clipCount: 1, notes: "Roll both hands before the snap" });
  expect(await page.evaluate(() => window.signalAudit.uploads)).toEqual([
    { key: "signals/motion/jet", file: "ui-qa-signal.mp4", replaceExisting: true },
    { key: "signals/motion/jet", file: "replacement.mp4", replaceExisting: true },
  ]);

  const remove = detail(page).getByRole("button", { name: "Delete", exact: true });
  await remove.press("Enter");
  const confirmation = page.getByRole("dialog", { name: "Delete Signal Clip", exact: true });
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remove).toBeFocused();
  expect(await page.evaluate(() => window.signalAudit.removals)).toEqual([]);
  await remove.press("Enter");
  await confirmation.getByRole("button", { name: "Delete Clip", exact: true }).click();
  await expect(detail(page)).toContainText("No clip attached yet.");
  await expect(detail(page).getByLabel("Notes")).toHaveValue("Roll both hands before the snap");
  await expect.poll(() => getRecord(page, "motion:jet")).toMatchObject({ visibility: "draft", clipCount: 0 });
  expect(await page.evaluate(() => window.signalAudit.removals)).toEqual([{ key: "signals/motion/jet", clipId: "signal-audit-upload-2" }]);
  await signalChip(page, "motion|orbit").press("Enter");
  await chooser(page).getByRole("button", { name: "Details", exact: true }).click();
  await expect(detail(page).getByLabel("Notes")).toHaveValue("Orbit stays private");
  await expect(detail(page).locator(".signals-clip")).toHaveCount(1);
});
