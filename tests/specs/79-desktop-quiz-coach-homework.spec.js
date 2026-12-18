const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, timezoneId: "America/New_York" });

const teamId = "desktop-quiz-homework-audit";
const assignmentTitle = "Audit private red-zone homework";
const instructions = "Review the Trips calls and finish before practice.";
const recipient = { id: "assigned-audit-player", name: "Avery Audit", email: "avery@example.test", position: "QB" };
const teammate = { id: "excluded-audit-player", name: "Blake Audit", email: "blake@example.test", position: "RB" };
const formation = "Trips Audit";
const power = { id: "quiz-desktop-power", mediaId: "play:quiz-desktop-power", formation, play: "CQ Audit Power", personnel: "11", type: "Run" };
const counter = { id: "quiz-desktop-counter", mediaId: "play:quiz-desktop-counter", formation, play: "CQ Audit Counter", personnel: "11", type: "Run" };
const trap = { id: "quiz-desktop-trap", mediaId: "play:quiz-desktop-trap", formation: "Wing", play: "CQ Audit Trap", personnel: "12", type: "Run" };
const hidden = { id: "quiz-desktop-hidden", formation, play: "CQ Audit Private Call", personnel: "11", type: "Run", playerHidden: true };
const draftId = "quiz-desktop-homework-draft";

function setupPage(page) { return page.locator("#coachQuizSetupPage"); }

async function openFixture(page, role, assignmentFixture, player = recipient, managedPermissions = null) {
  const isPlayer = role === "player";
  const username = isPlayer ? player.email : "desktop-coach@example.test";
  const d1UserId = isPlayer ? player.id : managedPermissions ? "homework-audit-managed" : "homework-audit-coach";
  const managesHomework = !isPlayer && (!managedPermissions || managedPermissions.includes("feature:quiz_assignments"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: {
      teamId, username, role, d1UserId, label: isPlayer ? player.name : "Audit Coach",
      ...(managedPermissions ? { managedCoach: true, permissions: managedPermissions } : {}),
    },
  } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: {
    ok: true, release: {
      schema: "bcoffense.player-release/v1", release: { teamId, revision: "desktop-quiz-audit-r1" },
      team: { name: "Desktop Quiz Audit" }, seasonName: "Test Season",
      playbook: [power, counter, trap], scripts: [], media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
    },
  } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/quiz-assignments", async (route) => {
    const state = assignmentFixture;
    const request = route.request();
    if (request.method() === "GET") {
      const assignment = state.assignment;
      if (managesHomework) return route.fulfill({ json: {
        ok: true, role: "coach", players: state.players || [recipient, teammate],
        assignments: [state.copiedAssignment, assignment, ...(state.otherAssignments || [])].filter(Boolean),
      } });
      const canRead = assignment?.status === "published" && assignment.recipients.some(({ userId }) => userId === d1UserId);
      const playerAssignment = canRead ? {
        id: assignment.id, title: assignment.title, instructions: assignment.instructions,
        verificationMode: assignment.verificationMode, requiredScore: assignment.requiredScore,
        questionCount: assignment.questionCount, recipient: state.completed ? { completedAt: Math.floor(Date.now() / 1000), bestPercent: 100 } : {},
      } : null;
      return route.fulfill({ json: { ok: true, role: "player", assignments: playerAssignment ? [playerAssignment] : [] } });
    }
    expect(managesHomework).toBe(true);
    const payload = request.postDataJSON();
    state.writes.push(payload);
    if (payload.action === "resend") {
      if (state.writes.filter(({ action }) => action === "resend").length === 1) {
        return route.fulfill({ status: 503, json: { ok: false, error: "Homework reminder temporarily unavailable." } });
      }
      return route.fulfill({ json: { ok: true, recipients: 1 } });
    }
    if (payload.action === "archive") {
      expect(payload.assignmentId).toBe(state.assignment?.id);
      state.assignment = null;
      return route.fulfill({ json: { ok: true, result: { id: payload.assignmentId, status: "archived" } } });
    }
    if (payload.action === "preview") {
      return route.fulfill({ json: { ok: true, verificationMode: "verified", questionCount: 1 } });
    }
    if (state.copyId) {
      expect(payload.action).toBe("save-draft");
      expect(payload.assignmentId).toBe(state.copiedAssignment?.id || "");
      state.copiedAssignment = {
        ...payload, id: state.copyId, status: "draft", verificationMode: "verified", questionCount: 3,
        recipients: state.players.filter((entry) => payload.recipientIds.includes(entry.id))
          .map((entry) => ({ userId: entry.id, name: entry.name })),
      };
      return route.fulfill({ json: { ok: true, assignment: state.copiedAssignment } });
    }
    const status = payload.action === "publish" ? "published" : "draft";
    if (status === "published") {
      expect(payload.assignmentId).toBe(draftId);
      expect(payload.expectedVerificationMode).toBe("verified");
    }
    state.assignment = {
      ...payload, id: draftId, status, verificationMode: "verified", questionCount: 1,
      recipients: [recipient, teammate].filter((entry) => payload.recipientIds.includes(entry.id))
        .map((entry) => ({ userId: entry.id, name: entry.name })),
    };
    return route.fulfill({ json: { ok: true, assignment: state.assignment, recipients: state.assignment.recipients.length } });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(`body.app-ready[data-auth-role="${role}"]`)).toBeAttached();
  await dismissFirstUse(page);
}

