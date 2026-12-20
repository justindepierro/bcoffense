// Cached scouting options — invalidated when opponent or tendencies data changes
let _cachedScoutOpts = null;
let _cachedScoutOppName = null;

function getScriptRepCount(play) {
  const reps = Number(play?.reps);
  return Number.isFinite(reps) && reps > 0 ? reps : 1;
}

function invalidateScoutCache() {
  _cachedScoutOpts = null;
  _cachedScoutOppName = null;
}

function announceScriptA11y(message) {
  const announcer = document.getElementById("liveAnnouncer");
  if (!announcer || !message) return;

  announcer.textContent = "";
  requestAnimationFrame(() => {
    announcer.textContent = message;
  });
}

function getScriptControlsMode() {
  // The default favors the concise coach-facing grid. Expanded mode keeps every
  // field and tool available when a coach needs to work a script in depth.
  return normalizeScriptControlsMode(
    storageManager.get(STORAGE_KEYS.SCRIPT_CONTROLS_MODE, "basic"),
  );
}

function normalizeScriptControlsMode(mode) {
  return ["basic", "run", "advanced", "field"].includes(mode) ? mode : "basic";
}

function setScriptControlsMode(mode) {
  const normalized = normalizeScriptControlsMode(mode);
  storageManager.set(STORAGE_KEYS.SCRIPT_CONTROLS_MODE, normalized);
  applyScriptControlsMode(normalized);
}

function applyScriptControlsMode(mode = getScriptControlsMode()) {
  const normalized = normalizeScriptControlsMode(mode);
  const scriptPanel = document.getElementById("script");
  if (!scriptPanel) return;

  const modeSelect = document.getElementById("scriptControlsMode");
  const isFieldView = normalized === "field";
  const moveFocus = isFieldView && modeSelect === document.activeElement;
  scriptPanel.dataset.controlsMode = normalized;

  if (modeSelect && modeSelect.value !== normalized) {
    modeSelect.value = normalized;
  }

  const activeSurface = isFieldView ? "field" : "build";
  for (const button of scriptPanel.querySelectorAll(".script-surface-btn")) {
    const isActive = button.dataset.surface === activeSurface;
    button.setAttribute("aria-pressed", String(isActive));
    // The workbench select is hidden in Field View. Keep focus on a view control.
    if (isActive && moveFocus) focusLayerElement(button);
  }
}

function initScriptControlsMode() {
  const modeSelect = document.getElementById("scriptControlsMode");
  if (modeSelect && modeSelect.dataset.bound !== "true") {
    modeSelect.addEventListener("change", (event) => {
      setScriptControlsMode(event.target.value);
    });
    modeSelect.dataset.bound = "true";
  }
  applyScriptControlsMode();
  applyScriptPlayRailState();
  closeScriptToolsDrawer();
  initScriptWheelScrollBridge();
}

function isScriptWheelBridgeActive() {
  const body = document.body;
  return Boolean(
    body &&
    body.dataset.activeTab === "script" &&
    !body.classList.contains("is-mobile-screen") &&
    !body.classList.contains("app-layer-locked"),
  );
}

function isScriptWheelBridgeInteractiveTarget(target) {
  return Boolean(
    target.closest(
      "input, textarea, select, option, button, [contenteditable='true'], " +
      ".script-tools-drawer, .script-display-panel, .tool-menu, " +
      ".custom-modal, .modal-content, .cell-popup, [data-layer-open='true']",
    ),
  );
}

function getScriptWheelScrollableAncestor(target, boundary) {
  let el = target;
  while (el && el !== boundary) {
    if (el.nodeType === Node.ELEMENT_NODE) {
      const style = window.getComputedStyle(el);
      const canScroll = /auto|scroll/.test(style.overflowY) &&
        el.scrollHeight > el.clientHeight + 1;
      if (canScroll) return el;
    }
    el = el.parentElement;
  }
  return null;
}

function handleScriptWheelScrollBridge(event) {
  if (!isScriptWheelBridgeActive()) return;
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

  const scriptList = document.querySelector("#script .script-list");
  const scriptContainer = document.getElementById("scriptPlays");
  if (!scriptList || !scriptContainer || !scriptList.contains(event.target)) return;
  if (scriptContainer.contains(event.target)) return;
  if (isScriptWheelBridgeInteractiveTarget(event.target)) return;
  if (getScriptWheelScrollableAncestor(event.target, scriptList)) return;

  const multiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE
    ? 16
    : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
      ? scriptContainer.clientHeight
      : 1;
  const deltaY = event.deltaY * multiplier;
  if (!deltaY) return;

  const before = scriptContainer.scrollTop;
  scriptContainer.scrollTop += deltaY;
  if (scriptContainer.scrollTop !== before) {
    event.preventDefault();
  }
}

function initScriptWheelScrollBridge() {
  const scriptList = document.querySelector("#script .script-list");
  if (!scriptList || scriptList.dataset.wheelBridgeBound === "true") return;
  scriptList.addEventListener("wheel", handleScriptWheelScrollBridge, { passive: false });
  scriptList.dataset.wheelBridgeBound = "true";
}

function applyScriptPlayRailState() {
  const scriptPanel = document.getElementById("script");
  const rail = document.getElementById("scriptPlayRail");
  const trigger = document.getElementById("scriptPlayRailToggle");
  if (!scriptPanel) return;

  scriptPanel.classList.toggle("script-rail-collapsed", scriptPlayRailCollapsed);
  if (rail) {
    // Don't set rail.hidden — CSS transform handles slide-in/out animation.
    // inert keeps keyboard focus inside the drawer when open.
    rail.toggleAttribute("inert", scriptPlayRailCollapsed);
  }
  // Backdrop: inert when rail is closed (hidden by CSS), no aria-hidden so
  // focus on the element itself doesn't trigger the "aria-hidden + focus" warning.
  const backdrop = document.getElementById("scriptRailBackdrop");
  if (backdrop) {
    backdrop.toggleAttribute("inert", scriptPlayRailCollapsed);
  }
  trigger?.classList.toggle("is-active", !scriptPlayRailCollapsed);
  trigger?.setAttribute("aria-pressed", scriptPlayRailCollapsed ? "false" : "true");
  _syncScriptSidebarTabUi();
}

function applyScriptLibraryPinState() {
  const pinToggle = document.getElementById("scriptLibraryPinToggle");
  if (!pinToggle) return;

  pinToggle.classList.toggle("is-active", scriptLibraryPinned);
  pinToggle.setAttribute("aria-pressed", scriptLibraryPinned ? "true" : "false");
  pinToggle.title = scriptLibraryPinned
    ? "Library is pinned open while you add plays"
    : "Keep the library open while you add plays";
}

function toggleScriptLibraryPin() {
  scriptLibraryPinned = !scriptLibraryPinned;
  applyScriptLibraryPinState();
  saveScriptDisplayOptions();
}

