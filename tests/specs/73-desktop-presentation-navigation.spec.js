const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const calls = [
  { id: "presentation-counter", mediaId: "play:presentation-counter", formation: "Trips", play: "Audit Counter", type: "Run", personnel: "11", respQ: "Ride the first mesh", defFront: "Even front", deadVs: "Bear" },
  { id: "presentation-slide", mediaId: "play:presentation-slide", formation: "Wing", play: "Audit Slide", type: "Pass", personnel: "21", respF: "Check the edge" },
  { id: "presentation-screen", mediaId: "play:presentation-screen", formation: "Trips", play: "Audit Screen", type: "Pass", personnel: "11", respX: "Hold the screen block" },
];

const presenter = (page) => page.locator("#playPresentationOverlay");
const title = (page) => page.locator("#playPresentationTitle");
const position = (page) => page.locator("#playPresentationCounter");

async function expectSlide(page, name, counter) {
  await expect(title(page)).toContainText(name);
  await expect(position(page)).toHaveText(counter);
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop workspace and loopback fixtures.");

  const diagram = readFileSync(path.join(__dirname, "../../icons/icon-192.png"));
  const manifest = { ok: true, published: true, available: true, contentType: "image/png", version: "presentation-v1", size: diagram.length };
  await page.route((url) => url.pathname === "/images/manifest", (route) => route.fulfill({ json: manifest }));
  await page.route((url) => url.pathname === "/images/batch-manifest", (route) => {
    const { sigs } = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true, manifests: Object.fromEntries(sigs.map((sig) => [sig, manifest])) } });
  });
  await page.route((url) => url.pathname === "/images/file", (route) => route.fulfill({ body: diagram, contentType: "image/png" }));
  await page.route("**/api/threads/**", (route) => route.fulfill({ json: { ok: true, thread: { total: 0 }, posts: [] } }));

  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async (fixture) => {
    plays = fixture;
    await storageManager.setPlaybook(fixture);
    invalidatePlaybookRuntimeIndex();
    script = [
      { isSeparator: true, label: "First Team", id: 200 },
      { ...fixture[0], originalPlayId: fixture[0].id, id: 201 },
      { ...fixture[1], originalPlayId: fixture[1].id, id: 202 },
      { isSeparator: true, label: "Red Zone", id: 203 },
      { ...fixture[2], originalPlayId: fixture[2].id, id: 204 },
    ];
    document.getElementById("scriptName").value = "Audit Friday Practice";
    filterPlays();
    renderScript();
  }, calls);
});

