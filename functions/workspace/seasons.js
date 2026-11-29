// Read-only access to archived workspace snapshots. This does not restore data
// or include the separately stored player history and media.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";
import { buildPlayerRelease, serializePlayerRelease } from "../_lib/player-release.js";
import { readBoundedJsonObject, RequestBodyError } from "../_lib/request-body.js";
import { canManagedCoachWrite, isManagedCoachSession } from "../_lib/staff-access.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";
import {
  commitSeasonTransitionCandidate, readCurrentWorkspaceRevision, readWorkspaceRevision,
  playerReleaseRevisionR2Key, requireWorkspaceActorId, requireWorkspaceRevision,
  requireWorkspaceTeamId, sha256Hex, workspaceRevisionR2Key,
} from "../_lib/workspace-revisions.js";
import { sanitizeTeamWorkspace } from "./revision.js";
import { readSeasonMediaState, SeasonMediaError } from "../_lib/season-media.js";

const STAFF_ROLES = new Set(["admin", "coach", "assistant_coach"]);
const PAGE_SIZE = 50;
const MAX_WORKSPACE_BYTES = 25 * 1024 * 1024;
const MAX_TRANSITION_REQUEST_BYTES = 256 * 1024;

function failure(error, status) {
  return authJson({ ok: false, error }, { status });
}

function publicSeason(row) {
  return {
    id: row.season_id,
    name: row.name,
    archivedAt: row.archived_at,
    workspaceRevision: row.workspace_revision,
    ...(row.legacy_media_retained === 1 ? { legacyMediaRetained: true, legacySnapshotComplete: false } : {}),
  };
}

function seasonWorkspaceValue(value, label) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch (_error) {
    throw new Error(`The current ${label} is invalid.`);
  }
}

// Planning is deliberately separate from committing or exposing a transition.
export function buildSeasonWorkspace(currentWorkspace, selectedPlayerIds, exportDate) {
  const normalized = sanitizeTeamWorkspace(currentWorkspace);
  if (!normalized.ok) throw new Error(normalized.error);
  if (!Array.isArray(selectedPlayerIds) || typeof exportDate !== "string"
    || !exportDate || Number.isNaN(new Date(exportDate).getTime())) {
    throw new Error("A roster selection and valid export date are required.");
  }
  const selection = new Set();
  for (const id of selectedPlayerIds) {
    if (typeof id !== "string" || !id || id !== id.trim() || selection.has(id)) {
      throw new Error("The roster selection is invalid.");
    }
    selection.add(id);
  }

  const source = normalized.workspace;
  const roster = Object.prototype.hasOwnProperty.call(source, "teamRoster")
    ? seasonWorkspaceValue(source.teamRoster, "roster") : [];
  if (!Array.isArray(roster)) throw new Error("The current roster is invalid.");
  const rosterIds = new Set();
  const chosen = [];
  for (const player of roster) {
    if (!player || typeof player !== "object" || Array.isArray(player)) {
      throw new Error("The current roster contains an invalid player.");
    }
    const id = typeof player.id === "string" ? player.id : "";
    if (!id || id !== id.trim() || rosterIds.has(id)) {
      throw new Error("The current roster has missing or duplicate player IDs.");
    }
    rosterIds.add(id);
    if (selection.has(id)) chosen.push(player);
  }
  if ([...selection].some((id) => !rosterIds.has(id))) {
    throw new Error("A selected player is no longer on the current roster.");
  }

  const next = {
    app: "BCOffense",
    ...(Object.prototype.hasOwnProperty.call(source, "version") ? { version: source.version } : {}),
    exportDate,
    playbook: JSON.stringify([]),
    teamRoster: JSON.stringify(chosen),
  };
  if (Object.prototype.hasOwnProperty.call(source, "teamName")) {
    const name = seasonWorkspaceValue(source.teamName, "team name");
    if (typeof name !== "string") throw new Error("The current team name is invalid.");
    next.teamName = JSON.stringify(name);
  }
  if (Object.prototype.hasOwnProperty.call(source, "playerPortalBranding")) {
    const branding = seasonWorkspaceValue(source.playerPortalBranding, "team branding");
    if (!branding || typeof branding !== "object" || Array.isArray(branding)) {
      throw new Error("The current team branding is invalid.");
    }
    const identity = {};
    for (const key of ["accent", "logoUrl"]) {
      if (!Object.prototype.hasOwnProperty.call(branding, key)) continue;
      if (typeof branding[key] !== "string") throw new Error("The current team branding is invalid.");
      identity[key] = branding[key];
    }
    next.playerPortalBranding = JSON.stringify(identity);
  }
  return next;
}

