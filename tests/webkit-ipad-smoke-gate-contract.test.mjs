import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (path) => readFile(new URL(path, `file://${root}/`), "utf8");
const [packageJson, testsPackageJson, playwrightConfig, smokeLauncher, helpers, qualityWorkflow, browserQualityWorkflow, productionWorkflow, notificationWorkflow, releaseGate, pagesDeploy, workerDeploy] = await Promise.all([
  source("package.json"),
  source("tests/package.json"),
  source("tests/playwright.config.js"),
  source("tests/run-local-webkit-ipad-smoke.mjs"),
  source("tests/specs/helpers.js"),
  source(".github/workflows/quality.yml"),
  source(".github/workflows/quality-browser.yml"),
  source(".github/workflows/deploy-production.yml"),
  source(".github/workflows/deploy-notification-worker.yml"),
  source("scripts/release-quality-gate.sh"),
  source("scripts/deploy-cloudflare.sh"),
  source("scripts/deploy-notification-worker.sh"),
]);

const appScripts = JSON.parse(packageJson).scripts || {};
const testScripts = JSON.parse(testsPackageJson).scripts || {};
const smokeCommand = testScripts["test:local:webkit-ipad-smoke"] || "";
const qualityCommand = appScripts["test:quality"] || "";

const requiredSpecs = [
  "04-responsive.spec.js",
  "11-playbook-tablet-drawers.spec.js",
  "12-tablet-blocking-layers.spec.js",
  "13-wristband-tablet-rail.spec.js",
  "15-gameplan-tablet-rail.spec.js",
  "16-tablet-usable-height-layers.spec.js",
  "19-player-presentation-diagram-cache.spec.js",
  "23-reorder-modal-layers.spec.js",
  "24-playbook-deferred-layers.spec.js",
  "25-player-playbook-tablet-touch.spec.js",
  "26-playbook-print-layer.spec.js",
  "28-callsheet-ipad-portrait-controls.spec.js",
  "29-compact-tablet-quick-tools.spec.js",
  "30-player-ipad-header.spec.js",
  "31-player-ipad-study-surface.spec.js",
  "32-staff-ipad-shell.spec.js",
  "32-team-ops-ipad.spec.js",
  "32-staff-workspace-surface.spec.js",
  "33-coach-inbox-ipad-layer.spec.js",
  "34-staff-account-task-surfaces.spec.js",
  "35-pending-workspace-ledger.spec.js",
  "41-team-stream.spec.js",
  "44-team-calendar.spec.js",
];

