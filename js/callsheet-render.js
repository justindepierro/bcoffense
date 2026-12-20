// Call Sheet Render Layer
// Pure UI rendering functions extracted from callsheet.js
// Depends on: callsheet state (callSheet, callSheetSettings, csSortCriteria, etc.)
//            callsheet-categories.js (getCategoryDisplayName, getCategoryColor)
//            storage.js, utils.js, dom-helpers.js, tendencies.js

// ============ CONSTANTS (replicated from callsheet.js) ============

// Centralized category color palette (mirrors CSS --cat-* tokens)
const CS_COLORS = {
  red: "#dc3545",
  yellow: "#ffc107",
  orange: "#fd7e14",
  green: "#28a745",
  blue: "#007bff",
  purple: "#6f42c1",
  teal: "#17a2b8",
  gray: "#6c757d",
};

// Call sheet categories with colors and filters - FRONT PAGE
const CALLSHEET_FRONT = [
  // Row 1
  {
    id: "2nd-medium",
    name: "2nd Down Medium (4-6)",
    color: CS_COLORS.red,
    down: "2",
    distance: "Medium",
    position: null,
  },
  {
    id: "2nd-long",
    name: "2nd and Long (7+)",
    color: CS_COLORS.red,
    down: "2",
    distance: "Long",
    position: null,
  },
  {
    id: "3rd-short-1-3",
    name: "3rd and Short (1-3)",
    color: CS_COLORS.yellow,
    down: "3",
    distance: "Short",
    position: null,
  },
  {
    id: "short-yardage",
    name: "Short Yardage",
    color: CS_COLORS.orange,
    situation: "Short Yardage",
    position: null,
  },
  {
    id: "gbot",
    name: '"G-B-O-T"',
    color: CS_COLORS.purple,
    situation: "G-B-O-T",
  },
  {
    id: "3rd-short-2down",
    name: "3rd and Short (2 Down)",
    color: CS_COLORS.yellow,
    manual: true,
    position: null,
  },
  {
    id: "rz-20",
    name: "Red Zone +20",
    color: CS_COLORS.green,
    situation: null,
    position: "Fringe",
  },
  {
    id: "4th-down",
    name: "4th Down",
    color: CS_COLORS.purple,
    down: "4",
    distance: null,
    position: null,
  },
  {
    id: "3rd-medium",
    name: "3rd and Medium (4-6)",
    color: CS_COLORS.yellow,
    down: "3",
    distance: "Medium",
    position: null,
  },
  {
    id: "rz-10",
    name: "Red Zone +10",
    color: CS_COLORS.green,
    situation: null,
    position: "Hi-RZ",
  },
  {
    id: "4-minute",
    name: "4 Minute",
    color: CS_COLORS.yellow,
    situation: "4 Minute",
    position: null,
  },
  {
    id: "3rd-long",
    name: "3rd and Long (7+)",
    color: CS_COLORS.yellow,
    down: "3",
    distance: "Long",
    position: null,
  },
  {
    id: "rz-5",
    name: "Red Zone +5",
    color: CS_COLORS.green,
    situation: null,
    position: "Lo-RZ",
  },
  {
    id: "2-minute",
    name: "2 Minute",
    color: CS_COLORS.yellow,
    situation: "2 Minute",
    position: null,
  },
  {
    id: "backed-up",
    name: "Backed Up",
    color: CS_COLORS.gray,
    situation: null,
    position: "Backed Up",
  },
  {
    id: "goal-line",
    name: "Goal Line (5 and In)",
    color: CS_COLORS.orange,
    position: "Goal Line",
  },
  {
    id: "last-plays",
    name: "LAST PLAYS",
    color: CS_COLORS.red,
    situation: "Last Play",
  },
  {
    id: "saigon",
    name: "SAIGON",
    color: CS_COLORS.gray,
    situation: null,
    position: "Saigon",
  },
  {
    id: "must-haves",
    name: "MUST HAVES AND FUN",
    color: CS_COLORS.teal,
    situation: null,
    position: null,
    manual: true,
  },
];

// Call sheet categories - BACK PAGE (play types & player-specific)
const CALLSHEET_BACK = [
  // Column 1: Play Types
  {
    id: "openers",
    name: "Openers",
    color: CS_COLORS.green,
    situation: "Opener",
    manual: false,
  },
  {
    id: "1st-down",
    name: "1st Down",
    color: CS_COLORS.yellow,
    down: "1",
    distance: null,
    position: null,
  },
  {
    id: "perimeter-screens",
    name: "Perimeter Screens",
    color: CS_COLORS.teal,
    playType: "Screen",
    manual: false,
  },
  {
    id: "screen",
    name: "Screen",
    color: CS_COLORS.teal,
    playType: "Screen",
    manual: false,
  },
  {
    id: "p-and-10",
    name: "P and 10",
    color: CS_COLORS.yellow,
    situation: "P and 10",
    position: null,
    manual: false,
  },
  {
    id: "2-point",
    name: "2 Point Plays",
    color: CS_COLORS.green,
    situation: "Two-Point Conversion",
  },
  {
    id: "base-run",
    name: "Base run",
    color: CS_COLORS.green,
    playType: "Run",
    manual: false,
  },
  {
    id: "run-options",
    name: "Run Options",
    color: CS_COLORS.green,
    playType: "Run Option",
    manual: false,
  },
  {
    id: "base-pass",
    name: "Base Pass",
    color: CS_COLORS.yellow,
    playType: "Pass",
    manual: false,
  },
  {
    id: "quick",
    name: "Quick",
    color: CS_COLORS.yellow,
    playType: "Quick",
    manual: false,
  },
  {
    id: "play-action",
    name: "Play Action",
    color: CS_COLORS.teal,
    playType: "Play Action",
    manual: false,
  },
  {
    id: "rpos",
    name: "RPOs",
    color: CS_COLORS.orange,
    playType: "RPO",
    manual: false,
  },
  {
    id: "player1",
    name: "Lucas",
    color: CS_COLORS.yellow,
    playerSpecific: true,
    manual: true,
  },
  {
    id: "player2",
    name: "Marco",
    color: CS_COLORS.green,
    playerSpecific: true,
    manual: true,
  },
  {
    id: "player3",
    name: "Diego",
    color: CS_COLORS.orange,
    playerSpecific: true,
    manual: true,
  },
  {
    id: "player4",
    name: "Danny",
    color: CS_COLORS.teal,
    playerSpecific: true,
    manual: true,
  },
  {
    id: "player5",
    name: "Jovani",
    color: CS_COLORS.green,
    playerSpecific: true,
    manual: true,
  },
  {
    id: "movement",
    name: "Movement Passes",
    color: CS_COLORS.purple,
    playType: "Movement",
    manual: false,
  },
];

// Combined categories for reference
const CALLSHEET_CATEGORIES = [...CALLSHEET_FRONT, ...CALLSHEET_BACK];

// Immutable snapshots used by rebuildCallSheetCategoryRegistry as the base source
const BASE_CALLSHEET_FRONT = CALLSHEET_FRONT.slice();
const BASE_CALLSHEET_BACK = CALLSHEET_BACK.slice();

// Header color choices for category color pickers (consumed by
// callsheet-categories.js and callsheet-layout.js). Restored after 942f0ec.
const CS_HEADER_COLOR_OPTIONS = [
  { name: "Red", value: CS_COLORS.red },
  { name: "Yellow", value: CS_COLORS.yellow },
  { name: "Orange", value: CS_COLORS.orange },
  { name: "Green", value: CS_COLORS.green },
  { name: "Blue", value: CS_COLORS.blue },
  { name: "Purple", value: CS_COLORS.purple },
  { name: "Teal", value: CS_COLORS.teal },
  { name: "Gray", value: CS_COLORS.gray },
];

// Built-in 7-on-7 call sheet template identifier (consumed by callsheet-templates.js)
const CS_SEVEN_ON_SEVEN_TEMPLATE_ID = "builtin-7on7-passing";

