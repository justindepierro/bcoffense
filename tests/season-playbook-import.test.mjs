import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import vm from "node:vm";

const context = vm.createContext({ console, crypto: webcrypto });
for (const path of ["../js/utils.js", "../js/playbook-import.js"]) {
  vm.runInContext(await readFile(new URL(path, import.meta.url), "utf8"), context);
}
const archiveRevision = "a".repeat(64);
const plan = (current, archived, selection, season = "season-old", revision = archiveRevision) =>
  JSON.parse(JSON.stringify(context._pbPlanSeasonImport(current, archived, selection, season, revision)));

const current = [
  { id: "current", mediaId: "media-current", play: "Sweep" },
  { formation: "Legacy", play: "Counter" },
];
const archived = [
  {
    id: "old",
    mediaId: "media-old",
    formation: "Blue",
    play: "Power",
    keyPlayer1: "H",
    keyPlayerName1: "Old player",
    keyPlayerName2: "Another player",
    keyPlayerRosterId1: "old-roster-id",
    playerAssignments: { H: "old-roster-id" },
    playerSubPackageId: "old-package",
    subPackageId: "old-package",
    sourceGamePlanKey: "contains old player names",
    sourceIdentityKey: "old-content-identity",
    legacyDiagramSourceKey: "images/old",
    diagramMediaId: "media-old",
    personnelVariants: [{
      id: "gold",
      personnel: "10",
      playerAssignments: { H: "old-roster-id" },
      overrides: {
        motion: "Orbit",
        keyPlayerName1: "Old player",
        keyPlayerRosterId1: "old-roster-id",
        playerAssignments: { H: "old-roster-id" },
        playerRules: { respH: "Block", playerId: "old-roster-id" },
      },
    }],
  },
  { id: "current", play: "Renamed" },
  { id: "new", mediaId: "media-current", play: "Boot" },
  { id: "legacy-match", formation: "Legacy", play: "Counter" },
  { play: "No identity" },
  null,
  { id: "same-call", formation: "", play: "Sweep" },
  { playbookId: "source-id", play: "Source-only identity" },
  { id: "old", mediaId: "other-media", play: "Repeated source" },
  { id: "current", playbookId: "different-source", play: "Local ID collision" },
  { id: "other", mediaId: "media-old", play: "Selected media collision" },
];
const beforeCurrent = structuredClone(current);
const beforeArchived = structuredClone(archived);
const result = plan(current, archived, archived.map((_, index) => index));

assert.deepEqual(result.added.map((play) => play.seasonImportOrigin.sourceId),
  ["old", "new", "same-call", "source-id", "different-source", "other"]);
const freshIds = result.added.map((play) => play.id);
assert.equal(new Set(freshIds).size, freshIds.length);
assert.ok(result.added.every((play) =>
  play.id.startsWith("season-play_") && play.mediaId === play.id && play.seasonMediaIsolated === true));
assert.ok(result.added.every((play) => !archived.some((source) => source && [source.id, source.mediaId].includes(play.mediaId))));
assert.deepEqual(result.added[0].seasonImportOrigin, {
  seasonId: "season-old", workspaceRevision: archiveRevision, sourceIndex: 0, sourceId: "old",
});
assert.equal(result.added[0].keyPlayer1, "H", "the position slot survives");
assert.equal(result.added[0].keyPlayerName1, "");
assert.equal(result.added[0].keyPlayerName2, "");
assert.equal(result.added[0].keyPlayerName3, "");
assert.equal("keyPlayerRosterId1" in result.added[0], false);
assert.equal("playerAssignments" in result.added[0], false);
assert.equal("playerSubPackageId" in result.added[0], false);
assert.equal("subPackageId" in result.added[0], false);
assert.equal("sourceGamePlanKey" in result.added[0], false);
assert.equal("sourceIdentityKey" in result.added[0], false);
assert.equal("legacyDiagramSourceKey" in result.added[0], false);
assert.equal("diagramMediaId" in result.added[0], false);
assert.equal("playbookId" in result.added[4], false);
assert.deepEqual(result.added[0].personnelVariants, [{
  id: "gold",
  personnel: "10",
  overrides: { motion: "Orbit", playerRules: { respH: "Block" } },
}], "variants retain supported football fields but not nested roster links");
assert.deepEqual(result.skipped, [
  { index: 1, reason: "duplicate" },
  { index: 3, reason: "duplicate" },
  { index: 4, reason: "missing-identity" },
  { index: 5, reason: "invalid-play" },
  { index: 8, reason: "duplicate" },
]);
assert.deepEqual(current, beforeCurrent, "planning does not alter current work");
assert.deepEqual(archived, beforeArchived, "planning does not alter archived work");
result.added[0].personnelVariants[0].overrides.motion = "Changed";
assert.deepEqual(archived, beforeArchived, "imported nested data is independent of the archive");
assert.deepEqual(plan(current, archived, [7]).added.map((play) => play.seasonImportOrigin.sourceId), ["source-id"], "only selected plays are planned");
assert.equal(plan([...current, result.added[0]], archived, [0]).skipped[0].reason, "duplicate",
  "repeat imports from the same season are detected using provenance, not media identity");
