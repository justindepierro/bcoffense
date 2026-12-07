// Cloud-canonical diagram binary route. New uploads create a versioned R2
// object and atomically switch the current manifest after the object exists.

import { authJson } from "../_lib/auth.js";
import {
  imageManifestAvailability,
  deleteImageManifest,
  imageVersionedR2Key,
  publicImageManifest,
  readLegacyDiagramWriteState,
  resolveImageManifest,
  sha256Hex,
  validateImagePayload,
  writeImageManifest,
  writeSeasonImageManifest,
  deleteSeasonImageManifest,
} from "../_lib/image-media.js";
import { getMediaAccess, getStaffWriteAccess } from "../_lib/media-access.js";
import { SeasonMediaError, assertSeasonMediaWriteCurrent, authorizeSeasonMediaWrite } from "../_lib/season-media.js";
import { DIAGRAM_PREVIEW_MAX_BYTES, DIAGRAM_PREVIEW_TYPES, diagramPreviewKey, isDiagramPreview } from "../_lib/diagram-preview.js";
import { RequestBodyError, readBoundedBodyBytes } from "../_lib/request-body.js";

const MAX_SIG_LENGTH = 512;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
function readSig(request) {
  return (new URL(request.url).searchParams.get("sig") || "").trim();
}

function validSig(sig) { return Boolean(sig) && sig.length <= MAX_SIG_LENGTH; }

async function checkLegacyDiagramWrite(context, teamId, sig, expectedVersion, seasonContext = null, opts = {}) {
  try {
    if (seasonContext) {
      await assertSeasonMediaWriteCurrent(context.env, seasonContext, {
        mediaId: sig, diagramVersion: expectedVersion, allowWorkspaceAdvance: opts.alreadyPublished === true,
      });
      return null;
    }
    const state = await readLegacyDiagramWriteState(context.env, teamId, sig);
    if (state.seasonId !== null) {
      return authJson({
        ok: false, code: "BC_DIAGRAM_SEASON_FENCE_REQUIRED",
        error: "Diagram changes are paused for season safety. Keep this device and ask an administrator for help.",
      }, { status: 409 });
    }
    if (expectedVersion !== undefined && state.pointerVersion !== expectedVersion) {
      return authJson({ ok: false, error: "This diagram changed on another device. Refresh it before trying again." }, { status: 409 });
    }
    return null;
  } catch (error) {
    if (error instanceof SeasonMediaError) {
      return authJson({ ok: false, error: error.message, code: error.code }, { status: error.status });
    }
    console.error("Diagram season check failed:", error);
    return authJson({ ok: false, error: "Diagram season safety could not be checked. Keep this device and retry later." }, { status: 503 });
  }
}

// The immutable object must be readable from the same R2 binding before D1
// advances the player-facing pointer. A failed verification leaves the prior
// approved manifest untouched; the durable browser outbox can retry safely.
async function verifyStoredDiagram(bucket, r2key, expected = {}) {
  const object = await bucket.head(r2key);
  if (!object) return false;
  const metadata = object.customMetadata || {};
  return Number(object.size || 0) === Number(expected.size || 0)
    && String(metadata.teamId || "") === String(expected.teamId || "")
    && String(metadata.mediaId || "") === String(expected.mediaId || "")
    && String(metadata.version || "") === String(expected.version || "")
    && String(metadata.checksum || "").toLowerCase() === String(expected.checksum || "").toLowerCase();
}

