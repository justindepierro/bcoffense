/**
 * PATCH  /api/posts/:postId  — edit post body, or set question state (action: "resolve"|"reopen")
 * DELETE /api/posts/:postId  — soft-delete post
 */

import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { editPost, deletePost, getTeamId, setQuestionState } from "../../_lib/d1-threads.js";
import { publishDiscussionNotificationEvents } from "../../_lib/discussion-notification-events.js";

export async function onRequest(context) {
  const { request, env, params } = context;

  const session = await getSessionFromRequest(request, env);
  if (!session) return authJson({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!env.DB) return authJson({ ok: false, error: "Database not configured." }, { status: 503 });

  const postId = String(params.postId || "").trim();
  if (!postId) return authJson({ ok: false, error: "Post ID required." }, { status: 400 });
  const teamId = await getTeamId(env.DB, session);
  if (!teamId) return authJson({ ok: false, error: "Team access is not configured for this account." }, { status: 503 });

  // ── DELETE — soft delete ──────────────────────────────────────────────────
  if (request.method === "DELETE") {
    const result = await deletePost(env.DB, teamId, postId, session);
    if (result.error) return authJson({ ok: false, error: result.error }, { status: 403 });
    return withSecurityHeaders(authJson({ ok: true }));
  }

  // ── PATCH — edit body or set question state ───────────────────────────────
  if (request.method === "PATCH") {
    let body = {};
    try {
      const ct = request.headers.get("Content-Type") || "";
      body = ct.includes("application/json") ? await request.json() : Object.fromEntries(await request.formData());
    } catch (_) {
      return authJson({ ok: false, error: "Invalid request body." }, { status: 400 });
    }

    // Question state action (resolve / reopen)
    if (body.action === "resolve" || body.action === "reopen") {
      const newState = body.action === "resolve" ? "resolved" : "reopened";
      const result = await setQuestionState(env.DB, teamId, postId, newState, session);
      if (result.error) return authJson({ ok: false, error: result.error }, { status: 403 });

      await publishDiscussionNotificationEvents(context, postId);

      return withSecurityHeaders(authJson({ ok: true, questionState: result.questionState }));
    }

    const result = await editPost(env.DB, teamId, postId, body.body, session);
    if (result?.error) return authJson({ ok: false, error: result.error }, { status: 403 });
    if (result.moderation_status === "approved") await publishDiscussionNotificationEvents(context, postId);
    return withSecurityHeaders(
      authJson({
        ok: true,
        post: {
          id: result.id,
          body: result.body,
          editedAt: result.edited_at,
        },
      }),
    );
  }

  return authJson({ ok: false, error: "Method not allowed." }, { status: 405 });
}