const CS_SEVEN_ON_SEVEN_CATEGORIES = [
  {
    id: "cs-7on7-openers",
    name: "Openers",
    color: CS_COLORS.green,
    manual: false,
    target: 5,
    note: "First calls for the tournament script.",
    criteria: { situation: ["opener"] },
  },
  {
    id: "cs-7on7-first-down",
    name: "1st Down",
    color: CS_COLORS.yellow,
    manual: false,
    target: 5,
    note: "Early-down calls that keep the full menu open.",
    criteria: { down: ["1"] },
  },
  {
    id: "cs-7on7-second-down",
    name: "2nd Down",
    color: CS_COLORS.red,
    manual: false,
    target: 5,
    note: "Best calls for staying on schedule.",
    criteria: { down: ["2"] },
  },
  {
    id: "cs-7on7-third-down",
    name: "3rd Down",
    color: CS_COLORS.yellow,
    manual: false,
    target: 5,
    note: "Short and medium conversion calls.",
    criteria: { down: ["3"], distance: ["short", "medium"] },
  },
  {
    id: "cs-7on7-third-long",
    name: "3rd & Long",
    color: CS_COLORS.orange,
    manual: false,
    target: 4,
    note: "Long-yardage conversion calls.",
    criteria: { down: ["3"], distance: ["long"] },
  },
  {
    id: "cs-7on7-marco",
    name: "Marco",
    color: CS_COLORS.green,
    manual: false,
    target: 3,
    note: "Designed touches and matchup calls for Marco.",
    criteria: { keyPlayer: "Marco" },
  },
  {
    id: "cs-7on7-diego",
    name: "Diego",
    color: CS_COLORS.orange,
    manual: false,
    target: 3,
    note: "Designed touches and matchup calls for Diego.",
    criteria: { keyPlayer: "Diego" },
  },
  {
    id: "cs-7on7-jayce",
    name: "Jayce",
    color: CS_COLORS.teal,
    manual: false,
    target: 3,
    note: "Designed touches and matchup calls for Jayce.",
    criteria: { keyPlayer: "Jayce" },
  },
  {
    id: "cs-7on7-jake",
    name: "Jake",
    color: CS_COLORS.purple,
    manual: false,
    target: 3,
    note: "Designed touches and matchup calls for Jake.",
    criteria: { keyPlayer: "Jake" },
  },
  {
    id: "cs-7on7-skro-bros",
    name: "Skro Bros",
    color: CS_COLORS.blue,
    manual: false,
    target: 3,
    note: "Designed touches and matchup calls for the Skro Bros.",
    criteria: { keyPlayer: "Skro Bros" },
  },
  {
    id: "cs-7on7-running-back",
    name: "Running Back",
    color: CS_COLORS.gray,
    manual: false,
    target: 3,
    note: "Backfield releases, checkdowns, swings, and matchups.",
    criteria: { keyPlayer: "Running Back" },
  },
  {
    id: "cs-7on7-cover-01",
    name: "Cov 0/1 Beaters",
    color: CS_COLORS.red,
    manual: false,
    target: 4,
    note: "Pressure-man and single-high man answers.",
    criteria: { coverage: ["cover 0", "cover 1"] },
  },
  {
    id: "cs-7on7-cover-2",
    name: "Cov 2 Beaters",
    color: CS_COLORS.blue,
    manual: false,
    target: 4,
    note: "Two-high and Cover 2 answers.",
    criteria: { coverage: ["cover 2"] },
  },
  {
    id: "cs-7on7-cover-3",
    name: "Cov 3 Beaters",
    color: CS_COLORS.teal,
    manual: false,
    target: 4,
    note: "Three-deep and Cover 3 answers.",
    criteria: { coverage: ["cover 3"] },
  },
  {
    id: "cs-7on7-man-2",
    name: "Man 2 Beaters",
    color: CS_COLORS.purple,
    manual: false,
    target: 4,
    note: "Two-man and man-under answers.",
    criteria: { coverage: ["2-man"] },
  },
  {
    id: "cs-7on7-shots",
    name: "Shot Plays",
    color: CS_COLORS.red,
    manual: false,
    target: 4,
    note: "Explosives and deliberate downfield calls.",
    criteria: { situation: ["shot play"] },
  },
  {
    id: "cs-7on7-wristband-passes",
    name: "Pass Plays on Wristband",
    color: CS_COLORS.teal,
    manual: true,
    target: 0,
    note: "Auto-syncs passing calls whenever a wristband is loaded.",
  },
  {
    id: "cs-7on7-goal-line",
    name: "Goal Line",
    color: CS_COLORS.orange,
    manual: false,
    target: 4,
    note: "Calls for the goal line and compressed field.",
    criteria: { fieldPosition: ["goal line"] },
  },
  {
    id: "cs-7on7-two-point",
    name: "Two-Point Conversion",
    color: CS_COLORS.green,
    manual: false,
    target: 4,
    note: "Must-have two-point calls.",
    criteria: { situation: ["two-point conversion"] },
  },
];

const CALLSHEET_CELL_FIELD_IDS = [
  "callsheetShowNumbers",
  "callsheetShowPersonnel",
  "callsheetShowFormation",
  "callsheetShowFormationTags",
  "callsheetShowBack",
  "callsheetShowProtection",
  "callsheetShowPlayName",
  "callsheetShowTags",
  "callsheetShowMotion",
  "callsheetShowLineCall",
  "callsheetShowCellNotes",
];

const CALLSHEET_DISPLAY_IDS = [
  ...CALLSHEET_CELL_FIELD_IDS,
  "callsheetShowOneWordOnly",
  "callsheetShowEmoji",
  "callsheetUseSquares",
  "callsheetUnderEmoji",
  "callsheetBoldShifts",
  "callsheetRedShifts",
  "callsheetItalicMotions",
  "callsheetRedMotions",
  "callsheetRemoveVowels",
  "callsheetForceUppercase",
  "callsheetHighlightHuddle",
  "callsheetHighlightCandy",
  "callsheetFont",
  "callsheetRedBorder",
  "callsheetBlueBorder",
  "callsheetGreenBorder",
  "callsheetOrangeBorder",
  "callsheetPurpleBorder",
  "callsheetPersonnelBorder",
  "callsheetPersonnelBorderColor",
];

const CALLSHEET_DISPLAY_DEFAULTS = {
  callsheetShowBack: true,
  callsheetShowCellNotes: false,
  callsheetFont: "standard",
};

const CALLSHEET_FONT_OPTIONS = ["standard", "condensed", "sideline", "playbook"];

function getCallSheetFontKey(value = "standard") {
  const key = String(value || "").trim().toLowerCase();
  return CALLSHEET_FONT_OPTIONS.includes(key) ? key : "standard";
}

const CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS = [
  "cellUseOneWord",
  "cellDisableOneWord",
  "cellForceUnderCenter",
  "cellHidePersonnel",
  "cellHideWristband",
  "cellHideFormation",
  "cellHideFormationTags",
  "cellHideBack",
  "cellHideShift",
  "cellHideMotion",
  "cellHideProtection",
  "cellHidePlayName",
  "cellHidePlayTags",
  "cellHideLineCall",
];

const CALLSHEET_HIGHLIGHT_SWATCHES = [
  { key: "", name: "None", bg: "", border: "", css: "#f8f8f8" },
  { key: "yellow", name: "Yellow", bg: "#fff59d", border: "#d4b106", css: "#fff59d" },
  { key: "lime", name: "Lime", bg: "#dced8b", border: "#8aa51b", css: "#dced8b" },
  { key: "cyan", name: "Cyan", bg: "#b2ebf2", border: "#1f8ea0", css: "#b2ebf2" },
  { key: "pink", name: "Pink", bg: "#f8bbd0", border: "#c04b73", css: "#f8bbd0" },
  { key: "orange", name: "Orange", bg: "#ffe0b2", border: "#c97a19", css: "#ffe0b2" },
];

const CALLSHEET_CELL_DISPLAY_PRESETS = [
  {
    id: "default",
    label: "Reset",
    sublabel: "Use the global display settings for this cell.",
    overrides: {},
  },
  {
    id: "scout",
    label: "Scout",
    sublabel: "Strip tags and extra detail but keep the main call readable.",
    overrides: {
      cellHideWristband: true,
      cellHideFormationTags: true,
      cellHideBack: true,
      cellHideProtection: true,
      cellHidePlayTags: true,
      cellHideLineCall: true,
    },
  },
  {
    id: "ultra-tight",
    label: "Ultra Tight",
    sublabel: "Keep only the essential call pieces for dense sheets.",
    overrides: {
      cellHideWristband: true,
      cellHidePersonnel: true,
      cellHideFormationTags: true,
      cellHideBack: true,
      cellHideShift: true,
      cellHideMotion: true,
      cellHideProtection: true,
      cellHidePlayTags: true,
      cellHideLineCall: true,
    },
  },
  {
    id: "one-word",
    label: "One Word",
    sublabel: "Show the one-word call with the play name; hide Play to omit the name.",
    requiresOneWord: true,
    overrides: {
      cellUseOneWord: true,
    },
  },
];

const CALLSHEET_CELL_DISPLAY_COLORS = {
  cellUseOneWord: { bg: "#4169E1", text: "white" },
  cellDisableOneWord: { bg: "#d9534f", text: "white" },
  cellForceUnderCenter: { bg: "#5cb85c", text: "white" },
  cellHidePersonnel: { bg: "#f0ad4e", text: "#333" },
  cellHideWristband: { bg: "#5bc0de", text: "#333" },
};

// Built-in presets, print defaults, sort fields, and render scheduling are
// owned by callsheet.js. Keep this render split focused on shared category/
// display constants and rendering helpers.


// ============================================================
// Render functions — moved from callsheet.js
// ============================================================

/**
 * Get personnel abbreviation code or compact marker
 */
function getPersonnelCode(personnel) {
  if (!personnel) return "";
  const p = personnel.toLowerCase().trim();
  const codes = {
    black: "BK",
    blue: "BL",
    green: "GR",
    yellow: "YL",
    orange: "OR",
    purple: "PU",
    red: "RD",
    white: "WH",
    navy: "⚓",
    meat: "🥩",
    marc: "☠️",
    star: "ST",
    irish: "☘️",
    sky: "🌤️",
    gold: "🏅",
    moon: "🌙",
    sun: "☀️",
  };
  return codes[p] || personnel.substring(0, 2).toUpperCase();
}

/**
 * Get background color for personnel code
 */
function getPersonnelBgColor(personnel) {
  if (!personnel) return UI_COLORS.textMuted;
  const p = personnel.toLowerCase().trim();
  const colors = {
    black: UI_COLORS.textDark,
    blue: "#0066cc",
    green: CS_COLORS.green,
    yellow: CS_COLORS.yellow,
    orange: CS_COLORS.orange,
    purple: CS_COLORS.purple,
    red: CS_COLORS.red,
    white: "#f8f9fa",
    navy: "#192a51",
    meat: "#7f1d1d",
    star: CS_COLORS.yellow,
    irish: "#166534",
    sky: "#0f6b9f",
    gold: "#b77900",
    moon: "#26365f",
    sun: "#f6c344",
  };
  return colors[p] || UI_COLORS.textMuted;
}

/**
 * Get text color for personnel (for contrast)
 */
function getPersonnelTextColor(personnel) {
  if (!personnel) return UI_COLORS.textWhite;
  const p = personnel.toLowerCase().trim();
  const darkText = ["yellow", "white", "star", "sun"];
  return darkText.includes(p) ? UI_COLORS.textBlack : UI_COLORS.textWhite;
}

function renderCallSheetPersonnelBadge(play, className = "personnel-code") {
  const personnel = String(play?.personnel || "").trim();
  if (!personnel) return "";
  const marker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(personnel) : "";
  // Color/personnel markers are visual language, not status pills. Keep them
  // next to the call with no chip background; unfamiliar personnel still gets
  // the readable two-character badge as a safe fallback.
  if (marker) {
    return `<span class="${className} cs-personnel-marker" title="${escapeHtml(personnel)}">${marker}</span>`;
  }
  const code = getPersonnelCode(personnel);
  return `<span class="${className}" style="background: ${getPersonnelBgColor(personnel)}; color: ${getPersonnelTextColor(personnel)};">${escapeHtml(code)}</span>`;
}

