-- Keep event alerts in the same transaction as the event change and receipt.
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
  WHERE NEW.edit_notify_team = 1;
END;
