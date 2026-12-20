// Call Sheet functionality
// Note: CS_COLORS, CALLSHEET_FRONT, CALLSHEET_BACK, CS_SEVEN_ON_SEVEN_CATEGORIES,
// and related render/display constants are defined in callsheet-render.js and loaded before this file

const CALLSHEET_PLAYER_AUTOFILL_MIN = 6;
const CALLSHEET_PERSONNEL_MARKERS = {
  navy: "⚓",
  meat: "🥩",
  marc: "☠️",
};
const CALLSHEET_PERSONNEL_COLORS = {
  navy: "#192a51",
  meat: "#7f1d1d",
  marc: "#475569",
};

function getDefaultCallSheetCategoryOrder() {
  return {
    front: CALLSHEET_FRONT.map((cat) => cat.id),
    back: CALLSHEET_BACK.map((cat) => cat.id),
  };
}

function getCustomCallSheetCategoriesFromSettings(settings = callSheetSettings) {
  const source = settings?.customCategories || {};
  return {
    front: Array.isArray(source.front) ? source.front : [],
    back: Array.isArray(source.back) ? source.back : [],
  };
}

function getHiddenCallSheetCategoryIds(settings = callSheetSettings) {
  return new Set(
    Array.isArray(settings?.hiddenCategoryIds)
      ? settings.hiddenCategoryIds.filter((id) => typeof id === "string")
      : [],
  );
}

function buildCallSheetCategoryLists(settings) {
  const customCategories = getCustomCallSheetCategoriesFromSettings(settings);
  const nextFront = [
    ...BASE_CALLSHEET_FRONT.map((cat) => ({ ...cat })),
    ...customCategories.front.map((cat) => ({
      ...cat,
      custom: true,
      manual: cat.manual !== false,
    })),
  ];
  const nextBack = [
    ...BASE_CALLSHEET_BACK.map((cat) => ({ ...cat })),
    ...customCategories.back.map((cat) => ({
      ...cat,
      custom: true,
      manual: cat.manual !== false,
    })),
  ];

  return { nextFront, nextBack };
}

function rebuildCallSheetCategoryRegistry() {
  const { nextFront, nextBack } = buildCallSheetCategoryLists(callSheetSettings);
  CALLSHEET_FRONT.splice(0, CALLSHEET_FRONT.length, ...nextFront);
  CALLSHEET_BACK.splice(0, CALLSHEET_BACK.length, ...nextBack);
  CALLSHEET_CATEGORIES.splice(
    0,
    CALLSHEET_CATEGORIES.length,
    ...nextFront,
    ...nextBack,
  );
}

function normalizeCallSheetPage(page) {
  return ["front", "back", "personnel", "index"].includes(page) ? page : "front";
}

function normalizeCallSheetSettings(settings = {}) {
  const defaults = getDefaultCallSheetSettings();
  const merged = { ...defaults, ...(settings || {}) };
  const customCategories = merged.customCategories || {};

  return {
    ...merged,
    orientation: merged.orientation === "portrait" ? "portrait" : "landscape",
    currentPage: normalizeCallSheetPage(merged.currentPage),
    lastGridPage: ["front", "back", "personnel"].includes(merged.lastGridPage)
      ? merged.lastGridPage
      : "front",
    customNames: merged.customNames && typeof merged.customNames === "object"
      ? merged.customNames
      : {},
    customColors: merged.customColors && typeof merged.customColors === "object"
      ? merged.customColors
      : {},
    categoryColumnModes: merged.categoryColumnModes && typeof merged.categoryColumnModes === "object"
      ? Object.fromEntries(Object.entries(merged.categoryColumnModes)
        .filter(([id, mode]) => typeof id === "string" && (mode === "single" || mode === "hashes")))
      : {},
    customCategories: {
      front: Array.isArray(customCategories.front) ? customCategories.front : [],
      back: Array.isArray(customCategories.back) ? customCategories.back : [],
    },
    loadedWristbandName: merged.loadedWristbandName || "",
    loadedWristbandId: String(merged.loadedWristbandId || ""),
    loadedWristbandPlays: Array.isArray(merged.loadedWristbandPlays)
      ? merged.loadedWristbandPlays
      : [],
    hiddenCategoryIds: Array.isArray(merged.hiddenCategoryIds)
      ? merged.hiddenCategoryIds.filter((id) => typeof id === "string")
      : [],
    allowedPlayTypes: Array.isArray(merged.allowedPlayTypes)
      ? merged.allowedPlayTypes.filter((type) => typeof type === "string")
      : [],
    wristbandAutoCategoryId:
      typeof merged.wristbandAutoCategoryId === "string"
        ? merged.wristbandAutoCategoryId
        : "",
    activeSavedCallSheetId:
      typeof merged.activeSavedCallSheetId === "string"
        ? merged.activeSavedCallSheetId
        : "",
    activeSavedCallSheetName:
      typeof merged.activeSavedCallSheetName === "string"
        ? merged.activeSavedCallSheetName
        : "",
    indexCards: Array.isArray(merged.indexCards) ? merged.indexCards : [],
    indexCardPrintOptions: merged.indexCardPrintOptions && typeof merged.indexCardPrintOptions === "object"
      ? merged.indexCardPrintOptions
      : {},
  };
}

function normalizeCallSheetCategoryOrder(order) {
  const defaults = getDefaultCallSheetCategoryOrder();
  const hiddenIds = getHiddenCallSheetCategoryIds();
  const validIds = new Set(
    CALLSHEET_CATEGORIES
      .filter((cat) => !hiddenIds.has(cat.id))
      .map((cat) => cat.id),
  );
  const normalized = { front: [], back: [] };
  const placed = new Set();

  ["front", "back"].forEach((page) => {
    const source = Array.isArray(order?.[page]) ? order[page] : defaults[page];
    source.forEach((id) => {
      if (!validIds.has(id) || placed.has(id)) return;
      normalized[page].push(id);
      placed.add(id);
    });
  });

  CALLSHEET_CATEGORIES.forEach((cat) => {
    if (placed.has(cat.id) || hiddenIds.has(cat.id)) return;
    const defaultPage = defaults.front.includes(cat.id) ? "front" : "back";
    normalized[defaultPage].push(cat.id);
    placed.add(cat.id);
  });

  return normalized;
}

// Store for call sheet data: { categoryId: { left: [...plays], right: [...plays], customName: "..." } }
let callSheet = {};

// Call sheet settings
function getDefaultCallSheetSettings() {
  return {
    orientation: "landscape", // portrait or landscape
    currentPage: "front", // front or back
    customNames: {}, // { categoryId: "Custom Name" }
    customColors: {}, // { categoryId: "#hex" }
    // Hashes are the default. A single column is useful for ordered menus
    // such as Openers and two-point calls where left/right placement is noise.
    categoryColumnModes: {},
    customCategories: { front: [], back: [] },
    loadedWristbandName: "", // Name of loaded wristband
    loadedWristbandId: "", // Durable saved wristband identity when available
    loadedWristbandPlays: [], // Plays from loaded wristband with numbers
    hiddenCategoryIds: [],
    allowedPlayTypes: [],
    wristbandAutoCategoryId: "",
    // Normal Save updates this saved sheet. Creating a name is reserved for
    // the deliberate Save As Copy flow.
    activeSavedCallSheetId: "",
    activeSavedCallSheetName: "",
    indexCards: [],
    indexCardPrintOptions: {},
  };
}

let callSheetSettings = getDefaultCallSheetSettings();

// Current edit state
let editingCategory = null;
let editingHash = null;

// Autosave timer
let callSheetAutosaveTimer = null;
let callSheetHistoryBaseline = null;
let callSheetHistoryBaselineJson = "";

function getCallSheetCategoryColumnMode(categoryId) {
  return callSheetSettings?.categoryColumnModes?.[categoryId] === "single" ? "single" : "hashes";
}

function toggleCallSheetCategoryColumns(categoryId) {
  if (!categoryId) return;
  const nextMode = getCallSheetCategoryColumnMode(categoryId) === "single" ? "hashes" : "single";
  if (!callSheetSettings.categoryColumnModes || typeof callSheetSettings.categoryColumnModes !== "object") {
    callSheetSettings.categoryColumnModes = {};
  }
  if (nextMode === "single") callSheetSettings.categoryColumnModes[categoryId] = "single";
  else delete callSheetSettings.categoryColumnModes[categoryId];
  const saved = saveCallSheetSettings();
  renderCallSheet();
  if (saved) showToast(nextMode === "single" ? "One-column sequence enabled" : "Left/right hash columns enabled", { type: "success" });
}

// Custom category ordering (array of category IDs per page)
let csCategoryOrder = getDefaultCallSheetCategoryOrder();

// Per-category notes
let csNotes = {};

// Per-category play count targets
let csTargets = {};

// Collapsed categories set
let csCollapsed = new Set();

// Scouting overlay state (persisted)
let csScoutingOverlayOn = storageManager.get(
  STORAGE_KEYS.CS_SCOUTING_OVERLAY,
  false,
);

// Display constants are defined in callsheet-render.js and shared globally.

function hasCallSheetCellDisplayOverrides(play) {
  return CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS.some((prop) => Boolean(play[prop]));
}

function clearCallSheetCellDisplayOverrides(play) {
  CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS.forEach((prop) => {
    delete play[prop];
  });
}

function copyPlayForCallSheet(play, overrides = {}) {
  const {
    wristbandNumber = typeof getWristbandNumberForPlay === "function"
      ? getWristbandNumberForPlay(play, callSheetSettings.loadedWristbandPlays)
      : null,
  } = overrides;
  const callSheetFields = {
    playType: play?.type || "",
    wristbandNumber,
    highlighted: false,
    highlightColor: null,
    borderColor: null,
    cellBg: null,
    cellTextColor: null,
    cellBold: false,
    cellItalic: false,
    cellUnderline: false,
    cellStrikethrough: false,
    cellFontSize: null,
    cellNote: null,
    cellFormationTags: null,
    cellBackTags: null,
    ...overrides,
  };
  if (typeof copyPlayWithSourceIdentity === "function") {
    return copyPlayWithSourceIdentity(play, callSheetFields);
  }
  return {
    ...play,
    playbookId: play?.playbookId || play?.sourcePlayId || play?.id || null,
    mediaId: typeof getPlayMediaId === "function"
      ? getPlayMediaId(play)
      : String(play?.mediaId || "").trim(),
    ...callSheetFields,
  };
}

function getCallSheetHighlightConfig(play) {
  if (!play) return null;
  const highlightKey = play.highlightColor || (play.highlighted ? "yellow" : "");
  if (!highlightKey) return null;
  return CALLSHEET_HIGHLIGHT_SWATCHES.find((swatch) => swatch.key === highlightKey) || null;
}

function getCallSheetCustomTagValues(value) {
  return getSharedCustomTagEntries(value);
}

function normalizeCallSheetCustomTagValue(value) {
  return normalizeSharedCustomTagValue(value);
}

function getCallSheetCustomTagMarkup(values, variant, options = {}) {
  return values.map(
    (entry) => {
      const text = formatSharedCustomTagEntryText(entry);
      const displayText = formatPlayCallText(text, options);
      return `<span class="cs-inline-tag cs-inline-tag--${variant}">(${escapeHtml(displayText)})</span>`;
    },
  );
}

function getCallSheetCellDisplayPreset(presetId) {
  return CALLSHEET_CELL_DISPLAY_PRESETS.find((preset) => preset.id === presetId);
}

function isCallSheetCellDisplayPresetActive(play, presetId) {
  const preset = getCallSheetCellDisplayPreset(presetId);
  if (!preset) return false;

  return CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS.every((prop) => {
    const expected = Boolean(preset.overrides?.[prop]);
    return Boolean(play[prop]) === expected;
  });
}

function applyCallSheetCellDisplayPreset(play, presetId) {
  const preset = getCallSheetCellDisplayPreset(presetId);
  if (!preset) return false;
  if (
    preset.requiresOneWord &&
    !(play.oneWord && String(play.oneWord).trim())
  ) {
    return false;
  }

  clearCallSheetCellDisplayOverrides(play);
  Object.entries(preset.overrides || {}).forEach(([prop, value]) => {
    if (value) play[prop] = value;
  });
  return true;
}

