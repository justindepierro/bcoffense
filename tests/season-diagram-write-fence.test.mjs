import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import {
  deleteSeasonImageManifest,
  imageVersionedR2Key,
  writeImageManifest,
  writeSeasonImageManifest,
} from "../functions/_lib/image-media.js";

const dir = new URL("../migrations/", import.meta.url);
const db = new DatabaseSync(":memory:");
for (const name of (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  db.exec(await readFile(new URL(name, dir), "utf8"));
}
const workspaceText = JSON.stringify({ app: "BCOffense", playbook: JSON.stringify([
  { mediaId: "helper-play" }, { mediaId: "missing-play" },
]) });
const workspaceBytes = new TextEncoder().encode(workspaceText);
const workspaceRevision = createHash("sha256").update(workspaceBytes).digest("hex");
const objectBodies = new Map([["verified-workspace", workspaceBytes]]);
db.exec(`
  PRAGMA foreign_keys = ON;
  INSERT INTO teams(id, name) VALUES ('a', 'A'), ('b', 'B');
  INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a', 'workspace', 'workspace-key', 'hash', 1),
           ('a', '${workspaceRevision}', 'verified-workspace', '${workspaceRevision}', ${workspaceBytes.byteLength}),
           ('b', '${workspaceRevision}', 'verified-workspace', '${workspaceRevision}', ${workspaceBytes.byteLength});
  INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a', 'release', 'release-key', 'hash', 1), ('b', 'release', 'release-key-b', 'hash', 1);
  INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES ('a', 'workspace', 'release'), ('a', '${workspaceRevision}', 'release'), ('b', '${workspaceRevision}', 'release');
  INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
    VALUES ('a', '${workspaceRevision}', 'release'), ('b', '${workspaceRevision}', 'release');
  INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by)
    VALUES ('a', 'play', 'diagram', 'old', 'old-key', 1, 'image/png', 'checksum', 'date', 'coach'),
           ('b', 'play', 'diagram', 'other', 'other-key', 1, 'image/png', 'checksum', 'date', 'coach');
  INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'season-1', 'Season 1');
`);

function put({ team = "a", id, season = "season-1", workspace = workspaceRevision, media = "play", expected = "old", version = "next" }) {
  db.prepare(`INSERT INTO team_season_diagram_writes(
    team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version,
    version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
  ) VALUES (?, ?, ?, ?, ?, 'put', ?, ?, ?, 1, 'image/png', 'checksum', 'date', 'coach')`)
    .run(team, id, season, workspace, media, expected, version, `${team}-${media}-${version}`);
}
function remove({ team = "a", id, season = "season-1", media = "play", expected }) {
  db.prepare(`INSERT INTO team_season_diagram_writes(
    team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version
  ) VALUES (?, ?, ?, ?, ?, 'delete', ?)`).run(team, id, season, workspaceRevision, media, expected);
}
const version = (team, media) => db.prepare(
  "SELECT version FROM team_media_manifests WHERE team_id = ? AND media_id = ? AND kind = 'diagram'",
).get(team, media)?.version;
let beforeWrite = null;
const env = {
  CLIPS: {
    async get(key) {
      const body = objectBodies.get(key);
      return body ? { size: body.byteLength, async arrayBuffer() { return body.slice().buffer; } } : null;
    },
  },
  DB: {
    batch() {},
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              return db.prepare(sql).get(...values) || null;
            },
            async run() {
              if (beforeWrite) {
                const hook = beforeWrite;
                beforeWrite = null;
                hook();
              }
              return { success: true, meta: { changes: Number(db.prepare(sql).run(...values).changes) } };
            },
          };
        },
      };
    },
  },
};
const manifest = (media, v, team = "a") => ({
  version: v,
  r2key: imageVersionedR2Key(team, media, v),
  size: 12,
  contentType: "image/png",
  checksum: "a".repeat(64),
  uploadedAt: "date",
  uploadedBy: "coach",
});
const origin1 = { teamId: "a", seasonId: "season-1" };

