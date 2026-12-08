import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { expectedCalendarSubscriptionVersion, teamCalendarSubscriptionUrl } from "../_lib/team-calendar-subscription.js";
import {
  TEAM_STREAM_PUBLISHER_FENCE, TeamStreamError, canPublishTeamStream, isTeamStreamReadRole, teamStreamPublisherFenceBinds,
} from "../_lib/team-stream.js";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

function unavailable() {
  return new TeamStreamError("Calendar subscriptions are temporarily unavailable. Try again.", 503, "calendar_subscription_unavailable");
}

function denied() {
  return new TeamStreamError("Team publishing access is required to manage the calendar link.", 403, "calendar_subscription_denied");
}

async function readSubscriptionSession(context, requireManager) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to subscribe to the team calendar.", 401, "calendar_sign_in_required");
  if (!isTeamStreamReadRole(session.role)) throw denied();
  if (!context.env.DB || !session.teamId) throw unavailable();
  const actor = session.d1UserId || session.username;
  const { headers: requestHeaders } = context.request;
  if (!actor || requestHeaders.get("X-BC-Expected-Actor") !== actor || requestHeaders.get("X-BC-Expected-Team") !== session.teamId) {
    throw new TeamStreamError("Your team or account changed. Reopen Home and try again.", 409, "calendar_account_changed");
  }
  if (requireManager && !canPublishTeamStream(session)) throw denied();
  return session;
}

async function subscriptionResponse(context, session, version) {
  const url = version ? await teamCalendarSubscriptionUrl(context.env, context.request, version) : null;
  return authJson({ ok: true, url, version, canManage: canPublishTeamStream(session) }, {
    headers: version ? { ...headers, ETag: `"${version}"` } : headers,
  });
}

function errorResponse(error) {
  if (!(error instanceof TeamStreamError)) {
    console.error("[team calendar subscription] request failed", error);
    error = unavailable();
  }
  return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status, headers });
}

export async function onRequestGet(context) {
  try {
    const session = await readSubscriptionSession(context, false);
    const row = await context.env.DB.prepare("SELECT version FROM team_calendar_subscriptions WHERE team_id = ?")
      .bind(session.teamId).first();
    return await subscriptionResponse(context, session, row?.version ?? null);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await readSubscriptionSession(context, true);
    const row = await context.env.DB.prepare(`INSERT INTO team_calendar_subscriptions (team_id, version)
      SELECT id, ? FROM teams WHERE id = ? AND ${TEAM_STREAM_PUBLISHER_FENCE}
      ON CONFLICT(team_id) DO UPDATE SET version = team_calendar_subscriptions.version
      RETURNING version`).bind(crypto.randomUUID(), session.teamId, ...teamStreamPublisherFenceBinds(session)).first();
    if (!row) throw denied();
    return await subscriptionResponse(context, session, row.version);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function onRequestDelete(context) {
  try {
    const session = await readSubscriptionSession(context, true);
    const version = expectedCalendarSubscriptionVersion(context.request);
    if (!version) throw new TeamStreamError("Reload the calendar link before revoking it.", 428, "calendar_subscription_version_required");
    const db = context.env.DB;
    const publisher = teamStreamPublisherFenceBinds(session);
    const removed = await db.prepare(`DELETE FROM team_calendar_subscriptions
      WHERE team_id = ? AND version = ? AND ${TEAM_STREAM_PUBLISHER_FENCE}
      RETURNING version`).bind(session.teamId, version, ...publisher).first();
    if (!removed) {
      const current = await db.prepare(`SELECT
        (SELECT version FROM team_calendar_subscriptions WHERE team_id = ?) AS version,
        ${TEAM_STREAM_PUBLISHER_FENCE} AS allowed`).bind(session.teamId, ...publisher).first();
      if (!current?.allowed) throw denied();
      if (current.version) {
        throw new TeamStreamError("The subscription link changed. Review the current link before revoking it.", 412, "calendar_subscription_changed");
      }
    }
    return await subscriptionResponse(context, session, null);
  } catch (error) {
    return errorResponse(error);
  }
}
