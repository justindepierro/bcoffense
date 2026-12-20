/* =========================================================================
   Game Plan — box CRUD, selection, density, manage/reorder/hide/rename
   Split out of gameplan.js — see AGENTS.md for ownership map.
   ========================================================================= */

const GP_BUCKET_SORT_OPTIONS = [
  ["manual", "Manual order"],
  ["type", "Type"],
  ["formation", "Formation"],
  ["personnel", "Personnel"],
  ["basePlay", "Base Play"],
  ["hash", "Hash (L / M / R)"],
  ["down", "Down"],
  ["distance", "Distance"],
  ["situation", "Situation"],
  ["field", "Field Position"],
  ["play", "Play Name"],
];

function removeFromGamePlanBox(combined) {
  const ref = _gpParseBoxPlayArg(combined);
  if (!ref || !ref.boxId || !ref.sig) return;
  _gpUpdateBoard((board) => {
    const arr = board.assignments[ref.boxId] || [];
    const idx = _gpFindBoxPlayIndex(arr, ref.sig, ref.rawIdx);
    if (idx >= 0) arr.splice(idx, 1);
  });
  requestRenderGamePlan();
}

/* ----- Per-play flag toggles + send to wristband -------------------------
   data-arg uses _gpBuildBoxPlayArg() so duplicate/similar rows can carry
   the clicked assignment index as a tie-breaker.
   ----------------------------------------------------------------------- */
function toggleGamePlanPlayFlag(arg) {
  const ref = _gpParseBoxPlayArg(arg);
  if (!ref || !ref.boxId || !ref.sig || !ref.flag) return;
  const ok = _gpToggleFlag(ref.boxId, ref.sig, ref.flag, ref.rawIdx);
  if (!ok) return;
  requestRenderGamePlan();
  showToast(ref.flag === "wb" ? "Wristband flag toggled" : "JV flag toggled", {
    duration: 1200,
  });
}

function sendGamePlanToWristbandCard() {
  return pushGamePlanToWristband({ source: "marked", destination: "new" });
}

async function clearGamePlanBox(boxId) {
  if (!boxId) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()]);
  const label = _gpBoxLabel(boxId);
  const ok = await showConfirm(
    `Clear all plays from <strong>${escapeHtml(label)}</strong>?`,
    { title: "Clear Box", icon: "⨯", confirmText: "Clear", danger: true },
  );
  if (!ok) return;
  if (boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    showToast("The Game Plan changed. Review the current bucket before clearing it.", { type: "warning" });
    return;
  }
  _gpUpdateBoard((board) => {
    board.assignments[boxId] = [];
  });
  requestRenderGamePlan();
  showToast(`Cleared ${label}`, { type: "success" });
}

async function clearGamePlanBoard() {
  const ok = await showConfirm(
    "Remove every drafted play from every box for this opponent?",
    { title: "Clear Game Plan", icon: "🗑️", confirmText: "Clear All", danger: true },
  );
  if (!ok) return;
  _gpUpdateBoard((board) => {
    Object.keys(board.assignments).forEach((k) => { board.assignments[k] = []; });
  });
  requestRenderGamePlan();
  showToast("Game plan cleared", { type: "success" });
}

function _gpBoardHasResettableSetup(board) {
  if (!board || typeof board !== "object") return false;
  return (
    (Array.isArray(board.customBoxes) && board.customBoxes.length > 0) ||
    (board.targets && Object.keys(board.targets).length > 0) ||
    (board.notes && Object.keys(board.notes).length > 0) ||
    (board.sort && Object.keys(board.sort).length > 0) ||
    (Array.isArray(board.hiddenBoxes) && board.hiddenBoxes.length > 0) ||
    (Array.isArray(board.boxOrder) && board.boxOrder.length > 0) ||
    (board.boxLabels && Object.keys(board.boxLabels).length > 0) ||
    (board.boxMeta && Object.keys(board.boxMeta).length > 0) ||
    Boolean(board.wristbandAutoBoxId) ||
    Boolean(board.loadedWristband)
  );
}

async function resetCurrentGamePlan() {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const opponent = gw?.opponentName || "";
  const key = _gpActiveOpponentKey();
  const boards = _gpLoadBoards();
  const existingBoard = boards[key] || null;
  const draftedCount = existingBoard ? _gpAllAssignedSigs(existingBoard).size : 0;
  const hasBoardSetup = _gpBoardHasResettableSetup(existingBoard);
  const tagged = opponent ? getGamePlanTags()[opponent] || [] : [];
  const taggedCount = tagged.length;

  if (!opponent && draftedCount === 0 && !hasBoardSetup) {
    showToast("Select an opponent on the Dashboard first.", {
      duration: 3000,
      type: "warning",
    });
    return;
  }
  if (opponent && draftedCount === 0 && taggedCount === 0 && !hasBoardSetup) {
    showToast(`No current game plan selections for ${opponent}.`, {
      duration: 3000,
      type: "info",
    });
    return;
  }

  const label = opponent ? `vs ${opponent}` : "the unassigned board";
  const message =
    `Start from scratch for <strong>${escapeHtml(label)}</strong>? ` +
    `This removes ${taggedCount} Playbook selection${taggedCount === 1 ? "" : "s"} ` +
    `and resets ${draftedCount} drafted board play${draftedCount === 1 ? "" : "s"}, ` +
    "custom boxes, notes, targets, and flags.";
  const ok = await showConfirm(
    message,
    {
      title: "Reset Game Plan",
      icon: "🗑️",
      confirmText: "Reset",
      danger: true,
    },
  );
  if (!ok) return;

  const latestBoards = _gpLoadBoards();
  if (key !== _gpActiveOpponentKey() || JSON.stringify(latestBoards[key] || null) !== JSON.stringify(existingBoard) ||
    (opponent && JSON.stringify(getGamePlanTags()[opponent] || []) !== JSON.stringify(tagged))) {
    showToast("The current game plan changed. Review it before resetting.", { type: "warning" });
    return;
  }
  const remainingBoards = { ...latestBoards };
  delete remainingBoards[key];
  // Schedule sync only after the two local records agree.
  const localOnly = { skipCloudAutoPush: true };
  if (existingBoard && !_gpSaveBoards(remainingBoards, localOnly)) {
    showToast("Could not reset the game plan. Try again.", { type: "warning" });
    return;
  }
  let tagsCleared = false;
  let boardRestored = true;
  try {
    tagsCleared = !opponent || clearGamePlanTagsForOpponent(opponent) !== null;
  } finally {
    if (!tagsCleared && existingBoard) boardRestored = _gpSaveBoards(latestBoards, localOnly);
  }
  if (!tagsCleared) {
    showToast(boardRestored
      ? "Could not reset the game plan. Try again."
      : "Could not restore the board after the reset failed. Review the game plan before continuing.",
    { type: "warning" });
    return;
  }
  if (existingBoard) window.queueCloudAutoPush?.(STORAGE_KEYS.GAME_PLAN_BOARDS, "set");
  _gpSelected.clear();

  [
    "pbGamePlanFilter",
    "pbJvFilter",
    "scriptGamePlanFilter",
    "scriptJvFilter",
    "csPickerGamePlanFilter",
    "csPickerJvFilter",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.checked = false;
  });

  requestRenderGamePlan();
  if (typeof filterPlays === "function") filterPlays();
  else if (typeof renderPlaybook === "function") renderPlaybook();
  if (typeof renderAvailablePlays === "function") renderAvailablePlays();
  if (typeof populateCallSheetPlayList === "function") populateCallSheetPlayList();
  if (typeof requestRenderDashboard === "function") requestRenderDashboard();

  showToast(`Reset game plan ${label}`, { type: "success" });
}

/* -------------------------------------------------------------------------
   Library selection + filters
   ------------------------------------------------------------------------- */

function toggleGamePlanLibrarySelect(sig) {
  if (!sig) return;
  if (_gpSelected.has(sig)) _gpSelected.delete(sig);
  else _gpSelected.add(sig);
  if (!_gpRefreshPhoneSelection()) requestRenderGamePlan();
}

