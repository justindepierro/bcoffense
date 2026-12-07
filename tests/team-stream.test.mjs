import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { PLAYER_RELEASE_SCHEMA } from "../functions/_lib/player-release.js";
import { commitWorkspaceAndPlayerRelease } from "../functions/_lib/workspace-revisions.js";
import { onRequestGet, onRequestPost } from "../functions/api/team-stream.js";
import { onRequest as getModerationQueue } from "../functions/api/moderation/queue.js";

const migrationDir = new URL("../migrations/", import.meta.url);

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(name, migrationDir), "utf8"));
  }
  sqlite.exec(`INSERT INTO teams(id, name) VALUES ('team-a', 'A'), ('team-b', 'B');
    INSERT INTO users(id, email, display_name, role, team_id) VALUES
      ('coach-a', 'ca@example.test', 'Coach A', 'coach', 'team-a'),
      ('coach-a-other', 'cao@example.test', 'Coach Other', 'coach', 'team-a'),
      ('coach-a-default', 'cad@example.test', 'Coach Default', 'coach', 'team-a'),
      ('player-a', 'pa@example.test', 'Player A', 'player', 'team-a'),
      ('player-a-other', 'pao@example.test', 'Player Other', 'player', 'team-a'),
      ('player-b', 'pb@example.test', 'Player B', 'player', 'team-b');
    INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES
      ('coach-a', 'team-a', '["feature:publish_team", "feature:comments", "feature:questions", "feature:edit_workspace"]'),
      ('coach-a-other', 'team-a', '["feature:edit_workspace"]');`);
  const objects = new Map();
  let beforeInsert;
  const env = {
    AUTH_SESSION_SECRET: "team-stream-route-contract-test-only",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql,
          args,
          async first() {
            if (beforeInsert && sql.startsWith("INSERT INTO team_stream_posts")) {
              const pause = beforeInsert;
              beforeInsert = null;
              await pause();
            }
            return sqlite.prepare(sql).get(...args) ?? null;
          },
          all: async () => ({ success: true, results: sqlite.prepare(sql).all(...args) }),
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
    CLIPS: {
      async head(key) { return objects.get(key) || null; },
      async get(key) { return objects.get(key) || null; },
      async put(key, payload, options) {
        const bytes = new Uint8Array(payload);
        const object = { size: bytes.length, customMetadata: options.customMetadata, text: async () => new TextDecoder().decode(bytes) };
        objects.set(key, object);
        return object;
      },
    },
  };
  const cookies = new Map();
  for (const row of sqlite.prepare("SELECT id, email, display_name, role FROM users").all()) {
    const cookie = await createSessionCookie({ username: row.email, label: row.display_name, role: row.role, d1: true, d1_user_id: row.id }, env);
    cookies.set(row.id, cookie.split(";")[0]);
  }

  async function call(user, query = "", form = null, extraHeaders = {}, endpoint = "team-stream") {
    const request = new Request(`https://bcoffense.test/api/${endpoint}${query}`, {
      method: form ? "POST" : "GET",
      headers: { Cookie: cookies.get(user), "Content-Type": "application/json", Accept: "application/json", ...extraHeaders },
      body: form ? JSON.stringify(form) : undefined,
    });
    const context = { request, env, data: {} };
    context.next = () => endpoint === "moderation/queue" ? getModerationQueue(context) : form ? onRequestPost(context) : onRequestGet(context);
    const response = await middleware(context);
    return { status: response.status, headers: response.headers, body: await response.json() };
  }

  async function release(team, revisionLabel, basePlays, scripts, previous = null) {
    return commitWorkspaceAndPlayerRelease(env, env.CLIPS, {
      teamId: team, expectedWorkspaceRevision: previous?.workspace.revision || "",
      workspacePayload: JSON.stringify({ revisionLabel }),
      playerReleasePayload: JSON.stringify({
        schema: PLAYER_RELEASE_SCHEMA, release: { teamId: team, revision: "e".repeat(64) },
        playbook: basePlays, scripts,
        media: {
          diagramMediaIds: basePlays.filter((play) => !play.fixturePrivate).map((play) => play.mediaId),
          diagrams: [{ mediaId: "play:a", version: "diagram-v1" }], clipSigs: [],
        },
      }),
    });
  }
  return { sqlite, call, release, beforeInsert(callback) { beforeInsert = callback; } };
}

