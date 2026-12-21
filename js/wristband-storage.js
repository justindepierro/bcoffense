// A named Wristband Library record is safe to update directly. Keep this
// short so coaching edits feel immediate without using the legacy draft delay.
const WRISTBAND_ACTIVE_SAVE_AUTOSAVE_DEBOUNCE_MS = 800;
const WRISTBAND_ACTIVE_SAVE_AUTOSAVE_MAX_HOLD_MS = 3500;

function applyWristbandDisplaySettings(displaySettings) {
  if (!displaySettings) return;

  const setCheckbox = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.checked = !!value;
  };

  setCheckbox("wbShowEmoji", displaySettings.showEmoji);
  setCheckbox("wbUseSquares", displaySettings.useSquares);
  setCheckbox("wbUnderEmoji", displaySettings.underEmoji);
  setCheckbox("wbBoldShifts", displaySettings.boldShifts);
  setCheckbox("wbRedShifts", displaySettings.redShifts);
  setCheckbox("wbItalicMotions", displaySettings.italicMotions);
  setCheckbox("wbRedMotions", displaySettings.redMotions);
  setCheckbox("wbRemoveVowels", displaySettings.noVowels || displaySettings.removeVowels);
  setCheckbox("wbNoVowelsFormation", displaySettings.componentNoVowels?.includes("formation"));
  setCheckbox("wbNoVowelsFormTags", displaySettings.componentNoVowels?.includes("form-tag-1"));
  setCheckbox("wbNoVowelsShift", displaySettings.componentNoVowels?.includes("shift"));
  setCheckbox("wbNoVowelsMotion", displaySettings.componentNoVowels?.includes("motion"));
  setCheckbox("wbNoVowelsProtection", displaySettings.componentNoVowels?.includes("protection"));
  setCheckbox("wbNoVowelsPlayTags", displaySettings.componentNoVowels?.includes("play-tag-1"));
  setCheckbox("wbForceUppercase", displaySettings.forceUppercase);
  setCheckbox("wbJoinLeadingNumber", displaySettings.joinLeadingNumber);
  setCheckbox("wbShowLineCall", displaySettings.showLineCall);
  setCheckbox("wbLineCallOnly", displaySettings.lineCallOnly);
  setCheckbox("wbBlankPlayerRules", displaySettings.blankPlayerRules);
  setCheckbox("wbCadenceReminder", displaySettings.cadenceReminder);
  setCheckbox("wbHighlightHuddle", displaySettings.highlightHuddle);
  setCheckbox("wbHighlightCandy", displaySettings.highlightCandy);
  if (typeof syncWristbandLineCallOnlyControls === "function") {
    syncWristbandLineCallOnlyControls("classic");
  }
  if (typeof syncWristbandBlankPlayerRulesControls === "function") {
    syncWristbandBlankPlayerRulesControls("classic");
  }
  if (typeof syncWbDisplayPresetSelection === "function") {
    syncWbDisplayPresetSelection();
  }
}

function syncWristbandHeaderColorPicker() {
  const color = String(wristbandHeaderColor).toLowerCase();
  document.querySelectorAll('[data-action="setHeaderColor"]').forEach((button) => {
    const isMatch = button.dataset.arg.toLowerCase() === color;
    button.classList.toggle("active", isMatch);
    button.setAttribute("aria-pressed", String(isMatch));
  });
  const scheme = document.getElementById("wbColorSchemeSelect");
  if (!scheme) return;
  const preset = getActiveColorPreset();
  scheme.value = (preset?.primary.toLowerCase() === color
    ? preset.id
    : TEAM_COLOR_PRESETS.find((choice) => choice.primary.toLowerCase() === color)?.id) || "";
}

function hydrateWristbandState(source, opts = {}) {
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("hydrate start", {
      action: "hydrateWristbandState",
      sourceType: source?.wristbandType || "",
      sourceCardCount: Array.isArray(source?.cards) ? source.cards.length : 0,
      hasLegacyData: Array.isArray(source?.data),
      markDirty: !!opts.markDirty,
      discardDraft: !!opts.discardDraft,
    });
  }
  if (source?.wristbandType === "player" || source?.wristbandType === "classic") {
    wristbandType = source.wristbandType;
    wbPlayerCardMode = wristbandType === "player";
    wbClassicColumns = getWristbandRecordClassicColumns(source);
    wbNumberStyle = normalizeWristbandNumberStyle(source.numberStyle);
    wbFontAdjust = normalizeWristbandFontAdjust(source.fontAdjust);
  }
  wristbandHeaderColor = source?.headerColor || "transparent";

  if (Array.isArray(source?.cards) && source.cards.length > 0) {
    wristbandCards = safeDeepClone(source.cards);
  } else if (Array.isArray(source?.data)) {
    wristbandCards = [{ name: "Card 1", data: safeDeepClone(source.data) }];
  } else {
    wristbandCards = [{ name: "Card 1", data: createEmptyWristbandCardData() }];
  }
  // A saved 40-slot card opened as a 3-column wristband needs its extra slots.
  wristbandCards.forEach((card) => {
    if (card && typeof card === "object") card.data = padWristbandCardData(card.data);
  });

  // Saved, imported, and draft records all cross this boundary. Normalize
  // here so legacy or malformed records cannot bypass the live editor's
  // validation, duplicate component output, or attach to a missing cell.
  cellCustomizations = normalizeWristbandCellCustomizations(
    source?.cellStyles,
    wristbandCards,
  );
  wbFavorites = normalizeWbLibraryReferences(
    opts.preserveFavorites
      ? storageManager.get(STORAGE_KEYS.WRISTBAND_FAVORITES, [])
      : source?.favorites ||
      storageManager.get(STORAGE_KEYS.WRISTBAND_FAVORITES, []),
  );
  storageManager.set(STORAGE_KEYS.WRISTBAND_FAVORITES, wbFavorites);
  currentCardIndex = Number.isInteger(source?.currentCardIndex)
    ? Math.max(0, Math.min(source.currentCardIndex, wristbandCards.length - 1))
    : 0;
  activeWristbandSaveId = opts.asNew ? null : source?.activeSaveId ?? source?.id ?? null;
  activeWristbandTitle = (!opts.asNew && (source?.activeTitle || source?.title)) || "Untitled Wristband";
  activeWristbandSavedAt = (!opts.asNew && (source?.activeSavedAt || source?.savedAt)) || "";

  applyWristbandDisplaySettings(source?.displaySettings);
  syncWristbandHeaderColorPicker();
  refreshWristbandEditorView({ updateCardColorPicker: true });

  if (opts.markDirty) {
    markWristbandDirty();
  } else {
    markWristbandClean();
  }

  if (opts.discardDraft) {
    discardDraftData(STORAGE_KEYS.WRISTBAND_DRAFT);
  }
  if (typeof traceWristbandAction === "function") {
    traceWristbandAction("hydrate complete", {
      action: "hydrateWristbandState",
      sourceType: source?.wristbandType || "",
    });
  }
}

