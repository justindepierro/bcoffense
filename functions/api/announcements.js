import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { enqueueNotificationOutboxDeliveries } from "../_lib/notification-outbox-queue.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { hasCoachPermission, isManagedCoachSession } from "../_lib/staff-access.js";
import { TEAM_ANNOUNCEMENT_ID_PATTERN, dispatchTeamAnnouncement, getTeamAnnouncement, listTeamAnnouncements, saveTeamAnnouncement } from "../_lib/team-announcements.js";

function canPublishAnnouncement(session) {
  return ["admin", "coach", "assistant", "assistant_coach"].includes(session.role) &&
    (!isManagedCoachSession(session) || hasCoachPermission(session, "feature:publish_team"));
}

function publicAnnouncement(announcement) {
  return {
    id: announcement.id,
    body: announcement.body,
    createdAt: announcement.created_at,
    published: announcement.processed_at != null,
  };
}

function respondWithAnnouncement(announcement, status = 200) {
  return authJson({ ok: true, announcement: publicAnnouncement(announcement) }, { status });
}

export async function onRequestGet(context) {
  const session = await getSessionFromContext(context);
  if (!session) return authJson({ ok: false, error: "Sign in to open this announcement." }, { status: 401 });
  if (!context.env.DB || !session.teamId) return authJson({ ok: false, error: "Team access unavailable." }, { status: 503 });
  const params = new URL(context.request.url).searchParams;
  if (params.get("history") === "1") {
    if (!canPublishAnnouncement(session)) return authJson({ ok: false, error: "Coach publishing access required." }, { status: 403 });
    const cursor = params.get("before");
    let before = null;
    if (cursor) {
      const [seconds, id, extra] = cursor.split(":");
      const createdAt = Number(seconds);
      if (extra !== undefined || !/^\d{1,12}$/.test(seconds) || !TEAM_ANNOUNCEMENT_ID_PATTERN.test(id || "")) {
        return authJson({ ok: false, error: "Invalid announcement history cursor." }, { status: 400 });
      }
      before = { createdAt, id };
    }
    const result = await listTeamAnnouncements(context.env.DB, session.teamId, before);
    return authJson({ ok: true, announcements: result.announcements.map(publicAnnouncement), nextCursor: result.nextCursor });
  }

  const id = params.get("id") || "";
  if (!TEAM_ANNOUNCEMENT_ID_PATTERN.test(id)) return authJson({ ok: false, error: "Announcement not found." }, { status: 404 });
  const announcement = await getTeamAnnouncement(context.env.DB, session.teamId, id);
  return announcement ? respondWithAnnouncement(announcement)
    : authJson({ ok: false, error: "Announcement not found." }, { status: 404 });
}

export async function onRequestPost(context) {
  const { env, request } = context;
  const session = await getSessionFromContext(context);
  if (!session) return authJson({ ok: false, error: "Sign in to send an announcement." }, { status: 401 });
  if (!canPublishAnnouncement(session)) {
    return authJson({ ok: false, error: "Coach publishing access required." }, { status: 403 });
  }
  if (!env.DB || !session.teamId) return authJson({ ok: false, error: "Team access unavailable." }, { status: 503 });

  let input;
  try {
    input = await readBoundedJsonObject(request, { maxBytes: 16 * 1024 });
  } catch (error) {
    return authJson({ ok: false, error: "Invalid announcement request." }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }
  if (input.teamId !== session.teamId || input.actor !== (session.d1UserId || session.username)) {
    return authJson({ ok: false, error: "Team or account changed. Open Settings and try again." }, { status: 409 });
  }
  const id = typeof input.id === "string" ? input.id : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!TEAM_ANNOUNCEMENT_ID_PATTERN.test(id) || !body || body.length > 2000) {
    return authJson({ ok: false, error: "Enter an announcement of 1 to 2,000 characters." }, { status: 422 });
  }
  const announcement = await saveTeamAnnouncement(env.DB, { teamId: session.teamId, id, body });
  if (announcement.body !== body) {
    return authJson({ ok: false, error: "This request ID already belongs to an announcement." }, { status: 409 });
  }
  if (announcement.processed_at == null) {
    // The announcement is durable. The Worker can reconcile it if this
    // background attempt stops before notification rows are written.
    const publish = dispatchTeamAnnouncement(env.DB, announcement)
      .then((ids) => enqueueNotificationOutboxDeliveries(null, env, ids))
      .catch((error) => console.error("[team announcement] Notification delivery will retry", error));
    if (typeof context.waitUntil === "function") context.waitUntil(publish);
    else await publish;
  }
  return respondWithAnnouncement(announcement, 201);
}
