import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { sha256Hex } from "../functions/_lib/workspace-revisions.js";
import { buildSeasonWorkspace, onRequestGet } from "../functions/workspace/seasons.js";
import { onRequestGet as getWorkspace } from "../functions/workspace/revision.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const raw = new DatabaseSync(":memory:");
for (const name of (await readdir(new URL("../migrations/", import.meta.url))).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  raw.exec(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
}
raw.exec("PRAGMA foreign_keys = ON; INSERT INTO teams(id, name) VALUES ('team-a', 'A'), ('team-b', 'B')");
const db = {
  async batch() {
    throw new Error("The read-only archive route must not use a write batch.");
  },
  prepare(sql) {
    return {
      bind(...values) {
        const statement = raw.prepare(sql);
        return {
          first: async () => statement.get(...values) || null,
          all: async () => ({ success: true, results: statement.all(...values) }),
        };
      },
    };
  },
};
const objects = new Map();
const bucket = {
  get: async (key) => objects.has(key) ? { size: Buffer.byteLength(objects.get(key)), text: async () => objects.get(key) } : null,
};
const env = { DB: db, CLIPS: bucket, AUTH_SESSION_SECRET: "season-archive-route-test-secret", AUTH_PRIMARY_TEAM_ID: "team-a" };
const adminCookie = await createSessionCookie({ username: "admin", role: "admin" }, env);
const playerCookie = await createSessionCookie({ username: "player", role: "player" }, env);

async function seedArchive(team, id, body, archivedAt = 100) {
  const text = JSON.stringify(body);
  const revision = await sha256Hex(text);
  const release = await sha256Hex(`release:${team}`);
  const key = `workspace:${team}:${revision}`;
  objects.set(key, text);
  raw.prepare("INSERT OR IGNORE INTO team_workspace_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES (?, ?, ?, ?, ?)")
    .run(team, revision, key, revision, Buffer.byteLength(text));
  raw.prepare("INSERT OR IGNORE INTO team_player_release_revisions(team_id, revision, r2_key, checksum, size_bytes) VALUES (?, ?, ?, ?, ?)")
    .run(team, release, `release:${team}`, release, 1);
  raw.prepare("INSERT OR IGNORE INTO team_workspace_release_commits(team_id, workspace_revision, player_release_revision) VALUES (?, ?, ?)")
    .run(team, revision, release);
  if (team === "team-a" && id === "past") {
    raw.prepare("INSERT INTO team_workspace_current(team_id, workspace_revision, player_release_revision) VALUES (?, ?, ?)")
      .run(team, revision, release);
  }
  raw.prepare("INSERT INTO team_seasons(team_id, season_id, name, archived_at, workspace_revision, player_release_revision) VALUES (?, ?, ?, ?, ?, ?)")
    .run(team, id, id, archivedAt, revision, release);
  return key;
}

function request(path, cookie = adminCookie, requestEnv = env) {
  return onRequestGet({
    request: new Request(`https://bcoffense.example/workspace/seasons${path}`, {
      headers: cookie ? { Cookie: cookie.split(";")[0] } : {},
    }),
    env: requestEnv,
  });
}

const body = { app: "BCOffense", version: 3, playbook: JSON.stringify([{ play: "Sweep" }]) };
const key = await seedArchive("team-a", "past", body);
await seedArchive("team-b", "other-team", { app: "BCOffense", playbook: "[]" });
raw.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'current', 'Current')");
const currentWorkspace = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", {
    headers: { Cookie: adminCookie.split(";")[0] },
  }),
  env,
});
assert.equal(currentWorkspace.status, 200);
const wrongWorkspaceTeam = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", {
    headers: { Cookie: adminCookie.split(";")[0], "X-BC-Expected-Team": "team-b" },
  }),
  env,
});
assert.equal(wrongWorkspaceTeam.status, 409, "a canonical read cannot silently switch teams");
assert.equal((await wrongWorkspaceTeam.json()).code, "BC_TEAM_CONTEXT_CHANGED");
const wrongWorkspaceActor = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", {
    headers: { Cookie: adminCookie.split(";")[0], "X-BC-Expected-Actor": "another-coach" },
  }),
  env,
});
assert.equal(wrongWorkspaceActor.status, 409, "a canonical read cannot silently switch actors");
const etag = currentWorkspace.headers.get("ETag");
assert.equal(JSON.parse(decodeURIComponent(currentWorkspace.headers.get("X-BC-Workspace-Season"))), "current");
assert.equal((await currentWorkspace.json()).seasonId, "current",
  "a canonical workspace response identifies the season read with its head");
