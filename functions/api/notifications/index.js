/**
 * GET  /api/notifications         — list notifications (paginated)
 * POST /api/notifications/mark-all-read — mark all read
 */

import { getSessionFromContext, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { getLeaderboardTeamId, getStaffActivity } from "../../_lib/d1-leaderboard.js";
import { hasCoachPermission } from "../../_lib/staff-access.js";
import { matchesExpectedNotificationAccount } from "../../_lib/notification-account.js";
import {
  getNotifications, countUnread, markAllRead, ensureNotificationUser,
  formatNotification, NOTIFICATION_FILTERS, parseNotificationCursor,
} from "../../_lib/d1-notifications.js";

export async function onRequestGet(context) {
  const { request, env } = context;

  const session = await getSessionFromContext(context);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!matchesExpectedNotificationAccount(request, session)) {
    return authJson({ ok: false, error: "Your Updates account changed." }, { status: 409 });
  }
  if (!env.DB) return authJson({ ok: false, error: "Database not configured." }, { status: 503 });

  const query = new URL(request.url).searchParams;
  if (query.get("filter") === "activity") {
    if (!hasCoachPermission(session, "tab:leaderboard")) return authJson({ ok: false }, { status: 403 });
    const teamId = await getLeaderboardTeamId(env.DB, session);
    if (!teamId) return authJson({ ok: false }, { status: 403 });
    const limit = Math.max(1, Math.min(50, parseInt(query.get("limit"), 10) || 25));
    const offset = Math.max(0, parseInt(query.get("offset"), 10) || 0);
    const activity = await getStaffActivity(env.DB, teamId, limit, offset);
    return withSecurityHeaders(authJson({ ok: true, ...activity }));
  }
  const userId = await ensureNotificationUser(env.DB, session);
  if (!userId) return authJson({ ok: false, error: "Updates are unavailable for this account." }, { status: 503 });

  const url = new URL(request.url);
  const offset = Math.max(0, parseInt(url.searchParams.get("offset"), 10) || 0);
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit"), 10) || 25));
  const filter = url.searchParams.get("filter") || "all";
  const rawCursor = url.searchParams.get("cursor");
  const cursor = parseNotificationCursor(rawCursor);
  if (!NOTIFICATION_FILTERS.has(filter) || (rawCursor && !cursor)) {
    return authJson({ ok: false, error: "Invalid update filter or page." }, { status: 400 });
  }

  const [{ notifications, hasMore, nextCursor }, unread] = await Promise.all([
    getNotifications(env.DB, userId, { limit, offset, filter, cursor }),
    countUnread(env.DB, userId),
  ]);

  return withSecurityHeaders(
    authJson({
      ok: true,
      notifications: notifications.map(formatNotification),
      hasMore,
      nextCursor,
      unread,
    }),
  );
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const session = await getSessionFromContext(context);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!matchesExpectedNotificationAccount(request, session)) {
    return authJson({ ok: false, error: "Your Updates account changed." }, { status: 409 });
  }
  if (!env.DB) return authJson({ ok: false, error: "Database not configured." }, { status: 503 });

  const userId = await ensureNotificationUser(env.DB, session);
  if (!userId) return authJson({ ok: false, error: "Updates are unavailable for this account." }, { status: 503 });

  await markAllRead(env.DB, userId);
  return withSecurityHeaders(authJson({ ok: true }));
}
