let _csPickerFiltered = [];
let draggedCallSheetPlay = null;
let _csPickerSelectionInFlight = false;
let _csPickerTarget = null;

function _csPickerWristbandKey(play) {
  return [play?.formation, play?.play, play?.personnel]
    .map((value) => String(value || "").trim().toLowerCase())
    .join("\u001f");
}

function _csPickerBuildRefreshContext({ gamePlanOnly = false, jvOnly = false } = {}) {
  const wristbandNumbers = new Map();
  (callSheetSettings.loadedWristbandPlays || []).forEach((play) => {
    const key = _csPickerWristbandKey(play);
    if (key && play?.wristbandNumber && !wristbandNumbers.has(key)) {
      wristbandNumbers.set(key, play.wristbandNumber);
    }
  });

  const usedKeys = typeof getCallSheetUsedPlayKeys === "function"
    ? getCallSheetUsedPlayKeys()
    : new Set();
  const locationsByKey = new Map();
  CALLSHEET_CATEGORIES.forEach((category) => {
    const data = callSheet?.[category.id];
    ["left", "right"].forEach((hash) => {
      (data?.[hash] || []).forEach((play) => {
        if (!play || play._blank || play._divider || typeof csPlayKey !== "function") return;
        const key = csPlayKey(play);
        const location = `${getCategoryDisplayName(category)} - ${hash === "left" ? "Left" : "Right"}`;
        const locations = locationsByKey.get(key) || [];
        if (!locations.includes(location)) locations.push(location);
        locationsByKey.set(key, locations);
      });
    });
  });

  const gamePlanMembership = gamePlanOnly && typeof getGamePlanBoardMembership === "function"
    ? getGamePlanBoardMembership()
    : null;
  const jvSignatures = (jvOnly || document.getElementById("csPickerJvCount")) && typeof _gpFlaggedSigs === "function"
    ? _gpFlaggedSigs("jv")
    : new Set();

  return { wristbandNumbers, usedKeys, locationsByKey, gamePlanMembership, jvSignatures };
}

function _csPickerIsInGamePlan(play, membership) {
  if (!membership || !play) return false;
  const signature = typeof _gpPlaySignature === "function" ? _gpPlaySignature(play) : "";
  const sourceId = typeof getStablePlaySourceId === "function"
    ? getStablePlaySourceId(play)
    : String(play.playbookId || play.sourcePlayId || play.originalPlayId || play.id || "").trim();
  return membership.signatures.has(signature) || Boolean(sourceId && membership.sourceIds.has(sourceId));
}

function clearCallSheetDropIndicators() {
  document
    .querySelectorAll(".cs-drop-before, .cs-drop-after, .cs-drop-target, .cs-drop-at-end")
    .forEach((element) => element.classList.remove("cs-drop-before", "cs-drop-after", "cs-drop-target", "cs-drop-at-end"));
}

function setCallSheetOverlayVisibility(overlayId, isOpen) {
  const overlay = document.getElementById(overlayId);
  if (!overlay) return null;

  overlay.classList.toggle("hidden", !isOpen);
  overlay.setAttribute("aria-hidden", isOpen ? "false" : "true");
  if (isOpen) {
    overlay.removeAttribute("inert");
  } else {
    overlay.setAttribute("inert", "");
  }

  return overlay;
}

function openCallSheetPlayPicker(categoryId, hash, trigger) {
  editingCategory = categoryId;
  editingHash = hash;
  _csPickerSelectionInFlight = false;
  _csPickerTarget = {
    sheet: callSheet,
    category: callSheet?.[categoryId],
    column: callSheet?.[categoryId]?.[hash],
    generation: _csAuthGeneration,
  };

  document.getElementById("callSheetPlaySearch").value = "";
  [
    "callSheetPickerPersonnel",
    "callSheetPickerFormation",
    "callSheetPickerPlayType",
    "callSheetPickerBack",
    "callSheetPickerTempo",
    "callSheetPickerSort",
  ].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });

  refreshCallSheetWristbandPlays();
  populateCallSheetPickerFilters();
  updatePickerSourceUI();
  _csPickerRestoreFilters();
  populateCallSheetPlayList();

  const overlay = setCallSheetOverlayVisibility("callSheetPickerOverlay", true);
  if (!overlay) return;
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "callSheetPickerOverlay",
      returnFocus: trigger,
      scrollElement: overlay.querySelector(".cell-popup") || overlay,
      blocking: true,
      onEscape: () => closeCallSheetPicker(),
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
  }
  if (!document.body.classList.contains("shell-phone")) {
    setTimeout(() => {
      if (!overlay.inert) document.getElementById("callSheetPlaySearch")?.focus();
    }, 0);
  }
}

function getCallSheetPickerSource() {
  return document.querySelector('input[name="callSheetSource"]:checked')?.value || "playbook";
}

function populateCallSheetPickerFilters() {
  const sets = {
    personnel: new Set(),
    formation: new Set(),
    back: new Set(),
    tempo: new Set(),
    type: new Set(),
  };
  const source = getCallSheetPickerSource() === "wristband" ? callSheetSettings.loadedWristbandPlays || [] : plays;
  const fields = Object.entries(sets);
  for (const play of source) {
    for (const [key, values] of fields) {
      const value = String(play?.[key] ?? "").trim();
      if (value) values.add(value);
    }
  }

  function fillDropdown(selectId, values, allLabel) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const active = select.value;
    if (active) values.add(active);
    const sorted = [...values].sort();
    select.innerHTML =
      `<option value="">${allLabel}</option>` +
      sorted
        .map(
          (value) =>
            `<option value="${escapeAttr(value)}">${escapeHtml(value)}</option>`,
        )
        .join("");
    select.value = active;
  }

  fillDropdown("callSheetPickerPersonnel", sets.personnel, "All Personnel");
  fillDropdown("callSheetPickerFormation", sets.formation, "All Formations");
  fillDropdown("callSheetPickerBack", sets.back, "All Backs");
  fillDropdown("callSheetPickerTempo", sets.tempo, "All Tempos");
  fillDropdown("callSheetPickerPlayType", sets.type, "All Types");

  const wristbandSelect = document.getElementById("callSheetWristbandSelect");
  if (wristbandSelect) {
    const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    wristbandSelect.innerHTML =
      '<option value="">Select Wristband...</option>' +
      saved
        .map(
          (wristband, index) =>
            `<option value="${index}">${escapeHtml(wristband.title || "Untitled")}</option>`,
        )
        .join("");
  }
}

