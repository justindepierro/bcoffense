import { authJson, getSessionFromContext, withSecurityHeaders } from "../_lib/auth.js";
import { detectImageContentType, normalizeImageContentType, sha256Hex } from "../_lib/image-media.js";
import { readBoundedBodyBytes, RequestBodyError } from "../_lib/request-body.js";
import {
  TEAM_STREAM_POST_ID, TEAM_STREAM_PUBLISHER_FENCE, TeamStreamError, assertTeamStreamScope, canPublishTeamStream,
  isTeamStreamReadRole, readTeamStreamScope, teamStreamPublisherFenceBinds,
} from "../_lib/team-stream.js";
import {
  readTeamStreamPostAttachment, teamStreamAttachmentAuthorKey, teamStreamAttachmentKey,
} from "../_lib/team-stream-attachment-storage.js";

const MIB = 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * MIB;
const MAX_PDF_BYTES = 10 * MIB;
const MAX_TEAM_BYTES = 2048 * MIB;
const MAX_TEAM_FILES = 5000;
const MAX_DAILY_BYTES = 128 * MIB;
const MAX_DAILY_FILES = 48;
const PDF_TYPE = "application/pdf";
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", [PDF_TYPE]: "pdf" };
const UPLOAD_FENCE = `? IS (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
  AND ${TEAM_STREAM_PUBLISHER_FENCE}`;

async function attachmentSession(context) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to open Bulletin Board.", 401, "stream_sign_in_required");
  if (!isTeamStreamReadRole(session.role)) throw new TeamStreamError("Bulletin Board access is required.", 403, "stream_access_denied");
  if (!context.env.DB || !context.env.CLIPS || !session.teamId) throw new TeamStreamError("Attachment storage is unavailable.", 503, "stream_unavailable");
  return session;
}

function errorResponse(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team stream attachment] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Attachment storage is temporarily unavailable. Try again." }, { status: 503 });
}

function notFound() {
  return authJson({ ok: false, code: "attachment_unavailable", error: "This attachment is unavailable." }, { status: 404 });
}

function publishDenied() {
  return new TeamStreamError("Bulletin Board publishing access is required to upload attachments.", 403, "stream_publish_denied");
}

function uploadChanged() {
  return new TeamStreamError("This upload ID belongs to another file. Add the file again to retry.", 409, "attachment_upload_conflict");
}

function unsupportedAttachment() {
  return new TeamStreamError("Choose a JPEG, PNG, WebP, or PDF file.", 415, "attachment_unsupported_type");
}

function attachmentTooLarge() {
  return new TeamStreamError("Images can be up to 5 MB and PDFs up to 10 MB.", 413, "attachment_too_large");
}

function safeAttachmentName(value, type) {
  const extension = EXTENSIONS[type];
  const leaf = value.split(/[\\/]/).pop().normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}<>:"|?*]/gu, "").trim();
  const stem = leaf.replace(/\.[^.]{1,12}$/, "").replace(/^[.\s]+|[.\s]+$/gu, "");
  return `${Array.from(stem).slice(0, 120).join("") || "Attachment"}.${extension}`;
}

