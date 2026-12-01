#!/usr/bin/env bash
set +x
set +a
set -euo pipefail

if [[ $# -ne 0 || ! -t 0 || ! -t 1 ]]; then
  echo "Run this command without arguments in a private interactive terminal." >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
unset password confirmed hash
trap 'unset password confirmed hash 2>/dev/null || true' EXIT
state="$(node scripts/recovery-test-credentials.mjs --check)"

if [[ "$(printf '%s' "$state" | node -e 'let s=""; process.stdin.on("data", c => s+=c).on("end", () => console.log(JSON.parse(s).admin));')" == "false" ]]; then
  read -r -s -p "Choose a temporary test admin password (not shown): " password
  printf '\n'
  read -r -s -p "Confirm the test admin password (not shown): " confirmed
  printf '\n'
  if [[ "$password" != "$confirmed" || -z "${password//[[:space:]]/}" ]]; then
    echo "Passwords did not match or were blank. No secret was changed." >&2
    exit 1
  fi
  hash="$(printf '%s' "$password" | node --input-type=module -e '
    import { hashPassword } from "./functions/_lib/d1-auth.js";
    let password = "";
    for await (const chunk of process.stdin.setEncoding("utf8")) password += chunk;
    if (password.length < 10 || password.length > 1024) {
      console.error("Use a password between 10 and 1024 characters.");
      process.exit(1);
    }
    process.stdout.write(await hashPassword("admin:" + password));
  ')"
  unset password confirmed
  printf '%s' "$hash" | node scripts/recovery-test-credentials.mjs --put-admin
  unset hash
fi

if [[ "$(printf '%s' "$state" | node -e 'let s=""; process.stdin.on("data", c => s+=c).on("end", () => console.log(JSON.parse(s).session));')" == "false" ]]; then
  node scripts/recovery-test-credentials.mjs --put-session
fi
echo "Test-only credentials are configured. No user accounts were created."
