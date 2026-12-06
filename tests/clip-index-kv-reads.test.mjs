/**
 * Clip index KV-read contract.
 *
 * The startup index must use KV list metadata for current manifests. A page
 * with many clips must not turn one index request into one KV get per clip.
 */

import { listTeamClipSigs } from "../functions/_lib/team-workspace.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestGet } from "../functions/clips/sigs.js";
import { DatabaseSync } from "node:sqlite";

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  ✅ ${label}`);
  } else {
    failed += 1;
    console.error(`  ❌ ${label}`);
  }
}

console.log("\n▸ Clip index KV-read contract");

const teamId = "team-a";
const prefix = `team:${encodeURIComponent(teamId)}:clips:`;
const calls = { list: 0, get: 0 };
let onList = null;
const store = {
  async list({ prefix: requestedPrefix }) {
    calls.list += 1;
    if (onList) onList();
    if (requestedPrefix !== prefix) return { keys: [], list_complete: true };
    return {
      keys: [
        { name: `${prefix}${encodeURIComponent("play-1")}`, metadata: { kind: "clip-manifest", teamId } },
        { name: `${prefix}${encodeURIComponent("play-deleted")}`, metadata: { kind: "clip-manifest", deleted: "true", teamId } },
        // Older current records may not have metadata; retain them rather
        // than hiding a playable clip during the metadata rollout.
        { name: `${prefix}${encodeURIComponent("play-legacy-metadata")}` },
      ],
      list_complete: true,
    };
  },
  async get() {
    calls.get += 1;
    throw new Error("Current clip index must not read each listed manifest");
  },
};

let seasonState = { has_seasons: 0, clip_state: "open" };
let seasonReads = 0;
const env = {
  AUTH_SESSION_SECRET: "clip-index-test-secret", AUTH_PRIMARY_TEAM_ID: teamId, SYNC_KV: store,
  DB: {
    prepare: (sql) => ({ bind: (...args) => ({ all: async () => ({ results: [] }), first: async () => {
      if (sql.includes("AS catalog_epoch")) {
        return {
          season_id: seasonState?.has_seasons ? "season-a" : null,
          workspace_revision: null,
          catalog_epoch: null,
        };
      }
      if (!sql.includes("team_clip_legacy_write_controls")) return null;
      if (args[0] !== teamId || args[1] !== teamId) throw new Error("Wrong team in season check");
      seasonReads++;
      return seasonState;
    } }) }),
    batch: async () => [],
  },
};
const sigs = await listTeamClipSigs(store, { ...env, AUTH_PRIMARY_TEAM_ID: "other-team" }, teamId);
assert(JSON.stringify(sigs.sort()) === JSON.stringify(["play-1", "play-legacy-metadata"]), "returns live current manifests and excludes tombstones");
assert(calls.list === 1, "uses one KV list for the current team prefix");
assert(calls.get === 0, "does not perform per-manifest KV reads for current entries");
const coach = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
const otherCoach = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
const player = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];
async function request(cookie, headers = {}, bindings = env, query = "") {
  return onRequestGet({
    env: bindings,
    request: new Request(`https://bcoffense.test/clips/sigs${query}`, {
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers },
    }),
  });
}
const scoped = { "X-BC-Expected-Team": teamId, "X-BC-Expected-Actor": "coach" };
const priorLists = calls.list;
assert((await request("", scoped)).status === 401, "scoped index requires authentication");
assert((await request(coach, { ...scoped, "X-BC-Expected-Team": "team-b" })).status === 409, "rejects a switched team before KV access");
assert((await request(otherCoach, scoped)).status === 409, "rejects a switched staff account before KV access");
assert((await request(coach, { "X-BC-Expected-Team": teamId })).status === 409, "rejects a partial context");
const playerScoped = await request(player, { ...scoped, "X-BC-Expected-Actor": "player" });
assert(playerScoped.status === 409, `scoped reconciliation requires staff access (status ${playerScoped.status})`);
assert(calls.list === priorLists, "rejected requests do not inspect clip indexes");
seasonState = { has_seasons: 1, clip_state: "open" };
assert((await request(coach, scoped)).status === 409 && calls.list === priorLists, "active season pauses repair before KV access");
seasonState = { has_seasons: 0, clip_state: "draining" };
assert((await request(coach, scoped)).status === 409 && calls.list === priorLists, "draining pauses repair before KV access");
seasonState = { has_seasons: 0, clip_state: "frozen" };
assert((await request(coach, scoped)).status === 409 && calls.list === priorLists, "frozen cutover pauses repair before KV access");
seasonState = { has_seasons: 0, clip_state: null };
assert((await request(coach, scoped)).status === 503 && calls.list === priorLists, "missing cutover state fails closed");
seasonState = {};
assert((await request(coach, scoped)).status === 503 && calls.list === priorLists, "malformed season state fails closed");
assert((await request(coach, scoped, { ...env, DB: null })).status === 503 && calls.list === priorLists, "missing database fails closed");
seasonState = { has_seasons: 0, clip_state: "open" };
onList = () => { seasonState = { has_seasons: 1, clip_state: "open" }; };
assert((await request(coach, scoped)).status === 409, "a season starting during listing does not return an index");
seasonState = { has_seasons: 0, clip_state: "open" };
onList = () => { seasonState = { has_seasons: 0, clip_state: "draining" }; };
assert((await request(coach, scoped)).status === 409, "cutover beginning during listing does not return an index");
seasonState = { has_seasons: 0, clip_state: "open" };
onList = () => { seasonState = null; };
assert((await request(coach, scoped)).status === 503, "an unavailable season recheck does not return an index");
onList = null;
seasonState = { has_seasons: 0, clip_state: "open" };
const priorSeasonReads = seasonReads;
const verified = await request(coach, scoped);
const verifiedBody = await verified.json();
assert(verified.status === 200 && verifiedBody.context?.teamId === teamId && verifiedBody.context?.actorId === "coach"
  && verifiedBody.context?.season === "legacy" && seasonReads === priorSeasonReads + 2
  && verifiedBody.sigs.includes("play-1"), "scoped response acknowledges the authenticated team, actor and checked legacy state");
