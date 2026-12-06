// Role + release authorization shared by diagrams, clips, and tutorials.

import { getSessionFromContext } from "./auth.js";
import { readCurrentPlayerMediaIndex, readCurrentPlayerMediaMembership } from "./player-release-media-index.js";
import { readCanonicalPlayerReleaseWithPointer, releaseAllowsClip, releaseAllowsDiagram, releaseAllowsTutorial } from "./player-release.js";
import { resolveSessionTeamId } from "./team-context.js";

export function isStaffSession(session) {
  return session?.role === "admin" || session?.role === "coach";
}

export async function getMediaIdentity(context) {
  const { env } = context;
  const session = await getSessionFromContext(context);
  if (!session) return { ok: false, status: 401, error: "Authentication required." };
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) {
    return { ok: false, status: 503, error: "Team access is not configured for this account." };
  }

  if (!isStaffSession(session) && session.role !== "player") {
    return { ok: false, status: 403, error: "Media access is not available for this role." };
  }
  return { ok: true, session, teamId };
}

function unavailableMediaAccess() {
  return { ok: false, status: 503, error: "Player media access is temporarily unavailable." };
}

export async function getMediaPrincipal(context) {
  const principal = await getMediaIdentity(context);
  if (!principal.ok || isStaffSession(principal.session)) return principal;
  const { env } = context;
  const { teamId } = principal;

  let release = null;
  try {
    const index = await readCurrentPlayerMediaIndex(env, teamId);
    if (index) {
      release = index.media
        ? { media: index.media }
        : (await readCanonicalPlayerReleaseWithPointer(env, teamId, index.pointer))?.release ?? null;
    }
  } catch (_err) {
    return unavailableMediaAccess();
  }
  return { ...principal, release };
}

export async function authorizeMediaIdentity(env, principal, kind, identifier) {
  if (!principal.ok || isStaffSession(principal.session)) return principal;
  const { teamId } = principal;
  let allowed = false;
  try {
    const membership = await readCurrentPlayerMediaMembership(env, teamId, kind, identifier);
    if (membership?.allowed === null) {
      const legacy = await readCanonicalPlayerReleaseWithPointer(env, teamId, membership.pointer);
      allowed = kind === "diagram"
        ? releaseAllowsDiagram(legacy?.release, identifier)
        : kind === "tutorial"
          ? releaseAllowsTutorial(legacy?.release, identifier)
          : releaseAllowsClip(legacy?.release, identifier);
    } else {
      allowed = membership?.allowed === true;
    }
  } catch (_err) {
    return unavailableMediaAccess();
  }
  // Deliberately use 404 for an unreleased identifier so a player cannot use
  // the endpoint to learn whether another asset exists.
  if (!allowed) return { ok: false, status: 404, error: "Media is not available in your current release." };
  return principal;
}

export async function getMediaAccess(context, kind, identifier) {
  return authorizeMediaIdentity(context.env, await getMediaIdentity(context), kind, identifier);
}

export async function getStaffWriteAccess(context) {
  const { request, env } = context;
  const session = await getSessionFromContext(context);
  if (!isStaffSession(session)) return { ok: false, status: 403, error: "Only coaches may change media." };
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return { ok: false, status: 503, error: "Team access is not configured for this account." };
  const expectedTeam = request.headers.get("X-BC-Expected-Team");
  if (expectedTeam !== null && expectedTeam !== teamId) {
    return { ok: false, status: 409, code: "BC_MEDIA_TEAM_CONTEXT_CHANGED", error: "The team session changed. This media remains on the original device for review." };
  }
  return { ok: true, session, teamId };
}
