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

const SECOND_EVENT = {
  id: "56835761-8240-467b-8a91-8a8d26871405",
  event: { ...PUBLISHED.event, kind: "meeting", title: "Captains meeting", startTime: "12:00", endTime: "12:30" },
};

test.use({ serviceWorkers: "block" });

async function chooseCreate(page, item) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("menu", { name: "Create", exact: true }).getByRole("menuitem", { name: item, exact: true }).click();
}

test("staff can enable and revoke the calendar link and players can copy it", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const version = "528b0549-28f2-4ccc-99e9-99513257d80e";
  const replacement = "56835761-8240-467b-8a91-8a8d26871405";
  const feedUrl = (key) => new URL(`/api/team-calendar-feed.ics?key=${key}.${"e".repeat(64)}`, baseURL).href;
  const url = feedUrl(version);
  const requests = [];
  let activeVersion = null;
  let failFirstPlayerRead = true;

  async function install(page, role) {
    const identity = { username: role, role, label: `Fixture ${role}`, teamId: "calendar-team", d1UserId: `calendar-${role}` };
    const canManage = role === "coach";
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        async writeText(value) { window.copiedCalendarLink = value; },
      } });
    });
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => route.fulfill({
      json: { ok: true, seasonId: SEASON, posts: [], nextCursor: null, canPublish: canManage },
    }));
    await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => route.fulfill({
      json: { ok: true, month: new URL(route.request().url()).searchParams.get("month"), seasonId: SEASON, events: [], nextCursor: null },
    }));
    await page.route("**/api/team-calendar-subscription", async (route) => {
      const request = route.request();
      const method = request.method();
      const headers = request.headers();
      expect(headers["x-bc-expected-team"]).toBe(identity.teamId);
      expect(headers["x-bc-expected-actor"]).toBe(identity.d1UserId);
      requests.push([role, method, headers["if-match"]]);
      if (method === "GET" && role === "player" && failFirstPlayerRead) {
        failFirstPlayerRead = false;
        return route.fulfill({ status: 503, json: { ok: false } });
      }
      if (method === "POST") {
        expect(canManage).toBe(true);
        activeVersion = version;
      } else if (method === "DELETE") {
        expect(canManage).toBe(true);
        if (headers["if-match"] !== `"${activeVersion}"`) {
          return route.fulfill({ status: 412, json: { ok: false } });
        }
        activeVersion = null;
      }
      return route.fulfill({ json: { ok: true, url: activeVersion ? feedUrl(activeVersion) : null, version: activeVersion, canManage } });
    });
    await login(page, { role });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
  }

  const subscribe = (page) => page.getByRole("region", { name: "Team calendar", exact: true })
    .getByRole("button", { name: "Subscribe", exact: true });
  const open = (page) => subscribe(page).press("Enter");
  const dialog = (page) => page.getByRole("dialog", { name: "Subscribe to team calendar", exact: true });
  const link = (page) => dialog(page).getByRole("textbox", { name: "Subscription link" });
  const close = (page) => dialog(page).getByRole("button", { name: "Close calendar subscription", exact: true }).click();
  try {
    await Promise.all([install(coach, "coach"), install(player, "player")]);
    expect(requests).toEqual([]);

    await open(player);
    const retry = dialog(player).getByRole("button", { name: "Try again", exact: true });
    await expect(retry).toBeFocused();
    await retry.press("Enter");
    await expect(dialog(player).getByText("A coach can enable the team calendar subscription.")).toBeVisible();
    await expect(dialog(player).getByRole("button", { name: "Enable subscription" })).toHaveCount(0);
    await player.keyboard.press("Escape");
    await expect(dialog(player)).toBeHidden();
    await expect(subscribe(player)).toBeFocused();

    await open(coach);
    await dialog(coach).getByRole("button", { name: "Enable subscription" }).click();
    const showLink = (page) => dialog(page).getByRole("button", { name: "Show link", exact: true });
    await expect(showLink(coach)).toHaveAttribute("aria-expanded", "false");
    await expect(link(coach)).toHaveCount(0);
    await showLink(coach).click();
    await expect(link(coach)).toHaveValue(url);
    await expect(dialog(coach).getByRole("button", { name: "Hide link", exact: true })).toHaveAttribute("aria-expanded", "true");
    await open(player);
    await expect(dialog(player).getByRole("button", { name: "Revoke link" })).toHaveCount(0);
    const copy = dialog(player).getByRole("button", { name: "Copy subscription link" });
    await copy.click();
    await expect.poll(() => player.evaluate(() => window.copiedCalendarLink)).toBe(url);
    await expect(link(player)).toHaveCount(0);
    await player.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new Error("Clipboard unavailable"); };
    });
    await copy.click();
    await expect(link(player)).toHaveValue(url);
    await expect(link(player)).toBeFocused();
    await dialog(player).getByRole("button", { name: "Hide link", exact: true }).click();
    await expect(link(player)).toHaveCount(0);
    await close(player);

    const revoke = dialog(coach).getByRole("button", { name: "Revoke link", exact: true });
    const confirm = coach.getByRole("dialog", { name: "Revoke calendar link?", exact: true });
    await revoke.press("Enter");
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(revoke).toBeFocused();
    await revoke.press("Enter");
    activeVersion = replacement;
    await confirm.getByRole("button", { name: "Revoke link", exact: true }).click();
    const refresh = dialog(coach).getByRole("button", { name: "Refresh link", exact: true });
    await expect(refresh).toBeFocused();
    await refresh.press("Enter");
    await expect(dialog(coach).getByRole("button", { name: "Copy subscription link", exact: true })).toBeFocused();
    await showLink(coach).click();
    await expect(link(coach)).toHaveValue(feedUrl(replacement));
    await revoke.press("Enter");
    await confirm.getByRole("button", { name: "Revoke link", exact: true }).click();
    await expect(dialog(coach).getByRole("button", { name: "Enable subscription" })).toBeVisible();
    await open(player);
    await expect(link(player)).toHaveCount(0);
    await expect(dialog(player).getByText("A coach can enable the team calendar subscription.")).toBeVisible();
    expect(requests.filter(([, method]) => method !== "GET")).toEqual([
      ["coach", "POST", undefined], ["coach", "DELETE", `"${version}"`], ["coach", "DELETE", `"${replacement}"`],
    ]);
  } finally {
    await playerContext.close();
  }
});