const legacy = await request(coach);
const legacyBody = await legacy.json();
assert(legacy.status === 200 && !("context" in legacyBody) && legacyBody.sigs.includes("play-1"), "ordinary index clients retain their original response shape");
const noDatabase = await request(coach, {}, { ...env, DB: null });
assert(noDatabase.status === 503, "ordinary staff index fails closed rather than exposing legacy clips without season authority");
const noStore = { ...env, SYNC_KV: null };
const readinessHeaders = { "X-BC-Readiness-Team": encodeURIComponent(teamId) };
const readiness = await request(coach, readinessHeaders, env, "?readiness=1");
assert(readiness.status === 200 && (await readiness.json()).teamId === teamId, "readiness index identifies its authenticated team");
assert((await request(coach, { "X-BC-Readiness-Team": "other" }, env, "?readiness=1")).status === 409, "readiness rejects a switched team");
assert((await request(player, readinessHeaders, env, "?readiness=1")).status !== 200, "readiness requires staff access");
assert((await request(coach, readinessHeaders, noStore, "?readiness=1")).status === 503, "readiness fails closed when storage is unavailable");
assert((await request(coach, scoped, noStore)).status === 503, "scoped index fails closed when storage is unavailable");
const oldEmpty = await request(coach, {}, noStore);
assert(oldEmpty.status === 200 && (await oldEmpty.json()).sigs.length === 0, "ordinary index retains its existing unavailable-store behavior");

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(`
  CREATE TABLE team_seasons (team_id TEXT, season_id TEXT, archived_at INTEGER);
  CREATE TABLE team_clip_legacy_write_controls (team_id TEXT, state TEXT);
  CREATE TABLE team_workspace_current (team_id TEXT, workspace_revision TEXT);
  CREATE TABLE team_clip_catalogs (team_id TEXT, epoch TEXT, status TEXT);
  INSERT INTO team_clip_legacy_write_controls VALUES ('team-a', 'open'), ('other-team', 'frozen');
  INSERT INTO team_seasons VALUES ('other-team', 'other-season', NULL);
`);
const sqlEnv = { ...env, DB: {
  prepare: (sql) => ({ bind: (...args) => ({ first: async () => sqlite.prepare(sql).get(...args) }) }),
} };
assert((await request(coach, scoped, sqlEnv)).status === 200, "real SQL ignores another team's seasons");
sqlite.exec("INSERT INTO team_seasons VALUES ('team-a', 'archived', 1)");
assert((await request(coach, scoped, sqlEnv)).status === 409, "real SQL refuses even an archived-only team season");
sqlite.exec("DELETE FROM team_seasons WHERE team_id = 'team-a'; INSERT INTO team_seasons VALUES ('team-a', 'active', NULL)");
assert((await request(coach, scoped, sqlEnv)).status === 409, "real SQL detects the team's active season");
sqlite.close();

if (failed) process.exitCode = 1;
else console.log(`\n${passed} assertions passed.`);
