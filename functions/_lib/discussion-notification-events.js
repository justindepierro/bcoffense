/** Durable discussion-to-inbox dispatch, shared by Pages and the repair Worker. */

import { createNotificationOutboxDeliveries } from "./notification-outbox.js";
import { enqueueNotificationOutboxDeliveries } from "./notification-outbox-queue.js";
import { discussionDeliveryRecipientsSql } from "./discussion-notification-audience.js";

export function insertDiscussionNotificationEvent(db, postId, eventType, now, { afterChange = false, revision = "", authorId = null, threadId = null } = {}) {
  const eventKey = `discussion:${eventType}:${postId}${revision ? `:${revision}` : ""}`;
  return db.prepare(
    `INSERT OR IGNORE INTO discussion_notification_events (event_key, post_id, event_type, created_at)
     SELECT ?, id, ?, ? FROM discussion_posts
      WHERE id = ? AND deleted_at IS NULL AND moderation_status = 'approved'
        AND (? IS NULL OR author_id = ?) AND (? IS NULL OR thread_id = ?)
        ${afterChange ? "AND changes() > 0" : ""}`,
  ).bind(eventKey, eventType, now, postId, authorId, authorId, threadId, threadId);
}

export async function getPendingDiscussionNotificationEvents(db, { postId = "", limit = 3 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const scope = postId ? "AND post_id = ?" : "";
  const values = postId ? [now, postId, limit] : [now, limit];
  const rows = await db.prepare(
    `SELECT event_key FROM discussion_notification_events
      WHERE processed_at IS NULL AND retry_at <= ? ${scope}
      ORDER BY retry_at, created_at, event_key LIMIT ?`,
  ).bind(...values).all();
  return (rows.results || []).map((row) => row.event_key);
}

function discussionNotification(row) {
  const titles = {
    player_question: "A player asked a question",
    player_comment: "A player commented",
    player_reply: "A player replied",
    reply: "A teammate replied to your post",
    coach_note: "A coach posted a play note",
    coach_reply: "A coach replied to your post",
    visual_reply: "A coach added a marked-up reply",
    question_resolved: "Your question was resolved",
    question_reopened: "A question was reopened",
    official_answer: "A coach marked an official answer",
  };
  const type = row.notification_type === "coach_note" ? "coach_reply" : row.notification_type;
  return {
    type,
    title: titles[row.notification_type],
    body: "Open the play discussion to see the update.",
    deepLink: `play:${encodeURIComponent(row.play_id)}?post=${encodeURIComponent(row.post_id)}`,
  };
}

export async function reconcileDiscussionNotificationEvent(db, eventKey, now = Math.floor(Date.now() / 1000)) {
  const rows = await db.prepare(
    `${discussionDeliveryRecipientsSql("?")} ORDER BY recipient_user_id LIMIT 500`,
  ).bind(eventKey).all();
  const groups = new Map();
  for (const row of rows.results || []) {
    if (!groups.has(row.notification_type)) groups.set(row.notification_type, []);
    groups.get(row.notification_type).push(row);
  }

  const pendingIds = [];
  for (const recipients of groups.values()) {
    const [first] = recipients;
    const outbox = await createNotificationOutboxDeliveries(db, {
      teamId: first.team_id,
      eventKey,
      deliveryKind: "discussion",
      recipientUserIds: recipients.map((row) => row.recipient_user_id),
      notification: discussionNotification(first),
      now,
    });
    pendingIds.push(...outbox.pendingIds);
  }

  await db.prepare(
    `UPDATE discussion_notification_events SET processed_at = ?
      WHERE event_key = ? AND processed_at IS NULL`,
  ).bind(now, eventKey).run();
  return pendingIds;
}

export async function deferDiscussionNotificationEvent(db, eventKey, now) {
  // Keep a repeatedly failing event from monopolizing the bounded sweep.
  await db.prepare(
    `UPDATE discussion_notification_events SET retry_at = ?
      WHERE event_key = ? AND processed_at IS NULL`,
  ).bind(now + 15 * 60, eventKey).run();
}

export async function publishDiscussionNotificationEvents(context, postId) {
  try {
    const { env } = context;
    const pendingKeys = await getPendingDiscussionNotificationEvents(env.DB, { postId });
    const pendingIds = [];
    for (const key of pendingKeys) {
      pendingIds.push(...await reconcileDiscussionNotificationEvent(env.DB, key));
    }
    return await enqueueNotificationOutboxDeliveries(context, env, pendingIds);
  } catch (error) {
    // The post and its event have already committed. Cron can resume fan-out
    // using the same event key, without duplicating inbox entries.
    console.error("[discussion] notification dispatch deferred", error);
    return null;
  }
}
