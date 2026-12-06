// Staff-only snapshot of the player release used for readiness reports.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";
import { isStaffSession } from "../_lib/media-access.js";
import { readCanonicalPlayerReleaseWithPointer } from "../_lib/player-release.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";

export async function onRequestGet({ request, env }) {
  const session = await getSessionFromRequest(request, env);
  if (!isStaffSession(session)) {
    return authJson({ ok: false, error: "Coach access is required." }, { status: 403 });
  }
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return authJson({ ok: false, error: "Team access is not configured." }, { status: 503 });

  try {
    const expectedTeam = request.headers.get("X-BC-Readiness-Team");
    const expectedSeason = request.headers.get("X-BC-Readiness-Season");
    if ((expectedTeam === null) !== (expectedSeason === null)) {
      return authJson({ ok: false, error: "The readiness workspace identity is incomplete." }, { status: 400 });
    }
    let origin = null;
    if (expectedTeam !== null) {
      try {
        origin = { teamId: decodeURIComponent(expectedTeam), seasonId: decodeURIComponent(expectedSeason) };
      } catch {
        return authJson({ ok: false, error: "The readiness workspace identity is invalid." }, { status: 400 });
      }
      if (origin.teamId !== teamId) {
        return authJson({ ok: false, error: "The team session changed. Refresh before checking readiness." }, { status: 409 });
      }
    }
    const snapshot = await readCanonicalPlayerReleaseWithPointer(env, teamId);
    const release = snapshot?.release;
    if (!release || !Array.isArray(release.scripts) || !Array.isArray(release.signals) ||
        !release.settings || typeof release.settings.playerQuizSourceSettings !== "object" ||
        !release.settings.playerQuizSourceSettings || Array.isArray(release.settings.playerQuizSourceSettings)) {
      return authJson({ ok: false, error: "The current player release is unavailable or invalid." }, { status: 503 });
    }
    if (origin && origin.seasonId !== snapshot.pointer.seasonId) {
      return authJson({ ok: false, error: "The active season changed. Open the current season before checking readiness." }, { status: 409 });
    }
    return authJson({
      ok: true,
      teamId,
      seasonId: snapshot.pointer.seasonId || null,
      revision: release.release.revision,
      scripts: release.scripts,
      mediaIds: release.media.diagramMediaIds,
      quizSourceSettings: release.settings.playerQuizSourceSettings,
      signals: release.signals,
    });
  } catch (error) {
    console.error("Player readiness release could not be read:", error);
    return authJson({ ok: false, error: "The current player release could not be checked." }, { status: 503 });
  }
}
