import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import {
  canonicalClipR2Key, clipSha256Hex, idempotentClipId, idempotentClipObjectMetadata,
} from "../functions/_lib/clip-identity.js";
import { onRequestGet } from "../functions/workspace/season-clip.js";

const dir = new URL("../migrations/", import.meta.url);
const db = new DatabaseSync(":memory:");
for (const name of (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  db.exec(await readFile(new URL(name, dir), "utf8"));
}
db.exec(`
  PRAGMA foreign_keys = ON;
  INSERT INTO teams(id, name) VALUES ('a', 'A'), ('b', 'B');
  UPDATE team_clip_legacy_write_controls SET state = 'draining';
  UPDATE team_clip_legacy_write_controls SET state = 'frozen';
  INSERT INTO team_clip_catalogs VALUES ('a', 'ea', 'ready'), ('b', 'eb', 'ready');
`);
const sig = "play:one";
const bytes = new Uint8Array([1, 2, 3, 4]);
const objects = new Map();
let gets = 0;
const entries = {};
for (const team of ["a", "b"]) {
  const idempotencyKey = `archive-test-key-${team}123456`;
  const id = await idempotentClipId(team, sig, idempotencyKey);
  const entry = {
    id, idempotencyKey, checksum: await clipSha256Hex(bytes),
    size: bytes.length, contentType: "video/mp4", label: "Practice",
    r2key: canonicalClipR2Key(team, id),
  };
  entries[team] = entry;
  objects.set(entry.r2key, {
    size: bytes.length, data: bytes.slice(),
    customMetadata: idempotentClipObjectMetadata(entry, team, sig),
    httpMetadata: { contentType: entry.contentType },
  });
  const text = JSON.stringify([entry]);
  const hash = await clipSha256Hex(new TextEncoder().encode(text));
  db.prepare(`INSERT INTO team_clip_manifest_commits(
    team_id, sig, revision, catalog_epoch, manifest_json, checksum, committed_at
  ) VALUES (?, ?, 'v1', ?, ?, ?, 1)`).run(team, sig, `e${team}`, text, hash);
  db.prepare(`INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES (?, 'old-w', 'w1', 'h', 1), (?, 'new-w', 'w2', 'h', 1)`).run(team, team);
  db.prepare(`INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES (?, 'old-r', 'r1', 'h', 1), (?, 'new-r', 'r2', 'h', 1)`).run(team, team);
  db.prepare(`INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES (?, 'old-w', 'old-r'), (?, 'new-w', 'new-r')`).run(team, team);
  db.prepare(`INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
    VALUES (?, 'old-w', 'old-r')`).run(team);
  db.prepare(`INSERT INTO team_season_transitions(team_id, transition_id, previous_season_id, previous_season_name,
    next_season_id, next_season_name, previous_workspace_revision, previous_release_revision,
    next_workspace_revision, next_release_revision, transitioned_at)
    VALUES (?, 'transition', 'past', 'Past', 'current', 'Current', 'old-w', 'old-r', 'new-w', 'new-r', 100)`).run(team);
}
db.exec(`INSERT INTO team_seasons(team_id, season_id, name, archived_at, workspace_revision, player_release_revision)
  VALUES ('a', 'no-snapshot', 'No snapshot', 99, 'old-w', 'old-r')`);
const env = {
  DB: { prepare(sql) { return { bind(...args) { return { async first() { return db.prepare(sql).get(...args) || null; } }; } }; } },
  CLIPS: { async get(key) {
    gets += 1;
    const object = objects.get(key);
    return object ? { ...object, async arrayBuffer() { return object.data.slice().buffer; } } : null;
  } },
  AUTH_SESSION_SECRET: "season-clip-archive-test-secret",
  AUTH_PRIMARY_TEAM_ID: "a",
};
const admin = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
const coach = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
const player = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
function request(query, { team = "a", cookie = admin, headers = {} } = {}) {
  return onRequestGet({
    env: { ...env, AUTH_PRIMARY_TEAM_ID: team },
    request: new Request(`https://bcoffense.test/workspace/season-clip${query}`, {
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers },
    }),
  });
}
async function requestWithRow(row, query) {
  const fakeDb = { prepare() { return { bind() { return { async first() { return row; } }; } }; } };
  return onRequestGet({
    env: { ...env, DB: fakeDb },
    request: new Request(`https://bcoffense.test/workspace/season-clip${query}`, { headers: { Cookie: admin } }),
  });
}
async function manifestRow(items) {
  const manifest_json = JSON.stringify(items);
  return { captured_season: "past", manifest_json, checksum: await clipSha256Hex(new TextEncoder().encode(manifest_json)) };
}
const list = `?seasonId=past&sig=${encodeURIComponent(sig)}`;
const file = `${list}&id=${encodeURIComponent(entries.a.id)}`;
assert.equal((await request(file, { cookie: "" })).status, 401);
assert.equal((await request(file, { cookie: player })).status, 403);
assert.equal((await request(file, { headers: { "X-BC-Expected-Team": "b" } })).status, 409);
assert.equal((await request(file, { headers: { "X-BC-Expected-Actor": "other" } })).status, 409);
assert.equal(gets, 0);
assert.equal((await request(file, { cookie: coach, headers: {
  "X-BC-Expected-Actor": "coach", "X-BC-Require-Media-Edit": "1",
} })).status, 200);
gets = 0;
for (const invalid of ["", "?seasonId=past&sig=", `${list}&id=`, `${list}&sig=x`, `${list}&id=x&id=y`]) {
  assert.equal((await request(invalid)).status, 400);
}
assert.equal((await request("?seasonId=current&sig=x")).status, 404);
assert.equal((await request("?seasonId=no-snapshot&sig=x")).status, 409);
assert.equal((await request("?seasonId=past&sig=missing")).status, 404);
assert.equal((await request(`${list}&id=missing`)).status, 404);
const listed = await request(list, { cookie: coach });
assert.deepEqual(await listed.json(), { ok: true, ownershipVerified: false, clips: [{ id: entries.a.id, label: "Practice", receiptPresent: true }] });
assert.equal(gets, 0, "listing does not read media objects");
const result = await request(file, { cookie: coach });
assert.equal(result.status, 200);
assert.equal(result.headers.get("X-BC-Archive-Ownership"), "unverified");
assert.equal(result.headers.get("X-BC-Archive-Manifest-Revision"), "v1");
assert.equal(result.headers.get("X-BC-Archive-Clip-Checksum"), entries.a.checksum);
assert.match(result.headers.get("Cache-Control"), /no-store/);
assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
assert.equal((await request(file, { team: "b" })).status, 404, "another team's clip ID cannot be read");
const badChecksum = await manifestRow([entries.a]);
badChecksum.checksum = "0".repeat(64);
assert.equal((await requestWithRow(badChecksum, list)).status, 422);
assert.equal((await requestWithRow(await manifestRow([entries.a, entries.a]), list)).status, 422);
assert.equal((await requestWithRow(await manifestRow([{ ...entries.a, r2key: entries.b.r2key }]), file)).status, 422);
const noReceipt = await manifestRow([{ ...entries.a, idempotencyKey: undefined }]);
assert.equal((await requestWithRow(noReceipt, file)).status, 422);
assert.equal((await (await requestWithRow(noReceipt, list)).json()).clips[0].receiptPresent, false);
assert.equal((await requestWithRow({ captured_season: "past", manifest_json: "x".repeat(65537), checksum: "0".repeat(64) }, list)).status, 422);
const object = objects.get(entries.a.r2key);
object.data = new Uint8Array([4, 3, 2, 1]);
assert.equal((await request(file)).status, 502, "same-size corrupt bytes fail verification");
object.data = bytes.slice();
object.customMetadata.teamId = "b";
assert.equal((await request(file)).status, 502, "foreign receipt metadata is rejected");
objects.delete(entries.a.r2key);
assert.equal((await request(file)).status, 502);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
db.close();
console.log("season clip archive: scoped, read-only snapshot and receipt verification passed");
