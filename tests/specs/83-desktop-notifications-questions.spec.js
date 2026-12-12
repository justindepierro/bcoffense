const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const teamId = "desktop-communication-audit";
const actor = (role, suffix = role, extra = {}) => ({
  role, teamId, username: `audit-${suffix}`, d1UserId: `audit-${suffix}`, label: `Audit ${suffix}`, ...extra,
});
const player = actor("player", "avery");
const teammate = actor("player", "blake");
const coach = actor("coach");
const power = { _id: "audit-power", play: "Audit Power", formation: "Trips", personnel: "11", type: "Run" };
const counter = { _id: "audit-counter", play: "Audit Counter", formation: "Wing", personnel: "12", type: "Run" };
const plays = [power, counter];
const createdAt = 1796563200;
const questionId = "exact-landmark-question";
const replyId = "exact-landmark-answer";
const questionText = "What is my landmark on Audit Power?";
const replyText = "Aim at the outside hip of the pulling guard.";
const post = (id, body, extra = {}) => ({
  id, body, authorName: "Audit Avery", authorRole: "player", createdAt, moderationStatus: "approved",
  postType: "comment", replies: [], reactions: [], ...extra,
});
const question = post(questionId, questionText, { postType: "question", questionState: "open" });
const answer = post(replyId, replyText, { authorName: "Audit Coach", authorRole: "coach", parentPostId: questionId });
const inboxQuestion = {
  ...question, playId: power._id, playSignature: "Trips Audit Power", state: "open", latestReply: null, sameQuestionCount: 2,
};
const myQuestion = (postId, body, state, extra = {}) => ({
  postId, body, state, createdAt, playId: power._id, ...extra,
});
const alert = (id, title, filter, deepLink = "", type = "coach_reply", read = false) =>
  ({ id, title, filter, deepLink, type, read, createdAt });

const bell = (page) => page.locator("#notifBellBtn");
const notifications = (page) => page.locator("#notifDrawer");
const myQuestions = (page) => page.getByRole("dialog", { name: "My Questions" });
const inbox = (page) => page.getByRole("dialog", { name: "Player Inbox" });
const workflow = (page) => page.locator("#pbWorkflowPanel");
const discussion = (page) => page.locator("#ppDiscDrawer");
const exactPost = (surface, id) => surface.locator(`[data-post-id="${id}"]`);
const inboxRow = (page, id) => inbox(page).locator(`[data-q-id="${id}"]`);

async function signedIn(page, session) {
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: session.actor } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: {
    ok: true, release: {
      schema: "bcoffense.player-release/v1",
      release: { teamId, revision: "communication-r1", updatedAt: "2026-12-06T12:00:00Z" },
      team: { name: "Communication Audit Team" }, seasonName: "Fixture Season",
      playbook: plays,
      scripts: [{ id: "audit-practice", name: "Audit Walkthrough", date: "2026-12-06",
        playerVisible: true, savedAt: "2026-12-06T12:00:00Z", plays }],
      media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
    },
  } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
}

async function openShell(page, user) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(`body.app-ready[data-auth-role="${user.role}"]`)).toBeAttached();
  await expect(page.locator("body")).not.toHaveClass(/app-booting/);
  await dismissFirstUse(page);
}

async function seedCoachPlaybook(page) {
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(calls);
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, plays);
}

function fulfillThread(route, posts, extra = {}) {
  return route.fulfill({ json: { ok: true, thread: { id: "audit-thread", total: posts.length }, posts, hasMore: false, ...extra } });
}

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses loopback staff and player fixtures.");
});

