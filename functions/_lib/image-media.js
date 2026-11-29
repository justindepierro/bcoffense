// Shared cloud-canonical diagram manifest helpers.

import { readCurrentWorkspaceRevision, requireWorkspaceRevision } from "./workspace-revisions.js";
import { mediaIdForPlay } from "./play-media-identity.js";

const MANIFEST_PREFIX = "media:diagram:";
export const SAFE_IMAGE_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const SHA256_HEX = /^[a-f0-9]{64}$/i;

export function normalizeImageContentType(value) {
  const type = String(value || "").split(";", 1)[0].trim().toLowerCase();
  if (type === "image/jpg") return "image/jpeg";
  return SAFE_IMAGE_CONTENT_TYPES.has(type) ? type : "";
}

export function detectImageContentType(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return "";
}

export function validateImagePayload(value, declaredContentType = "") {
  const detectedContentType = detectImageContentType(value);
  const declared = normalizeImageContentType(declaredContentType);
  if (!detectedContentType) {
    return { ok: false, error: "Image bytes must be JPEG, PNG, or WebP." };
  }
  if (!declared) {
    return { ok: false, error: "Unsupported image type. Use JPEG, PNG, or WebP." };
  }
  if (declared !== detectedContentType) {
    return { ok: false, error: "Image content does not match its declared type." };
  }
  return { ok: true, contentType: detectedContentType };
}

export function imageManifestKey(teamId, mediaId) {
  return `${MANIFEST_PREFIX}${encodeURIComponent(String(teamId || "").trim())}:${encodeURIComponent(String(mediaId || "").trim())}`;
}

export function imageVersionedR2Key(teamId, mediaId, version) {
  return `media/teams/${encodeURIComponent(String(teamId || "").trim())}/plays/${encodeURIComponent(String(mediaId || "").trim())}/diagram/${version}`;
}

export function isCanonicalImageR2Key(teamId, mediaId, version, r2key) {
  return String(r2key || "") === imageVersionedR2Key(teamId, mediaId, version);
}

export function isTrustedImageManifest(teamId, mediaId, manifest) {
  const version = String(manifest?.version || "").trim();
  const r2key = String(manifest?.r2key || manifest?.r2_key || "").trim();
  const checksum = String(manifest?.checksum || "").trim();
  return Boolean(
    version &&
    SHA256_HEX.test(checksum) &&
    normalizeImageContentType(manifest?.contentType || manifest?.content_type) &&
    isCanonicalImageR2Key(teamId, mediaId, version, r2key),
  );
}

function toTrustedManifest(teamId, mediaId, row) {
  if (!isTrustedImageManifest(teamId, mediaId, row)) return null;
  return {
    version: String(row.version).trim(),
    r2key: String(row.r2key || row.r2_key).trim(),
    size: Number(row.size ?? row.size_bytes ?? 0) || 0,
    contentType: normalizeImageContentType(row.contentType || row.content_type),
    checksum: String(row.checksum).trim().toLowerCase(),
    uploadedAt: row.uploadedAt || row.uploaded_at || "",
    uploadedBy: row.uploadedBy || row.uploaded_by || "",
  };
}

export function legacyImageR2Key(mediaId) {
  return `images/${String(mediaId || "").trim()}`;
}

export async function readImageManifest(env, teamId, mediaId) {
  const db = env && env.DB;
  if (!db) throw new Error("Image manifest database is not configured.");
  const row = await db.prepare(
    "SELECT version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by FROM team_media_manifests WHERE team_id = ? AND media_id = ? AND kind = 'diagram' LIMIT 1",
  ).bind(String(teamId || "").trim(), String(mediaId || "").trim()).first();
  return toTrustedManifest(teamId, mediaId, row);
}

// A single D1 read gives idempotent legacy responses a linearization point:
// neither a newer season nor a different pointer may be acknowledged as saved.
export async function readLegacyDiagramWriteState(env, teamId, mediaId) {
  const db = env?.DB;
  if (!db) throw new Error("Image manifest database is not configured.");
  const row = await db.prepare(`
    SELECT
      (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL) AS season_id,
      (SELECT version FROM team_media_manifests
       WHERE team_id = ? AND media_id = ? AND kind = 'diagram') AS pointer_version
  `).bind(teamId, teamId, mediaId).first();
  if (!row || !Object.prototype.hasOwnProperty.call(row, "season_id")
    || !Object.prototype.hasOwnProperty.call(row, "pointer_version")) {
    throw new Error("Diagram season state could not be verified.");
  }
  return { seasonId: row.season_id, pointerVersion: row.pointer_version };
}

