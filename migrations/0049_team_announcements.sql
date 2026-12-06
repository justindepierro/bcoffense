CREATE TABLE IF NOT EXISTS team_announcements (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, id)
);

CREATE INDEX IF NOT EXISTS idx_team_announcements_pending
  ON team_announcements (retry_at, created_at) WHERE processed_at IS NULL;
