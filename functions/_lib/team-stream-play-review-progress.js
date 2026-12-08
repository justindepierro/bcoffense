import {
  TEAM_STREAM_POST_ID, TEAM_STREAM_PUBLISHER_FENCE, TeamStreamError, assertTeamStreamScope, isTeamStreamReference,
  readReleasedTeamStreamCatalog, readTeamStreamPost, readTeamStreamScope, teamStreamPublisherFenceBinds,
} from "./team-stream.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { releasedPlayReviewItems } from "./team-stream-play-review.js";

const ACTIVE_SEASON = "p.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = p.team_id AND archived_at IS NULL)";
const CURRENT_RELEASE = "? IS (SELECT player_release_revision FROM team_player_release_current WHERE team_id = p.team_id)";
const REVIEW_VERSION = "json_extract(p.play_review_json, '$.version')";

function reviewUnavailable() {
  return new TeamStreamError("This Bulletin Board play review is unavailable.", 404, "stream_post_unavailable");
}

function reviewChanged() {
  return new TeamStreamError("This play review changed. Open the latest assignment before continuing.", 409, "stream_review_changed");
}

export function playReviewAccessDenied() {
  return new TeamStreamError("This account cannot access that play review progress.", 403, "stream_review_denied");
}

export function readPlayReviewPostId(value) {
  if (typeof value !== "string" || !TEAM_STREAM_POST_ID.test(value)) throw reviewUnavailable();
  return value.toLowerCase();
}

export function normalizeTeamStreamPlayReviewCompletion({ postId, seasonId, version, playId }) {
  if ((seasonId !== null && !isTeamStreamReference(seasonId)) || !Number.isSafeInteger(version) || version < 0 ||
      !isTeamStreamReference(playId)) {
    throw new TeamStreamError("A valid Bulletin Board season, review and play are required.");
  }
  return { postId: readPlayReviewPostId(postId), seasonId, version, playId };
}

export async function readPlayerPlayReviewCards(db, session, posts) {
  if (session.role !== "player" || !session.d1UserId) return new Map();
  const assignments = posts.filter(({ playReview }) => playReview);
  if (!assignments.length) return new Map();
  const requests = assignments.map(({ id, playReview }) => [id, playReview.version]);
  const { results = [] } = await db.prepare(`SELECT c.post_id, c.play_id
    FROM users u LEFT JOIN team_stream_play_review_completions c ON c.team_id = u.team_id AND c.player_id = u.id
      AND (c.post_id, c.review_version) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))
    WHERE u.team_id = ? AND u.id = ? AND u.role = 'player' AND u.status = 'active'`)
    .bind(JSON.stringify(requests), session.teamId, session.d1UserId).all();
  if (!results.length) return new Map();
  const progress = new Map(assignments.map(({ id }) => [id, []]));
  for (const row of results) {
    if (row.post_id !== null) progress.get(row.post_id).push(row.play_id);
  }
  return progress;
}

export async function readStaffPlayReviewProgress(env, session, postId) {
  const { DB: db } = env;
  const { teamId } = session;
  const scope = await readTeamStreamScope(db, teamId);
  const post = await readTeamStreamPost(db, teamId, scope.seasonId, postId, session);
  if (!post?.playReview) throw reviewUnavailable();
  const { version } = post.playReview;
  const catalog = await readReleasedTeamStreamCatalog(env, teamId, scope);
  const available = releasedPlayReviewItems(post.playReview, catalog).filter(Boolean).map(({ mediaId }) => mediaId);
  // Use the actual release in the count and check publishing access again
  // in the same statement that reads the private player names.
  const { results = [] } = await db.prepare(`SELECT player.id, player.display_name,
      COUNT(c.play_id) AS completedCount
    FROM team_stream_posts p LEFT JOIN users player
      ON player.team_id = p.team_id AND player.role = 'player' AND player.status = 'active'
      AND ${teamStreamPlayerAudienceSql("p.audience_json", "player.id")}
    LEFT JOIN team_stream_play_review_completions c
      ON c.team_id = p.team_id AND c.post_id = p.id AND c.review_version = ${REVIEW_VERSION} AND c.player_id = player.id
      AND c.play_id IN (SELECT value FROM json_each(?))
    WHERE p.team_id = ? AND p.id = ? AND p.withdrawn_at IS NULL AND ${ACTIVE_SEASON} AND ${REVIEW_VERSION} = ? AND ${CURRENT_RELEASE}
      AND ${TEAM_STREAM_PUBLISHER_FENCE}
    GROUP BY player.id, player.display_name
    ORDER BY player.display_name COLLATE NOCASE, player.id`)
    .bind(JSON.stringify(available), teamId, postId, version, scope.releaseRevision, ...teamStreamPublisherFenceBinds(session)).all();
  if (!results.length) {
    await assertTeamStreamScope(db, teamId, scope, true);
    throw reviewUnavailable();
  }
  const players = results.filter(({ id }) => id !== null).map(({ id, display_name, completedCount }) => ({
    id, label: display_name?.trim() || "Player", completedCount,
  }));
  return { postId, seasonId: scope.seasonId, version, itemCount: available.length, players };
}

export async function savePlayerPlayReviewCompletion(env, session, input) {
  const { DB: db } = env;
  const { teamId, d1UserId } = session;
  const { postId, seasonId, version, playId } = input;
  const scope = await readTeamStreamScope(db, teamId);
  if (scope.seasonId !== seasonId) {
    throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
  }
  const post = await readTeamStreamPost(db, teamId, seasonId, postId, session);
  if (!post) throw reviewUnavailable();
  if (post.playReview?.version !== version) throw reviewChanged();
  if (!post.playReview.playIds.includes(playId)) {
    throw new TeamStreamError("Choose a play from this review.", 422, "stream_invalid_reference");
  }
  const catalog = await readReleasedTeamStreamCatalog(env, teamId, scope);
  if (!releasedPlayReviewItems(post.playReview, catalog).some((play) => play?.mediaId === playId)) throw reviewChanged();

  // Fence the player and the exact release that authorized this item at the
  // write. Retries preserve the original completion time.
  const saved = await db.prepare(`INSERT INTO team_stream_play_review_completions
      (team_id, post_id, review_version, player_id, play_id, completed_at)
    SELECT p.team_id, p.id, ${REVIEW_VERSION}, u.id, ?, ?
    FROM team_stream_posts p JOIN users u ON u.id = ? AND u.team_id = p.team_id AND u.role = 'player' AND u.status = 'active'
    WHERE p.team_id = ? AND p.id = ? AND p.season_id IS ? AND p.withdrawn_at IS NULL
      AND ${ACTIVE_SEASON} AND ${REVIEW_VERSION} = ? AND ${CURRENT_RELEASE}
      AND ${teamStreamPlayerAudienceSql("p.audience_json", "u.id")}
      AND EXISTS (SELECT 1 FROM json_each(p.play_review_json, '$.playIds') WHERE value = ?)
    ON CONFLICT (team_id, post_id, review_version, player_id, play_id) DO UPDATE
      SET completed_at = team_stream_play_review_completions.completed_at
    RETURNING play_id`)
    .bind(playId, Math.floor(Date.now() / 1000), d1UserId, teamId, postId, seasonId, version, scope.releaseRevision, playId).first();
  if (saved) return { postId, seasonId, version, playId };

  await assertTeamStreamScope(db, teamId, scope, true);
  const actor = await db.prepare("SELECT id FROM users WHERE team_id = ? AND id = ? AND role = 'player' AND status = 'active'")
    .bind(teamId, d1UserId).first();
  if (!actor) throw playReviewAccessDenied();
  throw reviewChanged();
}
