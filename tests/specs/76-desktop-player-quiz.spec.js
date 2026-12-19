const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, timezoneId: "America/New_York" });

const teamId = "desktop-quiz-audit-team";
const releaseAt = "2026-12-09T13:00:00Z";
const rosterPlayer = { role: "player", username: "audit.quiz.player", label: "Audit Quiz Player", d1UserId: "audit-quiz-player", teamId };
const calls = [
  { id: "audit-quiz-counter", mediaId: "play:audit-quiz-counter", play: "Audit Quiz Counter", formation: "Trips", personnel: "11", type: "Run", reps: 3, respQ: "Ride the mesh and read the edge.", respH: "Lead through the frontside gap.", playerNotes: "Keep the exchange clean." },
  { id: "audit-quiz-flood", mediaId: "play:audit-quiz-flood", play: "Audit Quiz Flood", formation: "Doubles", personnel: "10", type: "Pass", reps: 2, respQ: "Set your feet outside the pocket.", respH: "Clear the flat at full speed." },
  { id: "audit-quiz-toss", mediaId: "play:audit-quiz-toss", play: "Audit Quiz Toss", formation: "Wing", personnel: "12", type: "Run", reps: 2, respQ: "Pitch before the edge closes.", respH: "Press the outside shoulder." },
];
const signalClip = fs.readFileSync(path.join(__dirname, "../fixtures/ui-qa-signal.mp4"));
const signals = ["Trips", "Doubles"].map((value) => ({
  componentType: "formation", componentValue: value, compareKey: value.toLowerCase(),
  clipKey: "signals/formation/" + value.toLowerCase(), clipCount: 1, visibility: "published",
}));

function buildRelease() {
  return {
    schema: "bcoffense.player-release/v1",
    release: { teamId, revision: "quiz-audit-r1", updatedAt: releaseAt },
    seasonName: "Desktop Quiz Season",
    team: { name: "Desktop Quiz Team" },
    playbook: calls,
    scripts: [
      { id: "audit-quiz-current", name: "Audit Current Practice", date: "2026-12-09", playerVisible: true, playerPublishedAt: releaseAt, savedAt: releaseAt, plays: calls },
      { id: "audit-quiz-previous", name: "Audit Previous Practice", date: "2026-12-08", playerVisible: true, savedAt: "2026-12-08T13:00:00Z", plays: calls.slice(1) },
      { id: "audit-quiz-thin", name: "Audit One Call", date: "2026-12-07", playerVisible: true, plays: calls.slice(0, 1) },
    ],
    gamePlanQuiz: {
      id: "audit-quiz-gameplan", title: "Audit Opponent Plan", bucketCount: 2,
      items: calls.slice(1).map((play, scriptIndex) => ({ play, scriptIndex, sourceBox: "First Down", period: "First Down" })),
    },
    signals,
    settings: {
      playerQuizSourceSettings: { "gameplan:audit-quiz-gameplan": { state: "available" } },
      playerSignalGameSettings: { minClipCount: 2, eligibleCategories: ["FORMATION"] },
    },
    media: { diagramMediaIds: [], diagrams: [], clipSigs: signals.map((item) => item.clipKey) },
  };
}

