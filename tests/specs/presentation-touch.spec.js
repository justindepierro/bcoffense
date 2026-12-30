const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

const calls = [
  { id: "outside", mediaId: "play:outside", formation: "Trips", play: "Sweep", respQ: "Read the edge." },
  { id: "inside", mediaId: "play:inside", formation: "Wing", play: "Counter", respQ: "Ride the mesh." },
];

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !info.project.use.hasTouch, "Local touch projects");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await page.evaluate((fixture) => {
    plays = fixture;
    filteredPlays = plays.slice();
    script = fixture.map((play, index) => ({ ...play, originalPlayId: play.id, id: index + 1 }));
    storageManager.set(STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED, true);
    openScriptPresentation();
    dismissPlayPresentationProjectorPrompt();
  }, calls);
});

test("navigation survives late media and rotation, and More stays reachable", async ({ page }) => {
  await page.evaluate(() => {
    playClips.hasForPlay = playVideos.hasForPlay = () => true;
    getSignalCountForPlay = () => 2;
    renderPlayPresentation();
  });
  const more = page.locator("#playPresentationMore");
  for (const [width, height] of [[320, 568], [568, 320], [393, 852], [810, 1080], [1080, 810]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => {
      const buttons = [...document.querySelectorAll(".pp-header button")].filter((el) => el.offsetWidth);
      return buttons.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth ||
          !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }).map((el) => el.id || el.textContent);
    })).toEqual([]);
    await more.tap();
    await expect(page.locator("#playPresentationClipsBtn")).toBeVisible();
    await expect(page.locator("#playPresentationTools")).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(more).toHaveAttribute("aria-expanded", "false");
  }
  await more.tap();
  await page.locator(".pp-split input").press("ArrowRight");
  await expect(page.locator("#playPresentationOverlay")).toHaveCSS("--pp-split", "60%");
  await page.locator("#playPresentationSetupBtn").tap();
  await expect(page.locator("#playPresentationSetup")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
});

test("study progress and interrupted routes follow the exact play", async ({ page }) => {
  await page.evaluate(() => setPlayPresentationMode("player"));
  const progress = page.locator(".pp-player-progress-track");
  await expect(progress).toHaveAttribute("aria-valuenow", "1");
  expect(await progress.evaluate((el) => el.firstElementChild.offsetWidth / el.offsetWidth)).toBeCloseTo(0.5, 1);
  await page.evaluate(() => {
    document.getElementById("playPresentationBody").scrollTop = 400;
    movePlayPresentation(1);
  });
  await expect(progress).toHaveAttribute("aria-valuenow", "2");
  expect(await page.locator("#playPresentationBody").evaluate((el) => el.scrollTop)).toBe(0);
  const result = await page.evaluate(() => {
    function resume() {
      capturePlayPresentationResume();
      const saved = sessionStorage.getItem(PLAY_PRESENTATION_RESUME_KEY);
      closePlayPresentation();
      sessionStorage.setItem(PLAY_PRESENTATION_RESUME_KEY, saved);
      restorePlayPresentationResume();
      return [playPresentationState.items[playPresentationState.index].play.play, playPresentationState.items.length];
    }
    setPlayPresentationOrder("reverse");
    const reverse = resume();
    closePlayPresentation();
    activeScriptSaveId = "friday";
    activeScriptSavedAt = "2026-12-18T10:00:00Z";
    script.push({ ...script[0] });
    openScriptPresentation(2);
    resume();
    const occurrence = playPresentationState.items[playPresentationState.index].sourceIndex;
    closePlayPresentation();
    openPlayPresentation([{ play: plays[1], number: 1 }], 0, "playbook");
    return [reverse, occurrence, resume()];
  });
  expect(result).toEqual([["Counter", 2], 2, ["Counter", 1]]);
  await page.evaluate(() => {
    closePlayPresentation();
    openPlayPresentation(getPlayPresentationItemsFromPlaybook(), 1, "team-stream");
  });
  await expect(page.locator("#playPresentationNext")).toBeDisabled();
  await expect(page.locator(".pp-player-navigation-actions")).toHaveCount(0);
  await expect(page.locator("#playPresentationClose")).toHaveAccessibleName("Back to Bulletin Board");
});

test("horizontal ink and a second finger cannot advance a slide", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Native touch sequence via Chromium input");
  await page.setViewportSize({ width: 1194, height: 834 });
  await page.clock.install();
  await page.evaluate(() => {
    playImages.ensureDisplayReadinessForPlay = async () => ({
      status: "ready", url: new URL("/icons/icon-192.png", location.href).href,
    });
    setPlayPresentationMode("minimum");
  });
  await expect(page.locator(".pp-diagram-canvas")).toBeVisible();
  await page.evaluate(() => {
    setPlayPresentationTelestrator(true);
    setPlayPresentationAutoAdvance(5);
  });
  const canvas = page.locator(".pp-telestrator-canvas");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  const session = await page.context().newCDPSession(page);
  const point = (fraction, id = 0) => ({ x: box.x + box.width * fraction, y: box.y + box.height / 2, id });
  const send = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  await send("touchStart", point(0.75));
  await send("touchMove", point(0.35));
  await send("touchEnd");
  await page.clock.fastForward(6000);
  expect(await page.evaluate(() => [playPresentationState.index, playPresentationTeleStrokes.length])).toEqual([0, 1]);
  await page.evaluate(() => setPlayPresentationTelestrator(false));
  await send("touchStart", point(0.75));
  await send("touchStart", point(0.75), point(0.4, 1));
  await send("touchEnd");
  await page.clock.fastForward(4000);
  await expect(page.locator("#playPresentationCounter")).toHaveText("1 / 2");
  await page.clock.fastForward(1200);
  await expect(page.locator("#playPresentationCounter")).toHaveText("2 / 2");
});