function maybeAutoCollapseScriptPlayRail() {
  // Keep touch workflows unchanged. On desktop, a single add should return a
  // coach to the script unless they intentionally pin the library for batching.
  if (
    scriptLibraryPinned ||
    scriptPlayRailCollapsed ||
    document.body?.classList.contains("is-mobile-screen") ||
    document.body?.dataset.activeTab !== "script"
  ) {
    return;
  }

  scriptPlayRailCollapsed = true;
  applyScriptPlayRailState();
  saveScriptDisplayOptions();
}

function toggleScriptPlayRail() {
  const openingLibrary = scriptPlayRailCollapsed;
  scriptPlayRailCollapsed = !scriptPlayRailCollapsed;
  if (openingLibrary && !document.body.classList.contains("is-mobile-screen")) {
    // Reopen the desktop library at the results while keeping active filters.
    filtersCollapsed = true;
    applyScriptFiltersCollapsedState();
  }
  applyScriptPlayRailState();
  saveScriptDisplayOptions();
}

// The Script sidebar is library-only. Selecting Library toggles its compact
// rail; deeper workspace controls live behind the shared Actions hub.
function setScriptSidebarTab(tab) {
  const rail = document.getElementById("scriptPlayRail");
  if (!rail || String(tab) !== "library") return;
  if (scriptPlayRailCollapsed) rail.dataset.sidebarTab = "library";
  toggleScriptPlayRail();
}

function _syncScriptSidebarTabUi() {
  const open = !scriptPlayRailCollapsed;
  const libPill = document.getElementById("scriptPlayRailToggle");
  libPill?.classList.toggle("is-active", open);
  libPill?.setAttribute("aria-pressed", open ? "true" : "false");
}

function setScriptToolsDrawerOpen(isOpen, { returnFocus = true } = {}) {
  const drawer = document.getElementById("scriptToolsDrawer");
  const backdrop = document.getElementById("scriptToolsBackdrop");
  if (!drawer) return;

  const open = Boolean(isOpen);
  scriptToolsDrawerOpen = open;
  drawer?.classList.toggle("open", open);
  drawer?.toggleAttribute("inert", !open);
  drawer?.setAttribute("aria-hidden", open ? "false" : "true");
  if (backdrop) backdrop.hidden = !open;

  if (open) {
    const teaching = drawer.querySelector('[data-action="openScriptTeachingReview"]');
    if (teaching) teaching.hidden = !canAccessTab("installation");
    const previousFocus = document.activeElement;
    const closeButton = drawer.querySelector(".script-tools-drawer-close");
    openLayer(drawer, {
      id: "scriptToolsWorkspaceModal",
      blocking: true,
      scrollElement: drawer.querySelector(".script-tools-drawer-body"),
      initialFocus: closeButton,
      onEscape: closeScriptToolsDrawer,
    });
    requestAnimationFrame(() => {
      if (getActiveLayerState()?.element !== drawer ||
          (document.activeElement !== previousFocus && document.activeElement !== drawer)) return;
      if (!focusInitialLayerTarget(drawer, closeButton)) {
        console.warn("Could not focus Script Workspace Tools.");
      }
    });
  } else {
    const menu = drawer.querySelector(".more-tools-wrap.open");
    if (menu) closeAnchoredMenu(menu, { returnFocus: false });
    closeLayer("scriptToolsWorkspaceModal", { returnFocus });
  }
}

function openScriptToolsDrawer() {
  setScriptToolsDrawerOpen(true);
}

function closeScriptToolsDrawer(options) {
  if (options?.key === "Escape") {
    const menu = document.querySelector("#scriptToolsDrawer .more-tools-wrap.open");
    if (menu) {
      closeAnchoredMenu(menu);
      return;
    }
  }
  setScriptToolsDrawerOpen(false, options);
}

function initScriptToolsDrawerSections() {
  const drawer = document.getElementById("scriptToolsDrawer");
  if (!drawer || drawer.dataset.sectionDisclosureReady === "true") return;
  drawer.dataset.sectionDisclosureReady = "true";
  drawer.querySelectorAll(".script-drawer-section").forEach((section) => {
    section.addEventListener("toggle", () => {
      if (!section.open) return;
      drawer.querySelectorAll(".script-drawer-section[open]").forEach((other) => {
        if (other !== section) other.open = false;
      });
    });
  });
}

// Script rows are rebuilt on edits, so keep disclosure handling on the list.
function initScriptPeriodActionMenus() {
  const playsEl = document.getElementById("scriptPlays");
  if (!playsEl || playsEl.dataset.periodActionMenusReady === "true") return;
  playsEl.dataset.periodActionMenusReady = "true";
  const selector = ".period-actions-menu[open], .period-header-more[open]";
  function revealCommands(menu) {
    if (!menu?.open || !menu.closest(".panel.active")) return;
    revealFilterControls(
      menu.querySelector("summary"),
      menu.querySelector(".period-actions-menu-panel, .period-header-more-panel"),
      Infinity,
    );
  }
  function activeMenu() {
    const menu = playsEl.querySelector(selector);
    if (!menu || !playsEl.closest(".panel.active") || getActiveLayerState()) return null;
    if (document.activeElement !== document.body && !menu.contains(document.activeElement)) return null;
    return menu;
  }

  playsEl.addEventListener("toggle", (event) => {
    const menu = event.target;
    if (!(menu instanceof HTMLDetailsElement) || !menu.matches(selector)) return;
    playsEl.querySelectorAll(selector).forEach((other) => {
      if (other !== menu) other.open = false;
    });
    revealCommands(menu);
  }, true);
  // Width changes rewrap the command grid. Ignore keyboard and URL bar
  // height changes so typing elsewhere never pulls an old period into view.
  let previousWidth = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth === previousWidth) return;
    previousWidth = window.innerWidth;
    const menu = activeMenu();
    if (menu) requestAnimationFrame(() => revealCommands(menu));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const menu = activeMenu();
    if (!menu || document.querySelector(".cs-context-menu")) return;
    event.preventDefault();
    menu.open = false;
    const summary = menu.querySelector("summary");
    focusLayerElement(summary);
    scrollElementWithinPanel(summary, { behavior: "auto" });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  _syncScriptSidebarTabUi();
  applyScriptLibraryPinState();
  initScriptToolsDrawerSections();
  initScriptPeriodActionMenus();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && scriptToolsDrawerOpen) {
    closeScriptToolsDrawer();
  }
});

function buildSharedPreferredDatalistMarkup(prefix, values, sharedOptionsHtml) {
  const idsByValue = new Map();
  let html = "";
  let nextIndex = 0;

  values.forEach((value) => {
    const normalizedValue = (value || "").trim();
    if (!normalizedValue || idsByValue.has(normalizedValue)) return;

    const listId = `dl-${prefix}-pref-${nextIndex++}`;
    idsByValue.set(normalizedValue, listId);
    html += `<datalist id="${listId}"><option value="${escapeHtml(normalizedValue)}">★ ${escapeHtml(normalizedValue)}</option>${sharedOptionsHtml}</datalist>`;
  });

  return { idsByValue, html };
}