function getCategoryHeaderTextColor(color) {
  if (!color) return UI_COLORS.textWhite;

  const hex = color.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(hex)) {
    return color === CS_COLORS.yellow ? UI_COLORS.textBlack : UI_COLORS.textWhite;
  }

  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 150 ? UI_COLORS.textBlack : UI_COLORS.textWhite;
}

function getCallSheetCategoriesForPage(page) {
  const safePage = normalizeCallSheetPage(page);
  const normalizedOrder = normalizeCallSheetCategoryOrder(csCategoryOrder);
  csCategoryOrder = normalizedOrder;

  const orderedCategories = (normalizedOrder[safePage] || [])
    .map((id) => CALLSHEET_CATEGORIES.find((cat) => cat.id === id))
    .filter(Boolean);

  if (orderedCategories.length > 0) return orderedCategories;

  // Guardrail: if persisted ordering is corrupted and resolves to an empty
  // page, fall back to base categories so the call sheet never renders blank.
  const baseIds = (safePage === "back" ? BASE_CALLSHEET_BACK : BASE_CALLSHEET_FRONT)
    .map((cat) => cat.id)
    .filter(
      (id) =>
        !getHiddenCallSheetCategoryIds().has(id) &&
        CALLSHEET_CATEGORIES.some((cat) => cat.id === id),
    );

  if (!baseIds.length) return [];

  const rebuiltOrder = {
    ...normalizedOrder,
    [safePage]: baseIds,
  };
  csCategoryOrder = normalizeCallSheetCategoryOrder(rebuiltOrder);

  return (csCategoryOrder[safePage] || [])
    .map((id) => CALLSHEET_CATEGORIES.find((cat) => cat.id === id))
    .filter(Boolean);
}

function buildCallSheetColumns(categories, columnCount = 3) {
  const safeColumnCount = Math.max(1, columnCount || 1);
  const total = categories.length;
  const baseSize = Math.floor(total / safeColumnCount);
  const remainder = total % safeColumnCount;
  const columns = [];
  let startIndex = 0;

  for (let index = 0; index < safeColumnCount; index++) {
    const columnSize = baseSize + (index < remainder ? 1 : 0);
    columns.push(categories.slice(startIndex, startIndex + columnSize));
    startIndex += columnSize;
  }

  return columns;
}

function shouldRenderCallSheetPhoneCards() {
  return Boolean(document.body?.classList.contains("shell-phone"));
}

// Reuse render order rather than scanning every play in the new grid.
// Index Card situations may share a category, so jump by position.
function updateCallSheetPhoneJump(categories, card) {
  const select = document.getElementById("csPhoneJump");
  if (!select) return;
  const labels = card
    ? (card[_csIndexSide] || []).map(bucket => bucket.label)
    : categories.map(getCategoryDisplayName);
  const wrap = select.parentElement;
  wrap.querySelectorAll(".cs-step-situation").forEach(button => {
    button.hidden = Boolean(card) || labels.length < 2;
  });
  if (wrap.hidden !== !labels.length) wrap.hidden = !labels.length;
  if (!labels.length) return;
  const options = select.options;
  if (options.length === labels.length + 1 &&
      labels.every((label, i) => options[i + 1].textContent === label)) return;
  select.replaceChildren(new Option("Jump to situation…", ""),
    ...labels.map((label, i) => new Option(label, String(i))));
}

