import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import {
  TEAM_STREAM_POST_ID, TeamStreamError, assertTeamStreamScope, canPublishTeamStream,
  formatTeamStreamPost, isTeamStreamReference, listTeamStreamPosts, normalizeTeamStreamPost,
  publishTeamStreamPost, readReleasedTeamStreamCatalog, readTeamStreamPost, readTeamStreamScope,
  searchTeamStreamCatalog, teamStreamPostHasReferences, teamStreamPresentation,
} from "../_lib/team-stream.js";

const READ_ROLES = new Set(["player", "admin", "coach", "assistant", "assistant_coach"]);
const EMPTY_CATALOG = { plays: new Map(), practices: new Map() };

async function streamSession(context, { checkExpected = false } = {}) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to open Bulletin Board.", 401, "stream_sign_in_required");
  if (!READ_ROLES.has(session.role)) throw new TeamStreamError("Bulletin Board access is required.", 403, "stream_access_denied");
  if (!context.env.DB || !session.teamId) throw new TeamStreamError("Team access is unavailable.", 503, "stream_unavailable");
  if (checkExpected) {
    const expectedActor = context.request.headers.get("X-BC-Expected-Actor");
    const expectedTeam = context.request.headers.get("X-BC-Expected-Team");
    if ((expectedActor !== null || expectedTeam !== null) &&
        (expectedActor !== (session.d1UserId || session.username) || expectedTeam !== session.teamId)) {
      throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
    }
  }
  return session;
}

function streamError(error) {
  if (error instanceof TeamStreamError || error instanceof RequestBodyError) {
    return authJson({ ok: false, code: error.code, error: error.message }, { status: error.status });
  }
  console.error("[team stream] request failed", error);
  return authJson({ ok: false, code: "stream_unavailable", error: "Bulletin Board is temporarily unavailable. Try again." }, { status: 503 });
}

function streamPostUnavailable() {
  return authJson({ ok: false, code: "stream_post_unavailable", error: "This Bulletin Board post or its link is unavailable." }, { status: 404 });
}

function parseCursor(value) {
  if (value === null) return null;
  const parts = value.split(":");
  if (parts.length !== 2 || !/^\d{1,12}$/.test(parts[0]) || !TEAM_STREAM_POST_ID.test(parts[1])) {
    throw new TeamStreamError("Invalid Bulletin Board page.", 400);
  }
  return { createdAt: Number(parts[0]), id: parts[1].toLowerCase() };
}

async function loadCards(context, teamId, scope, posts) {
  const withReferences = posts.some(teamStreamPostHasReferences);
  const catalog = withReferences
    ? await readReleasedTeamStreamCatalog(context.env, teamId, scope)
    : EMPTY_CATALOG;
  // A text-only page does not need the release bytes or a release-version
  // check, but its posts must still belong to the active season at response.
  if (!withReferences) await assertTeamStreamScope(context.env.DB, teamId, scope, false);
  return posts.map((post) => formatTeamStreamPost(post, catalog));
}

export async function onRequestGet(context) {
  try {
    const session = await streamSession(context, { checkExpected: true });
    const { teamId } = session;
    const { DB: db } = context.env;
    const canPublish = canPublishTeamStream(session);
    const scope = await readTeamStreamScope(db, teamId);
    const { seasonId, releaseRevision } = scope;
    const params = new URL(context.request.url).searchParams;

    if (params.get("catalog") === "1") {
      if (!canPublish) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
      const catalog = await readReleasedTeamStreamCatalog(context.env, teamId, scope);
      return authJson({ ok: true, seasonId, releaseRevision, ...searchTeamStreamCatalog(catalog, params.get("q")) });
    }

    const id = params.get("post");
    if (id !== null) {
      if (!TEAM_STREAM_POST_ID.test(id)) return streamPostUnavailable();
      const post = await readTeamStreamPost(db, teamId, seasonId, id.toLowerCase());
      if (!post) return streamPostUnavailable();
      if (params.get("presentation") !== "1") {
        const [card] = await loadCards(context, teamId, scope, [post]);
        return authJson({ ok: true, seasonId, post: card, canPublish });
      }

      const playId = params.get("play");
      const practiceId = params.get("practice");
      if ((playId !== null && practiceId !== null) ||
          (playId !== null && !isTeamStreamReference(playId)) ||
          (practiceId !== null && !isTeamStreamReference(practiceId))) return streamPostUnavailable();
      if (!teamStreamPostHasReferences(post)) return streamPostUnavailable();
      const catalog = await readReleasedTeamStreamCatalog(context.env, teamId, scope);
      const presentation = teamStreamPresentation(post, catalog, playId, practiceId);
      return presentation ? authJson({ ok: true, ...presentation }) : streamPostUnavailable();
    }

    if (params.has("presentation")) return streamPostUnavailable();
    const result = await listTeamStreamPosts(db, teamId, seasonId, parseCursor(params.get("before")));
    const posts = await loadCards(context, teamId, scope, result.posts);
    return authJson({ ok: true, seasonId, posts, nextCursor: result.nextCursor, canPublish });
  } catch (error) {
    return streamError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await streamSession(context);
    if (!canPublishTeamStream(session)) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
    const { teamId } = session;
    const body = await readBoundedJsonObject(context.request, { maxBytes: 24 * 1024 });
    if (body.expectedActor !== (session.d1UserId || session.username) || body.expectedTeamId !== teamId) {
      throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
    }
    const input = normalizeTeamStreamPost(body);
    const scope = await readTeamStreamScope(context.env.DB, teamId);
    const { post, catalog } = await publishTeamStreamPost(context.env, session, teamId, scope, input);
    if (catalog) {
      await assertTeamStreamScope(context.env.DB, teamId, scope, true);
      return authJson({ ok: true, post: formatTeamStreamPost(post, catalog) }, { status: 201 });
    }
    const [card] = await loadCards(context, teamId, scope, [post]);
    return authJson({ ok: true, post: card }, { status: 201 });
  } catch (error) {
    return streamError(error);
  }
}
