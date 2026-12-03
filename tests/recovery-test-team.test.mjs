import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  assessTestTeamState, initializeRecoveryTestTeam, INSERT_TEST_PRIMARY, INSERT_TEST_TEAM,
} from "../scripts/recovery-test-team.mjs";

const empty = assessTestTeamState([], [], [{ count: 0 }]);
assert.deepStrictEqual(empty, { teamExists: false, primaryExists: false });
assert.throws(() => assessTestTeamState([{ id: "real", name: "Real" }], [], [{ count: 0 }]));
assert.throws(() => assessTestTeamState([], [{ setting_value: "recovery-test-team" }], [{ count: 0 }]));
assert.throws(() => assessTestTeamState([], [], [{ count: 1 }]));

const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE users (id TEXT PRIMARY KEY);
  CREATE TABLE app_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);`);
assert.equal(db.prepare(INSERT_TEST_TEAM).all().length, 1);
assert.equal(db.prepare(INSERT_TEST_TEAM).all().length, 0);
assert.equal(db.prepare(INSERT_TEST_PRIMARY).all().length, 1);
assert.equal(db.prepare(INSERT_TEST_PRIMARY).all().length, 0);
assert.deepStrictEqual(assessTestTeamState(
  db.prepare("SELECT id, name FROM teams").all(),
  db.prepare("SELECT setting_value FROM app_settings").all(),
  db.prepare("SELECT COUNT(*) AS count FROM users").all(),
), { teamExists: true, primaryExists: true });
db.close();

const blocked = new DatabaseSync(":memory:");
blocked.exec(`CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE users (id TEXT PRIMARY KEY);
  CREATE TABLE app_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);
  INSERT INTO users VALUES ('other');`);
assert.equal(blocked.prepare(INSERT_TEST_TEAM).all().length, 0);
assert.equal(blocked.prepare(INSERT_TEST_PRIMARY).all().length, 0);
blocked.close();

let writes = 0;
const steps = {
  checkCandidate: () => "a".repeat(40),
  checkProjectAndResources: () => {},
  checkSchema: () => {},
  readState: () => empty,
  insertTeam: () => { writes++; },
  insertPrimary: () => { writes++; },
};
await initializeRecoveryTestTeam(steps, true);
assert.equal(writes, 0);
await assert.rejects(() => initializeRecoveryTestTeam({
  ...steps, checkProjectAndResources: () => { throw new Error("unsafe project"); },
}), /unsafe project/);
assert.equal(writes, 0);
console.log("recovery test team guard passed");
