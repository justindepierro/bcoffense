// Defensive Tendencies — Film Charting Wizard
// Stores opponent scouting data play-by-play while watching film
// Features: search/filter, sortable columns, stats dashboard, rapid chart mode,
// undo/redo, autosave draft, bulk select, drag-drop reorder, print view,
// hover tooltip, column visibility, keyboard shortcuts, CSV import, notes

// ============ State ============
let tendenciesOpponents = []; // [{name, plays:[...]}]
let tendenciesCurrentOpponent = null; // index into array
let tendenciesCurrentPlay = null; // play being built in wizard
let tendenciesWizardStep = 0;
let tendenciesEditIndex = -1; // -1 = new play, >=0 = editing existing
let tendenciesChartSource = null;
let tendenciesRapidMode = false; // rapid chart = all fields on one page
let tendenciesAutosaveTimer = null;

// Filter/sort/search state
let tdFilters = {};
let tdSearchText = "";
let tdSortColumn = null;
let tdSortDirection = "asc";
let tdShowFilters = false;
let tdShowColumns = false;

// Bulk select
let tdSelectedPlays = new Set();
let tdBulkMode = false;

// Column visibility
let tdVisibleColumns = null; // null = load from storage or defaults

// Keyboard nav
let tdSelectedRow = -1;

// Drag state
let tdDragIndex = null;

// Stats dashboard toggle
let tdShowStats = false;
let tdGroupByGame = false; // Group film log by game/week (#87)

// Default values users can quick-pick (big buttons). Users can always type custom.
const TENDENCIES_OPTIONS = {
  quarter: ["1", "2", "3", "4", "OT"],
  down: ["1", "2", "3", "4"],
  distance: [
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "11-15",
    "16-20",
    "20+",
  ],
  hash: ["L", "M", "R"],
  fieldPosition: ["Own", "Opp"],
  yardLine: ["1", "5", "10", "15", "20", "25", "30", "35", "40", "45", "50"],
  situation: [
    "Normal",
    "Red Zone",
    "Goal Line",
    "Backed Up",
    "2-Minute",
    "4-Minute",
    "3rd & Long",
    "3rd & Short",
    "2pt Conv",
  ],
  offensePlayType: [
    "Run",
    "Pass",
    "RPO",
    "Screen",
    "PA",
    "Draw",
    "QB Run",
    "Option",
    "Trick",
  ],
  offenseFormation: [
    "1x1",
    "2x1",
    "2x2",
    "3x1",
    "3x2",
    "Empty",
    "Jumbo",
    "I-Form",
    "Pistol",
    "Shotgun",
    "Under Center",
    "Trips",
    "Bunch",
    "Wing",
    "Tight",
  ],
  defFront: [
    "4-3",
    "3-4",
    "4-2-5",
    "3-3-5",
    "Nickel",
    "Dime",
    "Bear",
    "Odd",
    "Even",
    "Under",
    "Over",
    "5-2",
    "6-1",
    "46",
  ],
  defCoverage: [
    "Cover 0",
    "Cover 1",
    "Cover 2",
    "Cover 3",
    "Cover 4",
    "Cover 6",
    "Man",
    "Zone",
    "Quarters",
    "Tampa 2",
    "2-Man",
    "Robber",
  ],
  defStunt: ["None", "Twist", "Loop", "Games", "Exchange", "Pinch", "Wide"],
  defBlitz: [
    "None",
    "Zone Blitz",
    "Man Blitz",
    "Fire Zone",
    "Sim Pressure",
    "Overload",
  ],
  scoreState: ["Losing 8+", "Losing 1-7", "Tied", "Winning 1-7", "Winning 8+"],
  driveResult: ["TD", "FG Made", "FG Miss", "Punt", "Turnover", "Downs", "Kneel", "Half", "End"],
  direction: ["Left", "Right", "Middle", "Field", "Boundary", "Weak", "Strong"],
  turnover: ["None", "Fumble", "INT", "Strip Sack", "Downs"],
  penalty: [
    "None",
    "Offsides",
    "Holding",
    "PI",
    "Facemask",
    "Roughing",
    "Illegal Contact",
    "Other",
  ],
};

// Wizard steps — each step is a screen of the charting wizard
const TENDENCIES_STEPS = [
  {
    id: "gameInfo",
    title: "🏟️ Game Info",
    icon: "🏟️",
    fields: [
      { key: "week", type: "text", label: "Week", placeholder: "e.g. 1" },
      {
        key: "game",
        type: "text",
        label: "Game",
        placeholder: "e.g. vs State",
      },
      { key: "quarter", type: "buttons", label: "Quarter", options: "quarter" },
      { key: "time", type: "text", label: "Time", placeholder: "e.g. 12:35" },
      { key: "scoreState", type: "buttons", label: "Score State", options: "scoreState" },
      { key: "driveResult", type: "buttons", label: "Drive Result", options: "driveResult" },
    ],
  },
  {
    id: "fieldPosition",
    title: "📍 Field Position",
    icon: "📍",
    fields: [
      { key: "down", type: "buttons", label: "Down", options: "down" },
      {
        key: "distance",
        type: "buttons",
        label: "Distance",
        options: "distance",
      },
      { key: "hash", type: "buttons", label: "Hash", options: "hash" },
      {
        key: "fieldPosition",
        type: "buttons",
        label: "Field Position",
        options: "fieldPosition",
      },
      {
        key: "yardLine",
        type: "buttons",
        label: "Yard Line",
        options: "yardLine",
      },
      {
        key: "situation",
        type: "buttons",
        label: "Situation",
        options: "situation",
      },
    ],
  },
  {
    id: "offenseInfo",
    title: "🏈 Offense Info",
    icon: "🏈",
    fields: [
      {
        key: "offensePlayType",
        type: "buttons",
        label: "Off. Play Type",
        options: "offensePlayType",
      },
      {
        key: "offenseFormation",
        type: "buttons",
        label: "Off. Formation",
        options: "offenseFormation",
      },
      {
        key: "offensePersonnel",
        type: "text",
        label: "Personnel",
        placeholder: "e.g. 11, 12, 20",
      },
    ],
  },
  {
    id: "defenseInfo",
    title: "🛡️ Defense Info",
    icon: "🛡️",
    fields: [
      {
        key: "defFront",
        type: "buttons",
        label: "Def Front",
        options: "defFront",
      },
      {
        key: "defCoverage",
        type: "buttons",
        label: "Def Coverage",
        options: "defCoverage",
      },
      {
        key: "defStunt",
        type: "buttons",
        label: "Def Stunt",
        options: "defStunt",
      },
      {
        key: "defBlitz",
        type: "buttons",
        label: "Def Blitz",
        options: "defBlitz",
      },
      {
        key: "blitzer1",
        type: "text",
        label: "Blitzer 1",
        placeholder: "Position/Name",
      },
      {
        key: "blitzer2",
        type: "text",
        label: "Blitzer 2",
        placeholder: "Position/Name",
      },
      {
        key: "blitzer3",
        type: "text",
        label: "Blitzer 3",
        placeholder: "Position/Name",
      },
    ],
  },
  {
    id: "keyPlayers",
    title: "👤 Key Players",
    icon: "👤",
    fields: [
      {
        key: "tackler1",
        type: "text",
        label: "Tackler 1",
        placeholder: "Position/Name",
      },
      {
        key: "tackler2",
        type: "text",
        label: "Tackler 2",
        placeholder: "Position/Name",
      },
      {
        key: "tackler3",
        type: "text",
        label: "Tackler 3",
        placeholder: "Position/Name",
      },
      {
        key: "frontStrengthDirection",
        type: "buttons",
        label: "Front Strength Dir",
        options: "direction",
      },
      {
        key: "coverageStrengthDirection",
        type: "buttons",
        label: "Coverage Strength Dir",
        options: "direction",
      },
      {
        key: "poi1Direction",
        type: "buttons",
        label: "POI 1 Direction",
        options: "direction",
      },
      {
        key: "poi2Direction",
        type: "buttons",
        label: "POI 2 Direction",
        options: "direction",
      },
      {
        key: "poi3Direction",
        type: "buttons",
        label: "POI 3 Direction",
        options: "direction",
      },
    ],
  },
  {
    id: "extras",
    title: "📋 Extras",
    icon: "📋",
    fields: [
      {
        key: "turnover",
        type: "buttons",
        label: "Turnover",
        options: "turnover",
      },
      {
        key: "turnoverForcer",
        type: "text",
        label: "Turnover Forcer",
        placeholder: "Name",
      },
      {
        key: "turnoverPlayer",
        type: "text",
        label: "Turnover Player",
        placeholder: "Name",
      },
      {
        key: "tackleForLossPlayer",
        type: "text",
        label: "TFL Player",
        placeholder: "Name",
      },
      { key: "penalty", type: "buttons", label: "Penalty", options: "penalty" },
      {
        key: "penaltyPlayer",
        type: "text",
        label: "Penalty Player",
        placeholder: "Name",
      },
      {
        key: "notes",
        type: "textarea",
        label: "Notes",
        placeholder: "Observations, tendencies, notes…",
      },
    ],
  },
];

