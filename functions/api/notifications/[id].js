/** Resolve or acknowledge a notification for its signed-in recipient. */
import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { markRead, getNotification, formatNotification, ensureNotificationUser } from "../../_lib/d1-notifications.js";

function unavailable() {
  return authJson({ ok: false, error: "Update unavailable." }, { status: 404 });
}

async function notificationRecipient(context) {
  const { env, params } = context;
  const session = await getSessionFromRequest(context.request, env);
  if (!session) return { failure: authJson({ ok: false, error: "Authentication required." }, { status: 401 }) };
  if (!env.DB) return { failure: authJson({ ok: false, error: "Database not configured." }, { status: 503 }) };

  const notifId = String(params.id || "").trim();
  if (!notifId || notifId.length > 160) {
    return { failure: authJson({ ok: false, error: "Invalid update ID." }, { status: 400 }) };
  }
  const userId = await ensureNotificationUser(env.DB, session);
  return userId ? { db: env.DB, notifId, userId } : { failure: unavailable() };
}

export async function onRequestGet(context) {
  const { db, notifId, userId, failure } = await notificationRecipient(context);
  if (failure) return failure;
  const row = await getNotification(db, notifId, userId);
  return row ? withSecurityHeaders(authJson({ ok: true, notification: formatNotification(row) })) : unavailable();
}

export async function onRequestPatch(context) {
  const { db, notifId, userId, failure } = await notificationRecipient(context);
  if (failure) return failure;
  return await markRead(db, notifId, userId) ? withSecurityHeaders(authJson({ ok: true })) : unavailable();
}