test("a managed Homework grant permits a draft inside Quiz with authorized study sources", async ({ page }, info) => {
  const state = { writes: [] };
  await openFixture(page, "coach", state, recipient, ["tab:quiz", "tab:playbook", "feature:quiz_assignments"]);
  await expect(page.locator("body")).toHaveAttribute("data-auth-managed-coach", "true");
  await page.evaluate((published) => { plays = published; }, [power, counter, trap]);
  await goToTab(page, "quiz");
  const homework = page.locator("#managedQuizHomework");
  const build = homework.getByRole("button", { name: /Build homework/ });
  await expect(homework.getByRole("heading", { name: "Private homework" })).toBeVisible();
  await expect(setupPage(page)).toBeHidden();
  await build.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Assign quiz homework" });
  await expect(dialog.getByRole("button", { name: "Close", exact: true }).first()).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Selected Playbook plays", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Saved practice script", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Game Plan", exact: true })).toHaveCount(0);
  const playOptions = dialog.locator(".quiz-assignment-play-list");
  await playOptions.getByRole("button", { name: /CQ Audit Power/ }).press("Enter");
  await playOptions.getByRole("button", { name: /CQ Audit Counter/ }).press("Enter");
  await dialog.getByRole("button", { name: /Avery Audit/ }).press("Enter");
  await dialog.getByPlaceholder("e.g. Red zone homework").fill(assignmentTitle);
  await dialog.getByRole("button", { name: "Save draft", exact: true }).press("Enter");
  await expect(dialog.locator("#quizAssignmentReadyCount")).toContainText("Draft saved · 1 player · 2 source plays");
  const draft = state.writes.findLast(({ action }) => action === "save-draft");
  expect(draft).toMatchObject({ title: assignmentTitle, recipientIds: [recipient.id], sourceKind: "playbook",
    items: [{ play: { id: power.id } }, { play: { id: counter.id } }] });
  expect(state.writes.some(({ action }) => action === "publish")).toBe(false);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(build).toBeFocused();
  await expect(homework.getByText(assignmentTitle, { exact: true })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("managed-quiz-homework.png"), animations: "disabled", scale: "css" });
});

