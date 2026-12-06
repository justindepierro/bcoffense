import { createNotificationOutboxDeliveries } from "./notification-outbox.js";

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export const TEAM_ANNOUNCEMENT_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function getTeamAnnouncement(db, teamId, id) {
  return db.prepare(`SELECT id, team_id, body, created_at, processed_at FROM team_announcements
    WHERE team_id = ? AND id = ?`).bind(teamId, id).first();
}

export async function listTeamAnnouncements(db, teamId, before = null) {
  const limit = 20;
  const cursorFilter = before ? "AND (created_at < ? OR (created_at = ? AND id < ?))" : "";
  const values = before ? [before.createdAt, before.createdAt, before.id] : [];
  const { results = [] } = await db.prepare(`SELECT id, body, created_at, processed_at
    FROM team_announcements WHERE team_id = ? ${cursorFilter}
    ORDER BY created_at DESC, id DESC LIMIT ?`).bind(teamId, ...values, limit + 1).all();
  const announcements = results.slice(0, limit);
  const last = announcements.at(-1);
  return { announcements, nextCursor: results.length > limit ? `${last.created_at}:${last.id}` : null };
}

export async function saveTeamAnnouncement(db, { teamId, id, body }) {
  await db.prepare(`INSERT INTO team_announcements (team_id, id, body, created_at)
    VALUES (?, ?, ?, ?) ON CONFLICT (team_id, id) DO NOTHING`)
    .bind(teamId, id, body, nowSeconds()).run();
  return getTeamAnnouncement(db, teamId, id);
}

export async function dispatchTeamAnnouncement(db, announcement, now = nowSeconds()) {
  if (announcement.processed_at != null) return [];
  const { team_id: teamId, id } = announcement;
  const { results } = await db.prepare(`SELECT id FROM users
    WHERE team_id = ? AND role = 'player' AND status = 'active'
    ORDER BY id LIMIT 500`).bind(teamId).all();
  const { pendingIds } = await createNotificationOutboxDeliveries(db, {
    teamId,
    eventKey: `team-announcement:${teamId}:${id}`,
    deliveryKind: "team_broadcast",
    recipientUserIds: (results || []).map((user) => user.id),
    notification: {
      type: "team_announcement",
      title: "New team announcement",
      body: announcement.body.slice(0, 240),
      deepLink: `announcement:${id}`,
      tag: `announcement-${id}`,
    },
    now,
  });
  await db.prepare(`UPDATE team_announcements SET processed_at = ?
    WHERE team_id = ? AND id = ? AND processed_at IS NULL`).bind(now, teamId, id).run();
  return pendingIds;
}

export async function reconcilePendingTeamAnnouncements(db, now = nowSeconds()) {
  const announcement = await db.prepare(`SELECT id, team_id, body, created_at, processed_at
    FROM team_announcements WHERE processed_at IS NULL AND retry_at <= ?
    ORDER BY retry_at, created_at LIMIT 1`).bind(now).first();
  if (!announcement) return [];
  try {
    return await dispatchTeamAnnouncement(db, announcement, now);
  } catch (error) {
    await db.prepare(`UPDATE team_announcements SET retry_at = ?
      WHERE team_id = ? AND id = ? AND processed_at IS NULL`)
      .bind(now + 15 * 60, announcement.team_id, announcement.id).run();
    throw error;
  }
}
