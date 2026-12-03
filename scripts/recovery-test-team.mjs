import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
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
  assertFreshRecoveryTestProject,
  fetchRecoveryTestProject,
  readWranglerBearerToken,
} from "./recovery-test-pages-guard.mjs";
import {
  archiveMigrations,
  assertCandidateState,
  candidateState,
  verifyInitializedSchema,
} from "./recovery-test-schema.mjs";

const TEAM_NAME = "Recovery Test Team";
export const INSERT_TEST_TEAM = `INSERT INTO teams (id, name)
  SELECT 'recovery-test-team', 'Recovery Test Team'
  WHERE NOT EXISTS (SELECT 1 FROM teams)
    AND NOT EXISTS (SELECT 1 FROM users)
    AND NOT EXISTS (SELECT 1 FROM app_settings WHERE setting_key = 'primary_team_id')
  RETURNING id`;
export const INSERT_TEST_PRIMARY = `INSERT INTO app_settings (setting_key, setting_value)
  SELECT 'primary_team_id', 'recovery-test-team'
  WHERE (SELECT COUNT(*) FROM teams) = 1
    AND EXISTS (SELECT 1 FROM teams WHERE id = 'recovery-test-team' AND name = 'Recovery Test Team')
    AND NOT EXISTS (SELECT 1 FROM users)
    AND NOT EXISTS (SELECT 1 FROM app_settings WHERE setting_key = 'primary_team_id')
  RETURNING setting_key`;

export function assessTestTeamState(teams, settings, users) {
  assert.ok(Array.isArray(teams) && Array.isArray(settings) && Array.isArray(users) &&
    users.length === 1 && users[0].count === 0,
  "Test database must have no users");
  assert.ok(teams.length === 0 || (teams.length === 1 &&
    teams[0].id === RECOVERY_TEST.teamId && teams[0].name === TEAM_NAME),
  "Test database contains an unexpected team");
  assert.ok(settings.length === 0 || (settings.length === 1 &&
    settings[0].setting_value === RECOVERY_TEST.teamId && teams.length === 1),
  "Test database contains an unexpected primary-team pointer");
  return { teamExists: teams.length === 1, primaryExists: settings.length === 1 };
}

export async function initializeRecoveryTestTeam(steps, checkOnly = false) {
  const commit = await steps.checkCandidate();
  await steps.checkProjectAndResources();
  await steps.checkSchema(commit);
  let state = await steps.readState();
  if (checkOnly) return;
  await steps.checkCandidate(commit);
  if (!state.teamExists) {
    await steps.insertTeam();
    state = await steps.readState();
    assert.ok(state.teamExists && !state.primaryExists, "Test team creation could not be verified");
  }
  if (!state.primaryExists) {
    await steps.insertPrimary();
    state = await steps.readState();
  }
  assert.ok(state.teamExists && state.primaryExists, "Test primary-team setup could not be verified");
}

async function main(checkOnly) {
  const directory = mkdtempSync(join(tmpdir(), "bcoffense-recovery-team-"));
  const config = recoveryTestConfig();
  assertRecoveryTestConfig(config);
  const configPath = join(directory, "wrangler.json");
  writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
  const query = (sql) => parseD1ExecuteJson(readWranglerJson([
    "d1", "execute", RECOVERY_TEST.database, "--config", configPath, "--remote", "--json",
    "--command", sql,
  ], directory));
  try {
    await initializeRecoveryTestTeam({
      checkCandidate(expected) {
        const state = candidateState();
        assertCandidateState(state);
        if (expected) assert.ok(state.commit === expected, "Candidate commit changed during the preflight");
        return state.commit;
      },
      async checkProjectAndResources() {
        assert.ok(runWrangler(["--version"]).trim() === "4.112.0", "Wrangler 4.112.0 is required");
        verifyResourceIdentities();
        assertFreshRecoveryTestProject(await fetchRecoveryTestProject(readWranglerBearerToken()));
      },
      checkSchema(commit) {
        const migrations = archiveMigrations(directory, commit);
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        verifyInitializedSchema(configPath, directory, migrations);
      },
      readState() {
        return assessTestTeamState(
          query("SELECT id, name FROM teams"),
          query("SELECT setting_value FROM app_settings WHERE setting_key = 'primary_team_id'"),
          query("SELECT COUNT(*) AS count FROM users"),
        );
      },
      insertTeam() {
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        const rows = query(INSERT_TEST_TEAM);
        assert.ok(rows.length === 1 && rows[0].id === RECOVERY_TEST.teamId, "Test team insertion was refused");
      },
      insertPrimary() {
        assertRecoveryTestDatabase(readWranglerJson(["d1", "info", RECOVERY_TEST.database, "--json"], directory));
        const rows = query(INSERT_TEST_PRIMARY);
        assert.ok(rows.length === 1 && rows[0].setting_key === "primary_team_id", "Test primary-team insertion was refused");
      },
    }, checkOnly);
    console.log(checkOnly
      ? "Test team preflight passed. No changes were made."
      : "Isolated test team and primary-team pointer verified. No accounts were created.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !["--check", "--initialize"].includes(process.argv[2])) {
    console.error("Usage: node scripts/recovery-test-team.mjs --check | --initialize");
    process.exitCode = 2;
  } else {
    await main(process.argv[2] === "--check");
  }
}
