import { authJson, getSessionFromContext } from "../_lib/auth.js";
import { RequestBodyError, readBoundedJsonObject } from "../_lib/request-body.js";
import { StreamApiError, StreamConfigError, signedTutorialPlayback } from "../_lib/stream.js";
import { readPlayerEventRsvpCards } from "../_lib/team-event-rsvp.js";
import {
  hasPersonalTeamStreamConversations, readTeamStreamConversationPreference, readTeamStreamConversationPreferences,
  setTeamStreamConversationPreference,
} from "../_lib/team-stream-conversation-preferences.js";
import {
  TEAM_STREAM_POST_ID, TeamStreamError, assertTeamStreamScope, TEAM_STREAM_EVENT_EDIT_ACTIONS, canEditTeamStreamPost, canPublishTeamStream,
  editTeamStreamEvent, editTeamStreamPost, formatTeamStreamPost, isTeamStreamReadRole, isTeamStreamReference, listTeamStreamPosts,
  listWithdrawnTeamStreamPosts,
  normalizeTeamStreamEventEdit, normalizeTeamStreamPost, parseTeamStreamFeedFilter,
  publishTeamStreamPost, readReleasedTeamStreamCatalog, readTeamStreamPin, readTeamStreamPost, readTeamStreamScope,
  resolveTeamStreamShare, searchTeamStreamCatalog, setTeamStreamPin, setTeamStreamVisibility, teamStreamPostHasReferences, teamStreamPresentation,
} from "../_lib/team-stream.js";
import {
  acknowledgeTeamStreamQuestion, canAttachTeamStreamThreadTutorial, canTagTeamStreamThread, createTeamStreamMessage, moderateTeamStreamMessage,
  readApprovedTeamStreamMessageTutorials, readTeamStreamFeedback, readTeamStreamThread, setTeamStreamReaction, validateTeamStreamFeedbackScope,
} from "../_lib/team-stream-feedback.js";
import { teamStreamCalendarResponse } from "../_lib/team-stream-events.js";
import { publishTeamStreamNotificationEvents } from "../_lib/team-stream-notification-events.js";
import { teamStreamReviewPresentation } from "../_lib/team-stream-play-review.js";
import { readTeamStreamPostDuplicate } from "../_lib/team-stream-post-copy.js";
import { readPlayerPlayReviewCards } from "../_lib/team-stream-play-review-progress.js";
import { readTeamStreamPollCards } from "../_lib/team-stream-poll-votes.js";
import { readPlayerPostAcknowledgments } from "../_lib/team-stream-post-acknowledgments.js";
import {
  canScheduleTeamStreamPosts, changeScheduledTeamStreamPost, listScheduledTeamStreamPosts, scheduleTeamStreamPost,
} from "../_lib/team-stream-schedule.js";
import {
  parseTeamStreamSavedCursor, readTeamStreamSavedPostIds, requireTeamStreamSavedPosts, setTeamStreamSavedPost,
} from "../_lib/team-stream-saved-posts.js";
import { searchTeamStream } from "../_lib/team-stream-search.js";
import { readTeamStreamTagDirectory, searchTeamStreamTags } from "../_lib/team-stream-tags.js";
import {
  formatTeamStreamTutorials, isTeamStreamTutorialUid, readReadyTeamStreamTutorials, searchTeamStreamTutorials,
} from "../_lib/team-stream-tutorials.js";

const EMPTY_CATALOG = { plays: new Map(), practices: new Map() };

