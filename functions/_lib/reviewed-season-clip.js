// Internal only. The caller must authenticate the coach, obtain individual
// confirmation, and persist the exact request before invoking this helper.
import { readSeasonDiagramTargetRevision } from "./image-media.js";
import { requireWorkspaceRevision } from "./workspace-revisions.js";
import { readArchivedSeasonPlay } from "./reviewed-season-diagram.js";
import { readArchivedSeasonClip } from "../workspace/season-clip.js";
import {
  canonicalClipR2Key, clipSha256Hex, idempotentClipId,
  idempotentClipObjectMetadata, isMatchingIdempotentClipObject,
} from "./clip-identity.js";

const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validId = (value, max = 512) => typeof value === "string" && value.length > 0 &&
  value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);

async function receipt(db, teamId, writeId, requestHash) {
  const row = await db.prepare(`SELECT request_hash, clip_id, r2_key FROM team_season_reviewed_clip_copies
    WHERE team_id = ? AND write_id = ?`).bind(teamId, writeId).first();
  if (!row) return null;
  if (row.request_hash !== requestHash) {
    const error = new Error("The video copy request ID was already used for a different review.");
    error.code = "BC_VIDEO_REQUEST_ID_CONFLICT";
    throw error;
  }
  // A receipt proves this operation committed, not that it is still current.
  return { committed: true, writeId, clipId: row.clip_id, r2key: row.r2_key };
}

export function validateReviewedSeasonClipInput(target, review, reviewedBy) {
  if (!validId(target?.teamId) || !validId(target?.seasonId) || !validId(target?.mediaId, 400) ||
      !validId(target?.catalogEpoch) ||
      !(target?.expectedManifestRevision === null || validId(target?.expectedManifestRevision)) ||
      !validId(reviewedBy) || review?.confirmation !== "attach-reviewed-video" ||
      !validId(review?.seasonId) || !validId(review?.sourceId) ||
      !validId(review?.sourceMediaId, 400) || !validId(review?.sourceClipId, 160) ||
      !validId(review?.sourceManifestRevision) || !HASH.test(review?.checksum || "") ||
      !Number.isSafeInteger(review?.sourceIndex) || review.sourceIndex < 0 ||
      typeof review?.writeId !== "string" || !UUID.test(review.writeId) ||
      typeof review?.reviewedAt !== "string" || !Number.isFinite(Date.parse(review.reviewedAt)) || Date.parse(review.reviewedAt) < 0 ||
      new Date(review.reviewedAt).toISOString() !== review.reviewedAt) {
    throw new Error("An authenticated reviewer and an explicit, exact video review are required.");
  }
  const targetRevision = requireWorkspaceRevision(target.workspaceRevision, "target workspace revision");
  const sourceRevision = requireWorkspaceRevision(review.workspaceRevision, "archived workspace revision");
  return { targetRevision, sourceRevision };
}

