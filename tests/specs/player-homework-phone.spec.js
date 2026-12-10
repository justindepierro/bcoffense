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
