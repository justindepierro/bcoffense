// ============================================================
// callsheet-display.js — call sheet display options panel + presets
//
// Owns: `csSelectAllFields`, `BUILTIN_PRESETS`, `loadDisplayPreset`,
// `saveDisplayPreset`, `refreshPresetDropdown`, `manageDisplayPresets`,
// `deleteDisplayPreset`, `saveCallSheetDisplayOptions`,
// `restoreCallSheetDisplayOptions`, `openDisplayPanel`, `closeDisplayPanel`.
//
// Loaded after callsheet.js and callsheet-render.js.
// ============================================================

// ============ Display Panel (side drawer) ============

function openDisplayPanel() {
  const overlay = document.getElementById("csDisplayPanel");
  if (!overlay) return;
  overlay.removeAttribute("inert");
  overlay.setAttribute("aria-hidden", "false");
  overlay.classList.add("visible");
  const btn = document.getElementById("csDisplayPanelBtn");
  if (btn) btn.classList.add("active");
  const closeBtn = overlay.querySelector(".cs-display-panel-close");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "csDisplayPanel",
      scrollElement: overlay.querySelector(".cs-display-panel") || overlay,
      blocking: false,
      exclusive: false,
      trapFocus: false,
      initialFocus: closeBtn,
      onEscape: () => closeDisplayPanel(),
    });
  } else {
    closeBtn?.focus();
  }
}

function closeDisplayPanel({ returnFocus = true } = {}) {
  const overlay = document.getElementById("csDisplayPanel");
  if (!overlay) return;
  overlay.classList.remove("visible");
  overlay.setAttribute("inert", "");
  if (typeof closeLayer === "function") closeLayer("csDisplayPanel", { returnFocus });
  overlay.setAttribute("aria-hidden", "true");
  const btn = document.getElementById("csDisplayPanelBtn");
  if (btn) btn.classList.remove("active");
}

// ============ Unified Display Bar Helpers ============

/**
 * Select All / Deselect All field checkboxes
 */
function csSelectAllFields(selectAll) {
  CALLSHEET_CELL_FIELD_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.checked = selectAll;
  });
  const oneWordOnlyEl = document.getElementById("callsheetShowOneWordOnly");
  if (oneWordOnlyEl) oneWordOnlyEl.checked = false;
  requestRenderCallSheet();
}

// ============ Display Presets ============

