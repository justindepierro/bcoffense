#!/usr/bin/env node

/**
 * Run the required WebKit iPad smoke against a server that belongs only to
 * this invocation. A fixed 4177 port can be held by an abandoned local test
 * process, which otherwise makes a long release gate exercise unknown code or
 * fail before WebKit starts. Keep the browser checks fail-closed while giving
 * every run a fresh loopback endpoint.
 */
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
// The test-only overrides let the gate's contract test drive this launcher with
// a fake Playwright CLI. scripts/run-in-head-snapshot.sh unsets them, so a
// release gate always uses the real CLI and the real settle delay.
const playwrightCli = process.env.BCOFFENSE_TEST_ONLY_PLAYWRIGHT_CLI
  || path.join(testsRoot, "node_modules", "playwright", "cli.js");
const activeChildren = new Set();
const {
  isolatedRerunArgs,
  judgeRerun,
  planIsolatedRerun,
  readJsonReport,
  formatFlake,
  recordFlakes,
} = await import(pathToFileURL(path.join(testsRoot, "..", "scripts", "gate-flake-policy.mjs")).href);

// Every batch is its own Playwright process with its own server port and its
// own artifact directory, so batches can run side by side without sharing
// ports, test-results or report folders. BCOFFENSE_WEBKIT_CONCURRENCY bounds
// how many run at once; the default of 1 keeps the original strict serial run.
const GATE_ARTIFACT_ROOT = process.env.BCOFFENSE_GATE_ARTIFACT_ROOT
  || path.join(testsRoot, "..", ".gate-artifacts");
const ARTIFACT_ROOT = process.env.BCOFFENSE_E2E_ARTIFACT_DIR
  || path.join(GATE_ARTIFACT_ROOT, "webkit-ipad");
const FLAKE_LOG = process.env.BCOFFENSE_FLAKE_LOG || path.join(GATE_ARTIFACT_ROOT, "flakes.log");

// macOS WebKit can lose document state after many unrelated app lifecycles in
// a single browser process. Run each spec or portion of a long spec in a fresh
// process. Every batch runs with --retries=0. The flake policy re-runs a failed
// batch's failing tests once in isolation and fails the gate if they fail again.
const REQUIRED_SPECS = [
  "specs/19-player-presentation-diagram-cache.spec.js",
  "specs/04-responsive.spec.js",
  "specs/11-playbook-tablet-drawers.spec.js",
  "specs/12-tablet-blocking-layers.spec.js",
  "specs/13-wristband-tablet-rail.spec.js",
  "specs/15-gameplan-tablet-rail.spec.js",
  "specs/16-tablet-usable-height-layers.spec.js",
  "specs/23-reorder-modal-layers.spec.js",
  "specs/24-playbook-deferred-layers.spec.js",
  "specs/25-player-playbook-tablet-touch.spec.js",
  "specs/26-playbook-print-layer.spec.js",
  "specs/28-callsheet-ipad-portrait-controls.spec.js",
  "specs/29-compact-tablet-quick-tools.spec.js",
  "specs/30-player-ipad-header.spec.js",
  "specs/31-player-ipad-study-surface.spec.js",
  "specs/32-staff-ipad-shell.spec.js",
  "specs/32-team-ops-ipad.spec.js",
  "specs/32-staff-workspace-surface.spec.js",
  "specs/33-coach-inbox-ipad-layer.spec.js",
  "specs/34-staff-account-task-surfaces.spec.js",
  "specs/34-formatting-and-callsheet-switch.spec.js",
  "specs/35-playbook-actions-concurrency.spec.js",
  "specs/35-playbook-key-player-roster.spec.js",
  "specs/35-pending-workspace-ledger.spec.js",
  "specs/36-callsheet-save-safety.spec.js",
  "specs/41-team-stream.spec.js",
  "specs/44-team-calendar.spec.js",
];
const IPAD_PROJECT_ARGS = ["--project=ipad-portrait", "--project=ipad-landscape"];
const SHARED_PARTITION_COUNT = 6;
const PARTITION_COUNT = SHARED_PARTITION_COUNT + IPAD_PROJECT_ARGS.length;
const CALL_SHEET_SPEC = "specs/36-callsheet-save-safety.spec.js";
const BULLETIN_BOARD_SPEC = "specs/41-team-stream.spec.js";
const CALL_SHEET_SHARDS = 4;
const SPLIT_BY_PROJECT_SPECS = [
  "specs/35-pending-workspace-ledger.spec.js",
  "specs/35-playbook-key-player-roster.spec.js",
  "specs/34-formatting-and-callsheet-switch.spec.js",
  BULLETIN_BOARD_SPEC,
  "specs/35-playbook-actions-concurrency.spec.js",
];

