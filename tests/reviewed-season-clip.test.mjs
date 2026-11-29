import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../functions/_lib/image-media.js";
import { canonicalClipR2Key, clipSha256Hex, idempotentClipId, idempotentClipObjectMetadata } from "../functions/_lib/clip-identity.js";
import { copyReviewedSeasonClip } from "../functions/_lib/reviewed-season-clip.js";
import { handleReviewedSeasonClipRequest, handleReviewedSeasonClipHeadRequest } from "../functions/_lib/reviewed-season-clip-request.js";
import { createSessionCookie } from "../functions/_lib/auth.js";

const dir = new URL("../migrations/", import.meta.url);
const db = new DatabaseSync(":memory:");
for (const name of (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  db.exec(await readFile(new URL(name, dir), "utf8"));
}
db.exec(`
  PRAGMA foreign_keys = ON;
  INSERT INTO teams(id, name) VALUES ('a', 'A');
  UPDATE team_clip_legacy_write_controls SET state = 'draining';
  UPDATE team_clip_legacy_write_controls SET state = 'frozen';
  INSERT INTO team_clip_catalogs VALUES ('a', 'epoch', 'ready');
  INSERT INTO users(id, email, display_name, role, team_id)
    VALUES ('managed', 'managed@example.invalid', 'Managed', 'coach', 'a');
  INSERT INTO staff_access(user_id, team_id, permissions_json) VALUES ('managed', 'a', '[]');
`);
const objects = new Map();
async function workspace(playbook) {
  const data = new TextEncoder().encode(JSON.stringify({ app: "BCOffense", playbook }));
  const revision = await sha256Hex(data);
  const key = `workspace-${revision}`;
  objects.set(key, { data });
  db.prepare("INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES ('a', ?, ?, ?, ?)")
    .run(revision, key, revision, data.byteLength);
  return revision;
}
const oldRevision = await workspace([{ id: "same", mediaId: "first" }, { id: "same", mediaId: "source" }]);
const newRevision = await workspace([{
  id: "target", mediaId: "target", seasonMediaIsolated: true,
  seasonImportOrigin: { seasonId: "past", workspaceRevision: oldRevision, sourceIndex: 1, sourceId: "same" },
}]);
const otherRevision = await workspace([]);
db.exec(`INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
  VALUES ('a', 'old-r', 'r1', 'h', 1), ('a', 'new-r', 'r2', 'h', 1)`);
for (const [revision, release] of [[oldRevision, "old-r"], [newRevision, "new-r"], [otherRevision, "new-r"], [otherRevision, "old-r"]]) {
  db.prepare("INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision) VALUES ('a', ?, ?)").run(revision, release);
}
db.prepare("INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision) VALUES ('a', ?, 'old-r')").run(oldRevision);
const bytes = new Uint8Array([1, 2, 3, 4]);
const sourceIdempotency = "source-key-123456";
const sourceId = await idempotentClipId("a", "source", sourceIdempotency);
const source = { id: sourceId, r2key: canonicalClipR2Key("a", sourceId), label: "Practice",
  contentType: "video/mp4", size: bytes.length, duration: 5, idempotencyKey: sourceIdempotency,
  checksum: await clipSha256Hex(bytes) };
objects.set(source.r2key, { data: bytes.slice(), customMetadata: idempotentClipObjectMetadata(source, "a", "source"), httpMetadata: { contentType: source.contentType } });
const sourceManifest = JSON.stringify([source]);
const sourceHash = await clipSha256Hex(new TextEncoder().encode(sourceManifest));
db.prepare(`INSERT INTO team_clip_manifest_commits(team_id, sig, revision, catalog_epoch, manifest_json, checksum, committed_at)
  VALUES ('a', 'source', 'source-v1', 'epoch', ?, ?, 1)`).run(sourceManifest, sourceHash);
db.prepare(`INSERT INTO team_season_transitions(team_id, transition_id, previous_season_id, previous_season_name,
  next_season_id, next_season_name, previous_workspace_revision, previous_release_revision,
  next_workspace_revision, next_release_revision, transitioned_at)
  VALUES ('a', 'transition', 'past', 'Past', 'current', 'Current', ?, 'old-r', ?, 'new-r', 100)`)
  .run(oldRevision, newRevision);

let beforeCommit;
let loseResponse = false;
let puts = 0;
const env = {
  AUTH_SESSION_SECRET: "reviewed-season-video-test-secret",
  AUTH_PRIMARY_TEAM_ID: "a",
  DB: { batch() {}, prepare(sql) { return { bind(...args) { return {
    async first() { return db.prepare(sql).get(...args) || null; },
    async run() {
      if (beforeCommit && sql.includes("INSERT INTO team_season_reviewed_clip_copies")) {
        const hook = beforeCommit; beforeCommit = null; await hook();
      }
      const result = db.prepare(sql).run(...args);
      if (loseResponse && sql.includes("INSERT INTO team_season_reviewed_clip_copies")) {
        loseResponse = false;
        throw new Error("response lost after commit");
      }
      return { success: true, meta: { changes: Number(result.changes) } };
    },
  }; } }; } },
  CLIPS: {
    async get(key) {
      const object = objects.get(key);
      return object ? { size: object.data.length, body: {}, ...object, async arrayBuffer() { return object.data.slice().buffer; } } : null;
    },
    async put(key, value, options) {
      assert.equal(options.onlyIf.get("If-None-Match"), "*");
      puts++;
      if (objects.has(key)) return null;
      objects.set(key, { data: new Uint8Array(value), customMetadata: options.customMetadata, httpMetadata: options.httpMetadata });
      return {};
    },
  },
};
const target = { teamId: "a", seasonId: "current", workspaceRevision: newRevision,
  mediaId: "target", catalogEpoch: "epoch", expectedManifestRevision: null };
const review = { confirmation: "attach-reviewed-video", seasonId: "past", workspaceRevision: oldRevision,
  sourceIndex: 1, sourceId: "same", sourceMediaId: "source", sourceClipId: sourceId,
  sourceManifestRevision: "source-v1", checksum: source.checksum,
  writeId: crypto.randomUUID(), reviewedAt: "2026-01-01T00:00:00.000Z" };
const copy = (t = target, r = review) => copyReviewedSeasonClip(env, t, r, "coach");
const current = () => db.prepare(`SELECT c.revision, m.manifest_json FROM team_clip_manifest_current c
  JOIN team_clip_manifest_commits m ON m.team_id=c.team_id AND m.sig=c.sig AND m.revision=c.revision
  WHERE c.team_id='a' AND c.sig='target'`).get();
for (const invalid of [
  { ...review, confirmation: "" }, { ...review, sourceIndex: 0 }, { ...review, sourceId: "wrong" },
  { ...review, sourceManifestRevision: "wrong" }, { ...review, checksum: "a".repeat(64) },
  { ...review, sourceClipId: "missing" },
]) await assert.rejects(() => copy(target, invalid));
assert.equal(puts, 0);
const original = objects.get(source.r2key);
original.data = new Uint8Array([4, 3, 2, 1]);
await assert.rejects(() => copy(), /integrity check/);
original.data = bytes.slice();
const archivedObject = objects.get(`workspace-${oldRevision}`);
const archivedData = archivedObject.data;
archivedObject.data = new Uint8Array(archivedData.length);
await assert.rejects(() => copy(), /archived workspace failed its integrity check/);
archivedObject.data = archivedData;
assert.equal(current(), undefined);

db.exec(`CREATE TRIGGER reject_test_clip BEFORE INSERT ON team_clip_manifest_commits
  BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
await assert.rejects(() => copy(), /test rollback/);
assert.equal(current(), undefined);
assert.equal(db.prepare("SELECT count(*) AS n FROM team_season_reviewed_clip_copies").get().n, 0);
db.exec("DROP TRIGGER reject_test_clip");
const candidateId = await idempotentClipId("a", "target", `reviewed-${review.writeId.replaceAll("-", "")}`);
const candidate = objects.get(canonicalClipR2Key("a", candidateId));
candidate.data = new Uint8Array([4, 3, 2, 1]);
await assert.rejects(() => copy(), /copied video could not be verified/);
candidate.data = bytes.slice();
beforeCommit = () => db.prepare(`INSERT INTO team_season_workspace_writes(team_id, write_id, expected_season_id,
  previous_workspace_revision, previous_release_revision, next_workspace_revision, next_release_revision, written_at)
  VALUES ('a', ?, 'current', ?, 'new-r', ?, 'new-r', 1)`).run(crypto.randomUUID(), newRevision, otherRevision);
await assert.rejects(() => copy(), /target changed/);
assert.equal(current(), undefined);
db.prepare(`INSERT INTO team_season_workspace_writes(team_id, write_id, expected_season_id,
  previous_workspace_revision, previous_release_revision, next_workspace_revision, next_release_revision, written_at)
  VALUES ('a', ?, 'current', ?, 'new-r', ?, 'new-r', 1)`).run(crypto.randomUUID(), otherRevision, newRevision);
beforeCommit = () => db.prepare("UPDATE team_seasons SET workspace_revision = ? WHERE team_id = 'a' AND season_id = 'past'").run(otherRevision);
await assert.rejects(() => copy(), /Archived video review changed/);
db.prepare("UPDATE team_seasons SET workspace_revision = ? WHERE team_id = 'a' AND season_id = 'past'").run(oldRevision);
assert.equal(current(), undefined);
loseResponse = true;
const committed = await copy();
assert.equal(committed.committed, true, "lost response is recovered from the receipt");
const saved = current();
assert.equal(JSON.parse(saved.manifest_json)[0].id, committed.clipId);
assert.deepEqual(objects.get(committed.r2key).data, bytes);
assert.deepEqual(objects.get(source.r2key).data, bytes, "original remains unchanged");
const beforeRetry = puts;
assert.deepEqual(await copy(), committed);
assert.equal(puts, beforeRetry);
await assert.rejects(() => copy(target, { ...review, checksum: "b".repeat(64) }), /already used/);

const nextReview = { ...review, writeId: crypto.randomUUID() };
const nextTarget = { ...target, expectedManifestRevision: saved.revision };
let second;
beforeCommit = async () => { second = await copy(nextTarget, { ...nextReview, writeId: crypto.randomUUID() }); };
await assert.rejects(() => copy(nextTarget, nextReview), /revision changed/);
assert.equal(JSON.parse(current().manifest_json).length, 2, "existing video is preserved when appending");
assert.equal((await copy({ ...target, expectedManifestRevision: null }, { ...review, writeId: crypto.randomUUID() })).committed, false);
assert.notEqual(second.clipId, committed.clipId);
const thirdTarget = { ...target, expectedManifestRevision: current().revision };
const thirdReview = { ...review, writeId: crypto.randomUUID() };
const coach = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
const player = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
const managed = (await createSessionCookie({
  username: "managed@example.invalid", role: "coach", d1: true, d1_user_id: "managed",
}, env)).split(";")[0];
const body = { actorId: "coach", target: thirdTarget, review: thirdReview };
const headRow = { season_id: "current", workspace_revision: newRevision,
  player_release_revision: "d".repeat(64), epoch: "epoch", manifest_revision: current().revision };
let returnedHead = headRow;
const headEnv = { ...env, DB: { ...env.DB, prepare(sql) {
  if (sql.includes("SELECT season.season_id, workspace.workspace_revision")) {
    return { bind() { return { async first() { return returnedHead; } }; } };
  }
  return env.DB.prepare(sql);
} } };
function head(query = "?mediaId=target", headers = {}) {
  return handleReviewedSeasonClipHeadRequest({ env: headEnv,
    request: new Request(`https://bcoffense.test/internal${query}`, { headers: {
      Cookie: coach, "X-BC-Expected-Team": "a", "X-BC-Expected-Actor": "coach", ...headers,
    } }) });
}
assert.equal((await head("", {})).status, 400);
assert.equal((await head("?mediaId=target&mediaId=other")).status, 400);
assert.equal((await head("?mediaId=target&other=x")).status, 400);
assert.equal((await head("?mediaId=target", { "X-BC-Expected-Actor": "other" })).status, 409);
const headResponse = await head();
assert.equal(headResponse.status, 200);
assert.deepEqual(await headResponse.json(), { ok: true, teamId: "a", actorId: "coach",
  seasonId: "current", workspaceRevision: newRevision, playerReleaseRevision: "d".repeat(64),
  catalogEpoch: "epoch", manifestRevision: current().revision });
