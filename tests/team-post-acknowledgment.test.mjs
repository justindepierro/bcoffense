import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestGet as boardRead, onRequestPost as boardWrite } from "../functions/api/team-stream.js";
import { onRequestGet as confirmationRead, onRequestPost as confirmationWrite } from "../functions/api/team-post-acknowledgment.js";
import { onRequestGet as rsvpRead } from "../functions/api/team-event-rsvp.js";

const migrations = new URL("../migrations/", import.meta.url);
const BOARD = "/api/team-stream";
const CONFIRM = "/api/team-post-acknowledgment";
const RSVP = "/api/team-event-rsvp";
const TEAM = "team-a";
const event = { kind: "practice", title: "Saturday walkthrough", date: "2026-12-12", startTime: "10:00", endDate: "",
  endTime: "11:30", timeZone: "America/New_York", location: "North field" };

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const migration of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(migration, migrations), "utf8"));
  }
  sqlite.exec(`INSERT INTO teams(id,name) VALUES ('team-a','A'),('team-b','B');
    INSERT INTO users(id,email,display_name,role,team_id,status) VALUES
      ('coach','coach@example.test','Coach Taylor','coach','team-a','active'),
      ('admin','admin@example.test','Admin Jordan','admin','team-a','active'),
      ('limited','limited@example.test','View-only coach','coach','team-a','active'),
      ('other-coach','other-coach@example.test','Other team coach','coach','team-b','active'),
      ('alice','alice@example.test','Alice','player','team-a','active'),
      ('bob','bob@example.test','Bob','player','team-a','active'),
      ('graduated','graduated@example.test','Former player','player','team-a','graduated'),
      ('other-player','other-player@example.test','Other team player','player','team-b','active');
    INSERT INTO staff_access(user_id,team_id,permissions_json) VALUES
      ('coach','team-a','["feature:publish_team"]'), ('limited','team-a','[]'),
      ('other-coach','team-b','["feature:publish_team"]');`);

  let beforeConfirmation;
  async function waitForConfirmation(sql) {
    if (!beforeConfirmation || !/^INSERT INTO team_stream_post_acknowledgments\b/i.test(sql.trim())) return;
    const hook = beforeConfirmation;
    beforeConfirmation = null;
    await hook();
  }
  const env = {
    AUTH_SESSION_SECRET: "post-read-confirmation-fixture-only",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql, args,
          async first() {
            await waitForConfirmation(sql);
            return sqlite.prepare(sql).get(...args) ?? null;
          },
          all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
          async run() {
            await waitForConfirmation(sql);
            return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
          },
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
  };
  const cookies = new Map();
  const actors = sqlite.prepare("SELECT id,email,role,team_id FROM users").all();
  for (const { id, email, role } of actors) {
    const cookie = await createSessionCookie({ username: email, role, d1: true, d1_user_id: id }, env);
    cookies.set(id, cookie.split(";")[0]);
  }
  const team = (actor) => actors.find(({ id }) => id === actor)?.team_id ?? TEAM;
  const scope = (actor) => ({ expectedActor: actor, expectedTeamId: team(actor), seasonId: null });

  async function request(actor, path, body = null, extraHeaders = {}) {
    const req = new Request(`https://bcoffense.test${path}`, {
      method: body ? "POST" : "GET",
      headers: { Cookie: cookies.get(actor) || "", Accept: "application/json", "Content-Type": "application/json",
        "X-BC-Expected-Actor": actor || "", "X-BC-Expected-Team": team(actor), ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined,
    });
    const context = { env, request: req, data: {} };
    const read = path.startsWith(CONFIRM) ? confirmationRead : path.startsWith(RSVP) ? rsvpRead : boardRead;
    const write = path.startsWith(CONFIRM) ? confirmationWrite : boardWrite;
    context.next = () => (body ? write(context) : read(context));
    const response = await middleware(context);
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  async function publish(props = {}) {
    const response = await request("coach", BOARD, { ...scope("coach"), id: crypto.randomUUID(),
      body: "Bring your wristbands to practice.", playIds: [], mentions: [], ...props });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data.post;
  }
  function edit(post, props = {}) {
    return request("coach", BOARD, { ...scope("coach"), action: "edit", id: post.id, editId: crypto.randomUUID(),
      expectedRevision: post.revision, body: "Bring your wristbands and playbooks.", playIds: [], mentions: [], ...props });
  }
  async function card(actor, post) {
    const response = await request(actor, `${BOARD}?post=${post.id}`);
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data.post;
  }
  function confirmation(actor, post, overrides = {}) {
    return request(actor, CONFIRM, { ...scope(actor), postId: post.id, revision: post.revision, ...overrides });
  }
  function roster(actor, post, headers) {
    return request(actor, `${CONFIRM}?post=${post.id}`, null, headers);
  }
  const alertCount = () => sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count;

  return { sqlite, scope, request, publish, edit, card, confirmation, roster, alertCount,
    beforeConfirmation(callback) { beforeConfirmation = callback; } };
}

test("Bulletin Board read confirmations are idempotent and private to the player and publishing staff", async (t) => {
  const { sqlite, request, publish, card, confirmation, roster, alertCount, beforeConfirmation } = await fixture(t);
  const ordinary = await publish();
  const normalCard = await card("alice", ordinary);
  assert.equal(normalCard.requiresAcknowledgment, undefined);
  assert.equal(normalCard.acknowledged, undefined);
  assert.equal((await confirmation("alice", ordinary)).data.code, "stream_post_changed");

  const alerts = alertCount();
  const requested = await publish({ requiresAcknowledgment: true });
  assert.equal(requested.requiresAcknowledgment, true);
  assert.equal(requested.acknowledged, undefined);
  assert.equal(alertCount(), alerts, "requesting read confirmation does not independently notify the team");
  assert.equal((await card("alice", requested)).acknowledged, false);
  assert.equal((await roster(null, requested)).status, 401);
  assert.equal((await roster("alice", requested)).status, 403);
  assert.equal((await roster("limited", requested)).status, 403);
  assert.equal((await roster("other-coach", requested)).status, 404);
  assert.equal((await roster("coach", requested, { "X-BC-Expected-Team": "team-b" })).data.code, "stream_account_changed");
  assert.equal((await confirmation("other-player", requested)).status, 404);
  assert.equal((await confirmation("admin", requested)).status, 403);
  assert.equal((await confirmation("alice", requested, { expectedActor: "bob" })).data.code, "stream_account_changed");

  const [saved, retry] = await Promise.all([confirmation("alice", requested), confirmation("alice", requested)]);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(retry.status, 200, JSON.stringify(retry.data));
  assert.deepEqual(saved.data, { ok: true, postId: requested.id, seasonId: null, revision: 0, acknowledged: true });
  assert.deepEqual(retry.data, saved.data);
  assert.match(saved.headers.get("Cache-Control"), /\bno-store\b/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_post_acknowledgments").get().count, 1);
  assert.equal(alertCount(), alerts, "a read confirmation does not independently notify the team");
  assert.equal((await card("alice", requested)).acknowledged, true);
  assert.equal((await card("bob", requested)).acknowledged, false);
  const playerFeed = (await request("alice", BOARD)).data.posts.find(({ id }) => id === requested.id);
  assert.equal(playerFeed.acknowledged, true);
  assert.equal(playerFeed.players, undefined);
  const staffCard = await card("coach", requested);
  assert.equal(staffCard.acknowledged, undefined);
  assert.equal(staffCard.players, undefined);

  const staff = await roster("coach", requested);
  assert.match(staff.headers.get("Cache-Control"), /\bno-store\b/);
  assert.deepEqual(staff.data, { ok: true, postId: requested.id, seasonId: null, revision: 0, players: [
    { id: "alice", label: "Alice", acknowledged: true },
    { id: "bob", label: "Bob", acknowledged: false },
  ] });
  assert.deepEqual((await roster("admin", requested)).data, staff.data);

  beforeConfirmation(() => sqlite.exec("UPDATE users SET status = 'disabled' WHERE id = 'bob';"));
  const disabled = await confirmation("bob", requested);
  assert.equal(disabled.status, 403, JSON.stringify(disabled.data));
  assert.equal(disabled.data.code, "stream_acknowledgment_denied");
  assert.equal((await confirmation("bob", requested)).status, 401);
  assert.deepEqual((await roster("coach", requested)).data.players.map(({ id }) => id), ["alice"]);
});

test("Bulletin Board read confirmations apply only to the exact published revision and active season", async (t) => {
  const { sqlite, scope, request, publish, edit, card, confirmation, roster, alertCount, beforeConfirmation } = await fixture(t);
  const requested = await publish({ requiresAcknowledgment: true });
  assert.equal((await confirmation("alice", requested)).status, 200);
  let editResponse;
  beforeConfirmation(async () => { editResponse = await edit(requested); });
  const stale = await confirmation("bob", requested);
  assert.equal(stale.status, 409, JSON.stringify(stale.data));
  assert.equal(stale.data.code, "stream_post_changed");
  assert.equal(editResponse.status, 200, JSON.stringify(editResponse.data));
  const revised = editResponse.data.post;
  assert.equal(revised.id, requested.id);
  assert.equal(revised.revision, requested.revision + 1);
  assert.equal(revised.requiresAcknowledgment, true, "omitting the flag leaves the confirmation request enabled");
  assert.equal((await confirmation("alice", requested)).data.code, "stream_post_changed");
  assert.equal((await card("alice", revised)).acknowledged, false);
  assert.deepEqual((await roster("coach", revised)).data.players.map(({ acknowledged }) => acknowledged), [false, false]);
  assert.equal((await confirmation("alice", revised)).status, 200);
  assert.equal((await card("alice", revised)).acknowledged, true);

  const stopped = (await edit(revised, { body: revised.body, requiresAcknowledgment: false })).data.post;
  assert.equal(stopped.requiresAcknowledgment, undefined);
  assert.equal((await card("alice", stopped)).acknowledged, undefined);
  assert.equal((await confirmation("alice", stopped)).data.code, "stream_post_changed");
  const restored = (await edit(stopped, { body: stopped.body, requiresAcknowledgment: true })).data.post;
  assert.equal(restored.revision, stopped.revision + 1);
  assert.equal((await card("alice", restored)).acknowledged, false);

  const eventPost = await publish({ event, requiresAcknowledgment: true });
  assert.equal((await confirmation("alice", eventPost)).status, 200);
  const beforeMove = alertCount();
  const moved = await request("coach", BOARD, { ...scope("coach"), action: "event-update", id: eventPost.id,
    editId: crypto.randomUUID(), expectedRevision: eventPost.revision, event: { ...event, date: "2026-12-16" } });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.post.requiresAcknowledgment, true);
  assert.equal((await card("alice", eventPost)).acknowledged, false);
  assert.equal((await request("alice", `${RSVP}?post=${eventPost.id}`)).data.eventSequence, 1);
  assert.equal(alertCount(), beforeMove + 1, "the event update still creates its usual alert");

  sqlite.exec("INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','next','Next Season');");
  assert.equal((await confirmation("alice", restored)).data.code, "stream_season_changed");
  assert.equal((await roster("admin", restored)).status, 404);
  assert.equal((await request("alice", `${BOARD}?post=${restored.id}`)).status, 404);
});

test("Bulletin Board can retry a publish or edit saved before read confirmations were introduced", async (t) => {
  const { sqlite, scope, request, publish, edit, alertCount } = await fixture(t);
  const original = await publish();
  const oldEdit = { ...scope("coach"), id: original.id, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0,
    body: "Update the time in your playbooks.", playIds: [], mentions: [], notifyTeam: false };
  const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  // These are the receipt inputs used by the prior release for a plain text post.
  const publishDigest = digest([[original.body, [], [], []], false]);
  const editDigest = digest([0, [oldEdit.body, [], [], []], false]);
  sqlite.prepare(`UPDATE team_stream_posts SET body = ?, revision = 1, edited_at = created_at,
    edit_operation_id = ?, edit_digest = ?, publish_digest = ? WHERE team_id = ? AND id = ?`)
    .run(oldEdit.body, oldEdit.editId, editDigest, publishDigest, TEAM, original.id);

  const revised = { ...original, body: oldEdit.body, revision: 1 };
  const notices = alertCount();
  const requestConfirmation = await edit(revised, { body: revised.body, requiresAcknowledgment: true, notifyTeam: true });
  assert.equal(requestConfirmation.status, 200, JSON.stringify(requestConfirmation.data));
  assert.equal(alertCount(), notices + 1, "a deliberate correction alert works when the flag is the only change");

  const oldPublish = { ...scope("coach"), id: original.id, body: original.body, playIds: [], mentions: [] };
  const publishRetry = await request("coach", BOARD, oldPublish);
  assert.equal(publishRetry.status, 201, JSON.stringify(publishRetry.data));
  assert.deepEqual(publishRetry.data.post, requestConfirmation.data.post);
  const editRetry = await request("coach", BOARD, oldEdit);
  assert.equal(editRetry.status, 200, JSON.stringify(editRetry.data));
  assert.equal(editRetry.data.appliedRevision, 1);
  assert.deepEqual(editRetry.data.post, requestConfirmation.data.post);
  assert.equal((await request("coach", BOARD, { ...oldPublish, requiresAcknowledgment: true })).data.code, "stream_id_conflict");
  assert.equal((await request("coach", BOARD, { ...oldEdit, requiresAcknowledgment: true })).data.code, "stream_id_conflict");
  assert.equal(alertCount(), notices + 1, "prior operation retries do not recreate alerts");
});