function getCallSheetCellDisplaySummary(play) {
  const tokens = [];
  const titleParts = [];
  const tokenMap = [
    ["cellHideWristband", "-#", "Hide wristband number"],
    ["cellHidePersonnel", "-Pers", "Hide personnel badge"],
    ["cellHideFormation", "-Form", "Hide formation"],
    ["cellHideFormationTags", "-FTag", "Hide formation tags"],
    ["cellHideBack", "-Back", "Hide back"],
    ["cellHideShift", "-Shift", "Hide shift"],
    ["cellHideMotion", "-Mot", "Hide motion"],
    ["cellHideProtection", "-Prot", "Hide protection"],
    ["cellHidePlayName", "-Play", "Hide play name"],
    ["cellHidePlayTags", "-PTag", "Hide play tags"],
    ["cellHideLineCall", "-LC", "Hide line call"],
  ];

  if (play.cellUseOneWord) {
    tokens.push("1W");
    titleParts.push("One-word call with play name");
  }
  if (play.cellDisableOneWord) {
    tokens.push("-1W");
    titleParts.push("Force full call");
  }

  if (play.cellForceUnderCenter) {
    tokens.push("🍑");
    titleParts.push("Force under-center peach indicator");
  }

  const highlightConfig = getCallSheetHighlightConfig(play);
  if (highlightConfig?.key) {
    tokens.push("HL");
    titleParts.push(`${highlightConfig.name} highlighter`);
  }

  tokenMap.forEach(([prop, token, title]) => {
    if (play[prop]) {
      tokens.push(token);
      titleParts.push(title);
    }
  });

  const customFormationTags = getCallSheetCustomTagValues(play.cellFormationTags);
  const customBackTags = getCallSheetCustomTagValues(play.cellBackTags);
  if (customFormationTags.length) {
    tokens.push(`+FT${customFormationTags.length}`);
    titleParts.push(`Custom formation tags: ${customFormationTags.map((entry) => entry.value).join(", ")}`);
  }
  if (customBackTags.length) {
    tokens.push(`+BT${customBackTags.length}`);
    titleParts.push(`Custom back tags: ${customBackTags.map((entry) => entry.value).join(", ")}`);
  }

  if (!tokens.length) return null;

  const visibleTokens = tokens.slice(0, 3);
  const overflow = tokens.length - visibleTokens.length;
  return {
    label: overflow > 0 ? `${visibleTokens.join(" ")} +${overflow}` : visibleTokens.join(" "),
    title: `Cell display overrides: ${titleParts.join(", ")}`,
  };
}

function getCallSheetScopeLabel(scope) {
  if (scope === "left") return "Left Hash";
  if (scope === "right") return "Right Hash";
  return "Both Hashes";
}

function getCallSheetScopePlays(categoryId, scope) {
  const category = callSheet[categoryId] || {};
  const hashes = scope === "left" || scope === "right" ? [scope] : ["left", "right"];
  return hashes.flatMap((hash) => Array.isArray(category[hash]) ? category[hash] : [])
    .filter((play) => play && !play._blank && !play._divider);
}

/**
 * Initialize call sheet
 */
function initCallSheet() {
  try {
    // Opening the tab must not retry or replace an unfinished coach edit.
    if (_csHasPendingAuthoredWrites()) {
      renderCallSheet();
      return true;
    }
    // Load settings
    const savedSettings = _csReadWorkingRecord(
      STORAGE_KEYS.CALL_SHEET_SETTINGS,
      null,
    );
    if (savedSettings) {
      callSheetSettings = normalizeCallSheetSettings(savedSettings);
    } else {
      callSheetSettings = getDefaultCallSheetSettings();
    }
    const settingsRepaired = Boolean(
      savedSettings &&
      (savedSettings.currentPage !== callSheetSettings.currentPage ||
        savedSettings.orientation !== callSheetSettings.orientation),
    );
    if (settingsRepaired) {
      saveCallSheetSettings({ localOnly: true });
    }

    rebuildCallSheetCategoryRegistry();

    // Load saved call sheet data
    const savedCallSheet = _csReadWorkingRecord(STORAGE_KEYS.CALL_SHEET, null);
    callSheet = savedCallSheet || {};

    // Initialize empty data structure for any missing categories
    CALLSHEET_CATEGORIES.forEach((cat) => {
      if (!callSheet[cat.id]) {
        callSheet[cat.id] = { left: [], right: [] };
      }
    });

    // Load category order
    const savedOrder = _csReadWorkingRecord(
      STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER,
      null,
    );
    if (savedOrder) {
      csCategoryOrder = normalizeCallSheetCategoryOrder(savedOrder);
      if (JSON.stringify(savedOrder) !== JSON.stringify(csCategoryOrder)) {
        _csWriteWorkingRecord(
          STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER,
          csCategoryOrder,
          { localOnly: true },
        );
      }
    } else {
      csCategoryOrder = getDefaultCallSheetCategoryOrder();
    }

    // Load notes
    csNotes = _csReadWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, {});

    // Load targets
    csTargets = _csReadWorkingRecord(STORAGE_KEYS.CALLSHEET_TARGETS, {});

    // Load collapsed
    const savedCollapsed = _csReadWorkingRecord(
      STORAGE_KEYS.CALLSHEET_COLLAPSED,
      [],
    );
    csCollapsed = new Set(savedCollapsed);

    // Restore display option checkbox states
    restoreCallSheetDisplayOptions(
      _csReadWorkingRecord(STORAGE_KEYS.CALLSHEET_DISPLAY_OPTIONS, null),
    );

    // Populate user presets in dropdown
    refreshPresetDropdown();

    // Re-sync any stale `{...play}` snapshots against the master playbook
    // before first render (mirrors the gameplan v358 fix).
    refreshCallSheetFromPlaybook();
    if (refreshCallSheetWristbandPlays()) applyCallSheetWristbandNumbers();

    resetCallSheetHistoryBaseline();
    renderCallSheet();
    return true;
  } catch (err) {
    console.error("initCallSheet error:", err);
    showToast("❌ Error initializing call sheet.", {
      duration: 4000,
      type: "error",
    });
    return false;
  }
}

// Preview and apply the same append-only plan. The linked wristband can
// contribute passing calls without replacing any manually arranged rows.
async function autoPopulateCallSheet() {
  try {
    const snapshot = _csPrepareTransfer();
    if (!snapshot) return;
    const visionOn = () => typeof isVisionMode === "function" && isVisionMode();
    const before = visionOn();
    const entries = plays.map((play) => ({ play }));
    const wristbandCategory = getCallSheetWristbandAutoCategory()?.id;
    if (wristbandCategory && !getHiddenCallSheetCategoryIds().has(wristbandCategory)) {
      const passing = collectCallSheetWristbandPassingPlays(callSheetSettings.loadedWristbandPlays);
      for (const play of passing) entries.push({ play, wristbandCategory });
    }
    const plan = planCallSheetPlayTransfer(entries, { autoPopulate: true });
    const ok = await showConfirm(
      `<p>Review matches from the full Playbook, including calls outside Game Plan.${entries.length > plays.length ? " Linked wristband passes are included." : ""} Existing rows and hidden categories stay in place.</p>` +
      renderCallSheetPlayTransferPreview(plan),
      {
        title: "Auto-Populate Call Sheet",
        icon: "⚡",
        confirmText: plan.addedEntries ? `Add ${plan.addedEntries} ${plan.addedEntries === 1 ? "entry" : "entries"}` : "Close",
      },
    );
    if (!ok) return;
    if (!_csTransferIsCurrent(snapshot) || before !== visionOn()) {
      _csTransferChanged();
      return;
    }
    if (plan.addedEntries) finishCallSheetPlayTransfer(plan, false, "Auto-Populate undone");
  } catch (err) {
    console.error("autoPopulateCallSheet error:", err);
    showToast("Could not auto-populate the Call Sheet.", { type: "error" });
  }
}

function hasUnsavedCallSheetNoteDraft() {
  const input = document.querySelector(".cs-context-menu .cs-ctx-note-input");
  return Boolean(input && input.value.trim() !== input.defaultValue.trim());
}

// Keep the last known placement on this sheet row. Never infer a historical
// action from current rules or backfill existing calls when opening a sheet.
function _csRecordPlacement(row, categoryId, method, fromId) {
  const from = fromId && CALLSHEET_CATEGORIES.find((cat) => cat.id === fromId);
  const category = CALLSHEET_CATEGORIES.find((cat) => cat.id === categoryId);
  const rule = category && findMatchingCategories(row).includes(categoryId)
    ? [category.down && `Down ${category.down}`, category.distance, category.playType, category.position, category.situation]
      .filter(Boolean).join(" + ")
    : "";
  row.cellPlacement = {
    categoryId, method, at: Date.now(),
    ...(rule && categoryId !== "p-and-10" ? { rule } : {}),
    ...(from ? { from: getCategoryDisplayName(from) } : {}),
  };
}

function _csPlacementExplanation(row, categoryId) {
  const category = CALLSHEET_CATEGORIES.find((cat) => cat.id === categoryId);
  if (!category) return "This category is no longer available.";
  const placement = row.cellPlacement;
  const recorded = placement?.categoryId === categoryId && placement.method;
  const history = recorded
    ? [placement.method, placement.from && `from ${placement.from}`, new Date(placement.at).toLocaleString()].filter(Boolean).join(" · ")
    : "Original placement was not recorded.";
  const originalMatch = recorded && placement.rule
    ? `<br>Matched at placement · ${escapeHtml(placement.rule)}` : "";
  const source = resolveWorkflowPlay(row);
  const play = source || row;
  const fields = [
    ["Type", play.type], ["Down", play.preferredDown], ["Distance", play.preferredDistance],
    ["Situation", play.preferredSituation], ["Field position", play.preferredFieldPosition],
  ].filter(([, value]) => value).map(([name, value]) => `${name} · ${value}`);
  const matches = findMatchingCategories(play).includes(categoryId);
  let status = matches ? "Matches the category rules." : "Does not match the current category rules.";
  if (!isCallSheetPlayAllowed(play)) status = "This sheet excludes the current play type.";
  else if (getHiddenCallSheetCategoryIds().has(categoryId)) status = "This category is hidden.";
  else if (category.playerSpecific) {
    const name = getCallSheetPlayerCategoryName(category);
    const first = normalizeCallSheetPlayerName(resolveKeyPlayerName(play, 1));
    const second = normalizeCallSheetPlayerName(resolveKeyPlayerName(play, 2));
    status = name && name === first ? "Matches Key Player 1." : name && name === second
      ? "Key Player 2 can fill this bucket below its minimum." : "No matching key player.";
  } else if (category.manual && !category.criteria) status = "Manual category. A coach can select it as a destination.";
  else if (category.down && !category.criteria) {
    const rule = [`Down ${category.down}`, category.distance].filter(Boolean).join(" + ");
    status = `${rule} · ${matches ? "Match" : "No match"}`;
  }
  const label = getCategoryDisplayName(category);
  return `<p><strong>${escapeHtml(label)}</strong><br>${escapeHtml(history)}${originalMatch}</p>
    <p><strong>${source ? "Current Play Editor" : "Saved call · no unique editor link"}</strong><br>
      ${fields.map(escapeHtml).join("<br>") || "No preferences recorded."}</p>
    <p>${escapeHtml(status)}</p>`;
}

/**
 * Show context menu for play (border color, copy to category, move)
 */
