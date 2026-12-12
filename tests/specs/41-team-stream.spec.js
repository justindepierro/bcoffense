const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");
const { routeTutorialMedia } = require("./play-media-fixtures");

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

function postOptions(post) {
  return post.getByRole("button", { name: "Post options", exact: true });
}

async function choosePostOption(page, post, name) {
  await postOptions(post).click();
  await page.getByRole("menu", { name: "Post options", exact: true })
    .getByRole("menuitem", { name, exact: true }).click();
}

async function openBoardComposer(board, item = "New team post") {
  const page = board.page();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("menu", { name: "Create", exact: true })
    .getByRole("menuitem", { name: item, exact: true }).click();
}

test("publishes on Bulletin Board and returns from study to the active post", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  let role = "coach";
  let post = null;
  let newerPost = null;
  let extraPosts = [];
  let releasePublish;
  const publishGate = new Promise((resolve) => { releasePublish = resolve; });
  const writeBodies = [];
  const receiptRequests = [];
  const detailRequests = [];
  const presentationRequests = [];
  const cards = RELEASED_CARDS.map((card, index) => index === 1 ? { ...card, diagramVersion: "broken-diagram-v1" } : card);

  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: SESSION_USER[role] },
  } }));
  await page.route(/\/images\/file(?:\?|$)/, (route) => {
    const { searchParams } = new URL(route.request().url());
    if (searchParams.get("sig") === cards[1].id) return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: "image/png",
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/aEqsAAAAASUVORK5CYII=", "base64"),
    });
  });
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
    return route.fulfill({ json: { ok: true, seasonId: SEASON, posts: [...[newerPost, post].filter(Boolean), ...extraPosts], nextCursor: null, canPublish: role === "coach" } });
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
  await openBoardComposer(board);
  const composer = page.getByRole("dialog", { name: "New team post" });
  const message = composer.getByRole("textbox", { name: "Message" });
  const publish = composer.locator("#teamStreamComposerPublish");
  const confirmation = page.locator(".toast-success").filter({ hasText: "✓ Posted to Bulletin Board" });
  if (page.viewportSize().width < 600) {
    await message.fill("First line");
    await message.evaluate((field) => {
      field.setSelectionRange(field.value.length, field.value.length);
      document.getElementById("teamStreamComposerBody").scrollTop = 120;
      const viewport = window.visualViewport;
      Object.defineProperties(viewport, {
        offsetTop: { configurable: true, value: 145 },
        height: { configurable: true, value: 308 },
      });
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
    });
    await expect.poll(() => page.evaluate(() => {
      const overlay = document.getElementById("teamStreamComposerOverlay").getBoundingClientRect();
      const body = document.getElementById("teamStreamComposerBody").getBoundingClientRect();
      const field = document.getElementById("teamStreamComposerText").getBoundingClientRect();
      const button = document.getElementById("teamStreamComposerPublish").getBoundingClientRect();
      return Math.abs(overlay.top - 145) <= 1 && Math.abs(overlay.bottom - 453) <= 1 &&
        field.top >= body.top && field.bottom <= body.bottom && button.bottom <= 453;
    })).toBe(true);
    await expect(message).toBeFocused();
    await message.press("Enter");
    await expect(message).toHaveValue("First line\n");
    const search = composer.getByRole("searchbox", { name: "Add plays" });
    await page.evaluate(() => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, "offsetTop", { configurable: true, value: 310 });
      // Safari can already pan the reported element rects with the keyboard.
      document.getElementById("teamStreamComposerOverlay").style.translate = "0 -310px";
      viewport.dispatchEvent(new Event("scroll"));
    });
    await search.focus();
    // Model a late scroll adjustment from the keyboard after focus settles.
    await search.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      document.getElementById("teamStreamComposerBody").scrollTop = 0;
      resolve();
    }))));
    await expect.poll(() => search.evaluate((field) => {
      const overlay = document.getElementById("teamStreamComposerOverlay").getBoundingClientRect();
      const box = field.getBoundingClientRect();
      const body = document.getElementById("teamStreamComposerBody").getBoundingClientRect();
      return Math.abs(overlay.top) <= 1 && box.top >= body.top && box.bottom <= body.bottom;
    })).toBe(true);
    await page.evaluate(() => {
      document.getElementById("teamStreamComposerOverlay").style.removeProperty("translate");
      Reflect.deleteProperty(window.visualViewport, "offsetTop");
      Reflect.deleteProperty(window.visualViewport, "height");
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    await expect.poll(() => page.locator("#teamStreamComposerOverlay").evaluate((element) => element.getBoundingClientRect().top)).toBe(0);
  }
  await message.fill("Review these five before @Friday");
  await composer.locator("#teamStreamComposerMentions").getByRole("button", { name: /Friday Walkthrough/ }).click();
  await expect(message).toHaveValue(/@Friday Walkthrough/);
  for (const card of cards) {
    await composer.locator("#teamStreamComposerCatalog").getByRole("button", { name: new RegExp(card.label) }).click();
  }
  await expect(composer.locator("#teamStreamComposerSelected li")).toHaveCount(5);
  try {
    await expect(publish).toBeEnabled();
    await message.evaluate((field) => {
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    expect(writeBodies).toHaveLength(0);
    await expect(composer).toBeVisible();
    await message.press("Control+Enter");
    await expect.poll(() => writeBodies.length).toBe(1);
    await expect(composer).toBeHidden();
    const pending = feed.locator(`[data-team-stream-post="${writeBodies[0].id}"][data-team-stream-pending="true"]`);
    await expect(pending.getByRole("status")).toHaveText("Posting…");
    await expect(confirmation).toHaveCount(0);
  } finally {
    releasePublish();
  }
  await expect.poll(() => post?.id).toBeTruthy();
  const postSelector = `[data-team-stream-post="${post.id}"]`;
  const streamPost = feed.locator(postSelector);
  await expect(confirmation).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
  await expect(noBoardDialog).toHaveCount(0);
  await expect(streamPost).toContainText("Review these five before");
  const releasedDiagram = streamPost.locator("img").first();
  await expect(releasedDiagram).toBeVisible();
  await expect.poll(() => releasedDiagram.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  const diagramUrl = new URL(await releasedDiagram.getAttribute("src"), page.url());
  expect(diagramUrl.searchParams.get("preview")).toBe("1");
  expect(diagramUrl.searchParams.get("expectedVersion")).toBe(cards[0].diagramVersion);
  await expect(streamPost.locator('[data-team-stream-play-type="run"]').first().locator("[data-team-stream-diagram]"))
    .toHaveAttribute("data-team-stream-diagram", "ready");
  const failedThumbnail = streamPost.locator('[data-team-stream-play-type="pass"] [data-team-stream-diagram]');
  await expect(failedThumbnail).toHaveAttribute("data-team-stream-diagram", "fallback");
  await expect(failedThumbnail.locator("img")).toBeHidden();
  await expect(failedThumbnail.locator("svg")).toBeVisible();
  const counter = streamPost.getByRole("button", { name: /Trips Counter/ });
  await expect(counter.getByText("Run", { exact: true })).toBeVisible();
  await expect(counter.locator("img")).toHaveCount(0);
  const counterPreview = counter.locator('[data-team-stream-diagram="fallback"]');
  await expect(counterPreview.locator("svg")).toBeVisible();
  const tileBox = await counter.boundingBox();
  const previewBox = await counterPreview.boundingBox();
  const nameBox = await counter.locator(".team-stream-play-name").boundingBox();
  expect(tileBox.height).toBeGreaterThanOrEqual(44);
  expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(nameBox.x);
  for (const kind of ["screen", "rpo"]) {
    await expect(streamPost.locator(`[data-team-stream-play-type="${kind}"] [data-team-stream-diagram="fallback"] svg`)).toBeVisible();
  }
  const presenter = page.locator("#playPresentationOverlay");
  await presenter.evaluate((overlay) => {
    overlay.requestFullscreen = () => {
      overlay.dataset.testNativeFullscreenRequested = "true";
      return Promise.resolve();
    };
  });
  await counter.click();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("Counter");
  await expect(presenter).not.toHaveAttribute("data-test-native-fullscreen-requested", "true");
  await presenter.locator("#playPresentationNext").click();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("Bubble");
  await page.keyboard.press("Escape");
  await expect(presenter).toBeHidden();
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
  await presenter.getByRole("button", { name: "Back to Bulletin Board", exact: true }).click();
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
    authorName: "Fixture coach", createdAt: post.createdAt + 60, mentions: [],
    plays: ["Quick", "Play Action", "Run Option", "Movement", "Drop", "Tricks", "Custom"].map((type, index) => ({
      id: `other-play-${index}`, label: `Walkthrough play ${index + 1}`, type, available: true,
    })),
  };
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const newest = board.locator(`[data-team-stream-post="${newerPost.id}"]`);
  await expect(newest).toBeVisible();
  const placeholders = newest.locator("[data-team-stream-play-type]");
  expect(await placeholders.evaluateAll((tiles) => tiles.map((tile) => tile.dataset.teamStreamPlayType)))
    .toEqual(["quick", "play-action", "run-option", "movement", "drop", "tricks", "default"]);
  const sketches = await placeholders.locator("[data-team-stream-diagram='fallback'] svg g").evaluateAll((icons) =>
    icons.map((icon) => icon.innerHTML));
  expect(new Set(sketches).size).toBe(7);
  await expect(streamPost).toBeVisible();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");

  await goToTab(page, "dashboard");
  await expect(home.getByText(newerPost.body)).toBeVisible();
  await openFromHome.click();
  await expect(activeTab).toHaveAttribute("data-active-tab", "bulletinboard");
  await expect(newest).toBeVisible();

  if (await activeTab.evaluate((body) => !body.classList.contains("is-mobile-screen"))) {
    extraPosts = Array.from({ length: 16 }, (_, index) => ({
      ...post, id: `8f637e10-2f70-4f24-a3db-${String(index).padStart(12, "0")}`,
      body: "Please review these practice details before tomorrow. ".repeat(25), plays: [], mentions: [],
      createdAt: post.createdAt - index - 1,
    }));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(board.locator(`[data-team-stream-post="${extraPosts.at(-1).id}"]`)).toBeAttached();
    await expect.poll(() => board.evaluate((panel) => {
      const shell = document.getElementById("mainApp").getBoundingClientRect();
      const nav = document.querySelector("#mainApp > .tabs").getBoundingClientRect();
      return nav.height >= 44 && shell.bottom >= nav.bottom && panel.getBoundingClientRect().top >= nav.bottom;
    })).toBe(true);
  }
});

const POST_COPY = "Check these five plays before tomorrow.";
const QUESTION_COPY = "Where should I aim on @Trips Counter";
const ANSWER_COPY = "Aim for the outside hip of the puller.";
const HELD_COPY = "Can staff review this question first?";
const TAGGED_PLAYER = { kind: "player", id: SESSION_USER.player, label: "Riley Smith", position: "WR" };
const TAGGED_GROUP = { kind: "group", id: "receivers", label: "Receivers", memberCount: 2, memberLabels: ["Riley Smith", "Jordan Lane"] };
const LEGACY_QUESTION = { id: "older-play-question", postId: "older-play-question", postType: "question",
  playId: "11::Trips::Buck Sweep", playLabel: "Trips Buck Sweep", playSignature: "Trips Buck Sweep", state: "open",
  body: "Where should I line up on Buck Sweep?", authorName: "Fixture player", createdAt: 1796563100 };

function boardFeedbackFixture({ seedPost = false, allowTags = false, secondPost = null, initialMessages = [],
  authorEdits = false, postVisibility = false, conversationPreferences = null, uploadedAttachments = new Map(),
  losePublishResponse = false } = {}) {
  const messages = [...initialMessages];
  const reactions = new Map(authorEdits ? [["player", "like"]] : []);
  const writes = [];
  const notifications = { coach: [], player: [] };
  const released = { react: Promise.withResolvers(), question: Promise.withResolvers(), replyWrite: Promise.withResolvers(),
    exactAnswer: Promise.withResolvers(), exactReply: Promise.withResolvers() };
  const detailRequests = [];
  let post = seedPost ? { id: "8f637e10-2f70-4f24-a3db-f29d1cc9d1ca", body: POST_COPY, authorName: "Fixture coach",
    createdAt: 1796563200, plays: RELEASED_CARDS, mentions: [] } : null;
  let visibilityRevision = 0;
  let withdrawnAt = null;
  let editTags = [];
  const editReceipts = new Map();
  let loseEditResponse = false;
  if (authorEdits && post) {
    const playLink = `@${PRACTICE.label}`;
    const groupTag = `#${TAGGED_GROUP.id}`;
    post.body = `Check the calls before ${playLink} with ${groupTag}.`;
    post.plays = RELEASED_CARDS.slice(0, 2);
    post.revision = 0;
    post.editedAt = null;
    const range = (literal) => ({ start: post.body.indexOf(literal), end: post.body.indexOf(literal) + literal.length });
    post.mentions = [{ kind: "practice", id: PRACTICE.id, label: PRACTICE.label, available: true, ...range(playLink) }];
    editTags = [{ kind: "group", id: TAGGED_GROUP.id, label: TAGGED_GROUP.label, ...range(groupTag) }];
    post.tags = editTags.map(({ id, ...tag }) => tag);
  }
  let asked = false;
  let delayedTaggedReply = false;
  const tagRequests = [];
  let tagRevision = "b".repeat(64);
  let currentGroup = TAGGED_GROUP;

  function updateTagGroup() {
    currentGroup = { ...TAGGED_GROUP, memberLabels: ["Riley Smith", "Avery Jones"] };
    tagRevision = "c".repeat(64);
  }

  function publicTags(body) {
    const selected = body.tags || [];
    if (!selected.length) return [];
    expect(allowTags).toBe(true);
    expect(body.tagsRevision).toBe(tagRevision);
    return selected.map(({ kind, id, start, end }) => {
      const entry = [TAGGED_PLAYER, currentGroup].find((tag) => tag.kind === kind && tag.id === id);
      expect(entry).toBeTruthy();
      expect(body.body.slice(start, end)).toBe(kind === "group" ? `#${id}` : `@${entry.label}`);
      return { kind, label: entry.label, start, end };
    });
  }

  function feedback(role) {
    const reaction = reactions.get(role) || null;
    const reactionCounts = {};
    for (const value of reactions.values()) reactionCounts[value] = (reactionCounts[value] || 0) + 1;
    return { liked: reaction === "like", likeCount: reactionCounts.like || 0, reaction, reactionCounts,
      questionCount: messages.filter((item) => item.kind === "question" && item.moderationStatus === "approved").length,
      commentCount: messages.filter((item) => item.kind === "comment" && item.moderationStatus === "approved").length,
      replyCount: messages.filter((item) => item.parentId && item.moderationStatus === "approved").length };
  }

  function postFor(role) {
    if (!post || withdrawnAt !== null) return null;
    return { ...post, feedback: feedback(role), ...(authorEdits ? { canEdit: role === "coach" } : {}),
      ...(postVisibility && role === "coach" ? { visibilityRevision } : {}),
      ...(conversationPreferences ? { conversationPreference: conversationPreferences.get(role) ?? "default" } : {}) };
  }

  function approvedAnswer(item) {
    return messages.find((message) => message.parentId === item.id && message.authorRole !== item.authorRole &&
      message.moderationStatus === "approved");
  }

  function messageFor(item, role) {
    return { ...item, isMine: item.authorRole === role,
      hasAnswers: item.kind === "question" && Boolean(approvedAnswer(item)) };
  }

  function notify(role, type, title, message = null) {
    notifications[role].push({ id: `board-${type}-${notifications[role].length}`, type, title,
      deepLink: `bulletin:${post.id}${message ? `?message=${message.id}` : ""}`,
      createdAt: post.createdAt + notifications[role].length + 1, read: false });
  }

  function notifyForMessage(item) {
    if (item.moderationStatus !== "approved") return;
    const parent = messages.find((message) => message.id === item.parentId);
    if (parent?.authorRole && parent.authorRole !== item.authorRole) {
      const coachAnswer = item.kind === "answer" && item.authorRole === "coach";
      notify(parent.authorRole, coachAnswer ? "coach_reply" : "reply",
        coachAnswer ? "A coach answered your Bulletin Board question" : "New reply on Bulletin Board", item);
    } else if (item.kind === "question" && item.authorRole === "player") {
      notify("coach", "player_question", "New Bulletin Board question", item);
    }
  }

  async function write(route, role) {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ expectedActor: SESSION_USER[role], expectedTeamId: "team-e2e", seasonId: SEASON });
    writes.push(body);
    if (postVisibility && ["withdraw", "restore"].includes(body.action)) {
      const restoring = body.action === "restore";
      expect(role).toBe("coach");
      expect(body).toMatchObject({ postId: post.id, visibilityRevision });
      expect(withdrawnAt !== null).toBe(restoring);
      withdrawnAt = restoring ? null : post.createdAt + 60;
      visibilityRevision++;
      return route.fulfill({ json: { ok: true, seasonId: SEASON, postId: post.id, withdrawnAt, visibilityRevision } });
    }
    if (authorEdits && body.action === "edit") {
      if (role !== "coach" || body.id !== post.id) {
        return route.fulfill({ status: 403, json: { ok: false, code: "stream_edit_forbidden" } });
      }
      expect(body.editId).toMatch(/^[a-f0-9-]{36}$/);
      const receipt = editReceipts.get(body.editId);
      if (receipt) {
        expect(body).toEqual(receipt.body);
        return route.fulfill({ json: { ok: true, post: postFor(role), appliedRevision: receipt.appliedRevision } });
      }
      if (body.expectedRevision !== post.revision) {
        return route.fulfill({ status: 409, json: { ok: false, code: "stream_edit_conflict",
          error: "This post was edited while you were working. Load the latest version before saving." } });
      }
      editTags = (body.tags || []).map((tag) => {
        expect(tag).toMatchObject({ kind: "group", id: TAGGED_GROUP.id });
        expect(body.body.slice(tag.start, tag.end)).toBe(`#${TAGGED_GROUP.id}`);
        return { ...tag, label: TAGGED_GROUP.label };
      });
      const mentions = body.mentions.map((mention) => {
        expect(body.body.slice(mention.start, mention.end)).toBe(`@${PRACTICE.label}`);
        return { ...mention, label: PRACTICE.label, available: true };
      });
      post = { ...post, body: body.body, bodyFormat: body.bodyFormat ?? post.bodyFormat,
        attachments: body.attachments?.map(({ id }) => uploadedAttachments.get(id)) ?? post.attachments,
        plays: body.playIds.map((id) => RELEASED_CARDS.find((card) => card.id === id)),
        mentions, tags: editTags.map(({ id, ...tag }) => tag), revision: post.revision + 1, editedAt: post.createdAt + post.revision + 1 };
      editReceipts.set(body.editId, { body, appliedRevision: post.revision });
      if (body.notifyTeam) notify("player", "team_announcement", "Bulletin Board post updated");
      if (loseEditResponse) {
        loseEditResponse = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture response lost after saving" } });
      }
      return route.fulfill({ json: { ok: true, post: postFor(role), appliedRevision: post.revision } });
    }
    if (allowTags && body.tags?.length && body.tagsRevision !== tagRevision) {
      return route.fulfill({ status: 409, json: { ok: false, code: "stream_tags_changed", error: "Review roster tags before sending." } });
    }
    const action = body.action || "publish";
    if (action === "publish") {
      expect(role).toBe("coach");
      if (!allowTags) expect(body).toMatchObject({ body: POST_COPY, notifyTeam: true, playIds: RELEASED_CARDS.map((play) => play.id) });
      const tags = publicTags(body);
      post = { id: body.id, body: body.body, authorName: "Fixture coach", createdAt: 1796563200,
        bodyFormat: body.bodyFormat, attachments: body.attachments?.map(({ id }) => uploadedAttachments.get(id)),
        ...(authorEdits ? { revision: 0 } : {}),
        plays: body.playIds.map((id) => RELEASED_CARDS.find((play) => play.id === id)), tags,
        mentions: (body.mentions || []).map((mention) => ({ ...mention, label: PRACTICE.label, available: true })) };
      if (authorEdits) editTags = tags.map((tag, index) => ({ ...tag, id: body.tags[index].id }));
      if (body.notifyTeam) notify("player", "team_announcement", "New Bulletin Board post");
      else if (tags.length) notify("player", "mention", "You were tagged on Bulletin Board");
      if (losePublishResponse) {
        losePublishResponse = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture response lost after publishing" } });
      }
      return route.fulfill({ status: 201, json: { ok: true, post: postFor(role) } });
    }

    expect(body.postId).toBe(post.id);
    if (action === "react") {
      await released.react.promise;
      const reaction = Object.hasOwn(body, "reaction") ? body.reaction : body.liked ? "like" : null;
      if (reaction) reactions.set(role, reaction);
      else reactions.delete(role);
      return route.fulfill({ json: { ok: true, feedback: feedback(role) } });
    }

    if (action === "moderate") {
      expect(role).toBe("coach");
      const item = messages.find((message) => message.id === body.id);
      expect(item?.moderationStatus).toBe("pending_review");
      expect(["approve", "reject"]).toContain(body.decision);
      item.moderationStatus = body.decision === "approve" ? "approved" : "rejected";
      if (item.moderationStatus === "approved") notifyForMessage(item);
      return route.fulfill({ json: { ok: true, message: messageFor(item, role), feedback: feedback(role) } });
    }
    if (action === "acknowledge") {
      const item = messages.find((message) => message.id === body.id);
      expect(item).toMatchObject({ kind: "question", authorRole: role, moderationStatus: "approved" });
      expect(approvedAnswer(item)?.id).toBe(body.replyId);
      item.understoodAt = post.createdAt + messages.length + 1;
      return route.fulfill({ json: { ok: true, message: messageFor(item, role), feedback: feedback(role) } });
    }
    expect(["comment", "question", "answer", "reply"]).toContain(action);
    const parent = messages.find((message) => message.id === body.parentId);
    if (action === "answer" || action === "reply") {
      expect(parent?.moderationStatus).toBe("approved");
      if (action === "answer") expect(parent.kind).toBe("question");
    } else expect(body.parentId || null).toBe(null);
    const copy = body.body.trim();
    if (copy === QUESTION_COPY && !asked) {
      asked = true;
      await released.question.promise;
      return route.fulfill({ status: 503, json: { ok: false, error: "Fixture question did not reach the server." } });
    }
    const tags = publicTags(body);
    if (action === "reply") {
      await released.replyWrite.promise;
      if (tags.length && !delayedTaggedReply) {
        delayedTaggedReply = true;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture reply did not reach the server." } });
      }
    }
    const isHeld = copy === HELD_COPY;
    const item = { id: body.id, postId: post.id, parentId: body.parentId || null,
      kind: action, body: copy, authorName: `Fixture ${role}`, authorRole: role,
      createdAt: post.createdAt + messages.length + 1, moderationStatus: isHeld ? "pending_review" : "approved",
      depth: parent ? parent.depth + 1 : 0, understoodAt: null, tags,
      playId: body.playId || null, playLabel: RELEASED_CARDS.find((play) => play.id === body.playId)?.label || null };
    messages.push(item);
    notifyForMessage(item);
    return route.fulfill({ status: 201, json: { ok: true, message: messageFor(item, role), feedback: feedback(role),
      moderation: { outcome: item.moderationStatus, displayWarning: isHeld } } });
  }

  async function install(page, role, { useLoopbackAuth = false } = {}) {
    if (!useLoopbackAuth) await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: SESSION_USER[role] },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "POST") return write(route, role);
      const params = new URL(request.url()).searchParams;
      const canPublish = role === "coach";
      expect(request.headers()["x-bc-expected-actor"]).toBe(useLoopbackAuth ? role : SESSION_USER[role]);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      if (postVisibility && params.get("withdrawn") === "1") {
        expect(canPublish).toBe(true);
        const posts = withdrawnAt === null ? [] : [{ id: post.id, authorName: post.authorName, text: post.body,
          withdrawnAt, visibilityRevision, hasEvent: false }];
        return route.fulfill({ json: { ok: true, seasonId: SEASON, posts, nextCursor: null } });
      }
      if (params.get("tags") === "1") {
        const kind = params.get("kind");
        const query = (params.get("q") || "").toLowerCase();
        const selected = JSON.parse(params.get("selected") || "null");
        tagRequests.push({ role, kind, query, selected });
        const tags = allowTags && canPublish ? [TAGGED_PLAYER, currentGroup].filter((tag) =>
          selected ? selected.some(({ kind, id }) => tag.kind === kind && tag.id === id) :
            (!kind || tag.kind === kind) && `${tag.label} ${tag.kind === "group" ? tag.id : ""}`.toLowerCase().includes(query)) : [];
        return route.fulfill({ json: { ok: true, seasonId: SEASON, revision: tagRevision, tags } });
      }
      if (params.has("catalog")) {
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: "a".repeat(64),
          plays: RELEASED_CARDS, practices: allowTags ? [PRACTICE] : [] } });
      }
      const card = postFor(role);
      if (authorEdits && params.get("edit") === "1") {
        if (!canPublish || params.get("post") !== card?.id) {
          return route.fulfill({ status: 403, json: { ok: false, code: "stream_edit_forbidden" } });
        }
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: "a".repeat(64), post: card, editTags } });
      }
      if (!params.has("post")) return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish,
        posts: [card, secondPost].filter(Boolean), nextCursor: null, ...(authorEdits ? { pinnedPost: card, pinRevision: 1 } : {}) } });

      const targetMessage = params.get("message");
      detailRequests.push({ role, post: params.get("post"), targetMessage });
      if (postVisibility && !card) {
        return route.fulfill({ status: 404, json: { ok: false, code: "stream_post_unavailable",
          error: "This Bulletin Board post or its link is unavailable." } });
      }
      const available = messages.filter((item) => canPublish || item.authorRole === role || item.moderationStatus === "approved");
      const exact = available.find((item) => item.id === targetMessage);
      if (card?.id !== params.get("post") || (targetMessage && !exact)) {
        return route.fulfill({ status: 404, json: { ok: false, error: "Fixture message unavailable" } });
      }
      if (role === "player" && exact?.kind === "answer") await released.exactAnswer.promise;
      if (role === "player" && exact?.kind === "reply") await released.exactReply.promise;
      const thread = params.get("thread") === "1" ? { messages: available.map((item) => messageFor(item, role)),
        nextCursor: null, canAsk: true, canComment: true, canReply: true, canAnswer: true,
        canModerate: canPublish, canTag: allowTags && canPublish, maxReplyDepth: 16 } : undefined;
      return route.fulfill({ json: { ok: true, seasonId: SEASON, post: card, canPublish, thread,
        ...(authorEdits ? { pinnedPostId: card.id, pinRevision: 1 } : {}) } });
    });
    await page.route(/\/api\/questions(?:\/mine)?(?:\?|$)/, (route) => {
      const state = new URL(route.request().url()).searchParams.get("state");
      const questions = messages.filter((item) => item.kind === "question" && item.authorRole === "player" &&
        (role === "player" || item.moderationStatus === "approved"))
        .map((item) => {
          const answer = approvedAnswer(item);
          return { ...item, source: "bulletin", bulletinPostId: item.postId, postId: item.id, postType: "question",
            playSignature: item.playLabel,
            state: item.understoodAt ? "resolved" : answer ? "answered" : "open", coachReply: answer?.body, coachName: answer?.authorName,
            coachReplyId: answer?.id, latestReply: answer };
        });
      questions.push(LEGACY_QUESTION);
      const open = questions.filter((item) => item.state === "open" && item.moderationStatus !== "pending_review").length;
      return route.fulfill({ json: { ok: true, summary: { open, needsResponse: open, unreviewedComments: 0 },
        questions: state ? questions.filter((item) => item.state === (state === "needs_response" ? "open" : state)) : questions,
        hasMore: false } });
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
        if (item.type === "coach_reply" || item.type === "reply") {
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

  return { install, writes, detailRequests, released, notifications, tagRequests, updateTagGroup,
    loseNextEditResponse() { loseEditResponse = true; },
    editElsewhere(suffix) {
      post = { ...post, body: post.body + suffix, revision: post.revision + 1, editedAt: post.createdAt + post.revision + 1 };
      return post.body;
    },
    tagRevision: () => tagRevision, postId: () => post?.id };
}

test.describe("Desktop Bulletin Board recovery controls", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(({}, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
      "Uses a disposable desktop Bulletin Board.");
  });

  test("Retry post confirms the accepted feed card without reposting or alerting again", async ({ page }, testInfo) => {
    const fixture = boardFeedbackFixture({ losePublishResponse: true });
    await fixture.install(page, "coach");
    const receipts = [];
    const releaseReceipt = Promise.withResolvers();
    await page.route(/\/api\/team-stream\?/, async (route) => {
      const request = route.request();
      const id = new URL(request.url()).searchParams.get("post");
      if (request.method() !== "GET" || !id || id !== fixture.postId()) return route.fallback();
      receipts.push(id);
      if (receipts.length === 1) return route.fulfill({ status: 503, json: { ok: false } });
      await releaseReceipt.promise;
      return route.fallback();
    });
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const board = page.locator("#bulletinboard");
    await openBoardComposer(board);
    const composer = page.getByRole("dialog", { name: "New team post" });
    await composer.getByRole("textbox", { name: "Message" }).fill(POST_COPY);
    for (const play of RELEASED_CARDS) {
      await composer.locator("#teamStreamComposerCatalog").getByRole("button", { name: new RegExp(play.label) }).click();
    }
    await composer.getByRole("checkbox", { name: "Notify team" }).check();
    await composer.getByRole("button", { name: "Post to Bulletin Board" }).click();
    await expect.poll(fixture.postId).toBeTruthy();
    const id = fixture.postId();
    const card = board.locator(`[data-team-stream-feed] [data-team-stream-post="${id}"]`);
    const retry = card.getByRole("button", { name: "Retry post", exact: true });
    await expect(card.getByRole("status")).toHaveText("Send unconfirmed");
    await expect(retry).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("post-unconfirmed.png"), animations: "disabled", scale: "css" });
    expect(fixture.notifications.player).toHaveLength(1);
    try {
      await retry.press("Enter");
      await expect(card.getByRole("status")).toHaveText("Posting…");
      await expect(card).toBeFocused();
      await expect(retry).toHaveCount(0);
      await expect.poll(() => receipts).toEqual([id, id]);
      expect(fixture.writes).toHaveLength(1);
    } finally {
      releaseReceipt.resolve();
    }
    await expect(card).toHaveCount(1);
    await expect(card).toBeFocused();
    await expect(card).not.toHaveAttribute("data-team-stream-pending");
    await expect(card).toContainText(POST_COPY);
    await expect(page.locator(".toast.show")).toContainText("Posted to Bulletin Board");
    expect(fixture.writes.map(({ id }) => id)).toEqual([id]);
    expect(fixture.notifications.player.map(({ deepLink, type }) => ({ deepLink, type })))
      .toEqual([{ deepLink: `bulletin:${id}`, type: "team_announcement" }]);
  });

  test("Edit message restores the rejected reply to its exact parent and sends one correction", async ({ page }, testInfo) => {
    const parents = ["original", "neighbor"].map((id, index) => ({ id, body: `Audit comment ${id}`, kind: "comment",
      authorRole: "coach", authorName: "Fixture coach", createdAt: 1796563201 + index, moderationStatus: "approved", depth: 0 }));
    const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: parents });
    fixture.released.replyWrite.resolve();
    await fixture.install(page, "player");
    const rejected = [];
    const rejectedCopy = "Audit reply with a rejected field.";
    const correctedCopy = "Audit reply with the corrected field.";
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
      const request = route.request();
      const body = request.method() === "POST" ? request.postDataJSON() : null;
      if (body?.action !== "reply" || body.body !== rejectedCopy) return route.fallback();
      rejected.push(body);
      return route.fulfill({ status: 422, json: { ok: false, error: "Review the reply before sending." } });
    });
    await login(page, { role: "player" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const post = page.locator(`#bulletinboard [data-team-stream-post="${fixture.postId()}"]`);
    await post.getByRole("button", { name: /2 comments/ }).click();
    const thread = post.locator("[data-team-stream-thread]");
    const message = (id) => thread.locator(`[data-team-stream-message="${id}"]`);
    const openReply = (id) => message(id).getByRole("button", { name: "Reply", exact: true });
    const reply = thread.getByRole("textbox", { name: "Your reply" });
    const send = thread.getByRole("button", { name: "Send reply", exact: true });
    await openReply("original").click();
    await reply.fill(rejectedCopy);
    await send.click();
    await expect.poll(() => rejected.length).toBe(1);
    const bad = message(rejected[0].id);
    await expect(bad.getByRole("status")).toHaveText("Couldn’t send");
    expect(rejected[0]).toMatchObject({ postId: fixture.postId(), parentId: "original" });
    expect(fixture.notifications.coach).toHaveLength(0);
    await page.screenshot({ path: testInfo.outputPath("rejected-reply.png"), animations: "disabled", scale: "css" });

    await openReply("neighbor").click();
    await reply.fill("Separate draft for the neighboring comment.");
    await bad.getByRole("button", { name: "Edit message", exact: true }).press("Enter");
    await expect(reply).toBeFocused();
    await expect(reply).toHaveValue(rejectedCopy);
    await expect(bad).toHaveCount(0);
    await reply.fill(correctedCopy);
    await send.click();
    await expect.poll(() => fixture.writes.length).toBe(1);
    const correction = fixture.writes[0];
    expect(correction).toMatchObject({ action: "reply", postId: fixture.postId(), parentId: "original", body: correctedCopy });
    expect(correction.id).not.toBe(rejected[0].id);
    const sent = message(correction.id);
    await expect(sent).toHaveCount(1);
    await expect(sent).toContainText(correctedCopy);
    await expect(sent.getByRole("status")).toHaveText("Sent");
    expect(fixture.notifications.coach.map(({ deepLink }) => deepLink))
      .toEqual([`bulletin:${fixture.postId()}?message=${correction.id}`]);
    await openReply("neighbor").click();
    await expect(reply).toHaveValue("Separate draft for the neighboring comment.");
  });
});

