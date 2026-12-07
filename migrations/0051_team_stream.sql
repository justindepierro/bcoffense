-- Team Stream starts independently of legacy announcements and play threads.
-- A NULL season is the team's pre-season workspace. A UUID cannot be reused
-- for a different post within the same team, including after season rollover.
CREATE TABLE team_stream_posts (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  season_id TEXT,
  id TEXT NOT NULL,
  author_key TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) <= 2000),
  play_ids_json TEXT NOT NULL CHECK (json_valid(play_ids_json) AND json_type(play_ids_json) = 'array' AND json_array_length(play_ids_json) <= 8),
  mentions_json TEXT NOT NULL CHECK (json_valid(mentions_json) AND json_type(mentions_json) = 'array' AND json_array_length(mentions_json) <= 12),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, id),
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id),
  CHECK (length(trim(body)) > 0 OR json_array_length(play_ids_json) > 0)
);

CREATE INDEX idx_team_stream_posts_recent
  ON team_stream_posts(team_id, season_id, created_at DESC, id DESC);
