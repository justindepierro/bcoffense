import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const session = fs.readFileSync("js/app-session.js", "utf8");
const cloudSync = fs.readFileSync("js/cloud-sync.js", "utf8");
const scriptStorage = fs.readFileSync("js/script-storage.js", "utf8");
const wristband = fs.readFileSync("js/wristband.js", "utf8");
const wristbandStorage = fs.readFileSync("js/wristband-storage.js", "utf8");
const callSheet = fs.readFileSync("js/callsheet.js", "utf8");
const tendencies = fs.readFileSync("js/tendencies.js", "utf8");
const tendenciesPrint = fs.readFileSync("js/tendencies-print.js", "utf8");

function getFunctionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} should exist.`);
  const opening = source.indexOf("{", start);
  let depth = 0;
  for (let index = opening; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`${name} should have a complete function body.`);
}

assert.match(getFunctionBody(session, "openRecoveryCenter"), /openLayer\(overlay,/, "Recovery Center must register as a dialog layer.");
assert.match(session, /Review Legacy Recovery/, "Recovery Center must identify legacy drafts clearly.");
assert.match(session, /cannot overwrite the current workspace/, "Recovery Center must explain that drafts are quarantined.");
assert.match(session, /discardLegacyRecoveryCandidate/, "Recovery Center must support targeted discard.");
assert.match(session, /discardAllLegacyRecoveryCandidates/, "Recovery Center must support bulk discard.");
assert.match(cloudSync, /data-action="openRecoveryCenter"/, "Admin Recovery Tools must link to Recovery Center.");
assert.match(session, /async function reviewBlockedEditorEvidence\(\)/, "Blocked editor copies must use the actor-scoped review flow.");
assert.match(cloudSync, /data-action="reviewBlockedEditorEvidence"/, "Admin Recovery Tools must link to blocked editor review.");

const scriptAutosave = getFunctionBody(scriptStorage, "scheduleScriptAutosave");
assert.match(scriptAutosave, /discardDraftData\(STORAGE_KEYS\.SCRIPT_DRAFT/, "Script autosave retires a legacy recovery draft first.");
assert.match(scriptAutosave, /getActiveSavedScriptForAutosave\(\)/, "Script autosave writes only to an active named record.");
assert.match(scriptAutosave, /queueAutosave\(/, "Script autosave retains its debounced persistence path.");
assert.doesNotMatch(scriptAutosave, /persistDraftData\(/, "Script autosave cannot create another legacy recovery draft.");

const wristbandAutosave = getFunctionBody(wristband, "scheduleWristbandAutosave");
assert.match(wristbandAutosave, /scheduleActiveWristbandAutosave\(/, "Wristband mutations delegate to the named-record autosave path.");
assert.doesNotMatch(wristbandAutosave, /persistDraftData\(/, "Wristband mutations cannot create another legacy recovery draft.");

const namedWristbandAutosave = getFunctionBody(wristbandStorage, "scheduleActiveWristbandAutosave");
assert.match(namedWristbandAutosave, /discardDraftData\(STORAGE_KEYS\.WRISTBAND_DRAFT/, "Named Wristband autosave retires a legacy recovery draft first.");
assert.match(namedWristbandAutosave, /getActiveSavedWristbandForAutosave\(\)/, "Named Wristband autosave writes only to an active saved record.");
assert.match(namedWristbandAutosave, /queueAutosave\(/, "Named Wristband autosave remains debounced.");

const tendenciesAutosave = getFunctionBody(tendencies, "scheduleTendenciesAutosave");
const tendenciesRetirement = tendenciesAutosave.indexOf("discardDraftData(STORAGE_KEYS.TENDENCIES_DRAFT");
const tendenciesEarlyReturn = tendenciesAutosave.indexOf("return;");
assert(tendenciesRetirement >= 0 && tendenciesEarlyReturn > tendenciesRetirement, "Tendencies must retire legacy drafts before scheduling a write.");

for (const [label, source, functionName] of [
  ["script", scriptStorage, "checkScriptDraft"],
  ["wristband", wristband, "checkWristbandDraft"],
  ["call sheet", callSheet, "checkCallSheetDraft"],
  ["tendencies", tendencies, "checkTendenciesDraft"],
]) {
  const start = source.indexOf(`function ${functionName}()`);
  assert.notEqual(start, -1, `${label} legacy recovery compatibility function should remain callable.`);
  const guard = source.indexOf("if (!LEGACY_DRAFT_AUTO_RESTORE_ENABLED) return;", start);
  assert(guard > start && guard < start + 500, `${label} must make legacy restoration a no-op.`);
}

function createScoutingHarness() {
  const keys = { DEFENSIVE_TENDENCIES: "opponents", TENDENCIES_DRAFT: "draft", TENDENCIES_REPORTS: "reports" };
  const data = new Map([
    ["opponents", [{ name: "Rivals", plays: [{ notes: "Published note" }] }]],
    ["draft", { play: { notes: "Legacy draft" } }],
    ["reports", [{ opponentName: "Rivals", label: "Last week", plays: [{ notes: "Archived note" }] }]],
  ]);
  const state = { failWrite: true, history: [], toasts: [], confirmed: [], chartClosed: 0 };
  const sandbox = vm.createContext({
    STORAGE_KEYS: keys,
    storageManager: {
      get: (key, fallback) => structuredClone(data.get(key) ?? fallback),
      set: (key, value) => {
        if (state.failWrite) return false;
        data.set(key, structuredClone(value));
        return true;
      },
    },
    document: {
      addEventListener() {},
      removeEventListener() { state.chartClosed++; },
      createElement() {
        return { click() { this.onchange({ target: { files: [state.importText] } }); } };
      },
    },
    FileReader: class {
      readAsText(file) { state.importDone = this.onload({ target: { result: file } }); }
    },
    historyManager: {
      saveState: (_kind, plays) => {
        if (state.failHistory) throw new Error("Undo history is unavailable");
        state.history.push(structuredClone(plays));
      },
    },
    discardDraftData: (key) => { data.delete(key); return null; },
    debounce: (callback) => callback,
    escapeHtml: (value) => value,
    safeDeepClone: structuredClone,
    safeJSONParse: JSON.parse,
    showToast: (message, options) => state.toasts.push({ message, type: options?.type }),
    console: { warn() {}, error() {} },
    showConfirm: async (_message, options) => { state.confirmed.push(options.title); return options.confirmText !== "Add Another"; },
    showListPicker: async () => "0",
    renderTendenciesHome() {},
    renderOpponentDetail() {},
    renderPlayLog() {},
  });
  vm.runInContext(tendencies + "\n" + tendenciesPrint, sandbox);
  vm.runInContext(`tendenciesOpponents = storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES);
    tendenciesCurrentOpponent = 0; tendenciesCurrentPlay = { notes: "In-progress chart" };`, sandbox);
  return { sandbox, data, state };
}

{
  const { sandbox, data, state } = createScoutingHarness();
  assert.equal(await sandbox.saveWizardPlay(), false);
  assert.equal(vm.runInContext("tendenciesCurrentPlay.notes", sandbox), "In-progress chart");
  assert.equal(vm.runInContext("tendenciesOpponents[0].plays.length", sandbox), 1);
  assert.equal(data.has("draft"), true);
  assert.equal(state.history.length, 0);
  assert.equal(state.confirmed.length, 0);
  assert.equal(state.chartClosed, 0);
  assert.equal(state.toasts.at(-1).type, "error");

  assert.equal(await sandbox.showTendenciesReportArchive(), false);
  assert.equal(vm.runInContext("tendenciesOpponents[0].plays[0].notes", sandbox), "Published note");
  assert.equal(state.history.length, 0);

  state.failWrite = false;
  assert.equal(await sandbox.saveWizardPlay(), true);
  assert.deepEqual(data.get("opponents")[0].plays.map((play) => play.notes), ["Published note", "In-progress chart"]);
  assert.equal(data.has("draft"), false);
  assert.equal(state.history.length, 1);
  assert.equal(state.chartClosed, 1);
}

{
  const { sandbox, data, state } = createScoutingHarness();
  state.failWrite = false;
  state.failHistory = true;
  assert.equal(await sandbox.saveWizardPlay(), true, "a history error cannot make a committed play retryable");
  assert.equal(vm.runInContext("tendenciesCurrentPlay", sandbox), null);
  assert.equal(vm.runInContext("tendenciesOpponents[0].plays.length", sandbox), 2);
  await sandbox.saveWizardPlay();
  assert.equal(data.get("opponents")[0].plays.length, 2);
}

for (const [kind, file] of [
  ["JSON", `[{"name":"Rivals","plays":[{"notes":"Imported note"}]}]`],
  ["CSV", "Opponent,Notes\nRivals,Imported note"],
]) {
  const { sandbox, data, state } = createScoutingHarness();
  state.importText = file;
  const importFile = sandbox[`importTendencies${kind}`];
  importFile();
  await state.importDone;
  assert.equal(vm.runInContext("tendenciesOpponents[0].plays.length", sandbox), 1, `${kind} failure leaves the opponent unchanged`);
  assert.equal(state.toasts.at(-1).type, "error");

  state.failWrite = false;
  importFile();
  await state.importDone;
  assert.deepEqual(data.get("opponents")[0].plays.map((play) => play.notes), ["Published note", "Imported note"], `${kind} retry adds the imported row exactly once`);
}

console.log("recovery-center-contract: ok");
