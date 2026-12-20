const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, timezoneId: "America/New_York" });

const teamId = "desktop-player-workspace-audit";
const today = "2026-12-09";
const publishedAt = "2026-12-09T12:00:00Z";
const coachNote = "Keep the lead option in view.";
const counter = { id: "audit-counter", mediaId: "play:audit-counter", play: "Audit Counter", formation: "Trips", personnel: "11", type: "Run", playerNotes: coachNote, motion: "Jet" };
const power = { id: "audit-power", mediaId: "play:audit-power", play: "Audit Power", formation: "Trips", personnel: "12", type: "Run" };
const toss = { id: "audit-toss", mediaId: "play:audit-toss", play: "Audit Toss", formation: "Wing", personnel: "11", type: "Run" };
const imageBytes = fs.readFileSync(path.join(__dirname, "../../icons/icon-192.png"));
const clipBytes = fs.readFileSync(path.join(__dirname, "../fixtures/ui-qa-signal.mp4"));
const jetSig = "signals/motion/jet";
const tripsSig = "signals/formation/trips";

function signal(componentType, componentValue, visibility = "published") {
  const compareKey = componentValue.toLowerCase();
  return {
    id: componentType + ":" + compareKey,
    componentType, componentValue, compareKey, visibility, clipCount: 1,
    clipKey: "signals/" + componentType + "/" + compareKey,
    notes: componentType === "motion" ? "Start this motion on the first call." : "",
  };
}

function buildRelease(revision = "r1") {
  const updatedAt = revision === "r1" ? publishedAt : "2026-12-09T15:00:00Z";
  return {
    schema: "bcoffense.player-release/v1",
    release: { teamId, revision, updatedAt },
    seasonName: "Desktop Audit Season",
    team: { name: "Desktop Audit Team" },
    playbook: [counter, power, toss],
    scripts: [
      { id: "today-practice", name: revision === "r1" ? "Today's Walkthrough" : "Revised Walkthrough", date: today,
        playerVisible: true, savedAt: updatedAt, playerPublishedAt: updatedAt, updatedAt,
        plays: [{ ...counter, scriptPreShift: "Hag", reps: 3 }, { ...power, reps: 2 }] },
      { id: "archive-practice", name: "Previous Morning Practice", date: "2026-12-08",
        playerVisible: true, savedAt: "2026-12-08T12:00:00Z", plays: [{ ...toss, reps: 3 }] },
      { id: "unpublished", name: "Unpublished Staff Practice", date: today,
        playerVisible: false, savedAt: updatedAt, plays: [{ ...toss, reps: 3 }] },
    ],
    signals: [signal("formation", "Trips"), signal("motion", "Jet"), signal("formation", "Wing", "draft")],
    media: { diagramMediaIds: [counter.mediaId], diagrams: [], clipSigs: [jetSig, tripsSig] },
  };
}

function sendRange(route, bytes, contentType) {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || "");
  const headers = { "Accept-Ranges": "bytes" };
  if (!range) return route.fulfill({ body: bytes, contentType, headers });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
  headers["Content-Range"] = "bytes " + start + "-" + end + "/" + bytes.length;
  return route.fulfill({ status: 206, body: bytes.subarray(start, end + 1), contentType, headers });
}

