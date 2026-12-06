import { getSessionFromContext, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { matchesExpectedNotificationAccount } from "../../_lib/notification-account.js";
import { hasActivePushSubscription, readPushSubscription } from "../../_lib/d1-push.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = await getSessionFromContext(context);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!matchesExpectedNotificationAccount(request, session)) {
    return authJson({ ok: false, error: "Your alert account changed." }, { status: 409 });
  }
  if (session.role !== "player" || !session.d1UserId) {
    return authJson({ ok: false, error: "Alerts require a player account." }, { status: 403 });
  }
  if (!env.DB) return authJson({ ok: false, error: "Alert setup is unavailable." }, { status: 503 });

  let subscription;
  try {
    subscription = await readPushSubscription(request);
  } catch (error) {
    return authJson({ ok: false, error: error.message }, { status: error.status || 400 });
  }

  const registered = await hasActivePushSubscription(env.DB, session.d1UserId, subscription);
  return withSecurityHeaders(authJson({ ok: true, registered }));
}
