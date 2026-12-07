ALTER TABLE team_stream_posts ADD COLUMN play_review_json TEXT
  CHECK (play_review_json IS NULL OR (json_valid(play_review_json)
    AND json_type(play_review_json) IS 'object'
    AND json_type(play_review_json, '$.dueDate') IS 'text'
    AND json_type(play_review_json, '$.playIds') IS 'array'
    AND json_array_length(play_review_json, '$.playIds') > 0
    AND json_type(play_review_json, '$.version') IS 'integer'
    AND json_extract(play_review_json, '$.version') >= 0));

CREATE TABLE team_stream_play_review_completions (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  review_version INTEGER NOT NULL CHECK (review_version >= 0),
  player_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  play_id TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, post_id, review_version, player_id, play_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);
