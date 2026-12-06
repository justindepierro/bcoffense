/**
 * GET /api/notifications/count — unread count only (lightweight poll)
 */

import { getSessionFromContext, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { matchesExpectedNotificationAccount } from "../../_lib/notification-account.js";
import { countUnread, ensureNotificationUser } from "../../_lib/d1-notifications.js";

export async function onRequestGet(context) {
  const { request, env } = context;

  const session = await getSessionFromContext(context);
  if (!session) return authJson({ ok: false, unread: 0 }, { status: 401 });
  if (!matchesExpectedNotificationAccount(request, session)) {
    return authJson({ ok: false, error: "Your Updates account changed." }, { status: 409 });
  }
  if (!env.DB) return authJson({ ok: false, error: "Updates are unavailable." }, { status: 503 });

  const userId = await ensureNotificationUser(env.DB, session);
  if (!userId) return authJson({ ok: false, error: "Updates are unavailable for this account." }, { status: 503 });
  const unread = await countUnread(env.DB, userId);

  return withSecurityHeaders(authJson({ ok: true, unread }));
}
