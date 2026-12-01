import assert from "node:assert/strict";
import {
  assertFreshRecoveryTestProject,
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
