import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import { commitWorkspaceAndPlayerRelease, readCurrentWorkspacePointer, sha256Hex } from "../functions/_lib/workspace-revisions.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { imageVersionedR2Key } from "../functions/_lib/image-media.js";
import { buildPlayerRelease, readCanonicalPlayerRelease, serializePlayerRelease } from "../functions/_lib/player-release.js";
import { onRequestGet as getWorkspace, onRequestPut as putWorkspace } from "../functions/workspace/revision.js";
import {
  createSeasonTransition, handleSeasonTransitionRequest, onRequestGet as getSeasons,
  onRequestPost as postSeason,
} from "../functions/workspace/seasons.js";
import { onRequestGet as getArchivedDiagram } from "../functions/workspace/season-diagram.js";
import { onRequestPost as rebuildRelease } from "../functions/admin/player-release.js";
import { onRequestPost as recoverScript } from "../functions/admin/script-recovery.js";
import { onRequestGet as readCardHistory, onRequestPost as recoverCard } from "../functions/admin/callsheet-index-card-recovery.js";
import { onRequestPut as writeBackup } from "../functions/sync/backup.js";

const migrationDir = new URL("../migrations/", import.meta.url);
const migrations = (await readdir(migrationDir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
const schema = await Promise.all(migrations.map((name) => readFile(new URL(name, migrationDir), "utf8")));

function database() {
  const db = new DatabaseSync(":memory:");
  for (const migration of schema) db.exec(migration);
  db.exec(`
    PRAGMA foreign_keys = ON;
    INSERT INTO teams(id, name) VALUES ('a', 'A'), ('b', 'B');
    UPDATE team_clip_legacy_write_controls SET state = 'draining';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen';
    INSERT INTO team_clip_catalogs(team_id, epoch, status)
      VALUES ('a', 'test-epoch-a', 'ready'), ('b', 'test-epoch-b', 'ready');
    INSERT INTO users(id, email, display_name, role, team_id)
      VALUES ('player', 'player@example.invalid', 'Player', 'player', 'a');
    INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'old-w', 'old-key', 'hash', 1), ('a', 'new-w', 'new-key', 'hash', 1),
             ('b', 'old-w', 'other-old-key', 'hash', 1);
    INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'old-r', 'old-release', 'hash', 1), ('a', 'new-r', 'new-release', 'hash', 1),
             ('b', 'old-r', 'other-old-release', 'hash', 1);
    INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
      VALUES ('a', 'old-w', 'old-r'), ('a', 'new-w', 'new-r'), ('b', 'old-w', 'old-r');
    INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
      VALUES ('a', 'old-w', 'old-r'), ('b', 'old-w', 'old-r');
    INSERT INTO player_quiz_attempts(id, team_id, player_name)
      VALUES ('attempt', 'a', 'Player'), ('other-attempt', 'b', 'Other');
    INSERT INTO player_reward_events(id, team_id, player_name) VALUES ('reward', 'a', 'Player');
    INSERT INTO player_helmet_stickers(id, team_id, player_name) VALUES ('sticker', 'a', 'Player');
    INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by)
      VALUES ('a', 'play:1', 'diagram', 'v1', 'media/teams/a/plays/play%3A1/diagram/v1', 17, 'image/png', 'checksum-a', 'date-a', 'coach'),
             ('a', 'clip:1', 'other', 'clip-v1', 'other-key', 12, 'video/mp4', 'checksum-clip', 'date-a', 'coach'),
             ('b', 'play:1', 'diagram', 'v2', 'other-team-key', 18, 'image/png', 'checksum-b', 'date-b', 'coach');
    INSERT INTO media_cleanup_candidates(team_id, r2_key, first_seen_at, last_seen_at, status)
      VALUES ('a', 'media/teams/a/plays/play%3A1/diagram/v1', 1, 1, 'pending');
    INSERT INTO authoritative_quiz_sessions(
      id, team_id, user_id, player_name, source_type, source_id, source_title,
      release_revision, start_key, question_count, expires_at
    ) VALUES ('inflight', 'a', 'player', 'Player', 'script', 'source',
      'Practice', 'old-r', 'start', 1, 200);
  `);
  return db;
}

function transition(db, overrides = {}) {
  const values = {
    team: "a", transition: "transition-1", oldSeason: "old-season", oldName: "Previous season",
    newSeason: "new-season", newName: "New season", oldWorkspace: "old-w",
    oldRelease: "old-r", newWorkspace: "new-w", newRelease: "new-r",
    ...overrides,
  };
  return db.prepare(`
    INSERT INTO team_season_transitions(
      team_id, transition_id, previous_season_id, previous_season_name,
      next_season_id, next_season_name, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision, transitioned_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 100)
  `).run(values.team, values.transition, values.oldSeason, values.oldName,
    values.newSeason, values.newName, values.oldWorkspace, values.oldRelease,
    values.newWorkspace, values.newRelease);
}

function d1(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql,
            values,
            async first() { return db.prepare(sql).get(...values) || null; },
            async all() { return { success: true, results: db.prepare(sql).all(...values) }; },
          };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map(({ sql, values }) => ({
          meta: { changes: Number(db.prepare(sql).run(...values).changes) },
        }));
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function bucket() {
  const objects = new Map();
  return {
    objects,
    async head(key) { return objects.get(key) || null; },
    async put(key, value, options) {
      const bytes = new Uint8Array(value);
      objects.set(key, {
        size: bytes.byteLength,
        body: bytes,
        customMetadata: options.customMetadata,
        text: async () => new TextDecoder().decode(bytes),
        arrayBuffer: async () => bytes.slice().buffer,
      });
    },
    async get(key) { return objects.get(key) || null; },
  };
}

{
  const db = database();
  db.exec("INSERT INTO teams(id, name) VALUES ('card-team', 'Cards')");
  const objects = bucket();
  const env = {
    DB: d1(db), CLIPS: objects, AUTH_PRIMARY_TEAM_ID: "card-team",
    AUTH_SESSION_SECRET: "card-history-route-test-secret",
  };
  const makeWorkspace = (label) => JSON.stringify({
    app: "BCOffense",
    callSheetSettings: JSON.stringify({ indexCards: [{ id: "card-1", name: "Card", front: [{ label }], back: [] }] }),
  });
  const historical = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "card-team", workspacePayload: makeWorkspace("Old"),
    playerReleasePayload: "{}", updatedAt: 200,
  });
  const current = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "card-team", expectedWorkspaceRevision: historical.current.workspaceRevision,
    workspacePayload: makeWorkspace("Current"), playerReleasePayload: "{}", updatedAt: 201,
  });
  const cookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const read = (query, expectedTeam = "card-team", expectedActor = "admin") => readCardHistory({
    request: new Request(`https://bcoffense.example/admin/callsheet-index-card-recovery?${query}`, {
      headers: { Cookie: cookie, "X-BC-Expected-Team": expectedTeam, "X-BC-Expected-Actor": expectedActor },
    }),
    env,
  });
  const list = await (await read("cardId=card-1")).json();
  assert.equal(list.workspaceRevision, current.current.workspaceRevision);
  assert(list.candidates.some((entry) => entry.sourceRevision === historical.current.workspaceRevision));
  const selected = await read(`cardId=card-1&sourceRevision=${historical.current.workspaceRevision}&expectedRevision=${current.current.workspaceRevision}`);
  assert.equal((await selected.json()).card.front[0].label, "Old");
  assert.equal((await read(`cardId=card-1&sourceRevision=${historical.current.workspaceRevision}&expectedRevision=${"f".repeat(64)}`)).status, 409);
  assert.equal((await read(`cardId=other&sourceRevision=${historical.current.workspaceRevision}&expectedRevision=${current.current.workspaceRevision}`)).status, 404);
  assert.equal((await read("cardId=card-1", "another-team")).status, 409);
  assert.equal((await read("cardId=card-1", "card-team", "another-admin")).status, 409);
  const originalGet = objects.get;
  for (const failure of ["unavailable", "corrupt"]) {
    objects.get = async (key) => {
      if (key.endsWith(`/${historical.current.workspaceRevision}.json`)) {
        if (failure === "unavailable") throw new Error("Injected historical object read failure");
        return { text: async () => "{invalid JSON" };
      }
      return originalGet(key);
    };
    const response = await read("cardId=card-1");
    const body = await response.json();
    assert.equal(response.status, 502);
    assert.equal(body.ok, false);
    assert.equal(body.candidates, undefined, "a partial history must not be reported as complete");
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    assert.equal((await readCurrentWorkspacePointer(env, "card-team")).workspaceRevision, current.current.workspaceRevision);
  }
  objects.get = originalGet;
  assert.equal((await readCurrentWorkspacePointer(env, "card-team")).workspaceRevision, current.current.workspaceRevision, "history reads do not commit a workspace");
  db.close();
}

