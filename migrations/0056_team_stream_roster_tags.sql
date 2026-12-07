ALTER TABLE team_stream_posts ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json) AND json_type(tags_json) = 'array');
ALTER TABLE team_stream_posts ADD COLUMN tag_recipients_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tag_recipients_json) AND json_type(tag_recipients_json) = 'array');
ALTER TABLE team_stream_messages ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json) AND json_type(tags_json) = 'array');
ALTER TABLE team_stream_messages ADD COLUMN tag_recipients_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tag_recipients_json) AND json_type(tag_recipients_json) = 'array');

-- Widen the event kinds for tagged comments and preserve existing dispatch receipts.
CREATE TABLE team_stream_notification_events_v56 (
  event_key TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  message_id TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('post', 'question', 'answer', 'reply', 'comment')),
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, message_id) REFERENCES team_stream_messages(team_id, id) ON DELETE CASCADE,
  CHECK ((event_type = 'post') = (message_id IS NULL))
);

INSERT INTO team_stream_notification_events_v56
  (event_key, team_id, post_id, message_id, event_type, created_at, processed_at, retry_at)
SELECT event_key, team_id, post_id, message_id, event_type, created_at, processed_at, retry_at
FROM team_stream_notification_events;

DROP TRIGGER team_stream_notify_post;
DROP TRIGGER team_stream_notify_message;
DROP TRIGGER team_stream_notify_approved_message;
DROP TABLE team_stream_notification_events;
ALTER TABLE team_stream_notification_events_v56 RENAME TO team_stream_notification_events;

CREATE INDEX idx_team_stream_notification_events_pending
  ON team_stream_notification_events(retry_at, created_at, event_key) WHERE processed_at IS NULL;
CREATE INDEX idx_team_stream_notification_events_post_pending
  ON team_stream_notification_events(team_id, post_id, retry_at) WHERE processed_at IS NULL;

CREATE TRIGGER team_stream_notify_post AFTER INSERT ON team_stream_posts
WHEN NEW.notify_team = 1 OR json_array_length(NEW.tag_recipients_json) > 0
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, event_type, created_at)
  VALUES ('bulletin:post:' || NEW.team_id || ':' || NEW.id, NEW.team_id, NEW.id, 'post', NEW.created_at);
END;

CREATE TRIGGER team_stream_notify_message AFTER INSERT ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND
  (NEW.kind IN ('answer', 'reply') OR (NEW.kind = 'question' AND NEW.author_role = 'player')
   OR json_array_length(NEW.tag_recipients_json) > 0)
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.created_at);
END;

CREATE TRIGGER team_stream_notify_approved_message AFTER UPDATE OF moderation_status ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND OLD.moderation_status <> 'approved' AND
  (NEW.kind IN ('answer', 'reply') OR (NEW.kind = 'question' AND NEW.author_role = 'player')
   OR json_array_length(NEW.tag_recipients_json) > 0)
BEGIN
  INSERT OR IGNORE INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.updated_at);
END;
