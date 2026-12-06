/**
 * A single audience rule for fan-out and the later delivery claim. The
 * expressions passed here are SQL literals/column names chosen by the
 * caller. Values from requests always use bindings.
 */
export function discussionDeliveryRecipientsSql(eventKey, recipientFilter = "1") {
  return `WITH RECURSIVE source AS (
    SELECT p.id AS post_id, p.parent_post_id, p.author_id, p.post_type,
           p.thread_id, t.play_id, t.team_id, author.role AS author_role,
           parent.author_id AS parent_author_id, parent.post_type AS parent_post_type,
           COALESCE(root.post_type, p.post_type) AS root_post_type,
           COALESCE(root.author_id, p.author_id) AS question_author_id,
           COALESCE(root.id, p.id) AS question_id, e.event_type,
           EXISTS (SELECT 1 FROM post_attachments a WHERE a.post_id = p.id) AS has_attachment
      FROM discussion_notification_events e
      JOIN discussion_posts p ON p.id = e.post_id
      JOIN play_threads t ON t.id = p.thread_id
      JOIN users author ON author.id = p.author_id
      LEFT JOIN discussion_posts parent ON parent.id = p.parent_post_id AND parent.thread_id = p.thread_id
      LEFT JOIN discussion_posts root ON root.id = p.root_post_id AND root.thread_id = p.thread_id
     WHERE e.event_key = ${eventKey}
       AND p.moderation_status = 'approved' AND p.deleted_at IS NULL
       AND author.team_id = t.team_id AND author.status = 'active'
       AND (p.parent_post_id IS NULL OR (parent.moderation_status = 'approved' AND parent.deleted_at IS NULL))
       AND (p.root_post_id IS NULL OR (root.moderation_status = 'approved' AND root.deleted_at IS NULL))
       AND (e.event_type != 'official' OR (p.is_official = 1 AND root.post_type = 'question'))
       AND (e.event_type != 'resolved' OR p.question_state = 'resolved')
       AND (e.event_type != 'reopened' OR p.question_state = 'reopened')
  ), ancestors AS (
    SELECT p.id, p.parent_post_id, p.thread_id, p.moderation_status, p.deleted_at
      FROM source JOIN discussion_posts p ON p.id = source.parent_post_id AND p.thread_id = source.thread_id
    UNION
    SELECT p.id, p.parent_post_id, p.thread_id, p.moderation_status, p.deleted_at
      FROM ancestors child
      JOIN discussion_posts p ON p.id = child.parent_post_id AND p.thread_id = child.thread_id
  ), candidates AS (
    SELECT source.*, recipient.id AS recipient_user_id,
      CASE
        WHEN event_type = 'resolved' AND recipient.role = 'player'
             AND recipient.id = question_author_id THEN 'question_resolved'
        WHEN event_type = 'reopened' AND recipient.role IN ('admin', 'coach', 'assistant', 'assistant_coach')
             THEN 'question_reopened'
        WHEN event_type = 'official' AND recipient.role = 'player'
             AND (recipient.id = question_author_id OR ${followsQuestionSql("question_id")}) THEN 'official_answer'
        WHEN event_type = 'posted' AND author_role = 'player'
             AND recipient.role IN ('admin', 'coach', 'assistant', 'assistant_coach') THEN
          CASE WHEN post_type = 'question' THEN 'player_question'
               WHEN parent_post_id IS NOT NULL THEN 'player_reply'
               ELSE 'player_comment' END
        WHEN event_type = 'posted' AND author_role = 'player'
             AND recipient.role = 'player' AND recipient.id = parent_author_id
             AND recipient.id != author_id THEN 'reply'
        WHEN event_type = 'posted' AND author_role != 'player' AND parent_post_id IS NULL
             AND recipient.role = 'player' AND EXISTS (
               SELECT 1 FROM discussion_posts contributor
                WHERE contributor.thread_id = source.thread_id
                  AND contributor.author_id = recipient.id
                  AND contributor.moderation_status = 'approved' AND contributor.deleted_at IS NULL
             ) THEN 'coach_note'
        WHEN event_type = 'posted' AND author_role != 'player' AND parent_post_id IS NOT NULL
             AND recipient.role = 'player' AND has_attachment = 1
             AND (recipient.id = parent_author_id OR
                  (parent_post_type = 'question' AND ${followsQuestionSql("parent_post_id")})) THEN 'visual_reply'
        WHEN event_type = 'posted' AND author_role != 'player' AND parent_post_id IS NOT NULL
             AND recipient.id = parent_author_id AND recipient.id != author_id THEN 'coach_reply'
      END AS notification_type,
      recipient.role AS recipient_role, staff.user_id AS managed_id,
      staff.team_id AS managed_team_id, staff.permissions_json AS managed_permissions
    FROM source
    JOIN users recipient ON recipient.team_id = source.team_id AND recipient.status = 'active'
    LEFT JOIN staff_access staff ON staff.user_id = recipient.id
    WHERE ${recipientFilter}
      AND NOT EXISTS (
        SELECT 1 FROM ancestors ancestor
         WHERE ancestor.moderation_status != 'approved' OR ancestor.deleted_at IS NOT NULL
           OR (ancestor.parent_post_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM discussion_posts parent
              WHERE parent.id = ancestor.parent_post_id AND parent.thread_id = ancestor.thread_id
           ))
      )
  )
  SELECT * FROM candidates
   WHERE notification_type IS NOT NULL
     AND (recipient_role IN ('player', 'admin') OR managed_id IS NULL OR (
       managed_team_id = team_id
       AND (CASE WHEN root_post_type = 'question' THEN 1 ELSE 2 END) = (
         SELECT COUNT(DISTINCT value)
           FROM json_each(CASE WHEN json_valid(managed_permissions) THEN managed_permissions ELSE '[]' END)
          WHERE value = 'feature:questions'
             OR (root_post_type != 'question' AND value = 'feature:comments')
       )
     ))`;
}

function followsQuestionSql(questionId) {
  return `EXISTS (
    SELECT 1 FROM reactions r
     WHERE r.post_id = source.${questionId}
       AND r.user_id = recipient.id AND r.reaction_key = 'same_question'
       AND NOT EXISTS (
         SELECT 1 FROM reactions newer WHERE newer.post_id = r.post_id AND newer.user_id = r.user_id
           AND (newer.created_at > r.created_at OR (newer.created_at = r.created_at AND newer.id > r.id))
       )
  )`;
}
