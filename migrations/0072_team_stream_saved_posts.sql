CREATE TABLE team_stream_saved_posts (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, post_id, actor_key),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_team_stream_saved_posts_recent
  ON team_stream_saved_posts (team_id, actor_key, saved_at DESC, post_id DESC);