function readPartition(args) {
  if (!args.length) return null;
  const match = args.length === 1 && /^--partition=(\d+)\/(\d+)$/.exec(args[0]);
  const index = match && Number(match[1]);
  if (!match || Number(match[2]) !== PARTITION_COUNT || index < 1 || index > PARTITION_COUNT) {
    throw new Error(`Expected --partition=1/${PARTITION_COUNT} through --partition=${PARTITION_COUNT}/${PARTITION_COUNT}, or no arguments for the full suite.`);
  }
  return index;
}

function buildSmokeRuns(partition) {
  // Distribute the four Call Sheet shards and both workspace ledger
  // orientations among the shared runners. Each Bulletin Board orientation
  // gets its own runner so that an isolated retry fits within the job limit.
  const slowSpecs = [CALL_SHEET_SPEC, ...SPLIT_BY_PROJECT_SPECS].filter((spec) => REQUIRED_SPECS.includes(spec));
  const orderedSpecs = [...slowSpecs, ...REQUIRED_SPECS.filter((spec) => !slowSpecs.includes(spec))];
  const runs = orderedSpecs.flatMap((spec) => {
    const batchIndex = REQUIRED_SPECS.indexOf(spec);
    if (spec === CALL_SHEET_SPEC) {
      // Both projects participate in a test-level partition. All Call Sheet
      // tests are independent, so a file-level split would leave one runner
      // with an entire slow orientation.
      return Array.from({ length: CALL_SHEET_SHARDS }, (_, index) => {
        const shard = index + 1;
        return {
          batchIndex,
          spec,
          projectArgs: IPAD_PROJECT_ARGS,
          shardArgs: ["--fully-parallel", `--shard=${shard}/${CALL_SHEET_SHARDS}`],
          label: `shard-${shard}-of-${CALL_SHEET_SHARDS}`,
        };
      });
    }
    if (SPLIT_BY_PROJECT_SPECS.includes(spec)) {
      return IPAD_PROJECT_ARGS.map((project) => ({
        batchIndex, spec, projectArgs: [project], label: project.slice("--project=".length),
      }));
    }
    return [{ batchIndex, spec, projectArgs: IPAD_PROJECT_ARGS, label: "" }];
  });
  let selected = runs;
  if (partition > SHARED_PARTITION_COUNT) {
    const project = IPAD_PROJECT_ARGS[partition - SHARED_PARTITION_COUNT - 1];
    selected = runs.filter(({ spec, projectArgs }) => spec === BULLETIN_BOARD_SPEC && projectArgs.includes(project));
  } else if (partition) {
    selected = runs.filter(({ spec }) => spec !== BULLETIN_BOARD_SPEC)
      .filter((_, index) => index % SHARED_PARTITION_COUNT === partition - 1);
  }
  // Start the presentation-cache regression before any other selected batch.
  return [...selected.filter((run) => run.batchIndex === 0), ...selected.filter((run) => run.batchIndex !== 0)];
}
const WEBKIT_PROCESS_SETTLE_MS = process.env.BCOFFENSE_TEST_ONLY_SETTLE_MS === undefined
  ? 1_000
  : Number(process.env.BCOFFENSE_TEST_ONLY_SETTLE_MS);

function readRequestedPort(value) {
  if (!value) return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("BCOFFENSE_E2E_PORT must be an integer from 1024 through 65535.");
  }
  return port;
}

function findFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close(() => reject(new Error("Could not allocate a local E2E port.")));
        return;
      }
      probe.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

function readConcurrency(value) {
  if (!value) return 1;
  const concurrency = Number(value);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("BCOFFENSE_WEBKIT_CONCURRENCY must be a positive integer.");
  }
  return concurrency;
}

function pipeWithPrefix(stream, target, prefix) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    pending += chunk;
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) target.write(`${prefix} ${line}\n`);
  });
  stream.on("end", () => {
    if (pending) target.write(`${prefix} ${pending}\n`);
  });
}

