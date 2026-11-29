import assert from "node:assert/strict";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { teamClipManifestKey } from "../functions/_lib/team-context.js";
import { onRequestPost } from "../functions/clips/manifest.js";
import { onRequestGet } from "../functions/media/clip-migration-check.js";

const sig = "play:permanent-id";
const teamId = "team-a";
const kvValues = new Map();
const objects = new Map();
const calls = { kvPuts: 0, r2Puts: 0, r2Gets: 0, bodyReads: 0, legacyGets: 0 };
const store = {
  async get(key, options = {}) {
    if (key.startsWith("clips:")) calls.legacyGets += 1;
    if (!kvValues.has(key)) return null;
    const raw = kvValues.get(key);
    return options.type === "json" ? JSON.parse(raw) : raw;
  },
  async put(key, value) {
    calls.kvPuts += 1;
    kvValues.set(key, String(value));
  },
};
const bucket = {
  async put(key, value, options = {}) {
    if (options.onlyIf?.get("If-None-Match") === "*" && objects.has(key)) return null;
    const bytes = new Uint8Array(value instanceof ArrayBuffer ? value : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    const record = {
      size: bytes.byteLength,
      bytes,
      version: "object-version-1",
      customMetadata: { ...(options.customMetadata || {}) },
      httpMetadata: { ...(options.httpMetadata || {}) },
    };
    objects.set(key, record);
    calls.r2Puts += 1;
    return record;
  },
  async head(key) { return objects.get(key) || null; },
  async get(key) {
    calls.r2Gets += 1;
    const object = objects.get(key);
    if (!object) return null;
    return {
      ...object,
      async arrayBuffer() {
        calls.bodyReads += 1;
        return object.bytes.slice().buffer;
      },
    };
  },
};
const env = {
  AUTH_SESSION_SECRET: "clip-migration-check-test-secret",
  AUTH_PRIMARY_TEAM_ID: teamId,
  DB: {
    prepare(sql) {
      return { bind() { return {
        async first() {
          if (sql.includes("AS catalog_epoch")) {
            return { season_id: null, workspace_revision: null, catalog_epoch: null };
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        async run() { return { success: true, meta: { changes: 1 } }; },
      }; } };
    },
  },
  SYNC_KV: store,
  CLIPS: bucket,
};
const adminCookie = await createSessionCookie({ username: "admin", role: "admin" }, env);
const coachCookie = await createSessionCookie({ username: "coach", role: "coach" }, env);
const playerCookie = await createSessionCookie({ username: "player", role: "player" }, env);
const otherAdminCookie = await createSessionCookie({
  username: "other-admin", role: "admin", d1: true, d1_user_id: "other-admin",
}, env);
const otherTeamEnv = {
  ...env,
  DB: {
    prepare() {
      return { bind() { return { first: async () => ({ role: "admin", status: "active", team_id: "team-b" }) }; } };
    },
  },
};
const upload = new Request(`https://bcoffense.test/clips/manifest?sig=${encodeURIComponent(sig)}`, {
  method: "POST",
  headers: {
    Cookie: adminCookie.split(";")[0],
    "Content-Type": "video/mp4",
    "X-BC-Idempotency-Key": "clip-migration-check-upload-01",
  },
  body: new Uint8Array([1, 2, 3, 4]),
});
const uploaded = await onRequestPost({ request: upload, env });
assert.equal(uploaded.status, 200);
const { clip } = await uploaded.json();
const key = teamClipManifestKey(teamId, sig);
const originalManifest = kvValues.get(key);
const [entry] = JSON.parse(originalManifest);
const record = objects.get(entry.r2key);
const originalBytes = record.bytes.slice();
const originalMetadata = { ...record.customMetadata };

function inspect(query = `?sig=${encodeURIComponent(sig)}&id=${clip.id}`, cookie = adminCookie, requestEnv = env) {
  return onRequestGet({
    request: new Request(`https://bcoffense.test/media/clip-migration-check${query}`, {
      headers: cookie ? { Cookie: cookie.split(";")[0] } : {},
    }),
    env: requestEnv,
  });
}

const before = { ...calls };
assert.equal((await inspect(undefined, "")).status, 401);
assert.equal((await inspect(undefined, coachCookie)).status, 403);
assert.equal((await inspect(undefined, playerCookie)).status, 403);
assert.equal(calls.r2Gets, before.r2Gets, "unauthorized requests cannot read media");
assert.equal((await inspect("?sig=x&sig=y&id=z")).status, 400);
assert.equal((await inspect("?sig=x&id=")).status, 400);

const valid = await inspect();
assert.equal(valid.status, 200);
assert.match(valid.headers.get("cache-control"), /no-store/i);
const result = await valid.json();
assert.equal(result.observation.id, clip.id);
assert.equal(result.observation.objectVersion, "object-version-1");
assert.equal(result.observation.checksum, entry.checksum);
assert.equal(result.observation.playOwnershipVerified, false);
assert.equal(result.observation.catalogReady, false);
assert.match(result.observation.manifestChecksum, /^[a-f0-9]{64}$/);
assert.equal(calls.kvPuts, before.kvPuts, "inspection does not write KV");
assert.equal(calls.r2Puts, before.r2Puts, "inspection does not write R2");

assert.equal((await inspect(undefined, otherAdminCookie, otherTeamEnv)).status, 404, "another team cannot inspect this manifest");
kvValues.set(`clips:${sig}`, originalManifest);
kvValues.delete(key);
assert.equal((await inspect()).status, 409, "legacy-only manifests require manual reconciliation");
const legacyGetsBefore = calls.legacyGets;
assert.equal((await inspect(undefined, otherAdminCookie, otherTeamEnv)).status, 404, "another team cannot inspect primary-team legacy evidence");
assert.equal(calls.legacyGets, legacyGetsBefore, "non-primary teams never read the global legacy manifest");
kvValues.set(key, "{bad json");
assert.equal((await inspect()).status, 409, "corrupt canonical data does not fall back to legacy");
kvValues.set(key, JSON.stringify({ deleted: true }));
assert.equal((await inspect()).status, 404, "a canonical tombstone cannot revive legacy data");
kvValues.set(key, JSON.stringify([entry, entry]));
assert.equal((await inspect()).status, 409, "duplicate clip IDs are ambiguous");
kvValues.set(key, JSON.stringify([{ ...entry, r2key: "media/teams/team-b/clips/other" }]));
const getsBeforeUnsafe = calls.r2Gets;
assert.equal((await inspect()).status, 409);
assert.equal(calls.r2Gets, getsBeforeUnsafe, "untrusted pointers cannot trigger cross-team object reads");
kvValues.set(key, JSON.stringify([{ ...entry, idempotencyKey: undefined }]));
assert.equal((await inspect()).status, 409, "older objects without scoped upload receipts are not inferred safe");
kvValues.set(key, JSON.stringify([{ ...entry, size: 25 * 1024 * 1024 + 1 }]));
assert.equal((await inspect()).status, 409, "oversized media is rejected before reading its bytes");
kvValues.set(key, originalManifest);
record.customMetadata.teamId = "team-b";
const readsBeforeMismatch = calls.bodyReads;
assert.equal((await inspect()).status, 409);
assert.equal(calls.bodyReads, readsBeforeMismatch, "incorrect receipt metadata is rejected before reading bytes");
record.customMetadata = originalMetadata;
record.bytes = new Uint8Array([4, 3, 2, 1]);
assert.equal((await inspect()).status, 409, "bytes must match their receipt checksum, not just metadata");
record.bytes = originalBytes;
objects.delete(entry.r2key);
assert.equal((await inspect()).status, 409, "missing media is surfaced instead of reported as verified");
objects.set(entry.r2key, record);
assert.equal((await inspect()).status, 200, "a valid record still works after inspection failures");

console.log("clip migration inspection: authorization, scoping, receipt integrity, and read-only safety verified");
