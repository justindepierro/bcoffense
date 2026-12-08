import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { normalizeTeamStreamEvent } from "../functions/_lib/team-stream-events.js";
import { onRequestGet as readFeed, onRequestHead as probeFeed } from "../functions/api/team-calendar-feed.ics.js";
import {
  onRequestGet as read, onRequestPost as enable, onRequestDelete as revoke,
} from "../functions/api/team-calendar-subscription.js";

const migrations = new URL("../migrations/", import.meta.url);
const origin = "https://bcoffense.test";
const managementUrl = `${origin}/api/team-calendar-subscription`;
const feedUrl = `${origin}/api/team-calendar-feed.ics`;
const publicHandlers = { GET: readFeed, HEAD: probeFeed };
const managementHandlers = { GET: read, POST: enable, DELETE: revoke };

async function fixture(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const name of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    sql.exec(await readFile(new URL(name, migrations), "utf8"));
  }
  sql.exec(`INSERT INTO teams(id,name) VALUES ('team-a','A'),('team-b','B');
    INSERT INTO team_workspace_revisions (team_id,revision,r2_key,checksum,size_bytes) VALUES ('team-a','work','workspace','hash',1);
    INSERT INTO team_player_release_revisions (team_id,revision,r2_key,checksum,size_bytes) VALUES ('team-a','release','players','hash',1);
    INSERT INTO team_workspace_release_commits (team_id,workspace_revision,player_release_revision) VALUES ('team-a','work','release');
    INSERT INTO team_seasons(team_id,season_id,name,archived_at,workspace_revision,player_release_revision) VALUES
      ('team-a','current-a','Current A',NULL,NULL,NULL),('team-a','past-a','Past A',1,'work','release'),
      ('team-b','current-b','Current B',NULL,NULL,NULL);
    INSERT INTO users(id,email,display_name,role,team_id) VALUES
      ('coach-a','coach@example.test','Coach A','coach','team-a'),
      ('viewer-a','viewer@example.test','Viewer A','coach','team-a'),
      ('player-a','a@example.test','Player A','player','team-a'),
      ('player-b','b@example.test','Player B','player','team-b');
    INSERT INTO staff_access(user_id,team_id,permissions_json) VALUES ('coach-a','team-a','["feature:publish_team"]');`);
  const hooks = {};
  const env = {
    AUTH_SESSION_SECRET: "calendar-subscription-local-integration-test",
    DB: {
      prepare(query) {
        return {
          bind: (...params) => ({
            first: async () => {
              hooks.beforeFirst?.(query);
              return sql.prepare(query).get(...params);
            },
            all: async () => {
              const results = sql.prepare(query).all(...params);
              hooks.afterAll?.(query);
              return { results };
            },
          }),
        };
      },
    },
  };
  const cookies = new Map();
  for (const { id, email, role } of sql.prepare("SELECT id,email,role FROM users").all()) {
    const cookie = await createSessionCookie({ username: email, role, d1: true, d1_user_id: id }, env);
    cookies.set(id, cookie.split(";")[0]);
  }

  function dispatch(request) {
    const handlers = new URL(request.url).pathname === new URL(feedUrl).pathname ? publicHandlers
      : new URL(request.url).pathname === new URL(managementUrl).pathname ? managementHandlers
      : {};
    const context = { env, request, data: {} };
    context.next = () => handlers[request.method]?.(context) ?? new Response(null, { status: 405 });
    return middleware(context);
  }

  async function manage(actor, method, headers = {}) {
    const team = actor?.endsWith("-b") ? "team-b" : "team-a";
    const response = await dispatch(new Request(managementUrl, {
      method, headers: { Cookie: cookies.get(actor) ?? "", "X-BC-Expected-Actor": actor || "", "X-BC-Expected-Team": team, ...headers },
    }));
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  function addEvent(title, options = {}) {
    const {
      team = "team-a", season = "current-a", audience = null, withdrawn = null, bulletin = 1, withEvent = true,
    } = options;
    const id = crypto.randomUUID();
    sql.prepare(`INSERT INTO team_stream_posts
      (team_id,season_id,id,author_key,author_name,body,play_ids_json,mentions_json,event_json,created_at,audience_json,withdrawn_at,post_to_bulletin)
      VALUES (?,?,?,'fixture:author','Coach','Private instructions','[]','[]',?,1,?,?,?)`).run(
      team, season, id, withEvent ? JSON.stringify(calendarEvent(title)) : null,
      audience ? JSON.stringify(audience) : null, withdrawn, bulletin,
    );
    return id;
  }
  return { sql, hooks, manage, dispatch, addEvent };
}

