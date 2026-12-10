const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const seasonId = "desktop-bulletin-qa";
const makeId = (index) => `e520ac48-8a9b-48e1-ab4d-${String(index).padStart(12, "0")}`;
const makePost = (index, body) => ({ id: makeId(index), body, authorName: "Fixture coach",
  createdAt: 1796563200 + index, mentions: [], plays: [],
  feedback: { commentCount: 0, questionCount: 0, replyCount: 0, reactionCounts: {} } });
const makeMessage = (index, body, parentId = null) => ({ id: makeId(index), body, parentId,
  kind: parentId ? "reply" : "comment", authorName: "Fixture player", authorRole: "player",
  createdAt: 1796563200 + index, moderationStatus: "approved", depth: parentId ? 1 : 0 });
const json = (route, data) => route.fulfill({ json: { ok: true, seasonId, canPublish: true, ...data } });
const board = (page) => page.locator("#bulletinboard");
const feed = (page) => board(page).getByRole("region", { name: "Team posts", exact: true });
const card = (page, post) => feed(page).locator(`[data-team-stream-post="${post.id}"]`);
const filter = (page, name) => feed(page).getByRole("group", { name: "Board feed filters" }).getByRole("button", { name, exact: true });

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop workspace and local Bulletin Board fixtures.");
});

async function openBoard(page, role = "coach") {
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: role, role, label: `Fixture ${role}`, teamId: "team-e2e", d1UserId: `browsing-${role}` },
  } }));
  await login(page, { role });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
}

test("Automatic refresh keeps the active filter, its later page, and the focused thread in place", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1200, height: 680 });
  await page.clock.install();
  const first = Array.from({ length: 5 }, (_, index) => makePost(20 - index, `Fixture announcement ${index + 1}. ` + "Check practice assignments. ".repeat(8)));
  const later = makePost(12, "Earlier page of announcements");
  const added = makePost(21, "New announcement during refresh");
  const selected = { ...first[2], feedback: { ...first[2].feedback, commentCount: 1 } };
  first[2] = selected;
  const comment = makeMessage(40, "Check the practice group before the first period.");
  const reply = makeMessage(41, "Fixture reply stays in its original thread.", comment.id);
  const additionalReply = makeMessage(42, "New follow-up received while reading.", comment.id);
  let refreshed = false;
  const reads = [];
  await page.route((url) => url.pathname === "/api/team-stream", (route) => {
    const { searchParams } = new URL(route.request().url());
    const active = searchParams.get("filter");
    const before = searchParams.get("before");
    reads.push({ filter: active, before, post: searchParams.get("post") });
    if (searchParams.has("post")) {
      expect(searchParams.get("post")).toBe(selected.id);
      return json(route, { post: selected, pinnedPostId: null, pinRevision: 0,
        thread: { canComment: true, canReply: true, messages: refreshed ? [comment, reply, additionalReply] : [comment, reply], nextCursor: null } });
    }
    if (active === "announcements") {
      return before ? json(route, { posts: [later], nextCursor: null })
        : json(route, { posts: refreshed ? [added, ...first.slice(0, -1)] : first, nextCursor: "announcement-next-page" });
    }
    return json(route, { posts: first, pinnedPost: null, pinRevision: 0, nextCursor: null });
  });
  await openBoard(page);
  await expect(card(page, first[0])).toBeVisible();
  await filter(page, "Announcements").press("Enter");
  await feed(page).getByRole("button", { name: "Load more posts" }).click();
  await expect(card(page, later)).toBeVisible();
  await card(page, selected).getByRole("button", { name: /1 comment/ }).click();
  const thread = card(page, selected).locator(":scope > [data-team-stream-thread]");
  const exact = thread.locator(`[data-team-stream-message="${reply.id}"]`);
  await exact.scrollIntoViewIfNeeded();
  await exact.focus();
  const beforeTop = (await exact.boundingBox()).y;
  const afterScroll = () => exact.evaluate((row) => row.getBoundingClientRect().top);

  const requestCount = reads.length;
  refreshed = true;
  await page.clock.fastForward(21_000);
  await expect(card(page, added)).toBeVisible();
  await expect(thread.getByText(additionalReply.body)).toBeVisible();
  expect(reads.slice(requestCount)).toContainEqual({ filter: "announcements", before: null, post: null });
  expect(reads.slice(requestCount)).toContainEqual({ filter: null, before: null, post: selected.id });
  await expect(exact).toBeFocused();
  await expect.poll(async () => Math.abs((await afterScroll()) - beforeTop)).toBeLessThanOrEqual(2);
  await expect(filter(page, "Announcements")).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, first.at(-1))).toBeVisible();
  await expect(card(page, later)).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("filtered-refresh-keeps-thread.png"), scale: "css", animations: "disabled" });

  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
  });
  const retry = feed(page).locator('[data-action="refreshTeamStream"]');
  await expect(feed(page).getByText("You’re offline. Reconnect to check team posts.")).toBeVisible();
  await expect(thread.getByText(additionalReply.body)).toBeVisible();
  await expect(thread.getByRole("button", { name: "Retry", exact: true })).toBeHidden();
  await expect(exact).toBeFocused();
  await expect(retry).toBeVisible();
  const beforeReconnect = reads.length;
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
  });
  await expect.poll(() => reads.slice(beforeReconnect)).toContainEqual({ filter: null, before: null, post: selected.id });
  await expect(retry).toBeHidden();
  await expect(filter(page, "Announcements")).toHaveAttribute("aria-pressed", "true");
  await expect(exact).toBeFocused();
  await expect.poll(async () => Math.abs((await afterScroll()) - beforeTop)).toBeLessThanOrEqual(2);
});

