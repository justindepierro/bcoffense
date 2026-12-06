/**
 * The deployment preflight must verify the physical D1 schema, not merely its
 * migration ledger. This test uses an in-memory SQLite database only; it
 * never invokes Wrangler or a remote database.
 */

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  CRITICAL_D1_SCHEMA,
  criticalSchemaProbeSql,
  criticalSchemaProbeStatements,
  formatCriticalSchemaReport,
  parseD1ExecuteJson,
  verifyCriticalSchemaRows,
} from "../scripts/critical-d1-schema.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const migrationsDir = path.join(root, "migrations");
const source = (relativePath) => readFile(new URL(relativePath, `file://${root}/`), "utf8");

const probeSql = criticalSchemaProbeSql();
assert.match(probeSql, /^SELECT\s+'object'\s+AS\s+kind/im, "critical schema probe starts with metadata SELECT");
assert.match(probeSql, /FROM sqlite_master/, "critical schema probe reads sqlite_master");
assert.match(probeSql, /pragma_table_info\('authoritative_quiz_sessions'\)/, "critical schema probe reads authoritative session columns");
assert.match(probeSql, /pragma_table_info\('authoritative_quiz_questions'\)/, "critical schema probe reads authoritative question columns");
assert.match(probeSql, /pragma_table_info\('notification_outbox'\)/, "critical schema probe reads durable notification outbox columns");
assert.match(probeSql, /pragma_table_info\('quiz_assignment_delivery_events'\)/, "critical schema probe reads outbox-keyed homework receipt columns");
assert.match(probeSql, /pragma_table_info\('quiz_assignment_initial_notification_dispatches'\)/, "critical schema probe reads homework initial-dispatch recovery columns");
assert.match(probeSql, /pragma_index_info\('idx_login_attempts_attempted_at'\)/, "critical schema probe reads the login-ledger cleanup index definition");
assert.match(probeSql, /pragma_index_info\('idx_notification_outbox_event_recipient'\)/, "critical schema probe reads notification outbox idempotency index definition");
assert.match(probeSql, /pragma_index_info\('idx_quiz_assignment_delivery_events_outbox'\)/, "critical schema probe reads outbox-keyed homework receipt index definition");
assert.match(probeSql, /pragma_index_info\('idx_quiz_assignment_initial_dispatches_pending'\)/, "critical schema probe reads homework initial-dispatch repair index definition");
assert.match(probeSql, /pragma_index_info\('idx_authoritative_quiz_sessions_active_player'\)/, "critical schema probe reads the active-session index definition");
assert.doesNotMatch(probeSql, /\b(?:ALTER|CREATE|DELETE|DROP|INSERT|REPLACE|UPDATE|VACUUM)\b/i, "critical schema probe contains no write or DDL verb");

const migrations = (await readdir(migrationsDir))
  .filter((name) => /^\d{4}_.+\.sql$/.test(name))
  .sort();
const db = new DatabaseSync(":memory:");
for (const migration of migrations) {
  if (migration.startsWith("0048_")) {
    db.exec(`
      INSERT INTO teams (id, name) VALUES ('existing-team', 'Existing team');
      INSERT INTO users (id, email, display_name, role, team_id)
      VALUES ('existing-player', 'existing@example.test', 'Existing player', 'player', 'existing-team');
      INSERT INTO quiz_assignments (id, team_id, title, items_json)
      VALUES ('existing-homework', 'existing-team', 'Existing homework', '[]');
      INSERT INTO quiz_assignment_recipients (assignment_id, user_id)
      VALUES ('existing-homework', 'existing-player');
      INSERT INTO notification_outbox_events (event_key, team_id, delivery_kind, homework_assignment_id)
      VALUES ('existing-event', 'existing-team', 'quiz_homework', 'existing-homework');
      INSERT INTO notification_outbox (
        id, event_key, team_id, recipient_user_id, delivery_kind, notification_type, title,
        homework_assignment_id, homework_delivery_event_type, state, attempt_count, available_at
      ) VALUES ('existing-delivery', 'existing-event', 'existing-team', 'existing-player',
        'quiz_homework', 'quiz_homework', 'Existing notification', 'existing-homework', 'reminded', 'queued', 2, 120);
      UPDATE notifications SET read_at = 121 WHERE id = 'existing-delivery';
    `);
  }
  db.exec(await readFile(path.join(migrationsDir, migration), "utf8"));
}

