-- The first live season starts a new D1 video catalog. Legacy KV references
-- and R2 objects remain recovery evidence, not a certified media snapshot.
-- The cutover and its season transition must commit in the same transaction.
CREATE TABLE IF NOT EXISTS team_season_legacy_media_retention (
  team_id TEXT PRIMARY KEY REFERENCES teams(id),
  transition_id TEXT NOT NULL,
  source_season_id TEXT NOT NULL,
  workspace_revision TEXT NOT NULL,
  player_release_revision TEXT NOT NULL,
  catalog_epoch TEXT NOT NULL,
  policy TEXT NOT NULL CHECK (policy = 'preserve-and-reattach'),
  retained_at INTEGER NOT NULL CHECK (retained_at >= 0),
  FOREIGN KEY (team_id, transition_id)
    REFERENCES team_season_transitions(team_id, transition_id)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (team_id, source_season_id)
    REFERENCES team_seasons(team_id, season_id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE TRIGGER IF NOT EXISTS season_legacy_media_retention_validate
BEFORE INSERT ON team_season_legacy_media_retention
BEGIN
  SELECT RAISE(ABORT, 'Legacy media retention requires the unchanged first-season workspace')
  WHERE EXISTS (SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id)
    OR EXISTS (SELECT 1 FROM team_clip_catalogs WHERE team_id = NEW.team_id)
    OR NOT EXISTS (
      SELECT 1 FROM team_workspace_current
      WHERE team_id = NEW.team_id AND workspace_revision = NEW.workspace_revision
        AND player_release_revision = NEW.player_release_revision
    )
    OR NOT EXISTS (
      SELECT 1 FROM team_player_release_current
      WHERE team_id = NEW.team_id AND workspace_revision = NEW.workspace_revision
        AND player_release_revision = NEW.player_release_revision
    );
  SELECT RAISE(ABORT, 'Legacy video writes are still in progress')
  WHERE EXISTS (SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id)
    OR NOT EXISTS (
      SELECT 1 FROM team_clip_legacy_write_controls WHERE team_id = NEW.team_id AND state = 'open'
    );
END;

CREATE TRIGGER IF NOT EXISTS season_legacy_media_retention_cutover
AFTER INSERT ON team_season_legacy_media_retention
BEGIN
  UPDATE team_clip_legacy_write_controls SET state = 'draining' WHERE team_id = NEW.team_id;
  UPDATE team_clip_legacy_write_controls SET state = 'frozen' WHERE team_id = NEW.team_id;
  INSERT INTO team_clip_catalogs(team_id, epoch, status)
  VALUES (NEW.team_id, NEW.catalog_epoch, 'ready');
END;

CREATE TRIGGER IF NOT EXISTS season_legacy_media_retention_immutable_update
BEFORE UPDATE ON team_season_legacy_media_retention
BEGIN
  SELECT RAISE(ABORT, 'Legacy media retention evidence is immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_legacy_media_retention_immutable_delete
BEFORE DELETE ON team_season_legacy_media_retention
BEGIN
  SELECT RAISE(ABORT, 'Legacy media retention evidence is immutable');
END;
