/**
 * POST /api/push/unsubscribe
 * Remove a Web Push subscription for the authenticated user.
 *
 * Body: { endpoint: string }
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { readPushSubscription, removePushSubscription } from "../../_lib/d1-push.js";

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
    subscription = await readPushSubscription(request, { includeKeys: false });
  } catch (error) {
    return authJson({ ok: false, error: error.message }, { status: error.status || 400 });
  }

  try {
    await removePushSubscription(env.DB, userId, subscription.endpoint);
    return withSecurityHeaders(authJson({ ok: true }));
  } catch (err) {
    console.error("[push/unsubscribe] Error:", err);
    return authJson({ ok: false, error: "Failed to remove subscription." }, { status: 500 });
  }
}