async function findSeasonTransitionReceipt(env, teamId, transitionId, intentChecksum) {
  const row = await env.DB.prepare(`
    SELECT intent_checksum, previous_season_id, next_season_id,
      next_workspace_revision, next_release_revision
    FROM team_season_transitions WHERE team_id = ? AND transition_id = ?
  `).bind(teamId, transitionId).first();
  if (!row) return null;
  if (row.intent_checksum !== intentChecksum) {
    const error = new Error("This season transition ID was already used for a different request.");
    error.code = "BC_SEASON_REQUEST_ID_CONFLICT";
    throw error;
  }
  const workspaceRevision = requireWorkspaceRevision(row.next_workspace_revision, "receipt workspace revision");
  const releaseRevision = requireWorkspaceRevision(row.next_release_revision, "receipt player release revision");
  return {
    committed: true, conflict: false, replayed: true, transitionId,
    previousSeasonId: row.previous_season_id, nextSeasonId: row.next_season_id,
    workspace: { revision: workspaceRevision, r2Key: workspaceRevisionR2Key(teamId, workspaceRevision) },
    playerRelease: { revision: releaseRevision, r2Key: playerReleaseRevisionR2Key(teamId, releaseRevision) },
  };
}

function validateSeasonTransitionInput(input) {
  const teamId = requireWorkspaceTeamId(input.teamId);
  const expectedWorkspace = requireWorkspaceRevision(input.expectedWorkspaceRevision, "expected workspace revision");
  const expectedRelease = requireWorkspaceRevision(input.expectedPlayerReleaseRevision, "expected player release revision");
  if (typeof input.transitionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.transitionId)) {
    throw new Error("A valid season transition ID is required.");
  }
  if (!Object.prototype.hasOwnProperty.call(input, "expectedSeasonId") ||
      (input.expectedSeasonId !== null &&
       (typeof input.expectedSeasonId !== "string" || !input.expectedSeasonId ||
        input.expectedSeasonId !== input.expectedSeasonId.trim()))) {
    throw new Error("An explicit originating season is required.");
  }
  for (const name of [input.previousSeasonName, input.nextSeasonName]) {
    if (typeof name !== "string" || !name.trim() || name !== name.trim() ||
        name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) {
      throw new Error("A valid season name is required.");
    }
  }
  if (!Array.isArray(input.selectedPlayerIds) ||
      input.selectedPlayerIds.some((id) => typeof id !== "string" || !id || id !== id.trim()) ||
      new Set(input.selectedPlayerIds).size !== input.selectedPlayerIds.length) {
    throw new Error("The roster selection is invalid.");
  }
  const actorId = input.actorId == null || String(input.actorId).trim() === ""
    ? null : requireWorkspaceActorId(input.actorId);
  if (input.actorSubject !== undefined &&
      (typeof input.actorSubject !== "string" || !input.actorSubject ||
       input.actorSubject !== input.actorSubject.trim() || input.actorSubject.length > 1024)) {
    throw new Error("A valid season transition actor is required.");
  }
  if (input.mediaPolicy !== undefined && input.mediaPolicy !== "preserve-and-reattach") {
    throw new Error("Existing media must be preserved for deliberate reattachment.");
  }
  return { teamId, expectedWorkspace, expectedRelease, actorId };
}

