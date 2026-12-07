ALTER TABLE team_stream_posts
  ADD COLUMN requires_acknowledgment INTEGER NOT NULL DEFAULT 0 CHECK (requires_acknowledgment IN (0, 1));

CREATE TABLE team_stream_post_acknowledgments (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_revision INTEGER NOT NULL CHECK (post_revision >= 0),
  acknowledged_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, post_id, player_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);
