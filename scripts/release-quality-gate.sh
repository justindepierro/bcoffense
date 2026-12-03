#!/usr/bin/env bash
# Release gate shared by CI and production deployment. Do not add bypass flags:
# a release must satisfy every check that CI marks as required.
set -euo pipefail

cd "$(dirname "$0")/.."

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
