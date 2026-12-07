ALTER TABLE team_stream_posts ADD COLUMN poll_json TEXT
  CHECK (poll_json IS NULL OR (json_valid(poll_json)
    AND json_type(poll_json) = 'object'
    AND json_type(poll_json, '$.question') IS 'text'
    AND json_type(poll_json, '$.options') IS 'array'
    AND json_array_length(poll_json, '$.options') BETWEEN 2 AND 4
    AND json_type(poll_json, '$.closesAt') IS 'integer'
    AND json_type(poll_json, '$.resultsVisibility') IS 'text'
    AND json_extract(poll_json, '$.resultsVisibility') IN ('live', 'after_vote', 'after_close')));

CREATE TABLE team_stream_poll_votes (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option_index INTEGER NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  revision INTEGER NOT NULL CHECK (revision > 0),
  operation_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, post_id, player_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);

CREATE TABLE team_stream_poll_vote_receipts (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  option_index INTEGER NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  revision INTEGER NOT NULL CHECK (revision > 0),
  PRIMARY KEY (team_id, post_id, player_id, operation_id),
  FOREIGN KEY (team_id, post_id, player_id) REFERENCES team_stream_poll_votes(team_id, post_id, player_id) ON DELETE CASCADE
);

CREATE TRIGGER team_stream_poll_vote_record_insert AFTER INSERT ON team_stream_poll_votes
BEGIN
  INSERT INTO team_stream_poll_vote_receipts (team_id, post_id, player_id, operation_id, option_index, revision)
  VALUES (NEW.team_id, NEW.post_id, NEW.player_id, NEW.operation_id, NEW.option_index, NEW.revision);
END;

CREATE TRIGGER team_stream_poll_vote_record_update AFTER UPDATE OF revision ON team_stream_poll_votes
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO team_stream_poll_vote_receipts (team_id, post_id, player_id, operation_id, option_index, revision)
  VALUES (NEW.team_id, NEW.post_id, NEW.player_id, NEW.operation_id, NEW.option_index, NEW.revision);
END;