function updateGamePlanFilter(field, valueOrEvent) {
  if (!field) return;
  const booleanFields = typeof GP_BOOLEAN_FILTER_FIELDS !== "undefined"
    ? GP_BOOLEAN_FILTER_FIELDS
    : new Set(["hideAssigned", "onlyOpponentTagged", "filterBoxes"]);
  if (booleanFields.has(field)) {
    if (valueOrEvent && valueOrEvent.target) {
      _gpFilters[field] = !!valueOrEvent.target.checked;
    } else {
      _gpFilters[field] = !!valueOrEvent;
    }
  } else {
    _gpFilters[field] = valueOrEvent || "";
  }
  const debouncedFields = typeof GP_DEBOUNCED_FILTER_FIELDS !== "undefined"
    ? GP_DEBOUNCED_FILTER_FIELDS
    : new Set(["search"]);
  // Leave enough time for a complete search entry before rebuilding the
  // library. The previous 90ms cycle interrupted normal typing on touch.
  requestRenderGamePlan({ debounceMs: debouncedFields.has(field) ? 220 : 0 });
  if (!debouncedFields.has(field) && document.getElementById(`gpFilter-${field}`)) {
    revealGamePlanFilterAfterRender(`gpFilter-${field}`);
  }
}

function updateGamePlanMultiFilter(field, valueOrEvent) {
  if (!field || !valueOrEvent || !valueOrEvent.target) return;
  const value = String(valueOrEvent.target.dataset.value || "").trim();
  if (!value) return;
  const selected = new Set(
    typeof _gpFilterValueList === "function"
      ? _gpFilterValueList(_gpFilters[field])
      : [],
  );
  if (valueOrEvent.target.checked) selected.add(value);
  else selected.delete(value);
  _gpFilters[field] = [...selected];
  _gpOpenMultiFilter = field;
  requestRenderGamePlan();
}

function clearGamePlanMultiFilter(field) {
  if (!field || !(field in _gpFilters)) return;
  _gpFilters[field] = [];
  _gpOpenMultiFilter = field;
  requestRenderGamePlan();
}

function toggleGamePlanMultiFilterMenu(field) {
  if (!field) return;
  _gpOpenMultiFilter = _gpOpenMultiFilter === field ? "" : field;
  requestRenderGamePlan();
  revealGamePlanFilterAfterRender(`gpMultiFilter-${field}`, "#gpLibraryFilters .gp-multi-filter-menu");
}

function clearGamePlanFilters() {
  _gpFilters = {
    search: "", type: [], formation: "", personnel: [],
    basePlay: "", tempo: "",
    formationFamily: "", playFamily: "", playSubfamily: "", series: "",
    preferredDown: "", preferredDistance: "",
    preferredSituation: "", preferredFieldPosition: "", preferredHash: "",
    formTag1: "", formTag2: "", under: "", back: "",
    shift: "", motion: "", protection: "", lineCall: "",
    playName: "", playTag1: "", playTag2: "", oneWord: "",
    practiceFront: "", practiceDefense: "", practiceCoverage: "",
    practiceBlitz: "", practiceStunt: "",
    keyPlayer: "", keyPlayerName: "", constraint: "", hitChart: "",
    deadVs: "", opponent: "", notes: "",
    onlyOpponentTagged: false, hideAssigned: false, filterBoxes: false,
    density: _gpFilters.density, showProgress: _gpFilters.showProgress,
    goodVsMan: false, goodVsBear: false, goodVsOkie: false,
    showAdvanced: _gpFilters.showAdvanced, showFilters: _gpFilters.showFilters,
    spotlight: null,
  };
  _gpOpenMultiFilter = "";
  _gpSelected.clear();
  requestRenderGamePlan();
}

function toggleGamePlanMatchupFilter(field) {
  if (!field) return;
  if (!(field in _gpFilters)) return;
  _gpFilters[field] = !_gpFilters[field];
  requestRenderGamePlan();
}

/* -------------------------------------------------------------------------
   Click-to-assign (selected plays → chosen box)
   ------------------------------------------------------------------------- */

async function assignSelectedToGamePlanBox(trigger = document.activeElement) {
  if (_gpSelected.size === 0) {
    showToast("Check one or more plays in the library first.", { type: "warning" });
    return;
  }
  const sigs = Array.from(_gpSelected);
  return _gpChooseLibraryDestination(
    sigs, "Add to Box", `Add ${sigs.length} selected play${sigs.length === 1 ? "" : "s"} to which box?`,
    _gpEnsureBoard(), trigger,
  );
}

function _gpRestoreLibraryDestinationFocus(trigger) {
  if (trigger?.closest("#gpBulkSheetOverlay, .gp-library-bulk")) {
    const previousFocus = document.activeElement;
    const action = `[data-action="${CSS.escape(trigger.dataset.action)}"]`;
    // Unlocking the picker can restore a scrollbar and cross the breakpoint.
    requestAnimationFrame(() => {
      const root = document.getElementById("gameplan");
      const active = document.activeElement;
      if (!root?.classList.contains("active") || active === trigger) return;
      if (active !== previousFocus && active !== document.body) return;
      const target = [
        document.querySelector(`#gpBulkSheetOverlay.visible ${action}`),
        root.querySelector("#gpBulkSheetTrigger"),
        root.querySelector(`.gp-library-bulk ${action}`),
      ].find((control) => control?.getClientRects().length);
      if (!focusLayerElement(target)) focusLayerElement(root.querySelector("#gpLibrarySearch"));
    });
  } else if (trigger?.id && !trigger.isConnected) {
    focusLayerElement(document.getElementById(trigger.id));
  }
}

async function _gpChooseLibraryDestination(sigs, title, message, board, trigger) {
  const opponentKey = _gpActiveOpponentKey();
  const boardSnapshot = JSON.stringify(board);
  const sources = sigs.map(_gpFindPlayBySig);
  if (sources.some((play) => !play)) {
    showToast("The selected library plays changed. Review them before adding.", { type: "warning" });
    return;
  }
  const sourceSnapshot = JSON.stringify(sources);
  const choice = await showListPicker(
    message,
    _gpGetBoardBoxes(board).map((box) => ({ value: box.id, label: box.label })),
    { title, icon: "➕", returnFocus: trigger, modalClass: "gp-library-destination-picker" },
  );
  try {
    if (!choice) return;
    if (_gpShowBulkSheet) {
      document.querySelector("#gpBulkSheetOverlay .gp-bulk-close")?.focus({ preventScroll: true });
    }
    if (_gpActiveOpponentKey() !== opponentKey || JSON.stringify(_gpEnsureBoard()) !== boardSnapshot) {
      showToast("The Game Plan changed. Open the box picker again.", { type: "warning" });
      return;
    }
    if (JSON.stringify(sigs.map(_gpFindPlayBySig)) !== sourceSnapshot) {
      showToast("The selected library plays changed. Review them before adding.", { type: "warning" });
      return;
    }
    _gpAddSigsToBox(sigs, choice, { boardWide: true });
  } finally {
    if (!choice || !_gpShowBulkSheet) _gpRestoreLibraryDestinationFocus(trigger);
  }
}

async function deleteGamePlanBox(boxId) {
  const board = _gpEnsureBoard();
  const box = board.customBoxes.find((item) => item.id === boxId);
  if (!box) return;
  const boardState = JSON.stringify([_gpActiveOpponentKey(), board]);
  const ok = await showConfirm(
    `Delete custom box <strong>${escapeHtml(box.label)}</strong> and discard its plays?`,
    { title: "Delete Box", icon: "🗑️", confirmText: "Delete", danger: true },
  );
  if (!ok) return;
  if (boardState !== JSON.stringify([_gpActiveOpponentKey(), _gpEnsureBoard()])) {
    showToast("The Game Plan changed. Review the current bucket before deleting it.", { type: "warning" });
    return;
  }
  _gpUpdateBoard((b) => {
    b.customBoxes = b.customBoxes.filter((item) => item.id !== boxId);
    [b.assignments, b.targets, b.notes, b.sort, b.boxLabels, b.boxMeta].forEach((record) => {
      if (record) delete record[boxId];
    });
    b.collapsed = b.collapsed.filter((id) => id !== boxId);
    b.hiddenBoxes = b.hiddenBoxes.filter((id) => id !== boxId);
    b.boxOrder = b.boxOrder.filter((id) => id !== boxId);
  });
  requestRenderGamePlan();
}

