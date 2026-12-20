// ============================================================
// page-actions.js — shared "Actions" hub for content pages.
//
// One consistent Load / Save / Print / Display surface per page.
// Each page registers verbs that call EXISTING global functions —
// this is routing, not a rebuild.
//
// Public globals (data-action):
//   openPageActions()            open the hub for the active page
//   closePageActions()           close it (also backdrop via *Overlay)
//   runPageAction(arg)           run a verb by "verb:i" / "extra:i"
//   pageActionsBack()            return to the root verb grid
//   loadScriptFromActions(id)    load a saved script + close
//   openScriptDayTemplatesFromActions()
//   openGamePlanPlanCenter()        dedicated save / load / manage workspace
//
// Loaded after app-command.js. Reads currentActiveTab / body.dataset.
// ============================================================

const PAGE_ACTIONS_CONFIG = {
  playbook: {
    title: "Playbook",
    verbs: [
      { icon: "filter", label: "Filter", run: () => _paCall("openPlayerPlaybookFilters") },
      { icon: "player-play", label: "Present", run: () => _paCall("openSelectedPlaybookPresentation") },
      { icon: "x", label: "Clear", run: () => _paCall("clearAllFilters") },
      { icon: "arrow-up", label: "Top", run: () => _paCall("scrollToTop") },
    ],
    extras: [],
  },

  script: {
    title: "Practice Script",
    verbs: [
      { icon: "folder-open", label: "Load", keepOpen: true, run: openScriptLoadView },
      { icon: "hash", label: "Wristband Numbers", sublabel: "Show numbers on this script", run: () => _paCall("openScriptWristbandNumbersModal") },
      { icon: "printer", label: "Print", handoffFocus: true, run: (options) => _paCall("generatePDF", options) },
      { icon: "settings", label: "Display", sublabel: _paScriptDisplayStatus, run: () => _paCall("toggleScriptDisplayPanel") },
    ],
    extras: [
      // Advanced Script actions have one owner: the Script Tools drawer.
      // Keeping duplicate tiles here made the Actions sheet visually noisy
      // and left two different routes to the same management controls.
      { icon: "tools", label: "Workspace Tools", sublabel: "Organize, packet, send & more", postCloseDelayMs: 200, run: () => _paCall("openScriptToolsDrawer") },
    ],
  },

  callsheet: {
    title: "Call Sheet",
    verbs: [
      { icon: "folder-open", label: "Templates & saves", run: () => _paCall("openLoadCallSheetModal") },
      { icon: "device-floppy", label: "Save", sublabel: "Updates current sheet", run: () => _paCall("saveCurrentCallSheet") },
      {
        icon: "printer",
        label: "Print",
        handoffFocus: true,
        run: (options) => callSheetSettings.currentPage === "index"
          ? _paCall("openCallSheetIndexCardPrintModal", options?.returnFocus)
          : _paCall("printCallSheet"),
      },
      { icon: "cards", label: "Index Cards", sublabel: "4×6 front / back", run: () => _paCall("switchCallSheetPage", "index") },
      { icon: "archive", label: "Index Card Library", sublabel: "Save or load card copies", handoffFocus: true, run: (options) => _paCall("openCallSheetIndexCardLibrary", options) },
      { icon: "settings", label: "Display", sublabel: _paCallsheetDisplayStatus, run: () => _paCall("openDisplayPanel") },
    ],
    // The primary Templates & saves action owns browsing existing sheets. A
    // copy remains deliberately separate so a coach can preserve the current
    // sheet without ever risking an overwrite.
    sections: [
      {
        label: "Save safely",
        items: [
          { icon: "plus", label: "Save As Copy", run: () => _paCall("openTemplatesModal", "save") },
          { icon: "archive", label: "Review recovery copies", sublabel: "Download unsaved work for review", run: () => _paCall("reviewBlockedEditorEvidence") },
        ],
      },
      {
        label: "Review & sideline",
        items: [
          { icon: "clipboard-list", label: "Load Wristband", sublabel: "Link numbers or add plays", run: () => _paCall("openLoadWristbandModal") },
          { icon: "target", label: "Scouting Intel", run: () => _paCall("toggleScoutingOverlay") },
          { icon: "clipboard-list", label: "Sideline View", run: () => _paCall("toggleCsSidelineMode") },
          { icon: "chart-bar", label: "Stats", run: () => _paCall("toggleStatsPanel") },
          { icon: "search", label: "Not On Sheet", run: () => _paCall("toggleNotOnSheet") },
          {
            icon: "shield",
            label: "Check Constraints",
            handoffFocus: true,
            run: (options) => _paCall("runConstraintCheck", options),
          },
        ],
      },
      {
        label: "Layout",
        items: [
          { icon: "plus", label: "Add Category", run: () => _paCall("openAddCallSheetCategoryModal") },
          { icon: "puzzle", label: "Smart Layout", sublabel: "Balance Front or Back in three columns", run: () => _paCall("smartReorderCategories") },
          { icon: "cards", label: "Reorder Categories", run: () => _paCall("openCallSheetLayoutModal") },
          { icon: "arrow-back-up", label: "Reset Layout", run: () => _paCall("resetCategoryOrder") },
          { icon: "chevron-down", label: "Expand All", run: () => _paCall("expandAllCategories") },
          { icon: "chevron-right", label: "Collapse All", run: () => _paCall("collapseAllCategories") },
        ],
      },
      {
        label: "Export & reset",
        items: [
          { icon: "file", label: "Export CSV", run: () => _paCall("exportCallSheetCSV") },
          { icon: "trash", label: "Clear Sheet", run: () => _paCall("clearCallSheet") },
        ],
      },
    ],
  },

  wristband: {
    title: "Wristband",
    verbs: [
      { icon: "folder-open", label: "Load", handoffFocus: true, run: (opts) => openSavedWristbandManager(opts) },
      { icon: "device-floppy", label: "Save", handoffFocus: true, run: (opts) => saveWristband(opts) },
      { icon: "printer", label: "Print", run: () => _paCall("printWristband") },
      { icon: "palette", label: "Appearance", sublabel: _paWristbandDisplayStatus, handoffFocus: true, run: (opts) => openWbColorsModal(opts) },
      { icon: "settings", label: "Display Options", handoffFocus: true, run: (opts) => openWbDisplayPanel(opts) },
      { icon: "arrows-sort", label: "Sort & Organize", handoffFocus: true, run: (opts) => openWbSortPanel(opts) },
    ],
    extras: [
      { icon: "bolt", label: "Auto-Fill", handoffFocus: true, run: (opts) => autoFillWristband(opts) },
      { icon: "brain", label: "Smart Fill", handoffFocus: true, run: (opts) => smartFillBySituation(opts) },
      { icon: "checks", label: "Select Cells", run: () => _paCall("toggleWbSelectionMode") },
      { icon: "search", label: "Find/Replace", handoffFocus: true, run: (opts) => openWbFindReplaceModal(opts) },
      { icon: "refresh", label: "Switch Format", sublabel: "Classic ↔ Player", run: () => _paCall("switchWristbandFormat") },
      { icon: "target", label: "Create from Game Plan", run: () => _paCall("createWristbandCardFromGamePlan") },
      { icon: "clipboard-list", label: "Create from Script", run: () => _paCall("createWristbandCardFromScript") },
      { icon: "refresh", label: "Reconcile with Source", handoffFocus: true, run: (opts) => reconcileWristbandWithSource(opts) },
      { icon: "inbox", label: "Not Yet on Wristband", handoffFocus: true, run: (opts) => showWristbandNotYetList(opts) },
      { icon: "folder-open", label: "Load Templates", handoffFocus: true, run: (opts) => openWristbandTemplatesMenu(opts) },
      { icon: "device-floppy", label: "Save Template", handoffFocus: true, run: (opts) => saveWristbandTemplate(opts) },
      { icon: "device-floppy", label: "Save As", handoffFocus: true, run: (opts) => saveWristbandAs(opts) },
      { icon: "file", label: "Send to Call Sheet", sublabel: "All cards or one card", run: () => _paCall("sendWristbandToCallSheet") },
      { icon: "target", label: "Send to Game Plan", run: () => _paCall("sendWristbandToGamePlan") },
      { icon: "photo", label: "Logo Card", handoffFocus: true, run: (opts) => openWbLogoCardModal(opts) },
      { icon: "chart-bar", label: "Export CSV", run: () => _paCall("exportWristbandCSV") },
      { icon: "trash", label: "Clear", run: () => _paCall("clearWristband") },
      { icon: "help-circle", label: "Help", handoffFocus: true, run: (opts) => showWbShortcutHelp(opts) },
    ],
  },

  gameplan: {
    title: "Game Plan",
    verbs: [
      { icon: "folder-open", label: "Plans", sublabel: _paGamePlanPlansStatus, keepOpen: true, run: openGamePlanPlanCenter },
      { icon: "device-floppy", label: "Save", sublabel: _paGamePlanSaveStatus, run: () => _paCall("saveGamePlanSnapshot") },
      { icon: "plus", label: "Save As", sublabel: "Copy current sheet", run: () => _paCall("saveGamePlanSnapshotAsNew") },
      { icon: "printer", label: "Print", sublabel: "Board only", run: () => _paCall("openGamePlanPrintModal") },
      { icon: "cards", label: "Index Cards", sublabel: "4×6 front / back", run: () => _paCall("openGamePlanIndexCards") },
    ],
    sections: [
      {
        label: "Build & organize",
        items: [
          { icon: "books", label: "Library", run: () => _paCall("openPlayLibrary") },
          { icon: "clipboard-list", label: "Load Wristband", run: () => _paCall("loadGamePlanWristband") },
          { icon: "plus", label: "Add Bucket", run: () => _paCall("openGamePlanAddBucket") },
          { icon: "eye", label: "Manage Buckets", handoffFocus: true, run: (options) => _paCall("openGamePlanManageBoxes", options) },
          { icon: "arrows-sort", label: "Reorder Buckets", handoffFocus: true, run: (options) => _paCall("openGamePlanReorderBoxes", options) },
          { icon: "settings", label: "Density", run: () => _paCall("cycleGamePlanDensity") },
          { icon: "chevron-down", label: "Expand All", run: () => _paCall("expandAllGamePlanBoxes") },
          { icon: "chevron-right", label: "Collapse All", run: () => _paCall("collapseAllGamePlanBoxes") },
          { icon: "x", label: "Unload Wristband", run: () => _paCall("clearGamePlanWristband") },
        ],
      },
      {
        label: "Send & review",
        items: [
          { icon: "clipboard-list", label: "Create Script", run: () => _paCall("createScriptFromGamePlan") },
          { icon: "arrow-right", label: "Send to Call Sheet", run: () => _paCall("pushGamePlanToCallSheet") },
          { icon: "cards", label: "Build Index Card", sublabel: "Smart 4×6 front / back", run: () => _paCall("sendGamePlanToIndexCallSheet") },
          { icon: "cards", label: "Send to Wristband", sublabel: "All drafted, marked, or one bucket", run: () => _paCall("pushGamePlanToWristband") },
          {
            icon: "shield",
            label: "Call Sheet Constraints",
            sublabel: "Evaluate the current Call Sheet",
            handoffFocus: true,
            run: (options) => _paCall("runConstraintCheck", options),
          },
          { icon: "list-check", label: "Bucket Audit", run: () => _paCall("openGamePlanBucketAudit") },
          { icon: "clipboard-list", label: "Placement History", run: () => _paCall("openGamePlanPlacementHistory") },
          { icon: "chart-bar", label: "Variety", run: () => _paCall("openGamePlanStats") },
          { icon: "layout-grid", label: "Coverage", run: () => _paCall("openGamePlanCoverageMatrix") },
          { icon: "target", label: "vs Defense", run: () => _paCall("openGamePlanTendencyMirror") },
        ],
      },
      {
        label: "Templates & advanced",
        items: [
          { icon: "folder-open", label: "Templates", run: () => _paCall("openGamePlanTemplatesMenu") },
          { icon: "device-floppy", label: "Save Template", run: () => _paCall("saveGamePlanTemplate") },
          { icon: "arrows-exchange", label: "Compare Plans", run: () => _paCall("openGamePlanCompare") },
          { icon: "keyboard", label: "Shortcuts", run: () => _paCall("openGamePlanShortcutsHelp") },
          { icon: "trash", label: "Clear Board", run: () => _paCall("clearGamePlanBoard") },
        ],
      },
    ],
  },
};

