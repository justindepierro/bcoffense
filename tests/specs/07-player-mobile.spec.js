// @ts-check
/**
 * Player mobile experience checks.
 *
 * These seed player-visible practice data and API responses so the test covers
 * the real player journey, not just an empty shell.
 */
const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse, assertNoHorizontalOverflow } = require("./helpers");
const path = require("path");
const fs = require("fs");

const SCREENSHOTS_DIR = path.join(__dirname, "..", "screenshots");

async function modelDiscussionKeyboard(page, open) {
  await page.evaluate((keyboardOpen) => {
    const viewport = window.visualViewport;
    if (keyboardOpen) Object.defineProperties(viewport, {
      height: { configurable: true, value: 320 },
      offsetTop: { configurable: true, value: 22 },
      pageTop: { configurable: true, get: () => window.scrollY + 22 },
    });
    else for (const property of ["height", "offsetTop", "pageTop"]) Reflect.deleteProperty(viewport, property);
    viewport.dispatchEvent(new Event("resize"));
  }, open);
  await expect(page.locator("body")).toHaveAttribute("data-keyboard-open", String(open));
}

async function expectDiscussionFieldAboveKeyboard(field) {
  await expect.poll(() => field.evaluate((textarea) => {
    const bounds = textarea.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport.pageTop - window.scrollY;
    return Math.min(bounds.top - top, top + viewport.height - bounds.bottom);
  })).toBeGreaterThanOrEqual(-1);
}

const PLAYER_PLAYS = [
  {
    type: "Run",
    personnel: "11",
    formation: "Trips Rt",
    play: "Buck Sweep",
    basePlay: "Buck",
    preferredDown: "1",
    preferredDistance: "Medium",
    keyPlayerName1: "Lucas",
    playerNotes: "Coach says: watch the force defender first, then ask about your landmark if it changes.",
  },
  {
    type: "Pass",
    personnel: "10",
    formation: "Doubles",
    play: "Verts",
    basePlay: "Verts",
    preferredDown: "3",
    preferredDistance: "Long",
    keyPlayerName1: "Marco",
  },
];

async function seedPlayerPractice(page) {
  await page.evaluate((samplePlays) => {
    const today = new Date().toISOString().slice(0, 10);
    const savedScript = {
      id: "player-script-today",
      name: "Friday Walkthrough",
      date: today,
      playerVisible: true,
      savedAt: new Date().toISOString(),
      plays: [
        {
          isSeparator: true,
          id: "period-1",
          label: "Team",
          minutes: 10,
          color: "#f59e0b",
        },
        ...samplePlays.map((play, index) => ({
          ...play,
          id: `play-${index + 1}`,
          reps: index + 1,
          respQ: index === 0 ? "Secure the edge and finish through contact." : "Win vertical leverage.",
          respNotes: index === 0 ? "If force folds inside, climb now. If they widen, pin and call it out." : "",
          playerNotes: index === 0 ? "Coach says: watch the force defender first, then ask about your landmark if it changes." : "",
        })),
      ],
    };

    if (typeof storageManager !== "undefined") {
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [savedScript]);
      storageManager.set(STORAGE_KEYS.TEAM_NAME, "Burke Catholic Eagles");
      storageManager.set(STORAGE_KEYS.MOTD, "Bring your wristband and know the first two calls.");
    }
    if (typeof plays !== "undefined") plays = samplePlays.map((play) => ({ ...play }));
    if (typeof filteredPlays !== "undefined") filteredPlays = plays.slice();
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
    if (typeof renderPlayerScriptLauncher === "function") renderPlayerScriptLauncher();
    if (typeof showTab === "function") showTab("dashboard");
  }, PLAYER_PLAYS);
}

async function seedFirstPracticeDiagram(page) {
  await page.evaluate(async () => {
    if (!window.playImages || typeof playSignature !== "function") return;
    const savedScripts = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
    const practicePlay = savedScripts?.[0]?.plays?.find((item) => item && !item.isSeparator);
    const playbookPlay = typeof plays !== "undefined" && Array.isArray(plays) ? plays[0] : null;
    if (!practicePlay && !playbookPlay) return;

    await playImages.ready();
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#d8dee8";
    ctx.lineWidth = 2;
    for (let x = 48; x < canvas.width; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 48; y < canvas.height; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }
    ctx.fillStyle = "#0f1f45";
    ctx.font = "bold 42px Arial";
    ctx.fillText("TRIPS RT BUCK SWEEP", 48, 76);
    ctx.strokeStyle = "#1d4ed8";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(190, 326);
    ctx.bezierCurveTo(320, 190, 455, 190, 590, 300);
    ctx.stroke();
    ctx.strokeStyle = "#16a34a";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(180, 420);
    ctx.lineTo(730, 420);
    ctx.stroke();
    const dataUrl = canvas.toDataURL("image/png");
    const signatures = [practicePlay, playbookPlay]
      .filter(Boolean)
      .map((play) => playSignature(play))
      .filter(Boolean);
    const uniqueSignatures = [...new Set(signatures)];
    try {
      await playImages.ready();
      for (const sig of uniqueSignatures) {
        const blob = await fetch(dataUrl).then((res) => res.blob());
        await playImages.set(sig, blob);
      }
    } catch (_err) {
      // Blob writes can fail in some browser profiles; the mock below covers both cases.
    }
    // Players only display published diagrams (a bare local blob reads as
    // "unpublished"), so the fixture always answers display readiness itself.
    {
      const mockUrls = new Map(uniqueSignatures.map((sig) => [sig, dataUrl]));
      const api = window.playImages;
      if (!api.__playerMobileMockPatched) {
        const original = {
          hasForPlay: api.hasForPlay?.bind(api),
          storedSignatureForPlay: api.storedSignatureForPlay?.bind(api),
          urlFor: api.urlFor?.bind(api),
          urlForPlay: api.urlForPlay?.bind(api),
          ensureUrlForPlay: api.ensureUrlForPlay?.bind(api),
          ensureDisplayReadinessForPlay: api.ensureDisplayReadinessForPlay?.bind(api),
          hasPlayImage: window.hasPlayImage?.bind(window),
          getPlayImageUrl: window.getPlayImageUrl?.bind(window),
          ensurePlayImageUrl: window.ensurePlayImageUrl?.bind(window),
        };
        api.__playerMobileMockUrls = new Map();
        api.hasForPlay = (play) =>
          Boolean(original.hasForPlay?.(play)) ||
          api.signaturesForPlay(play).some((sig) => api.__playerMobileMockUrls.has(sig));
        api.storedSignatureForPlay = (play) =>
          original.storedSignatureForPlay?.(play) ||
          api.signaturesForPlay(play).find((sig) => api.__playerMobileMockUrls.has(sig)) ||
          "";
        api.urlFor = (sig) => api.__playerMobileMockUrls.get(sig) || original.urlFor?.(sig) || null;
        api.urlForPlay = (play) => {
          const sig = api.storedSignatureForPlay(play);
          return sig ? api.urlFor(sig) : original.urlForPlay?.(play) || null;
        };
        api.ensureUrlForPlay = async (play) => api.urlForPlay(play) || original.ensureUrlForPlay?.(play) || null;
        // Presentation and quiz surfaces ask for display readiness (published/offline/error
        // states) rather than a bare URL, so the local fixture must answer that contract too.
        api.ensureDisplayReadinessForPlay = async (play) => {
          const mockUrl = api.urlForPlay(play);
          return mockUrl ? { status: "ready", url: mockUrl } : original.ensureDisplayReadinessForPlay?.(play);
        };
        window.hasPlayImage = (play) => api.hasForPlay(play) || Boolean(original.hasPlayImage?.(play));
        window.getPlayImageUrl = (play) => api.urlForPlay(play) || original.getPlayImageUrl?.(play) || null;
        window.ensurePlayImageUrl = async (play) =>
          api.urlForPlay(play) || original.ensurePlayImageUrl?.(play) || null;
        api.__playerMobileMockPatched = true;
      }
      mockUrls.forEach((url, sig) => api.__playerMobileMockUrls.set(sig, url));
    }
    if (typeof playImages.loadKeys === "function") await playImages.loadKeys();
  });
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const savedScripts = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
        const play =
          savedScripts?.[0]?.plays?.find((item) => item && !item.isSeparator) ||
          (typeof plays !== "undefined" && Array.isArray(plays) ? plays[0] : null);
        return Boolean(
          play &&
            window.playImages &&
            typeof playImages.hasForPlay === "function" &&
            playImages.hasForPlay(play)
        );
      });
    })
    .toBe(true);
}

async function seedIpadPlayerWorld(page) {
  await page.evaluate(() => {
    const now = new Date();
    const dateKey = typeof _quizDateKey === "function" ? _quizDateKey(now) : now.toISOString().slice(0, 10);
    const weekKey = typeof _quizWeekKey === "function" ? _quizWeekKey(now) : "2026-W29";
    const ipadPlays = [
      {
        type: "Run",
        personnel: "11",
        formation: "Trips Rt Nub",
        play: "Buck Sweep Read Force",
        basePlay: "Buck",
        preferredDown: "1",
        preferredDistance: "Medium",
        keyPlayerName1: "Lucas",
        respQ: "Secure the edge, ID force, and finish through contact.",
        respNotes: "If force folds inside, climb now. If they widen, pin and call it out.",
        playerNotes: "Coach says: eyes start on the force defender, then snap to alley support.",
      },
      {
        type: "Pass",
        personnel: "10",
        formation: "Doubles FIB Rt",
        play: "Verts Choice Boundary Alert",
        basePlay: "Verts",
        preferredDown: "3",
        preferredDistance: "Long",
        keyPlayerName1: "Marco",
        respQ: "Win vertical leverage and expect the ball on cloud.",
        respNotes: "Versus cloud, flatten now. Versus press, stack and stay friendly.",
        playerNotes: "Listen for the coverage tag before you look to the sideline.",
      },
      {
        type: "RPO",
        personnel: "12",
        formation: "Wing Lt Stack",
        play: "Power Read Glance",
        basePlay: "Power",
        preferredDown: "2",
        preferredDistance: "Short",
        keyPlayerName1: "Ty",
        respQ: "Open play side and carry out the keep fake after the mesh.",
        respNotes: "Sell run first. The glance only comes alive on the safety trigger.",
      },
      {
        type: "Screen",
        personnel: "11",
        formation: "Trips Lt Tight",
        play: "Bubble Now Perimeter Fit",
        basePlay: "Bubble",
        preferredDown: "1",
        preferredDistance: "Short",
        keyPlayerName1: "Taj",
        respQ: "Catch, replace, and get north after the first block declares.",
        respNotes: "No drifting. Replace grass and beat the inside pursuit.",
      },
    ];
    const savedScript = {
      id: "ipad-player-script",
      name: "Friday Walkthrough - Red Zone + Perimeter",
      date: dateKey,
      playerVisible: true,
      savedAt: now.toISOString(),
      plays: [
        { isSeparator: true, id: "period-team", label: "Team Red Zone", minutes: 10, color: "#f59e0b" },
        ...ipadPlays.slice(0, 2).map((play, index) => ({ ...play, id: `ipad-play-${index + 1}`, reps: index + 1 })),
        { isSeparator: true, id: "period-perimeter", label: "Perimeter Finish", minutes: 8, color: "#10b981" },
        ...ipadPlays.slice(2).map((play, index) => ({ ...play, id: `ipad-play-${index + 3}`, reps: 2 })),
      ],
    };
    storageManager.set(STORAGE_KEYS.A2HS_DISMISSED, Date.now());
    storageManager.set(STORAGE_KEYS.PRESENTATION_IPAD_HELP_DISMISSED, true);
    storageManager.set(STORAGE_KEYS.TEAM_NAME, "Burke Catholic Eagles");
    storageManager.set(STORAGE_KEYS.MOTD, "Bring your wristband. Know the first two calls and your red-zone alert.");
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [savedScript]);
    storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
      { id: "roster-lucas", name: "Lucas", number: "7", position: "QB", positionGroup: "skill", accountUsername: "player" },
      { id: "roster-marco", name: "Marco", number: "12", position: "H", positionGroup: "skill", accountUsername: "marco12" },
      { id: "roster-ty", name: "Ty", number: "24", position: "Y", positionGroup: "skill", accountUsername: "ty24" },
      { id: "roster-taj", name: "Taj", number: "2", position: "Z", positionGroup: "skill", accountUsername: "taj2" },
    ]);
    storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{
      id: "ipad-quiz-current",
      player: "player",
      sourceType: "script",
      sourceId: savedScript.id,
      title: savedScript.name,
      totalPoints: 1110,
      correct: 5,
      wrong: 1,
      answered: 6,
      totalQuestions: 10,
      remaining: 4,
      percent: 83,
      completed: false,
      dateKey,
      weekKey,
      questionBreakdown: {
        responsibility: { total: 4, correct: 3, wrong: 1 },
        diagram: { total: 1, correct: 1, wrong: 0 },
        call: { total: 1, correct: 1, wrong: 0 },
      },
    }, {
      id: "ipad-quiz-prior",
      player: "player",
      sourceType: "gameplan",
      title: "September Install",
      totalPoints: 200,
      correct: 4,
      wrong: 0,
      answered: 4,
      totalQuestions: 4,
      remaining: 0,
      percent: 100,
      completed: true,
      dateKey,
      weekKey,
      questionBreakdown: {
        diagram: { total: 4, correct: 4, wrong: 0 },
      },
    }]);
    storageManager.set(STORAGE_KEYS.PLAYER_REWARD_EVENTS, [
      { id: "ipad-question", player: "Lucas", type: "question", points: 25, note: "Asked a sharp force-fit question.", status: "approved", dateKey, weekKey, createdAt: now.toISOString() },
      { id: "ipad-answer", player: "Lucas", type: "answer", points: 35, note: "Helped a teammate with the cloud rule.", status: "approved", dateKey, weekKey, createdAt: now.toISOString() },
      { id: "ipad-gift", player: "Lucas", type: "gift", points: 100, note: "Scout look energy.", status: "approved", dateKey, weekKey, createdAt: now.toISOString() },
    ]);
    storageManager.set(STORAGE_KEYS.PLAYER_HELMET_STICKERS, [{
      id: "ipad-sticker",
      player: "Lucas",
      stickerKey: "do-your-job",
      label: "Do Your Job",
      icon: "⭐",
      color: "blue",
      description: "Handled the assignment without needing extra coaching.",
      note: "Clean checks all week.",
      dateKey,
      weekKey,
    }]);
    plays = ipadPlays.map((play) => ({ ...play }));
    filteredPlays = plays.slice();
    script = savedScript.plays.map((play) => ({ ...play }));
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
    if (typeof renderPlayerScriptLauncher === "function") renderPlayerScriptLauncher();
    if (typeof showTab === "function") showTab("dashboard");
  });
}

// The player Quiz Center only renders in the player quiz workspace. Coach and
// admin sessions land on the coach setup page, so this renders the same hub from
// the coach-saved settings the way a player would see it.
async function openQuizHubInPlayerView(page) {
  await page.evaluate(() => {
    window._isPlayerQuizWorkspace = () => true;
    if (typeof showTab === "function") showTab("quiz");
    renderQuizPage();
  });
}

// The local E2E server answers /api/leaderboard/awards without a mutation result,
// so staff awards, approvals and revokes (which are server-authoritative) need an
// echo of what the real endpoint returns.
async function mockStaffLeaderboardAwards(page) {
  await page.route("**/api/leaderboard/awards", async (route) => {
    const { action, record } = route.request().postDataJSON();
    const result = action === "revoke"
      ? { deleted: true, record }
      : { record: action === "approve" ? { ...record, status: "approved" } : record };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result }) });
  });
}

test("opens the coach Quiz while its deferred runtime is downloading", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Exercises the desktop coach Quiz tab.");
  let releaseQuizRuntime;
  const pendingRuntime = new Promise((resolve) => { releaseQuizRuntime = resolve; });
  await page.route(/\/js\/script-quiz\.js(?:\?|$)/, async (route) => {
    await pendingRuntime;
    await route.continue();
  });
  try {
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await page.waitForFunction(() => typeof isQuizPageActive === "function" && typeof _getQuizPositions === "undefined");

    await goToTab(page, "quiz");
    await expect(page).toHaveTitle(/^Quiz —/);
  } finally {
    releaseQuizRuntime();
  }

  const sources = page.locator("#coachQuizSetupPage").getByRole("tab", { name: "Sources", exact: true });
  await expect(sources).toBeVisible();
  await goToTab(page, "script");
  await goToTab(page, "quiz");
  await expect(sources).toBeVisible();
});