// All field keys in CSV column order
const TENDENCIES_CSV_HEADERS = [
  "Opponent",
  "Week",
  "Game",
  "Quarter",
  "Time",
  "Down",
  "Distance",
  "Hash",
  "Field Position",
  "Yard Line",
  "Situation",
  "Offense Play Type",
  "Offense Formation",
  "Def Front",
  "Def Coverage",
  "Def Stunt",
  "Def Blitz",
  "Blitzer 1",
  "Blitzer 2",
  "Blitzer 3",
  "Tackler 1",
  "Tackler 2",
  "Tackler 3",
  "Front Strength Direction",
  "Coverage Strength Direction",
  "Person Of Interest 1 Direction",
  "Person of Interest 2 Direction",
  "Person of Interest 3 Direction",
  "Turnover",
  "Turnover Forcer",
  "Turnover Player",
  "Tackle for Loss Player",
  "Penalty",
  "Penalty Player",
  "Notes",
];

// Map from internal keys to CSV header names
const KEY_TO_CSV = {
  week: "Week",
  game: "Game",
  quarter: "Quarter",
  time: "Time",
  down: "Down",
  distance: "Distance",
  hash: "Hash",
  fieldPosition: "Field Position",
  yardLine: "Yard Line",
  situation: "Situation",
  offensePlayType: "Offense Play Type",
  offenseFormation: "Offense Formation",
  offensePersonnel: "Offense Personnel",
  scoreState: "Score State",
  driveResult: "Drive Result",
  defFront: "Def Front",
  defCoverage: "Def Coverage",
  defStunt: "Def Stunt",
  defBlitz: "Def Blitz",
  blitzer1: "Blitzer 1",
  blitzer2: "Blitzer 2",
  blitzer3: "Blitzer 3",
  tackler1: "Tackler 1",
  tackler2: "Tackler 2",
  tackler3: "Tackler 3",
  frontStrengthDirection: "Front Strength Direction",
  coverageStrengthDirection: "Coverage Strength Direction",
  poi1Direction: "Person Of Interest 1 Direction",
  poi2Direction: "Person of Interest 2 Direction",
  poi3Direction: "Person of Interest 3 Direction",
  turnover: "Turnover",
  turnoverForcer: "Turnover Forcer",
  turnoverPlayer: "Turnover Player",
  tackleForLossPlayer: "Tackle for Loss Player",
  penalty: "Penalty",
  penaltyPlayer: "Penalty Player",
  notes: "Notes",
};

// CSV header → internal key (reverse map)
const CSV_TO_KEY = {};
Object.entries(KEY_TO_CSV).forEach(([k, v]) => {
  CSV_TO_KEY[v] = k;
});

// Columns for the play log table
const TD_COLUMNS = [
  { key: "_num", label: "#", sortable: false, width: "40px" },
  { key: "week", label: "Wk", sortable: true },
  { key: "game", label: "Game", sortable: true },
  { key: "quarter", label: "Qtr", sortable: true },
  { key: "_downDist", label: "Down & Dist", sortable: true, sortKey: "down" },
  { key: "hash", label: "Hash", sortable: true },
  { key: "_fieldPos", label: "Field Pos", sortable: true, sortKey: "yardLine" },
  { key: "scoreState", label: "Score", sortable: true },
  { key: "situation", label: "Situation", sortable: true },
  { key: "offenseFormation", label: "Off Form", sortable: true },
  { key: "offensePersonnel", label: "Personnel", sortable: true },
  { key: "offensePlayType", label: "Off Type", sortable: true },
  { key: "defFront", label: "Def Front", sortable: true },
  { key: "defCoverage", label: "Def Cov", sortable: true },
  { key: "defBlitz", label: "Blitz", sortable: true },
  { key: "defStunt", label: "Stunt", sortable: true },
  { key: "notes", label: "Notes", sortable: false },
  { key: "_actions", label: "Actions", sortable: false },
];

const TD_DEFAULT_VISIBLE = [
  "_num",
  "quarter",
  "_downDist",
  "hash",
  "_fieldPos",
  "offenseFormation",
  "offensePlayType",
  "defFront",
  "defCoverage",
  "defBlitz",
  "notes",
  "_actions",
];

// Filterable fields
const TD_FILTER_FIELDS = [
  { key: "week", label: "Week" },
  { key: "game", label: "Game" },
  { key: "quarter", label: "Quarter", options: "quarter" },
  { key: "down", label: "Down", options: "down" },
  { key: "hash", label: "Hash", options: "hash" },
  { key: "situation", label: "Situation", options: "situation" },
  {
    key: "offensePlayType",
    label: "Off. Play Type",
    options: "offensePlayType",
  },
  {
    key: "offenseFormation",
    label: "Off. Formation",
    options: "offenseFormation",
  },
  { key: "defFront", label: "Def Front", options: "defFront" },
  { key: "defCoverage", label: "Def Coverage", options: "defCoverage" },
  { key: "defBlitz", label: "Blitz", options: "defBlitz" },
  { key: "defStunt", label: "Stunt", options: "defStunt" },
  { key: "scoreState", label: "Score State", options: "scoreState" },
  { key: "driveResult", label: "Drive Result", options: "driveResult" },
];

// ============ Persistence ============

function loadTendencies() {
  tendenciesOpponents = storageManager.get(
    STORAGE_KEYS.DEFENSIVE_TENDENCIES,
    [],
  );
  const settings = storageManager.get(STORAGE_KEYS.TENDENCIES_SETTINGS, {});
  tdVisibleColumns = settings.visibleColumns || [...TD_DEFAULT_VISIBLE];
  tendenciesRapidMode = settings.rapidMode || false;
}

function saveTendencies(opponents = tendenciesOpponents) {
  return storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
}

function _tdConfirmWrite(write, failureMessage) {
  try {
    if (write() === true) return true;
  } catch (error) {
    console.error("Scouting storage write failed:", error);
  }
  showToast(failureMessage, { type: "error", persistent: true });
  return false;
}

function _tdPersistOpponentPlays(opponent, plays, failureMessage) {
  const nextOpponents = tendenciesOpponents.map((entry) => entry === opponent ? { ...entry, plays } : entry);
  return _tdConfirmWrite(() => saveTendencies(nextOpponents), failureMessage);
}

function _tdSaveOpponentPlays(opponent, plays, failureMessage) {
  if (!_tdPersistOpponentPlays(opponent, plays, failureMessage)) return false;
  const previousPlays = opponent.plays;
  opponent.plays = plays;
  try {
    saveTendenciesState(previousPlays);
  } catch (error) {
    console.warn("Could not update scouting undo history:", error);
  }
  return true;
}

function ensureTendenciesOpponent(name) {
  const normalizedName = String(name || "").trim();
  if (!normalizedName) return -1;
  const storedOpponents = storageManager.get(
    STORAGE_KEYS.DEFENSIVE_TENDENCIES,
    [],
  );
  if (Array.isArray(storedOpponents)) {
    tendenciesOpponents = storedOpponents;
  }
  const existingIndex = tendenciesOpponents.findIndex(
    (opponent) =>
      String(opponent?.name || "").trim().toLowerCase() ===
      normalizedName.toLowerCase(),
  );
  if (existingIndex >= 0) return existingIndex;
  const newOpp = {
    id: typeof createPlayId === "function" ? createPlayId("opp") : null, // stable ID (#33)
    name: normalizedName,
    plays: [],
  };
  const nextOpponents = [...tendenciesOpponents, newOpp];
  if (!_tdConfirmWrite(() => saveTendencies(nextOpponents), "The scouting opponent could not be saved. Try again.")) return -1;
  tendenciesOpponents = nextOpponents;
  return tendenciesOpponents.length - 1;
}

function saveTendenciesSettings() {
  storageManager.set(STORAGE_KEYS.TENDENCIES_SETTINGS, {
    visibleColumns: tdVisibleColumns,
    rapidMode: tendenciesRapidMode,
  });
}

// ============ Autosave Draft ============

function scheduleTendenciesAutosave() {
  // Retire the legacy per-tab draft writer. Current scout saves remain
  // module-owned and stale partial forms are no longer restoration sources.
  if (typeof discardDraftData === "function") {
    tendenciesAutosaveTimer = discardDraftData(STORAGE_KEYS.TENDENCIES_DRAFT, tendenciesAutosaveTimer);
  }
  return;

  tendenciesAutosaveTimer = queueAutosave(
    tendenciesAutosaveTimer,
    () => {
      if (!tendenciesCurrentPlay) return;
      persistDraftData(STORAGE_KEYS.TENDENCIES_DRAFT, {
        opponentIndex: tendenciesCurrentOpponent,
        play: { ...tendenciesCurrentPlay },
        editIndex: tendenciesEditIndex,
        wizardStep: tendenciesWizardStep,
        rapidMode: tendenciesRapidMode,
      }, { timestampField: "timestamp" });
    },
    { delay: AUTOSAVE_DEBOUNCE_MS },
  );
}