function _paCall(name, ...args) {
  const fn = window[name];
  if (typeof fn === "function") return fn(...args);

  // Page Actions is an intentional command surface, not an optional
  // enhancement. A missing target used to look like a dead button because
  // this helper silently returned. Keep the failure observable in the same
  // action trace used by delegated controls.
  const payload = { action: name, source: "page-actions", handlerType: typeof fn };
  if (typeof traceAppAction === "function") {
    traceAppAction("missing page action handler", payload, {}, "warn");
  } else {
    console.warn("[BC page actions] missing action handler", payload);
  }
  return undefined;
}

function _paRunVerb(verb, options = {}) {
  if (!verb || typeof verb.run !== "function") return false;
  const {
    closeBeforeRun = false,
    openHubForKeptOpen = false,
    postCloseDelayMs = 60,
  } = options;
  // Most Page Actions do not need a focus handoff. Blocking review dialogs do:
  // they begin after this hub has closed, so capture the original external
  // trigger before closeLayer restores/moves focus.
  const handoffOptions = verb.handoffFocus
    ? { returnFocus: getPageActionsLaunchTrigger() }
    : undefined;
  const execute = () => {
    try {
      verb.run(handoffOptions);
    } catch (error) {
      console.error("[BC page actions] action failed", {
        label: verb.label || "Unnamed action",
        error,
      });
    }
  };

  if (verb.keepOpen) {
    if (openHubForKeptOpen) openPageActions();
    execute();
    return true;
  }

  if (closeBeforeRun) {
    const sourceTab = getActivePageActionsKey();
    closePageActions();
    // Let the sheet close before opening a second overlay or panel.
    setTimeout(() => {
      if (getActivePageActionsKey() === sourceTab) execute();
    }, Math.max(0, Number(postCloseDelayMs) || 0));
  } else {
    execute();
  }
  return true;
}

