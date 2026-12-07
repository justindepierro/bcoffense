// Used when materializing inbox entries and again before each push delivery.
export function teamStreamDeliveryRecipientsSql(eventKey, recipientFilter = "1") {
  return `WITH source AS (
    SELECT e.team_id, e.post_id, e.message_id, e.event_type, post.author_key,
           parent.author_id AS question_author_id
      FROM team_stream_notification_events e
      JOIN team_stream_posts post ON post.team_id = e.team_id AND post.id = e.post_id
      LEFT JOIN team_stream_messages message ON message.team_id = e.team_id AND message.id = e.message_id
        AND message.post_id = post.id
      LEFT JOIN users author ON author.id = message.author_id AND author.team_id = e.team_id
      LEFT JOIN team_stream_messages parent ON parent.team_id = e.team_id AND parent.id = message.parent_id
        AND parent.post_id = post.id
     WHERE e.event_key = ${eventKey}
       AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = e.team_id AND archived_at IS NULL)
       AND (e.event_type = 'post' OR (message.kind = e.event_type AND message.moderation_status = 'approved'
            AND author.status = 'active'))
       AND (e.event_type != 'answer' OR (parent.kind = 'question' AND parent.moderation_status = 'approved'))
  ), coach_candidates AS (
    SELECT recipient.id AS user_id, (
      'account:' || recipient.id = source.author_key OR
      (substr(source.author_key, 1, 6) = 'staff:'
        AND recipient.email = substr(source.author_key, 7) || '@bcoffense.internal')
    ) AS post_author
      FROM source
      JOIN users recipient ON recipient.team_id = source.team_id AND recipient.status = 'active'
      LEFT JOIN staff_access access ON access.user_id = recipient.id AND access.team_id = recipient.team_id
     WHERE source.event_type = 'question'
       AND (recipient.role IN ('admin', 'assistant_coach') OR (recipient.role = 'coach' AND (
          access.user_id IS NULL OR EXISTS (SELECT 1 FROM json_each(
            CASE WHEN json_valid(access.permissions_json) THEN access.permissions_json ELSE '[]' END
          ) WHERE value = 'feature:questions')
       )))
  )
  SELECT source.*, recipient.id AS recipient_user_id
    FROM source JOIN users recipient ON recipient.team_id = source.team_id AND recipient.status = 'active'
   WHERE (${recipientFilter}) AND (
     (source.event_type = 'post' AND recipient.role = 'player') OR
     (source.event_type = 'answer' AND recipient.role = 'player' AND recipient.id = source.question_author_id) OR
     (source.event_type = 'question' AND EXISTS (SELECT 1 FROM coach_candidates coach
       WHERE coach.user_id = recipient.id AND (coach.post_author OR NOT EXISTS (
         SELECT 1 FROM coach_candidates publisher WHERE publisher.post_author
       ))))
   )`;
}