test.describe("Player mobile experience", () => {
  test.use({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });

  test("locks My Questions overlay, appends more questions, and returns to practice", async ({ page }) => {
    let holdRefresh = false;
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
    await page.route("**/api/questions/mine?**", async (route) => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get("offset") || "0");
      if (offset === 0 && holdRefresh) await refreshGate;
      const questions = offset === 0
        ? [{
          id: "q-1",
          playId: "11::Trips Rt::Buck Sweep",
          state: "open",
          body: "What is my rule if the edge widens?",
          coachReply: "",
          createdAt: Math.floor(Date.now() / 1000) - 120,
        }]
        : [{
          postId: "q-2",
          playId: "10::Doubles::Verts",
          state: "answered",
          body: "Do I convert versus cloud?",
          coachReply: "Yes, Q &amp; H flatten into the window and expect the ball now.",
          coachReplyId: "coach-reply-2",
          coachName: "Coach",
          createdAt: Math.floor(Date.now() / 1000) - 240,
        }];

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          summary: { open: 1, answered: 1, resolved: 0 },
          questions,
          hasMore: offset === 0,
          has_more: offset === 0,
        }),
      }).catch(() => {});
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await seedFirstPracticeDiagram(page);

    await expect(page.locator("#playerDashboardHome")).toBeVisible();
    await expect(page.locator("#playerDashboardHome .player-home-today-card")).toContainText("Today's work");
    await expect(page.locator("#playerDashboardHome .player-home-today-card")).toContainText("2 calls / 3 reps");
    await expect(page.locator("#playerDashboardHome .player-home-today-card")).toContainText("2/2 Q rules");
    await expect(page.locator("#playerDashboardHome .player-home-card--study")).toContainText("Study Targets");
    await expect(page.getByRole("button", { name: /Open Practice/i }).first()).toBeVisible();

    const portalButton = page.locator("#playerPortalBtn");
    await expect(portalButton).toBeVisible();
    await portalButton.click();

    const overlay = page.locator("#playerPortalOverlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      const close = await overlay.getByRole("button", { name: /^Close$/i }).boundingBox();
      expect(close.width).toBeGreaterThanOrEqual(44);
      expect(close.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
    await expect.poll(() => page.evaluate(() => document.body.dataset.scrollOwner)).toBe("layer");
    await expect(page.getByText("What is my rule if the edge widens?")).toBeVisible();

    // A fast cached reopen starts a refresh in the background. Paging must still respond to the user's tap.
    await overlay.getByRole("button", { name: /^Close$/i }).click();
    holdRefresh = true;
    const backgroundRefresh = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === "/api/questions/mine" && url.searchParams.get("offset") === "0";
    });
    try {
      await portalButton.click();
      await backgroundRefresh;
      await page.getByRole("button", { name: /Load more/i }).click();
      await expect(page.getByText("Do I convert versus cloud?")).toBeVisible();
      await expect(overlay.getByText("Yes, Q & H flatten into the window and expect the ball now.")).toBeVisible();
    } finally {
      releaseRefresh();
    }
    await expect(overlay.getByRole("button", { name: /View Discussion/i }).last()).toHaveAttribute("data-arg", /::coach-reply-2$/);

    await overlay.getByRole("button", { name: /^Close$/i }).click();
    await expect(overlay).toBeHidden();
    await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
    await expect.poll(() => page.evaluate(() => document.activeElement?.id || "")).toBe("playerPortalBtn");

    await page.getByRole("button", { name: /Open Practice/i }).first().click();
    const scriptPanel = page.locator("#script.panel.active");
    await expect(scriptPanel).toBeVisible();
    await expect(scriptPanel.locator("#playerScriptLauncherSection")).toBeHidden();
    await expect(scriptPanel.locator(".script-section-head")).toBeHidden();
    await expect(scriptPanel.locator("#playerScriptNowTitle")).toHaveText("Friday Walkthrough");
    await expect(scriptPanel.locator("#playerScriptNowMeta")).toContainText("2 plays");
    await expect(scriptPanel.locator("#playerScriptNowHint")).toContainText("Open Swipe View");
    await expect(scriptPanel.locator(".player-script-now__mission")).toHaveCount(0);
    await expect(scriptPanel.locator("#playerScriptNowBar")).not.toContainText(/\d+\s*(diagrams?|rules?)\b|coach note|needs/i);
    for (const label of ["Questions", "Quiz setup", "Playbook", "Open Swipe View"]) {
      await expect(scriptPanel.locator("#playerScriptNowBar").getByRole("button", { name: new RegExp(label, "i") })).toBeVisible();
    }
    await expect(scriptPanel.getByRole("button", { name: "Open Swipe View", exact: true })).toHaveCount(1);

    // Quiz setup opens the Quiz Center for the current script before a round starts.
    await scriptPanel.locator("#playerScriptNowBar").getByRole("button", { name: /^Quiz setup$/i }).click();
    await page.locator("#playerQuizHubOverlay").getByRole("button", { name: /Start local practice/i }).click();
    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
    await expect.poll(() => page.evaluate(() => document.body.dataset.scrollOwner)).toBe("layer");
    await expect(quiz.locator("#scriptQuizScenario")).toContainText(/What's the call\?|What play is this diagram\?/);
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(2);
    await quiz.getByRole("button", { name: /Buck Sweep/i }).click();
    await expect(quiz.locator("#scriptQuizScore")).toContainText("Score");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Buck Sweep");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Coach note");
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await expect(quiz.locator(".sq-exit-card")).toContainText("You scored");
    await expect(quiz.locator(".sq-exit-card")).toContainText("1 question left");
    await quiz.getByRole("button", { name: /Save & Close/i }).click();
    await expect(quiz).toBeHidden();
    await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
    await goToTab(page, "dashboard");
    await page.locator("#playerDashboardHome").getByRole("button", { name: /^Quiz$/i }).click();
    const draftHub = page.locator("#playerQuizHubOverlay");
    await expect(draftHub.locator("#playerQuizResumeSlot")).toContainText("Pick up where you left off");
    await expect(draftHub.getByRole("button", { name: /^Resume$/i })).toBeVisible();
    await draftHub.getByRole("button", { name: /Close Quiz Center/i }).click();
    await expect(draftHub).toBeHidden();

    await page.evaluate(() => {
      script = [
        {
          personnel: "11",
          formation: "Trips Rt",
          play: "Buck Sweep",
          preferredDown: "1",
          preferredDistance: "Medium",
          respQ: "Secure the edge and finish through contact.",
        },
        {
          personnel: "10",
          formation: "Doubles",
          play: "Verts",
          preferredDown: "3",
          preferredDistance: "Long",
          respQ: "Win vertical leverage.",
        },
        {
          personnel: "12",
          formation: "Wing Lt",
          play: "Power",
          preferredDown: "2",
          preferredDistance: "Short",
          respQ: "Open play side and carry out keep fake.",
        },
        {
          personnel: "11",
          formation: "Trips Lt",
          play: "Bubble",
          preferredDown: "1",
          preferredDistance: "Short",
          respQ: "Catch, replace, and get north.",
        },
      ];
      startScriptQuiz({ positionKey: "respQ", title: "Responsibility Quiz" });
    });
    await expect(quiz).toBeVisible();
    await expect(quiz.getByText("What's your Q responsibility?")).toBeVisible();
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(4);
    await quiz.getByRole("button", { name: /Secure the edge/i }).click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Locked in");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Q Rule");
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await expect(quiz.locator(".sq-exit-card")).toContainText("You scored 10 points");
    await expect(quiz.locator(".sq-exit-card")).toContainText("3 questions left");
    await quiz.getByRole("button", { name: /Pick up where left off/i }).click();
    await expect(quiz.getByText("What's your Q responsibility?")).toBeVisible();
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.getByText("Which play has this Q rule?")).toBeVisible();
    await quiz.getByRole("button", { name: /Verts/i }).click();
    await quiz.locator("#scriptQuizNextBtn").click();
    await quiz.getByRole("button", { name: /Open play side/i }).click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("3 in a row");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Keep stacking clean answers");
    await expect(quiz.locator("#scriptQuizAnswer .sq-feedback")).toHaveClass(/is-hot-streak/);
    await quiz.locator("#scriptQuizNextBtn").click();
    // The planner varies the final question type (rule vs. play), so answer by the correct key.
    await quiz.locator(".script-quiz-choice[data-arg$='::correct']").click();
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.locator(".sq-result-card")).toContainText("100%");
    await expect(quiz.locator(".sq-result-card")).toContainText("Coaches List");
    await expect(quiz.locator(".sq-result-reward-moment")).toContainText("Coaches List finish");
    await expect(quiz.locator(".sq-result-reward-moment")).toContainText("Badge posted");
    await expect(quiz.locator(".sq-result-ready-moment")).toContainText("Practice ready");
    await expect(quiz.locator(".sq-result-ready-moment")).toContainText("Clean finish");
    await expect(quiz.locator(".sq-result-card")).toContainText("46");
    await expect.poll(async () => page.evaluate(() => {
      const attempts = storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, []);
      return {
        count: attempts.length,
        badge: attempts.at(-1)?.badge,
        totalPoints: attempts.at(-1)?.totalPoints,
      };
    })).toEqual({ count: 1, badge: "Coaches List", totalPoints: 46 });
    await quiz.getByRole("button", { name: /^Practice$/i }).click();
    await expect(quiz).toBeHidden();

    await goToTab(page, "dashboard");
    await page.locator("#playerDashboardHome").getByRole("button", { name: /^Quiz$/i }).click();
    const resultHub = page.locator("#playerQuizHubOverlay");
    await expect(resultHub.locator("#playerQuizWeeklyPoints")).toContainText("46 / 1000");
    await expect(resultHub.locator("#playerQuizCurrentTier")).toContainText("Defense");
    await expect(resultHub.locator("#playerQuizBestBadge")).toContainText("Coaches List");
    await expect(resultHub.locator("#playerQuizLeaderboardPreview")).toContainText("46 pts");
    await resultHub.getByRole("button", { name: /Close Quiz Center/i }).click();
    // Player standings live inside the unified Quiz workspace; there is no
    // separate player-accessible "leaderboard" tab.
    await goToTab(page, "quiz");
    await expect(page.locator("#quiz.panel.active")).toBeVisible();
    await expect(page.locator("#playerLeaderboardPage")).toContainText("46 / 1000");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("46 pts");
  });

  test("runs a named player's server-verified call quiz without early score feedback", async ({ page }) => {
    const startPayloads = [];
    const answerPayloads = [];
    const legacyLeaderboardSyncPosts = [];
    const session = {
      id: "aqz-session-e2e",
      sourceType: "script",
      sourceId: "verified-script-e2e",
      title: "Friday Verified Calls",
      total: 1,
      status: "active",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    };

    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/leaderboard/sync" && request.method() === "POST") {
        legacyLeaderboardSyncPosts.push(request.postData() || "");
      }
    });

    await page.route("**/api/quiz-sessions**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const payload = () => JSON.parse(request.postData() || "{}");
      if (url.pathname === "/api/quiz-sessions" && request.method() === "POST") {
        startPayloads.push(payload());
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            session,
            question: {
              ordinal: 1,
              prompt: {
                kind: "call-recognition",
                text: "What is the released call?",
                personnel: "11",
                formation: "Trips Rt",
                motion: "Jet",
                period: "Team",
              },
              choices: [
                { id: "opaque-choice-7f2d", label: "Buck Sweep" },
                { id: "opaque-choice-53ac", label: "Four Verts" },
              ],
            },
          }),
        });
        return;
      }
      if (url.pathname === "/api/quiz-sessions/aqz-session-e2e/answers" && request.method() === "POST") {
        answerPayloads.push(payload());
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            session,
            ordinal: 1,
            choiceId: "opaque-choice-7f2d",
            recorded: true,
            idempotent: false,
            completeReady: true,
            isComplete: false,
          }),
        });
        return;
      }
      if (url.pathname === "/api/quiz-sessions/aqz-session-e2e/complete" && request.method() === "POST") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            session: { ...session, status: "completed" },
            summary: {
              title: "Friday Verified Calls",
              percent: 100,
              correct: 1,
              total: 1,
              totalPoints: 25,
            },
          }),
        });
        return;
      }
      await route.fallback();
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      // Local E2E login intentionally has no D1 identity. The verified-quiz
      // gate must see a named player, just as it does after a real server
      // session, without changing the app's local-dev auth fixture.
      const localUser = window.getCurrentAuthUser?.() || {};
      window.getCurrentAuthUser = () => ({
        ...localUser,
        username: "named.player@example.test",
        label: "Named Player",
        role: "player",
        teamId: "team-e2e",
        d1UserId: "player-e2e",
      });
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
        id: "verified-script-e2e",
        name: "Friday Verified Calls",
        date: new Date().toISOString().slice(0, 10),
        playerVisible: true,
        savedAt: new Date().toISOString(),
        plays: [
          { personnel: "11", formation: "Trips Rt", play: "Buck Sweep", respQ: "Read force." },
          { personnel: "10", formation: "Doubles", play: "Four Verts", respQ: "Win leverage." },
        ],
      }]);
      _playerQuizSelectedSource = "script";
      _playerQuizSelectedScriptId = "verified-script-e2e";
      renderQuizPage();
    });
    await goToTab(page, "quiz");

    const hub = page.locator("#playerQuizHubOverlay");
    const startButton = hub.locator("#authoritativeQuizStartBtn");
    const verifiedLaunch = hub.locator("#authoritativeQuizLaunch");
    const practiceLaunch = hub.locator("#playerQuizPracticeLaunch");
    await expect.poll(() => page.evaluate(() => window.getCurrentAuthUser?.()?.d1UserId || "")).toBe("player-e2e");
    await expect(verifiedLaunch).toContainText("Team standings");
    await expect(verifiedLaunch).toContainText("only quiz result that can change team standings");
    await expect(practiceLaunch).toContainText("Local practice");
    await expect(practiceLaunch).toContainText("works offline");
    await expect(practiceLaunch).toContainText("never changes team standings");
    await expect(hub.locator(".player-quiz-source-card--signals")).toContainText("practice-only");
    await expect(hub.locator("#playerQuizStartSelectedBtn")).toHaveText("Start local practice");
    await expect.poll(() => page.evaluate(() => {
      const verified = document.getElementById("authoritativeQuizLaunch");
      const practice = document.getElementById("playerQuizPracticeLaunch");
      return Boolean(verified && practice && (verified.compareDocumentPosition(practice) & Node.DOCUMENT_POSITION_FOLLOWING));
    })).toBe(true);
    await assertNoHorizontalOverflow(page);
    // The launcher refreshes when a player changes sources. Re-select the
    // already chosen script so this test exercises the named-account gate,
    // rather than retaining the local-dev fixture's initial anonymous copy.
    await hub.locator("#playerQuizSelectScriptBtn").click();
    await expect(hub.locator("#authoritativeQuizLaunchStatus")).toContainText("Friday Verified Calls is ready");
    await expect(startButton).toBeEnabled();
    await startButton.click();

    const quiz = page.locator("#authoritativeQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz).toContainText("What is the released call?");
    await expect(quiz).toContainText("Trips Rt");
    await quiz.getByRole("button", { name: /Buck Sweep/i }).click();

    await expect.poll(() => answerPayloads.length).toBe(1);
    expect(startPayloads).toHaveLength(1);
    expect(startPayloads[0]).toMatchObject({
      sourceType: "script",
      sourceId: "verified-script-e2e",
    });
    expect(startPayloads[0].idempotencyKey).toMatch(/\S+/);
    // The browser submits the opaque choice handle—not a call label, score,
    // or correctness hint—and the server response reveals none of those.
    expect(answerPayloads).toEqual([{ ordinal: 1, choiceId: "opaque-choice-7f2d" }]);
    await expect(quiz).toContainText("All answers recorded");
    await expect(quiz).toContainText("Finish verified quiz");
    await expect(quiz).not.toContainText(/\bcorrect\b|\bwrong\b|100%|25 verified points/i);

    await quiz.getByRole("button", { name: /Finish verified quiz/i }).click();
    const result = quiz.locator(".aqz-result-card");
    await expect(result).toContainText("100%");
    await expect(result.locator(".aqz-result-card__grid span", { hasText: "correct" }).locator("strong")).toHaveText("1");
    await expect(result.locator(".aqz-result-card__grid span", { hasText: "verified points" }).locator("strong")).toHaveText("25");
    await page.waitForTimeout(150);
    expect(legacyLeaderboardSyncPosts).toEqual([]);
    await assertNoHorizontalOverflow(page);
  });

  test("shows wrong-answer review and recap guidance", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(async () => {
      script = [
        {
          personnel: "11",
          formation: "Trips Rt",
          play: "Buck Sweep",
          preferredDown: "1",
          preferredDistance: "Medium",
          respQ: "Secure the edge and finish through contact.",
          respNotes: "If force folds inside, climb now.",
          playerNotes: "Coach says: your eyes start on the force defender.",
        },
        {
          personnel: "10",
          formation: "Doubles",
          play: "Verts",
          preferredDown: "3",
          preferredDistance: "Long",
          respQ: "Win vertical leverage.",
        },
        {
          personnel: "12",
          formation: "Wing Lt",
          play: "Power",
          preferredDown: "2",
          preferredDistance: "Short",
          respQ: "Open play side and carry out keep fake.",
        },
        {
          personnel: "11",
          formation: "Trips Lt",
          play: "Bubble",
          preferredDown: "1",
          preferredDistance: "Short",
          respQ: "Catch, replace, and get north.",
        },
      ];
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 300;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#1d4ed8";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(72, 210);
      ctx.bezierCurveTo(160, 96, 300, 96, 406, 186);
      ctx.stroke();
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 26px Arial";
      ctx.fillText("BUCK SWEEP", 32, 48);
      const diagramDataUrl = canvas.toDataURL("image/png");
      const originalGetPlayImageUrl = window.getPlayImageUrl;
      window.getPlayImageUrl = (play) => (
        play && play.play === "Buck Sweep"
          ? diagramDataUrl
          : (typeof originalGetPlayImageUrl === "function" ? originalGetPlayImageUrl(play) : "")
      );
      startScriptQuiz({ positionKey: "respQ", title: "Review Quiz" });
    });

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await quiz.locator(".script-quiz-choice:not([data-arg$='::correct'])").first().click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Review this rep");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("No problem");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Review this one");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("You picked");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct answer");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Secure the edge");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Coach note");
    await expect(quiz.locator(".sq-review-diagram img")).toBeVisible();

    // The missed play is queued once more as a retry question after the four plays.
    for (let i = 0; i < 4; i += 1) {
      await quiz.locator("#scriptQuizNextBtn").click();
      await quiz.locator(".script-quiz-choice[data-arg$='::correct']").click();
    }
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.locator(".sq-result-card")).toContainText("80%");
    await expect(quiz.locator(".sq-result-card")).toContainText("Review next");
    await expect(quiz.locator(".sq-result-card")).toContainText("Responsibility");
    await expect(quiz.locator(".sq-result-card")).toContainText("Secure the edge");
    await expect(quiz.getByRole("button", { name: /^Quiz Center$/i })).toBeVisible();
    await expect.poll(async () => page.evaluate(() => {
      const attempts = storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, []);
      return attempts.at(-1)?.review || null;
    })).toMatchObject({
      missedCount: 1,
      missTypes: ["Responsibility"],
    });
    await expect(quiz.getByRole("button", { name: /^Retry 3 now$/i })).toBeVisible();
    await quiz.getByRole("button", { name: /^Retry 3 now$/i }).click();
    await expect(quiz).toContainText("3-Question Retry");
    await expect(quiz.locator("#scriptQuizProgress")).toContainText("1 / 1");
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await quiz.getByRole("button", { name: /^Save & Close$/i }).click();
    await expect(quiz).toBeHidden();
    await assertNoHorizontalOverflow(page);
  });

  test("uses redacted diagram identification when player rules are missing", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, {
        enabledQuestionTypes: ["diagram", "call"],
      });
      script = [
        {
          personnel: "11",
          formation: "Trips Rt",
          play: "Buck Sweep",
          preferredDown: "1",
          preferredDistance: "Medium",
        },
        {
          personnel: "10",
          formation: "Doubles",
          play: "Verts",
          preferredDown: "3",
          preferredDistance: "Long",
        },
        {
          personnel: "12",
          formation: "Wing Lt",
          play: "Power",
          preferredDown: "2",
          preferredDistance: "Short",
        },
      ];
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 300;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#111827";
      ctx.font = "bold 30px Arial";
      ctx.fillText("TRIPS RT BUCK SWEEP", 28, 48);
      ctx.strokeStyle = "#1d4ed8";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(72, 214);
      ctx.bezierCurveTo(160, 96, 305, 100, 408, 184);
      ctx.stroke();
      const diagramDataUrl = canvas.toDataURL("image/png");
      const originalGetPlayImageUrl = window.getPlayImageUrl;
      window.getPlayImageUrl = (play) => (
        play && play.play === "Buck Sweep"
          ? diagramDataUrl
          : (typeof originalGetPlayImageUrl === "function" ? originalGetPlayImageUrl(play) : "")
      );
      startScriptQuiz({ positionKey: "respQ", title: "Diagram Quiz" });
    });

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz.getByText("What play is this diagram?")).toBeVisible();
    await expect(quiz.locator(".sq-game-pill").filter({ hasText: "Diagram ID" })).toBeVisible();
    await expect(quiz.locator(".sq-diagram-prompt img")).toBeVisible();
    await expect(quiz.locator(".sq-diagram-redaction-band")).toBeVisible();
    await expect(quiz.locator(".sq-diagram-prompt")).toContainText("Top title band hidden for quiz");
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(3);
    await quiz.getByRole("button", { name: /Buck Sweep/i }).click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
    await expect.poll(() => page.evaluate(() => {
      const item = Array.from(_quizAnswers.values()).at(-1);
      return item?.questionType || "";
    })).toBe("diagram");
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await quiz.getByRole("button", { name: /Save & Close/i }).click();
    await expect(quiz).toBeHidden();
    await assertNoHorizontalOverflow(page);
  });

  test("falls back to formation and play-type questions before full call guesses", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, {
        enabledQuestionTypes: ["call"],
      });
      script = [
        { personnel: "11", formation: "Trips Rt", play: "Buck Sweep", type: "Run" },
        { personnel: "10", formation: "Doubles Lt", play: "Verts", type: "Pass" },
        { personnel: "12", formation: "Wing Lt", play: "Power", type: "Run" },
      ];
      startScriptQuiz({ positionKey: "respQ", title: "Formation Quiz" });
    });

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz.getByText("Which play starts from this formation?")).toBeVisible();
    await expect(quiz.locator(".sq-game-pill").filter({ hasText: "Formation Match" })).toBeVisible();
    await expect(quiz.locator(".sq-scenario-block--quiz-detail")).toContainText("11 Trips Rt");
    await quiz.getByRole("button", { name: /Buck Sweep/i }).click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
    await expect.poll(() => page.evaluate(() => {
      const item = Array.from(_quizAnswers.values()).at(-1);
      return item?.questionType || "";
    })).toBe("formation_to_play");

    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await quiz.getByRole("button", { name: /Save & Close/i }).click();
    await expect(quiz).toBeHidden();

    await page.evaluate(() => {
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, {
        enabledQuestionTypes: ["call"],
      });
      script = [
        { personnel: "11", formation: "Trips Rt", play: "Buck Sweep", type: "Run" },
        { personnel: "11", formation: "Trips Rt", play: "Stick", type: "Pass" },
        { personnel: "11", formation: "Trips Rt", play: "Bubble", type: "Screen" },
      ];
      startScriptQuiz({ positionKey: "respQ", title: "Type Quiz" });
    });

    await expect(quiz).toBeVisible();
    await expect(quiz.getByText("What type of play is this?")).toBeVisible();
    await expect(quiz.locator(".sq-game-pill").filter({ hasText: "Play Type" })).toBeVisible();
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(3);
    await expect(quiz.locator(".sq-scenario-block--quiz-detail")).toContainText("Buck Sweep");
    await quiz.getByRole("button", { name: /^Run$/i }).click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
    await expect.poll(() => page.evaluate(() => {
      const item = Array.from(_quizAnswers.values()).at(-1);
      return item?.questionType || "";
    })).toBe("play_type");
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await quiz.getByRole("button", { name: /Save & Close/i }).click();
    await expect(quiz).toBeHidden();
    await assertNoHorizontalOverflow(page);
  });

  test("uses a study card instead of an unfair thin quiz question", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, {
        enabledQuestionTypes: ["call"],
      });
      script = [{
        personnel: "11",
        formation: "Trips Rt",
        play: "Buck Sweep",
        type: "Run",
        respQ: "Kick out the force defender.",
        playerNotes: "Read the edge before climbing.",
      }];
      startScriptQuiz({ positionKey: "respQ", title: "Study Card Quiz" });
    });

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz.getByText("Study this one.")).toBeVisible();
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(0);
    await expect(quiz.locator(".sq-scenario-block--quiz-detail")).toContainText("No fair multiple choice");
    await quiz.locator("#scriptQuizRevealBtn").click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Buck Sweep");
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Kick out the force defender");
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.locator(".sq-result-card")).toContainText("0%");
    await quiz.getByRole("button", { name: /^Practice$/i }).click();
    await expect(quiz).toBeHidden();
    await assertNoHorizontalOverflow(page);
  });

  test("opens every core player page without staff controls or overflow", async ({ page }) => {
    await page.route("**/api/questions/mine?**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          summary: { open: 0, answered: 0, resolved: 0 },
          questions: [],
          hasMore: false,
        }),
      });
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);

    await expect(page.locator("#playerDashboardHome")).toBeVisible();
    for (const label of ["Open Practice", "Swipe View", "Quiz", "Questions", "Playbook"]) {
      await expect(page.locator("#playerDashboardHome").getByRole("button", { name: new RegExp(label, "i") }).first()).toBeVisible();
    }
    await page.locator("#playerDashboardHome").getByRole("button", { name: /^Quiz$/i }).click();
    const quizHub = page.locator("#playerQuizHubOverlay");
    await expect(quizHub).toBeVisible();
    await expect(quizHub.getByRole("heading", { name: /Choose your challenge/i })).toBeVisible();
    await expect(quizHub.getByRole("button", { name: /^Q$/i })).toHaveClass(/is-active/);
    await expect(quizHub.getByRole("button", { name: /Start local practice/i })).toBeVisible();
    await expect(quizHub.getByRole("button", { name: /Game Plan Updating/i })).toBeDisabled();
    await expect(quizHub.locator("#playerQuizScriptPicker")).toContainText("Friday Walkthrough");
    await expect(quizHub.locator("#playerQuizScriptPicker")).toContainText("2 plays");
    await expect(quizHub.locator("#playerQuizScriptPicker")).not.toContainText(/Player ready|Close|Needs work|Thin|\d+\s*\/\s*100/);
    await expect(quizHub.locator(".player-quiz-readiness-pill")).toHaveCount(0);
    await quizHub.getByRole("button", { name: /Close Quiz Center/i }).click();
    await expect(quizHub).toBeHidden();
    await page.evaluate(() => {
      const now = new Date();
      const previousWeek = new Date(now);
      previousWeek.setDate(now.getDate() - 7);
      const weekKey = typeof _quizWeekKey === "function" ? _quizWeekKey(now) : "2026-W27";
      const previousWeekKey = typeof _quizWeekKey === "function" ? _quizWeekKey(previousWeek) : "2026-W26";
      const dateKey = typeof _quizDateKey === "function" ? _quizDateKey(now) : now.toISOString().slice(0, 10);
      const previousDateKey = typeof _quizDateKey === "function" ? _quizDateKey(previousWeek) : previousWeek.toISOString().slice(0, 10);
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [{
        id: "roster-lucas",
        name: "Lucas",
        number: "7",
        position: "QB",
        positionGroup: "skill",
        accountUsername: "player",
      }]);
      // Roster reads are cached; a direct storage write must invalidate that cache.
      if (typeof _teamInvalidateReadCache === "function") _teamInvalidateReadCache(STORAGE_KEYS.TEAM_ROSTER);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{
        id: "mobile-ended-quiz",
        player: "player",
        sourceType: "script",
        title: "Friday Walkthrough",
        totalPoints: 1110,
        correct: 5,
        wrong: 1,
        answered: 6,
        totalQuestions: 10,
        remaining: 4,
        percent: 83,
        completed: false,
        dateKey,
        weekKey,
        questionBreakdown: {
          responsibility: { total: 4, correct: 3, wrong: 1 },
          call: { total: 2, correct: 2, wrong: 0 },
        },
      }, {
        id: "mobile-prior-quiz",
        player: "player",
        sourceType: "gameplan",
        title: "September Install",
        totalPoints: 200,
        correct: 4,
        wrong: 0,
        answered: 4,
        totalQuestions: 4,
        remaining: 0,
        percent: 100,
        completed: true,
        dateKey: previousDateKey,
        weekKey: previousWeekKey,
        questionBreakdown: {
          diagram: { total: 4, correct: 4, wrong: 0 },
        },
      }]);
      storageManager.set(STORAGE_KEYS.PLAYER_REWARD_EVENTS, [
        { id: "reward-q", player: "player", type: "question", points: 25, dateKey, weekKey },
        { id: "reward-a", player: "player", type: "answer", points: 40, dateKey, weekKey },
        { id: "reward-g", player: "player", type: "gift", points: 100, dateKey, weekKey },
        { id: "reward-old-q", player: "player", type: "question", points: 25, dateKey: previousDateKey, weekKey: previousWeekKey },
      ]);
      storageManager.set(STORAGE_KEYS.PLAYER_HELMET_STICKERS, [{
        id: "sticker-job",
        player: "player",
        stickerKey: "do-your-job",
        label: "Do Your Job",
        icon: "🧠",
        color: "blue",
        description: "Handled the assignment without needing extra coaching.",
        note: "Clean checks all week.",
        dateKey,
        weekKey,
      }]);
    });
    // Player standings live in the unified Quiz workspace; there is no separate leaderboard tab.
    await expect(page.getByRole("navigation", { name: /Player study navigation/i }).getByRole("button", { name: /^Quiz$/i })).toBeVisible();
    await goToTab(page, "quiz");
    await expect(page.locator("#quiz.panel.active")).toBeVisible();
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Practice points and weekly standard");
    await expect(page.locator("#playerQuizHubOverlay").getByRole("button", { name: /Start local practice/i })).toBeVisible();
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Practice-only local board");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("1275 / 1000");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Champion Stars");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Champion +1");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Streaks");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("2 weeks active");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Practice-only point sources");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Questions");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Answers");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Gifted");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Lucas");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("#7 · Q · @player");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Do Your Job");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Handled the assignment");
    await page.locator("#playerLeaderboardPage").getByRole("button", { name: /Lucas/i }).click();
    const profile = page.locator("#playerLeaderboardProfileOverlay");
    await expect(profile).toBeVisible();
    await expect(profile).toContainText("Player profile");
    await expect(profile).toContainText("Lucas");
    await expect(profile).toContainText("#7 · Q · @player");
    await expect(profile).toContainText("Best quiz");
    await expect(profile).toContainText("Champion stars");
    await expect(profile).toContainText("Champion Star");
    await expect(profile).toContainText("September Install");
    await expect(profile).toContainText("Season trend");
    await expect(profile).toContainText("Weak areas");
    await expect(profile).toContainText("Responsibility");
    await expect(profile).toContainText("Reward history");
    await expect(profile).toContainText("Question");
    await expect(profile).toContainText("Answer");
    await expect(profile).toContainText("Gift");
    await expect(profile).toContainText("Helmet stickers");
    await expect(profile).toContainText("Do Your Job");
    await expect(profile).toContainText("Recent activity");
    await profile.getByRole("button", { name: /Close player profile/i }).click();
    await expect(profile).toBeHidden();
    await page.locator("#playerLeaderboardPage").getByRole("button", { name: /^Season$/i }).click();
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Practice season points and weekly pace");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Practice-only local board");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("2 attempts this season");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("1500");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("September Install");
    await page.locator("#playerLeaderboardPage").getByRole("button", { name: /^Week$/i }).click();
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Practice points and weekly standard");
    await assertNoHorizontalOverflow(page);
    await goToTab(page, "dashboard");
    // The "pro" home hero (next-up card with practice stats) is taller than the old strip;
    // it must still leave the study tools within the first screen.
    await expect.poll(async () => page.evaluate(() => {
      const hero = document.querySelector(".player-home-hero")?.getBoundingClientRect();
      const actions = document.querySelector(".player-home-quick-actions")?.getBoundingClientRect();
      return Boolean(hero && actions && hero.height < 260 && actions.height < 220);
    })).toBe(true);
    await expect(page.getByRole("button", { name: /Add Play/i })).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    await goToTab(page, "playbook");
    await seedFirstPracticeDiagram(page);
    await page.evaluate(() => {
      if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
    });
    await expect(page.locator("#playbook.panel.active")).toBeVisible();
    await expect.poll(async () => page.evaluate(() => {
      const summary = document.querySelector("#playerPlaybookSummary")?.getBoundingClientRect();
      return Boolean(summary && summary.height < 150);
    })).toBe(true);
    const playbookFilters = page.locator("#pbFilterToggleBtn");
    await expect(playbookFilters).toBeVisible();
    await expect(page.getByRole("button", { name: /View Plays/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Diagrams$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Coach Notes$/i })).toBeVisible();
    await expect(page.locator(".pb-card-media--diagram").first()).toBeVisible();
    await expect(page.locator(".pb-card-media--diagram img:not([hidden])").first()).toBeVisible();
    await expect(page.locator(".pb-card-study-badge--diagram").first()).toBeVisible();
    await expect(page.locator(".pb-card-study-badge--notes").first()).toBeVisible();
    await expect(page.locator(".pb-card-note").first()).toContainText("Coach says");
    await expect(page.locator(".pb-card-action--study").first()).toBeVisible();
    await expect(page.locator(".pb-card-action--ask").first()).toBeVisible();
    await page.getByRole("button", { name: /^Diagrams$/i }).click();
    await expect(page.locator("#pbActivePills")).toContainText("Diagram ready");
    await expect(page.getByRole("button", { name: /^Diagrams$/i })).toHaveClass(/is-active/);
    await playbookFilters.click();
    await expect(page.locator("#playerPlaybookFilterOverlay")).toBeVisible();
    await expect(page.locator("[data-filter-group='study']")).toContainText("Study Status");
    await page.locator("#playerPlaybookFilterOverlay").getByRole("button", { name: /Close filters/i }).click();
    await expect(page.getByRole("button", { name: /Add Play/i })).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    await goToTab(page, "script");
    await expect(page.locator("#playerScriptLauncherSection")).toBeVisible();
    await expect(page.locator(".player-script-card").first()).toBeVisible();
    await expect(page.locator(".player-script-card").first()).toContainText("60% done");
    await expect(page.locator(".player-script-card").first()).toContainText("1110 pts");
    await expect(page.locator(".player-script-card").first().getByRole("button", { name: /^Quiz setup$/i })).toBeVisible();
    await expect(page.locator(".script-header-panel")).toBeHidden();
    await expect(page.locator("#script")).toHaveClass(/script-player-awaiting-load/);
    await expect(page.locator(".script-section-head")).toBeHidden();
    await expect(page.locator(".script-stats-bar")).toBeHidden();
    await expect(page.locator("#scriptPlays")).toBeHidden();
    await expect(page.locator("#scriptPlays")).not.toContainText("Choose a published practice script above");
    await assertNoHorizontalOverflow(page);
  });

  test("defaults quiz center to linked roster positions and supports secondary rules", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.waitForFunction(() => typeof storageManager !== "undefined");
    const cleanupDialog = page.getByRole("dialog", { name: /Playbook Data Cleanup/i });
    if (await cleanupDialog.count()) {
      await page.evaluate(() => {
        if (typeof closePlaybookSanitize === "function") closePlaybookSanitize();
      });
      await expect(cleanupDialog).toBeHidden({ timeout: 5_000 }).catch(() => {});
    }

    await page.evaluate(() => {
      const today = new Date().toISOString().slice(0, 10);
      const quizPlays = [
        {
          personnel: "11",
          formation: "Trips Rt",
          play: "Buck Sweep",
          preferredDown: "1",
          preferredDistance: "Medium",
          respH: "Arc release and block the alley player.",
          respY: "Kick the EMLOS and keep your head inside.",
        },
        {
          personnel: "12",
          formation: "Wing Rt",
          play: "Power",
          preferredDown: "2",
          preferredDistance: "Short",
          respH: "Insert on the play-side linebacker.",
          respY: "Down block the C gap defender.",
        },
        {
          personnel: "11",
          formation: "Doubles",
          play: "Counter",
          preferredDown: "2",
          preferredDistance: "Medium",
          respH: "Wrap for the first color inside.",
          respY: "Secure the backside hinge.",
        },
        {
          personnel: "10",
          formation: "Trips Lt",
          play: "Bubble",
          preferredDown: "1",
          preferredDistance: "Short",
          respH: "Lead the perimeter path.",
          respY: "Stalk the overhang defender.",
        },
      ];
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [{
        id: "roster-lucas",
        name: "Lucas",
        number: "7",
        primaryPosition: "H",
        secondaryPosition: "Y",
        position: "H",
        positionGroup: "skill",
        accountUsername: "player",
      }]);
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
        id: "position-script",
        name: "Position Install",
        date: today,
        playerVisible: true,
        savedAt: new Date().toISOString(),
        plays: [
          { isSeparator: true, id: "period-1", label: "Team", minutes: 10 },
          ...quizPlays,
        ],
      }]);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {
        "script:position-script": { state: "available", updatedAt: new Date().toISOString() },
      });
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{
        id: "missed-yesterday",
        player: "Lucas",
        sourceType: "script",
        sourceId: "position-script",
        title: "Position Install",
        quizMode: "quick",
        positionKey: "respH",
        positionLabel: "H",
        answered: 1,
        correct: 0,
        wrong: 1,
        percent: 0,
        totalPoints: 0,
        questionBreakdown: { responsibility: { total: 1, correct: 0, wrong: 1 } },
        reviewRows: [{
          correct: false,
          questionType: "responsibility",
          questionLabel: "Responsibility",
          positionKey: "respH",
          positionLabel: "H",
          playCall: "11 Trips Rt Buck Sweep",
          correctLabel: "Arc release and block the alley player.",
        }],
        completedAt: `${yesterday}T12:00:00.000Z`,
        dateKey: yesterday,
        weekKey: "2026-W27",
      }]);
      storageManager.remove(STORAGE_KEYS.PLAYER_QUIZ_DRAFT);
      if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
      if (typeof renderPlayerScriptLauncher === "function") renderPlayerScriptLauncher();
    });

    await page.evaluate(() => openPlayerQuizHub());
    const hub = page.locator("#playerQuizHubOverlay");
    await expect(hub).toBeVisible();
    await expect(hub.locator("#playerQuizPositionModeSelect")).toHaveValue("primary");
    await expect(hub.locator("#playerQuizPositionHint")).toContainText("primary position");
    await expect(hub.locator("#playerQuizPositionPicker").getByRole("button", { name: /^H$/ })).toHaveClass(/is-active/);
    await expect(hub.locator("#playerQuizModeGrid")).toContainText("Quick Hits");
    await expect(hub.locator("#playerQuizModeGrid")).toContainText("Diagram Drill");
    await expect(hub.locator("#playerQuizModeGrid")).toContainText("Know Your Job");
    // Game Plan Check belongs to the Game Plan source, not the selected Practice Script source.
    await expect(hub.locator("#playerQuizModeGrid")).not.toContainText("Game Plan Check");
    await expect(hub.locator("#playerQuizModeGrid")).toContainText("Missed Plays");
    await expect(hub.locator("#playerQuizModeGrid")).toContainText("1 due");
    await expect(hub.locator("#playerQuizWeakAreaSlot")).toContainText("Review focus");
    await expect(hub.locator("#playerQuizWeakAreaSlot")).toContainText("Responsibility");
    await expect(hub.locator("#playerQuizWeakAreaSlot")).toContainText("Position");

    await hub.locator("#playerQuizPositionModeSelect").selectOption("secondary");
    await expect(hub.locator("#playerQuizPositionHint")).toContainText("secondary position");
    await expect(hub.locator("#playerQuizPositionPicker").getByRole("button", { name: /^Y$/ })).toHaveClass(/is-active/);
    const modeGrid = hub.locator("#playerQuizModeGrid");
    await modeGrid.scrollIntoViewIfNeeded();
    await modeGrid.getByRole("button", { name: /Know Your Job/i }).click();
    await expect(modeGrid.getByRole("button", { name: /Know Your Job/i })).toHaveClass(/is-selected/);
    await hub.locator("#playerQuizStartSelectedBtn").click();

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz).toContainText("Know Your Job: Position Install");
    await expect(quiz.getByText("What's your Y responsibility?")).toBeVisible();
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => _quizMode)).toBe("job");
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await quiz.getByRole("button", { name: /Save & Close/i }).click();
    await expect(quiz).toBeHidden();
    await assertNoHorizontalOverflow(page);
  });

  test("keeps practice local and refreshes only server-verified team ranks", async ({ page }) => {
    let summaryRequests = 0;
    let syncRequests = 0;
    const summaryMethods = [];
    const buildRemoteSummary = (weekKey = "2026-W27") => ({
      weekKey,
      updatedAt: new Date().toISOString(),
      week: {
        rows: [
          {
            name: "Marco",
            player: "Marco",
            rank: 1,
            points: 1400,
            totalPoints: 1400,
            quizPoints: 1250,
            rewardPoints: 150,
            questionPoints: 50,
            answerPoints: 75,
            giftPoints: 25,
            attempts: 5,
            answered: 18,
            correct: 16,
            stickers: 2,
            percent: 89,
          },
          {
            name: "Lucas",
            player: "Lucas",
            rank: 2,
            points: 1275,
            totalPoints: 1275,
            quizPoints: 1110,
            rewardPoints: 165,
            questionPoints: 25,
            answerPoints: 40,
            giftPoints: 100,
            attempts: 1,
            answered: 6,
            correct: 5,
            stickers: 1,
            percent: 83,
          },
        ],
        totals: {},
      },
      season: {
        rows: [
          {
            name: "Marco",
            player: "Marco",
            rank: 1,
            points: 1725,
            totalPoints: 1725,
            quizPoints: 1500,
            rewardPoints: 225,
            attempts: 7,
            answered: 24,
            correct: 22,
            stickers: 3,
            percent: 92,
          },
          {
            name: "Lucas",
            player: "Lucas",
            rank: 2,
            points: 1500,
            totalPoints: 1500,
            quizPoints: 1310,
            rewardPoints: 190,
            questionPoints: 50,
            answerPoints: 40,
            giftPoints: 100,
            attempts: 2,
            answered: 10,
            correct: 9,
            stickers: 1,
            percent: 90,
          },
        ],
        totals: {},
      },
    });

    await page.route("**/api/leaderboard/summary?**", async (route) => {
      const url = new URL(route.request().url());
      summaryRequests += 1;
      summaryMethods.push(route.request().method());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, summary: buildRemoteSummary(url.searchParams.get("weekKey") || "2026-W27") }),
      });
    });
    await page.route("**/api/leaderboard/sync", async (route) => {
      syncRequests += 1;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, error: "Practice attempts must not be uploaded." }),
      });
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(() => window.loadQuizSuite());
    await seedPlayerPractice(page);

    await page.evaluate(() => {
      const now = new Date();
      const dateKey = typeof _quizDateKey === "function" ? _quizDateKey(now) : now.toISOString().slice(0, 10);
      const weekKey = typeof _quizWeekKey === "function" ? _quizWeekKey(now) : "2026-W27";
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
        { id: "roster-lucas", name: "Lucas", number: "7", position: "QB", positionGroup: "skill", accountUsername: "player" },
        { id: "roster-marco", name: "Marco", number: "12", position: "H", positionGroup: "skill", accountUsername: "marco12" },
      ]);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{
        id: "sync-local-quiz",
        player: "player",
        sourceType: "script",
        sourceId: "player-script-today",
        title: "Friday Walkthrough",
        // Deliberately larger than the remote player's verified score. This
        // catches any future return to max()/merged local standings.
        totalPoints: 9000,
        score: 8970,
        bonusPoints: 30,
        correct: 5,
        wrong: 1,
        answered: 6,
        totalQuestions: 10,
        remaining: 4,
        percent: 83,
        completed: false,
        dateKey,
        weekKey,
      }]);
      storageManager.set(STORAGE_KEYS.PLAYER_REWARD_EVENTS, [
        { id: "sync-reward-question", player: "player", type: "question", points: 25, status: "approved", dateKey, weekKey },
        { id: "sync-reward-answer", player: "player", type: "answer", points: 40, status: "approved", dateKey, weekKey },
        { id: "sync-reward-gift", player: "player", type: "gift", points: 100, status: "approved", dateKey, weekKey },
      ]);
      storageManager.set(STORAGE_KEYS.PLAYER_HELMET_STICKERS, [{
        id: "sync-sticker",
        player: "player",
        stickerKey: "do-your-job",
        label: "Do Your Job",
        icon: "🧠",
        color: "blue",
        description: "Handled the assignment.",
        dateKey,
        weekKey,
      }]);
    });

    await expect.poll(async () => page.evaluate(async () => {
      const result = await syncPlayerLeaderboardNow({ quiet: false });
      return result?.week?.rows?.map((row) => row.name) || [];
    })).toEqual(["Marco", "Lucas"]);
    expect(summaryRequests).toBeGreaterThan(0);
    expect(summaryMethods).toContain("GET");
    expect(syncRequests).toBe(0);

    await goToTab(page, "quiz");
    await expect(page.locator("#quiz.panel.active")).toBeVisible();
    const leaderboard = page.locator("#playerLeaderboardPage");
    await expect(leaderboard).toContainText("Practice progress");
    await expect(leaderboard).toContainText("Practice Weekly Goal");
    await expect(leaderboard).toContainText("9165 / 1000");
    await expect(leaderboard).toContainText("Practice-only point sources");
    await expect(leaderboard).toContainText("Server-verified board");
    await expect(leaderboard).toContainText("Verified weekly board");
    await expect(leaderboard).toContainText("Marco");
    await expect(leaderboard).toContainText("1400 pts");
    await expect(leaderboard).toContainText("Lucas");
    await expect(leaderboard).toContainText("1275 pts");
    // The practice-only recap legitimately shows the local 9165 total; the
    // verified row list must not be inflated by it.
    await expect(leaderboard.locator(".player-quiz-leaderboard-preview").first()).not.toContainText("9165 pts");
    await leaderboard.getByRole("button", { name: /^Season$/i }).click();
    await expect(leaderboard).toContainText("Verified season board");
    await expect(leaderboard).toContainText("1725 pts");
    await expect(leaderboard).toContainText("1500 pts");
    await assertNoHorizontalOverflow(page);
  });

  test("starts a Game Plan quiz from the released player-safe source", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await page.evaluate(() => {
      const gamePlanPlays = [
        {
          type: "Run",
          personnel: "11",
          formation: "Trips Rt",
          play: "Buck Sweep",
          respQ: "Read the force defender and get vertical.",
        },
        {
          type: "Pass",
          personnel: "10",
          formation: "Doubles",
          play: "Verts",
          respQ: "Hold the safety and win the hash.",
        },
      ];
      // Players must never reconstruct a quiz from a mutable coach board.
      // This exactly mirrors the narrow gamePlanQuiz projection delivered by
      // /player/release after a coach's normal automatic team save.
      storageManager.set(STORAGE_KEYS.PLAYER_GAME_PLAN_QUIZ, {
        id: "Monticello",
        title: "Monticello Camp",
        subtitle: "Monticello",
        bucketCount: 2,
        items: [
          { play: gamePlanPlays[0], period: "Run", sourceBox: "Run", scriptIndex: 0 },
          { play: gamePlanPlays[1], period: "Pass", sourceBox: "Pass", scriptIndex: 1 },
        ],
      });
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {
        "gameplan:Monticello": { state: "available" },
      });
    });

    await page.locator("#playerDashboardHome").getByRole("button", { name: /^Quiz$/i }).click();
    const hub = page.locator("#playerQuizHubOverlay");
    await expect(hub).toBeVisible();
    await expect(hub.locator("#playerQuizGamePlanStatus")).toContainText("Thin source");
    await expect(hub.locator("#playerQuizGamePlanStatus")).toContainText("Rules");
    await expect(hub.locator("#playerQuizGamePlanStatus")).toContainText("Diagrams");
    const modeGrid = hub.locator("#playerQuizModeGrid");
    await hub.getByRole("button", { name: /^Choose game plan$/i }).click();
    await modeGrid.scrollIntoViewIfNeeded();
    await modeGrid.getByRole("button", { name: /Game Plan Check/i }).click();
    await expect(modeGrid.getByRole("button", { name: /Game Plan Check/i })).toHaveClass(/is-selected/);
    await hub.getByRole("button", { name: /Start local practice/i }).click();

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz).toContainText("Game Plan Quiz");
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(2);
    await quiz.getByRole("button", { name: /Buck Sweep/i }).click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Correct");
    await quiz.locator("#scriptQuizNextBtn").click();
    await quiz.getByRole("button", { name: /Verts/i }).click();
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.locator(".sq-result-card")).toContainText("Game Plan");
    await expect(quiz.locator(".sq-result-card")).toContainText("27");
    await quiz.getByRole("button", { name: /^Practice$/i }).click();
    await expect(quiz).toBeHidden();
    await expect.poll(async () => page.evaluate(() => {
      const attempts = storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, []);
      const latest = attempts.at(-1);
      return {
        sourceType: latest?.sourceType,
        sourceId: latest?.sourceId,
        title: latest?.title,
        quizMode: latest?.quizMode,
        quizModeLabel: latest?.quizModeLabel,
        totalPoints: latest?.totalPoints,
        completed: latest?.completed,
      };
    })).toEqual({
      sourceType: "gameplan",
      sourceId: "Monticello",
      title: "Game Plan Check: Game Plan Quiz",
      quizMode: "gameplan",
      quizModeLabel: "Game Plan Check",
      totalPoints: 27,
      completed: true,
    });
    await assertNoHorizontalOverflow(page);
  });

  test("keeps long quiz answer labels readable on mobile", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);

    await page.evaluate(() => {
      script = [
        {
          personnel: "11",
          formation: "Trips Rt Stack Nasty",
          play: "Buck Sweep Keep Alert",
          preferredDown: "2",
          preferredDistance: "Long",
          preferredFieldPosition: "Green",
          respQ: "Secure the force defender, keep outside leverage, and climb only after the safety folds inside.",
        },
        {
          personnel: "10",
          formation: "Doubles Nub Rt",
          play: "Verts Switch Read",
          preferredDown: "3",
          preferredDistance: "Medium",
          respQ: "Stem vertical, hold the near safety with your eyes, and win the hash before snapping flat.",
        },
        {
          personnel: "12",
          formation: "Wing Lt Tight",
          play: "Power Read Bluff",
          preferredDown: "1",
          preferredDistance: "Short",
          respQ: "Open play side, sell the mesh with tempo, then carry the keep fake through the alley.",
        },
        {
          personnel: "11",
          formation: "Trips Lt Bunch",
          play: "Bubble Gift Lock",
          preferredDown: "1",
          preferredDistance: "Medium",
          respQ: "Catch, replace the blitzing overhang, and get north after the first color declares.",
        },
      ];
      startScriptQuiz({ positionKey: "respQ", title: "Long Rule Quiz" });
    });

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz.locator("#scriptQuizScenario")).toHaveClass(/script-quiz-scenario--(?:very-)?long-choices/);
    await expect(quiz.locator("#scriptQuizScenario")).not.toContainText(/Context|Your Spot/i);
    await expect(quiz.locator(".script-quiz-choice")).toHaveCount(4);

    const metrics = await page.evaluate(() => {
      const panel = document.querySelector("#scriptQuizOverlay .script-quiz-panel");
      const nav = document.querySelector("#scriptQuizOverlay .script-quiz-nav");
      const question = document.querySelector("#scriptQuizOverlay .sq-scenario-hint");
      const detail = document.querySelector("#scriptQuizOverlay .sq-scenario-block--quiz-detail .sq-scenario-value");
      const choices = Array.from(document.querySelectorAll("#scriptQuizOverlay .script-quiz-choice"));
      const labels = Array.from(document.querySelectorAll("#scriptQuizOverlay .sq-choice-label"));
      const choiceRects = choices.map((choice) => choice.getBoundingClientRect());
      const labelStyles = labels.map((label) => {
        const style = getComputedStyle(label);
        return {
          fontSize: parseFloat(style.fontSize),
          lineClamp: style.webkitLineClamp,
          overflow: style.overflow,
        };
      });
      const panelRect = panel?.getBoundingClientRect();
      const navRect = nav?.getBoundingClientRect();
      return {
        panelBottom: panelRect?.bottom || 0,
        viewportHeight: window.innerHeight,
        choices: choiceRects.map((rect) => ({
          height: rect.height,
          top: rect.top,
          bottom: rect.bottom,
        })),
        navTop: navRect?.top || 0,
        questionFontSize: question ? parseFloat(getComputedStyle(question).fontSize) : 0,
        detailFontSize: detail ? parseFloat(getComputedStyle(detail).fontSize) : 0,
        minFontSize: Math.min(...labelStyles.map((style) => style.fontSize)),
        allClamped: labelStyles.every((style) => style.lineClamp === "2" && style.overflow === "hidden"),
      };
    });

    expect(metrics.panelBottom).toBeLessThanOrEqual(metrics.viewportHeight + 1);
    expect(metrics.choices).toHaveLength(4);
    expect(Math.min(...metrics.choices.map((choice) => choice.height))).toBeGreaterThanOrEqual(44);
    expect(Math.max(...metrics.choices.map((choice) => choice.bottom))).toBeLessThanOrEqual(metrics.navTop + 1);
    expect(metrics.questionFontSize).toBeGreaterThanOrEqual(20);
    expect(metrics.detailFontSize).toBeGreaterThanOrEqual(16);
    expect(metrics.minFontSize).toBeGreaterThanOrEqual(12);
    expect(metrics.allClamped).toBe(true);
    await assertNoHorizontalOverflow(page);
  });

  test("opens an exact coach reply before marking its alert read", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    const playId = await page.evaluate(() => {
      storageManager.set(STORAGE_KEYS.PLAYER_RELEASE_STATE, {
        schema: "bcoffense.player-release/v1",
        teamId: getCurrentAuthUser().teamId,
        revision: "mobile-messaging-test",
        releaseKey: "mobile-messaging-test",
      });
      return getPlayThreadId(plays[0]);
    });
    const targetPostId = "reply-after-the-first-page";
    let requestedPost = "";
    let markReadCount = 0;
    let finishRequest;
    const gate = new Promise((resolve) => { finishRequest = resolve; });
    let finishRelease;
    const releaseGate = new Promise((resolve) => { finishRelease = resolve; });
    await page.route("**/player/release", async (route) => {
      await releaseGate;
      await route.fulfill({ status: 304 }).catch(() => {});
    });
    const makePost = (id, body) => ({ id, body, postType: "comment", authorName: "Coach", authorRole: "coach", createdAt: 100 });
    await page.route("**/api/notifications?**", (route) => route.fulfill({ json: {
      ok: true, unread: 1, hasMore: false,
      notifications: [{ id: "focused-alert", type: "coach_reply", title: "Coach answered your question",
        deepLink: `play:${playId}?post=${targetPostId}`, createdAt: 100, read: false }],
    } }));
    await page.route("**/api/notifications/focused-alert", (route) => {
      expect(route.request().method()).toBe("PATCH");
      markReadCount++;
      return route.fulfill({ json: { ok: true } });
    });
    await page.route(`**/api/threads/${playId}*`, async (route) => {
      const target = new URL(route.request().url()).searchParams.get("post");
      if (target) {
        requestedPost = target;
        await gate;
      }
      const posts = target
        ? [{ ...makePost("question-26", "Where is my landmark?"), replies: [makePost(targetPostId, "Aim for the outside hip.")], replyCount: 1 }]
        : [makePost("post-1", "First message in the full discussion.")];
      await route.fulfill({ json: { ok: true, thread: { id: "focus-thread", total: 27 }, posts, hasMore: !target } });
    });

    await page.locator("#notifBellBtn").click();
    await page.getByText("Coach answered your question", { exact: true }).click();
    await expect.poll(() => requestedPost).toBe(targetPostId);
    expect(markReadCount).toBe(0);
    finishRequest();
    const discussion = page.locator("#ppDiscDrawer");
    const exactPost = discussion.locator(`[data-post-id="${targetPostId}"]`);
    await expect(exactPost).toBeFocused();
    await expect(exactPost).toContainText("Aim for the outside hip.");
    await expect(discussion).toContainText("Teammates and coaches can see approved messages on this play.");
    await expect.poll(() => markReadCount).toBe(1);
    finishRelease();

    await discussion.getByRole("button", { name: "Show full discussion" }).click();
    await expect(discussion).toContainText("First message in the full discussion.");
    await expect(discussion.getByRole("button", { name: /Load more|Earlier messages/ })).toBeVisible();
  });

  test("filters Updates across pages and ignores a slow previous filter", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    const item = (id, title, type = "coach_reply") => ({ id, title, type, createdAt: 100, read: false });
    let practiceRequested = false;
    let releasePractice;
    const practiceGate = new Promise((resolve) => { releasePractice = resolve; });
    await page.route("**/api/notifications?**", async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("filter") === "practice") {
        practiceRequested = true;
        await practiceGate;
        await route.fulfill({ json: { ok: true, unread: 2, notifications: [item("p1", "Old practice response", "script_published")] } }).catch(() => {});
        return;
      }
      const question = query.get("filter") === "questions";
      const cursor = query.get("cursor");
      const notifications = question
        ? [cursor ? item("q2", "Another coach reply") : item("q1", "Your coach replied")]
        : [];
      await route.fulfill({ json: {
        ok: true, unread: 2, notifications, hasMore: question && !cursor,
        nextCursor: question && !cursor ? "0.100.q1" : null,
      } });
    });
    await page.route("**/api/notifications", (route) => route.fulfill({
      status: 503, json: { ok: false, error: "Try again later." },
    }));
    await page.locator("#notifBellBtn").click();
    const updates = page.getByRole("dialog", { name: "Updates", exact: true });
    await updates.getByRole("button", { name: "Practice", exact: true }).click();
    await expect.poll(() => practiceRequested).toBe(true);
    await updates.getByRole("button", { name: "Questions", exact: true }).click();
    await expect(updates.getByText("Your coach replied")).toBeVisible();
    releasePractice();
    await expect(updates.getByText("Old practice response")).toHaveCount(0);
    await updates.getByRole("button", { name: "Load more", exact: true }).click();
    await expect(updates.getByText("Another coach reply")).toBeVisible();
    await updates.getByRole("button", { name: "Mark all read" }).click();
    await expect(page.locator(".toast").filter({ hasText: "Could not mark updates read. Try again." })).toBeVisible();
    await expect(updates.locator(".notif-item--unread")).toHaveCount(2);
    await assertNoHorizontalOverflow(page);
  });

  test("keeps older Updates and their cursor when a new message arrives", async ({ page }) => {
    const initialUpdates = Array.from({ length: 90 }, (_, index) => ({
      id: `update-${index}`, type: "team_update", category: "updates", title: `Update ${index}`,
      createdAt: 1000 - index, read: false,
    }));
    let updates = initialUpdates;
    let lastCursor;
    await page.route("**/api/notifications?**", async (route) => {
      const query = new URL(route.request().url()).searchParams;
      const cursor = query.get("cursor");
      if (cursor) lastCursor = cursor;
      const offset = cursor ? updates.findIndex((item) => cursor.endsWith(`.${item.id}`)) + 1 : 0;
      const notifications = updates.slice(offset, offset + Number(query.get("limit")));
      const last = notifications.at(-1);
      const hasMore = offset + notifications.length < updates.length;
      await route.fulfill({ json: {
        ok: true, unread: updates.length, notifications, hasMore,
        nextCursor: hasMore ? `1.${last.createdAt}.${last.id}` : null,
      } });
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await page.locator("#notifBellBtn").click();
    const drawer = page.getByRole("dialog", { name: "Updates", exact: true });
    const more = drawer.getByRole("button", { name: "Load more", exact: true });
    await more.click();
    await expect(drawer.getByText("Update 49", { exact: true })).toHaveCount(1);
    await more.click();
    await expect(drawer.getByText("Update 74", { exact: true })).toHaveCount(1);

    updates = [{ ...initialUpdates[0], id: "incoming", title: "New practice update", createdAt: 1001 }, ...initialUpdates];
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
      data: { type: "PUSH_NOTIFICATION_RECEIVED" },
    })));
    await expect(drawer.getByText("New practice update", { exact: true })).toHaveCount(1);
    await expect(drawer.getByText("Update 74", { exact: true })).toHaveCount(1);
    await more.click();
    await expect(drawer.getByText("Update 75", { exact: true })).toHaveCount(1);
    expect(lastCursor).toBe("1.926.update-74");
  });

  test("resumes a cold push receipt only after secure sign-in", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback fixture's signed-out entry path.");
    const reads = [];
    await page.route("**/api/notifications/pending-quiz-alert", async (route) => {
      reads.push(route.request().method());
      await route.fulfill({ json: {
        ok: true,
        notification: { id: "pending-quiz-alert", type: "new_quiz", title: "Quiz ready", deepLink: "quiz", read: false },
      } });
    });
    await page.goto("/?pushId=pending-quiz-alert&push=script%3Auntrusted-hint");
    const loginOverlay = page.locator("#authLoginOverlay");
    await expect(loginOverlay).toBeVisible();
    expect(reads).toEqual([]);
    const roleButton = loginOverlay.locator('[data-login-role="player"]');
    if (await roleButton.count()) await roleButton.click();
    await loginOverlay.locator("#authUsername").fill("player");
    await loginOverlay.locator("#authPassword").fill("password");
    await loginOverlay.locator("#authLoginForm").evaluate((form) => form.requestSubmit());
    await expect.poll(() => reads, { timeout: 25_000 }).toEqual(["GET", "PATCH"]);
    await expect(page.locator("body")).toHaveAttribute("data-active-tab", "quiz");
  });

  test("a newer push tap can open while an older receipt check is slow", async ({ page }) => {
    const reads = [];
    let finishOlder;
    const older = new Promise((resolve) => { finishOlder = resolve; });
    await page.route("**/api/notifications/older-push", async (route) => {
      reads.push(`older:${route.request().method()}`);
      await older;
      await route.fulfill({ json: { ok: true, notification: {
        id: "older-push", type: "team_update", title: "Older update", deepLink: "dashboard", createdAt: 100, read: false,
      } } }).catch(() => {});
    });
    await page.route("**/api/notifications/newer-push", (route) => {
      reads.push(`newer:${route.request().method()}`);
      return route.fulfill({ json: { ok: true, notification: {
        id: "newer-push", type: "new_quiz", title: "New quiz", deepLink: "quiz", createdAt: 101, read: false,
      } } });
    });
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    const tap = (id) => page.evaluate((notificationId) => {
      navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "PUSH_NOTIFICATION_CLICK", notificationId } }));
    }, id);

    try {
      await tap("older-push");
      await expect.poll(() => reads).toContain("older:GET");
      await tap("newer-push");
      await expect.poll(() => reads).toEqual(["older:GET", "newer:GET", "newer:PATCH"]);
      await expect(page.locator("body")).toHaveAttribute("data-active-tab", "quiz");
    } finally {
      finishOlder();
    }
  });

  test("returns focus to the Home Updates button after a new unread count refreshes Home", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 1 } }));
    await page.route("**/api/notifications?**", (route) => route.fulfill({
      json: { ok: true, unread: 2, hasMore: false, notifications: [{
        id: "qa-updates-focus", type: "team_update", title: "A new update", read: false, createdAt: 100,
      }] },
    }));
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await page.evaluate(() => refreshNotificationStatus());

    const opener = page.locator("#playerDashboardHome .player-home-updates");
    await expect(opener).toHaveText(/1 unread update/);
    await opener.tap();
    const drawer = page.getByRole("dialog", { name: "Updates", exact: true });
    await expect(drawer.getByText("A new update", { exact: true })).toBeVisible();
    await expect(opener).toHaveText(/2 unread updates/);
    await drawer.getByRole("button", { name: "Close notifications", exact: true }).tap();
    await expect(drawer).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("makes player notifications and offline states clear", async ({ page, context }) => {
    await page.route("**/api/notifications/count", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, unread: 1 }),
      });
    });
    await page.route("**/api/notifications?**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          unread: 1,
          hasMore: false,
          notifications: [{
            id: "notif-practice-1",
            type: "script_published",
            title: "Coach posted Friday Walkthrough",
            body: "Open it before practice and review your rules.",
            read: false,
            createdAt: Math.floor(Date.now() / 1000) - 90,
            deepLink: "",
          }],
        }),
      });
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);

    const alertsBtn = page.locator("#playerDashboardHome .player-notify-btn");
    await expect(alertsBtn).toBeVisible();
    await expect(alertsBtn).not.toContainText(/coming soon/i);
    await alertsBtn.click();

    const drawer = page.locator("#notifDrawer");
    await expect(drawer).toHaveClass(/is-open/);
    await expect(page.locator("#notifBackdrop")).not.toHaveAttribute("hidden", "");
    await expect(drawer.getByText("Coach posted Friday Walkthrough")).toBeVisible();
    const titleIcon = drawer.getByRole("heading", { name: "Updates", exact: true }).locator('svg use[href$="#bell"]');
    const itemIcon = drawer.locator('#notif-notif-practice-1 .notif-item-icon svg use[href$="#clipboard-list"]');
    await expect.poll(() => titleIcon.evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
    await expect.poll(() => itemIcon.evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
    await expect(drawer.locator("#pushNotifFooter")).toBeVisible();
    await expect(drawer.locator("#pushNotifStatus")).toContainText(
      /Practice alerts|Home will show your updates|Checking alert settings|Alerts are off/i,
    );
    await expect(drawer).not.toContainText(/coming soon/i);

    await drawer.getByRole("button", { name: /Close notifications/i }).click();
    await expect(drawer).not.toHaveClass(/is-open/);
    await expect(page.locator("#notifBackdrop")).toHaveAttribute("hidden", "");

    await context.setOffline(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      if (typeof renderPlayerDashboardHome === "function") renderPlayerDashboardHome();
    });
    await expect(page.locator("#playerDashboardHome .player-notify-btn")).toContainText("Offline Practice");
    await page.locator("#playerDashboardHome .player-notify-btn").click();
    await expect(drawer).toHaveClass(/is-open/);
    await expect(drawer.getByText("Offline practice is available")).toBeVisible();
    await expect(drawer).toContainText(/loaded practice still works/i);
    await expect(drawer.locator("#pushNotifStatus")).toContainText(/Alert settings wait for connection|Home will show your updates/i);
    await assertNoHorizontalOverflow(page);
  });

  test("retries Updates and opens Practice from the same drawer on a short phone", async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    let requests = 0;
    const update = { id: "qa-open-home", type: "team_update", title: "New team resources", read: false,
      createdAt: Math.floor(Date.now() / 1000), deepLink: "dashboard" };
    await page.route("**/api/notifications/qa-open-home", async (route) => {
      expect(route.request().method()).toBe("PATCH");
      expect(await page.locator("body").getAttribute("data-active-tab")).toBe("dashboard");
      update.read = true;
      await route.fulfill({ json: { ok: true } });
    });
    await page.route("**/api/notifications?**", (route) => {
      requests++;
      return requests === 1
        ? route.fulfill({ status: 503, json: { ok: false } })
        : route.fulfill({ json: { ok: true, hasMore: false,
          unread: Number(requests > 2 && !update.read), notifications: requests > 2 ? [update] : [] } });
    });
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await page.locator("#notifBellBtn").tap();

    const drawer = page.getByRole("dialog", { name: "Updates", exact: true });
    const retry = drawer.getByRole("button", { name: "Retry", exact: true });
    const practice = drawer.getByRole("button", { name: "Open Practice", exact: true });
    await expect(retry).toBeVisible();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await retry.focus();
    await retry.press("Enter");
    await expect(practice).toBeVisible();
    await expect(practice).toBeFocused();
    await practice.tap();
    await expect(page.locator("body")).toHaveAttribute("data-active-tab", "script");
    await expect(drawer).toBeHidden();
    await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);

    await page.locator("#notifBellBtn").tap();
    const alert = drawer.getByRole("button", { name: /New team resources/ });
    const read = page.waitForResponse("**/api/notifications/qa-open-home");
    await alert.press("Enter");
    await expect(drawer).toBeHidden();
    expect((await read).ok()).toBe(true);
  });

  test("sends a play question from the phone keyboard and merges its receipt in place", async ({ page }, testInfo) => {
    if (testInfo.project.name === "phone-narrow") await page.setViewportSize({ width: 320, height: 568 });
    const text = "If Q & H see a safety < 5 steps away, who takes it? The note reads &lt;.";
    const makePost = (id, body, createdAt) => ({
      id, body, createdAt, postType: "comment", moderationStatus: "approved",
      authorName: "Coach", authorRole: "coach", reactions: [], replies: [], replyCount: 0,
    });
    const latest = makePost("latest", "Coach’s latest reminder", 101);
    latest.replies = [makePost("coach-tip", "Keep your outside arm free.", 101)];
    latest.replyCount = 1;
    const earlier = makePost("earlier", "Coach’s first reminder", 100);
    let confirmPost;
    let sendHistory;
    const receiptGate = new Promise((resolve) => { confirmPost = resolve; });
    const historyGate = new Promise((resolve) => { sendHistory = resolve; });
    let receipt;
    let authorId;
    const submitted = [];
    const earlierRequests = [];
    await page.route("**/api/posts/latest/react", async (route) => {
      const choice = route.request().postDataJSON();
      latest.reactions = [{ key: choice.reaction_key, count: 1, mine: true }];
      await route.fulfill({ json: { ok: true, reactions: latest.reactions } });
    });
    await page.route("**/api/threads/**", async (route) => {
      if (route.request().method() === "POST") {
        const payload = route.request().postDataJSON();
        submitted.push(payload);
        await receiptGate;
        const storedBody = payload.body.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        receipt = { ...makePost(payload.client_post_id, storedBody, 102),
          postType: "question", questionState: "open", authorId, authorName: "Player", authorRole: "player" };
        await route.fulfill({ json: { ok: true, post: receipt } });
        return;
      }
      const before = new URL(route.request().url()).searchParams.get("before");
      if (before) earlierRequests.push(before);
      else await historyGate;
      const posts = before ? [earlier, latest] : [latest, ...(receipt ? [receipt] : [])];
      await route.fulfill({ json: { ok: true, posts, hasMore: !before, beforeCursor: before ? null : latest.id,
        thread: { id: "quick-discussion", total: receipt ? 3 : 2, locked: false } } });
    });
    try {
      await login(page, { role: "player", username: "player" });
      await dismissFirstUse(page);
      await seedPlayerPractice(page);
      authorId = await page.evaluate(() => getCurrentAuthUser().d1UserId || null);
      await page.evaluate(() => askCoachAboutPlay("0"));
      const panel = page.locator("#pbWorkflowPanel");
      const composer = panel.locator("textarea.disc-textarea");
      await expect(composer).toBeVisible();
      await expect(panel.getByText(latest.body)).toHaveCount(0);
      sendHistory();
      await expect(panel.getByText(latest.body)).toBeVisible();
      const comment = panel.locator('[data-post-id="latest"]');
      const reply = comment.locator('[data-post-id="coach-tip"]');
      await expect(reply.getByRole("button", { name: "Got it", exact: true })).toBeVisible();
      await expect(reply.getByRole("button", { name: "Helpful", exact: true })).toBeVisible();
      const react = comment.getByRole("button", { name: /^Great play/ });
      const request = page.waitForRequest("**/api/posts/latest/react");
      await react.click();
      expect((await request).postDataJSON()).toEqual({ reaction_key: "football", selected: true });
      await expect(react).toHaveAttribute("aria-pressed", "true");
      await expect(react).toHaveCount(1);
      await expect(composer).toHaveAttribute("enterkeyhint", "send");
      await composer.fill(text);
      await modelDiscussionKeyboard(page, true);
      await expectDiscussionFieldAboveKeyboard(composer);
      await composer.press("Shift+Enter");
      await expect(composer).toHaveValue(`${text}\n`);
      await panel.getByRole("button", { name: "New line", exact: true }).click();
      await expect(composer).toHaveValue(`${text}\n\n`);
      await composer.dispatchEvent("keydown", { key: "Enter", isComposing: true, cancelable: true, bubbles: true });
      expect(submitted).toHaveLength(0);
      await composer.fill(text);
      await page.evaluate(() => {
        const panel = document.getElementById("pbWorkflowPanel");
        document.addEventListener("click", (event) => {
          if (event.target.closest('[data-action="submitDiscPost"]')) {
            panel.dataset.testSentWithinTap = String(Boolean(panel.querySelector("[data-disc-client-post]")));
          }
        }, { once: true });
      });
      await composer.press("Enter");
      await expect(panel).toHaveAttribute("data-test-sent-within-tap", "true");
      const senderRow = panel.locator("[data-disc-client-post]");
      await expect(senderRow).toContainText(text);
      const clientId = await senderRow.getAttribute("data-disc-client-post");
      await expect(panel.locator(`[data-post-id="${clientId}"]`)).toHaveCount(0);
      await expect(panel.getByText("Message sent", { exact: true })).toHaveCount(0);
      const composerReceipt = panel.locator("[data-disc-composer-receipt]");
      await expect(composerReceipt).toBeEmpty();
      await expect(composer).toHaveValue("");
      confirmPost();
      const sentPost = panel.locator(`[data-post-id="${clientId}"]`);
      await expect(sentPost.locator(".disc-post-body")).toHaveText(text);
      await expect(sentPost.getByRole("status")).toHaveText("Message sent");
      await expect(composerReceipt).toHaveText("Sent");
      await expect(composerReceipt.locator('svg use[href$="#check"]')).toHaveCount(1);
      expect(submitted).toHaveLength(1);
      await modelDiscussionKeyboard(page, false);
      await expect(sentPost.getByRole("button", { name: "Same question", exact: true })).toBeVisible();
      const replyIcon = sentPost.getByRole("button", { name: "Reply", exact: true }).locator('svg use[href$="#arrow-back-up"]');
      await expect.poll(() => replyIcon.evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
      await sentPost.getByRole("button", { name: "More reactions", exact: true }).click();
      const picker = page.getByRole("dialog", { name: "Choose a reaction" });
      const likeIcon = picker.getByRole("button", { name: "Like", exact: true }).locator('svg use[href$="#thumb-up"]');
      await expect.poll(() => likeIcon.evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
      await picker.getByRole("button", { name: "Close reaction picker", exact: true }).click();
      await sentPost.locator("summary.disc-more-btn").click();
      await sentPost.locator('[data-action="startEditPost"]').click();
      await expect(sentPost.locator(".disc-edit-textarea")).toHaveValue(text);
      await expect(sentPost.locator(".disc-more-menu")).toBeHidden();
      await sentPost.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(senderRow).toHaveCount(0);
      await panel.getByRole("button", { name: "Earlier messages", exact: true }).click();
      await expect(panel.locator("[data-disc-posts] > .disc-post > .disc-post-content > .disc-post-body")).toHaveText([earlier.body, latest.body, text]);
      expect(earlierRequests).toEqual([latest.id]);
    } finally {
      sendHistory();
      confirmPost();
    }
  });

  test("keeps a focused My Questions reply scoped and saves quick typing through a drawer close", async ({ page }, testInfo) => {
    if (testInfo.project.name === "phone-narrow") await page.setViewportSize({ width: 320, height: 568 });
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    const questionId = "question-to-answer";
    const unrelatedId = "877ba71d-b4d0-4c53-9904-400a0a9d6ab2";
    const unrelatedBody = "My other question is waiting for review.";
    const draftBody = "Does that rule change if they shift late?";
    const deliveredReplyId = "player-follow-up";
    let sendCount = 0;
    const playId = await page.evaluate((parentId) => {
      const auth = getCurrentAuthUser();
      storageManager.set(STORAGE_KEYS.PLAYER_RELEASE_STATE, {
        schema: "bcoffense.player-release/v1", teamId: auth.teamId,
        revision: "question-reply-mobile", releaseKey: "question-reply-mobile",
      });
      // Hold only the first reply draft read. A player can type before the device finishes reading it.
      const createDraft = window.discussionOutbox.draft;
      let held = false;
      window.discussionOutbox.draft = (play, parent) => {
        const draft = createDraft(play, parent);
        if (held || parent !== parentId) return draft;
        held = true;
        return { ...draft, load: () => new Promise(() => {}) };
      };
      return getPlayThreadId(plays[0]);
    }, questionId);
    const question = { id: questionId, postId: questionId, playId: decodeURIComponent(playId),
      postType: "question", moderationStatus: "approved", body: "What is my rule on this play?",
      authorName: "Player", authorRole: "player", createdAt: 100, replies: [], replyCount: 0 };
    let published = true;
    let checkedOwnStatus = false;
    await page.route("**/api/questions/mine?**", (route) => route.fulfill({ json: { ok: true,
      questions: [question], hasMore: false, summary: { open: 1, answered: 0, resolved: 0 } } }));
    await page.route(`**/api/threads/${playId}*`, (route) => {
      if (route.request().method() === "POST") {
        const payload = route.request().postDataJSON();
        if (payload.parent_post_id === questionId) {
          sendCount++;
          expect(payload.body).toBe(draftBody);
          const followup = { id: deliveredReplyId, parentPostId: questionId, body: draftBody, postType: "comment",
            moderationStatus: "approved", authorName: "Player", authorRole: "player", createdAt: 101 };
          question.replies = [followup];
          question.replyCount = 1;
          return route.fulfill({ json: { ok: true, post: followup } });
        }
        return route.fulfill({ json: { ok: true, post: { id: unrelatedId, moderationStatus: "pending_review" } } });
      }
      const params = new URL(route.request().url()).searchParams;
      if (params.get("post") === questionId && params.getAll("own").includes(unrelatedId)) checkedOwnStatus = true;
      return route.fulfill({ json: { ok: true, thread: { id: "questions-thread", total: published ? 1 : 0 },
        posts: published ? [question] : [],
        hasMore: false, ownPostStates: [{ id: unrelatedId, moderationStatus: "pending_review" }] } });
    });
    await page.evaluate(({ id, playId, body }) => window.discussionOutbox.send({ id, playId, body, postType: "question" }),
      { id: unrelatedId, playId, body: unrelatedBody });

    await page.locator("#playerPortalBtn").click();
    const portal = page.locator("#playerPortalOverlay");
    await expect(portal.getByText(unrelatedBody)).toBeVisible();
    await portal.locator("#pportList").getByRole("button", { name: "Reply", exact: true }).click();
    const reply = page.getByRole("dialog", { name: "Reply composer" });
    await expect(reply).toBeVisible();
    expect(checkedOwnStatus).toBe(true);
    await expect(page.locator("#ppDiscDrawer").getByText(unrelatedBody)).toHaveCount(0);

    const replyText = reply.getByRole("textbox");
    await replyText.fill(draftBody);
    await modelDiscussionKeyboard(page, true);
    await expectDiscussionFieldAboveKeyboard(replyText);
    await expect(replyText).toBeFocused();
    await page.evaluate(() => closePresentationDiscussion());
    await expect(reply).toBeHidden();
    await modelDiscussionKeyboard(page, false);
    await expect.poll(() => page.evaluate(async ({ playId, questionId }) =>
      (await window.discussionOutbox.draft(playId, questionId).load())?.body, { playId, questionId })).toBe(draftBody);

    await page.evaluate((postId) => openPresentationDiscussion({ postId }), questionId);
    const discussion = page.locator("#ppDiscDrawer");
    const post = discussion.locator(`[data-post-id="${questionId}"]`);
    await expect(post).toBeFocused();
    await post.getByRole("button", { name: "Reply", exact: true }).click();
    await expect(replyText).toHaveValue(draftBody);
    await replyText.evaluate((textarea) => textarea.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertLineBreak", bubbles: true, cancelable: true,
    })));
    await expect(reply).toBeHidden();
    await expect(discussion.locator(`[data-post-id="${deliveredReplyId}"]`).getByRole("status")).toHaveText("Message sent");
    expect(sendCount).toBe(1);
    published = false;
    await page.evaluate(() => _discRefreshVisibleThreads());
    await expect(post).toHaveCount(0);
    await expect(discussion.getByRole("status")).toContainText("This message is no longer available.");
    await expect(discussion.getByRole("status")).toBeFocused();
  });

  test("recovers a Playbook question after a draft reload and a rejected send", async ({ page }) => {
    const original = "Where do I line up on Buck Sweep?";
    const edited = "What is my alignment when the edge widens?";
    const playId = encodeURIComponent("11::Trips Rt::Buck Sweep");
    const attempts = [];
    let rejectSend = true;
    let slowThread = true;
    await page.context().route("**/sw.js*", (route) => route.abort());
    await page.context().route((url) => decodeURIComponent(url.pathname) === `/api/threads/${decodeURIComponent(playId)}`, async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        if (slowThread) {
          slowThread = false;
          // This response intentionally outlasts the old Ask Coach timer.
          await new Promise((resolve) => setTimeout(resolve, 750));
        }
        await route.fulfill({ status: 503, json: { ok: false } });
        return;
      }
      const payload = request.postDataJSON();
      attempts.push({ payload, headers: request.headers() });
      if (rejectSend) {
        await route.fulfill({ status: 403, json: { ok: false, error: "This thread is locked." } });
        return;
      }
      await route.fulfill({ json: {
        ok: true,
        post: {
          id: payload.client_post_id, body: payload.body, postType: "question",
          moderationStatus: "approved", questionState: "open", authorName: "Player",
          authorRole: "player", reactions: [], replies: [], replyCount: 0, createdAt: 100,
        },
      } });
    });

    const setOfflineAndAsk = async () => {
      await page.evaluate(() => {
        Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
        askCoachAboutPlay("0");
      });
    };
    const reloadPlayer = async () => {
      await page.reload();
      await page.waitForFunction(() =>
        window.getCurrentAuthUser?.()?.role === "player" && document.body.classList.contains("app-ready"));
      await seedPlayerPractice(page);
    };
    const panel = page.locator("#pbWorkflowPanel");
    const textarea = panel.locator("textarea.disc-textarea").first();

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await setOfflineAndAsk();
    await page.evaluate(() => { filteredPlays.reverse(); });
    await expect(panel.locator("#pbWfPanelTitle")).toContainText("Buck Sweep");
    await expect(panel.locator(".disc-type-select")).toHaveValue("question");
    await textarea.fill(original);
    await expect.poll(() => page.evaluate(async (id) => (
      await window.discussionOutbox.draft(id).load()
    )?.body, playId)).toBe(original);

    await reloadPlayer();
    await setOfflineAndAsk();
    await expect(textarea).toHaveValue(original);
    await panel.getByRole("button", { name: /^Post$/ }).click();
    await expect(textarea).toHaveValue("");
    await expect(panel.getByText("Offline · will send when connected", { exact: true })).toBeVisible();
    await expect(panel.getByText(original)).toBeVisible();
    expect(attempts).toHaveLength(0);

    await reloadPlayer();
    await page.evaluate(() => openPlayerPortal());
    const outbox = page.locator("#pportOutbox");
    await expect(outbox.getByText("This thread is locked.")).toBeVisible();
    await expect(outbox.getByText(original)).toBeVisible();
    await expect(outbox.getByText("Trips Rt Buck Sweep · Question")).toBeVisible();
    expect(attempts).toHaveLength(1);
    const identity = await page.evaluate(() => window.getCurrentAuthUser());
    expect(attempts[0].headers["x-bc-expected-actor"]).toBe(identity.d1UserId || identity.username);
    expect(attempts[0].headers["x-bc-expected-team"]).toBe(identity.teamId);
    expect(attempts[0].payload.post_type).toBe("question");

    rejectSend = false;
    await outbox.getByRole("button", { name: "Edit" }).click();
    await outbox.getByRole("textbox", { name: "Edit message" }).fill(edited);
    await outbox.getByRole("button", { name: "Save & retry" }).click();
    await outbox.getByText("Recently sent (1)", { exact: true }).click();
    await expect(outbox.getByText("Sent", { exact: true })).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(attempts[1].payload.body).toBe(edited);
    expect(attempts[1].payload.client_post_id).not.toBe(attempts[0].payload.client_post_id);
  });

  test("keeps Swipe View discussion and play navigation stable", async ({ page }) => {
    await page.route("**/api/threads/**", async (route) => {
      const method = route.request().method();
      if (method === "POST") {
        const body = route.request().postDataJSON?.() || {};
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            post: {
              id: "post-1",
              body: body.body || "I need help with my rule.",
              postType: body.post_type || "question",
              questionState: "open",
              questionCategory: body.question_category || "assignment",
              moderationStatus: "approved",
              authorName: "player",
              authorRole: "player",
              authorId: "player",
              reactions: [],
              replies: [],
              replyCount: 0,
              createdAt: new Date().toISOString(),
            },
            moderation: { outcome: "approve" },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          thread: { id: "thread-1", total: 0, locked: false },
          posts: [],
          hasMore: false,
        }),
      });
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedPlayerPractice(page);
    await seedFirstPracticeDiagram(page);

    await page.evaluate(() => {
      const saved = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [...saved, {
        ...saved[0], id: "player-script-previous", name: "Monday Install", date: "2026-06-01",
      }]);
    });
    await page.getByRole("button", { name: /Open Practice/i }).first().click();
    const practice = page.locator("#script.panel.active");
    await expect(practice.locator(".player-practice-current")).toHaveCount(0);
    const archive = practice.locator(".player-practice-archive > summary");
    await expect(archive).toContainText("Previous practices");
    await archive.click();
    await expect(practice.locator(".player-practice-archive__list")).toContainText("Monday Install");
    await archive.click();
    await page.locator("#playerScriptNowBar").getByRole("button", { name: /Open Swipe View/i }).click();

    const presentation = page.locator("#playPresentationOverlay");
    await expect(presentation).toBeVisible();
    await expect(presentation).toHaveAttribute("data-presentation-open", "true");
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      for (const id of ["playPresentationNext", "playPresentationClose", "playPresentationDiscBtn"]) {
        const control = await presentation.locator(`#${id}`).boundingBox();
        expect(control.width, id).toBeGreaterThanOrEqual(44);
        expect(control.height, id).toBeGreaterThanOrEqual(44);
      }
    }
    await expect(page.locator("body")).toHaveClass(/play-presentation-open/);
    await expect(presentation.locator(".pp-player-study-strip")).toBeVisible();
    await expect(presentation.locator(".pp-player-status-row")).toBeVisible();
    await expect(presentation.locator(".pp-player-status-pill").filter({ hasText: /Rule: Q/i })).toBeVisible();
    await expect(presentation.getByText("Your Job")).toBeVisible();
    await expect(presentation.getByText("Showing Q rule")).toBeVisible();
    await expect(presentation.getByText("Secure the edge and finish through contact.")).toBeVisible();
    await expect(presentation.getByText("Coach says: watch the force defender first")).toBeVisible();
    await expect(presentation.locator("#playPresentationTitle")).toContainText("Trips Rt Buck Sweep");
    await expect(presentation.locator(".pp-diagram-canvas")).toBeVisible();
    await expect(presentation.locator("#playPresentationDiagramStatus")).toContainText("Diagram ready");
    await expect(presentation.locator(".pp-zoom-controls")).toBeHidden();
    await expect.poll(async () => {
      return page.evaluate(() => {
        const diagram = document.querySelector("#playPresentationDiagram")?.getBoundingClientRect();
        const rule = document.querySelector(".pp-player-rule")?.getBoundingClientRect();
        if (!diagram || !rule) return false;
        return diagram.top < rule.top && diagram.top < window.innerHeight * 0.35;
      });
    }).toBe(true);

    await presentation.getByRole("button", { name: /Ask the coach/i }).click();
    const drawer = page.locator("#ppDiscDrawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".disc-type-select")).toHaveValue("question");
    await drawer.locator(".disc-textarea").fill("What should I do if the edge widens?");
    await drawer.getByRole("button", { name: /^Post$/i }).click();
    await expect(drawer.locator(".disc-post-body").getByText("What should I do if the edge widens?")).toBeVisible();

    await drawer.getByRole("button", { name: /Close discussion/i }).click();
    await expect(drawer).toBeHidden();

    await presentation.locator("#playPresentationNext").click();
    await expect(presentation.locator("#playPresentationCounter")).toContainText("2 / 2");
    await expect(presentation.locator("#playPresentationNext")).toHaveAttribute("aria-label", "Start this script over");
    await presentation.locator("#playPresentationNext").click();
    await expect(presentation.locator("#playPresentationCounter")).toContainText("1 / 2");
    await expect(presentation.locator("#playPresentationTitle")).toContainText("Trips Rt Buck Sweep");

    await presentation.getByRole("button", { name: /Close presentation/i }).click();
    await expect(presentation).toBeHidden();
    await expect(page.locator("#script.panel.active")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/play-presentation-open/);
  });

  test("stages discussion question and answer rewards for coach approval", async ({ page }) => {
    await page.route("**/api/threads/**", async (route) => {
      const now = Math.floor(Date.now() / 1000);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          thread: { id: "thread-rewards", total: 2, locked: false },
          posts: [{
            id: "disc-question-1",
            body: "What should I do if the edge widens?",
            postType: "question",
            questionState: "open",
            questionCategory: "assignment",
            moderationStatus: "approved",
            authorName: "Lucas",
            authorRole: "player",
            authorId: "lucas-user",
            reactions: [],
            replyCount: 1,
            replies: [{
              id: "disc-answer-1",
              body: "Pin it and climb to the linebacker.",
              postType: "comment",
              moderationStatus: "approved",
              authorName: "Marco",
              authorRole: "player",
              authorId: "marco-user",
              reactions: [],
              replies: [],
              replyCount: 0,
              createdAt: now,
            }],
            createdAt: now,
          }],
          hasMore: false,
        }),
      });
    });

    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await mockStaffLeaderboardAwards(page);
    await page.evaluate((samplePlays) => {
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
        { id: "roster-lucas", name: "Lucas", number: "7", position: "QB", accountUsername: "lucas7" },
        { id: "roster-marco", name: "Marco", number: "12", position: "H", accountUsername: "marco12" },
      ]);
      _teamInvalidateReadCache(STORAGE_KEYS.TEAM_ROSTER);
      if (typeof plays !== "undefined") plays = samplePlays.map((play) => ({ ...play }));
      if (typeof filteredPlays !== "undefined") filteredPlays = plays.slice();
    }, PLAYER_PLAYS);

    await page.evaluate(async () => {
      const host = document.createElement("section");
      host.id = "discussionRewardTestHost";
      document.body.appendChild(host);
      await renderDiscussionSection(plays[0], host);
    });

    const host = page.locator("#discussionRewardTestHost");
    await expect(host.getByText("What should I do if the edge widens?")).toBeVisible();
    await expect(host.getByRole("button", { name: /Question \+/i })).toBeVisible();
    await expect(host.getByRole("button", { name: /Answer \+/i })).toBeVisible();

    await host.getByRole("button", { name: /Question \+/i }).click();
    await expect(page.getByRole("dialog", { name: /Stage Discussion Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Stage$/i }).click();
    await host.getByRole("button", { name: /Answer \+/i }).click();
    await expect(page.getByRole("dialog", { name: /Stage Discussion Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Stage$/i }).click();

    await expect.poll(() => page.evaluate(() => {
      const events = storageManager.get(STORAGE_KEYS.PLAYER_REWARD_EVENTS, []);
      return events.map((event) => ({
        player: event.player,
        type: event.type,
        status: event.status,
        source: event.source,
        points: event.points,
      }));
    })).toEqual([
      { player: "Lucas", type: "question", status: "pending_approval", source: "discussion", points: 15 },
      { player: "Marco", type: "answer", status: "pending_approval", source: "discussion", points: 25 },
    ]);
    await expect.poll(() => page.evaluate(() => {
      const summary = _buildCoachQuizLeaderboardSummary();
      return summary.rows
        .filter((row) => ["Lucas", "Marco"].includes(row.name))
        .map((row) => ({ name: row.name, totalPoints: row.totalPoints }));
    })).toEqual([
      { name: "Lucas", totalPoints: 0 },
      { name: "Marco", totalPoints: 0 },
    ]);

    await goToTab(page, "quiz");
    await page.locator("#coachQuizSetupPage").getByRole("tab", { name: /^Rewards$/ }).click();
    const awardHistory = page.locator("#coachQuizSetupPage .coach-quiz-award-history-panel");
    await expect(awardHistory).toContainText("Pending approval");
    await expect(awardHistory.getByRole("button", { name: /Approve Question reward for Lucas/i })).toBeVisible();
    await expect(awardHistory.getByRole("button", { name: /Approve Answer reward for Marco/i })).toBeVisible();

    await awardHistory.getByRole("button", { name: /Approve Question reward for Lucas/i }).click();
    await expect(page.getByRole("dialog", { name: /Approve Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Approve$/i }).click();
    await awardHistory.getByRole("button", { name: /Approve Answer reward for Marco/i }).click();
    await expect(page.getByRole("dialog", { name: /Approve Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Approve$/i }).click();

    await expect.poll(() => page.evaluate(() => {
      const summary = _buildCoachQuizLeaderboardSummary();
      return summary.rows
        .filter((row) => ["Lucas", "Marco"].includes(row.name))
        .map((row) => ({ name: row.name, totalPoints: row.totalPoints }))
        .sort((a, b) => a.name.localeCompare(b.name));
    })).toEqual([
      { name: "Lucas", totalPoints: 15 },
      { name: "Marco", totalPoints: 25 },
    ]);
    await expect.poll(() => page.evaluate(() =>
      storageManager.get(STORAGE_KEYS.PLAYER_REWARD_EVENTS, []).every((event) => event.status === "approved")
    )).toBe(true);
    await assertNoHorizontalOverflow(page);
  });

  test("enforces discussion reward caps and shows approved reward history", async ({ page }) => {
    await page.route("**/api/threads/**", async (route) => {
      const now = Math.floor(Date.now() / 1000);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          thread: { id: "thread-capped-rewards", total: 2, locked: false },
          posts: [{
            id: "disc-cap-question",
            body: "Do I pin the edge or climb if he widens?",
            postType: "question",
            questionState: "open",
            questionCategory: "assignment",
            moderationStatus: "approved",
            authorName: "Lucas",
            authorRole: "player",
            authorId: "lucas-user",
            reactions: [],
            replyCount: 1,
            replies: [{
              id: "disc-cap-answer",
              body: "Pin the edge first, then climb if he folds.",
              postType: "comment",
              moderationStatus: "approved",
              authorName: "Lucas",
              authorRole: "player",
              authorId: "lucas-user",
              reactions: [],
              replies: [],
              replyCount: 0,
              createdAt: now,
            }],
            createdAt: now,
          }],
          hasMore: false,
        }),
      });
    });

    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await mockStaffLeaderboardAwards(page);
    await page.evaluate(async (samplePlays) => {
      await loadQuizSuite();
      const now = new Date();
      const dateKey = _quizDateKey(now);
      const weekKey = _quizWeekKey(now);
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
        { id: "roster-lucas", name: "Lucas", number: "7", position: "QB", accountUsername: "lucas7" },
      ]);
      _teamInvalidateReadCache(STORAGE_KEYS.TEAM_ROSTER);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, {
        ...PLAYER_QUIZ_DEFAULT_SETTINGS,
        questionPoints: 15,
        answerPoints: 25,
        dailyRewardCap: 30,
        weeklyRewardCap: 30,
      });
      storageManager.set(STORAGE_KEYS.PLAYER_REWARD_EVENTS, [{
        id: "existing-approved-gift",
        player: "Lucas",
        type: "gift",
        label: "Coach Gift",
        points: 20,
        note: "Existing cap usage",
        status: "approved",
        dateKey,
        weekKey,
        createdAt: now.toISOString(),
      }]);
      if (typeof plays !== "undefined") plays = samplePlays.map((play) => ({ ...play }));
      if (typeof filteredPlays !== "undefined") filteredPlays = plays.slice();
    }, PLAYER_PLAYS);

    await page.evaluate(async () => {
      const host = document.createElement("section");
      host.id = "discussionCapTestHost";
      document.body.appendChild(host);
      await renderDiscussionSection(plays[0], host);
    });

    const host = page.locator("#discussionCapTestHost");
    await host.getByRole("button", { name: /Question \+/i }).click();
    await expect(page.getByRole("dialog", { name: /Stage Discussion Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Stage$/i }).click();
    await host.getByRole("button", { name: /Answer \+/i }).click();
    await expect(page.getByRole("dialog", { name: /Stage Discussion Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Stage$/i }).click();

    await goToTab(page, "quiz");
    await page.locator("#coachQuizSetupPage").getByRole("tab", { name: /^Rewards$/ }).click();
    const awardHistory = page.locator("#coachQuizSetupPage .coach-quiz-award-history-panel");
    await awardHistory.getByRole("button", { name: /Approve Question reward for Lucas/i }).click();
    await expect(page.getByRole("dialog", { name: /Approve Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Approve$/i }).click();
    await awardHistory.getByRole("button", { name: /Approve Answer reward for Lucas/i }).click();
    await expect(page.locator(".toast, .toast-notification").last()).toContainText(/cap/i);

    await expect.poll(() => page.evaluate(() => {
      const events = storageManager.get(STORAGE_KEYS.PLAYER_REWARD_EVENTS, []);
      return events.map((event) => ({
        sourcePostId: event.sourcePostId || event.id,
        type: event.type,
        status: event.status,
        points: event.points,
      })).sort((a, b) => a.sourcePostId.localeCompare(b.sourcePostId));
    })).toEqual([
      { sourcePostId: "disc-cap-answer", type: "answer", status: "pending_approval", points: 25 },
      { sourcePostId: "disc-cap-question", type: "question", status: "approved", points: 10 },
      { sourcePostId: "existing-approved-gift", type: "gift", status: "approved", points: 20 },
    ]);
    await expect.poll(() => page.evaluate(() => {
      const row = _buildCoachQuizLeaderboardSummary().rows.find((item) => item.name === "Lucas");
      return row && {
        totalPoints: row.totalPoints,
        questionPoints: row.questionPoints,
        answerPoints: row.answerPoints,
        giftPoints: row.giftPoints,
      };
    })).toEqual({ totalPoints: 30, questionPoints: 10, answerPoints: 0, giftPoints: 20 });

    await page.evaluate(() => openPlayerLeaderboardProfile("Lucas"));
    const profile = page.locator("#playerLeaderboardProfileOverlay");
    await expect(profile).toBeVisible();
    const rewardCard = profile.locator(".player-profile-card", { hasText: "Reward history" });
    await expect(rewardCard).toContainText("Question");
    await expect(rewardCard).toContainText("10 pts");
    await expect(rewardCard).toContainText("Gift");
    await expect(rewardCard).toContainText("20 pts");
    await expect(rewardCard).not.toContainText("Answer");
    await assertNoHorizontalOverflow(page);
  });

  test("captures quiz answer, recap, leaderboard, and profile screenshots @screenshots", async ({ page }, testInfo) => {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    const device = testInfo.project.name;
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await page.evaluate(() => window.loadQuizSuite());
    await page.evaluate(() => {
      const now = new Date();
      const dateKey = _quizDateKey(now);
      const weekKey = _quizWeekKey(now);
      storageManager.set(STORAGE_KEYS.A2HS_DISMISSED, Date.now());
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
        { id: "roster-lucas", name: "Lucas", number: "7", position: "QB", accountUsername: "player" },
        { id: "roster-marco", name: "Marco", number: "12", position: "H", accountUsername: "marco12" },
      ]);
      storageManager.set(STORAGE_KEYS.PLAYER_REWARD_EVENTS, [
        { id: "screen-question", player: "Lucas", type: "question", points: 25, note: "Asked a sharp edge question.", status: "approved", dateKey, weekKey, createdAt: now.toISOString() },
        { id: "screen-answer", player: "Lucas", type: "answer", points: 35, note: "Helped a teammate with the rule.", status: "approved", dateKey, weekKey, createdAt: now.toISOString() },
      ]);
      storageManager.set(STORAGE_KEYS.PLAYER_HELMET_STICKERS, [{
        id: "screen-sticker",
        player: "Lucas",
        stickerKey: "do-your-job",
        label: "Do Your Job",
        icon: "🧠",
        color: "blue",
        description: "Handled the assignment without needing extra coaching.",
        note: "Clean checks all week.",
        dateKey,
        weekKey,
      }]);
      script = [
        {
          personnel: "11",
          formation: "Trips Rt",
          play: "Buck Sweep",
          preferredDown: "1",
          preferredDistance: "Medium",
          respQ: "Secure the edge and finish through contact.",
          respNotes: "If force folds inside, climb now.",
          playerNotes: "Coach says: your eyes start on the force defender.",
        },
        {
          personnel: "10",
          formation: "Doubles",
          play: "Verts",
          preferredDown: "3",
          preferredDistance: "Long",
          respQ: "Win vertical leverage.",
        },
        {
          personnel: "12",
          formation: "Wing Lt",
          play: "Power",
          preferredDown: "2",
          preferredDistance: "Short",
          respQ: "Open play side and carry out keep fake.",
        },
        {
          personnel: "11",
          formation: "Trips Lt",
          play: "Bubble",
          preferredDown: "1",
          preferredDistance: "Short",
          respQ: "Catch, replace, and get north.",
        },
      ];
      startScriptQuiz({ positionKey: "respQ", title: "Friday Walkthrough Quiz" });
    });

    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await quiz.locator(".script-quiz-choice:not([data-arg$='::correct'])").first().click();
    await expect(quiz.locator("#scriptQuizAnswer")).toContainText("Review this one");
    await quiz.screenshot({ path: path.join(SCREENSHOTS_DIR, `player-quiz-answer-${device}.png`) });

    // The missed play comes back once as a retry question after the four plays.
    for (let i = 0; i < 4; i += 1) {
      await quiz.locator("#scriptQuizNextBtn").click();
      await quiz.locator(".script-quiz-choice[data-arg$='::correct']").click();
    }
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.locator(".sq-result-card")).toContainText("80%");
    await quiz.screenshot({ path: path.join(SCREENSHOTS_DIR, `player-quiz-recap-${device}.png`) });

    await quiz.getByRole("button", { name: /^Practice$/i }).click();
    await expect(quiz).toBeHidden();
    await goToTab(page, "quiz");
    const leaderboard = page.locator("#playerLeaderboardPage");
    await expect(leaderboard).toContainText("Practice-only local board");
    const installBanner = page.locator("#playerA2HSBanner");
    if ((await installBanner.count()) > 0 && await installBanner.isVisible()) {
      await installBanner.getByRole("button", { name: /Not now/i }).click();
      await expect(installBanner).toBeHidden();
    }
    await leaderboard.screenshot({ path: path.join(SCREENSHOTS_DIR, `player-leaderboard-${device}.png`) });
    await leaderboard.getByRole("button", { name: /Lucas/i }).click();
    const profile = page.locator("#playerLeaderboardProfileOverlay");
    await expect(profile).toBeVisible();
    await expect(profile).toContainText("Reward history");
    const rewardHistoryCard = profile.locator(".player-profile-card", { hasText: "Reward history" });
    await rewardHistoryCard.scrollIntoViewIfNeeded();
    await rewardHistoryCard.screenshot({ path: path.join(SCREENSHOTS_DIR, `player-profile-detail-${device}.png`) });
    await assertNoHorizontalOverflow(page);
  });

  test("keeps the coach quiz position preview readable and operable on phones", async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "quiz");

    const preview = page.locator(".coach-quiz-preview-toolbar");
    const heading = preview.getByRole("heading", { name: "Preview by player position" });
    const picker = preview.getByRole("group", { name: "Question preview position" });
    await expect(heading).toBeVisible();
    const headingRect = await heading.boundingBox();
    const pickerRect = await picker.boundingBox();
    expect(headingRect?.width).toBeGreaterThan(200);
    expect(pickerRect?.y).toBeGreaterThan((headingRect?.y ?? 0) + (headingRect?.height ?? 0));

    const positions = await picker.getByRole("button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return { width, height };
      }),
    );
    expect(positions.length).toBeGreaterThan(1);
    expect(positions.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);
    const rightTackle = picker.getByRole("button", { name: "RT", exact: true });
    await rightTackle.press("Enter");
    await expect(rightTackle).toHaveAttribute("aria-pressed", "true");
    await assertNoHorizontalOverflow(page);
  });

  test("saves coach quiz settings and applies custom scoring", async ({ page }) => {
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);

    await goToTab(page, "quiz");
    const setup = page.locator("#coachQuizSetupPage");
    await setup.getByRole("tab", { name: /^Settings$/ }).click();
    await expect(setup).toContainText("Quiz settings");
    const weeklyGoal = setup.locator("#coachQuizWeeklyGoal");
    await weeklyGoal.fill("1200");
    await page.evaluate(async () => {
      await refreshQuizAssignments({ quiet: true });
      await _preloadQuizSuite();
    });
    await expect(weeklyGoal).toBeFocused();
    await expect(weeklyGoal).toHaveValue("1200");
    await setup.locator("#coachQuizBaseCorrectPoints").fill("12");
    await setup.locator("#coachQuizScriptWeight").fill("2");
    await setup.locator("#coachQuizGameplanWeight").fill("1.5");
    await setup.locator("#coachQuizHonorRollMin").fill("80");
    await setup.locator("#coachQuizHonorRollBonus").fill("10");
    await setup.locator("#coachQuizHighHonorRollMin").fill("85");
    await setup.locator("#coachQuizHighHonorRollBonus").fill("20");
    await setup.locator("#coachQuizCoachesListMin").fill("90");
    await setup.locator("#coachQuizCoachesListBonus").fill("30");
    await setup.locator("#coachQuizMinBonusAnswers").fill("1");
    await setup.locator("#coachQuizQuestionPoints").fill("20");
    await setup.locator("#coachQuizAnswerPoints").fill("35");
    await setup.locator("#coachQuizGiftPoints").fill("60");
    await setup.locator("#coachQuizDailyRewardCap").fill("75");
    await setup.locator("#coachQuizWeeklyRewardCap").fill("200");
    await setup.locator("#coachQuizTypeResponsibility").uncheck();
    await setup.locator("#coachQuizTypeRuleToPlay").uncheck();
    await setup.locator("#coachQuizTypeDiagram").uncheck();
    await setup.locator("#coachQuizTypeSignal").uncheck();
    await setup.getByRole("button", { name: /Save Settings/i }).click();

    await expect.poll(() => page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_SETTINGS, null))).toMatchObject({
      weeklyGoal: 1200,
      baseCorrectPoints: 12,
      scriptWeight: 2,
      gameplanWeight: 1.5,
      honorRollMin: 80,
      honorRollBonus: 10,
      highHonorRollMin: 85,
      highHonorRollBonus: 20,
      coachesListMin: 90,
      coachesListBonus: 30,
      minBonusAnswers: 1,
      questionPoints: 20,
      answerPoints: 35,
      giftPoints: 60,
      dailyRewardCap: 75,
      weeklyRewardCap: 200,
      enabledQuestionTypes: ["call"],
    });
    await expect(setup).toContainText("1200 point goal");

    await page.evaluate(() => {
      script = [{
        personnel: "11",
        formation: "Trips Rt",
        play: "Buck Sweep",
        respQ: "Secure the edge.",
      }, {
        personnel: "10",
        formation: "Doubles",
        play: "Verts",
        respQ: "Win vertical leverage.",
      }];
      startScriptQuiz({ positionKey: "respQ", title: "Settings Scoring Quiz" });
    });
    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz.getByText("Which play starts from this formation?")).toBeVisible();
    await expect(quiz.locator(".sq-game-pill").filter({ hasText: "Formation Match" })).toBeVisible();
    await quiz.getByRole("button", { name: /Buck Sweep/i }).click();
    await quiz.locator("#scriptQuizNextBtn").click();
    // The planner varies repeat question types; the enabled "call" family is what matters here.
    await quiz.locator(".script-quiz-choice[data-arg$='::correct']").click();
    await quiz.locator("#scriptQuizNextBtn").click();
    await expect(quiz.locator(".sq-result-card")).toContainText("Coaches List");
    await expect(quiz.locator(".sq-result-card")).toContainText("80");
    await expect.poll(async () => page.evaluate(() => {
      const attempts = storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, []);
      return {
        totalPoints: attempts.at(-1)?.totalPoints,
        badge: attempts.at(-1)?.badge,
      };
    })).toMatchObject({ totalPoints: 80, badge: "Coaches List" });
    await quiz.getByRole("button", { name: /^Done$/i }).click();

    await openQuizHubInPlayerView(page);
    const hub = page.locator("#playerQuizHubOverlay");
    await expect(hub.locator("#playerQuizWeeklyPoints")).toContainText("80 / 1200");
    await hub.getByRole("button", { name: /Close Quiz Center/i }).click();
    await assertNoHorizontalOverflow(page);
  });

  test("honors coach quiz source publishing controls", async ({ page }) => {
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      const basePlay = {
        type: "Run",
        personnel: "11",
        formation: "Trips Rt",
        play: "Buck Sweep",
        respQ: "Read force and get vertical.",
        playerNotes: "Win the edge.",
      };
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
        id: "script-friday-quiz",
        name: "Friday Quiz",
        date: "2026-07-06",
        playerVisible: true,
        savedAt: new Date().toISOString(),
        plays: [{ ...basePlay }],
      }, {
        id: "script-hidden-quiz",
        name: "Hidden Quiz",
        date: "2026-07-05",
        playerVisible: true,
        savedAt: new Date().toISOString(),
        plays: [{ ...basePlay, play: "Verts", type: "Pass" }],
      }]);
      storageManager.set(STORAGE_KEYS.GAME_WEEK, {
        opponentName: "Monticello",
        opponentIndex: 0,
        weekLabel: "Camp",
      });
      storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, {
        Monticello: {
          assignments: {
            Run: [{ ...basePlay }],
          },
          customBoxes: [],
          targets: {},
          collapsed: [],
          notes: {},
          sort: {},
          hiddenBoxes: [],
          boxOrder: [],
          boxLabels: {},
          boxMeta: {},
          allowedPlayTypes: [],
          sheetTitle: "Monticello Camp",
          printPreset: "",
          wristbandAutoBoxId: "",
        },
      });
    });

    await goToTab(page, "quiz");
    const setup = page.locator("#coachQuizSetupPage");
    const friday = setup.locator(".coach-quiz-source-card").filter({ hasText: "Friday Quiz" });
    const hidden = setup.locator(".coach-quiz-source-card").filter({ hasText: "Hidden Quiz" });
    const gamePlan = setup.locator(".coach-quiz-source-card").filter({ hasText: "Monticello Camp" });
    // Only one source card shows its details (and publishing controls) at a time.
    const expand = (card) => card.locator("[data-action='toggleCoachQuizSourceDetails']").click();
    await expect(friday).toContainText("Rules");
    await expect(friday).toContainText("Diagrams");
    await expect(friday).toContainText("Metadata");
    await expand(friday);
    await expect(friday).toContainText("Recommended mode");
    await expect(friday).toContainText("Know Your Job");
    await expect(friday).toContainText("Fun readiness");
    await expect(friday).toContainText("Learning readiness");
    await expect(friday).toContainText("Context readiness");
    await expect(friday).toContainText("Best next:");
    await expect(friday).toContainText("Make this quiz better");
    await expect(friday).toContainText("Mostly Study Cards");

    await friday.getByRole("button", { name: /^Locked$/i }).click();
    await expect(friday).toContainText("Locked");
    await expand(hidden);
    await hidden.getByRole("button", { name: /^Coach-only$/i }).click();
    await expect(hidden).toContainText("Coach-only");
    await expand(gamePlan);
    await expect(gamePlan).toContainText("Recommended mode");
    await expect(gamePlan).toContainText("Game Plan Check");
    await gamePlan.getByRole("button", { name: /^Locked$/i }).click();
    await expect(gamePlan).toContainText("Locked");

    await expect.poll(() => page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {}))).toMatchObject({
      "script:script-friday-quiz": { state: "locked" },
      "script:script-hidden-quiz": { state: "coach" },
      "gameplan:Monticello": { state: "locked" },
    });

    await openQuizHubInPlayerView(page);
    const hub = page.locator("#playerQuizHubOverlay");
    await expect(hub).toBeVisible();
    const picker = hub.locator("#playerQuizScriptPicker");
    await expect(picker).toContainText("Friday Quiz");
    await expect(picker).toContainText("Locked");
    await expect(picker).toContainText("Rules");
    await expect(picker).toContainText("Diagrams");
    await expect(picker).toContainText("Metadata");
    await expect(picker).not.toContainText("Hidden Quiz");
    await expect(hub.locator("#playerQuizSelectScriptBtn")).toBeDisabled();
    await expect(hub.locator("#playerQuizSelectGamePlanBtn")).toBeDisabled();
    await expect(hub.locator("#playerQuizSelectGamePlanBtn")).toContainText("Game Plan Locked");
    await expect(hub.locator("#playerQuizGamePlanStatus")).toContainText("Coach locked this Game Plan quiz");
    await expect(hub.locator("#playerQuizGamePlanStatus")).toContainText("Rules");
    await expect(hub.locator("#playerQuizGamePlanStatus")).toContainText("Diagrams");
    await assertNoHorizontalOverflow(page);
  });

  test("opens thin coach quiz scripts into a playbook repair list", async ({ page }) => {
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(async () => {
      const playbookPlay = {
        id: "pb-repair-buck",
        type: "Run",
        personnel: "11",
        formation: "Trips Rt",
        play: "Buck Sweep",
      };
      plays = [playbookPlay];
      filteredPlays = plays.slice();
      await storageManager.setPlaybook(plays);
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
        id: "script-repair-thin",
        name: "Repair Thin Script",
        date: "2026-07-08",
        playerVisible: true,
        savedAt: new Date().toISOString(),
        plays: [{
          ...playbookPlay,
          id: "script-copy-buck",
          playbookId: playbookPlay.id,
          sourcePlayId: playbookPlay.id,
        }],
      }]);
      if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    });

    await goToTab(page, "quiz");
    const setup = page.locator("#coachQuizSetupPage");
    const sourceCard = setup.locator(".coach-quiz-source-card").filter({ hasText: "Repair Thin Script" });
    await expect(sourceCard).toContainText("Thin");
    await sourceCard.getByRole("button", { name: /Thin play repair list/i }).click();

    const repair = page.locator("#coachQuizRepairOverlay");
    await expect(repair).toBeVisible();
    await expect(repair.getByRole("heading", { name: /Fix quiz source plays/i })).toBeVisible();
    await expect(repair).toContainText("Buck Sweep");
    await expect(repair).toContainText("Missing player rules");
    await expect(repair).toContainText("Missing coach note");
    await expect(repair).toContainText("Edits save to Playbook");
    await repair.getByRole("button", { name: /Edit Playbook/i }).click();

    const editor = page.locator("#playEditorOverlay");
    await expect(editor).toHaveClass(/visible/);
    await editor.locator("#pe-respQ").fill("Secure the edge and climb now.");
    await editor.locator("#pe-playerNotes").fill("Read force before the puller turns up.");
    await editor.getByRole("button", { name: /Save$/i }).click();

    await expect.poll(() => page.evaluate(() => ({
      respQ: plays[0]?.respQ || "",
      playerNotes: plays[0]?.playerNotes || "",
    }))).toEqual({
      respQ: "Secure the edge and climb now.",
      playerNotes: "Read force before the puller turns up.",
    });
    await expect(repair).toBeVisible();
    await repair.getByRole("button", { name: /^Done$/i }).click();
    await expect(repair).toBeHidden();
    await assertNoHorizontalOverflow(page);
  });

  test("shows coach quiz leaderboard week and season review", async ({ page }) => {
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(() => window.loadQuizSuite());
    await mockStaffLeaderboardAwards(page);
    await page.evaluate(() => {
      const now = new Date();
      const previousWeek = new Date(now);
      previousWeek.setDate(now.getDate() - 7);
      const weekKey = typeof _quizWeekKey === "function" ? _quizWeekKey(now) : "2026-W27";
      const previousWeekKey = typeof _quizWeekKey === "function" ? _quizWeekKey(previousWeek) : "2026-W26";
      const dateKey = typeof _quizDateKey === "function" ? _quizDateKey(now) : now.toISOString().slice(0, 10);
      const previousDateKey = typeof _quizDateKey === "function" ? _quizDateKey(previousWeek) : previousWeek.toISOString().slice(0, 10);
      storageManager.set(STORAGE_KEYS.TEAM_ROSTER, [
        { id: "roster-lucas", name: "Lucas", number: "7", position: "QB", positionGroup: "skill", accountUsername: "lucas7" },
        { id: "roster-marco", name: "Marco", number: "12", position: "H", positionGroup: "skill", accountUsername: "marco12" },
        { id: "roster-noah", name: "Noah", number: "22", position: "X", positionGroup: "skill", accountUsername: "" },
        { id: "roster-ty", name: "Ty", number: "3", position: "Z", positionGroup: "skill", accountUsername: "dup1" },
        { id: "roster-taj", name: "Taj", number: "4", position: "Y", positionGroup: "skill", accountUsername: "dup1" },
      ]);
      _teamInvalidateReadCache(STORAGE_KEYS.TEAM_ROSTER);
      storageManager.set(STORAGE_KEYS.PLAYER_HELMET_STICKER_TYPES, [{
        key: "film-junkie",
        label: "Film Junkie",
        icon: "🎥",
        color: "purple",
        description: "Watched the install and asked sharp questions.",
        custom: true,
      }]);
      storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_RESULTS, [{
        id: "coach-week-q",
        player: "Lucas",
        sourceType: "script",
        title: "Friday Walkthrough",
        positionKey: "respQ",
        positionLabel: "Q",
        totalPoints: 500,
        answered: 5,
        correct: 3,
        wrong: 2,
        percent: 60,
        completed: true,
        questionBreakdown: {
          responsibility: { total: 3, correct: 1, wrong: 2 },
          call: { total: 2, correct: 2, wrong: 0 },
        },
        reviewRows: [{
          correct: false,
          questionType: "responsibility",
          questionLabel: "Responsibility",
          positionKey: "respQ",
          positionLabel: "Q",
          playCall: "11 Trips Rt Buck Sweep",
          correctLabel: "Read force and secure the edge.",
        }],
        dateKey,
        weekKey,
      }, {
        id: "coach-week-h",
        player: "Marco",
        sourceType: "gameplan",
        title: "Game Plan",
        positionKey: "respH",
        positionLabel: "H",
        totalPoints: 250,
        answered: 4,
        correct: 4,
        wrong: 0,
        percent: 100,
        completed: true,
        questionBreakdown: {
          play_from_rule: { total: 2, correct: 2, wrong: 0 },
          call: { total: 2, correct: 2, wrong: 0 },
        },
        dateKey,
        weekKey,
      }, {
        id: "coach-unknown-attempt",
        player: "Mystery Player",
        sourceType: "script",
        title: "Unlinked Attempt",
        positionKey: "respZ",
        positionLabel: "Z",
        totalPoints: 80,
        answered: 1,
        correct: 1,
        wrong: 0,
        percent: 100,
        completed: true,
        questionBreakdown: {
          call: { total: 1, correct: 1, wrong: 0 },
        },
        dateKey,
        weekKey,
      }, {
        id: "coach-season-q",
        player: "Lucas",
        sourceType: "script",
        title: "Prior Install",
        positionKey: "respQ",
        positionLabel: "Q",
        totalPoints: 175,
        answered: 4,
        correct: 4,
        wrong: 0,
        percent: 100,
        completed: true,
        questionBreakdown: {
          responsibility: { total: 2, correct: 2, wrong: 0 },
          call: { total: 2, correct: 2, wrong: 0 },
        },
        dateKey: previousDateKey,
        weekKey: previousWeekKey,
      }]);
      storageManager.set(STORAGE_KEYS.PLAYER_REWARD_EVENTS, [
        { id: "coach-reward-q", player: "Lucas", type: "question", points: 25, dateKey, weekKey },
        { id: "coach-reward-a", player: "Marco", type: "answer", points: 40, dateKey, weekKey },
        { id: "coach-reward-unknown", player: "Ghost Login", type: "gift", points: 10, dateKey, weekKey },
        { id: "coach-reward-old", player: "Lucas", type: "gift", points: 100, dateKey: previousDateKey, weekKey: previousWeekKey },
      ]);
      storageManager.set(STORAGE_KEYS.PLAYER_HELMET_STICKERS, [
        { id: "coach-sticker", player: "Lucas", label: "Do Your Job", icon: "🧠", color: "blue", dateKey, weekKey },
        { id: "coach-sticker-unknown", player: "Old Name", label: "Great Teammate", icon: "🤝", color: "green", dateKey, weekKey },
      ]);
    });

    await goToTab(page, "quiz");
    const setup = page.locator("#coachQuizSetupPage");
    await setup.getByRole("tab", { name: /^Rewards$/ }).click();
    await expect(setup).toContainText("Leaderboard review");
    await expect(setup).toContainText("Week ");
    await expect(setup).toContainText("Lucas");
    await expect(setup).toContainText("525 pts");
    await expect(setup).toContainText("Common missed plays");
    await expect(setup).toContainText("11 Trips Rt Buck Sweep");
    await setup.getByRole("tab", { name: /^Homework$/ }).click();
    await expect(setup).toContainText("Roster link health");
    await expect(setup).toContainText("Linked accounts");
    await expect(setup).toContainText("Unlinked roster");
    await expect(setup).toContainText("Noah");
    await expect(setup).toContainText("Duplicate logins");
    await expect(setup).toContainText("@dup1");
    await expect(setup).toContainText("Unknown activity");
    await expect(setup).toContainText("Mystery Player");
    await expect(setup).toContainText("Ghost Login");
    await expect(setup).toContainText("Old Name");
    await expect(setup).toContainText("No quiz activity");
    await setup.getByRole("tab", { name: /^Rewards$/ }).click();
    const awardHistory = setup.locator(".coach-quiz-award-history-panel");
    await expect(awardHistory).toContainText("Award history");
    await expect(awardHistory).toContainText("Point awards");
    await expect(awardHistory).toContainText("Helmet stickers");
    await expect(awardHistory).toContainText("Ghost Login");
    await expect(awardHistory).toContainText("Old Name");
    await expect(awardHistory.getByRole("button", { name: /Revoke Gift reward from Ghost Login/i })).toBeVisible();
    await expect(awardHistory.getByRole("button", { name: /Revoke Great Teammate sticker from Old Name/i })).toBeVisible();
    await expect(setup).toContainText("Film Junkie");
    await expect(setup).toContainText("Watched the install");
    await expect(setup.getByRole("button", { name: /Custom Sticker/i })).toBeVisible();
    await expect(setup.getByRole("button", { name: /Edit Film Junkie/i })).toBeVisible();
    await setup.getByRole("button", { name: /Edit Film Junkie/i }).click();
    await expect(page.getByRole("dialog", { name: /Edit Sticker Label/i })).toBeVisible();
    await page.locator(".custom-modal-input").last().fill("Film Captain");
    await page.getByRole("button", { name: /^Save$/i }).click();
    await expect(page.getByRole("dialog", { name: /Film Captain/i })).toBeVisible();
    await page.locator(".custom-modal-input").last().fill("🎬");
    await page.getByRole("button", { name: /^Save$/i }).click();
    await expect(page.getByRole("dialog", { name: /Edit Sticker Description/i })).toBeVisible();
    await page.locator(".custom-modal-input").last().fill("Runs the meeting room.");
    await page.getByRole("button", { name: /^Save$/i }).click();
    await expect(page.getByRole("dialog", { name: /Edit Sticker Color/i })).toBeVisible();
    await page.getByRole("button", { name: /^Gold$/i }).click();
    await expect(setup).toContainText("Film Captain");
    await expect(setup).toContainText("Runs the meeting room.");
    await setup.getByRole("button", { name: /Delete Film Captain/i }).click();
    await expect(page.getByRole("dialog", { name: /Delete Sticker/i })).toBeVisible();
    await page.getByRole("button", { name: /^Delete$/i }).click();
    await expect(setup).not.toContainText("Film Captain");
    await setup.getByRole("button", { name: /Award Question/i }).click();
    const rosterPicker = page.locator(".coach-roster-picker-modal");
    await expect(rosterPicker).toBeVisible();
    await expect(rosterPicker).toContainText("Search the active roster");
    await expect(rosterPicker.locator('[data-player-name="Noah"]')).toBeVisible();
    await expect(rosterPicker.locator('[data-player-name="Ty"]')).toBeVisible();
    await expect(rosterPicker.locator('[data-player-name="Taj"]')).toBeVisible();
    await expect(rosterPicker.locator('[data-player-name="Mystery Player"]')).toHaveCount(0);
    await expect(rosterPicker.locator('[data-player-name="Ghost Login"]')).toHaveCount(0);
    await expect(rosterPicker.locator('[data-player-name="Old Name"]')).toHaveCount(0);
    await rosterPicker.getByLabel(/Search active roster players/i).fill("marco12");
    await expect(rosterPicker.locator('[data-player-name="Marco"]')).toBeVisible();
    await expect(rosterPicker.locator('[data-player-name="Lucas"]')).toBeHidden();
    await expect(rosterPicker).not.toContainText("Outside");
    await rosterPicker.getByRole("button", { name: /Cancel/i }).click();
    await expect(rosterPicker).toBeHidden();
    await awardHistory.getByRole("button", { name: /Revoke Gift reward from Ghost Login/i }).click();
    await expect(page.getByRole("dialog", { name: /Revoke Reward/i })).toBeVisible();
    await page.getByRole("button", { name: /^Revoke$/i }).click();
    await expect(awardHistory).not.toContainText("Ghost Login");
    await awardHistory.getByRole("button", { name: /Revoke Great Teammate sticker from Old Name/i }).click();
    await expect(page.getByRole("dialog", { name: /Revoke Sticker/i })).toBeVisible();
    await page.getByRole("button", { name: /^Revoke$/i }).click();
    await expect(awardHistory).not.toContainText("Old Name");
    await expect.poll(() => page.evaluate(() => ({
      rewards: storageManager.get(STORAGE_KEYS.PLAYER_REWARD_EVENTS, []).some((event) => event.id === "coach-reward-unknown"),
      stickers: storageManager.get(STORAGE_KEYS.PLAYER_HELMET_STICKERS, []).some((sticker) => sticker.id === "coach-sticker-unknown"),
    }))).toEqual({ rewards: false, stickers: false });
    await expect(setup).toContainText("Weak positions");
    await expect(setup).toContainText("Q");
    await expect(setup).toContainText("Weak question types");
    await expect(setup).toContainText("Responsibility");
    await setup.getByRole("button", { name: /^Season$/i }).click();
    await expect(setup).toContainText("Season");
    await expect(setup).toContainText("800 pts");
    await setup.getByRole("button", { name: /^Week$/i }).click();
    await expect(setup).toContainText("525 pts");
    await assertNoHorizontalOverflow(page);
  });
});

