#!/usr/bin/env node

/**
 * Run the required WebKit iPad smoke against a server that belongs only to
 * this invocation. A fixed 4177 port can be held by an abandoned local test
 * process, which otherwise makes a long release gate exercise unknown code or
 * fail before WebKit starts. Keep the browser checks fail-closed while giving
 * every run a fresh loopback endpoint.
 */
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const playwrightCli = path.join(testsRoot, "node_modules", "playwright", "cli.js");
const activeChildren = new Set();

// Every batch is its own Playwright process with its own server port and its
// own artifact directory, so batches can run side by side without sharing
// ports, test-results or report folders. BCOFFENSE_WEBKIT_CONCURRENCY bounds
// how many run at once; the default of 1 keeps the original strict serial run.
const ARTIFACT_ROOT = process.env.BCOFFENSE_E2E_ARTIFACT_DIR
  || path.join(testsRoot, "..", ".gate-artifacts", "webkit-ipad");

// macOS WebKit can lose document state after many unrelated app lifecycles in
// a single browser process. Run each required spec once in a fresh, owned
// process instead. This is not a retry or a reduced matrix: every assertion
// still runs exactly once, and the first failing batch stops the gate.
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
];
const SMOKE_BATCHES = REQUIRED_SPECS.map((spec) => [spec]);
const IPAD_PROJECT_ARGS = ["--project=ipad-portrait", "--project=ipad-landscape"];
// With concurrency, the longest spec runs as one fresh process per iPad
// project so it is not the critical path. Every test still runs exactly once.
const SPLIT_BY_PROJECT_SPECS = new Set(["specs/36-callsheet-save-safety.spec.js"]);
// Launch order only (never membership): the presentation-cache regression
// stays first, then the longest specs start before the short ones so a
// concurrent run is not bounded by a long batch that begins last.
const LONGEST_SPECS_FIRST = [
  "specs/36-callsheet-save-safety.spec.js",
  "specs/35-pending-workspace-ledger.spec.js",
  "specs/35-playbook-key-player-roster.spec.js",
  "specs/34-formatting-and-callsheet-switch.spec.js",
  "specs/35-playbook-actions-concurrency.spec.js",
];

function buildSmokeRuns(concurrency) {
  const runs = [];
  SMOKE_BATCHES.forEach((specs, batchIndex) => {
    const split = concurrency > 1 && specs.every((spec) => SPLIT_BY_PROJECT_SPECS.has(spec));
    const projectSets = split
      ? IPAD_PROJECT_ARGS.map((arg) => [arg])
      : [IPAD_PROJECT_ARGS];
    for (const projectArgs of projectSets) {
      runs.push({
        batchIndex,
        specs,
        projectArgs,
        label: split ? `${projectArgs[0].slice("--project=".length)}` : "",
      });
    }
  });
  if (concurrency <= 1) return runs;
  const rank = (run) => (run.batchIndex === 0
    ? -1
    : LONGEST_SPECS_FIRST.includes(run.specs[0])
      ? LONGEST_SPECS_FIRST.indexOf(run.specs[0])
      : LONGEST_SPECS_FIRST.length);
  return runs
    .map((run, order) => ({ run, order }))
    .sort((a, b) => rank(a.run) - rank(b.run) || a.order - b.order)
    .map(({ run }) => run);
}
const WEBKIT_PROCESS_SETTLE_MS = 1_000;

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
  return Math.min(concurrency, SMOKE_BATCHES.length);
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

function runWebKitIpadSmokeBatch(port, run, concurrency) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const { specs, projectArgs, batchIndex } = run;
  const name = `${batchIndex + 1}/${SMOKE_BATCHES.length}${run.label ? ` ${run.label}` : ""}`;
  const batchLabel = `[batch ${name}]`;
  console.log(`\n[webkit-ipad-smoke] Batch ${name} on ${baseUrl}`);
  const child = spawn(
    process.execPath,
    [
      playwrightCli,
      "test",
      ...projectArgs,
      "--workers=1",
      "--retries=0",
      ...specs,
    ],
    {
      cwd: testsRoot,
      env: {
        ...process.env,
        BASE_URL: baseUrl,
        BCOFFENSE_E2E_LOCAL: "1",
        BCOFFENSE_E2E_LOCAL_DIRECT_LOGIN: "1",
        BCOFFENSE_E2E_PORT: String(port),
        BCOFFENSE_E2E_ARTIFACT_DIR: path.join(
          ARTIFACT_ROOT,
          `batch-${String(batchIndex + 1).padStart(2, "0")}${run.label ? `-${run.label}` : ""}`,
        ),
      },
      stdio: concurrency > 1 ? ["inherit", "pipe", "pipe"] : "inherit",
    },
  );
  activeChildren.add(child);
  if (concurrency > 1) {
    pipeWithPrefix(child.stdout, process.stdout, batchLabel);
    pipeWithPrefix(child.stderr, process.stderr, batchLabel);
  }

  return new Promise((resolve, reject) => {
    child.once("error", reject);
    // `close` waits for Playwright's stdio to close after the runner exits.
    // It is a safer batch boundary than `exit` for WebKit's native teardown.
    child.once("close", (code, signal) => {
      activeChildren.delete(child);
      if (signal) {
        resolve(1);
        return;
      }
      resolve(code ?? 1);
    });
  });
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
  const requestedPort = readRequestedPort(process.env.BCOFFENSE_E2E_PORT);
  const concurrency = readConcurrency(process.env.BCOFFENSE_WEBKIT_CONCURRENCY);
  const runs = buildSmokeRuns(concurrency);
  let nextRun = 0;
  let failed = false;
  let completedBatches = 0;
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
  // concurrency; every batch still runs once, and the first failing batch
  // stops any further batch from starting.
  const runSlot = async () => {
    let ranBatchInSlot = false;
    while (!failed && !interrupted && nextRun < runs.length) {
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
      const exitCode = await runWebKitIpadSmokeBatch(port, run, concurrency);
      ranBatchInSlot = true;
      completedBatches += 1;
      if (exitCode !== 0) failed = true;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, runSlot));
  // Fail closed unless every batch ran to a passing exit.
  process.exitCode = !failed && !interrupted && completedBatches === runs.length ? 0 : 1;
  console.log(
    `[webkit-ipad-smoke] ${completedBatches}/${runs.length} batches completed${failed ? " (failed)" : ""}`,
  );
} catch (error) {
  console.error(`Unable to start the local WebKit iPad smoke: ${error.message}`);
  process.exitCode = 1;
}