function buildWristbandSaveRecord(title, opts = {}) {
  const clone = opts.clone || safeDeepClone;
  return {
    id: opts.id ?? Date.now(),
    title,
    wristbandType: wristbandType || "classic",
    wristbandColumns: normalizeWristbandColumns(wbClassicColumns),
    numberStyle: normalizeWristbandNumberStyle(wbNumberStyle),
    fontAdjust: normalizeWristbandFontAdjust(wbFontAdjust),
    headerColor: wristbandHeaderColor,
    cards: clone(wristbandCards),
    cellStyles: clone(cellCustomizations),
    favorites: clone(wbFavorites),
    displaySettings: getWristbandDisplayOptions(),
    currentCardIndex,
    savedAt: opts.savedAt || new Date().toISOString(),
  };
}

function updateWristbandSaveChrome() {
  const title = document.getElementById("wbActiveSaveTitle");
  const meta = document.getElementById("wbActiveSaveMeta");
  if (title) title.textContent = activeWristbandTitle || "Untitled Wristband";
  if (!meta) return;

  if (wristbandDirty) {
    meta.textContent = activeWristbandSaveId
      ? "Unsaved changes"
      : "Not saved yet";
    meta.classList.add("wb-save-dirty");
    return;
  }

  meta.classList.remove("wb-save-dirty");
  if (!activeWristbandSaveId) {
    meta.textContent = "Not saved yet";
    return;
  }
  const savedDate = activeWristbandSavedAt
    ? new Date(activeWristbandSavedAt)
    : null;
  meta.textContent =
    savedDate && !Number.isNaN(savedDate.getTime())
      ? `Saved ${savedDate.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}`
      : "Saved";
}

function finalizeWristbandSave(record) {
  if (record) {
    activeWristbandSaveId = record.id;
    activeWristbandTitle = record.title || "Untitled Wristband";
    activeWristbandSavedAt = record.savedAt || new Date().toISOString();
  }
  refreshWristbandSavedReferences();
  // Call sheets and game plans hold wristband numbers; tell them this record
  // changed (numbering style, card order, plays) so they can refresh.
  if (record) document.dispatchEvent(new CustomEvent("wristband-record-saved", { detail: { id: record.id } }));
  if (typeof completeArtifactSaveLifecycle === "function") completeArtifactSaveLifecycle("wristband", { discardDraftKey: STORAGE_KEYS.WRISTBAND_DRAFT });
  else {
    markWristbandClean();
    discardDraftData(STORAGE_KEYS.WRISTBAND_DRAFT);
    if (typeof recordArtifactModified === "function") recordArtifactModified("wristband");
  }
  updateWristbandSaveChrome();
}

function getActiveSavedWristbandForAutosave() {
  const activeId = activeWristbandSaveId;
  if (activeId === null || activeId === undefined || activeId === "") return null;

  const stored = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  // A malformed local value is not a safe save destination. Treat it like a
  // missing record so an autosave callback can never throw or recreate data.
  const saved = Array.isArray(stored) ? stored : [];
  const active = saved.find((record) => String(record?.id) === String(activeId));
  if (!active) {
    // A saved wristband can be deliberately deleted while it remains open.
    // Drop the stale destination instead of recreating it through autosave.
    resetActiveWristbandIdentity();
    if (typeof wristbandDirty !== "undefined" && wristbandDirty && typeof updateSaveStatus === "function") {
      updateSaveStatus("unsaved", "wristband");
    }
    return null;
  }
  if (!String(active.title || "").trim()) return null;
  return { saved, active };
}

function autosaveActiveSavedWristband(opts = {}) {
  const expectedId = opts.expectedId ?? null;
  // A debounce from a previously open wristband must never write whatever
  // record happens to be active after a quick Library switch.
  if (expectedId !== null && String(activeWristbandSaveId) !== String(expectedId)) {
    return null;
  }
  const destination = getActiveSavedWristbandForAutosave();
  if (!destination) return false;

  const { saved, active } = destination;
  // This updates only the already-open record.  It intentionally does not
  // call Save As, prompt for a name, or append a new library entry.
  Object.assign(
    active,
    buildWristbandSaveRecord(active.title, { id: active.id }),
  );
  if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, saved)) return false;
  finalizeWristbandSave(active);
  return true;
}

// A named Wristband can be switched directly from the Library while its short
// autosave is pending. Save that current record before hydrating the next one;
// a failed local write leaves the old workspace visible instead of dropping
// the coach's edit on the floor.
function flushPendingWristbandAutosaveBeforeWorkspaceChange() {
  const scheduledId = wristbandAutosaveTargetId;
  const hadPendingTimer = Boolean(wristbandAutosaveTimer);
  if (typeof cancelActiveWristbandAutosave === "function") {
    cancelActiveWristbandAutosave();
  } else {
    if (wristbandAutosaveTimer) clearTimeout(wristbandAutosaveTimer);
    wristbandAutosaveTimer = null;
    wristbandAutosaveTargetId = null;
  }
  if (!hadPendingTimer && !wristbandDirty) return true;
  if (_storageArtifactHeldForReview("wristband")) return false;

  let result;
  try {
    const destination = getActiveSavedWristbandForAutosave();
    if (!destination) return true;
    result = autosaveActiveSavedWristband({
      expectedId: scheduledId || destination.active.id,
    });
  } catch (error) {
    _storageHandleBlockedAutosave(error, "wristband");
    return false;
  }
  if (result === true) return true;
  if (typeof updateSaveStatus === "function") updateSaveStatus("unsaved", "wristband");
  return false;
}

