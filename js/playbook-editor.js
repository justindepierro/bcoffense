/** Index into master `plays` array of the play being edited, or -1 for new */
let _editingMasterIdx = -1;
let _pendingPlayEditorImage = null;
let _pendingPlayEditorClips = [];
let _playEditorSaving = false;
let _playEditorPreparingMedia = false;
let _playEditorMediaGeneration = 0;
let _playEditorBaseSnapshot = null;
let _playEditorBaseSession = null;
let _playEditorFormSnapshot = null;
let _playEditorOpponent = "";
let _playEditorRowOrigin = null;

/** Responsibility position columns, derived from the Team Settings roster positions. */
const RESP_POSITIONS = TEAM_ROSTER_POSITION_OPTIONS.map((option) => ({
  key: `resp${option.value}`,
  label: option.value,
}));
// Retired position columns. Shown only when a play already has text in them.
const LEGACY_RESP_POSITIONS = [
  { key: "respT", label: "T" },
  { key: "respRB", label: "RB" },
  { key: "respQB", label: "QB" },
];
// A rule template deliberately excludes the play call, media, and lineup
// assignments.  A coach can borrow the teaching from a similar play without
// accidentally changing either play's identity or the source play itself.
const PLAY_RULE_INHERIT_FIELDS = [
  ...RESP_POSITIONS.map((pos) => pos.key),
  ...LEGACY_RESP_POSITIONS.map((pos) => pos.key),
  "respNotes",
  "playerNotes",
];
/** Index into `filteredPlays` of the play being edited, for prev/next nav */
let _editingFilteredIdx = -1;
// "base" is the existing canonical play. Variant selection is editor-local
// until Save so opening the editor never changes a play's active personnel.
let _editingPersonnelVariantId = "base";
let _pendingPlayEditorPersonnelVariants = null;
// A play that has not been saved has no id to link, so its related plays are
// collected here and written atomically with the play on Save.
let _pendingPlayEditorRelations = null;

// When the editor opens from a practice script, left/right follows the script
// order instead of the entire filtered playbook. Store script indexes (rather
// than copied play objects) so a save can refresh the script row in place.
let _editingScriptNavIndexes = [];
let _editingScriptNavPosition = -1;

function _resetPlayEditorNavigation() {
  _editingScriptNavIndexes = [];
  _editingScriptNavPosition = -1;
}

function _getEditingPersonnelVariant(play) {
  if (typeof getPlayPersonnelVariant !== "function") return null;
  return getPlayPersonnelVariant(play, _editingPersonnelVariantId);
}

function _getPlayEditorVariantSource(play) {
  if (!play || !Array.isArray(_pendingPlayEditorPersonnelVariants)) return play;
  return { ...play, personnelVariants: _pendingPlayEditorPersonnelVariants };
}

function _setPendingPlayEditorPersonnelVariants(variants) {
  _pendingPlayEditorPersonnelVariants = Array.isArray(variants)
    ? JSON.parse(JSON.stringify(variants))
    : [];
}

function _getPlayEditorEffectivePlay(play) {
  if (_editingPersonnelVariantId === "base" || typeof getEffectivePlayVariant !== "function") {
    return play;
  }
  return getEffectivePlayVariant(play, _editingPersonnelVariantId) || play;
}

function _renderPlayEditorPersonnelVariants(play, isNew) {
  if (isNew) {
    return `<div class="pb-editor-section pb-editor-personnel-variants">
      <div class="pb-editor-section-title">Personnel variants</div>
      <p class="pb-editor-hint">Save this new play first, then add approved personnel variants.</p>
    </div>`;
  }
  const options = typeof getPlayPersonnelOptions === "function"
    ? getPlayPersonnelOptions(play)
    : [{ id: "base", personnel: play.personnel || "", isBase: true }];
  const selected = _getEditingPersonnelVariant(play) || options[0];
  const choiceHtml = options.map((option) => {
    const active = option.id === _editingPersonnelVariantId;
    const marker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(option.personnel) : "";
    return `<button type="button" class="pb-personnel-variant-choice${active ? " is-active" : ""}"
      data-personnel-variant-id="${escapeHtml(option.id)}" aria-pressed="${active ? "true" : "false"}">
      <span>${escapeHtml(marker || "●")} ${escapeHtml(option.personnel || "Primary")}</span>
      <small>${option.isBase ? "Base" : "Variant"}</small>
    </button>`;
  }).join("");
  const context = selected?.isBase
    ? "Editing base play — changes apply to every inherited variant unless that variant overrides the field."
    : `Editing ${escapeHtml(selected?.personnel || "variant")} variant — inherited values are marked. Fields that cannot be customized are read-only; edit them on the base play.`;
  return `<div class="pb-editor-section pb-editor-personnel-variants${selected?.isBase ? "" : " is-variant-editing"}">
    <div class="pb-editor-section-title">Personnel variants</div>
    <p class="pb-editor-hint pb-personnel-variant-context">${context}</p>
    <div class="pb-personnel-variant-choices" role="group" aria-label="Edit personnel version">${choiceHtml}</div>
    <div class="pb-personnel-variant-actions">
      <button type="button" class="btn btn-sm btn-secondary" data-action="addPlayPersonnelVariant">＋ Add personnel</button>
      ${selected && !selected.isBase ? `<button type="button" class="btn btn-sm btn-secondary" data-action="renamePlayPersonnelVariant">Rename</button>
      <button type="button" class="btn btn-sm btn-secondary" data-action="resetPlayPersonnelVariantOverrides">Reset to base</button>
      <button type="button" class="btn btn-sm btn-danger" data-action="removePlayPersonnelVariant">Remove variant</button>` : ""}
    </div>
  </div>`;
}

function _getPlayEditorPersonnelChoices(play) {
  const packages = typeof getTeamPersonnelPackages === "function"
    ? getTeamPersonnelPackages()
    : [];
  const choices = packages
    .map((pkg) => String(pkg?.personnel || "").trim())
    .filter(Boolean);
  const existing = typeof getPlayPersonnelOptions === "function"
    ? getPlayPersonnelOptions(play).map((option) => option.personnel)
    : [play?.personnel];
  const existingSet = new Set(existing.map((value) => String(value || "").trim().toLowerCase()));
  return [...new Set(choices)]
    .filter((value) => !existingSet.has(value.toLowerCase()))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

function choosePlayPersonnelVariant(play, trigger) {
  return new Promise((resolve) => {
    const choices = _getPlayEditorPersonnelChoices(play);
    const overlay = document.createElement("div");
    overlay.id = "pbPersonnelVariantPickerOverlay";
    // The shared modal system is visible-only. "show" is a legacy class used
    // by a different overlay family and leaves this picker fully hidden.
    overlay.className = "custom-modal-overlay visible pb-personnel-picker-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Choose personnel variant");
    const choiceHtml = choices.length
      ? choices.map((personnel) => {
        const marker = typeof getPersonnelEmoji === "function" ? getPersonnelEmoji(personnel) : "";
        return `<button type="button" class="pb-personnel-picker-choice" data-personnel="${escapeHtml(personnel)}">${escapeHtml(marker || "●")} ${escapeHtml(personnel)}</button>`;
      }).join("")
      : `<p class="pb-editor-hint">No unused team personnel packages yet. Add a custom label below.</p>`;
    overlay.innerHTML = `<div class="custom-modal pb-personnel-picker" role="document">
      <div class="custom-modal-header"><h2 class="custom-modal-title">Choose Personnel Variant</h2><button type="button" class="btn btn-sm modal-close" aria-label="Close">×</button></div>
      <div class="custom-modal-body">
        <p class="pb-editor-hint">Use an existing team package whenever possible. This keeps filtering, packages, and wristbands consistent.</p>
        <div class="pb-personnel-picker-grid">${choiceHtml}</div>
        <div class="pb-personnel-picker-custom"><label for="pbPersonnelVariantCustom">New personnel label</label><div><input id="pbPersonnelVariantCustom" type="text" maxlength="60" placeholder="Only if this is a new package" /><button type="button" class="btn btn-sm btn-secondary" data-action="custom">Add custom</button></div></div>
      </div>
      <div class="custom-modal-actions"><button type="button" class="btn" data-action="cancel">Cancel</button></div>
    </div>`;
    const finish = (value) => {
      closeLayer(overlay);
      overlay.remove();
      resolve(value || "");
    };
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay || event.target.closest(".modal-close") || event.target.closest('[data-action="cancel"]')) {
        finish("");
        return;
      }
      const choice = event.target.closest("[data-personnel]");
      if (choice) finish(choice.dataset.personnel || "");
      if (event.target.closest('[data-action="custom"]')) {
        finish(overlay.querySelector("#pbPersonnelVariantCustom")?.value || "");
      }
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.id === "pbPersonnelVariantCustom") {
        event.preventDefault();
        finish(event.target.value || "");
      }
    });
    document.body.appendChild(overlay);
    openLayer(overlay, {
      id: "pbPersonnelVariantPickerOverlay",
      scrollElement: overlay.querySelector(".custom-modal-body"),
      blocking: true,
      exclusive: false,
      initialFocus: overlay.querySelector("#pbPersonnelVariantCustom"),
      returnFocus: trigger,
      onEscape: () => finish(""),
    });
  });
}

function _renderPlayEditorVariant(play, focusTarget = ".pb-personnel-variant-choice.is-active") {
  _populateEditorForm(play, false);
  focusLayerElement(document.querySelector(`#playEditorBody ${focusTarget}`));
}

async function addPlayPersonnelVariant(trigger) {
  if (!_playEditorVariantActionReady()) return;
  const basePlay = plays?.[_editingMasterIdx];
  const play = _getPlayEditorVariantSource(basePlay);
  if (!play) {
    showToast("Could not find the source play for this editor session. Close and reopen the play, then try again.", { type: "error", duration: 4200 });
    return;
  }
  const context = _playEditorVariantActionContext(basePlay);
  const value = await choosePlayPersonnelVariant(play, trigger);
  if (!value) return;
  if (!_playEditorVariantActionIsCurrent(context)) return;
  const personnel = typeof normalizePersonnelVariantText === "function"
    ? normalizePersonnelVariantText(value)
    : String(value || "").trim();
  if (!personnel) return;
  const options = typeof getPlayPersonnelOptions === "function" ? getPlayPersonnelOptions(play) : [];
  if (options.some((option) => option.personnel.toLowerCase() === personnel.toLowerCase())) {
    showToast(`${personnel} is already approved for this play.`, { type: "warning" });
    return;
  }
  // A deliberately entered personnel label is a team vocabulary decision,
  // not disposable text on this one play. Persist it before staging the
  // variant so it is immediately available to every personnel-aware tool.
  let addedTeamPackage;
  try {
    addedTeamPackage = ensureTeamPersonnelPackage(personnel);
  } catch (error) {
    console.error("Could not confirm the personnel package save:", error);
    showToast("Could not confirm the team personnel package was saved. Review Team Settings before trying again; the play variant was not added.", { type: "error", duration: 8000 });
    return;
  }
  const variants = Array.isArray(play.personnelVariants) ? [...play.personnelVariants] : [];
  variants.push({ personnel, overrides: {} });
  const staged = { ...basePlay, personnelVariants: variants };
  if (typeof normalizePlayPersonnelVariants === "function") normalizePlayPersonnelVariants(staged);
  _setPendingPlayEditorPersonnelVariants(staged.personnelVariants);
  _editingPersonnelVariantId = staged.personnelVariants[staged.personnelVariants.length - 1]?.id || "base";
  _renderPlayEditorVariant(basePlay);
  const packageCopy = addedTeamPackage
    ? ` ${personnel} is now available across team personnel tools.`
    : "";
  showToast(`${personnel} was added as an approved variant. Save Play to keep it on this play.${packageCopy}`, {
    duration: 4200,
    type: "success",
  });
}

async function renamePlayPersonnelVariant(trigger) {
  if (!_playEditorVariantActionReady()) return;
  const basePlay = plays?.[_editingMasterIdx];
  const play = _getPlayEditorVariantSource(basePlay);
  const selected = _getEditingPersonnelVariant(play);
  if (!play || !selected || selected.isBase) return;
  const context = _playEditorVariantActionContext(basePlay);
  focusLayerElement(trigger);
  const value = await showPrompt("Rename this approved personnel variant.", selected.personnel, {
    title: "Rename Personnel Variant", iconName: "pencil",
  });
  if (!value) return;
  if (!_playEditorVariantActionIsCurrent(context)) return;
  const personnel = typeof normalizePersonnelVariantText === "function"
    ? normalizePersonnelVariantText(value)
    : String(value || "").trim();
  if (!personnel || personnel === selected.personnel) return;
  const options = typeof getPlayPersonnelOptions === "function" ? getPlayPersonnelOptions(play) : [];
  if (options.some((option) => option.id !== selected.id && option.personnel.toLowerCase() === personnel.toLowerCase())) {
    showToast(`${personnel} is already approved for this play.`, { type: "warning" });
    return;
  }
  const variants = play.personnelVariants.map((variant) =>
    variant.id === selected.id ? { ...variant, personnel } : variant,
  );
  const staged = { ...basePlay, personnelVariants: variants };
  if (typeof normalizePlayPersonnelVariants === "function") normalizePlayPersonnelVariants(staged);
  _setPendingPlayEditorPersonnelVariants(staged.personnelVariants);
  _renderPlayEditorVariant(basePlay, '[data-action="renamePlayPersonnelVariant"]');
}

async function removePlayPersonnelVariant(trigger) {
  if (!_playEditorVariantActionReady()) return;
  const basePlay = plays?.[_editingMasterIdx];
  const play = _getPlayEditorVariantSource(basePlay);
  const selected = _getEditingPersonnelVariant(play);
  if (!play || !selected || selected.isBase) return;
  const context = _playEditorVariantActionContext(basePlay);
  const confirmed = await showConfirm(
    `Remove <strong>${escapeHtml(selected.personnel)}</strong> as an approved variant? Base play data will not change.`,
    { title: "Remove Personnel Variant", iconName: "trash", confirmText: "Remove", danger: true, returnFocus: trigger },
  );
  if (!confirmed) return;
  if (!_playEditorVariantActionIsCurrent(context)) return;
  const variants = (play.personnelVariants || []).filter((variant) => variant.id !== selected.id);
  _setPendingPlayEditorPersonnelVariants(variants);
  _editingPersonnelVariantId = "base";
  _renderPlayEditorVariant(basePlay);
}

function resetPlayPersonnelVariantOverrides() {
  if (!_playEditorVariantActionReady()) return;
  const basePlay = plays?.[_editingMasterIdx];
  const play = _getPlayEditorVariantSource(basePlay);
  const selected = _getEditingPersonnelVariant(play);
  if (!basePlay || !selected || selected.isBase) return;
  const variants = play.personnelVariants.map((variant) =>
    variant.id === selected.id ? { ...variant, overrides: {} } : variant,
  );
  _setPendingPlayEditorPersonnelVariants(variants);
  _renderPlayEditorVariant(basePlay, '[data-action="resetPlayPersonnelVariantOverrides"]');
  showToast(`${selected.personnel} now inherits the base play.`, { duration: 1800, type: "success" });
}

// These editor actions are invoked by both the modal-local listener and the
// central action router. Keep that public boundary explicit: classic scripts
// do not guarantee every top-level declaration is visible through window in
// every browser execution mode.
window.addPlayPersonnelVariant = addPlayPersonnelVariant;
window.renamePlayPersonnelVariant = renamePlayPersonnelVariant;
window.removePlayPersonnelVariant = removePlayPersonnelVariant;
window.resetPlayPersonnelVariantOverrides = resetPlayPersonnelVariantOverrides;

function _hasScriptEditorNavigation() {
  return _editingScriptNavPosition >= 0 &&
    _editingScriptNavIndexes.length > 0 &&
    _editingScriptNavPosition < _editingScriptNavIndexes.length;
}

function _getScriptEditorNavigationIndexes() {
  if (!Array.isArray(script)) return [];
  return script.reduce((indexes, item, index) => {
    if (item && !item.isSeparator) indexes.push(index);
    return indexes;
  }, []);
}

// Script rows intentionally carry script-only overrides (personnel, prefix,
// notes, etc.). Those overrides must never decide which canonical play owns
// the editor or its media. Resolve by the preserved source ID first, then use
// object/content matching only for legacy rows that predate source identity.
function _resolvePlayEditorMasterIndex(play) {
  const source = resolveWorkflowPlay(play);
  return source ? plays.indexOf(source) : -1;
}

function _resetPendingPlayEditorMedia() {
  _playEditorMediaGeneration++;
  if (_pendingPlayEditorImage?.url) {
    try { URL.revokeObjectURL(_pendingPlayEditorImage.url); } catch (_err) { /* ignore */ }
  }
  _pendingPlayEditorImage = null;
  _pendingPlayEditorClips = [];
}

function _playEditorWaitForMedia() {
  if (!_playEditorPreparingMedia) return false;
  showToast("Wait for the selected media to finish preparing before leaving or saving this play.", {
    type: "warning", duration: 4000,
  });
  return true;
}

/**
 * Build a sorted, deduplicated option list from actual playbook values
 * for a given field key, seeded with defaults so the list is never empty.
 * Always includes "" (blank) as first option.
 */
