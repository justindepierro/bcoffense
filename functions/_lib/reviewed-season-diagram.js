// Internal only. A future route must authenticate the reviewer, obtain an
// explicit confirmation and retain the request across uncertain responses.
import { imageVersionedR2Key, readSeasonDiagramTargetRevision, sha256Hex } from "./image-media.js";
import { mediaIdForPlay, stablePlaySourceId } from "./play-media-identity.js";
import { readWorkspaceRevision, requireWorkspaceRevision } from "./workspace-revisions.js";
import { readArchivedSeasonDiagram } from "../workspace/season-diagram.js";

const MAX_WORKSPACE_BYTES = 25 * 1024 * 1024;
const CHECKSUM = /^[0-9a-f]{64}$/;

function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 512 &&
    value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
}

export async function readArchivedSeasonPlay(env, teamId, review) {
  const season = await env.DB.prepare(`
    SELECT workspace_revision FROM team_seasons
    WHERE team_id = ? AND season_id = ? AND archived_at IS NOT NULL
  `).bind(teamId, review.seasonId).first();
  if (!season || season.workspace_revision !== review.workspaceRevision) {
    throw new Error("The archived workspace changed or is unavailable.");
  }
  const { metadata, payload } = await readWorkspaceRevision(env, env.CLIPS, teamId, review.workspaceRevision);
  if (!metadata || !payload || typeof payload.arrayBuffer !== "function" ||
      metadata.revision !== review.workspaceRevision ||
      metadata.checksum.toLowerCase() !== review.workspaceRevision ||
      !Number.isSafeInteger(metadata.size) || metadata.size <= 0 ||
      metadata.size > MAX_WORKSPACE_BYTES || payload.size !== metadata.size) {
    throw new Error("The archived workspace is unavailable or invalid.");
  }
  const bytes = await payload.arrayBuffer();
  if (bytes.byteLength !== metadata.size || await sha256Hex(bytes) !== review.workspaceRevision) {
    throw new Error("The archived workspace failed its integrity check.");
  }
  let workspace;
  let playbook;
  try {
    workspace = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    playbook = typeof workspace?.playbook === "string" ? JSON.parse(workspace.playbook) : workspace?.playbook;
  } catch (error) {
    throw new Error("The archived workspace playbook is invalid.", { cause: error });
  }
  if (!workspace || typeof workspace !== "object" || Array.isArray(workspace) ||
      (workspace.app && workspace.app !== "BCOffense") || !Array.isArray(playbook)) {
    throw new Error("The archived workspace playbook is invalid.");
  }
  const play = playbook[review.sourceIndex];
  if (!play || typeof play !== "object" || Array.isArray(play) || play.isSeparator ||
      stablePlaySourceId(play) !== review.sourceId || mediaIdForPlay(play) !== review.sourceMediaId) {
    throw new Error("The archived play reference does not match the reviewed file.");
  }
  return play;
}

// This function is not a request handler. The caller must pass the exact file
// and target shown to an authenticated coach, after individual confirmation.
export async function copyReviewedSeasonDiagram(env, target, review, reviewedBy) {
  if (!env?.DB || !env?.CLIPS || typeof env.CLIPS.put !== "function" ||
      !validId(target?.teamId) || !validId(target?.seasonId) || !validId(target?.mediaId) ||
      !validId(reviewedBy) || review?.confirmation !== "attach-reviewed-diagram" ||
      !validId(review?.seasonId) || !validId(review?.sourceId) ||
      !validId(review?.sourceMediaId) || !validId(review?.sourceVersion) ||
      !Number.isSafeInteger(review?.sourceIndex) || review.sourceIndex < 0 ||
      typeof review?.checksum !== "string" || !CHECKSUM.test(review.checksum)) {
    throw new Error("An authenticated reviewer and an explicit, exact diagram review are required.");
  }
  const targetRevision = requireWorkspaceRevision(target.workspaceRevision, "target workspace revision");
  const sourceRevision = requireWorkspaceRevision(review.workspaceRevision, "archived workspace revision");
  const current = await readSeasonDiagramTargetRevision(env, target.teamId, target.mediaId, targetRevision);
  if (!current) return { committed: false, writeId: null };
  const origin = current.play.seasonImportOrigin;
  if (current.play.seasonMediaIsolated !== true ||
      !origin || origin.seasonId !== review.seasonId || origin.workspaceRevision !== sourceRevision ||
      origin.sourceIndex !== review.sourceIndex || origin.sourceId !== review.sourceId ||
      target.mediaId === review.sourceMediaId) {
    throw new Error("The current play does not match the reviewed archived play.");
  }
  await readArchivedSeasonPlay(env, target.teamId, review);
  const source = await readArchivedSeasonDiagram(env, target.teamId, review.seasonId, review.sourceMediaId);
  if (source.version !== review.sourceVersion || source.checksum !== review.checksum) {
    throw new Error("The reviewed diagram changed. Review it again before attaching.");
  }
  const existing = await env.DB.prepare(`
    SELECT version FROM team_media_manifests
    WHERE team_id = ? AND media_id = ? AND kind = 'diagram'
  `).bind(target.teamId, target.mediaId).first();
  if (existing) return { committed: false, writeId: null };

  const version = crypto.randomUUID();
  const writeId = crypto.randomUUID();
  const r2key = imageVersionedR2Key(target.teamId, target.mediaId, version);
  const reviewedAt = new Date().toISOString();
  const stored = await env.CLIPS.put(r2key, source.bytes, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: source.contentType },
    customMetadata: { teamId: target.teamId, mediaId: target.mediaId, version, checksum: source.checksum },
  });
  if (!stored) throw new Error("The diagram candidate already exists. Review and retry.");
  const verified = await env.CLIPS.get(r2key);
  const metadata = verified?.customMetadata;
  if (!verified?.body || verified.size !== source.bytes.byteLength ||
      metadata?.teamId !== target.teamId || metadata?.mediaId !== target.mediaId ||
      metadata?.version !== version || metadata?.checksum !== source.checksum ||
      await sha256Hex(await verified.arrayBuffer()) !== source.checksum) {
    throw new Error("The copied diagram could not be verified; the current diagram was not changed.");
  }
  const result = await env.DB.prepare(`
    INSERT INTO team_season_reviewed_diagram_copies (
      team_id, write_id, season_id, workspace_revision, media_id,
      source_season_id, source_workspace_revision, source_index, source_id,
      source_media_id, source_version, source_checksum, version, r2_key,
      size, content_type, reviewed_at, reviewed_by
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? = (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
      AND ? = (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?)
      AND NOT EXISTS (
        SELECT 1 FROM team_media_manifests WHERE team_id = ? AND media_id = ? AND kind = 'diagram'
      )
      AND EXISTS (
        SELECT 1 FROM team_seasons WHERE team_id = ? AND season_id = ?
          AND archived_at IS NOT NULL AND workspace_revision = ?
      )
  `).bind(
    target.teamId, writeId, target.seasonId, targetRevision, target.mediaId,
    review.seasonId, sourceRevision, review.sourceIndex, review.sourceId,
    review.sourceMediaId, source.version, source.checksum, version, r2key,
    source.bytes.byteLength, source.contentType, reviewedAt, reviewedBy,
    target.seasonId, target.teamId, targetRevision, target.teamId,
    target.teamId, target.mediaId, target.teamId, review.seasonId, sourceRevision,
  ).run();
  if (!result || result.success === false || !Number.isFinite(result.meta?.changes)) {
    throw new Error("The reviewed diagram copy did not return a valid database result.");
  }
  const committed = result.meta.changes === 1;
  return { committed, writeId: committed ? writeId : null };
}
