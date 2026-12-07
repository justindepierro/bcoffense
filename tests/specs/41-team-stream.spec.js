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

test("shares five released plays and opens a play or practice from Team Stream", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses the loopback workspace and synthetic accounts.");
  test.setTimeout(70_000);
  let role = "coach";
  let post = null;
  let releasePublish;
  const publishGate = new Promise((resolve) => { releasePublish = resolve; });
  const writeBodies = [];
  const receiptRequests = [];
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
    if (params.has("catalog")) {
      expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.coach);
      expect(request.headers()["x-bc-expected-team"]).toBe("team-e2e");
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
        title: practice ? PRACTICE.label : "Team Stream",
        plays: practice ? RELEASED_PLAYS.slice(3) : RELEASED_PLAYS,
        startIndex: Math.max(0, RELEASED_PLAYS.findIndex((play) => play.mediaId === params.get("play"))),
      } });
    }
    if (params.has("post")) {
      receiptRequests.push(params.get("post"));
      expect(request.headers()["x-bc-expected-actor"]).toBe(SESSION_USER.coach);
      return route.fulfill({ json: { ok: true, seasonId: SEASON, post } });
    }
    return route.fulfill({ json: { ok: true, seasonId: SEASON, posts: post ? [post] : [], nextCursor: null, canPublish: role === "coach" } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const home = page.locator("#teamStreamHome");
  await home.getByRole("button", { name: "New team post" }).click();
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
    await expect(composer.locator("#teamStreamComposerStatus")).toContainText(/Sending|Posting/);
  } finally {
    releasePublish();
  }
  await expect.poll(() => post?.id).toBeTruthy();
  await expect(composer.locator("#teamStreamComposerReceipt")).toContainText("Posted to Team Stream");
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
  await expect(home.getByRole("button", { name: "New team post" })).toHaveCount(0);
  await home.locator('[data-action="openTeamStream"]').click();
  const stream = page.getByRole("dialog", { name: "Team Stream" });
  const streamPost = stream.locator(`[data-team-stream-post="${post.id}"]`);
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
  await expect(streamPost).toBeVisible();
  await expect(counter).toBeFocused();
  await streamPost.getByRole("button", { name: /@?Friday Walkthrough/ }).click();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("Bubble");
  expect(presentationRequests).toEqual([
    { post: post.id, play: "stream-counter", practice: null },
    { post: post.id, play: null, practice: PRACTICE.id },
  ]);
});