async function openPlayer(page) {
  const release = buildRelease();
  const syncPosts = [];
  await page.clock.setFixedTime(new Date("2026-12-09T17:15:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: rosterPlayer } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  await page.route("**/api/leaderboard/sync", (route) => {
    syncPosts.push(route.request().postData() || "");
    return route.fulfill({ status: 500, json: { error: "Practice attempts must stay on this device" } });
  });
  await page.route("**/api/leaderboard/summary?**", (route) => {
    const weekKey = new URL(route.request().url()).searchParams.get("weekKey");
    const board = (points) => ({
      rows: [{ name: "Audit Teammate", player: "Audit Teammate", rank: 1, points, totalPoints: points, quizPoints: points,
        rewardPoints: 0, attempts: 2, answered: 5, correct: 4, percent: 80 }],
      totals: {},
    });
    return route.fulfill({ json: { ok: true, summary: { weekKey, updatedAt: releaseAt, week: board(80), season: board(175) } } });
  });
  const clip = (sig) => release.media.clipSigs.includes(sig)
    ? [{ id: sig.split("/").at(-1), label: "Audit Formation Clip", duration: 1.5, contentType: "video/mp4", size: signalClip.length }]
    : [];
  await page.route((url) => url.pathname === "/clips/sigs", (route) => route.fulfill({ json: { ok: true, sigs: release.media.clipSigs } }));
  await page.route((url) => url.pathname === "/clips/manifest", (route) => {
    const sig = new URL(route.request().url()).searchParams.get("sig");
    return route.fulfill({ json: { ok: true, clips: clip(sig) } });
  });
  await page.route((url) => url.pathname === "/clips/batch-manifest", (route) => {
    const { sigs } = route.request().postDataJSON();
    return route.fulfill({ json: { manifests: Object.fromEntries(sigs.map((sig) => [sig, clip(sig)])) } });
  });
  await page.route((url) => url.pathname === "/clips/file", (route) => {
    const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || "");
    const contentType = "video/mp4";
    if (!range) return route.fulfill({ body: signalClip, contentType });
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), signalClip.length - 1) : signalClip.length - 1;
    return route.fulfill({
      status: 206, contentType, body: signalClip.subarray(start, end + 1),
      headers: { "Accept-Ranges": "bytes", "Content-Range": "bytes " + start + "-" + end + "/" + signalClip.length },
    });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await dismissFirstUse(page);
  return { syncPosts };
}

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop player release and local quiz receipts.");
});

const hub = (page) => page.locator("#playerQuizHubOverlay");
const localQuiz = (page) => page.locator("#scriptQuizOverlay");
const verifiedQuiz = (page) => page.locator("#authoritativeQuizOverlay");
const startLocal = (page) => hub(page).getByRole("button", { name: "Start local practice", exact: true });
const startVerified = (page) => hub(page).locator("#authoritativeQuizStartBtn");

test("Archived Quiz setup selects the exact Practice card and explains an unavailable one-call quiz", async ({ page }, testInfo) => {
  const { syncPosts } = await openPlayer(page);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "script");
  const archive = page.locator("#playerScriptLauncherList .player-practice-archive");
  await archive.locator(":scope > summary").press("Enter");
  const openStudyOptions = async (title) => {
    const card = archive.locator(".player-script-card").filter({
      has: page.locator(".player-script-card__title").getByText(title, { exact: true }),
    });
    await card.locator(".player-script-card__options > summary").press("Enter");
    return card.getByRole("button", { name: "Quiz setup", exact: true });
  };

  const oneCall = await openStudyOptions("Audit One Call");
  await expect(oneCall).toHaveAttribute("data-arg", "audit-quiz-thin");
  await oneCall.focus();
  await expect(oneCall).toBeFocused();
  await page.evaluate(() => renderPlayerScriptLauncher());
  await expect(oneCall).toBeFocused({ timeout: 3000 });
  await oneCall.press("Enter");
  await expect(page.locator(".toast.show", { hasText: "Coach has not opened that script quiz yet." })).toBeVisible();
  await expect(hub(page)).toBeHidden();
  await expect(page.locator("#script.panel.active")).toBeVisible();
  await expect(oneCall).toBeFocused();

  const previous = await openStudyOptions("Audit Previous Practice");
  await expect(previous).toHaveAttribute("data-arg", "audit-quiz-previous");
  await previous.press("Enter");
  await expect(page.locator("#quiz.panel.active")).toBeVisible();
  const choices = hub(page).locator("#playerQuizScriptPicker");
  await expect(choices.getByRole("button", { name: /Audit Previous Practice/ })).toHaveAttribute("aria-pressed", "true");
  await expect(choices.getByRole("button", { name: /Audit Current Practice/ })).toHaveAttribute("aria-pressed", "false");
  await expect(choices.getByRole("button", { name: /Audit One Call/ })).toBeDisabled();
  await hub(page).locator("#playerQuizModeGrid").getByRole("button", { name: /Know Your Job/ }).press("Enter");
  await expect(startLocal(page)).toBeEnabled();
  expect(syncPosts).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("archived-practice-quiz-setup.png"), animations: "disabled", scale: "css" });
});