function moveWorkspace(text) {
  const body = new TextEncoder().encode(text);
  const revision = createHash("sha256").update(body).digest("hex");
  const key = `workspace-${revision}`;
  objectBodies.set(key, body);
  db.prepare(`INSERT OR IGNORE INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a', ?, ?, ?, ?)`).run(revision, key, revision, body.byteLength);
  db.prepare(`INSERT OR IGNORE INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES ('a', ?, 'release')`).run(revision);
  const previous = db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision;
  const season = db.prepare("SELECT season_id FROM team_seasons WHERE team_id = 'a' AND archived_at IS NULL").get().season_id;
  db.prepare(`INSERT INTO team_season_workspace_writes(
    team_id, write_id, expected_season_id, previous_workspace_revision, previous_release_revision,
    next_workspace_revision, next_release_revision, written_at
  ) VALUES ('a', ?, ?, ?, 'release', ?, 'release', 1)`).run(crypto.randomUUID(), season, previous, revision);
  return revision;
}

assert.throws(() => db.exec("UPDATE team_media_manifests SET version = 'stale' WHERE team_id = 'a' AND media_id = 'play'"), /Season-aware diagram write required/);
assert.throws(() => db.exec("DELETE FROM team_media_manifests WHERE team_id = 'a' AND media_id = 'play'"), /Season-aware diagram write required/);
assert.throws(() => db.exec(`
  INSERT OR REPLACE INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at)
  VALUES ('a', 'play', 'diagram', 'stale', 'stale-key', 1, 'image/png', 'checksum', 'date')
`), /Season-aware diagram write required/);
assert.throws(() => db.exec("UPDATE team_media_manifests SET team_id = 'b' WHERE team_id = 'a' AND media_id = 'play'"), /Season-aware diagram write required/);
assert.throws(() => db.exec("UPDATE team_media_manifests SET kind = 'other' WHERE team_id = 'a' AND media_id = 'play'"), /Season-aware diagram write required/);

put({ id: "update" });
assert.equal(version("a", "play"), "next");
assert.throws(() => put({ id: "stale-version" }), /Diagram version changed/);
assert.throws(() => put({ id: "wrong-team", team: "b" }), /Diagram season changed/);
assert.throws(() => put({ id: "wrong-workspace", workspace: "workspace", expected: "next" }), /Diagram workspace changed/);
assert.throws(() => put({ id: "update", expected: "next" }), /immutable/);
assert.throws(() => db.exec("DELETE FROM team_season_diagram_writes WHERE team_id = 'a'"), /immutable/);
assert.throws(() => db.exec("UPDATE team_season_diagram_writes SET season_id = 'other' WHERE team_id = 'a'"), /immutable/);

put({ id: "new", media: "new-play", expected: null, version: "v1" });
assert.equal(version("a", "new-play"), "v1");
assert.throws(() => put({ id: "duplicate", media: "new-play", expected: null }), /Diagram version changed/);
assert.throws(() => remove({ id: "wrong-delete", media: "new-play", expected: "old" }), /Diagram version changed/);
remove({ id: "delete", media: "new-play", expected: "v1" });
assert.equal(version("a", "new-play"), undefined);