test("withdraws a Bulletin Board post and restores its conversation and exact link", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const comment = { id: "796a38a0-405f-40cc-9bc2-25097d926914", kind: "comment", body: "I have the calls ready.",
    authorName: "Fixture coach", authorRole: "coach", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const fixture = boardFeedbackFixture({ seedPost: true, postVisibility: true, initialMessages: [comment] });
  const alert = { id: "withdrawn-post-comment", type: "reply", title: "New reply on Bulletin Board",
    deepLink: `bulletin:${fixture.postId()}?message=${comment.id}`, createdAt: comment.createdAt, read: false };
  fixture.notifications.player.push(alert);

  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const board = (page) => page.locator("#bulletinboard");
  const feed = (page) => board(page).getByRole("region", { name: "Team posts", exact: true });
  const post = (region) => region.locator(`[data-team-stream-post="${fixture.postId()}"]`);
  const row = (region) => region.locator(`[data-team-stream-message="${comment.id}"]`);
  const staffArchive = (page) => board(page).getByRole("button", { name: "Withdrawn posts", exact: true });
  const archive = board(coach).getByRole("region", { name: "Withdrawn posts", exact: true });
  const playerDetail = board(player).getByRole("region", { name: "Team post", exact: true });
  const openPlayerLink = async () => {
    await player.locator("#notifBellBtn").click();
    await player.locator(`#notif-${alert.id}`).click();
  };

  try {
    await fixture.install(coach, "coach");
    await fixture.install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await expect(post(feed(coach))).toContainText(POST_COPY);

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");
    const playerPost = post(feed(player));
    await expect(playerPost).toContainText(POST_COPY);
    await expect(staffArchive(player)).toHaveCount(0);
    await postOptions(playerPost).click();
    const playerMenu = player.getByRole("menu", { name: "Post options", exact: true });
    await expect(playerMenu.getByRole("menuitem")).toHaveText(["Save post", "Copy link"]);
    await player.keyboard.press("Escape");
    await playerPost.getByRole("button", { name: /1 comment/ }).click();
    await expect(row(playerPost)).toContainText(comment.body);

    await coach.bringToFront();
    await choosePostOption(coach, post(feed(coach)), "Withdraw post");
    await expect(post(feed(coach))).toHaveCount(0);
    await expect(feed(coach).getByText("No team posts yet.")).toBeVisible();
    expect(fixture.writes).toMatchObject([{ action: "withdraw", postId: fixture.postId(), visibilityRevision: 0 }]);

    await player.bringToFront();
    await openPlayerLink();
    await expect(playerDetail.getByText("This team post is no longer available.")).toBeVisible();
    await expect(post(playerDetail)).toHaveCount(0);
    await expect(row(playerDetail)).toBeHidden();
    expect(alert.read).toBe(false);
    expect(fixture.detailRequests).toContainEqual({ role: "player", post: fixture.postId(), targetMessage: comment.id });

    await coach.bringToFront();
    await staffArchive(coach).click();
    await expect(archive.getByText(POST_COPY)).toBeVisible();
    await archive.getByRole("button", { name: "Restore post", exact: true }).click();
    await expect(archive.getByText("No withdrawn posts.")).toBeVisible();
    await archive.getByRole("button", { name: "Back to Bulletin Board", exact: true }).click();
    const restored = post(feed(coach));
    await expect(restored).toContainText(POST_COPY);
    await restored.getByRole("button", { name: /1 comment/ }).click();
    await expect(row(restored)).toContainText(comment.body);
    expect(fixture.writes).toMatchObject([
      { action: "withdraw", postId: fixture.postId(), visibilityRevision: 0 },
      { action: "restore", postId: fixture.postId(), visibilityRevision: 1 },
    ]);

    await player.bringToFront();
    await openPlayerLink();
    await expect(post(playerDetail)).toContainText(POST_COPY);
    await expect(row(playerDetail)).toContainText(comment.body);
    await expect(row(playerDetail)).toBeFocused();
    await expect.poll(() => alert.read).toBe(true);
  } finally {
    await playerContext.close();
  }
});

test("searches Bulletin Board and opens the matching post or exact reply", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const comment = { id: "8c532e85-e775-43eb-afd6-a750e37761f7", kind: "comment", body: "Where should we aim?",
    authorName: "Fixture player", authorRole: "player", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const reply = { id: "e0c52b18-28ec-4f92-9101-5289f82aa5d1", parentId: comment.id, kind: "reply", body: ANSWER_COPY,
    authorName: "Fixture coach", authorRole: "coach", createdAt: comment.createdAt + 1, moderationStatus: "approved", depth: 1 };
  const olderPost = { id: "a83f3cc6-118b-454b-9eb8-e6530c0ea392", body: "Bring your Buck Sweep notes.",
    authorName: "Fixture coach", createdAt: 1796563199, plays: [], mentions: [] };
  const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: [comment, reply], secondPost: olderPost });
  const postId = fixture.postId();
  const heldSearch = Promise.withResolvers();
  const requestQueries = [];
  let failReplySearch = true;
  let failReplyOpen = true;
  let failMore = true;
  await fixture.install(page, "player");
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (params.get("message") === reply.id && failReplyOpen) {
      failReplyOpen = false;
      return route.fulfill({ status: 503, json: { ok: false, error: "Fixture reply interrupted" } });
    }
    if (params.get("search") !== "1") return route.fallback();
    expect(request.method()).toBe("GET");
    expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.player);
    expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
    const query = params.get("q").toLowerCase();
    requestQueries.push(query);
    let results = [];
    let nextCursor = null;
    if (query === "buck sweep") {
      if (params.has("before")) {
        expect(params.get("before")).toBe(`1796563200:${postId}:post`);
        if (failMore) {
          failMore = false;
          return route.fulfill({ status: 503, json: { ok: false, error: "Fixture next page interrupted" } });
        }
        results = [{ postId: olderPost.id, messageId: null, kind: "post", authorLabel: olderPost.authorName,
          body: olderPost.body, contextLabel: "", createdAt: olderPost.createdAt }];
      } else {
        await heldSearch.promise;
        results = [{ postId, messageId: null, kind: "post", authorLabel: "Fixture coach", body: POST_COPY,
          contextLabel: "Trips Buck Sweep", createdAt: 1796563200 }];
        nextCursor = `1796563200:${postId}:post`;
      }
    } else if (query === "outside hip") {
      if (failReplySearch) {
        failReplySearch = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture search interrupted" } });
      }
      results = [{ postId, messageId: reply.id, kind: reply.kind, authorLabel: reply.authorName,
        body: reply.body, contextLabel: "", createdAt: reply.createdAt }];
    }
    return route.fulfill({ json: { ok: true, seasonId: SEASON, results, nextCursor } });
  });

  try {
    await login(page, { role: "player" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const board = page.locator("#bulletinboard");
    const feed = board.getByRole("region", { name: "Team posts", exact: true });
    const detail = board.getByRole("region", { name: "Team post", exact: true });
    const search = board.getByRole("searchbox", { name: "Search Bulletin Board" });
    const results = board.getByRole("region", { name: "Bulletin Board search results" });
    const status = results.getByRole("status");
    const resultButtons = results.locator("[data-team-stream-search-result]");
    const back = detail.getByRole("button", { name: "Back to search results", exact: true });
    await expect(feed.getByText(POST_COPY)).toBeVisible();
    await search.fill("Buck Sweep");
    await search.press("Enter");
    await expect(status).toBeFocused();
    await expect.poll(() => requestQueries[0]).toBe("buck sweep");
    await expect(status).toContainText(/searching/i);
    heldSearch.resolve();

    const postResult = resultButtons.filter({ hasText: POST_COPY });
    await expect(postResult).toBeVisible();
    await expect(postResult).toContainText("Trips Buck Sweep");
    await results.getByRole("button", { name: "Load more results", exact: true }).press("Enter");
    const retry = results.getByRole("button", { name: "Retry search", exact: true });
    await expect(retry).toBeVisible();
    await expect(retry).toBeFocused();
    await retry.press("Enter");
    await expect(resultButtons).toHaveCount(2);
    const olderResult = resultButtons.filter({ hasText: olderPost.body });
    await expect(olderResult).toBeFocused();
    await expect(olderResult).toBeInViewport();
    await postResult.click();
    await expect(detail.getByText(POST_COPY)).toBeVisible();
    await expect.poll(() => fixture.detailRequests).toContainEqual({ role: "player", post: postId, targetMessage: null });
    await back.click();
    await expect(search).toHaveValue("Buck Sweep");
    await expect(postResult).toBeFocused();

    await search.fill("outside hip");
    await expect(retry).toBeVisible();
    await retry.click();
    const replyResult = resultButtons.filter({ hasText: reply.body });
    await expect(replyResult).toBeVisible();
    expect(requestQueries.filter((query) => query === "outside hip")).toHaveLength(2);
    expect((await replyResult.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await assertNoHorizontalOverflow(page);
    await replyResult.click();
    const exactReply = detail.locator(`[data-team-stream-message="${reply.id}"]`);
    await expect(detail.getByText("Couldn’t load this post. Try again.", { exact: true })).toBeVisible();
    await detail.getByRole("button", { name: "Retry", exact: true }).click();
    await expect.poll(() => fixture.detailRequests).toContainEqual({ role: "player", post: postId, targetMessage: reply.id });
    fixture.released.exactReply.resolve();
    await expect(exactReply).toBeFocused();
    await expect(exactReply).toBeInViewport();
    await expect(exactReply).toContainText(reply.body);
    await back.click();
    await expect(search).toHaveValue("outside hip");
    await expect(replyResult).toBeFocused();

    await search.fill("no results fixture");
    await expect(results.getByRole("status")).toHaveText("No matching results.");
    await board.getByRole("button", { name: "Clear search", exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(results).toBeHidden();
    await expect(feed.getByText(POST_COPY)).toBeVisible();

    const previousRequestCount = requestQueries.length;
    await page.evaluate(() => Object.defineProperty(navigator, "onLine", { configurable: true, value: false }));
    await search.fill("offline fixture");
    await expect(results.getByRole("status")).toHaveText("You’re offline. Reconnect to search the Bulletin Board.");
    expect(requestQueries).toHaveLength(previousRequestCount);
    await board.getByRole("button", { name: "Clear search", exact: true }).click();
    await expect(feed.getByText(POST_COPY)).toBeVisible();
  } finally {
    heldSearch.resolve();
    fixture.released.exactReply.resolve();
  }
});

test("filters the Bulletin Board feed and keeps searches and Home separate", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  // Exercise older Safari, where URLSearchParams has no size property.
  await page.addInitScript(() => Reflect.deleteProperty(URLSearchParams.prototype, "size"));
  const question = { id: "b1c802af-3c3d-4cba-804f-14aa10bd8318", kind: "question", body: "Can we run this against an even front?",
    authorName: "Fixture player", authorRole: "player", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const announcement = { id: "09959f23-67ab-469a-a397-b777e18e3aca", body: "Leave helmets in the locker room.",
    authorName: "Fixture coach", createdAt: 1796563300, plays: [], mentions: [] };
  const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: [question], secondPost: announcement });
  const questionPost = { ...announcement, id: fixture.postId(), body: POST_COPY, createdAt: 1796563200, feedback: { questionCount: 1 } };
  const eventPost = (id, title, date, createdAt) => ({ ...announcement, id, createdAt, body: "",
    event: { kind: "practice", title, date, startTime: "15:00", endTime: "16:00", timeZone: "America/New_York", status: "scheduled" } });
  const firstDate = {
    ...eventPost("ad3194f2-3347-4245-8baf-867f16edc0ab", "Early walkthrough", "2035-01-08", 1796563200),
    authorName: "Assistant Coach Christopher Davis", editedAt: 1796563360,
    audience: { kind: "groups", groups: [{ id: "receivers", label: "Wide Receivers" }] },
  };
  const secondDate = eventPost("ca1d7221-427d-4137-94fe-9c4d827fd344", "Midweek practice", "2035-01-10", 1796563202);
  const thirdDate = eventPost("6d5660c4-acc5-4b44-a9a7-5fd1670553cb", "Weekend practice", "2035-01-13", 1796563201);
  const upcomingCursor = "fixture-upcoming-page";
  const pendingAnnouncement = Promise.withResolvers();
  const announcementComplete = Promise.withResolvers();
  const requests = [];
  let failReview = true;
  await fixture.install(page, "player");
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() !== "GET") return route.fallback();
    const filter = params.get("filter");
    if (params.get("search") === "1") {
      expect(filter).toBeNull();
      expect(params.get("q").toLowerCase()).toBe("helmets");
      return route.fulfill({ json: { ok: true, seasonId: SEASON, nextCursor: null,
        results: [{ postId: announcement.id, messageId: null, kind: "post", authorLabel: announcement.authorName,
          body: announcement.body, createdAt: announcement.createdAt }] } });
    }
    if (!filter || filter === "all") return route.fallback();
    expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.player);
    expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
    const before = params.get("before");
    requests.push({ filter, before });
    const respond = (posts, nextCursor = null) => route.fulfill({
      json: { ok: true, seasonId: SEASON, canPublish: false, posts, nextCursor, feedVisibilityRevision: 0 },
    });
    if (filter === "announcements") {
      if (requests.filter((entry) => entry.filter === filter).length > 1) return respond([announcement]);
      await pendingAnnouncement.promise;
      try {
        if (!request.failure()) await respond([announcement]);
      } finally {
        announcementComplete.resolve();
      }
      return;
    }
    if (filter === "events") return respond([secondDate, thirdDate, firstDate]);
    if (filter === "upcoming") {
      if (!before) return respond([firstDate, secondDate], upcomingCursor);
      expect(before).toBe(upcomingCursor);
      return respond([thirdDate]);
    }
    if (filter === "reviews") {
      if (!failReview) return respond([]);
      failReview = false;
      return route.fulfill({ status: 503, json: { ok: false, error: "Fixture filter request interrupted" } });
    }
    expect(filter).toBe("questions");
    return respond([questionPost]);
  });

  try {
    await login(page, { role: "player" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const board = page.locator("#bulletinboard");
    const controls = board.getByRole("group", { name: "Board feed filters", exact: true });
    const filter = (name) => controls.getByRole("button", { name, exact: true });
    const feed = board.getByRole("region", { name: "Team posts", exact: true });
    const events = feed.locator("[data-team-stream-event] h3");
    await expect(filter("All posts")).toHaveAttribute("aria-pressed", "true");
    await expect(feed.getByText(announcement.body)).toBeVisible();
    await assertNoHorizontalOverflow(page);
    if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
      const heights = await controls.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
      expect(heights).toHaveLength(7);
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    }
    if (await page.evaluate(() => matchMedia("(max-width: 600px)").matches)) {
      const rows = await controls.getByRole("button").evaluateAll((buttons) =>
        new Set(buttons.map((button) => button.getBoundingClientRect().top)).size);
      expect(rows).toBe(1);
      await page.keyboard.press("Tab");
      const focused = await filter("Saved").evaluate((button) => {
        const rail = button.closest(".team-stream-feed-filters");
        const shell = document.getElementById("mainApp");
        const boardPanel = document.getElementById("bulletinboard");
        const outerScroll = () => [window.scrollY, shell.scrollTop, boardPanel.scrollTop];
        const before = outerScroll();
        button.focus({ preventScroll: true });
        return {
          revealed: button.getBoundingClientRect().right <= rail.getBoundingClientRect().right,
          onlyRailMoved: rail.scrollLeft > 0 && before.every((position, index) => position === outerScroll()[index]),
        };
      });
      expect(focused).toEqual({ revealed: true, onlyRailMoved: true });
    }

    await filter("Announcements").click();
    await expect.poll(() => requests).toContainEqual({ filter: "announcements", before: null });
    await expect(filter("Announcements")).toHaveAttribute("aria-pressed", "true");
    await filter("Events").click();
    await expect(events).toHaveText([secondDate.event.title, thirdDate.event.title, firstDate.event.title]);
    pendingAnnouncement.resolve();
    await announcementComplete.promise;
    await expect(filter("Events")).toHaveAttribute("aria-pressed", "true");
    await expect(feed.getByText(announcement.body)).toBeHidden();
    await filter("Announcements").click();
    await expect(feed.getByText(announcement.body)).toBeVisible();
    await expect(events).toHaveCount(0);

    await filter("Upcoming").click();
    await expect(events).toHaveText([firstDate.event.title, secondDate.event.title]);
    if (page.viewportSize().width <= 430) {
      const eventCard = feed.locator(`[data-team-stream-post="${firstDate.id}"]`);
      await expect(eventCard.getByText("Calendar event", { exact: true })).toBeVisible();
      await expect(eventCard.getByText("Audience · Wide Receivers", { exact: true })).toBeVisible();
      const author = eventCard.getByText(firstDate.authorName, { exact: true });
      const authorLines = await author.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      });
      expect(authorLines).toBeLessThanOrEqual(2);
    }
    await feed.getByRole("button", { name: "Load more posts", exact: true }).click();
    await expect(events).toHaveText([firstDate.event.title, secondDate.event.title, thirdDate.event.title]);
    expect(requests).toContainEqual({ filter: "upcoming", before: upcomingCursor });
    await expect(feed.getByRole("button", { name: "Load more posts", exact: true })).toBeHidden();

    await filter("Play review").click();
    const retry = feed.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(feed.getByText("No play reviews yet.", { exact: true })).toBeVisible();

    await filter("Questions").click();
    const card = feed.locator("[data-team-stream-post]");
    await expect(card).toHaveCount(1);
    await expect(card.getByText(POST_COPY)).toBeVisible();
    await card.getByRole("button", { name: /1 question/ }).click();
    const thread = card.locator(":scope > [data-team-stream-thread]");
    await expect(thread.getByText(question.body, { exact: true })).toBeVisible();
    await thread.getByRole("button", { name: "Close thread", exact: true }).click();

    const search = board.getByRole("searchbox", { name: "Search Bulletin Board" });
    const wide = page.viewportSize();
    if (wide.width > 600) {
      const scrollPosition = () => page.evaluate(() => [
        window.scrollY, document.getElementById("mainApp").scrollTop, document.getElementById("bulletinboard").scrollTop,
      ]);
      await search.focus();
      const before = await scrollPosition();
      await page.setViewportSize({ width: 320, height: wide.height });
      await expect.poll(() => filter("Questions").evaluate((button) => {
        const viewport = button.closest(".team-stream-feed-filters").getBoundingClientRect();
        const bounds = button.getBoundingClientRect();
        return bounds.left >= viewport.left - 1 && bounds.right <= viewport.right + 1;
      })).toBe(true);
      await expect(search).toBeFocused();
      expect(await scrollPosition()).toEqual(before);
      await assertNoHorizontalOverflow(page);
      await page.setViewportSize(wide);
    }
    await search.fill("helmets");
    await search.press("Enter");
    await expect(board.getByRole("region", { name: "Bulletin Board search results" }).getByText(announcement.body)).toBeVisible();
    await board.getByRole("button", { name: "Clear search", exact: true }).click();
    await expect(filter("Questions")).toHaveAttribute("aria-pressed", "true");
    await expect(feed.getByText(POST_COPY)).toBeVisible();
    await expect(feed.getByText(announcement.body)).toBeHidden();

    await goToTab(page, "dashboard");
    await expect(page.locator("#teamStreamHome [data-team-stream-home-posts]").getByText(announcement.body)).toBeVisible();
    await goToTab(page, "bulletinboard");
    await expect(filter("Questions")).toHaveAttribute("aria-pressed", "true");
    await expect(feed.getByText(POST_COPY)).toBeVisible();
    await filter("All posts").click();
    await expect(feed.getByText(announcement.body)).toBeVisible();
    await expect(filter("All posts")).toHaveAttribute("aria-pressed", "true");
  } finally {
    pendingAnnouncement.resolve();
  }
});