function showPlayContextMenu(event, categoryId, hash, index, replacingMenu = null) {
  if (_csSidelineMode) return;
  const play = callSheet[categoryId]?.[hash]?.[index];
  if (!play || play._blank || play._divider) return;
  const page = normalizeCallSheetCategoryOrder(csCategoryOrder).back.includes(categoryId) ? "back" : "front";
  const categories = getCallSheetCategoriesForPage(page);
  const otherHash = hash === "left" ? "right" : "left";
  const menuGeneration = _csAuthGeneration;

  const borderColors = [
    { name: "None", value: "", swatch: "⬜" },
    { name: "Red", value: CS_COLORS.red, swatch: "🔴" },
    { name: "Blue", value: CS_COLORS.blue, swatch: "🔵" },
    { name: "Green", value: CS_COLORS.green, swatch: "🟢" },
    { name: "Yellow", value: CS_COLORS.yellow, swatch: "🟡" },
    { name: "Orange", value: CS_COLORS.orange, swatch: "🟠" },
    { name: "Purple", value: CS_COLORS.purple, swatch: "🟣" },
  ];

  const bgColors = [
    { name: "None", value: "", css: "#f8f8f8" },
    { name: "Yellow", value: "#fff9c4", css: "#fff9c4" },
    { name: "Green", value: "#c8e6c9", css: "#c8e6c9" },
    { name: "Blue", value: "#bbdefb", css: "#bbdefb" },
    { name: "Pink", value: "#f8bbd0", css: "#f8bbd0" },
    { name: "Orange", value: "#ffe0b2", css: "#ffe0b2" },
    { name: "Lavender", value: "#e1bee7", css: "#e1bee7" },
    { name: "Gray", value: "#e0e0e0", css: "#e0e0e0" },
  ];

  const textColors = [
    { name: "Default", value: "", css: UI_COLORS.textDark },
    { name: "Red", value: CS_COLORS.red, css: CS_COLORS.red },
    { name: "Blue", value: CS_COLORS.blue, css: CS_COLORS.blue },
    { name: "Green", value: "#1b5e20", css: "#1b5e20" },
    { name: "Purple", value: CS_COLORS.purple, css: CS_COLORS.purple },
    { name: "Orange", value: "#e65100", css: "#e65100" },
    { name: "White", value: UI_COLORS.textWhite, css: UI_COLORS.textWhite },
  ];
  const activeHighlightKey = getCallSheetHighlightConfig(play)?.key || "";

  const menu = document.createElement("div");
  menu.className = "cs-context-menu cs-ctx-wide";

  // ─── Border Color ───
  let menuHtml = `<div class="cs-ctx-section"><span class="cs-ctx-label">Border Color</span><div class="cs-ctx-colors">`;
  borderColors.forEach((c) => {
    const active = (play.borderColor || "") === c.value;
    const sel = active ? " cs-swatch-active" : "";
    menuHtml += `<button class="cs-border-swatch${sel}" data-action="border" data-color="${c.value}" title="${c.name}" aria-label="Border color: ${c.name}" aria-pressed="${active}">${c.swatch}</button>`;
  });
  menuHtml += `</div></div>`;

  // ─── Background Color ───
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Background Color</span><div class="cs-ctx-colors">`;
  bgColors.forEach((c) => {
    const active = (play.cellBg || "") === c.value;
    const sel = active ? " cs-swatch-active" : "";
    menuHtml += `<button class="cs-color-swatch${sel}" data-action="cellBg" data-color="${c.value}" style="background:${c.css};" title="${c.name}" aria-label="Background color: ${c.name}" aria-pressed="${active}"></button>`;
  });
  menuHtml += `</div></div>`;

  // ─── Text Color ───
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Text Color</span><div class="cs-ctx-colors">`;
  textColors.forEach((c) => {
    const active = (play.cellTextColor || "") === c.value;
    const sel = active ? " cs-swatch-active" : "";
    menuHtml += `<button class="cs-color-swatch${sel}" data-action="cellTextColor" data-color="${c.value}" style="background:${c.css};" title="${c.name}" aria-label="Text color: ${c.name}" aria-pressed="${active}"></button>`;
  });
  menuHtml += `</div></div>`;

  // ─── Highlighter ───
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Highlighter (over background)</span><div class="cs-ctx-colors">`;
  CALLSHEET_HIGHLIGHT_SWATCHES.forEach((c) => {
    const active = activeHighlightKey === c.key;
    const sel = active ? " cs-swatch-active" : "";
    menuHtml += `<button class="cs-color-swatch${sel}" data-action="highlight" data-color="${c.key}" style="background:${c.css};" title="${c.name}" aria-label="Highlighter: ${c.name}" aria-pressed="${active}"></button>`;
  });
  menuHtml += `</div></div>`;

  menuHtml += `<div class="cs-ctx-divider"></div>`;

  // ─── Text Style ───
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Text Style</span><div class="cs-ctx-styles">`;
  menuHtml += `<button class="cs-style-btn${play.cellBold ? " active" : ""}" data-action="toggleStyle" data-prop="cellBold" title="Bold" aria-label="Bold" aria-pressed="${Boolean(play.cellBold)}"><b>B</b></button>`;
  menuHtml += `<button class="cs-style-btn${play.cellItalic ? " active" : ""}" data-action="toggleStyle" data-prop="cellItalic" title="Italic" aria-label="Italic" aria-pressed="${Boolean(play.cellItalic)}"><i>I</i></button>`;
  menuHtml += `<button class="cs-style-btn${play.cellUnderline ? " active" : ""}" data-action="toggleStyle" data-prop="cellUnderline" title="Underline" aria-label="Underline" aria-pressed="${Boolean(play.cellUnderline)}"><u>U</u></button>`;
  menuHtml += `<button class="cs-style-btn${play.cellStrikethrough ? " active" : ""}" data-action="toggleStyle" data-prop="cellStrikethrough" title="Strikethrough" aria-label="Strikethrough" aria-pressed="${Boolean(play.cellStrikethrough)}"><s>S</s></button>`;
  menuHtml += `</div></div>`;

  const displayOverrideButtons = [
    { prop: "cellHideWristband", label: "#", title: "Hide wristband number" },
    { prop: "cellHidePersonnel", label: "Pers", title: "Hide personnel badge" },
    { prop: "cellHideFormation", label: "Form", title: "Hide formation" },
    { prop: "cellHideFormationTags", label: "FTag", title: "Hide formation tags" },
    { prop: "cellHideBack", label: "Back", title: "Hide back" },
    { prop: "cellHideShift", label: "Shift", title: "Hide shift" },
    { prop: "cellHideMotion", label: "Mot", title: "Hide motion" },
    { prop: "cellHideProtection", label: "Prot", title: "Hide protection" },
    { prop: "cellHidePlayName", label: "Play", title: "Hide play name" },
    { prop: "cellHidePlayTags", label: "PTag", title: "Hide play tags" },
    { prop: "cellHideLineCall", label: "LC", title: "Hide line call" },
  ];
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Call Indicator</span><div class="cs-ctx-styles"><button class="cs-style-btn cs-style-btn--text${play.cellForceUnderCenter ? " active" : ""}" data-action="toggleStyle" data-prop="cellForceUnderCenter" title="Force under-center peach indicator" aria-label="Force under-center peach indicator" aria-pressed="${Boolean(play.cellForceUnderCenter)}">🍑</button></div></div>`;
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Hide In This Cell</span><div class="cs-ctx-styles cs-ctx-styles--wrap">`;
  displayOverrideButtons.forEach((item) => {
    menuHtml += `<button class="cs-style-btn cs-style-btn--text${play[item.prop] ? " active" : ""}" data-action="toggleStyle" data-prop="${item.prop}" title="${item.title}" aria-label="${item.title}" aria-pressed="${Boolean(play[item.prop])}">${item.label}</button>`;
  });
  menuHtml += `</div></div>`;

  const displayPresetButtons = CALLSHEET_CELL_DISPLAY_PRESETS.filter((preset) => {
    if (!preset.requiresOneWord) return true;
    return play.oneWord && String(play.oneWord).trim();
  });
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Quick Presets</span><div class="cs-ctx-styles cs-ctx-styles--wrap">`;
  displayPresetButtons.forEach((preset) => {
    const isActive = isCallSheetCellDisplayPresetActive(play, preset.id);
    menuHtml += `<button class="cs-style-btn cs-style-btn--text${isActive ? " active" : ""}" data-action="applyPreset" data-preset="${preset.id}" title="${preset.sublabel}" aria-pressed="${isActive}">${preset.label}</button>`;
  });
  menuHtml += `</div></div>`;

  if (play.oneWord && String(play.oneWord).trim()) {
    menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Display Mode</span><div class="cs-ctx-styles">`;
    menuHtml += `<button class="cs-style-btn${play.cellUseOneWord ? " active" : ""}" data-action="toggleStyle" data-prop="cellUseOneWord" title="Show one-word call with play name" aria-label="Show one-word call with play name" aria-pressed="${Boolean(play.cellUseOneWord)}">1W</button>`;
    menuHtml += `<button class="cs-style-btn${play.cellDisableOneWord ? " active" : ""}" data-action="toggleStyle" data-prop="cellDisableOneWord" title="Force full call even when global one-word is on" aria-label="Force full call even when global one-word is on" aria-pressed="${Boolean(play.cellDisableOneWord)}">Full</button>`;
    menuHtml += `</div></div>`;
  }

  const shiftOptions = preShiftOptionsHtml(play, play.cellPreShift);
  if (shiftOptions) {
    menuHtml += `<div class="cs-ctx-section">
      <label class="cs-ctx-label" for="csPreShift">Pre-Shift</label>
      <select id="csPreShift" class="cs-ctx-select">${shiftOptions}</select>
    </div>`;
  }
  const variantSource = typeof getCallSheetVariantSource === "function"
    ? getCallSheetVariantSource(play)
    : play;
  const personnelOptions = typeof getPlayPersonnelOptions === "function"
    ? getPlayPersonnelOptions(variantSource)
    : [];
  const activeVariantId = _gpAssignmentVariantId(play);
  const withdrawn = activeVariantId !== "base" && !personnelOptions.some((option) => option.id === activeVariantId);
  if (personnelOptions.length > 1 || withdrawn) {
    const displayIds = Array.isArray(play.personnelDisplayVariantIds)
      ? play.personnelDisplayVariantIds
      : [];
    menuHtml += `<div class="cs-ctx-section"><label class="cs-ctx-label" for="csPersonnelVariant">Approved Personnel</label>`;
    menuHtml += `<select id="csPersonnelVariant" class="cs-ctx-select" aria-label="Approved personnel for this call-sheet cell">`;
    if (withdrawn) {
      const label = getPlayPersonnelVariant(play, activeVariantId)?.personnel || activeVariantId;
      menuHtml += `<option selected disabled value="${escapeAttr(activeVariantId)}">${escapeHtml(label)} · saved, no longer approved</option>`;
    }
    personnelOptions.forEach((option) => {
      menuHtml += `<option value="${escapeHtml(option.id)}"${option.id === activeVariantId ? " selected" : ""}>${escapeHtml(option.personnel)}${option.isBase ? " · Primary" : ""}</option>`;
    });
    menuHtml += `</select><div class="cs-ctx-helper">Changes this call-sheet cell only; the source play stays unchanged.</div>`;
    menuHtml += `<div class="cs-ctx-label cs-ctx-label--subtle">Also display</div><div class="cs-ctx-personnel-options">`;
    personnelOptions
      .filter((option) => option.id !== activeVariantId)
      .forEach((option) => {
        menuHtml += `<label><input type="checkbox" data-cs-display-variant="${escapeHtml(option.id)}"${displayIds.includes(option.id) ? " checked" : ""}> ${escapeHtml(option.personnel)}</label>`;
      });
    menuHtml += `</div></div>`;
  }

  // ─── Font Size ───
  const curSize = play.cellFontSize || "";
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Font Size</span><div class="cs-ctx-sizes">`;
  [
    { label: "XS", value: "8px" },
    { label: "S", value: "9px" },
    { label: "M", value: "" },
    { label: "L", value: "12px" },
    { label: "XL", value: "14px" },
  ].forEach((s) => {
    const active = curSize === s.value;
    const sel = active ? " active" : "";
    menuHtml += `<button class="cs-size-btn${sel}" data-action="fontSize" data-size="${s.value}" title="${s.label}" aria-label="Font size: ${s.label}" aria-pressed="${active}">${s.label}</button>`;
  });
  menuHtml += `</div></div>`;

  menuHtml += `<div class="cs-ctx-divider"></div>`;

  // ─── Cell Note ───
  const noteVal = escapeHtml(play.cellNote || "");
  menuHtml += `<div class="cs-ctx-section"><label class="cs-ctx-label" for="csCellNote">Cell Note</label>`;
  menuHtml += `<div class="cs-ctx-note-row"><input type="text" id="csCellNote" name="cellNote" class="cs-ctx-note-input" value="${noteVal}" placeholder="Add a note..." maxlength="60" />`;
  menuHtml += `<button class="cs-ctx-note-save" data-action="saveNote" title="Save note" aria-label="Save cell note">✓</button>`;
  menuHtml += `<button class="cs-ctx-note-clear" data-action="discardNote" title="Discard note changes" aria-label="Discard cell note changes">✕</button></div><div class="cs-ctx-helper">Save or discard note changes before closing, moving, copying, or editing tags.</div></div>`;

  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Custom Formation Tags</span>`;
  menuHtml += `<div class="cs-ctx-helper">${getCallSheetCustomTagValues(play.cellFormationTags).length || 0} tag(s) configured.</div>`;
  menuHtml += `<div class="cs-ctx-tag-actions"><button class="cs-ctx-note-save" data-action="editFormationTags" title="Edit formation tags" aria-label="Edit formation tags">Edit</button>`;
  menuHtml += `<button class="cs-ctx-note-clear" data-action="clearFormationTags" title="Clear formation tags" aria-label="Clear formation tags">✕</button></div>`;
  menuHtml += `<div class="cs-ctx-helper">Set each tag to Full, NV, or 1L.</div></div>`;

  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">Custom Back Tags</span>`;
  menuHtml += `<div class="cs-ctx-helper">${getCallSheetCustomTagValues(play.cellBackTags).length || 0} tag(s) configured.</div>`;
  menuHtml += `<div class="cs-ctx-tag-actions"><button class="cs-ctx-note-save" data-action="editBackTags" title="Edit back tags" aria-label="Edit back tags">Edit</button>`;
  menuHtml += `<button class="cs-ctx-note-clear" data-action="clearBackTags" title="Clear back tags" aria-label="Clear back tags">✕</button></div>`;
  menuHtml += `<div class="cs-ctx-helper">Set each tag to Full, NV, or 1L.</div></div>`;

  menuHtml += `<div class="cs-ctx-divider"></div>`;

  // ─── Actions ───
  menuHtml += `<button class="cs-ctx-item" data-action="swap">↔ Move to ${otherHash} hash</button>`;
  menuHtml += `<button class="cs-ctx-item cs-ctx-clear" data-action="clearFormat">✖ Clear All Formatting</button>`;

  // Copy to category submenu
  menuHtml += `<div class="cs-ctx-section"><span class="cs-ctx-label">📋 Copy to category...</span><div class="cs-ctx-cat-list">`;
  categories.forEach((cat) => {
    if (cat.id === categoryId) return;
    const name = getCategoryDisplayName(cat);
    menuHtml += `<button class="cs-ctx-cat-btn" data-action="copy" data-cat="${escapeHtml(cat.id)}">${escapeHtml(name)}</button>`;
  });
  menuHtml += `</div></div>`;

  menu.innerHTML = `<details class="cs-placement-info"><summary>Why is this here?</summary>
    <div></div></details>` + menuHtml;
  const placement = menu.querySelector(".cs-placement-info");
  placement.addEventListener("toggle", () => {
    if (placement.open) placement.querySelector("div").innerHTML = _csPlacementExplanation(play, categoryId);
  });

  const reopenMenu = ({ preserveNote = true } = {}) => {
    const rect = menu.getBoundingClientRect();
    const scrollTop = menu.scrollTop;
    const noteDraft = menu.querySelector(".cs-ctx-note-input")?.value;
    const controls = [...menu.querySelectorAll("button, input, select")];
    const focusIndex = controls.indexOf(document.activeElement);
    const reopened = showPlayContextMenu(
      {
        preventDefault() { },
        clientX: Math.max(8, rect.left),
        clientY: Math.max(8, rect.top),
      },
      categoryId,
      hash,
      index,
      menu,
    );
    if (!reopened) return;
    const reopenedNote = reopened.querySelector(".cs-ctx-note-input");
    if (preserveNote && reopenedNote && noteDraft !== undefined) reopenedNote.value = noteDraft;
    reopened.scrollTop = scrollTop;
    focusLayerElement(reopened.querySelectorAll("button, input, select")[Math.max(0, focusIndex)]);
  };

  // ─── Event handlers ───
  menu.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    // This context menu owns every data-action inside it; don't let clicks
    // bubble to the global app-events router (which logs a false
    // "missing action handler" for cellBg/cellTextColor/etc.).
    e.stopPropagation();
    const action = btn.dataset.action;
    const p = callSheet[categoryId]?.[hash]?.[index];
    if (p !== play || menuGeneration !== _csAuthGeneration) {
      menu.remove();
      showToast("The call changed. Reopen its menu before editing.", { type: "warning" });
      return;
    }
    if (["editFormationTags", "editBackTags", "swap", "copy"].includes(action)) {
      const noteInput = menu.querySelector(".cs-ctx-note-input");
      if (noteInput && noteInput.value.trim() !== String(p.cellNote || "").trim()) {
        showToast("Save or discard the cell note before continuing.", { type: "warning" });
        noteInput.focus();
        return;
      }
    }

    if (action === "border") {
      p.borderColor = btn.dataset.color || undefined;
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    } else if (action === "highlight") {
      const nextHighlight = btn.dataset.color || "";
      if (nextHighlight) {
        p.highlightColor = nextHighlight;
      } else {
        delete p.highlightColor;
      }
      delete p.highlighted;
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    } else if (action === "cellBg") {
      p.cellBg = btn.dataset.color || undefined;
      if (p.cellBg) {
        delete p.highlightColor;
        delete p.highlighted;
      }
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    } else if (action === "cellTextColor") {
      p.cellTextColor = btn.dataset.color || undefined;
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    } else if (action === "toggleStyle") {
      const prop = btn.dataset.prop;
      p[prop] = !p[prop];
      if (!p[prop]) delete p[prop];
      if (prop === "cellUseOneWord" && p.cellUseOneWord) delete p.cellDisableOneWord;
      if (prop === "cellDisableOneWord" && p.cellDisableOneWord) delete p.cellUseOneWord;
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    } else if (action === "applyPreset") {
      const preset = getCallSheetCellDisplayPreset(btn.dataset.preset);
      if (!preset) return;
      const applied = applyCallSheetCellDisplayPreset(p, preset.id);
      if (!applied) {
        showToast("One-word call is not available for this play", {
          duration: 2500,
          type: "warning",
        });
        return;
      }
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(`Applied ${preset.label} display preset`);
      reopenMenu();
    } else if (action === "fontSize") {
      p.cellFontSize = btn.dataset.size || undefined;
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    } else if (action === "saveNote") {
      const input = menu.querySelector(".cs-ctx-note-input");
      const val = (input?.value || "").trim();
      p.cellNote = val || undefined;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(val ? "📝 Note saved" : "📝 Note removed");
      reopenMenu({ preserveNote: false });
    } else if (action === "discardNote") {
      const input = menu.querySelector(".cs-ctx-note-input");
      if (input) input.value = p.cellNote || "";
    } else if (action === "editFormationTags") {
      const originalState = JSON.stringify(p);
      showCustomTagEditorModal({
        title: "Call Sheet Formation Tags",
        icon: "🏷️",
        message: "Add formation-tag options and set each one to Full, NV, or 1L.",
        placeholder: "Open",
        initialEntries: p.cellFormationTags,
      }).then((entries) => {
        if (entries === null) return;
        if (menuGeneration !== _csAuthGeneration || callSheet[categoryId]?.[hash]?.[index] !== p || JSON.stringify(p) !== originalState) {
          showToast("The call changed. Reopen its tag editor.", { type: "warning" });
          return;
        }
        p.cellFormationTags = entries.length ? entries : undefined;
        renderCallSheet();
        if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(entries.length ? "Formation tags saved" : "Formation tags removed");
      });
      menu.remove();
      return;
    } else if (action === "editBackTags") {
      const originalState = JSON.stringify(p);
      showCustomTagEditorModal({
        title: "Call Sheet Back Tags",
        icon: "🏷️",
        message: "Add back-tag options and set each one to Full, NV, or 1L.",
        placeholder: "Pistol",
        initialEntries: p.cellBackTags,
      }).then((entries) => {
        if (entries === null) return;
        if (menuGeneration !== _csAuthGeneration || callSheet[categoryId]?.[hash]?.[index] !== p || JSON.stringify(p) !== originalState) {
          showToast("The call changed. Reopen its tag editor.", { type: "warning" });
          return;
        }
        p.cellBackTags = entries.length ? entries : undefined;
        renderCallSheet();
        if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(entries.length ? "Back tags saved" : "Back tags removed");
      });
      menu.remove();
      return;
    } else if (action === "saveFormationTags") {
      const input = menu.querySelector(".cs-ctx-tag-input");
      const val = getCallSheetCustomTagValues(input?.value || "")
        .map((item) => normalizeCallSheetCustomTagValue(item.value || item))
        .filter(Boolean)
        .join("; ");
      p.cellFormationTags = val || undefined;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(val ? "Formation tags saved" : "Formation tags removed");
      reopenMenu();
    } else if (action === "saveBackTags") {
      const input = menu.querySelector(".cs-ctx-back-tag-input");
      const val = getCallSheetCustomTagValues(input?.value || "")
        .map((item) => normalizeCallSheetCustomTagValue(item.value || item))
        .filter(Boolean)
        .join("; ");
      p.cellBackTags = val || undefined;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(val ? "Back tags saved" : "Back tags removed");
      reopenMenu();
    } else if (action === "clearFormationTags") {
      delete p.cellFormationTags;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast("Formation tags removed");
      reopenMenu();
    } else if (action === "clearBackTags") {
      delete p.cellBackTags;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast("Back tags removed");
      reopenMenu();
    } else if (action === "clearFormat") {
      delete p.highlightColor;
      delete p.highlighted;
      delete p.borderColor;
      delete p.cellBg;
      delete p.cellTextColor;
      clearCallSheetCellDisplayOverrides(p);
      delete p.cellBold;
      delete p.cellItalic;
      delete p.cellUnderline;
      delete p.cellStrikethrough;
      delete p.cellFontSize;
      delete p.cellNote;
      delete p.cellFormationTags;
      delete p.cellBackTags;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast("✖ Formatting cleared");
      reopenMenu({ preserveNote: false });
    } else if (action === "swap") {
      swapPlayHash(categoryId, hash, index);
      menu.remove();
    } else if (action === "copy") {
      const targetCat = btn.dataset.cat;
      const targetCategory = CALLSHEET_CATEGORIES.find((c) => c.id === targetCat);
      if (!targetCategory) {
        menu.remove();
        showToast("The destination category changed. Reopen the menu.", { type: "warning" });
        return;
      }
      const copy = { ...p };
      _csRecordPlacement(copy, targetCat, "Manual copy", categoryId);
      const targetData = callSheet[targetCat] || { left: [], right: [] };
      if (!Array.isArray(targetData.left)) targetData.left = [];
      if (!Array.isArray(targetData.right)) targetData.right = [];
      callSheet[targetCat] = targetData;
      if (targetData.left.length <= targetData.right.length) {
        targetData.left.push(copy);
      } else {
        targetData.right.push(copy);
      }
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(
        `📋 Copied to ${getCategoryDisplayName(targetCategory)}`,
      );
      menu.remove();
    }
  });

  // Allow Enter key in note input
  const noteInput = menu.querySelector(".cs-ctx-note-input");
  if (noteInput) {
    noteInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        menu.querySelector('[data-action="saveNote"]')?.click();
      }
      e.stopPropagation();
    });
    noteInput.addEventListener("click", (e) => e.stopPropagation());
  }

  menu.querySelector("#csPreShift")?.addEventListener("change", (event) => {
    if (menuGeneration !== _csAuthGeneration || callSheet[categoryId]?.[hash]?.[index] !== play) {
      menu.remove();
      showToast("The call changed. Reopen its menu before editing.", { type: "warning" });
      return;
    }
    const value = event.target.value;
    if (!isAvailablePreShift(play, value, play.cellPreShift)) {
      showToast("The available pre-shifts changed. Choose from the refreshed list.", { type: "warning" });
      reopenMenu();
      return;
    }
    const next = { ...play, cellPreShift: value };
    _csReconcileIndexCardRefresh([{ oldPlay: play, newPlay: next }]);
    if (value) play.cellPreShift = value;
    else delete play.cellPreShift;
    play.wristbandNumber = getWristbandNumberForPlay(play);
    renderCallSheet();
    saveCallSheet();
    reopenMenu();
  });

  const personnelVariantSelect = menu.querySelector("#csPersonnelVariant");
  if (personnelVariantSelect) {
    personnelVariantSelect.addEventListener("change", () => {
      if (menuGeneration !== _csAuthGeneration || callSheet[categoryId]?.[hash]?.[index] !== play) {
        menu.remove();
        showToast("The call changed. Reopen its menu before editing.", { type: "warning" });
        return;
      }
      const selectedId = String(personnelVariantSelect.value || "base").trim() || "base";
      const source = getCallSheetVariantSource(play);
      if (!getPlayPersonnelVariant(source, selectedId)) {
        showToast("Personnel changed. Choose from the updated list.", { type: "warning" });
        reopenMenu();
        return;
      }
      const next = copyPlayForCallSheet(source, getCallSheetLocalOverrides(play));
      if (play.cellPlacement) next.cellPlacement = play.cellPlacement;
      if (selectedId === "base") delete next.personnelVariantId;
      else next.personnelVariantId = selectedId;
      if (selectedId !== activeVariantId) delete next.wristbandLinkId;
      next.wristbandNumber = getWristbandNumberForPlay(next);
      _csReconcileIndexCardRefresh([{ oldPlay: play, newPlay: next }]);
      callSheet[categoryId][hash][index] = next;
      renderCallSheet();
      if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(selectedId === "base" ? "Call Sheet cell restored to primary personnel" : "Call Sheet personnel updated");
      reopenMenu();
    });
  }

  menu.querySelectorAll("[data-cs-display-variant]").forEach((input) => {
    input.addEventListener("change", () => {
      if (menuGeneration !== _csAuthGeneration || callSheet[categoryId]?.[hash]?.[index] !== play) {
        menu.remove();
        showToast("The call changed. Reopen its menu before editing.", { type: "warning" });
        return;
      }
      const id = String(input.dataset.csDisplayVariant || "").trim();
      if (!id) return;
      const current = Array.isArray(play.personnelDisplayVariantIds)
        ? play.personnelDisplayVariantIds.map((value) => String(value || "").trim()).filter(Boolean)
        : [];
      play.personnelDisplayVariantIds = input.checked
        ? [...new Set([...current, id])]
        : current.filter((value) => value !== id);
      if (!play.personnelDisplayVariantIds.length) delete play.personnelDisplayVariantIds;
      renderCallSheet();
      saveCallSheet();
      reopenMenu();
    });
  });

  const canDismiss = () => {
    const input = menu.querySelector(".cs-ctx-note-input");
    if (!input || input.value.trim() === String(play.cellNote || "").trim()) return true;
    showToast("Save or discard the cell note before continuing.", { type: "warning" });
    input.focus({ preventScroll: true });
    return false;
  };
  return showContextMenu(event, menu, ".cs-context-menu", {
    canDismiss,
    initialFocus: replacingMenu ? null : "button",
    onEscape: () => {
      if (menuGeneration !== _csAuthGeneration || callSheet[categoryId]?.[hash]?.[index] !== play) return;
      const row = document.querySelector(
        `#callSheetGrid .callsheet-play[data-category="${CSS.escape(categoryId)}"][data-hash="${CSS.escape(hash)}"][data-index="${index}"]`,
      );
      row?.querySelector('[data-action="openCallSheetCellMenu"]')?.focus({ preventScroll: true });
    },
    replaceMenu: replacingMenu,
    ignoreDismissEvent: (dismissEvent) => {
      if (dismissEvent.button !== 0 || dismissEvent.ctrlKey) return true;
      const target = dismissEvent.target;
      if (dismissEvent.detail > 1 && target?.contains?.(menu)) return true;
      return (
        Boolean(target?.closest?.(".callsheet-play")) &&
        !target.closest(
          "button, a, input, select, textarea, [data-action], .cs-reorder-grip, .cs-disc-warning",
        )
      );
    },
  }) ? menu : null;
}

