import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

const discoveredTests = readdirSync(join(root, "tests"))
  .filter((file) => file.endsWith(".test.mjs"))
  .map((file) => `tests/${file}`);
assert.deepEqual(
  [...unitTests, ...releaseTests].sort(),
  discoveredTests.sort(),
  "register each Node test in scripts/unit-tests.json or scripts/release-contract-tests.json",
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

// ---------------------------------------------------------------------------
// Clean-checkout gate: it runs from an export of one commit, never the live tree.
// ---------------------------------------------------------------------------
const snapshotRunner = await source("scripts/run-in-head-snapshot.sh");
const deploy = await source("scripts/deploy-cloudflare.sh");
const flakePolicy = await source("scripts/gate-flake-policy.mjs");
assert.match(gate, /exec \.\/scripts\/run-in-head-snapshot\.sh -- bash scripts\/release-quality-gate\.sh/, "the gate re-launches itself inside a snapshot");
assert.match(deploy, /BCOFFENSE_GATE_COMMIT="\$head_commit" \.\/scripts\/release-quality-gate\.sh/, "the deploy pins the gate to the commit it will ship");
assert.match(deploy, /git archive --format=tar "\$head_commit"/, "the deployed files are exported from that commit");
assert.match(deploy, /HEAD moved during the quality gate/, "the deploy refuses if HEAD moved while the gate ran");
assert.doesNotMatch(snapshotRunner + flakePolicy, /--(?:retries=[1-9]|pass-with-no-tests|forbid-only=false)|\|\|\s*true\s*\n\s*exit "\$status"/, "the snapshot runner and flake policy add no retries or bypasses");

// Never inherit the real gate's pins into fixture runs.
const cleanEnv = { ...process.env };
for (const name of Object.keys(cleanEnv)) {
  if (/^BCOFFENSE_(GATE|E2E|FLAKE|TEST_ONLY|WEBKIT)/.test(name)) delete cleanEnv[name];
}
const scratch = await mkdtemp(join(tmpdir(), "bcoffense-gate-contract-"));
try {
  const git = (cwd, ...args) => {
    const out = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=gate", "-c", "user.email=gate@example.com", ...args], { cwd, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim();
  };
  const repo = join(scratch, "repo");
  await mkdir(join(repo, "scripts"), { recursive: true });
  for (const file of ["run-in-head-snapshot.sh", "release-quality-gate.sh"]) {
    await copyFile(new URL(`../scripts/${file}`, import.meta.url), join(repo, "scripts", file));
    await chmod(join(repo, "scripts", file), 0o755);
  }
  await writeFile(join(repo, "package.json"), JSON.stringify({ scripts: { "audit:globals": "echo AUDIT_CWD=$PWD; exit 9" } }));
  await writeFile(join(repo, "marker.txt"), "committed-v1\n");
  git(repo, "init", "-q");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "v1");
  const first = git(repo, "rev-parse", "HEAD");
  await writeFile(join(repo, "marker.txt"), "committed-v2\n");
  git(repo, "commit", "-q", "-am", "v2");
  const second = git(repo, "rev-parse", "HEAD");
  // A dirty tracked file, an untracked file and an ignored dependency folder.
  await writeFile(join(repo, "marker.txt"), "DIRTY-WORKING-TREE\n");
  await writeFile(join(repo, "untracked.txt"), "x\n");
  await mkdir(join(repo, "tests/node_modules/dep"), { recursive: true });
  await writeFile(join(repo, "tests/node_modules/dep/index.js"), "module.exports = 1;\n");

  const snapshot = (args, env = {}) => spawnSync("bash", [join(repo, "scripts/run-in-head-snapshot.sh"), ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...cleanEnv, BCOFFENSE_GATE_SNAPSHOT_PARENT: scratch, REPO_MAIN: repo, ...env },
    timeout: 60_000,
  });

  const probe = 'cat marker.txt; test ! -e untracked.txt && echo NO_UNTRACKED; test -L tests/node_modules && echo DEPS_LINKED; test -f .gate-snapshot-commit && echo MARKED; echo "SNAP=$PWD"; echo "edited-mid-run" > "$REPO_MAIN/marker.txt"; cat marker.txt';
  let out = snapshot(["--", "bash", "-c", probe]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(out.stdout.split("\n").filter((line) => /^(committed|DIRTY|edited|NO_|DEPS_|MARKED)/.test(line)),
    ["committed-v2", "NO_UNTRACKED", "DEPS_LINKED", "MARKED", "committed-v2"],
    "the gate sees the committed HEAD, not dirty or untracked files, and an edit made mid-run does not leak in");
  assert.equal(readFileSync(join(repo, "marker.txt"), "utf8"), "edited-mid-run\n", "the mid-run edit really did land in the working tree");
  assert.match(out.stdout, new RegExp(`\\[gate-snapshot\\] commit ${second}`));
  const snapDir = /SNAP=(.+)/.exec(out.stdout)[1];
  assert.notEqual(snapDir, repo, "the gate does not run in the working tree");
  assert(!existsSync(snapDir), "the snapshot is removed after the run");
  assert(existsSync(join(repo, "tests/node_modules/dep/index.js")), "removing the snapshot never follows the dependency symlink");
  assert.match(readFileSync(join(repo, ".gate-artifacts/gate-runs.log"), "utf8"), new RegExp(`commit=${second} exit=0`), "the run records which commit it was about");

  out = snapshot(["--", "bash", "-c", "cat marker.txt"], { BCOFFENSE_GATE_COMMIT: first });
  assert.match(out.stdout, /^committed-v1$/m, "a pinned commit is what gets tested, even when HEAD is newer");

  out = snapshot(["--", "bash", "-c", 'echo "SNAP=$PWD"; exit 7']);
  assert.equal(out.status, 7, "the command's failure is the gate's failure");
  assert(!existsSync(/SNAP=(.+)/.exec(out.stdout)[1]), "the snapshot is removed after a failing run");
  assert.match(out.stdout, /FAIL \(exit 7\)/);

  for (const bad of ["deadbeef", "0".repeat(40), "HEAD~1"]) {
    out = snapshot(["--", "bash", "-c", "echo RAN"], { BCOFFENSE_GATE_COMMIT: bad });
    assert.notEqual(out.status, 0, `an unusable commit pin (${bad}) fails closed`);
    assert.doesNotMatch(out.stdout, /RAN/, "nothing runs without a verified snapshot");
  }
  out = snapshot(["bash", "-c", "echo RAN"]);
  assert.equal(out.status, 2, "a missing `--` is a usage error");

  const norepo = join(scratch, "norepo");
  await mkdir(join(norepo, "scripts"), { recursive: true });
  await copyFile(new URL("../scripts/run-in-head-snapshot.sh", import.meta.url), join(norepo, "scripts/run-in-head-snapshot.sh"));
  out = spawnSync("bash", [join(norepo, "scripts/run-in-head-snapshot.sh"), "--", "bash", "-c", "echo RAN"], {
    cwd: norepo, encoding: "utf8", env: { ...cleanEnv, BCOFFENSE_GATE_SNAPSHOT_PARENT: scratch },
  });
  assert.notEqual(out.status, 0, "outside a git repository the gate fails closed");
  assert.doesNotMatch(out.stdout, /RAN/);

  // The real gate script, started from the working tree, must re-run itself in
  // a snapshot of HEAD; its first step (stubbed to fail) proves it ran there.
  out = spawnSync("bash", ["scripts/release-quality-gate.sh"], {
    cwd: repo, encoding: "utf8", timeout: 60_000,
    env: { ...cleanEnv, BCOFFENSE_GATE_SNAPSHOT_PARENT: scratch },
  });
  assert.equal(out.status, 9, "a failing first gate step fails the gate: " + out.stdout + out.stderr);
  assert.match(out.stdout, new RegExp(`\\[release-gate\\] running against commit ${second}`));
  const auditCwd = /^AUDIT_CWD=(.+)$/m.exec(out.stdout)?.[1];
  assert(auditCwd && auditCwd !== repo && auditCwd.includes("bcoffense-gate-"), "the gate's checks ran inside the snapshot, not the working tree");
  assert(!existsSync(auditCwd), "the gate's snapshot is removed on failure");

  const editLauncher = 'printf "# edited while running\n" > "$REPO_MAIN/scripts/run-in-head-snapshot.sh"; exit 13';
  out = snapshot(["--", "bash", "-c", editLauncher]);
  assert.equal(out.status, 13, "editing the launcher itself must preserve an in-flight check's exit status");
  assert.match(out.stdout, /FAIL \(exit 13\) for commit .* \(\d+s\)/);
  assert.match(readFileSync(join(repo, ".gate-artifacts/gate-runs.log"), "utf8"),
    new RegExp(`commit=${second} exit=13 elapsed=\\d+s`), "editing the launcher cannot interrupt result logging");
} finally {
  await rm(scratch, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Flake policy: a failed batch's failing tests get ONE isolated rerun.
// ---------------------------------------------------------------------------
const policy = await import(new URL("../scripts/gate-flake-policy.mjs", import.meta.url));
const testReport = (tests) => ({
  errors: [],
  stats: { unexpected: tests.filter((t) => t.status === "unexpected").length },
  suites: tests.map((t) => ({
    title: t.file, file: t.file, specs: [],
    suites: [{ title: "Group", file: t.file, specs: [{ title: t.title, file: t.file, line: t.line, tests: [{ projectName: t.project, status: t.status, results: [{ error: t.message ? { message: t.message } : undefined }] }] }] }],
  })),
});
const sample = { file: "04-x.spec.js", line: 12, project: "ipad-portrait", title: "does a thing", status: "unexpected", message: "\u001b[31mTimeout\u001b[39m of 45000ms exceeded" };
const plan = policy.planIsolatedRerun(testReport([sample, { ...sample, line: 30, title: "fine", status: "expected", message: "" }]));
assert(plan.eligible && plan.failures.length === 1, "one failing test is a flake candidate");
assert.equal(plan.failures[0].title, "Group › does a thing");
assert.equal(plan.failures[0].message, "Timeout of 45000ms exceeded", "the first-failure message is recorded without terminal colors");
assert.deepEqual(policy.isolatedRerunArgs(plan.failures), { projects: ["--project=ipad-portrait"], targets: ["specs/04-x.spec.js:12"] });
assert(!policy.planIsolatedRerun(null).eligible, "no report means a crash, never a flake");
assert(!policy.planIsolatedRerun({ ...testReport([sample]), errors: [{ message: "boom" }] }).eligible, "suite-level errors are never a flake");
assert(!policy.planIsolatedRerun(testReport([1, 2, 3, 4].map((n) => ({ ...sample, line: n })))).eligible, "a broad failure is a regression, not a flake");
const passed = testReport([{ ...sample, status: "expected", message: "" }]);
assert(policy.judgeRerun(plan.failures, passed, 0).passed, "an isolated pass clears the failure");
assert(!policy.judgeRerun(plan.failures, passed, 1).passed, "a non-zero rerun exit is a failure");
assert(!policy.judgeRerun(plan.failures, testReport([]), 0).passed, "a rerun that never ran the failing test is a failure");
assert(!policy.judgeRerun(plan.failures, null, 0).passed, "a rerun without a report is a failure");
assert(!policy.judgeRerun(plan.failures, testReport([sample]), 0).passed, "a test that fails again is a failure");

// End to end through the real launcher with a fake Playwright CLI.
const flakeDir = await mkdtemp(join(tmpdir(), "bcoffense-flake-contract-"));
try {
  const fakeCli = join(flakeDir, "fake-playwright.mjs");
  await writeFile(fakeCli, `
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const args = process.argv.slice(3);
const targets = args.filter((arg) => arg.startsWith("specs/"));
const projects = args.filter((arg) => arg.startsWith("--project=")).map((arg) => arg.slice(10));
const rerun = targets.some((target) => /:\\d+$/.test(target));
const shard = args.find((arg) => arg.startsWith("--shard="));
appendFileSync(process.env.FAKE_INVOCATIONS, JSON.stringify({ args, rerun, port: process.env.BCOFFENSE_E2E_PORT }) + "\\n");
const mode = process.env.FAKE_MODE;
const failSpec = mode === "shard-flake" ? "36-callsheet-save-safety" : "19-player-presentation-diagram-cache";
const tests = [];
for (const target of targets) {
  const file = target.replace(/^specs\\//, "").replace(/:\\d+$/, "");
  for (const project of projects) {
    const bad = target.includes(failSpec) && project === "ipad-landscape" && (!shard || shard === "--shard=2/4");
    const failing = bad && (!rerun ? mode !== "pass" : mode === "persistent");
    const count = mode === "many" && bad && !rerun ? 4 : 1;
    for (let n = 0; n < count; n += 1) {
      tests.push({ file, line: 42 + n, project, title: "keeps the thing working " + n, failing });
    }
  }
}
const report = {
  errors: [], stats: { unexpected: tests.filter((t) => t.failing).length },
  suites: tests.map((t) => ({ title: t.file, file: t.file, specs: [], suites: [{ title: "Group", file: t.file, specs: [{
    title: t.title, file: t.file, line: t.line,
    tests: [{ projectName: t.project, status: t.failing ? "unexpected" : "expected",
      results: [{ error: t.failing ? { message: "Test timeout of 45000ms exceeded under load" } : undefined }] }],
  }] }] })),
};
if (mode !== "crash" || !targets.some((target) => target.includes(failSpec))) {
  mkdirSync(path.dirname(process.env.BCOFFENSE_E2E_JSON_REPORT), { recursive: true });
  writeFileSync(process.env.BCOFFENSE_E2E_JSON_REPORT, JSON.stringify(report));
}
process.exit(tests.some((t) => t.failing) || (mode === "crash" && targets.some((target) => target.includes(failSpec))) ? 1 : 0);
`);
  let invocation = 0;
  const launch = (mode, ...args) => {
    const dir = join(flakeDir, `${mode}-${invocation++}`);
    mkdirSync(dir, { recursive: true });
    const out = spawnSync(process.execPath, ["tests/run-local-webkit-ipad-smoke.mjs", ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 120_000,
      env: {
        ...cleanEnv,
        BCOFFENSE_TEST_ONLY_PLAYWRIGHT_CLI: fakeCli,
        BCOFFENSE_TEST_ONLY_SETTLE_MS: "0",
        BCOFFENSE_WEBKIT_CONCURRENCY: "4",
        BCOFFENSE_E2E_ARTIFACT_DIR: join(dir, "artifacts"),
        BCOFFENSE_FLAKE_LOG: join(dir, "flakes.log"),
        FAKE_INVOCATIONS: join(dir, "invocations.log"),
        FAKE_MODE: mode,
      },
    });
    assert.ifError(out.error);
    const invocations = existsSync(join(dir, "invocations.log"))
      ? readFileSync(join(dir, "invocations.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line))
      : [];
    const flakeLog = existsSync(join(dir, "flakes.log")) ? readFileSync(join(dir, "flakes.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
    return { out, invocations, flakeLog, all: out.stdout + out.stderr };
  };

  const expectedBatches = 35;
  let launched = launch("pass");
  assert.equal(launched.out.status, 0, launched.all);
  assert.equal(launched.invocations.length, expectedBatches, "a clean run runs every batch exactly once");
  assert.equal(launched.invocations.filter((call) => call.rerun).length, 0);
  assert.equal(launched.flakeLog.length, 0, "a clean run records no flakes");
  assert(launched.invocations.every((call) => call.args.includes("--retries=0") && call.args.includes("--workers=1")), "batches still run with --retries=0 and one worker");

  const fullRun = launched.invocations;
  const partitions = Array.from({ length: 8 }, (_, index) => launch("pass", `--partition=${index + 1}/8`));
  for (const partition of partitions) assert.equal(partition.out.status, 0, partition.all);
  const callKey = ({ args }) => args.join(" ");
  const combined = partitions.flatMap((partition) => partition.invocations.map(callKey)).sort();
  assert.deepEqual(combined, fullRun.map(callKey).sort(), "the eight CI partitions cover the complete local plan exactly once");
  assert.equal(new Set(combined).size, combined.length, "no batch is duplicated between or within partitions");
  const acrossProjects = ["--project=ipad-portrait", "--project=ipad-landscape"];
  const heavyBatchFiles = ["specs/36-callsheet-save-safety.spec.js", "specs/35-pending-workspace-ledger.spec.js"];
  for (const partition of partitions.slice(0, 6)) {
    const heavyBatches = partition.invocations.filter(({ args }) => heavyBatchFiles.some((file) => args.includes(file)));
    assert.equal(heavyBatches.length, 1, "each shared runner receives one Call Sheet or workspace ledger batch");
  }
  const callSheetShards = fullRun.filter(({ args }) => args.includes(heavyBatchFiles[0]));
  assert.deepEqual(callSheetShards.map(({ args }) => args.find((arg) => arg.startsWith("--shard="))).sort(), [
    "--shard=1/4", "--shard=2/4", "--shard=3/4", "--shard=4/4",
  ]);
  assert(callSheetShards.every(({ args }) => args.includes("--fully-parallel") && acrossProjects.every((project) => args.includes(project))),
    "Call Sheet shards partition tests across both iPad projects");
  const bulletinFile = "specs/41-team-stream.spec.js";
  const bulletinPartitions = partitions.filter(({ invocations }) => invocations.some(({ args }) => args.includes(bulletinFile)));
  assert.equal(bulletinPartitions.length, 2, "each Bulletin Board orientation uses a different CI runner");
  const bulletinBatches = fullRun.filter(({ args }) => args.includes(bulletinFile));
  assert.deepEqual(bulletinBatches.map(({ args }) => args.filter((arg) => arg.startsWith("--project="))).sort(),
    acrossProjects.map((project) => [project]).sort(), "each Bulletin Board batch covers exactly one iPad project");
  assert(bulletinPartitions.every(({ invocations }) => invocations.length === 1),
    "the long Bulletin Board batches have dedicated runners for testing and isolated reruns");

  for (const args of [["--partition=0/8"], ["--partition=9/8"], ["--partition=1/6"], ["--partition=1/8", "--partition=2/8"], ["--grep=anything"]]) {
    const invalid = launch("pass", ...args);
    assert.notEqual(invalid.out.status, 0, `invalid arguments (${args}) fail`);
    assert.equal(invalid.invocations.length, 0, "invalid arguments fail before opening a browser");
  }

  launched = launch("flake");
  assert.equal(launched.out.status, 0, "a failure that passes in isolation does not fail the gate: " + launched.all);
  const reruns = launched.invocations.filter((call) => call.rerun);
  assert.equal(reruns.length, 1, "exactly one isolated rerun happens");
  assert.deepEqual(reruns[0].args.filter((arg) => arg !== "test"), ["--project=ipad-landscape", "--workers=1", "--retries=0", "specs/19-player-presentation-diagram-cache.spec.js:42"],
    "the rerun is only the failing test, in one project, with one worker and no retries");
  assert.equal(launched.invocations.length, expectedBatches + 1, "every batch still ran once, plus the single rerun");
  assert.equal(new Set(launched.invocations.map((call) => call.port)).size, expectedBatches + 1, "the rerun gets a fresh server port");
  assert.match(launched.out.stderr, /FLAKE: 19-player-presentation-diagram-cache\.spec\.js › Group › keeps the thing working 0 \[ipad-landscape\]/, "a loud FLAKE record names spec, test and project");
  assert.match(launched.out.stderr, /first failure: Test timeout of 45000ms exceeded under load/, "the FLAKE record carries the first-failure message");
  assert.match(launched.out.stderr, /FLAKE SUMMARY: 1 test\(s\)/);
  assert.equal(launched.flakeLog.length, 1, "the flake is appended to the flake log");
  assert.deepEqual(
    [launched.flakeLog[0].spec, launched.flakeLog[0].title, launched.flakeLog[0].project, launched.flakeLog[0].firstFailure],
    ["19-player-presentation-diagram-cache.spec.js", "Group › keeps the thing working 0", "ipad-landscape", "Test timeout of 45000ms exceeded under load"],
  );
  assert(launched.out.stdout.includes(`${expectedBatches}/${expectedBatches} batches completed`));

  launched = launch("shard-flake", "--partition=2/8");
  assert.equal(launched.out.status, 0, launched.all);
  const shardReruns = launched.invocations.filter((call) => call.rerun);
  assert.equal(shardReruns.length, 1, "a sharded failure gets one fresh rerun");
  assert.deepEqual(shardReruns[0].args, ["--project=ipad-landscape", "--workers=1", "--retries=0", "specs/36-callsheet-save-safety.spec.js:42"],
    "the isolated rerun targets the exact failure without inheriting shard arguments");

  launched = launch("persistent");
  assert.notEqual(launched.out.status, 0, "a test that fails again in isolation fails the gate");
  assert.equal(launched.invocations.filter((call) => call.rerun).length, 1, "a persistent failure is re-run once, never more");
  assert.match(launched.out.stderr, /Persistent failure/);
  assert.equal(launched.flakeLog.length, 0, "a persistent failure is not recorded as a flake");

  for (const mode of ["crash", "many"]) {
    launched = launch(mode);
    assert.notEqual(launched.out.status, 0, `${mode}: a real failure fails the gate`);
    assert.equal(launched.invocations.filter((call) => call.rerun).length, 0, `${mode}: no isolated rerun is attempted`);
    assert.equal(launched.flakeLog.length, 0);
  }
} finally {
  await rm(flakeDir, { recursive: true, force: true });
}

console.log("release gate parallel runner contract passed");