test("saves Bulletin Board posts, reopens them from Saved, and removes them", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const fixture = boardFeedbackFixture({ seedPost: true });
  const post = { id: fixture.postId(), body: POST_COPY, authorName: "Fixture coach",
    createdAt: 1796563200, plays: [], mentions: [] };
  const secondPost = { ...post, id: "4971ed3e-21da-4e9b-9f00-b78e90bce100", createdAt: post.createdAt + 1, body: "Meet in the locker room." };
  const expectedWrite = { action: "save-post", postId: post.id, seasonId: SEASON,
    expectedActor: SESSION_USER.player, expectedTeamId: "team-e2e" };
  const writes = [];
  const reads = [];
  const confirmBookmark = Promise.withResolvers();
  let saved = false;
  await fixture.install(page, "player");
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      expect(body).toMatchObject(expectedWrite);
      writes.push(body.saved);
      if (writes.length === 1) {
        return route.fulfill({ status: 503, json: { ok: false, error: "Couldn’t confirm the change. Try again." } });
      }
      if (writes.length === 2) await confirmBookmark.promise;
      saved = body.saved;
      return route.fulfill({ json: { ok: true, seasonId: SEASON, postId: post.id, saved,
        ...(saved ? { savedAt: post.createdAt * 1000 + 5000 } : {}) } });
    }
    if (params.has("tags") || params.has("catalog")) return route.fallback();
    expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.player);
    expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
    const current = { ...post, ...(saved ? { saved: true } : {}) };
    const filter = params.get("filter");
    const postId = params.get("post");
    reads.push({ filter, postId });
    if (postId) {
      expect(postId).toBe(post.id);
      return route.fulfill({ json: { ok: true, seasonId: SEASON, post: current, canPublish: false } });
    }
    const posts = filter === "saved" ? (saved ? [current] : []) : [secondPost, current];
    return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish: false, posts, nextCursor: null, feedVisibilityRevision: 0 } });
  });

  try {
    await login(page, { role: "player" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const board = page.locator("#bulletinboard");
    const controls = board.getByRole("group", { name: "Board feed filters", exact: true });
    const savedFilter = controls.getByRole("button", { name: "Saved", exact: true });
    const allPosts = controls.getByRole("button", { name: "All posts", exact: true });
    const feed = board.getByRole("region", { name: "Team posts", exact: true });
    const detail = board.getByRole("region", { name: "Team post", exact: true });
    const card = feed.locator(`[data-team-stream-post="${post.id}"]`);
    const marker = card.locator("[data-team-stream-saved-label]");
    const toast = page.locator(".toast");
    await expect(card).toContainText(POST_COPY);
    await expect(marker).toBeHidden();

    await choosePostOption(page, card, "Save post");
    await expect(toast).toContainText("Try again.");
    await expect(marker).toBeHidden();
    await choosePostOption(page, card, "Save post");
    await expect(marker).toBeVisible();
    confirmBookmark.resolve();
    await expect(toast).toContainText("Post saved");
    expect(writes).toEqual([true, true]);

    await savedFilter.click();
    await expect(savedFilter).toHaveAttribute("aria-pressed", "true");
    await expect(card).toContainText(POST_COPY);
    await expect(feed.getByText(secondPost.body, { exact: true })).toHaveCount(0);
    await expect.poll(() => reads).toContainEqual({ filter: "saved", postId: null });
    await assertNoHorizontalOverflow(page);
    await card.getByRole("button", { name: "Read post", exact: true }).click();
    await expect(detail.locator(`[data-team-stream-post="${post.id}"]`)).toContainText(POST_COPY);
    await expect.poll(() => reads).toContainEqual({ filter: null, postId: post.id });
    await detail.getByRole("button", { name: "Back to Saved", exact: true }).click();
    await expect(savedFilter).toHaveAttribute("aria-pressed", "true");

    await page.reload({ waitUntil: "domcontentloaded" });
    await goToTab(page, "bulletinboard");
    if (await savedFilter.getAttribute("aria-pressed") !== "true") await savedFilter.click();
    await expect(marker).toBeVisible();
    await choosePostOption(page, card, "Remove from Saved");
    await expect(feed.getByText("No saved posts yet.", { exact: true })).toBeVisible();
    await expect(toast).toContainText("Removed from Saved");
    expect(writes).toEqual([true, true, false]);
    await allPosts.click();
    await expect(card).toContainText(POST_COPY);
    await expect(marker).toBeHidden();
    await assertNoHorizontalOverflow(page);
  } finally {
    confirmBookmark.resolve();
  }
});

test("changes conversation alerts from Updates and the post without marking replies read", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const conversationPreferences = new Map();
  const fixture = boardFeedbackFixture({ seedPost: true, conversationPreferences });
  const postId = fixture.postId();
  const reply = { id: "reply-preference-test", type: "bulletin_activity", title: "New activity in a conversation you follow",
    createdAt: 1796563203, read: false, deepLink: `bulletin:${postId}?message=b0c14a3a-28fb-4c67-9540-0ed95478aa26` };
  const notice = { id: "team-notice-preference-test", type: "team_announcement", title: "Practice moved to four",
    createdAt: 1796563202, read: false, deepLink: `bulletin:${postId}` };
  fixture.notifications.player.push(notice, reply);
  await fixture.install(page, "player");
  const writes = [];
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === "GET" && params.get("conversation") === "1") {
      expect(params.get("post")).toBe(postId);
      return route.fulfill({ json: { ok: true, postId, seasonId: SEASON,
        conversationPreference: conversationPreferences.get("player") ?? "default" } });
    }
    if (request.method() !== "POST") return route.fallback();
    const body = request.postDataJSON();
    if (body.action !== "conversation-preference") return route.fallback();
    expect(body).toMatchObject({ expectedActor: SESSION_USER.player, expectedTeamId: "team-e2e", postId, seasonId: SEASON });
    writes.push(body.preference);
    if (body.preference === "mute" && writes.filter((preference) => preference === "mute").length === 1) {
      return route.fulfill({ status: 503, json: { ok: false, error: "Couldn’t save the setting. Try again." } });
    }
    conversationPreferences.set("player", body.preference);
    return route.fulfill({ json: { ok: true, postId, seasonId: SEASON, conversationPreference: body.preference } });
  });

  await login(page, { role: "player" });
  await dismissFirstUse(page);
  const updates = page.locator("#notifDrawer");
  const dialog = page.getByRole("dialog", { name: "Conversation alerts", exact: true });
  const choice = (name) => dialog.getByRole("button", { name, exact: true });

  await page.locator("#notifBellBtn").click();
  const alerts = updates.locator(`#notif-${reply.id}`).getByRole("button", { name: "Conversation alerts", exact: true });
  await expect(updates.locator(`#notif-${notice.id}`)).toContainText(notice.title);
  await expect(updates.locator(`#notif-${notice.id}`).getByRole("button", { name: "Conversation alerts", exact: true })).toHaveCount(0);
  await alerts.press("Enter");
  await expect(choice("Default alerts")).toHaveAttribute("aria-pressed", "true");
  const close = dialog.getByRole("button", { name: "Close conversation alerts" });
  await expect(close).toBeFocused();
  if (["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name)) {
    await page.screenshot({ path: testInfo.outputPath("conversation-alerts-from-updates.png"), animations: "disabled", scale: "css" });
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(alerts).toBeFocused();
  await alerts.press("Enter");
  await expect(choice("Default alerts")).toHaveAttribute("aria-pressed", "true");
  const modalHeight = (await dialog.boundingBox()).height;
  expect(modalHeight).toBeLessThan(await page.evaluate(() => window.innerHeight) - 70);
  await choice("Follow conversation").click();
  await expect(dialog).toBeHidden();
  await expect(alerts).toBeFocused();
  expect(reply.read).toBe(false);
  expect(notice.read).toBe(false);
  await updates.getByRole("button", { name: /close updates|close notifications/i }).click();

  await goToTab(page, "bulletinboard");
  const post = page.locator(`#bulletinboard [data-team-stream-post="${postId}"]`).first();
  const openPreference = async () => {
    await postOptions(post).click();
    await page.getByRole("menu", { name: "Post options", exact: true })
      .getByRole("menuitem", { name: /Conversation alerts/i }).click();
  };
  await openPreference();
  await expect(choice("Follow conversation")).toHaveAttribute("aria-pressed", "true");
  await expect(close).toBeFocused();
  if (["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name)) {
    await page.screenshot({ path: testInfo.outputPath("conversation-alerts-from-post.png"), animations: "disabled", scale: "css" });
  }
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(postOptions(post)).toBeFocused();
  await openPreference();
  await choice("Mute conversation").click();
  await expect(dialog.getByRole("status")).toContainText(/retry|try again/i);
  await expect(choice("Follow conversation")).toHaveAttribute("aria-pressed", "true");
  await choice("Mute conversation").click();
  await expect(dialog).toBeHidden();
  await expect(post).toBeVisible();
  await expect(postOptions(post)).toBeFocused();

  await page.reload({ waitUntil: "domcontentloaded" });
  await goToTab(page, "bulletinboard");
  await openPreference();
  await expect(choice("Mute conversation")).toHaveAttribute("aria-pressed", "true");
  await choice("Default alerts").click();
  await expect(dialog).toBeHidden();
  await expect(postOptions(post)).toBeFocused();
  expect(writes).toEqual(["follow", "mute", "mute", "default"]);
  await assertNoHorizontalOverflow(page);
});

test("copies exact Bulletin Board post and reply links and opens them after sign-in", async ({ page, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const comment = { id: "54ca3cb6-db6a-4d76-9422-2d0227cbc884", kind: "comment", body: "I have the playbook ready.",
    authorName: "Fixture player", authorRole: "player", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const reply = { ...comment, id: "b0c14a3a-28fb-4c67-9540-0ed95478aa26", parentId: comment.id,
    kind: "reply", body: "Bring it to practice.", authorName: "Fixture coach", authorRole: "coach", createdAt: 1796563202, depth: 1 };
  const nested = { ...comment, id: "b23cef01-cdf5-44ba-b9c2-13fabcf5ef1e", parentId: reply.id,
    kind: "reply", body: "It's already in my bag.", createdAt: 1796563203, depth: 2 };
  const otherReply = { ...reply, id: "9dd18b7f-4644-4835-8777-023eb8312a9f",
    body: "We’ll review it before practice.", createdAt: 1796563204 };
  const held = { ...comment, id: "4119952c-aa4d-445e-abd4-a0a09b8f683d", body: HELD_COPY,
    moderationStatus: "pending_review", createdAt: 1796563204 };
  const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: [comment, reply, nested, otherReply, held] });
  const postId = fixture.postId();
  fixture.released.exactReply.resolve();
  await fixture.install(page, "player");
  await page.addInitScript(() => {
    const clipboard = { copies: [], blocked: false };
    Object.defineProperty(window, "boardTestClipboard", { value: clipboard });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(value) {
        if (clipboard.blocked) throw new DOMException("Clipboard access denied", "NotAllowedError");
        clipboard.copies.push(value);
      },
    } });
  });

  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const board = page.locator("#bulletinboard");
  const card = board.getByRole("region", { name: "Team posts", exact: true }).locator(`[data-team-stream-post="${postId}"]`);
  const thread = card.locator(":scope > [data-team-stream-thread]");
  const copied = () => page.evaluate(() => window.boardTestClipboard.copies);
  const expectedPost = new URL(`/?tab=bulletinboard&post=${postId}`, baseURL);
  const expectedReply = new URL(expectedPost);
  expectedReply.searchParams.set("message", nested.id);

  await choosePostOption(page, card, "Copy link");
  await expect.poll(copied).toEqual([expectedPost.href]);
  await expect(page.locator(".toast-success").filter({ hasText: "Post link copied" })).toBeVisible();

  await card.getByRole("button", { name: /1 comment/ }).click();
  await expect(thread.getByText(held.body, { exact: true })).toBeVisible();
  await expect(thread.locator(`[data-team-stream-message="${held.id}"]`).getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);
  const branch = thread.getByRole("button", { name: "View 3 replies", exact: true });
  await expect(branch).toBeVisible();
  await branch.click();
  const nestedArticle = thread.locator(`[data-team-stream-message="${nested.id}"]`);
  await expect(nestedArticle).toContainText(nested.body);
  const copyReply = nestedArticle.getByRole("button", { name: "Copy link", exact: true });
  await copyReply.click();
  await expect.poll(copied).toEqual([expectedPost.href, expectedReply.href]);
  await expect(page.locator(".toast-success").filter({ hasText: "Reply link copied" })).toBeVisible();

  await page.evaluate(() => { window.boardTestClipboard.blocked = true; });
  await copyReply.click();
  const manualCopy = page.getByRole("dialog", { name: "Copy reply link", exact: true });
  const manualLink = manualCopy.getByRole("textbox", { name: "Reply link", exact: true });
  await expect(manualLink).toHaveValue(expectedReply.href);
  await expect(manualLink).toHaveAttribute("readonly", "");
  await expect(manualLink).toBeFocused();
  await expect.poll(() => manualLink.evaluate((field) => [field.selectionStart, field.selectionEnd])).toEqual([0, expectedReply.href.length]);
  await page.keyboard.press("Escape");
  await expect(manualCopy).toBeHidden();
  await expect(copyReply).toBeFocused();
  await assertNoHorizontalOverflow(page);

  const [postUrl, replyUrl] = await copied();
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const recipientContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: page.viewportSize(), serviceWorkers: "block", reducedMotion: "reduce" });
  try {
    const recipient = await recipientContext.newPage();
    await fixture.install(recipient, "player", { useLoopbackAuth: true });
    let unavailable = false;
    const reads = [];
    await recipient.route((url) => url.pathname === "/api/team-stream", (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has("post")) reads.push({ post: query.get("post"), message: query.get("message") });
      if (!unavailable) return route.fallback();
      return query.has("post")
        ? route.fulfill({ status: 404, json: { ok: false, code: "stream_post_unavailable",
          error: "This Bulletin Board post or its link is unavailable." } })
        : route.fulfill({ json: { ok: true, seasonId: SEASON, posts: [], nextCursor: null, canPublish: false } });
    });

    await recipient.goto(replyUrl);
    const overlay = recipient.locator("#authLoginOverlay");
    await expect(overlay).toBeVisible();
    expect(reads).toEqual([]);
    await overlay.locator("#authUsername").fill("player");
    await overlay.locator("#authPassword").fill("password");
    await overlay.locator("#authLoginForm").evaluate((form) => form.requestSubmit());

    const detail = recipient.locator("#bulletinboard").getByRole("region", { name: "Team post", exact: true });
    const exactReply = detail.locator(`[data-team-stream-message="${nested.id}"]`);
    await expect(overlay).toHaveCount(0);
    await expect(exactReply).toContainText(nested.body);
    await expect(exactReply).toBeFocused();
    expect(reads[0]).toEqual({ post: postId, message: nested.id });

    await recipient.goto(postUrl);
    await expect(detail.locator(`[data-team-stream-post="${postId}"]`)).toContainText(POST_COPY);
    expect(reads).toContainEqual({ post: postId, message: null });

    unavailable = true;
    await recipient.goto(replyUrl);
    await expect(detail.getByText("This team post is no longer available.", { exact: true })).toBeVisible();
    await expect(exactReply).toHaveCount(0);
    await expect(detail.getByText(POST_COPY, { exact: true })).toHaveCount(0);
  } finally {
    await recipientContext.close();
  }
});

test("schedules and cancels an RSVP reminder from a published post", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const deadlineAt = Math.floor(Date.now() / 1000) + 4 * 86_400;
  const timeZone = "America/Los_Angeles";
  const post = {
    id: "051359f3-32df-4845-991d-f278b0eb76b9", createdAt: 1796563200, authorName: "Fixture coach",
    body: "", plays: [], mentions: [], visibilityRevision: 0, audience: { kind: "groups", groups: [{ id: "varsity", label: "Varsity" }] },
    event: { title: "Varsity practice", kind: "practice", timeZone, status: "scheduled",
      date: new Date(deadlineAt * 1000).toISOString().slice(0, 10), startTime: "15:00", endTime: "16:00" },
  };
  const fixture = boardFeedbackFixture({ secondPost: post });
  await fixture.install(page, "coach");
  const writes = [];
  let reads = 0;
  let targetRevision = 0;
  let currentDeadline = deadlineAt;
  let scheduled = null;
  const snapshot = () => ({
    ok: true, postId: post.id, seasonId: SEASON, timeZone,
    kinds: ["event", "rsvp"].map((kind) => ({ kind, deadlineAt: currentDeadline, targetRevision })),
    reminders: scheduled ? [scheduled] : [],
  });
  await page.route(/\/api\/team-stream-reminders(?:\?|$)/, (route) => {
    const request = route.request();
    expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.coach);
    expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
    expect(new URL(request.url()).searchParams.get("post")).toBe(post.id);
    if (request.method() === "GET") {
      reads++;
      return reads === 1
        ? route.fulfill({ status: 503, json: { ok: false, error: "Reminder loading was interrupted." } })
        : route.fulfill({ json: snapshot() });
    }
    const body = request.postDataJSON();
    expect(body).toMatchObject({ postId: post.id, expectedActor: SESSION_USER.coach, expectedTeamId: "team-e2e", seasonId: SEASON });
    writes.push(body);
    if (body.action === "schedule") {
      expect(body).toMatchObject({ kind: "rsvp", timeZone, expectedDeadlineAt: currentDeadline, expectedTargetRevision: targetRevision });
      expect(body.sendAt).toBeLessThan(deadlineAt);
      expect(body.sendAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
      if (writes.length === 1) {
        return route.fulfill({ status: 503, json: { ok: false, error: "Couldn’t confirm the reminder change. Try again." } });
      }
      expect(body.id).toBe(writes[0].id);
      if (writes.length === 2) {
        currentDeadline += 1800;
        targetRevision++;
        return route.fulfill({ status: 409, json: { ok: false, code: "stream_reminder_changed",
          error: "The event time changed. Check the new reminder deadline." } });
      }
      scheduled = { id: body.id, kind: body.kind, sendAt: body.sendAt, timeZone, status: "scheduled" };
      return route.fulfill({ status: 201, json: { ...snapshot(), reminder: scheduled } });
    }
    expect(body).toMatchObject({ action: "cancel", id: scheduled.id });
    scheduled = null;
    return route.fulfill({ json: snapshot() });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const card = page.locator(`#bulletinboard [data-team-stream-post="${post.id}"]`);
  await choosePostOption(page, card, "Reminders");
  const dialog = page.getByRole("dialog", { name: "Reminders", exact: true });
  const status = dialog.getByRole("status");
  await expect(status).toContainText("Reminder loading was interrupted.");
  await dialog.getByRole("button", { name: "Retry loading reminders" }).click();
  await dialog.getByLabel("Reminder type").selectOption("rsvp");
  await expect(dialog.getByLabel("Time zone")).toHaveValue(timeZone);
  await expect(dialog.getByText("Alerts players who haven’t responded to the current event date.")).toBeVisible();
  const schedule = dialog.getByRole("button", { name: "Schedule reminder", exact: true });
  expect((await schedule.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await assertNoHorizontalOverflow(page);
  await schedule.click();
  await expect(status).toHaveText("Couldn’t confirm the reminder change. Try again.");
  await schedule.click();
  await expect(status).toHaveText("The event time changed. Check the new reminder deadline.");
  await expect(dialog.getByLabel("Reminder type")).toHaveValue("rsvp");
  await schedule.click();
  await expect(status).toHaveText("Reminder scheduled.");
  const scheduledList = dialog.getByRole("list", { name: "Scheduled reminders" });
  await expect(scheduledList).toContainText("RSVP reminder");
  await expect(dialog.getByLabel("Reminder type")).toHaveValue("event");
  await dialog.getByRole("button", { name: "Close reminders" }).click();
  await expect(postOptions(card)).toBeFocused();

  await choosePostOption(page, card, "Reminders");
  await scheduledList.getByRole("button", { name: "Cancel RSVP reminder" }).click();
  await expect(status).toHaveText("Reminder canceled.");
  await expect(scheduledList).toBeHidden();
  await dialog.getByLabel("Reminder type").selectOption("rsvp");
  await expect(dialog.getByLabel("Send date")).not.toHaveValue("");
  await dialog.getByRole("button", { name: "Close reminders" }).click();
  await expect(postOptions(card)).toBeFocused();
  expect(writes.map(({ action }) => action)).toEqual(["schedule", "schedule", "schedule", "cancel"]);
});

test("schedules posts privately, updates the time, and cancels without publishing", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const timeZone = "America/Los_Angeles";
  const dateAhead = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const scheduled = new Map();
  const live = [];
  const writes = [];
  let rejectFirstTimeChange = true;
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const board = (page) => page.locator("#bulletinboard");
  const feed = (page) => board(page).getByRole("region", { name: "Team posts" });
  const queue = board(coach).getByRole("region", { name: "Scheduled posts", exact: true });
  const openQueue = () => board(coach).getByRole("button", { name: "Scheduled posts", exact: true }).click();
  const closeQueue = () => queue.getByRole("button", { name: "Back to Bulletin Board", exact: true }).click();

  async function install(page, role) {
    const canPublish = role === "coach";
    const scope = { ok: true, seasonId: SEASON, canPublish, canSchedule: canPublish, timeZone };
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: SESSION_USER[role] },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const req = route.request();
      const params = new URL(req.url()).searchParams;
      if (req.method() === "POST") {
        expect(canPublish).toBe(true);
        const body = req.postDataJSON();
        expect(body).toMatchObject({ seasonId: SEASON, expectedActor: SESSION_USER.coach, expectedTeamId: "team-e2e" });
        writes.push(body);
        if (body.action === "schedule") {
          const item = { id: body.id, text: body.body, authorName: "Fixture coach", timeZone: body.timeZone,
            publishAt: body.publishAt, notifyTeam: body.notifyTeam, revision: 0, status: "scheduled" };
          scheduled.set(item.id, item);
          return route.fulfill({ status: 201, json: { ...scope, item } });
        }
        const item = scheduled.get(body.postId);
        expect(body.scheduleRevision).toBe(item.revision);
        if (body.action === "reschedule") {
          if (rejectFirstTimeChange) {
            rejectFirstTimeChange = false;
            return route.fulfill({ status: 503, json: { ok: false, error: "Couldn’t save this time. Try again." } });
          }
          Object.assign(item, { publishAt: body.publishAt, timeZone: body.timeZone, revision: item.revision + 1 });
          return route.fulfill({ json: { ...scope, item } });
        }
        expect(body.action).toBe("cancel-scheduled");
        scheduled.delete(body.postId);
        return route.fulfill({ json: { ...scope, postId: body.postId } });
      }
      if (params.has("catalog")) return route.fulfill({ json: { ...scope, releaseRevision: "a".repeat(64), plays: [], practices: [] } });
      if (params.has("scheduled")) {
        expect(canPublish).toBe(true);
        return route.fulfill({ json: { ...scope, items: Array.from(scheduled.values()), nextCursor: null } });
      }
      expect(params.has("post")).toBe(false);
      return route.fulfill({ json: { ...scope, posts: live, nextCursor: null } });
    });
  }

  const composer = coach.getByRole("dialog", { name: "New team post" });
  const scheduleFields = composer.locator("#teamStreamComposerScheduleFields");
  async function schedule(copy, notify) {
    await openBoardComposer(board(coach));
    await composer.getByRole("textbox", { name: "Message" }).fill(copy);
    await composer.locator("#teamStreamComposerNotifyTeam").setChecked(notify);
    const scheduleToggle = composer.getByRole("button", { name: "Schedule", exact: true });
    const timeZoneField = scheduleFields.getByRole("combobox", { name: "Publish time zone", exact: true });
    await composer.locator("#teamStreamComposerBody").evaluate((body) => { body.scrollTop = body.scrollHeight; });
    await expect(scheduleToggle).toBeInViewport();
    await scheduleToggle.click();
    await expect(scheduleFields).toBeFocused();
    await expect(timeZoneField).toBeInViewport();
    await expect(timeZoneField).toHaveValue(timeZone);
    expect((await timeZoneField.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(scheduleFields.getByRole("status")).toHaveText("Choose a publish date and time.");
    await expect(composer.getByRole("button", { name: "Schedule post", exact: true })).toBeDisabled();
    if (notify) {
      await composer.getByRole("button", { name: "Clear schedule", exact: true }).click();
      await expect(composer.getByRole("textbox", { name: "Message" })).toHaveValue(copy);
      await expect(composer.getByRole("button", { name: "Post to Bulletin Board", exact: true })).toBeEnabled();
      await scheduleToggle.click();
    }
    await scheduleFields.getByLabel("Publish date", { exact: true }).fill(dateAhead(14));
    await scheduleFields.getByLabel("Publish time", { exact: true }).fill("18:00");
    await expect(composer.getByText("Entire team", { exact: true })).toBeVisible();
    await expect(composer.locator("[data-stream-schedule-alerts]")).toContainText(notify ? "All active players" : "No");
    await composer.getByRole("button", { name: "Schedule post", exact: true }).click();
    await expect(composer).toBeHidden();
    await expect(feed(coach).getByText(copy)).toHaveCount(0);
  }

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");

    await coach.bringToFront();
    const practiceNotice = "Practice starts at the north field.";
    const canceledNotice = "This post was scheduled by mistake.";
    await schedule(practiceNotice, true);
    await schedule(canceledNotice, false);
    await player.evaluate(() => refreshTeamStream());
    await expect(feed(player).getByText("No team posts yet.")).toBeVisible();
    await expect(board(player).getByRole("button", { name: "Scheduled posts", exact: true })).toHaveCount(0);
    expect(writes.map(({ action, notifyTeam }) => [action, notifyTeam])).toEqual([["schedule", true], ["schedule", false]]);

    await openQueue();
    await expect(board(coach).getByRole("heading", { name: "Bulletin Board", exact: true })).toBeHidden();
    const practice = queue.getByRole("article").filter({ hasText: practiceNotice });
    await expect(practice.getByText("Team notification on")).toBeVisible();
    await practice.getByRole("button", { name: "Reschedule" }).click();
    const date = practice.getByLabel("Date", { exact: true });
    const time = practice.getByLabel("Time", { exact: true });
    const timeZonePicker = practice.getByRole("combobox", { name: "Time zone", exact: true });
    const saveTime = practice.getByRole("button", { name: "Save new time" });
    const rescheduleError = practice.locator("[data-team-stream-reschedule-error]");
    await expect(date).toBeFocused();
    await expect(time).toHaveValue("18:00");
    await assertNoHorizontalOverflow(coach);
    expect((await timeZonePicker.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if (coach.viewportSize().width <= 380) {
      expect((await date.boundingBox()).width).toBeGreaterThan(180);
      expect((await time.boundingBox()).width).toBeGreaterThan(180);
    }
    await date.fill(dateAhead(-2));
    await saveTime.click();
    await expect(rescheduleError).toHaveText("Choose today or a later date.");
    await expect(date).toHaveAttribute("aria-invalid", "true");
    expect(writes).toHaveLength(2);

    await date.fill(dateAhead(16));
    await time.fill("17:30");
    await timeZonePicker.selectOption("America/Chicago");
    await expect(rescheduleError).toBeHidden();
    await expect(practice.locator("[data-team-stream-reschedule-preview]")).toBeVisible();
    await saveTime.click();
    await expect(rescheduleError).toHaveText("Couldn’t save this time. Try again.");
    await expect(date).toHaveValue(dateAhead(16));
    await expect(time).toHaveValue("17:30");
    await expect(timeZonePicker).toHaveValue("America/Chicago");
    await saveTime.click();
    await expect(practice.getByRole("button", { name: "Reschedule" })).toBeVisible();
    expect(writes[3]).toMatchObject({ action: "reschedule", postId: writes[0].id, scheduleRevision: 0, timeZone: "America/Chicago" });
    expect(writes[3]).toEqual(writes[2]);
    expect(writes[3].publishAt).toBeGreaterThan(writes[0].publishAt);

    const canceled = queue.getByRole("article").filter({ hasText: canceledNotice });
    await canceled.getByRole("button", { name: "Cancel post" }).click();
    const confirm = coach.getByRole("dialog", { name: "Cancel scheduled post?" });
    await confirm.getByRole("button", { name: "Keep post" }).click();
    await expect(canceled).toBeVisible();
    await canceled.getByRole("button", { name: "Cancel post" }).click();
    await confirm.getByRole("button", { name: "Cancel scheduled post" }).click();
    await expect(canceled).toHaveCount(0);
    expect(writes[4]).toMatchObject({ action: "cancel-scheduled", postId: writes[1].id, scheduleRevision: 0 });

    const due = scheduled.get(writes[0].id);
    live.push({ id: due.id, body: due.text, authorName: due.authorName, createdAt: due.publishAt, plays: [], mentions: [] });
    scheduled.delete(due.id);
    await coach.evaluate(() => refreshScheduledTeamStreamPosts());
    await expect(queue.getByText("No scheduled posts.")).toBeVisible();
    await closeQueue();
    await player.evaluate(() => refreshTeamStream());
    await expect(feed(player).getByText(practiceNotice)).toBeVisible();
    await expect(feed(player).getByText(canceledNotice)).toHaveCount(0);
    await assertNoHorizontalOverflow(coach);
  } finally {
    await playerContext.close();
  }
});

test("uploads photos and PDFs to a Bulletin Board post and keeps the files after reopening the draft", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const photo = { name: "Field map.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE9cAAAAASUVORK5CYII=", "base64") };
  const pdf = { name: "Practice schedule.pdf", mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n%%EOF\n") };
  const extraFiles = ["Roster.pdf", "Weights plan.pdf"].map((name) => ({ ...pdf, name }));
  const uploaded = new Map();
  const attempts = [];
  const publishedWrites = [];
  const firstPdf = Promise.withResolvers();
  let published = null;
  const fixture = boardFeedbackFixture({ allowTags: true });
  await fixture.install(page, "coach");
  await page.route((url) => url.pathname === "/api/team-stream-attachment", async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    const id = params.get("file");
    if (request.method() === "PUT") {
      const name = params.get("name");
      const file = [photo, pdf, ...extraFiles].find((candidate) => candidate.name === name);
      expect(id).toMatch(/^[a-f0-9-]{36}$/);
      expect(params.get("season")).toBe(SEASON);
      expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.coach);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      expect(request.headers()["content-type"]).toBe(file.mimeType);
      // Playwright cannot read a WebKit File request body from a route.
      if (browserName !== "webkit") expect(request.postDataBuffer()).toEqual(file.buffer);
      attempts.push({ id, name });
      if (file === pdf && attempts.filter(({ name: attemptedName }) => attemptedName === name).length === 1) {
        await firstPdf.promise;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture upload temporarily unavailable." } });
      }
      const attachment = { id, name, type: file.mimeType, size: file.buffer.length };
      uploaded.set(id, attachment);
      return route.fulfill({ json: { ok: true, attachment } });
    }
    if (params.get("post") === published?.id && uploaded.get(id)?.type === "image/png") {
      return route.fulfill({ contentType: "image/png", body: photo.buffer });
    }
    return route.fulfill({ status: 404 });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      if (body.action) return route.fallback();
      publishedWrites.push(body);
      published = { id: body.id, body: body.body, authorName: "Fixture coach", canEdit: true,
        createdAt: 1796563210, plays: [], mentions: [], attachments: body.attachments.map(({ id }) => uploaded.get(id)) };
      return route.fulfill({ status: 201, json: { ok: true, seasonId: SEASON, post: published } });
    }
    if (published && params.size === 0) {
      return route.fulfill({ json: { ok: true, seasonId: SEASON, posts: [published], canPublish: true, nextCursor: null } });
    }
    return route.fallback();
  });

  try {
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const board = page.locator("#bulletinboard");
    const composer = page.locator("#teamStreamComposerOverlay").getByRole("dialog");
    const picker = composer.locator("#teamStreamComposerAttachments");
    const attach = picker.getByRole("button", { name: "Attach photo or PDF", exact: true });
    const input = picker.locator('input[type="file"]');
    const publish = composer.getByRole("button", { name: "Post to Bulletin Board", exact: true });
    const message = composer.locator("#teamStreamComposerText");

    await openBoardComposer(board);
    await expect(attach).toBeVisible();
    await message.fill("Bring these to practice.");
    await expect(publish).toBeEnabled();
    await input.setInputFiles([photo, pdf]);
    await expect.poll(() => attempts.some(({ name }) => name === pdf.name)).toBe(true);
    await expect(publish).toBeDisabled();
    firstPdf.resolve();
    const retry = picker.locator('[data-action="retryTeamStreamPostAttachment"]');
    await expect(retry).toBeVisible();
    expect(publishedWrites).toHaveLength(0);
    await retry.click();
    await expect(publish).toBeEnabled();
    expect(new Set(attempts.filter(({ name }) => name === pdf.name).map(({ id }) => id)).size).toBe(1);

    await attach.focus();
    await input.setInputFiles(extraFiles);
    await expect(attach).toBeDisabled();
    await expect(attach).toBeFocused();
    await expect(input).toBeDisabled();
    await expect(picker.getByRole("status")).toContainText("4 of 4 files ready");
    for (const { name } of extraFiles) {
      const remove = picker.getByRole("button", { name: `Remove ${name}`, exact: true });
      const { width, height } = await remove.boundingBox();
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
      await remove.click();
    }
    await expect(attach).toBeEnabled();

    await composer.getByRole("button", { name: "Close team post composer", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await goToTab(page, "bulletinboard");
    await openBoardComposer(board);
    await expect(picker.getByText(photo.name, { exact: true })).toBeVisible();
    await expect(picker.getByText(pdf.name, { exact: true })).toBeVisible();
    expect(attempts).toHaveLength(5);
    await message.fill("");
    await expect(publish).toBeEnabled();
    await publish.click();
    await expect(composer).toBeHidden();

    expect(publishedWrites).toHaveLength(1);
    expect(publishedWrites[0].body).toBe("");
    expect(publishedWrites[0].attachments).toEqual([photo, pdf].map((file) => ({
      id: attempts.find(({ name }) => name === file.name).id,
    })));
    const card = board.locator(`[data-team-stream-post="${published.id}"]`);
    const files = card.locator("[data-team-stream-post-attachments]");
    const preview = files.locator("img");
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
    const link = files.getByRole("link", { name: `Download ${pdf.name}`, exact: true });
    const href = new URL(await link.getAttribute("href"), page.url());
    expect(href.pathname).toBe("/api/team-stream-attachment");
    expect(href.searchParams.get("post")).toBe(published.id);
    expect(href.searchParams.get("file")).toBe(attempts.find(({ name }) => name === pdf.name).id);
    expect(href.searchParams.get("download")).toBe("1");
    await assertNoHorizontalOverflow(page);
  } finally {
    firstPdf.resolve();
  }
});

