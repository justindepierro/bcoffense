#!/usr/bin/env node

/**
 * Bounded-concurrency job runner for the release gate.
 *
 * Every job still runs exactly once with its original command, no retries and
 * no skips. The runner exits non-zero if ANY job fails, if a job could not be
 * launched, or if the number of jobs that ran differs from the number listed.
 *
 *   --list=FILE         JSON array of node test files; each runs as `node FILE`
 *   --job=NAME::COMMAND shell command (repeatable)
 *   --label=NAME        prefix for summary lines
 *   --concurrency=N     max parallel jobs (default: cores - 2, at least 1)
 *   --stream            print each job's output live, prefixed with [NAME]
 *                       (default: buffer and print only when the job fails)
 *   --fail-fast         on the first failure stop launching and terminate
 *                       running jobs (the gate still exits non-zero)
 *
 * Each job gets BCOFFENSE_E2E_ARTIFACT_DIR so concurrent Playwright runs never
 * clean each other's output or HTML report directories. Artifacts go under
 * BCOFFENSE_GATE_ARTIFACT_ROOT (set by the snapshot runner so they outlive the
 * throwaway snapshot) or, by default, <repo>/.gate-artifacts.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KILL_GRACE_MS = 5_000;

function parseArgs(argv) {
  const options = {
    label: "parallel",
    concurrency: Math.max(1, os.cpus().length - 2),
    stream: false,
    failFast: false,
    lists: [],
    jobs: [],
  };
  for (const arg of argv) {
    if (arg === "--stream") options.stream = true;
    else if (arg === "--fail-fast") options.failFast = true;
    else if (arg.startsWith("--label=")) options.label = arg.slice(8);
    else if (arg.startsWith("--list=")) options.lists.push(arg.slice(7));
    else if (arg.startsWith("--job=")) {
      const spec = arg.slice(6);
      const separator = spec.indexOf("::");
      if (separator < 1 || separator + 2 >= spec.length) {
        throw new Error(`--job must look like NAME::COMMAND (got "${spec}")`);
      }
      options.jobs.push({
        name: spec.slice(0, separator),
        command: spec.slice(separator + 2),
        shell: true,
      });
    } else if (arg.startsWith("--concurrency=")) {
      const value = Number(arg.slice(14));
      if (!Number.isInteger(value) || value < 1) throw new Error("--concurrency must be a positive integer");
      options.concurrency = value;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function loadList(file) {
  const entries = JSON.parse(readFileSync(path.resolve(root, file), "utf8"));
  if (!Array.isArray(entries) || !entries.length || entries.some((entry) => typeof entry !== "string")) {
    throw new Error(`${file} must be a non-empty JSON array of file paths`);
  }
  if (new Set(entries).size !== entries.length) {
    throw new Error(`${file} lists the same test more than once`);
  }
  const missing = entries.filter((entry) => !existsSync(path.resolve(root, entry)));
  if (missing.length) throw new Error(`${file} lists missing files: ${missing.join(", ")}`);
  return entries.map((entry) => ({ name: entry, file: entry, shell: false }));
}

function buildJobs(options) {
  const jobs = [...options.lists.flatMap(loadList), ...options.jobs];
  const names = new Set();
  for (const job of jobs) {
    if (names.has(job.name)) throw new Error(`Duplicate job name: ${job.name}`);
    names.add(job.name);
  }
  if (!jobs.length) throw new Error("No jobs to run");
  return jobs;
}

const options = (() => {
  try {
    return parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[run-parallel] ${error.message}`);
    process.exit(2);
  }
})();

let jobs;
try {
  jobs = buildJobs(options);
} catch (error) {
  console.error(`[${options.label}] ${error.message}`);
  process.exit(1);
}

const running = new Map();
const results = [];
let nextIndex = 0;
let failed = false;
let interrupted = false;

function safeArtifactName(name) {
  return name.replace(/[^A-Za-z0-9._-]+/g, "-");
}

function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group already exited between the check and the signal.
  }
}

function terminateRunning() {
  for (const { child } of running.values()) {
    killGroup(child, "SIGTERM");
    setTimeout(() => killGroup(child, "SIGKILL"), KILL_GRACE_MS).unref();
  }
}

function makeLineWriter(name, target) {
  let pending = "";
  return {
    write(chunk) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const line of lines) target.write(`[${name}] ${line}\n`);
    },
    flush() {
      if (pending) target.write(`[${name}] ${pending}\n`);
      pending = "";
    },
  };
}

function runJob(job) {
  const started = Date.now();
  const artifactRoot = process.env.BCOFFENSE_GATE_ARTIFACT_ROOT || path.join(root, ".gate-artifacts");
  const artifactDir = path.join(artifactRoot, safeArtifactName(job.name));
  const [command, args] = job.shell ? ["bash", ["-c", job.command]] : [process.execPath, [job.file]];
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, BCOFFENSE_E2E_ARTIFACT_DIR: artifactDir },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });

  const buffered = [];
  const writers = options.stream
    ? { out: makeLineWriter(job.name, process.stdout), err: makeLineWriter(job.name, process.stderr) }
    : null;
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => (writers ? writers.out.write(chunk) : buffered.push(chunk)));
  child.stderr.on("data", (chunk) => (writers ? writers.err.write(chunk) : buffered.push(chunk)));

  return new Promise((resolve) => {
    let launchError = null;
    child.once("error", (error) => { launchError = error; });
    // `close` fires after both stdio streams end, so no output is lost.
    child.once("close", (code, signal) => {
      writers?.out.flush();
      writers?.err.flush();
      const ok = !launchError && !signal && code === 0;
      resolve({
        job,
        ok,
        code,
        signal,
        launchError,
        seconds: (Date.now() - started) / 1000,
        output: buffered.join(""),
      });
    });
    running.set(job.name, { child });
  });
}

function report(result) {
  const seconds = `${result.seconds.toFixed(1)}s`;
  if (result.ok) {
    if (options.stream || jobs.length <= 12) console.log(`[${options.label}] PASS ${result.job.name} (${seconds})`);
    return;
  }
  const reason = result.launchError
    ? `failed to launch: ${result.launchError.message}`
    : result.signal
      ? `terminated by ${result.signal}`
      : `exit code ${result.code}`;
  console.error(`\n[${options.label}] FAIL ${result.job.name} (${seconds}, ${reason})`);
  if (!options.stream && result.output) {
    console.error(result.output.endsWith("\n") ? result.output : `${result.output}\n`);
  }
}

function forwardSignal(signal) {
  interrupted = true;
  failed = true;
  terminateRunning();
  // Let the children exit through their own handlers; do not leave orphans.
  setTimeout(() => process.exit(signal === "SIGINT" ? 130 : 143), KILL_GRACE_MS + 500).unref();
}
process.once("SIGINT", () => forwardSignal("SIGINT"));
process.once("SIGTERM", () => forwardSignal("SIGTERM"));

const startedAt = Date.now();
console.log(
  `[${options.label}] running ${jobs.length} job(s), concurrency ${Math.min(options.concurrency, jobs.length)}`,
);

async function worker() {
  while (!interrupted && !(failed && options.failFast)) {
    const index = nextIndex;
    if (index >= jobs.length) return;
    nextIndex += 1;
    const job = jobs[index];
    if (options.stream) console.log(`[${options.label}] START ${job.name}`);
    const result = await runJob(job);
    running.delete(job.name);
    results.push(result);
    report(result);
    if (!result.ok) {
      failed = true;
      if (options.failFast) terminateRunning();
    }
  }
}

await Promise.all(Array.from({ length: Math.min(options.concurrency, jobs.length) }, worker));

const passed = results.filter((result) => result.ok).length;
const total = (Date.now() - startedAt) / 1000;
const notRun = jobs.length - results.length;
// Fail closed if anything was skipped, dropped, or double-counted.
const accounted = results.length + notRun === jobs.length && new Set(results.map((r) => r.job.name)).size === results.length;
if (failed || notRun > 0 || passed !== jobs.length || !accounted) {
  console.error(
    `[${options.label}] FAILED: ${passed}/${jobs.length} passed, ${results.length - passed} failed, ${notRun} not run (${total.toFixed(1)}s)`,
  );
  process.exit(1);
}
console.log(`[${options.label}] OK: ${passed}/${jobs.length} passed (${total.toFixed(1)}s)`);