const batchName = (run) => `${run.batchIndex + 1}/${REQUIRED_SPECS.length}${run.label ? ` ${run.label}` : ""}`;
const batchArtifactDir = (run) => path.join(
  ARTIFACT_ROOT,
  `batch-${String(run.batchIndex + 1).padStart(2, "0")}${run.label ? `-${run.label}` : ""}`,
);

// One fresh Playwright process on its own port. The JSON report is removed
// first so a crash can never be mistaken for a previous run's failure list.
function spawnPlaywright({ port, projectArgs, shardArgs = [], targets, artifactDir, outputPrefix, pipeOutput }) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const jsonReport = path.join(artifactDir, "results.json");
  rmSync(jsonReport, { force: true });
  const child = spawn(
    process.execPath,
    [
      playwrightCli,
      "test",
      ...projectArgs,
      "--workers=1",
      "--retries=0",
      ...shardArgs,
      ...targets,
    ],
    {
      cwd: testsRoot,
      env: {
        ...process.env,
        BASE_URL: baseUrl,
        BCOFFENSE_E2E_LOCAL: "1",
        BCOFFENSE_E2E_LOCAL_DIRECT_LOGIN: "1",
        BCOFFENSE_E2E_PORT: String(port),
        BCOFFENSE_E2E_ARTIFACT_DIR: artifactDir,
        BCOFFENSE_E2E_JSON_REPORT: jsonReport,
      },
      stdio: pipeOutput ? ["inherit", "pipe", "pipe"] : "inherit",
    },
  );
  activeChildren.add(child);
  if (pipeOutput) {
    pipeWithPrefix(child.stdout, process.stdout, outputPrefix);
    pipeWithPrefix(child.stderr, process.stderr, outputPrefix);
  }

  return new Promise((resolve, reject) => {
    child.once("error", reject);
    // `close` waits for Playwright's stdio to close after the runner exits.
    // It is a safer batch boundary than `exit` for WebKit's native teardown.
    child.once("close", (code, signal) => {
      activeChildren.delete(child);
      resolve({ code: signal ? 1 : (code ?? 1), jsonReport });
    });
  });
}

function runWebKitIpadSmokeBatch(port, run, concurrency) {
  const name = batchName(run);
  console.log(`\n[webkit-ipad-smoke] Batch ${name} on http://127.0.0.1:${port}`);
  return spawnPlaywright({
    port,
    projectArgs: run.projectArgs,
    shardArgs: run.shardArgs,
    targets: [run.spec],
    artifactDir: batchArtifactDir(run),
    outputPrefix: `[batch ${name}]`,
    pipeOutput: concurrency > 1,
  });
}

// Flake policy. Runs after every other batch has stopped, so the failing tests
// get the machine to themselves: a fresh process, one worker, no retries.
async function resolveFailedBatches(failures, allocatePort) {
  const flakes = [];
  let recoveredBatches = 0;
  for (const failure of failures) {
    const name = batchName(failure.run);
    const plan = planIsolatedRerun(readJsonReport(failure.jsonReport));
    if (!plan.eligible) {
      console.error(`[webkit-ipad-smoke] FAIL batch ${name}: ${plan.reason}; no isolated rerun.`);
      return { ok: false, flakes, recoveredBatches };
    }
    await waitForWebKitProcessSettlement();
    const { projects, targets } = isolatedRerunArgs(plan.failures);
    const port = await allocatePort();
    console.warn(
      `[webkit-ipad-smoke] Batch ${name} failed ${plan.failures.length} test(s); re-running only those once in isolation: ${plan.failures.map((test) => test.title).join("; ")}`,
    );
    const rerun = await spawnPlaywright({
      port,
      projectArgs: projects,
      targets,
      artifactDir: `${batchArtifactDir(failure.run)}-rerun`,
      outputPrefix: `[rerun ${name}]`,
      pipeOutput: true,
    });
    const verdict = judgeRerun(plan.failures, readJsonReport(rerun.jsonReport), rerun.code);
    if (!verdict.passed) {
      console.error(`[webkit-ipad-smoke] FAIL batch ${name}: ${verdict.detail}. Persistent failure.`);
      return { ok: false, flakes, recoveredBatches };
    }
    for (const flake of plan.failures) {
      console.error(`\n${"!".repeat(72)}\n[webkit-ipad-smoke] ${formatFlake(flake, { batch: name })}\n${"!".repeat(72)}\n`);
    }
    recordFlakes(FLAKE_LOG, plan.failures, { suite: "webkit-ipad", batch: name });
    flakes.push(...plan.failures);
    recoveredBatches += 1;
  }
  return { ok: true, flakes, recoveredBatches };
}