function scheduleActiveWristbandAutosave(existingTimer = null) {
  // Keep old per-tab recovery data quarantined; current work saves to its
  // named library destination rather than creating another browser draft.
  let timer = existingTimer;
  if (_storageArtifactHeldForReview("wristband")) {
    if (timer) clearTimeout(timer);
    wristbandAutosaveTargetId = null;
    wristbandAutosaveQueuedAt = 0;
    return null;
  }
  if (typeof discardDraftData === "function") {
    try {
      timer = discardDraftData(STORAGE_KEYS.WRISTBAND_DRAFT, timer);
    } catch (error) {
      if (timer) clearTimeout(timer);
      wristbandAutosaveTargetId = null;
      wristbandAutosaveQueuedAt = 0;
      _storageHandleBlockedAutosave(error, "wristband");
      return null;
    }
  }
  wristbandAutosaveTargetId = null;
  let destination;
  try {
    destination = getActiveSavedWristbandForAutosave();
  } catch (error) {
    if (timer) clearTimeout(timer);
    wristbandAutosaveQueuedAt = 0;
    _storageHandleBlockedAutosave(error, "wristband");
    return null;
  }
  if (!destination) {
    wristbandAutosaveQueuedAt = 0;
    return timer;
  }
  const scheduledId = String(destination.active.id);
  wristbandAutosaveTargetId = scheduledId;
  const now = Date.now();
  if (!wristbandAutosaveQueuedAt) wristbandAutosaveQueuedAt = now;
  const elapsed = Math.max(0, now - wristbandAutosaveQueuedAt);
  const delay = Math.max(
    0,
    Math.min(WRISTBAND_ACTIVE_SAVE_AUTOSAVE_DEBOUNCE_MS, WRISTBAND_ACTIVE_SAVE_AUTOSAVE_MAX_HOLD_MS - elapsed),
  );

  return queueAutosave(
    timer,
    () => {
      wristbandAutosaveTimer = null;
      const targetId = wristbandAutosaveTargetId;
      wristbandAutosaveTargetId = null;
      wristbandAutosaveQueuedAt = 0;
      if (_storageArtifactHeldForReview("wristband")) return;
      let result;
      try {
        result = autosaveActiveSavedWristband({ expectedId: targetId });
      } catch (error) {
        _storageHandleBlockedAutosave(error, "wristband");
        return;
      }
      if (result === false && typeof updateSaveStatus === "function") {
        updateSaveStatus("unsaved", "wristband");
      }
    },
    {
      delay,
      onQueue: () => {
        if (typeof updateSaveStatus === "function") updateSaveStatus("saving", "wristband");
      },
    },
  );
}

function hasUnsavedWristbandWithoutAutosaveDestination() {
  return Boolean(wristbandDirty && !getActiveSavedWristbandForAutosave());
}

// An unnamed (or otherwise destination-less) editor has no safe automatic
// destination. Loading a Library record must therefore ask before replacing
// it; this deliberately does not create a surprise record or revive the
// retired recovery-draft path.
async function confirmUnnamedWristbandBeforeLibraryLoad() {
  if (!hasUnsavedWristbandWithoutAutosaveDestination()) return true;
  const choice = await showChoice(
    "<p>This wristband has unsaved local work with no available Wristband Library save destination.</p><p><strong>Keep locally</strong> leaves it open so you can save it when ready. <strong>Discard &amp; Load</strong> replaces it with the selected wristband.</p>",
    {
      title: "Unsaved Wristband",
      icon: "⚠️",
      choices: [
        { label: "Keep locally", value: "keep" },
        { label: "Discard & Load", value: "discard" },
        { label: "Cancel", value: "cancel" },
      ],
    },
  );
  if (choice === "discard") return true;
  if (choice === "keep") {
    showToast("Your unsaved wristband is still open. Save it when you're ready.", { type: "info" });
  }
  return false;
}

async function confirmWristbandHandoffPersistence(summary) {
  const choice = await showChoice(
    `<p>${escapeHtml(summary)}</p><p>Send the open cards to the Call Sheet from the Wristband tab. Save this wristband to the Library to load it again later.</p>`,
    {
      title: "Save Wristband?",
      icon: "💾",
      option1: "Save to Wristband Library",
      option2: "Keep Editing",
    },
  );
  if (choice === "option1") return saveWristband();
  if (choice === "option2") {
    showToast("The wristband is open with unsaved changes. Use Save to add it to the Wristband Library.", {
      type: "info",
      duration: 4500,
    });
  }
  return false;
}

async function confirmEmptyWristbandSave() {
  const cellsPerCard = getActiveWristbandCellCount();
  const totalPlays = wristbandCards.reduce(
    (sum, card) =>
      sum +
      card.data.slice(0, cellsPerCard).filter((play) => play !== null).length,
    0,
  );
  if (totalPlays > 0) return true;
  return showConfirm("All cards are empty. Save anyway?", {
    title: "Empty Wristband",
    icon: "⚠️",
    confirmText: "Save Empty",
  });
}

