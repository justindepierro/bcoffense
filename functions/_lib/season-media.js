import { readCurrentWorkspaceRevision, requireWorkspaceRevision, sha256Hex } from "./workspace-revisions.js";
import { mediaIdForPlay } from "./play-media-identity.js";

// Only the team's published workspace moved on (another publish landed while
// the file was uploading). Nothing about the file is wrong; the client retries
// against the new head.
export const MEDIA_WORKSPACE_ADVANCED = "BC_MEDIA_WORKSPACE_ADVANCED";

function workspaceAdvancedError() {
  return new SeasonMediaError("The team workspace was just updated. The upload will retry automatically.", 409, MEDIA_WORKSPACE_ADVANCED);
}

export class SeasonMediaError extends Error {
  constructor(message, status = 409, code = "BC_MEDIA_SEASON_CONFLICT") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function readSeasonMediaState(env, teamId) {
  if (!env?.DB) throw new SeasonMediaError("Media coordination is unavailable.", 503);
  const state = await env.DB.prepare(`
    SELECT
      (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL) AS season_id,
      (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?) AS workspace_revision,
      (SELECT epoch FROM team_clip_catalogs WHERE team_id = ? AND status = 'ready') AS catalog_epoch
  `).bind(teamId, teamId, teamId).first();
  if (!state || !Object.prototype.hasOwnProperty.call(state, "season_id")) {
    throw new SeasonMediaError("The media season could not be verified.", 503);
  }
  return state;
}

async function readMediaWorkspace(env, teamId, revision) {
  const current = await readCurrentWorkspaceRevision(env, env.CLIPS, teamId);
  const { pointer, metadata, payload } = current;
  if (pointer?.workspaceRevision !== revision) throw workspaceAdvancedError();
  if (!metadata || !payload || typeof payload.arrayBuffer !== "function" ||
      !Number.isSafeInteger(metadata.size) || metadata.size <= 0 ||
      metadata.size > 25 * 1024 * 1024 || payload.size !== metadata.size ||
      metadata.revision !== revision || metadata.checksum !== revision) {
    throw new SeasonMediaError("The published workspace is unavailable for media authorization.", 502);
  }
  const bytes = await payload.arrayBuffer();
  if (bytes.byteLength !== metadata.size || await sha256Hex(bytes) !== revision) {
    throw new SeasonMediaError("The published workspace failed its integrity check.", 502);
  }
  try {
    const workspace = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!workspace || typeof workspace !== "object" || Array.isArray(workspace) ||
        (workspace.app && workspace.app !== "BCOffense")) throw new Error("Invalid workspace.");
    return workspace;
  } catch (cause) {
    throw new SeasonMediaError(`The published workspace could not be read: ${cause.message}`, 502);
  }
}

function workspaceRecords(workspace, key) {
  const stored = workspace[key];
  let records;
  try {
    records = typeof stored === "string" ? JSON.parse(stored) : stored;
  } catch (cause) {
    throw new SeasonMediaError(`The published ${key} is invalid: ${cause.message}`, 502);
  }
  if (!Array.isArray(records)) throw new SeasonMediaError(`The published ${key} is unavailable.`, 409);
  return records;
}

export async function authorizeSeasonMediaWrite(request, env, access, sig) {
  const state = await readSeasonMediaState(env, access.teamId);
  const rawSeason = request.headers.get("X-BC-Expected-Workspace-Season");
  let expectedSeason;
  if (rawSeason !== null) {
    try {
      expectedSeason = JSON.parse(decodeURIComponent(rawSeason));
    } catch {
      throw new SeasonMediaError("The media season identity is invalid.", 400);
    }
    if (expectedSeason !== null && (typeof expectedSeason !== "string" ||
        !expectedSeason || expectedSeason !== expectedSeason.trim() || expectedSeason.length > 512)) {
      throw new SeasonMediaError("The media season identity is invalid.", 400);
    }
  }
  if (state.season_id === null) {
    if (rawSeason !== null && expectedSeason !== null) {
      throw new SeasonMediaError("This file belongs to another season. Keep it for recovery.");
    }
    return null;
  }
  if (rawSeason === null) {
    throw new SeasonMediaError("Refresh the app before changing media in this season.", 428, "BC_MEDIA_SEASON_REQUIRED");
  }
  if (expectedSeason !== state.season_id ||
      request.headers.get("X-BC-Expected-Team") !== access.teamId ||
      request.headers.get("X-BC-Expected-Actor") !== String(access.session.d1UserId || access.session.username || "").trim()) {
    throw new SeasonMediaError("The team, account, or season changed. Keep this file for recovery.");
  }
  let revision;
  try {
    revision = requireWorkspaceRevision(request.headers.get("X-BC-Expected-Workspace-Revision"), "media workspace revision");
  } catch (cause) {
    throw new SeasonMediaError(cause.message, 400);
  }
  if (!state.catalog_epoch) {
    throw new SeasonMediaError("Publish the current workspace before attaching this file.");
  }
  if (revision !== state.workspace_revision) throw workspaceAdvancedError();
  const workspace = await readMediaWorkspace(env, access.teamId, revision);
  const signal = sig.startsWith("signals/");
  const owners = workspaceRecords(workspace, signal ? "signals" : "playbook").filter((item) =>
    item && typeof item === "object" && !Array.isArray(item) &&
    (signal
      ? String(item.clipKey || `signals/${item.componentType}/${item.compareKey}`) === sig
      : !item.isSeparator && mediaIdForPlay(item) === sig && item.mediaId === sig));
  if (owners.length !== 1) {
    throw new SeasonMediaError("Publish exactly one matching play or signal before attaching this file.");
  }
  return { teamId: access.teamId, seasonId: expectedSeason, workspaceRevision: revision, catalogEpoch: state.catalog_epoch };
}

