-- Snapshot the selected tutorial identity with the post or message. Playback
-- still checks the current pointer and player release on each request.
ALTER TABLE team_stream_posts ADD COLUMN tutorials_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(tutorials_json) AND json_type(tutorials_json) = 'array' AND json_array_length(tutorials_json) <= 3);
ALTER TABLE team_stream_posts ADD COLUMN tutorial_only INTEGER NOT NULL DEFAULT 0 CHECK (tutorial_only IN (0, 1));
ALTER TABLE team_stream_messages ADD COLUMN tutorials_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(tutorials_json) AND json_type(tutorials_json) = 'array' AND json_array_length(tutorials_json) <= 3);
ALTER TABLE team_stream_messages ADD COLUMN tutorial_only INTEGER NOT NULL DEFAULT 0 CHECK (tutorial_only IN (0, 1));

-- Calendar reads can skip ordinary posts in each team season.
CREATE INDEX idx_team_stream_calendar_events ON team_stream_posts(team_id, season_id)
  WHERE event_json IS NOT NULL;
