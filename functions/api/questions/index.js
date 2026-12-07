/**
 * GET /api/questions — list player questions and comments for the staff inbox
 * PATCH /api/questions — mark an approved player comment reviewed for the team
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { ensureNotificationUser } from "../../_lib/d1-notifications.js";
import { getTeamId } from "../../_lib/d1-threads.js";
import { visibleQuestionStateSql } from "../../_lib/discussion-question-state.js";
import { RequestBodyError, readBoundedJsonObject } from "../../_lib/request-body.js";
import { canAccessCoachInbox, canRespondInCoachInbox } from "../../_lib/staff-access.js";
import { TEAM_STREAM_QUESTION_SOURCE, TEAM_STREAM_QUESTION_STATE } from "../../_lib/team-stream-questions.js";

const QUESTION_STATE_SQL = visibleQuestionStateSql("p");
const OPEN_QUESTION = `p.post_type = 'question' AND (${QUESTION_STATE_SQL}) IN ('open', 'reopened')`;
const ANSWERED_QUESTION = `p.post_type = 'question' AND (${QUESTION_STATE_SQL}) = 'answered'`;
const UNREVIEWED_COMMENT = "p.post_type = 'comment' AND review.post_id IS NULL";
const SAME_QUESTION_COUNT = "(SELECT COUNT(*) FROM reactions r WHERE r.post_id = p.id AND r.reaction_key = 'same_question')";
const PLAYER_INBOX_SOURCE = `
  FROM discussion_posts p
  JOIN play_threads t ON t.id = p.thread_id
  JOIN users u ON u.id = p.author_id
  LEFT JOIN discussion_comment_reviews review ON review.post_id = p.id
  WHERE t.team_id = ? AND u.team_id = t.team_id
    AND u.role = 'player' AND u.status = 'active'
    AND p.deleted_at IS NULL AND p.moderation_status = 'approved'
`;
const LATEST_STAFF_REPLY = `(SELECT json_object('id', reply.id, 'body', reply.body,
    'postType', reply.post_type, 'authorName', staff.display_name)
  FROM discussion_posts reply
  JOIN users staff ON staff.id = reply.author_id AND staff.team_id = inbox.team_id
  WHERE reply.parent_post_id = inbox.id AND reply.thread_id = inbox.thread_id
    AND reply.deleted_at IS NULL AND reply.moderation_status = 'approved'
    AND reply.post_type IN ('comment', 'coach_clarification')
    AND staff.role IN ('admin', 'coach', 'assistant', 'assistant_coach')
  ORDER BY reply.created_at DESC, reply.id DESC LIMIT 1)`;

async function getCoachInboxContext(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) return { error: authJson({ ok: false, error: "Authentication required." }, { status: 401 }) };
  if (!canAccessCoachInbox(session)) return { error: authJson({ ok: false, error: "Player Inbox access required." }, { status: 403 }) };
  if (!env.DB) return { error: authJson({ ok: false, error: "Database unavailable." }, { status: 503 }) };
  const teamId = await getTeamId(env.DB, session);
  if (!teamId) return { error: authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 }) };
  return { session, teamId, db: env.DB };
}

async function getCoachInboxSummary(db, teamId, includeComments) {
  const now = new Date();
  const today = Math.floor(now.setHours(0, 0, 0, 0) / 1000);
  const weekAgo = Math.floor(Date.now() / 1000) - 7 * 86400;
  const totals = await db.prepare(`WITH discussion AS (
    SELECT COUNT(CASE WHEN ${OPEN_QUESTION} THEN 1 END) AS open_count,
           COUNT(CASE WHEN ${ANSWERED_QUESTION} THEN 1 END) AS answered_count,
           COUNT(CASE WHEN p.post_type = 'question' AND p.question_state = 'resolved' THEN 1 END) AS resolved_count,
           COUNT(CASE WHEN p.post_type = 'question' AND p.created_at >= ? THEN 1 END) AS today_count,
           COUNT(CASE WHEN p.post_type = 'comment' THEN 1 END) AS comment_count,
           COUNT(CASE WHEN p.post_type = 'comment' AND p.created_at >= ? THEN 1 END) AS comment_today_count,
           COUNT(CASE WHEN p.post_type = 'comment' AND p.created_at >= ? THEN 1 END) AS comment_recent_count,
           COUNT(CASE WHEN ${UNREVIEWED_COMMENT} THEN 1 END) AS unreviewed_comments
    ${PLAYER_INBOX_SOURCE}
      AND (? = 1 OR p.post_type = 'question')
  ), bulletin AS (
    SELECT COUNT(CASE WHEN (${TEAM_STREAM_QUESTION_STATE}) = 'open' THEN 1 END) AS open_count,
           COUNT(CASE WHEN (${TEAM_STREAM_QUESTION_STATE}) = 'answered' THEN 1 END) AS answered_count,
           COUNT(CASE WHEN (${TEAM_STREAM_QUESTION_STATE}) = 'resolved' THEN 1 END) AS resolved_count,
           COUNT(CASE WHEN question.created_at >= ? THEN 1 END) AS today_count
      ${TEAM_STREAM_QUESTION_SOURCE} AND question.moderation_status = 'approved'
  )
  SELECT discussion.open_count + bulletin.open_count AS open_count,
         discussion.answered_count + bulletin.answered_count AS answered_count,
         discussion.today_count + bulletin.today_count AS today_count,
         discussion.resolved_count + bulletin.resolved_count AS resolved_count,
         discussion.comment_count, discussion.comment_today_count,
         discussion.comment_recent_count, discussion.unreviewed_comments
    FROM discussion, bulletin
  `).bind(today, today, weekAgo, teamId, Number(includeComments), today, teamId).first();
  const open = totals?.open_count || 0;
  const answered = totals?.answered_count || 0;
  const unreviewedComments = totals?.unreviewed_comments || 0;
  return {
    open,
    unanswered: open,
    answered,
    resolved: totals?.resolved_count || 0,
    today: totals?.today_count || 0,
    activeTotal: open + answered,
    playerComments: totals?.comment_count || 0,
    playerCommentsToday: totals?.comment_today_count || 0,
    playerCommentsRecent: totals?.comment_recent_count || 0,
    unreviewedComments,
    needsReview: open + unreviewedComments,
    needsResponse: open + unreviewedComments,
  };
}

function coachInboxPostPredicate(type, state) {
  const questions = {
    needs_response: OPEN_QUESTION,
    open: OPEN_QUESTION,
    answered: ANSWERED_QUESTION,
    resolved: "p.post_type = 'question' AND p.question_state = 'resolved'",
    "": "p.post_type = 'question' AND p.question_state != 'resolved'",
  };
  const question = Object.hasOwn(questions, state) ? questions[state] : "p.post_type = 'question'";
  const comment = state === "needs_response" ? UNREVIEWED_COMMENT : "p.post_type = 'comment'";
  if (type === "comments") return state === "answered" || state === "resolved" ? "0" : comment;
  if (type === "all" && state !== "answered" && state !== "resolved") return `(${question}) OR (${comment})`;
  return question;
}

export async function onRequestGet(context) {
  try {
    const { error, db, teamId, session } = await getCoachInboxContext(context);
    if (error) return error;

    const url = new URL(context.request.url);
    const includeComments = canRespondInCoachInbox(session);
    const type = includeComments ? url.searchParams.get("type") ?? "questions" : "questions";
    const state = url.searchParams.get("state") ?? "open";
    const sort = url.searchParams.get("sort");
    const limit = Math.max(1, Math.min(parseInt(url.searchParams.get("limit"), 10) || 30, 100));
    if (url.searchParams.get("summary") === "1") {
      const summary = await getCoachInboxSummary(db, teamId, includeComments);
      return withSecurityHeaders(authJson({ ok: true, summary }));
    }

    const cursorValue = url.searchParams.get("cursor");
    let cursor = null;
    if (cursorValue !== null) {
      try { cursor = JSON.parse(cursorValue); } catch (_) { /* validated below */ }
      if (!Array.isArray(cursor) || cursor.length !== 3 ||
          !Number.isSafeInteger(cursor[0]) || cursor[0] < 0 || !Number.isSafeInteger(cursor[1]) || cursor[1] < 0 ||
          typeof cursor[2] !== "string" || !cursor[2] || cursor[2].length > 128) {
        return authJson({ ok: false, error: "Invalid Player Inbox position." }, { status: 400 });
      }
    }
    const offset = cursor ? 0 : Math.max(parseInt(url.searchParams.get("offset"), 10) || 0, 0);
    const mostAsked = sort === "same_question";
    const includeBulletin = type !== "comments";
    const bulletinState = ["answered", "resolved"].includes(state) ? state
      : ["open", "needs_response"].includes(state) ? "open" : "";
    const direction = sort === "oldest" ? "ASC" : "DESC";
    const orderBy = mostAsked
      ? "same_q_count DESC, created_at DESC, id DESC"
      : `created_at ${direction}, id ${direction}`;
    const cursorFields = mostAsked ? "same_q_count, created_at, id" : "created_at, id";
    const cursorArgs = !cursor ? [] : mostAsked ? cursor : cursor.slice(1);
    const cursorFilter = cursor ? `WHERE (${cursorFields}) ${sort === "oldest" ? ">" : "<"} (${cursorArgs.map(() => "?").join(", ")})` : "";
    const bulletinArgs = includeBulletin ? [teamId, ...(bulletinState ? [bulletinState] : [])] : [];
    const [rows, summary] = await Promise.all([
      db.prepare(`
        WITH candidates AS (
          SELECT p.id, p.body, p.post_type, ${QUESTION_STATE_SQL} AS question_state, p.created_at, p.edited_at,
                 p.parent_post_id, p.root_post_id, p.author_id,
                 review.reviewed_at, u.display_name AS author_name, u.role AS author_role,
                 t.team_id, t.play_id, t.play_signature, t.id AS thread_id,
                 ${SAME_QUESTION_COUNT} AS same_q_count, 'play' AS source, NULL AS bulletin_post_id, NULL AS bulletin_message_id
          ${PLAYER_INBOX_SOURCE}
            AND (${coachInboxPostPredicate(type, state)})
          ${includeBulletin ? `UNION ALL
          SELECT 'bulletin:' || question.id, question.body, 'question', ${TEAM_STREAM_QUESTION_STATE},
                 question.created_at, NULL, NULL, NULL, question.author_id, NULL,
                 question.author_name, question.author_role, question.team_id, question.play_id, question.play_label,
                 NULL, 0, 'bulletin', question.post_id, question.id
            ${TEAM_STREAM_QUESTION_SOURCE}
            AND question.moderation_status = 'approved'
            ${bulletinState ? `AND (${TEAM_STREAM_QUESTION_STATE}) = ?` : ""}` : ""}
        ), inbox AS (
          SELECT * FROM candidates ${cursorFilter}
          ORDER BY ${orderBy}
          LIMIT ? OFFSET ?
        )
        SELECT inbox.*, ${includeComments ? LATEST_STAFF_REPLY : "NULL"} AS latest_reply
        FROM inbox ORDER BY ${orderBy}
      `).bind(teamId, ...bulletinArgs, ...cursorArgs, limit + 1, offset).all(),
      getCoachInboxSummary(db, teamId, includeComments),
    ]);
    const all = rows.results || [];
    const questions = all.slice(0, limit).map((q) => ({
      id: q.id,
      body: q.body,
      postType: q.post_type,
      state: q.question_state,
      createdAt: q.created_at,
      editedAt: q.edited_at,
      authorId: q.author_id,
      authorName: q.author_name,
      authorRole: q.author_role,
      playId: q.play_id,
      playSignature: q.play_signature,
      threadId: q.thread_id,
      parentPostId: q.parent_post_id,
      rootPostId: q.root_post_id,
      reviewedAt: q.reviewed_at,
      sameQuestionCount: q.same_q_count || 0,
      latestReply: q.latest_reply ? JSON.parse(q.latest_reply) : null,
      ...(q.source === "bulletin" ? { source: q.source, bulletinPostId: q.bulletin_post_id, bulletinMessageId: q.bulletin_message_id } : {}),
    }));
    const hasMore = all.length > limit;
    const last = questions.at(-1);
    const nextCursor = hasMore ? JSON.stringify([last.sameQuestionCount, last.createdAt, last.id]) : null;
    return withSecurityHeaders(authJson({ ok: true, questions, hasMore, nextCursor, summary }));
  } catch (err) {
    console.error("[GET /api/questions]", err);
    return authJson({ ok: false, error: "Could not load Player Inbox." }, { status: 500 });
  }
}

