// Read-only archived clip evidence. A valid receipt does not prove play ownership.
import { authJson, getSessionFromRequest, withSecurityHeaders } from "../_lib/auth.js";
import {
  CLIP_IDEMPOTENCY_KEY_PATTERN,
  canonicalClipR2Key,
  clipSha256Hex,
  idempotentClipId,
  isMatchingIdempotentClipObject,
} from "../_lib/clip-identity.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";
import { canManagedCoachWrite, hasCoachPermission, isManagedCoachSession } from "../_lib/staff-access.js";

const STAFF_ROLES = new Set(["admin", "coach", "assistant_coach"]);
const MAX_MANIFEST_LENGTH = 64 * 1024;
const MAX_CLIP_BYTES = 25 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;

function validId(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max
    && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

function failure(error, status) {
  return authJson({ ok: false, error }, { status });
}

async function hasReceipt(entry, teamId, sig) {
  return typeof entry.idempotencyKey === "string" && CLIP_IDEMPOTENCY_KEY_PATTERN.test(entry.idempotencyKey) &&
    typeof entry.checksum === "string" && SHA256.test(entry.checksum) &&
    Number.isSafeInteger(entry.size) && entry.size > 0 && entry.size <= MAX_CLIP_BYTES &&
    typeof entry.contentType === "string" && /^video\/[a-z0-9.+-]+$/i.test(entry.contentType) &&
    entry.r2key === canonicalClipR2Key(teamId, entry.id) &&
    entry.id === await idempotentClipId(teamId, sig, entry.idempotencyKey);
}

class ArchiveClipError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Shared by the read-only review route and the inactive copy helper.
export async function readArchivedSeasonClip(env, teamId, season, sig, id = null) {
  const row = await env.DB.prepare(`
    SELECT snapshot.season_id AS captured_season, archived.revision,
      commit_row.manifest_json, commit_row.checksum,
      EXISTS(SELECT 1 FROM team_season_legacy_media_retention AS retained
        WHERE retained.team_id = season.team_id AND retained.source_season_id = season.season_id) AS legacy_media_retained
    FROM team_seasons AS season
    LEFT JOIN team_season_clip_snapshots AS snapshot
      ON snapshot.team_id = season.team_id AND snapshot.season_id = season.season_id
    LEFT JOIN team_season_clip_manifests AS archived
      ON archived.team_id = snapshot.team_id AND archived.season_id = snapshot.season_id
      AND archived.sig = ?
    LEFT JOIN team_clip_manifest_commits AS commit_row
      ON commit_row.team_id = archived.team_id AND commit_row.sig = archived.sig
      AND commit_row.revision = archived.revision
    WHERE season.team_id = ? AND season.season_id = ? AND season.archived_at IS NOT NULL
    LIMIT 1
  `).bind(sig, teamId, season).first();
  if (!row) throw new ArchiveClipError("Archived season not found.", 404);
  if (row.legacy_media_retained === 1) {
    throw new ArchiveClipError("Legacy videos are preserved for recovery, but this season does not have a certified video snapshot. Reattach files deliberately using the original videos or admin recovery tools.", 409);
  }
  if (row.captured_season == null) throw new ArchiveClipError("This season has no completed video snapshot. Use recovery tools.", 409);
  if (row.manifest_json == null) throw new ArchiveClipError("No videos were captured for this media ID.", 404);
  if (typeof row.manifest_json !== "string" || row.manifest_json.length > MAX_MANIFEST_LENGTH ||
      typeof row.checksum !== "string" || !SHA256.test(row.checksum) ||
      await clipSha256Hex(new TextEncoder().encode(row.manifest_json)) !== row.checksum) {
    throw new ArchiveClipError("The archived video reference failed its integrity check. Use recovery tools.", 422);
  }
  let entries;
  try { entries = JSON.parse(row.manifest_json); } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new ArchiveClipError("The archived video reference is invalid. Use recovery tools.", 422);
  }
  if (!Array.isArray(entries) || entries.length > 3 ||
      entries.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry) ||
        !validId(entry.id, 160)) || new Set(entries.map((entry) => entry.id)).size !== entries.length) {
    throw new ArchiveClipError("The archived video reference is invalid or ambiguous. Use recovery tools.", 422);
  }
  if (id === null) {
    return { clips: await Promise.all(entries.map(async (entry) => ({
      id: entry.id,
      label: typeof entry.label === "string" ? entry.label.slice(0, 120) : "",
      receiptPresent: await hasReceipt(entry, teamId, sig),
    }))) };
  }
  const entry = entries.find((item) => item.id === id);
  if (!entry) throw new ArchiveClipError("Video not found in the archived reference.", 404);
  if (!await hasReceipt(entry, teamId, sig)) {
    throw new ArchiveClipError("This video lacks verifiable upload evidence. Use recovery tools.", 422);
  }
  const object = await env.CLIPS.get(entry.r2key);
  if (!object || typeof object.arrayBuffer !== "function" ||
      !isMatchingIdempotentClipObject(object, entry, teamId, sig)) {
    throw new ArchiveClipError("The archived video is unavailable or its receipt does not match. Use recovery tools.", 502);
  }
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength !== entry.size || await clipSha256Hex(bytes) !== entry.checksum) {
    throw new ArchiveClipError("The archived video failed its integrity check. Use recovery tools.", 502);
  }
  return { entry, bytes, manifestRevision: row.revision, manifestChecksum: row.checksum };
}