// Internal only: callers must eventually enforce authorization, a lossless
// writer drain, media cutover, and recovery before exposing this transition.
export async function createSeasonTransition(env, input) {
  const { teamId, expectedWorkspace, expectedRelease, actorId } = validateSeasonTransitionInput(input);
  const intentChecksum = await sha256Hex(JSON.stringify({
    schema: "bcoffense.season-transition-intent/v1",
    teamId, actorId, expectedWorkspace, expectedRelease,
    ...(input.actorSubject === undefined ? {} : { actorSubject: input.actorSubject }),
    ...(input.mediaPolicy === undefined ? {} : { mediaPolicy: input.mediaPolicy }),
    expectedSeasonId: input.expectedSeasonId, previousSeasonName: input.previousSeasonName,
    nextSeasonName: input.nextSeasonName, selectedPlayerIds: [...input.selectedPlayerIds].sort(),
  }));
  const receipt = () => findSeasonTransitionReceipt(env, teamId, input.transitionId, intentChecksum);
  const prior = await receipt();
  if (prior) return prior;
  if (input.mediaPolicy === "preserve-and-reattach" && input.expectedSeasonId === null) {
    // Explain an existing hold before opening the workspace or staging new objects.
    // The transaction's writer fence still catches an operation that starts later.
    const writer = await env.DB.prepare(`
      SELECT operation FROM team_clip_legacy_writers
      WHERE team_id = ? ORDER BY started_at LIMIT 1
    `).bind(teamId).first();
    if (writer) {
      const label = {
        upload: "video upload", delete: "video deletion",
        "migrate-play": "play-video migration", "migrate-signal": "signal-video migration",
      }[writer.operation];
      throw new SeasonMediaError(
        `Season creation is paused: an earlier ${label || "video update"} has not been confirmed finished. ` +
        "Keep this browser's saved request. If the warning persists, ask an administrator to review the video operation. " +
        "Once it is cleared, choose Create new season, then Resume.",
        423, "BC_SEASON_VIDEO_WORK_PENDING",
      );
    }
  }
  const current = await readCurrentWorkspaceRevision(env, env.CLIPS, teamId);
  if (!current.pointer || !current.metadata || !current.payload ||
      typeof current.payload.arrayBuffer !== "function" ||
      !Number.isSafeInteger(current.metadata.size) || current.metadata.size <= 0 ||
      current.metadata.size > MAX_WORKSPACE_BYTES || current.payload.size !== current.metadata.size) {
    throw new Error("The current workspace is unavailable for season creation.");
  }
  if (current.pointer.workspaceRevision !== expectedWorkspace ||
      current.pointer.playerReleaseRevision !== expectedRelease ||
      current.pointer.seasonId !== input.expectedSeasonId) {
    return await receipt() || { committed: false, conflict: true };
  }
  if (current.metadata.revision !== expectedWorkspace ||
      current.metadata.checksum.toLowerCase() !== expectedWorkspace) {
    throw new Error("The current workspace revision is invalid.");
  }
  const bytes = await current.payload.arrayBuffer();
  if (bytes.byteLength !== current.metadata.size || await sha256Hex(bytes) !== expectedWorkspace) {
    throw new Error("The current workspace failed its integrity check.");
  }
  let source;
  try {
    source = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!Array.isArray(seasonWorkspaceValue(source?.playbook, "playbook"))) {
      throw new Error("The current playbook is invalid.");
    }
  } catch (error) {
    throw new Error("The current workspace or playbook is invalid.", { cause: error });
  }
  const now = new Date();
  const nextWorkspace = buildSeasonWorkspace(source, input.selectedPlayerIds, now.toISOString());
  const workspaceText = JSON.stringify(nextWorkspace);
  if (new TextEncoder().encode(workspaceText).byteLength > MAX_WORKSPACE_BYTES) {
    throw new Error("The new season workspace exceeds the workspace size limit.");
  }
  const release = await buildPlayerRelease(nextWorkspace, { teamId, updatedAt: now.toISOString(), env });
  const previousSeasonId = input.expectedSeasonId || crypto.randomUUID();
  const nextSeasonId = crypto.randomUUID();
  const mediaState = input.mediaPolicy === "preserve-and-reattach"
    ? await readSeasonMediaState(env, teamId) : null;
  const result = await commitSeasonTransitionCandidate(env, env.CLIPS, {
    teamId, actorId, intentChecksum,
    previousWorkspaceRevision: expectedWorkspace,
    previousReleaseRevision: expectedRelease,
    expectedSeasonId: input.expectedSeasonId,
    previousSeasonId, previousSeasonName: input.previousSeasonName,
    nextSeasonId, nextSeasonName: input.nextSeasonName,
    transitionId: input.transitionId, transitionedAt: Math.floor(now.getTime() / 1000),
    workspacePayload: workspaceText,
    playerReleasePayload: serializePlayerRelease(release).text,
    preserveLegacyMedia: Boolean(mediaState && mediaState.season_id === null && !mediaState.catalog_epoch),
  });
  if (!result.committed) return await receipt() || { committed: false, conflict: true };
  return {
    committed: true, conflict: false, replayed: false,
    previousSeasonId, nextSeasonId, transitionId: input.transitionId,
    workspace: { revision: result.workspace.revision, r2Key: result.workspace.r2Key },
    playerRelease: { revision: result.playerRelease.revision, r2Key: result.playerRelease.r2Key },
  };
}