export async function onRequestGet(context) {
  const bucket = context.env && context.env.CLIPS;
  if (!bucket) return authJson({ ok: false, error: "Image storage is not configured." }, { status: 503 });
  const sig = readSig(context.request);
  if (!validSig(sig)) return authJson({ ok: false, error: "A valid play media ID is required." }, { status: 400 });
  const access = await getMediaAccess(context, "diagram", sig);
  if (!access.ok) return authJson({ ok: false, error: access.error }, { status: access.status });
  try {
    const resolved = await resolveImageManifest(context.env, bucket, access.teamId, sig);
    const params = new URL(context.request.url).searchParams;
    const expectedVersion = params.get("expectedVersion");
    if (!resolved.manifest || (expectedVersion !== null && expectedVersion !== resolved.manifest.version)) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    }
    if (params.get("preview") === "1" && expectedVersion) {
      // Never make an optional thumbnail failure prevent the authorized
      // original from loading for posts that predate the derivative.
      const preview = await bucket.get(await diagramPreviewKey(access.teamId, sig, resolved.manifest)).catch(() => null);
      const type = preview?.customMetadata?.previewType;
      if (preview?.body && preview.size > 0 && preview.size <= DIAGRAM_PREVIEW_MAX_BYTES &&
          preview.customMetadata?.sourceChecksum === resolved.manifest.checksum && DIAGRAM_PREVIEW_TYPES.has(type)) {
        return diagramResponse(preview, type, resolved.manifest.version, type === "image/png" ? "png192" : "webp192");
      }
    }
    const object = await bucket.get(resolved.manifest.r2key);
    if (!object?.body) {
      return authJson({
        ok: false,
        error: "Diagram binary is unavailable. A coach can restore it from Recovery Upload.",
      }, { status: 404 });
    }
    return diagramResponse(object, resolved.manifest.contentType, resolved.manifest.version);
  } catch (err) {
    console.error("Diagram read failed:", { mediaId: sig, error: String(err?.message || err) });
    return authJson({ ok: false, error: "Diagram could not be loaded." }, { status: 502 });
  }
}

function diagramResponse(object, contentType, version, preview = "") {
  return new Response(object.body, {
    status: 200,
    headers: {
      // Use the verified manifest or preview content type. Never trust
      // historic R2 httpMetadata at response time.
      "Content-Type": contentType,
      "Content-Length": String(object.size),
      "Cache-Control": "private, no-store",
      "Vary": "Cookie",
      "ETag": object.httpEtag || `\"${version}${preview ? `-${preview}` : ""}\"`,
      "X-BC-Media-Version": version,
      ...(preview ? { "X-BC-Diagram-Preview": preview } : {}),
    },
  });
}

// Derivatives never advance the canonical pointer or the workspace. Bind an
// exact successful upload to the still-current season, version and checksum
// before storing a separate immutable preview.
export async function onRequestPost(context) {
  const { request, env } = context;
  const bucket = env?.CLIPS;
  if (!bucket) return authJson({ ok: false, error: "Image storage is not configured." }, { status: 503 });
  const access = await getStaffWriteAccess(context);
  if (!access.ok) return authJson({ ok: false, error: access.error }, { status: access.status });
  const params = new URL(request.url).searchParams;
  const sig = readSig(request);
  const version = params.get("expectedVersion");
  const checksum = request.headers.get("X-BC-Diagram-Checksum");
  if (params.get("preview") !== "1" || !validSig(sig) || !version || version.length > 512 || !/^[0-9a-f]{64}$/.test(checksum || "")) {
    return authJson({ ok: false, error: "An exact diagram version is required." }, { status: 400 });
  }
  if (request.headers.get("X-BC-Expected-Team") !== access.teamId ||
      request.headers.get("X-BC-Expected-Actor") !== (access.session.d1UserId || access.session.username)) {
    return authJson({ ok: false, error: "The team or account changed." }, { status: 409 });
  }
  let seasonId;
  try {
    seasonId = JSON.parse(decodeURIComponent(request.headers.get("X-BC-Expected-Workspace-Season") || ""));
  } catch (_) {
    return authJson({ ok: false, error: "A valid diagram season is required." }, { status: 400 });
  }
  if (seasonId !== null && (typeof seasonId !== "string" || !seasonId || seasonId.length > 512)) {
    return authJson({ ok: false, error: "A valid diagram season is required." }, { status: 400 });
  }
  try {
    const bytes = await readBoundedBodyBytes(request, { maxBytes: DIAGRAM_PREVIEW_MAX_BYTES });
    const type = request.headers.get("Content-Type");
    if (!isDiagramPreview(bytes, type)) {
      return authJson({ ok: false, error: "Use a small static WebP or PNG preview image." }, { status: 415 });
    }
    const { manifest } = await resolveImageManifest(env, bucket, access.teamId, sig);
    const current = await readLegacyDiagramWriteState(env, access.teamId, sig);
    if (manifest?.version !== version || manifest.checksum !== checksum || current.seasonId !== seasonId || current.pointerVersion !== version) {
      return authJson({ ok: false, error: "The approved diagram changed." }, { status: 409 });
    }
    if (bytes.byteLength >= manifest.size) return new Response(null, { status: 204 });
    const key = await diagramPreviewKey(access.teamId, sig, manifest);
    await bucket.put(key, bytes, {
      onlyIf: new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: type },
      customMetadata: { sourceChecksum: checksum, previewType: type },
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof RequestBodyError) return authJson({ ok: false, error: error.message }, { status: error.status });
    console.warn("Diagram preview could not be stored:", String(error?.message || error));
    return authJson({ ok: false, error: "Diagram preview could not be stored." }, { status: 502 });
  }
}

