// Explicitly disabled until season media cutover, writer fencing and recovery
// are complete. Internal adapters are exercised only by isolated tests.
import { authJson } from "../_lib/auth.js";

function notReady() {
  return authJson({
    ok: false, code: "BC_SEASON_VIDEO_COPY_NOT_READY",
    error: "Archived video attachment is not available yet. No video was changed.",
  }, { status: 503 });
}

export const onRequestGet = notReady;
export const onRequestPost = notReady;
