import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { withLegacyClipWriter } from "../functions/_lib/clip-legacy-writer.js";
import { writeTeamClipManifest } from "../functions/_lib/team-workspace.js";
import { onRequestPost as upload, onRequestDelete as remove } from "../functions/clips/manifest.js";
import { onRequestPost as migratePlay } from "../functions/media/migrate-legacy-play-clip-manifests.js";
import { onRequestPost as migrateSignal } from "../functions/media/migrate-legacy-signal-manifests.js";

const dir = new URL("../migrations/", import.meta.url);
const schema = await Promise.all(
  (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()
    .map((name) => readFile(new URL(name, dir), "utf8")),
);

function fixture() {
  const raw = new DatabaseSync(":memory:");
  for (const migration of schema) raw.exec(migration);
  raw.exec(`
    PRAGMA foreign_keys = ON;
    INSERT INTO teams(id, name) VALUES ('a', 'A'), ('b', 'B');
    INSERT INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', printf('%064d', 0), 'workspace', 'hash', 1);
    INSERT INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes)
      VALUES ('a', 'r', 'release', 'hash', 1);
    INSERT INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
      VALUES ('a', printf('%064d', 0), 'r');
    INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision)
      VALUES ('a', printf('%064d', 0), 'r');
  `);
  const DB = {
    async batch() { throw new Error("Unexpected batch"); },
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() { return { success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }; },
            async first() { return raw.prepare(sql).get(...args) || null; },
          };
        },
      };
    },
  };
  return { raw, DB };
}

function setState(db, team, state) {
  db.prepare("UPDATE team_clip_legacy_write_controls SET state = ? WHERE team_id = ?").run(state, team);
}

function transition(db, team = "a") {
  db.prepare(`
    INSERT INTO team_season_transitions(
      team_id, transition_id, previous_season_id, previous_season_name,
      next_season_id, next_season_name, previous_workspace_revision,
      previous_release_revision, next_workspace_revision, next_release_revision, transitioned_at
    ) VALUES (?, 't', 'old', 'Old', 'new', 'New', 'w', 'r', 'new-w', 'new-r', 1)
  `).run(team);
}

{
  const { raw, DB } = fixture();
  let release;
  let entered;
  const enteredPromise = new Promise((resolve) => { entered = resolve; });
  const hold = new Promise((resolve) => { release = resolve; });
  const task = withLegacyClipWriter({ DB }, "a", "upload", async (lease) => {
    entered(lease);
    await hold;
    await writeTeamClipManifest({ put: async () => {} }, "a", "play", [], lease);
  });
  const lease = await enteredPromise;
  assert.throws(() => transition(raw), /writers have not been drained/);
  assert.throws(() => raw.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'first', 'First')"), /writers have not been drained/);
  assert.throws(() => raw.exec("UPDATE team_clip_legacy_writers SET team_id = 'b'"), /immutable/);
  setState(raw, "a", "draining");
  assert.throws(() => setState(raw, "a", "frozen"), /unsafe/);
  await assert.rejects(withLegacyClipWriter({ DB }, "a", "delete", async () => {}), { code: "BC_CLIP_LEGACY_WRITE_FROZEN" });
  await withLegacyClipWriter({ DB }, "b", "upload", async () => {});
  release();
  await task;
  await assert.rejects(writeTeamClipManifest({ put: async () => {} }, "a", "play", [], lease), /live team clip writer/);
  setState(raw, "a", "frozen");
  assert.throws(() => setState(raw, "a", "open"), /unsafe/);
  assert.throws(() => raw.exec("INSERT OR REPLACE INTO team_clip_legacy_write_controls VALUES ('a', 'open')"), /unique/);
  assert.throws(() => raw.exec("DELETE FROM team_clip_legacy_write_controls WHERE team_id = 'a'"), /cannot be deleted/);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM team_clip_legacy_writers").get().n, 0);
  raw.exec("DELETE FROM teams WHERE id = 'b'");
  raw.close();
}

{
  const { raw, DB } = fixture();
  await assert.rejects(withLegacyClipWriter({ DB }, "a", "upload", async () => { throw new Error("failed work"); }), /failed work/);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM team_clip_legacy_writers").get().n, 0);
  raw.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 'first', 'First')");
  await assert.rejects(withLegacyClipWriter({ DB }, "a", "upload", async () => {}), { code: "BC_CLIP_LEGACY_WRITE_FROZEN" });
  raw.close();
}

{
  const { raw, DB } = fixture();
  const unavailable = {
    prepare(sql) {
      if (sql.startsWith("DELETE FROM team_clip_legacy_writers")) {
        return { bind() { return { async run() { throw new Error("D1 unavailable"); } }; } };
      }
      return DB.prepare(sql);
    },
  };
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(withLegacyClipWriter({ DB: unavailable }, "a", "upload", async () => {}), /completion could not be confirmed/);
  } finally {
    console.error = originalError;
  }
  setState(raw, "a", "draining");
  assert.throws(() => setState(raw, "a", "frozen"), /unsafe/, "a failed release leaves an explicit blocking record");
  raw.close();
}

for (const kind of ["upload", "delete", "migrate-play", "migrate-signal"]) {
  const { raw, DB } = fixture();
  let resume;
  let notify;
  const entered = new Promise((resolve) => { notify = resolve; });
  const wait = new Promise((resolve) => { resume = resolve; });
  let paused = false;
  async function pause() {
    if (paused) return;
    paused = true;
    notify();
    await wait;
  }
  const store = {
    async get() { await pause(); return null; },
    async list() { await pause(); return { keys: [], list_complete: true }; },
    async put() {},
  };
  const bucket = {
    async get() { return { text: async () => JSON.stringify({ playbook: [] }) }; },
    async put() { return { size: 1 }; },
    async head() { return null; },
  };
  const env = {
    DB, SYNC_KV: store, CLIPS: bucket, AUTH_PRIMARY_TEAM_ID: "a",
    AUTH_SESSION_SECRET: "clip-writer-barrier-test-secret",
  };
  const cookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const headers = { Cookie: cookie, "X-BC-Legacy-Migration-Mode": "bounded-v1" };
  if (kind === "upload") headers["Content-Type"] = "video/mp4";
  const method = kind === "delete" ? "DELETE" : "POST";
  const request = new Request("https://bcoffense.test/clips/manifest?sig=play&id=clip", {
    method, headers, ...(kind === "upload" ? { body: new Uint8Array([1]) } : {}),
  });
  const route = { upload, delete: remove, "migrate-play": migratePlay, "migrate-signal": migrateSignal }[kind];
  const secondRequest = request.clone();
  const result = route({ request, env });
  await entered;
  assert.equal(raw.prepare("SELECT operation FROM team_clip_legacy_writers WHERE team_id = 'a'").get().operation, kind);
  setState(raw, "a", "draining");
  assert.throws(() => setState(raw, "a", "frozen"), /unsafe/, `${kind} stays registered while KV is in flight`);
  assert.throws(() => transition(raw), /writers have not been drained/);
  resume();
  assert.equal((await result).status, kind === "delete" ? 404 : 200, `${kind} finishes after the drain begins`);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM team_clip_legacy_writers").get().n, 0);
  setState(raw, "a", "frozen");
  const rejected = await route({ request: secondRequest, env });
  assert.equal(rejected.status, 409, `${kind} rejects new work while frozen`);
  assert.equal((await rejected.json()).code, "BC_CLIP_LEGACY_WRITE_FROZEN");
  raw.close();
}

console.log("clip writer barrier: in-flight routes, admission, drain, failures, and team isolation verified");
