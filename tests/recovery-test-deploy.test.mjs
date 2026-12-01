import assert from "node:assert/strict";
import { assertPilotRecoverySource, deployRecoveryTest } from "../scripts/recovery-test-deploy.mjs";

const pilotSource = `
return origin === "https://bcoffense-recovery-test.pages.dev";
if (_csIndexRecoveryPilotEnabled()) return _csRecoverCallSheetIndexCardProtected();
`;
assertPilotRecoverySource(pilotSource);
assert.throws(() => assertPilotRecoverySource(pilotSource.replace("bcoffense-recovery-test.pages.dev", "bcoffense.pages.dev")));
assert.throws(() => assertPilotRecoverySource("function recoverCallSheetIndexCard() { showToast('paused'); }"));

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
console.log("recovery test deployment guard passed");