// Follow the visible card even after a manual scroll or an edit rerenders the list.
function stepCallSheetSituation(direction) {
  const select = document.getElementById("csPhoneJump");
  if (!select || !shouldRenderCallSheetPhoneCards()) return;
  const cards = Array.from(document.querySelectorAll("#callSheetGrid .cs-mobile-situation-card"));
  if (cards.length < 2) return;
  // scrollIntoView leaves room for the document header. A sliver of the
  // previous card can be visible between that offset and the sticky picker.
  const edge = Math.max(select.parentElement.getBoundingClientRect().bottom,
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
  // At the end of a short sheet several cards can share the same scroll
  // position. Honor the last explicit jump until its card moves or is rebuilt.
  const selected = cards.findIndex(card => card.hasAttribute("data-jump-top") &&
    Math.abs(card.getBoundingClientRect().top - Number(card.dataset.jumpTop)) < 2);
  const current = selected >= 0 ? selected :
    cards.findIndex(card => card.getBoundingClientRect().bottom > edge + 1);
  const index = current < 0 ? cards.length - 1 : current;
  const next = (index + Number(direction) + cards.length) % cards.length;
  focusCallSheetSituation(cards[next]);
}

function jumpToCallSheetSituation(event) {
  const select = event.target;
  if (!select.value || !shouldRenderCallSheetPhoneCards()) return;
  const targets = document.querySelectorAll(
    "#callSheetGrid .cs-mobile-situation-card, #callSheetGrid .cs-index-card--editor .cs-index-bucket",
  );
  const target = targets[Number(select.value)];
  select.value = "";
  focusCallSheetSituation(target);
}

function focusCallSheetSituation(target) {
  if (!target) return;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  scrollElementWithinPanel(target, { block: "start", behavior: "auto" });
  if (target.classList.contains("cs-mobile-situation-card")) {
    target.parentElement.querySelector("[data-jump-top]")?.removeAttribute("data-jump-top");
    target.dataset.jumpTop = String(target.getBoundingClientRect().top);
  }
}

/**
 * Render the call sheet
 */
function renderCallSheet() {
  const container = document.getElementById("callSheetGrid");
  if (!container) return;

  // Set ARIA role on the grid container
  container.setAttribute("role", "region");
  container.setAttribute(
    "aria-label",
    "Call sheet " + (callSheetSettings.currentPage || "front") + " page",
  );
  const isIndexCards = callSheetSettings.currentPage === "index";
  const isLandscape = !isIndexCards && callSheetSettings.orientation === "landscape";
  const usePhoneCards = shouldRenderCallSheetPhoneCards();
  const panel = document.getElementById("callsheet");
  panel?.classList.toggle("callsheet-index-mode", isIndexCards);
  const hasIndexCards = Boolean(callSheetSettings.indexCards?.length);
  document.querySelectorAll(".cs-index-toolbar-only").forEach((button) => {
    button.hidden = !isIndexCards;
    if (button.hasAttribute("data-index-card-required")) button.disabled = !hasIndexCards;
  });
  const indexToolbarContext = document.getElementById("csIndexToolbarContext");
  if (indexToolbarContext) {
    indexToolbarContext.hidden = !isIndexCards;
    indexToolbarContext.innerHTML = isIndexCards && typeof renderCallSheetIndexToolbarContext === "function"
      ? renderCallSheetIndexToolbarContext()
      : "";
  }
  container.classList.toggle("callsheet-landscape", isLandscape);
  container.classList.toggle("callsheet-portrait", !isLandscape);
  container.classList.toggle("callsheet-phone-cards", usePhoneCards);

  const page = callSheetSettings.currentPage;
  const categories = page === "personnel" ? [] : getCallSheetCategoriesForPage(page);

  // Hoist display options once — avoids re-reading DOM per play
  const displayOptions = getCallSheetDisplayOptions();
  container.dataset.callsheetFont = displayOptions.font;
  Object.defineProperty(displayOptions, "_playTextMemo", {
    value: new WeakMap(),
    enumerable: false,
  });

  // Build duplicate map for this render
  const dupeMap = buildDuplicateMap();

  // Build category columns
  let html = "";
  if (page === "index" && typeof renderCallSheetIndexCardPage === "function") {
    html += renderCallSheetIndexCardPage();
  } else if (page === "personnel") {
    html += renderPersonnelCallSheet(displayOptions);
  } else if (categories.length === 0) {
    html += `
      <div class="callsheet-empty-state empty-state empty-state--compact">
        <strong>No call sheet categories found.</strong>
        <span>Reset the layout to restore the default front and back boards.</span>
        <button class="btn btn-sm btn-primary" data-action="resetCategoryOrder">Reset Layout</button>
      </div>
    `;
  } else if (usePhoneCards) {
    html += renderCallSheetPhoneCards(categories, dupeMap, displayOptions);
  } else {
    const columns = buildCallSheetColumns(categories, 3);
    html += '<div class="callsheet-columns">';
    columns.forEach((col) => {
      html += '<div class="callsheet-column">';
      col.forEach((cat) => {
        html += renderCategory(cat, callSheet[cat.id] || {}, dupeMap, displayOptions);
      });
      html += '</div>';
    });
    html += '</div>';
  }

  // Rebuilding the editor replaces its nested scrollport. Only carry the
  // offset across edits of this same card side, never a card or side switch.
  const phoneCard = usePhoneCards && isIndexCards ? _csActiveCard() : null;
  const cardKey = phoneCard ? JSON.stringify([phoneCard.id, _csIndexSide]) : "";
  const offset = cardKey && container.dataset.phoneCardKey === cardKey
    ? container.querySelector(".cs-index-card--editor .cs-index-grid")?.scrollTop
    : 0;
  container.innerHTML = html;
  if (cardKey) container.dataset.phoneCardKey = cardKey;
  else delete container.dataset.phoneCardKey;
  if (offset) {
    const grid = container.querySelector(".cs-index-card--editor .cs-index-grid");
    if (grid) grid.scrollTop = offset;
  }
  if (usePhoneCards) updateCallSheetPhoneJump(isIndexCards ? [] : categories, phoneCard);
  applyCallSheetSidelineGrid(container);

  // Update page toggle buttons
  updatePageToggle();

  // Update stats panel if visible
  updateStatsPanel();

  // Update undo/redo button state
  historyManager.updateButtons("callsheet");

  if (typeof refreshCallSheetGamePlanDrawer === "function") {
    refreshCallSheetGamePlanDrawer();
  }

  // Update source status bar (#159-161)
  if (typeof updateCSSourceBar === "function") {
    updateCSSourceBar();
  }

  // Load discussion counts for plays (progressive enhancement)
  if (typeof loadCallSheetDiscussionCounts === "function") {
    setTimeout(loadCallSheetDiscussionCounts, 150);
  }
}

function renderCallSheetPhoneCards(categories, dupeMap, displayOptions) {
  let html = '<div class="cs-mobile-situation-list">';
  categories.forEach((cat) => {
    html += renderCallSheetPhoneCategory(
      cat,
      callSheet[cat.id] || {},
      dupeMap,
      displayOptions,
    );
  });
  html += "</div>";
  return html;
}

/**
 * Update page toggle button states
 */
function updatePageToggle() {
  const fullSheetBtn = document.getElementById("callsheetFullSheetBtn");
  const frontBtn = document.getElementById("callsheetFrontBtn");
  const backBtn = document.getElementById("callsheetBackBtn");
  const personnelBtn = document.getElementById("callsheetPersonnelBtn");
  const indexCardsBtn = document.getElementById("callsheetIndexCardsBtn");
  const isIndex = callSheetSettings.currentPage === "index";
  if (fullSheetBtn) {
    fullSheetBtn.classList.toggle("active", !isIndex);
    fullSheetBtn.setAttribute("aria-pressed", String(!isIndex));
  }
  const sheetPages = document.querySelector(".cs-sheet-page-toggle");
  if (sheetPages) sheetPages.hidden = isIndex;
  if (frontBtn && backBtn) {
    [[frontBtn, "front"], [backBtn, "back"], [personnelBtn, "personnel"], [indexCardsBtn, "index"]]
      .forEach(([button, page]) => {
        if (!button) return;
        const active = callSheetSettings.currentPage === page;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      });
  }

  const portraitBtn = document.getElementById("callsheetPortraitBtn");
  const landscapeBtn = document.getElementById("callsheetLandscapeBtn");
  if (portraitBtn && landscapeBtn) {
    const isPortrait = isIndex || callSheetSettings.orientation === "portrait";
    portraitBtn.classList.toggle("active", isPortrait);
    landscapeBtn.classList.toggle("active", !isPortrait);
    portraitBtn.setAttribute("aria-pressed", String(isPortrait));
    landscapeBtn.setAttribute("aria-pressed", String(!isPortrait));
    portraitBtn.disabled = isIndex;
    landscapeBtn.disabled = isIndex;
  }
}

const CS_PERSONNEL_BUCKETS = [
  { id: "run", label: "RUN", types: ["Run", "Run Option"] },
  { id: "rpo", label: "RPO", types: ["RPO"] },
  { id: "movement", label: "Movement", types: ["Movement"] },
  { id: "pass", label: "Pass", types: ["Quick", "Pass"] },
  { id: "play-action", label: "Play Action", types: ["Play Action"] },
  { id: "screen", label: "Screen", types: ["Screen"] },
  { id: "tricks", label: "Tricks", types: ["Tricks"] },
];

function _csPersonnelBucketForPlay(play) {
  const type = canonicalPlayType(play?.type);
  return CS_PERSONNEL_BUCKETS.find((bucket) => bucket.types.includes(type)) || null;
}

// Read the same saved draft as Dashboard, including hidden boxes, without
// initializing a new board or including plays parked in Holding.
function getCallSheetPersonnelGamePlanPlays() {
  return _csDraftedSource().calls;
}

function buildCallSheetPersonnelColumns(personnelGroups) {
  const groupCount = personnelGroups.length;
  const columnCount = groupCount <= 1 ? 1 : groupCount <= 4 ? 2 : 3;
  const columns = Array.from({ length: columnCount }, () => []);
  personnelGroups.forEach((group, index) => columns[index % columnCount].push(group));
  return columns;
}

// A Call Sheet entry remains a lightweight linked snapshot. Its optional
// personnelVariantId selects approved source metadata at display time; it
// never creates another play or rewrites the source record.
function getCallSheetVariantSource(play) {
  if (!play || typeof play !== "object") return play;
  return resolveWorkflowPlay(play) || play;
}

function getCallSheetEffectivePlay(play) {
  if (!play || typeof play !== "object" || play._blank) return play;
  const variantId = String(play.personnelVariantId || "base").trim() || "base";
  const source = getCallSheetVariantSource(play);
  // A cleared editor field must not revive a cached type from the placement.
  const type = source.type ?? (source === play ? play.playType : "") ?? "";
  if (variantId === "base" || typeof getEffectivePlayVariant !== "function") {
    const personnel = source.personnel || "";
    if (play.type === type && play.personnel === personnel) return play;
    return { ...play, type, personnel };
  }
  const effective = getEffectivePlayVariant(source, variantId);
  if (!effective || effective.personnelVariantId !== variantId) return { ...play, type };
  const localFields = [
    "wristbandNumber", "highlighted", "highlightColor", "borderColor",
    "cellBg", "cellTextColor", "cellBold", "cellItalic", "cellUnderline",
    "cellStrikethrough", "cellFontSize", "cellNote", "cellFormationTags",
    "cellPreShift", "cellBackTags", "personnelVariantId", "personnelDisplayVariantIds",
    ...CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS,
  ];
  const local = localFields.reduce((result, field) => {
    if (Object.prototype.hasOwnProperty.call(play, field)) result[field] = play[field];
    return result;
  }, {});
  return { ...play, ...effective, type: effective.type ?? type, ...local };
}

function getCallSheetAdditionalPersonnel(play) {
  if (!play || typeof getPlayPersonnelVariant !== "function") return [];
  const source = getCallSheetVariantSource(play);
  const activeVariantId = String(play.personnelVariantId || "base").trim() || "base";
  const ids = Array.isArray(play.personnelDisplayVariantIds)
    ? play.personnelDisplayVariantIds
    : [];
  return [...new Set(ids
    .map((id) => getPlayPersonnelVariant(source, id))
    .filter(Boolean)
    .filter((option) => option.id !== activeVariantId)
    .map((option) => String(option.personnel || "").trim())
    .filter(Boolean))];
}

function renderCallSheetAdditionalPersonnel(play, className = "cs-extra-personnel") {
  const labels = getCallSheetAdditionalPersonnel(play);
  if (!labels.length) return "";
  const markers = labels.map((label) => {
    const marker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(label) : "";
    const content = marker || escapeHtml(label);
    return `<span class="${className}-marker" title="${escapeHtml(label)}">${content}</span>`;
  });
  return `<span class="${className}" title="Also available in ${escapeHtml(labels.join(", "))}">${markers.join(" ")}</span>`;
}

function renderPersonnelCallSheet(displayOptions = getCallSheetDisplayOptions()) {
  const grouped = new Map();
  const gamePlanPlays = getCallSheetPersonnelGamePlanPlays();
  const issues = [];
  gamePlanPlays.forEach((play) => {
    const variant = _gpAssignmentVariantId(play);
    const label = [play.formation, play.play || play.oneWord].filter(Boolean).join(" ") || "Unnamed call";
    if (variant !== "base" && !getPlayPersonnelVariant(play, variant)) {
      issues.push(label + " · Personnel version unavailable");
      return;
    }
    play = getCallSheetEffectivePlay(play);
    const personnel = String(play?.personnel || "").trim();
    const bucket = _csPersonnelBucketForPlay(play);
    if (!personnel || !bucket) {
      const reason = !personnel ? "Missing personnel" : play.type ? "Unrecognized type · " + play.type : "Missing play type";
      issues.push(label + " · " + reason);
      return;
    }
    if (!grouped.has(personnel)) grouped.set(personnel, new Map(CS_PERSONNEL_BUCKETS.map((item) => [item.id, []])));
    grouped.get(personnel).get(bucket.id).push(play);
  });
  const shown = gamePlanPlays.length - issues.length;
  const review = issues.length
    ? `<details class="cs-personnel-review"><summary>${issues.length} ${issues.length === 1 ? "call needs" : "calls need"} review</summary>
        <ul>${issues.map((issue) => `<li>${escapeHtml(issue)}</li>`).join("")}</ul></details>`
    : "";
  if (!grouped.size) return `<div class="callsheet-empty-state empty-state empty-state--compact"><strong>No personnel-classified Game Plan plays yet.</strong><span>Draft a play outside Holding, then check its type and approved personnel in the Play Editor.</span>${review}</div>`;
  if (displayOptions.showNumbers) refreshCallSheetWristbandPlays();
  const numberedCalls = callSheetSettings.loadedWristbandPlays || [];
  const personnelGroups = [...grouped.entries()].map(([personnel, buckets]) => ({ personnel, buckets }));
  const columns = buildCallSheetPersonnelColumns(personnelGroups);
  const packageHtml = ({ personnel, buckets }) => {
    const bg = getPersonnelBgColor(personnel); const text = getPersonnelTextColor(personnel);
    const bucketHtml = CS_PERSONNEL_BUCKETS.map((bucket) => {
      const list = buckets.get(bucket.id) || [];
      if (!list.length) return "";
      return `<section class="cs-personnel-bucket"><h3>${bucket.label}<span>${list.length}</span></h3><div>${list.map((play) => renderPersonnelCallSheetPlay(play, displayOptions, numberedCalls)).join("")}</div></section>`;
    }).join("");
    return `<section class="cs-personnel-package"><header style="background:${bg};color:${text}">${escapeHtml(personnel)} Personnel</header><div class="cs-personnel-buckets">${bucketHtml}</div></section>`;
  };
  return `<div class="cs-personnel-sheet"><div class="cs-personnel-summary"><strong>Active Game Plan</strong><span>${shown} ${shown === 1 ? "call" : "calls"} · ${personnelGroups.length} personnel package${personnelGroups.length === 1 ? "" : "s"}</span>${review}</div><div class="cs-personnel-columns">${columns.map((column) => `<div class="cs-personnel-column">${column.map(packageHtml).join("")}</div>`).join("")}</div></div>`;
}

function renderPersonnelCallSheetPlay(play, options, numberedCalls) {
  const display = getCallSheetPlayDisplayOptions(play, options);
  const wristbandNumber = display.showNumbers
    ? getWristbandNumberForPlay(play, numberedCalls)
    : null;
  const wristband = display.showNumbers && wristbandNumber ? `<span class="cs-wristband-number">#${escapeHtml(wristbandNumber)}</span>` : "";
  const text = getCallSheetVisiblePlayText(play, display, "Play");
  return `<div class="cs-personnel-play">${wristband}<span>${text}</span>${renderCallSheetAdditionalPersonnel(play, "cs-personnel-play-options")}</div>`;
}

// RAF-coalesced version: multiple calls within one frame resolve to a single render
const _scheduleRenderCallSheet = createRAFRenderer(renderCallSheet);

function scheduleRenderCallSheet() {
  _scheduleRenderCallSheet();
}

function requestRenderCallSheet() {
  saveCallSheetDisplayOptions();
  _scheduleRenderCallSheet();
}

function captureCallSheetDisplayState() {
  const opts = {};
  CALLSHEET_DISPLAY_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    opts[id] = el.type === "checkbox" ? el.checked : el.value;
  });
  return opts;
}

