-- Repair schema drift from 0037. Production recorded 0037 as applied while
-- team_season_diagram_writes kept an earlier shape without workspace_revision
-- (CREATE TABLE IF NOT EXISTS was a no-op), so every season diagram commit
-- failed with "no column named workspace_revision". Receipts are immutable and
-- the drifted table could never accept one, so it must be empty; refuse to run
-- otherwise rather than discard write history.
CREATE TABLE _repair_0044_empty_receipts (
  receipts INTEGER NOT NULL CHECK (receipts = 0)
);
INSERT INTO _repair_0044_empty_receipts SELECT COUNT(*) FROM team_season_diagram_writes;
INSERT INTO _repair_0044_empty_receipts SELECT COUNT(*) FROM team_season_diagram_write_guard;
DROP TABLE _repair_0044_empty_receipts;

DROP TABLE team_season_diagram_writes;

CREATE TABLE team_season_diagram_writes (
  team_id TEXT NOT NULL REFERENCES teams(id),
  write_id TEXT NOT NULL CHECK (length(trim(write_id)) > 0),
  season_id TEXT NOT NULL CHECK (length(trim(season_id)) > 0),
  workspace_revision TEXT NOT NULL CHECK (length(trim(workspace_revision)) > 0),
  media_id TEXT NOT NULL CHECK (length(trim(media_id)) > 0),
  operation TEXT NOT NULL CHECK (operation IN ('put', 'delete')),
  expected_version TEXT,
  version TEXT,
  r2_key TEXT,
  size INTEGER,
  content_type TEXT,
  checksum TEXT,
  uploaded_at TEXT,
  uploaded_by TEXT,
  PRIMARY KEY (team_id, write_id),
  CHECK (expected_version IS NULL OR length(trim(expected_version)) > 0),
  CHECK (
    (operation = 'put' AND version IS NOT NULL AND length(trim(version)) > 0
      AND r2_key IS NOT NULL AND size IS NOT NULL AND content_type IS NOT NULL
      AND checksum IS NOT NULL AND uploaded_at IS NOT NULL AND uploaded_by IS NOT NULL)
    OR
    (operation = 'delete' AND expected_version IS NOT NULL AND version IS NULL
      AND r2_key IS NULL AND size IS NULL AND content_type IS NULL
      AND checksum IS NULL AND uploaded_at IS NULL AND uploaded_by IS NULL)
  )
);

CREATE TRIGGER season_diagram_write_validate
BEFORE INSERT ON team_season_diagram_writes
BEGIN
  SELECT RAISE(ABORT, 'Season diagram write receipt is immutable')
  WHERE EXISTS (
    SELECT 1 FROM team_season_diagram_writes
    WHERE team_id = NEW.team_id AND write_id = NEW.write_id
  );
  SELECT RAISE(ABORT, 'Diagram season changed')
  WHERE NEW.season_id IS NOT (
    SELECT season_id FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL
  );
  SELECT RAISE(ABORT, 'Diagram workspace changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_workspace_current
    WHERE team_id = NEW.team_id AND workspace_revision = NEW.workspace_revision
  );
  SELECT RAISE(ABORT, 'Diagram version changed')
  WHERE NEW.expected_version IS NOT (
    SELECT version FROM team_media_manifests
    WHERE team_id = NEW.team_id AND media_id = NEW.media_id AND kind = 'diagram'
  );
END;

CREATE TRIGGER season_diagram_write_commit
AFTER INSERT ON team_season_diagram_writes
BEGIN
  INSERT INTO team_season_diagram_write_guard(team_id, write_id)
  VALUES (NEW.team_id, NEW.write_id);

  INSERT INTO team_media_manifests(
    team_id, media_id, kind, version, r2_key, size, content_type, checksum, uploaded_at, uploaded_by
  )
  SELECT NEW.team_id, NEW.media_id, 'diagram', NEW.version, NEW.r2_key,
    NEW.size, NEW.content_type, NEW.checksum, NEW.uploaded_at, NEW.uploaded_by
  WHERE NEW.operation = 'put' AND NEW.expected_version IS NULL;

  UPDATE team_media_manifests
  SET version = NEW.version, r2_key = NEW.r2_key, size = NEW.size,
    content_type = NEW.content_type, checksum = NEW.checksum,
    uploaded_at = NEW.uploaded_at, uploaded_by = NEW.uploaded_by
  WHERE NEW.operation = 'put' AND team_id = NEW.team_id
    AND media_id = NEW.media_id AND kind = 'diagram' AND version = NEW.expected_version;

  DELETE FROM team_media_manifests
  WHERE NEW.operation = 'delete' AND team_id = NEW.team_id
    AND media_id = NEW.media_id AND kind = 'diagram' AND version = NEW.expected_version;

  DELETE FROM team_season_diagram_write_guard WHERE team_id = NEW.team_id;
END;

CREATE TRIGGER season_diagram_write_immutable_update
BEFORE UPDATE ON team_season_diagram_writes
BEGIN
  SELECT RAISE(ABORT, 'Season diagram write receipt is immutable');
END;

CREATE TRIGGER season_diagram_write_immutable_delete
BEFORE DELETE ON team_season_diagram_writes
BEGIN
  SELECT RAISE(ABORT, 'Season diagram write receipt is immutable');
END;