test("starts Bulletin Board posts from templates with explicit saved draft replacement", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const fixture = boardFeedbackFixture({ allowTags: true });
  await fixture.install(page, "coach");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");

  const board = page.locator("#bulletinboard");
  const composer = page.locator("#teamStreamComposerOverlay").getByRole("dialog");
  const close = composer.getByRole("button", { name: "Close team post composer", exact: true });
  const message = composer.locator("#teamStreamComposerText");
  const audience = composer.getByLabel("Audience", { exact: true });
  const publish = composer.getByRole("button", { name: "Post to Bulletin Board", exact: true });
  const ordinaryDraft = "Keep the current install notes.";
  const practiceDraft = "Updated arrival time for this week's practice.";
  const replaceDraft = page.getByRole("dialog", { name: "Replace post draft?", exact: true });

  await openBoardComposer(board);
  await message.fill(ordinaryDraft);
  await close.click();
  await openBoardComposer(board, "Game-day details");
  await replaceDraft.getByRole("button", { name: "Keep draft", exact: true }).click();
  await expect(message).toHaveValue(ordinaryDraft);
  await close.click();

  for (const [name, copy, kind] of [
    ["Game-day details", /^Game-day details/, "game"],
    ["Film review", /film/i, null],
    ["Practice reminder", /practice/i, "practice"],
  ]) {
    await openBoardComposer(board, name);
    await replaceDraft.getByRole("button", { name: "Replace draft", exact: true }).click();
    await expect(message).toHaveValue(copy);
    await expect(audience).toHaveValue("team");
    await expect(composer.getByRole("checkbox", { name: "Notify team", exact: true })).not.toBeChecked();
    if (kind) {
      await expect(composer.getByLabel("Event type", { exact: true })).toHaveValue(kind);
      await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue("");
    } else {
      await expect(composer.getByRole("checkbox", { name: "Assign play review", exact: true })).toBeChecked();
      await expect(composer.getByLabel("Review due date", { exact: true })).toHaveValue("");
    }
    await expect(publish).toBeDisabled();
    if (kind === "practice") await message.fill(practiceDraft);
    await assertNoHorizontalOverflow(page);
    await close.click();
  }

  await page.reload({ waitUntil: "domcontentloaded" });
  await goToTab(page, "bulletinboard");
  await openBoardComposer(board, "Practice reminder");
  await expect(message).toHaveValue(practiceDraft);
  await expect(replaceDraft).toBeHidden();
  expect(fixture.writes).toEqual([]);
});

test("duplicates a Bulletin Board post as a fresh draft for date and audience review", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  const group = { id: TAGGED_GROUP.id, label: TAGGED_GROUP.label };
  const original = {
    id: "2afbc6d3-3c05-4a03-8a8a-9306acde1809",
    body: "Meet at the north gate with your install sheet.",
    authorName: "Fixture coach",
    createdAt: 1795159200,
    canEdit: true,
    revision: 3,
    plays: [RELEASED_CARDS[0]],
    mentions: [],
    audience: { kind: "groups", groups: [group] },
    event: {
      kind: "game", title: "Previous home game", date: "2026-11-20", startTime: "18:00", endTime: "21:00",
      timeZone: "America/New_York", location: "North gate",
    },
  };
  const fixture = boardFeedbackFixture({ allowTags: true, secondPost: original });
  const duplicateReads = [];
  await fixture.install(page, "coach");
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() !== "GET" || params.get("duplicate") !== "1") return route.fallback();
    expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.coach);
    expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
    duplicateReads.push(params.get("post"));
    return route.fulfill({ json: {
      ok: true, seasonId: SEASON, releaseRevision: "a".repeat(64), sourcePostId: original.id, skippedReferences: 0,
      draft: {
        body: original.body, plays: original.plays, mentions: [], tags: [], notifyTeam: false,
        event: { ...original.event, date: "", endDate: "", dateOnly: false },
        audience: { kind: "groups", groupIds: [group.id], revision: fixture.tagRevision() }, reviewAudience: true,
      },
    } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const board = page.locator("#bulletinboard");
  const source = board.locator(`[data-team-stream-post="${original.id}"]`);
  const composer = page.locator("#teamStreamComposerOverlay").getByRole("dialog");
  const message = composer.locator("#teamStreamComposerText");
  const close = composer.getByRole("button", { name: "Close team post composer", exact: true });
  const day = composer.getByLabel("Event date", { exact: true });
  const publish = composer.getByRole("button", { name: "Post to Bulletin Board", exact: true });
  const ordinaryDraft = "An unrelated team post draft.";
  const newMessage = "Meet at the south gate for the next home game.";
  const replaceDraft = page.getByRole("dialog", { name: "Replace post draft?", exact: true });

  await openBoardComposer(board);
  await message.fill(ordinaryDraft);
  await close.click();

  await choosePostOption(page, source, "Duplicate post");
  await replaceDraft.getByRole("button", { name: "Keep draft", exact: true }).click();
  await expect(message).toHaveValue(ordinaryDraft);
  await close.click();

  await choosePostOption(page, source, "Duplicate post");
  await replaceDraft.getByRole("button", { name: "Replace draft", exact: true }).click();
  await expect(message).toHaveValue(original.body);
  await expect(composer.locator("#teamStreamComposerSelected")).toContainText(RELEASED_CARDS[0].label);
  await expect(day).toHaveValue("");
  await expect(composer.getByRole("combobox", { name: "Audience", exact: true })).toHaveValue("groups");
  await expect(composer.getByRole("checkbox", { name: group.label, exact: true })).toBeChecked();
  await expect(composer.getByRole("checkbox", { name: "Notify audience", exact: true })).not.toBeChecked();
  await expect(publish).toBeDisabled();
  await day.fill("2026-12-11");
  await expect(publish).toBeDisabled();
  await composer.getByRole("button", { name: "Confirm updated audience", exact: true }).click();
  await message.fill(newMessage);
  await expect(publish).toBeEnabled();
  await assertNoHorizontalOverflow(page);
  expect(duplicateReads).toContain(original.id);
  expect(new Set(duplicateReads)).toEqual(new Set([original.id]));
  expect(fixture.writes).toEqual([]);

  await publish.click();
  await expect(composer).toBeHidden();
  expect(fixture.writes).toHaveLength(1);
  const [write] = fixture.writes;
  expect(write.id).not.toBe(original.id);
  expect(write).not.toHaveProperty("action");
  expect(write).not.toHaveProperty("expectedRevision");
  expect(write).toMatchObject({
    body: newMessage, playIds: [RELEASED_CARDS[0].id], seasonId: SEASON, notifyTeam: false,
    event: { title: original.event.title, date: "2026-12-11", startTime: original.event.startTime, endTime: original.event.endTime },
    audience: { kind: "groups", groupIds: [group.id], revision: fixture.tagRevision() },
  });
  await expect(source).toContainText(original.body);
  await expect(board.locator(`[data-team-stream-post="${write.id}"]`)).toContainText(newMessage);

  await openBoardComposer(board);
  await expect(message).toHaveValue("");
});