// This adapter is testable internally but is deliberately not the public POST
// handler until the full device, media, and stale-client release gates exist.
export async function handleSeasonTransitionRequest(context, { requireMediaPolicy = false } = {}) {
  const { request, env } = context;
  if (request.method !== "POST") return failure("A POST request is required.", 405);
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return failure("Cross-origin request blocked.", 403);
  const session = await getSessionFromRequest(request, env);
  if (!session) return failure("Authentication required.", 401);
  if (!STAFF_ROLES.has(session.role) ||
      (isManagedCoachSession(session) && !canManagedCoachWrite(session))) {
    return failure("Coach workspace edit access is required.", 403);
  }
  if (!env?.DB || !env?.CLIPS) return failure("Season creation is temporarily unavailable.", 503);
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return failure("Team access is temporarily unavailable.", 503);
  if (request.headers.get("X-BC-Expected-Team") !== teamId) {
    return failure("The team session changed. Review the season request again.", 409);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
    return failure("A JSON season request is required.", 415);
  }
  let body;
  try {
    body = await readBoundedJsonObject(request, { maxBytes: MAX_TRANSITION_REQUEST_BYTES });
  } catch (error) {
    if (!(error instanceof RequestBodyError)) throw error;
    return failure(error.status === 413 ? "The season request is too large." : "The season request is invalid.", error.status);
  }
  const keys = new Set([
    "teamId", "actorId", "transitionId", "expectedSeasonId", "expectedWorkspaceRevision",
    "expectedPlayerReleaseRevision", "previousSeasonName", "nextSeasonName", "selectedPlayerIds", "mediaPolicy",
  ]);
  if (Object.keys(body).some((key) => !keys.has(key)) ||
      body.teamId !== teamId || body.actorId !== (session.d1UserId || session.username)) {
    return failure("The season request does not match the current session.", 409);
  }
  const input = {
    ...body, teamId, actorId: session.d1UserId || null,
    actorSubject: session.d1UserId ? `d1:${session.d1UserId}` : `static:${session.username}`,
  };
  if (requireMediaPolicy && input.mediaPolicy !== "preserve-and-reattach") {
    return failure("Confirm that existing media is retained without automatic reattachment.", 400);
  }
  try {
    validateSeasonTransitionInput(input);
  } catch (error) {
    return failure(error.message, 400);
  }
  try {
    const result = await createSeasonTransition(env, input);
    if (result.conflict) {
      return authJson({ ok: false, ...result, error: "The team workspace or season changed. Review the request again." }, { status: 409 });
    }
    return authJson({
      ok: true, committed: result.committed, conflict: result.conflict,
      replayed: result.replayed, transitionId: result.transitionId,
      previousSeasonId: result.previousSeasonId, nextSeasonId: result.nextSeasonId,
      workspace: { revision: result.workspace.revision },
      playerRelease: { revision: result.playerRelease.revision },
    });
  } catch (error) {
    if (error?.code === "BC_SEASON_REQUEST_ID_CONFLICT") return failure(error.message, 409);
    if (error instanceof SeasonMediaError && error.code === "BC_SEASON_VIDEO_WORK_PENDING") {
      return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
    }
    console.error("Season transition request could not be confirmed", { errorName: String(error?.name || "Error") });
    return authJson({
      ok: false, code: "BC_SEASON_TRANSITION_UNCERTAIN",
      error: "The season request could not be confirmed. Keep this device and retry the same request.",
    }, { status: 503 });
  }
}