function _editorOptions(key, defaults, extraKeys) {
  const set = new Set(defaults);
  if (typeof plays !== "undefined" && Array.isArray(plays)) {
    const keys = extraKeys || [key];
    plays.forEach((play) => {
      keys.forEach((fieldKey) => {
        const value = String(play[fieldKey] ?? "").trim();
        if (value) set.add(value);
      });
    });
  }
  const sorted = [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
  return ["", ...sorted];
}

const _TYPE_DEFAULTS = [
  "Run",
  "Pass",
  "RPO",
  "Screen",
  "Quick",
  "Play Action",
  "Play Pass",
  "Run Option",
  "Option",
  "Movement",
  "Drop",
  "Tricks",
];
const _HIT_CHART_DEFAULTS = [
  "Left Deep",
  "Left Seam",
  "Left Medium",
  "Left Short",
  "Left Curl",
  "Left Hook",
  "Left Flat",
  "Middle Hole",
  "Middle Hook",
  "Deep Post",
  "Right Deep",
  "Right Seam",
  "Right Medium",
  "Right Short",
  "Right Curl",
  "Right Hook",
  "Right Flat",
  "Inside Run Left",
  "Inside Run Right",
  "Inside Tackle Left",
  "Inside Tackle Right",
  "Off Tackle Left",
  "Off Tackle Right",
];

const PLAY_GROUP_FIELDS = [
  { key: "formationFamily", label: "Formation Type", defaults: ["Trips (3x1)", "Doubles (2x2)"] },
  { key: "playFamily", label: "Play Family" },
  { key: "playSubfamily", label: "Play Subfamily" },
  { key: "series", label: "Series" },
];

// Pre-shifts use the editor's tag input but never classify or identify a play.
const PRE_SHIFT_FIELD = { key: "preShifts", label: "Pre-Shift", wide: true };
const PLAY_EDITOR_TAG_FIELDS = [...PLAY_GROUP_FIELDS, PRE_SHIFT_FIELD];

// Keep the original storage key for saved playbooks. Only whole type aliases
// are equivalent. A formation call like "Trips Right" has its own identity.
function playGroupName(value, key) {
  const name = String(value ?? "").trim().replace(/^#+\s*/, "").replace(/\s+/g, " ");
  if (key === "formationFamily") {
    const compact = name.toLowerCase().replace(/\s/g, "").replace(/×/g, "x");
    if (/^(?:trips|(?:trips)?(?:3x1|\(3x1\)))$/.test(compact)) return "Trips (3x1)";
    if (/^(?:doubles|(?:doubles)?(?:2x2|\(2x2\)))$/.test(compact)) return "Doubles (2x2)";
  }
  return name;
}

function playGroupNames(value, key, vocabulary) {
  const names = new Map();
  for (const part of String(value ?? "").split(",")) {
    const name = playGroupName(part, key);
    const id = name.toLowerCase();
    if (name && !names.has(id)) names.set(id, vocabulary?.get(id) || name);
  }
  return [...names.values()];
}

// A concept is one Base Play, even when the name contains commas or #.
function playConceptLabel(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function playConceptKey(value) {
  return playConceptLabel(value).toLowerCase();
}

// Both the full Classification Audit and Coach Home compare the same
// football call, excluding its labels and tempo from the grouping key.
function buildCallClassificationIndex(list) {
  const fields = WORKFLOW_CALL_FIELDS.filter((key) => !["type", "basePlay", "tempo"].includes(key));
  const calls = new Map();
  const byPlay = new Map();
  for (const play of list) {
    if (!playConceptLabel(play?.play)) continue;
    const key = JSON.stringify(fields.map((field) => playConceptKey(play[field])));
    if (!calls.has(key)) calls.set(key, { types: new Map(), bases: new Map() });
    const group = calls.get(key);
    const type = canonicalPlayType(play.type);
    if (type) group.types.set(type.toLowerCase(), type);
    if (playConceptKey(play.basePlay)) group.bases.set(playConceptKey(play.basePlay), playConceptLabel(play.basePlay));
    byPlay.set(play, group);
  }
  return byPlay;
}

function playClassificationValues(play, key) {
  if (key === "basePlay") {
    const concept = playConceptLabel(play?.basePlay);
    return concept ? [concept] : [];
  }
  return playGroupNames(play?.[key], key);
}

function playNameVocabulary(field) {
  const names = new Map();
  const add = (name) => {
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  };
  field.defaults?.forEach(add);
  for (const play of plays) {
    if (field.key === "basePlay") add(playConceptLabel(play.basePlay));
    else if (field.key === "formation") add(String(play.formation || "").trim().replace(/\s+/g, " "));
    else playGroupNames(play[field.key], field.key).forEach(add);
  }
  return names;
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

// Fuzzy matches only guide selection. Saving never applies edit distance.
function playNameMatchScore(query, candidate) {
  const term = normalizePlayCompareValue(query.replace(/×/g, "x"));
  if (!term) return Infinity;
  const spaced = normalizePlayCompareValue(candidate.replace(/×/g, "x"), { spaced: true });
  const compact = spaced.replace(/ /g, "");
  if (compact.startsWith(term)) return 0;
  if (compact.includes(term)) return 1;
  if (term.length < 3) return Infinity;
  const limit = term.length >= 6 ? 2 : 1;
  const distance = Math.min(_sanitizeLevenshtein(term, compact, limit),
    _sanitizeLevenshtein(term, spaced.split(" ")[0], limit));
  return distance <= limit ? 1 + distance : Infinity;
}

function wirePlayNameSuggestions(input, vocabulary, multi = false) {
  if (!input || input.disabled) return;
  const suggestions = document.createElement("div");
  suggestions.className = "pb-group-chips pb-name-suggestions";
  (input.closest("label, .pb-group-entry") || input).after(suggestions);
  const list = input.getAttribute("list");
  input.addEventListener("input", () => {
    const query = multi ? playGroupName(input.value.split(",").pop()) : playConceptLabel(input.value);
    const matches = !query || vocabulary.has(query.toLowerCase()) ? [] :
      [...vocabulary.values()].map((name) => ({ name, score: playNameMatchScore(query, name) }))
        .filter(({ score }) => Number.isFinite(score))
        .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, 5);
    if (list) {
      if (matches.length) input.removeAttribute("list");
      else input.setAttribute("list", list);
    }
    suggestions.innerHTML = matches.map(({ name }) =>
      `<button type="button" class="pb-group-chip" data-action="choosePlayNameSuggestion"
        data-arg="${escapeAttr(input.id + ":" + name)}">Use ${escapeHtml(name)}</button>`).join("");
  });
}

function choosePlayNameSuggestion(arg) {
  const id = arg.split(":")[0];
  const input = document.getElementById(id);
  if (!input || input.disabled) return;
  const name = arg.slice(id.length + 1);
  const field = PLAY_EDITOR_TAG_FIELDS.find(({ key }) => id === "pe-add-" + key);
  if (field) {
    const prefix = input.value.slice(0, input.value.lastIndexOf(",") + 1);
    input.value = playGroupNames(prefix + name, field.key).join(", ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.closest(".pb-group-entry").querySelector("button").click();
    return;
  }
  input.value = name;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus({ preventScroll: true });
}

function _playGroupChip(field, name, active, editing) {
  const action = editing ? "togglePlayEditorGroup" : "togglePlaybookGroupFilter";
  const text = field === PRE_SHIFT_FIELD ? preShiftPrefix(name) : "#" + name;
  const label = `${field.label} ${text}`;
  return `<button type="button" class="pb-group-chip" data-group-key="${field.key}"
    data-action="${action}" data-arg="${escapeAttr(field.key + ":" + name)}"
    aria-pressed="${active}" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">${escapeHtml(text)}</button>`;
}

const _playEditorTagControls = new WeakMap();

function addPlayEditorGroup(button) {
  if (!_playEditorSaving) _playEditorTagControls.get(button.closest(".pb-editor-field"))?.add();
}

function togglePlayEditorGroup(button) {
  if (!_playEditorSaving) _playEditorTagControls.get(button.closest(".pb-editor-field"))?.toggle(button);
}

function _wirePlayEditorGroups(body) {
  wirePlayNameSuggestions(body.querySelector("#pe-basePlay"), playNameVocabulary({ key: "basePlay" }));
  wirePlayNameSuggestions(body.querySelector("#pe-formation"), playNameVocabulary({ key: "formation" }));
  for (const field of PLAY_EDITOR_TAG_FIELDS) {
    const value = body.querySelector(`#pe-${field.key}`);
    const input = body.querySelector(`#pe-add-${field.key}`);
    if (!value || !input) continue;
    const container = input.closest(".pb-editor-field");
    const add = container.querySelector('[data-action="addPlayEditorGroup"]');
    const selected = container.querySelector(".pb-group-selected");
    const available = container.querySelector(".pb-group-choices");
    const choices = playNameVocabulary(field);
    const known = [...choices.values()].sort((a, b) => a.localeCompare(b));
    let names = playGroupNames(value.value, field.key, choices);
    wirePlayNameSuggestions(input, choices, true);

    // Draft snapshots, Save and clip sharing all read the same complete value,
    // including a final tag whose Add button hasn't been pressed yet.
    const pending = () => playGroupNames(input.value, field.key, choices);
    const sync = () => {
      const extra = pending();
      add.disabled = !extra.length;
      value.value = playGroupNames([...names, ...extra].join(","), field.key, choices).join(",");
    };
    const render = () => {
      const active = new Set(names.map((name) => name.toLowerCase()));
      selected.innerHTML = names.map((name) => _playGroupChip(field, name, true, true)).join("");
      available.innerHTML = known.filter((name) => !active.has(name.toLowerCase()))
        .map((name) => _playGroupChip(field, name, false, true)).join("");
    };
    input.addEventListener("input", sync);
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      add.click();
    });
    _playEditorTagControls.set(container, {
      add() {
        if (input.disabled || add.disabled) return;
        names = playGroupNames(value.value, field.key, choices);
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        render();
        input.focus({ preventScroll: true });
      },
      toggle(button) {
        if (input.disabled) return;
        const name = button.dataset.arg.slice(field.key.length + 1);
        const index = names.findIndex((part) => part.toLowerCase() === name.toLowerCase());
        if (index < 0) names.push(name);
        else names.splice(index, 1);
        sync();
        render();
        const replacement = [...container.querySelectorAll(".pb-group-chip")].find((item) =>
          item.dataset.arg === button.dataset.arg);
        (replacement || input).focus({ preventScroll: true });
      },
    });
    render();
  }
}

const _EDITOR_SECTIONS = [
  {
    title: "Core",
    fields: [
      {
        key: "type",
        label: "Play Type",
        type: "select",
        optionsFn: () => _editorOptions("type", _TYPE_DEFAULTS),
      },
      { key: "personnel", label: "Personnel" },
      { key: "formation", label: "Formation" },
      { key: "play", label: "Play Name" },
      { key: "basePlay", label: "Base Play" },
      { key: "oneWord", label: "One Word" },
    ],
  },
  { title: "Families and Series", fields: PLAY_GROUP_FIELDS },
  {
    title: "Tags",
    fields: [
      { key: "formTag1", label: "Form Tag 1" },
      { key: "formTag2", label: "Form Tag 2" },
      { key: "playTag1", label: "Play Tag 1" },
      { key: "playTag2", label: "Play Tag 2" },
    ],
  },
  {
    title: "Blocking & Motion",
    fields: [
      { key: "under", label: "Under" },
      { key: "back", label: "Back" },
      PRE_SHIFT_FIELD,
      { key: "shift", label: "Shift" },
      { key: "motion", label: "Motion" },
      { key: "protection", label: "Protection" },
      { key: "lineCall", label: "Line Call" },
    ],
  },
  {
    title: "Preferences",
    fields: [
      { key: "preferredDown", label: "Down", type: "downs" },
      { key: "preferredDistance", label: "Distance", type: "select", options: ["", ...PLAY_PREFERENCES.preferredDistance] },
      ...[
        ["preferredSituation", "Situation"], ["preferredFieldPosition", "Field Position"],
        ["preferredHash", "Hash"],
      ].map(([key, label]) => ({
        key, label, type: "select", canAddNew: key !== "preferredHash",
        optionsFn: () => ["", ...playPreferenceOptions(key)],
      })),
      { key: "tempo", label: "Tempo" },
    ],
  },
  {
    title: "Practice Look",
    fields: [
      { key: "practiceFront", label: "Front" },
      { key: "practiceDefense", label: "Defense" },
      { key: "practiceCoverage", label: "Coverage" },
      { key: "practiceBlitz", label: "Blitz" },
      { key: "practiceStunt", label: "Stunt" },
    ],
  },
  {
    title: "Key Players",
    fields: [
      { key: "keyPlayer1", label: "Player 1 Position" },
      { key: "keyPlayerName1", label: "Player 1 Name", type: "roster", slot: 1 },
      { key: "keyPlayer2", label: "Player 2 Position" },
      { key: "keyPlayerName2", label: "Player 2 Name", type: "roster", slot: 2 },
      { key: "keyPlayer3", label: "Player 3 Position" },
      { key: "keyPlayerName3", label: "Player 3 Name", type: "roster", slot: 3 },
    ],
  },
  {
    title: "Constraints & Hit Charts",
    fields: [
      { key: "constraint1", label: "Constraint 1" },
      { key: "constraint2", label: "Constraint 2" },
      { key: "constraint3", label: "Constraint 3" },
      {
        key: "hitChart1",
        label: "Hit Chart 1",
        type: "select",
        canAddNew: true,
        optionsFn: () =>
          _editorOptions("hitChart1", _HIT_CHART_DEFAULTS, [
            "hitChart1",
            "hitChart2",
            "hitChart3",
          ]),
      },
      {
        key: "hitChart2",
        label: "Hit Chart 2",
        type: "select",
        canAddNew: true,
        optionsFn: () =>
          _editorOptions("hitChart2", _HIT_CHART_DEFAULTS, [
            "hitChart1",
            "hitChart2",
            "hitChart3",
          ]),
      },
      {
        key: "hitChart3",
        label: "Hit Chart 3",
        type: "select",
        canAddNew: true,
        optionsFn: () =>
          _editorOptions("hitChart3", _HIT_CHART_DEFAULTS, [
            "hitChart1",
            "hitChart2",
            "hitChart3",
          ]),
      },
    ],
  },
  {
    title: "Other",
    fields: [
      { key: "deadVs", label: "Dead Vs" },
      { key: "opponent", label: "Opponent" },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
];

function _pbKeyPlayerRosterOptions(play, slot, roster) {
  const name = String(play?.[`keyPlayerName${slot}`] || "").trim();
  const id = String(play?.[`keyPlayerRosterId${slot}`] || "").trim();
  const matches = roster.filter((player) => player.id === id);
  const linked = id && matches.length === 1;
  const legacy = !linked && (name || id);
  let html = `<option value="">${roster.length ? "No player" : "Add a roster first"}</option>`;
  if (legacy) {
    html += `<option value="legacy" selected>${escapeHtml(name || "Missing roster player")} (not linked)</option>`;
  }
  roster.forEach((player) => {
    const selected = linked && player.id === id ? " selected" : "";
    html += `<option value="${escapeAttr(`roster:${player.id}`)}"${selected}>${escapeHtml(formatTeamPlayerLabel(player))}</option>`;
  });
  return html;
}

function _buildPlayEditorResponsibilitiesSection(play) {
  const legacyPositions = LEGACY_RESP_POSITIONS.filter((pos) => String(play?.[pos.key] || "").trim());
  const positions = [...RESP_POSITIONS, ...legacyPositions];
  const hasAnyResp = positions.some((pos) => play?.[pos.key]);
  const startOpen = hasAnyResp;

  const posHtml = positions.map((pos) => `
    <div class="pb-resp-cell">
      <label for="pe-${pos.key}">${escapeHtml(pos.label)}${legacyPositions.includes(pos) ? " (legacy)" : ""}</label>
      <textarea id="pe-${pos.key}" data-field="${pos.key}" rows="2" autocomplete="off">${escapeHtml(play?.[pos.key] || "")}</textarea>
    </div>`).join("");

  return `
    <div class="pb-editor-section">
      <button type="button" class="pb-editor-section-title pb-resp-toggle"
           data-action="toggleCollapsiblePanel"
           aria-expanded="${startOpen ? "true" : "false"}"
           title="Click to expand/collapse">
        Player Responsibilities <span class="toggle-icon">${startOpen ? "▼" : "▶"}</span>
      </button>
      <div class="pb-resp-body${startOpen ? "" : " collapsed"}">
        <div class="pb-resp-tools">
          <p class="pb-editor-lineup-hint">Fill in each player's assignment — used when printing Player Wristbands.</p>
          <button type="button" class="btn btn-sm btn-secondary pb-inherit-rules-btn" data-action="openPlayRuleInheritance">
            ↳ Inherit rules
          </button>
        </div>
        <p class="pb-inherit-rules-hint">Copy responsibilities from a similar play, then adjust the details here. The source play is never changed.</p>
        <div class="pb-resp-grid">${posHtml}</div>
        <div class="pb-editor-field pb-editor-field-wide pb-resp-notes">
          <label for="pe-respNotes">Resp. Notes</label>
          <textarea id="pe-respNotes" data-field="respNotes" rows="2" autocomplete="off">${escapeHtml(play?.respNotes || "")}</textarea>
        </div>
        <div class="pb-editor-field pb-editor-field-wide pb-resp-notes">
          <label for="pe-playerNotes">Player Notes</label>
          <textarea id="pe-playerNotes" data-field="playerNotes" rows="2" autocomplete="off"
            placeholder="Coach note players see in Swipe View">${escapeHtml(play?.playerNotes || "")}</textarea>
        </div>
      </div>
    </div>`;
}

function _countInheritedRuleFields(play) {
  return PLAY_RULE_INHERIT_FIELDS.reduce(
    (count, key) => count + (String(play?.[key] || "").trim() ? 1 : 0),
    0,
  );
}

function _normalizeRuleInheritanceSearch(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function _ruleInheritanceSearchText(play) {
  return _normalizeRuleInheritanceSearch([
    play?.play,
    play?.basePlay,
    play?.oneWord,
    play?.type,
    play?.personnel,
    play?.formation,
    play?.formTag1,
    play?.formTag2,
    play?.lineCall,
    play?.shift,
    play?.motion,
    play?.protection,
    play?.playTag1,
    play?.playTag2,
  ].join(" "));
}

function _scoreRuleInheritanceCandidate(play, search) {
  const query = _normalizeRuleInheritanceSearch(search);
  const ruleCount = _countInheritedRuleFields(play);
  if (!ruleCount) return -1;
  if (!query) return ruleCount;

  const haystack = _ruleInheritanceSearchText(play);
  const call = _normalizeRuleInheritanceSearch(play?.play);
  const oneWord = _normalizeRuleInheritanceSearch(play?.oneWord);
  const formation = _normalizeRuleInheritanceSearch(play?.formation);
  let score = ruleCount;

  for (const token of query.split(/\s+/).filter(Boolean)) {
    if (!haystack.includes(token)) return -1;
    if (call === token || oneWord === token) score += 80;
    else if (call.startsWith(token) || oneWord.startsWith(token)) score += 50;
    else if (formation.startsWith(token)) score += 32;
    else score += 14;
  }
  if (call.includes(query) || oneWord.includes(query)) score += 45;
  return score;
}

function _getRuleInheritanceCandidates(search = "") {
  if (!Array.isArray(plays)) return [];
  return plays
    .map((play, masterIndex) => ({
      play,
      masterIndex,
      rules: _countInheritedRuleFields(play),
      score: _scoreRuleInheritanceCandidate(play, search),
    }))
    .filter((candidate) => candidate.masterIndex !== _editingMasterIdx && candidate.score >= 0)
    .sort((a, b) => b.score - a.score || b.rules - a.rules || String(a.play.play || "").localeCompare(String(b.play.play || "")));
}

function _renderRuleInheritanceResults() {
  const results = document.getElementById("playRuleInheritanceResults");
  const searchInput = document.getElementById("playRuleInheritanceSearch");
  const count = document.getElementById("playRuleInheritanceCount");
  if (!results || !searchInput) return;

  const candidates = _getRuleInheritanceCandidates(searchInput.value);
  const visibleCandidates = candidates.slice(0, 60);
  if (count) {
    count.textContent = candidates.length
      ? `${candidates.length} matching ${candidates.length === 1 ? "play" : "plays"}${candidates.length > visibleCandidates.length ? ` · showing first ${visibleCandidates.length}` : ""}`
      : "No rule-bearing plays match this search";
  }
  if (!visibleCandidates.length) {
    results.innerHTML = `<div class="pb-rule-inherit-empty">Try a play call, one word, formation, personnel, or tag. Only plays with saved rules are listed.</div>`;
    return;
  }

  results.innerHTML = visibleCandidates.map(({ play, masterIndex, rules }) => {
    const meta = [play.type, play.personnel, play.formation].filter(Boolean).join(" · ");
    const details = [
      `${rules} ${rules === 1 ? "saved rule" : "saved rules"}`,
      play.respNotes ? "coach notes" : "",
      play.playerNotes ? "player notes" : "",
    ].filter(Boolean).join(" · ");
    return `<button type="button" class="pb-rule-inherit-result" data-action="inheritRulesFromPlay" data-arg="${masterIndex}">
      <span class="pb-rule-inherit-result-main">${escapeHtml(play.play || play.oneWord || "Untitled play")}</span>
      <span class="pb-rule-inherit-result-meta">${escapeHtml(meta || "Playbook rule template")}</span>
      <span class="pb-rule-inherit-result-detail">${escapeHtml(details)}</span>
    </button>`;
  }).join("");
}

function openPlayRuleInheritance(trigger) {
  closePlayRuleInheritance({ returnFocus: false, immediate: true });
  const overlay = document.createElement("div");
  overlay.id = "playRuleInheritanceOverlay";
  overlay.className = "custom-modal-overlay visible pb-rule-inherit-overlay";
  overlay.dataset.action = "closePlayRuleInheritanceOverlay";
  overlay.innerHTML = `
    <div class="custom-modal pb-rule-inherit-modal" role="dialog" aria-modal="true" aria-labelledby="playRuleInheritanceTitle">
      <div class="custom-modal-header">
        <span class="custom-modal-icon">↳</span>
        <h3 class="custom-modal-title" id="playRuleInheritanceTitle">Inherit rules & responsibilities</h3>
        <button class="modal-close" aria-label="Close" data-action="closePlayRuleInheritance">×</button>
      </div>
      <div class="custom-modal-body pb-rule-inherit-body">
        <p class="pb-rule-inherit-intro">Find a similar play and copy its player responsibilities into this editor. This never changes the source play, roster assignments, call, media, or other metadata.</p>
        <label class="pb-rule-inherit-search-label" for="playRuleInheritanceSearch">Search rule templates</label>
        <input id="playRuleInheritanceSearch" class="pb-rule-inherit-search" type="search" autocomplete="off"
          placeholder="Play, one word, formation, personnel, or tag…" data-oninput="filterPlayRuleInheritance" />
        <div class="pb-rule-inherit-count" id="playRuleInheritanceCount"></div>
        <div class="pb-rule-inherit-results" id="playRuleInheritanceResults" aria-live="polite"></div>
      </div>
      <div class="custom-modal-actions">
        <button type="button" class="btn btn-sm" data-action="closePlayRuleInheritance">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  _renderRuleInheritanceResults();
  const searchInput = overlay.querySelector("#playRuleInheritanceSearch");
  if (typeof openLayer === "function") {
    openLayer(overlay, {
      id: "playRuleInheritanceOverlay",
      scrollElement: overlay.querySelector(".custom-modal") || overlay,
      blocking: true,
      // This picker is intentionally nested above the still-open editor.
      // Keep the editor's layer active so dismissing the picker cannot unlock
      // the document or lose the editor's original return-focus target.
      exclusive: false,
      initialFocus: searchInput,
      returnFocus: trigger,
      onEscape: () => closePlayRuleInheritance(),
    });
  } else {
    searchInput?.focus();
  }
}

function filterPlayRuleInheritance() {
  _renderRuleInheritanceResults();
}

function closePlayRuleInheritance(options = {}) {
  const overlay = document.getElementById("playRuleInheritanceOverlay");
  if (!overlay) return;
  if (typeof closeLayer === "function") closeLayer("playRuleInheritanceOverlay", options);
  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");
  if (options.immediate) overlay.remove();
  else setTimeout(() => overlay.remove(), 180);
}

function inheritRulesFromPlay(masterIndex) {
  const sourceIndex = Number.parseInt(masterIndex, 10);
  const source = Number.isInteger(sourceIndex) ? plays?.[sourceIndex] : null;
  const body = document.getElementById("playEditorBody");
  if (!source || !body) return;

  PLAY_RULE_INHERIT_FIELDS.forEach((key) => {
    const field = body.querySelector(`[data-field="${key}"]`);
    if (field) field.value = source[key] || "";
  });
  const respBody = body.querySelector(".pb-resp-body");
  const respToggle = body.querySelector(".pb-resp-toggle");
  if (respBody) respBody.classList.remove("collapsed");
  if (respToggle) {
    respToggle.setAttribute("aria-expanded", "true");
    const icon = respToggle.querySelector(".toggle-icon");
    if (icon) icon.textContent = "▼";
  }
  closePlayRuleInheritance();
  showToast(`↳ Rules inherited from ${source.play || source.oneWord || "selected play"}`, {
    duration: 2400,
    type: "success",
  });
}

function _buildPlayEditorLineupSection(play) {
  const directAssignments = normalizePlayerAssignments(play?.playerAssignments);
  const rowOne = getTeamAssignmentSlots(play?.personnel).filter(
    (slot) => slot.row === 0,
  );
  const rowTwo = getTeamAssignmentSlots(play?.personnel).filter(
    (slot) => slot.row === 1,
  );
  const renderRow = (slots) => `
    <div class="team-package-grid ${slots.length === 5 ? "team-package-grid--five" : "team-package-grid--six"}">
      ${slots.map((slot) => `
        <label class="team-package-slot">
          <span class="team-package-slot-label">${escapeHtml(slot.label)}</span>
          <select data-player-slot="${slot.key}" aria-label="${escapeAttr(play?.play || "Play")} ${escapeAttr(slot.label)} template">
            ${buildTeamPlayerOptionMarkup(directAssignments[slot.key] || "")}
          </select>
        </label>
      `).join("")}
    </div>
  `;

  return `
    <div class="pb-editor-section">
      <div class="pb-editor-section-title">Lineup Template</div>
      <p class="pb-editor-lineup-hint">Blank slots inherit from the personnel package depth chart. Saved starters become this play’s master template.</p>
      ${renderRow(rowOne)}
      ${renderRow(rowTwo)}
    </div>
  `;
}

function openPlayEditor(filteredIdx, options = {}) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return;
  if (options instanceof HTMLElement) options = { returnFocus: options };
  const play = filteredPlays[filteredIdx];
  if (!play) return;
  const masterIndex = _resolvePlayEditorMasterIndex(play);
  if (masterIndex < 0) {
    showToast("This play is no longer in the playbook. Refresh the list before editing.", { type: "warning", duration: 7000 });
    return;
  }
  _resetPendingPlayEditorMedia();
  _pendingPlayEditorPersonnelVariants = null;
  _pendingPlayEditorRelations = null;
  _editingPersonnelVariantId = "base";
  _resetPlayEditorNavigation();
  _editingFilteredIdx = Number(filteredIdx);
  _editingMasterIdx = masterIndex;
  _playEditorBaseSnapshot = JSON.stringify(plays);
  _playEditorBaseSession = _pbPlaybookWriteSession();
  const trigger = options.returnFocus;
  const list = trigger?.closest?.("#playbookTable, #pbCards");
  if (list) _playEditorRowOrigin = { list, play: plays[masterIndex] };
  _populateEditorForm(plays[masterIndex], false, options);
}

async function _playEditorCheckFirstSeason() {
  try {
    if (await _bootstrapCheckEmptySeason()) return true;
  } catch (error) {
    console.error("Could not verify the new season for the play editor:", error);
  }
  showToast("The new season is not ready for editing. Review the workspace before saving this play.", { type: "error" });
  return false;
}

async function addNewPlay(trigger) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return;
  if (plays.length === 0 && !_bootstrapIsConfirmedEmptySeason()) {
    showToast("Import a playbook CSV first", { duration: 3000, type: "error" });
    return;
  }
  if (!plays.length && (!await _playEditorCheckFirstSeason() || plays.length || _playEditorSaving)) return;
  _resetPendingPlayEditorMedia();
  _pendingPlayEditorPersonnelVariants = null;
  _pendingPlayEditorRelations = { oppositeId: "", sameAsIds: [], canPlayId: "" };
  _editingPersonnelVariantId = "base";
  _editingMasterIdx = -1;
  _editingFilteredIdx = -1;
  _resetPlayEditorNavigation();
  _playEditorBaseSnapshot = JSON.stringify(plays);
  _playEditorBaseSession = _pbPlaybookWriteSession();
  const blank = {};
  _EDITOR_SECTIONS.forEach((section) =>
    section.fields.forEach((field) => {
      blank[field.key] = "";
    }),
  );
  const returnFocus = trigger?.closest?.("#pbActionSheet")
    ? document.getElementById("pbActionSheetToggle")
    : trigger;
  _populateEditorForm(blank, true, { returnFocus });
}

function _populateEditorForm(play, isNew, options = {}) {
  const sourcePlay = _getPlayEditorVariantSource(play);
  const selectedVariant = _getEditingPersonnelVariant(sourcePlay);
  const editingVariant = Boolean(!isNew && selectedVariant && !selectedVariant.isBase);
  play = _getPlayEditorEffectivePlay(sourcePlay);
  const overlay = document.getElementById("playEditorOverlay");
  const body = document.getElementById("playEditorBody");
  const title = document.getElementById("playEditorTitle");
  const icon = document.getElementById("playEditorIcon");
  const deleteBtn = document.getElementById("playEditorDeleteBtn");
  const saveAddAnotherBtn = document.getElementById("playEditorSaveAddAnotherBtn");
  const readinessBtn = document.getElementById("playEditorReadinessBtn");
  const phoneEditor = document.body.classList.contains("is-phone-screen");

  title.textContent = isNew ? "New Play" : "Edit Play";
  icon.innerHTML = communicationIcon(isNew ? "plus" : "pencil");
  deleteBtn.style.display = isNew ? "none" : "";
  if (saveAddAnotherBtn) saveAddAnotherBtn.style.display = isNew ? "" : "none";
  if (readinessBtn) readinessBtn.hidden = isNew || !isPlayReadinessCoachRole();

  const posEl = document.getElementById("playEditorPos");
  const prevBtn = document.getElementById("playEditorPrev");
  const nextBtn = document.getElementById("playEditorNext");
  const scriptNavigation = _hasScriptEditorNavigation();
  const navigationIndex = scriptNavigation ? _editingScriptNavPosition : _editingFilteredIdx;
  const navigationLength = scriptNavigation ? _editingScriptNavIndexes.length : filteredPlays.length;
  if (isNew || navigationIndex < 0) {
    if (posEl) posEl.textContent = "";
    if (prevBtn) prevBtn.style.display = "none";
    if (nextBtn) nextBtn.style.display = "none";
  } else {
    if (posEl) {
      posEl.textContent = scriptNavigation
        ? `Script ${navigationIndex + 1} / ${navigationLength}`
        : `${navigationIndex + 1} / ${navigationLength}`;
    }
    if (prevBtn) {
      prevBtn.style.display = "";
      prevBtn.disabled = navigationIndex <= 0;
      prevBtn.title = scriptNavigation ? "Previous practice-script play" : "Previous play";
      prevBtn.setAttribute("aria-label", prevBtn.title);
    }
    if (nextBtn) {
      nextBtn.style.display = "";
      nextBtn.disabled = navigationIndex >= navigationLength - 1;
      nextBtn.title = scriptNavigation ? "Next practice-script play" : "Next play";
      nextBtn.setAttribute("aria-label", nextBtn.title);
    }
  }

  let html = "";
  const gw = getGameWeek();
  _playEditorOpponent = gw.opponentName || "";
  if (!isNew && gw.opponentName) {
    const isTagged = isPlayTaggedForOpponent(play, gw.opponentName);
    html += `<div class="pb-editor-section pb-editor-gameplan">
      <div class="pb-editor-section-title">${communicationIcon("target")} Game Plan — ${escapeHtml(gw.opponentName)}${gw.weekLabel ? " (" + escapeHtml(gw.weekLabel) + ")" : ""}</div>
      <label class="pb-gp-toggle" for="pe-gameplan">
        <input type="checkbox" id="pe-gameplan" ${isTagged ? "checked" : ""} />
        <span>Include in game plan for <strong>${escapeHtml(gw.opponentName)}</strong></span>
      </label>
    </div>`;
  }

  const isPlayerHidden =
    typeof isPlayHiddenFromPlayers === "function"
      ? isPlayHiddenFromPlayers(play)
      : Boolean(play?.playerHidden);
  html += `<div class="pb-editor-section pb-editor-player-access">
    <div class="pb-editor-section-title">${communicationIcon("eye")} Player Access</div>
    <label class="pb-player-access-toggle" for="pe-playerHidden">
      <input type="checkbox" id="pe-playerHidden" data-bool-field="playerHidden" ${isPlayerHidden ? "checked" : ""}${editingVariant ? " disabled" : ""} />
      <span>Hide this play from the player playbook</span>
    </label>
    <p class="pb-editor-hint">Use this for old installs or archived calls you still want coaches to keep in the master playbook.</p>
  </div>`;

  // Defensive match-up flags (good vs Man / Bear / Okie)
  html += `<div class="pb-editor-section pb-editor-matchups">
    <div class="pb-editor-section-title">${communicationIcon("shield")} Defensive Match-ups</div>
    <div class="pb-editor-matchup-grid">
      <label class="pb-matchup-toggle" for="pe-goodVsMan">
        <input type="checkbox" id="pe-goodVsMan" data-bool-field="goodVsMan" ${play.goodVsMan ? "checked" : ""}${editingVariant ? " disabled" : ""} />
        <span>Good vs. <strong>Man</strong></span>
      </label>
      <label class="pb-matchup-toggle" for="pe-goodVsBear">
        <input type="checkbox" id="pe-goodVsBear" data-bool-field="goodVsBear" ${play.goodVsBear ? "checked" : ""}${editingVariant ? " disabled" : ""} />
        <span>Good vs. <strong>Bear</strong></span>
      </label>
      <label class="pb-matchup-toggle" for="pe-goodVsOkie">
        <input type="checkbox" id="pe-goodVsOkie" data-bool-field="goodVsOkie" ${play.goodVsOkie ? "checked" : ""}${editingVariant ? " disabled" : ""} />
        <span>Good vs. <strong>Okie</strong></span>
      </label>
    </div>
  </div>`;

  // Play image (IndexedDB-backed)
  const _peImgUrl = (!isNew && typeof getPlayImageUrl === "function")
    ? getPlayImageUrl(play) : null;
  html += `<div class="pb-editor-section pb-editor-image">
    <div class="pb-editor-section-title">${communicationIcon("photo")} Play Image</div>
    <div class="pb-editor-image-row">
      <div class="pb-editor-image-preview" id="peImagePreview">
        ${_peImgUrl
      ? `<img src="${_peImgUrl}" alt="Play diagram preview" data-smart-diagram="true" />`
      : `<div class="pb-editor-image-placeholder">No image</div>`}
      </div>
      <div class="pb-editor-image-actions">
        <input type="file" id="peImageFile" accept="image/*" style="display:none" />
        <button type="button" class="btn btn-sm btn-secondary" data-action="triggerClick" data-target="peImageFile">${_peImgUrl ? "Replace" : "Add"} Image…</button>
        <button type="button" class="btn btn-sm btn-danger" id="peImageRemoveBtn" ${_peImgUrl ? "" : "style=\"display:none\""}>Remove</button>
        <p class="pb-editor-hint">Pick a PNG, JPG, or WebP. Optimized up to 2400px with a line-art-friendly format and stored offline.</p>
      </div>
    </div>
  </div>`;

  // Play video clips (Cloudflare R2-backed, player-accessible)
  if (typeof window.playClips !== "undefined") {
    const _peCanManageClips = window.playClips.canManage();
    html += `<div class="pb-editor-section pb-editor-clips">
    <div class="pb-editor-section-title">${communicationIcon("video")} Video Clips <span class="pb-editor-clips-count" id="peClipsCount"></span></div>
    <div class="pb-editor-clips-list" id="peClipsList">
      <div class="pb-editor-clips-empty">Loading clips…</div>
    </div>
    <div class="pb-editor-clips-actions" id="peClipsActions"${_peCanManageClips ? "" : " style=\"display:none\""}>
      <input type="file" id="peClipFile" accept="video/*" style="display:none" />
      <button type="button" class="btn btn-sm btn-secondary" data-action="triggerClick" data-target="peClipFile">Add Clip…</button>
      <p class="pb-editor-hint">Up to 3 short clips (~15s, max 25 MB each). Stored in the cloud so players can watch them.</p>
    </div>
  </div>`;
  }

  // Play tutorial videos (Cloudflare Stream-backed, long-form with audio).
  // Uploads go straight to Stream, so they attach only to an already-saved
  // play with a stable media ID — never to pending editor state.
  if (typeof window.playVideos !== "undefined" && window.playVideos.canManage()) {
    html += `<div class="pb-editor-section pb-editor-tutorials">
    <div class="pb-editor-section-title">${communicationIcon("books")} Tutorial Videos <span class="pb-editor-clips-count" id="peTutorialsCount"></span></div>
    <div class="pb-editor-clips-list" id="peTutorialsList">
      <div class="pb-editor-clips-empty">${isNew ? "Save the play first, then attach tutorial videos." : "Loading tutorial videos…"}</div>
    </div>
    <div class="pb-editor-clips-actions" id="peTutorialsActions"${isNew ? " style=\"display:none\"" : ""}>
      <input type="file" id="peTutorialFile" accept="video/*" style="display:none" />
      <button type="button" class="btn btn-sm btn-secondary" data-action="triggerClick" data-target="peTutorialFile">Add Tutorial Video…</button>
      <p class="pb-editor-hint">Full teaching video with audio — portrait or landscape, up to 200 MB. Uploads to the cloud immediately; players can watch it once the play is published.</p>
    </div>
  </div>`;
  }

  html += _renderPlayEditorPersonnelVariants(sourcePlay, isNew);
  if (isNew && !_pendingPlayEditorRelations) _pendingPlayEditorRelations = { oppositeId: "", sameAsIds: [], canPlayId: "" };
  html += _buildPlayEditorRelationsSection(isNew);

  const keyPlayerRoster = getTeamRoster();
  const keyPlayerTeamId = String(window.getCurrentAuthUser?.()?.teamId || "");
  _EDITOR_SECTIONS.forEach((section, sectionIndex) => {
    // Phones collapse these sections (CSS only; desktop ignores the state).
    // Keep Core, tags and any section with existing data open.
    const sectionOpen =
      sectionIndex === 0 || section.fields === PLAY_GROUP_FIELDS || section.fields.some((field) => play[field.key]);
    html += `<div class="pb-editor-section">`;
    html += `<div class="pb-editor-section-title pb-editor-section-toggle" data-action="toggleCollapsiblePanel" aria-expanded="${sectionOpen ? "true" : "false"}">${section.title}<span class="toggle-icon">${sectionOpen ? "▼" : "▶"}</span></div>`;
    html += `<div class="pb-editor-section-body${sectionOpen ? "" : " collapsed"}">`;
    if (section.fields === PLAY_GROUP_FIELDS) {
      html += '<p class="pb-editor-hint">Base Play names the concept. Use Play Family for the broader group, Play Subfamily for a branch, and Series for calls you run together. Each tag matches independently. Tap an existing tag or type a name and press Add tag or Enter. Tap a selected tag to remove it. Use a broad Formation Type like Trips (3x1) or Doubles (2x2). Keep the call name in Formation.</p>';
    }
    if (section.title === "Constraints & Hit Charts") {
      html += `<p class="pb-editor-hint">Enter one answer per constraint. Use its exact Play Name, Base Play or One Word. Only another play can answer this call.</p>
        <p class="pb-editor-hint" id="peConstraintMatches" aria-live="polite"></p>`;
    }
    if (section.title === "Preferences") {
      html += `<p class="pb-editor-hint">Select every down that applies. Each matches separately. Leave blank for no preference. Short is 1–3 yards, Medium 4–6 and Long 7+. Short Yardage alone leaves the down open.</p>
        <p class="pb-editor-hint" id="pePreferenceMatches" aria-live="polite"></p>`;
    }
    if (section.title === "Key Players") {
      html += `<p class="pb-editor-hint">Choose each player from the roster and enter their play position. Existing unlinked names are preserved until changed.${editingVariant ? " Edit these fields on the base play." : ""}</p>`;
    }
    html += `<div class="pb-editor-grid">`;
    section.fields.forEach((field) => {
      const val = String(play[field.key] ?? "");
      const wideClass = field.wide ? " pb-editor-field-wide" : "";
      const personnelVariantField = editingVariant && field.key === "personnel";
      const inherited = editingVariant && !personnelVariantField && !Object.prototype.hasOwnProperty.call(selectedVariant.overrides || {}, field.key);
      const readOnly = editingVariant && !PLAY_PERSONNEL_VARIANT_OVERRIDE_FIELDS.includes(field.key);
      html += `<div class="pb-editor-field${wideClass}${inherited ? " is-inherited" : ""}">`;
      if (field.type === "downs") {
        const selected = new Set(playPreferenceValues(field.key, val));
        const choices = new Set([...PLAY_PREFERENCES.preferredDown, ...selected]);
        html += `<span class="pb-down-label">Down${inherited ? " · Inherited" : ""}</span>
          <input type="hidden" id="pe-preferredDown" data-field="preferredDown" value="${escapeAttr(val)}"${readOnly ? " disabled" : ""}>
          <div class="pb-down-options" role="group" aria-label="Preferred downs">
            ${[...choices].map((down) => `<button type="button" class="btn btn-sm" aria-pressed="${selected.has(down)}"
              data-action="togglePlayEditorDown" data-arg="${escapeAttr(down)}"${readOnly ? " disabled" : ""}>${escapeHtml(PLAY_PREFERENCES.preferredDown.includes(down) ? formatDownOrdinal(down) : down)}</button>`).join("")}
          </div></div>`;
        return;
      }
      html += `<label for="pe-${PLAY_EDITOR_TAG_FIELDS.includes(field) && !readOnly ? "add-" : ""}${field.key}">${escapeHtml(personnelVariantField ? "Variant Personnel" : field.key === "personnel" ? "Primary Personnel" : field.label)}${inherited ? ' <span class="pb-editor-inherited">Inherited</span>' : ""}</label>`;

      if (PLAY_EDITOR_TAG_FIELDS.includes(field) && !readOnly) {
        const preShift = field === PRE_SHIFT_FIELD;
        if (preShift) html += `<p class="pb-editor-hint">Enter starting shifts separated by commas. Choose one per call in Script (Aa), Call Sheet or Wristband. Read HAG → as “Hag to”.</p>`;
        html += `<input type="hidden" data-field="${field.key}" id="pe-${field.key}" value="${escapeAttr(val)}">
          <div class="pb-group-chips pb-group-selected" role="group" aria-label="Selected ${field.label} tags"></div>
          <div class="pb-group-entry">
            <input type="text" id="pe-add-${field.key}" placeholder="${preShift ? "Hag, Jet" : "New tag"}" autocomplete="off" enterkeyhint="done">
            <button type="button" class="btn btn-secondary" data-action="addPlayEditorGroup" aria-label="Add ${field.label} tag" disabled>${preShift ? "Add pre-shift" : "Add tag"}</button>
          </div>
          <div class="pb-group-chips pb-group-choices" role="group" aria-label="Available ${field.label} tags"></div>`;
      } else if (field.type === "roster") {
        const rosterId = String(play[`keyPlayerRosterId${field.slot}`] || "");
        html += `<select id="pe-${field.key}" data-key-player-slot="${field.slot}" data-roster-team="${escapeAttr(keyPlayerTeamId)}" data-legacy-name="${escapeAttr(String(val))}" data-legacy-id="${escapeAttr(rosterId)}"${editingVariant ? " disabled" : ""}>${_pbKeyPlayerRosterOptions(play, field.slot, keyPlayerRoster)}</select>`;
      } else if (field.type === "select") {
        const opts = field.optionsFn ? field.optionsFn() : field.options || [];
        const valInList = opts.some((option) => option === val);
        html += `<select id="pe-${field.key}" data-field="${field.key}"${field.canAddNew ? ' data-can-add-new="1"' : ""}${readOnly ? " disabled" : ""}>`;
        if (!valInList && val) {
          html += `<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`;
        }
        opts.forEach((option) => {
          const sel = option === val ? " selected" : "";
          const display = option === "" ? (section.title === "Preferences" ? "No preference" : "—") : option;
          html += `<option value="${escapeHtml(option)}"${sel}>${escapeHtml(display)}</option>`;
        });
        if (field.canAddNew) {
          html += `<option value="__add_new__">➕ Add New…</option>`;
        }
        html += `</select>`;
      } else if (field.type === "textarea") {
        html += `<textarea id="pe-${field.key}" data-field="${field.key}" rows="3" autocomplete="off"${readOnly ? " disabled" : ""}>${escapeHtml(val)}</textarea>`;
      } else {
        html += `<input type="text" id="pe-${field.key}" data-field="${field.key}" value="${escapeHtml(val)}" autocomplete="off"${readOnly ? " disabled" : ""}>`;
      }
      html += `</div>`;
    });
    html += `</div></div></div>`;
  });

  html += editingVariant
    ? `<div class="pb-editor-section pb-editor-variant-lineup-note"><div class="pb-editor-section-title">Lineup Template</div><p class="pb-editor-hint">This variant currently inherits the base play's lineup template. Variant-specific lineup assignments will be enabled with the Script and Call Sheet adoption slice.</p></div>`
    : _buildPlayEditorLineupSection(play);
  html += _buildPlayEditorResponsibilitiesSection(play);

  setInnerHTML(body, html);
  _playEditorMoveCoreToTop(body);
  const jump = document.getElementById("playEditorSectionJump");
  if (jump) {
    const headings = body.querySelectorAll(".pb-editor-section-title");
    jump.replaceChildren(new Option("Jump to section…", ""), ...Array.from(headings, (heading, i) =>
      new Option(heading.textContent.replace(/[▼▶]/g, "").trim(), String(i))));
  }
  _wirePlayEditorFieldActions(body);
  _wirePlayEditorGroups(body);
  body.querySelectorAll("[data-personnel-variant-id]").forEach((button) => {
    button.addEventListener("click", () => {
      const nextId = String(button.dataset.personnelVariantId || "base");
      if (!nextId || nextId === _editingPersonnelVariantId) return;
      if (!_playEditorVariantActionReady()) return;
      _editingPersonnelVariantId = nextId;
      const master = plays?.[_editingMasterIdx];
      if (master) _renderPlayEditorVariant(master);
    });
  });
  overlay.removeAttribute("inert");
  overlay.setAttribute("aria-hidden", "false");
  overlay.classList.add("visible");
  if (typeof openLayer === "function" && overlay.dataset.layerOpen !== "true") {
    openLayer(overlay, {
      id: "playEditorOverlay",
      scrollElement: body || overlay,
      blocking: true,
      exclusive: options.nestedLayer !== true,
      fitVisualViewport: true,
      compactForKeyboard: document.body.classList.contains("is-mobile-screen"),
      returnFocus: options.returnFocus,
      initialFocus: phoneEditor ? title : undefined,
      onEscape: () => requestClosePlayEditor(),
    });
  }

  // Wire up the play image controls
  _wirePlayEditorImage(play, isNew);
  _wirePlayEditorClips(play, isNew);
  _wirePlayEditorTutorials(play, isNew);
  _playEditorWireLivePreview(body);
  _playEditorRefreshLivePreview();

  body.querySelectorAll("select[data-can-add-new]").forEach((sel) => {
    let previous = sel.value;
    sel.addEventListener("change", async () => {
      if (sel.value !== "__add_new__") {
        previous = sel.value;
        return;
      }
      sel.value = previous;
      const preference = Object.hasOwn(PLAY_PREFERENCES, sel.dataset.field);
      const newVal = await showPrompt("Enter a new option:", "", {
        title: "Add New Option",
        icon: "➕",
        placeholder: preference ? "Team terminology" : "e.g. Right Seam",
      });
      if (newVal && newVal.trim()) {
        const trimmed = newVal.trim();
        if (trimmed === "__add_new__" || (preference && /[,|;\/]/.test(trimmed))) {
          showToast("Enter one option without a comma, slash, pipe or semicolon.", { type: "warning" });
          return;
        }
        const value = preference ? playPreferenceLabel(sel.dataset.field, trimmed) : trimmed;
        const existing = [...sel.options].find((item) => item.value.toLowerCase() === value.toLowerCase());
        if (!existing) sel.add(new Option(value, value), sel.options.length - 1);
        sel.value = existing?.value || value;
        previous = sel.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  });

  const first = body.querySelector("input, select, textarea");
  const initialFocus = document.activeElement;
  if (phoneEditor && getActiveLayerState()?.element === overlay && !overlay.contains(initialFocus)) {
    focusLayerElement(title);
  } else if (!phoneEditor && first) setTimeout(() => {
    if (!overlay.classList.contains("visible") || !body.contains(first) ||
        document.activeElement !== initialFocus) return;
    if (typeof getActiveLayerState === "function" && getActiveLayerState()?.element !== overlay) return;
    first.focus();
  }, 100);
  _playEditorFormSnapshot = _capturePlayEditorDraftSnapshot();
}

function _wirePlayEditorFieldActions(body) {
  if (body.dataset.fieldActionsWired === "true") return;
  const editorFieldActions = {
    addPlayEditorGroup,
    togglePlayEditorGroup,
    addPlayPersonnelVariant,
    renamePlayPersonnelVariant,
    resetPlayPersonnelVariantOverrides,
    removePlayPersonnelVariant,
    openPlayRuleInheritance,
    findPlayEditorOpposite,
    addPlayEditorSameAs,
    findPlayEditorCan,
  };
  body.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const handler = editorFieldActions[button.dataset.action];
    if (typeof handler !== "function") return;
    // Keep forwarding the launcher when a field or its picker replaces it.
    event.preventDefault();
    event.stopPropagation();
    handler(button);
  });
  body.dataset.fieldActionsWired = "true";
}

function _playEditorConflictNotice() {
  showToast("The playbook changed while this editor was open. Keep this editor open and review your changes before reloading.", {
    type: "error", duration: 10000,
  });
}

async function _persistPlayEditorPlaybook(candidate, expectedJson) {
  const body = document.getElementById("playEditorBody");
  const wasInert = body?.inert;
  _playEditorSaving = true;
  if (body) body.inert = true;
  let saved = false;
  let conflict = false;
  let postSaveFailure = false;
  try {
    const firstSeasonPlay = expectedJson === "[]" && candidate.length === 1;
    if (firstSeasonPlay && !await _playEditorCheckFirstSeason()) return false;
    const options = { expectedPlaybookJson: expectedJson };
    if (firstSeasonPlay) options.assertFirstSeason = () => {
      if (!_bootstrapIsConfirmedEmptySeason() || appStartup.shouldSuppressCloudAutoPush(STORAGE_KEYS.PLAYBOOK, "first-season-play")) {
        throw new Error("The new season or startup state changed before saving the first play.");
      }
    };
    saved = await storageManager.setPlaybook(candidate, options) === true;
  } catch (error) {
    if (error?.code === "BC_PLAYBOOK_WRITE_CONFLICT") conflict = true;
    else if (error?.code === "BC_TAB_LOCK_LOST") throw error;
    else if (error?.code === "BC_PLAYBOOK_POST_SAVE_FAILED") {
      postSaveFailure = true;
      console.error("Play editor post-save processing failed:", error);
    }
    else console.error("Play editor could not save the playbook:", error);
  } finally {
    if (body) body.inert = wasInert;
    _playEditorSaving = false;
  }
  if (conflict) {
    _playEditorConflictNotice();
  } else if (postSaveFailure) {
    showToast("The playbook was saved on this device, but follow-up processing failed. Keep this editor open for review.", {
      type: "error", duration: 10000,
    });
  } else if (!saved) {
    showToast("Could not confirm the playbook was saved. Keep this editor open and retry.", {
      type: "error", duration: 7000,
    });
  }
  return saved;
}

async function savePlayEditor(opts = {}) {
  opts = opts || {};
  const draft = _capturePlayEditorDraftSnapshot();
  const result = await _playEditorTrackWrite(() => _savePlayEditor(opts));
  if (!result) return false;
  if (!_playEditorDraftMatches(draft)) {
    showToast("The play was saved, but newer editor changes or another editor are open. Review them before continuing. Pending media was not attached; keep the original files.", {
      type: "warning", duration: 10000,
    });
    return false;
  }
  if (!result.gamePlanSaveConfirmed) return false;
  _playEditorFormSnapshot = _capturePlayEditorDraftSnapshot();
  if (result.wasNew && result.savedPlay) _flushPendingPlayEditorMedia(result.savedPlay);
  if (result.wasNew && !opts.suppressFeedback) {
    showToast("➕ Play added to playbook", { duration: 2000, type: "success" });
  }
  if (opts.keepEditing === true) {
    // Stay on this play (a brand-new play becomes an editable saved play) so
    // a follow-up action such as "add opposite" can build on it.
    if (result.wasNew && result.savedPlay) {
      _editingFilteredIdx = filteredPlays.indexOf(result.savedPlay);
      _populateEditorForm(result.savedPlay, false);
    } else if (!result.wasNew && !opts.suppressFeedback) {
      showToast("✏️ Play updated", { duration: 2200, type: "success" });
    }
    return true;
  }
  if (opts.keepOpen === true && result.wasNew) {
    addNewPlay();
    const firstInput = document.querySelector("#playEditorBody [data-field]");
    if (firstInput) firstInput.focus();
  } else if (opts.keepOpen !== true) {
    if (!result.wasNew && !opts.suppressFeedback) {
      const scriptNote = result.refreshedScriptRows
        ? ` · refreshed in ${result.refreshedScriptRows} script ${result.refreshedScriptRows === 1 ? "row" : "rows"}`
        : "";
      showToast(`✏️ Play updated${scriptNote}`, { duration: 2200, type: "success" });
    }
    closePlayEditor();
  }
  return true;
}

function _capturePlayEditorDraftSnapshot() {
  const body = document.getElementById("playEditorBody");
  if (!body) return null;
  const fields = Array.from(body.querySelectorAll("[data-field],[data-bool-field],[data-player-slot],[data-key-player-slot],#pe-gameplan"))
    .map((element) => ({
      element,
      value: element.value,
      checked: element.type === "checkbox" || element.type === "radio" ? element.checked : null,
    }));
  return { body, fields };
}

function _playEditorDraftMatches(draft) {
  const body = document.getElementById("playEditorBody");
  const overlay = document.getElementById("playEditorOverlay");
  if (!draft || body !== draft.body || !overlay?.classList.contains("visible")) return false;
  const current = body.querySelectorAll("[data-field],[data-bool-field],[data-player-slot],[data-key-player-slot],#pe-gameplan");
  return current.length === draft.fields.length && draft.fields.every((item, index) =>
    current[index] === item.element &&
    item.element.value === item.value &&
    (item.checked === null || item.element.checked === item.checked)
  );
}

function _playEditorVariantActionReady() {
  if (_playEditorSaving || _playEditorWaitForMedia()) return false;
  if (_playEditorDraftMatches(_playEditorFormSnapshot)) return true;
  showToast("Save your current play edits before changing personnel variants.", { type: "warning", duration: 6000 });
  return false;
}

function _playEditorVariantActionContext(play) {
  return {
    draft: _capturePlayEditorDraftSnapshot(),
    session: _pbPlaybookWriteSession(),
    play,
    variantId: _editingPersonnelVariantId,
  };
}

function _playEditorVariantActionIsCurrent(context) {
  if (_playEditorDraftMatches(context.draft) &&
      _pbPlaybookWriteSession() === context.session &&
      plays?.[_editingMasterIdx] === context.play &&
      _editingPersonnelVariantId === context.variantId) return true;
  showToast("The editor or session changed. Review the current play before changing its personnel variants.", { type: "warning", duration: 7000 });
  return false;
}

async function _playEditorTrackWrite(operation) {
  let started = false;
  try {
    return await window.workspaceTabCoordinator.trackWorkspaceWriter(() => {
      started = true;
      return operation();
    });
  } catch (error) {
    if (error?.code !== "BC_TAB_LOCK_LOST" && error?.code !== "BC_TAB_LOCK_BUSY") throw error;
    console.error("Play editor coordination failed:", error);
    const message = error.code === "BC_TAB_LOCK_LOST"
      ? "This tab lost its coordination lock. The save may have completed but may not be queued for team sync; keep this device and review the playbook before reloading."
      : started
        ? "The playbook operation could not be confirmed. Keep this device and review your changes."
        : "A workspace operation is in progress. Keep this editor open and try again when it finishes.";
    showToast(message, { type: "error", duration: 10000 });
    return false;
  }
}

async function _savePlayEditor(opts = {}) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return false;
  const suppressFeedback = opts && opts.suppressFeedback === true;
  const wasNew = _editingMasterIdx < 0;
  let refreshedScriptRows = 0;
  const body = document.getElementById("playEditorBody");
  const fields = body.querySelectorAll("[data-field]");
  const assignmentFields = body.querySelectorAll("[data-player-slot]");
  const gamePlanChecked = body.querySelector("#pe-gameplan")?.checked;
  const data = {};
  fields.forEach((el) => {
    data[el.dataset.field] = (el.value || "").trim();
  });
  if (data.formation && (wasNew || data.formation !== plays[_editingMasterIdx]?.formation)) {
    const name = data.formation.replace(/\s+/g, " ");
    data.formation = playNameVocabulary({ key: "formation" }).get(name.toLowerCase()) || name;
  }
  for (const field of PLAY_EDITOR_TAG_FIELDS) {
    const { key } = field;
    if (key in data && (wasNew || data[key] !== (plays[_editingMasterIdx]?.[key] || ""))) {
      data[key] = playGroupNames(data[key], key, playNameVocabulary(field)).join(",");
    }
  }
  if (wasNew && _pendingPlayEditorClips.some((clip) => clip.review &&
      (clip.review.oppositeId !== _pendingPlayEditorRelations?.oppositeId ||
       !_playEditorClipReviewCurrent(clip.review, data)))) {
    showToast("The play or clip destinations changed. Remove the pending group clip and select it again before saving.", {
      type: "warning", duration: 7000,
    });
    return false;
  }
  if (_editingPersonnelVariantId === "base") {
    const roster = getTeamRoster();
    for (const select of body.querySelectorAll("[data-key-player-slot]")) {
      if (select.dataset.rosterTeam !== String(window.getCurrentAuthUser?.()?.teamId || "")) {
        showToast("Your team session changed. Reopen the editor before saving.", { type: "error", duration: 5000 });
        return false;
      }
      const slot = select.dataset.keyPlayerSlot;
      const nameKey = `keyPlayerName${slot}`;
      const idKey = `keyPlayerRosterId${slot}`;
      if (select.value === "legacy") {
        data[nameKey] = select.dataset.legacyName || "";
        data[idKey] = select.dataset.legacyId || "";
      } else if (!select.value) {
        data[nameKey] = "";
        data[idKey] = "";
      } else {
        const id = select.value.startsWith("roster:") ? select.value.slice(7) : "";
        const matches = roster.filter((player) => player.id === id);
        if (!id || matches.length !== 1) {
          showToast("That roster player is no longer available or has a duplicate ID. Reopen the editor and select a player.", { type: "error", duration: 5000 });
          select.focus();
          return false;
        }
        data[nameKey] = matches[0].name;
        data[idKey] = id;
      }
    }
  }
  // Boolean checkbox fields (defensive match-ups)
  body.querySelectorAll("[data-bool-field]").forEach((el) => {
    data[el.dataset.boolField] = !!el.checked;
  });
  const playerAssignments = {};
  assignmentFields.forEach((el) => {
    const slotKey = el.dataset.playerSlot;
    const value = String(el.value || "").trim();
    if (slotKey && value) playerAssignments[slotKey] = value;
  });
  data.playerAssignments = Object.keys(playerAssignments).length
    ? playerAssignments
    : undefined;

  if (!data.play) {
    if (!suppressFeedback) showToast("Play name is required", { duration: 3000, type: "error" });
    const playInput = document.getElementById("pe-play");
    if (playInput) playInput.focus();
    return false;
  }

  const expectedJson = _playEditorBaseSnapshot;
  const session = _playEditorBaseSession;
  const baseRefs = plays.slice();
  if (typeof expectedJson !== "string" || JSON.stringify(plays) !== expectedJson ||
      _pbPlaybookWriteSession() !== session) {
    _playEditorConflictNotice();
    return false;
  }
  let candidate;
  try {
    candidate = typeof structuredClone === "function" ? structuredClone(plays) : JSON.parse(expectedJson);
  } catch (error) {
    console.error("Play editor could not prepare the playbook:", error);
    showToast("Could not prepare this play for saving. Keep the editor open.", { type: "error", duration: 7000 });
    return false;
  }
  let savedIndex = _editingMasterIdx;
  if (_editingMasterIdx >= 0) {
    const existing = candidate[_editingMasterIdx];
    if (!existing) {
      if (!suppressFeedback) showToast("Play no longer exists", { type: "error" });
      return false;
    }
    if (_editingPersonnelVariantId !== "base") {
      const stagedSource = _getPlayEditorVariantSource(existing);
      const selected = _getEditingPersonnelVariant(stagedSource);
      const target = stagedSource.personnelVariants?.find((variant) => variant.id === selected?.id);
      if (!selected || selected.isBase || !target) {
        if (!suppressFeedback) showToast("That personnel variant is no longer available.", { type: "error" });
        return false;
      }
      const overrides = {};
      const allowed = typeof PLAY_PERSONNEL_VARIANT_OVERRIDE_FIELDS !== "undefined"
        ? PLAY_PERSONNEL_VARIANT_OVERRIDE_FIELDS
        : [];
      allowed.forEach((field) => {
        const next = String(data[field] || "").trim();
        const base = String(existing[field] || "").trim();
        if (next && next !== base) overrides[field] = next;
      });
      const playerRules = {};
      const ruleFields = typeof PLAY_PERSONNEL_VARIANT_RULE_FIELDS !== "undefined"
        ? PLAY_PERSONNEL_VARIANT_RULE_FIELDS
        : [];
      ruleFields.forEach((field) => {
        const next = String(data[field] || "").trim();
        const base = String(existing[field] || "").trim();
        if (next && next !== base) playerRules[field] = next;
      });
      if (Object.keys(playerRules).length) overrides.playerRules = playerRules;
      stagedSource.personnelVariants = stagedSource.personnelVariants.map((variant) =>
        variant.id === target.id ? { ...variant, overrides } : variant,
      );
      if (typeof normalizePlayPersonnelVariants === "function") normalizePlayPersonnelVariants(stagedSource);
      existing.personnelVariants = stagedSource.personnelVariants;
    } else {
      Object.keys(data).forEach((key) => {
        existing[key] = data[key];
      });
      if (Array.isArray(_pendingPlayEditorPersonnelVariants)) {
        if (_pendingPlayEditorPersonnelVariants.length) {
          existing.personnelVariants = _pendingPlayEditorPersonnelVariants;
        } else {
          delete existing.personnelVariants;
        }
      }
      if ("hiddenFromPlayers" in existing) delete existing.hiddenFromPlayers;
      existing.playerAssignments = data.playerAssignments;
    }
    existing.updatedAt = Date.now();
    if (typeof getCurrentAuthUser === "function") {
      const u = getCurrentAuthUser();
      if (u && u.username) existing._lastEditedBy = u.username;
    }
  } else {
    const newPlay = {};
    _EDITOR_SECTIONS.forEach((section) =>
      section.fields.forEach((field) => {
        newPlay[field.key] = data[field.key] || "";
      }),
    );
    for (let slot = 1; slot <= 3; slot++) {
      newPlay[`keyPlayerRosterId${slot}`] = data[`keyPlayerRosterId${slot}`] || "";
    }
    // Copy responsibility fields
    RESP_POSITIONS.forEach((pos) => { newPlay[pos.key] = data[pos.key] || ""; });
    newPlay.respNotes = data.respNotes || "";
    newPlay.playerNotes = data.playerNotes || "";
    newPlay.playerHidden = !!data.playerHidden;
    newPlay.goodVsMan = !!data.goodVsMan;
    newPlay.goodVsBear = !!data.goodVsBear;
    newPlay.goodVsOkie = !!data.goodVsOkie;
    ensurePlaybookPlayIds([newPlay]);
    if (typeof getCurrentAuthUser === "function") {
      const u = getCurrentAuthUser();
      if (u && u.username) {
        newPlay._createdBy = u.username;
        newPlay._lastEditedBy = u.username;
      }
    }
    if (data.playerAssignments) newPlay.playerAssignments = data.playerAssignments;
    candidate.push(newPlay);
    if (_pendingPlayEditorRelations) applyPendingPlayRelations(candidate, newPlay, _pendingPlayEditorRelations);
    savedIndex = candidate.length - 1;
  }

  if (!await _persistPlayEditorPlaybook(candidate, expectedJson)) return false;
  if (JSON.stringify(plays) !== expectedJson || _pbPlaybookWriteSession() !== session ||
      plays.length !== baseRefs.length || plays.some((play, index) => play !== baseRefs[index])) {
    showToast("The play was saved, but local playbook changes occurred during the save or the session changed. Keep this editor open and review them.", {
      type: "warning", duration: 10000,
    });
    return false;
  }
  candidate.forEach((saved, index) => {
    if (index >= plays.length) {
      plays.push(saved);
    } else if (JSON.stringify(plays[index]) !== JSON.stringify(saved)) {
      Object.keys(plays[index]).forEach((key) => delete plays[index][key]);
      Object.assign(plays[index], saved);
    }
  });
  _editingMasterIdx = savedIndex;
  _playEditorBaseSnapshot = JSON.stringify(plays);
  const savedPlay = plays[savedIndex];
  _pendingPlayEditorPersonnelVariants = null;
  _pendingPlayEditorRelations = null;
  const gamePlanSaveConfirmed = !savedPlay || _syncGamePlanCheckbox(savedPlay, gamePlanChecked);
  if (!wasNew && savedPlay && typeof refreshLinkedScriptPlaysFromPlaybook === "function") {
    refreshedScriptRows = refreshLinkedScriptPlaysFromPlaybook(savedPlay);
  }
  invalidateFilterCache();
  filterPlays();
  return { wasNew, savedPlay, refreshedScriptRows, gamePlanSaveConfirmed };
}

function savePlayEditorAndAddAnother() {
  return savePlayEditor({ keepOpen: true });
}

async function deletePlayFromEditor() {
  const draft = _capturePlayEditorDraftSnapshot();
  const deleted = await _playEditorTrackWrite(_deletePlayFromEditor);
  if (!deleted) return;
  if (!_playEditorDraftMatches(draft)) {
    showToast("The play was deleted, but the editor changed during deletion. Keep this editor open and review the playbook.", {
      type: "warning", duration: 10000,
    });
    return;
  }
  closePlayEditor();
  showToast("🗑️ Play deleted", { duration: 2000, type: "success" });
}

async function _deletePlayFromEditor() {
  if (_playEditorSaving) return;
  if (_editingMasterIdx < 0) return;
  const play = plays[_editingMasterIdx];
  if (!play) { closePlayEditor(); return; }
  const ok = await showConfirm(
    `Delete <strong>${escapeHtml(play.play || "this play")}</strong> from the playbook?`,
    { title: "Delete Play", iconName: "trash", confirmText: "Delete", danger: true },
  );
  if (!ok) return;
  if (_playEditorSaving || plays[_editingMasterIdx] !== play) return;

  const index = _editingMasterIdx;
  const expectedJson = _playEditorBaseSnapshot;
  const session = _playEditorBaseSession;
  const baseRefs = plays.slice();
  if (typeof expectedJson !== "string" || JSON.stringify(plays) !== expectedJson ||
      _pbPlaybookWriteSession() !== session) {
    _playEditorConflictNotice();
    return;
  }
  let candidate;
  try {
    candidate = typeof structuredClone === "function" ? structuredClone(plays) : JSON.parse(expectedJson);
  } catch (error) {
    console.error("Play editor could not prepare the deletion:", error);
    showToast("Could not prepare this play for deletion. Keep the editor open.", { type: "error", duration: 7000 });
    return;
  }
  candidate.splice(index, 1);
  pruneDanglingPlayRelations(candidate);
  if (!await _persistPlayEditorPlaybook(candidate, expectedJson)) return;
  if (JSON.stringify(plays) !== expectedJson || _pbPlaybookWriteSession() !== session ||
      plays.length !== baseRefs.length || plays.some((item, i) => item !== baseRefs[i])) {
    showToast("The play was deleted from storage, but local playbook changes occurred during the save or the session changed. Keep this editor open and review them.", {
      type: "warning", duration: 10000,
    });
    return;
  }
  plays.splice(index, 1);
  pruneDanglingPlayRelations(plays);
  invalidateFilterCache();
  filterPlays();
  return true;
}

function _restorePlayEditorRowFocus(origin, overlay) {
  const closingFocus = document.activeElement;
  requestAnimationFrame(() => {
    if (currentActiveTab !== "playbook" || hasBlockingAppLayer()) return;
    const active = document.activeElement;
    if (active !== closingFocus && active !== document.body && !overlay.contains(active)) return;

    // Saving can rebuild the rows and move the original play to a new index.
    const index = filteredPlays.indexOf(plays[_resolvePlayEditorMasterIndex(origin.play)]);
    const replacement = origin.list.querySelector(`[data-action="openPlayEditor"][data-idx="${index}"]`);
    if (focusLayerElement(replacement)) {
      scrollElementWithinPanel(replacement, { block: "nearest", behavior: "auto" });
    } else {
      focusLayerElement(document.getElementById("searchPlay"));
    }
  });
}

function closePlayEditor(options = {}) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return;
  closePlayRuleInheritance({ returnFocus: false });
  const overlay = document.getElementById("playEditorOverlay");
  const wasOpen = overlay?.classList.contains("visible");
  const rowOrigin = _playEditorRowOrigin;
  if (overlay) {
    if (typeof closeLayer === "function") closeLayer("playEditorOverlay", options);
    overlay.classList.remove("visible");
    overlay.setAttribute("aria-hidden", "true");
    overlay.setAttribute("inert", "");
  }
  _editingMasterIdx = -1;
  _editingFilteredIdx = -1;
  _playEditorBaseSnapshot = null;
  _playEditorBaseSession = null;
  _playEditorFormSnapshot = null;
  _playEditorOpponent = "";
  _playEditorRowOrigin = null;
  _editingPersonnelVariantId = "base";
  _pendingPlayEditorPersonnelVariants = null;
  _pendingPlayEditorRelations = null;
  _resetPlayEditorNavigation();
  _resetPendingPlayEditorMedia();
  if (wasOpen) document.dispatchEvent(new CustomEvent("play-editor-closed"));
  if (wasOpen && rowOrigin && options.returnFocus !== false) _restorePlayEditorRowFocus(rowOrigin, overlay);
}

function _playEditorHasUnsavedChanges() {
  return !_playEditorDraftMatches(_playEditorFormSnapshot) ||
    _pendingPlayEditorPersonnelVariants !== null ||
    _playEditorPendingRelationCount() > 0 ||
    Boolean(_pendingPlayEditorImage) || _pendingPlayEditorClips.length > 0;
}

async function requestClosePlayEditor() {
  if (_playEditorSaving || _playEditorWaitForMedia()) return;
  const overlay = document.getElementById("playEditorOverlay");
  if (!overlay?.classList.contains("visible")) return;
  if (!_playEditorHasUnsavedChanges()) {
    closePlayEditor();
    return;
  }
  const draft = _capturePlayEditorDraftSnapshot();
  const session = _pbPlaybookWriteSession();
  const generation = _playEditorMediaGeneration;
  const variants = JSON.stringify(_pendingPlayEditorPersonnelVariants);
  const image = _pendingPlayEditorImage;
  const clips = _pendingPlayEditorClips.slice();
  const confirmed = await showConfirm("Discard unsaved play edits and pending media?", {
    title: "Discard Play Changes", confirmText: "Discard", danger: true,
  });
  if (!confirmed) return;
  if (_playEditorSaving || _playEditorPreparingMedia || !_playEditorDraftMatches(draft) ||
      _pbPlaybookWriteSession() !== session || _playEditorMediaGeneration !== generation ||
      JSON.stringify(_pendingPlayEditorPersonnelVariants) !== variants ||
      _pendingPlayEditorImage !== image || _pendingPlayEditorClips.length !== clips.length ||
      _pendingPlayEditorClips.some((clip, index) => clip !== clips[index])) {
    showToast("The editor or session changed. Review the current play before discarding changes.", { type: "warning", duration: 7000 });
    return;
  }
  closePlayEditor();
}

// Open editor directly from a play object (e.g. from script row)
function openPlayEditorForPlay(play, options = {}) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return;
  if (!play) return;
  const masterIndex = _resolvePlayEditorMasterIndex(play);
  if (masterIndex < 0) {
    showToast("This play is no longer in the playbook. The script copy was not added as a new play.", { type: "warning", duration: 7000 });
    return;
  }
  _resetPendingPlayEditorMedia();
  _pendingPlayEditorPersonnelVariants = null;
  _pendingPlayEditorRelations = null;
  _editingPersonnelVariantId = "base";
  const scriptIndex = Number.parseInt(options.scriptIndex, 10);
  if (Number.isInteger(scriptIndex) && script?.[scriptIndex] && !script[scriptIndex].isSeparator) {
    _editingScriptNavIndexes = Array.isArray(options.scriptIndexes)
      ? options.scriptIndexes.filter((index) => Number.isInteger(index) && script[index] && !script[index].isSeparator)
      : _getScriptEditorNavigationIndexes();
    _editingScriptNavPosition = _editingScriptNavIndexes.indexOf(scriptIndex);
    if (_editingScriptNavPosition < 0) _resetPlayEditorNavigation();
  } else {
    _resetPlayEditorNavigation();
  }
  _editingMasterIdx = masterIndex;
  const canonicalPlay = _editingMasterIdx >= 0 ? plays[_editingMasterIdx] : null;
  _editingFilteredIdx = canonicalPlay && Array.isArray(filteredPlays)
    ? filteredPlays.findIndex((candidate) => samePlayRef(candidate, canonicalPlay))
    : -1;
  _playEditorBaseSnapshot = JSON.stringify(plays);
  _playEditorBaseSession = _pbPlaybookWriteSession();
  _populateEditorForm(canonicalPlay, false, options);
}

// Open a practice widget when available, otherwise log directly against the play.
function openReadinessFromPlayEditor() {
  if (!isPlayReadinessCoachRole() || _playEditorSaving || _playEditorWaitForMedia()) return;
  if (_playEditorHasUnsavedChanges()) {
    showToast("Save your play edits before opening readiness.", { type: "warning", duration: 5000 });
    return;
  }
  const play = _editingMasterIdx >= 0 ? plays[_editingMasterIdx] : null;
  if (!play) return;
  const trigger = getActiveLayerState()?.returnFocus;
  const scriptPlay = script[_editingScriptNavIndexes[_editingScriptNavPosition]];
  const scriptIdx = scriptPlay && samePlayRef(scriptPlay, play)
    ? script.indexOf(scriptPlay)
    : script.findIndex((candidate) => !candidate.isSeparator && samePlayRef(candidate, play));
  closePlayEditor({ returnFocus: false });
  if (scriptIdx >= 0 && getScriptControlsMode() !== "field") {
    if (currentActiveTab !== "script") showTab("script");
    const item = openScriptReadinessPanel(scriptIdx);
    if (item) {
      scrollElementWithinPanel(item, { block: "center", behavior: "smooth" });
      return;
    }
  }
  openPlayReadinessLogModalForPlay(play, { source: "editor", trigger });
}

function togglePlaybookGamePlan(filteredIdx) {
  const play = filteredPlays[filteredIdx];
  if (!play) return;
  const gw = getGameWeek();
  if (!gw.opponentName) {
    showToast("Select an opponent on the Dashboard first", {
      duration: 3000,
      type: "error",
    });
    return;
  }
  let nowTagged;
  try {
    nowTagged = togglePlayGamePlanTag(play, gw.opponentName);
    if (nowTagged === null) throw new Error("The game plan tag save could not be confirmed.");
  } catch (error) {
    console.error("Could not save the playbook game plan tag:", error);
    showToast("Could not confirm the game plan change. Review the play before trying again.", { type: "error", duration: 7000 });
    return;
  }
  if (nowTagged) {
    // Drop the play straight into the Game Plan "Holding" bucket so it is ready
    // to sort on the Game Plan board — no separate "send to game plan" step.
    if (typeof _gpAddSigsToBox === "function" && typeof _gpPlaySignature === "function"
      && typeof GP_HOLDING_ID !== "undefined") {
      _gpAddSigsToBox([_gpPlaySignature(play)], GP_HOLDING_ID, { method: "Manual · Play Editor" });
    } else {
      showToast(`🎯 Added to game plan vs ${gw.opponentName}`, {
        duration: 1500,
        type: "success",
      });
    }
  } else {
    // Untag → pull the play out of every box on the active board.
    if (typeof _gpUpdateBoard === "function" && typeof _gpPlaySignature === "function") {
      const sig = _gpPlaySignature(play);
      _gpUpdateBoard((board) => {
        Object.keys(board.assignments || {}).forEach((boxId) => {
          board.assignments[boxId] = (board.assignments[boxId] || []).filter(
            (p) => _gpPlaySignature(p) !== sig,
          );
        });
      });
      if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
    }
    showToast(`Removed from game plan`, { duration: 1500 });
  }
  renderPlaybook();
}

function _syncGamePlanCheckbox(play, checked) {
  if (typeof checked !== "boolean") return true;
  try {
    const gw = getGameWeek();
    if (!gw.opponentName || gw.opponentName !== _playEditorOpponent) {
      throw new Error("The game week opponent changed while the editor was open.");
    }
    const isTagged = isPlayTaggedForOpponent(play, gw.opponentName, { throwOnError: true });
    if (checked !== isTagged && togglePlayGamePlanTag(play, gw.opponentName) === null) {
      throw new Error("The game plan tag save could not be confirmed.");
    }
    return true;
  } catch (error) {
    console.error("Play saved but its game plan change could not be confirmed:", error);
    showToast("The play was saved, but its game plan change could not be confirmed. Keep the editor open and review the game week before retrying.", { type: "error", duration: 10000 });
    return false;
  }
}

function _renderPlayEditorImagePreview(previewEl, url, alt = "Play diagram preview") {
  if (!previewEl || !url) return;
  previewEl.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" data-smart-diagram="true" />`;
  if (window.playImages && typeof window.playImages.hydrateSmartDiagramImages === "function") {
    requestAnimationFrame(() => window.playImages.hydrateSmartDiagramImages(previewEl));
  }
}

function _playEditorImageContext() {
  const user = window.getCurrentAuthUser?.();
  const evidence = window.mediaUploadOutbox?.captureDiagramContextEvidence?.();
  return {
    teamId: user?.teamId || "",
    username: user?.username || "",
    origin: evidence?.originEvidence || window.mediaUploadOutbox?.captureOriginEvidence?.() || null,
    workspaceRevisionEvidence: evidence?.workspaceRevisionEvidence || null,
  };
}

function _playEditorImageContextIsCurrent(context) {
  const current = _playEditorImageContext();
  if (context.teamId !== current.teamId || context.username !== current.username) return false;
  if (!context.origin && !current.origin) return true;
  return window.mediaUploadOutbox?.sameOriginEvidence?.(context.origin, current.origin) === true;
}

function _playEditorMediaFailure(error, fallback) {
  if (error?.code === "BC_TAB_LOCK_LOST") {
    return "This tab lost its coordination lock. The media change may have completed; keep this device and the original files and review the media before reloading.";
  }
  if (error?.code === "BC_TAB_LOCK_BUSY") {
    return "A workspace operation is in progress. Keep the original file and try again when it finishes.";
  }
  return error?.message || fallback;
}

function _wirePlayEditorImage(play, isNew) {
  if (typeof window.playImages === "undefined") return;
  const fileInput = document.getElementById("peImageFile");
  const removeBtn = document.getElementById("peImageRemoveBtn");
  const previewEl = document.getElementById("peImagePreview");
  if (!fileInput || !previewEl) return;

  const generation = _playEditorMediaGeneration;
  const trigger = previewEl.parentElement.querySelector('button[data-target="peImageFile"]');
  if (isNew) {
    const renderPending = () => {
      if (_pendingPlayEditorImage?.url) {
        _renderPlayEditorImagePreview(previewEl, _pendingPlayEditorImage.url, "Pending play diagram preview");
        if (removeBtn) removeBtn.style.display = "";
        if (trigger) {
          trigger.textContent = "Replace Image…";
          trigger.title = "Image will attach when you save this play.";
        }
      } else {
        previewEl.innerHTML = `<div class="pb-editor-image-placeholder">No image</div>`;
        if (removeBtn) removeBtn.style.display = "none";
        if (trigger) {
          trigger.textContent = "Add Image…";
          trigger.title = "Image will attach when you save this play.";
        }
      }
    };
    renderPending();
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      if (generation !== _playEditorMediaGeneration || _playEditorSaving || _playEditorPreparingMedia) {
        showToast("The selected image was not prepared. Keep the original file and select it again in the current editor.", {
          type: "warning", duration: 5000,
        });
        return;
      }
      const context = _playEditorImageContext();
      _playEditorPreparingMedia = true;
      try {
        previewEl.classList.add("is-loading");
        previewEl.setAttribute("aria-busy", "true");
        previewEl.innerHTML = `<div class="pb-editor-image-placeholder"><strong>Optimizing ${Math.round((file.size || 0) / 1024)} KB image...</strong></div>`;
        if (trigger) trigger.disabled = true;
        await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
          const blob = await window.playImages.compress(file, {
            maxDim: 2400,
            quality: 0.92,
      });
          assertReady();
          if (!_playEditorImageContextIsCurrent(context)) {
            throw new Error("The team, account, or season changed while preparing this image. Keep the original file and reopen the editor.");
          }
          if (_pendingPlayEditorImage?.url) {
            try { URL.revokeObjectURL(_pendingPlayEditorImage.url); } catch (_err) { /* ignore */ }
          }
          _pendingPlayEditorImage = {
            blob,
            sourceFile: file,
            context,
            url: URL.createObjectURL(blob),
          };
        });
        previewEl.classList.remove("is-loading");
        previewEl.removeAttribute("aria-busy");
        if (trigger) trigger.disabled = false;
        renderPending();
        showToast("Image ready. Save the play to attach it.", { duration: 2200, type: "success" });
      } catch (err) {
        previewEl.classList.remove("is-loading");
        previewEl.removeAttribute("aria-busy");
        if (trigger) trigger.disabled = false;
        renderPending();
        console.warn("Image preparation failed:", err);
        showToast(_playEditorMediaFailure(err, "Could not prepare that image."), {
          type: "error",
          duration: 4000,
        });
      } finally {
        _playEditorPreparingMedia = false;
      }
    });
    if (removeBtn) {
      removeBtn.addEventListener("click", () => {
        if (_playEditorWaitForMedia()) return;
        if (_pendingPlayEditorImage?.url) {
          try { URL.revokeObjectURL(_pendingPlayEditorImage.url); } catch (_err) { /* ignore */ }
        }
        _pendingPlayEditorImage = null;
        renderPending();
      });
    }
    return;
  }

  const sig = getPlayMediaId(play) || (play.seasonMediaIsolated ? "" : playSignature(play));
  if (!sig) {
    previewEl.textContent = "This play needs a stable media ID before an image can be attached.";
    if (trigger) trigger.disabled = true;
    if (removeBtn) removeBtn.disabled = true;
    console.warn("Play image editor unavailable: missing media identity.");
    return;
  }
  const setImageBusy = (message) => {
    previewEl.classList.add("is-loading");
    previewEl.setAttribute("aria-busy", "true");
    previewEl.innerHTML = `<div class="pb-editor-image-placeholder"><strong>${escapeHtml(message)}</strong></div>`;
    if (trigger) trigger.disabled = true;
    if (removeBtn) removeBtn.disabled = true;
  };
  const clearImageBusy = () => {
    previewEl.classList.remove("is-loading");
    previewEl.removeAttribute("aria-busy");
    if (trigger) trigger.disabled = false;
    if (removeBtn) removeBtn.disabled = false;
  };
  const requestPlaybookRefresh = () => {
    if (typeof requestRenderPlaybook === "function") {
      requestRenderPlaybook();
    } else if (typeof renderPlaybook === "function") {
      renderPlaybook();
    }
  };
  const _refreshPreview = async () => {
    const url = (typeof window.playImages.ensureUrlForPlay === "function")
      ? await window.playImages.ensureUrlForPlay(play)
      : ((typeof getPlayImageUrl === "function") ? getPlayImageUrl(play) : null);
    if (url) {
      _renderPlayEditorImagePreview(previewEl, url, "Play diagram preview");
      if (removeBtn) removeBtn.style.display = "";
      if (trigger) trigger.textContent = "Replace Image…";
    } else {
      previewEl.innerHTML = `<div class="pb-editor-image-placeholder">No image</div>`;
      if (removeBtn) removeBtn.style.display = "none";
      if (trigger) trigger.textContent = "Add Image…";
    }
  };
  _refreshPreview();

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    if (generation !== _playEditorMediaGeneration) {
      showToast("The selected image was not prepared. Keep the original file and select it again in the current editor.", {
        type: "warning", duration: 5000,
      });
      return;
    }
    const context = _playEditorImageContext();
    const previousPreview = Array.from(previewEl.childNodes, (node) => node.cloneNode(true));
    try {
      setImageBusy(`Optimizing ${Math.round((file.size || 0) / 1024)} KB image...`);
      const { blob, cloudResult } = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
        try {
          const blob = await window.playImages.compress(file, {
            maxDim: 2400,
            quality: 0.92,
          });
          assertReady();
          if (!_playEditorImageContextIsCurrent(context)) {
            throw new Error("The team, account, or season changed while preparing this image. Keep the original file and reopen the editor.");
          }
          await window.playImages.set(sig, blob);
          assertReady();
          if (!_playEditorImageContextIsCurrent(context)) {
            throw new Error("The team, account, or season changed while saving this image. Keep the original file and review this device.");
          }
          let cloudResult = null;
          if (window.playImages.pushRemote) {
            cloudResult = await window.playImages.pushRemote(play, blob, {
              fresh: true, originEvidence: context.origin,
              workspaceRevisionEvidence: context.workspaceRevisionEvidence,
            });
          }
          assertReady();
          await _refreshPreview();
          return { blob, cloudResult };
        } catch (error) {
          if (error?.code !== "BC_TAB_LOCK_LOST" && error?.code !== "BC_TAB_LOCK_BUSY") {
            try {
              assertReady();
              await _refreshPreview();
            } catch (refreshError) {
              console.warn("Image preview could not be refreshed after attachment failure:", refreshError);
              if (refreshError?.code === "BC_TAB_LOCK_LOST" || refreshError?.code === "BC_TAB_LOCK_BUSY") throw refreshError;
            }
          }
          throw error;
        }
        });
      clearImageBusy();
      const summary =
        typeof window.playImages.describeCompression === "function"
          ? window.playImages.describeCompression(file, blob)
          : null;
      const suffix = summary
        ? `${summary.dimensions ? `${summary.dimensions} • ` : ""}${summary.outputFormatted}${summary.savedPct ? `, ${summary.savedPct}% smaller` : ""}`
        : `${Math.round(blob.size / 1024)} KB`;
      if (cloudResult && cloudResult.blocked) {
        showToast("Image saved locally but needs review. Keep this device; it will not upload automatically.", {
          duration: 7000, type: "warning",
        });
      } else if (cloudResult && cloudResult.queued && cloudResult.ok === false) {
        showToast(`Image saved locally but publishing is paused. ${cloudResult.error || "Keep this device and the original file."}`, {
          duration: 7000, type: "warning",
        });
      } else if (cloudResult && cloudResult.queued) {
        showToast(`Image saved locally; cloud publishing will retry. ${cloudResult.error || "Keep this device online until publishing completes."} (${suffix})`, {
          duration: 7000, type: "warning",
        });
      } else if (cloudResult && cloudResult.ok === false && !cloudResult.skipped) {
        showToast(
          `Image saved locally, but cloud upload failed: ${cloudResult.error || "Unknown error"}`,
          { duration: 7000, type: "warning" },
        );
      } else if (cloudResult && cloudResult.ok) {
        showToast(`Image saved for players (${suffix})`, {
          duration: 2600, type: "success",
        });
      } else {
        showToast(`Image added (${suffix})`, {
          duration: 2200, type: "success",
        });
      }
      requestPlaybookRefresh();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("Image attach failed:", err);
      clearImageBusy();
      if (err?.code === "BC_TAB_LOCK_LOST" || err?.code === "BC_TAB_LOCK_BUSY") {
        previewEl.replaceChildren(...previousPreview);
      }
      showToast(_playEditorMediaFailure(err, "Could not attach that image."), {
        type: "error",
        duration: 4000,
      });
    }
  });

  if (removeBtn) {
    removeBtn.addEventListener("click", async () => {
      try {
        const removed = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
          const ok = await showConfirm("Remove the image attached to this play?", {
            title: "Remove Image", icon: "🗑️", confirmText: "Remove", danger: true,
          });
          if (!ok) return false;
          assertReady();
          if (typeof window.deletePlayImage === "function") {
            await window.deletePlayImage(play);
          } else {
            await window.playImages.delete(sig);
          }
          assertReady();
          await _refreshPreview();
          return true;
        });
        if (!removed) return;
        showToast("Image removed", { duration: 2000 });
        requestPlaybookRefresh();
      } catch (error) {
        console.warn("Image removal failed:", error);
        showToast(_playEditorMediaFailure(error, "Could not remove the image."), { type: "error", duration: 5000 });
      }
    });
  }
}

