// Read-only preview of an exact diagram pointer captured at a season transition.
// The snapshot and checksum establish byte integrity, not ownership by a play.
import { authJson, getSessionFromRequest, withSecurityHeaders } from "../_lib/auth.js";
import { detectImageContentType, isTrustedImageManifest, sha256Hex } from "../_lib/image-media.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";

const STAFF_ROLES = new Set(["admin", "coach", "assistant_coach"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 512
    && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

class ArchiveDiagramError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Integrity only: neither the snapshot nor the source ID proves ownership.
export async function readArchivedSeasonDiagram(env, teamId, seasonId, mediaId) {
  if (!validId(teamId) || !validId(seasonId) || !validId(mediaId)) {
    throw new ArchiveDiagramError("A valid team, archived season and media ID are required.", 400);
  }
  const row = await env.DB.prepare(`
    SELECT snapshot.season_id AS captured_season, diagram.version, diagram.r2_key,
      diagram.size, diagram.content_type, diagram.checksum
    FROM team_seasons AS season
    LEFT JOIN team_season_diagram_snapshots AS snapshot
      ON snapshot.team_id = season.team_id AND snapshot.season_id = season.season_id
    LEFT JOIN team_season_diagrams AS diagram
      ON diagram.team_id = snapshot.team_id AND diagram.season_id = snapshot.season_id
      AND diagram.media_id = ?
    WHERE season.team_id = ? AND season.season_id = ? AND season.archived_at IS NOT NULL
    LIMIT 1
  `).bind(mediaId, teamId, seasonId).first();
  if (!row) throw new ArchiveDiagramError("Archived season not found.", 404);
  if (row.captured_season == null) {
    throw new ArchiveDiagramError("This season has no completed diagram snapshot. Use recovery tools.", 409);
  }
  if (row.version == null) throw new ArchiveDiagramError("No diagram was captured for this media ID.", 404);
  if (!isTrustedImageManifest(teamId, mediaId, row) || !Number.isSafeInteger(row.size)
    || row.size <= 0 || row.size > MAX_IMAGE_BYTES) {
    throw new ArchiveDiagramError("The archived diagram reference is unverified. Use recovery tools.", 422);
  }
  const object = await env.CLIPS.get(row.r2_key);
  if (!object?.body || object.size !== row.size) {
    throw new ArchiveDiagramError("The archived diagram file is unavailable or has changed. Use recovery tools.", 502);
  }
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength !== row.size || detectImageContentType(bytes) !== row.content_type
    || await sha256Hex(bytes) !== row.checksum.toLowerCase()) {
    throw new ArchiveDiagramError("The archived diagram failed its integrity check. Use recovery tools.", 502);
  }
  return { bytes, version: row.version, checksum: row.checksum.toLowerCase(), contentType: row.content_type };
}

export async function onRequestGet({ request, env }) {
  const session = await getSessionFromRequest(request, env);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!STAFF_ROLES.has(session.role)) return authJson({ ok: false, error: "Coach access is required." }, { status: 403 });
  if (!env?.DB || !env?.CLIPS) return authJson({ ok: false, error: "Season diagrams are temporarily unavailable." }, { status: 503 });
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return authJson({ ok: false, error: "Team access is temporarily unavailable." }, { status: 503 });
  const expectedTeam = request.headers.get("X-BC-Expected-Team");
  if (expectedTeam !== null && expectedTeam !== teamId) {
    return authJson({ ok: false, error: "The team session changed. Refresh before reviewing archived diagrams." }, { status: 409 });
  }
  const params = new URL(request.url).searchParams;
  const seasonIds = params.getAll("seasonId");
  const mediaIds = params.getAll("mediaId");
  if (seasonIds.length !== 1 || mediaIds.length !== 1 || !validId(seasonIds[0]) || !validId(mediaIds[0])) {
    return authJson({ ok: false, error: "A valid archived season and media ID are required." }, { status: 400 });
  }
  const [seasonId] = seasonIds;
  const [mediaId] = mediaIds;
  try {
    const { bytes, version, checksum, contentType } = await readArchivedSeasonDiagram(env, teamId, seasonId, mediaId);
    return withSecurityHeaders(new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "Vary": "Cookie",
        "X-BC-Archive-Ownership": "unverified",
        "X-BC-Archive-Version": version,
        "X-BC-Archive-SHA256": checksum,
      },
    }));
  } catch (error) {
    if (error instanceof ArchiveDiagramError) return authJson({ ok: false, error: error.message }, { status: error.status });
    console.error("Season diagram preview failed:", error);
    return authJson({ ok: false, error: "The archived diagram could not be loaded. Use recovery tools." }, { status: 502 });
  }
}
