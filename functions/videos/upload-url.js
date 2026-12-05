// POST /videos/upload-url — mint a one-time Cloudflare Stream direct-upload
// URL for a play tutorial video (admin/coach only).
//
// The browser uploads the file straight to Stream; bytes never pass through
// Pages Functions. A pending D1 pointer row is created here and advanced by
// the signature-verified /videos/webhook when Stream finishes processing.

import { authJson } from "../_lib/auth.js";
import { getStaffWriteAccess } from "../_lib/media-access.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { StreamApiError, StreamConfigError, createDirectUpload } from "../_lib/stream.js";
import {
  cleanTutorialLabel,
  cleanTutorialMediaId,
  insertPendingTutorialVideo,
} from "../_lib/tutorial-videos.js";

const MAX_BODY_BYTES = 4 * 1024;
const DEFAULT_MAX_DURATION_SECONDS = 30 * 60;
const MAX_MAX_DURATION_SECONDS = 60 * 60;

export async function onRequestPost(context) {
  const { request, env } = context;
  const access = await getStaffWriteAccess(request, env);
  if (!access.ok) {
    return authJson({ ok: false, error: access.error, code: access.code }, { status: access.status });
  }

  let body;
  try {
    body = await readBoundedJsonObject(request, { maxBytes: MAX_BODY_BYTES });
  } catch (err) {
    if (err instanceof RequestBodyError) return authJson({ ok: false, error: err.message }, { status: err.status });
    throw err;
  }

  const mediaId = cleanTutorialMediaId(body.mediaId);
  if (!mediaId) return authJson({ ok: false, error: "A play media ID is required." }, { status: 400 });
  const label = cleanTutorialLabel(body.label);

  const requested = Number(body.maxDurationSeconds);
  const maxDurationSeconds = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.max(Math.floor(requested), 10), MAX_MAX_DURATION_SECONDS)
    : DEFAULT_MAX_DURATION_SECONDS;

  try {
    const { uid, uploadURL } = await createDirectUpload(env, {
      maxDurationSeconds,
      creator: access.teamId,
      meta: { name: label || mediaId, teamId: access.teamId, mediaId },
    });
    await insertPendingTutorialVideo(env, {
      teamId: access.teamId,
      mediaId,
      uid,
      label,
      createdBy: access.session?.username || "",
    });
    return authJson({ ok: true, uid, uploadURL, maxDurationSeconds });
  } catch (err) {
    if (err instanceof StreamConfigError || err instanceof StreamApiError) {
      console.error("tutorial upload-url failed:", err.message);
      return authJson({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
}
