let currentEditingCell = { cardIdx: null, cellIdx: null };
let pendingBgColor = "";
let pendingTextColor = UI_COLORS.textBlack;
let pendingPlaySelection = null;
let pendingMarkers = [];
let pendingMarkerPlacement = "prefix";
let pendingExtraPersonnel = [];
let pendingPersonnelVariantId = "base";
let pendingPersonnelDisplayVariantIds = [];
let pendingPreShift = [];
let pendingFormationTags = [];
let pendingBackTags = [];
let pendingComponentOrder = [];
let pendingComponentNoVowels = [];
let pendingCustomWriteIn = "";
let pendingPlayerRuleSources = {};
let pendingPlayerAssignmentOverrides = {};

function renderPendingPreShiftList() {
  const input = document.getElementById("cellPreShiftInput");
  if (!input) return;
  renderPendingParenList(
    "cellPreShiftList",
    pendingPreShift,
    "removeWbPendingPreShift",
    "No pre-shifts added",
  );
}

function addWbPendingPreShift(value) {
  const input = document.getElementById("cellPreShiftInput");
  const nextValue = normalizeParenValue(value || input?.value || "");
  if (!nextValue) return;

  if (!pendingPreShift.includes(nextValue)) {
    pendingPreShift.push(nextValue);
  }

  if (input) {
    input.value = "";
    input.focus();
  }
  renderPendingPreShiftList();
}

function removeWbPendingPreShift(index) {
  const parsedIndex = parseInt(index, 10);
  if (!Number.isInteger(parsedIndex) || parsedIndex < 0) return;
  pendingPreShift = pendingPreShift.filter((_, idx) => idx !== parsedIndex);
  renderPendingPreShiftList();
}

function initWbPreShiftInput() {
  const input = document.getElementById("cellPreShiftInput");
  if (!input || input.dataset.bound === "true") return;
  input.dataset.bound = "true";
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addWbPendingPreShift();
  });
}

function renderPendingExtraPersonnelList() {
  renderPendingParenList(
    "cellExtraPersonnelList",
    pendingExtraPersonnel,
    "removeWbPendingExtraPersonnel",
    "No extra personnel added",
  );
}

function addWbPendingExtraPersonnel(value) {
  const input = document.getElementById("cellExtraPersonnelInput");
  const additions = String(value || input?.value || "")
    .split(/[;,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!additions.length) return;
  additions.forEach((entry) => {
    if (!pendingExtraPersonnel.includes(entry)) pendingExtraPersonnel.push(entry);
  });
  if (input) {
    input.value = "";
    input.focus();
  }
  renderPendingExtraPersonnelList();
}

function removeWbPendingExtraPersonnel(index) {
  const parsedIndex = parseInt(index, 10);
  if (!Number.isInteger(parsedIndex) || parsedIndex < 0) return;
  pendingExtraPersonnel = pendingExtraPersonnel.filter((_, idx) => idx !== parsedIndex);
  renderPendingExtraPersonnelList();
}

function initWbExtraPersonnelInput() {
  const input = document.getElementById("cellExtraPersonnelInput");
  if (!input || input.dataset.bound === "true") return;
  input.dataset.bound = "true";
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addWbPendingExtraPersonnel();
  });
}

function renderPendingFormationTagList() {
  renderPendingParenList(
    "cellFormationTagList",
    pendingFormationTags,
    "removeWbPendingFormationTag",
    "No formation tags added",
    "cycleWbPendingFormationTagDisplay",
  );
}

function addWbPendingFormationTag(value) {
  const input = document.getElementById("cellFormationTagInput");
  const nextValue = normalizeParenValue(value || input?.value || "");
  if (!nextValue) return;

  if (!pendingFormationTags.some((entry) => entry.value === nextValue)) {
    pendingFormationTags.push({ value: nextValue, display: "full" });
  }

  if (input) {
    input.value = "";
    input.focus();
  }
  renderPendingFormationTagList();
}

function removeWbPendingFormationTag(index) {
  const parsedIndex = parseInt(index, 10);
  if (!Number.isInteger(parsedIndex) || parsedIndex < 0) return;
  pendingFormationTags = pendingFormationTags.filter((_, idx) => idx !== parsedIndex);
  renderPendingFormationTagList();
}

function cycleWbPendingFormationTagDisplay(index) {
  const parsedIndex = parseInt(index, 10);
  if (!Number.isInteger(parsedIndex) || parsedIndex < 0 || !pendingFormationTags[parsedIndex]) return;
  const current = normalizeCustomTagEntry(pendingFormationTags[parsedIndex]);
  const nextDisplay =
    current.display === "full"
      ? "no-vowels"
      : current.display === "no-vowels"
        ? "initial"
        : "full";
  pendingFormationTags[parsedIndex] = { ...current, display: nextDisplay };
  renderPendingFormationTagList();
}