export async function onRequestPatch(context) {
  try {
    const { error, db, teamId, session } = await getCoachInboxContext(context);
    if (error) return error;
    if (!canRespondInCoachInbox(session)) {
      return authJson({ ok: false, error: "Comments and discussion access required." }, { status: 403 });
    }

    const body = await readBoundedJsonObject(context.request, { maxBytes: 1024 });
    const postId = typeof body.postId === "string" ? body.postId.trim() : "";
    if (!postId || postId.length > 128) {
      return authJson({ ok: false, error: "A comment ID is required." }, { status: 422 });
    }

    const reviewer = await ensureNotificationUser(db, session);
    if (!reviewer) return authJson({ ok: false, error: "Could not verify staff account." }, { status: 503 });
    const row = await db.prepare(`
      INSERT INTO discussion_comment_reviews (post_id, reviewed_by)
      SELECT p.id, ?
      ${PLAYER_INBOX_SOURCE}
        AND p.id = ? AND p.post_type = 'comment'
      ON CONFLICT(post_id) DO UPDATE SET reviewed_at = discussion_comment_reviews.reviewed_at
      RETURNING reviewed_at
    `).bind(reviewer, teamId, postId).first();
    if (!row) return authJson({ ok: false, error: "This comment is no longer in your inbox." }, { status: 404 });
    return withSecurityHeaders(authJson({ ok: true, reviewedAt: row.reviewed_at }));
  } catch (err) {
    if (err instanceof RequestBodyError) {
      return authJson({ ok: false, error: "Invalid comment review request." }, { status: err.status });
    }
    console.error("[PATCH /api/questions]", err);
    return authJson({ ok: false, error: "Could not mark the comment reviewed." }, { status: 500 });
  }
}
