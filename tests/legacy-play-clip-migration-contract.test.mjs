import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { teamClipManifestKey } from "../functions/_lib/team-context.js";
import { onRequestPost } from "../functions/media/migrate-legacy-play-clip-manifests.js";

const [route, clips] = await Promise.all([
  readFile(new URL("../functions/media/migrate-legacy-play-clip-manifests.js", import.meta.url), "utf8"),
  readFile(new URL("../js/play-clips.js", import.meta.url), "utf8"),
]);

assert.match(route, /getSessionFromRequest/, "legacy play clip migration requires an authenticated session");
assert.match(route, /isAdmin\(session\)/, "only admins can start the legacy play clip migration");
assert.match(route, /teamId !== primaryTeamId/, "legacy play clip migration is scoped to the configured primary team");
assert.match(route, /readCurrentWorkspaceRevision/, "migration resolves matches from the current immutable workspace revision");
assert.match(route, /target\.ambiguous/, "ambiguous historic keys are never guessed");
assert.match(route, /await copyLegacyClip\(bucket/, "the shared copy verifies legacy bytes before commit");
assert.match(route, /await writeTeamClipManifest\(store, teamId, target\.mediaId, copied, lease\)/, "migration commits to a permanent play media ID");
assert.match(route, /await writeTeamClipManifest\(store, teamId, sig, \[\], lease\)/, "old tag manifests are tombstoned instead of deleted");
assert.doesNotMatch(route, /bucket\.delete\(/, "legacy play migration never deletes recovery objects");
assert.match(clips, /migrate-legacy-play-clip-manifests/, "admin startup invokes the dedicated play-clip migration route");
const workspaceTargets = vm.runInNewContext(
  `${route.slice(route.indexOf("function cleanText"), route.indexOf("async function readCurrentWorkspace"))}
   targetsFromWorkspace`,
);
const legacyPlay = { id: "old", formation: "Trips", play: "Power", personnel: "11", type: "Run" };
const isolatedPlay = { ...legacyPlay, id: "fresh", mediaId: "fresh", seasonMediaIsolated: true };
for (const playbook of [[legacyPlay, isolatedPlay], [isolatedPlay, legacyPlay], [isolatedPlay]]) {
  const target = workspaceTargets({ playbook }).get("Trips|Power|11|Run");
  assert.equal(target.ambiguous, true, "isolated calls cannot claim a legacy clip, regardless of order");
}

function migrationFixture({ count = 0, inactive = false, playbook = [], frozen = false } = {}) {
  const teamId = "test-team";
  const keys = Array.from({ length: count }, (_, i) => `clips:legacy-${String(i).padStart(5, "0")}`);
  const canonical = new Map();
  if (inactive) keys.forEach((key) => canonical.set(teamClipManifestKey(teamId, key.slice(6)), { deleted: true }));
  const writes = [];
  let listCalls = 0;
  let gets = 0;
  const env = {
    AUTH_SESSION_SECRET: "legacy-migration-test-secret",
    AUTH_PRIMARY_TEAM_ID: teamId,
    DB: {
      batch: async () => [],
      prepare(sql) {
        return { bind() { return { async run() {
          return { success: true, meta: { changes: frozen && sql.includes("INSERT INTO team_clip_legacy_writers") ? 0 : 1 } };
        }, async first() {
          if (sql.includes("AS catalog_epoch")) {
            return { season_id: null, workspace_revision: "a".repeat(64), catalog_epoch: null };
          }
          if (sql.includes("FROM team_workspace_current")) {
            return { team_id: teamId, workspace_revision: "a".repeat(64), player_release_revision: "b".repeat(64) };
          }
          if (sql.includes("FROM team_workspace_revisions")) {
            return { team_id: teamId, revision: "a".repeat(64), r2_key: "test-workspace" };
          }
          return null;
        } }; } };
      },
    },
    CLIPS: { async get() { return { async text() { return JSON.stringify({ playbook }); } }; } },
    SYNC_KV: {
      async list({ cursor, limit }) {
        listCalls += 1;
        assert.equal(limit, 100);
        const offset = cursor ? Number(cursor) : 0;
        const page = keys.slice(offset, offset + limit);
        const next = offset + page.length;
        return {
          keys: page.map((name) => ({ name })),
          list_complete: next >= keys.length,
          cursor: String(next),
        };
      },
      async get(key) {
        gets += 1;
        if (key.startsWith("team:")) return canonical.get(key) ?? null;
        return keys.includes(key) ? [] : null;
      },
      async put(key, value) { writes.push({ key, value }); canonical.set(key, JSON.parse(value)); },
    },
  };
  return {
    keys, canonical, writes, stats: () => ({ listCalls, gets }),
    async run({ mode = "bounded-v2", continuation = null, body } = {}) {
      const before = { listCalls, gets };
      const cookie = await createSessionCookie({ username: "admin", role: "admin" }, env);
      const response = await onRequestPost({
        env,
        request: new Request("https://bcoffense.test/media/migrate", {
          method: "POST",
          headers: { Cookie: cookie.split(";")[0], ...(mode ? { "X-BC-Legacy-Migration-Mode": mode } : {}) },
          ...(mode === "bounded-v2" ? { body: body ?? JSON.stringify({ continuation }) } : {}),
        }),
      });
      return { status: response.status, data: await response.json(), listCalls: listCalls - before.listCalls, gets: gets - before.gets };
    },
  };
}

const frozen = migrationFixture({ count: 10, frozen: true });
const rejected = await frozen.run();
assert.equal(rejected.status, 409);
assert.equal(rejected.data.code, "BC_CLIP_LEGACY_WRITE_FROZEN");
assert.equal(rejected.listCalls, 0, "a frozen writer cannot scan or mutate legacy clips");
assert.equal(frozen.writes.length, 0);

const fixture = migrationFixture({ count: 10 });
const bounded = await fixture.run();
assert.equal(bounded.status, 200);
assert.equal(fixture.writes.length, 8, "one request performs at most eight retirements");
assert.equal(bounded.data.unscanned, 2);
assert.equal(bounded.data.remaining, 2);
assert.equal(bounded.data.complete, false, "unscanned entries cannot be reported complete");
const resumed = await fixture.run({ continuation: bounded.data.continuation });
assert.equal(resumed.data.retired.length, 2);
assert.equal(resumed.data.complete, true);
assert.equal(fixture.writes.length, 10, "continuation does not skip the rest of a partially processed page");

const exact = await migrationFixture({ count: 8 }).run();
assert.equal(exact.data.unscanned, 0);
assert.equal(exact.data.complete, true, "an exactly full final batch can be complete");

const inactive = await migrationFixture({ count: 3, inactive: true }).run();
assert.equal(inactive.data.inactive, 3);
assert.equal(inactive.data.complete, true, "tombstones do not require additional work");

const large = migrationFixture({ count: 1201, inactive: true });
large.canonical.delete(teamClipManifestKey("test-team", "legacy-01200"));
let continuation = null;
for (let batch = 0; batch < 13; batch += 1) {
  const result = await large.run({ continuation });
  assert.equal(result.listCalls, 1, "each invocation lists exactly one page");
  assert(result.gets <= 101, "inactive scans are bounded to 100 canonical reads, with one extra for a live legacy key");
  if (batch < 12) {
    assert.equal(result.data.listingTruncated, true);
    assert.equal(result.data.complete, false, "an incomplete KV listing cannot prove completion");
    assert.equal(result.data.inactive, 100);
  } else {
    assert.equal(result.data.retired.length, 1, "a live key behind tombstones remains reachable");
    assert.equal(result.data.complete, true);
  }
  continuation = result.data.continuation;
}
assert.equal(continuation, null);
assert.equal(large.writes.length, 1);

const unresolved = migrationFixture({
  count: 100,
  inactive: true,
  playbook: [{ formation: "aaa", play: "bbb", id: "p" }],
});
unresolved.keys.unshift("clips:aaa|bbb||");
unresolved.canonical.set(teamClipManifestKey("test-team", "play:p"), [{ id: "existing" }]);
const issuePage = await unresolved.run();
assert.equal(issuePage.data.skipped.length, 1);
assert.equal(issuePage.data.continuation.issues, true);
const finalPage = await unresolved.run({ continuation: issuePage.data.continuation });
assert.equal(finalPage.data.complete, false, "an earlier skipped item remains unresolved after later pages");
assert.equal(finalPage.data.remaining, 1);
assert.equal(finalPage.data.continuation, null);

const vanished = migrationFixture({ count: 10 });
const first = await vanished.run();
vanished.keys.splice(7, 1);
const repeated = await vanished.run({ continuation: first.data.continuation });
assert.equal(repeated.data.retired.length, 2, "a missing marker repeats the page instead of skipping later keys");

const oldClient = await fixture.run({ mode: "" });
assert.equal(oldClient.status, 409);
assert.equal(oldClient.listCalls, 0, "old clients are rejected before listing or mutation");
const v1 = await migrationFixture({ count: 101, inactive: true }).run({ mode: "bounded-v1" });
assert.equal(v1.data.listingTruncated, true, "the deployed v1 client still receives an incomplete result");
assert.equal(v1.gets, 100);
const invalid = await fixture.run({ continuation: { cursor: 9, after: null, issues: false } });
assert.equal(invalid.status, 400);
assert.equal(invalid.listCalls, 0);
const oversize = await fixture.run({ body: "x".repeat(8193) });
assert.equal(oversize.status, 413);
assert.equal(oversize.listCalls, 0);

{
  let requests = 0;
  let resets = 0;
  let saved = null;
  const start = clips.indexOf("  async function migrateLegacyPlayClipManifests()");
  const end = clips.indexOf("  function silentMimeType()", start);
  assert(start >= 0 && end > start);
  const context = vm.createContext({
    isAdminUser: () => true,
    window: {
      mediaUploadOutbox: {
        captureOriginEvidence: () => ({ seasonId: null }),
        beginWorkspaceMediaWrite: async () => ({ check: async () => {} }),
        checkWorkspaceMediaWriteAfterRequest: async () => {},
      },
      workspaceTabCoordinator: { trackWorkspaceWriter: (operation) => operation(() => {}) },
    },
    document: { addEventListener: () => {} },
    _legacyPlayMigrationPromise: null,
    _legacyPlayMigrationAttempted: false,
    _legacyPlayMigrationDeferred: false,
    STORAGE_KEYS: { LEGACY_CLIP_MIGRATION_CONTINUATION: "continuation" },
    storageManager: {
      get: () => saved,
      set: (_key, value, options) => { saved = value; assert.equal(options.skipCloudAutoPush, true); return true; },
    },
    fetch: async (_url, options) => {
      requests += 1;
      assert.equal(options.headers["X-BC-Legacy-Migration-Mode"], "bounded-v2");
      assert.equal(JSON.parse(options.body).continuation, null);
      return { ok: true, json: async () => ({
        ok: true, migrated: [{ sig: "test" }], retired: [], skipped: [], failed: [], complete: false,
        continuation: { cursor: "next", after: null, issues: false },
      }) };
    },
    resetReleaseCache: () => { resets += 1; },
    console,
  });
  const migrate = vm.runInContext(`${clips.slice(start, end)}\nmigrateLegacyPlayClipManifests`, context);
  assert.equal(await migrate(), 1);
  assert.equal(await migrate(), 0);
  assert.equal(requests, 1, "a page runs no more than one migration request");
  assert.equal(saved.cursor, "next", "continuation is persisted for a later startup");
  assert.equal(resets, 1);
  context._legacyPlayMigrationAttempted = false;
  context.fetch = async (_url, options) => {
    requests += 1;
    assert.equal(JSON.parse(options.body).continuation.cursor, "next");
    return { ok: true, json: async () => ({
      ok: true, migrated: [], skipped: [], failed: [], complete: true, continuation: null,
    }) };
  };
  assert.equal(await migrate(), 0);
  assert.equal(requests, 2, "a later startup resumes the saved continuation");
  assert.equal(saved, null);
}

console.log("legacy play clip migration: authorization and bounded completion contracts passed");
