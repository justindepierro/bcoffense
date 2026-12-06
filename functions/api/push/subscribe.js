/**
 * POST /api/push/subscribe
 * Save a Web Push subscription for the authenticated user.
 *
 * Body: PushSubscription JSON { endpoint, keys: { p256dh, auth } }
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { readPushSubscription, savePushSubscription } from "../../_lib/d1-push.js";

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "POST") {
    return authJson({ ok: false, error: "Method not allowed." }, { status: 405 });
  }

  const session = await getSessionFromRequest(request, env);
  if (!session) {
    return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  }

  if (!env.DB) {
    return authJson({ ok: false, error: "Database not configured." }, { status: 503 });
  }

  const userId = session.d1UserId;
  if (session.role !== "player" || !userId) {
    return withSecurityHeaders(authJson({ ok: true, skipped: true }));
  }

  let subscription;
  try {
    subscription = await readPushSubscription(request);
  } catch (error) {
    return authJson({ ok: false, error: error.message }, { status: error.status || 400 });
  }

  const userAgent = request.headers.get("User-Agent") || null;

  try {
    await savePushSubscription(env.DB, userId, subscription, userAgent);
    return withSecurityHeaders(authJson({ ok: true }));
  } catch (err) {
    console.error("[push/subscribe] Error:", err);
    return authJson({ ok: false, error: "Failed to save subscription." }, { status: 500 });
  }
}