async function checkTendenciesDraft() {
  // Compatibility no-op; stale form drafts are review/discard only.
  if (!LEGACY_DRAFT_AUTO_RESTORE_ENABLED) return;
  const draft = storageManager.get(STORAGE_KEYS.TENDENCIES_DRAFT, null);
  if (!draft || !draft.play) return;
  if (isDraftExpired(draft)) {
    discardDraftData(STORAGE_KEYS.TENDENCIES_DRAFT);
    return;
  }
  const filledFields = Object.values(draft.play).filter(
    (v) => v && v.trim && v.trim(),
  ).length;
  if (filledFields === 0) return;

  const restore = await showConfirm(
    `You have an unsaved play draft (${filledFields} fields filled).\n\nRestore it?`,
    {
      title: "Restore Draft",
      icon: "💾",
      confirmText: "Restore",
      cancelText: "Discard",
    },
  );
  if (restore) {
    tendenciesCurrentOpponent = draft.opponentIndex;
    tendenciesCurrentPlay = draft.play;
    tendenciesEditIndex = draft.editIndex;
    tendenciesWizardStep = draft.wizardStep;
    tendenciesRapidMode = draft.rapidMode || false;
    if (tendenciesRapidMode) {
      renderRapidChart();
    } else {
      renderWizard();
    }
    showToast("📋 Draft restored");
  } else {
    discardDraftData(STORAGE_KEYS.TENDENCIES_DRAFT);
  }
}

function clearTendenciesDraft() {
  tendenciesAutosaveTimer = discardDraftData(
    STORAGE_KEYS.TENDENCIES_DRAFT,
    tendenciesAutosaveTimer,
  );
}

// ============ Undo/Redo ============

function saveTendenciesState(plays) {
  if (tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  historyManager.saveState("tendencies", plays ?? opp.plays);
  if (typeof syncTendenciesHistoryControls === "function") {
    syncTendenciesHistoryControls();
  }
}

function undoTendencies() {
  if (_tdRestoreHistory("undo", historyManager.tendencies.past.at(-1))) showToast("↩️ Undo");
}

function redoTendencies() {
  if (_tdRestoreHistory("redo", historyManager.tendencies.future.at(-1))) showToast("↪️ Redo");
}

function _tdRestoreHistory(action, plays) {
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp || !plays) return false;
  if (!_tdPersistOpponentPlays(opp, plays, "The film log could not be saved. Try the action again.")) return false;
  opp.plays = historyManager[action]("tendencies", opp.plays);
  renderOpponentDetail();
  return true;
}

// ============ Initialization ============

function initTendencies() {
  renderTendenciesLoading();
  try {
    loadTendencies();
    renderTendenciesHome();
  } catch (err) {
    console.error("initTendencies failed", err);
    renderTendenciesError(err, "initTendencies");
    return;
  }
  initTendenciesKeyboard();
}

function initTendenciesKeyboard() {
  document.removeEventListener("keydown", handleTendenciesKeydown);
  document.addEventListener("keydown", handleTendenciesKeydown);
}

function handleTendenciesKeydown(e) {
  // Only handle when tendencies tab is active
  const panel = document.getElementById("tendencies");
  if (!panel || !panel.classList.contains("active")) return;
  if (!e.defaultPrevented && e.key === "Escape" && tdShowFilters && panel.querySelector(".td-filter-panel")
      && !document.querySelector(".custom-modal-overlay.visible")) {
    e.preventDefault();
    toggleTdFilters();
    return;
  }
  // Don't handle if typing in an input
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  // Don't handle if modal is open
  if (document.querySelector(".custom-modal-overlay")) return;

  const isWizard = tendenciesCurrentPlay !== null;
  const isDetail = tendenciesCurrentOpponent !== null && !isWizard;

  if (isDetail) {
    const opp = tendenciesOpponents[tendenciesCurrentOpponent];
    if (!opp) return;
    const rows = panel.querySelectorAll("#tendenciesPlayLog tr[data-orig]");

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        tdSelectedRow = Math.min(tdSelectedRow + 1, rows.length - 1);
        highlightSelectedRow();
        break;
      case "ArrowUp":
        e.preventDefault();
        tdSelectedRow = rows.length ? Math.max(tdSelectedRow - 1, 0) : -1;
        highlightSelectedRow();
        break;
      case "Enter":
        if (e.target.closest("button, a[href], [role='button']")) break;
        if (rows[tdSelectedRow]) {
          e.preventDefault();
          editTendenciesPlay(Number(rows[tdSelectedRow].dataset.orig));
        }
        break;
      case "Delete":
      case "Backspace":
        if (rows[tdSelectedRow]) {
          e.preventDefault();
          deleteTendenciesPlay(Number(rows[tdSelectedRow].dataset.orig));
        }
        break;
      case "n":
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          startNewPlay();
        }
        break;
      case "f":
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          toggleTdFilters();
        }
        break;
      case "s":
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          toggleTdStats();
        }
        break;
      case "z":
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          if (e.shiftKey) redoTendencies();
          else undoTendencies();
        }
        break;
      case "Escape":
        if (tdBulkMode) {
          e.preventDefault();
          exitBulkMode();
        }
        break;
    }
  }

  if (isWizard && !tendenciesRapidMode) {
    if (e.key === "ArrowRight" && !e.metaKey && !e.ctrlKey) {
      const tag2 = document.activeElement?.tagName;
      if (tag2 !== "INPUT" && tag2 !== "TEXTAREA") {
        e.preventDefault();
        wizardNext();
      }
    }
    if (e.key === "ArrowLeft" && !e.metaKey && !e.ctrlKey) {
      const tag2 = document.activeElement?.tagName;
      if (tag2 !== "INPUT" && tag2 !== "TEXTAREA") {
        e.preventDefault();
        wizardPrev();
      }
    }
  }
}

function highlightSelectedRow() {
  document.querySelectorAll("#tendenciesPlayLog tr[data-orig]").forEach((tr, i) => {
    tr.classList.toggle("td-row-selected", i === tdSelectedRow);
    if (i === tdSelectedRow) scrollElementWithinPanel(tr, { block: "nearest" });
  });
}

// ============ Filtering & Sorting ============

function getFilteredPlays() {
  if (tendenciesCurrentOpponent === null) return [];
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return [];

  let plays = opp.plays.map((p, i) => ({ ...p, _origIndex: i }));

  // Apply search
  const search = tdSearchText.trim().toLowerCase();
  if (search) {
    plays = plays.filter((p) => Object.keys(KEY_TO_CSV).some(
      (k) => String(p[k] ?? "").toLowerCase().includes(search),
    ));
  }

  // Apply filters
  Object.entries(tdFilters).forEach(([key, values]) => {
    if (values && values.length > 0) {
      plays = plays.filter((p) => values.includes(String(p[key] ?? "")));
    }
  });

  // Apply sort
  if (tdSortColumn) {
    const sortKey =
      TD_COLUMNS.find((c) => c.key === tdSortColumn)?.sortKey || tdSortColumn;
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    plays.sort((a, b) => {
      let order = collator.compare(String(a[sortKey] ?? ""), String(b[sortKey] ?? ""));
      if (order === 0 && tdSortColumn === "_downDist") {
        order = collator.compare(String(a.distance ?? ""), String(b.distance ?? ""));
      }
      return tdSortDirection === "asc" ? order : -order;
    });
  }

  return plays;
}

function activeFilterCount() {
  let count = 0;
  Object.values(tdFilters).forEach((v) => {
    if (v && v.length > 0) count++;
  });
  if (tdSearchText.trim()) count++;
  return count;
}

function toggleTdFilters() {
  tdShowFilters = !tdShowFilters;
  renderOpponentDetail();
  const panel = document.getElementById("tdFilterPanel");
  if (tdShowFilters && panel && getComputedStyle(panel).position !== "fixed") {
    revealFilterControls(document.getElementById("tdFiltersButton"), panel);
  }
  const selector = tdShowFilters && document.body.classList.contains("is-phone-screen")
    ? "#tdFilterPanel .td-filter-close"
    : "#tdFiltersButton";
  document.querySelector(selector)?.focus({ preventScroll: true });
}

const debouncedRenderPlayLog = debounce(renderPlayLog, 150);

function setTdSearch(val) {
  tdSearchText = val;
  tdSelectedRow = -1;
  const clearBtn = document.querySelector("#tdSearchInput + .search-clear-btn");
  if (clearBtn) clearBtn.classList.toggle("hidden", !val);
  debouncedRenderPlayLog();
}