function dispositionFor(name, download) {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${download ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

async function readUpload(request, fileId, filename) {
  const rawType = String(request.headers.get("Content-Type") || "").split(";", 1)[0].trim().toLowerCase();
  const declaredType = rawType === PDF_TYPE ? PDF_TYPE : normalizeImageContentType(rawType);
  if (!declaredType && rawType && rawType !== "application/octet-stream") throw unsupportedAttachment();
  const maxBytes = declaredType && declaredType !== PDF_TYPE ? MAX_IMAGE_BYTES : MAX_PDF_BYTES;
  let bytes;
  try {
    bytes = await readBoundedBodyBytes(request, { maxBytes });
  } catch (error) {
    if (error instanceof RequestBodyError && error.status === 413) throw attachmentTooLarge();
    throw error;
  }
  const imageType = detectImageContentType(bytes);
  const pdfHeader = new TextDecoder().decode(bytes.subarray(0, 9));
  const type = imageType || (/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]$/.test(pdfHeader) ? PDF_TYPE : "");
  if (!type || (declaredType && declaredType !== type)) throw unsupportedAttachment();
  if (type !== PDF_TYPE && bytes.byteLength > MAX_IMAGE_BYTES) throw attachmentTooLarge();
  return { bytes, checksum: await sha256Hex(bytes),
    card: { id: fileId, name: safeAttachmentName(filename, type), type, size: bytes.byteLength } };
}

async function requireUploadScope(db, session, scope) {
  await assertTeamStreamScope(db, session.teamId, scope, false);
  const row = await db.prepare(`SELECT ${TEAM_STREAM_PUBLISHER_FENCE} AS allowed`)
    .bind(...teamStreamPublisherFenceBinds(session)).first();
  if (!row?.allowed) throw publishDenied();
}

async function reserveUpload(db, session, scope, { card, checksum }) {
  const teamId = session.teamId;
  const owner = teamStreamAttachmentAuthorKey(session);
  const now = Math.floor(Date.now() / 1000);
  const reserve = db.prepare(`INSERT INTO team_stream_attachments
    (team_id, id, season_id, author_key, name, content_type, byte_size, checksum, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM team_stream_attachments WHERE team_id = ? AND id = ?)
      AND ${UPLOAD_FENCE}
      AND (SELECT count(*) < ? AND COALESCE(sum(byte_size), 0) + ? <= ?
        FROM team_stream_attachments WHERE team_id = ?)
      AND (SELECT count(*) < ? AND COALESCE(sum(byte_size), 0) + ? <= ?
        FROM team_stream_attachments WHERE team_id = ? AND author_key = ? AND created_at > ?)
    ON CONFLICT(team_id, id) DO NOTHING`).bind(teamId, card.id, scope.seasonId, owner, card.name, card.type, card.size, checksum,
      now, teamId, card.id, scope.seasonId, teamId, ...teamStreamPublisherFenceBinds(session),
      MAX_TEAM_FILES, card.size, MAX_TEAM_BYTES, teamId,
      MAX_DAILY_FILES, card.size, MAX_DAILY_BYTES, teamId, owner, now - 86400);
  const read = db.prepare(`SELECT season_id, author_key, name, content_type, byte_size, checksum
    FROM team_stream_attachments WHERE team_id = ? AND id = ?`).bind(teamId, card.id);
  const [, result] = await db.batch([reserve, read]);
  await requireUploadScope(db, session, scope);
  const record = result.results?.[0];
  if (!record) throw new TeamStreamError("Bulletin Board attachment storage or the daily upload allowance is full.", 429, "attachment_upload_limit");
  if (record.season_id !== scope.seasonId || record.author_key !== owner || record.name !== card.name ||
      record.content_type !== card.type || record.byte_size !== card.size || record.checksum !== checksum) {
    throw uploadChanged();
  }
}

function objectMatches(object, size, checksum) {
  return object?.size === size && object.customMetadata?.sha256 === checksum;
}

async function publishUpload(env, session, scope, { bytes, card, checksum }) {
  const key = teamStreamAttachmentKey(session.teamId, card.id);
  const object = await env.CLIPS.put(key, bytes, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    sha256: checksum,
    customMetadata: { sha256: checksum },
    httpMetadata: { contentType: card.type },
  }) ?? await env.CLIPS.head(key);
  if (!objectMatches(object, card.size, checksum)) throw uploadChanged();
  const row = await env.DB.prepare(`UPDATE team_stream_attachments SET ready_at = COALESCE(ready_at, ?)
    WHERE team_id = ? AND id = ? AND ${UPLOAD_FENCE} RETURNING ready_at`)
    .bind(Math.floor(Date.now() / 1000), session.teamId, card.id, scope.seasonId,
      session.teamId, ...teamStreamPublisherFenceBinds(session)).first();
  if (!row) {
    await requireUploadScope(env.DB, session, scope);
    throw new TeamStreamError("Attachment storage is temporarily unavailable. Try again.", 503, "stream_unavailable");
  }
}

export async function onRequestPut(context) {
  try {
    const session = await attachmentSession(context);
    if (!canPublishTeamStream(session)) throw publishDenied();
    const { request, env } = context;
    if (request.headers.get("X-BC-Expected-Actor") !== (session.d1UserId || session.username) ||
        request.headers.get("X-BC-Expected-Team") !== session.teamId) {
      throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
    }
    const params = new URL(request.url).searchParams;
    const fileId = params.get("file");
    const filename = params.get("name");
    if (!fileId || !TEAM_STREAM_POST_ID.test(fileId) || !filename?.trim() || filename.length > 512 || !params.has("season")) {
      throw new TeamStreamError("Invalid attachment upload.", 400, "attachment_invalid_upload");
    }
    const scope = await readTeamStreamScope(env.DB, session.teamId);
    if (scope.seasonId !== (params.get("season") || null)) {
      throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
    }
    const upload = await readUpload(request, fileId.toLowerCase(), filename);
    await reserveUpload(env.DB, session, scope, upload);
    await publishUpload(env, session, scope, upload);
    return authJson({ ok: true, attachment: upload.card });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function onRequestGet(context) {
  try {
    const session = await attachmentSession(context);
    const { request, env } = context;
    const params = new URL(request.url).searchParams;
    const postId = params.get("post");
    const fileId = params.get("file");
    if (!postId || !TEAM_STREAM_POST_ID.test(postId) || !fileId || !TEAM_STREAM_POST_ID.test(fileId)) return notFound();
    const attachment = await readTeamStreamPostAttachment(env.DB, session, postId.toLowerCase(), fileId.toLowerCase());
    if (!attachment) return notFound();
    const object = await env.CLIPS.get(teamStreamAttachmentKey(session.teamId, attachment.id));
    if (!objectMatches(object, attachment.size, attachment.checksum)) {
      await object?.body?.cancel();
      return notFound();
    }
    return withSecurityHeaders(new Response(object.body, {
      headers: {
        "Content-Type": attachment.type,
        "Content-Length": String(attachment.size),
        "Content-Disposition": dispositionFor(attachment.name, attachment.type === PDF_TYPE || params.get("download") === "1"),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    }));
  } catch (error) {
    return errorResponse(error);
  }
}