test("Practice quiz keeps keyboard focus through setup, feedback, saved resume, and recap", async ({ page }, testInfo) => {
  const { syncPosts } = await openPlayer(page);
  await goToTab(page, "script");
  await page.locator("#playerScriptLauncherSection").getByRole("button", { name: "Quiz setup" }).first().press("Enter");
  await expect(hub(page)).toBeVisible();
  await expect(hub(page).locator("#playerQuizScriptPicker").getByRole("button", { name: /Audit One Call/ })).toBeDisabled();
  const previous = hub(page).locator("#playerQuizScriptPicker").getByRole("button", { name: /Audit Previous Practice/ });
  await previous.press("Enter");
  await expect(previous).toHaveAttribute("aria-pressed", "true");
  await expect(previous).toBeFocused();
  const current = hub(page).locator("#playerQuizScriptPicker").getByRole("button", { name: /Audit Current Practice/ });
  await current.press("Enter");
  await expect(current).toHaveAttribute("aria-pressed", "true");
  const job = hub(page).locator("#playerQuizModeGrid").getByRole("button", { name: /Know Your Job/ });
  await job.press("Enter");
  await expect(job).toHaveAttribute("aria-pressed", "true");
  await expect(job).toBeFocused();
  const position = hub(page).locator("#playerQuizPositionPicker").getByRole("button", { name: "Q", exact: true });
  await position.press("Enter");
  await expect(position).toHaveAttribute("aria-pressed", "true");
  await expect(position).toBeFocused();
  await startLocal(page).press("Enter");
  const quiz = localQuiz(page);
  const next = quiz.locator("#scriptQuizAnswer .sq-feedback-continue");
  await expect(quiz).toBeVisible();
  await expect(quiz).toContainText("Know Your Job");
  await expect(quiz.locator("#scriptQuizScenario")).toContainText(/Q responsibility|Q rule/);
  await quiz.locator(".script-quiz-choice[data-arg$='::correct']").press("Enter");
  await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
  await expect(next).toBeFocused();
  await next.press("Enter");
  await quiz.locator(".script-quiz-choice:not([data-arg$='::correct'])").first().press("Enter");
  await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Review this rep");
  await expect(next).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("practice-quiz-feedback.png"), animations: "disabled", scale: "css" });

  await page.keyboard.press("Escape");
  const pause = quiz.locator(".sq-exit-card");
  await expect(pause).toBeVisible();
  await expect(pause.getByRole("button", { name: "Pick up where left off" })).toBeFocused();
  await pause.getByRole("button", { name: "Save & Close", exact: true }).press("Enter");
  await expect(quiz).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toBeAttached();
  await goToTab(page, "quiz");
  await hub(page).locator("#playerQuizResumeSlot").getByRole("button", { name: "Resume", exact: true }).press("Enter");
  await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Review this rep");
  await next.press("Enter");
  for (let i = 0; i < 2; i++) {
    await quiz.locator(".script-quiz-choice[data-arg$='::correct']").press("Enter");
    await next.press("Enter");
  }
  const recap = quiz.locator(".sq-result-card");
  await expect(recap).toContainText("75%");
  await expect.poll(() => page.evaluate(() => {
    const attempts = storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, []);
    const result = attempts.at(-1);
    return { count: attempts.length, sourceId: result?.sourceId, mode: result?.quizMode, correct: result?.correct, wrong: result?.wrong, completed: result?.completed };
  })).toEqual({ count: 1, sourceId: "audit-quiz-current", mode: "job", correct: 3, wrong: 1, completed: true });
  expect(syncPosts).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("practice-quiz-recap.png"), animations: "disabled", scale: "css" });
  await assertNoHorizontalOverflow(page);
});