const create = await writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v1"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null,
});
assert.equal(create.committed, true);
assert.ok(create.writeId);
assert.deepEqual({ ...db.prepare(
  "SELECT season_id, workspace_revision, media_id, expected_version, version FROM team_season_diagram_writes WHERE team_id = ? AND write_id = ?",
).get("a", create.writeId) }, {
  season_id: "season-1", workspace_revision: workspaceRevision, media_id: "helper-play", expected_version: null, version: "v1",
});
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: origin1, expectedVersion: "v1",
}), /expected workspace revision/);
await assert.rejects(() => writeSeasonImageManifest(env, "a", "not-in-playbook", manifest("not-in-playbook", "v1"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null,
}), /exactly one current playbook play/);
const collisionRevision = moveWorkspace(JSON.stringify({ app: "BCOffense", playbook: [
  { mediaId: "play:shadow" }, { id: "shadow", playerHidden: true },
] }));
await assert.rejects(() => writeSeasonImageManifest(env, "a", "play:shadow", manifest("play:shadow", "v1"), {
  origin: origin1, expectedWorkspaceRevision: collisionRevision, expectedVersion: null,
}), /exactly one current playbook play/, "legacy fallback IDs must count even for hidden plays");
const legacyRevision = moveWorkspace(JSON.stringify({ app: "BCOffense", playbook: [{ id: "shadow" }] }));
await assert.rejects(() => writeSeasonImageManifest(env, "a", "play:shadow", manifest("play:shadow", "v1"), {
  origin: origin1, expectedWorkspaceRevision: legacyRevision, expectedVersion: null,
}), /exactly one current playbook play/, "a derived legacy ID alone cannot authorize a season write");
assert.equal((await writeSeasonImageManifest(env, "a", "play:shadow", manifest("play:shadow", "v1"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null,
})).committed, false, "a changed head cannot silently rebase a queued upload");
moveWorkspace(workspaceText);
objectBodies.set("verified-workspace", new Uint8Array(workspaceBytes.byteLength).fill(32));
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: "v1",
}), /integrity check/);
objectBodies.set("verified-workspace", workspaceBytes);
const duplicateRevision = moveWorkspace(JSON.stringify({ app: "BCOffense", playbook: [
  { mediaId: "helper-play" }, { mediaId: "helper-play" },
] }));
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: origin1, expectedWorkspaceRevision: duplicateRevision, expectedVersion: "v1",
}), /exactly one current playbook play/);
const invalidRevision = moveWorkspace(JSON.stringify({ app: "BCOffense", playbook: "not-json" }));
await assert.rejects(() => deleteSeasonImageManifest(env, "a", "helper-play", {
  origin: origin1, expectedWorkspaceRevision: invalidRevision, expectedVersion: "v1",
}), /workspace playbook is invalid/);
moveWorkspace(workspaceText);
beforeWrite = () => moveWorkspace(JSON.stringify({ app: "BCOffense", playbook: [] }));
assert.equal((await writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "race"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: "v1",
})).committed, false, "a changed workspace head fences an authorized in-flight write");
assert.equal(version("a", "helper-play"), "v1");
moveWorkspace(workspaceText);
assert.equal((await writeSeasonImageManifest(env, "a", "missing-play", manifest("missing-play", "v2"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: "v1",
})).committed, false, "an expected existing version cannot create a missing pointer");
assert.equal(version("a", "missing-play"), undefined);
const competing = await Promise.all(["v2", "v3"].map((next) =>
  writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", next), {
    origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: "v1",
  }),
));
assert.equal(competing.filter((result) => result.committed).length, 1);
assert.equal(competing.find((result) => !result.committed).writeId, null);
const winningVersion = version("a", "helper-play");
assert.ok(["v2", "v3"].includes(winningVersion));
assert.equal((await deleteSeasonImageManifest(env, "a", "helper-play", {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: "v1",
})).committed, false);
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: { teamId: "b", seasonId: "season-1" }, expectedVersion: winningVersion,
}), /matching team and active-season origin/);
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: { teamId: "a", seasonId: null }, expectedVersion: winningVersion,
}), /matching team and active-season origin/);
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: origin1,
}), /explicit expected diagram version/);
await assert.rejects(() => deleteSeasonImageManifest(env, "a", "helper-play", {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null,
}), /requires its expected version/);
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", {
  ...manifest("helper-play", "v4"), r2key: "legacy-key",
}, { origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: winningVersion }), /canonical diagram manifest/);
await assert.rejects(() => writeSeasonImageManifest(env, "a", "helper-play", {
  ...manifest("helper-play", "v4"), size: 0,
}, { origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: winningVersion }), /canonical diagram manifest/);
assert.equal(version("a", "helper-play"), winningVersion);

beforeWrite = () => db.exec(`
    UPDATE team_seasons SET archived_at = 100, workspace_revision = 'workspace', player_release_revision = 'release'
      WHERE team_id = 'a' AND season_id = 'season-1';
    INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'season-2', 'Season 2');
  `);
