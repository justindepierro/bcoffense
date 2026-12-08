ALTER TABLE team_stream_posts ADD COLUMN post_to_bulletin INTEGER NOT NULL DEFAULT 1
  CHECK (post_to_bulletin = 1 OR (post_to_bulletin = 0 AND event_json IS NOT NULL));

CREATE INDEX idx_team_stream_bulletin_recent
  ON team_stream_posts(team_id, season_id, created_at DESC, id DESC)
  WHERE post_to_bulletin = 1 AND withdrawn_at IS NULL;

DROP TRIGGER team_stream_notify_post;

CREATE TRIGGER team_stream_notify_post AFTER INSERT ON team_stream_posts
WHEN NEW.post_to_bulletin = 1 AND (NEW.notify_team = 1 OR json_array_length(NEW.tag_recipients_json) > 0)
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, event_type, created_at)
  VALUES ('bulletin:post:' || NEW.team_id || ':' || NEW.id, NEW.team_id, NEW.id, 'post', NEW.created_at);
END;

DROP TRIGGER team_stream_record_post_edit;

CREATE TRIGGER team_stream_record_post_edit AFTER UPDATE OF revision ON team_stream_posts
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO team_stream_post_edit_receipts (team_id, post_id, operation_id, input_digest, revision, edited_at)
  VALUES (NEW.team_id, NEW.id, NEW.edit_operation_id, NEW.edit_digest, NEW.revision, NEW.edited_at);
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, event_type, created_at)
  SELECT 'bulletin:correction:' || CASE
      WHEN COALESCE(json_extract(NEW.event_json, '$.sequence'), 0) > COALESCE(json_extract(OLD.event_json, '$.sequence'), 0)
      THEN CASE WHEN json_extract(NEW.event_json, '$.status') = 'canceled' THEN 'event-canceled:' ELSE 'event-updated:' END
      ELSE ''
    END || NEW.team_id || ':' || NEW.id || ':' || NEW.edit_operation_id,
    NEW.team_id, NEW.id, 'post', NEW.edited_at
  WHERE NEW.post_to_bulletin = 1 AND NEW.edit_notify_team = 1;
END;
