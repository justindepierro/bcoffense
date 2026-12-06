#!/usr/bin/env bash
# Release gate shared by CI and production deployment. Do not add bypass flags:
# a release must satisfy every check that CI marks as required.
set -euo pipefail

cd "$(dirname "$0")/.."

# The gate always runs from an exported snapshot of one exact commit (see
# scripts/run-in-head-snapshot.sh), never the live working tree, so edits made
# while it runs cannot contaminate the result. The snapshot runner writes the
# marker file that lets the second invocation below proceed; without it this
# script re-launches itself inside a fresh snapshot. This is not a bypass: the
# checks below only ever execute against a snapshot.
if [[ ! -f .gate-snapshot-commit || "$(< .gate-snapshot-commit)" != "${BCOFFENSE_GATE_COMMIT:-}" ]]; then
  exec ./scripts/run-in-head-snapshot.sh -- bash scripts/release-quality-gate.sh
fi
printf '[release-gate] running against commit %s\n' "$(< .gate-snapshot-commit)"

npm run audit:globals
# Pure-node contract tests share no ports, files or databases (in-memory
# SQLite only), so they run concurrently. The runner fails if any test fails
# or if the number run differs from the number listed.
node scripts/run-parallel.mjs --label=release-contracts --list=scripts/release-contract-tests.json
# The suites have independent servers and artifacts. Manual deployment jobs
# that use the full gate on one GitHub runner serialize the browser suites to
# limit resource contention. WebKit still runs two independent batches there.
release_browser_concurrency=2
quality_browser_concurrency=3
webkit_concurrency=4
if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  release_browser_concurrency=1
  quality_browser_concurrency=1
  webkit_concurrency=2
fi
printf '[release-gate] browser concurrency: release=%s quality=%s webkit=%s\n' \
  "$release_browser_concurrency" "$quality_browser_concurrency" "$webkit_concurrency"
BCOFFENSE_QUALITY_BROWSER_CONCURRENCY="$quality_browser_concurrency" \
BCOFFENSE_WEBKIT_CONCURRENCY="$webkit_concurrency" \
node scripts/run-parallel.mjs --label=release-browser --stream --fail-fast --concurrency="$release_browser_concurrency" \
  --job="quality::npm run test:quality" \
  --job="season-release::node scripts/run-season-release-spec.mjs"