function clearWbPendingFormationTags() {
  pendingFormationTags = [];
  renderPendingFormationTagList();
  document.getElementById("cellFormationTagInput")?.focus();
}

function initWbFormationTagInput() {
  const input = document.getElementById("cellFormationTagInput");
  if (!input || input.dataset.bound === "true") return;
  input.dataset.bound = "true";
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addWbPendingFormationTag();
  });
}

function renderPendingBackTagList() {
  renderPendingParenList(
    "cellBackTagList",
    pendingBackTags,
    "removeWbPendingBackTag",
    "No back tags added",
    "cycleWbPendingBackTagDisplay",
  );
}

function addWbPendingBackTag(value) {
  const input = document.getElementById("cellBackTagInput");
  const nextValue = normalizeParenValue(value || input?.value || "");
  if (!nextValue) return;

  if (!pendingBackTags.some((entry) => entry.value === nextValue)) {
    pendingBackTags.push({ value: nextValue, display: "full" });
  }

  if (input) {
    input.value = "";
    input.focus();
  }
  renderPendingBackTagList();
}

function removeWbPendingBackTag(index) {
  const parsedIndex = parseInt(index, 10);
  if (!Number.isInteger(parsedIndex) || parsedIndex < 0) return;
  pendingBackTags = pendingBackTags.filter((_, idx) => idx !== parsedIndex);
  renderPendingBackTagList();
}

function cycleWbPendingBackTagDisplay(index) {
  const parsedIndex = parseInt(index, 10);
  if (!Number.isInteger(parsedIndex) || parsedIndex < 0 || !pendingBackTags[parsedIndex]) return;
  const current = normalizeCustomTagEntry(pendingBackTags[parsedIndex]);
  const nextDisplay =
    current.display === "full"
      ? "no-vowels"
      : current.display === "no-vowels"
        ? "initial"
        : "full";
  pendingBackTags[parsedIndex] = { ...current, display: nextDisplay };
  renderPendingBackTagList();
}

function clearWbPendingBackTags() {
  pendingBackTags = [];
  renderPendingBackTagList();
  document.getElementById("cellBackTagInput")?.focus();
}

function initWbBackTagInput() {
  const input = document.getElementById("cellBackTagInput");
  if (!input || input.dataset.bound === "true") return;
  input.dataset.bound = "true";
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addWbPendingBackTag();
  });
}

function resetWristbandCellPopupPendingState() {
  pendingBgColor = "";
  pendingTextColor = UI_COLORS.textBlack;
  pendingPlaySelection = null;
  pendingMarkers = [];
  pendingMarkerPlacement = "prefix";
  pendingExtraPersonnel = [];
  pendingPersonnelVariantId = "base";
  pendingPersonnelDisplayVariantIds = [];
  pendingPreShift = [];
  pendingFormationTags = [];
  pendingBackTags = [];
  pendingComponentOrder = [];
  pendingComponentNoVowels = [];
  pendingCustomWriteIn = "";
  pendingPlayerRuleSources = {};
  pendingPlayerAssignmentOverrides = {};
}