async function putImage(context) {
  const bucket = context.env && context.env.CLIPS;
  if (!bucket) return authJson({ ok: false, error: "Image storage is not configured." }, { status: 503 });
  const access = await getStaffWriteAccess(context);
  if (!access.ok) return authJson({ ok: false, error: access.error, ...(access.code ? { code: access.code } : {}) }, { status: access.status });
  const sig = readSig(context.request);
  if (!validSig(sig)) return authJson({ ok: false, error: "A valid play media ID is required." }, { status: 400 });
  const seasonContext = context.request.headers.has("X-BC-Expected-Workspace-Season")
    ? await authorizeSeasonMediaWrite(context.request, context.env, access, sig) : null;
  const seasonBlocked = await checkLegacyDiagramWrite(context, access.teamId, sig, undefined, seasonContext);
  if (seasonBlocked) return seasonBlocked;
  const declaredContentType = context.request.headers.get("Content-Type") || "";
  const body = await context.request.arrayBuffer();
  if (!body.byteLength) return authJson({ ok: false, error: "Empty image body." }, { status: 400 });
  if (body.byteLength > MAX_IMAGE_BYTES) return authJson({ ok: false, error: "Image exceeds 8 MB limit." }, { status: 413 });
  const validatedImage = validateImagePayload(body, declaredContentType);
  if (!validatedImage.ok) return authJson({ ok: false, error: validatedImage.error }, { status: 415 });
  const contentType = validatedImage.contentType;

  const checksum = await sha256Hex(body);
  const idempotencyKey = (context.request.headers.get("X-BC-Idempotency-Key") || "").trim();
  if (idempotencyKey && idempotencyKey !== checksum) {
    return authJson({ ok: false, error: "Diagram upload checksum did not match its idempotency key." }, { status: 400 });
  }
  const existing = await resolveImageManifest(context.env, bucket, access.teamId, sig);
  const recoveryOnly = context.request.headers.get("X-BC-Recovery-Upload") === "1";
  const matchingExisting = existing.manifest?.checksum === checksum
    && existing.manifest?.contentType === contentType
    && Number(existing.manifest?.size || 0) === body.byteLength;
  if (matchingExisting) {
    const availability = await imageManifestAvailability(bucket, existing.manifest);
    if (availability === true) {
      const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, existing.manifest.version, seasonContext, { alreadyPublished: true });
      if (blocked) return blocked;
      return authJson(publicImageManifest(sig, existing.manifest, {
        idempotent: true,
        available: true,
      }));
    }
    if (availability === false) {
      // A D1 pointer may outlive a deleted R2 object. Restore only the exact
      // same verified bytes at the exact existing immutable key, provided no
      // other writer restored it after the availability check.
      const restored = await bucket.put(existing.manifest.r2key, body, {
        onlyIf: new Headers({ "If-None-Match": "*" }),
        httpMetadata: { contentType: existing.manifest.contentType },
        customMetadata: {
          teamId: access.teamId,
          mediaId: sig,
          version: existing.manifest.version,
          checksum,
          restoredAt: new Date().toISOString(),
        },
      });
      if (!restored) {
        return authJson({
          ok: false,
          error: "The diagram file changed during recovery. Refresh it before trying again.",
        }, { status: 409 });
      }
      const verified = await verifyStoredDiagram(bucket, existing.manifest.r2key, {
        size: restored?.size || body.byteLength,
        teamId: access.teamId,
        mediaId: sig,
        version: existing.manifest.version,
        checksum,
      }).catch(() => false);
      if (!verified) {
        console.error("Diagram restore verification failed:", { mediaId: sig, r2key: existing.manifest.r2key });
        return authJson({
          ok: false,
          error: "Diagram restore could not be verified yet. Retry safely from a device with the original diagram.",
        }, { status: 502 });
      }
      const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, existing.manifest.version, seasonContext, { alreadyPublished: true });
      if (blocked) return blocked;
      return authJson(publicImageManifest(sig, existing.manifest, {
        idempotent: true,
        recovered: true,
        available: true,
      }));
    }
    return authJson({
      ok: false,
      error: "Diagram storage could not be verified. Retry safely before replacing this diagram.",
    }, { status: 502 });
  }
  if (recoveryOnly && existing.manifest) {
    // Recovery Upload is intentionally not a replacement workflow. If a
    // surviving browser copy differs from the missing immutable object, keep
    // the D1 pointer untouched and make the coach choose an explicit editor
    // replacement instead. That prevents a broad recovery scan from silently
    // changing a published play just because it found an older local blob.
    const availability = await imageManifestAvailability(bucket, existing.manifest);
    if (availability === null) {
      return authJson({
        ok: false,
        error: "Diagram storage could not be verified. Retry Recovery Upload safely before replacing this diagram.",
      }, { status: 502 });
    }
    return authJson({
      ok: false,
      error: availability
        ? "Recovery Upload will not replace an existing cloud diagram. Open the play editor to intentionally replace it."
        : "This local diagram does not match the missing cloud file. Recovery Upload restores exact matches only; open the play editor to intentionally replace it.",
      current: publicImageManifest(sig, existing.manifest, { available: availability }),
    }, { status: 409 });
  }
  const expectedHeader = context.request.headers.get("X-BC-Expected-Version");
  const expectedVersion = existing.manifest?.version || "";
  // A client that already knows a version can be rejected before we create an
  // immutable candidate object. Older clients still receive safe server-side
  // compare-and-swap using the version observed in this request.
  if (expectedHeader !== null && String(expectedHeader).trim() !== expectedVersion) {
    return authJson({
      ok: false,
      error: "This diagram changed on another device. Refresh it before replacing it.",
      current: publicImageManifest(sig, existing.manifest),
    }, { status: 409 });
  }

  const version = crypto.randomUUID();
  const r2key = imageVersionedR2Key(access.teamId, sig, version);
  const uploadedAt = new Date().toISOString();
  const object = await bucket.put(r2key, body, {
    httpMetadata: { contentType },
    customMetadata: { teamId: access.teamId, mediaId: sig, version, checksum },
  });
  const stored = await verifyStoredDiagram(bucket, r2key, {
    size: object?.size || body.byteLength,
    teamId: access.teamId,
    mediaId: sig,
    version,
    checksum,
  }).catch(() => false);
  if (!stored) {
    console.error("Diagram upload verification failed:", { mediaId: sig, r2key, expectedSize: object?.size || body.byteLength });
    return authJson({
      ok: false,
      error: "Diagram upload could not be verified yet. The previous approved diagram remains active; retry safely.",
    }, { status: 502 });
  }
  const manifest = {
    version,
    r2key,
    size: object?.size || body.byteLength,
    contentType,
    checksum,
    uploadedAt,
    uploadedBy: access.session.username,
  };
  try {
    const commit = seasonContext
      ? await writeSeasonImageManifest(context.env, access.teamId, sig, manifest, {
        origin: { teamId: access.teamId, seasonId: seasonContext.seasonId },
        expectedWorkspaceRevision: seasonContext.workspaceRevision, expectedVersion: expectedVersion || null,
      })
      : await writeImageManifest(context.env, access.teamId, sig, manifest, { expectedVersion });
    if (!commit.committed) {
      const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, undefined, seasonContext);
      if (blocked) return blocked;
      const current = await resolveImageManifest(context.env, bucket, access.teamId, sig);
      return authJson({
        ok: false,
        error: "This diagram changed on another device. Refresh it before replacing it.",
        current: publicImageManifest(sig, current.manifest),
      }, { status: 409 });
    }
  } catch (error) {
    const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, undefined, seasonContext);
    if (blocked) return blocked;
    console.error("Diagram manifest update failed:", error);
    return authJson({ ok: false, error: "Diagram saved but its cloud manifest could not be updated. Retry safely." }, { status: 502 });
  }
  return authJson(publicImageManifest(sig, manifest));
}