const unchangedWorkspace = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", {
    headers: { Cookie: adminCookie.split(";")[0], "If-None-Match": etag },
  }),
  env,
});
assert.equal(unchangedWorkspace.status, 304);
assert.equal(JSON.parse(decodeURIComponent(unchangedWorkspace.headers.get("X-BC-Workspace-Season"))), "current",
  "even an unchanged revision returns its season, preventing revision ABA confusion");

assert.equal((await request("", "")).status, 401, "archive reads require authentication");
assert.equal((await request("", playerCookie)).status, 403, "players cannot read staff workspace archives");
const mismatchedTeam = await onRequestGet({
  request: new Request("https://bcoffense.example/workspace/seasons", {
    headers: { Cookie: adminCookie.split(";")[0], "X-BC-Expected-Team": "team-b" },
  }),
  env,
});
assert.equal(mismatchedTeam.status, 409, "an archive request cannot follow a changed team session");
const mismatchedActor = await onRequestGet({
  request: new Request("https://bcoffense.example/workspace/seasons?seasonId=past", {
    headers: { Cookie: adminCookie.split(";")[0], "X-BC-Expected-Actor": "another-coach" },
  }),
  env,
});
assert.equal(mismatchedActor.status, 409, "an archive request cannot follow a changed actor");
const list = await request("");
assert.equal(list.status, 200);
assert.match(list.headers.get("cache-control"), /no-store/i);
assert.deepEqual((await list.json()).seasons.map((row) => row.id), ["past"], "listing excludes active and other-team seasons");
const archive = await request("?seasonId=past");
assert.equal(archive.status, 200);
assert.deepEqual((await archive.json()).workspace, body, "a valid archived workspace is returned unchanged");
assert.equal((await request("?seasonId=other-team")).status, 404, "a team cannot retrieve another team's archive");
const otherTeamEnv = { ...env, AUTH_PRIMARY_TEAM_ID: "team-b" };
assert.equal((await request("?seasonId=past", adminCookie, otherTeamEnv)).status, 404, "the reverse team lookup is also isolated");
assert.equal((await request("?seasonId=other-team", adminCookie, otherTeamEnv)).status, 200, "a coach can read their own team's archive");
assert.equal((await request("?seasonId=current")).status, 404, "active seasons are not exposed as archives");
assert.equal((await request("?seasonId=")).status, 400, "empty archive IDs are rejected");
assert.equal((await request("?seasonId=past&seasonId=past")).status, 400, "duplicate archive IDs are rejected");
assert.equal((await request("?offset=")).status, 400, "empty offsets are rejected");

const original = objects.get(key);
const tampered = original.replace("Sweep", "Shove");
objects.set(key, tampered);
assert.equal((await request("?seasonId=past")).status, 502, "modified archive bytes fail checksum verification");
const originalRevision = await sha256Hex(original);
raw.prepare("UPDATE team_workspace_revisions SET checksum = ? WHERE team_id = 'team-a' AND revision = ?")
  .run(await sha256Hex(tampered), originalRevision);
assert.equal((await request("?seasonId=past")).status, 502,
  "even matching altered metadata cannot substitute different bytes under the archived revision");
const substitutedCurrent = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", {
    headers: { Cookie: adminCookie.split(";")[0] },
  }),
  env,
});
assert.equal(substitutedCurrent.status, 502,
  "even matching altered metadata cannot substitute different bytes under the current revision");
raw.prepare("UPDATE team_workspace_revisions SET checksum = ? WHERE team_id = 'team-a' AND revision = ?")
  .run(originalRevision, originalRevision);
raw.prepare("UPDATE team_workspace_revisions SET size_bytes = ? WHERE team_id = 'team-a' AND revision = ?")
  .run(Buffer.byteLength(original) + 1, originalRevision);
const wrongCurrentSize = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", {
    headers: { Cookie: adminCookie.split(";")[0] },
  }),
  env,
});
assert.equal(wrongCurrentSize.status, 502, "the current workspace must match its recorded size");
raw.prepare("UPDATE team_workspace_revisions SET size_bytes = ? WHERE team_id = 'team-a' AND revision = ?")
  .run(Buffer.byteLength(original), originalRevision);
objects.delete(key);
assert.equal((await request("?seasonId=past")).status, 502, "missing archive bytes surface a recovery error");
objects.set(key, original);
await seedArchive("team-a", "invalid", { app: "BCOffense", unexpectedPrivateField: "not allowed" });
assert.equal((await request("?seasonId=invalid")).status, 502, "archives with unclassified fields are rejected");
for (let index = 0; index < 51; index += 1) {
  await seedArchive("team-a", `archive-${index}`, body, 200 + index);
}
const firstPage = await (await request("")).json();
assert.equal(firstPage.seasons.length, 50, "archive list limits its page size");
assert.equal(firstPage.nextOffset, 50, "archive list identifies the next page");
const secondPage = await (await request("?offset=50")).json();
assert.equal(secondPage.seasons.length, 3, "the next page contains the remaining team archives");
assert.equal(secondPage.nextOffset, null, "the last page has no continuation");
assert.equal(new Set([...firstPage.seasons, ...secondPage.seasons].map((row) => row.id)).size, 53, "pagination does not repeat or omit archives");

