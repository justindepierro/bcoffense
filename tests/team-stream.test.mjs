import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { getNotifications } from "../functions/_lib/d1-notifications.js";
import { PLAYER_RELEASE_SCHEMA } from "../functions/_lib/player-release.js";
import { claimNotificationOutboxDelivery, getNotificationOutboxDeliveryState, recheckTeamStreamReminderDelivery } from "../functions/_lib/notification-outbox.js";
import { dispatchDueTeamStreamReminders } from "../functions/_lib/team-stream-reminder-delivery.js";
import { reconcileTeamStreamNotificationEvent } from "../functions/_lib/team-stream-notification-events.js";
import { publishDueTeamStreamPosts } from "../functions/_lib/team-stream-schedule.js";
import { commitWorkspaceAndPlayerRelease } from "../functions/_lib/workspace-revisions.js";
import { onRequestGet, onRequestPost } from "../functions/api/team-stream.js";
import { onRequestGet as getTeamCalendar } from "../functions/api/team-calendar.js";
import * as eventRsvp from "../functions/api/team-event-rsvp.js";
import * as playReview from "../functions/api/team-play-review.js";
import * as poll from "../functions/api/team-poll.js";
import * as postAcknowledgment from "../functions/api/team-post-acknowledgment.js";
import * as reminders from "../functions/api/team-stream-reminders.js";
import { onRequest as getModerationQueue } from "../functions/api/moderation/queue.js";

const migrationDir = new URL("../migrations/", import.meta.url);
const followThroughEndpoints = {
  "team-event-rsvp": eventRsvp,
  "team-play-review": playReview,
  "team-poll": poll,
  "team-post-acknowledgment": postAcknowledgment,
  "team-stream-reminders": reminders,
};

async function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(await readFile(new URL(name, migrationDir), "utf8"));
  }
  sqlite.exec(`INSERT INTO teams(id, name) VALUES ('team-a', 'A'), ('team-b', 'B');
    INSERT INTO users(id, email, display_name, role, team_id) VALUES
      ('coach-a', 'ca@example.test', 'Coach A', 'coach', 'team-a'),
      ('admin-a', 'aa@example.test', 'Admin A', 'admin', 'team-a'),
      ('admin-b', 'ab@example.test', 'Admin B', 'admin', 'team-b'),
      ('coach-a-other', 'cao@example.test', 'Coach Other', 'coach', 'team-a'),
      ('coach-a-default', 'cad@example.test', 'Coach Default', 'coach', 'team-a'),
      ('player-a', 'pa@example.test', 'Player A', 'player', 'team-a'),
      ('player-a-other', 'pao@example.test', 'Player Other', 'player', 'team-a'),
      ('player-b', 'pb@example.test', 'Player B', 'player', 'team-b');
    INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES
      ('coach-a', 'team-a', '["feature:publish_team", "feature:comments", "feature:questions", "feature:edit_workspace"]'),
      ('coach-a-other', 'team-a', '["feature:edit_workspace"]');`);
  const objects = new Map();
  let beforeInsert;
  let beforeMessage;
  let beforePin;
  let beforeEdit;
  let beforeSave;
  const env = {
    AUTH_SESSION_SECRET: "team-stream-route-contract-test-only",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql,
          args,
          async first() {
            if (beforeInsert && sql.startsWith("INSERT INTO team_stream_posts")) {
              const pause = beforeInsert;
              beforeInsert = null;
              await pause();
            }
            if (beforeMessage && sql.startsWith("INSERT INTO team_stream_messages")) {
              const pause = beforeMessage;
              beforeMessage = null;
              await pause();
            }
            if (beforePin && sql.startsWith("INSERT INTO team_stream_pins")) {
              const pause = beforePin;
              beforePin = null;
              await pause();
            }
            if (beforeEdit && sql.startsWith("UPDATE team_stream_posts")) {
              const pause = beforeEdit;
              beforeEdit = null;
              await pause();
            }
            return sqlite.prepare(sql).get(...args) ?? null;
          },
          all: async () => ({ success: true, results: sqlite.prepare(sql).all(...args) }),
          async run() {
            if (beforeSave && sql.startsWith("INSERT INTO team_stream_saved_posts")) {
              const pause = beforeSave;
              beforeSave = null;
              await pause();
            }
            return { success: true, meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
          },
        }) };
      },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          const results = statements.map(({ sql, args }) => {
            const statement = sqlite.prepare(sql);
            if (statement.columns().length) return { success: true, results: statement.all(...args) };
            return { success: true, meta: { changes: Number(statement.run(...args).changes) } };
          });
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    },
    CLIPS: {
      async head(key) { return objects.get(key) || null; },
      async get(key) { return objects.get(key) || null; },
      async put(key, payload, options) {
        const bytes = new Uint8Array(payload);
        const object = { size: bytes.length, customMetadata: options.customMetadata, text: async () => new TextDecoder().decode(bytes) };
        objects.set(key, object);
        return object;
      },
    },
  };
  const cookies = new Map();
  for (const row of sqlite.prepare("SELECT id, email, display_name, role FROM users").all()) {
    const cookie = await createSessionCookie({ username: row.email, label: row.display_name, role: row.role, d1: true, d1_user_id: row.id }, env);
    cookies.set(row.id, cookie.split(";")[0]);
  }

  async function call(user, query = "", form = null, extraHeaders = {}, endpoint = "team-stream") {
    const request = new Request(`https://bcoffense.test/api/${endpoint}${query}`, {
      method: form ? "POST" : "GET",
      headers: { Cookie: cookies.get(user), "Content-Type": "application/json", Accept: "application/json", ...extraHeaders },
      body: form ? JSON.stringify(form) : undefined,
    });
    const context = { request, env, data: {} };
    context.next = () => {
      if (endpoint === "moderation/queue") return getModerationQueue(context);
      if (endpoint === "team-calendar") return getTeamCalendar(context);
      const followThrough = followThroughEndpoints[endpoint];
      if (followThrough) return form ? followThrough.onRequestPost(context) : followThrough.onRequestGet(context);
      return form ? onRequestPost(context) : onRequestGet(context);
    };
    const response = await middleware(context);
    const contentType = response.headers.get("Content-Type") || "";
    const body = contentType.includes("application/json") ? await response.json() : await response.text();
    return { status: response.status, headers: response.headers, body };
  }

  async function release(team, revisionLabel, basePlays, scripts, previous = null, teamRoster = undefined) {
    return commitWorkspaceAndPlayerRelease(env, env.CLIPS, {
      teamId: team, expectedWorkspaceRevision: previous?.workspace.revision || "",
      workspacePayload: JSON.stringify({ revisionLabel, teamRoster }),
      playerReleasePayload: JSON.stringify({
        schema: PLAYER_RELEASE_SCHEMA, release: { teamId: team, revision: "e".repeat(64) },
        playbook: basePlays, scripts,
        media: {
          diagramMediaIds: basePlays.filter((play) => !play.fixturePrivate).map((play) => play.mediaId),
          diagrams: [{ mediaId: "play:a", version: "diagram-v1" }], clipSigs: [],
        },
      }),
    });
  }
  return { env, sqlite, call, release, beforeInsert(callback) { beforeInsert = callback; }, beforePin(callback) { beforePin = callback; },
    beforeMessage(callback) { beforeMessage = callback; },
    beforeEdit(callback) { beforeEdit = callback; }, beforeSave(callback) { beforeSave = callback; } };
}

const buck = { mediaId: "play:a", play: "Buck Sweep", formation: "Gun", type: "Run" };
const verts = { mediaId: "play:b", play: "Verts", formation: "Doubles", type: "Pass" };
const screen = { mediaId: "play:c", play: "Screen", formation: "Trips", type: "Pass" };
const privatePlay = { mediaId: "play:secret", play: "Private fake", fixturePrivate: true };
const walk = { id: "script-a", name: "Friday Walkthrough", date: "2026-12-04", playerVisible: true, plays: [
  { isSeparator: true }, { ...buck, personnel: "11" }, verts, privatePlay,
] };

function message(overrides = {}) {
  return {
    id: crypto.randomUUID(), expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null, releaseRevision: null,
    body: "A note from coach", playIds: [], mentions: [], ...overrides,
  };
}

function seedPostFile(sqlite, name, type = "application/pdf") {
  const file = { id: crypto.randomUUID(), name, type, size: 2048 };
  sqlite.prepare(`INSERT INTO team_stream_attachments
    (team_id, id, author_key, name, content_type, byte_size, checksum, created_at, ready_at)
    VALUES ('team-a', ?, 'account:coach-a', ?, ?, ?, ?, unixepoch(), unixepoch())`)
    .run(file.id, file.name, file.type, file.size, "d".repeat(64));
  return file;
}

test("Board files work on attachment-only posts, on duplicate drafts and across legacy edits", async (t) => {
  const { call, sqlite } = await fixture(t);
  const photo = seedPostFile(sqlite, "walkthrough.png", "image/png");
  const pdf = seedPostFile(sqlite, "install.pdf");
  const draft = message({ body: undefined, attachments: [{ id: photo.id, name: "untrusted" }, { id: pdf.id }], notifyTeam: true });
  const published = await call("coach-a", "", draft);
  assert.equal(published.status, 201, JSON.stringify(published.body));
  assert.equal(published.body.post.body, "");
  assert.deepEqual(published.body.post.attachments, [photo, pdf]);
  assert.equal((await call("coach-a", "", draft)).status, 201, "identical publishes replay");
  assert.equal((await call("coach-a", "", { ...draft, attachments: [{ id: pdf.id }] })).body.code, "stream_id_conflict");
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM team_stream_notification_events").get().n, 1);
  const visible = await call("player-a", `?post=${draft.id}`);
  assert.deepEqual(visible.body.post.attachments, [photo, pdf]);
  assert.equal((await call("admin-b", `?post=${draft.id}`)).status, 404);

  const duplicated = await call("admin-a", `?post=${draft.id}&duplicate=1`);
  assert.equal(duplicated.status, 200, JSON.stringify(duplicated.body));
  assert.deepEqual(duplicated.body.draft.attachments, [photo, pdf].map((file) => ({ ...file, sourcePostId: draft.id })));
  const copy = message({ expectedActor: "admin-a", attachments: duplicated.body.draft.attachments });
  assert.equal((await call("admin-a", "", { ...copy, attachments: [{ id: photo.id }] })).body.code, "attachment_unavailable");
  assert.equal((await call("admin-a", "", { ...copy, attachments: [{ id: photo.id, sourcePostId: copy.id }] })).body.code, "attachment_unavailable");
  assert.deepEqual((await call("admin-a", "", copy)).body.post.attachments, [photo, pdf]);

  const legacyEdit = message({ action: "edit", id: copy.id, expectedActor: "admin-a", expectedRevision: 0, editId: crypto.randomUUID() });
  const legacyResult = await call("admin-a", "", legacyEdit);
  assert.deepEqual(legacyResult.body.post.attachments, [photo, pdf]);
  assert.equal((await call("admin-a", "", { ...legacyEdit, attachments: [] })).body.code, "stream_id_conflict");
  const removePhoto = { ...legacyEdit, expectedRevision: 1, editId: crypto.randomUUID(), attachments: [{ id: pdf.id }] };
  const edited = await call("admin-a", "", removePhoto);
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.deepEqual(edited.body.post.attachments, [pdf], "an editor can keep files copied from a different author");
  const removed = await call("admin-a", "", { ...removePhoto, expectedRevision: 2, editId: crypto.randomUUID(), attachments: [] });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.post.attachments, undefined);
  const wouldEmpty = { ...legacyEdit, id: draft.id, expectedActor: "coach-a", body: "", attachments: [] };
  assert.equal((await call("coach-a", "", wouldEmpty)).status, 422);
  assert.equal((await call("coach-a", "", message({ attachments: [null] }))).body.code, "stream_invalid_attachment");
  assert.equal((await call("coach-a", "", message({ attachments: [photo, photo] }))).body.code, "stream_invalid_attachment");
  const calendarOnly = message({ event: futurePractice(), postToBulletin: false, attachments: [photo] });
  assert.equal((await call("coach-a", "", calendarOnly)).body.code, "stream_invalid_event");
});

test("Board file copies require an active source association through both publication paths", async (t) => {
  const { call, env, sqlite, beforeInsert } = await fixture(t);
  const pdf = seedPostFile(sqlite, "install.pdf");
  const source = message({ attachments: [pdf] });
  assert.equal((await call("coach-a", "", source)).status, 201);
  const sourceRef = { id: pdf.id, sourcePostId: source.id };
  const scheduled = (fields) => message({ action: "schedule", timeZone: "UTC", publishAt: Math.floor(Date.now() / 1000) + 3600,
    body: "", ...fields });
  const freshUpload = scheduled({ attachments: [{ id: pdf.id }] });
  const fromSource = scheduled({ expectedActor: "admin-a", attachments: [sourceRef] });
  const queue = await call("coach-a", "", freshUpload);
  assert.equal(queue.status, 201, JSON.stringify(queue.body));
  assert.deepEqual((await call("coach-a", "", freshUpload)).body, queue.body);
  assert.equal((await call("admin-a", "", fromSource)).status, 201);
  assert.equal((await call("player-a", `?post=${freshUpload.id}`)).status, 404);
  beforeInsert(async () => {
    const edit = { ...source, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0, attachments: [] };
    assert.equal((await call("coach-a", "", edit)).status, 200);
  });
  const duringChange = await call("admin-a", "", message({ expectedActor: "admin-a", attachments: [sourceRef] }));
  assert.equal(duringChange.body.code, "attachment_unavailable");
  sqlite.exec("UPDATE team_stream_scheduled_posts SET publish_at = unixepoch() - 1");
  const result = await publishDueTeamStreamPosts(env);
  assert.deepEqual(result, { due: 2, published: [{ teamId: "team-a", postId: freshUpload.id }], blocked: 1, deferred: 0 });
  assert.deepEqual((await call("player-a", `?post=${freshUpload.id}`)).body.post.attachments, [pdf]);
  const { items } = (await call("admin-a", "?scheduled=1")).body;
  assert.equal(items[0].id, fromSource.id);
  assert.match(items[0].error, /photo or PDF is no longer available/);
});

function seedTutorial(sqlite, { uid, playId, label, status = "ready", team = "team-a" }) {
  sqlite.prepare(`INSERT INTO team_tutorial_videos (team_id, media_id, stream_uid, label, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, '2026-12-07', '2026-12-07')`).run(team, playId, uid, label, status);
}

async function configureTutorialSigning(env) {
  const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  env.STREAM_SIGNING_KEY_ID = "bulletin-test-key";
  env.STREAM_SIGNING_KEY_JWK = Buffer.from(JSON.stringify(await crypto.subtle.exportKey("jwk", keys.privateKey))).toString("base64");
  env.STREAM_CUSTOMER_CODE = "bulletin-example";
  return keys.publicKey;
}

test("Bulletin Board post tutorials use exact ready released identities and preserve edit replays", async (t) => {
  const { env, call, release, sqlite, beforeInsert, beforeEdit } = await fixture(t);
  const publicKey = await configureTutorialSigning(env);
  const playerRelease = await release("team-a", "clips", [buck, verts, privatePlay], [walk]);
  const releaseRevision = playerRelease.playerRelease.revision;
  const clip = { uid: "buck-ready", playId: buck.mediaId };
  const other = { uid: "verts-ready", playId: verts.mediaId };
  seedTutorial(sqlite, { ...clip, label: "Read the Buck Sweep", team: "team-a" });
  seedTutorial(sqlite, { ...other, label: "Read the safety" });
  seedTutorial(sqlite, { uid: "awaiting-processing", playId: buck.mediaId, label: "Processing", status: "processing" });
  seedTutorial(sqlite, { uid: "private-play-tutorial", playId: privatePlay.mediaId, label: "Private play" });
  seedTutorial(sqlite, { uid: "other-team-tutorial", playId: buck.mediaId, label: "Private team", team: "team-b" });
  assert.equal((await call("player-a", "?tutorials=1")).status, 403);
  assert.equal((await call("coach-a-other", "?tutorials=1")).status, 403);
  const picker = (await call("coach-a-default", "?tutorials=1&q=gun", null,
    { "X-BC-Expected-Actor": "coach-a-default", "X-BC-Expected-Team": "team-a" })).body;
  assert.equal(picker.releaseRevision, releaseRevision);
  const attachment = { ...clip, label: "Read the Buck Sweep", playLabel: "Gun Buck Sweep", available: true };
  assert.deepEqual(picker.tutorials, [attachment]);

  const form = message({ body: "", releaseRevision, tutorials: [{ ...clip, label: "Forged", url: "https://invalid.test/clip" }] });
  for (const bad of [{ ...clip, playId: verts.mediaId }, { ...clip, uid: "awaiting-processing" },
    { uid: "private-play-tutorial", playId: privatePlay.mediaId }, { ...clip, uid: "other-team-tutorial" }]) {
    assert.equal((await call("coach-a", "", { ...form, tutorials: [bad] })).body.code, "stream_invalid_tutorial");
  }
  assert.equal((await call("coach-a", "", { ...form, releaseRevision: "a".repeat(64) })).body.code, "stream_release_changed");
  beforeInsert(() => sqlite.prepare("UPDATE team_tutorial_videos SET status = 'error' WHERE stream_uid = ?").run(clip.uid));
  assert.equal((await call("coach-a", "", form)).body.code, "stream_invalid_tutorial", "the insert fences the ready D1 row");
  sqlite.prepare("UPDATE team_tutorial_videos SET status = 'ready' WHERE stream_uid = ?").run(clip.uid);
  const posted = await call("coach-a", "", form);
  assert.equal(posted.status, 201);
  assert.equal(posted.body.post.body, "");
  assert.deepEqual(posted.body.post.tutorials, [attachment]);
  assert.deepEqual((await call("coach-a", "", form)).body.post, posted.body.post);
  assert.equal((await call("coach-a", "", { ...form, tutorials: [other] })).body.code, "stream_id_conflict");

  const path = `?post=${form.id}&tutorial=${clip.uid}`;
  const playable = await call("player-a", path);
  assert.equal(playable.status, 200);
  assert.match(playable.headers.get("Cache-Control"), /no-store/);
  const [header, payload, signature] = playable.body.token.split(".");
  assert.equal(JSON.parse(Buffer.from(payload, "base64url")).sub, clip.uid);
  assert.ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, Buffer.from(signature, "base64url"),
    new TextEncoder().encode(`${header}.${payload}`)));
  assert.match(playable.body.playback.hls, /^https:\/\/customer-bulletin-example\.cloudflarestream\.com\//);
  assert.equal((await call("coach-a", `?post=${form.id}&tutorial=${other.uid}`)).status, 404);
  assert.equal((await call("player-b", path)).status, 404);
  assert.equal((await call(null, path, null, { Cookie: "" })).status, 401);

  const next = { ...form, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0, body: "Watch the tutorial.", tutorials: [clip, other] };
  beforeEdit(() => sqlite.prepare("UPDATE team_tutorial_videos SET status = 'error' WHERE stream_uid = ?").run(other.uid));
  assert.equal((await call("coach-a", "", next)).body.code, "stream_invalid_tutorial", "the edit fences newly added tutorials");
  await release("team-a", "no Buck", [verts], [], playerRelease);
  assert.equal((await call("coach-a", path)).status, 404, "staff playback from the Bulletin Board uses player release scope");
  assert.equal((await call("player-a", path)).status, 404);
  const { tutorials: ignored, ...preserve } = { ...next, body: "The linked clip may be unavailable." };
  assert.equal((await call("coach-a", "", preserve)).body.post.tutorials[0].available, false);
  assert.equal((await call("coach-a", `?post=${form.id}&edit=1`)).body.post.tutorials[0].uid, clip.uid);
  assert.equal((await call("coach-a", "", form)).body.post.body, preserve.body, "the original publish replay survives edits and withdrawal");
  const clean = { ...preserve, editId: crypto.randomUUID(), expectedRevision: 1, tutorials: [] };
  assert.equal((await call("coach-a", "", clean)).body.post.tutorials, undefined);
  assert.equal((await call("coach-a", "", preserve)).body.appliedRevision, 1, "an omitted array has stable retry identity after a later edit");
});

