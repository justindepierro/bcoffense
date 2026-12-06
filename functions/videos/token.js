// GET /videos/token?uid=<uid> — short-lived signed playback token for one
// tutorial video.
//
// Stream assets are created with requireSignedURLs, so this endpoint is the
// only way a browser can play one. It applies the same gate as diagram bytes:
// staff get any of their team's videos; a player needs the video `ready` and
// its play allowed by the current release (404 otherwise, never 403, so the
// endpoint cannot confirm another asset exists). The RS256 JWT is signed
// locally with WebCrypto — no Stream API call per view.

import { authJson } from "../_lib/auth.js";
import { authorizeMediaIdentity, getMediaIdentity, isStaffSession } from "../_lib/media-access.js";
import {
  StreamApiError,
  StreamConfigError,
  createPlaybackToken,
  playbackUrls,
} from "../_lib/stream.js";
import { getTutorialVideoRow } from "../_lib/tutorial-videos.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const principal = await getMediaIdentity(context);
  if (!principal.ok) return authJson({ ok: false, error: principal.error }, { status: principal.status });

  const url = new URL(request.url);
  const uid = String(url.searchParams.get("uid") || "").trim();
  if (!uid) return authJson({ ok: false, error: "A video UID is required." }, { status: 400 });

  const row = await getTutorialVideoRow(env, principal.teamId, uid);
  const staff = isStaffSession(principal.session);
  if (!row || (!staff && row.status !== "ready")) {
    return authJson({ ok: false, error: "Tutorial video not found." }, { status: 404 });
  }
  const access = await authorizeMediaIdentity(env, principal, "tutorial", row.media_id);
  if (!access.ok) {
    const error = access.status === 404 ? "Tutorial video not found." : access.error;
    return authJson({ ok: false, error }, { status: access.status });
  }

  try {
    const { token, expiresAt } = await createPlaybackToken(env, uid);
    return authJson({
      ok: true,
      uid,
      token,
      expiresAt,
      playback: playbackUrls(env, token),
    });
  } catch (err) {
    if (err instanceof StreamConfigError || err instanceof StreamApiError) {
      console.error("tutorial token failed:", err.message);
      return authJson({ ok: false, error: err.message }, { status: err.status });
    }
    throw err;
  }
}