export async function copyReviewedSeasonClip(env, target, review, reviewedBy) {
  if (!env?.DB || !env?.CLIPS || typeof env.CLIPS.put !== "function") {
    throw new Error("Video copy storage is unavailable.");
  }
  const { targetRevision, sourceRevision } = validateReviewedSeasonClipInput(target, review, reviewedBy);
  const requestHash = await clipSha256Hex(new TextEncoder().encode(JSON.stringify([
    target.teamId, target.seasonId, targetRevision, target.mediaId, target.catalogEpoch,
    target.expectedManifestRevision, review.confirmation, review.seasonId, sourceRevision,
    review.sourceIndex, review.sourceId, review.sourceMediaId, review.sourceClipId,
    review.sourceManifestRevision, review.checksum, review.writeId, review.reviewedAt, reviewedBy,
  ])));
  const existingReceipt = await receipt(env.DB, target.teamId, review.writeId, requestHash);
  if (existingReceipt) return existingReceipt;

  const current = await readSeasonDiagramTargetRevision(env, target.teamId, target.mediaId, targetRevision);
  if (!current) return await receipt(env.DB, target.teamId, review.writeId, requestHash) || { committed: false, writeId: null };
  const origin = current.play.seasonImportOrigin;
  if (target.seasonId === review.seasonId || target.mediaId === review.sourceMediaId ||
      current.play.seasonMediaIsolated !== true || !origin ||
      origin.seasonId !== review.seasonId || origin.workspaceRevision !== sourceRevision ||
      origin.sourceIndex !== review.sourceIndex || origin.sourceId !== review.sourceId) {
    throw new Error("The current play does not match the reviewed archived play.");
  }
  await readArchivedSeasonPlay(env, target.teamId, review);
  const source = await readArchivedSeasonClip(env, target.teamId, review.seasonId, review.sourceMediaId, review.sourceClipId);
  if (source.manifestRevision !== review.sourceManifestRevision || source.entry.checksum !== review.checksum) {
    throw new Error("The reviewed video changed. Review it again before attaching.");
  }
  const catalog = await env.DB.prepare("SELECT epoch, status FROM team_clip_catalogs WHERE team_id = ?")
    .bind(target.teamId).first();
  if (!catalog || catalog.status !== "ready" || catalog.epoch !== target.catalogEpoch) {
    throw new Error("The video catalog changed or is not ready.");
  }
  const previous = await env.DB.prepare(`
    SELECT current.revision, commit_row.manifest_json, commit_row.checksum
    FROM team_clip_manifest_current AS current
    JOIN team_clip_manifest_commits AS commit_row
      ON commit_row.team_id = current.team_id AND commit_row.sig = current.sig
      AND commit_row.revision = current.revision
    WHERE current.team_id = ? AND current.sig = ?
  `).bind(target.teamId, target.mediaId).first();
  if ((previous?.revision ?? null) !== target.expectedManifestRevision) {
    return await receipt(env.DB, target.teamId, review.writeId, requestHash) || { committed: false, writeId: null };
  }
  let entries = [];
  if (previous) {
    if (typeof previous.manifest_json !== "string" || previous.manifest_json.length > 65536 ||
        !HASH.test(previous.checksum || "") ||
        await clipSha256Hex(new TextEncoder().encode(previous.manifest_json)) !== previous.checksum) {
      throw new Error("The current video reference failed its integrity check.");
    }
    try { entries = JSON.parse(previous.manifest_json); } catch (error) {
      throw new Error("The current video reference is invalid.", { cause: error });
    }
    if (!Array.isArray(entries) || entries.length > 3 ||
        entries.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry) || !validId(entry.id, 160)) ||
        new Set(entries.map((entry) => entry.id)).size !== entries.length) {
      throw new Error("The current video reference is invalid or ambiguous.");
    }
  }
  if (entries.length >= 3) throw new Error("This play already has the maximum of three videos.");
  const idempotencyKey = `reviewed-${review.writeId.replaceAll("-", "")}`;
  const id = await idempotentClipId(target.teamId, target.mediaId, idempotencyKey);
  if (entries.some((entry) => entry.id === id)) throw new Error("The reviewed video already exists without its copy receipt.");
  const entry = {
    id, r2key: canonicalClipR2Key(target.teamId, id),
    label: typeof source.entry.label === "string" ? source.entry.label.slice(0, 120) : "",
    contentType: source.entry.contentType, size: source.entry.size,
    duration: Number.isFinite(source.entry.duration) && source.entry.duration > 0 ? Math.round(source.entry.duration) : 0,
    uploadedAt: review.reviewedAt, uploadedBy: reviewedBy, idempotencyKey, checksum: source.entry.checksum,
  };
  const manifest = JSON.stringify([...entries, entry]);
  if (manifest.length > 65536) throw new Error("The resulting video reference is too large.");
  const manifestChecksum = await clipSha256Hex(new TextEncoder().encode(manifest));
  await env.CLIPS.put(entry.r2key, source.bytes, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: entry.contentType },
    customMetadata: idempotentClipObjectMetadata(entry, target.teamId, target.mediaId),
  });
  const object = await env.CLIPS.get(entry.r2key);
  if (!object || typeof object.arrayBuffer !== "function" ||
      !isMatchingIdempotentClipObject(object, entry, target.teamId, target.mediaId) ||
      await clipSha256Hex(await object.arrayBuffer()) !== entry.checksum) {
    throw new Error("The copied video could not be verified; the current videos were not changed.");
  }
  try {
    const result = await env.DB.prepare(`
      INSERT INTO team_season_reviewed_clip_copies (
        team_id, write_id, request_hash, season_id, workspace_revision, media_id, catalog_epoch, expected_revision,
        source_season_id, source_workspace_revision, source_index, source_id, source_media_id,
        source_manifest_revision, source_manifest_checksum, source_clip_id, source_checksum,
        clip_id, r2_key, manifest_json, manifest_checksum, reviewed_at, reviewed_by, committed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(team_id, write_id) DO NOTHING
    `).bind(
      target.teamId, review.writeId, requestHash, target.seasonId, targetRevision, target.mediaId,
      target.catalogEpoch, target.expectedManifestRevision, review.seasonId, sourceRevision, review.sourceIndex,
      review.sourceId, review.sourceMediaId, source.manifestRevision, source.manifestChecksum, review.sourceClipId,
      review.checksum, entry.id, entry.r2key, manifest, manifestChecksum, review.reviewedAt, reviewedBy,
      Math.floor(Date.parse(review.reviewedAt) / 1000),
    ).run();
    if (!result || result.success === false || !Number.isFinite(result.meta?.changes)) {
      throw new Error("The reviewed video copy did not return a valid database result.");
    }
  } catch (error) {
    const recovered = await receipt(env.DB, target.teamId, review.writeId, requestHash);
    if (recovered) return recovered;
    throw error;
  }
  const committed = await receipt(env.DB, target.teamId, review.writeId, requestHash);
  if (!committed) throw new Error("The reviewed video copy receipt is unavailable.");
  return committed;
}
