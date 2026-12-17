const PLAYBOOK_COLUMN_DEFAULTS = Object.freeze({
  install: true,
  type: true,
  personnel: false,
  formation: true,
  tags: true,
  under: false,
  back: true,
  shift: false,
  motion: true,
  protection: true,
  lineCall: false,
  play: true,
  basePlay: true,
  oneWord: false,
  keyPlayers: false,
  preferredSituation: false,
  preferredDown: false,
  preferredDistance: false,
  preferredHash: false,
  preferredFieldPosition: false,
  tempo: true,
  notes: false,
});

const columnVisibility = { ...PLAYBOOK_COLUMN_DEFAULTS };

function getPlaybookVisibleColumnCount() {
  return document.querySelectorAll("#playbookTable thead th:not(.hidden)").length;
}

function _syncPlaybookColumnCheckboxes() {
  document.querySelectorAll('#columnMenu input[type="checkbox"]').forEach((checkbox) => {
    checkbox.checked = columnVisibility[checkbox.dataset.arg];
  });
}

function toggleColumn(column) {
  if (!Object.hasOwn(PLAYBOOK_COLUMN_DEFAULTS, column)) return;
  const next = { ...columnVisibility, [column]: !columnVisibility[column] };
  try {
    if (!storageManager.set(STORAGE_KEYS.COLUMN_VISIBILITY, next)) {
      throw new Error("Column preference write was not confirmed.");
    }
  } catch (error) {
    console.error("Could not save playbook column preferences:", error);
    _syncPlaybookColumnCheckboxes();
    showToast("Could not confirm the column preference was saved. Review your columns and try again.", { type: "error", duration: 7000 });
    return;
  }
  Object.assign(columnVisibility, next);
  _syncPlaybookColumnCheckboxes();
  applyColumnVisibility();
}

function applyColumnVisibility() {
  const table = document.getElementById("playbookTable");
  if (!table) return;
  Object.entries(columnVisibility).forEach(([column, visible]) => {
    table.querySelectorAll(`thead th[data-arg="${column}"], tbody td.col-${column}`).forEach((cell) => {
      cell.classList.toggle("hidden", !visible);
    });
  });
  const loadingCells = table.querySelectorAll(".pb-loading-row td");
  if (loadingCells.length) {
    const span = getPlaybookVisibleColumnCount();
    loadingCells.forEach((cell) => { cell.colSpan = span; });
  }
  const wrapper = table.closest(".table-container");
  if (wrapper) {
    wrapper.classList.toggle("is-scrollable", wrapper.scrollWidth > wrapper.clientWidth);
  }
}

function restoreColumnVisibility() {
  try {
    const savedVis = storageManager.get(STORAGE_KEYS.COLUMN_VISIBILITY, null);
    for (const [column, defaultVisible] of Object.entries(PLAYBOOK_COLUMN_DEFAULTS)) {
      const saved = savedVis?.[column];
      columnVisibility[column] = typeof saved === "boolean" ? saved : defaultVisible;
    }
    _syncPlaybookColumnCheckboxes();
    applyColumnVisibility();
  } catch (err) {
    console.error("restoreColumnVisibility error:", err);
  }
}

function resetColumnVisibility() {
  try {
    storageManager.remove(STORAGE_KEYS.COLUMN_VISIBILITY);
  } catch (error) {
    console.error("Could not reset playbook column preferences:", error);
    showToast("Could not confirm the columns were reset. Review your columns before trying again.", { type: "error", duration: 7000 });
    return;
  }
  Object.assign(columnVisibility, PLAYBOOK_COLUMN_DEFAULTS);
  _syncPlaybookColumnCheckboxes();
  applyColumnVisibility();
  showToast("Columns reset to default");
}

function toggleColumnMenu() {
  const wrap = document.querySelector(".column-toggle.tool-menu-wrap");
  if (wrap) {
    const willOpen = !wrap.classList.contains("open");
    if (willOpen) {
      wrap.classList.add("open");
      if (typeof positionAnchoredMenu === "function") positionAnchoredMenu(wrap);
    } else {
      if (typeof closeAnchoredMenu === "function") closeAnchoredMenu(wrap);
      else wrap.classList.remove("open");
    }
  }
}

// ── Playbook filter drawer ──
let _pbFilterDrawerOpen = false;
let _phoneFiltersOnOpen = null;