test("keeps the selected Bulletin Board audience through draft recovery and edits", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const scope = { ok: true, seasonId: SEASON, canPublish: true, canSchedule: true, releaseRevision: "a".repeat(64), timeZone: "America/New_York" };
  const receivers = { id: "receivers", label: "Receivers" };
  const line = { id: "line", label: "Offensive line" };
  const writes = [];
  let revision = "b".repeat(64);
  let members = ["Riley Smith"];
  let post = null;
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: "coach", role: "coach", label: "Fixture coach", teamId: "team-e2e", d1UserId: SESSION_USER.coach },
  } }));
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push(body);
      if (body.action === "edit") {
        expect(body.audience).toBeUndefined();
        post = { ...post, body: body.body, revision: post.revision + 1, editedAt: post.createdAt + 1 };
        return route.fulfill({ json: { ...scope, post, appliedRevision: post.revision } });
      }
      if (body.audience.revision !== revision) {
        return route.fulfill({ status: 409, json: { ok: false, code: "stream_audience_changed",
          error: "The roster changed. Review who can see this post before sending." } });
      }
      post = { id: body.id, body: body.body, canEdit: true, revision: 0, authorName: "Fixture coach", createdAt: 1796563200,
        audience: { kind: "groups", groups: [receivers] }, plays: [], mentions: [] };
      return route.fulfill({ status: 201, json: { ...scope, post } });
    }
    if (params.has("catalog")) return route.fulfill({ json: { ...scope, plays: [], practices: [] } });
    if (params.has("tags")) {
      expect(params.get("kind")).toBe("group");
      return route.fulfill({ json: { ...scope, revision, tags: [
        { kind: "group", ...receivers, memberCount: members.length, memberLabels: members },
        { kind: "group", ...line, memberCount: 1, memberLabels: ["Evan Cruz"] },
      ] } });
    }
    if (params.has("post")) {
      if (post?.id === params.get("post")) return route.fulfill({ json: { ...scope, post, editTags: [] } });
      return route.fulfill({ status: 404, json: { ok: false, code: "stream_post_unavailable" } });
    }
    return route.fulfill({ json: { ...scope, posts: post ? [post] : [], nextCursor: null } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const board = page.locator("#bulletinboard");
  const openComposer = () => openBoardComposer(board);
  const composer = page.getByRole("dialog", { name: "New team post" });
  const audience = composer.getByRole("combobox", { name: "Audience", exact: true });
  const text = composer.getByRole("textbox", { name: "Message", exact: true });
  const receiversChoice = composer.getByRole("checkbox", { name: "Receivers", exact: true });
  const acknowledgment = composer.getByRole("checkbox", { name: "Require players to confirm they’ve read this" });
  const publish = composer.getByRole("button", { name: "Post to Bulletin Board", exact: true });

  await openComposer();
  await text.fill("Receivers meet at the north gate.");
  await expect(audience).toHaveValue("team");
  expect((await audience.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await acknowledgment.check();
  await audience.selectOption("staff");
  await expect(composer.locator("#teamStreamComposerNotifyTeam")).toBeHidden();
  await expect(publish).toBeDisabled();
  await expect(acknowledgment).toBeChecked();
  await acknowledgment.uncheck();
  await expect(publish).toBeEnabled();

  await audience.selectOption("groups");
  await expect(publish).toBeDisabled();
  await receiversChoice.check();
  await expect(composer.getByText("Riley Smith", { exact: true })).toBeVisible();
  expect((await receiversChoice.locator("..").boundingBox()).height).toBeGreaterThanOrEqual(44);
  await composer.getByRole("checkbox", { name: "Notify audience", exact: true }).check();
  await composer.getByRole("button", { name: "Schedule", exact: true }).click();
  const schedule = composer.locator("#teamStreamComposerScheduleFields");
  await expect(schedule.locator("[data-stream-schedule-audience]")).toHaveText("Receivers");
  await expect(schedule.locator("[data-stream-schedule-alerts]")).toHaveText("Players in this audience");
  await composer.getByRole("button", { name: "Clear schedule", exact: true }).click();
  await composer.getByRole("button", { name: "Close team post composer", exact: true }).click();
  await openComposer();
  await expect(receiversChoice).toBeChecked();

  revision = "c".repeat(64);
  members = ["Riley Smith", "Avery Jones"];
  await publish.click();
  await expect(page.locator(".toast-warning")).toContainText("The roster changed. Review who can see this post before sending.");
  await openComposer();
  await expect(publish).toBeDisabled();
  await expect(composer.getByText("Riley Smith, Avery Jones", { exact: true })).toBeVisible();
  await expect(receiversChoice).toBeChecked();
  await expect(composer.getByRole("checkbox", { name: "Offensive line", exact: true })).not.toBeChecked();
  await composer.getByRole("button", { name: "Confirm updated audience" }).click();
  await expect(publish).toBeEnabled();
  await assertNoHorizontalOverflow(page);
  await publish.click();
  const card = board.getByRole("article");
  await expect(card.getByText("Audience · Receivers", { exact: true })).toBeVisible();
  await expect(card.getByText("Receivers meet at the north gate.", { exact: true })).toBeVisible();
  expect(writes.slice(0, 2).map(({ audience, notifyTeam }) => ({ audience, notifyTeam }))).toEqual([
    { audience: { kind: "groups", groupIds: ["receivers"], revision: "b".repeat(64) }, notifyTeam: true },
    { audience: { kind: "groups", groupIds: ["receivers"], revision }, notifyTeam: true },
  ]);

  await postOptions(card).click();
  const menu = page.getByRole("menu", { name: "Post options", exact: true });
  await expect(menu.getByRole("menuitem", { name: "Pin post", exact: true })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Edit post", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit post", exact: true });
  await expect(editor.getByText("Audience · Receivers", { exact: true })).toBeVisible();
  await expect(editor.getByRole("combobox", { name: "Audience", exact: true })).toBeHidden();
  await editor.getByRole("textbox", { name: "Message", exact: true }).fill("Receivers meet at the main entrance.");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(card.getByText("Receivers meet at the main entrance.", { exact: true })).toBeVisible();
  await expect(card.getByText("Audience · Receivers", { exact: true })).toBeVisible();
});

test("edits a Bulletin Board post in place with conflict recovery and one correction alert", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(85_000);
  const comment = { id: "796a38a0-405f-40cc-9bc2-25097d926914", kind: "comment", body: "I have the calls ready.",
    authorName: "Fixture player", authorRole: "player", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const secondPost = { id: "93b30525-4e28-42dc-ac76-01b2d353a7e3", body: "A different coach's update.",
    authorName: "Coach Riley", createdAt: 1796563210, plays: [], mentions: [], canEdit: false, revision: 0 };
  const fixture = boardFeedbackFixture({ seedPost: true, allowTags: true, authorEdits: true, initialMessages: [comment], secondPost });
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const board = (page) => page.locator("#bulletinboard");
  const feed = (page) => board(page).getByRole("region", { name: "Team posts", exact: true });
  const card = (root) => root.locator(`[data-team-stream-post="${fixture.postId()}"]`);
  const button = (root, name) => root.getByRole("button", { name, exact: typeof name === "string" });
  const edits = () => fixture.writes.filter(({ action }) => action === "edit");
  const edit = coach.getByRole("dialog", { name: "Edit post", exact: true });
  const text = edit.getByRole("textbox", { name: "Message" });
  const alertToggle = edit.getByRole("checkbox", { name: "Notify team of correction", exact: true });

  try {
    await fixture.install(coach, "coach");
    await fixture.install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");

    const post = card(feed(coach));
    const options = postOptions(post);
    const openEditor = () => choosePostOption(coach, post, "Edit post");
    await expect(options).toBeVisible();
    await expect(feed(coach).locator(`[data-team-stream-post="${secondPost.id}"] [data-action="openTeamStreamPostEditor"]`)).toHaveCount(0);
    await options.press("Enter");
    const editOption = coach.getByRole("menuitem", { name: "Edit post", exact: true });
    await expect(editOption).toBeVisible();
    await options.press("ArrowDown");
    await expect(editOption).toBeFocused();
    await editOption.press("Escape");
    await expect(options).toBeFocused();
    await expect(editOption).toBeHidden();
    await expect(post).toHaveAttribute("data-team-stream-pinned", "");
    await expect(post.locator("[data-team-stream-likes]")).toHaveText("1");

    const regularDraft = "A separate post for next week.";
    await openBoardComposer(board(coach));
    const composer = coach.getByRole("dialog", { name: "New team post", exact: true });
    await composer.getByRole("textbox", { name: "Message" }).fill(regularDraft);
    await button(composer, "Close team post composer").click();

    await button(post, /1 comment/).click();
    const thread = post.locator(":scope > [data-team-stream-thread]");
    const message = thread.locator(`[data-team-stream-message="${comment.id}"]`);
    await expect(message).toContainText(comment.body);
    const originalCard = await post.evaluateHandle((element) => element);
    const originalThread = await thread.evaluateHandle((element) => element);
    let pendingEditLauncher;

    try {
      await openEditor();
      await expect(text).toHaveValue("Check the calls before @Friday Walkthrough with #receivers.");
      await expect(alertToggle).not.toBeChecked();
      await expect(edit.locator("#teamStreamComposerSelected li")).toHaveCount(2);
      await text.fill(`🏈 ${await text.inputValue()}`);
      await button(edit, `Remove ${RELEASED_CARDS[0].label}`).click();
      await button(edit.locator("#teamStreamComposerCatalog"), /Trips Counter/).click();
      await button(edit, "Save changes").click();
      await expect(edit).toBeHidden();
      const [first] = edits();
      expect(edits()).toHaveLength(1);
      expect(first).toMatchObject({ id: fixture.postId(), expectedRevision: 0, notifyTeam: false,
        playIds: [RELEASED_CARDS[1].id, RELEASED_CARDS[2].id],
        mentions: [expect.objectContaining({ kind: "practice", id: PRACTICE.id })],
        tags: [expect.objectContaining({ kind: "group", id: TAGGED_GROUP.id })],
      });
      expect(fixture.notifications.player).toHaveLength(0);
      await expect(post.getByText("Edited", { exact: true })).toBeVisible();
      await expect(button(post, "@Friday Walkthrough")).toBeVisible();
      await expect(button(post, `Study ${RELEASED_CARDS[0].label}`)).toHaveCount(0);
      await expect(button(post, `Study ${RELEASED_CARDS[2].label}`)).toBeVisible();
      await expect(post.locator("[data-team-stream-likes]")).toHaveText("1");
      await expect(post).toHaveAttribute("data-team-stream-pinned", "");
      await expect(message).toBeVisible();
      expect(await post.evaluate((element, original) => element === original, originalCard)).toBe(true);
      expect(await thread.evaluate((element, original) => element === original, originalThread)).toBe(true);

      pendingEditLauncher = await options.evaluateHandle((element) => element);
      await openEditor();
      const staleDraft = `${first.body} Start with the inside step.`;
      await text.fill(staleDraft);
      const newerBody = fixture.editElsewhere(" Meet at 3:15.");
      await button(edit, "Save changes").click();
      await expect(button(edit, "Load latest version")).toBeVisible();
      await expect(text).toHaveValue(staleDraft);
      expect(edits()[1]).toMatchObject({ expectedRevision: 1, body: staleDraft });
      await button(edit, "Load latest version").click();
      await expect(text).toHaveValue(newerBody);
      await expect(alertToggle).not.toBeChecked();

      const correction = `${newerBody} Bring your wristbands.`;
      await text.fill(correction);
      await alertToggle.check();
      fixture.loseNextEditResponse();
      await button(edit, "Save changes").click();
      await expect(button(edit, "Retry save")).toBeVisible();
      await coach.evaluate(() => refreshTeamStream());
      await expect(post).toContainText("Bring your wristbands.");
      expect(await pendingEditLauncher.evaluate((element) => element.isConnected)).toBe(false);
      await expect(edit).toBeVisible();
      await button(edit, /Close.*post/).click();
      await expect(options).toBeFocused();
      await openEditor();
      await expect(text).toHaveValue(correction);
      await button(edit, "Retry save").click();
      await expect(edit).toBeHidden();
      expect(edits()).toHaveLength(4);
      expect(edits()[2]).toMatchObject({ id: fixture.postId(), expectedRevision: 2, body: correction, notifyTeam: true });
      expect(edits()[3]).toEqual(edits()[2]);
      expect(fixture.notifications.player).toHaveLength(1);
      await expect(post).toContainText("Bring your wristbands.");
      await expect(message).toBeVisible();
      await expect(card(feed(coach))).toHaveCount(1);

      await openBoardComposer(board(coach));
      await expect(composer.getByRole("textbox", { name: "Message" })).toHaveValue(regularDraft);
      await button(composer, "Close team post composer").click();
    } finally {
      await originalCard.dispose();
      await originalThread.dispose();
      await pendingEditLauncher?.dispose();
    }

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");
    await expect(postOptions(card(feed(player)))).toBeVisible();
    await expect(card(feed(player)).locator('[data-action="openTeamStreamPostEditor"]')).toHaveCount(0);
    const alert = fixture.notifications.player[0];
    expect(alert).toMatchObject({ type: "team_announcement", deepLink: `bulletin:${fixture.postId()}`, read: false });
    await player.locator("#notifBellBtn").click();
    await player.locator(`#notif-${alert.id}`).click();
    const linkedPost = card(board(player).getByRole("region", { name: "Team post", exact: true }));
    await expect(linkedPost).toContainText("Bring your wristbands.");
    await expect(linkedPost.getByText("Edited", { exact: true })).toBeVisible();
    await expect(postOptions(linkedPost)).toBeVisible();
    await expect(linkedPost.locator('[data-action="openTeamStreamPostEditor"]')).toHaveCount(0);
    await expect.poll(() => alert.read).toBe(true);
    await assertNoHorizontalOverflow(player);
    await coach.bringToFront();
    await assertNoHorizontalOverflow(coach);
  } finally {
    await playerContext.close();
  }
});

test("formats Bulletin Board text and links without changing play and group mentions", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const fixture = boardFeedbackFixture({ seedPost: true, allowTags: true, authorEdits: true });
  await fixture.install(page, "coach");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const post = page.locator(`#bulletinboard [data-team-stream-post="${fixture.postId()}"]`).first();
  await choosePostOption(page, post, "Edit post");
  const dialog = page.getByRole("dialog", { name: "Edit post", exact: true });
  const message = dialog.getByRole("textbox", { name: "Message" });
  const select = async (literal) => {
    await message.focus();
    await message.evaluate((node, phrase) => {
      const start = node.value.indexOf(phrase);
      node.setSelectionRange(start, start + phrase.length);
    }, literal);
  };
  await select("Check");
  await dialog.getByRole("button", { name: "Bold", exact: true }).click();
  await select("Check");
  await dialog.getByRole("button", { name: "Italic", exact: true }).click();
  await select("Check");
  await dialog.getByRole("button", { name: "Text color", exact: true }).click();
  await dialog.getByRole("group", { name: "Text colors" }).getByRole("button", { name: "Purple" }).click();
  await select("#receivers");
  await dialog.getByRole("button", { name: "Highlight", exact: true }).click();
  await dialog.getByRole("group", { name: "Highlight colors" }).getByRole("button", { name: "Yellow" }).click();
  await select("the calls");
  await dialog.getByRole("button", { name: "Link", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Link URL" }).fill("https://coach@example.test/practice");
  await dialog.getByRole("button", { name: "Save link", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Enter an HTTP or HTTPS link." })).toBeVisible();
  await dialog.getByRole("textbox", { name: "Link URL" }).fill("https://example.test/practice");
  await dialog.getByRole("button", { name: "Save link", exact: true }).click();
  const preview = dialog.getByRole("region", { name: "Formatted preview" });
  await expect(preview.locator('[data-post-color="purple"] strong')).toHaveText("Check");
  await expect(preview.locator('[data-post-highlight="yellow"]')).toHaveText("#receivers");
  await message.fill(`🏈 ${await message.inputValue()}`);
  await expect(preview.locator('strong')).toHaveText("Check");
  fixture.loseNextEditResponse();
  await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
  await dialog.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(dialog).toBeHidden();
  const edits = fixture.writes.filter(({ action }) => action === "edit");
  expect(edits).toHaveLength(2);
  expect(edits[0]).toEqual(edits[1]);
  const copy = post.locator(".team-stream-card-copy");
  await expect(copy.locator("em strong")).toHaveText("Check");
  await expect(copy.getByRole("link", { name: "the calls" })).toHaveAttribute("href", "https://example.test/practice");
  await expect(copy.getByRole("button", { name: "@Friday Walkthrough" })).toBeVisible();
  await expect(copy.locator('[data-team-stream-tag="group"] [data-post-highlight="yellow"]')).toHaveText("#receivers");
  await assertNoHorizontalOverflow(page);
});

test("desktop Bulletin Board formatting keeps selection and survives draft, publication, and edit", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a desktop composer with synthetic accounts and files.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const uploadedAttachments = new Map();
  const fixture = boardFeedbackFixture({ allowTags: true, authorEdits: true, uploadedAttachments });
  const photo = { name: "Field map.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE9cAAAAASUVORK5CYII=", "base64") };
  const pdf = { name: "Practice notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF\n") };
  await fixture.install(page, "coach");
  await page.route((url) => url.pathname === "/api/team-stream-attachment", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const id = params.get("file");
    if (route.request().method() === "PUT") {
      const file = [photo, pdf].find(({ name }) => params.get("name") === name);
      expect(file).toBeTruthy();
      const attachment = { id, name: file.name, type: file.mimeType, size: file.buffer.length };
      uploadedAttachments.set(id, attachment);
      return route.fulfill({ json: { ok: true, attachment } });
    }
    if (params.get("post") === fixture.postId() && uploadedAttachments.get(id)?.type === photo.mimeType) {
      return route.fulfill({ contentType: photo.mimeType, body: photo.buffer });
    }
    return route.fulfill({ status: 404 });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const board = page.locator("#bulletinboard");
  await openBoardComposer(board);
  const dialog = page.locator("#teamStreamComposerOverlay").getByRole("dialog");
  const message = dialog.getByRole("textbox", { name: "Message" });
  const link = dialog.getByRole("textbox", { name: "Link URL" });
  const preview = dialog.getByRole("region", { name: "Formatted preview" });
  const files = dialog.getByRole("list", { name: "Attached files" });
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const expectPanelFits = () => expect.poll(() => dialog.evaluate((panel) => {
    const overlay = panel.parentElement;
    const { paddingBottom } = getComputedStyle(overlay);
    return panel.getBoundingClientRect().bottom <= overlay.getBoundingClientRect().bottom - parseFloat(paddingBottom) + 1;
  })).toBe(true);
  const select = (literal, caret = false) => message.evaluate((element, { literal, caret }) => {
    element.focus();
    const start = element.value.indexOf(literal);
    if (start < 0) throw new Error("Missing selection " + literal);
    element.setSelectionRange(start, caret ? start : start + literal.length, caret ? "none" : "backward");
  }, { literal, caret });
  const selection = () => message.evaluate((element) => element.value.slice(element.selectionStart, element.selectionEnd));

  const href = "https://example.test/preparation/week-7";
  const bullets = button("Bulleted list");
  const instructions = "Exchange steps\n\nLandmark by cone";
  await message.fill("Check footwork and audit link.\n" + instructions);
  await select(instructions);
  await bullets.click();
  await expect(preview).toContainText("• Exchange steps");
  await expect(preview).toContainText("• Landmark by cone");
  await expect(bullets).toHaveAttribute("aria-pressed", "true");
  await expect(message).toBeFocused();
  await bullets.press("Enter");
  await expect(preview).toBeHidden();
  expect(await selection()).toBe(instructions);
  await select("Check");
  await message.press("Control+b");
  await expect(button("Bold")).toHaveAttribute("aria-pressed", "true");
  await expect(message).toBeFocused();
  expect(await selection()).toBe("Check");
  await select("audit link");
  await message.press("Control+k");
  await expect(link).toBeFocused();
  await link.fill(href);
  await link.press("Enter");
  await expect(message).toBeFocused();
  await select("audit");
  await message.press("Control+i");
  await expect(preview.locator(".team-post-link em")).toHaveText("audit");
  await select("audit link");
  await message.press("Control+k");
  await expect(link).toHaveValue(href);
  await page.keyboard.press("Escape");
  await expect(message).toBeFocused();
  expect(await selection()).toBe("audit link");
  expect(await message.evaluate((element) => element.selectionDirection)).toBe("backward");
  await select("link", true);
  await message.press("Control+k");
  await expect(link).toHaveValue(href);
  await button("Cancel").click();
  expect(await selection()).toBe("");

  await select("Check");
  await button("Text color").click();
  const colors = dialog.getByRole("group", { name: "Text colors" });
  await expect(colors.getByRole("button", { name: "Blue" })).toBeFocused();
  await select("footwork");
  await expect(colors).toBeHidden();
  await button("Text color").click();
  await colors.getByRole("button", { name: "Green" }).press("Enter");
  await expect(message).toBeFocused();
  await expect(preview.locator("[data-post-color=green]")).toHaveText("footwork");

  const mentions = dialog.locator("#teamStreamComposerMentions");
  async function chooseMention(prefix, label) {
    await message.fill((await message.inputValue()) + prefix);
    const option = mentions.getByRole("button", { name: label });
    await expect(option).toBeVisible();
    const id = await option.getAttribute("id");
    const index = Number(id.split("-").at(-1));
    for (let step = 0; step <= index; step++) await message.press("ArrowDown");
    await expect(message).toHaveAttribute("aria-activedescendant", id);
    await message.press("Enter");
    await expect(message).toBeFocused();
  }
  await chooseMention("\nStudy @Friday", /Friday Walkthrough/);
  await chooseMention("with #rece", /Receivers/i);
  await select("#receivers");
  await button("Highlight").click();
  await dialog.getByRole("group", { name: "Highlight colors" }).getByRole("button", { name: "Yellow" }).click();
  const beforeBullets = await message.inputValue();
  await select(beforeBullets);
  await bullets.click();
  const copy = beforeBullets.split("\n").map((line) => line ? "• " + line : line).join("\n");
  await expect(message).toHaveValue(copy);
  await expect(preview.locator("strong")).toHaveText("Check");
  await expect(preview.locator(".team-post-link em")).toHaveText("audit");
  await expect(preview.locator("[data-post-highlight=yellow]")).toHaveText("#receivers");
  await dialog.locator('input[type="file"]').setInputFiles([photo, pdf]);
  await expect(dialog.getByRole("status").filter({ hasText: "2 of 4 files ready" })).toBeVisible();
  await button("Close team post composer").click();
  await expect(dialog).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await goToTab(page, "bulletinboard");
  await openBoardComposer(board);
  await expect(message).toHaveValue(copy);
  await expect(files).toContainText(photo.name);
  await expect(files).toContainText(pdf.name);
  await expect(preview.locator("strong")).toHaveText("Check");
  await expect(preview.locator("[data-post-color=green]")).toHaveText("footwork");
  await expect(preview.locator("[data-post-highlight=yellow]")).toHaveText("#receivers");
  await expect(preview.locator(".team-post-link em")).toHaveText("audit");
  await expectPanelFits();
  await page.screenshot({ path: testInfo.outputPath("bulletin-format-draft.png"), animations: "disabled", scale: "css" });

  await button("Post to Bulletin Board").click();
  await expect(dialog).toBeHidden();
  const published = fixture.writes[0];
  expect(published.body).toBe(copy);
  expect(published.mentions).toMatchObject([{ kind: "practice", id: PRACTICE.id }]);
  expect(published.tags).toMatchObject([{ kind: "group", id: TAGGED_GROUP.id }]);
  expect(published.attachments).toEqual(Array.from(uploadedAttachments, ([id]) => ({ id })));
  const card = board.locator('[data-team-stream-post="' + fixture.postId() + '"]').first();
  const content = card.locator(".team-stream-card-copy");
  await expect(content.locator("strong")).toHaveText("Check");
  await expect(content).toContainText("• Exchange steps");
  await expect(content.getByRole("link", { name: "audit link" })).toHaveAttribute("href", href);
  await expect(content.getByRole("button", { name: "@Friday Walkthrough" })).toBeVisible();
  await expect(content.locator("[data-team-stream-tag=group] [data-post-highlight=yellow]")).toHaveText("#receivers");
  await expect.poll(() => card.getByRole("img", { name: photo.name }).evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByRole("link", { name: "Download " + pdf.name })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("bulletin-format-published.png"), animations: "disabled", scale: "css" });

  await page.setViewportSize({ width: 1180, height: 680 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await choosePostOption(page, card, "Edit post");
  await expect(message).toHaveValue(copy);
  await expect(files).toContainText(photo.name);
  await expect(files).toContainText(pdf.name);
  await expect(preview.locator(".team-post-link em")).toHaveText("audit");
  await select(copy);
  await expect(bullets).toHaveAttribute("aria-pressed", "true");
  await bullets.press("Enter");
  await expect(message).toHaveValue(beforeBullets);
  await bullets.click();
  await expect(message).toHaveValue(copy);
  await expectPanelFits();
  await page.screenshot({ path: testInfo.outputPath("bulletin-format-edit-dark.png"), animations: "disabled", scale: "css" });
  await select("link", true);
  await message.press("Control+k");
  await button("Remove link").click();
  await expect(message).toBeFocused();
  await expect(preview.locator(".team-post-link")).toHaveCount(0);
  await expect(preview.locator("em")).toHaveText("audit");
  await select("footwork");
  await button("Clear formatting").click();
  await expect(preview.locator("[data-post-color=green]")).toHaveCount(0);
  await button("Remove " + pdf.name).press("Enter");
  await expect(button("Remove " + photo.name)).toBeFocused();
  await button("Save changes").click();
  await expect(dialog).toBeHidden();
  await expect(content.getByRole("link", { name: "audit link" })).toHaveCount(0);
  await expect(content.locator("em")).toHaveText("audit");
  await expect(content.getByRole("button", { name: "@Friday Walkthrough" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Download " + pdf.name })).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Download " + photo.name })).toBeVisible();
});

test("confirms important posts and gives staff a private mobile follow-up list", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(80_000);
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const finishFirstSave = Promise.withResolvers();
  const firstCopy = "Friday arrival instructions. " + "Allow enough time to check in and change before warmups. ".repeat(7) + "Meet at the east gate.";
  const revisedCopy = "Correction. Meet at the west gate at 3:15 on Friday.";
  const confirms = [];
  const confirmed = new Set();
  const postWrites = [];
  let lostReply = false;
  let confirmationsUnavailable = true;
  let post = null;

  async function install(page, role) {
    const member = SESSION_USER[role];
    const canPublish = role === "coach";
    const card = () => post && { ...post, canEdit: canPublish,
      ...(!canPublish && post.requiresAcknowledgment ? { acknowledged: confirmed.has(post.revision) } : {}) };
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: member },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      const result = { ok: true, seasonId: SEASON, canPublish };
      const release = { releaseRevision: "a".repeat(64) };
      if (request.method() === "POST") {
        expect(canPublish).toBe(true);
        const body = request.postDataJSON();
        expect(body).toMatchObject({ expectedActor: member, expectedTeamId: "team-e2e", seasonId: SEASON, notifyTeam: false });
        postWrites.push(body);
        if (body.action === "edit") {
          expect(body.expectedRevision).toBe(post.revision);
          post = { ...post, body: body.body, revision: post.revision + 1, editedAt: post.createdAt + post.revision + 1 };
          if (body.requiresAcknowledgment === true) post.requiresAcknowledgment = true;
          if (body.requiresAcknowledgment === false) delete post.requiresAcknowledgment;
          return route.fulfill({ json: { ...result, post: card(), appliedRevision: post.revision } });
        }
        expect(body.requiresAcknowledgment).toBe(true);
        post = { id: body.id, body: body.body, authorName: "Fixture coach", createdAt: 1796563200,
          plays: [], mentions: [], revision: 0, requiresAcknowledgment: true };
        return route.fulfill({ status: 201, json: { ...result, post: card() } });
      }
      if (params.has("catalog")) return route.fulfill({ json: { ...result, ...release, plays: [], practices: [] } });
      if (params.has("tags")) return route.fulfill({ json: { ...result, revision: "b".repeat(64), tags: [] } });
      if (params.has("post")) {
        expect(params.get("post")).toBe(post.id);
        return route.fulfill({ json: { ...result, ...release, post: card(), editTags: [] } });
      }
      return route.fulfill({ json: { ...result, posts: [card()].filter(Boolean), nextCursor: null } });
    });
    await page.route(/\/api\/team-post-acknowledgment(?:\?|$)/, async (route) => {
      const request = route.request();
      expect(request.headers()["x-bc-expected-actor"]).toBe(member);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      const result = { ok: true, postId: post.id, seasonId: SEASON, revision: post.revision };
      if (request.method() === "POST") {
        expect(canPublish).toBe(false);
        const body = request.postDataJSON();
        expect(body).toMatchObject({ postId: post.id, revision: post.revision, seasonId: SEASON,
          expectedActor: member, expectedTeamId: "team-e2e" });
        confirms.push(body);
        await finishFirstSave.promise;
        confirmed.add(body.revision);
        if (!lostReply) {
          lostReply = true;
          return route.fulfill({ status: 503, json: { ok: false, error: "Fixture confirmation response lost after saving." } });
        }
        return route.fulfill({ json: { ...result, acknowledged: true } });
      }
      expect(canPublish).toBe(true);
      expect(new URL(request.url()).searchParams.get("post")).toBe(post.id);
      if (confirmationsUnavailable) {
        confirmationsUnavailable = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture confirmations temporarily unavailable." } });
      }
      return route.fulfill({ json: { ...result, players: [
        { id: SESSION_USER.player, label: "Riley Smith", acknowledged: confirmed.has(post.revision) },
        { id: "other-team-member", label: "Jordan Lane", acknowledged: false },
      ] } });
    });
  }

  const board = (page) => page.locator("#bulletinboard");
  const feed = (page) => board(page).getByRole("region", { name: "Team posts", exact: true });
  const detail = (page) => board(page).getByRole("region", { name: "Team post", exact: true });
  const home = (page) => page.locator("#teamStreamHome");
  const card = (region) => region.locator(`[data-team-stream-post="${post.id}"]`);
  const button = (region, name) => region.getByRole("button", { name, exact: true });
  const toggle = (dialog) => dialog.getByRole("checkbox", { name: "Require players to confirm they’ve read this", exact: true });
  const roster = coach.getByRole("dialog", { name: "Read confirmations", exact: true });
  const group = (name) => roster.locator(`[data-post-acknowledgment-group="${name}"]`);
  const edit = coach.getByRole("dialog", { name: "Edit post", exact: true });

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await openBoardComposer(board(coach));
    const create = coach.getByRole("dialog", { name: "New team post", exact: true });
    await expect(toggle(create)).not.toBeChecked();
    await create.getByRole("textbox", { name: "Message" }).fill(firstCopy);
    await toggle(create).check();
    await button(create, "Close team post composer").click();
    await openBoardComposer(board(coach));
    await expect(toggle(create)).toBeChecked();
    await expect(create.getByRole("checkbox", { name: "Notify team", exact: true })).not.toBeChecked();
    await button(create, "Post to Bulletin Board").click();
    await expect.poll(() => post?.id).toBeTruthy();
    await expect(create).toBeHidden();
    const staffPost = card(feed(coach));
    const viewConfirmations = button(staffPost, "View confirmations");
    const closeConfirmations = button(roster, "Close read confirmations");
    await viewConfirmations.press("Enter");
    await expect(closeConfirmations).toBeFocused();
    await expect(roster.getByText("Fixture confirmations temporarily unavailable.")).toBeVisible();
    await button(roster, "Retry").press("Enter");
    await expect(group("pending").getByText("Riley Smith", { exact: true })).toBeVisible();
    await expect(group("pending").getByText("Jordan Lane", { exact: true })).toBeVisible();
    await expect(closeConfirmations).toBeFocused();
    if (!hasTouch) await coach.screenshot({ path: testInfo.outputPath("read-confirmation-roster-recovered.png"), scale: "css", animations: "disabled" });
    await coach.keyboard.press("Escape");
    await expect(roster).toBeHidden();
    await expect(viewConfirmations).toBeFocused();

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");
    const preview = card(feed(player));
    await expect(preview.getByText("Read confirmation requested", { exact: true })).toBeVisible();
    await expect(button(preview, "I’ve read this")).toHaveCount(0);
    await button(preview, "Read post").click();
    const fullPost = card(detail(player));
    await expect(fullPost).toContainText("Meet at the east gate.");
    await expect(button(fullPost, "View confirmations")).toHaveCount(0);
    await button(fullPost, "I’ve read this").click();
    await expect.poll(() => confirms.length).toBe(1);
    await expect(button(fullPost, "Saving…")).toBeVisible();
    expect(confirmed.size).toBe(0);
    finishFirstSave.resolve();
    await button(fullPost, "Retry confirmation").press("Enter");
    await expect(button(fullPost, "Read confirmed")).toBeVisible();
    await expect(button(fullPost, "Read confirmed")).toBeFocused();
    expect(confirms[1]).toEqual(confirms[0]);
    expect(confirmed.size).toBe(1);
    await assertNoHorizontalOverflow(player);

    await viewConfirmations.click();
    await expect(group("confirmed").getByText("Riley Smith", { exact: true })).toBeVisible();
    await expect(group("pending").getByText("Jordan Lane", { exact: true })).toBeVisible();
    await roster.getByRole("button", { name: /Close/ }).click();
    await choosePostOption(coach, staffPost, "Edit post");
    await expect(toggle(edit)).toBeChecked();
    await edit.getByRole("textbox", { name: "Message" }).fill(revisedCopy);
    await button(edit, "Save changes").click();
    await expect(staffPost).toContainText(revisedCopy);
    await viewConfirmations.click();
    await expect(group("pending").getByText("Riley Smith", { exact: true })).toBeVisible();
    await roster.getByRole("button", { name: /Close/ }).click();

    await player.reload({ waitUntil: "domcontentloaded" });
    await goToTab(player, "dashboard");
    const homeCard = card(home(player));
    await expect(homeCard).toContainText(revisedCopy);
    await button(homeCard, "I’ve read this").click();
    await expect(button(homeCard, "Read confirmed")).toBeVisible();
    expect(confirms.map(({ revision }) => revision)).toEqual([0, 0, 1]);

    await choosePostOption(coach, staffPost, "Edit post");
    await toggle(edit).uncheck();
    await button(edit, "Save changes").click();
    await expect(viewConfirmations).toHaveCount(0);
    expect(postWrites.map(({ requiresAcknowledgment }) => requiresAcknowledgment)).toEqual([true, true, false]);
    await player.reload({ waitUntil: "domcontentloaded" });
    await goToTab(player, "bulletinboard");
    await expect(card(feed(player))).toContainText(revisedCopy);
    await expect(button(card(feed(player)), "I’ve read this")).toHaveCount(0);
    await expect(button(card(feed(player)), "Read confirmed")).toHaveCount(0);
  } finally {
    finishFirstSave.resolve();
    await playerContext.close();
  }
});

test("assigns a practice play review from Bulletin Board and shows private checklist progress", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(80_000);
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const finishFirstSave = Promise.withResolvers();
  const cards = [RELEASED_CARDS[1], RELEASED_CARDS[0]];
  const marks = [];
  const confirmed = new Set();
  const presentations = [];
  let post = null;
  let replyLost = false;
  let progressUnavailable = true;

  async function install(page, role) {
    const member = SESSION_USER[role];
    const canPublish = role === "coach";
    const card = () => post && { ...post, canEdit: canPublish,
      playReview: { ...post.playReview, ...(canPublish ? {} : { completedPlayIds: [...confirmed] }) } };
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: member },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      const scope = { ok: true, seasonId: SEASON, canPublish, releaseRevision: "a".repeat(64) };
      if (request.method() === "POST") {
        expect(canPublish).toBe(true);
        const body = request.postDataJSON();
        expect(body).toMatchObject({ body: "", expectedActor: member, expectedTeamId: "team-e2e", seasonId: SEASON,
          playIds: [], mentions: [], playReview: { dueDate: "2026-12-19", practiceId: PRACTICE.id } });
        post = { id: body.id, body: "", authorName: "Fixture coach", createdAt: 1796563200, revision: 0,
          plays: [], mentions: [], playReview: { version: 0, dueDate: body.playReview.dueDate,
            practiceId: PRACTICE.id, practiceLabel: PRACTICE.label, items: cards } };
        return route.fulfill({ status: 201, json: { ...scope, post: card() } });
      }
      if (params.has("catalog")) {
        const query = (params.get("q") || "").toLowerCase();
        return route.fulfill({ json: { ...scope, plays: cards.filter(({ label }) => label.toLowerCase().includes(query)),
          practices: PRACTICE.label.toLowerCase().includes(query) ? [PRACTICE] : [] } });
      }
      if (params.has("tags")) return route.fulfill({ json: { ...scope, revision: "b".repeat(64), tags: [] } });
      if (params.has("presentation")) {
        expect(params.get("post")).toBe(post.id);
        expect(params.get("review")).toBe("1");
        presentations.push(params.get("play"));
        return route.fulfill({ json: { ...scope, title: PRACTICE.label,
          plays: cards.map(({ id }) => RELEASED_PLAYS.find(({ mediaId }) => mediaId === id)),
          startIndex: Math.max(0, cards.findIndex(({ id }) => id === params.get("play"))) } });
      }
      if (params.has("post")) {
        expect(params.get("post")).toBe(post.id);
        return route.fulfill({ json: { ...scope, post: card(), editTags: [] } });
      }
      return route.fulfill({ json: { ...scope, posts: [card()].filter(Boolean), nextCursor: null } });
    });
    await page.route(/\/api\/team-play-review(?:\?|$)/, async (route) => {
      const request = route.request();
      expect(request.headers()["x-bc-expected-actor"]).toBe(member);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      const scope = { ok: true, postId: post.id, seasonId: SEASON, version: 0 };
      if (request.method() === "POST") {
        expect(canPublish).toBe(false);
        const body = request.postDataJSON();
        expect(body).toMatchObject({ postId: post.id, seasonId: SEASON, version: 0,
          expectedTeamId: "team-e2e", expectedActor: member });
        expect(cards.map(({ id }) => id)).toContain(body.playId);
        marks.push(body);
        await finishFirstSave.promise;
        confirmed.add(body.playId);
        if (!replyLost) {
          replyLost = true;
          return route.fulfill({ status: 503, json: { ok: false, error: "Fixture response lost after marking review." } });
        }
        return route.fulfill({ json: { ...scope, playId: body.playId } });
      }
      expect(canPublish).toBe(true);
      expect(new URL(request.url()).searchParams.get("post")).toBe(post.id);
      if (progressUnavailable) {
        progressUnavailable = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture progress temporarily unavailable." } });
      }
      return route.fulfill({ json: { ...scope, itemCount: cards.length, players: [
        { id: SESSION_USER.player, label: "Riley Smith", completedCount: confirmed.size },
        { id: "other-team-player", label: "Jordan Lane", completedCount: 0 },
      ] } });
    });
  }

  const board = (page) => page.locator("#bulletinboard");
  const review = (region) => region.locator(`[data-team-stream-post="${post.id}"] [data-team-play-review]`);
  const roster = coach.getByRole("dialog", { name: "Play review progress", exact: true });
  const group = (name) => roster.locator(`[data-play-review-group="${name}"]`);
  const button = (region, name) => region.getByRole("button", { name, exact: true });

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await openBoardComposer(board(coach));
    const composer = coach.getByRole("dialog", { name: "New team post", exact: true });
    await composer.getByRole("checkbox", { name: "Assign play review", exact: true }).check();
    await composer.getByLabel("Review due date", { exact: true }).fill("2026-12-19");
    await composer.getByRole("combobox", { name: "Review source", exact: true }).selectOption("practice");
    await composer.getByLabel("Find a practice for review", { exact: true }).fill("Friday");
    await composer.getByRole("combobox", { name: "Practice to review", exact: true }).selectOption(PRACTICE.id);
    await button(composer, "Post to Bulletin Board").click();
    await expect.poll(() => post?.id).toBeTruthy();
    const staffReview = review(board(coach).getByRole("region", { name: "Team posts", exact: true }));
    const staffProgress = button(staffReview, "View review progress");
    const closeProgress = button(roster, "Close play review progress");
    await expect(staffReview).toContainText(PRACTICE.label);
    await staffProgress.press("Enter");
    await expect(closeProgress).toBeFocused();
    await expect(roster.getByText("Fixture progress temporarily unavailable.")).toBeVisible();
    await button(roster, "Retry").press("Enter");
    await expect(group("not-started")).toContainText("Riley Smith");
    await expect(closeProgress).toBeFocused();
    if (!hasTouch) await coach.screenshot({ path: testInfo.outputPath("play-review-roster-recovered.png"), scale: "css", animations: "disabled" });
    await coach.keyboard.press("Escape");
    await expect(roster).toBeHidden();
    await expect(staffProgress).toBeFocused();

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "dashboard");
    const home = review(player.locator("#teamStreamHome"));
    await expect(home.locator("time")).toHaveAttribute("datetime", "2026-12-19");
    await button(home, "Open play review").click();
    const detail = review(board(player).getByRole("region", { name: "Team post", exact: true }));
    const progress = detail.locator("[data-play-review-progress]");
    await expect(progress).toHaveText("0 of 2 plays reviewed");
    await expect(button(detail, "View review progress")).toHaveCount(0);
    const rows = detail.locator("[data-play-review-row]");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("data-play-review-row", cards[0].id);
    await expect(rows.last()).toHaveAttribute("data-play-review-row", cards[1].id);
    await button(detail, `Study ${cards[1].label}`).click();
    const presenter = player.locator("#playPresentationOverlay");
    await expect(presenter).toBeVisible();
    expect(presentations).toEqual([cards[1].id]);
    await presenter.getByRole("button", { name: "Back to Bulletin Board", exact: true }).click();
    await expect(presenter).toBeHidden();
    const first = detail.locator(`[data-play-review-item="${cards[0].id}"]`);
    const second = detail.locator(`[data-play-review-item="${cards[1].id}"]`);
    await first.press("Enter");
    await expect(first).toHaveText("Saving…");
    await expect(second).toHaveText("Mark reviewed");
    finishFirstSave.resolve();
    await expect(first).toHaveText("Retry review");
    await first.press("Enter");
    await expect(first).toHaveText("Reviewed");
    await expect(first).toBeFocused();
    await expect(progress).toHaveText("1 of 2 plays reviewed");
    expect(marks[0]).toEqual(marks[1]);
    await staffProgress.click();
    await expect(group("in-progress")).toContainText("Riley Smith");
    await roster.getByRole("button", { name: /Close/ }).click();
    await second.click();
    await expect(second).toHaveText("Reviewed");
    await expect(detail).toContainText("Review complete");
    await staffProgress.click();
    await expect(group("completed")).toContainText("Riley Smith");
    await expect(group("not-started")).toContainText("Jordan Lane");
    await assertNoHorizontalOverflow(player);
  } finally {
    finishFirstSave.resolve();
    await playerContext.close();
  }
});