returnedHead = { ...headRow, player_release_revision: "invalid" };
assert.equal((await head()).status, 503, "an invalid paired head cannot be used for recovery");
returnedHead = null;
assert.equal((await head()).status, 503, "missing catalog or active season fails closed");
function request(data = body, { cookie = coach, headers = {} } = {}) {
  return handleReviewedSeasonClipRequest({ env, request: new Request("https://bcoffense.test/internal", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-BC-Expected-Team": "a",
      "X-BC-Expected-Actor": "coach", ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: JSON.stringify(data),
  }) });
}
assert.equal((await request(body, { cookie: "" })).status, 401);
assert.equal((await request(body, { cookie: player })).status, 403);
assert.equal((await request(body, { headers: { Origin: "https://other.test" } })).status, 403);
assert.equal((await request(body, { headers: { "X-BC-Expected-Actor": "other" } })).status, 409);
assert.equal((await request(body, { headers: { "X-BC-Expected-Team": "other" } })).status, 409);
assert.equal((await request({ ...body, actorId: "other" })).status, 409);
assert.equal((await request({ ...body, review: { ...thirdReview, confirmation: "" } })).status, 400);
assert.equal((await request({ ...body, unexpected: true })).status, 400);
const managedBody = { ...body, actorId: "managed", target: { ...thirdTarget, expectedManifestRevision: "stale" } };
const managedOptions = { cookie: managed, headers: { "X-BC-Expected-Actor": "managed" } };
assert.equal((await request(managedBody, managedOptions)).status, 403);
db.prepare("UPDATE staff_access SET permissions_json = ? WHERE user_id = 'managed'")
  .run(JSON.stringify(["feature:edit_workspace"]));
