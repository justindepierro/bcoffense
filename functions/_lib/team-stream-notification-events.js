import { createNotificationOutboxDeliveries } from "./notification-outbox.js";
import { enqueueNotificationOutboxDeliveries } from "./notification-outbox-queue.js";
import { teamStreamDeliveryRecipientsSql } from "./team-stream-notification-audience.js";

const NOTIFICATIONS = {
  post: { type: "team_announcement", title: "New Bulletin Board post" },
  correction: { type: "team_announcement", title: "Bulletin Board post updated" },
  eventUpdated: { type: "team_announcement", title: "Team event updated", body: "Open Bulletin Board for the latest event details." },
  eventCanceled: { type: "team_announcement", title: "Team event canceled", body: "Open Bulletin Board for the cancellation." },
  question: { type: "player_question", title: "New Bulletin Board question" },
  answer: { type: "coach_reply", title: "A coach answered your Bulletin Board question" },
  reply: { type: "reply", title: "New reply on Bulletin Board" },
  following: { type: "bulletin_activity", title: "New activity in a conversation you follow" },
  mention: { type: "mention", title: "You were tagged on Bulletin Board" },
};

function streamNotificationCopy(eventKey, row) {
  if (row.is_correction) {
    const scope = `${row.team_id}:${row.post_id}:`;
    if (eventKey.startsWith(`bulletin:correction:event-updated:${scope}`)) return NOTIFICATIONS.eventUpdated;
    if (eventKey.startsWith(`bulletin:correction:event-canceled:${scope}`)) return NOTIFICATIONS.eventCanceled;
    return NOTIFICATIONS.correction;
  }
  const type = row.event_type === "answer" && row.author_role === "player" ? "reply" : row.event_type;
  return NOTIFICATIONS[type];
}

export async function getPendingTeamStreamNotificationEvents(db, { teamId, postId, limit = 3, now = Math.floor(Date.now() / 1000) } = {}) {
  const scope = teamId && postId;
  const binds = scope ? [now, teamId, postId, limit] : [now, limit];
  const { results } = await db.prepare(`SELECT event_key FROM team_stream_notification_events
    WHERE processed_at IS NULL AND retry_at <= ? ${scope ? "AND team_id = ? AND post_id = ?" : ""}
    ORDER BY retry_at, created_at, event_key LIMIT ?`).bind(...binds).all();
  return (results || []).map((row) => row.event_key);
}

export async function reconcileTeamStreamNotificationEvent(db, eventKey, now = Math.floor(Date.now() / 1000)) {
  const { results = [] } = await db.prepare(`${teamStreamDeliveryRecipientsSql("?")}
    ORDER BY tag_alert DESC, direct_alert DESC, recipient_user_id LIMIT 501`).bind(eventKey).all();
  const first = results[0];
  const pendingIds = [];
  if (first) {
    const message = first.message_id ? `?message=${encodeURIComponent(first.message_id)}` : "";
    const copy = streamNotificationCopy(eventKey, first);
    // Keep explicit recipients ahead of followers within the fan-out ceiling.
    // A threaded alert can include a direct parent outside the roster tags.
    const recipients = first.event_type === "post" ? results.slice(0, 500) : results;
    const batches = [
      { notification: NOTIFICATIONS.mention, matches: (row) => row.tag_alert },
      { notification: copy, matches: (row) => !row.tag_alert && row.direct_alert },
      { notification: NOTIFICATIONS.following, matches: (row) => !row.tag_alert && !row.direct_alert },
    ];
    for (const { notification, matches } of batches) {
      const recipientUserIds = recipients.filter(matches).slice(0, 500).map((row) => row.recipient_user_id);
      if (!recipientUserIds.length) continue;
      const outbox = await createNotificationOutboxDeliveries(db, {
        eventKey,
        teamId: first.team_id,
        deliveryKind: "discussion",
        recipientUserIds,
        notification: {
          body: "Open Bulletin Board to see the update.",
          ...notification,
          deepLink: `bulletin:${encodeURIComponent(first.post_id)}${message}`,
        },
        now,
      });
      pendingIds.push(...outbox.pendingIds);
    }
  }
  await db.prepare(`UPDATE team_stream_notification_events SET processed_at = ?
    WHERE event_key = ? AND processed_at IS NULL`).bind(now, eventKey).run();
  return pendingIds;
}

export async function deferTeamStreamNotificationEvent(db, eventKey, now) {
  await db.prepare(`UPDATE team_stream_notification_events SET retry_at = ?
    WHERE event_key = ? AND processed_at IS NULL`).bind(now + 15 * 60, eventKey).run();
}

export async function publishTeamStreamNotificationEvents(context, { teamId, postId }) {
  if (!teamId || !postId) return null;
  try {
    const { env } = context;
    const keys = await getPendingTeamStreamNotificationEvents(env.DB, { teamId, postId });
    const ids = [];
    for (const key of keys) ids.push(...await reconcileTeamStreamNotificationEvent(env.DB, key));
    return await enqueueNotificationOutboxDeliveries(context, env, ids);
  } catch (error) {
    console.error("[bulletin] notification dispatch deferred", error);
    return null;
  }
}
