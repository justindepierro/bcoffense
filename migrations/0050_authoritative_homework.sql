-- Homework sessions permit more prompts and use a private assignment source.
-- Copy the current session tree and season attribution before replacing the
-- original tables, so the foreign-key cascades cannot erase existing history.

CREATE TABLE authoritative_quiz_sessions_v50 (
  id                TEXT PRIMARY KEY,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player_name       TEXT NOT NULL,
  source_type       TEXT NOT NULL CHECK (source_type IN ('script', 'gameplan', 'assignment')),
  source_id         TEXT NOT NULL,
  source_title      TEXT NOT NULL,
  release_revision  TEXT NOT NULL,
  start_key         TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired')),
  question_count    INTEGER NOT NULL CHECK (question_count BETWEEN 1 AND 80),
  score             INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  total_points      INTEGER NOT NULL DEFAULT 0 CHECK (total_points >= 0),
  answered_count    INTEGER NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
  correct_count     INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  wrong_count       INTEGER NOT NULL DEFAULT 0 CHECK (wrong_count >= 0),
  percent           INTEGER NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  date_key          TEXT,
  week_key          TEXT,
  attempt_id        TEXT,
  started_at        INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at        INTEGER NOT NULL,
  completed_at      INTEGER,
  updated_at        INTEGER NOT NULL DEFAULT (unixepoch()),
  required_score    INTEGER CHECK (required_score BETWEEN 0 AND 100),
  UNIQUE(team_id, user_id, start_key),
  UNIQUE(team_id, id)
);

CREATE TABLE authoritative_quiz_questions_v50 (
  session_id          TEXT NOT NULL REFERENCES authoritative_quiz_sessions_v50(id) ON DELETE CASCADE,
  ordinal             INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 79),
  prompt_json         TEXT NOT NULL,
  choices_json        TEXT NOT NULL,
  correct_choice_id   TEXT NOT NULL,
  answered_choice_id  TEXT,
  answered_at         INTEGER,
  is_correct          INTEGER CHECK (is_correct IN (0, 1)),
  PRIMARY KEY (session_id, ordinal)
);

CREATE TABLE team_season_quiz_sessions_v50 (
  team_id    TEXT NOT NULL,
  session_id TEXT NOT NULL,
  season_id  TEXT NOT NULL,
  PRIMARY KEY (team_id, session_id),
  FOREIGN KEY (team_id, session_id)
    REFERENCES authoritative_quiz_sessions_v50(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id)
);

INSERT INTO authoritative_quiz_sessions_v50 (
  id, team_id, user_id, player_name, source_type, source_id, source_title,
  release_revision, start_key, status, question_count, score, total_points,
  answered_count, correct_count, wrong_count, percent, date_key, week_key,
  attempt_id, started_at, expires_at, completed_at, updated_at
)
SELECT id, team_id, user_id, player_name, source_type, source_id, source_title,
  release_revision, start_key, status, question_count, score, total_points,
  answered_count, correct_count, wrong_count, percent, date_key, week_key,
  attempt_id, started_at, expires_at, completed_at, updated_at
FROM authoritative_quiz_sessions;
INSERT INTO authoritative_quiz_questions_v50 SELECT * FROM authoritative_quiz_questions;
INSERT INTO team_season_quiz_sessions_v50 SELECT * FROM team_season_quiz_sessions;

DROP TRIGGER season_record_quiz_session;
DROP TRIGGER season_record_quiz_attempt;
DROP TRIGGER season_require_quiz_session_attribution;
DROP TRIGGER IF EXISTS season_transition_commit;

DROP TABLE authoritative_quiz_questions;
DROP TABLE team_season_quiz_sessions;
DROP TABLE authoritative_quiz_sessions;
ALTER TABLE authoritative_quiz_sessions_v50 RENAME TO authoritative_quiz_sessions;
ALTER TABLE authoritative_quiz_questions_v50 RENAME TO authoritative_quiz_questions;
ALTER TABLE team_season_quiz_sessions_v50 RENAME TO team_season_quiz_sessions;

CREATE UNIQUE INDEX idx_authoritative_quiz_sessions_active_player
  ON authoritative_quiz_sessions(team_id, user_id)
  WHERE status = 'active';
CREATE INDEX idx_authoritative_quiz_sessions_player_recent
  ON authoritative_quiz_sessions(team_id, user_id, started_at DESC);
CREATE UNIQUE INDEX idx_authoritative_quiz_sessions_team_id
  ON authoritative_quiz_sessions(team_id, id);
CREATE INDEX idx_authoritative_quiz_questions_unanswered
  ON authoritative_quiz_questions(session_id, answered_choice_id, ordinal);
CREATE INDEX idx_team_season_quiz_sessions_season
  ON team_season_quiz_sessions(team_id, season_id);

CREATE TRIGGER IF NOT EXISTS season_record_quiz_session
AFTER INSERT ON authoritative_quiz_sessions
BEGIN
  INSERT INTO team_season_quiz_sessions(team_id, session_id, season_id)
    SELECT NEW.team_id, NEW.id, season_id FROM team_seasons
    WHERE team_id = NEW.team_id AND archived_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS season_record_quiz_attempt
AFTER INSERT ON player_quiz_attempts
BEGIN
  INSERT INTO team_season_quiz_attempts(team_id, attempt_id, season_id)
    SELECT NEW.team_id, NEW.id, season_id FROM team_seasons
    WHERE team_id = NEW.team_id AND (
      (NEW.authoritative_session_id IS NULL AND archived_at IS NULL)
      OR (NEW.authoritative_session_id IS NOT NULL AND season_id = (
        SELECT season_id FROM team_season_quiz_sessions
        WHERE team_id = NEW.team_id AND session_id = NEW.authoritative_session_id
      ))
    );
END;

CREATE TRIGGER IF NOT EXISTS season_require_quiz_session_attribution
BEFORE INSERT ON player_quiz_attempts
WHEN NEW.authoritative_session_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM team_seasons WHERE team_id = NEW.team_id AND archived_at IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM team_season_quiz_sessions
    WHERE team_id = NEW.team_id AND session_id = NEW.authoritative_session_id
  )
BEGIN
  SELECT RAISE(ABORT, 'Quiz session has no season attribution');
END;

-- Rebind the existing season transition after the quiz tables are replaced.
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

-- Only the server-authoritative completion transaction updates these fields.
-- Earlier client-reported quiz results stay historical and unverified.
ALTER TABLE quiz_assignment_recipients ADD COLUMN verified_completed_at INTEGER;
ALTER TABLE quiz_assignment_recipients ADD COLUMN verified_best_percent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quiz_assignment_recipients ADD COLUMN verified_attempts_count INTEGER NOT NULL DEFAULT 0;

-- Earlier assignments could expose the answer key through the practice API.
-- Keep those assignments available for practice without giving them a grade.
ALTER TABLE quiz_assignments ADD COLUMN verification_mode TEXT NOT NULL DEFAULT 'practice'
  CHECK (verification_mode IN ('practice', 'verified'));