assert.equal((await request(managedBody, managedOptions)).status, 403, "media permission is also required");
db.prepare("UPDATE staff_access SET permissions_json = ? WHERE user_id = 'managed'")
  .run(JSON.stringify(["feature:edit_workspace", "feature:media_upload"]));
assert.equal((await request(managedBody, managedOptions)).status, 409, "an authorized coach reaches the manifest check");
db.prepare("UPDATE staff_access SET permissions_json = '[]' WHERE user_id = 'managed'").run();
assert.equal((await request(managedBody, managedOptions)).status, 403, "revocation is checked on every request");
assert.equal(JSON.parse(current().manifest_json).length, 2);
const concurrent = await Promise.all([request(), request()]);
assert.equal(concurrent[0].status, 200);
assert.equal(concurrent[1].status, 200);
const results = await Promise.all(concurrent.map((response) => response.json()));
assert.deepEqual(results[0], results[1], "the same concurrent request commits only once");
assert.equal(results[0].writeId, thirdReview.writeId);
assert.equal(Object.hasOwn(results[0], "r2key"), false);
assert.equal((await request({ ...body, review: { ...thirdReview, checksum: "b".repeat(64) } })).status, 409);
await assert.rejects(
  () => copy({ ...target, expectedManifestRevision: current().revision }, { ...review, writeId: crypto.randomUUID() }),
  /maximum of three/,
);
assert.equal(JSON.parse(current().manifest_json).length, 3);
assert.throws(() => db.exec("DELETE FROM team_season_reviewed_clip_copies"), /immutable/);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
db.close();
console.log("reviewed season video: exact provenance, verified copies, atomic receipts and retry verified");
