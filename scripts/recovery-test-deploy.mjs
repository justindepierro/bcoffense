import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseD1ExecuteJson } from "./critical-d1-schema.mjs";
import {
  assertRecoveryTestConfig,
  assertRecoveryTestDatabase,
  readWranglerJson,
  RECOVERY_TEST,
  recoveryTestConfig,
  runWrangler,
  verifyResourceIdentities,
} from "./recovery-test-isolation.mjs";
import {
  assertDeployedRecoveryTestProject,
  assertReadyRecoveryTestProject,
  fetchRecoveryTestProject,
  readWranglerBearerToken,
} from "./recovery-test-pages-guard.mjs";
import {
  archiveMigrations,
  assertCandidateState,
  candidateState,
  verifyInitializedSchema,
} from "./recovery-test-schema.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const ASSETS = ["index.html", "manifest.json", "sw.js", "offline.html", "_routes.json", "_headers", "css", "js", "icons"];

export function assertPilotRecoverySource(source) {
  assert.ok(source.includes('return origin === "https://bcoffense-recovery-test.pages.dev";') &&
    source.includes("if (_csIndexRecoveryPilotEnabled()) return _csRecoverCallSheetIndexCardProtected();"),
  "Candidate must enable protected Index Card recovery only on the test origin");
}

export function preparePackage(directory, commit) {
  const paths = [...ASSETS, "functions"];
  const files = execFileSync("git", ["ls-tree", "-r", commit, "--", ...paths], {
    cwd: REPO, encoding: "utf8",
  }).trim();
  assert.ok(files && !files.split("\n").some((line) => !line.startsWith("100644 blob ")),
    "Pilot package must contain only tracked regular files");
  const archive = execFileSync("git", ["archive", "--format=tar", commit, ...paths], {
    cwd: REPO, maxBuffer: 64 * 1024 * 1024,
  });
  const source = join(directory, "source");
  mkdirSync(source);
  execFileSync("tar", ["-xf", "-", "-C", source], { input: archive });
  mkdirSync(join(directory, "public"));
  for (const asset of ASSETS) {
    assert.ok(existsSync(join(source, asset)), "Pilot package is missing a required asset");
    renameSync(join(source, asset), join(directory, "public", asset));
  }
  assertPilotRecoverySource(readFileSync(join(directory, "public", "js", "callsheet-index-cards.js"), "utf8"));
  assert.ok(existsSync(join(source, "functions")), "Pilot package is missing Pages Functions");
  renameSync(join(source, "functions"), join(directory, "functions"));
  const migrations = archiveMigrations(directory, commit);
  const config = recoveryTestConfig();
  assertRecoveryTestConfig(config);
  const configPath = join(directory, "wrangler.json");
  writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
  return { configPath, migrations };
}

export function verifyTeam(configPath, directory) {
  const query = (sql) => parseD1ExecuteJson(readWranglerJson([
    "d1", "execute", RECOVERY_TEST.database, "--config", configPath, "--remote", "--json",
    "--command", sql,
  ], directory));
  const teams = query("SELECT id FROM teams");
  const settings = query("SELECT setting_value FROM app_settings WHERE setting_key = 'primary_team_id'");
  const users = query("SELECT COUNT(*) AS count FROM users");
  assert.ok(teams.length === 1 && teams[0].id === RECOVERY_TEST.teamId &&
    settings.length === 1 && settings[0].setting_value === RECOVERY_TEST.teamId &&
    users.length === 1 && users[0].count === 0,
  "Test D1 must contain only the designated empty pilot team and no users");
}

