// Tutorial video (Cloudflare Stream) contract:
// - only staff can mint direct-upload URLs or delete tutorials
// - the webhook requires a valid Webhook-Signature HMAC and ignores unknown UIDs
// - players see only ready videos for plays allowed by the current release
// - playback tokens are locally signed RS256 JWTs bound to one video UID
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequestPost as uploadUrlPost } from "../functions/videos/upload-url.js";
import { onRequestPost as webhookPost } from "../functions/videos/webhook.js";
import { onRequestGet as manifestGet, onRequestDelete as manifestDelete } from "../functions/videos/manifest.js";
import { onRequestGet as tokenGet } from "../functions/videos/token.js";
import { onRequestGet as inventoryGet } from "../functions/videos/inventory.js";

const TEAM_ID = "team-a";
const MEDIA_ID = "play:released-play";
const UNRELEASED_MEDIA_ID = "play:unreleased-play";
const WEBHOOK_SECRET = "tutorial-webhook-test-secret";

// --- In-memory team_tutorial_videos ---
const rows = [];
const db = {
  async batch() { return []; },
  prepare(sql) {
    return {
      bind(...args) {
        return {
          async run() {
            if (sql.includes("INSERT INTO team_tutorial_videos")) {
              rows.push({
                team_id: args[0], media_id: args[1], stream_uid: args[2], label: args[3],
                orientation: "", duration_seconds: 0, width: 0, height: 0,
                status: "uploading", error_detail: "", created_by: args[4],
                created_at: args[5], updated_at: args[6], ready_at: null,
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("SET status = 'ready'")) {
              const row = rows.find((r) => r.team_id === args[6] && r.stream_uid === args[7]);
              if (row) Object.assign(row, {
                status: "ready", duration_seconds: args[0], width: args[1], height: args[2],
                orientation: args[3], error_detail: "", ready_at: args[4], updated_at: args[5],
              });
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = 'error'")) {
              const row = rows.find((r) => r.team_id === args[2] && r.stream_uid === args[3]);
              if (row) Object.assign(row, { status: "error", error_detail: args[0], updated_at: args[1] });
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("SET status = 'processing'")) {
              const row = rows.find((r) => r.team_id === args[1] && r.stream_uid === args[2] && r.status !== "ready");
              if (row) Object.assign(row, { status: "processing", updated_at: args[0] });
              return { success: true, meta: { changes: row ? 1 : 0 } };
            }
            if (sql.includes("DELETE FROM team_tutorial_videos")) {
              const index = rows.findIndex((r) => r.team_id === args[0] && r.stream_uid === args[1]);
              if (index >= 0) rows.splice(index, 1);
              return { success: true, meta: { changes: index >= 0 ? 1 : 0 } };
            }
            throw new Error(`Unexpected run: ${sql}`);
          },
          async first() {
            if (sql.includes("SELECT team_id, stream_uid FROM team_tutorial_videos")) {
              return rows.find((r) => r.stream_uid === args[0]) || null;
            }
            if (sql.includes("WHERE team_id = ? AND stream_uid = ?")) {
              return rows.find((r) => r.team_id === args[0] && r.stream_uid === args[1]) || null;
            }
            if (sql.includes("team_player_release_current")) {
              return { player_release_revision: releaseRevision, actual_parts: 0 };
            }
            if (sql.includes("FROM team_player_release_revisions")) {
              return { team_id: TEAM_ID, revision: releaseRevision, r2_key: releaseKey, checksum: releaseChecksum };
            }
            throw new Error(`Unexpected first: ${sql}`);
          },
          async all() {
            if (sql.includes("FROM team_player_release_current")) {
              return { results: [{ player_release_revision: releaseRevision, part: null }] };
            }
            if (sql.includes("SELECT stream_uid, media_id, label, status, updated_at")) {
              return { success: true, results: rows.filter((r) => r.team_id === args[0]).slice(0, args[1]) };
            }
            if (sql.includes("SELECT DISTINCT media_id")) {
              return { results: rows.filter((r) => r.team_id === args[0] && r.status === "ready").map((r) => ({ media_id: r.media_id })) };
            }
            if (sql.includes("AND status = 'ready'")) {
              return { results: rows.filter((r) => r.team_id === args[0] && r.media_id === args[1] && r.status === "ready") };
            }
            if (sql.includes("WHERE team_id = ? AND media_id = ?")) {
              return { results: rows.filter((r) => r.team_id === args[0] && r.media_id === args[1]) };
            }
            throw new Error(`Unexpected all: ${sql}`);
          },
        };
      },
    };
  },
};

// --- Player release fixture (same shape as the canonical D1/R2 release) ---
const releaseKey = "player-release-tutorials-test";
const releaseRevision = "b".repeat(64);
const releaseText = JSON.stringify({
  schema: "bcoffense.player-release/v1",
  release: { teamId: TEAM_ID, revision: releaseRevision },
  media: { diagramMediaIds: [MEDIA_ID], diagrams: [], clipSigs: [] },
});
const releaseChecksum = await (async () => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(releaseText));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
})();

