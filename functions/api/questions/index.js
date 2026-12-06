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

const QUESTION_STATE_SQL = visibleQuestionStateSql("p");
const OPEN_QUESTION = `p.post_type = 'question' AND (${QUESTION_STATE_SQL}) IN ('open', 'reopened')`;
const ANSWERED_QUESTION = `p.post_type = 'question' AND (${QUESTION_STATE_SQL}) = 'answered'`;
const UNREVIEWED_COMMENT = "p.post_type = 'comment' AND review.post_id IS NULL";
const PLAYER_INBOX_SOURCE = `
  FROM discussion_posts p
  JOIN play_threads t ON t.id = p.thread_id
  JOIN users u ON u.id = p.author_id
  LEFT JOIN discussion_comment_reviews review ON review.post_id = p.id
  WHERE t.team_id = ? AND u.team_id = t.team_id
    AND u.role = 'player' AND u.status = 'active'
    AND p.deleted_at IS NULL AND p.moderation_status = 'approved'
`;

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
  const totals = await db.prepare(`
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
  `).bind(today, today, weekAgo, teamId, Number(includeComments)).first();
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
    const offset = Math.max(parseInt(url.searchParams.get("offset"), 10) || 0, 0);
    const summary = await getCoachInboxSummary(db, teamId, includeComments);
    if (url.searchParams.get("summary") === "1") {
      return withSecurityHeaders(authJson({ ok: true, summary }));
    }

    const orderBy = sort === "same_question"
      ? "same_q_count DESC, p.created_at DESC, p.id DESC"
      : sort === "oldest" ? "p.created_at ASC, p.id ASC" : "p.created_at DESC, p.id DESC";
    const rows = await db.prepare(`
      SELECT p.id, p.body, p.post_type, ${QUESTION_STATE_SQL} AS question_state, p.created_at, p.edited_at,
             p.parent_post_id, p.root_post_id, p.author_id,
             review.reviewed_at, u.display_name AS author_name, u.role AS author_role,
             t.play_id, t.play_signature, t.id AS thread_id,
             (SELECT COUNT(*) FROM reactions r WHERE r.post_id = p.id AND r.reaction_key = 'same_question') AS same_q_count
      ${PLAYER_INBOX_SOURCE}
        AND (${coachInboxPostPredicate(type, state)})
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `).bind(teamId, limit + 1, offset).all();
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
    }));
    return withSecurityHeaders(authJson({ ok: true, questions, hasMore: all.length > limit, summary }));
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