const buck = { mediaId: "play:a", play: "Buck Sweep", formation: "Gun", type: "Run" };
const verts = { mediaId: "play:b", play: "Verts", formation: "Doubles", type: "Pass" };
const screen = { mediaId: "play:c", play: "Screen", formation: "Trips", type: "Pass" };
const privatePlay = { mediaId: "play:secret", play: "Private fake", fixturePrivate: true };
const walk = { id: "script-a", name: "Friday Walkthrough", date: "2026-12-04", playerVisible: true, plays: [
  { isSeparator: true }, { ...buck, personnel: "11" }, verts, privatePlay,
] };

function message(overrides = {}) {
  return {
    id: crypto.randomUUID(), expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null, releaseRevision: null,
    body: "A note from coach", playIds: [], mentions: [], ...overrides,
  };
}

test("Bulletin Board preserves scoped coach posts, exact released links, and safe retries", async (t) => {
  const { call, sqlite, release, beforeInsert } = await fixture(t);
  const emptyCatalog = await call("coach-a", "?catalog=1");
  assert.equal(emptyCatalog.status, 200);
  assert.deepEqual(emptyCatalog.body, { ok: true, seasonId: null, releaseRevision: null, plays: [], practices: [] });
  const legacy = message();
  assert.equal((await call("coach-a", "", legacy)).status, 201, "text posts work without a release");
  assert.equal((await call("coach-a-other", "", { ...message(), expectedActor: "coach-a-other" })).status, 403, "managed workspace edit alone cannot publish");
  assert.equal((await call("player-a", "", { ...message(), expectedActor: "player-a" })).status, 403);
  assert.equal((await call("coach-a", "", message({ expectedActor: "another-user" }))).body.code, "stream_account_changed");
  assert.equal((await call("player-a", "?catalog=1")).status, 403);
  const firstRelease = await release("team-a", "first", [buck, verts, screen, privatePlay], [walk, { ...walk, id: "hidden-script", playerVisible: false }]);
  assert.equal(firstRelease.committed, true);
  await release("team-b", "other", [buck], [walk]);
  const revision = firstRelease.playerRelease.revision;
  const filteredCatalog = await call("coach-a", "?catalog=1&q=gun");
  assert.deepEqual(filteredCatalog.body.plays, [{ id: buck.mediaId, label: "Gun Buck Sweep", type: "Run", diagramVersion: "diagram-v1" }]);
  const catalog = await call("coach-a", "?catalog=1");
  assert.deepEqual(catalog.body.plays.map(({ id }) => id), [buck.mediaId, verts.mediaId, screen.mediaId]);
  assert.deepEqual(catalog.body.practices, [{ id: walk.id, label: walk.name, date: walk.date, playCount: 2 }]);

  const body = "  📋 Review @Gun Buck Sweep and @Friday Walkthrough.  ";
  const start = body.indexOf("@Gun");
  const practiceStart = body.indexOf("@Friday");
  const post = message({ body, releaseRevision: revision, playIds: [verts.mediaId, buck.mediaId, verts.mediaId], mentions: [
    { kind: "play", id: buck.mediaId, start, end: start + "@Gun Buck Sweep".length },
    { kind: "practice", id: walk.id, start: practiceStart, end: practiceStart + `@${walk.name}`.length },
  ] });
  const created = await call("coach-a", "", post);
  assert.equal(created.status, 201);
  assert.equal(created.body.post.body, body, "stored text preserves authored offsets, whitespace, and emoji");
  assert.deepEqual(created.body.post.plays.map(({ id, available }) => [id, available]), [[verts.mediaId, true], [buck.mediaId, true]]);
  assert.deepEqual(created.body.post.mentions.map(({ id, available }) => [id, available]), [[buck.mediaId, true], [walk.id, true]]);
  assert.equal(created.body.post.authorName, "Coach A");
  assert.equal((await call("coach-a", "", post)).body.post.id, post.id);
  assert.equal((await call("coach-a", "", { ...post, playIds: [buck.mediaId, verts.mediaId] })).body.code, "stream_id_conflict");
  assert.equal((await call("coach-a", "", { ...post, body: `${body}changed` })).body.code, "stream_id_conflict");
  assert.equal((await call("coach-a", "", { ...post, id: crypto.randomUUID(), body: body.replace("@Gun", "@AAA") })).body.code, "stream_invalid_reference");
  assert.equal((await call("coach-a", "", message({ playIds: [privatePlay.mediaId], releaseRevision: revision }))).body.code, "stream_invalid_reference");
  assert.equal((await call("coach-a", "", message({ body: "", playIds: [buck.mediaId], releaseRevision: revision }))).status, 201);

  const detail = `?post=${post.id}`;
  assert.equal((await call("player-b", detail)).status, 404);
  assert.equal((await call("player-a", detail)).body.post.id, post.id);
  assert.equal((await call("player-a", detail, null, {
    "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-a",
  })).body.post.id, post.id);
  for (const headers of [
    { "X-BC-Expected-Actor": "player-a" },
    { "X-BC-Expected-Team": "team-a" },
    { "X-BC-Expected-Actor": "player-b", "X-BC-Expected-Team": "team-a" },
    { "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-b" },
  ]) {
    const blocked = await call("player-a", detail, null, headers);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, "stream_account_changed");
    assert.equal(blocked.body.post, undefined);
  }
  const playLink = (id) => `${detail}&presentation=1&play=${encodeURIComponent(id)}`;
  const groupLink = `${detail}&presentation=1`;
  assert.deepEqual((await call("player-a", groupLink)).body, { ok: true, title: "Bulletin Board plays", plays: [verts, buck], startIndex: 0 });
  const playView = await call("player-a", playLink(buck.mediaId));
  assert.deepEqual(playView.body, { ok: true, title: "Gun Buck Sweep", plays: [verts, buck], startIndex: 1 });
  assert.equal((await call("player-a", playLink(screen.mediaId))).status, 404, "released but unlinked plays cannot be opened through another post");
  const practiceView = await call("player-a", `${detail}&presentation=1&practice=${walk.id}`);
  assert.deepEqual(practiceView.body, { ok: true, title: walk.name, plays: [{ ...buck, personnel: "11" }, verts], startIndex: 0 });
  assert.equal((await call("player-a", `${playLink(buck.mediaId)}&practice=${walk.id}`)).status, 404);
  assert.match(practiceView.headers.get("Cache-Control"), /no-store/);

  const nextRelease = await release("team-a", "unpublished", [buck, screen], [], firstRelease);
  const replay = await call("coach-a", "", post);
  assert.equal(replay.body.post.id, post.id, "same post replay survives a later release change");
  assert.deepEqual(replay.body.post.plays.map(({ available }) => available), [false, true]);
  assert.equal(replay.body.post.mentions[1].available, false);
  assert.deepEqual((await call("player-a", groupLink)).body, { ok: true, title: "Bulletin Board plays", plays: [buck], startIndex: 0 });
  assert.equal((await call("player-a", playLink(verts.mediaId))).status, 404);
  assert.equal((await call("coach-a", "", { ...post, id: crypto.randomUUID() })).body.code, "stream_release_changed");

  const racing = message({ playIds: [buck.mediaId], releaseRevision: nextRelease.playerRelease.revision });
  beforeInsert(() => release("team-a", "racing", [screen], [], nextRelease));
  assert.equal((await call("coach-a", "", racing)).body.code, "stream_release_changed");
  assert.equal(sqlite.prepare("SELECT 1 FROM team_stream_posts WHERE id = ?").get(racing.id), undefined);

  const seasonRace = message();
  beforeInsert(() => sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')"));
  assert.equal((await call("coach-a", "", seasonRace)).body.code, "stream_season_changed");
  assert.equal(sqlite.prepare("SELECT 1 FROM team_stream_posts WHERE id = ?").get(seasonRace.id), undefined);
  assert.equal((await call("player-a", detail)).status, 404);
  assert.deepEqual((await call("player-a")).body.posts, []);
  assert.equal((await call("coach-a", "", legacy)).body.code, "stream_season_changed");
  const current = message({ seasonId: "new-season" });
  assert.equal((await call("coach-a", "", current)).status, 201);
  const currentPointers = sqlite.prepare("SELECT workspace_revision, player_release_revision FROM team_workspace_current WHERE team_id = 'team-a'").get();
  sqlite.prepare(`UPDATE team_seasons SET archived_at = 1, workspace_revision = ?, player_release_revision = ?
    WHERE team_id = 'team-a' AND season_id = 'new-season'`).run(currentPointers.workspace_revision, currentPointers.player_release_revision);
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'later-season', 'Later season')");
  assert.equal((await call("player-a", `?post=${current.id}`)).status, 404);
  assert.equal((await call("coach-a", `?post=${current.id}`)).status, 404);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM notifications").get().count, 0, "first slice has no alert fan-out");
});

