import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  normalizeTeamStreamTags, readTeamStreamTagDirectory, searchTeamStreamTags, validateTeamStreamTags,
} from "../functions/_lib/team-stream-tags.js";
import { commitWorkspaceAndPlayerRelease } from "../functions/_lib/workspace-revisions.js";

const migrations = new URL("../migrations/", import.meta.url);
const roster = [
  { id: "roster-qb", name: "Jo Brooks", number: "5", position: "Q", accountUsername: "Jo@school.test", tags: ["#captains"] },
  { id: "roster-wr", name: "Alex Williams", position: "X", accountUsername: "alex@school.test", tags: ["CAPTAINS", "#two-minute"] },
  { id: "roster-rb", name: "Drew Jones", position: "F", accountUsername: "drew@school.test", tags: ["ÉQUIPE"] },
  { id: "roster-ol", name: "Sam Davis", position: "RG", secondaryPosition: "TE", positionGroup: "linemen", accountUsername: "sam@school.test" },
  { id: "roster-inactive-account", name: "Inactive account", position: "X", accountUsername: "disabled@school.test" },
  { id: "roster-inactive-row", name: "Inactive roster row", position: "X", accountUsername: "reserve@school.test", active: false },
  { id: "roster-unlinked", name: "Unlinked", accountUsername: "unlinked" },
  { id: "roster-wrong-team", name: "Wrong team", accountUsername: "visitor@school.test" },
  { id: "roster-duplicate-1", name: "First duplicate", accountUsername: "duplicate@school.test" },
  { id: "roster-duplicate-2", name: "Second duplicate", accountUsername: "DUPLICATE@school.test" },
  { id: "roster-duplicate-account", name: "Duplicate account", accountUsername: "alias@school.test" },
];

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of (await readdir(migrations)).filter((item) => item.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(name, migrations), "utf8"));
  }
  sqlite.exec(`INSERT INTO teams(id, name) VALUES ('team-a', 'A'), ('team-b', 'B');
    INSERT INTO users(id, email, display_name, role, team_id, status) VALUES
      ('player-qb', 'jo@school.test', 'Portal nickname', 'player', 'team-a', 'active'),
      ('player-wr', 'alex@school.test', 'Alex', 'player', 'team-a', 'active'),
      ('player-rb', 'drew@school.test', 'Drew', 'player', 'team-a', 'active'),
      ('player-ol', 'sam@school.test', 'Sam', 'player', 'team-a', 'active'),
      ('disabled', 'disabled@school.test', 'Disabled', 'player', 'team-a', 'disabled'),
      ('reserve', 'reserve@school.test', 'Reserve', 'player', 'team-a', 'active'),
      ('unlinked', 'unlinked@school.test', 'Unlinked', 'player', 'team-a', 'active'),
      ('visitor', 'visitor@school.test', 'Wrong team', 'player', 'team-b', 'active'),
      ('duplicate', 'duplicate@school.test', 'Duplicate', 'player', 'team-a', 'active'),
      ('alias-one', 'alias@school.test', 'Alias one', 'player', 'team-a', 'active'),
      ('alias-two', 'Alias@school.test', 'Alias two', 'player', 'team-a', 'disabled');`);
  const objects = new Map();
  const env = {
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql, args,
          async first() { return sqlite.prepare(sql).get(...args) ?? null; },
          async all() { return { results: sqlite.prepare(sql).all(...args) }; },
        }) };
      },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          const results = statements.map(({ sql, args }) => ({ success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }));
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    },
    CLIPS: {
      async get(key) { return objects.get(key) || null; },
      async head(key) { return objects.get(key) || null; },
      async put(key, payload, options) {
        const bytes = new Uint8Array(payload);
        const object = { size: bytes.length, customMetadata: options.customMetadata, text: async () => new TextDecoder().decode(bytes) };
        objects.set(key, object);
        return object;
      },
    },
  };
  const scope = { seasonId: null };
  const directory = () => readTeamStreamTagDirectory(env, "team-a", scope);
  let workspaceRevision = "";
  async function publish(teamRoster, revision) {
    const result = await commitWorkspaceAndPlayerRelease(env, env.CLIPS, {
      teamId: "team-a", expectedWorkspaceRevision: workspaceRevision,
      workspacePayload: JSON.stringify({ teamRoster: JSON.stringify(teamRoster), revision }),
      playerReleasePayload: JSON.stringify({ media: { diagramMediaIds: [] } }),
    });
    workspaceRevision = result.workspace.revision;
  }
  return { env, scope, sqlite, directory, publish };
}

