const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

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
  const cards = RELEASED_PLAYS.map((play, index) => ({
    id: play.mediaId,
    label: `${play.formation} ${play.play}`,
    type: play.type,
    available: true,
    diagramVersion: index === 0 ? "stream-diagram-v1" : "",
  }));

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
