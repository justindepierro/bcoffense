#!/usr/bin/env bash
# One-time Cloudflare Stream setup for play tutorial videos.
#
# Prompts for the Stream-scoped API token WITHOUT echo (run this in YOUR OWN
# terminal so the token never appears in any AI/agent transcript), then:
#   1. Verifies the token can reach the account's Stream API.
#   2. Creates the playback signing key   → STREAM_SIGNING_KEY_ID / _JWK
#   3. Registers the processing webhook   → STREAM_WEBHOOK_SECRET
#   4. Sets all six Pages secrets on the bcoffense project.
#
# The token and every derived secret are piped into curl/wrangler — never
# passed as arguments and never printed.
#
# Re-running is safe but note:
#   - Each run CREATES A NEW signing key. Old keys keep working until deleted;
#     tidy extras in the dashboard (Stream → Signing keys) if you re-run.
#   - The webhook PUT replaces the account's single Stream webhook and returns
#     its shared secret, so re-running simply refreshes the same registration.
#
# After it finishes, deploy so the Pages Functions pick up the new secrets:
#   ./scripts/deploy-cloudflare.sh
set -euo pipefail
cd "$(dirname "$0")/.."

WRANGLER=(npx --yes wrangler@4.112.0)
PAGES_PROJECT="bcoffense"
WEBHOOK_URL="https://bcoffense.com/videos/webhook"
API_BASE="https://api.cloudflare.com/client/v4"

if [[ ! -t 0 ]]; then
  printf 'Run this script in an interactive terminal (it prompts for secrets).\n' >&2
  exit 1
fi

printf 'Cloudflare Stream tutorial-video setup (see CLOUDFLARE_AUTH.md)\n\n'

read -r -p 'Cloudflare account ID: ' account_id
if [[ ! "$account_id" =~ ^[0-9a-f]{32}$ ]]; then
  printf 'That does not look like an account ID (32 hex characters).\n' >&2
  exit 1
fi

read -r -s -p 'Stream-scoped API token (input hidden): ' api_token
printf '\n'
if [[ -z "$api_token" ]]; then
  printf 'A Stream API token is required.\n' >&2
  exit 1
fi

read -r -p 'Stream customer code (the <code> in customer-<code>.cloudflarestream.com): ' customer_code
if [[ ! "$customer_code" =~ ^[0-9a-z]+$ ]]; then
  printf 'That does not look like a Stream customer code.\n' >&2
  exit 1
fi

# curl reads the Authorization header from stdin (--config -) so the token
# never appears in the process list.
stream_api() {
  local method="$1" path="$2" body="${3:-}"
  local args=(--silent --show-error --request "$method" --config -)
  if [[ -n "$body" ]]; then
    args+=(--header 'Content-Type: application/json' --data "$body")
  fi
  printf 'header = "Authorization: Bearer %s"\nurl = "%s%s"\n' \
    "$api_token" "$API_BASE" "$path" | curl "${args[@]}"
}

# json_field <json> <dot.path> — prints one field from a successful API reply.
json_field() {
  node -e '
    let input = "";
    process.stdin.on("data", (c) => (input += c));
    process.stdin.on("end", () => {
      const r = JSON.parse(input);
      if (!r.success) {
        console.error("Cloudflare API error:", JSON.stringify(r.errors || r));
        process.exit(1);
      }
      let value = r;
      for (const key of process.argv[1].split(".")) value = value?.[key];
      if (value === undefined || value === null || value === "") {
        console.error("Expected field missing from the API response.");
        process.exit(1);
      }
      process.stdout.write(String(value));
    });
  ' "$2" <<<"$1"
}

printf '\n[1/4] Verifying the token against the Stream API…\n'
verify_response="$(stream_api GET "/accounts/${account_id}/stream?per_page=1")"
json_field "$verify_response" 'success' >/dev/null
printf '      Token OK.\n'

printf '[2/4] Creating the playback signing key…\n'
key_response="$(stream_api POST "/accounts/${account_id}/stream/keys")"
signing_key_id="$(json_field "$key_response" 'result.id')"
signing_key_jwk="$(json_field "$key_response" 'result.jwk')"
printf '      Signing key created: %s\n' "$signing_key_id"

printf '[3/4] Registering the processing webhook (%s)…\n' "$WEBHOOK_URL"
webhook_response="$(stream_api PUT "/accounts/${account_id}/stream/webhook" \
  "{\"notificationUrl\":\"${WEBHOOK_URL}\"}")"
webhook_secret="$(json_field "$webhook_response" 'result.secret')"
printf '      Webhook registered.\n'

printf '[4/4] Setting the six Pages secrets on %s…\n' "$PAGES_PROJECT"
printf '%s' "$account_id"      | "${WRANGLER[@]}" pages secret put STREAM_ACCOUNT_ID      --project-name "$PAGES_PROJECT"
printf '%s' "$api_token"       | "${WRANGLER[@]}" pages secret put STREAM_API_TOKEN       --project-name "$PAGES_PROJECT"
printf '%s' "$signing_key_id"  | "${WRANGLER[@]}" pages secret put STREAM_SIGNING_KEY_ID  --project-name "$PAGES_PROJECT"
printf '%s' "$signing_key_jwk" | "${WRANGLER[@]}" pages secret put STREAM_SIGNING_KEY_JWK --project-name "$PAGES_PROJECT"
printf '%s' "$webhook_secret"  | "${WRANGLER[@]}" pages secret put STREAM_WEBHOOK_SECRET  --project-name "$PAGES_PROJECT"
printf '%s' "$customer_code"   | "${WRANGLER[@]}" pages secret put STREAM_CUSTOMER_CODE   --project-name "$PAGES_PROJECT"

printf '\nDone. All six Stream secrets are set.\n'
printf 'Next: ./scripts/deploy-cloudflare.sh so the Pages Functions pick them up,\n'
printf 'then upload a test video from the play editor and watch it flip to Ready.\n'
