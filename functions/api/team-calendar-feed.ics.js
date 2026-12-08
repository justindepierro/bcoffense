import { verifiedCalendarSubscriptionVersion } from "../_lib/team-calendar-subscription.js";
import { teamStreamCalendarFeedResponse } from "../_lib/team-stream-events.js";

const MAX_EVENTS = 1000;
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

function feedError(request, status, message) {
  return new Response(request.method === "HEAD" ? null : message, {
    status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

function readActiveSubscription(db, version) {
  return db.prepare(`SELECT subscription.team_id,
      (SELECT season_id FROM team_seasons WHERE team_id = subscription.team_id AND archived_at IS NULL) AS season_id
    FROM team_calendar_subscriptions subscription JOIN teams ON teams.id = subscription.team_id
    WHERE subscription.version = ?`).bind(version).first();
}

export async function onRequestGet({ request, env }) {
  try {
    const version = await verifiedCalendarSubscriptionVersion(env, request);
    if (!version) return feedError(request, 404, "Calendar subscription unavailable.");
    const db = env.DB;
    const subscription = await readActiveSubscription(db, version);
    if (!subscription) return feedError(request, 404, "Calendar subscription unavailable.");
    if (request.method === "HEAD") return await teamStreamCalendarFeedResponse([], request);

    const { results } = await db.prepare(`SELECT team_id, id, created_at, post_to_bulletin, event_json FROM team_stream_posts
      WHERE team_id = ? AND season_id IS ? AND event_json IS NOT NULL AND withdrawn_at IS NULL
        AND (audience_json IS NULL OR json_extract(audience_json, '$.kind') = 'team')
      ORDER BY json_extract(event_json, '$.details.date'), json_extract(event_json, '$.details.startTime'), id
      LIMIT ?`).bind(subscription.team_id, subscription.season_id, MAX_EVENTS + 1).all();
    if (results.length > MAX_EVENTS) return feedError(request, 503, "The team calendar feed is temporarily unavailable.");

    const response = await teamStreamCalendarFeedResponse(results.map(({ event_json, ...post }) => ({
      ...post, event: JSON.parse(event_json),
    })), request);
    // Calendar rendering is asynchronous. Recheck the link and season before serving the snapshot.
    const current = await readActiveSubscription(db, version);
    if (!current) return feedError(request, 404, "Calendar subscription unavailable.");
    if (current.season_id !== subscription.season_id) return feedError(request, 503, "The team calendar is updating. Try again.");
    return response;
  } catch (error) {
    // Never include the request URL or bearer key in diagnostics.
    console.error("[team calendar feed] request failed", error);
    return feedError(request, 503, "The team calendar feed is temporarily unavailable.");
  }
}

export const onRequestHead = onRequestGet;
