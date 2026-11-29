import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { imageVersionedR2Key, sha256Hex } from "../functions/_lib/image-media.js";
import { onRequestGet } from "../functions/workspace/season-diagram.js";

const dir = new URL("../migrations/", import.meta.url);
const raw = new DatabaseSync(":memory:");
for (const name of (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  raw.exec(await readFile(new URL(name, dir), "utf8"));
}
raw.exec(`
  PRAGMA foreign_keys = ON;
  INSERT INTO teams(id, name) VALUES ('a', 'A'), ('b', 'B');
  UPDATE team_clip_legacy_write_controls SET state = 'draining';
  UPDATE team_clip_legacy_write_controls SET state = 'frozen';
  INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('a', 'ea', 'ready'), ('b', 'eb', 'ready');
`);
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const checksum = await sha256Hex(png);
const objects = new Map();
let gets = 0;
const bucket = {
  async get(key) {
    gets += 1;
    const bytes = objects.get(key);
    if (!bytes) return null;
    return { body: {}, size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer };
  },
};
for (const team of ["a", "b"]) {
  raw.prepare(`INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES (?, 'old-w', 'w1', 'h', 1), (?, 'new-w', 'w2', 'h', 1)`).run(team, team);
  raw.prepare(`INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES (?, 'old-r', 'r1', 'h', 1), (?, 'new-r', 'r2', 'h', 1)`).run(team, team);
  raw.prepare(`INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES (?, 'old-w', 'old-r'), (?, 'new-w', 'new-r')`).run(team, team);
  raw.prepare(`INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
    VALUES (?, 'old-w', 'old-r')`).run(team);
  const key = imageVersionedR2Key(team, "play", "v1");
  objects.set(key, png);
  raw.prepare(`INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by)
    VALUES (?, 'play', 'diagram', 'v1', ?, ?, 'image/png', ?, 'date', 'coach')`)
    .run(team, key, png.byteLength, checksum);
  raw.prepare(`INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by)
    VALUES (?, 'unsafe', 'diagram', 'v1', 'other-team-or-legacy-key', 9, 'image/png', ?, 'date', 'coach')`)
    .run(team, checksum);
  raw.prepare(`INSERT INTO team_season_transitions(team_id, transition_id, previous_season_id, previous_season_name,
    next_season_id, next_season_name, previous_workspace_revision, previous_release_revision,
    next_workspace_revision, next_release_revision, transitioned_at)
    VALUES (?, 'transition', 'past', 'Past', 'current', 'Current', 'old-w', 'old-r', 'new-w', 'new-r', 100)`)
    .run(team);
}
raw.exec(`INSERT INTO team_seasons(team_id, season_id, name, archived_at, workspace_revision, player_release_revision)
  VALUES ('a', 'no-snapshot', 'No snapshot', 99, 'old-w', 'old-r')`);
const db = {
  prepare(sql) {
    return { bind(...values) { return { async first() { return raw.prepare(sql).get(...values) || null; } }; } };
  },
};
const env = { DB: db, CLIPS: bucket, AUTH_SESSION_SECRET: "season-diagram-archive-test-secret", AUTH_PRIMARY_TEAM_ID: "a" };
const admin = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
const coach = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
const player = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
function request(query, { cookie = admin, team = "a", headers = {}, bindings = env } = {}) {
  return onRequestGet({
    env: { ...bindings, AUTH_PRIMARY_TEAM_ID: team },
    request: new Request(`https://bcoffense.test/workspace/season-diagram${query}`, {
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers },
    }),
  });
}
const path = "?seasonId=past&mediaId=play";
const before = gets;
assert.equal((await request(path, { cookie: "" })).status, 401);
assert.equal((await request(path, { cookie: player })).status, 403);
assert.equal((await request(path, { headers: { "X-BC-Expected-Team": "b" } })).status, 409);
assert.equal(gets, before, "unauthorized requests do not read R2");
for (const query of [
  "", "?seasonId=past", "?seasonId=past&mediaId=", "?seasonId=past&seasonId=past&mediaId=play",
  "?seasonId=past&mediaId=play&mediaId=play", "?seasonId=%20past&mediaId=play",
]) assert.equal((await request(query)).status, 400);
assert.equal((await request("?seasonId=current&mediaId=play")).status, 404);
assert.equal((await request("?seasonId=missing&mediaId=play")).status, 404);
assert.equal((await request("?seasonId=no-snapshot&mediaId=play")).status, 409);
assert.equal((await request("?seasonId=past&mediaId=missing")).status, 404);
const beforeUnsafe = gets;
assert.equal((await request("?seasonId=past&mediaId=unsafe")).status, 422);
assert.equal(gets, beforeUnsafe, "an untrusted key is never read from R2");

for (const [team, cookie] of [["a", admin], ["a", coach], ["b", admin]]) {
  const response = await request(path, { team, cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-BC-Archive-Ownership"), "unverified");
  assert.equal(response.headers.get("X-BC-Archive-Version"), "v1");
  assert.equal(response.headers.get("X-BC-Archive-SHA256"), checksum);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), png);
}
objects.delete(imageVersionedR2Key("b", "play", "v1"));
assert.equal((await request(path, { team: "b" })).status, 502, "another team's object is not used as a fallback");
assert.equal((await request(path)).status, 200, "another team's missing object does not affect this team");
const key = imageVersionedR2Key("a", "play", "v1");
objects.set(key, Uint8Array.from([...png.slice(0, -1), 2]));
assert.equal((await request(path)).status, 502, "same-size changed bytes fail the checksum");
objects.set(key, Uint8Array.from([0, ...png.slice(1)]));
assert.equal((await request(path)).status, 502, "invalid image content is rejected");
objects.set(key, png.slice(0, -1));
assert.equal((await request(path)).status, 502, "wrong object size is rejected");
objects.delete(key);
assert.equal((await request(path)).status, 502, "missing objects surface a recovery error");
assert.equal((await request(path, { bindings: { ...env, DB: null } })).status, 503);
assert.deepEqual(raw.prepare("PRAGMA foreign_key_check").all(), []);
raw.close();
console.log("season diagram archive: scoped read-only snapshots and byte integrity verified");
