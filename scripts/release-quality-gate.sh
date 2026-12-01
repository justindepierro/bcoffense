#!/usr/bin/env bash
# Release gate shared by CI and production deployment. Do not add bypass flags:
# a release must satisfy every check that CI marks as required.
set -euo pipefail

cd "$(dirname "$0")/.."

npm run audit:globals
node tests/fresh-schema-login-rate-limit.test.mjs
node tests/critical-d1-schema-contract.test.mjs
node tests/season-archive-route.test.mjs
node tests/season-diagram-archive.test.mjs
node tests/playbook-storage-transaction.test.mjs
node tests/playbook-saved-options-contract.test.mjs
node tests/season-playbook-import.test.mjs
node tests/season-transition-transaction.test.mjs
node tests/season-media-retention.test.mjs
node tests/season-media-release.test.mjs
node tests/season-diagram-write-fence.test.mjs
node tests/season-diagram-route-fence.test.mjs
node tests/season-clip-catalog.test.mjs
node tests/season-clip-writer-barrier.test.mjs
node tests/clip-migration-check.test.mjs
node tests/admin-bootstrap-contract.test.mjs
node tests/admin-bootstrap-runtime.test.mjs
node tests/account-management-request-body-contract.test.mjs
npm run test:quality
season_test_port="$(node -e '
  const server = require("node:net").createServer();
  server.on("error", (error) => { console.error(error); process.exitCode = 1; });
  server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    server.close(() => console.log(port));
  });
')"
BASE_URL="http://127.0.0.1:$season_test_port" BCOFFENSE_E2E_PORT="$season_test_port" \
  BCOFFENSE_E2E_LOCAL=1 node tests/node_modules/@playwright/test/cli.js test \
  --config=tests/playwright.config.js --project=chromium-desktop --project=ipad-portrait \
  --workers=1 --retries=0 --reporter=line tests/specs/season-release.spec.js
