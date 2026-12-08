import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest as middleware } from "../functions/_middleware.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import {
  resolveTeamStreamAttachments, teamStreamAttachmentKey,
} from "../functions/_lib/team-stream-attachment-storage.js";
import { onRequestGet, onRequestPut } from "../functions/api/team-stream-attachment.js";

const migrations = new URL("../migrations/", import.meta.url);
const IMAGE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2KYAAAAASUVORK5CYII=", "base64");
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const ORIGIN = "https://bcoffense.test";
const ENDPOINT = `${ORIGIN}/api/team-stream-attachment`;

async function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const name of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    db.exec(await readFile(new URL(name, migrations), "utf8"));
  }
  db.exec(`INSERT INTO teams(id, name) VALUES ('a','A'), ('b','B');
    INSERT INTO users(id, email, display_name, role, team_id) VALUES
      ('coach-a','coach-a@example.test','Coach','coach','a'),
      ('coach-denied','coach-denied@example.test','Coach','coach','a'),
      ('admin-a','admin-a@example.test','Admin','admin','a'),
      ('admin-b','admin-b@example.test','Admin','admin','b'),
      ('player-a','player-a@example.test','Player','player','a'),
      ('player-denied','player-denied@example.test','Player','player','a');
    INSERT INTO staff_access (user_id, team_id, permissions_json)
      VALUES ('coach-a', 'a', '["feature:publish_team"]');`);
  const objects = new Map();
  const counts = { get: 0, put: 0, head: 0 };
  const env = {
    AUTH_SESSION_SECRET: "bulletin-board-attachment-test",
    DB: {
      prepare(sql) {
        return { bind: (...args) => ({
          sql, args,
          first: async () => db.prepare(sql).get(...args) ?? null,
          all: async () => ({ results: db.prepare(sql).all(...args) }),
        }) };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = statements.map(({ sql, args }) => ({ results: db.prepare(sql).all(...args) }));
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
    CLIPS: {
      async put(key, bytes, options) {
        counts.put += 1;
        assert.equal(options.onlyIf.get("If-None-Match"), "*");
        assert.equal(options.sha256, options.customMetadata.sha256);
        if (objects.has(key)) return null;
        const object = { bytes: new Uint8Array(bytes), size: bytes.byteLength, customMetadata: options.customMetadata };
        objects.set(key, object);
        return object;
      },
      async head(key) {
        counts.head += 1;
        return objects.get(key) ?? null;
      },
      async get(key) {
        counts.get += 1;
        const object = objects.get(key);
        return object ? { ...object, body: new Response(object.bytes).body } : null;
      },
    },
  };
  const sessions = new Map();
  for (const { id, email, display_name, role, team_id } of db.prepare("SELECT * FROM users").all()) {
    const cookie = await createSessionCookie({
      username: email, label: display_name, role, d1: true, d1_user_id: id,
    }, env);
    sessions.set(id, { cookie: cookie.split(";")[0], teamId: team_id, username: email, d1UserId: id, role });
  }
  async function upload(user, id = crypto.randomUUID(), opts = {}) {
    const { bytes = IMAGE, type = "image/png", name = "Practice.png", season = "", headers = {} } = opts;
    const session = sessions.get(user);
    const params = new URLSearchParams({ file: id, season, name });
    const request = new Request(`${ENDPOINT}?${params}`, {
      method: "PUT",
      headers: {
        ...(session && { Cookie: session.cookie, "X-BC-Expected-Actor": user, "X-BC-Expected-Team": session.teamId }),
        "Content-Type": type, Origin: ORIGIN, ...headers,
      },
      body: bytes,
      ...(bytes instanceof ReadableStream ? { duplex: "half" } : {}),
    });
    const context = { request, env, data: {}, next: () => onRequestPut(context) };
    const response = await middleware(context);
    return { status: response.status, ...(await response.json()) };
  }
  function get(user, postId, fileId, download = false) {
    const params = new URLSearchParams({ post: postId, file: fileId });
    if (download) params.set("download", "1");
    const request = new Request(`${ENDPOINT}?${params}`, {
      headers: sessions.has(user) ? { Cookie: sessions.get(user).cookie } : {},
    });
    const context = { request, env, data: {}, next: () => onRequestGet(context) };
    return middleware(context);
  }
  function post(attachments, { team = "a", season = null, onBoard = 1, audience = null } = {}) {
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO team_stream_posts
      (team_id, season_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at,
       post_to_bulletin, audience_json, attachments_json, event_json)
      VALUES (?, ?, ?, 'account:coach-a', 'Coach', 'Practice', '[]', '[]', unixepoch(), ?, ?, ?, ?)`)
      .run(team, season, id, onBoard, audience && JSON.stringify(audience), JSON.stringify(attachments), onBoard ? null : "{}");
    return id;
  }
  return { db, env, counts, sessions, objects, upload, post, get };
}

test("uploads are bounded, restricted to current publishers, and immutable across retries", async (t) => {
  const { db, counts, upload } = await fixture(t);
  const id = crypto.randomUUID();
  assert.equal((await upload(null, id)).status, 401);
  assert.equal((await upload("player-a", id)).status, 403);
  assert.equal((await upload("coach-denied", id)).status, 403);
  assert.equal((await upload("coach-a", id, { headers: { "X-BC-Expected-Actor": "admin-a" } })).code, "stream_account_changed");
  assert.equal((await upload("coach-a", id, { headers: { "X-BC-Expected-Team": "b" } })).code, "stream_account_changed");
  assert.equal((await upload("coach-a", id, { headers: { Origin: "https://outside.test" } })).status, 403);
  assert.equal((await upload("coach-a", id, { season: "another-season" })).code, "stream_season_changed");
  assert.equal((await upload("coach-a", id, { bytes: Buffer.from("text") })).status, 415);
  assert.equal((await upload("coach-a", id, { type: "application/pdf", bytes: IMAGE })).status, 415);
  assert.equal((await upload("coach-a", id, { headers: { "Content-Length": String(5 * 1024 * 1024 + 1) } })).status, 413);
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(5 * 1024 * 1024 + 1));
    controller.close();
  } });
  assert.equal((await upload("coach-a", id, { bytes: stream })).status, 413);
  assert.equal(counts.put, 0);

  const filename = { name: "../Café\r\n Diagram.PNG" };
  const result = await upload("coach-a", id, filename);
  assert.deepEqual(result, { status: 200, ok: true,
    attachment: { id, name: "Café Diagram.png", type: "image/png", size: IMAGE.byteLength } });
  assert.deepEqual(await upload("coach-a", id, filename), result);
  assert.equal((await upload("admin-a", id, filename)).code, "attachment_upload_conflict");
  assert.equal((await upload("coach-a", id, { ...filename, bytes: Buffer.concat([IMAGE, Buffer.from([0])]) })).code,
    "attachment_upload_conflict");
  assert.equal(counts.put, 2);
  assert.equal(counts.head, 1);
  assert.equal(db.prepare("SELECT count(*) AS total FROM team_stream_attachments WHERE ready_at IS NOT NULL").get().total, 1);
});

test("downloads require the active Board post, its audience, and its exact attached file", async (t) => {
  const { db, counts, upload, post, get } = await fixture(t);
  const image = (await upload("coach-a", crypto.randomUUID(), { name: "Café Diagram.png" })).attachment;
  const pdf = (await upload("coach-a", crypto.randomUUID(), { bytes: PDF, type: "application/pdf", name: "Install.pdf" })).attachment;
  const visible = post([image, pdf], { audience: { kind: "groups", groups: ["QB"], playerIds: ["player-a"] } });
  const unlinked = post([]);
  const calendarOnly = post([image], { onBoard: 0 });
  assert.equal((await get(null, visible, image.id)).status, 401);
  assert.equal((await get("player-denied", visible, image.id)).status, 404);
  assert.equal((await get("admin-b", visible, image.id)).status, 404);
  assert.equal((await get("admin-a", visible, crypto.randomUUID())).status, 404);
  assert.equal((await get("admin-a", unlinked, image.id)).status, 404);
  assert.equal((await get("admin-a", calendarOnly, image.id)).status, 404);
  assert.equal(counts.get, 0);

  const inline = await get("player-a", visible, image.id);
  assert.equal(inline.status, 200);
  assert.equal(inline.headers.get("Content-Type"), "image/png");
  assert.match(inline.headers.get("Content-Disposition"), /^inline;.*Caf%C3%A9%20Diagram\.png$/);
  assert.equal(inline.headers.get("Cache-Control"), "private, no-store");
  assert.equal(inline.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(inline.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.deepEqual(Buffer.from(await inline.arrayBuffer()), IMAGE);
  const download = await get("admin-a", visible, image.id, true);
  assert.match(download.headers.get("Content-Disposition"), /^attachment;/);
  await download.body.cancel();
  const pdfResponse = await get("player-a", visible, pdf.id);
  assert.equal(pdfResponse.headers.get("Content-Type"), "application/pdf");
  assert.match(pdfResponse.headers.get("Content-Disposition"), /^attachment;/);
  assert.deepEqual(Buffer.from(await pdfResponse.arrayBuffer()), PDF);

  db.prepare("UPDATE team_stream_posts SET withdrawn_at = unixepoch() WHERE id = ?").run(visible);
  assert.equal((await get("player-a", visible, image.id)).status, 404);
  db.exec("INSERT INTO team_seasons (team_id, season_id, name) VALUES ('a', 'next-season', 'Next season')");
  assert.equal((await get("player-a", post([image]), image.id)).status, 404);
  assert.equal(counts.get, 3);
});

test("post and schedule resolution accepts only owned files or files linked to a visible source", async (t) => {
  const { db, env, sessions, upload, post } = await fixture(t);
  const first = (await upload("coach-a")).attachment;
  const second = (await upload("admin-a")).attachment;
  const source = post([second, first], { audience: { kind: "groups", groups: ["QB"], playerIds: ["player-a"] } });
  const resolve = (user, refs) => resolveTeamStreamAttachments(env.DB, sessions.get(user), { seasonId: null }, refs);
  const denied = { code: "attachment_unavailable", status: 409 };
  assert.deepEqual(JSON.parse(JSON.stringify(await resolve("coach-a", [{ id: first.id }]))), [first]);
  assert.deepEqual(JSON.parse(JSON.stringify(await resolve("coach-a", [
    { id: first.id, sourcePostId: source }, { id: second.id, sourcePostId: source },
  ]))), [first, second]);
  await assert.rejects(resolve("coach-a", [{ id: second.id }]), denied);
  await assert.rejects(resolve("coach-a", [{ id: first.id, sourcePostId: crypto.randomUUID() }]), denied);
  await assert.rejects(resolve("player-denied", [{ id: first.id, sourcePostId: source }]), denied);
  await assert.rejects(resolve("admin-b", [{ id: first.id, sourcePostId: source }]), denied);
  db.prepare("UPDATE team_stream_attachments SET ready_at = NULL WHERE id = ?").run(first.id);
  await assert.rejects(resolve("coach-a", [{ id: first.id }]), denied);
  db.prepare("UPDATE team_stream_posts SET attachments_json = '[]' WHERE id = ?").run(source);
  await assert.rejects(resolve("coach-a", [{ id: second.id, sourcePostId: source }]), denied);
});

test("retry recovers a saved R2 upload interrupted before D1 marked it ready", async (t) => {
  const { db, env, objects, counts, upload } = await fixture(t);
  const id = crypto.randomUUID();
  const put = env.CLIPS.put.bind(env.CLIPS);
  env.CLIPS.put = async (key, bytes, options) => {
    const object = await put(key, bytes, options);
    db.exec("DELETE FROM staff_access WHERE user_id = 'coach-a'");
    return object;
  };
  assert.equal((await upload("coach-a", id)).status, 403);
  assert.ok(objects.has(teamStreamAttachmentKey("a", id)));
  assert.equal(db.prepare("SELECT ready_at FROM team_stream_attachments WHERE id = ?").get(id).ready_at, null);
  env.CLIPS.put = put;
  db.exec(`INSERT INTO staff_access (user_id, team_id, permissions_json)
    VALUES ('coach-a', 'a', '["feature:publish_team"]')`);
  assert.equal((await upload("coach-a", id)).status, 200);
  assert.equal(counts.head, 1);
  assert.ok(db.prepare("SELECT ready_at FROM team_stream_attachments WHERE id = ?").get(id).ready_at);
});

test("daily quota counts reservations and still permits an existing retry", async (t) => {
  const { db, upload, counts } = await fixture(t);
  const first = (await upload("coach-a")).attachment;
  db.exec(`WITH RECURSIVE sequence(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM sequence WHERE n<47)
    INSERT INTO team_stream_attachments (team_id,id,author_key,name,content_type,byte_size,checksum,created_at)
    SELECT 'a', CAST(n AS TEXT), 'account:coach-a', 'Pending.png', 'image/png', 1, lower(hex(zeroblob(32))), unixepoch() FROM sequence`);
  assert.equal((await upload("coach-a")).code, "attachment_upload_limit");
  assert.equal((await upload("coach-a", first.id)).status, 200);
  assert.equal((await upload("admin-a")).status, 200);
  assert.equal(counts.put, 3);
});