test("Bulletin Board thread tutorials stay on approved message paths", async (t) => {
  const { env, call, release, sqlite, beforeMessage } = await fixture(t);
  await configureTutorialSigning(env);
  const { playerRelease } = await release("team-a", "tutorial reply", [buck], []);
  const clip = { uid: "reply-video", playId: buck.mediaId };
  seedTutorial(sqlite, { ...clip, label: "First steps" });
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  const feedback = (actor, overrides = {}) => ({ expectedActor: actor, expectedTeamId: "team-a", seasonId: null,
    postId: post.id, id: crypto.randomUUID(), action: "comment", body: "Check the first step.", ...overrides });
  const send = (actor, form) => call(actor, "", form);
  const video = { releaseRevision: playerRelease.revision, tutorials: [clip] };
  assert.equal((await send("player-a", feedback("player-a", video))).body.code, "stream_tutorial_denied");
  assert.equal((await send("coach-a", feedback("coach-a", { ...video, action: "question" }))).body.code, "stream_tutorial_denied");
  const parent = feedback("player-a");
  assert.equal((await send("player-a", parent)).status, 200);
  const reply = feedback("coach-a-default", { ...video, action: "reply", parentId: parent.id, body: "" });
  beforeMessage(() => sqlite.prepare("UPDATE team_tutorial_videos SET status = 'error' WHERE stream_uid = ?").run(clip.uid));
  assert.equal((await send("coach-a-default", reply)).body.code, "stream_invalid_tutorial");
  sqlite.prepare("UPDATE team_tutorial_videos SET status = 'ready' WHERE stream_uid = ?").run(clip.uid);
  const answer = await send("coach-a-default", reply);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.message.body, "");
  assert.equal(answer.body.message.tutorials[0].available, true);
  assert.deepEqual((await send("coach-a-default", reply)).body.message, answer.body.message);
  assert.equal((await send("coach-a-default", { ...reply, tutorials: [], body: "Different reply" })).body.code, "stream_id_conflict");

  const threadPath = `?post=${post.id}&thread=1`;
  const thread = (await call("player-a", threadPath)).body.thread;
  assert.equal(thread.canAttachTutorial, false);
  assert.equal(thread.messages.find(({ id }) => id === reply.id).tutorials[0].uid, clip.uid);
  const path = `?post=${post.id}&tutorial=${clip.uid}&message=${reply.id}`;
  assert.equal((await call("player-a", path)).status, 200);
  assert.equal((await call("player-a", `?post=${post.id}&tutorial=${clip.uid}`)).status, 404);
  assert.equal((await call("player-b", path)).status, 404);
  sqlite.prepare("UPDATE team_stream_messages SET moderation_status = 'pending_review' WHERE id = ?").run(reply.id);
  const ownThread = (await call("coach-a-default", threadPath)).body.thread;
  assert.equal(ownThread.canAttachTutorial, true);
  assert.equal(ownThread.messages.find(({ id }) => id === reply.id).tutorials, undefined);
  assert.equal((await call("coach-a-default", path)).status, 404);
  sqlite.prepare("UPDATE team_stream_messages SET moderation_status = 'approved' WHERE id = ?").run(reply.id);
  sqlite.prepare("UPDATE team_stream_messages SET moderation_status = 'blocked' WHERE id = ?").run(parent.id);
  assert.equal((await call("coach-a", path)).status, 404, "a hidden parent makes the approved reply unplayable");
  assert.equal((await call("player-a", threadPath)).body.thread.messages.some(({ id }) => id === reply.id), false);
  const hiddenReplay = await send("coach-a-default", reply);
  assert.equal(hiddenReplay.status, 200, "retry still confirms the original message");
  assert.equal(hiddenReplay.body.message.tutorials, undefined, "retry cannot disclose video on a hidden message path");
});

const walkthroughEvent = {
  kind: "practice", title: "Friday walkthrough", date: "2026-11-06", startTime: "15:30",
  endDate: "2026-11-06", endTime: "17:00", timeZone: "America/New_York", location: "Field 2, east gate",
};

function calendarField(body, key) {
  return body.replace(/\r\n[ \t]/g, "").match(new RegExp(`(?:^|\\r\\n)${key}:([^\\r\\n]+)`))?.[1];
}

test("Bulletin Board event calendars are private and keep the latest event attached to its post", async (t) => {
  const { call, sqlite, release } = await fixture(t);
  const released = await release("team-a", "practice event", [buck, verts], [walk]);
  const event = { ...walkthroughEvent, title: "Friday, offense; walkthrough", location: "Field 2, east gate\\North\nBuses at Gate 3", practiceId: walk.id };
  const post = message({ event, body: "Private team instructions stay inside the Bulletin Board.", releaseRevision: released.playerRelease.revision });
  const detail = `?post=${post.id}`;
  const calendar = `${detail}&calendar=1`;
  const legacy = message({ body: "An ordinary announcement" });

  assert.equal((await call("player-a", "", { ...post, expectedActor: "player-a" })).status, 403);
  assert.equal((await call("coach-a", "", legacy)).status, 201);
  assert.equal((await call("player-a", `?post=${legacy.id}&calendar=1`)).status, 404);
  assert.equal((await call("coach-a", "", { ...post, releaseRevision: "f".repeat(64) })).body.code, "stream_release_changed");
  const published = await call("coach-a", "", post);
  assert.equal(published.status, 201);
  assert.deepEqual((await call("coach-a", "", post)).body.post, published.body.post);
  assert.equal((await call("coach-a", "", { ...post, event: { ...event, title: "Changed retry" } })).body.code, "stream_id_conflict");
  const card = (await call("player-a", detail)).body.post;
  for (const [key, value] of Object.entries({ ...event, endDate: "" })) assert.equal(card.event[key], value, key);
  assert.equal(card.event.practiceAvailable, true);
  const presentation = `${detail}&presentation=1&practice=${walk.id}`;
  assert.equal((await call("player-a", presentation)).body.title, walk.name);
  assert.equal((await call("player-b", presentation)).status, 404);
  assert.equal((await call("player-b", calendar)).status, 404);
  assert.equal((await call(undefined, calendar, null, { Cookie: "" })).status, 401);

  const file = await call("player-a", calendar);
  assert.equal(file.status, 200);
  assert.match(file.headers.get("Content-Type"), /^text\/calendar\b/i);
  assert.match(file.headers.get("Content-Disposition"), /^inline;.*\.ics\b/i);
  assert.match(file.headers.get("Cache-Control"), /\bprivate\b/);
  assert.match(file.headers.get("Cache-Control"), /\bno-store\b/);
  assert.match(file.body, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(file.body.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.match(file.body, /\r\nDTSTART:20261106T203000Z\r\nDTEND:20261106T220000Z\r\n/);
  assert.ok(file.body.includes("SUMMARY:Friday\\, offense\\; walkthrough\r\n"));
  assert.ok(file.body.includes("LOCATION:Field 2\\, east gate\\\\North\\nBuses at Gate 3\r\n"));
  assert.ok(!file.body.replace(/\r\n[ \t]/g, "").includes(post.body));
  const uid = calendarField(file.body, "UID");
  assert.ok(uid, "calendar entries have a stable UID");
  const link = new URL(calendarField(file.body, "URL"));
  assert.equal(link.origin, "https://bcoffense.test");
  assert.equal(link.pathname, "/");
  assert.equal(link.searchParams.get("push"), `bulletin:${post.id}`);

  const google = await call("player-a", `${calendar}&provider=google`);
  assert.equal(google.status, 302);
  const googleTarget = new URL(google.headers.get("Location"));
  assert.equal(googleTarget.origin, "https://calendar.google.com");
  assert.equal(googleTarget.searchParams.get("dates"), "20261106T203000Z/20261106T220000Z");
  assert.equal(googleTarget.searchParams.get("text"), event.title);
  assert.equal(googleTarget.searchParams.get("stz"), event.timeZone);
  assert.equal(googleTarget.searchParams.get("etz"), event.timeZone);
  assert.ok(googleTarget.searchParams.get("details").includes(link.href));
  assert.ok(!googleTarget.searchParams.get("details").includes(post.body));
  assert.equal((await call("player-b", `${calendar}&provider=google`)).status, 404);

  const edit = { ...post, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0, body: "Bring your board." };
  const reschedule = await call("coach-a", "", { ...edit, event: { ...event, startTime: "16:00" } });
  assert.equal(reschedule.status, 422);
  assert.equal(reschedule.body.code, "stream_event_locked");
  delete edit.event;
  const edited = await call("coach-a", "", edit);
  assert.equal(edited.status, 200);
  assert.equal(edited.body.post.id, post.id);
  assert.equal(edited.body.post.event.title, event.title);
  const afterEdit = await call("player-a", calendar);
  assert.equal(calendarField(afterEdit.body, "UID"), uid);
  assert.ok(!afterEdit.body.includes(edit.body));
  assert.equal(calendarField(afterEdit.body, "URL"), link.href);

  await release("team-a", "withdraw practice", [buck, verts], [], released);
  assert.equal((await call("player-a", detail)).body.post.event.practiceAvailable, false);
  assert.equal((await call("player-a", presentation)).status, 404);
  assert.equal((await call("player-a", calendar)).status, 200, "withdrawing a practice only removes its presentation link");
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await call("player-a", calendar)).status, 404);
  assert.equal((await call("coach-a", calendar)).status, 404);
});

test("Bulletin Board supports date-only events and rejects invalid wall times and unpublished practices", async (t) => {
  const { call, release } = await fixture(t);
  const published = await release("team-a", "published events", [buck, verts], [walk, { ...walk, id: "hidden-script", playerVisible: false }]);
  const deadline = { ...walkthroughEvent, kind: "deadline", title: "Playbook due 🏈", date: "2026-11-07", startTime: "", endDate: "", endTime: "" };
  const post = message({ body: "", event: deadline });
  assert.equal((await call("coach-a", "", post)).status, 201);
  const file = await call("player-a", `?post=${post.id}&calendar=1`);
  assert.match(file.body, /\r\nDTSTART;VALUE=DATE:20261107\r\n/);
  assert.ok(!file.body.includes("20261107T000000Z"));
  const google = await call("player-a", `?post=${post.id}&calendar=1&provider=google`);
  assert.equal(new URL(google.headers.get("Location")).searchParams.get("dates"), "20261107/20261108");

  const dueTime = message({ body: "", event: { ...deadline, date: "2026-11-01", startTime: "01:30" } });
  assert.equal((await call("coach-a", "", dueTime)).status, 201);
  const dueTimeFile = await call("player-a", `?post=${dueTime.id}&calendar=1`);
  assert.match(dueTimeFile.body, /\r\nDTSTART:20261101T053000Z\r\n/, "a repeated wall time uses its first occurrence");
  assert.doesNotMatch(dueTimeFile.body, /\r\nDTEND/);
  const dueTimeGoogle = await call("player-a", `?post=${dueTime.id}&calendar=1&provider=google`);
  assert.equal(new URL(dueTimeGoogle.headers.get("Location")).searchParams.get("dates"), "20261101T053000Z/20261101T054500Z");

  const overnight = { ...walkthroughEvent, kind: "meeting", title: "Overnight dates", date: "2026-11-07", startTime: "", endDate: "2026-11-08", endTime: "" };
  const multi = message({ body: "", event: overnight });
  assert.equal((await call("coach-a", "", multi)).status, 201);
  const multiFile = await call("player-a", `?post=${multi.id}&calendar=1`);
  assert.match(multiFile.body, /\r\nDTSTART;VALUE=DATE:20261107\r\nDTEND;VALUE=DATE:20261109\r\n/);

  for (const event of [
    { ...walkthroughEvent, date: "2026-02-30" },
    { ...walkthroughEvent, timeZone: "Mars/Olympus" },
    { ...walkthroughEvent, kind: "scrimmage" },
    { ...deadline, endDate: "2026-11-08" },
    { ...walkthroughEvent, kind: "game", practiceId: walk.id },
    { ...walkthroughEvent, startTime: "17:30" },
    { ...walkthroughEvent, date: "2026-03-08", startTime: "02:30", endDate: "2026-03-08", endTime: "04:00" },
  ]) {
    const rejected = await call("coach-a", "", message({ event }));
    assert.equal(rejected.status, 400, JSON.stringify(event));
  }
  const hiddenPractice = message({ event: { ...walkthroughEvent, practiceId: "hidden-script" }, releaseRevision: published.playerRelease.revision });
  const rejected = await call("coach-a", "", hiddenPractice);
  assert.equal(rejected.status, 422);
  assert.equal(rejected.body.code, "stream_invalid_reference");
});

