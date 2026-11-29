-- Internal only: a receipt records confirmation, not ownership or authorization.
CREATE TABLE team_season_reviewed_clip_copies (
  team_id TEXT NOT NULL REFERENCES teams(id),
  write_id TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (length(request_hash) = 64 AND request_hash NOT GLOB '*[^0-9a-f]*'),
  season_id TEXT NOT NULL,
  workspace_revision TEXT NOT NULL,
  media_id TEXT NOT NULL,
  catalog_epoch TEXT NOT NULL,
  expected_revision TEXT,
  source_season_id TEXT NOT NULL,
  source_workspace_revision TEXT NOT NULL,
  source_index INTEGER NOT NULL CHECK (source_index >= 0),
  source_id TEXT NOT NULL,
  source_media_id TEXT NOT NULL,
  source_manifest_revision TEXT NOT NULL,
  source_manifest_checksum TEXT NOT NULL,
  source_clip_id TEXT NOT NULL,
  source_checksum TEXT NOT NULL,
  clip_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  manifest_checksum TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  reviewed_by TEXT NOT NULL,
  committed_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, write_id),
  FOREIGN KEY (team_id, source_season_id, source_media_id)
    REFERENCES team_season_clip_manifests(team_id, season_id, sig)
);

CREATE TRIGGER season_reviewed_clip_copy_validate
BEFORE INSERT ON team_season_reviewed_clip_copies
BEGIN
  SELECT RAISE(ABORT, 'Archived video review changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_seasons AS source
    JOIN team_season_clip_manifests AS archived
      ON archived.team_id = source.team_id AND archived.season_id = source.season_id
    JOIN team_clip_manifest_commits AS manifest
      ON manifest.team_id = archived.team_id AND manifest.sig = archived.sig
      AND manifest.revision = archived.revision
    WHERE source.team_id = NEW.team_id AND source.season_id = NEW.source_season_id
      AND source.archived_at IS NOT NULL AND source.workspace_revision = NEW.source_workspace_revision
      AND archived.sig = NEW.source_media_id AND archived.revision = NEW.source_manifest_revision
      AND manifest.checksum = NEW.source_manifest_checksum
  );
  SELECT RAISE(ABORT, 'Reviewed video target changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_seasons AS current
    JOIN team_workspace_current AS workspace ON workspace.team_id = current.team_id
    JOIN team_clip_catalogs AS catalog ON catalog.team_id = current.team_id
    WHERE current.team_id = NEW.team_id AND current.season_id = NEW.season_id
      AND current.archived_at IS NULL AND workspace.workspace_revision = NEW.workspace_revision
      AND catalog.epoch = NEW.catalog_epoch AND catalog.status = 'ready'
  );
END;

CREATE TRIGGER season_reviewed_clip_copy_commit
AFTER INSERT ON team_season_reviewed_clip_copies
BEGIN
  INSERT INTO team_clip_manifest_commits (
    team_id, sig, revision, expected_revision, catalog_epoch, expected_season_id,
    manifest_json, checksum, committed_at
  ) VALUES (
    NEW.team_id, NEW.media_id, NEW.write_id, NEW.expected_revision, NEW.catalog_epoch, NEW.season_id,
    NEW.manifest_json, NEW.manifest_checksum, NEW.committed_at
  );
END;

CREATE TRIGGER season_reviewed_clip_copy_immutable_update
BEFORE UPDATE ON team_season_reviewed_clip_copies
BEGIN
  SELECT RAISE(ABORT, 'Reviewed video copy receipt is immutable');
END;

CREATE TRIGGER season_reviewed_clip_copy_immutable_delete
BEFORE DELETE ON team_season_reviewed_clip_copies
BEGIN
  SELECT RAISE(ABORT, 'Reviewed video copy receipt is immutable');
END;