test("publishes team polls, changes a vote, and reveals aggregate results after close", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(80_000);
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const saveVote = Promise.withResolvers();
  const question = "What should we review first?";
  const options = ["Red-zone passing", "Goal-line runs", "Third downs"];
  const closeInput = "2026-12-11T18:30";
  const closesAt = await coach.evaluate((value) => Date.parse(value) / 1000, closeInput);
  const voteAttempts = [];
  const receipts = new Map();
  let post = null;
  let closed = false;
  let ballot = { optionIndex: null, revision: 0 };
  let loseReply = true;

  async function install(page, role) {
    const member = SESSION_USER[role];
    const canPublish = role === "coach";
    const poll = () => ({ ...post.poll, closed, canVote: !canPublish && !closed,
      ...(!canPublish ? { myVote: ballot } : {}),
      ...(closed ? { results: { total: Number(ballot.optionIndex !== null), counts: options.map((_, i) => Number(ballot.optionIndex === i)) } } : {}) });
    const card = () => post && { ...post, canEdit: canPublish, poll: poll() };
    await page.clock.install({ time: new Date((closesAt - 600) * 1000) });
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: member },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      const scope = { ok: true, seasonId: SEASON, canPublish, releaseRevision: "a".repeat(64) };
      if (request.method() === "POST") {
        expect(canPublish).toBe(true);
        const body = request.postDataJSON();
        expect(body).toMatchObject({ body: "", expectedActor: member, expectedTeamId: "team-e2e", seasonId: SEASON,
          poll: { question, options, closesAt, resultsVisibility: "after_close" } });
        post = { id: body.id, body: "", authorName: "Fixture coach", createdAt: 1796681100, revision: 0, plays: [], mentions: [], poll: body.poll };
        return route.fulfill({ status: 201, json: { ...scope, post: card() } });
      }
      if (params.has("catalog")) return route.fulfill({ json: { ...scope, plays: [], practices: [] } });
      if (params.has("tags")) return route.fulfill({ json: { ...scope, revision: "b".repeat(64), tags: [] } });
      if (params.has("post")) {
        expect(params.get("post")).toBe(post.id);
        return route.fulfill({ json: { ...scope, post: card(), editTags: [] } });
      }
      return route.fulfill({ json: { ...scope, posts: [card()].filter(Boolean), nextCursor: null } });
    });
    await page.route(/\/api\/team-poll(?:\?|$)/, async (route) => {
      const request = route.request();
      expect(request.headers()["x-bc-expected-actor"]).toBe(member);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      const scope = { ok: true, postId: post.id, seasonId: SEASON };
      if (request.method() === "GET") {
        expect(new URL(request.url()).searchParams.get("post")).toBe(post.id);
        return route.fulfill({ json: { ...scope, poll: poll() } });
      }
      expect(canPublish).toBe(false);
      const body = request.postDataJSON();
      expect(body).toMatchObject({ postId: post.id, seasonId: SEASON, expectedActor: member, expectedTeamId: "team-e2e" });
      expect(body.operationId).toMatch(/^[\da-f]{8}-[\da-f-]{27}$/i);
      voteAttempts.push(body);
      await saveVote.promise;
      const receipt = receipts.get(body.operationId);
      if (receipt) return route.fulfill({ json: { ...scope, appliedRevision: receipt, poll: poll() } });
      expect(closed).toBe(false);
      expect(body.expectedRevision).toBe(ballot.revision);
      ballot = { optionIndex: body.optionIndex, revision: ballot.revision + 1 };
      receipts.set(body.operationId, ballot.revision);
      if (loseReply) {
        loseReply = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture response lost after saving vote." } });
      }
      return route.fulfill({ json: { ...scope, appliedRevision: ballot.revision, poll: poll() } });
    });
  }

  const board = (page) => page.locator("#bulletinboard");
  const postedPoll = (region) => region.locator(`[data-team-stream-post="${post.id}"] [data-team-poll]`);
  const option = (poll, index) => poll.locator(`[data-team-poll-option="${index}"]`);
  const totals = (poll) => poll.locator("[data-team-poll-results]");
  const button = (region, name) => region.getByRole("button", { name, exact: true });

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await openBoardComposer(board(coach));
    const composer = coach.getByRole("dialog", { name: "New team post", exact: true });
    await composer.getByRole("checkbox", { name: "Add a poll", exact: true }).check();
    await composer.getByRole("textbox", { name: "Poll question", exact: true }).fill(question);
    for (const [index, label] of options.entries()) {
      await composer.getByRole("textbox", { name: new RegExp(`^Option ${index + 1}(?: \\(optional\\))?$`) }).fill(label);
    }
    await composer.getByLabel("Poll closes", { exact: true }).fill(closeInput);
    await composer.getByRole("combobox", { name: "Show results", exact: true }).selectOption("after_close");
    await button(composer, "Post to Bulletin Board").click();
    await expect.poll(() => post?.id).toBeTruthy();
    const staffPoll = postedPoll(board(coach).getByRole("region", { name: "Team posts", exact: true }));
    await expect(staffPoll).toContainText(question);
    await expect(totals(staffPoll)).toHaveText("Results appear when voting closes.");
    await expect(staffPoll.locator("button[data-team-poll-option]")).toHaveCount(0);

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "dashboard");
    const homePoll = postedPoll(player.locator("#teamStreamHome"));
    await expect(homePoll).toContainText(question);
    await goToTab(player, "bulletinboard");
    const playerPoll = postedPoll(board(player).getByRole("region", { name: "Team posts", exact: true }));
    await option(playerPoll, 0).press("Enter");
    await expect(option(playerPoll, 0)).toHaveAttribute("aria-pressed", "true");
    expect(ballot.optionIndex).toBeNull();
    saveVote.resolve();
    await button(playerPoll, "Retry vote").press("Enter");
    await expect(button(playerPoll, "Retry vote")).toBeHidden();
    await expect(option(playerPoll, 0)).toHaveAttribute("aria-pressed", "true");
    await expect(option(playerPoll, 0)).toBeFocused();
    expect(voteAttempts[1]).toEqual(voteAttempts[0]);
    await option(playerPoll, 1).press("Enter");
    await expect.poll(() => ballot).toEqual({ optionIndex: 1, revision: 2 });
    await expect(option(playerPoll, 0)).toHaveAttribute("aria-pressed", "false");
    await expect(option(playerPoll, 1)).toHaveAttribute("aria-pressed", "true");
    await expect(totals(playerPoll)).toHaveText("Results appear when voting closes.");

    closed = true;
    await player.bringToFront();
    const remaining = await player.evaluate((deadline) => deadline * 1000 - Date.now(), closesAt);
    await player.clock.fastForward(remaining + 1000);
    await expect(playerPoll).toContainText("Poll closed");
    await expect(totals(playerPoll)).toHaveText("1 vote");
    await expect(option(playerPoll, 1)).toBeDisabled();
    await expect(option(playerPoll, 1)).toContainText("100%");
    await expect(option(playerPoll, 1)).toBeFocused();
    if (!hasTouch) await player.screenshot({ path: testInfo.outputPath("poll-closed-without-reload.png"), scale: "css", animations: "disabled" });
    await coach.reload({ waitUntil: "domcontentloaded" });
    await goToTab(coach, "bulletinboard");
    await expect(totals(staffPoll)).toHaveText("1 vote");
    expect(voteAttempts).toHaveLength(3);
    await assertNoHorizontalOverflow(player);
  } finally {
    saveVote.resolve();
    await playerContext.close();
  }
});

test("publishes a practice event and opens its calendar and presentation from the player feed", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(75_000);
  const ordinary = { id: "18067d12-bad4-4af1-9eaa-c4d19d1f0f26", authorName: "Fixture coach", createdAt: 1796563180,
    body: "This is a regular team post.", plays: [], mentions: [] };
  const event = { kind: "practice", title: "Friday film and walkthrough", date: PRACTICE.date, startTime: "15:30",
    endDate: PRACTICE.date, endTime: "17:00", timeZone: "America/New_York", location: "Field 2, north gate", practiceId: PRACTICE.id };
  const note = "Bring your playbook and wristband.";
  const published = Promise.withResolvers();
  const writes = [];
  const calendarRequests = [];
  const presentationRequests = [];
  let post;

  async function install(page, role) {
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: SESSION_USER[role] },
    } }));
    await page.context().route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ role, body });
        await published.promise;
        post = { id: body.id, authorName: "Fixture coach", createdAt: 1796563200, body: body.body, plays: [], mentions: [],
          event: { ...body.event, practiceAvailable: true } };
        return route.fulfill({ status: 201, json: { ok: true, post } });
      }
      if (params.get("calendar") === "1") {
        calendarRequests.push({ role, post: params.get("post") });
        return route.fulfill({ contentType: "text/calendar; charset=utf-8", headers: {
          "Content-Disposition": 'attachment; filename="friday-walkthrough.ics"',
        }, body: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n" });
      }
      if (params.get("catalog") === "1") {
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: "a".repeat(64), plays: [], practices: [PRACTICE] } });
      }
      if (params.get("presentation") === "1") {
        presentationRequests.push({ role, post: params.get("post"), practice: params.get("practice") });
        return route.fulfill({ json: { ok: true, title: PRACTICE.label, plays: RELEASED_PLAYS.slice(0, 2), startIndex: 0 } });
      }
      const canPublish = role === "coach";
      if (params.get("post")) {
        const selected = [post, ordinary].find((item) => item?.id === params.get("post"));
        const thread = params.get("thread") ? { messages: [], nextCursor: null, canAsk: true, canComment: true } : undefined;
        return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish, post: selected, thread } });
      }
      return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish, posts: [post, ordinary].filter(Boolean), nextCursor: null } });
    });
  }

  const board = (page) => page.locator("#bulletinboard");
  const feed = (page) => board(page).getByRole("region", { name: "Team posts", exact: true });
  const button = (root, name) => root.getByRole("button", { name, exact: typeof name === "string" });
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block", acceptDownloads: true });
  const player = await playerContext.newPage();
  coach.setDefaultTimeout(10_000);
  player.setDefaultTimeout(10_000);

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await openBoardComposer(board(coach));
    const composer = coach.getByRole("dialog", { name: "New team post", exact: true });
    await composer.getByRole("textbox", { name: "Message" }).fill(note);
    await button(composer, "Add event").click();
    const publish = composer.locator("#teamStreamComposerPublish");
    await expect(publish).toBeDisabled();
    await composer.getByRole("combobox", { name: "Event type", exact: true }).selectOption(event.kind);
    await composer.getByRole("combobox", { name: "Published practice", exact: true }).selectOption(PRACTICE.id);
    await composer.getByLabel("Event title", { exact: true }).fill(event.title);
    await composer.getByLabel("Event date", { exact: true }).fill(event.date);
    await composer.getByLabel("Start time", { exact: true }).fill(event.startTime);
    await composer.getByLabel(/^End date/).fill(event.endDate);
    await composer.getByLabel("End time", { exact: true }).fill(event.endTime);
    await composer.getByLabel(/^Time zone\b/).fill(event.timeZone);
    await composer.getByLabel(/^Location/).fill(event.location);
    try {
      await publish.click();
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toMatchObject({ role: "coach", body: { body: note,
        event: { ...event, endDate: "" }, releaseRevision: "a".repeat(64), notifyTeam: false } });
      const pending = feed(coach).locator(`[data-team-stream-post="${writes[0].body.id}"][data-team-stream-pending="true"]`);
      await expect(pending.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
      await expect(pending.getByRole("link", { name: "Add to calendar", exact: true })).toHaveCount(0);
    } finally {
      published.resolve();
    }
    await expect(composer).toBeHidden();
    await expect(feed(coach).locator(`[data-team-stream-post="${writes[0].body.id}"]`)).not.toHaveAttribute("data-team-stream-pending", "true");

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");
    await expect(button(board(player), "Create")).toHaveCount(0);
    const card = feed(player).locator(`[data-team-stream-post="${post.id}"]`);
    await expect(card).toHaveAttribute("data-team-stream-card-kind", "event");
    await expect(card.locator(".team-stream-post-type")).toHaveText("Calendar event");
    const eventCard = card.locator("[data-team-stream-event]");
    await expect(eventCard.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
    await expect(eventCard.locator("time").first()).toHaveAttribute("datetime", event.date);
    await expect(eventCard.getByText(event.location, { exact: true })).toBeVisible();
    await expect(card.getByText(note, { exact: true })).toBeVisible();
    const ordinaryCard = feed(player).locator(`[data-team-stream-post="${ordinary.id}"]`);
    await expect(ordinaryCard).toContainText(ordinary.body);
    await expect(ordinaryCard.getByRole("link", { name: /calendar/i })).toHaveCount(0);

    const add = eventCard.getByRole("link", { name: "Add to calendar", exact: true });
    await expect(eventCard.getByRole("link", { name: "Add to Google Calendar", exact: true }))
      .toHaveAttribute("href", `/api/team-stream?post=${post.id}&calendar=1&provider=google`);
    // Playwright's WebKit does not surface this cross-tab handoff as a download on the opener.
    const savedFile = testInfo.project.use.browserName === "webkit" ? null : player.waitForEvent("download");
    const [download] = await Promise.all([savedFile, add.click()]);
    if (download) expect(download.suggestedFilename()).toBe("friday-walkthrough.ics");
    await expect.poll(() => calendarRequests).toEqual([{ role: "player", post: post.id }]);
    await expect(eventCard).toBeVisible();

    await button(eventCard, "Open published practice").click();
    const presenter = player.locator("#playPresentationOverlay");
    await expect(presenter.locator("#playPresentationTitle")).toContainText("Buck Sweep");
    await presenter.locator("#playPresentationClose").click();
    expect(presentationRequests).toEqual([{ role: "player", post: post.id, practice: PRACTICE.id }]);
    await expect(eventCard).toBeVisible();
    await expect(ordinaryCard).toBeVisible();
    await assertNoHorizontalOverflow(player);

    await player.goto(`/?${new URLSearchParams({ push: `bulletin:${post.id}` })}`, { waitUntil: "domcontentloaded" });
    const linked = board(player).getByRole("region", { name: "Team post", exact: true });
    await expect(linked.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
    await expect(linked.getByRole("link", { name: "Add to calendar", exact: true })).toBeVisible();
    await expect(linked.getByText(note, { exact: true })).toBeVisible();
  } finally {
    published.resolve();
    await playerContext.close();
  }
});

test("attaches inline tutorials to a post and reply and recovers from expiry and reconnect", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(65_000);
  const releaseRevision = "a".repeat(64);
  const tutorial = { uid: "df9c7bacbff14c248138a79c5e7c45aa", playId: RELEASED_CARDS[0].id,
    playLabel: RELEASED_CARDS[0].label, label: "Read the edge", available: true };
  const ref = { uid: tutorial.uid, playId: tutorial.playId };
  const writes = [];
  const playRequests = [];
  const messages = [];
  let expiredMediaRequests = 0;
  let post;

  await routeTutorialMedia(page, "/__board-tutorial/post");
  await routeTutorialMedia(page, "/__board-tutorial/reply");
  await page.route("**/__board-tutorial/expired.m3u8", (route) => {
    expiredMediaRequests += 1;
    return route.fulfill({ status: 403, body: "Playback token expired" });
  });
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: {
    username: "coach", role: "coach", label: "Fixture coach", teamId: "team-e2e", d1UserId: SESSION_USER.coach,
  } } }));
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    const query = new URL(request.url()).searchParams;
    const base = { ok: true, seasonId: SEASON, releaseRevision, canPublish: true };
    const thread = { messages, canComment: true, canAsk: true, canTag: true, canAttachTutorial: true, nextCursor: null };
    if (request.method() === "POST") {
      const write = request.postDataJSON();
      writes.push(write);
      const author = { authorName: "Fixture coach", createdAt: 1796563200, body: write.body };
      if (!write.action) {
        post = { ...author, id: write.id, plays: [], mentions: [], tutorials: [tutorial], canEdit: true };
        return route.fulfill({ status: 201, json: { ...base, post } });
      }
      const message = { ...author, id: write.id, kind: write.action, isMine: true, moderationStatus: "approved", tutorials: [tutorial] };
      messages.push(message);
      return route.fulfill({ status: 201, json: { ...base, message } });
    }
    if (query.has("tutorial")) {
      playRequests.push({ post: query.get("post"), uid: query.get("tutorial"), message: query.get("message") });
      const expired = playRequests.length === 1;
      const attachment = query.has("message") ? "reply" : "post";
      const asset = expired ? "/__board-tutorial/expired.m3u8" : `/__board-tutorial/${attachment}/tutorial.m3u8`;
      return route.fulfill({ json: { ok: true, expiresAt: Math.floor(Date.now() / 1000) + (expired ? -1 : 900),
        playback: { hls: new URL(asset, request.url()).href } } });
    }
    if (query.has("tutorials")) return route.fulfill({ json: { ...base, tutorials: [tutorial] } });
    if (query.has("catalog")) return route.fulfill({ json: { ...base, plays: RELEASED_CARDS, practices: [PRACTICE] } });
    if (query.has("post")) return route.fulfill({ json: { ...base, post, thread } });
    return route.fulfill({ json: { ...base, posts: post ? [post] : [], nextCursor: null } });
  });

  async function attach(root) {
    await root.getByRole("button", { name: "Attach tutorial video" }).click();
    await root.getByRole("searchbox", { name: "Search tutorial videos" }).fill("edge");
    await root.getByRole("button", { name: "Attach Read the edge", exact: true }).click();
    await expect(root.getByRole("button", { name: "Remove Read the edge", exact: true })).toBeVisible();
  }

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const board = page.locator("#bulletinboard");
  await openBoardComposer(board);
  const composer = page.getByRole("dialog", { name: "New team post", exact: true });
  await composer.getByRole("textbox", { name: "Message" }).fill("Watch this before practice.");
  await attach(composer);
  await composer.getByRole("button", { name: "Post to Bulletin Board", exact: true }).click();
  const card = board.getByRole("region", { name: "Team posts", exact: true }).locator("[data-team-stream-post]").first();
  const topTutorial = card.locator(".team-stream-card-content [data-team-stream-tutorial]");
  await expect(topTutorial.getByText(tutorial.label, { exact: true })).toBeVisible();
  expect(writes[0]).toMatchObject({ tutorials: [ref], releaseRevision });
  expect(playRequests).toHaveLength(0);
  await topTutorial.getByRole("button", { name: "Play video", exact: true }).click();
  await expect(topTutorial.locator("video[controls][playsinline]")).toBeVisible();
  await expect.poll(() => topTutorial.locator("video").evaluate((video) => video.readyState)).toBeGreaterThanOrEqual(1);
  expect(expiredMediaRequests).toBeGreaterThan(0);
  const postPlayback = { post: post.id, uid: tutorial.uid, message: null };
  expect(playRequests).toEqual([postPlayback, postPlayback]);
  await topTutorial.getByRole("button", { name: "Close video", exact: true }).click();
  await expect(topTutorial.locator("video")).toHaveCount(0);

  await card.getByRole("button", { name: "Comment", exact: true }).click();
  const conversation = card.locator("[data-team-stream-thread]");
  await conversation.getByRole("textbox", { name: "Your comment" }).fill("Look at the timing at the start.");
  await attach(conversation);
  await conversation.getByRole("button", { name: "Post comment", exact: true }).click();
  const clip = conversation.locator("[data-team-stream-tutorial]");
  const playVideo = clip.getByRole("button", { name: "Play video", exact: true });
  await expect(playVideo).toBeVisible();
  const context = page.context();
  await context.setOffline(true);
  try {
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await playVideo.click();
    await expect(clip.getByRole("status")).toHaveText("Reconnect to play this video.");
    await expect(clip.locator("video")).toHaveCount(0);
    expect(playRequests).toHaveLength(2);
  } finally {
    await context.setOffline(false);
  }
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await playVideo.click();
  await expect(clip.locator("video")).toBeVisible();
  await expect.poll(() => clip.locator("video").evaluate((video) => video.readyState)).toBeGreaterThanOrEqual(1);
  expect(writes[1]).toMatchObject({ action: "comment", tutorials: [ref], releaseRevision });
  expect(playRequests.slice(2)).toEqual([{ post: post.id, uid: tutorial.uid, message: messages[0].id }]);
  await conversation.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(card.locator("video")).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
});

test("opens a slow thread in place and keeps both feed cards mounted", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const comment = { id: "1402897d-3299-4579-9481-5d98489cf65a", kind: "comment", body: "Got it. Ready for tomorrow.",
    authorName: "Fixture player", authorRole: "player", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const firstReply = { ...comment, id: "d3efc830-18b5-422a-a087-925333858370", parentId: comment.id,
    kind: "reply", body: "Bring your playbook too.", authorName: "Fixture coach", authorRole: "coach", createdAt: 1796563202, depth: 1 };
  const nestedReply = { ...comment, id: "677df14a-dfad-4887-859c-63341891bce2", parentId: firstReply.id,
    kind: "reply", body: "I put it in my bag.", createdAt: 1796563203, depth: 2 };
  const anotherReply = { ...firstReply, id: "8e081922-2b10-43c5-a37a-cd262b6330fc",
    body: "See you at practice.", createdAt: 1796563204 };
  const replies = [firstReply, nestedReply, anotherReply];
  const secondPost = { id: "82686253-8fc2-4ac7-aadb-13c879b3e350", body: "Reminder to bring a wristband.",
    authorName: "Coach Riley", createdAt: 1796563190, plays: [], mentions: [] };
  const fixture = boardFeedbackFixture({ seedPost: true, secondPost, initialMessages: [comment, ...replies] });
  const pending = Promise.withResolvers();
  const pendingRetry = Promise.withResolvers();
  let readsStarted = 0;
  await fixture.install(page, "coach");
  await page.route((url) => url.pathname === "/api/team-stream" && url.searchParams.get("post") === fixture.postId() &&
    url.searchParams.get("thread") === "1", async (route) => {
    const read = ++readsStarted;
    if (read === 1) {
      await pending.promise;
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    if (read === 2) await pendingRetry.promise;
    return route.fallback();
  });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");

  const board = page.locator("#bulletinboard");
  const feed = board.getByRole("region", { name: "Team posts", exact: true });
  const cards = feed.locator("[data-team-stream-post]");
  const featured = feed.locator(`[data-team-stream-post="${fixture.postId()}"]`);
  const count = featured.getByRole("button", { name: /1 comment/ });
  const thread = featured.locator(":scope > [data-team-stream-thread]");
  await expect(cards).toHaveCount(2);
  await count.scrollIntoViewIfNeeded();
  const navigations = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url());
  });
  const feedState = await feed.evaluateHandle((element) => {
    const children = Array.from(element.querySelectorAll("[data-team-stream-post]"));
    const trigger = children[0].querySelector("[data-team-stream-conversation-count]");
    let initialTop;
    // WebKit can scroll the button into view as part of tapping it. Start
    // measuring after that scroll and before the delegated click runs.
    trigger.addEventListener("click", () => { initialTop = trigger.getBoundingClientRect().top; }, { capture: true, once: true });
    let changed = false;
    const observer = new MutationObserver((records) => {
      changed ||= records.some((record) => record.type === "attributes" ? element.hidden || record.oldValue !== null :
        Array.from(record.removedNodes).some((node) => children.includes(node)));
    });
    observer.observe(element, { attributes: true, attributeFilter: ["hidden"], attributeOldValue: true });
    observer.observe(children[0].parentElement, { childList: true });
    return {
      stable() {
        return !changed && !element.hidden && element.isConnected && children.every((child) => element.contains(child));
      },
      triggerMovement() { return Math.abs(trigger.getBoundingClientRect().top - initialTop); },
      stop() { observer.disconnect(); },
    };
  });

  try {
    await count.click();
    await expect.poll(() => readsStarted).toBe(1);
    await expect(thread.locator("[data-team-stream-thread-loading]")).toBeVisible();
    await expect(count).toHaveAttribute("aria-expanded", "true");
    await expect(feed).toBeVisible();
    await expect(board.getByRole("region", { name: "Team post", exact: true })).toBeHidden();
    expect(await feedState.evaluate((state) => state.stable())).toBe(true);
    expect(await feedState.evaluate((state) => state.triggerMovement())).toBeLessThan(4);

    pending.resolve();
    await expect(thread.locator("[data-team-stream-thread-error]")).toBeVisible();
    await expect(thread.locator("[data-team-stream-thread-loading]")).toBeHidden();
    const retry = thread.getByRole("button", { name: "Retry", exact: true });
    await retry.press("Enter");
    await expect.poll(() => readsStarted).toBe(2);
    await expect(retry).toBeHidden();
    await expect(thread.locator("[data-team-stream-thread-loading]")).toBeVisible();
    await expect(thread.getByRole("button", { name: "Close thread", exact: true })).toBeFocused();
    pendingRetry.resolve();
    await expect(thread.locator(`[data-team-stream-message="${comment.id}"]`)).toContainText(comment.body);
    await expect(thread.getByRole("heading", { name: "Thread", exact: true })).toBeFocused();
    expect(await feedState.evaluate((state) => state.stable())).toBe(true);
    expect(navigations).toHaveLength(0);

    const viewReplies = thread.getByRole("button", { name: "View 3 replies", exact: true });
    await expect(viewReplies).toHaveAttribute("aria-expanded", "false");
    await expect(thread.getByText(nestedReply.body, { exact: true })).toBeHidden();
    await viewReplies.click();
    const hideReplies = thread.getByRole("button", { name: "Hide 3 replies", exact: true });
    await expect(hideReplies).toHaveAttribute("aria-expanded", "true");
    for (const reply of replies) await expect(thread.getByText(reply.body, { exact: true })).toBeVisible();
    await hideReplies.click();
    await expect(viewReplies).toHaveAttribute("aria-expanded", "false");
    await expect(thread.getByText(nestedReply.body, { exact: true })).toBeHidden();

    await thread.getByRole("button", { name: "Close thread", exact: true }).click();
    await expect(thread).toBeHidden();
    await expect(count).toHaveAttribute("aria-expanded", "false");
    await expect(count).toBeFocused();
    await expect(cards).toHaveCount(2);
    await count.click();
    await expect(thread.getByText(comment.body, { exact: true })).toBeVisible();
    await count.click();
    await expect(thread).toBeHidden();
    expect(await feedState.evaluate((state) => state.stable())).toBe(true);
    expect(navigations).toHaveLength(0);
  } finally {
    pending.resolve();
    pendingRetry.resolve();
    await feedState.evaluate((state) => state.stop()).catch(() => {});
    await feedState.dispose();
  }

  const alert = { id: "branch-nested-reply", type: "reply", title: "New Bulletin Board reply", read: false,
    deepLink: `bulletin:${fixture.postId()}?message=${nestedReply.id}`, createdAt: nestedReply.createdAt };
  fixture.notifications.coach.push(alert);
  await page.locator("#notifBellBtn").click();
  await page.locator(`#notif-${alert.id}`).click();
  const exact = board.getByRole("region", { name: "Team post", exact: true })
    .locator(`[data-team-stream-message="${nestedReply.id}"]`);
  await expect(exact).toContainText(nestedReply.body);
  await expect(exact).toBeFocused();
  await expect.poll(() => alert.read).toBe(true);
});