{
  const db = database();
  db.exec(`
    INSERT INTO teams(id, name) VALUES ('auth-team', 'Auth');
    UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = 'auth-team';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'auth-team';
    INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('auth-team', 'epoch', 'ready');
    INSERT INTO users(id, email, display_name, role, team_id)
      VALUES ('managed-coach', 'managed@example.invalid', 'Managed', 'coach', 'auth-team');
    INSERT INTO staff_access(user_id, team_id, permissions_json)
      VALUES ('managed-coach', 'auth-team', '[]');
  `);
  const adapter = d1(db);
  const objects = bucket();
  const env = {
    DB: adapter, CLIPS: objects, AUTH_PRIMARY_TEAM_ID: "auth-team",
    AUTH_SESSION_SECRET: "season-transition-route-test-secret",
  };
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "auth-team",
    workspacePayload: JSON.stringify({ app: "BCOffense", playbook: '[{"play":"Power"}]',
      teamRoster: '[{"id":"keep"},{"id":"leave"}]', teamName: '"Team"' }),
    playerReleasePayload: "{}",
  });
  const admin = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const coach = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
  const player = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
  const managed = (await createSessionCookie({
    username: "managed@example.invalid", role: "coach", d1: true, d1_user_id: "managed-coach",
  }, env)).split(";")[0];
  const body = {
    teamId: "auth-team", actorId: "admin", transitionId: webcrypto.randomUUID(),
    expectedSeasonId: null, expectedWorkspaceRevision: initial.workspace.revision,
    expectedPlayerReleaseRevision: initial.playerRelease.revision,
    previousSeasonName: "2025", nextSeasonName: "2026", selectedPlayerIds: ["keep"],
  };
  function send({ cookie = admin, data = body, headers = {}, endpoint = handleSeasonTransitionRequest } = {}) {
    return endpoint({
      request: new Request("https://bcoffense.example/workspace/seasons", {
        method: "POST",
        headers: { ...(cookie ? { Cookie: cookie } : {}), "Content-Type": "application/json",
          "X-BC-Expected-Team": "auth-team", ...headers },
        body: typeof data === "string" ? data : JSON.stringify(data),
      }),
      env,
    });
  }
  assert.equal((await send({ endpoint: postSeason })).status, 428, "old clients cannot create a season without isolated storage");
  assert.equal((await send({ cookie: "" })).status, 401);
  assert.equal((await send({ cookie: player })).status, 403);
  assert.equal((await send({ cookie: managed, data: { ...body, actorId: "managed-coach" } })).status, 403,
    "view-only managed coaches cannot create seasons");
  assert.equal((await send({ headers: { Origin: "https://other.example" } })).status, 403);
  assert.equal((await send({ headers: { "X-BC-Expected-Team": "other-team" } })).status, 409);
  assert.equal((await send({ headers: { "X-BC-Expected-Team": "" } })).status, 409);
  assert.equal((await send({ data: { ...body, teamId: "other-team" } })).status, 409);
  assert.equal((await send({ data: { ...body, actorId: "coach" } })).status, 409);
  assert.equal((await send({ data: { ...body, actorSubject: "forged" } })).status, 409);
  assert.equal((await send({ headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal((await send({ data: "{" })).status, 400);
  assert.equal((await send({ data: "x".repeat(256 * 1024 + 1) })).status, 413);
  assert.equal((await send({ data: { ...body, transitionId: "invalid" } })).status, 400);
  db.prepare("UPDATE staff_access SET permissions_json = ? WHERE user_id = 'managed-coach'")
    .run(JSON.stringify(["feature:edit_workspace"]));
  const managedConflict = await send({ cookie: managed, data: {
    ...body, actorId: "managed-coach", expectedPlayerReleaseRevision: "a".repeat(64),
  } });
  assert.equal(managedConflict.status, 409);
  assert.equal((await managedConflict.json()).conflict, true,
    "an authorized managed coach reaches the paired-head check");
  db.prepare("UPDATE staff_access SET permissions_json = '[]' WHERE user_id = 'managed-coach'").run();
  assert.equal((await send({ cookie: managed, data: { ...body, actorId: "managed-coach" } })).status, 403,
    "revoked workspace access is checked again on every request");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions WHERE team_id = 'auth-team'").get().n, 0);

  const stale = await send({ data: { ...body, expectedPlayerReleaseRevision: "a".repeat(64) } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).conflict, true);
  const originalBatch = adapter.batch;
  adapter.batch = async (statements) => {
    await originalBatch.call(adapter, statements);
    throw new Error("response lost after commit");
  };
  const uncertain = await send();
  assert.equal(uncertain.status, 503);
  assert.equal((await uncertain.json()).code, "BC_SEASON_TRANSITION_UNCERTAIN");
  adapter.batch = originalBatch;
  const replay = await send();
  assert.equal(replay.status, 200);
  const receipt = await replay.json();
  assert.equal(receipt.replayed, true);
  assert.equal(receipt.transitionId, body.transitionId);
  assert.equal(receipt.workspace.r2Key, undefined);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions WHERE team_id = 'auth-team'").get().n, 1);
  assert.equal((await send({ data: { ...body, nextSeasonName: "Different" } })).status, 409,
    "reusing an ID for a different request is rejected");
  assert.equal((await send({ cookie: coach, data: { ...body, actorId: "coach" } })).status, 409,
    "a different static principal cannot replay the first principal's transition");
  db.close();
}

{
  const db = database();
  db.exec("INSERT INTO teams(id, name) VALUES ('route-team', 'Route')");
  const databaseAdapter = d1(db);
  const objects = bucket();
  const env = {
    DB: databaseAdapter, CLIPS: objects, AUTH_PRIMARY_TEAM_ID: "route-team",
    AUTH_SESSION_SECRET: "season-workspace-route-test-secret",
  };
  const cookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "route-team", workspacePayload: JSON.stringify({ app: "BCOffense", playbook: "[]" }),
    playerReleasePayload: "{}",
  });
  db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('route-team', 'season-one', 'One')");
  async function send({ revision = initial.workspace.revision, release = initial.playerRelease.revision, season = "season-one", includeSeason = true } = {}) {
    const headers = {
      Cookie: cookie, "Content-Type": "application/json",
      "X-BC-Expected-Workspace-Revision": revision,
    };
    if (includeSeason) {
      headers["X-BC-Expected-Workspace-Season"] = encodeURIComponent(JSON.stringify(season));
      headers["X-BC-Expected-Player-Release-Revision"] = release;
    }
    return putWorkspace({
      request: new Request("https://bcoffense.example/workspace/revision", {
        method: "PUT", headers,
        body: JSON.stringify({ app: "BCOffense", playbook: "[]", teamName: '"Team"' }),
      }),
      env,
    });
  }
  assert.equal((await send({ includeSeason: false })).status, 428, "older clients fail closed after a season begins");
  const staleSeason = await send({ season: null });
  assert.equal(staleSeason.status, 409);
  assert.equal((await staleSeason.json()).code, "BC_WORKSPACE_SEASON_CONFLICT");
  assert.equal((await send({ release: "invalid" })).status, 400, "malformed release revisions fail explicitly");
  const staleHead = await send({ release: "a".repeat(64) });
  assert.equal(staleHead.status, 409, "a stale release is an ordinary revision conflict");
  assert.equal((await staleHead.json()).code, undefined);
  const accepted = await send();
  assert.equal(accepted.status, 200, "a same-season request advances the paired heads");
  const receipt = await accepted.json();
  const batch = databaseAdapter.batch;
  databaseAdapter.batch = async (statements) => {
    db.prepare(`
      UPDATE team_seasons SET archived_at = 100, workspace_revision = ?, player_release_revision = ?
      WHERE team_id = 'route-team' AND season_id = 'season-one'
    `).run(receipt.revision, receipt.playerReleaseRevision);
    db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('route-team', 'season-two', 'Two')");
    return batch(statements);
  };
  const raced = await send({ revision: receipt.revision, release: receipt.playerReleaseRevision });
  assert.equal(raced.status, 409, "a transition between request validation and D1 commit is rejected");
  assert.equal((await raced.json()).code, "BC_WORKSPACE_SEASON_CONFLICT");
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'route-team'").get().workspace_revision, receipt.revision);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_workspace_writes WHERE team_id = 'route-team'").get().n, 1);
  databaseAdapter.batch = batch;
  let legacyReads = 0;
  env.SYNC_KV = { async getWithMetadata() { legacyReads += 1; return { value: { app: "BCOffense" } }; } };
  const rebuild = () => rebuildRelease({
    request: new Request("https://bcoffense.example/admin/player-release", { method: "POST", headers: { Cookie: cookie } }),
    env,
  });
  const current = await readCurrentWorkspacePointer(env, "route-team");
  const currentObject = objects.objects.get(current.workspace.r2Key);
  objects.objects.delete(current.workspace.r2Key);
  assert.equal((await rebuild()).status, 502, "missing canonical bytes cannot trigger an old KV recovery");
  objects.objects.set(current.workspace.r2Key, { ...currentObject, text: async () => '{"app":"BCOffense"}' });
  assert.equal((await rebuild()).status, 502, "corrupt workspace bytes cannot rebuild a release");
  assert.equal(legacyReads, 0, "an existing canonical head never falls back to a raw KV backup");
  objects.objects.set(current.workspace.r2Key, currentObject);
  const prepare = databaseAdapter.prepare;
  databaseAdapter.prepare = (sql) => sql.includes("FROM team_workspace_current AS current")
    ? { bind: () => ({ first: async () => null }) }
    : prepare(sql);
  assert.equal((await rebuild()).status, 502, "a head with missing joined metadata cannot trigger KV recovery");
  assert.equal(legacyReads, 0);
  databaseAdapter.prepare = prepare;
  assert.equal((await rebuild()).status, 200, "an admin can rebuild from a verified same-season workspace");
  const rebuilt = await readCurrentWorkspacePointer(env, "route-team");
  databaseAdapter.batch = async (statements) => {
    db.prepare(`
      UPDATE team_seasons SET archived_at = 101, workspace_revision = ?, player_release_revision = ?
      WHERE team_id = 'route-team' AND season_id = 'season-two'
    `).run(rebuilt.workspaceRevision, rebuilt.playerReleaseRevision);
    db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('route-team', 'season-three', 'Three')");
    return batch(statements);
  };
  assert.equal((await rebuild()).status, 409, "a season change during rebuild rejects the old release");
  assert.equal((await readCurrentWorkspacePointer(env, "route-team")).playerReleaseRevision, rebuilt.playerReleaseRevision);
  databaseAdapter.batch = batch;
  for (const [handler, url, body] of [
    [recoverScript, "/admin/script-recovery", { sourceRevision: rebuilt.workspaceRevision, scriptId: "old-script" }],
    [writeBackup, "/sync/backup", { app: "BCOffense", playbook: [] }],
  ]) {
    const response = await handler({
      request: new Request(`https://bcoffense.example${url}`, {
        method: handler === writeBackup ? "PUT" : "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
    });
    assert.equal(response.status, 409, `${url} must not restore unscoped historical data into an active season`);
    assert.equal((await response.json()).code, "BC_SEASON_RECOVERY_REVIEW_REQUIRED");
  }
  const pausedCard = await recoverCard({
    request: new Request("https://bcoffense.example/admin/callsheet-index-card-recovery", {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ sourceRevision: rebuilt.workspaceRevision, cardId: "old-card" }),
    }),
    env,
  });
  assert.equal(pausedCard.status, 409);
  assert.equal((await pausedCard.json()).code, "BC_INDEX_CARD_RECOVERY_PAUSED");
  const activeHistory = await readCardHistory({
    request: new Request("https://bcoffense.example/admin/callsheet-index-card-recovery?cardId=old-card", {
      headers: { Cookie: cookie, "X-BC-Expected-Team": "route-team", "X-BC-Expected-Actor": "admin" },
    }),
    env,
  });
  assert.equal(activeHistory.status, 409);
  assert.equal((await activeHistory.json()).code, "BC_SEASON_RECOVERY_REVIEW_REQUIRED");
  assert.equal((await readCurrentWorkspacePointer(env, "route-team")).workspaceRevision, rebuilt.workspaceRevision);
  db.exec(`
    INSERT INTO teams(id, name) VALUES ('bootstrap-team', 'Bootstrap'), ('active-empty-team', 'Active');
    INSERT INTO team_seasons(team_id, season_id, name) VALUES ('active-empty-team', 'active', 'Active');
  `);
  const rebuildForTeam = (teamId) => rebuildRelease({
    request: new Request("https://bcoffense.example/admin/player-release", { method: "POST", headers: { Cookie: cookie } }),
    env: { ...env, AUTH_PRIMARY_TEAM_ID: teamId },
  });
  assert.equal((await rebuildForTeam("active-empty-team")).status, 502, "an active season with no canonical head cannot bootstrap from KV");
  assert.equal(legacyReads, 0);
  assert.equal((await rebuildForTeam("bootstrap-team")).status, 200, "first-time pre-season KV bootstrap remains available");
  assert.equal(legacyReads, 1);
  const beforeBackupRace = await readCurrentWorkspacePointer(env, "bootstrap-team");
  databaseAdapter.batch = async (statements) => {
    db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('bootstrap-team', 'new-season', 'New')");
    return batch(statements);
  };
  const backupRace = await writeBackup({
    request: new Request("https://bcoffense.example/sync/backup", {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ app: "BCOffense", playbook: [], teamName: "Historical backup" }),
    }),
    env: { ...env, AUTH_PRIMARY_TEAM_ID: "bootstrap-team" },
  });
  assert.equal(backupRace.status, 502, "the D1 fence stops a raw backup that races the first active season");
  assert.equal((await readCurrentWorkspacePointer(env, "bootstrap-team")).workspaceRevision, beforeBackupRace.workspaceRevision);
  db.close();
}