async function saveWristband({ returnFocus } = {}) {
  if (_storageArtifactHeldForReview("wristband", true)) return false;
  try {
    if (returnFocus) focusLayerElement(returnFocus);
    if (!(await confirmEmptyWristbandSave())) return false;
    if (_storageArtifactHeldForReview("wristband", true)) return false;

    const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    const active = saved.find(
      (record) => String(record.id) === String(activeWristbandSaveId),
    );
    if (!active) {
      return await saveWristbandAs({ skipEmptyCheck: true, returnFocus });
    }

    Object.assign(
      active,
      buildWristbandSaveRecord(active.title, { id: active.id }),
    );
    if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, saved)) {
      throw new Error("Local storage did not confirm the wristband save.");
    }
    finalizeWristbandSave(active);
    showToast(`"${active.title}" updated!`, { type: "success" });
    return true;
  } catch (err) {
    console.error("saveWristband error:", err);
    markWristbandDirty();
    if ((err?.code === "BC_TAB_LOCK_BUSY" || err?.code === "BC_TAB_LOCK_LOST") &&
        _storageArtifactHeldForReview("wristband", true)) return false;
    showToast("Could not confirm the wristband save. Keep this wristband open and check the library before retrying.", { duration: 5000, type: "error" });
    return false;
  }
}

async function saveWristbandAs(opts = {}) {
  if (_storageArtifactHeldForReview("wristband", true)) return false;
  try {
    if (opts.returnFocus) focusLayerElement(opts.returnFocus);
    if (!opts.skipEmptyCheck && !(await confirmEmptyWristbandSave())) return false;
    if (_storageArtifactHeldForReview("wristband", true)) return false;
    const enteredName = await showPrompt(
      "Name for this wristband set:",
      activeWristbandSaveId
        ? `${activeWristbandTitle} Copy`
        : `Wristband Set ${new Date().toLocaleDateString()}`,
      { title: "Save Wristband As", icon: "💾" },
    );
    let name = enteredName?.trim();
    if (!name) return false;
    if (_storageArtifactHeldForReview("wristband", true)) return false;
    let saved = getSavedWristbandRecords();

    const existing = saved.find(
      (s) => String(s.title || "").trim().toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      const choice = await showChoice(
        `A wristband named "${escapeHtml(existing.title)}" already exists.`,
        {
          title: "Duplicate Name",
          icon: "⚠️",
          option1: "💾 Overwrite",
          option2: "➕ Save as Copy",
        },
      );
      if (_storageArtifactHeldForReview("wristband", true)) return false;
      saved = getSavedWristbandRecords();
      if (choice === "option1") {
        const target = getSavedWristbandAfterReview(saved, existing);
        if (!target) return false;
        Object.assign(
          target,
          buildWristbandSaveRecord(name, { id: target.id }),
        );
        if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, saved)) {
          throw new Error("Local storage did not confirm the wristband save.");
        }
        finalizeWristbandSave(target);
        showToast(`✅ "${name}" updated!`);
        return true;
      }
      if (choice !== "option2") return false;
      name = getUniqueWristbandCopyTitle(name, saved);
    }

    const record = buildWristbandSaveRecord(name);
    saved.push(record);
    if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, saved)) {
      throw new Error("Local storage did not confirm the wristband save.");
    }
    finalizeWristbandSave(record);
    showToast(`✅ "${name}" saved!`);
    return true;
  } catch (err) {
    console.error("saveWristbandAs error:", err);
    markWristbandDirty();
    if ((err?.code === "BC_TAB_LOCK_BUSY" || err?.code === "BC_TAB_LOCK_LOST") &&
        _storageArtifactHeldForReview("wristband", true)) return false;
    showToast("Could not confirm the wristband save. Keep this wristband open and check the library before retrying.", { duration: 5000, type: "error" });
    return false;
  }
}

const WRISTBAND_TEMPLATES_KEY = STORAGE_KEYS.WRISTBAND_TEMPLATES;

function _emptyWristbandCardData() {
  return createEmptyWristbandCardData();
}

function _countWristbandRecordPlays(record) {
  const cellsPerCard = getWristbandRecordCellCount(record);
  if (Array.isArray(record?.cards)) {
    return record.cards.reduce(
      (sum, card) =>
        sum +
        (Array.isArray(card?.data)
          ? card.data.slice(0, cellsPerCard).filter((play) => play !== null).length
          : 0),
      0,
    );
  }
  if (Array.isArray(record?.data)) {
    return record.data.slice(0, cellsPerCard).filter((play) => play !== null).length;
  }
  return 0;
}

function _normalizeWristbandTemplateGroup(value) {
  const group = String(value || "").trim().replace(/\s+/g, " ");
  return group || "All";
}

function _defaultWristbandTemplateGroup() {
  const cardName = wristbandCards[currentCardIndex]?.name || "";
  const match = cardName.match(
    /\b(QB|RB|WR|TE|OL|DL|LB|DB|ST|JV|Varsity|Scout|Skill)\b/i,
  );
  if (!match) return "All";
  return match[1].length <= 3 ? match[1].toUpperCase() : match[1];
}

function _cloneWristbandTemplateCards(includePlays) {
  const cards =
    Array.isArray(wristbandCards) && wristbandCards.length
      ? wristbandCards
      : [{ name: "Card 1", data: _emptyWristbandCardData() }];
  return _copyWristbandTemplateCards(cards, includePlays);
}

function _copyWristbandTemplateCards(cards, includePlays) {
  return safeDeepClone(cards).map((card, index) => {
    const { _source, ...copy } = card || {};
    const data = Array.isArray(copy.data) ? copy.data : _emptyWristbandCardData();
    const plays = data.map((play) => {
      if (!includePlays || !play) return null;
      const { _gpSource, _scriptSource, ...fields } = play;
      return fields;
    });
    return { ...copy, name: copy.name || `Card ${index + 1}`, data: plays };
  });
}

function _copyWristbandTemplateStyles(source, includePlays) {
  if (includePlays) return safeDeepClone(source);
  return Object.fromEntries(Object.entries(source).map(([key, style]) => [
    key,
    { bgColor: style?.bgColor, borderColor: style?.borderColor, textColor: style?.textColor },
  ]));
}

function _countStoredWristbandTemplatePlays(cards) {
  return cards.reduce((total, card) => total + (Array.isArray(card?.data) ? card.data.filter(Boolean).length : 0), 0);
}