function _playEditorClipIdentity(play) {
  return JSON.stringify([
    String(play?.play || "").trim().toLowerCase(),
    ...PLAY_GROUP_FIELDS.map(({ key }) => playGroupNames(play?.[key], key).map((v) => v.toLowerCase()).sort()),
  ]);
}

function _playEditorClipDestinations() {
  const destinations = new Map();
  for (const candidate of plays) {
    const sig = window.playClips.sigForPlay(candidate);
    if (!sig || sig.startsWith("signals/")) continue;
    // A shared media ID makes the actual recipient ambiguous.
    destinations.set(sig, destinations.has(sig) ? null : candidate);
  }
  return destinations;
}

function _playEditorClipRecipient(play) {
  return JSON.stringify([play.id, play.personnel, play.formation, play.playTag1, play.playTag2,
    play.formTag1, play.formTag2, play.motion, play.shift, _playEditorClipIdentity(play)]);
}

function _playEditorClipReviewCurrent(review, play, current = _playEditorClipDestinations()) {
  if (review.source !== _playEditorClipIdentity(play)) return false;
  return review.recipients.every(([sig, identity]) => {
    const candidate = current.get(sig);
    return candidate && _playEditorClipRecipient(candidate) === identity;
  });
}

function _playEditorClipGroups(play, isNew) {
  if (typeof plays === "undefined" || !Array.isArray(plays)) return [];
  // A position prefix changes the assignment, but F-Lid and Y-Lid share film.
  const family = (name) => String(name || "").trim().replace(/^[fhxtyz](?:\s*[-–—]\s*|\s+)/i, "")
    .replace(/\s+/g, " ").toLowerCase();
  const name = family(isNew ? document.getElementById("pe-play")?.value : play.play);
  const oppositeNames = new Set();
  const addOpposite = (value) => {
    const other = family(value);
    if (name && other && other !== name) oppositeNames.add(other);
  };
  if (name === "lid") addOpposite("Trash");
  if (name === "trash") addOpposite("Lid");
  if (typeof mirrorPlayText === "function") addOpposite(mirrorPlayText(name));
  const byId = new Map(plays.filter((p) => p.id).map((p) => [String(p.id), p]));
  if (isNew) addOpposite(byId.get(_pendingPlayEditorRelations?.oppositeId)?.play);
  for (const p of plays) {
    if (!p.oppositeId) continue;
    const other = byId.get(String(p.oppositeId));
    if (family(p.play) === name) addOpposite(other?.play);
    if (family(other?.play) === name) addOpposite(p.play);
  }
  const groups = new Map([name, ...oppositeNames].filter(Boolean).map((key) => [key, []]));
  const recipients = _playEditorClipDestinations();
  if (!isNew) recipients.delete(window.playClips.sigForPlay(play));
  for (const [sig, p] of recipients) {
    if (!p) continue;
    const group = groups.get(family(p.play));
    if (!group) continue;
    group.push(sig);
  }
  const choices = Array.from(groups, ([key, targets]) => ({
    label: key[0].toUpperCase() + key.slice(1), targets,
  })).filter((group) => group.targets.length);
  for (const { key, label } of PLAY_GROUP_FIELDS) {
    const value = isNew ? document.getElementById(`pe-${key}`)?.value : play[key];
    const names = new Map(playGroupNames(value, key).map((v) => [v.toLowerCase(), v]));
    for (const [match, display] of names) {
      const targets = new Set();
      for (const [sig, candidate] of recipients) {
        if (candidate && playGroupNames(candidate[key], key).some((v) => v.toLowerCase() === match)) targets.add(sig);
      }
      if (targets.size) choices.push({ label: `${label} · ${display}`, targets: [...targets], custom: true });
    }
  }
  return choices;
}