function calendarEvent(title, changes = {}) {
  const { lifecycle, ...details } = changes;
  return {
    ...normalizeTeamStreamEvent({
      kind: "practice", title, date: "2026-12-10", startTime: "17:00", endTime: "18:00", timeZone: "America/New_York",
      ...details,
    }),
    ...lifecycle,
  };
}

test("Calendar subscriptions are opt-in, team-scoped, and managed by publishing staff", async (t) => {
  const { sql, manage, dispatch } = await fixture(t);
  assert.equal((await manage(null, "GET")).status, 401);
  assert.deepEqual((await manage("player-a", "GET")).data, { ok: true, url: null, version: null, canManage: false });
  assert.equal((await manage("player-a", "POST")).status, 403);
  assert.equal((await manage("viewer-a", "POST")).status, 403);
  assert.equal((await manage("coach-a", "POST", { "X-BC-Expected-Actor": "player-a" })).status, 409);
  assert.equal((await manage("coach-a", "POST", { "X-BC-Expected-Team": "team-b" })).status, 409);
  assert.equal((await manage("coach-a", "POST", { Origin: "https://other.test" })).status, 403);
  assert.equal((await dispatch(new Request(feedUrl, { method: "POST" }))).status, 401);
  assert.match((await dispatch(new Request(managementUrl, { headers: { Accept: "text/html" } }))).headers.get("Content-Type"), /text\/html/);

  const created = await manage("coach-a", "POST");
  assert.equal(created.status, 200);
  assert.equal(created.data.canManage, true);
  assert.match(created.headers.get("Cache-Control"), /no-store/);
  assert.equal(created.headers.get("Referrer-Policy"), "no-referrer");
  assert.match(created.data.url, /\/api\/team-calendar-feed\.ics\?key=.+\.[0-9a-f]{64}$/);
  assert.deepEqual((await manage("coach-a", "POST")).data, created.data, "retries return the same link");
  assert.deepEqual((await manage("player-a", "GET")).data, { ...created.data, canManage: false });
  assert.deepEqual((await manage("viewer-a", "GET")).data, { ...created.data, canManage: false });
  assert.deepEqual((await manage("player-b", "GET")).data, { ok: true, url: null, version: null, canManage: false });
  assert.deepEqual({ ...sql.prepare("SELECT * FROM team_calendar_subscriptions").get() }, {
    team_id: "team-a", version: created.data.version,
  }, "the storage row omits the bearer signature");
});