async function openPlayer(page, state = { release: buildRelease() }) {
  await page.clock.setFixedTime(new Date("2026-12-09T17:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true,
    user: { role: "player", username: state.username || "audit.player", d1UserId: state.username || "audit-player", teamId },
  } }));
  await page.route("**/player/release", async (route) => {
    const pendingResponse = state.pendingResponse;
    if (pendingResponse) await pendingResponse;
    if (state.offlineRelease) return route.abort("internetdisconnected");
    if (!state.release) return route.fulfill({ status: 404, json: { error: "No release" } });
    return route.fulfill({ json: { ok: true, release: state.release } });
  });
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  const manifest = (sig) => {
    const published = state.release?.media?.diagramMediaIds?.includes(sig) ?? false;
    return { ok: true, published, available: published, version: "audit-v1",
      contentType: "image/png", size: imageBytes.length };
  };
  await page.route((url) => url.pathname === "/images/manifest", (route) => {
    if (state.failDiagramManifest) return route.fulfill({ status: 503, json: { ok: false } });
    return route.fulfill({ json: manifest(new URL(route.request().url()).searchParams.get("sig")) });
  });
  await page.route((url) => url.pathname === "/images/batch-manifest", (route) => {
    const { sigs } = route.request().postDataJSON();
    state.diagramBatches?.push({ sigs, failed: Boolean(state.failDiagramManifest) });
    if (state.failDiagramManifest) return route.fulfill({ status: 503, json: { ok: false } });
    return route.fulfill({ json: { manifests: Object.fromEntries(sigs.map((sig) => [sig, manifest(sig)])) } });
  });
  await page.route((url) => url.pathname === "/images/file", (route) => sendRange(route, imageBytes, "image/png"));
  await page.route((url) => url.pathname === "/clips/sigs", (route) => route.fulfill({
    json: { ok: true, sigs: state.release?.media.clipSigs || [] },
  }));
  await page.route((url) => url.pathname === "/clips/manifest", (route) => {
    const sig = new URL(route.request().url()).searchParams.get("sig");
    if (state.failSignal && sig === jetSig) return route.fulfill({ status: 503, json: { ok: false, error: "Unavailable" } });
    const clips = sig === jetSig && state.release?.media.clipSigs.includes(sig) ? [
      { id: "audit-jet", label: "Jet Motion Clip", duration: 1.5, size: clipBytes.length, contentType: "video/mp4" },
    ] : [];
    return route.fulfill({ json: { ok: true, clips } });
  });
  await page.route((url) => url.pathname === "/clips/file", (route) => sendRange(route, clipBytes, "video/mp4"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await dismissFirstUse(page);
  return state;
}

test.beforeEach(async ({}, testInfo) => {
  const projects = testInfo.title.startsWith("Phone ") ? ["webkit-iphone", "phone-narrow"] : ["chromium-desktop", "desktop-webkit"];
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !projects.includes(testInfo.project.name),
    "Uses an isolated player release.");
});

const home = (page) => page.locator("#playerDashboardHome");
const dailyPractice = (page) => home(page).locator('[data-daily-task="practice"]');
const presentation = (page) => page.locator("#playPresentationOverlay");
const book = (page) => page.locator("#playbook");

test("Home checks and retries the release before opening the exact published practice", async ({ page }, testInfo) => {
  const state = await openPlayer(page, { release: null });
  const waiting = home(page).getByRole("region", { name: "Coach updates" });
  await expect(waiting).toContainText("No practice is published");
  await goToTab(page, "script");
  await expect(page.locator("#playerScriptLauncherList")).toContainText("No team practice script has been published yet.");
  await goToTab(page, "dashboard");

  let finish;
  state.pendingResponse = new Promise((resolve) => { finish = resolve; });
  state.offlineRelease = true;
  await waiting.getByRole("button", { name: "Check now" }).press("Enter");
  try {
    const checking = waiting.getByRole("button", { name: "Checking..." });
    await expect(checking).toBeVisible();
    await expect(checking).toBeFocused();
    await expect(checking).toBeDisabled();
  } finally {
    state.pendingResponse = null;
    finish();
  }
  const retry = waiting.getByRole("button", { name: "Retry" });
  await expect(waiting).toContainText("Update check paused");
  await expect(retry).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("player-home-retry.png"), animations: "disabled", scale: "css" });

  state.offlineRelease = false;
  state.release = buildRelease();
  await retry.press("Enter");
  const openPractice = dailyPractice(page).getByRole("button", { name: "Open practice" });
  await expect(openPractice).toBeFocused();
  await expect(dailyPractice(page)).toContainText("Today's Walkthrough");
  await openPractice.press("Enter");
  await expect(page.locator("#playerScriptNowTitle")).toHaveText("Today's Walkthrough");
  const practice = page.locator("#script.panel.active");
  await expect(practice.getByRole("button", { name: "Add play" })).toHaveCount(0);
  await expect(page.locator("#playerScriptLauncherList")).not.toContainText("Unpublished Staff Practice");
  await practice.getByRole("button", { name: "Open Swipe View", exact: true }).press("Enter");
  await expect(presentation(page).locator("#playPresentationTitle")).toContainText("HAG →");
  await expect(presentation(page).locator("#playPresentationTitle")).toContainText("Audit Counter");
  await expect(presentation(page).locator("#playPresentationCounter")).toHaveText("1 / 2");
  await presentation(page).getByRole("button", { name: /close presentation/i }).click();
  await expect(presentation(page)).toBeHidden();
  await page.waitForFunction(() => !document.fullscreenElement);
  await expect(practice).toBeVisible();
  const archive = practice.locator(".player-practice-archive");
  const archiveSummary = archive.locator(":scope > summary");
  await archiveSummary.press("Enter");
  await expect(archive).toHaveAttribute("open", "");
  await page.evaluate(() => renderPlayerScriptLauncher());
  await expect(archive).toHaveAttribute("open", "");
  await expect(archiveSummary).toBeFocused();
  await archive.getByRole("button", { name: "Open practice", exact: true }).press("Enter");
  await expect(presentation(page).locator("#playPresentationTitle")).toContainText("Audit Toss");
  await expect(presentation(page).locator("#playPresentationCounter")).toHaveText("1 / 1");
  await presentation(page).getByRole("button", { name: /close presentation/i }).click();
  await expect(page.locator("#playerScriptNowTitle")).toHaveText("Previous Morning Practice");
  await assertNoHorizontalOverflow(page);
});