test("Bulletin Board tags use explicit active same-team roster accounts and existing group names", async (t) => {
  const { directory, publish } = await fixture(t);
  assert.deepEqual(searchTeamStreamTags(await directory()), [], "a team without a saved roster has no tags");
  await publish(roster, 1);
  const canonical = await directory();
  const tags = searchTeamStreamTags(canonical);
  assert.deepEqual(tags.filter(({ kind }) => kind === "player").map(({ label }) => label),
    ["Alex Williams", "Drew Jones", "Jo Brooks", "Sam Davis"]);
  assert.doesNotMatch(JSON.stringify(tags), /school\.test|roster-qb|Portal nickname|accountEmail/u);
  const groups = tags.filter(({ kind }) => kind === "group");
  assert.deepEqual(Object.fromEntries(groups.map(({ id, memberLabels }) => [id, memberLabels])), {
    captains: ["Alex Williams", "Jo Brooks"],
    équipe: ["Drew Jones"],
    line: ["Sam Davis"],
    qbs: ["Jo Brooks"],
    receivers: ["Alex Williams", "Sam Davis"],
    runningbacks: ["Drew Jones"],
    skill: ["Alex Williams", "Drew Jones", "Jo Brooks"],
    "two-minute": ["Alex Williams"],
  });
  assert.equal(searchTeamStreamTags(canonical, "group", "running")[0].id, "runningbacks");
  assert.deepEqual(searchTeamStreamTags(canonical, null, "ignored", [{ kind: "player", id: "player-qb" }]), [
    { kind: "player", id: "player-qb", label: "Jo Brooks", number: "5", position: "Q" },
  ]);
});

test("Bulletin Board validates explicit tag text, deduplicates groups, and catches a changed preview", async (t) => {
  const { env, scope, sqlite, directory, publish } = await fixture(t);
  await publish(roster, 1);
  const before = await directory();
  const body = "🏈 @Alex Williams join #captains and #skill";
  const selections = [["player", "player-wr", "@Alex Williams"], ["group", "captains", "#captains"], ["group", "skill", "#skill"]]
    .map(([kind, id, token]) => ({ kind, id, start: body.indexOf(token), end: body.indexOf(token) + token.length }));
  const input = normalizeTeamStreamTags({ tags: selections, tagsRevision: before.tagsRevision }, body);
  const send = (normalized, text = body) => validateTeamStreamTags(env, "team-a", scope, { ...normalized, body: text });
  const resolved = await send(input);
  assert.deepEqual(resolved.recipients.sort((a, b) => a.id.localeCompare(b.id)), [
    { id: "player-qb", accountEmail: "jo@school.test" },
    { id: "player-rb", accountEmail: "drew@school.test" },
    { id: "player-wr", accountEmail: "alex@school.test" },
  ]);
  assert.equal(resolved.workspaceRevision, before.workspaceRevision);
  await assert.rejects(send(input, body.replace("Williams", "Nickname")), { code: "stream_invalid_tag" });
  await assert.rejects(send({ ...input, tags: [{ ...input.tags[0], id: "visitor" }] }), { code: "stream_invalid_tag" });
  assert.throws(() => normalizeTeamStreamTags(input, body, [{ start: 3, end: 9 }]), { code: "stream_invalid_tag" });
  assert.throws(() => normalizeTeamStreamTags({ tags: selections }, body), { code: "stream_tags_changed" });

  await publish(roster, 2);
  const stable = await directory();
  assert.equal(stable.tagsRevision, before.tagsRevision, "unrelated workspace saves preserve the tag preview");
  assert.notEqual(stable.workspaceRevision, before.workspaceRevision);
  assert.equal((await send(input)).workspaceRevision, stable.workspaceRevision, "the current workspace is the write fence");

  await publish(roster.map((player) => player.id === "roster-qb" ? { ...player, name: "Jo B.", tags: [] } : player), 3);
  await assert.rejects(send(input), { code: "stream_tags_changed" });
  const changed = await directory();
  assert.equal(searchTeamStreamTags(changed, null, "", [{ kind: "player", id: "player-qb" }])[0].label, "Jo B.");
  assert.deepEqual(searchTeamStreamTags(changed, "group", "captains")[0].memberLabels, ["Alex Williams"]);

  sqlite.exec("UPDATE users SET status = 'disabled' WHERE id = 'player-rb'");
  await assert.rejects(send({ ...input, tagsRevision: changed.tagsRevision }), { code: "stream_tags_changed" });
  assert.equal(searchTeamStreamTags(await directory(), "group", "runningbacks").length, 0);
});
