// Tracks an entire KV read/modify/write operation, not just its final put.
// No timeout releases a writer: a stranded record requires operator review.
export class ClipWriterCoordinationError extends Error {}

export async function withLegacyClipWriter(env, teamId, operation, run) {
  const db = env?.DB;
  if (!db) throw new ClipWriterCoordinationError("Clip write coordination is unavailable.");
  if (typeof teamId !== "string" || !teamId || typeof run !== "function") {
    throw new Error("Clip write coordination requires a team and operation.");
  }
  const writeId = crypto.randomUUID();
  let admission;
  try {
    admission = await db.prepare(`
    INSERT INTO team_clip_legacy_writers(team_id, write_id, operation, started_at)
    SELECT ?, ?, ?, ?
    WHERE EXISTS (
      SELECT 1 FROM team_clip_legacy_write_controls WHERE team_id = ? AND state = 'open'
    )
    AND NOT EXISTS (
      SELECT 1 FROM team_seasons WHERE team_id = ? AND archived_at IS NULL
    )
    `).bind(teamId, writeId, operation, Math.floor(Date.now() / 1000), teamId, teamId).run();
  } catch (error) {
    throw new ClipWriterCoordinationError("Clip write admission failed.", { cause: error });
  }
  if (!admission || admission.success === false || !Number.isFinite(admission.meta?.changes)) {
    throw new ClipWriterCoordinationError("Clip write admission did not return a valid database result.");
  }
  if (admission.meta.changes === 0) {
    const error = new ClipWriterCoordinationError("Video changes are paused for season safety. Keep this device and ask an administrator for help.");
    error.code = "BC_CLIP_LEGACY_WRITE_FROZEN";
    throw error;
  }
  const lease = { teamId, writeId, active: true };
  let operationError = null;
  try {
    return await run(lease);
  } catch (error) {
    operationError = error;
    throw error;
  } finally {
    lease.active = false;
    try {
      const released = await db.prepare(
        "DELETE FROM team_clip_legacy_writers WHERE team_id = ? AND write_id = ?",
      ).bind(teamId, writeId).run();
      if (!released || released.success === false || released.meta?.changes !== 1) {
        throw new Error("Clip write completion could not be confirmed.");
      }
    } catch (error) {
      console.error("Clip write coordination could not be released:", error);
      if (!operationError) throw new ClipWriterCoordinationError("Clip write completion could not be confirmed.", { cause: error });
    }
  }
}
