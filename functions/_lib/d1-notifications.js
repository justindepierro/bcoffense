/**
 * d1-notifications.js
 * CRUD helpers for in-app notifications stored in D1.
 * Team-wide announcements and discussion dispatches share the durable outbox.
 */

import { createNotificationOutboxDeliveries } from "./notification-outbox.js";
import { enqueueNotificationOutboxDeliveries } from "./notification-outbox-queue.js";

const NOTIF_EXPIRY_DAYS = 30;
// Team-wide publish events can be emitted several times while a coach saves a
// script and its media. These are useful as one current alert, not dozens.
const TEAM_UPDATE_DEDUPE_WINDOWS = Object.freeze({
  // Scripts, media, and team quiz availability commonly arrive as one save
  // burst. Keep that burst as one useful player-facing update rather than
  // incrementing the bell three separate times.
  team_update: 20 * 60,
  media_update: 24 * 60 * 60,
  script_published: 24 * 60 * 60,
  new_quiz: 24 * 60 * 60,
  team_announcement: 10 * 60,
});

const STAFF_NOTIFICATION_ROLES = Object.freeze(["admin", "coach", "assistant", "assistant_coach"]);
// A coalesced refresh uses two bound values per target (notification id and
// user id) plus five shared update values. Keep below D1's 100-parameter cap.
const MAX_NOTIFICATION_REFRESH_TARGETS = 47;

/**
 * Return the D1 identity that owns an in-app notification feed.
 *
 * Player and managed-coach sessions already carry a D1 user id. The two
 * primary staff logins are static sessions, though, so they need a durable
 * team-scoped user row before the bell can receive alerts. Provision that row
 * the first time a staff member opens or polls notifications. This keeps the
 * notification recipient model identical for every staff account and avoids
 * tying delivery to whether someone has posted in a discussion before.
 */