async function deleteImage(context) {
  if (!context.env?.CLIPS) return authJson({ ok: false, error: "Image storage is not configured." }, { status: 503 });
  const access = await getStaffWriteAccess(context);
  if (!access.ok) return authJson({ ok: false, error: access.error }, { status: access.status });
  const sig = readSig(context.request);
  if (!validSig(sig)) return authJson({ ok: false, error: "A valid play media ID is required." }, { status: 400 });
  const seasonContext = context.request.headers.has("X-BC-Expected-Workspace-Season")
    ? await authorizeSeasonMediaWrite(context.request, context.env, access, sig) : null;
  const seasonBlocked = await checkLegacyDiagramWrite(context, access.teamId, sig, undefined, seasonContext);
  if (seasonBlocked) return seasonBlocked;
  const bucket = context.env.CLIPS;
  const current = await resolveImageManifest(context.env, bucket, access.teamId, sig);
  if (!current.manifest) {
    const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, null, seasonContext);
    if (blocked) return blocked;
    return authJson({ ok: true, sig, published: false, idempotent: true });
  }
  const expectedHeader = context.request.headers.get("X-BC-Expected-Version");
  if (expectedHeader === null || String(expectedHeader).trim() !== current.manifest.version) {
    return authJson({
      ok: false,
      error: "This diagram changed on another device. Refresh it before removing it.",
      current: publicImageManifest(sig, current.manifest),
    }, { status: 409 });
  }
  // Remove only the public pointer. The immutable R2 version stays available
  // to admin recovery/audit tooling until an explicit retention cleanup; a
  // diagram delete must never erase the last known-good binary inline.
  let removed;
  try {
    removed = seasonContext
      ? await deleteSeasonImageManifest(context.env, access.teamId, sig, {
        origin: { teamId: access.teamId, seasonId: seasonContext.seasonId },
        expectedWorkspaceRevision: seasonContext.workspaceRevision, expectedVersion: current.manifest.version,
      })
      : await deleteImageManifest(context.env, access.teamId, sig, { expectedVersion: current.manifest.version });
  } catch (error) {
    const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, undefined, seasonContext);
    if (blocked) return blocked;
    console.error("Diagram manifest deletion failed:", error);
    return authJson({ ok: false, error: "Diagram removal could not be completed. Retry safely." }, { status: 503 });
  }
  if (!removed.committed) {
    const latest = await resolveImageManifest(context.env, bucket, access.teamId, sig);
    // Another delete already reached the desired final state. Treat it as an
    // idempotent success rather than forcing the coach through a conflict UI.
    if (!latest.manifest) {
      const blocked = await checkLegacyDiagramWrite(context, access.teamId, sig, null, seasonContext);
      if (blocked) return blocked;
      return authJson({ ok: true, sig, published: false, idempotent: true });
    }
    return authJson({
      ok: false,
      error: "This diagram changed on another device. Refresh it before removing it.",
      current: publicImageManifest(sig, latest.manifest),
    }, { status: 409 });
  }
  return authJson({ ok: true, sig, published: false, deletedVersion: current.manifest.version });
}

async function runDiagramMutation(context, operation) {
  try {
    return await operation(context);
  } catch (error) {
    if (!(error instanceof SeasonMediaError)) throw error;
    return authJson({ ok: false, error: error.message, code: error.code }, { status: error.status });
  }
}

export async function onRequestPut(context) {
  return runDiagramMutation(context, putImage);
}

export async function onRequestDelete(context) {
  return runDiagramMutation(context, deleteImage);
}