function openCallSheetCellMenu(button, event = null) {
  const row = button?.closest?.(".callsheet-play")
    || event?.target?.closest?.(".callsheet-play");
  if (!row) return null;
  const rect = (button?.getBoundingClientRect && button.getBoundingClientRect())
    || row.getBoundingClientRect();
  const menuEvent = event?.type === "contextmenu" ? event : {
    preventDefault() {},
    clientX: rect.left,
    clientY: rect.bottom,
    button: 0,
  };
  showPlayContextMenu(
    menuEvent,
    row.dataset.category,
    row.dataset.hash,
    parseInt(row.dataset.index, 10),
  );
}

/**
 * Toggle highlight on a play
 */
function togglePlayHighlight(categoryId, hash, index) {
  if (!callSheet[categoryId] || !callSheet[categoryId][hash]) return;

  const play = callSheet[categoryId][hash][index];
  if (play) {
    if (getCallSheetHighlightConfig(play)) {
      delete play.highlightColor;
      delete play.highlighted;
    } else {
      play.highlightColor = "yellow";
    }
    renderCallSheet();
    saveCallSheet();
  }
}

/**
 * Save call sheet to localStorage
 */
let _csUndoInProgress = false;
const _csFailedWrites = new Map();
const _csFailedLocalRepairs = new Set();
let _csHoldDraftRetirement = false;
let _csAuthGeneration = 0;
let _csFailureToast = null;

