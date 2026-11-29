// Internal adapter only; no Pages route invokes it until the season gates exist.
import { authJson, getSessionFromRequest } from "./auth.js";
import { readBoundedJsonObject, RequestBodyError, isPlainRequestObject } from "./request-body.js";
import { canManagedCoachWrite, hasCoachPermission, isManagedCoachSession } from "./staff-access.js";
import { resolveSessionTeamId } from "./team-context.js";
import { copyReviewedSeasonClip, validateReviewedSeasonClipInput } from "./reviewed-season-clip.js";

const targetKeys = new Set(["teamId", "seasonId", "workspaceRevision", "mediaId", "catalogEpoch", "expectedManifestRevision"]);
const reviewKeys = new Set(["confirmation", "seasonId", "workspaceRevision", "sourceIndex", "sourceId",
  "sourceMediaId", "sourceClipId", "sourceManifestRevision", "checksum", "writeId", "reviewedAt"]);
const exactKeys = (value, keys) => isPlainRequestObject(value) &&
  Object.keys(value).length === keys.size && Object.keys(value).every((key) => keys.has(key));
const failure = (error, status, code) => authJson({ ok: false, ...(code ? { code } : {}), error }, { status });
const validId = (value, max = 512) => typeof value === "string" && value.length > 0 &&
  value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);

async function authorizeReviewedSeasonClip(request, env) {
  const session = await getSessionFromRequest(request, env);
  if (!session) return { error: failure("Authentication required.", 401) };
  if (!["admin", "coach"].includes(session.role) ||
      (isManagedCoachSession(session) &&
       (!canManagedCoachWrite(session) || !hasCoachPermission(session, "feature:media_upload")))) {
    return { error: failure("Coach workspace edit and media access are required.", 403) };
  }
  if (!env?.DB || !env?.CLIPS) return { error: failure("Season video copying is temporarily unavailable.", 503) };
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return { error: failure("Team access is temporarily unavailable.", 503) };
  const actorId = String(session.d1UserId || session.username || "").trim();
  if (!actorId || request.headers.get("X-BC-Expected-Team") !== teamId ||
      request.headers.get("X-BC-Expected-Actor") !== actorId) {
    return { error: failure("The staff session changed. Review the video again.", 409) };
  }
  return { session, teamId, actorId };
}

// One D1 statement captures all heads together; it is not a writer lock.
export async function handleReviewedSeasonClipHeadRequest({ request, env }) {
  if (request.method !== "GET") return failure("A GET request is required.", 405);
  const auth = await authorizeReviewedSeasonClip(request, env);
  if (auth.error) return auth.error;
  const params = new URL(request.url).searchParams;
  const mediaIds = params.getAll("mediaId");
  if (mediaIds.length !== 1 || !validId(mediaIds[0], 400) ||
      [...params.keys()].some((key) => key !== "mediaId")) {
    return failure("A valid target media ID is required.", 400);
  }
  try {
    const row = await env.DB.prepare(`
      SELECT season.season_id, workspace.workspace_revision, workspace.player_release_revision,
        catalog.epoch, current.revision AS manifest_revision
      FROM team_workspace_current AS workspace
      JOIN team_seasons AS season ON season.team_id = workspace.team_id AND season.archived_at IS NULL
      JOIN team_clip_catalogs AS catalog ON catalog.team_id = workspace.team_id AND catalog.status = 'ready'
      LEFT JOIN team_clip_manifest_current AS current ON current.team_id = workspace.team_id AND current.sig = ?
      WHERE workspace.team_id = ?
    `).bind(mediaIds[0], auth.teamId).first();
    if (!row || !validId(row.season_id) || !validId(row.epoch) ||
        !/^[0-9a-f]{64}$/.test(row.workspace_revision || "") ||
        !/^[0-9a-f]{64}$/.test(row.player_release_revision || "") ||
        !(row.manifest_revision === null || validId(row.manifest_revision))) {
      return failure("The current workspace or video catalog is unavailable. Keep this device for recovery.", 503);
    }
    return authJson({ ok: true, teamId: auth.teamId, actorId: auth.actorId,
      seasonId: row.season_id, workspaceRevision: row.workspace_revision,
      playerReleaseRevision: row.player_release_revision, catalogEpoch: row.epoch,
      manifestRevision: row.manifest_revision });
  } catch (error) {
    console.error("Reviewed video head could not be read", { errorName: String(error?.name || "Error") });
    return failure("The current workspace or video catalog could not be checked.", 503);
  }
}

export async function handleReviewedSeasonClipRequest({ request, env }) {
  if (request.method !== "POST") return failure("A POST request is required.", 405);
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return failure("Cross-origin request blocked.", 403);
  const auth = await authorizeReviewedSeasonClip(request, env);
  if (auth.error) return auth.error;
  const { session, teamId, actorId } = auth;
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
    return failure("A JSON video review is required.", 415);
  }
  let body;
  try {
    body = await readBoundedJsonObject(request, { maxBytes: 16 * 1024 });
  } catch (error) {
    if (!(error instanceof RequestBodyError)) throw error;
    return failure(error.status === 413 ? "The video review is too large." : "The video review is invalid.", error.status);
  }
  if (!exactKeys(body, new Set(["actorId", "target", "review"])) ||
      !exactKeys(body.target, targetKeys) || !exactKeys(body.review, reviewKeys)) {
    return failure("The video review is invalid.", 400);
  }
  if (body.actorId !== actorId || body.target.teamId !== teamId) {
    return failure("The video review does not match the current session.", 409);
  }
  const reviewedBy = session.d1UserId ? `d1:${session.d1UserId}` : `static:${session.username}`;
  try {
    validateReviewedSeasonClipInput(body.target, body.review, reviewedBy);
  } catch (error) {
    return failure(error.message, 400);
  }
  try {
    const result = await copyReviewedSeasonClip(env, body.target, body.review, reviewedBy);
    if (!result.committed) {
      return authJson({ ok: false, committed: false, conflict: true,
        error: "The workspace or video list changed. Review it again." }, { status: 409 });
    }
    return authJson({ ok: true, committed: true, writeId: result.writeId, clipId: result.clipId });
  } catch (error) {
    if (error?.code === "BC_VIDEO_REQUEST_ID_CONFLICT") return failure(error.message, 409, error.code);
    console.error("Reviewed video copy could not be confirmed", { errorName: String(error?.name || "Error") });
    return failure("The video copy could not be confirmed. Keep this device and retry the same request.",
      503, "BC_VIDEO_COPY_UNCERTAIN");
  }
}
