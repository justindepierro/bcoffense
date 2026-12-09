import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const { createSessionCookie, getSessionFromRequest } = await import("../functions/_lib/auth.js");
const { hashPassword, verifyD1Credentials } = await import("../functions/_lib/d1-auth.js");
const { onRequest: authMiddleware } = await import("../functions/_middleware.js");
const { onRequestGet: playerReleaseGet } = await import("../functions/player/release.js");
const { onRequest: changeAccount } = await import("../functions/auth/players/[id].js");

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (path) => readFile(new URL(path, `file://${root}/`), "utf8");
const [auth, d1Auth, migration] = await Promise.all([
  source("functions/_lib/auth.js"),
  source("functions/_lib/d1-auth.js"),
  source("migrations/0027_account_session_epochs.sql"),
]);

assert.match(migration, /CREATE TABLE IF NOT EXISTS account_session_epochs/, "the session epoch has a forward-safe D1 table");
assert.match(migration, /session_epoch TEXT NOT NULL/, "each recorded epoch is mandatory");
assert.match(auth, /se: String\(user\.session_epoch \|\| ""\)/, "new D1 cookies carry their account session epoch");
assert.match(auth, /LEFT JOIN account_session_epochs ON account_session_epochs\.user_id = users\.id/, "D1 session validation reads the current epoch");
assert.match(auth, /String\(session\.se \|\| ""\) !== String\(row\.session_epoch \|\| ""\)/, "a stale signed epoch is rejected");
assert.match(d1Auth, /COALESCE\(account_session_epochs\.session_epoch, ''\) AS session_epoch/, "normal D1 logins load the current epoch");
assert.match(d1Auth, /session_epoch: String\(user\.session_epoch \|\| ""\)/, "the verified login result carries the epoch into its replacement cookie");

const env = {
  AUTH_SESSION_SECRET: "session-epoch-contract-secret",
  AUTH_PRIMARY_TEAM_ID: "team-session-epoch",
};

function epochDb(epoch) {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            first: async () => {
              assert.match(sql, /LEFT JOIN account_session_epochs/, "session lookup joins the epoch state");
              return {
                role: "admin",
                status: "active",
                team_id: "team-session-epoch",
                permissions_json: "[]",
                sessions_invalid_before: 0,
                session_epoch: epoch,
              };
            },
          };
        },
      };
    },
  };
}

function requestFor(cookie) {
  return new Request("https://bcoffense.example/auth/me", {
    headers: { Cookie: cookie.split(";")[0] },
  });
}

async function loginEpochDb(epoch) {
  const passwordHash = await hashPassword("login-password-2026");
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            first: async () => {
              if (/FROM users\s+LEFT JOIN account_session_epochs/.test(sql)) {
                return {
                  id: "named-admin-id",
                  email: "named-admin@example.com",
                  display_name: "Named Admin",
                  role: "admin",
                  team_id: "team-session-epoch",
                  status: "active",
                  password_hash: passwordHash,
                  failed_login_count: 0,
                  lockout_until: null,
                  session_epoch: epoch,
                };
              }
              throw new Error(`Unexpected login query: ${sql}`);
            },
            run: async () => {
              if (/UPDATE users SET failed_login_count = 0/.test(sql)) {
                return { meta: { changes: 1 } };
              }
              throw new Error(`Unexpected login write: ${sql}`);
            },
          };
        },
      };
    },
  };
}

const namedUser = {
  username: "named-admin@example.com",
  role: "admin",
  label: "Named Admin",
  d1: true,
  d1_user_id: "named-admin-id",
};

const legacyCookie = await createSessionCookie(namedUser, env);
env.DB = epochDb("");
assert.ok(await getSessionFromRequest(requestFor(legacyCookie), env), "legacy D1 cookies remain valid while the account has no epoch");

const freshEpoch = "d7d105b1-84f9-4b85-b6d0-9e74a46355be";
const freshCookie = await createSessionCookie({ ...namedUser, session_epoch: freshEpoch }, env);
env.DB = epochDb(freshEpoch);
assert.ok(await getSessionFromRequest(requestFor(freshCookie), env), "the replacement cookie matches the new epoch");
assert.equal(await getSessionFromRequest(requestFor(legacyCookie), env), null, "an earlier same-second cookie is rejected by epoch mismatch");

const staleCookie = await createSessionCookie({ ...namedUser, session_epoch: "old-epoch" }, env);
assert.equal(await getSessionFromRequest(requestFor(staleCookie), env), null, "a prior nonempty epoch is rejected after revocation");

const normalLogin = await verifyD1Credentials(
  "named-admin@example.com",
  "login-password-2026",
  await loginEpochDb(freshEpoch),
);
assert.equal(normalLogin?.session_epoch, freshEpoch, "normal named login carries the current epoch forward");
const normalLoginCookie = await createSessionCookie(normalLogin, env);
env.DB = epochDb(freshEpoch);
assert.ok(await getSessionFromRequest(requestFor(normalLoginCookie), env), "a normal new login remains authenticated after a prior revocation");

