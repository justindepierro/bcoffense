import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { TEAM_STREAM_POST_ID, TeamStreamError, assertTeamStreamScope, readTeamStreamScope } from "../_lib/team-stream.js";
import { formatTeamStreamAudience, teamStreamPlayerAudienceSql } from "../_lib/team-stream-audience.js";

const CALENDAR_ROLES = new Set(["player", "admin", "coach", "assistant", "assistant_coach"]);
const MONTH = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/;
const DATE = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const PAGE_SIZE = 100;

function calendarError(status, code, description) {
  return new TeamStreamError(description, status, code);
}

function monthRange(month) {
  if (!MONTH.test(month || "")) throw calendarError(400, "calendar_invalid_month", "Choose a valid calendar month.");
  const first = `${month}-01`;
  const last = new Date(`${first}T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return [first, last.toISOString().slice(0, 10)];
}

function calendarCursor(cursor) {
  if (cursor === null) return ["", "", ""];
  const [date, time, id, rest] = cursor.split("|");
  if (cursor.length > 60 || rest !== undefined || !DATE.test(date) || (time !== "" && !TIME.test(time)) || !TEAM_STREAM_POST_ID.test(id)) {
    throw calendarError(400, "calendar_invalid_page", "Choose a valid calendar page.");
  }
  return [date, time, id.toLowerCase()];
}

function compactEvent({ id, details, sequence, status, changed_at, audience_json, post_to_bulletin, source_id, replacement_date }) {
  const { kind, title, date, startTime, endDate, endTime, timeZone, location } = JSON.parse(details);
  const audience = formatTeamStreamAudience(audience_json);
  return { id, event: { kind, title, date, startTime, endDate, endTime, timeZone, location,
    ...(sequence > 0 ? { sequence, status, changedAt: changed_at } : {}) },
    ...(source_id ? { sourceId: source_id, replacementDate: replacement_date } : {}),
    ...(post_to_bulletin === 0 ? { postToBulletin: false } : {}),
    ...(audience ? { audience } : {}) };
}

export async function onRequestGet(context) {
  try {
    const { request, env } = context;
    const session = await getSessionFromContext(context);
    if (!session) throw calendarError(401, "calendar_sign_in_required", "Sign in to open the team calendar.");
    if (!CALENDAR_ROLES.has(session.role)) throw calendarError(403, "calendar_access_denied", "Team calendar access is required.");
    if (!env.DB || !session.teamId) throw calendarError(503, "calendar_unavailable", "Team access is unavailable.");
    const actor = session.d1UserId || session.username;
    const expectedActor = request.headers.get("X-BC-Expected-Actor");
    const expectedTeam = request.headers.get("X-BC-Expected-Team");
    if (!actor || expectedActor !== actor || expectedTeam !== session.teamId) {
      throw calendarError(409, "calendar_account_changed", "Your team or account changed. Reopen Home and try again.");
    }

    const query = new URL(request.url).searchParams;
    const month = query.get("month");
    const [first, last] = monthRange(month);
    const after = calendarCursor(query.get("after"));
    const db = env.DB;
    const scope = await readTeamStreamScope(db, session.teamId);
    const { results } = await db.prepare(`WITH scoped AS (
      SELECT id, audience_json, post_to_bulletin, event_json
      FROM team_stream_posts
      WHERE team_id = ? AND season_id IS ? AND event_json IS NOT NULL AND withdrawn_at IS NULL
        AND (? = 1 OR ${teamStreamPlayerAudienceSql("audience_json", "?")})
    ), occurrences AS (
      SELECT id, audience_json, post_to_bulletin, event_json, NULL AS source_id, NULL AS replacement_date FROM scoped
      UNION ALL
      SELECT json_extract(history.value, '$.id'), audience_json, post_to_bulletin, history.value,
        scoped.id, json_extract(scoped.event_json, '$.details.date')
      FROM scoped, json_each(scoped.event_json, '$.history') AS history
    ), events AS (
      SELECT id, source_id, replacement_date, audience_json, post_to_bulletin, json_extract(event_json, '$.details') AS details,
        json_extract(event_json, '$.sequence') AS sequence,
        json_extract(event_json, '$.status') AS status,
        json_extract(event_json, '$.changedAt') AS changed_at,
        json_extract(event_json, '$.details.date') AS start_date,
        COALESCE(json_extract(event_json, '$.details.startTime'), '') AS start_time,
        COALESCE(NULLIF(json_extract(event_json, '$.details.endDate'), ''), json_extract(event_json, '$.details.date')) AS end_date
      FROM occurrences
    )
    SELECT id, details, sequence, status, changed_at, audience_json, post_to_bulletin, source_id, replacement_date FROM events
    WHERE start_date <= ? AND end_date >= ? AND (start_date, start_time, id) > (?, ?, ?)
    ORDER BY start_date, start_time, id
    LIMIT ?`).bind(session.teamId, scope.seasonId, Number(session.role !== "player"), session.d1UserId || null,
      last, first, ...after, PAGE_SIZE + 1).all();
    const postponed = session.role === "player" || after[0] ? null : await db.prepare(`
      SELECT id, json_extract(event_json, '$.details.title') AS title,
        json_extract(event_json, '$.details.date') AS date
      FROM team_stream_posts
      WHERE team_id = ? AND season_id IS ? AND withdrawn_at IS NULL AND json_extract(event_json, '$.status') = 'postponed'
      ORDER BY date, id`).bind(session.teamId, scope.seasonId).all();
    await assertTeamStreamScope(db, session.teamId, scope, false);

    const events = results.slice(0, PAGE_SIZE).map(compactEvent);
    const lastEvent = events.at(-1);
    const nextCursor = results.length > PAGE_SIZE ? `${lastEvent.event.date}|${lastEvent.event.startTime || ""}|${lastEvent.id}` : null;
    return authJson({ ok: true, month, seasonId: scope.seasonId, events, nextCursor,
      ...(postponed?.results.length ? { postponed: postponed.results } : {}) });
  } catch (error) {
    if (error instanceof TeamStreamError) {
      return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
    }
    console.error("[team calendar] request failed", error);
    return authJson({ ok: false, code: "calendar_unavailable", error: "The team calendar is temporarily unavailable. Try again." }, { status: 503 });
  }
}
