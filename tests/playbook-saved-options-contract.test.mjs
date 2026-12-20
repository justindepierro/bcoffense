import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const collectionsSource = await readFile(new URL("../js/playbook-collections.js", import.meta.url), "utf8");
const playbookSource = await readFile(new URL("../js/playbook.js", import.meta.url), "utf8");
const data = { collections: [], presets: {} };
const messages = [];
let failWrite = false;
let failRead = false;
let session = "coach";
let confirmAction = () => true;
let promptAction = () => "New";
let renders = 0;
const dropdown = { value: "Existing", innerHTML: "" };
const context = vm.createContext({
  window: { addEventListener() {} },
  STORAGE_KEYS: { PLAY_COLLECTIONS: "collections", SORT_PRESETS: "presets" },
  storageManager: {
    get(key, fallback, options) {
      if (failRead && options?.throwOnError) throw new Error("unreadable");
      return structuredClone(data[key] ?? fallback);
    },
    set(key, value) {
      if (failWrite) return false;
      data[key] = structuredClone(value);
      return true;
    },
  },
  filteredPlays: [{ formation: "Trips", play: "Mesh" }],
  activeTypeChips: new Set(),
  activePersonnelChips: new Set(),
  activePictureChips: new Set(),
  playbookMediaFilters: new Set(),
  playerPlaybookStudyFilters: new Set(),
  getStablePlaySourceId: (play) => play.id || "",
  document: { getElementById: (id) => id === "pbSortPresetSelect" ? dropdown : null },
  _pbPlaybookWriteSession: () => session,
  showPrompt: async () => promptAction(),
  showConfirm: async () => confirmAction(),
  showToast: (message, options) => messages.push({ message, options }),
  escapeHtml: (value) => value,
  console: { error() {} },
});
vm.runInContext(collectionsSource, context);
vm.runInContext(playbookSource, context);
context.updateCollectionsBadge = () => { renders++; };
context.renderCollectionsPanel = () => { renders++; };

failWrite = true;
await context.savePlayCollection();
assert.equal(data.collections.length, 0);
assert.match(messages.at(-1).message, /Could not confirm/);
assert.equal(renders, 0);
failWrite = false;
await context.savePlayCollection();
assert.equal(data.collections[0].name, "New");
assert.match(messages.at(-1).message, /Saved/);

confirmAction = () => {
  data.collections.unshift({ name: "Other", playKeys: [] });
  return true;
};
await context.deleteCollection(0);
assert.deepEqual(data.collections.map((item) => item.name), ["Other", "New"]);
assert.match(messages.at(-1).message, /changed/);
confirmAction = () => true;
failWrite = true;
await context.deleteCollection(1);
assert.equal(data.collections.length, 2);
assert.match(messages.at(-1).message, /Could not confirm/);
failWrite = false;
failRead = true;
await context.savePlayCollection();
assert.equal(data.collections.length, 2);
assert.match(messages.at(-1).message, /Error saving/);
failRead = false;
promptAction = () => { session = "other"; return "New"; };
await context.savePlayCollection();
assert.equal(data.collections.length, 2);
assert.match(messages.at(-1).message, /session changed/);

session = "coach";
data.presets = { Existing: { type: "playbook", primary: "formation" }, Wristband: { type: "wristband" } };
promptAction = () => "Wristband";
await context.pbSaveSortPreset();
assert.equal(data.presets.Wristband.type, "wristband");
assert.match(messages.at(-1).message, /another sort preset/);
promptAction = () => "Existing";
confirmAction = () => {
  data.presets.Existing.primary = "play";
  return true;
};
await context.pbSaveSortPreset();
assert.equal(data.presets.Existing.primary, "play");
assert.match(messages.at(-1).message, /changed/);
confirmAction = () => true;
failWrite = true;
await context.pbDeleteSortPreset();
assert.ok(data.presets.Existing);
assert.match(messages.at(-1).message, /Could not confirm/);
failWrite = false;
await context.pbDeleteSortPreset();
assert.equal(data.presets.Existing, undefined);
assert.match(messages.at(-1).message, /deleted/);
console.log("Playbook saved-option contracts passed.");