{
  const database = new DatabaseSync(":memory:");
  const dateNow = Date.now;
  Date.now = () => 1796810400000;
  try {
    for (const migration of ["0001_initial_schema", "0003_lockout_sessions", "0013_account_session_state", "0023_staff_access", "0027_account_session_epochs"]) {
      database.exec(await source(`migrations/${migration}.sql`));
    }
    database.exec("INSERT INTO teams (id, name) VALUES ('test-accounts', 'Fixture team')");
    const password = "disposable-account-password";
    const passwordHash = await hashPassword(password);
    const add = database.prepare(`INSERT INTO users (id, email, display_name, role, team_id, status, password_hash)
      VALUES (?, ?, ?, ?, 'test-accounts', 'active', ?)`);
    for (const role of ["admin", "coach", "player"]) add.run(role, `${role}@example.test`, role, role, passwordHash);
    const accountEnv = {
      ...env,
      DB: {
        prepare(sql) {
          const statement = database.prepare(sql);
          return { bind: (...args) => ({
            first: async () => statement.get(...args) ?? null,
            run: async () => ({ success: true, meta: statement.run(...args) }),
          }) };
        },
        async batch(statements) {
          database.exec("BEGIN");
          try {
            const results = await Promise.all(statements.map((statement) => statement.run()));
            database.exec("COMMIT");
            return results;
          } catch (error) {
            database.exec("ROLLBACK");
            throw error;
          }
        },
      },
    };
    async function signIn(role) {
      const user = await verifyD1Credentials(`${role}@example.test`, password, accountEnv.DB);
      return user ? await createSessionCookie(user, accountEnv) : null;
    }
    const adminCookie = await signIn("admin");
    const playerBefore = await signIn("player");
    const coachBefore = await signIn("coach");
    const apply = (role, body) => changeAccount({
      env: accountEnv, params: { id: role },
      request: new Request(`https://bcoffense.example/auth/players/${role}`, {
        method: "POST",
        headers: { Cookie: adminCookie.split(";")[0], "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const session = (cookie) => getSessionFromRequest(requestFor(cookie), accountEnv);

    assert.equal((await apply("player", { action: "disable" })).status, 200);
    assert.equal(await signIn("player"), null, "disabled players cannot sign in");
    assert.equal(await session(playerBefore), null, "disabling immediately revokes the current session");
    assert.equal((await apply("player", { action: "enable" })).status, 200);
    assert.ok(await session(await signIn("player")), "a re-enabled player can use a fresh session in the same second");
    assert.equal(await session(playerBefore), null, "re-enabling does not restore the pre-disable session");

    const grant = await apply("coach", { action: "set-coach-access", permissions: ["tab:playbook", "tab:quiz", "tab:leaderboard"] });
    assert.deepEqual(await grant.json(), { ok: true, permissions: ["tab:playbook", "tab:quiz", "tab:leaderboard"] });
    assert.equal(await session(coachBefore), null, "the old same-second coach session is revoked");
    assert.deepEqual((await session(await signIn("coach")))?.permissions, ["tab:playbook", "tab:quiz", "tab:leaderboard"],
      "a fresh coach session receives the saved grants immediately");
  } finally {
    Date.now = dateNow;
    database.close();
  }
}

{
  let sessionReads = 0;
  let releaseReads = 0;
  let sessionEpoch = "";
  const releaseUrl = "https://bcoffense.example/player/release";
  const playerEnv = {
    ...env,
    DB: {
      async batch() { throw new Error("A release GET must never write"); },
      prepare(sql) {
        return { bind(id) {
          return { async first() {
            if (sql.includes("LEFT JOIN account_session_epochs")) {
              assert.equal(id, "named-player-id");
              sessionReads++;
              return { role: "player", status: "active", team_id: "named-player-team", session_epoch: sessionEpoch };
            }
            assert.match(sql, /team_player_release_current/);
            assert.equal(id, "named-player-team");
            releaseReads++;
            return null;
          } };
        } };
      },
    },
  };
  const playerCookie = await createSessionCookie({
    username: "named-player@example.com", role: "player", d1: true, d1_user_id: "named-player-id",
  }, playerEnv);
  const playerRequest = new Request(releaseUrl, { headers: { Cookie: playerCookie.split(";")[0] } });
  const runRelease = (request, handlerRequest = request.clone()) => {
    const data = {};
    return authMiddleware({
      request, env: playerEnv, data,
      next: () => playerReleaseGet({ request: handlerRequest, env: playerEnv, data }),
    });
  };

  assert.equal((await runRelease(playerRequest)).status, 404, "a valid player reaches the release lookup");
  assert.equal(sessionReads, 1, "middleware and handler verify one session despite receiving distinct Request objects");
  assert.equal(releaseReads, 1);
  assert.equal((await runRelease(playerRequest, new Request(releaseUrl))).status, 403, "a replaced cookie cannot borrow middleware authorization");
  assert.equal(releaseReads, 1);
  sessionEpoch = "revoked";
  assert.equal((await runRelease(playerRequest)).status, 401, "a new Pages request checks the current session epoch");
  assert.equal(sessionReads, 3);
  assert.equal(releaseReads, 1);
}

console.log("session epoch contract: revocation and request-scoped validation verified");
