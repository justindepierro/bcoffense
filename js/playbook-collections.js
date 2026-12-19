// Playbook collections runtime: save, load, send, and panel UI.

const PB_COLLECTIONS_LAYER_ID = "pb-collections-panel";

function _pbCollectionNameTaken(collections, name, exceptIndex = -1) {
  const key = name.toLowerCase();
  const taken = collections.some((collection, index) =>
    index !== exceptIndex && String(collection?.name || "").trim().toLowerCase() === key,
  );
  if (taken) showToast("A collection with that name already exists. Choose a different name.", { type: "warning" });
  return taken;
}

async function savePlayCollection() {
  try {
    if (filteredPlays.length === 0) {
      showToast("No plays to save — adjust your filters first", {
        type: "warning",
      });
      return;
    }

    const session = _pbPlaybookWriteSession();
    const selection = JSON.stringify(filteredPlays);
    const filters = JSON.stringify(_captureFilterState());
    const name = (await showPrompt(
      `Save ${filteredPlays.length} filtered plays as a collection:`,
      "",
      {
        title: "Save Collection",
        icon: "🔖",
        placeholder: "e.g. Red Zone Passes, 3rd Down Package",
        confirmText: "Save",
      },
    ))?.trim();
    if (!name) return;
    if (_pbPlaybookWriteSession() !== session || JSON.stringify(filteredPlays) !== selection ||
        JSON.stringify(_captureFilterState()) !== filters) {
      showToast("The playbook selection or session changed. Review it before saving the collection.", { type: "warning", duration: 7000 });
      return;
    }

    const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [], { throwOnError: true });
    if (_pbCollectionNameTaken(collections, name)) return;
    const filterState = _captureFilterState();
    const playKeys = filteredPlays.map((play) => ({
      sourceId: getStablePlaySourceId(play),
      formation: play.formation || "",
      play: play.play || "",
      type: play.type || "",
      personnel: play.personnel || "",
    }));

    collections.push({
      name,
      playKeys,
      filterState,
      count: filteredPlays.length,
      created: new Date().toISOString(),
    });

    if (!storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, collections)) {
      showToast("Could not confirm the collection was saved. Please review the list.", { type: "error", duration: 7000 });
      return;
    }
    updateCollectionsBadge();
    renderCollectionsPanel();
    showToast(`Saved "${name}" (${filteredPlays.length} plays)`, {
      type: "success",
    });
  } catch (err) {
    console.error("savePlayCollection error:", err);
    showToast("❌ Error saving collection.", { duration: 4000, type: "error" });
  }
}

function _captureFilterState() {
  return {
    activeTypes: [...activeTypeChips],
    activePersonnel: [...activePersonnelChips],
    playGroups: [...activePlayGroupChips.values()].map(({ field, name }) => field.key + ":" + name),
    activePictures: [...activePictureChips],
    mediaFilters: [...playbookMediaFilters],
    studyFilters: [...playerPlaybookStudyFilters],
    gamePlanOnly: document.getElementById("pbGamePlanFilter")?.checked || false,
    jvOnly: document.getElementById("pbJvFilter")?.checked || false,
    scoutOnly: document.getElementById("pbScoutFilter")?.checked || false,
    inWeekOnly: document.getElementById("pbInWeekFilter")?.checked || false,
    unusedOnly: document.getElementById("pbUnusedFilter")?.checked || false,
    filterFormation: document.getElementById("filterFormation")?.value || "",
    filterBasePlay: document.getElementById("filterBasePlay")?.value || "",
    filterBack: document.getElementById("pbFilterBack")?.value || "",
    filterMotion: document.getElementById("pbFilterMotion")?.value || "",
    filterProtection:
      document.getElementById("pbFilterProtection")?.value || "",
    preferences: Object.fromEntries(PB_PREFERENCE_FILTER_IDS.map((id) => [id, document.getElementById(id)?.value || ""])),
    filterTempo: document.getElementById("pbFilterTempo")?.value || "",
    searchPlay: document.getElementById("searchPlay")?.value || "",
  };
}