async function _promptPlayEditorClip(play, isNew, file, savedClip) {
  const generation = _playEditorMediaGeneration;
  const groups = _playEditorClipGroups(play, isNew);
  const selected = () => [...new Set(groups.filter((group) => group.checkbox.checked).flatMap((group) => group.targets))];
  const sourceSig = groups.length && !isNew ? window.playClips.sigForPlay(play) : "";
  const oppositeId = groups.length && isNew ? _pendingPlayEditorRelations?.oppositeId : play.oppositeId;
  const source = groups.length ? _playEditorClipIdentity(isNew ? _playEditorCollectRelationDraft() : play) : "";
  const recipients = new Map();
  if (groups.length) {
    for (const [sig, candidate] of _playEditorClipDestinations()) {
      if (!candidate) continue;
      const name = [candidate.personnel, candidate.formation, candidate.formTag1, candidate.formTag2,
        candidate.shift, candidate.motion, candidate.play, candidate.playTag1, candidate.playTag2]
        .filter(Boolean).join(" ") || candidate.oneWord || "Untitled play";
      recipients.set(sig, { name, identity: _playEditorClipRecipient(candidate) });
    }
  }
  if (savedClip && !groups.length) {
    showToast("No matching plays yet. Assign families or series in Cleanup Data.", { type: "info" });
    return null;
  }
  const options = document.createElement("div");
  options.className = "pb-clip-groups";
  if (groups.length) {
    options.textContent = savedClip ? "Choose where to copy this clip." : "This play is included. Also add to";
    for (const group of groups) {
      const row = document.createElement("label");
      group.checkbox = document.createElement("input");
      group.checkbox.type = "checkbox";
      row.append(group.checkbox, `${group.custom ? "" : "All "}${group.label} (${group.targets.length} additional)`);
      options.append(row);
    }
    const preview = document.createElement("details");
    const count = document.createElement("summary");
    const names = document.createElement("ul");
    preview.append(count, names);
    preview.hidden = true;
    options.append(preview);
    options.addEventListener("change", () => {
      const targets = selected();
      preview.hidden = !targets.length;
      count.textContent = `Review ${targets.length} additional ${targets.length === 1 ? "play" : "plays"}`;
      names.replaceChildren(...targets.map((sig) => {
        const item = document.createElement("li");
        item.textContent = recipients.get(sig).name;
        return item;
      }));
    });
  }
  const title = savedClip ? savedClip.label || "" : file.name.replace(/\.[^.]+$/, "") || file.name;
  const label = await showPrompt("Clip title (optional)", title.slice(0, 120).replace(/[\uD800-\uDBFF]$/, ""), {
    title: savedClip ? "Copy Clip" : "Add Clip", iconName: "video",
    confirmText: savedClip ? "Copy" : isNew ? "Add Clip" : "Upload",
    maxLength: 120, extraContent: groups.length ? options : null,
  });
  if (label === null) return null;
  if (generation !== _playEditorMediaGeneration) throw new Error("The editor changed. Select the clip again.");
  const targets = selected();
  if (savedClip && !targets.length) {
    showToast("No plays selected. Nothing copied.", { type: "info" });
    return null;
  }
  const review = targets.length ? {
    source, sourceSig, oppositeId,
    recipients: targets.map((sig) => [sig, recipients.get(sig).identity]),
  } : null;
  return { label: label.trim(), targets, review };
}

