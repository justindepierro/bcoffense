import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { TeamStreamError, canPublishTeamStream } from "../_lib/team-stream.js";
import {
  normalizeTeamStreamPlayReviewCompletion, playReviewAccessDenied, readPlayReviewPostId, readStaffPlayReviewProgress,
  savePlayerPlayReviewCompletion,
} from "../_lib/team-stream-play-review-progress.js";

function assertExpectedOwner(session, actor, team) {
  if (actor !== (session.d1UserId || session.username) || team !== session.teamId) {
    throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
  }
}

async function reviewSession(context, { write = false } = {}) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to view play reviews.", 401, "stream_sign_in_required");
  if (!context.env.DB || !session.teamId) throw new TeamStreamError("Team access is unavailable.", 503, "stream_unavailable");
  const allowed = write ? session.role === "player" && Boolean(session.d1UserId) : canPublishTeamStream(session);
  if (!allowed) throw playReviewAccessDenied();
  const actor = context.request.headers.get("X-BC-Expected-Actor");
  const team = context.request.headers.get("X-BC-Expected-Team");
  if (actor !== null || team !== null) assertExpectedOwner(session, actor, team);
  return session;
}

function reviewError(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team play review] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Play review progress is temporarily unavailable. Try again." }, { status: 503 });
}

export async function onRequestGet(context) {
  try {
    const session = await reviewSession(context);
    const postId = readPlayReviewPostId(new URL(context.request.url).searchParams.get("post"));
    return authJson({ ok: true, ...await readStaffPlayReviewProgress(context.env, session, postId) });
  } catch (error) {
    return reviewError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await reviewSession(context, { write: true });
    const body = await readBoundedJsonObject(context.request, { maxBytes: 4096 });
    assertExpectedOwner(session, body.expectedActor, body.expectedTeamId);
    const input = normalizeTeamStreamPlayReviewCompletion(body);
    return authJson({ ok: true, ...await savePlayerPlayReviewCompletion(context.env, session, input) });
  } catch (error) {
    return reviewError(error);
  }
}
