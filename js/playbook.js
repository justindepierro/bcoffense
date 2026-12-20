// Playbook viewer functionality

const PB_PREFERENCE_FILTERS = [
  { key: "preferredDown", label: "Down", cacheKey: "downs", inputId: "pbFilterDown" },
  { key: "preferredDistance", label: "Distance", cacheKey: "distances", inputId: "pbFilterDistance" },
  { key: "preferredSituation", label: "Situation", cacheKey: "situations", inputId: "pbFilterSituation" },
  { key: "preferredFieldPosition", label: "Field Position", cacheKey: "fieldPositions", inputId: "pbFilterFieldPosition" },
  { key: "preferredHash", label: "Hash", cacheKey: "hashes", inputId: "pbFilterHash" },
];
const PB_PREFERENCE_FILTER_IDS = PB_PREFERENCE_FILTERS.map(({ inputId }) => inputId);

// ── Sorting state ──
let currentSortColumn = null;
let currentSortDirection = "asc";
let secondarySortColumn = null;
let secondarySortDirection = "asc";
let selectedRowIndex = -1;

// ── Chip filter state (multi-select) ──
let activeTypeChips = new Set();
let activePersonnelChips = new Set();
let activePictureChips = new Set();
// Include the field in the key so a Series and Play Family can share a name.
const activePlayGroupChips = new Map();
const _pbTypeFacets = new Map();

// ── More-filters collapsed state ──
let moreFiltersOpen = false;

// ── Pagination state ──
const PLAYS_PER_PAGE = 50;
let currentPage = 0;

// Storage key for persisting filter/sort state is STORAGE_KEYS.PLAYBOOK_STATE

function getPlaybookKeyPlayerSummary(play) {
  return [1, 2, 3].map((slot) => {
    const position = play[`keyPlayer${slot}`];
    const name = play[`keyPlayerName${slot}`];
    return [position, name].filter(Boolean).join(" · ");
  }).filter(Boolean).join(", ");
}

/**
 * Get sort value for a play by column key
 */
function _sortVal(play, col) {
  if (col === "install") {
    const rating =
      typeof getPlayInstallRating === "function"
        ? getPlayInstallRating(play)
        : { stars: 0, maxStars: 0 };
    return rating.maxStars > 0 ? rating.stars / rating.maxStars : -1;
  }
  if (col === "tags") {
    return [play.formTag1, play.formTag2].filter(Boolean).join(", ") || "";
  }
  if (col === "keyPlayers") return getPlaybookKeyPlayerSummary(play);
  return play[col] || "";
}

/**
 * Compare two values for sort (numeric or string)
 */
function _sortCmp(a, b, dir) {
  if (typeof a === "number" && typeof b === "number") {
    return dir === "asc" ? a - b : b - a;
  }
  const sa = String(a).toLowerCase();
  const sb = String(b).toLowerCase();
  if (sa < sb) return dir === "asc" ? -1 : 1;
  if (sa > sb) return dir === "asc" ? 1 : -1;
  return 0;
}

/**
 * Apply current sort (primary + secondary) to filteredPlays
 */
function applyCurrentSort() {
  const column = currentSortColumn || secondarySortColumn;
  if (!column) return;
  const direction = currentSortColumn ? currentSortDirection : secondarySortDirection;
  const selectedPlay = filteredPlays[selectedRowIndex];
  filteredPlays.sort((a, b) => {
    const cmp1 = _sortCmp(
      _sortVal(a, column),
      _sortVal(b, column),
      direction,
    );
    if (cmp1 !== 0 || !currentSortColumn || !secondarySortColumn) return cmp1;
    return _sortCmp(
      _sortVal(a, secondarySortColumn),
      _sortVal(b, secondarySortColumn),
      secondarySortDirection,
    );
  });
  selectedRowIndex = selectedPlay ? filteredPlays.indexOf(selectedPlay) : -1;
}

function refreshPlaybookSort() {
  _syncSortUI();
  if (!currentSortColumn && !secondarySortColumn) {
    filterPlays();
    return;
  }
  applyCurrentSort();
  requestRenderPlaybook();
  savePlaybookState();
}

/**
 * Sort the playbook table by a column header click (toggles direction)
 */