async function _uploadPlayEditorClip(play, clip, assertReady, savedClip = null) {
  const api = window.playClips;
  const { file, label, targets, originEvidence } = clip;
  if (!targets?.length && !savedClip && !clip.review) return api.upload(play, file, label, { originEvidence });
  if (!targets?.length) throw new Error("Select the destination plays again.");
  const sourceSig = api.sigForPlay(play);
  const checkReview = () => {
    assertReady();
    const destinations = _playEditorClipDestinations();
    const current = destinations.get(sourceSig);
    if (!current || current.id !== play.id || !clip.review ||
        (clip.review.sourceSig && (clip.review.sourceSig !== sourceSig || current.oppositeId !== clip.review.oppositeId)) ||
        !_playEditorClipReviewCurrent(clip.review, current, destinations)) {
      throw new Error("The play or clip destinations changed. Review the selection and try again.");
    }
  };
  checkReview();
  // Use exactly the IDs shown in the review, even if the editor has since closed.
  const sigs = new Set(clip.review.recipients.map(([sig]) => sig));
  if (sigs.has(sourceSig) || targets.length !== sigs.size || targets.some((sig) => !sigs.has(sig))) {
    throw new Error("The selected plays changed. Review the clip destinations again.");
  }
  const ordered = savedClip ? targets : [sourceSig, ...targets];
  let prepared;
  if (savedClip) {
    const response = await fetch(api.fileUrl(play, savedClip.id), { credentials: "same-origin" });
    if (response.status !== 200) throw new Error("Could not load the complete saved clip.");
    const uploadFile = await response.blob();
    if (!uploadFile.size || (savedClip.size && Number(savedClip.size) !== uploadFile.size) || !uploadFile.type.startsWith("video/")) throw new Error("Could not read the saved video.");
    prepared = { uploadFile, uploadDuration: savedClip.duration };
  } else {
    prepared = await api.prepareSilentVideoUpload(file);
  }
  let uploaded = 0;
  let duplicates = 0;
  let full = 0;
  let queued = 0;
  let error = "";
  // Each destination needs its own retry identity, but encoding only runs once.
  for (const sig of ordered) {
    assertReady();
    try {
      const existing = await api.listForSig(sig, { force: true });
      assertReady();
      if (existing.length >= api.MAX_CLIPS) {
        full++;
        continue;
      }
      checkReview();
      const result = await api.uploadPreparedWithRetryForSig(sig, { ...prepared }, label, {
        originEvidence, idempotencyKey: `group-clip-${crypto.randomUUID()}`,
        beforeSend: checkReview,
      });
      if (!result?.ok) {
        error = result?.error || "Review this device before retrying.";
        break;
      }
      if (result.duplicate) duplicates++;
      else if (result.queued) queued++;
      else uploaded++;
    } catch (err) {
      error = err.message || "Upload failed.";
      break;
    }
  }
  const remaining = ordered.length - uploaded - full - queued - duplicates;
  const summary = [`Clip added to ${uploaded} of ${ordered.length} plays.`,
    duplicates && `${duplicates} already had this clip.`, full && `${full} already full.`, queued && `${queued} queued for retry.`,
    remaining && `${remaining} unconfirmed.`, error].filter(Boolean).join(" ");
  showToast(summary, { type: full || remaining ? "warning" : queued ? "info" : "success", duration: 6500 });
  return { ok: !remaining, batch: true };
}