function normalizeWristbandTemplateRecord(record, index = 0) {
  const source = record && typeof record === "object" ? record : {};
  const normalizedType = source.wristbandType === "player" ? "player" : "classic";
  const cards =
    Array.isArray(source.cards) && source.cards.length
      ? source.cards
      : Array.isArray(source.data)
        ? [{ name: "Card 1", data: source.data }]
        : [{ name: "Card 1", data: _emptyWristbandCardData() }];
  const countedPlays = _countStoredWristbandTemplatePlays(cards);
  const includePlays =
    source.includePlays !== undefined
      ? Boolean(source.includePlays)
      : countedPlays > 0;

  return {
    id: source.id ?? `wbt-legacy-${index}`,
    name: String(
      source.name || source.title || `Wristband Template ${index + 1}`,
    ),
    group: _normalizeWristbandTemplateGroup(source.group || source.positionGroup),
    savedAt: source.savedAt || "",
    wristbandType: normalizedType,
    wristbandColumns: getWristbandRecordClassicColumns({ ...source, cards }),
    numberStyle: normalizeWristbandNumberStyle(source.numberStyle),
    fontAdjust: normalizeWristbandFontAdjust(source.fontAdjust),
    includePlays,
    cardCount: Number(source.cardCount || cards.length) || cards.length,
    playCount: includePlays ? countedPlays : 0,
    headerColor: source.headerColor || "transparent",
    cards: _copyWristbandTemplateCards(cards, includePlays),
    cellStyles:
      source.cellStyles && typeof source.cellStyles === "object"
        ? _copyWristbandTemplateStyles(source.cellStyles, includePlays)
        : {},
    favorites: Array.isArray(source.favorites) ? safeDeepClone(source.favorites) : [],
    displaySettings:
      source.displaySettings && typeof source.displaySettings === "object"
        ? safeDeepClone(source.displaySettings)
        : null,
    currentCardIndex: Number.isInteger(source.currentCardIndex)
      ? Math.max(0, Math.min(source.currentCardIndex, cards.length - 1))
      : 0,
  };
}

function getWristbandTemplates() {
  const stored = storageManager.get(WRISTBAND_TEMPLATES_KEY, []);
  const rawTemplates = Array.isArray(stored)
    ? stored
    : stored && typeof stored === "object"
      ? Object.values(stored)
      : [];
  return rawTemplates.map((record, index) =>
    normalizeWristbandTemplateRecord(record, index),
  );
}

function _buildWristbandTemplate(name, group, includePlays) {
  const cards = _cloneWristbandTemplateCards(includePlays);
  const templateType = wristbandType || "classic";
  return {
    id: `wbt-${Date.now()}`,
    name: name.trim(),
    group: _normalizeWristbandTemplateGroup(group),
    savedAt: new Date().toISOString(),
    wristbandType: templateType,
    wristbandColumns: normalizeWristbandColumns(wbClassicColumns),
    numberStyle: normalizeWristbandNumberStyle(wbNumberStyle),
    fontAdjust: normalizeWristbandFontAdjust(wbFontAdjust),
    includePlays: Boolean(includePlays),
    cardCount: cards.length,
    playCount: includePlays ? _countStoredWristbandTemplatePlays(cards) : 0,
    headerColor: wristbandHeaderColor,
    cards,
    cellStyles: _copyWristbandTemplateStyles(cellCustomizations, includePlays),
    displaySettings: getWristbandDisplayOptions(),
    currentCardIndex,
  };
}

