function getScriptWorkspaceCheckboxState() {
  const checkboxState = {};
  SCRIPT_DISPLAY_CHECKBOX_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (el) checkboxState[id] = Boolean(el.checked);
  });
  return checkboxState;
}

let scriptAutosaveTimer = null;
let scriptEditHistoryTimer = null;
// A debounce belongs to the saved document that scheduled it. Keeping that
// identity alongside the timer prevents a quick Library switch from letting
// Script A's callback write the newly loaded Script B.
let scriptAutosaveTargetId = null;
// A named library record is already a durable destination, so routine edits
// should feel faster than the retired whole-editor recovery-draft debounce.
const SCRIPT_ACTIVE_SAVE_AUTOSAVE_DEBOUNCE_MS = 800;
// A coach can keep typing for minutes in a note or long call. Do not let a
// trailing debounce defer the next durable local checkpoint forever.
const SCRIPT_ACTIVE_SAVE_AUTOSAVE_MAX_HOLD_MS = 3500;
let scriptAutosaveQueuedAt = 0;
let scriptIsTemplateDraft = false;

function resetActiveScriptIdentity() {
  cancelScriptAutosave();
  activeScriptSaveId = null;
  activeScriptSaveTitle = "";
  activeScriptSavedAt = "";
  scriptIsTemplateDraft = false;
}

function cancelScriptAutosave() {
  if (scriptAutosaveTimer) clearTimeout(scriptAutosaveTimer);
  scriptAutosaveTimer = null;
  scriptAutosaveTargetId = null;
  scriptAutosaveQueuedAt = 0;
}

// Library loads are the one ordinary workspace switch that can happen while
// the short autosave debounce is pending. Persist the old named record before
// replacing its editor state; if local storage rejects that write, the caller
// can keep the coach on the current script instead of silently losing it.
function flushPendingScriptAutosaveBeforeWorkspaceChange() {
  const scheduledId = scriptAutosaveTargetId;
  const hadPendingTimer = Boolean(scriptAutosaveTimer);
  cancelScriptAutosave();
  if (!hadPendingTimer && !scriptDirty) return true;
  if (_storageArtifactHeldForReview("script")) return false;

  let result;
  try {
    const destination = getActiveSavedScriptForAutosave();
    if (!destination) return true;
    result = autosaveActiveSavedScript({
      expectedId: scheduledId || destination.active.id,
    });
  } catch (error) {
    _storageHandleBlockedAutosave(error, "script");
    return false;
  }
  if (result === true) return true;
  if (typeof updateSaveStatus === "function") updateSaveStatus("unsaved", "script");
  return false;
}

function finalizeScriptSave(record) {
  if (record) {
    activeScriptSaveId = record.id;
    activeScriptSaveTitle = record.name || "Practice Script";
    activeScriptSavedAt = record.savedAt || new Date().toISOString();
    scriptIsTemplateDraft = false;
  }
  if (typeof completeArtifactSaveLifecycle === "function") completeArtifactSaveLifecycle("script", { discardDraftKey: STORAGE_KEYS.SCRIPT_DRAFT });
  else {
    markScriptClean();
    discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT);
    if (typeof recordArtifactModified === "function") recordArtifactModified("script");
  }
  if (typeof updateScriptArtifactStatus === "function") updateScriptArtifactStatus();
}

const SCRIPT_VERSION_LIMIT = 10;

function formatScriptArchiveTime(value) {
  const timestamp = Date.parse(value || "");
  if (!timestamp) return "an earlier save";
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(timestamp));
}

function scriptVersionSnapshot(record, reason = "update") {
  if (!record || typeof record !== "object") return null;
  const snapshot = safeDeepClone({ ...record, versions: [] });
  return {
    versionId: `${record.id || "script"}-${Date.now()}-${reason}`,
    savedAt: record.updatedAt || record.savedAt || new Date().toISOString(),
    reason,
    record: snapshot,
  };
}

function preserveSavedScriptVersion(record, reason = "update") {
  const snapshot = scriptVersionSnapshot(record, reason);
  if (!snapshot) return;
  const existing = Array.isArray(record.versions) ? record.versions : [];
  record.versions = [snapshot, ...existing]
    .filter((entry) => entry && entry.record && typeof entry.record === "object")
    .slice(0, SCRIPT_VERSION_LIMIT);
}

function markSavedScriptUpdated(record, reason = "update") {
  preserveSavedScriptVersion(record, reason);
  record.updatedAt = new Date().toISOString();
  return record.updatedAt;
}