function sortPlaybook(column) {
  if (currentSortColumn === column) {
    currentSortDirection = currentSortDirection === "asc" ? "desc" : "asc";
  } else {
    currentSortColumn = column;
    currentSortDirection = "asc";
  }
  refreshPlaybookSort();
}

/**
 * Called by the primary/secondary sort dropdowns
 */
function applyAdvancedSort() {
  const primary = document.getElementById("pbSortPrimary");
  const secondary = document.getElementById("pbSortSecondary");
  currentSortColumn = primary ? primary.value || null : null;
  secondarySortColumn = secondary ? secondary.value || null : null;
  refreshPlaybookSort();
}

/**
 * Toggle sort direction button for primary or secondary
 */
function toggleSortDir(which) {
  if (which === "primary") {
    currentSortDirection = currentSortDirection === "asc" ? "desc" : "asc";
  } else {
    secondarySortDirection =
      secondarySortDirection === "asc" ? "desc" : "asc";
  }
  refreshPlaybookSort();
}

/**
 * Sync sort dropdowns, direction buttons, and column header icons
 */
function _syncSortUI() {
  const primary = document.getElementById("pbSortPrimary");
  const secondary = document.getElementById("pbSortSecondary");
  const primaryDir = document.getElementById("pbSortPrimaryDir");
  const secondaryDir = document.getElementById("pbSortSecondaryDir");
  if (primary) primary.value = currentSortColumn || "";
  if (secondary) secondary.value = secondarySortColumn || "";
  if (primaryDir) {
    primaryDir.innerHTML =
      currentSortDirection === "asc" ? "&#9650;" : "&#9660;";
    primaryDir.setAttribute("aria-label", `Sort primary field: ${currentSortDirection === "asc" ? "ascending" : "descending"}`);
  }
  if (secondaryDir) {
    secondaryDir.innerHTML =
      secondarySortDirection === "asc" ? "&#9650;" : "&#9660;";
    secondaryDir.setAttribute("aria-label", `Sort secondary field: ${secondarySortDirection === "asc" ? "ascending" : "descending"}`);
  }
  document
    .querySelectorAll("#playbookTable th[data-action='sortPlaybook']")
    .forEach((th) => {
      th.setAttribute("aria-sort", "none");
      const icon = th.querySelector(".sort-icon");
      if (icon) icon.classList.remove("asc", "desc");
    });
  const sortedColumn = currentSortColumn || secondarySortColumn;
  const sortedDirection = currentSortColumn ? currentSortDirection : secondarySortDirection;
  if (sortedColumn) {
    const th = document.querySelector(
      `#playbookTable th[data-arg="${CSS.escape(sortedColumn)}"]`,
    );
    if (th) {
      th.setAttribute(
        "aria-sort",
        sortedDirection === "asc" ? "ascending" : "descending",
      );
      const icon = th.querySelector(".sort-icon");
      if (icon) icon.classList.add(sortedDirection);
    }
  }
}

// ── Sort Presets ──

function _pbGetSortPresets() {
  const all = storageManager.get(STORAGE_KEYS.SORT_PRESETS, {});
  return Object.fromEntries(
    Object.entries(all).filter(([, v]) => v && v.type === "playbook")
  );
}

function renderPbSortPresetDropdown() {
  const dropdown = document.getElementById("pbSortPresetSelect");
  if (!dropdown) return;
  const presets = _pbGetSortPresets();
  const names = Object.keys(presets);
  dropdown.innerHTML =
    '<option value="">-- Presets --</option>' +
    names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
}