test("Calendar-only events keep their audience, RSVP, exports and edits without entering Bulletin Board", async (t) => {
  const { call, sqlite, first, groups } = await audienceFixture(t, [walk]);
  const event = { ...futurePractice(), title: "Receiver footwork", practiceId: walk.id };
  const releaseRevision = first.playerRelease.revision;
  const draft = message({ body: "Bring cleats", postToBulletin: false, notifyTeam: true, event,
    releaseRevision, audience: groups("receivers") });
  const operator = { expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null };
  const post = `?post=${draft.id}`;
  const agenda = (actor) => call(actor, `?month=${event.date.slice(0, 7)}`, null,
    { "X-BC-Expected-Actor": actor, "X-BC-Expected-Team": "team-a" }, "team-calendar");

  const created = await call("coach-a", "", draft);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.post.postToBulletin, false);
  assert.equal((await call("coach-a", "", draft)).body.post.id, draft.id);
  assert.equal((await call("coach-a", "", { ...draft, postToBulletin: true })).status, 409);
  assert.equal((await call("coach-a", "", { ...draft, id: crypto.randomUUID(), playIds: [buck.mediaId] })).status, 400);
  assert.deepEqual((await agenda("player-a")).body.events.map(({ id, postToBulletin }) => ({ id, postToBulletin })),
    [{ id: draft.id, postToBulletin: false }]);
  assert.deepEqual((await agenda("player-a-other")).body.events, []);

  assert.deepEqual((await call("coach-a", "")).body.posts, []);
  assert.deepEqual((await call("coach-a", "?search=1&q=footwork")).body.results, []);
  assert.equal((await call("coach-a", post)).status, 404);
  assert.equal((await call("coach-a", `${post}&calendarDetail=1&thread=1`)).status, 404);
  assert.equal((await reminderRequests(call, draft.id).read()).status, 404);
  assert.equal((await call("coach-a", "", { ...operator, action: "withdraw", postId: draft.id, visibilityRevision: 0 })).status, 404);

  assert.equal((await call("player-a", `${post}&calendarDetail=1`)).body.post.body, "Bring cleats");
  assert.equal((await call("player-a-other", `${post}&calendarDetail=1`)).status, 404);
  assert.equal((await call("player-b", `${post}&calendarDetail=1`)).status, 404);
  assert.equal((await call("player-a", `${post}&presentation=1&practice=${walk.id}`)).status, 200);
  assert.equal((await call("player-a-other", `${post}&presentation=1&practice=${walk.id}`)).status, 404);
  assert.match((await call("player-a", `${post}&calendar=1`)).body, /\?push=dashboard/);
  const rsvp = { postId: draft.id, status: "going", eventSequence: 0, expectedRevision: 0, operationId: crypto.randomUUID(),
    expectedActor: "player-a", expectedTeamId: "team-a", seasonId: null };
  assert.equal((await call("player-a", "", rsvp, {}, "team-event-rsvp")).status, 200);
  assert.equal((await call("player-a", `${post}&calendarDetail=1`)).body.post.rsvp.status, "going");

  assert.equal((await call("coach-a", `${post}&calendarDetail=1&edit=1`)).body.post.canEdit, true);
  const update = { ...operator, action: "event-update", id: draft.id, editId: crypto.randomUUID(), expectedRevision: 0,
    releaseRevision, event: { ...event, title: "Receiver footwork and release" },
    eventNotes: { body: "Bring both pairs of cleats", bodyFormat: [{ start: 6, end: 10, bold: true }] } };
  assert.equal((await call("coach-a", "", update)).body.post.event.sequence, 1);
  assert.equal((await call("coach-a", "", update)).body.appliedRevision, 1);
  assert.equal((await call("player-a", `${post}&calendarDetail=1`)).body.post.body, update.eventNotes.body);
  assert.deepEqual((await call("player-a", `${post}&calendarDetail=1`)).body.post.bodyFormat, update.eventNotes.bodyFormat);
  const notesOnly = { ...update, editId: crypto.randomUUID(), expectedRevision: 1, eventNotes: { body: "Bring water" } };
  const savedNotes = await call("coach-a", "", notesOnly);
  assert.equal(savedNotes.body.appliedRevision, 2);
  assert.equal(savedNotes.body.post.event.sequence, 1);
  assert.equal(savedNotes.body.post.body, "Bring water");
  assert.equal(savedNotes.body.post.bodyFormat, undefined);
  const cancel = { ...operator, action: "event-cancel", id: draft.id, editId: crypto.randomUUID(), expectedRevision: 2 };
  assert.equal((await call("coach-a", "", cancel)).body.post.event.status, "canceled");
  assert.equal((await agenda("player-a")).body.events[0].event.sequence, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events WHERE post_id = ?").get(draft.id).count, 0);

  const announced = message({ postToBulletin: true, notifyTeam: true, event: { ...event, title: "Team warmup", practiceId: null } });
  assert.equal((await call("coach-a", "", announced)).status, 201);
  assert.deepEqual((await call("player-a", "")).body.posts.map(({ id }) => id), [announced.id]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events WHERE post_id = ?").get(announced.id).count, 1);
});

test("Bulletin Board rescheduling and cancellation preserve the post and calendar identity across retries", async (t) => {
  const { call, sqlite, release, beforeEdit } = await fixture(t);
  const released = await release("team-a", "lifecycle", [buck, verts], [walk]);
  const releaseRevision = released.playerRelease.revision;
  const event = { ...walkthroughEvent, practiceId: walk.id };
  const original = message({ body: "Keep the same game-day instructions here.", event, playIds: [buck.mediaId], releaseRevision });
  const detail = `?post=${original.id}`;
  const calendar = `${detail}&calendar=1`;
  const agenda = async (month) => (await call("player-a", `?month=${month}`, null,
    { "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-a" }, "team-calendar")).body.events;
  const posted = await call("coach-a", "", original);
  assert.equal(posted.status, 201);
  const firstFile = (await call("player-a", calendar)).body;
  const uid = calendarField(firstFile, "UID");
  assert.ok(uid);
  assert.equal(calendarField(firstFile, "SEQUENCE"), "0");
  assert.equal((await agenda("2026-11"))[0].id, original.id);

  const feedback = (actor, action) => call(actor, "", { ...action, expectedActor: actor, expectedTeamId: "team-a", seasonId: null, postId: original.id });
  assert.equal((await feedback("coach-a", { action: "pin", pinned: true, pinRevision: 0 })).status, 200);
  assert.equal((await feedback("player-a", { action: "react", reaction: "like" })).status, 200);
  const commentId = crypto.randomUUID();
  assert.equal((await feedback("player-a", { action: "comment", id: commentId, body: "I have the plays ready." })).status, 200);

  const change = { action: "event-update", id: original.id, editId: crypto.randomUUID(), expectedRevision: 1,
    expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null, releaseRevision,
    event: { ...event, date: "2026-12-12", endDate: "2026-12-12", startTime: "17:00", endTime: "18:30", location: "Field 3" } };
  const markerKeys = () => sqlite.prepare("SELECT event_key FROM team_stream_notification_events WHERE event_key LIKE 'bulletin:correction:event-%' ORDER BY rowid")
    .all().map(({ event_key }) => event_key);

  const ordinary = message();
  assert.equal((await call("coach-a", "", ordinary)).status, 201);
  assert.equal((await call("coach-a", "", { ...change, id: ordinary.id, expectedRevision: 0 })).body.code, "stream_event_required");
  for (const actor of ["player-a", "coach-a-default", "admin-a"]) {
    assert.equal((await call(actor, "", { ...change, expectedActor: actor })).status, 403);
  }
  assert.equal((await call("admin-b", "", { ...change, expectedActor: "admin-b", expectedTeamId: "team-b" })).status, 404);
  assert.equal((await call("coach-a", "", { ...change, expectedActor: "admin-a" })).body.code, "stream_account_changed");
  assert.equal((await call("coach-a", "", { ...change, seasonId: "old-season" })).body.code, "stream_season_changed");
  assert.equal((await call("coach-a", "", { ...change, event: { ...change.event, date: "2026-02-30" } })).status, 400);
  const sameEvent = { ...change, editId: crypto.randomUUID(), expectedRevision: 0, event };
  const noOp = await call("coach-a", "", sameEvent);
  assert.equal(noOp.status, 200);
  assert.equal(noOp.body.appliedRevision, 1);
  assert.equal(calendarField((await call("player-a", calendar)).body, "SEQUENCE"), "0");
  assert.deepEqual(markerKeys(), []);

  const moved = await call("coach-a", "", change);
  assert.equal(moved.status, 200);
  assert.equal(moved.body.appliedRevision, 2);
  assert.equal(moved.body.post.id, original.id);
  assert.equal(moved.body.post.createdAt, posted.body.post.createdAt);
  assert.equal(moved.body.post.body, original.body);
  assert.equal(moved.body.post.event.sequence, 1);
  assert.equal(moved.body.post.event.status, "scheduled");
  assert.ok(moved.body.post.event.changedAt >= posted.body.post.createdAt);
  assert.equal(moved.body.post.event.date, change.event.date);
  assert.equal(moved.body.post.event.practiceId, walk.id);
  assert.deepEqual(moved.body.post.plays, posted.body.post.plays);
  assert.equal((await call("coach-a", "", change)).body.appliedRevision, 2);
  assert.equal((await call("coach-a", "", { ...change, event: { ...change.event, location: "Different retry" } })).body.code, "stream_id_conflict");
  assert.deepEqual(markerKeys(), [`bulletin:correction:event-updated:team-a:${original.id}:${change.editId}`]);
  const movedFile = (await call("player-a", calendar)).body;
  assert.equal(calendarField(movedFile, "UID"), uid);
  assert.equal(calendarField(movedFile, "SEQUENCE"), "1");
  assert.equal(calendarField(movedFile, "DTSTART"), "20261212T220000Z");
  assert.equal(calendarField(movedFile, "STATUS"), "CONFIRMED");
  assert.deepEqual(await agenda("2026-11"), []);
  const [movedAgenda] = await agenda("2026-12");
  assert.equal(movedAgenda.id, original.id);
  assert.equal(movedAgenda.event.sequence, 1);

  const notes = { ...original, action: "edit", editId: crypto.randomUUID(), expectedRevision: 2, body: "Bring your wristband, too." };
  delete notes.event;
  assert.equal((await call("coach-a", "", notes)).body.appliedRevision, 3);
  assert.equal(calendarField((await call("player-a", calendar)).body, "SEQUENCE"), "1");

  const cancel = { action: "event-cancel", id: original.id, editId: crypto.randomUUID(), expectedRevision: 3,
    expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null };
  beforeEdit(async () => assert.equal((await call("coach-a", "", cancel)).body.appliedRevision, 4));
  const canceled = await call("coach-a", "", cancel);
  assert.equal(canceled.status, 200);
  assert.equal(canceled.body.appliedRevision, 4);
  assert.equal(canceled.body.post.event.status, "canceled");
  assert.equal(canceled.body.post.event.sequence, 2);
  assert.equal(canceled.body.post.event.date, change.event.date);
  assert.equal((await call("coach-a", "", cancel)).body.appliedRevision, 4);
  assert.equal((await call("coach-a", "", { ...cancel, editId: crypto.randomUUID(), expectedRevision: 4 })).body.code, "stream_event_canceled");
  const replay = (await call("coach-a", "", change)).body;
  assert.equal(replay.appliedRevision, 2);
  assert.equal(replay.post.event.status, "canceled");
  assert.equal((await call("coach-a", "", sameEvent)).body.appliedRevision, 1);
  const noteReplay = (await call("coach-a", "", notes)).body;
  assert.equal(noteReplay.appliedRevision, 3);
  assert.equal(noteReplay.post.event.status, "canceled");
  const publishReplay = await call("coach-a", "", original);
  assert.equal(publishReplay.status, 201);
  assert.equal(publishReplay.body.post.event.status, "canceled");
  assert.equal((await call("coach-a", "", { ...change, editId: crypto.randomUUID(), expectedRevision: 4 })).body.code, "stream_event_canceled");
  assert.deepEqual(markerKeys(), [
    `bulletin:correction:event-updated:team-a:${original.id}:${change.editId}`,
    `bulletin:correction:event-canceled:team-a:${original.id}:${cancel.editId}`,
  ]);

  const result = (await call("player-a", `${detail}&thread=1&message=${commentId}`)).body;
  assert.equal(result.post.id, original.id);
  assert.equal(result.post.body, notes.body);
  assert.equal(result.pinnedPostId, original.id);
  assert.equal(result.post.feedback.liked, true);
  assert.equal(result.thread.messages.find(({ id }) => id === commentId).body, "I have the plays ready.");
  const canceledFile = (await call("player-a", calendar)).body;
  assert.equal(calendarField(canceledFile, "UID"), uid);
  assert.equal(calendarField(canceledFile, "SEQUENCE"), "2");
  assert.equal(calendarField(canceledFile, "STATUS"), "CANCELLED");
  assert.equal(calendarField(canceledFile, "DTSTART"), "20261212T220000Z");
  assert.ok(!canceledFile.includes(notes.body));
  const [canceledAgenda] = await agenda("2026-12");
  assert.equal(canceledAgenda.id, original.id);
  assert.equal(canceledAgenda.event.status, "canceled");
  assert.equal(canceledAgenda.event.sequence, 2);
  const canceledGoogle = await call("player-a", `${calendar}&provider=google`);
  assert.equal(canceledGoogle.headers.get("Location"), null);
  assert.equal(canceledGoogle.status, 410);
  assert.equal((await call("player-b", calendar)).status, 404);
});

test("Bulletin Board event mutations fence competing edits, permissions and season changes", async (t) => {
  const { call, sqlite, beforeEdit, release } = await fixture(t);
  const alternatePractice = { ...walk, id: "alternate-script" };
  const initial = await release("team-a", "initial lifecycle practice", [buck, verts], [walk, alternatePractice]);
  const event = { ...walkthroughEvent, practiceId: walk.id };
  const post = message({ event, releaseRevision: initial.playerRelease.revision });
  assert.equal((await call("coach-a", "", post)).status, 201);
  const change = { action: "event-update", id: post.id, editId: crypto.randomUUID(), expectedRevision: 0,
    expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null, event: { ...event, location: "West gate" } };
  const unavailablePractice = { ...change, event: { ...event, practiceId: "unreleased-practice" } };
  assert.equal((await call("coach-a", "", unavailablePractice)).body.code, "stream_release_changed");
  assert.equal((await call("coach-a", "", { ...unavailablePractice, releaseRevision: initial.playerRelease.revision })).body.code, "stream_invalid_reference");
  beforeEdit(() => release("team-a", "alternate practice withdrawn", [buck, verts], [walk], initial));
  const practiceRace = await call("coach-a", "", { ...change, editId: crypto.randomUUID(), releaseRevision: initial.playerRelease.revision,
    event: { ...event, practiceId: alternatePractice.id } });
  assert.equal(practiceRace.body.code, "stream_release_changed");
  const competing = { ...change, editId: crypto.randomUUID(), event: { ...event, location: "East gate" } };
  beforeEdit(async () => assert.equal((await call("coach-a", "", competing)).body.appliedRevision, 1));
  assert.equal((await call("coach-a", "", change)).body.code, "stream_edit_conflict");

  const cancel = { action: "event-cancel", id: post.id, editId: crypto.randomUUID(), expectedRevision: 1,
    expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null };
  beforeEdit(() => sqlite.exec("UPDATE staff_access SET permissions_json = '[]' WHERE user_id = 'coach-a'"));
  assert.equal((await call("coach-a", "", cancel)).status, 403);
  sqlite.exec(`UPDATE staff_access SET permissions_json = '["feature:publish_team"]' WHERE user_id = 'coach-a'`);
  beforeEdit(() => sqlite.exec("INSERT INTO team_seasons(team_id,season_id,name) VALUES ('team-a','new-season','New Season')"));
  assert.equal((await call("coach-a", "", cancel)).body.code, "stream_season_changed");
  assert.equal((await call("player-a", `?post=${post.id}&calendar=1`)).status, 404);
  assert.equal(sqlite.prepare("SELECT revision FROM team_stream_posts WHERE id = ?").get(post.id).revision, 1);
});

test("Bulletin Board edits keep the original post, enforce author revisions and send only explicit corrections", async (t) => {
  const { call, sqlite, beforeEdit } = await fixture(t);
  const form = message({ body: "Walkthrough at four." });
  const posted = (await call("coach-a", "", form)).body.post;
  const detail = `?post=${form.id}`;
  assert.equal(posted.revision, 0);
  assert.equal(posted.editedAt, null);
  assert.equal(posted.canEdit, true);
  assert.equal((await call("player-a", detail)).body.post.canEdit, false);
  assert.equal((await call("admin-a", detail)).body.post.canEdit, false);
  assert.equal((await call("coach-a", `${detail}&edit=1`)).body.post.id, form.id);
  assert.equal((await call("player-a", `${detail}&edit=1`)).status, 403);
  assert.equal((await call("admin-b", `${detail}&edit=1`)).status, 404);

  const feedback = (actor, action) => call(actor, "", { expectedActor: actor, expectedTeamId: "team-a", seasonId: null, postId: form.id, ...action });
  assert.equal((await feedback("coach-a", { action: "pin", pinned: true, pinRevision: 0 })).status, 200);
  assert.equal((await feedback("player-a", { action: "react", reaction: "like" })).status, 200);
  const commentId = crypto.randomUUID();
  assert.equal((await feedback("player-a", { action: "comment", id: commentId, body: "I can make it." })).status, 200);

  const edit = { ...form, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0, body: "Walkthrough at five." };
  assert.equal((await call("admin-a", "", { ...edit, expectedActor: "admin-a" })).body.code, "stream_edit_denied");
  assert.equal((await call("player-a", "", { ...edit, expectedActor: "player-a" })).status, 403);
  const edited = await call("coach-a", "", edit);
  assert.equal(edited.status, 200);
  assert.equal(edited.body.appliedRevision, 1);
  assert.equal(edited.body.post.revision, 1);
  assert.equal(edited.body.post.id, form.id);
  assert.equal(edited.body.post.createdAt, posted.createdAt);
  assert.ok(edited.body.post.editedAt >= posted.createdAt);
  assert.equal(edited.body.post.body, edit.body);
  const shared = await call("player-a", `${detail}&thread=1&message=${commentId}`);
  assert.equal(shared.body.post.feedback.liked, true);
  assert.equal(shared.body.pinnedPostId, form.id);
  assert.equal(shared.body.thread.messages.find(({ id }) => id === commentId).body, "I can make it.");
  assert.equal(shared.body.post.revision, 1);
  assert.equal((await call("coach-a", "", form)).body.post.body, edit.body, "original create replay can confirm without restoring older copy");
  assert.equal((await call("coach-a", "", { ...form, body: edit.body })).body.code, "stream_id_conflict");

  const markers = () => sqlite.prepare("SELECT event_key FROM team_stream_notification_events WHERE event_key LIKE 'bulletin:correction:%' ORDER BY event_key")
    .all().map(({ event_key }) => event_key);
  assert.deepEqual(markers(), []);
  assert.equal((await call("coach-a", "", { ...edit, body: "Different payload" })).body.code, "stream_id_conflict");
  const correction = { ...edit, editId: crypto.randomUUID(), expectedRevision: 1, body: "Walkthrough at six.", notifyTeam: true };
  assert.equal((await call("coach-a", "", correction)).body.appliedRevision, 2);
  assert.equal((await call("coach-a", "", correction)).body.appliedRevision, 2);
  assert.deepEqual(markers(), [`bulletin:correction:team-a:${form.id}:${correction.editId}`]);

  const racing = { ...edit, editId: crypto.randomUUID(), expectedRevision: 2, body: "Stale kickoff." };
  const winner = { ...racing, editId: crypto.randomUUID(), body: "Meet at the stadium." };
  beforeEdit(async () => assert.equal((await call("coach-a", "", winner)).body.appliedRevision, 3));
  assert.equal((await call("coach-a", "", racing)).body.code, "stream_edit_conflict");
  const receipt = (await call("coach-a", "", correction)).body;
  assert.equal(receipt.appliedRevision, 2);
  assert.equal(receipt.post.revision, 3);
  assert.equal(receipt.post.body, winner.body);
  assert.equal(markers().length, 1);

  const unchanged = { ...winner, editId: crypto.randomUUID(), expectedRevision: 3, notifyTeam: true };
  assert.equal((await call("coach-a", "", unchanged)).body.appliedRevision, 4);
  assert.equal(markers().length, 1, "saving identical content cannot trigger a correction alert");
  beforeEdit(() => sqlite.prepare("UPDATE staff_access SET permissions_json = '[]' WHERE user_id = 'coach-a'").run());
  assert.equal((await call("coach-a", "", { ...racing, editId: crypto.randomUUID(), expectedRevision: 4 })).status, 403);
  assert.equal((await call("player-a", detail)).body.post.revision, 4);
  assert.equal((await call("coach-a", `${detail}&edit=1`)).status, 403);
});

test("Bulletin Board formats plain text with safe authenticated ranges, edits and retries", async (t) => {
  const { call } = await fixture(t);
  const body = "🏈 Review the next practice.";
  const bodyFormat = [
    { start: 3, end: 9, bold: true, color: "purple" },
    { start: 19, end: 27, italic: true, highlight: "yellow", href: "https://example.test/practice" },
  ];
  const form = message({ body, bodyFormat });
  const saved = await call("coach-a", "", form);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.post.body, body);
  assert.deepEqual(saved.body.post.bodyFormat, bodyFormat);
  assert.equal((await call("coach-a", "", form)).status, 201);
  const different = [bodyFormat[0], { ...bodyFormat[1], href: "https://example.test/other" }];
  assert.equal((await call("coach-a", "", { ...form, bodyFormat: different })).body.code, "stream_id_conflict");
  const link = `?post=${form.id}`;
  assert.deepEqual((await call("player-a", link)).body.post.bodyFormat, bodyFormat);
  assert.equal((await call("player-b", link)).status, 404);

  for (const invalid of [
    [{ start: 0, end: 1, bold: true }],
    [{ start: 3, end: 9, color: "inherit" }],
    [{ start: 3, end: 9, href: "file:///example" }],
    [{ start: 3, end: 9, href: "https://player@example.test/" }],
    [{ start: 3, end: 9, style: "font-weight: 700" }],
    [bodyFormat[0], { start: 8, end: 12, bold: true }],
  ]) {
    assert.equal((await call("coach-a", "", message({ body, bodyFormat: invalid }))).body.code, "stream_invalid_format");
  }
  const { bodyFormat: _oldClientFormat, ...plainForm } = form;
  const prefix = "Reminder: ";
  const olderEdit = { ...plainForm, body: prefix + body, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0 };
  const moved = await call("coach-a", "", olderEdit);
  const shifted = bodyFormat.map((range) => ({ ...range, start: range.start + prefix.length, end: range.end + prefix.length }));
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.body.post.bodyFormat, shifted, "older edit clients retain formatting over unchanged text");
  const clear = { ...olderEdit, bodyFormat: [], editId: crypto.randomUUID(), expectedRevision: 1 };
  assert.equal((await call("coach-a", "", clear)).status, 200);
  assert.equal((await call("player-a", link)).body.post.bodyFormat, undefined);
  assert.equal((await call("coach-a", "", clear)).body.appliedRevision, 2);
  assert.equal((await call("coach-a", "", { ...clear, bodyFormat: shifted })).body.code, "stream_id_conflict");
  assert.equal((await call("coach-a", "", form)).body.post.revision, 2);
});

test("Bulletin Board text edits can retain withdrawn references without reactivating access or tag alerts", async (t) => {
  const { call, sqlite, release, beforeEdit } = await fixture(t);
  const roster = [{ id: "roster-j", name: "Jordan", primaryPosition: "WR", accountUsername: "pa@example.test" }];
  const originalRelease = await release("team-a", "original", [buck, verts], [walk], null, roster);
  const tagDirectory = (await call("coach-a", "?tags=1")).body;
  const body = "@Jordan check @Friday Walkthrough";
  const original = message({ body, releaseRevision: originalRelease.playerRelease.revision, playIds: [verts.mediaId, buck.mediaId],
    mentions: [{ kind: "practice", id: walk.id, start: body.indexOf("@Friday"), end: body.length }],
    tags: [{ kind: "player", id: "player-a", start: 0, end: "@Jordan".length }], tagsRevision: tagDirectory.revision });
  assert.equal((await call("coach-a", "", original)).status, 201);
  assert.deepEqual((await call("coach-a", `?post=${original.id}&edit=1`)).body.editTags,
    [{ ...original.tags[0], label: "Jordan" }]);
  assert.equal((await call("player-a", `?post=${original.id}`)).body.post.tags[0].id, undefined);

  const withdrawn = await release("team-a", "withdrawn", [buck, screen, privatePlay], [], originalRelease, []);
  const prefix = "🏈 Update for ";
  const move = ({ start, end, ...reference }) => ({ ...reference, start: start + prefix.length, end: end + prefix.length });
  const edit = { ...original, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0,
    releaseRevision: withdrawn.playerRelease.revision, body: prefix + body, playIds: [buck.mediaId, verts.mediaId, screen.mediaId],
    mentions: original.mentions.map(move), tags: original.tags.map(move), tagsRevision: null };
  const update = await call("coach-a", "", edit);
  assert.equal(update.status, 200);
  assert.deepEqual(update.body.post.plays.map(({ id, available }) => [id, available]),
    [[buck.mediaId, true], [verts.mediaId, false], [screen.mediaId, true]]);
  assert.equal(update.body.post.mentions[0].available, false);
  assert.equal(update.body.post.tags[0].label, "Jordan");
  assert.equal((await call("player-a", `?post=${original.id}&presentation=1&practice=${walk.id}`)).status, 404);
  assert.equal(sqlite.prepare("SELECT tag_recipients_json FROM team_stream_posts WHERE id = ?").get(original.id).tag_recipients_json,
    '["player-a"]', "original dispatch stays bound to its initial tag audience");

  const next = { ...edit, editId: crypto.randomUUID(), expectedRevision: 1 };
  assert.equal((await call("coach-a", "", { ...next, playIds: [...next.playIds, privatePlay.mediaId] })).body.code, "stream_invalid_reference");
  assert.equal((await call("coach-a", "", { ...next, tags: [{ ...next.tags[0], id: "player-a-other" }] })).body.code, "stream_tags_changed");
  assert.equal((await call("coach-a", "", next)).body.post.revision, 2);

  const activeRelease = await release("team-a", "shared again", [buck, verts, screen], [walk], withdrawn);
  const racing = { ...next, editId: crypto.randomUUID(), expectedRevision: 2, releaseRevision: activeRelease.playerRelease.revision,
    playIds: [buck.mediaId, verts.mediaId], body: `${next.body} @Trips Screen`,
    mentions: [...next.mentions, { kind: "play", id: screen.mediaId, start: next.body.length + 1, end: next.body.length + 14 }] };
  beforeEdit(() => release("team-a", "new release during edit", [buck, verts], [walk], activeRelease));
  assert.equal((await call("coach-a", "", racing)).body.code, "stream_release_changed");
  beforeEdit(() => sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')"));
  assert.equal((await call("coach-a", "", { ...next, editId: crypto.randomUUID(), expectedRevision: 2, body: `${next.body} added` })).body.code,
    "stream_season_changed");
  assert.equal(sqlite.prepare("SELECT revision FROM team_stream_posts WHERE id = ?").get(original.id).revision, 2);
});

test("Bulletin Board sends roster tags with current scoped recipients and stable replay", async (t) => {
  const { call, sqlite, release, beforeInsert } = await fixture(t);
  const jordan = { id: "roster-j", name: "Jordan", primaryPosition: "WR", accountUsername: "pa@example.test" };
  const chris = { id: "roster-c", name: "Chris", primaryPosition: "X", accountUsername: "pao@example.test" };
  const imported = { id: "imported", name: "Other team", primaryPosition: "WR", accountUsername: "pb@example.test" };
  await release("team-a", "roster", [buck], [walk], null, [jordan, chris, imported]);
  const directory = await call("coach-a", "?tags=1");
  assert.equal(directory.status, 200);
  assert.match(directory.headers.get("cache-control"), /\bno-store\b/);
  assert.equal((await call("player-a", "?tags=1")).status, 403);
  assert.equal((await call("coach-a-other", "?tags=1")).status, 403);
  assert.equal((await call("admin-b", "?tags=1")).body.tags.length, 0);
  assert.deepEqual(directory.body.tags.find(({ id }) => id === "receivers").memberLabels, ["Chris", "Jordan"]);
  assert.equal(JSON.stringify(directory.body).includes("@example.test"), false);

  const post = message({ body: "🏈 @Jordan and #receivers", tagsRevision: directory.body.revision,
    tags: [{ kind: "player", id: "player-a", start: 3, end: 10 }, { kind: "group", id: "receivers", start: 15, end: 25 }] });
  const storedReceipts = () => sqlite.prepare("SELECT user_id, type FROM notifications WHERE deep_link = ? ORDER BY user_id")
    .all(`bulletin:${post.id}`).map(({ user_id, type }) => [user_id, type]);
  beforeInsert(() => sqlite.exec("UPDATE users SET status = 'disabled' WHERE id = 'player-a-other'"));
  assert.equal((await call("coach-a", "", post)).body.code, "stream_tags_changed", "the committed insert fences active linked accounts");
  assert.deepEqual(storedReceipts(), []);
  assert.equal((await call("coach-a", "", post)).body.code, "stream_tags_changed", "the old preview cannot silently pick new recipients");
  const selected = encodeURIComponent(JSON.stringify([{ kind: "group", id: "receivers" }]));
  const updated = await call("coach-a", `?tags=1&selected=${selected}`);
  assert.deepEqual(updated.body.tags.map(({ memberLabels }) => memberLabels), [["Jordan"]]);
  const reviewed = { ...post, tagsRevision: updated.body.revision };
  const posted = await call("coach-a", "", reviewed);
  assert.equal(posted.status, 201);
  assert.deepEqual(posted.body.post.tags, [
    { kind: "player", label: "Jordan", start: 3, end: 10 }, { kind: "group", label: "Receivers", start: 15, end: 25 },
  ]);
  assert.deepEqual(storedReceipts(), [["player-a", "mention"]], "overlapping player and group tags notify once without Notify team");
  assert.deepEqual((await call("player-a", `?post=${post.id}`)).body.post.tags, posted.body.post.tags);
  assert.equal((await call("player-b", `?post=${post.id}`)).status, 404);
  sqlite.exec("UPDATE users SET status = 'active' WHERE id = 'player-a-other'");
  assert.equal((await call("coach-a", "", reviewed)).status, 201, "replay after roster membership changes keeps the saved selection");
  assert.deepEqual(storedReceipts(), [["player-a", "mention"]]);
  assert.equal((await call("coach-a", "", { ...reviewed, tags: [] })).body.code, "stream_id_conflict");

  const feedback = (actor, form) => call(actor, "", { expectedActor: actor, expectedTeamId: "team-a", seasonId: null,
    postId: post.id, id: crypto.randomUUID(), ...form });
  const question = await feedback("player-a", { action: "question", body: "Which group first?" });
  assert.equal(question.status, 200);
  const answer = { action: "answer", parentId: question.body.message.id, body: "#receivers first", tagsRevision: directory.body.revision,
    tags: [{ kind: "group", id: "receivers", start: 0, end: 10 }] };
  assert.equal((await feedback("player-a", answer)).status, 403, "players cannot send roster tags");
  const answered = await feedback("coach-a", answer);
  assert.equal(answered.status, 200);
  const exact = `bulletin:${post.id}?message=${answered.body.message.id}`;
  assert.deepEqual(sqlite.prepare("SELECT user_id, type FROM notifications WHERE deep_link = ? ORDER BY user_id").all(exact)
    .map(({ user_id, type }) => [user_id, type]), [["player-a", "coach_reply"], ["player-a-other", "mention"]]);
  const thread = await call("player-a-other", `?post=${post.id}&thread=1&message=${answered.body.message.id}`);
  assert.deepEqual(thread.body.thread.messages.find(({ id }) => id === answered.body.message.id).tags,
    [{ kind: "group", label: "Receivers", start: 0, end: 10 }]);
});

test("Bulletin Board preserves scoped coach posts, exact released links, and safe retries", async (t) => {
  const { call, sqlite, release, beforeInsert } = await fixture(t);
  const emptyCatalog = await call("coach-a", "?catalog=1");
  assert.equal(emptyCatalog.status, 200);
  assert.deepEqual(emptyCatalog.body, { ok: true, seasonId: null, releaseRevision: null, timeZone: "America/New_York",
    canSchedule: true, plays: [], practices: [] });
  const legacy = message();
  assert.equal((await call("coach-a", "", legacy)).status, 201, "text posts work without a release");
  assert.equal((await call("coach-a-other", "", { ...message(), expectedActor: "coach-a-other" })).status, 403, "managed workspace edit alone cannot publish");
  assert.equal((await call("player-a", "", { ...message(), expectedActor: "player-a" })).status, 403);
  assert.equal((await call("coach-a", "", message({ expectedActor: "another-user" }))).body.code, "stream_account_changed");
  assert.equal((await call("player-a", "?catalog=1")).status, 403);
  const firstRelease = await release("team-a", "first", [buck, verts, screen, privatePlay], [walk, { ...walk, id: "hidden-script", playerVisible: false }]);
  assert.equal(firstRelease.committed, true);
  await release("team-b", "other", [buck], [walk]);
  const revision = firstRelease.playerRelease.revision;
  const filteredCatalog = await call("coach-a", "?catalog=1&q=gun");
  assert.deepEqual(filteredCatalog.body.plays, [{ id: buck.mediaId, label: "Gun Buck Sweep", type: "Run", diagramVersion: "diagram-v1" }]);
  const catalog = await call("coach-a", "?catalog=1");
  assert.deepEqual(catalog.body.plays.map(({ id }) => id), [buck.mediaId, verts.mediaId, screen.mediaId]);
  assert.deepEqual(catalog.body.practices, [{ id: walk.id, label: walk.name, date: walk.date, playCount: 2 }]);

  const body = "  📋 Review @Gun Buck Sweep and @Friday Walkthrough.  ";
  const start = body.indexOf("@Gun");
  const practiceStart = body.indexOf("@Friday");
  const post = message({ body, releaseRevision: revision, playIds: [verts.mediaId, buck.mediaId, verts.mediaId], mentions: [
    { kind: "play", id: buck.mediaId, start, end: start + "@Gun Buck Sweep".length },
    { kind: "practice", id: walk.id, start: practiceStart, end: practiceStart + `@${walk.name}`.length },
  ] });
  const created = await call("coach-a", "", post);
  assert.equal(created.status, 201);
  assert.equal(created.body.post.body, body, "stored text preserves authored offsets, whitespace, and emoji");
  assert.deepEqual(created.body.post.plays.map(({ id, available }) => [id, available]), [[verts.mediaId, true], [buck.mediaId, true]]);
  assert.deepEqual(created.body.post.mentions.map(({ id, available }) => [id, available]), [[buck.mediaId, true], [walk.id, true]]);
  assert.equal(created.body.post.authorName, "Coach A");
  assert.equal((await call("coach-a", "", post)).body.post.id, post.id);
  assert.equal((await call("coach-a", "", { ...post, playIds: [buck.mediaId, verts.mediaId] })).body.code, "stream_id_conflict");
  assert.equal((await call("coach-a", "", { ...post, body: `${body}changed` })).body.code, "stream_id_conflict");
  assert.equal((await call("coach-a", "", { ...post, id: crypto.randomUUID(), body: body.replace("@Gun", "@AAA") })).body.code, "stream_invalid_reference");
  assert.equal((await call("coach-a", "", message({ playIds: [privatePlay.mediaId], releaseRevision: revision }))).body.code, "stream_invalid_reference");
  assert.equal((await call("coach-a", "", message({ body: "", playIds: [buck.mediaId], releaseRevision: revision }))).status, 201);

  const detail = `?post=${post.id}`;
  assert.equal((await call("player-b", detail)).status, 404);
  assert.equal((await call("player-a", detail)).body.post.id, post.id);
  assert.equal((await call("player-a", detail, null, {
    "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-a",
  })).body.post.id, post.id);
  for (const headers of [
    { "X-BC-Expected-Actor": "player-a" },
    { "X-BC-Expected-Team": "team-a" },
    { "X-BC-Expected-Actor": "player-b", "X-BC-Expected-Team": "team-a" },
    { "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-b" },
  ]) {
    const blocked = await call("player-a", detail, null, headers);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, "stream_account_changed");
    assert.equal(blocked.body.post, undefined);
  }
  const playLink = (id) => `${detail}&presentation=1&play=${encodeURIComponent(id)}`;
  const groupLink = `${detail}&presentation=1`;
  assert.deepEqual((await call("player-a", groupLink)).body, { ok: true, title: "Bulletin Board plays", plays: [verts, buck], startIndex: 0 });
  const playView = await call("player-a", playLink(buck.mediaId));
  assert.deepEqual(playView.body, { ok: true, title: "Gun Buck Sweep", plays: [verts, buck], startIndex: 1 });
  assert.equal((await call("player-a", playLink(screen.mediaId))).status, 404, "released but unlinked plays cannot be opened through another post");
  const practiceView = await call("player-a", `${detail}&presentation=1&practice=${walk.id}`);
  assert.deepEqual(practiceView.body, { ok: true, title: walk.name, plays: [{ ...buck, personnel: "11" }, verts], startIndex: 0 });
  assert.equal((await call("player-a", `${playLink(buck.mediaId)}&practice=${walk.id}`)).status, 404);
  assert.match(practiceView.headers.get("Cache-Control"), /no-store/);

  const nextRelease = await release("team-a", "unpublished", [buck, screen], [], firstRelease);
  const replay = await call("coach-a", "", post);
  assert.equal(replay.body.post.id, post.id, "same post replay survives a later release change");
  assert.deepEqual(replay.body.post.plays.map(({ available }) => available), [false, true]);
  assert.equal(replay.body.post.mentions[1].available, false);
  assert.deepEqual((await call("player-a", groupLink)).body, { ok: true, title: "Bulletin Board plays", plays: [buck], startIndex: 0 });
  assert.equal((await call("player-a", playLink(verts.mediaId))).status, 404);
  assert.equal((await call("coach-a", "", { ...post, id: crypto.randomUUID() })).body.code, "stream_release_changed");

  const racing = message({ playIds: [buck.mediaId], releaseRevision: nextRelease.playerRelease.revision });
  beforeInsert(() => release("team-a", "racing", [screen], [], nextRelease));
  assert.equal((await call("coach-a", "", racing)).body.code, "stream_release_changed");
  assert.equal(sqlite.prepare("SELECT 1 FROM team_stream_posts WHERE id = ?").get(racing.id), undefined);

  const seasonRace = message();
  beforeInsert(() => sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')"));
  assert.equal((await call("coach-a", "", seasonRace)).body.code, "stream_season_changed");
  assert.equal(sqlite.prepare("SELECT 1 FROM team_stream_posts WHERE id = ?").get(seasonRace.id), undefined);
  assert.equal((await call("player-a", detail)).status, 404);
  assert.deepEqual((await call("player-a")).body.posts, []);
  assert.equal((await call("coach-a", "", legacy)).body.code, "stream_season_changed");
  const current = message({ seasonId: "new-season" });
  assert.equal((await call("coach-a", "", current)).status, 201);
  const currentPointers = sqlite.prepare("SELECT workspace_revision, player_release_revision FROM team_workspace_current WHERE team_id = 'team-a'").get();
  sqlite.prepare(`UPDATE team_seasons SET archived_at = 1, workspace_revision = ?, player_release_revision = ?
    WHERE team_id = 'team-a' AND season_id = 'new-season'`).run(currentPointers.workspace_revision, currentPointers.player_release_revision);
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'later-season', 'Later season')");
  assert.equal((await call("player-a", `?post=${current.id}`)).status, 404);
  assert.equal((await call("coach-a", `?post=${current.id}`)).status, 404);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM notifications").get().count, 0, "first slice has no alert fan-out");
});