const legacyKey = await seedArchive("team-a", "legacy", { ...body, theme: "dark" });
const legacyRevision = legacyKey.split(":").at(-1);
raw.prepare(`INSERT INTO team_season_workspace_writes
  (team_id, write_id, expected_season_id, previous_workspace_revision, previous_release_revision,
   next_workspace_revision, next_release_revision, written_at)
  SELECT team_id, 'fixture-legacy', 'current', workspace_revision, player_release_revision, ?,
    player_release_revision, 1 FROM team_workspace_current WHERE team_id = 'team-a'`).run(legacyRevision);
let writes = 0;
const readOnlyResponse = await getWorkspace({
  request: new Request("https://bcoffense.example/workspace/revision", { headers: {
    Cookie: adminCookie.split(";")[0], "X-BC-Workspace-Read-Only": "1",
  } }),
  env: { ...env, DB: { ...db, async batch() { writes++; throw new Error("Unexpected repair"); } },
    CLIPS: { ...bucket, async head() { writes++; return null; }, async put() { writes++; } } },
});
assert.equal(readOnlyResponse.status, 200);
assert.equal((await readOnlyResponse.json()).needsCanonicalRepair, true,
  "read-only consumers see that the workspace needs repair");
assert.equal(writes, 0, "a read-only request never starts canonical repair");
assert.equal(raw.prepare("SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?").get("team-a").workspace_revision,
  legacyRevision, "a read-only request leaves the head unchanged");

const workspace = {
  app: "BCOffense",
  version: 3,
  exportDate: "2026-01-01T00:00:00.000Z",
  teamName: JSON.stringify("Test Team"),
  playerPortalBranding: JSON.stringify({ accent: "#123456", logoUrl: "/logo.png", welcomeMessage: "Old season" }),
  teamRoster: JSON.stringify([
    { id: "p1", name: "Player One", accountUsername: "one", tags: ["varsity"] },
    { id: "p2", name: "Player Two", accountUsername: "two" },
  ]),
  playbook: JSON.stringify([{ id: "old-play" }]),
  savedScripts: JSON.stringify([{ name: "Old practice" }]),
  teamPersonnelPackages: JSON.stringify([{ personnel: "11", assignments: { Q: "p2" } }]),
  signals: JSON.stringify([{ id: "old-signal" }]),
};
const before = structuredClone(workspace);
const next = buildSeasonWorkspace(workspace, ["p1"], "2026-11-27T00:00:00.000Z");
assert.deepEqual(JSON.parse(next.teamRoster), [{ id: "p1", name: "Player One", accountUsername: "one", tags: ["varsity"] }]);
assert.deepEqual(JSON.parse(next.playbook), [], "the new playbook starts empty");
assert.deepEqual(JSON.parse(next.playerPortalBranding), { accent: "#123456", logoUrl: "/logo.png" });
assert.equal(JSON.parse(next.teamName), "Test Team");
assert.deepEqual(Object.keys(next).sort(), ["app", "exportDate", "playbook", "playerPortalBranding", "teamName", "teamRoster", "version"].sort(),
  "old work, templates, and roster assignments do not carry into the new workspace");
assert.deepEqual(workspace, before, "preparing a new workspace does not modify the existing season");
assert.deepEqual(JSON.parse(buildSeasonWorkspace(workspace, [], next.exportDate).teamRoster), [], "selecting no players is supported");
assert.throws(() => buildSeasonWorkspace(workspace, ["p1", "p1"], next.exportDate), /selection is invalid/);
assert.throws(() => buildSeasonWorkspace(workspace, ["missing"], next.exportDate), /no longer on the current roster/);
assert.throws(() => buildSeasonWorkspace({ ...workspace, teamRoster: JSON.stringify([{ id: "p1" }, { id: "p1" }]) }, ["p1"], next.exportDate), /duplicate player IDs/);
assert.throws(() => buildSeasonWorkspace({ ...workspace, teamRoster: "not-json" }, [], next.exportDate), /roster is invalid/);
assert.throws(() => buildSeasonWorkspace({ ...workspace, unexpectedPrivateField: true }, [], next.exportDate), /unclassified field/);
assert.throws(() => buildSeasonWorkspace(workspace, [], "not a date"), /valid export date/);

raw.close();
console.log("season archive route and workspace planning: authorization, integrity, roster selection, and empty-season contracts verified");