test("Bulletin Board pagination keeps its order on tied timestamps", async (t) => {
  const { call, sqlite } = await fixture(t);
  const add = sqlite.prepare(`INSERT INTO team_stream_posts
    (team_id, season_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at)
    VALUES ('team-a', NULL, ?, 'account:coach-a', 'Coach A', 'Team post', '[]', '[]', 100)`);
  const ids = Array.from({ length: 25 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  ids.forEach((id) => add.run(id));
  const first = await call("player-a");
  const second = await call("player-a", `?before=${encodeURIComponent(first.body.nextCursor)}`);
  assert.equal(first.body.posts.length, 20);
  assert.equal(second.body.nextCursor, null);
  assert.deepEqual([...first.body.posts, ...second.body.posts].map(({ id }) => id), ids.reverse());
  assert.equal((await call("player-a", "?before=bad")).status, 400);
});

test("Bulletin Board feedback is scoped, replay safe, and only publishes team-approved messages", async (t) => {
  const { call, release, sqlite } = await fixture(t);
  const published = await release("team-a", "released", [buck, verts], []);
  const post = message({ playIds: [buck.mediaId], releaseRevision: published.playerRelease.revision, notifyTeam: true });
  assert.equal((await call("coach-a", "", post)).status, 201);
  assert.equal((await call("coach-a", "", { ...post, notifyTeam: false })).body.code, "stream_id_conflict");
  const base = `?post=${post.id}`;
  const thread = `${base}&thread=1`;

  function feedback(user, mutation, scope = {}) {
    const expectedTeamId = user === "player-b" ? "team-b" : "team-a";
    return call(user, "", { expectedActor: user, expectedTeamId, seasonId: null, postId: post.id, ...mutation, ...scope });
  }

  const like = { action: "react", liked: true };
  assert.equal((await feedback("player-b", like)).status, 404);
  assert.equal((await feedback("player-a", like, { expectedActor: "player-a-other" })).body.code, "stream_account_changed");
  assert.deepEqual((await feedback("player-a", like)).body.feedback, { liked: true, likeCount: 1, questionCount: 0 });
  assert.deepEqual((await feedback("player-a", like)).body.feedback, { liked: true, likeCount: 1, questionCount: 0 });
  assert.deepEqual((await call("player-a-other", base)).body.post.feedback, { liked: false, likeCount: 1, questionCount: 0 });
  assert.deepEqual((await feedback("player-a", { ...like, liked: false })).body.feedback, { liked: false, likeCount: 0, questionCount: 0 });

  const question = { action: "question", id: crypto.randomUUID(), body: "Who blocks the linebacker? 🏈", playId: buck.mediaId };
  assert.equal((await feedback("coach-a", question)).status, 403);
  assert.equal((await feedback("player-a", { ...question, playId: verts.mediaId })).body.code, "stream_invalid_reference");
  const ask = await feedback("player-a", question);
  assert.equal(ask.status, 200);
  assert.deepEqual(ask.body.feedback, { liked: false, likeCount: 0, questionCount: 1 });
  assert.deepEqual(ask.body.message, {
    id: question.id, postId: post.id, parentId: null, kind: "question", body: question.body,
    authorName: "Player A", authorRole: "player", createdAt: ask.body.message.createdAt,
    moderationStatus: "approved", isMine: true, playId: buck.mediaId, playLabel: "Gun Buck Sweep", hasAnswers: false,
  });
  assert.deepEqual((await feedback("player-a", question)).body.message, ask.body.message);
  assert.equal((await feedback("player-a", { ...question, body: "A changed question" })).body.code, "stream_id_conflict");
  assert.equal((await feedback("player-a-other", question)).body.code, "stream_id_conflict");

  const answer = { action: "answer", id: crypto.randomUUID(), body: "The guard pulls and blocks him.", parentId: question.id };
  assert.equal((await feedback("player-a", answer)).status, 403);
  assert.equal((await feedback("coach-a-other", answer)).status, 403);
  assert.equal((await feedback("coach-a", { ...answer, parentId: crypto.randomUUID() })).status, 404);
  assert.equal((await feedback("coach-a-default", answer)).status, 200, "coaches without a grant row retain default discussion access");
  const exact = await call("player-a", `${thread}&message=${answer.id}`);
  assert.equal(exact.status, 200);
  assert.equal(exact.body.thread.messages.find(({ id }) => id === answer.id).parentId, question.id);
  assert.equal(exact.body.thread.messages.find(({ id }) => id === question.id).hasAnswers, true);
  assert.deepEqual([exact.body.thread.canAsk, exact.body.thread.canReply, exact.body.thread.canModerate], [true, false, false]);
  const coach = (await call("coach-a", thread)).body.thread;
  assert.deepEqual([coach.canAsk, coach.canReply, coach.canModerate], [false, true, true]);

  sqlite.exec(`INSERT INTO moderation_custom_terms (id, team_id, term_normalized, term_display, type, category, severity)
    VALUES ('blocked-fixture', 'team-a', 'benchsignal', 'benchsignal', 'blocked', 'profanity', 3)`);
  const held = { ...question, id: crypto.randomUUID(), body: "What is a benchsignal?" };
  const pending = await feedback("player-a", held);
  assert.equal(pending.status, 200);
  assert.equal(pending.body.message.moderationStatus, "pending_review");
  assert.equal(pending.body.moderation.outcome, "review");
  assert.equal(pending.body.feedback.questionCount, 1);
  assert.equal((await call("player-a", `${thread}&message=${held.id}`)).status, 200);
  assert.equal((await call("player-a-other", `${thread}&message=${held.id}`)).status, 404);
  assert.equal((await call("coach-a-other", `${thread}&message=${held.id}`)).status, 404);
  assert.equal((await call("coach-a", `${thread}&message=${held.id}`)).status, 200);
  const queue = (user, query = "") => call(user, query, null, {}, "moderation/queue");
  assert.equal((await queue("player-a")).status, 403);
  assert.equal((await queue("coach-a-other")).status, 403);
  assert.equal((await queue("coach-a-default")).status, 403, "default discussion access does not include moderation");
  const awaiting = await queue("coach-a");
  assert.equal(awaiting.body.count, 1);
  assert.deepEqual(awaiting.body.posts.map(({ bulletinPostId, bulletinMessageId }) => [bulletinPostId, bulletinMessageId]), [[post.id, held.id]]);
  assert.equal((await feedback("coach-a", { ...answer, id: crypto.randomUUID(), parentId: held.id })).status, 404);
  const approve = { action: "moderate", id: held.id, decision: "approve" };
  assert.equal((await feedback("coach-a-other", approve)).status, 403);
  assert.equal((await feedback("coach-a", approve)).body.message.moderationStatus, "approved");
  assert.equal((await feedback("coach-a", approve)).body.feedback.questionCount, 2);
  assert.equal((await queue("coach-a", "?summary=1")).body.count, 0);
  assert.equal((await feedback("coach-a", { ...approve, decision: "reject" })).body.code, "stream_moderation_changed");
  assert.equal((await call("player-a-other", `${thread}&message=${held.id}`)).status, 200);

  const rejected = { ...held, id: crypto.randomUUID() };
  assert.equal((await feedback("player-a", rejected)).status, 200);
  assert.equal((await feedback("coach-a", { ...approve, id: rejected.id, decision: "reject" })).body.message.moderationStatus, "rejected");
  assert.equal((await feedback("player-a", rejected)).body.message.moderationStatus, "rejected");
  assert.equal((await call("player-a-other", `${thread}&message=${rejected.id}`)).status, 404);

  assert.deepEqual(sqlite.prepare("SELECT event_type FROM team_stream_notification_events ORDER BY rowid").all().map(({ event_type }) => event_type), [
    "post", "question", "answer", "question",
  ]);
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await call("player-a", thread)).status, 404);
  assert.equal((await feedback("player-a", like)).body.code, "stream_season_changed");
});

