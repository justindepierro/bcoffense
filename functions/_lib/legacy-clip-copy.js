import { canonicalClipR2Key, clipSha256Hex } from "./clip-identity.js";

const MAX_LEGACY_CLIP_BYTES = 25 * 1024 * 1024;

// Byte equality preserves the observed source; it does not establish ownership.
export async function copyLegacyClip(bucket, { teamId, id, sourceKey, contentType, kind }) {
  const source = await bucket.get(sourceKey);
  if (!source || typeof source.arrayBuffer !== "function" ||
      !Number.isSafeInteger(source.size) || source.size <= 0 ||
      source.size > MAX_LEGACY_CLIP_BYTES || typeof source.etag !== "string" || !source.etag) {
    throw new Error("Legacy clip bytes or source version are unavailable or too large.");
  }
  const bytes = await source.arrayBuffer();
  if (bytes.byteLength !== source.size) throw new Error("Legacy clip size changed during copy.");
  const checksum = await clipSha256Hex(bytes);
  const r2key = canonicalClipR2Key(teamId, id);
  const type = source.httpMetadata?.contentType || contentType || "video/mp4";
  await bucket.put(r2key, bytes, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: type },
    customMetadata: { migratedFrom: sourceKey, legacyEtag: source.etag, legacyId: id, kind, checksum },
  });
  const verified = await bucket.get(r2key);
  const metadata = verified?.customMetadata || {};
  if (!verified || typeof verified.arrayBuffer !== "function" ||
      verified.size !== source.size || metadata.migratedFrom !== sourceKey ||
      metadata.legacyId !== id || metadata.kind !== kind ||
      (kind === "play-clip" && metadata.legacyEtag !== source.etag) ||
      (metadata.legacyEtag && metadata.legacyEtag !== source.etag) ||
      (metadata.checksum && metadata.checksum !== checksum) ||
      verified.httpMetadata?.contentType !== type) {
    throw new Error("Canonical clip destination does not match the observed legacy source.");
  }
  const copied = await verified.arrayBuffer();
  if (copied.byteLength !== source.size || await clipSha256Hex(copied) !== checksum) {
    throw new Error("Canonical clip bytes do not match the observed legacy source.");
  }
  return { r2key, size: verified.size, contentType: type };
}
