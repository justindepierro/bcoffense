// Shared, read-only tutorial reconciliation. Assets must already be scoped
// to the team; an incomplete scan cannot establish missing or unlinked totals.
export const TUTORIAL_SCAN_LIMIT = 1000;
const STUCK_MS = 15 * 60 * 1000;

export function compareTutorialInventory(teamId, rows, assets, complete, now = Date.now()) {
  const pointers = rows.slice(0, TUTORIAL_SCAN_LIMIT);
  complete = complete && rows.length <= TUTORIAL_SCAN_LIMIT;
  const assetIds = new Set(assets.map((asset) => asset.uid));
  const pointerIds = new Set(pointers.map((row) => row.stream_uid));
  const missing = complete ? pointers.filter((row) => !assetIds.has(row.stream_uid)) : [];
  const orphans = complete ? assets.filter((asset) =>
    asset.meta?.teamId === teamId && asset.meta?.mediaId && !pointerIds.has(asset.uid)
  ) : [];
  const stuck = pointers.filter((row) =>
    (row.status === "uploading" || row.status === "processing") &&
    Number.isFinite(Date.parse(row.updated_at)) && Date.parse(row.updated_at) <= now - STUCK_MS
  );
  return {
    complete,
    pointerCount: pointers.length,
    assetCount: assets.length,
    missingCount: complete ? missing.length : null,
    orphanCount: complete ? orphans.length : null,
    stuckCount: stuck.length,
    issues: [
      ...missing.map((row) => ({ label: row.label || row.media_id, detail: "No matching Stream asset was found in this scan; verify again before taking action." })),
      ...stuck.map((row) => ({ label: row.label || row.media_id, detail: `Tutorial has remained ${row.status} for at least 15 minutes.` })),
      ...orphans.map((asset) => ({ label: asset.meta.mediaId, detail: "No matching team pointer was found in this scan; the asset is retained for review." })),
    ].slice(0, 25),
  };
}
