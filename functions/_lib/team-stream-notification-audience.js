import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";

// Used when materializing inbox entries and again before each push delivery.
export function teamStreamDeliveryRecipientsSql(eventKey, recipientFilter = "1", { visibleMessageOnly = false } = {}) {
  return `WITH RECURSIVE source AS (
    SELECT e.team_id, e.post_id, e.message_id, e.event_type, post.author_key, post.notify_team, post.audience_json,
           e.conversation_at_ms, e.conversation_same_tick_tokens_json, post.post_to_bulletin,
           (e.event_type = 'post' AND e.event_key GLOB 'bulletin:correction:*') AS is_correction,
           message.author_id, author.role AS author_role, parent.id AS parent_id,
           parent.author_id AS parent_author_id,
           CASE WHEN e.event_type = 'post' THEN post.tag_recipients_json ELSE message.tag_recipients_json END AS tag_recipients
      FROM team_stream_notification_events e
      JOIN team_stream_posts post ON post.team_id = e.team_id AND post.id = e.post_id
      LEFT JOIN team_stream_messages message ON message.team_id = e.team_id AND message.id = e.message_id
        AND message.post_id = post.id
      LEFT JOIN users author ON author.id = message.author_id AND author.team_id = e.team_id
      LEFT JOIN team_stream_messages parent ON parent.team_id = e.team_id AND parent.id = message.parent_id
        AND parent.post_id = post.id
     WHERE e.event_key = ${eventKey}
       AND post.withdrawn_at IS NULL
       AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = e.team_id AND archived_at IS NULL)
       AND (e.event_type = 'post' OR (message.kind = e.event_type AND message.moderation_status = 'approved'
            AND author.status = 'active'))
       AND (e.event_type NOT IN ('answer', 'reply') OR parent.moderation_status = 'approved')
       AND (e.event_type != 'answer' OR parent.kind = 'question')
  ), ancestors(id, parent_id, team_id, post_id, moderation_status, depth) AS (
    SELECT parent.id, parent.parent_id, parent.team_id, parent.post_id, parent.moderation_status, 1
      FROM source
      JOIN team_stream_messages parent ON parent.team_id = source.team_id AND parent.post_id = source.post_id
        AND parent.id = source.parent_id
    UNION ALL
    SELECT parent.id, parent.parent_id, parent.team_id, parent.post_id, parent.moderation_status, child.depth + 1
      FROM ancestors child
      JOIN team_stream_messages parent ON parent.team_id = child.team_id AND parent.post_id = child.post_id
        AND parent.id = child.parent_id
     WHERE child.depth < 16
  ), coach_candidates AS (
    SELECT recipient.id AS user_id, (
      'account:' || recipient.id = source.author_key OR
      (substr(source.author_key, 1, 6) = 'staff:'
        AND recipient.email = substr(source.author_key, 7) || '@bcoffense.internal')
    ) AS post_author
      FROM source
      JOIN users recipient ON recipient.team_id = source.team_id AND recipient.status = 'active'
      LEFT JOIN staff_access access ON access.user_id = recipient.id AND access.team_id = recipient.team_id
     WHERE NOT EXISTS (
       SELECT 1 FROM team_stream_conversation_preferences muted
       WHERE muted.team_id = source.team_id AND muted.post_id = source.post_id
         AND muted.user_id = recipient.id AND muted.preference = 'mute'
     ) AND source.event_type = 'question' AND source.author_role = 'player'
       AND (recipient.role IN ('admin', 'assistant_coach') OR (recipient.role = 'coach' AND (
          access.user_id IS NULL OR EXISTS (SELECT 1 FROM json_each(
            CASE WHEN json_valid(access.permissions_json) THEN access.permissions_json ELSE '[]' END
          ) WHERE value = 'feature:questions')
       )))
  ), routed_questions AS (
    SELECT user_id FROM coach_candidates
    WHERE post_author OR NOT EXISTS (SELECT 1 FROM coach_candidates WHERE post_author)
  ), tagged AS (
    SELECT DISTINCT value AS user_id FROM source, json_each(source.tag_recipients)
    WHERE NOT source.is_correction
  )
  SELECT source.team_id, source.post_id, source.message_id, source.event_type, source.author_role, source.is_correction,
    recipient.id AS recipient_user_id,
    (source.event_type = 'post' OR recipient.id IS source.parent_author_id OR routed_questions.user_id IS NOT NULL) AS direct_alert,
    (tagged.user_id IS NOT NULL AND recipient.role = 'player' AND
      (source.parent_author_id IS NULL OR source.parent_author_id != recipient.id)) AS tag_alert
    FROM source JOIN users recipient ON recipient.team_id = source.team_id AND recipient.status = 'active'
    LEFT JOIN tagged ON tagged.user_id = recipient.id
    LEFT JOIN routed_questions ON routed_questions.user_id = recipient.id
    LEFT JOIN team_stream_conversation_preferences follower ON follower.team_id = source.team_id
      AND follower.post_id = source.post_id AND follower.user_id = recipient.id AND follower.preference = 'follow'
   WHERE (${recipientFilter}) AND recipient.id IS NOT source.author_id
   AND recipient.role IN ('player', 'admin', 'coach', 'assistant', 'assistant_coach') AND NOT EXISTS (
     SELECT 1 FROM ancestors WHERE moderation_status != 'approved' OR (depth = 16 AND parent_id IS NOT NULL)
   ) AND (recipient.role != 'player' OR ${teamStreamPlayerAudienceSql("source.audience_json", "recipient.id")}) AND (
     ${visibleMessageOnly ? "source.event_type <> 'post' AND source.post_to_bulletin = 1" : `
     (recipient.role = 'player' AND (tagged.user_id IS NOT NULL OR
       (source.event_type = 'post' AND (source.notify_team = 1 OR source.is_correction)))) OR
     (source.event_type IN ('answer', 'reply') AND recipient.id = source.parent_author_id) OR
     routed_questions.user_id IS NOT NULL OR
     (source.event_type <> 'post' AND source.post_to_bulletin = 1 AND (
       follower.changed_at_ms < source.conversation_at_ms OR (
         follower.changed_at_ms = source.conversation_at_ms AND EXISTS (
           SELECT 1 FROM json_each(source.conversation_same_tick_tokens_json) token WHERE token.value = follower.change_token
         )
       )
     ))`}
   )`;
}