function closeSavedScriptsArchive({ returnFocus = true, immediate = false } = {}) {
  const overlay = document.getElementById("savedScriptsArchiveOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer(overlay, { returnFocus });
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
  if (immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}

let cloudSavedScriptSearch = null;
let cloudSavedScriptRestorePending = false;

function closeCloudSavedScriptRecovery({ returnFocus = true, immediate = false } = {}) {
  const overlay = document.getElementById("cloudSavedScriptRecoveryOverlay");
  if (!overlay) return;
  cloudSavedScriptSearch?.abort();
  if (typeof closeLayer === "function") closeLayer(overlay, { returnFocus });
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
  if (immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}

function renderCloudSavedScriptRecoveryResults(results = [], query = "", message = "") {
  const resultHost = document.getElementById("cloudSavedScriptRecoveryResults");
  if (!resultHost) return;
  if (message) {
    resultHost.innerHTML = `<p>${escapeHtml(message)}</p>`;
    return;
  }
  if (!results.length) {
    resultHost.innerHTML = query
      ? `<p>No older script matched “${escapeHtml(query)}”. Try part of the title or its date.</p>`
      : "";
    return;
  }
  resultHost.innerHTML = results.map((candidate) => {
    const savedAt = formatScriptArchiveTime(candidate.savedAt || "");
    const historyAt = candidate.historicalRevisionAt
      ? formatScriptArchiveTime(new Date(Number(candidate.historicalRevisionAt) * 1000).toISOString())
      : "an earlier revision";
    const exists = Boolean(candidate.alreadyInLibrary);
    return `<div class="custom-modal-list-item"><div class="custom-modal-list-text"><strong>${escapeHtml(candidate.name || "Untitled script")}</strong><span class="custom-modal-list-sub">${escapeHtml(candidate.date || "No date")} • ${Number(candidate.playCount || 0)} plays • saved ${escapeHtml(savedAt)}</span><span class="custom-modal-list-sub">Found in cloud history from ${escapeHtml(historyAt)}${exists ? " • already in this library" : ""}</span></div>${exists ? '<span class="saved-card-badge">Already restored</span>' : `<button class="btn btn-sm btn-primary" data-action="restoreCloudSavedScript" data-source-revision="${escapeHtml(candidate.sourceRevision || "")}" data-sid="${escapeHtml(candidate.scriptId || "")}">Restore</button>`}</div>`;
  }).join("");
}

function setCloudSavedScriptRecoveryPending(overlay, pending) {
  overlay.querySelectorAll('input[type="search"], [data-action="searchCloudSavedScripts"], [data-action="restoreCloudSavedScript"]')
    .forEach((control) => { control.disabled = pending; });
  overlay.querySelector("#cloudSavedScriptRecoveryResults").setAttribute("aria-busy", String(pending));
}

function openCloudSavedScriptRecovery(trigger = document.activeElement) {
  if (!isAdminUser()) return;
  closeCloudSavedScriptRecovery({ returnFocus: false, immediate: true });
  const overlay = document.createElement("div");
  overlay.id = "cloudSavedScriptRecoveryOverlay";
  overlay.className = "custom-modal-overlay";
  overlay.innerHTML = `<div class="custom-modal custom-modal-wide" role="dialog" aria-modal="true" aria-labelledby="cloudSavedScriptRecoveryTitle"><div class="custom-modal-header"><span class="custom-modal-icon">☁️</span><h3 class="custom-modal-title" id="cloudSavedScriptRecoveryTitle">Cloud Script History</h3></div><div class="custom-modal-body"><p>Find an older saved script and restore only that record. Your current scripts and workspace stay in place.</p><div class="search-bar"><input id="cloudSavedScriptRecoveryQuery" type="search" aria-label="Search script title or date" placeholder="Search script title or date" autocomplete="off" /><button class="btn btn-primary" data-action="searchCloudSavedScripts">Search cloud history</button></div><div id="cloudSavedScriptRecoveryResults" class="custom-modal-list"></div></div><div class="custom-modal-actions"><button class="btn custom-modal-btn" data-action="closeCloudSavedScriptRecovery">Done</button></div></div>`;
  document.body.appendChild(overlay);
  overlay.classList.add("visible");
  const input = overlay.querySelector("#cloudSavedScriptRecoveryQuery");
  if (cloudSavedScriptRestorePending) {
    renderCloudSavedScriptRecoveryResults([], "", "Restoring a saved script…");
    setCloudSavedScriptRecoveryPending(overlay, true);
  }
  openLayer(overlay, {
    id: "cloudSavedScriptRecoveryOverlay",
    blocking: true,
    exclusive: false,
    scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: cloudSavedScriptRestorePending ? '[data-action="closeCloudSavedScriptRecovery"]' : input,
    returnFocus: trigger,
    onEscape: () => closeCloudSavedScriptRecovery(),
  });
  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchCloudSavedScripts();
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeCloudSavedScriptRecovery();
  });
}

async function searchCloudSavedScripts() {
  if (cloudSavedScriptRestorePending) return;
  cloudSavedScriptSearch?.abort();
  const input = document.getElementById("cloudSavedScriptRecoveryQuery");
  if (!input) return;
  const query = String(input?.value || "").trim();
  if (query.length < 2) {
    renderCloudSavedScriptRecoveryResults([], query, "Enter at least two characters to search cloud history.");
    input?.focus();
    return;
  }
  const search = new AbortController();
  cloudSavedScriptSearch = search;
  renderCloudSavedScriptRecoveryResults([], query, "Searching immutable cloud history…");
  try {
    const response = await fetch(`/admin/script-recovery?query=${encodeURIComponent(query)}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: search.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (search.signal.aborted) return;
    if (!response.ok || !result?.ok) throw new Error(result?.error || "Cloud history could not be searched.");
    renderCloudSavedScriptRecoveryResults(result.candidates || [], query);
  } catch (err) {
    if (search.signal.aborted) return;
    renderCloudSavedScriptRecoveryResults([], query, err?.message || "Cloud history could not be searched.");
  } finally {
    if (cloudSavedScriptSearch === search) cloudSavedScriptSearch = null;
  }
}

async function restoreCloudSavedScript(sourceRevision, scriptId) {
  if (cloudSavedScriptRestorePending || !isAdminUser()) return;
  const user = getCurrentAuthUser();
  const overlay = document.getElementById("cloudSavedScriptRecoveryOverlay");
  if (!overlay?.classList.contains("visible")) return;
  const button = overlay.querySelector(`[data-action="restoreCloudSavedScript"][data-source-revision="${CSS.escape(String(sourceRevision || ""))}"][data-sid="${CSS.escape(String(scriptId || ""))}"]`);
  if (!button || button.disabled) return;

  cloudSavedScriptRestorePending = true;
  cloudSavedScriptSearch?.abort();
  setCloudSavedScriptRecoveryPending(overlay, true);
  button.textContent = "Restoring…";
  let failed = false;
  try {
    const response = await fetch("/admin/script-recovery", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sourceRevision, scriptId }),
    });
    const result = await response.json().catch(() => ({}));
    if (getCurrentAuthUser() !== user) return;
    if (!response.ok || !result?.ok) throw new Error(result?.error || "The script could not be restored.");
    const name = result?.script?.name || "Saved script";
    if (overlay.classList.contains("visible")) closeCloudSavedScriptRecovery();
    showToast(`${name} restored to the team cloud library. Refresh this page to load it here.`, {
      type: "success",
      duration: 6500,
    });
  } catch (err) {
    if (getCurrentAuthUser() !== user) return;
    failed = true;
    showToast(err?.message || "The script could not be restored.", { type: "error", duration: 6000 });
  } finally {
    cloudSavedScriptRestorePending = false;
    const openOverlay = document.getElementById("cloudSavedScriptRecoveryOverlay");
    if (openOverlay?.classList.contains("visible")) {
      setCloudSavedScriptRecoveryPending(openOverlay, false);
      if (openOverlay !== overlay) {
        renderCloudSavedScriptRecoveryResults();
      } else {
        button.textContent = "Restore";
        if (failed && getActiveLayerState()?.element === overlay &&
            (document.activeElement === document.body || document.activeElement === button)) {
          button.focus({ preventScroll: true });
        }
      }
    }
  }
}

function persistScriptLibraryChange(records, failureMessage) {
  try {
    if (storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, records)) return true;
  } catch (error) {
    console.error("Script Library write failed:", error);
  }
  showToast(failureMessage, { type: "error", duration: 5000, persistent: false });
  return false;
}

function getSavedScriptCardAction(id, action) {
  const selector = `.saved-script-card[data-saved-script-id="${CSS.escape(String(id))}"]`;
  return document.querySelector(`${selector} [data-action="${action}"]`);
}

const SCRIPT_TITLE_CONFLICT_MESSAGE = "Another script already has this title and date. Choose a different title.";

function hasSavedScriptTitleConflict(records, target, name, date) {
  const key = getSavedScriptDocumentKey({ name, date });
  return records.some((record) => record !== target && !record.deletedAt && getSavedScriptDocumentKey(record) === key);
}

function restoreDeletedSavedScript(id) {
  const savedScripts = getSavedScripts();
  const record = savedScripts.find((item) => String(item?.id) === String(id));
  if (!record || !record.deletedAt) return;
  markSavedScriptUpdated(record, "restore");
  if (hasSavedScriptTitleConflict(savedScripts, record, record.name, record.date)) {
    record.name = getUniqueSavedScriptCopyName(record.name, savedScripts, "Restored");
  }
  record.deletedAt = "";
  record.deletedBy = "";
  if (!persistScriptLibraryChange(savedScripts, "Could not confirm the script restore. Try again.")) return;
  loadSavedScriptsList();
  closeSavedScriptsArchive();
  showToast(`Restored "${record.name}" to Script Library.`);
}

function restoreSavedScriptVersion(id, versionId) {
  const savedScripts = getSavedScripts();
  const record = savedScripts.find((item) => String(item?.id) === String(id));
  const version = record?.versions?.find((item) => String(item?.versionId) === String(versionId));
  if (!record || !version?.record) return;

  const restored = safeDeepClone(version.record);
  restored.id = Date.now();
  restored.name = getUniqueSavedScriptCopyName(restored.name || record.name, savedScripts, "restored copy");
  restored.savedAt = new Date().toISOString();
  restored.updatedAt = restored.savedAt;
  restored.deletedAt = "";
  restored.deletedBy = "";
  restored.playerVisible = false;
  restored.playerPublishedAt = "";
  restored.playerUnpublishedAt = "";
  restored.versions = [];
  savedScripts.push(restored);
  if (!persistScriptLibraryChange(savedScripts, "Could not confirm the restored copy. Try again.")) return;
  loadSavedScriptsList();
  closeSavedScriptsArchive({ returnFocus: false });
  focusLayerElement(getSavedScriptCardAction(id, "openSavedScriptsArchive") || document.getElementById("savedScriptsArchiveBtn"));
  showToast(`Created restored copy: "${restored.name}".`);
}

function openSavedScriptsArchive(id = "", trigger = document.activeElement) {
  const records = getSavedScripts({ repair: false });
  const selected = id === "" || id === undefined || id === null
    ? null
    : records.find((item) => String(item?.id) === String(id));
  const deleted = getDeletedSavedScripts({ repair: false });
  const title = selected ? `History: ${selected.name}` : "Script Trash & Recovery";
  const versionRows = selected && Array.isArray(selected.versions)
    ? selected.versions.map((version) => {
      const snapshot = version?.record || {};
      const playCount = Array.isArray(snapshot.plays) ? snapshot.plays.filter((play) => !play?.isSeparator).length : 0;
      return `<div class="custom-modal-list-item"><div class="custom-modal-list-text"><strong>${escapeHtml(version.reason || "Saved version")}</strong><span class="custom-modal-list-sub">${escapeHtml(formatScriptArchiveTime(version.savedAt || ""))} • ${playCount} plays</span></div><button class="btn btn-sm" data-action="restoreSavedScriptVersion" data-sid="${escapeHtml(String(selected.id))}" data-version-id="${escapeHtml(String(version.versionId || ""))}">Restore copy</button></div>`;
    }).join("")
    : "";
  const trashRows = deleted.map((record) => {
    const playCount = Array.isArray(record.plays) ? record.plays.filter((play) => !play?.isSeparator).length : 0;
    return `<div class="custom-modal-list-item"><div class="custom-modal-list-text"><strong>${escapeHtml(record.name)}</strong><span class="custom-modal-list-sub">Deleted ${escapeHtml(formatScriptArchiveTime(record.deletedAt || ""))} • ${playCount} plays</span></div><button class="btn btn-sm btn-primary" data-action="restoreDeletedSavedScript" data-sid="${escapeHtml(String(record.id))}">Restore</button></div>`;
  }).join("");
  const empty = selected
    ? "No earlier local versions yet. Future saves are kept here automatically."
    : "Trash is empty. Deleted scripts remain recoverable here instead of being erased.";

  closeSavedScriptsArchive({ returnFocus: false, immediate: true });
  const overlay = document.createElement("div");
  overlay.id = "savedScriptsArchiveOverlay";
  overlay.className = "custom-modal-overlay";
  const cloudHistory = !selected && isAdminUser()
    ? '<button class="btn" data-action="openCloudSavedScriptRecovery">☁️ Cloud history</button>'
    : "";
  overlay.innerHTML = `<div class="custom-modal custom-modal-wide" role="dialog" aria-modal="true" aria-labelledby="savedScriptsArchiveTitle"><div class="custom-modal-header"><span class="custom-modal-icon">🛟</span><h3 class="custom-modal-title" id="savedScriptsArchiveTitle">${escapeHtml(title)}</h3></div><div class="custom-modal-body"><p>${selected ? "Restore an earlier version as a new copy, so the current script stays safe." : "Restore deleted scripts without replacing the rest of your workspace."}</p><div class="custom-modal-list">${selected ? (versionRows || `<p>${escapeHtml(empty)}</p>`) : (trashRows || `<p>${escapeHtml(empty)}</p>`)}</div></div><div class="custom-modal-actions">${cloudHistory}<button class="btn custom-modal-btn" data-action="closeSavedScriptsArchive">Done</button></div></div>`;
  document.body.appendChild(overlay);
  overlay.classList.add("visible");
  openLayer(overlay, {
    id: "savedScriptsArchiveOverlay",
    blocking: true,
    exclusive: false,
    scrollElement: overlay.querySelector(".custom-modal-body"),
    initialFocus: overlay.querySelector('[data-action="closeSavedScriptsArchive"]'),
    returnFocus: trigger,
    onEscape: () => closeSavedScriptsArchive(),
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeSavedScriptsArchive();
  });
}

async function confirmScriptHandoffPersistence(summary) {
  const choice = await showChoice(
    `<p>${escapeHtml(summary)}</p><p>This is currently a local recovery draft. Save it to the Script Library so it appears in Load Scripts and remains part of the workflow.</p>`,
    {
      title: "Save Script Destination?",
      icon: "💾",
      option1: "Save to Script Library",
      option2: "Keep recovery draft",
    },
  );
  if (choice === "option1") return saveScript();
  if (choice === "option2") {
    showToast("Script kept as a local recovery draft. Use Save to add it to the Script Library.", {
      type: "info",
      duration: 4500,
    });
  }
  return false;
}

function getScriptWorkspaceState() {
  const wbSelect = document.getElementById("scriptWristbandSelect");
  const formationFilter = document.getElementById("scriptFilterFormation");
  const basePlayFilter = document.getElementById("scriptFilterBasePlay");
  const searchInput = document.getElementById("scriptSearchPlay");

  return {
    version: 1,
    displayOptions: getScriptWorkspaceCheckboxState(),
    filters: {
      selectedTypes: [...scriptSelectedTypes],
      selectedSituation: [...scriptSelectedSituation],
      selectedDown: [...scriptSelectedDown],
      selectedDistance: [...scriptSelectedDistance],
      selectedHash: [...scriptSelectedHash],
      selectedFieldPos: [...scriptSelectedFieldPos],
      selectedPersonnel: [...scriptSelectedPersonnel],
      formation: formationFilter?.value || "",
      basePlay: basePlayFilter?.value || "",
      search: searchInput?.value || "",
      filtersCollapsed,
    },
    linkedWristbandId: wbSelect?.value ? parseInt(wbSelect.value, 10) || null : null,
    collapsedPeriodIds: script
      .filter((item) => item.isSeparator && collapsedPeriods.has(item.id))
      .map((item) => item.id),
  };
}

function setScriptWristbandSelection(wristbandId, shouldRender = true) {
  const select = document.getElementById("scriptWristbandSelect");
  const infoDiv = document.getElementById("scriptWristbandInfo");
  if (!select || !infoDiv) return;

  const normalizedId = Number.isFinite(wristbandId) ? wristbandId : null;
  select.value = normalizedId ? String(normalizedId) : "";

  if (!normalizedId) {
    scriptWristband = null;
    infoDiv.textContent = "";
    if (shouldRender) {
      markScriptDirty();
      scheduleScriptAutosave();
      renderScript();
    }
    return;
  }

  const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  const wb = saved.find((item) => item.id === normalizedId);
  if (!wb) {
    scriptWristband = null;
    infoDiv.textContent = "";
    select.value = "";
    if (shouldRender) {
      markScriptDirty();
      scheduleScriptAutosave();
      renderScript();
    }
    return;
  }

  scriptWristband = wb;
  // A linked wristband is an explicit request to overlay its numbers on this
  // script. Older display preferences could leave the live Coach Grid hidden
  // while print still resolved the same mapping, which was needlessly
  // confusing. Keep the regular Script view and its print views in sync.
  const showWristbandNumbers = document.getElementById("scriptShowWbNum");
  if (showWristbandNumbers && !showWristbandNumbers.checked) {
    showWristbandNumbers.checked = true;
    if (typeof saveScriptDisplayOptions === "function") {
      saveScriptDisplayOptions();
    }
  }
  const totalPlays = wb.cards
    ? wb.cards.reduce(
      (sum, card) => sum + card.data.filter((play) => play !== null).length,
      0,
    )
    : 0;
  infoDiv.textContent = `Loaded: ${wb.title} • ${wb.cards ? wb.cards.length : 1} card(s) • ${totalPlays} plays`;

  if (shouldRender) {
    markScriptDirty();
    scheduleScriptAutosave();
    renderScript();
  }
}

function restoreSavedScriptWorkspace(workspace) {
  if (!workspace || typeof workspace !== "object") return;

  const displayOptions =
    workspace.displayOptions && typeof workspace.displayOptions === "object"
      ? workspace.displayOptions
      : null;
  if (displayOptions) {
    Object.entries(displayOptions).forEach(([id, value]) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(value);
    });
    saveScriptDisplayOptions();
  }

  const filters = workspace.filters && typeof workspace.filters === "object"
    ? workspace.filters
    : null;
  if (filters) {
    const uniqueValues = (values) => Array.isArray(values) ? [...new Set(values)] : [];
    scriptSelectedTypes = uniqueValues(filters.selectedTypes);
    scriptSelectedSituation = uniqueValues(filters.selectedSituation);
    scriptSelectedDown = uniqueValues(filters.selectedDown);
    scriptSelectedDistance = uniqueValues(filters.selectedDistance);
    scriptSelectedHash = uniqueValues(filters.selectedHash);
    scriptSelectedFieldPos = uniqueValues(filters.selectedFieldPos);
    scriptSelectedPersonnel = uniqueValues(filters.selectedPersonnel);

    const formationFilter = document.getElementById("scriptFilterFormation");
    const basePlayFilter = document.getElementById("scriptFilterBasePlay");
    const searchInput = document.getElementById("scriptSearchPlay");
    if (formationFilter) formationFilter.value = filters.formation || "";
    if (basePlayFilter) basePlayFilter.value = filters.basePlay || "";
    if (searchInput) searchInput.value = filters.search || "";

    if (typeof filters.filtersCollapsed === "boolean") {
      filtersCollapsed = filters.filtersCollapsed;
      applyScriptFiltersCollapsedState();
    }

    syncScriptCheckboxFilterSelections();
    syncScriptSearchClearButton();
    updateActiveFilterCount();
    _scheduleRenderAvailable();
  }

  collapsedPeriods = new Set(
    Array.isArray(workspace.collapsedPeriodIds)
      ? workspace.collapsedPeriodIds.filter((id) =>
        script.some((item) => item.isSeparator && item.id === id),
      )
      : [],
  );

  setScriptWristbandSelection(workspace.linkedWristbandId || null, false);
}

function scheduleScriptAutosave() {
  // Legacy full-editor drafts stay retired.  A named library record is the
  // only safe automatic destination: do not turn an unnamed working script
  // into a surprise library entry or revive a record that was deleted.
  if (_storageArtifactHeldForReview("script")) {
    cancelScriptAutosave();
    return;
  }
  if (typeof discardDraftData === "function") {
    try {
      scriptAutosaveTimer = discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT, scriptAutosaveTimer);
    } catch (error) {
      cancelScriptAutosave();
      _storageHandleBlockedAutosave(error, "script");
      return;
    }
  }
  scriptAutosaveTargetId = null;
  let destination;
  try {
    destination = getActiveSavedScriptForAutosave();
  } catch (error) {
    cancelScriptAutosave();
    _storageHandleBlockedAutosave(error, "script");
    return;
  }
  if (!destination) {
    scriptAutosaveQueuedAt = 0;
    return;
  }
  const scheduledId = String(destination.active.id);
  scriptAutosaveTargetId = scheduledId;
  const now = Date.now();
  if (!scriptAutosaveQueuedAt) scriptAutosaveQueuedAt = now;
  const elapsed = Math.max(0, now - scriptAutosaveQueuedAt);
  const delay = Math.max(
    0,
    Math.min(SCRIPT_ACTIVE_SAVE_AUTOSAVE_DEBOUNCE_MS, SCRIPT_ACTIVE_SAVE_AUTOSAVE_MAX_HOLD_MS - elapsed),
  );
  scriptAutosaveTimer = queueAutosave(
    scriptAutosaveTimer,
    () => {
      scriptAutosaveTimer = null;
      const targetId = scriptAutosaveTargetId;
      scriptAutosaveTargetId = null;
      scriptAutosaveQueuedAt = 0;
      if (_storageArtifactHeldForReview("script")) return;
      let result;
      try {
        result = autosaveActiveSavedScript({ expectedId: targetId });
      } catch (error) {
        _storageHandleBlockedAutosave(error, "script");
        return;
      }
      if (result === false && typeof updateSaveStatus === "function") {
        // A coach can briefly clear a title while renaming it, or another
        // action can remove the active record before the debounce fires. Keep
        // the work visibly dirty rather than claiming it was saved.
        updateSaveStatus("unsaved", "script");
      }
    },
    {
      delay,
      onQueue: () => {
        if (typeof updateSaveStatus === "function") updateSaveStatus("saving", "script");
      },
    },
  );
}

function hasUnsavedScriptWithoutAutosaveDestination() {
  return Boolean(scriptDirty && !getActiveSavedScriptForAutosave());
}

// An unnamed (or otherwise destination-less) editor has no safe automatic
// destination. Loading a Library record must therefore ask before replacing
// it; this deliberately does not create a surprise record or revive the
// retired recovery-draft path.
async function confirmUnnamedScriptBeforeLibraryLoad() {
  if (!hasUnsavedScriptWithoutAutosaveDestination()) return true;
  const choice = await showChoice(
    "<p>This script has unsaved local work with no available Script Library save destination.</p><p><strong>Keep locally</strong> leaves it open so you can save it when ready. <strong>Discard &amp; Load</strong> replaces it with the selected script.</p>",
    {
      title: "Unsaved Script",
      icon: "⚠️",
      choices: [
        { label: "Keep locally", value: "keep" },
        { label: "Discard & Load", value: "discard" },
        { label: "Cancel", value: "cancel" },
      ],
    },
  );
  if (choice === "discard") return true;
  if (choice === "keep") {
    showToast("Your unsaved script is still open. Save it when you're ready.", { type: "info" });
  }
  return false;
}

function getActiveSavedScriptForAutosave() {
  const activeId = activeScriptSaveId;
  if (activeId === null || activeId === undefined || activeId === "") return null;

  const savedScripts = getSavedScripts();
  const active = savedScripts.find((candidate) => (
    String(candidate?.id) === String(activeId) && !candidate?.deletedAt
  ));
  if (!active) {
    // A save destination may disappear while the editor remains open (for
    // example after a deliberate delete).  Clear the stale identity so a
    // later autosave cannot recreate or overwrite it.
    resetActiveScriptIdentity();
    if (typeof scriptDirty !== "undefined" && scriptDirty && typeof updateSaveStatus === "function") {
      updateSaveStatus("unsaved", "script");
    }
    if (typeof updateScriptArtifactStatus === "function") updateScriptArtifactStatus();
    return null;
  }
  if (!String(active.name || "").trim()) return null;
  return { savedScripts, active };
}

function autosaveActiveSavedScript(opts = {}) {
  const expectedId = opts.expectedId ?? null;
  // A callback that belongs to a previous document must be a no-op. In
  // particular, do not mark the newly loaded document dirty or overwrite it.
  if (expectedId !== null && String(activeScriptSaveId) !== String(expectedId)) {
    return null;
  }
  const destination = getActiveSavedScriptForAutosave();
  if (!destination) return false;

  const name = String(document.getElementById("scriptName")?.value || "").trim();
  // Match the explicit Save guard: an incomplete rename must not replace a
  // real library title with an empty one.
  if (!name) return false;

  const { savedScripts, active } = destination;
  const date = document.getElementById("scriptDate")?.value || "";
  if (hasSavedScriptTitleConflict(savedScripts, active, name, date)) return false;
  // Do not churn the bounded version archive while a coach is typing. Version
  // snapshots remain intentional recovery boundaries (explicit save, rename,
  // delete, and restore); routine autosave only advances this record's clock.
  const savedAt = new Date().toISOString();
  active.name = name;
  active.date = date;
  active.plays = safeDeepClone(script);
  active.workspace = getScriptWorkspaceState();
  active.savedAt = savedAt;
  active.updatedAt = savedAt;
  const playerVisible = typeof isSavedScriptPlayerVisible === "function"
    ? isSavedScriptPlayerVisible(active)
    : Boolean(active.playerVisible);
  if (playerVisible) active.playerPublishedAt = savedAt;

  // `storageManager.set` is local-first and schedules the existing canonical
  // cloud queue.  Do not call Save As or do a name-based lookup here.
  if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts)) return false;
  if (typeof loadSavedScriptsList === "function") loadSavedScriptsList();
  finalizeScriptSave(active);
  return true;
}

function saveScriptState({ includeColorScheme = false } = {}) {
  endScriptEditHistoryWindow();
  historyManager.saveState("script", script);
  if (includeColorScheme) {
    scriptColorSchemeHistory.set(historyManager.script.past.at(-1), getActiveColorPreset()?.id || "");
  }
  markScriptDirty();
  scheduleScriptAutosave();
}

function endScriptEditHistoryWindow() {
  if (!scriptEditHistoryTimer) return;
  clearTimeout(scriptEditHistoryTimer);
  scriptEditHistoryTimer = null;
}

function beginScriptEdit() {
  if (!scriptEditHistoryTimer) {
    historyManager.saveState("script", script);
  } else {
    clearTimeout(scriptEditHistoryTimer);
  }
  scriptEditHistoryTimer = setTimeout(() => {
    scriptEditHistoryTimer = null;
  }, 400);
  markScriptDirty();
  scheduleScriptAutosave();
}

function resetScriptForNewDraft() {
  endScriptEditHistoryWindow();
  historyManager.clear("script");
  script = [];
  bulkSelectedRows.clear();
  selectedAvailablePlays.clear();
  collapsedPeriods = new Set();
  lastScriptTargetPeriodId = null;
  scriptAvailPage = 0;

  const scriptNameEl = document.getElementById("scriptName");
  if (scriptNameEl) scriptNameEl.value = "Practice Script";
  const dateEl = document.getElementById("scriptDate");
  if (dateEl) dateEl.value = new Date().toISOString().split("T")[0];

  ensureFirstPeriod();
  resetActiveScriptIdentity();
  renderScript();
  renderAvailablePlays();
  markScriptClean();
  discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT);
}

async function newScript(trigger = document.activeElement) {
  const hasPlays = script.some((play) => !play.isSeparator);
  const currentName = document.getElementById("scriptName")?.value || "";
  const isNamedScript = currentName.trim() && currentName.trim() !== "Practice Script";
  const shouldPrompt = hasPlays || isNamedScript || scriptDirty;

  if (shouldPrompt) {
    const currentScript = script;
    const currentRows = JSON.stringify(script);
    const currentDate = document.getElementById("scriptDate")?.value;
    const currentSaveId = activeScriptSaveId;
    const user = typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null;
    const choice = await showChoice(
      "Start a fresh script? You can save the current one first or begin a new unsaved script.",
      {
        title: "New Script",
        icon: "✨",
        option1: "💾 Save & New",
        option2: "✨ New Without Saving",
        returnFocus: trigger,
      },
    );

    if (choice === null) return;
    if (script !== currentScript || JSON.stringify(script) !== currentRows || activeScriptSaveId !== currentSaveId ||
        document.getElementById("scriptName")?.value !== currentName ||
        document.getElementById("scriptDate")?.value !== currentDate ||
        (typeof getCurrentAuthUser === "function" ? getCurrentAuthUser() : null) !== user) {
      showToast("The current Script changed while this decision was open. Review it before starting a new one.", { type: "warning" });
      return;
    }
    if (choice === "option1") {
      const saved = await saveScript();
      if (!saved) return;
    }
  }

  resetScriptForNewDraft();
  showToast("✨ Started a new script");
}

async function clearScript(trigger) {
  return newScript(trigger);
}

async function checkScriptDraft() {
  // Compatibility no-op: restoration is deliberately retired. Legacy records
  // are visible only through Review Legacy Recovery, where they can be safely
  // inspected and discarded without replacing current work.
  if (!LEGACY_DRAFT_AUTO_RESTORE_ENABLED) return;
  try {
    const draft = storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT, null);
    if (!draft || !draft.plays || draft.plays.length === 0) return;

    const draftPlayCount = draft.plays.filter((item) => !item?.isSeparator).length;
    if (draftPlayCount === 0) {
      discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT);
      return;
    }

    if (isDraftExpired(draft)) {
      discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT);
      return;
    }

    const currentPlayCount = script.filter((item) => !item.isSeparator).length;
    if (currentPlayCount > 0) return;
    const savedTime = formatDraftSavedAt(draft, undefined, {
      fallback: "unknown time",
      formatOptions: {
        hour: "numeric",
        minute: "2-digit",
      },
    });

    const doRestore = await showConfirm(
      `Found unsaved script draft!\n\n"${draft.name || "Untitled"}" — ${draftPlayCount} plays\nLast edited: ${savedTime}\n\nRestore it?`,
      {
        title: "📋 Draft Found",
        icon: "📋",
        confirmText: "Restore",
        cancelText: "Discard",
      },
    );

    if (doRestore) {
      const scriptNameInput = document.getElementById("scriptName");
      const scriptDateInput = document.getElementById("scriptDate");
      if (draft.name && scriptNameInput) scriptNameInput.value = draft.name;
      if (draft.date && scriptDateInput) scriptDateInput.value = draft.date;
      activeScriptSaveId = draft.activeSaveId ?? null;
      activeScriptSaveTitle = draft.activeTitle || "";
      activeScriptSavedAt = draft.activeSavedAt || "";

      script = draft.plays;
      restoreSavedScriptWorkspace(draft.workspace);
      renderScript();
      markScriptDirty();
      showToast("📋 Draft restored");
    } else {
      discardDraftData(STORAGE_KEYS.SCRIPT_DRAFT);
    }
  } catch (err) {
    console.error("checkScriptDraft error:", err);
    showToast("❌ Error restoring script draft.", {
      duration: 3000,
      type: "error",
    });
  }
}

async function saveScript() {
  if (_storageArtifactHeldForReview("script", true)) return false;
  let savedEditorRevision = null;
  try {
    const nameInput = document.getElementById("scriptName");
    let name = nameInput.value;
    const date = document.getElementById("scriptDate").value;

    if (!name) {
      showToast("⚠️ Please enter a script name", { type: "warning" });
      return false;
    }

    const savedScripts = getSavedScripts();
    const active = savedScripts.find(
      (s) => String(s.id) === String(activeScriptSaveId) && !s.deletedAt,
    );
    if (active && hasSavedScriptTitleConflict(savedScripts, active, name, date)) {
      showToast(SCRIPT_TITLE_CONFLICT_MESSAGE, { type: "warning" });
      return false;
    }
    const sameDocumentMatches = !active && typeof getSavedScriptDocumentKey === "function"
      ? savedScripts.filter((candidate) =>
        !candidate.deletedAt &&
        getSavedScriptDocumentKey(candidate) === getSavedScriptDocumentKey({ name, date }),
      )
      : [];
    // A display name is migration evidence, never a record identity. An old
    // draft without its saved ID may reconnect to one unambiguous record, but
    // it must never overwrite whichever duplicate happens to be first.
    if (!active && !scriptIsTemplateDraft && sameDocumentMatches.length > 1) {
      showToast("⚠️ More than one saved script has this name and date. Open the intended script from Library before saving.", { type: "warning", duration: 5000 });
      return false;
    }
    if (!active && scriptIsTemplateDraft && sameDocumentMatches.length) {
      name = getUniqueSavedScriptCopyName(name, savedScripts);
    }
    const existing = active || (!scriptIsTemplateDraft ? sameDocumentMatches[0] : null);
    if (existing) {
      markSavedScriptUpdated(existing, "save");
      existing.name = name;
      existing.date = date;
      existing.plays = safeDeepClone(script);
      existing.workspace = getScriptWorkspaceState();
      existing.savedAt = new Date().toISOString();
      const playerVisible = typeof isSavedScriptPlayerVisible === "function"
        ? isSavedScriptPlayerVisible(existing)
        : Boolean(existing.playerVisible);
      if (playerVisible) {
        existing.playerPublishedAt = existing.savedAt;
      }
      if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts)) {
        throw new Error("Local storage did not confirm the script save.");
      }
      finalizeScriptSave(existing);
      loadSavedScriptsList();
      savedEditorRevision = scriptEditorRevision;
      if (playerVisible && typeof recordPlayerPublishStatus === "function") {
        await recordPlayerPublishStatus("scripts", {
          updatedAt: existing.playerPublishedAt,
          label: existing.name || "Practice script",
          id: existing.id || "",
        }, { awaitCompletion: true });
      }
      if (savedEditorRevision !== scriptEditorRevision) {
        showToast("An earlier version was saved. The current script changed while the player update was in progress.", { duration: 5000, type: "warning" });
        return false;
      }
      showToast(`✅ "${name}" saved.`);
      return true;
    }

    const scriptData = {
      id: Date.now(),
      name,
      date,
      period: "",
      tempo: "",
      playerVisible: false,
      plays: safeDeepClone(script),
      workspace: getScriptWorkspaceState(),
      savedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      versions: [],
    };

    savedScripts.push(scriptData);
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts)) {
      throw new Error("Local storage did not confirm the script save.");
    }
    nameInput.value = name;
    finalizeScriptSave(scriptData);
    loadSavedScriptsList();
    showToast(`✅ "${name}" saved!`);
    return true;
  } catch (err) {
    console.error("saveScript error:", err);
    if (savedEditorRevision === null) {
      markScriptDirty();
    }
    if ((err?.code === "BC_TAB_LOCK_BUSY" || err?.code === "BC_TAB_LOCK_LOST") &&
        _storageArtifactHeldForReview("script", true)) return false;
    const message = savedEditorRevision === null
      ? "Could not confirm the script save. Keep this script open and check the library before retrying."
      : "The script was saved locally, but its player update could not be confirmed. Check the sync status.";
    showToast(message, { duration: 5000, type: "error" });
    return false;
  }
}

function getUniqueSavedScriptCopyName(baseName, savedScripts = [], suffix = "Copy") {
  const base = String(baseName || "Practice Script").trim() || "Practice Script";
  const names = new Set(savedScripts
    .filter((record) => !record?.deletedAt)
    .map((record) => String(record?.name || "").trim().toLocaleLowerCase()));
  let copyName = `${base} — ${suffix}`;
  let copyNumber = 2;
  while (names.has(copyName.toLocaleLowerCase())) {
    copyName = `${base} — ${suffix} ${copyNumber}`;
    copyNumber += 1;
  }
  return copyName;
}

async function duplicateCurrentScript() {
  if (_storageArtifactHeldForReview("script", true)) return false;
  const savedScripts = getSavedScripts();
  const source = savedScripts.find((record) => String(record.id) === String(activeScriptSaveId)) || null;
  const name = getUniqueSavedScriptCopyName(
    document.getElementById("scriptName")?.value || source?.name,
    savedScripts,
  );
  const copiedAt = new Date().toISOString();
  const copy = {
    id: Date.now(),
    name,
    date: document.getElementById("scriptDate")?.value || source?.date || "",
    period: source?.period || "",
    tempo: source?.tempo || "",
    // A duplicate is a new draft on purpose. It never silently replaces the
    // player practice; publishing is inherited only by normal saves.
    playerVisible: false,
    plays: safeDeepClone(script),
    workspace: getScriptWorkspaceState(),
    savedAt: copiedAt,
    updatedAt: copiedAt,
    versions: [],
  };
  savedScripts.push(copy);
  if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts)) {
    markScriptDirty();
    showToast("Could not confirm the script copy. Keep this script open and check the library before retrying.", { duration: 5000, type: "error" });
    return false;
  }
  const nameInput = document.getElementById("scriptName");
  if (nameInput) nameInput.value = name;
  finalizeScriptSave(copy);
  loadSavedScriptsList();
  showToast(`📄 Saved a separate draft: "${name}".`);
  return copy;
}


async function deleteSavedScript(id, trigger) {
  const initial = getActiveSavedScripts({ repair: false }).find((record) => String(record.id) === String(id));
  if (!initial) return;
  const ok = await showConfirm(`Move "${escapeHtml(initial.name)}" to Trash? You can restore it later.`, {
    title: "Move Script to Trash",
    icon: "🗑️",
    confirmText: "Move to Trash",
    returnFocus: trigger,
  });
  if (!ok) return;
  const savedScripts = getSavedScripts({ repair: false });
  const target = savedScripts.find((record) => String(record.id) === String(id) && !record.deletedAt);
  if (!target || JSON.stringify(target) !== JSON.stringify(initial)) {
    showToast("This script changed while confirmation was open. Review it and try again.", { type: "warning" });
    return;
  }
  const wasPlayerVisible = isSavedScriptPlayerVisible(target);
  markSavedScriptUpdated(target, "delete");
  target.deletedAt = new Date().toISOString();
  target.deletedBy = typeof getCurrentAuthUser === "function"
    ? (getCurrentAuthUser()?.displayName || getCurrentAuthUser()?.username || "Coach")
    : "Coach";
  target.playerVisible = false;
  target.playerUnpublishedAt = target.deletedAt;
  if (!persistScriptLibraryChange(savedScripts, "Could not confirm moving the script to Trash. Try again.")) return;
  if (String(activeScriptSaveId) === String(id)) {
    resetActiveScriptIdentity();
    markScriptDirty();
  }
  loadSavedScriptsList();
  focusLayerElement(document.getElementById("savedScriptsArchiveBtn"));
  if (wasPlayerVisible && typeof recordPlayerPublishStatus === "function") {
    await recordPlayerPublishStatus("scripts", {
      updatedAt: target.playerUnpublishedAt,
      label: `${target.name || "Practice script"} removed from player logins`,
      id: target.id || "",
      visibility: "unpublished",
    }, { awaitCompletion: true });
  }
  showToast(`"${target.name}" moved to Trash. It can be restored anytime.`);
}

async function renameSavedScript(id, trigger) {
  const initial = getActiveSavedScripts({ repair: false }).find((record) => String(record.id) === String(id));
  if (!initial) return;
  focusLayerElement(trigger);
  const response = await showPrompt("Rename script:", initial.name, {
    title: "Rename",
    icon: "✏️",
  });
  const newName = response?.trim();
  if (!newName || newName === initial.name) return;
  const savedScripts = getSavedScripts({ repair: false });
  const target = savedScripts.find((record) => String(record.id) === String(id) && !record.deletedAt);
  if (!target || target.name !== initial.name) {
    showToast("This script changed while the rename dialog was open. Review it and try again.", { type: "warning" });
    return;
  }
  if (hasSavedScriptTitleConflict(savedScripts, target, newName, target.date)) {
    showToast(SCRIPT_TITLE_CONFLICT_MESSAGE, { type: "warning" });
    return;
  }

  markSavedScriptUpdated(target, "rename");
  target.name = newName;
  target.savedAt = new Date().toISOString();
  if (!persistScriptLibraryChange(savedScripts, "Could not confirm the script rename. Try again.")) return;
  if (String(activeScriptSaveId) === String(id)) {
    document.getElementById("scriptName").value = target.name;
    activeScriptSaveTitle = target.name;
    activeScriptSavedAt = target.savedAt;
    updateScriptArtifactStatus();
  }
  if (typeof recordArtifactModified === "function") recordArtifactModified("script");
  loadSavedScriptsList();
  focusLayerElement(getSavedScriptCardAction(id, "renameSavedScript"));
  showToast(`Renamed to "${target.name}"`);
}

async function overwriteSavedScript(id) {
  if (_storageArtifactHeldForReview("script", true)) return false;
  const initial = getSavedScripts().find((candidate) => candidate.id === id);
  if (!initial) return;
  const editorRevision = scriptEditorRevision;
  const ok = await showConfirm(
    `Overwrite "${initial.name}" with the current script?`,
    { title: "Overwrite", icon: "⚠️", confirmText: "Overwrite", danger: true },
  );
  if (!ok) return;
  if (_storageArtifactHeldForReview("script", true)) return false;
  if (editorRevision !== scriptEditorRevision) {
    showToast("The current script changed while confirmation was open. Review it and try again.", { duration: 5000, type: "warning" });
    return false;
  }
  const savedScripts = getSavedScripts();
  const savedScript = savedScripts.find((candidate) => candidate.id === id && !candidate.deletedAt);
  if (!savedScript) {
    showToast("The saved script is no longer available. Review the library and try again.", { duration: 5000, type: "error" });
    return false;
  }
  if (JSON.stringify(savedScript) !== JSON.stringify(initial)) {
    showToast("The saved script changed while confirmation was open. Review it and try again.", { duration: 5000, type: "warning" });
    return false;
  }

  markSavedScriptUpdated(savedScript, "overwrite");
  savedScript.name = document.getElementById("scriptName").value || savedScript.name;
  savedScript.date = document.getElementById("scriptDate").value || savedScript.date;
  savedScript.plays = safeDeepClone(script);
  savedScript.workspace = getScriptWorkspaceState();
  savedScript.savedAt = new Date().toISOString();
  const playerVisible = typeof isSavedScriptPlayerVisible === "function"
    ? isSavedScriptPlayerVisible(savedScript)
    : Boolean(savedScript.playerVisible);
  if (playerVisible) {
    savedScript.playerPublishedAt = savedScript.savedAt;
  }
  if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, savedScripts)) {
    markScriptDirty();
    showToast("Could not confirm the script save. Keep this script open and check the library before retrying.", { duration: 5000, type: "error" });
    return false;
  }
  loadSavedScriptsList();
  finalizeScriptSave(savedScript);
  const savedEditorRevision = scriptEditorRevision;
  if (playerVisible && typeof recordPlayerPublishStatus === "function") {
    try {
      await recordPlayerPublishStatus("scripts", {
        updatedAt: savedScript.playerPublishedAt,
        label: savedScript.name || "Practice script",
        id: savedScript.id || "",
      }, { awaitCompletion: true });
    } catch (err) {
      console.error("overwriteSavedScript player update error:", err);
      showToast("The script was saved locally, but its player update could not be confirmed. Check the sync status.", { duration: 5000, type: "error" });
      return false;
    }
  }
  if (savedEditorRevision !== scriptEditorRevision) {
    showToast("An earlier version was saved. The current script changed while the player update was in progress.", { duration: 5000, type: "warning" });
    return false;
  }
  showToast(`"${savedScript.name}" updated!`);
}

function normalizeScriptTemplateRecord(record, index = 0) {
  const source = record && typeof record === "object" ? record : {};
  const rows = Array.isArray(source.rows)
    ? source.rows
    : Array.isArray(source.plays)
      ? source.plays
      : [];
  const periodCount = rows.filter((item) => item?.isSeparator).length;
  const playCount = rows.filter((item) => item && !item.isSeparator).length;
  return {
    id: source.id ?? `script-template-${Date.now()}-${index}`,
    name: String(source.name || `Script Template ${index + 1}`),
    savedAt: source.savedAt || "",
    includePlays: Boolean(source.includePlays),
    periodCount: Number(source.periodCount || periodCount) || periodCount,
    playCount: Number(source.playCount || playCount) || playCount,
    rows,
    displayOptions:
      source.displayOptions && typeof source.displayOptions === "object"
        ? source.displayOptions
        : null,
  };
}

function getScriptTemplates() {
  const stored = storageManager.get(STORAGE_KEYS.SCRIPT_TEMPLATES, []);
  const rawTemplates = Array.isArray(stored)
    ? stored
    : stored && typeof stored === "object"
      ? Object.values(stored)
      : [];
  const normalizedTemplates = rawTemplates.map((record, index) =>
    normalizeScriptTemplateRecord(record, index),
  );
  const needsRepair =
    !Array.isArray(stored) ||
    rawTemplates.some((record, index) => {
      const normalized = normalizedTemplates[index];
      return (
        normalized.id !== record?.id ||
        normalized.name !== record?.name ||
        normalized.savedAt !== (record?.savedAt || "") ||
        normalized.includePlays !== Boolean(record?.includePlays) ||
        normalized.periodCount !== (Number(record?.periodCount || normalized.periodCount) || normalized.periodCount) ||
        normalized.playCount !== (Number(record?.playCount || normalized.playCount) || normalized.playCount) ||
        normalized.rows !== record?.rows ||
        normalized.displayOptions !== record?.displayOptions
      );
    });

  if (needsRepair) {
    storageManager.set(STORAGE_KEYS.SCRIPT_TEMPLATES, normalizedTemplates);
  }

  return normalizedTemplates;
}

function _saveScriptTemplates(templates) {
  return storageManager.set(STORAGE_KEYS.SCRIPT_TEMPLATES, templates);
}

function _cloneScriptTemplateRows(includePlays) {
  const sourceRows = includePlays
    ? script
    : script.filter((item) => item?.isSeparator);
  return safeDeepClone(sourceRows).map((item, index) => {
    if (!item?.isSeparator) return item;
    return {
      ...item,
      id: Date.now() + index + Math.random(),
    };
  });
}

function _buildScriptTemplate(name, includePlays) {
  const rows = _cloneScriptTemplateRows(includePlays);
  const periodCount = rows.filter((item) => item?.isSeparator).length;
  const playCount = rows.filter((item) => item && !item.isSeparator).length;
  return {
    id: `script-template-${Date.now()}`,
    name: name.trim(),
    savedAt: new Date().toISOString(),
    includePlays: Boolean(includePlays),
    periodCount,
    playCount,
    rows,
    displayOptions: getScriptWorkspaceCheckboxState(),
  };
}

function _scriptTemplateLabel(template) {
  const savedTime = template.savedAt
    ? new Date(template.savedAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "Unknown date";
  const playText = template.includePlays
    ? `${template.playCount || 0} plays`
    : "structure only";
  return `${template.name} • ${template.periodCount || 0} periods • ${playText} • ${savedTime}`;
}

async function saveScriptTemplate() {
  ensureFirstPeriod();
  const playCount = script.filter((item) => item && !item.isSeparator).length;
  const periodCount = script.filter((item) => item?.isSeparator).length;
  const defaultName = document.getElementById("scriptName")?.value || "Practice Day";
  const name = await showPrompt("Name this script template:", defaultName, {
    title: "Save Script Template",
    icon: "📁",
    placeholder: "e.g. Monday install, Thursday polish",
  });
  if (!name || !name.trim()) return;

  let includePlays = false;
  if (playCount > 0) {
    const choice = await showChoice(
      "Save only the period structure, or include the drafted plays too?",
      {
        title: "Template Contents",
        icon: "📁",
        option1: "Structure only",
        option2: `Include ${playCount} plays`,
      },
    );
    if (!choice) return;
    includePlays = choice === "option2";
  }

  const templates = getScriptTemplates();
  const existingIdx = templates.findIndex(
    (template) => template.name.toLowerCase() === name.trim().toLowerCase(),
  );
  const nextTemplate = _buildScriptTemplate(name, includePlays);
  nextTemplate.periodCount = periodCount;

  if (existingIdx >= 0) {
    const ok = await showConfirm(
      `Replace existing template <strong>${escapeHtml(templates[existingIdx].name)}</strong>?`,
      {
        title: "Replace Template",
        icon: "📁",
        confirmText: "Replace",
        danger: true,
      },
    );
    if (!ok) return;
    nextTemplate.id = templates[existingIdx].id || nextTemplate.id;
    templates.splice(existingIdx, 1, nextTemplate);
  } else {
    templates.unshift(nextTemplate);
  }

  if (!_saveScriptTemplates(templates)) {
    showToast("Could not confirm the template save. Try again.", { type: "error" });
    return;
  }
  showToast(`Saved template "${nextTemplate.name}"`, { type: "success" });
}

async function openScriptTemplatesMenu() {
  const templates = getScriptTemplates();
  if (templates.length === 0) {
    showToast("No script templates yet. Use Save Day Template first.", {
      type: "info",
      duration: 3500,
    });
    return;
  }

  const choice = await showListPicker(
    "Pick a reusable script template:",
    templates.map((template) => ({
      value: String(template.id),
      label: _scriptTemplateLabel(template),
    })),
    { title: "📁 Script Templates", icon: "📁" },
  );
  if (!choice) return;

  const action = await showChoice(
    "What do you want to do with this template?",
    {
      title: "Script Template",
      icon: "📁",
      option1: "Load as new draft",
      option2: "Delete",
    },
  );
  if (!action) return;
  if (action === "option1") await _loadScriptTemplate(choice);
  else if (action === "option2") await _deleteScriptTemplate(choice);
}

async function _loadScriptTemplate(templateId) {
  const templates = getScriptTemplates();
  const template = templates.find((item) => String(item.id) === String(templateId));
  if (!template) return;
  const editorRevision = scriptEditorRevision;
  const ok = await showConfirm(
    `Load <strong>${escapeHtml(template.name)}</strong> as a new script draft? This replaces the current script workspace.`,
    {
      title: "Load Template",
      icon: "📁",
      confirmText: "Load",
      danger: true,
    },
  );
  if (!ok) return;
  const latestTemplate = getScriptTemplates().find((item) => String(item.id) === String(templateId));
  if (scriptEditorRevision !== editorRevision || JSON.stringify(latestTemplate) !== JSON.stringify(template)) {
    showToast("The script or template changed while confirmation was open. Review it and try again.", { type: "warning" });
    return;
  }
  if (!flushPendingScriptAutosaveBeforeWorkspaceChange()) {
    showToast("Could not save the current script locally. Keep it open and try again before loading a template.", { type: "error" });
    return;
  }

  endScriptEditHistoryWindow();
  historyManager.clear("script");
  resetActiveScriptIdentity();
  scriptIsTemplateDraft = true;
  const scriptNameEl = document.getElementById("scriptName");
  const scriptDateEl = document.getElementById("scriptDate");
  if (scriptNameEl) scriptNameEl.value = template.name;
  if (scriptDateEl) scriptDateEl.value = new Date().toISOString().split("T")[0];

  script = _cloneTemplateRowsForLoad(template);
  bulkSelectedRows.clear();
  selectedAvailablePlays.clear();
  collapsedPeriods = new Set();
  lastScriptTargetPeriodId = null;
  scriptAvailPage = 0;

  if (template.displayOptions) {
    Object.entries(template.displayOptions).forEach(([id, value]) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(value);
    });
    saveScriptDisplayOptions();
  }

  ensureFirstPeriod();
  renderScript();
  renderAvailablePlays();
  markScriptDirty();
  showToast(`Loaded template "${template.name}"`, { type: "success" });
}

function _cloneTemplateRowsForLoad(template) {
  return safeDeepClone(template.rows || []).map((item, index) => {
    if (!item?.isSeparator) return item;
    return {
      ...item,
      id: Date.now() + index + Math.random(),
    };
  });
}

async function _deleteScriptTemplate(templateId) {
  const templates = getScriptTemplates();
  const template = templates.find((item) => String(item.id) === String(templateId));
  if (!template) return;
  const ok = await showConfirm(
    `Delete template <strong>${escapeHtml(template.name)}</strong>?`,
    {
      title: "Delete Template",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    },
  );
  if (!ok) return;
  const latest = getScriptTemplates();
  const target = latest.find((item) => String(item.id) === String(templateId));
  if (JSON.stringify(target) !== JSON.stringify(template)) {
    showToast("This template changed while confirmation was open. Review it and try again.", { type: "warning" });
    return;
  }
  if (!_saveScriptTemplates(latest.filter((item) => item !== target))) {
    showToast("Could not confirm the template removal. Try again.", { type: "error" });
    return;
  }
  showToast("Template deleted", { type: "success" });
}

function _parseScriptUsageDate(value) {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function _getScriptUsageWeekRange(anchorDate) {
  const date = anchorDate instanceof Date && !Number.isNaN(anchorDate.getTime())
    ? new Date(anchorDate)
    : new Date();
  date.setHours(0, 0, 0, 0);
  const day = date.getDay();
  const mondayOffset = (day + 6) % 7;
  const start = new Date(date);
  start.setDate(date.getDate() - mondayOffset);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start, end };
}

function _scriptUsageWeekLabel(range) {
  if (!range?.start || !range?.end) return "current week";
  const opts = { month: "short", day: "numeric" };
  return `${range.start.toLocaleDateString("en-US", opts)}-${range.end.toLocaleDateString("en-US", opts)}`;
}

function _scriptUsageKeys(play) {
  if (!play || play.isSeparator) return [];
  const keys = [];
  if (play.id) keys.push(`id:${String(play.id)}`);
  if (typeof getPlayIdentityKey === "function") {
    const core = getPlayIdentityKey(play, "core", { trim: false });
    if (core) keys.push(`core:${core}`);
    const name = getPlayIdentityKey(play, "name", { normalizeCase: true });
    if (name) keys.push(`name:${name}`);
    if (typeof getPlayCompareKey === "function") {
      const compareCore = getPlayCompareKey(play, "core");
      if (compareCore) keys.push(`ccore:${compareCore}`);
      const compareName = getPlayCompareKey(play, "name");
      if (compareName) keys.push(`cname:${compareName}`);
    }
  } else if (play.play || play.formation) {
    keys.push(`name:${String(play.formation || "").toLowerCase()}|${String(play.play || "").toLowerCase()}`);
  }
  return [...new Set(keys)];
}

function _addScriptUsageCounts(map, play, amount) {
  _scriptUsageKeys(play).forEach((key) => {
    map.set(key, (map.get(key) || 0) + amount);
  });
}

function _getScriptUsageScopeMax(map, play) {
  return _scriptUsageKeys(play).reduce(
    (max, key) => Math.max(max, map.get(key) || 0),
    0,
  );
}

function getPlayUsageIndex() {
  const scriptMap = new Map();
  const weekMap = new Map();
  const seasonMap = new Map();
  const currentDateValue = document.getElementById("scriptDate")?.value || new Date().toISOString().slice(0, 10);
  const currentDate = _parseScriptUsageDate(currentDateValue) || new Date();
  const weekRange = _getScriptUsageWeekRange(currentDate);
  const currentName = document.getElementById("scriptName")?.value || "";

  const addRows = (rows, map) => {
    if (!Array.isArray(rows)) return;
    rows.forEach((play) => {
      if (!play || play.isSeparator) return;
      _addScriptUsageCounts(map, play, getScriptRepCount(play));
    });
  };

  addRows(script, scriptMap);
  addRows(script, weekMap);
  addRows(script, seasonMap);

  getSavedScripts({ repair: false }).forEach((savedScript) => {
    const sameCurrentDraft =
      currentName &&
      savedScript.name === currentName &&
      savedScript.date === currentDateValue;
    if (sameCurrentDraft) return;

    const savedDate = _parseScriptUsageDate(savedScript.date);
    const inCurrentWeek =
      savedDate &&
      savedDate >= weekRange.start &&
      savedDate <= weekRange.end;

    if (inCurrentWeek) addRows(savedScript.plays, weekMap);
    addRows(savedScript.plays, seasonMap);
  });

  return {
    weekLabel: _scriptUsageWeekLabel(weekRange),
    get(play) {
      return {
        script: _getScriptUsageScopeMax(scriptMap, play),
        week: _getScriptUsageScopeMax(weekMap, play),
        season: _getScriptUsageScopeMax(seasonMap, play),
      };
    },
  };
}

function populateScriptWristbandSelect() {
  const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  const select = document.getElementById("scriptWristbandSelect");
  if (!select) return;

  select.innerHTML =
    '<option value="">-- No Wristband --</option>' +
    saved
      .map((wristband) => {
        const totalPlays = wristband.cards
          ? wristband.cards.reduce(
            (sum, card) => sum + card.data.filter((play) => play !== null).length,
            0,
          )
          : 0;
        return `<option value="${wristband.id}">${escapeHtml(wristband.title)} (${totalPlays} plays)</option>`;
      })
      .join("");
}

function initScriptWorkspace() {
  renderAvailablePlays();
  loadSavedScriptsList();
  populateScriptWristbandSelect();
  if (typeof initScriptControlsMode === "function") {
    initScriptControlsMode();
  }
  restoreScriptDisplayOptions();
  ensureFirstPeriod();
  if (typeof refreshPeriodTemplateQuickPick === "function") {
    refreshPeriodTemplateQuickPick();
  }
  renderScript();
}

function loadWristbandForScript() {
  const select = document.getElementById("scriptWristbandSelect");
  if (!select) return;
  setScriptWristbandSelection(parseInt(select.value, 10), true);
}

function findPlayOnWristband(play) {
  if (!scriptWristband || !scriptWristband.cards) return null;

  const cellsPerCard = getWristbandRecordCellCount(scriptWristband);
  // Durable Playbook identities are copied between Script, Wristband, Game Plan,
  // and Call Sheet. Wristband cells keep that durable id in `id`, while script
  // rows keep it in playbookId/sourcePlayId (their `id` is a mutable numeric row
  // id). Include all of them so a cell's `id` still matches a script play's
  // playbookId; a numeric row id never collides with a "play_"-style id.
  const getPersistentPlayIds = (candidate) => new Set(
    [candidate?.playbookId, candidate?.sourcePlayId, candidate?.originalPlayId, candidate?.wristbandLinkId, candidate?.id]
      .map((value) => String(value || "").trim())
      .filter(Boolean),
  );
  const persistentIds = getPersistentPlayIds(play);
  const normalizeWristbandLabel = (value) => typeof normalizePlayCompareValue === "function"
    ? normalizePlayCompareValue(value)
    : String(value || "").trim().toLowerCase();
  // Imports may store a play's short one-word identity in the wristband's play
  // or One Word field. Do NOT fall back on the Line Call: a line call (e.g.
  // "Michael") is a shared blocking call used by many plays, so matching on it
  // assigns every play with that call to whichever single cell happens to carry
  // it.
  const fallbackLabels = new Set(
    [play?.oneWord]
      .map(normalizeWristbandLabel)
      .filter((label) => label.length >= 3),
  );
  const fallbackMatches = [];
  const normalizeWristbandCall = (candidate) => {
    const rawCall = [
      candidate?.formation,
      candidate?.formTag1,
      candidate?.formTag2,
      candidate?.under,
      candidate?.back,
      candidate?.shift,
      candidate?.motion,
      candidate?.protection,
      candidate?.play,
      candidate?.playTag1,
      candidate?.playTag2,
    ].filter(Boolean).join(" ");
    const normalized = typeof normalizePlayCompareValue === "function"
      ? normalizePlayCompareValue(rawCall, { spaced: true })
      : String(rawCall).trim().toLowerCase().replace(/[^a-z0-9]+/g, " ");
    return normalized
      .replace(/\bfield\b/g, " ")
      .replace(/\b(leo|l)\b/g, "l")
      .replace(/\b(reo|r)\b/g, "r")
      .replace(/\b(bb|bob)\b/g, "bob")
      .replace(/\b(wrrn|warren)\b/g, "warren")
      .trim()
      .replace(/\s+/g, " ");
  };
  const canonicalCall = normalizeWristbandCall(play);
  const canonicalMatches = [];
  for (let cardIdx = 0; cardIdx < scriptWristband.cards.length; cardIdx++) {
    const card = scriptWristband.cards[cardIdx];
    for (
      let cellIdx = 0;
      cellIdx < Math.min(card.data.length, cellsPerCard);
      cellIdx++
    ) {
      const wristbandPlay = card.data[cellIdx];
      const wristbandNumber = getWristbandRecordCellNumber(scriptWristband, cardIdx, cellIdx, cellsPerCard);
      const wristbandIds = getPersistentPlayIds(wristbandPlay);
      if (
        wristbandPlay &&
        persistentIds.size &&
        Array.from(persistentIds).some((id) => wristbandIds.has(id))
      ) {
        return wristbandNumber;
      }
      if (wristbandPlay && playsMatch(play, wristbandPlay)) {
        return wristbandNumber;
      }
      // Imported wristbands can use abbreviated calls (for example, “BB”
      // while the Script says “Bob”). Match only a shared play-specific One
      // Word or play name, and only if it maps to exactly one wristband cell.
      // Line calls are intentionally excluded: they are shared across plays.
      const wristbandLabels = [
        wristbandPlay?.oneWord,
        wristbandPlay?.play,
      ].map(normalizeWristbandLabel);
      if (fallbackLabels.size && wristbandLabels.some((label) => fallbackLabels.has(label))) {
        fallbackMatches.push(wristbandNumber);
      }
      if (canonicalCall && canonicalCall === normalizeWristbandCall(wristbandPlay)) {
        canonicalMatches.push(wristbandNumber);
      }
    }
  }
  if (fallbackMatches.length === 1) return fallbackMatches[0];
  return canonicalMatches.length === 1 ? canonicalMatches[0] : null;
}
