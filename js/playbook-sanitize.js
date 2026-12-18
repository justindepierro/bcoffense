/**
 * Playbook Data Cleanup (Sanitize) tool.
 *
 * Lets you pick a field (e.g. preferredHash), see every play that has it
 * empty, and quickly fill them in inline without bouncing through the full
 * play editor for each row.
 *
 * Inputs commit on change/blur, Enter advances to the next row, and the
 * panel auto-removes rows once they're filled (toggleable).
 */

const SANITIZE_FIELDS = [
  { key: "type", label: "Play Type", type: "select", optionsFn: () => _editorOptions("type", _TYPE_DEFAULTS) },
  { key: "personnel", label: "Personnel" },
  { key: "formation", label: "Formation" },
  { key: "play", label: "Play Name" },
  ...PLAY_GROUP_FIELDS.map((field) => ({ ...field, group: true, bucketOptions: [] })),
  { key: "basePlay", label: "Base Play" },
  { key: "oneWord", label: "One Word" },
  { key: "formTag1", label: "Form Tag 1", vocabKeys: ["formTag1", "formTag2"] },
  { key: "formTag2", label: "Form Tag 2", vocabKeys: ["formTag1", "formTag2"] },
  { key: "playTag1", label: "Play Tag 1", vocabKeys: ["playTag1", "playTag2"] },
  { key: "playTag2", label: "Play Tag 2", vocabKeys: ["playTag1", "playTag2"] },
  { key: "under", label: "Under" },
  { key: "back", label: "Back" },
  { key: "shift", label: "Shift" },
  { key: "motion", label: "Motion" },
  { key: "protection", label: "Protection" },
  { key: "lineCall", label: "Line Call" },
  { key: "preferredSituation", label: "Preferred Situation", type: "select", bucketOptions: _SITUATION_DEFAULTS, optionsFn: () => _editorOptions("preferredSituation", _SITUATION_DEFAULTS) },
  { key: "preferredDown", label: "Preferred Down", type: "select", bucketOptions: true, options: ["", "1", "2", "3", "4"] },
  { key: "preferredDistance", label: "Preferred Distance", type: "select", bucketOptions: true, options: ["", "Short", "Medium", "Long"] },
  { key: "preferredHash", label: "Preferred Hash", type: "select", options: ["", "Left", "Middle", "Right", "Any"] },
  { key: "preferredFieldPosition", label: "Preferred Field Position", type: "select", bucketOptions: _FIELD_POS_DEFAULTS, optionsFn: () => _editorOptions("preferredFieldPosition", _FIELD_POS_DEFAULTS) },
  { key: "tempo", label: "Tempo" },
  { key: "practiceFront", label: "Practice Front" },
  { key: "practiceDefense", label: "Practice Defense" },
  { key: "practiceCoverage", label: "Practice Coverage" },
  { key: "practiceBlitz", label: "Practice Blitz" },
  { key: "practiceStunt", label: "Practice Stunt" },
  { key: "keyPlayer1", label: "Key Player 1 Position", vocabKeys: ["keyPlayer1", "keyPlayer2", "keyPlayer3"] },
  { key: "keyPlayerName1", label: "Key Player 1 Name", vocabKeys: ["keyPlayerName1", "keyPlayerName2", "keyPlayerName3"] },
  { key: "keyPlayer2", label: "Key Player 2 Position", vocabKeys: ["keyPlayer1", "keyPlayer2", "keyPlayer3"] },
  { key: "keyPlayerName2", label: "Key Player 2 Name", vocabKeys: ["keyPlayerName1", "keyPlayerName2", "keyPlayerName3"] },
  { key: "keyPlayer3", label: "Key Player 3 Position", vocabKeys: ["keyPlayer1", "keyPlayer2", "keyPlayer3"] },
  { key: "keyPlayerName3", label: "Key Player 3 Name", vocabKeys: ["keyPlayerName1", "keyPlayerName2", "keyPlayerName3"] },
  { key: "constraint1", label: "Constraint 1", vocabKeys: ["constraint1", "constraint2", "constraint3"] },
  { key: "constraint2", label: "Constraint 2", vocabKeys: ["constraint1", "constraint2", "constraint3"] },
  { key: "constraint3", label: "Constraint 3", vocabKeys: ["constraint1", "constraint2", "constraint3"] },
  { key: "hitChart1", label: "Hit Chart 1", type: "select", canAddNew: true, vocabKeys: ["hitChart1", "hitChart2", "hitChart3"], optionsFn: () => _editorOptions("hitChart1", _HIT_CHART_DEFAULTS, ["hitChart1", "hitChart2", "hitChart3"]) },
  { key: "hitChart2", label: "Hit Chart 2", type: "select", canAddNew: true, vocabKeys: ["hitChart1", "hitChart2", "hitChart3"], optionsFn: () => _editorOptions("hitChart2", _HIT_CHART_DEFAULTS, ["hitChart1", "hitChart2", "hitChart3"]) },
  { key: "hitChart3", label: "Hit Chart 3", type: "select", canAddNew: true, vocabKeys: ["hitChart1", "hitChart2", "hitChart3"], optionsFn: () => _editorOptions("hitChart3", _HIT_CHART_DEFAULTS, ["hitChart1", "hitChart2", "hitChart3"]) },
  { key: "deadVs", label: "Dead Vs" },
  { key: "opponent", label: "Opponent" },
  { key: "notes", label: "Notes" },
  { key: "goodVsMan", label: "Good vs. Man", type: "boolean" },
  { key: "goodVsBear", label: "Good vs. Bear", type: "boolean" },
  { key: "goodVsOkie", label: "Good vs. Okie", type: "boolean" },
];

let _sanitizeFieldKey = "preferredHash";
let _sanitizeHideCompleted = true;
let _sanitizeUseFiltered = false;
let _sanitizeAutosaveTimer = null;
let _sanitizeVocabCache = null;
let _sanitizeVocabCacheKey = "";
let _sanitizeFocus = null;
let _sanitizeFilteredSnapshot = null;
let _sanitizeHasPendingPlaybookRender = false;
let _sanitizeHasPendingPersist = false;
let _sanitizeBaseJson = null;
let _sanitizeBaseRefs = null;
let _sanitizeSession = "";
let _sanitizeExpectedLocalJson = null;
let _sanitizeSaving = false;
let _sanitizeNeedsReview = false;
let _sanitizeOppositeFilter = "all";
let _sanitizeSameAsFilter = "all";
let _sanitizeBucketView = false;
let _sanitizeGroupView = true;
let _sanitizeBucketValue = "";
let _sanitizeBucketSearch = "";
let _sanitizeBucketRows = [];
const _sanitizeBucketSelection = new Set();

// A filtered cleanup must operate on the exact review set that was visible
// when the coach opened it. Metadata changes can legitimately alter a live
// filter result; reading that live result while editing can otherwise widen a
// scoped cleanup into a different set of plays.
function _captureSanitizeFilteredSnapshot() {
  _sanitizeFilteredSnapshot = Array.isArray(filteredPlays) ? [...filteredPlays] : [];
}

function hasUnsavedPlaybookCleanup() {
  if (_sanitizeHasPendingPersist || _sanitizeSaving) return true;
  const overlay = document.getElementById("playbookSanitizeOverlay");
  const active = document.activeElement;
  if (!overlay?.classList.contains("visible") || !overlay.contains(active) ||
      !active.classList.contains("pb-sanitize-input")) return false;
  const play = plays[Number.parseInt(active.dataset.masterIdx, 10)];
  if (!play) return false;
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  const original = def.type === "boolean"
    ? (typeof play[def.key] === "boolean" ? String(play[def.key]) : "")
    : String(play[def.key] ?? "").trim();
  return _sanitizeInputValue(active, original) !== original;
}