function getScriptScoutingDatalistOptions() {
  let front = "";
  let cov = "";
  let blitz = "";
  let stunt = "";

  const activeOpponent =
    typeof getActiveOpponent === "function" ? getActiveOpponent() : null;
  const activeOpponentName = activeOpponent ? activeOpponent.name : null;

  if (activeOpponent && activeOpponent.plays && activeOpponent.plays.length > 0) {
    if (_cachedScoutOpts && _cachedScoutOppName === activeOpponentName) {
      front = _cachedScoutOpts.front;
      cov = _cachedScoutOpts.cov;
      blitz = _cachedScoutOpts.blitz;
      stunt = _cachedScoutOpts.stunt;
    } else {
      const scoutResult = queryTendencies(activeOpponent, {});
      const mapOpts = (values) => values
        ? values
          .map(
            (entry) => `<option value="${entry.term}">🎯 ${entry.term} (${entry.pct}%)</option>`,
          )
          .join("")
        : "";

      front = mapOpts(scoutResult.topFront);
      cov = mapOpts(scoutResult.topCoverage);
      blitz = mapOpts(scoutResult.topBlitz);
      stunt = mapOpts(scoutResult.topStunt);

      _cachedScoutOpts = { front, cov, blitz, stunt };
      _cachedScoutOppName = activeOpponentName;
    }
  } else {
    _cachedScoutOpts = null;
    _cachedScoutOppName = null;
  }

  return { front, cov, blitz, stunt };
}

function buildScriptDefenseDatalistState(scriptItems) {
  const scoutOptions = getScriptScoutingDatalistOptions();
  const scriptPlays = scriptItems.filter((play) => !play.isSeparator);

  const preferredFrontLists = buildSharedPreferredDatalistMarkup(
    "front",
    scriptPlays.map((play) => play.practiceFront),
    scoutOptions.front,
  );
  const preferredCoverageLists = buildSharedPreferredDatalistMarkup(
    "cov",
    scriptPlays.map((play) => play.practiceCoverage),
    scoutOptions.cov,
  );
  const preferredStuntLists = buildSharedPreferredDatalistMarkup(
    "stunt",
    scriptPlays.map((play) => play.practiceStunt),
    scoutOptions.stunt,
  );
  const preferredBlitzLists = buildSharedPreferredDatalistMarkup(
    "blitz",
    scriptPlays.map((play) => play.practiceBlitz),
    scoutOptions.blitz,
  );

  const html = `
      <datalist id="dl-front-shared">${scoutOptions.front}</datalist>
      <datalist id="dl-cov-shared">${scoutOptions.cov}</datalist>
      <datalist id="dl-stunt-shared">${scoutOptions.stunt}</datalist>
      <datalist id="dl-blitz-shared">${scoutOptions.blitz}</datalist>
    ` +
    preferredFrontLists.html +
    preferredCoverageLists.html +
    preferredStuntLists.html +
    preferredBlitzLists.html;

  return {
    html,
    preferredFrontIdsByValue: preferredFrontLists.idsByValue,
    preferredCoverageIdsByValue: preferredCoverageLists.idsByValue,
    preferredStuntIdsByValue: preferredStuntLists.idsByValue,
    preferredBlitzIdsByValue: preferredBlitzLists.idsByValue,
  };
}

function applyScriptFiltersCollapsedState() {
  const container = document.getElementById("scriptFiltersContainer");
  const btn = document.getElementById("toggleFiltersBtn");
  const label = document.getElementById("scriptFiltersLabel");
  if (!container || !btn || !label) return;

  if (filtersCollapsed) {
    container.classList.add("collapsed");
    label.textContent = "Filters";
    btn.setAttribute("aria-expanded", "false");
  } else {
    container.classList.remove("collapsed");
    label.textContent = "Hide Filters";
    btn.setAttribute("aria-expanded", "true");
  }
}

function toggleFiltersCollapse() {
  filtersCollapsed = !filtersCollapsed;
  applyScriptFiltersCollapsedState();
  if (!filtersCollapsed) revealFilterControls(
    document.getElementById("toggleFiltersBtn"), document.getElementById("scriptFiltersContainer"),
  );
  saveScriptDisplayOptions();
}

function toggleFilterSection(titleEl) {
  const section = titleEl?.parentElement;
  if (!section) return;

  section.classList.toggle("expanded");
  if (section.classList.contains("expanded")) {
    titleEl.textContent = titleEl.textContent.replace("▶", "▼");
    titleEl.setAttribute("aria-expanded", "true");
    revealFilterControls(titleEl, section.querySelector(".filter-content"));
  } else {
    titleEl.textContent = titleEl.textContent.replace("▼", "▶");
    titleEl.setAttribute("aria-expanded", "false");
  }
}

function highlightPlaysNotOnWristband() {
  const wbSelect = document.getElementById("scriptWristbandSelect");
  if (!wbSelect || !wbSelect.value) {
    showToast("⚠️ Please select a wristband first", { type: "warning" });
    return;
  }

  const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  const wbId = parseInt(wbSelect.value, 10);
  if (isNaN(wbId)) return;

  const wristband = saved.find((item) => item.id === wbId);
  if (!wristband) return;

  const wristbandPlays = new Set();
  if (wristband.cards) {
    wristband.cards.forEach((card) => {
      card.data.forEach((play) => {
        if (play && play.play) {
          wristbandPlays.add(`${play.formation}|${play.play}`);
        }
      });
    });
  }

  let notOnWristbandCount = 0;
  script.forEach((item) => {
    if (item.isSeparator) return;
    const key = `${item.formation}|${item.play}`;
    if (!wristbandPlays.has(key)) notOnWristbandCount++;
  });

  if (notOnWristbandCount === 0) {
    showToast("✅ All plays in the script are on the wristband!", {
      type: "success",
    });
    return;
  }

  showToast(`⚠️ ${notOnWristbandCount} play(s) are NOT on the wristband`);
}

let scriptToolbarStatusTimer = null;

function setScriptToolbarStatus(message, tone = "info", duration = 2000) {
  clearTimeout(scriptToolbarStatusTimer);
  const statusEl = document.getElementById("scriptSortStatus");
  if (!statusEl) return;

  statusEl.textContent = message;
  statusEl.className = `script-sort-status is-${tone}`;
  if (duration > 0) {
    scriptToolbarStatusTimer = setTimeout(() => {
      statusEl.textContent = "";
      statusEl.className = "script-sort-status";
    }, duration);
  }
}