test("withdrawing hides a post and its links while restoring keeps its conversation", async (t) => {
  const { call, release, sqlite } = await fixture(t);
  const published = await release("team-a", "visibility", [buck], []);
  const post = message({ body: "Meet at the north field.", playIds: [buck.mediaId], releaseRevision: published.playerRelease.revision,
    event: { kind: "practice", title: "Friday walkthrough", date: "2026-12-11", startTime: "15:00", endTime: "16:00",
      timeZone: "America/New_York", location: "North field" } });
  assert.equal((await call("coach-a", "", post)).status, 201);
  const change = (user, action, visibilityRevision, seasonId = null) => call(user, "", {
    action, postId: post.id, visibilityRevision, seasonId, expectedActor: user, expectedTeamId: user === "admin-b" ? "team-b" : "team-a",
  });
  const link = `?post=${post.id}`;
  const thread = `${link}&thread=1`;
  const calendar = () => call("player-a", "?month=2026-12", null, {
    "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-a",
  }, "team-calendar");
  const comment = message({ id: crypto.randomUUID(), action: "comment", postId: post.id, body: "Got it, coach.", expectedActor: "player-a" });
  assert.equal((await call("player-a", "", comment)).status, 200);
  const pin = { action: "pin", postId: post.id, pinned: true, pinRevision: 0,
    seasonId: null, expectedActor: "coach-a", expectedTeamId: "team-a" };
  assert.equal((await call("coach-a", "", pin)).status, 200);

  assert.equal((await call("player-a", "?withdrawn=1")).status, 403);
  assert.equal((await change("player-a", "withdraw", 0)).status, 403);
  assert.equal((await change("coach-a-default", "withdraw", 0)).status, 403);
  sqlite.exec(`UPDATE staff_access SET permissions_json = '["feature:publish_team"]' WHERE user_id = 'coach-a-other'`);
  assert.equal((await change("coach-a-other", "withdraw", 0)).status, 403);
  assert.equal((await change("admin-b", "withdraw", 0)).status, 404);
  assert.equal((await change("coach-a", "withdraw", "0")).status, 422);
  const hide = await change("coach-a", "withdraw", 0);
  assert.equal(hide.status, 200);
  assert.ok(hide.body.withdrawnAt > 0);
  assert.equal(hide.body.visibilityRevision, 1);
  assert.equal(hide.body.pinRevision, 2);
  assert.deepEqual((await change("coach-a", "withdraw", 0)).body, hide.body);

  const feed = (await call("player-a")).body;
  assert.deepEqual(feed.posts, []);
  assert.equal(feed.pinnedPost, null);
  assert.deepEqual((await calendar()).body.events, []);
  for (const query of [link, `${thread}&message=${comment.id}`, `${link}&calendar=1`, `${link}&presentation=1`, `${link}&tutorial=buck-ready`]) {
    assert.equal((await call("player-a", query)).body.code, "stream_post_unavailable");
  }
  assert.equal((await call("coach-a", `${link}&edit=1`)).status, 404);
  assert.equal((await call("player-a", "", { ...comment, id: crypto.randomUUID() })).status, 404);
  assert.equal((await call("coach-a-default", "?withdrawn=1")).status, 403);
  assert.deepEqual((await call("coach-a-other", "?withdrawn=1")).body.posts, []);
  assert.deepEqual((await call("admin-a", "?withdrawn=1")).body.posts.map(({ id, text }) => [id, text]), [[post.id, "Friday walkthrough"]]);

  const alerts = sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count;
  const restored = await change("admin-a", "restore", 1);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.withdrawnAt, null);
  assert.equal(restored.body.visibilityRevision, 2);
  assert.equal((await change("coach-a", "withdraw", 0)).status, 409, "a stale retry cannot withdraw a restored post");
  assert.equal((await call("coach-a", "?withdrawn=1")).body.posts.length, 0);
  const visible = (await call("player-a", thread)).body;
  assert.equal(visible.post.id, post.id);
  assert.equal(visible.post.body, post.body);
  assert.equal(visible.post.revision, 0);
  assert.equal(visible.pinnedPostId, null);
  assert.deepEqual(visible.thread.messages.map(({ id, body }) => [id, body]), [[comment.id, comment.body]]);
  assert.equal((await calendar()).body.events[0].id, post.id);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count, alerts);
});

test("scheduled Board posts stay private until due and publish the normal event and alert once", async (t) => {
  const { env, call, sqlite, release } = await fixture(t);
  const firstRelease = await release("team-a", "first", [buck], []);
  const publishAt = Math.floor(Date.now() / 1000) + 3600;
  const draft = message({ action: "schedule", publishAt, timeZone: "America/New_York", notifyTeam: true,
    body: "Meet at the north field.", playIds: [buck.mediaId], releaseRevision: firstRelease.playerRelease.revision,
    event: { kind: "practice", title: "Friday walkthrough", date: "2026-12-11", startTime: "15:00", endTime: "16:00",
      timeZone: "America/New_York", location: "North field" } });
  const lookup = `?post=${draft.id}`;
  const calendar = () => call("player-a", "?month=2026-12", null, {
    "X-BC-Expected-Actor": "player-a", "X-BC-Expected-Team": "team-a",
  }, "team-calendar");
  const eventCount = () => sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count;
  const pending = await call("coach-a", "", draft);
  assert.equal(pending.status, 201, JSON.stringify(pending.body));
  assert.deepEqual(pending.body.item, { id: draft.id, text: "Friday walkthrough", publishAt, timeZone: "America/New_York",
    notifyTeam: true, hasTags: false, revision: 0, authorName: "Coach A", status: "scheduled" });
  assert.deepEqual((await call("coach-a", "", draft)).body, pending.body);
  assert.equal((await call("coach-a", "", { ...draft, action: "publish" })).status, 409);
  assert.equal((await call("player-a", "", { ...draft, expectedActor: "player-a" })).status, 403);
  assert.equal((await call("player-a", "?scheduled=1")).status, 403);
  assert.equal((await call("coach-a-default", "?scheduled=1")).status, 403);
  assert.deepEqual((await call("admin-b", "?scheduled=1")).body.items, []);
  sqlite.exec(`UPDATE staff_access SET permissions_json = '["feature:publish_team"]' WHERE user_id = 'coach-a-other'`);
  assert.deepEqual((await call("coach-a-other", "?scheduled=1")).body.items, []);
  assert.deepEqual((await call("admin-a", "?scheduled=1")).body.items, [pending.body.item]);
  assert.deepEqual((await call("player-a")).body.posts, []);
  assert.equal((await call("player-a", lookup)).status, 404);
  assert.deepEqual((await calendar()).body.events, []);
  assert.equal(eventCount(), 0);
  assert.equal((await publishDueTeamStreamPosts(env)).due, 0);

  const change = { action: "reschedule", postId: draft.id, seasonId: null, scheduleRevision: 0, expectedActor: "admin-a",
    expectedTeamId: "team-a", publishAt: publishAt + 3600, timeZone: "America/Chicago" };
  const changed = await call("admin-a", "", change);
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.item.publishAt, change.publishAt);
  assert.equal(changed.body.item.revision, 1);
  assert.deepEqual((await call("admin-a", "", change)).body, changed.body);
  assert.equal((await call("coach-a-other", "", { ...change, expectedActor: "coach-a-other", scheduleRevision: 1 })).status, 404);
  assert.equal((await call("admin-a", "", { ...change, action: "cancel-scheduled" })).status, 409);
  sqlite.exec("UPDATE teams SET time_zone = 'America/Chicago' WHERE id = 'team-a'");
  assert.equal((await call("coach-a", "?catalog=1")).body.timeZone, "America/Chicago");
  assert.equal((await call("coach-a", "?scheduled=1")).body.timeZone, "America/Chicago");

  await release("team-a", "changed but still released", [buck, verts], [], firstRelease);
  sqlite.prepare("UPDATE team_stream_scheduled_posts SET publish_at = unixepoch() - 1 WHERE id = ?").run(draft.id);
  const results = await Promise.all([publishDueTeamStreamPosts(env), publishDueTeamStreamPosts(env)]);
  assert.deepEqual(results.flatMap(({ published }) => published), [{ teamId: "team-a", postId: draft.id }]);
  const published = await call("player-a", lookup);
  assert.equal(published.body.post.body, draft.body);
  assert.equal(published.body.post.plays[0].id, buck.mediaId);
  assert.equal((await calendar()).body.events[0].id, draft.id);
  assert.deepEqual((await call("coach-a", "?scheduled=1")).body.items, []);
  assert.equal((await call("coach-a", "", draft)).body.item.status, "published");
  assert.equal(eventCount(), 1);
});

test("a scheduled post cannot publish after cancellation or an audience authorization change", async (t) => {
  const { env, call, sqlite, release, beforeInsert } = await fixture(t);
  const firstRelease = await release("team-a", "first", [buck], []);
  const publishAt = Math.floor(Date.now() / 1000) + 3600;
  const draft = (fields) => message({ action: "schedule", publishAt, timeZone: "UTC", notifyTeam: true, ...fields });
  const canceled = draft();
  const revoked = draft();
  const missingAttachment = draft({ expectedActor: "admin-a", playIds: [buck.mediaId], releaseRevision: firstRelease.playerRelease.revision });
  assert.equal((await call("coach-a", "", canceled)).status, 201);
  assert.equal((await call("coach-a", "", revoked)).status, 201);
  assert.equal((await call("admin-a", "", missingAttachment)).status, 201);
  assert.equal((await call("coach-a", "", draft({ timeZone: "Mars/City" }))).body.code, "stream_invalid_schedule");
  assert.equal((await call("coach-a", "", draft({ publishAt: 1 }))).body.code, "stream_invalid_schedule");
  assert.equal((await call("coach-a", "", draft({ poll: { question: "Friday?", options: ["Yes", "No"],
    closesAt: publishAt, resultsVisibility: "live" } }))).body.code, "stream_invalid_schedule");

  const cancellation = { action: "cancel-scheduled", postId: canceled.id, seasonId: null, scheduleRevision: 0,
    expectedActor: "coach-a", expectedTeamId: "team-a" };
  const due = sqlite.prepare("UPDATE team_stream_scheduled_posts SET publish_at = unixepoch() - 1 WHERE id = ?");
  due.run(canceled.id);
  beforeInsert(async () => {
    assert.deepEqual((await call("coach-a", "", cancellation)).body, { ok: true, seasonId: null, postId: canceled.id });
  });
  assert.deepEqual(await publishDueTeamStreamPosts(env), { due: 1, published: [], blocked: 0, deferred: 0 });
  assert.equal((await call("coach-a", "", cancellation)).status, 200);
  assert.equal((await call("coach-a", "", canceled)).body.code, "stream_schedule_changed");
  assert.equal(sqlite.prepare("SELECT payload_json FROM team_stream_scheduled_posts WHERE id = ?").get(canceled.id).payload_json, null);

  sqlite.exec("DELETE FROM staff_access WHERE user_id = 'coach-a'");
  await release("team-a", "now unavailable", [verts], [], firstRelease);
  due.run(revoked.id);
  due.run(missingAttachment.id);
  assert.deepEqual(await publishDueTeamStreamPosts(env), { due: 2, published: [], blocked: 2, deferred: 0 });
  const oldRows = (await call("admin-a", "?scheduled=1")).body.items;
  assert.equal(oldRows.find(({ id }) => id === revoked.id).status, "blocked");
  assert.match(oldRows.find(({ id }) => id === revoked.id).error, /publishing access changed/);
  assert.match(oldRows.find(({ id }) => id === missingAttachment.id).error, /attached play or practice changed/);
  assert.deepEqual((await call("player-a")).body.posts, []);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count, 0);
});

function futurePractice() {
  const start = Date.now() + 2 * 86400_000;
  const begins = new Date(start).toISOString();
  const ends = new Date(start + 3600_000).toISOString();
  return {
    kind: "practice", title: "Saturday walkthrough", timeZone: "UTC",
    date: begins.slice(0, 10), startTime: begins.slice(11, 16),
    endDate: ends.slice(0, 10), endTime: ends.slice(11, 16),
  };
}

function reminderRequests(call, postId) {
  const endpoint = "team-stream-reminders";
  const read = (user = "coach-a") => call(user, `?post=${postId}`, null,
    { "X-BC-Expected-Actor": user, "X-BC-Expected-Team": user === "admin-b" ? "team-b" : "team-a" }, endpoint);
  const write = (form, user = "coach-a") => call(user, "", {
    expectedActor: user, expectedTeamId: "team-a", seasonId: null, postId, ...form,
  }, {}, endpoint);
  const schedule = (kind, fields = {}) => ({
    action: "schedule", id: crypto.randomUUID(), kind,
    sendAt: Math.floor(Date.now() / 1000) + 3600, timeZone: "UTC", ...fields,
  });
  return { read, write, schedule };
}

function moveReminderToNow(sqlite, id) {
  sqlite.prepare("UPDATE team_stream_reminders SET send_at = unixepoch() - 1 WHERE id = ?").run(id);
}

function queuedReminderIds(sqlite, postId) {
  return sqlite.prepare(`SELECT id, recipient_user_id FROM notification_outbox
    WHERE deep_link = ? AND notification_type = 'team_reminder' ORDER BY recipient_user_id`)
    .all(`bulletin:${postId}`);
}

