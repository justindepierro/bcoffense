// functions/clips/manifest.js — Play video clip manifest API (Cloudflare R2 + KV)
//   GET    /clips/manifest?sig=<playSig>            → list clips for a play (any authed role)
//   POST   /clips/manifest?sig=<playSig>            → upload a clip (admin/coach only)
//   DELETE /clips/manifest?sig=<playSig>&id=<id>    → delete a clip (admin/coach only)
//
// Blobs live in the CLIPS R2 bucket. New writes use an exact, team-scoped
// immutable key; older `clips/<uuid>` objects are recovery evidence. A
// per-play manifest is stored in SYNC_KV under a team-scoped key, with a
// primary-team legacy fallback during the transition.

import { authJson } from "../_lib/auth.js";
import {
  CLIP_IDEMPOTENCY_KEY_PATTERN,
  canonicalClipR2Key,
  clipSha256Hex,
  idempotentClipId,
  idempotentClipObjectMetadata,
  isMatchingIdempotentClipObject,
} from "../_lib/clip-identity.js";
import { getMediaAccess, getStaffWriteAccess } from "../_lib/media-access.js";
import { ClipWriterCoordinationError, withLegacyClipWriter } from "../_lib/clip-legacy-writer.js";
import { readTeamClipManifest, writeTeamClipManifest } from "../_lib/team-workspace.js";
import {
  SeasonMediaError, assertSeasonMediaWriteCurrent, authorizeSeasonMediaWrite, commitSeasonClipManifest,
} from "../_lib/season-media.js";

const MAX_CLIP_BYTES = 25 * 1024 * 1024; // 25 MiB hard cap per clip
const MAX_CLIPS_PER_PLAY = 3;
const MAX_SIG_LENGTH = 400;
const MAX_LABEL_LENGTH = 120;

function getClipBucket(env) {
  return env && env.CLIPS;
}

function requireClipBucket(env) {
  const bucket = getClipBucket(env);
  if (!bucket) throw new Error("Clip storage (R2) is not configured.");
  return bucket;
}

function getManifestStore(env) {
  const store = env && env.SYNC_KV;
  if (!store) throw new Error("Clip manifest storage (KV) is not configured.");
  return store;
}

function normalizeSig(value) {
  return String(value || "").trim();
}

function isValidSig(sig) {
  return Boolean(sig) && sig.length <= MAX_SIG_LENGTH;
}

function isReplaceOnlySig(sig) {
  return String(sig || "").trim().startsWith("signals/");
}

function readIdempotencyKey(request) {
  const key = String(request.headers.get("X-BC-Idempotency-Key") || "").trim();
  if (!key) return { key: "", valid: true };
  return { key, valid: CLIP_IDEMPOTENCY_KEY_PATTERN.test(key) };
}

function isMatchingIdempotentClipEntry(entry, expected) {
  return Boolean(
    entry && expected &&
    String(entry.id || "").trim() === String(expected.id || "").trim() &&
    String(entry.r2key || "").trim() === String(expected.r2key || "").trim() &&
    String(entry.idempotencyKey || "").trim() === String(expected.idempotencyKey || "").trim() &&
    String(entry.checksum || "").trim().toLowerCase() === String(expected.checksum || "").trim().toLowerCase() &&
    Number(entry.size || 0) === Number(expected.size || 0) &&
    String(entry.contentType || "").trim() === String(expected.contentType || "").trim()
  );
}

async function putIdempotentClipOnce(bucket, entry, teamId, sig, buffer) {
  // R2's conditional PUT is the binary commit guard. A second tab may race us
  // to the same deterministic key, but it can never overwrite the first
  // bytes. The subsequent HEAD is deliberately strict: a known object only
  // becomes reusable when it proves the same team, media signature, retry
  // key, body hash, size, and content type.
  const stored = await bucket.put(entry.r2key, buffer, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: entry.contentType },
    customMetadata: idempotentClipObjectMetadata(entry, teamId, sig),
  });
  const object = await bucket.head(entry.r2key);
  return {
    created: Boolean(stored),
    object,
    matches: isMatchingIdempotentClipObject(object, entry, teamId, sig),
  };
}

// Preserve the observed preimage before hiding entries; KV reads are not a
// transactional season snapshot, and legacy pointers do not prove ownership.
async function retainClipManifestBeforeRemoval(bucket, teamId, sig, entries, legacy) {
  if (!entries.length) return;
  const body = JSON.stringify({
    version: 1,
    teamId,
    sig,
    legacy,
    capturedAt: new Date().toISOString(),
    entries,
  });
  const bytes = new TextEncoder().encode(body);
  const signatureHash = await clipSha256Hex(new TextEncoder().encode(sig));
  const key = `media/teams/${encodeURIComponent(teamId)}/clip-manifest-history/${signatureHash}/${crypto.randomUUID()}.json`;
  const stored = await bucket.put(key, bytes, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: "application/json" },
    customMetadata: { checksum: await clipSha256Hex(bytes) },
  });
  if (!stored) throw new Error("Clip manifest recovery evidence could not be saved.");
}