function wireScriptOverlayDismiss(overlay) {
  if (!overlay) return;

  const dismiss = () => {
    // Script overlays predate the shared layer lifecycle. Always release a
    // registered layer before removing its DOM so a backdrop dismissal or
    // Escape key can never leave the document scroll-locked.
    if (typeof closeLayer === "function") {
      closeLayer(overlay.dataset.layerId || overlay.id);
    }
    overlay.remove();
  };

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) dismiss();
  });
  overlay.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    dismiss();
  });
}

function getPeriodCallDisplayOptions(separator, baseOptions = {}) {
  if (!separator?.hideProtection) return baseOptions;
  return { ...baseOptions, hideProtection: true };
}

const SCRIPT_PERSONNEL_VISUAL_OPTIONS = [
  "Red", "Blue", "Green", "Yellow", "Orange", "Purple", "Brown", "White", "Black", "Navy",
];

const SCRIPT_CALL_TEXT_COLORS = [
  { name: "Navy", value: "#18345f" },
  { name: "Blue", value: "#2563eb" },
  { name: "Green", value: "#15803d" },
  { name: "Orange", value: "#c2410c" },
  { name: "Red", value: "#b91c1c" },
  { name: "Purple", value: "#6d28d9" },
  { name: "Gray", value: "#475569" },
  { name: "Black", value: "#111827" },
];

function normalizeScriptPersonnelOverride(value) {
  const candidate = String(value || "").trim();
  return SCRIPT_PERSONNEL_VISUAL_OPTIONS.find(
    (option) => option.toLowerCase() === candidate.toLowerCase(),
  ) || "";
}

// Interpret live coaching fields separately from the saved practice row.
// A removed variant cannot silently turn into the base call.
function resolveScriptPracticeCall(row) {
  const source = resolveWorkflowPlay(row);
  if (!source) return null;
  const variant = row.scriptPersonnelVariantId || row.personnelVariantId || "base";
  if (variant !== "base") {
    const play = getEffectivePlayVariant(source, variant);
    return play?.personnelVariantId === variant ? { source, variant, play } : null;
  }
  const personnel = normalizeScriptPersonnelOverride(row.scriptPersonnelOverride);
  return { source, variant, play: personnel ? { ...source, personnel } : source };
}

function getScriptPlanningCall(row) {
  if (!canAccessTab("playbook") || getCurrentAuthUser()?.role === "player") return null;
  return resolveScriptPracticeCall(row);
}

function getScriptPlanningPlay(row) {
  return getScriptPlanningCall(row)?.play || row;
}

// Keep the practice wording, assignment and media links. Read classifications
// from the same approved version as Smart Script, including cleared fields.
// Never store this presentation copy back into a practice or template.
function getScriptOutputPlay(row, call = getScriptPlanningCall(row)) {
  const output = { ...row, reps: getScriptRepCount(row) };
  if (!call) return output;
  const { source, variant, play } = call;
  for (const field of [
    "type", ...Object.keys(PLAY_PREFERENCES), "practiceFront", "practiceCoverage", "practiceStunt", "practiceBlitz",
    "constraint1", "constraint2", "constraint3", "hitChart1", "hitChart2", "hitChart3", "deadVs",
    "keyPlayer1", "keyPlayer2", "keyPlayer3", "keyPlayerName1", "keyPlayerName2", "keyPlayerName3",
  ]) output[field] = play[field] ?? "";
  output.personnel = source.personnel;
  output.personnelVariants = source.personnelVariants;
  output.scriptPersonnelVariantId = variant;
  return output;
}

// A period copy needs a fresh row ID, but an older row can use its ID as
// the only Playbook reference. Resolve it before changing the local ID.
function cloneScriptPeriodPlay(row, id) {
  const copy = safeDeepClone(row);
  const source = getScriptPlanningCall(row)?.source;
  const sourceId = source && getStablePlaySourceId(source);
  if (sourceId && !copy.playbookId) copy.playbookId = sourceId;
  // Do not promote an unmatched practice-only ID into a Playbook link.
  // Keep it on the template so preview cannot fall back to a same-name call.
  if (id != null || sourceId || copy.playbookId) copy.id = id;
  return copy;
}

function scriptPlanningState() {
  return JSON.stringify([_pbPlaybookWriteSession(), blockedArtifactReviewAuthGeneration,
    activeScriptSaveId, scriptEditorRevision, script, script.map((row) =>
      row.isSeparator ? null : getScriptPlanningPlay(row))]);
}

function getScriptPersonnelVariantId(play) {
  const requested = String(play?.scriptPersonnelVariantId || play?.personnelVariantId || "").trim();
  if (!requested || typeof getPlayPersonnelVariant !== "function") return "base";
  return getPlayPersonnelVariant(play, requested) ? requested : "base";
}

function getScriptPersonnelDisplay(play) {
  const variantId = getScriptPersonnelVariantId(play);
  if (variantId !== "base" && typeof getPlayPersonnelVariant === "function") {
    const variant = getPlayPersonnelVariant(play, variantId);
    if (variant?.personnel) return variant.personnel;
  }
  return normalizeScriptPersonnelOverride(play?.scriptPersonnelOverride) ||
    String(play?.personnel || "").trim();
}

function getScriptDisplayPlay(play) {
  if (!play) return play;

  const variantId = getScriptPersonnelVariantId(play);
  const baseDisplayPlay = variantId !== "base" && typeof getEffectivePlayVariant === "function"
    ? getEffectivePlayVariant(play, variantId)
    : play;

  const customFormationTags = getSharedCustomTagEntries(play.scriptFormationTags)
    .map((entry) => `(${formatSharedCustomTagEntryText(entry)})`)
    .filter(Boolean);
  const customBackTags = getSharedCustomTagEntries(play.scriptBackTags)
    .map((entry) => `(${formatSharedCustomTagEntryText(entry)})`)
    .filter(Boolean);

  const visualPersonnel = getScriptPersonnelDisplay(play);
  const personnelChanged = visualPersonnel !== String(baseDisplayPlay.personnel || "").trim();
  if (!customFormationTags.length && !customBackTags.length && !personnelChanged && baseDisplayPlay === play) return play;

  const displayPlay = { ...baseDisplayPlay };

  if (personnelChanged) displayPlay.personnel = visualPersonnel;

  if (customFormationTags.length) {
    const formationTagText = customFormationTags.join(" ");
    if (displayPlay.formTag2 && String(displayPlay.formTag2).trim()) {
      displayPlay.formTag2 = `${displayPlay.formTag2} ${formationTagText}`;
    } else if (displayPlay.formTag1 && String(displayPlay.formTag1).trim()) {
      displayPlay.formTag2 = formationTagText;
    } else {
      displayPlay.formTag1 = formationTagText;
    }
  }

  if (customBackTags.length) {
    const backTagText = customBackTags.join(" ");
    displayPlay.back = displayPlay.back
      ? `${displayPlay.back} ${backTagText}`
      : backTagText;
  }

  return displayPlay;
}