const oldDelivery = db.prepare("SELECT event_key, state, attempt_count, available_at FROM notification_outbox WHERE id = 'existing-delivery'").get();
assert.deepEqual({ ...oldDelivery }, { event_key: "existing-event", state: "queued", attempt_count: 2, available_at: 120 });
assert.equal(db.prepare("SELECT read_at FROM notifications WHERE id = 'existing-delivery'").get().read_at, 121);
assert.equal(db.prepare("SELECT COUNT(*) AS receipts FROM quiz_assignment_delivery_events WHERE notification_outbox_id = 'existing-delivery'").get().receipts, 1);
assert.equal(db.prepare("SELECT notification_count FROM quiz_assignment_recipients WHERE assignment_id = 'existing-homework'").get().notification_count, 2);
assert.equal(db.prepare("SELECT homework_assignment_id FROM notification_outbox_events WHERE event_key = 'existing-event'").get().homework_assignment_id, "existing-homework");
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);

const localRows = criticalSchemaProbeStatements().flatMap((statement) => db.prepare(statement).all());
const freshSchemaResult = verifyCriticalSchemaRows(localRows);
assert.equal(freshSchemaResult.ok, true, formatCriticalSchemaReport(freshSchemaResult));
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.tables).includes("authoritative_quiz_sessions"),
  true,
  "critical schema contract names the authoritative session table",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.indexes).includes("idx_authoritative_quiz_questions_unanswered"),
  true,
  "critical schema contract names the authoritative question index",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.indexes).includes("idx_login_attempts_attempted_at"),
  true,
  "critical schema contract names the login-ledger cleanup index",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.tables).includes("notification_outbox"),
  true,
  "critical schema contract names the durable notification outbox table",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.indexes).includes("idx_notification_outbox_event_recipient"),
  true,
  "critical schema contract names the notification outbox idempotency index",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.indexes).includes("idx_quiz_assignment_delivery_events_outbox"),
  true,
  "critical schema contract names the outbox-keyed homework receipt index",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.tables).includes("quiz_assignment_initial_notification_dispatches"),
  true,
  "critical schema contract names the durable homework initial-dispatch marker",
);
assert.equal(
  Object.keys(CRITICAL_D1_SCHEMA.indexes).includes("idx_quiz_assignment_initial_dispatches_pending"),
  true,
  "critical schema contract names the homework initial-dispatch repair index",
);

const parsedRemoteRows = parseD1ExecuteJson(JSON.stringify([{ success: true, results: localRows }]));
assert.equal(
  JSON.stringify(parsedRemoteRows),
  JSON.stringify(localRows),
  "the verifier accepts Wrangler D1 JSON without a remote request",
);

const missingSeasonCutover = verifyCriticalSchemaRows(localRows.filter((row) =>
  !(row.kind === "object" && row.scope === "trigger" && row.name === "season_legacy_media_retention_cutover"),
));
assert.equal(missingSeasonCutover.ok, false, "an applied migration without its atomic cutover trigger blocks deployment");
assert.match(formatCriticalSchemaReport(missingSeasonCutover), /missing trigger season_legacy_media_retention_cutover/);

const missingIndexRows = localRows.filter((row) => !(
  row.kind === "object" && row.scope === "index" && row.name === "idx_authoritative_quiz_sessions_active_player"
));
const missingIndexResult = verifyCriticalSchemaRows(missingIndexRows);
assert.equal(missingIndexResult.ok, false, "a missing authoritative-session index fails closed");
assert.match(
  formatCriticalSchemaReport(missingIndexResult),
  /missing index idx_authoritative_quiz_sessions_active_player/,
  "the failure identifies the missing critical index",
);

const missingLoginCleanupIndexRows = localRows.filter((row) => !(
  row.kind === "object" && row.scope === "index" && row.name === "idx_login_attempts_attempted_at"
));
const missingLoginCleanupIndexResult = verifyCriticalSchemaRows(missingLoginCleanupIndexRows);
assert.equal(missingLoginCleanupIndexResult.ok, false, "a missing login-ledger cleanup index fails closed");
assert.match(
  formatCriticalSchemaReport(missingLoginCleanupIndexResult),
  /missing index idx_login_attempts_attempted_at/,
  "the failure identifies the missing login-ledger cleanup index",
);

