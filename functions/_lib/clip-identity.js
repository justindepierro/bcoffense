// Retry identities are compact and URL/header-safe so they can be stored in
// immutable object keys and metadata.
export const CLIP_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/;

export function canonicalClipR2Key(teamId, id) {
  return `media/teams/${encodeURIComponent(String(teamId || "").trim())}/clips/${encodeURIComponent(String(id || "").trim())}`;
}

export async function clipSha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", value);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function idempotentClipId(teamId, sig, idempotencyKey) {
  const source = JSON.stringify([
    String(teamId || "").trim(),
    String(sig || "").trim(),
    idempotencyKey,
  ]);
  return `idem-${await clipSha256Hex(new TextEncoder().encode(source))}`;
}

export function idempotentClipObjectMetadata(entry, teamId, sig) {
  return {
    teamId: String(teamId || "").trim(),
    mediaSig: String(sig || "").trim(),
    idempotencyKey: String(entry?.idempotencyKey || "").trim(),
    checksum: String(entry?.checksum || "").trim().toLowerCase(),
    size: String(Math.max(0, Number(entry?.size || 0) || 0)),
    contentType: String(entry?.contentType || "").trim(),
  };
}

export function isMatchingIdempotentClipObject(object, expected, teamId, sig) {
  if (!object || !expected) return false;
  const metadata = object.customMetadata || {};
  const expectedMetadata = idempotentClipObjectMetadata(expected, teamId, sig);
  return Number(object.size || 0) === Number(expected.size || 0) &&
    String(metadata.teamId || "").trim() === expectedMetadata.teamId &&
    String(metadata.mediaSig || "").trim() === expectedMetadata.mediaSig &&
    String(metadata.idempotencyKey || "").trim() === expectedMetadata.idempotencyKey &&
    String(metadata.checksum || "").trim().toLowerCase() === expectedMetadata.checksum &&
    String(metadata.size || "").trim() === expectedMetadata.size &&
    String(metadata.contentType || "").trim() === expectedMetadata.contentType &&
    String(object.httpMetadata?.contentType || "").trim() === expectedMetadata.contentType;
}