function _sanitizeDownloadReview() {
  try {
    if (_pbPlaybookWriteSession() !== _sanitizeSession) {
      throw new Error("The cleanup review belongs to a different session.");
    }
    const data = {
      kind: "bcoffense-playbook-cleanup-review",
      exportedAt: new Date().toISOString(),
      originalPlaybook: JSON.parse(_sanitizeBaseJson),
      localPlaybook: plays,
      visibleInputs: Array.from(document.querySelectorAll("#playbookSanitizeOverlay .pb-sanitize-input")).map((input) => ({
        masterIndex: Number.parseInt(input.dataset.masterIdx, 10),
        field: _sanitizeFieldKey,
        value: input.value,
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `playbook-cleanup-review-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("Downloaded a local review file. It cannot be imported as a backup.", { type: "info", duration: 7000 });
  } catch (error) {
    console.error("Could not download cleanup review:", error);
    showToast("Could not download the cleanup review. Keep this page open.", { type: "error", duration: 10000 });
  }
}

function _sanitizeReviewNotice(message) {
  const notice = document.getElementById("playbookSanitizeSaveNotice");
  const download = document.getElementById("playbookSanitizeReviewDownload");
  if (notice) {
    notice.textContent = _sanitizeNeedsReview
      ? `${message} Download your review if available, save other work, then reload to review the saved playbook. The review file cannot be imported as a backup.`
      : `${message} The review file cannot be imported as a backup.`;
    notice.hidden = false;
  }
  if (download) download.hidden = false;
  if (_sanitizeNeedsReview) {
    const overlay = document.getElementById("playbookSanitizeOverlay");
    overlay?.querySelectorAll("button, select, input").forEach((control) => {
      if (control.dataset.action === "closePlaybookSanitize" || control.dataset.action === "_sanitizeDownloadReview") return;
      if (control.matches("input.pb-sanitize-input")) control.readOnly = true;
      else control.disabled = true;
    });
  }
  showToast(message, { type: "error", duration: 12000 });
}

function _sanitizeBeginPending() {
  if (_sanitizeSaving) _sanitizeNeedsReview = true;
  if (_sanitizeNeedsReview) {
    return false;
  }
  if (!_sanitizeHasPendingPersist) {
    try {
      _sanitizeBaseJson = JSON.stringify(plays);
      _sanitizeExpectedLocalJson = _sanitizeBaseJson;
      _sanitizeBaseRefs = plays.slice();
      _sanitizeSession = _pbPlaybookWriteSession();
    } catch (error) {
      console.error("Could not prepare cleanup changes:", error);
      showToast("Could not prepare cleanup changes. Your playbook was not changed.", { type: "error", duration: 7000 });
      return false;
    }
    _sanitizeHasPendingPersist = true;
  } else {
    try {
      if (JSON.stringify(plays) !== _sanitizeExpectedLocalJson ||
          _pbPlaybookWriteSession() !== _sanitizeSession ||
          plays.length !== _sanitizeBaseRefs.length ||
          plays.some((play, i) => play !== _sanitizeBaseRefs[i])) {
        _sanitizeNeedsReview = true;
        _sanitizeReviewNotice("The local playbook or team session changed. Cleanup changes are held for review.");
        return false;
      }
    } catch (error) {
      console.error("Could not verify local cleanup changes:", error);
      _sanitizeNeedsReview = true;
      _sanitizeReviewNotice("Could not verify cleanup changes. Keep this page open for review.");
      return false;
    }
  }
  return true;
}

function _sanitizeRecordMutation() {
  try {
    _sanitizeExpectedLocalJson = JSON.stringify(plays);
    return true;
  } catch (error) {
    console.error("Could not record cleanup changes:", error);
    _sanitizeNeedsReview = true;
    _sanitizeReviewNotice("Could not prepare cleanup changes for saving. Keep this page open for review.");
    return false;
  }
}

function _sanitizeSchedulePersist() {
  clearTimeout(_sanitizeAutosaveTimer);
  _sanitizeAutosaveTimer = setTimeout(() => {
    _sanitizeAutosaveTimer = null;
    void _persistSanitizeChanges();
  }, 500);
}

async function _sanitizeFlushBeforeAction() {
  const overlay = document.getElementById("playbookSanitizeOverlay");
  const active = document.activeElement;
  if (overlay?.contains(active) && active.classList.contains("pb-sanitize-input")) {
    _commitSanitizeInput(active);
  }
  if (_sanitizeHasPendingPersist) return _persistSanitizeChanges();
  return !hasUnsavedPlaybookCleanup();
}

function _sanitizeConfirmationSnapshot() {
  try {
    return { json: JSON.stringify(plays), refs: plays.slice(), session: _pbPlaybookWriteSession() };
  } catch (error) {
    console.error("Could not prepare cleanup confirmation:", error);
    showToast("Could not prepare cleanup changes. Review the playbook and try again.", { type: "error", duration: 7000 });
    return null;
  }
}

function _sanitizeConfirmationUnchanged(snapshot) {
  try {
    return JSON.stringify(plays) === snapshot.json && _pbPlaybookWriteSession() === snapshot.session &&
      plays.length === snapshot.refs.length && plays.every((play, i) => play === snapshot.refs[i]);
  } catch (error) {
    console.error("Could not verify cleanup confirmation:", error);
    return false;
  }
}

async function _persistSanitizeChanges(options = {}) {
  if (_sanitizeSaving) {
    showToast("Cleanup changes are still saving. Please wait.", { type: "warning" });
    return false;
  }
  if (!_sanitizeHasPendingPersist) return true;
  if (_sanitizeNeedsReview) {
    _sanitizeReviewNotice("Cleanup changes need review before continuing. Keep this page open or download a review file.");
    return false;
  }
  const overlay = document.getElementById("playbookSanitizeOverlay");
  const active = document.activeElement;
  if (options.captureActive !== false && overlay?.contains(active) && active.classList.contains("pb-sanitize-input")) {
    _commitSanitizeInput(active);
  }
  if (_sanitizeNeedsReview) return false;
  clearTimeout(_sanitizeAutosaveTimer);
  _sanitizeAutosaveTimer = null;
  let candidate;
  let candidateJson;
  try {
    if (JSON.stringify(plays) !== _sanitizeExpectedLocalJson ||
        _pbPlaybookWriteSession() !== _sanitizeSession ||
        plays.length !== _sanitizeBaseRefs.length ||
        plays.some((play, i) => play !== _sanitizeBaseRefs[i])) {
      _sanitizeNeedsReview = true;
      _sanitizeReviewNotice("The playbook or team session changed. Cleanup changes are held for review.");
      return false;
    }
    candidateJson = JSON.stringify(plays);
    candidate = JSON.parse(candidateJson);
  } catch (error) {
    console.error("Could not prepare cleanup save:", error);
    _sanitizeReviewNotice("Could not prepare cleanup changes for saving. Keep this page open and review them.");
    return false;
  }

  const wasInert = overlay?.inert;
  _sanitizeSaving = true;
  if (overlay) overlay.inert = true;
  let saved = false;
  let errorCode = "";
  try {
    saved = await storageManager.setPlaybook(candidate, { expectedPlaybookJson: _sanitizeBaseJson }) === true;
  } catch (error) {
    errorCode = error?.code || "";
    if (errorCode !== "BC_PLAYBOOK_WRITE_CONFLICT") console.error("Cleanup save failed:", error);
  } finally {
    if (overlay) overlay.inert = wasInert;
    _sanitizeSaving = false;
  }
  if (!saved) {
    if (errorCode === "BC_PLAYBOOK_WRITE_CONFLICT" || errorCode === "BC_PLAYBOOK_POST_SAVE_FAILED" ||
        errorCode === "BC_TAB_LOCK_LOST") {
      _sanitizeNeedsReview = true;
    }
    _sanitizeHideCompleted = false;
    _renderSanitizePicker();
    _renderSanitizeList();
    const message = errorCode === "BC_PLAYBOOK_WRITE_CONFLICT"
      ? "The playbook changed in another tab. Cleanup changes were not saved; keep this page open and review them."
      : errorCode === "BC_PLAYBOOK_POST_SAVE_FAILED"
        ? "Cleanup changes were saved on this device, but follow-up processing failed. Keep this page open and review them."
        : errorCode === "BC_TAB_LOCK_LOST"
          ? "Cleanup changes may have been saved after this tab lost its coordination lock, but may not be queued for team sync. Keep this page open and review them before retrying."
        : "Could not confirm cleanup changes were saved. Keep this page open; choose Done to retry.";
    _sanitizeReviewNotice(message);
    return false;
  }
  try {
    if (_sanitizeNeedsReview || JSON.stringify(plays) !== candidateJson || _pbPlaybookWriteSession() !== _sanitizeSession ||
        plays.length !== _sanitizeBaseRefs.length ||
        plays.some((play, i) => play !== _sanitizeBaseRefs[i])) {
      _sanitizeNeedsReview = true;
      _sanitizeReviewNotice("Cleanup changes were saved, but local playbook or session changes occurred during the save. Keep this page open for review.");
      return false;
    }
    candidate.forEach((savedPlay, i) => {
      if (JSON.stringify(plays[i]) !== JSON.stringify(savedPlay)) {
        Object.keys(plays[i]).forEach((key) => delete plays[i][key]);
        Object.assign(plays[i], savedPlay);
      }
    });
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    _sanitizeHasPendingPlaybookRender = true;
    _renderSanitizePicker();
    _sanitizeHasPendingPersist = false;
    _sanitizeBaseJson = null;
    _sanitizeExpectedLocalJson = null;
    _sanitizeBaseRefs = null;
    _sanitizeSession = "";
    const notice = document.getElementById("playbookSanitizeSaveNotice");
    const download = document.getElementById("playbookSanitizeReviewDownload");
    if (notice) notice.hidden = true;
    if (download) download.hidden = true;
    if (_sanitizeBucketViewActive()) {
      const restoreFocus = active?.closest("#playbookSanitizeBody");
      _renderSanitizeList();
      if (restoreFocus) {
        const input = active.id && document.getElementById(active.id);
        if (input && !input.disabled && !input.closest("[hidden]")) input.focus({ preventScroll: true });
        else _focusSanitizeActiveBucket();
      }
    }
    return true;
  } catch (error) {
    console.error("Cleanup was saved but could not refresh:", error);
    _sanitizeNeedsReview = true;
    _sanitizeReviewNotice("Cleanup changes were saved, but the playbook could not refresh. Keep this page open for review.");
    return false;
  }
}

// Returns the array of plays the cleanup tool should iterate over. When the
// "Only filtered plays" toggle is on, we walk `filteredPlays` and resolve
// each entry back to its master index in `plays` so commits stay correct.
// An empty locked workset stays empty; it must never fall back to all plays.
function _sanitizeSourceEntries() {
  const master = Array.isArray(plays) ? plays : [];
  if (_sanitizeUseFiltered) {
    const source = Array.isArray(_sanitizeFilteredSnapshot)
      ? _sanitizeFilteredSnapshot
      : [];
    const seen = new Set();
    const entries = [];
    source.forEach((play) => {
      const idx = master.indexOf(play);
      if (idx >= 0 && !seen.has(idx)) {
        seen.add(idx);
        entries.push({ play, idx });
      }
    });
    return entries;
  }
  return master.map((play, idx) => ({ play, idx }));
}

function _sanitizeScopeLabel() {
  return _sanitizeUseFiltered ? "filtered plays" : "plays";
}

function _sanitizeFieldDef(key) {
  return SANITIZE_FIELDS.find((f) => f.key === key) || SANITIZE_FIELDS[0];
}

function _sanitizeBucketViewAvailable(def = _sanitizeFieldDef(_sanitizeFieldKey)) {
  return Boolean(def.bucketOptions && !_sanitizeFocusAppliesTo(def));
}

function _sanitizeBucketViewActive(def = _sanitizeFieldDef(_sanitizeFieldKey)) {
  return (def.group ? _sanitizeGroupView : _sanitizeBucketView) && _sanitizeBucketViewAvailable(def);
}

function _sanitizeBucketValues(value) {
  // Match the separators accepted by call sheet criteria, retaining display case.
  if (_sanitizeFieldDef(_sanitizeFieldKey).group) return playGroupNames(value);
  return String(value ?? "").split(/[,|;\/]+/).map((part) => part.trim()).filter(Boolean);
}

function _sanitizeBuckets(def, entries) {
  const buckets = new Map([["", { label: "Unassigned", entries: [] }]]);
  const add = (value) => {
    const key = value.toLowerCase();
    if (!buckets.has(key)) buckets.set(key, { label: value, entries: [] });
    return buckets.get(key);
  };
  (def.options ?? def.bucketOptions).forEach(add);
  // Filtered cleanup can reuse names from outside the selected plays.
  if (def.group && _sanitizeUseFiltered) {
    for (const play of plays) playGroupNames(play[def.key]).forEach(add);
  }
  entries.forEach((entry) => {
    const values = _sanitizeBucketValues(entry.play[def.key]);
    const seen = new Set();
    values.forEach((value) => {
      const bucket = add(value);
      if (!seen.has(bucket)) bucket.entries.push(entry);
      seen.add(bucket);
    });
    if (!values.length) buckets.get("").entries.push(entry);
  });
  if (_sanitizeBucketValue) add(_sanitizeBucketValue);
  if (buckets.has("unassigned")) buckets.get("").label = "Unassigned (blank)";
  return buckets;
}

function _sanitizeInputValue(input, previous) {
  const value = input.value.trim();
  const source = input.dataset.sanitizeBucket;
  if (source !== undefined) return _sanitizeBucketEditValue(previous, source, value);
  if (value !== previous && _sanitizeFieldDef(_sanitizeFieldKey).group) return playGroupNames(value).join(",");
  return value;
}

function _sanitizeBucketEditValue(previous, source, value, add = false) {
  const target = value.toLowerCase();
  if (source === target) return previous;
  const values = _sanitizeBucketValues(previous);
  if (!source) return values.length ? previous : value;
  const sourceIndex = values.findIndex((tag) => tag.toLowerCase() === source);
  if (sourceIndex < 0) return previous;
  if (add) {
    return values.some((tag) => tag.toLowerCase() === target)
      ? previous
      : [...values, value].join(",");
  }
  const remaining = values.filter((tag) => tag.toLowerCase() !== source);
  if (value && !remaining.some((tag) => tag.toLowerCase() === target)) {
    remaining.splice(sourceIndex, 0, value);
  }
  return remaining.join(",");
}

/**
 * Build the sorted, distinct vocabulary for the active field. If the field
 * defines `vocabKeys`, values from all related fields are pooled (e.g. all
 * three constraint slots share a vocab so typing in constraint2 will
 * autocomplete from constraint1/3 too).
 */
function _sanitizeVocab(def) {
  const keys = (def.vocabKeys && def.vocabKeys.length ? def.vocabKeys : [def.key]).slice().sort();
  const cacheKey = keys.join("|") + ":" + (Array.isArray(plays) ? plays.length : 0);
  if (_sanitizeVocabCache && _sanitizeVocabCacheKey === cacheKey) return _sanitizeVocabCache;
  const set = new Set();
  if (Array.isArray(plays)) {
    plays.forEach((play) => {
      keys.forEach((k) => {
        const value = (play && play[k] != null ? String(play[k]) : "").trim();
        if (value) set.add(value);
      });
    });
  }
  _sanitizeVocabCache = [...set].sort((a, b) => a.localeCompare(b));
  _sanitizeVocabCacheKey = cacheKey;
  return _sanitizeVocabCache;
}

function _sanitizeInvalidateVocab() {
  _sanitizeVocabCache = null;
  _sanitizeVocabCacheKey = "";
}

function _sanitizeDisplayValue(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function _sanitizeComparableValue(value) {
  const spaced =
    typeof normalizePlayCompareValue === "function"
      ? normalizePlayCompareValue(value, { spaced: true })
      : String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");
  return {
    spaced,
    compact:
      typeof normalizePlayCompareValue === "function"
        ? normalizePlayCompareValue(value)
        : spaced.replace(/\s+/g, ""),
  };
}

function _sanitizeFocusValues() {
  return Array.isArray(_sanitizeFocus?.values)
    ? _sanitizeFocus.values.map(_sanitizeDisplayValue).filter(Boolean)
    : [];
}

function _sanitizeFocusAppliesTo(def) {
  return Boolean(_sanitizeFocus && _sanitizeFocus.fieldKey === def.key);
}

function _sanitizeEntryMatchesFocus(entry, def) {
  if (!_sanitizeFocusAppliesTo(def)) return true;
  const values = new Set(_sanitizeFocusValues());
  if (!values.size) return true;
  return values.has(_sanitizeDisplayValue(entry.play?.[def.key]));
}

function _sanitizeClearFocus() {
  _sanitizeFocus = null;
}

/** Levenshtein distance with early-exit for large differences. */
function _sanitizeLevenshtein(a, b, max) {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (Math.abs(al - bl) > max) return max + 1;
  if (al === 0) return bl;
  if (bl === 0) return al;
  let prev = new Array(bl + 1);
  let curr = new Array(bl + 1);
  for (let j = 0; j <= bl; j += 1) prev[j] = j;
  for (let i = 1; i <= al; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= bl; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost,
      );
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > max) return max + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[bl];
}

/**
 * Find similar existing values for a typed string. Returns up to 3 candidates
 * ranked by edit distance + prefix/contains bonus. Used to flag potential
 * typos ("Trps" → suggest "Trips") so we don't proliferate variants.
 */
function _sanitizeFindSimilar(value, vocab) {
  const v = String(value || "").trim();
  if (!v) return [];
  const vComparable = _sanitizeComparableValue(v);
  const vLower = v.toLowerCase();
  // Threshold scales with length: short words tolerate fewer typos.
  const compareLength = Math.max(vComparable.compact.length, vComparable.spaced.length);
  const threshold = compareLength <= 3 ? 1 : compareLength <= 6 ? 2 : 3;
  const scored = [];
  for (const candidate of vocab) {
    if (candidate === v) continue; // exact match → not a typo
    const cLower = candidate.toLowerCase();
    const cComparable = _sanitizeComparableValue(candidate);
    if (cLower === vLower) {
      scored.push({ candidate, score: 0 });
      continue;
    }
    if (
      cComparable.spaced === vComparable.spaced ||
      cComparable.compact === vComparable.compact
    ) {
      scored.push({ candidate, score: 0.1 });
      continue;
    }
    const dist = Math.min(
      _sanitizeLevenshtein(vComparable.spaced, cComparable.spaced, threshold),
      _sanitizeLevenshtein(vComparable.compact, cComparable.compact, threshold),
      _sanitizeLevenshtein(vLower, cLower, threshold),
    );
    if (dist <= threshold) {
      // Prefer prefixes / contained matches.
      let bonus = 0;
      if (
        cComparable.compact.startsWith(vComparable.compact) ||
        vComparable.compact.startsWith(cComparable.compact)
      ) bonus -= 0.5;
      if (cComparable.compact.includes(vComparable.compact)) bonus -= 0.25;
      scored.push({ candidate, score: dist + bonus });
    }
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, 3).map((s) => s.candidate);
}

function _sanitizeIsEmpty(play, key) {
  const def = SANITIZE_FIELDS.find((f) => f.key === key);
  if (def && def.type === "boolean") {
    // Boolean fields are "missing" only until they're explicitly set to
    // either true or false. Anything else (undefined, null, "", etc.) counts.
    return typeof (play && play[key]) !== "boolean";
  }
  const value = (play && play[key] != null ? String(play[key]) : "").trim();
  return value === "";
}

function _sanitizePlaySummary(play) {
  // Full formatted call as it would appear on a wristband / call sheet.
  // getFullCall returns escaped HTML, so callers must NOT double-escape.
  if (typeof getFullCall === "function") {
    try {
      const html = getFullCall(play, { showLineCall: true });
      if (html && String(html).trim()) return html;
    } catch (_e) { /* fall through */ }
  }
  const bits = [
    play.type,
    play.personnel,
    play.formation,
    play.play,
  ].filter(Boolean);
  return escapeHtml(bits.join(" \u2022 ") || "(unnamed play)");
}

function _sanitizePlayContext(play) {
  // Short secondary line: type \u2022 personnel \u2022 formation
  const bits = [play.type, play.personnel, play.formation].filter(Boolean);
  return bits.join(" \u2022 ");
}

function _renderSanitizeKeyPlayers(play, roster) {
  const slots = [1, 2, 3].map((slot) => {
    const position = _sanitizeDisplayValue(play[`keyPlayer${slot}`]);
    const rosterId = _sanitizeDisplayValue(play[`keyPlayerRosterId${slot}`]);
    const rosterName = rosterId && roster.find((player) => player.id === rosterId)?.name;
    const name = rosterName || _sanitizeDisplayValue(play[`keyPlayerName${slot}`]);
    const assignment = [name, position].filter(Boolean).join(" · ");
    return assignment
      ? `<span class="pb-sanitize-key-player">Player ${slot} · ${escapeHtml(assignment)}</span>`
      : "";
  }).join("");
  return slots ? `<strong>Already assigned</strong>${slots}` : "";
}

function _updateSanitizeKeyPlayers(play, masterIdx) {
  const summary = document.getElementById(`pbSanitizeKeyPlayers-${masterIdx}`);
  if (summary) summary.innerHTML = _renderSanitizeKeyPlayers(play, getTeamRoster());
}

function _sanitizeShowOverlay() {
  const overlay = document.getElementById("playbookSanitizeOverlay");
  if (!overlay) return;
  const alreadyOpen = overlay.classList.contains("visible");
  _sanitizeBucketSelection.clear();
  overlay.classList.add("visible");
  _renderSanitizePicker();
  _renderSanitizeList();
  if (!alreadyOpen) {
    openLayer(overlay, {
      id: "playbookSanitizeOverlay",
      scrollElement: overlay,
      blocking: true,
      onEscape: () => closePlaybookSanitize(),
    });
  }
}

async function openPlaybookSanitize(options = {}) {
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) return;
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook CSV first", { duration: 2500, type: "error" });
    return;
  }
  if (options.fieldKey && options.fieldKey !== _sanitizeFieldKey) {
    _sanitizeFieldKey = options.fieldKey;
    _sanitizeBucketValue = "";
  }
  if (!options.keepFocus) _sanitizeClearFocus();
  if (!options.keepFiltered) {
    _sanitizeUseFiltered = false;
    _sanitizeFilteredSnapshot = null;
  }
  _sanitizeShowOverlay();
}

function openPlaybookRelatedPlaysCleanup() {
  return openPlaybookSanitize({ fieldKey: "relatedPlays" });
}

// Open the cleanup tool scoped to the currently filtered plays.
// If no subset filter is active, explicitly open the full-playbook scope.
async function openPlaybookSanitizeFiltered() {
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) return;
  if (!Array.isArray(plays) || plays.length === 0) {
    showToast("Import a playbook CSV first", { duration: 2500, type: "error" });
    return;
  }
  if (!Array.isArray(filteredPlays)) {
    showToast("The filtered playbook is not ready. Try again.", { type: "error" });
    return;
  }
  const hasFilter = filteredPlays.length < plays.length;
  _sanitizeUseFiltered = hasFilter;
  if (!hasFilter) {
    _sanitizeFilteredSnapshot = null;
    showToast("No active filters — showing full playbook", {
      duration: 2200,
      type: "info",
    });
  } else {
    _captureSanitizeFilteredSnapshot();
    showToast(`Cleaning up ${filteredPlays.length} filtered ${filteredPlays.length === 1 ? "play" : "plays"}`, {
      duration: 2000,
      type: "info",
    });
  }
  _sanitizeClearFocus();
  _sanitizeShowOverlay();
}

async function openPlaybookSanitizeFocused(fieldKey, values) {
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) return;
  if (!_sanitizeFieldDef(fieldKey)) return;
  const cleanValues = (Array.isArray(values) ? values : [])
    .map(_sanitizeDisplayValue)
    .filter(Boolean)
    .filter((value, idx, arr) => arr.indexOf(value) === idx);
  if (!cleanValues.length) return;
  _sanitizeFieldKey = fieldKey;
  _sanitizeBucketValue = "";
  _sanitizeUseFiltered = false;
  _sanitizeFilteredSnapshot = null;
  _sanitizeHideCompleted = false;
  _sanitizeFocus = {
    fieldKey,
    values: cleanValues,
  };
  await openPlaybookSanitize({ keepFocus: true, keepFiltered: true });
}

async function setPlaybookSanitizeFiltered(eventOrValue) {
  let next;
  if (eventOrValue && eventOrValue.target && typeof eventOrValue.target.checked === "boolean") {
    next = eventOrValue.target.checked;
  } else {
    next = (eventOrValue === true || eventOrValue === "true");
  }
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) {
    const cb = document.getElementById("playbookSanitizeFilteredToggle");
    if (cb) cb.checked = _sanitizeUseFiltered;
    return;
  }
  if (next && !Array.isArray(filteredPlays)) {
    showToast("The filtered playbook is not ready. Try again.", { type: "error" });
    const cb = document.getElementById("playbookSanitizeFilteredToggle");
    if (cb) cb.checked = false;
    return;
  }
  // If the current view includes every play, there is no narrower workset.
  if (
    next &&
    filteredPlays.length === plays.length
  ) {
    showToast("No active filters", { duration: 1800, type: "info" });
    const cb = document.getElementById("playbookSanitizeFilteredToggle");
    if (cb) cb.checked = false;
    return;
  }
  _sanitizeUseFiltered = next;
  _sanitizeBucketSelection.clear();
  if (next) _captureSanitizeFilteredSnapshot();
  else _sanitizeFilteredSnapshot = null;
  _renderSanitizePicker();
  _renderSanitizeList();
}

async function closePlaybookSanitize() {
  const overlay = document.getElementById("playbookSanitizeOverlay");
  if (!overlay) return;
  clearTimeout(_sanitizeAutosaveTimer);
  _sanitizeAutosaveTimer = null;
  if (!await _sanitizeFlushBeforeAction()) return;
  overlay.classList.remove("visible");
  closeLayer("playbookSanitizeOverlay");
  _sanitizeFilteredSnapshot = null;
  _sanitizeBucketRows = [];
  _sanitizeBucketSearch = "";
  _sanitizeBucketSelection.clear();
  if (_sanitizeHasPendingPlaybookRender) {
    _sanitizeHasPendingPlaybookRender = false;
    if (typeof filterPlays === "function") filterPlays();
    if (typeof renderPlaybook === "function") renderPlaybook();
  }
}

function _renderSanitizePicker() {
  const picker = document.getElementById("playbookSanitizeField");
  if (!picker) return;
  const entries = _sanitizeSourceEntries();
  const total = entries.length;
  const html = SANITIZE_FIELDS.map((f) => {
    const missing = entries.filter(({ play }) => _sanitizeIsEmpty(play, f.key)).length;
    const sel = f.key === _sanitizeFieldKey ? "selected" : "";
    return `<option value="${escapeHtml(f.key)}" ${sel}>${escapeHtml(f.label)} — ${missing}/${total} empty</option>`;
  }).join("");
  picker.innerHTML = `<option value="relatedPlays" ${_sanitizeFieldKey === "relatedPlays" ? "selected" : ""}>Related Plays</option>` + html;

  const hideToggle = document.getElementById("playbookSanitizeHideToggle");
  if (hideToggle) hideToggle.checked = _sanitizeHideCompleted;
  document.getElementById("playbookSanitizeHideLabel").hidden =
    _sanitizeFieldKey === "relatedPlays" || _sanitizeBucketViewActive();
  document.getElementById("playbookSanitizeBucketViewLabel").hidden = !_sanitizeBucketViewAvailable();
  document.getElementById("playbookSanitizeBucketViewToggle").checked = _sanitizeBucketViewActive();
  document.getElementById("playbookSanitizeRelationFilters").hidden = _sanitizeFieldKey !== "relatedPlays";
  document.getElementById("playbookSanitizeOppositeFilter").value = _sanitizeOppositeFilter;
  document.getElementById("playbookSanitizeSameAsFilter").value = _sanitizeSameAsFilter;
  const filteredToggle = document.getElementById("playbookSanitizeFilteredToggle");
  if (filteredToggle) filteredToggle.checked = _sanitizeUseFiltered;
}

async function setPlaybookSanitizeField(key) {
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) {
    const picker = document.getElementById("playbookSanitizeField");
    if (picker) picker.value = _sanitizeFieldKey;
    return;
  }
  if (key !== _sanitizeFieldKey) _sanitizeBucketValue = "";
  _sanitizeFieldKey = key;
  _sanitizeBucketSelection.clear();
  _sanitizeClearFocus();
  _renderSanitizePicker();
  _renderSanitizeList();
}

async function setPlaybookSanitizeHide(eventOrValue) {
  const next = eventOrValue && eventOrValue.target && typeof eventOrValue.target.checked === "boolean"
    ? eventOrValue.target.checked
    : (eventOrValue === true || eventOrValue === "true");
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) {
    const toggle = document.getElementById("playbookSanitizeHideToggle");
    if (toggle) toggle.checked = _sanitizeHideCompleted;
    return;
  }
  _sanitizeHideCompleted = next;
  const toggle = document.getElementById("playbookSanitizeHideToggle");
  if (toggle) toggle.checked = next;
  _renderSanitizeList();
}

async function setPlaybookSanitizeBucketView(event) {
  const toggle = event.target;
  const checked = toggle.checked;
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) {
    toggle.checked = _sanitizeBucketViewActive();
    return;
  }
  if (_sanitizeFieldDef(_sanitizeFieldKey).group) _sanitizeGroupView = checked;
  else _sanitizeBucketView = checked;
  _sanitizeBucketSelection.clear();
  if (!checked) _sanitizeBucketSearch = "";
  _renderSanitizePicker();
  _renderSanitizeList();
}

async function setPlaybookSanitizeBucket(value) {
  if (!_sanitizeBucketViewActive() || value === _sanitizeBucketValue) return;
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) return;
  _sanitizeBucketValue = value;
  _sanitizeBucketSelection.clear();
  _renderSanitizeList();
  _focusSanitizeActiveBucket();
}

function _focusSanitizeActiveBucket() {
  document.querySelector('#playbookSanitizeBody .pb-sanitize-bucket[aria-pressed="true"]')?.focus({ preventScroll: true });
}

function _revealSanitizeActiveBucket(body) {
  const rail = body.querySelector(".pb-sanitize-buckets");
  if (!rail || rail.scrollWidth <= rail.clientWidth) return;
  const active = rail.querySelector('[aria-pressed="true"]');
  if (!active) return;
  const railRect = rail.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  if (activeRect.left >= railRect.left && activeRect.right <= railRect.right) return;
  rail.scrollLeft += activeRect.left - railRect.left - (rail.clientWidth - activeRect.width) / 2;
}

// Formation families span buckets. Only the current cleanup scope supplies
// recipients, even when a linked opposite lives outside that scope.
function _sanitizeFormationChoices(entries) {
  const key = (value) => _sanitizeDisplayValue(value).toLowerCase();
  const choices = new Map();
  for (const { play } of entries) {
    const label = _sanitizeDisplayValue(play.formation);
    const name = key(label);
    if (!name) continue;
    if (!choices.has(name)) choices.set(name, { name, label, members: [], opposites: new Set() });
    choices.get(name).members.push(play);
  }
  const pair = (a, b) => {
    if (a === b || !choices.has(a) || !choices.has(b)) return;
    choices.get(a).opposites.add(b);
    choices.get(b).opposites.add(a);
  };
  for (const { name } of choices.values()) pair(name, key(mirrorPlayText(name)));
  const byId = new Map(plays.filter((p) => p.id).map((p) => [String(p.id), key(p.formation)]));
  for (const play of plays) {
    if (play.oppositeId) pair(key(play.formation), byId.get(String(play.oppositeId)));
  }
  return choices;
}

function _renderSanitizeFormationPicker(entries, buckets, selectedKey) {
  const choices = _sanitizeFormationChoices(entries);
  if (!choices.size) return "";
  const families = [...buckets].filter(([key]) => key).map(([, bucket]) =>
    `<option value="${escapeHtml(bucket.label)}"></option>`).join("");
  const rows = [...choices.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
    .map(({ name, label, members, opposites }) => {
      const pairs = [...opposites].map((other) => choices.get(other).label);
      return `<label class="pb-formation-choice">
        <input type="checkbox" value="${escapeHtml(name)}" aria-label="${escapeHtml(label)}"
          data-opposites="${escapeHtml(JSON.stringify([...opposites]))}"
          data-onchange="refreshSanitizeFormationPicker" />
        <span>${escapeHtml(label)}${pairs.length ? `<small>Opposite · ${escapeHtml(pairs.join(", "))}</small>` : ""}</span>
        <strong>${members.length}</strong>
      </label>`;
    }).join("");
  const family = selectedKey ? buckets.get(selectedKey)?.label || "" : "";
  return `<details class="pb-formation-picker" id="pbFormationPicker">
    <summary>Tag formations</summary>
    <p class="hint">Add a family to every matching play ${_sanitizeUseFiltered ? "in this filtered set" : "in the playbook"}, across all buckets. Existing tags stay in place.</p>
    <label class="pb-sanitize-bucket-destination">Formation family
      <input id="pbFormationFamily" list="pbFormationNames" value="${escapeHtml(family)}" maxlength="80"
        placeholder="Create or choose a family" autocomplete="off" data-oninput="refreshSanitizeFormationPicker">
    </label>
    <datalist id="pbFormationNames">${families}</datalist>
    <label class="pb-sanitize-bucket-search">Find formations
      <input type="search" id="pbFormationSearch" autocomplete="off" data-oninput="refreshSanitizeFormationPicker">
    </label>
    <div class="pb-formation-options">${rows}</div>
    <p class="hint" id="pbFormationNoMatch" hidden>No formations match this search.</p>
    <div class="pb-formation-actions">
      <button type="button" class="btn btn-secondary" data-action="addSanitizeFormationOpposites" disabled>Add opposites</button>
      <span role="status">0 selected</span>
      <button type="button" class="btn btn-primary" data-action="applySanitizeFormationFamily" disabled>Review tags</button>
    </div>
  </details>`;
}

function _sanitizeFormationSelection(panel) {
  const checked = [...panel.querySelectorAll(".pb-formation-choice input:checked")];
  const names = new Set(checked.map((box) => box.value));
  const opposites = new Set(checked.flatMap((box) => JSON.parse(box.dataset.opposites)));
  for (const name of names) opposites.delete(name);
  const family = _sanitizeDisplayValue(panel.querySelector("#pbFormationFamily").value);
  return { names, opposites, family };
}

function refreshSanitizeFormationPicker() {
  const panel = document.getElementById("pbFormationPicker");
  if (!panel) return;
  const { names, opposites, family } = _sanitizeFormationSelection(panel);
  const search = _sanitizeDisplayValue(panel.querySelector("#pbFormationSearch").value).toLowerCase();
  let matches = 0;
  for (const box of panel.querySelectorAll(".pb-formation-choice input")) {
    const match = box.value.includes(search);
    if (match) matches++;
    box.closest("label").hidden = !box.checked && !match;
  }
  panel.querySelector("#pbFormationNoMatch").hidden = matches > 0;
  panel.querySelector('[data-action="addSanitizeFormationOpposites"]').disabled = !opposites.size || _sanitizeNeedsReview;
  panel.querySelector('[role="status"]').textContent = `${names.size} selected`;
  panel.querySelector('[data-action="applySanitizeFormationFamily"]').disabled = !names.size || !family || _sanitizeNeedsReview;
}

function addSanitizeFormationOpposites() {
  const panel = document.getElementById("pbFormationPicker");
  if (!panel || _sanitizeNeedsReview) return;
  const { opposites } = _sanitizeFormationSelection(panel);
  for (const box of panel.querySelectorAll(".pb-formation-choice input")) {
    if (opposites.has(box.value)) box.checked = true;
  }
  refreshSanitizeFormationPicker();
}

async function applySanitizeFormationFamily() {
  const panel = document.getElementById("pbFormationPicker");
  if (!panel || _sanitizeFieldKey !== "formationFamily" || _sanitizeNeedsReview ||
      !await _sanitizeFlushBeforeAction() || !panel.isConnected) return;
  const { names, family } = _sanitizeFormationSelection(panel);
  if (!names.size || !family) return;
  if (family.includes(",")) {
    showToast("Enter one family name without commas.", { type: "warning" });
    return;
  }
  const entries = _sanitizeSourceEntries();
  const choices = _sanitizeFormationChoices(entries);
  const buckets = _sanitizeBuckets(_sanitizeFieldDef("formationFamily"), entries);
  const destination = buckets.get(family.toLowerCase())?.label || family;
  const changes = [];
  const labels = [];
  for (const name of names) {
    const choice = choices.get(name);
    if (!choice) {
      showToast("A selected formation changed. Reopen cleanup to review the current plays.", { type: "warning" });
      return;
    }
    labels.push(choice.label);
    for (const play of choice.members) {
      const previous = playGroupNames(play.formationFamily);
      if (previous.some((value) => value.toLowerCase() === destination.toLowerCase())) continue;
      changes.push({ play, value: [...previous, destination].join(",") });
    }
  }
  if (!changes.length) {
    showToast("All selected plays already have this family.", { type: "info" });
    return;
  }
  const snapshot = _sanitizeConfirmationSnapshot();
  if (!snapshot) return;
  const count = `${changes.length} ${changes.length === 1 ? "play" : "plays"}`;
  const ok = await showConfirm(
    `Add <strong>${escapeHtml(destination)}</strong> to ${count}${_sanitizeUseFiltered ? " in the filtered set" : ""}?\n${escapeHtml(labels.join(" · "))}\nExisting family tags will be kept.`,
    { title: "Tag Formations", confirmText: "Apply tags", iconName: "check" },
  );
  if (!ok) return;
  const current = _sanitizeFormationSelection(panel);
  if (!panel.isConnected || !panel.closest(".custom-modal-overlay.visible") ||
      current.family !== family || current.names.size !== names.size || [...names].some((name) => !current.names.has(name)) ||
      !_sanitizeConfirmationUnchanged(snapshot) || hasUnsavedPlaybookCleanup()) {
    showToast("The playbook or selection changed. Review the formations and try again.", { type: "warning" });
    return;
  }
  if (!_sanitizeBeginPending()) return;
  for (const { play, value } of changes) setPlayFieldPreservingRosterIdentity(play, "formationFamily", value);
  _sanitizeInvalidateVocab();
  if (!_sanitizeRecordMutation() || !await _persistSanitizeChanges({ captureActive: false })) return;
  _sanitizeBucketSelection.clear();
  _sanitizeBucketSearch = "";
  _sanitizeBucketValue = destination;
  _renderSanitizeList();
  if (_sanitizeBucketViewActive()) _focusSanitizeActiveBucket();
  else document.querySelector("#pbFormationPicker summary")?.focus();
  showToast(`Tagged ${count} with ${destination}`, { type: "success" });
}

function _renderSanitizeBuckets(def, buckets, selectedKey) {
  const buttons = [...buckets].map(([key, bucket]) => `
    <button type="button" class="pb-sanitize-bucket" aria-pressed="${key === selectedKey}"
      data-action="setPlaybookSanitizeBucket" data-arg="${escapeHtml(key ? bucket.label : "")}">
      <span>${escapeHtml(bucket.label)}</span><strong>${bucket.entries.length}</strong>
    </button>`).join("");
  return `<div class="pb-sanitize-buckets" role="group" aria-label="${escapeHtml(def.label)} buckets">${buttons}</div>`;
}

function _renderSanitizeBucketTools(buckets, source, destination) {
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  const options = [...buckets].filter(([key]) => key && key !== source).map(([, { label }]) =>
    `<option value="${escapeHtml(label)}" ${label === destination ? "selected" : ""}>${escapeHtml(label)}</option>`,
  ).join("");
  return `
    <div class="pb-sanitize-bucket-tools">
      <label class="pb-sanitize-bucket-search">Find plays
        <input id="pbSanitizeBucketSearch" type="search" value="${escapeHtml(_sanitizeBucketSearch)}"
          autocomplete="off" data-oninput="setPlaybookSanitizeBucketSearch" data-pass="value" />
      </label>
      <div class="pb-sanitize-bucket-selection">
        <label class="pb-sanitize-toggle">
          <input id="pbSanitizeBucketSelectShown" type="checkbox" data-onchange="setPlaybookSanitizeBucketSelection" data-pass="event" />
          Select shown
        </label>
        <span id="pbSanitizeBucketSelectedCount" role="status"></span>
      </div>
      <div id="pbSanitizeBucketBulkActions" class="pb-sanitize-bulk-actions" hidden>
        ${def.group ? `<label class="pb-sanitize-bucket-destination">Create or choose a ${escapeHtml(def.label)}
          <input id="pbSanitizeBucketDestination" type="text" list="pbGroupNames" maxlength="80"
            placeholder="Type a name" autocomplete="off" data-oninput="refreshSanitizeBucketSelection" />
          <datalist id="pbGroupNames">${options}</datalist>
        </label>` : `<label class="pb-sanitize-bucket-destination">Destination bucket
          <select id="pbSanitizeBucketDestination" data-onchange="refreshSanitizeBucketSelection">
            <option value="">Choose a bucket</option>${options}
          </select>
        </label>`}
        <button id="pbSanitizeBucketMove" class="btn btn-primary" type="button" disabled
          data-action="applySanitizeBucketSelection" data-arg="move">${source ? "Move selected" : "Assign selected"}</button>
        ${source ? `<button id="pbSanitizeBucketAdd" class="btn btn-secondary" type="button" disabled
          data-action="applySanitizeBucketSelection" data-arg="add">Add selected</button>` : ""}
      </div>
      <p id="pbSanitizeBucketNoMatches" class="pb-sanitize-empty" hidden>No matching plays in this bucket.</p>
    </div>`;
}

function setPlaybookSanitizeBucketSearch(value) {
  _sanitizeBucketSearch = value;
  refreshSanitizeBucketSelection();
}

function setPlaybookSanitizeBucketSelection(event) {
  const control = event.target;
  const selectShown = control.id === "pbSanitizeBucketSelectShown";
  for (const { play, row, checkbox } of _sanitizeBucketRows) {
    if (row.hidden || (!selectShown && checkbox !== control)) continue;
    if (control.checked) _sanitizeBucketSelection.add(play);
    else _sanitizeBucketSelection.delete(play);
  }
  refreshSanitizeBucketSelection();
}

function refreshSanitizeBucketSelection() {
  const selectShown = document.getElementById("pbSanitizeBucketSelectShown");
  if (!selectShown) return;
  const visible = new Set();
  for (const { play, row, checkbox } of _sanitizeBucketRows) {
    row.hidden = !playbookCleanupSearchMatches(play, _sanitizeBucketSearch);
    if (!row.hidden) visible.add(play);
    checkbox.checked = !row.hidden && _sanitizeBucketSelection.has(play);
  }
  for (const play of _sanitizeBucketSelection) {
    if (!visible.has(play)) _sanitizeBucketSelection.delete(play);
  }
  const count = _sanitizeBucketSelection.size;
  selectShown.disabled = _sanitizeNeedsReview || visible.size === 0;
  selectShown.checked = count > 0 && count === visible.size;
  selectShown.indeterminate = count > 0 && count < visible.size;
  document.getElementById("pbSanitizeBucketSelectedCount").textContent = `${count} selected`;
  document.getElementById("pbSanitizeBucketNoMatches").hidden = visible.size > 0;
  document.getElementById("pbSanitizeBucketBulkActions").hidden = count === 0;
  const destination = document.getElementById("pbSanitizeBucketDestination");
  if (!count) destination.value = "";
  const disabled = _sanitizeNeedsReview || !count || !destination.value;
  document.getElementById("pbSanitizeBucketMove").disabled = disabled;
  const add = document.getElementById("pbSanitizeBucketAdd");
  if (add) add.disabled = disabled;
}

async function applySanitizeBucketSelection(action) {
  const fieldKey = _sanitizeFieldKey;
  const source = _sanitizeBucketValue.toLowerCase();
  const scope = _sanitizeFilteredSnapshot;
  const search = _sanitizeBucketSearch;
  const typed = document.getElementById("pbSanitizeBucketDestination")?.value;
  const sameView = () => _sanitizeBucketViewActive() && _sanitizeFieldKey === fieldKey &&
    _sanitizeBucketValue.toLowerCase() === source && _sanitizeFilteredSnapshot === scope &&
    _sanitizeBucketSearch === search && document.getElementById("pbSanitizeBucketDestination")?.value === typed;
  const add = action === "add";
  if (!typed?.trim() || (add ? !source : action !== "move") || !_sanitizeBucketSelection.size ||
      !await _sanitizeFlushBeforeAction() || !sameView()) return;

  const def = _sanitizeFieldDef(fieldKey);
  const buckets = _sanitizeBuckets(def, _sanitizeSourceEntries());
  const normalized = def.group ? typed.trim().replace(/\s+/g, " ") : typed.trim();
  const targetKey = normalized.toLowerCase();
  if (def.group && (typed.includes(",") || targetKey === source)) {
    showToast("Choose a different group name without commas.", { type: "warning" });
    return;
  }
  if ((!def.group && !buckets.has(targetKey)) || targetKey === source) return;
  const destination = buckets.get(targetKey)?.label || normalized;
  const sourceBucket = buckets.get(source);
  const selection = new Set(_sanitizeBucketSelection);
  const changes = [];
  for (const { play } of sourceBucket.entries) {
    if (!selection.has(play) || !playbookCleanupSearchMatches(play, search)) continue;
    const previous = String(play[def.key] ?? "").trim();
    const value = _sanitizeBucketEditValue(previous, source, destination, add);
    if (value !== previous) changes.push({ play, value });
  }
  if (!changes.length) {
    showToast(`The selected plays are already in ${destination}.`, { type: "info" });
    return;
  }
  const confirmation = _sanitizeConfirmationSnapshot();
  if (!confirmation) return;
  const actionLabel = add ? "Add" : source ? "Move" : "Assign";
  const count = `${changes.length} ${changes.length === 1 ? "play" : "plays"}`;
  const from = actionLabel === "Move" ? ` from <strong>${escapeHtml(sourceBucket.label)}</strong>` : "";
  const title = `${actionLabel} Plays`;
  const ok = await showConfirm(
    `${actionLabel} ${count}${from} to <strong>${escapeHtml(destination)}</strong> for ${escapeHtml(def.label)}?`,
    { title, confirmText: title, iconName: "check" },
  );
  if (!ok) return;
  if (!_sanitizeConfirmationUnchanged(confirmation) || !sameView() || hasUnsavedPlaybookCleanup() ||
      selection.size !== _sanitizeBucketSelection.size || [...selection].some((play) => !_sanitizeBucketSelection.has(play))) {
    showToast("The playbook or selection changed during confirmation. Review the bucket and try again.", { type: "error" });
    return;
  }
  if (!_sanitizeBeginPending()) return;
  for (const { play, value } of changes) setPlayFieldPreservingRosterIdentity(play, def.key, value);
  _sanitizeInvalidateVocab();
  if (!_sanitizeRecordMutation() || !await _persistSanitizeChanges({ captureActive: false })) return;
  const focusWasInActions = document.activeElement?.closest("#pbSanitizeBucketBulkActions");
  _sanitizeBucketSelection.clear();
  refreshSanitizeBucketSelection();
  if (focusWasInActions) _focusSanitizeActiveBucket();
  const result = add ? "Added" : source ? "Moved" : "Assigned";
  showToast(`${result} ${count} to ${destination}`, { type: "success" });
}

function _renderSanitizeList() {
  const body = document.getElementById("playbookSanitizeBody");
  const status = document.getElementById("playbookSanitizeStatus");
  if (!body) return;
  _sanitizeBucketRows = [];
  if (_sanitizeFieldKey === "relatedPlays") {
    _renderSanitizeRelations(body, status);
    return;
  }
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  const entries = _sanitizeSourceEntries();
  const total = entries.length;
  const scopeLabel = _sanitizeScopeLabel();
  const focusActive = _sanitizeFocusAppliesTo(def);
  const buckets = _sanitizeBucketViewActive(def) ? _sanitizeBuckets(def, entries) : null;
  const selectedKey = _sanitizeBucketValue.toLowerCase();
  const selectedBucket = buckets?.get(selectedKey);
  const groupHint = def.group && buckets
    ? `<p class="hint">Select plays to create or join a ${escapeHtml(def.label)}. Choose an existing group to move plays or add them to another group.</p>`
    : "";
  const formationPanel = def.key === "formationFamily" && !focusActive
    ? _renderSanitizeFormationPicker(entries, buckets || _sanitizeBuckets(def, entries), buckets ? selectedKey : "") : "";
  const bucketPanel = formationPanel + (buckets ? groupHint + _renderSanitizeBuckets(def, buckets, selectedKey) : "");
  const bucketOptions = buckets ? [...buckets].map(([key, { label }]) => {
    const value = key ? label : "";
    const optionLabel = key ? label : selectedKey ? "Remove from this bucket" : "Choose a bucket";
    return `<option value="${escapeHtml(value)}" ${key === selectedKey ? "selected" : ""}>${escapeHtml(optionLabel)}</option>`;
  }).join("") : "";
  const scopedEntries = focusActive
    ? entries.filter((entry) => _sanitizeEntryMatchesFocus(entry, def))
    : entries;
  const visibleEntries = selectedBucket?.entries ?? scopedEntries.filter(({ play }) =>
    _sanitizeHideCompleted ? _sanitizeIsEmpty(play, def.key) : true,
  );
  const missingCount = entries.filter(({ play }) => _sanitizeIsEmpty(play, def.key)).length;
  const standardizePanel = focusActive || buckets ? "" : _renderSanitizeStandardizePanel(def, scopedEntries);
  if (status) {
    if (selectedBucket) {
      const count = visibleEntries.length;
      status.textContent = `${selectedBucket.label} · ${count} ${count === 1 ? (_sanitizeUseFiltered ? "filtered play" : "play") : scopeLabel}`;
    } else if (focusActive) {
      status.textContent = `${scopedEntries.length} focused ${scopeLabel} for ${def.label}`;
    } else {
      status.textContent = _sanitizeHideCompleted
        ? `${missingCount} of ${total} ${scopeLabel} missing ${def.label}`
        : `${missingCount} of ${total} ${scopeLabel} missing ${def.label} — showing all`;
    }
  }

  if (selectedBucket && visibleEntries.length === 0) {
    _sanitizeBucketSelection.clear();
    const message = total === 0 && _sanitizeUseFiltered ? "No plays in the filtered review set." : "No plays in this bucket.";
    body.innerHTML = `${bucketPanel}<p class="pb-sanitize-empty">${message}</p>`;
    _revealSanitizeActiveBucket(body);
    return;
  }

  if (visibleEntries.length === 0) {
    body.innerHTML = `
      ${formationPanel}
      ${focusActive ? _renderSanitizeFocusPanel(def, scopedEntries) : ""}
      ${standardizePanel}
      <div class="pb-sanitize-empty">
        <div class="pb-sanitize-empty-icon">🎉</div>
        <div class="pb-sanitize-empty-title">${total === 0 && _sanitizeUseFiltered ? "No plays in the filtered review set." : focusActive ? "No matching variants found." : `All plays have ${escapeHtml(def.label)} filled in.`}</div>
        <div class="pb-sanitize-empty-sub">${total === 0 && _sanitizeUseFiltered ? "Change your playbook filters to review plays." : focusActive ? "The health issue may already be cleaned up." : "Pick another field above to keep going."}</div>
      </div>`;
    _bindSanitizeStandardizeHandlers(body);
    return;
  }

  // Build a single shared datalist of every existing value (including from
  // related fields if vocabKeys is set) so all text inputs autocomplete from
  // the same vocabulary. Drives the typo-suggestion logic in commit too.
  const vocab = buckets ? [] : _sanitizeVocab(def);
  const sharedDatalistId = "pbSanitizeSharedVocab";
  const sharedDatalistHtml = buckets ? "" : `
    <datalist id="${sharedDatalistId}">
      ${vocab.map((v) => `<option value="${escapeHtml(v)}"></option>`).join("")}
    </datalist>`;
  const showKeyPlayers = /^keyPlayer(?:Name)?[1-3]$/.test(def.key);
  const roster = showKeyPlayers ? getTeamRoster() : [];
  const fieldLabel = buckets ? (selectedKey ? "Change bucket" : "Assign bucket") : def.label;
  const controlLabels = `
    <span id="pbSanitizeFieldAction" hidden>${escapeHtml(fieldLabel)} for</span>
    <span id="pbSanitizeEditAction" hidden>Open full play editor for</span>
    ${buckets ? '<span id="pbSanitizeSelectAction" hidden>Select</span>' : ""}`;

  const inputHtmlFor = (play, masterIdx) => {
    const value = String(play[def.key] ?? "");
    const inputId = `pbSanitizeInput-${masterIdx}`;
    const inputLabel = `aria-labelledby="pbSanitizeFieldAction pbSanitizeCall-${masterIdx}"`;
    if (buckets) {
      return `
        <select id="${inputId}" class="pb-sanitize-input pb-sanitize-select"
          ${inputLabel}
          data-master-idx="${masterIdx}" data-sanitize-bucket="${escapeHtml(selectedKey)}">
          ${bucketOptions}
        </select>`;
    }
    if (def.type === "boolean") {
      const v = play[def.key];
      const cur = v === true ? "true" : v === false ? "false" : "";
      return `
        <select id="${inputId}" class="pb-sanitize-input pb-sanitize-select pb-sanitize-bool"
          ${inputLabel} data-master-idx="${masterIdx}" data-bool="1">
          <option value="" ${cur === "" ? "selected" : ""}>—</option>
          <option value="true" ${cur === "true" ? "selected" : ""}>✅ Yes</option>
          <option value="false" ${cur === "false" ? "selected" : ""}>❌ No</option>
        </select>`;
    }
    if (def.type === "select" && !def.canAddNew) {
      const optList = def.options || (def.optionsFn ? def.optionsFn() : [""]);
      const currentOption = value && !optList.includes(value)
        ? `<option value="${escapeHtml(value)}" selected>${escapeHtml(value)}</option>`
        : "";
      const options = currentOption + optList.map((o) => {
        const sel = o === value ? "selected" : "";
        const label = o === "" ? "—" : o;
        return `<option value="${escapeHtml(o)}" ${sel}>${escapeHtml(label)}</option>`;
      }).join("");
      return `
        <select id="${inputId}" class="pb-sanitize-input pb-sanitize-select"
          ${inputLabel} data-master-idx="${masterIdx}">
          ${options}
        </select>`;
    }
    // All text-y fields (including select+canAddNew) share the same datalist.
    return `
      <input id="${inputId}" type="text" list="${sharedDatalistId}" class="pb-sanitize-input"
        ${inputLabel}
        ${showKeyPlayers ? `aria-describedby="pbSanitizeKeyPlayers-${masterIdx}"` : ""}
        data-master-idx="${masterIdx}" value="${escapeHtml(value)}"
        placeholder="Type or pick — ${vocab.length} known" autocomplete="off" spellcheck="false" />`;
  };

  const rowsHtml = visibleEntries.map(({ play, idx }) => {
    const fullCallHtml = _sanitizePlaySummary(play); // already HTML-safe
    const context = _sanitizePlayContext(play);
    const filled = !_sanitizeIsEmpty(play, def.key);
    const memberships = buckets ? [...new Set(_sanitizeBucketValues(play[def.key]).map((value) => value.toLowerCase()))]
      .filter((key) => key !== selectedKey).map((key) => buckets.get(key).label) : [];
    const selectRow = buckets ? `
      <label class="pb-sanitize-bucket-select">
        <input id="pbSanitizeSelect-${idx}" type="checkbox" aria-labelledby="pbSanitizeSelectAction pbSanitizeCall-${idx}"
          data-onchange="setPlaybookSanitizeBucketSelection" data-pass="event" />
      </label>` : "";
    return `
      <div class="pb-sanitize-row ${filled ? "is-filled" : ""}${buckets ? " pb-sanitize-bucket-row" : ""}" data-master-idx="${idx}">
        ${selectRow}
        <div class="pb-sanitize-row-info">
          <div class="pb-sanitize-row-name" id="pbSanitizeCall-${idx}">${fullCallHtml}</div>
          ${context ? `<div class="pb-sanitize-row-summary">${escapeHtml(context)}</div>` : ""}
          ${memberships.length ? `<p class="pb-sanitize-bucket-memberships">Also in ${escapeHtml(memberships.join(", "))}</p>` : ""}
          ${showKeyPlayers ? `<div class="pb-sanitize-key-players" id="pbSanitizeKeyPlayers-${idx}">${_renderSanitizeKeyPlayers(play, roster)}</div>` : ""}
        </div>
        <div class="pb-sanitize-row-input">
          ${inputHtmlFor(play, idx)}
          <button class="btn btn-sm btn-secondary pb-sanitize-edit-btn" type="button"
            aria-labelledby="pbSanitizeEditAction pbSanitizeCall-${idx}"
            data-action="openPlayEditorFromSanitize" data-arg="${idx}"
            title="Open full play editor">✏️</button>
        </div>
        ${buckets ? "" : `<div class="pb-sanitize-row-suggest" id="pbSanitizeSuggest-${idx}" hidden></div>`}
      </div>`;
  }).join("");

  body.innerHTML =
    bucketPanel +
    (buckets ? _renderSanitizeBucketTools(buckets, selectedKey, document.getElementById("pbSanitizeBucketDestination")?.value) : "") +
    sharedDatalistHtml +
    (focusActive ? _renderSanitizeFocusPanel(def, scopedEntries) : "") +
    standardizePanel +
    controlLabels +
    rowsHtml;
  _bindSanitizeStandardizeHandlers(body);
  _bindSanitizeFocusHandlers();
  _bindSanitizeRowHandlers(body);
  if (buckets) {
    _revealSanitizeActiveBucket(body);
    _sanitizeBucketRows = Array.from(body.querySelectorAll(".pb-sanitize-bucket-row"), (row, index) => ({
      row,
      play: visibleEntries[index].play,
      checkbox: row.querySelector(".pb-sanitize-bucket-select input"),
    }));
    refreshSanitizeBucketSelection();
  }
}

function setPlaybookSanitizeRelationFilter(event) {
  const control = event?.target;
  if (!control || !["all", "has", "none"].includes(control.value)) return;
  if (control.id === "playbookSanitizeOppositeFilter") _sanitizeOppositeFilter = control.value;
  else if (control.id === "playbookSanitizeSameAsFilter") _sanitizeSameAsFilter = control.value;
  else return;
  _renderSanitizeList();
}

function _renderSanitizeRelations(body, status) {
  const entries = _sanitizeSourceEntries();
  const summaries = buildPlayRelationSummaries(plays);
  const matches = (filter, present) => filter === "all" || (filter === "has") === present;
  const rows = entries.filter(({ play }) => {
    const relation = summaries.get(String(play.id || "").trim());
    return matches(_sanitizeOppositeFilter, Boolean(relation?.opposite)) &&
      matches(_sanitizeSameAsFilter, Boolean(relation?.sameAs.length));
  });
  if (status) status.textContent = `${rows.length}/${entries.length} shown`;
  body.innerHTML = rows.length ? rows.map(({ play, idx }) => {
    const relation = summaries.get(String(play.id || "").trim());
    const opposite = relation?.opposite;
    const sameAs = relation?.sameAs || [];
    const groupIds = new Set([play, ...sameAs].map((item) => String(item.id || "").trim()));
    const hints = new Map();
    if (!opposite) sameAs.forEach((member) => {
      const candidate = summaries.get(String(member.id || "").trim())?.opposite;
      const id = String(candidate?.id || "").trim();
      if (id && !groupIds.has(id)) hints.set(id, candidate);
    });
    const hint = hints.size > 1
      ? "Same-as group has different opposites; review before linking."
      : hints.size === 1
        ? `Suggested via same-as group: ${getPlayRelationLabel(hints.values().next().value)} (not linked)`
        : "";
    return `<div class="pb-sanitize-row pb-sanitize-rel-row" data-master-idx="${idx}">
      <div class="pb-sanitize-row-name">${_sanitizePlaySummary(play)}</div>
      <div class="pb-sanitize-rel-details">
        <div><strong>Opposite:</strong> ${opposite ? escapeHtml(getPlayRelationLabel(opposite)) : "None"}${hint ? `<div class="pb-sanitize-rel-hint">${escapeHtml(hint)}</div>` : ""}</div>
        <div><strong>Same-as:</strong> ${sameAs.length ? sameAs.map((item) => escapeHtml(getPlayRelationLabel(item))).join(", ") : "None"}</div>
      </div>
      <div class="pb-sanitize-rel-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-action="openSanitizePlayRelation" data-arg="opposite:${idx}" aria-label="${escapeAttr(`${opposite ? "Manage opposite" : "Find or create opposite"} for ${getPlayRelationLabel(play)}`)}">${opposite ? "Manage opposite" : "Find or create opposite"}</button>
        <button type="button" class="btn btn-sm btn-secondary" data-action="openSanitizePlayRelation" data-arg="sameAs:${idx}" aria-label="${escapeAttr(`${sameAs.length ? "Manage same-as" : "Find or create same-as"} for ${getPlayRelationLabel(play)}`)}">${sameAs.length ? "Manage same-as" : "Find or create same-as"}</button>
      </div>
    </div>`;
  }).join("") : `<div class="pb-sanitize-empty">No plays match these relationship filters.</div>`;
}

async function openSanitizePlayRelation(arg) {
  if (!await _sanitizeFlushBeforeAction()) return;
  const [kind, index] = String(arg || "").split(":");
  const idx = Number(index);
  if (!["opposite", "sameAs"].includes(kind) || !Number.isInteger(idx) || !plays[idx]) {
    showToast("That play is no longer available. Refresh cleanup and try again.", { type: "warning" });
    return;
  }
  await pickPlayRelation(plays[idx], kind, {
    // The blocking cleanup layer would obscure the toast's editor action.
    offerCreateDetails: false,
  });
  const overlay = document.getElementById("playbookSanitizeOverlay");
  if (!overlay?.classList.contains("visible") || _sanitizeFieldKey !== "relatedPlays") return;
  _renderSanitizePicker();
  _renderSanitizeList();
  const button = overlay.querySelector(`[data-action="openSanitizePlayRelation"][data-arg="${kind}:${idx}"]`);
  (button || document.getElementById("playbookSanitizeField")).focus({ preventScroll: true });
}

function _sanitizeStandardizeCompare(value) {
  if (typeof normalizePlayCompareValue === "function") {
    return normalizePlayCompareValue(value);
  }
  return _sanitizeComparableValue(value).compact;
}

function _sanitizeCanStandardizeField(def) {
  return Boolean(def && def.type !== "boolean" && (def.type !== "select" || def.canAddNew));
}

function _sanitizeStandardizeGroups(def, entries) {
  if (!_sanitizeCanStandardizeField(def)) return [];
  const groups = new Map();
  entries.forEach((entry) => {
    const value = _sanitizeDisplayValue(entry.play?.[def.key]);
    if (!value) return;
    const compareKey = _sanitizeStandardizeCompare(value);
    if (!compareKey) return;
    if (!groups.has(compareKey)) {
      groups.set(compareKey, {
        compareKey,
        total: 0,
        variants: new Map(),
      });
    }
    const group = groups.get(compareKey);
    group.total += 1;
    if (!group.variants.has(value)) {
      group.variants.set(value, { value, count: 0, items: [] });
    }
    const variant = group.variants.get(value);
    variant.count += 1;
    variant.items.push(entry);
  });

  return Array.from(groups.values())
    .map((group) => {
      const variants = Array.from(group.variants.values())
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      const target = variants[0]?.value || "";
      const changeCount = variants
        .filter((variant) => variant.value !== target)
        .reduce((sum, variant) => sum + variant.count, 0);
      return { ...group, variants, target, changeCount };
    })
    .filter((group) => group.variants.length > 1 && group.changeCount > 0)
    .sort((a, b) => b.changeCount - a.changeCount || b.total - a.total || a.target.localeCompare(b.target));
}

function _sanitizeStandardizeTargetFor(index) {
  const targetEl = document.getElementById(`pbSanitizeStandardizeTarget-${index}`);
  return _sanitizeDisplayValue(targetEl?.value || "");
}

function _sanitizeStandardizeChangeCount(group, target) {
  return group.variants
    .filter((variant) => variant.value !== target)
    .reduce((sum, variant) => sum + variant.count, 0);
}

function _renderSanitizeStandardizePanel(def, entries) {
  const groups = _sanitizeStandardizeGroups(def, entries).slice(0, 5);
  if (!groups.length) return "";
  const rows = groups.map((group, index) => {
    const target = group.target;
    const changeCount = _sanitizeStandardizeChangeCount(group, target);
    const variantChips = group.variants
      .map((variant) =>
        `<span class="pb-sanitize-standardize-chip"><strong>${escapeHtml(variant.value)}</strong><em>${variant.count}</em></span>`
      )
      .join("");
    const options = group.variants
      .map((variant) => `<option value="${escapeHtml(variant.value)}" ${variant.value === target ? "selected" : ""}>${escapeHtml(variant.value)} (${variant.count})</option>`)
      .join("");
    return `
      <div class="pb-sanitize-standardize-row" data-standardize-index="${index}">
        <div class="pb-sanitize-standardize-main">
          <strong>${escapeHtml(target)}</strong>
          <span>${group.variants.length} variants · ${group.total} rows</span>
          <div class="pb-sanitize-standardize-values">${variantChips}</div>
        </div>
        <div class="pb-sanitize-standardize-action">
          <label for="pbSanitizeStandardizeTarget-${index}">Standard</label>
          <select id="pbSanitizeStandardizeTarget-${index}" data-standardize-target="${index}">
            ${options}
          </select>
          <span id="pbSanitizeStandardizePreview-${index}">${changeCount} row${changeCount === 1 ? "" : "s"} will change.</span>
          <button type="button" class="btn btn-sm btn-primary"
            data-action="applySanitizeStandardizeGroup" data-arg="${index}" ${changeCount ? "" : "disabled"}>Apply</button>
        </div>
      </div>`;
  }).join("");
  return `
    <div class="pb-sanitize-standardize-panel">
      <div class="pb-sanitize-standardize-head">
        <div>
          <strong>Standardize ${escapeHtml(def.label)}</strong>
          <span>Review canonical matches before applying the most common readable value.</span>
        </div>
      </div>
      ${rows}
    </div>`;
}

function _bindSanitizeStandardizeHandlers(scope) {
  scope.querySelectorAll("[data-standardize-target]").forEach((targetEl) => {
    targetEl.addEventListener("change", () => {
      const index = parseInt(targetEl.dataset.standardizeTarget, 10);
      if (!Number.isInteger(index)) return;
      const def = _sanitizeFieldDef(_sanitizeFieldKey);
      const groups = _sanitizeStandardizeGroups(def, _sanitizeSourceEntries());
      const group = groups[index];
      if (!group) return;
      const target = _sanitizeDisplayValue(targetEl.value || "");
      const changeCount = _sanitizeStandardizeChangeCount(group, target);
      const preview = document.getElementById(`pbSanitizeStandardizePreview-${index}`);
      if (preview) {
        preview.textContent = `${changeCount} row${changeCount === 1 ? "" : "s"} will change.`;
      }
      const row = targetEl.closest(".pb-sanitize-standardize-row");
      const button = row?.querySelector('[data-action="applySanitizeStandardizeGroup"]');
      if (button) button.disabled = changeCount === 0;
    });
  });
}

function _sanitizeRestoreActionFocus(hadFocus, selector) {
  if (!hadFocus || document.activeElement !== document.body) return;
  const overlay = document.querySelector("#playbookSanitizeOverlay.visible");
  const target = selector || (_sanitizeNeedsReview
    ? "#playbookSanitizeReviewDownload"
    : '.custom-modal-actions [data-action="closePlaybookSanitize"]');
  overlay?.querySelector(target)?.focus();
}

async function applySanitizeStandardizeGroup(indexStr) {
  if (!await _sanitizeFlushBeforeAction()) return;
  const index = parseInt(indexStr, 10);
  if (!Number.isInteger(index)) return;
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  const entries = _sanitizeSourceEntries();
  const groups = _sanitizeStandardizeGroups(def, entries);
  const group = groups[index];
  if (!group) return;
  const target = _sanitizeStandardizeTargetFor(index) || group.target;
  if (!target) return;
  const changes = entries.filter(({ play }) => {
    const value = _sanitizeDisplayValue(play?.[def.key]);
    return value && _sanitizeStandardizeCompare(value) === group.compareKey && value !== target;
  });
  if (!changes.length) {
    showToast("Nothing to standardize", { duration: 1800, type: "info" });
    return;
  }
  const variants = group.variants
    .filter((variant) => variant.value !== target)
    .map((variant) => `${variant.value} (${variant.count})`)
    .join(", ");
  const confirmation = _sanitizeConfirmationSnapshot();
  if (!confirmation) return;
  const ok = await showConfirm(
    `Update ${changes.length} ${changes.length === 1 ? "row" : "rows"} so ${escapeHtml(def.label)} becomes <strong>${escapeHtml(target)}</strong>?<br><br><small>Changing: ${escapeHtml(variants)}</small>`,
    {
      title: "Standardize Field",
      icon: "🧹",
      confirmText: "Apply Standard",
    },
  );
  if (!ok) return;
  if (!_sanitizeConfirmationUnchanged(confirmation)) {
    showToast("The playbook changed during confirmation. Review the cleanup and try again.", { type: "error", duration: 7000 });
    return;
  }
  const hadFocus = document.activeElement?.matches(`[data-action="applySanitizeStandardizeGroup"][data-arg="${index}"]`);
  if (!_sanitizeBeginPending()) return;
  changes.forEach(({ play }) => {
    setPlayFieldPreservingRosterIdentity(play, def.key, target);
  });
  _sanitizeInvalidateVocab();
  if (!_sanitizeRecordMutation() || !await _persistSanitizeChanges({ captureActive: false })) {
    _sanitizeRestoreActionFocus(hadFocus);
    return;
  }
  showToast(`Standardized ${changes.length} ${changes.length === 1 ? "row" : "rows"}`, {
    duration: 2200,
    type: "success",
  });
  _renderSanitizePicker();
  _renderSanitizeList();
  _sanitizeRestoreActionFocus(hadFocus, "#playbookSanitizeField");
}

function _sanitizeFocusCounts(def, entries) {
  const focusValues = _sanitizeFocusValues();
  const counts = new Map(focusValues.map((value) => [value, 0]));
  entries.forEach(({ play }) => {
    const value = _sanitizeDisplayValue(play?.[def.key]);
    if (counts.has(value)) counts.set(value, counts.get(value) + 1);
  });
  return Array.from(counts.entries())
    .map(([value, count]) => ({ value, count }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function _renderSanitizeFocusPanel(def, entries) {
  const counts = _sanitizeFocusCounts(def, entries);
  const fallbackValues = _sanitizeFocusValues().map((value) => ({ value, count: 0 }));
  const target = _sanitizeFocus?.target || counts[0]?.value || fallbackValues[0]?.value || "";
  const focusSet = new Set(_sanitizeFocusValues());
  const changeCount = entries.filter(({ play }) => {
    const value = _sanitizeDisplayValue(play?.[def.key]);
    return focusSet.has(value) && value !== target;
  }).length;
  const chips = (counts.length ? counts : fallbackValues)
    .map((item) => `<span class="pb-sanitize-focus-chip"><strong>${escapeHtml(item.value)}</strong><em>${item.count}</em></span>`)
    .join("");
  const options = (counts.length ? counts : fallbackValues)
    .map((item) => `<option value="${escapeHtml(item.value)}" ${item.value === target ? "selected" : ""}>${escapeHtml(item.value)} (${item.count})</option>`)
    .join("");
  return `
    <div class="pb-sanitize-focus-panel">
      <div class="pb-sanitize-focus-head">
        <div>
          <strong>Focused cleanup: ${escapeHtml(def.label)}</strong>
          <span>Review these variants before merging.</span>
        </div>
        <button type="button" class="btn btn-xs btn-secondary" data-action="clearSanitizeFocus">Show All</button>
      </div>
      <div class="pb-sanitize-focus-values">${chips}</div>
      <div class="pb-sanitize-merge-preview">
        <label for="pbSanitizeMergeTarget">Merge to</label>
        <select id="pbSanitizeMergeTarget">${options}</select>
        <span id="pbSanitizeMergePreview">${changeCount} row${changeCount === 1 ? "" : "s"} will change.</span>
        <button type="button" class="btn btn-sm btn-primary" data-action="applySanitizeFocusedMerge" ${changeCount ? "" : "disabled"}>Apply Merge</button>
      </div>
    </div>`;
}

function _sanitizeFocusedMergeChangeCount(def, target) {
  const focusSet = new Set(_sanitizeFocusValues());
  const entries = _sanitizeSourceEntries().filter((entry) => _sanitizeEntryMatchesFocus(entry, def));
  return entries.filter(({ play }) => {
    const value = _sanitizeDisplayValue(play?.[def.key]);
    return focusSet.has(value) && value !== target;
  }).length;
}

function _bindSanitizeFocusHandlers() {
  const targetEl = document.getElementById("pbSanitizeMergeTarget");
  if (!targetEl) return;
  targetEl.addEventListener("change", () => {
    const def = _sanitizeFieldDef(_sanitizeFieldKey);
    const target = _sanitizeDisplayValue(targetEl.value || "");
    if (_sanitizeFocus) _sanitizeFocus.target = target;
    const changeCount = _sanitizeFocusedMergeChangeCount(def, target);
    const preview = document.getElementById("pbSanitizeMergePreview");
    if (preview) {
      preview.textContent = `${changeCount} row${changeCount === 1 ? "" : "s"} will change.`;
    }
    const button = document.querySelector('[data-action="applySanitizeFocusedMerge"]');
    if (button) button.disabled = changeCount === 0;
  });
}

async function clearSanitizeFocus() {
  const showAll = '[data-action="clearSanitizeFocus"]';
  const hadFocus = document.activeElement?.matches(showAll);
  if (hasUnsavedPlaybookCleanup() && !await _sanitizeFlushBeforeAction()) {
    _sanitizeRestoreActionFocus(hadFocus, _sanitizeNeedsReview ? undefined : showAll);
    return;
  }
  _sanitizeClearFocus();
  _renderSanitizePicker();
  _renderSanitizeList();
  _sanitizeRestoreActionFocus(hadFocus, "#playbookSanitizeField");
}

async function applySanitizeFocusedMerge() {
  if (!await _sanitizeFlushBeforeAction()) return;
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  if (!_sanitizeFocusAppliesTo(def)) return;
  const targetEl = document.getElementById("pbSanitizeMergeTarget");
  const target = _sanitizeDisplayValue(targetEl?.value || "");
  if (!target) return;
  const focusSet = new Set(_sanitizeFocusValues());
  const entries = _sanitizeSourceEntries().filter((entry) => _sanitizeEntryMatchesFocus(entry, def));
  const changes = entries.filter(({ play }) => {
    const value = _sanitizeDisplayValue(play?.[def.key]);
    return focusSet.has(value) && value !== target;
  });
  if (!changes.length) {
    showToast("Nothing to merge", { duration: 1800, type: "info" });
    return;
  }
  const confirmation = _sanitizeConfirmationSnapshot();
  if (!confirmation) return;
  const ok = await showConfirm(
    `Update ${changes.length} ${changes.length === 1 ? "row" : "rows"} so ${escapeHtml(def.label)} becomes <strong>${escapeHtml(target)}</strong>?`,
    {
      title: "Apply Cleanup Merge",
      icon: "🧹",
      confirmText: "Apply Merge",
    },
  );
  if (!ok) return;
  if (!_sanitizeConfirmationUnchanged(confirmation)) {
    showToast("The playbook changed during confirmation. Review the cleanup and try again.", { type: "error", duration: 7000 });
    return;
  }
  const hadFocus = document.activeElement?.matches('[data-action="applySanitizeFocusedMerge"]');
  if (!_sanitizeBeginPending()) return;
  changes.forEach(({ play }) => {
    setPlayFieldPreservingRosterIdentity(play, def.key, target);
  });
  _sanitizeInvalidateVocab();
  if (!_sanitizeRecordMutation() || !await _persistSanitizeChanges({ captureActive: false })) {
    _sanitizeRestoreActionFocus(hadFocus);
    return;
  }
  showToast(`Merged ${changes.length} ${changes.length === 1 ? "row" : "rows"}`, {
    duration: 2200,
    type: "success",
  });
  _renderSanitizePicker();
  _renderSanitizeList();
  _sanitizeRestoreActionFocus(hadFocus, '[data-action="clearSanitizeFocus"]');
}

function _bindSanitizeRowHandlers(scope) {
  const inputs = scope.querySelectorAll(".pb-sanitize-input");
  inputs.forEach((input) => {
    input.addEventListener("change", (e) => _commitSanitizeInput(e.target));
    input.addEventListener("blur", (e) => _commitSanitizeInput(e.target));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        _commitSanitizeInput(e.target);
        _focusNextSanitizeInput(e.target);
      }
    });
  });
}

function _commitSanitizeInput(el) {
  if (!el) return;
  const masterIdx = parseInt(el.dataset.masterIdx, 10);
  if (!Number.isFinite(masterIdx) || !plays[masterIdx]) return;
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  const play = plays[masterIdx];

  // Boolean fields: convert "true"/"false"/"" → true/false/delete
  if (def.type === "boolean") {
    const raw = String(el.value || "");
    const previous = play[def.key];
    let next;
    if (raw === "true") next = true;
    else if (raw === "false") next = false;
    else next = undefined;
    if (next === previous || (next === undefined && typeof previous !== "boolean")) return;
    if (!_sanitizeBeginPending()) return;
    if (next === undefined) delete play[def.key];
    else play[def.key] = next;

    const row = el.closest(".pb-sanitize-row");
    if (row) {
      if (typeof play[def.key] === "boolean") row.classList.add("is-filled");
      else row.classList.remove("is-filled");
    }

    if (_sanitizeRecordMutation()) _sanitizeSchedulePersist();

    if (_sanitizeHideCompleted && typeof play[def.key] === "boolean" && row) {
      setTimeout(() => {
        if (row.isConnected && _sanitizeHideCompleted && !_sanitizeNeedsReview) {
          const status = document.getElementById("playbookSanitizeStatus");
          const def2 = _sanitizeFieldDef(_sanitizeFieldKey);
          const sourceEntries = _sanitizeSourceEntries();
          const missingCount = sourceEntries.filter(({ play: sourcePlay }) => _sanitizeIsEmpty(sourcePlay, def2.key)).length;
          if (status) status.textContent = `${missingCount} of ${sourceEntries.length} ${_sanitizeScopeLabel()} missing ${def2.label}`;
          row.classList.add("is-removing");
          setTimeout(() => {
            if (!_sanitizeHideCompleted || _sanitizeNeedsReview || !row.isConnected) return;
            if (row.parentNode) row.parentNode.removeChild(row);
            const body = document.getElementById("playbookSanitizeBody");
            if (body && !body.querySelector(".pb-sanitize-row")) _renderSanitizeList();
          }, 200);
        }
      }, 300);
    }
    return;
  }

  const previous = String(play[def.key] ?? "").trim();
  const value = _sanitizeInputValue(el, previous);

  // Always re-render suggestions: a typed value that's new gets a typo
  // warning; an exact match clears any prior warning.
  if (def.type !== "select" || def.canAddNew) {
    _renderSanitizeSuggestions(masterIdx, value, def);
  }

  if (value === previous) return;
  if (!_sanitizeBeginPending()) return;
  setPlayFieldPreservingRosterIdentity(play, def.key, value);
  _updateSanitizeKeyPlayers(play, masterIdx);
  _sanitizeInvalidateVocab();

  // Update row visual state
  const row = el.closest(".pb-sanitize-row");
  if (row) {
    if (value) row.classList.add("is-filled");
    else row.classList.remove("is-filled");
  }

  // Debounced persist + filter cache invalidation
  if (_sanitizeRecordMutation()) _sanitizeSchedulePersist();

  // If hide-completed is on AND there are no suggestions to review, fade +
  // remove the row after a brief delay so the user gets visual confirmation.
  // If suggestions are showing, we let the user resolve them first.
  const suggestEl = document.getElementById(`pbSanitizeSuggest-${masterIdx}`);
  const hasSuggestions = suggestEl && !suggestEl.hidden;
  if (_sanitizeHideCompleted && !_sanitizeBucketViewActive(def) && value && row && !hasSuggestions) {
    setTimeout(() => {
      if (row.isConnected && _sanitizeHideCompleted && !_sanitizeNeedsReview) {
        const status = document.getElementById("playbookSanitizeStatus");
        const def2 = _sanitizeFieldDef(_sanitizeFieldKey);
        const sourceEntries = _sanitizeSourceEntries();
        const missingCount = sourceEntries.filter(({ play: sourcePlay }) => _sanitizeIsEmpty(sourcePlay, def2.key)).length;
        if (status) status.textContent = `${missingCount} of ${sourceEntries.length} ${_sanitizeScopeLabel()} missing ${def2.label}`;
        row.classList.add("is-removing");
        setTimeout(() => {
          if (!_sanitizeHideCompleted || _sanitizeNeedsReview || !row.isConnected) return;
          if (row.parentNode) row.parentNode.removeChild(row);
          const body = document.getElementById("playbookSanitizeBody");
          if (body && !body.querySelector(".pb-sanitize-row")) _renderSanitizeList();
        }, 200);
      }
    }, 400);
  }
}

/**
 * Render typo / similar-value suggestions under a row's input. Empty value
 * or exact-vocab-match clears the slot. Suggestions are clickable chips.
 */
function _renderSanitizeSuggestions(masterIdx, value, def) {
  const slot = document.getElementById(`pbSanitizeSuggest-${masterIdx}`);
  if (!slot) return;
  const v = String(value || "").trim();
  if (!v) {
    slot.hidden = true;
    slot.innerHTML = "";
    return;
  }
  const vocab = _sanitizeVocab(def);
  // If value already exists in vocab (exact, case-sensitive), no suggestion.
  if (vocab.includes(v)) {
    slot.hidden = true;
    slot.innerHTML = "";
    return;
  }
  // Case-insensitive exact match → offer the canonical capitalization.
  const ciExact = vocab.find((c) => c.toLowerCase() === v.toLowerCase());
  if (ciExact) {
    slot.hidden = false;
    slot.innerHTML = `
      <span class="pb-sanitize-suggest-label">Did you mean</span>
      <button type="button" class="pb-sanitize-suggest-chip"
        data-action="applySanitizeSuggestion" data-arg="${escapeAttrIfAvailable(masterIdx + "|" + ciExact)}"
        title="Apply existing capitalization">${escapeHtml(ciExact)}</button>
      <span class="pb-sanitize-suggest-hint">(matches existing capitalization)</span>`;
    return;
  }
  const similar = _sanitizeFindSimilar(v, vocab);
  if (similar.length === 0) {
    // Brand-new value with no fuzzy matches. Show a subtle "NEW" badge so
    // user is aware they're introducing a new value.
    slot.hidden = false;
    slot.innerHTML = `
      <span class="pb-sanitize-suggest-new">✨ New value added to vocabulary</span>`;
    return;
  }
  slot.hidden = false;
  const chips = similar.map((c) =>
    `<button type="button" class="pb-sanitize-suggest-chip"
      data-action="applySanitizeSuggestion" data-arg="${escapeAttrIfAvailable(masterIdx + "|" + c)}"
      title="Use existing value">${escapeHtml(c)}</button>`
  ).join("");
  slot.innerHTML = `
    <span class="pb-sanitize-suggest-label">⚠️ Similar existing values:</span>
    ${chips}
    <button type="button" class="pb-sanitize-suggest-keep"
      data-action="keepSanitizeNewValue" data-arg="${masterIdx}"
      title="Keep what I typed">Keep “${escapeHtml(v)}”</button>`;
}

function escapeAttrIfAvailable(s) {
  // Reuse global escapeAttr if defined, else fall back to escapeHtml.
  if (typeof escapeAttr === "function") return escapeAttr(s);
  return escapeHtml(String(s));
}

async function applySanitizeSuggestion(arg) {
  const sep = String(arg || "").indexOf("|");
  if (sep < 0) return;
  const masterIdx = parseInt(String(arg).slice(0, sep), 10);
  const value = String(arg).slice(sep + 1);
  if (!Number.isFinite(masterIdx) || !plays[masterIdx]) return;
  const def = _sanitizeFieldDef(_sanitizeFieldKey);
  if (!_sanitizeBeginPending()) return;
  const input = document.getElementById(`pbSanitizeInput-${masterIdx}`);
  if (input) input.value = value;
  setPlayFieldPreservingRosterIdentity(plays[masterIdx], def.key, value);
  _updateSanitizeKeyPlayers(plays[masterIdx], masterIdx);
  _sanitizeInvalidateVocab();
  const slot = document.getElementById(`pbSanitizeSuggest-${masterIdx}`);
  if (slot) { slot.hidden = true; slot.innerHTML = ""; }
  // Persist immediately on explicit suggestion accept.
  if (!_sanitizeRecordMutation() || !await _persistSanitizeChanges()) return;
  _renderSanitizePicker();
  // If hide-completed is on, remove the row.
  const row = document.querySelector(`.pb-sanitize-row[data-master-idx="${masterIdx}"]`);
  if (_sanitizeHideCompleted && row) {
    row.classList.add("is-removing");
    setTimeout(() => {
      if (!_sanitizeHideCompleted || _sanitizeNeedsReview || !row.isConnected) return;
      if (row.parentNode) row.parentNode.removeChild(row);
      const body = document.getElementById("playbookSanitizeBody");
      if (body && !body.querySelector(".pb-sanitize-row")) _renderSanitizeList();
    }, 200);
  }
}

function keepSanitizeNewValue(masterIdxStr) {
  const masterIdx = parseInt(masterIdxStr, 10);
  const slot = document.getElementById(`pbSanitizeSuggest-${masterIdx}`);
  if (slot) { slot.hidden = true; slot.innerHTML = ""; }
  // Trigger the hide-completed removal flow if applicable.
  const row = document.querySelector(`.pb-sanitize-row[data-master-idx="${masterIdx}"]`);
  if (_sanitizeHideCompleted && row) {
    row.classList.add("is-removing");
    setTimeout(() => {
      if (!_sanitizeHideCompleted || _sanitizeNeedsReview || !row.isConnected) return;
      if (row.parentNode) row.parentNode.removeChild(row);
      const body = document.getElementById("playbookSanitizeBody");
      if (body && !body.querySelector(".pb-sanitize-row")) _renderSanitizeList();
    }, 200);
  }
}

function _focusNextSanitizeInput(currentEl) {
  const inputs = Array.from(document.querySelectorAll("#playbookSanitizeBody .pb-sanitize-input"));
  const idx = inputs.indexOf(currentEl);
  if (idx < 0) return;
  for (let i = idx + 1; i < inputs.length; i += 1) {
    const next = inputs[i];
    const value = String(next.value || "").trim();
    if (!value) {
      try { next.focus(); } catch (_e) { /* ignore */ }
      if (typeof next.select === "function") {
        try { next.select(); } catch (_e) { /* ignore */ }
      }
      return;
    }
  }
  // Wrap around
  for (let i = 0; i < idx; i += 1) {
    const next = inputs[i];
    const value = String(next.value || "").trim();
    if (!value) {
      try { next.focus(); } catch (_e) { /* ignore */ }
      return;
    }
  }
}

async function openPlayEditorFromSanitize(masterIdxStr) {
  if (!await _sanitizeFlushBeforeAction()) return;
  const masterIdx = parseInt(masterIdxStr, 10);
  const play = plays[masterIdx];
  if (!play || typeof openPlayEditorForPlay !== "function") return;

  const sanitizeOverlay = document.getElementById("playbookSanitizeOverlay");
  const sanitizeWasVisible = sanitizeOverlay && sanitizeOverlay.classList.contains("visible");
  const editButton = sanitizeOverlay?.querySelector(
    `[data-action="openPlayEditorFromSanitize"][data-arg="${masterIdx}"]`,
  );
  if (sanitizeWasVisible) sanitizeOverlay.classList.remove("visible");

  openPlayEditorForPlay(play, { nestedLayer: Boolean(sanitizeWasVisible) });
  const editorOverlay = document.getElementById("playEditorOverlay");
  if (sanitizeWasVisible && !editorOverlay?.classList.contains("visible")) {
    sanitizeOverlay.classList.add("visible");
    editButton?.focus({ preventScroll: true });
    return;
  }
  if (sanitizeWasVisible && !window.closePlayEditor.__sanitizeWrapped) {
    const originalClose = window.closePlayEditor;
    const wrapped = function sanitizePatchedClosePlayEditor(options = {}) {
      const result = originalClose.call(this, { ...options, returnFocus: false });
      if (editorOverlay.classList.contains("visible")) return result;
      window.closePlayEditor = originalClose;
      sanitizeOverlay.classList.add("visible");
      _renderSanitizePicker();
      _renderSanitizeList();
      const restoredEditButton = sanitizeOverlay.querySelector(
        `[data-action="openPlayEditorFromSanitize"][data-arg="${masterIdx}"]`,
      );
      openLayer(sanitizeOverlay, {
        id: "playbookSanitizeOverlay",
        exclusive: false,
        initialFocus: restoredEditButton || sanitizeOverlay.querySelector(".pb-sanitize-close-btn"),
      });
      return result;
    };
    wrapped.__sanitizeWrapped = true;
    window.closePlayEditor = wrapped;
  }
}
