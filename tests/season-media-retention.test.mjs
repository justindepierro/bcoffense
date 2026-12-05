import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import monitor from "../workers/media-health-monitor.js";
import { compareTutorialInventory } from "../functions/_lib/tutorial-inventory.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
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
  INSERT INTO team_clip_catalogs(team_id, epoch, status)
    VALUES ('a', 'test-epoch-a', 'ready'), ('b', 'test-epoch-b', 'ready');
  INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a','old','a-old','hash',1), ('a','new','a-new','hash',1), ('a','future','a-future','hash',1),
           ('b','old','b-old','hash',1), ('b','new','b-new','hash',1);
  INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('a','old-r','a-old-r','hash',1), ('a','new-r','a-new-r','hash',1), ('a','future-r','a-future-r','hash',1),
           ('b','old-r','b-old-r','hash',1), ('b','new-r','b-new-r','hash',1);
  INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES ('a','old','old-r'), ('a','new','new-r'), ('a','future','future-r'), ('b','old','old-r'), ('b','new','new-r');
  INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
    VALUES ('a','old','old-r'), ('b','old','old-r');
`);

const pinned = "media/teams/a/plays/p/diagram/v1";
const current = "media/teams/a/plays/p/diagram/v2";
const orphan = "media/teams/a/plays/p/diagram/v0";
const raced = "media/teams/a/plays/p/diagram/race";
const otherTeamOnly = "media/teams/a/plays/p/diagram/other-team";
function setCurrent(team, mediaId, key) {
  const season = raw.prepare("SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL").get(team);
  if (!season) {
    raw.prepare(`INSERT INTO team_media_manifests(
      team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
    ) VALUES (?, ?, 'diagram', 'v', ?, 1, 'image/png', 'checksum', 'date', 'coach')`).run(team, mediaId, key);
    return;
  }
  raw.prepare(`INSERT INTO team_season_diagram_writes(
    team_id, write_id, season_id, workspace_revision, media_id, operation, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
  ) VALUES (?, ?, ?, (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?), ?, 'put', 'v', ?, 1, 'image/png', 'checksum', 'date', 'coach')`)
    .run(team, crypto.randomUUID(), season.season_id, team, mediaId, key);
}
function deleteCurrent(team, mediaId) {
  const season = raw.prepare("SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL").get(team);
  const manifest = raw.prepare("SELECT version FROM team_media_manifests WHERE team_id = ? AND media_id = ? AND kind = 'diagram'").get(team, mediaId);
  raw.prepare(`INSERT INTO team_season_diagram_writes(
    team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version
  ) VALUES (?, ?, ?, (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?), ?, 'delete', ?)`)
    .run(team, crypto.randomUUID(), season.season_id, team, mediaId, manifest.version);
}
setCurrent("a", "pinned", pinned);
setCurrent("b", "cross-team-evidence", otherTeamOnly);
raw.exec(`
  INSERT INTO team_season_transitions(
    team_id, transition_id, previous_season_id, previous_season_name,
    next_season_id, next_season_name, previous_workspace_revision,
    previous_release_revision, next_workspace_revision, next_release_revision, transitioned_at
  ) VALUES ('a','t','past','Past','next','Next','old','old-r','new','new-r',100),
           ('b','t','past','Past','next','Next','old','old-r','new','new-r',100);
