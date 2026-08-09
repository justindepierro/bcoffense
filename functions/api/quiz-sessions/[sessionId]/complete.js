import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../../_lib/auth.js";
import { getTeamId } from "../../../_lib/d1-threads.js";
import { completeQuizSession } from "../../../_lib/d1-quiz-sessions.js";

export async function onRequestPost(context) {
  const { request, env, params } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session || session.role !== "player" || !session.d1UserId) return authJson({ ok: false, error: "Verified player access is required." }, { status: 403 });
  if (!env.DB) return authJson({ ok: false, error: "Database unavailable." }, { status: 503 });
  try { const result = await completeQuizSession(env.DB, await getTeamId(env.DB, session), session.d1UserId, String(params.sessionId || "")); return withSecurityHeaders(authJson({ ok: true, result })); }
  catch (err) { return authJson({ ok: false, error: String(err?.message || "Could not complete quiz.") }, { status: 400 }); }
}
