/**
 * GET  /api/moderation/queue       — coach moderation queue (pending_review posts)
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { getTeamId, getPendingPosts, countPendingModerationPosts } from "../../_lib/d1-threads.js";
import { canModerateDiscussions } from "../../_lib/staff-access.js";
import { countTeamStreamModerationQueue, listTeamStreamModerationQueue } from "../../_lib/team-stream-feedback.js";

/** Parse the moderation category from an auto-action reason string. */
function parseModerationCategory(reason) {
  if (!reason) return null;
  // Format: "Auto-auto_review: profanity (severity 2)"
  const m = reason.match(/:\s*(\w+)\s*\(/);
  return m ? m[1] : null;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "GET") return authJson({ ok: false, error: "Method not allowed." }, { status: 405 });

  const session = await getSessionFromRequest(request, env);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!canModerateDiscussions(session)) {
    return authJson({ ok: false, error: "Moderation access required." }, { status: 403 });
  }
  if (!env.DB) return authJson({ ok: false, error: "Database not configured." }, { status: 503 });

  const teamId = await getTeamId(env.DB, session);
  if (!teamId) return authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 });
  const url = new URL(request.url);
  if (url.searchParams.get("summary") === "1") {
    const counts = await Promise.all([countPendingModerationPosts(env.DB, teamId), countTeamStreamModerationQueue(env.DB, teamId)]);
    return withSecurityHeaders(authJson({ ok: true, count: counts[0] + counts[1] }));
  }
  const postId = url.searchParams.get("postId") || "";
  const rawCursor = url.searchParams.get("cursor") || "";
  const parsed = rawCursor.match(/^(\d{1,12})\.(.{1,128})$/u);
  if (postId.length > 128 || (rawCursor && !parsed)) {
    return authJson({ ok: false, error: "Invalid moderation queue position." }, { status: 422 });
  }
  const limit = 25;
  const cursor = parsed ? { at: Number(parsed[1]), id: parsed[2] } : null;
  const [discussionRows, boardRows, discussionCount, boardCount] = await Promise.all([
    getPendingPosts(env.DB, teamId, { postId, cursor, limit: limit + 1 }),
    postId ? [] : listTeamStreamModerationQueue(env.DB, teamId, { cursor, limit: limit + 1 }),
    countPendingModerationPosts(env.DB, teamId),
    countTeamStreamModerationQueue(env.DB, teamId),
  ]);
  const rows = [...discussionRows, ...boardRows].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : Number(a.id !== b.id)));
  const count = discussionCount + boardCount;
  const posts = rows.slice(0, limit);
  const last = posts.at(-1);

  return withSecurityHeaders(authJson({
    ok: true,
    posts: posts.map((p) => ({
      id: p.id,
      postType: p.post_type,
      body: p.body,
      authorId: p.author_id,
      authorName: p.author_name,
      authorRole: p.author_role,
      createdAt: p.created_at,
      moderationStatus: p.moderation_status,
      moderationCategory: parseModerationCategory(p.mod_reason),
      modAction: p.mod_action,
      modReason: p.mod_reason,
      playId: p.play_id,
      playSignature: p.play_signature,
      reviewPending: Boolean(p.review_pending),
      threadLocked: Boolean(p.thread_locked),
      ...(p.bulletin_post_id ? { bulletinPostId: p.bulletin_post_id, bulletinMessageId: p.bulletin_message_id } : {}),
    })),
    count,
    nextCursor: rows.length > limit && last ? `${last.created_at}.${last.id}` : null,
  }));
}