/* -------------------------------------------------------------------------
   Variety stats modal
   ------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------
   Box collapse / targets / density / move / holding auto-route
   ------------------------------------------------------------------------- */

function isGamePlanLandscapeLibraryRail() {
  const body = document.body;
  return Boolean(
    body &&
      body.classList.contains("shell-tablet") &&
      body.classList.contains("is-mobile-screen") &&
      body.classList.contains("is-staff-mobile-shell") &&
      body.classList.contains("is-landscape-screen"),
  );
}

function _gpSyncLibraryRailState(root) {
  if (!root) return;
  const collapsed = root.classList.contains("gp-library-collapsed");
  const isTabletRail = isGamePlanLandscapeLibraryRail();
  const pane = document.getElementById("gpLibraryPane");
  const toggle = document.getElementById("gpLibraryRailToggle");

  root.classList.toggle("gp-tablet-library-collapsed", isTabletRail && collapsed);
  pane?.setAttribute("aria-hidden", collapsed ? "true" : "false");
  toggle?.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const label = toggle?.querySelector(".gp-library-rail-toggle-label");
  if (label) label.textContent = collapsed ? "Show Library" : "Hide Library";
}

// The visible tablet control shares the existing gp-library-collapsed class
// with Page Actions, so either entry point reclaims board space consistently.
function toggleGamePlanLibraryRail(source = "") {
  const root = document.getElementById("gameplan");
  if (!root) return;
  const collapsed = !root.classList.contains("gp-library-collapsed");
  root.classList.toggle("gp-library-collapsed", collapsed);
  _gpSyncLibraryRailState(root);

  // Hiding a rail must not strand focus on its now-hidden close control.
  if (collapsed && source === "close") {
    requestAnimationFrame(() => {
      document.getElementById("gpLibraryRailToggle")?.focus({ preventScroll: true });
    });
  }
}

function toggleGamePlanBoxMore(boxId) {
  if (!boxId) return;
  _gpOpenBoxMoreId = _gpOpenBoxMoreId === boxId ? "" : boxId;
  requestRenderGamePlan();
}

function closeGamePlanBoxMore(options = {}) {
  const previousBoxId = _gpOpenBoxMoreId;
  if (!previousBoxId) return;
  _gpOpenBoxMoreId = "";
  requestRenderGamePlan();
  if (options.returnFocus === false) return;
  requestAnimationFrame(() => {
    document.getElementById(_gpBoxMoreToggleId(previousBoxId))?.focus({ preventScroll: true });
  });
}

function toggleGamePlanBoxCollapse(boxId) {
  if (!boxId) return;
  if (_gpOpenBoxMoreId === boxId) _gpOpenBoxMoreId = "";
  _gpUpdateBoard((board) => {
    if (!Array.isArray(board.collapsed)) board.collapsed = [];
    const idx = board.collapsed.indexOf(boxId);
    if (idx >= 0) board.collapsed.splice(idx, 1);
    else board.collapsed.push(boxId);
  });
  requestRenderGamePlan();
}

function expandAllGamePlanBoxes() {
  _gpUpdateBoard((board) => { board.collapsed = []; });
  requestRenderGamePlan();
}

function collapseAllGamePlanBoxes() {
  _gpUpdateBoard((board) => {
    const allIds = [
      GP_HOLDING_ID,
      ...GP_DEFAULT_BOXES.map((b) => b.id),
      ...(board.customBoxes || []).map((b) => b.id),
    ];
    board.collapsed = allIds.slice();
  });
  requestRenderGamePlan();
}

async function setGamePlanBoxTarget(boxId) {
  if (!boxId) return;
  const board = _gpEnsureBoard();
  const current = Number(board.targets && board.targets[boxId]) || 0;
  const value = await showPrompt(
    `Set target play count for this box.\nLeave blank or 0 to clear.`,
    current > 0 ? String(current) : "",
    { title: "Box Target", icon: "🎯", placeholder: "e.g. 12" },
  );
  if (value === null) return;
  const num = Math.max(0, Math.floor(Number(value) || 0));
  _gpUpdateBoard((b) => {
    if (!b.targets || typeof b.targets !== "object") b.targets = {};
    if (num > 0) b.targets[boxId] = num;
    else delete b.targets[boxId];
  });
  requestRenderGamePlan();
}

function cycleGamePlanDensity() {
  const order = ["comfortable", "compact", "detail"];
  const idx = order.indexOf(_gpFilters.density || "comfortable");
  _gpFilters.density = order[(idx + 1) % order.length];
  requestRenderGamePlan();
  showToast(`Density: ${_gpFilters.density}`, { duration: 1200 });
}

async function moveGamePlanPlay(combined) {
  const ref = _gpParseBoxPlayArg(combined);
  if (!ref || !ref.boxId || !ref.sig) return;
  const fromBoxId = ref.boxId;
  const opponentKey = _gpActiveOpponentKey();
  const board = _gpEnsureBoard();
  const play = _gpFindBoxPlay(board.assignments[fromBoxId], ref.sig, ref.rawIdx);
  if (!play) return;
  const identity = _gpAssignmentIdentity(play);
  const choices = _gpGetBoardBoxes(board, { includeHolding: true })
    .filter((b) => b.id !== fromBoxId)
    .map((b) => ({ value: b.id, label: b.label }));
  if (choices.length === 0) return;
  const dest = await showListPicker(
    "Move this play to which box?",
    choices,
    { title: "Move Play", icon: "↔" },
  );
  if (!dest) return;
  const current = _gpEnsureBoard();
  const source = current.assignments[fromBoxId] || [];
  const currentIndex = _gpAssignmentIdentity(source[ref.rawIdx]) === identity
    ? ref.rawIdx
    : source.findIndex((entry) => _gpAssignmentIdentity(entry) === identity);
  if (_gpActiveOpponentKey() !== opponentKey || currentIndex < 0 || !Array.isArray(current.assignments[dest])) {
    showToast("The Game Plan call or destination changed. Reopen Move Play.", { type: "warning" });
    return;
  }
  _gpMoveBetweenBoxes(fromBoxId, dest, ref.sig, currentIndex);
}
function autoRouteHoldingBox() {
  const board = _gpEnsureBoard();
  const holding = (board.assignments[GP_HOLDING_ID] || []).slice();
  if (holding.length === 0) {
    showToast("Holding is empty.", { duration: 1500 });
    return;
  }
  let routed = 0;
  let leftBehind = 0;
  const saved = _gpUpdateBoard((b) => {
    const stillHolding = [];
    holding.forEach((play) => {
      const destination = _gpAutoDestinationForPlay(play, b);
      if (destination !== GP_HOLDING_ID) {
        if (!Array.isArray(b.assignments[destination])) {
          b.assignments[destination] = [];
        }
        const exists = b.assignments[destination]
          .some((p) => _gpAssignmentIdentity(p) === _gpAssignmentIdentity(play));
        if (!exists) {
          b.assignments[destination].push(play);
          _gpRecordPlacement(b, destination, play, "Automatic · " + _gpRouteReason(b, destination, play), GP_HOLDING_ID);
          routed += 1;
        } else {
          stillHolding.push(play);
          leftBehind += 1;
        }
      } else {
        stillHolding.push(play);
        leftBehind += 1;
      }
    });
    b.assignments[GP_HOLDING_ID] = stillHolding;
  });
  if (!saved) {
    showToast("Could not save the Holding changes. Try Auto-route again.", { type: "warning" });
    return;
  }
  if (routed === 0) {
    showToast("No plays moved from Holding.", { type: "warning" });
    return;
  }
  requestRenderGamePlan();
  showToast(
    `Routed ${routed} play${routed === 1 ? "" : "s"} from Holding${leftBehind > 0 ? ` (${leftBehind} stayed)` : ""}`,
    { type: "success" },
  );
}