// Exercise the internal creation path and archive/write routes in isolation.
// This does not establish that production cutover is safe.
{
  const db = database();
  const objects = bucket();
  db.exec(`
    INSERT INTO teams(id, name) VALUES ('flow-team', 'Sample');
    INSERT INTO users(id, email, display_name, role, team_id)
      VALUES ('flow-player', 'flow@example.invalid', 'Sample player', 'player', 'flow-team');
    UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = 'flow-team';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'flow-team';
    INSERT INTO team_clip_catalogs(team_id, epoch, status) VALUES ('flow-team', 'sample-epoch', 'ready');
  `);
  const env = {
    DB: d1(db), CLIPS: objects, AUTH_PRIMARY_TEAM_ID: "flow-team",
    AUTH_SESSION_SECRET: "isolated-season-flow-test-secret",
  };
  const coachCookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const playerCookie = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
  const sourcePlays = [
    { id: "old-power", mediaId: "old-media-power", formation: "Trips", play: "Power",
      keyPlayer1: "H", keyPlayerName1: "Former Player", keyPlayerRosterId1: "former",
      playerAssignments: { H: "former" }, notes: "Review this note" },
    { id: "old-boot", mediaId: "old-media-boot", formation: "Ace", play: "Boot",
      keyPlayer1: "Q", keyPlayerName1: "Former QB", keyPlayerRosterId1: "former" },
  ];
  const oldWorkspace = {
    app: "BCOffense", version: 3, exportDate: "2026-01-01T00:00:00.000Z",
    teamName: JSON.stringify("Sample Team"),
    teamRoster: JSON.stringify([{ id: "keep", name: "Returning Player" }, { id: "former", name: "Former Player" }]),
    playerPortalBranding: JSON.stringify({ accent: "#123456", logoUrl: "/logo.png", welcomeMessage: "Old season" }),
    playbook: JSON.stringify(sourcePlays),
    savedScripts: JSON.stringify([{ id: "old-script", name: "Old Practice", plays: sourcePlays }]),
    teamPersonnelPackages: JSON.stringify([{ id: "old-package" }]),
  };
  const oldRelease = await buildPlayerRelease(oldWorkspace, { teamId: "flow-team" });
  const diagramBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const diagramKey = imageVersionedR2Key("flow-team", "old-media-power", "v1");
  await objects.put(diagramKey, diagramBytes, { customMetadata: {} });
  db.prepare(`INSERT INTO team_media_manifests(team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by)
    VALUES ('flow-team', 'old-media-power', 'diagram', 'v1', ?, ?, 'image/png', ?, 'date', 'coach')`)
    .run(diagramKey, diagramBytes.byteLength, await sha256Hex(diagramBytes));
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "flow-team", workspacePayload: JSON.stringify(oldWorkspace),
    playerReleasePayload: serializePlayerRelease(oldRelease).text,
  });
  assert.equal(initial.committed, true);

  const args = {
    teamId: "flow-team", expectedWorkspaceRevision: initial.workspace.revision,
    expectedPlayerReleaseRevision: initial.playerRelease.revision, expectedSeasonId: null,
    previousSeasonName: "Previous season", nextSeasonName: "New season", selectedPlayerIds: ["keep"],
    transitionId: webcrypto.randomUUID(),
  };
  assert.equal((await createSeasonTransition(env, { ...args, expectedPlayerReleaseRevision: "a".repeat(64) })).conflict, true);
  await assert.rejects(createSeasonTransition(env, { ...args, selectedPlayerIds: ["missing"] }), /no longer on the current roster/);
  const sourceObject = objects.objects.get(initial.workspace.r2Key);
  objects.objects.set(initial.workspace.r2Key, { ...sourceObject, arrayBuffer: async () => new Uint8Array(sourceObject.size).buffer });
  await assert.rejects(createSeasonTransition(env, args), /integrity check/);
  objects.objects.set(initial.workspace.r2Key, sourceObject);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons WHERE team_id = 'flow-team'").get().n, 0);
  const created = await createSeasonTransition(env, args);
  assert.equal(created.committed, true);
  const replayed = await createSeasonTransition(env, args);
  assert.equal(replayed.replayed, true, "a repeated request returns its original receipt");
  assert.equal(replayed.nextSeasonId, created.nextSeasonId);
  await assert.rejects(createSeasonTransition(env, { ...args, selectedPlayerIds: ["former"] }),
    /already used for a different request/);
  await assert.rejects(createSeasonTransition(env, { ...args, actorId: "another-coach" }),
    /already used for a different request/);
  const { previousSeasonId, nextSeasonId } = created;
  const workspaceRevision = created.workspace.revision;
  const nextWorkspace = JSON.parse(await objects.objects.get(created.workspace.r2Key).text());
  const active = await readCurrentWorkspacePointer(env, "flow-team");
  assert.equal(active.seasonId, nextSeasonId);
  assert.equal(active.workspaceRevision, workspaceRevision);
  const activeRelease = await readCanonicalPlayerRelease(env, "flow-team");
  assert.equal(activeRelease.seasonName, "New season");
  assert.deepEqual(activeRelease.playbook, []);
  assert.deepEqual(activeRelease.scripts, []);
  assert.deepEqual(activeRelease.media.diagramMediaIds, []);
  assert.deepEqual(activeRelease.media.clipSigs, []);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE id = 'flow-player'").get().n, 1);
  assert.deepEqual(JSON.parse(nextWorkspace.teamRoster).map((player) => player.id), ["keep"]);
  assert.equal(JSON.parse(nextWorkspace.teamName), "Sample Team");
  assert.equal(Object.hasOwn(nextWorkspace, "savedScripts"), false);
  assert.equal(Object.hasOwn(nextWorkspace, "teamPersonnelPackages"), false);

  const archiveRequest = (cookie, teamId = "flow-team") => getSeasons({
    request: new Request(`https://bcoffense.example/workspace/seasons?seasonId=${previousSeasonId}`, {
      headers: { Cookie: cookie, "X-BC-Expected-Team": teamId },
    }),
    env,
  });
  const archiveResponse = await archiveRequest(coachCookie);
  assert.equal(archiveResponse.status, 200);
  const archivedResult = await archiveResponse.json();
  const archived = archivedResult.workspace;
  assert.deepEqual(archived, oldWorkspace);
  assert.equal((await archiveRequest(playerCookie)).status, 403);
  assert.equal((await archiveRequest(coachCookie, "another-team")).status, 409);
  const preview = await getArchivedDiagram({
    request: new Request(`https://bcoffense.example/workspace/season-diagram?seasonId=${previousSeasonId}&mediaId=old-media-power`, {
      headers: { Cookie: coachCookie, "X-BC-Expected-Team": "flow-team" },
    }),
    env,
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("X-BC-Archive-Ownership"), "unverified");
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), diagramBytes);

  const client = vm.createContext({ console, crypto: webcrypto });
  for (const file of ["../js/utils.js", "../js/playbook-import.js"]) {
    vm.runInContext(await readFile(new URL(file, import.meta.url), "utf8"), client);
  }
  const plan = JSON.parse(JSON.stringify(client._pbPlanSeasonImport(
    JSON.parse(nextWorkspace.playbook), JSON.parse(archived.playbook), [0], previousSeasonId,
    archivedResult.season.workspaceRevision,
  )));
  assert.equal(plan.added.length, 1);
  assert.equal(plan.added[0].play, "Power");
  assert.equal(plan.added[0].keyPlayer1, "H");
  assert.equal(plan.added[0].keyPlayerName1, "");
  assert.equal(plan.added[0].notes, "Review this note", "free-text notes still require coach review");
  assert.equal("keyPlayerRosterId1" in plan.added[0], false);
  assert.equal("playerAssignments" in plan.added[0], false);
  assert.equal(plan.added[0].seasonMediaIsolated, true);
  assert.notEqual(plan.added[0].mediaId, sourcePlays[0].mediaId);
  const repeated = client._pbPlanSeasonImport(plan.added, JSON.parse(archived.playbook), [0], previousSeasonId, archivedResult.season.workspaceRevision);
  assert.equal(repeated.added.length, 0);
  assert.equal(repeated.skipped[0].reason, "duplicate");

  const importedWorkspace = { ...nextWorkspace, playbook: JSON.stringify(plan.added) };
  const send = (season, revision, release) => putWorkspace({
    request: new Request("https://bcoffense.example/workspace/revision", {
      method: "PUT",
      headers: {
        Cookie: coachCookie, "Content-Type": "application/json",
        "X-BC-Expected-Workspace-Revision": revision,
        "X-BC-Expected-Workspace-Season": encodeURIComponent(JSON.stringify(season)),
        "X-BC-Expected-Player-Release-Revision": release,
      },
      body: JSON.stringify(importedWorkspace),
    }),
    env,
  });
  const objectCountBeforeStale = objects.objects.size;
  const stale = await send(null, active.workspaceRevision, active.playerReleaseRevision);
  assert.equal(stale.status, 409, "a pre-season device cannot publish even with the current heads");
  assert.equal((await stale.json()).code, "BC_WORKSPACE_SEASON_CONFLICT");
  assert.equal((await readCurrentWorkspacePointer(env, "flow-team")).workspaceRevision, workspaceRevision);
  assert.equal(objects.objects.size, objectCountBeforeStale);
  const saved = await send(nextSeasonId, active.workspaceRevision, active.playerReleaseRevision);
  assert.equal(saved.status, 200, await saved.clone().text());
  const published = await readCanonicalPlayerRelease(env, "flow-team");
  assert.deepEqual(published.playbook.map((play) => play.play), ["Power"]);
  assert.equal(published.playbook[0].seasonMediaIsolated, true);
  assert.deepEqual(published.media.diagramMediaIds, [plan.added[0].mediaId]);
  assert.deepEqual(published.media.clipSigs, [plan.added[0].mediaId]);
  assert.equal(objects.objects.has(diagramKey), true, "the archived diagram bytes remain untouched");
  const savedWorkspaceResponse = await getWorkspace({
    request: new Request("https://bcoffense.example/workspace/revision", { headers: { Cookie: coachCookie } }),
    env,
  });
  assert.equal(savedWorkspaceResponse.status, 200);
  const savedWorkspace = (await savedWorkspaceResponse.json()).workspace;
  assert.deepEqual(JSON.parse(savedWorkspace.playbook), plan.added);
  assert.deepEqual(JSON.parse(savedWorkspace.teamRoster).map((player) => player.id), ["keep"]);
  assert.equal(Object.hasOwn(savedWorkspace, "savedScripts"), false);
  const staleHead = await send(nextSeasonId, active.workspaceRevision, active.playerReleaseRevision);
  assert.equal(staleHead.status, 409, "an older same-season workspace cannot overwrite the import");
  assert.equal((await readCurrentWorkspacePointer(env, "flow-team")).workspaceRevision, (await saved.json()).revision);
  assert.deepEqual((await (await archiveRequest(coachCookie)).json()).workspace, oldWorkspace,
    "the selective import does not rewrite the archive");
  const updated = await readCurrentWorkspacePointer(env, "flow-team");
  const laterArgs = {
    ...args, expectedSeasonId: nextSeasonId,
    transitionId: webcrypto.randomUUID(),
    expectedWorkspaceRevision: updated.workspaceRevision,
    expectedPlayerReleaseRevision: updated.playerReleaseRevision,
    previousSeasonName: "Ignored for an existing season", nextSeasonName: "Another season",
    selectedPlayerIds: [],
  };
  assert.equal((await createSeasonTransition(env, { ...laterArgs, expectedSeasonId: "stale" })).conflict, true);
  const later = await createSeasonTransition(env, laterArgs);
  assert.equal(later.committed, true);
  assert.equal(later.previousSeasonId, nextSeasonId);
  const secondArchive = await getSeasons({
    request: new Request(`https://bcoffense.example/workspace/seasons?seasonId=${nextSeasonId}`, {
      headers: { Cookie: coachCookie, "X-BC-Expected-Team": "flow-team" },
    }),
    env,
  });
  const archivedSecond = await secondArchive.json();
  assert.equal(archivedSecond.season.name, "New season");
  assert.deepEqual(JSON.parse(archivedSecond.workspace.playbook), plan.added);
  assert.deepEqual((await readCanonicalPlayerRelease(env, "flow-team")).playbook, []);
  assert.deepEqual((await (await archiveRequest(coachCookie)).json()).workspace, oldWorkspace);
  const historicalReceipt = await createSeasonTransition(env, args);
  assert.equal(historicalReceipt.nextSeasonId, nextSeasonId);
  assert.notEqual(historicalReceipt.nextSeasonId, (await readCurrentWorkspacePointer(env, "flow-team")).seasonId,
    "a historical receipt does not assert which season is current");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

