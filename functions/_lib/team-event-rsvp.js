import {
  TEAM_STREAM_POST_ID, TeamStreamError, assertTeamStreamScope, isTeamStreamReference, readTeamStreamScope,
} from "./team-stream.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { teamStreamEventLifecycle } from "./team-stream-events.js";

const RSVP_STATUSES = new Set(["going", "not_going", "unsure"]);
const EVENT_SEQUENCE = "COALESCE(json_extract(p.event_json, '$.sequence'), 0)";
const EVENT_STATUS = "COALESCE(json_extract(p.event_json, '$.status'), 'scheduled')";
const EVENT_SCOPE = `p.team_id = ?1 AND p.id = ?2 AND p.event_json IS NOT NULL AND p.withdrawn_at IS NULL
  AND p.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = p.team_id AND archived_at IS NULL)`;
const EVENT_FIELDS = `p.id AS postId, p.season_id AS seasonId, ${EVENT_SEQUENCE} AS eventSequence, ${EVENT_STATUS} AS eventStatus`;
const RSVP_FIELDS = "r.status, r.revision, r.event_sequence AS responseSequence";
const ELIGIBLE_PLAYER = `u.team_id = p.team_id AND u.role = 'player' AND u.status = 'active'
  AND ${teamStreamPlayerAudienceSql("p.audience_json", "u.id")}`;
const JOIN_RSVP = "r.team_id = p.team_id AND r.post_id = p.id AND r.player_id = u.id";

function invalidRsvp() {
  return new TeamStreamError("Choose a valid event response and try again.", 422, "stream_invalid_rsvp");
}

function unavailable() {
  return new TeamStreamError("This Bulletin Board event is unavailable.", 404, "stream_post_unavailable");
}

export function eventRsvpDenied() {
  return new TeamStreamError("This account cannot access those event responses.", 403, "stream_rsvp_denied");
}

export function normalizeEventRsvpPostId(value) {
  if (typeof value !== "string" || !TEAM_STREAM_POST_ID.test(value)) throw unavailable();
  return value.toLowerCase();
}

export function normalizeEventRsvp(input) {
  const { status, eventSequence, expectedRevision, operationId, seasonId } = input;
  if (!RSVP_STATUSES.has(status) || !Number.isSafeInteger(eventSequence) || eventSequence < 0 ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER ||
      typeof operationId !== "string" || !TEAM_STREAM_POST_ID.test(operationId) ||
      (seasonId !== null && !isTeamStreamReference(seasonId))) throw invalidRsvp();
  return { postId: normalizeEventRsvpPostId(input.postId), status, eventSequence, expectedRevision, operationId: operationId.toLowerCase(), seasonId };
}

function eventMetadata({ postId, seasonId, eventSequence, eventStatus }) {
  return { postId, seasonId, eventSequence, eventStatus };
}

function projectResponse(row, { eventSequence, eventStatus }) {
  // Cancellation advances the calendar sequence. Staff can still see which
  // responses applied to the last scheduled date.
  const responseSequence = eventStatus === "canceled" ? Math.max(0, eventSequence - 1) : eventSequence;
  return { status: row?.status ?? null, revision: row?.revision ?? 0,
    needsConfirmation: Boolean(row?.status && row.responseSequence !== responseSequence) };
}

async function readPlayerRsvpRow(db, session, postId, operationId = null) {
  return db.prepare(`SELECT ${EVENT_FIELDS}, ${RSVP_FIELDS},
      receipt.status AS receiptStatus, receipt.event_sequence AS receiptSequence, receipt.revision AS receiptRevision
    FROM team_stream_posts p JOIN users u ON u.id = ?3 AND ${ELIGIBLE_PLAYER}
    LEFT JOIN team_event_rsvps r ON ${JOIN_RSVP}
    LEFT JOIN team_event_rsvp_receipts receipt ON receipt.team_id = p.team_id AND receipt.post_id = p.id
      AND receipt.player_id = u.id AND receipt.operation_id = ?4
    WHERE ${EVENT_SCOPE}`)
    .bind(session.teamId, postId, session.d1UserId, operationId).first();
}

function playerRsvp(row) {
  return { ...eventMetadata(row), rsvp: projectResponse(row, row) };
}

export async function readPlayerEventRsvp(db, session, postId) {
  const row = await readPlayerRsvpRow(db, session, postId);
  if (!row) throw unavailable();
  return playerRsvp(row);
}

export async function readStaffEventRsvps(db, teamId, postId) {
  const { results = [] } = await db.prepare(`SELECT ${EVENT_FIELDS}, ${RSVP_FIELDS}, u.id, u.display_name
    FROM team_stream_posts p LEFT JOIN users u ON ${ELIGIBLE_PLAYER}
    LEFT JOIN team_event_rsvps r ON ${JOIN_RSVP}
    WHERE ${EVENT_SCOPE} ORDER BY u.display_name COLLATE NOCASE, u.id`)
    .bind(teamId, postId).all();
  if (!results.length) throw unavailable();
  const details = eventMetadata(results[0]);
  const players = results.filter(({ id }) => id !== null).map((row) => {
    const { status, needsConfirmation } = projectResponse(row, details);
    return { id: row.id, label: row.display_name?.trim() || "Player", status, needsConfirmation };
  });
  return { ...details, players };
}

