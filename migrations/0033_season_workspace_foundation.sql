-- Season records retain a reference to an immutable workspace/release pair.
-- This table does not archive player history or start/reset a season by itself.
CREATE TABLE IF NOT EXISTS team_seasons (
  team_id                 TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  season_id               TEXT NOT NULL CHECK (length(trim(season_id)) > 0),
  name                    TEXT NOT NULL CHECK (length(trim(name)) > 0),
  created_at              INTEGER NOT NULL DEFAULT (unixepoch()),
  archived_at             INTEGER,
  workspace_revision      TEXT,
  player_release_revision TEXT,
  PRIMARY KEY (team_id, season_id),
  CHECK (
    (archived_at IS NULL AND workspace_revision IS NULL AND player_release_revision IS NULL)
    OR
    (archived_at IS NOT NULL AND workspace_revision IS NOT NULL AND player_release_revision IS NOT NULL)
  ),
  FOREIGN KEY (team_id, workspace_revision, player_release_revision)
    REFERENCES team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_team_seasons_one_active
  ON team_seasons(team_id) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_team_seasons_archived
  ON team_seasons(team_id, archived_at DESC) WHERE archived_at IS NOT NULL;
