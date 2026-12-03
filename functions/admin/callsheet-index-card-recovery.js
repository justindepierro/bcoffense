// Read-only Index Card history. Recovery writes go through the device's
// journaled workspace publisher; legacy direct cloud restores remain disabled.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";
import { resolveSessionTeamId } from "../_lib/team-context.js";
import { readCurrentWorkspaceRevision, readWorkspaceRevision } from "../_lib/workspace-revisions.js";

const REVISION_PATTERN = /^[a-f0-9]{64}$/i;
const RESPONSE_HEADERS = { "Cache-Control": "private, no-store", Vary: "Cookie" };

async function requireAdmin(context) {
  const session = await getSessionFromRequest(context.request, context.env);
  if (!session || session.role !== "admin") {
    return { error: authJson({ ok: false, error: "Only an admin can recover Index Cards." }, { status: 403 }) };
  }
  const teamId = await resolveSessionTeamId(session, context.env);
  if (!teamId || !context.env?.DB || !context.env?.CLIPS) {
    return { error: authJson({ ok: false, error: "Canonical workspace storage is not configured." }, { status: 503 }) };
  }
  const actor = String(session.d1UserId || session.username || "").trim();
  if (!actor || context.request.headers.get("X-BC-Expected-Team") !== teamId ||
      context.request.headers.get("X-BC-Expected-Actor") !== actor) {
    return { error: authJson({ ok: false, error: "The team or staff session changed. Refresh before searching cloud history." }, { status: 409, headers: RESPONSE_HEADERS }) };
  }
  return { teamId };
}

async function cardsFromPayload(payload) {
  if (!payload) throw new Error("Workspace payload is missing");
  const workspace = JSON.parse(await payload.text());
  const rawSettings = workspace?.callSheetSettings;
  const settings = typeof rawSettings === "string" ? JSON.parse(rawSettings) : rawSettings;
  return Array.isArray(settings?.indexCards) ? settings.indexCards : [];
}

export async function onRequestGet(context) {
  const principal = await requireAdmin(context);
  if (principal.error) return principal.error;
  const query = new URL(context.request.url).searchParams;
  const cardId = String(query.get("cardId") || "").trim();
  const sourceRevision = String(query.get("sourceRevision") || "").trim();
  const expectedRevision = String(query.get("expectedRevision") || "").trim();
  if (!cardId || cardId.length > 160 ||
      (sourceRevision && (!REVISION_PATTERN.test(sourceRevision) || !REVISION_PATTERN.test(expectedRevision)))) {
    return authJson({ ok: false, error: "The selected Index Card recovery record is invalid." }, { status: 400 });
  }
  try {
    const current = await readCurrentWorkspaceRevision(context.env, context.env.CLIPS, principal.teamId);
    if (!current?.pointer || !current.payload) throw new Error("Current workspace is missing");
    if (current.pointer.seasonId != null) {
      return authJson({ ok: false, code: "BC_SEASON_RECOVERY_REVIEW_REQUIRED", error: "Historical Index Card recovery is unavailable in an active season until season-aware recovery is ready. No workspace data was changed." }, { status: 409, headers: RESPONSE_HEADERS });
    }
    const currentRevision = current.pointer.workspaceRevision;
    if (sourceRevision) {
      if (currentRevision !== expectedRevision) {
        return authJson({ ok: false, error: "The team workspace changed. Search cloud history again." }, { status: 409, headers: RESPONSE_HEADERS });
      }
      const historical = await readWorkspaceRevision(context.env, context.env.CLIPS, principal.teamId, sourceRevision);
      if (!historical?.payload) return authJson({ ok: false, error: "That cloud revision is no longer available." }, { status: 404, headers: RESPONSE_HEADERS });
      const card = (await cardsFromPayload(historical.payload)).find((item) => String(item?.id || "") === cardId);
      if (!card || !Array.isArray(card.front) || !Array.isArray(card.back)) {
        return authJson({ ok: false, error: "That Index Card is not available in the selected cloud revision." }, { status: 404, headers: RESPONSE_HEADERS });
      }
      return authJson({ ok: true, card, workspaceRevision: currentRevision }, { headers: RESPONSE_HEADERS });
    }
    await cardsFromPayload(current.payload);
    const rows = await context.env.DB.prepare("SELECT revision, created_at FROM team_workspace_revisions WHERE team_id = ? ORDER BY created_at DESC LIMIT ?").bind(principal.teamId, 100).all();
    const candidates = [];
    for (const row of rows?.results || []) {
      const revision = String(row?.revision || "");
      if (!REVISION_PATTERN.test(revision) || revision === currentRevision) continue;
      const historical = await readWorkspaceRevision(context.env, context.env.CLIPS, principal.teamId, revision);
      if (!historical?.payload) continue;
      const card = (await cardsFromPayload(historical.payload)).find((item) => String(item?.id || "") === cardId);
      if (card && Array.isArray(card.front) && Array.isArray(card.back)) {
        candidates.push({ sourceRevision: revision, historicalRevisionAt: Number(row.created_at || 0), frontBuckets: card.front.length, backBuckets: card.back.length });
      }
      if (candidates.length >= 12) break;
    }
    return authJson({ ok: true, candidates, workspaceRevision: currentRevision }, { headers: RESPONSE_HEADERS });
  } catch (error) {
    console.error("Index Card cloud history search failed", error);
    return authJson({ ok: false, error: "Index Card cloud history could not be read. No workspace data was changed." }, { status: 502, headers: RESPONSE_HEADERS });
  }
}

export async function onRequestPost(context) {
  const session = await getSessionFromRequest(context.request, context.env);
  if (!session || session.role !== "admin") {
    return authJson({ ok: false, error: "Only an admin can recover Index Cards." }, { status: 403 });
  }
  return authJson({ ok: false, code: "BC_INDEX_CARD_RECOVERY_PAUSED", error: "Direct cloud restores are unavailable. Reload the app to use the protected recovery flow." }, { status: 409, headers: RESPONSE_HEADERS });
}
