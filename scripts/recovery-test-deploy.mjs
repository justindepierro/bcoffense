import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
const UPDATE_BASE = "e0eb20338b76ac39bcc9da077fde615eef854ac0";
const UPDATE_BRANCH = "recovery-release-local";
const UPDATE_FILES = new Set([
  "index.html",
  "js/callsheet-index-cards.js",
  "js/cloud-sync.js",
  "sw.js",
  "tests/specs/35-pending-workspace-ledger.spec.js",
  "tests/specs/36-callsheet-save-safety.spec.js",
  "tests/pending-workspace-ledger-transaction-contract.test.mjs",
  "tests/season-transition-transaction.test.mjs",
  "scripts/recovery-test-deploy.mjs",
  "scripts/recovery-test-schema.mjs",
  "tests/recovery-test-deploy.test.mjs",
  "tests/recovery-test-schema.test.mjs",
  "CLOUDFLARE_AUTH.md",
]);

export function assertPilotRecoverySource(source) {
  assert.ok(source.includes('return origin === "https://bcoffense-recovery-test.pages.dev";') &&
    source.includes("if (_csIndexRecoveryPilotEnabled()) return _csRecoverCallSheetIndexCardProtected();"),
  "Candidate must enable protected Index Card recovery only on the test origin");
}

export function assertReleaseUpdateSource(cardSource, cloudSource) {
  assertPilotRecoverySource(cardSource);
  for (const control of ["testCallSheetIndexCardRevision", "testCallSheetIndexCardRecovery", "pilotMode"]) {
    assert.ok(!cardSource.includes(control), `Pilot control must not be in the release update: ${control}`);
  }
  for (const control of ["recoveryPilotPublishPause", "recoveryPilotControlAllowed", "pilotMode"]) {
    assert.ok(!cloudSource.includes(control), `Pilot control must not be in the release update: ${control}`);
  }
  assert.ok(cloudSource.includes("async function protectedIndexCardRecovery(") &&
    cloudSource.includes("recoveryAttemptId"), "Protected recovery and its durable receipt must remain present");
}

export function preparePackage(directory, commit, releaseUpdate = false) {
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
  const cardSource = readFileSync(join(directory, "public", "js", "callsheet-index-cards.js"), "utf8");
  if (releaseUpdate) {
    assertReleaseUpdateSource(cardSource, readFileSync(join(directory, "public", "js", "cloud-sync.js"), "utf8"));
  } else {
    assertPilotRecoverySource(cardSource);
  }
  assert.ok(existsSync(join(source, "functions")), "Pilot package is missing Pages Functions");
  renameSync(join(source, "functions"), join(directory, "functions"));
  const migrations = archiveMigrations(directory, commit);
  const config = recoveryTestConfig();
  assertRecoveryTestConfig(config);
  const configPath = join(directory, "wrangler.json");
  writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
  return { configPath, migrations };
}

export function fingerprintPackage(directory) {
  const hash = createHash("sha256");
  function visit(relative) {
    const path = relative ? join(directory, relative) : directory;
    const stat = lstatSync(path);
    assert.ok(stat.isDirectory() || stat.isFile(), "Pilot package contains an unexpected file type");
    hash.update(JSON.stringify([relative, stat.isDirectory() ? "directory" : "file", stat.size]));
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(relative ? `${relative}/${name}` : name);
    } else {
      hash.update(readFileSync(path));
    }
  }
  for (const name of ["public", "functions", "wrangler.json"]) visit(name);
  return hash.digest("hex");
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

export function assertUpdateChanges(changes) {
  assert.ok(Array.isArray(changes) && changes.length > 0 && changes.length % 2 === 0 &&
    changes.every((value, index) => index % 2 === 0 ? value === "M" : UPDATE_FILES.has(value)),
  "Candidate contains changes outside the reviewed pilot update scope");
}