function _pbRestoreCollectionExtraFilters(state) {
  activePlayGroupChips.clear();
  if (Array.isArray(state.playGroups) && !_isPlayerPlaybookViewer()) {
    state.playGroups.forEach((arg) => _setPlaybookGroupFilter(arg));
  }
  playbookMediaFilters.clear();
  (state.mediaFilters || []).forEach((value) => playbookMediaFilters.add(value));
  playerPlaybookStudyFilters.clear();
  (state.studyFilters || []).forEach((value) => playerPlaybookStudyFilters.add(value));
  [
    ["pbGamePlanFilter", "gamePlanOnly"],
    ["pbJvFilter", "jvOnly"],
    ["pbScoutFilter", "scoutOnly"],
    ["pbInWeekFilter", "inWeekOnly"],
    ["pbUnusedFilter", "unusedOnly"],
  ].forEach(([id, key]) => {
    const input = document.getElementById(id);
    if (input) input.checked = !!state[key];
  });
  document.querySelectorAll("[data-pb-media-filter]").forEach((button) => {
    button.classList.toggle("active", playbookMediaFilters.has(button.dataset.pbMediaFilter));
  });
}

function loadCollection(index) {
  const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
  const coll = collections[index];
  if (!coll) return;
  currentPage = 0;

  if (coll.filterState) {
    const state = coll.filterState;
    activeTypeChips = new Set(state.activeTypes || []);
    activePersonnelChips = new Set(state.activePersonnel || []);
    activePictureChips = new Set(state.activePictures || []);
    _pbRestoreCollectionExtraFilters(state);
    buildFilterChips();

    _setVal("filterFormation", state.filterFormation || "");
    _setVal("filterBasePlay", state.filterBasePlay || "");
    _setVal("pbFilterBack", state.filterBack || "");
    _setVal("pbFilterMotion", state.filterMotion || "");
    _setVal("pbFilterProtection", state.filterProtection || "");
    PB_PREFERENCE_FILTER_IDS.forEach((id) => _setVal(id, state.preferences?.[id] || ""));
    _setVal("pbFilterTempo", state.filterTempo || "");
    _setVal("searchPlay", state.searchPlay || "");

    if (
      state.filterFormation ||
      state.filterBasePlay ||
      state.filterBack ||
      state.filterMotion ||
      state.filterProtection ||
      state.filterTempo || PB_PREFERENCE_FILTER_IDS.some((id) => state.preferences?.[id])
    ) {
      moreFiltersOpen = true;
      const panel = document.getElementById("pbMoreFilters");
      const arrow = document.getElementById("pbMoreArrow");
      if (panel) panel.classList.add("open");
      if (arrow) arrow.classList.add("open");
    }

    filterPlays();
  } else {
    _loadCollectionByKeys(coll);
  }

  showToast(`Loaded "${coll.name}" (${filteredPlays.length} plays)`);
}

function _loadCollectionByKeys(coll) {
  const selectedPlay = filteredPlays[selectedRowIndex];
  activeTypeChips.clear();
  activePersonnelChips.clear();
  activePictureChips.clear();
  _pbRestoreCollectionExtraFilters({});
  buildFilterChips();
  [
    "filterFormation",
    "filterBasePlay",
    "pbFilterBack",
    "pbFilterMotion",
    "pbFilterProtection",
    "pbFilterTempo",
    ...PB_PREFERENCE_FILTER_IDS,
    "searchPlay",
  ].forEach((id) => _setVal(id, ""));

  filteredPlays = _resolveCollectionPlays(coll);
  selectedRowIndex = selectedPlay ? filteredPlays.indexOf(selectedPlay) : -1;
  applyCurrentSort();
  renderPlaybook();
  updateActiveFilterBar();
}

function toggleCollectionSavedPlays(index, trigger) {
  const details = trigger.closest(".pb-coll-card")?.querySelector(".pb-coll-details");
  if (!details) return;
  if (details.hidden) {
    const collection = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [])[index];
    if (!collection) return;
    const available = _resolveCollectionPlays(collection, { savedOrder: true });
    const unavailable = (collection.playKeys?.length || 0) - available.length;
    const items = available.map((play) => {
      const personnel = play.personnel ? ` <span class="pb-coll-personnel">(${escapeHtml(play.personnel)})</span>` : "";
      return `<li>${getFullCall(play)}${personnel}</li>`;
    }).join("");
    const list = items ? `<ol>${items}</ol>` : "<p>No saved plays are available in this Playbook.</p>";
    const missing = unavailable > 0
      ? `<p>${unavailable} saved ${unavailable === 1 ? "play is" : "plays are"} unavailable.</p>` : "";
    details.innerHTML = list + missing;
  }
  details.hidden = !details.hidden;
  trigger.setAttribute("aria-expanded", String(!details.hidden));
}