test("managed Quiz access alone keeps the private Homework controls out of the study workspace", async ({ page }) => {
  const state = { writes: [] };
  await openFixture(page, "coach", state, recipient, ["tab:quiz", "tab:playbook"]);
  await goToTab(page, "quiz");
  await expect(page.locator("#playerQuizHubOverlay")).toBeVisible();
  await expect(page.locator("#managedQuizHomework")).toBeHidden();
  await expect(page.getByRole("button", { name: /Build homework/ })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("managed Homework with no source tabs can still use a coach-written question", async ({ page }) => {
  const state = { writes: [] };
  await openFixture(page, "coach", state, recipient, ["tab:quiz", "feature:quiz_assignments"]);
  await goToTab(page, "quiz");
  await page.locator("#managedQuizHomework").getByRole("button", { name: /Build homework/ }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Assign quiz homework" });
  await expect(dialog).toContainText("Add coach-written questions when no study source is available.");
  await expect(dialog.locator(".quiz-assignment-source-tab")).toHaveCount(0);
  await dialog.getByRole("button", { name: /Custom question/ }).press("Enter");
  await dialog.getByPlaceholder("Question", { exact: true }).fill("Which landmark should the runner use?");
  for (const [index, label] of ["Inside hip", "Outside hip", "Far hash", "Near sideline"].entries()) {
    await dialog.getByPlaceholder(`Answer option ${index + 1}`, { exact: true }).fill(label);
  }
  await dialog.getByRole("radio", { name: "Correct answer" }).first().check();
  await dialog.getByRole("button", { name: /Avery Audit/ }).press("Enter");
  await dialog.getByPlaceholder("e.g. Red zone homework").fill("Audit custom homework");
  await expect(dialog.getByRole("button", { name: "Review and send" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Save draft", exact: true }).press("Enter");
  await expect(dialog.locator("#quizAssignmentReadyCount")).toHaveText("Draft saved · 1 player · 0 source plays · 1 custom question");
  expect(state.writes.findLast(({ action }) => action === "save-draft")).toMatchObject({
    title: "Audit custom homework", items: [], recipientIds: [recipient.id], customQuestions: [
      { prompt: "Which landmark should the runner use?", correctIndex: 0 },
    ],
  });
});

async function seedCoachSources(page) {
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(calls);
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
      id: "audit-thin-source", name: "Audit Thin Script", date: "2026-12-09", playerVisible: true, savedAt: new Date().toISOString(),
      plays: [{ ...calls[0], id: "audit-script-row", playbookId: calls[0].id, sourcePlayId: calls[0].id },
        { id: "audit-unlinked", type: "Pass", formation: "Pro", play: "Audit Unlinked Call", playbookId: "missing-audit-target" }],
    }], { skipCloudAutoPush: true });
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, [power, counter, trap, hidden]);
}

test.beforeEach(async ({ page }, testInfo) => {
  const phone = ["webkit-iphone", "phone-narrow"].includes(testInfo.project.name) &&
    /^(a managed Homework grant|managed Quiz access alone)/.test(testInfo.title);
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || (!phone && !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name)),
    "Uses local staff and player fixture accounts.");
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
});

test("Coach Quiz Setup tabs and source actions keep keyboard focus while repairing the exact play", async ({ page }, testInfo) => {
  await openFixture(page, "admin", { writes: [] });
  await seedCoachSources(page);
  await goToTab(page, "quiz");
  const setup = setupPage(page);
  const sources = setup.getByRole("tab", { name: /^Sources/ });
  const homework = setup.getByRole("tab", { name: "Homework" });
  const settings = setup.getByRole("tab", { name: "Settings" });
  await sources.press("ArrowRight");
  await expect(homework).toHaveAttribute("aria-selected", "true");
  await expect(homework).toBeFocused();
  await expect(setup.getByRole("heading", { name: "Private homework" })).toBeVisible();
  await homework.press("End");
  await expect(settings).toBeFocused();
  await settings.press("Home");
  await expect(sources).toBeFocused();
  const card = setup.locator(".coach-quiz-source-card").filter({ hasText: "Audit Thin Script" });
  const details = card.getByRole("button", { name: /^Details/ });
  await details.press("Enter");
  const collapse = card.getByRole("button", { name: /^Hide details/ });
  await expect(collapse).toBeFocused();
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await collapse.press("Enter");

  const review = card.getByRole("button", { name: "Review plays", exact: true });
  await review.press("Enter");
  const repair = page.getByRole("dialog", { name: "Fix quiz source plays" });
  const closeRepair = repair.getByRole("button", { name: "Close quiz source repair" });
  await expect(closeRepair).toBeFocused();
  expect((await closeRepair.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Escape");
  await expect(repair).toBeHidden();
  await expect(review).toBeFocused();
  const score = card.getByRole("button", { name: /Open .* play repair list/ });
  await score.click();
  await expect(repair).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(score).toBeFocused();
  await review.press("Enter");
  const linked = repair.getByRole("article").filter({ hasText: power.play });
  const unlinked = repair.getByRole("article").filter({ hasText: "Audit Unlinked Call" });
  await expect(linked).toContainText("Missing player rules");
  await expect(unlinked.getByRole("button", { name: "Edit Playbook" })).toBeDisabled();
  await page.setViewportSize({ width: 1180, height: 680 });
  await expect(repair.getByRole("button", { name: "Done" })).toBeInViewport();
  const editPlay = linked.getByRole("button", { name: "Edit Playbook" });
  await editPlay.press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit Play" });
  await expect(editor).toBeVisible();
  await expect(editor.locator("#pe-play")).toHaveValue(power.play);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(editPlay).toBeFocused();
  await editPlay.press("Enter");
  await editor.locator("#pe-respQ").fill("Read the playside linebacker.");
  await editor.locator("#pe-playerNotes").fill("Keep the ball tight in traffic.");
  await editor.getByRole("button", { name: /^Save$/i }).click();
  await expect(editor).toBeHidden();
  await expect(editPlay).toBeFocused();
  await expect.poll(() => page.evaluate(async (id) => {
    const persisted = (await storageManager.getPlaybook()).find((row) => row.id === id);
    return { note: persisted?.playerNotes, rule: persisted?.respQ };
  }, power.id)).toEqual({ note: "Keep the ball tight in traffic.", rule: "Read the playside linebacker." });
  await expect(linked).toContainText("Rules updated in Playbook");
  await expect(linked).toContainText("Note updated in Playbook");
  await page.screenshot({ path: testInfo.outputPath("quiz-source-repaired.png"), scale: "css", animations: "disabled" });
  await repair.getByRole("button", { name: "Done" }).click();
  await expect(review).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("Assign homework from a saved practice keeps exact calls, periods, and source focus", async ({ page }, testInfo) => {
  const state = { writes: [] };
  const scriptTitle = "Audit Tuesday Practice";
  const scriptId = "audit-homework:practice|tuesday";
  const trashedTitle = "Audit Trashed Practice";
  await openFixture(page, "admin", state);
  await seedCoachSources(page);
  await page.evaluate(({ scriptTitle, scriptId, trashedTitle, power, counter, hidden, trap }) => {
    const saved = getSavedScripts({ repair: false });
    saved.push({
      id: scriptId, name: scriptTitle, date: "2026-12-08", savedAt: "2026-12-08T19:00:00Z", playerVisible: true,
      plays: [
        { id: "audit-period-team", isSeparator: true, label: "Team Install" },
        { ...power, id: "audit-homework-power-row", playbookId: power.id, reps: 3 },
        { ...hidden, id: "audit-homework-hidden-row" },
        { id: "audit-period-group", isSeparator: true, label: "Group Review" },
        { ...counter, id: "audit-homework-counter-row", playbookId: counter.id, reps: 1 },
      ],
    }, {
      id: "audit-homework-trash", name: trashedTitle, date: "2026-12-07", deletedAt: "2026-12-08T19:00:00Z", plays: [trap],
    });
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, saved, { skipCloudAutoPush: true });
  }, { scriptTitle, scriptId, trashedTitle, power, counter, hidden, trap });
  await goToTab(page, "quiz");

  const setup = setupPage(page);
  const card = setup.locator(".coach-quiz-source-card").filter({ has: page.getByRole("heading", { name: scriptTitle, exact: true }) });
  const assign = card.getByRole("button", { name: "Assign homework", exact: true });
  await expect(setup.locator(".coach-quiz-source-card").filter({ hasText: trashedTitle })).toHaveCount(0);
  await assign.press("Enter");
  const builder = page.getByRole("dialog", { name: "Assign quiz homework" });
  await expect(builder.getByRole("button", { name: "Close", exact: true }).first()).toBeFocused();
  const scriptSource = builder.getByRole("combobox", { name: "Saved script", exact: true });
  await expect(scriptSource).toHaveValue(scriptId);
  await expect(scriptSource.getByRole("option", { name: `${scriptTitle} · 2 plays` })).toHaveCount(1);
  await expect(builder.getByLabel("Title", { exact: true })).toHaveValue(`${scriptTitle} homework`);
  await expect(builder.locator(".quiz-assignment-source-summary")).toContainText("2 plays · 2 periods");
  await builder.getByRole("button", { name: /Avery Audit/ }).press("Enter");
  await builder.getByRole("button", { name: "Save draft" }).press("Enter");
  await expect(builder.locator("#quizAssignmentReadyCount")).toHaveText("Draft saved · 1 player · 2 source plays");
  const draft = state.writes.findLast((payload) => payload.action === "save-draft");
  expect(draft).toMatchObject({
    title: `${scriptTitle} homework`, sourceKind: "script", sourceId: scriptId, recipientIds: [recipient.id],
    items: [
      { play: { id: "audit-homework-power-row", play: power.play }, period: "Team Install", scriptIndex: 1, sourceBox: scriptTitle },
      { play: { id: "audit-homework-counter-row", play: counter.play }, period: "Group Review", scriptIndex: 4, sourceBox: scriptTitle },
    ],
  });
  expect(state.writes.some(({ action }) => action === "publish")).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("saved-practice-homework-draft.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(builder).toBeHidden();
  await expect(assign).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("Private Homework keeps search and exact recipients through draft, preview, send and submission", async ({ page, browser, baseURL }, testInfo) => {
  const state = { writes: [], completed: false };
  await openFixture(page, "admin", state);
  await seedCoachSources(page);
  await goToTab(page, "quiz");
  const setup = setupPage(page);
  await setup.getByRole("tab", { name: "Homework" }).click();
  const build = setup.getByRole("button", { name: /Build homework/ });
  await build.press("Enter");
  const builder = page.getByRole("dialog", { name: "Assign quiz homework" });
  await expect(builder).toBeVisible();
  const closeBuilder = builder.getByRole("button", { name: "Close", exact: true }).first();
  await expect(closeBuilder).toBeFocused();
  expect((await closeBuilder.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const search = builder.getByRole("searchbox", { name: "Find plays" });
  await search.pressSequentially("Trip Audit");
  await expect(search).toHaveValue("Trip Audit");
  await expect(search).toBeFocused();
  await search.evaluate((input) => input.setSelectionRange(4, 4));
  await page.keyboard.press("s");
  await expect(search).toHaveValue("Trips Audit");
  await expect.poll(() => search.evaluate((input) => input.selectionStart)).toBe(5);
  const powerButton = builder.getByRole("button", { name: new RegExp(power.play) });
  const counterButton = builder.getByRole("button", { name: new RegExp(counter.play) });
  await expect(builder.getByRole("button", { name: new RegExp(trap.play + "|" + hidden.play) })).toHaveCount(0);
  await powerButton.press("Enter");
  await expect(powerButton).toBeFocused();
  await expect(powerButton).toHaveAttribute("aria-pressed", "true");
  await counterButton.press("Enter");
  const selected = builder.getByRole("button", { name: /Avery Audit/ });
  const excluded = builder.getByRole("button", { name: /Blake Audit/ });
  await selected.press("Enter");
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(excluded).toHaveAttribute("aria-pressed", "false");
  await builder.getByLabel("Title", { exact: true }).fill(assignmentTitle);
  await builder.getByLabel("Instructions", { exact: true }).fill(instructions);
  await builder.getByLabel("Required score for verified homework").selectOption("80");
  await page.setViewportSize({ width: 1180, height: 680 });
  await expect(builder.getByRole("button", { name: "Review and send" })).toBeInViewport();
  await builder.getByRole("button", { name: "Save draft" }).click();
  await expect(page.locator(".toast")).toContainText("Homework draft saved.");
  await expect(builder.locator("#quizAssignmentReadyCount")).toHaveText("Draft saved · 1 player · 2 source plays");
  expect(state.writes.filter(({ action }) => action === "publish")).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath("private-homework-draft.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(builder).toBeHidden();
  await expect(build).toBeFocused();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toBeAttached();
  await goToTab(page, "quiz");
  await setup.getByRole("tab", { name: "Homework" }).click();
  const card = setup.getByRole("article").filter({ hasText: assignmentTitle });
  const continueDraft = card.getByRole("button", { name: "Continue draft" });
  await continueDraft.press("Enter");
  await expect(builder.getByLabel("Title", { exact: true })).toHaveValue(assignmentTitle);
  await expect(builder.getByRole("button", { name: /Avery Audit/ })).toHaveAttribute("aria-pressed", "true");
  await expect(builder).toContainText("2 copied plays");
  const send = builder.getByRole("button", { name: "Review and send" });
  await send.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Send verified homework?" });
  await expect(confirm).toContainText("will go to 1 player");
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(send).toBeFocused();
  await send.press("Enter");
  await confirm.getByRole("button", { name: "Send homework" }).click();
  await expect(builder).toBeHidden();
  await expect(card).toContainText("Verified · 0/1 complete");
  const published = state.writes.filter(({ action }) => action === "publish");
  expect(published).toHaveLength(1);
  expect(published[0]).toMatchObject({ recipientIds: [recipient.id], instructions, requiredScore: 80 });
  expect(published[0].items.map(({ play }) => play.id)).toEqual([power.id, counter.id]);

  const playerContext = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  const otherContext = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  try {
    const player = await playerContext.newPage();
    const other = await otherContext.newPage();
    const session = { id: "desktop-audit-homework-session", title: assignmentTitle, sourceType: "assignment", sourceId: draftId,
      status: "active", total: 1, expiresAt: new Date(Date.now() + 120000).toISOString() };
    let started = 0;
    await player.route("**/api/quiz-sessions", (route) => {
      started++;
      expect(route.request().postDataJSON()).toMatchObject({ sourceType: "assignment", sourceId: draftId });
      return route.fulfill({ json: { ok: true, session, question: { ordinal: 1, prompt: "Which Trips call is the power play?",
        choices: [{ id: "choice-power", label: "Power" }, { id: "choice-counter", label: "Counter" }] } } });
    });
    await player.route("**/api/quiz-sessions/*/answers", (route) => route.fulfill({
      json: { ok: true, session, completeReady: true },
    }));
    await player.route("**/api/quiz-sessions/*/complete", (route) => {
      state.completed = true;
      return route.fulfill({ json: { ok: true, session: { ...session, status: "completed",
        result: { percent: 100, correct: 1, totalQuestions: 1, homeworkCompleted: true } } } });
    });
    await openFixture(other, "player", state, teammate);
    await goToTab(other, "quiz");
    const otherHomework = other.locator("#playerQuizHomework");
    await expect(otherHomework).toContainText(/no homework/i);
    await expect(otherHomework).not.toContainText(assignmentTitle);
    await openFixture(player, "player", state);
    await goToTab(player, "dashboard");
    const homeworkCard = player.locator('#playerDashboardHome [data-daily-task="homework"]');
    await expect(homeworkCard).toContainText(assignmentTitle);
    await homeworkCard.getByRole("button", { name: /view homework/i }).press("Enter");
    const details = player.getByRole("dialog", { name: assignmentTitle });
    await expect(details).toContainText("80% to complete");
    await expect(details).toContainText(instructions);
    expect(started).toBe(0);
    await details.getByRole("button", { name: "Start quiz" }).click();
    await player.getByRole("button", { name: /choice .*power/i }).click();
    await player.getByRole("button", { name: "Finish verified quiz" }).click();
    await expect(player.getByText("Homework complete. Your coach can see your result.")).toBeVisible();
    await player.getByRole("button", { name: "Back to Quiz Center" }).click();
    await expect(player.locator("#playerQuizHomework")).toContainText("Completed · 100%");
    await assertNoHorizontalOverflow(player);
  } finally {
    await Promise.all([playerContext.close(), otherContext.close()]);
  }
});

test("Staff manages the exact sent homework, retries its reminder, and safely archives it", async ({ page }, testInfo) => {
  const assignmentId = "audit-sent-homework";
  const secondaryId = "audit-other-homework";
  const assignment = {
    id: assignmentId, title: assignmentTitle, instructions, status: "published",
    verificationMode: "verified", questionCount: 3, requiredScore: 80,
    recipients: [
      { userId: recipient.id, name: recipient.name, completedAt: 1796990400, bestPercent: 100 },
      { userId: teammate.id, name: teammate.name, attemptsCount: 1, bestPercent: 60 },
    ],
  };
  const state = {
    writes: [], assignment,
    otherAssignments: [{
      ...assignment, id: secondaryId, title: "Another sent assignment", recipients: [assignment.recipients[0]],
    }],
  };
  await openFixture(page, "coach", state);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "quiz");
  const setup = setupPage(page);
  await setup.getByRole("tab", { name: "Homework" }).press("Enter");
  const homework = setup.locator(".coach-quiz-homework");
  const target = homework.getByRole("article").filter({ hasText: assignmentTitle });
  const neighbor = homework.getByRole("article").filter({ hasText: "Another sent assignment" });
  const manage = target.getByRole("button", { name: "Manage", exact: true });
  const detail = page.getByRole("dialog", { name: "Homework assignment details" });
  const close = detail.getByRole("button", { name: "Close", exact: true });
  await expect(target).toContainText("Verified · 1/2 complete");
  await manage.click();
  await expect(detail.getByRole("heading", { name: assignmentTitle, exact: true })).toBeVisible();
  await expect(detail).toContainText(instructions);
  await expect(detail).toContainText("3 questions · 80% required");
  const recipients = detail.getByRole("article");
  await expect(recipients).toHaveText([/Avery Audit.*Completed · 100%/, /Blake Audit.*Best score 60%/]);
  const recipientGaps = await recipients.evaluateAll((rows) => rows.map((row) => {
    const name = row.querySelector("strong").getBoundingClientRect();
    const status = row.querySelector("small").getBoundingClientRect();
    return status.left - name.right;
  }));
  expect(recipientGaps).toEqual([8, 8]);
  await expect(close).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("sent-homework-manage.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(manage).toBeFocused({ timeout: 2500 });
  await manage.press("Enter");

  const remind = detail.getByRole("button", { name: "Remind unfinished" });
  const resendConfirm = page.getByRole("dialog", { name: "Resend homework" });
  await remind.click();
  await expect(resendConfirm).toContainText("1 unfinished player?");
  await resendConfirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(resendConfirm).toBeHidden();
  await expect(remind).toBeFocused({ timeout: 2500 });
  expect(state.writes).toEqual([]);
  await remind.press("Enter");
  await resendConfirm.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(page.locator(".toast.show").filter({ hasText: "Homework reminder temporarily unavailable." })).toBeVisible();
  await expect(detail).toBeVisible();
  await expect(remind).toBeFocused({ timeout: 2500 });
  await remind.press("Enter");
  await resendConfirm.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(page.locator(".toast.show").filter({ hasText: "Reminder queued for 1 player." })).toBeVisible();
  await expect(detail).toBeHidden();
  await expect(manage).toBeFocused({ timeout: 2500 });

  await manage.press("Enter");
  const archive = detail.getByRole("button", { name: "Archive", exact: true });
  const archiveConfirm = page.getByRole("dialog", { name: "Archive homework" });
  const cancelArchive = archiveConfirm.getByRole("button", { name: "Cancel", exact: true });
  await archive.click();
  await expect(archiveConfirm).toContainText("their result history is retained");
  await expect(cancelArchive).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(archiveConfirm).toBeHidden();
  await expect(archive).toBeFocused({ timeout: 2500 });
  await expect(target).toContainText("1/2 complete");
  expect(state.writes).toEqual(Array(2).fill({ action: "resend", assignmentId }));
  await archive.press("Enter");
  await archiveConfirm.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator(".toast.show").filter({ hasText: "Homework archived. Player history was preserved." })).toBeVisible();
  await expect(detail).toBeHidden();
  await expect(target).toHaveCount(0);
  await expect(neighbor).toContainText("1/1 complete");
  await expect(homework.getByRole("button", { name: "Refresh", exact: true })).toBeFocused({ timeout: 2500 });
  expect(state.writes).toEqual([
    { action: "resend", assignmentId },
    { action: "resend", assignmentId },
    { action: "archive", assignmentId },
  ]);
  await assertNoHorizontalOverflow(page);
});

for (const flow of [
  { action: "Duplicate", key: "duplicate", prefix: "Copy", sourcePrefix: "Copy of", includeCompleted: true },
  { action: "Follow up", key: "follow-up", prefix: "Follow-up", sourcePrefix: "Follow-up from", includeCompleted: false },
]) {
  test(`Sent Homework ${flow.action} makes a private draft with the exact calls and recipients`, async ({ page }, testInfo) => {
    const assignmentId = "audit-original-homework";
    const copyId = `audit-homework-${flow.key}-draft`;
    const unassigned = { id: "unassigned-audit-player", name: "Casey Audit", email: "casey@example.test", position: "WR" };
    const items = [
      { play: { ...power, play: "Saved Audit Power" }, period: "Install", scriptIndex: 4, sourceBox: "Original Install" },
      { play: { ...counter, play: "Saved Audit Counter" }, period: "Team", scriptIndex: 9, sourceBox: "Original Install" },
    ];
    const customQuestion = { prompt: "Which landmark is in the saved packet?", options: ["Inside hip", "Far hash", "Goal line", "Sideline"], correctIndex: 1 };
    const assignment = {
      id: assignmentId, title: assignmentTitle, instructions, status: "published", verificationMode: "verified", questionCount: 3,
      requiredScore: 80, dueAt: 1800000000, items, questionTypes: ["call"], customQuestions: [customQuestion],
      recipients: [
        { userId: recipient.id, name: recipient.name, completedAt: 1796990400, bestPercent: 100 },
        { userId: teammate.id, name: teammate.name, startedAt: 1796990400 },
      ],
    };
    const state = { writes: [], assignment, copyId, players: [recipient, teammate, unassigned] };
    await openFixture(page, "coach", state);
    await expect(page.locator("#startupLoader")).toBeHidden();
    await seedCoachSources(page);
    await goToTab(page, "quiz");
    const setup = setupPage(page);
    const homeworkTab = setup.getByRole("tab", { name: "Homework" });
    await homeworkTab.press("Enter");
    const homework = setup.locator(".coach-quiz-homework");
    const original = homework.getByRole("article").filter({ has: page.getByText(assignmentTitle, { exact: true }) });
    const manage = original.getByRole("button", { name: "Manage", exact: true });
    await expect(manage).toHaveAttribute("data-arg", assignmentId);
    await manage.press("Enter");
    const details = page.getByRole("dialog", { name: "Homework assignment details" });
    const action = details.getByRole("button", { name: flow.action, exact: true });
    if (flow.includeCompleted) await action.click();
    else await action.press("Enter");

    const builder = page.getByRole("dialog", { name: "Assign quiz homework" });
    const close = builder.getByRole("button", { name: "Close", exact: true }).first();
    const savedTitle = `${flow.prefix} — ${assignmentTitle}`;
    const assertSeed = async () => {
      await expect(builder.getByLabel("Title", { exact: true })).toHaveValue(savedTitle);
      await expect(builder.getByRole("textbox", { name: "Instructions", exact: true })).toHaveValue(instructions);
      await expect(builder.getByLabel("Required score for verified homework")).toHaveValue("80");
      await expect(builder.getByLabel("Due date (your local time)")).toHaveValue("");
      await expect(builder.getByPlaceholder("Question", { exact: true })).toHaveValue(customQuestion.prompt);
      await expect(builder.getByRole("radio", { name: "Correct answer" }).nth(1)).toBeChecked();
      await expect(builder.getByRole("button", { name: /Avery Audit/ })).toHaveAttribute("aria-pressed", String(flow.includeCompleted));
      await expect(builder.getByRole("button", { name: /Blake Audit/ })).toHaveAttribute("aria-pressed", "true");
      await expect(builder.getByRole("button", { name: /Casey Audit/ })).toHaveAttribute("aria-pressed", "false");
      await expect(builder).toContainText("2 copied plays · source stays unchanged");
    };
    await expect(details).toBeHidden();
    await expect(close).toBeFocused();
    await expect(builder).toContainText(`${flow.sourcePrefix} ${assignmentTitle}`);
    await assertSeed();
    const status = builder.locator("#quizAssignmentReadyCount");
    const summary = `${flow.includeCompleted ? "2 players" : "1 player"} · 2 source plays · 1 custom question`;
    await expect(status).toHaveText(`Not sent · ${summary}`);
    expect(state.writes).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`homework-${flow.key}.png`), animations: "disabled", scale: "css" });

    if (flow.includeCompleted) {
      await builder.getByRole("button", { name: "Save draft", exact: true }).press("Enter");
      await expect(status).toHaveText(`Draft saved · ${summary}`);
    }
    await page.keyboard.press("Escape");
    await expect(builder).toBeHidden();
    await expect(manage).toBeFocused({ timeout: 2500 });
    const copied = homework.getByRole("article").filter({ has: page.getByText(savedTitle, { exact: true }) });
    await expect(copied).toContainText("Draft");
    await expect(manage).toBeFocused({ timeout: 2500 });
    expect(state.writes[0]).toMatchObject({
      action: "save-draft", assignmentId: "", title: savedTitle, instructions, requiredScore: 80,
      dueAt: null, recipientIds: flow.includeCompleted ? [recipient.id, teammate.id] : [teammate.id],
      items, questionTypes: ["call"], customQuestions: [customQuestion],
    });
    expect(state.writes.every(({ action, assignmentId }) => action === "save-draft" && (!assignmentId || assignmentId === copyId))).toBe(true);
    expect(state.writes.filter(({ assignmentId }) => !assignmentId)).toHaveLength(1);
    await expect(original).toContainText("Verified · 1/2 complete");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#startupLoader")).toBeHidden();
    await goToTab(page, "quiz");
    await homeworkTab.press("Enter");
    const reopen = copied.getByRole("button", { name: "Continue draft", exact: true });
    await expect(reopen).toHaveAttribute("data-arg", copyId);
    await reopen.press("Enter");
    await expect(close).toBeFocused();
    await expect(builder).toContainText("Saved homework draft");
    await assertSeed();
    await expect(status).toHaveText(`Draft saved · ${summary}`);
    await assertNoHorizontalOverflow(page);
    await testInfo.attach(`homework-${flow.key}-fixture-receipts`, {
      body: JSON.stringify({ originalId: assignmentId, draftId: copyId, writes: state.writes }, null, 2),
      contentType: "application/json",
    });
  });
}
