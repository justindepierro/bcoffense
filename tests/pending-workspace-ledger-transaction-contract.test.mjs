import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const [storage, cloudSync, recoveryLedger] = await Promise.all([
  readFile(new URL("js/storage.js", `file://${root}/`), "utf8"),
  readFile(new URL("js/cloud-sync.js", `file://${root}/`), "utf8"),
  readFile(new URL("js/workspace-recovery-ledger.js", `file://${root}/`), "utf8"),
]);

assert.match(
  recoveryLedger,
  /dbName: window\.workspaceScope\?\.databaseName\("bcoffense-workspace-sync-ledger"\)[\s\S]*?pendingStore: "pendingWorkspaceSync"/,
  "automatic team-sync intent has a dedicated device-only IndexedDB store",
);
assert.match(
  storage,
  /async function _mutateWorkspaceSyncLedgerRecord[\s\S]*?const tx = db\.transaction\(_WORKSPACE_SYNC_LEDGER_STORE, "readwrite"\)[\s\S]*?const request = store\.get\(normalizedTeamId\)[\s\S]*?const next = mutate\(current\)[\s\S]*?store\.put\(result\)/,
  "one team ledger update is an atomic IndexedDB read-mutate-write transaction",
);
assert.match(
  storage,
  /async function _migrateWorkspaceSyncLedgerRecords[\s\S]*?_WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY[\s\S]*?metadata\.put\(\{ key: _WORKSPACE_SYNC_LEDGER_LEGACY_MIGRATION_KEY/,
  "the old localStorage map migrates once with a durable transactioned marker",
);
assert.match(
  storage,
  /clearPendingWorkspaceSyncLedger\(assertReady\) \{[\s\S]*?_clearWorkspaceSyncLedgerRecords\(assertReady\)/,
  "a full coach-device clear removes the device-only retry ledger as well",
);

const persistStart = cloudSync.indexOf("function persistPendingWorkspaceSyncIntent");
const persistEnd = cloudSync.indexOf("async function clearPendingWorkspaceSyncIntentIfMatching");
assert(persistStart >= 0 && persistEnd > persistStart, "pending-intent persistence has a bounded implementation body");
const persist = cloudSync.slice(persistStart, persistEnd);
assert.match(
  persist,
  /queuePendingWorkspaceSyncLedgerMutation\(teamId[\s\S]*?saveCloudSyncSettingsObject\(\{ workspaceTeamId: teamId \}\)/,
  "a save starts the per-team transaction while preserving the shared-device workspace marker",
);
assert.doesNotMatch(
  persist,
  /pendingWorkspaceSyncByTeam/,
  "a new save never writes its active retry intent back into the racy settings-map record",
);
assert.match(
  cloudSync,
  /async function flushCloudAutoPushInternal[\s\S]*?await hydratePendingWorkspaceSyncIntent\(context\.user\)[\s\S]*?await markPendingWorkspaceSyncAttempt\(pendingIntentAtFlush[\s\S]*?publishTeamWorkspace\(\{[\s\S]*?pendingWorkspaceSyncIntent: pendingIntentAtFlush/,
  "the fast timer waits for the committed ledger snapshot before it publishes",
);
assert.match(
  cloudSync,
  /async function clearPendingWorkspaceSyncIntentIfMatching[\s\S]*?current\.generation !== snapshot\.generation[\s\S]*?return null/,
  "a post-publish clear leaves a newer same-team generation intact",
);
assert.match(
  cloudSync,
  /IndexedDB commits[\s\S]*?inherently asynchronous[\s\S]*?if a browser process is killed before this[\s\S]*?We never send[\s\S]*?before the transaction resolves/,
  "the unavoidable pre-commit browser-kill boundary is documented without claiming a false durability guarantee",
);
assert.match(
  cloudSync,
  /journalUnavailable[\s\S]*?Automatic team sync needs attention[\s\S]*?"error"/,
  "a journal failure is visible as attention-needed, never as a settled synced status",
);

function section(start, end) {
  const first = cloudSync.indexOf(start);
  const last = cloudSync.indexOf(end, first);
  assert(first >= 0 && last > first, `missing section ${start}`);
  return cloudSync.slice(first, last);
}
const runtime = vm.createContext({ crypto: webcrypto });
const helpers = vm.runInContext(`
  const CLOUD_AUTO_PUSH_KEYS = new Set(["playbook", "savedScripts"]);
  const PENDING_WORKSPACE_SYNC_VERSION = 1;
  const MAX_PENDING_WORKSPACE_SYNC_KEYS = 128;
  ${section("  function normalizeWorkspaceSeasonOrigin", "  function getPendingWorkspaceSyncIntentTime")}
  ${section("  function normalizeWorkspaceTeamId", "  function getWorkspaceAuthContext")}
  ${section("  function _cloudCreateWorkspaceIntentId", "  function getPendingWorkspaceSyncLedgerTail")}
  ({ normalizePendingWorkspaceSyncIntent, buildNextPendingWorkspaceSyncIntent, checkWorkspaceSeasonForPublish, checkWorkspaceRevisionForPublish })
`, runtime);
const plain = (value) => JSON.parse(JSON.stringify(value));
const initialSettings = {
  lastWorkspaceRevision: "old-revision",
  workspaceSeasonOrigin: { teamId: "team-a", seasonId: null },
};
let intent = plain(helpers.buildNextPendingWorkspaceSyncIntent(null, "team-a", "playbook", initialSettings));
assert.match(intent.intentId, /^[0-9a-f]{32}$/);
const originalIntentId = intent.intentId;
assert.deepEqual(intent.seasonOrigin, { teamId: "team-a", seasonId: null }, "pre-season is distinct from an unknown origin");
intent = plain(helpers.buildNextPendingWorkspaceSyncIntent(intent, "team-a", "savedScripts", initialSettings));
assert.deepEqual(intent.seasonOrigin, { teamId: "team-a", seasonId: null }, "reload and further edits preserve the original identity");
assert.equal(intent.seasonOriginConflict, false);
assert.equal(intent.intentId, originalIntentId, "edits in the same journal lifetime retain their identity");
assert.deepEqual(intent.keys, ["playbook", "savedScripts"]);
const laterSettings = { workspaceSeasonOrigin: { teamId: "team-a", seasonId: "new-season" } };
const mixed = plain(helpers.buildNextPendingWorkspaceSyncIntent(intent, "team-a", "playbook", laterSettings));
assert.equal(mixed.seasonOriginConflict, true, "edits from a different season cannot be silently merged");
assert.deepEqual(mixed.seasonOrigin, { teamId: "team-a", seasonId: null }, "a conflicting edit cannot replace the original identity");
assert.equal(plain(helpers.normalizePendingWorkspaceSyncIntent(mixed)).seasonOriginConflict, true, "conflict survives a journal round trip");
const legacy = { teamId: "team-a", keys: ["playbook"], generation: 1 };
const upgraded = plain(helpers.buildNextPendingWorkspaceSyncIntent(legacy, "team-a", "savedScripts", laterSettings));
assert.equal(upgraded.seasonOrigin, null, "an older untracked edit is not assigned the current season retroactively");
const foreign = plain(helpers.buildNextPendingWorkspaceSyncIntent(null, "team-b", "playbook", laterSettings));
assert.equal(foreign.seasonOrigin, null, "one team's workspace identity cannot be assigned to another");
helpers.checkWorkspaceSeasonForPublish({ teamId: "team-a", seasonId: null }, { teamId: "team-a", seasonId: null });
helpers.checkWorkspaceSeasonForPublish(null, { teamId: "team-a", seasonId: null });
helpers.checkWorkspaceSeasonForPublish(null, null);
for (const [origin, remote] of [
  [{ teamId: "team-a", seasonId: null }, { teamId: "team-a", seasonId: "new-season" }],
  [null, { teamId: "team-a", seasonId: "new-season" }],
  [{ teamId: "team-a", seasonId: "old-season" }, null],
  [{ teamId: "team-a", seasonId: "same" }, { teamId: "team-b", seasonId: "same" }],
]) {
  assert.throws(() => helpers.checkWorkspaceSeasonForPublish(origin, remote),
    (error) => error.code === "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT",
    "a mismatched or unverified season cannot be rebased");
}
assert.match(cloudSync, /pendingIntentAtStart\?\.seasonOriginConflict[\s\S]*?workspacePendingReviewError\(pendingIntentAtStart\)/,
  "a mixed-origin journal cannot be published");
assert.match(cloudSync, /else if \(workspaceConflictNeedsReview\(err\)\)[\s\S]*?_cloudFailJob/,
  "workspace conflicts require review instead of automatic retries");
assert.match(cloudSync, /checkWorkspaceSeasonForPublish\([\s\S]*?remoteBeforePush\.seasonOrigin,[\s\S]*?rebaseCanonicalWorkspaceForAutoPush/,
  "season identity is checked before any automatic rebase");
assert.match(cloudSync, /async function applyCloudBackupImmediately[\s\S]*?saveCloudSyncSettingsObject\(\{ workspaceSeasonOrigin: null \}\)[\s\S]*?getCloudSyncSettings\(\)\.workspaceSeasonOrigin[\s\S]*?storageManager\.restoreAllData/,
  "restore and rollback clear the old origin before replacing local data");
const activeHead = { revision: "head", seasonOrigin: { teamId: "team-a", seasonId: "active" } };
helpers.checkWorkspaceRevisionForPublish({ baseRevision: "head" }, activeHead);
helpers.checkWorkspaceRevisionForPublish(null, activeHead, "head", false);
helpers.checkWorkspaceRevisionForPublish({ baseRevision: "" }, { revision: "head", seasonOrigin: { teamId: "team-a", seasonId: null } });
for (const [baseRevision, revision] of [["old", "head"], ["", "head"], ["head", ""]]) {
  assert.throws(() => helpers.checkWorkspaceRevisionForPublish({ baseRevision }, { ...activeHead, revision }),
    (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "active-season pending edits with a changed or unknown base require review");
}
assert.throws(() => helpers.checkWorkspaceRevisionForPublish(null, activeHead, "", false),
  (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW", "an unverified manual base requires review");
assert.throws(() => helpers.checkWorkspaceRevisionForPublish(null, activeHead, "head", true),
  (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW", "an unavailable journal blocks manual publish");

let storedIntent = null;
const ledgerRuntime = vm.createContext({
  Date,
  crypto: webcrypto,
  getCurrentWorkspaceSyncTeamId: () => "team-a",
  storageManager: {
    async getPendingWorkspaceSyncLedger() { return storedIntent; },
    async mutatePendingWorkspaceSyncLedger(_teamId, mutate) {
      const next = mutate(storedIntent);
      storedIntent = next;
      return next;
    },
  },
  ensurePendingWorkspaceSyncLedgerMigrated: async () => {},
});
const ledger = vm.runInContext(`
  const CLOUD_AUTO_PUSH_KEYS = new Set(["playbook", "savedScripts"]);
  const PENDING_WORKSPACE_SYNC_VERSION = 1;
  const MAX_PENDING_WORKSPACE_SYNC_KEYS = 128;
  const pendingWorkspaceSyncLedgerCache = new Map();
  const pendingWorkspaceSyncLedgerMutationTails = new Map();
  const pendingWorkspaceSyncLedgerErrors = new Map();
  const pendingWorkspaceSyncUnjournaledErrors = new Map();
  ${section("  function normalizeWorkspaceSeasonOrigin", "  function getPendingWorkspaceSyncIntentTime")}
  ${section("  function normalizeWorkspaceTeamId", "  function getWorkspaceAuthContext")}
  ${section("  function cachePendingWorkspaceSyncIntent", "  function getPendingWorkspaceSyncIntentForCurrentTeam")}
  ${section("  async function clearPendingWorkspaceSyncIntentIfMatching", "  function getPendingWorkspaceSyncQueuedAt")}
  ({
    load: loadPendingWorkspaceSyncIntentForTeam,
    mutate: queuePendingWorkspaceSyncLedgerMutation,
    error: getPendingWorkspaceSyncLedgerError,
    build: buildNextPendingWorkspaceSyncIntent,
    clear: clearPendingWorkspaceSyncIntentIfMatching,
    mark: markPendingWorkspaceSyncAttempt,
    hold: markPendingWorkspaceSyncForReview,
  })
`, ledgerRuntime);
for (const invalid of [
  { teamId: "team-a", generation: 1, keys: [] },
  { teamId: "team-b", generation: 1, keys: ["playbook"] },
  { teamId: "team-a", generation: 1, keys: ["playbook", "futureField"] },
  { teamId: "team-a", generation: 0, keys: ["playbook"] },
  { teamId: "team-a", v: 2, generation: 1, keys: ["playbook"] },
  { teamId: "team-a", intentId: "", generation: 1, keys: ["playbook"] },
  { teamId: "team-a", intentId: 123, generation: 1, keys: ["playbook"] },
  { teamId: "team-a", generation: 1, keys: ["playbook"], seasonOriginConflict: "true" },
  { teamId: "team-a", generation: 1, keys: ["playbook"], reviewRequired: "true" },
]) {
  storedIntent = invalid;
  await assert.rejects(ledger.load("team-a"), (error) => error.code === "BC_WORKSPACE_SYNC_LEDGER_INVALID");
  assert(ledger.error("team-a"), "an invalid receipt remains visible as a journal error");
  await assert.rejects(ledger.mutate("team-a", () => null), (error) => error.code === "BC_WORKSPACE_SYNC_LEDGER_INVALID");
  assert.equal(storedIntent, invalid, "a clear must not discard an invalid receipt");
  await assert.rejects(ledger.mutate("team-a", () => ({ teamId: "team-a", generation: 1, keys: ["playbook"] })),
    (error) => error.code === "BC_WORKSPACE_SYNC_LEDGER_INVALID");
  assert.equal(storedIntent, invalid, "a later edit must not replace an invalid receipt");
}
storedIntent = { teamId: "team-a", generation: 1, keys: ["playbook"] };
const upgradedIntent = await ledger.load("team-a");
assert.equal(upgradedIntent.generation, 1, "valid legacy journal records remain readable");
assert.match(upgradedIntent.intentId, /^[0-9a-f]{32}$/, "legacy records are assigned a durable identity");
assert.equal(storedIntent.intentId, upgradedIntent.intentId);
assert.equal(ledger.error("team-a"), null);
assert.equal(await ledger.clear({ teamId: "team-a", generation: 1, keys: ["playbook"] }), false,
  "a legacy snapshot cannot clear an upgraded journal");
assert.equal(await ledger.clear(upgradedIntent), true);
assert.equal(storedIntent, null, "a valid record can still be cleared");
storedIntent = ledger.build(null, "team-a", "savedScripts", initialSettings);
assert.equal(storedIntent.generation, upgradedIntent.generation);
assert.notEqual(storedIntent.intentId, upgradedIntent.intentId);
const replacement = storedIntent;
assert.equal(await ledger.clear(upgradedIntent), false,
  "a delayed acknowledgement cannot clear a recreated generation");
assert.equal(storedIntent.intentId, replacement.intentId);
await ledger.mark(upgradedIntent);
assert.equal(storedIntent.lastAttemptAt, "", "a delayed attempt cannot mark a recreated generation");
assert.equal(await ledger.clear(replacement), true, "the current snapshot can be acknowledged");
storedIntent = ledger.build(null, "team-a", "playbook", initialSettings);
const beforeReview = structuredClone(storedIntent);
const heldIntent = await ledger.hold("team-a");
assert.equal(heldIntent.reviewRequired, true);
assert.equal(heldIntent.generation, beforeReview.generation + 1);
assert.equal(await ledger.clear(beforeReview), false, "an older acknowledgement cannot clear review work");
assert.equal(await ledger.clear(heldIntent), false, "even an acknowledgement of the held generation cannot clear it");
storedIntent = ledger.build(storedIntent, "team-a", "savedScripts", initialSettings);
assert.equal(storedIntent.reviewRequired, true, "later edits preserve the durable review requirement");
assert.equal((await ledger.hold("team-a")).generation, storedIntent.generation, "repeated review marking is idempotent");
storedIntent = null;
const emptyHold = await ledger.hold("team-a");
assert.deepEqual(plain(emptyHold.keys), [], "a review-only record does not invent pending edits");
assert.equal(emptyHold.reviewRequired, true);
assert.match(emptyHold.intentId, /^[0-9a-f]{32}$/);
assert.equal((await ledger.load("team-a")).intentId, emptyHold.intentId, "a review-only record survives reload");
assert.equal(await ledger.clear(emptyHold), false, "an acknowledgement cannot clear a review-only record");
const heldEdit = ledger.build(emptyHold, "team-a", "playbook", laterSettings);
assert.equal(heldEdit.reviewRequired, true);
assert.equal(heldEdit.seasonOrigin, null, "an edit cannot assign an unverified origin to the hold");
assert.deepEqual(plain(heldEdit.keys), ["playbook"]);
storedIntent = { teamId: "team-a", generation: 1, keys: ["playbook"] };
ledgerRuntime.crypto = undefined;
await assert.rejects(ledger.load("team-a"), /Secure random values/);
assert.equal(storedIntent.intentId, undefined, "a failed identity upgrade preserves the legacy record");
assert(ledger.error("team-a"), "identity generation failure remains visible");
ledgerRuntime.crypto = webcrypto;
assert.throws(() => ledger.build({ teamId: "team-a", generation: Number.MAX_SAFE_INTEGER, keys: ["playbook"] },
  "team-a", "savedScripts", initialSettings), /generation is exhausted/);

const network = vm.createContext({ Headers, encodeURIComponent, decodeURIComponent });
const requests = [];
network.workspaceFetchWithTimeout = async (_url, options) => {
  requests.push(options);
  if (options.method === "GET") {
    return {
      status: 304, ok: false,
      headers: new Headers({
        ETag: '"revision"',
        "X-BC-Workspace-Season": encodeURIComponent(JSON.stringify("new-season")),
        "X-BC-Workspace-Release": "release",
      }),
    };
  }
  return {
    status: 409, ok: false,
    json: async () => ({ error: "Season changed", code: "BC_WORKSPACE_SEASON_CONFLICT" }),
    headers: new Headers(),
  };
};
network.workspaceRequestId = () => "test-request";
const request = vm.runInContext(`
  ${section("  function normalizeWorkspaceSeasonOrigin", "  function normalizePendingWorkspaceSyncIntent")}
  ${section("  function normalizeWorkspaceTeamId", "  function getWorkspaceAuthContext")}
  ${section("  async function workspaceRevisionRequest", "  async function acquireCloudWorkspaceLease")}
  workspaceRevisionRequest
`, network);
const revalidated = await request("GET", "", "", { ifNoneMatch: "revision", authContext: { teamId: "team-a" } });
assert.deepEqual(plain(revalidated.seasonOrigin), { teamId: "team-a", seasonId: "new-season" },
  "a 304 carries the current season even when the content revision is unchanged");
assert.equal(revalidated.currentPlayerReleaseRevision, "release");
await assert.rejects(request("PUT", "{}", "revision", {
  authContext: { teamId: "team-a" },
  seasonWrite: { seasonId: null, playerReleaseRevision: "release" },
}), (error) => error.code === "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT");
assert.equal(JSON.parse(decodeURIComponent(requests[1].headers["X-BC-Expected-Workspace-Season"])), null);
assert.equal(requests[1].headers["X-BC-Expected-Player-Release-Revision"], "release");

const publishRuntime = vm.createContext({ window: {}, Blob });
const pushCalls = [];
const savedSettings = [];
Object.assign(publishRuntime, {
  getWorkspaceAuthContext: () => ({ teamId: "team-a" }),
  assertWorkspaceAuthContext: () => {},
  userCanPushCloudBackup: () => true,
  canCurrentAuthUseLiveEditorDirtyState: () => true,
  hasUnsavedCallSheetWrites: () => false,
  setCloudSyncBusy: () => {},
  buildCloudBackupPayload: async () => ({ app: "BCOffense" }),
  acquireCloudWorkspaceLease: async () => null,
  releaseCloudWorkspaceLease: () => {},
  getCloudSyncSettings: () => ({
    lastWorkspaceRevision: "same-hash",
    workspaceSeasonOrigin: { teamId: "team-a", seasonId: "old-season" },
  }),
  fetchCanonicalWorkspace: async () => ({
    notModified: true, revision: "same-hash", playerReleaseRevision: "release",
    seasonOrigin: { teamId: "team-a", seasonId: "new-season" },
  }),
  getPayloadSize: (text) => text.length,
  reducePayloadIfNeeded: async (backup, payloadText, payloadSize) => ({ backup, payloadText, payloadSize }),
  workspaceRevisionRequest: async (...args) => { pushCalls.push(args); return { revision: "saved" }; },
  getCloudBackupSummary: () => ({ itemCount: 1 }),
  saveCloudSyncSettingsObject: (settings) => { savedSettings.push(settings); return {}; },
  queuePendingWorkspaceSyncLedgerMutation: async (_teamId, mutate) => mutate(null),
  cloudAutoPushDirtyKeys: new Set(),
});
const push = vm.runInContext(`
  ${section("  function normalizeWorkspaceSeasonOrigin", "  function normalizePendingWorkspaceSyncIntent")}
  ${section("  function normalizeWorkspaceTeamId", "  function getWorkspaceAuthContext")}
  ${section("  function hasPendingCallSheetWritesForWorkspace", "  function hasLocalTeamEditInProgress")}
  ${section("  function advancePendingWorkspaceSyncBase", "  function _cloudStableJson")}
  ${section("  const WORKSPACE_ENVELOPE_KEYS", "  function countBackupCollection")}
  ${section("  async function pushCloudBackupInternal", "  async function publishTeamWorkspace")}
  pushCloudBackupInternal
`, publishRuntime);
const pushOpts = {
  silent: true, auto: true, skipActivityLog: true,
  assertReady: () => {},
  pendingWorkspaceSyncIntent: { baseRevision: "same-hash", seasonOrigin: { teamId: "team-a", seasonId: "old-season" } },
};
await assert.rejects(push(pushOpts), (error) => error.code === "BC_WORKSPACE_SEASON_ORIGIN_CONFLICT",
  "an equal workspace hash cannot hide a change of season");
assert.equal(pushCalls.length, 0, "a stale device never sends its old payload");
publishRuntime.fetchCanonicalWorkspace = async () => ({
  notModified: true, revision: "newer-hash", playerReleaseRevision: "release",
  seasonOrigin: { teamId: "team-a", seasonId: "old-season" },
});
await assert.rejects(push(pushOpts), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
  "a changed head requires review even when the shared device reports a 304");
publishRuntime.fetchCanonicalWorkspace = async () => ({
  backup: { app: "BCOffense" }, revision: "newer-hash", playerReleaseRevision: "release",
  seasonOrigin: { teamId: "team-a", seasonId: "old-season" },
});
await assert.rejects(push(pushOpts), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
  "a changed head is rejected before the incoming workspace can be rebased");
assert.equal(pushCalls.length, 0, "a mismatched base never sends a workspace");
publishRuntime.fetchCanonicalWorkspace = async () => ({
  notModified: true, revision: "same-hash", playerReleaseRevision: "release",
  seasonOrigin: { teamId: "team-a", seasonId: "old-season" },
});
await assert.rejects(push({ ...pushOpts, pendingJournalUnavailable: true }),
  (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW", "an unavailable journal cannot be bypassed");
assert.equal(pushCalls.length, 0);
await push(pushOpts);
assert.equal(pushCalls.length, 1, "same-season work still publishes");
assert.deepEqual(plain(pushCalls[0][3].seasonWrite), { seasonId: "old-season", playerReleaseRevision: "release" },
  "the submitted season is the journal's origin and the submitted release is the observed head");
assert.deepEqual(plain(savedSettings[0].workspaceSeasonOrigin), { teamId: "team-a", seasonId: "old-season" },
  "a confirmed publish records the season of the locally published workspace");
publishRuntime.getCloudSyncSettings = () => ({
  lastWorkspaceRevision: "newer-hash",
  workspaceSeasonOrigin: { teamId: "team-a", seasonId: null },
});
publishRuntime.fetchCanonicalWorkspace = async () => ({
  notModified: true, revision: "newer-hash", playerReleaseRevision: "release",
  seasonOrigin: { teamId: "team-a", seasonId: null },
});
await push({
  ...pushOpts,
  pendingWorkspaceSyncIntent: { baseRevision: "old-hash", seasonOrigin: { teamId: "team-a", seasonId: null } },
});
assert.equal(pushCalls.length, 2, "pre-season publishing still accepts an older recorded base");
publishRuntime.hasUnsavedCallSheetWrites = () => true;
await assert.rejects(push(pushOpts), (error) => error.code === "BC_CALLSHEET_UNSAVED",
  "unsaved Call Sheet writes block a workspace publish");
assert.equal(pushCalls.length, 2);
publishRuntime.hasUnsavedCallSheetWrites = () => false;
publishRuntime.reducePayloadIfNeeded = async (backup, payloadText, payloadSize) => {
  publishRuntime.hasUnsavedCallSheetWrites = () => true;
  return { backup, payloadText, payloadSize };
};
await assert.rejects(push({
  ...pushOpts,
  pendingWorkspaceSyncIntent: { baseRevision: "newer-hash", seasonOrigin: { teamId: "team-a", seasonId: null } },
}), (error) => error.code === "BC_CALLSHEET_UNSAVED",
  "a local failure during preparation is checked again before the remote write");
assert.equal(pushCalls.length, 2);

// Another device published since this device's base. A three-way check lets
// pending edits merge when that device changed different areas, and still
// holds them for review when it changed the same area.
{
  const baseHex = "a".repeat(64);
  const headHex = "b".repeat(64);
  const season = { teamId: "team-a", seasonId: "old-season" };
  const rebasedKeys = [];
  const initialSettings = { lastWorkspaceRevision: baseHex, workspaceSeasonOrigin: season };
  let diskSettings = { ...initialSettings };
  publishRuntime.hasUnsavedCallSheetWrites = () => false;
  publishRuntime.reducePayloadIfNeeded = async (backup, payloadText, payloadSize) => ({ backup, payloadText, payloadSize });
  Object.assign(publishRuntime, {
    console: { warn() {} },
    STORAGE_KEYS: { SAVED_SCRIPTS: "savedScripts" },
    CANONICAL_TEAM_WORKSPACE_KEYS: new Set(["app", "version", "exportDate", "playbook", "gameWeek", "savedScripts"]),
    preventEmptyPlaybookOverwrite: () => {},
    buildCanonicalTeamWorkspace: (remote) => ({ ...remote }),
    mergeCanonicalSavedScripts: (workspace) => workspace,
    getCloudSyncSettings: () => diskSettings,
    saveCloudSyncSettingsObject: (settings) => {
      savedSettings.push(settings);
      diskSettings = { ...diskSettings, ...settings };
      return diskSettings;
    },
    traceRebasedKeys: (keys) => {
      rebasedKeys.push([...keys]);
    },
  });
  vm.runInContext(`
    const originalRebase = rebaseCanonicalWorkspaceForAutoPush;
    rebaseCanonicalWorkspaceForAutoPush = (local, remote, keys) => {
      traceRebasedKeys(keys);
      return originalRebase(local, remote, keys);
    };
  `, publishRuntime);
  const base = { playbook: "[1]", gameWeek: "{\"week\":1}" };
  const headWith = (changes) => async (opts) => (opts?.revision === baseHex
    ? { backup: base, revision: baseHex }
    : { backup: { ...base, ...changes }, revision: headHex, playerReleaseRevision: "release", seasonOrigin: season });
  const mergeOpts = {
    ...pushOpts,
    dirtyKeys: new Set(["playbook"]),
    pendingWorkspaceSyncIntent: { baseRevision: baseHex, keys: ["playbook", "savedScripts"], seasonOrigin: season },
  };

  publishRuntime.fetchCanonicalWorkspace = headWith({ gameWeek: "{\"week\":2}" });
  const published = await push(mergeOpts);
  assert.equal(pushCalls.length, 3, "edits merge over another device's publish of a different area");
  assert.deepEqual(rebasedKeys.at(-1).sort(), ["playbook", "savedScripts"], "the merge keeps every journaled edit");
  assert.equal(savedSettings.at(-1).workspaceNeedsLocalRefresh, true, "the device is told to load the merged team copy");
  assert.equal(published.needsLocalRefresh, true, "the publisher can schedule catch-up after the journal settles");

  diskSettings = { ...initialSettings };
  publishRuntime.fetchCanonicalWorkspace = headWith({ playbook: "[1,2]" });
  await assert.rejects(push(mergeOpts), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "a change to the same area on both devices still requires review");
  publishRuntime.fetchCanonicalWorkspace = headWith({ gameWeek: "{\"week\":2}" });
  await assert.rejects(push({ ...mergeOpts, auto: false }), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "a manual publish never merges silently");
  await assert.rejects(push({ ...mergeOpts, pendingWorkspaceSyncIntent: { ...mergeOpts.pendingWorkspaceSyncIntent, reviewRequired: true } }),
    (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW", "an existing hold is not bypassed by the publish path");
  publishRuntime.fetchCanonicalWorkspace = async (opts) => {
    if (opts?.revision) throw new Error("base unavailable");
    return headWith({ gameWeek: "{\"week\":2}" })(opts);
  };
  await assert.rejects(push(mergeOpts), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "an unreadable base keeps the edits held");
  assert.equal(pushCalls.length, 3, "no unsafe merge is ever sent");

  // A later edit can publish before the browser applies the merged result.
  // Keep the roster/game-week update from the remote head in that case.
  const publishedRevisions = ["c".repeat(64), "d".repeat(64), "e".repeat(64)];
  let currentRevision = headHex;
  let remote = { ...base, gameWeek: '{"week":2}' };
  let local = { ...base, playbook: "[1,2]" };
  let pending = { ...mergeOpts.pendingWorkspaceSyncIntent, keys: ["playbook"], generation: 1 };
  const etags = [];
  Object.assign(publishRuntime, {
    buildCloudBackupPayload: async () => ({ ...local }),
    fetchCanonicalWorkspace: async ({ ifNoneMatch, revision }) => {
      if (revision === baseHex) return { backup: base, revision };
      etags.push(ifNoneMatch);
      const head = { revision: currentRevision, seasonOrigin: season, playerReleaseRevision: "release" };
      return ifNoneMatch === currentRevision ? { ...head, notModified: true } : { ...head, backup: remote };
    },
    workspaceRevisionRequest: async (_method, payload, expected) => {
      assert.equal(expected, currentRevision);
      currentRevision = publishedRevisions.shift();
      remote = JSON.parse(payload);
      return { revision: currentRevision };
    },
    queuePendingWorkspaceSyncLedgerMutation: async (_teamId, mutate) => (pending = mutate(pending)),
  });
  const publishEdit = (options = {}) => push({ ...pushOpts, pendingWorkspaceSyncIntent: { ...pending }, ...options });
  await publishEdit();
  assert.equal(remote.gameWeek, '{"week":2}', "the first merge keeps another coach's Game Week edit");
  assert.deepEqual(plain(diskSettings.workspaceUnappliedKeys), ["gameWeek"]);
  assert.equal(pending.baseRevision, currentRevision, "the server receipt advances the journal's write base");
  local = { ...local, playbook: "[1,2,3]" };
  pending.generation += 1;
  await publishEdit();
  assert.deepEqual(etags, [baseHex, ""], "a not-yet-applied merge cannot use a 304 to send a full local snapshot");
  assert.equal(remote.gameWeek, '{"week":2}', "a follow-up Playbook edit cannot revert the retained Game Week edit");
  assert.equal(remote.playbook, "[1,2,3]");
  await assert.rejects(publishEdit({ auto: false, replaceWorkspace: true }), /load the merged team workspace/);
  local = { ...local, playbook: "[1,2,3,4]" };
  await publishEdit({ auto: false });
  assert.equal(remote.gameWeek, '{"week":2}', "an explicit ordinary publish also preserves the retained data");
  local.gameWeek = '{"week":3}';
  pending.keys.push("gameWeek");
  await assert.rejects(publishEdit(), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "editing an area that is still stale requires review, even when the CAS base matches");
  diskSettings.workspaceUnappliedKeys = ["savedScripts"];
  pending.keys = ["savedScripts"];
  await assert.rejects(publishEdit(), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "a stale Saved Scripts area cannot fall back to timestamp merging");
  diskSettings.workspaceUnappliedKeys = null;
  pending.keys = ["playbook"];
  await assert.rejects(publishEdit(), (error) => error.code === "BC_WORKSPACE_REVISION_REVIEW",
    "an older refresh marker without a list of stale areas is held safely");
}

let manualPushOptions;
const manualPublishRuntime = vm.createContext({
  console: { warn() {}, error() {} },
  window: {
    workspaceSync: { withTeamWorkspaceWriteLock: async (operation) => operation() },
    workspaceTabCoordinator: { trackWorkspaceWriter: async (operation) => operation(() => {}) },
  },
  getWorkspaceAuthContext: () => ({ teamId: "team-a" }),
  isWorkspaceAuthContextCurrent: () => true,
  isCloudAutoPushContextActive: () => false,
  hasPendingCallSheetWritesForWorkspace: () => false,
  rememberWorkspaceReviewForSession: () => {},
  normalizePendingWorkspaceSyncIntent: () => null,
  getResumablePendingWorkspaceSyncIntent: () => null,
  waitForPendingWorkspaceSyncLedger: async () => { throw new Error("journal unavailable"); },
  _cloudQueueJob: () => "job",
  _cloudStartJob: () => {},
  _cloudFailJob: () => {},
  pushCloudBackupInternal: async (options) => {
    manualPushOptions = options;
    const error = new Error("journal unavailable");
    error.code = "BC_WORKSPACE_REVISION_REVIEW";
    throw error;
  },
  workspaceConflictNeedsReview: (error) => error?.code === "BC_WORKSPACE_REVISION_REVIEW",
  markPendingWorkspaceSyncForReview: async () => null,
  recordPublishActivity: () => {},
  getDirtyCloudKeyLabels: () => [],
  cloudAutoPushDirtyKeys: new Set(),
  updateCloudSyncModalStatus: () => {},
});
const manualPublish = vm.runInContext(`
  ${section("  async function publishTeamWorkspace", "  async function pushCloudBackup")}
  publishTeamWorkspace
`, manualPublishRuntime);
await assert.rejects(manualPublish({ silent: true, throwOnError: true }),
  (error) => error.code === "BC_WORKSPACE_SYNC_LEDGER_UNAVAILABLE");
assert.equal(manualPushOptions, undefined,
  "manual publication never sends when a review hold cannot be checked");
manualPushOptions = undefined;
manualPublishRuntime.waitForPendingWorkspaceSyncLedger = async () => null;
manualPublishRuntime.window.workspaceSync.withTeamWorkspaceWriteLock = async () => {
  const error = new Error("locking unavailable");
  error.code = "BC_WORKSPACE_LOCK_UNAVAILABLE";
  throw error;
};
await assert.rejects(manualPublish({ silent: true, throwOnError: true }),
  (error) => error.code === "BC_WORKSPACE_LOCK_UNAVAILABLE");
assert.equal(manualPushOptions, undefined, "publication cannot build or send a workspace without coordination");

let activeContext = { teamId: "team-a", role: "coach", user: { role: "coach" } };
let settings = { workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: null } };
let pending = { teamId: "team-a", keys: ["playbook"], generation: 1, seasonOrigin: { teamId: "team-a", seasonId: null } };
let ledgerError = false;
let playbook = '["local play"]';
let draft = { plays: ["draft play"] };
let choice = "option1";
let onChoice = () => {};
let lastChoices = null;
let downloadBlob = null;
let clicks = 0;
const messages = [];
const reviewRuntime = vm.createContext({
  Blob,
  Date,
  console: { warn() {} },
  STORAGE_KEYS: {
    CLOUD_SYNC_SETTINGS: "settings", SCRIPT_DRAFT: "scriptDraft", WRISTBAND_DRAFT: "wristbandDraft",
    CALLSHEET_DRAFT: "callsheetDraft", TENDENCIES_DRAFT: "tendenciesDraft",
  },
  storageManager: {
    get(key, fallback, options) {
      assert.equal(options.throwOnError, true);
      if (key === "settings") return settings;
      return key === "scriptDraft" ? draft : fallback;
    },
    async getAllData(options) {
      assert.equal(options.requireReliableRead, true);
      return { app: "BCOffense", exportDate: new Date().toISOString(), playbook };
    },
  },
  waitForPendingWorkspaceSyncLedger: async () => {
    if (ledgerError) throw new Error("ledger unavailable");
    return pending;
  },
  buildCanonicalTeamWorkspace: (backup) => ({ ...backup }),
  getWorkspaceAuthContext: () => activeContext,
  getCurrentAuthUser: () => activeContext.user,
  assertWorkspaceAuthContext: (context) => {
    if (context !== activeContext) throw new Error("session changed");
  },
  userCanPushCloudBackup: () => ["admin", "coach", "assistant_coach"].includes(activeContext.role),
  getDirtyCloudKeyLabels: (keys) => keys,
  escapeHtml: (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  escapeAttr: (value) => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;"),
  showChoice: async (message, options) => { messages.push(message); lastChoices = options?.choices || null; onChoice(); return choice; },
  showModal: async (message) => { messages.push(message); },
  showToast: (message) => { messages.push(message); },
  URL: {
    createObjectURL(blob) { downloadBlob = blob; return "blob:test"; },
    revokeObjectURL() {},
  },
  document: {
    createElement: () => ({ click() { clicks += 1; }, remove() {} }),
    body: { appendChild() {} },
  },
  setTimeout() {},
});
const review = vm.runInContext(`
  ${section("  function normalizeWorkspaceSeasonOrigin", "  function normalizePendingWorkspaceSyncIntent")}
  ${section("  function normalizeWorkspaceTeamId", "  function getWorkspaceAuthContext")}
  ${section("  const WORKSPACE_ENVELOPE_KEYS", "  /**\n   * A browser holds a usable local workspace cache")}
  ${section("  async function _cloudCaptureLocalReview", "  async function applyCloudBackupImmediately")}
  ({ capture: _cloudCaptureLocalReview, open: reviewLocalSeasonWork })
`, reviewRuntime);
let captured = plain(await review.capture(activeContext));
assert.equal(captured.source.originStatus, "recorded");
assert.equal(captured.source.seasonOrigin.seasonId, null, "pre-season remains distinct from an unknown origin");
assert.deepEqual(captured.drafts.scriptDraft, draft);
settings = { workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-b", seasonId: "old" } };
captured = plain(await review.capture(activeContext));
assert.equal(captured.source.originStatus, "unknown", "a foreign origin cannot be attributed to this team");
settings = { workspaceTeamId: "team-b" };
await assert.rejects(review.capture(activeContext), /belongs to another team/);
settings = {};
await assert.rejects(review.capture(activeContext), /team is unverified/,
  "an unassigned shared-device cache cannot be exposed under the signed-in team");
settings = { workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: null } };
ledgerError = true;
captured = plain(await review.capture(activeContext));
assert.equal(captured.source.originStatus, "unknown", "an unavailable journal cannot certify the origin");
assert.equal(captured.source.journalAvailable, false);
ledgerError = false;
pending = { ...pending, seasonOriginConflict: true };
captured = plain(await review.capture(activeContext));
assert.equal(captured.source.originStatus, "unknown", "mixed-origin work is never labeled as one season");
pending = { ...pending, seasonOriginConflict: false };
settings = { workspaceTeamId: "team-a", workspaceSeasonOrigin: null };
captured = plain(await review.capture(activeContext));
assert.equal(captured.source.originStatus, "unknown", "a journal cannot retroactively identify an unverified local workspace");
settings = { workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: null } };
await review.open();
assert.equal(clicks, 1, "review explicitly downloads a local-only file");
const reviewFile = JSON.parse(await downloadBlob.text());
assert.equal(reviewFile.schema, "bcoffense.local-work-review/v1");
assert.equal(reviewFile.workspace.playbook, playbook);
assert.deepEqual(reviewFile.drafts.scriptDraft, draft);
assert.equal(reviewFile.source.pendingIntent.generation, 1);
assert.match(messages[0], /excludes unsaved screen edits, diagrams, videos, and upload queues/i);
ledgerError = true;
await review.open();
assert.equal(clicks, 2, "a journal failure does not prevent an explicit local review download");
const uncertainFile = JSON.parse(await downloadBlob.text());
assert.equal(uncertainFile.source.journalAvailable, false);
assert.equal(uncertainFile.source.originStatus, "unknown");
assert.equal(uncertainFile.source.seasonOrigin, null);
ledgerError = false;
const getAllData = reviewRuntime.storageManager.getAllData;
reviewRuntime.storageManager.getAllData = async () => { throw new Error("playbook read failed"); };
await review.open();
assert.equal(clicks, 2, "an unreadable playbook cannot be downloaded as a complete review file");
assert.match(messages.at(-1), /playbook read failed/);
reviewRuntime.storageManager.getAllData = getAllData;
onChoice = () => { playbook = '["changed while reviewing"]'; };
await review.open();
assert.equal(clicks, 2, "work changed during review cannot download a stale snapshot");
assert.match(messages.at(-1), /changed during review/);
onChoice = () => { pending = { ...pending, generation: 2 }; };
await review.open();
assert.equal(clicks, 2, "a newer journal generation cannot download a stale snapshot");
assert.match(messages.at(-1), /changed during review/);
onChoice = () => { activeContext = { teamId: "team-b", role: "coach", user: { role: "coach" } }; };
await review.open();
assert.equal(clicks, 2, "an account switch cannot export the previous team's workspace");
assert.match(messages.at(-1), /session changed/);
activeContext = { teamId: "team-a", role: "player", user: { role: "player" } };
await review.open();
assert.equal(clicks, 2, "restricted users cannot export coach-local work");

activeContext = { teamId: "team-a", role: "coach", user: { role: "coach" } };
settings = { workspaceTeamId: "team-a" };
// Real divergence: the dialog compares each held area with the team's copy and
// offers the team's version only when something actually differs.
{
  settings = { workspaceTeamId: "team-a", workspaceSeasonOrigin: { teamId: "team-a", seasonId: null } };
  pending = { teamId: "team-a", keys: ["playbook", "savedScripts"], generation: 1, reviewRequired: true,
    intentId: "intent-1", seasonOrigin: { teamId: "team-a", seasonId: null } };
  const localPayload = { playbook: '["local play"]', savedScripts: "[]" };
  let teamPayload = { playbook: '["team play"]', savedScripts: "[]" };
  let restored = null;
  let releaseOutcome = "cleared";
  const released = [];
  Object.assign(reviewRuntime, {
    CANONICAL_TEAM_WORKSPACE_KEYS: new Set(["playbook", "savedScripts"]),
    fetchCanonicalWorkspace: async () => ({ revision: "rev-2", backup: teamPayload }),
    buildCloudBackupPayload: async () => localPayload,
    rebaseCanonicalWorkspaceForAutoPush: () => localPayload,
    getProtectedWorkspaceCollections: () => [],
    parseBackupField: (backup, key, fallback) => backup[key] ?? fallback,
    _cloudStableJson: (value) => JSON.stringify(value),
    restoreCloudBackup: async (head) => { restored = head; return false; },
    autoReleaseWorkspaceHold: async (context, intent) => { released.push(intent.intentId); return releaseOutcome; },
    renderCloudSyncStatus() {},
    window: { workspaceTabCoordinator: { trackWorkspaceWriter: async (fn) => fn(() => {}) } },
  });
  choice = "option3";
  onChoice = () => {};
  await review.open();
  assert.match(messages.at(-2), /playbook: different from the team's/, "a changed area is named");
  assert.match(messages.at(-2), /savedScripts: same as the team's/, "an unchanged area is named too");
  assert.deepEqual(JSON.parse(JSON.stringify(lastChoices.map((item) => item.value))), ["option2", "option3", "option1", "cancel"], "the team's version is offered when an area differs");
  assert.equal(restored.revision, "rev-2", "the team's current version is what gets previewed and restored");
  assert.deepEqual(JSON.parse(JSON.stringify(released)), ["intent-1"], "the hold is re-checked right after the restore");
  assert.match(messages.at(-1), /Team version applied/);

  releaseOutcome = "held";
  await review.open();
  assert.match(messages.at(-1), /still paused/, "a hold that does not clear is reported honestly");

  // Nothing differs: there is nothing to replace, so the option is not offered.
  teamPayload = { ...localPayload };
  restored = null;
  await review.open();
  assert.equal(restored, null);
  assert.deepEqual(JSON.parse(JSON.stringify(lastChoices.map((item) => item.value))), ["option2", "option1", "cancel"]);
  assert.doesNotMatch(messages.at(-1), /Use the team's version/);

  // Offline: no comparison, no team option, the other choices still work.
  reviewRuntime.fetchCanonicalWorkspace = async () => { throw new Error("offline"); };
  choice = "cancel";
  await review.open();
  assert.deepEqual(JSON.parse(JSON.stringify(lastChoices.map((item) => item.value))), ["option1", "cancel"],
    "a coach can still download the local copy when the current team version cannot be reviewed");

  choice = "option2";
  pending = { ...pending, keys: ["playbook"], baseRevision: "rev-1" };
  let accepted = 0;
  let locked = false;
  reviewRuntime.window.workspaceSync = {
    async withTeamWorkspaceWriteLock(operation) {
      locked = true;
      try { return await operation(); } finally { locked = false; }
    },
  };
  reviewRuntime.storageManager.mutatePendingWorkspaceSyncLedger = async (_team, mutate) => {
    assert.equal(locked, true);
    assert.deepEqual(plain(settings.workspaceUnappliedKeys), ["playbook", "savedScripts"],
      "all unapplied areas remain protected while the journal hold is being cleared");
    pending = mutate(pending);
    return pending;
  };
  Object.assign(reviewRuntime, {
    fetchCanonicalWorkspace: async () => ({ revision: "rev-2", backup: { playbook: teamPayload.playbook, savedScripts: "[1]" },
      seasonOrigin: pending.seasonOrigin }),
    pendingWorkspaceSyncUnjournaledErrors: new Map(),
    showConfirm: async () => true,
    getCloudSyncSettings: () => settings,
    saveCloudSyncSettingsObject: (changes) => (settings = { ...settings, ...changes }),
    isWorkspaceAuthContextCurrent: (context) => context === activeContext,
    validateStoredPendingWorkspaceSyncIntent: (intent) => intent,
    cachePendingWorkspaceSyncIntent: () => { accepted += 1; },
    flushCloudAutoPush: async () => true,
  });
  await review.open();
  assert.equal(accepted, 1, "an explicit Keep my changes decision releases the exact reviewed generation");
  assert.equal(pending.reviewRequired, false);
  assert.equal(pending.baseRevision, "rev-2");
  assert.deepEqual(plain(settings.workspaceUnappliedKeys), ["savedScripts"],
    "the coach departs from the team copy only in the pending area they chose to keep");
  pending = { ...pending, reviewRequired: true };
  let headReads = 0;
  reviewRuntime.fetchCanonicalWorkspace = async () => ({
    revision: ++headReads === 1 ? "rev-2" : "rev-3", backup: teamPayload, seasonOrigin: pending.seasonOrigin,
  });
  await review.open();
  assert.equal(accepted, 1, "the newer team revision requires a separate review");
  assert.equal(pending.reviewRequired, true);
  assert.match(messages.at(-1), /team version changed during review/i);
  pending = { teamId: "team-a", keys: ["playbook"], generation: 1, seasonOrigin: { teamId: "team-a", seasonId: null } };
  choice = "option1";
}

const heldJob = {
  id: "job-a", generation: "generation-a", kind: "clip", target: "play-a", state: "blocked",
  originEvidence: { teamId: "team-a", seasonId: "old-season" },
  blob: new Blob(["held bytes"], { type: "video/mp4" }),
};
let currentJob = heldJob;
let offered = [];
reviewRuntime.crypto = { randomUUID: () => "12345678-0000-4000-8000-000000000000" };
reviewRuntime.window = {
  mediaUploadOutbox: {
    async list() {
      return [
        heldJob,
        { ...heldJob, id: "foreign", originEvidence: { teamId: "team-b", seasonId: null } },
        { ...heldJob, id: "unknown", originEvidence: null },
      ];
    },
    async get() { return currentJob; },
    async isBlobReadable(blob) { return blob instanceof Blob && blob.size > 0; },
    sameOriginEvidence(a, b) {
      return Boolean(a && b && typeof a.teamId === "string" && Object.hasOwn(a, "seasonId")
        && a.teamId === b.teamId && a.seasonId === b.seasonId);
    },
  },
};
reviewRuntime.showListPicker = async (_message, items) => { offered = items; return "job-a"; };
onChoice = () => {};
choice = "download";
const openHeldMedia = vm.runInContext("reviewHeldLocalMedia", reviewRuntime);
await openHeldMedia();
assert.deepEqual(offered.map((item) => item.value), ["job-a"], "foreign and unknown-origin jobs are not exposed");
assert.equal(clicks, 3, "held media is downloaded only after confirmation");
assert.equal(await downloadBlob.text(), "held bytes");
assert.match(messages.at(-2), /<video controls playsinline/, "a supported video is presented for visual review");
assert.equal(heldJob.state, "blocked", "review does not remove or requeue the held media");
reviewRuntime.window.mediaUploadOutbox.list = async () => Array.from({ length: 101 }, (_, index) => ({
  ...heldJob, id: `job-${index}`, label: `Video ${index}`,
}));
currentJob = { ...heldJob, id: "job-100" };
let pickerPage = 0;
reviewRuntime.showListPicker = async (_message, items) => {
  pickerPage += 1;
  return pickerPage === 1 ? items.at(-1).value : items.find((item) => item.value === "job-100").value;
};
await openHeldMedia();
assert.equal(pickerPage, 2, "held jobs beyond the first page remain accessible");
assert.equal(clicks, 4);
reviewRuntime.window.mediaUploadOutbox.list = async () => [heldJob];
reviewRuntime.showListPicker = async () => "job-a";
currentJob = { ...heldJob, generation: "new-generation" };
await openHeldMedia();
assert.equal(clicks, 4, "a replaced job cannot be downloaded using a stale selection");
assert.match(messages.at(-1), /changed or is unavailable/);
currentJob = heldJob;
onChoice = () => { currentJob = { ...heldJob, state: "queued" }; };
await openHeldMedia();
assert.equal(clicks, 4, "a job changing state during preview cannot be downloaded as the selected job");
assert.match(messages.at(-1), /changed or is unavailable/);
currentJob = heldJob;
onChoice = () => { activeContext = { teamId: "team-b", role: "coach", user: { role: "coach" } }; };
await openHeldMedia();
assert.equal(clicks, 4, "an account switch during confirmation cannot export media");
assert.match(messages.at(-1), /session changed/);
activeContext = { teamId: "team-a", role: "coach", user: { role: "coach" } };
settings = { workspaceTeamId: "team-b" };
onChoice = () => {};
await openHeldMedia();
assert.equal(clicks, 4, "a foreign device workspace cannot be reviewed");
assert.match(messages.at(-1), /different or unverified/);

// A held file can be retried, or removed after a second confirmation; both act on that one file only.
{
  activeContext = { teamId: "team-a", role: "coach", user: { role: "coach" } };
  settings = { workspaceTeamId: "team-a" };
  const calls = { retry: [], flush: 0, discard: [], refresh: 0 };
  let listed = 1;
  let gets = 0;
  let localOrigin = heldJob.originEvidence;
  reviewRuntime.window = {
    mediaUploadOutbox: {
      async list() { listed += 1; return listed === 2 ? [heldJob] : []; },
      async get() { gets += 1; return gets <= 2 ? heldJob : null; },
      captureOriginEvidence() { return localOrigin; },
      sameOriginEvidence: reviewRuntime.window.mediaUploadOutbox.sameOriginEvidence,
      isBlobReadable: reviewRuntime.window.mediaUploadOutbox.isBlobReadable,
      async retryNow(options) { calls.retry.push(options); },
      async refreshHealth() { calls.refresh += 1; },
    },
    playClips: {
      async flushQueuedClipUploads() { calls.flush += 1; },
      async discardQueuedClipUpload(id, generation) { calls.discard.push([id, generation]); return true; },
    },
  };
  reviewRuntime.showListPicker = async () => "job-a";
  choice = "retry";
  await openHeldMedia();
  assert.equal(JSON.stringify(calls.retry), JSON.stringify([{ includeBlocked: true, ids: ["job-a"] }]),
    "retry requeues only the chosen file, never every blocked upload");
  assert.equal(calls.flush, 1, "the owning uploader runs right away");
  assert.match(messages.at(-1), /uploaded and saved for players/);

  localOrigin = { ...heldJob.originEvidence, seasonId: "new-season" };
  listed = 1; gets = 0;
  await openHeldMedia();
  assert.equal(calls.retry.length, 1, "retry verifies the selected file belongs to the current season");
  assert.equal(calls.flush, 1, "a mismatched season never starts the uploader");
  assert.match(messages.at(-1), /recorded season no longer matches/);
  localOrigin = heldJob.originEvidence;

  let confirmAnswer = false;
  reviewRuntime.showConfirm = async (message) => { messages.push(message); return confirmAnswer; };
  listed = 1; gets = 0;
  choice = "remove";
  await openHeldMedia();
  assert.equal(calls.discard.length, 0, "declining the confirmation keeps the file");
  confirmAnswer = true;
  listed = 1; gets = 0;
  await openHeldMedia();
  assert.equal(JSON.stringify(calls.discard), JSON.stringify([["job-a", "generation-a"]]),
    "removal is tied to the file's generation so a replaced file is never deleted");
  assert.match(messages.at(-1), /Removed from this device/);

  // An administrator also sees files with no recorded origin, but cannot retry them.
  reviewRuntime.isAdminUser = () => true;
  let offeredValues = [];
  reviewRuntime.window.mediaUploadOutbox.list = async () => [
    heldJob,
    { ...heldJob, id: "foreign", originEvidence: { teamId: "team-b", seasonId: null } },
    { ...heldJob, id: "unknown", originEvidence: null },
  ];
  reviewRuntime.showListPicker = async (_message, items) => { offeredValues = items.map((item) => item.value); return null; };
  await openHeldMedia();
  assert.equal(JSON.stringify(offeredValues), JSON.stringify(["job-a", "unknown"]),
    "admins see unverified files; another team's files stay hidden");
  delete reviewRuntime.isAdminUser;
}

let persisted = 0;
let scheduled = 0;
let queued = 0;
const status = {};
const states = [];
const pauseRuntime = vm.createContext({
  STORAGE_KEYS: { PLAYER_PUBLISH_STATUS: "publish" },
  CLOUD_AUTO_PUSH_KEYS: new Set(["playbook", "publish"]),
  CLOUD_AUTO_PUSH_MAX_RETRIES: 3,
  CLOUD_AUTO_PUSH_DELAY_MS: 2500,
  CLOUD_AUTO_PUSH_MAX_HOLD_MS: 30000,
  CLOUD_AUTO_PUSH_CRITICAL_DELAY_MS: 1200,
  REVIEW_LOCAL_WORK_ACTION: { actionLabel: "Review local work", action: "reviewLocalSeasonWork" },
  document: { getElementById: () => status },
  window: { setWorkspaceSyncStatus: (...args) => states.push(args) },
  Date,
  getCloudSyncSettings: () => ({}),
  getWorkspaceAuthContext: () => ({ teamId: "team-a" }),
  getPendingWorkspaceSyncLedgerError: () => null,
  pendingWorkspaceSyncUnjournaledErrors: new Map(),
  activateCloudAutoPushContext: () => true,
  canAutoPushCloudBackup: () => true,
  persistPendingWorkspaceSyncIntent: () => { persisted += 1; return { queuedAt: new Date().toISOString() }; },
  _cloudQueueJob: () => { queued += 1; },
  scheduleCloudAutoPushTimer: () => { scheduled += 1; },
  getPendingWorkspaceSyncQueuedAt: () => Date.now(),
  workspacePausedLabel: () => "Publishing paused — playbook saved on this device. Tap Review local work.",
});
const pause = vm.runInContext(`
  let cloudAutoPushSaving = false, cloudAutoPushPending = true, cloudAutoPushLastError = "Season changed";
  let cloudAutoPushSeasonConflict = true, cloudAutoPushRetryCount = 1, cloudAutoPushServerUnavailableUntil = 0;
  let cloudAutoPushSuppress = false, cloudAutoPushFirstQueuedAt = 0, cloudAutoPushCriticalTimer = null;
  let cloudAutoPushContext = null, cloudAutoPushFlushPromise = null, cloudAutoPushFlushContext = null;
  let cloudAutoPushTimer = null, cloudAutoPushHoldCheckedAt = Date.now();
  const WORKSPACE_HOLD_RECHECK_MS = 60000;
  const cloudAutoPushDirtyKeys = new Set();
  ${section("  function renderCloudSyncStatus()", "  function scheduleCloudAutoPushTimer(")}
  ${section("  function queueCloudAutoPush(", "  async function flushCloudAutoPushInternal(")}
  ({ queueCloudAutoPush, requestImmediateTeamPublish, flushCloudAutoPush,
     resume() { cloudAutoPushSeasonConflict = false; } })
`, pauseRuntime);
assert.equal(pause.queueCloudAutoPush("playbook"), true);
assert.equal(persisted, 1, "new edits are still journaled while a season conflict is paused");
assert.equal(scheduled, 1, "a held workspace schedules one quiet recheck, never a publish");
assert.equal(queued, 0, "the blocked job remains an error rather than becoming queued");
assert.equal(status.textContent, "Publishing paused — playbook saved on this device. Tap Review local work.");
assert.equal(states.at(-1)[1], "error", "the dock does not claim an automatic retry");
assert.equal(states.at(-1)[2].action, "reviewLocalSeasonWork", "a held workspace offers its fix as a button, not just a label");
assert.equal(pause.requestImmediateTeamPublish(), false);
assert.equal(persisted, 2);
assert.equal(await pause.flushCloudAutoPush(), false);
assert.equal(queued, 0, "critical saves and flushes do not bypass the conflict pause");
const scheduledWhileHeld = scheduled;
pause.resume();
assert.equal(pause.queueCloudAutoPush("playbook"), true);
assert.equal(scheduled, scheduledWhileHeld + 1, "normal scheduling still works after the conflict is cleared");

function createPublishRaceHarness() {
  const control = {
    journal: null,
    publishes: [],
    completedPlayers: 0,
    active: true,
    holdHydration: false,
    holdClear: false,
    resumeHydration: null,
    resumeClear: null,
    ledgerWaits: 0,
    failLedgerWaitAt: 0,
    warnings: [],
  };
  const context = { key: "team-a:coach", teamId: "team-a", user: { teamId: "team-a" } };
  const testConsole = { warn: (...args) => control.warnings.push(args), error: (...args) => control.warnings.push(args) };
  const sandbox = vm.createContext({
    control, context, console: testConsole, Date, Set, Promise,
    document: { addEventListener() {} },
    window: { workspaceTabCoordinator: { trackWorkspaceWriter: async (operation) => operation(() => {}) } },
  });
  const api = vm.runInContext(`
    const STORAGE_KEYS = { PLAYER_PUBLISH_STATUS: "publish" };
    const CLOUD_AUTO_PUSH_KEYS = new Set(["playbook", "publish"]);
    const CLOUD_AUTO_PUSH_DELAY_MS = 2500, CLOUD_AUTO_PUSH_MAX_HOLD_MS = 30000;
    const CLOUD_AUTO_PUSH_CRITICAL_DELAY_MS = 1200, CLOUD_AUTO_PUSH_RETRY_MS = 60000;
    const CLOUD_AUTO_PUSH_MAX_RETRIES = 3;
    let cloudAutoPushSaving = false, cloudAutoPushPending = false, cloudAutoPushLastError = "";
    let cloudAutoPushSeasonConflict = false, cloudAutoPushRetryCount = 0, cloudAutoPushServerUnavailableUntil = 0;
    let cloudAutoPushSuppress = false, cloudAutoPushFirstQueuedAt = 0, cloudAutoPushCriticalTimer = null;
    let cloudAutoPushTimer = null, cloudAutoPushContext = context;
    let cloudAutoPushFlushPromise = null, cloudAutoPushFlushContext = null, cloudAutoPushDeferredContext = null;
    const cloudAutoPushDirtyKeys = new Set();
    window.completePlayerPublishJobs = () => { control.completedPlayers += 1; };
    function shouldAutoPushCloudKey(key) { return CLOUD_AUTO_PUSH_KEYS.has(key); }
    function getPendingWorkspaceSyncLedgerError() { return null; }
    function getWorkspaceAuthContext() { return control.active ? context : null; }
    function activateCloudAutoPushContext() { return control.active; }
    function isCloudAutoPushContextActive() { return control.active; }
    function canAutoPushCloudBackup() { return control.active; }
    function hasPendingCallSheetWritesForWorkspace() { return Boolean(control.callSheetUnsaved); }
    function renderCloudSyncStatus() {}
    function _cloudQueueJob() { return "cloud:auto-push"; }
    function _cloudStartJob() {}
    function _cloudCompleteJob() {}
    function _cloudFailJob() {}
    function scheduleCloudAutoPushTimer() {}
    function workspaceConflictNeedsReview() { return false; }
    function getPendingWorkspaceSyncQueuedAt() { return Date.now(); }
    function persistPendingWorkspaceSyncIntent(key) {
      control.journal = { generation: (control.journal?.generation || 0) + 1, keys: [key] };
      return control.journal;
    }
    async function hydratePendingWorkspaceSyncIntent() {
      if (control.holdHydration) {
        control.holdHydration = false;
        await new Promise((resolve) => { control.resumeHydration = resolve; });
      }
      if (control.journal) cloudAutoPushPending = true;
      return control.journal;
    }
    async function markPendingWorkspaceSyncAttempt() {}
    function getResumablePendingWorkspaceSyncIntent() { return control.journal; }
    async function clearPendingWorkspaceSyncIntentIfMatching(intent) {
      if (control.holdClear) {
        control.holdClear = false;
        await new Promise((resolve) => { control.resumeClear = resolve; });
      }
      if (control.journal?.generation === intent.generation) control.journal = null;
    }
    async function waitForPendingWorkspaceSyncLedger() {
      control.ledgerWaits += 1;
      if (control.ledgerWaits === control.failLedgerWaitAt) throw new Error("journal unavailable");
      return control.journal;
    }
    function getPlayerReleaseReceipt() { return { label: "Player release" }; }
    function publishTeamWorkspace(opts) {
      return new Promise((resolve, reject) => {
        control.publishes.push({ generation: opts.pendingWorkspaceSyncIntent.generation, resolve, reject });
      });
    }
    ${section("  function queueCloudAutoPush(", "  function hasCloudAutoPushWork()")}
    ({ queueCloudAutoPush, requestImmediateTeamPublish, flushCloudAutoPush,
       isPending() { return cloudAutoPushPending; } })
  `, sandbox);
  return { api, control };
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail("Timed out waiting for the controlled publish step.");
}

{
  const { api, control } = createPublishRaceHarness();
  control.callSheetUnsaved = true;
  api.queueCloudAutoPush("playbook");
  assert.equal(await api.flushCloudAutoPush(), false);
  assert.equal(control.publishes.length, 0, "automatic publish waits for the Call Sheet local save");
  control.callSheetUnsaved = false;
  const resumed = api.flushCloudAutoPush();
  await waitFor(() => control.publishes.length === 1);
  control.publishes[0].resolve({ release: { revision: "saved" } });
  assert.equal(await resumed, true, "automatic publish resumes after the local save succeeds");
}

{
  const { api, control } = createPublishRaceHarness();
  control.failLedgerWaitAt = 2;
  api.queueCloudAutoPush("playbook");
  const first = api.flushCloudAutoPush();
  await waitFor(() => control.publishes.length === 1);
  const handoff = api.requestImmediateTeamPublish("script", { awaitCompletion: true });
  control.publishes[0].resolve({ release: { revision: "first" } });
  assert.equal(await first, true);
  assert.equal(await handoff, false, "an unreadable journal cannot confirm the later player handoff");
  assert.equal(control.completedPlayers, 0);
  assert.equal(control.publishes.length, 1);
  assert.equal(control.journal.generation, 2, "journal verification failure preserves the pending intent");
  assert.equal(control.warnings.length, 1, "journal verification failure is logged");
}

{
  const { api, control } = createPublishRaceHarness();
  api.queueCloudAutoPush("playbook");
  const first = api.flushCloudAutoPush();
  await waitFor(() => control.publishes.length === 1);
  const handoff = api.requestImmediateTeamPublish("script", { awaitCompletion: true });
  control.publishes[0].resolve({ release: { revision: "first" } });
  assert.equal(await first, true);
  await waitFor(() => control.publishes.length === 2);
  control.publishes[1].reject(new Error("network unavailable"));
  assert.equal(await handoff, false, "a failed follow-up cannot confirm the later player handoff");
  assert.equal(control.completedPlayers, 0, "a failed follow-up cannot complete player receipts");
  assert.equal(api.isPending(), true, "the failed follow-up remains pending");
  assert.equal(control.journal.generation, 2, "the later journal survives for retry");
}

{
  const { api, control } = createPublishRaceHarness();
  api.queueCloudAutoPush("playbook");
  const first = api.flushCloudAutoPush();
  await waitFor(() => control.publishes.length === 1);
  const handoff = api.requestImmediateTeamPublish("script", { awaitCompletion: true });
  control.publishes[0].resolve({ release: { revision: "first" } });
  assert.equal(await first, true, "the first snapshot finishes independently");
  await waitFor(() => control.publishes.length === 2);
  assert.equal(control.completedPlayers, 0, "the older snapshot cannot complete a newer player receipt");
  assert.equal(control.publishes[1].generation, 2, "the player handoff publishes the later journal generation");
  control.publishes[1].resolve({ release: { revision: "second" } });
  assert.equal(await handoff, true, "the player handoff waits for its follow-up publish");
  assert.equal(control.completedPlayers, 1, "player receipts complete only after the later snapshot");
  assert.equal(control.journal, null, "the published follow-up clears its own journal");
}

{
  const { api, control } = createPublishRaceHarness();
  control.holdHydration = true;
  api.queueCloudAutoPush("playbook");
  const first = api.flushCloudAutoPush();
  await waitFor(() => control.resumeHydration);
  const handoff = api.requestImmediateTeamPublish("script", { awaitCompletion: true });
  control.resumeHydration();
  await waitFor(() => control.publishes.length === 1);
  assert.equal(control.publishes[0].generation, 2, "the first snapshot can include an early handoff");
  control.publishes[0].resolve({ release: { revision: "combined" } });
  assert.equal(await first, true);
  assert.equal(await handoff, true, "a handoff included in the first publish succeeds without a redundant publish");
  assert.equal(control.publishes.length, 1);
}

{
  const { api, control } = createPublishRaceHarness();
  control.holdClear = true;
  api.queueCloudAutoPush("playbook");
  const first = api.flushCloudAutoPush();
  await waitFor(() => control.publishes.length === 1);
  control.publishes[0].resolve({ release: { revision: "first" } });
  await waitFor(() => control.resumeClear);
  const handoff = api.requestImmediateTeamPublish("script", { awaitCompletion: true });
  control.resumeClear();
  assert.equal(await first, true);
  await waitFor(() => control.publishes.length === 2);
  assert.equal(control.completedPlayers, 0, "a handoff queued during journal acknowledgement stays pending");
  control.publishes[1].resolve({ release: { revision: "second" } });
  assert.equal(await handoff, true);
  assert.equal(control.completedPlayers, 1);
}

{
  const { api, control } = createPublishRaceHarness();
  api.queueCloudAutoPush("playbook");
  const first = api.flushCloudAutoPush();
  await waitFor(() => control.publishes.length === 1);
  const handoff = api.requestImmediateTeamPublish("script", { awaitCompletion: true });
  control.active = false;
  control.publishes[0].resolve({ release: { revision: "first" } });
  assert.equal(await first, false);
  assert.equal(await handoff, false, "an account change prevents an old handoff from reporting success");
  assert.equal(control.publishes.length, 1);
  assert.equal(control.completedPlayers, 0);
  assert.equal(control.journal.generation, 2, "the newer intent remains available for recovery");
}

function createHoldReleaseHarness({ journal, settings, remote, local }) {
  const control = { journal, settings, remote, local, mutations: 0, probes: [], builds: 0 };
  const context = { teamId: "team-a" };
  const sandbox = vm.createContext({
    control, context, console: { warn() {}, error() {} }, JSON, Object, Array, Set, Promise, Date,
    window: { workspaceSync: { withTeamWorkspaceWriteLock: (operation) => operation() } },
  });
  const api = vm.runInContext(`
    const CANONICAL_TEAM_WORKSPACE_KEYS = new Set(["playbook", "gameWeek", "savedWristbands"]);
    const STORAGE_KEYS = { SAVED_SCRIPTS: "savedScripts" };
    const pendingWorkspaceSyncUnjournaledErrors = new Map();
    function assertWorkspaceAuthContext() {}
    function getCloudSyncSettings() { return control.settings; }
    async function waitForPendingWorkspaceSyncLedger() { return control.journal; }
    let workspaceHoldVerdict = null;
    async function fetchCanonicalWorkspace(opts) {
      control.probes.push(opts.ifNoneMatch || "");
      return opts.ifNoneMatch && control.remote.revision === opts.ifNoneMatch
        ? { notModified: true, revision: opts.ifNoneMatch, seasonOrigin: control.remote.seasonOrigin }
        : control.remote;
    }
    async function buildCloudBackupPayload() { control.builds += 1; return control.local; }
    function rebaseCanonicalWorkspaceForAutoPush(local) { return local; }
    function getProtectedWorkspaceCollections() { return []; }
    function parseBackupField(backup, key, fallback) {
      if (!backup || backup[key] === undefined) return fallback;
      return typeof backup[key] === "string" ? JSON.parse(backup[key]) : backup[key];
    }
    function checkWorkspaceSeasonForPublish(origin, remoteOrigin) {
      if ((origin?.seasonId ?? null) !== (remoteOrigin?.seasonId ?? null)) throw new Error("season");
    }
    async function queuePendingWorkspaceSyncLedgerMutation(teamId, mutate) {
      control.mutations += 1;
      control.journal = mutate(control.journal);
      return control.journal;
    }
    ${section("  function advancePendingWorkspaceSyncBase(", "  async function markPendingWorkspaceSyncAttempt(")}
    ${section("  const WORKSPACE_ENVELOPE_KEYS", "  /**\n   * A browser holds a usable local workspace cache")}
    ({ autoReleaseWorkspaceHold, advancePendingWorkspaceSyncBase })
  `, sandbox);
  return { api, control, context };
}

const heldJournal = () => ({
  intentId: "a".repeat(32), generation: 229, reviewRequired: true, seasonOriginConflict: false,
  baseRevision: "old", seasonOrigin: { teamId: "team-a", seasonId: "s1" }, keys: ["playbook", "gameWeek"],
});
const season = { teamId: "team-a", seasonId: "s1" };

{
  // The team head is still what this device last synced: nobody else wrote.
  const { api, control, context } = createHoldReleaseHarness({
    journal: heldJournal(),
    settings: { workspaceTeamId: "team-a", lastWorkspaceRevision: "head", workspaceSeasonOrigin: season },
    remote: { revision: "head", backup: {}, seasonOrigin: season },
    local: {},
  });
  assert.equal(await api.autoReleaseWorkspaceHold(context, heldJournal(), () => {}), "released");
  assert.equal(control.journal.reviewRequired, false);
  assert.equal(control.journal.baseRevision, "head", "the journal is rebased so the next publish does not re-hold");
  assert.equal(control.journal.generation, 230);
  assert.deepEqual(control.journal.keys, ["playbook", "gameWeek"], "pending edits are never discarded");
}
{
  // A publish "may have completed": every pending area already matches the team copy.
  const { api, control, context } = createHoldReleaseHarness({
    journal: heldJournal(),
    settings: { workspaceTeamId: "team-a", lastWorkspaceRevision: "older", workspaceSeasonOrigin: season },
    remote: { revision: "head", seasonOrigin: season, backup: { playbook: '[{"a":1,"b":2}]', gameWeek: { x: 1 } } },
    local: { playbook: [{ b: 2, a: 1 }], gameWeek: '{"x":1}' },
  });
  assert.equal(await api.autoReleaseWorkspaceHold(context, heldJournal(), () => {}), "cleared");
  assert.equal(control.journal, null);
}
{
  // The team copy genuinely differs in a pending area: only a coach may decide.
  const { api, control, context } = createHoldReleaseHarness({
    journal: heldJournal(),
    settings: { workspaceTeamId: "team-a", lastWorkspaceRevision: "older", workspaceSeasonOrigin: season },
    remote: { revision: "head", seasonOrigin: season, backup: { playbook: "[1]", gameWeek: "{}" } },
    local: { playbook: "[1,2]", gameWeek: "{}" },
  });
  assert.equal(await api.autoReleaseWorkspaceHold(context, heldJournal(), () => {}), "held");
  assert.equal(control.mutations, 0, "a real divergence leaves the journal untouched");
  // The next check for the same journal and head is an ETag probe: no download, no rebuild.
  assert.equal(await api.autoReleaseWorkspaceHold(context, heldJournal(), () => {}), "held");
  assert.equal(control.probes.join(","), ",head", "the repeat check sends the last head as its ETag");
  assert.equal(control.builds, 1, "an unchanged head and journal are not re-compared");
}
{
  const { api, control, context } = createHoldReleaseHarness({
    journal: heldJournal(),
    settings: { workspaceTeamId: "team-a", lastWorkspaceRevision: "head", workspaceSeasonOrigin: season,
      workspaceNeedsLocalRefresh: true, workspaceUnappliedKeys: ["playbook"] },
    remote: { revision: "head", seasonOrigin: season, backup: { playbook: "[1]", gameWeek: "{}" } },
    local: { playbook: "[1,2]", gameWeek: "{}" },
  });
  assert.equal(await api.autoReleaseWorkspaceHold(context, heldJournal(), () => {}), "held",
    "a matching server revision cannot release a hold on an area the device never applied");
  assert.equal(control.mutations, 0);
}
{
  // A season mismatch and recovery holds with no recorded areas are never auto-released.
  const mismatch = createHoldReleaseHarness({
    journal: heldJournal(),
    settings: { workspaceTeamId: "team-a", lastWorkspaceRevision: "head", workspaceSeasonOrigin: season },
    remote: { revision: "head", backup: {}, seasonOrigin: { teamId: "team-a", seasonId: "s2" } },
    local: {},
  });
  assert.equal(await mismatch.api.autoReleaseWorkspaceHold(mismatch.context, heldJournal(), () => {}), "held");
  const recovery = createHoldReleaseHarness({
    journal: { ...heldJournal(), keys: [] },
    settings: { workspaceTeamId: "team-a", lastWorkspaceRevision: "head", workspaceSeasonOrigin: season },
    remote: { revision: "head", backup: {}, seasonOrigin: season },
    local: {},
  });
  assert.equal(await recovery.api.autoReleaseWorkspaceHold(recovery.context, { ...heldJournal(), keys: [] }, () => {}), "held");
  assert.equal(recovery.control.mutations, 0);
}
{
  // Editing while a publish is in flight must not leave a base the publish itself replaced.
  const { api, control, context } = createHoldReleaseHarness({
    journal: { ...heldJournal(), reviewRequired: false }, settings: {}, remote: null, local: {},
  });
  await api.advancePendingWorkspaceSyncBase(context.teamId, "new-head");
  assert.equal(control.journal.baseRevision, "new-head");
  assert.equal(control.journal.generation, 229, "advancing the base never changes the journal generation");
  control.journal = heldJournal();
  await api.advancePendingWorkspaceSyncBase(context.teamId, "newer-head");
  assert.equal(control.journal.baseRevision, "old", "a held journal is never silently rebased");
}

{
  // Status lines and dialogs name areas in coach language, never raw storage keys.
  const storageKeys = storage.match(/const STORAGE_KEYS = \{[\s\S]*?\n\};/)[0];
  const labels = vm.runInContext(`
    ${storageKeys}
    const CANONICAL_TEAM_WORKSPACE_KEYS = new Set(Object.values(STORAGE_KEYS));
    const cloudAutoPushDirtyKeys = new Set();
    ${section("  // Every canonical workspace key has a coach-facing name.", "  // Plain-language headline for a held workspace")}
    ({ getDirtyCloudKeyLabels })
  `, vm.createContext({ Set, Array, String })).getDirtyCloudKeyLabels;
  assert.equal(
    JSON.stringify(labels(["wristbandRecentPlays", "gameWeek", "teamSettingsCollapsed", "someNewKey"])),
    JSON.stringify(["recent wristband plays", "game week", "team settings collapsed", "some new key"]),
  );
  assert.equal(JSON.stringify(labels(new Set(["savedWristbands"]))), JSON.stringify(["saved wristbands"]));
  assert.equal(labels([""])[0], "team data");
}
assert.match(
  cloudSync,
  /else \{\s*\/\/ The dock's Retry must publish the way the automatic path does[\s\S]*?retry: retryTeamAutoPushNow[\s\S]*?scheduleCloudAutoPushTimer\(CLOUD_AUTO_PUSH_LONG_RETRY_MS, context\)/,
  "exhausting the fast retries keeps retrying quietly and gives Retry the automatic-publish semantics",
);
assert.match(
  cloudSync,
  /headers\["If-None-Match"\] = \/\^\(W\\\/\)\?"\/\.test\(tag\) \? tag : `"\$\{tag\}"`;/,
  "a bare revision is quoted so the Worker can answer 304 instead of re-sending the workspace",
);
assert.match(
  cloudSync,
  /window\.addEventListener\("online", \(\) => wakeTeamAutoPush\(true\)\)/,
  "regaining the network wakes a waiting publish instead of leaving it on a long backoff",
);

console.log("pending workspace ledger transaction contract: all assertions passed");