function _paGamePlanSnapshotCount() {
  return typeof _gpSnapshotsForOpponent === "function"
    ? _gpSnapshotsForOpponent().length
    : 0;
}

function _paGamePlanPlansStatus() {
  const board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  const snapshots = typeof _gpSnapshotsForOpponent === "function" ? _gpSnapshotsForOpponent() : [];
  const active = typeof _gpActiveSnapshotForBoard === "function"
    ? _gpActiveSnapshotForBoard(board, snapshots)
    : null;
  const count = _paGamePlanSnapshotCount();
  if (active) return `Current: ${active.name}`;
  return count ? `${count} saved · select one` : "Save or load a plan";
}

function _paGamePlanSaveStatus() {
  const board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  const snapshots = typeof _gpSnapshotsForOpponent === "function" ? _gpSnapshotsForOpponent() : [];
  const active = typeof _gpActiveSnapshotForBoard === "function"
    ? _gpActiveSnapshotForBoard(board, snapshots)
    : null;
  const repairName = String(board?.activeSnapshotName || "").trim();
  if (active) return `Updates ${active.name}`;
  if (repairName) return `Restores ${repairName}`;
  return `Updates ${String(board?.sheetTitle || "current sheet").trim() || "current sheet"}`;
}

function getActivePageActionsKey() {
  const fromBody = document.body?.dataset?.activeTab || "";
  if (fromBody) return fromBody;
  return typeof currentActiveTab !== "undefined" ? currentActiveTab : "";
}

let pageActionsCloseTimer = null;
let pageActionsLaunchTrigger = null;
let pageActionsPendingTrigger = null;

function getPageActionsLaunchTrigger() {
  return pageActionsLaunchTrigger instanceof HTMLElement && pageActionsLaunchTrigger.isConnected
    ? pageActionsLaunchTrigger
    : null;
}

// Touch browsers do not consistently move focus to a tapped button. Capture
// the actual delegated launcher before app-events opens the hub so a later
// blocking dialog can return to this external control after the hub closes.
document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const trigger = target?.closest?.("[data-action='openPageActions']");
  if (trigger instanceof HTMLElement) pageActionsPendingTrigger = trigger;
}, true);