async function renamePlayCollection(index, trigger) {
  try {
    const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [], { throwOnError: true });
    const collection = collections[index];
    if (!collection) return;
    const before = JSON.stringify(collections);
    const session = _pbPlaybookWriteSession();
    focusLayerElement(trigger);
    const name = (await showPrompt("Enter a new name for this collection.", collection.name, {
      title: "Rename Collection",
      confirmText: "Save",
    }))?.trim();
    if (!name || name === collection.name) return;
    if (_pbPlaybookWriteSession() !== session ||
        JSON.stringify(storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [], { throwOnError: true })) !== before) {
      showToast("Collections or the session changed. Review the list before renaming.", { type: "warning", duration: 7000 });
      renderCollectionsPanel();
      return;
    }
    if (_pbCollectionNameTaken(collections, name, index)) return;
    collection.name = name;
    if (!storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, collections)) {
      showToast("Could not confirm the collection was renamed. Please review the list.", { type: "error", duration: 7000 });
      return;
    }
    const restoreFocus = document.activeElement === trigger;
    renderCollectionsPanel();
    if (restoreFocus) {
      focusLayerElement(document.querySelector(`#pbCollectionsList [data-action="renamePlayCollection"][data-idx="${index}"]`));
    }
    showToast(`Renamed collection to "${name}"`, { type: "success" });
  } catch (err) {
    console.error("renamePlayCollection error:", err);
    showToast("Could not rename the collection. Please review the list.", { type: "error", duration: 7000 });
  }
}

async function deleteCollection(index, trigger) {
  try {
    const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [], { throwOnError: true });
    const coll = collections[index];
    if (!coll) return;
    const before = JSON.stringify(collections);
    const session = _pbPlaybookWriteSession();
    const ok = await showConfirm(`Delete collection "${escapeHtml(coll.name)}"?`, {
      title: "Delete Collection",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
      returnFocus: trigger,
    });
    if (!ok) return;
    if (_pbPlaybookWriteSession() !== session ||
        JSON.stringify(storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [], { throwOnError: true })) !== before) {
      showToast("Collections or the session changed. Review the list before deleting.", { type: "warning", duration: 7000 });
      renderCollectionsPanel();
      return;
    }
    collections.splice(index, 1);
    if (!storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, collections)) {
      showToast("Could not confirm the collection was deleted. Please review the list.", { type: "error", duration: 7000 });
      return;
    }
    updateCollectionsBadge();
    renderCollectionsPanel();
    showToast(`Deleted "${coll.name}"`);
  } catch (err) {
    console.error("deleteCollection error:", err);
    showToast("Could not delete the collection. Please review the list.", { type: "error", duration: 7000 });
  }
}

async function sendCollectionToScript(index) {
  const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
  const coll = collections[index];
  if (!coll) return;

  const matchedPlays = _resolveCollectionPlays(coll, { savedOrder: true });
  if (matchedPlays.length === 0) {
    showToast("No matching plays found in current playbook", {
      type: "warning",
    });
    return;
  }

  const transfer = _pbCollectionTransferSnapshot(matchedPlays, index, coll);
  const scriptRef = script;
  const scriptState = JSON.stringify(script);
  const ok = await showConfirm(
    `Add ${matchedPlays.length} plays from "${escapeHtml(coll.name)}" to the practice script?`,
    { title: "Send to Script", icon: "📋", confirmText: "Add All" },
  );
  if (!ok) return;
  if (!_pbCollectionTransferIsCurrent(transfer) || script !== scriptRef ||
      JSON.stringify(script) !== scriptState) {
    showToast("The playbook, collection, script, or session changed. Review them before adding plays.", { type: "warning", duration: 7000 });
    return;
  }

  _addPlaysToScript(matchedPlays);
  showToast(`Added ${matchedPlays.length} plays to script`, {
    type: "success",
  });
}

