import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createSessionCookie } from "../functions/_lib/auth.js";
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
assert.match(route, /await bucket\.get\(sourceKey\)/, "legacy clip bytes are read before a permanent manifest is committed");
assert.match(route, /await bucket\.head\(destinationKey\)/, "the canonical play clip copy is verified before commit");
assert.match(route, /existingSource !== sourceKey/, "a pre-existing destination must prove its exact archived source");
assert.match(route, /existingEtag !== sourceEtag/, "a pre-existing destination must prove its archived object version");
assert.match(route, /legacyEtag: sourceEtag/, "the copied object retains its verified source version evidence");
assert.match(route, /await writeTeamClipManifest\(store, teamId, target\.mediaId, copied\)/, "migration commits to a permanent play media ID");
assert.match(route, /await writeTeamClipManifest\(store, teamId, sig, \[\]\)/, "old tag manifests are tombstoned instead of deleted");
assert.doesNotMatch(route, /bucket\.delete\(/, "legacy play migration never deletes recovery objects");
assert.match(clips, /migrate-legacy-play-clip-manifests/, "admin startup invokes the dedicated play-clip migration route");
assert.match(clips, /attempt < 8/, "play-clip migration is bounded across requests");

async function runMigration({ count, truncated = false, inactive = false, compatible = true, pages = 1 }) {
  const teamId = "test-team";
  const keys = Array.from({ length: count }, (_, i) => `clips:legacy-${String(i).padStart(3, "0")}`);
  const writes = [];
  let listCalls = 0;
  const env = {
    AUTH_SESSION_SECRET: "legacy-migration-test-secret",
    AUTH_PRIMARY_TEAM_ID: teamId,
    DB: {
      batch: async () => [],
      prepare(sql) {
        return { bind() { return { async first() {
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
    CLIPS: { async get() { return { async text() { return JSON.stringify({ playbook: [] }); } }; } },
    SYNC_KV: {
      async list() {
        listCalls += 1;
        return {
          keys: listCalls === 1 ? keys.map((name) => ({ name })) : [],
          list_complete: !truncated && listCalls >= pages,
          cursor: "next",
        };
      },
      async get(key) {
        if (key.startsWith("team:")) return inactive ? { deleted: true } : null;
        return [];
      },
      async put(key, value) { writes.push({ key, value }); },
    },
  };
  const cookie = await createSessionCookie({ username: "admin", role: "admin" }, env);
  const response = await onRequestPost({
    env,
    request: new Request("https://bcoffense.test/media/migrate", {
      method: "POST",
      headers: {
        Cookie: cookie.split(";")[0],
        ...(compatible ? { "X-BC-Legacy-Migration-Mode": "bounded-v1" } : {}),
      },
    }),
  });
  return { status: response.status, data: await response.json(), writes, listCalls };
}

const bounded = await runMigration({ count: 10 });
assert.equal(bounded.status, 200);
assert.equal(bounded.writes.length, 8, "one request performs at most eight retirements");
assert.equal(bounded.data.unscanned, 2);
assert.equal(bounded.data.remaining, 2);
assert.equal(bounded.data.complete, false, "unscanned entries cannot be reported complete");

const exact = await runMigration({ count: 8 });
assert.equal(exact.data.unscanned, 0);
assert.equal(exact.data.complete, true, "an exactly full final batch can be complete");

const inactive = await runMigration({ count: 3, inactive: true });
assert.equal(inactive.data.inactive, 3);
assert.equal(inactive.data.complete, true, "tombstones do not require additional work");
assert.equal(inactive.writes.length, 0);

const multiplePages = await runMigration({ count: 1, inactive: true, pages: 2 });
assert.equal(multiplePages.listCalls, 2);
assert.equal(multiplePages.data.listingTruncated, false);
assert.equal(multiplePages.data.complete, true, "a completed multi-page listing is not truncated");

const truncated = await runMigration({ count: 1, truncated: true, inactive: true });
assert.equal(truncated.listCalls, 20, "listing remains bounded");
assert.equal(truncated.data.listingTruncated, true);
assert.equal(truncated.data.complete, false, "an incomplete KV listing cannot prove completion");

const oldClient = await runMigration({ count: 10, compatible: false });
assert.equal(oldClient.status, 409);
assert.equal(oldClient.listCalls, 0, "old clients are rejected before listing or mutation");
assert.equal(oldClient.writes.length, 0);

for (const partial of [
  { unscanned: 2, listingTruncated: false },
  { unscanned: 0, listingTruncated: true },
]) {
  let requests = 0;
  let resets = 0;
  const warnings = [];
  const start = clips.indexOf("  async function migrateLegacyPlayClipManifests()");
  const end = clips.indexOf("  function silentMimeType()", start);
  assert(start >= 0 && end > start);
  const context = vm.createContext({
    isAdminUser: () => true,
    _legacyPlayMigrationPromise: null,
    fetch: async (_url, options) => {
      requests += 1;
      assert.equal(options.headers["X-BC-Legacy-Migration-Mode"], "bounded-v1");
      return { ok: true, json: async () => ({
        ok: true, migrated: [{ sig: "test" }], retired: [], skipped: [], failed: [], complete: false, ...partial,
      }) };
    },
    resetReleaseCache: () => { resets += 1; },
    console: { warn: (message) => warnings.push(message) },
  });
  const migrate = vm.runInContext(`${clips.slice(start, end)}\nmigrateLegacyPlayClipManifests`, context);
  assert.equal(await migrate(), 1);
  assert.equal(requests, 1, "an incomplete batch must not trigger additional automatic writes");
  assert.equal(resets, 1);
  assert.equal(warnings.length, 1);
}

console.log("legacy play clip migration: authorization and bounded completion contracts passed");
