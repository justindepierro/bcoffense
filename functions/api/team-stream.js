import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import {
  TEAM_STREAM_POST_ID, TeamStreamError, assertTeamStreamScope, canEditTeamStreamPost, canPublishTeamStream,
  editTeamStreamPost, formatTeamStreamPost, isTeamStreamReference, listTeamStreamPosts, normalizeTeamStreamPost,
  publishTeamStreamPost, readReleasedTeamStreamCatalog, readTeamStreamPin, readTeamStreamPost, readTeamStreamScope,
  resolveTeamStreamShare, searchTeamStreamCatalog, setTeamStreamPin, teamStreamPostHasReferences, teamStreamPresentation,
} from "../_lib/team-stream.js";
import {
  acknowledgeTeamStreamQuestion, canTagTeamStreamThread, createTeamStreamMessage, moderateTeamStreamMessage, readTeamStreamFeedback, readTeamStreamThread,
  setTeamStreamReaction, validateTeamStreamFeedbackScope,
} from "../_lib/team-stream-feedback.js";
import { teamStreamCalendarResponse } from "../_lib/team-stream-events.js";
import { publishTeamStreamNotificationEvents } from "../_lib/team-stream-notification-events.js";
import { readTeamStreamTagDirectory, searchTeamStreamTags } from "../_lib/team-stream-tags.js";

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

function parseSelectedTags(value) {
  if (value === null) return [];
  let tags;
  if (value.length <= 4000) {
    try { tags = JSON.parse(value); } catch (_) { /* Report an invalid selection below. */ }
  }
  if (!Array.isArray(tags) || !tags.length || tags.length > 12 ||
      tags.some((tag) => !tag || !["player", "group"].includes(tag.kind) || !isTeamStreamReference(tag.id))) {
    throw new TeamStreamError("Choose valid roster tags to review.", 422, "stream_invalid_tag");
  }
  return tags;
}

async function loadCards(context, session, scope, posts, knownCatalog = null) {
  const { teamId } = session;
  const withReferences = posts.some(teamStreamPostHasReferences);
  const [catalog, feedback] = await Promise.all([
    knownCatalog || (withReferences ? readReleasedTeamStreamCatalog(context.env, teamId, scope) : EMPTY_CATALOG),
    readTeamStreamFeedback(context.env.DB, session, posts.map(({ id }) => id)),
  ]);
  // A text-only page does not need the release bytes or a release-version
  // check, but its posts must still belong to the active season at response.
  if (!withReferences || knownCatalog) await assertTeamStreamScope(context.env.DB, teamId, scope, withReferences);
  return posts.map((post) => ({ ...formatTeamStreamPost(post, catalog, session), feedback: feedback.get(post.id) }));
}