function applyCallSheetDisplayState(opts) {
  if (!opts) return;
  CALLSHEET_DISPLAY_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const value =
      opts[id] !== undefined ? opts[id] : CALLSHEET_DISPLAY_DEFAULTS[id];
    if (value === undefined) return;
    if (el.type === "checkbox") {
      el.checked = value;
    } else {
      el.value = value;
    }
  });
}

/**
 * Switch between front and back page
 */
function switchCallSheetPage(page) {
  const previousPage = callSheetSettings.currentPage;
  const nextPage = normalizeCallSheetPage(page);
  if (nextPage === "index" && ["front", "back", "personnel"].includes(previousPage)) {
    callSheetSettings.lastGridPage = previousPage;
  }
  callSheetSettings.currentPage = nextPage;
  saveCallSheetSettings();
  renderCallSheet();
  // Index Cards are a fixed physical preview. Do not inherit the scroll
  // position from a long Front/Back board or land halfway down a 4×6 card.
  if (callSheetSettings.currentPage === "index" && previousPage !== "index") {
    requestAnimationFrame(() => {
      if (callSheetSettings.currentPage !== "index") return;
      const card = document.querySelector("#callSheetGrid .cs-index-card");
      const innerGrid = card?.querySelector(".cs-index-grid");
      if (innerGrid) innerGrid.scrollTop = 0;
      if (card) scrollElementWithinPanel(card, { block: "start", behavior: "auto" });
    });
  }
}

function returnToCallSheetFromIndex() {
  const focusFromReturn = document.activeElement?.dataset.action === "returnToCallSheetFromIndex";
  const page = callSheetSettings.lastGridPage;
  switchCallSheetPage(["front", "back", "personnel"].includes(page) ? page : "front");
  if (focusFromReturn) document.getElementById("callsheetFullSheetBtn")?.focus({ preventScroll: true });
}

function switchToCallSheetView() {
  if (callSheetSettings.currentPage === "index") returnToCallSheetFromIndex();
}

/**
 * Toggle orientation
 */
function setCallSheetOrientation(orient) {
  if (callSheetSettings.currentPage === "index") {
    showToast("Index Cards are locked to portrait for 4×6 printing.", { type: "info" });
    return;
  }
  callSheetSettings.orientation =
    orient === "portrait" ? "portrait" : "landscape";
  saveCallSheetSettings();
  renderCallSheet();
}

/**
 * Save call sheet settings
 */
function saveCallSheetSettings({ localOnly = false } = {}) {
  if (!_csWriteWorkingRecord(STORAGE_KEYS.CALL_SHEET_SETTINGS, callSheetSettings, { localOnly })) return false;
  // Settings are canonical as soon as they are written. An older full Call
  // Sheet draft could otherwise restore stale Index Card state over them.
  if (!localOnly && !hasUnsavedCallSheetWrites() && !_csHoldDraftRetirement && typeof retireCallSheetRecoveryDraft === "function") {
    retireCallSheetRecoveryDraft();
  }
  return true;
}

/**
 * Render a single category box
 */
function renderCategory(cat, data, dupeMap, displayOptions) {
  const leftPlays = data.left || [];
  const rightPlays = data.right || [];
  const displayName = getCategoryDisplayName(cat);
  const isPlayerSpecific = cat.playerSpecific;
  const isCollapsed = csCollapsed.has(cat.id);
  const columnMode = typeof getCallSheetCategoryColumnMode === "function"
    ? getCallSheetCategoryColumnMode(cat.id)
    : "hashes";
  const hashRowCount = Math.max(leftPlays.length, rightPlays.length, 1);

  const headerColor = getCategoryColor(cat);
  const textColor = getCategoryHeaderTextColor(headerColor);

  const playCount = [...leftPlays, ...rightPlays].filter((play) => play && !play._blank && !play._divider).length;
  const target = csTargets[cat.id];
  let countDisplay = "";
  if (target) {
    const pct = Math.min(playCount / target, 1);
    const targetColor =
      playCount >= target
        ? CS_COLORS.green
        : playCount >= target * 0.5
          ? CS_COLORS.yellow
          : CS_COLORS.red;
    countDisplay = `<span class="badge cs-play-count" style="background: ${targetColor}; color: ${playCount >= target || pct < 0.5 ? UI_COLORS.textWhite : UI_COLORS.textBlack};">${playCount}/${target}</span>`;
  } else if (playCount > 0) {
    countDisplay = `<span class="badge cs-play-count">${playCount}</span>`;
  }
  const sortBtn =
    playCount > 1
      ? `<button type="button" class="cs-sort-btn" title="Sort plays" aria-label="Sort plays in ${escapeHtml(displayName)}" data-action="openCsSortModal" data-arg="${cat.id}">${communicationIcon("arrows-sort")}</button>`
      : "";
  const collapseIcon = communicationIcon(isCollapsed ? "chevron-right" : "chevron-down");

  let html = `
    <div class="callsheet-category${isCollapsed ? " cs-collapsed" : ""}${columnMode === "single" ? " cs-single-column" : ""}" data-category="${cat.id}"
         role="group" aria-label="${escapeHtml(displayName)} — ${playCount} play${playCount !== 1 ? "s" : ""}">
        <div class="category-header cs-cat-header" style="background: ${headerColor}; color: ${textColor};"
          role="heading" aria-level="3">
        <span class="cs-cat-drag-handle" draggable="true" data-drag="catDrag" data-cat="${cat.id}" title="Drag category to reorder" aria-label="Drag ${escapeHtml(displayName)} category to reorder">⠿</span>
        <button type="button" class="cs-collapse-btn" data-action="toggleCategoryCollapse" data-arg="${cat.id}" title="Collapse/Expand" aria-label="${isCollapsed ? "Expand" : "Collapse"} ${escapeHtml(displayName)}" aria-expanded="${!isCollapsed}">${collapseIcon}</button>
        <span class="header-text" data-dblaction="editCategoryName" data-cat="${cat.id}">${escapeHtml(displayName)}</span>
        ${countDisplay}
        ${sortBtn}
        <button type="button" class="cs-column-mode-btn" data-action="toggleCallSheetCategoryColumns" data-arg="${cat.id}" title="${columnMode === "single" ? "Use left/right hash columns" : "Use one full-width sequence column"}">${communicationIcon(columnMode === "single" ? "columns-2" : "list")}</button>
        ${isPlayerSpecific ? `<span class="edit-hint" title="Double-click to rename">${communicationIcon("pencil")}</span>` : ""}
        <button type="button" class="cs-cat-menu-btn" data-action="openCategoryMenu" data-arg="${cat.id}" title="Category options" aria-label="${escapeHtml(displayName)} category options">${communicationIcon("dots")}</button>
        ${csScoutingOverlayOn ? `<button class="cs-suggest-btn" data-action="openSmartSuggestionsModal" data-arg="${cat.id}" title="Smart play suggestions">${communicationIcon("bulb")}</button>` : ""}
      </div>`;

  // Scouting intel badge (below header, above plays)
  if (!isCollapsed) {
    html += buildScoutingBadge(cat.id);
  }

  if (!isCollapsed) {
    // Category note (if any)
    const note = csNotes[cat.id];
    if (note) {
      html += `<div class="cs-cat-note" data-dblaction="editCategoryNote" data-cat="${cat.id}">${escapeHtml(note)}</div>`;
    }

    html += `
      <div class="category-subheader" aria-hidden="true">
        ${columnMode === "single"
    ? '<div class="hash-header">Scripted Calls</div>'
    : '<div class="hash-header">Left Hash</div><div class="hash-header">Right Hash</div>'}
      </div>
      <div class="category-content" ${columnMode === "single" ? 'role="group" aria-label="Scripted Calls"' : `style="--cs-hash-row-count: ${hashRowCount + 1}"`}>
        <div class="hash-column left" data-drop="csHashDrop" data-cat="${cat.id}" data-hash="left" role="group" aria-label="Left Hash">`;

    leftPlays.forEach((play, idx) => {
      html += renderCallSheetPlay(
        play,
        cat.id,
        "left",
        idx,
        dupeMap,
        displayOptions,
      );
    });
    if (leftPlays.length === 0) {
      html += `<div class="cs-empty-cat">${_csSidelineMode ? "No calls" : "Drop plays here"}</div>`;
    }
    if (columnMode === "hashes") {
      html += '<div class="cs-alignment-placeholder" aria-hidden="true"></div>'.repeat(hashRowCount - Math.max(leftPlays.length, 1));
    }
    html += `<div class="cs-col-footer">
      <button type="button" class="callsheet-dropzone" data-action="openCallSheetPlayPicker" data-cat="${cat.id}" data-hash="left" aria-label="Add play to left hash">+ Add</button>
      <button class="cs-add-blank-btn" data-action="addCsBlankRow" data-arg="${cat.id}:left" title="Insert blank spacer row" aria-label="Add blank spacer row">+ blank</button>
      <button class="cs-add-divider-btn" data-action="addCsDivider" data-arg="${cat.id}:left" title="Insert labeled divider row" aria-label="Add labeled divider row">+ divider</button>
    </div>`;

    html += `
        </div>
        <div class="hash-column right" data-drop="csHashDrop" data-cat="${cat.id}" data-hash="right" role="group" aria-label="Right Hash">`;

    rightPlays.forEach((play, idx) => {
      html += renderCallSheetPlay(
        play,
        cat.id,
        "right",
        idx,
        dupeMap,
        displayOptions,
      );
    });
    if (rightPlays.length === 0) {
      html += `<div class="cs-empty-cat">${_csSidelineMode ? "No calls" : "Drop plays here"}</div>`;
    }
    if (columnMode === "hashes") {
      html += '<div class="cs-alignment-placeholder" aria-hidden="true"></div>'.repeat(hashRowCount - Math.max(rightPlays.length, 1));
    }
    html += `<div class="cs-col-footer">
      <button type="button" class="callsheet-dropzone" data-action="openCallSheetPlayPicker" data-cat="${cat.id}" data-hash="right" aria-label="Add play to right hash">+ Add</button>
      <button class="cs-add-blank-btn" data-action="addCsBlankRow" data-arg="${cat.id}:right" title="Insert blank spacer row" aria-label="Add blank spacer row">+ blank</button>
      <button class="cs-add-divider-btn" data-action="addCsDivider" data-arg="${cat.id}:right" title="Insert labeled divider row" aria-label="Add labeled divider row">+ divider</button>
    </div>`;

    html += `
        </div>
      </div>`;
  }

  html += `</div>`;
  return html;
}

