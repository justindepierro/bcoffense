// Read-only, team-scoped comparison of tutorial pointers and Stream assets.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";
import { isStaffSession } from "../_lib/media-access.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";
import { listStreamVideosForCreator } from "../_lib/stream.js";

const SCAN_LIMIT = 1000;
const STUCK_MS = 15 * 60 * 1000;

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
      ).bind(teamId, SCAN_LIMIT + 1).all(),
      listStreamVideosForCreator(env, teamId, SCAN_LIMIT),
    ]);
    if (!result?.success || !Array.isArray(result.results)) {
      throw new Error("Tutorial pointers could not be read.");
    }
    const pointers = result.results.slice(0, SCAN_LIMIT);
    const ownedAssets = assets.filter((asset) => asset?.creator === teamId && typeof asset.uid === "string" && asset.uid);
    const complete = result.results.length <= SCAN_LIMIT &&
      assets.length < SCAN_LIMIT && ownedAssets.length === assets.length;
    const assetIds = new Set(ownedAssets.map((asset) => asset.uid));
    const pointerIds = new Set(pointers.map((row) => row.stream_uid));
    const missing = complete ? pointers.filter((row) => !assetIds.has(row.stream_uid)) : [];
    // Only assets with our explicit tutorial metadata can be classified as
    // orphaned; other products may share the same Stream creator.
    const orphans = complete ? ownedAssets.filter((asset) =>
      asset.meta?.teamId === teamId && asset.meta?.mediaId && !pointerIds.has(asset.uid)
    ) : [];
    const cutoff = Date.now() - STUCK_MS;
    const stuck = pointers.filter((row) =>
      (row.status === "uploading" || row.status === "processing") &&
      Number.isFinite(Date.parse(row.updated_at)) && Date.parse(row.updated_at) <= cutoff
    );
    return authJson({
      ok: true, complete,
      pointerCount: pointers.length,
      assetCount: ownedAssets.length,
      missingCount: complete ? missing.length : null,
      orphanCount: complete ? orphans.length : null,
      stuckCount: stuck.length,
      issues: [
        ...missing.map((row) => ({ label: row.label || row.media_id, detail: "No matching Stream asset was found in this scan; verify again before taking action." })),
        ...stuck.map((row) => ({ label: row.label || row.media_id, detail: `Tutorial has remained ${row.status} for at least 15 minutes.` })),
        ...orphans.map((asset) => ({ label: asset.meta.mediaId, detail: "No matching team pointer was found in this scan; the asset is retained for review." })),
      ].slice(0, 25),
    });
  } catch (error) {
    console.error("Tutorial inventory failed:", error);
    return authJson({ ok: false, error: "Tutorial inventory could not be checked. Try again later." }, { status: 503 });
  }
}
