CREATE TABLE team_stream_conversation_preferences (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  preference TEXT NOT NULL CHECK (preference IN ('follow', 'mute')),
  changed_at_ms INTEGER NOT NULL,
  change_token TEXT NOT NULL,
  PRIMARY KEY (team_id, post_id, user_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_team_stream_conversation_preferences_followers
  ON team_stream_conversation_preferences (team_id, post_id, changed_at_ms) WHERE preference = 'follow';

ALTER TABLE team_stream_notification_events ADD COLUMN conversation_at_ms INTEGER;
ALTER TABLE team_stream_notification_events ADD COLUMN conversation_same_tick_tokens_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(conversation_same_tick_tokens_json) AND json_type(conversation_same_tick_tokens_json) = 'array');

-- Keep follower-only events off the queue when no eligible account follows.
CREATE VIEW team_stream_conversation_followers AS
  SELECT preference.team_id, preference.post_id, preference.user_id, preference.changed_at_ms, preference.change_token
  FROM team_stream_conversation_preferences preference
  JOIN team_stream_posts post ON post.team_id = preference.team_id AND post.id = preference.post_id
  JOIN users recipient ON recipient.team_id = preference.team_id AND recipient.id = preference.user_id
  WHERE preference.preference = 'follow' AND post.withdrawn_at IS NULL AND post.post_to_bulletin = 1
    AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = post.team_id AND archived_at IS NULL)
    AND recipient.status = 'active' AND recipient.role IN ('player', 'admin', 'coach', 'assistant', 'assistant_coach')
    AND (recipient.role != 'player' OR post.audience_json IS NULL OR (
      json_extract(post.audience_json, '$.kind') = 'groups' AND EXISTS (
        SELECT 1 FROM json_each(post.audience_json, '$.playerIds') player
        WHERE player.type = 'text' AND player.value = recipient.id
      )
    ));

DROP TRIGGER team_stream_notify_message;
DROP TRIGGER team_stream_notify_approved_message;

-- SQLite evaluates 'now' consistently within each statement. A token from
-- that same clock tick distinguishes an already-present follow from one saved
-- after the event or re-enabled after a mute, even if the timestamps tie.
CREATE TRIGGER team_stream_notify_message AFTER INSERT ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND
  (NEW.kind IN ('answer', 'reply') OR (NEW.kind = 'question' AND NEW.author_role = 'player')
   OR json_array_length(NEW.tag_recipients_json) > 0 OR EXISTS (
     SELECT 1 FROM team_stream_conversation_followers follower
     WHERE follower.team_id = NEW.team_id AND follower.post_id = NEW.post_id AND follower.user_id <> NEW.author_id
   ))
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at,
    conversation_at_ms, conversation_same_tick_tokens_json)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.created_at,
          CAST(round(unixepoch('subsec') * 1000) AS INTEGER),
          (SELECT json_group_array(follower.change_token) FROM team_stream_conversation_followers follower
           WHERE follower.team_id = NEW.team_id AND follower.post_id = NEW.post_id AND follower.user_id <> NEW.author_id
             AND follower.changed_at_ms = CAST(round(unixepoch('subsec') * 1000) AS INTEGER)));
END;

CREATE TRIGGER team_stream_notify_approved_message AFTER UPDATE OF moderation_status ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND OLD.moderation_status <> 'approved' AND
  (NEW.kind IN ('answer', 'reply') OR (NEW.kind = 'question' AND NEW.author_role = 'player')
   OR json_array_length(NEW.tag_recipients_json) > 0 OR EXISTS (
     SELECT 1 FROM team_stream_conversation_followers follower
     WHERE follower.team_id = NEW.team_id AND follower.post_id = NEW.post_id AND follower.user_id <> NEW.author_id
   ))
BEGIN
  INSERT OR IGNORE INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at,
    conversation_at_ms, conversation_same_tick_tokens_json)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.updated_at,
          CAST(round(unixepoch('subsec') * 1000) AS INTEGER),
          (SELECT json_group_array(follower.change_token) FROM team_stream_conversation_followers follower
           WHERE follower.team_id = NEW.team_id AND follower.post_id = NEW.post_id AND follower.user_id <> NEW.author_id
             AND follower.changed_at_ms = CAST(round(unixepoch('subsec') * 1000) AS INTEGER)));
END;