// Portrait/phone filters are a modal viewport sheet. A coach iPad in
// landscape, however, has a dedicated right-side workspace rail (see
// playbook.css) and intentionally leaves its navigation visible. Keeping
// those two models distinct avoids locking the whole tablet behind a narrow
// contextual drawer while still preventing background scroll on a full sheet.
function _shouldUsePbFilterModalLayer() {
  const body = document.body;
  if (!body?.classList.contains("is-mobile-screen")) return false;
  return !(
    body.classList.contains("shell-tablet") &&
    body.classList.contains("is-landscape-screen") &&
    body.classList.contains("is-staff-mobile-shell")
  );
}

function _syncPbFilterDrawerLayer(drawer, isOpen, options = {}) {
  if (!drawer) return;
  const layerId = "pb-filter-drawer";
  const isLayerOpen = drawer.dataset.layerOpen === "true";
  const shouldUseLayer = isOpen && _shouldUsePbFilterModalLayer();

  if (shouldUseLayer && !isLayerOpen && !options.deferOpening && typeof openLayer === "function") {
    openLayer(drawer, {
      id: layerId,
      exclusive: options.exclusive,
      returnFocus: document.getElementById("pbFilterToggleBtn"),
      scrollElement: drawer.querySelector(".pb-filter-drawer-body"),
      blocking: true,
      safeArea: false,
      onEscape: () => closePbFilterDrawer(),
    });
  } else if (!shouldUseLayer && isLayerOpen && typeof closeLayer === "function") {
    closeLayer(layerId, { returnFocus: options.returnFocus !== false });
  }
}

function _usesPlaybookStudyFilters() {
  return document.body?.dataset?.authStudyPortal === "true" ||
    document.body?.dataset?.authRole === "player";
}

function syncPlaybookFilterTrigger(button = document.getElementById("pbFilterToggleBtn")) {
  if (!button) return;
  if (_usesPlaybookStudyFilters()) {
    button.setAttribute("aria-haspopup", "dialog");
    button.removeAttribute("aria-controls");
    button.removeAttribute("aria-expanded");
    button.removeAttribute("aria-pressed");
    return;
  }
  button.removeAttribute("aria-haspopup");
  button.setAttribute("aria-controls", "pbFilterDrawer");
  button.setAttribute("aria-expanded", String(_pbFilterDrawerOpen));
  button.setAttribute("aria-pressed", String(_pbFilterDrawerOpen));
}

// The study sheet and the staff drawer share the same toolbar control.
function openPlaybookFilters() {
  if (_usesPlaybookStudyFilters()) {
    openPlayerPlaybookFilters("", { returnFocus: document.getElementById("pbFilterToggleBtn") });
    return;
  }
  togglePbFilterDrawer();
}

function togglePbFilterDrawer() {
  _pbFilterDrawerOpen = !_pbFilterDrawerOpen;
  _applyPbFilterDrawerState();
}

function closePbFilterDrawer(options) {
  _pbFilterDrawerOpen = false;
  _applyPbFilterDrawerState(options);
}

function filterByTypeStat(type) {
  if (!type) return;
  const isNowActive = !activeTypeChips.has(type);
  if (isNowActive) {
    activeTypeChips.add(type);
  } else {
    activeTypeChips.delete(type);
  }
  if (typeof _setPbChipActive === "function") {
    _setPbChipActive("pbChipsType", type, isNowActive);
  }
  if (typeof invalidateStatsBarCache === "function") invalidateStatsBarCache();
  if (typeof filterPlays === "function") filterPlays();
}

