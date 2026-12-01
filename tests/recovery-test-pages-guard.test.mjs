import assert from "node:assert/strict";
import {
  assertFreshRecoveryTestProject,
  assertReadyRecoveryTestProject,
  assertDeployedRecoveryTestProject,
  inspectRecoveryTestCredentials,
  fetchRecoveryTestProject,
  readWranglerBearerToken,
} from "../scripts/recovery-test-pages-guard.mjs";
import { RECOVERY_TEST } from "../scripts/recovery-test-isolation.mjs";

const project = {
  id: "test-project-id",
  name: RECOVERY_TEST.project,
  production_branch: "staging",
  source: null,
  domains: [`${RECOVERY_TEST.project}.pages.dev`],
  canonical_deployment: null,
  latest_deployment: null,
  deployment_configs: {
    preview: { compatibility_date: "2026-05-17", env_vars: {} },
    production: { compatibility_date: "2026-05-17", d1_databases: {} },
  },
};
assertFreshRecoveryTestProject(project);
for (const mutate of [
  (value) => { value.name = "bcoffense"; },
  (value) => { value.production_branch = "main"; },
  (value) => { value.source = { type: "github" }; },
  (value) => { value.domains.push("bcoffense.com"); },
  (value) => { value.latest_deployment = {}; },
  (value) => { delete value.deployment_configs.preview; },
  (value) => { value.deployment_configs.preview.env_vars = { SECRET: { type: "secret_text" } }; },
  (value) => { value.deployment_configs.production.d1_databases = { DB: { id: "production" } }; },
  (value) => { value.deployment_configs.preview.browsers = { BROWSER: {} }; },
  (value) => { value.deployment_configs.preview.hyperdrive_bindings = { HYPERDRIVE: { id: "other" } }; },
  (value) => { value.deployment_configs.preview.future_binding = {}; },
]) {
  const changed = structuredClone(project);
  mutate(changed);
  assert.throws(() => assertFreshRecoveryTestProject(changed));
}

const ready = structuredClone(project);
ready.deployment_configs.production.env_vars = {
  AUTH_SESSION_SECRET: { type: "secret_text" },
  AUTH_ADMIN_PASSWORD_SHA256: { type: "secret_text" },
};
assertReadyRecoveryTestProject(ready);
assert.deepStrictEqual(inspectRecoveryTestCredentials(project), { admin: false, session: false });
assert.deepStrictEqual(inspectRecoveryTestCredentials(ready), { admin: true, session: true });
const partiallyReady = structuredClone(ready);
delete partiallyReady.deployment_configs.production.env_vars.AUTH_SESSION_SECRET;
assert.deepStrictEqual(inspectRecoveryTestCredentials(partiallyReady), { admin: true, session: false });
for (const mutate of [
  (value) => { value.deployment_configs.production.env_vars.OTHER = { type: "secret_text" }; },
  (value) => { value.deployment_configs.production.env_vars.AUTH_SESSION_SECRET.type = "plain_text"; },
  (value) => { value.deployment_configs.production.services = { OTHER: { service: "bcoffense" } }; },
  (value) => { value.latest_deployment = {}; },
]) {
  const changed = structuredClone(ready);
  mutate(changed);
  assert.throws(() => inspectRecoveryTestCredentials(changed));
}
assert.throws(() => assertFreshRecoveryTestProject(ready));
for (const mutate of [
  (value) => { delete value.deployment_configs.production.env_vars.AUTH_SESSION_SECRET; },
  (value) => { value.deployment_configs.production.env_vars.OTHER = { type: "secret_text" }; },
  (value) => { value.deployment_configs.production.env_vars.AUTH_SESSION_SECRET.type = "plain_text"; },
  (value) => { value.deployment_configs.preview.services = { OTHER: { service: "bcoffense" } }; },
]) {
  const changed = structuredClone(ready);
  mutate(changed);
  assert.throws(() => assertReadyRecoveryTestProject(changed));
}
const commit = "a".repeat(40);
const deployed = structuredClone(ready);
deployed.canonical_deployment = {
  id: "deployment",
  environment: "production",
  uses_functions: true,
  latest_stage: { status: "success" },
  deployment_trigger: { metadata: { branch: "staging", commit_hash: commit, commit_dirty: false } },
};
deployed.latest_deployment = { id: "deployment" };
Object.assign(deployed.deployment_configs.production, {
  env_vars: {
    ...deployed.deployment_configs.production.env_vars,
    AUTH_PRIMARY_TEAM_ID: { type: "plain_text", value: RECOVERY_TEST.teamId },
    AUTH_LEGACY_STATIC_PLAYER_ENABLED: { type: "plain_text", value: "false" },
  },
  d1_databases: { DB: { id: RECOVERY_TEST.databaseId } },
  kv_namespaces: { SYNC_KV: { namespace_id: RECOVERY_TEST.kvId } },
  r2_buckets: { CLIPS: { name: RECOVERY_TEST.bucket } },
});
assertDeployedRecoveryTestProject(deployed, commit);
for (const mutate of [
  (value) => { value.canonical_deployment.deployment_trigger.metadata.commit_hash = "b".repeat(40); },
  (value) => { value.canonical_deployment.latest_stage.status = "failure"; },
  (value) => { value.canonical_deployment.uses_functions = false; },
  (value) => { value.latest_deployment.id = "different"; },
  (value) => { value.deployment_configs.production.d1_databases.DB.id = "production"; },
  (value) => { value.deployment_configs.production.kv_namespaces.SYNC_KV.namespace_id = "production"; },
  (value) => { value.deployment_configs.production.r2_buckets.CLIPS.name = "bcoffense-clips"; },
  (value) => { value.deployment_configs.production.r2_buckets.CLIPS.jurisdiction = "eu"; },
  (value) => { value.deployment_configs.production.env_vars.AUTH_PRIMARY_TEAM_ID.value = "real-team"; },
  (value) => { value.deployment_configs.preview.d1_databases = { DB: { id: "production" } }; },
]) {
  const changed = structuredClone(deployed);
  mutate(changed);
  assert.throws(() => assertDeployedRecoveryTestProject(changed, commit));
}