test("keeps the staff Create menu in the floating Playbook slot while both surfaces scroll", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  const scope = { ok: true, seasonId: SEASON, canPublish: true };
  const items = Array.from({ length: 20 }, (_, index) => ({
    id: `98000000-0000-4000-8000-${String(index).padStart(12, "0")}`, authorName: identity.label,
    createdAt: PUBLISHED.createdAt - index, body: `Team note ${index + 1}`, plays: [], mentions: [],
  }));
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const events = month === DECEMBER ? items.map(({ id, body }, index) => ({ id, postToBulletin: false,
      event: { ...PUBLISHED.event, title: body, date: `2026-12-${String(index + 9).padStart(2, "0")}` } })) : [];
    return route.fulfill({ json: { ...scope, month, events, nextCursor: null } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("catalog")) return route.fulfill({ json: { ...scope, releaseRevision: null, plays: [], practices: [] } });
    return route.fulfill({ json: { ...scope, posts: items, nextCursor: null } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  const trigger = page.getByRole("button", { name: "Create", exact: true });
  const menu = page.getByRole("menu", { name: "Create", exact: true });
  const measure = () => trigger.evaluate((button) => {
    const visibleBox = (selector, minOpacity = .01) => {
      const element = document.querySelector(selector);
      if (!element?.getClientRects().length) return null;
      const style = getComputedStyle(element);
      return style.visibility === "hidden" || Number(style.opacity) < minOpacity ? null : element.getBoundingClientRect().toJSON();
    };
    const box = button.getBoundingClientRect().toJSON();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { box, width: document.documentElement.clientWidth, height: window.innerHeight, receivesHit: button.contains(hit),
      tools: visibleBox("#quickToolsFab"), nav: visibleBox("#mobilePrimaryNav"), sync: visibleBox("#workspaceSyncDock", .9) };
  });
  const overlaps = (box, other) => Boolean(other && box.right > other.left && box.left < other.right &&
    box.bottom > other.top && box.top < other.bottom);
  const checkPosition = ({ box, width, height, tools, nav, sync, receivesHit }) => {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThan(width / 2);
    expect(box.right).toBeLessThanOrEqual(width);
    expect(box.bottom).toBeLessThanOrEqual(height);
    expect(height - box.bottom).toBeLessThanOrEqual(170);
    expect(receivesHit).toBe(true);
    expect(overlaps(box, nav)).toBe(false);
    expect(overlaps(box, sync)).toBe(false);
    if (tools) {
      expect(tools.left - box.right).toBeGreaterThanOrEqual(0);
      expect(tools.left - box.right).toBeLessThanOrEqual(16);
      expect(Math.abs(box.top + box.height / 2 - tools.top - tools.height / 2)).toBeLessThanOrEqual(2);
    } else expect(width - box.right).toBeLessThanOrEqual(40);
  };
  const insets = ({ box, tools, width, height }) => ({ right: width - (tools || box).right, bottom: height - box.bottom });
  const checkInsets = (first, second) => {
    const position = `Viewport insets before/after: ${JSON.stringify([first, second])}`;
    // WebKit can reserve a few pixels for its scrollbar while the panel scrolls.
    expect(Math.abs(first.right - second.right), position).toBeLessThanOrEqual(8);
    expect(Math.abs(first.bottom - second.bottom), position).toBeLessThanOrEqual(1);
  };
  const scrollContent = (selector) => page.evaluate(async (contentSelector) => {
    const anchor = document.querySelector(contentSelector);
    const candidates = [document.scrollingElement];
    for (let element = anchor?.parentElement; element && element !== document.body; element = element.parentElement) {
      if (["auto", "scroll"].includes(getComputedStyle(element).overflowY)) candidates.unshift(element);
    }
    const scroller = candidates.find((element) => element && element.scrollHeight - element.clientHeight > 100);
    if (!scroller || !anchor) return 0;
    const before = anchor.getBoundingClientRect().top;
    scroller.scrollTop += scroller.scrollTop > 80 ? -80 : 80;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return Math.abs(anchor.getBoundingClientRect().top - before);
  }, selector);

  let dashboardInsets;
  for (const { tab, content, action, dialog } of [
    { tab: "dashboard", content: "#teamCalendarHome .team-calendar-event", action: "Add calendar event", dialog: "New event" },
    { tab: "bulletinboard", content: "#teamStreamBody [data-team-stream-post]", action: "New team post", dialog: "New team post" },
  ]) {
    await goToTab(page, tab);
    await expect(page.locator(content).first()).toBeVisible();
    await expect(trigger).toHaveCount(1);
    await expect(trigger).toBeInViewport({ ratio: 1 });
    const initial = await measure();
    checkPosition(initial);
    expect(await scrollContent(content)).toBeGreaterThan(50);
    const scrolled = await measure();
    checkPosition(scrolled);
    checkInsets(insets(initial), insets(scrolled));
    if (dashboardInsets) checkInsets(dashboardInsets, insets(initial));
    else dashboardInsets = insets(initial);

    if (page.viewportSize().width <= 640) {
      await page.evaluate(() => window.setWorkspaceSyncStatus("cloud", "error", { label: "Calendar fixture sync needs attention" }));
      await expect(page.locator("#workspaceSyncDock")).toHaveCSS("opacity", "1");
      checkPosition(await measure());
      await page.evaluate(() => window.setWorkspaceSyncStatus("cloud", "idle"));
    }

    await trigger.press("Enter");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu.getByRole("menuitem", { name: "Add calendar event", exact: true })).toBeFocused();
    await expect(menu.getByRole("menuitem", { name: "New team post", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await chooseCreate(page, action);
    const composer = page.getByRole("dialog", { name: dialog, exact: true });
    await expect(composer).toBeVisible();
    await composer.getByRole("button", { name: "Close team post composer" }).click();
    await expect(trigger).toBeFocused();
  }
  await goToTab(page, "playbook");
  await expect(trigger).toHaveCount(0);
});

test("refreshes all loaded calendar pages together and keeps them on a transient failure", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "player", role: "player", label: "Fixture player", teamId: "calendar-team", d1UserId: "calendar-player" };
  const updated = { ...PUBLISHED, event: { ...PUBLISHED.event, title: "Walkthrough moved", date: "2026-12-14", sequence: 1 } };
  const added = { ...SECOND_EVENT, event: { ...SECOND_EVENT.event, title: "Added independent practice", date: "2026-12-19" } };
  const saved = { id: "ddffb354-0a22-4fcd-845c-f5c80e829c5a", seasonId: SEASON, postToBulletin: false,
    event: { ...PUBLISHED.event, title: "Locally confirmed practice", date: "2026-12-28" } };
  const cursorFor = ({ id, event }) => `${event.date}|${event.startTime || ""}|${id}`;
  const reads = [];
  let refresh = false;
  let failNextSecondPage = true;

  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) =>
    route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish: false, posts: [], nextCursor: null } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    const month = query.get("month");
    const after = query.get("after");
    reads.push(after);
    if (refresh && after && failNextSecondPage) {
      failNextSecondPage = false;
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    const events = refresh ? (!after ? [updated] : after === cursorFor(updated) ? [added] : [saved])
      : (after ? [SECOND_EVENT] : [PUBLISHED]);
    const nextCursor = !after || (refresh && after === cursorFor(updated)) ? cursorFor(events[0]) : null;
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events, nextCursor } });
  });
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");

  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const item = ({ event }) => calendar.getByRole("button", { name: `Open ${event.title} event details`, exact: true });
  await expect(item(PUBLISHED)).toBeVisible();
  await calendar.getByRole("button", { name: "Load more events", exact: true }).click();
  await expect(item(SECOND_EVENT)).toBeVisible();

  refresh = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(calendar.getByText("Couldn’t load team events. Try again.", { exact: true })).toBeVisible();
  await expect(item(PUBLISHED)).toBeVisible();
  await expect(item(SECOND_EVENT)).toBeVisible();
  await expect(item(updated)).toHaveCount(0);

  await calendar.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(item(updated)).toBeVisible();
  await expect(item(added)).toBeVisible();
  await expect(calendar.getByRole("button", { name: "Load more events", exact: true })).toBeFocused();
  await expect(item(PUBLISHED)).toHaveCount(0);
  await expect(item(SECOND_EVENT)).toHaveCount(0);
  expect(reads).toEqual([null, cursorFor(PUBLISHED), null, cursorFor(updated), null, cursorFor(updated)]);

  await page.evaluate((post) => teamCalendarEventSaved(post), saved);
  await expect.poll(() => reads.length).toBe(8);
  const more = calendar.getByRole("button", { name: "Load more events", exact: true });
  await expect(more).toBeEnabled();
  await expect(item(saved)).toBeVisible();
  await more.click();
  await expect(more).toBeHidden();
  await expect(item(saved)).toBeVisible();
  expect(reads.slice(6)).toEqual([null, cursorFor(updated), cursorFor(added)]);
});

