/**
 * POST /api/leaderboard/awards
 *
 * Staff-only reward and helmet-sticker sync. Player quiz submissions never use
 * this route, and every target is resolved to an active team player in D1.
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { hasCoachPermission } from "../../_lib/staff-access.js";
import {
  getLeaderboardSummary,
  getLeaderboardTeamId,
  MAX_LEADERBOARD_PAYLOAD_BYTES,
  syncStaffLeaderboardAwards,
} from "../../_lib/d1-leaderboard.js";

async function readPayload(request) {
  const advertisedLength = Number(request.headers.get("content-length") || 0);
  if (advertisedLength > MAX_LEADERBOARD_PAYLOAD_BYTES) throw new RangeError("Leaderboard payload is too large.");
  const text = await request.text();
  if (text.length > MAX_LEADERBOARD_PAYLOAD_BYTES) throw new RangeError("Leaderboard payload is too large.");
  const payload = text ? JSON.parse(text) : {};
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Leaderboard payload must be an object.");
  if (Array.isArray(payload.attempts) && payload.attempts.length) throw new TypeError("Staff award sync cannot submit quiz attempts.");
  return payload;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!hasCoachPermission(session, "tab:leaderboard")) return authJson({ ok: false, error: "Staff leaderboard access is required." }, { status: 403 });
  if (!env.DB) return authJson({ ok: false, error: "Database unavailable." }, { status: 503 });

  try {
    const payload = await readPayload(request);
    const teamId = await getLeaderboardTeamId(env.DB, session);
    if (!teamId) return authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 });
    const synced = await syncStaffLeaderboardAwards(env.DB, teamId, session, payload);
    const summary = await getLeaderboardSummary(env.DB, teamId, { weekKey: payload.weekKey });
    return withSecurityHeaders(authJson({ ok: true, synced, summary }));
  } catch (err) {
    if (err instanceof RangeError || err instanceof SyntaxError || err instanceof TypeError) {
      return authJson({ ok: false, error: err.message || "Invalid leaderboard payload." }, { status: 400 });
    }
    console.error("[POST /api/leaderboard/awards]", err);
    return authJson({ ok: false, error: "Server error." }, { status: 500 });
  }
}