export async function readImageManifests(env, teamId, mediaIds = []) {
  const db = env && env.DB;
  if (!db) return new Map();
  const ids = [...new Set((Array.isArray(mediaIds) ? mediaIds : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean))];
  const manifests = new Map();
  // Keep well below D1/SQLite bind limits and avoid one round trip per play.
  for (let index = 0; index < ids.length; index += 80) {
    const batch = ids.slice(index, index + 80);
    const placeholders = batch.map(() => "?").join(",");
    const rows = await db.prepare(
      `SELECT media_id, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
       FROM team_media_manifests
       WHERE team_id = ? AND kind = 'diagram' AND media_id IN (${placeholders})`,
    ).bind(String(teamId || "").trim(), ...batch).all();
    (rows?.results || []).forEach((row) => {
      const mediaId = String(row?.media_id || "").trim();
      const manifest = toTrustedManifest(teamId, mediaId, row);
      if (mediaId && manifest) manifests.set(mediaId, manifest);
    });
  }
  return manifests;
}

/**
 * Conditionally advance a diagram pointer.
 *
 * The R2 object is immutable and may already exist when this runs. The D1
 * comparison is the commit point: only the writer that observed the current
 * version may move the pointer. Returning `committed: false` preserves both
 * versions for recovery instead of silently letting a second coach overwrite
 * the first coach's diagram.
 */
export async function writeImageManifest(env, teamId, mediaId, manifest, opts = {}) {
  const db = env && env.DB;
  if (!db) throw new Error("Image manifest database is not configured.");
  const cleanTeamId = String(teamId || "").trim();
  const cleanMediaId = String(mediaId || "").trim();
  if (!isTrustedImageManifest(cleanTeamId, cleanMediaId, manifest)) {
    throw new Error("A checksum-verified canonical diagram manifest is required.");
  }
  const expectedVersion = String(opts.expectedVersion || "").trim();
  const existing = await db.prepare(
    "SELECT version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by FROM team_media_manifests WHERE team_id = ? AND media_id = ? AND kind = 'diagram' LIMIT 1",
  ).bind(cleanTeamId, cleanMediaId).first();
  const values = [
    manifest.version, manifest.r2key, Number(manifest.size || 0),
    manifest.contentType, manifest.checksum, manifest.uploadedAt, manifest.uploadedBy,
  ];
  let statement;
  if (!existing) {
    if (expectedVersion) return { committed: false, changes: 0 };
    statement = db.prepare(
      "INSERT INTO team_media_manifests (team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by) VALUES (?, ?, 'diagram', ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(team_id, media_id, kind) DO NOTHING",
    ).bind(cleanTeamId, cleanMediaId, ...values);
  } else if (isTrustedImageManifest(cleanTeamId, cleanMediaId, existing)) {
    statement = db.prepare(
      "UPDATE team_media_manifests SET version = ?, r2_key = ?, size = ?, content_type = ?, checksum = ?, uploaded_at = ?, uploaded_by = ? WHERE team_id = ? AND media_id = ? AND kind = 'diagram' AND version = ?",
    ).bind(...values, cleanTeamId, cleanMediaId, expectedVersion);
  } else {
    if (expectedVersion) return { committed: false, changes: 0 };
    // Replace an exact untrusted row in one statement; never delete it first.
    statement = db.prepare(
      "UPDATE team_media_manifests SET version = ?, r2_key = ?, size = ?, content_type = ?, checksum = ?, uploaded_at = ?, uploaded_by = ? WHERE team_id = ? AND media_id = ? AND kind = 'diagram' AND version IS ? AND r2_key IS ? AND size IS ? AND content_type IS ? AND checksum IS ? AND uploaded_at IS ? AND uploaded_by IS ?",
    ).bind(
      ...values, cleanTeamId, cleanMediaId, existing.version, existing.r2_key, existing.size,
      existing.content_type, existing.checksum, existing.uploaded_at, existing.uploaded_by,
    );
  }
  const result = await statement.run();
  const changes = Number(result?.meta?.changes ?? result?.changes ?? 0);
  return { committed: changes > 0, changes };
}

