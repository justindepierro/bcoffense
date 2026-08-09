-- Server-authoritative player quiz sessions. A session is pinned to one
-- immutable player-release revision; answer keys never belong in browser
-- storage or leaderboard payloads.

CREATE TABLE IF NOT EXISTS player_quiz_sessions (
  id               TEXT PRIMARY KEY,
  team_id          TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  release_revision TEXT NOT NULL,
  source_type      TEXT NOT NULL,
  source_id        TEXT,
  quiz_mode        TEXT NOT NULL DEFAULT 'full',
  scoring_json     TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired', 'abandoned')),
  expires_at       INTEGER NOT NULL,
  completed_at     INTEGER,
  leaderboard_attempt_id TEXT UNIQUE,
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at       INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_player_quiz_sessions_player_status
  ON player_quiz_sessions(team_id, user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS player_quiz_session_questions (
  session_id       TEXT NOT NULL REFERENCES player_quiz_sessions(id) ON DELETE CASCADE,
  ordinal          INTEGER NOT NULL,
  question_id      TEXT NOT NULL,
  prompt_json      TEXT NOT NULL,
  answer_key_hash  TEXT NOT NULL,
  points_json      TEXT NOT NULL,
  answered_choice  TEXT,
  answered_at      INTEGER,
  correct          INTEGER,
  PRIMARY KEY (session_id, ordinal),
  UNIQUE (session_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_player_quiz_session_questions_session
  ON player_quiz_session_questions(session_id, ordinal);
