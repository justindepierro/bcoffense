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
# The quality suite (smoke, unit, tablet, WebKit iPad, hydration) and the
# season-release spec each own their loopback servers and artifact directories,
# so they run side by side. Any failure fails the gate and stops the rest.
node scripts/run-parallel.mjs --label=release-browser --stream --fail-fast --concurrency=2 \
  --job="quality::npm run test:quality" \
  --job="season-release::node scripts/run-season-release-spec.mjs"