function setWristbandCellPopupPendingState(currentPlay, existing = {}) {
  resetWristbandCellPopupPendingState();
  pendingBgColor = existing.bgColor || "";
  pendingTextColor = existing.textColor || UI_COLORS.textBlack;
  pendingMarkers = getCellMarkerValues(existing);
  pendingMarkerPlacement = getCellMarkerPlacement(
    existing,
    getWristbandDisplayOptions(),
  );
  pendingExtraPersonnel = getCustomExtraPersonnelValues(existing);
  pendingPersonnelVariantId = String(existing.personnelVariantId || "base").trim() || "base";
  pendingPersonnelDisplayVariantIds = Array.isArray(existing.personnelDisplayVariantIds)
    ? [...new Set(existing.personnelDisplayVariantIds.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];
  pendingPreShift = getCustomPreShiftValues(existing);
  pendingFormationTags = getCustomFormationTagEntries(existing);
  pendingBackTags = getCustomBackTagEntries(existing);
  pendingComponentOrder = Array.isArray(existing.componentOrder)
    ? existing.componentOrder.filter(
      (id) => typeof id === "string" && WB_CELL_TOKEN_LABELS[id],
    )
    : [];
  pendingComponentNoVowels = normalizeWbComponentNoVowels(existing.componentNoVowels);
  pendingCustomWriteIn = existing.customWriteIn || "";
  pendingPlayerRuleSources = normalizePlayerRuleSources(
    existing.playerRuleSources,
  );
  pendingPlayerAssignmentOverrides = normalizePlayerAssignmentOverrides(
    existing.playerAssignmentOverrides,
  );
  pendingPlaySelection = currentPlay || null;
}

function getWristbandPendingCellCustomization() {
  return (
    buildWristbandCellCustomization({
      bgColor: pendingBgColor,
      textColor: pendingTextColor,
      markers: pendingMarkers,
      markerPlacement: pendingMarkerPlacement,
      extraPersonnel: pendingExtraPersonnel.join("; "),
      personnelVariantId: pendingPersonnelVariantId,
      personnelDisplayVariantIds: pendingPersonnelDisplayVariantIds,
      preShift: pendingPreShift.join("; "),
      formationTags: pendingFormationTags,
      backTags: pendingBackTags,
      componentOrder: pendingComponentOrder,
      componentNoVowels: pendingComponentNoVowels,
      customWriteIn: pendingCustomWriteIn,
      playerRuleSources: pendingPlayerRuleSources,
      playerAssignmentOverrides: pendingPlayerAssignmentOverrides,
    }) || {}
  );
}

function renderWbComponentVowelControls() {
  const container = document.getElementById("cellComponentVowelControls");
  if (!container) return;
  container.innerHTML = [...WB_CELL_VOWEL_TOKEN_IDS].map((id) => {
    const checked = pendingComponentNoVowels.includes(id) ? "checked" : "";
    return `<label class="wb-component-vowel-option"><input type="checkbox" ${checked} data-onchange="toggleWbComponentNoVowels" data-arg="${escapeHtml(id)}" data-pass="event" />${escapeHtml(WB_CELL_TOKEN_LABELS[id])}</label>`;
  }).join("");
}

function toggleWbComponentNoVowels(id, event) {
  if (!WB_CELL_VOWEL_TOKEN_IDS.has(id)) return;
  const selected = new Set(pendingComponentNoVowels);
  if (event?.target?.checked) selected.add(id);
  else selected.delete(id);
  pendingComponentNoVowels = [...selected];
}

function syncCellPopupForSelection(cardIdx, cellIdx, play, custom = {}) {
  const hasPlay = play !== null;
  const cardOffset = cardIdx * getActiveWristbandCellCount();
  const displayNum = cellIdx + WRISTBAND_OFFSET + cardOffset;

  document.getElementById("cellPopupTitle").textContent = hasPlay
    ? `📝 Edit Cell #${displayNum}`
    : `➕ Add Play to Cell #${displayNum}`;

  document.getElementById("cellPopupPlayInfo").classList.toggle("hidden", !hasPlay);
  document.getElementById("cellPopupPlaySelector").classList.toggle("hidden", hasPlay);
  document.getElementById("cellPopupColors").classList.toggle("hidden", !hasPlay);

  if (hasPlay) {
    document.getElementById("cellPopupPlayName").innerHTML =
      `<strong>Current Play:</strong> ${renderWristbandCellCall(play, custom, getWristbandDisplayOptions())}`;
  }
  renderWbComponentVowelControls();
}

function openCellPopup(cardIdx, cellIdx, event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  const cardData = wristbandCards[cardIdx]?.data;
  if (!cardData) return;

  const emptyOverlay = document.querySelector(".wb-grid-empty-state.visible");
  if (emptyOverlay) emptyOverlay.classList.remove("visible");

  currentEditingCell = { cardIdx, cellIdx };

  const overlay = document.getElementById("cellPopupOverlay");
  if (!overlay._focusTrapAdded) {
    trapFocus(overlay);
    overlay.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeCellPopup();
      }
    });
    overlay._focusTrapAdded = true;
  }
  initCellPopupKeyNav();
  const currentPlay = cardData[cellIdx];
  const key = `${cardIdx}-${cellIdx}`;
  const existing = cellCustomizations[key] || {};
  setWristbandCellPopupPendingState(currentPlay, existing);
  syncCellPopupForSelection(cardIdx, cellIdx, currentPlay, existing);

  if (currentPlay === null) {
    document.getElementById("cellPlaySearch").value = "";
    populateCellPlayList();
  }

  updateSwatchSelection("bgColorSwatches", pendingBgColor);
  updateSwatchSelection("textColorSwatches", pendingTextColor);
  updateCellMarkerSelection(pendingMarkers);
  updateCellMarkerPlacementSelection(pendingMarkerPlacement);
  document.getElementById("cellCustomWriteIn").value = pendingCustomWriteIn;
  document.getElementById("cellExtraPersonnelInput").value = "";
  document.getElementById("cellPreShiftInput").value = "";
  document.getElementById("cellFormationTagInput").value = "";
  document.getElementById("cellBackTagInput").value = "";
  populateWbPersonnelDatalist();
  renderWbPersonnelVariantControls(currentPlay);
  populateWbPreShiftDatalist();
  populateWbFormationTagDatalist();
  populateWbBackTagDatalist();
  initWbPreShiftInput();
  initWbExtraPersonnelInput();
  initWbFormationTagInput();
  initWbBackTagInput();
  renderPendingExtraPersonnelList();
  renderPendingPreShiftList();
  renderPendingFormationTagList();
  renderPendingBackTagList();

  setWristbandOverlayVisibility(overlay, true);
  if (typeof openLayer === "function") {
    openLayer(overlay, { id: "wb-cell-popup", exclusive: false, trapFocus: false });
  }

  if (!currentPlay) {
    setTimeout(() => document.getElementById("cellPlaySearch")?.focus(), 50);
  }
}

