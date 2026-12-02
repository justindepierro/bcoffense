import assert from "node:assert/strict";
import { assertCandidateState, initializeRecoveryTestSchema } from "../scripts/recovery-test-schema.mjs";

const candidate = {
  branch: "recovery-pilot-local",
  clean: true,
  baseIsAncestor: true,
  commit: "a".repeat(40),
};
assertCandidateState(candidate);
assertCandidateState({ ...candidate, branch: "recovery-release-local" }, "recovery-release-local");
assert.throws(() => assertCandidateState(candidate, "recovery-release-local"));
for (const change of [
  { branch: "main" },
  { clean: false },
  { baseIsAncestor: false },
  { commit: "invalid" },
  { commit: "842fde057f65ca868e82b56d33bb662a53c58ebd" },
]) {
  assert.throws(() => assertCandidateState({ ...candidate, ...change }));
}

const order = [
  "checkCandidate", "testSchema", "checkCandidate", "checkProject",
  "checkResourcesAndEmptyState", "checkCandidate", "applyMigrations", "verifySchema",
];
function steps(failAt = -1) {
  const calls = [];
  const handlers = {};
  for (const name of new Set(order)) {
    handlers[name] = (...args) => {
      calls.push(name);
      if (calls.length - 1 === failAt) throw new Error("preflight failed");
      if (name === "checkCandidate") {
        if (args.length) assert.equal(args[0], candidate.commit);
        return candidate.commit;
      }
      if (name === "applyMigrations") assert.equal(args[0], candidate.commit);
    };
  }
  return { calls, handlers };
}
const successful = steps();
await initializeRecoveryTestSchema(successful.handlers);
assert.deepStrictEqual(successful.calls, order);
for (let index = 0; index < order.indexOf("applyMigrations"); index++) {
  const failing = steps(index);
  await assert.rejects(() => initializeRecoveryTestSchema(failing.handlers), /preflight failed/);
  assert.ok(!failing.calls.includes("applyMigrations"));
}
console.log("recovery test schema initialization guard passed");
