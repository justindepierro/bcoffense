import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));

const script = fileURLToPath(new URL("../scripts/e2e-local-server.mjs", import.meta.url));
const server = spawn(process.execPath, [script, "--practice-workspace", `--port=${port}`], {
  stdio: ["ignore", "pipe", "pipe"],
});
const base = `http://127.0.0.1:${port}`;
try {
  const [message] = await Promise.race([
    once(server.stdout, "data"),
    once(server, "error").then(([error]) => { throw error; }),
    once(server, "exit").then(([code]) => { throw new Error(`Local practice server exited: ${code}`); }),
  ]);
  assert.match(String(message), /local practice workspace/);
  const cookies = [];
  for (const [username, role] of [["admin", "admin"], ["coach", "coach"], ["player-one", "player"], ["player-two", "player"]]) {
    const response = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: "practice" }),
    });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    assert.match(cookie, /^bc_local_practice_session=/);
    cookies.push(cookie);
    const session = await fetch(`${base}/auth/me`, { headers: { Cookie: cookie } });
    const { user } = await session.json();
    assert.equal(user.username, username);
    assert.equal(user.role, role);
    assert.equal(user.teamId, "local-practice-team");
    assert.equal(user.d1UserId, `local-${username}`);
  }
  assert.equal(new Set(cookies).size, 4, "practice identities have separate sessions");
  const workspace = await fetch(`${base}/workspace/revision`, { headers: { Cookie: cookies[0] } });
  assert.equal(workspace.status, 503, "the preview never pretends that cloud workspace reads succeeded");
  const publish = await fetch(`${base}/sync/backup`, { method: "PUT", headers: { Cookie: cookies[0] } });
  assert.equal(publish.status, 503, "the preview never pretends that cloud writes succeeded");
  const cardRestore = await fetch(`${base}/admin/callsheet-index-card-recovery`, { method: "POST", headers: { Cookie: cookies[0] } });
  assert.equal(cardRestore.status, 503);
} finally {
  server.kill("SIGTERM");
  await once(server, "exit");
}