async function sendCollectionToCallSheet(index) {
  const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
  const coll = collections[index];
  if (!coll) return;

  const matchedPlays = _resolveCollectionPlays(coll, { savedOrder: true });
  if (matchedPlays.length === 0) {
    showToast("No matching plays found in current playbook", {
      type: "warning",
    });
    return;
  }

  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const transfer = _pbCollectionTransferSnapshot(matchedPlays, index, coll);
  const ok = await showConfirm(
    `Auto-place ${matchedPlays.length} plays from "${escapeHtml(coll.name)}" onto the call sheet based on their preferred fields?\n\nExisting call sheet plays will NOT be removed.`,
    { title: "Send to Call Sheet", icon: "📊", confirmText: "Place Plays" },
  );
  if (!ok) return;
  if (!_pbCollectionTransferIsCurrent(transfer) || !_csTransferIsCurrent(sheetTransfer)) {
    _csTransferChanged();
    return;
  }

  const placed = _addPlaysToCallSheet(matchedPlays);
  if (placed !== null) showToast(`Placed ${placed} entries on call sheet`, { type: "success" });
}

function _resolveCollectionPlays(coll, { savedOrder = false } = {}) {
  const keys = coll.playKeys || [];
  const matches = (key, play) => {
    if (key.sourceId) return key.sourceId === getStablePlaySourceId(play);
    return ["formation", "play", "type", "personnel"].every((field) =>
      !Object.prototype.hasOwnProperty.call(key, field) || (key[field] || "") === (play[field] || ""),
    );
  };
  if (!savedOrder) return plays.filter((play) => keys.some((key) => matches(key, play)));

  const bySource = new Map();
  for (const play of plays) {
    const id = getStablePlaySourceId(play);
    if (id) bySource.set(id, bySource.has(id) ? null : play);
  }
  return [...new Set(keys.map((key) => {
    if (key.sourceId) return bySource.get(key.sourceId);
    const candidates = plays.filter((play) => matches(key, play));
    return candidates.length === 1 ? candidates[0] : null;
  }).filter(Boolean))];
}

function shareCollectionToBulletin(index, trigger) {
  const collection = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [])[Number(index)];
  if (!collection) return false;
  const resolved = [...new Set(_resolveCollectionPlays(collection, { savedOrder: true }).map(getPlayMediaId).filter(Boolean))];
  const playIds = _streamComposerShareCandidates(resolved);
  return openTeamStreamComposer("share", trigger, {
    label: collection.name,
    playIds,
    unavailableCount: Math.max(0, (collection.playKeys?.length || 0) - resolved.length),
    omittedCount: resolved.length - playIds.length,
  });
}

function _pbCollectionTransferSnapshot(selected, index = null, collection = null) {
  return {
    session: _pbPlaybookWriteSession(),
    selected: selected.slice(),
    state: JSON.stringify(selected),
    index,
    collection: collection ? JSON.stringify(collection) : null,
  };
}

function _pbCollectionTransferIsCurrent(snapshot, filtered = false) {
  if (_pbPlaybookWriteSession() !== snapshot.session ||
      snapshot.selected.some((play) => !plays.includes(play)) ||
      JSON.stringify(snapshot.selected) !== snapshot.state ||
      (filtered && (filteredPlays.length !== snapshot.selected.length ||
        filteredPlays.some((play, index) => play !== snapshot.selected[index])))) return false;
  if (snapshot.index === null) return true;
  try {
    const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, [], { throwOnError: true });
    return JSON.stringify(collections[snapshot.index]) === snapshot.collection;
  } catch (error) {
    console.error("Could not verify collection before transfer:", error);
    return false;
  }
}

async function sendFilteredToScript(trigger = document.activeElement) {
  if (filteredPlays.length === 0) {
    showToast("No plays to send — adjust your filters", { type: "warning" });
    return;
  }

  const transfer = _pbCollectionTransferSnapshot(filteredPlays);
  const scriptRef = script;
  const scriptState = JSON.stringify(script);
  const ok = await showConfirm(
    `Add ${transfer.selected.length} filtered plays to the practice script?`,
    { title: "Send to Script", icon: "📋", confirmText: "Add All", returnFocus: trigger },
  );
  if (!ok) return;

  if (!_pbCollectionTransferIsCurrent(transfer, true) || script !== scriptRef ||
      JSON.stringify(script) !== scriptState) {
    showToast("The filtered plays, script, or session changed. Review them before adding plays.", { type: "warning", duration: 7000 });
    return;
  }
  ensureFirstPeriod();
  const periodScriptRef = script;
  const periodScriptState = JSON.stringify(script);
  const periodRefs = script.slice();
  const targetSeparatorIndex = await pickTargetPeriodForAdd(transfer.selected.length, trigger);
  if (targetSeparatorIndex === null) return;
  if (!_pbCollectionTransferIsCurrent(transfer, true) || script !== periodScriptRef ||
      JSON.stringify(script) !== periodScriptState || script.length !== periodRefs.length ||
      script.some((item, index) => item !== periodRefs[index]) ||
      !script[targetSeparatorIndex]?.isSeparator) {
    showToast("The filtered plays, script, or session changed. Review them before adding plays.", { type: "warning", duration: 7000 });
    return;
  }

  saveScriptState();
  const playsToInsert = transfer.selected.map((play) => createScriptPlayFromPlaybook(play));
  const inserted = insertPlaysIntoPeriod(targetSeparatorIndex, playsToInsert);

  if (typeof renderScriptSoon === "function") {
    renderScriptSoon(() => {
      if (inserted.length && typeof flashScriptPlayAtIndex === "function") {
        flashScriptPlayAtIndex(inserted[0]);
      }
    });
  } else if (typeof renderScript === "function") {
    renderScript();
  }

  showToast(`Added ${inserted.length} plays to script`, {
    type: "success",
  });
}

