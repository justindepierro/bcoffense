// Cloud Index Card recovery is paused until it can coordinate cloud restores
// with concurrent local edits and uncertain responses.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";

async function recoveryPaused(context) {
  const session = await getSessionFromRequest(context.request, context.env);
  if (!session || session.role !== "admin") {
    return authJson({ ok: false, error: "Only an admin can recover Index Cards." }, { status: 403 });
  }
  return authJson({
    ok: false,
    code: "BC_INDEX_CARD_RECOVERY_PAUSED",
    error: "Cloud Index Card recovery is temporarily unavailable to protect newer work. Your saved cards and Call Sheet have not been changed.",
  }, { status: 409, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}

export async function onRequestGet(context) {
  return recoveryPaused(context);
}

export async function onRequestPost(context) {
  return recoveryPaused(context);
}