for (const differentIntent of [false, true]) {
  const db = database();
  db.exec(`
    INSERT INTO teams(id, name) VALUES ('retry-race', 'Race');
    UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = 'retry-race';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'retry-race';
    INSERT INTO team_clip_catalogs VALUES ('retry-race', 'epoch-retry', 'ready');
  `);
  const objects = bucket();
  const adapter = d1(db);
  const env = { DB: adapter, CLIPS: objects };
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "retry-race", workspacePayload: JSON.stringify({
      app: "BCOffense", playbook: "[]", teamRoster: JSON.stringify([{ id: "one" }, { id: "two" }]),
    }),
    playerReleasePayload: "{}",
  });
  const args = {
    teamId: "retry-race", expectedWorkspaceRevision: initial.workspace.revision,
    expectedPlayerReleaseRevision: initial.playerRelease.revision, expectedSeasonId: null,
    previousSeasonName: "Old", nextSeasonName: "New", selectedPlayerIds: ["one", "two"],
    transitionId: webcrypto.randomUUID(),
  };
  const originalBatch = adapter.batch.bind(adapter);
  let concurrent;
  adapter.batch = async (statements) => {
    adapter.batch = originalBatch;
    concurrent = await createSeasonTransition(env, {
      ...args, nextSeasonName: differentIntent ? "Other" : args.nextSeasonName,
      selectedPlayerIds: ["two", "one"],
    });
    return originalBatch(statements);
  };
  if (differentIntent) {
    await assert.rejects(createSeasonTransition(env, args), /already used for a different request/);
  } else {
    const replay = await createSeasonTransition(env, args);
    assert.equal(replay.replayed, true);
    assert.equal(replay.nextSeasonId, concurrent.nextSeasonId);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions WHERE team_id = 'retry-race'").get().n, 1);
  assert.equal((await readCurrentWorkspacePointer(env, "retry-race")).seasonId, concurrent.nextSeasonId);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

{
  const db = database();
  db.exec(`
    INSERT INTO teams(id, name) VALUES ('race-team', 'Race');
    UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = 'race-team';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'race-team';
  `);
  const objects = bucket();
  const adapter = d1(db);
  const env = { DB: adapter, CLIPS: objects };
  const source = { app: "BCOffense", playbook: JSON.stringify([{ play: "Power" }]), teamRoster: "[]" };
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "race-team", workspacePayload: JSON.stringify(source), playerReleasePayload: "{}",
  });
  const args = {
    teamId: "race-team", expectedWorkspaceRevision: initial.workspace.revision,
    expectedPlayerReleaseRevision: initial.playerRelease.revision, expectedSeasonId: null,
    previousSeasonName: "Old", nextSeasonName: "New", selectedPlayerIds: [],
    transitionId: webcrypto.randomUUID(),
  };
  await assert.rejects(createSeasonTransition(env, args), /clip catalog is not ready/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons WHERE team_id = 'race-team'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_workspace_revisions WHERE team_id = 'race-team'").get().n, 1,
    "a transition failure rolls back candidate D1 rows");
  assert.equal((await readCurrentWorkspacePointer(env, "race-team")).workspaceRevision, initial.workspace.revision);
  db.exec("INSERT INTO team_clip_catalogs VALUES ('race-team', 'epoch-race', 'ready')");

  const originalGet = objects.get;
  objects.get = async (key) => {
    const object = await originalGet(key);
    if (key !== initial.workspace.r2Key && object) {
      return { ...object, arrayBuffer: async () => new Uint8Array(object.size).buffer };
    }
    return object;
  };
  await assert.rejects(createSeasonTransition(env, args), /new season workspace failed its integrity check/);
  objects.get = originalGet;
  assert.equal((await readCurrentWorkspacePointer(env, "race-team")).workspaceRevision, initial.workspace.revision);

  const originalBatch = adapter.batch.bind(adapter);
  let competing;
  adapter.batch = async (statements) => {
    adapter.batch = originalBatch;
    competing = await commitWorkspaceAndPlayerRelease(env, objects, {
      teamId: "race-team", expectedWorkspaceRevision: initial.workspace.revision,
      workspacePayload: JSON.stringify({ ...source, teamName: '"Changed"' }),
      playerReleasePayload: '{"changed":true}',
    });
    return originalBatch(statements);
  };
  const raced = await createSeasonTransition(env, args);
  assert.equal(raced.conflict, true, "a save between preparation and commit wins without being overwritten");
  assert.equal((await readCurrentWorkspacePointer(env, "race-team")).workspaceRevision, competing.workspace.revision);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons WHERE team_id = 'race-team'").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