export async function readPlayerEventRsvpCards(db, session, posts) {
  if (session.role !== "player" || !session.d1UserId) return new Map();
  const events = posts.filter((post) => post.event);
  if (!events.length) return new Map();
  const { results = [] } = await db.prepare(`SELECT r.post_id, ${RSVP_FIELDS}
    FROM team_event_rsvps r JOIN users u ON u.id = r.player_id AND u.team_id = r.team_id
    WHERE r.team_id = ? AND r.player_id = ? AND u.role = 'player' AND u.status = 'active'
      AND r.post_id IN (SELECT value FROM json_each(?))`)
    .bind(session.teamId, session.d1UserId, JSON.stringify(events.map(({ id }) => id))).all();
  const responses = new Map(results.map((row) => [row.post_id, row]));
  return new Map(events.map(({ id, event }) => {
    const { sequence, status } = teamStreamEventLifecycle(event);
    return [id, projectResponse(responses.get(id), { eventSequence: sequence, eventStatus: status })];
  }));
}

function assertRsvpCurrent(row, input) {
  if (row.eventStatus === "postponed") {
    throw new TeamStreamError("This event is postponed. RSVP when the new date is announced.", 409, "stream_event_postponed");
  }
  if (row.eventStatus === "canceled") {
    throw new TeamStreamError("This event has been canceled.", 409, "stream_event_canceled");
  }
  if (row.eventSequence !== input.eventSequence) {
    throw new TeamStreamError("This event changed. Review the latest event details and respond again.", 409, "stream_event_changed");
  }
  if ((row.revision ?? 0) !== input.expectedRevision) {
    throw new TeamStreamError("Your response changed. Review your latest response and try again.", 409, "stream_rsvp_conflict");
  }
}

function replayRsvp(row, input) {
  if (row.receiptStatus !== input.status || row.receiptSequence !== input.eventSequence || row.receiptRevision !== input.expectedRevision + 1) {
    throw new TeamStreamError("This response ID was already used for a different response.", 409, "stream_id_conflict");
  }
  return { ...playerRsvp(row), appliedRevision: row.receiptRevision };
}

export async function savePlayerEventRsvp(db, session, input) {
  const { teamId, d1UserId } = session;
  const scope = await readTeamStreamScope(db, teamId);
  if (scope.seasonId !== input.seasonId) {
    throw new TeamStreamError("The active season changed. Reopen the event and try again.", 409, "stream_season_changed");
  }
  const readState = () => readPlayerRsvpRow(db, session, input.postId, input.operationId);
  const original = await readState();
  if (!original || original.seasonId !== scope.seasonId) {
    await assertTeamStreamScope(db, teamId, scope, false);
    throw unavailable();
  }
  if (original.receiptRevision !== null) return replayRsvp(original, input);
  assertRsvpCurrent(original, input);

  // The active account, season, event version and RSVP revision all take part
  // in the same write. Its trigger stores the replay receipt with the response.
  const saved = await db.prepare(`INSERT INTO team_event_rsvps
    (team_id, post_id, player_id, status, event_sequence, revision, operation_id, updated_at)
    SELECT p.team_id, p.id, u.id, ?4, ?5, 1, ?6, ?7
    FROM team_stream_posts p JOIN users u ON u.id = ?3 AND ${ELIGIBLE_PLAYER}
    WHERE ${EVENT_SCOPE} AND p.season_id IS ?8 AND ${EVENT_STATUS} = 'scheduled' AND ${EVENT_SEQUENCE} = ?5
      AND COALESCE((SELECT revision FROM team_event_rsvps WHERE team_id = ?1 AND post_id = ?2 AND player_id = ?3), 0) = ?9
      AND NOT EXISTS (SELECT 1 FROM team_event_rsvp_receipts WHERE team_id = ?1 AND post_id = ?2 AND player_id = ?3 AND operation_id = ?6)
    ON CONFLICT (team_id, post_id, player_id) DO UPDATE SET
      status = excluded.status, event_sequence = excluded.event_sequence, revision = team_event_rsvps.revision + 1,
      operation_id = excluded.operation_id, updated_at = excluded.updated_at
    WHERE team_event_rsvps.revision = ?9
    RETURNING revision`)
    .bind(teamId, input.postId, d1UserId, input.status, input.eventSequence, input.operationId, Math.floor(Date.now() / 1000),
      scope.seasonId, input.expectedRevision).first();
  if (saved) {
    return { ...eventMetadata(original), appliedRevision: saved.revision,
      rsvp: { status: input.status, revision: saved.revision, needsConfirmation: false } };
  }

  await assertTeamStreamScope(db, teamId, scope, false);
  const current = await readState();
  if (!current) {
    const active = await db.prepare("SELECT id FROM users WHERE id = ? AND team_id = ? AND role = 'player' AND status = 'active'")
      .bind(d1UserId, teamId).first();
    if (!active) throw eventRsvpDenied();
    throw unavailable();
  }
  if (current.receiptRevision !== null) return replayRsvp(current, input);
  assertRsvpCurrent(current, input);
  throw new TeamStreamError("Your response could not be saved. Review the event and try again.", 409, "stream_rsvp_conflict");
}
