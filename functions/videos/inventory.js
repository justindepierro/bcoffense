// Read-only, team-scoped comparison of tutorial pointers and Stream assets.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";
import { isStaffSession } from "../_lib/media-access.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";
import { listStreamVideosForCreator } from "../_lib/stream.js";
import { compareTutorialInventory, TUTORIAL_SCAN_LIMIT } from "../_lib/tutorial-inventory.js";

export async function onRequestGet({ request, env }) {
  const session = await getSessionFromRequest(request, env);
  if (!isStaffSession(session)) {
    return authJson({ ok: false, error: "Only coaches may inspect tutorial inventory." }, { status: 403 });
  }
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return authJson({ ok: false, error: "Team access is not configured." }, { status: 503 });

  try {
    const [result, assets] = await Promise.all([
      env.DB.prepare(
        "SELECT stream_uid, media_id, label, status, updated_at FROM team_tutorial_videos WHERE team_id = ? ORDER BY created_at LIMIT ?",
      ).bind(teamId, TUTORIAL_SCAN_LIMIT + 1).all(),
      listStreamVideosForCreator(env, teamId, TUTORIAL_SCAN_LIMIT),
    ]);
    if (!result?.success || !Array.isArray(result.results)) {
      throw new Error("Tutorial pointers could not be read.");
    }
    const ownedAssets = assets.filter((asset) => asset?.creator === teamId && typeof asset.uid === "string" && asset.uid);
    return authJson({
      ok: true,
      ...compareTutorialInventory(teamId, result.results, ownedAssets,
        assets.length < TUTORIAL_SCAN_LIMIT && ownedAssets.length === assets.length),
      pointersComplete: result.results.length <= TUTORIAL_SCAN_LIMIT,
      pointers: result.results.slice(0, TUTORIAL_SCAN_LIMIT).map((row) => ({
        uid: row.stream_uid,
        mediaId: row.media_id,
        label: row.label,
        status: row.status,
      })),
    });
  } catch (error) {
    console.error("Tutorial inventory failed:", error);
    return authJson({ ok: false, error: "Tutorial inventory could not be checked. Try again later." }, { status: 503 });
  }
}
