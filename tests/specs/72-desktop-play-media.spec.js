const { test, expect } = require("@playwright/test");
const { goToTab } = require("./helpers");
const { prepareMedia, verifyPlayback } = require("./play-media-fixtures");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses loopback media fixtures and a disposable desktop workspace.");
});

const bookRow = (page, call) => page.locator("#playbookTable tbody tr").filter({ hasText: call });
const clipDialog = (page) => page.getByRole("dialog", { name: "Video clip viewer" });
const tutorialDialog = (page) => page.getByRole("dialog", { name: "Tutorial video viewer" });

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
