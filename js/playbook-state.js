let _pbViewSaveErrorReported = false;

function savePlaybookState() {
  const state = {
    gamePlanOnly: document.getElementById("pbGamePlanFilter")?.checked || false,
    jvOnly: document.getElementById("pbJvFilter")?.checked || false,
    sortColumn: currentSortColumn,
    sortDirection: currentSortDirection,
    secondarySortColumn: secondarySortColumn,
    secondarySortDirection: secondarySortDirection,
  };
  try {
    if (!state.gamePlanOnly && !state.jvOnly && !state.sortColumn && !state.secondarySortColumn &&
        storageManager.get(STORAGE_KEYS.PLAYBOOK_STATE, null, { throwOnError: true }) === null) {
      _pbViewSaveErrorReported = false;
      return true;
    }
    if (storageManager.set(STORAGE_KEYS.PLAYBOOK_STATE, state)) {
      _pbViewSaveErrorReported = false;
      return true;
    }
  } catch (error) {
    console.error("Could not save playbook view settings:", error);
  }
  if (!_pbViewSaveErrorReported) {
    showToast("Playbook view settings could not be saved. Check storage and try again.", { type: "error", duration: 7000 });
    _pbViewSaveErrorReported = true;
  }
  return false;
}

function _pbPlaybookWriteSession() {
  const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
  return JSON.stringify([user?.teamId || "", user?.username || "", user?.role || "", user?.loginAt || ""]);
}

async function _pbCommitGuardedPlaybook(candidate, expectedJson, session, baseRefs) {
  try {
    if (await storageManager.setPlaybook(candidate, { expectedPlaybookJson: expectedJson }) !== true) return "failed";
  } catch (error) {
    if (error?.code === "BC_PLAYBOOK_WRITE_CONFLICT") return "conflict";
    console.error("Guarded playbook save failed:", error);
    if (error?.code === "BC_TAB_LOCK_LOST") return "uncertain";
    return error?.code === "BC_PLAYBOOK_POST_SAVE_FAILED" ? "post-save-failed" : "failed";
  }
  try {
    if (JSON.stringify(plays) !== expectedJson || _pbPlaybookWriteSession() !== session ||
        plays.length !== baseRefs.length || plays.some((play, i) => play !== baseRefs[i])) return "local-changed";
    candidate.forEach((savedPlay, i) => {
      if (JSON.stringify(plays[i]) !== JSON.stringify(savedPlay)) {
        Object.keys(plays[i]).forEach((key) => delete plays[i][key]);
        Object.assign(plays[i], savedPlay);
      }
    });
  } catch (error) {
    console.error("Guarded playbook save could not update the local view:", error);
    return "post-save-failed";
  }
  return "applied";
}

let _filterCache = null;

function getFilterCache() {
  if (_filterCache) return _filterCache;

  const normalizeCase = (str) => {
    if (!str || !str.trim()) return null;
    const trimmed = str.trim();
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
  };
  const candidates = (play) => typeof getPlayFilterVariants === "function"
    ? getPlayFilterVariants(play)
    : [play];
  const values = (field, normalize = normalizeCase) => [
    ...new Set(plays.flatMap(candidates).map((play) => normalize(play[field])).filter(Boolean)),
  ].sort();
  const unique = (field) => values(field);
  const preferences = (field) => [...new Set(plays.flatMap(candidates)
    .flatMap((play) => playPreferenceLabels(field, play[field])))].sort();

  _filterCache = {
    types: unique("type"),
    situations: preferences("preferredSituation"),
    downs: preferences("preferredDown"),
    distances: preferences("preferredDistance"),
    hashes: preferences("preferredHash"),
    fieldPositions: preferences("preferredFieldPosition"),
    personnels: unique("personnel"),
    formations: values("formation", (value) => String(value || "").trim()),
    basePlays: values("basePlay", (value) => String(value || "").trim()),
    backs: values("back", (value) => String(value || "").trim()),
    motions: values("motion", (value) => String(value || "").trim()),
    protections: values("protection", (value) => String(value || "").trim()),
    tempos: values("tempo", (value) => String(value || "").trim()),
  };
  return _filterCache;
}

function invalidateFilterCache() {
  _filterCache = null;
  if (typeof invalidatePlaybookRuntimeIndex === "function") {
    invalidatePlaybookRuntimeIndex();
  }
  if (typeof invalidateStatsBarCache === "function") {
    invalidateStatsBarCache();
  }
}

function restorePlaybookState() {
  try {
    const state = storageManager.get(STORAGE_KEYS.PLAYBOOK_STATE, null);
    if (!state) return;

    if (state.sortColumn) {
      currentSortColumn = state.sortColumn;
      currentSortDirection = state.sortDirection || "asc";
    }
    if (state.secondarySortColumn) {
      secondarySortColumn = state.secondarySortColumn;
      secondarySortDirection = state.secondarySortDirection || "asc";
    }

    const gpFilter = document.getElementById("pbGamePlanFilter");
    if (gpFilter && state.gamePlanOnly) gpFilter.checked = true;
    const jvFilter = document.getElementById("pbJvFilter");
    if (jvFilter && state.jvOnly) jvFilter.checked = true;

    _syncSortUI();
    if (typeof renderPbSortPresetDropdown === "function") renderPbSortPresetDropdown();
  } catch (err) {
    console.error("restorePlaybookState error:", err);
    showToast("❌ Error restoring playbook state.", {
      duration: 3000,
      type: "error",
    });
  }
}

function _setVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val;
}
