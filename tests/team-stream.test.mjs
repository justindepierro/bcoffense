import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { PLAYER_RELEASE_SCHEMA } from "../functions/_lib/player-release.js";
import { commitWorkspaceAndPlayerRelease } from "../functions/_lib/workspace-revisions.js";
import { onRequestGet, onRequestPost } from "../functions/api/team-stream.js";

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
      ('player-a', 'pa@example.test', 'Player A', 'player', 'team-a'),
      ('player-b', 'pb@example.test', 'Player B', 'player', 'team-b');
    INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES
      ('coach-a', 'team-a', '["feature:publish_team"]'),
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

  async function call(user, query = "", form = null, extraHeaders = {}) {
    const request = new Request(`https://bcoffense.test/api/team-stream${query}`, {
      method: form ? "POST" : "GET",
      headers: { Cookie: cookies.get(user), "Content-Type": "application/json", Accept: "application/json", ...extraHeaders },
      body: form ? JSON.stringify(form) : undefined,
    });
    const context = { request, env, data: {} };
    context.next = () => (form ? onRequestPost(context) : onRequestGet(context));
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
