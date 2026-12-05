import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { withSecurityHeaders } from "../functions/_lib/auth.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const auth = await readFile(new URL("functions/_lib/auth.js", `file://${root}/`), "utf8");

assert.match(
  auth,
  /script-src 'self' 'unsafe-inline' https:\/\/static\.cloudflareinsights\.com/,
  "the integrity-protected Cloudflare Web Analytics beacon is explicitly allowed",
);
const policy = withSecurityHeaders(new Response()).headers.get("Content-Security-Policy");
const directives = Object.fromEntries(policy.split("; ").map((directive) => {
  const [name, ...sources] = directive.split(" ");
  return [name, sources];
}));
assert.deepEqual(directives["connect-src"], [
  "'self'", "https://upload.cloudflarestream.com",
  "https://upload.videodelivery.net", "https://*.cloudflarestream.com",
], "direct uploads and HLS fetches are limited to Stream hosts");
assert.deepEqual(directives["media-src"], ["'self'", "blob:", "https://*.cloudflarestream.com"]);
assert.deepEqual(directives["img-src"], ["'self'", "data:", "blob:", "https://*.cloudflarestream.com"]);
assert.deepEqual(directives["worker-src"], ["'self'", "blob:"]);
assert.doesNotMatch(
  auth,
  /script-src[^\n]*\*/,
  "the script policy does not broaden to a wildcard source",
);
assert.match(
  auth,
  /PUBLIC_PATHS = new Set\(\["\/manifest\.json", "\/sw\.js", "\/offline", "\/offline\.html"\]\)/,
  "the offline redirect and its offline document both bypass the auth gate",
);

console.log("security headers contract: Cloudflare beacon allowlist is narrow");
