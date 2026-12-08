import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";

export const TEAM_STREAM_REMINDER_EVENT_PREFIX = "bulletin:reminder:";

// Queries using this guard join the reminder to its post first.
export const TEAM_STREAM_REMINDER_CURRENT_TARGET = `
  post.withdrawn_at IS NULL
  AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = post.team_id AND archived_at IS NULL)
  AND json_extract(post.audience_json, '$.kind') IS NOT 'staff'
  AND (
    (reminder.kind IN ('event', 'rsvp') AND post.event_json IS NOT NULL
      AND COALESCE(json_extract(post.event_json, '$.status'), 'scheduled') <> 'canceled'
      AND COALESCE(json_extract(post.event_json, '$.sequence'), 0) = reminder.target_revision)
    OR (reminder.kind = 'review'
      AND json_extract(post.play_review_json, '$.version') = reminder.target_revision
      AND json_extract(post.play_review_json, '$.dueDate') = reminder.target_date)
  )`;

export const TEAM_STREAM_REMINDER_CURRENT_RELEASE = `
  reminder.release_revision = (SELECT player_release_revision FROM team_player_release_current WHERE team_id = reminder.team_id)`;

// Expressions are supplied by the calling SQL, never taken from request text.
// The outbox runs this lookup while creating, claiming, and sending a delivery.
export function teamStreamReminderRecipientsSql(eventKey, recipientFilter = "1") {
  return `WITH source AS (
    SELECT reminder.team_id, reminder.post_id, reminder.kind, reminder.target_revision,
           reminder.review_play_ids_json, post.audience_json
      FROM team_stream_reminders reminder
      JOIN team_stream_posts post ON post.team_id = reminder.team_id AND post.id = reminder.post_id
     WHERE reminder.id = substr(${eventKey}, ${TEAM_STREAM_REMINDER_EVENT_PREFIX.length + 1})
       AND reminder.status IN ('scheduled', 'dispatched')
       AND reminder.send_at <= unixepoch() AND reminder.deadline_at > unixepoch()
       AND ${TEAM_STREAM_REMINDER_CURRENT_TARGET}
       AND (reminder.kind <> 'review' OR ${TEAM_STREAM_REMINDER_CURRENT_RELEASE})
  )
  SELECT recipient.id AS recipient_user_id
    FROM source JOIN users recipient ON recipient.team_id = source.team_id
     AND recipient.role = 'player' AND recipient.status = 'active'
    LEFT JOIN team_event_rsvps response ON response.team_id = source.team_id
     AND response.post_id = source.post_id AND response.player_id = recipient.id
     AND response.event_sequence = source.target_revision AND source.kind IN ('event', 'rsvp')
   WHERE (${recipientFilter}) AND ${teamStreamPlayerAudienceSql("source.audience_json", "recipient.id")}
     AND CASE source.kind
       WHEN 'event' THEN response.status IS NOT 'not_going'
       WHEN 'rsvp' THEN response.player_id IS NULL
       WHEN 'review' THEN EXISTS (
         SELECT 1 FROM json_each(source.review_play_ids_json) play
          WHERE NOT EXISTS (
            SELECT 1 FROM team_stream_play_review_completions reviewed
             WHERE reviewed.team_id = source.team_id AND reviewed.post_id = source.post_id
               AND reviewed.review_version = source.target_revision AND reviewed.player_id = recipient.id
               AND reviewed.play_id = play.value
          )
       )
       ELSE 0 END`;
}
