import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import {
  eventRsvpDenied, normalizeEventRsvp, normalizeEventRsvpPostId, readPlayerEventRsvp, readStaffEventRsvps, savePlayerEventRsvp,
} from "../_lib/team-event-rsvp.js";
import { TeamStreamError, canPublishTeamStream } from "../_lib/team-stream.js";

function checkExpectedOwner(session, actor, team) {
  if (actor !== (session.d1UserId || session.username) || team !== session.teamId) {
    throw new TeamStreamError("Your team or account changed. Reopen the event and try again.", 409, "stream_account_changed");
  }
}

async function rsvpSession(context, { write = false } = {}) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to open this event response.", 401, "stream_sign_in_required");
  if (!context.env.DB || !session.teamId) throw new TeamStreamError("Team access is unavailable.", 503, "stream_unavailable");
  const player = session.role === "player" && Boolean(session.d1UserId);
  if (!player && (write || !canPublishTeamStream(session))) throw eventRsvpDenied();
  const actor = context.request.headers.get("X-BC-Expected-Actor");
  const team = context.request.headers.get("X-BC-Expected-Team");
  if (actor !== null || team !== null) checkExpectedOwner(session, actor, team);
  return session;
}

function rsvpError(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team event rsvp] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Event responses are temporarily unavailable. Try again." }, { status: 503 });
}

export async function onRequestGet(context) {
  try {
    const session = await rsvpSession(context);
    const postId = normalizeEventRsvpPostId(new URL(context.request.url).searchParams.get("post"));
    const { DB: db } = context.env;
    const result = session.role === "player" ? await readPlayerEventRsvp(db, session, postId) : await readStaffEventRsvps(db, session.teamId, postId);
    return authJson({ ok: true, ...result });
  } catch (error) {
    return rsvpError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await rsvpSession(context, { write: true });
    const body = await readBoundedJsonObject(context.request, { maxBytes: 4096 });
    checkExpectedOwner(session, body.expectedActor, body.expectedTeamId);
    const result = await savePlayerEventRsvp(context.env.DB, session, normalizeEventRsvp(body));
    return authJson({ ok: true, ...result });
  } catch (error) {
    return rsvpError(error);
  }
}
