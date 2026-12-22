import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { diagramPreviewKey } from "../functions/_lib/diagram-preview.js";
import { imageVersionedR2Key, sha256Hex } from "../functions/_lib/image-media.js";
import { onRequestPost as batchManifest } from "../functions/images/batch-manifest.js";
import { onRequestGet as getDiagramFile, onRequestPost as saveDiagramPreview, onRequestPut as putDiagramFile } from "../functions/images/file.js";
import { onRequestGet as getDiagramManifest } from "../functions/images/manifest.js";

const TEAM_ID = "team-a";
const MEDIA_ID = "play:diagram-cloud-availability";
const VERSION = "diagram-version-1";
// The route verifies image magic bytes, so this compact PNG header is enough
// to exercise the immutable-object safety path without a fixture binary.
const ORIGINAL_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DIFFERENT_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x52, 0x45, 0x50, 0x4c,
]);
const root = fileURLToPath(new URL("..", import.meta.url));
const source = (relativePath) => readFile(new URL(relativePath, `file://${root}/`), "utf8");

function cloneBytes(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  throw new Error("Expected ArrayBuffer-compatible diagram bytes.");
}

function makeBucket() {
  const objects = new Map();
  const calls = { head: [], get: [], put: [] };
  return {
    calls,
    remove(key) { objects.delete(key); },
    async head(key) {
      calls.head.push(key);
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        size: entry.bytes.byteLength,
        httpMetadata: { ...entry.httpMetadata },
        customMetadata: { ...entry.customMetadata },
      };
    },
    async get(key) {
      calls.get.push(key);
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: new Response(entry.bytes).body,
        size: entry.bytes.byteLength,
        httpEtag: "\"diagram-test-etag\"",
        customMetadata: { ...entry.customMetadata },
      };
    },
    async put(key, value, options = {}) {
      const bytes = cloneBytes(value);
      calls.put.push({ key, bytes, options });
      if (options.onlyIf?.get?.("If-None-Match") === "*" && objects.has(key)) return null;
      objects.set(key, {
        bytes,
        httpMetadata: { ...(options.httpMetadata || {}) },
        customMetadata: { ...(options.customMetadata || {}) },
      });
      return { key, size: bytes.byteLength };
    },
  };
}

async function makeFixture(original = ORIGINAL_BYTES) {
  const checksum = await sha256Hex(original);
  const manifest = {
    version: VERSION,
    r2_key: imageVersionedR2Key(TEAM_ID, MEDIA_ID, VERSION),
    size: original.byteLength,
    content_type: "image/png",
    checksum,
    uploaded_at: "2026-08-14T12:00:00.000Z",
    uploaded_by: "admin",
  };
  let writes = 0;
  const reads = [];
  let failBatchRead = false;
  let seasonId = null;
  const env = {
    AUTH_SESSION_SECRET: "diagram-cloud-availability-test-secret",
    AUTH_PRIMARY_TEAM_ID: TEAM_ID,
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                if (sql.includes("AS pointer_version")) return { season_id: seasonId, pointer_version: manifest.version };
                return { ...manifest };
              },
              async all() {
                reads.push({ sql, args });
                if (failBatchRead) throw new Error("test database failure");
                return {
                  results: args[0] === TEAM_ID && args.includes(MEDIA_ID)
                    ? [{ media_id: MEDIA_ID, ...manifest }]
                    : [],
                };
              },
              async run() {
                writes += 1;
                return { meta: { changes: 1 } };
              },
            };
          },
        };
      },
    },
    CLIPS: makeBucket(),
  };
  const cookie = await createSessionCookie({
    username: "admin",
    role: "admin",
    label: "Admin",
  }, env);
  const request = (path, options = {}) => new Request(`https://bcoffense.test${path}`, {
    ...options,
    headers: {
      Accept: "application/json",
      Cookie: cookie.split(";", 1)[0],
      ...(options.headers || {}),
    },
  });
  return {
    env,
    manifest,
    request,
    reads,
    failBatchReads() { failBatchRead = true; },
    useSeason(id) { seasonId = id; },
    get writes() { return writes; },
  };
}

