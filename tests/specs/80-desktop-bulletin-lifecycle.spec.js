const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, timezoneId: "America/New_York", actionTimeout: 10_000 });

const TEAM = "desktop-bulletin-lifecycle";
const SEASON = "desktop-bulletin-december";
const ZONE = "America/New_York";
const NOW = new Date("2026-12-09T16:00:00Z");
const AUDIENCE_REVISION = "c".repeat(64);
const RECEIVERS = { id: "receivers", label: "Receivers" };
const primary = { role: "coach", d1UserId: "audit-coach", label: "Audit Coach" };
const alternate = { role: "coach", d1UserId: "audit-assistant", label: "Audit Assistant" };
const receiver = { role: "player", d1UserId: "audit-receiver", label: "Audit Receiver" };
const lineman = { role: "player", d1UserId: "audit-lineman", label: "Audit Lineman" };

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses local synthetic audiences and server receipts.");
});

const board = (page) => page.locator("#bulletinboard");
const feed = (page) => board(page).getByRole("region", { name: "Team posts", exact: true });
const composer = (page) => page.getByRole("dialog", { name: "New team post", exact: true });
const create = (page) => page.getByRole("button", { name: "Create", exact: true });

async function openComposer(page) {
  await create(page).press("Enter");
  await page.getByRole("menu", { name: "Create", exact: true }).getByRole("menuitem", { name: "New team post", exact: true }).press("Enter");
  await expect(composer(page)).toBeVisible();
}

async function openBoard(page, url = "/") {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toBeAttached();
  await dismissFirstUse(page);
  if (url === "/") await goToTab(page, "bulletinboard");
}

async function installBoard(page, session, scope, respond) {
  await page.clock.setFixedTime(NOW);
  await page.route("**/auth/me", (route) => {
    const actor = session.actor;
    return route.fulfill({ json: { authenticated: true, user: { ...actor, username: actor.d1UserId, teamId: TEAM } } });
  });
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
    const actor = session.actor;
    const staff = actor.role !== "player";
    const envelope = { ok: true, seasonId: scope.seasonId, canPublish: staff, canSchedule: staff, timeZone: ZONE, releaseRevision: "a".repeat(64) };
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    const send = (data, status = 200) => route.fulfill({ status, json: { ...envelope, ...data } });
    if (request.method() === "POST") {
      expect(staff).toBe(true);
      const input = request.postDataJSON();
      expect(input).toMatchObject({ seasonId: scope.seasonId, expectedActor: actor.d1UserId, expectedTeamId: TEAM });
      return respond({ input, params, actor, send });
    }
    if (params.has("catalog")) return send({ plays: [], practices: [] });
    if (params.has("tags")) {
      return send({ revision: AUDIENCE_REVISION, tags: params.get("kind") === "group"
        ? [{ kind: "group", ...RECEIVERS, memberCount: 1, memberLabels: [receiver.label] }]
        : [] });
    }
    return respond({ params, actor, send });
  });
}

function postFor(actor, id, body, extra = {}) {
  return {
    id, body, authorName: actor.label, createdAt: Math.floor(NOW.getTime() / 1000), revision: 0,
    visibilityRevision: 0, canEdit: true, canWithdraw: true, withdrawnAt: null,
    plays: [], mentions: [], tags: [], ...extra,
  };
}

function postLink(id) {
  return "/?" + new URLSearchParams({ tab: "bulletinboard", post: id });
}

function unavailable(send) {
  return send({ ok: false, code: "stream_post_unavailable", error: "This team post is no longer available." }, 404);
}