function assertUpdateCandidate(expectedCommit) {
  assert.ok(/^[a-f0-9]{40}$/.test(expectedCommit), "A full candidate commit is required");
  const state = candidateState();
  assertCandidateState(state, UPDATE_BRANCH);
  assert.equal(state.commit, expectedCommit, "Candidate does not match the approved commit");
  const ancestry = spawnSync("git", ["merge-base", "--is-ancestor", UPDATE_BASE, state.commit], { cwd: REPO });
  assert.ok(!ancestry.error && ancestry.status === 0 && state.commit !== UPDATE_BASE,
    "Candidate must descend from the verified pilot deployment");
  const changed = execFileSync("git", ["diff", "--name-status", "-z", "--no-renames", UPDATE_BASE, state.commit], {
    cwd: REPO, encoding: "utf8",
  }).split("\0").filter(Boolean);
  assertUpdateChanges(changed);
  return state.commit;
}

export function assertPopulatedPilotState(teams, settings, workspace, release, users) {
  assert.ok([teams, settings, workspace, release, users].every(Array.isArray) &&
    teams.length === 1 && teams[0].id === RECOVERY_TEST.teamId &&
    settings.length === 1 && settings[0].setting_value === RECOVERY_TEST.teamId &&
    workspace.length === 1 && release.length === 1 &&
    typeof workspace[0].workspace_revision === "string" && workspace[0].workspace_revision &&
    typeof workspace[0].player_release_revision === "string" && workspace[0].player_release_revision &&
    workspace[0].workspace_revision === release[0].workspace_revision &&
    workspace[0].player_release_revision === release[0].player_release_revision &&
    users.length === 1 && Number.isSafeInteger(users[0].count) && users[0].count >= 0,
  "Test team identity or workspace and player-release heads could not be verified");
  return { workspace: workspace[0], release: release[0], userCount: users[0].count };
}

function readPopulatedPilotState(configPath, directory) {
  const query = (sql) => parseD1ExecuteJson(readWranglerJson([
    "d1", "execute", RECOVERY_TEST.database, "--config", configPath, "--remote", "--json",
    "--command", sql,
  ], directory));
  return assertPopulatedPilotState(
    query("SELECT id FROM teams"),
    query("SELECT setting_value FROM app_settings WHERE setting_key = 'primary_team_id'"),
    query("SELECT workspace_revision, player_release_revision FROM team_workspace_current WHERE team_id = 'recovery-test-team'"),
    query("SELECT workspace_revision, player_release_revision FROM team_player_release_current WHERE team_id = 'recovery-test-team'"),
    query("SELECT COUNT(*) AS count FROM users"),
  );
}

function assertSamePilotState(first, next) {
  assert.ok(JSON.stringify(first) === JSON.stringify(next),
    "Pilot workspace, release head, or account count changed during the check");
}

function runFocusedBrowserTests(env, specs, grep) {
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
    "--grep", grep, ...specs,
  ], {
    cwd: REPO, stdio: "inherit",
    env: { ...env, BCOFFENSE_E2E_LOCAL: "1", BCOFFENSE_E2E_PORT: port, BASE_URL: `http://127.0.0.1:${port}` },
  });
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
  runFocusedBrowserTests(env,
    ["tests/specs/35-pending-workspace-ledger.spec.js", "tests/specs/36-callsheet-save-safety.spec.js"],
    "recovery publish|resolving a recovery hold|Index Card cloud recovery|Index Card history selection|recovery pilot origin|recovery after applying");
  return env;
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