async function pbSaveSortPreset() {
  const session = _pbPlaybookWriteSession();
  const name = await showPrompt("Name for this sort preset:", "", {
    title: "Save Sort Preset",
    icon: "💾",
    placeholder: "e.g. By Formation",
  });
  if (!name || !name.trim()) return;
  if (_pbPlaybookWriteSession() !== session) {
    showToast("The session changed. Review the sort preset before saving.", { type: "warning", duration: 7000 });
    return;
  }
  const key = name.trim();
  try {
    const all = storageManager.get(STORAGE_KEYS.SORT_PRESETS, {}, { throwOnError: true });
    if (all[key] && all[key].type !== "playbook") {
      showToast("That name is used by another sort preset. Choose a different name.", { type: "warning", duration: 7000 });
      return;
    }
    if (all[key] && all[key].type === "playbook") {
      const before = JSON.stringify(all);
      const ok = await showConfirm(`Overwrite preset "${key}"?`, {
        title: "Overwrite Preset",
        icon: "⚠️",
        confirmText: "Overwrite",
        danger: true,
      });
      if (!ok) return;
      if (_pbPlaybookWriteSession() !== session ||
          JSON.stringify(storageManager.get(STORAGE_KEYS.SORT_PRESETS, {}, { throwOnError: true })) !== before) {
        showToast("Sort presets or the session changed. Review them before saving.", { type: "warning", duration: 7000 });
        return;
      }
    }
    all[key] = {
      type: "playbook",
      primary: currentSortColumn || "",
      primaryDir: currentSortDirection,
      secondary: secondarySortColumn || "",
      secondaryDir: secondarySortDirection,
    };
    if (!storageManager.set(STORAGE_KEYS.SORT_PRESETS, all)) {
      showToast("Could not confirm the sort preset was saved. Please review the presets.", { type: "error", duration: 7000 });
      return;
    }
    renderPbSortPresetDropdown();
    const dropdown = document.getElementById("pbSortPresetSelect");
    if (dropdown) dropdown.value = key;
    showToast(`Sort preset "${key}" saved`);
  } catch (err) {
    console.error("pbSaveSortPreset error:", err);
    showToast("Could not save the sort preset. Please review and try again.", { type: "error", duration: 7000 });
  }
}

function pbLoadSortPreset() {
  const dropdown = document.getElementById("pbSortPresetSelect");
  if (!dropdown || !dropdown.value) return;
  const presets = _pbGetSortPresets();
  const preset = presets[dropdown.value];
  if (!preset) return;
  currentSortColumn = preset.primary || null;
  currentSortDirection = preset.primaryDir || "asc";
  secondarySortColumn = preset.secondary || null;
  secondarySortDirection = preset.secondaryDir || "asc";
  refreshPlaybookSort();
  showToast(`Loaded "${dropdown.value}"`);
}

async function pbDeleteSortPreset() {
  const dropdown = document.getElementById("pbSortPresetSelect");
  if (!dropdown || !dropdown.value) {
    showToast("No preset selected", { type: "warning" });
    return;
  }
  const key = dropdown.value;
  try {
    const all = storageManager.get(STORAGE_KEYS.SORT_PRESETS, {}, { throwOnError: true });
    if (!all[key] || all[key].type !== "playbook") {
      showToast("That playbook sort preset is no longer available.", { type: "warning" });
      return;
    }
    const before = JSON.stringify(all);
    const session = _pbPlaybookWriteSession();
    const ok = await showConfirm(`Delete sort preset "${key}"?`, {
      title: "Delete Preset",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    });
    if (!ok) return;
    if (_pbPlaybookWriteSession() !== session ||
        JSON.stringify(storageManager.get(STORAGE_KEYS.SORT_PRESETS, {}, { throwOnError: true })) !== before) {
      showToast("Sort presets or the session changed. Review them before deleting.", { type: "warning", duration: 7000 });
      return;
    }
    delete all[key];
    if (!storageManager.set(STORAGE_KEYS.SORT_PRESETS, all)) {
      showToast("Could not confirm the sort preset was deleted. Please review the presets.", { type: "error", duration: 7000 });
      return;
    }
    renderPbSortPresetDropdown();
    showToast(`Preset "${key}" deleted`);
  } catch (err) {
    console.error("pbDeleteSortPreset error:", err);
    showToast("Could not delete the sort preset. Please review and try again.", { type: "error", duration: 7000 });
  }
}

// ── Chip Filters ──

/**
 * Build the toggle chips for Type and Personnel from loaded plays
 */
function buildFilterChips() {
  _buildPlaybookTypeChips();
  _buildChipGroup("pbChipsPersonnel", "personnel", activePersonnelChips, plays.flatMap(getPlayFilterVariants));
  _buildPictureChips();
}

function _pbTypeFacetKey(value) {
  return String(value || "").trim().toLowerCase();
}

