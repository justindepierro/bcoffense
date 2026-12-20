let currentEditingCell = { cardIdx: null, cellIdx: null };
let lastCellPopupOpenedAt = 0;
let pendingBgColor = "";
let pendingBorderColor = "";
let pendingTextColor = UI_COLORS.textBlack;
let pendingPlaySelection = null;
let pendingMarkers = [];
let pendingMarkerPlacement = "prefix";
let pendingExtraPersonnel = [];
let pendingPersonnelVariantId = "";
let pendingPersonnelDisplayVariantIds = [];
let pendingPreShift = [];
let pendingPlayPreShift = "";

function setWbPlayPreShift(value) {
  pendingPlayPreShift = value;
  refreshWbCellPopupPreview();
}

let pendingFormationTags = [];
let pendingBackTags = [];
let pendingComponentOrder = [];
let pendingComponentNoVowels = [];
let pendingWordRules = [];
let pendingNoVowelsAll = false;
let pendingTextColorManual = false;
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
    "No manual tags added",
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
  pendingBorderColor = "";
  pendingTextColor = UI_COLORS.textBlack;
  pendingPlaySelection = null;
  pendingMarkers = [];
  pendingMarkerPlacement = "prefix";
  pendingExtraPersonnel = [];
  pendingPersonnelVariantId = "";
  pendingPersonnelDisplayVariantIds = [];
  pendingPreShift = [];
  pendingPlayPreShift = "";
  pendingFormationTags = [];
  pendingBackTags = [];
  pendingComponentOrder = [];
  pendingComponentNoVowels = [];
  pendingWordRules = [];
  pendingNoVowelsAll = false;
  pendingTextColorManual = false;
  pendingCustomWriteIn = "";
  pendingPlayerRuleSources = {};
  pendingPlayerAssignmentOverrides = {};
}