test("staff schedule or cancel reminders for the current published event", async (t) => {
  const { call, sqlite } = await fixture(t);
  const event = message({ event: futurePractice() });
  assert.equal((await call("coach-a", "", event)).status, 201);
  sqlite.prepare("UPDATE staff_access SET permissions_json = ? WHERE user_id = ?")
    .run('["feature:publish_team"]', "coach-a");
  const { read, write, schedule } = reminderRequests(call, event.id);
  const options = await read();
  assert.equal(options.status, 200, JSON.stringify(options.body));
  assert.deepEqual(new Set(options.body.kinds.map(({ kind }) => kind)), new Set(["event", "rsvp"]));
  assert.equal((await read("player-a")).status, 403);
  assert.equal((await read("admin-b")).status, 404);
  assert.equal((await read("coach-a-other")).status, 403);
  assert.equal((await read("admin-a")).status, 200);

  const eventTarget = options.body.kinds.find(({ kind }) => kind === "event");
  assert.equal(eventTarget.targetRevision, 0);
  const invalid = await write(schedule("event", { sendAt: eventTarget.deadlineAt }));
  assert.equal(invalid.body.code, "stream_invalid_reminder");
  assert.equal((await write(schedule("review"))).body.code, "stream_invalid_reminder");
  assert.equal((await write(schedule("event", { timeZone: "Mars/Nowhere" }))).body.code, "stream_invalid_reminder");
  const wrongAccount = await write(schedule("event", { expectedActor: "admin-a" }));
  assert.equal(wrongAccount.body.code, "stream_account_changed");
  assert.equal((await write(schedule("event", { expectedDeadlineAt: eventTarget.deadlineAt - 1 }))).body.code,
    "stream_reminder_changed");
  const first = schedule("event", { expectedDeadlineAt: eventTarget.deadlineAt, expectedTargetRevision: eventTarget.targetRevision });
  const created = await write(first);
  assert.equal(created.body.ok, true, JSON.stringify(created.body));
  assert.equal((await write(first)).body.ok, true, "exact retries reuse the scheduled reminder");
  assert.equal((await write({ ...first, sendAt: first.sendAt + 120 })).body.code, "stream_reminder_conflict");
  const duplicate = await Promise.all([write(schedule("rsvp")), write(schedule("rsvp"))]);
  assert.equal(duplicate.filter(({ body }) => body.ok).length, 1);
  assert.ok(duplicate.some(({ body }) => body.code === "stream_reminder_conflict"));
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM team_stream_reminders WHERE status = 'scheduled'").get().n, 2);
  const cancel = { action: "cancel", id: first.id };
  assert.equal((await write(cancel, "admin-a")).body.ok, true);
  assert.equal((await write(cancel)).body.ok, true, "cancellation receipts are replay-safe");
  const expired = schedule("event");
  assert.equal((await write(expired)).body.ok, true, "canceled slots can be scheduled again");
  sqlite.prepare(`UPDATE team_stream_reminders SET send_at = unixepoch() - 120, deadline_at = unixepoch() - 60
    WHERE id = ?`).run(expired.id);
  const available = await read();
  assert.ok(!available.body.reminders.some(({ id }) => id === expired.id), "expired schedules are hidden");
  const replacement = await write(schedule("event"));
  assert.equal(replacement.body.ok, true, "an expired reminder does not block an available target");
  assert.equal(replacement.body.reminders.find(({ id }) => id === expired.id).status, "canceled");

  const changedEvent = await call("coach-a", "", message({
    action: "event-update", id: event.id, editId: crypto.randomUUID(), expectedRevision: 0,
    event: { ...event.event, title: "Updated walkthrough" },
  }));
  assert.equal(changedEvent.status, 200, JSON.stringify(changedEvent.body));
  assert.equal((await write(schedule("event", { expectedTargetRevision: eventTarget.targetRevision }))).body.code,
    "stream_reminder_changed");
  assert.equal((await write(first)).body.reminder.status, "canceled", "a stale retry leaves the original reminder canceled");

  const other = message({ audience: { kind: "staff" }, event: futurePractice() });
  assert.equal((await call("coach-a", "", other)).status, 201);
  const staff = reminderRequests(call, other.id);
  assert.notEqual((await staff.write(staff.schedule("event"))).body.ok, true);
});

test("event and RSVP reminders honor audience, response, replay, and event cancellation", async (t) => {
  const { call, env, groups, sqlite } = await audienceFixture(t);
  const groupEvent = message({ event: futurePractice(), audience: groups("receivers") });
  const rsvpEvent = message({ event: futurePractice() });
  for (const draft of [groupEvent, rsvpEvent]) assert.equal((await call("coach-a", "", draft)).status, 201);
  const group = reminderRequests(call, groupEvent.id);
  const whole = reminderRequests(call, rsvpEvent.id);
  const visit = (user, postId, status) => call(user, "", {
    expectedActor: user, expectedTeamId: "team-a", postId, seasonId: null,
    status, eventSequence: 0, expectedRevision: 0, operationId: crypto.randomUUID(),
  }, {}, "team-event-rsvp");
  assert.equal((await visit("player-a", rsvpEvent.id, "going")).status, 200);
  const firstReminder = group.schedule("event");
  const secondReminder = whole.schedule("rsvp");
  assert.equal((await group.write(firstReminder)).body.ok, true);
  assert.equal((await whole.write(secondReminder)).body.ok, true);
  const envelopes = [];
  env.NOTIFICATION_QUEUE = { async send(body) { envelopes.push(body); } };
  assert.equal((await dispatchDueTeamStreamReminders(env)).due, 0);
  moveReminderToNow(sqlite, firstReminder.id);
  moveReminderToNow(sqlite, secondReminder.id);
  await Promise.all([
    dispatchDueTeamStreamReminders(env, { limit: 2 }),
    dispatchDueTeamStreamReminders(env, { limit: 2 }),
  ]);
  const groupDelivery = queuedReminderIds(sqlite, groupEvent.id);
  const rsvpDelivery = queuedReminderIds(sqlite, rsvpEvent.id);
  assert.deepEqual(groupDelivery.map(({ recipient_user_id }) => recipient_user_id), ["player-a"]);
  assert.deepEqual(rsvpDelivery.map(({ recipient_user_id }) => recipient_user_id), ["player-a-other"]);
  assert.ok(envelopes.length > 0);
  assert.equal((await dispatchDueTeamStreamReminders(env)).due, 0, "the clock does not materialize the same alerts again");
  assert.equal((await visit("player-a-other", rsvpEvent.id, "not_going")).status, 200);
  assert.equal((await claimNotificationOutboxDelivery(env.DB, rsvpDelivery[0].id)).state, "cancelled");

  const stop = await call("coach-a", "", message({
    action: "event-cancel", id: groupEvent.id, editId: crypto.randomUUID(), expectedRevision: 0,
  }));
  assert.equal(stop.status, 200, JSON.stringify(stop.body));
  assert.equal((await claimNotificationOutboxDelivery(env.DB, groupDelivery[0].id)).state, "cancelled");
  assert.equal((await getNotificationOutboxDeliveryState(env.DB, groupDelivery[0].id)).state, "cancelled");
  assert.equal(sqlite.prepare("SELECT id FROM notifications WHERE id = ?").get(groupDelivery[0].id), undefined);
});

test("a play review reminder goes only to players with released items left to review", async (t) => {
  const { call, env, sqlite, release } = await fixture(t);
  const first = await release("team-a", "full review", [buck, verts], []);
  const post = message({
    releaseRevision: first.playerRelease.revision, playIds: [buck.mediaId, verts.mediaId],
    playReview: { dueDate: futurePractice().date },
  });
  const created = await call("coach-a", "", post);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const version = created.body.post.playReview.version;
  const complete = (user) => call(user, "", {
    expectedActor: user, expectedTeamId: "team-a", postId: post.id, version, playId: buck.mediaId, seasonId: null,
  }, {}, "team-play-review");
  assert.equal((await complete("player-a")).status, 200);
  const review = reminderRequests(call, post.id);
  const reminder = review.schedule("review");
  assert.equal((await review.write(reminder)).body.ok, true);
  await release("team-a", "one play is retired", [buck], [], first);
  moveReminderToNow(sqlite, reminder.id);
  env.NOTIFICATION_QUEUE = { async send() {} };
  assert.equal((await dispatchDueTeamStreamReminders(env)).dispatched, 1);
  const deliveries = queuedReminderIds(sqlite, post.id);
  assert.deepEqual(deliveries.map(({ recipient_user_id }) => recipient_user_id), ["player-a-other"],
    "a retired item doesn't make a finished checklist incomplete");
  const claim = await claimNotificationOutboxDelivery(env.DB, deliveries[0].id);
  assert.equal(claim.state, "claimed");
  assert.equal(await recheckTeamStreamReminderDelivery(env.DB, claim.delivery), true);
  assert.equal((await complete("player-a-other")).status, 200);
  assert.equal(await recheckTeamStreamReminderDelivery(env.DB, claim.delivery), false,
    "an item completed while the notice was being prepared stops the push");
});

test("Bulletin Board pagination keeps its order on tied timestamps", async (t) => {
  const { call, sqlite } = await fixture(t);
  const add = sqlite.prepare(`INSERT INTO team_stream_posts
    (team_id, season_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at)
    VALUES ('team-a', NULL, ?, 'account:coach-a', 'Coach A', 'Team post', '[]', '[]', 100)`);
  const ids = Array.from({ length: 25 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  ids.forEach((id) => add.run(id));
  const first = await call("player-a");
  const second = await call("player-a", `?before=${encodeURIComponent(first.body.nextCursor)}`);
  assert.equal(first.body.posts.length, 20);
  assert.equal(second.body.nextCursor, null);
  assert.deepEqual([...first.body.posts, ...second.body.posts].map(({ id }) => id), ids.reverse());
  assert.equal((await call("player-a", "?before=bad")).status, 400);

  const olderId = second.body.posts.at(-1).id;
  const setVisibility = (action, visibilityRevision) => call("coach-a", "", {
    action, visibilityRevision, postId: olderId, seasonId: null, expectedActor: "coach-a", expectedTeamId: "team-a",
  });
  assert.equal(first.body.feedVisibilityRevision, 0);
  assert.equal((await setVisibility("withdraw", 0)).status, 200);
  assert.equal((await call("player-a")).body.feedVisibilityRevision, 1, "a withdrawal on an older page invalidates cached pages");
  assert.equal((await setVisibility("restore", 1)).status, 200);
  assert.equal((await call("player-a")).body.feedVisibilityRevision, 2);
});

const audienceRoster = [
  { id: "roster-receiver", accountUsername: "pa@example.test", name: "Player A", position: "WR", tags: ["captains"] },
  { id: "roster-qb", accountUsername: "pao@example.test", name: "Player Other", position: "QB" },
];

async function audienceFixture(t, practices = []) {
  const f = await fixture(t);
  const first = await f.release("team-a", "audience roster", [buck, verts], practices, null, audienceRoster);
  const directory = await f.call("coach-a", "?tags=1&kind=group");
  assert.equal(directory.status, 200);
  return { ...f, first, groups: (...groupIds) => ({ kind: "groups", groupIds, revision: directory.body.revision }) };
}

test("Bulletin Board can copy a visible post into a safe fresh draft without sending or broadening its audience", async (t) => {
  const { call, sqlite, first, groups, release } = await audienceFixture(t, [walk]);
  const clips = [{ uid: "copy-buck", playId: buck.mediaId }, { uid: "copy-verts", playId: verts.mediaId }];
  for (const clip of clips) seedTutorial(sqlite, { ...clip, label: clip.uid });
  const body = "@Player A review @Gun Buck Sweep and @Doubles Verts";
  const mention = (id, text) => ({ kind: "play", id, start: body.indexOf(text), end: body.indexOf(text) + text.length });
  const receiverGroups = groups("receivers");
  const format = [{ start: body.indexOf("review"), end: body.indexOf("review") + 6, bold: true }];
  const event = { ...futurePractice(), date: "2020-12-04", location: "Field 2", practiceId: walk.id };
  const original = message({
    body, bodyFormat: format, playIds: [buck.mediaId, verts.mediaId],
    mentions: [mention(buck.mediaId, "@Gun Buck Sweep"), mention(verts.mediaId, "@Doubles Verts")],
    tutorials: clips, event, playReview: { dueDate: event.date, practiceId: walk.id }, requiresAcknowledgment: true,
    poll: { question: "Which start?", options: ["Walkthrough", "Indy"], resultsVisibility: "after_close",
      closesAt: Math.floor(Date.now() / 1000) + 3600 },
    audience: receiverGroups, notifyTeam: true, releaseRevision: first.playerRelease.revision,
    tags: [{ kind: "player", id: "player-a", start: 0, end: "@Player A".length }], tagsRevision: receiverGroups.revision,
  });
  const published = await call("coach-a", "", original);
  assert.equal(published.status, 201, JSON.stringify(published.body));

  const copyLink = `?post=${original.id}&duplicate=1`;
  const counts = () => ["team_stream_posts", "team_stream_notification_events", "notification_outbox"]
    .map((name) => sqlite.prepare(`SELECT count(*) AS n FROM ${name}`).get().n);
  const beforeCopy = counts();
  for (const actor of ["coach-a", "admin-a"]) {
    const response = await call(actor, copyLink);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    const { sourcePostId, draft, skippedReferences } = response.body;
    assert.equal(sourcePostId, original.id);
    assert.equal(response.body.releaseRevision, first.playerRelease.revision);
    assert.equal(skippedReferences, 0);
    assert.equal(draft.body, body);
    assert.deepEqual(draft.bodyFormat, format);
    assert.deepEqual(draft.plays.map(({ id }) => id), original.playIds);
    assert.equal(draft.mentions.length, 2);
    assert.deepEqual(draft.tutorials.map(({ uid }) => uid), clips.map(({ uid }) => uid));
    assert.deepEqual(draft.audience, receiverGroups);
    assert.equal(draft.reviewAudience, true);
    assert.deepEqual(draft.tags, []);
    assert.equal(draft.notifyTeam, false);
    assert.equal(draft.requiresAcknowledgment, true);
    assert.deepEqual(draft.event, { ...event, date: "", endDate: "", dateOnly: !event.startTime, practiceLabel: walk.name });
    assert.deepEqual(draft.playReview, { dueDate: "", source: "practice", practiceId: walk.id, practiceLabel: walk.name });
    assert.deepEqual(draft.poll, { question: "Which start?", options: ["Walkthrough", "Indy"],
      resultsVisibility: "after_close", closes: "" });
    assert.doesNotMatch(JSON.stringify(draft), /pa@example\.test|roster-receiver|tagRecipients|schedule|reminder|myVote|completedPlayIds/);
  }
  assert.deepEqual(counts(), beforeCopy);
  assert.equal((await call("player-a", copyLink)).status, 403);
  assert.equal((await call("coach-a-other", copyLink)).status, 403);
  assert.equal((await call("admin-b", copyLink)).status, 404);
  assert.equal((await call("coach-a", copyLink, null, { "X-BC-Expected-Actor": "admin-a", "X-BC-Expected-Team": "team-a" })).status, 409);

  const current = await release("team-a", "retired copied references", [{ ...buck, play: "Renamed sweep" }], [], first, [audienceRoster[1]]);
  const copy = (await call("coach-a", copyLink)).body;
  assert.equal(copy.ok, true);
  assert.equal(copy.releaseRevision, current.playerRelease.revision);
  assert.deepEqual(copy.draft.plays.map(({ label }) => label), ["Gun Renamed sweep"]);
  assert.deepEqual(copy.draft.mentions, [], "withdrawn and renamed mentions remain plain text");
  assert.equal(copy.draft.body, body);
  assert.deepEqual(copy.draft.tutorials.map(({ uid }) => uid), [clips[0].uid]);
  assert.equal(copy.draft.event.practiceId, undefined);
  assert.equal(copy.draft.playReview.practiceId, "");
  assert.equal(copy.draft.audience.kind, "groups", "missing groups cannot widen the audience");
  assert.deepEqual(copy.draft.audience.groupIds, []);
  assert.equal(copy.draft.reviewAudience, true);
  assert.equal(copy.skippedReferences, 6);

  const calendarOnly = message({ event: futurePractice(), postToBulletin: false });
  assert.equal((await call("coach-a", "", calendarOnly)).status, 201);
  assert.equal((await call("coach-a", `?post=${calendarOnly.id}&duplicate=1&calendarDetail=1`)).status, 404);
  assert.equal((await call("coach-a", "?duplicate=1")).status, 404);

  const staff = message({ audience: { kind: "staff" } });
  assert.equal((await call("coach-a", "", staff)).status, 201);
  assert.deepEqual((await call("coach-a", `?post=${staff.id}&duplicate=1`)).body.draft.audience, { kind: "staff" });
  assert.equal((await call("coach-a", "", { action: "withdraw", postId: original.id, expectedActor: "coach-a", expectedTeamId: "team-a",
    seasonId: null, visibilityRevision: 0 })).status, 200);
  assert.equal((await call("coach-a", copyLink)).status, 404);

  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await call("coach-a", `?post=${staff.id}&duplicate=1`)).status, 404);
});

test("Saved Bulletin Board posts are personal, scoped to visible posts, and silent", async (t) => {
  const { env, call, sqlite, groups } = await audienceFixture(t);
  const open = message({ body: "Team schedule" });
  const group = message({ body: "Receiver notes", audience: groups("receivers") });
  const staff = message({ body: "Staff notes", audience: { kind: "staff" } });
  const calendarOnly = message({ event: futurePractice(), postToBulletin: false });
  const otherTeam = message({ expectedActor: "admin-b", expectedTeamId: "team-b" });
  for (const post of [open, group, staff, calendarOnly]) assert.equal((await call("coach-a", "", post)).status, 201);
  assert.equal((await call("admin-b", "", otherTeam)).status, 201);
  const pin = { action: "pin", postId: open.id, pinned: true, pinRevision: 0,
    seasonId: null, expectedActor: "coach-a", expectedTeamId: "team-a" };
  assert.equal((await call("coach-a", "", pin)).status, 200);

  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const changeSaved = (user, postId, saved, overrides = {}, headers = {}) => call(user, "", {
    action: "save-post", postId, saved, seasonId: null, expectedActor: user, expectedTeamId: "team-a", ...overrides,
  }, headers);
  const savedPosts = async (user) => {
    const response = await call(user, "?filter=saved");
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    assert.equal(response.body.pinnedPost, null);
    assert.ok(response.body.posts.every(({ saved }) => saved === true));
    return response.body.posts.map(({ id }) => id);
  };

  const first = await changeSaved("player-a", group.id, true);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body, { ok: true, seasonId: null, postId: group.id, saved: true, savedAt: now });
  now += 1;
  assert.deepEqual((await changeSaved("player-a", group.id, true)).body, first.body, "a retry preserves save order");
  assert.equal((await changeSaved("player-a", open.id, true)).status, 200);
  assert.deepEqual(await savedPosts("player-a"), [open.id, group.id]);
  assert.deepEqual(await savedPosts("player-a-other"), []);
  assert.deepEqual(await savedPosts("admin-a"), []);

  const playerFeed = (await call("player-a")).body;
  assert.equal(playerFeed.pinnedPost.saved, true);
  assert.ok(playerFeed.posts.every(({ saved }) => saved === true));
  assert.equal((await call("player-a", `?post=${open.id}&thread=1`)).body.post.saved, true);
  assert.equal((await call("player-a-other", `?post=${open.id}`)).body.post.saved, undefined);
  assert.equal((await call("player-a-other")).body.pinnedPost.saved, undefined);
  assert.equal((await call("admin-a", `?post=${open.id}`)).body.post.saved, undefined);
  assert.equal((await changeSaved("player-a", staff.id, true)).status, 404);
  assert.equal((await changeSaved("player-a-other", group.id, true)).status, 404);
  assert.equal((await changeSaved("player-a", calendarOnly.id, true)).status, 404);
  assert.equal((await changeSaved("player-a", otherTeam.id, true)).status, 404);
  assert.equal((await changeSaved("player-b", open.id, true, { expectedTeamId: "team-b" })).status, 404);
  assert.equal((await changeSaved("player-a", open.id, true, { expectedActor: "player-a-other" })).body.code, "stream_account_changed");
  assert.equal((await changeSaved("player-a", open.id, "true")).status, 422);
  assert.equal((await call("player-a", "?filter=saved", null, {
    "X-BC-Expected-Actor": "player-a-other", "X-BC-Expected-Team": "team-a",
  })).body.code, "stream_account_changed");

  assert.equal((await changeSaved("coach-a-default", staff.id, true)).status, 200, "publishing permission is not needed");
  assert.deepEqual(await savedPosts("coach-a-default"), [staff.id]);
  env.AUTH_PRIMARY_TEAM_ID = "team-a";
  const legacyHeaders = async (role) => ({
    Cookie: (await createSessionCookie({ username: role, role }, env)).split(";")[0],
  });
  const legacyPlayer = await legacyHeaders("player");
  const legacyCoach = await legacyHeaders("coach");
  assert.equal((await call("player", "?filter=saved", null, legacyPlayer)).body.code, "stream_saved_account_required");
  assert.equal((await changeSaved("player", open.id, true, {}, legacyPlayer)).status, 403);
  assert.equal((await changeSaved("coach", group.id, true, {}, legacyCoach)).status, 200);
  assert.deepEqual((await call("coach", "?filter=saved", null, legacyCoach)).body.posts.map(({ id }) => id), [group.id]);

  const visibility = (action, visibilityRevision) => call("coach-a", "", {
    ...pin, action, postId: group.id, visibilityRevision,
  });
  assert.equal((await visibility("withdraw", 0)).status, 200);
  assert.deepEqual(await savedPosts("player-a"), [open.id]);
  assert.equal((await changeSaved("player-a", group.id, false)).status, 404);
  assert.equal((await visibility("restore", 1)).status, 200);
  assert.deepEqual(await savedPosts("player-a"), [open.id, group.id]);

  const removed = await changeSaved("player-a", open.id, false);
  assert.deepEqual(removed.body, { ok: true, seasonId: null, postId: open.id, saved: false });
  assert.deepEqual((await changeSaved("player-a", open.id, false)).body, removed.body);
  assert.deepEqual(await savedPosts("player-a"), [group.id]);
  assert.equal((await call("player-a", `?post=${open.id}`)).body.post.saved, undefined);

  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.deepEqual(await savedPosts("player-a"), []);
  assert.equal((await changeSaved("player-a", group.id, true)).body.code, "stream_season_changed");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events").get().count, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM notifications").get().count, 0);
});

