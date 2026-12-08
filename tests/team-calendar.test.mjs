import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { normalizeTeamStreamEvent, teamStreamCalendarFeedResponse, teamStreamCalendarResponse } from "../functions/_lib/team-stream-events.js";
import { onRequestGet } from "../functions/api/team-calendar.js";

const migrationDir = new URL("../migrations/", import.meta.url);

async function calendarFixture(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const name of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
    sql.exec(await readFile(new URL(name, migrationDir), "utf8"));
  }
  sql.exec(`INSERT INTO teams(id, name) VALUES ('team-a','A'),('team-b','B');
    INSERT INTO users(id, email, display_name, role, team_id) VALUES
      ('player-a','a@example.test','Player A','player','team-a'),
      ('coach-a','coach@example.test','Coach A','coach','team-a'),
      ('player-b','b@example.test','Player B','player','team-b');
    INSERT INTO team_workspace_revisions (team_id,revision,r2_key,checksum,size_bytes) VALUES ('team-a','work','workspace','hash',1);
    INSERT INTO team_player_release_revisions (team_id,revision,r2_key,checksum,size_bytes) VALUES ('team-a','release','players','hash',1);
    INSERT INTO team_workspace_release_commits (team_id,workspace_revision,player_release_revision) VALUES ('team-a','work','release');
    INSERT INTO team_seasons(team_id,season_id,name,archived_at,workspace_revision,player_release_revision) VALUES
      ('team-a','current','Current A',NULL,NULL,NULL), ('team-a','old','Old A',1,'work','release'), ('team-b','other','Current B',NULL,NULL,NULL);`);
  const env = {
    AUTH_SESSION_SECRET: "team-calendar-local-integration-test",
    DB: {
      prepare(query) {
        return { bind: (...params) => ({ first: async () => sql.prepare(query).get(...params),
          all: async () => ({ results: sql.prepare(query).all(...params) }) }) };
      },
    },
  };
  const cookies = new Map();
  for (const { id, email, role } of sql.prepare("SELECT id,email,role FROM users").all()) {
    const cookie = await createSessionCookie({ username: email, role, d1: true, d1_user_id: id }, env);
    cookies.set(id, cookie.split(";")[0]);
  }

  async function get(actor, month, { team = actor?.endsWith("-b") ? "team-b" : "team-a", headers = {}, after } = {}) {
    const query = new URLSearchParams({ month });
    if (after !== undefined) query.set("after", after);
    const request = new Request(`https://bcoffense.test/api/team-calendar?${query}`, {
      headers: { Accept: "application/json", Cookie: cookies.get(actor) || "", "X-BC-Expected-Actor": actor || "", "X-BC-Expected-Team": team, ...headers },
    });
    const context = { env, request, data: {} };
    context.next = () => onRequestGet(context);
    const response = await middleware(context);
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  function add(post = {}) {
    const { team = "team-a", season = "current", id = crypto.randomUUID(), event = null } = post;
    sql.prepare(`INSERT INTO team_stream_posts (team_id,season_id,id,author_key,author_name,body,play_ids_json,mentions_json,event_json,created_at)
      VALUES (?,?,?,'fixture:author','Coach','Private post instructions','[]','[]',?,1)`)
      .run(team, season, id, event ? JSON.stringify({ details: event, startsAt: 0, endsAt: null }) : null);
    return id;
  }
  return { sql, get, add };
}

function event(date, options = {}) {
  return { kind: "practice", title: `Practice ${date}`, date, startTime: "", endDate: "", endTime: "", timeZone: "America/New_York", location: "North field", ...options };
}

test("Weight room and Team event use the same time and calendar validation as other events", () => {
  for (const [kind, title] of [["weight_room", "Weight room"], ["team_event", "Team event"]]) {
    const input = event("2026-12-07", { kind, title, startTime: "16:00", endTime: "17:30" });
    const normalized = normalizeTeamStreamEvent(input);
    assert.deepEqual(normalized.details, input);
    assert.equal(normalized.endsAt - normalized.startsAt, 90 * 60 * 1000);
    assert.throws(() => normalizeTeamStreamEvent({ ...input, startTime: "17:30" }), /end time after its start time/);
  }
});