function runQualityGate() {
  const env = { ...process.env };
  for (const key of [
    "CLOUDFLARE_API_TOKEN", "CF_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_MEDIA_WORKER_API_TOKEN", "CLOUDFLARE_API_KEY", "CF_API_KEY",
    "CLOUDFLARE_EMAIL", "CF_EMAIL",
    "BASE_URL", "BCOFFENSE_E2E_PORT", "BCOFFENSE_E2E_LOCAL",
    "BCOFFENSE_USER", "BCOFFENSE_PASS",
  ]) delete env[key];
  execFileSync("bash", ["scripts/release-quality-gate.sh"], { cwd: REPO, env, stdio: "inherit" });
  const port = execFileSync(process.execPath, ["-e", `
    const server = require("node:net").createServer();
    server.listen(0, "127.0.0.1", () => {
      console.log(server.address().port);
      server.close();
    });
  `], { encoding: "utf8" }).trim();
  assert.ok(/^\d+$/.test(port), "Could not select a local test port");
  execFileSync(process.execPath, [
    "tests/node_modules/@playwright/test/cli.js", "test",
    "--config=tests/playwright.config.js", "--project=chromium-desktop",
    "--project=ipad-portrait", "--workers=1", "--retries=0", "--reporter=line",
    "--grep", "recovery publish|resolving a recovery hold|Index Card cloud recovery|Index Card history selection|recovery pilot origin",
    "tests/specs/35-pending-workspace-ledger.spec.js", "tests/specs/36-callsheet-save-safety.spec.js",
  ], {
    cwd: REPO, stdio: "inherit",
    env: { ...env, BCOFFENSE_E2E_LOCAL: "1", BCOFFENSE_E2E_PORT: port, BASE_URL: `http://127.0.0.1:${port}` },
  });
}

export async function deployRecoveryTest(steps) {
  const commit = await steps.checkCandidate();
  await steps.checkProjectAndResources();
  await steps.preparePackage(commit);
  await steps.checkSchemaAndTeam();
  await steps.runQualityGate();
  await steps.checkCandidate(commit);
  await steps.checkProjectAndResources();
  await steps.checkSchemaAndTeam();
  await steps.deploy(commit);
  await steps.verifyDeployment(commit);
}

async function main() {
  const directory = mkdtempSync(join(tmpdir(), "bcoffense-recovery-deploy-"));
  let packageInfo;
  let deploymentAttempted = false;
  try {
    await deployRecoveryTest({
      checkCandidate(expected) {
        const state = candidateState();
        assertCandidateState(state);
        if (expected) assert.ok(state.commit === expected, "Candidate commit changed during the preflight");
        return state.commit;
      },
      async checkProjectAndResources() {
        assert.ok(runWrangler(["--version"]).trim() === "4.112.0", "Wrangler 4.112.0 is required");
        verifyResourceIdentities();
        assertReadyRecoveryTestProject(await fetchRecoveryTestProject(readWranglerBearerToken()));
      },
      preparePackage(commit) {
        packageInfo = preparePackage(directory, commit);
      },
      checkSchemaAndTeam() {
        assertRecoveryTestConfig(JSON.parse(readFileSync(packageInfo.configPath, "utf8")));
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        verifyInitializedSchema(packageInfo.configPath, directory, packageInfo.migrations);
        verifyTeam(packageInfo.configPath, directory);
      },
      runQualityGate,
      deploy(commit) {
        assertRecoveryTestConfig(JSON.parse(readFileSync(packageInfo.configPath, "utf8")));
        deploymentAttempted = true;
        runWrangler([
          "pages", "deploy", "./public", "--project-name", RECOVERY_TEST.project,
          "--branch", "staging", "--commit-hash", commit,
          "--commit-message", "Isolated recovery pilot", "--commit-dirty=false",
        ], directory);
      },
      async verifyDeployment(commit) {
        verifyResourceIdentities();
        const token = readWranglerBearerToken();
        let lastError;
        for (let attempt = 0; attempt < 20; attempt++) {
          try {
            const project = await fetchRecoveryTestProject(token);
            assertDeployedRecoveryTestProject(project, commit);
            return;
          } catch (error) {
            lastError = error;
            if (attempt < 19) await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
        throw lastError;
      },
    });
    console.log("Isolated Pages deployment, candidate source, and actual production bindings verified.");
  } catch (error) {
    if (deploymentAttempted) {
      console.error("A test Pages deployment was attempted but could not be verified. Do not use the test site until its deployment and bindings have been reviewed.");
    }
    throw error;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== "--deploy") {
    console.error("Usage: node scripts/recovery-test-deploy.mjs --deploy");
    process.exitCode = 2;
  } else {
    await main();
  }
}
