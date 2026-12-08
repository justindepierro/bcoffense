CREATE TABLE team_stream_reminders (
  id TEXT NOT NULL PRIMARY KEY,
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('event', 'rsvp', 'review')),
  send_at INTEGER NOT NULL CHECK (send_at > 0),
  deadline_at INTEGER NOT NULL CHECK (deadline_at > send_at),
  time_zone TEXT NOT NULL,
  target_revision INTEGER NOT NULL CHECK (target_revision >= 0),
  target_date TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'dispatched', 'canceled')),
  retry_at INTEGER NOT NULL DEFAULT 0,
  review_play_ids_json TEXT CHECK (review_play_ids_json IS NULL OR (
    json_valid(review_play_ids_json) AND json_type(review_play_ids_json) = 'array'
  )),
  release_revision TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  processed_at INTEGER,
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE,
  CHECK ((kind = 'review') = (target_date IS NOT NULL))
);

CREATE INDEX idx_team_stream_reminders_due
  ON team_stream_reminders(send_at, retry_at, id)
  WHERE status = 'scheduled';

CREATE UNIQUE INDEX idx_team_stream_reminders_active_kind
  ON team_stream_reminders(team_id, post_id, kind)
  WHERE status = 'scheduled';

CREATE INDEX idx_team_stream_reminders_post
  ON team_stream_reminders(team_id, post_id, created_at DESC, id);

-- Cancel in the same write that changes the post. Dispatched recipients still
-- waiting for push delivery also need to become ineligible immediately.
CREATE TRIGGER team_stream_cancel_obsolete_reminders
AFTER UPDATE OF event_json, play_review_json, withdrawn_at ON team_stream_posts
WHEN NEW.event_json IS NOT OLD.event_json
  OR NEW.play_review_json IS NOT OLD.play_review_json
  OR NEW.withdrawn_at IS NOT OLD.withdrawn_at
BEGIN
  UPDATE team_stream_reminders
  SET status = 'canceled', processed_at = COALESCE(processed_at, unixepoch())
  WHERE team_id = NEW.team_id AND post_id = NEW.id AND status IN ('scheduled', 'dispatched')
    AND (
      NEW.withdrawn_at IS NOT NULL
      OR (kind IN ('event', 'rsvp') AND (
        NEW.event_json IS NULL
        OR json_extract(NEW.event_json, '$.status') = 'canceled'
        OR COALESCE(json_extract(NEW.event_json, '$.sequence'), 0) IS NOT target_revision
      ))
      OR (kind = 'review' AND (
        json_extract(NEW.play_review_json, '$.version') IS NOT target_revision
        OR json_extract(NEW.play_review_json, '$.dueDate') IS NOT target_date
      ))
    );
END;