function _wristbandTemplateMeta(template) {
  const savedTime = template.savedAt
    ? new Date(template.savedAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "Unknown date";
  const playText = template.includePlays
    ? `${template.playCount} play${template.playCount === 1 ? "" : "s"}`
    : "structure only";
  const cards = template.cardCount || template.cards?.length || 1;

  return {
    savedTime,
    playText,
    cardText: `${cards} card${cards === 1 ? "" : "s"}`,
  };
}

async function saveWristbandTemplate({ returnFocus } = {}) {
  try {
    if (returnFocus) focusLayerElement(returnFocus);
    const totalPlays = _countStoredWristbandTemplatePlays(wristbandCards);
    const defaultName = wristbandCards[currentCardIndex]?.name
      ? `${wristbandCards[currentCardIndex].name} Template`
      : "Wristband Template";
    const name = await showPrompt("Name this wristband template:", defaultName, {
      title: "Save Wristband Template",
      icon: "📁",
      placeholder: "e.g. QB game day, WR tags, OL scout",
    });
    if (!name || !name.trim()) return;

    const group = await showPrompt(
      "Position or group for this template:",
      _defaultWristbandTemplateGroup(),
      {
        title: "Template Group",
        icon: "🏷️",
        placeholder: "e.g. QB, WR, OL, Varsity",
      },
    );
    if (group === null) return;

    let includePlays = false;
    const hasWriteIns = Object.values(cellCustomizations).some((style) => String(style?.customWriteIn || "").trim());
    if (totalPlays > 0 || hasWriteIns) {
      const choice = await showChoice(
        "Save only the card structure, or include the filled plays too?",
        {
          title: "Template Contents",
          icon: "📁",
          option1: "Structure only",
          option2: totalPlays > 0 ? `Include ${totalPlays} play${totalPlays === 1 ? "" : "s"}` : "Include write-ins",
        },
      );
      if (!choice) return;
      includePlays = choice === "option2";
    }

    let templates = getWristbandTemplates();
    const nextTemplate = _buildWristbandTemplate(name, group, includePlays);
    const existingIdx = templates.findIndex(
      (template) =>
        template.name.toLowerCase() === nextTemplate.name.toLowerCase() &&
        _normalizeWristbandTemplateGroup(template.group).toLowerCase() ===
        nextTemplate.group.toLowerCase(),
    );

    if (existingIdx >= 0) {
      const previous = templates[existingIdx];
      const ok = await showConfirm(
        `Replace existing <strong>${escapeHtml(previous.group)}</strong> template <strong>${escapeHtml(previous.name)}</strong>?`,
        {
          title: "Replace Template",
          icon: "📁",
          confirmText: "Replace",
          danger: true,
          returnFocus,
        },
      );
      if (!ok) return;
      templates = getWristbandTemplates();
      const index = templates.findIndex((template) => String(template.id) === String(previous.id));
      if (index < 0 || JSON.stringify(templates[index]) !== JSON.stringify(previous)) {
        showToast("This Wristband template changed. Reopen Templates and try again.", { type: "warning" });
        return false;
      }
      nextTemplate.id = previous.id;
      templates[index] = nextTemplate;
    } else {
      templates.unshift(nextTemplate);
    }

    if (!writeWristbandLibraryRecords(WRISTBAND_TEMPLATES_KEY, templates, "wristband template save")) return false;
    showToast(`Saved ${nextTemplate.group} template "${nextTemplate.name}"`, {
      type: "success",
    });
    return true;
  } catch (err) {
    console.error("saveWristbandTemplate error:", err);
    showToast("❌ Error saving wristband template.", {
      duration: 4000,
      type: "error",
    });
  }
}

async function openWristbandTemplatesMenu({ returnFocus } = {}) {
  if (returnFocus) focusLayerElement(returnFocus);
  const templates = getWristbandTemplates();
  if (templates.length === 0) {
    showToast("No wristband templates yet. Use Template to save one.", {
      type: "info",
      duration: 3500,
    });
    return;
  }

  const choice = await showListPicker(
    "Pick a reusable wristband template:",
    templates.map((template) => {
      const meta = _wristbandTemplateMeta(template);
      return {
        value: String(template.id),
        eyebrow: template.group || "All",
        label: template.name || "Untitled Template",
        sublabel: `${meta.cardText} • ${meta.playText}`,
        meta: meta.savedTime,
        badge: template.includePlays ? "Plays" : "Structure",
      };
    }),
    { title: "Wristband Templates", icon: "📁", returnFocus },
  );
  if (!choice) return;

  const action = await showChoice("What do you want to do with this template?", {
    title: "Wristband Template",
    icon: "📁",
    option1: "Load as new wristband",
    option2: "Delete",
  });
  if (!action) return;
  if (action === "option1") await _loadWristbandTemplate(choice, returnFocus);
  else if (action === "option2") await _deleteWristbandTemplate(choice, returnFocus);
}

async function _loadWristbandTemplate(templateId, returnFocus) {
  const templates = getWristbandTemplates();
  const template = templates.find(
    (item) => String(item.id) === String(templateId),
  );
  if (!template) return;
  const playCount = template.playCount;
  const playCopy = template.includePlays
    ? (playCount ? ` This also loads ${playCount} saved play${playCount === 1 ? "" : "s"}.` : " This also loads saved write-ins.")
    : " Cells will start empty.";
  const ok = await showConfirm(
    `Load <strong>${escapeHtml(template.name)}</strong> for <strong>${escapeHtml(template.group)}</strong>? This replaces the current wristband workspace.${playCopy}`,
    {
      title: "Load Template",
      icon: "📁",
      confirmText: "Load",
      danger: true,
      returnFocus,
    },
  );
  if (!ok) return;
  const current = getWristbandTemplates().find((item) => String(item.id) === String(templateId));
  if (!current || JSON.stringify(current) !== JSON.stringify(template)) {
    showToast("This Wristband template changed. Reopen Templates and try again.", { type: "warning" });
    return false;
  }
  if (!flushPendingWristbandAutosaveBeforeWorkspaceChange()) {
    showToast("Could not save the current wristband locally. Keep it open and try again before loading a template.", {
      duration: 5000,
      type: "error",
    });
    return false;
  }

  resetActiveWristbandIdentity();
  saveWristbandState();
  hydrateWristbandState(current, { asNew: true, markDirty: true, preserveFavorites: true });
  if (template.wristbandType === "player") {
    startPlayerWristband();
  } else {
    startClassicWristband();
  }
  scheduleWristbandAutosave();
  focusWristbandCardTab();
  showToast(`Loaded template "${template.name}"`, { type: "success" });
  return true;
}

async function _deleteWristbandTemplate(templateId, returnFocus) {
  const templates = getWristbandTemplates();
  const template = templates.find(
    (item) => String(item.id) === String(templateId),
  );
  if (!template) return;
  const ok = await showConfirm(
    `Delete template <strong>${escapeHtml(template.name)}</strong>?`,
    {
      title: "Delete Template",
      icon: "🗑️",
      confirmText: "Delete",
      danger: true,
      returnFocus,
    },
  );
  if (!ok) return;

  const latest = getWristbandTemplates();
  const current = latest.find((item) => String(item.id) === String(templateId));
  if (!current || JSON.stringify(current) !== JSON.stringify(template)) {
    showToast("This Wristband template changed. Reopen Templates and try again.", { type: "warning" });
    return false;
  }
  if (!writeWristbandLibraryRecords(
    WRISTBAND_TEMPLATES_KEY, latest.filter((item) => item !== current), "wristband template deletion",
  )) return false;
  showToast("Template deleted", { type: "success" });
  return true;
}

function loadSavedWristbandsList() {
  renderSavedWristbandManager();
}

function getSavedWristbandRecords() {
  const saved = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
  return Array.isArray(saved) ? saved : [];
}

function findSavedWristbandRecord(records, id) {
  return records.find((record) => record?.id != null && String(record.id) === String(id));
}

function getSavedWristbandAfterReview(records, reviewed) {
  const current = findSavedWristbandRecord(records, reviewed.id);
  if (current && JSON.stringify(current) === JSON.stringify(reviewed)) return current;
  showToast("This saved wristband changed while you were reviewing it. Check the library and try again.", { type: "warning" });
  return null;
}

function getUniqueWristbandCopyTitle(title, records) {
  const used = new Set(records.map((record) => String(record?.title || "").trim().toLowerCase()));
  const base = `${title || "Wristband"} Copy`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${base} ${suffix++}`;
  return candidate;
}

function writeWristbandLibraryRecords(key, records, action) {
  try {
    if (storageManager.set(key, records)) return true;
  } catch (error) {
    console.warn(`Could not ${action}.`, error);
  }
  showToast(`Could not confirm the ${action}. Check the library before retrying.`, { type: "error", duration: 5000 });
  return false;
}

function openSavedWristbandManager({ returnFocus } = {}) {
  renderSavedWristbandManager();
  const overlay = setWristbandOverlayVisibility(
    "wbSavedManagerOverlay",
    true,
    { visibilityClass: "show", openClass: true },
  );
  if (!overlay) return;
  openLayer(overlay, {
    initialFocus: document.getElementById("wbSavedManagerSearch"),
    returnFocus,
    scrollElement: document.getElementById("savedWristbandsList"),
    onEscape: closeSavedWristbandManager,
  });
}

function closeSavedWristbandManager() {
  setWristbandOverlayVisibility(
    "wbSavedManagerOverlay",
    false,
    { visibilityClass: "show", openClass: true },
  );
  closeLayer("wbSavedManagerOverlay");
}

function restoreSavedWristbandManagerFocus(trigger) {
  if (!trigger) return;
  const search = document.getElementById("wbSavedManagerSearch");
  const replacement = document.querySelector(
    `#savedWristbandsList [data-action="${CSS.escape(trigger.dataset.action)}"][data-idx="${CSS.escape(trigger.dataset.idx)}"]`,
  );
  focusLayerElement(replacement || search);
}

