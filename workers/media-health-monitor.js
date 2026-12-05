// Hourly server-side media health monitor. It never repairs or deletes media;
// it records the exact state so staff only see actionable discrepancies.

import { getPrimaryTeamId, teamClipManifestPrefix } from "../functions/_lib/team-context.js";
import { readTeamClipManifest } from "../functions/_lib/team-workspace.js";
import { compareTutorialInventory, TUTORIAL_SCAN_LIMIT } from "../functions/_lib/tutorial-inventory.js";

const MAX_OBJECTS = 5000;
const R2_PAGE_SIZE = 1000;
const KV_PAGE_SIZE = 1000;
const LEGACY_CLIP_MANIFEST_PREFIX = "clips:";
const LEGACY_CLIP_PREFIX = "clips/";
const LEGACY_DIAGRAM_PREFIXES = ["media/plays/", "images/"];
const STUCK_UPLOAD_SECONDS = 15 * 60;
const CANONICAL_ORPHAN_RETENTION_SECONDS = 7 * 24 * 60 * 60;

function teamPrefix(teamId) {
  return `media/teams/${encodeURIComponent(String(teamId || "").trim())}/`;
}

function decodeComponent(value) {
  try { return decodeURIComponent(value); } catch (_err) { return ""; }
}

function legacyDiagramKind(key) {
  const value = String(key || "");
  if (value.startsWith("media/plays/") || value.startsWith("images/play:")) return "legacy-canonical-key";
  if (value.startsWith("images/") && value.slice("images/".length).includes("|")) return "legacy-content";
  return "legacy-signature";
}

async function listR2(bucket, prefixes) {
  const objects = [];
  let truncated = false;
  for (const prefix of prefixes) {
    let cursor;
    do {
      const remaining = MAX_OBJECTS - objects.length;
      if (remaining <= 0) return { objects, truncated: true };
      const page = await bucket.list({
        prefix,
        cursor,
        limit: Math.min(R2_PAGE_SIZE, remaining),
        include: ["customMetadata"],
      });
      objects.push(...(page.objects || []));
      cursor = page.truncated ? page.cursor : undefined;
      if (page.truncated && !cursor) truncated = true;
    } while (cursor && objects.length < MAX_OBJECTS);
  }
  return { objects, truncated: truncated || objects.length >= MAX_OBJECTS };
}

async function listManifestSigs(store, teamId, includeLegacy) {
  const values = [];
  let truncated = false;
  const prefixes = [
    { value: teamClipManifestPrefix(teamId), encoded: true },
    ...(includeLegacy ? [{ value: LEGACY_CLIP_MANIFEST_PREFIX, encoded: false }] : []),
  ];
  for (const prefix of prefixes) {
    let cursor;
    do {
      const remaining = MAX_OBJECTS - values.length;
      if (remaining <= 0) return { sigs: [...new Set(values)], truncated: true };
      const page = await store.list({ prefix: prefix.value, cursor, limit: Math.min(KV_PAGE_SIZE, remaining) });
      (page.keys || []).forEach((key) => {
        const raw = String(key?.name || "").slice(prefix.value.length);
        const sig = prefix.encoded ? decodeComponent(raw) : raw;
        if (sig) values.push(sig);
      });
      cursor = page.list_complete === false ? page.cursor : undefined;
      if (page.list_complete === false && !cursor) truncated = true;
    } while (cursor && values.length < MAX_OBJECTS);
  }
  return { sigs: [...new Set(values)], truncated };
}

async function readClipManifestHealth(store, env, teamId, sigs) {
  const rows = [];
  let cursor = 0;
  async function worker() {
    while (cursor < sigs.length) {
      const sig = sigs[cursor++];
      const resolved = await readTeamClipManifest(store, env, teamId, sig);
      const entries = Array.isArray(resolved.entries) ? resolved.entries : [];
      if (entries.length) rows.push({ sig, legacy: Boolean(resolved.legacy), entries });
    }
  }
  await Promise.all(Array.from({ length: Math.min(12, Math.max(1, sigs.length)) }, worker));
  return rows;
}