test("Practice review is usable by players, survives reload, and tracks the current version", async ({ page }, testInfo) => {
  const state = await openPlayer(page);
  const review = home(page).getByRole("button", { name: /mark practice reviewed/i });
  await expect(review).toBeVisible();
  await expect(page.getByTestId("tab-callsheet")).toBeHidden();
  await review.press("Enter");
  const reviewed = home(page).locator(".player-ready-confirmed");
  await expect(reviewed).toHaveText(/Reviewed on this device/);
  await expect(reviewed).toBeFocused();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toBeAttached();
  await expect(reviewed).toBeVisible();
  await expect(review).toHaveCount(0);

  await page.setViewportSize({ width: 1180, height: 680 });
  const details = home(page).locator('[data-home-details="practice"]');
  await details.locator("summary").press("Enter");
  await expect(details).toHaveAttribute("open", "");
  state.release = buildRelease("r2");
  const check = details.getByRole("button", { name: "Check for coach updates" });
  await check.press("Enter");
  await expect(dailyPractice(page)).toContainText("Revised Walkthrough");
  await expect(review).toBeVisible();
  await expect(reviewed).toHaveCount(0);
  await expect(details).toHaveAttribute("open", "");
  await expect(check).toBeFocused();
  await expect(home(page).locator(".player-home-refresh")).toHaveCount(0);
  await review.press("Enter");
  await expect(reviewed).toBeVisible();
  const sticky = home(page).locator("#playerStickyBar");
  await expect(sticky).toHaveClass(/is-visible/);
  await expect.poll(() => sticky.evaluate((element) => {
    const panel = element.closest("#dashboard");
    const bar = element.getBoundingClientRect();
    const reviewStatus = panel.querySelector(".player-ready-confirmed").getBoundingClientRect();
    const pinnedOffset = Math.abs(bar.top - panel.getBoundingClientRect().top);
    return pinnedOffset <= parseFloat(getComputedStyle(panel).paddingTop) + 2 && reviewStatus.top >= bar.bottom - 1;
  })).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("player-practice-reviewed.png"), animations: "disabled", scale: "css" });
  await assertNoHorizontalOverflow(page);
  state.username = "other.audit.player";
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toBeAttached();
  await expect(review).toBeVisible();
  await expect(reviewed).toHaveCount(0);
});