function renderSavedWristbandManager() {
  const saved = getSavedWristbandRecords();
  const container = document.getElementById("savedWristbandsList");
  if (!container) return;
  const focused = container.contains(document.activeElement) ? document.activeElement : null;

  if (!focused) container.scrollTop = 0;
  const search = (
    document.getElementById("wbSavedManagerSearch")?.value || ""
  ).trim().toLowerCase();
  const sortMode =
    document.getElementById("wbSavedManagerSort")?.value || "modified";
  const totalPlays = (wb) => _countWristbandRecordPlays(wb);
  const cardCount = (wb) => (wb.cards ? wb.cards.length : 1);
  const favoriteCount = (wb) =>
    Array.isArray(wb.favorites) ? normalizeWbLibraryReferences(wb.favorites).length : 0;
  const filtered = saved
    .filter((record) => record?.id != null && (!search || String(record.title || "").toLowerCase().includes(search)))
    .sort((left, right) => {
      if (sortMode === "name") {
        return String(left.title || "").localeCompare(String(right.title || ""));
      }
      if (sortMode === "plays") return totalPlays(right) - totalPlays(left);
      return new Date(right.savedAt || 0) - new Date(left.savedAt || 0);
    });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="wb-saved-empty">${saved.length === 0
        ? "No saved wristbands yet."
        : "No saved wristbands match that search."
      }</div>`;
    restoreSavedWristbandManagerFocus(focused);
    return;
  }

  container.innerHTML = filtered
    .map((s) => {
      const id = escapeAttr(s.id);
      const cards = cardCount(s);
      const plays = totalPlays(s);
      const isActive = String(activeWristbandSaveId) === String(s.id);
      const savedTime = s.savedAt
        ? new Date(s.savedAt).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
        : "";
      return `
        <div class="saved-script-card${isActive ? " wb-saved-active" : ""}">
          <div class="saved-card-main">
            <div class="saved-card-title">${escapeHtml(s.title)}
              ${isActive ? '<span class="wb-active-save-badge">Open</span>' : ""}
            </div>
            <div class="saved-card-meta">
              <span>${s.wristbandType === "player" ? "🃏 Player" : "📋 Classic"}</span>
              <span>🃏 ${cards} card${cards === 1 ? "" : "s"}</span>
              <span>📝 ${plays} play${plays === 1 ? "" : "s"}</span>
              ${favoriteCount(s) > 0 ? `<span>⭐ ${favoriteCount(s)} pinned</span>` : ""}
              ${savedTime ? `<span>💾 ${savedTime}</span>` : ""}
            </div>
          </div>
          <div class="saved-card-actions">
            <button class="saved-load-btn" data-action="loadWristband" data-idx="${id}" title="Load this wristband">Load</button>
            <button class="saved-load-btn" data-action="duplicateSavedWristband" data-idx="${id}" title="Duplicate">Copy</button>
            <button class="saved-rename-btn" data-action="renameSavedWristband" data-idx="${id}" aria-label="Rename" title="Rename">✏️</button>
            <button class="saved-overwrite-btn" data-action="overwriteSavedWristband" data-idx="${id}" aria-label="Overwrite with current wristband" title="Overwrite with current wristband">⬆️</button>
            <button class="saved-del-btn" data-action="deleteSavedWristband" data-idx="${id}" aria-label="Delete" title="Delete">✕</button>
          </div>
        </div>
      `;
    })
    .join("");
  restoreSavedWristbandManagerFocus(focused);
}

function duplicateSavedWristband(id, trigger) {
  const saved = getSavedWristbandRecords();
  const source = findSavedWristbandRecord(saved, id);
  if (!source) return;
  const copy = safeDeepClone(source);
  copy.id = Date.now();
  copy.title = getUniqueWristbandCopyTitle(source.title, saved);
  copy.savedAt = new Date().toISOString();
  saved.push(copy);
  if (!writeWristbandLibraryRecords(STORAGE_KEYS.SAVED_WRISTBANDS, saved, "wristband copy")) return false;
  refreshWristbandSavedReferences();
  restoreSavedWristbandManagerFocus(trigger);
  showToast(`"${copy.title}" created`, { type: "success" });
}

function refreshWristbandSavedReferences() {
  loadSavedWristbandsList();
  populateScriptWristbandSelect();
  populateWristbandHighlightDropdown();
}

async function loadWristband(id, trigger, { reviewed } = {}) {
  try {
    if (trigger) focusLayerElement(trigger);
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("load saved start", {
        action: "loadWristband",
        id,
      });
    }
    let records = getSavedWristbandRecords();
    if (reviewed && !reviewed(records)) return false;
    let wb = findSavedWristbandRecord(records, id);
    if (!wb) {
      if (typeof traceWristbandAction === "function") {
        traceWristbandAction("load saved missing", {
          action: "loadWristband",
          id,
        }, "warn");
      }
      return;
    }

    if (
      typeof confirmUnnamedWristbandBeforeLibraryLoad === "function" &&
      !(await confirmUnnamedWristbandBeforeLibraryLoad())
    ) {
      return false;
    }

    if (
      typeof flushPendingWristbandAutosaveBeforeWorkspaceChange === "function" &&
      !flushPendingWristbandAutosaveBeforeWorkspaceChange()
    ) {
      showToast("Could not save the current wristband locally. Keep it open and try again before loading another wristband.", {
        duration: 5000,
        type: "error",
      });
      return;
    }

    // The target was read before the flush. Re-read it so loading the already
    // open wristband cannot hydrate an old object over the edit just saved.
    records = getSavedWristbandRecords();
    if (reviewed && !reviewed(records)) return false;
    wb = findSavedWristbandRecord(records, id);
    if (!wb) {
      showToast("This saved wristband is no longer in the library.", { type: "warning" });
      return false;
    }

    hydrateWristbandState(wb, { discardDraft: true });
    historyManager.clear("wristband");

    // Dismiss the type-choice overlay and activate the correct wristband mode.
    // Without this, loading from the landing screen leaves the overlay visible.
    if (wb.wristbandType === "player") {
      startPlayerWristband();
    } else {
      startClassicWristband();
    }

    showToast(`Loaded "${wb.title}"`);
    closeSavedWristbandManager();
    if (trigger) focusWristbandCardTab();
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("load saved complete", {
        action: "loadWristband",
        id,
        sourceType: wb.wristbandType || "",
      });
    }
    return true;
  } catch (err) {
    if (typeof traceWristbandAction === "function") {
      traceWristbandAction("load saved error", {
        action: "loadWristband",
        id,
        error: err && err.message ? err.message : String(err),
      }, "error");
    }
    console.error("loadWristband error:", err);
    showToast("❌ Error loading wristband.", { duration: 4000, type: "error" });
    return false;
  }
}

async function deleteSavedWristband(id, trigger) {
  const target = findSavedWristbandRecord(getSavedWristbandRecords(), id);
  if (!target) return;
  const ok = await showConfirm(`Delete "${escapeHtml(target.title)}"?`, {
    title: "Delete Wristband",
    icon: "🗑️",
    confirmText: "Delete",
    danger: true,
    returnFocus: trigger,
  });
  if (!ok) return;

  const saved = getSavedWristbandRecords();
  const current = getSavedWristbandAfterReview(saved, target);
  if (!current) return false;
  const filtered = saved.filter((record) => record !== current);
  if (!writeWristbandLibraryRecords(STORAGE_KEYS.SAVED_WRISTBANDS, filtered, "wristband deletion")) return false;
  showToast(`"${target.title}" deleted`);
  if (String(activeWristbandSaveId) === String(id)) {
    resetActiveWristbandIdentity();
    markWristbandDirty();
  }

  if (scriptWristband && String(scriptWristband.id) === String(id)) {
    scriptWristband = null;
    const wbSelect = document.getElementById("scriptWristbandSelect");
    const wbInfo = document.getElementById("scriptWristbandInfo");
    if (wbSelect) wbSelect.value = "";
    if (wbInfo) wbInfo.textContent = "";
    renderScript();
  }
  refreshWristbandSavedReferences();
  restoreSavedWristbandManagerFocus(trigger);
}

async function renameSavedWristband(id, trigger) {
  const target = findSavedWristbandRecord(getSavedWristbandRecords(), id);
  if (!target) return;
  if (trigger) focusLayerElement(trigger);
  const newName = await showPrompt("Rename wristband:", target.title, {
    title: "Rename",
    icon: "✏️",
  });
  if (newName && newName.trim()) {
    const saved = getSavedWristbandRecords();
    const wb = getSavedWristbandAfterReview(saved, target);
    if (!wb) return false;
    wb.title = newName.trim();
    wb.savedAt = new Date().toISOString();
    if (!writeWristbandLibraryRecords(STORAGE_KEYS.SAVED_WRISTBANDS, saved, "wristband rename")) return false;
    if (String(activeWristbandSaveId) === String(id)) {
      activeWristbandTitle = wb.title;
      activeWristbandSavedAt = wb.savedAt;
    }
    refreshWristbandSavedReferences();
    restoreSavedWristbandManagerFocus(trigger);
    updateWristbandSaveChrome();
    showToast(`Renamed to "${wb.title}"`);
  }
}

async function overwriteSavedWristband(id, trigger) {
  if (_storageArtifactHeldForReview("wristband", true)) return false;
  const target = findSavedWristbandRecord(getSavedWristbandRecords(), id);
  if (!target) return;
  const ok = await showConfirm(
    `Overwrite "${escapeHtml(target.title)}" with the current wristband?`,
    { title: "Overwrite", icon: "⚠️", confirmText: "Overwrite", danger: true, returnFocus: trigger },
  );
  if (!ok) return;
  if (_storageArtifactHeldForReview("wristband", true)) return false;

  const saved = getSavedWristbandRecords();
  const wb = getSavedWristbandAfterReview(saved, target);
  if (!wb) return false;
  Object.assign(wb, buildWristbandSaveRecord(wb.title, { id: wb.id }));
  if (!storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, saved)) {
    markWristbandDirty();
    showToast("Could not confirm the wristband save. Keep this wristband open and check the library before retrying.", { duration: 5000, type: "error" });
    return false;
  }
  finalizeWristbandSave(wb);
  restoreSavedWristbandManagerFocus(trigger);
  showToast(`"${wb.title}" updated!`);
  return true;
}