export async function ensureNotificationUser(db, session) {
  const d1UserId = String(session?.d1UserId || "").trim();
  if (d1UserId) return d1UserId;

  const role = String(session?.role || "").trim();
  const teamId = String(session?.teamId || session?.team_id || "").trim();
  const username = String(session?.username || "").trim();
  if (!STAFF_NOTIFICATION_ROLES.includes(role) || !teamId || !username) return null;

  const email = `${username}@bcoffense.internal`;
  const existing = await db.prepare(
    "SELECT id, team_id, status FROM users WHERE email = ? LIMIT 1",
  ).bind(email).first();
  if (existing) {
    return String(existing.team_id || "") === teamId && existing.status === "active"
      ? existing.id
      : null;
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  try {
    await db.prepare(
      `INSERT INTO users (id, email, display_name, role, team_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).bind(id, email, session.label || username, role, teamId, now, now).run();
    return id;
  } catch (err) {
    // A second request may have provisioned the same static account while the
    // first was in flight. Re-read once before treating it as unavailable.
    const concurrent = await db.prepare(
      "SELECT id, team_id, status FROM users WHERE email = ? LIMIT 1",
    ).bind(email).first().catch(() => null);
    if (concurrent && String(concurrent.team_id || "") === teamId && concurrent.status === "active") {
      return concurrent.id;
    }
    throw err;
  }
}

/**
 * Create a notification for a user.
 * @param {object} opts - { userId, type, title, body, deepLink }
 */
export async function createNotification(db, { userId, type, title, body = null, deepLink = null }) {
  if (!userId || !type || !title) return null;
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + NOTIF_EXPIRY_DAYS * 86400;
  await db
    .prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, deep_link, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, userId, type, title, body, deepLink, now, expiresAt)
    .run();
  return id;
}

function nowUnix() {
  return Math.floor(Date.now() / 1000);
}

function splitRows(values, size = 80) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
  return chunks;
}

async function eventKeyDigest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function buildTeamNotificationEventKey(teamId, notification, deepLink, now) {
  const type = String(notification.type || "").trim();
  const windowSeconds = TEAM_UPDATE_DEDUPE_WINDOWS[type] || 0;
  // A team broadcast request does not currently carry a caller idempotency
  // key. The same dedupe window that governs the in-app alert supplies a
  // stable server key for network retries and accidental double-clicks.
  const windowBucket = windowSeconds > 0 ? Math.floor(now / windowSeconds) : now;
  const digest = await eventKeyDigest(`${teamId}\u0000${type}\u0000${deepLink || ""}\u0000${windowBucket}`);
  return `team-broadcast:${type}:${digest}`;
}

async function currentTeamNotificationIds(db, recipientIds, { type, deepLink, now }) {
  const windowSeconds = TEAM_UPDATE_DEDUPE_WINDOWS[type] || 0;
  if (!windowSeconds || !recipientIds.length) return new Map();
  const matches = new Map();
  for (const ids of splitRows(recipientIds)) {
    const placeholders = ids.map(() => "?").join(", ");
    const sql = type === "team_update"
      ? `SELECT id, user_id FROM notifications
          WHERE user_id IN (${placeholders}) AND type = ? AND created_at >= ?
          ORDER BY created_at DESC`
      : `SELECT id, user_id FROM notifications
          WHERE user_id IN (${placeholders}) AND type = ?
            AND COALESCE(deep_link, '') = COALESCE(?, '') AND created_at >= ?
          ORDER BY created_at DESC`;
    const params = type === "team_update"
      ? [...ids, type, now - windowSeconds]
      : [...ids, type, deepLink || null, now - windowSeconds];
    const result = await db.prepare(sql).bind(...params).all();
    for (const row of result.results || []) {
      const userId = String(row?.user_id || "");
      if (userId && row?.id && !matches.has(userId)) matches.set(userId, String(row.id));
    }
  }
  return matches;
}

async function refreshCurrentTeamNotifications(db, currentIds, { title, body, deepLink, now }) {
  const entries = [...currentIds.entries()];
  for (const group of splitRows(entries, MAX_NOTIFICATION_REFRESH_TARGETS)) {
    if (!group.length) continue;
    const targetValues = group.map(() => "(?, ?)").join(", ");
    const targetBindings = group.flatMap(([userId, id]) => [id, userId]);
    // Refresh a whole coalesced group in one statement. Besides being simpler
    // than a per-player D1 batch, this preserves enough query budget for a
    // 500-player team announcement on D1 Free.
    await db.prepare(
      `WITH target(id, user_id) AS (VALUES ${targetValues})
       UPDATE notifications
          SET title = ?, body = ?, deep_link = ?, read_at = NULL, created_at = ?, expires_at = ?
        WHERE EXISTS (
          SELECT 1 FROM target
           WHERE target.id = notifications.id
             AND target.user_id = notifications.user_id
        )`,
    ).bind(
      ...targetBindings,
      title,
      body,
      deepLink,
      now,
      now + NOTIF_EXPIRY_DAYS * 86400,
    ).run();
  }
}

/**
 * Notify every active player on a team. Used when staff publish player-facing
 * work that lives in local/cloud backup data rather than D1 rows.
 *
 * The request writes the inbox notification and matching outbox row in a
 * bounded D1 batch. Queue delivery is intentionally background work: if it
 * cannot be sent right away, the dedicated worker's repair sweep picks up the
 * pending row without making a coach's publish action fail.
 */
export async function notifyTeamPlayers(db, teamId, notification = {}, env = null, context = null) {
  if (!teamId || !notification?.type || !notification?.title) {
    return { recipients: 0, pushSent: 0, pushTotal: 0 };
  }

  const rows = await db
    .prepare(
      `SELECT id FROM users
       WHERE team_id = ?
         AND role = 'player'
         AND status = 'active'
       LIMIT 500`,
    )
    .bind(teamId)
    .all();

  const recipientIds = (rows.results || []).map((row) => String(row?.id || "")).filter(Boolean);
  const now = nowUnix();
  const body = notification.body ? String(notification.body).slice(0, 240) : null;
  const deepLink = notification.deepLink ? String(notification.deepLink).slice(0, 512) : null;
  const type = String(notification.type || "").trim();
  const title = String(notification.title || "").slice(0, 160);
  const currentIds = await currentTeamNotificationIds(db, recipientIds, { type, deepLink, now });
  await refreshCurrentTeamNotifications(db, currentIds, { title, body, deepLink, now });

  const freshRecipientIds = recipientIds.filter((id) => !currentIds.has(id));
  const outbox = await createNotificationOutboxDeliveries(db, {
    teamId,
    eventKey: await buildTeamNotificationEventKey(teamId, notification, deepLink, now),
    deliveryKind: "team_broadcast",
    recipientUserIds: freshRecipientIds,
    notification: {
      type,
      title,
      body,
      deepLink,
      tag: notification.tag || `${type}-${deepLink || "team"}`,
    },
    now,
  });
  const queue = await enqueueNotificationOutboxDeliveries(context, env, outbox.pendingIds);

  return {
    recipients: recipientIds.length,
    coalesced: currentIds.size,
    pushSent: 0,
    pushTotal: 0,
    outboxQueued: Number(queue?.queued || 0) || 0,
    outboxPending: Number(queue?.pending || 0) || 0,
    outboxScheduled: Boolean(queue?.scheduled),
  };
}

const NOTIFICATION_CATEGORY_SQL = `CASE
  WHEN type = 'team_announcement' THEN 'announcements'
  WHEN type IN ('new_quiz', 'quiz_homework') OR deep_link = 'quiz' OR deep_link LIKE 'quiz-assignment:%' THEN 'quiz'
  WHEN type IN ('player_comment', 'player_question', 'player_reply', 'coach_reply',
                'question_resolved', 'question_reopened', 'official_answer', 'reply', 'visual_reply')
    OR deep_link LIKE 'play:%' THEN 'questions'
  WHEN type IN ('script_published', 'team_reminder') OR deep_link = 'script' OR deep_link LIKE 'script:%' THEN 'practice'
  ELSE 'updates'
END`;

export const NOTIFICATION_FILTERS = new Set(["all", "questions", "quiz", "practice", "announcements"]);

export function parseNotificationCursor(value) {
  const match = /^([012])\.(\d{1,12})\.(.{1,160})$/u.exec(value || "");
  return match ? { rank: Number(match[1]), createdAt: Number(match[2]), id: match[3] } : null;
}

export function formatNotification(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body || null,
    deepLink: row.deep_link || null,
    category: row.category,
    read: row.read_at != null,
    createdAt: row.created_at,
  };
}

/** Order unread actionable updates first, then unread and read history. */
export async function getNotifications(db, userId, { limit = 25, offset = 0, filter = "all", cursor = null } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare(
      `WITH inbox AS (
        SELECT id, type, title, body, deep_link, created_at, read_at,
               ${NOTIFICATION_CATEGORY_SQL} AS category
        FROM notifications WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
      ), prioritized AS (
        SELECT *, CASE
          WHEN read_at IS NOT NULL THEN 2
          WHEN category IN ('questions', 'announcements') OR type IN ('script_published', 'quiz_homework', 'team_reminder') THEN 0
          ELSE 1 END AS rank
        FROM inbox WHERE (? = 'all' OR category = ?)
      )
      SELECT * FROM prioritized
      WHERE (? IS NULL OR rank > ? OR (rank = ? AND (created_at, id) < (?, ?)))
      ORDER BY rank ASC, created_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .bind(userId, now, filter, filter, cursor?.rank ?? null, cursor?.rank ?? null,
      cursor?.rank ?? null, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1, cursor ? 0 : offset)
    .all();
  const notifications = (rows.results || []).slice(0, limit);
  const last = notifications.at(-1);
  const nextCursor = last && rows.results.length > limit ? `${last.rank}.${last.created_at}.${last.id}` : null;
  return { notifications, hasMore: Boolean(nextCursor), nextCursor };
}

export async function getNotification(db, notifId, userId) {
  const now = Math.floor(Date.now() / 1000);
  return db.prepare(`SELECT *, ${NOTIFICATION_CATEGORY_SQL} AS category FROM notifications
    WHERE id = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?)`)
    .bind(notifId, userId, now).first();
}

/**
 * Return unread notification count for a user.
 */
export async function countUnread(db, userId) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM notifications
       WHERE user_id = ? AND read_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`,
    )
    .bind(userId, now)
    .first();
  return row?.cnt || 0;
}

/**
 * Mark a single notification read. Verifies ownership.
 */
export async function markRead(db, notifId, userId, viewed = null) {
  const now = Math.floor(Date.now() / 1000);
  // A coalesced alert can keep the same ID while replacing its content.
  const revisionCheck = viewed ? "AND created_at = ? AND title = ? AND COALESCE(body, '') = ? AND COALESCE(deep_link, '') = ?" : "";
  const revision = viewed ? [viewed.createdAt, viewed.title, viewed.body || "", viewed.deepLink || ""] : [];
  const row = await db
    .prepare(`UPDATE notifications SET read_at = COALESCE(read_at, ?)
      WHERE id = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?) ${revisionCheck} RETURNING id`)
    .bind(now, notifId, userId, now, ...revision).first();
  return Boolean(row);
}

/**
 * Mark all unread notifications read for a user.
 */
export async function markAllRead(db, userId) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`)
    .bind(now, userId)
    .run();
}
