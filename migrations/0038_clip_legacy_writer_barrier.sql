-- KV remains the live clip authority. This barrier only coordinates writers;
-- it does not prove KV visibility, completeness, or ownership.
CREATE TABLE IF NOT EXISTS team_clip_legacy_write_controls (
  team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('open', 'draining', 'frozen'))
);

INSERT OR IGNORE INTO team_clip_legacy_write_controls(team_id, state)
SELECT id, 'open' FROM teams;

CREATE TRIGGER IF NOT EXISTS clip_legacy_control_for_new_team
AFTER INSERT ON teams
BEGIN
  INSERT INTO team_clip_legacy_write_controls(team_id, state) VALUES (NEW.id, 'open');
END;

CREATE TABLE IF NOT EXISTS team_clip_legacy_writers (
  team_id TEXT NOT NULL REFERENCES team_clip_legacy_write_controls(team_id) ON DELETE CASCADE,
  write_id TEXT NOT NULL CHECK (length(trim(write_id)) > 0),
  operation TEXT NOT NULL CHECK (operation IN ('upload', 'delete', 'migrate-play', 'migrate-signal')),
  started_at INTEGER NOT NULL CHECK (started_at >= 0),
  PRIMARY KEY (team_id, write_id)
);

CREATE TRIGGER IF NOT EXISTS clip_legacy_writer_admission
BEFORE INSERT ON team_clip_legacy_writers
WHEN NOT EXISTS (
  SELECT 1 FROM team_clip_legacy_write_controls WHERE team_id = NEW.team_id AND state = 'open'
) OR EXISTS (
  SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'Legacy clip writes are not open');
END;

CREATE TRIGGER IF NOT EXISTS clip_legacy_control_duplicate
BEFORE INSERT ON team_clip_legacy_write_controls
WHEN NEW.state <> 'open'
  OR EXISTS (SELECT 1 FROM team_clip_legacy_write_controls WHERE team_id = NEW.team_id)
BEGIN
  SELECT RAISE(ABORT, 'Clip write control must start open and be unique');
END;

CREATE TRIGGER IF NOT EXISTS clip_legacy_control_delete
BEFORE DELETE ON team_clip_legacy_write_controls
WHEN EXISTS (SELECT 1 FROM teams WHERE id = OLD.team_id)
BEGIN
  SELECT RAISE(ABORT, 'Clip write control cannot be deleted while the team exists');
END;

CREATE TRIGGER IF NOT EXISTS clip_legacy_writer_immutable
BEFORE UPDATE ON team_clip_legacy_writers
BEGIN
  SELECT RAISE(ABORT, 'Clip writer registrations are immutable');
END;

CREATE TRIGGER IF NOT EXISTS clip_legacy_first_season_insert
BEFORE INSERT ON team_seasons
WHEN NEW.archived_at IS NULL
  AND EXISTS (SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id)
BEGIN
  SELECT RAISE(ABORT, 'Legacy clip writers have not been drained');
END;

CREATE TRIGGER IF NOT EXISTS clip_legacy_first_season_update
BEFORE UPDATE OF archived_at ON team_seasons
WHEN NEW.archived_at IS NULL
  AND EXISTS (SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id)
BEGIN
  SELECT RAISE(ABORT, 'Legacy clip writers have not been drained');
END;

CREATE TRIGGER IF NOT EXISTS clip_legacy_control_transition
BEFORE UPDATE ON team_clip_legacy_write_controls
WHEN NEW.team_id IS NOT OLD.team_id
  OR NOT (
    NEW.state = OLD.state
    OR (OLD.state = 'open' AND NEW.state = 'draining')
    OR (OLD.state = 'draining' AND NEW.state = 'frozen'
      AND NOT EXISTS (SELECT 1 FROM team_clip_legacy_writers WHERE team_id = OLD.team_id))
  )
BEGIN
  SELECT RAISE(ABORT, 'Clip write control transition is unsafe');
END;

CREATE TRIGGER IF NOT EXISTS season_transition_clip_writers_drained
BEFORE INSERT ON team_season_transitions
WHEN NOT EXISTS (
  SELECT 1 FROM team_clip_legacy_write_controls WHERE team_id = NEW.team_id AND state = 'frozen'
) OR EXISTS (
  SELECT 1 FROM team_clip_legacy_writers WHERE team_id = NEW.team_id
)
BEGIN
  SELECT RAISE(ABORT, 'Legacy clip writers have not been drained');
END;