test("Escape clears an overlapping search and keeps a stale exact reply out of the results", async ({ page }, testInfo) => {
  const post = makePost(1, "The post is still available after the exact reply was removed.");
  const removed = makeMessage(40, "Fixture reply from an older search result.");
  const readA = Promise.withResolvers();
  const readB = Promise.withResolvers();
  const queries = [];
  const searchResult = ({ messageId = null, body = post.body } = {}) => ({ postId: post.id, messageId,
    kind: messageId ? "reply" : "post", body, authorLabel: "Fixture coach", createdAt: post.createdAt });
  await page.route((url) => url.pathname === "/api/team-stream", async (route) => {
    const { searchParams } = new URL(route.request().url());
    if (searchParams.has("search")) {
      const query = searchParams.get("q");
      queries.push(query);
      if (query === "first held term") await readA.promise;
      if (query === "second held term") await readB.promise;
      const results = query === "remaining parent" ? [searchResult({ messageId: removed.id, body: removed.body }), searchResult()]
        : [searchResult({ body: `Held output for ${query}` })];
      return json(route, { results, nextCursor: null });
    }
    if (searchParams.get("message") === removed.id) {
      return route.fulfill({ status: 404, json: { ok: false, code: "stream_message_unavailable", error: "Message no longer available." } });
    }
    if (searchParams.has("post")) return json(route, { post, thread: { messages: [] } });
    if (searchParams.get("filter") === "questions") return json(route, { posts: [], nextCursor: null });
    return json(route, { posts: [post], pinnedPost: null, pinRevision: 0, nextCursor: null });
  });
  try {
    await openBoard(page);
    await filter(page, "Questions").press("Enter");
    const search = board(page).getByRole("searchbox", { name: "Search Bulletin Board" });
    const results = board(page).getByRole("region", { name: "Bulletin Board search results" });
    await search.fill("first held term");
    await expect.poll(() => queries).toContain("first held term");
    await search.fill("second held term");
    await expect.poll(() => queries).toContain("second held term");
    await search.press("Escape");
    readB.resolve();
    readA.resolve();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(results).toBeHidden();
    await expect(filter(page, "Questions")).toHaveAttribute("aria-pressed", "true");
    await expect(feed(page).getByText("No posts with questions yet.")).toBeVisible();

    await search.fill("remaining parent");
    const row = results.getByRole("button", { name: new RegExp(removed.body) });
    await row.press("Enter");
    const detail = board(page).getByRole("region", { name: "Team post", exact: true });
    await expect(detail.getByText("This message is no longer available.")).toBeVisible();
    await detail.getByRole("button", { name: "Back to search results" }).click();
    await expect(search).toHaveValue("remaining parent");
    await expect(search).toBeFocused();
    await expect(row).toHaveCount(0);
    await expect(results.getByRole("button", { name: new RegExp(post.body) })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("search-keeps-the-available-post.png"), scale: "css", animations: "disabled" });
    await results.getByRole("button", { name: new RegExp(post.body) }).press("Enter");
    await expect(detail.getByText(post.body, { exact: true })).toBeVisible();
  } finally {
    readA.resolve();
    readB.resolve();
  }
});

