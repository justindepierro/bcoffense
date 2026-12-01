import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyTeam } from "./recovery-test-deploy.mjs";
import {
  RECOVERY_TEST,
  assertRecoveryTestDatabase,
  readWranglerJson,
  recoveryTestConfig,
  runWrangler,
  verifyResourceIdentities,
} from "./recovery-test-isolation.mjs";
import {
  fetchRecoveryTestProject,
  inspectRecoveryTestCredentials,
  readWranglerBearerToken,
} from "./recovery-test-pages-guard.mjs";
import {
  archiveMigrations,
  assertCandidateState,
  candidateState,
  verifyInitializedSchema,
} from "./recovery-test-schema.mjs";

const SECRET_NAMES = {
  admin: "AUTH_ADMIN_PASSWORD_SHA256",
  session: "AUTH_SESSION_SECRET",
};

export async function setupRecoveryCredential(steps, action) {
  assert.ok(["check", "admin", "session"].includes(action), "Invalid credential action");
  const commit = await steps.checkCandidate();
  await steps.checkResources();
  const before = await steps.readProject();
  await steps.checkSchemaAndTeam(commit);
  if (action === "check") return before;
  assert.equal(before[action], false, "The test secret already exists; it will not be overwritten");
  await steps.checkCandidate(commit);
  assert.deepStrictEqual(await steps.readProject(), before, "Test project changed during preflight");
  await steps.writeSecret(SECRET_NAMES[action], action);
  const after = await steps.readProject();
  assert.deepStrictEqual(after, { ...before, [action]: true }, "Test secret upload could not be verified");
  return after;
}

export function writeRecoverySecret(name, value, directory, run = spawnSync) {
  assert.ok(Object.values(SECRET_NAMES).includes(name), "Unexpected test secret name");
  const result = run("wrangler", [
    "pages", "secret", "put", name, "--project-name", RECOVERY_TEST.project,
  ], {
    cwd: directory,
    input: value,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: RECOVERY_TEST.accountId,
      NO_COLOR: "1",
      WRANGLER_WRITE_LOGS: "false",
      WRANGLER_SEND_METRICS: "false",
    },
  });
  if (result.error || result.status !== 0) {
    throw new Error("Test secret upload failed. Check the test project before retrying.");
  }
}

async function readAdminHash() {
  let value = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    value += chunk;
    assert.ok(value.length <= 256, "Invalid test admin hash");
  }
  assert.match(value, /^pbkdf2:100000:[0-9a-f]{32}:[0-9a-f]{64}$/, "Invalid test admin hash");
  return value;
}

async function main(action) {
  const directory = mkdtempSync(join(tmpdir(), "bcoffense-recovery-credentials-"));
  const configPath = join(directory, "wrangler.json");
  writeFileSync(configPath, JSON.stringify(recoveryTestConfig()), { mode: 0o600 });
  let attempted = false;
  try {
    const state = await setupRecoveryCredential({
      checkCandidate(expected) {
        const state = candidateState();
        assertCandidateState(state);
        if (expected) assert.equal(state.commit, expected, "Candidate changed during preflight");
        return state.commit;
      },
      checkResources() {
        assert.equal(runWrangler(["--version"]).trim(), "4.112.0", "Wrangler 4.112.0 is required");
        verifyResourceIdentities();
      },
      async readProject() {
        return inspectRecoveryTestCredentials(await fetchRecoveryTestProject(readWranglerBearerToken()));
      },
      checkSchemaAndTeam(commit) {
        const migrations = archiveMigrations(directory, commit);
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        verifyInitializedSchema(configPath, directory, migrations);
        verifyTeam(configPath, directory);
      },
      async writeSecret(name, kind) {
        const value = kind === "admin" ? await readAdminHash() : randomBytes(32).toString("hex");
        attempted = true;
        writeRecoverySecret(name, value, directory);
      },
    }, action);
    console.log(JSON.stringify(state));
  } catch (error) {
    if (attempted) {
      console.error("A test secret upload was attempted. Check the isolated project before retrying.");
    }
    throw error;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const actions = { "--check": "check", "--put-admin": "admin", "--put-session": "session" };
  if (process.argv.length !== 3 || !Object.hasOwn(actions, process.argv[2])) {
    console.error("Usage: node scripts/recovery-test-credentials.mjs --check | --put-admin | --put-session");
    process.exitCode = 2;
  } else {
    await main(actions[process.argv[2]]);
  }
}