function toggleTdFilter(key, value) {
  if (!tdFilters[key]) tdFilters[key] = [];
  const idx = tdFilters[key].indexOf(value);
  if (idx >= 0) {
    tdFilters[key].splice(idx, 1);
    if (tdFilters[key].length === 0) delete tdFilters[key];
  } else {
    tdFilters[key].push(value);
  }
  tdSelectedRow = -1;
  renderPlayLog();
}

function clearTdFilters() {
  const search = document.getElementById("tdSearchInput");
  tdFilters = {};
  if (search) search.value = "";
  setTdSearch("");
  const focusTarget = tdShowFilters && document.body.classList.contains("is-phone-screen")
    ? document.querySelector("#tdFilterPanel .td-filter-close")
    : search;
  focusTarget?.focus({ preventScroll: true });
}

function sortTdColumn(colKey) {
  const col = TD_COLUMNS.find((c) => c.key === colKey);
  if (!col || !col.sortable) return;
  if (tdSortColumn === colKey) {
    tdSortDirection = tdSortDirection === "asc" ? "desc" : "asc";
  } else {
    tdSortColumn = colKey;
    tdSortDirection = "asc";
  }
  tdSelectedRow = -1;
  renderPlayLog();
}

// ============ Column Visibility ============

function toggleTdColumn(colKey) {
  const idx = tdVisibleColumns.indexOf(colKey);
  if (idx >= 0) {
    // Don't allow hiding # or Actions
    if (colKey === "_num" || colKey === "_actions") return;
    tdVisibleColumns.splice(idx, 1);
  } else {
    tdVisibleColumns.push(colKey);
  }
  saveTendenciesSettings();
  renderPlayLog();
}


// ============ Bulk Select ============

function enterBulkMode() {
  tdBulkMode = true;
  tdSelectedPlays.clear();
  renderOpponentDetail();
  document.querySelector('#tendenciesContent [data-action="exitBulkMode"]')?.focus({ preventScroll: true });
}

function exitBulkMode() {
  tdBulkMode = false;
  tdSelectedPlays.clear();
  renderOpponentDetail();
  document.querySelector('#tendenciesContent [data-action="enterBulkMode"]')?.focus({ preventScroll: true });
}

function tdToggleBulkSelect(origIndex) {
  const idx = Number(origIndex);
  if (tdSelectedPlays.has(idx)) {
    tdSelectedPlays.delete(idx);
  } else {
    tdSelectedPlays.add(idx);
  }
  syncTdBulkSelection();
}

function selectAllVisible() {
  const filtered = getFilteredPlays();
  filtered.forEach((p) => tdSelectedPlays.add(p._origIndex));
  syncTdBulkSelection();
}

function deselectAllBulk() {
  tdSelectedPlays.clear();
  syncTdBulkSelection();
}

function _tdBulkSelection() {
  const opponent = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opponent) return null;
  const indices = [...tdSelectedPlays].filter((index) => opponent.plays[index]);
  return indices.length ? { opponent, indices, plays: JSON.stringify(opponent.plays) } : null;
}

function _tdSaveBulkChange(selection, plays, failureMessage) {
  if (selection.opponent !== tendenciesOpponents[tendenciesCurrentOpponent]
      || selection.plays !== JSON.stringify(selection.opponent.plays)
      || selection.indices.length !== tdSelectedPlays.size
      || selection.indices.some((index) => !tdSelectedPlays.has(index))) {
    exitBulkMode();
    showToast("The selected plays changed. Review the Film Log and try again.", { type: "warning" });
    return false;
  }
  return _tdSaveOpponentPlays(selection.opponent, plays, failureMessage);
}

async function bulkDeletePlays() {
  const selection = _tdBulkSelection();
  if (!selection) return;
  const indices = new Set(selection.indices);
  const nextPlays = selection.opponent.plays.filter((_, index) => !indices.has(index));
  const ok = await showConfirm(
    `Delete ${indices.size} selected play${indices.size === 1 ? "" : "s"}?`,
    {
      title: "Bulk Delete",
      icon: "🗑️",
      confirmText: "Delete All",
      danger: true,
    },
  );
  if (!ok || !_tdSaveBulkChange(selection, nextPlays, "Selected plays could not be deleted. Try again.")) return;
  exitBulkMode();
  showToast(`Deleted ${indices.size} play${indices.size === 1 ? "" : "s"}`);
}

async function bulkEditField() {
  const selection = _tdBulkSelection();
  if (!selection) return;
  const fieldOptions = TD_FILTER_FIELDS.map((f) => ({ value: f.key, label: f.label }));
  const fieldChoice = await showListPicker(
    "Which field to bulk edit?",
    fieldOptions,
    { title: "Bulk Edit Field", icon: "✏️" },
  );
  if (!fieldChoice) return;
  const fieldDef = TD_FILTER_FIELDS.find((f) => f.key === fieldChoice);
  if (!fieldDef) return;

  const valueOptions = TENDENCIES_OPTIONS[fieldDef.options] || [];
  const prompt = `Set ${fieldDef.label} to:`;
  const options = { title: "Bulk Edit", iconName: "pencil" };
  const value = valueOptions.length
    ? await showListPicker(prompt, valueOptions.map((entry) => ({ value: entry, label: entry })), options)
    : await showPrompt(prompt, "", options);
  if (value === null) return;
  const indices = new Set(selection.indices);
  const nextPlays = selection.opponent.plays.map((play, index) =>
    indices.has(index) ? { ...play, [fieldDef.key]: value.trim() } : play,
  );
  if (!_tdSaveBulkChange(selection, nextPlays, "Selected plays could not be updated. Try again.")) return;
  exitBulkMode();
  showToast(`Updated ${fieldDef.label} on ${indices.size} play${indices.size === 1 ? "" : "s"}`);
}

// ============ Drag & Drop Reorder ============

function tdDragStart(e, idx) {
  tdDragIndex = idx;
  e.dataTransfer.effectAllowed = "move";
  e.target.closest("tr").classList.add("td-dragging");
}

function tdDragOver(e, idx) {
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  document
    .querySelectorAll(".td-table tbody tr")
    .forEach((tr) => tr.classList.remove("td-drag-over"));
  e.target.closest("tr")?.classList.add("td-drag-over");
}

function tdDrop(e, idx) {
  e.preventDefault();
  document.querySelectorAll(".td-table tbody tr").forEach((tr) => {
    tr.classList.remove("td-drag-over");
    tr.classList.remove("td-dragging");
  });
  if (tdDragIndex === null || tdDragIndex === idx) return;
  if (tdSortColumn || Object.keys(tdFilters).length > 0 || tdSearchText) {
    showToast("⚠️ Clear filters and sort before reordering");
    tdDragIndex = null;
    return;
  }
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  saveTendenciesState();
  const [moved] = opp.plays.splice(tdDragIndex, 1);
  opp.plays.splice(idx, 0, moved);
  saveTendencies();
  tdDragIndex = null;
  renderPlayLog();
  showToast("↕️ Play reordered");
}

function tdDragEnd(e) {
  document.querySelectorAll(".td-table tbody tr").forEach((tr) => {
    tr.classList.remove("td-drag-over");
    tr.classList.remove("td-dragging");
  });
  tdDragIndex = null;
}

// ============ Home View — Opponent List ============


// escapeHTML is now defined in utils.js

// ============ Opponent CRUD ============

function _tdFocusControl(selector) {
  const controls = document.getElementById("tendenciesContent")?.querySelectorAll(selector);
  const visible = controls && Array.from(controls).find((control) => control.getClientRects().length);
  if (visible) focusLayerElement(visible);
}

function _tdFindOpponentIndex(opponents, original, originalIndex) {
  if (original.id) return opponents.findIndex((opponent) => opponent.id === original.id);
  if (JSON.stringify(opponents[originalIndex]) === JSON.stringify(original)) return originalIndex;
  const index = opponents.findIndex((opponent) => opponent.name === original.name);
  return opponents.some((opponent, position) => position !== index && opponent.name === original.name)
    ? -1
    : index;
}

function _tdCommitOpponentList(previous, next, failureMessage, activeIndex) {
  if (!_tdConfirmWrite(() => saveTendencies(next), failureMessage)) return false;
  if (activeIndex !== undefined && !_tdConfirmWrite(
    () => setGameWeek(activeIndex),
    "The active opponent could not be updated. Try again.",
  )) {
    _tdConfirmWrite(() => saveTendencies(previous), "The opponent list could not be restored. Reload Scout to review the saved list.");
    return false;
  }
  tendenciesOpponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, next);
  return true;
}

function _tdOpponentReportChanged(opponents, index) {
  tendenciesOpponents = opponents;
  renderTendenciesHome();
  _tdFocusControl(index >= 0
    ? `.td-opponent-card[data-idx="${index}"] .td-opponent-menu-btn`
    : '[data-action="addTendenciesOpponent"]');
  showToast("The opponent report changed. Review the current report and try again.", { type: "warning" });
}

