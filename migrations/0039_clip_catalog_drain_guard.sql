-- Draining is necessary but not sufficient for a trustworthy catalog:
-- KV visibility, completeness, and media ownership still require review.
CREATE TRIGGER IF NOT EXISTS clip_catalog_ready_requires_drain_insert
BEFORE INSERT ON team_clip_catalogs
WHEN NEW.status = 'ready' AND (
  NOT EXISTS (
    SELECT 1 FROM team_clip_legacy_write_controls
    WHERE team_id = NEW.team_id AND state = 'frozen'
  ) OR EXISTS (
    SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Clip catalog requires drained legacy writers');
END;

CREATE TRIGGER IF NOT EXISTS clip_catalog_ready_requires_drain_update
BEFORE UPDATE ON team_clip_catalogs
WHEN NEW.status = 'ready' AND (
  NOT EXISTS (
    SELECT 1 FROM team_clip_legacy_write_controls
    WHERE team_id = NEW.team_id AND state = 'frozen'
  ) OR EXISTS (
    SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Clip catalog requires drained legacy writers');
END;

CREATE TRIGGER IF NOT EXISTS clip_catalog_commit_requires_drain
BEFORE INSERT ON team_clip_manifest_commits
WHEN NOT EXISTS (
  SELECT 1 FROM team_clip_legacy_write_controls
  WHERE team_id = NEW.team_id AND state = 'frozen'
) OR EXISTS (
  SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id
)
BEGIN
  SELECT RAISE(ABORT, 'Clip catalog requires drained legacy writers');
END;