// --- Stream signing key for playback tokens ---
const keyPair = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const signingJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);

const env = {
  AUTH_SESSION_SECRET: "tutorial-videos-test-secret",
  AUTH_PRIMARY_TEAM_ID: TEAM_ID,
  DB: db,
  CLIPS: { get: async (key) => (key === releaseKey ? { text: async () => releaseText } : null) },
  STREAM_ACCOUNT_ID: "acct-1",
  STREAM_API_TOKEN: "stream-token",
  STREAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STREAM_SIGNING_KEY_ID: "key-1",
  STREAM_SIGNING_KEY_JWK: Buffer.from(JSON.stringify(signingJwk)).toString("base64"),
  STREAM_CUSTOMER_CODE: "testcode",
};

const coachCookie = (await createSessionCookie({ username: "coach", role: "coach" }, env)).split(";")[0];
const playerCookie = (await createSessionCookie({ username: "player", role: "player" }, env)).split(";")[0];

// --- Stream API fetch mock ---
const streamCalls = [];
let inventoryAssets = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (!target.startsWith("https://api.cloudflare.com/")) return realFetch(url, init);
  streamCalls.push({ url: target, init });
  if (target.endsWith("/stream/direct_upload")) {
    const body = JSON.parse(init.body);
    return Response.json({ success: true, result: { uid: `uid-${body.meta.mediaId}`, uploadURL: "https://upload.example/one-time" } });
  }
  if (target.includes("/stream?")) {
    return Response.json({ success: true, result: inventoryAssets });
  }
  if ((init.method || "GET") === "DELETE") {
    return Response.json({ success: true, result: null });
  }
  return Response.json({ success: false, errors: [{ message: "unexpected call" }] }, { status: 500 });
};

