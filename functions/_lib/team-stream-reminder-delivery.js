import { createNotificationOutboxDeliveries } from "./notification-outbox.js";
import { enqueueNotificationOutboxDeliveries } from "./notification-outbox-queue.js";
import {
  TEAM_STREAM_REMINDER_CURRENT_RELEASE,
  TEAM_STREAM_REMINDER_CURRENT_TARGET,
  TEAM_STREAM_REMINDER_EVENT_PREFIX,
  teamStreamReminderRecipientsSql,
} from "./team-stream-reminder-audience.js";
import { releasedPlayReviewItems } from "./team-stream-play-review.js";
import { readReleasedTeamStreamCatalog, readTeamStreamScope } from "./team-stream.js";

const REMINDER_COPY = {
  event: { title: "Upcoming event", body: "Open Bulletin Board for the event time and details." },
  rsvp: { title: "RSVP reminder", body: "Please respond to this event on Bulletin Board." },
  review: { title: "Play review reminder", body: "Finish your assigned plays on Bulletin Board." },
};
const MAX_RECIPIENTS = 500;
const MAX_DUE_PER_RUN = 2;

// Freeze the released play IDs before fan-out. A release change before the
// write delays preparation. A change after the write stops old deliveries.
async function prepareReviewReminder(env, reminder) {
  if (reminder.kind !== "review" || reminder.release_revision) return true;
  const scope = await readTeamStreamScope(env.DB, reminder.team_id);
  if (scope.seasonId !== reminder.season_id || !scope.releaseRevision) return false;

  const catalog = await readReleasedTeamStreamCatalog(env, reminder.team_id, scope);
  const review = JSON.parse(reminder.play_review_json);
  const playIds = releasedPlayReviewItems(review, catalog).filter(Boolean).map(({ mediaId }) => mediaId);
  if (!playIds.length) return false;

  const stored = await env.DB.prepare(`UPDATE team_stream_reminders AS reminder
    SET review_play_ids_json = ?, release_revision = ?
    WHERE reminder.id = ? AND reminder.status = 'scheduled' AND reminder.release_revision IS NULL
      AND ? = (SELECT player_release_revision FROM team_player_release_current WHERE team_id = reminder.team_id)
      AND EXISTS (SELECT 1 FROM team_stream_posts post
        WHERE post.team_id = reminder.team_id AND post.id = reminder.post_id AND ${TEAM_STREAM_REMINDER_CURRENT_TARGET})
    RETURNING release_revision`)
    .bind(JSON.stringify(playIds), scope.releaseRevision, reminder.id, scope.releaseRevision).first();
  if (stored) return true;

  const current = await env.DB.prepare("SELECT status, release_revision FROM team_stream_reminders WHERE id = ?")
    .bind(reminder.id).first();
  if (current?.status !== "scheduled") return false;
  if (current.release_revision) return true;
  throw new Error("The player release changed while preparing a reminder.");
}

async function finishReminder(db, id, eligible) {
  const row = await db.prepare(`UPDATE team_stream_reminders AS reminder
    SET processed_at = unixepoch(), status = CASE WHEN ? AND reminder.deadline_at > unixepoch()
      AND EXISTS (SELECT 1 FROM team_stream_posts post
        WHERE post.team_id = reminder.team_id AND post.id = reminder.post_id AND ${TEAM_STREAM_REMINDER_CURRENT_TARGET})
      AND (reminder.kind <> 'review' OR ${TEAM_STREAM_REMINDER_CURRENT_RELEASE})
      THEN 'dispatched' ELSE 'canceled' END
    WHERE reminder.id = ? AND reminder.status = 'scheduled'
    RETURNING status`).bind(Number(eligible), id).first();
  return row?.status;
}

async function materializeReminder(env, reminder) {
  const ready = await prepareReviewReminder(env, reminder);
  if (!ready) return { status: await finishReminder(env.DB, reminder.id, false), pendingIds: [] };

  const eventKey = `${TEAM_STREAM_REMINDER_EVENT_PREFIX}${reminder.id}`;
  const { results = [] } = await env.DB.prepare(`${teamStreamReminderRecipientsSql("?")}
    ORDER BY recipient_user_id LIMIT ?`).bind(eventKey, MAX_RECIPIENTS).all();
  const outcome = await createNotificationOutboxDeliveries(env.DB, {
    teamId: reminder.team_id,
    eventKey,
    deliveryKind: "discussion",
    recipientUserIds: results.map(({ recipient_user_id }) => recipient_user_id),
    notification: {
      type: "team_reminder",
      ...REMINDER_COPY[reminder.kind],
      deepLink: `bulletin:${encodeURIComponent(reminder.post_id)}`,
    },
  });
  // Queue repair can recover any intents if publication fails after this step.
  // The same event key also makes replay after a crash before this step safe.
  const status = await finishReminder(env.DB, reminder.id, true);
  return { status, pendingIds: status === "dispatched" ? outcome.pendingIds : [] };
}

export async function dispatchDueTeamStreamReminders(env, { limit = 1 } = {}) {
  const cappedLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_DUE_PER_RUN) : 1;
  const { results = [] } = await env.DB.prepare(`SELECT reminder.id, reminder.team_id, reminder.post_id, reminder.kind,
      reminder.release_revision, post.season_id, post.play_review_json
    FROM team_stream_reminders reminder
    JOIN team_stream_posts post ON post.team_id = reminder.team_id AND post.id = reminder.post_id
    WHERE reminder.status = 'scheduled' AND reminder.send_at <= unixepoch() AND reminder.retry_at <= unixepoch()
      AND reminder.deadline_at > unixepoch() AND ${TEAM_STREAM_REMINDER_CURRENT_TARGET}
    ORDER BY reminder.send_at, reminder.id LIMIT ?`).bind(cappedLimit).all();

  const counts = { due: results.length, dispatched: 0, canceled: 0, deferred: 0, queued: 0 };
  const pendingIds = [];
  for (const reminder of results) {
    try {
      const outcome = await materializeReminder(env, reminder);
      if (outcome.status) counts[outcome.status] += 1;
      pendingIds.push(...outcome.pendingIds);
    } catch (error) {
      counts.deferred += 1;
      console.warn("[bulletin] reminder deferred", { reason: error?.code || "reminder_unavailable" });
      await env.DB.prepare(`UPDATE team_stream_reminders SET retry_at = unixepoch() + 60
        WHERE id = ? AND status = 'scheduled'`).bind(reminder.id).run();
    }
  }
  const publication = await enqueueNotificationOutboxDeliveries(null, env, pendingIds);
  counts.queued = Number(publication.queued || 0);
  return counts;
}