function renderCallSheetPhoneCategory(cat, data, dupeMap, displayOptions) {
  const leftPlays = data.left || [];
  const rightPlays = data.right || [];
  const displayName = getCategoryDisplayName(cat);
  const isPlayerSpecific = cat.playerSpecific;
  const isCollapsed = csCollapsed.has(cat.id);
  const headerColor = getCategoryColor(cat);
  const textColor = getCategoryHeaderTextColor(headerColor);
  const columnMode = typeof getCallSheetCategoryColumnMode === "function"
    ? getCallSheetCategoryColumnMode(cat.id)
    : "hashes";
  const playCount = [...leftPlays, ...rightPlays].filter((play) => play && !play._blank && !play._divider).length;
  const target = csTargets[cat.id];
  let countDisplay = "";
  if (target) {
    const pct = Math.min(playCount / target, 1);
    const targetColor =
      playCount >= target
        ? CS_COLORS.green
        : playCount >= target * 0.5
          ? CS_COLORS.yellow
          : CS_COLORS.red;
    countDisplay = `<span class="badge cs-play-count" style="background: ${targetColor}; color: ${playCount >= target || pct < 0.5 ? UI_COLORS.textWhite : UI_COLORS.textBlack};">${playCount}/${target}</span>`;
  } else {
    countDisplay = `<span class="badge cs-play-count">${playCount}</span>`;
  }
  const sortBtn =
    playCount > 1
      ? `<button type="button" class="cs-mobile-card-btn cs-sort-btn" title="Sort plays" aria-label="Sort plays in ${escapeHtml(displayName)}" data-action="openCsSortModal" data-arg="${cat.id}">${communicationIcon("arrows-sort")}</button>`
      : "";
  const collapseIcon = communicationIcon(isCollapsed ? "chevron-right" : "chevron-down");
  const note = csNotes[cat.id];

  let html = `
    <section class="cs-mobile-situation-card${isCollapsed ? " cs-collapsed" : ""}${columnMode === "single" ? " cs-mobile-situation-card--single" : ""}" data-category="${cat.id}"
      aria-label="${escapeHtml(displayName)} — ${playCount} play${playCount !== 1 ? "s" : ""}">
      <div class="cs-mobile-card-header" style="--cs-cat-color: ${headerColor}; --cs-cat-text: ${textColor};">
        <button type="button" class="cs-mobile-card-btn cs-collapse-btn" data-action="toggleCategoryCollapse" data-arg="${cat.id}" title="Collapse/Expand" aria-label="${isCollapsed ? "Expand" : "Collapse"} ${escapeHtml(displayName)}" aria-expanded="${!isCollapsed}">${collapseIcon}</button>
        <div class="cs-mobile-card-title">
          <h3 data-dblaction="editCategoryName" data-cat="${cat.id}">${escapeHtml(displayName)}</h3>
          ${note ? `<p data-dblaction="editCategoryNote" data-cat="${cat.id}">${escapeHtml(note)}</p>` : ""}
        </div>
        ${countDisplay}
        <div class="cs-mobile-card-actions">
          ${sortBtn}
          ${csScoutingOverlayOn ? `<button type="button" class="cs-mobile-card-btn cs-suggest-btn" data-action="openSmartSuggestionsModal" data-arg="${cat.id}" title="Smart play suggestions">${communicationIcon("bulb")}</button>` : ""}
          <button type="button" class="cs-mobile-card-btn cs-cat-menu-btn" data-action="openCategoryMenu" data-arg="${cat.id}" title="Category options" aria-label="${escapeHtml(displayName)} category options">${communicationIcon("dots")}</button>
        </div>
      </div>`;

  if (!isCollapsed) {
    html += buildScoutingBadge(cat.id);
    html += `
      <div class="cs-mobile-card-body" role="list" aria-label="${escapeHtml(displayName)} calls">
        ${columnMode === "single"
          ? renderCallSheetPhoneSequenceGroup(cat.id, leftPlays, rightPlays, dupeMap, displayOptions)
          : `${renderCallSheetPhoneHashGroup(cat.id, "left", "Left Hash", leftPlays, dupeMap, displayOptions)}
             ${renderCallSheetPhoneHashGroup(cat.id, "right", "Right Hash", rightPlays, dupeMap, displayOptions)}`}
      </div>`;
  } else if (isPlayerSpecific) {
    html += '<span class="sr-only">Player specific category collapsed</span>';
  }

  html += "</section>";
  return html;
}

// Single-column categories retain their left/right source arrays so a coach can
// switch back to hashes without losing organization. On phone we show that
// canonical sequence as one list while preserving each play's real hash/index
// for editing, moving, and drag/drop.
function renderCallSheetPhoneSequenceGroup(categoryId, leftPlays, rightPlays, dupeMap, displayOptions) {
  const rows = [
    ...leftPlays.map((play, index) => ({ play, hash: "left", index })),
    ...rightPlays.map((play, index) => ({ play, hash: "right", index })),
  ];
  let html = `
    <section class="cs-mobile-hash-group cs-mobile-sequence-group" aria-label="Scripted calls">
      <div class="cs-mobile-hash-head"><span>Scripted Calls</span><span>${rows.length}</span></div>
      <div class="cs-mobile-play-list">`;
  rows.forEach((row) => {
    html += renderCallSheetPlay(row.play, categoryId, row.hash, row.index, dupeMap, displayOptions);
  });
  if (!rows.length) html += `<div class="cs-empty-cat">No calls yet</div>`;
  html += `</div>
      <div class="cs-mobile-hash-actions cs-mobile-sequence-actions">
        <button type="button" class="callsheet-dropzone" data-action="openCallSheetPlayPicker" data-cat="${categoryId}" data-hash="left">+ Add Left</button>
        <button type="button" class="callsheet-dropzone" data-action="openCallSheetPlayPicker" data-cat="${categoryId}" data-hash="right">+ Add Right</button>
        <button type="button" class="cs-add-blank-btn" data-action="addCsBlankRow" data-arg="${categoryId}:left">+ Blank</button>
        <button type="button" class="cs-add-divider-btn" data-action="addCsDivider" data-arg="${categoryId}:left">+ Divider</button>
      </div>
    </section>`;
  return html;
}

function renderCallSheetPhoneHashGroup(categoryId, hash, label, plays, dupeMap, displayOptions) {
  let html = `
    <section class="cs-mobile-hash-group" data-drop="csHashDrop" data-cat="${categoryId}" data-hash="${hash}" aria-label="${label}">
      <div class="cs-mobile-hash-head">
        <span>${escapeHtml(label)}</span>
        <span>${plays.length}</span>
      </div>
      <div class="cs-mobile-play-list">`;

  plays.forEach((play, idx) => {
    html += renderCallSheetPlay(
      play,
      categoryId,
      hash,
      idx,
      dupeMap,
      displayOptions,
    );
  });

  if (plays.length === 0) {
    html += `<div class="cs-empty-cat">No calls yet</div>`;
  }

  html += `
      </div>
      <div class="cs-mobile-hash-actions">
        <button type="button" class="callsheet-dropzone" data-action="openCallSheetPlayPicker" data-cat="${categoryId}" data-hash="${hash}" aria-label="Add play to ${label}">+ Add Play</button>
        <button type="button" class="cs-add-blank-btn" data-action="addCsBlankRow" data-arg="${categoryId}:${hash}" title="Insert blank spacer row" aria-label="Add blank spacer row">+ Blank</button>
        <button type="button" class="cs-add-divider-btn" data-action="addCsDivider" data-arg="${categoryId}:${hash}" title="Insert labeled divider row" aria-label="Add labeled divider row">+ Divider</button>
      </div>
    </section>`;
  return html;
}

/**
 * Get display options from checkboxes
 */