async function addTendenciesOpponent() {
  const name = await showPrompt("Enter opponent name:", "", {
    title: "New Opponent",
    icon: "🏈",
  });
  if (!name || !name.trim()) return;
  const previous = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  const next = [...previous, { id: createPlayId("opp"), name: name.trim(), plays: [] }];
  if (!_tdCommitOpponentList(previous, next, "The opponent could not be added. Try again.")) return;
  renderTendenciesHome();
  _tdFocusControl('[data-action="addTendenciesOpponent"]');
}

async function renameTendenciesOpponent(idx) {
  const original = tendenciesOpponents[idx];
  if (!original) return;
  const originalName = original.name;
  const name = await showPrompt("Rename opponent:", originalName, {
    title: "Rename",
    icon: "✏️",
  });
  const nextName = name?.trim();
  if (!nextName || nextName === originalName) return;

  const previous = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  const index = _tdFindOpponentIndex(previous, original, idx);
  const opponent = previous[index];
  if (!opponent || opponent.name !== originalName) {
    _tdOpponentReportChanged(previous, index);
    return;
  }
  const next = previous.slice();
  next[index] = { ...opponent, name: nextName };
  const activeIndex = resolveGameWeekOpponent(previous).index;
  const updateIndex = activeIndex === index ? index : undefined;
  if (!_tdCommitOpponentList(previous, next, "The opponent could not be renamed. Try again.", updateIndex)) return;
  renderTendenciesHome();
  _tdFocusControl(`.td-opponent-card[data-idx="${index}"] .td-opponent-menu-btn`);
}

async function deleteTendenciesOpponent(idx) {
  const original = tendenciesOpponents[idx];
  if (!original) return;
  const snapshot = JSON.stringify(original);
  const ok = await showConfirm(
    `Delete "${escapeHtml(original.name)}" and all ${original.plays.length} play(s)? This cannot be undone.`,
    {
      title: "Delete Opponent",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
    },
  );
  if (!ok) return;

  const previous = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  const index = _tdFindOpponentIndex(previous, original, idx);
  if (JSON.stringify(previous[index]) !== snapshot) {
    _tdOpponentReportChanged(previous, index);
    return;
  }
  const next = previous.filter((_, position) => position !== index);
  const { opponent: activeOpponent } = resolveGameWeekOpponent(previous);
  const nextActiveIndex = next.indexOf(activeOpponent);
  const updateIndex = activeOpponent && getGameWeek().opponentIndex !== nextActiveIndex
    ? (nextActiveIndex >= 0 ? nextActiveIndex : null)
    : undefined;
  if (!_tdCommitOpponentList(previous, next, "The opponent could not be deleted. Try again.", updateIndex)) return;
  renderTendenciesHome();
  _tdFocusControl(next.length
    ? `.td-opponent-card[data-idx="${Math.min(index, next.length - 1)}"] .td-opponent-card-main`
    : '[data-action="addTendenciesOpponent"]');
}

// ============ Opponent Detail View ============

function selectTendenciesOpponent(idx) {
  const opp = tendenciesOpponents[idx];
  if (!opp) return;
  tendenciesCurrentOpponent = idx;
  tendenciesEditIndex = -1;
  tdFilters = {};
  tdSearchText = "";
  tdSortColumn = null;
  tdSortDirection = "asc";
  tdSelectedRow = -1;
  tdSelectedPlays.clear();
  tdBulkMode = false;
  tdShowStats = false;
  tdGroupByGame = false;
  tdShowFilters = false;
  tdShowColumns = false;
  historyManager.clear("tendencies");
  // Default to Overview when there are charted plays; Film Log when empty.
  tdShowScoutOverview = opp && opp.plays && opp.plays.length > 0;
  if (tdShowScoutOverview) {
    renderScoutOverview();
  } else {
    renderOpponentDetail();
  }
  _tdFocusControl(".td-detail-header h2");
}


// ============ Filter Panel ============


// ============ Stats Dashboard ============

function toggleTdStats() {
  const trigger = document.activeElement?.dataset.action;
  tdShowStats = !tdShowStats;
  renderOpponentDetail();
  if (trigger === "toggleTdStats") _tdFocusControl('[data-action="toggleTdStats"]');
  else if (trigger === "toggleParentOpen") _tdFocusControl('.td-toolbar [aria-label="More film log tools"]');
}


// ============ Hover Tooltip ============

function showPlayTooltip(e, origIdx) {
  if (tdBulkMode) return;
  hidePlayTooltip();
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp || !opp.plays[origIdx]) return;
  const play = opp.plays[origIdx];

  const fields = Object.entries(KEY_TO_CSV)
    .map(([k, label]) => {
      const val = play[k];
      if (!val) return null;
      return `<div class="td-tip-row"><span class="td-tip-label">${label}</span><span class="td-tip-val">${escapeHtml(val)}</span></div>`;
    })
    .filter(Boolean)
    .join("");

  if (!fields) return;

  const tip = document.createElement("div");
  tip.className = "td-tooltip";
  tip.id = "tdPlayTooltip";
  tip.innerHTML = `<div class="td-tip-title">Play #${origIdx + 1}</div>${fields}`;
  document.body.appendChild(tip);

  // Position near the row, clamped within both horizontal bounds.
  const rect = e.target.closest("tr").getBoundingClientRect();
  const tipWidth = tip.getBoundingClientRect().width;
  const maxLeft = window.innerWidth - tipWidth - 12;
  tip.style.top = rect.bottom + 4 + "px";
  tip.style.left = Math.max(12, Math.min(rect.left, maxLeft)) + "px";
  setTimeout(() => tip.classList.add("td-tip-visible"), 10);
}

function hidePlayTooltip() {
  const tip = document.getElementById("tdPlayTooltip");
  if (tip) tip.remove();
}

// ============ Column Panel Toggle ============

function toggleColumnPanel() {
  const panel = document.getElementById("tdColumnPanel");
  if (!panel) return;
  tdShowColumns = !tdShowColumns;
  panel.hidden = !tdShowColumns;
  document.querySelectorAll('[data-action="toggleColumnPanel"]').forEach((button) => {
    button.setAttribute("aria-expanded", String(tdShowColumns));
  });
}

// ============ Navigation ============

function tendenciesGoHome() {
  const index = tendenciesCurrentOpponent;
  tendenciesCurrentOpponent = null;
  tendenciesCurrentPlay = null;
  tendenciesWizardStep = 0;
  tendenciesEditIndex = -1;
  tdSelectedRow = -1;
  renderTendenciesHome();
  if (index !== null) _tdFocusControl(`.td-opponent-card[data-idx="${index}"] .td-opponent-card-main`);
}

// ============ Play CRUD ============

function createEmptyPlay() {
  const play = {};
  Object.keys(KEY_TO_CSV).forEach((k) => (play[k] = ""));
  return play;
}

function startNewPlay() {
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  tendenciesEditIndex = -1;
  tendenciesCurrentPlay = { ...createEmptyPlay(), _id: createPlayId("scout") };
  tendenciesChartSource = { opponent: opp };

  // Carry forward game-level info from last play
  if (opp.plays.length > 0) {
    const last = opp.plays[opp.plays.length - 1];
    tendenciesCurrentPlay.week = last.week || "";
    tendenciesCurrentPlay.game = last.game || "";
    tendenciesCurrentPlay.quarter = last.quarter || "";
  }

  tendenciesWizardStep = 0;
  if (tendenciesRapidMode) {
    renderRapidChart();
  } else {
    renderWizard();
  }
}

function editTendenciesPlay(idx) {
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  const play = opp?.plays[idx];
  if (!play) return;
  tendenciesEditIndex = idx;
  tendenciesCurrentPlay = { ...play };
  tendenciesChartSource = { opponent: opp, play, snapshot: JSON.stringify(play) };
  tendenciesWizardStep = 0;
  if (tendenciesRapidMode) {
    renderRapidChart();
  } else {
    renderWizard();
  }
}

function duplicateTendenciesPlay(idx) {
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  const play = opp?.plays[idx];
  if (!play) return;
  const next = opp.plays.slice();
  next.splice(idx + 1, 0, { ...play, _id: createPlayId("scout") });
  if (!_tdSaveOpponentPlays(opp, next, "The play could not be duplicated. Try again.")) return;
  renderOpponentDetail();
  showToast("⧉ Play duplicated");
}