function _applyPbFilterDrawerState({ returnFocus = true } = {}) {
  const panel = document.getElementById("playbook");
  const drawer = document.getElementById("pbFilterDrawer");
  const btn = document.getElementById("pbFilterToggleBtn");
  const backdrop = document.getElementById("pbFilterBackdrop");
  if (!panel || !drawer) return;
  // Move focus before hiding/deactivating either surface. This is important
  // for keyboard and screen-reader users who close filters through the scrim.
  if (returnFocus && !_pbFilterDrawerOpen && document.activeElement &&
    (drawer.contains(document.activeElement) || backdrop === document.activeElement)) {
    btn?.focus({ preventScroll: true });
  }
  // Closing unchanged filters should leave a coach at the same play.
  const staffPhone = document.body.classList.contains("shell-phone") &&
    document.body.classList.contains("is-staff-mobile-shell");
  const changed = staffPhone && !_pbFilterDrawerOpen && _phoneFiltersOnOpen !== null &&
    _phoneFiltersOnOpen !== JSON.stringify(_captureFilterState());
  _phoneFiltersOnOpen = staffPhone && _pbFilterDrawerOpen
    ? JSON.stringify(_captureFilterState()) : null;
  panel.classList.toggle("pb-filter-open", _pbFilterDrawerOpen);
  drawer.toggleAttribute("inert", !_pbFilterDrawerOpen);
  drawer.setAttribute("aria-hidden", _pbFilterDrawerOpen ? "false" : "true");
  if (backdrop) {
    backdrop.setAttribute("aria-hidden", _pbFilterDrawerOpen ? "false" : "true");
    backdrop.tabIndex = _pbFilterDrawerOpen ? 0 : -1;
  }
  syncPlaybookFilterTrigger(btn);
  _syncPbFilterDrawerLayer(drawer, _pbFilterDrawerOpen, { returnFocus });
  if (changed) {
    if (currentPage !== 0) {
      currentPage = 0;
      requestRenderPlaybook();
    }
    revealPhonePlaybookResults();
  }
  if (_pbFilterDrawerOpen) {
    requestAnimationFrame(() => {
      const activeLayer = getActiveLayerState();
      if (_pbFilterDrawerOpen && (!activeLayer || activeLayer.element === drawer)) {
        drawer.querySelector(".pb-filter-drawer-close")?.focus();
      }
    });
  } else if (returnFocus && document.activeElement && drawer.contains(document.activeElement)) {
    btn?.focus();
  }
}

// ── Playbook phone action sheet ──
let _pbActionSheetOpen = false;

function togglePbActionSheet() {
  if (_pbActionSheetOpen) closePbActionSheet();
  else openPbActionSheet();
}

function openPbActionSheet() {
  const sheet = document.getElementById("pbActionSheet");
  const backdrop = document.getElementById("pbActionSheetBackdrop");
  const toggle = document.getElementById("pbActionSheetToggle");
  // The trigger is deliberately phone-only. Do not let an accidental command
  // invocation on a tablet create an invisible, scroll-locking app layer.
  if (!sheet || !document.body?.classList.contains("shell-phone")) return;
  _pbActionSheetOpen = true;
  sheet.removeAttribute("inert");
  sheet.classList.add("open");
  backdrop?.classList.add("visible");
  toggle?.setAttribute("aria-expanded", "true");
  if (!sheet.dataset.autoCloseBound) {
    sheet.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-action]");
      if (!btn || btn.dataset.action === "closePbActionSheet") return;
      closePbActionSheet();
    });
    sheet.dataset.autoCloseBound = "true";
  }
  if (typeof openLayer === "function" && sheet.dataset.layerOpen !== "true") {
    openLayer(sheet, {
      id: "pb-action-sheet",
      scrollElement: sheet.querySelector(".pb-action-sheet-body"),
      blocking: true,
      exclusive: false,
      returnFocus: toggle,
      onEscape: () => closePbActionSheet(),
    });
  }
}

function closePbActionSheet({ returnFocus = true } = {}) {
  const sheet = document.getElementById("pbActionSheet");
  const backdrop = document.getElementById("pbActionSheetBackdrop");
  const toggle = document.getElementById("pbActionSheetToggle");
  _pbActionSheetOpen = false;
  if (sheet) {
    sheet.classList.remove("open");
    sheet.setAttribute("inert", "");
  }
  backdrop?.classList.remove("visible");
  toggle?.setAttribute("aria-expanded", "false");
  if (typeof closeLayer === "function") closeLayer("pb-action-sheet", { returnFocus });
}

// A rotation or Split View resize can move an open filter surface between the
// modal-sheet and tablet-rail layouts. Reconcile its layer state without
// closing a coach's active filters; a phone-only action sheet must close when
// it no longer has a visible surface.
window.addEventListener("bc:layoutchange", () => {
  const drawer = document.getElementById("pbFilterDrawer");
  if (_pbFilterDrawerOpen && drawer) {
    _syncPbFilterDrawerLayer(drawer, true, {
      returnFocus: false,
      // Collections owns the active layer if a resize turned Filters into a sheet.
      deferOpening: document.getElementById("pbCollectionsPanel")?.classList.contains("open"),
    });
  }
  if (_pbActionSheetOpen && !document.body?.classList.contains("shell-phone")) {
    closePbActionSheet();
  }
});

function hideColumnMenu() {
  const wrap = document.querySelector(".column-toggle.tool-menu-wrap.open");
  if (wrap && typeof closeAnchoredMenu === "function") {
    closeAnchoredMenu(wrap);
  } else {
    const menu = document.getElementById("columnMenu");
    if (menu) menu.classList.remove("show");
  }
}