const BUILTIN_PRESETS = {
  __all: {
    name: "Show All Fields",
    opts: {
      callsheetShowNumbers: true,
      callsheetShowPersonnel: true,
      callsheetShowFormation: true,
      callsheetShowFormationTags: true,
      callsheetShowBack: true,
      callsheetShowOneWordOnly: false,
      callsheetShowProtection: true,
      callsheetShowPlayName: true,
      callsheetShowTags: true,
      callsheetShowMotion: true,
      callsheetShowLineCall: true,
      callsheetShowCellNotes: true,
      callsheetShowEmoji: false,
      callsheetUseSquares: false,
      callsheetUnderEmoji: false,
      callsheetBoldShifts: false,
      callsheetRedShifts: false,
      callsheetItalicMotions: false,
      callsheetRedMotions: false,
      callsheetRemoveVowels: false,
      callsheetForceUppercase: false,
      callsheetHighlightHuddle: false,
      callsheetHighlightCandy: false,
      callsheetRedBorder: "",
      callsheetBlueBorder: "",
      callsheetGreenBorder: "",
      callsheetOrangeBorder: "",
      callsheetPurpleBorder: "",
      callsheetPersonnelBorder: "",
      callsheetPersonnelBorderColor: CS_COLORS.red,
    },
  },
  __minimal: {
    name: "Minimal",
    opts: {
      callsheetShowNumbers: false,
      callsheetShowPersonnel: true,
      callsheetShowFormation: true,
      callsheetShowFormationTags: false,
      callsheetShowBack: false,
      callsheetShowOneWordOnly: false,
      callsheetShowProtection: false,
      callsheetShowPlayName: true,
      callsheetShowTags: false,
      callsheetShowMotion: false,
      callsheetShowLineCall: false,
      callsheetShowEmoji: true,
      callsheetUseSquares: false,
      callsheetUnderEmoji: false,
      callsheetBoldShifts: false,
      callsheetRedShifts: false,
      callsheetItalicMotions: false,
      callsheetRedMotions: false,
      callsheetRemoveVowels: true,
      callsheetForceUppercase: false,
      callsheetHighlightHuddle: false,
      callsheetHighlightCandy: false,
      callsheetRedBorder: "",
      callsheetBlueBorder: "",
      callsheetGreenBorder: "",
      callsheetOrangeBorder: "",
      callsheetPurpleBorder: "",
      callsheetPersonnelBorder: "",
      callsheetPersonnelBorderColor: CS_COLORS.red,
    },
  },
  __gameday: {
    name: "Game Day",
    opts: {
      callsheetShowNumbers: true,
      callsheetShowPersonnel: true,
      callsheetShowFormation: true,
      callsheetShowFormationTags: true,
      callsheetShowBack: true,
      callsheetShowOneWordOnly: false,
      callsheetShowProtection: true,
      callsheetShowPlayName: true,
      callsheetShowTags: false,
      callsheetShowMotion: true,
      callsheetShowLineCall: true,
      callsheetShowEmoji: true,
      callsheetUseSquares: true,
      callsheetUnderEmoji: true,
      callsheetBoldShifts: true,
      callsheetRedShifts: false,
      callsheetItalicMotions: true,
      callsheetRedMotions: false,
      callsheetRemoveVowels: false,
      callsheetForceUppercase: false,
      callsheetHighlightHuddle: true,
      callsheetHighlightCandy: true,
      callsheetRedBorder: "run",
      callsheetBlueBorder: "pass",
      callsheetGreenBorder: "",
      callsheetOrangeBorder: "rpo",
      callsheetPurpleBorder: "screen",
      callsheetPersonnelBorder: "",
      callsheetPersonnelBorderColor: CS_COLORS.red,
    },
  },
  __print_friendly: {
    name: "Print Friendly",
    opts: {
      callsheetShowNumbers: true,
      callsheetShowPersonnel: true,
      callsheetShowFormation: true,
      callsheetShowFormationTags: true,
      callsheetShowBack: true,
      callsheetShowOneWordOnly: false,
      callsheetShowProtection: true,
      callsheetShowPlayName: true,
      callsheetShowTags: false,
      callsheetShowMotion: true,
      callsheetShowLineCall: true,
      callsheetShowEmoji: false,
      callsheetUseSquares: false,
      callsheetUnderEmoji: false,
      callsheetBoldShifts: true,
      callsheetRedShifts: false,
      callsheetItalicMotions: true,
      callsheetRedMotions: false,
      callsheetRemoveVowels: false,
      callsheetForceUppercase: false,
      callsheetHighlightHuddle: false,
      callsheetHighlightCandy: false,
      callsheetRedBorder: "",
      callsheetBlueBorder: "",
      callsheetGreenBorder: "",
      callsheetOrangeBorder: "",
      callsheetPurpleBorder: "",
      callsheetPersonnelBorder: "",
      callsheetPersonnelBorderColor: CS_COLORS.red,
    },
  },
  __print_large_3col: {
    name: "Large Print 3-Column",
    opts: {
      callsheetShowNumbers: false,
      callsheetShowPersonnel: true,
      callsheetShowFormation: true,
      callsheetShowFormationTags: false,
      callsheetShowBack: false,
      callsheetShowOneWordOnly: false,
      callsheetShowProtection: false,
      callsheetShowPlayName: true,
      callsheetShowTags: false,
      callsheetShowMotion: false,
      callsheetShowLineCall: true,
      callsheetShowEmoji: false,
      callsheetUseSquares: false,
      callsheetUnderEmoji: false,
      callsheetBoldShifts: false,
      callsheetRedShifts: false,
      callsheetItalicMotions: false,
      callsheetRedMotions: false,
      callsheetRemoveVowels: false,
      callsheetForceUppercase: false,
      callsheetHighlightHuddle: false,
      callsheetHighlightCandy: false,
      callsheetRedBorder: "",
      callsheetBlueBorder: "",
      callsheetGreenBorder: "",
      callsheetOrangeBorder: "",
      callsheetPurpleBorder: "",
      callsheetPersonnelBorder: "",
      callsheetPersonnelBorderColor: CS_COLORS.red,
    },
  },
  __print_ultra_tight: {
    name: "Print Ultra Tight",
    opts: {
      callsheetShowNumbers: false,
      callsheetShowPersonnel: true,
      callsheetShowFormation: true,
      callsheetShowFormationTags: false,
      callsheetShowBack: false,
      callsheetShowOneWordOnly: false,
      callsheetShowProtection: false,
      callsheetShowPlayName: true,
      callsheetShowTags: false,
      callsheetShowMotion: false,
      callsheetShowLineCall: true,
      callsheetShowEmoji: false,
      callsheetUseSquares: false,
      callsheetUnderEmoji: false,
      callsheetBoldShifts: false,
      callsheetRedShifts: false,
      callsheetItalicMotions: false,
      callsheetRedMotions: false,
      callsheetRemoveVowels: true,
      callsheetForceUppercase: false,
      callsheetHighlightHuddle: false,
      callsheetHighlightCandy: false,
      callsheetRedBorder: "",
      callsheetBlueBorder: "",
      callsheetGreenBorder: "",
      callsheetOrangeBorder: "",
      callsheetPurpleBorder: "",
      callsheetPersonnelBorder: "",
      callsheetPersonnelBorderColor: CS_COLORS.red,
    },
  },
};