async function deleteTendenciesPlay(idx) {
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  const play = opp?.plays[idx];
  if (!play) return;
  const snapshot = JSON.stringify(play);
  const ok = await showConfirm(`Delete play #${idx + 1}?`, {
    title: "Delete Play",
    icon: "🗑️",
    confirmText: "Delete",
    danger: true,
  });
  if (!ok) return;
  if (tendenciesOpponents[tendenciesCurrentOpponent] !== opp || opp.plays[idx] !== play || JSON.stringify(play) !== snapshot) {
    showToast("The film log changed. Review the play and try again.", { type: "warning" });
    if (tendenciesOpponents[tendenciesCurrentOpponent] === opp) renderOpponentDetail();
    return;
  }
  const next = opp.plays.slice();
  next.splice(idx, 1);
  if (!_tdSaveOpponentPlays(opp, next, "The play could not be deleted. Try again.")) return;
  renderOpponentDetail();
  focusChartingAction("deleteTendenciesPlay", idx);
}

// ============ Rapid Chart Mode ============

function toggleRapidMode() {
  tendenciesRapidMode = !tendenciesRapidMode;
  saveTendenciesSettings();
  renderOpponentDetail();
}


// ============ Wizard ============

// ── Keyboard shortcuts for wizard (number keys, Enter, Backspace) ──
let _wizardKeyActive = false;
function _wizardKeyHandler(e) {
  const chart = document.querySelector("#tendencies.active .td-wizard");
  if (!chart || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
    e.target.closest("input, textarea, select, [contenteditable], [role='dialog']")) return;

  // Number keys 1-9 → click corresponding button
  if (e.key >= "1" && e.key <= "9") {
    const field = e.target.closest(".td-field-group") || chart.querySelector(".td-option-grid");
    const option = field?.querySelector(`.td-option-btn[data-key-hint="${e.key}"]`);
    if (option) {
      option.click();
      e.preventDefault();
    }
    return;
  }
  // Enter → advance to next step / save
  if (e.key === "Enter" && !e.target.closest("button, a[href], [role='button']")) {
    e.preventDefault();
    const saveBtn = chart.querySelector(".td-save-btn");
    if (saveBtn) {
      saveBtn.click();
    } else {
      wizardNext();
    }
    return;
  }
  // Backspace → go back
  if (e.key === "Backspace") {
    e.preventDefault();
    wizardPrev();
  }
}

function _enableWizardKeys() {
  if (_wizardKeyActive) return;
  document.addEventListener("keydown", _wizardKeyHandler);
  _wizardKeyActive = true;
}

function _disableWizardKeys() {
  document.removeEventListener("keydown", _wizardKeyHandler);
  _wizardKeyActive = false;
}


function setWizardField(key, value, btnEl) {
  if (!tendenciesCurrentPlay) return;
  if (tendenciesCurrentPlay[key] === value) {
    tendenciesCurrentPlay[key] = "";
  } else {
    tendenciesCurrentPlay[key] = value;
  }
  const focus = document.activeElement === btnEl ? `[data-val="${CSS.escape(value)}"]` : "";
  syncChartOptionField(key, focus);
}

function setWizardFieldFromInput(key) {
  const input = document.getElementById("custom_" + key);
  if (!input || !tendenciesCurrentPlay) return;
  tendenciesCurrentPlay[key] = input.value.trim();
  syncChartOptionField(key, document.activeElement === input ? ".td-custom-input" : '[data-action="setWizardFieldFromInput"]');
}

function setWizardFieldDirect(key, value) {
  if (!tendenciesCurrentPlay) return;
  tendenciesCurrentPlay[key] = value;
  scheduleTendenciesAutosave();
}

function clearWizardField(key) {
  if (!tendenciesCurrentPlay) return;
  tendenciesCurrentPlay[key] = "";
  syncChartOptionField(key, ".td-custom-input");
}

function goToWizardStep(idx) {
  if (idx >= 0 && idx < TENDENCIES_STEPS.length) {
    tendenciesWizardStep = idx;
    renderWizard();
  }
}

function wizardNext() {
  if (tendenciesWizardStep < TENDENCIES_STEPS.length - 1) {
    tendenciesWizardStep++;
    renderWizard();
  }
}

function wizardPrev() {
  if (tendenciesWizardStep > 0) {
    tendenciesWizardStep--;
    renderWizard();
  }
}

function skipStep() {
  wizardNext();
}

function cancelWizard() {
  const index = tendenciesEditIndex;
  _disableWizardKeys();
  tendenciesCurrentPlay = null;
  tendenciesEditIndex = -1;
  tendenciesChartSource = null;
  clearTendenciesDraft();
  renderOpponentDetail();
  focusChartingAction("editTendenciesPlay", index);
}

async function saveWizardPlay() {
  if (!tendenciesCurrentPlay || tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;

  const source = tendenciesChartSource;
  const index = source?.play ? opp.plays.indexOf(source.play) : tendenciesEditIndex;
  if (source && (source.opponent !== opp ||
    (source.play && (index < 0 || JSON.stringify(source.play) !== source.snapshot)))) {
    showToast("The film log changed. Your chart is still open.", { type: "warning", persistent: true });
    return false;
  }
  const nextPlays = opp.plays.slice();
  if (index >= 0) {
    nextPlays[index] = { ...tendenciesCurrentPlay };
  } else {
    nextPlays.push({ ...tendenciesCurrentPlay });
  }

  if (!_tdSaveOpponentPlays(opp, nextPlays, "The play could not be saved. Your chart is still open. Keep this tab open and try Save again.")) return false;
  tendenciesCurrentPlay = null;
  tendenciesEditIndex = -1;
  tendenciesChartSource = null;
  _disableWizardKeys();
  try {
    clearTendenciesDraft();
  } catch (error) {
    // The play is already saved. A failed legacy-draft cleanup can be retried
    // through Recovery Center without submitting the play a second time.
    console.warn("Could not retire the scouting draft:", error);
  }

  const addMore = await showConfirm("Play saved! Add another play?", {
    title: "✅ Play Saved",
    icon: "🏈",
    confirmText: "Add Another",
    cancelText: "Done",
  });
  if (addMore) {
    startNewPlay();
  } else {
    renderOpponentDetail();
    if (typeof focusChartingAction === "function") focusChartingAction("editTendenciesPlay", index);
  }
  return true;
}

// ============ Print View ============


// ============ Export ============


// ============ Import JSON ============


// ============ Import CSV ============


// ============ Download Helper ============


// ============ Game Week Integration ============

// ============ Delegation Helper Functions ============

/** Clear the search text and re-render */
function clearTdSearch() {
  const search = document.getElementById("tdSearchInput");
  if (search) search.value = "";
  setTdSearch("");
  search?.focus({ preventScroll: true });
}

function tdSelectAllToggle(event) {
  const checkbox = event.target;
  checkbox.closest("table").querySelectorAll("tr[data-orig]").forEach((row) => {
    const index = Number(row.dataset.orig);
    if (checkbox.checked) tdSelectedPlays.add(index);
    else tdSelectedPlays.delete(index);
  });
  syncTdBulkSelection();
}

// ============ Container-Scoped Delegation ============

document.addEventListener("DOMContentLoaded", () => {
  const container = document.getElementById("tendenciesContent");
  if (!container) return;

  // ── Drag delegation for play log rows ──
  container.addEventListener("dragstart", (e) => {
    const row = e.target.closest("tr[data-drag='tdPlayRow']");
    if (row) tdDragStart(e, parseInt(row.dataset.orig, 10));
  });
  container.addEventListener("dragover", (e) => {
    const row = e.target.closest("tr[data-drag='tdPlayRow']");
    if (row) tdDragOver(e, parseInt(row.dataset.orig, 10));
  });
  container.addEventListener("drop", (e) => {
    const row = e.target.closest("tr[data-drag='tdPlayRow']");
    if (row) tdDrop(e, parseInt(row.dataset.orig, 10));
  });
  container.addEventListener("dragend", (e) => {
    const row = e.target.closest("tr[data-drag='tdPlayRow']");
    if (row) tdDragEnd(e);
  });

  // ── Mouse delegation for play tooltips ──
  container.addEventListener(
    "mouseenter",
    (e) => {
      const row = e.target.closest("tr[data-orig]");
      if (row) {
        showPlayTooltip(e, parseInt(row.dataset.orig, 10));
      }
    },
    true,
  );
  container.addEventListener(
    "mouseleave",
    (e) => {
      const row = e.target.closest("tr[data-orig]");
      if (row) {
        hidePlayTooltip();
      }
    },
    true,
  );

  // ── Keydown delegation for wizard inputs ──
  container.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    // Custom input → set the field value
    const customInput = e.target.closest(".td-custom-input");
    if (customInput && customInput.dataset.wizardKey) {
      e.preventDefault();
      setWizardFieldFromInput(customInput.dataset.wizardKey);
      return;
    }
    // Text input → advance wizard
    const textInput = e.target.closest(".td-text-input");
    if (textInput && !tendenciesRapidMode) {
      e.preventDefault();
      wizardNext();
      return;
    }
  });
});

/**
 * Check if a given opponent index is the active game week opponent
 */