function setWristbandCellPopupPendingState(currentPlay, existing = {}) {
  resetWristbandCellPopupPendingState();
  pendingBgColor = existing.bgColor || "";
  pendingBorderColor = existing.borderColor || "";
  pendingTextColor = existing.textColor || UI_COLORS.textBlack;
  pendingMarkers = getCellMarkerValues(existing);
  pendingMarkerPlacement = getCellMarkerPlacement(
    existing,
    getWristbandDisplayOptions(),
  );
  pendingExtraPersonnel = getCustomExtraPersonnelValues(existing);
  pendingPersonnelVariantId = String(existing.personnelVariantId || "").trim();
  pendingPersonnelDisplayVariantIds = Array.isArray(existing.personnelDisplayVariantIds)
    ? [...new Set(existing.personnelDisplayVariantIds.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];
  pendingPreShift = getCustomPreShiftValues(existing);
  pendingPlayPreShift = existing.playPreShift || "";
  pendingFormationTags = getCustomFormationTagEntries(existing);
  pendingBackTags = getCustomBackTagEntries(existing);
  pendingComponentOrder = Array.isArray(existing.componentOrder)
    ? existing.componentOrder.filter(
      (id) => typeof id === "string" && WB_CELL_TOKEN_LABELS[id],
    )
    : [];
  pendingComponentNoVowels = normalizeWbComponentNoVowels(existing.componentNoVowels);
  pendingWordRules = normalizeWbWordRules(existing.wordRules);
  pendingNoVowelsAll = existing.noVowelsAll === true;
  // A text color that differs from the default was chosen on purpose and
  // must survive a later background change.
  pendingTextColorManual = Boolean(existing.textColor && existing.textColor !== UI_COLORS.textBlack);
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
      borderColor: pendingBorderColor,
      textColor: pendingTextColor,
      markers: pendingMarkers,
      markerPlacement: pendingMarkerPlacement,
      extraPersonnel: pendingExtraPersonnel.join("; "),
      personnelVariantId: pendingPersonnelVariantId,
      personnelDisplayVariantIds: pendingPersonnelDisplayVariantIds,
      playPreShift: pendingPlayPreShift,
      preShift: pendingPreShift.join("; "),
      formationTags: pendingFormationTags,
      backTags: pendingBackTags,
      componentOrder: pendingComponentOrder,
      componentNoVowels: pendingComponentNoVowels,
      wordRules: pendingWordRules,
      noVowelsAll: pendingNoVowelsAll,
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

// ---- Word-by-word display (this cell only) ----
function refreshWbCellPopupPreview() {
  const preview = document.getElementById("cellPopupPlayName");
  if (!preview || !pendingPlaySelection) return;
  const { cardIdx, cellIdx } = currentEditingCell;
  const label = pendingPlaySelection === wristbandCards[cardIdx]?.data[cellIdx] ? "Current Play" : "Selected Play";
  preview.innerHTML = `<strong>${label}:</strong> ${renderWristbandCellCall(
    pendingPlaySelection,
    getWristbandPendingCellCustomization(),
    getWristbandDisplayOptions(),
  )}`;
}

function getWbWordRule(token, index, word) {
  return pendingWordRules.find((rule) => rule.t === token && rule.i === index && rule.w === word) || null;
}

function renderWbWordControls() {
  const container = document.getElementById("cellWordControls");
  const allToggle = document.getElementById("cellNoVowelsAll");
  if (allToggle) allToggle.checked = pendingNoVowelsAll;
  if (!container) return;
  const groups = getWristbandCellWordSources(pendingPlaySelection, getWristbandPendingCellCustomization());
  if (!groups.length) {
    container.innerHTML = '<span class="cell-tag-empty">Choose a play to edit its words.</span>';
    return;
  }
  container.innerHTML = groups.map((group) => {
    const chips = group.words.map((word, index) => {
      const rule = getWbWordRule(group.token, index, word);
      const state = rule?.a || "show";
      const shown = state === "vowels" ? (removeVowels(word) || word.charAt(0)) : word;
      const next = state === "show" ? "remove its vowels" : state === "vowels" ? "hide it" : "show it again";
      const stateLabel = state === "show" ? "shown" : state === "vowels" ? "vowels removed" : "hidden";
      return `<button type="button" class="wb-word-chip wb-word-chip--${state}" data-action="cycleWbWordRule" data-arg="${escapeHtml(`${group.token}|${index}`)}" aria-label="${escapeHtml(`${group.label} word ${word}: ${stateLabel}. Activate to ${next}.`)}" title="${escapeHtml(`${stateLabel} — tap to ${next}`)}">${escapeHtml(shown)}</button>`;
    }).join("");
    return `<div class="wb-word-group"><span class="wb-word-group-label">${escapeHtml(group.label)}</span><span class="wb-word-chips">${chips}</span></div>`;
  }).join("");
}

// show -> vowels removed -> hidden -> show
function cycleWbWordRule(arg) {
  const [token, indexText] = String(arg || "").split("|");
  const index = parseInt(indexText, 10);
  const group = getWristbandCellWordSources(pendingPlaySelection, getWristbandPendingCellCustomization())
    .find((candidate) => candidate.token === token);
  const word = group?.words[index];
  if (!word) return;
  const current = getWbWordRule(token, index, word)?.a || "show";
  const next = current === "show" ? "vowels" : current === "vowels" ? "hide" : "show";
  pendingWordRules = pendingWordRules.filter((rule) => !(rule.t === token && rule.i === index));
  if (next !== "show") pendingWordRules.push({ t: token, i: index, w: word, a: next });
  renderWbWordControls();
  refreshWbCellPopupPreview();
}

function resetWbWordRules() {
  pendingWordRules = [];
  pendingNoVowelsAll = false;
  renderWbWordControls();
  refreshWbCellPopupPreview();
}

function toggleWbNoVowelsAll(event) {
  pendingNoVowelsAll = Boolean(event?.target?.checked);
  renderWbWordControls();
  refreshWbCellPopupPreview();
}

function renderWbBorderColorSwatches() {
  const container = document.getElementById("borderColorSwatches");
  if (!container || container.dataset.rendered === "true") return;
  container.dataset.rendered = "true";
  container.innerHTML = WB_CELL_BORDER_OPTIONS.map((option) => {
    const background = option.value || "var(--color-bg-lighter)";
    const label = option.value ? `Border color: ${option.label}` : "No border color";
    return `<button type="button" class="color-swatch" data-color="${escapeHtml(option.value)}" style="background:${background};" title="${escapeHtml(option.label)}" aria-label="${escapeHtml(label)}"></button>`;
  }).join("");
}

// ---- Text color ----
const WB_TEXT_COLOR_OPTIONS = Object.freeze([
  { value: "#000", label: "Black" },
  { value: "#fff", label: "White" },
  { value: "#616161", label: "Gray" },
  { value: "#f44336", label: "Red" },
  { value: "#ff9800", label: "Orange" },
  { value: "#ffc107", label: "Gold" },
  { value: "#4caf50", label: "Green" },
  { value: "#2196f3", label: "Blue" },
  { value: "#9c27b0", label: "Purple" },
  { value: "#e91e63", label: "Pink" },
]);

function renderWbTextColorSwatches() {
  const container = document.getElementById("textColorSwatches");
  if (!container || container.dataset.rendered === "true") return;
  container.dataset.rendered = "true";
  container.innerHTML = WB_TEXT_COLOR_OPTIONS.map((option) =>
    `<button type="button" class="color-swatch" data-color="${escapeHtml(option.value)}" style="--swatch-color:${escapeHtml(option.value)}" title="${escapeHtml(option.label)}" aria-label="${escapeHtml(option.label)} text"></button>`,
  ).join("") +
    '<label class="wb-text-color-custom" title="Pick any color"><span class="sr-only">Custom text color</span><input type="color" id="cellTextColorCustom" aria-label="Custom text color" /></label>';
}

function setWbPendingTextColor(color, { manual = true } = {}) {
  pendingTextColor = color;
  if (manual) pendingTextColorManual = true;
  updateSwatchSelection("textColorSwatches", pendingTextColor);
  const custom = document.getElementById("cellTextColorCustom");
  if (custom && /^#[0-9a-f]{6}$/i.test(pendingTextColor)) custom.value = pendingTextColor;
  refreshWbCellPopupPreview();
}

function syncCellPopupForSelection(cardIdx, cellIdx, play) {
  const hasPlay = Boolean(play);
  const selectionPending = play !== (wristbandCards[cardIdx]?.data[cellIdx] || null);
  const displayNum = getWristbandCellNumber(cardIdx, cellIdx);

  syncWbCellPopupMergeButton(cardIdx, cellIdx, play, selectionPending);

  document.getElementById("cellPopupTitle").textContent = hasPlay
    ? `📝 Edit Cell #${displayNum}`
    : `➕ Add Play to Cell #${displayNum}`;

  const playInfo = document.getElementById("cellPopupPlayInfo");
  playInfo.classList.toggle("hidden", !hasPlay);
  playInfo.inert = !hasPlay;
  playInfo.querySelectorAll("button:not([data-action='showPlaySelector'])").forEach((button) => {
    button.disabled = selectionPending;
  });
  const selector = document.getElementById("cellPopupPlaySelector");
  selector.classList.toggle("hidden", hasPlay);
  selector.inert = hasPlay;
  const customization = document.getElementById("cellPopupColors");
  customization.classList.toggle("hidden", !hasPlay);
  customization.inert = !hasPlay;
  const copyButton = document.getElementById("cellPopupCopyBtn");
  if (copyButton) copyButton.disabled = !hasPlay;
  const pasteButton = document.getElementById("cellPopupPasteBtn");
  if (pasteButton) pasteButton.disabled = !copiedCell;

  const shiftOptions = preShiftOptionsHtml(play, pendingPlayPreShift);
  document.getElementById("cellPlayPreShiftRow").classList.toggle("hidden", !shiftOptions);
  document.getElementById("cellPreShift").innerHTML = shiftOptions;
  renderWbPersonnelVariantControls(play);
  refreshWbCellPopupPreview();
  renderWbComponentVowelControls();
  renderWbWordControls();
}

function syncWbCellPopupMergeButton(cardIdx, cellIdx, play, selectionPending = false) {
  const mergeBtn = document.getElementById("cellPopupMergeBtn");
  if (mergeBtn) {
    const isAnchor = getWristbandCardAnchorSet(cardIdx).has(cellIdx);
    mergeBtn.classList.toggle("hidden", wbPlayerCardMode);
    mergeBtn.disabled = selectionPending;
    const hasCan = wristbandCellHasCan(play);
    mergeBtn.textContent = isAnchor
      ? "Unmerge cells"
      : hasCan
        ? "Merge Can into next cell"
        : "Merge with next cell";
  }
}

async function toggleCellPopupMerge() {
  if (!currentEditingCell) return;
  const { cardIdx, cellIdx } = currentEditingCell;
  const wasAnchor = getWristbandCardAnchorSet(cardIdx).has(cellIdx);
  if (wasAnchor) {
    unmergeWristbandCell(cardIdx, cellIdx);
  } else {
    const reason = getWristbandMergeBlockReason(cardIdx, cellIdx);
    if (reason) {
      showToast(reason, { type: "warning" });
      return;
    }
    if (wristbandMergeClearsNeighbor(cardIdx, cellIdx)) {
      const confirmed = await showConfirm(
        "The play in the cell to the right will be removed so the Can call can span both cells.",
        { title: "Merge Can cell", confirmText: "Merge", danger: true, returnFocus: document.getElementById("cellPopupMergeBtn") },
      );
      if (!confirmed) return;
    }
    mergeWristbandCell(cardIdx, cellIdx);
  }
  if (getWristbandCardAnchorSet(cardIdx).has(cellIdx) !== wasAnchor) closeCellPopup();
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

  const emptyPrompt = !event ? emptyOverlay?.querySelector('[data-action="openFirstEmptyWristbandCell"]') : null;
  currentEditingCell = {
    cardIdx, cellIdx, emptyPrompt, cardData, original: cardData[cellIdx],
    originalPersonnel: cellCustomizations[getWristbandCellCustomizationKey(cardIdx, cellIdx)]?.personnelVariantId,
    originalShift: cellCustomizations[getWristbandCellCustomizationKey(cardIdx, cellIdx)]?.playPreShift,
    user: getCurrentAuthUser(),
  };

  const overlay = document.getElementById("cellPopupOverlay");
  lastCellPopupOpenedAt = Date.now();
  document.querySelector(".cs-context-menu")?.remove();
  if (!overlay._cellPopupOpenGuardAdded) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay && Date.now() - lastCellPopupOpenedAt < 350) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    overlay._cellPopupOpenGuardAdded = true;
  }
  initCellPopupKeyNav();
  const currentPlay = cardData[cellIdx] || null;
  const key = `${cardIdx}-${cellIdx}`;
  const existing = cellCustomizations[key] || {};
  setWristbandCellPopupPendingState(currentPlay, existing);
  syncCellPopupForSelection(cardIdx, cellIdx, currentPlay);

  if (currentPlay === null) {
    document.getElementById("cellPlaySearch").value = "";
    populateCellPlayList();
  }

  renderWbTextColorSwatches();
  renderWbBorderColorSwatches();
  updateSwatchSelection("bgColorSwatches", pendingBgColor);
  updateSwatchSelection("borderColorSwatches", pendingBorderColor);
  setWbPendingTextColor(pendingTextColor, { manual: false });
  updateCellMarkerSelection(pendingMarkers);
  updateCellMarkerPlacementSelection(pendingMarkerPlacement);
  document.getElementById("cellCustomWriteIn").value = pendingCustomWriteIn;
  document.getElementById("cellExtraPersonnelInput").value = "";
  document.getElementById("cellPreShiftInput").value = "";
  document.getElementById("cellFormationTagInput").value = "";
  document.getElementById("cellBackTagInput").value = "";
  populateWbPersonnelDatalist();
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
  openLayer(overlay, {
    id: "wb-cell-popup",
    exclusive: false,
    scrollElement: overlay.querySelector(".cell-popup"),
    returnFocus: false,
    initialFocus: currentPlay ? "[data-action='showPlaySelector']" : "#cellPlaySearch",
    onEscape: () => closeCellPopup(),
  });
}

function showPlaySelector() {
  const selector = document.getElementById("cellPopupPlaySelector");
  selector.classList.remove("hidden");
  selector.inert = false;
  const search = document.getElementById("cellPlaySearch");
  search.value = "";
  populateCellPlayList();
  focusLayerElement(search);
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
  if (!play) return;
  if (!samePlayRef(pendingPlaySelection, play)) {
    pendingPlayPreShift = "";
    pendingPersonnelVariantId = "";
    pendingPersonnelDisplayVariantIds = [];
    pendingWordRules = [];
  }
  pendingPlaySelection = play;
  syncCellPopupForSelection(cardIdx, cellIdx, play);
  const apply = document.getElementById("cellPopupApplyBtn");
  if (document.body.classList.contains("shell-phone")) {
    // Keep the selected call in view while the keyboard closes.
    focusLayerElement(apply);
    document.querySelector("#cellPopupOverlay .cell-popup").scrollTop = 0;
  } else {
    (document.getElementById("cellPersonnelVariant") || apply).focus();
  }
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

function copyWbCellFromPopup() {
  const { cardIdx, cellIdx } = currentEditingCell;
  if (cardIdx === null || cellIdx === null || !pendingPlaySelection) return;
  applyCellStyle();
  copyWbCell(cardIdx, cellIdx);
}

function pasteWbCellFromPopup() {
  const { cardIdx, cellIdx } = currentEditingCell;
  if (cardIdx === null || cellIdx === null || !copiedCell) return;
  pasteWbCell(cardIdx, cellIdx);
  closeCellPopup();
}

function closeCellPopup(event) {
  if (event && event.target !== event.currentTarget) return;
  const { cardIdx, cellIdx, emptyPrompt } = currentEditingCell;
  setWristbandOverlayVisibility("cellPopupOverlay", false);
  closeLayer("wb-cell-popup");
  currentEditingCell = { cardIdx: null, cellIdx: null };
  resetWristbandCellPopupPendingState();
  if (cardIdx === currentCardIndex) {
    syncWristbandGridEmptyState(wristbandCards[cardIdx]?.data, getActiveWristbandCellCount());
    if (emptyPrompt?.closest(".wb-grid-empty-state.visible") && focusLayerElement(emptyPrompt)) return;
  }
  focusLayerElement(document.querySelector(`#wristbandGrid [data-card="${cardIdx}"][data-cell-idx="${cellIdx}"]`));
}

function updateSwatchSelection(containerId, selectedColor) {
  const container = document.getElementById(containerId);
  container.querySelectorAll(".color-swatch").forEach((swatch) => {
    const selected = swatch.dataset.color === selectedColor;
    swatch.classList.toggle("selected", selected);
    swatch.setAttribute("aria-pressed", String(selected));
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
  const selectedId = getWristbandVariantId(play, { personnelVariantId: pendingPersonnelVariantId });
  const withdrawn = selectedId !== "base" && !options.some((option) => option.id === selectedId);
  const savedLabel = withdrawn ? getPlayPersonnelVariant(play, selectedId)?.personnel || selectedId : "";
  if (options.length <= 1 && !withdrawn) {
    const currentPersonnel = String(sourcePlay?.personnel || "Primary personnel").trim();
    mount.innerHTML = `
      <span class="cell-personnel-variant-kicker">Approved Personnel</span>
      <strong>${escapeHtml(currentPersonnel)}</strong>
      <p class="cell-personnel-variant-empty">No alternate approved personnel is attached to this play yet. Add one in Playbook → Edit Play → Personnel Variants; it will appear here without rewriting this wristband cell.</p>`;
    return;
  }
  mount.innerHTML = `
    <span class="cell-personnel-variant-kicker">Approved Personnel</span>
    <label for="cellPersonnelVariant">Use for this cell:</label>
    <select id="cellPersonnelVariant" class="cell-popup-input" aria-label="Active personnel variant">
      ${withdrawn ? `<option selected disabled value="${escapeHtml(selectedId)}">${escapeHtml(savedLabel)} · saved, no longer approved</option>` : ""}
      ${options.map((option) => `<option value="${escapeHtml(option.id)}"${option.id === selectedId ? " selected" : ""}>${escapeHtml(option.personnel)}${option.isBase ? " · Primary" : ""}</option>`).join("")}
    </select>
    <div class="cell-personnel-variant-display"></div>`;
  mount.querySelector("#cellPersonnelVariant")?.addEventListener("change", (event) => {
    const variantId = event.target.value;
    if (variantId === "base") {
      stageWbCellPrimaryPersonnel(sourcePlay);
      pendingPersonnelVariantId = "";
    } else {
      pendingPersonnelVariantId = variantId;
    }
    pendingPersonnelDisplayVariantIds = pendingPersonnelDisplayVariantIds.filter((id) => id !== variantId);
    renderWbPersonnelDisplayVariants(mount, options, variantId);
    refreshWbCellPopupPreview();
    renderWbWordControls();
  });
  renderWbPersonnelDisplayVariants(mount, options, selectedId);
}

function stageWbCellPrimaryPersonnel(sourcePlay) {
  if (!sourcePlay || !pendingPlaySelection) return;

  // Restore the approved play fields while preserving the Wristband cell's source and metadata.
  const primaryPlay = { ...pendingPlaySelection };
  for (const field of ["personnel", ...PLAY_PERSONNEL_VARIANT_OVERRIDE_FIELDS, ...PLAY_PERSONNEL_VARIANT_RULE_FIELDS]) {
    if (Object.hasOwn(sourcePlay, field)) primaryPlay[field] = sourcePlay[field];
    else delete primaryPlay[field];
  }
  delete primaryPlay.scriptPersonnelOverride;
  delete primaryPlay.scriptPersonnelVariantId;
  delete primaryPlay.personnelVariantId;
  delete primaryPlay.personnelVariantIsBase;
  pendingPlaySelection = primaryPlay;
}

function renderWbPersonnelDisplayVariants(mount, options, selectedId) {
  const display = mount.querySelector(".cell-personnel-variant-display");
  display.innerHTML = `
    <span>Also display on this cell:</span>
    ${options.filter((option) => option.id !== selectedId).map((option) => `<label><input type="checkbox" data-wb-display-variant="${escapeHtml(option.id)}"${pendingPersonnelDisplayVariantIds.includes(option.id) ? " checked" : ""} /> ${escapeHtml(option.personnel)}</label>`).join("")}`;
  display.querySelectorAll("[data-wb-display-variant]").forEach((input) => {
    input.addEventListener("change", () => {
      const id = String(input.dataset.wbDisplayVariant || "");
      if (!id) return;
      if (input.checked) pendingPersonnelDisplayVariantIds = [...new Set([...pendingPersonnelDisplayVariantIds, id])];
      else pendingPersonnelDisplayVariantIds = pendingPersonnelDisplayVariantIds.filter((value) => value !== id);
      refreshWbCellPopupPreview();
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
    playPreShift: pendingPlayPreShift,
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
        const next = { ...existing, componentOrder: isClearing ? [] : [...order] };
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
  const { cardData, original, originalShift, user } = currentEditingCell;
  const savedShift = cellCustomizations[key]?.playPreShift;
  const savedPersonnel = cellCustomizations[key]?.personnelVariantId;
  const keepingSaved = samePlayRef(original, pendingPlaySelection) && savedPersonnel === pendingPersonnelVariantId;
  if (savedPersonnel !== currentEditingCell.originalPersonnel ||
      (pendingPersonnelVariantId && !keepingSaved &&
        !getPlayPersonnelVariant(getWristbandCanonicalPlaySource(pendingPlaySelection), pendingPersonnelVariantId))) {
    closeCellPopup();
    showToast("Personnel changed. Reopen the cell to review the available packages.", { type: "warning" });
    return;
  }
  if (user !== getCurrentAuthUser() || wristbandCards[cardIdx]?.data !== cardData ||
      cardData[cellIdx] !== original || originalShift !== savedShift ||
      !isAvailablePreShift(pendingPlaySelection, pendingPlayPreShift,
        samePlayRef(original, pendingPlaySelection) ? savedShift : "")) {
    closeCellPopup();
    showToast("The cell or its pre-shift options changed. Reopen the cell to review it.", { type: "warning" });
    return;
  }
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
    const cell = safeDeepClone(pendingPlaySelection);
    if (cell && pendingPersonnelVariantId && !keepingSaved) {
      // The package may have been approved after this card was saved.
      const source = getWristbandCanonicalPlaySource(pendingPlaySelection);
      cell.personnelVariants = safeDeepClone(source.personnelVariants);
    }
    wristbandCards[cardIdx].data[cellIdx] = cell;
    setWristbandCellCustomization(key, {
      bgColor: pendingBgColor,
      borderColor: pendingBorderColor,
      textColor: pendingTextColor,
      markers,
      markerPlacement,
      extraPersonnel,
      personnelVariantId: pendingPersonnelVariantId,
      personnelDisplayVariantIds: pendingPersonnelDisplayVariantIds,
      playPreShift: pendingPlayPreShift,
      preShift,
      formationTags,
      backTags,
      componentOrder: pendingComponentOrder,
      componentNoVowels: pendingComponentNoVowels,
      wordRules: pendingWordRules,
      noVowelsAll: pendingNoVowelsAll,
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
  const borderSwatches = document.getElementById("borderColorSwatches");
  const textSwatches = document.getElementById("textColorSwatches");

  if (!bgSwatches || !borderSwatches || !textSwatches) return;
  renderWbTextColorSwatches();
  renderWbBorderColorSwatches();

  bgSwatches.addEventListener("click", (event) => {
    const swatch = event.target.closest?.(".color-swatch");
    if (!swatch) return;
    pendingBgColor = swatch.dataset.color;
    updateSwatchSelection("bgColorSwatches", pendingBgColor);
    // Pick a readable text color for the new background, but never undo a
    // text color the coach chose on purpose.
    if (!pendingTextColorManual) {
      if (pendingBgColor && isColorDark(pendingBgColor)) {
        setWbPendingTextColor(UI_COLORS.textWhite, { manual: false });
      } else if (pendingBgColor) {
        setWbPendingTextColor(UI_COLORS.textBlack, { manual: false });
      }
    }
    refreshWbCellPopupPreview();
  });

  borderSwatches.addEventListener("click", (event) => {
    const swatch = event.target.closest?.(".color-swatch");
    if (!swatch) return;
    pendingBorderColor = swatch.dataset.color;
    updateSwatchSelection("borderColorSwatches", pendingBorderColor);
  });

  textSwatches.addEventListener("click", (event) => {
    const swatch = event.target.closest?.(".color-swatch");
    if (swatch) setWbPendingTextColor(swatch.dataset.color);
  });
  textSwatches.addEventListener("input", (event) => {
    if (event.target?.id === "cellTextColorCustom") setWbPendingTextColor(event.target.value);
  });
}

function initCellPopupKeyNav() {
  const overlay = document.getElementById("cellPopupOverlay");
  if (!overlay || overlay._arrowNavAdded) return;
  overlay._arrowNavAdded = true;

  overlay.addEventListener("keydown", (e) => {
    if (e.target.id !== "cellPlaySearch") return;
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
