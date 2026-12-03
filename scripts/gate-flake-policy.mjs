/**
 * Flake policy for the release gate's browser batches.
 *
 * The batches themselves still run with --retries=0. When a batch fails, the
 * launcher may re-run ONLY the tests that failed, once, in a fresh Playwright
 * process with one worker and nothing else running. If every one of them
 * passes, the gate passes but a loud FLAKE record is printed and appended to
 * .gate-artifacts/flakes.log. Anything else (no usable report, a suite-level
 * error, too many failures, a test that fails again) is a real failure.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

// A load-induced flake is a lone test. A batch that loses more than this is
// treated as a real regression and never re-run.
export const MAX_FLAKE_CANDIDATES_PER_BATCH = 3;
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;

export function readJsonReport(file) {
  if (!file || !existsSync(file)) return null;
  try {
    const report = JSON.parse(readFileSync(file, "utf8"));
    return report && typeof report === "object" ? report : null;
  } catch {
    return null;
  }
}

function cleanMessage(raw) {
  const text = String(raw || "").replace(ANSI_PATTERN, "").trim();
  if (!text) return "(no error message in the Playwright report)";
  const lines = text.split("\n").map((line) => line.trimEnd()).filter(Boolean).slice(0, 4);
  const joined = lines.join(" | ");
  return joined.length > 600 ? `${joined.slice(0, 597)}...` : joined;
}

function firstFailureMessage(test) {
  for (const result of test.results || []) {
    const error = result.error || (Array.isArray(result.errors) ? result.errors[0] : null);
    if (error) return cleanMessage(error.message || error.value || error.stack);
  }
  return cleanMessage("");
}

function collect(suite, ancestry, file, out) {
  const fileName = suite.file || file;
  // Top-level suites are files; nested suites are describe blocks.
  const titles = suite.file && !file ? ancestry : [...ancestry, suite.title].filter(Boolean);
  for (const spec of suite.specs || []) {
    for (const test of spec.tests || []) {
      out.push({
        file: spec.file || fileName,
        line: spec.line,
        project: test.projectName || "",
        title: [...titles, spec.title].join(" › "),
        status: test.status,
        message: firstFailureMessage(test),
      });
    }
  }
  for (const child of suite.suites || []) collect(child, titles, fileName, out);
}

export function collectTests(report) {
  const tests = [];
  for (const suite of report?.suites || []) collect(suite, [], "", tests);
  return tests;
}

export const testKey = (test) => `${test.project}|${test.file}|${test.title}`;

export function planIsolatedRerun(report) {
  if (!report) return { eligible: false, reason: "no usable Playwright JSON report (the run crashed or was interrupted)" };
  if (Array.isArray(report.errors) && report.errors.length) {
    return { eligible: false, reason: "the run reported suite-level errors, not a single failing test" };
  }
  const tests = collectTests(report);
  const failures = tests.filter((test) => test.status === "unexpected");
  if (!failures.length) return { eligible: false, reason: "the failing exit has no failing test in the report" };
  if (Number.isInteger(report.stats?.unexpected) && report.stats.unexpected !== failures.length) {
    return { eligible: false, reason: "the report's failure count does not match its tests" };
  }
  if (failures.some((test) => !test.project || !test.file || !Number.isInteger(test.line))) {
    return { eligible: false, reason: "a failing test has no project or source location to re-run" };
  }
  if (failures.length > MAX_FLAKE_CANDIDATES_PER_BATCH) {
    return {
      eligible: false,
      reason: `${failures.length} tests failed (more than ${MAX_FLAKE_CANDIDATES_PER_BATCH}); that is a regression, not a flake`,
    };
  }
  return { eligible: true, failures };
}

const toSpecPath = (file) => (file.startsWith("specs/") ? file : path.posix.join("specs", file));

export function isolatedRerunArgs(failures) {
  const projects = [...new Set(failures.map((test) => `--project=${test.project}`))];
  const targets = [...new Set(failures.map((test) => `${toSpecPath(test.file)}:${test.line}`))];
  return { projects, targets };
}

/** A rerun passes only if it exited 0, had no errors, and every original failure passed. */
export function judgeRerun(failures, rerunReport, exitCode) {
  if (exitCode !== 0) return { passed: false, detail: `isolated rerun exited ${exitCode}` };
  if (!rerunReport) return { passed: false, detail: "isolated rerun produced no usable report" };
  if (Array.isArray(rerunReport.errors) && rerunReport.errors.length) {
    return { passed: false, detail: "isolated rerun reported suite-level errors" };
  }
  const rerun = collectTests(rerunReport);
  if (rerun.some((test) => test.status === "unexpected")) {
    return { passed: false, detail: "a test failed again in isolation" };
  }
  const passedKeys = new Set(rerun.filter((test) => test.status === "expected").map(testKey));
  const missing = failures.filter((test) => !passedKeys.has(testKey(test)));
  if (missing.length) {
    return {
      passed: false,
      detail: `isolated rerun did not pass: ${missing.map((test) => test.title).join("; ")}`,
    };
  }
  return { passed: true, detail: "passed in isolation" };
}

export function formatFlake(flake, context = {}) {
  const where = context.batch ? ` (batch ${context.batch})` : "";
  return [
    `FLAKE: ${flake.file} › ${flake.title} [${flake.project}]${where}`,
    `  first failure: ${flake.message}`,
    "  passed on isolated rerun (fresh process, 1 worker, nothing else running) - gate passes; investigate this test",
  ].join("\n");
}

export function recordFlakes(logFile, flakes, context = {}) {
  if (!flakes.length) return;
  mkdirSync(path.dirname(logFile), { recursive: true });
  const at = new Date().toISOString();
  const lines = flakes.map((flake) => JSON.stringify({
    at,
    suite: context.suite || "",
    batch: context.batch || "",
    commit: process.env.BCOFFENSE_GATE_COMMIT || "",
    project: flake.project,
    spec: flake.file,
    title: flake.title,
    firstFailure: flake.message,
  }));
  appendFileSync(logFile, `${lines.join("\n")}\n`);
}