function isActiveGameWeekOpponent(opponentIndex) {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  if (!gw || typeof resolveGameWeekOpponent !== "function") return false;
  return resolveGameWeekOpponent(tendenciesOpponents, gw).index === opponentIndex;
}

/**
 * Set the given opponent as the active game week opponent from within the tendencies tab
 */
function setAsActiveOpponent(opponentIndex) {
  const original = tendenciesOpponents[opponentIndex];
  if (!original) return;
  const opponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
  const index = _tdFindOpponentIndex(opponents, original, opponentIndex);
  if (index === -1) {
    tendenciesCurrentOpponent = null;
    _tdOpponentReportChanged(opponents, index);
    return;
  }
  if (!_tdConfirmWrite(() => setGameWeek(index), "The active opponent could not be updated. Try again.")) return;
  const fromMenu = document.activeElement?.dataset.action === "toggleParentOpen";
  tendenciesOpponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, opponents);
  tendenciesCurrentOpponent = index;
  if (tdShowScoutOverview) renderScoutOverview();
  else renderOpponentDetail();
  _tdFocusControl(fromMenu
    ? ".td-tablet-header-actions .td-tablet-more-trigger"
    : '[data-action="setAsActiveOpponent"]');
  showToast(`🏈 ${tendenciesOpponents[index].name} set as active opponent`);
}

// Fingerprint the selected film separately from the destination board.
function scoutReviewKey(opp = getActiveOpponent()) {
  const week = getGameWeek();
  return JSON.stringify([week.opponentId, week.opponentName, opp?.id, opp?.name, opp?.plays]);
}

function scoutSampleLabel(intel) {
  const filters = intel.filters;
  const scope = [];
  if (filters.down?.length) scope.push("Down " + filters.down.join("/"));
  if (filters.distRange) {
    const [min, max] = filters.distRange;
    scope.push((max === 99 ? min + "+" : min + "–" + max) + " yards");
  }
  if (filters.situation?.length) scope.push(filters.situation.join(" / "));
  if (filters.yardRange) scope.push(filters.fieldPos + " " + filters.yardRange.join("–"));
  if (filters.offenseFormation) scope.push(filters.offenseFormation);
  const sample = !intel.available ? "No charted snaps" : !intel.total ? "No matching snaps"
    : intel.total + " of " + intel.available + " snaps";
  const games = new Set(intel.plays.map(_tdGameKey));
  const source = [...games].slice(0, 2).join(", ") + (games.size > 2 ? " +" + (games.size - 2) + " more" : "");
  return [intel.opponentName, scope.join(" · ") || "All situations", sample, source].filter(Boolean).join(" · ");
}

function scoutBlitzStats(rows) {
  let blitzSample = 0;
  let blitzCount = 0;
  for (const play of rows) {
    const value = String(play.defBlitz || "").trim().toLowerCase();
    if (!value) continue;
    blitzSample++;
    if (value !== "none") blitzCount++;
  }
  return { blitzSample, blitzCount, blitzRate: blitzSample ? Math.round(100 * blitzCount / blitzSample) : null };
}

function scoutBlitzLabel({ blitzRate, blitzSample, blitzCount }) {
  return blitzRate == null ? "Uncharted" : `${blitzRate}% (${blitzCount}/${blitzSample} marked)`;
}

