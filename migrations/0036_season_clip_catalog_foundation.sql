-- Internal foundation only: no route reads or writes this catalog yet.
-- A team may be marked ready only after a separately verified cutover has
-- fenced every KV writer and reconciled all manifests and media ownership.
CREATE TABLE IF NOT EXISTS team_clip_catalogs (
  team_id TEXT PRIMARY KEY REFERENCES teams(id),
  epoch TEXT NOT NULL CHECK (length(trim(epoch)) > 0),
  status TEXT NOT NULL CHECK (status IN ('building', 'ready')),
  UNIQUE (team_id, epoch)
);

-- Each receipt is an immutable manifest version. Its checksum and contents
-- must be verified by the eventual writer; neither proves media ownership.
CREATE TABLE IF NOT EXISTS team_clip_manifest_commits (
  team_id TEXT NOT NULL,
  sig TEXT NOT NULL CHECK (length(sig) BETWEEN 1 AND 400 AND sig = trim(sig)),
  revision TEXT NOT NULL CHECK (length(trim(revision)) > 0),
  expected_revision TEXT,
  catalog_epoch TEXT NOT NULL,
  expected_season_id TEXT,
  manifest_json TEXT NOT NULL CHECK (
    CASE WHEN json_valid(manifest_json)
      THEN json_type(manifest_json) = 'array' AND json_array_length(manifest_json) <= 3
      ELSE 0 END
  ),
  checksum TEXT NOT NULL CHECK (length(checksum) = 64 AND checksum NOT GLOB '*[^0-9a-f]*'),
  committed_at INTEGER NOT NULL CHECK (committed_at >= 0),
  PRIMARY KEY (team_id, sig, revision),
  FOREIGN KEY (team_id, catalog_epoch) REFERENCES team_clip_catalogs(team_id, epoch)
);

CREATE TABLE IF NOT EXISTS team_clip_manifest_current (
  team_id TEXT NOT NULL,
  sig TEXT NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY (team_id, sig),
  FOREIGN KEY (team_id, sig, revision)
    REFERENCES team_clip_manifest_commits(team_id, sig, revision)
);

CREATE TRIGGER IF NOT EXISTS clip_manifest_commit_validate
BEFORE INSERT ON team_clip_manifest_commits
BEGIN
  SELECT RAISE(ABORT, 'Clip manifest versions are immutable')
  WHERE EXISTS (
    SELECT 1 FROM team_clip_manifest_commits
    WHERE team_id = NEW.team_id AND sig = NEW.sig AND revision = NEW.revision
  );
  SELECT RAISE(ABORT, 'Clip catalog epoch changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_clip_catalogs
    WHERE team_id = NEW.team_id AND epoch = NEW.catalog_epoch
  );
  SELECT RAISE(ABORT, 'Clip manifest season changed')
  WHERE NEW.expected_season_id IS NOT (
    SELECT season_id FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL
  );
  SELECT RAISE(ABORT, 'Clip manifest revision changed')
  WHERE NOT (
    (NEW.expected_revision IS NULL AND NOT EXISTS (
      SELECT 1 FROM team_clip_manifest_current WHERE team_id = NEW.team_id AND sig = NEW.sig
    )) OR
    (NEW.expected_revision IS NOT NULL AND EXISTS (
      SELECT 1 FROM team_clip_manifest_current
      WHERE team_id = NEW.team_id AND sig = NEW.sig AND revision = NEW.expected_revision
    ))
  );
END;

CREATE TRIGGER IF NOT EXISTS clip_manifest_commit_apply
AFTER INSERT ON team_clip_manifest_commits
BEGIN
  INSERT INTO team_clip_manifest_current(team_id, sig, revision)
  VALUES (NEW.team_id, NEW.sig, NEW.revision)
  ON CONFLICT(team_id, sig) DO UPDATE SET revision = excluded.revision;
END;

CREATE TRIGGER IF NOT EXISTS clip_manifest_commit_immutable_update
BEFORE UPDATE ON team_clip_manifest_commits
BEGIN
  SELECT RAISE(ABORT, 'Clip manifest versions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS clip_manifest_commit_immutable_delete
BEFORE DELETE ON team_clip_manifest_commits
BEGIN
  SELECT RAISE(ABORT, 'Clip manifest versions are immutable');
END;

CREATE TABLE IF NOT EXISTS team_season_clip_snapshots (
  team_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  transition_id TEXT NOT NULL,
  catalog_epoch TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, season_id),
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (team_id, transition_id) REFERENCES team_season_transitions(team_id, transition_id),
  FOREIGN KEY (team_id, catalog_epoch) REFERENCES team_clip_catalogs(team_id, epoch)
);

CREATE TABLE IF NOT EXISTS team_season_clip_manifests (
  team_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  sig TEXT NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY (team_id, season_id, sig),
  FOREIGN KEY (team_id, season_id)
    REFERENCES team_season_clip_snapshots(team_id, season_id)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (team_id, sig, revision)
    REFERENCES team_clip_manifest_commits(team_id, sig, revision)
);

CREATE TRIGGER IF NOT EXISTS season_clip_snapshot_immutable_insert
BEFORE INSERT ON team_season_clip_snapshots
WHEN EXISTS (
  SELECT 1 FROM team_season_clip_snapshots
  WHERE team_id = NEW.team_id AND season_id = NEW.season_id
)
BEGIN
  SELECT RAISE(ABORT, 'Season clip snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_clip_manifest_immutable_insert
BEFORE INSERT ON team_season_clip_manifests
WHEN EXISTS (
  SELECT 1 FROM team_season_clip_snapshots
  WHERE team_id = NEW.team_id AND season_id = NEW.season_id
)
BEGIN
  SELECT RAISE(ABORT, 'Season clip snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_clip_snapshot_immutable_update
BEFORE UPDATE ON team_season_clip_snapshots
BEGIN
  SELECT RAISE(ABORT, 'Season clip snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_clip_snapshot_immutable_delete
BEFORE DELETE ON team_season_clip_snapshots
BEGIN
  SELECT RAISE(ABORT, 'Season clip snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_clip_manifest_immutable_update
BEFORE UPDATE ON team_season_clip_manifests
BEGIN
  SELECT RAISE(ABORT, 'Season clip snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_clip_manifest_immutable_delete
BEFORE DELETE ON team_season_clip_manifests
BEGIN
  SELECT RAISE(ABORT, 'Season clip snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_transition_clip_catalog_validate
BEFORE INSERT ON team_season_transitions
BEGIN
  SELECT RAISE(ABORT, 'Season transition clip catalog is not ready')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_clip_catalogs WHERE team_id = NEW.team_id AND status = 'ready'
  );
END;

-- This and the existing transition trigger execute in one SQLite statement.
-- The deferred season foreign key makes trigger execution order irrelevant.
CREATE TRIGGER IF NOT EXISTS season_transition_clip_snapshot
AFTER INSERT ON team_season_transitions
BEGIN
  INSERT INTO team_season_clip_manifests(team_id, season_id, sig, revision)
  SELECT team_id, NEW.previous_season_id, sig, revision
  FROM team_clip_manifest_current WHERE team_id = NEW.team_id;

  INSERT INTO team_season_clip_snapshots(team_id, season_id, transition_id, catalog_epoch, captured_at)
  SELECT NEW.team_id, NEW.previous_season_id, NEW.transition_id, epoch, NEW.transitioned_at
  FROM team_clip_catalogs WHERE team_id = NEW.team_id AND status = 'ready';
END;
