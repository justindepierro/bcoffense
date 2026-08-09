import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (path) => readFile(new URL(path, `file://${root}/`), "utf8");
const [migration, totp, auth, login, verify, accountMfa, client] = await Promise.all([
  source("migrations/0028_staff_mfa.sql"),
  source("functions/_lib/totp.js"),
  source("functions/_lib/auth.js"),
  source("functions/auth/login.js"),
  source("functions/auth/mfa-verify.js"),
  source("functions/api/account/mfa.js"),
  source("js/auth.js"),
]);

assert.match(migration, /CREATE TABLE IF NOT EXISTS staff_mfa_credentials/, "MFA credentials have a tracked schema");
assert.match(migration, /CREATE TABLE IF NOT EXISTS mfa_login_challenges/, "MFA challenges are durable and single-use capable");
assert.match(migration, /attempt_count INTEGER NOT NULL DEFAULT 0/, "MFA challenges cap code guesses");
assert.match(totp, /AES-GCM/, "TOTP secrets are encrypted before D1 storage");
assert.match(totp, /verifyTotpCode/, "TOTP verification is server-side");
assert.match(auth, /__Host-bc_mfa/, "MFA challenge uses a host-only cookie");
assert.match(auth, /MFA_CHALLENGE_TTL_SECONDS = 5 \* 60/, "MFA challenge has a short lifetime");
assert.match(login, /isMfaRequiredForUser/, "enrolled named staff are gated at login");
assert.match(login, /mfaRequired: true/, "login returns an MFA challenge, not a session");
assert.match(verify, /last_used_step < \?/, "an authenticator time step cannot be replayed");
assert.match(verify, /attempt_count < 5/, "a challenge has a bounded number of authenticator guesses");
assert.match(verify, /mfa_login_challenges WHERE id = \?/, "MFA completion requires the issued durable challenge");
assert.match(verify, /headers\.append\("Set-Cookie"/, "session and challenge-clear cookies are sent separately");
assert.match(accountMfa, /action === "begin"/, "staff can begin enrollment");
assert.match(accountMfa, /action === "confirm"/, "staff must prove possession to enroll");
assert.match(client, /pendingMfaChallenge/, "the client keeps MFA challenge only in memory");
assert.match(client, /fetch\("\/auth\/mfa-verify"/, "the client verifies through the MFA endpoint");
assert.doesNotMatch(client, /local-dev[\s\S]{0,500}mfa-verify/, "MFA verification has no local development bypass");

console.log("MFA authentication contract passed");