function _wirePlayEditorClips(play, isNew) {
  if (typeof window.playClips === "undefined") return;
  const listEl = document.getElementById("peClipsList");
  if (!listEl) return;
  const actionsEl = document.getElementById("peClipsActions");
  const countEl = document.getElementById("peClipsCount");
  const fileInput = document.getElementById("peClipFile");
  const canManage = window.playClips.canManage();
  const generation = _playEditorMediaGeneration;

  const trigger = actionsEl
    ? actionsEl.querySelector('button[data-target="peClipFile"]')
    : null;

  if (isNew) {
    if (!canManage) {
      listEl.innerHTML = `<div class="pb-editor-clips-empty">Only coaches can add clips.</div>`;
      if (actionsEl) actionsEl.style.display = "none";
      return;
    }
    const renderPendingClips = () => {
      if (countEl) {
        countEl.textContent = _pendingPlayEditorClips.length
          ? `(${_pendingPlayEditorClips.length}/${window.playClips.MAX_CLIPS})`
          : "";
      }
      if (!_pendingPlayEditorClips.length) {
        listEl.innerHTML = `<div class="pb-editor-clips-empty">No clips selected yet.</div>`;
      } else {
        listEl.innerHTML = _pendingPlayEditorClips.map((clip, idx) => `
          <div class="pb-editor-clip" data-pending-clip-idx="${idx}">
            <div class="pb-editor-clip-meta">
              <span class="pb-editor-clip-label">${escapeHtml(clip.label || clip.file.name || "Clip")}</span>
              <span class="pb-editor-clip-sub">${(clip.file.size / (1024 * 1024)).toFixed(1)} MB • uploads when saved${clip.targets?.length ? ` to ${clip.targets.length + 1} plays` : ""}</span>
            </div>
            <button type="button" class="btn btn-sm btn-danger pb-editor-clip-remove" data-pending-clip-remove="${idx}">Remove</button>
          </div>
        `).join("");
      }
      if (trigger) {
        const atMax = _pendingPlayEditorClips.length >= window.playClips.MAX_CLIPS;
        trigger.disabled = atMax;
        trigger.textContent = atMax ? "Max 3 clips" : "Add Clip…";
        trigger.title = "Clips will upload when you save this play.";
      }
      listEl.querySelectorAll("[data-pending-clip-remove]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (_playEditorWaitForMedia()) return;
          const idx = Number(btn.getAttribute("data-pending-clip-remove"));
          if (Number.isInteger(idx)) _pendingPlayEditorClips.splice(idx, 1);
          renderPendingClips();
        });
      });
    };
    renderPendingClips();
    if (fileInput) {
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = "";
        if (!file) return;
        if (generation !== _playEditorMediaGeneration || _playEditorSaving || _playEditorPreparingMedia) {
          showToast("The selected clip was not prepared. Keep the original file and select it again in the current editor.", {
            type: "warning", duration: 5000,
          });
          return;
        }
        const originEvidence = window.mediaUploadOutbox?.captureOriginEvidence?.() || null;
        if (_pendingPlayEditorClips.length >= window.playClips.MAX_CLIPS) {
          showToast(`This play can have up to ${window.playClips.MAX_CLIPS} clips.`, {
            type: "error",
            duration: 3000,
          });
          return;
        }
        _playEditorPreparingMedia = true;
        try {
          const selected = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
            const selection = await _promptPlayEditorClip(play, true, file);
            if (!selection) return false;
            assertReady();
            _pendingPlayEditorClips.push({ file, ...selection, originEvidence });
            return true;
          });
          if (!selected) return;
          renderPendingClips();
          showToast("Clip ready. Save the play to upload it.", { duration: 2200, type: "success" });
        } catch (error) {
          console.warn("Clip preparation failed:", error);
          showToast(_playEditorMediaFailure(error, "Could not prepare that clip."), { type: "error", duration: 5000 });
        } finally {
          _playEditorPreparingMedia = false;
        }
      });
    }
    return;
  }

  const sig = window.playClips.sigForPlay(play);
  if (!sig || sig.startsWith("signals/")) {
    listEl.innerHTML = `<div class="pb-editor-clips-empty">This play has no stable signature for clips.</div>`;
    if (actionsEl) actionsEl.style.display = "none";
    return;
  }

  const requestPlaybookRefresh = () => {
    if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
    else if (typeof renderPlaybook === "function") renderPlaybook();
  };

  const render = (clips) => {
    const safeClips = Array.isArray(clips) ? clips : [];
    if (countEl) {
      countEl.textContent = safeClips.length
        ? `(${safeClips.length}/${window.playClips.MAX_CLIPS})`
        : "";
    }
    if (!safeClips.length) {
      listEl.innerHTML = `<div class="pb-editor-clips-empty">No clips yet.</div>`;
    } else {
      listEl.innerHTML = safeClips
        .map((clip) => {
          const url = clip.url || window.playClips.fileUrl(play, clip.id);
          const meta = [];
          if (clip.duration) meta.push(`${clip.duration}s`);
          if (clip.size) meta.push(`${(clip.size / (1024 * 1024)).toFixed(1)} MB`);
          return `<div class="pb-editor-clip" data-clip-id="${escapeHtml(clip.id)}">
        <video class="pb-editor-clip-video" autoplay loop muted preload="auto" playsinline disablepictureinpicture controlslist="nodownload noplaybackrate noremoteplayback" src="${escapeHtml(url)}"></video>
        <div class="pb-editor-clip-meta">
          <span class="pb-editor-clip-label">${escapeHtml(clip.label || "Clip")}</span>
          <span class="pb-editor-clip-sub">${escapeHtml(meta.join(" • "))}</span>
          ${canManage ? `<button type="button" class="btn btn-sm btn-secondary" data-clip-copy="${escapeAttr(clip.id)}">Copy to plays…</button>` : ""}
        </div>
        ${canManage ? `<button type="button" class="btn btn-sm btn-danger pb-editor-clip-remove" data-clip-remove="${escapeHtml(clip.id)}">Remove</button>` : ""}
      </div>`;
        })
        .join("");
    }
    if (trigger) {
      const atMax = safeClips.length >= window.playClips.MAX_CLIPS;
      trigger.disabled = atMax;
      trigger.textContent = atMax ? "Max 3 clips" : "Add Clip…";
    }
    if (typeof window.playClips?.configureLoopPreviewVideo === "function") {
      listEl.querySelectorAll(".pb-editor-clip-video").forEach((video) => {
        window.playClips.configureLoopPreviewVideo(video);
      });
    }
    if (canManage) {
      listEl.querySelectorAll("[data-clip-copy]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const saved = safeClips.find((item) => String(item.id) === btn.dataset.clipCopy);
          if (!saved || generation !== _playEditorMediaGeneration) return;
          const originEvidence = window.mediaUploadOutbox?.captureOriginEvidence?.() || null;
          btn.disabled = true;
          try {
            await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
              const selection = await _promptPlayEditorClip(play, false, null, saved);
              if (!selection) return;
              assertReady();
              btn.textContent = "Copying…";
              await _uploadPlayEditorClip(play, { ...selection, originEvidence }, assertReady, saved);
              requestPlaybookRefresh();
            });
          } catch (err) {
            showToast(_playEditorMediaFailure(err, "Could not copy clip."), { type: "error" });
          } finally {
            btn.disabled = false;
            btn.textContent = "Copy to plays…";
          }
        });
      });
      listEl.querySelectorAll("[data-clip-remove]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.getAttribute("data-clip-remove");
          try {
            const res = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
              const ok = await showConfirm("Remove this clip for everyone?", {
                title: "Remove Clip",
                icon: "🗑️",
                confirmText: "Remove",
                danger: true,
              });
              if (!ok) return null;
              assertReady();
              btn.disabled = true;
              return window.playClips.remove(play, id);
            });
            if (!res) return;
            render(res.clips || []);
            showToast("Clip removed", { duration: 1800 });
            requestPlaybookRefresh();
          } catch (err) {
            btn.disabled = false;
            console.warn("Clip removal failed:", err);
            showToast(_playEditorMediaFailure(err, "Could not remove clip."), {
              type: "error",
              duration: 4000,
            });
          }
        });
      });
    }
  };

  (async () => {
    let clips = [];
    try {
      clips = await window.playClips.list(play);
    } catch (_err) {
      clips = [];
    }
    render(clips);
  })();

  if (canManage && fileInput) {
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      if (generation !== _playEditorMediaGeneration) {
        showToast("The selected clip was not prepared. Keep the original file and select it again in the current editor.", {
          type: "warning", duration: 5000,
        });
        return;
      }
      const originEvidence = window.mediaUploadOutbox?.captureOriginEvidence?.() || null;
      try {
        const outcome = await window.workspaceTabCoordinator.trackWorkspaceWriter(async (assertReady) => {
          const selection = await _promptPlayEditorClip(play, false, file);
          if (!selection) return null;
          assertReady();
          if (trigger) {
            trigger.disabled = true;
            trigger.textContent = "Uploading…";
          }
          const result = await _uploadPlayEditorClip(play, { ...selection, file, originEvidence }, assertReady);
          assertReady();
          if (!result || typeof result.ok !== "boolean" || result.queued || (!result.ok && !result.batch)) {
            return { result, clips: null };
          }
          const clips = await window.playClips.list(play);
          return { result, clips };
        });
        if (!outcome) return;
        const { result, clips } = outcome;
        if (!result || typeof result.ok !== "boolean") {
          throw new Error("Clip upload status could not be confirmed. Keep the original file and review this device.");
        }
        if (result.queued) {
          if (trigger) {
            trigger.disabled = false;
            trigger.textContent = "Add Clip…";
          }
          if (result.ok === false) {
            const status = result.retryable ? "publishing is paused" : "will not upload automatically";
            showToast(`Clip saved on this device but ${status}. ${result.error || "Keep this device and the original file for review."}`, { type: "warning", duration: 7000 });
          } else {
            showToast("Clip saved on this device and will upload when the connection is ready.", { type: "info", duration: 4200 });
          }
          return;
        }
        if (result.batch) {
          render(clips);
          requestPlaybookRefresh();
          return;
        }
        if (!result.ok) throw new Error(result.error || "Clip upload failed. Keep the original file.");
        render(clips);
        showToast("Clip uploaded", { duration: 2000, type: "success" });
        requestPlaybookRefresh();
      } catch (err) {
        if (trigger) {
          trigger.disabled = false;
          trigger.textContent = "Add Clip…";
        }
        console.warn("Clip upload failed:", err);
        showToast(_playEditorMediaFailure(err, "Upload failed."), {
          type: "error",
          duration: 4500,
        });
      }
    });
  }
}