test("Team Calendar returns only compact published events for the authorized active team and month", async (t) => {
  const { sql, get, add } = await calendarFixture(t);
  const continuing = add({ event: event("2026-11-30", { endDate: "2026-12-03" }) });
  const allDay = add({ event: event("2026-12-01", { practiceId: "release-only-reference" }) });
  const afternoon = add({ event: event("2026-12-01", { startTime: "16:00", endTime: "18:00" }) });
  const morning = add({ event: event("2026-12-01", { startTime: "10:00", endTime: "11:00" }) });
  const overnight = add({ event: event("2026-12-31", { endDate: "2027-01-02" }) });
  const other = add({ team: "team-b", season: "other", event: event("2026-12-05") });
  add({ season: "old", event: event("2026-12-04") });
  add({ event: event("2026-11-29") });
  add({ event: event("2027-01-01") });
  for (let count = 0; count < 30; count += 1) add();

  const december = await get("player-a", "2026-12");
  assert.equal(december.status, 200);
  assert.match(december.headers.get("Cache-Control"), /\bno-store\b/);
  assert.equal(december.data.month, "2026-12");
  assert.equal(december.data.seasonId, "current");
  assert.deepEqual(december.data.events.map(({ id }) => id), [continuing, allDay, morning, afternoon, overnight]);
  assert.equal(december.data.nextCursor, null);
  assert.deepEqual(december.data.events[1].event, event("2026-12-01"));
  assert.ok(!JSON.stringify(december.data).includes("Private post instructions"));
  assert.deepEqual((await get("coach-a", "2026-12")).data.events, december.data.events);
  assert.deepEqual((await get("player-b", "2026-12")).data.events.map(({ id }) => id), [other]);
  assert.equal((await get("player-a", "2027-01")).data.events[0].id, overnight);
  assert.equal((await get("player-a", "2027-02")).data.events.length, 0);
  assert.equal((await get("player-a", "2026-13")).status, 400);
  assert.equal((await get("player-a", "2026-12", { after: "invalid" })).status, 400);
  assert.equal((await get("player-a", "2026-12", { team: "team-b" })).status, 409);
  assert.equal((await get("player-a", "2026-12", { headers: { "X-BC-Expected-Actor": "coach-a" } })).status, 409);
  assert.equal((await get(null, "2026-12")).status, 401);

  sql.exec("UPDATE team_seasons SET archived_at = 5, workspace_revision = 'work', player_release_revision = 'release' WHERE team_id = 'team-a' AND season_id = 'current';");
  sql.exec("INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','next','Next A');");
  assert.deepEqual((await get("player-a", "2026-12")).data, { ok: true, month: "2026-12", seasonId: "next", events: [], nextCursor: null });
});

test("Team Calendar pages events with the same date and time without losing or repeating them", async (t) => {
  const { get, add } = await calendarFixture(t);
  const ids = Array.from({ length: 103 }, (_, index) => {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    return add({ id, event: event("2026-12-01") });
  });

  const first = (await get("player-a", "2026-12")).data;
  assert.ok(first.nextCursor);
  assert.deepEqual(first.events.map(({ id }) => id), ids.slice(0, 100));
  const second = (await get("player-a", "2026-12", { after: first.nextCursor })).data;
  assert.deepEqual(second.events.map(({ id }) => id), ids.slice(100));
  assert.equal(second.nextCursor, null);
});

test("Team Calendar shows the revised date and keeps the canceled event under the original link", async (t) => {
  const { sql, get, add } = await calendarFixture(t);
  const id = add({ event: event("2026-12-31") });
  assert.deepEqual((await get("player-a", "2026-12")).data.events.map((item) => item.id), [id]);

  const details = event("2027-01-02", { title: "Walkthrough" });
  const change = sql.prepare("UPDATE team_stream_posts SET event_json = ? WHERE team_id = 'team-a' AND id = ?");
  change.run(JSON.stringify({ details, sequence: 1, status: "scheduled", changedAt: 10 }), id);
  assert.deepEqual((await get("player-a", "2026-12")).data.events, []);
  assert.deepEqual((await get("player-a", "2027-01")).data.events, [
    { id, event: { ...details, sequence: 1, status: "scheduled", changedAt: 10 } },
  ]);

  change.run(JSON.stringify({ details, sequence: 2, status: "canceled", changedAt: 20 }), id);
  assert.deepEqual((await get("player-a", "2027-01")).data.events, [
    { id, event: { ...details, sequence: 2, status: "canceled", changedAt: 20 } },
  ]);
});