assert.equal(plan([...current, result.added[0]], archived, [0], "another-season").added.length, 1,
  "another season is a distinct source");
assert.throws(() => plan(current, archived, [0], ""), /archived season ID/);
assert.throws(() => plan(current, archived, [0], "season-old", ""), /verified archive revision/);
assert.throws(() => plan(current, archived, [0, 0]), /selection is invalid/);
assert.throws(() => plan(current, archived, [11]), /selection is invalid/);
assert.throws(() => plan([null], archived, [0]), /current playbook contains an invalid play/);
const imported = result.added[0];
assert.equal(context._pbResolveSeasonImportOrigin(imported, "season-old", archiveRevision, archived), archived[0]);
const laterDuplicate = plan([], archived, [8]).added[0];
assert.equal(context._pbResolveSeasonImportOrigin(laterDuplicate, "season-old", archiveRevision, archived), archived[8],
  "duplicate source IDs still resolve the selected archived row, not the first matching ID");
for (const invalid of [
  { ...imported, seasonImportOrigin: { ...imported.seasonImportOrigin, sourceIndex: 7 } },
  { ...imported, seasonImportOrigin: { ...imported.seasonImportOrigin, workspaceRevision: "b".repeat(64) } },
  { ...imported, seasonImportOrigin: { ...imported.seasonImportOrigin, sourceId: "wrong" } },
  { ...imported, seasonMediaIsolated: false },
]) {
  assert.throws(() => context._pbResolveSeasonImportOrigin(invalid, "season-old", archiveRevision, archived),
    /reference could not be verified/);
}
const legacyCopy = { formation: imported.formation, play: imported.play };
const linkedCopy = context.copyPlayWithSourceIdentity(imported, { id: "script-row" });
const staleCopy = { ...linkedCopy, playbookId: "old" };
const collidingLegacy = { ...legacyCopy, id: imported.mediaId };
assert.equal(context.getStablePlaySourceId(staleCopy), imported.mediaId);
const correctedCopy = context.copyPlayWithSourceIdentity(staleCopy, {
  seasonMediaIsolated: false, mediaId: "old-media", sourcePlayId: "old",
});
assert.equal(correctedCopy.seasonMediaIsolated, true);
assert.equal(correctedCopy.mediaId, imported.mediaId);
assert.equal(correctedCopy.sourcePlayId, imported.mediaId);
assert.equal(context.findPlaybookSourceForPlay(staleCopy, [archived[0], imported]), imported);
assert.equal(context.samePlayRef(imported, linkedCopy), true, "copies match the isolated canonical identity");
assert.equal(context.samePlayRef(imported, legacyCopy), false, "matching text does not link an isolated play to a legacy row");
assert.equal(context.samePlayRef(staleCopy, archived[0]), false, "an obsolete source reference cannot override isolated media identity");
assert.equal(context.samePlayRef(imported, collidingLegacy), false, "an equal legacy ID does not establish isolated ownership");
assert.equal(context.findPlaybookSourceForPlay(linkedCopy, [collidingLegacy]), null);
for (const [indexed, target, expected] of [
  [[imported], legacyCopy, false],
  [[legacyCopy], imported, false],
  [[imported], linkedCopy, true],
  [[archived[0]], staleCopy, false],
  [[collidingLegacy], imported, false],
  [[imported], collidingLegacy, false],
  [[archived[0]], legacyCopy, false],
]) {
  assert.equal(context.buildPlaysMatchLookup(indexed)(target), expected, "render lookup respects season isolation");
}

// The same lookup must accept one exact legacy source, then abstain as
// soon as a duplicate or conflicting source ID is introduced.
context.plays = [archived[0]];
assert.equal(context.buildPlaysMatchLookup([archived[0]])(legacyCopy), true);
assert.equal(context.samePlayRef(archived[0], legacyCopy), true);
const sameText = { ...archived[0], id: "other-id" };
context.plays = [archived[0], sameText];
assert.equal(context.buildPlaysMatchLookup([archived[0]])(sameText), false);
assert.equal(context.buildPlaysMatchLookup([archived[0]])(legacyCopy), false);
assert.equal(context.samePlayRef(archived[0], legacyCopy), false);
assert.equal(context.samePlayRef(archived[0], { ...archived[0], play: "Renamed" }), true);

