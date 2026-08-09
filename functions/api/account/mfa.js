/** Staff authenticator-app MFA enrollment.
 * GET  → enrollment status
 * POST { action: "begin" } → QR/otpauth payload (secret is shown once)
 * POST { action: "confirm", code } → enables MFA after proving possession
 * POST { action: "disable", code } → disables MFA after a fresh proof
 */
import { authJson, getSessionFromRequest, withSecurityHeaders } from "../../_lib/auth.js";
import { buildTotpUri, createTotpSecret, decryptTotpSecret, encryptTotpSecret, verifyTotpCode } from "../../_lib/totp.js";

function isStaff(session) {
  return session?.d1UserId && (session.role === "admin" || session.role === "coach");
}

function isMfaEnabled(env) {
  return String(env?.AUTH_MFA_ENABLED || "").trim().toLowerCase() === "true";
}

function response(data, init) { return withSecurityHeaders(authJson(data, init)); }

export async function onRequest(context) {
  const { request, env } = context;
  // MFA remains deliberately disabled until the team opts in. Check before
  // session/table work so the deferred 0028 schema is never required for a
  // normal named-account deployment.
  if (!isMfaEnabled(env)) return response({ ok: false, error: "Authenticator MFA is not enabled." }, { status: 404 });
  const session = await getSessionFromRequest(request, env);
  if (!isStaff(session)) return response({ ok: false, error: "Authenticator MFA is available to named staff accounts only." }, { status: 403 });
  if (!env.DB) return response({ ok: false, error: "Database unavailable." }, { status: 503 });

  const credential = await env.DB.prepare("SELECT * FROM staff_mfa_credentials WHERE user_id = ? LIMIT 1").bind(session.d1UserId).first();
  if (request.method === "GET") {
    return response({ ok: true, enabled: !!credential?.enabled_at, pending: !!credential && !credential.enabled_at, pendingExpiresAt: credential?.pending_expires_at || null });
  }
  if (request.method !== "POST") return response({ ok: false, error: "Method not allowed." }, { status: 405 });

  let body = {};
  try { body = await request.json(); } catch (_) { return response({ ok: false, error: "Invalid request body." }, { status: 400 }); }
  const action = String(body.action || "");
  const now = Math.floor(Date.now() / 1000);

  if (action === "begin") {
    const secret = createTotpSecret();
    const encrypted = await encryptTotpSecret(secret, env);
    const expires = now + 15 * 60;
    await env.DB.prepare(`INSERT INTO staff_mfa_credentials (user_id, secret_ciphertext, secret_iv, pending_expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET secret_ciphertext = excluded.secret_ciphertext, secret_iv = excluded.secret_iv,
      enabled_at = NULL, last_used_step = -1, pending_expires_at = excluded.pending_expires_at, updated_at = excluded.updated_at`)
      .bind(session.d1UserId, encrypted.ciphertext, encrypted.iv, expires, now, now).run();
    return response({ ok: true, secret, otpauthUrl: buildTotpUri({ secret, accountName: session.username }), expiresAt: expires });
  }

  if (!credential) return response({ ok: false, error: "Start authenticator setup first." }, { status: 409 });
  let secret;
  try { secret = await decryptTotpSecret(credential, env); } catch (_) { return response({ ok: false, error: "Authenticator setup is unavailable. Contact an administrator." }, { status: 503 }); }
  const step = await verifyTotpCode(secret, body.code);
  if (step === null) return response({ ok: false, error: "Enter the current 6-digit authenticator code." }, { status: 400 });
  if (action === "confirm") {
    if (credential.enabled_at || Number(credential.pending_expires_at || 0) < now) return response({ ok: false, error: "Setup expired. Start again." }, { status: 409 });
    await env.DB.prepare("UPDATE staff_mfa_credentials SET enabled_at = ?, pending_expires_at = NULL, last_used_step = ?, updated_at = ? WHERE user_id = ?")
      .bind(now, step, now, session.d1UserId).run();
    return response({ ok: true, enabled: true });
  }
  if (action === "disable") {
    if (!credential.enabled_at) return response({ ok: false, error: "Authenticator MFA is not enabled." }, { status: 409 });
    await env.DB.prepare("DELETE FROM staff_mfa_credentials WHERE user_id = ?").bind(session.d1UserId).run();
    return response({ ok: true, enabled: false });
  }
  return response({ ok: false, error: "Unknown MFA action." }, { status: 400 });
}
