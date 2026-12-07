ALTER TABLE teams ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'America/New_York';

CREATE TABLE team_stream_scheduled_posts (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  season_id TEXT,
  id TEXT NOT NULL,
  author_user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  payload_json TEXT CHECK (payload_json IS NULL OR (json_valid(payload_json) AND json_type(payload_json) = 'object')),
  preview_text TEXT NOT NULL,
  notify_team INTEGER NOT NULL CHECK (notify_team IN (0, 1)),
  time_zone TEXT NOT NULL,
  publish_at INTEGER NOT NULL CHECK (publish_at > 0),
  retry_at INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'blocked', 'published', 'canceled')),
  error_code TEXT,
  creation_digest TEXT NOT NULL,
  PRIMARY KEY (team_id, id),
  CHECK ((status IN ('scheduled', 'blocked')) = (payload_json IS NOT NULL))
);

CREATE INDEX idx_team_stream_scheduled_due
  ON team_stream_scheduled_posts(publish_at, retry_at, team_id, id)
  WHERE status = 'scheduled';

CREATE INDEX idx_team_stream_scheduled_queue
  ON team_stream_scheduled_posts(team_id, season_id, publish_at, id)
  WHERE status IN ('scheduled', 'blocked');

-- Keep the receipt and the normal feed insert in the same transaction. The
-- scheduled publisher fences that insert on the queue row and its revision.
CREATE TRIGGER team_stream_record_scheduled_publish
AFTER INSERT ON team_stream_posts
WHEN EXISTS (
  SELECT 1 FROM team_stream_scheduled_posts scheduled
  WHERE scheduled.team_id = NEW.team_id AND scheduled.id = NEW.id
    AND scheduled.season_id IS NEW.season_id AND scheduled.status = 'scheduled'
    AND NEW.author_key = 'account:' || scheduled.author_user_id
    AND scheduled.publish_at <= unixepoch()
)
BEGIN
  UPDATE team_stream_scheduled_posts
  SET status = 'published', payload_json = NULL, error_code = NULL
  WHERE team_id = NEW.team_id AND id = NEW.id;
END;
