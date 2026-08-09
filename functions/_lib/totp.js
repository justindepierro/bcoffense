/* Authenticator-app (RFC 6238) primitives for staff MFA.
 *
 * The secret is encrypted with AUTH_MFA_ENCRYPTION_KEY before it reaches D1.
 * That binding must be an independent, random 32-byte base64url value.
 */

const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_SECRET_BYTES = 20;

function base64UrlEncode(bytes) {
  let binary = "";
  new Uint8Array(bytes).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function base32Encode(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let value = 0;
  let bits = 0;
  let output = "";
  new Uint8Array(bytes).forEach((byte) => {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  });
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(value) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const input = String(value || "").toUpperCase().replace(/[\s=-]/g, "");
  if (!input || !/^[A-Z2-7]+$/.test(input)) throw new Error("Invalid authenticator secret.");
  let accumulator = 0;
  let bits = 0;
  const output = [];
  for (const char of input) {
    accumulator = (accumulator << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      output.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

function counterBytes(step) {
  const bytes = new Uint8Array(8);
  let value = BigInt(step);
  for (let index = 7; index >= 0; index -= 1) {
    bytes[index] = Number(value & 255n);
    value >>= 8n;
  }
  return bytes;
}

function timingSafeEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= a.charCodeAt(index % Math.max(a.length, 1)) ^ b.charCodeAt(index % Math.max(b.length, 1));
  }
  return difference === 0;
}

async function importMfaEncryptionKey(env) {
  const raw = base64UrlDecode(env?.AUTH_MFA_ENCRYPTION_KEY || "");
  if (raw.length !== 32) throw new Error("Missing or invalid Cloudflare secret: AUTH_MFA_ENCRYPTION_KEY");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function createTotpSecret() {
  const bytes = new Uint8Array(TOTP_SECRET_BYTES);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

export function getTotpStep(timestampMs = Date.now()) {
  return Math.floor(Math.floor(timestampMs / 1000) / TOTP_PERIOD_SECONDS);
}

export async function generateTotpCode(secret, step = getTotpStep()) {
  const key = await crypto.subtle.importKey("raw", base32Decode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBytes(step)));
  const offset = digest[digest.length - 1] & 15;
  const value = ((digest[offset] & 127) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(value % (10 ** TOTP_DIGITS)).padStart(TOTP_DIGITS, "0");
}

export async function verifyTotpCode(secret, code, opts = {}) {
  const cleanCode = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(cleanCode)) return null;
  const currentStep = Number(opts.step ?? getTotpStep());
  const window = Math.max(0, Math.min(1, Number(opts.window ?? 1)));
  for (let offset = -window; offset <= window; offset += 1) {
    const step = currentStep + offset;
    if (timingSafeEqual(await generateTotpCode(secret, step), cleanCode)) return step;
  }
  return null;
}

export async function encryptTotpSecret(secret, env) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await importMfaEncryptionKey(env);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(String(secret || "")));
  return { ciphertext: base64UrlEncode(encrypted), iv: base64UrlEncode(iv) };
}

export async function decryptTotpSecret(credential, env) {
  const key = await importMfaEncryptionKey(env);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64UrlDecode(credential?.secret_iv) }, key, base64UrlDecode(credential?.secret_ciphertext));
  return new TextDecoder().decode(plain);
}

export function buildTotpUri({ secret, accountName, issuer = "BCOffense" }) {
  const label = `${issuer}:${accountName}`;
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD_SECONDS}`;
}