const missingOutboxIndexRows = localRows.filter((row) => !(
  row.kind === "object" && row.scope === "index" && row.name === "idx_notification_outbox_event_recipient"
));
const missingOutboxIndexResult = verifyCriticalSchemaRows(missingOutboxIndexRows);
assert.equal(missingOutboxIndexResult.ok, false, "a missing notification outbox idempotency index fails closed");
assert.match(
  formatCriticalSchemaReport(missingOutboxIndexResult),
  /missing index idx_notification_outbox_event_recipient/,
  "the failure identifies the missing notification outbox index",
);

const missingOutboxReceiptIndexRows = localRows.filter((row) => !(
  row.kind === "object" && row.scope === "index" && row.name === "idx_quiz_assignment_delivery_events_outbox"
));
const missingOutboxReceiptIndexResult = verifyCriticalSchemaRows(missingOutboxReceiptIndexRows);
assert.equal(missingOutboxReceiptIndexResult.ok, false, "a missing outbox-keyed homework receipt index fails closed");
assert.match(
  formatCriticalSchemaReport(missingOutboxReceiptIndexResult),
  /missing index idx_quiz_assignment_delivery_events_outbox/,
  "the failure identifies the missing outbox-keyed homework receipt index",
);

const missingHomeworkDispatchIndexRows = localRows.filter((row) => !(
  row.kind === "object" && row.scope === "index" && row.name === "idx_quiz_assignment_initial_dispatches_pending"
));
const missingHomeworkDispatchIndexResult = verifyCriticalSchemaRows(missingHomeworkDispatchIndexRows);
assert.equal(missingHomeworkDispatchIndexResult.ok, false, "a missing homework initial-dispatch repair index fails closed");
assert.match(
  formatCriticalSchemaReport(missingHomeworkDispatchIndexResult),
  /missing index idx_quiz_assignment_initial_dispatches_pending/,
  "the failure identifies the missing homework initial-dispatch repair index",
);

const missingColumnRows = localRows.filter((row) => !(
  row.kind === "column" && row.scope === "authoritative_quiz_sessions" && row.name === "release_revision"
));
const missingColumnResult = verifyCriticalSchemaRows(missingColumnRows);
assert.equal(missingColumnResult.ok, false, "a missing release-pinning column fails closed");
assert.match(
  formatCriticalSchemaReport(missingColumnResult),
  /authoritative_quiz_sessions is missing column\(s\): release_revision/,
  "the failure identifies the missing authoritative column",
);

const [preflight, qualityGate] = await Promise.all([
  source("scripts/cloudflare-preflight.sh"),
  source("scripts/release-quality-gate.sh"),
]);
assert.match(preflight, /critical-d1-schema\.mjs --sql/, "deployment preflight builds the local read-only schema probe");
assert.match(preflight, /d1 execute "\$DATABASE_NAME" --remote --json[\s\\]*--command "\$critical_schema_probe_sql"/, "deployment preflight sends the schema probe through D1 execute read-only mode");
assert.match(preflight, /critical-d1-schema\.mjs --verify/, "deployment preflight verifies returned metadata before deployment");
assert.match(preflight, /sqlite_master\/PRAGMA metadata query/, "deployment preflight documents the metadata-only boundary");
const releaseContractTests = JSON.parse(await source("scripts/release-contract-tests.json"));
assert.match(qualityGate, /--list=scripts\/release-contract-tests\.json/, "release quality gate runs the listed contract tests");
assert(releaseContractTests.includes("tests/critical-d1-schema-contract.test.mjs"), "release quality gate runs the local critical-schema contract");

