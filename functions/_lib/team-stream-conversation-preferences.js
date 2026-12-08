import { ensureNotificationUser } from "./d1-notifications.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { TeamStreamError } from "./team-stream-errors.js";
import { assertTeamStreamScope } from "./team-stream.js";

const PREFERENCES = new Set(["default", "follow", "mute"]);
const AVAILABLE_POST = `post.team_id = ? AND post.id = ? AND post.season_id IS ?
  AND post.withdrawn_at IS NULL AND post.post_to_bulletin = 1
  AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = post.team_id AND archived_at IS NULL)
  AND (? = 1 OR ${teamStreamPlayerAudienceSql("post.audience_json", "actor.id")})`;
const ACTIVE_ACCOUNT = "actor.role = ? AND actor.status = 'active' AND (actor.id = ? OR actor.email = ?)";
const CLOCK_MILLISECONDS = "CAST(round(unixepoch('subsec') * 1000) AS INTEGER)";

export function hasPersonalTeamStreamConversations(session) {
  // The legacy player login is shared. Staff have individual notification IDs,
  // including lazily provisioned rows for the legacy staff accounts.
  return session.role !== "player" || Boolean(session.d1UserId);
}

function requirePersonalAccount(session) {
  if (!hasPersonalTeamStreamConversations(session)) {
    throw new TeamStreamError("Sign in with your personal account to manage conversation updates.", 403, "stream_conversation_account_required");
  }
}

function accountBinds(session, userId = session.d1UserId || null) {
  return [session.role, userId, userId ? null : `${session.username}@bcoffense.internal`];
}

function postBinds(session, scope, postId) {
  return [session.teamId, postId, scope.seasonId, Number(session.role !== "player")];
}

function readPreferenceStatement(db, session, scope, postId, userId = session.d1UserId || null) {
  return db.prepare(`SELECT COALESCE(preference.preference, 'default') AS preference
    FROM team_stream_posts post
    LEFT JOIN users actor ON actor.team_id = post.team_id AND ${ACTIVE_ACCOUNT}
    LEFT JOIN team_stream_conversation_preferences preference
      ON preference.team_id = post.team_id AND preference.post_id = post.id AND preference.user_id = actor.id
    WHERE ${AVAILABLE_POST} AND (? IS NULL OR actor.id IS NOT NULL)`)
    .bind(...accountBinds(session, userId), ...postBinds(session, scope, postId), userId);
}

function formatPreference(row, scope, postId) {
  if (!row) {
    throw new TeamStreamError("This Bulletin Board post or its link is unavailable.", 404, "stream_post_unavailable");
  }
  return { postId, seasonId: scope.seasonId, conversationPreference: row.preference };
}

export async function readTeamStreamConversationPreference(db, session, scope, postId) {
  requirePersonalAccount(session);
  const row = await readPreferenceStatement(db, session, scope, postId).first();
  await assertTeamStreamScope(db, session.teamId, scope, false);
  return formatPreference(row, scope, postId);
}

export async function readTeamStreamConversationPreferences(db, session, posts) {
  if (!hasPersonalTeamStreamConversations(session)) return new Map();
  const ids = posts.filter((post) => post.post_to_bulletin !== 0 && post.withdrawn_at === null).map(({ id }) => id);
  if (!ids.length) return new Map();
  const { results } = await db.prepare(`SELECT preference.post_id, preference.preference
    FROM team_stream_conversation_preferences preference
    JOIN users actor ON actor.id = preference.user_id AND actor.team_id = preference.team_id AND ${ACTIVE_ACCOUNT}
    WHERE preference.team_id = ? AND preference.post_id IN (SELECT value FROM json_each(?))`)
    .bind(...accountBinds(session), session.teamId, JSON.stringify(ids)).all();
  return new Map(results.map((row) => [row.post_id, row.preference]));
}

export async function setTeamStreamConversationPreference(db, session, scope, postId, preference) {
  requirePersonalAccount(session);
  if (!PREFERENCES.has(preference)) {
    throw new TeamStreamError("Choose a valid conversation update preference.", 422, "stream_invalid_conversation_preference");
  }
  const userId = await ensureNotificationUser(db, session);
  if (!userId) throw new TeamStreamError("Your notification account is unavailable.", 403, "stream_conversation_account_required");
  const postScope = `FROM team_stream_posts post
    JOIN users actor ON actor.team_id = post.team_id AND ${ACTIVE_ACCOUNT}
    WHERE ${AVAILABLE_POST}`;
  const access = [...accountBinds(session, userId), ...postBinds(session, scope, postId)];
  const mutation = preference === "default"
    ? db.prepare(`DELETE FROM team_stream_conversation_preferences
        WHERE team_id = ? AND post_id = ? AND user_id = ? AND EXISTS (SELECT 1 ${postScope})`)
      .bind(session.teamId, postId, userId, ...access)
    : db.prepare(`INSERT INTO team_stream_conversation_preferences
        (team_id, post_id, user_id, preference, changed_at_ms, change_token)
        SELECT post.team_id, post.id, actor.id, ?, ${CLOCK_MILLISECONDS}, ? ${postScope}
        ON CONFLICT(team_id, post_id, user_id) DO UPDATE SET preference = excluded.preference,
          changed_at_ms = excluded.changed_at_ms, change_token = excluded.change_token
        WHERE team_stream_conversation_preferences.preference <> excluded.preference`)
      .bind(preference, crypto.randomUUID(), ...access);
  // Read the committed choice in the same D1 transaction, including no-op
  // retries and deletes that leave no preference row behind.
  const [, read] = await db.batch([mutation, readPreferenceStatement(db, session, scope, postId, userId)]);
  await assertTeamStreamScope(db, session.teamId, scope, false);
  return formatPreference(read.results?.[0], scope, postId);
}