async function readManifest(store, env, teamId, sig, lease) {
  const manifest = await readTeamClipManifest(store, env, teamId, sig);
  if (lease?.seasonContext) {
    if (manifest.revision === undefined) throw new SeasonMediaError("The video season changed during upload.");
    lease.expectedClipRevision = manifest.revision;
  }
  return manifest;
}

function publicClip(entry) {
  return {
    id: entry.id,
    label: entry.label || "",
    contentType: entry.contentType || "video/mp4",
    size: entry.size || 0,
    duration: entry.duration || 0,
    uploadedAt: entry.uploadedAt || "",
    uploadedBy: entry.uploadedBy || "",
  };
}

function decodeLabel(raw) {
  if (!raw) return "";
  let value = String(raw);
  try {
    value = decodeURIComponent(value);
  } catch (_err) {
    /* keep raw on malformed encoding */
  }
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
}

async function listClips(context) {
  const url = new URL(context.request.url);
  const sig = normalizeSig(url.searchParams.get("sig"));
  if (!isValidSig(sig)) {
    return authJson({ ok: false, error: "A valid play signature is required." }, { status: 400 });
  }
  const access = await getMediaAccess(context, "clip", sig);
  if (!access.ok) return authJson({ ok: false, error: access.error }, { status: access.status });
  const store = getManifestStore(context.env);
  const { entries } = await readManifest(store, context.env, access.teamId, sig);
  return authJson({ ok: true, clips: entries.map(publicClip) });
}

async function uploadClip(context) {
  const access = await getStaffWriteAccess(context);
  if (!access.ok) return authJson({ ok: false, error: access.error, ...(access.code ? { code: access.code } : {}) }, { status: access.status });
  return runClipMutation(context, access, "upload", (lease) =>
    uploadClipWithLease(context, access, lease));
}

