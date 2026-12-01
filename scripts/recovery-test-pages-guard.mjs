import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { RECOVERY_TEST } from "./recovery-test-isolation.mjs";

const METADATA_FIELDS = new Set([
  "always_use_latest_compatibility_date",
  "build_image_major_version",
  "compatibility_date",
  "compatibility_flags",
  "fail_open",
  "limits",
  "placement",
  "usage_model",
  "wrangler_config_hash",
]);
const BINDING_FIELDS = new Set([
  "ai_bindings",
  "analytics_engine_datasets",
  "browsers",
  "d1_databases",
  "durable_object_namespaces",
  "env_vars",
  "hyperdrive_bindings",
  "kv_namespaces",
  "mtls_certificates",
  "queue_producers",
  "r2_buckets",
  "services",
  "vectorize_bindings",
]);
const MAX_PROJECT_BYTES = 2 * 1024 * 1024;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertFreshEnvironment(environment) {
  assert.ok(isRecord(environment), "Pages environment configuration is missing");
  for (const [field, value] of Object.entries(environment)) {
    assert.ok(METADATA_FIELDS.has(field) || BINDING_FIELDS.has(field),
      "Pages environment contains an unrecognized configuration field");
    if (BINDING_FIELDS.has(field)) {
      assert.ok(value == null || (isRecord(value) && Object.keys(value).length === 0),
        "Pages environment contains a binding or secret");
    }
  }
}

export function assertFreshRecoveryTestProject(project) {
  assert.ok(isRecord(project), "Invalid Pages project response");
  assert.ok(typeof project.id === "string" && project.id.length > 0, "Pages project ID is missing");
  assert.ok(project.name === RECOVERY_TEST.project, "Unexpected Pages project");
  assert.ok(project.production_branch === "staging", "Unexpected Pages production branch");
  assert.ok(project.source == null, "Pages project must not have a Git integration");
  assert.ok(Array.isArray(project.domains) && project.domains.length === 1 &&
    project.domains[0] === `${RECOVERY_TEST.project}.pages.dev`,
  "Unexpected Pages project domains");
  assert.ok(project.canonical_deployment == null && project.latest_deployment == null,
    "Pages project already has a deployment");
  assert.ok(isRecord(project.deployment_configs) &&
    Object.keys(project.deployment_configs).length === 2 &&
    Object.hasOwn(project.deployment_configs, "preview") &&
    Object.hasOwn(project.deployment_configs, "production"),
  "Unexpected Pages environments");
  assertFreshEnvironment(project.deployment_configs.preview);
  assertFreshEnvironment(project.deployment_configs.production);
}

export function readWranglerBearerToken(run = spawnSync) {
  const result = run("wrangler", ["auth", "token", "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: RECOVERY_TEST.accountId,
      NO_COLOR: "1",
      WRANGLER_LOG: "log",
      WRANGLER_WRITE_LOGS: "false",
      WRANGLER_SEND_METRICS: "false",
    },
  });
  if (result.error || result.status !== 0) {
    throw new Error("Could not obtain Wrangler credentials. Check the Wrangler login and try again.");
  }
  let credentials;
  try {
    credentials = JSON.parse(result.stdout);
  } catch {
    throw new Error("Wrangler returned invalid credential metadata.");
  }
  assert.ok(isRecord(credentials) && ["oauth", "api_token"].includes(credentials.type) &&
    typeof credentials.token === "string" && credentials.token.trim(),
  "Wrangler must provide an OAuth or API bearer token");
  return credentials.token;
}

export async function fetchRecoveryTestProject(token, fetchImpl = fetch) {
  assert.ok(typeof token === "string" && token.trim(), "A Cloudflare API token is required");
  const url = `https://api.cloudflare.com/client/v4/accounts/${RECOVERY_TEST.accountId}/pages/projects/${RECOVERY_TEST.project}`;
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, `Cloudflare Pages project request failed (HTTP ${response.status})`);
  assert.ok(response.body, "Cloudflare Pages API returned an empty response");
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    assert.ok(length <= MAX_PROJECT_BYTES, "Cloudflare Pages API response is too large");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Cloudflare Pages API returned invalid JSON");
  }
  assert.ok(isRecord(body) && body.success === true && isRecord(body.result),
    "Cloudflare Pages API did not return a project");
  return body.result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== "--verify-fresh") {
    console.error("Usage: node scripts/recovery-test-pages-guard.mjs --verify-fresh");
    process.exitCode = 2;
  } else {
    const project = await fetchRecoveryTestProject(readWranglerBearerToken());
    assertFreshRecoveryTestProject(project);
    console.log("Both test Pages environments have no bindings or secrets, and the staging branch and project identity match. No changes were made.");
  }
}
