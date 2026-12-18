import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { backup, DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitWorkspaceAndPlayerRelease, readCurrentWorkspacePointer, readCurrentWorkspaceRevision, readCurrentPlayerReleaseRevision, sha256Hex } from "../functions/_lib/workspace-revisions.js";
import { buildPlayerRelease, serializePlayerRelease } from "../functions/_lib/player-release.js";
import { teamClipManifestKey } from "../functions/_lib/team-context.js";
import { createSeasonTransition, onRequestPost as createPublicSeason } from "../functions/workspace/seasons.js";
import { onRequestPut as saveWorkspace } from "../functions/workspace/revision.js";
import { onRequestGet as listClips, onRequestPost as uploadClip, onRequestDelete as deleteClip } from "../functions/clips/manifest.js";
import { onRequestPut as uploadDiagram, onRequestDelete as deleteDiagram } from "../functions/images/file.js";

const db = new DatabaseSync(":memory:");
const migrations = new URL("../migrations/", import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  db.exec(await readFile(new URL(name, migrations), "utf8"));
}
db.exec("PRAGMA foreign_keys = ON; INSERT INTO teams(id, name) VALUES ('team', 'Team')");
const DB = {
  prepare(sql) {
    return { bind(...values) { return {
      sql, values,
      async first() { return db.prepare(sql).get(...values) || null; },
      async all() { return { success: true, results: db.prepare(sql).all(...values) }; },
      async run() { return { success: true, meta: { changes: Number(db.prepare(sql).run(...values).changes) } }; },
    }; } };
  },
  async batch(statements) {
    db.exec("BEGIN");
    try {
      const results = statements.map(({ sql, values }) => ({
        success: true, meta: { changes: Number(db.prepare(sql).run(...values).changes) },
      }));
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};
const objects = new Map();
let afterPut = null;
let playerReleaseReads = 0;
let playerReleaseWrites = 0;
const CLIPS = {
  async head(key) { return objects.get(key) || null; },
  async get(key) {
    if (key.includes("/player-release/")) playerReleaseReads += 1;
    return objects.get(key) || null;
  },
  async put(key, body, options = {}) {
    if (options.onlyIf?.get("If-None-Match") === "*" && objects.has(key)) return null;
    if (key.includes("/player-release/")) playerReleaseWrites += 1;
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body);
    const object = {
      key, body: bytes, size: bytes.byteLength, version: crypto.randomUUID(),
      customMetadata: options.customMetadata || {}, httpMetadata: options.httpMetadata || {},
      async arrayBuffer() { return bytes.slice().buffer; },
      async text() { return new TextDecoder().decode(bytes); },
    };
    objects.set(key, object);
    if (afterPut) {
      const hook = afterPut;
      afterPut = null;
      await hook();
    }
    return object;
  },
};
const legacyKey = teamClipManifestKey("team", "play:new");
const legacyVideo = "media/teams/team/clips/legacy";
const kv = new Map([[legacyKey, JSON.stringify([{ id: "legacy", r2key: legacyVideo }])]]);
objects.set(legacyVideo, { body: new Uint8Array([10]), size: 1 });
let kvReads = 0;
let kvWrites = 0;
const env = {
  DB, CLIPS, AUTH_PRIMARY_TEAM_ID: "team", AUTH_SESSION_SECRET: "isolated-season-media-release-secret",
  SYNC_KV: {
    async get(key, options) {
      kvReads += 1;
      const text = kv.get(key) ?? null;
      return text && options?.type === "json" ? JSON.parse(text) : text;
    },
    async put(key, value) { kvWrites += 1; kv.set(key, value); },
  },
};
const cookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
const oldWorkspace = { app: "BCOffense", playbook: JSON.stringify([{ id: "old", mediaId: "play:old", play: "Power" }]),
  teamRoster: JSON.stringify([{ id: "returning", name: "Returning Player" }]) };
const initial = await commitWorkspaceAndPlayerRelease(env, CLIPS, {
  teamId: "team", workspacePayload: JSON.stringify(oldWorkspace),
  playerReleasePayload: serializePlayerRelease(await buildPlayerRelease(oldWorkspace, { teamId: "team" })).text,
});
const input = {
  teamId: "team", actorId: null, actorSubject: "static:admin", transitionId: crypto.randomUUID(), expectedSeasonId: null,
  expectedWorkspaceRevision: initial.workspace.revision, expectedPlayerReleaseRevision: initial.playerRelease.revision,
  previousSeasonName: "Previous", nextSeasonName: "New", selectedPlayerIds: ["returning"],
  mediaPolicy: "preserve-and-reattach",
};

const { actorSubject: _actorSubject, ...publicInput } = input;
const submit = () => createPublicSeason({ env, request: new Request("https://bcoffense.test/workspace/seasons", {
  method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json",
    "X-BC-Expected-Team": "team", "X-BC-Season-Workspace-Protocol": "season-v1" },
  body: JSON.stringify({ ...publicInput, actorId: "admin" }),
}) });
db.exec("INSERT INTO team_clip_legacy_writers VALUES ('team', 'in-flight', 'migrate-signal', 1)");
const before = objects.size;
const blocked = await submit();
assert.equal(blocked.status, 423);
const reason = await blocked.json();
assert.equal(reason.code, "BC_SEASON_VIDEO_WORK_PENDING");
assert.match(reason.error, /signal-video migration/);
assert.equal(objects.size, before);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions").get().n, 0);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_clip_legacy_writers").get().n, 1);
db.exec("DELETE FROM team_clip_legacy_writers");
afterPut = () => db.exec("INSERT INTO team_clip_legacy_writers VALUES ('team', 'late', 'upload', 1)");
await assert.rejects(createSeasonTransition(env, input), /still in progress/);
assert.equal(db.prepare("SELECT state FROM team_clip_legacy_write_controls").get().state, "open");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_clip_catalogs").get().n, 0);
assert.equal((await readCurrentWorkspacePointer(env, "team")).workspaceRevision, initial.workspace.revision);
db.exec("DELETE FROM team_clip_legacy_writers WHERE write_id = 'late'");
const created = await submit();
assert.equal(created.status, 200, await created.clone().text());
const transition = await created.json();
assert.equal(transition.committed, true);
assert.equal(db.prepare("SELECT state FROM team_clip_legacy_write_controls").get().state, "frozen");
assert.equal(db.prepare("SELECT source_season_id FROM team_season_legacy_media_retention").get().source_season_id, transition.previousSeasonId);
assert.equal(kvWrites, 0);
assert.equal(objects.has(legacyVideo), true);
assert.equal((await createSeasonTransition(env, input)).replayed, true);