test("Team calendar shows published dates on Home and lets staff post an event on a selected day", async ({ page: coach, browser, baseURL }, testInfo) => {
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
      const events = month === DECEMBER ? [PUBLISHED, SECOND_EVENT, saved].filter(Boolean).map(({ id, event }) => ({ id, event })) : [];
      return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events, nextCursor: null } });
    });
    await page.route(/\/api\/team-stream(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ role, body });
        await publish.promise;
        saved = { id: body.id, authorName: identity.label, createdAt: 1796743201, body: body.body, plays: [], mentions: [],
          postToBulletin: body.postToBulletin, event: body.event };
        return route.fulfill({ status: 201, json: { ok: true, post: saved } });
      }
      const query = new URL(request.url()).searchParams;
      const postId = query.get("post");
      if (postId) {
        detailReads.push({ role, postId, calendar: query.get("calendarDetail") });
        const post = [PUBLISHED, saved].find((item) => item?.id === postId);
        return route.fulfill({ json: { ok: true, seasonId: SEASON, post, canPublish: role === "coach" } });
      }
      if (query.has("catalog")) {
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision: null, plays: [], practices: [] } });
      }
      return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish: role === "coach",
        posts: saved?.postToBulletin ? [saved] : [], nextCursor: null } });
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
    await expect(staff.getByRole("heading", { name: "Sat, Dec 12" })).toBeVisible();
    const walkthrough = staff.getByRole("button", { name: "Open Saturday walkthrough event details" });
    await expect(walkthrough).toBeVisible();
    await expect(walkthrough).toHaveAccessibleDescription(/Sat, Dec 12 Practice.*10:00 AM.*North field/);
    const busyDay = staff.getByRole("button", { name: "Saturday, December 12, 2 events", exact: true });
    await expect(busyDay.locator(".team-calendar-day-count")).toHaveText("2");
    const selectedDay = staff.locator('[data-team-calendar-day="2026-12-14"]');
    await selectedDay.click();
    await expect(selectedDay).toHaveAttribute("aria-pressed", "true");
    await expect(staff.getByText("No events on this day.")).toBeVisible();
    await staff.getByRole("button", { name: "Add event on Monday, December 14", exact: true }).click();
    const composer = coach.getByRole("dialog", { name: "New event", exact: true });
    await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue("2026-12-14");
    await composer.getByRole("combobox", { name: "Event type" }).selectOption("deadline");
    await composer.getByLabel("Date only").check();
    await composer.getByLabel("Event title").fill(title);
    try {
      const postToBulletin = composer.getByRole("checkbox", { name: "Post to Bulletin Board", exact: true });
      await expect(postToBulletin).not.toBeChecked();
      await postToBulletin.check();
      await composer.getByRole("button", { name: "Save and post", exact: true }).click();
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toMatchObject({ role: "coach", body: {
        postToBulletin: true, event: { title, kind: "deadline", date: "2026-12-14" },
      } });
      await expect(staff.getByText(title, { exact: true })).toBeVisible();
      await expect(staff.getByText("Posting…", { exact: true })).toBeVisible();
    } finally {
      publish.resolve();
    }
    await expect(staff.getByRole("button", { name: `Open ${title} event details` })).toBeVisible();
    await expect(composer).toBeHidden();
    await goToTab(coach, "bulletinboard");
    await expect(coach.locator("#bulletinboard").getByRole("heading", { name: title, exact: true })).toBeVisible();

    await runAs(player, "player");
    const home = calendar(player);
    await expect(player.locator("#playerDashboardHome #teamCalendarHome")).toBeVisible();
    await expect(player.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
    await expect(home.getByRole("button", { name: "Add event" })).toHaveCount(0);
    await expect(home.getByRole("button", { name: "Copy Saturday walkthrough" })).toHaveCount(0);
    await expect(home.getByRole("button", { name: `Open ${title} event details` })).toBeVisible();
    await expect(home.getByText(PUBLISHED.body, { exact: true })).toHaveCount(0);
    const lastDecemberDay = home.locator('[data-team-calendar-day="2026-12-31"]');
    const firstJanuaryDay = home.locator('[data-team-calendar-day="2027-01-01"]');
    await lastDecemberDay.focus();
    await lastDecemberDay.press("ArrowRight");
    await expect(firstJanuaryDay).toBeFocused();
    await expect(firstJanuaryDay).toBeInViewport();
    await expect(home.getByRole("heading", { name: "January 2027" })).toBeVisible();
    await firstJanuaryDay.press("ArrowLeft");
    await expect(lastDecemberDay).toBeFocused();
    await expect(lastDecemberDay).toBeInViewport();
    await expect(home.getByRole("heading", { name: "December 2026" })).toBeVisible();
    await home.getByRole("button", { name: "Next month" }).click();
    await expect(home.getByRole("heading", { name: "January 2027" })).toBeVisible();
    await expect(home.getByText("No events this month.")).toBeVisible();
    await home.getByRole("button", { name: "Today", exact: true }).click();
    await expect(home.getByRole("heading", { name: "December 2026" })).toBeVisible();
    await expect(home.locator('[aria-current="date"]')).toHaveAttribute("aria-pressed", "true");
    await expect(home.getByText("No events on this day.")).toBeVisible();
    await home.getByRole("button", { name: "Back to month" }).click();
    const source = home.getByRole("button", { name: "Open Saturday walkthrough event details" });
    await expect(source).toBeVisible();
    await assertNoHorizontalOverflow(player);
    await source.click();
    const eventDetails = player.getByRole("dialog", { name: "Event details", exact: true });
    await expect(eventDetails.getByText(PUBLISHED.body, { exact: true })).toBeVisible();
    await expect(player.locator("#dashboard")).toBeVisible();
    const openBulletin = eventDetails.getByRole("button", { name: "Open Bulletin Board post", exact: true });
    await expect(openBulletin).toBeVisible();
    expect(await openBulletin.evaluate((button) => {
      const notes = button.closest(".team-calendar-detail").querySelector(".team-stream-card-copy");
      return Boolean(button.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    await openBulletin.click();
    await expect(eventDetails).toBeHidden();
    const detail = player.locator("#bulletinboard").getByRole("region", { name: "Team post", exact: true });
    await expect(player.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
    await expect(detail.getByRole("heading", { name: PUBLISHED.event.title })).toBeVisible();
    await expect(detail.getByText(PUBLISHED.body, { exact: true })).toBeVisible();
    expect(detailReads).toEqual([
      { role: "player", postId: PUBLISHED.id, calendar: "1" },
      { role: "player", postId: PUBLISHED.id, calendar: null },
    ]);
  } finally {
    publish.resolve();
    await playerContext.close();
  }
});

test("uses the newly selected date for an untouched calendar entry and preserves an edited draft", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const initialDate = "2026-12-17";
  const nextDate = "2026-12-18";
  const identity = { username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  let saved;
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON, nextCursor: null,
      events: saved?.event.date.startsWith(month) ? [saved] : [] } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const scope = { ok: true, seasonId: SEASON, canPublish: true };
    if (route.request().method() === "POST") {
      const { id, body, event, postToBulletin, audience } = route.request().postDataJSON();
      if (event.date === "2026-12-20") return route.fulfill({ status: 503, json: { ok: false } });
      saved = { id, body, event, postToBulletin, audience, plays: [], mentions: [] };
      return route.fulfill({ status: 201, json: { ...scope, post: saved } });
    }
    const query = new URL(route.request().url()).searchParams;
    if (query.has("catalog")) return route.fulfill({ json: { ...scope, releaseRevision: null, plays: [], practices: [] } });
    return route.fulfill({ json: { ...scope, posts: [], nextCursor: null } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const calendar = page.getByRole("region", { name: "Team calendar" });
  const openCalendarEntry = () => calendar.locator('[data-team-calendar-action="add"]').click();
  const selectDay = (date) => calendar.locator(`[data-team-calendar-day="${date}"]`).click();
  const composer = page.getByRole("dialog", { name: "New event", exact: true });
  const close = (dialog) => dialog.getByRole("button", { name: "Close team post composer", exact: true }).click();
  await page.evaluate(({ season, teamId, actor }) => {
    const key = `bcoffense:team-stream-composer:${JSON.stringify([teamId, actor, season, "calendar-new"])}`;
    localStorage.setItem(key, JSON.stringify({ pending: null, draft: {
      body: "", plays: [], mentions: [], tags: [], notifyTeam: false, audience: { kind: "staff" },
      event: { kind: "practice", title: "", date: "2026-12-16", timeZone: "America/New_York", dateOnly: false },
    } }));
  }, { season: SEASON, teamId: identity.teamId, actor: identity.d1UserId });
  await selectDay(initialDate);
  await openCalendarEntry();
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue(initialDate);
  await expect(composer.getByLabel("Audience", { exact: true })).toHaveValue("staff");
  await composer.getByLabel("Event title").fill("Team meeting");
  await composer.getByLabel("Date only", { exact: true }).check();
  await composer.getByRole("button", { name: "Save and add another", exact: true }).click();
  await expect(composer.getByLabel("Event title")).toHaveValue("");
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue(initialDate);
  await expect(composer.getByLabel("Audience", { exact: true })).toHaveValue("staff");
  await close(composer);

  await selectDay(nextDate);
  await openCalendarEntry();
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue(nextDate);
  await expect(composer.getByLabel("Audience", { exact: true })).toHaveValue("team");
  await composer.getByLabel("Event date", { exact: true }).fill("2026-12-19");
  await close(composer);

  await page.reload({ waitUntil: "domcontentloaded" });
  await goToTab(page, "dashboard");
  await selectDay("2026-12-20");
  await calendar.getByRole("button", { name: "Resume event draft", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "Resume event draft", exact: true });
  await expect(draft.getByLabel("Event date", { exact: true })).toHaveValue("2026-12-19");
  await expect(draft.getByLabel("Event title")).toHaveValue("");
  const discard = draft.getByRole("button", { name: "Discard event draft", exact: true });
  const confirmation = page.getByRole("dialog", { name: "Discard event draft?", exact: true });
  await discard.click();
  await confirmation.getByRole("button", { name: "Keep draft", exact: true }).click();
  await expect(draft.getByLabel("Event date", { exact: true })).toHaveValue("2026-12-19");
  await discard.click();
  await confirmation.getByRole("button", { name: "Discard draft", exact: true }).click();
  await expect(draft).toBeHidden();
  await openCalendarEntry();
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue("2026-12-20");
  await composer.getByLabel("Event title").fill("An unconfirmed event");
  await composer.getByLabel("Date only", { exact: true }).check();
  await composer.getByRole("button", { name: "Save event", exact: true }).click();
  await expect(composer.getByRole("button", { name: "Retry save", exact: true })).toBeEnabled();
  await expect(composer.getByRole("button", { name: "Discard event draft", exact: true, includeHidden: true })).toBeHidden();
  await close(composer);
  const reviewSave = calendar.getByRole("button", { name: "Review event save", exact: true });
  await expect(reviewSave).toBeVisible();
  await expect.poll(() => reviewSave.locator("svg use").evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
});

test("calendar-only events stay on Home and can be edited from their details", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  const title = "December team meeting";
  const instructions = "Bring your offseason schedule.";
  const revisedInstructions = "Bring your offseason schedule and a notebook.";
  const initialDate = "2026-12-17";
  const revisedDate = "2026-12-18";
  const writes = [];
  const detailReads = [];
  const pageErrors = [];
  const desktop = ["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name);
  let failInitialDetail = true;
  let saved;

  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const events = saved?.event.date.startsWith(month)
      ? [{ id: saved.id, event: saved.event, postToBulletin: saved.postToBulletin }]
      : [];
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events, nextCursor: null } });
  });
  await page.route(/\/api\/team-event-rsvp(?:\?|$)/, (route) => {
    expect(new URL(route.request().url()).searchParams.get("post")).toBe(saved.id);
    return route.fulfill({ json: { ok: true, postId: saved.id, seasonId: SEASON, eventSequence: 0, eventStatus: "scheduled",
      players: [{ id: "calendar-player", label: "Riley Smith", status: null, needsConfirmation: false }] } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    const scope = { ok: true, seasonId: SEASON, canPublish: true };
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push(body);
      if (body.action === "event-update") {
        expect(body).toMatchObject({ id: saved.id, expectedRevision: saved.revision });
        saved = { ...saved, revision: saved.revision + 1,
          body: body.eventNotes?.body ?? saved.body, event: { ...body.event, status: "scheduled", sequence: 1 } };
        return route.fulfill({ json: { ...scope, post: saved, appliedRevision: saved.revision } });
      }
      saved = { id: body.id, authorName: identity.label, createdAt: 1796743201, revision: 0, canEdit: true,
        body: body.body, plays: [], mentions: [], postToBulletin: body.postToBulletin, event: body.event };
      return route.fulfill({ status: 201, json: { ...scope, post: saved } });
    }
    const query = new URL(request.url()).searchParams;
    if (query.has("post")) {
      const lookup = { id: query.get("post"), calendar: query.get("calendarDetail"), edit: query.get("edit") };
      detailReads.push(lookup);
      if (failInitialDetail && lookup.calendar === "1" && !lookup.edit) {
        failInitialDetail = false;
        return route.fulfill({ status: 503, json: { ok: false } });
      }
      return route.fulfill(lookup.id === saved?.id && (saved.postToBulletin || lookup.calendar === "1")
        ? { json: { ...scope, post: saved, editTags: [] } }
        : { status: 404, json: { ok: false } });
    }
    if (query.has("catalog")) return route.fulfill({ json: { ...scope, releaseRevision: null, plays: [], practices: [] } });
    return route.fulfill({ json: { ...scope, posts: saved?.postToBulletin ? [saved] : [], nextCursor: null } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");

  const home = page.locator("#dashboard");
  const calendar = home.getByRole("region", { name: "Team calendar", exact: true });
  const board = page.locator("#bulletinboard");
  const composer = page.getByRole("dialog", { name: "New event", exact: true });
  await calendar.locator(`[data-team-calendar-day="${initialDate}"]`).click();
  await chooseCreate(page, "Add calendar event");
  await expect(composer.getByRole("checkbox", { name: "Post to Bulletin Board", exact: true })).not.toBeChecked();
  await expect(composer.getByLabel("Notify team", { exact: false })).toBeHidden();
  await composer.getByLabel("Event title").fill(title);
  await composer.getByLabel("Event type", { exact: true }).selectOption("meeting");
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue(initialDate);
  await composer.getByLabel("Date only", { exact: true }).check();
  await composer.getByRole("textbox", { name: "Event instructions (optional)", exact: true }).fill(instructions);
  await composer.getByRole("button", { name: "Save and add another", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ body: instructions, postToBulletin: false, notifyTeam: false, event: { title, date: initialDate } });
  await expect(composer.getByLabel("Event title")).toHaveValue("");
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue(initialDate);
  await expect(composer.getByRole("checkbox", { name: "Post to Bulletin Board", exact: true })).not.toBeChecked();
  await composer.getByRole("button", { name: "Close team post composer", exact: true }).click();
  await expect(calendar.getByText(title, { exact: true })).toBeVisible();

  await goToTab(page, "bulletinboard");
  await expect(board.getByText(title, { exact: true })).toHaveCount(0);
  await chooseCreate(page, "Add calendar event");
  await expect(composer.getByRole("checkbox", { name: "Post to Bulletin Board", exact: true })).not.toBeChecked();
  await composer.getByRole("button", { name: "Close team post composer", exact: true }).click();
  await chooseCreate(page, "New team post");
  const postComposer = page.getByRole("dialog", { name: "New team post", exact: true });
  await expect(postComposer.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
  await postComposer.getByRole("button", { name: "Close team post composer", exact: true }).click();

  await page.reload({ waitUntil: "domcontentloaded" });
  await goToTab(page, "dashboard");
  if (desktop) {
    await page.setViewportSize({ width: 1180, height: 680 });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  }
  const row = calendar.getByRole("button", { name: `Open ${title} event details`, exact: true });
  await expect(row).toContainText("Calendar only");
  await row.press("Enter");
  const details = page.getByRole("dialog", { name: "Event details", exact: true });
  const detailClose = details.getByRole("button", { name: "Close event details", exact: true });
  await expect(details.getByText("Couldn’t load this event. Try again.", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(details.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(detailClose).toBeFocused();
  await expect(details.getByRole("button", { name: "Open Bulletin Board post", exact: true })).toHaveCount(0);
  await expect(details.getByText(instructions, { exact: true })).toBeVisible();
  expect(detailReads).toContainEqual({ id: saved.id, calendar: "1", edit: null });
  await details.getByRole("button", { name: "View RSVPs", exact: true }).click();
  const roster = page.getByRole("dialog", { name: "Event RSVPs", exact: true });
  await expect(roster.getByText("Riley Smith", { exact: true })).toBeVisible();
  await roster.getByRole("button", { name: "Close event RSVPs", exact: true }).click();
  const edit = details.getByRole("button", { name: "Edit event", exact: true });
  await edit.press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit event", exact: true });
  const date = editor.getByLabel("Event date", { exact: true });
  const eventNotes = editor.getByRole("textbox", { name: "Event instructions (optional)", exact: true });
  await expect(date).toHaveValue(initialDate);
  await expect(eventNotes).toHaveValue(instructions);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(edit).toBeFocused();
  await edit.press("Enter");
  await expect(date).toHaveValue(initialDate);
  await date.fill(revisedDate);
  await eventNotes.fill(revisedInstructions);
  const save = editor.getByRole("button", { name: "Save event", exact: true });
  if (desktop) {
    await expect(save).toBeInViewport();
    await expect.poll(() => save.evaluate((button) => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      return bottom <= window.innerHeight && button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("calendar-edit-short-window.png"), animations: "disabled", scale: "css" });
  }
  await save.click();
  await expect(editor).toBeHidden();
  expect(detailReads).toContainEqual({ id: saved.id, calendar: "1", edit: "1" });
  expect(writes[1]).toMatchObject({ action: "event-update", event: { date: revisedDate }, eventNotes: { body: revisedInstructions, bodyFormat: [] } });
  await expect(details.getByText("Event updated", { exact: true })).toBeVisible();
  await expect(details.getByText(revisedInstructions, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(row).toBeFocused();
  await expect(calendar.locator(`[data-team-calendar-day="${revisedDate}"]`)).toHaveAccessibleName(/1 event/);
  await assertNoHorizontalOverflow(page);
  expect(pageErrors).toEqual([]);
});

test("staff can copy a restricted overnight event to another month without replacing a Bulletin Board draft", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: {
    username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach",
  } } }));
  const event = { ...PUBLISHED.event, startTime: "22:00", endDate: "2026-12-13", endTime: "01:00", practiceId: "overnight-schedule" };
  const group = { id: "receivers", label: "Receivers" };
  const audience = { kind: "groups", groups: [group] };
  const revision = "b".repeat(64);
  const source = { ...PUBLISHED, event, audience, poll: { question: "Ready?" }, rsvp: { counts: [1] } };
  const writes = [];
  let saved;
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const events = month === DECEMBER ? [source] : [saved].filter(Boolean);
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON,
      events: events.map(({ id, event, postToBulletin }) => ({ id, event, postToBulletin })), nextCursor: null } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push(body);
      if (writes.length === 1) return route.fulfill({ status: 503, json: { ok: false } });
      saved = { id: body.id, authorName: source.authorName, createdAt: source.createdAt + 1, body: body.body,
        plays: [], mentions: [], event: body.event, audience, postToBulletin: body.postToBulletin };
      return route.fulfill({ status: 201, json: { ok: true, post: saved } });
    }
    const params = new URL(request.url()).searchParams;
    const scope = { ok: true, seasonId: SEASON, canPublish: true };
    if (params.has("post")) {
      const post = params.get("post") === source.id ? source
        : params.get("calendarDetail") === "1" && params.get("post") === saved?.id ? saved : null;
      return route.fulfill(post ? { json: { ...scope, post } } : { status: 404, json: { ok: false } });
    }
    if (params.has("catalog")) return route.fulfill({ json: { ...scope, releaseRevision: "a".repeat(64), plays: [], practices: [
      { id: event.practiceId, label: "Overnight schedule", date: "2026-12-12" },
    ] } });
    if (params.get("kind") === "group") return route.fulfill({ json: { ...scope, revision,
      tags: [{ kind: "group", ...group, memberCount: 1, memberLabels: ["Avery Jones"] }] } });
    return route.fulfill({ json: { ...scope, posts: [], nextCursor: null } });
  });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "bulletinboard");
  const board = page.locator("#bulletinboard");
  await chooseCreate(page, "New team post");
  const postComposer = page.getByRole("dialog", { name: "New team post", exact: true });
  await postComposer.getByRole("textbox", { name: "Message", exact: true }).fill("Unrelated saved draft");
  await postComposer.getByRole("button", { name: "Close team post composer" }).click();
  await goToTab(page, "dashboard");
  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  await calendar.getByRole("button", { name: "Copy Saturday walkthrough", exact: true }).click();
  const copyStatus = calendar.getByText("Saturday walkthrough copied. Select a date to paste.");
  await expect(copyStatus).toBeInViewport();
  await expect(copyStatus).toBeFocused();
  await calendar.getByRole("button", { name: "Next month" }).click();
  await calendar.locator('[data-team-calendar-day="2027-01-16"]').click();
  await calendar.getByRole("button", { name: "Paste event here" }).click();
  const composer = page.getByRole("dialog", { name: "New event", exact: true });
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue("2027-01-16");
  await expect(composer.getByLabel("End date", { exact: false })).toHaveValue("2027-01-17");
  await expect(composer.getByLabel("Event title")).toHaveValue(event.title);
  await expect(composer.getByRole("textbox", { name: "Event instructions (optional)", exact: true })).toHaveValue(source.body);
  const type = composer.getByRole("combobox", { name: "Event type" });
  await expect(type.locator('option[value="weight_room"]')).toHaveText("Weight room");
  await expect(type.locator('option[value="team_event"]')).toHaveText("Team event");
  const publish = composer.getByRole("button", { name: "Save event", exact: true });
  await expect(composer.getByRole("checkbox", { name: "Post to Bulletin Board", exact: true })).not.toBeChecked();
  await expect(composer.getByRole("combobox", { name: "Audience", exact: true })).toHaveValue("groups");
  await expect(composer.getByRole("checkbox", { name: "Receivers", exact: true })).toBeChecked();
  await expect(composer.getByText("Avery Jones", { exact: true })).toBeVisible();
  await expect(publish).toBeDisabled();
  await composer.getByRole("button", { name: "Confirm updated audience" }).click();
  await composer.getByRole("button", { name: "Close team post composer" }).click();
  await page.reload();
  await goToTab(page, "dashboard");
  await calendar.getByRole("button", { name: "Resume copied event" }).click();
  await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue("2027-01-16");
  await publish.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ body: source.body, notifyTeam: false, postToBulletin: false,
    audience: { kind: "groups", groupIds: ["receivers"], revision },
    event: { ...event, date: "2027-01-16", endDate: "2027-01-17" } });
  expect(writes[0].id).not.toBe(source.id);
  for (const key of ["poll", "rsvp", "playReview", "requiresAcknowledgment"]) expect(writes[0]).not.toHaveProperty(key);
  const retry = composer.getByRole("button", { name: "Retry save", exact: true });
  await expect(retry).toBeEnabled();
  await page.reload();
  await goToTab(page, "dashboard");
  await calendar.getByRole("button", { name: "Resume copied event" }).click();
  await retry.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toEqual(writes[0]);
  await expect(composer).toBeHidden();
  await goToTab(page, "bulletinboard");
  await expect(board.getByRole("button", { name: "Retry post", exact: true })).toHaveCount(0);
  await chooseCreate(page, "New team post");
  await expect(postComposer.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Unrelated saved draft");
});