async function streamSession(context, { checkExpected = false } = {}) {
  const session = await getSessionFromContext(context);
  if (!session) throw new TeamStreamError("Sign in to open Bulletin Board.", 401, "stream_sign_in_required");
  if (!isTeamStreamReadRole(session.role)) throw new TeamStreamError("Bulletin Board access is required.", 403, "stream_access_denied");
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

function parseUpcomingCursor(value) {
  if (value === null) return null;
  const [date, time, id, extra] = value.split("|");
  if (value.length > 60 || extra !== undefined || !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date) ||
      (time !== "" && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) || !TEAM_STREAM_POST_ID.test(id)) {
    throw new TeamStreamError("Invalid Bulletin Board page.", 400);
  }
  return { date, time, id: id.toLowerCase() };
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

function streamCatalogReader(context, teamId, scope, knownCatalog = null) {
  let catalog = knownCatalog;
  return () => catalog ??= readReleasedTeamStreamCatalog(context.env, teamId, scope);
}

async function loadCards(context, session, scope, posts, readCatalog, knownCatalog = null) {
  const { teamId } = session;
  const { DB: db } = context.env;
  const withReferences = posts.some(teamStreamPostHasReferences);
  const tutorials = posts.flatMap((post) => post.tutorials);
  const conversationsAvailable = hasPersonalTeamStreamConversations(session);
  const [catalog, feedback, rows, responses, acknowledgments, reviews, polls, savedPosts, conversations] = await Promise.all([
    withReferences ? readCatalog() : EMPTY_CATALOG,
    readTeamStreamFeedback(db, session, posts.map(({ id }) => id)),
    readReadyTeamStreamTutorials(db, teamId, tutorials),
    readPlayerEventRsvpCards(db, session, posts),
    readPlayerPostAcknowledgments(db, session, posts),
    readPlayerPlayReviewCards(db, session, posts),
    readTeamStreamPollCards(db, session, posts),
    readTeamStreamSavedPostIds(db, session, posts),
    readTeamStreamConversationPreferences(db, session, posts),
  ]);
  // A text-only page does not need the release bytes or a release-version
  // check, but its posts must still belong to the active season at response.
  if (!withReferences || knownCatalog || tutorials.length || posts.some(({ playReview, poll }) => playReview || poll)) {
    await assertTeamStreamScope(db, teamId, scope, withReferences);
  }
  return posts.map((post) => {
    const card = formatTeamStreamPost(post, catalog, session, rows);
    if (reviews.has(post.id)) {
      const completed = new Set(reviews.get(post.id));
      card.playReview.completedPlayIds = card.playReview.items.filter(({ id, available }) => available && completed.has(id)).map(({ id }) => id);
    }
    return { ...card, feedback: feedback.get(post.id),
      ...(conversationsAvailable && post.post_to_bulletin !== 0 && post.withdrawn_at === null
        ? { conversationPreference: conversations.get(post.id) ?? "default" } : {}),
      ...(post.saved_at !== undefined || savedPosts.has(post.id) ? { saved: true } : {}),
      ...(responses.has(post.id) ? { rsvp: responses.get(post.id) } : {}),
      ...(acknowledgments.has(post.id) ? { acknowledged: acknowledgments.get(post.id) } : {}),
      ...(polls.has(post.id) ? { poll: polls.get(post.id) } : {}) };
  });
}

async function loadMessageTutorials(db, teamId, scope, messages, readCatalog) {
  const tutorials = messages.flatMap(({ tutorials }) => tutorials || []);
  if (!tutorials.length) return messages;
  const [catalog, rows] = await Promise.all([readCatalog(), readReadyTeamStreamTutorials(db, teamId, tutorials)]);
  await assertTeamStreamScope(db, teamId, scope, true);
  return messages.map((message) => message.tutorials?.length
    ? { ...message, tutorials: formatTeamStreamTutorials(message.tutorials, catalog, rows) } : message);
}

async function streamTutorialPlayback(context, teamId, scope, post, readCatalog, params) {
  const uid = params.get("tutorial");
  const messageId = params.get("message");
  if (!isTeamStreamTutorialUid(uid) || (messageId !== null && !TEAM_STREAM_POST_ID.test(messageId))) return streamPostUnavailable();
  const { env } = context;
  const { DB: db } = env;
  const attachments = messageId ? await readApprovedTeamStreamMessageTutorials(db, teamId, post.id, messageId.toLowerCase()) : post.tutorials;
  const selected = attachments.find((tutorial) => tutorial.uid === uid);
  if (!selected) return streamPostUnavailable();
  const [catalog, rows] = await Promise.all([readCatalog(), readReadyTeamStreamTutorials(db, teamId, [selected])]);
  if (!catalog.plays.has(selected.playId) || rows.get(uid)?.media_id !== selected.playId) return streamPostUnavailable();
  try {
    const payload = await signedTutorialPlayback(env, uid);
    await assertTeamStreamScope(db, teamId, scope, true);
    return authJson(payload);
  } catch (error) {
    if (!(error instanceof StreamConfigError || error instanceof StreamApiError)) throw error;
    console.error("Bulletin Board tutorial token failed:", error.message);
    throw new TeamStreamError("Tutorial playback is temporarily unavailable. Try again.", error.status, "stream_tutorial_unavailable");
  }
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
    const readCatalog = streamCatalogReader(context, teamId, scope);
    const { seasonId, releaseRevision } = scope;
    const params = new URL(context.request.url).searchParams;

    if (params.has("conversation")) {
      const id = params.get("post");
      if (params.get("conversation") !== "1" || !TEAM_STREAM_POST_ID.test(id)) return streamPostUnavailable();
      const preference = await readTeamStreamConversationPreference(db, session, scope, id.toLowerCase());
      return authJson({ ok: true, ...preference });
    }

    if (params.has("duplicate")) {
      const id = params.get("post");
      if (params.get("duplicate") !== "1" || !TEAM_STREAM_POST_ID.test(id)) return streamPostUnavailable();
      if (!canPublish) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
      const copy = await readTeamStreamPostDuplicate(context.env, session, scope, id.toLowerCase(), readCatalog);
      return copy
        ? authJson({ ok: true, seasonId, releaseRevision, timeZone: scope.timeZone, canSchedule: canScheduleTeamStreamPosts(session), ...copy })
        : streamPostUnavailable();
    }

    if (params.get("search") === "1") {
      const result = await searchTeamStream(db, session, scope, params.get("q"), params.get("before"), readCatalog);
      return authJson({ ok: true, seasonId, ...result });
    }

    if (params.get("scheduled") === "1") {
      const result = await listScheduledTeamStreamPosts(db, session, scope, parseCursor(params.get("after")));
      return authJson({ ok: true, seasonId, timeZone: scope.timeZone, ...result });
    }

    if (params.get("withdrawn") === "1") {
      const result = await listWithdrawnTeamStreamPosts(db, session, scope, parseCursor(params.get("before")));
      return authJson({ ok: true, seasonId, ...result });
    }

    if (params.get("tutorials") === "1") {
      if (!canPublish && !canAttachTeamStreamThreadTutorial(session)) {
        throw new TeamStreamError("Staff access is required to attach tutorial videos.", 403, "stream_tutorial_denied");
      }
      const tutorials = await searchTeamStreamTutorials(db, teamId, await readCatalog(), params.get("q"));
      await assertTeamStreamScope(db, teamId, scope, true);
      return authJson({ ok: true, seasonId, releaseRevision, tutorials });
    }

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
      const catalog = await readCatalog();
      return authJson({ ok: true, seasonId, releaseRevision, timeZone: scope.timeZone, canSchedule: canScheduleTeamStreamPosts(session),
        ...searchTeamStreamCatalog(catalog, params.get("q")) });
    }

    const id = params.get("post");
    if (id !== null) {
      if (!TEAM_STREAM_POST_ID.test(id)) return streamPostUnavailable();
      const postId = id.toLowerCase();
      const calendarDetail = params.get("calendarDetail") === "1";
      const calendarDownload = params.get("calendar") === "1";
      const practicePresentation = params.get("presentation") === "1" && params.has("practice");
      const post = await readTeamStreamPost(db, teamId, seasonId, postId, session,
        { includeCalendar: calendarDetail || calendarDownload || practicePresentation });
      if (!post) return streamPostUnavailable();
      if ((calendarDetail && !post.event) ||
          (post.post_to_bulletin === 0 && (params.has("tutorial") || params.has("thread") || params.has("message")))) {
        return streamPostUnavailable();
      }
      if (params.has("tutorial")) return await streamTutorialPlayback(context, teamId, scope, post, readCatalog, params);
      if (calendarDownload) {
        if (!post.event) return streamPostUnavailable();
        const calendar = await teamStreamCalendarResponse(post, context.request, params.get("provider"));
        await assertTeamStreamScope(db, teamId, scope, false);
        return calendar;
      }
      if (params.get("edit") === "1") {
        if (!canEditTeamStreamPost(session, post)) {
          throw new TeamStreamError("Only the author can edit this Bulletin Board post.", 403, "stream_edit_denied");
        }
        const [card] = await loadCards(context, session, scope, [post], readCatalog);
        return authJson({ ok: true, seasonId, releaseRevision, post: card, editTags: JSON.parse(post.tags_json || "[]") });
      }
      if (calendarDetail && !practicePresentation) {
        const [card] = await loadCards(context, session, scope, [post], readCatalog);
        return authJson({ ok: true, seasonId, post: card, canPublish });
      }
      if (params.get("presentation") !== "1") {
        const exactId = params.get("message");
        const includeThread = params.get("thread") === "1";
        if (exactId !== null && (!includeThread || !TEAM_STREAM_POST_ID.test(exactId))) return streamPostUnavailable();
        const [[card], thread, pin] = await Promise.all([
          loadCards(context, session, scope, [post], readCatalog),
          includeThread ? readTeamStreamThread(db, session, postId, parseCursor(params.get("before")), exactId?.toLowerCase())
            .then(async (result) => ({ ...result, messages: await loadMessageTutorials(db, teamId, scope, result.messages, readCatalog) })) : null,
          readTeamStreamPin(db, teamId, seasonId),
        ]);
        await assertTeamStreamScope(db, teamId, scope, teamStreamPostHasReferences(post));
        return authJson({ ok: true, seasonId, post: card, canPublish, pinnedPostId: pin.pinnedPost?.id || null,
          pinRevision: pin.pinRevision, ...(thread ? { thread } : {}) });
      }

      const playId = params.get("play");
      const practiceId = params.get("practice");
      const review = params.get("review") === "1";
      if ((playId !== null && practiceId !== null) ||
          (review && (practiceId !== null || !post.playReview)) ||
          (playId !== null && !isTeamStreamReference(playId)) ||
          (practiceId !== null && !isTeamStreamReference(practiceId))) return streamPostUnavailable();
      if (!teamStreamPostHasReferences(post)) return streamPostUnavailable();
      const catalog = await readCatalog();
      if (review) {
        const current = await readTeamStreamPost(db, teamId, seasonId, postId, session);
        const presentation = teamStreamReviewPresentation(current?.playReview, catalog, playId);
        await assertTeamStreamScope(db, teamId, scope, true);
        return presentation ? authJson({ ok: true, ...presentation }) : streamPostUnavailable();
      }
      const presentation = teamStreamPresentation(post, catalog, playId, practiceId);
      return presentation ? authJson({ ok: true, ...presentation }) : streamPostUnavailable();
    }

    if (params.has("presentation") || params.has("review") || params.has("thread") || params.has("message") ||
        params.has("edit") || params.has("calendar") || params.has("tutorial")) {
      return streamPostUnavailable();
    }
    const filter = parseTeamStreamFeedFilter(params.get("filter"));
    if (filter === "saved") requireTeamStreamSavedPosts(session);
    const before = params.get("before");
    const cursor = filter === "upcoming" ? parseUpcomingCursor(before)
      : filter === "saved" ? parseTeamStreamSavedCursor(before) : parseCursor(before);
    const [result, pin] = await Promise.all([
      listTeamStreamPosts(db, session, scope, cursor, filter),
      filter === "all" ? readTeamStreamPin(db, teamId, seasonId) : { pinnedPost: null, pinRevision: null },
    ]);
    const pinnedIndex = pin.pinnedPost ? result.posts.findIndex((post) => post.id === pin.pinnedPost.id) : -1;
    const extraPin = pin.pinnedPost && pinnedIndex === -1;
    const posts = await loadCards(context, session, scope, extraPin ? [...result.posts, pin.pinnedPost] : result.posts, readCatalog);
    const pinnedPost = extraPin ? posts.pop() : posts[pinnedIndex] || null;
    return authJson({ ok: true, seasonId, posts, nextCursor: result.nextCursor, canPublish, canSchedule: canScheduleTeamStreamPosts(session), pinnedPost,
      pinRevision: pin.pinRevision, feedVisibilityRevision: result.feedVisibilityRevision });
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
  if (body.action === "conversation-preference") {
    const preference = await setTeamStreamConversationPreference(db, session, scope, id, body.preference);
    return authJson({ ok: true, ...preference });
  }
  if (body.action === "save-post") {
    const saved = await setTeamStreamSavedPost(db, session, scope, id, body.saved);
    return authJson({ ok: true, seasonId: scope.seasonId, ...saved });
  }
  if (body.action === "withdraw" || body.action === "restore") {
    const visibility = await setTeamStreamVisibility(db, session, scope, id, body);
    const { pinRevision } = await readTeamStreamPin(db, teamId, scope.seasonId);
    return authJson({ ok: true, seasonId: scope.seasonId, pinRevision, ...visibility });
  }
  const post = await readTeamStreamPost(db, teamId, scope.seasonId, id, session);
  if (!post) return streamPostUnavailable();
  if (body.action === "pin") {
    if (post.audience_json && canPublishTeamStream(session)) {
      throw new TeamStreamError("Only whole-team posts can be pinned to the Board.", 422, "stream_invalid_audience");
    }
    return authJson({ ok: true, ...await setTeamStreamPin(db, session, scope, id, body) });
  }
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
  const { tutorialCatalog, ...response } = result;
  const { message } = response;
  if (body.action !== "acknowledge" && message?.moderationStatus === "approved") {
    await scheduleStreamAlerts(context, teamId, id);
  }
  const feedback = (await readTeamStreamFeedback(db, session, [id])).get(id);
  if (message?.tutorials?.length) {
    const readCatalog = streamCatalogReader(context, teamId, scope, tutorialCatalog);
    [response.message] = await loadMessageTutorials(db, teamId, scope, [message], readCatalog);
  }
  return authJson({ ok: true, ...response, feedback });
}