for (const responseLost of [false, true]) {
  const db = database();
  db.exec(`
    INSERT INTO teams(id, name) VALUES ('uncertain-team', 'Uncertain');
    UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = 'uncertain-team';
    UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = 'uncertain-team';
    INSERT INTO team_clip_catalogs VALUES ('uncertain-team', 'epoch-uncertain', 'ready');
  `);
  const objects = bucket();
  const adapter = d1(db);
  const env = { DB: adapter, CLIPS: objects };
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "uncertain-team", workspacePayload: '{"app":"BCOffense","playbook":"[]"}',
    playerReleasePayload: "{}",
  });
  const originalBatch = adapter.batch.bind(adapter);
  adapter.batch = async (statements) => {
    await originalBatch(statements);
    if (responseLost) throw new Error("Connection lost after commit");
    return undefined;
  };
  const args = {
    teamId: "uncertain-team", expectedWorkspaceRevision: initial.workspace.revision,
    expectedPlayerReleaseRevision: initial.playerRelease.revision, expectedSeasonId: null,
    previousSeasonName: "Old", nextSeasonName: "New", selectedPlayerIds: [],
    transitionId: webcrypto.randomUUID(),
  };
  await assert.rejects(createSeasonTransition(env, args),
    responseLost ? /Connection lost after commit/ : /result is uncertain/);
  assert.notEqual((await readCurrentWorkspacePointer(env, "uncertain-team")).seasonId, null,
    "an unconfirmed response can follow a committed transition");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons WHERE team_id = 'uncertain-team' AND archived_at IS NOT NULL").get().n, 1);
  adapter.batch = originalBatch;
  const replay = await createSeasonTransition(env, args);
  assert.equal(replay.replayed, true);
  assert.equal(replay.nextSeasonId, (await readCurrentWorkspacePointer(env, "uncertain-team")).seasonId);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions WHERE team_id = 'uncertain-team'").get().n, 1);
  assert.throws(() => db.prepare("UPDATE team_season_transitions SET intent_checksum = ? WHERE team_id = 'uncertain-team'")
    .run("a".repeat(64)), /immutable/);
  assert.throws(() => db.exec("INSERT OR REPLACE INTO team_season_transitions SELECT * FROM team_season_transitions WHERE team_id = 'uncertain-team'"), /immutable/);
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO team_season_transitions(
      team_id, transition_id, previous_season_id, previous_season_name,
      next_season_id, next_season_name, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision,
      transitioned_at, actor_id, intent_checksum
    )
    SELECT team_id, 'different-id', previous_season_id, previous_season_name,
      next_season_id, next_season_name, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision,
      transitioned_at, actor_id, intent_checksum
    FROM team_season_transitions WHERE team_id = 'uncertain-team'
  `), /immutable/, "the next-season uniqueness constraint cannot replace a receipt");
  db.close();
}

for (const hasActiveSeason of [false, true]) {
  const db = database();
  if (hasActiveSeason) {
    db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'old-season', 'Original name')");
  }
  transition(db);
  const seasons = db.prepare("SELECT season_id, name, archived_at, workspace_revision, player_release_revision FROM team_seasons WHERE team_id = 'a' ORDER BY season_id").all().map((row) => ({ ...row }));
  assert.deepEqual(seasons, [
    { season_id: "new-season", name: "New season", archived_at: null, workspace_revision: null, player_release_revision: null },
    { season_id: "old-season", name: hasActiveSeason ? "Original name" : "Previous season", archived_at: 100, workspace_revision: "old-w", player_release_revision: "old-r" },
  ]);
  for (const [table, column, id] of [
    ["team_season_quiz_attempts", "attempt_id", "attempt"],
    ["team_season_reward_events", "reward_id", "reward"],
    ["team_season_helmet_stickers", "sticker_id", "sticker"],
    ["team_season_quiz_sessions", "session_id", "inflight"],
  ]) {
    assert.equal(db.prepare(`SELECT season_id FROM ${table} WHERE team_id = ? AND ${column} = ?`).get("a", id).season_id, "old-season");
  }
  for (const table of ["team_workspace_current", "team_player_release_current"]) {
    assert.deepEqual({ ...db.prepare(`SELECT workspace_revision, player_release_revision FROM ${table} WHERE team_id = 'a'`).get() }, {
      workspace_revision: "new-w", player_release_revision: "new-r",
    });
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_workspace_transition_guard").get().n, 0,
    "the transition-only guard is cleared before the statement commits");
  assert.throws(() => db.exec(`
    UPDATE team_workspace_current SET workspace_revision = 'old-w', player_release_revision = 'old-r'
    WHERE team_id = 'a' AND workspace_revision = 'new-w'
  `), /Season-aware workspace writes are not enabled/,
  "even an old device that fetched the new head cannot publish its old season");
  assert.throws(() => db.exec(`
    UPDATE team_workspace_current SET updated_at = 200
    WHERE team_id = 'a' AND workspace_revision = 'new-w'
  `), /Season-aware workspace writes are not enabled/,
  "ordinary writes remain disabled until a season-aware protocol exists");
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "new-w");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_quiz_attempts WHERE team_id = 'b'").get().n, 0);
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'b'").get().workspace_revision, "old-w");
  assert.deepEqual({ ...db.prepare("SELECT media_id, version, r2_key, size, content_type, checksum FROM team_season_diagrams WHERE team_id = 'a' AND season_id = 'old-season'").get() }, {
    media_id: "play:1", version: "v1", r2_key: "media/teams/a/plays/play%3A1/diagram/v1",
    size: 17, content_type: "image/png", checksum: "checksum-a",
  }, "the snapshot captures exact team diagram pointer evidence, not other media kinds");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_diagrams WHERE team_id = 'b'").get().n, 0);
  assert.equal(db.prepare("SELECT status FROM media_cleanup_candidates WHERE team_id = 'a'").get().status, "resolved", "a newly archived object cannot remain a cleanup candidate");
  assert.throws(() => db.exec("UPDATE team_media_manifests SET version = 'stale' WHERE team_id = 'a' AND media_id = 'play:1'"),
    /Season-aware diagram write required/, "a pre-transition upload cannot move the pointer after the snapshot");
  assert.throws(() => db.exec("DELETE FROM team_media_manifests WHERE team_id = 'a' AND media_id = 'play:1'"),
    /Season-aware diagram write required/, "a pre-transition delete cannot remove the pointer after the snapshot");
  db.exec(`
    INSERT INTO team_season_diagram_writes(
      team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version,
      version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
    ) VALUES ('a', 'diagram-write', 'new-season', 'new-w', 'play:1', 'put', 'v1',
      'v3', 'new-diagram', 17, 'image/png', 'changed', 'date-a', 'coach')
  `);
  assert.equal(db.prepare("SELECT version FROM team_season_diagrams WHERE team_id = 'a'").get().version, "v1", "later current-pointer changes do not rewrite the archived version");
  assert.throws(() => db.exec("UPDATE team_season_diagrams SET r2_key = 'changed' WHERE team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec("DELETE FROM team_season_diagrams WHERE team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec(`
    INSERT INTO team_season_diagrams
    SELECT team_id, season_id, 'new-media', version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
    FROM team_season_diagrams WHERE team_id = 'a'
  `), /immutable/, "new references cannot be added to a completed snapshot");
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO team_season_diagrams
    SELECT * FROM team_season_diagrams WHERE team_id = 'a'
  `), /immutable/);
  assert.throws(() => db.exec("DELETE FROM team_season_diagram_snapshots WHERE team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO team_season_diagram_snapshots
    SELECT * FROM team_season_diagram_snapshots WHERE team_id = 'a'
  `), /immutable/);
  db.exec(`
    INSERT INTO player_quiz_attempts(id, team_id, player_name, authoritative_session_id)
      VALUES ('completed-late', 'a', 'Player', 'inflight');
    INSERT INTO player_reward_events(id, team_id, player_name) VALUES ('new-reward', 'a', 'Player');
  `);
  assert.equal(db.prepare("SELECT season_id FROM team_season_quiz_attempts WHERE team_id = 'a' AND attempt_id = 'completed-late'").get().season_id, "old-season", "in-flight quiz results stay with their original season");
  assert.equal(db.prepare("SELECT season_id FROM team_season_reward_events WHERE team_id = 'a' AND reward_id = 'new-reward'").get().season_id, "new-season");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1, "login accounts are retained");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

{
  const db = database();
  transition(db);
  db.exec(`
    INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'later-w', 'later-key', 'hash', 1);
    INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'later-r', 'later-release', 'hash', 1);
    INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
      VALUES ('a', 'later-w', 'later-r');
  `);
  const write = db.prepare(`
    INSERT INTO team_season_workspace_writes(
      team_id, write_id, expected_season_id, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision, written_at
    ) VALUES ('a', ?, ?, ?, ?, 'later-w', 'later-r', 200)
  `);
  assert.throws(() => write.run("stale-season", "old-season", "new-w", "new-r"), /Workspace season changed/,
    "a stale device cannot rebase old edits onto the new season's latest head");
  assert.throws(() => write.run("legacy-device", null, "new-w", "new-r"), /Workspace season changed/,
    "a client without a season token fails closed");
  assert.throws(() => write.run("stale-head", "new-season", "old-w", "old-r"), /head changed/,
    "the correct season alone cannot overwrite a newer head");
  assert.throws(() => write.run("stale-release", "new-season", "new-w", "old-r"), /head changed/,
    "both members of the paired head are checked");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_workspace_writes").get().n, 0,
    "rejected writes do not leave success receipts");
  write.run("valid", "new-season", "new-w", "new-r");
  for (const table of ["team_workspace_current", "team_player_release_current"]) {
    assert.deepEqual({ ...db.prepare(`SELECT workspace_revision, player_release_revision FROM ${table} WHERE team_id = 'a'`).get() }, {
      workspace_revision: "later-w", player_release_revision: "later-r",
    }, "a season-aware write advances the two heads atomically");
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_workspace_write_guard").get().n, 0);
  assert.throws(() => db.exec("UPDATE team_season_workspace_writes SET written_at = 201 WHERE team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec("DELETE FROM team_season_workspace_writes WHERE team_id = 'a'"), /immutable/);
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO team_season_workspace_writes
    SELECT * FROM team_season_workspace_writes WHERE team_id = 'a'
  `), /immutable/);
  db.exec(`
    INSERT INTO team_season_workspace_writes(
      team_id, write_id, expected_season_id, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision, written_at
    ) VALUES ('a', 'reuse-content', 'new-season', 'later-w', 'later-r', 'old-w', 'old-r', 201)
  `);
  assert.throws(() => write.run("aba-stale", "old-season", "old-w", "old-r"), /Workspace season changed/,
    "matching content hashes from a past season do not authorize a stale write");
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "old-w");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