db.exec(`
  PRAGMA foreign_keys = ON;
  INSERT INTO teams(id, name) VALUES ('season-team-a', 'A'), ('season-team-b', 'B');
  INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('season-team-a', 'workspace-a', 'workspace-key-a', 'checksum', 1);
  INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('season-team-a', 'release-a', 'release-key-a', 'checksum', 1);
  INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES ('season-team-a', 'workspace-a', 'release-a');
  INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
    VALUES ('season-team-a', 'workspace-a', 'release-a');
  INSERT INTO team_seasons(team_id, season_id, name) VALUES ('season-team-a', 's1', 'First season');
  INSERT INTO team_seasons(team_id, season_id, name) VALUES ('season-team-b', 's1', 'Other team');
`);
assert.throws(
  () => db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('season-team-a', 's2', 'Second season')"),
  /UNIQUE constraint failed/,
  "one team cannot have two active seasons",
);
assert.throws(
  () => db.exec("UPDATE team_seasons SET archived_at = 100, workspace_revision = 'workspace-a' WHERE team_id = 'season-team-a' AND season_id = 's1'"),
  /CHECK constraint failed/,
  "an archive must pin both the workspace and player release",
);
assert.throws(
  () => db.exec("UPDATE team_seasons SET archived_at = 100, workspace_revision = 'workspace-a', player_release_revision = 'release-a' WHERE team_id = 'season-team-b' AND season_id = 's1'"),
  /FOREIGN KEY constraint failed/,
  "a season cannot reference another team's workspace",
);
db.exec(`
  UPDATE team_seasons
    SET archived_at = 100, workspace_revision = 'workspace-a', player_release_revision = 'release-a'
    WHERE team_id = 'season-team-a' AND season_id = 's1';
  INSERT INTO team_seasons(team_id, season_id, name) VALUES ('season-team-a', 's2', 'Second season');
`);
assert.deepEqual(
  { ...db.prepare("SELECT workspace_revision, player_release_revision FROM team_workspace_current WHERE team_id = ?").get("season-team-a") },
  { workspace_revision: "workspace-a", player_release_revision: "release-a" },
  "creating and archiving season records does not move the live workspace",
);
db.exec("DELETE FROM team_workspace_current WHERE team_id = 'season-team-a'; DELETE FROM team_player_release_current WHERE team_id = 'season-team-a'");
assert.throws(
  () => db.exec("DELETE FROM team_workspace_release_commits WHERE team_id = 'season-team-a' AND workspace_revision = 'workspace-a' AND player_release_revision = 'release-a'"),
  /FOREIGN KEY constraint failed/,
  "an archived season protects its pinned revision pair even after the live heads move",
);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [], "season foundation preserves foreign-key integrity");

db.exec(`
  INSERT INTO users(id, email, display_name, role, team_id)
    VALUES ('season-player', 'season@example.invalid', 'Season Player', 'player', 'season-team-a');
  INSERT INTO player_quiz_attempts(id, team_id, player_name)
    VALUES ('attempt-a', 'season-team-a', 'Season Player');
  INSERT INTO player_reward_events(id, team_id, player_name)
    VALUES ('reward-a', 'season-team-a', 'Season Player');
  INSERT INTO player_helmet_stickers(id, team_id, player_name)
    VALUES ('sticker-a', 'season-team-a', 'Season Player');
  INSERT INTO authoritative_quiz_sessions(
    id, team_id, user_id, player_name, source_type, source_id, source_title,
    release_revision, start_key, question_count, expires_at
  ) VALUES ('session-a', 'season-team-a', 'season-player', 'Season Player',
    'script', 'source', 'Practice', 'release-a', 'start-key', 1, 200);
`);
for (const [table, column, id] of [
  ["team_season_quiz_attempts", "attempt_id", "attempt-a"],
  ["team_season_reward_events", "reward_id", "reward-a"],
  ["team_season_helmet_stickers", "sticker_id", "sticker-a"],
  ["team_season_quiz_sessions", "session_id", "session-a"],
]) {
  assert.equal(db.prepare(`SELECT season_id FROM ${table} WHERE team_id = ? AND ${column} = ?`).get("season-team-a", id).season_id, "s2", `${table} automatically records the active season`);
  db.prepare(`UPDATE ${table} SET season_id = ? WHERE team_id = ? AND ${column} = ?`).run("s1", "season-team-a", id);
}
assert.throws(
  () => db.exec("INSERT INTO team_season_quiz_attempts VALUES ('season-team-a', 'attempt-a', 's2')"),
  /UNIQUE constraint failed/,
  "a quiz attempt cannot belong to two seasons",
);
assert.throws(
  () => db.exec("INSERT INTO team_season_reward_events VALUES ('season-team-b', 'reward-a', 's1')"),
  /FOREIGN KEY constraint failed/,
  "history attribution cannot reference another team's record",
);
assert.throws(
  () => db.exec("UPDATE team_season_helmet_stickers SET season_id = 'missing' WHERE team_id = 'season-team-a' AND sticker_id = 'sticker-a'"),
  /FOREIGN KEY constraint failed/,
  "history attribution requires a season belonging to the team",
);
assert.throws(
  () => db.exec("DELETE FROM team_seasons WHERE team_id = 'season-team-a' AND season_id = 's1'"),
  /FOREIGN KEY constraint failed/,
  "an attributed season cannot be deleted while history refers to it",
);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [], "history attribution preserves foreign-key integrity");