test("Saved Bulletin Board posts page in bookmark order and fence a competing withdrawal", async (t) => {
  const { call, sqlite, beforeSave } = await fixture(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const insert = sqlite.prepare(`INSERT INTO team_stream_posts
    (team_id, season_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at)
    VALUES ('team-a', NULL, ?, 'account:coach-a', 'Coach A', 'Team post', '[]', '[]', ?)`);
  const ids = Array.from({ length: 26 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  ids.forEach((id, index) => insert.run(id, index));
  const save = (postId) => call("player-a", "", {
    action: "save-post", postId, saved: true, seasonId: null, expectedActor: "player-a", expectedTeamId: "team-a",
  });
  const next = (before = "") => call("player-a", `?filter=saved${before ? `&before=${encodeURIComponent(before)}` : ""}`);
  for (const id of ids.slice(1, -1)) assert.equal((await save(id)).status, 200);
  now += 1;
  assert.equal((await save(ids[0])).status, 200, "a recently saved old post comes first");
  const first = await next();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.posts.length, 20);
  assert.ok(first.body.nextCursor);
  const second = await next(first.body.nextCursor);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.nextCursor, null);
  assert.deepEqual([...first.body.posts, ...second.body.posts].map(({ id }) => id),
    [ids[0], ...ids.slice(1, -1).reverse()]);
  assert.equal((await next("bad")).status, 400);

  beforeSave(() => sqlite.prepare("UPDATE team_stream_posts SET withdrawn_at = unixepoch() WHERE id = ?").run(ids.at(-1)));
  assert.equal((await save(ids.at(-1))).status, 404);
  assert.equal(sqlite.prepare("SELECT 1 FROM team_stream_saved_posts WHERE post_id = ?").get(ids.at(-1)), undefined);
});

test("conversation alerts are personal and available only on visible Bulletin Board posts", async (t) => {
  const { call, sqlite, groups } = await audienceFixture(t);
  const post = message({ audience: groups("receivers") });
  const calendar = message({ event: futurePractice(), postToBulletin: false });
  for (const draft of [post, calendar]) assert.equal((await call("coach-a", "", draft)).status, 201);

  const preference = (user, value, overrides = {}) => call(user, "", {
    action: "conversation-preference", postId: post.id, preference: value, seasonId: null, expectedActor: user,
    expectedTeamId: user === "player-b" ? "team-b" : "team-a", ...overrides,
  });
  const state = (user, id = post.id) => call(user, `?post=${id}&conversation=1`);

  assert.equal((await state("player-a")).body.conversationPreference, "default");
  assert.equal((await preference("player-a", "follow")).body.conversationPreference, "follow");
  assert.equal((await preference("player-a", "follow")).status, 200);
  assert.equal((await state("player-a")).body.conversationPreference, "follow");
  assert.equal((await call("player-a")).body.posts[0].conversationPreference, "follow");
  assert.equal((await call("player-a", `?post=${post.id}&thread=1`)).body.post.conversationPreference, "follow");
  assert.equal((await state("coach-a-other")).body.conversationPreference, "default", "another account sees its own setting");
  assert.equal((await preference("coach-a-other", "mute")).body.conversationPreference, "mute", "team publishing permission is unnecessary");
  assert.equal((await preference("player-a", "default")).body.conversationPreference, "default");
  assert.equal((await state("coach-a-other")).body.conversationPreference, "mute");
  assert.match((await state("player-a")).headers.get("Cache-Control"), /no-store/i);

  for (const user of ["player-a-other", "player-b"]) {
    assert.equal((await state(user)).status, 404);
    assert.equal((await preference(user, "follow")).status, 404);
  }
  assert.equal((await state("player-a", calendar.id)).status, 404);
  assert.equal((await preference("player-a", "follow", { postId: calendar.id })).status, 404);
  assert.equal((await preference("player-a", "follow", { expectedActor: "player-a-other" })).body.code, "stream_account_changed");
  assert.ok((await preference("player-a", "invalid")).status >= 400);
  assert.equal((await preference("player-a", "mute")).body.conversationPreference, "mute");
  const visibility = { postId: post.id, seasonId: null, expectedActor: "coach-a", expectedTeamId: "team-a" };
  assert.equal((await call("coach-a", "", { ...visibility, action: "withdraw", visibilityRevision: 0 })).status, 200);
  assert.equal((await state("player-a")).status, 404);
  assert.equal((await preference("player-a", "follow")).status, 404);
  assert.equal((await call("coach-a", "", { ...visibility, action: "restore", visibilityRevision: 1 })).status, 200);
  assert.equal((await state("player-a")).body.conversationPreference, "mute");

  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'next', 'Next season')");
  assert.equal((await preference("player-a", "follow")).body.code, "stream_season_changed");
  assert.equal((await state("player-a")).status, 404);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM notifications").get().count, 0);
});

test("following adds only new conversation alerts and muting keeps direct messages and team notices", async (t) => {
  const { env, call, sqlite } = await audienceFixture(t);
  const tick = Date.now();
  sqlite.function("unixepoch", { varargs: true }, (precision) => precision === "subsec" ? tick / 1000 : Math.floor(tick / 1000));
  const post = message({ body: "Review before practice." });
  assert.equal((await call("coach-a", "", post)).status, 201);
  const write = (user, action, fields) => call(user, "", {
    action, postId: post.id, seasonId: null, expectedActor: user, expectedTeamId: "team-a", ...fields,
  });
  const send = async (user, action, body, fields = {}) => {
    const result = await write(user, action, { id: crypto.randomUUID(), body, ...fields });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.message.id;
  };
  const alertRows = (id) => sqlite.prepare("SELECT user_id, type FROM notifications WHERE deep_link = ? ORDER BY user_id")
    .all(`bulletin:${post.id}${id ? `?message=${id}` : ""}`);
  const recipients = (id) => alertRows(id).map(({ user_id }) => user_id);
  const setPreference = (user, preference) => write(user, "conversation-preference", { preference });
  const comment = await send("player-a-other", "comment", "I have a note about the next practice.");
  const oldReply = await send("coach-a", "reply", "Bring it to practice.", { parentId: comment });
  assert.deepEqual(recipients(oldReply), ["player-a-other"]);

  assert.equal((await setPreference("player-a", "follow")).body.conversationPreference, "follow");
  const oldEvent = `bulletin:reply:team-a:${oldReply}`;
  sqlite.prepare("UPDATE team_stream_notification_events SET processed_at = NULL WHERE event_key = ?").run(oldEvent);
  await reconcileTeamStreamNotificationEvent(env.DB, oldEvent);
  assert.deepEqual(recipients(oldReply), ["player-a-other"], "an earlier same-tick event does not alert the new follower");

  const own = await send("player-a", "comment", "I will bring the scout cards.");
  assert.deepEqual(recipients(own), [], "a follower does not get alerts for their own comments");
  const update = await send("coach-a", "comment", "Bring your wristbands too.");
  assert.deepEqual(alertRows(update).map(({ user_id, type }) => [user_id, type]), [["player-a", "bulletin_activity"]]);
  const newReply = await send("coach-a", "reply", "Good. Thank you.", { parentId: own });
  assert.deepEqual(recipients(newReply), ["player-a"], "a direct reply and a follow do not send two alerts");
  const pending = sqlite.prepare("SELECT id FROM notification_outbox WHERE deep_link = ? AND recipient_user_id = 'player-a'")
    .get(`bulletin:${post.id}?message=${update}`);
  assert.ok(pending);

  assert.equal((await setPreference("player-a", "mute")).body.conversationPreference, "mute");
  assert.deepEqual(recipients(update), ["player-a"], "existing Updates history stays visible");
  assert.equal((await claimNotificationOutboxDelivery(env.DB, pending.id)).state, "cancelled");
  assert.deepEqual(recipients(update), ["player-a"], "canceling the pending push preserves the Updates item");
  const general = await send("coach-a", "comment", "Start at the south end of the field.");
  assert.deepEqual(recipients(general), []);
  const direct = await send("player-a-other", "reply", "I can bring extras.", { parentId: own });
  assert.deepEqual(recipients(direct), ["player-a"]);
  const tagDirectory = (await call("coach-a", "?tags=1")).body;
  const tagged = await send("coach-a", "comment", "Thanks @Player A", {
    tagsRevision: tagDirectory.revision, tags: [{ kind: "player", id: "player-a", start: 7, end: 16 }],
  });
  assert.deepEqual(alertRows(tagged).map(({ user_id, type }) => [user_id, type]), [["player-a", "mention"]]);

  assert.equal((await setPreference("coach-a", "mute")).body.conversationPreference, "mute");
  const question = await send("player-a", "question", "Which sideline are we using?");
  assert.deepEqual(recipients(question), ["admin-a", "coach-a-default"], "an unassigned question can still reach eligible unmuted coaches");
  const answer = await send("coach-a", "answer", "The home sideline.", { parentId: question });
  assert.deepEqual(alertRows(answer).map(({ user_id, type }) => [user_id, type]), [["player-a", "coach_reply"]]);
  const corrected = { ...post, action: "edit", editId: crypto.randomUUID(), expectedRevision: 0, body: "Review at four.", notifyTeam: true };
  assert.equal((await call("coach-a", "", corrected)).status, 200);
  assert.deepEqual(alertRows().map(({ user_id, type }) => [user_id, type]), [
    ["player-a", "team_announcement"], ["player-a-other", "team_announcement"],
  ]);
  const { notifications: inbox } = await getNotifications(env.DB, "player-a");
  const noticeIndex = inbox.findIndex(({ type }) => type === "team_announcement");
  const activityIndex = inbox.findIndex(({ type }) => type === "bulletin_activity");
  assert.ok(noticeIndex >= 0 && activityIndex > noticeIndex, "a direct team notice ranks above followed activity");
  const whileMuted = await send("coach-a", "reply", "Bring the second copy.", { parentId: comment });
  assert.equal((await setPreference("player-a", "follow")).body.conversationPreference, "follow");
  const missedEvent = `bulletin:reply:team-a:${whileMuted}`;
  sqlite.prepare("UPDATE team_stream_notification_events SET processed_at = NULL WHERE event_key = ?").run(missedEvent);
  await reconcileTeamStreamNotificationEvent(env.DB, missedEvent);
  assert.deepEqual(recipients(whileMuted), ["player-a-other"], "following again does not replay activity received while muted");
});

test("Bulletin Board feed filters apply to the full authorized conversation", async (t) => {
  const { call, sqlite, first, groups } = await audienceFixture(t);
  const cards = {
    announcement: message({ body: "Wear team colors" }),
    event: message({ event: futurePractice(), audience: groups("receivers") }),
    review: message({ playIds: [buck.mediaId], releaseRevision: first.playerRelease.revision,
      playReview: { dueDate: futurePractice().date } }),
    poll: message({ poll: { question: "Ready?", options: ["Yes", "Need help"],
      closesAt: Math.floor(Date.now() / 1000) + 3600, resultsVisibility: "live" } }),
    staff: message({ audience: { kind: "staff" } }),
    calendarOnly: message({ event: futurePractice(), postToBulletin: false }),
    withdrawn: message({ event: futurePractice() }),
  };
  for (const draft of Object.values(cards)) {
    const result = await call("coach-a", "", draft);
    assert.equal(result.status, 201, JSON.stringify(result.body));
  }
  const otherTeam = message({ expectedActor: "admin-b", expectedTeamId: "team-b", event: futurePractice() });
  assert.equal((await call("admin-b", "", otherTeam)).status, 201);
  const addQuestion = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, 'question', 'player-a', 'Player A', 'player', 'Question?', 100, 100, ?)`);
  for (const card of [cards.event, cards.staff, cards.withdrawn]) addQuestion.run(card.id, crypto.randomUUID(), "approved");
  addQuestion.run(cards.announcement.id, crypto.randomUUID(), "pending_review");
  const operator = { expectedActor: "coach-a", expectedTeamId: "team-a", seasonId: null };
  const withdraw = (postId) => call("coach-a", "", { ...operator, postId, action: "withdraw", visibilityRevision: 0 });
  assert.equal((await withdraw(cards.withdrawn.id)).status, 200);
  assert.equal((await call("coach-a", "", { ...operator, postId: cards.announcement.id, action: "pin", pinned: true, pinRevision: 0 })).status, 200);

  const read = async (filter, user = "player-a") => {
    const response = await call(user, `?filter=${filter}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    return response.body;
  };
  const ids = ({ posts }) => new Set(posts.map(({ id }) => id));
  assert.equal((await read("all")).pinnedPost.id, cards.announcement.id);
  assert.deepEqual(ids(await read("announcements")), new Set([cards.announcement.id, cards.poll.id]));
  assert.deepEqual(ids(await read("reviews")), new Set([cards.review.id]));
  const events = await read("events");
  assert.deepEqual(ids(events), new Set([cards.event.id]));
  assert.equal(events.pinnedPost, null, "a pin outside the filter is not sent");
  assert.equal(events.feedVisibilityRevision, 1);
  assert.deepEqual(ids(await read("events", "player-a-other")), new Set());
  assert.deepEqual(ids(await read("events", "player-b")), new Set([otherTeam.id]));
  assert.deepEqual(ids(await read("questions")), new Set([cards.event.id]));
  assert.deepEqual(ids(await read("questions", "admin-a")), new Set([cards.event.id, cards.staff.id]));
  assert.deepEqual(ids(await read("upcoming", "player-a-other")), new Set());
  assert.deepEqual(ids(await read("upcoming")), new Set([cards.event.id]));
  assert.equal((await call("player-a", "?filter=constructor")).status, 400);
  assert.equal((await call("player-a", "?filter=upcoming&before=bad")).status, 400);

  assert.equal((await withdraw(cards.event.id)).status, 200);
  const empty = await read("events");
  assert.deepEqual(empty.posts, []);
  assert.equal(empty.feedVisibilityRevision, 2, "the empty filter still invalidates the old event");
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  const changedSeason = await read("announcements");
  assert.equal(changedSeason.seasonId, "new-season");
  assert.deepEqual(changedSeason.posts, []);
});

test("Upcoming pages by the visible dates and keeps current timed or all-day events", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-08T02:00:00Z"));
  const { call, sqlite } = await fixture(t);
  const event = (title, date, overrides = {}) => message({ event: { title, date, kind: "practice", timeZone: "America/New_York", ...overrides } });
  const today = event("All day today", "2026-12-07", { startTime: "" });
  const lastDay = event("Ends today", "2026-12-06", { startTime: "", endDate: "2026-12-07" });
  const finishedDay = event("Yesterday", "2026-12-06", { startTime: "" });
  const ongoing = event("Still practicing", "2026-12-07", { startTime: "20:00", endTime: "22:00" });
  const ended = event("Practice finished", "2026-12-07", { startTime: "18:00", endTime: "20:30" });
  const deadline = event("Today's deadline", "2026-12-07", { kind: "deadline", startTime: "22:00" });
  const canceled = event("Canceled future practice", "2026-12-08", { startTime: "16:00", endTime: "17:00" });
  const future = Array.from({ length: 21 }, () => event("Tomorrow's practice", "2026-12-08", { startTime: "16:00", endTime: "17:00" }));
  for (const draft of [ongoing, today, lastDay, finishedDay, ended, deadline, canceled, ...future]) {
    const saved = await call("coach-a", "", draft);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
  }
  const cancel = await call("coach-a", "", { action: "event-cancel", expectedActor: "coach-a", expectedTeamId: "team-a",
    seasonId: null, id: canceled.id, editId: crypto.randomUUID(), expectedRevision: 0 });
  assert.equal(cancel.body.post.event.status, "canceled");
  sqlite.prepare("UPDATE team_stream_posts SET created_at = 1 WHERE id = ?").run(ongoing.id);
  sqlite.prepare("UPDATE team_stream_posts SET created_at = 2000000000 WHERE id = ?").run(canceled.id);
  const first = await call("player-a", "?filter=upcoming");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.posts.length, 20);
  const second = await call("player-a", `?filter=upcoming&before=${encodeURIComponent(first.body.nextCursor)}`);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.nextCursor, null);
  const scheduledIds = future.map(({ id }) => id).sort();
  assert.deepEqual([...first.body.posts, ...second.body.posts].map(({ id }) => id),
    [lastDay.id, today.id, ongoing.id, deadline.id, ...scheduledIds]);
  assert.equal((await call("player-a", `?filter=upcoming&before=2026-12-07%7C%7C${today.id}`)).body.posts[0].id, ongoing.id);
  const eventHistory = await call("player-a", "?filter=events");
  assert.ok(eventHistory.body.posts.some(({ id }) => id === canceled.id));
});

test("Bulletin Board search only returns authorized posts and approved conversations", async (t) => {
  const { call, sqlite, first, groups, release } = await audienceFixture(t);
  const alpha = message({ body: `${"Opening notes. ".repeat(20)} Find the sideline markers. Keep them clear.`,
    playIds: [buck.mediaId], releaseRevision: first.playerRelease.revision });
  const staff = message({ body: "Sideline discussion for staff", audience: { kind: "staff" } });
  const restricted = message({ body: "Sideline discussion for receivers", audience: groups("receivers") });
  const withdrawn = message({ body: "Sideline discussion withdrawn" });
  const event = message({ body: "Details will follow", event: { ...futurePractice(), title: "Sideline recovery meeting" } });
  const literal = message({ body: "ÉQUIPE\nGameday question\nUse the markings [A]*?" });
  const other = message({ expectedActor: "admin-b", expectedTeamId: "team-b", body: "Sideline discussion for another team" });
  for (const item of [alpha, staff, restricted, withdrawn, event, literal]) {
    assert.equal((await call("coach-a", "", item)).status, 201);
  }
  sqlite.prepare("UPDATE team_stream_posts SET author_name = 'Émilie' WHERE id = ?").run(literal.id);
  assert.equal((await call("admin-b", "", other)).status, 201);
  assert.equal((await call("coach-a", "", { action: "withdraw", expectedActor: "coach-a", expectedTeamId: "team-a",
    seasonId: null, postId: withdrawn.id, visibilityRevision: 0 })).status, 200);

  const add = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, ?, ?, 'player-a', 'Player A', 'player', ?, ?, ?, ?)`);
  const comment = crypto.randomUUID();
  const reply = crypto.randomUUID();
  const blocked = crypto.randomUUID();
  const nestedUnderBlocked = crypto.randomUUID();
  const privateReply = crypto.randomUUID();
  add.run(alpha.id, comment, null, "comment", "Here is my question", 100, 100, "approved");
  add.run(alpha.id, reply, comment, "reply", "Sideline markers are ready", 101, 101, "approved");
  add.run(alpha.id, blocked, null, "comment", "Sideline blocked message", 102, 102, "blocked");
  add.run(alpha.id, nestedUnderBlocked, blocked, "reply", "Sideline hidden descendant", 103, 103, "approved");
  add.run(restricted.id, privateReply, null, "comment", "Sideline receivers only reply", 104, 104, "approved");

  const search = (user, q, before) => call(user, `?${new URLSearchParams({
    search: "1", q, ...(before ? { before } : {}),
  })}`);
  const ids = ({ results }) => new Set(results.map((result) => result.messageId ?? result.postId));
  const hit = await search("player-a", "SIDELINE");
  assert.equal(hit.status, 200, JSON.stringify(hit.body));
  assert.match(hit.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(ids(hit.body), new Set([alpha.id, restricted.id, event.id, reply, privateReply]));
  const alphaResult = hit.body.results.find(({ postId, messageId }) => postId === alpha.id && messageId === null);
  assert.match(alphaResult.body, /^….*sideline markers/);
  assert.ok(alphaResult.body.length <= 172);
  assert.equal(hit.body.results.find(({ postId }) => postId === event.id).contextLabel, "Sideline recovery meeting");
  assert.deepEqual(ids((await search("player-a-other", "sideline")).body), new Set([alpha.id, event.id, reply]));
  assert.deepEqual(ids((await search("admin-a", "sideline")).body), new Set([alpha.id, staff.id, restricted.id, event.id, reply, privateReply]));
  assert.deepEqual(ids((await search("player-b", "sideline")).body), new Set([other.id]));
  assert.deepEqual(ids((await search("player-a", "Player A")).body), new Set([comment, reply, privateReply]));
  assert.deepEqual(ids((await search("player-a", "émilie")).body), new Set([literal.id]));
  assert.deepEqual(ids((await search("player-a", "équipe gameday")).body), new Set([literal.id]));
  assert.deepEqual(ids((await search("player-a", "[A]*?")).body), new Set([literal.id]));
  assert.deepEqual(ids((await search("player-a", "**")).body), new Set());
  assert.equal((await call("player-a-other", `?post=${alpha.id}&thread=1&message=${reply}`)).body.thread.messages
    .find(({ id }) => id === reply).parentId, comment);
  assert.equal((await call("player-a-other", `?post=${restricted.id}&thread=1&message=${privateReply}`)).status, 404);
  assert.equal((await search("player-a", "a")).status, 400);
  assert.equal((await search("player-a", "sideline", "invalid")).status, 400);
  assert.equal((await call("player-a", "?search=1&q=sideline", null,
    { "X-BC-Expected-Actor": "player-a-other", "X-BC-Expected-Team": "team-a" })).status, 409);

  const attachmentSearch = (await search("player-a-other", "BUCK SWEEP")).body;
  assert.deepEqual(ids(attachmentSearch), new Set([alpha.id]));
  assert.equal(attachmentSearch.results[0].contextLabel, "Gun Buck Sweep");
  const practice = { ...walk, plays: [buck] };
  const assigned = await release("team-a", "practice assignment", [buck, verts], [practice], first, audienceRoster);
  const review = message({ body: "Study these calls", playReview: { dueDate: futurePractice().date, practiceId: practice.id },
    releaseRevision: assigned.playerRelease.revision });
  assert.equal((await call("coach-a", "", review)).status, 201);
  const sameName = { ...verts, play: "Buck Sweep" };
  const changed = await release("team-a", "practice changes", [buck, sameName], [{ ...practice, plays: [sameName, buck] }], assigned, audienceRoster);
  const practiceSearch = (await search("player-a-other", "BUCK SWEEP")).body;
  assert.equal(practiceSearch.results.find(({ postId }) => postId === review.id).contextLabel, "Gun Buck Sweep");
  assert.deepEqual((await search("player-a-other", "Doubles Buck Sweep")).body.results, [],
    "new calls in the linked practice are outside the original review checklist");
  await release("team-a", "retired attachment", [verts], [], changed, audienceRoster);
  assert.deepEqual((await search("player-a-other", "Buck Sweep")).body.results, []);

  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await call("coach-a", "", message({ seasonId: "new-season", body: "Sideline details for the new season" }))).status, 201);
  const newSeason = await search("player-a", "sideline");
  assert.equal(newSeason.status, 200, JSON.stringify(newSeason.body));
  assert.equal(newSeason.body.seasonId, "new-season");
  assert.deepEqual(newSeason.body.results.map(({ body }) => body), ["Sideline details for the new season"]);
});

test("Bulletin Board search pages through equal timestamps and post and reply IDs", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message({ body: "Huddle notes" });
  assert.equal((await call("coach-a", "", post)).status, 201);
  sqlite.prepare("UPDATE team_stream_posts SET created_at = 100 WHERE id = ?").run(post.id);
  const add = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, 'comment', 'player-a', 'Player A', 'player', 'Huddle notes', 100, 100, 'approved')`);
  add.run(post.id, post.id);
  for (let i = 0; i < 21; i += 1) add.run(post.id, crypto.randomUUID());
  const first = await call("player-a", "?search=1&q=huddle");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.results.length, 20);
  assert.ok(first.body.nextCursor);
  const next = await call("player-a", `?search=1&q=huddle&before=${encodeURIComponent(first.body.nextCursor)}`);
  assert.equal(next.body.results.length, 3);
  assert.equal(next.body.nextCursor, null);
  const all = [...first.body.results, ...next.body.results];
  assert.equal(new Set(all.map(({ postId, messageId }) => `${postId}:${messageId}`)).size, 23);
  assert.ok(all.some(({ messageId }) => messageId === post.id));
  assert.ok(all.some(({ messageId }) => messageId === null));
});