test("copies an overnight event on the same date and advances the original template week by week", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  const event = { ...PUBLISHED.event, title: "Overnight coaches meeting", kind: "meeting", date: "2026-12-26",
    endDate: "2026-12-27", startTime: "22:00", endTime: "01:00" };
  const source = { ...PUBLISHED, event, postToBulletin: false, audience: { kind: "staff" } };
  const saved = [source];
  const writes = [];
  const scope = { ok: true, seasonId: SEASON, canPublish: true };
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const events = saved.filter(({ event: details }) => details.date.slice(0, 7) <= month && details.endDate.slice(0, 7) >= month);
    return route.fulfill({ json: { ...scope, month, events, nextCursor: null } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const draft = request.postDataJSON();
      writes.push(draft);
      const post = { ...source, id: draft.id, event: draft.event, body: draft.body, postToBulletin: draft.postToBulletin, audience: draft.audience };
      saved.push(post);
      return route.fulfill({ status: 201, json: { ...scope, post } });
    }
    const query = new URL(request.url()).searchParams;
    if (query.has("post")) return route.fulfill({ json: { ...scope, post: saved.find(({ id }) => id === query.get("post")) } });
    if (query.has("catalog")) return route.fulfill({ json: { ...scope, releaseRevision: null, plays: [], practices: [] } });
    return route.fulfill({ json: { ...scope, posts: [], nextCursor: null } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const composer = page.getByRole("dialog", { name: "New event", exact: true });
  const nextWeek = calendar.getByRole("button", { name: /^Copy to next week/ });
  const notes = composer.getByRole("textbox", { name: "Event instructions (optional)" });
  const save = composer.getByRole("button", { name: "Save event", exact: true });
  const checkDates = async (date, endDate) => {
    await expect(composer.getByLabel("Event date", { exact: true })).toHaveValue(date);
    await expect(composer.getByLabel("End date", { exact: false })).toHaveValue(endDate);
  };
  await calendar.locator('[data-team-calendar-day="2026-12-26"]').click();
  await calendar.getByRole("button", { name: "Copy Overnight coaches meeting", exact: true }).click();
  await calendar.getByRole("button", { name: "Paste event here", exact: true }).click();
  await checkDates("2026-12-26", "2026-12-27");
  await notes.fill("Different instructions for the second session.");
  await save.click();
  await expect(composer).toBeHidden();

  await nextWeek.click();
  await checkDates("2027-01-02", "2027-01-03");
  await expect(notes).toHaveValue(source.body);
  await expect(composer.getByRole("combobox", { name: "Audience", exact: true })).toHaveValue("staff");
  await expect(composer.getByRole("checkbox", { name: "Post to Bulletin Board", exact: true })).not.toBeChecked();
  await composer.getByRole("button", { name: "Close team post composer" }).click();
  const resume = calendar.getByRole("button", { name: "Resume copied event", exact: true });
  await expect(resume).toBeFocused();
  await resume.click();
  await save.click();
  await expect(composer).toBeHidden();

  await nextWeek.click();
  await checkDates("2027-01-09", "2027-01-10");
  await expect(notes).toHaveValue(source.body);
  await save.click();
  await expect(composer).toBeHidden();
  expect(writes).toHaveLength(3);
  for (const draft of writes) {
    expect(draft.id).not.toBe(source.id);
    expect(draft).toMatchObject({ notifyTeam: false, postToBulletin: false, audience: { kind: "staff" },
      event: { startTime: "22:00", endTime: "01:00", timeZone: "America/New_York", location: PUBLISHED.event.location } });
  }
});

test("lets players RSVP instantly and gives staff a private roster for the current event date", async ({ page: staff, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  test.setTimeout(85_000);
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: staff.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  let event = { ...PUBLISHED.event, sequence: 0, status: "scheduled" };
  let reply = { status: null, revision: 0, eventSequence: 0 };
  const firstSave = Promise.withResolvers();
  const saves = [];
  const rosterReads = [];
  const receipts = new Map();
  let loseChangedRsvp = true;
  let failFirstRoster = true;
  const personal = () => ({ status: reply.status, revision: reply.revision,
    needsConfirmation: Boolean(reply.status && reply.eventSequence !== event.sequence && event.status === "scheduled") });

  async function runAs(page, role) {
    const isPlayer = role === "player";
    const identity = { username: role, role, label: `Fixture ${role}`, teamId: "calendar-team", d1UserId: `calendar-${role}` };
    const card = () => ({ ...PUBLISHED, event, revision: event.sequence, canEdit: !isPlayer, ...(isPlayer ? { rsvp: personal() } : {}) });
    await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
    await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
      const month = new URL(route.request().url()).searchParams.get("month");
      return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events: [{ id: PUBLISHED.id, event }], nextCursor: null } });
    });
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
      const query = new URL(route.request().url()).searchParams;
      const active = { ok: true, seasonId: SEASON, canPublish: !isPlayer, nextCursor: null };
      return route.fulfill({ json: { ...active, ...(query.has("post") ? { post: card() } : { posts: [card()] }) } });
    });
    await page.route(/\/api\/team-event-rsvp(?:\?|$)/, async (route) => {
      const request = route.request();
      expect(request.headers()["x-bc-expected-actor"]).toBe(identity.d1UserId);
      expect(request.headers()["x-bc-expected-team"]).toBe(identity.teamId);
      const metadata = { ok: true, postId: PUBLISHED.id, seasonId: SEASON, eventSequence: event.sequence, eventStatus: event.status };
      if (request.method() === "POST") {
        expect(isPlayer).toBe(true);
        const update = request.postDataJSON();
        saves.push(update);
        await firstSave.promise;
        const receipt = receipts.get(update.operationId);
        if (receipt) {
          expect(update).toEqual(receipt.update);
          return route.fulfill({ json: { ...metadata, rsvp: personal(), appliedRevision: receipt.revision } });
        }
        expect(update).toMatchObject({ postId: PUBLISHED.id, eventSequence: event.sequence, expectedRevision: reply.revision,
          expectedActor: identity.d1UserId, expectedTeamId: identity.teamId, seasonId: SEASON });
        expect(update.operationId).toMatch(/^[a-f0-9-]{36}$/);
        reply = { status: update.status, revision: reply.revision + 1, eventSequence: event.sequence };
        receipts.set(update.operationId, { update, revision: reply.revision });
        if (update.status === "unsure" && loseChangedRsvp) {
          loseChangedRsvp = false;
          return route.fulfill({ status: 503, json: { ok: false, error: "Fixture lost the reply after saving." } });
        }
        return route.fulfill({ json: { ...metadata, rsvp: personal(), appliedRevision: reply.revision } });
      }
      expect(new URL(request.url()).searchParams.get("post")).toBe(PUBLISHED.id);
      if (isPlayer) return route.fulfill({ json: { ...metadata, rsvp: personal() } });
      rosterReads.push(event.sequence);
      if (failFirstRoster) {
        failFirstRoster = false;
        return route.fulfill({ status: 503, json: { ok: false, error: "Fixture roster temporarily unavailable." } });
      }
      return route.fulfill({ json: { ...metadata, players: [
        { id: "calendar-player", label: "Riley Smith", status: reply.status, needsConfirmation: personal().needsConfirmation },
        { id: "new-player", label: "Jordan Lane", status: null, needsConfirmation: false },
      ] } });
    });
    await login(page, { role });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
  }

  const calendar = (page) => page.getByRole("region", { name: "Team calendar", exact: true });
  const card = (page) => page.getByRole("dialog", { name: "Event details", exact: true });
  const boardCard = (page) => page.locator(`#bulletinboard [data-team-stream-post="${PUBLISHED.id}"]`).filter({ visible: true });
  const rsvp = () => card(player).getByRole("group", { name: "RSVP", exact: true });
  const choice = (name) => rsvp().getByRole("button", { name, exact: true });
  const viewRoster = (page) => card(page).getByRole("button", { name: "View RSVPs", exact: true });
  const roster = staff.getByRole("dialog", { name: "Event RSVPs", exact: true });
  const rosterGroup = (name) => roster.locator(".team-event-rsvp-roster-group")
    .filter({ has: staff.getByRole("heading", { name, exact: true }) });
  async function openEvent(page) {
    await calendar(page).getByRole("button", { name: `Open ${PUBLISHED.event.title} event details`, exact: true }).click();
    await expect(card(page).getByRole("heading", { name: PUBLISHED.event.title, exact: true })).toBeVisible();
  }
  async function refreshEvent(page) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await goToTab(page, "dashboard");
    await openEvent(page);
  }

  try {
    await runAs(player, "player");
    await openEvent(player);
    await expect(viewRoster(player)).toHaveCount(0);
    await expect(choice("Going")).toHaveAttribute("aria-pressed", "false");
    await expect(choice("Can’t make it")).toBeVisible();
    try {
      await choice("Going").click();
      await expect.poll(() => saves.length).toBe(1);
      await expect(choice("Going")).toHaveAttribute("aria-pressed", "true");
      expect(reply.status).toBeNull();
    } finally {
      firstSave.resolve();
    }
    await card(player).getByRole("button", { name: "Close event details", exact: true }).click();
    await goToTab(player, "bulletinboard");
    const playerBoardCard = boardCard(player);
    const boardChoice = (name) => playerBoardCard.getByRole("group", { name: "RSVP", exact: true }).getByRole("button", { name, exact: true });
    await expect(boardChoice("Going")).toHaveAttribute("aria-disabled", "false");
    await expect(playerBoardCard.getByRole("button", { name: "View RSVPs", exact: true })).toHaveCount(0);
    await boardChoice("Unsure").press("Enter");
    const retry = playerBoardCard.getByRole("button", { name: "Retry RSVP", exact: true });
    await expect(retry).toBeVisible();
    await expect(boardChoice("Unsure")).toHaveAttribute("aria-pressed", "true");
    await retry.press("Enter");
    await expect(retry).toBeHidden();
    await expect(boardChoice("Unsure")).toHaveAttribute("aria-disabled", "false");
    await expect(boardChoice("Unsure")).toBeFocused();
    expect(saves[2]).toEqual(saves[1]);
    await expect(boardChoice("Going")).toHaveAttribute("aria-pressed", "false");
    await expect(playerBoardCard.getByRole("link", { name: "Add to calendar", exact: true })).toBeVisible();
    if (!hasTouch) await player.screenshot({ path: testInfo.outputPath("board-rsvp-retry-focus.png"), scale: "css", animations: "disabled" });

    await runAs(staff, "coach");
    await goToTab(staff, "bulletinboard");
    const staffBoardCard = boardCard(staff);
    const boardRoster = staffBoardCard.getByRole("button", { name: "View RSVPs", exact: true });
    const closeRoster = roster.getByRole("button", { name: "Close event RSVPs", exact: true });
    await expect(staffBoardCard.getByRole("group", { name: "RSVP", exact: true })).toHaveCount(0);
    await boardRoster.press("Enter");
    await expect(closeRoster).toBeFocused();
    await expect(roster.getByText("Fixture roster temporarily unavailable.")).toBeVisible();
    await roster.getByRole("button", { name: "Retry", exact: true }).press("Enter");
    await expect(rosterGroup("Unsure").getByText("Riley Smith", { exact: true })).toBeVisible();
    await expect(rosterGroup("No response").getByText("Jordan Lane", { exact: true })).toBeVisible();
    expect(rosterReads).toEqual([0, 0]);
    await expect(closeRoster).toBeFocused();
    if (!hasTouch) await staff.screenshot({ path: testInfo.outputPath("board-staff-rsvp-roster.png"), scale: "css", animations: "disabled" });
    await staff.keyboard.press("Escape");
    await expect(roster).toBeHidden();
    await expect(boardRoster).toBeFocused();

    event = { ...event, date: "2026-12-15", sequence: 1, changedAt: PUBLISHED.createdAt + 60 };
    await refreshEvent(player);
    await expect(card(player).getByText("Event updated", { exact: true })).toBeVisible();
    await expect(card(player).getByText("The event changed. Confirm your RSVP again.", { exact: true })).toBeVisible();
    await refreshEvent(staff);
    await viewRoster(staff).click();
    await expect(rosterGroup("Confirm again").getByText("Riley Smith", { exact: true })).toBeVisible();
    await roster.getByRole("button", { name: /Close/ }).click();
    await choice("Unsure").click();
    await expect.poll(() => reply.revision).toBe(3);
    expect(saves.map(({ status, eventSequence, expectedRevision }) => [status, eventSequence, expectedRevision]))
      .toEqual([["going", 0, 0], ["unsure", 0, 1], ["unsure", 0, 1], ["unsure", 1, 2]]);
    await expect(choice("Unsure")).toHaveAttribute("aria-pressed", "true");
    await expect(choice("Unsure")).toHaveAttribute("aria-disabled", "false");
    await expect(card(player).getByText("The event changed. Confirm your RSVP again.", { exact: true })).toHaveCount(0);

    event = { ...event, status: "canceled", sequence: 2, changedAt: PUBLISHED.createdAt + 120 };
    await refreshEvent(player);
    await expect(card(player).getByText("Event canceled", { exact: true })).toBeVisible();
    await expect(card(player).getByText(PUBLISHED.body, { exact: true })).toBeVisible();
    await expect(choice("Going")).toHaveCount(0);
    await expect(viewRoster(player)).toHaveCount(0);
    await refreshEvent(staff);
    await viewRoster(staff).click();
    await expect(roster.getByText("Event canceled. RSVPs are closed.", { exact: true })).toBeVisible();
    await expect(rosterGroup("Unsure").getByText("Riley Smith", { exact: true })).toBeVisible();
    expect(saves).toHaveLength(4);
    await assertNoHorizontalOverflow(player);
  } finally {
    firstSave.resolve();
    await playerContext.close();
  }
});

