/* =========================================================================
   Game Plan — named snapshots (save/load/delete/menu)
   Split out of gameplan.js — see AGENTS.md for ownership map.
   ========================================================================= */

/* -------------------------------------------------------------------------
   Snapshots — save / load / delete named plans (per opponent)
   ------------------------------------------------------------------------- */

function _gpLoadAllSnapshots() {
  return storageManager.get(GP_SNAPSHOTS_KEY, {});
}

function _gpSaveAllSnapshots(all) {
  return storageManager.set(GP_SNAPSHOTS_KEY, all);
}

function _gpSnapshotsForOpponent() {
  const all = _gpLoadAllSnapshots();
  const key = _gpActiveOpponentKey();
  return Array.isArray(all[key]) ? all[key] : [];
}

function _gpBoardWithActiveSnapshot(board, snapshot) {
  const copy = safeDeepClone(board);
  copy.activeSnapshotId = String(snapshot?.id || "");
  copy.activeSnapshotName = String(snapshot?.name || "");
  return copy;
}

function _gpSetActiveSnapshot(snapshot, key = _gpActiveOpponentKey()) {
  const boards = _gpLoadBoards();
  const board = boards[key] || _gpCreateEmptyBoard();
  const id = String(snapshot?.id || "");
  const name = String(snapshot?.name || "");
  const title = name || board.sheetTitle;
  if (boards[key] && board.activeSnapshotId === id && board.activeSnapshotName === name && board.sheetTitle === title) {
    return true;
  }
  boards[key] = { ...board, activeSnapshotId: id, activeSnapshotName: name, sheetTitle: title };
  if (!_gpSaveBoards(boards)) return false;
  const titleEl = document.querySelector?.("#gameplan .gp-cmd-title");
  if (titleEl && key === _gpActiveOpponentKey()) titleEl.textContent = title || "Game Plan";
  return true;
}

function _gpActiveSnapshotForBoard(board, snapshots) {
  const id = String(board?.activeSnapshotId || "");
  if (!id || !Array.isArray(snapshots)) return null;
  return snapshots.find((snapshot) => String(snapshot?.id) === id) || null;
}

