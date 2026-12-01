import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestGet, onRequestPost } from "../functions/admin/callsheet-index-card-recovery.js";

globalThis.crypto ||= webcrypto;
const env = {
  AUTH_SESSION_SECRET: "index-card-recovery-test-secret",
  AUTH_PRIMARY_TEAM_ID: "test-team",
  DB: { prepare() { throw new Error("Recovery must not access workspace data"); } },
  CLIPS: { get() { throw new Error("Recovery must not access cloud objects"); } },
};
const admin = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
const coach = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
for (const [handler, method] of [[onRequestGet, "GET"], [onRequestPost, "POST"]]) {
  const request = (cookie) => new Request("https://bcoffense.example/admin/callsheet-index-card-recovery?cardId=card", {
    method,
    headers: cookie ? { Cookie: cookie } : {},
    ...(method === "POST" ? { body: JSON.stringify({ cardId: "card", sourceRevision: "a".repeat(64) }) } : {}),
  });
  for (const cookie of ["", coach]) {
    const response = await handler({ request: request(cookie), env });
    assert.equal(response.status, 403, `${method} remains admin-only`);
  }
  if (method === "GET") {
    const response = await handler({ request: request(admin), env });
    assert.equal(response.status, 409, "history reads require a bound team and staff session");
  }
  if (method === "POST") {
    const response = await handler({ request: request(admin), env });
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.equal(body.code, "BC_INDEX_CARD_RECOVERY_PAUSED");
    assert.match(response.headers.get("Cache-Control"), /no-store/);
  }
}

console.log("call sheet index-card recovery authorization and legacy write guard: passed");
