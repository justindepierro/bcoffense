#!/usr/bin/env bash

set +x
set +a
set -euo pipefail

if [[ $# -ne 1 || ( "${1:-}" != "admin" && "${1:-}" != "coach" ) ]]; then
  echo "Usage: $0 {admin|coach}" >&2
  exit 2
fi

account="$1"
case "$account" in
  admin) secret="AUTH_ADMIN_PASSWORD_SHA256" ;;
  coach) secret="AUTH_COACH_PASSWORD_SHA256" ;;
esac

if ! command -v wrangler >/dev/null 2>&1; then
  echo "Wrangler is not installed or not on PATH." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed or not on PATH." >&2
  exit 1
fi

if [[ ! -r /dev/tty ]]; then
  echo "A secure terminal is required." >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."

unset password confirmed hash
password=""
confirmed=""
trap 'unset password confirmed hash 2>/dev/null || true' EXIT

read -r -s -p "Enter the ${account} password (not shown): " password </dev/tty
printf '\n' >/dev/tty
read -r -s -p "Confirm the ${account} password (not shown): " confirmed </dev/tty
printf '\n' >/dev/tty

if [[ "$password" != "$confirmed" ]]; then
  unset password confirmed
  echo "Passwords did not match. No secret was changed." >&2
  exit 1
fi

if [[ -z "${password//[[:space:]]/}" ]]; then
  echo "A non-blank password is required. No secret was changed." >&2
  exit 1
fi

hash="$(
  printf '%s' "$password" | node --input-type=module -e '
    import { hashPassword } from "./functions/_lib/d1-auth.js";
    const username = process.argv[1];
    let password = "";
    for await (const chunk of process.stdin.setEncoding("utf8")) password += chunk;
    if (password.length > 1024) {
      console.error("Password exceeds the login length limit. No secret was changed.");
      process.exit(1);
    }
    process.stdout.write(await hashPassword(username + ":" + password));
  ' "$account"
)"
unset password confirmed

if ! printf '%s' "$hash" | wrangler pages secret put "$secret" --project-name bcoffense; then
  echo "Secret upload failed. Verify the Cloudflare setting before retrying." >&2
  exit 1
fi
unset hash
