import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../js/storage.js", import.meta.url), "utf8");
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert(first >= 0 && last > first, `Missing storage section: ${start}`);
  return source.slice(first, last);
}

let transaction;
let lockLost = false;
let resumePaused = false;
let puts = 0;
function assertReady() {
  if (lockLost) {
    const error = new Error("tab lock lost");
    error.code = "BC_TAB_LOCK_LOST";
    throw error;
  }
  if (resumePaused) {
    const error = new Error("writes paused while the tab revalidates after resuming");
    error.code = "BC_TAB_LOCK_BUSY";
    throw error;
  }
}
const database = {
  transaction() {
    const request = {};
    transaction = {
      error: null,
      request,
      objectStore() {
        return { get() { return request; }, put() { puts += 1; return request; }, delete() { return request; } };
      },
      abort() { this.onabort(); },
    };
    return transaction;
  },
};
const errors = [];
const queued = [];
const values = new Map();
let user = { role: "coach", teamId: "team" };
const context = vm.createContext({
  _openPlaybookDB: async () => database,
  _idbGetPlaybook: async () => [{ id: "p1" }],
  _storageAssertWriteReady: assertReady,
  _localStorageKeyFor: (key) => key,
  _openPlayerReleaseDB: async () => database,
  _PB_STORE: "playbook",
  _PB_KEY: "current",
  _PLAYER_RELEASE_STORE: "releases",
  STORAGE_KEYS: { PLAYBOOK: "playbook", PLAYER_RELEASE_STATE: "release" },
  _lzsDecompress: (value) => value,
  safeJSONParse: (value, fallback) => {
    try { return JSON.parse(value); } catch { return fallback; }
  },
  getCurrentAuthUser: () => user,
  localStorage: {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => values.delete(key),
  },
  window: {
    workspaceTabCoordinator: {
      assertWorkspaceMutationReady: assertReady,
      trackWorkspaceWriter: (operation) => operation(assertReady),
    },
    queueCloudAutoPush: (...args) => queued.push(args),
  },
  console: { error: (...args) => errors.push(args), warn() {} },
  Blob,
  Date,
});
vm.runInContext(
  `${section("function _idbSetPlaybook(data,", "function _idbClearPlaybook(")}
   ${section("function _idbClearPlaybook(", "function _openPlayerReleaseDB()")}
   ${section("function _idbSetPlayerReleasePlaybook(recordKey, release,", "function _idbClearPlayerReleasePlaybooks(")}
   const manager = {
     get(key, fallback) { return key === "release" ? this.release || fallback : fallback; },
     set(key, data) { this.fallback = { key, data }; return true; },
     ${section("  setPlaybook(data, opts = {}) {", "  hasPlayerReleaseCache() {")}
   };
   globalThis.manager = manager;`,
  context,
);

async function startedWrite(options) {
  transaction = null;
  const promise = context.manager.setPlaybook([{ id: "p1" }], options);
  await Promise.resolve();
  assert(transaction, "write opened an IndexedDB transaction");
  return { promise, tx: transaction };
}

{
  values.set("playbook", JSON.stringify([{ id: "p1" }]));
  const { promise, tx } = await startedWrite();
  let settled = false;
  promise.then(() => { settled = true; });
  tx.request.onsuccess?.();
  await Promise.resolve();
  assert.equal(settled, false, "request success alone does not confirm the write");
  assert.equal(queued.length, 0);
  assert.equal(values.get("playbook"), JSON.stringify([{ id: "p1" }]), "legacy data remains until commit");
  tx.oncomplete();
  assert.equal(await promise, true);
  assert.equal(values.has("playbook"), false);
  assert.equal(queued.length, 1, "cloud sync is queued after commit");
}

{
  values.set("playbook", JSON.stringify([{ id: "other-tab" }]));
  const { promise, tx } = await startedWrite();
  tx.oncomplete();
  assert.equal(await promise, true);
  assert.equal(values.get("playbook"), JSON.stringify([{ id: "other-tab" }]),
    "a successful save preserves a different legacy playbook");
}

{
  values.set("playbook", JSON.stringify([{ id: "p1" }]));
  context._idbGetPlaybook = async () => [{ id: "another-committed-value" }];
  const { promise, tx } = await startedWrite();
  tx.oncomplete();
  assert.equal(await promise, true);
  assert.equal(values.get("playbook"), JSON.stringify([{ id: "p1" }]),
    "cleanup compares against IndexedDB, not a possibly mutated in-memory array");
  context._idbGetPlaybook = async () => { throw new Error("readback unavailable"); };
  const next = await startedWrite();
  next.tx.oncomplete();
  assert.equal(await next.promise, true, "failed cleanup verification does not undo a committed save");
  assert.equal(values.get("playbook"), JSON.stringify([{ id: "p1" }]),
    "an unverifiable legacy copy remains available");
  context._idbGetPlaybook = async () => [{ id: "p1" }];
}

{
  values.set("playbook", "legacy");
  const { promise, tx } = await startedWrite();
  tx.request.onsuccess?.();
  tx.error = new Error("transaction aborted");
  tx.onabort();
  assert.equal(await promise, false, "an abort after request success is not reported as durable");
  assert.equal(context.manager.fallback.key, "playbook");
  assert.equal(values.get("playbook"), "legacy", "an abort does not discard the legacy copy");
  assert.equal(queued.length, 4, "aborted transactions do not queue an IndexedDB success");
  assert.equal(errors.length, 1);
}

