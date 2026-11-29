-- Internal copy receipt. The caller must authenticate and obtain explicit
-- human confirmation; the database preserves the evidence, not ownership.
CREATE TABLE team_season_reviewed_diagram_copies (
  team_id TEXT NOT NULL REFERENCES teams(id),
  write_id TEXT NOT NULL CHECK (length(trim(write_id)) > 0),
  season_id TEXT NOT NULL,
  workspace_revision TEXT NOT NULL,
  media_id TEXT NOT NULL,
  source_season_id TEXT NOT NULL,
  source_workspace_revision TEXT NOT NULL,
  source_index INTEGER NOT NULL CHECK (source_index >= 0),
  source_id TEXT NOT NULL,
  source_media_id TEXT NOT NULL,
  source_version TEXT NOT NULL,
  source_checksum TEXT NOT NULL,
  version TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0),
  content_type TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  reviewed_by TEXT NOT NULL,
  PRIMARY KEY (team_id, write_id),
  FOREIGN KEY (team_id, source_season_id, source_media_id)
    REFERENCES team_season_diagrams(team_id, season_id, media_id)
);

CREATE TRIGGER season_reviewed_diagram_copy_validate
BEFORE INSERT ON team_season_reviewed_diagram_copies
BEGIN
  SELECT RAISE(ABORT, 'Reviewed diagram copy receipt is immutable')
  WHERE EXISTS (
    SELECT 1 FROM team_season_reviewed_diagram_copies
    WHERE team_id = NEW.team_id AND write_id = NEW.write_id
  );
  SELECT RAISE(ABORT, 'Archived diagram review changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_seasons AS source
    JOIN team_season_diagrams AS diagram
      ON diagram.team_id = source.team_id AND diagram.season_id = source.season_id
    WHERE source.team_id = NEW.team_id AND source.season_id = NEW.source_season_id
      AND source.archived_at IS NOT NULL AND source.workspace_revision = NEW.source_workspace_revision
      AND diagram.media_id = NEW.source_media_id AND diagram.version = NEW.source_version
      AND lower(diagram.checksum) = NEW.source_checksum AND diagram.size = NEW.size
      AND diagram.content_type = NEW.content_type
  );
END;

CREATE TRIGGER season_reviewed_diagram_copy_commit
AFTER INSERT ON team_season_reviewed_diagram_copies
BEGIN
  INSERT INTO team_season_diagram_writes (
    team_id, write_id, season_id, workspace_revision, media_id, operation, expected_version,
    version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
  ) VALUES (
    NEW.team_id, NEW.write_id, NEW.season_id, NEW.workspace_revision, NEW.media_id, 'put', NULL,
    NEW.version, NEW.r2_key, NEW.size, NEW.content_type, NEW.source_checksum, NEW.reviewed_at, NEW.reviewed_by
  );
END;

CREATE TRIGGER season_reviewed_diagram_copy_immutable_update
BEFORE UPDATE ON team_season_reviewed_diagram_copies
BEGIN
  SELECT RAISE(ABORT, 'Reviewed diagram copy receipt is immutable');
END;

CREATE TRIGGER season_reviewed_diagram_copy_immutable_delete
BEFORE DELETE ON team_season_reviewed_diagram_copies
BEGIN
  SELECT RAISE(ABORT, 'Reviewed diagram copy receipt is immutable');
END;