function getCallSheetDisplayOptions() {
  return {
    // Show/Hide options
    showNumbers:
      document.getElementById("callsheetShowNumbers")?.checked ?? true,
    showPersonnel:
      document.getElementById("callsheetShowPersonnel")?.checked ?? true,
    showFormation:
      document.getElementById("callsheetShowFormation")?.checked ?? true,
    showFormationTags:
      document.getElementById("callsheetShowFormationTags")?.checked ?? false,
    showBack: document.getElementById("callsheetShowBack")?.checked ?? true,
    showOneWordOnly:
      document.getElementById("callsheetShowOneWordOnly")?.checked ?? false,
    showProtection:
      document.getElementById("callsheetShowProtection")?.checked ?? false,
    showPlayName:
      document.getElementById("callsheetShowPlayName")?.checked ?? true,
    showTags: document.getElementById("callsheetShowTags")?.checked ?? false,
    showMotion:
      document.getElementById("callsheetShowMotion")?.checked ?? false,
    showLineCall:
      document.getElementById("callsheetShowLineCall")?.checked ?? true,
    showCellNotes:
      document.getElementById("callsheetShowCellNotes")?.checked ?? false,
    // Formatting options
    showEmoji: document.getElementById("callsheetShowEmoji")?.checked ?? false,
    useSquares:
      document.getElementById("callsheetUseSquares")?.checked ?? false,
    underEmoji:
      document.getElementById("callsheetUnderEmoji")?.checked ?? false,
    boldShifts:
      document.getElementById("callsheetBoldShifts")?.checked ?? false,
    redShifts: document.getElementById("callsheetRedShifts")?.checked ?? false,
    italicMotions:
      document.getElementById("callsheetItalicMotions")?.checked ?? false,
    redMotions:
      document.getElementById("callsheetRedMotions")?.checked ?? false,
    noVowels:
      document.getElementById("callsheetRemoveVowels")?.checked ?? false,
    forceUppercase:
      document.getElementById("callsheetForceUppercase")?.checked ?? false,
    highlightHuddle:
      document.getElementById("callsheetHighlightHuddle")?.checked ?? false,
    highlightCandy:
      document.getElementById("callsheetHighlightCandy")?.checked ?? false,
    font: getCallSheetFontKey(document.getElementById("callsheetFont")?.value),
    // Border options
    redBorder: document.getElementById("callsheetRedBorder")?.value || "",
    blueBorder: document.getElementById("callsheetBlueBorder")?.value || "",
    greenBorder: document.getElementById("callsheetGreenBorder")?.value || "",
    orangeBorder: document.getElementById("callsheetOrangeBorder")?.value || "",
    purpleBorder: document.getElementById("callsheetPurpleBorder")?.value || "",
    personnelBorder:
      document.getElementById("callsheetPersonnelBorder")?.value || "",
    personnelBorderColor:
      document.getElementById("callsheetPersonnelBorderColor")?.value ||
      CS_COLORS.red,
  };
}

function getCallSheetPlayDisplayOptions(play, baseOptions) {
  const options = { ...baseOptions };

  if (play.cellUseOneWord && play.oneWord && String(play.oneWord).trim()) {
    options.showOneWordOnly = true;
  }
  if (play.cellDisableOneWord) {
    options.showOneWordOnly = false;
  }

  if (play.cellHidePersonnel) options.showPersonnel = false;
  if (play.cellHideWristband) options.showNumbers = false;
  if (play.cellHideFormation) options.showFormation = false;
  if (play.cellHideFormationTags) options.showFormationTags = false;
  if (play.cellHideBack) options.showBack = false;
  if (play.cellHideMotion) options.showMotion = false;
  if (play.cellHideProtection) options.showProtection = false;
  if (play.cellHidePlayName) options.showPlayName = false;
  if (play.cellHidePlayTags) options.showTags = false;
  if (play.cellHideLineCall) options.showLineCall = false;
  options.hideShift = Boolean(play.cellHideShift);

  return options;
}

/**
 * Check if a play matches a border type
 */
function getPlayBorderColor(play, options) {
  const playType = canonicalPlayType(play.type ?? play.playType);
  const isHighlighted = play.highlighted || false;
  const personnel = (play.personnel || "").toLowerCase();

  const checkMatch = (type) => {
    if (type === "run" && classifyRunPass(playType) === "run") return true;
    if (type === "pass" && playType === "Pass") return true;
    if (type === "rpo" && playType === "RPO") return true;
    if (type === "screen" && playType === "Screen") return true;
    if (type === "playaction" && playType === "Play Action") return true;
    if (type === "quick" && playType === "Quick") return true;
    if (type === "highlighted" && isHighlighted) return true;
    return false;
  };

  // Check custom border color on play first (individual override)
  if (play.borderColor) return play.borderColor;

  // Check personnel-based border
  if (options.personnelBorder && personnel.includes(options.personnelBorder)) {
    return options.personnelBorderColor;
  }

  // Check type-based borders
  if (options.redBorder && checkMatch(options.redBorder)) return CS_COLORS.red;
  if (options.blueBorder && checkMatch(options.blueBorder))
    return CS_COLORS.blue;
  if (options.greenBorder && checkMatch(options.greenBorder))
    return CS_COLORS.green;
  if (options.orangeBorder && checkMatch(options.orangeBorder))
    return CS_COLORS.orange;
  if (options.purpleBorder && checkMatch(options.purpleBorder))
    return CS_COLORS.purple;

  return null;
}

/**
 * Shared per-cell formatting for the call sheet grid and the index-card view.
 * Both render paths must use this so cell colors/formatting cannot diverge
 * (the index-card view previously dropped every cell color and format).
 */
function csBuildPlayCellStyle(play, options = {}) {
  const highlightConfig = getCallSheetHighlightConfig(play);
  const isHighlighted = Boolean(highlightConfig);
  const borderColor = getPlayBorderColor(play, options);
  const tempo = (play.tempo || "").toLowerCase();
  let tempoClass = "";
  if (options.highlightHuddle && tempo === "huddle") tempoClass = "tempo-huddle";
  else if (options.highlightCandy && tempo === "candy") tempoClass = "tempo-candy";
  const cellStyles = [];
  if (highlightConfig) {
    cellStyles.push(`--cs-highlight-bg: ${highlightConfig.bg}`);
    cellStyles.push(`--cs-highlight-border: ${highlightConfig.border}`);
  }
  if (borderColor) cellStyles.push(`border: 2px solid ${borderColor}`);
  if (play.cellBg && !isHighlighted) cellStyles.push(`background: ${play.cellBg}`);
  if (play.cellTextColor) {
    cellStyles.push(`color: ${play.cellTextColor}`);
    cellStyles.push(`--cs-cell-text-color: ${play.cellTextColor}`);
  }
  if (play.cellFontSize) {
    cellStyles.push(`font-size: ${play.cellFontSize}`);
    cellStyles.push(`--cs-cell-font-size: ${play.cellFontSize}`);
  }
  const textDeco = [];
  if (play.cellUnderline) textDeco.push("underline");
  if (play.cellStrikethrough) textDeco.push("line-through");
  if (textDeco.length) cellStyles.push(`text-decoration: ${textDeco.join(" ")}`);
  if (play.cellBold) {
    cellStyles.push("font-weight: 800");
    cellStyles.push("--cs-cell-font-weight: 800");
  }
  if (play.cellItalic) cellStyles.push("font-style: italic");
  const hasFormat = Boolean(
    highlightConfig ||
      play.borderColor ||
      play.cellBg ||
      play.cellTextColor ||
      play.cellBold ||
      play.cellItalic ||
      play.cellUnderline ||
      play.cellStrikethrough ||
      play.cellFontSize,
  );
  return {
    styleStr: cellStyles.length ? cellStyles.join(";") + ";" : "",
    highlightClass: isHighlighted ? "highlighted" : "",
    tempoClass,
    hasFormat,
  };
}

/**
 * Render a single play in the call sheet
 */