/**
 * Load a display preset (built-in or user-saved)
 */
function loadDisplayPreset(presetKey) {
  if (!presetKey) return;

  // Handle manage presets action
  if (presetKey === "__manage") {
    const sel = document.getElementById("csDisplayPreset");
    if (sel) sel.value = "";
    manageDisplayPresets(sel);
    return;
  }

  const preset = Object.hasOwn(BUILTIN_PRESETS, presetKey)
    ? BUILTIN_PRESETS[presetKey]
    : storageManager.get(
      STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS,
      [],
    ).find((entry) => entry.key === presetKey);
  if (!preset) {
    showToast("⚠️ Preset not found", { type: "warning" });
    return;
  }
  const { name, opts } = preset;

  applyCallSheetDisplayState(opts);
  requestRenderCallSheet();

  // Reset the select
  const sel = document.getElementById("csDisplayPreset");
  if (sel) sel.value = "";

  showToast(`✅ Loaded "${name}" preset`);
}

/**
 * Save current display options as a named preset
 */
async function saveDisplayPreset() {
  document.querySelector("#csDisplayPanel .cs-preset-save-btn")?.focus({ preventScroll: true });
  let name = "";
  while (true) {
    const input = await showPrompt("Enter a name for this preset.", name, {
      title: "Save Display Preset",
      icon: "💾",
      placeholder: "Preset name...",
      confirmText: "Save",
    });
    if (input === null) return;
    name = input.trim();
    if (!name) {
      showToast("⚠️ Enter a name", { type: "warning" });
      continue;
    }

    const presets = storageManager.get(STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS, []);
    presets.push({
      key: createPlayId("user"),
      name,
      opts: captureCallSheetDisplayState(),
      savedAt: new Date().toISOString(),
    });
    if (!storageManager.set(STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS, presets)) {
      showToast("Could not save the display preset.", { type: "error", duration: 6000 });
      continue;
    }

    refreshPresetDropdown();
    showToast(`💾 Saved preset "${name}"`);
    return;
  }
}

/**
 * Refresh the preset dropdown to include user-saved presets
 */
function refreshPresetDropdown() {
  const sel = document.getElementById("csDisplayPreset");
  if (!sel) return;

  // Keep built-in options, remove user ones
  [...sel.options].forEach((opt) => {
    if (opt.value && !Object.hasOwn(BUILTIN_PRESETS, opt.value)) opt.remove();
  });

  // Add user presets
  const userPresets = storageManager.get(
    STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS,
    [],
  );
  if (userPresets.length > 0) {
    const divider = document.createElement("option");
    divider.disabled = true;
    divider.textContent = "── Custom ──";
    sel.appendChild(divider);

    userPresets.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.key;
      opt.textContent = `⭐ ${p.name}`;
      sel.appendChild(opt);
    });

    // Add a "Manage..." option
    const manage = document.createElement("option");
    manage.value = "__manage";
    manage.textContent = "🗑️ Manage Presets...";
    sel.appendChild(manage);
  }

  sel.value = "";
}

function renderDisplayPresetRows(presets) {
  return presets.map((preset) => {
    const date = new Date(preset.savedAt).toLocaleDateString();
    return `<div class="cs-template-item">
      <div class="cs-template-info"><strong>${escapeHtml(preset.name)}</strong><span class="cs-template-date">${date}</span></div>
      <button type="button" class="btn btn-sm btn-danger" data-action="deleteDisplayPreset" data-arg="${escapeAttr(preset.key)}" aria-label="Delete display preset ${escapeAttr(preset.name)}">✕</button>
    </div>`;
  }).join("");
}

/**
 * Open manage presets modal to delete user presets
 */