const workspace = { app: "BCOffense", playbook: JSON.stringify([{ id: "new", mediaId: "play:new", play: "Counter" }]),
  signals: JSON.stringify([{ id: "formation:trips", componentType: "formation", compareKey: "trips", clipKey: "signals/formation/trips" }]) };
const saved = await commitWorkspaceAndPlayerRelease(env, CLIPS, {
  teamId: "team", expectedWorkspaceRevision: transition.workspace.revision,
  seasonWrite: { expectedSeasonId: transition.nextSeasonId, expectedPlayerReleaseRevision: transition.playerRelease.revision },
  workspacePayload: JSON.stringify(workspace),
  playerReleasePayload: serializePlayerRelease(await buildPlayerRelease(workspace, { teamId: "team" })).text,
});
const headers = {
  Cookie: cookie, "X-BC-Expected-Team": "team", "X-BC-Expected-Actor": "admin",
  "X-BC-Expected-Workspace-Season": encodeURIComponent(JSON.stringify(transition.nextSeasonId)),
  "X-BC-Expected-Workspace-Revision": saved.workspace.revision,
};
const request = (path, method = "GET", body, overrides = {}) => new Request(`https://bcoffense.test${path}`, {
  method, headers: { ...headers, ...overrides }, ...(body ? { body } : {}),
});
const clipBody = new Uint8Array([1, 2, 3, 4]);
const clipHeaders = { "Content-Type": "video/mp4", "X-BC-Idempotency-Key": "a".repeat(32) };
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const list = () => listClips({ env, request: request("/clips/manifest?sig=play:new") });
assert.deepEqual((await (await list()).json()).clips, [], "a new season never inherits the legacy KV association");
assert.equal(kvReads, 0);

