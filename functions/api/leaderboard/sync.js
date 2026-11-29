/**
 * POST /api/leaderboard/sync
 *
 * Returns a signed-in D1 player's current verified leaderboard summary.
 * Browser-owned attempts are rejected; only server-authoritative quiz session
 * completion can insert a trusted attempt. Coach-owned rewards and stickers
 * use /api/leaderboard/awards instead.
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import {
  LeaderboardSeasonConflict,
  getLeaderboardSummary,
  getLeaderboardTeamId,
  readLeaderboardPayload,
  syncLeaderboardPayload,
} from "../../_lib/d1-leaderboard.js";

function isClientPayloadError(err) {
  return err instanceof TypeError || err instanceof RangeError || err instanceof SyntaxError;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!env.DB) return authJson({ ok: false, error: "Database unavailable." }, { status: 503 });
  if (session.role !== "player" || !session.d1UserId) {
    return authJson({ ok: false, error: "A signed-in player account is required." }, { status: 403 });
  }

  try {
    const payload = await readLeaderboardPayload(request);
    const teamId = await getLeaderboardTeamId(env.DB, session);
    if (!teamId) return authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 });
    const synced = await syncLeaderboardPayload(env.DB, teamId, session, payload);
    const summary = await getLeaderboardSummary(env.DB, teamId, { weekKey: payload?.weekKey });
    return withSecurityHeaders(authJson({ ok: true, synced, summary }));
  } catch (err) {
    if (err instanceof LeaderboardSeasonConflict) {
      return authJson({ ok: false, error: err.message }, { status: 409 });
    }
    if (isClientPayloadError(err)) {
      return authJson({ ok: false, error: "Invalid leaderboard submission." }, { status: 400 });
    }
    console.error("[POST /api/leaderboard/sync]", err);
    return authJson({ ok: false, error: "Server error." }, { status: 500 });
  }
}
