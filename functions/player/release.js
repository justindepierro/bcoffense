// GET /player/release — small, sanitized player-only data plane.

import { authJson, getSessionFromRequest, withSecurityHeaders } from "../_lib/auth.js";
import {
  PLAYER_RELEASE_SCHEMA,
  readCanonicalPlayerReleaseWithPointer,
} from "../_lib/player-release.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";
import { readCurrentPlayerReleasePointer } from "../_lib/workspace-revisions.js";

function playerReleaseHeaders(committedRevision) {
  return {
    "Cache-Control": "private, no-store",
    "Vary": "Cookie",
    "ETag": `"${committedRevision}"`,
    "X-BC-Player-Release": PLAYER_RELEASE_SCHEMA,
  };
}

export async function onRequestGet(context) {
  const session = await getSessionFromRequest(context.request, context.env);
  if (!session || session.role !== "player") {
    return authJson({ ok: false, error: "Player access is required." }, { status: 403 });
  }
  const teamId = await resolveSessionTeamId(session, context.env);
  if (!teamId) {
    return authJson({ ok: false, error: "Your team access is not configured yet." }, { status: 503 });
  }

  try {
    // Most player refreshes are unchanged. Check the compact committed pointer
    // before opening the immutable R2 release object, then return a tiny 304
    // for an ETag match. This keeps a phone's frequent wake checks quick and
    // avoids downloading and hashing the entire release merely to say current.
    const pointer = await readCurrentPlayerReleasePointer(context.env, teamId);
    if (!pointer?.playerReleaseRevision) {
      return authJson({ ok: false, error: "No player release is available yet." }, { status: 404 });
    }
    const headers = playerReleaseHeaders(pointer.playerReleaseRevision);
    if (context.request.headers.get("If-None-Match") === headers.ETag) {
      return withSecurityHeaders(new Response(null, {
        status: 304,
        headers,
      }));
    }

    const snapshot = await readCanonicalPlayerReleaseWithPointer(context.env, teamId, pointer);
    if (!snapshot) {
      return authJson({ ok: false, error: "No player release is available yet." }, { status: 404 });
    }
    return authJson({ ok: true, release: snapshot.release }, { headers });
  } catch (_err) {
    return authJson({ ok: false, error: "Player release could not be loaded." }, { status: 502 });
  }
}