/*
 * A Script play is a linked snapshot of its Playbook source: the source owns
 * the football call and teaching data, while the Script owns the practice
 * plan.  Refreshing a source must therefore replace the source fields without
 * wiping reps, defensive looks, player assignments, or script-only wording.
 */
const SCRIPT_PLAYBOOK_REFRESH_LOCAL_FIELDS = new Set([
  "id",
  "reps",
  "notes",
  "hash",
  "defFront",
  "defCoverage",
  "defStunt",
  "defBlitz",
  "playerAssignments",
  "playerSubPackageId",
  "subPackageId",
  "scriptBackTags",
  "scriptFormationTags",
  "scriptHidePersonnel",
  "scriptPersonnelVariantId",
  "scriptPersonnelOverride",
  "scriptPreShift",
  "wristbandLinkId",
  "scriptCallPrefix",
  "scriptCallPrefixColor",
  "scriptCallOverride",
  "scriptCallSuffix",
  "scriptCallSuffixColor",
  "_gpSource",
  "_scriptSource",
]);

function getScriptPlaybookRefreshOverrides(scriptPlay) {
  const overrides = {};
  Object.keys(scriptPlay || {}).forEach((key) => {
    if (
      SCRIPT_PLAYBOOK_REFRESH_LOCAL_FIELDS.has(key) ||
      key.startsWith("script") ||
      (key.startsWith("_") && key !== "_lastEditedBy" && key !== "_createdBy")
    ) {
      overrides[key] = scriptPlay[key];
    }
  });
  return overrides;
}

function refreshLinkedScriptPlaysFromPlaybook(sourcePlay) {
  if (!sourcePlay || !Array.isArray(script)) return 0;
  const sourceId = typeof getStablePlaySourceId === "function"
    ? getStablePlaySourceId(sourcePlay)
    : String(sourcePlay.id || "").trim();
  if (!sourceId) return 0;

  const changes = [];
  for (const current of script) {
    if (!current || current.isSeparator || current === sourcePlay) continue;
    // Match only a unique, explicit link in this season. A withdrawn version
    // stays on the practice for review, including its saved teaching data.
    if (getStablePlaySourceId(current) !== sourceId || resolveWorkflowPlay(current) !== sourcePlay) continue;
    const variant = current.scriptPersonnelVariantId || current.personnelVariantId || "base";
    if (variant !== "base" && !getPlayPersonnelVariant(sourcePlay, variant)) continue;
    const overrides = getScriptPlaybookRefreshOverrides(current);
    if (variant !== "base") overrides.scriptPersonnelVariantId = variant;
    const refreshed = typeof copyPlayWithSourceIdentity === "function"
      ? copyPlayWithSourceIdentity(sourcePlay, overrides)
      : {
        ...sourcePlay,
        ...overrides,
        playbookId: sourceId,
        mediaId: typeof getPlayMediaId === "function"
          ? getPlayMediaId(sourcePlay)
          : String(sourcePlay?.mediaId || "").trim(),
      };
    if (JSON.stringify(current) !== JSON.stringify(refreshed)) changes.push({ current, refreshed });
  }
  if (!changes.length) return 0;
  if (typeof saveScriptState === "function") saveScriptState();
  for (const { current, refreshed } of changes) {
    Object.keys(current).forEach((key) => delete current[key]);
    Object.assign(current, refreshed);
  }

  if (typeof renderScriptSoon === "function") renderScriptSoon();
  else if (typeof renderScript === "function") renderScript();
  if (typeof refreshScriptTimeline === "function") refreshScriptTimeline();
  return changes.length;
}

function renderScriptPersonnelOverrideButton(play, index, playLabel, options = {}) {
  // Print-style rows are still an editable coach surface. The real packet
  // renderer has its own controls, so do not hide this script-only editor
  // merely because the worksheet is using the denser visual treatment.
  if (!play || play.isSeparator) return "";
  const sourcePersonnel = String(play.personnel || "").trim();
  const displayPersonnel = getScriptPersonnelDisplay(play);

  const selectedVariant = getScriptPersonnelVariantId(play);
  const isOverridden = selectedVariant !== "base" || Boolean(normalizeScriptPersonnelOverride(play.scriptPersonnelOverride));
  const title = isOverridden
    ? `Visual script personnel: ${displayPersonnel}. Playbook remains ${sourcePersonnel || "unchanged"}.`
    : `Personnel: ${displayPersonnel || sourcePersonnel}. Choose a visual script-only override.`;
  const compact = options.compact === true;
  const className = `script-personnel-override-btn${compact ? " script-personnel-override-btn--quick" : ""}${isOverridden ? " is-overridden" : ""}`;
  const label = compact
    ? `Change script-only personnel color for ${playLabel}; currently ${displayPersonnel || sourcePersonnel || "unset"}`
    : `Change script-only personnel color for ${playLabel}`;
  const content = compact
    ? `<span aria-hidden="true">${getPersonnelEmoji(displayPersonnel) || "●"}</span><span class="script-personnel-override-chevron" aria-hidden="true">⌄</span>`
    : `<span aria-hidden="true">${getPersonnelEmoji(displayPersonnel) || "●"}</span><span>${escapeHtml(displayPersonnel || "Color")} · Change</span>`;
  return `<button type="button" class="${className}" data-action="openScriptPersonnelOverrideModal" data-idx="${index}" title="${escapeHtml(title)}" aria-label="${escapeHtml(label)}">${content}</button>`;
}

function closeScriptPersonnelOverrideModal() {
  const overlay = document.getElementById("scriptPersonnelOverrideModalOverlay");
  if (typeof closeLayer === "function") closeLayer("scriptPersonnelOverrideModalOverlay");
  overlay?.remove();
}

function updateScriptPersonnelOverrideControl(index) {
  const play = script[index];
  const row = document.querySelector(`.script-item[data-idx="${index}"]`);
  const buttons = row?.querySelectorAll(".script-personnel-override-btn");
  if (!play || !buttons?.length) return;
  const sourcePersonnel = String(play.personnel || "").trim();
  const displayPersonnel = getScriptPersonnelDisplay(play);
  const selectedVariant = getScriptPersonnelVariantId(play);
  const isOverridden = selectedVariant !== "base" || Boolean(normalizeScriptPersonnelOverride(play.scriptPersonnelOverride));
  const title = isOverridden
    ? `Visual script personnel: ${displayPersonnel}. Playbook remains ${sourcePersonnel || "unchanged"}.`
    : `Personnel: ${displayPersonnel || sourcePersonnel}. Choose a visual script-only override.`;
  buttons.forEach((button) => {
    button.classList.toggle("is-overridden", isOverridden);
    button.title = title;
    if (button.classList.contains("script-personnel-override-btn--quick")) {
      button.setAttribute(
        "aria-label",
        `Change script-only personnel color for ${getScriptPlaySummaryText(play)}; currently ${displayPersonnel || sourcePersonnel || "unset"}`,
      );
      button.innerHTML = `<span aria-hidden="true">${getPersonnelEmoji(displayPersonnel) || "●"}</span><span class="script-personnel-override-chevron" aria-hidden="true">⌄</span>`;
      return;
    }
    button.innerHTML = `<span aria-hidden="true">${getPersonnelEmoji(displayPersonnel) || "●"}</span><span>${escapeHtml(displayPersonnel || "Color")} · Change</span>`;
  });
}