for (const practice of [
  { route: "featured", id: "today-practice", title: "Today's Walkthrough", firstPlay: counter, count: "1 / 2", comment: "Current practice landmark" },
  { route: "archived", id: "archive-practice", title: "Previous Morning Practice", firstPlay: toss, count: "1 / 1", comment: "Previous practice landmark" },
]) {
  test(`Practice Questions opens the exact ${practice.route} packet and returns to its control`, async ({ page }, testInfo) => {
    const release = buildRelease();
    release.playbook = release.playbook.map((play) => ({ ...play, _id: play.id }));
    release.scripts = release.scripts.map((record) => ({
      ...record, plays: record.plays.map((play) => ({ ...play, _id: play.id })),
    }));
    const requestedThreads = [];
    await page.route((url) => [counter.id, power.id, toss.id].some((id) => url.pathname === `/api/threads/${id}`), (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-1);
      if (route.request().method() !== "GET") throw new Error("Questions should only read the selected discussion");
      requestedThreads.push(id);
      return route.fulfill({ json: {
        ok: true, thread: { id: `thread-${id}`, total: 1 }, hasMore: false, posts: [{
          id: `comment-${id}`, body: id === practice.firstPlay.id ? practice.comment : `Discussion for ${id}`,
          postType: "comment", authorName: "Fixture coach", authorRole: "coach", createdAt: 1796817600,
          moderationStatus: "approved", replies: [], reactions: [],
        }],
      } });
    });
    await openPlayer(page, { release });
    await goToTab(page, "script");
    const list = page.locator("#playerScriptLauncherList");
    const presenter = presentation(page);
    const close = presenter.getByRole("button", { name: "Close presentation", exact: true });
    const card = list.locator(".player-script-card").filter({
      has: page.locator(".player-script-card__title").getByText(practice.title, { exact: true }),
    });
    if (practice.route === "archived") {
      await list.getByRole("button", { name: "Open Swipe View", exact: true }).press("Enter");
      await expect(presenter.locator("#playPresentationTitle")).toContainText(counter.play);
      await close.click();
      await expect(presenter).toBeHidden();
      await page.waitForFunction(() => !document.fullscreenElement);
      await list.locator(".player-practice-archive > summary").press("Enter");
      const studyOptions = card.locator(".player-script-card__options");
      await studyOptions.locator("summary").press("Enter");
      await expect(studyOptions).toHaveAttribute("open", "");
    }
    const questions = card.getByRole("button", { name: "Questions", exact: true });
    await expect(questions).toHaveAttribute("data-arg", practice.id);
    if (practice.route === "archived") await questions.click();
    else await questions.press("Enter");

    await expect(page.locator("#playerScriptNowTitle")).toHaveText(practice.title);
    await expect(presenter.locator("#playPresentationTitle")).toContainText(practice.firstPlay.play);
    await expect(presenter.locator("#playPresentationCounter")).toHaveText(practice.count);
    const drawer = presenter.getByRole("dialog", { name: "Play discussion", exact: true });
    await expect(drawer.locator("#ppDiscDrawerTitle")).toContainText(practice.firstPlay.play);
    await expect(drawer.locator(`[data-post-id="comment-${practice.firstPlay.id}"]`)).toContainText(practice.comment);
    await expect(drawer.getByRole("button", { name: "Close discussion", exact: true })).toBeFocused();
    expect(requestedThreads).toEqual([practice.firstPlay.id]);
    await page.screenshot({ path: testInfo.outputPath(`practice-questions-${practice.route}.png`), animations: "disabled", scale: "css" });

    await drawer.getByRole("button", { name: "Close discussion", exact: true }).press("Enter");
    await expect(drawer).toBeHidden();
    await expect(presenter.locator("#playPresentationDiscBtn")).toBeFocused();
    await close.press("Enter");
    await expect(presenter).toBeHidden();
    await page.waitForFunction(() => !document.fullscreenElement);
    await expect(questions).toBeFocused({ timeout: 3000 });
    await page.evaluate(() => renderPlayerScriptLauncher());
    await expect(questions).toBeFocused();
    await expect(questions).toHaveAttribute("data-arg", practice.id);
  });
}

