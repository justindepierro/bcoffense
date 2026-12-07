import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { TeamStreamError } from "../_lib/team-stream-errors.js";
import {
  normalizePollPostId, normalizePollVote, pollVoteDenied, readTeamStreamPoll, saveTeamStreamPollVote,
} from "../_lib/team-stream-poll-votes.js";
import { isTeamStreamReadRole } from "../_lib/team-stream.js";

function checkExpectedOwner(session, actor, team) {
  if (actor !== (session.d1UserId || session.username) || team !== session.teamId) {
    throw new TeamStreamError("Your team or account changed. Reopen the poll and try again.", 409, "stream_account_changed");
  }
}

async function pollSession(context) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to open this poll.", 401, "stream_sign_in_required");
  if (!isTeamStreamReadRole(session.role)) throw new TeamStreamError("Bulletin Board access is required.", 403, "stream_access_denied");
  if (!context.env.DB || !session.teamId) throw new TeamStreamError("Team access is unavailable.", 503, "stream_unavailable");
  const actor = context.request.headers.get("X-BC-Expected-Actor");
  const team = context.request.headers.get("X-BC-Expected-Team");
  if (actor !== null || team !== null) checkExpectedOwner(session, actor, team);
  return session;
}

function pollError(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team poll] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Polls are temporarily unavailable. Try again." }, { status: 503 });
}

export async function onRequestGet(context) {
  try {
    const session = await pollSession(context);
    const postId = normalizePollPostId(new URL(context.request.url).searchParams.get("post"));
    return authJson({ ok: true, ...await readTeamStreamPoll(context.env.DB, session, postId) });
  } catch (error) {
    return pollError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await pollSession(context);
    if (session.role !== "player" || !session.d1UserId) throw pollVoteDenied();
    const body = await readBoundedJsonObject(context.request, { maxBytes: 4096 });
    checkExpectedOwner(session, body.expectedActor, body.expectedTeamId);
    return authJson({ ok: true, ...await saveTeamStreamPollVote(context.env.DB, session, normalizePollVote(body)) });
  } catch (error) {
    return pollError(error);
  }
}
