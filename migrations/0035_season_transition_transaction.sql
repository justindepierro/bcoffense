-- Internal transaction primitive only. No route invokes this until the
-- transition also protects media, other season data, and unsynced devices.
-- Inserting a receipt executes every step in the same SQLite statement.
CREATE TABLE IF NOT EXISTS team_season_transitions (
  team_id                    TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  transition_id              TEXT NOT NULL CHECK (length(trim(transition_id)) > 0),
  previous_season_id         TEXT NOT NULL CHECK (length(trim(previous_season_id)) > 0),
  previous_season_name       TEXT NOT NULL CHECK (length(trim(previous_season_name)) > 0),
  next_season_id             TEXT NOT NULL CHECK (length(trim(next_season_id)) > 0),
  next_season_name           TEXT NOT NULL CHECK (length(trim(next_season_name)) > 0),
  previous_workspace_revision TEXT NOT NULL,
  previous_release_revision   TEXT NOT NULL,
  next_workspace_revision     TEXT NOT NULL,
  next_release_revision       TEXT NOT NULL,
  transitioned_at            INTEGER NOT NULL CHECK (transitioned_at >= 0),
  actor_id                   TEXT REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (team_id, transition_id),
  UNIQUE (team_id, next_season_id),
  CHECK (previous_season_id <> next_season_id),
  CHECK (previous_workspace_revision <> next_workspace_revision),
  FOREIGN KEY (team_id, previous_workspace_revision, previous_release_revision)
    REFERENCES team_workspace_release_commits(team_id, workspace_revision, player_release_revision),
  FOREIGN KEY (team_id, next_workspace_revision, next_release_revision)
    REFERENCES team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
);

-- A marker distinguishes a complete empty snapshot from an older archive for
-- which no snapshot was captured. Rows retain exact pointer evidence; binary
-- availability and canonical ownership still require verification.
CREATE TABLE IF NOT EXISTS team_season_diagram_snapshots (
  team_id       TEXT NOT NULL,
  season_id     TEXT NOT NULL,
  transition_id TEXT NOT NULL,
  captured_at   INTEGER NOT NULL,
  PRIMARY KEY (team_id, season_id),
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id),
  FOREIGN KEY (team_id, transition_id) REFERENCES team_season_transitions(team_id, transition_id)
);