test("refreshing the month updates open event details after a remote move or removal", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  let post = { ...PUBLISHED, postToBulletin: false, revision: 0, canEdit: true };
  const scope = { ok: true, seasonId: SEASON, canPublish: true };
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const events = post?.event.date.startsWith(month) ? [{ id: post.id, event: post.event, postToBulletin: false }] : [];
    return route.fulfill({ json: { ...scope, month, events, nextCursor: null } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("calendarDetail") === "1") {
      return route.fulfill(post ? { json: { ...scope, post } } : { status: 404, json: { ok: false } });
    }
    return route.fulfill({ json: { ...scope, posts: [], nextCursor: null } });
  });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");

  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const eventButton = calendar.getByRole("button", { name: `Open ${PUBLISHED.event.title} event details`, exact: true });
  const details = page.getByRole("dialog", { name: "Event details", exact: true });
  const close = details.getByRole("button", { name: "Close event details", exact: true });
  const google = details.getByRole("link", { name: "Add to Google Calendar", exact: true });
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("online")));
  await eventButton.click();
  await expect(details.locator('time[datetime="2026-12-12"]')).toBeVisible();
  await google.focus();
  await expect(google).toBeFocused();

  post = { ...post, revision: 1, event: {
    ...post.event, date: "2027-01-09", sequence: 1, status: "scheduled", location: "South field",
  } };
  await refresh();
  await expect(details.locator('time[datetime="2027-01-09"]')).toBeVisible();
  await expect(details.getByText("South field", { exact: true })).toBeVisible();
  await expect(google).toBeFocused();
  await expect(eventButton).toHaveCount(0);
  await close.click();
  await expect(calendar.locator('[data-team-calendar-day="2026-12-08"]')).toBeFocused();

  await calendar.getByRole("button", { name: "Next month", exact: true }).click();
  await eventButton.click();
  await expect(details.locator('time[datetime="2027-01-09"]')).toBeVisible();
  const calendarLink = details.getByRole("link", { name: "Add updated date", exact: true });
  await calendarLink.focus();
  await expect(calendarLink).toBeFocused();
  post = { ...post, revision: 2, event: { ...post.event, sequence: 2, status: "canceled" } };
  await refresh();
  await expect(details.getByText("Event canceled", { exact: true })).toBeVisible();
  await expect(calendarLink).toHaveCount(0);
  await expect(close).toBeFocused();

  const viewRsvps = details.getByRole("button", { name: "View RSVPs", exact: true });
  await viewRsvps.focus();
  await expect(viewRsvps).toBeFocused();
  post = null;
  await refresh();
  await expect(details.getByText("This event is no longer available.", { exact: true })).toBeVisible();
  await expect(viewRsvps).toHaveCount(0);
  await expect(close).toBeFocused();
});