function _peTutorialDuration(seconds) {
  const total = Math.round(Number(seconds) || 0);
  if (!total) return "";
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

const _PE_TUTORIAL_STATUS_LABELS = {
  uploading: "Uploading…",
  processing: "Processing…",
  ready: "Ready",
  error: "Failed",
};

function _wirePlayEditorTutorials(play, isNew) {
  if (typeof window.playVideos === "undefined" || !window.playVideos.canManage()) return;
  const listEl = document.getElementById("peTutorialsList");
  if (!listEl || isNew) return;
  const countEl = document.getElementById("peTutorialsCount");
  const actionsEl = document.getElementById("peTutorialsActions");
  const fileInput = document.getElementById("peTutorialFile");
  const trigger = actionsEl
    ? actionsEl.querySelector('button[data-target="peTutorialFile"]')
    : null;
  const generation = _playEditorMediaGeneration;
  const mediaId = window.playVideos.mediaIdFor(play);
  if (!mediaId) {
    listEl.innerHTML = `<div class="pb-editor-clips-empty">This play needs a stable media ID before a tutorial can be attached.</div>`;
    if (actionsEl) actionsEl.style.display = "none";
    return;
  }

  let pollTimer = null;
  let pollsLeft = 30; // bounded: up to 5 minutes of 10s checks while open

  const requestPlaybookRefresh = () => {
    if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
    else if (typeof renderPlaybook === "function") renderPlaybook();
  };

  const render = (videos) => {
    if (generation !== _playEditorMediaGeneration || !listEl.isConnected) return;
    const ready = videos.filter((video) => video.status === "ready").length;
    if (countEl) countEl.textContent = videos.length ? `(${ready}/${videos.length} ready)` : "";
    if (!videos.length) {
      listEl.innerHTML = `<div class="pb-editor-clips-empty">No tutorial videos yet.</div>`;
    } else {
      listEl.innerHTML = videos.map((video) => {
        const orientation = video.orientation === "portrait" ? "📱 Portrait" : video.orientation === "landscape" ? "🖥️ Landscape" : "";
        const duration = _peTutorialDuration(video.durationSeconds);
        const sub = video.status === "ready"
          ? [duration, orientation].filter(Boolean).join(" • ")
          : video.status === "error"
            ? (video.errorDetail || "Stream could not process this video.")
            : "Players will see it once processing finishes and the play is published.";
        return `
          <div class="pb-editor-clip pb-editor-tutorial" data-tutorial-uid="${escapeHtml(video.uid)}">
            <div class="pb-editor-clip-meta">
              <span class="pb-editor-clip-label">${escapeHtml(video.label || "Tutorial video")}
                <span class="pb-tutorial-status pb-tutorial-status--${escapeHtml(video.status)}">${_PE_TUTORIAL_STATUS_LABELS[video.status] || escapeHtml(video.status)}</span>
              </span>
              <span class="pb-editor-clip-sub">${escapeHtml(sub)}</span>
            </div>
            ${video.status === "ready" ? `<button type="button" class="btn btn-sm btn-secondary" data-tutorial-watch="${escapeHtml(video.uid)}">▶ Watch</button>` : ""}
            <button type="button" class="btn btn-sm btn-danger" data-tutorial-remove="${escapeHtml(video.uid)}">Remove</button>
          </div>`;
      }).join("");
    }
    listEl.querySelectorAll("[data-tutorial-watch]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.getAttribute("data-tutorial-watch");
        if (typeof window.openPlayTutorialViewer === "function") {
          window.openPlayTutorialViewer(play, "", { uid, returnFocus: btn });
        }
      });
    });
    listEl.querySelectorAll("[data-tutorial-remove]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.getAttribute("data-tutorial-remove");
        const confirmed = await showConfirm("Remove this tutorial video for every coach and player? The cloud copy is deleted.", {
          title: "Remove Tutorial", icon: "🎥", confirmText: "Remove", danger: true,
        });
        if (!confirmed) return;
        btn.disabled = true;
        try {
          const videos = await window.playVideos.remove(uid);
          window.playVideos.invalidateIndex();
          render(videos);
          showToast("Tutorial video removed", { duration: 1800 });
          requestPlaybookRefresh();
        } catch (err) {
          btn.disabled = false;
          console.warn("Tutorial removal failed:", err);
          showToast(err?.message || "Could not remove the tutorial video.", { type: "error", duration: 4500 });
        }
      });
    });
    const unfinished = videos.some((video) => video.status === "uploading" || video.status === "processing");
    if (unfinished && pollsLeft > 0) {
      pollsLeft -= 1;
      clearTimeout(pollTimer);
      pollTimer = setTimeout(reload, 10000);
    }
  };

  const reload = async () => {
    if (generation !== _playEditorMediaGeneration || !listEl.isConnected) return;
    try {
      const hadNoReady = !listEl.querySelector(".pb-tutorial-status--ready");
      const videos = await window.playVideos.listForMediaId(mediaId);
      render(videos);
      if (hadNoReady && videos.some((video) => video.status === "ready")) {
        window.playVideos.invalidateIndex();
        requestPlaybookRefresh();
      }
    } catch (err) {
      if (generation !== _playEditorMediaGeneration || !listEl.isConnected) return;
      // 503 means Stream is not configured yet; show that state honestly.
      listEl.innerHTML = `<div class="pb-editor-clips-empty">${escapeHtml(
        err?.status === 503
          ? "Tutorial video storage is not configured yet."
          : err?.message || "Tutorial videos could not be loaded.",
      )}</div>`;
      if (actionsEl && err?.status === 503) actionsEl.style.display = "none";
    }
  };
  reload();

  if (fileInput) {
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      if (generation !== _playEditorMediaGeneration) return;
      const label = await showPrompt("Label this tutorial (optional):", "", {
        title: "Add Tutorial Video",
        icon: "🎥",
        placeholder: "e.g. QB read progression",
      });
      if (label === null) return;
      if (trigger) {
        trigger.disabled = true;
        trigger.textContent = "Uploading… 0%";
      }
      try {
        await window.playVideos.upload(play, file, {
          label,
          onProgress: (fraction) => {
            if (trigger) trigger.textContent = `Uploading… ${Math.round(fraction * 100)}%`;
          },
        });
        if (trigger) {
          trigger.disabled = false;
          trigger.textContent = "Add Tutorial Video…";
        }
        showToast("Tutorial uploaded. Processing in the cloud…", { duration: 2500, type: "success" });
        pollsLeft = 30;
        reload();
      } catch (err) {
        if (trigger) {
          trigger.disabled = false;
          trigger.textContent = "Add Tutorial Video…";
        }
        console.warn("Tutorial upload failed:", err);
        showToast(err?.message || "The tutorial upload failed. Keep the original file and try again.", {
          type: "error",
          duration: 5000,
        });
        reload();
      }
    });
  }
}

