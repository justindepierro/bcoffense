// /videos/manifest — tutorial video pointers for one play.
//
//   GET    /videos/manifest?mediaId=<id>  → list tutorials for a play
//   GET    /videos/manifest               → index of media IDs with ready tutorials
//   DELETE /videos/manifest?uid=<uid>     → delete one tutorial (admin/coach)
//
// Players see only `ready` videos for plays allowed by the current release
// (404 for anything else, so the endpoint cannot be used to probe existence).
// Staff see every status so upload progress and errors are visible.

import { authJson } from "../_lib/auth.js";
import { getMediaAccess, getMediaPrincipal, getStaffWriteAccess, isStaffSession } from "../_lib/media-access.js";
import { releaseAllowsTutorial } from "../_lib/player-release.js";
import { StreamApiError, StreamConfigError, deleteStreamVideo } from "../_lib/stream.js";
import {
  cleanTutorialMediaId,
  deleteTutorialVideoRow,
  getTutorialVideoRow,
  listTutorialMediaIds,
  listTutorialVideos,
  projectTutorialVideo,
} from "../_lib/tutorial-videos.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const mediaId = cleanTutorialMediaId(url.searchParams.get("mediaId"));

  if (!mediaId) {
    // Index mode: which plays have at least one ready tutorial. Used for
    // playbook badges, mirroring /clips/sigs.
    const principal = await getMediaPrincipal(request, env);
    if (!principal.ok) return authJson({ ok: false, error: principal.error }, { status: principal.status });
    let mediaIds = await listTutorialMediaIds(env, principal.teamId);
    if (!isStaffSession(principal.session)) {
      mediaIds = mediaIds.filter((id) => releaseAllowsTutorial(principal.release, id));
    }
    return authJson({ ok: true, mediaIds });
  }

  const access = await getMediaAccess(request, env, "tutorial", mediaId);
  if (!access.ok) return authJson({ ok: false, error: access.error }, { status: access.status });

  const staff = isStaffSession(access.session);
  const rows = await listTutorialVideos(env, access.teamId, mediaId, { readyOnly: !staff });
  return authJson({
    ok: true,
    mediaId,
    videos: rows.map((row) => projectTutorialVideo(row, { staff })),
  });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const access = await getStaffWriteAccess(request, env);
  if (!access.ok) {
    return authJson({ ok: false, error: access.error, code: access.code }, { status: access.status });
  }

  const url = new URL(request.url);
  const uid = String(url.searchParams.get("uid") || "").trim();
  if (!uid) return authJson({ ok: false, error: "A video UID is required." }, { status: 400 });

  const row = await getTutorialVideoRow(env, access.teamId, uid);
  if (!row) return authJson({ ok: false, error: "Tutorial video not found." }, { status: 404 });

  // Delete the Stream asset first: if that fails the pointer stays, keeping
  // the billing-relevant asset visible rather than orphaned.
  try {
    await deleteStreamVideo(env, uid);
  } catch (err) {
    if (err instanceof StreamConfigError || err instanceof StreamApiError) {
      console.error("tutorial delete failed:", err.message);
      return authJson({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
  await deleteTutorialVideoRow(env, access.teamId, uid);

  const rows = await listTutorialVideos(env, access.teamId, row.media_id);
  return authJson({
    ok: true,
    mediaId: row.media_id,
    videos: rows.map((r) => projectTutorialVideo(r, { staff: true })),
  });
}