const inFlight = await writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: winningVersion,
});
assert.equal(inFlight.committed, false, "a transition immediately before commit must fence an in-flight write");
assert.equal(inFlight.writeId, null);
assert.throws(() => put({ id: "in-flight", season: "season-1", expected: "next" }), /Diagram season changed/,
  "an in-flight upload cannot commit after the season changes even if the pointer version is unchanged");
assert.throws(() => remove({ id: "old-delete", season: "season-1", expected: "next" }), /Diagram season changed/);
assert.equal(version("a", "play"), "next");
assert.equal((await writeSeasonImageManifest(env, "a", "helper-play", manifest("helper-play", "v4"), {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: winningVersion,
})).committed, false);
assert.equal((await deleteSeasonImageManifest(env, "a", "helper-play", {
  origin: origin1, expectedWorkspaceRevision: workspaceRevision, expectedVersion: winningVersion,
})).committed, false);
assert.equal(version("a", "helper-play"), winningVersion);
const origin2 = { teamId: "a", seasonId: "season-2" };
assert.equal((await deleteSeasonImageManifest(env, "a", "helper-play", {
  origin: origin2, expectedWorkspaceRevision: workspaceRevision, expectedVersion: winningVersion,
})).committed, true);
assert.equal(version("a", "helper-play"), undefined);
assert.equal((await writeSeasonImageManifest(env, "b", "helper-play", {
  ...manifest("helper-play", "v1"),
  r2key: imageVersionedR2Key("b", "helper-play", "v1"),
}, { origin: { teamId: "b", seasonId: "season-1" }, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null })).committed, false);
assert.equal((await writeImageManifest(env, "b", "missing-play", manifest("missing-play", "v2", "b"), {
  expectedVersion: "deleted-v1",
})).committed, false, "a stale writer cannot recreate a deleted pointer");
assert.equal(version("b", "missing-play"), undefined);
beforeWrite = () => db.exec("UPDATE team_media_manifests SET checksum = 'changed' WHERE team_id = 'b' AND media_id = 'play'");
assert.equal((await writeImageManifest(env, "b", "play", manifest("play", "verified", "b"), {
  expectedVersion: "",
})).committed, false, "repair cannot replace an untrusted row that changed after it was read");
assert.equal(version("b", "play"), "other");
assert.equal((await writeImageManifest(env, "b", "play", manifest("play", "verified", "b"), {
  expectedVersion: "",
})).committed, true);
assert.equal(version("b", "play"), "verified");
db.exec("UPDATE team_media_manifests SET checksum = 'untrusted' WHERE team_id = 'b' AND media_id = 'play'");
beforeWrite = () => db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('b', 'b-season', 'B')");
await assert.rejects(() => writeImageManifest(env, "b", "play", manifest("play", "next", "b"), {
  expectedVersion: "",
}), /Season-aware diagram write required/);
assert.equal(version("b", "play"), "verified", "a transition cannot leave a deleted pointer behind");
const failingEnv = { CLIPS: env.CLIPS, DB: { batch() {}, prepare() { throw new Error("database unavailable"); } } };
await assert.rejects(() => writeSeasonImageManifest(failingEnv, "a", "helper-play",
  manifest("helper-play", "v1"), { origin: origin2, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null }), /database unavailable/);
const badResultEnv = { CLIPS: env.CLIPS, DB: { batch() {}, prepare(sql) {
  if (!sql.includes("INSERT INTO team_season_diagram_writes")) return env.DB.prepare(sql);
  return { bind() { return { async run() { return { success: false }; } }; } };
} } };
await assert.rejects(() => writeSeasonImageManifest(badResultEnv, "a", "helper-play",
  manifest("helper-play", "v1"), { origin: origin2, expectedWorkspaceRevision: workspaceRevision, expectedVersion: null }), /valid database result/);
put({ id: "new-season", season: "season-2", expected: "next", version: "current" });
assert.equal(version("a", "play"), "current");
assert.equal(version("b", "play"), "verified");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_diagram_write_guard").get().n, 0);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
db.close();
console.log("season diagram fence: stale, in-flight, concurrent, and tenant-isolated writes verified");