test("More shares the current diagram as an image file and respects cancellation", async ({ page }) => {
  await page.evaluate(() => {
    playImages.ensureDisplayReadinessForPlay = async () => ({ url: "/icons/icon-192.png" });
    Object.defineProperties(navigator, {
      canShare: { value: ({ files }) => files[0] instanceof File },
      share: { value: async ({ files }) => {
        const [file] = files;
        window.sharedDiagram = [file.name, file.type, file.size > 0];
        throw new DOMException("Cancelled", "AbortError");
      } },
    });
    renderPlayPresentation();
  });
  const downloads = [];
  page.on("download", (download) => downloads.push(download));
  await page.locator("#playPresentationMore").tap();
  await page.getByRole("button", { name: "Download Image" }).tap();
  await expect.poll(() => page.evaluate(() => window.sharedDiagram)).toEqual(["Trips-Sweep.png", "image/png", true]);
  await page.locator("#playPresentationMore").tap();
  await expect(page.locator("#playPresentationDownload")).toBeVisible();
  expect(downloads).toHaveLength(0);
});

test("diagram gestures keep the focal point, reject drags and pause playback until fit", async ({ page }) => {
  await page.clock.install();
  await page.evaluate(() => {
    playImages.ensureDisplayReadinessForPlay = async () => ({ url: "/icons/icon-192.png" });
    setPlayPresentationMode("minimum");
  });
  const diagram = page.locator(".pp-diagram-canvas");
  await expect(diagram).toBeVisible();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
  // Dispatch exact touch sequences so WebKit and Chromium use the same timing.
  const gesture = (steps) => diagram.evaluate((canvas, steps) => {
    const r = canvas.parentElement.getBoundingClientRect();
    const event = (type, points) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const touches = points.map(x => ({ clientX: r.left + r.width * x, clientY: r.top + r.height / 2 }));
      Object.assign(e, { touches: type === "touchend" ? [] : touches, changedTouches: touches });
      canvas.dispatchEvent(e);
    };
    event("touchstart", steps[0]);
    for (const move of steps.slice(1)) event("touchmove", move);
    event("touchend", steps[steps.length - 1]);
  }, steps);
  const reset = page.locator("#playPresentationZoomReset");
  await gesture([[0.2]]);
  await gesture([[0.8]]);
  await expect(reset).toHaveText("100%");
  await page.clock.fastForward(400);
  await gesture([[0.4], [0.45]]);
  await gesture([[0.45]]);
  await expect(reset).toHaveText("100%");
  await page.clock.fastForward(400);
  await page.evaluate(() => setPlayPresentationAutoAdvance(5));
  await gesture([[0.75]]);
  await gesture([[0.75]]);
  await expect(reset).toHaveText("250%");
  const anchor = () => diagram.evaluate(canvas => {
    const image = canvas.getBoundingClientRect();
    const frame = canvas.parentElement.getBoundingClientRect();
    return (image.left + image.width * 0.75 - frame.left) / frame.width;
  });
  expect(await anchor()).toBeCloseTo(0.75, 1);
  await page.clock.fastForward(8000);
  await expect(page.locator("#playPresentationCounter")).toHaveText("1 / 2");
  await page.evaluate(() => resetPlayPresentationZoom());
  await gesture([[0.65, 0.85], [0.55, 0.95]]);
  await expect(reset).toHaveText("200%");
  expect(await anchor()).toBeCloseTo(0.75, 1);
  await page.evaluate(() => resetPlayPresentationZoom());
  await page.clock.fastForward(4900);
  await expect(page.locator("#playPresentationCounter")).toHaveText("1 / 2");
  await page.clock.fastForward(200);
  await expect(page.locator("#playPresentationCounter")).toHaveText("2 / 2");
});

test("marked-up JPG uses the phone share sheet and cancellation does not download", async ({ page }) => {
  await page.evaluate(() => {
    playImages.ensureDisplayReadinessForPlay = async () => ({ url: "/icons/icon-192.png" });
    Object.defineProperties(navigator, {
      canShare: { value: ({ files }) => files[0] instanceof File },
      share: { value: async ({ files: [file] }) => {
        window.markedFile = [file.name, file.type, file.size > 0];
        throw new DOMException("Cancelled", "AbortError");
      } },
    });
    setPlayPresentationMode("minimum");
  });
  const downloads = [];
  page.on("download", d => downloads.push(d));
  await page.locator("#playPresentationTeleBtn").tap();
  await page.locator(".pp-telestrator-canvas").tap();
  await page.locator("#playPresentationTeleExport").tap();
  await expect.poll(() => page.evaluate(() => window.markedFile)).toEqual(["Trips-Sweep-telestration.jpg", "image/jpeg", true]);
  await expect(page.locator("#playPresentationTeleUndo")).toBeEnabled();
  expect(downloads).toHaveLength(0);
});
