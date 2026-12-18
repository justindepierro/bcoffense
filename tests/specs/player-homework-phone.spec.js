const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse, assertNoHorizontalOverflow } = require("./helpers");

test("players open and submit private homework from their phone", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !/iphone|phone/.test(testInfo.project.name));
  const title = "Friday red-zone homework";
  const instructions = "Review the goal-line calls before Friday practice.";
  let completed = false;
  let unavailable = false;
  let sessionStarts = 0;
  let homeworkChecks = 0;
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: "player", role: "player", teamId: "team-e2e", label: "Player", d1UserId: "player-phone" },
  } }));
  await page.route("**/api/quiz-assignments", async (route) => {
    homeworkChecks += 1;
    if (unavailable) {
      await route.fulfill({ status: 503, json: { ok: false } });
      return;
    }
    await route.fulfill({ json: {
      ok: true, role: "player", assignments: [{
        id: "homework-phone", title, instructions, verificationMode: "verified", requiredScore: 80,
        questionCount: 1, dueAt: Math.floor(Date.now() / 1000) + 86400,
        recipient: completed ? { completedAt: Math.floor(Date.now() / 1000), bestPercent: 100 } : {},
      }],
    } });
  });
  const session = {
    id: "homework-verified-session", title, sourceType: "assignment", sourceId: "homework-phone",
    status: "active", total: 1, expiresAt: new Date(Date.now() + 120000).toISOString(),
  };
  await page.route("**/api/quiz-sessions", async (route) => {
    sessionStarts += 1;
    expect(route.request().postDataJSON()).toMatchObject({ sourceType: "assignment", sourceId: "homework-phone" });
    await route.fulfill({ json: {
      ok: true, session, question: {
        ordinal: 1, prompt: "Which call uses Trips?",
        choices: [{ id: "choice-mesh", label: "Mesh" }, { id: "choice-power", label: "Power" }],
      },
    } });
  });
  await page.route("**/api/quiz-sessions/*/answers", (route) => route.fulfill({
    json: { ok: true, session, completeReady: true },
  }));
  await page.route("**/api/quiz-sessions/*/complete", (route) => {
    completed = true;
    return route.fulfill({ json: { ok: true, session: {
      ...session, status: "completed", result: { percent: 100, correct: 1, totalQuestions: 1, homeworkCompleted: true },
    } } });
  });

  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const homeworkCard = page.locator('#playerDashboardHome [data-daily-task="homework"]');
  await expect(homeworkCard).toContainText(title);
  await homeworkCard.getByRole("button", { name: /view homework/i }).click();
  const details = page.getByRole("dialog", { name: title });
  await expect(details).toContainText(instructions);
  await expect(details).toContainText("80% to complete");
  expect(sessionStarts).toBe(0);
  await assertNoHorizontalOverflow(page);
  await details.getByRole("button", { name: "Start quiz" }).click();
  await page.getByRole("button", { name: /choice .*mesh/i }).click();
  await page.getByRole("button", { name: "Finish verified quiz" }).click();
  await expect(page.getByText("Homework complete. Your coach can see your result.")).toBeVisible();
  await page.getByRole("button", { name: "Back to Quiz Center" }).click();
  const quizHomework = page.locator("#playerQuizHomework");
  await expect(quizHomework).toContainText("Completed · 100%");
  unavailable = true;
  await quizHomework.getByRole("button", { name: "Refresh homework" }).click();
  await expect(quizHomework).toContainText("Showing the last update.");
  await expect(quizHomework).toContainText(title);
  await goToTab(page, "dashboard");
  const checksBeforeRefresh = homeworkChecks;
  await page.getByText("Practice details", { exact: true }).click();
  await page.getByRole("button", { name: "Check for coach updates", exact: true }).click();
  await expect.poll(() => homeworkChecks).toBeGreaterThan(checksBeforeRefresh);
  await expect(homeworkCard).toContainText("Homework check unavailable");
  await expect(homeworkCard.getByRole("button", { name: "Quiz Center" })).toBeVisible();
});

test("Today's work prioritizes local deadlines and distinguishes a failed check from an empty release", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !/iphone|phone/.test(testInfo.project.name));
  await page.clock.setFixedTime(new Date("2026-12-17T17:00:00Z"));
  const now = Date.parse("2026-12-17T17:00:00Z") / 1000;
  let releaseChecks = 0;
  let homeworkChecks = 0;
  let failRelease = false;
  let assignments = [];
  let resolveCheck;
  const gate = new Promise((resolve) => { resolveCheck = resolve; });
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: "player", role: "player", teamId: "team-e2e", d1UserId: "player-phone" },
  } }));
  await page.route("**/player/release", (route) => {
    releaseChecks++;
    return route.fulfill({ status: failRelease ? 503 : 404, json: { ok: false } });
  });
  await page.route("**/api/quiz-assignments", async (route) => {
    homeworkChecks++;
    await gate;
    await route.fulfill({ json: { ok: true, assignments } });
  });
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const home = page.locator("#playerDashboardHome");
  const practice = home.locator('[data-daily-task="practice"]');
  const homework = home.locator('[data-daily-task="homework"]');
  try {
    await expect(homework).toContainText("Checking homework");
    await expect(practice).toContainText("No practice published yet");
    await expect(home.getByRole("button", { name: /Swipe View/ })).toHaveCount(0);
  } finally {
    resolveCheck();
  }
  await expect(homework).toContainText("No homework assigned");
  expect(homeworkChecks).toBe(1);

  const later = { id: "later", title: "Friday install", dueAt: now + 86400, verificationMode: "verified" };
  const late = { ...later, id: "late", title: "Earlier assignment", dueAt: now - 86400 };
  const today = { ...later, id: "today", title: "Trips <review>", verificationMode: "practice", dueAt: now + 3600 };
  assignments = [later, late, today];
  failRelease = true;
  const before = releaseChecks;
  const check = practice.getByRole("button", { name: "Check practice" });
  await check.tap();
  await expect(practice).toContainText("Practice check unavailable");
  expect(releaseChecks).toBeGreaterThan(before);
  failRelease = false;
  await check.tap();
  await expect(practice).toContainText("No practice published yet");
  await expect(homework).toContainText(today.title);
  await expect(homework).toContainText("Due today");
  await expect(homework).toContainText("2 more");
  await expect(home.locator("[data-daily-task]").first()).toHaveAttribute("data-daily-task", "homework");
  await expect(home.locator('[data-home-details="homework"]')).not.toContainText(today.title);
  await expect(homework.getByRole("button")).toHaveAttribute("data-arg", today.id);
  await assertNoHorizontalOverflow(page);

  today.recipient = { practiceRecordedAt: now };
  await page.evaluate(() => refreshQuizAssignments({ quiet: true }));
  await expect(homework).toContainText(late.title);
  await expect(homework).toContainText("Past due");
  later.recipient = late.recipient = { completedAt: now, bestPercent: 100 };
  await page.evaluate(() => refreshQuizAssignments({ quiet: true }));
  await expect(homework).toContainText("Homework complete");
  await page.context().setOffline(true);
  await expect(practice).toContainText("Reconnect");
  await expect(home.locator('[data-action="refreshPlayerTeamApp"]')).toHaveCount(0);
  await expect(homework).toContainText("Homework check unavailable");
});
