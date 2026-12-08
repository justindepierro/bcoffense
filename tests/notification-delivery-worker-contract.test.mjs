import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (path) => readFile(new URL(path, `file://${root}/`), "utf8");
const [workerSource, config] = await Promise.all([
  source("workers/notification-delivery-worker.js"),
  source("wrangler.notifications.toml"),
]);

assert.match(
  workerSource,
  /import \{[\s\S]*?claimNotificationOutboxDelivery,[\s\S]*?findDueNotificationOutboxIds,[\s\S]*?\} from "\.\.\/functions\/_lib\/notification-outbox\.js"/,
  "the queue worker delegates durable state transitions to the shared outbox helper",
);
assert.match(workerSource, /keys\.length !== 2 \|\| keys\[0\] !== "id" \|\| keys\[1\] !== "v"/, "queue messages accept only opaque version/id envelopes");
assert.match(workerSource, /message\.ack\(\);[\s\S]*?return;/, "invalid queue messages are explicitly acknowledged");
assert.match(workerSource, /TERMINAL_CLAIM_STATES\.has\(claim\?\.state\)[\s\S]*?message\.ack\(\)/, "duplicate or terminal delivery claims are explicitly acknowledged");
assert.match(workerSource, /outcome\?\.hasRetryableFailure/, "only retryable push outcomes re-enter the durable retry path");
assert.match(workerSource, /outcome\?\.retryAfterSeconds[\s\S]*?"push"[\s\S]*?retryAfterSeconds/, "a provider Retry-After floor is forwarded into the durable retry delay");
assert.match(workerSource, /Number\(outcome\.configuration \|\| 0\) > 0[\s\S]*?"push-configuration"/, "missing VAPID configuration follows the durable retry path before completion");
assert.match(workerSource, /CONFIGURATION_RETRY_SECONDS,[\s\S]*?"configuration"/, "configuration recovery holds preserve the durable retry budget");
assert.match(workerSource, /message\.retry\(\{ delaySeconds \}\)/, "retries are controlled per message rather than by throwing a whole batch");
assert.match(workerSource, /\{ \.\.\.detail, leaseToken \}/, "retry state changes are fenced by the claim lease token");
assert.match(workerSource, /leaseToken: delivery\.leaseToken/, "completion is fenced by the claim lease token");
assert.match(workerSource, /const sweepNow = nowSeconds\(\)/, "the scheduled sweep captures one timestamp so marker reconcile and the due scan agree");
assert.match(workerSource, /findDueNotificationOutboxIds\(env\.DB, sweepNow, SWEEP_LIMIT\)/, "the scheduled worker repairs rows still due in D1 using the captured sweep timestamp");
assert.match(workerSource, /import \{ enqueueNotificationOutboxDeliveries \} from "\.\.\/functions\/_lib\/notification-outbox-queue\.js"/, "the repair sweep reuses the bounded opaque Queue producer bridge");
assert.match(workerSource, /await enqueueNotificationOutboxDeliveries\(null, env, ids\)/, "the repair sweep publishes and marks due rows in bounded Queue/D1 batches rather than serially");
assert.match(workerSource, /terminal: Number\(outcome\?\.terminal \|\| 0\) \|\| 0/, "terminal push outcomes are passed to the final outbox transition");
assert.doesNotMatch(workerSource, /(?:^|\n)\s*async\s+fetch\s*\(/m, "the delivery Worker exposes no HTTP handler");
assert.doesNotMatch(workerSource, /VAPID_(?:PRIVATE|PUBLIC)_KEY\s*[:=]\s*["'`]/, "the worker never hard-codes VAPID secrets");

assert.match(config, /^name = "bcoffense-notification-delivery"$/m, "the consumer has a dedicated Worker name");
assert.match(config, /^workers_dev = false$/m, "the queue consumer does not create a public workers.dev endpoint");
assert.match(config, /^crons = \[ "\* \* \* \* \*", "\*\/5 \* \* \* \*" \]$/m, "publishing and notification repair get separate cron invocations");
assert.match(config, /binding = "NOTIFICATION_QUEUE"[\s\S]*?queue = "bcoffense-notifications"/, "the consumer can re-enqueue to the canonical notification queue");
assert.match(config, /\[\[queues\.consumers\]\][\s\S]*?queue = "bcoffense-notifications"[\s\S]*?max_batch_size = 6[\s\S]*?max_retries = 8[\s\S]*?dead_letter_queue = "bcoffense-notifications-dlq"/, "the queue consumer has bounded batches, retries, and a DLQ");
assert.match(config, /\[observability\][\s\S]*?enabled = true/, "production observability is enabled for delivery failures");
assert.match(config, /\[\[d1_databases\]\][\s\S]*?binding = "DB"/, "the worker uses the authoritative D1 binding");
assert.match(config, /\[\[r2_buckets\]\]\s*binding = "CLIPS"\s*bucket_name = "bcoffense-clips"/, "scheduled posts recheck the canonical released assets");

const {
  createNotificationOutboxDeliveries,
  getNotificationOutboxDeliveryState,
} = await import("../functions/_lib/notification-outbox.js");
const { normalizeTeamStreamPost, readTeamStreamScope } = await import("../functions/_lib/team-stream.js");
const { getNotifications } = await import("../functions/_lib/d1-notifications.js");
const { scheduleTeamStreamPost } = await import("../functions/_lib/team-stream-schedule.js");
const {
  default: worker,
  parseNotificationOutboxMessage,
  retryDelaySeconds,
  retryDelayWithFloorSeconds,
  sweepNotificationOutbox,
} = await import("../workers/notification-delivery-worker.js");
const validId = "f58b3e92-a171-4c9b-8f2d-c46bc30c30c8";

assert.deepEqual(
  parseNotificationOutboxMessage({ v: 1, id: validId }),
  { v: 1, id: validId },
  "a well-formed opaque envelope remains usable",
);
assert.equal(parseNotificationOutboxMessage({ v: 1, id: validId, payload: { title: "Do not queue this" } }), null, "payload-bearing queue messages are rejected");
assert.equal(parseNotificationOutboxMessage({ v: 2, id: validId }), null, "unknown message versions are rejected");
assert.equal(parseNotificationOutboxMessage({ v: 1, id: "not-an-outbox-id" }), null, "non-UUID outbox references are rejected");
assert.equal(retryDelaySeconds(1), 30, "the first transient retry backs off by 30 seconds");
assert.equal(retryDelaySeconds(2), 60, "retry backoff grows per message");
assert.equal(retryDelaySeconds(20), 3600, "retry backoff remains bounded");
assert.equal(retryDelayWithFloorSeconds(1, 7200), 7200, "a provider Retry-After above the ordinary one-hour curve is honored");
assert.equal(retryDelayWithFloorSeconds(1, 999999), 86400, "provider retry floors are bounded by Cloudflare Queue's documented 24-hour maximum");

const actionLog = [];
await worker.queue({
  messages: [{
    id: "queue-invalid-1",
    attempts: 1,
    body: { v: 1, id: validId, title: "payload is not allowed" },
    ack() { actionLog.push("ack"); },
    retry() { actionLog.push("retry"); },
  }],
}, {});
assert.deepEqual(actionLog, ["ack"], "an invalid queue message is safely acknowledged without touching delivery bindings");

function makeD1() {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`
    CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT,
      team_id TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE team_seasons (
      team_id TEXT NOT NULL,
      season_id TEXT NOT NULL,
      archived_at INTEGER,
      PRIMARY KEY (team_id, season_id)
    );
    CREATE TABLE staff_access (user_id TEXT PRIMARY KEY, team_id TEXT, permissions_json TEXT);
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT,
      deep_link TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
    CREATE TABLE push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      created_at INTEGER NOT NULL,
      failed_at INTEGER
    );
    CREATE TABLE quiz_assignments (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE quiz_assignment_recipients (
      assignment_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_reminded_at INTEGER,
      notification_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (assignment_id, user_id)
    );
    -- 0030 augments this pre-existing table with notification_outbox_id.
    CREATE TABLE quiz_assignment_delivery_events (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  return wrapD1(raw);
}

function wrapD1(raw) {
  const run = (statement, values) => {
    const result = statement.run(...values);
    return { success: true, meta: { changes: Number(result.changes || 0) } };
  };
  return {
    raw,
    prepare(sql) {
      return {
        bind(...values) {
          const statement = raw.prepare(sql);
          return {
            first: async () => statement.get(...values) || null,
            all: async () => ({ success: true, results: statement.all(...values) }),
            run: async () => run(statement, values),
            __run: () => run(statement, values),
          };
        },
      };
    },
    async batch(statements) {
      raw.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement) => statement.__run());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const db = makeD1();
const outboxMigration = await source("migrations/0030_notification_outbox.sql");
db.raw.exec(outboxMigration);
db.raw.exec(await source("migrations/0048_discussion_notification_events.sql"));
for (const migration of ["0049_team_announcements", "0051_team_stream", "0052_team_stream_feedback", "0053_team_stream_notification_events",
  "0054_team_stream_pins", "0067_team_stream_withdrawals", "0068_team_stream_scheduled_posts", "0069_team_stream_audiences"]) {
  db.raw.exec(await source(`migrations/${migration}.sql`));
}
db.raw.prepare("INSERT INTO teams (id, name) VALUES (?, ?)").run("team-a", "Burke Catholic");
db.raw.prepare("INSERT INTO users (id, team_id, role, status) VALUES (?, ?, 'player', 'active')").run("player-a", "team-a");
const now = Math.floor(Date.now() / 1000);
const created = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "worker-contract-first-delivery",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["player-a"],
  notification: { type: "team_update", title: "Film is ready", body: "Watch tonight.", deepLink: "script:1" },
  now,
});
assert.equal(created.createdIds.length, 1, "the fixture creates one eligible durable delivery");

const deliveredActions = [];
const deliveryMessage = {
  id: "queue-delivery-1",
  attempts: 1,
  body: { v: 1, id: created.createdIds[0] },
  ack() { deliveredActions.push("ack"); },
  retry() { deliveredActions.push("retry"); },
};
await worker.queue({ messages: [deliveryMessage] }, { DB: db, NOTIFICATION_QUEUE: { async send() {} } });
assert.deepEqual(deliveredActions, ["ack"], "a no-subscription delivery still completes rather than retried forever");
assert.equal(
  (await getNotificationOutboxDeliveryState(db, created.createdIds[0])).state,
  "delivered",
  "the worker claims and completes the D1 outbox record before acknowledging its message",
);

const duplicateActions = [];
await worker.queue({
  messages: [{
    id: "queue-delivery-duplicate",
    attempts: 1,
    body: { v: 1, id: created.createdIds[0] },
    ack() { duplicateActions.push("ack"); },
    retry() { duplicateActions.push("retry"); },
  }],
}, { DB: db, NOTIFICATION_QUEUE: { async send() {} } });
assert.deepEqual(duplicateActions, ["ack"], "at-least-once duplicate messages are acknowledged after the durable state is terminal");

db.raw.prepare(
  "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)",
).run("configuration-subscription", "player-a", "https://push.example.test/config", "unused", "unused", now);
const configurationFixture = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "worker-contract-missing-vapid",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["player-a"],
  notification: { type: "team_update", title: "VAPID must be configured" },
  now,
});
const configurationActions = [];
await worker.queue({
  messages: [{
    id: "queue-configuration-1",
    attempts: 1,
    body: { v: 1, id: configurationFixture.createdIds[0] },
    ack() { configurationActions.push({ action: "ack" }); },
    retry(options) { configurationActions.push({ action: "retry", options }); },
  }],
}, { DB: db, NOTIFICATION_QUEUE: { async send() {} } });
assert.deepEqual(
  configurationActions,
  [{ action: "retry", options: { delaySeconds: 15 * 60 } }],
  "missing VAPID configuration cannot falsely mark a notification delivered",
);
const configurationState = await getNotificationOutboxDeliveryState(db, configurationFixture.createdIds[0]);
assert.equal(configurationState.state, "pending", "a VAPID configuration failure remains a durable due delivery");
assert.equal(configurationState.attemptCount, 0, "a configuration hold refunds its claim instead of consuming the retry cap");

const sweepFixture = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "worker-contract-sweep-delivery",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["player-a"],
  notification: { type: "team_update", title: "Install is ready" },
  now,
});
const sweepMessages = [];
const sweepResult = await sweepNotificationOutbox({
  DB: db,
  NOTIFICATION_QUEUE: { async send(body, options) { sweepMessages.push({ body, options }); } },
});
assert.deepEqual(
  sweepMessages,
  [{ body: { v: 1, id: sweepFixture.createdIds[0] }, options: { contentType: "json" } }],
  "the scheduled repair sends exactly one opaque JSON due ID",
);
assert.equal(sweepResult.enqueued, 1, "the scheduled repair reports the successful queue publication");
assert.equal(
  (await getNotificationOutboxDeliveryState(db, sweepFixture.createdIds[0])).state,
  "queued",
  "the successful repair publish is marked queued, preventing avoidable repeated sweeps",
);

// A full repair page must not perform a serial Queue.send + D1 update for
// every record. The shared producer bridge sends one 100-message Queue batch
// and uses its parameter-safe set-based D1 marks.
const backlogRecipientIds = [];
for (let index = 0; index < 100; index += 1) {
  const id = `backlog-player-${index}`;
  backlogRecipientIds.push(id);
  db.raw.prepare("INSERT INTO users (id, team_id, role, status) VALUES (?, ?, 'player', 'active')")
    .run(id, "team-a");
}
const backlog = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "worker-contract-sweep-batch",
  deliveryKind: "team_broadcast",
  recipientUserIds: backlogRecipientIds,
  notification: { type: "team_update", title: "Batched repair" },
  now: Math.floor(Date.now() / 1000),
});
const sweepBatches = [];
const batchSweepResult = await sweepNotificationOutbox({
  DB: db,
  NOTIFICATION_QUEUE: {
    async sendBatch(messages) { sweepBatches.push(messages); },
  },
});
assert.equal(batchSweepResult.enqueued, 100, "a full due page is repaired without truncating deliveries");
assert.equal(sweepBatches.length, 1, "a 100-item repair uses one Queue batch rather than serial Queue sends");
assert.equal(sweepBatches[0].length, 100, "the repair Queue batch keeps all 100 opaque IDs together");
assert.equal(
  (await getNotificationOutboxDeliveryState(db, backlog.createdIds[0])).state,
  "queued",
  "batched repair advances durable state only after the Queue batch succeeds",
);

db.raw.exec(`
  INSERT INTO teams (id, name) VALUES ('board-team', 'Board team');
  INSERT INTO users (id, email, team_id, role, status) VALUES
    ('board-coach', 'coach@bcoffense.internal', 'board-team', 'coach', 'active'),
    ('other-coach', 'other@example.test', 'board-team', 'coach', 'active'),
    ('board-player', 'player@example.test', 'board-team', 'player', 'active'),
    ('other-player', 'teammate@example.test', 'board-team', 'player', 'active'),
    ('inactive-player', 'inactive@example.test', 'board-team', 'player', 'inactive');
  INSERT INTO team_stream_posts (team_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at, notify_team)
  VALUES ('board-team', 'quiet-post', 'staff:coach', 'Coach', 'Quiet post', '[]', '[]', ${now}, 0),
    ('board-team', 'alert-post', 'staff:coach', 'Coach', 'Review before practice', '[]', '[]', ${now}, 1);
  INSERT INTO team_stream_messages (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
  VALUES ('board-team', 'alert-post', 'question', 'question', 'board-player', 'Player', 'player', 'Held question', ${now}, ${now}, 'pending_review');
`);
assert.deepEqual(db.raw.prepare("SELECT event_type FROM team_stream_notification_events").all().map((row) => row.event_type), ["post"]);
const boardSweepEnv = { DB: db, NOTIFICATION_QUEUE: { async send() {} } };
db.raw.exec("UPDATE team_stream_messages SET moderation_status = 'approved' WHERE id = 'question'");
db.raw.exec(`INSERT INTO team_stream_messages
  (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
  VALUES ('board-team', 'alert-post', 'answer', 'question', 'answer', 'board-coach', 'Coach', 'coach', 'Private reply', ${now}, ${now}, 'approved')`);
const legacyBoardEvents = db.raw.prepare("SELECT * FROM team_stream_notification_events ORDER BY event_key").all();
db.raw.exec(await source("migrations/0055_team_stream_thread_replies.sql"));
assert.deepEqual(db.raw.prepare("SELECT * FROM team_stream_notification_events ORDER BY event_key").all(), legacyBoardEvents,
  "nested replies migration preserves legacy events");
db.raw.exec(await source("migrations/0056_team_stream_roster_tags.sql"));
assert.deepEqual(db.raw.prepare("SELECT * FROM team_stream_notification_events ORDER BY event_key").all(), legacyBoardEvents,
  "roster tags migration preserves legacy events");
db.raw.exec(await source("migrations/0058_team_stream_post_edits.sql"));
assert.deepEqual(db.raw.prepare("SELECT * FROM team_stream_notification_events ORDER BY event_key").all(), legacyBoardEvents,
  "post edits migration preserves legacy events");
db.raw.exec(await source("migrations/0059_team_stream_post_events.sql"));
db.raw.exec(await source("migrations/0061_team_stream_event_notifications.sql"));
assert.deepEqual(db.raw.prepare("SELECT * FROM team_stream_notification_events ORDER BY event_key").all(), legacyBoardEvents,
  "event lifecycle migration preserves legacy events");
db.raw.exec(await source("migrations/0071_team_calendar_only_events.sql"));
db.raw.exec(await source("migrations/0074_team_stream_conversation_preferences.sql"));
const updatedBoardEvents = db.raw.prepare("SELECT * FROM team_stream_notification_events ORDER BY event_key").all();
assert.deepEqual(updatedBoardEvents.map(({ conversation_at_ms, conversation_same_tick_tokens_json, ...event }) => event),
  legacyBoardEvents.map((event) => ({ ...event })), "conversation alerts migration preserves legacy events and their pending delivery");
assert.ok(updatedBoardEvents.every(({ conversation_at_ms, conversation_same_tick_tokens_json }) =>
  conversation_at_ms === null && conversation_same_tick_tokens_json === "[]"));
let repairedLegacy = 0;
for (let pass = 0; pass < 3; pass++) repairedLegacy += (await sweepNotificationOutbox(boardSweepEnv)).enqueued;
assert.equal(repairedLegacy, 4, "the sweep repairs all three legacy events after migration");
assert.deepEqual(db.raw.prepare(`SELECT user_id, deep_link FROM notifications WHERE deep_link LIKE 'bulletin:%'
  ORDER BY deep_link, user_id`).all().map(({ user_id, deep_link }) => [user_id, deep_link]), [
  ["board-player", "bulletin:alert-post"], ["other-player", "bulletin:alert-post"],
  ["board-player", "bulletin:alert-post?message=answer"], ["board-coach", "bulletin:alert-post?message=question"],
]);
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "repair never creates a duplicate alert");
const activeBoardId = db.raw.prepare("SELECT id FROM notifications WHERE deep_link = 'bulletin:alert-post' AND user_id = 'board-player'").get().id;
const activeBoardActions = [];
await worker.queue({ messages: [{
  id: "active-board-queue-message",
  body: { v: 1, id: activeBoardId },
  ack() { activeBoardActions.push("ack"); },
  retry() { activeBoardActions.push("retry"); },
}] }, boardSweepEnv);
assert.deepEqual(activeBoardActions, ["ack"]);
assert.equal((await getNotificationOutboxDeliveryState(db, activeBoardId)).state, "delivered",
  "the claim and delivery both accept an active Bulletin Board recipient");
const boardAnswerId = db.raw.prepare("SELECT id FROM notifications WHERE deep_link = 'bulletin:alert-post?message=answer'").get().id;
const seedThreadMessage = db.raw.prepare(`INSERT INTO team_stream_messages
  (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
  VALUES ('board-team', 'alert-post', ?, ?, ?, ?, ?, ?, 'Board conversation', ?, ?, 'approved')`);
const seedBoardMessage = (id, parentId, kind, actor, role) => seedThreadMessage.run(id, parentId, kind, actor, actor, role, now, now);

seedBoardMessage("coach-comment", null, "comment", "board-coach", "coach");
seedBoardMessage("coach-ask", null, "question", "board-coach", "coach");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "staff starts a conversation without a team-wide alert");

seedBoardMessage("follow-up", "answer", "reply", "board-player", "player");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 1, "player follow-up alerts the coach whose reply it addresses");
seedBoardMessage("follow-up-answer", "follow-up", "reply", "other-player", "player");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 1, "nested reply alerts the immediate author");
seedBoardMessage("self-reply", "follow-up-answer", "reply", "other-player", "player");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "replying to your own message stays quiet");
seedBoardMessage("follow-up-coach", "question", "reply", "board-coach", "coach");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 1, "a coach's follow-up uses a regular reply alert");
assert.deepEqual(db.raw.prepare(`SELECT user_id, deep_link, type FROM notifications
  WHERE deep_link LIKE 'bulletin:alert-post?message=follow-up%' ORDER BY deep_link`).all()
  .map(({ user_id, deep_link, type }) => [user_id, deep_link, type]), [
  ["board-coach", "bulletin:alert-post?message=follow-up", "reply"],
  ["board-player", "bulletin:alert-post?message=follow-up-answer", "reply"],
  ["board-player", "bulletin:alert-post?message=follow-up-coach", "reply"],
]);
const nestedId = db.raw.prepare("SELECT id FROM notifications WHERE deep_link = 'bulletin:alert-post?message=follow-up-answer'").get().id;
db.raw.exec("UPDATE team_stream_messages SET moderation_status = 'rejected' WHERE id = 'answer'");
const hiddenBoardActions = [];
await worker.queue({ messages: [{
  id: "nested-answer-queue-message",
  body: { v: 1, id: nestedId },
  ack() { hiddenBoardActions.push("ack"); },
  retry() { hiddenBoardActions.push("retry"); },
}] }, boardSweepEnv);
assert.deepEqual(hiddenBoardActions, ["ack"]);
assert.equal((await getNotificationOutboxDeliveryState(db, nestedId)).state, "cancelled", "a hidden ancestor cancels an already queued reply alert");
db.raw.exec("UPDATE team_stream_messages SET moderation_status = 'approved' WHERE id = 'answer'");

db.raw.exec(`INSERT INTO team_stream_posts (team_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at, tag_recipients_json)
    VALUES ('board-team', 'tagged-post', 'staff:coach', 'Coach', 'Follow up', '[]', '[]', ${now}, '["other-player","inactive-player"]');
  INSERT INTO team_stream_messages (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status, tag_recipients_json)
    VALUES ('board-team', 'alert-post', 'held-tag', 'comment', 'board-coach', 'Coach', 'coach', 'Message', ${now}, ${now}, 'pending_review', '["other-player"]');
  INSERT INTO team_stream_messages (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status, tag_recipients_json)
    VALUES ('board-team', 'alert-post', 'reply-with-tags', 'question', 'reply', 'board-coach', 'Coach', 'coach', 'Message', ${now}, ${now}, 'approved', '["board-player","other-player","board-player"]');`);
const taggedPostSweep = await sweepNotificationOutbox(boardSweepEnv);
const taggedReplySweep = await sweepNotificationOutbox(boardSweepEnv);
assert.equal(taggedPostSweep.enqueued + taggedReplySweep.enqueued, 3, "one scoped post tag and a reply to two distinct recipients");
assert.equal(db.raw.prepare("SELECT COUNT(*) AS total FROM team_stream_notification_events WHERE message_id = 'held-tag'").get().total, 0);
db.raw.exec("UPDATE team_stream_messages SET moderation_status = 'approved' WHERE id = 'held-tag'");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 1);
const tagAlerts = db.raw.prepare(`SELECT id, user_id, deep_link, type FROM notifications
  WHERE deep_link IN ('bulletin:tagged-post', 'bulletin:alert-post?message=reply-with-tags', 'bulletin:alert-post?message=held-tag')
  ORDER BY deep_link, user_id`).all();
assert.deepEqual(tagAlerts.map(({ user_id, deep_link, type }) => [user_id, deep_link, type]), [
  ["other-player", "bulletin:alert-post?message=held-tag", "mention"],
  ["board-player", "bulletin:alert-post?message=reply-with-tags", "reply"],
  ["other-player", "bulletin:alert-post?message=reply-with-tags", "mention"],
  ["other-player", "bulletin:tagged-post", "mention"],
]);

const editPost = db.raw.prepare(`UPDATE team_stream_posts
  SET body = ?, revision = ?, edited_at = ?, edit_operation_id = ?, edit_digest = ?, edit_notify_team = ?
  WHERE team_id = 'board-team' AND id = 'tagged-post'`);
editPost.run("Quiet correction", 1, now, "e26fcdc8-4319-4672-a33e-403db1248aaf", "a".repeat(64), 0);
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "a quiet edit never repeats the original tag alerts");
const correctionId = "087ef76d-b40e-4eb6-9c70-874320027e63";
const correctionEvent = `bulletin:correction:board-team:tagged-post:${correctionId}`;
editPost.run("New kickoff time", 2, now, correctionId, "b".repeat(64), 1);
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 2, "the correction alerts all active players once");
const correctionAlerts = db.raw.prepare(`SELECT id, recipient_user_id, deep_link, notification_type, title
  FROM notification_outbox WHERE event_key = ? ORDER BY recipient_user_id`).all(correctionEvent);
assert.deepEqual(correctionAlerts.map(({ recipient_user_id, deep_link, notification_type, title }) =>
  [recipient_user_id, deep_link, notification_type, title]), [
  ["board-player", "bulletin:tagged-post", "team_announcement", "Bulletin Board post updated"],
  ["other-player", "bulletin:tagged-post", "team_announcement", "Bulletin Board post updated"],
]);
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "recovery does not duplicate a correction alert");

db.raw.prepare(`INSERT INTO team_stream_posts
  (team_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at, event_json)
  VALUES ('board-team', 'event-post', 'account:board-coach', 'Coach', 'Practice', '[]', '[]', ?, ?)`).run(now,
  JSON.stringify({ details: { date: "2026-12-07" } }));
const changeEvent = db.raw.prepare(`UPDATE team_stream_posts SET event_json = ?, revision = ?, edited_at = ?,
  edit_operation_id = ?, edit_digest = ?, edit_notify_team = 1 WHERE team_id = 'board-team' AND id = 'event-post'`);
const movedId = "4dd97ae0-a0dc-47e6-9a86-f1d0470d9a03";
const canceledId = "b3075731-7626-4329-bc34-3baacf10f212";
changeEvent.run(JSON.stringify({ details: { date: "2026-12-10" }, sequence: 1, status: "scheduled" }), 1, now, movedId, "c".repeat(64));
changeEvent.run(JSON.stringify({ details: { date: "2026-12-10" }, sequence: 2, status: "canceled" }), 2, now, canceledId, "d".repeat(64));
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 2, "the first event alert informs each active player");
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 2, "the second event alert informs each active player");
const lifecycleAlerts = db.raw.prepare(`SELECT event_key, recipient_user_id, deep_link, title FROM notification_outbox
  WHERE deep_link = 'bulletin:event-post' ORDER BY event_key, recipient_user_id`).all();
assert.deepEqual(lifecycleAlerts.map(({ event_key, recipient_user_id, deep_link, title }) => [event_key, recipient_user_id, deep_link, title]), [
  [`bulletin:correction:event-canceled:board-team:event-post:${canceledId}`, "board-player", "bulletin:event-post", "Team event canceled"],
  [`bulletin:correction:event-canceled:board-team:event-post:${canceledId}`, "other-player", "bulletin:event-post", "Team event canceled"],
  [`bulletin:correction:event-updated:board-team:event-post:${movedId}`, "board-player", "bulletin:event-post", "Team event updated"],
  [`bulletin:correction:event-updated:board-team:event-post:${movedId}`, "other-player", "bulletin:event-post", "Team event updated"],
]);
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "recovery does not duplicate lifecycle alerts");

db.raw.exec(`
  INSERT INTO users (id, email, team_id, role, status)
  VALUES ('role-change-staff', 'role@example.test', 'board-team', 'assistant_coach', 'active');
  INSERT INTO team_stream_posts
    (team_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at, notify_team, tag_recipients_json, audience_json)
  VALUES
    ('board-team', 'group-post', 'staff:coach', 'Coach', 'Group post', '[]', '[]', ${now}, 1, '["other-player"]',
     '{"kind":"groups","groups":[{"id":"qbs","label":"Quarterbacks"}],"playerIds":["board-player"]}'),
    ('board-team', 'staff-post', 'staff:coach', 'Coach', 'Staff post', '[]', '[]', ${now}, 1, '["other-player"]', '{"kind":"staff"}');
  INSERT INTO team_stream_messages
    (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
  VALUES ('board-team', 'group-post', 'staff-comment', 'comment', 'role-change-staff', 'Staff', 'assistant_coach',
    'Group discussion', ${now}, ${now}, 'approved');
  INSERT INTO team_stream_messages
    (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status, tag_recipients_json)
  VALUES ('board-team', 'group-post', 'group-reply', 'staff-comment', 'reply', 'board-coach', 'Coach', 'coach',
    'A scope-checked reply', ${now}, ${now}, 'approved', '["other-player"]');
`);
let scopedAlerts = 0;
for (let pass = 0; pass < 3; pass++) scopedAlerts += (await sweepNotificationOutbox(boardSweepEnv)).enqueued;
assert.equal(scopedAlerts, 2, "the worker reconciles only eligible group and staff recipients");
const privateAlerts = db.raw.prepare(`SELECT id, user_id, deep_link, type FROM notifications
  WHERE deep_link LIKE 'bulletin:group-post%' OR deep_link = 'bulletin:staff-post'
  ORDER BY deep_link, user_id`).all();
assert.deepEqual(privateAlerts.map(({ user_id, deep_link, type }) => [user_id, deep_link, type]), [
  ["board-player", "bulletin:group-post", "team_announcement"],
  ["role-change-staff", "bulletin:group-post?message=group-reply", "reply"],
], "neither broad tags nor team-wide alert flags widen the audience");
db.raw.prepare("UPDATE users SET role = 'player' WHERE id = ?").run("role-change-staff");
const displacedRecipientActions = [];
await worker.queue({ messages: [{
  id: "scope-change-queue-message",
  body: { v: 1, id: privateAlerts[1].id },
  ack() { displacedRecipientActions.push("ack"); },
  retry() { displacedRecipientActions.push("retry"); },
}] }, boardSweepEnv);
assert.deepEqual(displacedRecipientActions, ["ack"]);
assert.equal((await getNotificationOutboxDeliveryState(db, privateAlerts[1].id)).state, "cancelled",
  "a queued reply does not reach a former staff recipient who is outside the player audience");
assert.equal(db.raw.prepare("SELECT id FROM notifications WHERE id = ?").get(privateAlerts[1].id), undefined,
  "canceling a private queued reply removes its bell entry");

db.raw.exec(`INSERT INTO team_stream_posts
  (team_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at, notify_team)
  VALUES ('board-team', 'withdrawn-post', 'staff:coach', 'Coach', 'Withdrawn', '[]', '[]', ${now}, 1);
  UPDATE team_stream_posts SET withdrawn_at = ${now}, visibility_revision = 1 WHERE id = 'withdrawn-post';`);
assert.equal((await sweepNotificationOutbox(boardSweepEnv)).enqueued, 0, "withdrawn posts skip queued notification fan-out");
db.raw.exec(`UPDATE team_stream_posts SET withdrawn_at = ${now}, visibility_revision = 1 WHERE id = 'event-post'`);
const withdrawnDelivery = db.raw.prepare("SELECT id FROM notification_outbox WHERE deep_link = 'bulletin:event-post' LIMIT 1").get().id;
const withdrawnActions = [];
await worker.queue({ messages: [{
  id: "withdrawn-post-queue-message",
  body: { v: 1, id: withdrawnDelivery },
  ack() { withdrawnActions.push("ack"); },
  retry() { withdrawnActions.push("retry"); },
}] }, boardSweepEnv);
assert.deepEqual(withdrawnActions, ["ack"]);
assert.equal((await getNotificationOutboxDeliveryState(db, withdrawnDelivery)).state, "cancelled", "withdrawal cancels a queued alert");

db.raw.exec("UPDATE users SET status = 'inactive' WHERE id = 'other-player'");
const tagActions = [];
await worker.queue({ messages: [{
  id: "board-tag-queue-message",
  body: { v: 1, id: tagAlerts.at(-1).id },
  ack() { tagActions.push("ack"); },
  retry() { tagActions.push("retry"); },
}] }, boardSweepEnv);
assert.deepEqual(tagActions, ["ack"]);
assert.equal((await getNotificationOutboxDeliveryState(db, tagAlerts.at(-1).id)).state, "cancelled", "deactivation cancels a queued tag alert");

db.raw.exec("INSERT INTO team_seasons (team_id, season_id) VALUES ('board-team', 'new-season')");
const staleBoardActions = [];
await worker.queue({ messages: [{
  id: "board-answer-queue-message",
  body: { v: 1, id: boardAnswerId },
  ack() { staleBoardActions.push("ack"); },
  retry() { staleBoardActions.push("retry"); },
}, {
  id: "board-correction-queue-message",
  body: { v: 1, id: correctionAlerts[0].id },
  ack() { staleBoardActions.push("correction-ack"); },
  retry() { staleBoardActions.push("correction-retry"); },
}] }, boardSweepEnv);
assert.deepEqual(staleBoardActions.sort(), ["ack", "correction-ack"]);
assert.equal((await getNotificationOutboxDeliveryState(db, boardAnswerId)).state, "cancelled", "rollover cancels delivery of a stale Bulletin Board alert");
assert.equal((await getNotificationOutboxDeliveryState(db, correctionAlerts[0].id)).state, "cancelled", "rollover cancels a queued correction");
db.raw.close();

const scheduleDatabase = new DatabaseSync(":memory:");
try {
  const migrationPath = new URL("../migrations/", import.meta.url);
  for (const migration of (await readdir(migrationPath)).filter((name) => name.endsWith(".sql")).sort()) {
    scheduleDatabase.exec(await readFile(new URL(migration, migrationPath), "utf8"));
  }
  scheduleDatabase.exec(`
    INSERT INTO teams (id, name) VALUES ('scheduled-team', 'Schedule test');
    INSERT INTO users (id, email, display_name, role, team_id) VALUES
      ('schedule-coach', 'coach@example.test', 'Coach', 'coach', 'scheduled-team'),
      ('schedule-player', 'player@example.test', 'Player', 'player', 'scheduled-team');
    INSERT INTO staff_access (user_id, team_id, permissions_json)
      VALUES ('schedule-coach', 'scheduled-team', '["feature:publish_team"]');
  `);
  const teamId = "scheduled-team";
  const postId = "903e7ceb-982e-4b4c-98d5-65c6982f0bf2";
  const sent = [];
  const env = { DB: wrapD1(scheduleDatabase), NOTIFICATION_QUEUE: { async send(message) { sent.push(message); } } };
  const session = { teamId, d1UserId: "schedule-coach", role: "coach", label: "Coach",
    managedCoach: true, permissions: ["feature:publish_team"] };
  const scope = await readTeamStreamScope(env.DB, teamId);
  const post = normalizeTeamStreamPost({ id: postId, seasonId: scope.seasonId, body: "Friday practice update", notifyTeam: true });
  const minuteTick = () => worker.scheduled({ cron: "* * * * *" }, env);
  await scheduleTeamStreamPost(env, session, scope, post, { publishAt: now + 3600, timeZone: scope.timeZone });
  await minuteTick();
  assert.equal(scheduleDatabase.prepare("SELECT COUNT(*) AS total FROM team_stream_posts").get().total, 0, "the timer cannot publish early");
  assert.deepEqual(sent, [], "future posts send nothing");

  scheduleDatabase.prepare("UPDATE team_stream_scheduled_posts SET publish_at = unixepoch() - 1 WHERE id = ?").run(postId);
  await worker.scheduled({ cron: "*/5 * * * *" }, env);
  assert.equal(scheduleDatabase.prepare("SELECT COUNT(*) AS total FROM team_stream_posts").get().total, 0, "the repair trigger leaves due posts to the minute trigger");
  await minuteTick();
  assert.equal(scheduleDatabase.prepare("SELECT status FROM team_stream_scheduled_posts WHERE id = ?").get(postId).status, "published");
  assert.equal(scheduleDatabase.prepare("SELECT body FROM team_stream_posts WHERE id = ?").get(postId).body, post.body);
  const alert = scheduleDatabase.prepare("SELECT id, state FROM notification_outbox WHERE deep_link = ? AND recipient_user_id = ?")
    .get(`bulletin:${postId}`, "schedule-player");
  assert.equal(alert?.state, "queued");
  assert.deepEqual(sent, [{ v: 1, id: alert.id }], "publishing a scheduled post queues its alert using only the durable ID");
  await minuteTick();
  assert.equal(sent.length, 1, "another minute tick cannot republish or notify twice");

  const reminderId = "8e601216-a00c-4581-b4ae-d99096814a14";
  scheduleDatabase.prepare("UPDATE team_stream_posts SET event_json = ? WHERE id = ?")
    .run(JSON.stringify({ details: { title: "Friday practice" }, startsAt: (now + 7200) * 1000 }), postId);
  scheduleDatabase.prepare(`INSERT INTO team_stream_reminders
      (id, team_id, post_id, kind, send_at, deadline_at, time_zone, target_revision)
    VALUES (?, ?, ?, 'rsvp', ?, ?, 'UTC', 0)`).run(reminderId, teamId, postId, now + 3600, now + 7200);
  await minuteTick();
  assert.equal(sent.length, 1, "the minute trigger doesn't send a future reminder");
  scheduleDatabase.prepare("UPDATE team_stream_reminders SET send_at = unixepoch() - 1 WHERE id = ?").run(reminderId);
  await worker.scheduled({ cron: "*/5 * * * *" }, env);
  assert.equal(sent.length, 1, "the repair trigger leaves scheduled reminders to the minute trigger");
  await minuteTick();
  const reminder = scheduleDatabase.prepare(`SELECT id, state, deep_link FROM notification_outbox
    WHERE notification_type = 'team_reminder'`).get();
  assert.equal(reminder.state, "queued");
  assert.equal(reminder.deep_link, `bulletin:${postId}`);
  assert.deepEqual(sent.at(-1), { v: 1, id: reminder.id });
  const { notifications } = await getNotifications(env.DB, "schedule-player", { filter: "practice" });
  assert.deepEqual(notifications.map(({ id, type, category }) => [id, type, category]),
    [[reminder.id, "team_reminder", "practice"]], "the new alert appears in the Practice filter");
  await minuteTick();
  assert.equal(sent.length, 2, "the reminder only queues one delivery across minute ticks");
} finally {
  scheduleDatabase.close();
}

console.log("notification delivery worker contract: opaque queue delivery, retry, sweep, and Worker config verified");
