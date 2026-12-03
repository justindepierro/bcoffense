import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (path) => readFile(new URL(path, `file://${root}/`), "utf8");
const [packageJson, gate, runner, unitJson, releaseJson] = await Promise.all([
  source("package.json"),
  source("scripts/release-quality-gate.sh"),
  source("scripts/run-parallel.mjs"),
  source("scripts/unit-tests.json"),
  source("scripts/release-contract-tests.json"),
]);
const scripts = JSON.parse(packageJson).scripts || {};
const unitTests = JSON.parse(unitJson);
const releaseTests = JSON.parse(releaseJson);

// The parallel runner replaced serial `&&` chains. These floors are the sizes
// of the chains it replaced, so dropping a test from a list fails here.
for (const [name, list, floor] of [["unit", unitTests, 90], ["release contract", releaseTests, 18]]) {
  assert(list.length >= floor, `the ${name} list keeps every test it replaced (${list.length} >= ${floor})`);
  assert.equal(new Set(list).size, list.length, `the ${name} list has no duplicate tests`);
  for (const file of list) assert(existsSync(new URL(file, `file://${root}/`)), `${file} exists`);
  assert(list.every((file) => /^tests\/[\w.-]+\.test\.mjs$/.test(file)), `the ${name} list contains only node contract tests`);
}
assert(
  !unitTests.some((file) => releaseTests.includes(file)),
  "a test is listed once across the unit and release contract lists",
);

assert.equal(
  scripts["test:unit"],
  "node scripts/run-parallel.mjs --label=unit --list=scripts/unit-tests.json",
  "test:unit runs the whole unit list through the parallel runner",
);
const quality = scripts["test:quality"] || "";
for (const command of ["node scripts/smoke-check.js", "npm run test:unit", "npm run test:tablet", "npm run test:webkit:ipad", "npm run test:e2e:local:hydration"]) {
  assert(quality.includes(command), `test:quality still runs ${command}`);
}
assert(quality.startsWith("node scripts/smoke-check.js && npm run test:unit && "), "smoke and unit contracts gate the browser phases");
assert.match(quality, /--fail-fast/, "the browser phases stop on the first failure");
assert.match(quality, /--port=0/, "the tablet matrix uses its own free port beside concurrent phases");

assert.match(gate, /--list=scripts\/release-contract-tests\.json/, "the gate runs the listed release contract tests");
assert.match(gate, /npm run test:quality/, "the gate still runs the complete quality suite");
assert.match(gate, /run-season-release-spec\.mjs/, "the gate still runs the season-release spec");
assert.match(gate, /^set -euo pipefail$/m, "the gate stays fail-closed");
assert.match(gate, /^npm run audit:globals$/m, "the gate still audits globals");

const seasonLauncher = await source("scripts/run-season-release-spec.mjs");
for (const flag of ["--project=chromium-desktop", "--project=ipad-portrait", "--workers=1", "--retries=0", "tests/specs/season-release.spec.js"]) {
  assert(seasonLauncher.includes(`"${flag}"`), `the season-release launcher keeps ${flag}`);
}
assert.doesNotMatch(runner + seasonLauncher + gate, /--(?:retries=[1-9]|pass-with-no-tests|grep\b|forbid-only=false)|\|\|\s*true/, "no retries or bypasses are introduced");

// Behavior: the runner fails closed.
const run = (...args) => spawnSync(process.execPath, ["scripts/run-parallel.mjs", ...args], { cwd: root, encoding: "utf8" });
let result = run("--label=t", "--concurrency=2", "--job=a::exit 0", "--job=b::exit 0", "--job=c::exit 0");
assert.equal(result.status, 0, result.stdout + result.stderr);
assert.match(result.stdout, /OK: 3\/3 passed/);
result = run("--label=t", "--concurrency=2", "--job=a::exit 0", "--job=b::echo boom; exit 3", "--job=c::exit 0");
assert.notEqual(result.status, 0, "one failing job fails the run");
assert.match(result.stderr, /FAIL b/);
assert.match(result.stderr, /boom/, "a failing job's output is shown");
assert.match(result.stderr, /FAILED: 2\/3 passed/);
result = run("--label=t", "--concurrency=1", "--fail-fast", "--job=a::exit 1", "--job=b::exit 0");
assert.notEqual(result.status, 0);
assert.match(result.stderr, /1 not run/, "fail-fast reports jobs that never ran as a failure");
result = run("--label=t", "--job=a::exit 0", "--job=a::exit 0");
assert.notEqual(result.status, 0, "duplicate job names are rejected");
result = run("--label=t", "--list=scripts/does-not-exist.json");
assert.notEqual(result.status, 0, "a missing list fails the run");

console.log("release gate parallel runner contract passed");
