import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { TeamStreamError, canPublishTeamStream } from "../_lib/team-stream.js";
import {
  changeTeamStreamReminder, readTeamStreamReminders, teamStreamReminderDenied,
} from "../_lib/team-stream-reminder-management.js";

function assertExpectedOwner(session, actor, team) {
  if (actor !== (session.d1UserId || session.username) || team !== session.teamId) {
    throw new TeamStreamError("Your team or account changed. Reopen Reminders and try again.", 409, "stream_account_changed");
  }
}

async function reminderSession(context) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to manage Bulletin Board reminders.", 401, "stream_sign_in_required");
  if (!context.env.DB || !session.teamId) throw new TeamStreamError("Team access is unavailable.", 503, "stream_unavailable");
  if (!canPublishTeamStream(session)) throw teamStreamReminderDenied();
  return session;
}

function reminderError(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team stream reminders] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Reminders are temporarily unavailable. Try again." }, { status: 503 });
}

export async function onRequestGet(context) {
  try {
    const session = await reminderSession(context);
    const { request } = context;
    const actor = request.headers.get("X-BC-Expected-Actor");
    const team = request.headers.get("X-BC-Expected-Team");
    if (actor !== null || team !== null) assertExpectedOwner(session, actor, team);
    const postId = new URL(request.url).searchParams.get("post");
    return authJson({ ok: true, ...await readTeamStreamReminders(context.env.DB, session, postId) });
  } catch (error) {
    return reminderError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await reminderSession(context);
    const body = await readBoundedJsonObject(context.request, { maxBytes: 4096 });
    assertExpectedOwner(session, body.expectedActor, body.expectedTeamId);
    const result = await changeTeamStreamReminder(context.env.DB, session, body);
    return authJson({ ok: true, ...result }, { status: body.action === "schedule" ? 201 : 200 });
  } catch (error) {
    return reminderError(error);
  }
}