test("Playbook presentation stays in the filtered plays and applies keyboard modes and position locking", async ({ page }, testInfo) => {
  await goToTab(page, "playbook");
  const search = page.locator("#searchPlay");
  await search.fill("Trips");
  await expect(page.locator("#playbookTable tbody tr")).toHaveCount(2);
  const row = page.locator("#playbookTable tbody tr").filter({ hasText: "Audit Counter" });
  await row.click();
  const launch = page.getByRole("button", { name: "Present selected play" });
  await launch.click();
  await expectSlide(page, "Audit Counter", "1 / 2");
  await expect(presenter(page).getByRole("button", { name: "Previous play" })).toBeDisabled();

  await page.keyboard.press("2");
  await expect(presenter(page)).toHaveAttribute("data-pp-mode", "player");
  const q = presenter(page).getByRole("button", { name: "Q", exact: true });
  const f = presenter(page).getByRole("button", { name: "F", exact: true });
  await expect(q).toHaveAttribute("aria-pressed", "true");
  await f.press("Enter");
  await expect(f).toHaveAttribute("aria-pressed", "true");
  await expect(f).toBeFocused();
  await q.press("Enter");
  await page.keyboard.press("l");
  await expect(q).toBeFocused();
  await expect(page.locator(".pp-position-lock-btn")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("PageDown");
  await expectSlide(page, "Audit Screen", "2 / 2");
  await expect(presenter(page).getByRole("button", { name: "Q", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("l");
  await expect(presenter(page).getByRole("button", { name: "X", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(presenter(page).getByRole("button", { name: "Next play" })).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expectSlide(page, "Audit Screen", "2 / 2");

  await page.keyboard.press("3");
  await expect(presenter(page)).toHaveAttribute("data-pp-mode", "coaches");
  await expect(presenter(page)).toContainText("Hold the screen block");
  await page.keyboard.press("1");
  await expect(presenter(page)).toHaveAttribute("data-pp-mode", "minimum");
  await page.keyboard.press("PageUp");
  await expectSlide(page, "Audit Counter", "1 / 2");
  await page.screenshot({ path: testInfo.outputPath("filtered-playbook-presentation.png"), animations: "disabled", scale: "css" });
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(presenter(page)).toBeHidden();
  await expect(launch).toBeFocused();
  await expect(search).toHaveValue("Trips");
});

test("Script row, Present All, and Field card return to their original practice controls", async ({ page }, testInfo) => {
  await goToTab(page, "script");
  const all = page.getByRole("button", { name: "Present All", exact: true });
  const openScreen = page.getByRole("button", { name: /Open player study view for .*Audit Screen/ });
  const scriptTitle = page.locator("#scriptName");
  const source = page.locator("#playPresentationSource");

  await scriptTitle.focus();
  await openScreen.click();
  await expectSlide(page, "Audit Screen", "3 / 3");
  await expect(source).toHaveText("Audit Friday Practice · Red Zone");
  await presenter(page).getByRole("button", { name: "Previous play" }).click();
  await expectSlide(page, "Audit Slide", "2 / 3");
  await expect(source).toHaveText("Audit Friday Practice · First Team");
  await presenter(page).getByRole("button", { name: "Next play" }).click();
  await presenter(page).getByRole("button", { name: "Start this script over" }).click();
  await expectSlide(page, "Audit Counter", "1 / 3");
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(openScreen).toBeFocused();

  await scriptTitle.focus();
  await all.click();
  await expectSlide(page, "Audit Counter", "1 / 3");
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(all).toBeFocused();

  await page.getByRole("button", { name: "Field", exact: true }).click();
  const fieldCall = page.locator("#scriptPlays .script-item:not(.period-header)").filter({ hasText: "Audit Slide" });
  const fieldPresent = fieldCall.locator(".script-present-btn");
  await fieldCall.getByText(/Audit Slide/).first().click();
  await expectSlide(page, "Audit Slide", "2 / 3");
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(fieldPresent).toBeFocused();
  await expect(page.locator("#script")).toHaveAttribute("data-controls-mode", "field");
  await expect(scriptTitle).toHaveValue("Audit Friday Practice");
  await page.screenshot({ path: testInfo.outputPath("field-view-return-focus.png"), animations: "disabled", scale: "css" });
  await fieldPresent.press("Enter");
  await expectSlide(page, "Audit Slide", "2 / 3");
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(fieldPresent).toBeFocused();
});

test("Fullscreen Setup keeps keyboard focus and Starting play switches every slide-specific surface", async ({ page }, testInfo) => {
  await goToTab(page, "playbook");
  const row = page.locator("#playbookTable tbody tr").filter({ hasText: "Audit Counter" });
  const launch = row.getByRole("button", { name: /Present .*Audit Counter/ });
  await launch.click();
  await expectSlide(page, "Audit Counter", "1 / 3");
  const fullScreen = page.locator("#playPresentationFullscreenBtn");
  await expect(fullScreen).toHaveAttribute("aria-pressed", "true");
  await fullScreen.click();
  await expect(fullScreen).toHaveAttribute("aria-pressed", "false");
  await fullScreen.click();
  await expect(fullScreen).toHaveAttribute("aria-pressed", "true");

  await page.locator("#playPresentationZoomIn").click();
  await expect(page.locator("#playPresentationZoomReset")).toHaveText("150%");
  await page.locator("#playPresentationDetailBtn").click();
  const detail = page.locator("#playPresentationDetailBody");
  await expect(detail).toContainText("Ride the first mesh");
  await page.locator("#playPresentationDiscBtn").click();
  const discussion = page.locator("#ppDiscDrawerTitle");
  await expect(discussion).toContainText("Audit Counter");

  const setupButton = page.locator("#playPresentationSetupBtn");
  await setupButton.click();
  const setup = page.getByRole("dialog", { name: "Presentation setup" });
  const setupClose = setup.getByRole("button", { name: "Close setup" });
  await expect(setupClose).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(setup.getByRole("button", { name: "Light", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(setupClose).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expectSlide(page, "Audit Counter", "1 / 3");
  const reverse = setup.getByRole("button", { name: "Reverse" });
  await reverse.press("Enter");
  await expect(reverse).toHaveAttribute("aria-pressed", "true");
  await expect(reverse).toBeFocused();
  await expectSlide(page, "Audit Counter", "3 / 3");
  await setup.getByLabel("Starting play").selectOption({ label: "2. Wing Audit Slide" });
  await expectSlide(page, "Audit Slide", "2 / 3");
  await expect(detail).toContainText("Check the edge");
  await expect(discussion).toContainText("Audit Slide");
  await expect(page.locator("#playPresentationZoomReset")).toHaveText("100%");
  await expect(presenter(page).locator(".pp-diagram-canvas")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("fullscreen-presentation-setup.png"), animations: "disabled", scale: "css" });

  await page.keyboard.press("Escape");
  await expect(setup).toBeHidden();
  await expect(setupButton).toBeFocused();
  await expectSlide(page, "Audit Slide", "2 / 3");
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(presenter(page)).toBeHidden();
  await expect(launch).toBeFocused();
});

test("Setup preferences survive reopening and auto-advance gives a full interval after a manual move", async ({ page }) => {
  await goToTab(page, "playbook");
  const launch = page.locator("#playbookTable tbody tr").filter({ hasText: "Audit Counter" })
    .getByRole("button", { name: /Present .*Audit Counter/ });
  await launch.click();
  await expectSlide(page, "Audit Counter", "1 / 3");
  const setupButton = page.locator("#playPresentationSetupBtn");
  const setup = page.getByRole("dialog", { name: "Presentation setup" });
  const dark = setup.getByRole("button", { name: "Dark", exact: true });
  const autoAdvance = setup.getByLabel("Auto-advance");
  await page.keyboard.press("3");
  const sections = [
    ["Call structure", ".pp-coach-section-call"],
    ["Defensive look", ".pp-coach-section-defense"],
    ["Player rules", ".pp-coach-section-rules"],
    ["Coaching points & notes", ".pp-coach-section-tools"],
  ];
  for (const [, section] of sections) await expect(presenter(page).locator(section)).toBeVisible();
  await setupButton.click();
  for (const [label, section] of sections) {
    await setup.getByRole("checkbox", { name: new RegExp(label, "i") }).uncheck();
    await expect(presenter(page).locator(section)).toHaveCount(0);
  }
  await dark.press("Enter");
  await expect(dark).toBeFocused();
  await expect(presenter(page)).toHaveAttribute("data-pp-theme", "dark");
  await page.clock.install();
  await autoAdvance.selectOption("5");
  await setup.getByRole("button", { name: "Close setup" }).click();

  await page.clock.fastForward(3000);
  await presenter(page).getByRole("button", { name: "Next play" }).click();
  await expectSlide(page, "Audit Slide", "2 / 3");
  await page.clock.fastForward(2300);
  await expectSlide(page, "Audit Slide", "2 / 3");
  await page.clock.fastForward(2900);
  await expectSlide(page, "Audit Screen", "3 / 3");
  await page.clock.fastForward(10_000);
  await expectSlide(page, "Audit Screen", "3 / 3");
  await presenter(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(launch).toBeFocused();

  await launch.click();
  await setupButton.click();
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  for (const [label] of sections) await expect(setup.getByRole("checkbox", { name: new RegExp(label, "i") })).not.toBeChecked();
  await expect(autoAdvance).toHaveValue("5");
  await autoAdvance.selectOption("0");
  await setup.getByRole("button", { name: "Close setup" }).click();
  await page.clock.fastForward(10_000);
  await expectSlide(page, "Audit Counter", "1 / 3");
});

test("Reverse starts Present All at the last source row, preserves explicit rows and restores Minimum", async ({ page }) => {
  await goToTab(page, "script");
  const all = page.getByRole("button", { name: "Present All", exact: true });
  await all.click();
  await page.locator("#playPresentationSetupBtn").click();
  await page.getByRole("button", { name: "Reverse", exact: true }).click();
  await expectSlide(page, "Audit Counter", "3 / 3");
  await page.getByRole("button", { name: "Close setup" }).click();
  await page.locator("#playPresentationClose").click();
  await all.click();
  await expectSlide(page, "Audit Screen", "1 / 3");
  await page.locator("#playPresentationClose").click();
  await page.evaluate(() => openScriptPresentation(2));
  await expectSlide(page, "Audit Slide", "2 / 3");
  await page.keyboard.press("1");
  expect(await page.evaluate(() => {
    capturePlayPresentationResume();
    const saved = sessionStorage.getItem(PLAY_PRESENTATION_RESUME_KEY);
    closePlayPresentation();
    sessionStorage.setItem(PLAY_PRESENTATION_RESUME_KEY, saved);
    return restorePlayPresentationResume();
  })).toBe(true);
  await expectSlide(page, "Audit Slide", "2 / 3");
  await expect(presenter(page)).toHaveAttribute("data-pp-mode", "minimum");
});

test("Restart re-arms auto-advance after the last interval has elapsed", async ({ page }) => {
  await page.clock.install();
  await page.evaluate(() => {
    openScriptPresentation(4);
    setPlayPresentationAutoAdvance(5);
  });
  await page.clock.fastForward(6000);
  await expectSlide(page, "Audit Screen", "3 / 3");
  await page.locator("#playPresentationNext").click();
  await page.clock.fastForward(4700);
  await expectSlide(page, "Audit Counter", "1 / 3");
  await page.clock.fastForward(600);
  await expectSlide(page, "Audit Slide", "2 / 3");
});

test("Clean View hides the coach slide, drawers and scores until exit", async ({ page }) => {
  await page.evaluate(() => openScriptPresentation(1));
  await expect(presenter(page)).toContainText("Bear");
  await page.locator("#playPresentationDetailBtn").click();
  await page.locator("#playPresentationDiscBtn").click();
  await page.locator("#playPresentationCleanBtn").click();
  await page.keyboard.press("3");
  await expect(presenter(page).locator(".pp-projection .pp-diagram-canvas")).toBeVisible();
  await expect(page.locator("#playPresentationBody")).not.toContainText("Bear");
  await expect(page.locator("#playPresentationDetailPanel")).toBeHidden();
  await expect(page.locator("#ppDiscDrawer")).toBeHidden();
  await expect(page.locator(".pp-readiness-score-rail")).toHaveCount(0);
  await page.locator("#playPresentationCleanBtn").click();
  await expect(presenter(page)).toHaveAttribute("data-pp-mode", "coaches");
  await expect(page.locator("#playPresentationBody")).toContainText("Bear");
});

test("Late media cannot cover mode buttons or truncate the coach headline", async ({ page }) => {
  await page.evaluate(() => {
    // Keep this layout sweep in the resizable in-app window.
    document.getElementById("playPresentationOverlay").requestFullscreen = undefined;
    script[1].play = "Texas Flood Y Cross Alert Bubble";
    script[1].formation = "Trips Right Tight";
    script[1].motion = "Jet";
    script[1].protection = "Half Slide";
    openScriptPresentation(1);
  });
  for (const media of [false, true]) {
    await page.evaluate((available) => {
      playClips.hasForPlay = playVideos.hasForPlay = () => available;
      getSignalCountForPlay = () => available ? 2 : 0;
      renderPlayPresentation();
    }, media);
    await expect(page.locator("#playPresentationDownload")).toBeVisible();
    for (const width of [800, 900, 1024, 1152, 1280, 1440]) {
      await page.setViewportSize({ width, height: 768 });
      await expect.poll(() => page.evaluate(() => {
        const buttons = [...document.querySelectorAll(".pp-header button")].filter(b => b.offsetWidth);
        return buttons.filter(b => {
          const r = b.getBoundingClientRect();
          return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }).map(b => b.id || b.innerText);
      })).toEqual([]);
      expect(await page.locator(".pp-coach-call").evaluate(e => e.scrollWidth <= e.clientWidth &&
        e.scrollHeight <= e.clientHeight + 1)).toBe(true);
    }
  }
});

test("Home and End navigate in presentation order without overriding modified keys or setup", async ({ page }) => {
  await page.evaluate(() => {
    openScriptPresentation(2);
    setPlayPresentationOrder("reverse");
  });
  await page.keyboard.press("Control+End");
  await expectSlide(page, "Audit Slide", "2 / 3");
  await page.keyboard.press("Home");
  await expectSlide(page, "Audit Screen", "1 / 3");
  await page.keyboard.press("End");
  await expectSlide(page, "Audit Counter", "3 / 3");
  await page.locator("#playPresentationSetupBtn").click();
  await page.locator("#playPresentationStartSelect").focus();
  await page.keyboard.press("Control+Home");
  await expect(page.locator("#playPresentationSetup")).toBeVisible();
});

test("a late screen wake lock is released without disturbing the reopened presenter", async ({ page }) => {
  await page.evaluate(() => {
    const requests = [];
    window.wakeReleases = [];
    Object.defineProperty(navigator, "wakeLock", { value: {
      request: () => new Promise(resolve => requests.push(resolve)),
    } });
    window.grantWake = index => {
      const lock = new EventTarget();
      lock.release = async () => {
        window.wakeReleases.push(index);
        lock.dispatchEvent(new Event("release"));
      };
      requests[index](lock);
    };
    openScriptPresentation(1);
  });
  const wake = page.locator("#playPresentationWakeBtn");
  await wake.click();
  await page.locator("#playPresentationClose").click();
  await page.evaluate(() => openScriptPresentation(2));
  await wake.click();
  await page.evaluate(() => window.grantWake(1));
  await expect(wake).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => window.grantWake(0));
  expect(await page.evaluate(() => window.wakeReleases)).toEqual([0]);
  await expect(wake).toHaveAttribute("aria-pressed", "true");
  await page.locator("#playPresentationClose").click();
  expect(await page.evaluate(() => window.wakeReleases)).toEqual([0, 1]);
});
