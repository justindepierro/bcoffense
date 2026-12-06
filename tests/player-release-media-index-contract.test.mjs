import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { getMediaAccess } from "../functions/_lib/media-access.js";
import { PLAYER_RELEASE_SCHEMA } from "../functions/_lib/player-release.js";
import { commitWorkspaceAndPlayerRelease } from "../functions/_lib/workspace-revisions.js";

const teamId = "team-a";
const sqlite = new DatabaseSync(":memory:");
const migrationDir = new URL("../migrations/", import.meta.url);
for (const name of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
  sqlite.exec(await readFile(new URL(name, migrationDir), "utf8"));
}
sqlite.exec("INSERT INTO teams(id, name) VALUES ('team-a', 'Team A'), ('team-b', 'Team B')");

const objects = new Map();
let releaseReads = 0;
const env = {
  AUTH_SESSION_SECRET: "player-media-index-contract-only",
  AUTH_PRIMARY_TEAM_ID: teamId,
  DB: {
    prepare(sql) {
      return { bind: (...args) => ({
        sql,
        args,
        first: async () => sqlite.prepare(sql).get(...args),
        all: async () => ({ success: true, results: sqlite.prepare(sql).all(...args) }),
      }) };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(({ sql, args }) => ({
          success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) },
        }));
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  },
  CLIPS: {
    async head(key) { return objects.get(key) ?? null; },
    async get(key) {
      releaseReads += 1;
      return objects.get(key) ?? null;
    },
    async put(key, payload, options) {
      const bytes = new Uint8Array(payload);
      const object = {
        size: bytes.byteLength,
        customMetadata: options.customMetadata,
        async text() { return new TextDecoder().decode(bytes); },
      };
      objects.set(key, object);
      return object;
    },
  },
};
const cookie = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
const mediaAccess = (kind, identifier) => getMediaAccess({
  env,
  request: new Request("https://bcoffense.test/images/file", { headers: { Cookie: cookie } }),
}, kind, identifier);
const legacyId = "play:legacy";
const indexedId = "play:indexed";
const clipSig = "signals/formation/trips";
const innerRevision = "b".repeat(64);

function commit(team, workspace, mediaIds, clipSigs, expectedWorkspaceRevision = "") {
  return commitWorkspaceAndPlayerRelease(env, env.CLIPS, {
    teamId: team,
    expectedWorkspaceRevision,
    workspacePayload: JSON.stringify({ workspace }),
    playerReleasePayload: JSON.stringify({
      schema: PLAYER_RELEASE_SCHEMA,
      release: { teamId: team, revision: innerRevision },
      media: { diagramMediaIds: mediaIds, diagrams: [], clipSigs },
    }),
  });
}

assert.equal((await mediaAccess("diagram", indexedId)).status, 404, "a team without a release cannot open media");
const legacy = await commit(teamId, "legacy", [legacyId], [legacyId]);
assert.equal(legacy.committed, true);
// Simulate a release made before the migration, with no index rows.
sqlite.prepare("DELETE FROM team_player_release_media_index WHERE release_revision = ?").run(legacy.playerRelease.revision);
assert.equal((await mediaAccess("diagram", legacyId)).ok, true, "old releases keep media access through their verified R2 body");
assert.equal(releaseReads, 1);

const current = await commit(teamId, "indexed", [indexedId], [indexedId, clipSig], legacy.workspace.revision);
assert.equal(current.committed, true);
const partZero = sqlite.prepare(`
  SELECT inner_revision FROM team_player_release_media_index
  WHERE team_id = ? AND release_revision = ? AND part = 0
`).get(teamId, current.playerRelease.revision);
assert.equal(partZero.inner_revision, innerRevision, "index metadata retains the client-visible revision from exact release bytes");

await commit("team-b", "other workspace", [legacyId], [legacyId]);
for (const [kind, id] of [["diagram", indexedId], ["tutorial", indexedId], ["clip", clipSig]]) {
  assert.equal((await mediaAccess(kind, id)).ok, true, `${kind} uses the current compact allowlist`);
}
assert.equal((await mediaAccess("diagram", legacyId)).status, 404, "old and other-team release permissions cannot authorize the current player");
assert.equal((await mediaAccess("diagram", clipSig)).status, 404, "signal signatures grant only clip access");
assert.equal(releaseReads, 1, "indexed hits and misses avoid reading the release body");

const empty = await commit(teamId, "empty", [], [], current.workspace.revision);
assert.equal(empty.committed, true);
assert.equal((await mediaAccess("tutorial", indexedId)).status, 404, "an indexed empty release revokes old media access");
assert.equal(releaseReads, 1, "an explicit empty index does not fall back to R2");

const largeIds = Array.from({ length: 400 }, (_, i) => `play:${i}:${"界".repeat(480)}`);
const large = await commit(teamId, "large", largeIds, largeIds, empty.workspace.revision);
const partCount = sqlite.prepare("SELECT COUNT(*) AS n FROM team_player_release_media_index WHERE release_revision = ?")
  .get(large.playerRelease.revision).n;
assert.ok(partCount > 2, "large UTF-8 allowlists are partitioned within the D1 row limit");
assert.equal((await mediaAccess("clip", largeIds.at(-1).slice(0, 400))).status, 404, "clip lookups keep their original query length semantics");
assert.equal((await mediaAccess("diagram", largeIds.at(-1))).ok, true);
assert.equal(releaseReads, 1);

sqlite.prepare("DELETE FROM team_player_release_media_index WHERE release_revision = ? AND part = 1").run(large.playerRelease.revision);
assert.equal((await mediaAccess("diagram", largeIds[0])).status, 503, "an incomplete index denies access");
assert.equal(releaseReads, 1, "an incomplete index cannot fall back to R2");

sqlite.close();
console.log("player release media index contract passed");
