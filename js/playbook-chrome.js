const columnVisibility = {
  install: true,
  type: true,
  formation: true,
  tags: true,
  back: true,
  motion: true,
  protection: true,
  play: true,
  basePlay: true,
  tempo: true,
};

const PLAYBOOK_COLUMNS = [
  "install",
  "type",
  "formation",
  "tags",
  "back",
  "motion",
  "protection",
  "play",
  "basePlay",
  "tempo",
];

const PLAYBOOK_HEADER_SELECTORS = {
  install: '#playbookTable thead th[data-arg="install"]',
  type: '#playbookTable thead th[data-arg="type"]',
  formation: '#playbookTable thead th[data-arg="formation"]',
  tags: '#playbookTable thead th[data-arg="tags"]',
  back: '#playbookTable thead th[data-arg="back"]',
  motion: '#playbookTable thead th[data-arg="motion"]',
  protection: '#playbookTable thead th[data-arg="protection"]',
  play: '#playbookTable thead th[data-arg="play"]',
  basePlay: '#playbookTable thead th[data-arg="basePlay"]',
  tempo: '#playbookTable thead th[data-arg="tempo"]',
};

function _toggleColumnCells(column, hidden) {
  const header = document.querySelector(PLAYBOOK_HEADER_SELECTORS[column]);
  if (header) header.classList.toggle("hidden", hidden);
  document.querySelectorAll(`#playbookTable .col-${column}`).forEach((cell) => {
    cell.classList.toggle("hidden", hidden);
  });
}

function toggleColumn(column) {
  if (!PLAYBOOK_COLUMNS.includes(column)) return;
  const next = { ...columnVisibility, [column]: !columnVisibility[column] };
  try {
    if (!storageManager.set(STORAGE_KEYS.COLUMN_VISIBILITY, next)) {
      throw new Error("Column preference write was not confirmed.");
    }
  } catch (error) {
    console.error("Could not save playbook column preferences:", error);
    const checkbox = document.querySelector(`#columnMenu input[data-arg="${column}"]`);
    if (checkbox) checkbox.checked = columnVisibility[column];
    showToast("Could not confirm the column preference was saved. Review your columns and try again.", { type: "error", duration: 7000 });
    return;
  }
  Object.assign(columnVisibility, next);
  applyColumnVisibility();
}

function applyColumnVisibility() {
  PLAYBOOK_COLUMNS.forEach((column) => {
    _toggleColumnCells(column, !columnVisibility[column]);
  });
}

