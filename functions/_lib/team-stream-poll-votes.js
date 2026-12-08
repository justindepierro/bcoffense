import { TeamStreamError } from "./team-stream-errors.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { pollRequest } from "./team-stream-poll.js";
import { TEAM_STREAM_POST_ID, assertTeamStreamScope, isTeamStreamReference } from "./team-stream.js";

const ACTIVE_SEASON = `p.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = p.team_id AND archived_at IS NULL)`;
const ACTIVE_PLAYER = "u.team_id = p.team_id AND u.role = 'player' AND u.status = 'active'";
const POLL_CLOSED = "json_extract(p.poll_json, '$.closesAt') <= unixepoch()";
const POLL_VISIBILITY = "json_extract(p.poll_json, '$.resultsVisibility')";

function unavailablePoll() {
  return new TeamStreamError("This Bulletin Board poll is unavailable.", 404, "stream_post_unavailable");
}

function invalidVote() {
  return new TeamStreamError("Choose a valid option and try again.", 422, "stream_invalid_poll");
}

export function pollVoteDenied() {
  return new TeamStreamError("Only active players can vote in this poll.", 403, "stream_poll_denied");
}

export function normalizePollPostId(value) {
  if (typeof value !== "string" || !TEAM_STREAM_POST_ID.test(value)) throw unavailablePoll();
  return value.toLowerCase();
}

export function normalizePollVote({ postId, seasonId, optionIndex, expectedRevision, operationId }) {
  if ((seasonId !== null && !isTeamStreamReference(seasonId)) || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 3 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER ||
      typeof operationId !== "string" || !TEAM_STREAM_POST_ID.test(operationId)) throw invalidVote();
  return { postId: normalizePollPostId(postId), seasonId, optionIndex, expectedRevision, operationId: operationId.toLowerCase() };
}

function pollRows(db, session, postIds, operationId = null) {
  const voter = session.role === "player" ? session.d1UserId || null : null;
  return db.prepare(`SELECT p.id AS postId, p.season_id AS seasonId, p.poll_json AS pollJson,
      (${POLL_CLOSED}) AS closed, u.id IS NOT NULL AS isPlayer, vote.option_index AS optionIndex, vote.revision,
      receipt.option_index AS receiptOption, receipt.revision AS receiptRevision,
      CASE WHEN ${POLL_CLOSED} OR ${POLL_VISIBILITY} = 'live' OR (${POLL_VISIBILITY} = 'after_vote' AND vote.revision IS NOT NULL)
      THEN (SELECT json_group_object(option_index, count) FROM (
        SELECT ballot.option_index, count(*) AS count FROM team_stream_poll_votes ballot
        WHERE ballot.team_id = p.team_id AND ballot.post_id = p.id GROUP BY ballot.option_index
      )) END AS results
    FROM team_stream_posts p
    LEFT JOIN users u ON u.id = ?2 AND ${ACTIVE_PLAYER}
    LEFT JOIN team_stream_poll_votes vote ON vote.team_id = p.team_id AND vote.post_id = p.id AND vote.player_id = u.id
    LEFT JOIN team_stream_poll_vote_receipts receipt ON receipt.team_id = p.team_id AND receipt.post_id = p.id
      AND receipt.player_id = u.id AND receipt.operation_id = ?3
    WHERE p.team_id = ?1 AND ${ACTIVE_SEASON} AND p.poll_json IS NOT NULL AND p.withdrawn_at IS NULL
      AND p.id IN (SELECT value FROM json_each(?4))
      AND (?5 = 1 OR ${teamStreamPlayerAudienceSql("p.audience_json", "?2")})`)
    .bind(session.teamId, voter, operationId, JSON.stringify(postIds), Number(session.role !== "player"));
}

