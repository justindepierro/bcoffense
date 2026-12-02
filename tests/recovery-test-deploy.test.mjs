import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPilotRecoverySource,
  assertReleaseUpdateSource,
  assertPopulatedPilotState,
  assertUpdateChanges,
  checkRecoveryTestUpdate,
  deployRecoveryTest,
  fingerprintPackage,
} from "../scripts/recovery-test-deploy.mjs";
import { RECOVERY_TEST } from "../scripts/recovery-test-isolation.mjs";

const pilotSource = `
return origin === "https://bcoffense-recovery-test.pages.dev";
if (_csIndexRecoveryPilotEnabled()) return _csRecoverCallSheetIndexCardProtected();
`;
assertPilotRecoverySource(pilotSource);
assert.throws(() => assertPilotRecoverySource(pilotSource.replace("bcoffense-recovery-test.pages.dev", "bcoffense.pages.dev")));
assert.throws(() => assertPilotRecoverySource("function recoverCallSheetIndexCard() { showToast('paused'); }"));
const releaseCloudSource = "async function protectedIndexCardRecovery() {} const recoveryAttemptId = '';";
assertReleaseUpdateSource(pilotSource, releaseCloudSource);
for (const control of ["testCallSheetIndexCardRevision", "testCallSheetIndexCardRecovery", "pilotMode"]) {
  assert.throws(() => assertReleaseUpdateSource(`${pilotSource}\n${control}`, releaseCloudSource));
}
for (const control of ["recoveryPilotPublishPause", "recoveryPilotControlAllowed", "pilotMode"]) {
  assert.throws(() => assertReleaseUpdateSource(pilotSource, `${releaseCloudSource}\n${control}`));
}
assert.throws(() => assertReleaseUpdateSource(pilotSource, "async function protectedIndexCardRecovery() {}"));
assert.throws(() => assertReleaseUpdateSource(pilotSource, "const recoveryAttemptId = '';"));

const commit = "a".repeat(40);
const order = [
  "checkCandidate", "checkProjectAndResources", "preparePackage", "checkSchemaAndTeam",
  "runQualityGate", "checkCandidate", "checkProjectAndResources", "checkSchemaAndTeam",
  "deploy", "verifyDeployment",
];
function steps(failAt = -1) {
  const calls = [];
  const handlers = {};
  for (const name of new Set(order)) {
    handlers[name] = (...args) => {
      calls.push(name);
      if (calls.length - 1 === failAt) throw new Error("preflight failed");
      if (["preparePackage", "deploy", "verifyDeployment"].includes(name) ||
          (name === "checkCandidate" && args.length)) assert.equal(args[0], commit);
      if (name === "checkCandidate") return commit;
    };
  }
  return { calls, handlers };
}
const successful = steps();
await deployRecoveryTest(successful.handlers);
assert.deepStrictEqual(successful.calls, order);
for (let index = 0; index < order.indexOf("deploy"); index++) {
  const failing = steps(index);
  await assert.rejects(() => deployRecoveryTest(failing.handlers), /preflight failed/);
  assert.ok(!failing.calls.includes("deploy"));
}
const unverified = steps(order.indexOf("verifyDeployment"));
await assert.rejects(() => deployRecoveryTest(unverified.handlers), /preflight failed/);
assert.ok(unverified.calls.includes("deploy"));