/* -------------------------------------------------------------------------
   Library bulk actions
   ------------------------------------------------------------------------- */

function gpSelectAllVisible() {
  const board = _gpEnsureBoard();
  _gpFilteredLibrary(board).forEach((p) => _gpSelected.add(_gpLibraryKey(p)));
  if (!_gpRefreshPhoneSelection()) requestRenderGamePlan();
}

function gpClearLibrarySelection() {
  _gpSelected.clear();
  if (!_gpRefreshPhoneSelection()) requestRenderGamePlan();
}

function gpInvertVisibleSelection() {
  const board = _gpEnsureBoard();
  _gpFilteredLibrary(board).forEach((p) => {
    const sig = _gpLibraryKey(p);
    if (_gpSelected.has(sig)) _gpSelected.delete(sig);
    else _gpSelected.add(sig);
  });
  if (!_gpRefreshPhoneSelection()) requestRenderGamePlan();
}

async function gpAddAllVisibleToBox(trigger = document.activeElement) {
  const board = _gpEnsureBoard();
  const filtered = _gpFilteredLibrary(board);
  if (filtered.length === 0) {
    showToast("No visible plays to add.", { type: "warning" });
    return;
  }
  return _gpChooseLibraryDestination(
    filtered.map((play) => _gpLibraryKey(play)),
    "Add Visible to Box",
    `Add all ${filtered.length} visible play${filtered.length === 1 ? "" : "s"} to which box?`,
    board,
    trigger,
  );
}

/* -------------------------------------------------------------------------
   Add a play directly to a box (filtered library picker)
   ------------------------------------------------------------------------- */

async function addPlayToGamePlanBox(boxId) {
  if (!boxId || !Array.isArray(plays)) return;
  const board = _gpEnsureBoard();
  // Pick only plays not already anywhere on the board (personnel variants stay selectable)
  const onBoard = _gpAllAssignedIdentities(board);
  const candidates = plays.filter((p) => !onBoard.has(_gpAssignmentIdentity(p)));
  if (candidates.length === 0) {
    showToast("Every play is already on the game plan.", { type: "info" });
    return;
  }
  const items = candidates.map((p) => {
    const sig = _gpLibraryKey(p);
    const label = [p.type, p.formation, p.personnel, p.play].filter(Boolean).join(" • ");
    return { value: sig, label };
  });
  const choice = await showListPicker(
    `Pick a play to add to ${boxId}:`,
    items,
    { title: "Add Play", icon: "➕" },
  );
  if (!choice) return;
  _gpAddSigsToBox([choice], boxId, { boardWide: true });
}

/* -------------------------------------------------------------------------
   Per-box matching rules (criteria + Call Sheet target)
   ------------------------------------------------------------------------- */

function _gpFormatBoxMetaSummary(meta) {
  const parts = [];
  if (!meta || !meta.criteria) return "";
  const c = meta.criteria;
  if (c.down.length) parts.push(`Down ${c.down.join("/")}`);
  if (c.distance.length) parts.push(c.distance.join("/"));
  if (c.situation.length) parts.push(c.situation.join("/"));
  if (c.fieldPosition.length) parts.push(c.fieldPosition.join("/"));
  if (c.type.length) parts.push(c.type.join("/"));
  if (c.coverage.length) parts.push(c.coverage.join("/"));
  if (c.keyPlayer && c.keyPlayer.trim()) parts.push(`KP: ${c.keyPlayer.trim()}`);
  if (c.keyword && c.keyword.trim()) parts.push(`Text: ${c.keyword.trim()}`);
  if (meta.callSheetCategoryId) {
    const cat = (typeof CALLSHEET_CATEGORIES !== "undefined")
      ? CALLSHEET_CATEGORIES.find((x) => x.id === meta.callSheetCategoryId) : null;
    const dn = cat && typeof getCategoryDisplayName === "function"
      ? getCategoryDisplayName(cat) : meta.callSheetCategoryId;
    parts.push(`→ ${dn}`);
  }
  return parts.join(", ") || "(none)";
}
/* -------------------------------------------------------------------------
   Per-box note + sort
   ------------------------------------------------------------------------- */

async function editGamePlanBoxNote(boxId) {
  if (!boxId) return;
  const board = _gpEnsureBoard();
  const current = (board.notes && board.notes[boxId]) || "";
  const next = await showPrompt(
    "Box note (visible above the plays). Leave blank to clear.",
    current,
    { title: "Box Note", icon: "📝", placeholder: "e.g. Hit deep when they walk down the safety" },
  );
  if (next === null) return;
  _gpUpdateBoard((b) => {
    if (!b.notes) b.notes = {};
    if (!next || !next.trim()) delete b.notes[boxId];
    else b.notes[boxId] = next.trim();
  });
  requestRenderGamePlan();
}

function setGamePlanBoxSort(boxId, mode) {
  if (!boxId) return;
  _gpUpdateBoard((b) => {
    if (!b.sort) b.sort = {};
    if (!mode || mode === "manual") delete b.sort[boxId];
    else b.sort[boxId] = mode;
  });
  requestRenderGamePlan();
}