function _buildPlaybookTypeChips() {
  _pbTypeFacets.clear();
  if (_isPlayerPlaybookViewer()) {
    _buildChipGroup("pbChipsType", "type", activeTypeChips);
    return;
  }
  const container = document.getElementById("pbChipsType");
  if (!container) return;

  // Store exact type values so Stats and older saved collections can still
  // select a single spelling within a grouped staff Type chip.
  for (const { type } of plays) {
    const key = _pbTypeFacetKey(type);
    if (!key) continue;
    const label = String(type).trim();
    if (!_pbTypeFacets.has(key)) _pbTypeFacets.set(key, { key, label, values: new Set() });
    const facet = _pbTypeFacets.get(key);
    if (facet.label === key) facet.label = label;
    facet.values.add(type);
  }
  container.innerHTML = [..._pbTypeFacets.values()]
    .sort((left, right) => left.label.localeCompare(right.label))
    .map(({ key, label }) =>
      `<button type="button" class="pb-chip" aria-pressed="false" data-value="${escapeAttr(key)}">${escapeHtml(label)}</button>`,
    ).join("");
  _syncPlaybookTypeChips();
}

function _syncPlaybookTypeChips() {
  if (!_pbTypeFacets.size) return;
  const activeKeys = new Set(Array.from(activeTypeChips, _pbTypeFacetKey));
  document.querySelectorAll("#pbChipsType .pb-chip").forEach((chip) => {
    const facet = _pbTypeFacets.get(chip.dataset.value);
    if (!facet) return;
    const complete = [...facet.values].every((value) => activeTypeChips.has(value));
    const active = activeKeys.has(facet.key);
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", complete ? "true" : active ? "mixed" : "false");
  });
}

function _clearPlaybookTypeFacet(key) {
  for (const selected of activeTypeChips) {
    if (_pbTypeFacetKey(selected) === key) activeTypeChips.delete(selected);
  }
}

// Build the Vision Mode "Picture" chip row from VISION_2026.pictures.
// Visible only when Vision Mode is ON.
function _buildPictureChips() {
  const row = document.getElementById("pbChipsPictureRow");
  const container = document.getElementById("pbChipsPicture");
  if (!row || !container) return;
  const on = typeof isVisionMode === "function" && isVisionMode();
  if (!on || typeof VISION_2026 === "undefined") {
    row.hidden = true;
    container.innerHTML = "";
    return;
  }
  const labels = {
    wideZone: "Wide Zone",
    pullers: "Pullers/Counter",
    downhill: "Downhill/ISO",
    antiFront: "Anti-front",
  };
  row.hidden = false;
  container.innerHTML = Object.keys(labels)
    .map((key) => {
      const active = activePictureChips.has(key);
      return `<button type="button" class="pb-chip${active ? " active" : ""}" aria-pressed="${active}" data-value="${escapeHtml(key)}">${escapeHtml(labels[key])}</button>`;
    })
    .join("");
}

function _buildChipGroup(containerId, field, activeSet, sourcePlays = plays) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const values = [...new Set(sourcePlays.map((play) => play[field]))]
    .filter(Boolean)
    .sort();
  container.innerHTML = values
    .map((value) => {
      const active = activeSet.has(value);
      return `<button type="button" class="pb-chip${active ? " active" : ""}" aria-pressed="${active}" data-value="${escapeHtml(value)}">${escapeHtml(value)}</button>`;
    })
    .join("");
}

/**
 * Delegated click handler for chip groups
 */
function _onChipClick(e) {
  const chip = e.target.closest(".pb-chip");
  if (!chip) return;
  const group = chip.closest(".pb-chip-group");
  if (!group) return;
  const value = chip.dataset.value;
  const typeFacet = group.id === "pbChipsType" && _pbTypeFacets.get(value);
  if (typeFacet) {
    const clear = [...typeFacet.values].every((type) => activeTypeChips.has(type));
    _clearPlaybookTypeFacet(typeFacet.key);
    if (!clear) typeFacet.values.forEach((type) => activeTypeChips.add(type));
    filterPlays();
    return;
  }
  let set;
  if (group.id === "pbChipsType") set = activeTypeChips;
  else if (group.id === "pbChipsPersonnel") set = activePersonnelChips;
  else if (group.id === "pbChipsPicture") set = activePictureChips;
  else return;
  const active = !set.has(value);
  if (active) set.add(value);
  else set.delete(value);
  _setPbFilterChipState(chip, active);
  filterPlays();
}

