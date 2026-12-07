CREATE TABLE team_stream_notification_events (
  event_key TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  message_id TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('post', 'question', 'answer')),
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, message_id) REFERENCES team_stream_messages(team_id, id) ON DELETE CASCADE,
  CHECK ((event_type = 'post') = (message_id IS NULL))
);

CREATE INDEX idx_team_stream_notification_events_pending
  ON team_stream_notification_events(retry_at, created_at, event_key) WHERE processed_at IS NULL;
CREATE INDEX idx_team_stream_notification_events_post_pending
  ON team_stream_notification_events(team_id, post_id, retry_at) WHERE processed_at IS NULL;

-- Persist dispatch intent in the same transaction as the visible content.
CREATE TRIGGER team_stream_notify_post AFTER INSERT ON team_stream_posts
WHEN NEW.notify_team = 1
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, event_type, created_at)
  VALUES ('bulletin:post:' || NEW.team_id || ':' || NEW.id, NEW.team_id, NEW.id, 'post', NEW.created_at);
END;

CREATE TRIGGER team_stream_notify_message AFTER INSERT ON team_stream_messages
WHEN NEW.moderation_status = 'approved'
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.created_at);
END;

CREATE TRIGGER team_stream_notify_approved_message AFTER UPDATE OF moderation_status ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND OLD.moderation_status <> 'approved'
BEGIN
  INSERT OR IGNORE INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.updated_at);
END;