function _gpSnapshotId() {
  // Date.now alone can collide when a coach saves a copy in the same clock
  // tick. The suffix keeps each immutable named-plan record distinct without
  // adding a dependency on a browser-only UUID API.
  return `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function _gpSnapshotNameKey(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function _gpFindSnapshotByName(snapshots, name) {
  const nameKey = _gpSnapshotNameKey(name);
  if (!nameKey || !Array.isArray(snapshots)) return null;
  const matches = snapshots.filter((snapshot) => (
    _gpSnapshotNameKey(snapshot?.name) === nameKey
  ));
  return matches.length === 1 ? matches[0] : null;
}

function _gpHasAmbiguousSnapshotName(snapshots, name) {
  const nameKey = _gpSnapshotNameKey(name);
  return Boolean(nameKey) && Array.isArray(snapshots) && snapshots.filter((snapshot) => (
    _gpSnapshotNameKey(snapshot?.name) === nameKey
  )).length > 1;
}

// A Game Plan board is the coach's current sheet. Normal Save must always
// update that sheet, even after an older workspace restore lost its snapshot
// pointer. Only Save as new should ever ask for a name or make a second copy.
function _gpCurrentSheetName(board, key) {
  const savedName = String(board?.activeSnapshotName || "").trim();
  if (savedName) return savedName;
  const title = String(board?.sheetTitle || "").trim();
  if (title) return title;
  return key === "__unassigned__" ? "Current Game Plan" : `vs ${key} Game Plan`;
}

function _gpPrepareBoardForSnapshot(board, snapshot) {
  // Keep the visible sheet title, saved record, and active pointer describing
  // the same plan. This also makes a restored board self-healing on Save.
  board.sheetTitle = String(snapshot?.name || board.sheetTitle || "");
  return _gpBoardWithActiveSnapshot(board, snapshot);
}

// Resolve legacy pointers and unnamed sheets in the candidate collection.
// The collection and its active pointer are written only after preparation.
function _gpResolveCurrentSnapshotForSave(board, all, key) {
  const snapshots = all[key];
  const sheetName = _gpCurrentSheetName(board, key);
  const existing = _gpActiveSnapshotForBoard(board, snapshots) || _gpFindSnapshotByName(snapshots, sheetName);
  if (existing) return existing;

  const snapshot = { id: _gpSnapshotId(), name: sheetName };
  snapshots.push(snapshot);
  return snapshot;
}

function _gpConfirmPlanWrite(write, failureMessage) {
  try {
    if (write() === true) return true;
  } catch (error) {
    console.error("Game Plan storage write failed:", error);
  }
  showToast(failureMessage, { type: "error", persistent: true });
  return false;
}

function _gpCommitNamedSnapshot(all, key, snapshot) {
  if (!_gpConfirmPlanWrite(() => _gpSaveAllSnapshots(all), "The plan could not be saved. Your current board is still open. Try Save again.")) {
    return false;
  }
  // Keep the saved copy if selecting it fails. Loading it from Saved Plans
  // lets the coach finish selecting it without creating another copy.
  if (!_gpConfirmPlanWrite(() => _gpSetActiveSnapshot(snapshot, key), `“${snapshot.name}” is in Saved Plans. Open it there to make it the current plan.`)) {
    return false;
  }
  if (typeof completeArtifactSaveLifecycle === "function") completeArtifactSaveLifecycle("gameplan");
  else if (typeof recordArtifactModified === "function") recordArtifactModified("gameplan");
  return true;
}

async function saveGamePlanSnapshot(options = {}) {
  const key = _gpActiveOpponentKey();
  const board = _gpEnsureBoard();
  const total = _gpAllAssignedSigs(board).size;
  if (total === 0) {
    const ok = await showConfirm("No plays drafted yet — save an empty plan anyway?",
      { title: "Save Plan", icon: "💾" });
    if (!ok) return;
  }
  let name = "";
  if (options.asNew) {
    name = await showPrompt("Name this plan:", `${_gpCurrentSheetName(board, key)} copy`, {
      title: "Save Game Plan as New",
      icon: "💾",
      placeholder: "e.g. v1 base, blitz-heavy, etc.",
    });
    if (!name || !name.trim()) return;
  }
  if (key !== _gpActiveOpponentKey()) {
    showToast("The active opponent changed. Review the current board before saving.", { type: "warning" });
    return false;
  }
  if ((total === 0 || options.asNew) && JSON.stringify(_gpEnsureBoard()) !== JSON.stringify(board)) {
    showToast("The board changed while Save was open. Review it and save again.", { type: "warning" });
    return false;
  }
  const all = _gpLoadAllSnapshots();
  if (!Array.isArray(all[key])) all[key] = [];
  const fallbackName = String(board.activeSnapshotName || _gpCurrentSheetName(board, key)).trim();
  const hasActiveSnapshot = Boolean(_gpActiveSnapshotForBoard(board, all[key]));
  if (!options.asNew && !hasActiveSnapshot && _gpHasAmbiguousSnapshotName(all[key], fallbackName)) {
    showToast("⚠️ More than one saved plan has this name. Load the intended plan before saving.", { type: "warning", duration: 5000 });
    return false;
  }
  const activeSnapshot = options.asNew
    ? null
    : _gpResolveCurrentSnapshotForSave(board, all, key);

  if (activeSnapshot) {
    const savedAt = new Date().toISOString();
    activeSnapshot.savedAt = savedAt;
    activeSnapshot.board = _gpPrepareBoardForSnapshot(board, activeSnapshot);
    if (!_gpCommitNamedSnapshot(all, key, activeSnapshot)) return false;
    showToast(`✅ “${activeSnapshot.name}” updated`, { type: "success" });
    return true;
  }

  const snapshot = {
    id: _gpSnapshotId(),
    name: name.trim(),
    savedAt: new Date().toISOString(),
    board: null,
  };
  snapshot.board = _gpPrepareBoardForSnapshot(board, snapshot);
  all[key].push(snapshot);
  if (!_gpCommitNamedSnapshot(all, key, snapshot)) return false;
  showToast(`✅ Saved “${snapshot.name}” — future Save updates this plan`, { type: "success" });
  return true;
}

function saveGamePlanSnapshotAsNew() {
  return saveGamePlanSnapshot({ asNew: true });
}

async function openGamePlanSnapshotsMenu() {
  const snaps = _gpSnapshotsForOpponent();
  if (snaps.length === 0) {
    showToast("No saved plans yet for this opponent. Use 💾 Save Plan first.", { type: "info", duration: 3500 });
    return;
  }
  const items = snaps.slice().reverse().map((s) => {
    const when = new Date(s.savedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const total = Object.values(s.board?.assignments || {}).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0);
    return { value: s.id, label: `${s.name} • ${total} plays • ${when}` };
  });
  const choice = await showListPicker(
    "Pick a saved plan:",
    items,
    { title: "Saved Plans", iconName: "folder-open" },
  );
  if (!choice) return;
  const action = await showChoice(
    "What do you want to do with this plan?",
    {
      title: "Saved Plan",
      icon: "📂",
      option1: "Load (replaces current board)",
      option2: "Delete",
    },
  );
  if (!action) return;
  if (action === "option1") await _gpLoadSnapshot(choice);
  else if (action === "option2") await _gpDeleteSnapshot(choice);
}

async function _gpLoadSnapshot(snapId) {
  const key = _gpActiveOpponentKey();
  const snap = _gpSnapshotsForOpponent().find((s) => s.id === snapId);
  if (!snap) return;
  const board = _gpEnsureBoard();
  const ok = await showConfirm(
    `Load <strong>${escapeHtml(snap.name)}</strong>? This replaces the current game plan board for ${escapeHtml(key === "__unassigned__" ? "this session" : key)}.`,
    { title: "Load Plan", icon: "📂", confirmText: "Load", danger: true },
  );
  if (!ok) return;
  const current = _gpSnapshotsForOpponent().find((s) => s.id === snapId);
  if (key !== _gpActiveOpponentKey() || JSON.stringify(board) !== JSON.stringify(_gpEnsureBoard())
    || JSON.stringify(snap) !== JSON.stringify(current)) {
    showToast("The board or saved plan changed. Review the current board and try loading again.", { type: "warning" });
    return false;
  }
  const boards = _gpLoadBoards();
  boards[key] = _gpPrepareBoardForSnapshot(snap.board, snap);
  if (!_gpConfirmPlanWrite(() => _gpSaveBoards(boards), "The saved plan could not be opened. Your current board is still open.")) return false;
  renderGamePlan();
  showToast(`Loaded “${snap.name}” · Save updates this plan`, { type: "success" });
  return true;
}

async function _gpDeleteSnapshot(snapId) {
  const key = _gpActiveOpponentKey();
  const snap = _gpSnapshotsForOpponent().find((s) => s.id === snapId);
  if (!snap) return;
  const ok = await showConfirm(
    `Delete saved plan <strong>${escapeHtml(snap.name)}</strong>?`,
    { title: "Delete Plan", icon: "🗑️", confirmText: "Delete", danger: true },
  );
  if (!ok) return;
  const all = _gpLoadAllSnapshots();
  const current = (all[key] || []).find((s) => s.id === snapId);
  if (key !== _gpActiveOpponentKey() || JSON.stringify(snap) !== JSON.stringify(current)) {
    showToast("The saved plan changed. Open Saved Plans and try again.", { type: "warning" });
    return false;
  }
  all[key] = (all[key] || []).filter((s) => s.id !== snapId);
  if (!_gpConfirmPlanWrite(() => _gpSaveAllSnapshots(all), "The plan could not be deleted. It is still in Saved Plans.")) return false;
  const board = _gpEnsureBoard();
  if (String(board.activeSnapshotId || "") === String(snapId)) {
    if (!_gpConfirmPlanWrite(() => _gpSetActiveSnapshot(null, key), "The saved plan was deleted. Its board is still open, and Save can create a new saved plan.")) return false;
  }
  showToast("Plan deleted", { type: "success" });
  return true;
}

/* -------------------------------------------------------------------------
   Templates — reusable game-plan board starters (cross-opponent)
   ------------------------------------------------------------------------- */

const GP_TEMPLATES_KEY = STORAGE_KEYS.GAME_PLAN_TEMPLATES;
const GP_SEVEN_ON_SEVEN_TEMPLATE_ID = "builtin-7on7-passing";
const GP_SEVEN_ON_SEVEN_BOXES = [
  {
    id: "7on7-openers",
    label: "Openers",
    target: 5,
    note: "First calls for the tournament script.",
    criteria: { situation: ["opener"] },
  },
  {
    id: "7on7-first-down",
    label: "1st Down",
    target: 5,
    note: "Early-down calls that keep the full menu open.",
    criteria: { down: ["1"] },
  },
  {
    id: "7on7-second-down",
    label: "2nd Down",
    target: 5,
    note: "Best calls for staying on schedule.",
    criteria: { down: ["2"] },
  },
  {
    id: "7on7-third-down",
    label: "3rd Down",
    target: 5,
    note: "Short and medium conversion calls.",
    criteria: { down: ["3"], distance: ["short", "medium"] },
  },
  {
    id: "7on7-third-long",
    label: "3rd & Long",
    target: 4,
    note: "Long-yardage conversion calls.",
    criteria: { down: ["3"], distance: ["long"] },
  },
  {
    id: "7on7-marco",
    label: "Marco",
    target: 3,
    note: "Designed touches and matchup calls for Marco.",
    criteria: { keyPlayer: "Marco" },
  },
  {
    id: "7on7-diego",
    label: "Diego",
    target: 3,
    note: "Designed touches and matchup calls for Diego.",
    criteria: { keyPlayer: "Diego" },
  },
  {
    id: "7on7-jayce",
    label: "Jayce",
    target: 3,
    note: "Designed touches and matchup calls for Jayce.",
    criteria: { keyPlayer: "Jayce" },
  },
  {
    id: "7on7-jake",
    label: "Jake",
    target: 3,
    note: "Designed touches and matchup calls for Jake.",
    criteria: { keyPlayer: "Jake" },
  },
  {
    id: "7on7-skro-bros",
    label: "Skro Bros",
    target: 3,
    note: "Designed touches and matchup calls for the Skro Bros.",
    criteria: { keyPlayer: "Skro Bros" },
  },
  {
    id: "7on7-running-back",
    label: "Running Back",
    target: 3,
    note: "Backfield releases, checkdowns, swings, and matchups.",
    criteria: { keyPlayer: "Running Back" },
  },
  {
    id: "7on7-cover-01",
    label: "Cov 0/1 Beaters",
    target: 4,
    note: "Pressure-man and single-high man answers.",
    criteria: { coverage: ["cover 0", "cover 1"] },
  },
  {
    id: "7on7-cover-2",
    label: "Cov 2 Beaters",
    target: 4,
    note: "Two-high and Cover 2 answers.",
    criteria: { coverage: ["cover 2"] },
  },
  {
    id: "7on7-cover-3",
    label: "Cov 3 Beaters",
    target: 4,
    note: "Three-deep and Cover 3 answers.",
    criteria: { coverage: ["cover 3"] },
  },
  {
    id: "7on7-man-2",
    label: "Man 2 Beaters",
    target: 4,
    note: "Two-man and man-under answers.",
    criteria: { coverage: ["2-man"] },
  },
  {
    id: "7on7-shots",
    label: "Shot Plays",
    target: 4,
    note: "Explosives and deliberate downfield calls.",
    criteria: { keyword: "shot | explosive" },
  },
  {
    id: "7on7-wristband-passes",
    label: "Pass Plays on Wristband",
    target: 0,
    note: "Auto-syncs passing calls whenever a wristband is loaded.",
  },
  {
    id: "7on7-goal-line",
    label: "Goal Line",
    target: 4,
    note: "Calls for the goal line and compressed field.",
    criteria: { fieldPosition: ["goal line"] },
  },
  {
    id: "7on7-two-point",
    label: "Two-Point Conversion",
    target: 4,
    note: "Must-have two-point calls.",
    criteria: { keyword: "2 point | 2-point | two point | two-point" },
  },
];

function _gpBuiltInTemplates() {
  const assignments = { [GP_HOLDING_ID]: [] };
  GP_DEFAULT_BOXES.forEach((box) => {
    assignments[box.id] = [];
  });
  GP_SEVEN_ON_SEVEN_BOXES.forEach((box) => {
    assignments[box.id] = [];
  });

  return [{
    id: GP_SEVEN_ON_SEVEN_TEMPLATE_ID,
    name: "7-on-7 Passing Sheet",
    sheetTitle: "7-on-7 Passing Plan",
    builtIn: true,
    description: "Tournament situations, player touches, coverage beaters, wristband passes, and conversion calls.",
    includePlays: false,
    playCount: 0,
    boxCount: GP_SEVEN_ON_SEVEN_BOXES.length,
    customBoxes: GP_SEVEN_ON_SEVEN_BOXES.map(({ id, label }) => ({ id, label })),
    targets: Object.fromEntries(
      GP_SEVEN_ON_SEVEN_BOXES.map((box) => [box.id, box.target]),
    ),
    collapsed: [],
    notes: Object.fromEntries(
      GP_SEVEN_ON_SEVEN_BOXES.map((box) => [box.id, box.note]),
    ),
    sort: {},
    hiddenBoxes: GP_DEFAULT_BOXES.map((box) => box.id),
    boxOrder: GP_SEVEN_ON_SEVEN_BOXES.map((box) => box.id),
    boxLabels: {},
    boxMeta: Object.fromEntries(
      GP_SEVEN_ON_SEVEN_BOXES
        .filter((box) => box.criteria)
        .map((box) => [
          box.id,
          {
            criteria: {
              ..._gpEmptyCriteria(),
              ...safeDeepClone(box.criteria),
            },
          },
        ]),
    ),
    allowedPlayTypes: [...GP_PASSING_PLAY_TYPES],
    filterPreset: {
      type: [...GP_PASSING_FILTER_TYPES],
      density: "compact",
    },
    printPreset: "sevenOnSeven",
    wristbandAutoBoxId: "7on7-wristband-passes",
    assignments,
  }];
}

function _gpLoadTemplates() {
  const stored = storageManager.get(GP_TEMPLATES_KEY, []);
  return Array.isArray(stored) ? stored : [];
}

function _gpAvailableTemplates() {
  return [..._gpBuiltInTemplates(), ..._gpLoadTemplates()];
}

function _gpSaveTemplates(templates) {
  return storageManager.set(GP_TEMPLATES_KEY, Array.isArray(templates) ? templates : []);
}

function _gpTemplateBoxIds(board) {
  const customIds = Array.isArray(board?.customBoxes)
    ? board.customBoxes.map((box) => box.id).filter(Boolean)
    : [];
  return [
    GP_HOLDING_ID,
    ...GP_DEFAULT_BOXES.map((box) => box.id),
    ...customIds,
  ];
}

function _gpTemplatePlayCount(templateOrBoard) {
  const assignments = templateOrBoard?.assignments || {};
  return Object.values(assignments).reduce(
    (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
    0,
  );
}

function _gpBuildTemplate(board, name, includePlays) {
  const assignments = {};
  _gpTemplateBoxIds(board).forEach((boxId) => {
    assignments[boxId] = includePlays
      ? safeDeepClone(board.assignments?.[boxId] || [])
      : [];
  });

  return {
    id: `gpt-${Date.now()}`,
    name: name.trim(),
    savedAt: new Date().toISOString(),
    includePlays: Boolean(includePlays),
    playCount: includePlays ? _gpTemplatePlayCount({ assignments }) : 0,
    boxCount: GP_DEFAULT_BOXES.length + (Array.isArray(board.customBoxes) ? board.customBoxes.length : 0),
    customBoxes: safeDeepClone(board.customBoxes || []),
    targets: safeDeepClone(board.targets || {}),
    collapsed: safeDeepClone(board.collapsed || []),
    notes: safeDeepClone(board.notes || {}),
    sort: safeDeepClone(board.sort || {}),
    hiddenBoxes: safeDeepClone(board.hiddenBoxes || []),
    boxOrder: safeDeepClone(board.boxOrder || []),
    boxLabels: safeDeepClone(board.boxLabels || {}),
    boxMeta: safeDeepClone(board.boxMeta || {}),
    allowedPlayTypes: safeDeepClone(board.allowedPlayTypes || []),
    sheetTitle: board.sheetTitle || "",
    printPreset: board.printPreset || "",
    wristbandAutoBoxId: board.wristbandAutoBoxId || "",
    indexCards: safeDeepClone(board.indexCards || []),
    assignments,
  };
}

function _gpBoardFromTemplate(template) {
  const customBoxes = safeDeepClone(template.customBoxes || []);
  const customIds = customBoxes.map((box) => box.id).filter(Boolean);
  const boxIds = [
    GP_HOLDING_ID,
    ...GP_DEFAULT_BOXES.map((box) => box.id),
    ...customIds,
  ];
  const assignments = {};
  boxIds.forEach((boxId) => {
    assignments[boxId] = template.includePlays
      ? safeDeepClone(template.assignments?.[boxId] || [])
      : [];
  });

  return {
    assignments,
    customBoxes,
    targets: safeDeepClone(template.targets || {}),
    collapsed: safeDeepClone(template.collapsed || []),
    notes: safeDeepClone(template.notes || {}),
    sort: safeDeepClone(template.sort || {}),
    hiddenBoxes: safeDeepClone(template.hiddenBoxes || []),
    boxOrder: safeDeepClone(template.boxOrder || []),
    boxLabels: safeDeepClone(template.boxLabels || {}),
    boxMeta: safeDeepClone(template.boxMeta || {}),
    allowedPlayTypes: safeDeepClone(template.allowedPlayTypes || []),
    sheetTitle: template.sheetTitle || "",
    printPreset: template.printPreset || "",
    wristbandAutoBoxId: template.wristbandAutoBoxId || "",
    indexCards: safeDeepClone(template.indexCards || []),
  };
}

function _gpTemplateLabel(template) {
  if (template.builtIn) {
    return `${template.name} • built in • ${template.boxCount || 0} boxes • one-page preset`;
  }
  const when = template.savedAt
    ? new Date(template.savedAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "Unknown date";
  const boxCount = template.boxCount || GP_DEFAULT_BOXES.length;
  const playPart = template.includePlays
    ? ` • ${template.playCount || _gpTemplatePlayCount(template)} plays`
    : " • structure only";
  return `${template.name || "Untitled Template"} • ${boxCount} boxes${playPart} • ${when}`;
}

async function saveGamePlanTemplate() {
  const key = _gpActiveOpponentKey();
  const board = _gpEnsureBoard();
  const draftedCount = _gpTemplatePlayCount(board);
  const defaultName = (() => {
    const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
    return gw?.weekLabel ? `${gw.weekLabel} Game Plan` : "Weekly Game Plan";
  })();
  const name = await showPrompt("Name this game plan template:", defaultName, {
    title: "Save Game Plan Template",
    icon: "📁",
    placeholder: "e.g. Weekly offensive board",
  });
  if (!name || !name.trim()) return;

  let includePlays = false;
  if (draftedCount > 0) {
    const choice = await showChoice(
      "Save only the bucket structure, or include the drafted plays too?",
      {
        title: "Template Contents",
        icon: "📁",
        option1: "Structure only",
        option2: `Include ${draftedCount} plays`,
      },
    );
    if (!choice) return;
    includePlays = choice === "option2";
  }

  const existing = _gpLoadTemplates().find(
    (template) => String(template.name || "").toLowerCase() === name.trim().toLowerCase(),
  );
  if (existing) {
    const ok = await showConfirm(
      `Replace existing template <strong>${escapeHtml(existing.name)}</strong>?`,
      {
        title: "Replace Template",
        icon: "📁",
        confirmText: "Replace",
        danger: true,
      },
    );
    if (!ok) return;
  }
  if (key !== _gpActiveOpponentKey() || JSON.stringify(board) !== JSON.stringify(_gpEnsureBoard())) {
    showToast("The Game Plan board changed. Review it before saving a template.", { type: "warning" });
    return false;
  }
  const templates = _gpLoadTemplates();
  const nextTemplate = _gpBuildTemplate(board, name, includePlays);
  if (existing) {
    const existingIdx = templates.findIndex((template) => template.id === existing.id);
    if (JSON.stringify(existing) !== JSON.stringify(templates[existingIdx])) {
      showToast("The template changed. Review Game Plan Templates and try again.", { type: "warning" });
      return false;
    }
    nextTemplate.id = existing.id || nextTemplate.id;
    templates.splice(existingIdx, 1, nextTemplate);
  } else {
    templates.unshift(nextTemplate);
  }

  if (!_gpConfirmPlanWrite(() => _gpSaveTemplates(templates), "The Game Plan template could not be saved. Try again.")) return false;
  showToast(`Saved template "${nextTemplate.name}"`, { type: "success" });
  return true;
}

async function openGamePlanTemplatesMenu() {
  const templates = _gpAvailableTemplates();

  const choice = await showListPicker(
    "Pick a reusable game plan template:",
    templates.map((template) => ({
      value: template.id,
      label: _gpTemplateLabel(template),
    })),
    { title: "Game Plan Templates", iconName: "folder-open" },
  );
  if (!choice) return;
  const selected = templates.find((template) => template.id === choice);
  if (selected?.builtIn) {
    await _gpLoadTemplate(choice);
    return;
  }

  const action = await showChoice(
    "What do you want to do with this template?",
    {
      title: "Game Plan Template",
      icon: "📁",
      option1: "Load into current opponent",
      option2: "Delete",
    },
  );
  if (!action) return;
  if (action === "option1") await _gpLoadTemplate(choice);
  else if (action === "option2") await _gpDeleteTemplate(choice);
}

async function _gpLoadTemplate(templateId) {
  const templates = _gpAvailableTemplates();
  const template = templates.find((item) => item.id === templateId);
  if (!template) return;

  const key = _gpActiveOpponentKey();
  const board = _gpEnsureBoard();
  const opponentLabel = key === "__unassigned__" ? "the current board" : key;
  const playCopy = template.includePlays
    ? ` This also loads ${template.playCount || _gpTemplatePlayCount(template)} saved play${(template.playCount || _gpTemplatePlayCount(template)) === 1 ? "" : "s"}.`
    : " Drafted plays will start empty.";
  const ok = await showConfirm(
    `Load <strong>${escapeHtml(template.name)}</strong> into ${escapeHtml(opponentLabel)}? This replaces the current game plan board.${playCopy}`,
    {
      title: "Load Template",
      icon: "📁",
      confirmText: "Load",
      danger: true,
    },
  );
  if (!ok) return;

  const current = _gpAvailableTemplates().find((item) => item.id === templateId);
  if (key !== _gpActiveOpponentKey() || JSON.stringify(board) !== JSON.stringify(_gpEnsureBoard())
    || JSON.stringify(template) !== JSON.stringify(current)) {
    showToast("The board or template changed. Review the current board and try loading again.", { type: "warning" });
    return false;
  }
  const all = _gpLoadBoards();
  all[key] = _gpBoardFromTemplate(template);
  if (!_gpConfirmPlanWrite(() => _gpSaveBoards(all), "The Game Plan template could not be opened. Your current board is still open.")) return false;
  if (template.filterPreset) {
    clearGamePlanFilters();
    _gpFilters.type = safeDeepClone(template.filterPreset.type || []);
    _gpFilters.density = template.filterPreset.density || "compact";
  }
  if (
    template.printPreset === "sevenOnSeven" &&
    typeof _gpApplySevenOnSevenPrintDefaults === "function"
  ) {
    _gpApplySevenOnSevenPrintDefaults();
  }
  requestRenderGamePlan();
  showToast(
    template.builtIn
      ? `Loaded "${template.name}" with passing-only filters and one-page print settings`
      : `Loaded template "${template.name}"`,
    { type: "success", duration: template.builtIn ? 4000 : 2000 },
  );
  return true;
}

async function _gpDeleteTemplate(templateId) {
  const template = _gpLoadTemplates().find((item) => item.id === templateId);
  if (!template) return;
  if (template.builtIn) return;
  const ok = await showConfirm(
    `Delete template <strong>${escapeHtml(template.name)}</strong>?`,
    {
      title: "Delete Template",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    },
  );
  if (!ok) return;
  const templates = _gpLoadTemplates();
  const current = templates.find((item) => item.id === templateId);
  if (JSON.stringify(template) !== JSON.stringify(current)) {
    showToast("The template changed. Review Game Plan Templates and try again.", { type: "warning" });
    return false;
  }
  if (!_gpConfirmPlanWrite(() => _gpSaveTemplates(templates.filter((item) => item.id !== templateId)), "The Game Plan template could not be deleted. It is still in Templates.")) return false;
  showToast("Template deleted", { type: "success" });
  return true;
}