test("a thread retry preserves focus that moves to search", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const comment = { id: "1402897d-3299-4579-9481-5d98489cf65a", kind: "comment", body: "Ready for tomorrow.",
    authorName: "Fixture player", authorRole: "player", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: [comment] });
  const pendingRetry = Promise.withResolvers();
  let readsStarted = 0;
  await fixture.install(page, "coach");
  await page.route((url) => url.pathname === "/api/team-stream" && url.searchParams.get("post") === fixture.postId() &&
    url.searchParams.get("thread") === "1", async (route) => {
    if (++readsStarted === 1) return route.fulfill({ status: 503, json: { ok: false } });
    await pendingRetry.promise;
    return route.fallback();
  });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");

  const board = page.locator("#bulletinboard");
  const card = board.locator(`[data-team-stream-post="${fixture.postId()}"]`);
  const thread = card.locator(":scope > [data-team-stream-thread]");
  const retry = thread.getByRole("button", { name: "Retry", exact: true });
  const search = board.getByRole("searchbox", { name: "Search Bulletin Board" });
  try {
    await card.getByRole("button", { name: /1 comment/ }).click();
    await expect(retry).toBeVisible();
    await retry.click();
    await expect.poll(() => readsStarted).toBe(2);
    await expect(retry).toBeHidden();
    await expect(thread.locator("[data-team-stream-thread-loading]")).toBeVisible();
    await search.click();
    await expect(search).toBeFocused();
    pendingRetry.resolve();
    await expect(thread.getByText(comment.body, { exact: true })).toBeVisible();
    await expect(search).toBeFocused();
  } finally {
    pendingRetry.resolve();
  }
});

test("a slow thread preserves search focus and reveals the composer when requested", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const comment = { id: "b21d752e-6fa0-4dac-8e76-93c78941e05d", kind: "comment", body: "Bring a wristband.",
    authorName: "Fixture coach", authorRole: "coach", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: [comment] });
  const pending = Promise.withResolvers();
  await fixture.install(page, "player");
  await page.route((url) => url.pathname === "/api/team-stream" && url.searchParams.get("post") === fixture.postId() &&
    url.searchParams.get("thread") === "1", async (route) => {
    await pending.promise;
    return route.fallback();
  });
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");

  const board = page.locator("#bulletinboard");
  const card = board.locator(`[data-team-stream-post="${fixture.postId()}"]`);
  const commentButton = card.getByRole("button", { name: "Comment", exact: true });
  const thread = card.locator(":scope > [data-team-stream-thread]");
  const search = board.getByRole("searchbox", { name: "Search Bulletin Board" });
  try {
    await commentButton.click();
    await expect(thread.getByText("Loading conversation…")).toBeVisible();
    await search.focus();
    await expect(search).toBeFocused();
    pending.resolve();
    await expect(thread.getByText(comment.body)).toBeVisible();
    await expect(search).toBeFocused();

    const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    // Reopen from the bottom edge of the feed to exercise the composer scroll.
    if (touch) await commentButton.evaluate((button) => {
      const nav = document.getElementById("mobilePrimaryNav")?.getBoundingClientRect();
      const bottom = nav?.height ? nav.top : window.innerHeight;
      const scroller = _teamStreamScrollOwner(button);
      scroller.scrollTop += button.getBoundingClientRect().bottom - bottom + 10;
    });
    await commentButton.click();
    await expect(thread.getByRole("textbox", { name: "Your comment" })).toBeFocused();
    if (touch) {
      await expect.poll(() => thread.getByRole("button", { name: "Post comment", exact: true }).evaluate((button) => {
        const nav = document.getElementById("mobilePrimaryNav")?.getBoundingClientRect();
        const bottom = nav?.height ? nav.top : window.innerHeight;
        return button.getBoundingClientRect().bottom <= bottom;
      })).toBe(true);
    }
  } finally {
    pending.resolve();
  }
});

test("separates posts, offers reactions, and keeps the conversation in its post card", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  const secondPost = { id: "f6b22ccd-9d04-4d1d-9aee-d199206216ca", body: "Bring your wristbands tomorrow.",
    authorName: "Coach Riley", createdAt: 1796563190, plays: [], mentions: [] };
  const fixture = boardFeedbackFixture({ seedPost: true, secondPost });
  const board = page.locator("#bulletinboard");
  const feed = board.getByRole("region", { name: "Team posts", exact: true });
  const card = (region, postId) => region.locator(`[data-team-stream-post="${postId}"]`);
  await fixture.install(page, "coach");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  await expect(feed.locator(".team-stream-posts > article")).toHaveCount(2);
  const plain = card(feed, secondPost.id);
  await expect(plain).toContainText(secondPost.body);
  await expect(plain).toHaveAttribute("data-team-stream-card-kind", "post");
  await expect(plain.locator(".team-stream-post-type")).toHaveText("Post");
  await expect(card(feed, fixture.postId()).locator(".team-stream-avatar")).toHaveText("FC");

  await openBoardComposer(board);
  const composer = page.getByRole("dialog", { name: "New team post" });
  const draft = composer.getByRole("textbox", { name: "Message" });
  await draft.fill("Review the edge before practice.");
  await draft.evaluate((field) => field.setSelectionRange(0, 6));
  await composer.getByRole("button", { name: "Add emoji" }).click();
  await composer.getByRole("button", { name: "Football", exact: true }).click();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("🏈 the edge before practice.");
  await composer.getByRole("button", { name: "Close team post composer" }).click();
  await openBoardComposer(board);
  await expect(draft).toHaveValue("🏈 the edge before practice.");
  await composer.getByRole("button", { name: "Close team post composer" }).click();

  const featured = card(feed, fixture.postId());
  await expect(featured).toHaveAttribute("data-team-stream-card-kind", "plays");
  await expect(featured.locator(".team-stream-post-type")).toHaveText("Plays");
  expect(await featured.evaluate((element) => getComputedStyle(element).borderTopColor))
    .not.toBe(await plain.evaluate((element) => getComputedStyle(element).borderTopColor));
  const quickReaction = featured.locator('[data-action="toggleTeamStreamReactionPicker"]');
  await expect(quickReaction).toHaveAccessibleName("Like, choose a reaction");
  await expect(quickReaction.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => quickReaction.locator("use").evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
  await quickReaction.click();
  const picker = featured.getByRole("group", { name: "Post reactions" });
  await expect(picker).toBeVisible();
  await expect(picker).toBeInViewport();
  await expect(quickReaction).toHaveAttribute("aria-expanded", "true");
  expect(fixture.writes.filter((write) => write.action === "react")).toEqual([]);
  const likeOption = picker.getByRole("button", { name: "Like", exact: true });
  await expect(likeOption).toBeFocused();
  await likeOption.press("Escape");
  await expect(picker).toBeHidden();
  await expect(quickReaction).toBeFocused();
  await quickReaction.click();
  await expect(picker).toBeVisible();
  await quickReaction.press("Escape");
  await expect(picker).toBeHidden();
  await expect(quickReaction).toBeFocused();
  await quickReaction.click();
  await expect(picker).toBeVisible();
  await page.evaluate(() => {
    showTab("dashboard");
    showTab("bulletinboard");
  });
  await expect(picker).toBeHidden();
  await expect(quickReaction).toHaveAttribute("aria-expanded", "false");
  await quickReaction.click();
  await picker.getByRole("button", { name: "Ready", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(quickReaction).toHaveAttribute("data-team-stream-reaction-selected", "");
  await expect(quickReaction).toHaveAccessibleName("Ready, change reaction");
  await expect(featured.getByRole("img", { name: "Ready: 1", exact: true })).toBeVisible();
  await expect.poll(() => fixture.writes.find((write) => write.action === "react")).toMatchObject({ reaction: "ready" });
  fixture.released.react.resolve();
  await expect(plain.locator('[data-action="toggleTeamStreamReactionPicker"]')).toHaveAccessibleName("Like, choose a reaction");
  await quickReaction.click();
  const readyOption = picker.getByRole("button", { name: "Ready", exact: true });
  await expect(readyOption).toHaveAttribute("aria-pressed", "true");
  await readyOption.click();
  await expect(quickReaction).toHaveAccessibleName("Like, choose a reaction");
  await expect.poll(() => fixture.writes.filter((write) => write.action === "react").at(-1)).toMatchObject({ reaction: null });

  await featured.getByRole("button", { name: "Comment", exact: true }).click();
  const thread = featured.locator(":scope > [data-team-stream-thread]");
  await expect(featured).toBeVisible();
  await expect(card(feed, secondPost.id)).toBeVisible();
  const comment = thread.getByRole("textbox", { name: "Your comment" });
  await comment.fill("Good work ");
  await thread.getByRole("button", { name: "Add emoji" }).click();
  await thread.getByRole("button", { name: "Applause", exact: true }).click();
  await expect(comment).toHaveValue("Good work 👏");
  await thread.getByRole("button", { name: "Post comment", exact: true }).click();
  const saved = thread.locator("[data-team-stream-message]");
  await expect(saved).toContainText("Good work 👏");
  await expect(saved).not.toContainText("Sending…");
  await thread.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(feed.locator(".team-stream-posts > article")).toHaveCount(2);
  await featured.getByRole("button", { name: /1 comment/ }).click();
  await expect(thread.getByRole("heading", { name: "Thread" })).toBeFocused();
  await expect(saved).toBeVisible();
  await assertNoHorizontalOverflow(page);
});

test("keeps a Bulletin Board reply above the phone keyboard and checks it only after sending", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  await page.addInitScript(() => {
    // Exercise the DOM attribute even on engines that reflect this property.
    Object.defineProperty(HTMLTextAreaElement.prototype, "enterKeyHint", {
      configurable: true,
      writable: true,
      value: "",
    });
  });
  const parent = { id: "reply-keyboard-parent", body: "Was that the first read?", kind: "comment",
    authorRole: "coach", authorName: "Fixture coach", createdAt: 1796563201, moderationStatus: "approved", depth: 0 };
  const fixture = boardFeedbackFixture({ seedPost: true, initialMessages: [parent] });
  await fixture.install(page, "player");
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const card = page.locator(`#bulletinboard [data-team-stream-post="${fixture.postId()}"]`);
  await card.getByRole("button", { name: /1 comment/ }).click();
  const thread = card.locator("[data-team-stream-thread]");
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const replyButton = thread.getByRole("button", { name: "Reply", exact: true });
  if (touch) expect((await replyButton.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await replyButton.click();
  const reply = thread.getByRole("textbox", { name: "Your reply" });
  await expect(reply).toBeFocused();
  await expect(reply).toHaveAttribute("enterkeyhint", touch ? "send" : "enter");

  if (touch) {
    const keyboard = await reply.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const height = Math.max(132, Math.floor(rect.bottom - 54));
      const viewport = window.visualViewport;
      Object.defineProperties(viewport, {
        height: { configurable: true, value: height },
        offsetTop: { configurable: true, value: 24 },
        pageTop: { configurable: true, get: () => window.scrollY + viewport.offsetTop },
      });
      viewport.dispatchEvent(new Event("resize"));
      return { inputBottom: rect.bottom, visibleBottom: height + 24 };
    });
    expect(keyboard.inputBottom).toBeGreaterThan(keyboard.visibleBottom);
    await expect.poll(() => reply.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const scroller = _teamStreamScrollOwner(element.parentElement);
      if (rect.top >= visualViewport.offsetTop && rect.bottom <= visualViewport.offsetTop + visualViewport.height) return "visible";
      return JSON.stringify({ viewportScale: visualViewport.scale,
        inputTop: rect.top, inputBottom: rect.bottom, visibleBottom: visualViewport.offsetTop + visualViewport.height,
        scroller: scroller.id || scroller.tagName, scrollTop: scroller.scrollTop, maxScroll: scroller.scrollHeight - scroller.clientHeight,
        inset: getComputedStyle(document.documentElement).getPropertyValue("--app-keyboard-inset") });
    })).toBe("visible");
    await expect(reply).toBeFocused();
    await page.evaluate(() => {
      delete visualViewport.height;
      delete visualViewport.offsetTop;
      delete visualViewport.pageTop;
      visualViewport.dispatchEvent(new Event("resize"));
    });
  }

  await reply.fill("First read.Second read.");
  await reply.evaluate((element) => element.setSelectionRange(11, 11));
  const newline = thread.getByRole("button", { name: "New line", exact: true });
  if (touch) await newline.click();
  else {
    await expect(newline).toBeHidden();
    await reply.press("Enter");
  }
  await expect(reply).toBeFocused();
  await expect(reply).toHaveValue("First read.\nSecond read.");
  await reply.press("Shift+Enter");
  await expect(reply).toHaveValue("First read.\n\nSecond read.");
  await reply.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  expect(fixture.writes).toHaveLength(0);

  try {
    if (touch && browserName === "webkit") {
      await reply.evaluate((element) => element.dispatchEvent(new InputEvent("beforeinput", {
        inputType: "insertLineBreak", bubbles: true, cancelable: true,
      })));
    } else await reply.press(touch ? "Enter" : "Control+Enter");
    const message = thread.locator("[data-team-stream-message]").filter({ hasText: "Second read." });
    await expect(message.getByRole("status")).toHaveText("Sending…");
    await expect.poll(() => fixture.writes.find((write) => write.action === "reply")).toMatchObject({
      action: "reply", body: "First read.\n\nSecond read.", parentId: parent.id,
    });
    await expect(message.locator(".is-sent")).toHaveCount(0);
    fixture.released.replyWrite.resolve();
    const receipt = message.getByRole("status");
    await expect(receipt).toHaveText("Sent");
    await expect(receipt.locator("svg")).toHaveAttribute("aria-hidden", "true");
    expect(fixture.writes.filter((write) => write.action === "reply")).toHaveLength(1);
  } finally {
    fixture.released.replyWrite.resolve();
  }
});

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
    await openBoardComposer(coachBoard);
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

    const like = exactPost.getByRole("button", { name: "Like, choose a reaction", exact: true });
    await like.click();
    await exactPost.getByRole("group", { name: "Post reactions" }).getByRole("button", { name: "Like", exact: true }).click();
    await expect(exactPost.getByRole("button", { name: "Like, change reaction", exact: true })).toBeVisible();
    await expect.poll(() => writes.some((item) => item.action === "react" && item.liked)).toBe(true);
    released.react.resolve();

    await exactPost.getByRole("button", { name: "Ask a question", exact: true }).click();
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
    await expect(detail(coachBoard).locator("[data-team-stream-likes]")).toHaveText("1");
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

    await askedRow.getByRole("button", { name: "I understand", exact: true }).click();
    await expect(askedRow).toHaveAttribute("data-team-stream-question-state", "understood");
    expect(writes.find((item) => item.action === "acknowledge")).toMatchObject({ id: askedQuestion.id, replyId: answer.id });
    await player.locator("#playerPortalBtn").click();
    await expect(myQuestion).toContainText("Understood");
    await myQuestion.getByRole("button", { name: "View thread" }).click();
    await expect(myQuestions).toBeHidden();

    await exactPost.getByRole("button", { name: "Ask a question", exact: true }).click();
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
    expect(writes.find(({ action, id }) => action === "moderate" && id === held.id)?.decision).toBe("approve");
    await player.bringToFront();
    await player.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(message(playerBoard, held.id)).not.toContainText("Awaiting staff review");

    await exactAnswer.getByRole("button", { name: "Reply", exact: true }).press("Enter");
    await thread.getByRole("textbox", { name: "Your reply" }).fill(HELD_COPY);
    released.replyWrite.resolve();
    await thread.getByRole("button", { name: "Send reply", exact: true }).press("Enter");
    const nested = () => writes.find(({ action, parentId }) => action === "reply" && parentId === answer.id);
    await expect.poll(nested).toMatchObject({ body: HELD_COPY, parentId: answer.id });
    const nestedReply = message(playerBoard, nested().id);
    await expect(nestedReply).toContainText("Awaiting staff review");
    await expect(nestedReply.getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);
    const alertsBeforeRemoval = [notifications.coach.length, notifications.player.length];

    await coach.bringToFront();
    await coachBell.click();
    await coachNotifications.getByRole("button", { name: "Moderation queue", exact: true }).click();
    await queue.getByRole("button", { name: "Review on Bulletin Board" }).press("Enter");
    const staffNested = message(coachBoard, nested().id);
    await expect(staffNested).toBeFocused();
    await staffNested.getByRole("button", { name: "Remove", exact: true }).press("Enter");
    await expect(staffNested).toContainText("Removed by staff");
    await expect(staffNested).toBeFocused();
    expect(writes.find(({ action, id }) => action === "moderate" && id === nested().id)?.decision).toBe("reject");
    expect([notifications.coach.length, notifications.player.length]).toEqual(alertsBeforeRemoval);
    if (!hasTouch) await coach.screenshot({ path: testInfo.outputPath("moderated-nested-reply.png"), scale: "css", animations: "disabled" });

    await player.bringToFront();
    await player.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(nestedReply).toContainText("Removed by staff");
    await expect(nestedReply.getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);
    await expect(exactAnswer).toContainText(ANSWER_COPY);
    await assertNoHorizontalOverflow(player);
  } finally {
    for (const gate of Object.values(released)) gate.resolve();
    await playerContext.close();
  }
});

test("lets the poster and players discuss a post and confirm understanding after a nested reply", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(90_000);
  const { released, notifications, writes, detailRequests, install, postId } = boardFeedbackFixture({ seedPost: true });
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const board = (page) => page.locator("#bulletinboard");
  const postCard = (page, name) => board(page).getByRole("region", { name, exact: true })
    .locator(`[data-team-stream-post="${postId()}"]`);
  const thread = (page) => board(page).locator("[data-team-stream-thread]");
  const message = (page, id) => thread(page).locator(`[data-team-stream-message="${id}"]`);
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const coachComment = "Watch the alignment on this rep before tomorrow.";
  const coachQuestion = "Which landmark should we check before the snap?";
  const playerComment = "I watched the whole install before practice.";
  const playerAnswer = "The outside foot of the tackle.";
  const coachReply = "Exactly. Use that landmark on both sides.";
  const findWrite = (body) => writes.find((item) => item.body === body);
  const highlight = (row) => row.evaluate((element) => {
    const style = getComputedStyle(element.querySelector(".team-stream-thread-bubble"));
    return [style.backgroundColor, style.borderInlineStartColor];
  });

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");

    const coachFeedCard = postCard(coach, "Team posts");
    await expect(button(coachFeedCard, "Ask a question")).toBeVisible();
    await button(coachFeedCard, "Comment").click();
    const coachCommentInput = thread(coach).getByRole("textbox", { name: "Your comment", exact: true });
    await expect(coachCommentInput).toBeFocused();
    await coachCommentInput.fill(coachComment);
    await button(thread(coach), "Post comment").click();
    await expect(thread(coach).getByText(coachComment, { exact: true })).toBeVisible();
    await expect.poll(() => findWrite(coachComment)).toMatchObject({ action: "comment", postId: postId() });
    await expect(message(coach, findWrite(coachComment).id)).not.toHaveAttribute("data-team-stream-question-state");

    await button(coachFeedCard, "Ask a question").click();
    const coachQuestionInput = thread(coach).getByRole("textbox", { name: "Your question", exact: true });
    await expect(coachQuestionInput).toBeFocused();
    await coachQuestionInput.fill(coachQuestion);
    await button(thread(coach), "Ask question").click();
    await expect.poll(() => findWrite(coachQuestion)).toMatchObject({ action: "question", postId: postId() });
    const questionId = findWrite(coachQuestion).id;
    const coachQuestionRow = message(coach, questionId);
    await expect(coachQuestionRow).toHaveAttribute("data-team-stream-question-state", "open");
    await expect(coachQuestionRow).toContainText("Question · Awaiting answer");
    await expect(button(coachQuestionRow, "I understand")).toHaveCount(0);
    const openHighlight = await highlight(coachQuestionRow);

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");
    const playerFeedCard = postCard(player, "Team posts");
    await expect(button(playerFeedCard, "Ask a question")).toBeVisible();
    await button(playerFeedCard, "Comment").click();
    const playerCommentInput = thread(player).getByRole("textbox", { name: "Your comment", exact: true });
    await expect(playerCommentInput).toBeFocused();
    await playerCommentInput.fill(playerComment);
    await button(thread(player), "Post comment").click();
    await expect.poll(() => findWrite(playerComment)).toMatchObject({ action: "comment", postId: postId() });
    await expect(thread(player).getByText(playerComment, { exact: true })).toBeVisible();

    const playerQuestionRow = message(player, questionId);
    await button(playerQuestionRow, "Answer").click();
    await thread(player).getByRole("textbox", { name: "Your answer", exact: true }).fill(playerAnswer);
    await button(thread(player), "Send answer").click();
    await expect.poll(() => findWrite(playerAnswer)).toMatchObject({ action: "answer", parentId: questionId });
    const answerId = findWrite(playerAnswer).id;
    await expect(playerQuestionRow).toHaveAttribute("data-team-stream-question-state", "answered");
    await expect(button(playerQuestionRow, "I understand")).toHaveCount(0);

    await coach.bringToFront();
    await coach.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(coachQuestionRow).toHaveAttribute("data-team-stream-question-state", "answered");
    await expect(coachQuestionRow).toContainText("Question · Answered");
    expect(await highlight(coachQuestionRow)).toEqual(openHighlight);
    const reply = button(message(coach, answerId), "Reply");
    const replyComposer = thread(coach).locator(`[data-team-stream-message="${answerId}"] + [data-team-stream-compose]`);
    const replyInput = replyComposer.getByRole("textbox", { name: "Your reply", exact: true });
    await reply.click();
    await expect(replyInput).toBeFocused();
    await expect(replyInput).toHaveAccessibleDescription("Replying to Fixture player");
    if (coach.viewportSize().width <= 393) {
      const tools = await coach.locator("#quickToolsFab").boundingBox();
      const send = await button(replyComposer, "Send reply").boundingBox();
      if (tools && send.x + send.width > tools.x) expect(send.y + send.height).toBeLessThanOrEqual(tools.y);
    }
    await replyInput.fill(coachReply);
    await coach.evaluate(() => refreshTeamStream());
    await expect(replyInput).toBeFocused();
    await expect(replyInput).toHaveValue(coachReply);
    await button(replyComposer, "Cancel").click();
    await expect(replyComposer).toHaveCount(0);
    await expect(reply).toBeFocused();
    await reply.click();
    await expect(replyInput).toHaveValue(coachReply);
    await button(thread(coach), "Send reply").click();
    await expect(replyComposer).toHaveCount(0);
    await expect.poll(() => findWrite(coachReply)).toMatchObject({ action: "reply", parentId: answerId });
    const replyId = findWrite(coachReply).id;
    await expect(message(coach, replyId)).toContainText("Reply to Fixture player");
    await expect(message(coach, replyId)).toContainText(coachReply);
    await expect(message(coach, replyId)).toContainText("Sending…");
    expect(notifications.player).toHaveLength(0);
    released.replyWrite.resolve();
    await expect.poll(() => notifications.player).toMatchObject([
      { type: "reply", deepLink: `bulletin:${postId()}?message=${replyId}`, read: false },
    ]);
    expect(notifications.coach.map((alert) => alert.deepLink)).toEqual([`bulletin:${postId()}?message=${answerId}`]);

    const replyAlert = notifications.player[0];
    await player.bringToFront();
    await player.locator("#notifBellBtn").click();
    await player.locator(`#notif-${replyAlert.id}`).click();
    await expect.poll(() => detailRequests.some((read) => read.role === "player" && read.post === postId() &&
      read.targetMessage === replyId)).toBe(true);
    expect(replyAlert.read).toBe(false);
    released.exactReply.resolve();
    await expect(message(player, replyId)).toBeFocused();
    await expect(message(player, replyId)).toContainText(coachReply);
    await expect.poll(() => replyAlert.read).toBe(true);

    await coach.bringToFront();
    await button(coachQuestionRow, "I understand").click();
    await expect.poll(() => writes.find((item) => item.action === "acknowledge")).toMatchObject({ id: questionId, replyId: answerId });
    await expect(coachQuestionRow).toHaveAttribute("data-team-stream-question-state", "understood");
    await expect(coachQuestionRow).toContainText("Question · Understood");
    expect(await highlight(coachQuestionRow)).not.toEqual(openHighlight);
    await expect(button(coachQuestionRow, "I understand")).toHaveCount(0);
    await assertNoHorizontalOverflow(coach);

    await player.bringToFront();
    await player.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(playerQuestionRow).toHaveAttribute("data-team-stream-question-state", "understood");
    await assertNoHorizontalOverflow(player);
  } finally {
    for (const gate of Object.values(released)) gate.resolve();
    await playerContext.close();
  }
});