assert.equal(readWranglerBearerToken((command, args, options) => {
  assert.equal(command, "wrangler");
  assert.deepEqual(args, ["auth", "token", "--json"]);
  assert.equal(options.env.WRANGLER_WRITE_LOGS, "false");
  assert.equal(options.env.CLOUDFLARE_ACCOUNT_ID, RECOVERY_TEST.accountId);
  return { status: 0, stdout: JSON.stringify({ type: "oauth", token: "test-token" }) };
}), "test-token");
assert.throws(() => readWranglerBearerToken(() => ({ status: 1, stderr: "private" })),
  (error) => !error.message.includes("private"));
assert.throws(() => readWranglerBearerToken(() => ({ status: 0, stdout: "private invalid JSON" })),
  (error) => !error.message.includes("private"));
assert.throws(() => readWranglerBearerToken(() => ({
  status: 0, stdout: JSON.stringify({ type: "api_key", key: "private" }),
})), /bearer token/);

let request;
const received = await fetchRecoveryTestProject("test-token", async (url, options) => {
  request = { url, options };
  return new Response(JSON.stringify({ success: true, result: project }));
});
assertFreshRecoveryTestProject(received);
assert.equal(request.url, `https://api.cloudflare.com/client/v4/accounts/${RECOVERY_TEST.accountId}/pages/projects/${RECOVERY_TEST.project}`);
assert.equal(request.options.redirect, "error");
assert.equal(request.options.headers.Authorization, "Bearer test-token");
await assert.rejects(() => fetchRecoveryTestProject("", async () => {
  throw new Error("must not request");
}));
await assert.rejects(() => fetchRecoveryTestProject("test-token", async () =>
  new Response("do not expose this response", { status: 403 })), /HTTP 403/);
await assert.rejects(() => fetchRecoveryTestProject("test-token", async () =>
  new Response("sensitive malformed response")), (error) =>
  error.message === "Cloudflare Pages API returned invalid JSON");
await assert.rejects(() => fetchRecoveryTestProject("test-token", async () =>
  new Response(JSON.stringify({ success: false }))), /did not return a project/);
console.log("recovery test Pages API guard passed");