async function sendFilteredToCallSheet(trigger = document.activeElement) {
  if (filteredPlays.length === 0) {
    showToast("No plays to send — adjust your filters", { type: "warning" });
    return;
  }

  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  const transfer = _pbCollectionTransferSnapshot(filteredPlays);
  const ok = await showConfirm(
    `Auto-place ${transfer.selected.length} filtered plays onto the call sheet based on their preferred fields?\n\nExisting call sheet plays will NOT be removed.`,
    { title: "Send to Call Sheet", icon: "📊", confirmText: "Place Plays", returnFocus: trigger },
  );
  if (!ok) return;
  if (!_pbCollectionTransferIsCurrent(transfer, true) || !_csTransferIsCurrent(sheetTransfer)) {
    _csTransferChanged();
    return;
  }

  const placed = _addPlaysToCallSheet(transfer.selected);
  if (placed === null) return;
  if (placed === 0) {
    showToast("No new entries to place on the Call Sheet", { type: "info" });
    return;
  }
  showToast(`Placed ${placed} entries on call sheet`, { type: "success" });
}

function _addPlaysToScript(playList) {
  saveScriptState();
  ensureFirstPeriod();

  playList.forEach((play) => {
    script.push(createScriptPlayFromPlaybook(play));
  });

  if (typeof renderScript === "function") renderScript();
}

function _addPlaysToCallSheet(playList) {
  if (!_csPrepareTransfer()) return null;
  if (typeof findMatchingCategories !== "function") {
    showToast("Call Sheet matching is unavailable.", { type: "error" });
    return null;
  }

  let totalPlaced = 0;

  for (const play of playList) {
    const categories = findMatchingCategories(play);
    if (categories.length === 0) continue;

    const wristbandNumber =
      typeof getWristbandNumberForPlay === "function"
        ? getWristbandNumberForPlay(play)
        : null;
    const hash = (play.preferredHash || "").toLowerCase().trim();
    for (const catId of categories) {
      const category = callSheet[catId] ||= { left: [], right: [] };
      const matches = (placed) => gamePlanTransferCallsMatch(placed, play);
      if (category.left.some(matches) || category.right.some(matches)) continue;

      let side;
      if (hash === "left" || hash === "l") {
        side = "left";
      } else if (hash === "right" || hash === "r") {
        side = "right";
      } else {
        side = category.left.length <= category.right.length ? "left" : "right";
      }
      category[side].push(copyPlayForCallSheet(play, { wristbandNumber }));
      totalPlaced++;
    }
  }

  if (totalPlaced === 0) return 0;
  if (typeof scheduleRenderCallSheet === "function") {
    scheduleRenderCallSheet();
  } else if (typeof renderCallSheet === "function") {
    renderCallSheet();
  }
  if (!saveCallSheet() || hasUnsavedCallSheetWrites()) return null;
  return totalPlaced;
}

