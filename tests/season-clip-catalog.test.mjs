import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const dir = new URL("../migrations/", import.meta.url);
const migrations = await Promise.all(
  (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()
    .map((name) => readFile(new URL(name, dir), "utf8")),
);

function database() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec(`
    PRAGMA foreign_keys = ON;
    INSERT INTO teams(id, name) VALUES ('a', 'A'), ('b', 'B');
    UPDATE team_clip_legacy_write_controls SET state = 'draining';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen';
    INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'old-w', 'old', 'hash', 1), ('a', 'new-w', 'new', 'hash', 1);
    INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'old-r', 'old-r', 'hash', 1), ('a', 'new-r', 'new-r', 'hash', 1);
    INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
      VALUES ('a', 'old-w', 'old-r'), ('a', 'new-w', 'new-r');
    INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
      VALUES ('a', 'old-w', 'old-r');
  `);
  return db;
}

function commit(db, { team = "a", sig = "play:1", revision = "v1", expected = null,
  epoch = "epoch-a", season = null, entries = [{ id: "c1", r2key: "media/teams/a/clips/c1" }],
  text = JSON.stringify(entries), checksum = createHash("sha256").update(text).digest("hex") } = {}) {
  return db.prepare(`
    INSERT INTO team_clip_manifest_commits(
      team_id, sig, revision, expected_revision, catalog_epoch, expected_season_id,
      manifest_json, checksum, committed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 50)
  `).run(team, sig, revision, expected, epoch, season, text, checksum);
}

function transition(db) {
  db.exec(`
    INSERT INTO team_season_transitions(
      team_id, transition_id, previous_season_id, previous_season_name,
      next_season_id, next_season_name, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision, transitioned_at
    ) VALUES ('a', 't', 'old-season', 'Old', 'new-season', 'New',
              'old-w', 'old-r', 'new-w', 'new-r', 100)
  `);
}

{
  const db = database();
  db.exec("INSERT INTO teams(id, name) VALUES ('c', 'C')");
  assert.throws(() => db.exec("INSERT INTO team_clip_catalogs VALUES ('c', 'epoch-c', 'ready')"), /requires drained legacy writers/);
  db.exec("INSERT INTO team_clip_catalogs VALUES ('c', 'epoch-c', 'building')");
  assert.throws(() => commit(db, { team: "c", epoch: "epoch-c" }), /requires drained legacy writers/);
  db.exec("INSERT INTO team_clip_legacy_writers VALUES ('c', 'writer', 'upload', 1)");
  db.exec("UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = 'c'");
  assert.throws(() => db.exec("UPDATE team_clip_catalogs SET status = 'ready' WHERE team_id = 'c'"), /requires drained legacy writers/);
  assert.throws(() => commit(db, { team: "c", epoch: "epoch-c" }), /requires drained legacy writers/);
  assert.throws(() => db.exec("UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'c'"), /unsafe/);
  db.exec("DELETE FROM team_clip_legacy_writers WHERE team_id = 'c'");
  assert.throws(() => commit(db, { team: "c", epoch: "epoch-c" }), /requires drained legacy writers/, "draining without writers is not frozen");
  db.exec("UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'c'");
  commit(db, { team: "c", epoch: "epoch-c" });
  db.exec("UPDATE team_clip_catalogs SET status = 'ready' WHERE team_id = 'c'");
  assert.equal(db.prepare("SELECT status FROM team_clip_catalogs WHERE team_id = 'c'").get().status, "ready");
  db.close();
}

{
  const db = database();
  assert.throws(() => transition(db), /clip catalog is not ready/, "a missing catalog blocks the transition");
  db.exec("INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('a', 'epoch-a', 'building')");
  commit(db);
  assert.throws(() => transition(db), /clip catalog is not ready/, "an incomplete cutover blocks the transition");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons").get().n, 0);
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "old-w");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_clip_snapshots").get().n, 0);
  db.close();
}