function hasUnsavedCallSheetWrites() {
  return _csFailedWrites.size > 0;
}

function _csHasPendingAuthoredWrites() {
  return _csFailedWrites.size > _csFailedLocalRepairs.size;
}

function _csTransferSnapshot() {
  return {
    generation: _csAuthGeneration,
    sheet: callSheet,
    settings: callSheetSettings,
    state: JSON.stringify([callSheet, callSheetSettings, CALLSHEET_CATEGORIES, csCategoryOrder]),
  };
}

function _csTransferIsCurrent(snapshot) {
  return snapshot.generation === _csAuthGeneration &&
    !callSheetNeedsInit && !hasUnsavedCallSheetWrites() &&
    snapshot.sheet === callSheet && snapshot.settings === callSheetSettings &&
    (snapshot.playbook === undefined || snapshot.playbook === JSON.stringify(plays)) &&
    snapshot.state === JSON.stringify([callSheet, callSheetSettings, CALLSHEET_CATEGORIES, csCategoryOrder]);
}

function _csPrepareTransfer() {
  if (hasUnsavedCallSheetWrites()) {
    _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved. Keep this page open and retry before sending plays.");
    return null;
  }
  if (!ensureCallSheetReady()) return null;
  if (hasUnsavedCallSheetWrites()) {
    _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved. Keep this page open and retry before sending plays.");
    return null;
  }
  // A linked editor change can invalidate both eligibility and destinations
  // while the review is open. Undo only needs to check the sheet itself.
  return { ..._csTransferSnapshot(), playbook: JSON.stringify(plays) };
}

function _csTransferChanged() {
  if (hasUnsavedCallSheetWrites()) {
    _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved. Keep this page open and retry before sending plays.");
  } else {
    showToast("The source, Call Sheet, or session changed. Review it before sending plays.", { type: "warning", duration: 7000 });
  }
}

function _csUndoTransfer(previous, expected, message) {
  if (!_csTransferIsCurrent(expected)) {
    if (hasUnsavedCallSheetWrites()) _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved. Keep this page open and retry.");
    else showToast("The Call Sheet changed. Use the Undo button to review recent changes.", { type: "warning" });
    return false;
  }
  Object.keys(callSheet).forEach((key) => { delete callSheet[key]; });
  Object.assign(callSheet, previous);
  const saved = saveCallSheet();
  renderCallSheet();
  if (saved && !hasUnsavedCallSheetWrites()) showToast(message, { type: "info" });
  return saved;
}

function _csReadWorkingRecord(key, fallback) {
  // Pending writes are newer than storage and must not be mutated by readers.
  return _csFailedWrites.has(key)
    ? safeDeepClone(_csFailedWrites.get(key))
    : storageManager.get(key, fallback, { throwOnError: true });
}

function _csWriteWorkingRecord(key, value, { localOnly = false } = {}) {
  if (localOnly && _csFailedWrites.has(key) && !_csFailedLocalRepairs.has(key)) return false;
  let saved = false;
  try {
    saved = storageManager.set(key, value, { skipCloudAutoPush: localOnly }) === true;
  } catch (error) {
    console.error(`Call Sheet write failed for ${key}:`, error);
  }
  if (saved) {
    _csFailedWrites.delete(key);
    _csFailedLocalRepairs.delete(key);
    if (!hasUnsavedCallSheetWrites() && _csFailureToast) {
      _csFailureToast.remove();
      _csFailureToast = null;
    }
  } else {
    _csFailedWrites.set(key, safeDeepClone(value));
    if (localOnly) _csFailedLocalRepairs.add(key);
    else _csFailedLocalRepairs.delete(key);
  }
  if (typeof updateSaveStatus === "function") {
    updateSaveStatus(hasUnsavedCallSheetWrites() ? "unsaved" : "saved", "callsheet");
  }
  if (!saved) {
    _csShowRecoveryCaptureStatus("Call Sheet changes could not be saved. Keep this page open and retry.");
  }
  if (typeof _sessionScheduleBlockedEditorCapture === "function") {
    if (_csHasPendingAuthoredWrites()) _sessionScheduleBlockedEditorCapture("callsheet");
    else _sessionCancelCallSheetCapture();
  }
  return saved;
}

function _csShowRecoveryCaptureStatus(message) {
  if (!hasUnsavedCallSheetWrites()) return;
  showToast(message, {
    type: "error", persistent: true, actionLabel: "Retry", action: retryCallSheetWrites,
  });
  _csFailureToast = document.querySelector(".toast");
}

function retryCallSheetWrites() {
  if (!hasUnsavedCallSheetWrites()) return true;
  const hadAuthoredWrites = _csHasPendingAuthoredWrites();
  for (const [key, value] of [..._csFailedWrites]) {
    if (_csFailedLocalRepairs.has(key)) _csWriteWorkingRecord(key, value, { localOnly: true });
    else if (key === STORAGE_KEYS.CALL_SHEET) saveCallSheet();
    else if (key === STORAGE_KEYS.CALL_SHEET_SETTINGS) saveCallSheetSettings();
    else _csWriteWorkingRecord(key, value);
  }
  if (!hasUnsavedCallSheetWrites()) {
    if (hadAuthoredWrites) retireCallSheetRecoveryDraft();
    return true;
  }
  return false;
}

window.addEventListener("bc-auth-context-changed", () => {
  _csAuthGeneration += 1;
  if (_csFailedWrites.size) {
    console.warn("Account change interrupted unsaved Call Sheet writes.");
    showToast("Account change interrupted unsaved Call Sheet changes. Those changes could not be saved and may be lost.", { type: "error", persistent: true });
    _csFailedWrites.clear();
    _csFailedLocalRepairs.clear();
  }
});

function resetCallSheetHistoryBaseline() {
  callSheetHistoryBaseline = safeDeepClone(callSheet);
  callSheetHistoryBaselineJson = JSON.stringify(callSheetHistoryBaseline);
  historyManager.clear("callsheet");
}

function saveCallSheetState({ recordHistory = !_csUndoInProgress } = {}) {
  const currentState = safeDeepClone(callSheet);
  const currentJson = JSON.stringify(currentState);
  if (!recordHistory) {
    callSheetHistoryBaseline = currentState;
    callSheetHistoryBaselineJson = currentJson;
    return;
  }
  if (callSheetHistoryBaseline === null) {
    callSheetHistoryBaseline = currentState;
    callSheetHistoryBaselineJson = currentJson;
    return;
  }
  if (currentJson === callSheetHistoryBaselineJson) return;

  historyManager.saveState("callsheet", callSheetHistoryBaseline);
  callSheetHistoryBaseline = currentState;
  callSheetHistoryBaselineJson = currentJson;
}

function saveCallSheet({ localOnly = false } = {}) {
  saveCallSheetState();
  if (!_csWriteWorkingRecord(STORAGE_KEYS.CALL_SHEET, callSheet, { localOnly })) return false;
  if (!localOnly) _csCompleteAuthoredSave();
  if (typeof refreshCallSheetGamePlanDrawer === "function") {
    refreshCallSheetGamePlanDrawer();
  }
  return true;
}