test("Bulletin drafts recover by account and season and the posted audience controls feed and link visibility", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(70_000);
  const actor = { actor: primary };
  const scope = { seasonId: SEASON };
  const posts = [postFor(primary, "56a82dc0-ccc9-46db-8ca7-9d279cc33d09", "Public warmup plan")];
  const requests = [];
  const allowed = (post, user) => {
    if (user.role === "coach" || !post.audience) return true;
    return post.audience.kind === "groups" && user.d1UserId === receiver.d1UserId;
  };
  const respond = ({ input, params, actor: user, send }) => {
    if (input) {
      requests.push(input);
      expect(input.action).toBeUndefined();
      const audience = input.audience?.kind === "groups"
        ? { kind: "groups", groups: [RECEIVERS] }
        : input.audience;
      const post = postFor(user, input.id, input.body, { audience });
      posts.push(post);
      return send({ post }, 201);
    }
    if (params.has("post")) {
      const post = posts.find(({ id }) => id === params.get("post"));
      if (!post || !allowed(post, user)) return unavailable(send);
      return send({ post: { ...post, canEdit: user.role === "coach", canWithdraw: user.role === "coach" } });
    }
    return send({ posts: posts.filter((post) => allowed(post, user)).slice().reverse()
      .map((post) => ({ ...post, canEdit: user.role === "coach", canWithdraw: user.role === "coach" })), nextCursor: null });
  };

  await page.setViewportSize({ width: 1180, height: 680 });
  await installBoard(page, actor, scope, respond);
  await openBoard(page);
  const text = composer(page).getByRole("textbox", { name: "Message", exact: true });
  const audience = composer(page).getByRole("combobox", { name: "Audience", exact: true });
  const receives = composer(page).getByRole("checkbox", { name: "Receivers", exact: true });
  const toggleSchedule = composer(page).getByRole("button", { name: "Schedule", exact: true });
  const publish = composer(page).getByRole("button", { name: "Post to Bulletin Board", exact: true });
  const schedule = composer(page).locator("#teamStreamComposerScheduleFields");
  const zone = schedule.getByRole("combobox", { name: "Publish time zone", exact: true });
  const playerCopy = "Receivers review the corner adjustment before practice.";
  const staffCopy = "Staff review the scout handout before the meeting.";

  await openComposer(page);
  await text.fill(playerCopy);
  await audience.selectOption("groups");
  await receives.check();
  await composer(page).getByRole("checkbox", { name: "Notify audience", exact: true }).check();
  await toggleSchedule.press("Enter");
  await schedule.getByLabel("Publish date", { exact: true }).fill("2026-12-12");
  await schedule.getByLabel("Publish time", { exact: true }).fill("19:30");
  await zone.selectOption("America/Chicago");
  const confirmSchedule = composer(page).getByRole("button", { name: "Schedule post", exact: true });
  await expect(confirmSchedule).toBeEnabled();
  await expect(confirmSchedule).toBeInViewport();
  await expect(schedule.locator("[data-stream-schedule-audience]")).toHaveText("Receivers");
  await expect(schedule.locator("[data-stream-schedule-alerts]")).toHaveText("Players in this audience");
  await page.screenshot({ path: testInfo.outputPath("scoped-schedule-draft.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(composer(page)).toBeHidden();
  await expect(create(page)).toBeFocused();

  actor.actor = alternate;
  await openBoard(page);
  await openComposer(page);
  await expect(text).toHaveValue("");
  await expect(audience).toHaveValue("team");
  await page.keyboard.press("Escape");

  actor.actor = primary;
  scope.seasonId = "desktop-bulletin-other-season";
  await openBoard(page);
  await openComposer(page);
  await expect(text).toHaveValue("");
  await expect(audience).toHaveValue("team");
  await page.keyboard.press("Escape");

  scope.seasonId = SEASON;
  await openBoard(page);
  await openComposer(page);
  await expect(text).toHaveValue(playerCopy);
  await expect(audience).toHaveValue("groups");
  await expect(receives).toBeChecked();
  await expect(schedule.getByLabel("Publish date", { exact: true })).toHaveValue("2026-12-12");
  await expect(schedule.getByLabel("Publish time", { exact: true })).toHaveValue("19:30");
  await expect(zone).toHaveValue("America/Chicago");
  await composer(page).getByRole("button", { name: "Clear schedule", exact: true }).press("Enter");
  await expect(text).toHaveValue(playerCopy);
  expect(requests).toEqual([]);
  await expect(publish).toBeEnabled();
  await publish.press("Enter");
  await expect(composer(page)).toBeHidden();
  await expect(feed(page).getByText(playerCopy, { exact: true })).toBeVisible();
  await expect(feed(page).getByText("Audience · Receivers", { exact: true })).toBeVisible();
  expect(requests[0]).toMatchObject({
    body: playerCopy, notifyTeam: true, audience: { kind: "groups", groupIds: ["receivers"], revision: AUDIENCE_REVISION },
  });

  await openComposer(page);
  await text.fill(staffCopy);
  await audience.selectOption("staff");
  await expect(composer(page).locator("#teamStreamComposerNotifyTeam")).toBeHidden();
  await publish.press("Enter");
  await expect(feed(page).getByText(staffCopy, { exact: true })).toBeVisible();
  expect(requests[1]).toMatchObject({ body: staffCopy, notifyTeam: false, audience: { kind: "staff" } });
  await assertNoHorizontalOverflow(page);

  for (const account of [receiver, lineman]) {
    const context = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
    try {
      const player = await context.newPage();
      await installBoard(player, { actor: account }, scope, respond);
      await openBoard(player);
      await expect(feed(player).getByText("Public warmup plan", { exact: true })).toBeVisible();
      await expect(feed(player).getByText(playerCopy, { exact: true })).toHaveCount(account === receiver ? 1 : 0);
      await expect(feed(player).getByText(staffCopy, { exact: true })).toHaveCount(0);
      await expect(create(player)).toHaveCount(0);
      const detail = board(player).getByRole("region", { name: "Team post", exact: true });
      await openBoard(player, postLink(requests[0].id));
      await expect(detail.getByText(account === receiver ? playerCopy : "This team post is no longer available.", { exact: true })).toBeVisible();
      await openBoard(player, postLink(requests[1].id));
      await expect(detail.getByText("This team post is no longer available.", { exact: true })).toBeVisible();
    } finally {
      await context.close();
    }
  }
});

test("Scheduled and withdrawn post conflicts recover with the latest revision and no stale action to retry", async ({ page }, testInfo) => {
  const scope = { seasonId: SEASON };
  const post = postFor(primary, "389ed6c1-f0a1-414c-a15a-5eba11647bef", "Audit sideline reminder");
  let item = {
    id: "e0499b66-0fbd-43d5-843e-de13ded4e21a", text: "Audit scheduled practice notes", authorName: primary.label,
    publishAt: Date.parse("2026-12-13T23:00:00Z") / 1000, timeZone: ZONE, revision: 0, status: "scheduled",
  };
  const writes = [];
  let holdSchedule;
  let releaseSchedule;
  let holdArchive;
  let releaseArchive;
  let scheduleConflict = true;
  let restoreConflict = true;
  const respond = async ({ input, params, send }) => {
    if (input) {
      writes.push(input);
      if (input.action === "reschedule") {
        if (scheduleConflict) {
          scheduleConflict = false;
          item = { ...item, publishAt: Date.parse("2026-12-14T22:00:00Z") / 1000, revision: 1 };
          holdSchedule = new Promise((resolve) => { releaseSchedule = resolve; });
          return send({ ok: false, code: "stream_schedule_changed", error: "This scheduled post has changed. Reopen the schedule and try again." }, 409);
        }
        expect(input.scheduleRevision).toBe(item.revision);
        item = { ...item, publishAt: input.publishAt, timeZone: input.timeZone, revision: item.revision + 1 };
        return send({ item });
      }
      expect(input.postId).toBe(post.id);
      if (input.action === "restore" && restoreConflict) {
        restoreConflict = false;
        post.visibilityRevision += 2;
        holdArchive = new Promise((resolve) => { releaseArchive = resolve; });
        return send({ ok: false, code: "stream_visibility_changed", error: "This post’s visibility changed. Refresh the Bulletin Board and try again." }, 409);
      }
      expect(input.visibilityRevision).toBe(post.visibilityRevision);
      expect(["withdraw", "restore"]).toContain(input.action);
      post.withdrawnAt = input.action === "withdraw" ? Math.floor(NOW.getTime() / 1000) : null;
      post.visibilityRevision++;
      return send({ postId: post.id, withdrawnAt: post.withdrawnAt, visibilityRevision: post.visibilityRevision });
    }
    if (params.has("scheduled")) {
      if (holdSchedule) await holdSchedule;
      return send({ items: [item], nextCursor: null });
    }
    if (params.has("withdrawn")) {
      if (holdArchive) await holdArchive;
      const posts = post.withdrawnAt === null ? [] : [{ ...post, text: post.body }];
      return send({ posts, nextCursor: null });
    }
    return send({ posts: post.withdrawnAt === null ? [post] : [], nextCursor: null });
  };

  await page.setViewportSize({ width: 1180, height: 680 });
  await installBoard(page, { actor: primary }, scope, respond);
  await openBoard(page);
  const queueButton = board(page).getByRole("button", { name: "Scheduled posts", exact: true });
  await queueButton.press("Enter");
  const queue = board(page).getByRole("region", { name: "Scheduled posts", exact: true });
  const back = (region) => region.getByRole("button", { name: "Back to Bulletin Board", exact: true });
  const reschedule = queue.getByRole("button", { name: "Reschedule", exact: true });
  const day = queue.getByLabel("Date", { exact: true });
  const time = queue.getByLabel("Time", { exact: true });
  const save = queue.getByRole("button", { name: "Save new time", exact: true });
  await reschedule.press("Enter");
  await expect(day).toBeFocused();
  await day.fill("2026-12-15");
  await time.fill("20:30");
  await save.press("Enter");
  await expect(page.locator(".toast-warning")).toContainText("This scheduled post has changed");
  try {
    await expect(reschedule).toHaveCount(0);
    await expect(back(queue)).toBeFocused();
  } finally {
    releaseSchedule?.();
  }
  await expect(reschedule).toBeVisible();
  await reschedule.press("Enter");
  await expect(day).toHaveValue("2026-12-14");
  await expect(time).toHaveValue("17:00");
  await day.fill("2026-12-15");
  await time.fill("20:30");
  await save.press("Enter");
  await expect(page.locator(".toast-success")).toContainText("Post rescheduled");
  await expect(reschedule).toBeFocused();
  expect(writes.slice(0, 2).map(({ scheduleRevision }) => scheduleRevision)).toEqual([0, 1]);
  expect(writes[1].publishAt).toBe(writes[0].publishAt);
  await page.screenshot({ path: testInfo.outputPath("schedule-recovered.png"), animations: "disabled", scale: "css" });
  await back(queue).press("Enter");
  await expect(queueButton).toBeFocused();

  const card = feed(page).getByRole("article").filter({ hasText: post.body });
  await card.getByRole("button", { name: "Post options", exact: true }).press("Enter");
  await page.getByRole("menuitem", { name: "Withdraw post", exact: true }).press("Enter");
  await expect(card).toHaveCount(0);
  const archiveButton = board(page).getByRole("button", { name: "Withdrawn posts", exact: true });
  await archiveButton.press("Enter");
  const archive = board(page).getByRole("region", { name: "Withdrawn posts", exact: true });
  const restore = archive.getByRole("button", { name: "Restore post", exact: true });
  await restore.press("Enter");
  await expect(page.locator(".toast-warning")).toContainText("This post’s visibility changed");
  try {
    await expect(restore).toHaveCount(0);
    await expect(back(archive)).toBeFocused();
  } finally {
    releaseArchive?.();
  }
  await expect(restore).toBeVisible();
  await restore.press("Enter");
  await expect(archive.getByText("No withdrawn posts.", { exact: true })).toBeVisible();
  await expect(back(archive)).toBeFocused();
  await back(archive).press("Enter");
  await expect(archiveButton).toBeFocused();
  await expect(card).toBeVisible();
  expect(writes.slice(2).map(({ action, visibilityRevision }) => [action, visibilityRevision])).toEqual([
    ["withdraw", 0], ["restore", 1], ["restore", 3],
  ]);
  await assertNoHorizontalOverflow(page);
});