function openPageActions() {
  const key = getActivePageActionsKey();
  const config = PAGE_ACTIONS_CONFIG[key];
  const overlay = document.getElementById("pageActionsSheet");
  if (!overlay) return;
  if (!config) {
    if (typeof showToast === "function") {
      showToast("No quick actions on this page yet.");
    }
    return;
  }
  // Do not overwrite the original trigger when an already-open Actions sheet
  // is refreshed. A dialog launched from this sheet must return to the
  // external control that opened the sheet, never its hidden close button.
  const captured = pageActionsPendingTrigger;
  pageActionsPendingTrigger = null;
  if (overlay.dataset.layerOpen !== "true") {
    const active = document.activeElement;
    pageActionsLaunchTrigger = captured instanceof HTMLElement && captured.isConnected
      ? captured
      : active instanceof HTMLElement && active !== document.body
        ? active
        : null;
  }
  renderPageActionsRoot(config);
  if (pageActionsCloseTimer) {
    clearTimeout(pageActionsCloseTimer);
    pageActionsCloseTimer = null;
  }
  overlay.hidden = false;
  overlay.removeAttribute("inert");
  overlay.setAttribute("aria-hidden", "false");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "page-actions",
      scrollElement: "pageActionsBody",
      returnFocus: getPageActionsLaunchTrigger(),
    });
  } else if (typeof trapFocus === "function" && !overlay.dataset.focusTrapReady) {
    trapFocus(overlay);
    overlay.dataset.focusTrapReady = "true";
  }
  requestAnimationFrame(() => {
    if (overlay.inert) return;
    overlay.classList.add("visible");
    // A quick keyboard choice can already have focus before the first frame.
    if (!overlay.contains(document.activeElement) || document.activeElement === overlay) {
      overlay.querySelector(".page-actions-close")?.focus();
    }
  });
}

function closePageActions({ returnFocus = true, immediate = false } = {}) {
  const overlay = document.getElementById("pageActionsSheet");
  if (!overlay) return;
  if (pageActionsCloseTimer) {
    clearTimeout(pageActionsCloseTimer);
    pageActionsCloseTimer = null;
  }
  const replacementTrigger = returnFocus && !getPageActionsLaunchTrigger()
    && overlay.querySelector(".gp-plan-center-status")
    ? document.getElementById("gpBoardActions")
    : null;
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");
  if (typeof closeLayer === "function") closeLayer(overlay, { returnFocus });
  if (replacementTrigger) focusLayerElement(replacementTrigger);
  if (immediate) {
    overlay.hidden = true;
    return;
  }
  pageActionsCloseTimer = setTimeout(() => {
    overlay.hidden = true;
    pageActionsCloseTimer = null;
  }, 180);
}

function renderPageActionsRoot(config) {
  const titleEl = document.getElementById("pageActionsTitle");
  const bodyEl = document.getElementById("pageActionsBody");
  if (titleEl) titleEl.textContent = `${config.title} actions`;
  if (!bodyEl) return;

  const pageKey = getActivePageActionsKey();
  let html = `<div class="page-actions-root page-actions-root--${escapeAttr(pageKey)}">`;
  html += '<div class="page-actions-grid">';
  (config.verbs || []).forEach((verb, index) => {
    let sub = "";
    if (typeof verb.sublabel === "function") {
      try {
        sub = verb.sublabel() || "";
      } catch (e) {
        sub = "";
      }
    } else if (typeof verb.sublabel === "string") {
      sub = verb.sublabel;
    }
    html += `<button type="button" class="page-actions-tile" data-action="runPageAction" data-arg="verb:${index}">
      <span class="page-actions-tile__icon" aria-hidden="true">${communicationIcon(verb.icon)}</span>
      <span class="page-actions-tile__label">${escapeHtml(verb.label)}</span>
      ${sub ? `<span class="page-actions-tile__sub">${escapeHtml(sub)}</span>` : ""}
    </button>`;
  });
  html += "</div>";

  const sections = Array.isArray(config.sections) && config.sections.length
    ? config.sections
    : (config.extras || []).length
      ? [{ label: "More", items: config.extras }]
      : [];
  if (sections.length) {
    sections.forEach((section, sectionIndex) => {
      const items = Array.isArray(section.items) ? section.items : [];
      if (!items.length) return;
      html += `<div class="page-actions-extra-label">${escapeHtml(section.label || "More")}</div>`;
      html += '<div class="page-actions-extra">';
      items.forEach((verb, itemIndex) => {
        const index = config.sections ? `${sectionIndex}.${itemIndex}` : itemIndex;
        html += `<button type="button" class="page-actions-extra__item" data-action="runPageAction" data-arg="extra:${index}">
          <span aria-hidden="true">${communicationIcon(verb.icon)}</span> ${escapeHtml(verb.label)}
        </button>`;
      });
      html += "</div>";
    });
  }

  // Direct innerHTML: content contains <button> which sanitizeHTML would strip.
  // All interpolated labels are escaped above.
  bodyEl.scrollTop = 0;
  bodyEl.innerHTML = `${html}</div>`;
}

function runPageAction(arg) {
  const config = PAGE_ACTIONS_CONFIG[getActivePageActionsKey()];
  if (!config || !arg) return;
  const [kind, idxStr] = String(arg).split(":");
  let verb = null;
  if (kind === "extra" && Array.isArray(config.sections)) {
    const [sectionIndex, itemIndex] = String(idxStr || "").split(".").map((part) => parseInt(part, 10));
    verb = config.sections[sectionIndex]?.items?.[itemIndex] || null;
  } else {
    const index = parseInt(idxStr, 10);
    const list = kind === "extra" ? config.extras : config.verbs;
    verb = list && list[index];
  }
  _paRunVerb(verb, { closeBeforeRun: true, postCloseDelayMs: verb?.postCloseDelayMs });
}

