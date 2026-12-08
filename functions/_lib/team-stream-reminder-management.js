import { formatTeamStreamAudience } from "./team-stream-audience.js";
import { teamStreamEventLifecycle, teamStreamLocalDayStart } from "./team-stream-events.js";
import {
  TEAM_STREAM_POST_ID, TEAM_STREAM_PUBLISHER_FENCE, TeamStreamError, assertTeamStreamScope,
  canEditTeamStreamPost, canPublishTeamStream, readTeamStreamPost, readTeamStreamScope, teamStreamPublisherFenceBinds,
} from "./team-stream.js";

const REMINDER_KINDS = new Set(["event", "rsvp", "review"]);
const MAX_SEND_TIME = 253402300799;
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_.+-]+)*$/;
const ACTIVE_POST_FENCE = `p.team_id = ? AND p.id = ? AND p.season_id IS ? AND p.author_key = ?
  AND p.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = p.team_id AND archived_at IS NULL)
  AND p.withdrawn_at IS NULL AND json_extract(p.audience_json, '$.kind') IS NOT 'staff'
  AND ${TEAM_STREAM_PUBLISHER_FENCE}`;

export function teamStreamReminderDenied() {
  return new TeamStreamError("You don’t have access to manage reminders for this post.", 403, "stream_reminder_denied");
}

function reminderUnavailable() {
  return new TeamStreamError("This Bulletin Board post or reminder is no longer available.", 404, "stream_reminder_unavailable");
}

function reminderChanged() {
  return new TeamStreamError("The post or reminder changed. Reopen Reminders and try again.", 409, "stream_reminder_changed");
}

function reminderConflict(message) {
  return new TeamStreamError(message, 409, "stream_reminder_conflict");
}

function invalidReminder(message) {
  return new TeamStreamError(message, 422, "stream_invalid_reminder");
}

