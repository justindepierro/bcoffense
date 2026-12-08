import { TEAM_STREAM_POST_ID, assertTeamStreamScope, teamStreamAuthorKey } from "./team-stream.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { TeamStreamError } from "./team-stream-errors.js";

const AVAILABLE_POST = `post.team_id = ? AND post.id = ? AND post.season_id IS ?
  AND post.withdrawn_at IS NULL AND post.post_to_bulletin = 1
  AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = post.team_id AND archived_at IS NULL)
  AND (? IS NULL OR EXISTS (
    SELECT 1 FROM users actor WHERE actor.id = ? AND actor.role = ? AND actor.status = 'active' AND actor.team_id = post.team_id
  ))
  AND (? = 1 OR ${teamStreamPlayerAudienceSql("post.audience_json", "?")})`;

function hasPersonalSavedPosts(session) {
  // The legacy static player password is shared across the roster.
  return session.role !== "player" || Boolean(session.d1UserId);
}

export function requireTeamStreamSavedPosts(session) {
  if (!hasPersonalSavedPosts(session)) {
    throw new TeamStreamError("Sign in with your personal account to save posts.", 403, "stream_saved_account_required");
  }
}

export function parseTeamStreamSavedCursor(value) {
  if (value === null) return null;
  const [kind, savedAt, id, extra] = value.split(":");
  if (kind !== "saved" || extra !== undefined || !/^\d{1,15}$/.test(savedAt) || !TEAM_STREAM_POST_ID.test(id)) {
    throw new TeamStreamError("Invalid saved posts page.", 400);
  }
  return { savedAt: Number(savedAt), id: id.toLowerCase() };
}

export async function readTeamStreamSavedPostIds(db, session, posts) {
  if (!hasPersonalSavedPosts(session)) return new Set();
  // A Saved feed row already carries its bookmark from the ordered query.
  const ids = posts.filter((post) => post.post_to_bulletin !== 0 && post.saved_at === undefined).map(({ id }) => id);
  if (!ids.length) return new Set();
  const { results } = await db.prepare(`SELECT post_id FROM team_stream_saved_posts
    WHERE team_id = ? AND actor_key = ? AND post_id IN (SELECT value FROM json_each(?))`)
    .bind(session.teamId, teamStreamAuthorKey(session), JSON.stringify(ids)).all();
  return new Set(results.map(({ post_id }) => post_id));
}

export async function setTeamStreamSavedPost(db, session, scope, postId, saved) {
  requireTeamStreamSavedPosts(session);
  if (typeof saved !== "boolean") {
    throw new TeamStreamError("Choose whether to save this post.", 422, "stream_invalid_saved");
  }
  const { teamId, d1UserId, role } = session;
  const userId = d1UserId || null;
  const actorKey = teamStreamAuthorKey(session);
  const postBinds = [teamId, postId, scope.seasonId, userId, userId, role, Number(role !== "player"), userId];
  // Recheck the post's availability inside the mutation, including races with
  // withdrawal, a new season, and a change to the signed-in account.
  if (saved) {
    await db.prepare(`INSERT INTO team_stream_saved_posts (team_id, post_id, actor_key, saved_at)
      SELECT post.team_id, post.id, ?, ? FROM team_stream_posts post WHERE ${AVAILABLE_POST}
      ON CONFLICT(team_id, post_id, actor_key) DO NOTHING`)
      .bind(actorKey, Date.now(), ...postBinds).run();
  } else {
    await db.prepare(`DELETE FROM team_stream_saved_posts
      WHERE team_id = ? AND post_id = ? AND actor_key = ?
        AND EXISTS (SELECT 1 FROM team_stream_posts post WHERE ${AVAILABLE_POST})`)
      .bind(teamId, postId, actorKey, ...postBinds).run();
  }
  const row = await db.prepare(`SELECT bookmark.saved_at FROM team_stream_posts post
    LEFT JOIN team_stream_saved_posts bookmark
      ON bookmark.team_id = post.team_id AND bookmark.post_id = post.id AND bookmark.actor_key = ?
    WHERE ${AVAILABLE_POST}`).bind(actorKey, ...postBinds).first();
  await assertTeamStreamScope(db, teamId, scope, false);
  if (!row) {
    throw new TeamStreamError("This Bulletin Board post or its link is unavailable.", 404, "stream_post_unavailable");
  }
  const savedAt = row.saved_at;
  return savedAt === null ? { postId, saved: false } : { postId, saved: true, savedAt };
}