export async function onRequestGet({ request, env }) {
  const session = await getSessionFromRequest(request, env);
  if (!session) return failure("Authentication required.", 401);
  if (!STAFF_ROLES.has(session.role)) return failure("Coach access is required.", 403);
  if (!env?.DB || !env?.CLIPS) return failure("Season videos are temporarily unavailable.", 503);
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return failure("Team access is temporarily unavailable.", 503);
  const expectedTeam = request.headers.get("X-BC-Expected-Team");
  if (expectedTeam !== null && expectedTeam !== teamId) {
    return failure("The team session changed. Refresh before reviewing archived videos.", 409);
  }
  const expectedActor = request.headers.get("X-BC-Expected-Actor");
  if (expectedActor !== null && expectedActor !== String(session.d1UserId || session.username || "").trim()) {
    return failure("The staff session changed. Refresh before reviewing archived videos.", 409);
  }
  if (request.headers.get("X-BC-Require-Media-Edit") === "1" &&
      (!["admin", "coach"].includes(session.role) ||
       (isManagedCoachSession(session) &&
        (!canManagedCoachWrite(session) || !hasCoachPermission(session, "feature:media_upload"))))) {
    return failure("Coach workspace edit and media access are required.", 403);
  }
  const params = new URL(request.url).searchParams;
  const season = params.get("seasonId");
  const sig = params.get("sig");
  const id = params.get("id");
  if (params.getAll("seasonId").length !== 1 || params.getAll("sig").length !== 1 ||
      params.getAll("id").length > 1 || !validId(season, 512) || !validId(sig, 400) ||
      (id !== null && !validId(id, 160))) {
    return failure("A valid archived season, media ID, and video ID are required.", 400);
  }
  try {
    const archived = await readArchivedSeasonClip(env, teamId, season, sig, id);
    if (id === null) {
      return authJson({
        ok: true, ownershipVerified: false,
        clips: archived.clips,
      });
    }
    return withSecurityHeaders(new Response(archived.bytes, { headers: {
      "Content-Type": archived.entry.contentType,
      "Content-Length": String(archived.entry.size),
      "Cache-Control": "private, no-store",
      "Vary": "Cookie",
      "X-BC-Archive-Ownership": "unverified",
      "X-BC-Archive-Manifest-Revision": encodeURIComponent(archived.manifestRevision),
      "X-BC-Archive-Clip-Checksum": archived.entry.checksum,
    } }));
  } catch (error) {
    if (error instanceof ArchiveClipError) return failure(error.message, error.status);
    console.error("Season video review failed", { errorName: String(error?.name || "Error") });
    return failure("The archived video could not be loaded. Use recovery tools.", 502);
  }
}
