-- Keep player media authorization alongside the immutable release metadata.
-- New indexes are inserted before the head moves in the same D1 batch.
CREATE TABLE IF NOT EXISTS team_player_release_media_index (
  team_id          TEXT NOT NULL,
  release_revision TEXT NOT NULL,
  part             INTEGER NOT NULL CHECK (part >= 0),
  part_count       INTEGER NOT NULL CHECK (part < part_count),
  kind             TEXT NOT NULL CHECK (kind IN ('diagramMediaIds', 'clipSigs')),
  ids_json         TEXT NOT NULL CHECK (json_valid(ids_json) AND json_type(ids_json) = 'array'),
  content_hash     TEXT CHECK (content_hash IS NULL OR (part = 0 AND length(content_hash) = 64)),
  inner_revision   TEXT CHECK (inner_revision IS NULL OR (part = 0 AND length(inner_revision) = 64)),
  PRIMARY KEY (team_id, release_revision, part),
  FOREIGN KEY (team_id, release_revision)
    REFERENCES team_player_release_revisions(team_id, revision) ON DELETE CASCADE
);