test("Bulletin Board audience controls protect feed, exact links, study, threads, and notifications", async (t) => {
  const { call, sqlite, groups, first, release } = await audienceFixture(t);
  const open = message({ body: "Everyone can see this" });
  const staff = message({ body: "Staff meeting notes", audience: { kind: "staff" }, notifyTeam: true });
  const receiver = message({
    body: "Review this @Player Other", audience: groups("receivers", "captains"), notifyTeam: true,
    releaseRevision: first.playerRelease.revision, playIds: [buck.mediaId],
    tagsRevision: groups("receivers").revision, tags: [{ kind: "player", id: "player-a-other", start: 12, end: 25 }],
  });
  for (const draft of [open, staff, receiver]) {
    const result = await call("coach-a", "", draft);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.doesNotMatch(JSON.stringify(result.body.post.audience ?? {}), /playerIds|accountEmail|@example\.test/u);
  }
  const feed = async (user) => new Set((await call(user)).body.posts.map(({ id }) => id));
  assert.deepEqual(await feed("coach-a-other"), new Set([open.id, staff.id, receiver.id]));
  assert.deepEqual(await feed("player-a"), new Set([open.id, receiver.id]));
  assert.deepEqual(await feed("player-a-other"), new Set([open.id]));
  assert.deepEqual(await feed("player-b"), new Set());
  assert.deepEqual((await call("player-a", `?post=${receiver.id}`)).body.post.audience,
    { kind: "groups", groups: [{ id: "captains", label: "captains" }, { id: "receivers", label: "Receivers" }] });
  for (const suffix of ["", "&thread=1", "&presentation=1", "&calendar=1", "&tutorial=abcdefgh12345678"]) {
    for (const [user, id] of [["player-a", staff.id], ["player-a-other", receiver.id], ["player-b", receiver.id]]) {
      const denied = await call(user, `?post=${id}${suffix}`);
      assert.equal(denied.status, 404);
      assert.equal(denied.body.code, "stream_post_unavailable");
    }
  }
  assert.equal((await call("player-a", `?post=${receiver.id}&presentation=1`)).status, 200);
  assert.equal((await call("coach-a", "", receiver)).status, 201);
  assert.equal((await call("coach-a", "", { ...receiver, audience: groups("qbs") })).body.code, "stream_id_conflict");
  const edit = message({ action: "edit", id: receiver.id, editId: crypto.randomUUID(), expectedRevision: 0, body: "Updated receiver instructions",
    releaseRevision: first.playerRelease.revision, playIds: [buck.mediaId], notifyTeam: true });
  assert.equal((await call("coach-a", "", { ...edit, audience: { kind: "team" } })).body.code, "stream_invalid_audience");
  assert.equal((await call("coach-a", "", edit)).status, 200);
  assert.throws(() => sqlite.prepare("UPDATE team_stream_posts SET audience_json = NULL WHERE id = ?").run(receiver.id), /immutable/);
  const feedback = (user, fields) => call(user, "", { expectedActor: user, expectedTeamId: "team-a", seasonId: null, postId: receiver.id, ...fields });
  assert.equal((await feedback("player-a-other", { action: "react", reaction: "like" })).status, 404);
  const comment = { action: "comment", id: crypto.randomUUID(), body: "Ready for practice" };
  assert.equal((await feedback("player-a", comment)).status, 200);
  assert.equal((await feedback("player-a-other", { ...comment, id: crypto.randomUUID() })).status, 404);
  assert.equal((await call("player-a", `?post=${receiver.id}&thread=1&message=${comment.id}`)).body.thread.messages[0].body, comment.body);
  assert.equal((await call("player-a-other", `?post=${receiver.id}&thread=1&message=${comment.id}`)).status, 404);
  assert.notEqual((await feedback("coach-a", { action: "pin", pinRevision: 0, pinned: true })).status, 200);
  assert.equal((await call("player-a-other")).body.pinnedPost, null);

  const deliveries = sqlite.prepare("SELECT user_id FROM notifications ORDER BY user_id").all().map(({ user_id }) => user_id);
  assert.deepEqual(deliveries, ["player-a", "player-a"], "group publication and correction never alert the excluded tag");
  await release("team-a", "receiver group changes", [buck, verts], [], first, [
    { ...audienceRoster[0], position: "QB" }, { ...audienceRoster[1], position: "WR" },
  ]);
  assert.deepEqual(await feed("player-a-other"), new Set([open.id]), "a later roster change does not grant old notices");
  assert.equal((await call("coach-a", "", message({ audience: groups("receivers") }))).body.code, "stream_audience_changed");
});

test("scheduled Bulletin Board audiences stay private and a stale group preview blocks publication", async (t) => {
  const { call, first, release, groups, sqlite, env } = await audienceFixture(t);
  const schedule = { action: "schedule", timeZone: "UTC", publishAt: Math.floor(Date.now() / 1000) + 3600 };
  const staff = message({ ...schedule, audience: { kind: "staff" }, notifyTeam: true });
  const group = message({ ...schedule, audience: groups("receivers"), notifyTeam: true });
  for (const draft of [staff, group]) {
    const saved = await call("coach-a", "", draft);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(saved.body.item.audience.kind, draft.audience.kind);
  }
  assert.throws(() => sqlite.prepare(`INSERT INTO team_stream_posts
    (team_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at)
    VALUES ('team-a', ?, 'account:coach-a', 'Coach A', 'Scheduled notice', '[]', '[]', unixepoch())`).run(staff.id),
  /restricted scheduled post requires its audience/);
  assert.deepEqual((await call("player-a")).body.posts, []);
  await release("team-a", "preview changed", [buck, verts], [], first, [{ ...audienceRoster[0], position: "QB" }, audienceRoster[1]]);
  sqlite.exec("UPDATE team_stream_scheduled_posts SET publish_at = unixepoch() - 1");
  assert.deepEqual(await publishDueTeamStreamPosts(env), { due: 2, published: [{ teamId: "team-a", postId: staff.id }], blocked: 1, deferred: 0 });
  assert.equal((await call("coach-a", `?post=${staff.id}`)).body.post.audience.kind, "staff");
  assert.equal((await call("player-a", `?post=${staff.id}`)).status, 404);
  assert.equal((await call("coach-a", `?post=${group.id}`)).status, 404);
  const blocked = (await call("coach-a", "?scheduled=1")).body.items;
  assert.equal(blocked[0].status, "blocked");
  assert.equal(blocked[0].audience.kind, "groups");
  assert.match(blocked[0].error, /audience|roster/i);
});

test("Bulletin Board follow-through and calendar use the same group audience", async (t) => {
  const { call, first, groups } = await audienceFixture(t);
  const audience = groups("receivers");
  const event = message({ audience, event: {
    kind: "practice", title: "Receiver release drills", date: "2026-12-11", startTime: "15:00", endTime: "16:00",
    endDate: "2026-12-11", timeZone: "America/New_York", location: "Field",
  } });
  const read = message({ audience, requiresAcknowledgment: true });
  const review = message({ audience, playIds: [buck.mediaId], releaseRevision: first.playerRelease.revision,
    playReview: { dueDate: "2026-12-12" } });
  const vote = message({ audience, poll: { question: "Ready?", options: ["Yes", "Need help"],
    closesAt: Math.floor(Date.now() / 1000) + 3600, resultsVisibility: "live" } });
  const published = new Map();
  for (const draft of [event, read, review, vote]) {
    const result = await call("coach-a", "", draft);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    published.set(draft.id, result.body.post);
  }
  const calendar = (user) => call(user, "?month=2026-12", null,
    { "X-BC-Expected-Actor": user, "X-BC-Expected-Team": "team-a" }, "team-calendar");
  assert.deepEqual((await calendar("player-a")).body.events.map(({ id }) => id), [event.id]);
  assert.deepEqual((await calendar("player-a-other")).body.events, []);
  assert.equal((await calendar("coach-a")).body.events[0].audience.kind, "groups");
  assert.equal((await call("player-a", `?post=${event.id}&calendar=1`)).status, 200);
  assert.equal((await call("player-a-other", `?post=${event.id}&calendar=1`)).status, 404);
  const cases = [
    ["team-event-rsvp", event.id, { status: "going", eventSequence: 0, expectedRevision: 0, operationId: crypto.randomUUID() }],
    ["team-post-acknowledgment", read.id, { revision: 0 }],
    ["team-play-review", review.id, { version: published.get(review.id).playReview.version, playId: buck.mediaId }],
    ["team-poll", vote.id, { optionIndex: 0, expectedRevision: 0, operationId: crypto.randomUUID() }],
  ];
  for (const [endpoint, postId, fields] of cases) {
    const request = (user) => call(user, "", { ...fields, postId, seasonId: null, expectedActor: user, expectedTeamId: "team-a" }, {}, endpoint);
    const denied = await request("player-a-other");
    assert.equal(denied.status, 404, `${endpoint} ${JSON.stringify(denied.body)}`);
    const accepted = await request("player-a");
    assert.equal(accepted.status, 200, `${endpoint} ${JSON.stringify(accepted.body)}`);
    const staff = await call("coach-a", `?post=${postId}`, null, {}, endpoint);
    assert.equal(staff.status, 200);
    if (staff.body.players) {
      assert.deepEqual(staff.body.players.map(({ id }) => id), ["player-a"]);
    }
  }
  for (const [endpoint, postId] of [["team-event-rsvp", event.id], ["team-poll", vote.id]]) {
    assert.equal((await call("player-a-other", `?post=${postId}`, null, {}, endpoint)).status, 404);
  }
});

test("Bulletin Board pins stay separate from paging and stale choices cannot replace a newer pin", async (t) => {
  const { call, sqlite, release, beforePin } = await fixture(t);
  const published = await release("team-a", "initial", [buck], []);
  const older = message({ playIds: [buck.mediaId], releaseRevision: published.playerRelease.revision });
  assert.equal((await call("coach-a", "", older)).status, 201);
  sqlite.prepare("UPDATE team_stream_posts SET created_at = 1 WHERE id = ?").run(older.id);

  const ids = Array.from({ length: 21 }, () => crypto.randomUUID());
  const add = sqlite.prepare(`INSERT INTO team_stream_posts
    (team_id, season_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at)
    VALUES ('team-a', NULL, ?, 'account:coach-a', 'Coach A', 'New team post', '[]', '[]', ?)`);
  ids.forEach((id, index) => add.run(id, index + 2));
  const newer = ids.at(-1);
  const initial = (await call("player-a")).body;
  assert.equal(initial.pinnedPost, null);
  assert.equal(initial.pinRevision, 0);

  const pin = (user, postId, pinned, pinRevision, seasonId = null) => call(user, "", {
    action: "pin", postId, pinned, pinRevision, seasonId, expectedActor: user, expectedTeamId: user === "admin-b" ? "team-b" : "team-a",
  });
  assert.equal((await pin("player-a", older.id, true, 0)).status, 403);
  assert.equal((await pin("coach-a-other", older.id, true, 0)).status, 403);
  assert.equal((await pin("admin-b", older.id, true, 0)).status, 404);
  assert.equal((await pin("coach-a", older.id, 1, 0)).status, 422);
  assert.equal((await pin("coach-a", older.id, true, "0")).status, 422);

  const pinned = { ok: true, pinnedPostId: older.id, pinRevision: 1 };
  assert.deepEqual((await pin("coach-a", older.id, true, 0)).body, pinned);
  assert.deepEqual((await pin("coach-a", older.id, true, 0)).body, pinned, "a lost response can be replayed safely");
  const page = (await call("player-a")).body;
  assert.equal(page.pinnedPost.id, older.id);
  assert.equal(page.pinnedPost.plays[0].available, true);
  assert.equal(page.pinnedPost.feedback.likeCount, 0);
  assert.deepEqual(page.posts.map(({ id }) => id), initial.posts.map(({ id }) => id));
  assert.equal(page.nextCursor, initial.nextCursor);
  const next = (await call("player-a", `?before=${encodeURIComponent(page.nextCursor)}`)).body;
  assert.equal(next.pinnedPost.id, older.id);
  assert.deepEqual(next.posts.map(({ id }) => id), [ids[0], older.id]);
  assert.equal((await call("player-a", `?post=${older.id}`)).body.pinnedPostId, older.id);
  assert.equal((await call("admin-b")).body.pinnedPost, null);

  await release("team-a", "withdrawn", [], [], published);
  assert.equal((await call("player-a")).body.pinnedPost.plays[0].available, false);
  assert.deepEqual((await pin("admin-a", newer, true, 1)).body, { ok: true, pinnedPostId: newer, pinRevision: 2 });
  assert.equal((await pin("coach-a", older.id, false, 1)).body.code, "stream_pin_changed");
  assert.deepEqual((await pin("coach-a", newer, false, 2)).body, { ok: true, pinnedPostId: null, pinRevision: 3 });
  assert.equal((await pin("coach-a", older.id, true, 0)).body.code, "stream_pin_changed");
  assert.equal((await call("player-a")).body.pinnedPost, null);

  assert.equal((await pin("coach-a", newer, true, 3)).body.pinRevision, 4);
  beforePin(() => sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')"));
  assert.equal((await pin("coach-a", newer, false, 4)).body.code, "stream_season_changed");
  assert.equal(sqlite.prepare("SELECT post_id FROM team_stream_pins WHERE team_id = 'team-a'").get().post_id, newer);
  assert.equal((await call("player-a")).body.pinnedPost, null);
  assert.equal((await call("player-a")).body.pinRevision, 0);
  assert.equal((await pin("coach-a", newer, true, 3)).body.code, "stream_season_changed");
  const newSeasonPost = message({ seasonId: "new-season" });
  assert.equal((await call("coach-a", "", newSeasonPost)).status, 201);
  beforePin(() => sqlite.prepare("UPDATE staff_access SET permissions_json = '[]' WHERE user_id = 'coach-a'").run());
  assert.equal((await pin("coach-a", newSeasonPost.id, true, 0, "new-season")).status, 409);
  assert.equal((await call("player-a")).body.pinnedPost, null, "a revoked publishing grant cannot pin during a write");
  assert.equal((await pin("admin-a", newSeasonPost.id, true, 0, "new-season")).body.pinnedPostId, newSeasonPost.id);
  assert.equal((await call("player-a")).body.pinnedPost.id, newSeasonPost.id);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM notifications").get().count, 0, "changing a pin doesn't send an alert");
});

test("Bulletin Board feedback is scoped, replay safe, and only publishes team-approved messages", async (t) => {
  const { call, release, sqlite } = await fixture(t);
  const published = await release("team-a", "released", [buck, verts], []);
  const post = message({ playIds: [buck.mediaId], releaseRevision: published.playerRelease.revision, notifyTeam: true });
  assert.equal((await call("coach-a", "", post)).status, 201);
  assert.equal((await call("coach-a", "", { ...post, notifyTeam: false })).body.code, "stream_id_conflict");
  const base = `?post=${post.id}`;
  const thread = `${base}&thread=1`;

  function feedback(user, mutation, scope = {}) {
    const expectedTeamId = user === "player-b" ? "team-b" : "team-a";
    return call(user, "", { expectedActor: user, expectedTeamId, seasonId: null, postId: post.id, ...mutation, ...scope });
  }

  const like = { action: "react", liked: true };
  const emptyFeedback = { liked: false, likeCount: 0, reaction: null, reactionCounts: {}, questionCount: 0, commentCount: 0, replyCount: 0 };
  const thumbUp = { ...emptyFeedback, liked: true, likeCount: 1, reaction: "like", reactionCounts: { like: 1 } };
  assert.equal((await feedback("player-b", like)).status, 404);
  assert.equal((await feedback("player-a", like, { expectedActor: "player-a-other" })).body.code, "stream_account_changed");
  assert.deepEqual((await feedback("player-a", like)).body.feedback, thumbUp);
  assert.deepEqual((await feedback("player-a", like)).body.feedback, thumbUp);
  assert.deepEqual((await call("player-a-other", base)).body.post.feedback, { ...thumbUp, liked: false, reaction: null });
  assert.deepEqual((await feedback("player-a", { ...like, liked: false })).body.feedback, emptyFeedback);

  const question = { action: "question", id: crypto.randomUUID(), body: "Who blocks the linebacker? 🏈", playId: buck.mediaId };
  assert.equal((await feedback("coach-a-other", question)).status, 403);
  assert.equal((await feedback("player-a", { ...question, playId: verts.mediaId })).body.code, "stream_invalid_reference");
  const ask = await feedback("player-a", question);
  assert.equal(ask.status, 200);
  assert.deepEqual(ask.body.feedback, { ...emptyFeedback, questionCount: 1 });
  assert.deepEqual(ask.body.message, {
    id: question.id, postId: post.id, parentId: null, kind: "question", body: question.body,
    authorName: "Player A", authorRole: "player", createdAt: ask.body.message.createdAt,
    moderationStatus: "approved", isMine: true, playId: buck.mediaId, playLabel: "Gun Buck Sweep", hasAnswers: false,
    depth: 0, understoodAt: null, tags: [],
  });
  assert.deepEqual((await feedback("player-a", question)).body.message, ask.body.message);
  assert.equal((await feedback("player-a", { ...question, body: "A changed question" })).body.code, "stream_id_conflict");
  assert.equal((await feedback("player-a-other", question)).body.code, "stream_id_conflict");

  const answer = { action: "answer", id: crypto.randomUUID(), body: "The guard pulls and blocks him.", parentId: question.id };
  assert.equal((await feedback("player-a", answer)).status, 403);
  assert.equal((await feedback("coach-a-other", answer)).status, 403);
  assert.equal((await feedback("coach-a", { ...answer, parentId: crypto.randomUUID() })).status, 404);
  assert.equal((await feedback("coach-a-default", answer)).status, 200, "coaches without a grant row retain default discussion access");
  const exact = await call("player-a", `${thread}&message=${answer.id}`);
  assert.equal(exact.status, 200);
  assert.equal(exact.body.thread.messages.find(({ id }) => id === answer.id).parentId, question.id);
  assert.equal(exact.body.thread.messages.find(({ id }) => id === question.id).hasAnswers, true);
  assert.deepEqual([exact.body.thread.canComment, exact.body.thread.canAsk, exact.body.thread.canReply, exact.body.thread.canModerate], [true, true, true, false]);
  const coach = (await call("coach-a", thread)).body.thread;
  assert.deepEqual([coach.canComment, coach.canAsk, coach.canReply, coach.canModerate], [true, true, true, true]);

  sqlite.exec(`INSERT INTO moderation_custom_terms (id, team_id, term_normalized, term_display, type, category, severity)
    VALUES ('blocked-fixture', 'team-a', 'benchsignal', 'benchsignal', 'blocked', 'profanity', 3)`);
  const held = { ...question, id: crypto.randomUUID(), body: "What is a benchsignal?" };
  const pending = await feedback("player-a", held);
  assert.equal(pending.status, 200);
  assert.equal(pending.body.message.moderationStatus, "pending_review");
  assert.equal(pending.body.moderation.outcome, "review");
  assert.equal(pending.body.feedback.questionCount, 1);
  assert.equal((await call("player-a", `${thread}&message=${held.id}`)).status, 200);
  assert.equal((await call("player-a-other", `${thread}&message=${held.id}`)).status, 404);
  assert.equal((await call("coach-a-other", `${thread}&message=${held.id}`)).status, 404);
  assert.equal((await call("coach-a", `${thread}&message=${held.id}`)).status, 200);
  const queue = (user, query = "") => call(user, query, null, {}, "moderation/queue");
  assert.equal((await queue("player-a")).status, 403);
  assert.equal((await queue("coach-a-other")).status, 403);
  assert.equal((await queue("coach-a-default")).status, 403, "default discussion access does not include moderation");
  const awaiting = await queue("coach-a");
  assert.equal(awaiting.body.count, 1);
  assert.deepEqual(awaiting.body.posts.map(({ bulletinPostId, bulletinMessageId }) => [bulletinPostId, bulletinMessageId]), [[post.id, held.id]]);
  assert.equal((await feedback("coach-a", { ...answer, id: crypto.randomUUID(), parentId: held.id })).status, 404);
  const approve = { action: "moderate", id: held.id, decision: "approve" };
  assert.equal((await feedback("coach-a-other", approve)).status, 403);
  assert.equal((await feedback("coach-a", approve)).body.message.moderationStatus, "approved");
  assert.equal((await feedback("coach-a", approve)).body.feedback.questionCount, 2);
  assert.equal((await queue("coach-a", "?summary=1")).body.count, 0);
  assert.equal((await feedback("coach-a", { ...approve, decision: "reject" })).body.code, "stream_moderation_changed");
  assert.equal((await call("player-a-other", `${thread}&message=${held.id}`)).status, 200);

  const rejected = { ...held, id: crypto.randomUUID() };
  assert.equal((await feedback("player-a", rejected)).status, 200);
  assert.equal((await feedback("coach-a", { ...approve, id: rejected.id, decision: "reject" })).body.message.moderationStatus, "rejected");
  assert.equal((await feedback("player-a", rejected)).body.message.moderationStatus, "rejected");
  assert.equal((await call("player-a-other", `${thread}&message=${rejected.id}`)).status, 404);

  assert.deepEqual(sqlite.prepare("SELECT event_type FROM team_stream_notification_events ORDER BY rowid").all().map(({ event_type }) => event_type), [
    "post", "question", "answer", "question",
  ]);
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await call("player-a", thread)).status, 404);
  assert.equal((await feedback("player-a", like)).body.code, "stream_season_changed");
});