function updateCallSheetPickerSource() {
  populateCallSheetPickerFilters();
  populateCallSheetPlayList();
}

function updatePickerSourceUI() {
  const source = getCallSheetPickerSource();
  const infoSpan = document.getElementById("pickerWristbandInfo");

  if (!infoSpan) return;

  if (
    callSheetSettings.loadedWristbandName &&
    callSheetSettings.loadedWristbandPlays?.length > 0
  ) {
    infoSpan.textContent = `(${callSheetSettings.loadedWristbandName}: ${callSheetSettings.loadedWristbandPlays.length} plays)`;
    infoSpan.className = source === "wristband" ? "text-success" : "text-muted";
    return;
  }

  infoSpan.textContent = source === "wristband" ? "(No wristband loaded)" : "";
  infoSpan.className = "text-danger";
}

function clearCsPickerSearch() {
  const input = document.getElementById("callSheetPlaySearch");
  if (input) {
    input.value = "";
    if (!document.body.classList.contains("shell-phone")) input.focus();
  }
  const button = document.getElementById("clearCsPickerSearch");
  if (button) button.classList.add("hidden");
  populateCallSheetPlayList();
}

function clearCsPickerFilters() {
  const search = document.getElementById("callSheetPlaySearch");
  if (search) search.value = "";
  const button = document.getElementById("clearCsPickerSearch");
  if (button) button.classList.add("hidden");
  [
    "callSheetPickerPersonnel",
    "callSheetPickerFormation",
    "callSheetPickerPlayType",
    "callSheetPickerBack",
    "callSheetPickerTempo",
    "callSheetPickerSort",
  ].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });
  ["csPickerGamePlanFilter", "csPickerJvFilter", "csPickerNotOnSheetFilter"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.checked = false;
  });
  updateCallSheetPickerSource();
}

// Persist last picker filter state within the session
let _csPickerLastFilters = null;

function _csPickerSaveFilters() {
  _csPickerLastFilters = {
    personnel: document.getElementById("callSheetPickerPersonnel")?.value || "",
    formation: document.getElementById("callSheetPickerFormation")?.value || "",
    playType: document.getElementById("callSheetPickerPlayType")?.value || "",
    back: document.getElementById("callSheetPickerBack")?.value || "",
    tempo: document.getElementById("callSheetPickerTempo")?.value || "",
    sort: document.getElementById("callSheetPickerSort")?.value || "",
  };
}

function _csPickerRestoreFilters() {
  if (!_csPickerLastFilters) return;
  const f = _csPickerLastFilters;
  const ids = [
    ["callSheetPickerPersonnel", f.personnel],
    ["callSheetPickerFormation", f.formation],
    ["callSheetPickerPlayType", f.playType],
    ["callSheetPickerBack", f.back],
    ["callSheetPickerTempo", f.tempo],
    ["callSheetPickerSort", f.sort],
  ];
  ids.forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (!el || !val) return;
    if (id !== "callSheetPickerSort" && !Array.from(el.options).some((option) => option.value === val)) {
      el.add(new Option(val, val));
    }
    el.value = val;
  });
}

function closeCallSheetPicker(eventOrOptions) {
  const event = eventOrOptions?.target ? eventOrOptions : null;
  if (event && event.target !== event.currentTarget) return;
  _csPickerSaveFilters();
  _csPickerTarget = null;
  if (typeof onCallSheetIndexCardPickerClosed === "function") onCallSheetIndexCardPickerClosed();
  if (typeof closeLayer === "function") {
    closeLayer("callSheetPickerOverlay", eventOrOptions?.returnFocus === false ? { returnFocus: false } : {});
  }
  setCallSheetOverlayVisibility("callSheetPickerOverlay", false);
}

function debouncedPopulateCallSheetPlayList() {
  if (!debouncedPopulateCallSheetPlayList._fn) {
    debouncedPopulateCallSheetPlayList._fn =
      typeof debounce === "function"
        ? debounce(populateCallSheetPlayList, 100)
        : populateCallSheetPlayList;
  }
  debouncedPopulateCallSheetPlayList._fn();
}