function restoreColumnVisibility() {
  try {
    const savedVis = storageManager.get(STORAGE_KEYS.COLUMN_VISIBILITY, null);
    if (savedVis) {
      Object.assign(columnVisibility, savedVis);
      const menu = document.getElementById("columnMenu");
      if (menu) {
        const checkboxes = menu.querySelectorAll('input[type="checkbox"]');
        checkboxes.forEach((cb, idx) => {
          cb.checked = columnVisibility[PLAYBOOK_COLUMNS[idx]];
        });
      }
    }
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
  PLAYBOOK_COLUMNS.forEach((col) => {
    columnVisibility[col] = true;
  });
  applyColumnVisibility();
  const menu = document.getElementById("columnMenu");
  if (menu) {
    menu.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.checked = true;
    });
  }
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

  if (shouldUseLayer && !isLayerOpen && typeof openLayer === "function") {
    openLayer(drawer, {
      id: layerId,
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
  panel.classList.toggle("pb-filter-open", _pbFilterDrawerOpen);
  drawer.toggleAttribute("inert", !_pbFilterDrawerOpen);
  drawer.setAttribute("aria-hidden", _pbFilterDrawerOpen ? "false" : "true");
  if (backdrop) {
    backdrop.setAttribute("aria-hidden", _pbFilterDrawerOpen ? "false" : "true");
    backdrop.tabIndex = _pbFilterDrawerOpen ? 0 : -1;
  }
  syncPlaybookFilterTrigger(btn);
  _syncPbFilterDrawerLayer(drawer, _pbFilterDrawerOpen, { returnFocus });
  if (_pbFilterDrawerOpen) {
    requestAnimationFrame(() => {
      if (_pbFilterDrawerOpen) drawer.querySelector(".pb-filter-drawer-close")?.focus();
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
    _syncPbFilterDrawerLayer(drawer, true, { returnFocus: false });
  }
  if (_pbActionSheetOpen && !document.body?.classList.contains("shell-phone")) {
    closePbActionSheet();
  }
});

function hideColumnMenu() {
  const wrap = document.querySelector(".column-toggle.tool-menu-wrap");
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

let previewTimeout = null;

function showPlayPreview(event, index) {
  if (previewTimeout) {
    clearTimeout(previewTimeout);
  }

  previewTimeout = setTimeout(() => {
    const play = filteredPlays[index];
    if (!play) return;

    const tooltip = document.getElementById("playPreviewTooltip");
    if (!tooltip) return;

    tooltip.innerHTML = `
      <div class="preview-title">${escapeHtml(play.play)}</div>
      <div class="preview-row"><span class="preview-label">Formation:</span> ${escapeHtml(play.formation || "-")}</div>
      <div class="preview-row"><span class="preview-label">Type:</span> ${escapeHtml(play.type || "-")}</div>
      <div class="preview-row"><span class="preview-label">Protection:</span> ${escapeHtml(play.protection || "-")}</div>
      <div class="preview-row"><span class="preview-label">Motion:</span> ${escapeHtml(play.motion || "-")}</div>
      <div class="preview-row"><span class="preview-label">Shift:</span> ${escapeHtml(play.shift || "-")}</div>
      <div class="preview-row"><span class="preview-label">Back:</span> ${escapeHtml(play.back || "-")}</div>
      <div class="preview-row"><span class="preview-label">Base Play:</span> ${escapeHtml(play.basePlay || "-")}</div>
      <div class="preview-row"><span class="preview-label">Tempo:</span> ${escapeHtml(play.tempo || "-")}</div>
      ${play.formTag1 || play.formTag2 ? `<div class="preview-row"><span class="preview-label">Form Tags:</span> ${escapeHtml([play.formTag1, play.formTag2].filter(Boolean).join(", "))}</div>` : ""}
      ${play.playTag1 || play.playTag2 ? `<div class="preview-row"><span class="preview-label">Play Tags:</span> ${escapeHtml([play.playTag1, play.playTag2].filter(Boolean).join(", "))}</div>` : ""}
      ${typeof getPlayInstallTooltip === "function" ? getPlayInstallTooltip(play) : ""}
    `;

    let left = event.clientX + 15;
    let top = event.clientY + 10;

    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
    tooltip.classList.add("show");

    const tooltipRect = tooltip.getBoundingClientRect();
    if (tooltipRect.right > window.innerWidth - 10) {
      left = event.clientX - tooltipRect.width - 15;
      tooltip.style.left = `${left}px`;
    }
    if (tooltipRect.bottom > window.innerHeight - 10) {
      top = window.innerHeight - tooltipRect.height - 10;
      tooltip.style.top = `${top}px`;
    }
  }, 200);
}

function hidePlayPreview() {
  if (previewTimeout) {
    clearTimeout(previewTimeout);
    previewTimeout = null;
  }
  const tooltip = document.getElementById("playPreviewTooltip");
  if (tooltip) tooltip.classList.remove("show");
}


// ── #110: Bulk Add Filtered Plays to Week Destination ────────────────────
async function bulkAddFilteredToWeek() {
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
    { label: `📋 Practice Script (${count} plays)`, value: "script" },
    { label: `🎯 Game Plan (${count} plays)`, value: "gameplan" },
    { label: `📄 Call Sheet (${count} plays)`, value: "callsheet" },
    { label: `🏈 Wristband (${count} plays)`, value: "wristband" },
  ];
  const dest = await showListPicker(`Send ${count} filtered plays to:`, destinations, {
    title: "Add All Filtered to Week",
    icon: "⊕",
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
    const targetIndex = await pickTargetPeriodForAdd(count);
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
    if (typeof showTab === "function") showTab("callsheet");
    showToast(`Use the call sheet picker to place these ${count} plays`, { duration: 3500 });
  } else if (dest === "wristband") {
    if (typeof showTab === "function") showTab("wristband");
    showToast(`Use Library search to find and add these ${count} plays`, { duration: 3500 });
  }
}
