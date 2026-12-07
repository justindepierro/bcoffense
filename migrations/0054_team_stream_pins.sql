-- One mutable pin slot per team. Its revision also fences an unpinned slot
-- against delayed writes from another tab. An older season's slot is hidden.
CREATE TABLE team_stream_pins (
  team_id TEXT PRIMARY KEY NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  season_id TEXT,
  post_id TEXT,
  revision INTEGER NOT NULL CHECK (revision > 0),
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);
