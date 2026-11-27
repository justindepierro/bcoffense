// POST /images/batch-manifest { sigs } — current diagram metadata in one trip.

import { authJson } from "../_lib/auth.js";
import {
  imageManifestAvailability,
  publicImageManifest,
  readImageManifests,
} from "../_lib/image-media.js";
import { getMediaPrincipal } from "../_lib/media-access.js";
import { releaseAllowsDiagram } from "../_lib/player-release.js";

const MAX_SIG_LENGTH = 512;
const MAX_BATCH_SIGS = 100;

function normalizeSig(value) { return String(value || "").trim(); }
function isValidSig(sig) { return Boolean(sig) && sig.length <= MAX_SIG_LENGTH; }

export async function onRequestPost(context) {
  const bucket = context.env && context.env.CLIPS;
  if (!bucket) return authJson({ ok: false, error: "Image storage is not configured." }, { status: 503 });
  let body = null;
  try { body = await context.request.json(); } catch (_err) { /* invalid body becomes empty */ }
  const sigs = [...new Set((Array.isArray(body?.sigs) ? body.sigs : []).map(normalizeSig).filter(isValidSig))]
    .slice(0, MAX_BATCH_SIGS);
  const principal = await getMediaPrincipal(context.request, context.env);
  if (!principal.ok) return authJson({ ok: false, error: principal.error }, { status: principal.status });
  const allowedSigs = principal.session?.role === "player"
    ? sigs.filter((sig) => releaseAllowsDiagram(principal.release, sig))
    : sigs;
  if (!context.env?.DB) {
    return authJson({ ok: false, error: "Image manifest database is not configured." }, { status: 503 });
  }
  let currentManifests;
  try {
    currentManifests = await readImageManifests(context.env, principal.teamId, allowedSigs);
  } catch (err) {
    console.error("Unable to read image manifests:", err);
    return authJson({ ok: false, error: "Image manifests are temporarily unavailable." }, { status: 503 });
  }
  const manifests = {};
  for (let index = 0; index < allowedSigs.length; index += 4) {
    await Promise.all(allowedSigs.slice(index, index + 4).map(async (sig) => {
      const manifest = currentManifests.get(sig);
      const available = await imageManifestAvailability(bucket, manifest);
      manifests[sig] = publicImageManifest(sig, manifest, { legacy: false, available });
    }));
  }
  return authJson({ ok: true, count: allowedSigs.length, manifests });
}

export async function onRequestGet() {
  return authJson({ ok: false, error: "Use POST with a sigs array." }, { status: 405 });
}