test("moves a published event between months and cancels it on the original Bulletin Board post", async ({ page: coach, browser, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  test.setTimeout(90_000);
  const { userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const playerContext = await browser.newContext({ baseURL, userAgent, deviceScaleFactor, isMobile, hasTouch,
    viewport: coach.viewportSize(), serviceWorkers: "block" });
  const player = await playerContext.newPage();
  const movedDate = "2027-01-09";
  const reply = { id: "e6232449-d78f-4a7a-85ea-0609ec814d50", postId: PUBLISHED.id, kind: "comment", depth: 0,
    body: "I have the calls ready.", authorName: "Fixture player", authorRole: "player", createdAt: PUBLISHED.createdAt + 1, moderationStatus: "approved" };
  let post = { ...PUBLISHED, revision: 0, event: { ...PUBLISHED.event },
    feedback: { liked: true, reaction: "like", likeCount: 1, reactionCounts: { like: 1 }, commentCount: 1 } };
  const writes = [];
  const receipts = new Map();
  const releaseRevision = "a".repeat(64);
  let loseUpdateResponse = true;

  async function install(page, role) {
    const identity = { username: role, role, label: `Fixture ${role}`, teamId: "calendar-team", d1UserId: `calendar-${role}` };
    const canPublish = role === "coach";
    const card = () => ({ ...post, canEdit: canPublish });
    await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
    await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
      const month = new URL(route.request().url()).searchParams.get("month");
      const events = post.event.date.startsWith(month) ? [{ id: post.id, event: post.event }] : [];
      return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events, nextCursor: null } });
    });
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
      const request = route.request();
      const query = new URL(request.url()).searchParams;
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ role, body });
        const receipt = receipts.get(body.editId);
        if (receipt) {
          expect(body).toEqual(receipt.body);
          return route.fulfill({ json: { ok: true, post: card(), appliedRevision: receipt.revision } });
        }
        expect(role).toBe("coach");
        expect(body).toMatchObject({ id: post.id, expectedRevision: post.revision, expectedActor: identity.d1UserId,
          expectedTeamId: identity.teamId, seasonId: SEASON });
        const canceled = body.action === "event-cancel";
        expect(body.action).toBe(canceled ? "event-cancel" : "event-update");
        post = { ...post, revision: post.revision + 1,
          event: { ...(canceled ? post.event : body.event), sequence: (post.event.sequence || 0) + 1,
            status: canceled ? "canceled" : "scheduled", changedAt: post.createdAt + 60 + post.revision } };
        receipts.set(body.editId, { body, revision: post.revision });
        if (!canceled && loseUpdateResponse) {
          loseUpdateResponse = false;
          return route.fulfill({ status: 503, json: { ok: false, error: "Fixture lost the response after saving." } });
        }
        return route.fulfill({ json: { ok: true, post: card(), appliedRevision: post.revision } });
      }
      if (query.has("catalog")) {
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision, plays: [], practices: [] } });
      }
      if (query.get("post") === PUBLISHED.id) {
        const thread = { messages: [reply], nextCursor: null, canAsk: true, canComment: true };
        return route.fulfill({ json: { ok: true, seasonId: SEASON, releaseRevision, post: card(), canPublish, thread, editTags: [] } });
      }
      return route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish, posts: [card()], nextCursor: null } });
    });
    await login(page, { role });
    await dismissFirstUse(page);
    await goToTab(page, "dashboard");
  }

  const calendar = (page) => page.getByRole("region", { name: "Team calendar", exact: true });
  const source = (page) => calendar(page).getByRole("button", { name: `Open ${PUBLISHED.event.title} event details`, exact: true });
  async function openBulletinPost(page) {
    await source(page).click();
    await page.getByRole("dialog", { name: "Event details", exact: true })
      .getByRole("button", { name: "Open Bulletin Board post", exact: true }).click();
  }
  const detail = (page) => page.locator("#bulletinboard").getByRole("region", { name: "Team post", exact: true });
  const card = (page) => detail(page).locator(`[data-team-stream-post="${PUBLISHED.id}"]`);
  const edit = (page) => card(page).getByRole("button", { name: "Edit event", exact: true });
  const editor = coach.getByRole("dialog", { name: "Edit event", exact: true });

  try {
    await install(coach, "coach");
    await openBulletinPost(coach);
    await expect(detail(coach).getByText(reply.body, { exact: true })).toBeVisible();
    await edit(coach).click();
    const date = editor.getByLabel("Event date", { exact: true });
    await expect(date).toHaveValue(PUBLISHED.event.date);
    await date.fill(movedDate);
    await editor.getByLabel(/^Location/).fill("South field");
    await editor.getByRole("button", { name: "Save event", exact: true }).click();
    await expect(editor.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
    await editor.getByRole("button", { name: "Retry save", exact: true }).click();
    await expect(editor).toBeHidden();
    expect(writes.map(({ body }) => body.action)).toEqual(["event-update", "event-update"]);
    expect(writes[1].body).toEqual(writes[0].body);
    expect(writes[0].body.event).toMatchObject({ date: movedDate, location: "South field" });
    await expect(card(coach).getByText("Event updated", { exact: true })).toBeVisible();
    await expect(card(coach).getByRole("link", { name: "Add updated date", exact: true })).toBeVisible();
    await expect(detail(coach).getByText(reply.body, { exact: true })).toBeVisible();
    await goToTab(coach, "dashboard");
    await expect(calendar(coach).getByText("No events this month.", { exact: true })).toBeVisible();
    await calendar(coach).getByRole("button", { name: "Next month", exact: true }).click();
    await expect(source(coach)).toContainText("Updated");
    await openBulletinPost(coach);

    await install(player, "player");
    await expect(calendar(player).getByText("No events this month.", { exact: true })).toBeVisible();
    await calendar(player).getByRole("button", { name: "Next month", exact: true }).click();
    await expect(source(player)).toContainText("Updated");
    await expect(source(player)).toContainText("South field");
    await openBulletinPost(player);
    await expect(card(player).getByText("Event updated", { exact: true })).toBeVisible();
    await expect(edit(player)).toHaveCount(0);
    await expect(detail(player).getByText(reply.body, { exact: true })).toBeVisible();

    await edit(coach).click();
    await editor.getByRole("button", { name: "Cancel event", exact: true }).click();
    const confirmation = coach.getByRole("dialog", { name: "Cancel event?", exact: true });
    await confirmation.getByRole("button", { name: "Keep event", exact: true }).click();
    expect(writes).toHaveLength(2);
    await editor.getByRole("button", { name: "Cancel event", exact: true }).click();
    await confirmation.getByRole("button", { name: "Cancel event", exact: true }).click();
    await expect(editor).toBeHidden();
    expect(writes.map(({ body }) => body.action)).toEqual(["event-update", "event-update", "event-cancel"]);
    await expect(card(coach).getByText("Event canceled", { exact: true })).toBeVisible();
    await expect(edit(coach)).toHaveCount(0);
    await expect(detail(coach).getByText(reply.body, { exact: true })).toBeVisible();
    await goToTab(coach, "dashboard");
    await expect(source(coach)).toContainText("Canceled");

    await goToTab(player, "dashboard");
    await calendar(player).getByRole("button", { name: "Previous month", exact: true }).click();
    await calendar(player).getByRole("button", { name: "Next month", exact: true }).click();
    await expect(source(player)).toContainText("Canceled");
    await openBulletinPost(player);
    await expect(card(player).getByText("Event canceled", { exact: true })).toBeVisible();
    await expect(card(player).getByRole("link", { name: /calendar|updated date/i })).toHaveCount(0);
    await expect(card(player).getByText(PUBLISHED.body, { exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(player);
  } finally {
    await playerContext.close();
  }
});

test("players can jump months and navigate dates with the keyboard", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "player", role: "player", label: "Fixture player", teamId: "calendar-team", d1UserId: "calendar-player" };
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events: [], nextCursor: null } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) =>
    route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish: false, posts: [], nextCursor: null } }));
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");

  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const monthTrigger = calendar.getByRole("button", { name: "December 2026", exact: true });
  const month = calendar.getByRole("combobox", { name: "Month", exact: true });
  const year = calendar.getByRole("spinbutton", { name: "Year", exact: true });
  const dates = calendar.locator("[data-team-calendar-day]");
  await expect(dates).toHaveCount(31);
  const dateSizes = await dates.evaluateAll((days) =>
    days.map((day) => {
      const { width, height } = day.getBoundingClientRect();
      return Math.min(width, height);
    }),
  );
  expect(Math.min(...dateSizes)).toBeGreaterThanOrEqual(44);
  await monthTrigger.click();
  await expect(monthTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(month).toBeFocused();
  await expect(month).toHaveValue("12");
  await expect(year).toHaveValue("2026");
  await month.press("Escape");
  await expect(monthTrigger).toBeFocused();
  await expect(month).toBeHidden();

  await monthTrigger.press("Enter");
  await year.fill("10000");
  await calendar.getByRole("button", { name: "Go to month", exact: true }).press("Enter");
  await expect(year).toBeVisible();
  expect(await year.evaluate((input) => input.validity.rangeOverflow)).toBe(true);
  await calendar.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(monthTrigger).toBeFocused();
  await expect(month).toBeHidden();

  await monthTrigger.press("Enter");
  await month.selectOption("01");
  await year.fill("2028");
  await assertNoHorizontalOverflow(page);
  await calendar.getByRole("button", { name: "Go to month", exact: true }).click();
  await expect(calendar.getByRole("button", { name: "January 2028", exact: true })).toBeFocused();
  await expect(calendar.getByRole("heading", { name: "January 2028", exact: true })).toBeVisible();

  const date = (value) => calendar.locator(`[data-team-calendar-day="${value}"]`);
  await date("2028-01-31").focus();
  await page.keyboard.press("PageDown");
  await expect(date("2028-02-29")).toBeFocused();
  await page.keyboard.press("Shift+PageDown");
  await expect(date("2029-02-28")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(date("2029-02-25")).toBeFocused();
  await page.keyboard.press("End");
  await expect(date("2029-03-03")).toBeFocused();
  await expect(date("2029-03-03")).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(date("2029-03-03")).toHaveAttribute("aria-pressed", "true");
  await expect(date("2029-03-03")).toBeFocused();
  await expect(calendar.getByRole("heading", { name: "Saturday, March 3" })).toBeVisible();
  const today = calendar.getByRole("button", { name: "Today", exact: true });
  await today.press("Enter");
  await expect(today).toBeFocused();
  await expect(monthTrigger).toBeVisible();
  await expect(date("2026-12-08")).toHaveAttribute("aria-current", "date");
  await expect(date("2026-12-08")).toHaveAttribute("aria-pressed", "true");
  await expect(date("2026-12-08")).toHaveAttribute("tabindex", "0");
  await date("2026-12-08").press("ArrowRight");
  await expect(date("2026-12-09")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(date("2026-12-09")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(date("2026-12-09")).toHaveAttribute("aria-pressed", "false");
  await expect(calendar.getByRole("heading", { name: "Events this month" })).toBeVisible();
});

test("busy month agendas preview the next dates and remember expansion within the month", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "coach", role: "coach", label: "Fixture coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  const entry = (date, title, endDate = "") => ({ id: `practice-${date}`, postToBulletin: false,
    event: { ...PUBLISHED.event, title, date, endDate } });
  const december = [entry("2026-11-30", "Overnight camp", "2026-12-02"), ...[3, 6, 9, 12, 15, 18, 22, 27, 29].map((day) =>
    entry(`${DECEMBER}-${String(day).padStart(2, "0")}`, `December practice ${day}`))];
  const january = [2, 4, 7, 11, 13, 18, 24].map((day) =>
    entry(`${JANUARY}-${String(day).padStart(2, "0")}`, `January practice ${day}`));
  const late = entry(`${JANUARY}-28`, "Late January walkthrough");
  let finishPage;
  const nextPage = new Promise((resolve) => { finishPage = resolve; });
  await page.clock.setFixedTime(new Date("2026-12-16T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const month = query.get("month");
    const nextCursor = month === JANUARY && !query.has("after") ? "january-next" : null;
    if (month === JANUARY && query.has("after")) await nextPage;
    const events = month === DECEMBER ? december : month === JANUARY ? (nextCursor ? january : [late]) : [];
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events, nextCursor } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) =>
    route.fulfill({ json: { ok: true, seasonId: SEASON, canPublish: true, posts: [], nextCursor: null } }));
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");

  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const agenda = calendar.locator("[data-team-calendar-events]");
  const date = (value) => calendar.locator(`[data-team-calendar-day="${value}"]`);
  const row = (title) => agenda.getByRole("button", { name: `Open ${title} event details`, exact: true });
  const expand = calendar.getByRole("button", { name: "Show full month", exact: true });
  const reduce = calendar.getByRole("button", { name: "Show fewer dates", exact: true });
  const back = calendar.getByRole("button", { name: "Back to month", exact: true });
  await expect(calendar.getByText("Showing 5 of 10 dates", { exact: true })).toBeVisible();
  await expect(row("December practice 15")).toBeVisible();
  await expect(row("December practice 29")).toBeVisible();
  await expect(row("December practice 12")).toHaveCount(0);
  await expect(expand).toHaveAttribute("aria-expanded", "false");

  await expect(date(`${DECEMBER}-02`)).toHaveAccessibleName(/1 event/);
  await date(`${DECEMBER}-02`).click();
  const overnight = row("Overnight camp");
  await expect(overnight).toBeVisible();
  if (await page.evaluate(() => document.body.classList.contains("shell-phone"))) {
    await expect.poll(() => overnight.evaluate((event) => {
      const box = event.getBoundingClientRect();
      return event.contains(document.elementFromPoint(box.left + 16, box.top + 16));
    })).toBe(true);
  }
  await expect(expand).toBeHidden();
  await back.click();
  await expect(date(`${DECEMBER}-02`)).toBeFocused();
  await expand.press("Enter");
  await expect(reduce).toHaveAttribute("aria-expanded", "true");
  await expect(reduce).toBeFocused();
  await expect(row("Overnight camp")).toHaveCount(1);
  await expect(row("December practice 3")).toBeVisible();
  await date(`${DECEMBER}-06`).click();
  await expect(row("December practice 6")).toBeVisible();
  await expect(reduce).toBeHidden();
  await back.click();
  await expect(reduce).toBeVisible();
  await expect(row("December practice 3")).toBeVisible();
  await assertNoHorizontalOverflow(page);

  await calendar.getByRole("button", { name: "Next month", exact: true }).click();
  await expect(calendar.getByText("Showing 5 of 7 loaded dates", { exact: true })).toBeVisible();
  await expect(row("January practice 18")).toHaveCount(0);
  await calendar.getByRole("button", { name: "Show more dates", exact: true }).click();
  await expect(row("January practice 18")).toBeVisible();
  await expect(row("Late January walkthrough")).toHaveCount(0);
  const more = calendar.getByRole("button", { name: "Load more events", exact: true });
  await more.press("Enter");
  try {
    await expect(more).toBeFocused({ timeout: 2000 });
    await expect(more).toHaveAttribute("aria-disabled", "true", { timeout: 2000 });
  } finally {
    finishPage();
  }
  await expect(row("Late January walkthrough")).toBeFocused();
  await expect(row("Late January walkthrough")).toBeInViewport();
  await expect(calendar.getByText("8 dates", { exact: true })).toBeVisible();

  await calendar.getByRole("button", { name: "Previous month", exact: true }).click();
  await expect(expand).toBeVisible();
  await expect(row("December practice 3")).toHaveCount(0);
});

