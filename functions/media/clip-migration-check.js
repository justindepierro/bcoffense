// Read-only evidence for one clip. This cannot authorize cutover: KV may be
// stale, and an upload receipt does not establish a clip's play ownership.
import { authJson, getSessionFromRequest } from "../_lib/auth.js";
import {
  CLIP_IDEMPOTENCY_KEY_PATTERN,
  canonicalClipR2Key,
  clipSha256Hex,
  idempotentClipId,
  isMatchingIdempotentClipObject,
} from "../_lib/clip-identity.js";
import { isPrimaryTeam, resolveSessionTeamId, teamClipManifestKey } from "../_lib/team-context.js";

const MAX_MANIFEST_LENGTH = 64 * 1024;
const MAX_CLIP_BYTES = 25 * 1024 * 1024;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
const SHA256 = /^[a-f0-9]{64}$/i;

function failure(error, status) {
  return authJson({ ok: false, error }, { status });
}

function validIdentifier(value, maxLength) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength
    && value === value.trim() && !CONTROL_CHARACTER.test(value);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const session = await getSessionFromRequest(request, env);
  if (!session) return failure("Authentication required.", 401);
  if (session.role !== "admin") return failure("Admin access is required.", 403);
  const teamId = await resolveSessionTeamId(session, env);
  if (!teamId) return failure("Team access is not configured.", 503);
  if (!env?.SYNC_KV || !env?.CLIPS) return failure("Clip storage is not configured.", 503);

  const params = new URL(request.url).searchParams;
  const sig = params.get("sig");
  const id = params.get("id");
  if (params.getAll("sig").length !== 1 || params.getAll("id").length !== 1
    || !validIdentifier(sig, 400) || !validIdentifier(id, 160)) {
    return failure("A valid clip signature and ID are required.", 400);
  }

  try {
    const raw = await env.SYNC_KV.get(teamClipManifestKey(teamId, sig));
    if (raw === null || raw === undefined) {
      if (await isPrimaryTeam(env, teamId)) {
        const legacy = await env.SYNC_KV.get(`clips:${sig}`);
        if (legacy !== null && legacy !== undefined) {
          return failure("Legacy clip evidence requires manual reconciliation.", 409);
        }
      }
      return failure("Team clip manifest not found.", 404);
    }
    if (typeof raw !== "string" || raw.length > MAX_MANIFEST_LENGTH) {
      return failure("The team clip manifest is invalid or too large.", 409);
    }
    let entries;
    try {
      entries = JSON.parse(raw);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return failure("The team clip manifest is invalid.", 409);
    }
    if (entries && !Array.isArray(entries) && entries.deleted === true) {
      return failure("The team clip manifest is deleted.", 404);
    }
    if (!Array.isArray(entries) || entries.length > 3
      || entries.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry)
        || !validIdentifier(entry.id, 160))
      || new Set(entries.map((entry) => entry.id)).size !== entries.length) {
      return failure("The team clip manifest is invalid or ambiguous.", 409);
    }
    const entry = entries.find((item) => item.id === id);
    if (!entry) return failure("Clip not found in the team manifest.", 404);

    if (typeof entry.idempotencyKey !== "string"
      || !CLIP_IDEMPOTENCY_KEY_PATTERN.test(entry.idempotencyKey)
      || typeof entry.checksum !== "string" || !SHA256.test(entry.checksum)
      || !Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > MAX_CLIP_BYTES
      || typeof entry.contentType !== "string" || !entry.contentType.startsWith("video/")
      || entry.r2key !== canonicalClipR2Key(teamId, id)
      || id !== await idempotentClipId(teamId, sig, entry.idempotencyKey)) {
      return failure("Clip lacks a verifiable team-scoped upload receipt; manual reconciliation is required.", 409);
    }

    const object = await env.CLIPS.get(entry.r2key);
    if (!object || typeof object.arrayBuffer !== "function") {
      return failure("The clip bytes are unavailable.", 409);
    }
    if (!isMatchingIdempotentClipObject(object, entry, teamId, sig)
      || typeof object.version !== "string" || !object.version) {
      return failure("The clip object does not match its upload receipt.", 409);
    }
    const bytes = await object.arrayBuffer();
    if (bytes.byteLength !== entry.size || await clipSha256Hex(bytes) !== entry.checksum.toLowerCase()) {
      return failure("The clip bytes failed the upload receipt checksum.", 409);
    }
    return authJson({
      ok: true,
      observation: {
        sig,
        id,
        manifestChecksum: await clipSha256Hex(new TextEncoder().encode(raw)),
        objectVersion: object.version,
        checksum: entry.checksum.toLowerCase(),
        size: entry.size,
        playOwnershipVerified: false,
        catalogReady: false,
      },
    });
  } catch (error) {
    console.error("Clip migration inspection failed", { errorName: String(error?.name || "Error") });
    return failure("Clip inspection is temporarily unavailable.", 502);
  }
}