test.describe("Player iPad visual audit", () => {
  test("opens published signal clips in a centered modal", async ({ page }, testInfo) => {
    test.skip(!/ipad/i.test(testInfo.project.name), "iPad signal modal check runs only on iPad projects.");

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedIpadPlayerWorld(page);
    await page.evaluate(() => {
      const sig = "signals/formation/tripsrtnub";
      const clip = {
        id: "ipad-signal-clip",
        label: "Trips Rt Nub",
        url: "data:video/mp4;base64,AAAA",
        duration: 6,
        size: 4096,
      };
      storageManager.set(STORAGE_KEYS.SIGNALS, [{
        id: "formation:tripsrtnub",
        category: "CORE",
        componentType: "formation",
        componentValue: "Trips Rt Nub",
        compareKey: "tripsrtnub",
        clipKey: sig,
        clipCount: 1,
        visibility: "published",
        updatedAt: new Date().toISOString(),
      }]);
      window.playClips = {
        ...(window.playClips || {}),
        listForSig: async (requestedSig) => (requestedSig === sig ? [clip] : []),
        listForSigs: async (sigs) => Object.fromEntries((sigs || []).map((item) => [
          item,
          item === sig ? [clip] : [],
        ])),
      };
    });

    await goToTab(page, "signals");
    await page.evaluate(() => {
      if (typeof renderSignals === "function") renderSignals();
    });

    await expect.poll(() => page.evaluate(() => ({
      tablet: document.body.classList.contains("shell-tablet"),
      ipados: document.body.classList.contains("shell-ipados"),
      device: document.body.dataset.device || "",
    }))).toEqual(expect.objectContaining({ tablet: true }));

    const signalChip = page.locator(".signals-chip.has-clip", { hasText: "Trips Rt Nub" }).first();
    await expect(signalChip).toBeVisible();
    await signalChip.click();

    const overlay = page.locator("#signalClipModalOverlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.locator(".signals-clip-modal-video")).toBeVisible();
    const metrics = await page.evaluate(() => {
      const overlayEl = document.getElementById("signalClipModalOverlay");
      const modalEl = overlayEl?.querySelector(".signals-clip-modal");
      const overlayRect = overlayEl?.getBoundingClientRect();
      const modalRect = modalEl?.getBoundingClientRect();
      return {
        bodyClasses: document.body.className,
        overlayDisplay: overlayEl ? getComputedStyle(overlayEl).display : "",
        modalWidth: Math.round(modalRect?.width || 0),
        distanceTop: Math.round((modalRect?.top || 0) - (overlayRect?.top || 0)),
        distanceBottom: Math.round((overlayRect?.bottom || 0) - (modalRect?.bottom || 0)),
      };
    });

    expect(metrics.overlayDisplay).toBe("grid");
    expect(metrics.modalWidth).toBeLessThanOrEqual(620);
    expect(metrics.distanceTop).toBeGreaterThan(24);
    expect(Math.abs(metrics.distanceTop - metrics.distanceBottom)).toBeLessThanOrEqual(90);
    await assertNoHorizontalOverflow(page);
  });

  test("captures Home, Playbook, Practice, Swipe View, Quiz, Leaderboard, and Questions @screenshots", async ({ page }, testInfo) => {
    test.skip(!/ipad/i.test(testInfo.project.name), "iPad visual audit runs only on iPad projects.");
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    const device = testInfo.project.name;
    const screenshotPath = (surface) => path.join(SCREENSHOTS_DIR, `player-ipad-${surface}-${device}.png`);
    const capturePage = async (surface) => {
      await assertNoHorizontalOverflow(page);
      await page.screenshot({ path: screenshotPath(surface), fullPage: false });
    };
    const captureLocator = async (surface, locator) => {
      await assertNoHorizontalOverflow(page);
      await locator.screenshot({ path: screenshotPath(surface) });
    };

    await page.route("**/api/questions/mine?**", async (route) => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get("offset") || "0");
      const questions = offset === 0
        ? [{
          id: "ipad-q-1",
          playId: "11::Trips Rt Nub::Buck Sweep Read Force",
          state: "open",
          body: "If the force defender widens late, do I pin it or climb?",
          coachReply: "",
          createdAt: Math.floor(Date.now() / 1000) - 180,
        }]
        : [{
          id: "ipad-q-2",
          playId: "10::Doubles FIB Rt::Verts Choice Boundary Alert",
          state: "answered",
          body: "Do I convert versus cloud?",
          coachReply: "Yes. Flatten into the window and expect the ball now.",
          coachName: "Coach",
          createdAt: Math.floor(Date.now() / 1000) - 360,
        }];

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          summary: { open: 1, answered: 1, resolved: 0 },
          questions,
          hasMore: offset === 0,
          has_more: offset === 0,
        }),
      });
    });

    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedIpadPlayerWorld(page);
    await seedFirstPracticeDiagram(page);

    await expect(page.locator("#playerDashboardHome")).toBeVisible();
    await expect(page.locator(".player-home-hero")).toContainText("Burke Catholic Eagles");
    await capturePage("home");

    await goToTab(page, "playbook");
    await page.evaluate(() => {
      if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
    });
    await expect(page.locator("#playbook.panel.active")).toBeVisible();
    await expect(page.locator(".pb-card").first()).toContainText("Buck Sweep Read Force");
    await expect(page.locator(".pb-card-media--diagram").first()).toBeVisible();
    await expect(page.locator(".pb-card-action--study").first()).toBeVisible();
    await capturePage("playbook");

    await goToTab(page, "script");
    await expect(page.locator("#playerScriptLauncherSection")).toBeVisible();
    await page.evaluate(() => {
      if (typeof loadPublishedPlayerScript === "function") {
        loadPublishedPlayerScript("ipad-player-script", { skipToast: true });
      }
    });
    await expect(page.locator("#playerScriptNowBar")).toBeVisible();
    await expect(page.locator("#playerScriptNowTitle")).toContainText("Friday Walkthrough");
    await expect(page.locator("#scriptPlays")).toBeVisible();
    await capturePage("practice");

    await page.locator("#playerScriptNowBar").getByRole("button", { name: /Open Swipe View/i }).click();
    const presentation = page.locator("#playPresentationOverlay");
    await expect(presentation).toHaveAttribute("data-presentation-open", "true");
    await expect(presentation.locator("#playPresentationBody")).toContainText("Buck Sweep Read Force");
    await captureLocator("swipe-view", presentation);
    await presentation.locator("#playPresentationClose").click();
    await expect(presentation).not.toHaveAttribute("data-presentation-open", "true");

    await page.locator("#playerScriptNowBar").getByRole("button", { name: /^Quiz$/i }).click();
    const quiz = page.locator("#scriptQuizOverlay");
    await expect(quiz).toBeVisible();
    await expect(quiz.locator("#scriptQuizProgress")).toContainText("1 /");
    await captureLocator("quiz", quiz);
    await quiz.getByRole("button", { name: /Close quiz/i }).click();
    await quiz.getByRole("button", { name: /Save & Close/i }).click();
    await expect(quiz).toBeHidden();

    await goToTab(page, "quiz");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Weekly board");
    await expect(page.locator("#playerLeaderboardPage")).toContainText("Lucas");
    await capturePage("leaderboard");

    const portalButton = page.locator("#playerPortalBtn");
    await expect(portalButton).toBeVisible();
    await portalButton.click();
    const questions = page.locator("#playerPortalOverlay");
    await expect(questions).toBeVisible();
    await expect(questions).toContainText("If the force defender widens late");
    await questions.getByRole("button", { name: /Load more/i }).click();
    await expect(questions).toContainText("Do I convert versus cloud?");
    await captureLocator("questions", questions);
  });
});

test("player can fit a zoomed diagram after rotating to portrait", async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !info.project.use.hasTouch, "Local touch devices");
  await login(page, { role: "player", username: "player" });
  await dismissFirstUse(page);
  await page.setViewportSize({ width: 852, height: 393 });
  await page.evaluate((calls) => {
    playImages.ensureDisplayReadinessForPlay = async () => ({ status: "ready", url: "/icons/icon-192.png" });
    openPlayPresentation(calls.map((play, sourceIndex) => ({ play, sourceIndex })), 0, "script");
  }, PLAYER_PLAYS);
  await page.locator("#playPresentationZoomIn").tap();
  const fit = page.locator("#playPresentationZoomReset");
  await expect(fit).toHaveText("150%");
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(page.locator("body")).toHaveClass(/is-portrait-screen/);
  await fit.tap();
  await expect(fit).toHaveText("100%");
  await expect(page.locator("#playPresentationDownload")).toBeHidden();
  await page.locator("#playPresentationNext").tap();
  await expect(page.locator("#playPresentationCounter")).toHaveText(/^2 \//);
});
