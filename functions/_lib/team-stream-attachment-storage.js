import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { TeamStreamError } from "./team-stream-errors.js";

const ACTIVE_SEASON = "(SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)";
const POST_HAS_ATTACHMENT = `post.withdrawn_at IS NULL AND post.post_to_bulletin = 1
  AND EXISTS (
    SELECT 1 FROM json_each(post.attachments_json) ref
    WHERE json_extract(ref.value, '$.id') = attachment.id
  )`;
const POST_AUDIENCE = `(? = 1 OR ${teamStreamPlayerAudienceSql("post.audience_json", "?")})`;
const ATTACHMENT_CARD = "attachment.id, attachment.name, attachment.content_type AS type, attachment.byte_size AS size";

export function teamStreamAttachmentKey(teamId, id) {
  return `media/teams/${encodeURIComponent(teamId)}/team-stream/attachments/${id}`;
}

export function teamStreamAttachmentAuthorKey(session) {
  return session.d1UserId ? `account:${session.d1UserId}` : `staff:${session.username}`;
}

export function teamStreamAttachmentUnavailable() {
  return new TeamStreamError("A file attachment is unavailable. Remove it or upload it again.", 409, "attachment_unavailable");
}

export async function resolveTeamStreamAttachments(db, session, scope, refs) {
  if (!refs.length) return [];
  const result = await db.prepare(`SELECT ${ATTACHMENT_CARD}
    FROM json_each(?) requested
    JOIN team_stream_attachments attachment ON attachment.team_id = ?
      AND attachment.id = json_extract(requested.value, '$.id')
    LEFT JOIN team_stream_posts post ON post.team_id = attachment.team_id AND post.season_id IS attachment.season_id
      AND post.id = json_extract(requested.value, '$.sourcePostId')
    WHERE attachment.season_id IS ? AND attachment.season_id IS ${ACTIVE_SEASON} AND attachment.ready_at IS NOT NULL
      AND CASE WHEN json_extract(requested.value, '$.sourcePostId') IS NULL
        THEN attachment.author_key = ?
        ELSE ${POST_HAS_ATTACHMENT} AND ${POST_AUDIENCE}
      END
    ORDER BY requested.key`).bind(JSON.stringify(refs), session.teamId, scope.seasonId, session.teamId,
      teamStreamAttachmentAuthorKey(session), Number(session.role !== "player"), session.d1UserId || null).all();
  const cards = result.results || [];
  if (cards.length !== refs.length) throw teamStreamAttachmentUnavailable();
  return cards;
}

export function readTeamStreamPostAttachment(db, session, postId, fileId) {
  return db.prepare(`SELECT ${ATTACHMENT_CARD}, attachment.checksum
    FROM team_stream_attachments attachment
    JOIN team_stream_posts post ON post.team_id = attachment.team_id AND post.season_id IS attachment.season_id AND post.id = ?
    WHERE attachment.team_id = ? AND attachment.id = ? AND attachment.season_id IS ${ACTIVE_SEASON}
      AND attachment.ready_at IS NOT NULL AND ${POST_HAS_ATTACHMENT} AND ${POST_AUDIENCE}`)
    .bind(postId, session.teamId, fileId, session.teamId, Number(session.role !== "player"), session.d1UserId || null).first();
}