db.close();

const upgradeDb = new DatabaseSync(":memory:");
for (const migration of migrations.filter((name) => name < "0033_season_workspace_foundation.sql")) {
  upgradeDb.exec(await readFile(path.join(migrationsDir, migration), "utf8"));
}
upgradeDb.exec(`
  PRAGMA foreign_keys = ON;
  INSERT INTO teams(id, name) VALUES ('existing-team', 'Existing');
  INSERT INTO users(id, email, display_name, role, team_id)
    VALUES ('existing-player', 'player@example.invalid', 'Player', 'player', 'existing-team');
  INSERT INTO roster_players(id, team_id, display_name) VALUES ('roster-player', 'existing-team', 'Player');
  INSERT INTO player_quiz_attempts(id, team_id, player_name, total_points)
    VALUES ('existing-attempt', 'existing-team', 'Player', 10);
  INSERT INTO play_threads(id, team_id, play_id) VALUES ('existing-thread', 'existing-team', 'play-1');
  INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at)
    VALUES ('existing-team', 'play:1', 'diagram', 'v1', 'diagram-key', 1, 'image/png', 'checksum', 'date');
  INSERT INTO media_cleanup_candidates(team_id, r2_key, first_seen_at, last_seen_at, status)
    VALUES ('existing-team', 'diagram-key', 1, 1, 'pending');
  INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('existing-team', 'workspace', 'workspace-key', 'checksum', 1);
  INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
    VALUES ('existing-team', 'release', 'release-key', 'checksum', 1);
  INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
    VALUES ('existing-team', 'workspace', 'release');
  INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
    VALUES ('existing-team', 'workspace', 'release');
`);
upgradeDb.exec(await readFile(path.join(migrationsDir, "0033_season_workspace_foundation.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0034_season_player_history_foundation.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0035_season_transition_transaction.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0036_season_clip_catalog_foundation.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0037_season_diagram_write_fence.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0038_clip_legacy_writer_barrier.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0039_clip_catalog_drain_guard.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0040_season_transition_receipts.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0041_reviewed_season_diagram_copy.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0042_reviewed_season_clip_copy.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0043_season_legacy_media_retention.sql"), "utf8"));
upgradeDb.exec(await readFile(path.join(migrationsDir, "0044_repair_season_diagram_writes.sql"), "utf8"));
for (const table of ["teams", "users", "roster_players", "player_quiz_attempts", "play_threads", "team_media_manifests", "team_workspace_current", "team_player_release_current"]) {
  assert.equal(upgradeDb.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 1, `migration retains existing ${table} rows`);
}
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_seasons").get().count, 0, "migration does not infer a season or start a reset");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_season_quiz_attempts").get().count, 0, "migration leaves existing history unassigned");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_season_transitions").get().count, 0, "migration does not initiate a season transition");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_season_legacy_media_retention").get().count, 0, "migration does not initiate a legacy-media cutover");
assert.ok(upgradeDb.prepare("PRAGMA table_info(team_season_transitions)").all().some((column) =>
  column.name === "intent_checksum"), "transition receipt migration is present after upgrade");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_season_diagram_snapshots").get().count, 0, "migration does not infer a media archive");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_clip_catalogs").get().count, 0, "migration does not declare any clip catalog ready or infer media ownership");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_season_clip_snapshots").get().count, 0, "migration does not infer a clip archive");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_season_diagram_writes").get().count, 0, "migration does not fabricate diagram write receipts");