function setScriptPersonnelOverride(index, value) {
  const play = script[index];
  if (!play || play.isSeparator) return;
  const next = normalizeScriptPersonnelOverride(value);
  const current = normalizeScriptPersonnelOverride(play.scriptPersonnelOverride);
  if (next === current) {
    closeScriptPersonnelOverrideModal();
    return;
  }

  beginScriptEdit();
  if (next) play.scriptPersonnelOverride = next;
  else delete play.scriptPersonnelOverride;
  closeScriptPersonnelOverrideModal();
  updateScriptCallDisplay(index);
  updateScriptPersonnelOverrideControl(index);
  showToast(
    next
      ? `Using ${next} as this script's visual personnel marker.`
      : "Using the playbook personnel marker.",
    { type: "success", duration: 1800 },
  );
}

function setScriptPersonnelVariant(index, variantId) {
  const play = script[index];
  if (!play || play.isSeparator) return;
  const source = resolveWorkflowPlay(play) || play;
  const next = getPlayPersonnelVariant(source, variantId);
  if (!next) {
    closeScriptPersonnelOverrideModal();
    showToast("Personnel changed. Reopen the row to review approved packages.", { type: "warning" });
    return;
  }
  const current = getScriptPersonnelVariantId(play);
  if (current === next.id) {
    closeScriptPersonnelOverrideModal();
    return;
  }
  beginScriptEdit();
  if (source !== play) {
    const refreshed = copyPlayWithSourceIdentity(source, getScriptPlaybookRefreshOverrides(play));
    Object.keys(play).forEach((key) => delete play[key]);
    Object.assign(play, refreshed);
  }
  // A repaired number belongs to the previous package.
  delete play.wristbandLinkId;
  // Retire an inherited selection when the coach chooses a Script version.
  delete play.personnelVariantId;
  if (next.id === "base") delete play.scriptPersonnelVariantId;
  else play.scriptPersonnelVariantId = next.id;
  // A modern variant choice is authoritative. Clear a legacy visual-only
  // marker so the selected variant's personnel and metadata stay together.
  delete play.scriptPersonnelOverride;
  closeScriptPersonnelOverrideModal();
  updateScriptCallDisplay(index);
  updateScriptPersonnelOverrideControl(index);
  showToast(
    next.id === "base"
      ? "Using the playbook's primary personnel."
      : `Using ${next.personnel} for this script row.`,
    { type: "success", duration: 1800 },
  );
}

function openScriptPersonnelOverrideModal(index) {
  const play = script[index];
  if (!play || play.isSeparator) return;
  closeScriptPersonnelOverrideModal();

  const selectedVariantId = getScriptPersonnelVariantId(play);
  const current = normalizeScriptPersonnelOverride(play.scriptPersonnelOverride);
  const playLabel = getScriptPlaySummaryText(play);
  const source = resolveWorkflowPlay(play) || play;
  const approved = getPlayPersonnelOptions(source);
  const withdrawn = selectedVariantId !== "base" && !getPlayPersonnelVariant(source, selectedVariantId);
  const variantChoices = approved.map((option) =>
    `<button type="button" class="script-personnel-override-choice${selectedVariantId === option.id ? " is-selected" : ""}" data-personnel-variant-id="${escapeHtml(option.id)}"><span aria-hidden="true">${getPersonnelEmoji(option.personnel)}</span> ${escapeHtml(option.personnel || "Primary")}${option.isBase ? " · Primary" : ""}</button>`,
  ).join("");
  const legacyChoices = SCRIPT_PERSONNEL_VISUAL_OPTIONS
    .filter((option) => !approved.some((approvedOption) => approvedOption.personnel.toLowerCase() === option.toLowerCase()))
    .map((option) => `<button type="button" class="script-personnel-override-choice${current === option ? " is-selected" : ""}" data-personnel-value="${option}"><span aria-hidden="true">${getPersonnelEmoji(option)}</span> ${option}</button>`)
    .join("");
  const overlay = document.createElement("div");
  overlay.id = "scriptPersonnelOverrideModalOverlay";
  overlay.className = "modal-overlay show";
  overlay.innerHTML = `
    <div class="modal-content modal-content-sm script-personnel-override-modal" role="dialog" aria-modal="true" aria-labelledby="scriptPersonnelOverrideTitle">
      <div class="modal-header-row">
        <h3 class="modal-title" id="scriptPersonnelOverrideTitle">Script Personnel</h3>
        <button type="button" class="modal-close-btn" aria-label="Close">✕</button>
      </div>
      <p class="script-personnel-override-copy"><strong>${escapeHtml(playLabel)}</strong></p>
      <p class="script-personnel-override-copy">Choose an approved personnel variant to use its inherited call metadata in this script row. The master play remains unchanged.</p>
      ${withdrawn ? '<p class="script-personnel-override-copy">This saved package is no longer approved. Choose a replacement or close to keep it.</p>' : ""}
      <div class="script-personnel-override-options" aria-label="Choose approved personnel">${variantChoices}</div>
      ${legacyChoices ? `<details class="script-personnel-legacy-options"><summary>Legacy visual-only color</summary><p class="script-personnel-override-copy">For older scripts only. This changes the marker, not the play metadata.</p><div class="script-personnel-override-options">${legacyChoices}</div></details>` : ""}
    </div>`;
  overlay.querySelector(".modal-close-btn")?.addEventListener("click", closeScriptPersonnelOverrideModal);
  overlay.querySelectorAll("[data-personnel-value]").forEach((choice) => {
    choice.addEventListener("click", () => setScriptPersonnelOverride(index, choice.dataset.personnelValue));
  });
  overlay.querySelectorAll("[data-personnel-variant-id]").forEach((choice) => {
    choice.addEventListener("click", () => {
      if (script[index] !== play || (resolveWorkflowPlay(play) || play) !== source) {
        closeScriptPersonnelOverrideModal();
        showToast("The practice changed. Reopen the row to choose personnel.", { type: "warning" });
        return;
      }
      setScriptPersonnelVariant(index, choice.dataset.personnelVariantId);
    });
  });
  wireScriptOverlayDismiss(overlay);
  document.body.appendChild(overlay);
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "scriptPersonnelOverrideModalOverlay",
      scrollElement: overlay.querySelector(".modal-content") || overlay,
      blocking: true,
    });
  }
  overlay.querySelector(".modal-close-btn")?.focus();
}

