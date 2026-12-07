const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

const RELEASED_PLAYS = [
  { mediaId: "stream-buck-sweep", formation: "Trips", play: "Buck Sweep", type: "Run" },
  { mediaId: "stream-verts", formation: "Doubles", play: "Four Verts", type: "Pass" },
  { mediaId: "stream-counter", formation: "Trips", play: "Counter", type: "Run" },
  { mediaId: "stream-bubble", formation: "Doubles", play: "Bubble", type: "Screen" },
  { mediaId: "stream-glance", formation: "Trips", play: "Glance", type: "RPO" },
];
const PRACTICE = { id: "friday-practice", label: "Friday Walkthrough", date: "2026-12-11", playCount: 2 };
const SEASON = "team-stream-fixture-season";
const SESSION_USER = { coach: "stream-coach-user", player: "stream-player-user" };
const RELEASED_CARDS = RELEASED_PLAYS.map((play, index) => ({
  id: play.mediaId,
  label: `${play.formation} ${play.play}`,
  type: play.type,
  available: true,
  diagramVersion: index === 0 ? "stream-diagram-v1" : "",
}));

test.use({ serviceWorkers: "block" });

test("publishes on Bulletin Board and returns from study to the active post", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  let role = "coach";
  let post = null;
  let newerPost = null;
  let releasePublish;
  const publishGate = new Promise((resolve) => { releasePublish = resolve; });
  const writeBodies = [];
  const receiptRequests = [];
  const detailRequests = [];
  const presentationRequests = [];
  const cards = RELEASED_CARDS;

  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: SESSION_USER[role] },
  } }));
  await page.route(/\/images\/file(?:\?|$)/, (route) => route.fulfill({
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/aEqsAAAAASUVORK5CYII=", "base64"),
  }));
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      writeBodies.push(body);
      await publishGate;
      post = {
        id: body.id, body: body.body, authorName: "Fixture coach", createdAt: 1796563200,
        plays: body.playIds.map((id) => cards.find((card) => card.id === id)),
        mentions: body.mentions.map((mention) => ({ ...mention, label: PRACTICE.label, available: true })),
      };
      return route.fulfill({ status: 503, json: { ok: false, error: "Fixture response lost after save" } });
    }
    expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER[role]);
    expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
    if (params.has("catalog")) {
      const query = String(params.get("q") || "").toLowerCase();
      return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: "a".repeat(64),
        plays: cards.filter(({ label }) => label.toLowerCase().includes(query)),
        practices: PRACTICE.label.toLowerCase().includes(query) ? [PRACTICE] : [],
      } });
    }
    if (params.has("presentation")) {
      presentationRequests.push({ post: params.get("post"), play: params.get("play"), practice: params.get("practice") });
      const practice = params.get("practice");
      return route.fulfill({ json: { ok: true,
        title: practice ? PRACTICE.label : "Bulletin Board plays",
        plays: practice ? RELEASED_PLAYS.slice(3) : RELEASED_PLAYS,
        startIndex: Math.max(0, RELEASED_PLAYS.findIndex((play) => play.mediaId === params.get("play"))),
      } });
    }
    if (params.has("post")) {
      const id = params.get("post");
      (role === "coach" ? receiptRequests : detailRequests).push(id);
      const selected = [post, newerPost].find((item) => item?.id === id);
      return selected
        ? route.fulfill({ json: { ok: true, seasonId: SEASON, post: selected, canPublish: role === "coach" } })
        : route.fulfill({ status: 404, json: { ok: false, error: "Fixture post unavailable" } });
    }
    return route.fulfill({ json: { ok: true, seasonId: SEASON, posts: [newerPost, post].filter(Boolean), nextCursor: null, canPublish: role === "coach" } });
  });

  const activeTab = page.locator("body");
  const board = page.locator("#bulletinboard");
  const feed = board.getByRole("region", { name: "Team posts" });
  const detail = board.getByRole("region", { name: "Team post", exact: true });
  const home = page.locator("#teamStreamHome");
  const openFromHome = home.getByRole("button", { name: "Open Bulletin Board", exact: true });
  const noBoardDialog = page.getByRole("dialog", { name: /^(Bulletin Board|Team Stream)$/ });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  await openFromHome.click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(board.getByRole("heading", { name: "Bulletin Board" })).toBeVisible();
  await expect(noBoardDialog).toHaveCount(0);
  await board.getByRole("button", { name: "New team post" }).click();
  const composer = page.getByRole("dialog", { name: "New team post" });
  const message = composer.getByRole("textbox", { name: "Message" });
  await message.fill("Review these five before @Friday");
  await composer.locator("#teamStreamComposerMentions").getByRole("button", { name: /Friday Walkthrough/ }).click();
  await expect(message).toHaveValue(/@Friday Walkthrough/);
  for (const card of cards) {
    await composer.locator("#teamStreamComposerCatalog").getByRole("button", { name: new RegExp(card.label) }).click();
  }
  await expect(composer.locator("#teamStreamComposerSelected li")).toHaveCount(5);
  try {
    await composer.locator("#teamStreamComposerPublish").click();
    await expect.poll(() => writeBodies.length).toBe(1);
    await expect(composer).toBeHidden();
    const pending = feed.locator(`[data-team-stream-post="${writeBodies[0].id}"][data-team-stream-pending="true"]`);
    await expect(pending.getByRole("status")).toHaveText("Posting…");
  } finally {
    releasePublish();
  }
  await expect.poll(() => post?.id).toBeTruthy();
  const postSelector = `[data-team-stream-post="${post.id}"]`;
  const streamPost = feed.locator(postSelector);
  await expect(streamPost).toHaveCount(1);
  await expect(feed.locator(`${postSelector}[data-team-stream-pending]`)).toHaveCount(0);
  await expect(streamPost).toContainText("Review these five before");
  expect(receiptRequests).toEqual([post.id]);
  expect(writeBodies).toHaveLength(1);
  expect(writeBodies[0]).toMatchObject({ expectedActor: SESSION_USER.coach, expectedTeamId: "team-e2e", seasonId: SEASON,
    playIds: RELEASED_PLAYS.map((play) => play.mediaId),
    mentions: [expect.objectContaining({ kind: "practice", id: PRACTICE.id })],
  });

  role = "player";
  await page.context().clearCookies();
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const isPhone = page.viewportSize().width < 600;
  const tab = isPhone
    ? page.locator("#mobilePrimaryNav").getByRole("button", { name: "Bulletin Board", exact: true })
    : page.locator("#tab-bulletinboard");
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(board).toBeVisible();
  await expect(tab).toHaveAttribute(isPhone ? "aria-current" : "aria-selected", isPhone ? "page" : "true");
  await expect(board.getByRole("button", { name: "New team post" })).toHaveCount(0);
  await expect(noBoardDialog).toHaveCount(0);
  await expect(streamPost).toContainText("Review these five before");
  const releasedDiagram = streamPost.locator("img").first();
  await expect(releasedDiagram).toBeVisible();
  await expect.poll(() => releasedDiagram.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  const counter = streamPost.getByRole("button", { name: /Trips Counter/ });
  await expect(counter.getByText("Run", { exact: true })).toBeVisible();
  await expect(counter.locator("img")).toHaveCount(0);
  await counter.click();
  const presenter = page.locator("#playPresentationOverlay");
  await expect(presenter.locator("#playPresentationTitle")).toContainText("Counter");
  await presenter.locator("#playPresentationNext").click();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("Bubble");
  await presenter.locator("#playPresentationClose").click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(streamPost).toBeVisible();
  await expect(counter).toBeFocused();

  await goToTab(page, "dashboard");
  const preview = home.locator(postSelector);
  await expect(preview).toContainText("Review these five before");
  await preview.getByRole("button", { name: "Read post", exact: true }).click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(feed).toBeHidden();
  const exactPost = detail.locator(postSelector);
  await expect(exactPost).toBeVisible();
  await expect.poll(() => detailRequests).toEqual([post.id]);
  const practiceLink = exactPost.getByRole("button", { name: "@Friday Walkthrough" });
  await practiceLink.click();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("Bubble");
  await presenter.locator("#playPresentationClose").click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(exactPost).toBeVisible();
  await expect(feed).toBeHidden();
  await expect(practiceLink).toBeFocused();
  await expect(noBoardDialog).toHaveCount(0);
  expect(presentationRequests).toEqual([
    { post: post.id, play: "stream-counter", practice: null },
    { post: post.id, play: null, practice: PRACTICE.id },
  ]);

  await detail.getByRole("button", { name: "Back to Bulletin Board", exact: true }).click();
  await expect(streamPost).toBeVisible();
  newerPost = {
    id: "d3708f8a-1ece-438e-af3e-7d010e9f0cb8", body: "Bring your playbooks to walkthrough.",
    authorName: "Fixture coach", createdAt: post.createdAt + 60, plays: [], mentions: [],
  };
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const newest = board.locator(`[data-team-stream-post="${newerPost.id}"]`);
  await expect(newest).toBeVisible();
  await expect(streamPost).toBeVisible();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");

  await goToTab(page, "dashboard");
  await expect(home.getByText(newerPost.body)).toBeVisible();
  await openFromHome.click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(newest).toBeVisible();
});