assertUpdateChanges(["M", "js/callsheet-index-cards.js", "M", "js/cloud-sync.js", "M", "tests/specs/35-pending-workspace-ledger.spec.js", "M", "tests/pending-workspace-ledger-transaction-contract.test.mjs", "M", "tests/season-transition-transaction.test.mjs", "M", "scripts/recovery-test-schema.mjs", "M", "sw.js", "M", "index.html"]);
for (const changes of [[], ["M", "functions/auth/players.js"], ["A", "migrations/0044.sql"],
  ["M", "js/storage.js"], ["M", "js/callsheet-index-cards.js", "M", "css/layout.css"],
  ["D", "js/callsheet-index-cards.js"], ["M"]]) {
  assert.throws(() => assertUpdateChanges(changes));
}
const packageDirectory = mkdtempSync(join(tmpdir(), "recovery-package-test-"));
try {
  mkdirSync(join(packageDirectory, "public"));
  mkdirSync(join(packageDirectory, "functions"));
  writeFileSync(join(packageDirectory, "wrangler.json"), "{}");
  writeFileSync(join(packageDirectory, "public", "index.html"), "before");
  const before = fingerprintPackage(packageDirectory);
  writeFileSync(join(packageDirectory, "public", "index.html"), "after");
  assert.notEqual(fingerprintPackage(packageDirectory), before);
  symlinkSync("index.html", join(packageDirectory, "public", "link"));
  assert.throws(() => fingerprintPackage(packageDirectory), /unexpected file type/);
} finally {
  rmSync(packageDirectory, { recursive: true, force: true });
}
const teams = [{ id: RECOVERY_TEST.teamId }];
const settings = [{ setting_value: RECOVERY_TEST.teamId }];
const heads = [{ workspace_revision: "workspace-1", player_release_revision: "release-1" }];
const users = [{ count: 4 }];
const pilotState = assertPopulatedPilotState(teams, settings, heads, heads, users);
assert.equal(pilotState.userCount, 4);
for (const [t, s, w, r, u] of [
  [[{ id: "another-team" }], settings, heads, heads, users],
  [teams, [{ setting_value: "another-team" }], heads, heads, users],
  [teams, settings, [], heads, users],
  [teams, settings, heads, [{ ...heads[0], player_release_revision: "other" }], users],
  [teams, settings, heads, heads, [{ count: -1 }]],
]) assert.throws(() => assertPopulatedPilotState(t, s, w, r, u));

const updateOrder = [
  "checkCandidate", "checkProjectAndResources", "preparePackage", "checkSchemaAndTeam",
  "runQualityGate", "checkCandidate", "checkSchemaAndTeam", "checkProjectAndResources",
  "checkCandidate", "checkPackage", "deploy", "verifyDeployment", "checkSchemaAndTeam",
];
function updateSteps(failAt = -1, changed = "") {
  const calls = [];
  let projectChecks = 0;
  let stateChecks = 0;
  const handlers = {};
  for (const name of new Set(updateOrder)) {
    handlers[name] = (...args) => {
      calls.push(name);
      if (calls.length - 1 === failAt) throw new Error("update check failed");
      if (name === "checkCandidate") {
        if (args.length) assert.equal(args[0], commit);
        return commit;
      }
      if (name === "checkProjectAndResources") {
        projectChecks++;
        if (changed === "missing-deployment") return "";
        return changed === "deployment" && projectChecks > 1 ? "other-deployment" : "pilot-deployment";
      }
      if (name === "checkSchemaAndTeam") {
        stateChecks++;
        if (changed === "head" && stateChecks > 1) {
          return { ...pilotState, workspace: { ...pilotState.workspace, workspace_revision: "other" } };
        }
        return changed === "post-account" && stateChecks > 2 ? { ...pilotState, userCount: 5 } : pilotState;
      }
      if (["preparePackage", "deploy", "verifyDeployment"].includes(name)) assert.equal(args[0], commit);
      if (name === "verifyDeployment") assert.equal(args[1], "pilot-deployment");
    };
  }
  return { calls, handlers };
}
const checkOnly = updateSteps();
await checkRecoveryTestUpdate(checkOnly.handlers);
assert.deepStrictEqual(checkOnly.calls, updateOrder.slice(0, updateOrder.indexOf("deploy")));
const update = updateSteps();
await checkRecoveryTestUpdate(update.handlers, true);
assert.deepStrictEqual(update.calls, updateOrder);
for (let index = 0; index < updateOrder.indexOf("deploy"); index++) {
  const failing = updateSteps(index);
  await assert.rejects(() => checkRecoveryTestUpdate(failing.handlers, true), /update check failed/);
  assert.ok(!failing.calls.includes("deploy"));
}
for (const change of ["head", "deployment", "missing-deployment"]) {
  const failing = updateSteps(-1, change);
  await assert.rejects(() => checkRecoveryTestUpdate(failing.handlers, true));
  assert.ok(!failing.calls.includes("deploy"));
}
const unverifiedUpdate = updateSteps(updateOrder.indexOf("verifyDeployment"));
await assert.rejects(() => checkRecoveryTestUpdate(unverifiedUpdate.handlers, true), /update check failed/);
assert.ok(unverifiedUpdate.calls.includes("deploy"));
const changedAfterUpload = updateSteps(-1, "post-account");
await assert.rejects(() => checkRecoveryTestUpdate(changedAfterUpload.handlers, true), /account count changed/);
assert.ok(changedAfterUpload.calls.includes("deploy"));
console.log("recovery test deployment guard passed");