async function readArchivedDiagramKeys(db, teamId, objects) {
  const keys = [...new Set(objects.map((object) => String(object?.key || "")).filter(Boolean))];
  const retained = new Set();
  for (let index = 0; index < keys.length; index += 80) {
    const batch = keys.slice(index, index + 80);
    const rows = await db.prepare(
      `SELECT DISTINCT r2_key FROM team_season_diagrams
       WHERE team_id = ? AND r2_key IN (${batch.map(() => "?").join(",")})`,
    ).bind(teamId, ...batch).all();
    if (!rows?.success || !Array.isArray(rows.results)) {
      throw new Error("Archived diagram references could not be checked.");
    }
    rows.results.forEach((row) => retained.add(String(row.r2_key || "")));
  }
  return retained;
}

async function syncCanonicalOrphanCandidates(db, teamId, keys, scannedAt, scanComplete) {
  // A partial R2 listing can never prove that a key is orphaned or restored.
  // Leave the ledger untouched until a complete scan is available.
  if (!scanComplete) return { pendingCount: 0, eligibleCount: 0, tracked: false };
  const uniqueKeys = [...new Set(keys.map((key) => String(key || "")).filter(Boolean))];
  for (const r2Key of uniqueKeys) {
    await db.prepare(
      `INSERT INTO media_cleanup_candidates (team_id, r2_key, first_seen_at, last_seen_at, scan_count, status)
       SELECT ?, ?, ?, ?, 1, 'pending'
       WHERE NOT EXISTS (
         SELECT 1 FROM team_season_diagrams WHERE team_id = ? AND r2_key = ?
       )
       ON CONFLICT(team_id, r2_key) DO UPDATE SET
         last_seen_at = excluded.last_seen_at,
         scan_count = media_cleanup_candidates.scan_count + 1,
         status = 'pending'`,
    ).bind(teamId, r2Key, scannedAt, scannedAt, teamId, r2Key).run();
  }
  // If a future scan finds the key referenced again, it is no longer a
  // deletion candidate. Preserve the record as audit history, never erase it.
  await db.prepare(
    `UPDATE media_cleanup_candidates
       SET status = 'resolved'
       WHERE team_id = ? AND status = 'pending'
         AND (last_seen_at < ? OR EXISTS (
           SELECT 1 FROM team_season_diagrams AS archived
           WHERE archived.team_id = media_cleanup_candidates.team_id
             AND archived.r2_key = media_cleanup_candidates.r2_key
         ))`,
  ).bind(teamId, scannedAt).run();
  const counts = await db.prepare(
    `SELECT
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
       SUM(CASE WHEN status = 'pending' AND first_seen_at <= ? THEN 1 ELSE 0 END) AS eligible_count
       FROM media_cleanup_candidates WHERE team_id = ?`,
  ).bind(scannedAt - CANONICAL_ORPHAN_RETENTION_SECONDS, teamId).first();
  return {
    pendingCount: Number(counts?.pending_count || 0) || 0,
    eligibleCount: Number(counts?.eligible_count || 0) || 0,
    tracked: true,
  };
}

async function readTutorialHealth(db, teamId, streamScan, now) {
  if (!streamScan.available) return streamScan;
  try {
    const result = await db.prepare(
      "SELECT stream_uid, media_id, label, status, updated_at FROM team_tutorial_videos WHERE team_id = ? ORDER BY created_at LIMIT ?",
    ).bind(teamId, TUTORIAL_SCAN_LIMIT + 1).all();
    if (!result?.success || !Array.isArray(result.results)) {
      throw new Error("Tutorial pointers could not be read.");
    }
    const assets = streamScan.assets.filter((asset) => asset.creator === teamId)
      .map((asset) => ({ uid: asset.id, meta: asset.meta }));
    return { available: true, ...compareTutorialInventory(teamId, result.results, assets, streamScan.complete, now) };
  } catch (error) {
    console.error("Scheduled tutorial pointer scan failed:", error);
    return { available: false, reason: "Tutorial pointers could not be checked." };
  }
}