async function putRequest(fixture, bytes, options = {}) {
  const checksum = await sha256Hex(bytes);
  return fixture.request(`/images/file?sig=${encodeURIComponent(MEDIA_ID)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "image/png",
      "X-BC-Idempotency-Key": checksum,
      "X-BC-Expected-Version": VERSION,
      ...(options.expectedTeam ? { "X-BC-Expected-Team": options.expectedTeam } : {}),
      ...(options.recoveryOnly ? { "X-BC-Recovery-Upload": "1" } : {}),
    },
    body: bytes,
  });
}

console.log("\n▸ Diagram cloud availability and repair");

{
  const original = new Uint8Array(49152);
  original.set(ORIGINAL_BYTES);
  const preview = Buffer.from("UklGRmIAAABXRUJQVlA4IFYAAADwBACdASpgAEAAPm00lkgkIyIhJqgAgA2JaQAAJhEmKtsHeyDVo9V7wYBJMkMtmIAA/v4ukP/Xd//0Q8v/uylThUuGrpoWp/5uOB2t40Kfg+XwAAAAAA==", "base64");
  const fixture = await makeFixture(original);
  const { env, manifest } = fixture;
  const previewFile = `/images/file?sig=${encodeURIComponent(MEDIA_ID)}&expectedVersion=${VERSION}&preview=1`;
  const get = (path, headers = {}) => getDiagramFile({ env, request: fixture.request(path, { headers }) });
  const post = (body, headers = {}, path = previewFile) => saveDiagramPreview({ env, request: fixture.request(path, {
    method: "POST", body, headers: {
      "Content-Type": "image/webp", "X-BC-Expected-Team": TEAM_ID, "X-BC-Expected-Actor": "admin",
      "X-BC-Expected-Workspace-Season": "null", "X-BC-Diagram-Checksum": manifest.checksum, ...headers,
    },
  }) });
  await env.CLIPS.put(manifest.r2_key, original);
  const before = await get(previewFile);
  assert.equal(before.headers.get("Content-Type"), "image/png", "missing previews fall back to the authorized original");
  assert.equal((await before.arrayBuffer()).byteLength, original.byteLength);

  assert.equal((await post(preview, { "X-BC-Expected-Actor": "another-coach" })).status, 409);
  assert.equal((await post(preview, { "X-BC-Expected-Team": "another-team" })).status, 409);
  assert.equal((await post(preview, { "X-BC-Diagram-Checksum": "0".repeat(64) })).status, 409);
  assert.equal((await post(preview, { "X-BC-Expected-Workspace-Season": "%22other-season%22" })).status, 409);
  const wider = Buffer.from(preview);
  wider.writeUInt16LE(193, 26);
  assert.equal((await post(wider)).status, 415, "preview decoding is bounded by dimensions as well as encoded bytes");
  assert.equal((await post(new Uint8Array(32 * 1024 + 1))).status, 413);
  assert.equal(env.CLIPS.calls.put.length, 1, "a rejected preview never reaches R2");

  fixture.useSeason("fall");
  assert.equal((await post(preview)).status, 409, "a preseason response cannot seed a derivative after rollover");
  const fall = { "X-BC-Expected-Workspace-Season": encodeURIComponent(JSON.stringify("fall")) };
  assert.equal((await post(preview, fall)).status, 204);
  const target = await diagramPreviewKey(TEAM_ID, MEDIA_ID, manifest);
  assert.match(target, /^diagram-previews\/thumb192-v1\//, "previews are separate from original and recovery inventory prefixes");
  assert.equal(env.CLIPS.calls.put.at(-1).key, target);
  assert.equal(env.CLIPS.calls.put.at(-1).options.onlyIf.get("If-None-Match"), "*");
  assert.equal((await post(preview, fall)).status, 204, "the same preview can retry without replacing the object");
  const small = await get(previewFile);
  assert.equal(small.headers.get("Content-Type"), "image/webp");
  assert.equal(small.headers.get("X-BC-Media-Version"), VERSION);
  assert.equal(small.headers.get("X-BC-Diagram-Preview"), "webp192");
  assert.equal(small.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(Buffer.from(await small.arrayBuffer()), preview);
  assert.equal((await get(`/images/file?sig=${encodeURIComponent(MEDIA_ID)}&expectedVersion=${VERSION}`)).headers.get("Content-Type"), "image/png");
  assert.equal(fixture.writes, 0, "a derivative never changes a manifest or publication state");

  let playerCanRead = true;
  const originalPrepare = env.DB.prepare;
  env.DB.prepare = (sql) => {
    if (sql.includes("FROM users")) return { bind: () => ({ first: async () => ({
      role: "player", status: "active", team_id: TEAM_ID, session_epoch: "",
    }) }) };
    if (sql.includes("AS allowed")) return { bind: () => ({ first: async () => ({
      player_release_revision: "a".repeat(64), actual_parts: 2, min_parts: 2, max_parts: 2, kinds: 2,
      allowed: Number(playerCanRead),
    }) }) };
    return originalPrepare(sql);
  };
  const playerCookie = await createSessionCookie({ username: "team-player", role: "player", d1: true, d1_user_id: "player" }, env);
  const playerHeaders = { Cookie: playerCookie.split(";", 1)[0] };
  assert.equal((await get(previewFile, playerHeaders)).headers.get("Content-Type"), "image/webp");
  assert.equal((await post(preview, { ...fall, ...playerHeaders })).status, 403);
  playerCanRead = false;
  const readCount = env.CLIPS.calls.get.length;
  assert.equal((await get(previewFile, playerHeaders)).status, 404, "a previously approved derivative cannot bypass a withdrawn release");
  assert.equal(env.CLIPS.calls.get.length, readCount, "do not look up R2 before checking the current player release");
  playerCanRead = true;
  manifest.version = "replacement";
  manifest.r2_key = imageVersionedR2Key(TEAM_ID, MEDIA_ID, manifest.version);
  await env.CLIPS.put(manifest.r2_key, original);
  assert.equal((await get(previewFile, playerHeaders)).status, 404, "retained previews are hidden once the canonical version changes");
  assert.equal((await get(previewFile.replace(VERSION, manifest.version), playerHeaders)).headers.get("Content-Type"), "image/png");
}

{
  const original = new Uint8Array(49152);
  original.set(ORIGINAL_BYTES);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAD0lEQVR4nGNgAAIeYYn/AAGhATfnOJLSAAAAAElFTkSuQmCC", "base64");
  const { env, manifest, request } = await makeFixture(original);
  const path = `/images/file?sig=${encodeURIComponent(MEDIA_ID)}&expectedVersion=${VERSION}&preview=1`;
  const save = (body, type = "image/png") => saveDiagramPreview({ env, request: request(path, {
    method: "POST", body, headers: {
      "Content-Type": type, "X-BC-Expected-Team": TEAM_ID, "X-BC-Expected-Actor": "admin",
      "X-BC-Expected-Workspace-Season": "null", "X-BC-Diagram-Checksum": manifest.checksum,
    },
  }) });
  const wider = Buffer.from(png);
  wider.writeUInt32BE(193, 16);
  const animationControl = Buffer.from("000000086163544c0000000200000001848aa3e6", "hex");
  assert.equal((await save(wider)).status, 415, "PNG previews are dimension-bounded");
  assert.equal((await save(png, "image/webp")).status, 415, "declared preview MIME must match the bytes");
  assert.equal((await save(Buffer.concat([png.subarray(0, 33), animationControl, png.subarray(33)]))).status, 415, "animated PNG cannot be a preview");
  assert.equal(env.CLIPS.calls.put.length, 0);
  assert.equal((await save(png)).status, 204);
  const response = await getDiagramFile({ env, request: request(path) });
  assert.equal(response.headers.get("Content-Type"), "image/png");
  assert.equal(response.headers.get("X-BC-Diagram-Preview"), "png192");
  assert.equal(response.headers.get("X-BC-Media-Version"), VERSION);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png, "a static PNG preview preserves the image's original transparency");
}

{
  const fixture = await makeFixture();
  const response = await putDiagramFile({
    env: fixture.env,
    request: await putRequest(fixture, ORIGINAL_BYTES, { expectedTeam: "team-b" }),
  });
  assert.equal(response.status, 409);
  assert.equal(fixture.env.CLIPS.calls.put.length, 0);
  assert.equal(fixture.writes, 0);
}

const fixture = await makeFixture();

const manifestBefore = await getDiagramManifest({
  request: fixture.request(`/images/manifest?sig=${encodeURIComponent(MEDIA_ID)}`),
  env: fixture.env,
});
assert.equal(manifestBefore.status, 200, "a dangling manifest remains a readable team-scoped record");
assert.deepEqual(
  await manifestBefore.json(),
  {
    ok: true,
    sig: MEDIA_ID,
    published: true,
    available: false,
    version: VERSION,
    size: ORIGINAL_BYTES.byteLength,
    contentType: "image/png",
    checksum: fixture.manifest.checksum,
    uploadedAt: fixture.manifest.uploaded_at,
    uploadedBy: fixture.manifest.uploaded_by,
    legacy: false,
    idempotent: false,
    recovered: false,
  },
  "the single manifest endpoint never labels a missing R2 object usable",
);

const batchBefore = await batchManifest({
  request: fixture.request("/images/batch-manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sigs: [MEDIA_ID] }),
  }),
  env: fixture.env,
});
const batchPayload = await batchBefore.json();
assert.equal(batchPayload.manifests[MEDIA_ID].published, true, "the batch endpoint retains the published pointer state");
assert.equal(batchPayload.manifests[MEDIA_ID].available, false, "the batch endpoint also exposes the missing binary truthfully");
assert.equal(fixture.reads.length, 1, "batch manifests use a single team-scoped D1 query");
assert.equal(fixture.reads[0].args[0], TEAM_ID, "batch manifests use the authorized team");

const manySigs = [MEDIA_ID, ...Array.from({ length: 99 }, (_, index) => `play:missing-${index}`)];
const readsBeforeMany = fixture.reads.length;
const manyResponse = await batchManifest({
  request: fixture.request("/images/batch-manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sigs: manySigs }),
  }),
  env: fixture.env,
});
const manyPayload = await manyResponse.json();
assert.equal(manyResponse.status, 200);
assert.equal(Object.keys(manyPayload.manifests).length, 100, "every requested ID receives an answer");
assert.equal(manyPayload.manifests[MEDIA_ID].published, true);
assert.equal(manyPayload.manifests["play:missing-0"].published, false);
assert.equal(fixture.reads.length - readsBeforeMany, 2, "100 IDs require two D1 queries, not 100");

const concurrentFixture = await makeFixture();
let activeHeads = 0;
let maxActiveHeads = 0;
concurrentFixture.env.DB.prepare = () => ({
  bind: (...args) => ({
    async all() {
      return {
        results: args.slice(1).map((id) => ({
          media_id: id,
          ...concurrentFixture.manifest,
          r2_key: imageVersionedR2Key(TEAM_ID, id, VERSION),
        })),
      };
    },
  }),
});
concurrentFixture.env.CLIPS.head = async () => {
  activeHeads += 1;
  maxActiveHeads = Math.max(maxActiveHeads, activeHeads);
  await new Promise(setImmediate);
  activeHeads -= 1;
  return {};
};
const concurrentResponse = await batchManifest({
  request: concurrentFixture.request("/images/batch-manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sigs: manySigs }),
  }),
  env: concurrentFixture.env,
});
assert.equal(concurrentResponse.status, 200);
assert.equal(maxActiveHeads, 4, "R2 availability checks never exceed four simultaneous heads");

const playerFixture = await makeFixture();
const releaseRevision = "a".repeat(64);
const originalPrepare = playerFixture.env.DB.prepare;
playerFixture.env.DB.batch = async () => [];
playerFixture.env.DB.prepare = (sql) => {
  if (sql.includes("FROM users")) {
    return { bind: () => ({ first: async () => ({
      role: "player", status: "active", team_id: TEAM_ID, session_epoch: "",
    }) }) };
  }
  if (sql.includes("team_player_release_current")) {
    return { bind: () => ({ all: async () => ({ results: [
      { player_release_revision: releaseRevision, part: 0, part_count: 2, kind: "diagramMediaIds", ids_json: JSON.stringify([MEDIA_ID]) },
      { player_release_revision: releaseRevision, part: 1, part_count: 2, kind: "clipSigs", ids_json: "[]" },
    ] }) }) };
  }
  return originalPrepare(sql);
};
playerFixture.env.CLIPS.get = async () => { throw new Error("The diagram index should not load a release body"); };
const playerCookie = await createSessionCookie({
  username: "test-player", role: "player", label: "Test Player", d1: true, d1_user_id: "player-1",
}, playerFixture.env);
const playerResponse = await batchManifest({
  request: new Request("https://bcoffense.test/images/batch-manifest", {
    method: "POST",
    headers: { Cookie: playerCookie.split(";", 1)[0], "Content-Type": "application/json" },
    body: JSON.stringify({ sigs: [MEDIA_ID, "play:not-released"] }),
  }),
  env: playerFixture.env,
});
const playerPayload = await playerResponse.json();
assert.equal(playerResponse.status, 200);
assert.equal(playerPayload.count, 1, "only player-released diagrams are included");
assert.deepEqual(Object.keys(playerPayload.manifests), [MEDIA_ID]);
assert.equal(playerFixture.reads[0].args.includes("play:not-released"), false, "unreleased IDs never reach the manifest query");

const noDatabase = await batchManifest({
  request: fixture.request("/images/batch-manifest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sigs: [MEDIA_ID] }),
  }),
  env: { ...fixture.env, DB: undefined },
});
assert.equal(noDatabase.status, 503, "a missing database does not produce an unpublished result");

fixture.failBatchReads();
const previousConsoleError = console.error;
console.error = () => {};
let failedBatch;
try {
  failedBatch = await batchManifest({
    request: fixture.request("/images/batch-manifest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sigs: [MEDIA_ID] }),
    }),
    env: fixture.env,
  });
} finally {
  console.error = previousConsoleError;
}
assert.equal(failedBatch.status, 503, "database failures do not masquerade as unpublished diagrams");

const fileBefore = await getDiagramFile({
  request: fixture.request(`/images/file?sig=${encodeURIComponent(MEDIA_ID)}`),
  env: fixture.env,
});
assert.equal(fileBefore.status, 404, "the binary endpoint refuses a dangling pointer instead of serving an empty success");
assert.match((await fileBefore.json()).error, /restore it from Recovery Upload/i, "the missing binary response is actionable");

const restored = await putDiagramFile({
  request: await putRequest(fixture, ORIGINAL_BYTES, { recoveryOnly: true }),
  env: fixture.env,
});
const restoredPayload = await restored.json();
assert.equal(restored.status, 200, "the exact checked-in immutable bytes can repair a missing R2 object");
assert.equal(restoredPayload.idempotent, true, "repair retains the original immutable manifest identity");
assert.equal(restoredPayload.recovered, true, "repair receipt distinguishes restored bytes from a normal replacement");
assert.equal(restoredPayload.available, true, "repair receipt is usable only after R2 HEAD verification");
assert.equal(fixture.env.CLIPS.calls.put.length, 1, "repair writes exactly one object");
assert.equal(fixture.env.CLIPS.calls.put[0].key, fixture.manifest.r2_key, "repair writes only the exact manifest-owned immutable key");
assert.equal(fixture.writes, 0, "repair does not advance or rewrite the D1 manifest pointer");

const fileAfter = await getDiagramFile({
  request: fixture.request(`/images/file?sig=${encodeURIComponent(MEDIA_ID)}`),
  env: fixture.env,
});
assert.equal(fileAfter.status, 200, "the restored binary is available through the same authenticated file route");
assert.deepEqual(
  [...new Uint8Array(await fileAfter.arrayBuffer())],
  [...ORIGINAL_BYTES],
  "the file route serves the exact repaired bytes",
);
const previewQuery = new URLSearchParams({ sig: MEDIA_ID, expectedVersion: VERSION });
const releasedPreview = await getDiagramFile({
  request: fixture.request(`/images/file?${previewQuery}`), env: fixture.env,
});
assert.equal(releasedPreview.status, 200, "a released preview may display the exact diagram version");
await releasedPreview.arrayBuffer();
previewQuery.set("expectedVersion", "older-release-version");
const readsBeforeChangedPreview = fixture.env.CLIPS.calls.get.length;
const changedPreview = await getDiagramFile({
  request: fixture.request(`/images/file?${previewQuery}`), env: fixture.env,
});
assert.equal(changedPreview.status, 404, "a released preview does not load a newer diagram pointer");
assert.equal(fixture.env.CLIPS.calls.get.length, readsBeforeChangedPreview, "the changed diagram is never read for the preview");

fixture.env.CLIPS.remove(fixture.manifest.r2_key);
const putsBeforeMismatch = fixture.env.CLIPS.calls.put.length;
const mismatchedRecovery = await putDiagramFile({
  request: await putRequest(fixture, DIFFERENT_BYTES, { recoveryOnly: true }),
  env: fixture.env,
});
const mismatchPayload = await mismatchedRecovery.json();
assert.equal(mismatchedRecovery.status, 409, "a nonmatching local blob cannot enter the repair path");
assert.match(mismatchPayload.error, /restores exact matches only/i, "a mismatched recovery explains the explicit replacement boundary");
assert.equal(fixture.env.CLIPS.calls.put.length, putsBeforeMismatch, "a mismatched recovery cannot overwrite the missing immutable key");
assert.equal(fixture.writes, 0, "a mismatched recovery cannot advance the D1 pointer");

const [filters, images, gamePlanRender, playbookRender, presentation] = await Promise.all([
  source("js/playbook-filters.js"),
  source("js/play-images.js"),
  source("js/gameplan-render.js"),
  source("js/playbook-render.js"),
  source("js/play-presentation.js"),
]);
let calls = 0;
let manifestStatus = "error";
let retryWasFresh = false;
let filterUpdates = 0;
const runtime = vm.createContext({
  console,
  debounce: (fn) => fn,
  getPlayMediaId: (play) => play.mediaId,
  window: {
    playImages: {
      getCachedRemoteManifestForPlay: () => ({ status: manifestStatus }),
      async checkRemoteForPlays(_plays, options) {
        calls += 1;
        if (options.fresh) {
          retryWasFresh = true;
          manifestStatus = "published";
        }
      },
    },
  },
});
vm.runInContext(filters, runtime);
runtime.filterPlays = () => { filterUpdates += 1; };
const testPlays = [{ mediaId: "play:test" }];
assert.equal(runtime._warmPlaybookMediaFilterManifests(testPlays), true);
await new Promise(setImmediate);
assert.equal(filterUpdates, 1, "a failed check updates the UI");
assert.equal(runtime._warmPlaybookMediaFilterManifests(testPlays), false, "renders do not retry failed checks indefinitely");
assert.equal(calls, 1);
runtime.retryPlaybookMediaFilter();
assert.equal(runtime._warmPlaybookMediaFilterManifests(testPlays), true);
await new Promise(setImmediate);
assert.equal(calls, 2);
assert.equal(retryWasFresh, true, "an explicit retry bypasses cached transient failures");
assert.equal(runtime._warmPlaybookMediaFilterManifests(testPlays), false, "a successful check is not repeated");
assert.match(playbookRender, /Diagram check unavailable[\s\S]*?retryPlaybookMediaFilter/, "players see a failure and an explicit retry");
assert.match(filters, /Diagram check unavailable <button[^>]+retryPlaybookMediaFilter/, "coach diagram filters provide an explicit retry");

let batchAttempts = 0;
const sentBatches = [];
const imageRuntime = vm.createContext({
  console, setTimeout, clearTimeout, AbortController,
  location: { protocol: "https:" },
  getPlayMediaId: (play) => play.mediaId,
  document: {
    addEventListener() {},
    getElementById() { return null; },
  },
  window: {
    addEventListener() {},
    getCurrentAuthUser: () => ({ role: "player" }),
  },
  fetch: async (url, options) => {
    if (url.startsWith("/images/manifest?")) {
      return new Response(JSON.stringify({ ok: true, published: true, available: true }), { status: 200 });
    }
    const sigs = JSON.parse(options.body).sigs;
    sentBatches.push(sigs);
    batchAttempts += 1;
    if (batchAttempts === 1) return new Response("", { status: 503 });
    return new Response(JSON.stringify({
      manifests: Object.fromEntries(sigs.map((sig) => [sig, { ok: true, published: true, available: true }])),
    }), { status: 200 });
  },
});
vm.runInContext(images, imageRuntime);
const knownPlay = { mediaId: "play:known" };
const failedPlays = [{ mediaId: "play:failed-a" }, { mediaId: "play:failed-b" }];
await imageRuntime.window.playImages.checkRemoteForPlays([knownPlay]);
await imageRuntime.window.playImages.checkRemoteForPlays(failedPlays);
assert.equal(batchAttempts, 1);
await imageRuntime.window.playImages.checkRemoteForPlays([knownPlay, ...failedPlays], { fresh: true });
assert.equal(batchAttempts, 2, "fresh retry sends a new request before the transient cache expires");
assert.deepEqual(sentBatches[1].sort(), failedPlays.map((play) => play.mediaId).sort(), "fresh retry retains definitive cached manifests");
assert.equal(imageRuntime.window.playImages.getCachedRemoteManifestForPlay(failedPlays[0]).status, "published");

{
  const records = new Map();
  const jobs = [];
  const uploads = [];
  const retryResults = [];
  const origin = { teamId: "team-a", seasonId: "season-a" };
  const runtime = vm.createContext({
    console, setTimeout, clearTimeout, AbortController, crypto, Blob,
    location: { protocol: "https:" },
    getPlayMediaId: (play) => play.mediaId,
    STORAGE_KEYS: { DIAGRAM_UPLOAD_QUEUE: "diagramUploadQueue" },
    storageManager: {
      get: (key, fallback) => records.get(key) || fallback,
      set: (key, value) => records.set(key, value),
    },
    document: { addEventListener() {}, getElementById() { return null; } },
    window: {
      addEventListener() {},
      getCurrentAuthUser: () => ({ role: "coach" }),
      mediaUploadOutbox: {
        captureOriginEvidence: () => origin,
        sameOriginEvidence: (a, b) => a?.teamId === b?.teamId && a?.seasonId === b?.seasonId,
        beginWorkspaceMediaWrite: async () => ({ teamId: "team-a", headers: {} }),
        checkWorkspaceMediaWriteAfterRequest: async () => {},
        enqueue: async (job) => { const saved = { ...job, id: "upload", state: "queued" }; jobs.push(saved); return saved; },
        pending: async () => jobs,
        checkLocalRetryOrigin: async () => ({ ok: true }),
        isBlobReadable: async () => true,
        markRetry: async (id, message, opts) => { retryResults.push(opts); },
        refreshHealth: async () => {},
      },
    },
    fetch: async (url, options) => {
      if (options?.method !== "PUT") return new Response(JSON.stringify({
        ok: true, published: true, available: true, version: "another-coachs-image",
      }));
      uploads.push(options.headers["X-BC-Expected-Version"]);
      return new Response(JSON.stringify({ error: "Diagram already exists" }), { status: 409 });
    },
  });
  vm.runInContext(images.replace("window.playImages = {", `
    window.testImageWrites = { put: _putRemoteImageCurrent, queue: _queueDiagramUpload, flush: _flushQueuedDiagramUploads };
    window.playImages = {`), runtime);
  await runtime.window.playImages.checkRemoteForPlay({ mediaId: "create-only" }, { fresh: true });
  const blob = new Blob([ORIGINAL_BYTES], { type: "image/png" });
  const result = await runtime.window.testImageWrites.put("create-only", blob, { createOnly: true, originEvidence: origin });
  assert.equal(result.status, 409);
  assert.equal(uploads[0], "", "create-only upload never adopts a cached replacement version");
  await runtime.window.testImageWrites.put("create-only", blob, { originEvidence: origin });
  assert.equal(uploads[1], "another-coachs-image", "ordinary edits retain their observed-version condition");
  await runtime.window.testImageWrites.queue("create-only", "create-only", "Offline", {
    blob, originEvidence: origin, createOnly: true,
  });
  await runtime.window.testImageWrites.flush(() => {});
  assert.equal(uploads[2], "", "durable retry preserves the create-only condition");
  assert.equal(retryResults[0].terminal, true, "a conflicting image stops retries for coach review");
  jobs.length = 0;
  await runtime.window.testImageWrites.queue("create-only", "create-only", "Offline", {
    blob, originEvidence: origin, expectedVersion: "coach-reviewed-image",
  });
  await runtime.window.testImageWrites.flush(() => {});
  assert.equal(uploads[3], "coach-reviewed-image", "replacement retries stay pinned to the approved version");
}

for (const outputType of ["image/webp", "image/png"]) {
  const bytes = new Uint8Array(16384);
  bytes.set(ORIGINAL_BYTES);
  const blob = new Blob([bytes], { type: "image/png" });
  const checksum = await sha256Hex(bytes);
  const thumbnail = new Blob([new Uint8Array(256)], { type: outputType });
  const requests = [];
  let finishDecode;
  const decoded = new Promise((resolve) => { finishDecode = resolve; });
  const originEvidence = { teamId: TEAM_ID, seasonId: "fall" };
  const runtime = vm.createContext({
    console, setTimeout, clearTimeout, AbortController, URLSearchParams, crypto, Blob,
    location: { protocol: "https:" },
    document: {
      addEventListener() {},
      getElementById() { return null; },
      createElement(tag) {
        assert.equal(tag, "canvas");
        return {
          getContext: () => ({ drawImage() {} }),
          toBlob(done, type) {
            assert.equal(type, "image/webp");
            assert.deepEqual([this.width, this.height], [192, 96]);
            done(thumbnail);
          },
        };
      },
    },
    createImageBitmap: async (sourceBlob) => {
      assert.equal(sourceBlob, blob, "downsize the exact uploaded Blob, never a newer local file");
      return decoded;
    },
    window: {
      addEventListener() {},
      getCurrentAuthUser: () => ({ role: "coach", d1UserId: "coach", teamId: TEAM_ID }),
      mediaUploadOutbox: {
        captureOriginEvidence: () => originEvidence,
        sameOriginEvidence: () => true,
        beginWorkspaceMediaWrite: async () => ({ teamId: TEAM_ID, check: async () => {}, headers: {
          "X-BC-Expected-Workspace-Season": encodeURIComponent(JSON.stringify("fall")),
        } }),
        checkWorkspaceMediaWriteAfterRequest: async () => {},
      },
    },
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (options.method === "PUT") return Response.json({ ok: true, published: true, sig: MEDIA_ID, version: VERSION, checksum, size: blob.size });
      return new Response(null, { status: 503 });
    },
  });
  vm.runInContext(images.replace("window.playImages = {", "window.testPutDiagram = _putRemoteImage; window.playImages = {"), runtime);
  const result = await runtime.window.testPutDiagram(MEDIA_ID, blob, { originEvidence });
  assert.equal(result.ok, true);
  assert.equal(requests.length, 1, "a slow thumbnail encode cannot delay the canonical upload receipt");
  assert.equal(requests[0].options.body, blob);
  finishDecode({ width: 768, height: 384 });
  await new Promise(setImmediate);
  assert.equal(requests.length, 2);
  const derivative = requests[1];
  assert.equal(derivative.options.method, "POST");
  assert.equal(derivative.options.body, thumbnail);
  assert.equal(derivative.options.headers["Content-Type"], outputType, "upload the encoder's actual preview format");
  assert.equal(derivative.options.headers["X-BC-Diagram-Checksum"], checksum);
  assert.equal(derivative.options.headers["X-BC-Expected-Actor"], "coach");
  assert.equal(derivative.options.headers["X-BC-Expected-Workspace-Season"], encodeURIComponent(JSON.stringify("fall")));
  assert.equal(new URL(derivative.url, "https://bcoffense.test").searchParams.get("expectedVersion"), VERSION);
}

assert.match(
  filters,
  /remote\?\.published && remote\?\.available !== false/,
  "study filters do not treat a dangling published pointer as a diagram",
);
assert.match(
  filters,
  /\["published", "unpublished", "unavailable"\]/,
  "an unavailable manifest is definitive for filter warm-up rather than retried as unknown",
);
assert.match(
  images,
  /function hasPublishedDiagramForPlay\(play\)[\s\S]*?remote\?\.available === false[\s\S]*?return false;/,
  "readiness scoring does not count unavailable remote media as published",
);
assert.match(
  images,
  /async function prefetchForPlays\(playList\)[\s\S]*?remote\?\.available === false[\s\S]*?result\.failed \+= 1[\s\S]*?return;/,
  "packet prefetch does not fetch or count an unavailable remote diagram as ready",
);
assert.match(
  gamePlanRender,
  /function _gpMediaStatusForPlay\(play\)[\s\S]*?remoteDiagram\?\.available !== false/,
  "Game Plan completion requires an available canonical diagram",
);
assert.match(
  playbookRender,
  /\["unpublished", "unavailable"\]\.includes\(remoteImage\?\.status\)[\s\S]*?_playbookKnownCloudDiagramMediaIds\.delete/,
  "Playbook cloud markers clear when the pointer is unavailable",
);
assert.match(
  playbookRender,
  /function _playerPlaybookDiagramStatusCopy\(status\)[\s\S]*?status === "unavailable"[\s\S]*?Diagram unavailable/,
  "the player card gives a dangling cloud file a distinct, non-recovery label",
);
assert.match(
  playbookRender,
  /`unpublished` is the authoritative no-player-diagram result[\s\S]*?No diagram yet/,
  "an unpublished player diagram remains a calm empty state rather than a restore warning",
);
assert.match(
  presentation,
  /isPlayerStudyView[\s\S]*?Diagram unavailable[\s\S]*?cloud file needs to be restored by a coach/,
  "player presentation hides recovery jargon while staff retain the actionable recovery diagnostic",
);

{
  const release = {
    ok: true, teamId: "team-1", seasonId: "season-1", revision: "release-1",
    scripts: [], mediaIds: [], quizSourceSettings: {}, signals: [],
  };
  imageRuntime.window.workspaceScope = { origin: { teamId: "team-1", seasonId: "season-1" } };
  imageRuntime.getPlayerPublishedScripts = () => [{ id: "local-only", plays: [{ mediaId: "play:old" }] }];
  imageRuntime.fetch = async () => Response.json(release);
  imageRuntime.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          transaction() {
            return { objectStore() { return { getAllKeys() {
              const keys = {};
              queueMicrotask(() => { keys.result = []; keys.onsuccess(); });
              return keys;
            } }; } };
          },
        };
        request.onsuccess();
      });
      return request;
    },
  };
  const snapshot = await imageRuntime.window.playImages.readPlayerReleaseForReadiness("release-1");
  const report = await imageRuntime.window.playImages.buildPlayerMediaPublishReport({ publishedScripts: snapshot.scripts });
  assert.equal(report.rows.length, 0, "a local visible script excluded from the release is not reported as a player gap");
  imageRuntime.fetch = async (url) => {
    if (url === "/clips/sigs?readiness=1") return Response.json({ ok: true, teamId: "team-1", sigs: ["play:known"] });
    return Response.json(release);
  };
  const partial = await imageRuntime.window.playImages.buildPlayerMediaPublishReport({
    publishedScripts: [{ id: "released", plays: [{ mediaId: "play:known" }] }], teamId: "team-1",
  });
  assert.equal(partial.rows.length, 1, "only projected release rows are checked");
  assert.equal(partial.counts.ready, 1);
  assert.equal(partial.counts.clipReady, 1);
  imageRuntime.fetch = async (url) => url === "/clips/sigs?readiness=1"
    ? Response.json({ ok: true, teamId: "team-1", sigs: ["play:known"] })
    : Response.json({ ...release, revision: "new-release" });
  await assert.rejects(() => imageRuntime.window.playImages.buildPlayerMediaPublishReport({
    publishedScripts: [{ id: "released", plays: [{ mediaId: "play:known" }] }],
    teamId: "team-1", revision: "release-1",
  }), /release changed/i);
  imageRuntime.fetch = async () => new Response(JSON.stringify({ ok: false, error: "clip check unavailable" }), { status: 503 });
  await assert.rejects(() => imageRuntime.window.playImages.buildPlayerMediaPublishReport({
    publishedScripts: [{ id: "released", plays: [{ mediaId: "play:known" }] }], teamId: "team-1",
  }), /clip check unavailable/i);
  imageRuntime.fetch = async () => Response.json(release);
  await assert.rejects(() => imageRuntime.window.playImages.readPlayerReleaseForReadiness("other"), /release changed/i);
  release.seasonId = "other-season";
  await assert.rejects(() => imageRuntime.window.playImages.readPlayerReleaseForReadiness(), /different team or season/i);
  release.seasonId = "season-1";
  imageRuntime.window.getCurrentAuthUser = () => ({ teamId: "other-team" });
  await assert.rejects(() => imageRuntime.window.playImages.readPlayerReleaseForReadiness(), /different team/i);
  delete imageRuntime.window.getCurrentAuthUser;
  imageRuntime.fetch = async () => new Response(JSON.stringify({ ok: false, error: "release unavailable" }), { status: 503 });
  await assert.rejects(() => imageRuntime.window.playImages.readPlayerReleaseForReadiness(), /release unavailable/i);
}

console.log("diagram cloud availability contract: dangling pointers, exact repair, and mismatch containment passed");