const clip = await uploadClip({ env, request: request("/clips/manifest?sig=play:new", "POST", clipBody, clipHeaders) });
assert.equal(clip.status, 200, await clip.clone().text());
const uploadedClip = (await clip.json()).clip;
assert.equal((await (await list()).json()).clips[0].id, uploadedClip.id);
assert.equal(kvWrites, 0, "active-season uploads never modify retained legacy KV");
const replay = await uploadClip({ env, request: request("/clips/manifest?sig=play:new", "POST", clipBody, clipHeaders) });
assert.equal(replay.status, 200, await replay.clone().text());
assert.equal((await replay.json()).idempotent, true);
assert.equal((await uploadClip({ env, request: request("/clips/manifest?sig=play:new", "POST", clipBody, {
  ...clipHeaders, "X-BC-Expected-Workspace-Season": encodeURIComponent("null"),
}) })).status, 409);
assert.equal((await uploadClip({ env, request: new Request("https://bcoffense.test/clips/manifest?sig=play:new", {
  method: "POST", headers: { Cookie: cookie, ...clipHeaders }, body: clipBody,
}) })).status, 428);
assert.equal((await uploadClip({ env, request: request("/clips/manifest?sig=play:missing", "POST", clipBody, clipHeaders) })).status, 409);

const diagram = await uploadDiagram({ env, request: request("/images/file?sig=play:new", "PUT", png, { "Content-Type": "image/png" }) });
assert.equal(diagram.status, 200, await diagram.clone().text());
const uploadedDiagram = await diagram.json();
// Restore a matched point-in-time database and object snapshot into an
// isolated target. No reads from the source bucket are available to it.
{
  const folder = await mkdtemp(join(tmpdir(), "bc-drill-"));
  const databasePath = join(folder, "snapshot.sqlite");
  let target;
  try {
    await backup(db, databasePath);
    const snapshot = new Map();
    for (const [key, object] of objects) {
      const bytes = object.body.slice();
      snapshot.set(key, { bytes, digest: await sha256Hex(bytes), version: object.customMetadata?.version });
    }
    const start = performance.now();
    target = new DatabaseSync(databasePath);
    assert.equal(target.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(target.prepare("PRAGMA foreign_key_check").all(), []);
    const isolated = { DB: { batch() { throw new Error("Read only"); }, prepare(sql) {
      return { bind: (...args) => ({ first: async () => target.prepare(sql).get(...args) || null }) };
    } } };
    const recovered = new Map();
    async function restoreObject(key, record) {
      if (await sha256Hex(record.bytes) !== record.digest) throw new Error("Object checksum mismatch");
      recovered.set(key, record.bytes.slice());
    }
    const bucket = { get: async key => recovered.get(key) || null };
    assert.equal((await readCurrentWorkspaceRevision(isolated, bucket, "team")).payload, null);
    const diagramKey = [...snapshot].find(([, item]) => item.version === uploadedDiagram.version)[0];
    await assert.rejects(restoreObject(diagramKey, { ...snapshot.get(diagramKey), bytes: new Uint8Array() }), /checksum/);
    for (const [key, record] of snapshot) await restoreObject(key, record);
    const current = await readCurrentWorkspaceRevision(isolated, bucket, "team");
    const release = await readCurrentPlayerReleaseRevision(isolated, bucket, "team");
    assert.equal(current.pointer.seasonId, transition.nextSeasonId);
    assert.equal(current.pointer.workspaceRevision, saved.workspace.revision);
    assert.equal(release.pointer.playerReleaseRevision, saved.playerRelease.revision);
    for (const result of [current, release]) {
      assert.equal(await sha256Hex(result.payload), result.metadata.checksum);
      assert.match(new TextDecoder().decode(result.payload), /Counter/);
    }
    assert.deepEqual(recovered.get(diagramKey), png);
    assert.deepEqual(recovered.get("media/teams/team/clips/" + uploadedClip.id), clipBody);
    console.log("Isolated restore", recovered.size, "objects in", (performance.now() - start).toFixed(1), "ms");
  } finally {
    target?.close();
    await rm(folder, { recursive: true, force: true });
  }
}
const diagramReplay = await uploadDiagram({ env, request: request("/images/file?sig=play:new", "PUT", png, { "Content-Type": "image/png" }) });
assert.equal(diagramReplay.status, 200, await diagramReplay.clone().text());
assert.equal((await diagramReplay.json()).idempotent, true);
{
  // Another coach publishes while this device uploads. The client must be
  // told to retry (not hold the file), and an already-published file stays OK.
  const advancedWorkspace = { ...workspace, gameWeek: JSON.stringify({ week: 2 }) };
  const advanced = await commitWorkspaceAndPlayerRelease(env, CLIPS, {
    teamId: "team", expectedWorkspaceRevision: saved.workspace.revision,
    seasonWrite: { expectedSeasonId: transition.nextSeasonId, expectedPlayerReleaseRevision: saved.playerRelease.revision },
    workspacePayload: JSON.stringify(advancedWorkspace),
    playerReleasePayload: serializePlayerRelease(await buildPlayerRelease(advancedWorkspace, { teamId: "team" })).text,
  });
  assert.equal(advanced.committed, true);
  const otherPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 2]);
  const staleHead = await uploadDiagram({ env, request: request("/images/file?sig=play:new", "PUT", otherPng, { "Content-Type": "image/png" }) });
  assert.equal(staleHead.status, 409);
  assert.equal((await staleHead.json()).code, "BC_MEDIA_WORKSPACE_ADVANCED", "a newer team publish is a retryable wait, not a conflict");
  const replayAfterPublish = await uploadDiagram({ env, request: request("/images/file?sig=play:new", "PUT", png, { "Content-Type": "image/png" }) });
  assert.equal((await replayAfterPublish.json()).code, "BC_MEDIA_WORKSPACE_ADVANCED", "a stale re-send is retried, never held");
  const retried = await uploadDiagram({ env, request: request("/images/file?sig=play:new", "PUT", otherPng, {
    "Content-Type": "image/png", "X-BC-Expected-Workspace-Revision": advanced.workspace.revision,
  }) });
  assert.equal(retried.status, 200, "retrying against the new head saves the file");
  uploadedDiagram.version = (await retried.json()).version;
  const wrongSeason = await uploadDiagram({ env, request: request("/images/file?sig=play:new", "PUT", otherPng, {
    "Content-Type": "image/png", "X-BC-Expected-Workspace-Season": encodeURIComponent(JSON.stringify("another-season")),
  }) });
  assert.equal(wrongSeason.status, 409);
  assert.notEqual((await wrongSeason.json()).code, "BC_MEDIA_WORKSPACE_ADVANCED", "a real season change still needs review");
  headers["X-BC-Expected-Workspace-Revision"] = advanced.workspace.revision;
  saved.workspace = advanced.workspace;
  saved.playerRelease = advanced.playerRelease;
}
assert.equal((await deleteDiagram({ env, request: request("/images/file?sig=play:new", "DELETE", null, {
  "X-BC-Expected-Version": uploadedDiagram.version,
}) })).status, 200);
assert.equal([...objects.values()].some((object) => object.customMetadata?.version === uploadedDiagram.version), true);