function _flushPendingPlayEditorMedia(play) {
  window.workspaceTabCoordinator.trackWorkspaceWriter((assertReady) => {
    const tasks = [];
    if (_pendingPlayEditorImage?.blob && typeof window.playImages !== "undefined") {
      const imageBlob = _pendingPlayEditorImage.blob;
      const context = _pendingPlayEditorImage.context;
      tasks.push((async () => {
        if (!context || !_playEditorImageContextIsCurrent(context)) {
          throw new Error("The team, account, or season changed before the image was attached.");
        }
        const sig = getPlayMediaId(play) || (play.seasonMediaIsolated ? "" : playSignature(play));
        if (!sig) throw new Error("Image could not attach because this play has no stable signature.");
        await window.playImages.set(sig, imageBlob);
        assertReady();
        if (!_playEditorImageContextIsCurrent(context)) {
          throw new Error("The team, account, or season changed while saving the image.");
        }
        if (window.playImages.pushRemote) {
          const cloudResult = await window.playImages.pushRemote(play, imageBlob, {
            fresh: true, originEvidence: context.origin,
            workspaceRevisionEvidence: context.workspaceRevisionEvidence,
          });
          if (cloudResult && cloudResult.ok === false && !cloudResult.skipped) {
            throw new Error(`Image saved locally, but cloud upload failed: ${cloudResult.error || "Unknown error"}`);
          }
          return cloudResult;
        }
      })());
    }
    if (_pendingPlayEditorClips.length && typeof window.playClips !== "undefined") {
      // Serialize uploads sharing the same play so each sees the previous manifest.
      let previous = Promise.resolve();
      _pendingPlayEditorClips.forEach((clip) => {
        const task = previous.then(() => {
          assertReady();
          return _uploadPlayEditorClip(play, clip, assertReady);
        });
        tasks.push(task);
        previous = task.catch(() => {});
      });
    }
    return Promise.allSettled(tasks);
  }).then((results) => {
    if (!results.length) return;
    results = results.filter((result) => !result.value?.batch);
    if (!results.length) {
      if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
      return;
    }
    const failed = results.filter((result) => result.status === "rejected");
    const held = results.find((result) => result.status === "fulfilled" && result.value?.ok === false && !result.value?.skipped);
    const queued = results.some((result) => result.status === "fulfilled" && result.value?.queued);
    if (failed.length) {
      const first = failed[0].reason;
      showToast(`Some media could not be attached or confirmed. Keep the original files and review this device.${first?.message ? ` ${first.message}` : ""}`, {
        type: "warning",
        duration: 7000,
      });
    } else if (held) {
      showToast(`Media saved on this device but needs review and will not upload automatically. ${held.value.error || "Keep this device and the original files."}`, {
        type: "warning", duration: 7000,
      });
    } else if (queued) {
      showToast("Media saved on this device and will upload when the connection is ready.", { type: "info", duration: 4200 });
    } else {
      showToast("Media attached to new play", { type: "success", duration: 2400 });
    }
    if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
    else if (typeof renderPlaybook === "function") renderPlaybook();
  }).catch((error) => {
    console.error("New-play media attachment could not be confirmed:", error);
    showToast("Media attachment could not be confirmed. Keep the original files and review this device.", {
      type: "warning", duration: 7000,
    });
  });
}

async function playEditorPrev() {
  if (_hasScriptEditorNavigation()) {
    if (_editingScriptNavPosition <= 0) return;
    if (!await _autoSaveCurrentEditorFields()) return;
    const nextPosition = _editingScriptNavPosition - 1;
    const scriptIndex = _editingScriptNavIndexes[nextPosition];
    const scriptPlay = script?.[scriptIndex];
    if (!scriptPlay || scriptPlay.isSeparator) return;
    openPlayEditorForPlay(scriptPlay, {
      scriptIndex,
      scriptIndexes: _editingScriptNavIndexes,
    });
    return;
  }
  const currentIndex = filteredPlays.indexOf(plays[_editingMasterIdx]);
  if (currentIndex <= 0) return;
  const nextPlay = filteredPlays[currentIndex - 1];
  if (!await _autoSaveCurrentEditorFields()) return;
  const nextIndex = filteredPlays.indexOf(nextPlay);
  if (nextIndex < 0) {
    showToast("The previous play is no longer in the filtered list. Review the playbook before navigating.", { type: "warning" });
    return;
  }
  openPlayEditor(nextIndex);
}

async function playEditorNext() {
  if (_hasScriptEditorNavigation()) {
    if (_editingScriptNavPosition >= _editingScriptNavIndexes.length - 1) return;
    if (!await _autoSaveCurrentEditorFields()) return;
    const nextPosition = _editingScriptNavPosition + 1;
    const scriptIndex = _editingScriptNavIndexes[nextPosition];
    const scriptPlay = script?.[scriptIndex];
    if (!scriptPlay || scriptPlay.isSeparator) return;
    openPlayEditorForPlay(scriptPlay, {
      scriptIndex,
      scriptIndexes: _editingScriptNavIndexes,
    });
    return;
  }
  const currentIndex = filteredPlays.indexOf(plays[_editingMasterIdx]);
  if (currentIndex < 0 || currentIndex >= filteredPlays.length - 1) return;
  const nextPlay = filteredPlays[currentIndex + 1];
  if (!await _autoSaveCurrentEditorFields()) return;
  const nextIndex = filteredPlays.indexOf(nextPlay);
  if (nextIndex < 0) {
    showToast("The next play is no longer in the filtered list. Review the playbook before navigating.", { type: "warning" });
    return;
  }
  openPlayEditor(nextIndex);
}

async function _autoSaveCurrentEditorFields() {
  if (_editingMasterIdx < 0 || !document.getElementById("playEditorBody")) return false;
  // Do not manually copy DOM values here. While editing a personnel variant,
  // those values are an effective display and may include inherited fields.
  // savePlayEditor owns the only write boundary and keeps those edits scoped
  // to the variant's override object.
  return await savePlayEditor({ keepOpen: true, suppressFeedback: true }) === true;
}

// ── Related plays (opposite / same-as) ───────────────────────────────────
// Saved plays link immediately through play-relations.js. An unsaved play has
// no id yet, so its picks are held in _pendingPlayEditorRelations and written
// in the same atomic save as the play itself.

function _playEditorPendingRelationCount() {
  const pending = _pendingPlayEditorRelations;
  if (!pending) return 0;
  return (pending.oppositeId ? 1 : 0) + pending.sameAsIds.length + (pending.canPlayId ? 1 : 0);
}

function _playEditorFindPlayById(id) {
  const key = String(id || "").trim();
  return key ? plays.find((play) => String(play?.id || "").trim() === key) || null : null;
}

function _playEditorRelationSets() {
  if (_editingMasterIdx >= 0) return getPlayRelations(plays[_editingMasterIdx]);
  const pending = _pendingPlayEditorRelations || { oppositeId: "", sameAsIds: [], canPlayId: "" };
  return {
    opposite: _playEditorFindPlayById(pending.oppositeId),
    sameAs: pending.sameAsIds.map(_playEditorFindPlayById).filter(Boolean),
    can: _playEditorFindPlayById(pending.canPlayId),
  };
}

function _playEditorRelationChip(kind, play) {
  const label = getPlayRelationLabel(play);
  const noun = kind === "opposite" ? "opposite" : kind === "can" ? "can play" : "same-as play";
  return `<span class="pb-rel-chip"><span class="pb-rel-chip-text">${escapeHtml(label)}</span>` +
    `<button type="button" class="pb-rel-chip-remove" data-action="unlinkPlayEditorRelation" data-arg="${kind}:${escapeAttr(String(play.id || ""))}" ` +
    `aria-label="Unlink ${noun} ${escapeAttr(label)}" title="Unlink">×</button></span>`;
}

function _playEditorRelationsMarkup(isNew) {
  const { opposite, sameAs, can } = _playEditorRelationSets();
  const none = `<span class="pb-rel-none">None</span>`;
  const hint = !opposite && _editingMasterIdx >= 0 ? getGroupOppositeHint(plays[_editingMasterIdx]) : null;
  const hintText = hint
    ? hint.conflict
      ? `<span class="pb-rel-none">Same-as group has different opposites. Pick one.</span>`
      : `<span class="pb-rel-none">Via same-as group: ${escapeHtml(getPlayRelationLabel(hint.play))}</span>`
    : "";
  return `<div class="pb-editor-section-title">${communicationIcon("link")} Related Plays</div>
    <p class="pb-editor-hint">Opposite is the mirror image (Rip ↔ Liz, Rt ↔ Lt). Same as is a different call for the same play. Links go both ways. Can is the bad-situation fallback; it is one-way.${isNew ? " This play is not saved yet, so links are saved together with it when you press Save." : ""}</p>
    <div class="pb-rel-row">
      <span class="pb-rel-label" id="peRelOppositeLabel">Opposite</span>
      <div class="pb-rel-chips" aria-labelledby="peRelOppositeLabel">${opposite ? _playEditorRelationChip("opposite", opposite) : hintText || none}</div>
      <button type="button" class="btn btn-sm btn-secondary pb-rel-add" data-action="findPlayEditorOpposite">${opposite ? "Change opposite…" : "Find opposite…"}</button>
    </div>
    <div class="pb-rel-row">
      <span class="pb-rel-label" id="peRelSameAsLabel">Same as</span>
      <div class="pb-rel-chips" aria-labelledby="peRelSameAsLabel">${sameAs.length ? sameAs.map((play) => _playEditorRelationChip("sameAs", play)).join("") : none}</div>
      <button type="button" class="btn btn-sm btn-secondary pb-rel-add" data-action="addPlayEditorSameAs">Add same-as…</button>
    </div>
    <div class="pb-rel-row">
      <span class="pb-rel-label" id="peRelCanLabel">${communicationIcon("arrow-back-up")} Can</span>
      <div class="pb-rel-chips" aria-labelledby="peRelCanLabel">${can ? _playEditorRelationChip("can", can) : none}</div>
      <button type="button" class="btn btn-sm btn-secondary pb-rel-add" data-action="findPlayEditorCan">${can ? "Change can…" : "Find can…"}</button>
    </div>`;
}

function _buildPlayEditorRelationsSection(isNew) {
  return `<div class="pb-editor-section pb-editor-relations" id="peRelations">${_playEditorRelationsMarkup(isNew)}</div>`;
}

function _focusPlayEditorRelationLauncher(action) {
  if (action) focusLayerElement(document.querySelector(`#peRelations [data-action="${action}"]`));
}

function _renderPlayEditorRelations(launcherAction) {
  const host = document.getElementById("peRelations");
  if (!host || !document.getElementById("playEditorOverlay")?.classList.contains("visible")) return;
  const active = document.activeElement;
  const focusAction = host.contains(active) && active.matches(".pb-rel-add") ? active.dataset.action : "";
  setInnerHTML(host, _playEditorRelationsMarkup(_editingMasterIdx < 0));
  _focusPlayEditorRelationLauncher(launcherAction || focusAction);
}

function togglePlayEditorDown(value) {
  const input = document.getElementById("pe-preferredDown");
  if (!input || input.disabled) return;
  const selected = [];
  for (const button of input.parentElement.querySelectorAll('[data-action="togglePlayEditorDown"]')) {
    const active = button.getAttribute("aria-pressed") === "true";
    if (button.dataset.arg === String(value)) button.setAttribute("aria-pressed", String(!active));
    if (button.getAttribute("aria-pressed") === "true") selected.push(button.dataset.arg);
  }
  input.value = selected.join(",");
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function _playEditorRefreshLivePreview() {
  const preview = document.getElementById("playEditorPreview");
  if (!preview || !document.getElementById("playEditorBody")) return;
  const draft = _playEditorCollectRelationDraft();
  const answers = document.getElementById("peConstraintMatches");
  if (answers) {
    const terms = playConstraintTerms(draft);
    const runtime = terms.length ? getPlaybookRuntimeIndex() : null;
    if (runtime && !runtime.constraintAnswers) runtime.constraintAnswers = constraintAnswerIndex(plays);
    const index = runtime?.constraintAnswers;
    const text = terms.map((term) => {
      const rows = matchingConstraintAnswers(index, plays[_editingMasterIdx] || draft, term);
      if (!rows.length) return term + " — no matching play";
      const names = rows.slice(0, 3).map((p) => [p.personnel, p.formation, p.play || p.basePlay || p.oneWord].filter(Boolean).join(" "));
      return `${term} — ${rows.length} match${rows.length === 1 ? "" : "es"} · ${names.join(", ")}${rows.length > 3 ? " …" : ""}`;
    }).join(" • ");
    if (answers.textContent !== text) answers.textContent = text;
  }
  const matches = document.getElementById("pePreferenceMatches");
  if (matches) {
    const ids = new Set(findMatchingCategories(draft));
    const names = CALLSHEET_CATEGORIES.filter((cat) => ids.has(cat.id) && (
      cat.down || cat.distance || cat.situation || cat.position || cat.id === "p-and-10" ||
      cat.id === "openers" || matchPlayPreferenceCriteria(draft, cat.criteria || {}) === true
    )).map((cat) => getCategoryDisplayName(cat));
    const text = names.length ? "Call Sheet preference matches · " + names.join(" · ") : "No Call Sheet preference matches";
    if (matches.textContent !== text) matches.textContent = text;
  }
  const call = getFullCall(draft, { showLineCall: false });
  if (String(call || "").trim()) {
    preview.innerHTML = call;
    preview.classList.remove("is-empty");
  } else {
    preview.textContent = "Name your play";
    preview.classList.add("is-empty");
  }
  preview.style.display = "";
}

function _playEditorWireLivePreview(body) {
  if (!body || body.dataset.livePreviewWired === "1") return;
  body.dataset.livePreviewWired = "1";
  const refresh = () => _playEditorRefreshLivePreview();
  body.addEventListener("input", refresh);
  body.addEventListener("change", refresh);
}

// Phones lead with the whole Core group (type, personnel, formation, play name, ...); the rest of the editor follows below it.
function jumpToPlayEditorSection(event) {
  const select = event.target;
  const body = document.getElementById("playEditorBody");
  if (!select.value || !body || body.inert) return;
  const heading = body.querySelectorAll(".pb-editor-section-title")[Number(select.value)];
  select.value = "";
  if (!heading) return;
  if (heading.matches('[data-action="toggleCollapsiblePanel"][aria-expanded="false"]')) {
    toggleCollapsiblePanel(heading);
  }
  if (!heading.matches("button, [tabindex]")) heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  body.scrollTop += heading.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
}

function _playEditorMoveCoreToTop(body) {
  if (!body || !document.body.classList.contains("is-mobile-screen")) return;
  const core = [...body.querySelectorAll(".pb-editor-section")].find((section) =>
    section.querySelector(".pb-editor-section-title")?.textContent.trim().startsWith("Core"),
  );
  if (!core) return;
  const lead = document.createElement("div");
  lead.className = "pb-editor-lead";
  lead.appendChild(core);
  body.prepend(lead);
}

function _playEditorCollectRelationDraft() {
  const draft = {};
  document.querySelectorAll("#playEditorBody [data-field]").forEach((el) => {
    draft[el.dataset.field] = String(el.value || "").trim();
  });
  return draft;
}

async function _playEditorPickRelation(kind, { trigger, ...options } = {}) {
  if (_playEditorSaving || _playEditorWaitForMedia() || !document.getElementById("peRelations")) return null;
  focusLayerElement(trigger);
  const launcherAction = trigger?.dataset.action;
  if (_editingMasterIdx < 0) {
    const pending = _pendingPlayEditorRelations;
    const picked = await pickPlayRelation(_playEditorCollectRelationDraft(), kind, { deferLink: true });
    if (!picked || _editingMasterIdx >= 0 || pending !== _pendingPlayEditorRelations || !pending) return picked;
    const id = String(picked.id || "");
    if (kind === "opposite") {
      pending.oppositeId = id;
      pending.sameAsIds = pending.sameAsIds.filter((other) => other !== id);
    } else if (kind === "can") {
      pending.canPlayId = id;
    } else if (id !== pending.oppositeId && !pending.sameAsIds.includes(id)) {
      pending.sameAsIds.push(id);
    }
    _renderPlayEditorRelations(launcherAction);
    return picked;
  }
  if (!_playEditorDraftMatches(_playEditorFormSnapshot)) {
    showToast("Save your play edits first. “Save & add opposite” saves and links in one step.", { type: "warning", duration: 6000 });
    return null;
  }
  const play = plays[_editingMasterIdx];
  const session = _pbPlaybookWriteSession();
  const filteredCount = filteredPlays.length;
  const picked = await pickPlayRelation(play, kind, options);
  if (plays[_editingMasterIdx] !== play || _pbPlaybookWriteSession() !== session) return picked;
  const filteredIndex = filteredPlays.findIndex((candidate) => _resolvePlayEditorMasterIndex(candidate) === _editingMasterIdx);
  if (filteredPlays.length !== filteredCount || filteredIndex !== _editingFilteredIdx) {
    // A newly created play changed the list order or size; refresh the
    // editor's position and navigation without losing its scroll position.
    const body = document.getElementById("playEditorBody");
    const scrollTop = body?.scrollTop || 0;
    _editingFilteredIdx = filteredIndex;
    _populateEditorForm(play, false);
    if (body) body.scrollTop = scrollTop;
    _focusPlayEditorRelationLauncher(launcherAction);
  } else {
    _renderPlayEditorRelations(launcherAction);
  }
  return picked;
}

function findPlayEditorOpposite(trigger) {
  return _playEditorPickRelation("opposite", { trigger });
}

function addPlayEditorSameAs(trigger) {
  return _playEditorPickRelation("sameAs", { trigger });
}

function findPlayEditorCan(trigger) {
  return _playEditorPickRelation("can", { trigger });
}

async function unlinkPlayEditorRelation(arg) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return;
  const text = String(arg || "");
  const split = text.indexOf(":");
  const kind = text.slice(0, split);
  const id = text.slice(split + 1);
  if (kind !== "opposite" && kind !== "sameAs" && kind !== "can") return;
  if (_editingMasterIdx < 0) {
    const pending = _pendingPlayEditorRelations;
    if (!pending) return;
    if (kind === "opposite") pending.oppositeId = "";
    else if (kind === "can") pending.canPlayId = "";
    else pending.sameAsIds = pending.sameAsIds.filter((other) => other !== id);
    _renderPlayEditorRelations();
    return;
  }
  const play = plays[_editingMasterIdx];
  const other = _playEditorFindPlayById(id);
  if (!play || !other) {
    _renderPlayEditorRelations();
    return;
  }
  const session = _pbPlaybookWriteSession();
  const done = kind === "opposite"
    ? await unlinkPlayOpposite(play)
    : kind === "can" ? await unlinkPlayCan(play) : await unlinkPlaySameAs(play, other);
  if (!done) return;
  showToast(`Unlinked ${getPlayRelationLabel(other)}`, { duration: 2000 });
  if (plays[_editingMasterIdx] === play && _pbPlaybookWriteSession() === session) _renderPlayEditorRelations();
}

async function _savePlayEditorAndRelate(kind) {
  if (_playEditorSaving || _playEditorWaitForMedia()) return false;
  if (!await savePlayEditor({ keepEditing: true })) return false;
  if (_editingMasterIdx < 0 || !plays[_editingMasterIdx]) return false;
  await _playEditorPickRelation(kind, { startMode: "create" });
  return true;
}

function savePlayEditorAndAddOpposite() {
  return _savePlayEditorAndRelate("opposite");
}

function savePlayEditorAndAddSameAs() {
  return _savePlayEditorAndRelate("sameAs");
}

// Relation writes made by the picker change the live playbook underneath the
// open editor. Re-baseline the editor's concurrency snapshot only when it was
// still in sync, so a genuine cross-tab conflict is never hidden.
document.addEventListener("bc:play-relations-changed", (event) => {
  const detail = event.detail || {};
  if (_playEditorBaseSnapshot !== null && _playEditorBaseSnapshot === detail.before) {
    _playEditorBaseSnapshot = detail.after;
  }
  _renderPlayEditorRelations();
});
