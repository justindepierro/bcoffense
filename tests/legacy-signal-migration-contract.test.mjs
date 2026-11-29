import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const [route, signals] = await Promise.all([
  readFile(new URL("../functions/media/migrate-legacy-signal-manifests.js", import.meta.url), "utf8"),
  readFile(new URL("../js/signals.js", import.meta.url), "utf8"),
]);

assert.match(route, /getSessionFromRequest/, "legacy signal migration requires an authenticated session");
assert.match(route, /isAdmin\(session\)/, "only admins can start the legacy signal migration");
assert.match(route, /teamId !== primaryTeamId/, "legacy migration is scoped to the configured primary team");
assert.match(route, /await copyLegacyClip\(bucket/, "the shared copy verifies legacy bytes before the manifest changes");
assert.match(route, /await writeTeamClipManifest\(store, teamId, sig, copied, lease\)/, "the canonical manifest is the migration commit point");
assert.doesNotMatch(route, /\.delete\(/, "legacy migration never deletes recovery objects");
assert.match(signals, /_sigMigrateLegacySignalManifests/, "admin startup invokes bounded legacy signal migration");
assert.match(signals, /migrate-legacy-signal-manifests/, "client calls the dedicated canonical migration route");
assert.match(signals, /attempt < 8/, "client migration is bounded even when old media needs several batches");

const runtime = vm.createContext({
  window: {
    workspaceScope: { origin: { teamId: "team-a", seasonId: "new-season" } },
    workspaceTabCoordinator: {
      trackWorkspaceWriter() { throw new Error("Named seasons must not start legacy repair."); },
    },
  },
  _sigCanManage: () => true,
  isAdminUser: () => true,
});
const reconcileStart = signals.indexOf("async function reconcilePublishedSignalRecords()");
const reconcileEnd = signals.indexOf("// One-time server migration", reconcileStart);
const migrationStart = signals.indexOf("async function _sigMigrateLegacySignalManifests()");
const migrationEnd = signals.indexOf('document.addEventListener("workspace-tab-write-ready"', migrationStart);
assert(reconcileStart >= 0 && reconcileEnd > reconcileStart && migrationEnd > migrationStart);
vm.runInContext(signals.slice(reconcileStart, reconcileEnd) + signals.slice(migrationStart, migrationEnd), runtime);
assert.equal(await vm.runInContext("reconcilePublishedSignalRecords()", runtime), false);
assert.equal(await vm.runInContext("_sigMigrateLegacySignalManifests()", runtime), 0);

console.log("legacy signal migration contract passed");
