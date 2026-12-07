-- Events belong to the post and share its season, publication and retry rules.
ALTER TABLE team_stream_posts ADD COLUMN event_json TEXT
  CHECK (event_json IS NULL OR (json_valid(event_json) AND json_type(event_json) = 'object'));
