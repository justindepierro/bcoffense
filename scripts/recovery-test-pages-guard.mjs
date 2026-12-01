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

const REQUIRED_SECRETS = ["AUTH_ADMIN_PASSWORD_SHA256", "AUTH_SESSION_SECRET"];

function assertEnvironment(environment, expectedBindings = {}) {
  assert.ok(isRecord(environment), "Pages environment configuration is missing");
  for (const [field, expected] of Object.entries(expectedBindings)) {
    const actual = environment[field];
    assert.ok(isRecord(actual) && Object.keys(actual).length === Object.keys(expected).length,
      "Pages environment is missing required bindings");
    for (const [name, validate] of Object.entries(expected)) {
      assert.ok(Object.hasOwn(actual, name) && validate(actual[name]),
        "Pages environment has an unexpected binding");
    }
  }
  for (const [field, value] of Object.entries(environment)) {
    assert.ok(METADATA_FIELDS.has(field) || BINDING_FIELDS.has(field),
      "Pages environment contains an unrecognized configuration field");
    if (BINDING_FIELDS.has(field) && !Object.hasOwn(expectedBindings, field)) {
      assert.ok(value == null || (isRecord(value) && Object.keys(value).length === 0),
        "Pages environment contains a binding or secret");
    }
  }
}

function assertProjectIdentity(project) {
  assert.ok(isRecord(project), "Invalid Pages project response");
  assert.ok(typeof project.id === "string" && project.id.length > 0, "Pages project ID is missing");
  assert.ok(project.name === RECOVERY_TEST.project, "Unexpected Pages project");
  assert.ok(project.production_branch === "staging", "Unexpected Pages production branch");
  assert.ok(project.source == null, "Pages project must not have a Git integration");
  assert.ok(Array.isArray(project.domains) && project.domains.length === 1 &&
    project.domains[0] === `${RECOVERY_TEST.project}.pages.dev`,
  "Unexpected Pages project domains");
  assert.ok(isRecord(project.deployment_configs) &&
    Object.keys(project.deployment_configs).length === 2 &&
    Object.hasOwn(project.deployment_configs, "preview") &&
    Object.hasOwn(project.deployment_configs, "production"),
  "Unexpected Pages environments");
  assertEnvironment(project.deployment_configs.preview);
}

function assertNoDeployments(project) {
  assert.ok(project.canonical_deployment == null && project.latest_deployment == null,
    "Pages project already has a deployment");
}

function secretBindings() {
  return Object.fromEntries(REQUIRED_SECRETS.map((name) =>
    [name, (value) => isRecord(value) && value.type === "secret_text"]));
}

export function assertFreshRecoveryTestProject(project) {
  assertProjectIdentity(project);
  assertNoDeployments(project);
  assertEnvironment(project.deployment_configs.production);
}

export function assertReadyRecoveryTestProject(project) {
  assertProjectIdentity(project);
  assertNoDeployments(project);
  assertEnvironment(project.deployment_configs.production, { env_vars: secretBindings() });
}

export function inspectRecoveryTestCredentials(project) {
  assertProjectIdentity(project);
  assertNoDeployments(project);
  const variables = project.deployment_configs.production.env_vars;
  assert.ok(variables == null || isRecord(variables), "Invalid test credential metadata");
  const names = Object.keys(variables || {});
  assert.ok(names.every((name) => REQUIRED_SECRETS.includes(name)),
    "Unexpected test project credential");
  const expected = Object.fromEntries(names.map((name) => [name, secretBindings()[name]]));
  assertEnvironment(project.deployment_configs.production, names.length ? { env_vars: expected } : {});
  return {
    admin: names.includes("AUTH_ADMIN_PASSWORD_SHA256"),
    session: names.includes("AUTH_SESSION_SECRET"),
  };
}

export function assertDeployedRecoveryTestProject(project, commit) {
  assertProjectIdentity(project);
  assert.ok(/^[a-f0-9]{40}$/.test(commit), "Invalid deployed candidate commit");
  const deployment = project.canonical_deployment;
  assert.ok(isRecord(deployment) && deployment.id &&
    project.latest_deployment?.id === deployment.id &&
    deployment.environment === "production" &&
    deployment.uses_functions === true &&
    deployment.latest_stage?.status === "success" &&
    deployment.deployment_trigger?.metadata?.branch === "staging" &&
    deployment.deployment_trigger?.metadata?.commit_hash === commit &&
    deployment.deployment_trigger?.metadata?.commit_dirty === false,
  "Test Pages deployment is not the expected successful candidate");
  const plain = (value) => (entry) => isRecord(entry) && entry.type === "plain_text" && entry.value === value;
  const exact = (key, value, allowed) => (entry) => isRecord(entry) &&
    entry[key] === value && Object.keys(entry).every((field) => allowed.includes(field)) &&
    (entry.jurisdiction == null || entry.jurisdiction === "");
  assertEnvironment(project.deployment_configs.production, {
    env_vars: {
      ...secretBindings(),
      AUTH_PRIMARY_TEAM_ID: plain(RECOVERY_TEST.teamId),
      AUTH_LEGACY_STATIC_PLAYER_ENABLED: plain("false"),
    },
    d1_databases: { DB: exact("id", RECOVERY_TEST.databaseId, ["id"]) },
    kv_namespaces: { SYNC_KV: exact("namespace_id", RECOVERY_TEST.kvId, ["namespace_id"]) },
    r2_buckets: { CLIPS: exact("name", RECOVERY_TEST.bucket, ["name", "jurisdiction"]) },
  });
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
