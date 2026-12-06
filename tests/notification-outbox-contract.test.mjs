import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

import {
  buildNotificationOutboxQueuePayload,
  cancelNotificationOutboxDelivery,
  claimNotificationOutboxDelivery,
  completeNotificationOutboxDelivery,
  createNotificationOutboxDeliveries,
  findDueNotificationOutboxIds,
  getNotificationOutboxDeliveryState,
  markNotificationOutboxQueued,
  parseNotificationOutboxQueuePayload,
  retryNotificationOutboxDelivery,
} from "../functions/_lib/notification-outbox.js";

import { countPendingModerationPosts, createPost, getPendingPosts, moderatePostAction, setQuestionState } from "../functions/_lib/d1-threads.js";
import { canModerateDiscussions } from "../functions/_lib/staff-access.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestGet as readAnnouncements, onRequestPost as postAnnouncement } from "../functions/api/announcements.js";
import { dispatchTeamAnnouncement, getTeamAnnouncement, reconcilePendingTeamAnnouncements, saveTeamAnnouncement } from "../functions/_lib/team-announcements.js";
import {
  getPendingDiscussionNotificationEvents,
  reconcileDiscussionNotificationEvent,
} from "../functions/_lib/discussion-notification-events.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const migrationsDir = path.join(root, "migrations");
const NOW = 1_700_000_000;

