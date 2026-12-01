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