export async function onRequestPost(context) {
  try {
    const session = await streamSession(context);
    const { teamId } = session;
    const body = await readBoundedJsonObject(context.request, { maxBytes: 24 * 1024 });
    const publish = body.action === undefined || body.action === "publish";
    const schedule = body.action === "schedule";
    const changeSchedule = body.action === "reschedule" || body.action === "cancel-scheduled";
    const previewShare = body.action === "preview-share";
    const edit = body.action === "edit";
    const eventEdit = TEAM_STREAM_EVENT_EDIT_ACTIONS.has(body.action);
    if ((publish || schedule || changeSchedule || previewShare || edit || eventEdit) && !canPublishTeamStream(session)) {
      throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
    }
    if (body.expectedActor !== (session.d1UserId || session.username) || body.expectedTeamId !== teamId) {
      throw new TeamStreamError("Your team or account changed. Reopen Bulletin Board and try again.", 409, "stream_account_changed");
    }
    if (schedule || changeSchedule) {
      const scope = await readTeamStreamScope(context.env.DB, teamId);
      if (schedule) {
        const item = await scheduleTeamStreamPost(context.env, session, scope, normalizeTeamStreamPost(body), body);
        return authJson({ ok: true, seasonId: scope.seasonId, item }, { status: 201 });
      }
      validateTeamStreamFeedbackScope(body, scope);
      const result = await changeScheduledTeamStreamPost(context.env.DB, session, scope, body);
      return authJson({ ok: true, seasonId: scope.seasonId, ...result });
    }
    if (previewShare) {
      const scope = await readTeamStreamScope(context.env.DB, teamId);
      const catalog = await readReleasedTeamStreamCatalog(context.env, teamId, scope);
      return authJson({ ok: true, ...scope, ...resolveTeamStreamShare(catalog, body) });
    }
    if (!publish && !edit && !eventEdit) return await mutateFeedback(context, session, body);
    const input = eventEdit ? normalizeTeamStreamEventEdit(body) : normalizeTeamStreamPost(body, { edit });
    const scope = await readTeamStreamScope(context.env.DB, teamId);
    const revise = eventEdit ? editTeamStreamEvent : editTeamStreamPost;
    const { post, catalog, appliedRevision } = await (publish
      ? publishTeamStreamPost(context.env, session, teamId, scope, input)
      : revise(context.env, session, scope, input));
    if (input.action === "event-remove" && post.withdrawn_at !== null) {
      return authJson({ ok: true, postId: post.id, removed: true, appliedRevision });
    }
    if (post.post_to_bulletin !== 0 && input.action !== "event-remove" && (eventEdit || input.notifyTeam || (publish && input.tags.length))) {
      await scheduleStreamAlerts(context, teamId, post.id);
    }
    const [card] = await loadCards(context, session, scope, [post], streamCatalogReader(context, teamId, scope, catalog), catalog);
    return publish ? authJson({ ok: true, post: card }, { status: 201 }) : authJson({ ok: true, post: card, appliedRevision });
  } catch (error) {
    return streamError(error);
  }
}