const fields = Object.fromEntries(
  ["pbGamePlanFilter", "pbJvFilter", "pbScoutFilter", "pbInWeekFilter", "pbUnusedFilter"]
    .map((id) => [id, { checked: false }]),
);
const transferMessages = [];
const first = { id: "a", formation: "Trips", play: "Mesh", type: "Pass", personnel: "11" };
const second = { id: "b", formation: "Trips", play: "Mesh", type: "Pass", personnel: "12" };
let transferSession = "coach";
let transferConfirm = () => true;
let periodPicker = () => 0;
let sheetSave = true;
let sheetPending = false;
const transferContext = vm.createContext({
  PB_PREFERENCE_FILTER_IDS: vm.runInContext("PB_PREFERENCE_FILTER_IDS", context),
  window: { addEventListener() {} },
  STORAGE_KEYS: { PLAY_COLLECTIONS: "collections" },
  storageManager: {
    get: () => structuredClone(data.collections),
    set: (_, value) => { data.collections = structuredClone(value); return true; },
  },
  plays: [first, second],
  filteredPlays: [first],
  script: [{ isSeparator: true, id: "period" }],
  callSheet: { category: { left: [], right: [] } },
  CALLSHEET_CATEGORIES: [{ id: "category" }],
  activeTypeChips: new Set(),
  activePersonnelChips: new Set(),
  activePictureChips: new Set(),
  activePlayGroupChips: new Map([["playFamily:lid", { field: { key: "playFamily" }, name: "Lid" }]]),
  _isPlayerPlaybookViewer: () => false,
  _setPlaybookGroupFilter(arg) { transferContext.restoredTag = arg; },
  playbookMediaFilters: new Set(["hasClips"]),
  playerPlaybookStudyFilters: new Set(["notes"]),
  document: {
    getElementById: (id) => fields[id] || null,
    querySelectorAll: () => [],
  },
  _pbPlaybookWriteSession: () => transferSession,
  getStablePlaySourceId: (play) => play.id || "",
  showPrompt: async () => "Filtered",
  showConfirm: async () => transferConfirm(),
  escapeHtml: (value) => value,
  showToast: (message, options) => transferMessages.push({ message, options }),
  buildFilterChips() {},
  filterPlays() {},
  _setVal() {},
  updateCollectionsBadge() {},
  renderCollectionsPanel() {},
  ensureFirstPeriod() {},
  pickTargetPeriodForAdd: async () => periodPicker(),
  saveScriptState() {},
  createScriptPlayFromPlaybook: (play) => ({ ...play }),
  insertPlaysIntoPeriod(index, additions) {
    transferContext.script.splice(index + 1, 0, ...additions);
    return additions.map((_, i) => index + 1 + i);
  },
  renderScriptSoon() {},
  findMatchingCategories: () => ["category"],
  callSheetSettings: {},
  getHiddenCallSheetCategoryIds: () => new Set(),
  isCallSheetPlayAllowed: () => true,
  getCategoryDisplayName: (category) => category.id,
  getWristbandNumberForPlay: () => null,
  getCallSheetEffectivePlay: (play) => play,
  buildPlayerCategoryAutoFillTargets: () => [],
  resolveWorkflowPlay: (play) => play,
  _gpAssignmentVariantId: () => "base",
  _csRecordPlacement() {},
  samePlayRef: (a, b) => a.id === b.id,
  copyPlayForCallSheet: (play, fields) => ({ ...play, ...fields }),
  _csPrepareTransfer: () => sheetPending ? null : JSON.stringify(transferContext.callSheet),
  _csTransferIsCurrent: (snapshot) => !sheetPending && snapshot === JSON.stringify(transferContext.callSheet),
  _csTransferChanged: () => transferMessages.push({ message: "Call Sheet changed" }),
  saveCallSheet: () => { sheetPending = !sheetSave; return sheetSave; },
  hasUnsavedCallSheetWrites: () => sheetPending,
  scheduleRenderCallSheet() {},
  console,
});
vm.runInContext(await readFile(new URL("../js/gameplan-integrations.js", import.meta.url), "utf8"), transferContext);
vm.runInContext(collectionsSource, transferContext);
fields.pbFilterDown = { value: "3" };
fields.pbGamePlanFilter.checked = true;
fields.pbUnusedFilter.checked = true;
data.collections = [];
await transferContext.savePlayCollection();
assert.equal(data.collections[0].filterState.preferences.pbFilterDown, "3");
assert.equal(data.collections[0].filterState.gamePlanOnly, true);
assert.equal(data.collections[0].filterState.unusedOnly, true);
assert.deepEqual(data.collections[0].filterState.mediaFilters, ["hasClips"]);
assert.deepEqual(data.collections[0].filterState.studyFilters, ["notes"]);
fields.pbGamePlanFilter.checked = false;
fields.pbUnusedFilter.checked = false;
transferContext.playbookMediaFilters.clear();
transferContext.playerPlaybookStudyFilters.clear();
transferContext.loadCollection(0);
assert.equal(transferContext.restoredTag, "playFamily:Lid");
assert.equal(fields.pbGamePlanFilter.checked, true);
assert.equal(fields.pbUnusedFilter.checked, true);
assert.equal(transferContext.playbookMediaFilters.has("hasClips"), true);
assert.equal(transferContext.playerPlaybookStudyFilters.has("notes"), true);
assert.deepEqual(Array.from(transferContext._resolveCollectionPlays(data.collections[0])), [first]);
first.formation = "Renamed";
assert.deepEqual(Array.from(transferContext._resolveCollectionPlays(data.collections[0])), [first]);
assert.deepEqual(
  Array.from(transferContext._resolveCollectionPlays({ playKeys: [{ formation: "Trips", play: "Mesh", type: "Pass", personnel: "12" }] })),
  [second],
);