test("tags roster players and groups in posts and replies with exact notification links", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(90_000);
  const { install, writes, released, notifications, detailRequests, tagRequests, tagRevision, updateTagGroup, postId } =
    boardFeedbackFixture({ allowTags: true });
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const board = (page) => page.locator("#bulletinboard");
  const detail = (page) => board(page).getByRole("region", { name: "Team post", exact: true });
  const thread = (page) => board(page).locator("[data-team-stream-thread]");
  const message = (page, id) => thread(page).locator(`[data-team-stream-message="${id}"]`);
  const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
  const tagBinding = (body, { kind, id }, literal) => {
    const start = body.indexOf(literal);
    expect(start).toBeGreaterThanOrEqual(0);
    return { kind, id, start, end: start + literal.length };
  };

  try {
    await install(coach, "coach");
    await install(player, "player");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await openBoardComposer(board(coach));
    const composer = coach.getByRole("dialog", { name: "New team post" });
    const body = composer.getByRole("textbox", { name: "Message" });
    const postPicker = composer.locator("#teamStreamComposerMentions");
    const feed = board(coach).getByRole("region", { name: "Team posts" });
    await body.fill("Watch @Ril");
    await button(postPicker, /Riley Smith/).click();
    await expect(body).toHaveValue("Watch @Riley Smith ");
    await body.fill(`${await body.inputValue()}with #rece`);
    await button(postPicker, /Receivers/i).click();
    await expect(body).toHaveValue("Watch @Riley Smith with #receivers ");
    await expect(composer.getByText(/Jordan Lane/)).toBeVisible();
    await body.fill(`🏈 ${await body.inputValue()}`);
    await body.fill(`${await body.inputValue()}before @Friday`);
    await button(postPicker, /Friday Walkthrough/).click();
    await expect(body).toHaveValue(/before @Friday Walkthrough/);
    const initialBody = await body.inputValue();
    const oldRevision = tagRevision();
    updateTagGroup();
    await composer.locator("#teamStreamComposerPublish").click();
    await expect.poll(() => writes[0]).toMatchObject({ tagsRevision: oldRevision });
    expect(notifications.player).toHaveLength(0);
    await expect(composer).toBeHidden();
    await expect(feed.locator(`[data-team-stream-post="${writes[0].id}"]`)).toHaveCount(0);

    await openBoardComposer(board(coach));
    await expect(body).toHaveValue(initialBody);
    await button(composer, "Review roster tags").click();
    await expect(composer.getByText(/Avery Jones/)).toBeVisible();
    expect(tagRequests.find((request) => request.selected)?.selected).toEqual([
      { kind: "player", id: TAGGED_PLAYER.id }, { kind: "group", id: TAGGED_GROUP.id },
    ]);
    expect(writes).toHaveLength(1);
    await composer.locator("#teamStreamComposerPublish").click();
    await expect.poll(postId).toBeTruthy();
    const postWrite = writes[1];
    expect(postWrite).toMatchObject({ tagsRevision: tagRevision(), notifyTeam: false,
      tags: [tagBinding(postWrite.body, TAGGED_PLAYER, "@Riley Smith"), tagBinding(postWrite.body, TAGGED_GROUP, "#receivers")],
      mentions: [tagBinding(postWrite.body, { kind: "practice", id: PRACTICE.id }, "@Friday Walkthrough")],
    });
    await expect(composer).toBeHidden();
    expect(notifications.player).toMatchObject([{ type: "mention", deepLink: `bulletin:${postId()}`, read: false }]);

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "dashboard");
    await player.locator("#notifBellBtn").click();
    const postAlert = notifications.player[0];
    await player.locator(`#notif-${postAlert.id}`).click();
    await expect(detail(player)).toContainText("Watch @Riley Smith with #receivers");
    await expect(detail(player).locator("[data-team-stream-tag=player]")).toHaveText("@Riley Smith");
    await expect(detail(player).locator("[data-team-stream-tag=group]")).toHaveText("#receivers");
    await expect(button(detail(player), "@Friday Walkthrough")).toBeVisible();
    await expect.poll(() => postAlert.read).toBe(true);

    await button(detail(player), "Comment").click();
    const comment = thread(player).getByRole("textbox", { name: "Your comment", exact: true });
    await comment.fill("Does this include #receivers?");
    await expect(thread(player).locator("[data-team-stream-thread-mentions]")).toBeHidden();
    await button(thread(player), "Post comment").click();
    await expect.poll(() => writes.find((item) => item.action === "comment")).toMatchObject({
      expectedActor: SESSION_USER.player, body: "Does this include #receivers?", postId: postId(),
    });
    const parent = writes.find((item) => item.action === "comment");
    expect(parent.tags || []).toEqual([]);

    await coach.bringToFront();
    await button(feed.locator(`[data-team-stream-post="${postId()}"]`), "Comment").click();
    await button(message(coach, parent.id), "Reply").click();
    const reply = thread(coach).getByRole("textbox", { name: "Your reply", exact: true });
    const replyPicker = thread(coach).locator("[data-team-stream-thread-mentions]");
    await reply.fill("  Yes, @Ril");
    await button(replyPicker, /Riley Smith/).click();
    await reply.fill(`${await reply.inputValue()}and #rece`);
    await button(replyPicker, /Receivers/i).click();
    await reply.fill(`${await reply.inputValue()}should watch the first rep.`);
    await button(thread(coach), "Send reply").click();
    await expect.poll(() => writes.find((item) => item.action === "reply")).toMatchObject({
      expectedActor: SESSION_USER.coach, parentId: parent.id, tagsRevision: tagRevision(),
      body: "Yes, @Riley Smith and #receivers should watch the first rep.",
    });
    const replyWrite = writes.find((item) => item.action === "reply");
    expect(replyWrite.tags).toMatchObject([
      tagBinding(replyWrite.body, TAGGED_PLAYER, "@Riley Smith"), tagBinding(replyWrite.body, TAGGED_GROUP, "#receivers"),
    ]);
    const optimistic = message(coach, replyWrite.id);
    await expect(optimistic).toContainText("Sending…");
    await expect(optimistic).toContainText(replyWrite.body);
    released.replyWrite.resolve();
    const retry = optimistic.locator("[data-action=retryTeamStreamMessage]");
    await expect(retry).toBeVisible();
    expect(notifications.player).toHaveLength(1);
    await retry.click();
    await expect.poll(() => writes.filter((item) => item.id === replyWrite.id)).toEqual([replyWrite, replyWrite]);
    await expect.poll(() => notifications.player.length).toBe(2);
    const replyAlert = notifications.player[1];
    expect(replyAlert).toMatchObject({ type: "reply", deepLink: `bulletin:${postId()}?message=${replyWrite.id}`, read: false });

    await player.bringToFront();
    await player.locator("#notifBellBtn").click();
    await player.locator(`#notif-${replyAlert.id}`).click();
    await expect.poll(() => detailRequests.some((request) => request.role === "player" && request.targetMessage === replyWrite.id)).toBe(true);
    expect(replyAlert.read).toBe(false);
    released.exactReply.resolve();
    await expect(message(player, replyWrite.id)).toBeFocused();
    await expect(message(player, replyWrite.id)).toContainText(replyWrite.body);
    await expect(message(player, replyWrite.id).locator("[data-team-stream-tag=player]")).toHaveText("@Riley Smith");
    await expect.poll(() => replyAlert.read).toBe(true);
    await assertNoHorizontalOverflow(player);
    await coach.bringToFront();
    await assertNoHorizontalOverflow(coach);

    await button(thread(coach), "Close thread").click();
    await openBoardComposer(board(coach));
    await body.fill("Coach draft for #rece");
    await button(postPicker, /Receivers/i).click();
    const privateDraft = await body.inputValue();
    await button(composer, "Close team post composer").click();
    await install(coach, "player");
    await coach.context().clearCookies();
    await login(coach, { role: "player" });
    await dismissFirstUse(coach);
    await goToTab(coach, "bulletinboard");
    await expect(board(coach).getByText(privateDraft, { exact: false })).toHaveCount(0);
    await expect(button(board(coach), "Create")).toHaveCount(0);
    await expect(feed).not.toContainText("Avery Jones");
    expect(tagRequests.every((request) => request.role === "coach")).toBe(true);
  } finally {
    for (const gate of Object.values(released)) gate.resolve();
    await playerContext.close();
  }
});

const DAILY_ACTORS = { ...SESSION_USER, admin: "stream-admin-user" };
const DAILY_HOMEWORK = { id: "install-homework", title: "Check the Friday install", verificationMode: "verified",
  dueAt: 1893456000, recipient: {} };
const UNRELEASED_PLAY = { id: "draft-only-local", mediaId: "draft-only-media", formation: "Trips", play: "Draft-only option", type: "Run" };

function boardDailyFixture() {
  const makePost = (id, body, createdAt, plays = []) => ({ id, body, authorName: "Fixture coach", createdAt, plays, mentions: [],
    feedback: { liked: false, likeCount: 0, questionCount: 0 } });
  const first = makePost("4ba8f6bb-26aa-45b0-9d03-26fa0a752880", "Start here for this week's install.", 1796563200);
  const second = makePost("c9ff93d1-4343-45f0-a1c6-e84b0c6572ac", "Walkthrough moved to Friday.", 1796563260,
    [{ id: "retired-wedge", label: "Play unavailable", available: false }]);
  const nextSeason = makePost("ed212793-6474-4bc3-a54d-569b425baad9", "The new-season install is ready.", 1796563320);
  let seasonId = SEASON;
  let posts = [second, first];
  let pinnedPostId = null;
  let pinRevision = 0;
  const writes = [];
  const presentationReads = [];

  async function install(page, role) {
    const canPublish = role !== "player";
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: DAILY_ACTORS[role] },
    } }));
    await page.route(/\/api\/quiz-assignments(?:\?|$)/, (route) => route.fulfill({ json: {
      ok: true, assignments: role === "player" ? [DAILY_HOMEWORK] : [],
    } }));
    await page.route(/\/api\/questions(?:\?|$)/, (route) => route.fulfill({ json: {
      ok: true, questions: [LEGACY_QUESTION], hasMore: false,
      summary: { open: 1, needsResponse: 1, unreviewedComments: 0 },
    } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      const releaseRevision = "a".repeat(64);
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        expect(body).toMatchObject({ expectedActor: DAILY_ACTORS[role], expectedTeamId: "team-e2e" });
        writes.push({ role, body });
        if (!canPublish) return route.fulfill({ status: 403, json: { ok: false } });
        if (body.action === "preview-share") {
          const practice = body.practiceId === PRACTICE.id ? PRACTICE : null;
          const released = practice ? RELEASED_CARDS.slice(3) : (body.playIds || [])
            .map((id) => RELEASED_CARDS.find((card) => card.id === id)).filter(Boolean);
          return route.fulfill({ json: { ok: true, seasonId, releaseRevision, plays: released, practice,
            unavailableCount: (body.playIds?.length || 0) - (practice ? 0 : released.length) } });
        }
        if (body.action === "pin") {
          const post = posts.find((item) => item.id === body.postId);
          if (!post || body.seasonId !== seasonId || body.pinRevision !== pinRevision) {
            return route.fulfill({ status: 409, json: { ok: false, error: "The pinned post changed." } });
          }
          pinnedPostId = body.pinned ? post.id : null;
          pinRevision += 1;
          return route.fulfill({ json: { ok: true, pinnedPostId, pinRevision } });
        }
        const saved = makePost(body.id, body.body, 1796563380,
          body.playIds.map((id) => RELEASED_CARDS.find((card) => card.id === id)));
        saved.mentions = body.mentions.map((mention) => ({ ...mention, label: PRACTICE.label, available: true }));
        posts = [saved, ...posts];
        return route.fulfill({ status: 201, json: { ok: true, post: saved } });
      }

      expect(request.headers()["x-bc-expected-actor"]).toBe(DAILY_ACTORS[role]);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
      if (params.has("catalog")) return route.fulfill({ json: { ok: true, seasonId, releaseRevision, plays: RELEASED_CARDS, practices: [PRACTICE] } });
      const pinnedPost = posts.find((post) => post.id === pinnedPostId) || null;
      if (params.has("presentation") && params.get("practice") === PRACTICE.id) {
        const post = posts.find((item) => item.id === params.get("post"));
        if (post?.mentions.some((mention) => mention.kind === "practice" && mention.id === PRACTICE.id)) {
          presentationReads.push({ role, postId: post.id, practiceId: PRACTICE.id });
          return route.fulfill({ json: { ok: true, title: PRACTICE.label, startIndex: 0, plays: RELEASED_PLAYS.slice(3) } });
        }
      }
      if (params.has("post")) {
        const post = posts.find((item) => item.id === params.get("post"));
        return post ? route.fulfill({ json: { ok: true, seasonId, post, canPublish, pinnedPostId, pinRevision,
          thread: { messages: [], canAsk: !canPublish, canReply: canPublish, canModerate: role === "admin" } } })
          : route.fulfill({ status: 404, json: { ok: false, error: "This post is no longer available." } });
      }
      return route.fulfill({ json: { ok: true, seasonId, posts, pinnedPost, pinRevision, canPublish, nextCursor: null } });
    });
  }

  function rollSeason() {
    seasonId = `${SEASON}-next`;
    posts = [nextSeason];
    pinnedPostId = null;
    pinRevision = 0;
  }

  return { install, first, second, nextSeason, rollSeason, writes, presentationReads };
}

test("reviews released collection and practice shares before adding them to an existing draft", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  const fixture = boardDailyFixture();
  await fixture.install(page, "coach");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  const sourceOrder = [RELEASED_PLAYS[2], UNRELEASED_PLAY, RELEASED_PLAYS[1]];
  await page.evaluate(({ released, local, sourceOrder, practice }) => {
    plays = [...released, local].map((play) => ({ id: play.mediaId, personnel: "11", ...play }));
    filteredPlays = plays.slice();
    const collectionKeys = sourceOrder.map((play) => ({ sourceId: getStablePlaySourceId(plays.find((entry) => entry.mediaId === play.mediaId)) }));
    storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, [{ name: "Friday checks", playKeys: collectionKeys, count: sourceOrder.length }],
      { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
      { id: practice.id, name: practice.label, date: practice.date, plays: [local, released[4], released[3]], playerVisible: true },
      { id: "local-practice", name: "Local practice", date: practice.date, plays: [local], playerVisible: true },
    ], { skipCloudAutoPush: true });
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, { released: RELEASED_PLAYS, local: UNRELEASED_PLAY, sourceOrder, practice: PRACTICE });

  const composer = page.getByRole("dialog", { name: "New team post" });
  const message = composer.getByRole("textbox", { name: "Message" });
  const preview = composer.locator("#teamStreamComposerShare");
  const selected = composer.locator("#teamStreamComposerSelected li");
  const draftText = "Bring your notes to walkthrough.";
  await goToTab(page, "bulletinboard");
  await openBoardComposer(page.locator("#bulletinboard"));
  await message.fill(draftText);
  await composer.getByRole("button", { name: "Close team post composer" }).click();

  await goToTab(page, "playbook");
  await page.locator(`[data-action="sharePlayToBulletin"][data-arg="${RELEASED_CARDS[0].id}"]:visible`).first().click({ timeout: 5_000 });
  await expect(preview).toContainText(RELEASED_CARDS[0].label);
  await expect(preview.getByRole("button", { name: "Add to draft" })).toBeEnabled();
  await expect(message).toHaveValue(draftText);
  await expect(selected).toHaveCount(0);
  await composer.getByRole("button", { name: "Close team post composer" }).click();

  const filterTrigger = page.getByRole("button", { name: "Filter the playbook", exact: true });
  const filterDrawer = await filterTrigger.isVisible();
  if (filterDrawer) await filterTrigger.click();
  await page.locator("#pbCollectionsTrigger").click({ timeout: 5_000 });
  await page.locator(".pb-coll-card").filter({ hasText: "Friday checks" }).locator("[data-action=shareCollectionToBulletin]").click();
  await expect(preview.getByRole("button", { name: "Add to draft" })).toBeEnabled();
  await expect(preview).toContainText(RELEASED_CARDS[2].label);
  await expect(preview).toContainText(RELEASED_CARDS[1].label);
  await expect(preview).toContainText("1 play is unavailable in the current release.");
  await expect(preview).not.toContainText(UNRELEASED_PLAY.play);
  await expect(message).toHaveValue(draftText);
  await expect(selected).toHaveCount(0);
  expect(fixture.writes).toEqual([[RELEASED_CARDS[0].id], sourceOrder.map((play) => play.mediaId)].map((playIds) =>
    ({ role: "coach", body: expect.objectContaining({ action: "preview-share", playIds }) })));
  await preview.getByRole("button", { name: "Add to draft" }).click();
  await expect(selected).toHaveCount(2);
  await expect(selected.nth(0)).toContainText(RELEASED_CARDS[2].label);
  await expect(selected.nth(1)).toContainText(RELEASED_CARDS[1].label);
  await composer.getByRole("button", { name: "Close team post composer" }).click();
  const collections = page.getByRole("dialog", { name: "Saved collections" });
  if (await collections.isVisible()) await collections.getByRole("button", { name: "Close collections" }).click();
  if (filterDrawer && await filterTrigger.getAttribute("aria-expanded") === "true") {
    await page.getByRole("button", { name: "Close filters drawer" }).click();
  }

  await goToTab(page, "script");
  const actionsButton = page.locator('[data-action="openPageActions"]:visible').first();
  const actions = page.locator("#pageActionsSheet");
  const openLibrary = async () => {
    await actionsButton.click({ timeout: 5_000 });
    await actions.getByRole("button", { name: "Load", exact: true }).click({ timeout: 5_000 });
    await expect(actions.getByRole("heading", { name: "Load practice script" })).toBeVisible();
  };
  const sharePractice = (name) => actions.getByRole("button", { name: `Share ${name} to Bulletin Board`, exact: true });
  await openLibrary();
  await sharePractice("Local practice").click({ timeout: 5_000 });
  await expect(actions).toBeHidden();
  await expect(preview).toContainText("This practice is missing from the current player release.");
  await expect(preview.getByRole("button", { name: "Add practice link" })).toHaveCount(0);
  await expect(message).toHaveValue(draftText);
  await composer.getByRole("button", { name: "Close team post composer" }).click();
  await openLibrary();
  await sharePractice(PRACTICE.label).click({ timeout: 5_000 });
  await expect(preview.getByRole("button", { name: "Add practice link" })).toBeEnabled();
  const practicePreview = await preview.innerText();
  expect(practicePreview.indexOf(RELEASED_CARDS[3].label)).toBeGreaterThanOrEqual(0);
  expect(practicePreview.indexOf(RELEASED_CARDS[3].label)).toBeLessThan(practicePreview.indexOf(RELEASED_CARDS[4].label));
  await expect(preview).not.toContainText(UNRELEASED_PLAY.play);
  await expect(message).toHaveValue(draftText);
  await preview.getByRole("button", { name: "Add practice link" }).click();
  await expect(message).toHaveValue(`${draftText}\n@${PRACTICE.label}`);
  await expect(selected).toHaveCount(2);
  expect(fixture.writes.slice(2)).toEqual(["local-practice", PRACTICE.id].map((practiceId) =>
    ({ role: "coach", body: expect.objectContaining({ action: "preview-share", practiceId }) })));

  await composer.getByRole("button", { name: "Post to Bulletin Board" }).click();
  await expect.poll(() => fixture.writes.length).toBe(5);
  expect(fixture.writes[4]).toMatchObject({ body: { playIds: [RELEASED_CARDS[2].id, RELEASED_CARDS[1].id],
    mentions: [expect.objectContaining({ kind: "practice", id: PRACTICE.id })] } });
  await assertNoHorizontalOverflow(page);
});

test("a saved Script card shares the exact practice link a player opens on the Bulletin Board", async ({ page, browser, baseURL }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop workspace.");
  test.setTimeout(60_000);
  const fixture = boardDailyFixture();
  await fixture.install(page, "coach");
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(({ practice, calls }) => {
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
      { id: practice.id, name: practice.label, date: practice.date, plays: calls, playerVisible: true },
      { id: "other-audit-practice", name: "Other released practice", date: practice.date, plays: calls.slice(0, 1), playerVisible: true },
    ], { skipCloudAutoPush: true });
  }, { practice: PRACTICE, calls: RELEASED_PLAYS.slice(3) });
  await goToTab(page, "script");
  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Actions" }).press("Enter");
  await page.getByRole("button", { name: /^Workspace Tools/ }).press("Enter");
  const share = page.locator("#savedScriptsList").getByRole("button", { name: `Share ${PRACTICE.label} to Bulletin Board`, exact: true });
  const composer = page.getByRole("dialog", { name: "New team post" });
  await share.press("Enter");
  const preview = composer.locator("#teamStreamComposerShare");
  await expect(preview).toContainText(PRACTICE.label);
  await expect(preview.getByRole("button", { name: "Add practice link", exact: true })).toBeEnabled();
  await composer.getByRole("button", { name: "Close team post composer" }).press("Enter");
  await expect(share).toBeFocused();
  expect(fixture.writes).toEqual([{ role: "coach", body: expect.objectContaining({ action: "preview-share", practiceId: PRACTICE.id }) }]);

  await share.press("Enter");
  await preview.getByRole("button", { name: "Add practice link", exact: true }).press("Enter");
  await expect(composer.getByRole("textbox", { name: "Message" })).toHaveValue(`@${PRACTICE.label}`);
  await composer.getByRole("button", { name: "Post to Bulletin Board", exact: true }).press("Enter");
  await expect.poll(() => fixture.writes.at(-1)?.body.mentions).toEqual([
    expect.objectContaining({ kind: "practice", id: PRACTICE.id }),
  ]);
  const postId = fixture.writes.at(-1).body.id;
  const audience = await browser.newContext({ baseURL, viewport: page.viewportSize(), serviceWorkers: "block" });
  try {
    const player = await audience.newPage();
    await fixture.install(player, "player");
    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await goToTab(player, "bulletinboard");
    const post = player.locator(`#bulletinboard [data-team-stream-post="${postId}"]`);
    const practiceLink = post.getByRole("button", { name: `@${PRACTICE.label}`, exact: true });
    await practiceLink.press("Enter");
    const presentation = player.locator("#playPresentationOverlay");
    await expect(presentation.locator("#playPresentationTitle")).toContainText(RELEASED_PLAYS[3].play);
    await player.keyboard.press("ArrowRight");
    await expect(presentation.locator("#playPresentationTitle")).toContainText(RELEASED_PLAYS[4].play);
    await presentation.locator("#playPresentationClose").press("Enter");
    await expect(practiceLink).toBeFocused();
    expect(fixture.presentationReads).toEqual([{ role: "player", postId, practiceId: PRACTICE.id }]);
    await assertNoHorizontalOverflow(player);
    await player.screenshot({ path: info.outputPath("received-practice-link.png"), animations: "disabled", scale: "css" });
  } finally {
    await audience.close();
  }
});

test("pins one current post across Home and Board, with staff and player boundaries", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(85_000);
  const fixture = boardDailyFixture();
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const contextOptions = { baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch, viewport: coach.viewportSize(), serviceWorkers: "block" };
  const playerContext = await browser.newContext(contextOptions);
  const adminContext = await browser.newContext(contextOptions);
  const player = await playerContext.newPage();
  const admin = await adminContext.newPage();
  const board = (page) => page.locator("#bulletinboard");
  const home = (page) => page.locator("#teamStreamHome");
  const post = (root, item) => root.locator(`[data-team-stream-post="${item.id}"]`);
  const update = (page) => page.evaluate(() => window.dispatchEvent(new Event("online")));
  try {
    await fixture.install(coach, "coach");
    await fixture.install(player, "player");
    await fixture.install(admin, "admin");
    await login(coach, { role: "coach" });
    await dismissFirstUse(coach);
    await goToTab(coach, "dashboard");
    const coachHome = coach.locator("#coachDailyHome");
    await expect(coachHome.getByRole("heading", { name: "Coach Home", exact: true })).toBeVisible();
    await expect(coachHome.locator("#coachDailyPrep")).toBeVisible();
    await expect(coachHome.locator("#coachDailyPublishing").getByRole("button", { name: "Open Practice" })).toBeVisible();
    await expect(coachHome.locator("#dashQuestionsCard").getByRole("button", { name: /Open inbox/ })).toBeVisible();
    await expect(post(home(coach), fixture.second)).toBeVisible();

    await goToTab(coach, "bulletinboard");
    await choosePostOption(coach, post(board(coach), fixture.first), "Pin post");
    await expect(post(board(coach), fixture.first)).toHaveAttribute("data-team-stream-pinned", "");
    await expect(board(coach).locator("[data-team-stream-pinned]")).toHaveCount(1);
    await expect(post(board(coach), fixture.first)).toHaveCount(1);
    expect(fixture.writes[0]).toMatchObject({ role: "coach", body: { action: "pin", pinned: true,
      seasonId: SEASON, pinRevision: 0, postId: fixture.first.id } });

    await login(player, { role: "player" });
    await dismissFirstUse(player);
    await player.evaluate(async ({ practice, cards }) => {
      const date = new Date().toISOString().slice(0, 10);
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: practice.id, name: practice.label, date,
        playerVisible: true, savedAt: new Date().toISOString(), plays: cards }], { skipCloudAutoPush: true });
      if (typeof loadQuizSuite === "function") await loadQuizSuite();
      if (typeof refreshQuizAssignments === "function") await refreshQuizAssignments({ quiet: true });
    }, { practice: PRACTICE, cards: RELEASED_PLAYS.slice(3) });
    await goToTab(player, "dashboard");
    const daily = player.locator("#playerDashboardHome .player-home-command");
    const practice = daily.locator("[data-daily-task='practice']");
    const homework = daily.locator("[data-daily-task='homework']");
    const practiceAction = practice.getByRole("button", { name: "Open practice" });
    const homeworkAction = homework.getByRole("button", { name: "View homework" });
    await expect(practiceAction).toBeVisible();
    await expect(practice).toContainText(PRACTICE.label);
    await expect(homeworkAction).toBeVisible();
    await expect(homework).toContainText(DAILY_HOMEWORK.title);
    if (hasTouch) {
      for (const action of [practiceAction, homeworkAction]) {
        const { width, height } = await action.boundingBox();
        expect(width).toBeGreaterThanOrEqual(44);
        expect(height).toBeGreaterThanOrEqual(44);
      }
    }
    await expect(post(home(player), fixture.first)).toContainText("Pinned");
    expect(await daily.evaluate((section) => Boolean(section.compareDocumentPosition(
      document.getElementById("teamStreamHome")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);

    await login(admin, { role: "admin" });
    await dismissFirstUse(admin);
    await goToTab(admin, "bulletinboard");
    await expect(post(board(admin), fixture.first)).toContainText("Pinned");
    await choosePostOption(admin, post(board(admin), fixture.second), "Pin post");
    await expect(board(admin).locator("[data-team-stream-pinned]")).toHaveCount(1);
    await expect(post(board(admin), fixture.second)).toContainText("Pinned");
    expect(fixture.writes[1]).toMatchObject({ role: "admin", body: { action: "pin", pinned: true,
      seasonId: SEASON, pinRevision: 1, postId: fixture.second.id } });

    await player.bringToFront();
    await update(player);
    await expect(post(home(player), fixture.second)).toContainText("Pinned");
    await expect(post(home(player), fixture.first)).toHaveCount(0);
    await goToTab(player, "bulletinboard");
    await expect(board(player).locator("[data-action=toggleTeamStreamPin]:visible")).toHaveCount(0);
    const retired = post(board(player), fixture.second).locator(".team-stream-play");
    await expect(retired).toContainText("Unavailable");
    await expect(retired).toHaveJSProperty("tagName", "DIV");

    await admin.bringToFront();
    await choosePostOption(admin, post(board(admin), fixture.second), "Unpin post");
    await expect(board(admin).locator("[data-team-stream-pinned]")).toHaveCount(0);
    expect(fixture.writes[2]).toMatchObject({ role: "admin", body: { action: "pin", pinned: false,
      seasonId: SEASON, pinRevision: 2, postId: fixture.second.id } });
    await choosePostOption(admin, post(board(admin), fixture.first), "Pin post");
    await expect(post(board(admin), fixture.first)).toContainText("Pinned");

    fixture.rollSeason();
    await player.bringToFront();
    await update(player);
    await expect(post(board(player), fixture.nextSeason)).toBeVisible();
    await expect(post(board(player), fixture.first)).toHaveCount(0);
    await expect(board(player).locator("[data-team-stream-pinned]")).toHaveCount(0);
    await goToTab(player, "dashboard");
    await expect(post(home(player), fixture.nextSeason)).toBeVisible();
    await assertNoHorizontalOverflow(player);
  } finally {
    await playerContext.close();
    await adminContext.close();
  }
});