test("Released Game Plan and Signal sources offer the correct practice modes", async ({ page }, testInfo) => {
  await openPlayer(page);
  await goToTab(page, "quiz");
  const controls = hub(page);
  const gamePlan = controls.getByRole("button", { name: "Choose game plan", exact: true });
  await gamePlan.press("Enter");
  await expect(controls.locator("#playerQuizSelectGamePlanBtn")).toHaveAttribute("aria-pressed", "true");
  const check = controls.locator("#playerQuizModeGrid").getByRole("button", { name: /Game Plan Check/ });
  await check.press("Enter");
  await expect(check).toBeFocused();
  await expect(startVerified(page)).toBeEnabled();
  await startLocal(page).press("Enter");
  const quiz = localQuiz(page);
  await expect(quiz).toContainText("Game Plan Quiz");
  await expect(quiz.locator(".script-quiz-choice")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await quiz.getByRole("button", { name: "Save & Close", exact: true }).press("Enter");

  await controls.getByRole("button", { name: "Choose signals", exact: true }).press("Enter");
  await expect(controls.locator("#playerQuizSelectSignalsBtn")).toHaveAttribute("aria-pressed", "true");
  const study = controls.locator("#playerQuizModeGrid").getByRole("button", { name: /Signal Study/ });
  await study.press("Enter");
  await expect(study).toBeFocused();
  await expect(startVerified(page)).toBeDisabled();
  await expect(controls.locator("#authoritativeQuizLaunchStatus")).toContainText("Signals and homework do not change team standings");
  await startLocal(page).press("Enter");
  await expect(quiz).toContainText(/Signal Study/);
  await expect(quiz.locator(".script-quiz-choice")).toHaveCount(2);
  const video = quiz.locator("video").first();
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((element) => element.readyState)).toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: testInfo.outputPath("signal-study-quiz.png"), animations: "disabled", scale: "css" });
  await quiz.locator(".script-quiz-choice[data-arg$='::correct']").press("Enter");
  const continueButton = quiz.locator("#scriptQuizScenario .sq-feedback-continue");
  await expect(continueButton).toBeFocused();
  await continueButton.press("Enter");
  await expect(quiz.locator("#scriptQuizProgress")).toHaveText("2 / 2");
});