test("A stale pin from a filtered feed refreshes the shared pin without leaving the filter", async ({ page }, testInfo) => {
  const first = makePost(1, "Fixture announcement to pin after a conflict.");
  const other = makePost(2, "Announcement a second coach pinned first.");
  let pinnedPost = null;
  let pinRevision = 0;
  const revisions = [];
  const conflict = "This pin changed. Check the current post and try again.";
  await page.route((url) => url.pathname === "/api/team-stream", (route) => {
    const request = route.request();
    const { searchParams } = new URL(request.url());
    if (request.method() === "POST") {
      const { action, postId, pinned, pinRevision: requestedRevision } = request.postDataJSON();
      expect({ action, postId, pinned }).toEqual({ action: "pin", postId: first.id, pinned: true });
      revisions.push(requestedRevision);
      if (revisions.length === 1) {
        pinRevision++;
        pinnedPost = other;
      }
      if (requestedRevision !== pinRevision) {
        return route.fulfill({ status: 409, json: { ok: false, code: "stream_pin_changed", error: conflict } });
      }
      pinnedPost = first;
      return json(route, { pinnedPostId: first.id, pinRevision: ++pinRevision });
    }
    if (searchParams.has("post")) return json(route, { post: first, pinnedPostId: pinnedPost?.id || null, pinRevision });
    return json(route, { posts: [other, first], nextCursor: null,
      ...(searchParams.has("filter") ? { pinnedPost: null, pinRevision: null } : { pinnedPost, pinRevision }) });
  });
  await openBoard(page);
  await expect(card(page, first)).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await filter(page, "Announcements").click();
  const options = card(page, first).getByRole("button", { name: "Post options" });
  const menu = page.getByRole("menu", { name: "Post options" });
  const pin = menu.getByRole("menuitem", { name: "Pin post" });
  await options.press("Enter");
  await expect(menu).toBeVisible();
  await options.press("ArrowDown");
  await expect(pin).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(options).toBeFocused();
  await options.press("Enter");
  await options.press("Home");
  await expect(pin).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => revisions).toEqual([0]);
  await expect(page.locator(".toast-warning")).toHaveText(conflict);
  await expect(card(page, other)).toHaveAttribute("data-team-stream-pinned", "");
  await expect(filter(page, "Announcements")).toHaveAttribute("aria-pressed", "true");
  await expect(options).toBeFocused();
  await options.press("Enter");
  await pin.press("Enter");
  await expect(card(page, first)).toHaveAttribute("data-team-stream-pinned", "");
  await expect(card(page, other)).not.toHaveAttribute("data-team-stream-pinned", "");
  expect(revisions).toEqual([0, 1]);
  await expect(options).toBeFocused();
  await expect(page.locator(".toast-success")).toHaveText("Post pinned");
  await page.screenshot({ path: testInfo.outputPath("pinned-filter-dark.png"), scale: "css", animations: "disabled" });
});