const signal = await uploadClip({ env, request: request("/clips/manifest?sig=signals%2Fformation%2Ftrips", "POST", clipBody, {
  ...clipHeaders, "X-BC-Idempotency-Key": "b".repeat(32),
}) });
assert.equal(signal.status, 200, await signal.clone().text());
assert.equal((await deleteClip({ env, request: request(`/clips/manifest?sig=play:new&id=${uploadedClip.id}`, "DELETE") })).status, 200);
assert.deepEqual((await (await list()).json()).clips, []);
assert.equal(objects.has(`media/teams/team/clips/${uploadedClip.id}`), true, "removing a video retains its original bytes");

async function publishRoutineEdit(nextWorkspace, previousRelease) {
  const saved = await saveWorkspace({ env, request: request("/workspace/revision", "PUT", JSON.stringify(nextWorkspace), {
    "Content-Type": "application/json", "X-BC-Expected-Player-Release-Revision": previousRelease,
  }) });
  assert.equal(saved.status, 200, await saved.clone().text());
  const result = await saved.json();
  headers["X-BC-Expected-Workspace-Revision"] = result.revision;
  return result;
}

// The release produced by the older writer has an index but no content hash.
// A coach-only edit reuses its exact bytes and fills the missing metadata.
const priorRelease = saved.playerRelease.revision;
const priorInnerRevision = JSON.parse(await objects.get(saved.playerRelease.r2Key).text()).release.revision;
const firstCoachEdit = await publishRoutineEdit({ ...workspace, gameWeek: JSON.stringify({ week: 3 }) }, priorRelease);
assert.equal(firstCoachEdit.playerReleaseRevision, priorRelease);
assert.equal(firstCoachEdit.release.revision, priorInnerRevision);
const readsBeforeReuse = playerReleaseReads;
const writesBeforeReuse = playerReleaseWrites;
const secondCoachEdit = await publishRoutineEdit({ ...workspace, gameWeek: JSON.stringify({ week: 4 }) }, priorRelease);
assert.notEqual(secondCoachEdit.revision, firstCoachEdit.revision);
assert.equal(secondCoachEdit.playerReleaseRevision, priorRelease);
assert.equal(secondCoachEdit.release.revision, priorInnerRevision);
assert.equal(playerReleaseReads, readsBeforeReuse, "the indexed content comparison skips the full release read");
assert.equal(playerReleaseWrites, writesBeforeReuse, "a coach-only edit creates no player release object");
const playerEdit = await publishRoutineEdit({ ...workspace, motd: JSON.stringify("Bring your wristband.") }, priorRelease);
assert.notEqual(playerEdit.playerReleaseRevision, priorRelease, "player-visible edits advance the player release");
assert.equal(playerReleaseWrites, writesBeforeReuse + 1);
saved.workspace.revision = playerEdit.revision;
saved.playerRelease.revision = playerEdit.playerReleaseRevision;

let nextTransition;
afterPut = async () => {
  nextTransition = await createSeasonTransition(env, {
    ...input, transitionId: crypto.randomUUID(), expectedSeasonId: transition.nextSeasonId,
    expectedWorkspaceRevision: saved.workspace.revision, expectedPlayerReleaseRevision: saved.playerRelease.revision,
    previousSeasonName: "New", nextSeasonName: "Next", selectedPlayerIds: [],
  });
};
const raced = await uploadClip({ env, request: request("/clips/manifest?sig=play:new", "POST", clipBody, {
  ...clipHeaders, "X-BC-Idempotency-Key": "c".repeat(32),
}) });
assert.equal(nextTransition.committed, true);
assert.equal(raced.status, 409, "a season transition during R2 upload fences the D1 write");
kv.set(legacyKey, JSON.stringify([{ id: "late-legacy", r2key: legacyVideo }]));
assert.deepEqual((await (await list()).json()).clips, [], "a late old-deployment KV write cannot enter the new season");
assert.equal(kvReads, 0);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_legacy_media_retention").get().n, 1);
assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
db.close();
console.log("season media release: atomic legacy retention, normal uploads, idempotency, deletion retention, and transition races verified");