function toggleCollectionsPanel({ returnFocus = true } = {}) {
  const panel = document.getElementById("pbCollectionsPanel");
  if (!panel) return;
  const trigger = document.getElementById("pbCollectionsTrigger");
  const isOpen = !panel.classList.contains("open");
  if (!isOpen) {
    if (returnFocus && _pbFilterDrawerOpen) {
      // Keep the document locked if Filters became a phone sheet while this drawer was open.
      _syncPbFilterDrawerLayer(document.getElementById("pbFilterDrawer"), true, { exclusive: false });
    }
    closeLayer(PB_COLLECTIONS_LAYER_ID, { returnFocus });
  }
  panel.classList.toggle("open", isOpen);
  panel.setAttribute("aria-hidden", String(!isOpen));
  panel.toggleAttribute("inert", !isOpen);
  trigger?.setAttribute("aria-expanded", String(isOpen));
  if (!isOpen) return;

  renderCollectionsPanel();
  const isPhone = document.body.classList.contains("is-phone-screen");
  openLayer(panel, {
    id: PB_COLLECTIONS_LAYER_ID,
    exclusive: false,
    blocking: isPhone,
    safeArea: isPhone,
    scrollElement: panel.querySelector(".pb-drawer-body"),
    initialFocus: panel.querySelector(".pb-drawer-close"),
    returnFocus: trigger,
    onEscape: () => toggleCollectionsPanel(),
  });
}

window.addEventListener("bc:layoutchange", () => {
  const layer = activeAppLayers.get(PB_COLLECTIONS_LAYER_ID);
  if (!layer) return;
  const isPhone = document.body.classList.contains("is-phone-screen");
  // Resize may change scroll ownership while a confirmation remains above Collections.
  syncLayerBlockingState(layer, isPhone);
  layer.element.classList.toggle("app-layer-safe-area", isPhone);
});

function updateCollectionsBadge() {
  const badge = document.getElementById("pbCollectionCount");
  if (!badge) return;
  const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
  badge.textContent = collections.length;
  badge.hidden = collections.length === 0;
}

function renderCollectionsPanel() {
  const list = document.getElementById("pbCollectionsList");
  if (!list) return;

  const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
  if (list.contains(document.activeElement)) {
    focusLayerElement(list.closest(".pb-drawer")?.querySelector(".pb-drawer-close"));
  }
  if (collections.length === 0) {
    list.innerHTML =
      '<div class="pb-collection-empty">No saved collections yet.<br>Filter your playbook and click <strong>Save Collection</strong> to create one.</div>';
    return;
  }

  list.innerHTML = collections
    .map((coll, idx) => {
      const date = coll.created ? new Date(coll.created).toLocaleDateString() : "";
      const label = escapeAttr(coll.name);
      const share = typeof canPublishTeamStream === "function" && canPublishTeamStream()
        ? `<button type="button" class="pb-coll-btn" data-action="shareCollectionToBulletin" data-arg="${idx}" title="Share to Bulletin Board" aria-label="Share ${label} to Bulletin Board">Share</button>` : "";
      return `
        <div class="pb-coll-card">
          <div class="pb-coll-info">
            <div class="pb-coll-name">${escapeHtml(coll.name)}</div>
            <div class="pb-coll-meta">${coll.count} plays${date ? " &middot; " + date : ""}</div>
          </div>
          <div class="pb-coll-actions">
            <button type="button" class="pb-coll-btn" data-action="loadCollection" data-idx="${idx}" aria-label="Load collection ${label}${coll.filterState ? " filters" : " into Playbook"}">${coll.filterState ? "Load filters" : "Load"}</button>
            <button type="button" class="pb-coll-btn" data-action="toggleCollectionSavedPlays" data-idx="${idx}" aria-label="Saved plays for ${label}" aria-controls="pbCollectionPlays${idx}" aria-expanded="false">Saved plays</button>
            <button type="button" class="pb-coll-btn" data-action="sendCollectionToScript" data-idx="${idx}" title="Send to script" aria-label="Send ${label} to script">&#128203; Script</button>
            <button type="button" class="pb-coll-btn" data-action="sendCollectionToCallSheet" data-idx="${idx}" title="Send to call sheet" aria-label="Send ${label} to call sheet">&#128202; Sheet</button>
            ${share}
            <button type="button" class="pb-coll-btn" data-action="renamePlayCollection" data-idx="${idx}" aria-label="Rename collection ${label}">Rename</button>
            <button type="button" class="pb-coll-btn danger" data-action="deleteCollection" data-idx="${idx}" title="Delete" aria-label="Delete collection ${label}">&times;</button>
          </div>
          <div class="pb-coll-details" id="pbCollectionPlays${idx}" hidden></div>
        </div>`;
    })
    .join("");
}

function initCollections() {
  updateCollectionsBadge();
}
