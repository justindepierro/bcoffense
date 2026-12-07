import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestGet as boardRead, onRequestPost as boardWrite } from "../functions/api/team-stream.js";
import { onRequestGet as rsvpRead, onRequestPost as rsvpWrite } from "../functions/api/team-event-rsvp.js";

const migrations = new URL("../migrations/", import.meta.url);
const BOARD = "/api/team-stream";
const RSVP = "/api/team-event-rsvp";
const EVENT = { kind: "practice", title: "Saturday walkthrough", date: "2026-12-12", startTime: "10:00", endDate: "",
  endTime: "11:30", timeZone: "America/New_York", location: "North field" };

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(name, migrations), "utf8"));
  }
  sqlite.exec(`INSERT INTO teams(id,name) VALUES ('team-a','A'),('team-b','B');
    INSERT INTO users (id,email,display_name,role,team_id,status) VALUES
      ('staff','staff@example.test','Fixture coach','coach','team-a','active'),
      ('admin','admin@example.test','Fixture admin','admin','team-a','active'),
      ('limited','limited@example.test','View-only coach','coach','team-a','active'),
      ('alice','alice@example.test','Alice','player','team-a','active'),
      ('bob','bob@example.test','Bob','player','team-a','active'),
      ('drew','drew@example.test','Drew','player','team-a','active'),
      ('former','former@example.test','Former player','player','team-a','graduated'),
      ('other','other@example.test','Other team player','player','team-b','active');
    INSERT INTO staff_access(user_id,team_id,permissions_json) VALUES
      ('staff','team-a','["feature:publish_team"]'), ('limited','team-a','[]');`);
  let beforeRsvpWrite;
  const env = {
    AUTH_SESSION_SECRET: "team-event-rsvp-fixture-only",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql, args,
          async first() {
            if (beforeRsvpWrite && sql.startsWith("INSERT INTO team_event_rsvps")) {
              const pause = beforeRsvpWrite;
              beforeRsvpWrite = null;
              await pause();
            }
            return sqlite.prepare(sql).get(...args) ?? null;
          },
          all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
          run: async () => ({ success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
        }) };
      },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          const results = statements.map(({ sql, args }) => ({ success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }));
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    },
  };
  const cookies = new Map();
  for (const { id, email, role } of sqlite.prepare("SELECT id,email,role FROM users").all()) {
    cookies.set(id, (await createSessionCookie({ username: email, role, d1: true, d1_user_id: id }, env)).split(";")[0]);
  }
  const team = (actor) => actor === "other" ? "team-b" : "team-a";
  const scope = (actor) => ({ expectedActor: actor, expectedTeamId: team(actor), seasonId: null });

  async function request(actor, path, body = null, headers = {}) {
    const req = new Request(`https://bcoffense.test${path}`, {
      method: body ? "POST" : "GET",
      headers: { Cookie: cookies.get(actor) || "", Accept: "application/json", "Content-Type": "application/json",
        "X-BC-Expected-Actor": actor || "", "X-BC-Expected-Team": team(actor), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const context = { env, request: req, data: {} };
    const read = path.startsWith(RSVP) ? rsvpRead : boardRead;
    const write = path.startsWith(RSVP) ? rsvpWrite : boardWrite;
    context.next = () => (body ? write(context) : read(context));
    const response = await middleware(context);
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  async function publish(options = {}) {
    const id = crypto.randomUUID();
    const response = await request("staff", BOARD, { ...scope("staff"), id, body: "Bring your playbook.", playIds: [], mentions: [],
      event: EVENT, ...options });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return id;
  }

  function response(actor, postId, status, overrides = {}) {
    return { ...scope(actor), postId, status, eventSequence: 0, expectedRevision: 0, operationId: crypto.randomUUID(), ...overrides };
  }

  return { sqlite, scope, request, publish, response, beforeRsvp(callback) { beforeRsvpWrite = callback; } };
}

const rsvpPath = (id) => `${RSVP}?post=${id}`;

test("Event RSVPs are private, scoped, replay safe, and limited to one current response per account", async (t) => {
  const { sqlite, request, publish, response, beforeRsvp } = await fixture(t);
  const id = await publish();
  const path = rsvpPath(id);
  const none = { status: null, revision: 0, needsConfirmation: false };
  const empty = await request("alice", path);
  assert.equal(empty.status, 200);
  assert.match(empty.headers.get("Cache-Control"), /\bno-store\b/);
  assert.deepEqual(empty.data.rsvp, none);
  assert.equal(empty.data.players, undefined);
  assert.equal((await request(null, path)).status, 401);
  assert.equal((await request("other", path)).status, 404);
  assert.equal((await request("alice", path, null, { "X-BC-Expected-Actor": "bob" })).data.code, "stream_account_changed");

  const updates = () => sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count;
  const noticeCount = updates();
  const going = response("alice", id, "going");
  assert.equal((await request("staff", RSVP, response("staff", id, "going"))).status, 403);
  assert.equal((await request("admin", RSVP, response("admin", id, "going"))).data.code, "stream_rsvp_denied");
  assert.equal((await request("alice", RSVP, { ...going, expectedActor: "bob" })).data.code, "stream_account_changed");
  assert.equal((await request("alice", RSVP, { ...going, status: "not a choice" })).data.code, "stream_invalid_rsvp");
  assert.equal((await request("alice", RSVP, { ...going, seasonId: "old-season" })).data.code, "stream_season_changed");
  beforeRsvp(async () => assert.equal((await request("alice", RSVP, going)).data.appliedRevision, 1));
  const sent = await request("alice", RSVP, going);
  assert.equal(sent.status, 200);
  assert.equal(sent.data.appliedRevision, 1);
  assert.deepEqual(sent.data.rsvp, { status: "going", revision: 1, needsConfirmation: false });
  assert.equal(sent.data.players, undefined);
  assert.deepEqual((await request("alice", RSVP, going)).data, sent.data);
  assert.equal((await request("alice", RSVP, { ...going, status: "unsure" })).data.code, "stream_id_conflict");

  const unsure = response("alice", id, "unsure", { expectedRevision: 1 });
  const notGoing = response("alice", id, "not_going", { expectedRevision: 1 });
  const competing = await Promise.all([request("alice", RSVP, unsure), request("alice", RSVP, notGoing)]);
  assert.deepEqual(competing.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(competing.find(({ status }) => status === 409).data.code, "stream_rsvp_conflict");
  const current = competing.find(({ status }) => status === 200).data.rsvp;
  assert.equal(current.revision, 2);
  const replay = (await request("alice", RSVP, going)).data;
  assert.equal(replay.appliedRevision, 1);
  assert.deepEqual(replay.rsvp, current);
  assert.deepEqual((await request("bob", path)).data.rsvp, none);
  assert.equal((await request("bob", RSVP, response("bob", id, "going"))).status, 200);
  assert.equal(updates(), noticeCount, "personal attendance decisions do not send team alerts");

  const privateRoster = (await request("staff", path)).data.players;
  assert.deepEqual(privateRoster.map(({ id, status }) => [id, status]), [["alice", current.status], ["bob", "going"], ["drew", null]]);
  assert.deepEqual((await request("admin", path)).data.players, privateRoster);
  assert.equal((await request("limited", path)).status, 403);
  assert.equal((await request("alice", `${path}&roster=1`)).data.players, undefined);
  const ownPost = (await request("alice", `${BOARD}?post=${id}`)).data.post;
  const ownFeed = (await request("alice", BOARD)).data.posts.find((post) => post.id === id);
  assert.deepEqual(ownPost.rsvp, current);
  assert.deepEqual(ownFeed.rsvp, current);
  assert.equal((await request("staff", `${BOARD}?post=${id}`)).data.post.rsvp, undefined);
  assert.equal((await request("staff", BOARD)).data.posts.find((post) => post.id === id).players, undefined);

  beforeRsvp(() => sqlite.exec("UPDATE users SET status = 'disabled' WHERE id = 'bob';"));
  const disabled = await request("bob", RSVP, response("bob", id, "unsure", { expectedRevision: 1 }));
  assert.equal(disabled.data.code, "stream_rsvp_denied");
  assert.equal((await request("bob", RSVP, response("bob", id, "unsure", { expectedRevision: 1 }))).status, 401);
  assert.deepEqual((await request("staff", path)).data.players.map(({ id }) => id), ["alice", "drew"]);
  const ordinary = await publish({ event: null });
  assert.equal((await request("alice", rsvpPath(ordinary))).status, 404);
  assert.equal((await request("alice", RSVP, response("alice", ordinary, "going"))).status, 404);
});

test("Event RSVPs need confirmation after a reschedule and reject canceled or archived events", async (t) => {
  const { sqlite, scope, request, publish, response, beforeRsvp } = await fixture(t);
  const id = await publish();
  const path = rsvpPath(id);
  const going = response("alice", id, "going");
  assert.equal((await request("alice", RSVP, going)).status, 200);
  const move = { ...scope("staff"), action: "event-update", id, editId: crypto.randomUUID(), expectedRevision: 0,
    event: { ...EVENT, date: "2026-12-16" } };
  beforeRsvp(async () => assert.equal((await request("staff", BOARD, move)).status, 200));
  const staleUpdate = response("alice", id, "unsure", { expectedRevision: 1 });
  assert.equal((await request("alice", RSVP, staleUpdate)).data.code, "stream_event_changed");
  const afterMove = (await request("alice", path)).data;
  assert.equal(afterMove.eventSequence, 1);
  assert.equal(afterMove.eventStatus, "scheduled");
  assert.deepEqual(afterMove.rsvp, { status: "going", revision: 1, needsConfirmation: true });
  assert.equal((await request("staff", path)).data.players.find(({ id: player }) => player === "alice").needsConfirmation, true);
  assert.equal((await request("alice", RSVP, staleUpdate)).data.code, "stream_event_changed");
  const reconfirmed = await request("alice", RSVP, response("alice", id, "going", { expectedRevision: 1, eventSequence: 1 }));
  assert.equal(reconfirmed.status, 200);
  assert.deepEqual(reconfirmed.data.rsvp, { status: "going", revision: 2, needsConfirmation: false });
  assert.equal((await request("staff", path)).data.players.find(({ id: player }) => player === "alice").needsConfirmation, false);

  const cancel = { ...scope("staff"), action: "event-cancel", id, editId: crypto.randomUUID(), expectedRevision: 1 };
  assert.equal((await request("staff", BOARD, cancel)).status, 200);
  assert.equal((await request("alice", path)).data.eventStatus, "canceled");
  const late = response("alice", id, "unsure", { expectedRevision: 2, eventSequence: 2 });
  assert.equal((await request("alice", RSVP, late)).data.code, "stream_event_canceled");
  assert.equal((await request("staff", path)).data.players.find(({ id: player }) => player === "alice").status, "going");

  sqlite.exec("INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','next','Next Season');");
  assert.equal((await request("alice", path)).status, 404);
  assert.equal((await request("staff", path)).status, 404);
  assert.equal((await request("alice", RSVP, late)).data.code, "stream_season_changed");
});
