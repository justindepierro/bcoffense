import assert from "node:assert/strict";
import { setupRecoveryCredential, writeRecoverySecret } from "../scripts/recovery-test-credentials.mjs";
import { RECOVERY_TEST } from "../scripts/recovery-test-isolation.mjs";

function mockSteps(initial = { admin: false, session: false }) {
  let state = { ...initial };
  const calls = [];
  return {
    calls,
    checkCandidate(expected) { calls.push("candidate"); if (expected) assert.equal(expected, "commit"); return "commit"; },
    checkResources() { calls.push("resources"); },
    readProject() { calls.push("project"); return { ...state }; },
    checkSchemaAndTeam(commit) { calls.push("schema"); assert.equal(commit, "commit"); },
    writeSecret(name, kind) { calls.push(name); state[kind] = true; },
  };
}

const check = mockSteps();
assert.deepStrictEqual(await setupRecoveryCredential(check, "check"), { admin: false, session: false });
assert.deepStrictEqual(check.calls, ["candidate", "resources", "project", "schema"]);
const admin = mockSteps();
assert.deepStrictEqual(await setupRecoveryCredential(admin, "admin"), { admin: true, session: false });
const session = mockSteps({ admin: true, session: false });
assert.deepStrictEqual(await setupRecoveryCredential(session, "session"), { admin: true, session: true });
assert.ok(session.calls.includes("AUTH_SESSION_SECRET"));
await assert.rejects(() => setupRecoveryCredential(session, "admin"), /already exists/);
const failure = mockSteps();
failure.checkSchemaAndTeam = () => { throw new Error("not isolated"); };
await assert.rejects(() => setupRecoveryCredential(failure, "admin"), /not isolated/);
assert.ok(!failure.calls.includes("AUTH_ADMIN_PASSWORD_SHA256"));
const changed = mockSteps();
let reads = 0;
changed.readProject = () => ({ admin: ++reads > 1, session: false });
await assert.rejects(() => setupRecoveryCredential(changed, "session"), /changed during preflight/);
assert.ok(!changed.calls.includes("AUTH_SESSION_SECRET"));

writeRecoverySecret("AUTH_SESSION_SECRET", "private-test-value", "/tmp/test", (command, args, options) => {
  assert.equal(command, "wrangler");
  assert.deepStrictEqual(args, ["pages", "secret", "put", "AUTH_SESSION_SECRET", "--project-name", RECOVERY_TEST.project]);
  assert.equal(options.input, "private-test-value");
  assert.ok(!args.includes(options.input));
  assert.equal(options.cwd, "/tmp/test");
  assert.equal(options.env.CLOUDFLARE_ACCOUNT_ID, RECOVERY_TEST.accountId);
  assert.equal(options.env.WRANGLER_WRITE_LOGS, "false");
  return { status: 0 };
});
assert.throws(() => writeRecoverySecret("AUTH_SESSION_SECRET", "private-test-value", "/tmp/test",
  () => ({ status: 1, stderr: "private-test-value" })), (error) =>
  !error.message.includes("private-test-value"));
assert.throws(() => writeRecoverySecret("OTHER", "value", "/tmp/test", () => {
  throw new Error("must not run");
}), /Unexpected test secret/);
console.log("recovery test credential guard passed");