assert.ok(upgradeDb.prepare("PRAGMA table_info(team_season_diagram_writes)").all().some((column) =>
  column.name === "workspace_revision" && column.notnull === 1), "diagram writes require the checked workspace head");
assert.equal(upgradeDb.prepare("SELECT state FROM team_clip_legacy_write_controls WHERE team_id = 'existing-team'").get().state, "open", "existing teams retain legacy clip writes until deliberately drained");
assert.equal(upgradeDb.prepare("SELECT COUNT(*) AS count FROM team_clip_legacy_writers").get().count, 0, "migration does not fabricate in-flight writers");
assert.equal(upgradeDb.prepare("SELECT status FROM media_cleanup_candidates WHERE team_id = 'existing-team'").get().status, "pending", "migration alone does not alter media cleanup evidence");
upgradeDb.exec("UPDATE team_media_manifests SET version = 'v2' WHERE team_id = 'existing-team' AND media_id = 'play:1'");
assert.equal(upgradeDb.prepare("SELECT version FROM team_media_manifests WHERE team_id = 'existing-team' AND media_id = 'play:1'").get().version, "v2",
  "legacy diagram writes remain available before a season starts");
assert.deepEqual(upgradeDb.prepare("PRAGMA foreign_key_check").all(), [], "upgrade preserves foreign-key integrity");
upgradeDb.close();

// Production once recorded 0037 as applied while keeping an earlier
// team_season_diagram_writes without workspace_revision, so every season
// diagram commit failed. The probe must catch that shape and 0044 must repair it.
const driftDb = new DatabaseSync(":memory:");
for (const migration of migrations.filter((name) => name < "0044_")) {
  driftDb.exec(await readFile(path.join(migrationsDir, migration), "utf8"));
}
driftDb.exec(`
  DROP TABLE team_season_diagram_writes;
  CREATE TABLE team_season_diagram_writes (
    team_id TEXT NOT NULL REFERENCES teams(id),
    write_id TEXT NOT NULL CHECK (length(trim(write_id)) > 0),
    season_id TEXT NOT NULL CHECK (length(trim(season_id)) > 0),
    media_id TEXT NOT NULL CHECK (length(trim(media_id)) > 0),
    operation TEXT NOT NULL CHECK (operation IN ('put', 'delete')),
    expected_version TEXT, version TEXT, r2_key TEXT, size INTEGER, content_type TEXT,
    checksum TEXT, uploaded_at TEXT, uploaded_by TEXT,
    PRIMARY KEY (team_id, write_id)
  );
`);
const seasonDiagramCommitSql = `INSERT INTO team_season_diagram_writes (
  team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version,
  version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE 1 = 0`;
const driftProbe = verifyCriticalSchemaRows(criticalSchemaProbeStatements().flatMap((statement) => driftDb.prepare(statement).all()));
assert.equal(driftProbe.ok, false, "deployment probe rejects a diagram write table without workspace_revision");
assert.throws(() => driftDb.prepare(seasonDiagramCommitSql), /workspace_revision/, "drifted table reproduces the production commit failure");
driftDb.exec(await readFile(path.join(migrationsDir, "0044_repair_season_diagram_writes.sql"), "utf8"));
// The repaired database must also receive every migration after the repair
// before the full critical probe can be expected to pass.
for (const migration of migrations.filter((name) => name > "0044_z")) {
  driftDb.exec(await readFile(path.join(migrationsDir, migration), "utf8"));
}
const repairedProbe = verifyCriticalSchemaRows(criticalSchemaProbeStatements().flatMap((statement) => driftDb.prepare(statement).all()));
assert.equal(repairedProbe.ok, true, formatCriticalSchemaReport(repairedProbe));
assert.doesNotThrow(() => driftDb.prepare(seasonDiagramCommitSql), "repaired table accepts the season diagram commit statement");
assert.match(
  driftDb.prepare("SELECT sql FROM sqlite_master WHERE name = 'season_diagram_write_validate'").get().sql,
  /Diagram workspace changed/,
  "repaired validate trigger rechecks the published workspace head",
);
assert.deepEqual(driftDb.prepare("PRAGMA foreign_key_check").all(), [], "repair preserves foreign-key integrity");
driftDb.close();

console.log("critical D1 schema contract: fresh schema and read-only deployment probe verified");
