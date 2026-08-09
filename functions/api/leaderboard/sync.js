/**
 * POST /api/leaderboard/sync
 *
 * Syncs local quiz attempts, reward events, and helmet stickers into D1.
 * Returns the current team leaderboard summary after the upsert pass.
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import {
  getLeaderboardSummary,
  getLeaderboardTeamId,
  MAX_LEADERBOARD_PAYLOAD_BYTES,
  syncLeaderboardPayload,
} from "../../_lib/d1-leaderboard.js";

async function readPayload(request) {
  const advertisedLength = Number(request.headers.get("content-length") || 0);
  if (advertisedLength > MAX_LEADERBOARD_PAYLOAD_BYTES) throw new RangeError("Leaderboard payload is too large.");
  const text = await request.text();
  if (text.length > MAX_LEADERBOARD_PAYLOAD_BYTES) throw new RangeError("Leaderboard payload is too large.");
  const payload = text ? JSON.parse(text) : {};
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Leaderboard payload must be an object.");
  return payload;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (session.role !== "player" || !session.d1UserId) return authJson({ ok: false, error: "A verified player account is required." }, { status: 403 });
  if (!env.DB) return authJson({ ok: false, error: "Database unavailable." }, { status: 503 });

  try {
    const payload = await readPayload(request);
    const teamId = await getLeaderboardTeamId(env.DB, session);
    if (!teamId) return authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 });
    const synced = await syncLeaderboardPayload(env.DB, teamId, session, payload);
    const summary = await getLeaderboardSummary(env.DB, teamId, { weekKey: payload?.weekKey });
    return withSecurityHeaders(authJson({ ok: true, synced, summary }));
  } catch (err) {
    if (err instanceof RangeError || err instanceof SyntaxError || err instanceof TypeError) {
      return authJson({ ok: false, error: err.message || "Invalid leaderboard payload." }, { status: 400 });
    }
    console.error("[POST /api/leaderboard/sync]", err);
    return authJson({ ok: false, error: "Server error." }, { status: 500 });
  }
}
