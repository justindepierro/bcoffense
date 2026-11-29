import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { imageVersionedR2Key, sha256Hex } from "../functions/_lib/image-media.js";
import { copyReviewedSeasonDiagram } from "../functions/_lib/reviewed-season-diagram.js";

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
  INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('a', 'epoch-a', 'ready');
`);
const objects = new Map();
const objectMetadata = new Map();
const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
async function workspace(playbook) {
  const bytes = encode({ app: "BCOffense", playbook });
  const revision = await sha256Hex(bytes);
  const key = `workspace-${revision}`;
  objects.set(key, bytes);
  raw.prepare(`INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a', ?, ?, ?, ?)`).run(revision, key, revision, bytes.byteLength);
  return revision;
}
const archivedRevision = await workspace([
  { id: "duplicated", mediaId: "first" },
  { id: "duplicated", mediaId: "second" },
]);
const imported = {
  id: "new-play", mediaId: "new-play", seasonMediaIsolated: true,
  seasonImportOrigin: { seasonId: "past", workspaceRevision: archivedRevision, sourceIndex: 1, sourceId: "duplicated" },
};
const currentRevision = await workspace([imported]);
const otherRevision = await workspace([]);
raw.exec(`
  INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a', 'old-release', 'r1', 'h', 1), ('a', 'new-release', 'r2', 'h', 1);
`);
for (const [revision, release] of [[archivedRevision, "old-release"], [currentRevision, "new-release"], [otherRevision, "new-release"], [otherRevision, "old-release"]]) {
  raw.prepare(`INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES ('a', ?, ?)`).run(revision, release);
}
raw.prepare(`INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
  VALUES ('a', ?, 'old-release')`).run(archivedRevision);
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 42]);
const checksum = await sha256Hex(png);
for (const media of ["first", "second"]) {
  const key = imageVersionedR2Key("a", media, "old");
  objects.set(key, png);
  raw.prepare(`INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by)
    VALUES ('a', ?, 'diagram', 'old', ?, ?, 'image/png', ?, 'date', 'coach')`).run(media, key, png.byteLength, checksum);
}
raw.prepare(`INSERT INTO team_season_transitions(team_id, transition_id, previous_season_id, previous_season_name,
  next_season_id, next_season_name, previous_workspace_revision, previous_release_revision,
  next_workspace_revision, next_release_revision, transitioned_at)
  VALUES ('a', 'transition', 'past', 'Past', 'current', 'Current', ?, 'old-release', ?, 'new-release', 100)`)
  .run(archivedRevision, currentRevision);

let beforeCommit;
let corruptCopy = false;
let puts = 0;
const env = {
  DB: {
    batch() {},
    prepare(sql) {
      return { bind(...values) { return {
        async first() { return raw.prepare(sql).get(...values) || null; },
        async run() {
          if (beforeCommit && sql.includes("INSERT INTO team_season_reviewed_diagram_copies")) {
            const hook = beforeCommit;
            beforeCommit = null;
            hook();
          }
          return { success: true, meta: { changes: Number(raw.prepare(sql).run(...values).changes) } };
        },
      }; } };
    },
  },
  CLIPS: {
    async get(key) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      const body = corruptCopy && key.includes("/plays/new-play/") ? new Uint8Array(bytes.byteLength) : bytes;
      return { body: {}, size: body.byteLength, customMetadata: objectMetadata.get(key),
        async arrayBuffer() { return body.slice().buffer; } };
    },
    async put(key, value, options) {
      assert.equal(options.onlyIf.get("If-None-Match"), "*");
      puts += 1;
      if (objects.has(key)) return null;
      objects.set(key, new Uint8Array(value));
      objectMetadata.set(key, options.customMetadata);
      return { size: value.byteLength };
    },
  },
};
const target = { teamId: "a", seasonId: "current", workspaceRevision: currentRevision, mediaId: "new-play" };
const review = {
  confirmation: "attach-reviewed-diagram", seasonId: "past", workspaceRevision: archivedRevision,
  sourceIndex: 1, sourceId: "duplicated", sourceMediaId: "second", sourceVersion: "old", checksum,
};
const copy = (t = target, r = review, actor = "coach") => copyReviewedSeasonDiagram(env, t, r, actor);
const pointer = () => raw.prepare(`SELECT version, r2_key, checksum FROM team_media_manifests
  WHERE team_id = 'a' AND media_id = 'new-play' AND kind = 'diagram'`).get();