async function uploadClipWithLease(context, access, lease) {
  const url = new URL(context.request.url);
  const sig = normalizeSig(url.searchParams.get("sig"));
  if (!isValidSig(sig)) {
    return authJson({ ok: false, error: "A valid play signature is required." }, { status: 400 });
  }

  const contentType = (context.request.headers.get("Content-Type") || "").split(";")[0].trim();
  if (!contentType.startsWith("video/")) {
    return authJson({ ok: false, error: "Clip must be a video file." }, { status: 415 });
  }

  const contentLength = Number(context.request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_CLIP_BYTES) {
    return authJson(
      { ok: false, error: "Clip is larger than the 25 MiB limit." },
      { status: 413 },
    );
  }

  const idempotency = readIdempotencyKey(context.request);
  if (!idempotency.valid || (lease.seasonContext && !idempotency.key)) {
    return authJson({ ok: false, error: "Clip upload retry identity is invalid." }, { status: 400 });
  }

  const store = getManifestStore(context.env);
  const { entries, legacy: legacyManifest } = await readManifest(store, context.env, access.teamId, sig, lease);
  const replaceExisting = isReplaceOnlySig(sig);
  if (!idempotency.key && !replaceExisting && entries.length >= MAX_CLIPS_PER_PLAY) {
    return authJson(
      { ok: false, error: `This play already has the maximum of ${MAX_CLIPS_PER_PLAY} clips.` },
      { status: 409 },
    );
  }

  const buffer = await context.request.arrayBuffer();
  if (!buffer.byteLength) {
    return authJson({ ok: false, error: "Clip file is empty." }, { status: 400 });
  }
  if (buffer.byteLength > MAX_CLIP_BYTES) {
    return authJson(
      { ok: false, error: "Clip is larger than the 25 MiB limit." },
      { status: 413 },
    );
  }

  const bucket = requireClipBucket(context.env);
  const id = idempotency.key
    ? await idempotentClipId(access.teamId, sig, idempotency.key)
    : crypto.randomUUID();
  const r2key = canonicalClipR2Key(access.teamId, id);
  const label = decodeLabel(context.request.headers.get("X-Clip-Label"));
  const durationHeader = Number(context.request.headers.get("X-Clip-Duration") || 0);

  const entry = {
    id,
    r2key,
    label,
    contentType,
    size: buffer.byteLength,
    duration: Number.isFinite(durationHeader) && durationHeader > 0 ? Math.round(durationHeader) : 0,
    uploadedAt: new Date().toISOString(),
    uploadedBy: access.session.username,
    ...(idempotency.key ? {
      idempotencyKey: idempotency.key,
      checksum: await clipSha256Hex(buffer),
    } : {}),
  };
  if (!idempotency.key) {
    if (replaceExisting) {
      await retainClipManifestBeforeRemoval(bucket, access.teamId, sig, entries, legacyManifest);
    }
    await bucket.put(r2key, buffer, {
      httpMetadata: { contentType },
    });
    await writeTeamClipManifest(store, access.teamId, sig, replaceExisting ? [entry] : [...entries, entry], lease);
    return authJson({ ok: true, clip: publicClip(entry) });
  }

  // A key is not enough authority to reuse a media object. Read and hash the
  // replay body first, then require the manifest and immutable R2 object to
  // prove the same team, signature, key, bytes, size, and content type.
  const prior = entries.find((item) => String(item?.idempotencyKey || "").trim() === idempotency.key);
  if (prior && !isMatchingIdempotentClipEntry(prior, entry)) {
    return authJson({
      ok: false,
      error: "This retry identity belongs to a different clip. Refresh and upload the video again.",
    }, { status: 409 });
  }
  // Group operations can overlap, including a retry after a partially completed
  // copy. Only reuse a verified object on this exact play, under the writer lease.
  if (!prior && !replaceExisting && idempotency.key.startsWith("group-clip-")) {
    for (const item of entries) {
      if (!item?.idempotencyKey || item.checksum !== entry.checksum ||
          item.size !== entry.size || item.contentType !== entry.contentType) continue;
      const expectedId = await idempotentClipId(access.teamId, sig, item.idempotencyKey);
      if (item.id !== expectedId || item.r2key !== canonicalClipR2Key(access.teamId, expectedId)) continue;
      const object = await bucket.head(item.r2key);
      if (isMatchingIdempotentClipObject(object, item, access.teamId, sig)) {
        return authJson({ ok: true, clip: publicClip(item), duplicate: true });
      }
    }
  }
  if (!prior && !replaceExisting && entries.length >= MAX_CLIPS_PER_PLAY) {
    return authJson(
      { ok: false, error: `This play already has the maximum of ${MAX_CLIPS_PER_PLAY} clips.` },
      { status: 409 },
    );
  }

  if (prior) {
    const existingObject = await bucket.head(r2key);
    if (existingObject && !isMatchingIdempotentClipObject(existingObject, entry, access.teamId, sig)) {
      return authJson({
        ok: false,
        error: "This retry identity points to different clip data. Refresh and upload the video again.",
      }, { status: 409 });
    }
    if (existingObject) {
      return authJson({ ok: true, clip: publicClip(prior), idempotent: true });
    }
  }

  if (replaceExisting) {
    await retainClipManifestBeforeRemoval(bucket, access.teamId, sig, entries, legacyManifest);
  }
  const objectWrite = await putIdempotentClipOnce(bucket, entry, access.teamId, sig, buffer);
  if (!objectWrite.matches) {
    if (!objectWrite.object) console.error("Clip storage verification failed:", { mediaId: sig, bytes: buffer?.byteLength });
    return authJson({
      ok: false,
      error: objectWrite.object
        ? "This retry identity points to different clip data. Refresh and upload the video again."
        : "Clip storage could not be verified. Retry safely when the connection is stable.",
    }, { status: objectWrite.object ? 409 : 502 });
  }

  if (prior) {
    // The manifest was already committed, but its exact immutable R2 object
    // disappeared. The conditional recreate above restored only matching bytes.
    return authJson({ ok: true, clip: publicClip(prior), idempotent: true, recovered: true });
  }

  if (objectWrite.created) {
    await writeTeamClipManifest(store, access.teamId, sig, replaceExisting ? [entry] : [...entries, entry], lease);
    return authJson({ ok: true, clip: publicClip(entry) });
  }

  // Another request created this exact object first. It may already have
  // committed the manifest, or it may have stopped after R2. Re-read once and
  // only publish the verified object when no newer incompatible change exists.
  const latest = await readManifest(store, context.env, access.teamId, sig, lease);
  const latestPrior = latest.entries.find((item) => String(item?.idempotencyKey || "").trim() === idempotency.key);
  if (latestPrior) {
    if (!isMatchingIdempotentClipEntry(latestPrior, entry)) {
      return authJson({
        ok: false,
        error: "This retry identity belongs to a different clip. Refresh and upload the video again.",
      }, { status: 409 });
    }
    return authJson({ ok: true, clip: publicClip(latestPrior), idempotent: true });
  }
  if (latest.entries.some((item) => String(item?.id || "").trim() === id)) {
    return authJson({
      ok: false,
      error: "This retry identity conflicts with an existing clip. Refresh and upload the video again.",
    }, { status: 409 });
  }
  if (replaceExisting && latest.entries.length && !latest.legacy) {
    return authJson({
      ok: false,
      error: "This signal clip changed before the retry could finish. Refresh and upload it again.",
    }, { status: 409 });
  }
  if (!replaceExisting && latest.entries.length >= MAX_CLIPS_PER_PLAY) {
    return authJson(
      { ok: false, error: `This play already has the maximum of ${MAX_CLIPS_PER_PLAY} clips.` },
      { status: 409 },
    );
  }

  if (replaceExisting) {
    await retainClipManifestBeforeRemoval(bucket, access.teamId, sig, latest.entries, latest.legacy);
  }
  await writeTeamClipManifest(
    store,
    access.teamId,
    sig,
    replaceExisting ? [entry] : [...latest.entries, entry],
    lease,
  );
  return authJson({ ok: true, clip: publicClip(entry), idempotent: true, recovered: true });
}