test("desktop Calendar keeps focus during month and agenda refresh", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses controlled desktop calendar responses.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const identity = { username: "player", role: "player", label: "Fixture player", teamId: "calendar-team", d1UserId: "calendar-player" };
  const item = (day) => ({ id: "desktop-qa-" + day, event: { ...PUBLISHED.event, title: "Practice " + day, date: DECEMBER + "-" + day } });
  let events = ["08", "09", "10", "11", "12", "13"].map(item);
  const januaryStarted = Promise.withResolvers();
  const januaryReady = Promise.withResolvers();
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => route.fulfill({
    json: { ok: true, seasonId: SEASON, canPublish: false, posts: [], nextCursor: null },
  }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, async (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    if (month === JANUARY) {
      januaryStarted.resolve();
      await januaryReady.promise;
    }
    const calendarEvents = month === DECEMBER ? events : [{
      ...item("08"), event: { ...PUBLISHED.event, title: "Delayed January practice", date: JANUARY + "-08" },
    }];
    return route.fulfill({ json: { ok: true, month, seasonId: SEASON, events: calendarEvents, nextCursor: null } });
  });
  await login(page, { role: "player" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");

  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const row = (title) => calendar.getByRole("button", { name: "Open " + title + " event details", exact: true });
  const today = calendar.getByRole("button", { name: "Today", exact: true });
  const agenda = calendar.getByRole("heading", { name: "Events this month", exact: true });
  const expand = calendar.getByRole("button", { name: "Show full month", exact: true });
  const collapse = calendar.getByRole("button", { name: "Show fewer dates", exact: true });
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(expand).toBeVisible();
  try {
    await calendar.getByRole("button", { name: "Next month", exact: true }).press("Enter");
    await januaryStarted.promise;
    await expect(calendar.getByRole("heading", { name: "January 2027", exact: true })).toBeVisible();
    await today.press("Enter");
    await expect(row("Practice 08")).toBeVisible();
    await expect(row("Practice 09")).toHaveCount(0);
  } finally {
    januaryReady.resolve();
  }
  await expect(today).toBeFocused();
  await expect(row("Delayed January practice")).toHaveCount(0);
  await calendar.getByRole("button", { name: "Back to month", exact: true }).press("Enter");
  await expect(calendar.locator('[data-team-calendar-day="2026-12-08"]')).toBeFocused();
  await expand.press("Enter");
  await expect(collapse).toBeFocused();
  events = events.slice(0, 2);
  await refresh();
  await expect(collapse).toBeHidden();
  await expect(agenda).toBeFocused();
  const follow = row("Practice 09");
  await follow.focus();
  events = [events[0], { ...events[1], event: { ...events[1].event, title: "Practice 09 updated" } }];
  await refresh();
  await expect(row("Practice 09 updated")).toBeFocused();
  events = events.slice(0, 1);
  await refresh();
  await expect(row("Practice 09 updated")).toHaveCount(0);
  await expect(agenda).toBeFocused();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("calendar-agenda-refresh.png"), animations: "disabled", scale: "css" });
});