{
  const db = database();
  const env = { DB: d1(db) };
  const objects = bucket();
  const oldWorkspace = await sha256Hex("old workspace");
  const oldRelease = await sha256Hex("old release");
  const newWorkspace = await sha256Hex("new workspace");
  const newRelease = await sha256Hex("new release");
  db.exec("INSERT INTO teams(id, name) VALUES ('c', 'C')");
  const initial = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "c", workspacePayload: "old workspace", playerReleasePayload: "old release",
  });
  assert.equal(initial.committed, true);
  assert.equal((await readCurrentWorkspacePointer(env, "c")).seasonId, null,
    "the current head identifies the pre-season workspace explicitly");
  const preSeason = await commitWorkspaceAndPlayerRelease(env, objects, {
    teamId: "c", expectedWorkspaceRevision: oldWorkspace,
    seasonWrite: { expectedSeasonId: null, expectedPlayerReleaseRevision: oldRelease },
    workspacePayload: "new workspace", playerReleasePayload: "new release",
  });
  assert.equal(preSeason.committed, true, "an explicitly pre-season write uses the receipt path");
  const rollbackInput = {
    teamId: "c", expectedWorkspaceRevision: newWorkspace,
    seasonWrite: { expectedSeasonId: null, expectedPlayerReleaseRevision: newRelease },
    workspacePayload: "rollback workspace", playerReleasePayload: "rollback release",
  };
  db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON team_season_workspace_writes BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  await assert.rejects(commitWorkspaceAndPlayerRelease(env, objects, rollbackInput), /test failure/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_workspace_revisions WHERE team_id = 'c' AND revision = ?").get(await sha256Hex("rollback workspace")).n, 0,
    "a receipt failure rolls back the D1 revision batch");
  assert.equal(objects.objects.size, 6, "a failed D1 batch retains its immutable candidate bytes");
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'c'").get().workspace_revision, newWorkspace);
  db.exec("DROP TRIGGER reject_receipt");
  db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('c', 'new-season', 'New')");
  assert.equal((await readCurrentWorkspacePointer(env, "c")).seasonId, "new-season",
    "the current head and active-season identity are read together");
  const oldDevice = await commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput,
    seasonWrite: { expectedSeasonId: null, expectedPlayerReleaseRevision: newRelease },
  });
  assert.equal(oldDevice.conflict, true, "a pre-season device cannot write after a season starts even with fresh heads");
  assert.equal(oldDevice.current.workspaceRevision, newWorkspace);
  const staleRelease = await commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput,
    seasonWrite: { expectedSeasonId: "new-season", expectedPlayerReleaseRevision: oldRelease },
  });
  assert.equal(staleRelease.conflict, true, "a stale release head blocks the write");
  const staleWorkspace = await commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput,
    expectedWorkspaceRevision: oldWorkspace,
    seasonWrite: { expectedSeasonId: "new-season", expectedPlayerReleaseRevision: newRelease },
  });
  assert.equal(staleWorkspace.conflict, true, "a stale workspace head blocks the write");
  db.prepare("UPDATE team_player_release_current SET workspace_revision = ?, player_release_revision = ? WHERE team_id = 'c'").run(oldWorkspace, oldRelease);
  const inconsistentHeads = await commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput,
    seasonWrite: { expectedSeasonId: "new-season", expectedPlayerReleaseRevision: newRelease },
  });
  assert.equal(inconsistentHeads.conflict, true, "a drifted player-release pointer blocks the write");
  db.prepare("UPDATE team_player_release_current SET workspace_revision = ?, player_release_revision = ? WHERE team_id = 'c'").run(newWorkspace, newRelease);
  await assert.rejects(commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput, seasonWrite: { expectedPlayerReleaseRevision: newRelease },
  }), /explicit originating season/);
  await assert.rejects(commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput, expectedWorkspaceRevision: "",
  }), /previous workspace head/);
  const accepted = await commitWorkspaceAndPlayerRelease(env, objects, {
    ...rollbackInput,
    seasonWrite: { expectedSeasonId: "new-season", expectedPlayerReleaseRevision: newRelease },
  });
  assert.equal(accepted.committed, true);
  for (const table of ["team_workspace_current", "team_player_release_current"]) {
    const row = db.prepare(`SELECT workspace_revision, player_release_revision FROM ${table} WHERE team_id = 'c'`).get();
    assert.equal(row.workspace_revision, accepted.workspace.revision);
    assert.equal(row.player_release_revision, accepted.playerRelease.revision);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_workspace_write_guard").get().n, 0);
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "old-w",
    "writes cannot move another team's head");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
}