function getScriptPlaySummaryText(play) {
  const displayPlay = getScriptDisplayPlay(play);
  if (!displayPlay) return "play";

  const sourceText = [
    displayPlay.formation,
    displayPlay.formTag1,
    displayPlay.formTag2,
    displayPlay.under,
    displayPlay.back,
    displayPlay.shift,
    displayPlay.motion,
    displayPlay.protection,
    displayPlay.lineCall,
    displayPlay.play,
    displayPlay.playTag1,
    displayPlay.playTag2,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" ");
  return buildScriptCallTextLabel(play, sourceText);
}

function getScriptFullCall(play, options = {}) {
  const displayPlay = getScriptDisplayPlay(play);
  if (!displayPlay) return "";
  const callOverrides = getScriptCallTextOverrides(play);
  // `scriptHidePersonnel` controls the lineup assignment (sub package and
  // player names), not the play's visual personnel marker. Coaches still need
  // that color/emoji at a glance in the script and on the printed call.
  const leadMarkers = getScriptCallLeadMarkers(displayPlay, options);
  // Keep the source formatter from inserting its own emoji before the
  // script-only prefix. The Script owns that order: personnel marker, prefix,
  // source/custom call, then suffix.
  const sourceCallOptions = { ...options, includeLeadMarkers: false };
  const oneWordCall = String(displayPlay.oneWord || "").trim();
  if (callOverrides.call) {
    const customCall = `<span class="script-custom-call-text">${escapeHtml(formatPlayCallText(callOverrides.call, sourceCallOptions))}</span>`;
    return wrapScriptCallTextOverrides(customCall, callOverrides, { ...options, leadMarkers });
  }
  if (options.showOneWordOnly && oneWordCall) {
    const text = formatPlayCallText(oneWordCall, sourceCallOptions);
    const oneWordParts = [];
    if (!options.showEmoji && displayPlay.personnel) {
      oneWordParts.push(
        `<span class="script-one-word-personnel">${escapeHtml(displayPlay.personnel)}</span>`,
      );
    }
    oneWordParts.push(`<span class="script-one-word-call">${escapeHtml(text)}</span>`);
    const referenceCall = getFullCall(displayPlay, {
      ...sourceCallOptions,
    });
    if (referenceCall) {
      oneWordParts.push(`<span class="script-one-word-reference">(${referenceCall})</span>`);
    }
    return wrapScriptCallTextOverrides(oneWordParts.join(" "), callOverrides, { ...options, leadMarkers });
  }
  return wrapScriptCallTextOverrides(
    getFullCall(displayPlay, sourceCallOptions),
    callOverrides,
    { ...options, leadMarkers },
  );
}

function getScriptFullCallText(play, options = {}) {
  const template = document.createElement("template");
  template.innerHTML = getScriptFullCall(play, options);
  return template.content.textContent || "";
}

function getScriptCallLeadMarkers(play, options = {}) {
  const markers = [];
  if (options.showEmoji && play?.personnel) {
    markers.push(getPersonnelEmoji(play.personnel, options.useSquares));
  }
  const hasUnder = Boolean(
    String(play?.under || "").trim() ||
    String(play?.formTag1 || "").trim().toLowerCase() === "under" ||
    String(play?.formTag2 || "").trim().toLowerCase() === "under",
  );
  if (options.underEmoji && hasUnder) markers.push("🍑");
  return markers.filter(Boolean).join(" ");
}

