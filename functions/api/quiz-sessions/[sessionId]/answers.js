import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../../_lib/auth.js";
import { getTeamId } from "../../../_lib/d1-threads.js";
import { submitSessionAnswer } from "../../../_lib/d1-quiz-sessions.js";

export async function onRequestPost(context) {
  const { request, env, params } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session || session.role !== "player" || !session.d1UserId) return authJson({ ok: false, error: "Verified player access is required." }, { status: 403 });
  if (!env.DB) return authJson({ ok: false, error: "Database unavailable." }, { status: 503 });
  try {
    const input = await request.json();
    const teamId = await getTeamId(env.DB, session);
    const result = await submitSessionAnswer(env.DB, teamId, session.d1UserId, String(params.sessionId || ""), input.ordinal, input.choice);
    return withSecurityHeaders(authJson({ ok: true, result }));
  } catch (err) {
    return authJson({ ok: false, error: String(err?.message || "Could not save answer.") }, { status: 400 });
  }
}