async function deleteClip(context) {
  const access = await getStaffWriteAccess(context);
  if (!access.ok) return authJson({ ok: false, error: access.error }, { status: access.status });
  return runClipMutation(context, access, "delete", (lease) =>
    deleteClipWithLease(context, access, lease));
}

async function deleteClipWithLease(context, access, lease) {
  const url = new URL(context.request.url);
  const sig = normalizeSig(url.searchParams.get("sig"));
  const id = normalizeSig(url.searchParams.get("id"));
  if (!isValidSig(sig) || !id) {
    return authJson({ ok: false, error: "A play signature and clip id are required." }, { status: 400 });
  }

  const store = getManifestStore(context.env);
  const { entries, legacy: legacyManifest } = await readManifest(store, context.env, access.teamId, sig, lease);
  const target = entries.find((entry) => entry.id === id);
  if (!target) {
    return authJson({ ok: false, error: "Clip not found." }, { status: 404 });
  }

  const remaining = entries.filter((entry) => entry.id !== id);
  const bucket = requireClipBucket(context.env);
  await retainClipManifestBeforeRemoval(bucket, access.teamId, sig, entries, legacyManifest);
  await writeTeamClipManifest(store, access.teamId, sig, remaining, lease);
  return authJson({ ok: true, clips: remaining.map(publicClip) });
}

async function runClipMutation(context, access, operation, run) {
  const { env, request } = context;
  const teamId = access.teamId;
  try {
    const sig = normalizeSig(new URL(request.url).searchParams.get("sig"));
    if (!isValidSig(sig)) return authJson({ ok: false, error: "A valid play signature is required." }, { status: 400 });
    const seasonContext = await authorizeSeasonMediaWrite(request, env, access, sig);
    if (seasonContext) {
      const lease = {
        active: true, teamId, writeId: crypto.randomUUID(), seasonContext,
        expectedClipRevision: undefined,
        async commit(target, entries) {
          if (!lease.active || target !== sig || lease.expectedClipRevision === undefined) {
            throw new SeasonMediaError("The video write is no longer active.");
          }
          lease.expectedClipRevision = await commitSeasonClipManifest(
            env, seasonContext, sig, entries, lease.expectedClipRevision,
          );
        },
      };
      try {
        const response = await run(lease);
        if (response.ok) {
          // The video is already committed; a later team publish is harmless.
          await assertSeasonMediaWriteCurrent(env, seasonContext, {
            mediaId: sig, clipRevision: lease.expectedClipRevision, allowWorkspaceAdvance: true,
          });
        }
        return response;
      } finally {
        lease.active = false;
      }
    }
    return await withLegacyClipWriter(env, teamId, operation, run);
  } catch (error) {
    if (error instanceof SeasonMediaError) {
      return authJson({ ok: false, error: error.message, code: error.code }, { status: error.status });
    }
    if (error?.code === "BC_CLIP_LEGACY_WRITE_FROZEN") {
      return authJson({ ok: false, error: error.message, code: error.code }, { status: 409 });
    }
    if (!(error instanceof ClipWriterCoordinationError)) throw error;
    console.error("Clip write coordination failed:", error);
    return authJson({ ok: false, error: "Video changes could not be saved. Keep this device and retry when the service is available." }, { status: 503 });
  }
}

export async function onRequestGet(context) {
  try {
    return await listClips(context);
  } catch (error) {
    if (!(error instanceof SeasonMediaError)) throw error;
    return authJson({ ok: false, error: error.message, code: error.code }, { status: error.status });
  }
}

export async function onRequestPost(context) {
  return uploadClip(context);
}

export async function onRequestDelete(context) {
  return deleteClip(context);
}