test("Bulletin Board exact feedback keeps the parent on bounded thread pages", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  const root = crypto.randomUUID();
  const olderReply = crypto.randomUUID();
  const newerReply = crypto.randomUUID();
  const add = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, ?, ?, ?, 'Author', ?, 'Message', ?, ?, 'approved')`);
  add.run(post.id, root, null, "question", "player-a", "player", 100, 100);
  add.run(post.id, olderReply, root, "answer", "coach-a", "coach", 101, 101);
  for (let index = 102; index < 129; index += 1) {
    add.run(post.id, crypto.randomUUID(), null, "question", "player-a", "player", index, index);
  }
  add.run(post.id, newerReply, root, "answer", "coach-a", "coach", 130, 130);
  const path = `?post=${post.id}&thread=1`;
  const first = (await call("player-a", path)).body.thread;
  assert.ok(first.nextCursor);
  assert.equal(first.messages.length, 26);
  assert.ok(first.messages.some(({ id }) => id === root));
  assert.ok(first.messages.some(({ id }) => id === newerReply));
  assert.ok(!first.messages.some(({ id }) => id === olderReply));
  const exact = (await call("player-a", `${path}&message=${olderReply}`)).body.thread;
  assert.equal(exact.messages.find(({ id }) => id === olderReply).parentId, root);
  assert.equal(exact.nextCursor, first.nextCursor);
  const second = (await call("player-a", `${path}&before=${encodeURIComponent(first.nextCursor)}`)).body.thread;
  assert.equal(second.nextCursor, null);
  assert.ok(second.messages.some(({ id }) => id === olderReply));
  assert.equal(new Set([...second.messages, ...first.messages].map(({ id }) => id)).size, 30);
});

test("the moderation queue pages across held play and Bulletin Board messages", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  sqlite.exec(`INSERT INTO play_threads (id, team_id, play_id) VALUES ('play-thread', 'team-a', 'play-a')`);
  const addPlay = sqlite.prepare(`INSERT INTO discussion_posts
    (id, thread_id, author_id, post_type, body, created_at, moderation_status)
    VALUES (?, 'play-thread', 'player-a', 'comment', 'Held play comment', 100, 'pending_review')`);
  const addBoard = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, 'question', 'player-a', 'Player A', 'player', 'Held question', ?, ?, 'pending_review')`);
  const overlap = "00000000-0000-4000-8000-000000000000";
  const legacyIds = [overlap, ...Array.from({ length: 24 }, () => crypto.randomUUID())].sort();
  legacyIds.forEach((id) => addPlay.run(id));
  addBoard.run(post.id, overlap, 100, 100);
  const older = crypto.randomUUID();
  addBoard.run(post.id, older, 99, 99);
  const queue = (query = "") => call("coach-a", query, null, {}, "moderation/queue");
  const first = (await queue()).body;
  assert.equal(first.count, 27);
  assert.equal(first.posts.length, 25);
  assert.equal(first.posts[0].bulletinMessageId, older);
  const second = (await queue(`?cursor=${encodeURIComponent(first.nextCursor)}`)).body;
  assert.equal(second.nextCursor, null);
  assert.equal(second.posts.length, 2);
  assert.deepEqual(new Set([...first.posts, ...second.posts].map(({ id }) => id)), new Set([...legacyIds, `bulletin:${older}`, `bulletin:${overlap}`]));
  const exact = (await queue(`?postId=${overlap}`)).body;
  assert.deepEqual(exact.posts.map(({ id }) => id), [overlap]);
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await queue("?summary=1")).body.count, 25);
});
