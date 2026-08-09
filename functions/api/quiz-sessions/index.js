import { getSessionFromRequest, authJson, withSecurityHeaders } from "../../_lib/auth.js";
import { getTeamId } from "../../_lib/d1-threads.js";
import { createCallRecognitionSession } from "../../_lib/d1-quiz-sessions.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session || session.role !== "player" || !session.d1UserId) return authJson({ ok: false, error: "Verified player access is required." }, { status: 403 });
  if (!env.DB) return authJson({ ok: false, error: "Database unavailable." }, { status: 503 });
  try {
    const input = await request.json();
    const teamId = await getTeamId(env.DB, session);
    const quiz = await createCallRecognitionSession(env.DB, env, teamId, session.d1UserId, input);
    return withSecurityHeaders(authJson({ ok: true, quiz }));
  } catch (err) {
    return authJson({ ok: false, error: String(err?.message || "Could not start quiz.") }, { status: 400 });
  }
}
