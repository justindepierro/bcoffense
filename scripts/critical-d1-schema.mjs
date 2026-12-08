/**
 * Read-only contract for the D1 tables that protect authentication and
 * server-authoritative quiz scoring. The deploy preflight asks D1 for only
 * sqlite_master/PRAGMA metadata, then uses this module to fail closed when a
 * migration ledger says "applied" but the required physical schema is absent
 * or incomplete.
 */

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CRITICAL_D1_SCHEMA = Object.freeze({
  tables: Object.freeze({
    login_attempts: Object.freeze(["id", "ip_addr", "username", "success", "attempted_at"]),
    account_session_state: Object.freeze(["user_id", "invalid_before", "updated_at"]),
    account_session_epochs: Object.freeze(["user_id", "session_epoch", "updated_at"]),
    staff_access: Object.freeze(["user_id", "team_id", "permissions_json", "updated_at"]),
    team_clip_legacy_write_controls: Object.freeze(["team_id", "state"]),
    team_clip_legacy_writers: Object.freeze(["team_id", "write_id", "operation", "started_at"]),
    team_season_diagram_writes: Object.freeze([
      "team_id", "write_id", "season_id", "workspace_revision", "media_id", "operation",
      "expected_version", "version", "r2_key", "size", "content_type", "checksum",
      "uploaded_at", "uploaded_by",
    ]),
    team_season_legacy_media_retention: Object.freeze([
      "team_id", "transition_id", "source_season_id", "workspace_revision",
      "player_release_revision", "catalog_epoch", "policy", "retained_at",
    ]),
    team_tutorial_videos: Object.freeze([
      "team_id", "media_id", "stream_uid", "label", "orientation",
      "duration_seconds", "width", "height", "status", "error_detail",
      "created_by", "created_at", "updated_at", "ready_at",
    ]),
    team_player_release_media_index: Object.freeze([
      "team_id", "release_revision", "part", "part_count", "kind", "ids_json", "content_hash", "inner_revision",
    ]),
    player_quiz_attempts: Object.freeze(["id", "team_id", "user_id", "score_origin", "authoritative_session_id"]),
    player_reward_events: Object.freeze(["id", "team_id", "user_id", "reward_origin"]),
    player_helmet_stickers: Object.freeze(["id", "team_id", "user_id", "sticker_origin"]),
    authoritative_quiz_sessions: Object.freeze([
      "id", "team_id", "user_id", "player_name", "source_type", "source_id", "source_title",
      "release_revision", "start_key", "status", "question_count", "score", "total_points",
      "answered_count", "correct_count", "wrong_count", "percent", "date_key", "week_key",
      "attempt_id", "started_at", "expires_at", "completed_at", "updated_at", "required_score",
    ]),
    authoritative_quiz_questions: Object.freeze([
      "session_id", "ordinal", "prompt_json", "choices_json", "correct_choice_id",
      "answered_choice_id", "answered_at", "is_correct",
    ]),
    notification_outbox: Object.freeze([
      "id", "event_key", "team_id", "recipient_user_id", "delivery_kind",
      "notification_type", "title", "body", "deep_link", "tag",
      "homework_assignment_id", "homework_delivery_event_type", "state", "attempt_count", "available_at",
      "lease_token", "lease_expires_at", "last_error", "push_sent", "push_total",
      "created_at", "queued_at", "delivered_at", "cancelled_at", "dead_at", "updated_at",
    ]),
    notification_outbox_events: Object.freeze([
      "event_key", "team_id", "delivery_kind", "homework_assignment_id", "created_at", "updated_at",
    ]),
    discussion_comment_reviews: Object.freeze(["post_id", "reviewed_by", "reviewed_at"]),
    discussion_notification_events: Object.freeze(["event_key", "post_id", "event_type", "created_at", "processed_at", "retry_at"]),
    team_announcements: Object.freeze(["team_id", "id", "body", "created_at", "processed_at", "retry_at"]),
    teams: Object.freeze(["id", "time_zone"]),
    team_stream_scheduled_posts: Object.freeze([
      "team_id", "season_id", "id", "author_user_id", "author_name", "payload_json", "preview_text", "notify_team",
      "time_zone", "publish_at", "retry_at", "revision", "status", "error_code", "creation_digest",
    ]),
    team_stream_reminders: Object.freeze([
      "id", "team_id", "post_id", "kind", "send_at", "deadline_at", "time_zone",
      "target_revision", "target_date", "status", "retry_at", "review_play_ids_json",
      "release_revision", "created_at", "processed_at",
    ]),
    team_stream_posts: Object.freeze([
      "team_id", "season_id", "id", "author_key", "author_name", "body", "play_ids_json", "mentions_json", "created_at", "notify_team",
      "tags_json", "tag_recipients_json", "revision", "edited_at", "edit_operation_id", "edit_digest", "edit_notify_team", "publish_digest", "event_json",
      "tutorials_json", "tutorial_only", "requires_acknowledgment", "play_review_json", "poll_json", "body_format_json",
      "withdrawn_at", "visibility_revision", "audience_json", "post_to_bulletin", "attachments_json", "attachment_only",
    ]),
    team_stream_post_edit_receipts: Object.freeze(["team_id", "post_id", "operation_id", "input_digest", "revision", "edited_at"]),
    team_stream_post_acknowledgments: Object.freeze(["team_id", "post_id", "player_id", "post_revision", "acknowledged_at"]),
    team_stream_play_review_completions: Object.freeze(["team_id", "post_id", "review_version", "player_id", "play_id", "completed_at"]),
    team_stream_poll_votes: Object.freeze(["team_id", "post_id", "player_id", "option_index", "revision", "operation_id", "updated_at"]),
    team_stream_poll_vote_receipts: Object.freeze(["team_id", "post_id", "player_id", "operation_id", "option_index", "revision"]),
    team_event_rsvps: Object.freeze(["team_id", "post_id", "player_id", "status", "event_sequence", "revision", "operation_id", "updated_at"]),
    team_event_rsvp_receipts: Object.freeze(["team_id", "post_id", "player_id", "operation_id", "status", "event_sequence", "revision"]),
    team_calendar_subscriptions: Object.freeze(["team_id", "version"]),
    team_stream_pins: Object.freeze(["team_id", "season_id", "post_id", "revision"]),
    team_stream_reactions: Object.freeze(["team_id", "post_id", "actor_key", "reaction"]),
    team_stream_saved_posts: Object.freeze(["team_id", "post_id", "actor_key", "saved_at"]),
    team_stream_conversation_preferences: Object.freeze(["team_id", "post_id", "user_id", "preference", "changed_at_ms", "change_token"]),
    team_stream_attachments: Object.freeze([
      "team_id", "id", "season_id", "author_key", "name", "content_type", "byte_size", "checksum", "created_at", "ready_at",
    ]),
    team_stream_messages: Object.freeze([
      "team_id", "post_id", "id", "parent_id", "kind", "author_id", "author_name", "author_role", "body", "play_id",
      "play_label", "created_at", "updated_at", "moderation_status", "mod_reason", "reviewed_by", "reviewed_at",
      "understood_at", "understood_reply_id", "tags_json", "tag_recipients_json", "tutorials_json", "tutorial_only",
    ]),
    team_stream_notification_events: Object.freeze([
      "event_key", "team_id", "post_id", "message_id", "event_type", "created_at", "processed_at", "retry_at",
      "conversation_at_ms", "conversation_same_tick_tokens_json",
    ]),
    quiz_assignments: Object.freeze(["id", "team_id", "verification_mode"]),
    quiz_assignment_recipients: Object.freeze([
      "assignment_id", "user_id", "verified_completed_at", "verified_best_percent", "verified_attempts_count",
    ]),
    quiz_assignment_delivery_events: Object.freeze([
      "id", "assignment_id", "user_id", "event_type", "created_at", "notification_outbox_id",
    ]),
    quiz_assignment_initial_notification_dispatches: Object.freeze([
      "assignment_id", "team_id", "event_key", "payload_fingerprint", "state",
      "outbox_persisted_at", "created_at", "updated_at",
    ]),
  }),
  triggers: Object.freeze({
    season_diagram_write_validate: "team_season_diagram_writes",
    season_diagram_write_commit: "team_season_diagram_writes",
    season_legacy_media_retention_validate: "team_season_legacy_media_retention",
    season_legacy_media_retention_cutover: "team_season_legacy_media_retention",
    season_legacy_media_retention_immutable_update: "team_season_legacy_media_retention",
    season_legacy_media_retention_immutable_delete: "team_season_legacy_media_retention",
    trg_notification_outbox_insert_notification: "notification_outbox",
    trg_notification_outbox_insert_homework_receipt: "notification_outbox",
    trg_notification_outbox_delete_notification: "notification_outbox",
    trg_notification_outbox_reminder_receipt: "quiz_assignment_delivery_events",
    team_stream_notify_post: "team_stream_posts",
    team_stream_record_scheduled_publish: "team_stream_posts",
    team_stream_record_post_edit: "team_stream_posts",
    team_stream_unpin_withdrawn: "team_stream_posts",
    team_stream_keep_published_audience: "team_stream_posts",
    team_stream_require_scheduled_audience: "team_stream_posts",
    team_stream_cancel_obsolete_reminders: "team_stream_posts",
    team_event_rsvp_record_insert: "team_event_rsvps",
    team_event_rsvp_record_update: "team_event_rsvps",
    team_stream_poll_vote_record_insert: "team_stream_poll_votes",
    team_stream_poll_vote_record_update: "team_stream_poll_votes",
    team_stream_notify_message: "team_stream_messages",
    team_stream_notify_approved_message: "team_stream_messages",
  }),
  indexes: Object.freeze({
    idx_team_announcements_pending: Object.freeze({ table: "team_announcements", columns: Object.freeze(["retry_at", "created_at"]) }),
    idx_team_stream_scheduled_due: Object.freeze({ table: "team_stream_scheduled_posts", columns: Object.freeze(["publish_at", "retry_at", "team_id", "id"]),
      where: "where status = 'scheduled'" }),
    idx_team_stream_scheduled_queue: Object.freeze({ table: "team_stream_scheduled_posts", columns: Object.freeze(["team_id", "season_id", "publish_at", "id"]),
      where: "where status in ('scheduled', 'blocked')" }),
    idx_team_stream_reminders_due: Object.freeze({ table: "team_stream_reminders", columns: Object.freeze(["send_at", "retry_at", "id"]),
      where: "where status = 'scheduled'" }),
    idx_team_stream_reminders_active_kind: Object.freeze({ table: "team_stream_reminders", columns: Object.freeze(["team_id", "post_id", "kind"]),
      unique: true, where: "where status = 'scheduled'" }),
    idx_team_stream_reminders_post: Object.freeze({ table: "team_stream_reminders", columns: Object.freeze(["team_id", "post_id", "created_at", "id"]) }),
    idx_team_stream_posts_recent: Object.freeze({ table: "team_stream_posts", columns: Object.freeze(["team_id", "season_id", "created_at", "id"]) }),
    idx_team_stream_bulletin_recent: Object.freeze({
      table: "team_stream_posts", columns: Object.freeze(["team_id", "season_id", "created_at", "id"]),
      where: "where post_to_bulletin = 1 and withdrawn_at is null",
    }),
    idx_team_stream_withdrawn_recent: Object.freeze({
      table: "team_stream_posts", columns: Object.freeze(["team_id", "season_id", "withdrawn_at", "id"]), where: "where withdrawn_at is not null",
    }),
    idx_team_stream_calendar_events: Object.freeze({
      table: "team_stream_posts", columns: Object.freeze(["team_id", "season_id"]), where: "where event_json is not null",
    }),
    idx_team_calendar_subscription_version: Object.freeze({
      table: "team_calendar_subscriptions", columns: Object.freeze(["version"]), unique: true,
    }),
    idx_team_stream_attachments_author_created: Object.freeze({
      table: "team_stream_attachments", columns: Object.freeze(["team_id", "author_key", "created_at"]),
    }),
    idx_team_stream_conversation_preferences_followers: Object.freeze({
      table: "team_stream_conversation_preferences", columns: Object.freeze(["team_id", "post_id", "changed_at_ms"]),
      where: "where preference = 'follow'",
    }),
    idx_team_stream_saved_posts_recent: Object.freeze({
      table: "team_stream_saved_posts", columns: Object.freeze(["team_id", "actor_key", "saved_at", "post_id"]),
    }),
    idx_team_stream_notification_events_pending: Object.freeze({ table: "team_stream_notification_events", columns: Object.freeze(["retry_at", "created_at", "event_key"]) }),
    idx_login_attempts_ip: Object.freeze({ table: "login_attempts", columns: Object.freeze(["ip_addr", "attempted_at"]) }),
    idx_login_attempts_user: Object.freeze({ table: "login_attempts", columns: Object.freeze(["username", "attempted_at"]) }),
    idx_login_attempts_attempted_at: Object.freeze({ table: "login_attempts", columns: Object.freeze(["attempted_at"]) }),
    idx_account_session_state_invalid_before: Object.freeze({
      table: "account_session_state", columns: Object.freeze(["invalid_before"]),
    }),
    idx_staff_access_team_updated: Object.freeze({ table: "staff_access", columns: Object.freeze(["team_id", "updated_at"]) }),
    idx_player_quiz_attempts_authoritative_session: Object.freeze({
      table: "player_quiz_attempts",
      columns: Object.freeze(["team_id", "authoritative_session_id"]),
      unique: true,
      where: "where authoritative_session_id is not null",
    }),
    idx_player_quiz_attempts_verified_week: Object.freeze({
      table: "player_quiz_attempts", columns: Object.freeze(["team_id", "score_origin", "week_key"]),
    }),
    idx_player_reward_events_verified_week: Object.freeze({
      table: "player_reward_events", columns: Object.freeze(["team_id", "reward_origin", "week_key"]),
    }),
    idx_player_helmet_stickers_verified_week: Object.freeze({
      table: "player_helmet_stickers", columns: Object.freeze(["team_id", "sticker_origin", "week_key"]),
    }),
    idx_authoritative_quiz_sessions_active_player: Object.freeze({
      table: "authoritative_quiz_sessions",
      columns: Object.freeze(["team_id", "user_id"]),
      unique: true,
      where: "where status = 'active'",
    }),
    idx_authoritative_quiz_sessions_player_recent: Object.freeze({
      table: "authoritative_quiz_sessions", columns: Object.freeze(["team_id", "user_id", "started_at"]),
    }),
    idx_authoritative_quiz_questions_unanswered: Object.freeze({
      table: "authoritative_quiz_questions", columns: Object.freeze(["session_id", "answered_choice_id", "ordinal"]),
    }),
    idx_notification_outbox_event_recipient: Object.freeze({
      table: "notification_outbox", columns: Object.freeze(["event_key", "recipient_user_id"]), unique: true,
    }),
    idx_notification_outbox_due: Object.freeze({
      table: "notification_outbox", columns: Object.freeze(["state", "available_at", "created_at"]),
    }),
    idx_notification_outbox_lease: Object.freeze({
      table: "notification_outbox", columns: Object.freeze(["state", "lease_expires_at"]),
    }),
    idx_discussion_notification_events_pending: Object.freeze({
      table: "discussion_notification_events", columns: Object.freeze(["retry_at", "created_at", "event_key"]),
      where: "where processed_at is null",
    }),
    idx_discussion_notification_events_post: Object.freeze({
      table: "discussion_notification_events", columns: Object.freeze(["post_id", "event_type"]),
    }),
    idx_quiz_assignment_delivery_events_outbox: Object.freeze({
      table: "quiz_assignment_delivery_events",
      columns: Object.freeze(["notification_outbox_id"]),
      unique: true,
      where: "where notification_outbox_id is not null",
    }),
    idx_quiz_assignment_initial_dispatches_pending: Object.freeze({
      table: "quiz_assignment_initial_notification_dispatches",
      columns: Object.freeze(["team_id", "state", "created_at"]),
    }),
    idx_team_tutorial_videos_media: Object.freeze({
      table: "team_tutorial_videos", columns: Object.freeze(["team_id", "media_id"]),
    }),
    idx_team_tutorial_videos_uid: Object.freeze({
      table: "team_tutorial_videos", columns: Object.freeze(["stream_uid"]),
    }),
  }),
});

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function normalizeDefinition(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isExactList(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * SELECT-only metadata statements suitable for `wrangler d1 execute --remote`.
 * `pragma_*` table-valued functions are SQLite metadata readers, not writes.
 * Keep them as separate statements: remote D1 limits the number of terms in
 * one compound SELECT, while Wrangler safely returns one result batch per
 * statement.
 */
export function criticalSchemaProbeStatements() {
  const tableNames = Object.keys(CRITICAL_D1_SCHEMA.tables);
  const indexNames = Object.keys(CRITICAL_D1_SCHEMA.indexes);
  const triggerNames = Object.keys(CRITICAL_D1_SCHEMA.triggers);
  const statements = [
    `SELECT 'object' AS kind, type AS scope, name, COALESCE(tbl_name, '') AS detail, COALESCE(sql, '') AS definition
       FROM sqlite_master
      WHERE (type = 'table' AND name IN (${tableNames.map(sqlString).join(", ")}))
         OR (type = 'index' AND name IN (${indexNames.map(sqlString).join(", ")}))
         OR (type = 'trigger' AND name IN (${triggerNames.map(sqlString).join(", ")}))`,
    ...tableNames.map((table) =>
      `SELECT 'column' AS kind, ${sqlString(table)} AS scope, name, '' AS detail, '' AS definition
         FROM pragma_table_info(${sqlString(table)})`,
    ),
    ...indexNames.map((index) =>
      `SELECT 'index_column' AS kind, ${sqlString(index)} AS scope, name, CAST(seqno AS TEXT) AS detail, '' AS definition
         FROM pragma_index_info(${sqlString(index)})`,
    ),
  ];
  return statements;
}

export function criticalSchemaProbeSql() {
  return `${criticalSchemaProbeStatements().join(";\n")};`;
}

/** Parse the JSON shape returned by `wrangler d1 execute --json`. */
export function parseD1ExecuteJson(input) {
  const payload = typeof input === "string" ? JSON.parse(input) : input;
  const batches = Array.isArray(payload) ? payload : [payload];
  if (!batches.length || !batches.every((batch) => batch && typeof batch === "object")) {
    throw new Error("D1 schema probe returned an invalid response.");
  }

  const rows = [];
  for (const batch of batches) {
    if (batch.success === false) {
      throw new Error("D1 schema probe reported an unsuccessful query.");
    }
    if (!Array.isArray(batch.results)) {
      throw new Error("D1 schema probe returned no result rows.");
    }
    rows.push(...batch.results);
  }
  return rows;
}

/** Verify all critical objects without ever mutating the inspected database. */
export function verifyCriticalSchemaRows(rows) {
  if (!Array.isArray(rows)) return { ok: false, issues: ["D1 schema probe rows are invalid."] };

  const objects = new Map();
  const columns = new Map();
  const indexColumns = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const kind = String(row.kind || "");
    const scope = String(row.scope || "");
    const name = String(row.name || "");
    if (!scope || !name) continue;
    if (kind === "object") objects.set(`${scope}:${name}`, row);
    if (kind === "column") {
      if (!columns.has(scope)) columns.set(scope, new Set());
      columns.get(scope).add(name);
    }
    if (kind === "index_column") {
      if (!indexColumns.has(scope)) indexColumns.set(scope, []);
      indexColumns.get(scope).push({ name, sequence: Number(row.detail) });
    }
  }

  const issues = [];
  for (const [table, requiredColumns] of Object.entries(CRITICAL_D1_SCHEMA.tables)) {
    if (!objects.has(`table:${table}`)) {
      issues.push(`missing table ${table}`);
      continue;
    }
    const actualColumns = columns.get(table) || new Set();
    const missingColumns = requiredColumns.filter((column) => !actualColumns.has(column));
    if (missingColumns.length) issues.push(`table ${table} is missing column(s): ${missingColumns.join(", ")}`);
  }

  for (const [index, expected] of Object.entries(CRITICAL_D1_SCHEMA.indexes)) {
    const object = objects.get(`index:${index}`);
    if (!object) {
      issues.push(`missing index ${index}`);
      continue;
    }
    if (String(object.detail || "") !== expected.table) {
      issues.push(`index ${index} is attached to ${String(object.detail || "unknown")}, expected ${expected.table}`);
    }
    const actualColumns = (indexColumns.get(index) || [])
      .sort((left, right) => left.sequence - right.sequence)
      .map((column) => column.name);
    if (!isExactList(actualColumns, expected.columns)) {
      issues.push(`index ${index} has columns (${actualColumns.join(", ") || "none"}), expected (${expected.columns.join(", ")})`);
    }
    const definition = normalizeDefinition(object.definition);
    if (expected.unique && !definition.startsWith("create unique index")) {
      issues.push(`index ${index} must be unique`);
    }
    if (expected.where && !definition.includes(expected.where)) {
      issues.push(`index ${index} is missing predicate ${expected.where}`);
    }
  }

  for (const [trigger, table] of Object.entries(CRITICAL_D1_SCHEMA.triggers)) {
    const object = objects.get(`trigger:${trigger}`);
    if (!object) issues.push(`missing trigger ${trigger}`);
    else if (String(object.detail || "") !== table) {
      issues.push(`trigger ${trigger} is attached to ${String(object.detail || "unknown")}, expected ${table}`);
    }
  }

  return { ok: issues.length === 0, issues };
}

export function formatCriticalSchemaReport(result) {
  if (result?.ok) {
    return `Critical D1 schema probe passed: ${Object.keys(CRITICAL_D1_SCHEMA.tables).length} tables, ${Object.keys(CRITICAL_D1_SCHEMA.indexes).length} indexes and ${Object.keys(CRITICAL_D1_SCHEMA.triggers).length} triggers match.`;
  }
  const issues = Array.isArray(result?.issues) && result.issues.length
    ? result.issues
    : ["unknown schema verification failure"];
  return `Critical D1 schema probe failed:\n${issues.map((issue) => `- ${issue}`).join("\n")}`;
}

async function runCli() {
  const command = process.argv[2];
  if (command === "--sql") {
    process.stdout.write(`${criticalSchemaProbeSql()}\n`);
    return;
  }
  if (command === "--verify") {
    let payload = "";
    for await (const chunk of process.stdin) payload += chunk;
    const result = verifyCriticalSchemaRows(parseD1ExecuteJson(payload));
    const report = formatCriticalSchemaReport(result);
    if (result.ok) process.stdout.write(`${report}\n`);
    else {
      process.stderr.write(`${report}\n`);
      process.exitCode = 1;
    }
    return;
  }
  process.stderr.write("Usage: node scripts/critical-d1-schema.mjs --sql | --verify\n");
  process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((error) => {
    process.stderr.write(`Critical D1 schema probe failed: ${error?.message || error}\n`);
    process.exitCode = 1;
  });
}