test("Player Playbook keeps combined results, pressed states, and filter focus", async ({ page }, testInfo) => {
  await openPlayer(page);
  await goToTab(page, "playbook");
  const summary = book(page).locator("#playerPlaybookSummary");
  const quickNotes = summary.getByRole("button", { name: "Coach Notes", exact: true });
  await expect(book(page).getByRole("button", { name: /Add Play/i })).toHaveCount(0);
  await quickNotes.press("Enter");
  await expect(summary).toContainText("1 showing");
  await expect(quickNotes).toHaveAttribute("aria-pressed", "true");
  await expect(quickNotes).toBeFocused();
  await quickNotes.press("Enter");
  await expect(summary).toContainText("3 showing");

  const personnel = summary.getByRole("button", { name: "Personnel", exact: true });
  await personnel.click();
  const filter = page.getByRole("dialog", { name: "Filter plays" });
  const group = (key) => filter.locator('[data-filter-group="' + key + '"]');
  await expect(group("personnel")).toBeVisible();
  await expect(filter.getByRole("button", { name: "Close filters" })).toBeFocused();
  await group("personnel").getByRole("button", { name: "11", exact: true }).press("Enter");
  await expect(filter.getByRole("button", { name: "Show 2 plays" })).toBeVisible();
  await group("formation").getByRole("button", { name: "Trips", exact: true }).press("Enter");
  await expect(filter.getByRole("button", { name: "Show 1 play" })).toBeVisible();
  await group("study").getByRole("button", { name: "Has Diagram" }).press("Enter");
  await expect(filter.getByRole("button", { name: "Show 1 play" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filter).toBeHidden();
  await expect(personnel).toBeFocused();
  const results = book(page).locator("#playbookTable tbody tr[data-idx]");
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("Audit Counter");

  const mainFilter = summary.getByRole("button", { name: "Filters", exact: true });
  await mainFilter.press("Enter");
  await expect(group("study").getByRole("button", { name: "Has Diagram" })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: testInfo.outputPath("player-playbook-filters.png"), animations: "disabled", scale: "css" });
  await filter.getByRole("button", { name: "Show 1 play" }).press("Enter");
  await expect(presentation(page).locator("#playPresentationTitle")).not.toContainText("HAG →");
  await expect(presentation(page).locator("#playPresentationTitle")).toContainText("Audit Counter");
  await presentation(page).getByRole("button", { name: /close presentation/i }).click();
  await expect(mainFilter).toBeFocused();

  await book(page).getByRole("textbox", { name: /Search plays/i }).fill("no such call");
  await expect(book(page).getByText("No plays match your filters.").filter({ visible: true }).first()).toBeVisible();
  await mainFilter.press("Enter");
  await expect(filter.getByRole("button", { name: "Show 0 plays" })).toBeDisabled();
  await filter.getByRole("button", { name: "Clear Filters" }).press("Enter");
  await expect(filter.getByRole("button", { name: "Show 3 plays" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(summary).toContainText("3 showing");
  await expect(mainFilter).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("Player Playbook retries the diagram summary and keeps its published diagram filter", async ({ page }, info) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  const state = await openPlayer(page, { release: buildRelease(), failDiagramManifest: true, diagramBatches: [] });
  await goToTab(page, "playbook");
  const summary = book(page).locator("#playerPlaybookSummary");
  const diagrams = summary.getByRole("button", { name: "Diagrams", exact: true });
  const retry = summary.getByRole("button", { name: "Retry Diagrams", exact: true });
  const rows = book(page).locator("#playbookTable tbody tr[data-idx] .play-cell strong");
  const sigs = [counter.mediaId, power.mediaId, toss.mediaId];

  await expect(retry).toBeVisible();
  await diagrams.press("Enter");
  await expect(summary).toContainText("Diagram check unavailable");
  await expect(summary).toContainText("3 showing");
  await expect(rows).toHaveText([counter.play, power.play, toss.play]);
  await expect(diagrams).toHaveAttribute("aria-pressed", "true");
  expect(state.diagramBatches).toContainEqual({ sigs, failed: true });
  await page.screenshot({ path: info.outputPath("player-diagrams-retry.png"), animations: "disabled", scale: "css" });

  state.failDiagramManifest = false;
  await retry.press("Enter");
  await expect(retry).toHaveCount(0);
  await expect(summary).not.toContainText("Diagram check unavailable");
  await expect(summary).toContainText("1 diagram ready");
  await expect(summary).toContainText("1 showing");
  await expect(rows).toHaveText([counter.play]);
  await expect(diagrams).toHaveAttribute("aria-pressed", "true");
  await expect(summary.getByRole("button", { name: "Filters", exact: true })).toBeFocused();
  const recoveredBatches = state.diagramBatches.filter(({ failed }) => !failed);
  expect(recoveredBatches.length).toBeGreaterThan(0);
  for (const batch of recoveredBatches) expect(batch.sigs).toEqual(sigs);
  await page.screenshot({ path: info.outputPath("player-diagrams-recovered.png"), animations: "disabled", scale: "css" });
});

test("Desktop Signals retries a clip list, plays published video, and removes withdrawn detail", async ({ page }, testInfo) => {
  const state = await openPlayer(page, { release: buildRelease(), failSignal: true });
  await goToTab(page, "signals");
  const signals = page.locator("#signalsApp");
  const detail = signals.locator(".signals-detail");
  const jet = signals.getByRole("button", { name: /Jet/ });
  const trips = signals.getByRole("button", { name: /Trips/ });
  await expect(jet).toBeVisible();
  await expect(signals.getByRole("button", { name: /Wing|Upload Clip|Save Details|Delete/ })).toHaveCount(0);
  await expect(detail).toContainText("Clip list unavailable.");
  await expect(detail).toContainText("Start this motion");
  const retry = detail.getByRole("button", { name: "Retry clip list" });
  await expect(retry).toBeVisible();
  state.failSignal = false;
  await retry.press("Enter");
  const watch = detail.getByRole("button", { name: "Watch" });
  await expect(watch).toBeFocused();
  await watch.press("Enter");
  const viewer = page.getByRole("dialog", { name: "Jet Motion Clip" });
  const player = viewer.locator("video");
  await expect(viewer).toBeVisible();
  await expect.poll(() => player.evaluate((media) => media.currentTime)).toBeGreaterThan(0.05);
  await page.screenshot({ path: testInfo.outputPath("player-signal-watch.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(watch).toBeFocused();
  await trips.press("Enter");
  await expect(trips).toBeFocused();
  await expect(detail).toContainText("No published clip available.");

  await jet.press("Enter");
  await expect(detail.getByRole("button", { name: "Watch" })).toBeVisible();
  state.release = { ...buildRelease("r2"), signals: [], media: { ...state.release.media, clipSigs: [] } };
  const applied = await page.evaluate(() => new Promise((resolve) => {
    document.addEventListener("player-release-background-checked", (event) => resolve(event.detail.revision), { once: true });
    window.dispatchEvent(new Event("focus"));
  }));
  expect(applied).toBe("r2");
  await expect(jet).toHaveCount(0);
  await expect(detail).toContainText("No published signals yet.");
  await expect(detail).not.toContainText("Start this motion");
  await assertNoHorizontalOverflow(page);
});

test("Phone Signals opens published video and shows one message when withdrawn", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const state = await openPlayer(page);
  await goToTab(page, "signals");
  const signals = page.locator("#signalsApp");
  const jet = signals.locator(".signals-chip", { hasText: "Jet" });
  await expect(jet).toBeVisible();
  await expect(signals.getByText(/No published signals yet|Wing/)).toHaveCount(0);
  await jet.tap();
  const modal = page.locator("#signalClipModalOverlay");
  await expect(modal.locator("video")).toBeVisible();
  await expect.poll(() => modal.locator("video").evaluate(video => video.readyState)).toBeGreaterThan(0);
  state.release = { ...buildRelease("r2"), signals: [], media: { ...state.release.media, clipSigs: [] } };
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(modal).toBeHidden();
  await expect(signals.locator(".signals-chip, .signals-category")).toHaveCount(0);
  await expect(signals.getByText("No published signals yet.", { exact: true })).toHaveCount(1);
  await expect(signals.getByText("No published signals yet.", { exact: true })).toBeInViewport();
  await assertNoHorizontalOverflow(page);
  await goToTab(page, "script");
  await expect(page.locator("#playerScriptLauncherList")).toContainText("Revised Walkthrough");
  await goToTab(page, "quiz");
  await expect(page.locator("#quiz.panel.active")).toBeVisible();
});

test("Phone diagrams defer distant cards across visits and respect changed availability", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const release = buildRelease();
  release.playbook = Array.from({ length: 50 }, (_, i) => ({
    ...counter, id: "call-" + i, mediaId: "play:call-" + i, play: "Practice call " + i,
  }));
  release.media.diagramMediaIds = release.playbook.map(play => play.mediaId);
  const files = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/images/file") files.push(url.searchParams.get("sig"));
  });
  await openPlayer(page, { release });
  await goToTab(page, "playbook");
  const media = page.locator("#pbCards [data-pb-thumb-idx]");
  await expect(media).toHaveCount(50);
  await expect(media.first()).toHaveClass(/is-loaded/);
  await expect(media.last()).not.toHaveClass(/is-loaded/);
  expect(files).not.toContain("play:call-49");
  // Simulate a fully warm cache. Count actual thumbnail render requests, not
  // metadata lookups, and keep the regular canvas renderer in the loop.
  await page.evaluate((url) => {
    const api = window.playImages;
    const render = api.renderSmartDiagramImage;
    window.thumbCalls = [];
    api.getCachedRemoteManifestForPlay = () => ({ published: true, available: true });
    api.urlFor = () => url;
    api.renderSmartDiagramImage = (img, ...args) => {
      const media = img.closest("[data-pb-thumb-idx]");
      if (media) window.thumbCalls.push(media.dataset.pbThumbIdx);
      return render(img, ...args);
    };
  }, "data:image/png;base64," + imageBytes.toString("base64"));
  for (let visit = 0; visit < 2; visit++) {
    await goToTab(page, "dashboard");
    await page.evaluate(() => { window.thumbCalls = []; });
    await goToTab(page, "playbook");
    await expect(media.first().locator("canvas")).toBeVisible();
    const calls = await page.evaluate(() => window.thumbCalls);
    console.log("warm visit", visit, "canvas renders", calls.length);
    expect(calls).not.toContain("49");
    expect(calls.length).toBeLessThan(12);
  }
  // Skipped cards acquire their real height as they approach the viewport.
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
    await expect(media.last()).toBeInViewport({ timeout: 500 });
  }).toPass({ timeout: 5000 });
  await expect(media.last().locator("canvas")).toBeVisible();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    window.playImages.getCachedRemoteManifestForPlay = () => ({ status: "offline" });
    renderPlaybook();
  });
  await expect(media.first().locator("canvas")).toBeVisible();
  await page.evaluate(() => {
    window.playImages.getCachedRemoteManifestForPlay = () => ({ status: "unauthorized" });
    renderPlaybook();
  });
  await expect(media.first()).toHaveAttribute("data-pb-diagram-state", "auth-required");
  await expect(media.first().locator("img")).toBeHidden();
  await page.evaluate(() => {
    window.playImages.getCachedRemoteManifestForPlay = () => ({ status: "unpublished", published: false });
    renderPlaybook();
  });
  await expect(media.last()).toHaveAttribute("data-pb-diagram-state", "unpublished");
  await expect(media.last().locator("img")).toBeHidden();

  // A response that returns after a role change cannot paint the old card.
  await page.evaluate(() => {
    const api = window.playImages;
    const url = api.urlFor();
    api.urlFor = () => null;
    api.getCachedRemoteManifestForPlay = () => ({ published: true, available: true });
    api.ensureDisplayReadinessForPlay = () => new Promise(resolve => {
      (window.pendingDiagrams ||= []).push(() => resolve({ status: "ready", url }));
    });
    renderPlaybook();
  });
  await expect(media.first()).toHaveAttribute("data-pb-thumb-loading", "true");
  await page.evaluate(() => {
    const user = window.getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...user, role: "coach" });
    window.pendingDiagrams.forEach(finish => finish());
  });
  await expect(media.first()).toHaveAttribute("data-pb-thumb-loading", "false");
  await expect(media.first().locator("img")).toBeHidden();
  await expect(media.first().locator("canvas")).toHaveCount(0);
});