{
  transaction = null;
  const clear = vm.runInContext("_idbClearPlaybook()", context);
  await Promise.resolve();
  let settled = false;
  clear.then(() => { settled = true; }, () => { settled = true; });
  transaction.request.onsuccess?.();
  await Promise.resolve();
  assert.equal(settled, false, "clear does not report success before commit");
  transaction.error = new Error("clear aborted");
  transaction.onabort();
  await assert.rejects(clear, /clear aborted/);
}

{
  transaction = null;
  const migration = vm.runInContext("_idbMigrateLegacyPlaybook([{ id: 'legacy' }])", context);
  await Promise.resolve();
  let settled = false;
  migration.then(() => { settled = true; }, () => { settled = true; });
  transaction.request.onsuccess();
  await Promise.resolve();
  assert.equal(settled, false, "migration does not report success before commit");
  transaction.error = new Error("migration aborted");
  transaction.onabort();
  await assert.rejects(migration, /migration aborted/);
}

{
  user = { role: "player", teamId: "team" };
  context.manager.release = {
    schema: "bcoffense.player-release/v1",
    teamId: "team",
    releaseKey: "release-key",
    revision: "revision",
  };
  const { promise, tx } = await startedWrite({ preservePlayerRelease: true });
  tx.request.onsuccess?.();
  tx.onabort();
  assert.equal(await promise, false, "a player release abort is visible to an awaiting caller");
  assert.equal(errors.length, 2);
}

{
  const { promise, tx } = await startedWrite({ preservePlayerRelease: true });
  tx.oncomplete();
  assert.equal(await promise, true, "player release writes also report committed transactions");
}

{
  user = { role: "coach", teamId: "team" };
  transaction = null;
  const promise = context.manager.setPlaybook([{ id: "p1" }]);
  lockLost = true;
  await assert.rejects(promise, (error) => error.code === "BC_TAB_LOCK_LOST");
  assert.equal(transaction, null, "loss before database open prevents a new write transaction");
  lockLost = false;
}

{
  const before = puts;
  const { promise, tx } = await startedWrite({ expectedPlaybookJson: "null" });
  lockLost = true;
  tx.request.onsuccess();
  await assert.rejects(promise, (error) => error.code === "BC_TAB_LOCK_LOST");
  assert.equal(puts, before, "loss before the guarded transaction's put aborts the transaction");
  lockLost = false;
}

for (const outcome of ["commit", "abort"]) {
  values.set("playbook", JSON.stringify([{ id: "p1" }]));
  context.manager.fallback = null;
  const count = queued.length;
  const { promise, tx } = await startedWrite();
  lockLost = true;
  if (outcome === "commit") tx.oncomplete();
  else { tx.error = new Error("aborted"); tx.onabort(); }
  await assert.rejects(promise, (error) => error.code === "BC_TAB_LOCK_LOST");
  assert.equal(queued.length, count, "loss stops post-commit cloud queueing");
  assert.equal(context.manager.fallback, null, "loss cannot trigger a fallback write");
  assert.equal(values.get("playbook"), JSON.stringify([{ id: "p1" }]), "loss preserves the legacy copy");
  lockLost = false;
}

{
  // An iOS resume pauses writes while the lock revalidates. A write that
  // already committed must still queue its publish, or a later team pull
  // could replace an edit that never reached the team.
  values.set("playbook", JSON.stringify([{ id: "p1" }]));
  const count = queued.length;
  const { promise, tx } = await startedWrite();
  resumePaused = true;
  tx.oncomplete();
  await assert.rejects(promise, (error) => error.code === "BC_TAB_LOCK_BUSY");
  assert.equal(queued.length, count + 1, "a committed edit queues its publish during a resume pause");
  resumePaused = false;
}

{
  values.set("playbook", JSON.stringify([{ id: "p1" }]));
  let finishRead;
  context._idbGetPlaybook = () => new Promise((resolve) => { finishRead = resolve; });
  const { promise, tx } = await startedWrite();
  tx.oncomplete();
  for (let i = 0; i < 10 && !finishRead; i++) await Promise.resolve();
  assert.equal(typeof finishRead, "function");
  lockLost = true;
  finishRead([{ id: "p1" }]);
  await assert.rejects(promise, (error) => error.code === "BC_TAB_LOCK_LOST");
  assert.equal(values.get("playbook"), JSON.stringify([{ id: "p1" }]),
    "loss during legacy verification preserves the old copy");
  context._idbGetPlaybook = async () => [{ id: "p1" }];
  lockLost = false;
}

{
  user = { role: "player", teamId: "team" };
  const before = puts;
  const { promise, tx } = await startedWrite({ preservePlayerRelease: true, expectedPlaybookJson: "[]" });
  lockLost = true;
  tx.request.onsuccess();
  await assert.rejects(promise, (error) => error.code === "BC_TAB_LOCK_LOST");
  assert.equal(puts, before, "loss before player normalization's put aborts the transaction");
  lockLost = false;
}

console.log("playbook storage transaction: all assertions passed");