function pageActionsBack() {
  const config = PAGE_ACTIONS_CONFIG[getActivePageActionsKey()];
  if (!config) return;
  const fromChild = document.querySelector("#pageActionsBody :is(.gp-plan-center-status, .page-actions-load-view)");
  renderPageActionsRoot(config);
  if (fromChild) focusLayerElement(document.querySelector('#pageActionsBody [data-arg="verb:0"]'));
}

/* ── Game Plan plan workspace ─────────────────────────────────────────────
   The working board is already persisted per opponent. Named plans are the
   coach-controlled milestones: Save updates the current named plan, Save as
   New forks it, and Load replaces only the working board after confirmation.
   Keeping that distinction visible prevents accidental plan loss.
   ─────────────────────────────────────────────────────────────────────── */

function _paGamePlanPlayCount(board) {
  if (typeof _gpAllDraftedPlays === "function") return _gpAllDraftedPlays(board).length;
  return Object.entries(board?.assignments || {}).reduce((total, [boxId, list]) => (
    boxId === "__holding" ? total : total + (Array.isArray(list) ? list.length : 0)
  ), 0);
}

function _paGamePlanSnapshotMeta(snapshot) {
  const when = snapshot?.savedAt
    ? new Date(snapshot.savedAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "Not saved yet";
  return `${_paGamePlanPlayCount(snapshot?.board)} plays · ${when}`;
}

function openGamePlanPlanCenter() {
  const titleEl = document.getElementById("pageActionsTitle");
  if (titleEl) titleEl.textContent = "Game Plans";
  const bodyEl = document.getElementById("pageActionsBody");
  if (bodyEl) bodyEl.scrollTop = 0;
  _paRenderGamePlanPlanCenter();
  focusLayerElement(document.querySelector("#pageActionsBody .page-actions-back"));
}

function _paRenderGamePlanPlanCenter() {
  const bodyEl = document.getElementById("pageActionsBody");
  if (!bodyEl) return;
  const focused = document.activeElement?.closest("button[data-action]");
  const restoreFocus = focused && bodyEl.contains(focused);
  const board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  const key = typeof _gpActiveOpponentKey === "function" ? _gpActiveOpponentKey() : "__unassigned__";
  const opponentLabel = key === "__unassigned__" ? "Current workspace" : `vs ${key}`;
  const snapshots = typeof _gpSnapshotsForOpponent === "function" ? _gpSnapshotsForOpponent() : [];
  const activeSnapshot = typeof _gpActiveSnapshotForBoard === "function"
    ? _gpActiveSnapshotForBoard(board, snapshots)
    : null;
  const activeId = String(activeSnapshot?.id || "");
  const activeName = String(activeSnapshot?.name || "").trim();
  const recoverableName = String(board?.activeSnapshotName || "").trim();
  const ordered = snapshots.slice().sort((left, right) => {
    const leftActive = String(left?.id || "") === activeId;
    const rightActive = String(right?.id || "") === activeId;
    if (leftActive !== rightActive) return leftActive ? -1 : 1;
    return String(right?.savedAt || "").localeCompare(String(left?.savedAt || ""));
  });
  const workingCount = _paGamePlanPlayCount(board);

  let html = `
    <button type="button" class="page-actions-back" data-action="pageActionsBack">← Back to actions</button>
    <section class="gp-plan-center-status">
      <div class="gp-plan-center-kicker">${escapeHtml(opponentLabel)}</div>
      <div class="gp-plan-center-title-row">
        <strong>${escapeHtml(activeName || "Working board")}</strong>
        <span class="gp-plan-center-badge">${activeName ? "Current saved plan" : "Autosaved draft"}</span>
      </div>
      <div class="gp-plan-center-meta">${workingCount} plays · ${snapshots.length} saved plan${snapshots.length === 1 ? "" : "s"}</div>
      <p>Your board saves locally as you build. <strong>Save</strong> updates this current sheet in your Game Plan Library. <strong>Save As</strong> is the only action that makes a copy; loading one replaces this working board only after you confirm.</p>
      <div class="gp-plan-center-primary">
        <button type="button" class="btn btn-primary" data-action="saveGamePlanFromActions">${communicationIcon("device-floppy")} ${activeName ? "Update current plan" : recoverableName ? `Restore & update ${escapeHtml(recoverableName)}` : "Save current sheet"}</button>
        <button type="button" class="btn btn-secondary" data-action="saveGamePlanAsNewFromActions">${communicationIcon("plus")} Save As</button>
      </div>
    </section>`;

  html += '<div class="page-actions-list-label">Saved plans</div>';
  if (!ordered.length) {
    html += '<div class="page-actions-empty">No plans are in the library yet. Your working sheet is saved locally; use Save to add this current sheet once.</div>';
  } else {
    html += '<div class="gp-plan-center-list">';
    ordered.forEach((snapshot) => {
      const id = String(snapshot?.id || "");
      if (!id) return;
      const isActive = id === activeId;
      html += `
        <article class="gp-plan-center-item${isActive ? " is-active" : ""}">
          <div class="gp-plan-center-item-copy">
            <div class="gp-plan-center-item-title">
              <strong>${escapeHtml(snapshot.name || "Untitled plan")}</strong>
              ${isActive ? '<span class="gp-plan-center-badge">Open</span>' : ""}
            </div>
            <div class="gp-plan-center-item-meta">${escapeHtml(_paGamePlanSnapshotMeta(snapshot))}</div>
          </div>
          <div class="gp-plan-center-item-actions">
            <button type="button" class="btn btn-sm btn-primary" data-action="loadGamePlanSnapshotFromActions" data-arg="${escapeHtml(id)}" aria-label="${isActive ? "Reload" : "Load"} ${escapeHtml(snapshot.name || "plan")}">${isActive ? "Reload" : "Load"}</button>
            <button type="button" class="btn btn-sm" data-action="renameGamePlanSnapshotFromActions" data-arg="${escapeHtml(id)}" aria-label="Rename ${escapeHtml(snapshot.name || "plan")}" title="Rename">${communicationIcon("pencil")}</button>
            <button type="button" class="btn btn-sm btn-danger" data-action="deleteGamePlanSnapshotFromActions" data-arg="${escapeHtml(id)}" aria-label="Delete ${escapeHtml(snapshot.name || "plan")}" title="Delete">${communicationIcon("trash")}</button>
          </div>
        </article>`;
    });
    html += "</div>";
  }
  bodyEl.innerHTML = html;
  if (restoreFocus) {
    const replacement = Array.from(bodyEl.querySelectorAll("button[data-action]")).find(
      (button) => button.dataset.action === focused.dataset.action && button.dataset.arg === focused.dataset.arg,
    );
    focusLayerElement(replacement || bodyEl.querySelector(".gp-plan-center-primary button"));
  }
}

async function saveGamePlanFromActions() {
  if (typeof saveGamePlanSnapshot !== "function") return;
  await saveGamePlanSnapshot();
  _paRenderGamePlanPlanCenter();
}

async function saveGamePlanAsNewFromActions() {
  if (typeof saveGamePlanSnapshotAsNew !== "function") return;
  await saveGamePlanSnapshotAsNew();
  _paRenderGamePlanPlanCenter();
}

async function loadGamePlanSnapshotFromActions(snapshotId) {
  if (typeof _gpLoadSnapshot !== "function") return;
  await _gpLoadSnapshot(snapshotId);
  _paRenderGamePlanPlanCenter();
}

async function renameGamePlanSnapshotFromActions(snapshotId) {
  if (typeof _gpLoadAllSnapshots !== "function" || typeof _gpSaveAllSnapshots !== "function") return;
  const key = typeof _gpActiveOpponentKey === "function" ? _gpActiveOpponentKey() : "__unassigned__";
  const original = (_gpLoadAllSnapshots()[key] || []).find((item) => String(item?.id || "") === String(snapshotId));
  if (!original) return;
  const nextName = await showPrompt("Name this plan:", original.name || "", {
    title: "Rename Game Plan",
    iconName: "pencil",
    placeholder: "e.g. Base plan, blitz answers",
  });
  if (!nextName || !nextName.trim()) return;
  const all = _gpLoadAllSnapshots();
  const snapshot = (all[key] || []).find((item) => String(item?.id || "") === String(snapshotId));
  if (key !== _gpActiveOpponentKey() || JSON.stringify(snapshot) !== JSON.stringify(original)) {
    showToast("The saved plan changed. Open Saved Plans and try again.", { type: "warning" });
    return false;
  }
  snapshot.name = nextName.trim();
  snapshot.board = _gpPrepareBoardForSnapshot(snapshot.board, snapshot);
  if (!_gpConfirmPlanWrite(() => _gpSaveAllSnapshots(all), "The plan could not be renamed. Try again.")) return false;
  const board = typeof _gpEnsureBoard === "function" ? _gpEnsureBoard() : null;
  if (String(board?.activeSnapshotId || "") === String(snapshot.id) && typeof _gpSetActiveSnapshot === "function") {
    if (!_gpConfirmPlanWrite(() => _gpSetActiveSnapshot(snapshot, key), `The saved plan is now “${snapshot.name}”. Open it from Saved Plans to update the current board title.`)) {
      _paRenderGamePlanPlanCenter();
      return false;
    }
  }
  if (typeof recordArtifactModified === "function") recordArtifactModified("gameplan");
  showToast(`Renamed plan to “${snapshot.name}”`, { type: "success" });
  _paRenderGamePlanPlanCenter();
  return true;
}

async function deleteGamePlanSnapshotFromActions(snapshotId) {
  if (typeof _gpDeleteSnapshot !== "function") return;
  await _gpDeleteSnapshot(snapshotId);
  _paRenderGamePlanPlanCenter();
}

// ── Script "Load" submenu ─────────────────────────────────────────────────
function openScriptLoadView() {
  const titleEl = document.getElementById("pageActionsTitle");
  const bodyEl = document.getElementById("pageActionsBody");
  if (!bodyEl) return;
  if (titleEl) titleEl.textContent = "Load practice script";

  const scripts =
    typeof getActiveSavedScripts === "function" ? getActiveSavedScripts({ repair: false }) : [];
  const canShare = typeof canPublishTeamStream === "function" && canPublishTeamStream();

  let html =
    '<div class="page-actions-load-view"><button type="button" class="page-actions-back" data-action="pageActionsBack">← Back</button>';

  // Templates are a starting point, not a saved-script record. Keeping this
  // utility ahead of the library makes that distinction clear and prevents a
  // lone Day Templates row from appearing to be another saved practice.
  html += `
    <section class="page-actions-load-tools" aria-labelledby="scriptLoadToolsHeading">
      <div id="scriptLoadToolsHeading" class="page-actions-list-label">Start from a template</div>
      <button type="button" class="page-actions-extra__item page-actions-load-template" data-action="openScriptDayTemplatesFromActions">
        <span aria-hidden="true">${communicationIcon("folder")}</span><span><strong>Day Templates</strong><small>Start a practice from a reusable plan</small></span>
      </button>
    </section>`;

  if (!scripts.length) {
    html +=
      '<div class="page-actions-empty">No saved scripts yet. Use Save to add a script.</div>';
  } else {
    html += '<div class="page-actions-list">';
    scripts.forEach((savedScript) => {
      const stats =
        typeof getSavedScriptStats === "function"
          ? getSavedScriptStats(savedScript)
          : {};
      const metaParts = [];
      if (stats.dateStr || savedScript.date) {
        metaParts.push(escapeHtml(stats.dateStr || savedScript.date));
      }
      if (stats.playCount != null) metaParts.push(`${stats.playCount} plays`);
      if (stats.periodCount) metaParts.push(`${stats.periodCount} periods`);
      const scriptId = escapeAttr(String(savedScript.id));
      const scriptName = savedScript.name || "Untitled";
      const load = `<button type="button" class="page-actions-list__item" data-action="loadScriptFromActions" data-arg="${scriptId}">
        <span class="page-actions-list__title">${escapeHtml(scriptName)}</span>
        <span class="page-actions-list__meta">${metaParts.join(" • ")}</span>
      </button>`;
      html += canShare && savedScript.id != null && !savedScript.deletedAt
        ? `<div class="page-actions-script-row">${load}<button type="button" class="btn btn-secondary btn-sm"
          data-action="shareSavedPracticeToBulletin" data-arg="${scriptId}" aria-label="Share ${escapeAttr(scriptName)} to Bulletin Board">Share</button></div>`
        : load;
    });
    html += "</div>";
  }

  html += "</div>";

  bodyEl.scrollTop = 0;
  bodyEl.innerHTML = html;
  focusLayerElement(bodyEl.querySelector(".page-actions-back"));
}

function loadScriptFromActions(id) {
  closePageActions();
  setTimeout(() => {
    if (typeof loadScript !== "function") return;
    const scripts =
      typeof getActiveSavedScripts === "function" ? getActiveSavedScripts() : [];
    const match = scripts.find((s) => String(s.id) === String(id));
    loadScript(match ? match.id : id);
  }, 60);
}

function openScriptDayTemplatesFromActions() {
  closePageActions();
  setTimeout(() => {
    if (typeof openScriptTemplatesMenu === "function") openScriptTemplatesMenu();
  }, 60);
}

let _wbSettingsModalReturn = null;

function _wbRestoreSettingsModalContent() {
  if (!_wbSettingsModalReturn || !_wbSettingsModalReturn.node) return;
  const { node, parent, nextSibling } = _wbSettingsModalReturn;
  if (parent && parent.isConnected) {
    parent.insertBefore(node, nextSibling && nextSibling.isConnected ? nextSibling : null);
  }
  _wbSettingsModalReturn = null;
}

function _wbOpenSettingsModal(title, node, opts = {}) {
  const overlay = document.getElementById("wbSettingsModal");
  const titleEl = document.getElementById("wbSettingsModalTitle");
  const bodyEl = document.getElementById("wbSettingsModalBody");
  if (!overlay || !titleEl || !bodyEl || !node) return;

  _wbRestoreSettingsModalContent();
  if (typeof closeAnchoredMenu === "function") {
    document
      .querySelectorAll(".tool-menu-wrap[data-anchored].open, .more-tools-wrap[data-anchored].open")
      .forEach((wrap) => closeAnchoredMenu(wrap));
  }

  _wbSettingsModalReturn = {
    node,
    parent: node.parentNode,
    nextSibling: node.nextSibling,
  };
  titleEl.textContent = title || "Settings";
  bodyEl.replaceChildren(node);
  if (opts.expandContent) {
    node.querySelectorAll(".collapsed").forEach((el) => el.classList.remove("collapsed"));
    node
      .querySelectorAll("[aria-expanded='false']")
      .forEach((el) => el.setAttribute("aria-expanded", "true"));
    node.querySelectorAll(".toggle-icon").forEach((el) => {
      el.textContent = "▼";
    });
  }
  overlay.hidden = false;
  overlay.removeAttribute("inert");
  overlay.setAttribute("aria-hidden", "false");
  overlay.classList.add("visible");
  openLayer(overlay, {
    exclusive: false,
    scrollElement: bodyEl,
    initialFocus: overlay.querySelector(".wb-settings-modal-close"),
    returnFocus: opts.returnFocus,
    onEscape: closeWbSettingsModal,
  });
}

function closeWbSettingsModal() {
  const overlay = document.getElementById("wbSettingsModal");
  if (!overlay) return;
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");
  overlay.hidden = true;
  _wbRestoreSettingsModalContent();
  closeLayer(overlay);
}

function openWbColorsModal({ returnFocus } = {}) {
  const panel = document.querySelector("#wbColorsMenuWrap .wb-appearance-popover");
  syncWristbandHeaderColorPicker();
  updateCardColorPicker();
  _wbOpenSettingsModal("Colors", panel, {
    returnFocus: returnFocus || document.querySelector('#wbColorsMenuWrap [data-action="openWbColorsModal"]'),
  });
}

// ── Wristband “Display Options” → modal ───────────────────────────────────────
function openWbDisplayPanel({ returnFocus } = {}) {
  const panel = document.querySelector(".display-options-panel.wb-display-panel");
  _wbOpenSettingsModal("Display Options", panel, { expandContent: true, returnFocus });
}

// ── Wristband “Sort & Organize” → modal ──────────────────────────────────────
function openWbSortPanel({ returnFocus } = {}) {
  const panel = document.querySelector(".wb-sort-panel");
  _wbOpenSettingsModal("Sort & Organize", panel, { expandContent: true, returnFocus });
}

// ── Display state readers (Phase 3: show current display state on the tile) ──
function _paScriptDisplayStatus() {
  const mode = document.querySelector(
    'input[name="scriptLayoutMode"]:checked',
  )?.value;
  return mode === "compact" ? "Compact view" : "Detailed view";
}

function _paCallsheetDisplayStatus() {
  let on = 0;
  let total = 0;
  CALLSHEET_CELL_FIELD_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      total += 1;
      if (el.checked) on += 1;
    }
  });
  if (!total) return "";
  const oneWord = document.getElementById("callsheetShowOneWordOnly")?.checked;
  return `${on} of ${total} fields${oneWord ? " · One Word" : ""}`;
}

