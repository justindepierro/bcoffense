// Cloudflare Stream integration shared by the /videos/* routes.
//
// Stream owns video bytes, transcoding, and delivery. These helpers keep every
// account credential on the server: the browser only ever sees a one-time
// direct-upload URL or a short-lived signed playback token. Required secrets
// (see CLOUDFLARE_AUTH.md "Cloudflare Stream tutorial videos"):
//   STREAM_ACCOUNT_ID       — Cloudflare account ID
//   STREAM_API_TOKEN        — API token scoped to Stream:Edit only
//   STREAM_WEBHOOK_SECRET   — secret returned when registering the webhook
//   STREAM_SIGNING_KEY_ID   — signing key id from POST /stream/keys
//   STREAM_SIGNING_KEY_JWK  — base64 JWK private key from the same response
//   STREAM_CUSTOMER_CODE    — customer subdomain code (customer-<code>.cloudflarestream.com)

const STREAM_API_BASE = "https://api.cloudflare.com/client/v4/accounts";
// Stream rejects retried webhooks well before this; the bound only has to
// stop replayed captures, not legitimate retries.
const WEBHOOK_MAX_AGE_SECONDS = 10 * 60;
export const PLAYBACK_TOKEN_TTL_SECONDS = 6 * 60 * 60;

export class StreamConfigError extends Error {
  constructor(message) {
    super(message);
    this.status = 503;
  }
}

export class StreamApiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function requireEnv(env, name) {
  const value = typeof env?.[name] === "string" ? env[name].trim() : "";
  if (!value) throw new StreamConfigError(`Tutorial video storage is not configured (${name}).`);
  return value;
}

export function getStreamAccountConfig(env) {
  return {
    accountId: requireEnv(env, "STREAM_ACCOUNT_ID"),
    apiToken: requireEnv(env, "STREAM_API_TOKEN"),
  };
}

export function getStreamCustomerCode(env) {
  return requireEnv(env, "STREAM_CUSTOMER_CODE");
}

async function streamApi(env, path, { method = "GET", body } = {}) {
  const { accountId, apiToken } = getStreamAccountConfig(env);
  const response = await fetch(`${STREAM_API_BASE}/${accountId}/stream${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch (_err) {
    payload = null;
  }
  if (!response.ok || payload?.success === false) {
    const detail = payload?.errors?.[0]?.message || `HTTP ${response.status}`;
    throw new StreamApiError(`Stream API request failed: ${detail}`, response.status === 404 ? 404 : 502);
  }
  return payload?.result ?? null;
}

export async function createDirectUpload(env, { maxDurationSeconds, meta, creator } = {}) {
  const result = await streamApi(env, "/direct_upload", {
    method: "POST",
    body: {
      maxDurationSeconds,
      creator,
      meta,
      requireSignedURLs: true,
    },
  });
  const uid = typeof result?.uid === "string" ? result.uid : "";
  const uploadURL = typeof result?.uploadURL === "string" ? result.uploadURL : "";
  if (!uid || !uploadURL) throw new StreamApiError("Stream did not return an upload URL.");
  return { uid, uploadURL };
}

export async function getStreamVideo(env, uid) {
  return streamApi(env, `/${encodeURIComponent(uid)}`);
}

export async function listStreamVideosForCreator(env, creator, limit = 1000) {
  const params = new URLSearchParams({ creator, limit: String(limit) });
  const result = await streamApi(env, `?${params}`);
  if (!Array.isArray(result)) throw new StreamApiError("Stream did not return a video list.");
  return result;
}

export async function deleteStreamVideo(env, uid) {
  try {
    await streamApi(env, `/${encodeURIComponent(uid)}`, { method: "DELETE" });
    return true;
  } catch (err) {
    // The pointer may outlive a manually deleted Stream asset; removing the
    // pointer must still succeed so the row cannot become undeletable.
    if (err instanceof StreamApiError && err.status === 404) return false;
    throw err;
  }
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !a.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Verifies Stream's `Webhook-Signature: time=<unix>,sig1=<hex>` header, where
// sig1 = HMAC-SHA256(secret, `${time}.${rawBody}`).
export async function verifyStreamWebhookSignature(signatureHeader, rawBody, env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const secret = requireEnv(env, "STREAM_WEBHOOK_SECRET");
  const parts = new Map(
    String(signatureHeader || "")
      .split(",")
      .map((part) => part.trim().split("="))
      .filter((pair) => pair.length === 2)
      .map(([k, v]) => [k, v]),
  );
  const time = Number.parseInt(parts.get("time") || "", 10);
  const sig = String(parts.get("sig1") || "").toLowerCase();
  if (!Number.isSafeInteger(time) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(nowSeconds - time) > WEBHOOK_MAX_AGE_SECONDS) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${time}.${rawBody}`));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqualHex(expected, sig);
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeJson(value) {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

let cachedSigningKey = null;

async function importSigningKey(env) {
  const encoded = requireEnv(env, "STREAM_SIGNING_KEY_JWK");
  if (cachedSigningKey?.encoded === encoded) return cachedSigningKey.key;
  let jwk;
  try {
    jwk = JSON.parse(atob(encoded));
  } catch (_err) {
    throw new StreamConfigError("Tutorial video storage is not configured (STREAM_SIGNING_KEY_JWK is not a base64 JWK).");
  }
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  cachedSigningKey = { encoded, key };
  return key;
}

// Mints a short-lived signed playback token for one video. Stream validates
// the RS256 JWT locally at its edge, so this never calls the Stream API.
export async function createPlaybackToken(env, uid, { ttlSeconds = PLAYBACK_TOKEN_TTL_SECONDS } = {}) {
  const keyId = requireEnv(env, "STREAM_SIGNING_KEY_ID");
  const key = await importSigningKey(env);
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const header = base64UrlEncodeJson({ alg: "RS256", kid: keyId });
  const payload = base64UrlEncodeJson({ sub: uid, kid: keyId, exp: expiresAt });
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return { token: `${header}.${payload}.${base64UrlEncode(new Uint8Array(signature))}`, expiresAt };
}

export function playbackUrls(env, token) {
  const base = `https://customer-${getStreamCustomerCode(env)}.cloudflarestream.com/${token}`;
  return {
    hls: `${base}/manifest/video.m3u8`,
    dash: `${base}/manifest/video.mpd`,
    thumbnail: `${base}/thumbnails/thumbnail.jpg`,
  };
}

export async function signedTutorialPlayback(env, uid, options) {
  const { token, expiresAt } = await createPlaybackToken(env, uid, options);
  return { ok: true, uid, token, expiresAt, playback: playbackUrls(env, token) };
}