CREATE TABLE IF NOT EXISTS team_season_diagrams (
  team_id      TEXT NOT NULL,
  season_id    TEXT NOT NULL,
  media_id     TEXT NOT NULL,
  version      TEXT NOT NULL,
  r2_key       TEXT NOT NULL,
  size         INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  checksum     TEXT NOT NULL,
  uploaded_at  TEXT NOT NULL,
  uploaded_by  TEXT NOT NULL,
  PRIMARY KEY (team_id, season_id, media_id),
  FOREIGN KEY (team_id, season_id)
    REFERENCES team_season_diagram_snapshots(team_id, season_id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_season_diagrams_retained_r2
  ON team_season_diagrams(team_id, r2_key);

-- A transition holds this guard only inside its atomic D1 statement. Until
-- season-aware writers exist, ordinary workspace writes fail closed.
CREATE TABLE IF NOT EXISTS team_season_workspace_transition_guard (
  team_id TEXT PRIMARY KEY,
  transition_id TEXT NOT NULL,
  FOREIGN KEY (team_id, transition_id)
    REFERENCES team_season_transitions(team_id, transition_id)
);

-- A write receipt proves both the season and the paired workspace heads.
-- Runtime callers must retain the season where their local edits originated.
CREATE TABLE IF NOT EXISTS team_season_workspace_writes (
  team_id TEXT NOT NULL REFERENCES teams(id),
  write_id TEXT NOT NULL CHECK (length(trim(write_id)) > 0),
  expected_season_id TEXT,
  previous_workspace_revision TEXT NOT NULL,
  previous_release_revision TEXT NOT NULL,
  next_workspace_revision TEXT NOT NULL,
  next_release_revision TEXT NOT NULL,
  written_at INTEGER NOT NULL CHECK (written_at >= 0),
  actor_id TEXT REFERENCES users(id),
  PRIMARY KEY (team_id, write_id),
  FOREIGN KEY (team_id, previous_workspace_revision, previous_release_revision)
    REFERENCES team_workspace_release_commits(team_id, workspace_revision, player_release_revision),
  FOREIGN KEY (team_id, next_workspace_revision, next_release_revision)
    REFERENCES team_workspace_release_commits(team_id, workspace_revision, player_release_revision)
);

CREATE TABLE IF NOT EXISTS team_season_workspace_write_guard (
  team_id TEXT PRIMARY KEY,
  write_id TEXT NOT NULL,
  FOREIGN KEY (team_id, write_id)
    REFERENCES team_season_workspace_writes(team_id, write_id)
);

CREATE TRIGGER IF NOT EXISTS season_workspace_insert_fence
BEFORE INSERT ON team_workspace_current
WHEN EXISTS (SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Season-aware workspace writes are not enabled');
END;

CREATE TRIGGER IF NOT EXISTS season_workspace_update_fence
BEFORE UPDATE ON team_workspace_current
WHEN EXISTS (SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM team_season_workspace_transition_guard AS guard
    JOIN team_season_transitions AS transition
      ON transition.team_id = guard.team_id AND transition.transition_id = guard.transition_id
    JOIN team_seasons AS season
      ON season.team_id = transition.team_id AND season.season_id = transition.next_season_id
        AND season.archived_at IS NULL
    WHERE guard.team_id = NEW.team_id
      AND OLD.workspace_revision = transition.previous_workspace_revision
      AND OLD.player_release_revision = transition.previous_release_revision
      AND NEW.workspace_revision = transition.next_workspace_revision
      AND NEW.player_release_revision = transition.next_release_revision
  )
  AND NOT EXISTS (
    SELECT 1 FROM team_season_workspace_write_guard AS guard
    JOIN team_season_workspace_writes AS write_receipt
      ON write_receipt.team_id = guard.team_id AND write_receipt.write_id = guard.write_id
    WHERE guard.team_id = NEW.team_id
      AND write_receipt.expected_season_id IS (
        SELECT season_id FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL
      )
      AND OLD.workspace_revision = write_receipt.previous_workspace_revision
      AND OLD.player_release_revision = write_receipt.previous_release_revision
      AND NEW.workspace_revision = write_receipt.next_workspace_revision
      AND NEW.player_release_revision = write_receipt.next_release_revision
  )
BEGIN
  SELECT RAISE(ABORT, 'Season-aware workspace writes are not enabled');
END;

CREATE TRIGGER IF NOT EXISTS season_workspace_write_validate
BEFORE INSERT ON team_season_workspace_writes
BEGIN
  SELECT RAISE(ABORT, 'Season workspace write receipt is immutable')
  WHERE EXISTS (
    SELECT 1 FROM team_season_workspace_writes
    WHERE team_id = NEW.team_id AND write_id = NEW.write_id
  );
  SELECT RAISE(ABORT, 'Workspace season changed')
  WHERE NEW.expected_season_id IS NOT (
    SELECT season_id FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL
  );
  SELECT RAISE(ABORT, 'Season workspace head changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_workspace_current
    WHERE team_id = NEW.team_id
      AND workspace_revision = NEW.previous_workspace_revision
      AND player_release_revision = NEW.previous_release_revision
  ) OR NOT EXISTS (
    SELECT 1 FROM team_player_release_current
    WHERE team_id = NEW.team_id
      AND workspace_revision = NEW.previous_workspace_revision
      AND player_release_revision = NEW.previous_release_revision
  );
END;

CREATE TRIGGER IF NOT EXISTS season_workspace_write_commit
AFTER INSERT ON team_season_workspace_writes
BEGIN
  INSERT INTO team_season_workspace_write_guard(team_id, write_id)
  VALUES (NEW.team_id, NEW.write_id);

  UPDATE team_workspace_current
  SET workspace_revision = NEW.next_workspace_revision,
      player_release_revision = NEW.next_release_revision,
      updated_at = NEW.written_at,
      updated_by = NEW.actor_id
  WHERE team_id = NEW.team_id
    AND workspace_revision = NEW.previous_workspace_revision
    AND player_release_revision = NEW.previous_release_revision;

  DELETE FROM team_season_workspace_write_guard WHERE team_id = NEW.team_id;
END;

CREATE TRIGGER IF NOT EXISTS season_workspace_write_immutable_update
BEFORE UPDATE ON team_season_workspace_writes
BEGIN
  SELECT RAISE(ABORT, 'Season workspace write receipt is immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_workspace_write_immutable_delete
BEFORE DELETE ON team_season_workspace_writes
BEGIN
  SELECT RAISE(ABORT, 'Season workspace write receipt is immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_diagram_snapshot_immutable_insert
BEFORE INSERT ON team_season_diagram_snapshots
WHEN EXISTS (
  SELECT 1 FROM team_season_diagram_snapshots
  WHERE team_id = NEW.team_id AND season_id = NEW.season_id
)
BEGIN
  SELECT RAISE(ABORT, 'Season diagram snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_diagram_snapshot_immutable_update
BEFORE UPDATE ON team_season_diagram_snapshots
BEGIN
  SELECT RAISE(ABORT, 'Season diagram snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_diagram_snapshot_immutable_delete
BEFORE DELETE ON team_season_diagram_snapshots
BEGIN
  SELECT RAISE(ABORT, 'Season diagram snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_diagram_immutable_insert
BEFORE INSERT ON team_season_diagrams
WHEN EXISTS (
  SELECT 1 FROM team_season_diagram_snapshots
  WHERE team_id = NEW.team_id AND season_id = NEW.season_id
)
BEGIN
  SELECT RAISE(ABORT, 'Season diagram snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_diagram_immutable_update
BEFORE UPDATE ON team_season_diagrams
BEGIN
  SELECT RAISE(ABORT, 'Season diagram snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_diagram_immutable_delete
BEFORE DELETE ON team_season_diagrams
BEGIN
  SELECT RAISE(ABORT, 'Season diagram snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_transition_validate
BEFORE INSERT ON team_season_transitions
BEGIN
  SELECT RAISE(ABORT, 'Season transition workspace changed')
  WHERE NOT EXISTS (
    SELECT 1 FROM team_workspace_current
    WHERE team_id = NEW.team_id
      AND workspace_revision = NEW.previous_workspace_revision
      AND player_release_revision = NEW.previous_release_revision
  ) OR NOT EXISTS (
    SELECT 1 FROM team_player_release_current
    WHERE team_id = NEW.team_id
      AND workspace_revision = NEW.previous_workspace_revision
      AND player_release_revision = NEW.previous_release_revision
  );
  SELECT RAISE(ABORT, 'Season transition active season changed')
  WHERE (
    EXISTS (SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL)
    AND NOT EXISTS (
      SELECT 1 FROM team_seasons
      WHERE team_id = NEW.team_id AND season_id = NEW.previous_season_id
        AND archived_at IS NULL
    )
  ) OR (
    NOT EXISTS (SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL)
    AND EXISTS (
      SELECT 1 FROM team_seasons
      WHERE team_id = NEW.team_id AND season_id = NEW.previous_season_id
    )
  );
  SELECT RAISE(ABORT, 'Season transition target already exists')
  WHERE EXISTS (
    SELECT 1 FROM team_seasons
    WHERE team_id = NEW.team_id AND season_id = NEW.next_season_id
  );
END;

CREATE TRIGGER IF NOT EXISTS season_transition_commit
AFTER INSERT ON team_season_transitions
BEGIN
  INSERT INTO team_seasons (
    team_id, season_id, name, created_at, archived_at,
    workspace_revision, player_release_revision
  )
  SELECT NEW.team_id, NEW.previous_season_id, NEW.previous_season_name,
    NEW.transitioned_at, NEW.transitioned_at,
    NEW.previous_workspace_revision, NEW.previous_release_revision
  WHERE NOT EXISTS (
    SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL
  );

  UPDATE team_seasons
  SET archived_at = NEW.transitioned_at,
      workspace_revision = NEW.previous_workspace_revision,
      player_release_revision = NEW.previous_release_revision
  WHERE team_id = NEW.team_id AND season_id = NEW.previous_season_id AND archived_at IS NULL;

  INSERT INTO team_season_diagrams(
    team_id, season_id, media_id, version, r2_key, size, content_type,
    checksum, uploaded_at, uploaded_by
  )
  SELECT team_id, NEW.previous_season_id, media_id, version, r2_key, size,
    content_type, checksum, uploaded_at, uploaded_by
  FROM team_media_manifests
  WHERE team_id = NEW.team_id AND kind = 'diagram';

  INSERT INTO team_season_diagram_snapshots(team_id, season_id, transition_id, captured_at)
  VALUES (NEW.team_id, NEW.previous_season_id, NEW.transition_id, NEW.transitioned_at);

  UPDATE media_cleanup_candidates SET status = 'resolved'
  WHERE team_id = NEW.team_id AND status = 'pending'
    AND EXISTS (
      SELECT 1 FROM team_season_diagrams AS archived
      WHERE archived.team_id = NEW.team_id AND archived.season_id = NEW.previous_season_id
        AND archived.r2_key = media_cleanup_candidates.r2_key
    );

  INSERT INTO team_season_quiz_sessions(team_id, session_id, season_id)
  SELECT s.team_id, s.id, NEW.previous_season_id
  FROM authoritative_quiz_sessions AS s
  WHERE s.team_id = NEW.team_id
    AND NOT EXISTS (
      SELECT 1 FROM team_season_quiz_sessions AS assigned
      WHERE assigned.team_id = s.team_id AND assigned.session_id = s.id
    );

  SELECT RAISE(ABORT, 'Season transition found an unattributed quiz session')
  WHERE EXISTS (
    SELECT 1 FROM player_quiz_attempts AS a
    WHERE a.team_id = NEW.team_id AND a.authoritative_session_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM team_season_quiz_attempts AS assigned
        WHERE assigned.team_id = a.team_id AND assigned.attempt_id = a.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM team_season_quiz_sessions AS s
        WHERE s.team_id = a.team_id AND s.session_id = a.authoritative_session_id
      )
  );

  INSERT INTO team_season_quiz_attempts(team_id, attempt_id, season_id)
  SELECT a.team_id, a.id,
    CASE WHEN a.authoritative_session_id IS NULL THEN NEW.previous_season_id ELSE s.season_id END
  FROM player_quiz_attempts AS a
  LEFT JOIN team_season_quiz_sessions AS s
    ON s.team_id = a.team_id AND s.session_id = a.authoritative_session_id
  WHERE a.team_id = NEW.team_id
    AND NOT EXISTS (
      SELECT 1 FROM team_season_quiz_attempts AS assigned
      WHERE assigned.team_id = a.team_id AND assigned.attempt_id = a.id
    );

  INSERT INTO team_season_reward_events(team_id, reward_id, season_id)
  SELECT r.team_id, r.id, NEW.previous_season_id
  FROM player_reward_events AS r
  WHERE r.team_id = NEW.team_id
    AND NOT EXISTS (
      SELECT 1 FROM team_season_reward_events AS assigned
      WHERE assigned.team_id = r.team_id AND assigned.reward_id = r.id
    );

  INSERT INTO team_season_helmet_stickers(team_id, sticker_id, season_id)
  SELECT s.team_id, s.id, NEW.previous_season_id
  FROM player_helmet_stickers AS s
  WHERE s.team_id = NEW.team_id
    AND NOT EXISTS (
      SELECT 1 FROM team_season_helmet_stickers AS assigned
      WHERE assigned.team_id = s.team_id AND assigned.sticker_id = s.id
    );

  INSERT INTO team_seasons(team_id, season_id, name, created_at)
  VALUES (NEW.team_id, NEW.next_season_id, NEW.next_season_name, NEW.transitioned_at);

  INSERT INTO team_season_workspace_transition_guard(team_id, transition_id)
  VALUES (NEW.team_id, NEW.transition_id);

  UPDATE team_workspace_current
  SET workspace_revision = NEW.next_workspace_revision,
      player_release_revision = NEW.next_release_revision,
      updated_at = NEW.transitioned_at,
      updated_by = NEW.actor_id
  WHERE team_id = NEW.team_id
    AND workspace_revision = NEW.previous_workspace_revision
    AND player_release_revision = NEW.previous_release_revision;

  DELETE FROM team_season_workspace_transition_guard WHERE team_id = NEW.team_id;
END;