{
  const db = database();
  db.exec("DELETE FROM team_media_manifests WHERE team_id = 'a'");
  transition(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_diagram_snapshots WHERE team_id = 'a'").get().n, 1, "an empty snapshot is distinguishable from a missing snapshot");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_diagrams WHERE team_id = 'a'").get().n, 0);
  assert.throws(() => db.exec(`
    INSERT INTO team_season_diagrams VALUES
    ('a', 'old-season', 'late', 'v', 'late-key', 1, 'image/png', 'checksum', 'date', 'coach')
  `), /immutable/, "even an empty snapshot cannot gain later references");
  db.close();
}

{
  const db = database();
  db.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'different-active', 'Active')");
  assert.throws(() => transition(db), /active season changed/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions").get().n, 0);
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "old-w");
  db.close();
}

{
  const db = database();
  db.exec("INSERT INTO team_seasons(team_id, season_id, name, archived_at, workspace_revision, player_release_revision) VALUES ('a', 'new-season', 'Already archived', 50, 'old-w', 'old-r')");
  assert.throws(() => transition(db), /target already exists/);
  assert.throws(() => transition(db, { oldRelease: "new-r" }), /workspace changed/, "the release head is checked as well as the workspace head");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions").get().n, 0);
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "old-w");
  db.close();
}

