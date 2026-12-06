import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { countUnread, getNotification, getNotifications, markRead, parseNotificationCursor } from "../functions/_lib/d1-notifications.js";
import { hasActivePushSubscription, markSubscriptionFailed, readPushSubscription, savePushSubscription } from "../functions/_lib/d1-push.js";

const schema = await readFile(new URL("../migrations/0001_initial_schema.sql", import.meta.url), "utf8");

function makeD1(t) {
  const database = new DatabaseSync(":memory:");
  t.after(() => database.close());
  database.exec(schema);
  database.exec(`
    INSERT INTO users (id, email, display_name, role) VALUES
    ('player-a', 'a@example.test', 'Player A', 'player'),
    ('player-b', 'b@example.test', 'Player B', 'player')
  `);
  const db = {
    prepare(sql) {
      const statement = database.prepare(sql);
      return { bind: (...args) => ({
        all: async () => ({ results: statement.all(...args) }),
        first: async () => statement.get(...args) ?? null,
        run: async () => statement.run(...args),
      }) };
    },
  };
  return { db, database };
}

test("prioritized Updates filter before pagination and keep a stable cursor through tied timestamps", async (t) => {
  const { db, database } = makeD1(t);
  const now = Math.floor(Date.now() / 1000);
  const insert = database.prepare(`
    INSERT INTO notifications (id, user_id, type, title, deep_link, created_at, read_at, expires_at)
    VALUES (?, ?, ?, 'An update', ?, ?, ?, ?)
  `);
  for (let index = 0; index < 45; index++) {
    insert.run(`history-${index}`, "player-a", "team_update", "dashboard", now + index, now, null);
  }
  insert.run("reply-2", "player-a", "coach_reply", "play:play-a?post=reply-2", now - 10, null, null);
  insert.run("reply-1", "player-a", "coach_reply", "play:play-a?post=reply-1", now - 10, null, null);
  insert.run("practice-old", "player-a", "script_published", "script:old", now - 20, null, null);
  insert.run("announcement", "player-a", "team_announcement", "announcement:coach-note", now - 30, null, null);
  insert.run("completed-question", "player-a", "official_answer", "play:play-a?post=older", now, now, null);
  insert.run("expired", "player-a", "coach_reply", "play:play-a", now, null, now - 1);
  insert.run("wrong-player", "player-b", "coach_reply", "play:play-a", now, null, null);

  const first = await getNotifications(db, "player-a", { limit: 2 });
  assert.deepEqual(first.notifications.map((row) => row.id), ["reply-2", "reply-1"]);
  const next = await getNotifications(db, "player-a", { limit: 2, cursor: parseNotificationCursor(first.nextCursor) });
  assert.deepEqual(next.notifications.map((row) => row.id), ["practice-old", "announcement"]);
  assert.deepEqual((await getNotifications(db, "player-a", { filter: "questions" })).notifications.map((row) => row.id),
    ["reply-2", "reply-1", "completed-question"]);
  assert.deepEqual((await getNotifications(db, "player-a", { filter: "announcements" })).notifications.map((row) => row.id),
    ["announcement"]);

  assert.equal(await countUnread(db, "player-a"), 4);
  assert.equal(await getNotification(db, "reply-1", "player-b"), null);
  assert.equal(await markRead(db, "reply-1", "player-b"), false);
  assert.equal(await markRead(db, "expired", "player-a"), false);
  assert.equal(await markRead(db, "reply-1", "player-a"), true);
  assert.equal(await markRead(db, "reply-1", "player-a"), true);
  assert.equal(await countUnread(db, "player-a"), 3);
});

test("device verification requires the current player, matching keys, and an active subscription", async (t) => {
  const { db } = makeD1(t);
  const subscription = { endpoint: "https://push.example.test/subscription", keys: { p256dh: "testPublicKey", auth: "testSecret" } };
  assert.equal(await hasActivePushSubscription(db, "player-a", subscription), false);
  await savePushSubscription(db, "player-a", subscription, "Test");
  assert.equal(await hasActivePushSubscription(db, "player-a", subscription), true);
  assert.equal(await hasActivePushSubscription(db, "player-b", subscription), false);
  assert.equal(await hasActivePushSubscription(db, "player-a", { ...subscription, keys: { ...subscription.keys, auth: "different" } }), false);
  await markSubscriptionFailed(db, subscription.endpoint);
  assert.equal(await hasActivePushSubscription(db, "player-a", subscription), false);

  const request = (body) => new Request("https://example.test/api/push/status", { method: "POST", body: JSON.stringify(body) });
  assert.deepEqual(await readPushSubscription(request(subscription)), subscription);
  await assert.rejects(readPushSubscription(request({ ...subscription, endpoint: "http://example.test/push" })), { status: 422 });
});
