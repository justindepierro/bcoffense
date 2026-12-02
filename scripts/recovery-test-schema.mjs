import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  criticalSchemaProbeSql,
  formatCriticalSchemaReport,
  parseD1ExecuteJson,
  verifyCriticalSchemaRows,
} from "./critical-d1-schema.mjs";
import {
  assertRecoveryTestConfig,
  assertRecoveryTestDatabase,
  readWranglerJson,
  RECOVERY_TEST,
  recoveryTestConfig,
  runWrangler,
  verifyEmptyProject,
  verifyResourceIdentities,
} from "./recovery-test-isolation.mjs";
import {
  assertFreshRecoveryTestProject,
  fetchRecoveryTestProject,
  readWranglerBearerToken,
} from "./recovery-test-pages-guard.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const BASE_COMMIT = "842fde057f65ca868e82b56d33bb662a53c58ebd";
const BRANCH = "recovery-pilot-local";

function git(args, options = {}) {
  return execFileSync("git", args, { cwd: REPO, encoding: "utf8", ...options }).trim();
}

export function assertCandidateState(state, expectedBranch = BRANCH) {
  assert.ok(state.branch === expectedBranch, "Test operations require the designated isolated recovery candidate branch");
  assert.ok(state.clean === true, "Test schema initialization requires a clean candidate checkout");
  assert.ok(state.baseIsAncestor === true && state.commit !== BASE_COMMIT,
    "Test schema initialization requires a committed candidate based on the deployed release");
  assert.ok(/^[a-f0-9]{40}$/.test(state.commit), "Invalid candidate commit");
}

export function candidateState() {
  const ancestry = spawnSync("git", ["merge-base", "--is-ancestor", BASE_COMMIT, "HEAD"], { cwd: REPO });
  if (ancestry.error || ![0, 1].includes(ancestry.status)) {
    throw new Error("Could not verify the candidate's release ancestry");
  }
  return {
    branch: git(["branch", "--show-current"]),
    clean: git(["status", "--porcelain", "--untracked-files=normal"]) === "",
    baseIsAncestor: ancestry.status === 0,
    commit: git(["rev-parse", "HEAD"]),
  };
}

function runSchemaTests() {
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CF_API_TOKEN;
  delete env.CLOUDFLARE_ACCOUNT_ID;
  delete env.CLOUDFLARE_MEDIA_WORKER_API_TOKEN;
  delete env.CLOUDFLARE_API_KEY;
  delete env.CF_API_KEY;
  delete env.CLOUDFLARE_EMAIL;
  delete env.CF_EMAIL;
  for (const test of ["fresh-schema-login-rate-limit.test.mjs", "critical-d1-schema-contract.test.mjs"]) {
    execFileSync(process.execPath, [join(REPO, "tests", test)], { cwd: REPO, env, stdio: "inherit" });
  }
}

export function archiveMigrations(directory, commit) {
  const files = git(["ls-tree", "-r", commit, "--", "migrations"]);
  assert.ok(files && !files.split("\n").some((line) => !line.startsWith("100644 blob ")),
    "Candidate migrations must be tracked regular files");
  const archive = execFileSync("git", ["archive", "--format=tar", commit, "migrations"], {
    cwd: REPO, maxBuffer: 8 * 1024 * 1024,
  });
  execFileSync("tar", ["-xf", "-", "-C", directory], { input: archive });
  const names = readdirSync(join(directory, "migrations")).filter((name) => name.endsWith(".sql")).sort();
  assert.ok(names.length > 0, "Candidate contains no migrations");
  return names;
}

export function verifyInitializedSchema(configPath, directory, migrations) {
  const query = (sql) => parseD1ExecuteJson(readWranglerJson([
    "d1", "execute", RECOVERY_TEST.database, "--config", configPath, "--remote", "--json",
    "--command", sql,
  ], directory));
  const ledger = query("SELECT name FROM d1_migrations ORDER BY name").map((row) => row.name);
  assert.deepStrictEqual(ledger, migrations, "Test D1 migration ledger does not match the candidate");
  const report = verifyCriticalSchemaRows(query(criticalSchemaProbeSql()));
  assert.ok(report.ok, formatCriticalSchemaReport(report));
}

export async function initializeRecoveryTestSchema(steps) {
  const commit = await steps.checkCandidate();
  await steps.testSchema();
  await steps.checkCandidate(commit);
  await steps.checkProject();
  await steps.checkResourcesAndEmptyState();
  await steps.checkCandidate(commit);
  await steps.applyMigrations(commit);
  await steps.verifySchema();
}

async function main(checkOnly) {
  let directory;
  let configPath;
  let migrations;
  try {
    await initializeRecoveryTestSchema({
      checkCandidate(expected) {
        const state = candidateState();
        assertCandidateState(state);
        if (expected) assert.ok(state.commit === expected, "Candidate commit changed during the preflight");
        return state.commit;
      },
      testSchema: runSchemaTests,
      async checkProject() {
        const project = await fetchRecoveryTestProject(readWranglerBearerToken());
        assertFreshRecoveryTestProject(project);
      },
      checkResourcesAndEmptyState() {
        assert.ok(runWrangler(["--version"]).trim() === "4.112.0", "Wrangler 4.112.0 is required");
        verifyResourceIdentities();
        verifyEmptyProject();
      },
      applyMigrations(commit) {
        directory = mkdtempSync(join(tmpdir(), "bcoffense-recovery-schema-"));
        migrations = archiveMigrations(directory, commit);
        const config = recoveryTestConfig();
        assertRecoveryTestConfig(config);
        configPath = join(directory, "wrangler.json");
        writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        if (!checkOnly) {
          runWrangler(["d1", "migrations", "apply", RECOVERY_TEST.database, "--config", configPath, "--remote"],
            directory, { CI: "true" });
        }
      },
      verifySchema() {
        if (!checkOnly) verifyInitializedSchema(configPath, directory, migrations);
      },
    });
    console.log(checkOnly
      ? "Test schema preflight passed. No migrations or other changes were applied."
      : "Isolated test D1 migrations and critical schema verified. No test team or accounts were created.");
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !["--check", "--initialize"].includes(process.argv[2])) {
    console.error("Usage: node scripts/recovery-test-schema.mjs --check | --initialize");
    process.exitCode = 2;
  } else {
    await main(process.argv[2] === "--check");
  }
}