function _csCompleteAuthoredSave() {
  if (!hasUnsavedCallSheetWrites() && !_csHoldDraftRetirement) retireCallSheetRecoveryDraft();
  if (typeof saveConstraintsSnapshot === "function") saveConstraintsSnapshot();
  if (typeof completeArtifactSaveLifecycle === "function") completeArtifactSaveLifecycle("callsheet");
  else if (typeof recordArtifactModified === "function") recordArtifactModified("callsheet");
}

function getCallSheetPlayCoverageValues(play) {
  if (typeof splitCoverageValues === "function") {
    return splitCoverageValues(play.practiceCoverage);
  }
  const raw = play?.practiceCoverage;
  if (!raw) return [];
  return String(raw)
    .split(/[,|;\/]+/)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function undoCallSheet() {
  const prev = historyManager.undo("callsheet", safeDeepClone(callSheet));
  if (prev) {
    _csUndoInProgress = true;
    callSheet = prev;
    callSheetHistoryBaseline = safeDeepClone(callSheet);
    callSheetHistoryBaselineJson = JSON.stringify(callSheetHistoryBaseline);
    saveCallSheet();
    renderCallSheet();
    _csUndoInProgress = false;
  }
}

function redoCallSheet() {
  const next = historyManager.redo("callsheet", safeDeepClone(callSheet));
  if (next) {
    _csUndoInProgress = true;
    callSheet = next;
    callSheetHistoryBaseline = safeDeepClone(callSheet);
    callSheetHistoryBaselineJson = JSON.stringify(callSheetHistoryBaseline);
    saveCallSheet();
    renderCallSheet();
    _csUndoInProgress = false;
  }
}

function _csClearCategoryPlays(categoryId, sheet = callSheet) {
  sheet[categoryId] = { ...sheet[categoryId], left: [], right: [] };
}

/**
 * Clear call sheet
 */
async function clearCallSheet() {
  // Check if any categories have plays
  const hasPlays = CALLSHEET_CATEGORIES.some((cat) => {
    const d = callSheet[cat.id];
    return d && ((d.left && d.left.length) || (d.right && d.right.length));
  });
  if (!hasPlays) return;

  // Snapshot for undo
  const snapshot = safeDeepClone(callSheet);
  const generation = _csAuthGeneration;

  CALLSHEET_CATEGORIES.forEach((cat) => {
    _csClearCategoryPlays(cat.id);
  });
  renderCallSheet();
  const saved = saveCallSheet();
  const clearedState = JSON.stringify([callSheet, callSheetSettings]);

  if (saved) showUndoToast("🗑️ Call sheet cleared", () => {
    if (generation !== _csAuthGeneration || clearedState !== JSON.stringify([callSheet, callSheetSettings])) {
      showToast("The Call Sheet changed. Use the Undo button to review recent changes.", { type: "warning" });
      return false;
    }
    Object.assign(callSheet, snapshot);
    renderCallSheet();
    return saveCallSheet();
  });
}

/* toggleCsPanel merged into shared toggleCollapsiblePanel() in utils.js */

// The primary Call Sheet and settings records are written synchronously by
// their save paths. Retire any older whole-page recovery draft so it cannot
// later merge stale Index Card/settings data back over the current sheet.
function retireCallSheetRecoveryDraft() {
  if (typeof discardDraftData !== "function") return;
  callSheetAutosaveTimer = discardDraftData(
    STORAGE_KEYS.CALLSHEET_DRAFT,
    callSheetAutosaveTimer,
  );
}

/**
 * Check for unsaved call sheet draft on init
 */
async function checkCallSheetDraft() {
  // Compatibility no-op. Whole-sheet legacy drafts are particularly unsafe
  // because they can include stale Index Card and settings state.
  if (!LEGACY_DRAFT_AUTO_RESTORE_ENABLED) return;
  try {
    const draft = storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null);
    if (!draft || !getDraftTimestamp(draft)) return;

    if (isDraftExpired(draft)) {
      discardDraftData(STORAGE_KEYS.CALLSHEET_DRAFT);
      return;
    }

    // Check if draft is different from current
    const currentStr = JSON.stringify(callSheet);
    const draftStr = JSON.stringify(draft.callSheet);
    if (currentStr === draftStr) {
      discardDraftData(STORAGE_KEYS.CALLSHEET_DRAFT);
      return;
    }

    const timeStr = formatDraftSavedAt(draft, undefined, {
      fallback: "unknown time",
      formatOptions: {
        hour: "numeric",
        minute: "2-digit",
      },
    });
    const ok = await showConfirm(
      `A draft from ${timeStr} was found. Would you like to restore it?`,
      {
        title: "Restore Call Sheet Draft?",
        icon: "📋",
        confirmText: "Restore",
      },
    );
    if (ok) {
      callSheet = draft.callSheet;
      if (draft.settings) {
        callSheetSettings = { ...callSheetSettings, ...draft.settings };
      }
      CALLSHEET_CATEGORIES.forEach((cat) => {
        if (!callSheet[cat.id]) callSheet[cat.id] = { left: [], right: [] };
      });
      renderCallSheet();
      saveCallSheet();
      saveCallSheetSettings();
      discardDraftData(STORAGE_KEYS.CALLSHEET_DRAFT);
      showToast("📋 Call sheet draft restored");
    } else {
      discardDraftData(STORAGE_KEYS.CALLSHEET_DRAFT);
    }
  } catch (err) {
    console.error("checkCallSheetDraft error:", err);
    showToast("❌ Error restoring call sheet draft.", {
      duration: 3000,
      type: "error",
    });
  }
}

// ============ Duplicate Detection ============

/**
 * Build a unique key for a play (for duplicate detection)
 */
function csPlayKey(play) {
  return typeof getPlayCompareKey === "function"
    ? getPlayCompareKey(play, "core")
    : getPlayIdentityKey(play, "core", { normalizeCase: true, trim: false });
}

function callSheetVariantKey(play) {
  const source = workflowLocationKey(play);
  return source ? JSON.stringify([source, _gpAssignmentVariantId(play)]) : "";
}

function callSheetPlacementKey(play) {
  const source = callSheetVariantKey(play);
  return source ? JSON.stringify([source, callSheetShiftKey(play)]) : "";
}

function getCallSheetUsedPlayKeys(keyFor = workflowLocationKey) {
  const used = new Set();
  if (!callSheet || typeof callSheet !== "object") return used;

  Object.values(callSheet).forEach((bucket) => {
    if (!bucket) return;
    ["left", "right"].forEach((side) => {
      const list = Array.isArray(bucket[side]) ? bucket[side] : [];
      list.forEach((play) => {
        const key = keyFor(play);
        if (key) used.add(key);
      });
    });
  });

  return used;
}

/**
 * Re-hydrate every `{...play}` snapshot stored on the call sheet from the
 * master `plays[]` array. Mirrors `refreshGamePlanFromPlaybook()` in
 * gameplan.js — when staff edits a play in the editor or dashboard, the
 * already-placed call sheet entries are stale until re-populated. A linked
 * snapshot requires a valid source. Only unlinked legacy calls can match
 * by unique content. Returns the number of entries refreshed.
 */
function refreshCallSheetFromPlaybook() {
  if (!Array.isArray(plays) || plays.length === 0) return 0;
  if (!callSheet || typeof callSheet !== "object") return 0;
  if (_csHasPendingAuthoredWrites()) return 0;
  const changes = [];
  Object.keys(callSheet).forEach((catId) => {
    const data = callSheet[catId];
    if (!data) return;
    ["left", "right"].forEach((side) => {
      const arr = data[side];
      if (!Array.isArray(arr)) return;
      arr.forEach((snap, i) => {
        if (!snap || snap._blank || snap._divider) return;
        const fresh = resolveWorkflowPlay(snap);
        if (fresh) {
          const variant = String(snap.personnelVariantId || "base").trim();
          if (variant && variant !== "base" && !getPlayPersonnelVariant(fresh, variant)) return;
          const newPlay = copyPlayForCallSheet(fresh, getCallSheetLocalOverrides(snap));
          // History compares serialized rows. Append provenance after source
          // identity just as on initial placement, so key order alone cannot
          // create an Undo step when reopening the sheet.
          if (snap.cellPlacement) newPlay.cellPlacement = snap.cellPlacement;
          if (JSON.stringify(snap) === JSON.stringify(newPlay)) return;
          changes.push({ array: arr, index: i, oldPlay: snap, newPlay });
        }
      });
    });
  });
  if (changes.length > 0) {
    _csReconcileIndexCardRefresh(changes);
    changes.forEach(({ array, index, newPlay }) => { array[index] = newPlay; });
    saveCallSheet({ localOnly: true });
  }
  return changes.length;
}

function getCallSheetLocalOverrides(snapshot) {
  const fields = [
    "wristbandNumber", "wristbandLinkId", "highlighted", "highlightColor",
    "borderColor", "cellBg", "cellTextColor", "cellBold", "cellItalic",
    "cellUnderline", "cellStrikethrough", "cellFontSize", "cellNote",
    "cellPreShift", "cellFormationTags", "cellBackTags", "personnelVariantId",
    "personnelDisplayVariantIds",
    ...CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS,
  ];
  return fields.reduce((overrides, field) => {
    if (Object.prototype.hasOwnProperty.call(snapshot || {}, field)) {
      overrides[field] = snapshot[field];
    }
    return overrides;
  }, {});
}

// Count exact calls on this sheet, while retaining content matching for
// legacy rows without a unique Playbook reference.
function callSheetCountKey(play) {
  return callSheetPlacementKey(play) ||
    JSON.stringify(["legacy", csPlayKey(play), _gpAssignmentVariantId(play), callSheetShiftKey(play)]);
}

/**
 * Build a map of play keys → count of categories they appear in
 */
function buildDuplicateMap() {
  const playCategories = {}; // key → Set of category IDs
  CALLSHEET_CATEGORIES.forEach((cat) => {
    const data = callSheet[cat.id];
    if (!data) return;
    [...(data.left || []), ...(data.right || [])].forEach((play) => {
      if (!play || play._blank || play._divider) return;
      const key = callSheetCountKey(play);
      if (!playCategories[key]) playCategories[key] = new Set();
      playCategories[key].add(cat.id);
    });
  });
  const dupeMap = {};
  Object.entries(playCategories).forEach(([key, cats]) => {
    dupeMap[key] = cats.size;
  });
  return dupeMap;
}

// ============ Hash Swap ============

function swapPlayHash(categoryId, fromHash, index) {
  const toHash = fromHash === "left" ? "right" : "left";
  const play = callSheet[categoryId][fromHash].splice(index, 1)[0];
  callSheet[categoryId][toHash].push(play);
  renderCallSheet();
  saveCallSheet();
}

// ============ Collapse / Expand ============

function toggleCategoryCollapse(categoryId) {
  const focusedToggle = document.activeElement?.dataset.action === "toggleCategoryCollapse"
    && document.activeElement.dataset.arg === categoryId;
  if (csCollapsed.has(categoryId)) {
    csCollapsed.delete(categoryId);
  } else {
    csCollapsed.add(categoryId);
  }
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, [...csCollapsed]);
  renderCallSheet();
  if (focusedToggle) {
    const toggle = [...document.querySelectorAll('[data-action="toggleCategoryCollapse"]')]
      .find((element) => element.dataset.arg === categoryId);
    toggle?.focus({ preventScroll: true });
  }
}

function expandAllCategories() {
  csCollapsed.clear();
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, []);
  renderCallSheet();
}

function collapseAllCategories() {
  const page = callSheetSettings.currentPage;
  const cats = getCallSheetCategoriesForPage(page);
  cats.forEach((c) => csCollapsed.add(c.id));
  _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_COLLAPSED, [...csCollapsed]);
  renderCallSheet();
}

function _csCategoryEditIsCurrent(categoryId, category, state, generation) {
  if (generation === _csAuthGeneration && callSheet[categoryId] === category &&
      JSON.stringify(category) === state && CALLSHEET_CATEGORIES.some((item) => item.id === categoryId)) return true;
  showToast("The category changed. Reopen its display options.", { type: "warning" });
  return false;
}