for (const [path, start, end] of [
  ["../js/callsheet.js", "function copyPlayForCallSheet(", "function getCallSheetHighlightConfig("],
  ["../js/callsheet.js", "function refreshCallSheetFromPlaybook(", "/**\n * Build a map"],
  ["../js/gameplan.js", "function refreshGamePlanFromPlaybook(", "// Bind keyboard shortcuts"],
  ["../js/script-integrations.js", "function _scriptIntegrationPlaySnapshot(", "function _getScriptIntegrationSource("],
  ["../js/playbook-editor.js", "function _resolvePlayEditorMasterIndex(", "function _resetPendingPlayEditorMedia("],
  ["../js/script-quiz-foundation.js", "function _findCoachQuizPlaybookTarget(", "function _coachQuizPlayRepairIssues("],
]) {
  const file = await readFile(new URL(path, import.meta.url), "utf8");
  const first = file.indexOf(start);
  const last = file.indexOf(end, first);
  assert(first >= 0 && last > first, `Missing test section ${start}`);
  vm.runInContext(file.slice(first, last), context);
}
context.csPlayKey = (play) => context.getPlayCompareKey(play, "core");
context._gpPlaySignature = context.csPlayKey;
context._scriptIntegrationCallIdentity = context.csPlayKey;
context._gpAssignmentVariantId = () => "base";
context._gpActiveOpponentKey = () => "opponent";
context._gpLoadBoards = () => ({ opponent: structuredClone(context.board) });
context._gpSaveBoards = (boards) => { context.board = boards.opponent; };
context.saveCallSheet = () => {};
context._csHasPendingAuthoredWrites = () => false;
context.CALLSHEET_CELL_DISPLAY_OVERRIDE_PROPS = [];
context._csReconcileIndexCardRefresh = () => {};
for (const [master, row, matched, extra = []] of [
  [archived[0], { ...legacyCopy, playbookId: "removed" }, false],
  [archived[0], legacyCopy, false, [{ ...archived[0], id: "another" }]],
  [imported, legacyCopy, false],
  [archived[0], linkedCopy, false],
  [imported, staleCopy, true],
  [archived[0], legacyCopy, true],
  [collidingLegacy, linkedCopy, false],
  [imported, collidingLegacy, false],
]) {
  context.plays = [master, ...extra];
  context.callSheet = { category: { left: [structuredClone(row)], right: [] } };
  context.board = { assignments: { box: [structuredClone(row)] } };
  const originalBoard = context.board;
  assert.equal(context.refreshCallSheetFromPlaybook(), Number(matched), "call sheet refresh uses safe source matching");
  assert.equal(context.refreshGamePlanFromPlaybook(), Number(matched), "game plan refresh uses safe source matching");
  assert.equal(context.board !== originalBoard, matched, "only matched assignments are saved");
  const snapshot = context._scriptIntegrationPlaySnapshot(row);
  assert.equal(snapshot.id, matched ? master.id : undefined, "script transfer uses safe source matching");
  if (row.seasonMediaIsolated) assert.equal(snapshot.mediaId, imported.mediaId);
  assert.equal(context._resolvePlayEditorMasterIndex(row), matched ? 0 : -1, "editor does not open a different season's play");
  assert.equal(context._findCoachQuizPlaybookTarget(row).index, matched ? 0 : -1, "quiz repair does not target a different season's play");
}

context.storageManager = { get: (_key, fallback) => fallback, set: () => true };
context.STORAGE_KEYS = { SAVED_WRISTBANDS: "wristbands", SAVED_SCRIPTS: "scripts", CALL_SHEET: "callsheet" };
context.getSavedScripts = () => [];
context.wristbandCards = [{ data: [structuredClone(linkedCopy), structuredClone(legacyCopy)] }];
context.script = [structuredClone(linkedCopy), structuredClone(legacyCopy)];
context.callSheet = { category: { left: [structuredClone(linkedCopy), structuredClone(legacyCopy)], right: [] } };
const counts = context._mergeUpdateRefs([imported], [{ ...imported, motion: "Updated" }], {
  updated: [{ ei: 0, ni: 0 }],
});
assert.equal(counts.wristbands, 1);
assert.equal(counts.scripts, 1);
assert.equal(counts.callsheet, 1);
for (const rows of [context.wristbandCards[0].data, context.script, context.callSheet.category.left]) {
  assert.equal(rows[0].motion, "Updated", "merge refreshes the explicitly linked copy");
  assert.equal(rows[1].motion, undefined, "merge does not update a same-call legacy copy");
}

for (const conflict of [
  { id: imported.id, mediaId: "other-media" },
  { id: "other", mediaId: imported.mediaId },
  { id: "other", mediaId: "other-media", sourcePlayId: imported.id },
]) {
  for (const list of [[imported, conflict], [conflict, imported]]) {
    const snapshot = structuredClone(list);
    assert.throws(() => context.ensurePlaybookPlayIds(list),
      (error) => error.code === "BC_SEASON_PLAY_IDENTITY_CONFLICT" && /conflicting identity data/.test(error.message));
    assert.deepEqual(list, snapshot, "conflict detection does not modify either record");
  }
}
const invalidImported = { id: "season-play-missing", seasonMediaIsolated: true, play: "Power" };
const errors = [];
context.console = { error: (message) => errors.push(message) };
context.ensurePlaybookPlayIds([invalidImported]);
assert.equal(invalidImported.mediaId, undefined, "reload must not infer a media ID for an isolated play");
assert.match(errors[0], /missing its media ID/);
context.console = console;
context.crypto = { randomUUID: () => "collision" };
assert.throws(() => plan([{ id: "season-play_collision" }], archived, [0]), /conflicted/);
context.crypto = {};
assert.throws(() => plan([], archived, [0]), /secure ID generation/);

console.log("season playbook import: selection, identity conflicts, roster clearing, and immutability verified");
