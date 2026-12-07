import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { TeamStreamError, canPublishTeamStream } from "../_lib/team-stream.js";
import {
  normalizeTeamStreamAcknowledgment, readAcknowledgmentPostId, readStaffPostAcknowledgments,
  savePlayerPostAcknowledgment, teamStreamAcknowledgmentDenied,
} from "../_lib/team-stream-post-acknowledgments.js";

function assertExpectedOwner(session, actor, team) {
  if (actor !== (session.d1UserId || session.username) || team !== session.teamId) {
    throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
  }
}

async function acknowledgmentSession(context, { write = false } = {}) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to open read confirmations.", 401, "stream_sign_in_required");
  if (!context.env.DB || !session.teamId) throw new TeamStreamError("Team access is unavailable.", 503, "stream_unavailable");
  const allowed = write ? session.role === "player" && Boolean(session.d1UserId) : canPublishTeamStream(session);
  if (!allowed) throw teamStreamAcknowledgmentDenied();
  const actor = context.request.headers.get("X-BC-Expected-Actor");
  const team = context.request.headers.get("X-BC-Expected-Team");
  if (actor !== null || team !== null) assertExpectedOwner(session, actor, team);
  return session;
}

function acknowledgmentError(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team post acknowledgment] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Read confirmations are temporarily unavailable. Try again." }, { status: 503 });
}

export async function onRequestGet(context) {
  try {
    const session = await acknowledgmentSession(context);
    const postId = readAcknowledgmentPostId(new URL(context.request.url).searchParams.get("post"));
    return authJson({ ok: true, ...await readStaffPostAcknowledgments(context.env.DB, session, postId) });
  } catch (error) {
    return acknowledgmentError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await acknowledgmentSession(context, { write: true });
    const body = await readBoundedJsonObject(context.request, { maxBytes: 4096 });
    assertExpectedOwner(session, body.expectedActor, body.expectedTeamId);
    return authJson({ ok: true, ...await savePlayerPostAcknowledgment(context.env.DB, session, normalizeTeamStreamAcknowledgment(body)) });
  } catch (error) {
    return acknowledgmentError(error);
  }
}