export async function onRequestPost(context) {
  if (context?.request?.headers.get("X-BC-Season-Workspace-Protocol") !== "season-v1") {
    return authJson({ ok: false, code: "BC_SEASON_CLIENT_UPDATE_REQUIRED",
      error: "Refresh the app before creating a season. No workspace was changed." }, { status: 428 });
  }
  return handleSeasonTransitionRequest(context, { requireMediaPolicy: true });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) return failure("Authentication required.", 401);
  if (!STAFF_ROLES.has(session.role)) return failure("Coach access is required.", 403);
  if (!env?.DB || !env?.CLIPS) return failure("Season archives are temporarily unavailable.", 503);
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return failure("Team access is temporarily unavailable.", 503);
  const expectedTeam = request.headers.get("X-BC-Expected-Team");
  if (expectedTeam !== null && expectedTeam !== teamId) {
    return failure("The team session changed. Refresh before reviewing season archives.", 409);
  }
  const expectedActor = request.headers.get("X-BC-Expected-Actor");
  if (expectedActor !== null && expectedActor !== String(session.d1UserId || session.username || "").trim()) {
    return failure("The staff session changed. Refresh before reviewing season archives.", 409);
  }
  if (request.headers.get("X-BC-Require-Edit-Workspace") === "1" && !canManagedCoachWrite(session)) {
    return failure("Workspace edit access is required.", 403);
  }

  const params = new URL(request.url).searchParams;
  if (params.getAll("seasonId").length > 1 || params.getAll("offset").length > 1) {
    return failure("Invalid archive request.", 400);
  }
  const seasonId = params.get("seasonId");
  if (seasonId !== null && (!seasonId.trim() || seasonId !== seasonId.trim() || seasonId.length > 512 || /[\u0000-\u001f\u007f]/.test(seasonId))) {
    return failure("Invalid season ID.", 400);
  }
  const offsetText = params.get("offset") ?? "0";
  if (!/^(0|[1-9]\d{0,5})$/.test(offsetText) || (seasonId !== null && params.has("offset"))) {
    return failure("Invalid archive offset.", 400);
  }
  const offset = Number(offsetText);

  try {
    if (seasonId === null) {
      const result = await env.DB.prepare(
        `SELECT season_id, name, archived_at, workspace_revision
         FROM team_seasons WHERE team_id = ? AND archived_at IS NOT NULL
         ORDER BY archived_at DESC, season_id ASC LIMIT ? OFFSET ?`,
      ).bind(teamId, PAGE_SIZE + 1, offset).all();
      if (!result?.success || !Array.isArray(result.results)) throw new Error("Archive listing failed.");
      const rows = result.results;
      if (rows.length > PAGE_SIZE && offset + PAGE_SIZE > 999999) {
        return failure("Too many archived seasons to list.", 422);
      }
      return authJson({
        ok: true,
        seasons: rows.slice(0, PAGE_SIZE).map(publicSeason),
        nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
      });
    }

    const row = await env.DB.prepare(
      `SELECT season_id, name, archived_at, workspace_revision,
         EXISTS(SELECT 1 FROM team_season_legacy_media_retention AS retained
           WHERE retained.team_id = team_seasons.team_id AND retained.source_season_id = team_seasons.season_id) AS legacy_media_retained
       FROM team_seasons WHERE team_id = ? AND season_id = ? AND archived_at IS NOT NULL LIMIT 1`,
    ).bind(teamId, seasonId).first();
    if (!row) return failure("Archived season not found.", 404);
    const archive = await readWorkspaceRevision(env, env.CLIPS, teamId, row.workspace_revision);
    if (!archive.metadata || !archive.payload ||
      archive.metadata.revision !== row.workspace_revision ||
      archive.metadata.checksum.toLowerCase() !== row.workspace_revision.toLowerCase() ||
      !Number.isSafeInteger(archive.metadata.size)
      || archive.metadata.size > MAX_WORKSPACE_BYTES || archive.payload.size !== archive.metadata.size) {
      return failure("The archived workspace is unavailable. Use recovery tools.", 502);
    }
    const text = await archive.payload.text();
    if (new TextEncoder().encode(text).byteLength !== archive.metadata.size
      || await sha256Hex(text) !== String(archive.metadata.checksum || "").toLowerCase()) {
      return failure("The archived workspace failed its integrity check. Use recovery tools.", 502);
    }
    const normalized = sanitizeTeamWorkspace(JSON.parse(text));
    if (!normalized.ok) return failure("The archived workspace is invalid. Use recovery tools.", 502);
    return authJson({ ok: true, season: publicSeason(row), workspace: normalized.workspace });
  } catch (error) {
    console.error("Season archive read failed", { errorName: String(error?.name || "Error") });
    return failure("The archived workspace could not be loaded. Use recovery tools.", 502);
  }
}