for (const invalid of [
  { ...review, confirmation: "" }, { ...review, sourceIndex: 0 },
  { ...review, sourceId: "other" }, { ...review, sourceMediaId: "first" },
  { ...review, sourceVersion: "other" }, { ...review, checksum: "a".repeat(64) },
]) await assert.rejects(() => copy(target, invalid), Error);
await assert.rejects(() => copy({ ...target, teamId: "b" }), Error);
await assert.rejects(() => copy(target, review, ""), /authenticated reviewer/);
assert.equal(puts, 0, "invalid reviews do not create candidates");
const sourceKey = imageVersionedR2Key("a", "second", "old");
objects.set(sourceKey, new Uint8Array(png.byteLength));
await assert.rejects(() => copy(), /integrity check/);
objects.set(sourceKey, png);
const workspaceKey = `workspace-${archivedRevision}`;
const archivedBytes = objects.get(workspaceKey);
objects.set(workspaceKey, new Uint8Array(archivedBytes.byteLength));
await assert.rejects(() => copy(), /archived workspace failed its integrity check/);
objects.set(workspaceKey, archivedBytes);
corruptCopy = true;
await assert.rejects(() => copy(), /could not be verified/);
corruptCopy = false;
assert.equal(pointer(), undefined);

function moveWorkspace(from, to) {
  raw.prepare(`INSERT INTO team_season_workspace_writes(team_id, write_id, expected_season_id,
    previous_workspace_revision, previous_release_revision, next_workspace_revision, next_release_revision, written_at)
    VALUES ('a', ?, 'current', ?, 'new-release', ?, 'new-release', 1)`).run(crypto.randomUUID(), from, to);
}
beforeCommit = () => moveWorkspace(currentRevision, otherRevision);
assert.equal((await copy()).committed, false, "a changed workspace prevents the copy");
assert.equal(pointer(), undefined);
moveWorkspace(otherRevision, currentRevision);
beforeCommit = () => raw.prepare("UPDATE team_seasons SET workspace_revision = ? WHERE team_id = 'a' AND season_id = 'past'").run(otherRevision);
assert.equal((await copy()).committed, false, "a changed archive prevents the copy");
raw.prepare("UPDATE team_seasons SET workspace_revision = ? WHERE team_id = 'a' AND season_id = 'past'").run(archivedRevision);

raw.exec(`CREATE TRIGGER reject_test_write BEFORE INSERT ON team_season_diagram_writes
  BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
await assert.rejects(() => copy(), /test rollback/);
assert.equal(pointer(), undefined);
assert.equal(raw.prepare("SELECT count(*) AS n FROM team_season_reviewed_diagram_copies").get().n, 0,
  "receipt and pointer roll back together");
raw.exec("DROP TRIGGER reject_test_write");
const results = await Promise.all([copy(), copy()]);
assert.equal(results.filter((result) => result.committed).length, 1, "concurrent copies never overwrite");
const saved = pointer();
assert.equal(saved.checksum, checksum);
assert.deepEqual(objects.get(saved.r2_key), png);
const receipt = raw.prepare(`SELECT * FROM team_season_reviewed_diagram_copies WHERE team_id = 'a'`).get();
assert.equal(receipt.source_index, 1, "duplicate source IDs retain the selected row");
assert.equal(receipt.source_media_id, "second");
assert.equal(receipt.source_workspace_revision, archivedRevision);
assert.equal(receipt.reviewed_by, "coach");
assert.equal(raw.prepare("SELECT count(*) AS n FROM team_season_diagram_writes WHERE team_id = 'a'").get().n, 1);
const putsBeforeRetry = puts;
assert.equal((await copy()).committed, false);
assert.equal(puts, putsBeforeRetry, "a retry cannot replace the diagram or create another candidate");
assert.deepEqual(pointer(), saved);
assert.throws(() => raw.exec("DELETE FROM team_season_reviewed_diagram_copies"), /immutable/);
assert.throws(() => raw.exec("UPDATE team_season_reviewed_diagram_copies SET source_index = 0"), /immutable/);
assert.deepEqual(raw.prepare("PRAGMA foreign_key_check").all(), []);
raw.close();
console.log("reviewed season diagram: exact source, verified copy, races and atomic receipt verified");