export async function checkRecoveryTestUpdate(steps, deploy = false) {
  const commit = await steps.checkCandidate();
  const deploymentId = await steps.checkProjectAndResources();
  assert.ok(typeof deploymentId === "string" && deploymentId.length > 0,
    "Pilot deployment identity is missing");
  await steps.preparePackage(commit);
  const state = await steps.checkSchemaAndTeam();
  await steps.runQualityGate();
  await steps.checkCandidate(commit);
  assertSamePilotState(state, await steps.checkSchemaAndTeam());
  assert.equal(await steps.checkProjectAndResources(), deploymentId,
    "Pilot deployment changed during the check");
  await steps.checkCandidate(commit);
  await steps.checkPackage();
  if (!deploy) return;
  await steps.deploy(commit);
  await steps.verifyDeployment(commit, deploymentId);
  assertSamePilotState(state, await steps.checkSchemaAndTeam());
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

async function updateMain(expectedCommit, deploy) {
  const directory = mkdtempSync(join(tmpdir(), "bcoffense-recovery-update-"));
  let packageInfo;
  let packageFingerprint;
  let deploymentAttempted = false;
  try {
    await checkRecoveryTestUpdate({
      checkCandidate(expected) {
        const commit = assertUpdateCandidate(expectedCommit);
        if (expected) assert.equal(commit, expected, "Candidate changed during the preflight");
        return commit;
      },
      async checkProjectAndResources() {
        assert.ok(runWrangler(["--version"]).trim() === "4.112.0", "Wrangler 4.112.0 is required");
        verifyResourceIdentities();
        const project = await fetchRecoveryTestProject(readWranglerBearerToken());
        assertDeployedRecoveryTestProject(project, UPDATE_BASE);
        return project.canonical_deployment.id;
      },
      preparePackage(commit) {
        packageInfo = preparePackage(directory, commit, true);
        packageFingerprint = fingerprintPackage(directory);
      },
      checkSchemaAndTeam() {
        assertRecoveryTestConfig(JSON.parse(readFileSync(packageInfo.configPath, "utf8")));
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        verifyInitializedSchema(packageInfo.configPath, directory, packageInfo.migrations);
        return readPopulatedPilotState(packageInfo.configPath, directory);
      },
      runQualityGate,
      checkPackage() {
        assert.ok(fingerprintPackage(directory) === packageFingerprint,
          "Pilot package changed during the preflight");
      },
      deploy(commit) {
        assertRecoveryTestConfig(JSON.parse(readFileSync(packageInfo.configPath, "utf8")));
        deploymentAttempted = true;
        runWrangler([
          "pages", "deploy", "./public", "--project-name", RECOVERY_TEST.project,
          "--branch", "staging", "--commit-hash", commit,
          "--commit-message", "Isolated recovery pilot update", "--commit-dirty=false",
        ], directory);
      },
      async verifyDeployment(commit, previousDeploymentId) {
        verifyResourceIdentities();
        const token = readWranglerBearerToken();
        let lastError;
        for (let attempt = 0; attempt < 20; attempt++) {
          try {
            const project = await fetchRecoveryTestProject(token);
            assertDeployedRecoveryTestProject(project, commit);
            assert.notEqual(project.canonical_deployment.id, previousDeploymentId,
              "Pilot deployment did not change");
            return;
          } catch (error) {
            lastError = error;
            if (attempt < 19) await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
        throw lastError;
      },
    }, deploy);
    console.log(deploy
      ? "Isolated pilot update, source, bindings, schema, and checked heads verified."
      : "Isolated pilot update preflight passed. No deployment or remote data changes were made.");
  } catch (error) {
    if (deploymentAttempted) {
      console.error("A test Pages update was attempted but could not be fully verified. Do not use the test site until its deployment, bindings, and data have been reviewed.");
    }
    throw error;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length === 3 && process.argv[2] === "--deploy") {
    await main();
  } else if (process.argv.length === 4 &&
      ["--check-update", "--deploy-update"].includes(process.argv[2]) &&
      /^[a-f0-9]{40}$/.test(process.argv[3])) {
    await updateMain(process.argv[3], process.argv[2] === "--deploy-update");
  } else {
    console.error("Usage: node scripts/recovery-test-deploy.mjs --deploy | --check-update <full-candidate-commit> | --deploy-update <full-candidate-commit>");
    process.exitCode = 2;
  }
}