`);
deleteCurrent("a", "pinned");
deleteCurrent("b", "cross-team-evidence");

setCurrent("a", "play", current);
raw.prepare("INSERT INTO media_cleanup_candidates(team_id, r2_key, first_seen_at, last_seen_at) VALUES ('a', ?, 1, 9999999999)").run(pinned);

let injectRace = true;
let failArchivedRead = false;
let failTutorialRead = false;
const db = {
  prepare(sql) {
    return {
      async all() { return this.bind().all(); },
      bind(...values) {
        return {
          async all() {
            if (failArchivedRead && sql.includes("FROM team_season_diagrams")) return { success: false };
            if (failTutorialRead && sql.includes("FROM team_tutorial_videos")) return { success: false };
            return { success: true, results: raw.prepare(sql).all(...values) };
          },
          async first() { return raw.prepare(sql).get(...values) || null; },
          async run() {
            if (injectRace && sql.includes("INSERT INTO media_cleanup_candidates") && values[1] === raced) {
              injectRace = false;
              setCurrent("a", "raced", raced);
              raw.exec(`
                INSERT INTO team_season_transitions(
                  team_id, transition_id, previous_season_id, previous_season_name,
                  next_season_id, next_season_name, previous_workspace_revision,
                  previous_release_revision, next_workspace_revision, next_release_revision, transitioned_at
                ) VALUES ('a','race','next','Next','future','Future','new','new-r','future','future-r',200);
              `);
              deleteCurrent("a", "raced");
            }
            return { success: true, meta: { changes: Number(raw.prepare(sql).run(...values).changes) } };
          },
        };
      },
    };
  },
};
const keys = [pinned, current, orphan, raced, otherTeamOnly];
let streamAssets = [];
let streamFailure = false;
const env = {
  DB: db,
  AUTH_PRIMARY_TEAM_ID: "a",
  STREAM: {
    videos: {
      async list({ limit }) {
        assert.equal(limit, 1000);
        if (streamFailure) throw new Error("Stream unavailable");
        return streamAssets;
      },
    },
  },
  CLIPS: {
    async list({ prefix }) {
      return {
        objects: keys.filter((key) => key.startsWith(prefix)).map((key) => ({
          key, customMetadata: { checksum: "checksum" },
        })),
        truncated: false,
      };
    },
  },
  SYNC_KV: { async list() { return { keys: [], list_complete: true }; } },
};
async function runMonitor() {
  let work;
  await monitor.scheduled({}, env, { waitUntil(promise) { work = promise; } });
  assert(work, "scheduled monitor registers its work");
  return work;
}

await runMonitor();
const status = (key) => raw.prepare("SELECT status FROM media_cleanup_candidates WHERE team_id = 'a' AND r2_key = ?").get(key)?.status;
assert.equal(status(pinned), "resolved", "an archived reference clears a pre-existing cleanup candidate");
assert.equal(status(current), undefined, "a live diagram is not a cleanup candidate");
assert.equal(status(orphan), "pending", "an unreferenced diagram is tracked");
assert.equal(status(otherTeamOnly), "pending", "another team's snapshot cannot protect this team's object");
assert.equal(status(raced), undefined, "a snapshot created after the scan prevents the candidate write");
await runMonitor();
const detail = JSON.parse(raw.prepare("SELECT detail_json FROM media_health_runs WHERE team_id = 'a' ORDER BY rowid DESC LIMIT 1").get().detail_json);
assert(!detail.orphanCanonicalDiagramKeys.includes(raced), "the next scan sees the new archived reference");
assert(!detail.orphanCanonicalDiagramKeys.includes(pinned));

const stale = new Date(Date.now() - 16 * 60 * 1000).toISOString();
raw.prepare(`INSERT INTO team_tutorial_videos
  (team_id, media_id, stream_uid, label, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`).run("a", "play:a", "missing-a", "A tutorial", "processing", stale, stale);
raw.prepare(`INSERT INTO team_tutorial_videos
  (team_id, media_id, stream_uid, label, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`).run("b", "play:b", "linked-b", "B tutorial", "ready", stale, stale);
streamAssets = [
  { id: "orphan-a", creator: "a", meta: { teamId: "a", mediaId: "play:orphan" } },
  { id: "linked-b", creator: "b", meta: { teamId: "b", mediaId: "play:b" } },
  { id: "other-product", creator: "a", meta: {} },
];
await runMonitor();
const latest = (team) => raw.prepare("SELECT status, detail_json FROM media_health_runs WHERE team_id = ? ORDER BY rowid DESC LIMIT 1").get(team);
let aHealth = JSON.parse(latest("a").detail_json).tutorials;
let bHealth = JSON.parse(latest("b").detail_json).tutorials;
assert.equal(latest("a").status, "attention");
assert.deepEqual([aHealth.missingCount, aHealth.orphanCount, aHealth.stuckCount], [1, 1, 1]);
assert.deepEqual([bHealth.missingCount, bHealth.orphanCount, bHealth.stuckCount], [0, 0, 0]);
assert(!JSON.stringify(bHealth).includes("play:orphan"), "another team's tutorial evidence stays private");

streamAssets.push({ id: "unknown-owner", creator: null, meta: {} });
await runMonitor();
aHealth = JSON.parse(latest("a").detail_json).tutorials;
assert.equal(aHealth.complete, false, "an ambiguous owner makes the scan partial");
assert.equal(aHealth.missingCount, null);
assert.equal(aHealth.orphanCount, null);
assert.equal(aHealth.stuckCount, 1);
streamAssets = Array.from({ length: 1000 }, (_, i) => ({ id: `video-${i}`, creator: "a", meta: {} }));
await runMonitor();
aHealth = JSON.parse(latest("a").detail_json).tutorials;
assert.equal(aHealth.complete, false, "a capped account scan cannot prove missing assets");
assert.equal(aHealth.missingCount, null);
streamFailure = true;
await runMonitor();
aHealth = JSON.parse(latest("a").detail_json).tutorials;
assert.equal(aHealth.available, false, "Stream failure is visible without stopping diagram checks");
assert.equal(latest("a").status, "attention");
streamFailure = false;
streamAssets = [];
failTutorialRead = true;
await runMonitor();
aHealth = JSON.parse(latest("a").detail_json).tutorials;
assert.equal(aHealth.available, false, "pointer read failures are reported without stopping diagram checks");
assert.equal(aHealth.reason, "Tutorial pointers could not be checked.");
assert.equal(latest("a").status, "attention");
failTutorialRead = false;
const cappedPointers = Array.from({ length: 1001 }, (_, i) => ({
  stream_uid: `pointer-${i}`, media_id: `play:${i}`, status: "ready",
}));
const cappedResult = compareTutorialInventory("a", cappedPointers, [], true);
assert.equal(cappedResult.complete, false, "a capped pointer scan cannot prove unlinked assets");
assert.equal(cappedResult.orphanCount, null);

failArchivedRead = true;
await assert.rejects(runMonitor(), /Archived diagram references could not be checked/, "a failed archive lookup stops the scan instead of marking retained objects as orphans");
assert.equal(status(pinned), "resolved");
assert.equal(status(raced), undefined);
assert.deepEqual(raw.prepare("PRAGMA foreign_key_check").all(), []);
raw.close();
console.log("season media retention: archive references, tenant isolation, race, and failure handling verified");
