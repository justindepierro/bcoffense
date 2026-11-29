-- Attribution is separate from the history rows so existing, unassigned
-- records remain intact until a deliberate season transition classifies them.
CREATE TABLE IF NOT EXISTS team_season_quiz_attempts (
  team_id    TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  season_id  TEXT NOT NULL,
  PRIMARY KEY (team_id, attempt_id),
  FOREIGN KEY (team_id, attempt_id)
    REFERENCES player_quiz_attempts(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id)
);

CREATE INDEX IF NOT EXISTS idx_team_season_quiz_attempts_season
  ON team_season_quiz_attempts(team_id, season_id);

CREATE TABLE IF NOT EXISTS team_season_reward_events (
  team_id   TEXT NOT NULL,
  reward_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  PRIMARY KEY (team_id, reward_id),
  FOREIGN KEY (team_id, reward_id)
    REFERENCES player_reward_events(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id)
);

CREATE INDEX IF NOT EXISTS idx_team_season_reward_events_season
  ON team_season_reward_events(team_id, season_id);

CREATE TABLE IF NOT EXISTS team_season_helmet_stickers (
  team_id    TEXT NOT NULL,
  sticker_id TEXT NOT NULL,
  season_id  TEXT NOT NULL,
  PRIMARY KEY (team_id, sticker_id),
  FOREIGN KEY (team_id, sticker_id)
    REFERENCES player_helmet_stickers(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id)
);

CREATE INDEX IF NOT EXISTS idx_team_season_helmet_stickers_season
  ON team_season_helmet_stickers(team_id, season_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_authoritative_quiz_sessions_team_id
  ON authoritative_quiz_sessions(team_id, id);

CREATE TABLE IF NOT EXISTS team_season_quiz_sessions (
  team_id    TEXT NOT NULL,
  session_id TEXT NOT NULL,
  season_id  TEXT NOT NULL,
  PRIMARY KEY (team_id, session_id),
  FOREIGN KEY (team_id, session_id)
    REFERENCES authoritative_quiz_sessions(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, season_id) REFERENCES team_seasons(team_id, season_id)
);

CREATE INDEX IF NOT EXISTS idx_team_season_quiz_sessions_season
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

CREATE TRIGGER IF NOT EXISTS season_record_reward
AFTER INSERT ON player_reward_events
BEGIN
  INSERT INTO team_season_reward_events(team_id, reward_id, season_id)
    SELECT NEW.team_id, NEW.id, season_id FROM team_seasons
    WHERE team_id = NEW.team_id AND archived_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS season_record_sticker
AFTER INSERT ON player_helmet_stickers
BEGIN
  INSERT INTO team_season_helmet_stickers(team_id, sticker_id, season_id)
    SELECT NEW.team_id, NEW.id, season_id FROM team_seasons
    WHERE team_id = NEW.team_id AND archived_at IS NULL;
END;
