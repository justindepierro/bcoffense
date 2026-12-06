/** Resolve or acknowledge a notification for its signed-in recipient. */
import { getSessionFromContext, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { markRead, getNotification, formatNotification, ensureNotificationUser } from "../../_lib/d1-notifications.js";
import { matchesExpectedNotificationAccount } from "../../_lib/notification-account.js";
import { readBoundedJsonObject } from "../../_lib/request-body.js";

function unavailable() {
  return authJson({ ok: false, error: "Update unavailable." }, { status: 404 });
}

async function notificationRecipient(context) {
  const { env, params } = context;
  const session = await getSessionFromContext(context);
  if (!session) return { failure: authJson({ ok: false, error: "Authentication required." }, { status: 401 }) };
  if (!matchesExpectedNotificationAccount(context.request, session)) {
    return { failure: authJson({ ok: false, error: "Your Updates account changed." }, { status: 409 }) };
  }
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
  let viewed = null;
  if (context.request.body) {
    try {
      viewed = await readBoundedJsonObject(context.request, { maxBytes: 8192 });
    } catch (error) {
      return authJson({ ok: false, error: "Invalid update read request." }, { status: error.status || 400 });
    }
    if (!Number.isInteger(viewed.createdAt) || typeof viewed.title !== "string" ||
        (viewed.body !== null && typeof viewed.body !== "string") ||
        (viewed.deepLink !== null && typeof viewed.deepLink !== "string")) {
      return authJson({ ok: false, error: "Invalid update revision." }, { status: 422 });
    }
  }
  if (await markRead(db, notifId, userId, viewed)) return withSecurityHeaders(authJson({ ok: true }));
  if (viewed && await getNotification(db, notifId, userId)) {
    return authJson({ ok: false, code: "update_changed", error: "This update changed." }, { status: 409 });
  }
  return unavailable();
}