test("Bulletin Board keeps one reaction per member without sending alerts", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  const react = (actor, selection) => call(actor, "", {
    expectedActor: actor, expectedTeamId: "team-a", seasonId: null, postId: post.id, action: "react", ...selection,
  });
  // An existing thumbs-up row still counts as Like when it has no explicit choice.
  sqlite.prepare("INSERT INTO team_stream_reactions (team_id, post_id, actor_key) VALUES ('team-a', ?, 'account:player-a')").run(post.id);
  const saved = (await call("player-a", `?post=${post.id}`)).body.post.feedback;
  assert.equal(saved.reaction, "like");
  assert.deepEqual(saved.reactionCounts, { like: 1 });

  const oneFire = await react("player-a", { reaction: "fire" });
  assert.equal(oneFire.body.feedback.reaction, "fire");
  assert.deepEqual(oneFire.body.feedback.reactionCounts, { fire: 1 });
  assert.deepEqual((await react("player-a", { reaction: "fire" })).body.feedback, oneFire.body.feedback, "safe replay keeps one reaction");
  const otherPlayer = await react("player-a-other", { reaction: "ready" });
  assert.equal(otherPlayer.body.feedback.reaction, "ready");
  assert.deepEqual(otherPlayer.body.feedback.reactionCounts, { fire: 1, ready: 1 });
  assert.equal((await react("player-a", { reaction: "unknown" })).body.code, "stream_invalid_reaction");
  assert.equal((await react("player-a", { liked: false })).body.feedback.reaction, "fire", "an old Like client cannot clear a different choice");
  assert.deepEqual((await react("player-a", { reaction: null })).body.feedback.reactionCounts, { ready: 1 });
  const none = await react("player-a-other", { reaction: null });
  assert.equal(none.body.feedback.reaction, null);
  assert.deepEqual(none.body.feedback.reactionCounts, {});
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM notifications").get().count, 0);
});

test("Bulletin Board exact feedback keeps the parent on bounded thread pages", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  const root = crypto.randomUUID();
  const olderReply = crypto.randomUUID();
  const newerReply = crypto.randomUUID();
  const add = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, ?, ?, ?, 'Author', ?, 'Message', ?, ?, 'approved')`);
  add.run(post.id, root, null, "question", "player-a", "player", 100, 100);
  add.run(post.id, olderReply, root, "answer", "coach-a", "coach", 101, 101);
  for (let index = 102; index < 129; index += 1) {
    add.run(post.id, crypto.randomUUID(), null, "question", "player-a", "player", index, index);
  }
  add.run(post.id, newerReply, root, "answer", "coach-a", "coach", 130, 130);
  const path = `?post=${post.id}&thread=1`;
  const first = (await call("player-a", path)).body.thread;
  assert.ok(first.nextCursor);
  assert.equal(first.messages.length, 26);
  assert.ok(first.messages.some(({ id }) => id === root));
  assert.ok(first.messages.some(({ id }) => id === newerReply));
  assert.ok(!first.messages.some(({ id }) => id === olderReply));
  const exact = (await call("player-a", `${path}&message=${olderReply}`)).body.thread;
  assert.equal(exact.messages.find(({ id }) => id === olderReply).parentId, root);
  assert.equal(exact.nextCursor, first.nextCursor);
  const second = (await call("player-a", `${path}&before=${encodeURIComponent(first.nextCursor)}`)).body.thread;
  assert.equal(second.nextCursor, null);
  assert.ok(second.messages.some(({ id }) => id === olderReply));
  assert.equal(new Set([...second.messages, ...first.messages].map(({ id }) => id)).size, 30);
});

test("Bulletin Board participants can comment, reply in branches, and acknowledge the answer they saw", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  const otherPost = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  assert.equal((await call("coach-a", "", otherPost)).status, 201);
  const thread = `?post=${post.id}&thread=1`;
  const mutate = (actor, payload, postId = post.id) => call(actor, "", {
    expectedActor: actor, expectedTeamId: actor === "player-b" ? "team-b" : "team-a", seasonId: null, postId, ...payload,
  });
  const make = (action, body, parentId = null) => ({ action, id: crypto.randomUUID(), body, parentId });
  const byId = async (actor, id) => (await call(actor, thread)).body.thread.messages.find((entry) => entry.id === id);

  const comment = make("comment", "Ready for the walkthrough. 👍");
  const playerComment = make("comment", "See you at practice");
  const question = make("question", "Which group should go first?");
  const adminQuestion = make("question", "Anyone need a ride?");
  assert.equal((await mutate("coach-a", comment)).body.feedback.commentCount, 1, "the post author can comment");
  assert.equal((await mutate("player-a", playerComment)).body.feedback.commentCount, 2);
  assert.equal((await mutate("coach-a", question)).body.feedback.questionCount, 1, "the post author can ask");
  assert.equal((await mutate("admin-a", adminQuestion)).status, 200);
  assert.equal((await mutate("coach-a-other", comment)).status, 403);

  const directComment = make("reply", "Which walkthrough?", comment.id);
  const nestedComment = make("reply", "The one after warmups", directComment.id);
  assert.equal((await mutate("player-a", directComment)).body.message.depth, 1);
  assert.equal((await mutate("admin-a", nestedComment)).body.message.depth, 2);
  assert.equal((await mutate("admin-a", nestedComment)).body.message.depth, 2, "a replay keeps its original depth");
  assert.equal((await mutate("admin-a", { ...nestedComment, parentId: comment.id })).body.code, "stream_id_conflict");
  assert.equal((await mutate("player-a", make("reply", "Wrong post", directComment.id), otherPost.id)).status, 404);
  assert.equal((await mutate("player-b", make("reply", "Wrong team", directComment.id))).status, 404);
  assert.equal((await mutate("admin-a", make("answer", "Wrong kind", comment.id))).status, 404);
  assert.equal((await byId("player-a", comment.id)).hasAnswers, false);

  const acknowledge = { action: "acknowledge", id: question.id };
  const ownReply = make("reply", "Adding a detail to my question", question.id);
  assert.equal((await mutate("coach-a", ownReply)).status, 200);
  assert.equal((await byId("coach-a", question.id)).hasAnswers, false);
  assert.equal((await mutate("coach-a", { ...acknowledge, replyId: ownReply.id })).body.code, "stream_answer_required");
  const firstAnswer = make("answer", "The receivers go first", question.id);
  const secondAnswer = make("reply", "We can also send the backs first", question.id);
  assert.equal((await mutate("player-a", firstAnswer)).status, 200, "a player can answer their coach");
  assert.equal((await mutate("admin-a", secondAnswer)).status, 200);
  assert.equal((await byId("coach-a", question.id)).hasAnswers, true);
  assert.equal((await mutate("admin-a", { ...acknowledge, replyId: firstAnswer.id })).status, 403);
  assert.equal((await mutate("coach-a", { ...acknowledge, replyId: nestedComment.id })).body.code, "stream_answer_required");
  const confirmation = await mutate("coach-a", { ...acknowledge, replyId: firstAnswer.id });
  assert.equal(confirmation.status, 200);
  assert.equal(confirmation.body.feedback.replyCount, 5);
  assert.equal(typeof confirmation.body.message.understoodAt, "number");
  const recognizedAnswer = sqlite.prepare("SELECT understood_reply_id FROM team_stream_messages WHERE id = ?");
  assert.equal(recognizedAnswer.get(question.id).understood_reply_id, firstAnswer.id);
  assert.equal((await mutate("coach-a", { ...acknowledge, replyId: firstAnswer.id })).body.message.understoodAt,
    confirmation.body.message.understoodAt, "an acknowledgment can be safely retried");
  assert.equal((await byId("player-a", question.id)).understoodAt, confirmation.body.message.understoodAt);
  sqlite.prepare("UPDATE team_stream_messages SET moderation_status = 'rejected' WHERE id = ?").run(firstAnswer.id);
  assert.equal((await byId("player-a", question.id)).hasAnswers, true);
  assert.equal((await byId("player-a", question.id)).understoodAt, null, "withdrawn answers no longer turn a question green");
  assert.equal((await mutate("coach-a", { ...acknowledge, replyId: firstAnswer.id })).body.code, "stream_answer_required");
  assert.equal((await mutate("coach-a", { ...acknowledge, replyId: secondAnswer.id })).status, 200);
  assert.equal(recognizedAnswer.get(question.id).understood_reply_id, secondAnswer.id);

  const dispatch = sqlite.prepare("SELECT event_type, message_id FROM team_stream_notification_events ORDER BY rowid").all();
  assert.deepEqual(dispatch.map(({ event_type, message_id }) => [event_type, message_id]), [
    ["reply", directComment.id], ["reply", nestedComment.id], ["reply", ownReply.id],
    ["answer", firstAnswer.id], ["reply", secondAnswer.id],
  ]);
  sqlite.prepare("UPDATE team_stream_messages SET moderation_status = 'blocked' WHERE id = ?").run(comment.id);
  assert.equal((await call("player-a", thread)).body.post.feedback.replyCount, 2, "the count omits nested replies under a blocked parent");
  assert.equal((await call("admin-a", `${thread}&message=${nestedComment.id}`)).status, 404);
  assert.equal((await call("player-a", `${thread}&message=${directComment.id}`)).status, 404);
  assert.equal((await mutate("admin-a", make("reply", "Can't reach hidden comment", nestedComment.id))).status, 404);
  assert.equal(await byId("admin-a", nestedComment.id), undefined);
});

test("Bulletin Board nested exact links find all ancestors without changing the page cursor", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  const thread = `?post=${post.id}&thread=1`;
  const initial = (await call("player-a", thread)).body.thread;
  const maxDepth = initial.maxReplyDepth;
  const insert = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, ?, ?, 'player-a', 'Player A', 'player', 'Message', ?, ?, 'approved')`);
  const branch = Array.from({ length: maxDepth + 1 }, () => crypto.randomUUID());
  branch.forEach((id, depth) => insert.run(post.id, id, branch[depth - 1] ?? null, depth ? "reply" : "comment", depth, depth));
  for (let timestamp = 30; timestamp < 58; timestamp += 1) {
    insert.run(post.id, crypto.randomUUID(), null, "comment", timestamp, timestamp);
  }
  const page = (await call("player-a", thread)).body.thread;
  const exact = (await call("player-a", `${thread}&message=${branch.at(-1)}`)).body.thread;
  assert.ok(page.nextCursor);
  assert.equal(exact.nextCursor, page.nextCursor);
  assert.deepEqual(exact.messages.slice(0, branch.length).map(({ id, depth }) => [id, depth]), branch.map((id, depth) => [id, depth]));
  assert.equal((await call("player-a", "", {
    action: "reply", id: crypto.randomUUID(), body: "Over the depth limit", parentId: branch.at(-1),
    expectedActor: "player-a", expectedTeamId: "team-a", seasonId: null, postId: post.id,
  })).status, 404);
});

test("the moderation queue pages across held play and Bulletin Board messages", async (t) => {
  const { call, sqlite } = await fixture(t);
  const post = message();
  assert.equal((await call("coach-a", "", post)).status, 201);
  sqlite.exec(`INSERT INTO play_threads (id, team_id, play_id) VALUES ('play-thread', 'team-a', 'play-a')`);
  const addPlay = sqlite.prepare(`INSERT INTO discussion_posts
    (id, thread_id, author_id, post_type, body, created_at, moderation_status)
    VALUES (?, 'play-thread', 'player-a', 'comment', 'Held play comment', 100, 'pending_review')`);
  const addBoard = sqlite.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, kind, author_id, author_name, author_role, body, created_at, updated_at, moderation_status)
    VALUES ('team-a', ?, ?, 'question', 'player-a', 'Player A', 'player', 'Held question', ?, ?, 'pending_review')`);
  const overlap = "00000000-0000-4000-8000-000000000000";
  const legacyIds = [overlap, ...Array.from({ length: 24 }, () => crypto.randomUUID())].sort();
  legacyIds.forEach((id) => addPlay.run(id));
  addBoard.run(post.id, overlap, 100, 100);
  const older = crypto.randomUUID();
  addBoard.run(post.id, older, 99, 99);
  const queue = (query = "") => call("coach-a", query, null, {}, "moderation/queue");
  const first = (await queue()).body;
  assert.equal(first.count, 27);
  assert.equal(first.posts.length, 25);
  assert.equal(first.posts[0].bulletinMessageId, older);
  const second = (await queue(`?cursor=${encodeURIComponent(first.nextCursor)}`)).body;
  assert.equal(second.nextCursor, null);
  assert.equal(second.posts.length, 2);
  assert.deepEqual(new Set([...first.posts, ...second.posts].map(({ id }) => id)), new Set([...legacyIds, `bulletin:${older}`, `bulletin:${overlap}`]));
  const exact = (await queue(`?postId=${overlap}`)).body;
  assert.deepEqual(exact.posts.map(({ id }) => id), [overlap]);
  sqlite.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('team-a', 'new-season', 'New season')");
  assert.equal((await queue("?summary=1")).body.count, 25);
});

test("Bulletin Board share preview uses exact released identities without publishing", async (t) => {
  const { call, sqlite, release } = await fixture(t);
  const published = await release("team-a", "coll", [buck, verts, screen, privatePlay], [
    { ...walk, plays: [...walk.plays, { ...buck, personnel: "12" }] },
    { ...walk, id: "draft-practice", playerVisible: false },
  ]);
  const request = { action: "preview-share", expectedActor: "coach-a", expectedTeamId: "team-a" };
  const collection = { ...request, playIds: [screen.mediaId, privatePlay.mediaId, verts.mediaId, screen.mediaId, buck.mediaId] };
  const preview = await call("coach-a", "", collection);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.releaseRevision, published.playerRelease.revision);
  assert.deepEqual(preview.body.plays.map(({ id }) => id), [screen.mediaId, verts.mediaId, buck.mediaId]);
  assert.equal(preview.body.unavailableCount, 1);
  assert.equal(preview.body.plays.at(-1).diagramVersion, "diagram-v1");

  const practice = await call("coach-a", "", { ...request, practiceId: walk.id });
  assert.deepEqual(practice.body.practice, { id: walk.id, label: walk.name, playCount: 3 });
  assert.deepEqual(practice.body.plays.map(({ id }) => id), [buck.mediaId, verts.mediaId, buck.mediaId]);
  const privatePractice = await call("coach-a", "", { ...request, practiceId: "draft-practice" });
  assert.equal(privatePractice.body.practice, null);
  assert.deepEqual(privatePractice.body.plays, []);

  assert.equal((await call("coach-a-other", "", { ...collection, expectedActor: "coach-a-other" })).status, 403);
  assert.equal((await call("player-a", "", { ...collection, expectedActor: "player-a" })).status, 403);
  assert.equal((await call("coach-a", "", { ...collection, expectedTeamId: "team-b" })).status, 409);
  assert.equal((await call("coach-a", "", { ...collection, practiceId: walk.id })).status, 422);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS total FROM team_stream_posts").get().total, 0);
});

test("postponing, rescheduling and removing events update the scoped calendar and coach follow-up", async (t) => {
  const { call, sqlite } = await fixture(t);
  const event = { ...walkthroughEvent, practiceId: null };
  const post = message({ body: "", event, postToBulletin: false });
  const position = { id: post.id, seasonId: null, expectedActor: "coach-a", expectedTeamId: "team-a" };
  const edit = (payload) => call("coach-a", "", { ...position, ...payload });
  const agenda = async (actor, month) => (await call(actor, `?month=${month}`, null,
    { "X-BC-Expected-Actor": actor, "X-BC-Expected-Team": "team-a" }, "team-calendar")).body;
  const originalMonth = event.date.slice(0, 7);
  const replacement = { ...event, date: "2026-12-12", endDate: "2026-12-12" };
  const replacementMonth = replacement.date.slice(0, 7);
  const detail = `?post=${post.id}&calendarDetail=1`;

  assert.equal((await call("coach-a", "", post)).status, 201);
  const postpone = { action: "event-postpone", editId: crypto.randomUUID(), expectedRevision: 0 };
  const postponed = await edit(postpone);
  assert.equal(postponed.body.post.event.status, "postponed");
  assert.equal((await edit(postpone)).body.appliedRevision, 1);
  assert.deepEqual((await agenda("coach-a", replacementMonth)).postponed, [{ id: post.id, title: event.title, date: event.date }]);
  const originalPage = await agenda("player-a", originalMonth);
  assert.equal(originalPage.postponed, undefined);
  assert.equal(originalPage.events[0].event.status, "postponed");
  assert.equal((await call("player-a", "", {
    postId: post.id, status: "going", eventSequence: 1, expectedRevision: 0, operationId: crypto.randomUUID(),
    expectedActor: "player-a", expectedTeamId: "team-a", seasonId: null,
  }, {}, "team-event-rsvp")).body.code, "stream_event_postponed");

  const reschedule = { action: "event-reschedule", editId: crypto.randomUUID(), expectedRevision: 1, event: replacement };
  assert.equal((await edit({ ...reschedule, event })).status, 422);
  const rescheduled = await edit(reschedule);
  assert.equal(rescheduled.body.post.event.status, "scheduled");
  assert.equal(rescheduled.body.post.event.date, replacement.date);
  assert.equal((await edit(reschedule)).body.appliedRevision, 2);
  const [history] = (await agenda("player-a", originalMonth)).events;
  assert.equal(history.sourceId, post.id);
  assert.equal(history.event.status, "rescheduled");
  assert.equal(history.event.date, event.date);
  assert.equal(history.replacementDate, replacement.date);
  assert.equal((await agenda("player-a", replacementMonth)).events[0].id, post.id);
  assert.equal((await agenda("coach-a", replacementMonth)).postponed, undefined);

  const remove = { action: "event-remove", editId: crypto.randomUUID(), expectedRevision: 2 };
  const receipt = { ok: true, postId: post.id, removed: true, appliedRevision: 3 };
  assert.deepEqual((await edit(remove)).body, receipt);
  assert.deepEqual((await edit(remove)).body, receipt);
  assert.equal((await call("player-a", detail)).status, 404);
  assert.deepEqual((await agenda("player-a", originalMonth)).events, []);
  assert.deepEqual((await agenda("player-a", replacementMonth)).events, []);

  const bulletin = message({ body: "Keep this announcement.", event });
  assert.equal((await call("coach-a", "", bulletin)).status, 201);
  const detached = await edit({ ...remove, id: bulletin.id, editId: crypto.randomUUID(), expectedRevision: 0 });
  assert.equal(detached.body.post.body, bulletin.body);
  assert.equal(detached.body.post.event, undefined);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM team_stream_notification_events WHERE event_key LIKE 'bulletin:correction:%'").get().count, 0);
});