async function applyCategoryDisplayPreset(categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((item) => item.id === categoryId);
  if (!cat) return;
  const category = callSheet[categoryId];
  const state = JSON.stringify(category);
  const generation = _csAuthGeneration;

  const scope = await showListPicker(
    `Choose where to apply a display preset for ${getCategoryDisplayName(cat)}.`,
    [
      {
        label: "Left Hash",
        sublabel: "Apply to every play on the left side of this category.",
        value: "left",
      },
      {
        label: "Right Hash",
        sublabel: "Apply to every play on the right side of this category.",
        value: "right",
      },
      {
        label: "Both Hashes",
        sublabel: "Apply to every play in the full category.",
        value: "both",
      },
    ],
    { title: "Bulk Display Scope", icon: "🧩" },
  );
  if (!scope) return;
  if (!_csCategoryEditIsCurrent(categoryId, category, state, generation)) return;

  const targetPlays = getCallSheetScopePlays(categoryId, scope);
  if (!targetPlays.length) {
    showToast(`No plays in ${getCallSheetScopeLabel(scope)}`);
    return;
  }

  const presetId = await showListPicker(
    "Choose the display preset to apply.",
    CALLSHEET_CELL_DISPLAY_PRESETS.map((preset) => ({
      label: preset.label,
      sublabel: preset.sublabel,
      value: preset.id,
    })),
    { title: "Display Preset", icon: "🎛️" },
  );
  if (!presetId) return;
  if (!_csCategoryEditIsCurrent(categoryId, category, state, generation)) return;

  const preset = getCallSheetCellDisplayPreset(presetId);
  if (!preset) {
    showToast("That display preset is no longer available.", { type: "warning" });
    return;
  }
  let appliedCount = 0;
  targetPlays.forEach((play) => {
    if (applyCallSheetCellDisplayPreset(play, presetId)) appliedCount += 1;
  });

  if (!appliedCount) {
    showToast("No eligible plays for that preset", {
      duration: 2500,
      type: "warning",
    });
    return;
  }

  renderCallSheet();
  if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(
    `${preset.label} applied to ${appliedCount} play${appliedCount === 1 ? "" : "s"} on ${getCallSheetScopeLabel(scope)}`,
  );
}

async function clearCategoryDisplayOverrides(categoryId) {
  const cat = CALLSHEET_CATEGORIES.find((item) => item.id === categoryId);
  if (!cat) return;
  const category = callSheet[categoryId];
  const state = JSON.stringify(category);
  const generation = _csAuthGeneration;

  const scope = await showListPicker(
    `Choose where to clear cell display overrides for ${getCategoryDisplayName(cat)}.`,
    [
      {
        label: "Left Hash",
        sublabel: "Remove cell-level display overrides from the left side only.",
        value: "left",
      },
      {
        label: "Right Hash",
        sublabel: "Remove cell-level display overrides from the right side only.",
        value: "right",
      },
      {
        label: "Both Hashes",
        sublabel: "Remove cell-level display overrides across the full category.",
        value: "both",
      },
    ],
    { title: "Clear Display Overrides", icon: "🧹" },
  );
  if (!scope) return;
  if (!_csCategoryEditIsCurrent(categoryId, category, state, generation)) return;

  const targetPlays = getCallSheetScopePlays(categoryId, scope);
  let clearedCount = 0;
  targetPlays.forEach((play) => {
    if (hasCallSheetCellDisplayOverrides(play)) {
      clearCallSheetCellDisplayOverrides(play);
      clearedCount += 1;
    }
  });

  if (!clearedCount) {
    showToast(`No cell display overrides on ${getCallSheetScopeLabel(scope)}`);
    return;
  }

  renderCallSheet();
  if (saveCallSheet() && !hasUnsavedCallSheetWrites()) showToast(
    `Cleared display overrides on ${clearedCount} play${clearedCount === 1 ? "" : "s"} in ${getCallSheetScopeLabel(scope)}`,
  );
}

// ============ Quick Stats Panel ============

function toggleStatsPanel() {
  const panel = document.getElementById("csStatsPanel");
  if (!panel) return;
  const isHidden = panel.classList.contains("hidden");
  panel.classList.toggle("hidden");
  if (isHidden) updateStatsPanel();
}

function updateStatsPanel() {
  const panel = document.getElementById("csStatsPanel");
  if (!panel || panel.classList.contains("hidden")) return;

  // Collect all plays across all categories
  const allPlays = [];
  const seenKeys = new Set();
  CALLSHEET_CATEGORIES.forEach((cat) => {
    const data = callSheet[cat.id];
    if (!data) return;
    [...(data.left || []), ...(data.right || [])].forEach((play) => {
      if (!play || play._blank || play._divider) return;
      allPlays.push(getCallSheetEffectivePlay(play));
      seenKeys.add(callSheetCountKey(play));
    });
  });

  const total = allPlays.length;
  const uniqueCount = seenKeys.size;

  const types = Object.create(null);
  const personnel = Object.create(null);
  const tempos = Object.create(null);
  const balance = { run: 0, pass: 0, either: 0 };
  for (const play of allPlays) {
    const type = canonicalPlayType(play.type ?? play.playType) || "Unknown";
    const group = String(play.personnel || "").trim() || "Unknown";
    const tempo = String(play.tempo || "").trim() || "None";
    types[type] = (types[type] || 0) + 1;
    personnel[group] = (personnel[group] || 0) + 1;
    tempos[tempo] = (tempos[tempo] || 0) + 1;
    balance[classifyRunPass(type)]++;
  }
  const { run: runs, pass: passes, either: other } = balance;

  const buildBar = (items, colorFn) => {
    const sorted = Object.entries(items).sort((a, b) => b[1] - a[1]);
    return sorted
      .map(([name, count]) => {
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return `<div class="cs-stat-row"><span class="cs-stat-label">${escapeHtml(name)}</span><div class="cs-stat-bar-bg"><div class="cs-stat-bar" style="width: ${pct}%; background: ${colorFn(name)};"></div></div><span class="cs-stat-val">${count} (${pct}%)</span></div>`;
      })
      .join("");
  };

  const typeColor = (t) => {
    const c = {
      Run: CS_COLORS.green,
      "Run Option": CS_COLORS.green,
      Pass: CS_COLORS.blue,
      Movement: CS_COLORS.blue,
      RPO: CS_COLORS.orange,
      Screen: CS_COLORS.teal,
      "Play Action": CS_COLORS.purple,
      Quick: CS_COLORS.yellow,
    };
    return Object.hasOwn(c, t) ? c[t] : CS_COLORS.gray;
  };
  const persColor = (p) => getPersonnelBgColor(p);

  const runPct = total > 0 ? Math.round((runs / total) * 100) : 0;
  const passPct = total > 0 ? Math.round((passes / total) * 100) : 0;

  panel.innerHTML = `
    <div class="cs-stats-grid">
      <div class="cs-stat-card">
        <div class="cs-stat-number">${total}</div>
        <div class="cs-stat-title">Total Plays</div>
        <div class="cs-stat-sub">${uniqueCount} unique</div>
      </div>
      <div class="cs-stat-card">
        <div class="cs-stat-number cs-stat-split">
          <span style="color: ${CS_COLORS.green}">${runs}</span> / <span style="color: ${CS_COLORS.blue}">${passes}</span>${other > 0 ? ` / <span style="color: ${CS_COLORS.gray}">${other}</span>` : ""}
        </div>
        <div class="cs-stat-title">Run / Pass${other > 0 ? " / Other" : ""}</div>
        <div class="cs-stat-sub">${runPct}% / ${passPct}%${other ? ` / ${Math.round(other / total * 100)}%` : ""}</div>
      </div>
    </div>
    <div class="cs-stats-sections">
      <details open><summary>Play Type Breakdown</summary><div class="cs-stat-bars">${buildBar(types, typeColor)}</div></details>
      <details><summary>Personnel Breakdown</summary><div class="cs-stat-bars">${buildBar(personnel, persColor)}</div></details>
      <details><summary>Tempo Breakdown</summary><div class="cs-stat-bars">${buildBar(tempos, () => CS_COLORS.teal)}</div></details>
    </div>
  `;
}

// ============ Not On Sheet + Source Reconcile (#162-165) ============

function toggleNotOnSheet() {
  const panel = document.getElementById("csNotOnSheetPanel");
  if (!panel) return;
  const isHidden = panel.classList.contains("hidden");
  panel.classList.toggle("hidden");
  if (isHidden) updateNotOnSheetPanel();
}

function updateNotOnSheetPanel(tab) {
  const panel = document.getElementById("csNotOnSheetPanel");
  if (!panel) return;
  if (tab) panel.dataset.tab = tab;
  const activeTab = panel.dataset.tab || "playbook";

  const onSheet = getCallSheetUsedPlayKeys();

  // --- Tab counts ---
  // Playbook: playbook plays not on CS
  const pbMissing = plays.filter((p) => !onSheet.has(workflowLocationKey(p)));

  // GP: game plan plays not on CS (#163)
  const gpMissing = [];
  try {
    const board = _gpEnsureBoard();
    const seen = new Set();
    Object.entries(board.assignments || {}).forEach(([boxId, boxPlays]) => {
      if (boxId === GP_HOLDING_ID) return;
      (boxPlays || []).forEach((p) => {
        const k = workflowLocationKey(p) || p;
        if (!seen.has(k)) {
          seen.add(k);
          if (!onSheet.has(k)) gpMissing.push(p);
        }
      });
    });
  } catch (_) { /* benign: Game Plan module/board may not be loaded yet */ }

  // Wristband: wristband plays not on CS (#164)
  const wbMissing = [];
  if (typeof wristbandCards !== "undefined") {
    const placed = getCallSheetUsedPlayKeys(callSheetPlacementKey);
    const seen = new Set();
    for (const play of buildCallSheetWristbandPlays(getLiveWristbandTransferRecord())) {
      const key = callSheetPlacementKey(play);
      if (key && (seen.has(key) || placed.has(key))) continue;
      if (key) seen.add(key);
      wbMissing.push(play);
    }
  }

  // Stale: CS plays not in the playbook (#165)
  const stale = [];
  try {
    Object.entries(callSheet).forEach(([catId, cat]) => {
      [...(cat.left || []), ...(cat.right || [])].forEach((p) => {
        if (!p || p._blank || p._divider) return;
        if (!resolveWorkflowPlay(p)) stale.push({ play: p, catId });
      });
    });
  } catch (_) { /* benign: playbook may be empty/unloaded */ }

  // --- Tab bar ---
  const tabs = [
    { id: "playbook", label: "📚 Playbook", count: pbMissing.length },
    { id: "gp", label: "📋 GP", count: gpMissing.length },
    { id: "wristband", label: "📟 Wristband", count: wbMissing.length },
    { id: "stale", label: "⚠️ Stale", count: stale.length },
  ];

  let html = `<div class="cs-nos-header"><div class="cs-nos-tabs">`;
  tabs.forEach((t) => {
    const isCurrent = t.id === activeTab;
    const badge = t.count > 0 ? ` <span class="cs-nos-badge">${t.count}</span>` : "";
    html += `<button type="button" class="cs-nos-tab${isCurrent ? " active" : ""}" data-action="switchCsReconcileTab" data-arg="${t.id}" aria-pressed="${isCurrent}">${t.label}${badge}</button>`;
  });
  html += `</div><button type="button" class="btn btn-xs cs-nos-close" data-action="toggleNotOnSheet" aria-label="Close">✕</button></div>`;

  // --- Tab content ---
  if (activeTab === "playbook") {
    html += _renderCsNosPlays(pbMissing, "All playbook plays are on the call sheet!", "📚 Playbook Plays Not on Call Sheet");
  } else if (activeTab === "gp") {
    html += _renderCsNosPlays(gpMissing, "All Game Plan plays are on the call sheet!", "📋 GP Plays Not on Call Sheet");
  } else if (activeTab === "wristband") {
    html += _renderCsNosPlays(wbMissing, "All wristband plays are on the call sheet!", "📟 Wristband Plays Not on Call Sheet");
  } else if (activeTab === "stale") {
    if (stale.length === 0) {
      html += `<div class="cs-nos-empty">✅ No stale plays — all sheet plays exist in the playbook.</div>`;
    } else {
      html += `<div class="cs-nos-count">⚠️ ${stale.length} sheet entries have no unique Playbook match:</div>`;
      stale.forEach(({ play: p, catId }) => {
        const cat = [...CALLSHEET_FRONT, ...CALLSHEET_BACK].find((c) => c.id === catId);
        const catName = cat ? getCategoryDisplayName(cat) : catId;
        html += `<div class="cs-nos-play cs-nos-stale">
          <span class="cs-nos-stale-cat">${escapeHtml(catName)}</span>
          ${p.cellPreShift ? escapeHtml(preShiftPrefix(p.cellPreShift)) + " " : ""}${escapeHtml(p.formation || "")} ${escapeHtml(p.play || "")}
        </div>`;
      });
    }
  }

  panel.innerHTML = html;
}