test("The signed calendar feed carries current whole-team events, reschedules, and cancellations", async (t) => {
  const { sql, hooks, manage, dispatch, addEvent } = await fixture(t);
  const visible = addEvent("Team Practice");
  const calendarOnly = addEvent("Team-only Calendar", { bulletin: 0 });
  addEvent("Staff Practice", { audience: { kind: "staff" } });
  addEvent("Position Practice", { audience: { kind: "groups", groups: [{ id: "line", label: "Line" }], playerIds: ["player-a"] } });
  addEvent("Old Practice", { season: "past-a" });
  addEvent("Other Team Practice", { team: "team-b", season: "current-b" });
  addEvent("Withdrawn Practice", { withdrawn: 2 });
  addEvent("Plain Post", { withEvent: false });
  const { data: { url } } = await manage("coach-a", "POST");

  hooks.beforeFirst = () => assert.fail("an invalid link must be rejected before a database read");
  const invalid = await dispatch(new Request(feedUrl, { headers: { Accept: "text/html" } }));
  assert.equal(invalid.status, 404);
  assert.equal(invalid.headers.get("Location"), null);
  const tampered = new URL(url);
  const key = tampered.searchParams.get("key");
  tampered.searchParams.set("key", `${key.slice(0, -1)}${key.endsWith("a") ? "b" : "a"}`);
  assert.equal((await dispatch(new Request(tampered))).status, 404);
  delete hooks.beforeFirst;
  const head = await dispatch(new Request(url, { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.match(head.headers.get("Content-Type"), /^text\/calendar/);

  const response = await dispatch(new Request(url));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type"), /^text\/calendar/);
  assert.equal(response.headers.get("Content-Disposition"), head.headers.get("Content-Disposition"));
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
  const original = (await response.text()).replace(/\r\n /g, "");
  assert.equal(original.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(original, /SUMMARY:Team Practice/);
  assert.match(original, /SUMMARY:Team-only Calendar/);
  assert.ok(original.includes(`?push=bulletin%3A${visible}`));
  assert.ok(!original.includes(calendarOnly), "calendar-only events link to Home");
  assert.doesNotMatch(original, /Staff Practice|Position Practice|Old Practice|Other Team Practice|Withdrawn Practice|Private instructions|key=/);
  const uid = original.match(/UID:(\S+)/)[1];

  const update = sql.prepare("UPDATE team_stream_posts SET event_json = ? WHERE team_id = 'team-a' AND id = ?");
  update.run(JSON.stringify(calendarEvent("Team Practice", { date: "2026-12-11",
    lifecycle: { sequence: 1, status: "scheduled", changedAt: 10 } })), visible);
  let refreshed = await (await dispatch(new Request(url))).text();
  assert.ok(refreshed.replace(/\r\n /g, "").includes(`UID:${uid}`));
  assert.match(refreshed, /SEQUENCE:1/);
  assert.match(refreshed, /DTSTART:20261211T220000Z/);
  update.run(JSON.stringify(calendarEvent("Team Practice", { date: "2026-12-11",
    lifecycle: { sequence: 2, status: "canceled", changedAt: 20 } })), visible);
  refreshed = await (await dispatch(new Request(url))).text();
  assert.match(refreshed, /SEQUENCE:2\r\nSTATUS:CANCELLED/);

  sql.exec(`UPDATE team_seasons SET archived_at = 6, workspace_revision = 'work', player_release_revision = 'release'
      WHERE team_id = 'team-a' AND season_id = 'current-a';
    INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','next-a','Next A');`);
  addEvent("New Season Practice", { season: "next-a" });
  refreshed = await (await dispatch(new Request(url))).text();
  assert.equal(refreshed.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(refreshed, /SUMMARY:New Season Practice/);
});

test("Revocation retires a shared link and a stale confirmation cannot revoke its replacement", async (t) => {
  const { manage, dispatch } = await fixture(t);
  const { data: first } = await manage("coach-a", "POST");
  const headers = { "If-Match": `"${first.version}"` };
  assert.equal((await manage("coach-a", "DELETE")).status, 428);
  assert.equal((await manage("player-a", "DELETE", headers)).status, 403);
  assert.equal((await manage("coach-a", "DELETE", { ...headers, "X-BC-Expected-Team": "team-b" })).status, 409);
  assert.deepEqual((await manage("coach-a", "DELETE", headers)).data, { ok: true, url: null, version: null, canManage: true });
  assert.equal((await manage("coach-a", "DELETE", headers)).status, 200, "revocation retry is idempotent");
  assert.equal((await dispatch(new Request(first.url))).status, 404);
  assert.equal((await dispatch(new Request(first.url, { method: "HEAD" }))).status, 404);

  const { data: next } = await manage("coach-a", "POST");
  assert.notEqual(next.url, first.url);
  assert.equal((await manage("coach-a", "DELETE", headers)).status, 412);
  assert.equal((await dispatch(new Request(next.url))).status, 200);
  assert.equal((await dispatch(new Request(first.url))).status, 404);
});

test("A feed request cannot serve calendar content if its link is revoked during rendering", async (t) => {
  const { sql, hooks, manage, dispatch, addEvent } = await fixture(t);
  addEvent("Team Practice");
  const { data: { url } } = await manage("coach-a", "POST");
  hooks.afterAll = (query) => {
    if (query.includes("FROM team_stream_posts")) sql.exec("DELETE FROM team_calendar_subscriptions");
  };
  const response = await dispatch(new Request(url));
  assert.equal(response.status, 404);
  assert.doesNotMatch(await response.text(), /Team Practice/);
});
