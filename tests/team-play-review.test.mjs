import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { PLAYER_RELEASE_SCHEMA } from "../functions/_lib/player-release.js";
import { commitWorkspaceAndPlayerRelease } from "../functions/_lib/workspace-revisions.js";
import { onRequestGet as boardRead, onRequestPost as boardWrite } from "../functions/api/team-stream.js";
import { onRequestGet as reviewRead, onRequestPost as reviewWrite } from "../functions/api/team-play-review.js";

const migrationDir = new URL("../migrations/", import.meta.url);
const boardPath = "/api/team-stream";
const reviewPath = "/api/team-play-review";
const dueDate = "2026-12-19";
const playA = { mediaId: "play:buck", formation: "Trips", play: "Buck Sweep", type: "Run" };
const playB = { mediaId: "play:verts", formation: "Doubles", play: "Verts", type: "Pass" };
const playC = { mediaId: "play:screen", formation: "Trips", play: "Screen", type: "Pass" };
const practice = { id: "friday-walkthrough", name: "Friday Walkthrough", date: "2026-12-18", playerVisible: true };

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(name, migrationDir), "utf8"));
  }
  sqlite.exec(`INSERT INTO teams(id,name) VALUES ('team-a','A'),('team-b','B');
    INSERT INTO users(id,email,display_name,role,team_id,status) VALUES
      ('coach','coach@example.test','Coach','coach','team-a','active'),
      ('limited','limited@example.test','Limited coach','coach','team-a','active'),
      ('admin','admin@example.test','Team admin','admin','team-a','active'),
      ('opponent','opponent@example.test','Other team coach','admin','team-b','active'),
      ('alice','alice@example.test','Alice','player','team-a','active'),
      ('bob','bob@example.test','Bob','player','team-a','active'),
      ('inactive','inactive@example.test','Former player','player','team-a','graduated'),
      ('outsider','outsider@example.test','Other team player','player','team-b','active');
    INSERT INTO staff_access(user_id,team_id,permissions_json) VALUES
      ('coach','team-a','["feature:publish_team"]'), ('limited','team-a','[]');`);

  const objects = new Map();
  let writeHook;
  async function checkWrite(sql) {
    if (!writeHook || !/^INSERT INTO team_stream_play_review_completions\b/i.test(sql.trim())) return;
    const callback = writeHook;
    writeHook = null;
    await callback();
  }
  const env = {
    AUTH_SESSION_SECRET: "play-review-route-test-only",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql, args,
          async first() {
            await checkWrite(sql);
            return sqlite.prepare(sql).get(...args) ?? null;
          },
          all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
          async run() {
            await checkWrite(sql);
            return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
          },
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
        objects.set(key, { size: bytes.length, customMetadata: options.customMetadata, text: async () => new TextDecoder().decode(bytes) });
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

  async function request(actor, path, body = null, extraHeaders = {}) {
    const req = new Request(`https://bcoffense.test${path}`, {
      method: body ? "POST" : "GET",
      headers: { Cookie: cookies.get(actor) || "", Accept: "application/json", "Content-Type": "application/json",
        "X-BC-Expected-Actor": actor || "", "X-BC-Expected-Team": teamOf(actor), ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined,
    });
    const context = { env, request: req, data: {} };
    const review = path.startsWith(reviewPath);
    context.next = () => body ? (review ? reviewWrite : boardWrite)(context) : (review ? reviewRead : boardRead)(context);
    const response = await middleware(context);
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  let currentRelease;
  async function release({ plays = [playA, playB, playC], practices = [] } = {}) {
    currentRelease = await commitWorkspaceAndPlayerRelease(env, env.CLIPS, {
      teamId: "team-a", expectedWorkspaceRevision: currentRelease?.workspace.revision || "",
      workspacePayload: JSON.stringify({ fixtureVersion: crypto.randomUUID() }),
      playerReleasePayload: JSON.stringify({
        schema: PLAYER_RELEASE_SCHEMA, release: { teamId: "team-a", revision: "e".repeat(64) },
        playbook: plays, scripts: practices, media: { diagramMediaIds: plays.map(({ mediaId }) => mediaId), diagrams: [], clipSigs: [] },
      }),
    });
    return currentRelease.playerRelease.revision;
  }
  const form = (overrides = {}) => ({ ...scope("coach"), id: crypto.randomUUID(), releaseRevision: currentRelease?.playerRelease.revision,
    body: "Review for Friday.", playIds: [playA.mediaId, playB.mediaId], mentions: [], playReview: { dueDate }, ...overrides });
  const edit = (post, overrides = {}) => request("coach", boardPath, form({ action: "edit", id: post.id,
    editId: crypto.randomUUID(), expectedRevision: post.revision, playIds: post.plays.map(({ id }) => id),
    body: post.body, playReview: undefined, ...overrides }));
  const card = (actor, post) => request(actor, `${boardPath}?post=${post.id}`);
  const roster = (actor, post, headers) => request(actor, `${reviewPath}?post=${post.id}`, null, headers);
  const complete = (actor, post, playId, overrides = {}) => request(actor, reviewPath,
    { ...scope(actor), postId: post.id, version: post.playReview.version, playId, ...overrides });
  const study = (actor, post, playId) => request(actor, `${boardPath}?post=${post.id}&presentation=1&review=1${playId ? `&play=${encodeURIComponent(playId)}` : ""}`);
  return { sqlite, request, form, release, edit, card, roster, complete, study,
    beforeCompletion(callback) { writeHook = callback; } };
}

test("play reviews expose an ordered, private checklist and idempotent item progress", async (t) => {
  const { sqlite, request, form, release, card, roster, complete, study } = await fixture(t);
  await release();
  const ordinary = await request("coach", boardPath, form({ playReview: undefined }));
  assert.equal(ordinary.status, 201, JSON.stringify(ordinary.data));
  assert.equal(ordinary.data.post.playReview, undefined);
  assert.equal((await roster("coach", ordinary.data.post)).status, 404);

  const original = form({ playIds: [playB.mediaId, playA.mediaId] });
  const created = await request("coach", boardPath, original);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const post = created.data.post;
  assert.equal(post.playReview.dueDate, dueDate);
  assert.equal(post.playReview.version, 0);
  assert.deepEqual(post.playReview.items.map(({ id }) => id), [playB.mediaId, playA.mediaId]);
  assert.equal(post.playReview.completedPlayIds, undefined);
  assert.deepEqual((await request("coach", boardPath, original)).data.post, post, "replaying the assignment publish returns the same post");
  assert.equal((await request("coach", boardPath, { ...original, playReview: { dueDate: "2026-12-20" } })).data.code, "stream_id_conflict");
  assert.equal((await request("coach", boardPath, form({ playReview: { dueDate: "2026-02-30" } }))).status, 422);
  assert.equal((await request("coach", boardPath, form({ playIds: [] }))).status, 422);

  assert.equal((await roster(null, post)).status, 401);
  assert.equal((await roster("alice", post)).status, 403);
  assert.equal((await roster("limited", post)).status, 403);
  assert.equal((await roster("opponent", post)).status, 404);
  assert.equal((await roster("coach", post, { "X-BC-Expected-Team": "team-b" })).data.code, "stream_account_changed");
  assert.equal((await complete("coach", post, playB.mediaId)).status, 403);
  assert.equal((await complete("outsider", post, playB.mediaId)).status, 404);
  assert.equal((await complete("alice", post, playB.mediaId, { expectedActor: "bob" })).data.code, "stream_account_changed");
  const unauthorizedItem = await complete("alice", post, playC.mediaId);
  assert.ok(unauthorizedItem.status >= 400, JSON.stringify(unauthorizedItem.data));
  assert.deepEqual((await card("alice", post)).data.post.playReview.completedPlayIds, []);

  const attempts = await Promise.all([complete("alice", post, playB.mediaId), complete("alice", post, playB.mediaId)]);
  for (const result of attempts) {
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(result.data, { ok: true, postId: post.id, seasonId: null, version: 0, playId: playB.mediaId });
    assert.match(result.headers.get("Cache-Control"), /no-store/);
  }
  assert.deepEqual((await card("alice", post)).data.post.playReview.completedPlayIds, [playB.mediaId]);
  assert.deepEqual((await card("bob", post)).data.post.playReview.completedPlayIds, []);
  assert.equal((await card("admin", post)).data.post.playReview.completedPlayIds, undefined);
  const feed = (await request("alice", boardPath)).data.posts.find(({ id }) => id === post.id);
  assert.deepEqual(feed.playReview.completedPlayIds, [playB.mediaId]);
  assert.equal(feed.playReview.players, undefined);
  const staff = await roster("coach", post);
  assert.match(staff.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(staff.data, { ok: true, postId: post.id, seasonId: null, version: 0, itemCount: 2, players: [
    { id: "alice", label: "Alice", completedCount: 1 }, { id: "bob", label: "Bob", completedCount: 0 },
  ] });
  assert.deepEqual((await roster("admin", post)).data, staff.data);
  const presenter = await study("alice", post, playA.mediaId);
  assert.equal(presenter.status, 200, JSON.stringify(presenter.data));
  assert.deepEqual(presenter.data.plays.map(({ mediaId }) => mediaId), [playB.mediaId, playA.mediaId]);
  assert.equal(presenter.data.startIndex, 1);
  assert.equal((await study("alice", post, playC.mediaId)).status, 404);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM team_stream_notification_events").get().count, 0);
});

test("play review edits preserve progress for the same plays and fence stale assignment writes", async (t) => {
  const { sqlite, request, form, release, edit, card, roster, complete, beforeCompletion } = await fixture(t);
  await release();
  const create = form();
  const post = (await request("coach", boardPath, create)).data.post;
  assert.equal((await complete("alice", post, playA.mediaId)).status, 200);
  const corrected = await edit(post, { body: "Study the first two before Saturday.", playReview: { dueDate: "2026-12-20" } });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
  const revised = corrected.data.post;
  assert.equal(revised.playReview.version, post.playReview.version);
  assert.equal(revised.playReview.dueDate, "2026-12-20");
  assert.deepEqual((await request("coach", boardPath, create)).data.post, revised,
    "replaying the original publish keeps the latest assignment details");
  assert.deepEqual((await card("alice", revised)).data.post.playReview.completedPlayIds, [playA.mediaId]);

  const reordered = (await edit(revised, { playIds: [playB.mediaId, playA.mediaId] })).data.post;
  assert.equal(reordered.playReview.version, revised.playReview.version);
  assert.deepEqual(reordered.playReview.items.map(({ id }) => id), [playB.mediaId, playA.mediaId]);
  assert.deepEqual((await card("alice", reordered)).data.post.playReview.completedPlayIds, [playA.mediaId]);

  let editDuringSubmit;
  beforeCompletion(async () => { editDuringSubmit = await edit(reordered, { playIds: [playA.mediaId, playC.mediaId] }); });
  const stale = await complete("bob", reordered, playB.mediaId);
  assert.equal(editDuringSubmit.status, 200, JSON.stringify(editDuringSubmit.data));
  const reassigned = editDuringSubmit.data.post;
  assert.equal(stale.status, 409, JSON.stringify(stale.data));
  assert.equal(stale.data.code, "stream_review_changed");
  assert.notEqual(reassigned.playReview.version, revised.playReview.version);
  assert.deepEqual((await card("alice", reassigned)).data.post.playReview.completedPlayIds, []);
  assert.deepEqual(reassigned.playReview.items.map(({ id }) => id), [playA.mediaId, playC.mediaId]);
  assert.equal((await complete("alice", reassigned, playC.mediaId)).status, 200);

  const removed = (await edit(reassigned, { playReview: null })).data.post;
  assert.equal(removed.playReview, undefined);
  assert.equal((await roster("coach", removed)).status, 404);
  const reassignedAgain = (await edit(removed, { playReview: { dueDate } })).data.post;
  assert.deepEqual((await card("alice", reassignedAgain)).data.post.playReview.completedPlayIds, []);

  beforeCompletion(() => sqlite.exec("UPDATE users SET status = 'disabled' WHERE id = 'bob'"));
  assert.equal((await complete("bob", reassignedAgain, playA.mediaId)).status, 403);
  assert.deepEqual((await roster("coach", reassignedAgain)).data.players.map(({ id }) => id), ["alice"]);
  sqlite.exec("INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','next-season','Next season')");
  assert.equal((await complete("alice", reassignedAgain, playA.mediaId)).data.code, "stream_season_changed");
  assert.equal((await roster("coach", reassignedAgain)).status, 404);
});

test("published practice reviews freeze checklist order and respect later release withdrawal", async (t) => {
  const { request, form, release, card, roster, complete, study, beforeCompletion } = await fixture(t);
  await release({ practices: [{ ...practice, plays: [{ isSeparator: true }, playB, playA, { ...playB, personnel: "12" }] },
    { ...practice, id: "draft", playerVisible: false, plays: [playC] }] });
  const unavailable = await request("coach", boardPath, form({ body: "", playIds: [], playReview: { dueDate, practiceId: "draft" } }));
  assert.equal(unavailable.status, 422, JSON.stringify(unavailable.data));
  const created = await request("coach", boardPath, form({ body: "", playIds: [], playReview: { dueDate, practiceId: practice.id } }));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const post = created.data.post;
  assert.equal(post.playReview.practiceId, practice.id);
  assert.equal(post.playReview.practiceLabel, practice.name);
  assert.deepEqual(post.playReview.items.map(({ id }) => id), [playB.mediaId, playA.mediaId]);
  const initial = await study("alice", post);
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.deepEqual(initial.data.plays.map(({ mediaId }) => mediaId), [playB.mediaId, playA.mediaId]);
  assert.equal((await complete("alice", post, playB.mediaId)).status, 200);

  // Verts is still in the team playbook but was taken out of this practice.
  beforeCompletion(() => release({ practices: [{ ...practice, plays: [playC, playA] }] }));
  const releaseRace = await complete("bob", post, playB.mediaId);
  assert.equal(releaseRace.status, 409, JSON.stringify(releaseRace.data));
  assert.equal(releaseRace.data.code, "stream_release_changed");
  const afterRelease = (await card("alice", post)).data.post.playReview;
  assert.deepEqual(afterRelease.items.map(({ id, available }) => [id, available]), [[playB.mediaId, false], [playA.mediaId, true]]);
  assert.doesNotMatch(afterRelease.items[0].label, /Verts/);
  assert.equal(afterRelease.version, post.playReview.version);
  assert.equal((await complete("bob", post, playB.mediaId)).data.code, "stream_review_changed");
  assert.equal((await complete("bob", post, playC.mediaId)).data.code, "stream_invalid_reference");
  assert.deepEqual((await study("alice", post)).data.plays.map(({ mediaId }) => mediaId), [playA.mediaId]);
  assert.equal((await complete("alice", post, playA.mediaId)).status, 200);
  const staff = (await roster("coach", post)).data;
  assert.equal(staff.itemCount, 1);
  assert.equal(staff.players.find(({ id }) => id === "alice").completedCount, 1);

  await release();
  assert.ok((await card("alice", post)).data.post.playReview.items.every(({ available }) => !available));
  assert.equal((await study("alice", post)).status, 404);
  assert.equal((await complete("bob", post, playA.mediaId)).data.code, "stream_review_changed");
  assert.equal((await roster("coach", post)).data.itemCount, 0);
});
