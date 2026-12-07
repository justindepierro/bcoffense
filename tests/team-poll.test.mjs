import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestGet as pollRead, onRequestPost as pollWrite } from "../functions/api/team-poll.js";
import { onRequestGet as boardRead, onRequestPost as boardWrite } from "../functions/api/team-stream.js";

const migrations = new URL("../migrations/", import.meta.url);
const boardPath = "/api/team-stream";
const pollPath = "/api/team-poll";
const question = "What should we review first?";
const options = ["Red-zone passing", "Goal-line runs", "Third downs"];
const noVote = { optionIndex: null, revision: 0 };

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of (await readdir(migrations)).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(name, migrations), "utf8"));
  }
  let databaseNow = Math.floor(Date.now() / 1000);
  sqlite.function("unixepoch", () => databaseNow);
  sqlite.exec(`INSERT INTO teams(id,name) VALUES ('team-a','A'),('team-b','B');
    INSERT INTO users(id,email,display_name,role,team_id,status) VALUES
      ('coach','coach@example.test','Coach','coach','team-a','active'),
      ('limited','limited@example.test','View-only coach','coach','team-a','active'),
      ('admin','admin@example.test','Team admin','admin','team-a','active'),
      ('alice','alice@example.test','Alice','player','team-a','active'),
      ('bob','bob@example.test','Bob','player','team-a','active'),
      ('former','former@example.test','Former player','player','team-a','graduated'),
      ('outsider','outsider@example.test','Other team player','player','team-b','active');
    INSERT INTO staff_access(user_id,team_id,permissions_json) VALUES
      ('coach','team-a','["feature:publish_team"]'),('limited','team-a','[]');`);
  let beforeVote;
  async function checkVote(sql) {
    if (!beforeVote || !/\bINSERT\s+INTO\s+team_stream_poll_votes\b/i.test(sql)) return;
    const callback = beforeVote;
    beforeVote = null;
    await callback();
  }
  const env = {
    AUTH_SESSION_SECRET: "team-poll-route-fixture-only",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql, args,
          async first() {
            await checkVote(sql);
            return sqlite.prepare(sql).get(...args) ?? null;
          },
          all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
          async run() {
            await checkVote(sql);
            return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
          },
        }) };
      },
      async batch(statements) {
        for (const { sql } of statements) await checkVote(sql);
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
  const users = sqlite.prepare("SELECT id,email,role,team_id FROM users").all();
  const cookies = new Map();
  for (const { id, email, role } of users) {
    const cookie = await createSessionCookie({ username: email, role, d1: true, d1_user_id: id }, env);
    cookies.set(id, cookie.split(";")[0]);
  }
  const teamOf = (actor) => users.find(({ id }) => id === actor)?.team_id ?? "team-a";
  const scope = (actor) => ({ expectedActor: actor, expectedTeamId: teamOf(actor), seasonId: null });

  async function request(actor, path, body = null, headers = {}) {
    const req = new Request(`https://bcoffense.test${path}`, {
      method: body ? "POST" : "GET",
      headers: { Cookie: cookies.get(actor) || "", Accept: "application/json", "Content-Type": "application/json",
        "X-BC-Expected-Actor": actor || "", "X-BC-Expected-Team": teamOf(actor), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const context = { env, request: req, data: {} };
    const poll = path.startsWith(pollPath);
    context.next = () => body ? (poll ? pollWrite : boardWrite)(context) : (poll ? pollRead : boardRead)(context);
    const response = await middleware(context);
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  const form = (resultsVisibility = "after_close", details = {}) => ({ ...scope("coach"), id: crypto.randomUUID(),
    body: "", playIds: [], mentions: [], poll: { question, options, closesAt: Math.floor(Date.now() / 1000) + 60, resultsVisibility, ...details } });
  async function publish(resultsVisibility) {
    const body = form(resultsVisibility);
    const result = await request("coach", boardPath, body);
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return { body, post: result.data.post };
  }

  return { sqlite, request, form, publish,
    edit: (post, overrides = {}) => request("coach", boardPath, { ...scope("coach"), action: "edit", id: post.id,
      editId: crypto.randomUUID(), expectedRevision: post.revision, body: "Vote before practice.", playIds: [], mentions: [], ...overrides }),
    ballot: (actor, post, optionIndex, overrides = {}) => ({ ...scope(actor), postId: post.id, optionIndex, expectedRevision: 0,
      operationId: crypto.randomUUID(), ...overrides }),
    individual: (actor, post, headers) => request(actor, `${pollPath}?post=${post.id}`, null, headers),
    card: (actor, post) => request(actor, `${boardPath}?post=${post.id}`),
    closePoll(post) { databaseNow = post.poll.closesAt; },
    beforeVote(callback) { beforeVote = callback; },
  };
}

test("team polls support poll-only posts, validate choices, and preserve fixed ballots on post edits", async (t) => {
  const { request, form, publish, edit, closePoll } = await fixture(t);
  const { body, post } = await publish();
  assert.equal(post.body, "");
  assert.deepEqual(post.poll, { ...body.poll, closed: false, canVote: false });
  const cases = [
    { question: " " },
    { options: ["Only choice"] },
    { options: ["First choice", "First choice"] },
    { options: ["One", "Two", "Three", "Four", "Five"] },
    { closesAt: Math.floor(Date.now() / 1000) - 1 },
    { resultsVisibility: "private-to-coach" },
  ];
  for (const invalid of cases) {
    const rejected = await request("coach", boardPath, form("after_close", invalid));
    assert.equal(rejected.status, 422, JSON.stringify(rejected.data));
    assert.equal(rejected.data.code, "stream_invalid_poll");
  }
  const normal = await request("coach", boardPath, { ...form(), body: "Normal post", poll: undefined });
  assert.equal(normal.status, 201, JSON.stringify(normal.data));
  assert.equal(normal.data.post.poll, undefined);
  assert.equal((await edit(normal.data.post, { poll: body.poll })).data.code, "stream_poll_locked");
  assert.equal((await edit(post, { poll: { ...body.poll, question: "New question?" } })).data.code, "stream_poll_locked");
  assert.equal((await edit(post, { poll: null })).data.code, "stream_poll_locked");
  const revised = await edit(post);
  assert.equal(revised.status, 200, JSON.stringify(revised.data));
  assert.equal(revised.data.post.body, "Vote before practice.");
  assert.deepEqual(revised.data.post.poll, post.poll);
  const collision = await request("coach", boardPath, { ...body, poll: { ...body.poll, resultsVisibility: "live" } });
  assert.equal(collision.data.code, "stream_id_conflict");
  closePoll(post);
  const late = await request("coach", boardPath, { ...body, id: crypto.randomUUID() });
  assert.equal(late.data.code, "stream_invalid_poll");
  const replay = await request("coach", boardPath, body);
  assert.equal(replay.status, 201, JSON.stringify(replay.data));
  assert.equal(replay.data.post.revision, revised.data.post.revision);
  assert.equal(replay.data.post.poll.closed, true);
});

test("team poll visibility keeps individual votes private and every operation safe to replay", async (t) => {
  const { sqlite, request, publish, ballot, individual, card, closePoll, beforeVote } = await fixture(t);
  const { post } = await publish("after_vote");
  for (const actor of ["coach", "limited", "admin"]) {
    const staff = await individual(actor, post);
    assert.equal(staff.status, 200, JSON.stringify(staff.data));
    assert.equal(staff.data.poll.results, undefined);
    assert.equal(staff.data.poll.myVote, undefined);
    assert.equal(staff.data.poll.canVote, false);
  }
  const open = await individual("alice", post);
  assert.match(open.headers.get("Cache-Control"), /\bno-store\b/);
  assert.deepEqual(open.data.poll.myVote, noVote);
  assert.equal(open.data.poll.canVote, true);
  assert.equal(open.data.poll.results, undefined);

  const first = ballot("alice", post, 0);
  beforeVote(async () => assert.equal((await request("alice", pollPath, first)).data.appliedRevision, 1));
  const voted = await request("alice", pollPath, first);
  assert.equal(voted.status, 200, JSON.stringify(voted.data));
  assert.equal(voted.data.appliedRevision, 1);
  assert.deepEqual(voted.data.poll.myVote, { optionIndex: 0, revision: 1 });
  assert.deepEqual(voted.data.poll.results, { total: 1, counts: [1, 0, 0] });
  assert.match(voted.headers.get("Cache-Control"), /\bno-store\b/);
  assert.equal((await individual("bob", post)).data.poll.results, undefined);
  assert.equal((await individual("coach", post)).data.poll.results, undefined);
  assert.equal((await request("alice", pollPath, { ...first, optionIndex: 1 })).data.code, "stream_id_conflict");
  const competing = [ballot("alice", post, 1, { expectedRevision: 1 }), ballot("alice", post, 2, { expectedRevision: 1 })];
  const replies = await Promise.all(competing.map((body) => request("alice", pollPath, body)));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(replies.find(({ status }) => status === 409).data.code, "stream_poll_conflict");
  const current = replies.find(({ status }) => status === 200).data.poll;
  assert.equal(current.myVote.revision, 2);
  assert.equal(current.results.total, 1);
  assert.equal(current.results.counts[current.myVote.optionIndex], 1);
  assert.equal(current.results.counts[0], 0);
  const retry = await request("alice", pollPath, first);
  assert.equal(retry.data.appliedRevision, 1);
  assert.deepEqual(retry.data.poll, current);
  assert.deepEqual((await card("alice", post)).data.post.poll, current);
  assert.deepEqual((await request("alice", boardPath)).data.posts.find(({ id }) => id === post.id).poll, current);
  assert.deepEqual((await card("bob", post)).data.post.poll.myVote, noVote);
  assert.equal((await request("coach", `${pollPath}?post=${post.id}&roster=1`)).data.players, undefined);

  const { post: live } = await publish("live");
  assert.deepEqual((await individual("coach", live)).data.poll.results, { total: 0, counts: [0, 0, 0] });
  await request("bob", pollPath, ballot("bob", live, 2));
  assert.deepEqual((await individual("alice", live)).data.poll.results, { total: 1, counts: [0, 0, 1] });
  assert.equal((await individual("coach", live)).data.poll.myVote, undefined);

  const { post: delayed } = await publish("after_close");
  const delayedBallot = ballot("alice", delayed, 1);
  const delayedVote = await request("alice", pollPath, delayedBallot);
  assert.equal(delayedVote.status, 200, JSON.stringify(delayedVote.data));
  assert.equal(delayedVote.data.poll.results, undefined);
  assert.equal((await individual("coach", delayed)).data.poll.results, undefined);
  closePoll(delayed);
  const lastRetry = await request("alice", pollPath, delayedBallot);
  assert.equal(lastRetry.status, 200, JSON.stringify(lastRetry.data));
  assert.equal(lastRetry.data.appliedRevision, 1);
  assert.equal(lastRetry.data.poll.closed, true);
  assert.equal(lastRetry.data.poll.canVote, false);
  assert.deepEqual(lastRetry.data.poll.results, { total: 1, counts: [0, 1, 0] });
  assert.deepEqual((await individual("coach", delayed)).data.poll.results, lastRetry.data.poll.results);
  assert.deepEqual((await individual("bob", delayed)).data.poll.results, lastRetry.data.poll.results);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count, 0);
});

test("vote writes enforce team, active player, season, and the database closing time", async (t) => {
  const { sqlite, request, publish, ballot, individual, closePoll, beforeVote } = await fixture(t);
  const { post } = await publish("live");
  assert.equal((await individual(null, post)).status, 401);
  assert.equal((await individual("outsider", post)).status, 404);
  assert.equal((await individual("alice", post, { "X-BC-Expected-Actor": "bob" })).data.code, "stream_account_changed");
  assert.equal((await request("outsider", pollPath, ballot("outsider", post, 0))).status, 404);
  assert.equal((await request("coach", pollPath, ballot("coach", post, 0))).status, 403);
  assert.equal((await request("admin", pollPath, ballot("admin", post, 0))).data.code, "stream_poll_denied");
  assert.equal((await request("former", pollPath, ballot("former", post, 0))).status, 401);
  assert.equal((await request("alice", pollPath, ballot("alice", post, 0, { expectedActor: "bob" }))).data.code, "stream_account_changed");
  assert.equal((await request("alice", pollPath, ballot("alice", post, options.length))).data.code, "stream_invalid_poll");
  assert.equal((await request("alice", pollPath, ballot("alice", post, 0, { seasonId: "old-season" }))).data.code, "stream_season_changed");

  beforeVote(() => sqlite.exec("UPDATE users SET status = 'disabled' WHERE id = 'bob'"));
  assert.equal((await request("bob", pollPath, ballot("bob", post, 0))).data.code, "stream_poll_denied");
  beforeVote(() => closePoll(post));
  const late = await request("alice", pollPath, ballot("alice", post, 0));
  assert.equal(late.status, 409, JSON.stringify(late.data));
  assert.equal(late.data.code, "stream_poll_closed");
  assert.deepEqual((await individual("admin", post)).data.poll.results, { total: 0, counts: [0, 0, 0] });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_poll_votes").get().count, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_poll_vote_receipts").get().count, 0);

  sqlite.exec("INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','next-season','Next season')");
  assert.equal((await individual("alice", post)).status, 404);
  assert.equal((await request("alice", pollPath, ballot("alice", post, 0))).data.code, "stream_season_changed");
});
