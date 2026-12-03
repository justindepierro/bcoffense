import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseD1ExecuteJson } from "./critical-d1-schema.mjs";

export const RECOVERY_TEST = Object.freeze({
  accountId: "a65baa59a9cc60919f0fb364c94c4474",
  project: "bcoffense-recovery-test",
  database: "bcoffense-recovery-test-db",
  databaseId: "a7e444f0-08e6-4adf-8c92-b647ac4eda46",
  kvName: "bcoffense-recovery-test-kv",
  kvId: "60ca285362b74c8b89b1c5cd2fef87a8",
  bucket: "bcoffense-recovery-test-media",
  teamId: "recovery-test-team",
});

export function recoveryTestConfig() {
  return {
    name: RECOVERY_TEST.project,
    pages_build_output_dir: "./public",
    compatibility_date: "2026-05-17",
    kv_namespaces: [{ binding: "SYNC_KV", id: RECOVERY_TEST.kvId }],
    r2_buckets: [{ binding: "CLIPS", bucket_name: RECOVERY_TEST.bucket }],
    d1_databases: [{
      binding: "DB",
      database_name: RECOVERY_TEST.database,
      database_id: RECOVERY_TEST.databaseId,
      migrations_dir: "./migrations",
    }],
    vars: {
      AUTH_PRIMARY_TEAM_ID: RECOVERY_TEST.teamId,
      AUTH_LEGACY_STATIC_PLAYER_ENABLED: "false",
    },
  };
}

export function assertRecoveryTestConfig(config) {
  assert.deepStrictEqual(config, recoveryTestConfig(), "Recovery test configuration does not match the isolated resource allowlist");
}

export function assertRecoveryTestDatabase(database) {
  assert.equal(database?.name, RECOVERY_TEST.database, "Unexpected test database name");
  assert.equal(database?.uuid, RECOVERY_TEST.databaseId, "Unexpected test database ID");
}

export function assertRecoveryTestProject(projects) {
  assert.ok(Array.isArray(projects), "Invalid Pages project list");
  const project = projects.find((item) => item["Project Name"] === RECOVERY_TEST.project);
  assert.ok(project, "Isolated Pages project not found");
  assert.equal(project["Git Provider"], "No", "Test project must not have a Git integration");
  assert.equal(project["Project Domains"], `${RECOVERY_TEST.project}.pages.dev`, "Unexpected test project domain");
}

export function assertRecoveryTestNamespace(namespaces) {
  assert.ok(Array.isArray(namespaces), "Invalid KV namespace list");
  const namespace = namespaces.find((item) => item.id === RECOVERY_TEST.kvId);
  assert.equal(namespace?.title, RECOVERY_TEST.kvName, "Unexpected test KV namespace");
}

export function assertRecoveryTestBucket(bucket) {
  assert.equal(bucket?.name, RECOVERY_TEST.bucket, "Unexpected test media bucket");
}

// Wrangler's download omits some binding types; this is only a partial check.
export function assertEmptyRecoveryTestProjectConfig(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  assert.equal(lines.length, 3, "Test Pages project contains unexpected configuration");
  assert.equal(lines[0], `name = "${RECOVERY_TEST.project}"`, "Unexpected Pages project name");
  assert.match(lines[1], /^compatibility_date = "\d{4}-\d{2}-\d{2}"$/, "Unexpected Pages compatibility configuration");
  assert.equal(lines[2], "[env.production]", "Unexpected Pages environment configuration");
}

export function assertEmptyRecoveryTestDatabase(rows) {
  assert.ok(Array.isArray(rows), "Invalid test D1 schema response");
  assert.ok(rows.length <= 1 && rows.every((row) =>
    Object.keys(row).length === 1 && row.name === "_cf_KV"),
  "Test D1 database contains non-system schema objects");
}

export function assertEmptyRecoveryTestDeployments(deployments) {
  assert.deepStrictEqual(deployments, [], "Test Pages project already has deployments");
}

export function assertEmptyRecoveryTestSecrets(output) {
  const heading = `The "production" environment of your Pages project "${RECOVERY_TEST.project}" has access to the following secrets:`;
  const lines = output.split(/\r?\n/);
  const headingIndex = lines.indexOf(heading);
  assert.notEqual(headingIndex, -1, "Could not verify test Pages secrets");
  assert.ok(lines.slice(headingIndex + 1).every((line) => !line.trim()), "Test Pages project contains secrets");
}

export function runWrangler(args, cwd = process.cwd(), extraEnv = {}) {
  return execFileSync("wrangler", args, {
    encoding: "utf8",
    cwd,
    env: { ...process.env, ...extraEnv, CLOUDFLARE_ACCOUNT_ID: RECOVERY_TEST.accountId, NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
}

export function readWranglerJson(args, cwd) {
  return JSON.parse(runWrangler(args, cwd));
}

export function verifyResourceIdentities() {
  assertRecoveryTestConfig(recoveryTestConfig());
  assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"]));
  assertRecoveryTestNamespace(readWranglerJson(["kv", "namespace", "list"]));
  assertRecoveryTestBucket(readWranglerJson(["r2", "bucket", "info", RECOVERY_TEST.bucket, "--json"]));
  assertRecoveryTestProject(readWranglerJson(["pages", "project", "list", "--json"]));
}

export function verifyEmptyProject() {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "bcoffense-recovery-check-"));
  try {
    const projectDirectory = join(temporaryDirectory, "project");
    mkdirSync(projectDirectory);
    runWrangler(["pages", "download", "config", RECOVERY_TEST.project], projectDirectory);
    assertEmptyRecoveryTestProjectConfig(readFileSync(join(projectDirectory, "wrangler.toml"), "utf8"));
    assertEmptyRecoveryTestDeployments(readWranglerJson([
      "pages", "deployment", "list", "--project-name", RECOVERY_TEST.project, "--json",
    ], temporaryDirectory));
    assertEmptyRecoveryTestSecrets(runWrangler([
      "pages", "secret", "list", "--project-name", RECOVERY_TEST.project,
    ], temporaryDirectory));

    const config = recoveryTestConfig();
    assertRecoveryTestConfig(config);
    const configPath = join(temporaryDirectory, "wrangler.json");
    writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
    const databaseRows = parseD1ExecuteJson(readWranglerJson([
      "d1", "execute", RECOVERY_TEST.database, "--config", configPath, "--remote", "--json",
      "--command", "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
    ], temporaryDirectory));
    assertEmptyRecoveryTestDatabase(databaseRows);
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !["--verify", "--verify-empty-project"].includes(process.argv[2])) {
    console.error("Usage: node scripts/recovery-test-isolation.mjs --verify | --verify-empty-project");
    process.exitCode = 2;
  } else {
    verifyResourceIdentities();
    if (process.argv[2] === "--verify-empty-project") {
      verifyEmptyProject();
      console.log("Test resource identities match; Wrangler's downloaded configuration, deployment history, production secret list, and application D1 schema are empty. Wrangler does not include every binding type; this is not a deployment guard. No changes were made.");
    } else {
      console.log("Test resource identities match the allowlist. Project bindings and deployment were not checked.");
    }
  }
}