function normalizeScriptCallText(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function getScriptCallTextOverrides(play) {
  return {
    preShift: String(play?.scriptPreShift || "").trim(),
    prefix: normalizeScriptCallText(play?.scriptCallPrefix),
    call: normalizeScriptCallText(play?.scriptCallOverride),
    suffix: normalizeScriptCallText(play?.scriptCallSuffix),
    prefixColor: normalizeScriptCallTextColor(play?.scriptCallPrefixColor),
    suffixColor: normalizeScriptCallTextColor(play?.scriptCallSuffixColor),
  };
}

function hasScriptCallTextOverrides(play) {
  const overrides = getScriptCallTextOverrides(play);
  return Boolean(overrides.preShift || overrides.prefix || overrides.call || overrides.suffix);
}

function buildScriptCallTextLabel(play, sourceText) {
  const overrides = getScriptCallTextOverrides(play);
  return [overrides.prefix, preShiftPrefix(overrides.preShift), overrides.call || sourceText, overrides.suffix]
    .filter(Boolean)
    .join(" ");
}

function wrapScriptCallTextOverrides(callHtml, overrides, options = {}) {
  const leadMarkers = String(options.leadMarkers || "").trim();
  const prefix = overrides.prefix
    ? `<span class="script-call-prefix"${getScriptCallTextColorStyle(overrides.prefixColor)}>${escapeHtml(formatPlayCallText(overrides.prefix, options))}</span>`
    : "";
  const suffix = overrides.suffix
    ? `<span class="script-call-suffix"${getScriptCallTextColorStyle(overrides.suffixColor)}>${escapeHtml(formatPlayCallText(overrides.suffix, options))}</span>`
    : "";
  const preShift = escapeHtml(preShiftPrefix(overrides.preShift));
  return [leadMarkers, prefix, preShift, callHtml, suffix].filter(Boolean).join(" ");
}

function normalizeScriptCallTextColor(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return SCRIPT_CALL_TEXT_COLORS.some((color) => color.value === normalized)
    ? normalized
    : "";
}

function getScriptCallTextColorStyle(color) {
  return color ? ` style="color: ${color};"` : "";
}

function renderScriptCallTextColorChoices(part, selectedColor) {
  return `
    <div class="script-call-color-choices" data-script-call-color-group="${part}" aria-label="${part === "prefix" ? "Prefix" : "Suffix"} color">
      ${SCRIPT_CALL_TEXT_COLORS.map((color) => `<button type="button" class="script-call-color-choice${selectedColor === color.value ? " is-selected" : ""}" data-script-call-color="${color.value}" data-script-call-color-part="${part}" title="${color.name}" aria-label="${color.name} ${part} color" style="--script-call-choice-color: ${color.value};"><span aria-hidden="true"></span></button>`).join("")}
    </div>`;
}

function renderScriptCallOverrideButton(play, index, playLabel) {
  const isCustomized = hasScriptCallTextOverrides(play);
  const title = isCustomized
    ? "Customize script call wording (pre-shift, prefix, call, suffix)"
    : "Add script-only call wording (pre-shift, prefix, call, suffix)";
  return `<button type="button" class="script-call-override-btn${isCustomized ? " is-customized" : ""}" data-action="openScriptCallOverrideModal" data-idx="${index}" title="${title}" aria-label="${title} for ${escapeHtml(playLabel)}">Aa</button>`;
}

function closeScriptCallOverrideModal() {
  const overlay = document.getElementById("scriptCallOverrideModalOverlay");
  if (typeof closeLayer === "function") closeLayer("scriptCallOverrideModalOverlay");
  overlay?.remove();
}

function openScriptCallOverrideModal(index) {
  const play = script[index];
  if (!play || play.isSeparator) return;
  closeScriptCallOverrideModal();

  const overrides = getScriptCallTextOverrides(play);
  const revision = scriptEditorRevision;
  const practiceId = activeScriptSaveId;
  const shiftOptions = preShiftOptionsHtml(play, overrides.preShift);
  const lineupVisible = !Boolean(play.scriptHidePersonnel);
  const sourceCall = getScriptPlaySummaryText({
    ...play,
    scriptPreShift: "",
    scriptCallPrefix: "",
    scriptCallOverride: "",
    scriptCallSuffix: "",
  });
  const overlay = document.createElement("div");
  overlay.id = "scriptCallOverrideModalOverlay";
  overlay.className = "modal-overlay show";
  overlay.innerHTML = `
    <div class="modal-content modal-content-sm script-call-override-modal" role="dialog" aria-modal="true" aria-labelledby="scriptCallOverrideTitle">
      <div class="modal-header-row">
        <h3 class="modal-title" id="scriptCallOverrideTitle">Script-only call wording</h3>
        <button type="button" class="modal-close-btn" aria-label="Close">✕</button>
      </div>
      <p class="script-call-override-copy">Changes apply to this rep only.${shiftOptions ? " Players see the selected pre-shift when you publish this practice." : ""}</p>
      <p class="script-call-override-source"><strong>Playbook:</strong> ${escapeHtml(sourceCall || "Untitled play")}</p>
      ${shiftOptions ? `<label class="script-call-override-field"><span>Pre-Shift</span><select name="preShift">${shiftOptions}</select></label>` : ""}
      <label class="script-call-override-field"><span>Prefix</span><input type="text" name="prefix" value="${escapeHtml(overrides.prefix)}" placeholder="Example: Alert"></label>
      <div class="script-call-color-row"><span>Prefix color</span>${renderScriptCallTextColorChoices("prefix", overrides.prefixColor)}</div>
      <label class="script-call-override-field"><span>Custom call <em>optional</em></span><input type="text" name="call" value="${escapeHtml(overrides.call)}" placeholder="Leave blank to use the Playbook call"></label>
      <label class="script-call-override-field"><span>Suffix / tag</span><input type="text" name="suffix" value="${escapeHtml(overrides.suffix)}" placeholder="Example: On whistle"></label>
      <div class="script-call-color-row"><span>Suffix color</span>${renderScriptCallTextColorChoices("suffix", overrides.suffixColor)}</div>
      <label class="script-call-override-toggle"><input type="checkbox" name="showLineup"${lineupVisible ? " checked" : ""}> <span>Show lineup assignment (sub package and players) for this play</span></label>
      <div class="script-call-override-actions">
        <button type="button" class="btn btn-secondary" data-script-call-reset>Reset to Playbook</button>
        <button type="button" class="btn btn-primary" data-script-call-save>Save wording</button>
      </div>
    </div>`;
  overlay.querySelector(".modal-close-btn")?.addEventListener("click", closeScriptCallOverrideModal);
  overlay.querySelector("[data-script-call-reset]")?.addEventListener("click", () => {
    overlay.querySelectorAll('input[type="text"]').forEach((input) => { input.value = ""; });
    const shiftSelect = overlay.querySelector('[name="preShift"]');
    if (shiftSelect) shiftSelect.value = "";
    const lineupInput = overlay.querySelector('[name="showLineup"]');
    if (lineupInput) lineupInput.checked = true;
    overlay.querySelectorAll(".script-call-color-choice").forEach((choice) => choice.classList.remove("is-selected"));
  });
  overlay.querySelectorAll("[data-script-call-color]").forEach((choice) => {
    choice.addEventListener("click", () => {
      const group = choice.closest("[data-script-call-color-group]");
      group?.querySelectorAll(".script-call-color-choice").forEach((item) => item.classList.remove("is-selected"));
      choice.classList.add("is-selected");
    });
  });
  overlay.querySelector("[data-script-call-save]")?.addEventListener("click", () => {
    const next = {
      prefix: overlay.querySelector('[name="prefix"]')?.value || "",
      call: overlay.querySelector('[name="call"]')?.value || "",
      suffix: overlay.querySelector('[name="suffix"]')?.value || "",
      showLineup: Boolean(overlay.querySelector('[name="showLineup"]')?.checked),
      prefixColor: overlay.querySelector('[data-script-call-color-group="prefix"] .is-selected')?.dataset.scriptCallColor || "",
      suffixColor: overlay.querySelector('[data-script-call-color-group="suffix"] .is-selected')?.dataset.scriptCallColor || "",
    };
    const normalized = {
      preShift: overlay.querySelector('[name="preShift"]')?.value || "",
      prefix: normalizeScriptCallText(next.prefix),
      call: normalizeScriptCallText(next.call),
      suffix: normalizeScriptCallText(next.suffix),
      prefixColor: normalizeScriptCallTextColor(next.prefixColor),
      suffixColor: normalizeScriptCallTextColor(next.suffixColor),
    };
    const current = getScriptCallTextOverrides(play);
    if (!overlay.isConnected) return;
    if (script[index] !== play || revision !== scriptEditorRevision || practiceId !== activeScriptSaveId ||
        JSON.stringify(current) !== JSON.stringify(overrides) || lineupVisible !== !play.scriptHidePersonnel ||
        !isAvailablePreShift(play, normalized.preShift, current.preShift)) {
      closeScriptCallOverrideModal();
      showToast("The practice or its pre-shift options changed. Reopen the rep to review it.", { type: "warning" });
      return;
    }
    const callChanged = JSON.stringify(normalized) !== JSON.stringify(current);
    const shouldHideLineup = !next.showLineup;
    const lineupChanged = Boolean(play.scriptHidePersonnel) !== shouldHideLineup;
    if (callChanged || lineupChanged) {
      beginScriptEdit();
      [["scriptPreShift", normalized.preShift], ["scriptCallPrefix", normalized.prefix], ["scriptCallOverride", normalized.call], ["scriptCallSuffix", normalized.suffix], ["scriptCallPrefixColor", normalized.prefixColor], ["scriptCallSuffixColor", normalized.suffixColor]].forEach(([key, value]) => {
        if (value) play[key] = value;
        else delete play[key];
      });
      if (next.showLineup) delete play.scriptHidePersonnel;
      else play.scriptHidePersonnel = true;
    }
    closeScriptCallOverrideModal();
    requestRenderScript();
  });
  wireScriptOverlayDismiss(overlay);
  document.body.appendChild(overlay);
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "scriptCallOverrideModalOverlay",
      scrollElement: overlay.querySelector(".modal-content") || overlay,
      blocking: true,
    });
  }
  overlay.querySelector('[name="prefix"]')?.focus();
}
