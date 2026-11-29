import assert from "node:assert/strict";
import { copyLegacyClip } from "../functions/_lib/legacy-clip-copy.js";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestPost as migrateSignal } from "../functions/media/migrate-legacy-signal-manifests.js";
import { onRequestPost as migratePlay } from "../functions/media/migrate-legacy-play-clip-manifests.js";

const sourceKey = "clips/clip1";
const destination = "media/teams/team-a/clips/clip1";
const options = { teamId: "team-a", id: "clip1", sourceKey, kind: "signal-clip" };
const original = new Uint8Array([1, 2, 3]);

function object(bytes, extra = {}) {
  const data = Uint8Array.from(bytes);
  return {
    size: data.length,
    etag: "source-etag",
    httpMetadata: { contentType: "video/mp4" },
    customMetadata: {},
    ...extra,
    async arrayBuffer() { return data.slice().buffer; },
  };
}

function fixture() {
  const objects = new Map([[sourceKey, object(original)]]);
  let beforePut = null;
  const bucket = {
    async get(key) { return objects.get(key) || null; },
    async put(key, bytes, opts) {
      if (beforePut) { const hook = beforePut; beforePut = null; hook(); }
      assert.equal(opts.onlyIf.get("If-None-Match"), "*");
      if (objects.has(key)) return null;
      const saved = object(new Uint8Array(bytes), {
        httpMetadata: opts.httpMetadata,
        customMetadata: opts.customMetadata,
      });
      objects.set(key, saved);
      return saved;
    },
  };
  return { bucket, objects, beforePut(fn) { beforePut = fn; } };
}

for (const kind of ["signal-clip", "play-clip"]) {
  const f = fixture();
  const result = await copyLegacyClip(f.bucket, { ...options, kind });
  assert.equal(result.r2key, destination);
  assert.equal(result.size, original.length);
  assert.deepEqual(new Uint8Array(await f.objects.get(destination).arrayBuffer()), original);
  assert.equal(f.objects.get(destination).customMetadata.kind, kind);
  await copyLegacyClip(f.bucket, { ...options, kind });
}

{
  const f = fixture();
  const different = object([3, 2, 1], {
    customMetadata: { migratedFrom: sourceKey, legacyId: "clip1", kind: "signal-clip" },
  });
  f.beforePut(() => f.objects.set(destination, different));
  await assert.rejects(copyLegacyClip(f.bucket, options), /bytes do not match/);
  assert.equal(f.objects.get(destination), different, "a racing destination is never overwritten");
}

{
  const f = fixture();
  f.objects.set(destination, object(original, {
    customMetadata: { migratedFrom: "clips/other", legacyId: "clip1", kind: "signal-clip" },
  }));
  await assert.rejects(copyLegacyClip(f.bucket, options), /does not match/);
}

{
  const f = fixture();
  let read = false;
  f.objects.set(sourceKey, object(original, {
    size: 25 * 1024 * 1024 + 1,
    async arrayBuffer() { read = true; return original.buffer; },
  }));
  await assert.rejects(copyLegacyClip(f.bucket, options), /too large/);
  assert.equal(read, false, "oversized source is rejected before buffering");
  assert.equal(f.objects.has(destination), false);
}

for (const [kind, conflict] of [["signal", false], ["signal", true], ["play", false], ["play", true]]) {
  const f = fixture();
  const conflicting = object([3, 2, 1], {
    customMetadata: {
      migratedFrom: sourceKey, legacyId: "clip1", kind: `${kind}-clip`, legacyEtag: "source-etag",
    },
  });
  if (conflict) f.objects.set(destination, conflicting);
  const sig = kind === "signal" ? "signals/motion/jet" : "Trips|Power|11|Run";
  const writes = [];
  const getObject = f.bucket.get;
  f.bucket.get = async (key) => key === "workspace"
    ? { text: async () => JSON.stringify({ playbook: [{ id: "p1", mediaId: "play:p1", formation: "Trips", play: "Power", personnel: "11", type: "Run" }] }) }
    : getObject(key);
  const env = {
    AUTH_SESSION_SECRET: "legacy-clip-copy-test-secret",
    AUTH_PRIMARY_TEAM_ID: "team-a",
    CLIPS: f.bucket,
    DB: { async batch() { throw new Error("Unexpected batch"); }, prepare(sql) { return { bind() { return {
      async run() { return { success: true, meta: { changes: 1 } }; },
      async first() {
        if (sql.includes("AS catalog_epoch")) {
          return { season_id: null, workspace_revision: "a".repeat(64), catalog_epoch: null };
        }
        if (sql.includes("FROM team_workspace_current")) {
          return { team_id: "team-a", workspace_revision: "a".repeat(64), player_release_revision: "b".repeat(64) };
        }
        if (sql.includes("FROM team_workspace_revisions")) {
          return { team_id: "team-a", revision: "a".repeat(64), r2_key: "workspace" };
        }
        return null;
      },
    }; } }; } },
    SYNC_KV: {
      async list() { return { keys: [{ name: `clips:${sig}` }], list_complete: true }; },
      async get(key) { return key === `clips:${sig}` ? [{ id: "clip1", r2key: sourceKey }] : null; },
      async put(key, value) { writes.push({ key, value }); },
    },
  };
  const cookie = (await createSessionCookie({ username: "admin", role: "admin" }, env)).split(";")[0];
  const response = await (kind === "signal" ? migrateSignal : migratePlay)({
    env, request: new Request("https://bcoffense.test/media/migrate", {
      method: "POST", headers: { Cookie: cookie, "X-BC-Legacy-Migration-Mode": "bounded-v1" },
    }),
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  if (conflict) {
    assert.deepEqual(data.failed, [sig]);
    assert.equal(writes.length, 0, "a mismatched copy cannot become a canonical manifest");
    assert.equal(f.objects.get(destination), conflicting);
  } else {
    assert.deepEqual(data.failed, []);
    assert.equal(writes.length, kind === "play" ? 2 : 1);
    assert.deepEqual(new Uint8Array(await f.objects.get(destination).arrayBuffer()), original);
  }
}

console.log("legacy clip copying: conditional creation, byte verification, and failure retention verified");