test("calendar subscriptions return an empty feed and support a bodyless HEAD request", async () => {
  const url = "https://bcoffense.test/api/team-calendar-feed.ics?key=private-feed-key";
  const response = await teamStreamCalendarFeedResponse([], new Request(url));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type"), /^text\/calendar\b/);
  assert.match(response.headers.get("Cache-Control"), /\bno-store\b/);
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
  assert.match(response.headers.get("X-Robots-Tag"), /\bnoindex\b/);
  const empty = await response.text();
  assert.match(empty, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n.*\r\nEND:VCALENDAR\r\n$/s);
  assert.match(empty, /BEGIN:VTIMEZONE\r\nTZID:Etc\/UTC\r\n[\s\S]*?END:VTIMEZONE\r\n/);
  assert.doesNotMatch(empty, /BEGIN:VEVENT/);

  const head = await teamStreamCalendarFeedResponse([], new Request(url, { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.deepEqual([...head.headers], [...response.headers]);
  assert.equal(head.body, null);
});

test("calendar subscriptions share stable event IDs, carry revisions and cancellations, and keep the feed key out of event links", async () => {
  const request = new Request("https://bcoffense.test/api/team-calendar-feed.ics?key=private-feed-key");
  const post = {
    team_id: "team-a",
    id: "walkthrough",
    created_at: Date.parse("2026-03-01T12:00:00Z") / 1000,
    post_to_bulletin: 1,
    body: "Private notes",
    event: normalizeTeamStreamEvent(event("2026-03-07", { startTime: "17:00", endTime: "18:00" })),
  };
  const longLocation = `North field ${"🏈é".repeat(25)}; east, gate\\B\r\nBring water`;
  const allDay = {
    ...post,
    id: "retreat",
    post_to_bulletin: 0,
    event: normalizeTeamStreamEvent(event("2026-03-08", { endDate: "2026-03-09", location: longLocation })),
  };
  const readEvents = (text) => text.replace(/\r\n[ \t]/g, "").match(/BEGIN:VEVENT\r\n[\s\S]*?END:VEVENT\r\n/g) || [];
  const field = (body, name) => body.split("\r\n").find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1);
  const first = await (await teamStreamCalendarFeedResponse([post, allDay], request)).text();
  assert.ok(first.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.match(first, /\r\n /, "long UTF-8 properties are folded");
  assert.doesNotMatch(first.replace(/\r\n[ \t]/g, ""), /private-feed-key|Private notes|\uFFFD/);
  const initialEvents = readEvents(first);
  assert.equal(initialEvents.length, 2);
  const [firstTimed, firstDay] = initialEvents;
  assert.equal(field(firstTimed, "DTSTART"), "20260307T220000Z");
  assert.equal(field(firstTimed, "SEQUENCE"), "0");
  assert.equal(field(firstTimed, "STATUS"), "CONFIRMED");
  assert.equal(field(firstTimed, "URL"), "https://bcoffense.test/?push=bulletin%3Awalkthrough");
  assert.equal(field(firstDay, "DTSTART;VALUE=DATE"), "20260308");
  assert.equal(field(firstDay, "DTEND;VALUE=DATE"), "20260310");
  assert.equal(field(firstDay, "LOCATION"), `North field ${"🏈é".repeat(25)}\\; east\\, gate\\\\B\\nBring water`);
  assert.equal(field(firstDay, "URL"), "https://bcoffense.test/?push=dashboard");
  const uid = field(firstTimed, "UID");
  assert.match(uid, /^[a-f0-9]{64}@bcoffense\.com$/);
  assert.notEqual(uid, field(firstDay, "UID"));
  const [singleEvent] = readEvents(await (await teamStreamCalendarResponse(post, request, null)).text());
  assert.equal(field(singleEvent, "UID"), uid);

  const rescheduled = {
    ...post,
    event: {
      ...normalizeTeamStreamEvent(event("2026-03-08", { startTime: "17:00", endTime: "18:00" })),
      sequence: 1,
      status: "scheduled",
      changedAt: Date.parse("2026-03-02T12:00:00Z") / 1000,
    },
  };
  const [moved] = readEvents(await (await teamStreamCalendarFeedResponse([rescheduled, allDay], request)).text());
  assert.equal(field(moved, "UID"), uid);
  assert.equal(field(moved, "DTSTART"), "20260308T210000Z", "updated time uses the new daylight-saving offset");
  assert.equal(field(moved, "SEQUENCE"), "1");
  assert.equal(field(moved, "DTSTAMP"), "20260302T120000Z");
  assert.equal(field(moved, "LAST-MODIFIED"), "20260302T120000Z");

  const canceled = {
    ...rescheduled,
    event: { ...rescheduled.event, status: "canceled", sequence: 2, changedAt: Date.parse("2026-03-03T12:00:00Z") / 1000 },
  };
  const [removed, unchanged] = readEvents(await (await teamStreamCalendarFeedResponse([canceled, allDay], request)).text());
  assert.equal(field(removed, "UID"), uid);
  assert.equal(field(removed, "STATUS"), "CANCELLED");
  assert.equal(field(removed, "SEQUENCE"), "2");
  assert.equal(field(removed, "DTSTART"), field(moved, "DTSTART"));
  assert.equal(unchanged, firstDay);
});