function waitForWebKitProcessSettlement() {
  return new Promise((resolve) => setTimeout(resolve, WEBKIT_PROCESS_SETTLE_MS));
}

let interrupted = false;
function forwardSignal(signal) {
  interrupted = true;
  for (const child of activeChildren) {
    if (!child.killed) child.kill(signal);
  }
}

process.once("SIGINT", () => forwardSignal("SIGINT"));
process.once("SIGTERM", () => forwardSignal("SIGTERM"));

try {
  const partition = readPartition(process.argv.slice(2));
  const requestedPort = readRequestedPort(process.env.BCOFFENSE_E2E_PORT);
  const runs = buildSmokeRuns(partition);
  if (runs.length === 0) throw new Error("The WebKit iPad plan does not contain any batches for this run.");
  const concurrency = Math.min(readConcurrency(process.env.BCOFFENSE_WEBKIT_CONCURRENCY), runs.length);
  if (partition) console.log(`[webkit-ipad-smoke] Partition ${partition}/${PARTITION_COUNT}: ${runs.length} batches`);
  let nextRun = 0;
  let failed = false;
  let completedBatches = 0;
  const pendingFailures = [];
  const flakes = [];
  const claimedPorts = new Set();
  const allocatePort = async () => {
    for (;;) {
      const port = await findFreeLoopbackPort();
      if (!claimedPorts.has(port)) {
        claimedPorts.add(port);
        return port;
      }
    }
  };

  // Each slot runs batches one after another, with the same short native
  // WebKit cleanup turn between its own consecutive batches. Slots only add
  // concurrency. The first failing batch stops any further batch from starting;
  // once the running batches drain, its failing tests get one isolated rerun
  // (flake policy) and the remaining batches start only if that rerun passes.
  const runSlot = async () => {
    let ranBatchInSlot = false;
    while (pendingFailures.length === 0 && !interrupted && nextRun < runs.length) {
      const run = runs[nextRun];
      nextRun += 1;
      if (ranBatchInSlot) {
        // Give the previous native WebKit process one short cleanup turn before
        // the next clean browser starts. This bounds the lifecycle race without
        // retrying tests or extending any product-test timeout.
        await waitForWebKitProcessSettlement();
      }
      // A requested port remains useful while debugging the first batch. Every
      // later batch gets its own port so a delayed WebKit/web-server teardown
      // cannot attach the next strict check to stale app state.
      const port = run.batchIndex === 0 && requestedPort
        ? requestedPort
        : await allocatePort();
      const result = await runWebKitIpadSmokeBatch(port, run, concurrency);
      ranBatchInSlot = true;
      if (result.code === 0) completedBatches += 1;
      else pendingFailures.push({ run, ...result });
    }
  };
  while (!failed && !interrupted && nextRun < runs.length) {
    await Promise.all(Array.from({ length: concurrency }, runSlot));
    if (!pendingFailures.length) break;
    if (interrupted) break;
    const outcome = await resolveFailedBatches(pendingFailures.splice(0), allocatePort);
    flakes.push(...outcome.flakes);
    completedBatches += outcome.recoveredBatches;
    if (!outcome.ok) failed = true;
  }
  // Fail closed unless every batch ran to a passing exit (or an isolated rerun
  // of its failing tests passed).
  process.exitCode = !failed && !interrupted && completedBatches === runs.length ? 0 : 1;
  console.log(
    `[webkit-ipad-smoke] ${completedBatches}/${runs.length} batches completed${failed ? " (failed)" : ""}`,
  );
  if (flakes.length) {
    console.error(
      `[webkit-ipad-smoke] FLAKE SUMMARY: ${flakes.length} test(s) failed once and passed in isolation; recorded in ${FLAKE_LOG}`,
    );
  }
} catch (error) {
  console.error(`Unable to start the local WebKit iPad smoke: ${error.message}`);
  process.exitCode = 1;
}