{
  const db = database();
  db.exec(`
    INSERT INTO team_seasons(team_id, season_id, name, archived_at, workspace_revision, player_release_revision)
      VALUES ('a', 'older-season', 'Older', 50, 'old-w', 'old-r');
    INSERT INTO team_season_quiz_sessions(team_id, session_id, season_id)
      VALUES ('a', 'inflight', 'older-season');
    INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'old-season', 'Previous');
    INSERT INTO player_quiz_attempts(id, team_id, player_name, authoritative_session_id)
      VALUES ('existing-attempt', 'a', 'Player', 'inflight');
    DELETE FROM team_season_quiz_attempts WHERE team_id = 'a' AND attempt_id = 'existing-attempt';
  `);
  transition(db);
  assert.equal(db.prepare("SELECT season_id FROM team_season_quiz_attempts WHERE team_id = 'a' AND attempt_id = 'existing-attempt'").get().season_id, "older-season", "backfilled verified results follow their already-attributed session");
  assert.equal(db.prepare("SELECT season_id FROM team_season_quiz_sessions WHERE team_id = 'a' AND session_id = 'inflight'").get().season_id, "older-season");
  db.close();
}

{
  const db = database();
  db.exec("UPDATE team_workspace_current SET workspace_revision = 'new-w', player_release_revision = 'new-r' WHERE team_id = 'a'");
  assert.throws(() => transition(db), /workspace changed/, "a stale transition cannot archive or move the newer head");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons WHERE team_id = 'a'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_quiz_attempts WHERE team_id = 'a'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_season_transitions").get().n, 0);
  db.close();
}

{
  const db = database();
  db.exec("UPDATE team_player_release_current SET workspace_revision = 'new-w', player_release_revision = 'new-r' WHERE team_id = 'a'");
  assert.throws(() => transition(db), /workspace changed/, "a drifted player-release head also blocks a transition");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_seasons WHERE team_id = 'a'").get().n, 0);
  db.close();
}

{
  const db = database();
  db.exec("UPDATE team_workspace_current SET workspace_revision = 'new-w', player_release_revision = 'new-r' WHERE team_id = 'a'");
  db.exec("BEGIN");
  db.exec("INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES ('a', 'batch-candidate', 'batch-key', 'hash', 1)");
  try {
    transition(db);
    assert.fail("stale transition must abort the batch");
  } catch (error) {
    db.exec("ROLLBACK");
    assert.match(error.message, /workspace changed/);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_workspace_revisions WHERE revision = 'batch-candidate'").get().n, 0, "a D1-style failed batch rolls back preceding revision metadata");
  db.close();
}

{
  const db = database();
  db.exec("INSERT INTO player_quiz_attempts(id, team_id, player_name, authoritative_session_id) VALUES ('orphan', 'a', 'Player', 'missing')");
  assert.throws(() => transition(db), /unattributed quiz session/);
  for (const table of ["team_seasons", "team_season_transitions", "team_season_diagram_snapshots", "team_season_diagrams", "team_season_quiz_sessions", "team_season_quiz_attempts"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE team_id = 'a'`).get().n, 0, `${table} rolls back with a failed transition`);
  }
  assert.equal(db.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = 'a'").get().workspace_revision, "old-w");
  assert.equal(db.prepare("SELECT status FROM media_cleanup_candidates WHERE team_id = 'a'").get().status, "pending", "failed transitions roll back cleanup-ledger changes");
  db.close();
}

console.log("season transition transaction: atomic archival, history, conflicts, and isolation verified");
