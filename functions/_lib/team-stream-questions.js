import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";

// Each inbox uses this source with its own visibility filter. Bulletin Board
// closes over the active season even when the surrounding play discussions
// have a longer history.
export const TEAM_STREAM_QUESTION_SOURCE = `
  FROM team_stream_messages question
  JOIN team_stream_posts post ON post.team_id = question.team_id AND post.id = question.post_id
  JOIN users player ON player.id = question.author_id AND player.team_id = question.team_id
  WHERE question.team_id = ? AND question.kind = 'question'
    AND player.role = 'player' AND player.status = 'active'
    AND ${teamStreamPlayerAudienceSql("post.audience_json", "player.id")}
    AND post.withdrawn_at IS NULL
    AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = post.team_id AND archived_at IS NULL)
`;

export const TEAM_STREAM_ANSWER_SOURCE = `
  FROM team_stream_messages answer
  WHERE answer.team_id = question.team_id AND answer.post_id = question.post_id
    AND answer.parent_id = question.id AND answer.kind IN ('answer', 'reply')
    AND answer.author_id != question.author_id AND answer.moderation_status = 'approved'
    AND question.moderation_status = 'approved'
`;

export const TEAM_STREAM_QUESTION_STATE = `CASE
  WHEN question.understood_at IS NOT NULL AND EXISTS (
    SELECT 1 ${TEAM_STREAM_ANSWER_SOURCE} AND answer.id = question.understood_reply_id
  ) THEN 'resolved'
  WHEN EXISTS (SELECT 1 ${TEAM_STREAM_ANSWER_SOURCE}) THEN 'answered'
  ELSE 'open' END`;