function showPlaySelector() {
  document.getElementById("cellPopupPlaySelector").classList.remove("hidden");
  document.getElementById("cellPlaySearch").value = "";
  populateCellPlayList();
}

function populateCellPlayList() {
  highlightedPlayIndex = -1;
  const filterState = getWristbandFilterState({
    searchInputId: "cellPlaySearch",
  });

  const filtered = plays.filter((play) =>
    matchesWristbandPlayFilters(play, filterState, { searchMode: "fullCall" }),
  );

  const container = document.getElementById("cellPlayList");
  if (filtered.length === 0) {
    container.innerHTML = `<div class="wb-avail-empty">No plays match filters</div>`;
    return;
  }

  container.innerHTML = filtered
    .slice(0, 50)
    .map(
      (play) => `
      <div class="cell-play-option" data-action="selectPlayForCell" data-idx="${plays.indexOf(play)}">
        <span class="cell-play-option-type">${escapeHtml(play.type || "Play")}</span> ${getFullCall(play)}
      </div>
    `,
    )
    .join("");
}

function filterCellPlays() {
  populateCellPlayList();
}

function selectPlayForCell(playIndex) {
  const { cardIdx, cellIdx } = currentEditingCell;
  if (cardIdx === null || cellIdx === null) return;

  const play = plays[playIndex];
  mutateWristbandState(() => {
    wristbandCards[cardIdx].data[cellIdx] = play;
  });
  pendingPlaySelection = play;
  syncCellPopupForSelection(
    cardIdx,
    cellIdx,
    play,
    getWristbandPendingCellCustomization(),
  );
}

function removeCellPlayFromPopup() {
  const { cardIdx, cellIdx } = currentEditingCell;
  if (cardIdx === null || cellIdx === null) return;

  const key = `${cardIdx}-${cellIdx}`;
  mutateWristbandState(() => {
    wristbandCards[cardIdx].data[cellIdx] = null;
    delete cellCustomizations[key];
  });

  closeCellPopup();
}

function closeCellPopup(event) {
  if (event && event.target !== event.currentTarget) return;
  setWristbandOverlayVisibility("cellPopupOverlay", false);
  if (typeof closeLayer === "function") closeLayer("wb-cell-popup");
  currentEditingCell = { cardIdx: null, cellIdx: null };
  resetWristbandCellPopupPendingState();
}

function updateSwatchSelection(containerId, selectedColor) {
  const container = document.getElementById(containerId);
  container.querySelectorAll(".color-swatch").forEach((swatch) => {
    swatch.classList.remove("selected");
    if (swatch.dataset.color === selectedColor) {
      swatch.classList.add("selected");
    }
  });
}

