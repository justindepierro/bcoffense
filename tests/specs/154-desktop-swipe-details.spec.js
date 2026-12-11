const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const coachNote = "Verify the staff-only alert with the coordinator.";
const playerNote = "Stay square through the first step.";
const details = (label, formation) => ({
  id: "swipe-" + label.toLowerCase(), formation, play: `Audit ${label}`,
  personnel: "11", type: "Run", motion: "Jet", protection: "Slide",
  preferredDown: "2nd", preferredDistance: "Medium", preferredHash: "Left",
  defFront: `${label} scout front`, practiceCoverage: `${label} practice look`,
  keyPlayer1: "Q", constraint1: `${label} check`, hitChart1: "A gap",
  respQ: `${label} Q assignment`, respF: `${label} F assignment`,
  respX: `${label} X assignment`, respZ: `${label} Z assignment`,
  respC: `${label} C assignment`, respLG: `${label} LG assignment`,
  respNotes: `${label} responsibility notes`, playerNotes: playerNote, notes: coachNote,
});
const counter = details("Counter", "Trips");
const power = details("Power", "Wing");
const view = (page) => page.locator("#playPresentationOverlay");
const panel = (page) => page.getByRole("dialog", { name: "Play detail", exact: true });
const detailToggle = (page) => view(page).locator("#playPresentationDetailBtn");
const panelClose = (page) => panel(page).getByRole("button", { name: "Close play detail", exact: true });
const scrollTop = (locator) => locator.evaluate((element) => element.scrollTop);

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop presentation on loopback.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

test("Details follows the selected coach slide and closes back to its toolbar control", async ({ page }, info) => {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(calls, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    filterPlays();
  }, [counter, power]);
  await goToTab(page, "playbook");
  const launch = page.getByRole("button", { name: /Present .*Audit Counter/ });
  await launch.click();
  await expect(view(page).locator("#playPresentationCounter")).toHaveText("1 / 2");
  await page.keyboard.press("1");
  await detailToggle(page).press("Enter");
  await expect(panel(page)).toBeVisible();
  await expect(detailToggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(panelClose(page)).toBeFocused();
  await expect(view(page)).toHaveAttribute("data-pp-mode", "minimum");
  await expect(panel(page).getByRole("region", { name: "Call Structure" })).toContainText("Audit Counter");
  await expect(panel(page).getByRole("region", { name: "Defensive Look" })).toContainText("Counter scout front");
  await expect(panel(page).getByRole("region", { name: "Coach notes" })).toContainText(coachNote);
  const body = panel(page).locator("#playPresentationDetailBody");
  const main = view(page).locator("#playPresentationBody");
  await expect.poll(() => body.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
  await page.keyboard.press("Tab");
  await expect(body).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => scrollTop(body)).toBeGreaterThan(100);
  await expect.poll(() => scrollTop(main)).toBe(0);
  await expect(view(page).locator("#playPresentationCounter")).toHaveText("1 / 2");
  await page.screenshot({ path: info.outputPath("details-scrolled.png"), animations: "disabled", scale: "css" });

  await page.keyboard.press("ArrowRight");
  await expect(view(page).locator("#playPresentationCounter")).toHaveText("2 / 2");
  await expect(panel(page).getByRole("region", { name: "Call Structure" })).toContainText("Audit Power");
  await expect(panel(page).getByRole("region", { name: "Player rules" })).toContainText("Power Q assignment");
  await expect(panel(page)).not.toContainText("Counter Q assignment");
  await expect.poll(() => scrollTop(body)).toBe(0);
  await page.screenshot({ path: info.outputPath("details-next-play.png"), animations: "disabled", scale: "css" });

  await panelClose(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(detailToggle(page)).toBeFocused();
  await expect(detailToggle(page)).toHaveAttribute("aria-pressed", "false");
  await detailToggle(page).click();
  await expect(panel(page)).toBeVisible();
  const fullscreen = view(page).locator("#playPresentationFullscreenBtn");
  await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
  await fullscreen.click();
  await expect(fullscreen).toHaveAttribute("aria-pressed", "false");
  await expect(panel(page)).toBeVisible();
  await fullscreen.click();
  await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
  await expect(panel(page)).toBeVisible();
  await panelClose(page).focus();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(view(page)).toBeVisible();
  await expect(detailToggle(page)).toBeFocused();
  await view(page).getByRole("button", { name: "Close presentation" }).click();
  await expect(launch).toBeFocused();
});

test("Published player study omits the coach Details drawer and retains player rules", async ({ page }, info) => {
  const { projectPlayerPlay } = await import("../../functions/_lib/player-release.js");
  const published = projectPlayerPlay(counter);
  const teamId = "swipe-details-audit";
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { role: "player", username: "swipe.player", d1UserId: "swipe-player", teamId },
  } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
    schema: "bcoffense.player-release/v1",
    release: { teamId, revision: "r1", updatedAt: "2026-12-11T12:00:00Z" },
    playbook: [published], scripts: [{
      id: "details-practice", name: "Details Practice", date: "2026-12-11", playerVisible: true,
      savedAt: "2026-12-11T12:00:00Z", plays: [published],
    }],
    signals: [], media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
  } } }));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.getByRole("button", { name: "Open Swipe View", exact: true }).press("Enter");
  await expect(view(page).locator("#playPresentationTitle")).toContainText("Audit Counter");
  await expect(view(page)).toHaveAttribute("data-pp-mode", "player");
  await expect(view(page).getByRole("button", { name: "Coaches", exact: true })).toBeHidden();
  await expect(detailToggle(page)).toBeHidden();
  await expect(panel(page)).toBeHidden();
  await expect(view(page)).toContainText("Counter Q assignment");
  await expect(view(page)).toContainText(playerNote);
  await expect(view(page)).not.toContainText("Counter scout front");
  await expect(view(page)).not.toContainText(coachNote);
  await page.screenshot({ path: info.outputPath("player-study.png"), animations: "disabled", scale: "css" });
});