function initChipListeners() {
  ["pbChipsType", "pbChipsPersonnel", "pbChipsPicture"].forEach((id) => {
    const group = document.getElementById(id);
    if (!group || group.dataset.chipListenerBound === "true") return;
    group.dataset.chipListenerBound = "true";
    group.addEventListener("click", _onChipClick);
  });
}

// ── More Filters toggle ──

function toggleMoreFilters() {
  moreFiltersOpen = !moreFiltersOpen;
  const panel = document.getElementById("pbMoreFilters");
  const arrow = document.getElementById("pbMoreArrow");
  if (panel) panel.classList.toggle("open", moreFiltersOpen);
  if (arrow) arrow.classList.toggle("open", moreFiltersOpen);
  const toggle = document.getElementById("pbMoreToggle");
  toggle?.setAttribute("aria-expanded", String(moreFiltersOpen));
  if (moreFiltersOpen) revealFilterControls(toggle, panel);
}

// ── Populate Filters ──

/**
 * Populate filter dropdowns and chip groups with unique values from plays
 */
function populateFilters() {
  try {
    const cache = getFilterCache();

    // Playbook dropdown filters
    _fillSelect("filterFormation", "All Formations", cache.formations);
    _fillSelect("filterBasePlay", "All Base Plays", cache.basePlays);
    _fillSelect("pbFilterBack", "All Backs", cache.backs);
    _fillSelect("pbFilterMotion", "All Motions", cache.motions);
    _fillSelect("pbFilterProtection", "All Protections", cache.protections);
    _fillSelect("pbFilterTempo", "All Tempos", cache.tempos);
    for (const { inputId, cacheKey, label } of PB_PREFERENCE_FILTERS) {
      _fillSelect(inputId, "Any " + label, cache[cacheKey]);
    }

    // Build chip groups
    buildFilterChips();

    // Script builder filters (dropdowns only - checkboxes populated separately)
    const scriptFormFilter = document.getElementById("scriptFilterFormation");
    if (scriptFormFilter) {
      scriptFormFilter.innerHTML =
        '<option value="">All Formations</option>' +
        cache.formations
          .map(
            (f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`,
          )
          .join("");
    }
    const scriptBaseFilter = document.getElementById("scriptFilterBasePlay");
    if (scriptBaseFilter) {
      scriptBaseFilter.innerHTML =
        '<option value="">All Base Plays</option>' +
        cache.basePlays
          .map(
            (b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`,
          )
          .join("");
    }

    // Populate script checkbox filters
    populateScriptCheckboxFilters();

    // Wristband filters
    const wbTypeFilter = document.getElementById("wbFilterType");
    if (wbTypeFilter) {
      wbTypeFilter.innerHTML =
        '<option value="">All Play Types</option>' +
        [...new Set(cache.types.map(canonicalPlayType))]
          .map(
            (t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`,
          )
          .join("");
    }

    // Populate wristband highlight dropdown
    populateWristbandHighlightDropdown();
  } catch (err) {
    console.error("populateFilters error:", err);
    showToast("❌ Error loading filters.", { duration: 3000, type: "error" });
  }
}

function _fillSelect(id, allLabel, values) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML =
    `<option value="">${allLabel}</option>` +
    values
      .map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`)
      .join("");
}

/**
 * Populate the wristband highlight dropdown in playbook
 */
function populateWristbandHighlightDropdown() {
  const select = document.getElementById("playbookWristbandHighlight");
  if (!select) return;

  const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);

  select.innerHTML =
    '<option value="">🏈 Highlight Wristband</option>' +
    saved
      .map((wb, idx) => {
        const totalPlays = wb.cards
          ? wb.cards.reduce(
            (sum, c) => sum + c.data.filter((p) => p !== null).length,
            0,
          )
          : 0;
        return `<option value="${idx}">${escapeHtml(wb.title)} (${totalPlays} plays)</option>`;
      })
      .join("");
}