function _paWristbandDisplayStatus() {
  const preset = document.querySelector(
    'input[name="wbDisplayPreset"]:checked',
  )?.value;
  const presetName = preset
    ? preset.charAt(0).toUpperCase() + preset.slice(1)
    : "Standard";
  const sel = document.getElementById("wbColorSchemeSelect");
  const scheme = sel && sel.value ? sel.options[sel.selectedIndex]?.text : "";
  return scheme ? `${presetName} · ${scheme}` : presetName;
}

// ── Command palette integration (Phase 5) ──────────────────────────────────
// Feed every hub verb into the universal command palette so typing
// "load" / "save" / "print" / "display" jumps straight to the action.
function getPageActionsCommandItems() {
  if (typeof PAGE_ACTIONS_CONFIG !== "object" || !PAGE_ACTIONS_CONFIG) {
    return [];
  }
  const activeKey = getActivePageActionsKey();
  const items = [];
  Object.keys(PAGE_ACTIONS_CONFIG).forEach((key) => {
    const config = PAGE_ACTIONS_CONFIG[key];
    (config.verbs || []).forEach((verb, index) => {
      items.push({
        kind: "Action",
        title: `${config.title}: ${verb.label}`,
        subtitle: `Jump to ${config.title} and ${verb.label.toLowerCase()}`,
        keywords: `${verb.label} ${config.title} ${key} actions hub ${verb.label.toLowerCase()}`,
        priority: (key === activeKey ? 12 : 42) + index,
        run: () => _runPageActionsCommand(key, verb),
      });
    });
  });
  return items;
}