export async function deleteImageManifest(env, teamId, mediaId, opts = {}) {
  const db = env && env.DB;
  if (!db) throw new Error("Image manifest database is not configured.");
  const expectedVersion = String(opts.expectedVersion || "").trim();
  const result = await db.prepare(
    "DELETE FROM team_media_manifests WHERE team_id = ? AND media_id = ? AND kind = 'diagram' AND version = ?",
  ).bind(
    String(teamId || "").trim(),
    String(mediaId || "").trim(),
    expectedVersion,
  ).run();
  const changes = Number(result?.meta?.changes ?? result?.changes ?? 0);
  return { committed: changes > 0, changes };
}

// Membership is checked against immutable bytes; D1 rechecks the head when
// the pointer commits. Membership alone does not establish media ownership.
export async function readSeasonDiagramTargetRevision(env, teamId, mediaId, expectedRevision) {
  const current = await readCurrentWorkspaceRevision(env, env.CLIPS, teamId);
  const { pointer, metadata, payload } = current;
  const maxBytes = 25 * 1024 * 1024;
  if (!pointer || !metadata || !payload || typeof payload.arrayBuffer !== "function" ||
      !Number.isSafeInteger(metadata.size) || metadata.size <= 0 ||
      metadata.size > maxBytes || payload.size !== metadata.size) {
    throw new Error("The current workspace is unavailable for diagram authorization.");
  }
  const revision = requireWorkspaceRevision(pointer.workspaceRevision, "current workspace revision");
  if (revision !== expectedRevision) return null;
  if (metadata.revision !== revision || metadata.checksum.toLowerCase() !== revision) {
    throw new Error("The current workspace revision is invalid.");
  }
  const bytes = await payload.arrayBuffer();
  if (bytes.byteLength !== metadata.size || await sha256Hex(bytes) !== revision) {
    throw new Error("The current workspace failed its integrity check.");
  }
  let workspace;
  let playbook;
  try {
    workspace = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    playbook = typeof workspace?.playbook === "string" ? JSON.parse(workspace.playbook) : workspace?.playbook;
  } catch (error) {
    throw new Error("The current workspace playbook is invalid.", { cause: error });
  }
  if (!workspace || typeof workspace !== "object" || Array.isArray(workspace) ||
      (workspace.app && workspace.app !== "BCOffense") || !Array.isArray(playbook)) {
    throw new Error("The current workspace playbook is invalid.");
  }
  const owners = playbook.filter((play) => play && typeof play === "object" &&
    !Array.isArray(play) && !play.isSeparator && mediaIdForPlay(play) === mediaId);
  if (owners.length !== 1 || typeof owners[0].mediaId !== "string" ||
      owners[0].mediaId.trim() !== mediaId) {
    throw new Error("The diagram target must identify exactly one current playbook play.");
  }
  return { revision, play: owners[0] };
}