async function scheduleStreamAlerts(context, teamId, postId) {
  const publish = publishTeamStreamNotificationEvents(context, { teamId, postId });
  if (typeof context.waitUntil === "function") context.waitUntil(publish);
  else await publish;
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

    if (params.get("tags") === "1") {
      if (!canPublish && !canTagTeamStreamThread(session)) {
        throw new TeamStreamError("Staff access is required to tag roster members.", 403, "stream_tag_denied");
      }
      const kind = params.get("kind");
      if (kind !== null && !["player", "group"].includes(kind)) {
        throw new TeamStreamError("Choose player or group tags.", 422, "stream_invalid_tag");
      }
      const selected = parseSelectedTags(params.get("selected"));
      const directory = await readTeamStreamTagDirectory(context.env, teamId, scope);
      await assertTeamStreamScope(db, teamId, scope, false);
      return authJson({ ok: true, seasonId, revision: directory.tagsRevision,
        tags: searchTeamStreamTags(directory, kind, params.get("q"), selected) });
    }

    if (params.get("catalog") === "1") {
      if (!canPublish) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
      const catalog = await readReleasedTeamStreamCatalog(context.env, teamId, scope);
      return authJson({ ok: true, seasonId, releaseRevision, ...searchTeamStreamCatalog(catalog, params.get("q")) });
    }

    const id = params.get("post");
    if (id !== null) {
      if (!TEAM_STREAM_POST_ID.test(id)) return streamPostUnavailable();
      const postId = id.toLowerCase();
      const post = await readTeamStreamPost(db, teamId, seasonId, postId);
      if (!post) return streamPostUnavailable();
      if (params.get("calendar") === "1") {
        if (!post.event) return streamPostUnavailable();
        const calendar = await teamStreamCalendarResponse(post, context.request, params.get("provider"));
        await assertTeamStreamScope(db, teamId, scope, false);
        return calendar;
      }
      if (params.get("edit") === "1") {
        if (!canEditTeamStreamPost(session, post)) {
          throw new TeamStreamError("Only the author can edit this Bulletin Board post.", 403, "stream_edit_denied");
        }
        const [card] = await loadCards(context, session, scope, [post]);
        return authJson({ ok: true, seasonId, releaseRevision, post: card, editTags: JSON.parse(post.tags_json || "[]") });
      }
      if (params.get("presentation") !== "1") {
        const exactId = params.get("message");
        const includeThread = params.get("thread") === "1";
        if (exactId !== null && (!includeThread || !TEAM_STREAM_POST_ID.test(exactId))) return streamPostUnavailable();
        const [[card], thread, pin] = await Promise.all([
          loadCards(context, session, scope, [post]),
          includeThread ? readTeamStreamThread(db, session, postId, parseCursor(params.get("before")), exactId?.toLowerCase()) : null,
          readTeamStreamPin(db, teamId, seasonId),
        ]);
        await assertTeamStreamScope(db, teamId, scope, teamStreamPostHasReferences(post));
        return authJson({ ok: true, seasonId, post: card, canPublish, pinnedPostId: pin.pinnedPost?.id || null,
          pinRevision: pin.pinRevision, ...(thread ? { thread } : {}) });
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

    if (params.has("presentation") || params.has("thread") || params.has("message") || params.has("edit") || params.has("calendar")) {
      return streamPostUnavailable();
    }
    const [result, pin] = await Promise.all([
      listTeamStreamPosts(db, teamId, seasonId, parseCursor(params.get("before"))),
      readTeamStreamPin(db, teamId, seasonId),
    ]);
    const pinnedIndex = pin.pinnedPost ? result.posts.findIndex((post) => post.id === pin.pinnedPost.id) : -1;
    const extraPin = pin.pinnedPost && pinnedIndex === -1;
    const posts = await loadCards(context, session, scope, extraPin ? [...result.posts, pin.pinnedPost] : result.posts);
    const pinnedPost = extraPin ? posts.pop() : posts[pinnedIndex] || null;
    return authJson({ ok: true, seasonId, posts, nextCursor: result.nextCursor, canPublish, pinnedPost, pinRevision: pin.pinRevision });
  } catch (error) {
    return streamError(error);
  }
}

async function mutateFeedback(context, session, body) {
  const { teamId } = session;
  const { DB: db } = context.env;
  const id = typeof body.postId === "string" ? body.postId.toLowerCase() : "";
  if (!TEAM_STREAM_POST_ID.test(id)) return streamPostUnavailable();
  const scope = await readTeamStreamScope(db, teamId);
  validateTeamStreamFeedbackScope(body, scope);
  const post = await readTeamStreamPost(db, teamId, scope.seasonId, id);
  if (!post) return streamPostUnavailable();
  if (body.action === "pin") return authJson({ ok: true, ...await setTeamStreamPin(db, session, scope, id, body) });
  let result = {};
  switch (body.action) {
    case "react":
      await setTeamStreamReaction(db, session, scope, id, body);
      break;
    case "comment":
    case "question":
    case "answer":
    case "reply":
      result = await createTeamStreamMessage(context.env, session, scope, post, body);
      break;
    case "acknowledge":
      result = await acknowledgeTeamStreamQuestion(db, session, scope, id, body);
      break;
    case "moderate":
      result = await moderateTeamStreamMessage(db, session, scope, id, body);
      break;
    default:
      throw new TeamStreamError("Choose a Bulletin Board action.");
  }
  const message = result.message;
  if (body.action !== "acknowledge" && message?.moderationStatus === "approved" &&
      (message.tags.length || message.kind === "answer" || message.kind === "reply" || (message.kind === "question" && message.authorRole === "player"))) {
    await scheduleStreamAlerts(context, teamId, id);
  }
  const feedback = (await readTeamStreamFeedback(db, session, [id])).get(id);
  return authJson({ ok: true, ...result, feedback });
}

export async function onRequestPost(context) {
  try {
    const session = await streamSession(context);
    const { teamId } = session;
    const body = await readBoundedJsonObject(context.request, { maxBytes: 24 * 1024 });
    const publish = body.action === undefined || body.action === "publish";
    const previewShare = body.action === "preview-share";
    const edit = body.action === "edit";
    if ((publish || previewShare || edit) && !canPublishTeamStream(session)) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
    if (body.expectedActor !== (session.d1UserId || session.username) || body.expectedTeamId !== teamId) {
      throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
    }
    if (previewShare) {
      const scope = await readTeamStreamScope(context.env.DB, teamId);
      const catalog = await readReleasedTeamStreamCatalog(context.env, teamId, scope);
      return authJson({ ok: true, ...scope, ...resolveTeamStreamShare(catalog, body) });
    }
    if (!publish && !edit) return await mutateFeedback(context, session, body);
    const input = normalizeTeamStreamPost(body, { edit });
    const scope = await readTeamStreamScope(context.env.DB, teamId);
    const { post, catalog, appliedRevision } = edit ? await editTeamStreamPost(context.env, session, scope, input)
      : await publishTeamStreamPost(context.env, session, teamId, scope, input);
    if (input.notifyTeam || (!edit && input.tags.length)) await scheduleStreamAlerts(context, teamId, post.id);
    const [card] = await loadCards(context, session, scope, [post], catalog);
    return edit ? authJson({ ok: true, post: card, appliedRevision }) : authJson({ ok: true, post: card }, { status: 201 });
  } catch (error) {
    return streamError(error);
  }
}