function _runPageActionsCommand(key, verb) {
  _paCall("showTab", key);
  requestAnimationFrame(() => {
    _paRunVerb(verb, { openHubForKeptOpen: true });
  });
}

// ── Play library (Library button) ────────────────────────────────────────
// Toggles the active page's play library pane so it can be closed for more room
// and reopened to add plays. Script / Wristband / Game Plan each have a pane.
function openPlayLibrary() {
  const key = getActivePageActionsKey();
  const isMobile = document.body?.classList.contains("is-mobile-screen");
  if (key === "script") {
    // Phone run mode hides the entire library, even if the rail is expanded.
    if (isMobile && document.body.classList.contains("shell-phone") &&
        document.body.classList.contains("is-staff-mobile-shell")) {
      const panel = document.getElementById("script");
      const hidden = !document.getElementById("scriptPlayRail")?.getClientRects().length;
      if (hidden) {
        setMobileScriptEditMode(true, { focusCurrent: false });
        if (panel.dataset.controlsMode === "field") setScriptControlsMode("basic");
        if (panel.classList.contains("script-rail-collapsed")) toggleScriptPlayRail();
        const header = panel.querySelector(".script-sidebar-tabs");
        revealFilterControls(header, panel.querySelector(".coach-grid-library-find"));
        return;
      }
    }
    if (typeof toggleScriptPlayRail === "function") toggleScriptPlayRail();
  } else if (key === "wristband") {
    if (
      typeof isWristbandLandscapeLibraryRail === "function" &&
      isWristbandLandscapeLibraryRail() &&
      typeof toggleWristbandLibraryRail === "function"
    ) {
      // Staff tablet landscape keeps the source rail beside the builder;
      // toggle that rail instead of switching into the phone-only view state.
      toggleWristbandLibraryRail();
    } else if (isMobile && typeof setWristbandMobileView === "function") {
      setWristbandMobileView("library");
    } else if (typeof toggleWristbandLibraryRail === "function") {
      toggleWristbandLibraryRail();
    } else {
      _paToggleLibraryPane("wristband", "wb-library-collapsed");
    }
  } else if (key === "gameplan") {
    if (document.body.classList.contains("shell-phone") &&
        document.body.classList.contains("is-portrait-screen")) {
      const panel = document.getElementById("gameplan");
      const pane = document.getElementById("gpLibraryPane");
      if (!pane) return;
      panel.classList.remove("gp-library-collapsed");
      pane.setAttribute("aria-hidden", "false");
      pane.tabIndex = -1;
      pane.focus({ preventScroll: true });
      pane.scrollIntoView({ block: "start" });
      return;
    }
    _paToggleLibraryPane("gameplan", "gp-library-collapsed");
  } else if (typeof showToast === "function") {
    showToast("No play library on this page.");
  }
}

function _paToggleLibraryPane(panelId, collapsedClass) {
  const panel = document.getElementById(panelId);
  if (!panel) return;
  panel.classList.toggle(collapsedClass);
}
