const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

const SEASON = "calendar-season";
const DECEMBER = "2026-12";
const JANUARY = "2027-01";
const PUBLISHED = {
  id: "528b0549-28f2-4ccc-99e9-99513257d80e", authorName: "Fixture coach", createdAt: 1796743200,
  body: "Bring the blue playbook to the field.", plays: [], mentions: [],
  event: { kind: "practice", title: "Saturday walkthrough", date: "2026-12-12", startTime: "10:00",
    endDate: "", endTime: "11:30", timeZone: "America/New_York", location: "North field" },
};

test.use({ serviceWorkers: "block" });

test("Team calendar shows published dates on Home and lets staff add an event on a selected day", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  test.setTimeout(75_000);
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const writes = [];
  const detailReads = [];
  const publish = Promise.withResolvers();
  let saved;

  async function runAs(page, role) {
    const identity = { username: role, role, label: `Fixture ${role}`, teamId: "calendar-team", d1UserId: `calendar-${role}` };
    await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
    await page.route(/\/api\/team-calendar(?:\?|$)/, async (route) => {
      const request = route.request();
      expect(request.headers()["x-bc-expected-team"]).toBe(identity.teamId);
      expect(request.headers()["x-bc-expected-actor"]).toBe(identity.d1UserId);
      const month = new URL(request.url()).searchParams.get("month");
      const events = month === DECEMBER ? [PUBLISHED, saved].filter(Boolean).map(({ id, event }) => ({ id, event })) : [];
      return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events, nextCursor: null } });
    });
    await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ role, body });
        await publish.promise;
        saved = { id: body.id, authorName: identity.label, createdAt: 1796743201, body: body.body, plays: [], mentions: [], event: body.event };
        return route.fulfill({ status: 201, json: { ok: true, post: saved } });
      }
      const query = new URL(request.url()).searchParams;
      const postId = query.get("post");
      if (postId) {
        detailReads.push({ role, postId });
        const post = [PUBLISHED, saved].find((item) => item?.id === postId);
        return route.fulfill({ json: { ok: true, seasonId: SEASON, post, canPublish: role === "coach" } });
      }
      if (query.has("catalog")) {
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: null, plays: [], practices: [] } });
      }
      return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish: role === "coach", posts: [], nextCursor: null } });
    });
    await login(page, { role });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
  }

  const calendar = (page) => page.getByRole("region", { name: "Team calendar", exact: true });
  const title = "Bring signed forms";

  try {
    await runAs(coach, "coach");
    const staff = calendar(coach);
    await expect(staff.getByRole("heading", { name: "December 2026" })).toBeVisible();
    await expect(staff.getByRole("button", { name: "Open Saturday walkthrough on Bulletin Board" })).toBeVisible();
    const selectedDay = staff.locator('[data-team-calendar-day="2026-12-14"]');
    await selectedDay.click();
    await expect(selectedDay).toHaveAttribute("aria-pressed", "true");
    await expect(staff.getByText("No events on this day.")).toBeVisible();
    await staff.getByRole("button", { name: "Add event" }).click();
    const composer = coach.getByRole("dialog", { name: "New team post" });
    await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue("2026-12-14");
    await composer.getByRole("combobox", { name: "Event type" }).selectOption("deadline");
    await composer.getByLabel("Date only").check();
    await composer.getByLabel("Event title").fill(title);
    try {
      await composer.getByRole("button", { name: "Post to Bulletin Board" }).click();
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toMatchObject({ role: "coach", body: { event: { title, kind: "deadline", date: "2026-12-14" } } });
      await expect(staff.getByText(title, { exact: true })).toBeVisible();
      await expect(staff.getByText("Posting…", { exact: true })).toBeVisible();
    } finally {
      publish.resolve();
    }
    await expect(staff.getByRole("button", { name: `Open ${title} on Bulletin Board` })).toBeVisible();

    await runAs(player, "player");
    const home = calendar(player);
    await expect(player.locator("#playerDashboardHome #teamCalendarHome")).toBeVisible();
    await expect(home.getByRole("button", { name: "Add event" })).toHaveCount(0);
    await expect(home.getByRole("button", { name: `Open ${title} on Bulletin Board` })).toBeVisible();
    await expect(home.getByText(PUBLISHED.body, { exact: true })).toHaveCount(0);
    await home.getByRole("button", { name: "Next month" }).click();
    await expect(home.getByRole("heading", { name: "January 2027" })).toBeVisible();
    await expect(home.getByText("No events this month.")).toBeVisible();
    await home.getByRole("button", { name: "Previous month" }).click();
    await expect(home.getByRole("heading", { name: "December 2026" })).toBeVisible();
    const source = home.getByRole("button", { name: "Open Saturday walkthrough on Bulletin Board" });
    await expect(source).toBeVisible();
    await assertNoHorizontalOverflow(player);
    await source.click();
    const detail = player.locator("#bulletinboard").getByRole("region", { name: "Team post", exact: true });
    await expect(detail.getByRole("heading", { name: PUBLISHED.event.title })).toBeVisible();
    await expect(detail.getByText(PUBLISHED.body, { exact: true })).toBeVisible();
    expect(detailReads).toEqual([{ role: "player", postId: PUBLISHED.id }]);
  } finally {
    publish.resolve();
    await playerContext.close();
  }
});
