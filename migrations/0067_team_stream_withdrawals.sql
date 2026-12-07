ALTER TABLE team_stream_posts ADD COLUMN withdrawn_at INTEGER;
ALTER TABLE team_stream_posts ADD COLUMN visibility_revision INTEGER NOT NULL DEFAULT 0
  CHECK (visibility_revision >= 0);

CREATE INDEX idx_team_stream_withdrawn_recent
  ON team_stream_posts(team_id, season_id, withdrawn_at DESC, id DESC)
  WHERE withdrawn_at IS NOT NULL;

CREATE TRIGGER team_stream_unpin_withdrawn
AFTER UPDATE OF withdrawn_at ON team_stream_posts
WHEN OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL
BEGIN
  UPDATE team_stream_pins SET post_id = NULL, revision = revision + 1
    WHERE team_id = NEW.team_id AND season_id IS NEW.season_id AND post_id = NEW.id;
END;