for (const active of [false, true]) {
  const db = database();
  db.exec(`
    INSERT INTO team_clip_catalogs(team_id, epoch, status)
      VALUES ('a', 'epoch-a', 'ready'), ('b', 'epoch-b', 'ready');
  `);
  if (active) db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'old-season', 'Old')");
  const season = active ? "old-season" : null;
  commit(db, { season });
  commit(db, { sig: "signals/motion/jet", revision: "signal-v1", season, entries: [] });
  commit(db, { team: "b", epoch: "epoch-b", entries: [{ id: "other", r2key: "media/teams/b/clips/other" }] });
  transition(db);
  const rows = db.prepare(`
    SELECT archived.sig, archived.revision, version.manifest_json, version.checksum
    FROM team_season_clip_manifests AS archived
    JOIN team_clip_manifest_commits AS version
      ON version.team_id = archived.team_id AND version.sig = archived.sig AND version.revision = archived.revision
    WHERE archived.team_id = 'a' AND archived.season_id = 'old-season' ORDER BY archived.sig
  `).all();
  assert.deepEqual(rows.map((row) => [row.sig, row.revision]), [["play:1", "v1"], ["signals/motion/jet", "signal-v1"]]);
  assert.equal(JSON.parse(rows[0].manifest_json)[0].r2key, "media/teams/a/clips/c1");
  assert.equal(rows[1].manifest_json, "[]", "a tombstone is captured as an exact version");
  assert.equal(db.prepare("SELECT catalog_epoch FROM team_season_clip_snapshots WHERE team_id = 'a'").get().catalog_epoch, "epoch-a");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_clip_manifests WHERE team_id = 'b'").get().n, 0);
  assert.throws(() => commit(db, { revision: "stale", expected: "v1", season }), /season changed/, "a writer from the old season cannot publish after transition");
  commit(db, { revision: "v2", expected: "v1", season: "new-season", entries: [{ id: "new", r2key: "new-key" }] });
  commit(db, { sig: "play:later", revision: "later-v1", season: "new-season" });
  assert.equal(db.prepare("SELECT revision FROM team_season_clip_manifests WHERE team_id = 'a' AND sig = 'play:1'").get().revision, "v1");
  assert.equal(db.prepare("SELECT revision FROM team_clip_manifest_current WHERE team_id = 'a' AND sig = 'play:1'").get().revision, "v2");
  assert.throws(() => db.exec("UPDATE team_clip_manifest_commits SET manifest_json = '[]' WHERE revision = 'v1' AND team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec("DELETE FROM team_clip_manifest_commits WHERE revision = 'v1' AND team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO team_clip_manifest_commits
    SELECT team_id, sig, revision, 'v2', catalog_epoch, 'new-season', '[]',
           checksum, committed_at
    FROM team_clip_manifest_commits WHERE team_id = 'a' AND sig = 'play:1' AND revision = 'v1'
  `), /immutable/, "REPLACE cannot rewrite a historical version");
  assert.throws(() => db.exec("UPDATE team_season_clip_manifests SET revision = 'v2' WHERE team_id = 'a' AND sig = 'play:1'"), /immutable/);
  assert.throws(() => db.exec("DELETE FROM team_season_clip_manifests WHERE team_id = 'a' AND sig = 'play:1'"), /immutable/);
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO team_season_clip_manifests VALUES ('a', 'old-season', 'play:1', 'v2')
  `), /immutable/, "REPLACE cannot change an archived reference");
  assert.throws(() => db.exec(`
    INSERT INTO team_season_clip_manifests VALUES ('a', 'old-season', 'play:later', 'later-v1')
  `), /immutable/, "new references cannot be added to a completed snapshot");
  assert.throws(() => db.exec("DELETE FROM team_season_clip_snapshots WHERE team_id = 'a'"), /immutable/);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

{
  const db = database();
  db.exec(`
    INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('a', 'epoch-a', 'ready');
    INSERT INTO player_quiz_attempts(id, team_id, player_name, authoritative_session_id)
      VALUES ('orphan', 'a', 'Player', 'missing');
  `);
  commit(db);
  assert.throws(() => transition(db), /unattributed quiz session/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_clip_snapshots").get().n, 0, "a later transition failure rolls back the clip snapshot");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_clip_manifests").get().n, 0);
  assert.equal(db.prepare("SELECT revision FROM team_clip_manifest_current").get().revision, "v1");
  db.close();
}

{
  const db = database();
  db.exec("INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('a', 'epoch-a', 'ready')");
  transition(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_clip_snapshots").get().n, 1, "an empty snapshot has a completion marker");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_clip_manifests").get().n, 0);
  commit(db, { sig: "play:late", revision: "late", season: "new-season" });
  assert.throws(() => db.exec(`
    INSERT INTO team_season_clip_manifests VALUES ('a', 'old-season', 'play:late', 'late')
  `), /immutable/, "even an empty snapshot cannot gain later references");
  db.close();
}

{
  const db = database();
  db.exec("INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('a', 'epoch-a', 'building')");
  commit(db);
  assert.throws(() => commit(db, { revision: "conflict", expected: null }), /revision changed/);
  assert.throws(() => commit(db, { revision: "conflict", expected: "v1", epoch: "wrong" }), /epoch changed/);
  assert.throws(() => commit(db, { revision: "conflict", expected: "v1", season: "wrong" }), /season changed/);
  assert.throws(() => commit(db, { revision: "conflict", expected: "v1", text: "{}" }), /CHECK constraint/);
  assert.throws(() => commit(db, { revision: "conflict", expected: "v1", checksum: "bad" }), /CHECK constraint/);
  commit(db, { revision: "v2", expected: "v1", entries: [] });
  assert.throws(() => commit(db, { revision: "v3", expected: "v1" }), /revision changed/, "competing writers cannot overwrite newer revisions");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_clip_manifest_commits").get().n, 2);
  db.close();
}

console.log("season clip catalog: readiness gate, immutable versions, conflicts, and atomic snapshots verified");
