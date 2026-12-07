ALTER TABLE team_stream_posts ADD COLUMN body_format_json TEXT
  CHECK (body_format_json IS NULL OR (json_valid(body_format_json)
    AND json_type(body_format_json) = 'array'
    AND json_array_length(body_format_json) BETWEEN 1 AND 120));