export async function assertSeasonMediaWriteCurrent(env, context, { mediaId, diagramVersion, clipRevision, allowWorkspaceAdvance = false } = {}) {
  const row = await env.DB.prepare(`
    SELECT
      (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL) AS season_id,
      (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?) AS workspace_revision,
      (SELECT epoch FROM team_clip_catalogs WHERE team_id = ? AND status = 'ready') AS catalog_epoch,
      (SELECT version FROM team_media_manifests
       WHERE team_id = ? AND media_id = ? AND kind = 'diagram') AS diagram_version,
      (SELECT revision FROM team_clip_manifest_current WHERE team_id = ? AND sig = ?) AS clip_revision
  `).bind(context.teamId, context.teamId, context.teamId, context.teamId, mediaId || "",
    context.teamId, mediaId || "").first();
  if (!row || row.season_id !== context.seasonId || row.catalog_epoch !== context.catalogEpoch ||
      (diagramVersion !== undefined && row.diagram_version !== diagramVersion) ||
      (clipRevision !== undefined && row.clip_revision !== clipRevision)) {
    throw new SeasonMediaError("The workspace or media changed while saving. Keep the original file and review the current season.");
  }
  if (!allowWorkspaceAdvance && row.workspace_revision !== context.workspaceRevision) throw workspaceAdvancedError();
}

export async function readSeasonClipManifest(env, teamId, sig, state) {
  const row = await env.DB.prepare(`
    SELECT current.revision, receipt.manifest_json, receipt.checksum,
      receipt.expected_season_id, receipt.catalog_epoch
    FROM team_clip_manifest_current AS current
    LEFT JOIN team_clip_manifest_commits AS receipt
      ON receipt.team_id = current.team_id AND receipt.sig = current.sig AND receipt.revision = current.revision
    WHERE current.team_id = ? AND current.sig = ?
  `).bind(teamId, sig).first();
  if (!state.catalog_epoch) throw new SeasonMediaError("The season video catalog is unavailable.", 503);
  const revision = row?.revision || null;
  if (row && typeof row.manifest_json !== "string") {
    throw new SeasonMediaError("The season video receipt is missing.", 502);
  }
  if (!row || row.expected_season_id !== state.season_id) {
    return { entries: [], legacy: false, revision };
  }
  if (row.catalog_epoch !== state.catalog_epoch || typeof row.manifest_json !== "string" ||
      row.manifest_json.length > 64 * 1024 || await sha256Hex(row.manifest_json) !== row.checksum) {
    throw new SeasonMediaError("The season video manifest failed its integrity check.", 502);
  }
  let entries;
  try {
    entries = JSON.parse(row.manifest_json);
  } catch {
    throw new SeasonMediaError("The season video manifest is invalid.", 502);
  }
  if (!Array.isArray(entries) || entries.length > 3 ||
      entries.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry) ||
        typeof entry.id !== "string" || !entry.id)) {
    throw new SeasonMediaError("The season video manifest is invalid.", 502);
  }
  return { entries, legacy: false, revision };
}

export async function listSeasonClipSigs(env, teamId, state) {
  if (!state.catalog_epoch) throw new SeasonMediaError("The season video catalog is unavailable.", 503);
  const result = await env.DB.prepare(`
    SELECT current.sig FROM team_clip_manifest_current AS current
    JOIN team_clip_manifest_commits AS receipt
      ON receipt.team_id = current.team_id AND receipt.sig = current.sig AND receipt.revision = current.revision
    WHERE current.team_id = ? AND receipt.expected_season_id = ? AND receipt.catalog_epoch = ?
      AND json_array_length(receipt.manifest_json) > 0
    ORDER BY current.sig LIMIT 50001
  `).bind(teamId, state.season_id, state.catalog_epoch).all();
  if (result?.success === false || !Array.isArray(result?.results) || result.results.length > 50000) {
    throw new SeasonMediaError("The season video index could not be read completely.", 503);
  }
  return result.results.map((row) => row.sig);
}

export async function commitSeasonClipManifest(env, context, sig, entries, expectedRevision) {
  const text = JSON.stringify(entries);
  if (!Array.isArray(entries) || entries.length > 3 || text.length > 64 * 1024) {
    throw new SeasonMediaError("The video manifest is too large.", 400);
  }
  const revision = crypto.randomUUID();
  const result = await env.DB.prepare(`
    INSERT INTO team_clip_manifest_commits
      (team_id, sig, revision, expected_revision, catalog_epoch, expected_season_id,
       manifest_json, checksum, committed_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? = (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
      AND ? = (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?)
      AND ? = (SELECT epoch FROM team_clip_catalogs WHERE team_id = ? AND status = 'ready')
      AND ? IS (SELECT revision FROM team_clip_manifest_current WHERE team_id = ? AND sig = ?)
  `).bind(
    context.teamId, sig, revision, expectedRevision, context.catalogEpoch, context.seasonId,
    text, await sha256Hex(text), Math.floor(Date.now() / 1000),
    context.seasonId, context.teamId, context.workspaceRevision, context.teamId,
    context.catalogEpoch, context.teamId, expectedRevision, context.teamId, sig,
  ).run();
  if (!result || result.success === false || !Number.isFinite(result.meta?.changes)) {
    throw new SeasonMediaError("The video save could not be confirmed. Keep the original file.", 503);
  }
  if (!result.meta.changes) {
    // Distinguish a routine team publish (retryable) from a real change.
    await assertSeasonMediaWriteCurrent(env, context, { mediaId: sig, clipRevision: expectedRevision });
    throw new SeasonMediaError("The workspace or video changed before saving. Keep the original file and review it.");
  }
  return revision;
}