function projectPoll(row) {
  const poll = pollRequest(JSON.parse(row.pollJson));
  const closed = Boolean(row.closed);
  const response = { ...poll, closed, canVote: Boolean(row.isPlayer) && !closed };
  if (row.isPlayer) response.myVote = { optionIndex: row.optionIndex ?? null, revision: row.revision ?? 0 };
  if (row.results !== null) {
    const totals = JSON.parse(row.results);
    const counts = poll.options.map((_, index) => totals[index] ?? 0);
    response.results = { total: counts.reduce((sum, count) => sum + count, 0), counts };
  }
  return response;
}

export async function readTeamStreamPollCards(db, session, posts) {
  const polls = posts.filter(({ poll }) => poll).map(({ id }) => id);
  if (!polls.length) return new Map();
  const { results = [] } = await pollRows(db, session, polls).all();
  return new Map(results.map((row) => [row.postId, projectPoll(row)]));
}

export async function readTeamStreamPoll(db, session, postId) {
  const row = await pollRows(db, session, [postId]).first();
  if (!row) throw unavailablePoll();
  return { postId: row.postId, seasonId: row.seasonId, poll: projectPoll(row) };
}

export async function saveTeamStreamPollVote(db, session, input) {
  // The database evaluates the current season, account, deadline and vote revision
  // in the same write. Its trigger stores the retry receipt in that transaction.
  const { postId, seasonId, optionIndex, expectedRevision, operationId } = input;
  await db.prepare(`INSERT INTO team_stream_poll_votes
      (team_id, post_id, player_id, option_index, revision, operation_id, updated_at)
    SELECT p.team_id, p.id, u.id, ?4, 1, ?5, unixepoch()
    FROM team_stream_posts p JOIN users u ON u.id = ?3 AND ${ACTIVE_PLAYER}
    WHERE p.team_id = ?1 AND p.id = ?2 AND ${ACTIVE_SEASON} AND p.season_id IS ?6 AND p.withdrawn_at IS NULL
      AND p.poll_json IS NOT NULL AND NOT (${POLL_CLOSED}) AND ?4 < json_array_length(p.poll_json, '$.options')
      AND ${teamStreamPlayerAudienceSql("p.audience_json", "u.id")}
      AND COALESCE((SELECT revision FROM team_stream_poll_votes WHERE team_id = ?1 AND post_id = ?2 AND player_id = ?3), 0) = ?7
      AND NOT EXISTS (SELECT 1 FROM team_stream_poll_vote_receipts
        WHERE team_id = ?1 AND post_id = ?2 AND player_id = ?3 AND operation_id = ?5)
    ON CONFLICT (team_id, post_id, player_id) DO UPDATE SET option_index = excluded.option_index,
      revision = team_stream_poll_votes.revision + 1, operation_id = excluded.operation_id, updated_at = excluded.updated_at
    WHERE team_stream_poll_votes.revision = ?7`)
    .bind(session.teamId, postId, session.d1UserId, optionIndex, operationId, seasonId, expectedRevision).run();

  const row = await pollRows(db, session, [postId], operationId).first();
  if (!row || row.seasonId !== seasonId) {
    await assertTeamStreamScope(db, session.teamId, { seasonId }, false);
    throw unavailablePoll();
  }
  if (!row.isPlayer) throw pollVoteDenied();
  // Successful requests remain replayable after the deadline, and a replay
  // reports the latest ballot alongside the original applied revision.
  if (row.receiptRevision !== null) {
    if (row.receiptOption !== optionIndex || row.receiptRevision !== expectedRevision + 1) {
      throw new TeamStreamError("This operation ID was already used for a different vote.", 409, "stream_id_conflict");
    }
    return { postId, seasonId, appliedRevision: row.receiptRevision, poll: projectPoll(row) };
  }
  if (row.closed) throw new TeamStreamError("This poll has closed.", 409, "stream_poll_closed");
  if (optionIndex >= JSON.parse(row.pollJson).options.length) throw invalidVote();
  throw new TeamStreamError("Your vote changed. Review your current vote and try again.", 409, "stream_poll_conflict");
}