assert.equal(
  appScripts["test:webkit:ipad"],
  "npm --prefix tests run test:local:webkit-ipad-smoke --",
  "the root package exposes the required WebKit iPad smoke command and forwards partition arguments",
);
assert.match(qualityCommand, /npm run test:tablet/, "the existing Chromium tablet matrix remains part of quality");
assert.match(qualityCommand, /npm run test:webkit:ipad/, "quality runs the required WebKit iPad smoke");
assert(
  qualityCommand.indexOf("npm run test:tablet") < qualityCommand.indexOf("npm run test:webkit:ipad"),
  "the WebKit smoke supplements the existing Chromium tablet matrix instead of replacing it",
);
assert.equal(smokeCommand, "node run-local-webkit-ipad-smoke.mjs", "the WebKit smoke uses its isolated local launcher");
assert.match(smokeLauncher, /BCOFFENSE_E2E_LOCAL:\s*"1"/, "the WebKit smoke uses the local authenticated app harness");
assert.match(smokeLauncher, /BCOFFENSE_E2E_LOCAL_DIRECT_LOGIN:\s*"1"/, "the WebKit smoke avoids visual-login setup races through the local authenticated harness");
assert.match(smokeLauncher, /BASE_URL:\s*baseUrl/, "the WebKit smoke pins Playwright to its owned loopback server");
assert.match(smokeLauncher, /findFreeLoopbackPort/, "the WebKit smoke avoids fixed-port stale-server reuse");
assert.match(
  smokeLauncher,
  /const REQUIRED_SPECS = \[\s*"specs\/19-player-presentation-diagram-cache\.spec\.js"/,
  "the presentation-cache regression runs first in its own fresh WebKit process",
);
assert.match(smokeLauncher, /child\.once\("close"/, "the next WebKit batch waits for Playwright's process streams to close");
assert.match(smokeLauncher, /waitForWebKitProcessSettlement/, "the launcher gives native WebKit a bounded cleanup turn between strict batches");
assert.match(smokeLauncher, /if \(result\.code === 0\) completedBatches \+= 1;\s+else pendingFailures\.push/, "a failed strict WebKit batch stops further batches from starting and goes to the single isolated-rerun flake policy instead of continuing or retrying in place");
assert.match(smokeLauncher, /process\.exitCode = !failed && !interrupted && completedBatches === runs\.length \? 0 : 1/, "the WebKit smoke exits 0 only when every batch passed or recovered through the isolated rerun");
assert.match(smokeLauncher, /completedBatches === runs\.length/, "the WebKit smoke fails closed unless every batch ran");
assert.match(smokeLauncher, /"--project=ipad-portrait"/, "the WebKit smoke covers iPad portrait");
assert.match(smokeLauncher, /"--project=ipad-landscape"/, "the WebKit smoke covers iPad landscape");
assert.match(smokeLauncher, /"--workers=1"/, "the WebKit smoke serializes shared local browser startup for stable release evidence");
assert.match(smokeLauncher, /"--retries=0"/, "a WebKit regression fails the first required smoke attempt");
assert.doesNotMatch(smokeLauncher, /--(?:pass-with-no-tests|grep|headed|ui)\b/, "the WebKit smoke has no advisory or interactive bypass");
for (const spec of requiredSpecs) {
  assert.match(smokeLauncher, new RegExp(`specs/${spec.replace(".", "\\.")}`), `the WebKit smoke includes ${spec}`);
}

assert.match(
  helpers,
  /form\.requestSubmit\(\)/,
  "local iPad test setup submits the native auth form without waiting on transient visual-viewport button movement",
);
assert.match(
  helpers,
  /AUTH_LOGIN_COMPLETE_TIMEOUT = 20_000/,
  "the local login wait covers the app's bounded authorized-workspace bootstrap",
);
assert.match(
  helpers,
  /E2E_LOCAL_DIRECT_LOGIN[\s\S]*?page\.context\(\)\.request\.post/,
  "the WebKit local harness creates a real loopback session without visual form actionability",
);
assert.match(
  helpers,
  /app-ready[\s\S]*?!document\.body\.classList\.contains\("app-booting"\)/,
  "the direct local session waits for the visible finished app shell before surface assertions run",
);

assert.match(
  playwrightConfig,
  /name:\s*"ipad-portrait",[\s\S]*?use:\s*\{[^}]*browserName:\s*"webkit"/,
  "the portrait iPad project explicitly launches WebKit",
);
assert.match(
  playwrightConfig,
  /name:\s*"ipad-landscape",[\s\S]*?use:\s*\{[^}]*browserName:\s*"webkit"/,
  "the landscape iPad project explicitly launches WebKit",
);

const requiredBrowserInstall = /npm --prefix tests exec -- playwright install --with-deps chromium webkit/;
for (const [name, workflow] of [
  ["guarded Pages deployment", productionWorkflow],
  ["guarded notification Worker deployment", notificationWorkflow],
]) {
  assert.match(workflow, requiredBrowserInstall, `${name} installs both required Playwright browsers`);
  assert.doesNotMatch(
    workflow,
    /playwright install --with-deps chromium webkit[^\n]*\|\|/,
    `${name} cannot ignore a missing WebKit installation`,
  );
}
for (const [name, workflow, jobCount] of [
  ["guarded Pages deployment", productionWorkflow, 2],
  ["guarded notification Worker deployment", notificationWorkflow, 2],
]) {
  const timeouts = [...workflow.matchAll(/timeout-minutes:\s*(\d+)/g)].map((match) => Number(match[1]));
  assert.deepEqual(timeouts, Array(jobCount).fill(30), `${name} allows the full fail-closed browser quality budget`);
}
const partitions = [...qualityWorkflow.matchAll(/suite: webkit\n\s+partition: (\d+\/6)/g)].map((match) => match[1]);
assert.deepEqual(partitions, Array.from({ length: 6 }, (_, index) => `${index + 1}/6`), "PR/main CI has exactly one job for each required WebKit partition");
assert.equal([...qualityWorkflow.matchAll(/uses: \.\/\.github\/workflows\/quality-browser\.yml/g)].length, 8, "CI runs all eight browser jobs through the shared workflow");
assert.match(browserQualityWorkflow, /playwright install --with-deps "\$\{browsers\[@\]\}"/, "CI installs browsers declared for each job");
assert.match(browserQualityWorkflow, /season\) browsers=\(chromium webkit\)/, "the season-release job installs both browsers");
assert.match(browserQualityWorkflow, /run-in-head-snapshot\.sh -- npm run test:webkit:ipad -- --partition="\$PARTITION"/, "each WebKit job runs its exact-commit partition through the shared launcher");
assert.match(browserQualityWorkflow, /run-in-head-snapshot\.sh -- npm run test:e2e:local:hydration/, "CI runs the required hydration checks from an exact commit snapshot");
assert.match(browserQualityWorkflow, /run-in-head-snapshot\.sh -- node scripts\/run-season-release-spec\.mjs/, "CI runs the required season release checks from an exact commit snapshot");
assert.match(qualityWorkflow, /run-in-head-snapshot\.sh -- npm run check:quick/, "CI runs smoke, global audit and Node tests from an exact commit snapshot");
const verifyDependencies = qualityWorkflow.match(/verify:\s+needs: \[([^\]]+)\]\s+if: \$\{\{ always\(\) \}\}/)?.[1].split(", ");
assert.deepEqual(verifyDependencies, ["quick", "chromium", "season", ...partitions.map((partition) => `webkit_${partition[0]}`)], "verify waits for every required job regardless of its result");
assert.match(qualityWorkflow, /CHECK_RESULTS: \$\{\{ toJSON\(needs\) \}\}/, "verify reads all prerequisite job results");
assert.match(qualityWorkflow, /jq -e 'length > 0 and all\(\.\[\]; \.result == "success"\)'/, "verify fails closed unless all jobs succeed");
for (const command of ["node scripts/smoke-check.js", "npm run audit:globals", "--list=scripts/unit-tests.json", "--list=scripts/release-contract-tests.json"]) {
  assert((appScripts["check:quick"] || "").includes(command), `the quick pass keeps ${command}`);
}
assert.match(productionWorkflow, /run:\s+\.\/scripts\/release-quality-gate\.sh/, "the guarded Pages verification invokes the canonical release gate");
assert.match(notificationWorkflow, /run:\s+\.\/scripts\/release-quality-gate\.sh/, "the guarded Worker verification invokes the canonical release gate");
assert.match(releaseGate, /npm run test:quality/, "the canonical release gate includes quality and the WebKit smoke");
assert.match(pagesDeploy, /\.\/scripts\/release-quality-gate\.sh/, "the Pages deployment re-runs the canonical release gate");
assert.match(workerDeploy, /\.\/scripts\/release-quality-gate\.sh/, "the Worker deployment re-runs the canonical release gate");

console.log("WebKit iPad smoke gate contract passed");