function queryTendencies(opponent, filters = {}) {
  const rows = Array.isArray(opponent?.plays) ? opponent.plays : [];
  const matched = rows.filter((p) => {
    // Down filter
    if (filters.down && filters.down.length > 0) {
      if (!filters.down.includes(String(p.down))) return false;
    }
    // Distance range filter
    if (filters.distRange) {
      const dist = parseFloat(p.distance);
      if (isNaN(dist)) return false;
      if (dist < filters.distRange[0] || dist > filters.distRange[1])
        return false;
    }
    // Situation filter
    if (filters.situation && filters.situation.length > 0) {
      if (!filters.situation.includes(p.situation)) return false;
    }
    // Field position
    if (filters.fieldPos) {
      const fp = (p.fieldPosition || "").toLowerCase();
      if (fp !== filters.fieldPos) return false;
    }
    // Yard range
    if (filters.yardRange) {
      const yl = parseInt(p.yardLine, 10);
      if (isNaN(yl)) return false;
      if (yl < filters.yardRange[0] || yl > filters.yardRange[1]) return false;
    }
    // Offense formation filter (for smart suggestions)
    if (filters.offenseFormation) {
      if (
        (p.offenseFormation || "").toLowerCase() !==
        filters.offenseFormation.toLowerCase()
      )
        return false;
    }
    return true;
  });

  const total = matched.length;

  // Count distributions
  function topN(field, n) {
    const counts = Object.create(null);
    matched.forEach((p) => {
      const val = String(p[field] || "").trim();
      if (val && val.toLowerCase() !== "none") counts[val] = (counts[val] || 0) + 1;
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([term, count]) => ({
        term,
        count,
        pct: total > 0 ? Math.round((count / total) * 100) : 0,
        family: normalizeDefense(
          term,
          field === "defFront"
            ? "front"
            : field === "defCoverage"
              ? "coverage"
              : field === "defBlitz"
                ? "blitz"
                : "stunt",
        ),
      }));
  }

  const topFront = topN("defFront", 5);
  const topCoverage = topN("defCoverage", 5);
  const topBlitz = topN("defBlitz", 5);
  const topStunt = topN("defStunt", 5);
  const { blitzRate, blitzCount, blitzSample } = scoutBlitzStats(matched);

  // Build human-readable summary
  let summary = "";
  if (total === 0) {
    summary = "No data for this situation";
  } else {
    const parts = [];
    if (topFront.length > 0)
      parts.push(`Front: ${topFront[0].term} (${topFront[0].pct}%)`);
    if (topCoverage.length > 0)
      parts.push(`Cov: ${topCoverage[0].term} (${topCoverage[0].pct}%)`);
    parts.push("Blitz · " + scoutBlitzLabel({ blitzRate, blitzCount, blitzSample }));
    const count = `${total} ${total === 1 ? "play" : "plays"}`;
    summary = parts.length ? `${count} — ${parts.join(" • ")}` : count;
  }

  return {
    plays: matched,
    opponentName: opponent?.name || "",
    filters,
    available: rows.length,
    blitzCount,
    blitzSample,
    topFront,
    topCoverage,
    topBlitz,
    topStunt,
    blitzRate,
    summary,
    total,
  };
}

function getTendenciesForCategory(categoryId, opp = getActiveOpponent()) {
  if (!opp) return null;
  const filters = SITUATION_TO_TENDENCIES[categoryId];
  if (!filters) return null;
  return queryTendencies(opp, filters);
}

function scorePlayForSituation(play, category, intel) {
  let score = 0;
  const reasons = [];
  const warnings = [];

  // Eligibility is checked before ranking. Use the same aliases and
  // multi-value fields as the editor for each scoring component.
  for (const [field, value, points, reason] of [
    ["preferredDown", category.down, 30, `Down ${category.down}`],
    ["preferredDistance", category.distance, 20, category.distance],
    ["preferredSituation", category.situation, 25, category.situation],
    ["preferredFieldPosition", category.position, 15, category.position],
  ]) {
    if (value && playPreferenceMatches(play, field, [value])) {
      score += points;
      reasons.push(reason);
    }
  }

  // 5. Dead-vs check — penalize if dead vs opponent's common look
  if (intel && intel.total > 0 && play.deadVs) {
    // Check against top coverage
    if (intel.topCoverage.length > 0) {
      const { isDead, reasons: deadReasons } = checkDeadVs(
        play,
        intel.topCoverage[0].term,
        null,
      );
      if (isDead) {
        const penalty = intel.topCoverage[0].pct >= 30 ? -40 : -20;
        score += penalty;
        deadReasons.forEach((r) =>
          warnings.push(`⚠️ ${r} (${intel.topCoverage[0].pct}% of the time)`),
        );
      }
    }
    // Check against top front
    if (intel.topFront.length > 0) {
      const { isDead, reasons: deadReasons } = checkDeadVs(
        play,
        null,
        intel.topFront[0].term,
      );
      if (isDead) {
        const penalty = intel.topFront[0].pct >= 30 ? -30 : -15;
        score += penalty;
        deadReasons.forEach((r) =>
          warnings.push(`⚠️ ${r} (${intel.topFront[0].pct}% of the time)`),
        );
      }
    }
  }

  return { score, reasons, warnings };
}

// ── Film grouping by game (#86-87) ──────────────────────────────────────────

function toggleGroupByGame() {
  tdGroupByGame = !tdGroupByGame;
  tdSelectedRow = -1;
  renderOpponentDetail();
  document.querySelector('#tendenciesContent button[data-action="toggleGroupByGame"]')?.focus({ preventScroll: true });
}

// Returns a display label for a play's game source.
function _tdGameKey(play) {
  const parts = [play.week ? `Wk ${play.week}` : "", play.game || ""].filter(Boolean);
  return parts.join(" — ") || "No Game Label";
}

// Returns all unique game keys for an opponent's plays, in charting order.
function _tdGetGameGroups(plays) {
  const seen = new Map();
  plays.forEach((p) => {
    const key = _tdGameKey(p);
    seen.set(key, (seen.get(key) || 0) + 1);
  });
  return [...seen.entries()].map(([label, count]) => ({ label, count }));
}


// ── Scout Report Archives (#99) ────────────────────────────────
/**
 * Archive the current opponent's scouting data as a labelled report snapshot.
 */
async function archiveTendenciesReport() {
  if (tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp || opp.plays.length === 0) {
    showModal("No plays to archive.", { title: "Archive Report", icon: "📦" });
    return;
  }
  const gw = getGameWeek();
  const defaultLabel = (gw.opponentName === opp.name && gw.weekLabel) || new Date().toLocaleDateString();
  const playState = JSON.stringify(opp.plays);
  const label = await showPrompt(
    "Label for this scout report archive:",
    defaultLabel,
    { title: "Archive Scout Report", placeholder: "Week 8 vs Opponent" },
  );
  if (label === null) return;
  if (!label.trim()) {
    showToast("Enter a label for the archived report.", { type: "warning" });
    return;
  }
  if (tendenciesOpponents[tendenciesCurrentOpponent] !== opp || JSON.stringify(opp.plays) !== playState) {
    showToast("The film log changed. Review the current plays before archiving.", { type: "warning" });
    return;
  }

  const archives = storageManager.get(STORAGE_KEYS.TENDENCIES_REPORTS, []);
  archives.unshift({
    opponentId: opp.id || null,
    opponentName: opp.name,
    label: label.trim(),
    archivedAt: new Date().toISOString(),
    plays: JSON.parse(playState),
  });
  if (archives.length > 30) archives.splice(30);
  if (!_tdConfirmWrite(() => storageManager.set(STORAGE_KEYS.TENDENCIES_REPORTS, archives), "The scout report could not be archived. Its plays remain in Scouting.")) return false;
  showToast("Scout report archived.", { type: "success" });
  return true;
}

/**
 * Show the scout report archives for the current opponent and optionally restore.
 */
async function showTendenciesReportArchive() {
  const archives = storageManager.get(STORAGE_KEYS.TENDENCIES_REPORTS, []);
  if (tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;
  const oppArchives = archives.filter((archive) =>
    archive.opponentId ? archive.opponentId === opp.id : archive.opponentName === opp.name,
  );
  const playState = JSON.stringify(opp.plays);

  if (oppArchives.length === 0) {
    await showModal("No archived reports for this opponent.", { title: "Scout Report Archives", icon: "📦" });
    return;
  }

  const items = oppArchives.map((entry) => {
    const date = entry.archivedAt ? new Date(entry.archivedAt).toLocaleDateString() : "";
    return {
      value: String(archives.indexOf(entry)),
      label: `${entry.label} — ${entry.plays.length} plays${date ? " (" + date + ")" : ""}`,
    };
  });

  const picked = await showListPicker("Select a report to restore:", items, {
    title: "Scout Report Archives",
    icon: "📦",
  });
  if (picked === null) return;

  const entry = archives[parseInt(picked, 10)];
  if (!entry) return;

  const ok = await showConfirm(
    `Restore archived report: <strong>${escapeHtml(entry.label)}</strong> (${entry.plays.length} plays)?<br>This will replace the current plays for <strong>${escapeHtml(opp.name)}</strong>.`,
    { title: "Restore Scout Report", confirmText: "Restore", cancelText: "Cancel", danger: true },
  );
  if (!ok) return;

  const storedOpponent = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []).find((row) =>
    opp.id ? row.id === opp.id : row.name === opp.name,
  );
  if (tendenciesOpponents[tendenciesCurrentOpponent] !== opp ||
      JSON.stringify(opp.plays) !== playState || JSON.stringify(storedOpponent?.plays) !== playState) {
    showToast("The film log changed. Review the current plays before restoring.", { type: "warning" });
    return false;
  }
  if (!_tdSaveOpponentPlays(opp, safeDeepClone(entry.plays), "The scout report could not be restored. Your current plays are unchanged.")) return false;
  renderOpponentDetail();
  showToast("Scout report restored.", { type: "success" });
  return true;
}

// ── Scout Presentation Mode (#97) ──────────────────────────────
/**
 * Toggle fullscreen presentation overlay for the stats dashboard.
 */
function toggleScoutPresentation() {
  let overlay = document.getElementById("scoutPresentOverlay");
  if (overlay) {
    closeLayer(overlay);
    overlay.remove();
    return;
  }
  if (tendenciesCurrentOpponent === null) return;
  const opp = tendenciesOpponents[tendenciesCurrentOpponent];
  if (!opp) return;

  const statsHtml = renderStatsDashboard(opp);

  overlay = document.createElement("div");
  overlay.id = "scoutPresentOverlay";
  overlay.className = "scout-present-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "scoutPresentTitle");
  overlay.innerHTML = `
    <div class="scout-present-header">
      <h2 id="scoutPresentTitle" class="scout-present-title">${escapeHtml(opp.name)} — Scout Overview</h2>
      <button type="button" class="btn btn-sm" data-action="toggleScoutPresentation">✕ Exit</button>
    </div>
    <div class="scout-present-body">${statsHtml}</div>`;
  document.body.appendChild(overlay);
  openLayer(overlay, {
    id: overlay.id,
    initialFocus: overlay.querySelector("button"),
    scrollElement: overlay.querySelector(".scout-present-body"),
    onEscape: toggleScoutPresentation,
  });
}

// NOTE: sendScoutRecsToGamePlan() lives in tendencies-render.js (the modern
// _tdScoutRecs-based implementation). A stale duplicate used to live here and,
// because tendencies.js loads AFTER tendencies-render.js, it silently shadowed
// the real one. Removed 2026-07 during the hardening audit. Do not re-add a
// second top-level definition — global-scope duplicates are shadow bugs.

// ── Charting Templates (#89) ────────────────────────────────────
const BUILTIN_CHARTING_TEMPLATES = [
  { id: "4-3-cover2", label: "4-3 / Cover 2", front: "4-3", coverage: "Cover 2" },
  { id: "4-3-cover3", label: "4-3 / Cover 3", front: "4-3", coverage: "Cover 3" },
  { id: "3-4-cover2", label: "3-4 / Cover 2", front: "3-4", coverage: "Cover 2" },
  { id: "3-4-cover3", label: "3-4 / Cover 3", front: "3-4", coverage: "Cover 3" },
  { id: "odd-quarters", label: "Odd / Quarters", front: "Odd", coverage: "Quarters" },
  { id: "4-2-5-cover1", label: "4-2-5 / Cover 1", front: "4-2-5", coverage: "Cover 1" },
  { id: "3-3-5-cover4", label: "3-3-5 / Cover 4", front: "3-3-5", coverage: "Cover 4" },
  { id: "nickel-cover2", "label": "Nickel / Cover 2", front: "Nickel", coverage: "Cover 2" },
];

/**
 * Render the charting template quick-select bar for the rapid chart form (#89).
 */
function renderChartingTemplateBar() {
  const btns = BUILTIN_CHARTING_TEMPLATES.map((tpl) =>
    `<button type="button" class="btn btn-sm td-chart-tpl-btn" data-action="applyChartingTemplate" data-arg="${escapeAttr(tpl.id)}" aria-pressed="${_chartingTemplateMatches(tpl)}">${escapeHtml(tpl.label)}</button>`,
  ).join("");
  return `<div class="td-chart-tpl-bar" role="group" aria-label="Charting templates"><span class="td-chart-tpl-label">Templates</span>${btns}</div>`;
}

function _chartingTemplateMatches(template) {
  return tendenciesCurrentPlay?.defFront === template.front && tendenciesCurrentPlay?.defCoverage === template.coverage;
}

function syncChartingTemplates() {
  for (const button of document.querySelectorAll("#tendenciesContent .td-chart-tpl-btn")) {
    const template = BUILTIN_CHARTING_TEMPLATES.find(({ id }) => id === button.dataset.arg);
    button.setAttribute("aria-pressed", String(template && _chartingTemplateMatches(template)));
  }
}

/**
 * Apply a charting template to the current rapid-chart play fields (#89).
 * @param {string} id - template ID
 */
function applyChartingTemplate(id) {
  const tpl = BUILTIN_CHARTING_TEMPLATES.find((t) => t.id === id);
  if (!tpl || !tendenciesCurrentPlay) return;

  tendenciesCurrentPlay.defFront = tpl.front;
  tendenciesCurrentPlay.defCoverage = tpl.coverage;
  syncChartOptionField("defFront");
  syncChartOptionField("defCoverage");
}
