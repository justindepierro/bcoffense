// functions/clips/sigs.js — List every play signature that currently has clips.
//   GET /clips/sigs  (any authed role)
// Lets the playbook render a 🎬 indicator without one request per row.

import { authJson } from "../_lib/auth.js";
import { getMediaPrincipal, isStaffSession } from "../_lib/media-access.js";
import { listTeamClipSigs } from "../_lib/team-workspace.js";

async function legacySignalRepairIsOpen(env, teamId) {
  if (!env?.DB) throw new Error("Signal repair database is not configured.");
  const row = await env.DB.prepare(`
    SELECT
      EXISTS (SELECT 1 FROM team_seasons WHERE team_id = ?) AS has_seasons,
      (SELECT state FROM team_clip_legacy_write_controls WHERE team_id = ?) AS clip_state
  `).bind(teamId, teamId).first();
  if (!row || ![0, 1].includes(row.has_seasons)
      || !["open", "draining", "frozen"].includes(row.clip_state)) {
    throw new Error("Signal repair season state could not be verified.");
  }
  return row.has_seasons === 0 && row.clip_state === "open";
}

export async function onRequestGet(context) {
  const principal = await getMediaPrincipal(context.request, context.env);
  if (!principal.ok) return authJson({ ok: false, error: principal.error }, { status: principal.status });
  const readiness = new URL(context.request.url).searchParams.get("readiness") === "1";
  if (readiness && !isStaffSession(principal.session)) {
    return authJson({ ok: false, error: "Coach access is required." }, { status: 403 });
  }
  if (readiness && context.request.headers.get("X-BC-Readiness-Team") !== encodeURIComponent(principal.teamId)) {
    return authJson({ ok: false, error: "The team session changed. Refresh before checking readiness." }, { status: 409 });
  }
  const expectedTeam = context.request.headers.get("X-BC-Expected-Team");
  const expectedActor = context.request.headers.get("X-BC-Expected-Actor");
  const scoped = expectedTeam !== null || expectedActor !== null;
  const actor = String(principal.session?.d1UserId || principal.session?.username || "").trim();
  if (scoped && (!expectedTeam || !expectedActor || !actor ||
      expectedTeam !== principal.teamId || expectedActor !== actor || !isStaffSession(principal.session))) {
    return authJson({ ok: false, error: "The staff team session changed. Refresh before reconciling signal videos." }, { status: 409 });
  }
  const store = context.env && context.env.SYNC_KV;
  if (!store) {
    if (scoped || readiness) return authJson({ ok: false, error: "The clip index is temporarily unavailable." }, { status: 503 });
    return authJson({ ok: true, sigs: [] });
  }

  if (scoped) {
    try {
      if (!await legacySignalRepairIsOpen(context.env, principal.teamId)) {
        return authJson({ ok: false, error: "Signal repair is paused for season review." }, { status: 409 });
      }
    } catch (error) {
      console.error("Signal repair season check failed:", error);
      return authJson({ ok: false, error: "Signal repair season state is unavailable." }, { status: 503 });
    }
  }
  let sigs;
  try {
    sigs = await listTeamClipSigs(store, context.env, principal.teamId);
  } catch (error) {
    console.error("Clip index could not be verified:", error);
    return authJson({ ok: false, error: "The clip index is temporarily unavailable." }, { status: 503 });
  }
  if (scoped) {
    try {
      if (!await legacySignalRepairIsOpen(context.env, principal.teamId)) {
        return authJson({ ok: false, error: "Signal repair is paused for season review." }, { status: 409 });
      }
    } catch (error) {
      console.error("Signal repair season recheck failed:", error);
      return authJson({ ok: false, error: "Signal repair season state is unavailable." }, { status: 503 });
    }
  }
  if (principal.session?.role === "player") {
    // `release.media.clipSigs` is an authorization allow-list. It deliberately
    // contains every released play media ID so a coach can attach a video later
    // without rebuilding the entire release. Intersect it with the live
    // manifests here; otherwise every released diagram looks like a video.
    const allowed = new Set(Array.isArray(principal.release?.media?.clipSigs)
      ? principal.release.media.clipSigs
      : []);
    return authJson({ ok: true, sigs: sigs.filter((sig) => allowed.has(sig)) });
  }
  return authJson(scoped ? { ok: true, sigs, context: { teamId: principal.teamId, actorId: actor, season: "legacy" } } : readiness ? { ok: true, sigs, teamId: principal.teamId } : { ok: true, sigs });
}