test("Staff Notifications filters, retries and marks confirmed notices read by keyboard", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  await signedIn(page, { actor: coach });
  const items = [
    alert("coach-question", "A player asked about Audit Power", "questions", `play:${power._id}?post=${questionId}`, "player_question"),
    alert("coach-reply", "A player followed up on Audit Counter", "questions", `play:${counter._id}?post=follow-up`, "player_reply"),
    alert("coach-practice", "Audit practice was published", "practice", "script:audit-practice", "script_published"),
  ];
  const filters = [];
  let pageFailure = true;
  let delayPractice;
  let markCount = 0;
  let releaseMark;
  const markPending = new Promise((resolve) => { releaseMark = resolve; });
  const unread = () => items.filter((item) => !item.read).length;
  await page.route(/\/api\/notifications(?:\/count|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST") {
      markCount++;
      if (markCount === 1) {
        await markPending;
        return route.fulfill({ status: 503, json: { ok: false } });
      }
      items.forEach((item) => { item.read = true; });
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname.endsWith("/count")) return route.fulfill({ json: { ok: true, unread: unread() } });
    const filter = url.searchParams.get("filter");
    const cursor = url.searchParams.get("cursor");
    filters.push([filter, cursor]);
    const selected = filter === "all" ? items : items.filter((item) => item.filter === filter);
    if (filter === "questions" && cursor && pageFailure) {
      pageFailure = false;
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    const hasMore = filter === "questions" && !cursor;
    if (filter === "practice" && delayPractice) await delayPractice;
    return route.fulfill({ json: {
      ok: true, unread: unread(), notifications: hasMore ? selected.slice(0, 1) : cursor ? selected.slice(1) : selected,
      hasMore, nextCursor: hasMore ? "older-question" : null,
    } }).catch(() => {});
  });
  await page.route(/\/api\/questions(?:\?|$)/, (route) => route.fulfill({ json: {
    ok: true, questions: [], summary: { open: 0, unreviewedComments: 0, needsResponse: 0 },
  } }));
  await openShell(page, coach);
  await goToTab(page, "dashboard");
  await bell(page).press("Enter");
  const drawer = notifications(page);
  const close = drawer.getByRole("button", { name: "Close notifications" });
  await expect(close).toBeFocused();
  expect(await close.boundingBox()).toMatchObject({ width: 44, height: 44 });
  await expect(bell(page)).toHaveAccessibleName("Notifications — 3 unread");
  await expect(drawer.getByRole("button", { name: "Questions", exact: true })).toHaveCount(0);
  const practice = drawer.getByRole("button", { name: "Practice", exact: true });
  await practice.press("Enter");
  await expect(drawer.getByText(items[2].title)).toBeVisible();
  await expect(drawer.getByText(items[0].title)).toHaveCount(0);
  await drawer.getByRole("button", { name: "Announcements", exact: true }).press("Enter");
  await expect(drawer.getByText(items[2].title)).toHaveCount(0);
  const messages = drawer.getByRole("button", { name: "Messages", exact: true });
  let releasePractice;
  delayPractice = new Promise((resolve) => { releasePractice = resolve; });
  const practicePending = page.waitForRequest((request) => new URL(request.url()).searchParams.get("filter") === "practice");
  await practice.press("Enter");
  try {
    await practicePending;
    await messages.press("Enter");
    await expect(messages).toHaveAttribute("aria-pressed", "true");
    await expect(drawer.getByText(items[0].title)).toBeVisible();
  } finally {
    releasePractice();
  }
  await expect(drawer.getByText(items[2].title)).toHaveCount(0);
  await drawer.getByRole("button", { name: "Load more", exact: true }).press("Enter");
  const retryPage = drawer.getByRole("button", { name: "Retry loading more", exact: true });
  await expect(retryPage).toBeFocused();
  await retryPage.press("Enter");
  await expect(drawer.getByText(items[1].title)).toBeVisible();
  await expect(drawer.locator("#notif-coach-reply-open")).toBeFocused();
  expect(filters.filter(([filter, cursor]) => filter === "questions" && cursor)).toEqual([
    ["questions", "older-question"], ["questions", "older-question"],
  ]);
  await page.screenshot({ path: testInfo.outputPath("staff-notifications.png"), animations: "disabled" });

  const mark = drawer.getByRole("button", { name: "Mark all read" });
  await mark.press("Enter");
  try {
    await expect(mark).toBeDisabled();
    await expect(bell(page)).toHaveAttribute("data-count", "3");
    await expect.poll(() => markCount).toBe(1);
  } finally {
    releaseMark();
  }
  await expect(page.getByText("Could not mark updates read. Try again.", { exact: true })).toBeVisible();
  await expect(bell(page)).toHaveAttribute("data-count", "3");
  await expect(mark).toBeEnabled();
  await expect(mark).toBeFocused();
  await mark.press("Enter");
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await expect(bell(page)).not.toHaveAttribute("data-count");
  expect(markCount).toBe(2);

  await drawer.getByRole("button", { name: "Player Inbox" }).press("Enter");
  await expect(drawer).toHaveAttribute("aria-hidden", "true");
  await expect(inbox(page).getByRole("button", { name: "Close player inbox" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(inbox(page)).toBeHidden();
  await expect(bell(page)).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("Player Updates and My Questions open the exact play answer or parent composer", async ({ page }, testInfo) => {
  await signedIn(page, { actor: player });
  const items = [
    alert("exact-answer", "Coach answered your Audit Power question", "questions", `play:${power._id}?post=${replyId}`),
    alert("missing-answer", "A previous answer was updated", "questions", `play:${power._id}?post=removed-answer`),
  ];
  const reads = [];
  let failQuestionList = true;
  let failFocused = true;
  const allQuestions = [
    myQuestion(questionId, questionText, "answered", { coachReply: replyText, coachReplyId: replyId }),
    myQuestion("new-question", "Where do we meet for walkthrough?", "open"),
    myQuestion("resolved-question", "Do I split the numbers?", "resolved"),
  ];
  const unread = () => items.filter((item) => !item.read).length;
  await page.route(/\/api\/notifications(?:\/|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "PATCH") {
      const id = url.pathname.split("/").at(-1);
      const item = items.find((entry) => entry.id === id);
      expect(item).toBeTruthy();
      expect(request.postDataJSON()).toMatchObject({ deepLink: item.deepLink, createdAt });
      item.read = true;
      reads.push(id);
    }
    return route.fulfill({ json: { ok: true, unread: unread(), notifications: items, hasMore: false } });
  });
  await page.route("**/api/questions/mine?**", (route) => {
    if (failQuestionList) {
      failQuestionList = false;
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    const params = new URL(route.request().url()).searchParams;
    const state = params.get("state");
    const offset = Number(params.get("offset"));
    const list = state ? allQuestions.filter((row) => row.state === state) : allQuestions;
    return route.fulfill({ json: {
      ok: true, questions: offset ? list.slice(2) : list.slice(0, 2), hasMore: !offset && list.length > 2,
      summary: { open: 1, answered: 1, resolved: 1 },
    } });
  });
  const targets = [];
  await page.route(`**/api/threads/${power._id}*`, async (route) => {
    const target = new URL(route.request().url()).searchParams.get("post");
    if (target) targets.push(target);
    if (target === replyId && failFocused) {
      failFocused = false;
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    const branch = { ...question, replies: [answer], replyCount: 1 };
    return fulfillThread(route, target === "removed-answer" ? [] : target ? [branch] : [post("first-page", "First page of Audit Power.")]);
  });

  await openShell(page, player);
  await goToTab(page, "dashboard");
  const homeUpdates = page.locator("#playerDashboardHome .player-home-updates");
  await homeUpdates.press("Enter");
  const drawer = notifications(page);
  await expect(drawer).toHaveAccessibleName("Updates");
  await expect(drawer.getByRole("button", { name: "Quiz", exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Player Inbox" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Questions", exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  await expect(homeUpdates).toBeFocused();

  await bell(page).press("Enter");
  await drawer.locator("#notif-exact-answer-open").press("Enter");
  await expect(discussion(page).getByText("Can’t load messages right now.")).toBeVisible();
  expect(reads).toEqual([]);
  await discussion(page).getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(exactPost(discussion(page), replyId)).toBeFocused();
  await expect(exactPost(discussion(page), replyId)).toContainText(replyText);
  await expect.poll(() => reads).toEqual(["exact-answer"]);
  await expect(bell(page)).toHaveAttribute("data-count", "1");
  await closePresentation(page);
  await bell(page).press("Enter");
  await drawer.locator("#notif-missing-answer-open").press("Enter");
  await expect(discussion(page).getByText("This message is no longer available.")).toBeVisible();
  await expect(discussion(page).locator("[data-disc-thread-status]")).toBeFocused();
  expect(reads).toEqual(["exact-answer"]);
  await closePresentation(page);

  await goToTab(page, "dashboard");
  const homeQuestions = page.locator("#playerDashboardHome .player-home-quick-action--questions");
  await homeQuestions.press("Enter");
  const portal = myQuestions(page);
  await expect(portal.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await portal.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(portal.getByText(questionText)).toBeVisible();
  await expect(portal.getByRole("button", { name: "View Discussion" }).first()).toBeFocused();
  await portal.getByRole("button", { name: "Load more" }).press("Enter");
  const lastQuestion = portal.getByRole("listitem").filter({ hasText: allQuestions[2].body });
  await expect(lastQuestion.getByRole("button", { name: "View Discussion" })).toBeFocused();
  for (const [filter, expected] of [["Open", allQuestions[1]], ["Resolved", allQuestions[2]], ["Answered", allQuestions[0]]]) {
    const button = portal.getByRole("button", { name: filter, exact: true });
    await button.press("Enter");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button).toBeFocused();
    await expect(portal.getByRole("listitem")).toHaveCount(1);
    await expect(portal.getByText(expected.body)).toBeVisible();
  }
  await expect(portal.locator("#pportSummary")).toHaveText("1 open 1 answered 1 resolved");
  await page.screenshot({ path: testInfo.outputPath("my-questions-filter.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(homeQuestions).toBeFocused();

  const headerQuestions = page.locator("#playerPortalBtn");
  await headerQuestions.press("Enter");
  await portal.getByRole("button", { name: "View Discussion" }).press("Enter");
  await expect(exactPost(discussion(page), replyId)).toBeFocused();
  await closePresentation(page);
  await headerQuestions.press("Enter");
  await portal.getByRole("button", { name: "Reply", exact: true }).press("Enter");
  await expect(exactPost(discussion(page), questionId).locator("textarea")).toBeFocused();
  expect(targets).toEqual([replyId, replyId, "removed-answer", replyId, questionId]);
});

async function closePresentation(page) {
  await page.locator("#playPresentationOverlay").getByRole("button", { name: "Close presentation" }).click();
  await expect(page.locator("#playPresentationOverlay")).toBeHidden();
  await page.waitForFunction(() => !document.fullscreenElement);
}

test("Coach Inbox routes to a filtered-out play, replies and resolves from the real Dashboard", async ({ page, browser, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  await signedIn(page, { actor: coach });
  const comment = {
    ...post("review-counter", "I reviewed the Audit Counter footwork."),
    playId: counter._id, playSignature: "Wing Audit Counter", reviewedAt: null,
  };
  const items = [{ ...inboxQuestion }, comment];
  let failList = true;
  const attempts = [];
  await page.route(/\/api\/questions(?:\?|$)/, (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === "PATCH") {
      expect(request.postDataJSON()).toEqual({ postId: comment.id });
      comment.reviewedAt = createdAt;
      return route.fulfill({ json: { ok: true, reviewedAt: createdAt } });
    }
    if (!params.has("summary") && failList) {
      failList = false;
      return route.fulfill({ status: 503, json: { ok: false, error: "Inbox temporarily unavailable." } });
    }
    const type = params.get("type");
    const state = params.get("state");
    const sort = params.get("sort");
    attempts.push([state, type, sort]);
    const open = Number(items[0].state === "open");
    const unreviewedComments = Number(comment.reviewedAt === null);
    const rows = items.filter((item) => type === "questions" ? item.postType === "question" : type === "comments" ? item.postType === "comment" : true)
      .filter((item) => state === "needs_response" ? (item.state === "open" || item.postType === "comment" && !item.reviewedAt)
        : ["answered", "resolved"].includes(state) ? item.state === state : true);
    if (sort === "oldest") rows.reverse();
    return route.fulfill({ json: { ok: true, questions: rows, summary: { open, unreviewedComments, needsResponse: open + unreviewedComments } } });
  });
  await page.route(`**/api/threads/${power._id}*`, (route) => {
    const request = route.request();
    const target = new URL(request.url()).searchParams.get("post");
    if (request.method() !== "POST") {
      expect(target).toBe(questionId);
      return fulfillThread(route, [question]);
    }
    const payload = request.postDataJSON();
    expect(payload.parent_post_id).toBe(questionId);
    const reply = { ...answer, id: payload.client_post_id, body: payload.body, postType: payload.post_type };
    if (reply.postType === "comment") items[0].state = "answered";
    items[0].latestReply = reply;
    return route.fulfill({ json: { ok: true, post: reply } });
  });
  await page.route(`**/api/posts/${questionId}`, (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: "resolve" });
    items[0].state = "resolved";
    return route.fulfill({ json: { ok: true, questionState: "resolved" } });
  });
  await openShell(page, coach);
  await seedCoachPlaybook(page);
  await goToTab(page, "playbook");
  await page.locator("#searchPlay").fill("Audit Counter");
  await expect(page.locator("#playbookTable")).not.toContainText(power.play);
  await goToTab(page, "dashboard");
  const card = page.locator("#dashQuestionsCard");
  const launcher = card.getByRole("button", { name: "Open inbox" });
  await expect(card).toContainText("2 items need attention");
  await launcher.press("Enter");
  const panel = inbox(page);
  const questionRow = inboxRow(page, questionId);
  const commentRow = inboxRow(page, comment.id);
  await expect(panel.getByRole("button", { name: "Close player inbox" })).toBeFocused();
  await expect(panel.getByText("Inbox temporarily unavailable.")).toBeVisible();
  await panel.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(questionRow.getByRole("button", { name: "Open discussion" })).toBeFocused();
  await expect(questionRow).toContainText(questionText);
  await expect(commentRow).toContainText(comment.body);
  await page.keyboard.press("Escape");
  await expect(launcher).toBeFocused();

  await launcher.press("Enter");
  await panel.getByRole("button", { name: "Outbox", exact: true }).press("Enter");
  const coachOutbox = page.getByRole("dialog", { name: "Outbox" });
  await expect(coachOutbox.getByText("Your Outbox is empty.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(coachOutbox).toBeHidden();
  await expect(launcher).toBeFocused();

  await launcher.press("Enter");
  await questionRow.getByRole("button", { name: "Open discussion" }).press("Enter");
  await expect(panel).toBeHidden();
  await expect(workflow(page).locator("#pbWfPanelTitle")).toContainText(power.play);
  await expect(exactPost(workflow(page), questionId)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(workflow(page)).toHaveAttribute("aria-hidden", "true");
  await expect(workflow(page)).not.toHaveClass(/\bvisible\b/);

  await goToTab(page, "dashboard");
  await launcher.press("Enter");
  const state = panel.getByRole("combobox", { name: "Filter by state" });
  const type = panel.getByRole("combobox", { name: "Filter inbox type" });
  const sort = panel.getByRole("combobox", { name: "Sort by" });
  await state.selectOption("all");
  await type.selectOption("comments");
  await sort.selectOption("oldest");
  await expect.poll(() => attempts).toContainEqual(["all", "comments", "oldest"]);
  await expect(questionRow).toHaveCount(0);
  await commentRow.getByRole("button", { name: "Mark reviewed" }).press("Enter");
  await expect(commentRow).toContainText("Reviewed");
  await expect(card).toContainText("1 item needs attention");
  await type.selectOption("questions");
  await questionRow.getByRole("button", { name: "Reply", exact: true }).press("Enter");
  const editor = questionRow.getByRole("textbox", { name: "Reply in the team discussion" });
  await expect(editor).toBeFocused();
  await editor.fill("Which defender is the puller tracking?");
  await questionRow.getByRole("combobox", { name: "Reply type" }).selectOption("coach_clarification");
  await questionRow.getByRole("button", { name: "Send reply" }).press("Enter");
  await expect(questionRow.locator(".q-inbox-receipt").filter({ hasText: "Your clarification" })).toContainText("Sent");
  await expect(questionRow).toContainText("Needs response");
  await questionRow.getByRole("button", { name: "Reply", exact: true }).press("Enter");
  await editor.fill(replyText);
  await questionRow.getByRole("combobox", { name: "Reply type" }).selectOption("comment");
  await editor.press("Control+Enter");
  await expect(questionRow).toContainText("Answered");
  await questionRow.getByRole("button", { name: "Resolve", exact: true }).press("Enter");
  await expect(questionRow).toContainText("Resolved");
  await expect(card).toContainText("Caught up");
  await state.selectOption("resolved");
  await expect(questionRow).toContainText(replyText);
  await page.screenshot({ path: testInfo.outputPath("coach-inbox-resolved.png"), animations: "disabled" });
  await assertNoHorizontalOverflow(page);

  const limitedContext = await browser.newContext({ baseURL, viewport: page.viewportSize(), serviceWorkers: "block" });
  try {
    const limitedPage = await limitedContext.newPage();
    const limited = actor("coach", "questions-only", { managedCoach: true, permissions: ["feature:questions"] });
    await signedIn(limitedPage, { actor: limited });
    await limitedPage.route(/\/api\/questions(?:\?|$)/, (route) => route.fulfill({ json: {
      ok: true, questions: [{ ...inboxQuestion }], summary: { open: 1, unreviewedComments: 0, needsResponse: 1 },
    } }));
    await openShell(limitedPage, limited);
    await bell(limitedPage).press("Enter");
    await notifications(limitedPage).getByRole("button", { name: "Player Inbox" }).press("Enter");
    const readOnly = inbox(limitedPage);
    await expect(readOnly.getByText(questionText)).toBeVisible();
    await expect(readOnly.getByRole("combobox", { name: "Filter inbox type" })).toHaveCount(0);
    await expect(readOnly.getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
    await expect(readOnly.getByRole("button", { name: "Resolve", exact: true })).toHaveCount(0);
    await expect(readOnly.getByRole("button", { name: "Outbox", exact: true })).toHaveCount(0);
  } finally {
    await limitedContext.close();
  }
});

test("Player discussion Outbox preserves a pending post across reload, scopes it to its account and retries once", async ({ page }, testInfo) => {
  const session = { actor: player };
  const original = "Does the guard look inside first?";
  const edited = "Does the guard look inside before wrapping?";
  const accepted = [];
  const attempts = [];
  let offline = false;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => !window.fixtureOffline });
  });
  await signedIn(page, session);
  await page.route("**/api/questions/mine?**", (route) => {
    const questions = session.actor === player ? [
      myQuestion(questionId, questionText, "answered", { coachReply: replyText, coachReplyId: replyId }),
      ...accepted.map((message) => myQuestion(message.id, message.body, "open")),
    ] : [];
    return route.fulfill({ json: { ok: true, questions, hasMore: false, summary: {
      open: session.actor === player ? accepted.length : 0, answered: questions.length ? 1 : 0, resolved: 0,
    } } });
  });
  await page.route(`**/api/threads/${power._id}*`, (route) => {
    const request = route.request();
    const target = new URL(request.url()).searchParams.get("post");
    if (request.method() !== "POST") {
      const visible = [question, ...accepted];
      return fulfillThread(route, target ? visible.filter((message) => message.id === target) : visible);
    }
    const payload = request.postDataJSON();
    attempts.push(payload);
    expect(request.headers()["x-bc-expected-actor"]).toBe(player.d1UserId);
    expect(request.headers()["x-bc-expected-team"]).toBe(teamId);
    expect(session.actor).toBe(player);
    expect(offline).toBe(false);
    if (attempts.length === 1) return route.fulfill({ status: 403, json: { ok: false, error: "This thread was locked." } });
    const message = post(payload.client_post_id, payload.body, { postType: "question", questionState: "open" });
    accepted.push(message);
    return route.fulfill({ json: { ok: true, post: message } });
  });
  await openShell(page, player);
  await goToTab(page, "playbook");
  const ask = page.locator("#playbook").getByRole("button", { name: /Ask (a question about|coach about) .*Audit Power/i });
  await expect(ask).toBeVisible();
  offline = true;
  await page.evaluate(() => { window.fixtureOffline = true; });
  await ask.press("Enter");
  await expect(workflow(page).locator("#pbWfPanelTitle")).toContainText(power.play);
  const composer = workflow(page).locator(".disc-compose-area").getByRole("textbox");
  await expect(composer).toBeFocused();
  await composer.fill(original);
  await workflow(page).getByRole("button", { name: "Post", exact: true }).press("Enter");
  await expect(workflow(page).getByText("Offline · will send when connected", { exact: true })).toBeVisible();
  expect(attempts).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(ask).toBeFocused();

  session.actor = teammate;
  offline = false;
  await openShell(page, teammate);
  await page.locator("#playerPortalBtn").press("Enter");
  await expect(myQuestions(page).getByText("You have no questions yet.")).toBeVisible();
  await expect(myQuestions(page).locator("#pportOutbox")).toBeHidden();
  await expect(myQuestions(page)).not.toContainText(original);
  expect(attempts).toEqual([]);
  await page.keyboard.press("Escape");

  session.actor = player;
  await openShell(page, player);
  await page.locator("#playerPortalBtn").press("Enter");
  const outbox = myQuestions(page).locator("#pportOutbox");
  await expect(outbox.getByText("This thread was locked.")).toBeVisible();
  await expect(outbox.getByText(original)).toBeVisible();
  await expect(outbox.getByText("Trips Audit Power · Question")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("private-pending-message.png"), animations: "disabled" });
  await outbox.getByRole("button", { name: "Edit", exact: true }).press("Enter");
  const edit = outbox.getByRole("textbox", { name: "Edit message" });
  await expect(edit).toBeFocused();
  await edit.fill(edited);
  await outbox.getByRole("button", { name: "Save & retry" }).press("Enter");
  const recent = outbox.getByText("Recently sent (1)", { exact: true });
  await expect(recent).toBeFocused();
  await recent.press("Enter");
  await expect(outbox.getByText("Sent", { exact: true })).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toMatchObject({ body: original, parent_post_id: null, post_type: "question" });
  expect(attempts[1]).toMatchObject({ body: edited, parent_post_id: null, post_type: "question" });
  expect(attempts[1].client_post_id).not.toBe(attempts[0].client_post_id);
  await outbox.getByRole("button", { name: "View Discussion" }).press("Enter");
  await expect(exactPost(discussion(page), accepted[0].id)).toBeFocused();
  await expect(exactPost(discussion(page), accepted[0].id)).toContainText(edited);

  session.actor = teammate;
  await openShell(page, teammate);
  await goToTab(page, "playbook");
  await ask.press("Enter");
  await expect(exactPost(workflow(page), accepted[0].id)).toContainText(edited);
  await expect(workflow(page)).not.toContainText(original);
});

async function openModerationAuditThread(page, user, call) {
  await signedIn(page, { actor: user });
  await openShell(page, user);
  if (user.role === "coach") await seedCoachPlaybook(page);
  await goToTab(page, "playbook");
  await page.locator("#playbook").getByRole("button", { name: new RegExp(`Ask .* ${call.play}$`, "i") }).press("Enter");
  await expect(workflow(page).locator("#pbWfPanelTitle")).toContainText(call.play);
  return workflow(page);
}

for (const managed of [false, true]) {
  test(`Play Discussion moderator ${managed ? "with both grants" : "with full coach access"} acts on the exact held post`, async ({ page, browser, baseURL }, testInfo) => {
    const moderated = actor("coach", managed ? "managed-moderator" : "full-moderator", managed ? {
      managedCoach: true, permissions: ["tab:playbook", "feature:questions", "feature:comments", "feature:edit_workspace"],
    } : {});
    const held = (id, play, label) => post(id, `Held discussion for ${label}.`, {
      authorId: id + "-author", authorName: label, playId: play._id, moderationStatus: "pending_review", reviewPending: true,
    });
    const publish = held("audit-publish", power, "Avery");
    const lock = held("audit-lock", power, "Blake");
    const neighbor = held("audit-mute", counter, "Cameron");
    const pending = [publish, lock, neighbor];
    const locked = new Set();
    const muted = new Map();
    const writes = [];
    const holdFirst = Promise.withResolvers();
    let rejectPublish = true;
    async function installDiscussion(target, isPlayer = false) {
      await target.route("**/api/threads/**", (route) => {
        const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1));
        if (id === "batch-counts") return route.fulfill({ json: { ok: true, counts: {} } });
        const selected = pending.filter((entry) => entry.playId === id && (!isPlayer || entry.moderationStatus === "approved"));
        return route.fulfill({ json: { ok: true, posts: selected, hasMore: false,
          thread: { id, total: selected.length, locked: locked.has(id) } } });
      });
    }
    await installDiscussion(page);
    await page.route("**/api/moderation/**", async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        return route.fulfill({ json: { ok: true, count: pending.filter(({ reviewPending }) => reviewPending).length,
          posts: pending.filter(({ reviewPending }) => reviewPending).map((entry) => ({ ...entry, threadLocked: locked.has(entry.playId) })) } });
      }
      const id = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-1));
      const body = request.postDataJSON();
      writes.push({ id, ...body });
      const entry = pending.find((record) => record.id === id);
      expect(entry).toBeDefined();
      if (body.action === "approve" && rejectPublish) {
        rejectPublish = false;
        await holdFirst.promise;
        return route.fulfill({ status: 503, json: { ok: false, error: "Publish temporarily unavailable." } });
      }
      if (body.action === "approve") {
        entry.moderationStatus = "approved";
        entry.reviewPending = false;
      }
      if (body.action === "lock_thread") locked.add(entry.playId);
      if (body.action === "mute") muted.set(entry.authorId, body.muteDays);
      return route.fulfill({ json: { ok: true, newStatus: entry.moderationStatus,
        reviewPending: entry.reviewPending, threadLocked: locked.has(entry.playId) } });
    });

    const panel = await openModerationAuditThread(page, moderated, power);
    const review = panel.getByRole("button", { name: "Review", exact: true });
    await review.press("Enter");
    const queue = page.getByRole("dialog", { name: "Moderation queue" });
    const row = (entry) => exactPost(queue, entry.id);
    const button = (entry, name) => row(entry).getByRole("button", { name, exact: true });
    const receipt = (entry) => row(entry).getByRole("status");
    await expect(queue.getByText("3 to review")).toBeVisible();
    const publishButton = button(publish, "Publish post");
    try {
      await publishButton.press("Enter");
      await expect(receipt(publish)).toHaveText("Updating…");
      await expect(publishButton).toBeDisabled();
      await expect(button(lock, "Publish post")).toBeEnabled();
      expect(writes).toHaveLength(1);
    } finally {
      holdFirst.resolve();
    }
    await expect(receipt(publish)).toHaveText("Publish temporarily unavailable.");
    await expect(publishButton).toBeFocused();
    await expect(row(publish)).toContainText("Held for review");
    expect(publish.reviewPending).toBe(true);

    await row(lock).getByText("More actions", { exact: true }).click();
    const lockButton = button(lock, "Lock thread");
    await lockButton.press("Enter");
    const lockDialog = page.getByRole("dialog", { name: "Lock thread", exact: true });
    await lockDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(lockButton).toBeFocused();
    expect(writes).toHaveLength(1);
    await lockButton.press("Enter");
    await lockDialog.getByRole("button", { name: "Lock thread", exact: true }).click();
    await expect(receipt(lock)).toHaveText("Thread locked. Post remains in review.");
    await expect(button(lock, "Thread locked")).toBeDisabled();
    await row(publish).getByText("More actions", { exact: true }).click();
    await expect(button(publish, "Thread locked")).toBeDisabled();
    expect([...locked]).toEqual([power._id]);

    await row(neighbor).getByText("More actions", { exact: true }).click();
    await expect(button(neighbor, "Lock thread")).toBeEnabled();
    const muteButton = button(neighbor, "Mute author");
    const muteDialog = page.getByRole("dialog", { name: "Mute author", exact: true });
    await muteButton.press("Enter");
    await muteDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(muteButton).toBeFocused();
    expect(writes).toHaveLength(2);
    await muteButton.press("Enter");
    await muteDialog.getByRole("textbox").fill("2.5");
    await muteDialog.getByRole("button", { name: "OK" }).click();
    await expect(receipt(neighbor)).toHaveText("Enter a whole number between 1 and 30.");
    expect(writes).toHaveLength(2);
    await muteButton.press("Enter");
    await muteDialog.getByRole("textbox").fill("3");
    await muteDialog.getByRole("button", { name: "OK" }).click();
    await expect(receipt(neighbor)).toHaveText("Author muted. Post remains in review.");
    await expect(receipt(neighbor)).not.toHaveClass(/disc-error/);
    expect([...muted]).toEqual([[neighbor.authorId, 3]]);

    await publishButton.press("Enter");
    await expect(receipt(publish)).toHaveText("Post published.");
    await expect(row(publish)).toBeFocused();
    await expect(row(publish)).toContainText("Published");
    await expect(publishButton).toHaveCount(0);
    await expect(queue.getByText("2 to review")).toBeVisible();
    expect(writes).toEqual([
      { id: publish.id, action: "approve", reason: "Approved by coach" },
      { id: lock.id, action: "lock_thread", reason: "Thread locked from moderation queue" },
      { id: neighbor.id, action: "mute", reason: "Muted for 3 days by coach", muteDays: 3 },
      { id: publish.id, action: "approve", reason: "Approved by coach" },
    ]);
    await page.screenshot({ path: testInfo.outputPath("moderation-receipts.png"), animations: "disabled", scale: "css" });
    await queue.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(review).toBeFocused();

    if (managed) return;
    const reader = await browser.newContext({ baseURL, viewport: page.viewportSize(), serviceWorkers: "block" });
    try {
      const playerPage = await reader.newPage();
      await installDiscussion(playerPage, true);
      const thread = await openModerationAuditThread(playerPage, player, power);
      await expect(exactPost(thread, publish.id)).toContainText(publish.body);
      await expect(exactPost(thread, lock.id)).toHaveCount(0);
      await expect(thread.getByText("This discussion is closed to posting.")).toBeVisible();
      await expect(thread.getByRole("button", { name: "Review", exact: true })).toHaveCount(0);
      await playerPage.keyboard.press("Escape");
      const neighboringThread = await openModerationAuditThread(playerPage, player, counter);
      await expect(exactPost(neighboringThread, neighbor.id)).toHaveCount(0);
      await expect(neighboringThread.getByText("This discussion is closed to posting.")).toBeHidden();
    } finally {
      await reader.close();
    }
  });
}

test("Play Discussion hides staff moderation when the managed coach is missing a grant", async ({ page }) => {
  const limited = actor("coach", "limited-moderator", {
    managedCoach: true, permissions: ["tab:playbook", "feature:questions", "feature:comments"],
  });
  const requests = [];
  await page.route("**/api/moderation/**", (route) => {
    requests.push(route.request().url());
    return route.fulfill({ json: { ok: true, count: 1, posts: [] } });
  });
  await page.route(`**/api/threads/${power._id}*`, (route) => fulfillThread(route, [question]));
  const panel = await openModerationAuditThread(page, limited, power);
  await expect(panel.getByText(questionText)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Review", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Moderation queue" })).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("My Questions Outbox retries, reviews legacy messages and discards only the chosen record", async ({ page }, testInfo) => {
  const session = { actor: player };
  const original = { id: "audit-original", body: "Check the pulling guard landmark.", teamId };
  const legacy = { id: "audit-legacy", body: "Review this older question before sending." };
  const discard = { id: "audit-discard", body: "Remove this scratch question.", teamId };
  const jobs = [original, legacy, discard];
  const writes = [];
  const delivered = [];
  const holdRetry = Promise.withResolvers();
  await signedIn(page, session);
  await page.route("**/api/questions/mine?**", (route) => {
    const questions = session.actor === player ? delivered.map(({ id, body }) => myQuestion(id, body, "open")) : [];
    return route.fulfill({ json: { ok: true, questions, hasMore: false, summary: { open: questions.length, answered: 0, resolved: 0 } } });
  });
  await page.route(`**/api/threads/${power._id}*`, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return fulfillThread(route, delivered);
    const payload = request.postDataJSON();
    writes.push(payload);
    expect(request.headers()["x-bc-expected-actor"]).toBe(player.d1UserId);
    expect(request.headers()["x-bc-expected-team"]).toBe(teamId);
    expect(session.actor).toBe(player);
    if (writes.length === 1) {
      await holdRetry.promise;
      return route.fulfill({ status: 403, json: { ok: false, error: "This thread was locked." } });
    }
    const sent = post(payload.client_post_id, payload.body, { postType: "question" });
    delivered.push(sent);
    return route.fulfill({ json: { ok: true, post: sent } });
  });
  await openShell(page, player);
  await page.evaluate(async ({ jobs, owner, playId }) => {
    await discussionOutbox.list();
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(workspaceScope.databaseName("bcoffense-discussion-outbox"));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("jobs", "readwrite");
        const store = tx.objectStore("jobs");
        for (const [index, job] of jobs.entries()) {
          const date = new Date(Date.UTC(2026, 11, 10, 12 - index)).toISOString();
          store.put({ ...job, owner, playId, playSig: "Trips Audit Power", postType: "question", state: "failed",
            editable: true, attempts: 1, lastError: "Previous send failed.", updatedAt: date, createdAt: date });
        }
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }, { jobs, owner: player.d1UserId, playId: power._id });

  const records = () => page.evaluate(async () => (await discussionOutbox.list()).map(({ id, teamId, body, state }) => ({ id, teamId, body, state })));
  session.actor = teammate;
  await openShell(page, teammate);
  await page.locator("#playerPortalBtn").click();
  await expect(myQuestions(page).getByText("You have no questions yet.")).toBeVisible();
  await expect(myQuestions(page).getByRole("region", { name: "Outbox" })).toBeHidden();
  expect(await records()).toEqual([]);
  expect(writes).toEqual([]);

  session.actor = player;
  await openShell(page, player);
  await page.locator("#playerPortalBtn").click();
  const outbox = myQuestions(page).getByRole("region", { name: "Outbox" });
  const row = (job) => outbox.locator(`[data-outgoing-id="${job.id}"]`);
  const control = (job, name) => row(job).getByRole("button", { name, exact: true });
  await expect(row(legacy)).toContainText("Review before sending");
  await expect(outbox.locator("[data-outgoing-id]")).toHaveCount(3);
  const before = await records();

  const edit = control(original, "Edit");
  await edit.press("Enter");
  const text = row(original).getByRole("textbox", { name: "Edit message" });
  await expect(text).toHaveValue(original.body);
  await text.fill("This unsaved edit should be canceled.");
  await control(original, "Cancel").press("Enter");
  await expect(edit).toBeFocused();
  expect(await records()).toEqual(before);

  const review = control(legacy, "Review & send");
  const reviewPrompt = page.getByRole("dialog", { name: "Review saved message", exact: true });
  await review.press("Enter");
  await expect(reviewPrompt.getByText(legacy.body, { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("legacy-outbox-review.png"), animations: "disabled", scale: "css" });
  await reviewPrompt.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(review).toBeFocused();
  expect(await records()).toEqual(before);
  expect(writes).toEqual([]);

  const remove = control(discard, "Discard");
  const discardPrompt = page.getByRole("dialog", { name: "Confirm", exact: true }).filter({ hasText: "Discard this saved message" });
  await remove.press("Enter");
  await discardPrompt.getByRole("button", { name: "Keep message", exact: true }).press("Enter");
  await expect(remove).toBeFocused();
  expect(await records()).toEqual(before);
  await remove.press("Enter");
  await discardPrompt.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await expect(row(discard)).toHaveCount(0);
  expect(await records()).toEqual(before.filter(({ id }) => id !== discard.id));
  const retry = control(original, "Retry");
  await expect(retry).toBeFocused();

  try {
    await retry.press("Enter");
    await expect(row(original)).toContainText("Sending…");
    await expect(outbox).toBeFocused();
    await expect.poll(() => writes.length).toBe(1);
  } finally {
    holdRetry.resolve();
  }
  await expect(row(original)).toContainText("This thread was locked.");
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  const recent = outbox.getByText("Recently sent (1)", { exact: true });
  await expect(recent).toBeFocused();
  await expect(recent).toBeVisible();
  expect(writes[0]).toEqual(writes[1]);
  expect(writes[1]).toMatchObject({ client_post_id: original.id, body: original.body, post_type: "question", parent_post_id: null });

  await review.press("Enter");
  await reviewPrompt.getByRole("button", { name: "Send to current team", exact: true }).press("Enter");
  const receipts = outbox.getByText("Recently sent (2)", { exact: true });
  await expect(receipts).toBeFocused();
  await receipts.press("Enter");
  await expect(row(original).getByText("Sent", { exact: true })).toBeVisible();
  await expect(row(legacy).getByText("Sent", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("outbox-sent-receipts.png"), animations: "disabled", scale: "css" });
  expect(writes).toHaveLength(3);
  expect(writes[2]).toMatchObject({ client_post_id: legacy.id, body: legacy.body, post_type: "question" });
  expect(delivered.map(({ id }) => id)).toEqual([original.id, legacy.id]);
  expect(await records()).toEqual(expect.arrayContaining([
    { id: original.id, teamId, body: "", state: "sent" },
    { id: legacy.id, teamId, body: "", state: "sent" },
  ]));

  session.actor = teammate;
  await openShell(page, teammate);
  await page.locator("#playerPortalBtn").click();
  await expect(myQuestions(page).getByRole("region", { name: "Outbox" })).toBeHidden();
  expect(await records()).toEqual([]);
  expect(writes).toHaveLength(3);
});