// Callers must independently authorize the team, establish the job's origin
// and expected workspace revision before upload, and verify the R2 bytes.
async function commitSeasonImageManifest(env, teamId, mediaId, operation, manifest, opts) {
  const db = env && env.DB;
  if (!db) throw new Error("Image manifest database is not configured.");
  const cleanTeamId = typeof teamId === "string" ? teamId.trim() : "";
  const cleanMediaId = typeof mediaId === "string" ? mediaId.trim() : "";
  const origin = opts?.origin;
  if (!cleanTeamId || !cleanMediaId || typeof origin?.teamId !== "string" ||
      origin.teamId.trim() !== cleanTeamId || typeof origin.seasonId !== "string" ||
      !origin.seasonId.trim()) {
    throw new Error("A matching team and active-season origin are required.");
  }
  const expectedVersion = opts?.expectedVersion;
  if (expectedVersion !== null &&
      (typeof expectedVersion !== "string" || !expectedVersion.trim())) {
    throw new Error("An explicit expected diagram version or null is required.");
  }
  if (operation === "delete" && expectedVersion === null) {
    throw new Error("Deleting a diagram requires its expected version.");
  }

  let trusted = null;
  if (operation === "put") {
    trusted = toTrustedManifest(cleanTeamId, cleanMediaId, manifest);
    if (!trusted || !Number.isSafeInteger(trusted.size) || trusted.size <= 0 ||
        typeof trusted.uploadedAt !== "string" || !trusted.uploadedAt.trim() ||
        typeof trusted.uploadedBy !== "string" || !trusted.uploadedBy.trim()) {
      throw new Error("A complete canonical diagram manifest with a valid checksum is required.");
    }
  }

  const expectedWorkspaceRevision = requireWorkspaceRevision(opts?.expectedWorkspaceRevision, "expected workspace revision");
  const target = await readSeasonDiagramTargetRevision(env, cleanTeamId, cleanMediaId, expectedWorkspaceRevision);
  if (!target) return { committed: false, writeId: null };
  const workspaceRevision = target.revision;
  const seasonId = origin.seasonId.trim();
  const previousVersion = expectedVersion === null ? null : expectedVersion.trim();
  const writeId = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO team_season_diagram_writes (
      team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version,
      version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? = (
      SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL
    )
    AND ? = (
      SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?
    )
    AND ? IS (
      SELECT version FROM team_media_manifests
      WHERE team_id = ? AND media_id = ? AND kind = 'diagram'
    )
  `).bind(
    cleanTeamId, writeId, seasonId, workspaceRevision, cleanMediaId, operation, previousVersion,
    trusted?.version ?? null, trusted?.r2key ?? null, trusted?.size ?? null,
    trusted?.contentType ?? null, trusted?.checksum ?? null,
    trusted?.uploadedAt ?? null, trusted?.uploadedBy ?? null,
    seasonId, cleanTeamId, workspaceRevision, cleanTeamId, previousVersion, cleanTeamId, cleanMediaId,
  ).run();
  if (!result || result.success === false || !Number.isFinite(result.meta?.changes)) {
    throw new Error("Diagram write did not return a valid database result.");
  }
  const committed = result.meta.changes > 0;
  return { committed, writeId: committed ? writeId : null };
}

export async function writeSeasonImageManifest(env, teamId, mediaId, manifest, opts = {}) {
  return commitSeasonImageManifest(env, teamId, mediaId, "put", manifest, opts);
}

export async function deleteSeasonImageManifest(env, teamId, mediaId, opts = {}) {
  return commitSeasonImageManifest(env, teamId, mediaId, "delete", null, opts);
}

export function publicImageManifest(mediaId, manifest, opts = {}) {
  if (!manifest) return { ok: true, sig: mediaId, published: false, available: false };
  // `published` means that a team-scoped D1 pointer exists. `available` is
  // intentionally separate: a pointer can survive an interrupted R2 restore
  // or an accidental object deletion, and clients must never mistake that for
  // a usable image file. `null` preserves an inconclusive storage check so a
  // transient R2 problem is not mislabeled as a missing binary.
  const available = Object.prototype.hasOwnProperty.call(opts, "available")
    ? opts.available
    : true;
  return {
    ok: true,
    sig: mediaId,
    published: true,
    available,
    version: manifest.version,
    size: Number(manifest.size || 0),
    contentType: manifest.contentType || "image/jpeg",
    checksum: manifest.checksum || "",
    uploadedAt: manifest.uploadedAt || "",
    uploadedBy: manifest.uploadedBy || "",
    legacy: Boolean(opts.legacy),
    idempotent: Boolean(opts.idempotent),
    recovered: Boolean(opts.recovered),
  };
}

// Manifest reads normally avoid fetching image bytes. A small R2 HEAD lets
// those reads distinguish a valid D1 pointer from a dangling one without
// exposing an unavailable diagram as player-ready. `null` means the storage
// check itself was inconclusive; callers should still attempt the authorized
// file read rather than fabricate a missing-file result.
export async function imageManifestAvailability(bucket, manifest) {
  if (!manifest?.r2key || !bucket?.head) return false;
  try {
    return Boolean(await bucket.head(manifest.r2key));
  } catch (_err) {
    return null;
  }
}

export async function resolveImageManifest(env, _bucket, teamId, mediaId) {
  const manifest = await readImageManifest(env, teamId, mediaId);
  if (manifest) return { manifest, legacy: false };
  // Legacy `images/<key>` objects are recovery evidence only. Runtime reads
  // must resolve exclusively through the D1 pointer for this exact media ID;
  // otherwise a stale or ambiguous key can display another play's diagram.
  return { manifest: null, legacy: false };
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", value);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