function showKeyboardShortcuts() {
  const modal = document.getElementById("shortcutsModal");
  if (!modal) return;
  modal.classList.add("show");
  modal.removeAttribute("inert");
  modal.setAttribute("aria-hidden", "false");
  openLayer(modal, {
    id: "playbook-shortcuts",
    exclusive: false,
    blocking: true,
    scrollElement: modal.querySelector(".shortcuts-modal"),
    initialFocus: modal.querySelector('[data-action="hideKeyboardShortcuts"]'),
    onEscape: () => hideKeyboardShortcuts(),
  });
}

function hideKeyboardShortcuts() {
  const modal = document.getElementById("shortcutsModal");
  if (!modal) return;
  closeLayer("playbook-shortcuts");
  modal.classList.remove("show");
  modal.setAttribute("aria-hidden", "true");
  modal.setAttribute("inert", "");
}

// ── #110: Bulk Add Filtered Plays to Week Destination ────────────────────
async function bulkAddFilteredToWeek(trigger = document.activeElement) {
  const count = Array.isArray(filteredPlays) ? filteredPlays.length : 0;
  if (!count) { showToast("No plays in current filter to add", { type: "warning" }); return; }
  const selected = filteredPlays.slice();
  const selectedSnapshot = JSON.stringify(selected);
  const session = _pbPlaybookWriteSession();
  const selectionIsCurrent = () =>
    _pbPlaybookWriteSession() === session &&
    selected.every((play) => plays.includes(play)) &&
    JSON.stringify(selected) === selectedSnapshot &&
    filteredPlays.length === selected.length &&
    filteredPlays.every((play, index) => play === selected[index]);
  const destinations = [
    { label: `Practice Script (${count} plays)`, value: "script" },
    { label: `Call Sheet (${count} plays)`, value: "callsheet" },
    { label: "Open Game Plan", value: "gameplan" },
    { label: "Open Wristband", value: "wristband" },
  ];
  const dest = await showListPicker(`Send ${count} filtered plays to:`, destinations, {
    title: "Add All Filtered to Week",
    iconName: "plus",
    returnFocus: trigger,
  });
  if (!dest) return;
  if (!selectionIsCurrent()) {
    showToast("The filtered plays or session changed. Review the playbook before adding them.", { type: "warning", duration: 7000 });
    return;
  }
  if (dest === "script") {
    if (typeof pickTargetPeriodForAdd !== "function") {
      if (typeof showTab === "function") showTab("script");
      showToast("Use Available Plays to add them to the script");
      return;
    }
    const variants = selected.map((play) => getAvailablePersonnelVariantId(plays.indexOf(play)));
    ensureFirstPeriod();
    const scriptSnapshot = JSON.stringify(script);
    const scriptRefs = script.slice();
    const targetIndex = await pickTargetPeriodForAdd(count, trigger);
    if (targetIndex === null) return;
    if (!selectionIsCurrent() || JSON.stringify(script) !== scriptSnapshot ||
        script.length !== scriptRefs.length || script.some((item, index) => item !== scriptRefs[index]) ||
        !script[targetIndex]?.isSeparator) {
      showToast("The playbook, script, or session changed. Review them before adding these plays.", { type: "warning", duration: 7000 });
      return;
    }
    const copies = selected.map((play, index) =>
      createScriptPlayFromPlaybook(play, { personnelVariantId: variants[index] }),
    );
    saveScriptState();
    insertPlaysIntoPeriod(targetIndex, copies);
    maybeAutoCollapseScriptPlayRail();
    renderScriptSoon();
    setScriptToolbarStatus(`Added ${count} plays to ${script[targetIndex]?.label || "selected period"}`, "success", AUTOSAVE_DEBOUNCE_MS);
    showToast(`${count} play${count === 1 ? "" : "s"} added to Script`, {
      type: "success", duration: 3500,
      actionLabel: "→ Script", action: () => typeof showTab === "function" && showTab("script"),
    });
  } else if (dest === "gameplan") {
    if (typeof showTab === "function") showTab("gameplan");
    showToast(`Select boxes in Game Plan to assign these ${count} plays`, { duration: 4000 });
  } else if (dest === "callsheet") {
    await sendFilteredToCallSheet(trigger);
  } else if (dest === "wristband") {
    if (typeof showTab === "function") showTab("wristband");
    showToast(`Use Library search to find and add these ${count} plays`, { duration: 3500 });
  }
}