function renderCallSheetPlay(play, categoryId, hash, index, dupeMap, options) {
  if (play && play._divider) {
    const label = escapeHtml(play.label || "Divider");
    return `<div class="cs-divider-row" draggable="true" role="group" aria-label="Divider: ${label}"
         data-category="${categoryId}" data-hash="${hash}" data-index="${index}">
      <span class="cs-reorder-grip" aria-hidden="true" title="Drag to reorder">⠿</span>
      <button type="button" class="cs-divider-label" data-action="editCallSheetDivider" data-arg="${categoryId}|${hash}|${index}" title="Edit divider">${label}</button>
      <span class="cs-play-touch-actions">
        <span class="cs-mobile-reorder-controls" aria-label="Move divider">
          <button data-action="moveCallSheetPlay" data-arg="${categoryId}|${hash}|${index}|-1" aria-label="Move divider up">${communicationIcon("arrow-up")}</button>
          <button data-action="moveCallSheetPlay" data-arg="${categoryId}|${hash}|${index}|1" aria-label="Move divider down">${communicationIcon("arrow-down")}</button>
        </span>
        <button class="remove-play cs-divider-remove" data-action="removeCallSheetPlay" data-category="${categoryId}" data-hash="${hash}" data-index="${index}" aria-label="Remove divider" title="Remove divider">${communicationIcon("x")}</button>
      </span>
    </div>`;
  }
  // Blank spacer row
  if (play && play._blank) {
    return `<div class="cs-blank-row" draggable="true" role="group" aria-label="Blank spacer — drag to reorder"
         data-category="${categoryId}" data-hash="${hash}" data-index="${index}">
      <span class="cs-reorder-grip" aria-hidden="true" title="Drag to reorder">⠿</span>
      <span class="cs-play-touch-actions">
        <span class="cs-mobile-reorder-controls" aria-label="Move blank spacer">
          <button data-action="moveCallSheetPlay" data-arg="${categoryId}|${hash}|${index}|-1" aria-label="Move blank spacer up">${communicationIcon("arrow-up")}</button>
          <button data-action="moveCallSheetPlay" data-arg="${categoryId}|${hash}|${index}|1" aria-label="Move blank spacer down">${communicationIcon("arrow-down")}</button>
        </span>
        <button class="remove-play cs-blank-remove" data-action="removeCallSheetPlay"
          data-category="${categoryId}" data-hash="${hash}" data-index="${index}"
          aria-label="Remove blank row" title="Remove blank spacer">${communicationIcon("x")}</button>
      </span>
    </div>`;
  }

  // Duplicate counts use the saved play, including when alternate personnel
  // or formation is shown on the cell.
  const duplicateKey = callSheetCountKey(play);
  play = getCallSheetEffectivePlay(play);

  if (!options) options = getCallSheetDisplayOptions();
  const textMemo = options._playTextMemo;
  let textMeta = textMemo && play && typeof play === "object" ? textMemo.get(play) : null;
  let displayOptions;
  let displaySummary;
  let visiblePlayText;
  if (textMeta) {
    displayOptions = textMeta.displayOptions;
    displaySummary = textMeta.displaySummary;
    visiblePlayText = textMeta.visiblePlayText;
  } else {
    displayOptions = getCallSheetPlayDisplayOptions(play, options);
    displaySummary = getCallSheetCellDisplaySummary(play);
    visiblePlayText = getCallSheetVisiblePlayText(play, displayOptions, play.type || "Play");
    textMeta = { displayOptions, displaySummary, visiblePlayText };
    if (textMemo && play && typeof play === "object") textMemo.set(play, textMeta);
  }
  const { styleStr: cellStyleStr, highlightClass, tempoClass, hasFormat } =
    csBuildPlayCellStyle(play, options);
  const formatIndicator = hasFormat
    ? `<span class="cs-cell-format-dot" role="img" aria-label="Custom cell formatting applied" title="Custom cell formatting applied">${communicationIcon("palette")}</span>`
    : "";
  const displayIndicator = displaySummary
    ? `<span class="cs-cell-display-badge" title="${escapeHtml(displaySummary.title)}">${escapeHtml(displaySummary.label)}</span>`
    : "";

  const personnelHtml = displayOptions.showPersonnel
    ? renderCallSheetPersonnelBadge(play)
    : "";
  const additionalPersonnelHtml = displayOptions.showPersonnel
    ? renderCallSheetAdditionalPersonnel(play)
    : "";
  const wristbandHtml = displayOptions.showNumbers && play.wristbandNumber
    ? `<span class="cs-wristband-number" title="Wristband ${escapeHtml(play.wristbandNumber)}">#${escapeHtml(play.wristbandNumber)}</span>`
    : "";

  // A note stays discoverable in compact mode, and can be expanded into the
  // actual call cell from Display options (which Index Cards share too).
  const noteBadge = play.cellNote && !displayOptions.showCellNotes
    ? `<span class="cs-cell-note-badge" role="img" aria-label="Play note: ${escapeHtml(play.cellNote)}" title="${escapeHtml(play.cellNote)}">${communicationIcon("file-pencil")}</span>`
    : "";
  const noteText = play.cellNote && displayOptions.showCellNotes
    ? `<span class="cs-cell-note">${escapeHtml(play.cellNote)}</span>`
    : "";

  // Duplicate badge
  const dupeCount = dupeMap ? dupeMap[duplicateKey] || 0 : 0;
  const dupeBadge =
    dupeCount > 1
      ? `<span class="badge badge-sm badge-warning cs-dupe-badge" title="Appears in ${dupeCount} categories">×${dupeCount}</span>`
      : "";
  const sourceStatusBadge =
    typeof renderPlaySourceStatusBadge === "function"
      ? renderPlaySourceStatusBadge(play, { compact: true, className: "cs-source-status-badge" })
      : "";

  // Hash swap arrow
  const otherHash = hash === "left" ? "right" : "left";
  const swapArrow = communicationIcon(hash === "left" ? "arrow-right" : "arrow-left");
  const swapBtn = `<button class="cs-hash-swap" data-action="swapPlayHash" data-category="${categoryId}" data-hash="${hash}" data-index="${index}" title="Move to ${otherHash} hash">${swapArrow}</button>`;

  // Dead-vs warning badge (scouting overlay)
  const deadVsBadgeHtml = buildDeadVsBadge(play, categoryId);

  // Build accessible play label
  const playLabel = (play.formation || "") + " " + (play.play || "");
  const discPlayId = typeof getPlayThreadId === "function" ? getPlayThreadId(play) : null;
  const discAttr = discPlayId ? ` data-disc-play-id="${escapeHtml(discPlayId)}"` : "";
  const discWarn = discPlayId ? `<span class="cs-disc-warning hidden" title="Open player questions">${communicationIcon("help-circle")}</span>` : "";

  return `
    <div class="callsheet-play ${highlightClass} ${tempoClass}${play.cellTextColor ? " cs-cell-custom-text" : ""}${noteText ? " cs-play-has-note" : ""}${deadVsBadgeHtml ? " cs-play-has-warning" : ""}" draggable="true"
         style="${cellStyleStr}"
         role="group" aria-label="${escapeHtml(playLabel.trim())}"
         data-category="${categoryId}" data-hash="${hash}" data-index="${index}"${discAttr}>
      <span class="cs-reorder-grip" aria-hidden="true" title="Drag to reorder">⠿</span>
      ${wristbandHtml}
      ${personnelHtml}
      ${additionalPersonnelHtml}
      <span class="play-text">${visiblePlayText}</span>
      ${renderPlayCanLine(play)}
      ${noteText}
      ${displayIndicator}
      ${formatIndicator}
      ${noteBadge}
      ${dupeBadge}
      ${sourceStatusBadge}
      ${deadVsBadgeHtml}
      ${discWarn}
      <span class="cs-play-touch-actions">
        <button type="button" class="cs-cell-menu-btn" data-action="openCallSheetCellMenu"
          aria-label="Format ${escapeHtml(playLabel.trim())}" title="Format and actions">${communicationIcon("dots")}</button>
        <span class="cs-mobile-reorder-controls" aria-label="Move ${escapeHtml(playLabel.trim())}">
          <button data-action="moveCallSheetPlay" data-arg="${categoryId}|${hash}|${index}|-1" aria-label="Move ${escapeHtml(playLabel.trim())} up">${communicationIcon("arrow-up")}</button>
          <button data-action="moveCallSheetPlay" data-arg="${categoryId}|${hash}|${index}|1" aria-label="Move ${escapeHtml(playLabel.trim())} down">${communicationIcon("arrow-down")}</button>
        </span>
        ${swapBtn}
        <button class="remove-play" data-action="removeCallSheetPlay" data-category="${categoryId}" data-hash="${hash}" data-index="${index}" aria-label="Remove ${escapeHtml(playLabel.trim())}">${communicationIcon("x")}</button>
      </span>
    </div>
  `;
}


// ============ Play Text Builder ============

function getCallSheetVisiblePlayText(play, options, emptyLabel) {
  const text = buildCallSheetPlayParts(play, options).join(" ");
  if (text.trim()) return text;
  const hasCallContent = [
    "formation", "formTag1", "formTag2", "back", "shift", "motion",
    "protection", "play", "playTag1", "playTag2", "lineCall", "oneWord",
  ].some((field) => String(play[field] || "").trim()) ||
    getCallSheetCustomTagValues(play.cellFormationTags).length > 0 ||
    getCallSheetCustomTagValues(play.cellBackTags).length > 0;
  return hasCallContent ? "" : escapeHtml(emptyLabel);
}

/**
 * Build play text parts (shared by screen render and print render)
 */
function buildCallSheetPlayParts(play, options) {
  const playParts = [];
  const formatTagText = (value) => {
    if (!value) return "";
    return escapeHtml(formatPlayCallText(value, options));
  };
  const oneWordCall = formatTagText(play.oneWord);
  const formationTags = [play.formTag1, play.formTag2]
    .filter((value) => value && String(value).trim())
    .map((value) => formatTagText(value));
  const customFormationTags = getCallSheetCustomTagValues(play.cellFormationTags);
  const customBackTags = getCallSheetCustomTagValues(play.cellBackTags);
  const playTags = [play.playTag1, play.playTag2]
    .filter((value) => value && String(value).trim())
    .map((value) => formatTagText(value));

  if (options.showOneWordOnly && oneWordCall) {
    const fullPlayName = options.showPlayName ? formatTagText(play.play) : "";
    return [
      play.cellForceUnderCenter ? "🍑" : "",
      play.cellPreShift ? escapeHtml(preShiftPrefix(play.cellPreShift)) : "",
      `<span class="cs-one-word-call">${oneWordCall}</span>`,
      fullPlayName ? `<span class="cs-one-word-full-call">(${fullPlayName})</span>` : "",
    ].filter(Boolean);
  }

  // Check if play has "Under"
  const hasUnder =
    play.cellForceUnderCenter ||
    (play.under && play.under.trim() !== "") ||
    (play.formTag1 && play.formTag1.toLowerCase() === "under") ||
    (play.formTag2 && play.formTag2.toLowerCase() === "under");

  // Add personnel emoji if enabled
  if (options.showEmoji && play.personnel) {
    const personnelMarker = getPersonnelEmoji(
      play.personnel,
      options.useSquares,
    );
    const markerAlreadyInBadge =
      options.showPersonnel &&
      personnelMarker &&
      getPersonnelEmoji(play.personnel) === personnelMarker;
    if (personnelMarker && !markerAlreadyInBadge) {
      playParts.push(personnelMarker);
    }
  }
  if (play.cellForceUnderCenter || (options.underEmoji && hasUnder)) {
    playParts.push("🍑");
  }

  if (play.cellPreShift) playParts.push(escapeHtml(preShiftPrefix(play.cellPreShift)));
  if (options.showFormation && play.formation) {
    playParts.push(formatTagText(play.formation));
  }

  if (options.showFormationTags) {
    formationTags.forEach((tag) => {
      playParts.push(`<span class="cs-inline-tag cs-inline-tag--formation">${tag}</span>`);
    });
  }

  if (options.showFormationTags) {
    playParts.push(...getCallSheetCustomTagMarkup(customFormationTags, "formation", options));
  }
  if (options.showBack) {
    playParts.push(...getCallSheetCustomTagMarkup(customBackTags, "back", options));
  }

  // Handle shift with bold/red options
  if (play.shift && !options.hideShift) {
    let shiftText = formatTagText(play.shift);
    if (options.boldShifts) shiftText = `<b>${shiftText}</b>`;
    if (options.redShifts)
      shiftText = `<span class="cs-red-text">${shiftText}</span>`;
    playParts.push(shiftText);
  }

  // Handle motion with italic/red options
  if (options.showMotion && play.motion) {
    let motionText = formatTagText(play.motion);
    if (options.italicMotions) motionText = `<i>${motionText}</i>`;
    if (options.redMotions)
      motionText = `<span class="cs-red-text">${motionText}</span>`;
    playParts.push(motionText);
  }

  if (options.showProtection && play.protection) {
    playParts.push(formatTagText(play.protection));
  }

  if (options.showBack && play.back) {
    playParts.push(formatTagText(play.back));
  }

  if (options.showPlayName && play.play) {
    playParts.push(formatTagText(play.play));
  }

  if (options.showTags) {
    playTags.forEach((tag) => {
      playParts.push(`<span class="cs-inline-tag cs-inline-tag--play">${tag}</span>`);
    });
  }

  // Add line call in brackets
  if (options.showLineCall && play.lineCall) {
    const lc = formatTagText(play.lineCall);
    playParts.push(`<i class="cs-line-call">[${lc}]</i>`);
  }

  return playParts;
}