async function runTeamHealth(env, teamId, includeLegacy, streamScan) {
  const startedAt = Math.floor(Date.now() / 1000);
  const diagramPrefix = `${teamPrefix(teamId)}plays/`;
  const clipPrefix = `${teamPrefix(teamId)}clips/`;
  const [pointers, diagramList, legacyDiagramList, clipList, manifestList, release, pendingUploads, stuckUploads] = await Promise.all([
    env.DB.prepare("SELECT media_id, r2_key, checksum FROM team_media_manifests WHERE team_id = ? AND kind = 'diagram'").bind(teamId).all(),
    listR2(env.CLIPS, [diagramPrefix]),
    includeLegacy ? listR2(env.CLIPS, LEGACY_DIAGRAM_PREFIXES) : Promise.resolve({ objects: [], truncated: false }),
    listR2(env.CLIPS, [clipPrefix, ...(includeLegacy ? [LEGACY_CLIP_PREFIX] : [])]),
    listManifestSigs(env.SYNC_KV, teamId, includeLegacy),
    env.DB.prepare("SELECT updated_at FROM team_player_release_current WHERE team_id = ? LIMIT 1").bind(teamId).first(),
    env.DB.prepare(
      "SELECT id, kind, target_key, state, attempts, queued_at, updated_at, last_error FROM team_media_upload_receipts WHERE team_id = ? AND state != 'completed' ORDER BY updated_at ASC LIMIT 100",
    ).bind(teamId).all(),
    env.DB.prepare(
      "SELECT id, kind, target_key, state, attempts, queued_at, updated_at, last_error FROM team_media_upload_receipts WHERE team_id = ? AND (state = 'blocked' OR (state = 'retrying' AND updated_at <= ?)) ORDER BY updated_at ASC LIMIT 100",
    ).bind(teamId, startedAt - STUCK_UPLOAD_SECONDS).all(),
  ]);
  if (!pointers?.success || !Array.isArray(pointers.results)) {
    throw new Error("Current diagram references could not be checked.");
  }
  const clipManifests = await readClipManifestHealth(env.SYNC_KV, env, teamId, manifestList.sigs);
  const diagramObjectByKey = new Map((diagramList.objects || []).map((object) => [String(object.key || ""), object]));
  const pointerKeys = await readArchivedDiagramKeys(env.DB, teamId, diagramList.objects || []);
  pointers.results.forEach((row) => {
    if (row.r2_key) pointerKeys.add(String(row.r2_key));
  });
  const orphanCanonicalDiagramKeys = [...diagramObjectByKey.keys()].filter((key) => !pointerKeys.has(key));
  const legacyDiagramCounts = (legacyDiagramList.objects || []).reduce((counts, object) => {
    const kind = legacyDiagramKind(object?.key);
    counts[kind] = (counts[kind] || 0) + 1;
    return counts;
  }, { "legacy-canonical-key": 0, "legacy-content": 0, "legacy-signature": 0 });
  const clipObjectKeys = new Set((clipList.objects || []).map((object) => String(object.key || "")));
  const rows = pointers.results || [];
  const missing = [];
  const invalid = [];
  const checksumMismatch = [];
  rows.forEach((row) => {
    const key = String(row.r2_key || "");
    const object = diagramObjectByKey.get(key);
    if (!object) {
      if (!diagramList.truncated) missing.push(String(row.media_id || ""));
      return;
    }
    if (!key.startsWith(diagramPrefix) || !key.includes("/diagram/")) invalid.push(String(row.media_id || ""));
    const objectChecksum = String(object.customMetadata?.checksum || "").toLowerCase();
    if (objectChecksum && objectChecksum !== String(row.checksum || "").toLowerCase()) checksumMismatch.push(String(row.media_id || ""));
  });
  const missingClips = [];
  let clipCount = 0;
  clipManifests.forEach((manifest) => {
    manifest.entries.forEach((entry) => {
      const id = String(entry?.id || "");
      const key = String(entry?.r2key || (id ? `${LEGACY_CLIP_PREFIX}${id}` : ""));
      if (!id || !key) return;
      clipCount += 1;
      if (!clipObjectKeys.has(key) && !clipList.truncated) missingClips.push(`${manifest.sig}:${id}`);
    });
  });
  const releaseAgeSeconds = release?.updated_at ? Math.max(0, startedAt - Number(release.updated_at)) : -1;
  const pendingReceiptRows = pendingUploads.results || [];
  const stuckReceiptRows = stuckUploads.results || [];
  const scanComplete = !diagramList.truncated && !legacyDiagramList.truncated && !clipList.truncated && !manifestList.truncated;
  const orphanRetention = await syncCanonicalOrphanCandidates(
    env.DB,
    teamId,
    orphanCanonicalDiagramKeys,
    startedAt,
    scanComplete,
  );
  const tutorials = await readTutorialHealth(env.DB, teamId, streamScan, startedAt * 1000);
  const hasTutorialIssue = !tutorials.available || !tutorials.complete ||
    tutorials.missingCount || tutorials.orphanCount || tutorials.stuckCount;
  const hasMediaIssue = missing.length || invalid.length || checksumMismatch.length || missingClips.length;
  const status = hasMediaIssue || stuckReceiptRows.length || hasTutorialIssue
    ? "attention"
    : pendingReceiptRows.length
      ? "waiting"
      : "healthy";
  const completedAt = Math.floor(Date.now() / 1000);
  const detail = {
    scanComplete,
    missingMediaIds: missing.slice(0, 25),
    invalidMediaIds: invalid.slice(0, 25),
    checksumMismatchMediaIds: checksumMismatch.slice(0, 25),
    missingClipIds: missingClips.slice(0, 25),
    canonicalDiagramObjectCount: diagramObjectByKey.size,
    orphanCanonicalDiagramCount: orphanCanonicalDiagramKeys.length,
    orphanCanonicalDiagramKeys: orphanCanonicalDiagramKeys.slice(0, 25),
    orphanRetention: {
      retentionDays: CANONICAL_ORPHAN_RETENTION_SECONDS / (24 * 60 * 60),
      ...orphanRetention,
    },
    legacyDiagramObjectCounts: legacyDiagramCounts,
    clipCount,
    tutorials,
    // A queued receipt is not automatically a failure: it may be a phone
    // safely offline with its original bytes retained in IndexedDB. Only a
    // blocked or stale retrying receipt is promoted to attention above.
    pendingUploads: pendingReceiptRows.slice(0, 12).map((row) => ({
      id: String(row.id || ""), kind: String(row.kind || ""), target: String(row.target_key || ""),
      state: String(row.state || ""), attempts: Number(row.attempts || 0) || 0,
      queuedAt: Number(row.queued_at || 0) || 0, updatedAt: Number(row.updated_at || 0) || 0,
    })),
    stuckUploads: stuckReceiptRows.slice(0, 12).map((row) => ({
      id: String(row.id || ""), kind: String(row.kind || ""), target: String(row.target_key || ""),
      state: String(row.state || ""), attempts: Number(row.attempts || 0) || 0,
      queuedAt: Number(row.queued_at || 0) || 0, updatedAt: Number(row.updated_at || 0) || 0,
    })),
  };
  await env.DB.prepare(
    `INSERT INTO media_health_runs
      (id, team_id, status, started_at, completed_at, diagram_pointer_count, diagram_object_count,
       missing_diagram_count, invalid_diagram_path_count, checksum_mismatch_count, clip_manifest_count,
       missing_clip_count, legacy_clip_manifest_count, release_age_seconds, pending_upload_count,
       stuck_upload_count, detail_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(), teamId, status, startedAt, completedAt, rows.length, diagramObjectByKey.size,
    missing.length, invalid.length, checksumMismatch.length, clipManifests.length, missingClips.length,
    clipManifests.filter((manifest) => manifest.legacy).length, releaseAgeSeconds,
    pendingReceiptRows.length, stuckReceiptRows.length, JSON.stringify(detail),
  ).run();
  return {
    teamId, status, pointers: rows.length, diagrams: diagramObjectByKey.size, clips: clipCount,
    pendingUploads: pendingReceiptRows.length, stuckUploads: stuckReceiptRows.length,
  };
}

async function runHealth(env) {
  if (!env?.DB || !env?.CLIPS || !env?.SYNC_KV) throw new Error("Media health bindings are not configured.");
  const [teams, primaryTeamId, streamScan] = await Promise.all([
    env.DB.prepare("SELECT id FROM teams LIMIT 100").all(),
    getPrimaryTeamId(env),
    (async () => {
      try {
        if (!env.STREAM?.videos?.list) throw new Error("Stream binding is not configured.");
        const assets = await env.STREAM.videos.list({ limit: TUTORIAL_SCAN_LIMIT });
        if (!Array.isArray(assets)) throw new Error("Stream did not return a video list.");
        return {
          available: true,
          assets,
          complete: assets.length < TUTORIAL_SCAN_LIMIT && assets.every((asset) =>
            typeof asset?.id === "string" && asset.id && typeof asset.creator === "string" && asset.creator
          ),
        };
      } catch (error) {
        console.error("Scheduled Stream inventory failed:", error);
        return { available: false, reason: "Stream assets could not be checked." };
      }
    })(),
  ]);
  const results = [];
  for (const team of teams.results || []) {
    const teamId = String(team.id || "");
    if (teamId) results.push(await runTeamHealth(env, teamId, teamId === primaryTeamId, streamScan));
  }
  return results;
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runHealth(env));
  },
  async fetch() {
    return new Response("Not found", { status: 404 });
  },
};