function openGamePlanSortAllBuckets() {
  const existing = document.getElementById("gpSortAllBucketsOverlay");
  if (existing?.classList.contains("visible")) return;
  existing?.remove();
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const board = _gpEnsureBoard();
  const boxes = _gpGetBoardBoxes(board, { includeHidden: true });
  const currentModes = new Set(boxes.map((box) => (board.sort && board.sort[box.id]) || "manual"));
  const selected = currentModes.size === 1 ? [...currentModes][0] : "manual";
  const overlay = document.createElement("div");
  overlay.id = "gpSortAllBucketsOverlay";
  overlay.className = "custom-modal-overlay gp-modal-layer gp-sort-all-overlay";
  overlay.innerHTML = `
    <div class="custom-modal gp-legacy-modal gp-sort-all-modal" role="dialog" aria-modal="true" aria-labelledby="gpSortAllBucketsTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">↕️</span>
        <h3 class="custom-modal-title" id="gpSortAllBucketsTitle">Sort All Buckets</h3>
        <button type="button" class="btn gp-legacy-modal-close" data-gp-sort-close aria-label="Close sort all buckets">×</button>
      </div>
      <div class="custom-modal-body gp-modal-scroll gp-sort-all-body">
        <p>Choose one order for every Game Plan bucket, including custom and hidden buckets. Manual restores each bucket’s drag order.</p>
        <label class="modal-field-label" for="gpSortAllBucketsSelect">Sort every bucket by</label>
        <select id="gpSortAllBucketsSelect" class="modal-field-input">
          ${GP_BUCKET_SORT_OPTIONS.map(([value, label]) => `<option value="${value}" ${selected === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </div>
      <div class="custom-modal-actions">
        <button type="button" class="btn custom-modal-btn custom-modal-cancel">Cancel</button>
        <button type="button" class="btn btn-primary custom-modal-btn">Apply to All</button>
      </div>
    </div>`;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (typeof closeLayer === "function") closeLayer("gpSortAllBucketsOverlay");
    else if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    overlay.inert = true;
    overlay.setAttribute("aria-hidden", "true");
    overlay.classList.remove("visible");
    setTimeout(() => overlay.remove(), 180);
  };
  overlay.querySelector(".custom-modal-cancel")?.addEventListener("click", close);
  overlay.querySelector("[data-gp-sort-close]")?.addEventListener("click", close);
  overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
  overlay.querySelector(".btn-primary")?.addEventListener("click", () => {
    applyGamePlanSortAllBuckets(overlay.querySelector("#gpSortAllBucketsSelect")?.value || "manual");
    close();
  });
  document.body.appendChild(overlay);
  overlay.classList.add("visible");
  const closeButton = overlay.querySelector("[data-gp-sort-close]");
  const managed = typeof openLayer === "function" && openLayer(overlay, {
      id: "gpSortAllBucketsOverlay",
      scrollElement: overlay.querySelector(".gp-sort-all-body") || overlay,
      blocking: true,
      safeArea: true,
      initialFocus: closeButton || overlay.querySelector(".gp-sort-all-modal") || overlay,
      onEscape: close,
      returnFocus,
    });
  if (!managed && typeof trapFocus === "function") {
    trapFocus(overlay);
    closeButton?.focus();
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    });
  }
}

function applyGamePlanSortAllBuckets(mode) {
  const allowed = new Set(GP_BUCKET_SORT_OPTIONS.map(([value]) => value));
  const nextMode = allowed.has(mode) ? mode : "manual";
  _gpUpdateBoard((board) => {
    const nextSort = {};
    _gpGetBoardBoxes(board, { includeHidden: true }).forEach((box) => {
      if (nextMode !== "manual") nextSort[box.id] = nextMode;
    });
    board.sort = nextSort;
  });
  requestRenderGamePlan();
  const label = GP_BUCKET_SORT_OPTIONS.find(([value]) => value === nextMode)?.[1] || "Manual order";
  showToast(`All buckets sorted by ${label}`, { type: "success" });
}

/* -------------------------------------------------------------------------
   Reorder within box (button arrows)
   ------------------------------------------------------------------------- */

function moveGamePlanPlayUp(combined) {
  _gpNudgeBoxPlay(combined, -1);
}

function moveGamePlanPlayDown(combined) {
  _gpNudgeBoxPlay(combined, 1);
}

function _gpNudgeBoxPlay(combined, delta) {
  const ref = _gpParseBoxPlayArg(combined);
  if (!ref || !ref.boxId || !ref.sig) return;
  _gpUpdateBoard((board) => {
    const arr = board.assignments[ref.boxId] || [];
    const idx = _gpFindBoxPlayIndex(arr, ref.sig, ref.rawIdx);
    if (idx < 0) return;
    const next = idx + delta;
    if (next < 0 || next >= arr.length) return;
    [arr[idx], arr[next]] = [arr[next], arr[idx]];
    if (!board.sort) board.sort = {};
    board.sort[ref.boxId] = "manual";
  });
  requestRenderGamePlan();
}

async function openGamePlanPersonnelVariant(combined) {
  const ref = _gpParseBoxPlayArg(combined);
  if (!ref?.boxId || !ref.sig) return;
  const board = _gpEnsureBoard();
  const list = board.assignments?.[ref.boxId] || [];
  const index = _gpFindBoxPlayIndex(list, ref.sig, ref.rawIdx);
  const boardPlay = index >= 0 ? list[index] : null;
  if (!boardPlay) return;
  const source = resolveWorkflowPlay(boardPlay) || boardPlay;
  const options = typeof getPlayPersonnelOptions === "function" ? getPlayPersonnelOptions(source) : [];
  const current = String(boardPlay.personnelVariantId || "base").trim() || "base";
  const customPersonnel = String(boardPlay.gamePlanPersonnelOverride || "").trim();
  const choices = options.map((option) => ({
    value: option.id,
    label: `${getPersonnelEmoji(option.personnel)} ${option.personnel}${option.isBase ? " · Primary" : ""}`,
  }));
  choices.push({ value: "__custom__", label: "✎ Use custom Game Plan-only personnel" });
  if (customPersonnel) choices.push({ value: "__clear_custom__", label: "↺ Restore approved personnel" });
  const opponent = _gpActiveOpponentKey();
  const user = getCurrentAuthUser();
  const version = JSON.stringify([list, source]);
  const stillCurrent = () => {
    const currentList = _gpLoadBoards()[opponent]?.assignments?.[ref.boxId];
    const latest = resolveWorkflowPlay(boardPlay) || boardPlay;
    if (user === getCurrentAuthUser() && opponent === _gpActiveOpponentKey() &&
        version === JSON.stringify([currentList, latest])) return true;
    showToast("This Game Plan call changed. Reopen it to review personnel.", { type: "warning" });
    return false;
  };
  const withdrawn = current !== "base" && !options.some((option) => option.id === current);
  const selected = await showListPicker(
    (withdrawn ? "This saved package is no longer approved. " : "") +
      "Choose an approved package or enter a Game Plan-only personnel label. Neither choice changes the master play or the approved team list.",
    choices,
    { title: "Game Plan Personnel", icon: "👥", selectedValue: current },
  );
  if (!selected || !stillCurrent()) return;
  if (selected === "__custom__") {
    const value = await showPrompt("Personnel label for this Game Plan call only:", customPersonnel || String(boardPlay.personnel || ""), { title: "Custom Game Plan Personnel", icon: "👥" });
    if (!value?.trim() || !stillCurrent()) return;
    _gpUpdateBoard((nextBoard) => {
      const nextList = nextBoard.assignments?.[ref.boxId] || [];
      const nextIndex = _gpFindBoxPlayIndex(nextList, ref.sig, ref.rawIdx);
      if (nextIndex >= 0) nextList[nextIndex].gamePlanPersonnelOverride = value.trim();
    });
    requestRenderGamePlan();
    showToast(`Using ${value.trim()} for this Game Plan call only.`, { type: "success" });
    return;
  }
  if (selected === "__clear_custom__") {
    _gpUpdateBoard((nextBoard) => {
      const nextList = nextBoard.assignments?.[ref.boxId] || [];
      const nextIndex = _gpFindBoxPlayIndex(nextList, ref.sig, ref.rawIdx);
      if (nextIndex >= 0) delete nextList[nextIndex].gamePlanPersonnelOverride;
    });
    requestRenderGamePlan();
    showToast("Restored approved personnel for this Game Plan call.", { type: "success" });
    return;
  }
  if (!options.some((option) => option.id === selected)) return;
  const selectedIdentity = _gpAssignmentIdentity({ ...boardPlay, personnelVariantId: selected });
  const hasExactDuplicate = list.some((candidate, candidateIndex) =>
    candidateIndex !== index && _gpAssignmentIdentity(candidate) === selectedIdentity,
  );
  if (hasExactDuplicate) {
    showToast("That personnel version is already in this box. Choose a different approved variant.", {
      type: "warning",
      duration: 3500,
    });
    return;
  }
  _gpUpdateBoard((nextBoard) => {
    const nextList = nextBoard.assignments?.[ref.boxId] || [];
    const nextIndex = _gpFindBoxPlayIndex(nextList, ref.sig, ref.rawIdx);
    if (nextIndex < 0) return;
    const play = nextList[nextIndex];
    delete play.gamePlanPersonnelOverride;
    if (selected !== _gpAssignmentVariantId(play)) {
      delete play.wristbandNumber;
      delete play.wristbandLinkId;
    }
    if (selected === "base") delete play.personnelVariantId;
    else play.personnelVariantId = selected;
    if (source !== boardPlay) nextList[nextIndex] = _gpRefreshedAssignment(play, source) || play;
  });
  requestRenderGamePlan();
  const choice = options.find((option) => option.id === selected);
  showToast(selected === "base" ? "Using primary personnel for this Game Plan call." : `Using ${choice?.personnel || "selected"} for this Game Plan call.`, { type: "success" });
}

async function openGamePlanDuplicatePersonnelVariant(boxId, sig) {
  if (!boxId || !sig) return;
  const board = _gpEnsureBoard();
  const list = board.assignments?.[boxId] || [];
  const source = _gpFindPlayBySig(sig);
  if (!source) return;
  const options = typeof getPlayPersonnelOptions === "function" ? getPlayPersonnelOptions(source) : [];
  const usedVariantIds = new Set(list
    .filter((play) => samePlayRef(play, source))
    .map((play) => _gpAssignmentVariantId(play)));
  const available = options.filter((option) => !usedVariantIds.has(String(option.id || "base")));
  if (!available.length) {
    showToast("Every approved personnel version of this call is already in this box.", {
      type: "info",
      duration: 3500,
    });
    return;
  }
  const selected = await showListPicker(
    "The primary call is already here. Choose a different approved personnel version to add alongside it.",
    available.map((option) => ({
      value: option.id,
      label: `${getPersonnelEmoji(option.personnel)} ${option.personnel}${option.isBase ? " · Primary" : " · Variant"}`,
    })),
    { title: "Add Personnel Variant", icon: "👥" },
  );
  if (!selected) return;
  _gpUpdateBoard((nextBoard) => {
    if (!Array.isArray(nextBoard.assignments?.[boxId])) return;
    const nextList = nextBoard.assignments[boxId];
    const chosenIdentity = _gpAssignmentIdentity({ ...source, personnelVariantId: selected });
    if (nextList.some((play) => _gpAssignmentIdentity(play) === chosenIdentity)) return;
    const copy = typeof copyPlayWithSourceIdentity === "function"
      ? copyPlayWithSourceIdentity(source)
      : { ...source };
    if (selected === "base") delete copy.personnelVariantId;
    else copy.personnelVariantId = selected;
    nextList.push(copy);
    _gpRecordPlacement(nextBoard, boxId, copy, "Manual · Personnel version");
  });
  requestRenderGamePlan();
  const choice = available.find((option) => option.id === selected);
  showToast(`Added ${choice?.personnel || "selected"} version alongside the primary call.`, {
    type: "success",
  });
}

function _gpClosePersonnelVariantsPicker(options = {}) {
  const overlay = document.getElementById("gpPersonnelVariantsPickerOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") {
    closeLayer("gpPersonnelVariantsPickerOverlay", {
      returnFocus: options.returnFocus !== false,
    });
  }
  overlay.classList.remove("visible");
  if (options.immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}

function _gpOpenPersonnelVariantsPicker(choices) {
  return new Promise((resolve) => {
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Replacement is the one path that intentionally does not send focus
    // back to the previous picker while its successor is being mounted.
    _gpClosePersonnelVariantsPicker({ returnFocus: false, immediate: true });
    const overlay = document.createElement("div");
    overlay.id = "gpPersonnelVariantsPickerOverlay";
    overlay.className = "custom-modal-overlay gp-modal-layer gp-personnel-variants-picker-overlay";
    const choiceHtml = choices.map((option) => {
      const label = `${getPersonnelEmoji(option.personnel) || "●"} ${option.personnel || "Primary"}`;
      const detail = option.isBase ? "Primary version" : "Approved variant";
      return `<label class="gp-personnel-variants-picker-choice">
        <input type="checkbox" value="${escapeHtml(String(option.id || "base"))}" />
        <span><strong>${escapeHtml(label)}</strong><small>${detail}</small></span>
      </label>`;
    }).join("");
    overlay.innerHTML = `<div class="custom-modal gp-legacy-modal gp-personnel-variants-picker" role="dialog" aria-modal="true" aria-labelledby="gpPersonnelVariantsPickerTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">👥</span>
        <h3 class="custom-modal-title" id="gpPersonnelVariantsPickerTitle">Add Personnel Versions</h3>
        <button type="button" class="btn gp-legacy-modal-close" data-gp-personnel-close aria-label="Close personnel variants">×</button>
      </div>
      <div class="custom-modal-body gp-modal-scroll gp-personnel-variants-picker-body">
        <p class="gp-personnel-variants-picker-intro">Choose the approved personnel versions to add alongside this call. Versions already in this box are not shown.</p>
        <div class="gp-personnel-variants-picker-list">${choiceHtml}</div>
      </div>
      <div class="custom-modal-actions">
        <span class="gp-personnel-variants-picker-count" aria-live="polite">No versions selected</span>
        <button type="button" class="btn" data-action="cancel">Cancel</button>
        <button type="button" class="btn btn-primary" data-action="add" disabled>Add selected</button>
      </div>
    </div>`;
    let finished = false;
    const finish = (selected) => {
      if (finished) return;
      finished = true;
      _gpClosePersonnelVariantsPicker();
      resolve(selected);
    };
    const updateSelection = () => {
      const selected = [...overlay.querySelectorAll('input[type="checkbox"]:checked')];
      const addButton = overlay.querySelector('[data-action="add"]');
      const count = overlay.querySelector(".gp-personnel-variants-picker-count");
      if (addButton) addButton.disabled = selected.length === 0;
      if (count) count.textContent = selected.length
        ? `${selected.length} version${selected.length === 1 ? "" : "s"} selected`
        : "No versions selected";
    };
    overlay.addEventListener("change", updateSelection);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay || event.target.closest("[data-gp-personnel-close]") || event.target.closest('[data-action="cancel"]')) {
        event.preventDefault();
        event.stopPropagation();
        finish([]);
        return;
      }
      if (event.target.closest('[data-action="add"]')) {
        event.preventDefault();
        event.stopPropagation();
        finish([...overlay.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value));
      }
    });
    document.body.appendChild(overlay);
    overlay.classList.add("visible");
    const closeButton = overlay.querySelector("[data-gp-personnel-close]");
    const managed = typeof openLayer === "function" && openLayer(overlay, {
        id: "gpPersonnelVariantsPickerOverlay",
        scrollElement: overlay.querySelector(".gp-personnel-variants-picker-body") || overlay,
        blocking: true,
        safeArea: true,
        initialFocus: closeButton || overlay.querySelector(".gp-personnel-variants-picker") || overlay,
        onEscape: () => finish([]),
        returnFocus,
      });
    if (!managed) {
      if (typeof trapFocus === "function") trapFocus(overlay);
      closeButton?.focus();
      overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finish([]);
        }
      });
    }
  });
}

async function openGamePlanPersonnelVariantsPicker(combined) {
  const ref = _gpParseBoxPlayArg(combined);
  if (!ref?.boxId || !ref.sig) return;
  const board = _gpEnsureBoard();
  const list = board.assignments?.[ref.boxId] || [];
  const index = _gpFindBoxPlayIndex(list, ref.sig, ref.rawIdx);
  const current = index >= 0 ? list[index] : null;
  const source = resolveWorkflowPlay(current) || current;
  if (!source) return;
  const options = typeof getPlayPersonnelOptions === "function" ? getPlayPersonnelOptions(source) : [];
  if (options.length < 2) {
    showToast("This call has no additional approved personnel variants yet.", {
      type: "info",
      duration: 3000,
    });
    return;
  }
  const usedVariantIds = new Set(list
    .filter((play) => samePlayRef(play, source))
    .map((play) => _gpAssignmentVariantId(play)));
  const available = options.filter((option) => !usedVariantIds.has(String(option.id || "base")));
  if (!available.length) {
    showToast("All approved personnel versions of this call are already in this box.", {
      type: "info",
      duration: 3000,
    });
    return;
  }
  const selectedIds = await _gpOpenPersonnelVariantsPicker(available);
  if (!selectedIds.length) return;
  const selectedIdSet = new Set(selectedIds.map((id) => String(id || "base")));
  const additions = available.filter((option) => selectedIdSet.has(String(option.id || "base")));
  if (!additions.length) return;
  _gpUpdateBoard((nextBoard) => {
    const nextList = nextBoard.assignments?.[ref.boxId];
    if (!Array.isArray(nextList)) return;
    additions.forEach((option) => {
      const identity = _gpAssignmentIdentity({ ...source, personnelVariantId: option.id });
      if (nextList.some((play) => _gpAssignmentIdentity(play) === identity)) return;
      const copy = typeof copyPlayWithSourceIdentity === "function"
        ? copyPlayWithSourceIdentity(source)
        : { ...source };
      if (current?._gpFlags) copy._gpFlags = { ...current._gpFlags };
      if (option.id === "base") delete copy.personnelVariantId;
      else copy.personnelVariantId = option.id;
      nextList.push(copy);
      _gpRecordPlacement(nextBoard, ref.boxId, copy, "Manual · Personnel version");
    });
  });
  requestRenderGamePlan();
  showToast(`Added ${additions.length} approved personnel version${additions.length === 1 ? "" : "s"} to this box.`, {
    type: "success",
  });
}
/* -------------------------------------------------------------------------
   Right-click / long-press context menu on a box play
   ------------------------------------------------------------------------- */

function _gpOpenPlayContextMenu(e, boxId, sig, rawIdx, trigger) {
  if (!boxId || !sig) return;
  const board = _gpEnsureBoard();
  const list = board.assignments[boxId] || [];
  const idx = _gpFindBoxPlayIndex(list, sig, rawIdx);
  const play = idx >= 0 ? list[idx] : _gpFindPlayBySig(sig);
  if (!play) return;
  const playArg = _gpBuildBoxPlayArg(boxId, sig, idx >= 0 ? idx : rawIdx);
  const row = e.target?.closest(".gp-box-play");
  const active = document.activeElement;
  const returnFocus = trigger || e.target?.closest("button") ||
    (row?.contains(active) ? active : row?.querySelector(".gp-box-play-personnel"));
  const items = [];
  items.push({
    label: "Why is this here?",
    icon: "info-circle",
    onClick: () => _gpExplainPlacement(board, boxId, play),
  });
  if (canAccessTab("playbook") && resolveWorkflowPlay(play)) {
    items.push({
      label: "Play workflow",
      icon: "target",
      onClick: () => {
        const source = resolveWorkflowPlay(play);
        if (source) openPlayWorkflowPanel(null, { play: source });
        else showToast("The Playbook link changed. Reopen the play to review it.", { type: "warning" });
      },
    });
  }
  items.push({
    label: "Move to box…",
    icon: "arrows-exchange",
    onClick: () => moveGamePlanPlay(playArg),
  });
  items.push({
    label: "Duplicate to other box…",
    icon: "copy",
    onClick: async () => {
      const boardKey = _gpActiveOpponentKey();
      const identity = _gpAssignmentIdentity(play);
      const allBoxes = _gpGetBoardBoxes(board, { includeHidden: true }).filter((b) => b.id !== boxId);
      const dest = await showListPicker(
        "Duplicate this play to which box?",
        allBoxes.map((b) => ({ value: b.id, label: b.label })),
        { title: "Duplicate Play", iconName: "copy" },
      );
      if (!dest) return;
      if (_gpActiveOpponentKey() !== boardKey) {
        showToast("The active Game Plan changed. Reopen the play menu to duplicate this call.", { type: "warning" });
        return;
      }
      let duplicated = false;
      let warning = "The source call or destination box changed.";
      const saved = _gpUpdateBoard((currentBoard) => {
        const source = (currentBoard.assignments[boxId] || []).find((entry) => _gpAssignmentIdentity(entry) === identity);
        const destination = currentBoard.assignments[dest];
        if (!source || !Array.isArray(destination)) return;
        if (destination.some((entry) => _gpAssignmentIdentity(entry) === identity)) {
          warning = "That exact personnel version is already in the destination box.";
          return;
        }
        if (!_gpPlayAllowedOnBoard(source, currentBoard)) {
          warning = "This template accepts passing play types only.";
          return;
        }
        const copy = copyPlayWithSourceIdentity(source);
        if (source._gpFlags) copy._gpFlags = { ...source._gpFlags };
        destination.push(copy);
        _gpRecordPlacement(currentBoard, dest, copy, "Manual · Copy", boxId);
        duplicated = true;
      });
      if (!duplicated) {
        showToast(warning, { type: "warning" });
        return;
      }
      if (saved) {
        requestRenderGamePlan();
        showToast(`Duplicated to ${_gpBoxLabel(dest)}`, { type: "success" });
      }
    },
  });
  if (boxId !== GP_HOLDING_ID) {
    items.push({
      label: "Send to Holding",
      icon: "inbox",
      onClick: () => _gpMoveBetweenBoxes(boxId, GP_HOLDING_ID, sig, idx >= 0 ? idx : rawIdx),
    });
  }
  const wbOn = _gpHasFlag(play, "wb");
  const jvOn = _gpHasFlag(play, "jv");
  items.push({ separator: true });
  items.push({
    label: wbOn ? "Remove wristband flag" : "Mark for wristband",
    icon: "device-watch",
    onClick: () => toggleGamePlanPlayFlag(
      _gpBuildBoxPlayArg(boxId, sig, idx >= 0 ? idx : rawIdx, { flag: "wb" }),
    ),
  });
  items.push({
    label: jvOn ? "Remove JV / freshmen flag" : "Mark as JV / freshmen",
    icon: "users",
    onClick: () => toggleGamePlanPlayFlag(
      _gpBuildBoxPlayArg(boxId, sig, idx >= 0 ? idx : rawIdx, { flag: "jv" }),
    ),
  });
  items.push({ separator: true });
  items.push({
    label: "Change personnel / Game Plan-only override…",
    icon: "users",
    onClick: () => openGamePlanPersonnelVariant(playArg),
  });
  const source = resolveWorkflowPlay(play) || play;
  const personnelOptions = typeof getPlayPersonnelOptions === "function"
    ? getPlayPersonnelOptions(source)
    : [];
  if (personnelOptions.length > 1) {
    items.push({
      label: "Add approved personnel version…",
      icon: "plus",
      onClick: () => openGamePlanPersonnelVariantsPicker(playArg),
    });
  }
  items.push({ separator: true });
  items.push({
    label: "Move up",
    icon: "arrow-up",
    onClick: () => moveGamePlanPlayUp(playArg),
  });
  items.push({
    label: "Move down",
    icon: "arrow-down",
    onClick: () => moveGamePlanPlayDown(playArg),
  });
  items.push({ separator: true });
  if (typeof openPlayEditorForPlay === "function" && resolveWorkflowPlay(play)) {
    items.push({
      label: "Edit play in playbook",
      icon: "pencil",
      onClick: () => openPlayEditorForPlay(play),
    });
  }
  items.push({
    label: "Remove from box",
    icon: "x",
    danger: true,
    onClick: () => removeFromGamePlanBox(playArg),
  });
  if (typeof showContextMenu === "function") {
    const menu = document.createElement("div");
    menu.className = "cs-context-menu gp-play-context-menu";
    items.forEach((item) => {
      if (item.separator) {
        const divider = document.createElement("div");
        divider.className = "cs-ctx-divider";
        menu.appendChild(divider);
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = item.danger ? "cs-ctx-item cs-ctx-clear" : "cs-ctx-item";
      button.innerHTML = `${communicationIcon(item.icon)} <span>${escapeHtml(item.label)}</span>`;
      button.disabled = Boolean(item.disabled);
      button.addEventListener("click", async () => {
        menu.remove();
        returnFocus?.focus({ preventScroll: true });
        if (typeof item.onClick === "function") await item.onClick();
      });
      menu.appendChild(button);
    });
    showContextMenu(e, menu, ".cs-context-menu", {
      initialFocus: "button",
      onEscape: () => returnFocus?.focus({ preventScroll: true }),
    });
  }
}

// The compact Game Plan workbench presents one full-size Actions control per
// assigned play. It opens the same deterministic menu as right-click and
// long-press, so tablet users never need hover controls or native drag/drop.
function openGamePlanPlayActionMenu(playArg, trigger) {
  const ref = _gpParseBoxPlayArg(playArg);
  if (!ref?.boxId || !ref?.sig) return;
  const rect = trigger?.getBoundingClientRect?.();
  _gpOpenPlayContextMenu(
    {
      preventDefault() {},
      clientX: rect ? rect.right : Math.round(window.innerWidth / 2),
      clientY: rect ? rect.bottom : Math.round(window.innerHeight / 2),
    },
    ref.boxId,
    ref.sig,
    ref.rawIdx,
    trigger,
  );
}
/* -------------------------------------------------------------------------
   Box Reorder + Hide + Rename
   ------------------------------------------------------------------------- */

function openGamePlanReorderBoxes(options = {}) {
  const board = _gpEnsureBoard();
  const ordered = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  const labels = new Map(ordered.map(({ id, label }) => [id, label]));
  const labelCounts = new Map();
  labels.forEach((label) => labelCounts.set(label, (labelCounts.get(label) || 0) + 1));
  showReorderModal(ordered.map((box) => box.id), {
    title: "↕️ Reorder Boxes",
    note: "Drag boxes to set the display order. Holding always stays first.",
    saveLabel: "💾 Save Order",
    getLabel(id) {
      const label = labels.get(id);
      if (labelCounts.get(label) === 1) return label;
      return `${label} (${label === id ? "original" : id})`;
    },
    returnFocus: options.returnFocus,
    onSave: (newOrder) => {
      _gpUpdateBoard((b) => { b.boxOrder = newOrder; });
      requestRenderGamePlan();
      showToast("Box order saved", { type: "success" });
    },
    onClear: () => {
      _gpUpdateBoard((b) => { b.boxOrder = []; });
      requestRenderGamePlan();
      showToast("Reset to default order", { type: "info" });
    },
  });
}

function moveGamePlanBoxUp(boxId) { _gpNudgeBoxOrder(boxId, -1); }
function moveGamePlanBoxDown(boxId) { _gpNudgeBoxOrder(boxId, 1); }

function _gpNudgeBoxOrder(boxId, delta) {
  if (!boxId || boxId === GP_HOLDING_ID) return;
  const board = _gpEnsureBoard();
  const visibleIds = [
    ...GP_DEFAULT_BOXES.map((b) => b.id),
    ...(board.customBoxes || []).map((b) => b.id),
  ];
  // Materialize current order
  const current = (board.boxOrder && board.boxOrder.length > 0)
    ? visibleIds.slice().sort((a, b) => {
      const ia = board.boxOrder.indexOf(a);
      const ib = board.boxOrder.indexOf(b);
      return (ia === -1 ? 9999 : ia) - (ib === -1 ? 9999 : ib);
    })
    : visibleIds.slice();
  const idx = current.indexOf(boxId);
  if (idx < 0) return;
  const next = idx + delta;
  if (next < 0 || next >= current.length) return;
  current.splice(next, 0, current.splice(idx, 1)[0]);
  _gpUpdateBoard((b) => { b.boxOrder = current; });
  requestRenderGamePlan();
}

async function hideGamePlanBox(boxId) {
  if (!boxId || boxId === GP_HOLDING_ID) return;
  _gpUpdateBoard((b) => {
    b.hiddenBoxes = b.hiddenBoxes || [];
    if (!b.hiddenBoxes.includes(boxId)) b.hiddenBoxes.push(boxId);
  });
  requestRenderGamePlan();
  showToast(`Hidden. Click 👁️ Manage Boxes to restore.`, { type: "info" });
}

async function openGamePlanManageBoxes(options = {}) {
  const returnFocus = options.returnFocus || document.activeElement;
  const board = _gpEnsureBoard();
  const all = _gpGetBoardBoxes(board, { includeHolding: false, includeHidden: true });
  const hidden = new Set(board.hiddenBoxes || []);
  const rowsHtml = all.map((b) => {
    const count = (board.assignments[b.id] || []).length;
    const isHidden = hidden.has(b.id);
    return `
      <label class="gp-mgb-row">
        <input type="checkbox" class="gp-mgb-cb" data-box-id="${escapeHtml(b.id)}" ${isHidden ? "" : "checked"} />
        <span class="gp-mgb-label">${escapeHtml(b.label)}</span>
        <span class="gp-mgb-count">${count}</span>
      </label>`;
  }).join("");
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.id = "gpManageBoxesOverlay";
    overlay.className = "custom-modal-overlay gp-modal-layer gp-manage-boxes-overlay";
    overlay.innerHTML = `
      <div class="custom-modal gp-legacy-modal gp-manage-boxes-modal" role="dialog" aria-modal="true" aria-labelledby="gpManageBoxesTitle">
        <div class="custom-modal-header">
          <span class="custom-modal-icon">👁️</span>
          <h3 class="custom-modal-title" id="gpManageBoxesTitle">Manage Box Visibility</h3>
          <button type="button" class="btn gp-legacy-modal-close" data-gp-manage-boxes-close aria-label="Close manage boxes">×</button>
        </div>
        <div class="custom-modal-body gp-modal-scroll gp-manage-boxes-body">
          <p class="gp-mgb-help">Uncheck boxes to hide them from the board. Hidden boxes keep their plays — they're just out of sight.</p>
          <div class="gp-mgb-list">${rowsHtml}</div>
          <div class="gp-mgb-bulk">
            <button type="button" class="btn btn-sm" id="gpMgbAll">☑ Show All</button>
            <button type="button" class="btn btn-sm" id="gpMgbNone">▢ Hide All Defaults</button>
          </div>
        </div>
        <div class="custom-modal-actions">
          <button type="button" class="btn custom-modal-btn custom-modal-cancel" id="gpMgbCancel">Cancel</button>
          <button type="button" class="btn btn-primary custom-modal-btn" id="gpMgbSave">Save</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.classList.add("visible");
    let closed = false;
    const close = (v) => {
      if (closed) return;
      closed = true;
      if (typeof closeLayer === "function") closeLayer("gpManageBoxesOverlay");
      else if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      overlay.classList.remove("visible");
      setTimeout(() => overlay.remove(), 200);
      resolve(v);
    };
    overlay.querySelector("#gpMgbAll").addEventListener("click", () => {
      overlay.querySelectorAll(".gp-mgb-cb").forEach((cb) => { cb.checked = true; });
    });
    overlay.querySelector("#gpMgbNone").addEventListener("click", () => {
      overlay.querySelectorAll(".gp-mgb-cb").forEach((cb) => {
        const id = cb.dataset.boxId;
        const isDefault = GP_DEFAULT_BOXES.some((d) => d.id === id);
        if (isDefault) cb.checked = false;
      });
    });
    overlay.querySelector("#gpMgbCancel").addEventListener("click", () => close(false));
    overlay.querySelector("[data-gp-manage-boxes-close]").addEventListener("click", () => close(false));
    overlay.querySelector("#gpMgbSave").addEventListener("click", () => {
      const newHidden = [];
      overlay.querySelectorAll(".gp-mgb-cb").forEach((cb) => {
        if (!cb.checked) newHidden.push(cb.dataset.boxId);
      });
      _gpUpdateBoard((b) => { b.hiddenBoxes = newHidden; });
      close(true);
      requestRenderGamePlan();
      showToast("Box visibility saved", { type: "success" });
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(false);
    });
    const closeButton = overlay.querySelector("[data-gp-manage-boxes-close]");
    const managed = typeof openLayer === "function" && openLayer(overlay, {
      id: "gpManageBoxesOverlay",
      scrollElement: overlay.querySelector(".gp-manage-boxes-body") || overlay,
      blocking: true,
      safeArea: true,
      initialFocus: closeButton || overlay.querySelector(".gp-manage-boxes-modal") || overlay,
      onEscape: () => close(false),
      returnFocus,
    });
    if (!managed) {
      if (typeof trapFocus === "function") trapFocus(overlay);
      closeButton?.focus();
      overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close(false);
        }
      });
    }
  });
}

async function renameAnyGamePlanBox(boxId) {
  if (!boxId || boxId === GP_HOLDING_ID) return;
  const board = _gpEnsureBoard();
  const cb = (board.customBoxes || []).find((b) => b.id === boxId);
  const def = GP_DEFAULT_BOXES.find((b) => b.id === boxId);
  const currentLabel = cb ? cb.label : (board.boxLabels && board.boxLabels[boxId]) || (def ? def.label : boxId);
  const next = await showPrompt("Rename this box:", currentLabel, { title: "✏️ Rename Box", icon: "✏️" });
  if (!next || !next.trim() || next.trim() === currentLabel) return;
  const trimmed = next.trim();
  _gpUpdateBoard((b) => {
    if (cb) {
      const target = (b.customBoxes || []).find((x) => x.id === boxId);
      if (target) target.label = trimmed;
    } else {
      b.boxLabels = b.boxLabels || {};
      b.boxLabels[boxId] = trimmed;
    }
  });
  requestRenderGamePlan();
}
