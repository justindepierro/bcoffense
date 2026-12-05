// POST /videos/webhook — Cloudflare Stream processing notifications.
//
// This route is exempt from session auth in functions/_middleware.js because
// Stream calls it directly. Every request must instead carry a valid
// `Webhook-Signature` HMAC (STREAM_WEBHOOK_SECRET); anything else is rejected
// before the body is interpreted. An authentic notification for a UID we do
// not track (another product's video in the same account) is acknowledged and
// ignored so Stream does not retry it forever.

import { authJson } from "../_lib/auth.js";
import { StreamConfigError, verifyStreamWebhookSignature } from "../_lib/stream.js";
import { applyStreamWebhookToTutorialVideo } from "../_lib/tutorial-videos.js";

const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

export async function onRequestPost(context) {
  const { request, env } = context;

  const rawBody = await request.text();
  if (rawBody.length > MAX_WEBHOOK_BODY_BYTES) {
    return authJson({ ok: false, error: "Webhook body too large." }, { status: 413 });
  }

  let verified = false;
  try {
    verified = await verifyStreamWebhookSignature(request.headers.get("Webhook-Signature"), rawBody, env);
  } catch (err) {
    if (err instanceof StreamConfigError) {
      console.error("Stream webhook received but STREAM_WEBHOOK_SECRET is not configured.");
      return authJson({ ok: false, error: "Webhook is not configured." }, { status: 503 });
    }
    throw err;
  }
  if (!verified) {
    return authJson({ ok: false, error: "Invalid webhook signature." }, { status: 403 });
  }

  let video;
  try {
    video = JSON.parse(rawBody);
  } catch (_err) {
    return authJson({ ok: false, error: "Invalid webhook body." }, { status: 400 });
  }

  const result = await applyStreamWebhookToTutorialVideo(env, video);
  if (!result.applied) {
    // 200 on an unknown UID is deliberate: the signature proved the sender,
    // and a non-2xx would only make Stream retry a notification we will
    // never act on.
    return authJson({ ok: true, ignored: true, reason: result.reason });
  }
  return authJson({ ok: true, status: result.status });
}