transferConfirm = () => { transferSession = "other"; return true; };
await transferContext.sendCollectionToScript(0);
assert.equal(transferContext.script.length, 1);
assert.match(transferMessages.at(-1).message, /changed/i);
transferSession = "coach";
transferConfirm = () => true;
await transferContext.sendCollectionToScript(0);
assert.equal(transferContext.script[1].id, "a");
transferContext.script.splice(1);
periodPicker = () => { transferContext.script[0].label = "Changed"; return 0; };
await transferContext.sendFilteredToScript();
assert.equal(transferContext.script.length, 1);
assert.match(transferMessages.at(-1).message, /changed/i);
periodPicker = () => 0;
await transferContext.sendFilteredToScript();
assert.equal(transferContext.script[1].id, "a");
sheetSave = false;
const messagesBeforeSheet = transferMessages.length;
await transferContext.sendFilteredToCallSheet();
assert.equal(transferContext.callSheet.category.left.length, 1);
assert.equal(transferMessages.length, messagesBeforeSheet);
sheetSave = true;
sheetPending = false;
transferConfirm = () => {
  transferContext.callSheet.category.right.push({ play: "Other" });
  return true;
};
await transferContext.sendFilteredToCallSheet();
assert.equal(transferContext.callSheet.category.left.length, 1);
assert.match(transferMessages.at(-1).message, /changed/i);
console.log("Playbook collection transfer contracts passed.");

const stateSource = await readFile(new URL("../js/playbook-state.js", import.meta.url), "utf8");
let viewReadFails = true;
let viewWriteFails = false;
const stateMessages = [];
const stateContext = vm.createContext({
  document: { getElementById: () => null },
  currentSortColumn: null, currentSortDirection: "asc",
  secondarySortColumn: null, secondarySortDirection: "asc",
  STORAGE_KEYS: { PLAYBOOK_STATE: "view" },
  storageManager: {
    get() { if (viewReadFails) throw new Error("unreadable"); return {}; },
    set() { return !viewWriteFails; },
  },
  showToast: (message) => stateMessages.push(message),
  console: { error() {} },
});
vm.runInContext(stateSource, stateContext);
assert.equal(stateContext.savePlaybookState(), false);
assert.match(stateMessages.at(-1), /could not be saved/i);
stateContext.savePlaybookState();
assert.equal(stateMessages.length, 1);
viewReadFails = false;
assert.equal(stateContext.savePlaybookState(), true);
viewWriteFails = true;
assert.equal(stateContext.savePlaybookState(), false);
assert.equal(stateMessages.length, 2);
console.log("Playbook view save failure contracts passed.");
