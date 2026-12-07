/**
 * GET /api/questions/mine
 * Returns the authenticated player's questions and a visible reply in each branch.
 * Player-only endpoint — coaches see all questions via /api/questions.
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { visibleQuestionStateSql } from "../../_lib/discussion-question-state.js";
import { TEAM_STREAM_ANSWER_SOURCE, TEAM_STREAM_QUESTION_SOURCE, TEAM_STREAM_QUESTION_STATE } from "../../_lib/team-stream-questions.js";

const QUESTION_STATE_SQL = visibleQuestionStateSql("dp");

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return authJson({ ok: false, error: "Method not allowed." }, { status: 405 });
  }

  const session = await getSessionFromRequest(request, env);
  if (!session) {
    return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  }

  // Resolve the player's D1 user ID
  const userId = session.d1UserId;
  if (session.role !== "player" || !userId) {
    // Staff accounts don't ask questions through the player portal
    return withSecurityHeaders(authJson({ ok: true, questions: [], hasMore: false, summary: { open: 0, answered: 0, resolved: 0 } }));
  }

  if (!env.DB) {
    return authJson({ ok: false, error: "Database not configured." }, { status: 503 });
  }

  // auth.js revalidates a D1 principal and resolves this value on every
  // request. Never degrade to an unscoped personal-query path if a malformed
  // legacy session lacks it.
  const teamId = String(session.teamId || "").trim();
  if (!teamId) {
    return authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 });
  }

  const url = new URL(request.url);
  const stateFilter = url.searchParams.get("state") || ""; // "open"|"answered"|"resolved"|""
  const limit = Math.max(1, Math.min(parseInt(url.searchParams.get("limit"), 10) || 50, 100));
  const offset = Math.max(0, parseInt(url.searchParams.get("offset"), 10) || 0);

  let stateWhere = "";
  let stateBinds = [];
  if (stateFilter === "open") {
    stateWhere = "WHERE state IN (?, ?)";
    stateBinds = ["open", "reopened"];
  } else if (stateFilter === "answered" || stateFilter === "resolved") {
    stateWhere = "WHERE state = ?";
    stateBinds = [stateFilter];
  }

  const mainQuery = `
    WITH RECURSIVE candidates AS (
      SELECT dp.id AS post_id, dp.thread_id, dp.body, ${QUESTION_STATE_SQL} AS state,
             dp.created_at, dp.updated_at, dp.moderation_status, pt.play_id, pt.play_signature,
             dp.pinned_reply_id, 'play' AS source, NULL AS bulletin_post_id, NULL AS bulletin_reply_id
        FROM discussion_posts dp JOIN play_threads pt ON pt.id = dp.thread_id
       WHERE dp.author_id = ? AND pt.team_id = ? AND dp.post_type = 'question'
         AND dp.deleted_at IS NULL
      UNION ALL
      SELECT question.id, NULL, question.body, ${TEAM_STREAM_QUESTION_STATE},
             question.created_at, MAX(question.updated_at, COALESCE((SELECT MAX(answer.created_at) ${TEAM_STREAM_ANSWER_SOURCE}), 0)),
             question.moderation_status, question.play_id, question.play_label, NULL, 'bulletin', question.post_id,
             (SELECT answer.id ${TEAM_STREAM_ANSWER_SOURCE}
               ORDER BY (answer.id IS question.understood_reply_id) DESC, answer.created_at DESC, answer.id DESC LIMIT 1)
        ${TEAM_STREAM_QUESTION_SOURCE} AND question.author_id = ?
    ), question_page AS (
      SELECT * FROM candidates ${stateWhere}
       ORDER BY updated_at DESC, created_at DESC, post_id DESC, source DESC
       LIMIT ? OFFSET ?
    ), visible_replies(question_id, reply_id, thread_id) AS (
      SELECT q.post_id, r.id, q.thread_id
        FROM question_page q JOIN discussion_posts r ON r.parent_post_id = q.post_id
       WHERE q.moderation_status = 'approved' AND r.thread_id = q.thread_id
         AND r.deleted_at IS NULL AND r.moderation_status = 'approved'
      UNION
      SELECT v.question_id, r.id, v.thread_id
        FROM visible_replies v JOIN discussion_posts r ON r.parent_post_id = v.reply_id
       WHERE r.thread_id = v.thread_id AND r.deleted_at IS NULL AND r.moderation_status = 'approved'
    ), coach_replies AS (
      SELECT v.question_id, r.id, r.body, u.display_name,
             ROW_NUMBER() OVER (PARTITION BY v.question_id ORDER BY
               (r.id IS q.pinned_reply_id) DESC, r.is_official DESC,
               (r.post_type = 'coach_clarification'), r.created_at, r.id) AS position
        FROM visible_replies v JOIN question_page q ON q.post_id = v.question_id AND q.source = 'play'
        JOIN discussion_posts r ON r.id = v.reply_id JOIN users u ON u.id = r.author_id
       WHERE u.role IN ('admin', 'coach', 'assistant', 'assistant_coach')
    )
    SELECT q.*, COALESCE(r.id, bulletin_reply.id) AS coach_reply_id,
           COALESCE(r.body, bulletin_reply.body) AS coach_reply,
           COALESCE(r.display_name, bulletin_reply.author_name) AS coach_name
      FROM question_page q LEFT JOIN coach_replies r ON r.question_id = q.post_id AND r.position = 1
        AND q.source = 'play'
      LEFT JOIN team_stream_messages bulletin_reply ON q.source = 'bulletin' AND bulletin_reply.team_id = ?
        AND bulletin_reply.id = q.bulletin_reply_id
     ORDER BY q.updated_at DESC, q.created_at DESC, q.post_id DESC, q.source DESC
  `;

  const rows = await env.DB.prepare(mainQuery)
    .bind(userId, teamId, teamId, userId, ...stateBinds, limit + 1, offset, teamId)
    .all();

  const all = rows.results || [];
  const hasMore = all.length > limit;
  const questions = all.slice(0, limit).map((r) => ({
    postId: r.post_id,
    threadId: r.thread_id,
    playId: r.play_id,
    playLabel: r.play_signature || null,
    body: r.body,
    state: r.state,
    moderationStatus: r.moderation_status,
    createdAt: r.created_at,
    coachReplyId: r.coach_reply_id || null,
    coachReply: r.coach_reply || null,
    coachName: r.coach_name || null,
    ...(r.source === "bulletin" ? { source: r.source, bulletinPostId: r.bulletin_post_id } : {}),
  }));

  // Summary counts (all states, regardless of filter)
  const summaryQuery = `WITH discussion AS (SELECT
       COUNT(CASE WHEN (${QUESTION_STATE_SQL}) IN ('open','reopened') THEN 1 END) AS open_count,
       COUNT(CASE WHEN (${QUESTION_STATE_SQL}) = 'answered' THEN 1 END)           AS answered_count,
       COUNT(CASE WHEN dp.question_state = 'resolved' THEN 1 END)                 AS resolved_count
     FROM discussion_posts dp
     JOIN play_threads pt ON pt.id = dp.thread_id
     WHERE dp.author_id = ? AND dp.post_type = 'question' AND dp.deleted_at IS NULL AND pt.team_id = ?
  ), bulletin AS (
    SELECT COUNT(CASE WHEN (${TEAM_STREAM_QUESTION_STATE}) = 'open' THEN 1 END) AS open_count,
           COUNT(CASE WHEN (${TEAM_STREAM_QUESTION_STATE}) = 'answered' THEN 1 END) AS answered_count,
           COUNT(CASE WHEN (${TEAM_STREAM_QUESTION_STATE}) = 'resolved' THEN 1 END) AS resolved_count
    ${TEAM_STREAM_QUESTION_SOURCE} AND question.author_id = ?
  ) SELECT discussion.open_count + bulletin.open_count AS open_count,
           discussion.answered_count + bulletin.answered_count AS answered_count,
           discussion.resolved_count + bulletin.resolved_count AS resolved_count FROM discussion, bulletin`;

  const summary = await env.DB.prepare(summaryQuery).bind(userId, teamId, teamId, userId).first();

  return withSecurityHeaders(authJson({
    ok: true,
    questions,
    hasMore,
    summary: {
      open: summary?.open_count ?? 0,
      answered: summary?.answered_count ?? 0,
      resolved: summary?.resolved_count ?? 0,
    },
  }));
}
