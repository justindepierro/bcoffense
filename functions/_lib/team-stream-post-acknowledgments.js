import {
  TEAM_STREAM_POST_ID, TEAM_STREAM_PUBLISHER_FENCE, TeamStreamError, isTeamStreamReference,
  readTeamStreamPost, readTeamStreamScope, teamStreamPublisherFenceBinds,
} from "./team-stream.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";

const ACTIVE_SEASON = "p.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = p.team_id AND archived_at IS NULL)";
const ACTIVE_PLAYER = "u.role = 'player' AND u.status = 'active'";

function unavailablePost() {
  return new TeamStreamError("This Bulletin Board post or its link is unavailable.", 404, "stream_post_unavailable");
}

export function teamStreamAcknowledgmentDenied() {
  return new TeamStreamError("This account cannot access those read confirmations.", 403, "stream_acknowledgment_denied");
}

export function readAcknowledgmentPostId(value) {
  if (typeof value !== "string" || !TEAM_STREAM_POST_ID.test(value)) throw unavailablePost();
  return value.toLowerCase();
}

export function normalizeTeamStreamAcknowledgment({ postId, seasonId, revision }) {
  if ((seasonId !== null && !isTeamStreamReference(seasonId)) || !Number.isSafeInteger(revision) || revision < 0) {
    throw new TeamStreamError("A valid Bulletin Board season and post revision are required.");
  }
  return { postId: readAcknowledgmentPostId(postId), seasonId, revision };
}

export async function readPlayerPostAcknowledgments(db, session, posts) {
  if (session.role !== "player" || !session.d1UserId) return new Map();
  const requests = posts.filter((post) => post.requiresAcknowledgment);
  if (!requests.length) return new Map();
  const { results = [] } = await db.prepare(`SELECT a.post_id, a.post_revision
    FROM users u LEFT JOIN team_stream_post_acknowledgments a
      ON a.team_id = u.team_id AND a.player_id = u.id
        AND a.post_id IN (SELECT value FROM json_each(?))
    WHERE u.team_id = ? AND u.id = ? AND ${ACTIVE_PLAYER}`)
    .bind(JSON.stringify(requests.map(({ id }) => id)), session.teamId, session.d1UserId).all();
  if (!results.length) return new Map();
  const revisions = new Map(results.map(({ post_id, post_revision }) => [post_id, post_revision]));
  return new Map(requests.map(({ id, revision }) => [id, revisions.get(id) === revision]));
}

export async function readStaffPostAcknowledgments(db, session, postId) {
  const { results = [] } = await db.prepare(`SELECT p.id AS postId, p.season_id AS seasonId, p.revision,
      u.id, u.display_name, a.post_revision = p.revision AS acknowledged
    FROM team_stream_posts p LEFT JOIN users u ON u.team_id = p.team_id AND ${ACTIVE_PLAYER}
      AND ${teamStreamPlayerAudienceSql("p.audience_json", "u.id")}
    LEFT JOIN team_stream_post_acknowledgments a
      ON a.team_id = p.team_id AND a.post_id = p.id AND a.player_id = u.id
    WHERE p.team_id = ? AND p.id = ? AND p.requires_acknowledgment = 1 AND p.withdrawn_at IS NULL AND ${ACTIVE_SEASON}
      AND ${TEAM_STREAM_PUBLISHER_FENCE}
    ORDER BY u.display_name COLLATE NOCASE, u.id`)
    .bind(session.teamId, postId, ...teamStreamPublisherFenceBinds(session)).all();
  if (!results.length) throw unavailablePost();
  const { seasonId, revision } = results[0];
  const players = results.filter(({ id }) => id !== null).map(({ id, display_name, acknowledged }) => (
    { id, label: display_name?.trim() || "Player", acknowledged: Boolean(acknowledged) }));
  return { postId, seasonId, revision, players };
}

export async function savePlayerPostAcknowledgment(db, session, input) {
  const { teamId, d1UserId } = session;
  const { postId, seasonId, revision } = input;
  // Recheck the exact content and current account at the write. A retry for
  // the same revision preserves the time the player originally confirmed.
  const saved = await db.prepare(`INSERT INTO team_stream_post_acknowledgments (
      team_id, post_id, player_id, post_revision, acknowledged_at)
    SELECT p.team_id, p.id, u.id, p.revision, ?1
    FROM team_stream_posts p JOIN users u ON u.id = ?2 AND u.team_id = p.team_id AND ${ACTIVE_PLAYER}
    WHERE p.team_id = ?3 AND p.id = ?4 AND p.season_id IS ?5 AND p.withdrawn_at IS NULL AND ${ACTIVE_SEASON}
      AND p.requires_acknowledgment = 1 AND p.revision = ?6
      AND ${teamStreamPlayerAudienceSql("p.audience_json", "u.id")}
    ON CONFLICT (team_id, post_id, player_id) DO UPDATE SET
      acknowledged_at = CASE WHEN team_stream_post_acknowledgments.post_revision < excluded.post_revision
        THEN excluded.acknowledged_at ELSE team_stream_post_acknowledgments.acknowledged_at END,
      post_revision = excluded.post_revision
    WHERE team_stream_post_acknowledgments.post_revision <= excluded.post_revision
    RETURNING post_revision`)
    .bind(Math.floor(Date.now() / 1000), d1UserId, teamId, postId, seasonId, revision).first();
  if (saved) return { postId, seasonId, revision, acknowledged: true };

  const scope = await readTeamStreamScope(db, teamId);
  if (scope.seasonId !== seasonId) {
    throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
  }
  const actor = await db.prepare(`SELECT id FROM users u WHERE u.team_id = ? AND u.id = ? AND ${ACTIVE_PLAYER}`)
    .bind(teamId, d1UserId).first();
  if (!actor) throw teamStreamAcknowledgmentDenied();
  if (!await readTeamStreamPost(db, teamId, seasonId, postId, session)) throw unavailablePost();
  throw new TeamStreamError("This post changed. Review the latest version before confirming.", 409, "stream_post_changed");
}