function jsonRequest(path, { method = "GET", cookie, body, headers = {} } = {}) {
  return new Request(`https://bcoffense.test${path}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function webhookRequest(payload, { secret = WEBHOOK_SECRET, time = Math.floor(Date.now() / 1000) } = {}) {
  const body = JSON.stringify(payload);
  const sig = createHmac("sha256", secret).update(`${time}.${body}`).digest("hex");
  return new Request("https://bcoffense.test/videos/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Webhook-Signature": `time=${time},sig1=${sig}` },
    body,
  });
}

// 1. A player cannot mint an upload URL.
{
  const response = await uploadUrlPost({
    request: jsonRequest("/videos/upload-url", { method: "POST", cookie: playerCookie, body: { mediaId: MEDIA_ID } }),
    env,
  });
  assert.equal(response.status, 403, "players cannot mint upload URLs");
  assert.equal(streamCalls.length, 0, "no Stream call happens for a rejected role");
}

// 2. A coach mints an upload URL; a pending pointer row is created.
let uploadedUid = "";
{
  const response = await uploadUrlPost({
    request: jsonRequest("/videos/upload-url", {
      method: "POST", cookie: coachCookie, body: { mediaId: MEDIA_ID, label: "Install walkthrough" },
    }),
    env,
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(typeof payload.uploadURL, "string");
  uploadedUid = payload.uid;
  const apiBody = JSON.parse(streamCalls[0].init.body);
  assert.equal(apiBody.requireSignedURLs, true, "every tutorial requires signed playback URLs");
  assert.equal(apiBody.meta.teamId, TEAM_ID);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "uploading");
}

// 3. Staff manifest shows the pending row; the player sees no videos yet and
//    cannot mint a playback token for an unready video.
{
  const staffResponse = await manifestGet({
    request: jsonRequest(`/videos/manifest?mediaId=${encodeURIComponent(MEDIA_ID)}`, { cookie: coachCookie }),
    env,
  });
  const staffPayload = await staffResponse.json();
  assert.equal(staffPayload.videos.length, 1);
  assert.equal(staffPayload.videos[0].status, "uploading");

  const playerResponse = await manifestGet({
    request: jsonRequest(`/videos/manifest?mediaId=${encodeURIComponent(MEDIA_ID)}`, { cookie: playerCookie }),
    env,
  });
  assert.equal(playerResponse.status, 200, "a released play's manifest is readable");
  const playerPayload = await playerResponse.json();
  assert.equal(playerPayload.videos.length, 0, "unready videos are hidden from players");

  const tokenResponse = await tokenGet({
    request: jsonRequest(`/videos/token?uid=${encodeURIComponent(uploadedUid)}`, { cookie: playerCookie }),
    env,
  });
  assert.equal(tokenResponse.status, 404, "players cannot play an unready video");
}

// 4. A bad webhook signature is rejected; a stale timestamp is rejected.
{
  const bad = await webhookPost({ request: webhookRequest({ uid: uploadedUid }, { secret: "wrong" }), env });
  assert.equal(bad.status, 403);
  const stale = await webhookPost({
    request: webhookRequest({ uid: uploadedUid }, { time: Math.floor(Date.now() / 1000) - 3600 }),
    env,
  });
  assert.equal(stale.status, 403, "a replayed webhook capture is rejected");
  assert.equal(rows[0].status, "uploading", "rejected webhooks change nothing");
}

// 5. A valid ready webhook advances the pointer with portrait orientation.
{
  const response = await webhookPost({
    request: webhookRequest({
      uid: uploadedUid, readyToStream: true, duration: 42.5,
      input: { width: 720, height: 1280 }, status: { state: "ready" },
    }),
    env,
  });
  assert.equal(response.status, 200);
  assert.equal(rows[0].status, "ready");
  assert.equal(rows[0].orientation, "portrait");
  assert.equal(rows[0].duration_seconds, 42.5);
}

// 6. An authentic webhook for an unknown UID is acknowledged and ignored.
{
  const response = await webhookPost({ request: webhookRequest({ uid: "someone-elses-video", status: { state: "ready" } }), env });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ignored, true);
  assert.equal(rows.length, 1, "unknown UIDs never create rows");
}

// 7. The player now sees the ready video and can mint a verifiable token.
{
  const manifestResponse = await manifestGet({
    request: jsonRequest(`/videos/manifest?mediaId=${encodeURIComponent(MEDIA_ID)}`, { cookie: playerCookie }),
    env,
  });
  const manifestPayload = await manifestResponse.json();
  assert.equal(manifestPayload.videos.length, 1);
  assert.equal(manifestPayload.videos[0].orientation, "portrait");
  assert.equal(manifestPayload.videos[0].errorDetail, undefined, "staff-only fields never reach players");

  const tokenResponse = await tokenGet({
    request: jsonRequest(`/videos/token?uid=${encodeURIComponent(uploadedUid)}`, { cookie: playerCookie }),
    env,
  });
  assert.equal(tokenResponse.status, 200);
  const tokenPayload = await tokenResponse.json();
  assert.ok(tokenPayload.playback.hls.startsWith(`https://customer-testcode.cloudflarestream.com/${tokenPayload.token}/`));

  const [headerB64, payloadB64, sigB64] = tokenPayload.token.split(".");
  const decode = (part) => JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  assert.equal(decode(headerB64).kid, "key-1");
  assert.equal(decode(payloadB64).sub, uploadedUid);
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    keyPair.publicKey,
    Buffer.from(sigB64.replace(/-/g, "+").replace(/_/g, "/"), "base64"),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`),
  );
  assert.equal(verified, true, "the playback JWT verifies against the signing key");
}

// 8. A ready video for an unreleased play stays invisible to players.
{
  const uploadResponse = await uploadUrlPost({
    request: jsonRequest("/videos/upload-url", { method: "POST", cookie: coachCookie, body: { mediaId: UNRELEASED_MEDIA_ID } }),
    env,
  });
  const { uid } = await uploadResponse.json();
  await webhookPost({
    request: webhookRequest({ uid, readyToStream: true, duration: 10, input: { width: 1920, height: 1080 }, status: { state: "ready" } }),
    env,
  });

  const playerManifest = await manifestGet({
    request: jsonRequest(`/videos/manifest?mediaId=${encodeURIComponent(UNRELEASED_MEDIA_ID)}`, { cookie: playerCookie }),
    env,
  });
  assert.equal(playerManifest.status, 404, "an unreleased play's manifest is a 404, not a 403");

  const playerToken = await tokenGet({
    request: jsonRequest(`/videos/token?uid=${encodeURIComponent(uid)}`, { cookie: playerCookie }),
    env,
  });
  assert.equal(playerToken.status, 404, "an unreleased play's token is a 404");

  const staffToken = await tokenGet({
    request: jsonRequest(`/videos/token?uid=${encodeURIComponent(uid)}`, { cookie: coachCookie }),
    env,
  });
  assert.equal(staffToken.status, 200, "staff can preview any of their team's videos");

  const staffIndex = await manifestGet({ request: jsonRequest("/videos/manifest", { cookie: coachCookie }), env });
  const staffIndexPayload = await staffIndex.json();
  assert.deepEqual(staffIndexPayload.mediaIds.sort(), [MEDIA_ID, UNRELEASED_MEDIA_ID].sort());

  const playerIndex = await manifestGet({ request: jsonRequest("/videos/manifest", { cookie: playerCookie }), env });
  const playerIndexPayload = await playerIndex.json();
  assert.deepEqual(playerIndexPayload.mediaIds, [MEDIA_ID], "the index is release-filtered for players");
}

// 9. Deleting removes the Stream asset first, then the pointer row.
{
  const before = streamCalls.length;
  const denied = await inventoryGet({ request: jsonRequest("/videos/inventory", { cookie: playerCookie }), env });
  assert.equal(denied.status, 403);
  assert.equal(streamCalls.length, before, "player inventory must not query Stream");
  inventoryAssets = [
    { uid: uploadedUid, creator: TEAM_ID, meta: { teamId: TEAM_ID, mediaId: MEDIA_ID } },
    { uid: "orphan", creator: TEAM_ID, meta: { teamId: TEAM_ID, mediaId: MEDIA_ID } },
    { uid: "unrelated", creator: TEAM_ID, meta: { name: "Other product" } },
  ];
  const originalUpdatedAt = rows[0].updated_at;
  rows[0].status = "processing";
  rows[0].updated_at = new Date(Date.now() - 16 * 60 * 1000).toISOString();
  const response = await inventoryGet({ request: jsonRequest("/videos/inventory", { cookie: coachCookie }), env });
  const inventory = await response.json();
  assert.equal(response.status, 200);
  assert.equal(inventory.complete, true);
  assert.equal(inventory.pointerCount, 2);
  assert.equal(inventory.missingCount, 1);
  assert.equal(inventory.orphanCount, 1, "other products are not treated as orphan tutorials");
  assert.equal(inventory.stuckCount, 1);
  assert.ok(inventory.issues.some((issue) => issue.detail.includes("processing")));
  assert.equal(inventory.pointersComplete, true);
  assert.equal(inventory.pointers.length, 2);
  assert.ok(inventory.pointers.some((pointer) => pointer.uid === uploadedUid && pointer.mediaId === MEDIA_ID));
  assert.match(streamCalls.at(-1).url, /creator=team-a/);
  rows[0].status = "ready";
  rows[0].updated_at = originalUpdatedAt;

  inventoryAssets.push({ uid: "foreign", creator: "another-team", meta: { teamId: "another-team", mediaId: "private" } });
  const partial = await (await inventoryGet({ request: jsonRequest("/videos/inventory", { cookie: coachCookie }), env })).json();
  assert.equal(partial.complete, false);
  assert.equal(partial.missingCount, null);
  assert.equal(partial.orphanCount, null);
  assert.equal(JSON.stringify(partial).includes("private"), false, "foreign metadata is never returned");

  inventoryAssets = Array.from({ length: 1000 }, (_, index) => ({ uid: `item-${index}`, creator: TEAM_ID }));
  const capped = await (await inventoryGet({ request: jsonRequest("/videos/inventory", { cookie: coachCookie }), env })).json();
  assert.equal(capped.complete, false);
  assert.equal(capped.missingCount, null, "a capped scan cannot prove assets are missing");
  rows.push({ team_id: "team-b", stream_uid: "foreign-uid", media_id: "foreign-play", label: "foreign-label", status: "ready" });
  const scoped = await (await inventoryGet({ request: jsonRequest("/videos/inventory", { cookie: coachCookie }), env })).json();
  assert.equal(JSON.stringify(scoped.pointers).includes("foreign-label"), false, "pointer review remains team-scoped");
  rows.pop();
  const originalCount = rows.length;
  for (let i = 0; i < 1000; i++) {
    rows.push({ team_id: TEAM_ID, stream_uid: `extra-${i}`, media_id: `play:extra-${i}`, label: "", status: "ready" });
  }
  const cappedPointers = await (await inventoryGet({ request: jsonRequest("/videos/inventory", { cookie: coachCookie }), env })).json();
  assert.equal(cappedPointers.pointersComplete, false);
  assert.equal(cappedPointers.pointers.length, 1000);
  rows.length = originalCount;
}

// 10. Deleting removes the Stream asset first, then the pointer row.
{
  const callsBefore = streamCalls.length;
  const response = await manifestDelete({
    request: jsonRequest(`/videos/manifest?uid=${encodeURIComponent(uploadedUid)}`, { method: "DELETE", cookie: coachCookie }),
    env,
  });
  assert.equal(response.status, 200);
  const deleteCall = streamCalls[callsBefore];
  assert.equal(deleteCall.init.method, "DELETE");
  assert.ok(deleteCall.url.endsWith(`/stream/${encodeURIComponent(uploadedUid)}`));
  assert.equal(rows.some((r) => r.stream_uid === uploadedUid), false, "the pointer row is removed");

  const playerDelete = await manifestDelete({
    request: jsonRequest("/videos/manifest?uid=x", { method: "DELETE", cookie: playerCookie }),
    env,
  });
  assert.equal(playerDelete.status, 403, "players cannot delete tutorials");
}

globalThis.fetch = realFetch;
console.log("tutorial-videos-contract: all assertions passed");
