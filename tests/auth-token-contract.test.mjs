import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { onRequest as openInvite } from "../functions/auth/accept-invite.js";
import { onRequest as openReset } from "../functions/auth/reset-confirm.js";
import { createVerificationToken } from "../functions/_lib/d1-auth.js";
import { sendInvitationEmail } from "../functions/_lib/email.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const authHelpers = await readFile(new URL("functions/_lib/d1-auth.js", `file://${root}/`), "utf8");
const inviteRoute = await readFile(new URL("functions/auth/accept-invite.js", `file://${root}/`), "utf8");

assert.match(
  authHelpers,
  /UPDATE verification_tokens SET used_at = \? WHERE user_id = \? AND type = \? AND used_at IS NULL/,
  "issuing an invite or reset revokes prior unused links of the same type",
);
assert.match(
  authHelpers,
  /db\.batch\(\[revokeOutstanding, insert\]\)/,
  "link revocation and replacement are one D1 transaction",
);
assert.match(
  authHelpers,
  /WHERE id = \? AND status = 'invited'/,
  "invitation activation cannot overwrite an already active account",
);
assert.match(
  inviteRoute,
  /const activated = await activateD1User/, 
  "invite route checks the guarded activation result",
);
assert.match(
  inviteRoute,
  /if \(!activated\)/,
  "invite route fails closed after a stale or duplicate activation",
);
assert.match(
  inviteRoute,
  /session_epoch: user\.session_epoch/,
  "an invitation-created session carries an existing account session epoch",
);

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(`CREATE TABLE verification_tokens (
  id TEXT PRIMARY KEY, user_id TEXT, type TEXT, token_hash TEXT, expires_at INTEGER, used_at INTEGER
)`);
const db = {
  prepare(sql) {
    return { bind: (...values) => ({
      first: async () => sqlite.prepare(sql).get(...values),
      run: async () => ({ meta: sqlite.prepare(sql).run(...values) }),
    }) };
  },
};
for (const { handler, path, type } of [
  { handler: openInvite, path: "accept-invite", type: "invitation" },
  { handler: openReset, path: "reset-confirm", type: "password_reset" },
]) {
  const token = await createVerificationToken(db, "synthetic-user", type, 3600);
  const get = () => handler({ env: { DB: db }, request: new Request(`https://app.example.test/auth/${path}?token=${token}`) });
  let response = await get();
  assert.equal(response.status, 200);
  assert.match(await response.text(), /type="password"/);
  assert.equal(sqlite.prepare("SELECT used_at FROM verification_tokens WHERE type = ?").get(type).used_at, null);
  sqlite.prepare("UPDATE verification_tokens SET expires_at = 0 WHERE type = ?").run(type);
  response = await get();
  assert.ok(response.status >= 400);
  assert.doesNotMatch(await response.text(), /type="password"/);
}

const realFetch = globalThis.fetch;
const inviteUrl = "https://app.example.test/auth/accept-invite?token=synthetic";
const invite = { to: "user@example.test", displayName: "Test Player", inviteUrl, subject: "Invitation" };
try {
  const env = { RESEND_API_KEY: "test-only" };
  globalThis.fetch = async () => new Response("{}", { status: 200 });
  assert.deepEqual(await sendInvitationEmail(env, invite), { inviteSent: true, inviteDelivery: "sent" });
  globalThis.fetch = async () => { throw new TypeError("Connection interrupted"); };
  assert.deepEqual(await sendInvitationEmail(env, invite), { inviteSent: false, inviteDelivery: "unconfirmed", inviteUrl });
} finally {
  globalThis.fetch = realFetch;
  sqlite.close();
}

console.log("Auth token and invitation delivery contracts passed.");