function populateWbPersonnelDatalist() {
  const datalist = document.getElementById("wbPersonnelOptions");
  if (!datalist) return;
  const packageValues = typeof getTeamPersonnelPackages === "function"
    ? getTeamPersonnelPackages().map((pkg) => pkg?.personnel)
    : [];
  const playValues = Array.isArray(plays)
    ? plays.flatMap((play) => typeof getPlayPersonnelOptions === "function"
      ? getPlayPersonnelOptions(play).map((option) => option.personnel)
      : [play?.personnel])
    : [];
  const unique = [...new Set([...packageValues, ...playValues]
    .map((value) => String(value || "").trim())
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  datalist.innerHTML = unique.map((p) => `<option value="${escapeHtml(p)}"></option>`).join("");
}

function renderWbPersonnelVariantControls(play) {
  const mount = document.getElementById("cellPersonnelVariantControls");
  if (!mount) return;
  const sourcePlay = typeof getWristbandCanonicalPlaySource === "function"
    ? getWristbandCanonicalPlaySource(play)
    : play;
  const options = typeof getPlayPersonnelOptions === "function"
    ? getPlayPersonnelOptions(sourcePlay)
    : [];
  if (!play) {
    mount.innerHTML = "";
    mount.hidden = true;
    return;
  }
  mount.hidden = false;
  if (options.length <= 1) {
    const currentPersonnel = String(sourcePlay?.personnel || "Primary personnel").trim();
    mount.innerHTML = `
      <span class="cell-personnel-variant-kicker">Approved Personnel</span>
      <strong>${escapeHtml(currentPersonnel)}</strong>
      <p class="cell-personnel-variant-empty">No alternate approved personnel is attached to this play yet. Add one in Playbook → Edit Play → Personnel Variants; it will appear here without rewriting this wristband cell.</p>`;
    return;
  }
  const validIds = new Set(options.map((option) => option.id));
  if (!validIds.has(pendingPersonnelVariantId)) pendingPersonnelVariantId = "base";
  pendingPersonnelDisplayVariantIds = pendingPersonnelDisplayVariantIds.filter((id) => validIds.has(id));
  mount.innerHTML = `
    <span class="cell-personnel-variant-kicker">Approved Personnel</span>
    <label for="cellPersonnelVariant">Use for this cell:</label>
    <select id="cellPersonnelVariant" class="cell-popup-input" aria-label="Active personnel variant">
      ${options.map((option) => `<option value="${escapeHtml(option.id)}"${option.id === pendingPersonnelVariantId ? " selected" : ""}>${escapeHtml(option.personnel)}${option.isBase ? " · Primary" : ""}</option>`).join("")}
    </select>
    <div class="cell-personnel-variant-display">
      <span>Also display on this cell:</span>
      ${options.filter((option) => option.id !== pendingPersonnelVariantId).map((option) => `<label><input type="checkbox" data-wb-display-variant="${escapeHtml(option.id)}"${pendingPersonnelDisplayVariantIds.includes(option.id) ? " checked" : ""} /> ${escapeHtml(option.personnel)}</label>`).join("")}
    </div>`;
  mount.querySelector("#cellPersonnelVariant")?.addEventListener("change", (event) => {
    pendingPersonnelVariantId = String(event.target.value || "base");
    pendingPersonnelDisplayVariantIds = pendingPersonnelDisplayVariantIds.filter((id) => id !== pendingPersonnelVariantId);
    renderWbPersonnelVariantControls(sourcePlay);
  });
  mount.querySelectorAll("[data-wb-display-variant]").forEach((input) => {
    input.addEventListener("change", () => {
      const id = String(input.dataset.wbDisplayVariant || "");
      if (!id) return;
      if (input.checked) pendingPersonnelDisplayVariantIds = [...new Set([...pendingPersonnelDisplayVariantIds, id])];
      else pendingPersonnelDisplayVariantIds = pendingPersonnelDisplayVariantIds.filter((value) => value !== id);
    });
  });
}

function populateWbPreShiftDatalist() {
  const datalist = document.getElementById("wbPreShiftOptions");
  if (!datalist) return;
  const unique = [...new Set(plays.map((p) => p.shift).filter((value) => value && value.trim()))].sort();
  datalist.innerHTML = unique.map((value) => `<option value="${escapeHtml(value)}"></option>`).join("");
}

function populateWbFormationTagDatalist() {
  const datalist = document.getElementById("wbFormationTagOptions");
  if (!datalist) return;
  const unique = [
    ...new Set(
      plays
        .flatMap((play) => [play.formTag1, play.formTag2])
        .filter((value) => value && value.trim()),
    ),
  ].sort();
  datalist.innerHTML = unique.map((value) => `<option value="${escapeHtml(value)}"></option>`).join("");
}

function populateWbBackTagDatalist() {
  const datalist = document.getElementById("wbBackTagOptions");
  if (!datalist) return;
  const unique = [...new Set(plays.map((play) => play.back).filter((value) => value && value.trim()))].sort();
  datalist.innerHTML = unique.map((value) => `<option value="${escapeHtml(value)}"></option>`).join("");
}

function openWbComponentReorder() {
  if (typeof showReorderModal !== "function") return;
  // Build labels from the current pending state so the user sees live values
  // next to each token (e.g. "Formation: Rex"). Tokens with no value still
  // show so the user can pre-position them.
  const play = pendingPlaySelection || {};
  const livePending = {
    bgColor: pendingBgColor,
    textColor: pendingTextColor,
    markers: pendingMarkers,
    markerPlacement: pendingMarkerPlacement,
    extraPersonnel: pendingExtraPersonnel.join("; "),
    preShift: pendingPreShift.join("; "),
    formationTags: pendingFormationTags,
    backTags: pendingBackTags,
    customWriteIn: document.getElementById("cellCustomWriteIn")?.value.trim() || pendingCustomWriteIn,
  };
  const tokens = buildWristbandCellTokens(play, livePending, getWristbandDisplayOptions());
  // Determine current order: stored componentOrder if any, else canonical.
  const currentOrder = (pendingComponentOrder && pendingComponentOrder.length
    ? normalizeWbComponentOrder(pendingComponentOrder)
    : WB_CELL_TOKEN_IDS).filter((id) => WB_CELL_TOKEN_LABELS[id]);

  // Map id ↔ label so we can recover ids after the user reorders by label.
  const idsByLabel = new Map();
  const labels = currentOrder.map((id) => {
    const baseLabel = WB_CELL_TOKEN_LABELS[id] || id;
    // Strip HTML for readable value preview
    const tmp = document.createElement("div");
    setInnerHTML(tmp, tokens[id] || "");
    const valueText = (tmp.textContent || "").trim();
    const label = valueText ? `${baseLabel}: ${valueText}` : `${baseLabel} (empty)`;
    // Disambiguate any duplicate labels by appending a counter — required
    // because showReorderModal keys by label.
    let unique = label;
    let n = 2;
    while (idsByLabel.has(unique)) {
      unique = `${label} #${n++}`;
    }
    idsByLabel.set(unique, id);
    return unique;
  });

  showReorderModal(labels, {
    title: "Reorder Cell Components",
    onSave: (newLabels) => {
      const newOrder = newLabels
        .map((label) => idsByLabel.get(label))
        .filter((id) => typeof id === "string" && WB_CELL_TOKEN_LABELS[id]);
      pendingComponentOrder = newOrder;
      showToast("Component order ready — select Apply to save this cell", { type: "success" });
    },
    onClear: () => {
      pendingComponentOrder = [];
      showToast("Component order reset to default");
    },
  });
}

/**
 * Apply the current pending component order to every cell. Asks the user
 * whether to scope it to the active card or all cards. Cells with no other
 * customization still get a record so the order persists; clearing the order
 * (empty array) removes componentOrder from every targeted cell.
 */
async function applyWbComponentOrderToAll() {
  if (typeof showChoice !== "function" || typeof showConfirm !== "function") return;
  if (!Array.isArray(wristbandCards) || wristbandCards.length === 0) return;

  const order = Array.isArray(pendingComponentOrder)
    ? normalizeWbComponentOrder(pendingComponentOrder)
    : [];
  const isClearing = order.length === 0;

  let scope = "card";
  if (wristbandCards.length > 1) {
    const choice = await showChoice(
      isClearing
        ? "Clear the custom component order from cells?"
        : "Apply this component order to which cells?",
      {
        title: "Apply Component Order",
        icon: "📋",
        option1: `Active card only (${escapeHtml(wristbandCards[currentCardIndex]?.name || "Card")})`,
        option2: `All ${wristbandCards.length} cards`,
      },
    );
    if (!choice) return;
    scope = choice === "option2" ? "all" : "card";
  }

  const targetCards = scope === "all"
    ? wristbandCards.map((_, idx) => idx)
    : [currentCardIndex];

  const cellsPerCard = getActiveWristbandCellCount();
  const cellCount = targetCards.length * cellsPerCard;
  const ok = await showConfirm(
    isClearing
      ? `Reset component order to default on <strong>${cellCount}</strong> cells?`
      : `Apply this component order to <strong>${cellCount}</strong> cells?`,
    {
      title: isClearing ? "Reset Component Order" : "Apply Component Order",
      icon: "📋",
      confirmText: isClearing ? "Reset" : "Apply",
    },
  );
  if (!ok) return;

  mutateWristbandState(() => {
    targetCards.forEach((cardIdx) => {
      for (let cellIdx = 0; cellIdx < cellsPerCard; cellIdx += 1) {
        const key = getWristbandCellCustomizationKey(cardIdx, cellIdx);
        const existing = cellCustomizations[key] || {};
        const next = {
          bgColor: existing.bgColor || "",
          textColor: existing.textColor || "",
          markers: Array.isArray(existing.markers) ? [...existing.markers] : [],
          markerPlacement: existing.markerPlacement || "",
          extraPersonnel: existing.extraPersonnel || "",
          personnelVariantId: existing.personnelVariantId || "",
          personnelDisplayVariantIds: Array.isArray(existing.personnelDisplayVariantIds)
            ? [...existing.personnelDisplayVariantIds]
            : [],
          preShift: existing.preShift || "",
          formationTags: Array.isArray(existing.formationTags) ? [...existing.formationTags] : [],
          backTags: Array.isArray(existing.backTags) ? [...existing.backTags] : [],
          componentOrder: isClearing ? [] : [...order],
          componentNoVowels: normalizeWbComponentNoVowels(existing.componentNoVowels),
          customWriteIn: existing.customWriteIn || "",
          playerRuleSources: normalizePlayerRuleSources(
            existing.playerRuleSources,
          ),
          playerAssignmentOverrides: normalizePlayerAssignmentOverrides(
            existing.playerAssignmentOverrides,
          ),
        };
        setWristbandCellCustomization(key, next);
      }
    });
  }, { refreshCardView: true });

  showToast(
    isClearing
      ? `Reset component order on ${cellCount} cells`
      : `Applied component order to ${cellCount} cells`,
    { type: "success" },
  );
}

function applyCellStyle() {
  const { cardIdx, cellIdx } = currentEditingCell;
  if (cardIdx === null || cellIdx === null) return;

  const key = `${cardIdx}-${cellIdx}`;
  // Apply is a save action. Commit any values still being typed so users do
  // not have to discover that the small + button (or Enter) was required.
  addWbPendingPreShift();
  addWbPendingExtraPersonnel();
  addWbPendingFormationTag();
  addWbPendingBackTag();
  const markers = [...pendingMarkers];
  const markerPlacement = pendingMarkerPlacement;
  const extraPersonnel = pendingExtraPersonnel.join("; ");
  const customWriteIn = document
    .getElementById("cellCustomWriteIn")
    .value.trim();
  const preShift = pendingPreShift.join("; ");
  const formationTags = pendingFormationTags
    .map((entry) => normalizeCustomTagEntry(entry))
    .filter(Boolean);
  const backTags = pendingBackTags
    .map((entry) => normalizeCustomTagEntry(entry))
    .filter(Boolean);

  mutateWristbandState(() => {
    setWristbandCellCustomization(key, {
      bgColor: pendingBgColor,
      textColor: pendingTextColor,
      markers,
      markerPlacement,
      extraPersonnel,
      personnelVariantId: pendingPersonnelVariantId,
      personnelDisplayVariantIds: pendingPersonnelDisplayVariantIds,
      preShift,
      formationTags,
      backTags,
      componentOrder: pendingComponentOrder,
      componentNoVowels: pendingComponentNoVowels,
      customWriteIn,
      playerRuleSources: pendingPlayerRuleSources,
      playerAssignmentOverrides: pendingPlayerAssignmentOverrides,
    });
  }, { refreshCardView: true });

  closeCellPopup();
}

function initCellMarkerPalette() {
  const palette = document.getElementById("cellMarkerPalette");
  const placement = document.getElementById("cellMarkerPlacement");
  if (!palette || !placement || palette.dataset.bound === "true") return;

  palette.innerHTML = WB_CELL_MARKER_OPTIONS.map(
    (option) => `
      <button type="button" class="cell-marker-btn" data-marker="${escapeHtml(option.value)}" title="${escapeHtml(option.label)}" aria-label="${escapeHtml(option.label)}">
        <span class="cell-marker-emoji">${option.emoji}</span>
        <span class="cell-marker-label">${escapeHtml(option.label)}</span>
      </button>
    `,
  ).join("");

  palette.addEventListener("click", (event) => {
    const button = event.target.closest(".cell-marker-btn");
    if (!button) return;
    toggleCellMarkerSelection(button.dataset.marker || "");
  });

  placement.addEventListener("click", (event) => {
    const button = event.target.closest(".cell-marker-placement-btn");
    if (!button) return;
    updateCellMarkerPlacementSelection(button.dataset.placement || "prefix");
  });

  palette.dataset.bound = "true";
  populateWbBatchMarkerOptions();
  updateCellMarkerSelection([]);
  updateCellMarkerPlacementSelection("prefix");
}

function updateCellMarkerSelection(markerValues) {
  const normalizedValues = Array.isArray(markerValues)
    ? [...new Set(markerValues.filter((marker) => typeof marker === "string" && marker.trim()))]
    : [];
  const input = document.getElementById("cellCadence");
  const palette = document.getElementById("cellMarkerPalette");
  const summary = document.getElementById("cellMarkerSummary");

  if (input) input.value = normalizedValues.join("|");
  pendingMarkers = normalizedValues;

  if (palette) {
    palette.querySelectorAll(".cell-marker-btn").forEach((button) => {
      button.classList.toggle("selected", normalizedValues.includes(button.dataset.marker || ""));
    });
  }

  if (summary) {
    const selectedText = normalizedValues.length > 0
      ? normalizedValues.map((marker) => getCellMarkerLabel(marker)).join(" • ")
      : "None";
    summary.textContent = `Selected: ${selectedText} · ${pendingMarkerPlacement}`;
  }
}

function toggleCellMarkerSelection(markerValue) {
  if (!markerValue) return;
  const nextValues = pendingMarkers.includes(markerValue)
    ? pendingMarkers.filter((marker) => marker !== markerValue)
    : [...pendingMarkers, markerValue];
  updateCellMarkerSelection(nextValues);
}

function updateCellMarkerPlacementSelection(placementValue) {
  const normalizedValue = WB_MARKER_PLACEMENTS.has(placementValue)
    ? placementValue
    : "prefix";
  const container = document.getElementById("cellMarkerPlacement");
  pendingMarkerPlacement = normalizedValue;

  if (container) {
    container.querySelectorAll(".cell-marker-placement-btn").forEach((button) => {
      button.classList.toggle("selected", button.dataset.placement === normalizedValue);
    });
  }

  updateCellMarkerSelection(pendingMarkers);
}

function clearCellMarker() {
  updateCellMarkerSelection([]);
}

function populateWbBatchMarkerOptions() {
  const select = document.getElementById("wbBatchCadence");
  if (!select) return;

  const currentValue = select.value || "__skip__";
  select.innerHTML =
    '<option value="__skip__">— keep —</option>' +
    '<option value="">None</option>' +
    WB_CELL_MARKER_OPTIONS.map(
      (option) => `<option value="${escapeHtml(option.value)}">${option.emoji} ${escapeHtml(option.label)}</option>`,
    ).join("");

  select.value = [...select.options].some((option) => option.value === currentValue)
    ? currentValue
    : "__skip__";
}

function initSwatchHandlers() {
  const bgSwatches = document.getElementById("bgColorSwatches");
  const textSwatches = document.getElementById("textColorSwatches");

  if (!bgSwatches || !textSwatches) return;

  bgSwatches.addEventListener("click", (event) => {
    if (event.target.classList.contains("color-swatch")) {
      pendingBgColor = event.target.dataset.color;
      updateSwatchSelection("bgColorSwatches", pendingBgColor);
      if (pendingBgColor && isColorDark(pendingBgColor)) {
        pendingTextColor = UI_COLORS.textWhite;
      } else if (pendingBgColor) {
        pendingTextColor = UI_COLORS.textBlack;
      }
      updateSwatchSelection("textColorSwatches", pendingTextColor);
    }
  });

  textSwatches.addEventListener("click", (event) => {
    if (event.target.classList.contains("color-swatch")) {
      pendingTextColor = event.target.dataset.color;
      updateSwatchSelection("textColorSwatches", pendingTextColor);
    }
  });
}

function initCellPopupKeyNav() {
  const overlay = document.getElementById("cellPopupOverlay");
  if (!overlay || overlay._arrowNavAdded) return;
  overlay._arrowNavAdded = true;

  overlay.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter")
      return;
    const list = document.getElementById("cellPlayList");
    if (!list) return;
    const items = list.querySelectorAll(".cell-play-option");
    if (items.length === 0) return;

    e.preventDefault();
    e.stopPropagation();

    if (e.key === "ArrowDown") {
      highlightedPlayIndex = Math.min(
        highlightedPlayIndex + 1,
        items.length - 1,
      );
    } else if (e.key === "ArrowUp") {
      highlightedPlayIndex = Math.max(highlightedPlayIndex - 1, 0);
    } else if (
      e.key === "Enter" &&
      highlightedPlayIndex >= 0 &&
      highlightedPlayIndex < items.length
    ) {
      items[highlightedPlayIndex].click();
      return;
    }

    items.forEach((item, i) => {
      item.classList.toggle("highlighted", i === highlightedPlayIndex);
    });
    if (items[highlightedPlayIndex]) {
      scrollElementWithinPanel(items[highlightedPlayIndex], { block: "nearest" });
    }
  });
}