function reminderTimeZone(value) {
  if (typeof value !== "string" || value.length > 64 || !ZONE_NAME.test(value)) {
    throw invalidReminder("Choose a valid reminder time zone.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw invalidReminder("Choose a valid reminder time zone.");
  }
  return value;
}

function allDayStart(date, timeZone) {
  try {
    return teamStreamLocalDayStart(date, timeZone);
  } catch (error) {
    // A legacy post can contain an all-day date that did not exist in
    // its zone. It remains readable, but there is no reminder deadline.
    if (error instanceof TeamStreamError) return NaN;
    throw error;
  }
}

function reminderTargets(post, timeZone) {
  const targets = [];
  if (post.event) {
    const { date, startTime, timeZone: eventZone } = post.event.details;
    const { sequence, status } = teamStreamEventLifecycle(post.event);
    if (status === "scheduled") {
      const deadline = startTime ? post.event.startsAt : allDayStart(date, eventZone);
      for (const kind of ["event", "rsvp"]) {
        targets.push({ kind, deadlineAt: Math.floor(deadline / 1000), revision: sequence, date: null });
      }
    }
  }
  if (post.playReview) {
    const { dueDate, version } = post.playReview;
    const nextDay = new Date(Date.parse(`${dueDate}T00:00:00Z`) + 24 * 60 * 60 * 1000);
    if (!Number.isNaN(nextDay.getTime())) {
      const deadline = allDayStart(nextDay.toISOString().slice(0, 10), timeZone);
      targets.push({ kind: "review", deadlineAt: Math.floor(deadline / 1000), revision: version, date: dueDate });
    }
  }
  return targets.filter(({ deadlineAt }) => Number.isSafeInteger(deadlineAt) && deadlineAt > Math.floor(Date.now() / 1000));
}

async function reminderPost(db, session, scope, postId) {
  if (typeof postId !== "string" || !TEAM_STREAM_POST_ID.test(postId)) throw reminderUnavailable();
  if (!canPublishTeamStream(session)) throw teamStreamReminderDenied();
  const post = await readTeamStreamPost(db, session.teamId, scope.seasonId, postId.toLowerCase(), session);
  if (!post || formatTeamStreamAudience(post.audience_json)?.kind === "staff") throw reminderUnavailable();
  if (session.role !== "admin" && !canEditTeamStreamPost(session, post)) throw teamStreamReminderDenied();
  return post;
}

function publicReminder(row) {
  return { id: row.id, kind: row.kind, sendAt: row.send_at, timeZone: row.time_zone, status: row.status };
}

async function reminderSnapshot(db, session, scope, post) {
  const { results = [] } = await db.prepare(`SELECT id, kind, send_at, time_zone, status
    FROM team_stream_reminders
    WHERE team_id = ? AND post_id = ? AND (status != 'scheduled' OR deadline_at > unixepoch())
    ORDER BY (status = 'scheduled') DESC, created_at DESC, id LIMIT 20`).bind(session.teamId, post.id).all();
  return {
    postId: post.id, seasonId: scope.seasonId, timeZone: scope.timeZone,
    kinds: reminderTargets(post, scope.timeZone).map(({ kind, deadlineAt, revision }) => ({ kind, deadlineAt, targetRevision: revision })),
    reminders: results.map(publicReminder),
  };
}

export async function readTeamStreamReminders(db, session, postId) {
  const scope = await readTeamStreamScope(db, session.teamId);
  const post = await reminderPost(db, session, scope, postId);
  return reminderSnapshot(db, session, scope, post);
}

function findReminder(db, post, id) {
  return db.prepare(`SELECT id, kind, send_at, time_zone, status FROM team_stream_reminders
    WHERE team_id = ? AND post_id = ? AND id = ?`).bind(post.team_id, post.id, id).first();
}

function postFenceValues(session, scope, post) {
  return [session.teamId, post.id, scope.seasonId, post.author_key, ...teamStreamPublisherFenceBinds(session)];
}

async function scheduleReminder(db, session, scope, post, id, { kind, sendAt, timeZone, expectedDeadlineAt, expectedTargetRevision }) {
  if (!REMINDER_KINDS.has(kind) || !Number.isSafeInteger(sendAt) || sendAt < 1 || sendAt > MAX_SEND_TIME) {
    throw invalidReminder("Choose a valid reminder type, date, and time.");
  }
  reminderTimeZone(timeZone);
  const replay = (row) => {
    if (row.kind !== kind || row.send_at !== sendAt || row.time_zone !== timeZone) {
      throw reminderConflict("This reminder ID was already used. Reopen Reminders and try again.");
    }
    return row;
  };
  const original = await findReminder(db, post, id);
  if (original) return replay(original);

  const target = reminderTargets(post, scope.timeZone).find(({ kind: candidate }) => candidate === kind);
  if ((expectedDeadlineAt !== undefined && expectedDeadlineAt !== target?.deadlineAt)
    || (expectedTargetRevision !== undefined && expectedTargetRevision !== target?.revision)) {
    throw reminderChanged();
  }
  if (!target) throw invalidReminder("Choose an available event, RSVP, or play review reminder.");
  if (sendAt <= Math.floor(Date.now() / 1000) || sendAt >= target.deadlineAt) {
    throw invalidReminder("Choose a reminder time in the future and before the event or due date.");
  }
  // Pin the details used for the deadline to this write, including the
  // team time zone used by a date-only play review.
  const targetFence = kind === "review"
    ? "p.play_review_json IS ? AND ? IS (SELECT time_zone FROM teams WHERE id = p.team_id)"
    : "p.event_json IS ?";
  const targetValues = kind === "review" ? [post.play_review_json, scope.timeZone] : [post.event_json];
  const scheduleFence = `? > unixepoch() AND ${ACTIVE_POST_FENCE} AND ${targetFence}`;
  const scheduleValues = [sendAt, ...postFenceValues(session, scope, post), ...targetValues];
  const insert = db.prepare(`INSERT INTO team_stream_reminders
    (id, team_id, post_id, kind, send_at, deadline_at, time_zone, target_revision, target_date)
    SELECT ?, p.team_id, p.id, ?, ?, ?, ?, ?, ? FROM team_stream_posts p
    WHERE ${scheduleFence}
    ON CONFLICT DO NOTHING`)
    .bind(id, kind, sendAt, target.deadlineAt, timeZone, target.revision, target.date, ...scheduleValues);
  // A team time-zone change can reopen a review after a prior reminder's deadline.
  const expire = db.prepare(`UPDATE team_stream_reminders SET status = 'canceled', processed_at = unixepoch()
    WHERE team_id = ? AND post_id = ? AND kind = ? AND status = 'scheduled' AND deadline_at <= unixepoch()
      AND EXISTS (SELECT 1 FROM team_stream_posts p WHERE ${scheduleFence})`)
    .bind(session.teamId, post.id, kind, ...scheduleValues);
  await db.batch([expire, insert]);
  const scheduled = await findReminder(db, post, id);
  if (scheduled) return replay(scheduled);
  const active = await db.prepare(`SELECT id FROM team_stream_reminders
    WHERE team_id = ? AND post_id = ? AND kind = ? AND status = 'scheduled'`).bind(session.teamId, post.id, kind).first();
  if (active) throw reminderConflict("Cancel the existing reminder for this type before scheduling another.");
  await assertTeamStreamScope(db, session.teamId, scope, false);
  throw reminderChanged();
}

async function cancelReminder(db, session, scope, post, id) {
  const canceled = await db.prepare(`UPDATE team_stream_reminders
    SET status = 'canceled', processed_at = unixepoch()
    WHERE id = ? AND team_id = ? AND post_id = ? AND status = 'scheduled'
      AND EXISTS (SELECT 1 FROM team_stream_posts p WHERE ${ACTIVE_POST_FENCE})
    RETURNING id, kind, send_at, time_zone, status`)
    .bind(id, session.teamId, post.id, ...postFenceValues(session, scope, post)).first();
  if (canceled) return canceled;
  await assertTeamStreamScope(db, session.teamId, scope, false);
  const current = await findReminder(db, post, id);
  if (current?.status === "canceled") return current;
  if (!current) throw reminderUnavailable();
  throw reminderChanged();
}

export async function changeTeamStreamReminder(db, session, input) {
  const { action, id, postId, seasonId } = input;
  if (!["schedule", "cancel"].includes(action) || typeof id !== "string" || !TEAM_STREAM_POST_ID.test(id)) {
    throw invalidReminder("Choose a valid reminder action.");
  }
  const scope = await readTeamStreamScope(db, session.teamId);
  if (seasonId !== scope.seasonId) {
    throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
  }
  const post = await reminderPost(db, session, scope, postId);
  const changed = action === "cancel"
    ? await cancelReminder(db, session, scope, post, id.toLowerCase())
    : await scheduleReminder(db, session, scope, post, id.toLowerCase(), input);
  const current = await reminderPost(db, session, scope, post.id);
  return { ...await reminderSnapshot(db, session, scope, current), reminder: publicReminder(changed) };
}
