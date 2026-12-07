ALTER TABLE team_stream_posts ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0);
ALTER TABLE team_stream_posts ADD COLUMN edited_at INTEGER;
ALTER TABLE team_stream_posts ADD COLUMN edit_operation_id TEXT;
ALTER TABLE team_stream_posts ADD COLUMN edit_digest TEXT;
ALTER TABLE team_stream_posts ADD COLUMN edit_notify_team INTEGER NOT NULL DEFAULT 0 CHECK (edit_notify_team IN (0, 1));
ALTER TABLE team_stream_posts ADD COLUMN publish_digest TEXT;

CREATE TABLE team_stream_post_edit_receipts (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  input_digest TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  edited_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, post_id, operation_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);

CREATE TRIGGER team_stream_record_post_edit AFTER UPDATE OF revision ON team_stream_posts
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO team_stream_post_edit_receipts (team_id, post_id, operation_id, input_digest, revision, edited_at)
  VALUES (NEW.team_id, NEW.id, NEW.edit_operation_id, NEW.edit_digest, NEW.revision, NEW.edited_at);
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, event_type, created_at)
  SELECT 'bulletin:correction:' || NEW.team_id || ':' || NEW.id || ':' || NEW.edit_operation_id,
    NEW.team_id, NEW.id, 'post', NEW.edited_at
  WHERE NEW.edit_notify_team = 1;
END;