const POST_COPY = "Check these five plays before tomorrow.";
const QUESTION_COPY = "Where should I aim on @Trips Counter";
const ANSWER_COPY = "Aim for the outside hip of the puller.";
const HELD_COPY = "Can staff review this question first?";
const LEGACY_QUESTION = { id: "older-play-question", postId: "older-play-question", postType: "question",
  playId: "11::Trips::Buck Sweep", playLabel: "Trips Buck Sweep", playSignature: "Trips Buck Sweep", state: "open",
  body: "Where should I line up on Buck Sweep?", authorName: "Fixture player", createdAt: 1796563100 };

function boardFeedbackFixture() {
  const messages = [];
  const likes = new Set();
  const writes = [];
  const notifications = { coach: [], player: [] };
  const released = { react: Promise.withResolvers(), question: Promise.withResolvers(), exactAnswer: Promise.withResolvers() };
  const detailRequests = [];
  let post = null;
  let asked = false;

  function feedback(role) {
    return { liked: likes.has(role), likeCount: likes.size,
      questionCount: messages.filter((item) => item.kind === "question" && item.moderationStatus === "approved").length };
  }

  function messageFor(item, role) {
    return { ...item, isMine: item.authorRole === role,
      hasAnswers: messages.some((message) => message.parentId === item.id && message.moderationStatus === "approved") };
  }

  function notify(role, type, title, message = null) {
    notifications[role].push({ id: `board-${type}-${notifications[role].length}`, type, title,
      deepLink: `bulletin:${post.id}${message ? `?message=${message.id}` : ""}`,
      createdAt: post.createdAt + notifications[role].length + 1, read: false });
  }

  async function write(route, role) {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ expectedActor: SESSION_USER[role], expectedTeamId: "team-e2e", seasonId: SEASON });
    writes.push(body);
    const action = body.action || "publish";
    if (action === "publish") {
      expect(role).toBe("coach");
      expect(body).toMatchObject({ body: POST_COPY, notifyTeam: true, playIds: RELEASED_CARDS.map((play) => play.id) });
      post = { id: body.id, body: body.body, authorName: "Fixture coach", createdAt: 1796563200,
        plays: body.playIds.map((id) => RELEASED_CARDS.find((play) => play.id === id)), mentions: [] };
      notify("player", "team_announcement", "New Bulletin Board post");
      return route.fulfill({ status: 201, json: { ok: true, post: { ...post, feedback: feedback(role) } } });
    }

    expect(body.postId).toBe(post.id);
    if (action === "react") {
      await released.react.promise;
      if (body.liked) likes.add(role);
      else likes.delete(role);
      return route.fulfill({ json: { ok: true, feedback: feedback(role) } });
    }

    if (action === "moderate") {
      expect(role).toBe("coach");
      const item = messages.find((message) => message.id === body.id);
      expect(item?.moderationStatus).toBe("pending_review");
      expect(body.decision).toBe("approve");
      item.moderationStatus = "approved";
      notify("coach", "player_question", "New Bulletin Board question", item);
      return route.fulfill({ json: { ok: true, message: messageFor(item, role), feedback: feedback(role) } });
    }
    expect(action === "question" ? role === "player" : action === "answer" && role === "coach").toBe(true);
    const copy = body.body.trim();
    if (copy === QUESTION_COPY && !asked) {
      asked = true;
      await released.question.promise;
      return route.fulfill({ status: 503, json: { ok: false, error: "Fixture question did not reach the server." } });
    }
    const isHeld = copy === HELD_COPY;
    const item = { id: body.id, postId: post.id, parentId: body.parentId || null,
      kind: action, body: copy, authorName: `Fixture ${role}`, authorRole: role,
      createdAt: post.createdAt + messages.length + 1, moderationStatus: isHeld ? "pending_review" : "approved",
      playId: body.playId || null, playLabel: RELEASED_CARDS.find((play) => play.id === body.playId)?.label || null };
    messages.push(item);
    if (!isHeld) {
      notify(action === "question" ? "coach" : "player", action === "question" ? "player_question" : "coach_reply",
        action === "question" ? "New Bulletin Board question" : "A coach answered your Bulletin Board question", item);
    }
    return route.fulfill({ status: 201, json: { ok: true, message: messageFor(item, role), feedback: feedback(role),
      moderation: { outcome: item.moderationStatus, displayWarning: isHeld } } });
  }

  async function install(page, role) {
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: SESSION_USER[role] },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "POST") return write(route, role);
      const params = new URL(request.url()).searchParams;
      const canPublish = role === "coach";
      expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER[role]);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      if (params.has("catalog")) {
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: "a".repeat(64), plays: RELEASED_CARDS, practices: [] } });
      }
      const card = post ? { ...post, feedback: feedback(role) } : null;
      if (!params.has("post")) return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish,
        posts: card ? [card] : [], nextCursor: null } });

      const targetMessage = params.get("message");
      detailRequests.push({ role, post: params.get("post"), targetMessage });
      const available = messages.filter((item) => canPublish || item.authorRole === role || item.moderationStatus === "approved");
      const exact = available.find((item) => item.id === targetMessage);
      if (card?.id !== params.get("post") || (targetMessage && !exact)) {
        return route.fulfill({ status: 404, json: { ok: false, error: "Fixture message unavailable" } });
      }
      if (role === "player" && exact?.kind === "answer") await released.exactAnswer.promise;
      const thread = params.get("thread") === "1" ? { messages: available.map((item) => messageFor(item, role)),
        nextCursor: null, canAsk: !canPublish, canReply: canPublish, canModerate: canPublish } : undefined;
      return route.fulfill({ json: { ok: true, seasonId: SEASON, post: card, canPublish, thread } });
    });
    await page.route(/\/api\/questions(?:\/mine)?(?:\?|$)/, (route) => {
      const state = new URL(route.request().url()).searchParams.get("state");
      const questions = messages.filter((item) => item.kind === "question" && (role === "player" || item.moderationStatus === "approved"))
        .map((item) => {
          const answer = messages.find((message) => message.parentId === item.id && message.moderationStatus === "approved");
          return { ...item, source: "bulletin", bulletinPostId: item.postId, postId: item.id, postType: "question",
            playSignature: item.playLabel,
            state: answer ? "answered" : "open", coachReply: answer?.body, coachName: answer?.authorName,
            coachReplyId: answer?.id, latestReply: answer };
        });
      questions.push(LEGACY_QUESTION);
      const open = questions.filter((item) => item.state === "open" && item.moderationStatus !== "pending_review").length;
      return route.fulfill({ json: { ok: true, summary: { open, needsResponse: open, unreviewedComments: 0 },
        questions: state === "needs_response" ? questions.filter((item) => item.state === "open") : questions, hasMore: false } });
    });
    await page.route(/\/api\/moderation\/queue(?:\?|$)/, (route) => {
      const params = new URL(route.request().url()).searchParams;
      const posts = role === "coach" ? messages.filter((item) => item.moderationStatus === "pending_review")
        .map((item) => ({ ...item, id: `bulletin:${item.id}`, bulletinPostId: item.postId, bulletinMessageId: item.id,
          postType: "question", reviewPending: true })) : [];
      return route.fulfill({ json: { ok: true, count: posts.length, nextCursor: null, posts: params.has("summary") ? undefined : posts } });
    });
    await page.route(/\/api\/notifications(?:\/|\?|$)/, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const items = notifications[role];
      if (request.method() === "PATCH") {
        const item = items.find((notification) => path === `/api/notifications/${notification.id}`);
        expect(item).toBeTruthy();
        if (item.type === "coach_reply") {
          const target = new URLSearchParams(item.deepLink.split("?")[1]).get("message");
          const focused = await page.evaluate(() => document.activeElement?.dataset.teamStreamMessage);
          expect(focused).toBe(target);
        }
        item.read = true;
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { ok: true, notifications: [...items].reverse(), hasMore: false,
        unread: items.filter((item) => !item.read).length } });
    });
  }

  return { install, writes, detailRequests, released, notifications };
}