function manageDisplayPresets(returnFocus) {
  closeCsManagePresets({ returnFocus: false });
  const presets = storageManager.get(
    STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS,
    [],
  );
  if (presets.length === 0) {
    showToast("No custom presets to manage");
    return;
  }

  const overlay = document.createElement("div");
  overlay.id = "csManagePresetsOverlay";
  overlay.className = "cs-sort-overlay";
  overlay.innerHTML = `
    <div class="cs-sort-modal cs-sort-modal-sm" role="dialog" aria-modal="true" aria-labelledby="csManagePresetsTitle">
      <div class="cs-sort-header">
        <h3 id="csManagePresetsTitle">🗑️ Manage Display Presets</h3>
        <button class="cs-sort-close" data-action="closeCsManagePresets" aria-label="Close display presets modal">&times;</button>
      </div>
      <div class="cs-sort-body"><div class="cs-template-list">${renderDisplayPresetRows(presets)}</div></div>
      <div class="cs-sort-actions">
        <button class="btn btn-sm" data-action="closeCsManagePresets">Close</button>
      </div>
    </div>
  `;
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeCsManagePresets();
  });
  document.body.appendChild(overlay);
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "csManagePresetsOverlay",
      scrollElement: overlay.querySelector(".cs-sort-modal") || overlay,
      returnFocus,
      blocking: true,
      // Keep the Display drawer usable after this nested management dialog
      // closes instead of treating it as a competing page-level modal.
      exclusive: false,
      onEscape: () => closeCsManagePresets(),
    });
  } else if (typeof trapFocus === "function") {
    trapFocus(overlay);
  }
  overlay.querySelector(".cs-sort-close")?.focus();
}

function closeCsManagePresets(options = {}) {
  const overlay = document.getElementById("csManagePresetsOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("csManagePresetsOverlay", options);
  overlay.remove();
}

function deleteDisplayPreset(key) {
  const presets = storageManager.get(
    STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS,
    [],
  );
  const matches = presets.filter((preset) => preset.key === key);
  if (!key || matches.length !== 1) {
    showToast("This display preset could not be identified. Close Manage Presets and reopen it.", { type: "warning" });
    return;
  }
  const [preset] = matches;
  const remaining = presets.filter((entry) => entry !== preset);
  if (!storageManager.set(STORAGE_KEYS.CALLSHEET_DISPLAY_PRESETS, remaining)) {
    showToast("Could not delete the display preset.", { type: "error", duration: 6000 });
    return;
  }
  document.querySelector('.toast[data-dismiss-with-layer="csManagePresetsOverlay"]')?.remove();
  refreshPresetDropdown();
  const list = document.querySelector("#csManagePresetsOverlay .cs-template-list");
  if (list && remaining.length) {
    list.innerHTML = renderDisplayPresetRows(remaining);
    const nextIndex = Math.min(presets.indexOf(preset), remaining.length - 1);
    list.querySelectorAll("button")[nextIndex]?.focus();
  } else if (list) {
    closeCsManagePresets();
  }
  showToast(`🗑️ Deleted "${preset.name}"`);
}

/**
 * Save call sheet display option states to localStorage
 */
function saveCallSheetDisplayOptions() {
  return _csWriteWorkingRecord(
    STORAGE_KEYS.CALLSHEET_DISPLAY_OPTIONS,
    captureCallSheetDisplayState(),
  );
}

/**
 * Restore call sheet display option states from localStorage
 */
function restoreCallSheetDisplayOptions(
  opts = storageManager.get(STORAGE_KEYS.CALLSHEET_DISPLAY_OPTIONS, null),
) {
  applyCallSheetDisplayState(opts);
}

// ── Sideline Mode (#170) ─────────────────────────────────────
// Toggles a read-only presentation view: larger text, editing controls hidden.
let _csSidelineMode = false;

function toggleCsSidelineMode() {
  if (!_csSidelineMode && hasUnsavedCallSheetNoteDraft()) {
    showToast("Save or discard the cell note before continuing.", { type: "warning" });
    return;
  }
  _csSidelineMode = !_csSidelineMode;
  const panel = document.getElementById("callsheet");
  const exit = document.getElementById("csSidelineModeBtn");
  panel?.classList.toggle("cs-sideline-mode", _csSidelineMode);
  if (exit) exit.hidden = !_csSidelineMode;
  const drawerToggle = document.getElementById("gpDrawerToggleBtn");
  if (drawerToggle) drawerToggle.hidden = _csSidelineMode;
  if (_csSidelineMode) closeGameplanDrawer({ returnFocus: false });
  renderCallSheet();
  const focusTarget = _csSidelineMode ? exit : panel?.querySelector(".cs-toolbar .page-actions-open-btn");
  focusTarget?.focus({ preventScroll: true });
}

function applyCallSheetSidelineGrid(grid) {
  if (!_csSidelineMode) return;
  grid.querySelectorAll("button, input, select, textarea").forEach((control) => { control.disabled = true; });
  grid.querySelectorAll('[draggable="true"]').forEach((element) => { element.draggable = false; });
  grid.querySelectorAll("[data-dblaction], [data-drop]").forEach((element) => {
    element.removeAttribute("data-dblaction");
    element.removeAttribute("data-drop");
  });
}
