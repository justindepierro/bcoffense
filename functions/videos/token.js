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
import { getMediaPrincipal, isStaffSession } from "../_lib/media-access.js";
import { releaseAllowsTutorial } from "../_lib/player-release.js";
import {
  StreamApiError,
  StreamConfigError,
  createPlaybackToken,
  playbackUrls,
} from "../_lib/stream.js";
import { getTutorialVideoRow } from "../_lib/tutorial-videos.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const principal = await getMediaPrincipal(request, env);
  if (!principal.ok) return authJson({ ok: false, error: principal.error }, { status: principal.status });

  const url = new URL(request.url);
  const uid = String(url.searchParams.get("uid") || "").trim();
  if (!uid) return authJson({ ok: false, error: "A video UID is required." }, { status: 400 });

  const row = await getTutorialVideoRow(env, principal.teamId, uid);
  const staff = isStaffSession(principal.session);
  if (!row || (!staff && (row.status !== "ready" || !releaseAllowsTutorial(principal.release, row.media_id)))) {
    return authJson({ ok: false, error: "Tutorial video not found." }, { status: 404 });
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