test("shares Bulletin Board feedback across player and coach accounts and opens the exact answer alert", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(90_000);
  const { released, notifications, writes, detailRequests, install } = boardFeedbackFixture();
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const coachBoard = coach.locator("#bulletinboard");
  const playerBoard = player.locator("#bulletinboard");
  const coachNotifications = coach.getByRole("dialog", { name: "Notifications", exact: true });
  const coachBell = coach.locator("#notifBellBtn");
  const detail = (board) => board.getByRole("region", { name: "Team post", exact: true });
  const message = (board, id) => board.locator(`[data-team-stream-message="${id}"]`);
  const thread = playerBoard.locator("[data-team-stream-thread]");
  const ask = thread.getByRole("button", { name: "Ask question", exact: true });
  const questionInput = thread.getByRole("textbox", { name: "Your question" });
  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await coachBoard.getByRole("button", { name: "New team post" }).click();
    const composer = coach.getByRole("dialog", { name: "New team post" });
    await composer.getByRole("textbox", { name: "Message" }).fill(POST_COPY);
    for (const play of RELEASED_CARDS) {
      await composer.locator("#teamStreamComposerCatalog").getByRole("button", { name: new RegExp(play.label) }).click();
    }
    const notifyTeam = composer.getByRole("checkbox", { name: "Notify team" });
    await expect(notifyTeam).not.toBeChecked();
    await notifyTeam.check();
    await composer.getByRole("button", { name: "Post to Bulletin Board" }).click();
    await expect(composer).toBeHidden();
    await expect.poll(() => notifications.player.length).toBe(1);
    const postId = writes[0].id;

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    const playerBell = player.locator("#notifBellBtn");
    await playerBell.click();
    const announcement = notifications.player[0];
    await player.locator(`#notif-${announcement.id}`).click();
    const exactPost = detail(playerBoard).locator(`[data-team-stream-post="${postId}"]`);
    await expect(exactPost.getByText(POST_COPY)).toBeVisible();
    await expect(exactPost.getByRole("button", { name: /Study 5 plays/ })).toBeVisible();
    await expect.poll(() => announcement.read).toBe(true);

    const like = exactPost.locator("[data-action=toggleTeamStreamLike]");
    await expect(like).toHaveAttribute("aria-pressed", "false");
    await like.click();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => writes.some((item) => item.action === "react" && item.liked)).toBe(true);
    released.react.resolve();

    if (!(await thread.isVisible())) await exactPost.getByRole("button", { name: "Open thread" }).click();
    await expect(thread).toBeVisible();
    await questionInput.fill("Where should I aim on @Counter");
    await thread.getByRole("button", { name: "Trips Counter", exact: true }).click();
    await expect(thread.getByRole("combobox", { name: /^Related play/ })).toHaveValue(RELEASED_CARDS[2].id);
    await ask.click();
    await expect.poll(() => writes.filter((item) => item.action === "question").length).toBe(1);
    const askedQuestion = writes.find((item) => item.action === "question");
    const askedRow = message(playerBoard, askedQuestion.id);
    await expect(askedRow).toBeVisible();
    await expect(askedRow).toContainText(QUESTION_COPY);
    expect(askedQuestion.playId).toBe(RELEASED_CARDS[2].id);
    expect(notifications.coach).toHaveLength(0);
    await expect(player.locator("body")).toHaveAttribute("data-active-tab", "bulletinboard");
    released.question.resolve();
    await askedRow.locator("[data-action=retryTeamStreamMessage]").click();
    await expect.poll(() => notifications.coach.length).toBe(1);
    expect(writes.filter((item) => item.action === "question").map((item) => item.id)).toEqual([askedQuestion.id, askedQuestion.id]);
    await expect(askedRow).toHaveCount(1);

    await coach.bringToFront();
    await coachBell.click();
    await coachNotifications.getByRole("button", { name: "Player Inbox", exact: true }).click();
    const inbox = coach.getByRole("dialog", { name: "Player Inbox" });
    const inboxQuestion = inbox.locator(`[data-q-id="${askedQuestion.id}"]`);
    await expect(inboxQuestion).toContainText(QUESTION_COPY);
    await expect(inbox.getByText(LEGACY_QUESTION.body)).toBeVisible();
    await inboxQuestion.getByRole("button", { name: "Open thread" }).click();
    await expect(inbox).toBeHidden();
    const coachQuestion = message(coachBoard, askedQuestion.id);
    await expect(coachQuestion).toBeFocused();
    await expect(coachQuestion).toContainText(RELEASED_CARDS[2].label);
    await expect(detail(coachBoard).locator("[data-team-stream-likes]")).toHaveText("· 1");
    await coachQuestion.getByRole("button", { name: "Answer", exact: true }).click();
    const coachThread = coachBoard.locator("[data-team-stream-thread]");
    await coachThread.getByRole("textbox", { name: "Your answer" }).fill(ANSWER_COPY);
    await coachThread.getByRole("button", { name: "Send answer", exact: true }).click();
    await expect.poll(() => notifications.player.length).toBe(2);
    const answer = writes.find((item) => item.action === "answer");
    expect(answer).toMatchObject({ body: ANSWER_COPY, parentId: askedQuestion.id });
    await expect(message(coachBoard, answer.id)).toContainText(ANSWER_COPY);

    const answerAlert = notifications.player[1];
    await player.bringToFront();
    await playerBell.click();
    await player.locator(`#notif-${answerAlert.id}`).click();
    await expect.poll(() => detailRequests.some((read) => read.role === "player" && read.post === postId &&
      read.targetMessage === answer.id)).toBe(true);
    expect(answerAlert.read).toBe(false);
    released.exactAnswer.resolve();
    const exactAnswer = message(playerBoard, answer.id);
    await expect(exactAnswer).toBeFocused();
    await expect(exactAnswer).toContainText(ANSWER_COPY);
    await expect.poll(() => answerAlert.read).toBe(true);

    await player.locator("#playerPortalBtn").click();
    const myQuestions = player.getByRole("dialog", { name: "My Questions" });
    const myQuestion = myQuestions.getByRole("listitem").filter({ hasText: QUESTION_COPY });
    await expect(myQuestion).toContainText(ANSWER_COPY);
    await expect(myQuestions.getByText(LEGACY_QUESTION.body)).toBeVisible();
    await myQuestion.getByRole("button", { name: "View thread" }).click();
    await expect(myQuestions).toBeHidden();
    await expect(exactAnswer).toBeVisible();

    await questionInput.fill(HELD_COPY);
    await ask.click();
    await expect.poll(() => writes.some((item) => item.body === HELD_COPY)).toBe(true);
    const held = writes.find((item) => item.body === HELD_COPY);
    await expect(message(playerBoard, held.id)).toContainText("Awaiting staff review");
    expect(notifications.coach).toHaveLength(1);
    await coach.bringToFront();
    await coachBell.click();
    await coachNotifications.getByRole("button", { name: "Moderation queue", exact: true }).click();
    const queue = coach.getByRole("dialog", { name: "Moderation queue" });
    await expect(queue.getByText(HELD_COPY)).toBeVisible();
    await queue.getByRole("button", { name: "Review on Bulletin Board" }).click();
    await expect(queue).toBeHidden();
    await expect(coachNotifications).toBeHidden();
    const staffReview = message(coachBoard, held.id);
    await expect(staffReview).toBeFocused();
    await staffReview.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(staffReview.getByRole("button", { name: "Answer", exact: true })).toBeVisible();
    await player.bringToFront();
    await player.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(message(playerBoard, held.id)).not.toContainText("Awaiting staff review");
    await assertNoHorizontalOverflow(player);
  } finally {
    for (const gate of Object.values(released)) gate.resolve();
    await playerContext.close();
  }
});
