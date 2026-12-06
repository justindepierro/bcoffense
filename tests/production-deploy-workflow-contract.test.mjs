import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (path) => readFile(new URL(path, `file://${root}/`), "utf8");
const [workflow, deployScript, qualityGate, preflight, authRunbook, packageJson, browserQualityWorkflow] = await Promise.all([
  source(".github/workflows/deploy-production.yml"),
  source("scripts/deploy-cloudflare.sh"),
  source("scripts/release-quality-gate.sh"),
  source("scripts/cloudflare-preflight.sh"),
  source("CLOUDFLARE_AUTH.md"),
  source("package.json"),
  source(".github/workflows/quality-browser.yml"),
]);
const packageScripts = JSON.parse(packageJson).scripts || {};

const verifyStart = workflow.indexOf("  verify:");
const deployStart = workflow.indexOf("  deploy:");
assert(verifyStart >= 0 && deployStart > verifyStart, "the production workflow has a distinct verification job before deployment");
const verifyJob = workflow.slice(verifyStart, deployStart);
const deployJob = workflow.slice(deployStart);

assert.match(workflow, /^name:\s+Deploy Production\s*$/m, "the production workflow has a clear manual Actions label");
assert.match(workflow, /^on:\s*\n\s+workflow_dispatch:\s*$/m, "production deployment is manually dispatched");
assert.doesNotMatch(workflow, /^\s+(?:push|pull_request|schedule|workflow_call):/m, "production deployment has no automatic trigger");
assert.match(workflow, /^permissions:\s*\n\s+contents:\s+read\s*$/m, "the workflow requests only read access to repository contents");
assert.match(workflow, /concurrency:\s*\n\s+group:\s+bcoffense-production-deploy\s*\n\s+cancel-in-progress:\s+false/, "production uploads are serialized without cancelling a live deployment");
assert.match(deployJob, /needs:\s+verify/, "the protected deployment waits for the credential-free verification job");
assert.match(deployJob, /environment:\s*\n\s+name:\s+production/, "the deployment job is protected by the GitHub production Environment");
assert.doesNotMatch(verifyJob, /environment:|CLOUDFLARE_(?:ACCOUNT_ID|API_TOKEN|MEDIA_WORKER_API_TOKEN)/, "the verification job cannot receive production environment credentials");
assert.match(workflow, /uses:\s+actions\/checkout@[a-f0-9]{40}\s+#\s+v\d+\.\d+\.\d+[\s\S]*?fetch-depth:\s+0/, "checkout is pinned to an immutable release and preserves history for the exact-main guard");
assert.match(workflow, /uses:\s+actions\/setup-node@[a-f0-9]{40}\s+#\s+v\d+\.\d+\.\d+[\s\S]*?node-version:\s+22/, "Node setup is pinned to an immutable release and uses the supported runtime");
assert.doesNotMatch(workflow, /uses:\s+actions\/(?:checkout|setup-node)@v/, "the production workflow does not rely on mutable action tags");
assert.match(verifyJob, /npm --prefix tests ci/, "the credential-free verification job installs the locked browser-test dependencies");
assert.match(verifyJob, /npm --prefix tests exec -- playwright install --with-deps chromium/, "the credential-free verification job installs Chromium required by the canonical release-quality gate");
assert.match(verifyJob, /run:\s+\.\/scripts\/release-quality-gate\.sh/, "the credential-free verification job runs the canonical quality gate");
assert.match(deployJob, /CLOUDFLARE_ACCOUNT_ID:\s*\$\{\{\s*secrets\.CLOUDFLARE_ACCOUNT_ID\s*\}\}/, "the Cloudflare account selection is scoped to the protected deployment job");
assert.match(deployJob, /CLOUDFLARE_API_TOKEN:\s*\$\{\{\s*secrets\.CLOUDFLARE_API_TOKEN\s*\}\}/, "the Cloudflare token is scoped to the protected deployment job");
assert.match(deployJob, /if \[\[ -z "\$\{CLOUDFLARE_ACCOUNT_ID:-\}" \]\]; then/, "a missing production account ID fails before deployment");
assert.match(deployJob, /if \[\[ -z "\$\{CLOUDFLARE_API_TOKEN:-\}" \]\]; then/, "a missing production token fails before deployment");
assert.match(deployJob, /CLOUDFLARE_MEDIA_WORKER_API_TOKEN:\s*\$\{\{\s*secrets\.CLOUDFLARE_MEDIA_WORKER_API_TOKEN\s*\}\}/, "the media Worker has its own protected credential");
assert.match(deployJob, /if \[\[ -z "\$\{CLOUDFLARE_MEDIA_WORKER_API_TOKEN:-\}" \]\]; then/, "a missing media Worker token fails before deployment");
assert.doesNotMatch(workflow, /(?:echo|printf)\b[^\n]*(?:\$\{CLOUDFLARE_(?:API_TOKEN|MEDIA_WORKER_API_TOKEN)|\$CLOUDFLARE_(?:API_TOKEN|MEDIA_WORKER_API_TOKEN)|\$\{\{\s*secrets\.CLOUDFLARE_(?:API_TOKEN|MEDIA_WORKER_API_TOKEN))/, "the workflow never writes Cloudflare tokens to logs");
assert.match(deployJob, /run:\s+\.\/scripts\/deploy-cloudflare\.sh/, "the workflow delegates deployment to the canonical guarded script");
assert.doesNotMatch(workflow, /wrangler\s+pages\s+deploy/, "the workflow does not bypass the guarded deployment script");

assert.match(deployScript, /git fetch --quiet origin main/, "the guarded deployment script refreshes origin/main before release");
assert.match(deployScript, /head_commit="\$\(git rev-parse HEAD\)"[\s\S]*?main_commit="\$\(git rev-parse origin\/main\)"[\s\S]*?\[\[ "\$head_commit" != "\$main_commit" \]\]/, "the guarded script refuses a stale or non-main source revision");
assert.match(deployScript, /\.\/scripts\/release-quality-gate\.sh/, "the guarded deployment script executes the canonical quality suite");
const qualityGateIndex = deployScript.indexOf("./scripts/release-quality-gate.sh");
const credentialUnsetIndex = deployScript.indexOf("unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN");
const credentialRestoreIndex = deployScript.indexOf("export CLOUDFLARE_API_TOKEN=\"$cloudflare_api_token\"");
const preflightIndex = deployScript.indexOf("./scripts/cloudflare-preflight.sh");
assert(credentialUnsetIndex >= 0 && credentialUnsetIndex < qualityGateIndex, "Cloudflare credentials are removed from the environment before the mandatory quality gate");
assert(credentialRestoreIndex > qualityGateIndex && credentialRestoreIndex < preflightIndex, "Cloudflare credentials are restored only after quality succeeds and before Cloudflare preflight");
assert.match(deployScript, /\.\/scripts\/cloudflare-preflight\.sh/, "the guarded deployment script executes the read-only D1 migration preflight");
assert.match(deployScript, /Verified Cloudflare production source:/, "the guarded deployment script verifies the Pages source after upload");
assert.match(qualityGate, /npm run test:quality/, "the shared release-quality gate retains its full quality command");

// Tablet geometry is a release requirement, not an advisory local command.
// Keep the command shape explicit so CI, the guarded Pages deploy, and the
// independent notification Worker deploy all retain the same tablet gate via
// release-quality-gate.sh -> test:quality -> test:tablet.
const tabletCommand = packageScripts["test:tablet"] || "";
const qualityCommand = packageScripts["test:quality"] || "";
assert.match(tabletCommand, /scripts\/mobile-viewport-check\.mjs/, "the tablet command runs the maintained viewport harness");
assert.match(tabletCommand, /--roles=admin,coach,player/, "the required tablet matrix includes every supported role");
assert.match(tabletCommand, /--ipad-viewports/, "the required tablet matrix uses the named iPad viewport set");
assert.doesNotMatch(tabletCommand, /--warn-only/, "tablet failures remain release-blocking instead of advisory");
assert.match(qualityCommand, /npm run test:tablet/, "the full quality command includes the required tablet matrix");
assert.match(browserQualityWorkflow, /chromium\) browsers=\(chromium\)/, "the PR/main quality workflow installs Chromium for the required tablet matrix");
assert.match(browserQualityWorkflow, /run-in-head-snapshot\.sh -- npm run test:tablet -- --port=0/, "the PR/main quality workflow runs the required tablet matrix against an exact commit snapshot");
assert.match(preflight, /--command "SELECT name FROM \$\{MIGRATIONS_TABLE\} ORDER BY id;"/, "the D1 preflight reads the migration ledger without applying migrations");
assert.match(authRunbook, /AUTH_SESSION_SECRET\nAUTH_PRIMARY_TEAM_ID/, "the runbook lists every Pages secret the guarded deploy script requires");

const fixture = await mkdtemp(join(tmpdir(), "bcoffense-deploy-contract-"));
try {
  await mkdir(join(fixture, "scripts"));
  await mkdir(join(fixture, "bin"));
  const executable = (path, body) => writeFile(join(fixture, path), body, { mode: 0o700 });
  await executable("scripts/deploy-cloudflare.sh", deployScript);
  await executable("scripts/release-quality-gate.sh", `#!/usr/bin/env node
const fs = require("node:fs");
for (const name of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_MEDIA_WORKER_API_TOKEN", "cloudflare_account_id",
  "cloudflare_api_token", "media_worker_api_token"]) {
  if (process.env[name]) throw new Error("Credential reached quality tests: " + name);
}
fs.appendFileSync(process.env.MOCK_LOG, "quality\\n");
fs.appendFileSync(process.env.MOCK_AUX_LOG, "gate-commit=" + process.env.BCOFFENSE_GATE_COMMIT + "\\n");
`);
  await executable("scripts/cloudflare-preflight.sh", `#!/usr/bin/env node
const fs = require("node:fs");
if (process.env.CLOUDFLARE_API_TOKEN !== "test-only-pages-token") {
  throw new Error("D1 preflight must use the Pages credential");
}
fs.appendFileSync(process.env.MOCK_LOG, "preflight\\n");
`);
  await executable("bin/git", `#!/usr/bin/env node
const command = process.argv[2];
if (command === "branch") console.log("main");
else if (command === "rev-parse") console.log(process.env.MOCK_HEAD);
else if (command === "log") console.log("feat: test release");
else if (command === "archive") {
  // The release is exported from the commit, so the fixture's tracked scripts
  // stand in for the archive.
  require("node:fs").appendFileSync(process.env.MOCK_AUX_LOG, "archive=" + process.argv[process.argv.length - 1] + "\\n");
  const tar = require("node:child_process").spawnSync("tar", ["-cf", "-", "-C", process.cwd(), "scripts"], { stdio: ["ignore", "inherit", "inherit"] });
  process.exit(tar.status);
} else if (!["status", "fetch"].includes(command)) throw new Error("Unexpected git command");
`);
  await executable("bin/rsync", "#!/bin/sh\nexit 0\n");
  await executable("bin/sleep", "#!/bin/sh\nexit 0\n");
  await executable("bin/npx", `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const record = (name) => fs.appendFileSync(process.env.MOCK_LOG, name + "\\n");
if (args.includes("wrangler.media-health.toml")) {
  if (process.env.MOCK_WORKER_AUTH === "token") {
    if (process.env.CLOUDFLARE_API_TOKEN !== "test-only-worker-token" || args.includes("--profile")) {
      throw new Error("Worker did not use its dedicated token");
    }
  } else if (process.env.CLOUDFLARE_API_TOKEN ||
    args[args.indexOf("--profile") + 1] !== "bcoffense-media-health") {
    throw new Error("Worker did not use its separate named login");
  }
  if (args.includes("deploy")) {
    if (args[args.indexOf("--tag") + 1] !== process.env.MOCK_HEAD) {
      throw new Error("Worker source tag is not the release commit");
    }
    record("worker-deploy");
  } else if (args.includes("deployments")) {
    console.log(JSON.stringify([
      { created_on: "2020-01-01T00:00:00Z", versions: [{ version_id: "old-version", percentage: 100 }] },
      { created_on: "2026-01-01T00:00:00Z", versions: [{ version_id: "current-version", percentage: 100 }] }
    ]));
  } else if (args.includes("versions")) {
    if (args[args.indexOf("view") + 1] !== "current-version") throw new Error("Selected an old Worker deployment");
    record("worker-verify");
    console.log(JSON.stringify({
      id: "current-version",
      annotations: { "workers/tag": process.env.MOCK_WORKER_SOURCE }
    }));
  } else throw new Error("Unexpected Worker command");
} else if (args.includes("pages")) {
  if (process.env.CLOUDFLARE_API_TOKEN !== "test-only-pages-token" ||
      process.env.CLOUDFLARE_MEDIA_WORKER_API_TOKEN) {
    throw new Error("Pages did not retain its isolated credential");
  }
  if (args.includes("secret")) {
    console.log("- AUTH_SESSION_SECRET:\\n- AUTH_PRIMARY_TEAM_ID:");
  } else if (args.includes("deploy")) {
    record("pages-deploy");
    fs.appendFileSync(process.env.MOCK_AUX_LOG, "pages-deploy-cwd=" + process.cwd() + "\\n");
  } else if (args.includes("deployment")) {
    record("pages-verify");
    console.log(JSON.stringify([{ Source: process.env.MOCK_HEAD.slice(0, 7) }]));
  } else throw new Error("Unexpected Pages command");
} else throw new Error("Unexpected Wrangler command");
`);
  const head = "1234567890abcdef1234567890abcdef12345678";
  for (const scenario of ["token", "profile", "wrong-source", "dry-run"]) {
    const log = join(fixture, `${scenario}.log`);
    const aux = join(fixture, `${scenario}.aux.log`);
    const env = {
      PATH: `${join(fixture, "bin")}:${process.env.PATH}`,
      HOME: fixture,
      MOCK_LOG: log,
      MOCK_AUX_LOG: aux,
      MOCK_HEAD: head,
      MOCK_WORKER_AUTH: scenario === "profile" ? "profile" : "token",
      MOCK_WORKER_SOURCE: scenario === "wrong-source" ? "older-commit" : head,
      CLOUDFLARE_ACCOUNT_ID: "test-only-account",
      CLOUDFLARE_API_TOKEN: "test-only-pages-token",
      cloudflare_account_id: "inherited-export",
      cloudflare_api_token: "inherited-export",
      media_worker_api_token: "inherited-export",
    };
    if (scenario !== "profile") {
      env.CLOUDFLARE_MEDIA_WORKER_API_TOKEN = "test-only-worker-token";
    }
    const result = spawnSync("bash", ["scripts/deploy-cloudflare.sh", ...(scenario === "dry-run" ? ["--dry-run"] : [])], {
      cwd: fixture, env, encoding: "utf8", timeout: 30_000,
    });
    assert.ifError(result.error);
    const stages = (await readFile(log, "utf8")).trim().split("\n");
    const auxLines = (await readFile(aux, "utf8")).trim().split("\n");
    // The gate tests, and the release is exported from, the exact commit that passed the origin/main check.
    assert(auxLines.includes(`gate-commit=${head}`), "the quality gate is pinned to the commit being deployed");
    assert(auxLines.includes(`archive=${head}`), "the release files come from an export of that commit, not the working tree");
    if (scenario === "dry-run") {
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(stages, ["quality"], "a dry run stops after the gate, before any Cloudflare command");
      assert.match(result.stdout, /Dry run: quality gate passed/);
      continue;
    }
    assert.deepEqual(stages.slice(0, 3), ["quality", "preflight", "worker-deploy"]);
    if (scenario === "wrong-source") {
      assert.notEqual(result.status, 0, "a mismatched Worker source blocks release");
      assert(!stages.includes("pages-deploy"), "Pages cannot expose seasons before the matching Worker");
      assert.match(result.stderr, /No Pages deployment was attempted/);
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(stages, ["quality", "preflight", "worker-deploy", "worker-verify", "pages-deploy", "pages-verify"]);
      assert.match(result.stdout, /Verified media-health Worker source:/);
      assert.match(result.stdout, /Verified Cloudflare production source:/);
      const deployCwd = auxLines.find((line) => line.startsWith("pages-deploy-cwd="));
      assert(deployCwd?.endsWith("/src"), "Pages is deployed from the exported commit, not the working tree");
    }
  }
} finally {
  await rm(fixture, { recursive: true, force: true });
}

console.log("production deployment workflow and media Worker guards passed");