function switchCsReconcileTab(tab) {
  updateNotOnSheetPanel(tab);
  document.querySelector('#csNotOnSheetPanel button[aria-pressed="true"]')?.focus({ preventScroll: true });
}

function _renderCsNosPlays(missing, emptyMsg, heading) {
  if (missing.length === 0) {
    return `<div class="cs-nos-empty">✅ ${emptyMsg}</div>`;
  }
  const groups = {};
  missing.forEach((p) => {
    const t = p.type || "Unknown";
    if (!groups[t]) groups[t] = [];
    groups[t].push(p);
  });
  let html = `<div class="cs-nos-count">${heading}: ${missing.length} plays</div>`;
  Object.entries(groups)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([type, typePlays]) => {
      html += `<details><summary>${escapeHtml(type)} (${typePlays.length})</summary><div class="cs-nos-list">`;
      typePlays.forEach((p) => {
        const marker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(p.personnel) : "";
        const code = getPersonnelCode(p.personnel);
        const bg = getPersonnelBgColor(p.personnel);
        const tc = getPersonnelTextColor(p.personnel);
        html += `<div class="cs-nos-play">
          ${marker
            ? `<span class="personnel-code cs-personnel-marker" title="${escapeHtml(p.personnel || "")}">${marker}</span>`
            : `<span class="personnel-code" style="background: ${bg}; color: ${tc};">${escapeHtml(code)}</span>`}
          ${p.cellPreShift ? escapeHtml(preShiftPrefix(p.cellPreShift)) + " " : ""}${escapeHtml(p.formation || "")} ${escapeHtml(p.play || "")}
        </div>`;
      });
      html += `</div></details>`;
    });
  return html;
}

// ============ Source Status Bar (#159-161) ============

function getCallSheetLoadedWristbandSummary() {
  const name = String(callSheetSettings?.loadedWristbandName || "").trim();
  const plays = Array.isArray(callSheetSettings?.loadedWristbandPlays)
    ? callSheetSettings.loadedWristbandPlays
    : [];
  return { name, count: plays.length, loaded: Boolean(name && plays.length),
    linked: Boolean(name || callSheetSettings?.loadedWristbandId) };
}

function updateCSSourceBar() {
  const bar = document.getElementById("csSourceBar");
  if (!bar) return;

  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const onSheet = getCallSheetUsedPlayKeys(callSheetPlacementKey);
  bar.classList.remove("hidden");

  // GP: count unique plays across all GP boxes for this opponent
  let gpOnCS = 0, gpTotal = 0, gpBoardName = "";
  try {
    const board = _gpEnsureBoard();
    gpBoardName = String(board?.sheetTitle || "").trim();
    const placed = Object.values(callSheet || {})
      .flatMap((bucket) => [bucket?.left, bucket?.right].filter(Array.isArray).flat())
      .filter((play) => play && !play._blank && !play._divider);
    // Stable identities match directly. Legacy rows keep the transfer's call comparison.
    const createIndex = (initialCalls = []) => {
      const calls = [];
      const legacy = [];
      const identities = new Set();
      const add = (play) => {
        calls.push(play);
        const key = callSheetTransferKey(play);
        if (key) identities.add(key);
        else legacy.push(play);
      };
      initialCalls.forEach(add);
      return {
        add,
        has(play) {
          const key = callSheetTransferKey(play);
          if (key && identities.has(key)) return true;
          return (key ? legacy : calls).some((other) => callSheetTransferCallsMatch(other, play));
        },
      };
    };
    const placedIndex = createIndex(placed);
    const draftedIndex = createIndex();
    Object.entries(board.assignments || {}).forEach(([boxId, boxPlays]) => {
      if (boxId === GP_HOLDING_ID) return;
      (boxPlays || []).forEach((play) => {
        if (!play || draftedIndex.has(play)) return;
        draftedIndex.add(play);
        gpTotal++;
        if (placedIndex.has(play)) gpOnCS++;
      });
    });
  } catch (_) { /* benign: Game Plan board unavailable */ }

  // Script: count script plays on CS
  let scriptOnCS = 0, scriptTotal = 0;
  try {
    if (typeof script !== "undefined") {
      const rows = script.filter((s) => !s.isSeparator);
      scriptTotal = rows.length;
      scriptOnCS = rows.filter((p) => onSheet.has(callSheetPlacementKey(_scriptCallSheetHandoffPlay(p)))).length;
    }
  } catch (_) { /* benign: script module may not be loaded */ }

  // Wristband state is saved Call Sheet data, never text scraped from the UI.
  const wristband = getCallSheetLoadedWristbandSummary();
  const wristbandControl = '[data-action="clearLoadedWristband"], [data-action="openLoadWristbandModal"]';
  const focusedWristbandControl = bar.contains(document.activeElement) && document.activeElement.matches(wristbandControl);
  const autoCategory = getCallSheetWristbandAutoCategory();
  const unlinkTitle = autoCategory ? `Unlink Wristband and clear ${getCategoryDisplayName(autoCategory)}` : "Unlink Wristband";

  const gpIcon = gpTotal === 0 ? "—" : gpOnCS === gpTotal ? "✅" : "⚠️";
  const scrIcon = scriptTotal === 0 ? "—" : scriptOnCS === scriptTotal ? "✅" : "⚠️";
  const opponent = String(gw?.opponentName || "").trim();
  const context = opponent
    ? `📅 ${escapeHtml(opponent)}${gw.week ? ` · Wk ${escapeHtml(String(gw.week))}` : ""}`
    : "📅 No active opponent";

  bar.innerHTML = `
    <span class="csb-kicker">Sources</span>
    <span class="csb-opponent${opponent ? "" : " csb-opponent--empty"}">${context}</span>
    <button class="csb-item csb-source-card csb-source-card--action" data-action="openGameplanDrawer"
      title="Open current Game Plan plays and drag them onto this Call Sheet">
      <span aria-hidden="true">${gpIcon}</span><span><strong>Game Plan</strong><small>${gpBoardName ? `${escapeHtml(gpBoardName)} · ` : ""}${gpTotal ? `${gpOnCS} placed · ${Math.max(0, gpTotal - gpOnCS)} ready` : "No plays on active board"}</small></span>
    </button>
    <span class="csb-item csb-source-card" title="Script plays currently on this call sheet">
      <span aria-hidden="true">${scrIcon}</span><span><strong>Practice Script</strong><small>${scriptTotal ? `${scriptOnCS} placed · ${Math.max(0, scriptTotal - scriptOnCS)} ready` : "No active script"}</small></span>
    </span>
    ${wristband.linked
      ? `<span class="csb-item csb-source-card csb-wb" title="Loaded wristband"><span aria-hidden="true">📟</span><span class="csb-wb-copy"><strong>Wristband</strong><small>${escapeHtml(wristband.name || "Linked card")} · ${wristband.count} play${wristband.count === 1 ? "" : "s"}</small></span><button type="button" class="cs-loaded-wb-clear" data-action="clearLoadedWristband" aria-label="Clear loaded wristband" title="${escapeAttr(unlinkTitle)}">${communicationIcon("x")}</button></span>`
      : '<button class="csb-item csb-wb csb-wb--missing" data-action="openLoadWristbandModal" title="Link numbers or add plays from a saved wristband">📟 Load wristband</button>'}
    <button class="btn btn-xs csb-finalize-btn" data-action="finalizeWeek" title="Validate and save game-day snapshot">🏁 Finalize</button>
  `;
  if (focusedWristbandControl) focusLayerElement(bar.querySelector(wristbandControl));
}

function toggleCallSheetPhoneSetup() {
  const button = document.getElementById("csPhoneSetup");
  button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));
}

// ============ Finalize Week (#171-175) ============

async function finalizeWeek() {
  const gw = typeof getGameWeek === "function" ? getGameWeek() : null;
  const issues = [];
  const checks = [];

  // #172: Critical situation buckets must have plays
  const CRITICAL_CATS = [
    { id: "3rd-long", label: "3rd & Long" },
    { id: "3rd-medium", label: "3rd & Medium" },
    { id: "3rd-short-1-3", label: "3rd & Short" },
    { id: "rz-20", label: "Red Zone (20)" },
    { id: "short-yardage", label: "Short Yardage" },
    { id: "goal-line", label: "Goal Line" },
    { id: "backed-up", label: "Backed Up" },
    { id: "2-minute", label: "2-Minute" },
  ];
  for (const { id, label } of CRITICAL_CATS) {
    const cat = callSheet[id];
    const count = cat ? (cat.left || []).length + (cat.right || []).length : 0;
    if (count === 0) {
      issues.push(`<li>⚠️ <strong>${escapeHtml(label)}</strong> — no plays assigned</li>`);
    } else {
      checks.push(`<li>✅ ${escapeHtml(label)}: ${count} play${count !== 1 ? "s" : ""}</li>`);
    }
  }

  // #173: Wristband should be loaded
  const wristband = getCallSheetLoadedWristbandSummary();
  if (!wristband.loaded) {
    issues.push("<li>⚠️ No wristband loaded for this sheet</li>");
  } else {
    checks.push(`<li>✅ Wristband: ${escapeHtml(wristband.name)} (${wristband.count} plays)</li>`);
  }

  // #174: No stale plays (plays in CS but deleted from playbook)
  let stalePlays = 0;
  Object.values(callSheet).forEach((cat) => {
    [...(cat.left || []), ...(cat.right || [])].forEach((p) => {
      if (p && !p._blank && !p._divider && !resolveWorkflowPlay(p)) stalePlays++;
    });
  });
  if (stalePlays > 0) {
    issues.push(`<li>⚠️ ${stalePlays} sheet ${stalePlays === 1 ? "entry has" : "entries have"} no unique Playbook match</li>`);
  } else {
    checks.push("<li>✅ No stale/removed plays on the sheet</li>");
  }

  const hasIssues = issues.length > 0;
  const issueBlock = hasIssues
    ? `<div class="cs-finalize-issues"><strong>Issues to review:</strong><ul>${issues.join("")}</ul></div>`
    : "";
  const checkBlock = checks.length
    ? `<div class="cs-finalize-checks"><ul>${checks.join("")}</ul></div>`
    : "";
  const prompt = hasIssues
    ? "<p>Save a game-day snapshot anyway?</p>"
    : "<p>Everything looks good — save game-day snapshot?</p>";

  const confirmed = await showConfirm(issueBlock + checkBlock + prompt, {
    title: "🏁 Finalize Week" + (gw && gw.opponentName ? ` — vs ${escapeHtml(gw.opponentName)}` : ""),
    confirmText: "📸 Save Snapshot",
    cancelText: "Cancel",
  });
  if (!confirmed) return;

  // #175: Save locked game-day snapshot
  const opponent = gw && gw.opponentName ? gw.opponentName : "Unknown";
  const week = gw && gw.week ? ` Wk ${gw.week}` : "";
  const dateStr = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const snapName = `🏁 vs ${opponent}${week} — ${dateStr}`;

  const snaps = storageManager.get(STORAGE_KEYS.CALLSHEET_SNAPSHOTS, []);
  snaps.push({
    id: `snap_${Date.now()}`,
    name: snapName,
    data: safeDeepClone(callSheet),
    settings: safeDeepClone(callSheetSettings),
    savedAt: new Date().toISOString(),
    opponent,
    week: gw && gw.week ? gw.week : "",
    issueCount: issues.length,
  });
  // Keep last 10 snapshots
  while (snaps.length > 10) snaps.shift();
  if (!storageManager.set(STORAGE_KEYS.CALLSHEET_SNAPSHOTS, snaps)) {
    showToast("Could not save the game-day snapshot.", { type: "error", duration: 6000 });
    return;
  }

  showToast(`📸 Snapshot saved: ${snapName}`, { duration: 4000, type: "success" });
  updateCSSourceBar();
}
