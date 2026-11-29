import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { imageVersionedR2Key, sha256Hex } from "../functions/_lib/image-media.js";
import { onRequestPut, onRequestDelete } from "../functions/images/file.js";
import { onRequestPost as migrate } from "../functions/images/migrate-legacy.js";
import { onRequestPost as repair } from "../functions/images/repair-legacy.js";

const dir = new URL("../migrations/", import.meta.url);
const schema = await Promise.all(
  (await readdir(dir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()
    .map((name) => readFile(new URL(name, dir), "utf8")),
);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const checksum = await sha256Hex(png);

async function fixture() {
  const raw = new DatabaseSync(":memory:");
  for (const migration of schema) raw.exec(migration);
  raw.exec("PRAGMA foreign_keys = ON; INSERT INTO teams(id, name) VALUES ('a', 'A')");
  const key = imageVersionedR2Key("a", "play", "old");
  raw.prepare(`INSERT INTO team_media_manifests(
    team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
  ) VALUES ('a', 'play', 'diagram', 'old', ?, ?, 'image/png', ?, 'date', 'coach')`)
    .run(key, png.length, checksum);
  let firstHook = null;
  const DB = {
    prepare(sql) {
      return { bind(...args) { return {
        async first() {
          if (firstHook) firstHook(sql);
          return raw.prepare(sql).get(...args) || null;
        },
        async run() { return { success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }; },
      }; } };
    },
  };
  const objects = new Map();
  const calls = { put: 0, head: 0 };
  let headHook = null;
  let putHook = null;
  let beforePutHook = null;
  const bucket = {
    async head(objectKey) {
      calls.head += 1;
      if (headHook) { const hook = headHook; headHook = null; hook(); }
      return objects.get(objectKey) || null;
    },
    async put(objectKey, body, options) {
      calls.put += 1;
      if (beforePutHook) { const hook = beforePutHook; beforePutHook = null; hook(); }
      if (options.onlyIf?.get("If-None-Match") === "*" && objects.has(objectKey)) return null;
      const object = { size: body.byteLength, customMetadata: options.customMetadata };
      objects.set(objectKey, object);
      if (putHook) { const hook = putHook; putHook = null; hook(); }
      return object;
    },
  };
  const env = {
    DB, CLIPS: bucket, AUTH_PRIMARY_TEAM_ID: "a",
    AUTH_SESSION_SECRET: "diagram-season-route-test-secret",
  };
  const cookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const request = (method, body = png, headers = {}) => new Request("https://bcoffense.test/images/file?sig=play", {
    method,
    headers: { Cookie: cookie, ...(method === "PUT" ? { "Content-Type": "image/png" } : {}), ...headers },
    ...(method === "PUT" || method === "POST" ? { body } : {}),
  });
  return {
    raw, env, key, objects, calls, request,
    startSeason() { raw.exec("INSERT INTO team_seasons(team_id, season_id, name) VALUES ('a', 's1', 'One')"); },
    onHead(fn) { headHook = fn; },
    onPut(fn) { putHook = fn; },
    beforePut(fn) { beforePutHook = fn; },
    onFirst(fn) { firstHook = fn; },
  };
}

{
  const f = await fixture();
  f.raw.exec("DELETE FROM team_media_manifests");
  let checks = 0;
  f.onFirst((sql) => {
    if (sql.includes("AS pointer_version") && ++checks === 2) f.startSeason();
  });
  const response = await onRequestDelete({ env: f.env, request: f.request("DELETE") });
  assert.equal(response.status, 409, "an idempotent delete must not acknowledge after a season transition");
  f.raw.close();
}

{
  const f = await fixture();
  f.raw.exec("UPDATE team_media_manifests SET r2_key = 'untrusted' WHERE team_id = 'a'");
  const response = await onRequestDelete({ env: f.env, request: f.request("DELETE") });
  assert.equal(response.status, 409, "an untrusted row is not an absent pointer");
  assert.equal(f.raw.prepare("SELECT version FROM team_media_manifests").get().version, "old");
  f.raw.close();
}

{
  const f = await fixture();
  f.onFirst((sql) => { if (sql.includes("AS pointer_version")) throw new Error("D1 unavailable"); });
  const response = await onRequestPut({ env: f.env, request: f.request("PUT") });
  assert.equal(response.status, 503, "failed season checks must fail closed");
  assert.equal(f.calls.put, 0);
  f.raw.close();
}

{
  const f = await fixture();
  const concurrent = { size: 2, customMetadata: { source: "another writer" } };
  f.beforePut(() => f.objects.set(f.key, concurrent));
  const response = await onRequestPut({ env: f.env, request: f.request("PUT") });
  assert.equal(response.status, 409);
  assert.equal(f.objects.get(f.key), concurrent, "recovery must not overwrite an object restored concurrently");
  assert.equal(f.raw.prepare("SELECT version FROM team_media_manifests").get().version, "old");
  f.raw.close();
}

{
  const f = await fixture();
  f.startSeason();
  for (const [route, request] of [
    [onRequestPut, f.request("PUT")],
    [onRequestDelete, f.request("DELETE", null, { "X-BC-Expected-Version": "old" })],
    [migrate, f.request("POST", JSON.stringify({ items: [{ mediaId: "play", sourceKey: "images/a", expectedLegacyChecksum: checksum }] }), { "Content-Type": "application/json" })],
    [repair, f.request("POST", JSON.stringify({ mediaId: "play", sourceKey: "images/a", expectedCurrentChecksum: checksum, expectedLegacyChecksum: checksum }), { "Content-Type": "application/json" })],
  ]) {
    const response = await route({ env: f.env, request });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "BC_DIAGRAM_SEASON_FENCE_REQUIRED");
  }
  assert.deepEqual(f.calls, { put: 0, head: 0 }, "active seasons reject old mutation routes before accessing R2");
  f.raw.close();
}

for (const missing of [false, true]) {
  const f = await fixture();
  if (!missing) f.objects.set(f.key, {
    size: png.length, customMetadata: { teamId: "a", mediaId: "play", version: "old", checksum },
  });
  f.onHead(() => f.startSeason());
  const response = await onRequestPut({ env: f.env, request: f.request("PUT") });
  assert.equal(response.status, 409, "an in-flight idempotent upload cannot acknowledge after the season changes");
  assert.equal((await response.json()).code, "BC_DIAGRAM_SEASON_FENCE_REQUIRED");
  assert.equal(f.raw.prepare("SELECT version FROM team_media_manifests").get().version, "old");
  f.raw.close();
}

{
  const f = await fixture();
  f.objects.set(f.key, {
    size: png.length, customMetadata: { teamId: "a", mediaId: "play", version: "old", checksum },
  });
  f.onHead(() => f.raw.exec("UPDATE team_media_manifests SET version = 'new' WHERE team_id = 'a' AND media_id = 'play'"));
  const response = await onRequestPut({ env: f.env, request: f.request("PUT") });
  assert.equal(response.status, 409, "an idempotent response cannot confirm an outdated pointer");
  f.raw.close();
}

{
  const f = await fixture();
  f.onPut(() => f.startSeason());
  const changed = new Uint8Array([...png, 42]);
  const response = await onRequestPut({ env: f.env, request: f.request("PUT", changed) });
  assert.equal(response.status, 409, "a season change during a new upload blocks the pointer commit");
  assert.equal((await response.json()).code, "BC_DIAGRAM_SEASON_FENCE_REQUIRED");
  assert.equal(f.raw.prepare("SELECT version FROM team_media_manifests").get().version, "old");
  f.raw.close();
}

console.log("diagram route fence: active seasons, idempotent races, and in-flight writes verified");
