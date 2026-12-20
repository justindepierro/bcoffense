// ============================================================
// callsheet-export.js — call sheet export + play location helpers
//
// Owns: `isPlayOnCallSheet`, `getCallSheetPlayLocations`,
// `exportCallSheetCSV`.
//
// Loaded after callsheet.js.
// ============================================================

// Two manual sheet entries can share a location without a Playbook link.
// Never use this fallback to associate a local call with a durable source.
function sameCallSheetReference(entry, play) {
  if (getStablePlaySourceId(entry) || getStablePlaySourceId(play)) return samePlayRef(entry, play);
  if (!String(play?.play || "").trim() || entry?.seasonMediaIsolated || play.seasonMediaIsolated) return false;
  return workflowCallKey(entry) === workflowCallKey(play);
}

/**
 * Check if a play is already in a category on the call sheet
 */
function isPlayOnCallSheet(play, categoryId) {
  const data = callSheet[categoryId];
  if (!data) return false;
  const checkArr = (arr) => arr.some((p) => p && !p._blank && !p._divider && sameCallSheetReference(p, play));
  return checkArr(data.left || []) || checkArr(data.right || []);
}

// Read once per Playbook render, including before the first Call Sheet visit.
function getWorkingSheetLocationsContext() {
  if (!callSheetNeedsInit) return { sheet: callSheet, categories: CALLSHEET_CATEGORIES, settings: callSheetSettings };
  try {
    const sheet = _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET, {});
    const settings = _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET_SETTINGS, {});
    const { nextFront, nextBack } = buildCallSheetCategoryLists(settings);
    return { sheet, settings, categories: [...nextFront, ...nextBack] };
  } catch (error) {
    console.warn("Call Sheet locations unavailable", error);
    return null;
  }
}

function getCallSheetPlayLocations(play, matches = sameCallSheetReference, context) {
  const locations = [];

  (context?.categories || CALLSHEET_CATEGORIES).forEach((cat) => {
    const data = (context?.sheet || callSheet)[cat.id];
    if (!data) return;
    const name = context ? context.settings?.customNames?.[cat.id] || cat.name : getCategoryDisplayName(cat);

    if ((data.left || []).some((entry) => entry && !entry._blank && !entry._divider && matches(entry, play))) {
      locations.push(`${name} - Left`);
    }
    if ((data.right || []).some((entry) => entry && !entry._blank && !entry._divider && matches(entry, play))) {
      locations.push(`${name} - Right`);
    }
  });

  return locations;
}

/**
 * Export the entire call sheet to CSV — one row per play, grouped by bucket.
 */
function exportCallSheetCSV() {
  const hasPlays = CALLSHEET_CATEGORIES.some((cat) => {
    const bucket = callSheet[cat.id];
    return bucket && ["left", "right"].some((side) =>
      (bucket[side] || []).some((play) => play && !play._blank && !play._divider),
    );
  });
  if (!hasPlays) {
    showToast("Call sheet is empty — nothing to export.", { type: "error" });
    return;
  }

  const includeShift = CALLSHEET_CATEGORIES.some(({ id }) =>
    ["left", "right"].some((side) => callSheet[id]?.[side]?.some((play) => play?.cellPreShift)),
  );
  const esc = _csvEscape;
  const headers = [
    "Category",
    "Side",
    "Formation",
    "Back",
    "Shift",
    "Motion",
    "Protection",
    "Play",
    "Type",
    "Personnel",
    "OneWord",
    "Tempo",
    "Notes",
    ...(includeShift ? ["PreShift"] : []),
  ];
  const rows = [headers.join(",")];

  CALLSHEET_CATEGORIES.forEach((cat) => {
    const bucket = callSheet[cat.id];
    if (!bucket) return;
    const catName = getCategoryDisplayName(cat);
    ["left", "right"].forEach((side) => {
      (bucket[side] || []).forEach((row) => {
        if (!row || row._blank || row._divider) return;
        const p = getCallSheetEffectivePlay(row);
        rows.push(
          [
            esc(catName),
            side === "left" ? "L" : "R",
            esc(p.formation),
            esc(p.back),
            esc(p.shift),
            esc(p.motion),
            esc(p.protection),
            esc(p.play),
            esc(p.type),
            esc(p.personnel),
            esc(p.oneWord),
            esc(p.tempo),
            esc(p.notes),
            ...(includeShift ? [esc(p.cellPreShift)] : []),
          ].join(","),
        );
      });
    });
  });

  const csv = rows.join("\n");
  const dateStr = new Date().toISOString().slice(0, 10);
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = typeof getPrintStudioExportName === "function"
    ? getPrintStudioExportName("Call-Sheet", "", "csv")
    : `call_sheet_${dateStr}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`📥 Exported call sheet to CSV`, {
    duration: 3000,
    type: "success",
  });
}