function populateCallSheetPlayList() {
  updatePickerSourceUI();

  const gamePlanOnly = document.getElementById("csPickerGamePlanFilter")?.checked || false;
  const jvOnly = document.getElementById("csPickerJvFilter")?.checked || false;
  const notOnSheetOnly = document.getElementById("csPickerNotOnSheetFilter")?.checked || false;
  const refreshContext = _csPickerBuildRefreshContext({ gamePlanOnly, jvOnly });

  // Update chip count badges
  const gpCountEl = document.getElementById("csPickerGamePlanCount");
  if (gpCountEl) {
    const membership = refreshContext.gamePlanMembership || (typeof getGamePlanBoardMembership === "function" ? getGamePlanBoardMembership() : null);
    const n = membership?.signatures?.size || 0;
    gpCountEl.textContent = n > 0 ? ` (${n})` : "";
  }
  const jvCountEl = document.getElementById("csPickerJvCount");
  if (jvCountEl) {
    const n = refreshContext.jvSignatures.size;
    jvCountEl.textContent = n > 0 ? ` (${n})` : "";
  }

  const search = document.getElementById("callSheetPlaySearch").value.toLowerCase().trim();
  const clearBtn = document.getElementById("clearCsPickerSearch");
  if (clearBtn) clearBtn.classList.toggle("hidden", !search);

  const personnelFilter = document.getElementById("callSheetPickerPersonnel")?.value || "";
  const formationFilter = document.getElementById("callSheetPickerFormation")?.value || "";
  const playTypeFilter = document.getElementById("callSheetPickerPlayType")?.value || "";
  const backFilter = document.getElementById("callSheetPickerBack")?.value || "";
  const tempoFilter = document.getElementById("callSheetPickerTempo")?.value || "";
  const sortBy = document.getElementById("callSheetPickerSort")?.value || "";
  const source = getCallSheetPickerSource();

  let sourceList;
  if (source === "wristband") {
    sourceList = (callSheetSettings.loadedWristbandPlays || []).map((play, index) => ({
      ...play,
      _sourceIdx: index,
    }));
  } else {
    sourceList = plays.map((play, index) => {
      const copy = { ...play, _sourceIdx: index };
      const wristbandNumber = refreshContext.wristbandNumbers.get(_csPickerWristbandKey(play));
      if (wristbandNumber) copy.wristbandNumber = wristbandNumber;
      return copy;
    });
  }
  const unloadedWristband = source === "wristband" && sourceList.length === 0;

  const usedCallSheetKeys = refreshContext.usedKeys;
  const notOnSheetCountEl = document.getElementById("csPickerNotOnSheetCount");
  if (notOnSheetCountEl) {
    const n =
      typeof csPlayKey === "function"
        ? sourceList.filter((play) => !usedCallSheetKeys.has(csPlayKey(play))).length
        : 0;
    notOnSheetCountEl.textContent = n > 0 ? ` (${n})` : "";
  }

  let filtered = sourceList;

  if (search) {
    const searchTerms = search.split(/\s+/).filter(Boolean);
    filtered = filtered.filter((play) => {
      const blob = [
        play.wristbandNumber == null ? "" : `#${play.wristbandNumber}`,
        play.type,
        play.personnel,
        play.formation,
        play.formTag1,
        play.formTag2,
        play.under,
        play.back,
        play.shift,
        play.motion,
        play.protection,
        play.lineCall,
        play.play,
        play.playTag1,
        play.playTag2,
        play.basePlay,
        play.oneWord,
        play.tempo,
        play.keyPlayer1,
        play.keyPlayer2,
        play.keyPlayer3,
        play.constraint1,
        play.constraint2,
        play.constraint3,
        play.deadVs,
        play.notes,
        play.preferredSituation,
        play.preferredFieldPosition,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchTerms.every((term) => blob.includes(term));
    });
  }

  const exactFilters = { personnel: personnelFilter, formation: formationFilter, type: playTypeFilter, back: backFilter, tempo: tempoFilter };
  for (const [field, value] of Object.entries(exactFilters)) {
    if (value) filtered = filtered.filter((play) => String(play[field] ?? "").trim() === value);
  }

  if (gamePlanOnly && refreshContext.gamePlanMembership) {
    filtered = filtered.filter((play) => _csPickerIsInGamePlan(play, refreshContext.gamePlanMembership));
  }
  if (jvOnly) {
    filtered = filtered.filter((play) => refreshContext.jvSignatures.has(typeof _gpPlaySignature === "function" ? _gpPlaySignature(play) : ""));
  }
  if (notOnSheetOnly && typeof csPlayKey === "function") {
    filtered = filtered.filter((play) => !usedCallSheetKeys.has(csPlayKey(play)));
  }

  if (sortBy) {
    filtered.sort((playA, playB) => {
      const valA = String(playA[sortBy] || "").toLowerCase();
      const valB = String(playB[sortBy] || "").toLowerCase();
      return valA.localeCompare(valB, undefined, { numeric: true });
    });
  }

  const countEl = document.getElementById("csPickerMatchCount");
  if (countEl) {
    const total = sourceList.length;
    if (unloadedWristband) {
      countEl.textContent = "";
    } else if (
      search ||
      personnelFilter ||
      formationFilter ||
      playTypeFilter ||
      backFilter ||
      tempoFilter ||
      gamePlanOnly ||
      jvOnly ||
      notOnSheetOnly
    ) {
      countEl.textContent = `${filtered.length} of ${total} plays${filtered.length > 150 ? " (showing first 150)" : ""}`;
    } else {
      countEl.textContent = `${total} plays${total > 150 ? " (showing first 150)" : ""}`;
    }
  }

  const container = document.getElementById("callSheetPlayList");
  _csPickerFiltered = filtered;

  container.innerHTML = filtered
    .slice(0, 150)
    .map((play, index) => {
      const marker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(play.personnel) : "";
      const code = getPersonnelCode(play.personnel);
      const bgColor = getPersonnelBgColor(play.personnel);
      const textColor = getPersonnelTextColor(play.personnel);
      const personnelMarkup = marker
        ? `<span class="personnel-code cs-personnel-marker" title="${escapeHtml(play.personnel || "")}">${marker}</span>`
        : `<span class="personnel-code" style="background: ${bgColor}; color: ${textColor};">${escapeHtml(code)}</span>`;
      const wristbandNum = play.wristbandNumber
        ? `<span class="wristband-badge">#${escapeHtml(play.wristbandNumber)}</span>`
        : "";
      const chips = [];
      if (play.type) {
        chips.push(
          `<span class="cs-picker-chip cs-picker-chip-type">${escapeHtml(play.type)}</span>`,
        );
      }
      if (play.back) chips.push(`<span class="cs-picker-chip">${escapeHtml(play.back)}</span>`);
      if (play.tempo) chips.push(`<span class="cs-picker-chip">${escapeHtml(play.tempo)}</span>`);
      const locations = typeof csPlayKey === "function"
        ? (refreshContext.locationsByKey.get(csPlayKey(play)) || [])
        : [];
      if (locations.length) {
        locations.forEach((location) => {
          chips.push(
            `<span class="cs-picker-chip cs-picker-chip-onsheet">${escapeHtml(location)}</span>`,
          );
        });
      }
      const chipHtml = chips.length > 0
        ? `<span class="cs-picker-chips">${chips.join("")}</span>`
        : "";

      return `
      <button type="button" class="picker-play cs-picker-row app-library-row" data-action="csPickerAddPlay" data-idx="${index}">
        ${wristbandNum}
        ${personnelMarkup}
        <span class="cs-picker-play-text">${escapeHtml(play.formation || "")} ${escapeHtml(play.protection || "")} <strong>${escapeHtml(play.play || "")}</strong></span>
        ${chipHtml}
      </button>
    `;
    })
    .join("");

  if (filtered.length === 0) {
    container.innerHTML = unloadedWristband
      ? '<div class="empty-state">No wristband loaded. Click "Load Wristband" button first.</div>'
      : '<div class="empty-state">No plays match your search. Try different terms or clear filters.</div>';
  }
}

function addCallSheetPlayFromPicker(playData) {
  // The picker is a delegated surface and may be reached by more than one
  // bubbling handler in an older cached shell. Claim the selection before any
  // data mutation so one coach click can only ever create one call.
  if (!editingCategory || !editingHash || _csPickerSelectionInFlight) return;
  if (!_csPickerTarget || _csPickerTarget.generation !== _csAuthGeneration ||
      _csPickerTarget.sheet !== callSheet || _csPickerTarget.category !== callSheet?.[editingCategory] ||
      !Array.isArray(_csPickerTarget.column) || _csPickerTarget.column !== callSheet?.[editingCategory]?.[editingHash] ||
      !CALLSHEET_CATEGORIES.some((category) => category.id === editingCategory)) {
    closeCallSheetPicker();
    showToast("The Call Sheet category changed. Reopen the play picker and try again.", { type: "warning" });
    return;
  }
  _csPickerSelectionInFlight = true;

  const wristbandNumber = getWristbandNumberForPlay(playData, callSheetSettings.loadedWristbandPlays);
  const play = typeof copyPlayForCallSheet === "function"
    ? copyPlayForCallSheet(playData, { wristbandNumber })
    : { ...playData, wristbandNumber };
  delete play._sourceIdx;

  // On an Index Card, re-use an existing canonical Call Sheet call when this
  // exact play is already present in the target column. The card can then add
  // it to its scoped view without creating another duplicate source row.
  const existing = typeof resolveCallSheetIndexCardPickerPlay === "function"
    ? resolveCallSheetIndexCardPickerPlay(play, editingCategory, editingHash)
    : null;
  const selectedPlay = existing || play;
  if (!existing) callSheet[editingCategory][editingHash].push(play);

  // Index Card buckets can be a scoped view of a Call Sheet category. Let
  // that editor retain the newly selected call before the shared renderer
  // refreshes, otherwise a smart bucket would hide the call it just added.
  if (typeof onCallSheetIndexCardPickerPlayAdded === "function") {
    onCallSheetIndexCardPickerPlayAdded(selectedPlay, editingCategory, editingHash);
  }

  closeCallSheetPicker();
  renderCallSheet();
  saveCallSheet();
}

let _csWristbandLoaderState = null;

function getCallSheetWristbandAutoCategory() {
  const categoryId = String(callSheetSettings.wristbandAutoCategoryId || "").trim();
  return CALLSHEET_CATEGORIES.find((category) => category.id === categoryId);
}

function collectCallSheetWristbandPassingPlays(wristbandPlays) {
  const passing = (Array.isArray(wristbandPlays) ? wristbandPlays : [])
    .filter((play) => isCallSheetPassingPlay(play) && isCallSheetPlayAllowed(play));
  return passing.filter((play, index) => passing.findIndex((other) => gamePlanTransferCallsMatch(play, other)) === index);
}

function updateCallSheetWristbandLoadPreview() {
  const index = document.getElementById("loadWristbandSelect").value;
  const preview = document.getElementById("loadWristbandPreview");
  const record = _csWristbandLoaderState?.records[index];
  const valid = Array.isArray(record?.cards);
  const numberedPlays = valid ? buildCallSheetWristbandPlays(record) : [];
  const canAdd = numberedPlays.length > 0;
  const counts = document.getElementById("loadWristbandCounts");
  const autoNotice = document.getElementById("loadWristbandAutoCategory");
  document.getElementById("loadWristbandLinkBtn").disabled = !valid;
  document.getElementById("loadWristbandAddBtn").disabled = !canAdd;
  document.getElementById("loadWristbandAddNote").hidden = !canAdd;
  preview.hidden = index === "";
  if (!valid) {
    counts.textContent = "This wristband has no readable card data.";
    autoNotice.hidden = true;
    return;
  }

  const cardCount = record.cards.length;
  const playCount = numberedPlays.length;
  const calls = CALLSHEET_CATEGORIES.flatMap(({ id }) =>
    ["left", "right"].flatMap((side) => callSheet[id]?.[side] || []));
  const matchingCalls = calls.filter((play) =>
    play && !play._blank && !play._divider && getWristbandNumberForPlay(play, numberedPlays) != null,
  ).length;
  counts.textContent =
    `${playCount} numbered play${playCount === 1 ? "" : "s"} across ${cardCount} card${cardCount === 1 ? "" : "s"}. ${matchingCalls} matching call${matchingCalls === 1 ? "" : "s"} on this sheet.`;

  const autoCategory = getCallSheetWristbandAutoCategory();
  autoNotice.hidden = !autoCategory;
  if (autoCategory) {
    const passCount = collectCallSheetWristbandPassingPlays(numberedPlays).length;
    const categoryName = getCategoryDisplayName(autoCategory);
    autoNotice.textContent = passCount
      ? `“Link numbers” replaces ${categoryName} with ${passCount} matching pass${passCount === 1 ? "" : "es"}.`
      : `“Link numbers” clears ${categoryName} because this wristband has zero eligible passing plays.`;
  }
}

function openLoadWristbandModal() {
  const select = document.getElementById("loadWristbandSelect");
  const modal = document.getElementById("loadWristbandModal");

  if (!select || !modal) {
    showToast("⚠️ Could not open wristband loader — try refreshing", {
      type: "warning",
    });
    return;
  }

  const sheetTransfer = _csPrepareTransfer();
  if (!sheetTransfer) return;
  let saved;
  try {
    saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [], { throwOnError: true });
  } catch (error) {
    console.error("Could not read saved wristbands:", error);
    showToast("Could not read saved wristbands. Try again before loading.", { type: "error" });
    return;
  }
  if (!Array.isArray(saved)) {
    console.error("Saved wristband library is invalid.");
    showToast("Saved wristband data is invalid. Review it before loading.", { type: "error" });
    return;
  }
  _csWristbandLoaderState = { sheetTransfer, records: saved, librarySnapshot: JSON.stringify(saved) };
  select.innerHTML =
    `<option value="">${saved.length ? "Select a wristband..." : "No saved wristbands"}</option>` +
    saved
      .map(
        (wristband, index) =>
          `<option value="${index}">${escapeHtml(wristband?.title || "Untitled wristband")}</option>`,
      )
      .join("");
  updateCallSheetWristbandLoadPreview();

  setCallSheetOverlayVisibility("loadWristbandModal", true);
  if (typeof openLayer === "function") {
    openLayer(modal, {
      id: "loadWristbandModal",
      scrollElement: modal.querySelector(".cell-popup") || modal,
      blocking: true,
      onEscape: () => closeLoadWristbandModal(),
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(modal);
  }
  setTimeout(() => select.focus(), 0);
}

function closeLoadWristbandModal(eventOrOptions) {
  const event = eventOrOptions?.target ? eventOrOptions : null;
  if (event && event.target !== event.currentTarget) return;
  _csWristbandLoaderState = null;
  if (typeof closeLayer === "function") {
    closeLayer("loadWristbandModal", eventOrOptions?.returnFocus === false ? { returnFocus: false } : {});
  }
  setCallSheetOverlayVisibility("loadWristbandModal", false);
}

function syncLoadedWristbandToCallSheetCategory(
  wristbandPlays = callSheetSettings.loadedWristbandPlays,
) {
  const categoryId = getCallSheetWristbandAutoCategory()?.id;
  if (!categoryId) return 0;
  const passingPlays = collectCallSheetWristbandPassingPlays(wristbandPlays);

  _csClearCategoryPlays(categoryId);
  passingPlays.forEach((play) => {
    const entry = typeof copyPlayForCallSheet === "function"
      ? copyPlayForCallSheet(play, { wristbandNumber: play.wristbandNumber || null })
      : { ...play };
    const hash = String(play.preferredHash || "").trim().toLowerCase();
    if (hash === "left" || hash === "l") {
      callSheet[categoryId].left.push(entry);
    } else if (hash === "right" || hash === "r") {
      callSheet[categoryId].right.push(entry);
    } else {
      const side =
        callSheet[categoryId].left.length <= callSheet[categoryId].right.length
          ? "left"
          : "right";
      callSheet[categoryId][side].push(entry);
    }
  });

  return passingPlays.length;
}

function verifyCallSheetWristbandLoad(loader, wristbandIdx) {
  let saved;
  try {
    saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [], { throwOnError: true });
  } catch (error) {
    console.error("Could not verify saved wristbands:", error);
    showToast("Could not verify saved wristbands. Try again before loading.", { type: "error" });
    return;
  }
  if (!loader || loader !== _csWristbandLoaderState ||
      document.getElementById("loadWristbandSelect").value !== wristbandIdx ||
      !_csTransferIsCurrent(loader.sheetTransfer) || JSON.stringify(saved) !== loader.librarySnapshot) {
    if (loader === _csWristbandLoaderState) closeLoadWristbandModal();
    _csTransferChanged();
    return;
  }
  const wristbandData = saved[Number(wristbandIdx)];

  if (!wristbandData || !Array.isArray(wristbandData.cards)) {
    showToast("⚠️ Could not load wristband data", { type: "warning" });
    return;
  }
  return wristbandData;
}

async function loadWristbandToCallSheet(mode) {
  const wristbandIdx = document.getElementById("loadWristbandSelect").value;
  if (wristbandIdx === "") {
    showToast("⚠️ Please select a wristband", { type: "warning" });
    return;
  }

  const loader = _csWristbandLoaderState;
  const wristbandData = verifyCallSheetWristbandLoad(loader, wristbandIdx);
  if (!wristbandData) return;
  const wristbandPlays = buildCallSheetWristbandPlays(wristbandData);
  const wristbandName = wristbandData.title || "Untitled wristband";
  let reviewed = null;
  if (mode === "add") {
    if (!wristbandPlays.length) return;
    const entries = wristbandPlays.map((play) => ({ play, wristbandNumber: play.wristbandNumber }));
    reviewed = await reviewCallSheetPlayTransfer([{ label: wristbandName, entries }], {
      title: "Add Wristband Plays", allowReplace: false, numberSource: "saved",
    });
    if (!reviewed || !verifyCallSheetWristbandLoad(loader, wristbandIdx)) return;
  }

  callSheetSettings.loadedWristbandName = wristbandName;
  callSheetSettings.loadedWristbandId = String(wristbandData.id || wristbandIdx);
  callSheetSettings.loadedWristbandPlays = wristbandPlays;
  let syncedCount = 0;
  if (reviewed) applyCallSheetPlayTransfer(reviewed.plan, { replace: false });
  else syncedCount = syncLoadedWristbandToCallSheetCategory(wristbandPlays);
  saveCallSheetSettings();

  refreshWristbandNumbers({ recordHistory: Boolean(reviewed) });

  closeLoadWristbandModal();
  if (hasUnsavedCallSheetWrites()) return;
  const linkReceipt = `Linked numbers from "${wristbandName}"`;
  if (reviewed) {
    showToast(`${getCallSheetPlayTransferReceipt(reviewed.plan)} · ${linkReceipt}`);
    return;
  }
  showToast(`${linkReceipt} · ${wristbandPlays.length} plays available in the picker` +
    (syncedCount > 0 ? ` · ${syncedCount} passing play${syncedCount === 1 ? "" : "s"} added to ${getCategoryDisplayName(getCallSheetWristbandAutoCategory())}` : ""));
}

function applyCallSheetWristbandNumbers({ sheet = callSheet, wristbandPlays = callSheetSettings.loadedWristbandPlays } = {}) {
  let changed = false;
  CALLSHEET_CATEGORIES.forEach((cat) => {
    ["left", "right"].forEach((hash) => {
      (sheet[cat.id]?.[hash] || []).forEach((play) => {
        if (!play || play._blank || play._divider) return;
        const number = getWristbandNumberForPlay(play, wristbandPlays);
        if ((play.wristbandNumber ?? null) === number) return;
        play.wristbandNumber = number;
        changed = true;
      });
    });
  });
  return changed;
}

function refreshWristbandNumbers({ recordHistory = false } = {}) {
  applyCallSheetWristbandNumbers();
  renderCallSheet();
  if (recordHistory) {
    saveCallSheet();
    return;
  }
  _csUndoInProgress = true;
  try { saveCallSheet(); } finally { _csUndoInProgress = false; }
}

function clearLoadedWristband() {
  if (!ensureCallSheetReady() || !getCallSheetLoadedWristbandSummary().linked) return false;
  if (hasUnsavedCallSheetWrites()) {
    _csShowRecoveryCaptureStatus("Retry the pending Call Sheet changes before unlinking the Wristband.");
    return false;
  }

  const settings = { ...callSheetSettings, loadedWristbandName: "", loadedWristbandId: "", loadedWristbandPlays: [] };
  const sheet = safeDeepClone(callSheet);
  const autoCategory = getCallSheetWristbandAutoCategory();
  if (autoCategory && sheet[autoCategory.id]) _csClearCategoryPlays(autoCategory.id, sheet);
  applyCallSheetWristbandNumbers({ sheet, wristbandPlays: settings.loadedWristbandPlays });
  const changes = [[STORAGE_KEYS.CALL_SHEET_SETTINGS, settings], [STORAGE_KEYS.CALL_SHEET, sheet]];
  try {
    if (!storageManager.setLocalRecordsTogether(changes)) {
      showToast("Could not unlink the Wristband. Use Clear loaded wristband to retry.", { type: "error" });
      return false;
    }
  } catch (error) {
    console.error("Could not complete Call Sheet Wristband unlink:", error);
    showToast("Could not complete the Wristband unlink. Review the saved Call Sheet before retrying.", { type: "error" });
    return false;
  }

  callSheetSettings = settings;
  callSheet = sheet;
  saveCallSheetState({ recordHistory: false });
  if (typeof updateSaveStatus === "function") updateSaveStatus("saved", "callsheet");
  _csCompleteAuthoredSave();
  changes.forEach(([key]) => window.queueCloudAutoPush?.(key, "set"));
  renderCallSheet();
  showToast("🗑️ Wristband unloaded");
  return true;
}

function removeCallSheetPlay(categoryId, hash, index) {
  callSheet[categoryId][hash].splice(index, 1);
  renderCallSheet();
  saveCallSheet();
}

// Touch devices do not reliably support HTML drag-and-drop. Keep drag for
// desktop, but provide a deterministic, accessible move control on phone.
function moveCallSheetPlay(arg) {
  const [categoryId, hash, rawIndex, rawDirection] = String(arg || "").split("|");
  const items = callSheet?.[categoryId]?.[hash];
  const index = Number(rawIndex);
  const direction = Number(rawDirection);
  const nextIndex = index + direction;
  if (!Array.isArray(items) || !Number.isInteger(index) || !Number.isInteger(direction)
    || index < 0 || index >= items.length || nextIndex < 0 || nextIndex >= items.length) return;
  [items[index], items[nextIndex]] = [items[nextIndex], items[index]];
  renderCallSheet();
  saveCallSheet();
}

function addCsBlankRow(arg) {
  const parts = String(arg || "").split(":");
  const catId = parts[0];
  const hash = parts[1];
  if (!catId || !hash || !callSheet[catId]) return;
  if (!Array.isArray(callSheet[catId][hash])) callSheet[catId][hash] = [];
  callSheet[catId][hash].push({ _blank: true });
  // A spacer belongs only to the hash where it was inserted. This lets a
  // one-sided call keep its opposite hash visibly open without adding a
  // second, unrelated blank to the other side of the category.
  renderCallSheet();
  saveCallSheet();
}

async function addCsDivider(arg) {
  const [catId, hash] = String(arg || "").split(":");
  if (!catId || !["left", "right"].includes(hash) || !callSheet?.[catId]) return;
  const category = callSheet[catId];
  const originalState = JSON.stringify(category);
  const originalGeneration = _csAuthGeneration;
  const label = await showPrompt("Divider text:", "", { title: "Add call-sheet divider", icon: "—" });
  if (label === null || !label.trim()) return;
  if (originalGeneration !== _csAuthGeneration || callSheet[catId] !== category || JSON.stringify(category) !== originalState) {
    showToast("The category changed. Reopen it before adding a divider.", { type: "warning" });
    return;
  }
  if (!Array.isArray(callSheet[catId][hash])) callSheet[catId][hash] = [];
  callSheet[catId][hash].push({ _divider: true, id: `cs-divider-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, label: label.trim() });
  renderCallSheet();
  saveCallSheet();
}

async function editCallSheetDivider(arg) {
  const [catId, hash, rawIndex] = String(arg || "").split("|");
  const index = Number(rawIndex);
  if (!["left", "right"].includes(hash) || !Number.isInteger(index) || index < 0) return;
  const items = callSheet?.[catId]?.[hash];
  const divider = items?.[index];
  if (!divider?._divider) return;
  const originalState = JSON.stringify(divider);
  const originalGeneration = _csAuthGeneration;
  const label = await showPrompt("Divider text:", divider.label || "", { title: "Edit call-sheet divider", icon: "—" });
  if (label === null) return;
  if (originalGeneration !== _csAuthGeneration || callSheet?.[catId]?.[hash] !== items ||
      items[index] !== divider || JSON.stringify(divider) !== originalState) {
    showToast("The divider changed. Reopen it before editing.", { type: "warning" });
    return;
  }
  if (!label.trim()) {
    items.splice(index, 1);
  } else {
    divider.label = label.trim();
  }
  renderCallSheet();
  saveCallSheet();
}

function handleCallSheetDragStart(event, categoryId, hash, index, indexCardBucketId = "") {
  draggedCallSheetPlay = { categoryId, hash, index, indexCardBucketId };
  event.dataTransfer.setData("source", "callsheet");
  // Chromium and Safari both require a text payload for a reliable internal
  // drag, even though the source data above is what our drop handler uses.
  event.dataTransfer.setData("text/plain", `${categoryId}:${hash}:${index}`);
  event.dataTransfer.effectAllowed = "move";
  event.target.closest(".callsheet-play, .cs-blank-row, .cs-divider-row")?.classList.add("dragging");
}

function handleCallSheetDragOver(event) {
  event.preventDefault();
  // Match dropEffect to the source's effectAllowed so the browser doesn't
  // silently reject the drop (e.g. drawer rows use "copy", internal moves use
  // "move"). "copyMove" / "all" / "uninitialized" fall back to "move".
  const allowed = event.dataTransfer?.effectAllowed || "";
  event.dataTransfer.dropEffect = allowed === "copy" ? "copy" : "move";

  const target = event.target.closest(".callsheet-play, .cs-blank-row, .cs-divider-row");
  const hashColumn = event.target.closest("[data-drop='csHashDrop']");
  clearCallSheetDropIndicators();
  if (target) {
    const bounds = target.getBoundingClientRect();
    const placeAfter = event.clientY > bounds.top + (bounds.height / 2);
    target.classList.add("cs-drop-target", placeAfter ? "cs-drop-after" : "cs-drop-before");
  } else if (hashColumn) {
    hashColumn.classList.add("cs-drop-target", "cs-drop-at-end");
  }
}

function handleCallSheetDrop(event, targetCategory, targetHash, indexCardBucketId = "") {
  event.preventDefault();

  const targetPlay = event.target.closest(".callsheet-play, .cs-blank-row, .cs-divider-row");
  const placeAfter = Boolean(targetPlay?.classList.contains("cs-drop-after"));
  let insertIdx = -1;
  if (targetPlay) {
    insertIdx = parseInt(targetPlay.dataset.index, 10);
    if (!Number.isNaN(insertIdx) && placeAfter) insertIdx += 1;
  }
  clearCallSheetDropIndicators();

  if (!callSheet[targetCategory]) {
    callSheet[targetCategory] = { left: [], right: [] };
  }
  if (!Array.isArray(callSheet[targetCategory][targetHash])) {
    callSheet[targetCategory][targetHash] = [];
  }

  if (draggedCallSheetPlay) {
    const { categoryId, hash, index, indexCardBucketId: sourceIndexCardBucketId } = draggedCallSheetPlay;

    if (
      categoryId === targetCategory &&
      hash === targetHash &&
      index < insertIdx
    ) {
      insertIdx--;
    }

    const play = callSheet[categoryId]?.[hash]?.splice(index, 1)[0];
    if (!play) {
      draggedCallSheetPlay = null;
      return;
    }

    if (
      insertIdx >= 0 &&
      insertIdx < callSheet[targetCategory][targetHash].length
    ) {
      callSheet[targetCategory][targetHash].splice(insertIdx, 0, play);
    } else {
      callSheet[targetCategory][targetHash].push(play);
    }

    if (indexCardBucketId && typeof onCallSheetIndexCardDroppedPlay === "function") onCallSheetIndexCardDroppedPlay(play, indexCardBucketId);
    if (sourceIndexCardBucketId && typeof onCallSheetIndexCardMovedPlay === "function") {
      onCallSheetIndexCardMovedPlay(play, sourceIndexCardBucketId, indexCardBucketId);
    }

    // Clear state + dragging classes BEFORE re-render. renderCallSheet
    // wipes the grid DOM, detaching the source row -- after which dragend
    // does NOT bubble to document, so any cleanup deferred to dragend would
    // be lost.
    draggedCallSheetPlay = null;
    document.querySelectorAll(".callsheet-play.dragging, .cs-blank-row.dragging, .cs-divider-row.dragging").forEach((el) => el.classList.remove("dragging"));
    clearCallSheetDropIndicators();

    renderCallSheet();
    saveCallSheet();
    return;
  }

  const source = event.dataTransfer?.getData("source");
  let droppedPlay = null;

  if (source === "available") {
    const playIndex = parseInt(event.dataTransfer.getData("playIndex"), 10);
    if (!Number.isNaN(playIndex) && filteredPlays[playIndex]) {
      droppedPlay = filteredPlays[playIndex];
    }
  } else if (source === "script") {
    const scriptIndex = parseInt(event.dataTransfer.getData("scriptIndex"), 10);
    if (
      !Number.isNaN(scriptIndex) &&
      script[scriptIndex] &&
      !script[scriptIndex].isSeparator
    ) {
      droppedPlay = script[scriptIndex];
    }
  } else if (source === "gameplan") {
    const gpIndex = parseInt(event.dataTransfer.getData("gpIndex"), 10);
    const arr = Array.isArray(window._gpDrawerVisiblePlays)
      ? window._gpDrawerVisiblePlays
      : [];
    if (!Number.isNaN(gpIndex) && arr[gpIndex]) {
      droppedPlay = arr[gpIndex];
    }
  }

  if (!droppedPlay) return;

  const playToInsert = { ...droppedPlay };
  delete playToInsert._sourceIdx;
  if (typeof getWristbandNumberForPlay === "function") {
    playToInsert.wristbandNumber = getWristbandNumberForPlay(playToInsert);
  }

  if (
    insertIdx >= 0 &&
    insertIdx < callSheet[targetCategory][targetHash].length
  ) {
    callSheet[targetCategory][targetHash].splice(insertIdx, 0, playToInsert);
  } else {
    callSheet[targetCategory][targetHash].push(playToInsert);
  }

  if (indexCardBucketId && typeof onCallSheetIndexCardDroppedPlay === "function") onCallSheetIndexCardDroppedPlay(playToInsert, indexCardBucketId);

  renderCallSheet();
  saveCallSheet();
}

function csPickerAddPlay(el) {
  const idx = parseInt(el.dataset?.idx ?? el, 10);
  const play = _csPickerFiltered[idx];
  if (play) addCallSheetPlayFromPicker(play);
}

document.addEventListener("DOMContentLoaded", () => {
  // Persist Quick Actions collapsible open/closed state
  const quickWrap = document.getElementById("csQuickActionsWrap");
  if (quickWrap) {
    const qaBtn = quickWrap.querySelector(".cs-toolbar-secondary-summary");
    const stored = storageManager.get(STORAGE_KEYS.CALLSHEET_QUICK_ACTIONS_OPEN, null);
    if (stored === true && qaBtn) toggleCollapsiblePanel(qaBtn);
    if (qaBtn) {
      const obs = new MutationObserver(() => {
        _csWriteWorkingRecord(
          STORAGE_KEYS.CALLSHEET_QUICK_ACTIONS_OPEN,
          qaBtn.getAttribute("aria-expanded") === "true",
        );
      });
      obs.observe(qaBtn, { attributes: true, attributeFilter: ["aria-expanded"] });
    }
  }

  const grid = document.getElementById("callSheetGrid");
  if (grid) {
    grid.addEventListener("dblclick", (event) => {
      const el = event.target.closest("[data-dblaction]");
      if (!el) return;
      const action = el.dataset.dblaction;
      const cat = el.dataset.cat;
      if (action === "editCategoryName" && cat) editCategoryName(cat);
      else if (action === "editCategoryNote" && cat) editCategoryNote(cat);
    });

    grid.addEventListener("contextmenu", (event) => {
      const play = event.target.closest(".callsheet-play:not(.cs-index-divider)");
      if (!play) return;
      const { category, hash, index } = play.dataset;
      if (category && hash && index !== undefined) {
        openCallSheetCellMenu(play, event);
      }
    });
    grid.addEventListener("click", (event) => {
      if (event.ctrlKey && event.button === 0) return;
      const play = event.target.closest(".callsheet-play:not(.cs-index-divider)");
      if (!play || event.target.closest("button, a, input, select, textarea, [data-action], .cs-reorder-grip, .cs-disc-warning")) return;
      const { category, hash, index } = play.dataset;
      if (category && hash && index !== undefined) {
        openCallSheetCellMenu(play, event);
      }
    });

    grid.addEventListener("dragstart", (event) => {
      const catDrag = event.target.closest("[data-drag='catDrag']");
      if (catDrag) {
        handleCatDragStart(event, catDrag.dataset.cat);
        return;
      }
      const play = event.target.closest(".callsheet-play, .cs-blank-row, .cs-divider-row");
      if (!play) return;
      // Index Cards own their compact ordering. Their dedicated drag handler
      // has already claimed this event in capture phase; never turn that drag
      // into a mutation of the underlying Call Sheet array.
      if (event.dataTransfer?.getData("application/x-bcoffense-index-play")) return;
      const { category, hash, index } = play.dataset;
      handleCallSheetDragStart(event, category, hash, parseInt(index, 10), play.dataset.csCardBucket || "");
    });

    grid.addEventListener("dragover", (event) => {
      const dragTypes = Array.from(event.dataTransfer?.types || []);
      if (dragTypes.includes("application/x-bcoffense-index-play")
        || dragTypes.includes("application/x-bcoffense-index-bucket")) return;
      const category = event.target.closest(".callsheet-category");
      if (draggedCatId && category) {
        handleCatDragOver(event);
        return;
      }
      const hashCol = event.target.closest("[data-drop='csHashDrop']");
      if (hashCol || event.target.closest(".callsheet-play, .cs-blank-row, .cs-divider-row")) {
        handleCallSheetDragOver(event);
      }
    });

    grid.addEventListener("drop", (event) => {
      const dragTypes = Array.from(event.dataTransfer?.types || []);
      if (dragTypes.includes("application/x-bcoffense-index-play")
        || dragTypes.includes("application/x-bcoffense-index-bucket")) return;
      const category = event.target.closest(".callsheet-category");
      if (draggedCatId && category) {
        handleCatDrop(event, category.dataset.category);
        return;
      }
      const hashCol = event.target.closest("[data-drop='csHashDrop']");
      if (hashCol) {
        handleCallSheetDrop(event, hashCol.dataset.cat, hashCol.dataset.hash, hashCol.dataset.csCardBucket || "");
      }
    });

    grid.addEventListener("dragend", (event) => {
      const catDrag = event.target.closest("[data-drag='catDrag']");
      if (catDrag) handleCatDragEnd(event);
      const play = event.target.closest(".callsheet-play, .cs-blank-row, .cs-divider-row");
      if (play) {
        play.classList.remove("dragging");
        draggedCallSheetPlay = null;
      }
      document
        .querySelectorAll(".callsheet-play.dragging, .cs-blank-row.dragging, .cs-divider-row.dragging")
        .forEach((element) => element.classList.remove("dragging"));
      clearCallSheetDropIndicators();
    });

  }

  document.body.addEventListener("dragstart", (event) => {
    const sortItem = event.target.closest("[data-drag='csSortDrag']");
    if (sortItem) handleCsSortDragStart(event, parseInt(sortItem.dataset.idx, 10));
  });
  document.body.addEventListener("dragover", (event) => {
    const sortItem = event.target.closest("[data-drag='csSortDrag']");
    if (sortItem) handleCsSortDragOver(event);
  });
  document.body.addEventListener("drop", (event) => {
    const sortItem = event.target.closest("[data-drag='csSortDrag']");
    if (sortItem) handleCsSortDrop(event, parseInt(sortItem.dataset.idx, 10));
  });
  document.body.addEventListener("dragend", (event) => {
    const sortItem = event.target.closest("[data-drag='csSortDrag']");
    if (sortItem) handleCsSortDragEnd(event);
  });
});

// A saved wristband can be renumbered after it was loaded (numbering style,
// card order, moved plays). Refresh the numbers stored on call sheet plays,
// but write nothing when no number actually changed.
let _csWristbandRefreshTimer = null;
function refreshLoadedWristbandNumbersIfChanged() {
  if (!refreshCallSheetWristbandPlays()) return false;
  if (document.querySelector('#callSheetPickerOverlay[aria-hidden="false"]')) updateCallSheetPickerSource();
  if (!applyCallSheetWristbandNumbers()) return false;
  renderCallSheet();
  _csUndoInProgress = true;
  try { saveCallSheet(); } finally { _csUndoInProgress = false; }
  return true;
}

document.addEventListener("wristband-record-saved", (event) => {
  if (!callSheetSettings?.loadedWristbandId
    || String(event.detail?.id) !== String(callSheetSettings.loadedWristbandId)) return;
  clearTimeout(_csWristbandRefreshTimer);
  _csWristbandRefreshTimer = setTimeout(() => {
    try {
      refreshLoadedWristbandNumbersIfChanged();
    } catch (error) {
      console.warn("Call sheet wristband numbers could not refresh:", error);
    }
  }, 600);
});