function makeD1() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const calls = [];
  return {
    raw,
    calls,
    prepare(sql) {
      return {
        bind(...values) {
          const statement = raw.prepare(sql);
          const run = () => {
            calls.push({ kind: "run", sql, values });
            const result = statement.run(...values);
            return { success: true, meta: { changes: Number(result.changes || 0) } };
          };
          return {
            first: async () => {
              calls.push({ kind: "first", sql, values });
              return statement.get(...values) || null;
            },
            all: async () => {
              calls.push({ kind: "all", sql, values });
              return { success: true, results: statement.all(...values) };
            },
            run: async () => run(),
            __run: run,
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
const migrations = (await readdir(migrationsDir))
  .filter((name) => /^\d{4}_.+\.sql$/.test(name))
  .sort();
for (const migration of migrations) db.raw.exec(await readFile(path.join(migrationsDir, migration), "utf8"));

function seedUser(id, { teamId = "team-a", role = "player", status = "active" } = {}) {
  db.raw.prepare(
    `INSERT INTO users (id, email, display_name, role, team_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, `${id}@example.test`, id, role, teamId, status, NOW, NOW);
}

db.raw.prepare("INSERT INTO teams (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
  .run("team-a", "Team A", NOW, NOW);
db.raw.prepare("INSERT INTO teams (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)")
  .run("team-b", "Team B", NOW, NOW);
seedUser("active-player");
seedUser("inactive-player", { status: "disabled" });
seedUser("other-team-player", { teamId: "team-b" });
seedUser("race-player");
seedUser("moved-player");

const indexes = db.raw.prepare("PRAGMA index_list('notification_outbox')").all();
assert.ok(indexes.some((row) => row.name === "idx_notification_outbox_event_recipient" && row.unique === 1), "migration makes event/recipient delivery idempotent");
assert.ok(indexes.some((row) => row.name === "idx_notification_outbox_due"), "migration indexes due delivery repair");
assert.ok(indexes.some((row) => row.name === "idx_notification_outbox_lease"), "migration indexes abandoned leases");

const outbox = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:revision-2026-08-09",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player", "inactive-player", "other-team-player", "active-player"],
  notification: {
    type: "team_update",
    title: "Install is ready",
    body: "Open the new install before practice.",
    deepLink: "playbook:install",
    tag: "team-update-install",
  },
  now: NOW,
});
assert.deepEqual(outbox.recipientIds, ["active-player"], "only active players on the requested team receive an outbox record");
assert.equal(outbox.createdIds.length, 1, "one outbox row is created for the eligible recipient");
assert.deepEqual(outbox.pendingIds, outbox.createdIds, "new delivery is pending Queue publication");
const deliveryId = outbox.createdIds[0];
assert.deepEqual(buildNotificationOutboxQueuePayload(deliveryId), { v: 1, id: deliveryId }, "Queue payload contains only the version and opaque id");
assert.deepEqual(parseNotificationOutboxQueuePayload({ v: 1, id: deliveryId }), { v: 1, id: deliveryId }, "strict payload parser accepts the canonical body");
assert.equal(parseNotificationOutboxQueuePayload({ v: 1, id: deliveryId, title: "leak" }), null, "payload parser rejects notification content in Queue data");

const countsAfterFirstCreate = db.raw.prepare(
  "SELECT (SELECT COUNT(*) FROM notification_outbox) AS outbox_count, (SELECT COUNT(*) FROM notifications) AS notification_count",
).get();
assert.equal(countsAfterFirstCreate.outbox_count, 1, "one outbox record commits for the recipient");
assert.equal(countsAfterFirstCreate.notification_count, 1, "matching inbox record commits in the same recipient transaction");
assert.equal(
  db.raw.prepare("SELECT id FROM notifications WHERE user_id = 'active-player'").get().id,
  deliveryId,
  "inbox notification shares the durable outbox id for replay-safe linkage",
);

const originalBatch = db.batch;
let changedRecipientBeforeWrite = false;
db.batch = async (statements) => {
  if (!changedRecipientBeforeWrite) {
    changedRecipientBeforeWrite = true;
    db.raw.prepare("UPDATE users SET status = 'disabled' WHERE id = 'race-player'").run();
  }
  return originalBatch(statements);
};
try {
  const racedCreate = await createNotificationOutboxDeliveries(db, {
    teamId: "team-a",
    eventKey: "team-update:eligibility-race",
    deliveryKind: "team_broadcast",
    recipientUserIds: ["race-player"],
    notification: { type: "team_update", title: "Must not reach a disabled player" },
    now: NOW,
  });
  assert.deepEqual(racedCreate.recipientIds, [], "post-read account changes are rechecked inside the write batch");
  assert.equal(racedCreate.createdIds.length, 0, "an eligibility race creates no outbox row");
} finally {
  db.batch = originalBatch;
}
assert.equal(
  db.raw.prepare("SELECT COUNT(*) AS count FROM notification_outbox WHERE event_key = 'team-update:eligibility-race'").get().count,
  0,
  "eligibility race leaves no durable delivery intent",
);
assert.equal(
  db.raw.prepare("SELECT COUNT(*) AS count FROM notifications WHERE title = 'Must not reach a disabled player'").get().count,
  0,
  "eligibility race leaves no stale bell notification",
);

const replay = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:revision-2026-08-09",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Changed copy must not duplicate" },
  now: NOW + 1,
});
assert.deepEqual(replay.createdIds, [], "stable event key replay does not create a second delivery");
assert.deepEqual(replay.existingIds, [deliveryId], "stable event key replay returns the original durable id");
assert.equal(db.raw.prepare("SELECT COUNT(*) AS count FROM notifications").get().count, 1, "stable replay does not duplicate the inbox record");
assert.equal(db.raw.prepare("SELECT title FROM notification_outbox WHERE id = ?").get(deliveryId).title, "Install is ready", "replay preserves persisted notification copy");

await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:scope-collision",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["moved-player"],
  notification: { type: "team_update", title: "Original team event" },
  now: NOW,
});
db.raw.prepare("UPDATE users SET team_id = 'team-b' WHERE id = 'moved-player'").run();
await assert.rejects(
  () => createNotificationOutboxDeliveries(db, {
    teamId: "team-b",
    eventKey: "team-update:scope-collision",
    deliveryKind: "team_broadcast",
    recipientUserIds: ["moved-player"],
    notification: { type: "team_update", title: "Must not reuse another team event" },
    now: NOW + 1,
  }),
  (error) => error?.code === "event_key_collision",
  "a stable event key cannot silently attach a recipient to another team or delivery scope",
);

await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:global-scope-collision",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Original team event scope" },
  now: NOW,
});
await assert.rejects(
  () => createNotificationOutboxDeliveries(db, {
    teamId: "team-b",
    eventKey: "team-update:global-scope-collision",
    deliveryKind: "team_broadcast",
    recipientUserIds: ["other-team-player"],
    notification: { type: "team_update", title: "Must not reuse a globally stable event key" },
    now: NOW + 1,
  }),
  (error) => error?.code === "event_key_collision",
  "an event key cannot be reused by another team even when recipient sets do not overlap",
);
assert.equal(
  db.raw.prepare(
    "SELECT COUNT(*) AS count FROM notification_outbox WHERE event_key = 'team-update:global-scope-collision' AND team_id = 'team-b'",
  ).get().count,
  0,
  "a rejected disjoint-recipient scope collision commits no cross-team outbox row",
);

const queued = await markNotificationOutboxQueued(db, deliveryId, NOW);
assert.deepEqual(queued, { id: deliveryId, state: "queued", queued: true }, "successful Queue send marks the durable intent queued");
const firstClaim = await claimNotificationOutboxDelivery(db, deliveryId, NOW);
assert.equal(firstClaim.state, "claimed", "queued eligible delivery leases successfully");
assert.equal(firstClaim.delivery.id, deliveryId);
assert.equal(firstClaim.delivery.recipientUserId, "active-player");
assert.equal(firstClaim.delivery.teamId, "team-a");
assert.equal(firstClaim.delivery.notification.type, "team_update");
assert.match(firstClaim.delivery.leaseToken, /^[0-9a-f-]{36}$/i, "each claim contains an opaque lease token");
assert.equal((await claimNotificationOutboxDelivery(db, deliveryId, NOW)).state, "not_due", "a live claim suppresses duplicate Queue delivery");

const completed = await completeNotificationOutboxDelivery(db, deliveryId, NOW + 1, {
  leaseToken: firstClaim.delivery.leaseToken,
  pushSent: 1,
  pushTotal: 1,
});
assert.deepEqual(completed, { state: "delivered", id: deliveryId }, "only the active lease can mark a delivery complete");
assert.equal((await claimNotificationOutboxDelivery(db, deliveryId, NOW + 2)).state, "terminal", "completed Queue duplicates are harmless");

const retryable = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:retry-test",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Retry test" },
  now: NOW,
});
const retryId = retryable.createdIds[0];
await markNotificationOutboxQueued(db, retryId, NOW);
const firstRetryClaim = await claimNotificationOutboxDelivery(db, retryId, NOW);
assert.equal(firstRetryClaim.state, "claimed");
assert.equal(
  (await retryNotificationOutboxDelivery(db, retryId, NOW + 1, { leaseToken: "00000000-0000-4000-8000-000000000000", delaySeconds: 30 })).state,
  "stale",
  "a stale worker cannot release another worker's active lease",
);
assert.equal(
  (await retryNotificationOutboxDelivery(db, retryId, NOW + 1, {
    leaseToken: firstRetryClaim.delivery.leaseToken,
    delaySeconds: 30,
    message: "temporary push outage",
  })).state,
  "pending",
  "the active lease can schedule a bounded delayed retry",
);
assert.equal((await claimNotificationOutboxDelivery(db, retryId, NOW + 20)).state, "not_due", "retry delay prevents a hot loop");
const secondRetryClaim = await claimNotificationOutboxDelivery(db, retryId, NOW + 31);
assert.equal(secondRetryClaim.state, "claimed", "due retry can be claimed again");
assert.notEqual(secondRetryClaim.delivery.leaseToken, firstRetryClaim.delivery.leaseToken, "each retry receives a new lease token");
assert.equal(
  (await completeNotificationOutboxDelivery(db, retryId, NOW + 32, {
    leaseToken: firstRetryClaim.delivery.leaseToken,
    pushSent: 1,
    pushTotal: 1,
  })).state,
  "stale",
  "an old worker cannot finalize a delivery reclaimed by a newer worker",
);
await completeNotificationOutboxDelivery(db, retryId, NOW + 32, {
  leaseToken: secondRetryClaim.delivery.leaseToken,
  pushSent: 0,
  pushTotal: 0,
});
assert.equal((await getNotificationOutboxDeliveryState(db, retryId)).state, "delivered", "new lease finalizes the retry safely");

const configurationHeld = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:configuration-hold",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Configuration hold" },
  now: NOW,
});
const configurationHoldId = configurationHeld.createdIds[0];
await markNotificationOutboxQueued(db, configurationHoldId, NOW);
// Put the next claim at the ordinary durable retry boundary. A missing VAPID
// secret must not turn this otherwise recoverable row into a dead letter.
db.raw.prepare("UPDATE notification_outbox SET attempt_count = 7 WHERE id = ?").run(configurationHoldId);
const firstConfigurationClaim = await claimNotificationOutboxDelivery(db, configurationHoldId, NOW);
assert.equal(firstConfigurationClaim.state, "claimed");
assert.equal(firstConfigurationClaim.delivery.attemptCount, 8, "claim still accounts for a real attempt before configuration is known");
assert.deepEqual(
  await retryNotificationOutboxDelivery(db, configurationHoldId, NOW + 1, {
    leaseToken: firstConfigurationClaim.delivery.leaseToken,
    delaySeconds: 900,
    hold: "configuration",
    error: "Web Push configuration is unavailable.",
  }),
  { state: "pending", id: configurationHoldId },
  "a fenced configuration hold returns a claimed delivery to pending instead of dead-lettering it",
);
let configurationHoldState = await getNotificationOutboxDeliveryState(db, configurationHoldId);
assert.equal(configurationHoldState.state, "pending");
assert.equal(configurationHoldState.attemptCount, 7, "a configuration hold refunds only the claim that discovered missing configuration");
assert.equal(configurationHoldState.availableAt, NOW + 901, "configuration holds honor their bounded retry delay");
assert.equal(
  (await claimNotificationOutboxDelivery(db, configurationHoldId, NOW + 900)).state,
  "not_due",
  "a configuration hold does not hot-loop while an operator restores secrets",
);
const secondConfigurationClaim = await claimNotificationOutboxDelivery(db, configurationHoldId, NOW + 901);
assert.equal(secondConfigurationClaim.state, "claimed", "a configuration-held delivery becomes eligible after its delay");
assert.equal(secondConfigurationClaim.delivery.attemptCount, 8, "the next held claim reaches the boundary again without exceeding it");
assert.equal(
  (await retryNotificationOutboxDelivery(db, configurationHoldId, NOW + 902, {
    leaseToken: secondConfigurationClaim.delivery.leaseToken,
    delaySeconds: 900,
    hold: "configuration",
    error: "Web Push configuration is unavailable.",
  })).state,
  "pending",
  "repeated configuration holds remain recoverable rather than consuming the retry cap",
);
configurationHoldState = await getNotificationOutboxDeliveryState(db, configurationHoldId);
assert.equal(configurationHoldState.attemptCount, 7, "repeated configuration holds preserve the prior genuine-attempt count");

const cappedTransient = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:transient-retry-cap",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Transient retry cap" },
  now: NOW,
});
const cappedTransientId = cappedTransient.createdIds[0];
await markNotificationOutboxQueued(db, cappedTransientId, NOW);
db.raw.prepare("UPDATE notification_outbox SET attempt_count = 7 WHERE id = ?").run(cappedTransientId);
const cappedTransientClaim = await claimNotificationOutboxDelivery(db, cappedTransientId, NOW);
assert.equal(cappedTransientClaim.state, "claimed");
assert.equal(
  (await retryNotificationOutboxDelivery(db, cappedTransientId, NOW + 1, {
    leaseToken: cappedTransientClaim.delivery.leaseToken,
    delaySeconds: 30,
    error: "Temporary push provider failure.",
  })).state,
  "dead",
  "ordinary transient retries retain the durable retry cap",
);

db.raw.prepare(
  `INSERT INTO quiz_assignments
    (id, team_id, title, items_json, question_types_json, custom_questions_json, quiz_mode, required_score, status, created_at, updated_at)
   VALUES (?, ?, ?, ?, '[]', '[]', 'quick', 0, 'published', ?, ?)`,
).run("homework-1", "team-a", "Homework", "[]", NOW, NOW);
db.raw.prepare(
  "INSERT INTO quiz_assignment_recipients (assignment_id, user_id, assigned_at) VALUES (?, ?, ?)",
).run("homework-1", "active-player", NOW);
const homework = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "homework-1:assigned",
  deliveryKind: "quiz_homework",
  homeworkAssignmentId: "homework-1",
  recipientUserIds: ["active-player"],
  notification: { type: "quiz_homework", title: "Homework: Install" },
  now: NOW,
});
const homeworkId = homework.createdIds[0];
const assignedReceipt = db.raw.prepare(
  "SELECT assignment_id, user_id, event_type, notification_outbox_id FROM quiz_assignment_delivery_events WHERE notification_outbox_id = ?",
).get(homeworkId);
assert.equal(assignedReceipt.assignment_id, "homework-1", "new homework outbox writes its assignment receipt atomically");
assert.equal(assignedReceipt.user_id, "active-player");
assert.equal(assignedReceipt.event_type, "assigned");
assert.equal(assignedReceipt.notification_outbox_id, homeworkId, "homework receipt is keyed by the durable outbox id");
await markNotificationOutboxQueued(db, homeworkId, NOW);
db.raw.prepare("UPDATE quiz_assignments SET status = 'archived' WHERE id = 'homework-1'").run();
assert.equal(
  (await claimNotificationOutboxDelivery(db, homeworkId, NOW + 1)).state,
  "cancelled",
  "delivery-time homework revalidation cancels archived or unassigned work",
);
assert.equal(db.raw.prepare("SELECT state FROM notification_outbox WHERE id = ?").get(homeworkId).state, "cancelled");
assert.equal(db.raw.prepare("SELECT COUNT(*) AS count FROM notifications WHERE id = ?").get(homeworkId).count, 0, "cancelled stale homework removes its bell entry");

db.raw.prepare(
  `INSERT INTO quiz_assignments
    (id, team_id, title, items_json, question_types_json, custom_questions_json, quiz_mode, required_score, status, created_at, updated_at)
   VALUES (?, ?, ?, ?, '[]', '[]', 'quick', 0, 'published', ?, ?)`,
).run("homework-2", "team-a", "Reminder homework", "[]", NOW, NOW);
db.raw.prepare("UPDATE quiz_assignments SET verification_mode = 'verified' WHERE id = 'homework-2'").run();
db.raw.prepare(
  "INSERT INTO quiz_assignment_recipients (assignment_id, user_id, assigned_at, notification_count) VALUES (?, ?, ?, 1)",
).run("homework-2", "active-player", NOW);
const reminder = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "homework-2:reminder:one",
  deliveryKind: "quiz_homework",
  homeworkAssignmentId: "homework-2",
  homeworkDeliveryEventType: "reminded",
  recipientUserIds: ["active-player"],
  notification: { type: "quiz_homework", title: "Reminder: Homework" },
  now: NOW + 2,
});
const reminderId = reminder.createdIds[0];
assert.equal(
  db.raw.prepare("SELECT notification_count FROM quiz_assignment_recipients WHERE assignment_id = 'homework-2' AND user_id = 'active-player'").get().notification_count,
  2,
  "a newly inserted reminder receipt increments the recipient count once",
);
const reminderReplay = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "homework-2:reminder:one",
  deliveryKind: "quiz_homework",
  homeworkAssignmentId: "homework-2",
  homeworkDeliveryEventType: "reminded",
  recipientUserIds: ["active-player"],
  notification: { type: "quiz_homework", title: "Replay must not count again" },
  now: NOW + 3,
});
assert.deepEqual(reminderReplay.existingIds, [reminderId], "duplicate reminder event returns the first durable outbox row");
assert.equal(
  db.raw.prepare("SELECT notification_count FROM quiz_assignment_recipients WHERE assignment_id = 'homework-2' AND user_id = 'active-player'").get().notification_count,
  2,
  "duplicate reminder event cannot increment the recipient count again",
);
assert.equal(
  db.raw.prepare("SELECT COUNT(*) AS count FROM quiz_assignment_delivery_events WHERE notification_outbox_id = ?").get(reminderId).count,
  1,
  "outbox-keyed unique receipt prevents duplicate reminder events",
);
db.raw.prepare("UPDATE quiz_assignment_recipients SET verified_completed_at = ? WHERE assignment_id = 'homework-2'").run(NOW + 4);
assert.equal((await claimNotificationOutboxDelivery(db, reminderId, NOW + 5)).state, "cancelled",
  "a pending reminder is cancelled if the player has since completed the homework");
assert.equal(db.raw.prepare("SELECT COUNT(*) AS count FROM notifications WHERE id = ?").get(reminderId).count, 0,
  "cancelling a stale reminder clears the inbox copy");

db.raw.prepare(
  `INSERT INTO quiz_assignments
    (id, team_id, title, items_json, question_types_json, custom_questions_json, quiz_mode, required_score, status, created_at, updated_at)
   VALUES (?, ?, ?, ?, '[]', '[]', 'quick', 0, 'published', ?, ?)`,
).run("homework-3", "team-a", "Deletion homework", "[]", NOW, NOW);
db.raw.prepare(
  "INSERT INTO quiz_assignment_recipients (assignment_id, user_id, assigned_at) VALUES (?, ?, ?)",
).run("homework-3", "active-player", NOW);
const deletedHomework = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "homework-3:assigned",
  deliveryKind: "quiz_homework",
  homeworkAssignmentId: "homework-3",
  recipientUserIds: ["active-player"],
  notification: { type: "quiz_homework", title: "Deleted homework" },
  now: NOW,
});
const deletedHomeworkId = deletedHomework.createdIds[0];
db.raw.prepare("DELETE FROM quiz_assignments WHERE id = 'homework-3'").run();
assert.equal(db.raw.prepare("SELECT COUNT(*) AS count FROM notification_outbox WHERE id = ?").get(deletedHomeworkId).count, 0, "assignment deletion cascades its durable outbox row");
assert.equal(db.raw.prepare("SELECT COUNT(*) AS count FROM notifications WHERE id = ?").get(deletedHomeworkId).count, 0, "outbox deletion trigger removes the stale deleted-homework bell record");

const stranded = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:stranded-lease",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Stranded lease" },
  now: NOW,
});
const strandedId = stranded.createdIds[0];
await markNotificationOutboxQueued(db, strandedId, NOW);
const strandedClaim = await claimNotificationOutboxDelivery(db, strandedId, NOW);
assert.equal(strandedClaim.state, "claimed");
const dueIds = await findDueNotificationOutboxIds(db, NOW + 121, 10);
assert.ok(dueIds.includes(strandedId), "expired leases become repairable opaque Queue ids");
assert.equal((await getNotificationOutboxDeliveryState(db, strandedId)).state, "pending", "repair scan returns abandoned work to pending");
assert.equal(
  (await cancelNotificationOutboxDelivery(db, strandedId, NOW + 121, "test_cancel")).state,
  "cancelled",
  "a non-claimed pending delivery can be cancelled safely",
);

const exhausted = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:expired-attempt-limit",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Expired retry cap" },
  now: NOW,
});
const exhaustedId = exhausted.createdIds[0];
await markNotificationOutboxQueued(db, exhaustedId, NOW);
assert.equal((await claimNotificationOutboxDelivery(db, exhaustedId, NOW)).state, "claimed");
db.raw.prepare(
  "UPDATE notification_outbox SET attempt_count = 8, lease_expires_at = ? WHERE id = ?",
).run(NOW + 1, exhaustedId);
const dueAfterAttemptLimit = await findDueNotificationOutboxIds(db, NOW + 2, 20);
assert.equal(dueAfterAttemptLimit.includes(exhaustedId), false, "expired rows at the durable retry cap are not re-enqueued forever");
assert.equal((await getNotificationOutboxDeliveryState(db, exhaustedId)).state, "dead", "expired retry-cap rows become terminal");

const staleQueued = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:stale-queue-publication",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Stale queue publication" },
  now: NOW,
});
const staleQueuedId = staleQueued.createdIds[0];
await markNotificationOutboxQueued(db, staleQueuedId, NOW);
assert.ok(
  (await findDueNotificationOutboxIds(db, NOW + 301, 10)).includes(staleQueuedId),
  "an unclaimed Queue publication is eventually repairable",
);
assert.equal(
  (await markNotificationOutboxQueued(db, staleQueuedId, NOW + 301)).queued,
  true,
  "a successful repair publication refreshes its queued timestamp",
);
assert.equal(
  (await findDueNotificationOutboxIds(db, NOW + 302, 10)).includes(staleQueuedId),
  false,
  "refreshed queued work is not needlessly replayed on the next sweep",
);

const expiredIneligible = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:expired-ineligible-lease",
  deliveryKind: "team_broadcast",
  recipientUserIds: ["active-player"],
  notification: { type: "team_update", title: "Expired ineligible lease" },
  now: NOW,
});
const expiredIneligibleId = expiredIneligible.createdIds[0];
await markNotificationOutboxQueued(db, expiredIneligibleId, NOW);
assert.equal((await claimNotificationOutboxDelivery(db, expiredIneligibleId, NOW)).state, "claimed");
db.raw.prepare("UPDATE users SET status = 'disabled' WHERE id = 'active-player'").run();
assert.equal(
  (await claimNotificationOutboxDelivery(db, expiredIneligibleId, NOW + 121)).state,
  "cancelled",
  "an expired lease with a newly ineligible recipient is cancelled instead of looping forever",
);
assert.equal(
  db.raw.prepare("SELECT state FROM notification_outbox WHERE id = ?").get(expiredIneligibleId).state,
  "cancelled",
  "expired ineligible lease transition is persisted",
);

const highFanoutRecipientIds = [];
for (let index = 0; index < 500; index += 1) {
  const id = `fanout-player-${index}`;
  seedUser(id);
  highFanoutRecipientIds.push(id);
}
db.calls.length = 0;
const highFanout = await createNotificationOutboxDeliveries(db, {
  teamId: "team-a",
  eventKey: "team-update:five-hundred-set-based",
  deliveryKind: "team_broadcast",
  recipientUserIds: highFanoutRecipientIds,
  notification: { type: "team_update", title: "500 player set-based fanout" },
  now: NOW,
});
assert.equal(highFanout.createdIds.length, 500, "set-based core fanout persists every eligible player intent");
assert.equal(
  db.calls.length,
  4,
  "a 500-player core fanout uses scope insert, set-based insert, scope read, and result read rather than per-player D1 queries",
);
assert.ok(
  db.calls.every((call) => call.values.length <= 100),
  "every set-based core statement remains below D1's 100-bound-parameter ceiling",
);
assert.ok(
  db.calls.some((call) => call.sql.includes("json_each(?)")),
  "large fanout uses SQLite json_each over one bounded JSON parameter",
);

// Durable question-to-reply workflow. Exercise the real write and audience
// helpers against all migrations, without touching any push provider.
seedUser("question-player");
seedUser("teammate-player");
seedUser("discussion-admin", { role: "admin" });
seedUser("eligible-coach", { role: "coach" });
seedUser("restricted-coach", { role: "coach" });
seedUser("disabled-coach", { role: "coach", status: "disabled" });
seedUser("other-team-coach", { role: "coach", teamId: "team-b" });
db.raw.prepare("INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES (?, ?, ?)")
  .run("eligible-coach", "team-a", '["feature:questions","feature:comments"]');
db.raw.prepare("INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES (?, ?, ?)")
  .run("restricted-coach", "team-a", '["feature:comments"]');
const threadId = "discussion-thread";
const playId = "11::Trips::Swing";
db.raw.prepare("INSERT INTO play_threads (id, team_id, play_id) VALUES (?, ?, ?)")
  .run(threadId, "team-a", playId);

const questionInput = {
  threadId,
  authorId: "question-player",
  postType: "question",
  body: "Which route should I take against quarters?",
  clientPostId: crypto.randomUUID(),
};
db.raw.exec(`CREATE TRIGGER force_discussion_marker_failure
  BEFORE INSERT ON discussion_notification_events BEGIN
    SELECT RAISE(ABORT, 'forced marker failure');
  END;`);
await assert.rejects(createPost(db, questionInput), /forced marker failure/);
assert.equal(
  db.raw.prepare("SELECT COUNT(*) AS count FROM discussion_posts WHERE id = ?").get(questionInput.clientPostId).count,
  0,
  "the post rolls back if its durable notification marker cannot commit",
);
db.raw.exec("DROP TRIGGER force_discussion_marker_failure;");
const questionResults = await Promise.all([createPost(db, questionInput), createPost(db, questionInput)]);
const [question] = questionResults;
assert.equal(questionResults.filter((result) => result._idempotent).length, 1, "concurrent retry recovers one committed question");
const questionKey = `discussion:posted:${question.id}`;
assert.deepEqual(await getPendingDiscussionNotificationEvents(db, { postId: question.id }), [questionKey]);
const questionIds = await reconcileDiscussionNotificationEvent(db, questionKey);
assert.equal(questionIds.length, 2, "only eligible active staff in the current team get the question");
assert.deepEqual(
  db.raw.prepare("SELECT recipient_user_id FROM notification_outbox WHERE event_key = ? ORDER BY recipient_user_id")
    .all(questionKey).map((row) => row.recipient_user_id),
  ["discussion-admin", "eligible-coach"],
);
const questionAlert = () => db.raw.prepare("SELECT title, body, deep_link FROM notifications WHERE id = ?").get(questionIds[0]);
assert.equal(questionAlert().deep_link, `play:${encodeURIComponent(playId)}?post=${question.id}`);
assert.doesNotMatch(JSON.stringify(questionAlert()), /quarters/);
assert.deepEqual(await reconcileDiscussionNotificationEvent(db, questionKey), questionIds, "event replay reuses both recipient outbox IDs");

const state = () => db.raw.prepare("SELECT question_state FROM discussion_posts WHERE id = ?").get(question.id).question_state;
const clarification = await createPost(db, {
  threadId,
  authorId: "eligible-coach",
  postType: "coach_clarification",
  parentPostId: question.id,
  body: "Which coverage look did you see?",
});
assert.equal(clarification.post_type, "coach_clarification");
assert.equal(state(), "open", "clarifications leave a question waiting for an answer");
const heldReply = await createPost(db, {
  threadId,
  authorId: "eligible-coach",
  postType: "comment",
  parentPostId: question.id,
  body: "Use the outside route in zebra coverage.",
  moderationOpts: { extraBlocked: [{ re: /zebra/, category: "profanity", severity: 2 }] },
});
assert.equal(heldReply.moderation_status, "pending_review");
assert.equal(state(), "open", "a moderation-held reply does not answer the question");
assert.deepEqual(await getPendingDiscussionNotificationEvents(db, { postId: heldReply.id }), []);
const approval = await moderatePostAction(db, "team-a", heldReply.id, "edit_approve", null, "discussion-admin", {
  editedBody: "Use the outside route in quarters coverage.",
});
assert.equal(approval.newStatus, "approved");
assert.equal(state(), "answered", "approving a direct staff reply updates question state");
const [replyKey] = await getPendingDiscussionNotificationEvents(db, { postId: heldReply.id });
const [replyId] = await reconcileDiscussionNotificationEvent(db, replyKey);
const replyAlert = db.raw.prepare("SELECT user_id, type, deep_link FROM notifications WHERE id = ?").get(replyId);
assert.equal(replyAlert.user_id, "question-player");
assert.equal(replyAlert.type, "coach_reply");
assert.equal(replyAlert.deep_link, `play:${encodeURIComponent(playId)}?post=${heldReply.id}`, "reply alert points to the actual approved coach reply");
db.raw.prepare("UPDATE users SET team_id = 'team-b' WHERE id = 'question-player'").run();
assert.deepEqual(await claimNotificationOutboxDelivery(db, replyId), { state: "cancelled" }, "a reassigned player is ineligible before push");
db.raw.prepare("UPDATE users SET team_id = 'team-a' WHERE id = 'question-player'").run();

const coach = { role: "coach", d1UserId: "eligible-coach", managedCoach: true, permissions: ["feature:questions", "feature:comments"] };
await setQuestionState(db, "team-a", question.id, "resolved", coach);
await setQuestionState(db, "team-a", question.id, "resolved", coach);
const resolvedKeys = await getPendingDiscussionNotificationEvents(db, { postId: question.id });
assert.equal(resolvedKeys.length, 1, "repeated resolution posts one notification event");
const [resolvedId] = await reconcileDiscussionNotificationEvent(db, resolvedKeys[0]);
const claimedResolution = await claimNotificationOutboxDelivery(db, resolvedId);
assert.equal(claimedResolution.state, "claimed", "a valid discussion delivery claims through the shared Worker path");
assert.equal(claimedResolution.delivery.notification.type, "question_resolved");

assert.equal(canModerateDiscussions(coach), false, "collaboration alone does not open the private review queue");
assert.equal(canModerateDiscussions({ ...coach, permissions: [...coach.permissions, "feature:edit_workspace"] }), true);
assert.equal(canModerateDiscussions({ role: "admin" }), true);
assert.equal(canModerateDiscussions({ role: "player" }), false);
const blockedFixtures = await Promise.all(["zebra alpha", "zebra bravo"].map((body) => createPost(db, {
  threadId,
  authorId: "question-player",
  postType: "comment",
  body,
  moderationOpts: { extraBlocked: [{ re: /zebra/, category: "custom", severity: 4 }] },
})));
const [flagged] = blockedFixtures;
assert.ok(blockedFixtures.every((post) => post.moderation_status === "blocked"));
db.raw.prepare(`INSERT INTO moderation_actions (id, post_id, user_id, action, reason, created_at)
  VALUES (?, ?, 'question-player', 'auto_block', 'Duplicate historical flag', ?)`).run(crypto.randomUUID(), flagged.id, NOW);
assert.equal(await countPendingModerationPosts(db, "team-a"), 2, "duplicate auto flags count one post each");
const [firstReview] = await getPendingPosts(db, "team-a", { limit: 1 });
const [secondReview] = await getPendingPosts(db, "team-a", { limit: 1, cursor: { at: firstReview.created_at, id: firstReview.id } });
assert.notEqual(firstReview.id, secondReview.id, "review cursor advances even at the same timestamp");
assert.deepEqual(await getPendingPosts(db, "team-b", { postId: flagged.id }), [], "a moderation deep link stays within its team");
for (const action of ["warn", "mute", "lock_thread"]) {
  const outcome = await moderatePostAction(db, "team-a", flagged.id, action, "Staff action", "discussion-admin");
  assert.equal(outcome.newStatus, "blocked", `${action} leaves the post hidden`);
  assert.equal(outcome.reviewPending, true, `${action} leaves the review open`);
  if (action === "lock_thread") assert.equal(outcome.threadLocked, true);
}
assert.equal(await countPendingModerationPosts(db, "team-a"), 2);
assert.deepEqual(await getPendingDiscussionNotificationEvents(db, { postId: flagged.id }), [], "hidden staff actions emit no public message event");
const rejected = await moderatePostAction(db, "team-a", flagged.id, "reject", "Reviewed", "discussion-admin");
assert.equal(rejected.reviewPending, false);
assert.equal(await countPendingModerationPosts(db, "team-a"), 1);
const [reviewed] = await getPendingPosts(db, "team-a", { postId: flagged.id });
assert.equal(reviewed.moderation_status, "blocked");
assert.equal(reviewed.review_pending, 0, "a deep link can still display the completed review receipt");

const announcementId = "4dcedccf-2b1a-43d7-b139-13850f58be81";
const anotherAnnouncementId = "4dcedccf-2b1a-43d7-b139-13850f58be82";
seedUser("announcement-player");
const announcement = await saveTeamAnnouncement(db, { teamId: "team-a", id: announcementId, body: "Meet on the field at 4." });
const retry = await saveTeamAnnouncement(db, { teamId: "team-a", id: announcementId, body: "A different note." });
assert.equal(retry.body, announcement.body, "an ambiguous retry cannot replace an announcement");
assert.equal(await getTeamAnnouncement(db, "team-b", announcementId), null);
await dispatchTeamAnnouncement(db, announcement);
await dispatchTeamAnnouncement(db, announcement);
await saveTeamAnnouncement(db, { teamId: "team-a", id: anotherAnnouncementId, body: "Bring both jerseys." });
assert.ok((await reconcilePendingTeamAnnouncements(db)).length, "a persisted announcement gets an inbox entry after interrupted fan-out");
const playerAnnouncements = db.raw.prepare(`SELECT body, deep_link FROM notifications
  WHERE user_id = 'announcement-player' AND type = 'team_announcement' ORDER BY deep_link`).all();
assert.deepEqual(playerAnnouncements.map((row) => ({ ...row })), [
  { body: "Meet on the field at 4.", deep_link: `announcement:${announcementId}` },
  { body: "Bring both jerseys.", deep_link: `announcement:${anotherAnnouncementId}` },
]);
assert.equal(db.raw.prepare(`SELECT COUNT(*) AS count FROM notifications WHERE type = 'team_announcement'
  AND user_id IN ('inactive-player', 'other-team-player', 'eligible-coach')`).get().count, 0);

const queuedAnnouncementId = "4dcedccf-2b1a-43d7-b139-13850f58be83";
let releaseAnnouncementDispatch;
const announcementDispatchGate = new Promise((resolve) => { releaseAnnouncementDispatch = resolve; });
const dispatchBlockedDb = {
  ...db,
  prepare(sql) {
    const statement = db.prepare(sql);
    if (!/SELECT id FROM users\s+WHERE team_id = \? AND role = 'player'/.test(sql)) return statement;
    return { bind(...values) {
      const bound = statement.bind(...values);
      return { ...bound, async all() { await announcementDispatchGate; return bound.all(); } };
    } };
  },
};
const announcementEnv = { DB: dispatchBlockedDb, AUTH_SESSION_SECRET: "tests-announcement-session-key" };
const adminSession = await createSessionCookie({
  username: "discussion-admin@example.test", label: "Admin", role: "admin", d1: true, d1_user_id: "discussion-admin",
}, announcementEnv);
const invalidAnnouncementId = crypto.randomUUID();
const invalidAnnouncement = await postAnnouncement({
  env: announcementEnv,
  request: new Request("https://test.example/api/announcements", {
    method: "POST",
    headers: { Cookie: adminSession.split(";")[0], "Content-Type": "application/json" },
    body: JSON.stringify({ id: invalidAnnouncementId, teamId: "team-a", actor: "discussion-admin", body: "Clipboard\0message" }),
  }),
  waitUntil: () => assert.fail("invalid announcement must never dispatch"),
});
assert.equal(invalidAnnouncement.status, 422);
assert.equal(await getTeamAnnouncement(db, "team-a", invalidAnnouncementId), null);
const playerSession = await createSessionCookie({
  username: "announcement-player@example.test", label: "Player", role: "player", d1: true, d1_user_id: "announcement-player",
}, announcementEnv);
const announcementWork = [];
const announcementRequest = postAnnouncement({
  env: announcementEnv,
  request: new Request("https://test.example/api/announcements", {
    method: "POST",
    headers: { Cookie: adminSession.split(";")[0], "Content-Type": "application/json" },
    body: JSON.stringify({ id: queuedAnnouncementId, teamId: "team-a", actor: "discussion-admin", body: "Review the first two calls." }),
  }),
  waitUntil: (promise) => announcementWork.push(promise),
});
let announcementTimeout;
try {
  const receipt = await Promise.race([announcementRequest, new Promise((_, reject) => {
    announcementTimeout = setTimeout(() => reject(new Error("Announcement receipt waited for dispatch")), 1000);
  })]);
  assert.equal(receipt.status, 201);
  assert.equal((await receipt.json()).announcement.published, false);
  assert.equal((await getTeamAnnouncement(db, "team-a", queuedAnnouncementId)).processed_at, null);
  assert.equal(announcementWork.length, 1);
} finally {
  releaseAnnouncementDispatch();
  clearTimeout(announcementTimeout);
}
await Promise.all(announcementWork);
assert.ok((await getTeamAnnouncement(db, "team-a", queuedAnnouncementId)).processed_at);

for (let index = 1; index <= 20; index++) {
  const id = `00bed8b2-a955-4948-8ca6-${String(index).padStart(12, "0")}`;
  db.raw.prepare("INSERT INTO team_announcements (team_id,id,body,created_at) VALUES ('team-a',?,?,?)")
    .run(id, "Earlier post", NOW);
}
await saveTeamAnnouncement(db, { teamId: "team-b", id: crypto.randomUUID(), body: "Different team" });
const readAnnouncementRoute = (query, cookie = adminSession) => readAnnouncements({
  env: announcementEnv,
  request: new Request(`https://test.example/api/announcements?${query}`, { headers: { Cookie: cookie.split(";")[0] } }),
});
assert.equal((await readAnnouncementRoute("history=1", playerSession)).status, 403);
assert.equal((await readAnnouncementRoute(`id=${queuedAnnouncementId}`, playerSession)).status, 200);
const newestHistory = await (await readAnnouncementRoute("history=1")).json();
const earlierHistory = await (await readAnnouncementRoute(`history=1&before=${encodeURIComponent(newestHistory.nextCursor)}`)).json();
assert.equal(newestHistory.announcements[0].id, queuedAnnouncementId);
assert.equal(newestHistory.announcements[0].published, true);
assert.equal(newestHistory.announcements[0].noRecipients, false);
assert.equal(new Set([...newestHistory.announcements, ...earlierHistory.announcements].map((entry) => entry.id)).size, 23);
assert.equal(earlierHistory.nextCursor, null);

db.raw.prepare("INSERT INTO teams (id,name,created_at,updated_at) VALUES (?,?,?,?)").run("team-empty", "Empty team", NOW, NOW);
seedUser("empty-admin", { teamId: "team-empty", role: "admin" });
const emptyAdminSession = await createSessionCookie({
  username: "empty-admin@example.test", label: "Admin", role: "admin", d1: true, d1_user_id: "empty-admin",
}, announcementEnv);
const noAudience = await saveTeamAnnouncement(db, { teamId: "team-empty", id: crypto.randomUUID(), body: "Season starts soon." });
await dispatchTeamAnnouncement(db, noAudience);
const emptyHistory = await (await readAnnouncementRoute("history=1", emptyAdminSession)).json();
assert.deepEqual(emptyHistory.announcements.map(({ id, published, noRecipients }) => ({ id, published, noRecipients })), [
  { id: noAudience.id, published: true, noRecipients: true },
]);

db.raw.close();
console.log("notification outbox contract: atomic intents, opaque Queue payloads, leases, retries, and delivery revalidation verified");
