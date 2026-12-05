// D1 pointer helpers for team tutorial videos (Cloudflare Stream).
//
// The table mirrors the diagram authority model: a permanent play media ID
// plus the team selects the videos; Stream's immutable UID identifies each
// asset. Rows begin `uploading` when a direct-upload URL is minted and are
// advanced only by the signature-verified Stream webhook.

export const TUTORIAL_VIDEO_STATUSES = ["uploading", "processing", "ready", "error"];
export const MAX_TUTORIAL_LABEL_LENGTH = 120;
export const MAX_MEDIA_ID_LENGTH = 512;

export function cleanTutorialMediaId(value) {
  return String(value == null ? "" : value).trim().slice(0, MAX_MEDIA_ID_LENGTH);
}

export function cleanTutorialLabel(value) {
  return String(value == null ? "" : value).trim().slice(0, MAX_TUTORIAL_LABEL_LENGTH);
}

export function tutorialOrientation(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return "";
  return h > w ? "portrait" : "landscape";
}

export function projectTutorialVideo(row, { staff = false } = {}) {
  if (!row) return null;
  const base = {
    uid: row.stream_uid,
    mediaId: row.media_id,
    label: row.label || "",
    orientation: row.orientation || "",
    durationSeconds: Number(row.duration_seconds) || 0,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    status: row.status,
    createdAt: row.created_at,
    readyAt: row.ready_at || null,
  };
  if (staff) {
    base.createdBy = row.created_by || "";
    base.errorDetail = row.error_detail || "";
    base.updatedAt = row.updated_at;
  }
  return base;
}

function requireDb(env) {
  if (!env?.DB) throw new Error("Tutorial video storage (D1) is not configured.");
  return env.DB;
}

export async function listTutorialVideos(env, teamId, mediaId, { readyOnly = false } = {}) {
  const db = requireDb(env);
  const statement = readyOnly
    ? db.prepare(
        "SELECT * FROM team_tutorial_videos WHERE team_id = ? AND media_id = ? AND status = 'ready' ORDER BY created_at ASC",
      ).bind(teamId, mediaId)
    : db.prepare(
        "SELECT * FROM team_tutorial_videos WHERE team_id = ? AND media_id = ? ORDER BY created_at ASC",
      ).bind(teamId, mediaId);
  const { results } = await statement.all();
  return results || [];
}

export async function listTutorialMediaIds(env, teamId) {
  const db = requireDb(env);
  const { results } = await db
    .prepare("SELECT DISTINCT media_id FROM team_tutorial_videos WHERE team_id = ? AND status = 'ready'")
    .bind(teamId)
    .all();
  return (results || []).map((row) => row.media_id).filter(Boolean).sort();
}

export async function getTutorialVideoRow(env, teamId, uid) {
  const db = requireDb(env);
  return db
    .prepare("SELECT * FROM team_tutorial_videos WHERE team_id = ? AND stream_uid = ?")
    .bind(teamId, uid)
    .first();
}

export async function insertPendingTutorialVideo(env, { teamId, mediaId, uid, label, createdBy }) {
  const db = requireDb(env);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO team_tutorial_videos
         (team_id, media_id, stream_uid, label, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'uploading', ?, ?, ?)`,
    )
    .bind(teamId, mediaId, uid, label, createdBy, now, now)
    .run();
}

// Applies one Stream webhook notification to the matching pointer row. The
// webhook payload is the video object; only the UID selects the row, so an
// unknown UID (another product's video in the same account) is ignored.
export async function applyStreamWebhookToTutorialVideo(env, video) {
  const uid = typeof video?.uid === "string" ? video.uid.trim() : "";
  if (!uid) return { applied: false, reason: "missing-uid" };
  const db = requireDb(env);
  const row = await db
    .prepare("SELECT team_id, stream_uid FROM team_tutorial_videos WHERE stream_uid = ?")
    .bind(uid)
    .first();
  if (!row) return { applied: false, reason: "unknown-uid" };

  const now = new Date().toISOString();
  const state = String(video?.status?.state || "").toLowerCase();
  const ready = video?.readyToStream === true || state === "ready";
  if (ready) {
    const width = Number(video?.input?.width) || 0;
    const height = Number(video?.input?.height) || 0;
    await db
      .prepare(
        `UPDATE team_tutorial_videos
            SET status = 'ready', duration_seconds = ?, width = ?, height = ?,
                orientation = ?, error_detail = '', ready_at = ?, updated_at = ?
          WHERE team_id = ? AND stream_uid = ?`,
      )
      .bind(
        Number(video?.duration) || 0,
        width,
        height,
        tutorialOrientation(width, height),
        now,
        now,
        row.team_id,
        uid,
      )
      .run();
    return { applied: true, status: "ready", teamId: row.team_id };
  }
  if (state === "error") {
    const detail = String(video?.status?.errorReasonText || video?.status?.errorReasonCode || "Stream processing failed.").slice(0, 500);
    await db
      .prepare(
        "UPDATE team_tutorial_videos SET status = 'error', error_detail = ?, updated_at = ? WHERE team_id = ? AND stream_uid = ?",
      )
      .bind(detail, now, row.team_id, uid)
      .run();
    return { applied: true, status: "error", teamId: row.team_id };
  }
  // Intermediate states (queued, inprogress) all surface as `processing`.
  await db
    .prepare(
      "UPDATE team_tutorial_videos SET status = 'processing', updated_at = ? WHERE team_id = ? AND stream_uid = ? AND status != 'ready'",
    )
    .bind(now, row.team_id, uid)
    .run();
  return { applied: true, status: "processing", teamId: row.team_id };
}

export async function deleteTutorialVideoRow(env, teamId, uid) {
  const db = requireDb(env);
  const result = await db
    .prepare("DELETE FROM team_tutorial_videos WHERE team_id = ? AND stream_uid = ?")
    .bind(teamId, uid)
    .run();
  return (result?.meta?.changes || 0) > 0;
}