test("calendar staff can postpone an event, set its new date, and remove it", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses loopback workspace fixtures.");
  const identity = { username: "coach", role: "coach", label: "Coach", teamId: "calendar-team", d1UserId: "calendar-coach" };
  const scope = { ok: true, seasonId: SEASON, canPublish: true };
  let post = { ...PUBLISHED, revision: 0, canEdit: true, postToBulletin: false };
  let history;
  const writes = [];
  await page.clock.setFixedTime(new Date("2026-12-08T15:00:00Z"));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
  await page.route(/\/api\/team-calendar(?:\?|$)/, (route) => {
    const month = new URL(route.request().url()).searchParams.get("month");
    const events = [post, history].filter((item) => item?.event.date.startsWith(month));
    const postponed = post?.event.status === "postponed" ? [{ id: post.id, title: post.event.title, date: post.event.date }] : [];
    return route.fulfill({ json: { ...scope, month, events, postponed } });
  });
  await page.route(/\/api\/team-stream(?:\?|$)/, (route) => {
    const request = route.request();
    const query = new URL(request.url()).searchParams;
    if (request.method() !== "POST") {
      if (query.has("post")) return route.fulfill(post ? { json: { ...scope, post, editTags: [] } } : { status: 404, json: { ok: false } });
      return route.fulfill({ json: { ...scope, posts: [], releaseRevision: null, plays: [], practices: [] } });
    }
    const { action, event, expectedRevision } = request.postDataJSON();
    expect(expectedRevision).toBe(post.revision);
    writes.push(action);
    const appliedRevision = post.revision + 1;
    if (action === "event-remove") {
      post = history = null;
      return route.fulfill({ json: { ok: true, removed: true, postId: PUBLISHED.id, appliedRevision } });
    }
    if (action === "event-reschedule") {
      history = { id: SECOND_EVENT.id, sourceId: post.id, replacementDate: event.date,
        event: { ...post.event, status: "rescheduled" } };
    }
    post = { ...post, revision: appliedRevision, event: { ...(event || post.event),
      status: action === "event-postpone" ? "postponed" : "scheduled", sequence: appliedRevision } };
    return route.fulfill({ json: { ...scope, post, appliedRevision } });
  });

  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "dashboard");
  const calendar = page.getByRole("region", { name: "Team calendar", exact: true });
  const row = calendar.getByRole("button", { name: `Open ${PUBLISHED.event.title} event details`, exact: true });
  const details = page.getByRole("dialog", { name: "Event details", exact: true });
  const editor = page.getByRole("dialog", { name: "Edit event", exact: true });
  await row.click();
  await details.getByRole("button", { name: "Edit event", exact: true }).click();
  await editor.getByRole("button", { name: "Postpone · date TBA", exact: true }).click();
  await page.getByRole("dialog", { name: "Postpone this event?" }).getByRole("button", { name: "Postpone event" }).click();
  await expect(details.getByText("Postponed · date TBA")).toBeVisible();
  await details.getByRole("button", { name: "Close event details" }).click();
  const followUp = calendar.getByRole("region", { name: "Postponed events need a new date" });
  await followUp.getByRole("button", { name: /Saturday walkthrough/ }).click();
  await details.getByRole("button", { name: "Set new date", exact: true }).click();
  const save = editor.getByRole("button", { name: "Set new date", exact: true });
  await expect(save).toBeDisabled();
  await editor.getByLabel("Event date", { exact: true }).fill("2026-12-16");
  await save.click();
  await expect(editor).toBeHidden();
  await details.getByRole("button", { name: "Close event details" }).click();
  await expect(followUp).toBeHidden();
  await expect(row.filter({ hasText: "Canceled · rescheduled to" })).toBeVisible();
  await row.filter({ hasText: "Updated" }).click();
  await details.getByRole("button", { name: "Edit event", exact: true }).click();
  await editor.getByRole("button", { name: "Remove from calendar", exact: true }).click();
  await page.getByRole("dialog", { name: "Remove this event?" }).getByRole("button", { name: "Remove from calendar" }).click();
  await expect(row).toHaveCount(0);
  expect(writes).toEqual(["event-postpone", "event-reschedule", "event-remove"]);
});
