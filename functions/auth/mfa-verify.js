/** Complete a short-lived, password-verified staff MFA challenge. */
import {
  authJson,
  clearMfaChallengeCookie,
  createSessionCookie,
  readMfaLoginChallenge,
  renderMfaChallengePage,
  withSecurityHeaders,
} from "../_lib/auth.js";
import { decryptTotpSecret, verifyTotpCode } from "../_lib/totp.js";
import { parseCoachPermissions } from "../_lib/staff-access.js";

function wantsJson(request) {
  return request.headers.get("X-BC-Auth-Mode") === "json" || (request.headers.get("Accept") || "").includes("application/json");
}

function isMfaEnabled(env) {
  return String(env?.AUTH_MFA_ENABLED || "").trim().toLowerCase() === "true";
}

function failure(request, message, status = 401, challenge = "", clearChallenge = true) {
  if (wantsJson(request)) return withSecurityHeaders(authJson({ ok: false, error: message }, clearChallenge ? { status, headers: { "Set-Cookie": clearMfaChallengeCookie() } } : { status }));
  return renderMfaChallengePage({ message, status, challenge });
}

function withMfaCookies(response, sessionCookie = "") {
  if (sessionCookie) response.headers.append("Set-Cookie", sessionCookie);
  response.headers.append("Set-Cookie", clearMfaChallengeCookie());
  return response;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  // Do not query the optional MFA schema until the team explicitly enables
  // the feature. This preserves normal named-account login while MFA is held.
  if (!isMfaEnabled(env)) return failure(request, "Authenticator MFA is not enabled.", 404);
  if (!env.DB) return failure(request, "Authenticator verification is temporarily unavailable.", 503);
  let body = {};
  try { body = await (request.headers.get("Content-Type") || "").includes("application/json") ? request.json() : Object.fromEntries(await request.formData()); }
  catch (_) { return failure(request, "Invalid verification request.", 400); }
  const challenge = await readMfaLoginChallenge(request, body.challenge, env);
  if (!challenge) return failure(request, "This sign-in verification expired. Sign in again.", 401);
  const now = Math.floor(Date.now() / 1000);
  const user = await env.DB.prepare(`SELECT u.id, u.email, u.display_name, u.role, u.team_id, u.status, s.permissions_json,
      m.secret_ciphertext, m.secret_iv, m.enabled_at, m.last_used_step
    FROM users u JOIN staff_mfa_credentials m ON m.user_id = u.id
    LEFT JOIN staff_access s ON s.user_id = u.id AND s.team_id = u.team_id
    WHERE u.id = ? LIMIT 1`).bind(challenge.userId).first();
  if (!user || user.status !== "active" || user.role !== challenge.role || !user.enabled_at) return failure(request, "This sign-in verification is no longer valid.", 401);
  // A six-digit code has limited entropy. Bound guesses for this short-lived
  // password-authenticated challenge before doing TOTP work.
  const attempt = await env.DB.prepare(`UPDATE mfa_login_challenges SET attempt_count = attempt_count + 1
    WHERE id = ? AND user_id = ? AND expires_at >= ? AND attempt_count < 5`)
    .bind(challenge.id, user.id, now).run();
  if (Number(attempt?.meta?.changes || 0) !== 1) {
    return failure(request, "Too many authenticator attempts. Sign in again.", 429);
  }
  let step;
  try { step = await verifyTotpCode(await decryptTotpSecret(user, env), body.code); }
  catch (_) { return failure(request, "Authenticator verification is temporarily unavailable.", 503); }
  if (step === null) return failure(request, "Enter the current six-digit authenticator code.", 401, challenge.id, false);
  // One atomic D1 batch: both the specific challenge and a never-before-used
  // TOTP step must exist before the code can yield a session.
  const claimCode = env.DB.prepare(`UPDATE staff_mfa_credentials SET last_used_step = ?, updated_at = ?
    WHERE user_id = ? AND last_used_step < ? AND EXISTS (
      SELECT 1 FROM mfa_login_challenges WHERE id = ? AND user_id = ? AND expires_at >= ?
    )`).bind(step, now, user.id, step, challenge.id, user.id, now);
  const consumeChallenge = env.DB.prepare("DELETE FROM mfa_login_challenges WHERE id = ? AND user_id = ? AND expires_at >= ?")
    .bind(challenge.id, user.id, now);
  const results = typeof env.DB.batch === "function" ? await env.DB.batch([claimCode, consumeChallenge]) : [await claimCode.run(), await consumeChallenge.run()];
  if (Number(results?.[0]?.meta?.changes || 0) !== 1 || Number(results?.[1]?.meta?.changes || 0) !== 1) return failure(request, "That code was already used or this sign-in expired. Sign in again.", 401);
  const sessionUser = { username: user.email, role: user.role, label: user.display_name, d1: true, d1_user_id: user.id };
  const cookie = await createSessionCookie(sessionUser, env);
  const responseUser = { ...sessionUser, d1UserId: user.id, teamId: user.team_id, managedCoach: user.role === "coach", permissions: user.role === "coach" ? parseCoachPermissions(user.permissions_json) : [] };
  if (wantsJson(request)) return withMfaCookies(withSecurityHeaders(authJson({ ok: true, user: responseUser })), cookie);
  const next = new URL(request.url).searchParams.get("next") || "/";
  return withMfaCookies(new Response(null, { status: 302, headers: { Location: next.startsWith("/") && !next.startsWith("//") ? next : "/", "Cache-Control": "no-store" } }), cookie);
}