test("Verified quiz restores and retries a recorded session and keeps Week and Season keyboard accessible", async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  const responses = { starts: [], answers: [], completions: 0, recorded: false };
  const session = {
    id: "audit-verified-quiz", title: "Audit Verified Calls", total: 1, status: "active",
    sourceType: "script", sourceId: "audit-quiz-current", expiresAt: "2026-12-09T18:15:00Z",
  };
  await page.route("**/api/quiz-sessions**", (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    if (endpoint === "/api/quiz-sessions" && request.method() === "POST") {
      responses.starts.push(request.postDataJSON());
      return route.fulfill({ json: {
        ok: true, session, completeReady: responses.recorded,
        question: responses.recorded ? null : {
          ordinal: 1,
          prompt: { text: "Which published call uses Trips?", formation: "Trips", personnel: "11" },
          choices: [{ id: "audit-opaque-a", label: "Audit Quiz Counter" }, { id: "audit-opaque-b", label: "Audit Quiz Flood" }],
        },
      } });
    }
    if (endpoint.endsWith("/answers") && request.method() === "POST") {
      responses.answers.push(request.postDataJSON());
      if (responses.answers.length === 1) return route.fulfill({ status: 503, json: { error: "Answer receipt temporarily unavailable" } });
      responses.recorded = true;
      return route.fulfill({ json: { ok: true, session, completeReady: true, ordinal: 1, recorded: true } });
    }
    if (endpoint.endsWith("/complete") && request.method() === "POST") {
      responses.completions++;
      if (responses.completions === 1) return route.fulfill({ status: 503, json: { error: "Score receipt temporarily unavailable" } });
      return route.fulfill({ json: {
        ok: true, session: { ...session, status: "completed" },
        summary: { title: session.title, percent: 100, correct: 1, total: 1, totalPoints: 25 },
      } });
    }
    return route.fallback();
  });
  const { syncPosts } = await openPlayer(page);
  await goToTab(page, "quiz");
  await context.setOffline(true);
  await expect(startVerified(page)).toBeDisabled();
  await expect(hub(page).locator("#authoritativeQuizLaunchStatus")).toContainText("Offline");
  await expect(startLocal(page)).toBeEnabled();
  await context.setOffline(false);
  await expect(startVerified(page)).toBeEnabled();
  await startVerified(page).press("Enter");
  const quiz = verifiedQuiz(page);
  const picked = quiz.getByRole("button", { name: "Choice 1: Audit Quiz Counter" });
  await expect(quiz).toContainText("Which published call uses Trips?");
  await picked.press("Enter");
  await expect(quiz).toContainText("Retry your selected answer");
  await expect(picked).toBeFocused();
  await expect(quiz.getByRole("button", { name: "Choice 2: Audit Quiz Flood" })).toBeDisabled();
  await picked.press("Enter");
  const finish = quiz.getByRole("button", { name: "Finish verified quiz", exact: true });
  await expect(finish).toBeFocused();
  await expect(quiz).toContainText("All answers recorded");
  await expect(quiz).not.toContainText(/100%|25 verified points|that was correct/i);

  await page.keyboard.press("Escape");
  await expect(quiz).toBeHidden();
  await expect(startVerified(page)).toBeFocused();
  await expect(startVerified(page)).toHaveText("Resume verified quiz");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toBeAttached();
  await goToTab(page, "quiz");
  await expect(startVerified(page)).toBeEnabled();
  await startVerified(page).press("Enter");
  await expect(finish).toBeVisible();
  await finish.press("Enter");
  await expect(quiz).toContainText("Score receipt temporarily unavailable");
  await expect(finish).toBeFocused();
  await finish.press("Enter");
  const result = quiz.locator(".aqz-result-card");
  await expect(result).toContainText("100%");
  await expect(page.getByText("Score receipt temporarily unavailable", { exact: true })).toHaveCount(0);
  await expect(result.locator(".aqz-result-card__grid span", { hasText: "verified points" }).locator("strong")).toHaveText("25");
  const back = result.getByRole("button", { name: "Back to Quiz Center" });
  await expect(back).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("verified-quiz-receipt.png"), animations: "disabled", scale: "css" });

  expect(responses.starts).toHaveLength(2);
  for (const entry of responses.starts) expect(entry).toEqual({
    sourceType: "script", sourceId: "audit-quiz-current", idempotencyKey: expect.any(String),
  });
  expect(responses.answers).toEqual(Array(2).fill({ ordinal: 1, choiceId: "audit-opaque-a" }));
  expect(responses.completions).toBe(2);
  expect(syncPosts).toEqual([]);
  await back.press("Enter");
  await expect(quiz).toBeHidden();
  const standings = page.locator("#playerLeaderboardPage");
  await expect(standings).toContainText("Verified weekly board");
  await expect(standings).toContainText("80 pts");
  const season = standings.getByRole("button", { name: "Season", exact: true });
  await season.press("Enter");
  await expect(season).toHaveAttribute("aria-pressed", "true");
  await expect(season).toBeFocused();
  await expect(standings).toContainText("Verified season board");
  await expect(standings).toContainText("175 pts");
  const teammate = standings.getByRole("button", { name: /Audit Teammate/ }).first();
  await teammate.press("Enter");
  const profile = page.getByRole("dialog", { name: "Player leaderboard profile" });
  await expect(profile).toContainText("Audit Teammate");
  await page.keyboard.press("Escape");
  await expect(profile).toBeHidden();
  await expect(teammate).toBeFocused();
  const week = standings.getByRole("button", { name: "Week", exact: true });
  await week.press("Enter");
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(week).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("Quiz shares progress within a refresh and signal tabs keep keyboard focus", async ({ page }) => {
  await openPlayer(page);
  await goToTab(page, "quiz");
  const standings = page.locator("#playerLeaderboardPage");
  await expect(standings.locator(".signal-leaderboard-tabs")).toBeVisible();
  const counts = await page.evaluate(() => {
    const base = { sourceType: "signal", player: "Taylor", weekKey: _quizWeekKey(new Date()), answered: 5, correct: 4 };
    _savePlayerQuizAttempts([
      { ...base, quizMode: "signal-sprint", averageAnswerMs: 1500 },
      { ...base, quizMode: "signal-battle", averageReactionMs: 700 },
      { ...base, quizMode: "signal-heat", bestStreak: 3 },
    ]);
    const summarize = _summarizeQuizAttempts;
    const options = _getPlayerQuizScriptOptions;
    const calls = { summaries: 0, hubLists: 0 };
    try {
      _summarizeQuizAttempts = () => {
        calls.summaries++;
        return summarize();
      };
      _getPlayerQuizScriptOptions = (attempts) => {
        // The verified launcher independently checks eligibility without a snapshot.
        if (attempts) calls.hubLists++;
        return options(attempts);
      };
      renderQuizPage();
      return calls;
    } finally {
      _summarizeQuizAttempts = summarize;
      _getPlayerQuizScriptOptions = options;
    }
  });
  expect(counts).toEqual({ summaries: 1, hubLists: 1 });
  for (const [name, score] of [
    ["6 Seconds", "4 correct 0.7s avg 80%"],
    ["Heat Check", "3 streak 4 correct 80%"],
    ["Sprint", "4 correct 80% 1.5s avg"],
  ]) {
    const tab = standings.getByRole("button", { name, exact: true });
    await tab.press("Enter");
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    await expect(standings.locator(".signal-sprint-leader-row")).toHaveText(`#1 Taylor ${score}`);
  }
});
