/**
 * Staged recovery client contract.
 *
 * The browser recovery UI is deliberately thin, but these source contracts
 * protect the important boundaries: server-shaped input is filtered again,
 * a local snapshot happens before apply, and rollback can remove incoming-only
 * team keys through exact allowlisted replacement semantics.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const stagedSource = readFileSync(new URL("../js/staged-restore.js", import.meta.url), "utf8");
const cloudSource = readFileSync(new URL("../js/cloud-sync.js", import.meta.url), "utf8");
const storageSource = readFileSync(new URL("../js/storage.js", import.meta.url), "utf8");
const storageUiSource = readFileSync(new URL("../js/storage-ui.js", import.meta.url), "utf8");
const playImagesSource = readFileSync(new URL("../js/play-images.js", import.meta.url), "utf8");

assert.match(stagedSource, /const incoming = canonicalWorkspace\(remote\?\.backup \|\| \{\}\)/, "manual recovery re-filters the incoming workspace");
assert.match(stagedSource, /const snapshot = await saveSnapshot\(local/, "a freshly checked local safety snapshot is saved before apply");
assert.match(stagedSource, /window\.applyCloudBackupImmediately\(state\.remote/, "the reviewed payload is applied through the shared restore path");
assert.match(stagedSource, /localRollback: true/, "rollback uses an explicit local-only restore mode");
assert.match(stagedSource, /MAX_SNAPSHOTS_PER_TEAM = 5/, "snapshot retention is bounded per team");
assert.match(stagedSource, /getAllData\(\{ requireReliableRead: true \}\)/, "recovery snapshots require a reliable playbook read");
assert.match(stagedSource, /custom-modal-body">\$\{body\}\$\{error \?/, "restore and rollback errors are shown in every modal state");

assert.match(cloudSource, /const backup = buildCanonicalTeamWorkspace\(remote\?\.backup \|\| \{\}\)/, "all recovery paths reapply the canonical team boundary");
assert.match(cloudSource, /replaceMissingKeys: opts\.replaceMissingKeys === false \? undefined : \(restoreOnlyKeys \|\| canonicalKeys\)/, "team recovery requests exact replacement only for allowlisted keys");
assert.match(cloudSource, /if \(!opts\.localRollback\)/, "local rollback does not rewrite cloud recovery metadata");

assert.match(storageSource, /const replaceMissingKeys = Array\.isArray\(options\.replaceMissingKeys\)/, "storage supports an explicit replacement subset");
assert.match(storageSource, /if \(!Object\.prototype\.hasOwnProperty\.call\(backup, key\)\)/, "incoming-only team keys can be removed on rollback");
assert.match(storageSource, /else if \(replaceMissingKeys\?\.has\(STORAGE_KEYS\.PLAYBOOK\)\)/, "playbook IndexedDB is cleared when a snapshot intentionally lacks it");

function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert(first >= 0 && last > first, `Missing section: ${start}`);
  return source.slice(first, last);
}

const storageRuntime = vm.createContext({
  STORAGE_KEYS: { PLAYBOOK: "playbook", MOTD: "motd", PLAYER_RELEASE_STATE: "release" },
  _isPlayerStorageRuntime: () => false,
  _workspaceAnnouncementOwner: () => null,
  _assertWorkspaceAnnouncementOwner() {},
  _storageKeysForCurrentRole: () => [],
  TEAM_BACKUP_EXCLUDED_KEYS: new Set(),
  _localStorageKeyFor: (key) => key,
  localStorage: { getItem: () => null, removeItem() {}, setItem() {} },
  _lzsDecompress: (value) => value,
  _storedJsonValue: JSON.stringify,
  safeJSONParse: (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } },
  getCurrentAuthUser: () => ({ role: "coach", teamId: "team" }),
  _idbGetPlaybook: async () => { throw new Error("read failed"); },
  _idbSetPlaybook: async () => { throw new Error("write failed"); },
  _idbClearPlayerReleasePlaybooks: async () => {},
  _clearPlayerReleaseStorageValues: () => {},
  normalizeBackupValueForRestore: (_key, value) => ({ value }),
  STORAGE_VERSION: 3,
  console: { error() {}, warn() {} },
  Blob,
  Date,
});
const manager = vm.runInContext(`
  let _pbEstimatedBytes = 0;
  ({
    get: (_key, fallback) => fallback,
    validateBackup: () => ({ valid: true, warnings: [] }),
    compactLocalStorage() {},
    ${section(storageSource, "  async getPlaybook(", "  // Returns whether the IndexedDB transaction committed.")}
    ${section(storageSource, "  async getAllData(", "  validateBackup(backup)")}
    ${section(storageSource, "  async restoreAllData(", "  getStorageInfo()")}
  })
`, storageRuntime);
assert.equal(await manager.getPlaybook(), null, "normal reads retain the legacy localStorage fallback");
await assert.rejects(manager.getAllData({ requireReliableRead: true }), /read failed/,
  "a safety snapshot cannot treat an unreadable playbook as empty");
storageRuntime._idbGetPlaybook = async () => null;
assert.equal((await manager.getAllData({ requireReliableRead: true })).playbook, undefined,
  "an accessible, empty playbook remains a valid snapshot");
storageRuntime._workspaceAnnouncementOwner = () => ({ teamId: "team" });
storageRuntime._readWorkspaceAnnouncement = async () => { throw new Error("announcement read failed"); };
await assert.rejects(manager.getAllData({ requireReliableRead: true }), /announcement read failed/,
  "a safety snapshot cannot silently omit an unreadable authoritative announcement");
storageRuntime._workspaceAnnouncementOwner = () => null;
storageRuntime._idbGetPlaybook = async () => ({ invalid: true });
await assert.rejects(manager.getAllData({ requireReliableRead: true }), /invalid/,
  "a malformed IndexedDB record is not an empty playbook");
storageRuntime._storageKeysForCurrentRole = () => ["broken"];
storageRuntime.localStorage.getItem = () => "{broken";
await assert.rejects(manager.getAllData({ requireReliableRead: true }), /JSON/,
  "a malformed local workspace record cannot be captured as a valid snapshot");
storageRuntime._storageKeysForCurrentRole = () => [];
storageRuntime.localStorage.getItem = () => null;
await assert.rejects(manager.restoreAllData({ playbook: "[]" }, {}), /partially restored/,
  "a failed playbook write cannot report restore success");
await assert.rejects(manager.restoreAllData({}, { replaceMissingKeys: ["playbook"] }), /partially restored/,
  "a failed playbook clear cannot report restore success");

const portableUser = { role: "admin", username: "coach" };
let activePortableUser = portableUser;
let portableFile;
let diagramReads = 0;
const portableModals = [];
const portableSource = { app: "BCOffense", version: 3, exportDate: "2026-12-06", playbook: "[]" };
const portableRuntime = vm.createContext({
  crypto, TextEncoder,
  Blob,
  console: { error() {}, warn() {} },
  getCurrentAuthUser: () => activePortableUser,
  showToast() {},
  showModal(message, options) { portableModals.push({ message, title: options.title }); },
  document: {
    createElement: () => ({ click() { portableFile = { name: this.download, blob: this.href }; } }),
    body: { appendChild() {}, removeChild() {} },
  },
  URL: { createObjectURL: (blob) => blob, revokeObjectURL() {} },
  storageManager: {
    async getAllData(options) {
      assert.equal(options.requireReliableRead, true);
      throw new Error("IDB read failed");
    },
    validateBackup(backup) {
      return { valid: true, itemCount: 1, imageCount: Object.keys(backup.playImages ?? {}).length };
    },
    formatBytes: (bytes) => `${bytes} B`,
  },
  window: {
    playImages: {
      async exportAll(options) {
        assert.equal(options.requireReliableRead, true);
        diagramReads += 1;
        throw new Error("diagram read failed");
      },
    },
  },
});
const exportPortable = vm.runInContext(`
  ${section(storageUiSource, "function createStorageProgressReporter(", "let _storageBackupImportInProgress")}
  exportCompleteBackup
`, portableRuntime);
assert.equal(await exportPortable(), false, "a failed workspace read stops backup export");
assert.equal(portableFile, undefined, "an unreadable required record produces no partial download");
assert.equal(diagramReads, 0, "optional diagram work waits for the verified workspace read");
assert.equal(portableModals.at(-1).title, "Backup Export Stopped");

portableRuntime.storageManager.getAllData = async () => ({ ...portableSource });
assert.equal(await exportPortable(), true, "an explicitly scoped workspace backup can still be downloaded");
assert.match(portableFile.name, /^bcoffense-workspace-backup-/);
const { backupManifest, ...portableData } = JSON.parse(await portableFile.blob.text());
assert.deepEqual(portableData, portableSource);
assert.equal(backupManifest.diagrams, "excluded");
assert.deepEqual(backupManifest.records.map(r => r.key), Object.keys(portableSource).sort());
assert.ok(backupManifest.records.every(r => r.sha256.length === 64));
assert.match(portableModals.at(-1).message, /Local diagrams could not be read and are excluded/);
assert.match(portableModals.at(-1).message, /Cloud video, accounts, drafts, and pending uploads are outside this export/);

portableRuntime.window.playImages.exportAll = async () => {
  activePortableUser = { role: "admin", username: "another-coach" };
  return { "play:one": "data:image/png;base64,AA==" };
};
portableFile = undefined;
assert.equal(await exportPortable(), false, "an account change during optional diagram work stops the download");
assert.equal(portableFile, undefined);

const diagramExportRuntime = vm.createContext({
  _keys: async () => ["play:one"],
  loadKeys: async () => [],
  _get: async () => null,
  _withConcurrency: async (items, _limit, read) => {
    for (const key of items) await read(key);
  },
  _measure: (_name, run) => run(),
  EXPORT_CONCURRENCY: 2,
});
const exportDiagrams = vm.runInContext(`
  ${section(playImagesSource, "  async function exportAll(", "  async function importAll(")}
  exportAll
`, diagramExportRuntime);
await assert.rejects(exportDiagrams({ requireReliableRead: true }), /diagram changed/,
  "strict export uses the durable diagram inventory and reports a missing record");
assert.deepEqual(Object.keys(await exportDiagrams()), [],
  "other diagram readers retain the existing best-effort export behavior");

let scope = "team:a";
let sessionIdentity = "coach-a";
let workspaceTeamId = "a";
let latest = { playbook: "[]" };
let saved = 0;
let applied = 0;
let afterSave = () => {};
let snapshotArguments;
const stagedRuntime = vm.createContext({
  getScope: () => scope,
  getSessionIdentity: () => sessionIdentity,
  storageManager: {
    get: () => ({ workspaceTeamId }),
    validateBackup: () => ({ valid: true, warnings: [] }),
  },
  STORAGE_KEYS: { CLOUD_SYNC_SETTINGS: "cloud" },
  captureLocalWorkspace: async () => latest,
  workspaceChanges: (oldValue, newValue) => oldValue.playbook === newValue.playbook ? [] : ["playbook"],
  saveSnapshot: async (local, source, snapshotScope, preserveId) => {
    snapshotArguments = { local, source, snapshotScope, preserveId };
    saved += 1;
    afterSave();
    return { id: `snapshot-${saved}`, scope: snapshotScope };
  },
  updateSnapshot: async () => {},
  renderModal: () => {},
  window: {
    workspaceTabCoordinator: {
      trackWorkspaceWriter: async (operation) => operation(() => {}),
      assertNoBlockedWorkspaceWrites: () => {},
    },
    applyCloudBackupImmediately: async () => { applied += 1; return true; },
  },
});
const staged = vm.runInContext(`
  let activeRestore;
  ${section(stagedSource, "  function assertLocalWorkspaceTeam(", "  function requestResult(")}
  ${section(stagedSource, "  async function confirm()", "  async function rollback()")}
  ${section(stagedSource, "  async function rollback()", "  async function openHistory(")}
  ({
    confirm, rollback,
    setState(value) { activeRestore = value; },
    getState() { return activeRestore; }
  })
`, stagedRuntime);
function preview() {
  return { scope: "team:a", sessionIdentity: "coach-a", local: { playbook: "[]" }, remote: {}, opts: {}, applying: false };
}
staged.setState(preview());
latest = { playbook: '["new edit"]' };
assert.equal(await staged.confirm(), false);
assert.match(staged.getState().error, /changed since this preview/);
assert.equal(saved, 0, "a stale preview cannot create a misleading snapshot or replace newer edits");
assert.equal(applied, 0);
staged.setState(preview());
latest = { playbook: "[]" };
scope = "team:b";
assert.equal(await staged.confirm(), false);
assert.equal(saved, 0, "a shared-device team switch cannot save another team's workspace");
scope = "team:a";
sessionIdentity = "coach-b";
staged.setState(preview());
assert.equal(await staged.confirm(), false);
assert.equal(saved, 0, "a same-team account change invalidates the preview");
sessionIdentity = "coach-a";
workspaceTeamId = "b";
staged.setState(preview());
assert.equal(await staged.confirm(), false);
assert.match(staged.getState().error, /belongs to another team/);
assert.equal(saved, 0, "a known foreign workspace is not captured under the current team");
workspaceTeamId = "a";
afterSave = () => { latest = { playbook: '["edit while snapshotting"]' }; };
staged.setState(preview());
assert.equal(await staged.confirm(), false);
assert.equal(saved, 1);
assert.equal(applied, 0, "an edit while snapshotting prevents replacement");
assert.match(staged.getState().error, /changed while saving/);
afterSave = () => {};
latest = { playbook: "[]" };
staged.setState(preview());
assert.equal(await staged.confirm(), true);
assert.equal(saved, 2);
assert.equal(applied, 1, "an unchanged, correctly scoped preview restores after snapshot capture");

staged.setState(preview());
stagedRuntime.updateSnapshot = async () => { throw new Error("snapshot status unavailable"); };
assert.equal(await staged.confirm(), false);
assert.match(staged.getState().error, /workspace was restored.*snapshot status could not be updated/i,
  "a post-restore snapshot status failure reports the committed workspace");
stagedRuntime.updateSnapshot = async () => {};
applied = 1;

function rollbackState() {
  return {
    sessionIdentity: "coach-a",
    snapshot: { id: "original", scope: "team:a", workspace: { playbook: '["before recovery"]' } },
    applying: false,
  };
}
latest = { playbook: '["edits after recovery"]' };
staged.setState(rollbackState());
assert.equal(await staged.rollback(), true);
assert.deepEqual(snapshotArguments.local, latest, "undo first snapshots the workspace as it exists now");
assert.equal(snapshotArguments.source.purpose, "before-undo");
assert.equal(snapshotArguments.preserveId, "original", "retention preserves the snapshot being restored");
assert.equal(applied, 2);
assert.equal(staged.getState().result, "rolled-back");

staged.setState(rollbackState());
latest = { playbook: '["edit before undo"]' };
afterSave = () => { latest = { playbook: '["edit during snapshot"]' }; };
assert.equal(await staged.rollback(), false);
assert.equal(applied, 2, "undo never replaces a workspace changed while saving its safety snapshot");
assert.match(staged.getState().error, /changed while saving the undo snapshot/);

staged.setState(rollbackState());
afterSave = () => { sessionIdentity = "coach-b"; };
assert.equal(await staged.rollback(), false);
assert.equal(applied, 2, "an account switch during the undo snapshot prevents replacement");
assert.match(staged.getState().error, /team session changed/);
sessionIdentity = "coach-a";
afterSave = () => { throw new Error("snapshot unavailable"); };
staged.setState(rollbackState());
assert.equal(await staged.rollback(), false);
assert.equal(applied, 2, "undo cannot proceed without a safety snapshot");
assert.match(staged.getState().error, /snapshot unavailable/);

const records = Array.from({ length: 7 }, (_, index) => ({
  id: `snapshot-${index}`, createdAt: index, expiresAt: Date.now() + 60_000,
}));
const deleted = [];
const pruneRuntime = vm.createContext({
  MAX_SNAPSHOTS_PER_TEAM: 5,
  listAllSnapshots: async () => records,
  withStore: async (_mode, callback) => callback({ delete: (id) => { deleted.push(id); return id; } }),
  requestResult: async (value) => value,
});
const prune = vm.runInContext(`
  ${section(stagedSource, "  async function pruneSnapshots(", "  async function captureLocalWorkspace()")}
  pruneSnapshots
`, pruneRuntime);
await prune("team:a", ["snapshot-0", "snapshot-6"]);
assert.equal(deleted.length, 2, "retention remains bounded when protecting the undo target");
assert(!deleted.includes("snapshot-0"), "the older target survives pruning");
assert(!deleted.includes("snapshot-6"), "the newly created safety snapshot survives pruning");

console.log("✓ staged restore client contract passed");
