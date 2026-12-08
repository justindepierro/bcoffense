export const TEAM_CALENDAR_FEED_PATH = "/api/team-calendar-feed.ics";
export const TEAM_CALENDAR_SUBSCRIPTION_PATH = "/api/team-calendar-subscription";

const VERSION = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const FEED_KEY = new RegExp(`^(${VERSION})\\.([0-9a-f]{64})$`);
const IF_MATCH = new RegExp(`^"(${VERSION})"$`);
const encoder = new TextEncoder();

function signingKey(env) {
  const secret = env.AUTH_SESSION_SECRET;
  if (typeof secret !== "string" || !secret.trim()) throw new Error("The calendar signing secret is unavailable.");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function signingInput(version) {
  return encoder.encode(`bcoffense:team-calendar-feed:v1:${version}`);
}

export function expectedCalendarSubscriptionVersion(request) {
  return IF_MATCH.exec(request.headers.get("If-Match") ?? "")?.[1] ?? null;
}

export async function teamCalendarSubscriptionUrl(env, request, version) {
  const signature = await crypto.subtle.sign("HMAC", await signingKey(env), signingInput(version));
  const hex = Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const url = new URL(TEAM_CALENDAR_FEED_PATH, request.url);
  url.searchParams.set("key", `${version}.${hex}`);
  return url.href;
}

export async function verifiedCalendarSubscriptionVersion(env, request) {
  const keys = new URL(request.url).searchParams.getAll("key");
  const match = keys.length === 1 && FEED_KEY.exec(keys[0]);
  if (!match) return null;
  const [, version, signature] = match;
  const bytes = Uint8Array.from(signature.match(/../g), (byte) => Number.parseInt(byte, 16));
  return await crypto.subtle.verify("HMAC", await signingKey(env), bytes, signingInput(version)) ? version : null;
}
