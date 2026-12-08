-- NULL preserves the whole-team audience of existing posts. Group audiences
-- record the active player accounts that staff reviewed before publishing.
ALTER TABLE team_stream_posts ADD COLUMN audience_json TEXT CHECK (
  audience_json IS NULL OR CASE WHEN json_valid(audience_json) THEN
    (json_type(audience_json, '$.kind') IS 'text' AND json_extract(audience_json, '$.kind') = 'staff'
      AND json_type(audience_json, '$.groups') IS NULL AND json_type(audience_json, '$.playerIds') IS NULL)
    OR (json_type(audience_json, '$.kind') IS 'text' AND json_extract(audience_json, '$.kind') = 'groups'
      AND json_type(audience_json, '$.groups') IS 'array' AND json_array_length(audience_json, '$.groups') BETWEEN 1 AND 12
      AND json_type(audience_json, '$.playerIds') IS 'array' AND json_array_length(audience_json, '$.playerIds') BETWEEN 1 AND 500)
    ELSE 0 END
);

CREATE TRIGGER team_stream_keep_published_audience
BEFORE UPDATE OF audience_json ON team_stream_posts
WHEN OLD.audience_json IS NOT NEW.audience_json
BEGIN
  SELECT RAISE(ABORT, 'published post audience is immutable');
END;

-- A scheduler running an older bundle cannot widen a reviewed queue item
-- by inserting it without the audience field.
CREATE TRIGGER team_stream_require_scheduled_audience
BEFORE INSERT ON team_stream_posts
WHEN EXISTS (
  SELECT 1 FROM team_stream_scheduled_posts scheduled
  WHERE scheduled.team_id = NEW.team_id AND scheduled.id = NEW.id AND scheduled.status = 'scheduled'
    AND json_extract(scheduled.payload_json, '$.audience.kind') IN ('staff', 'groups')
    AND json_extract(NEW.audience_json, '$.kind') IS NOT json_extract(scheduled.payload_json, '$.audience.kind')
)
BEGIN
  SELECT RAISE(ABORT, 'restricted scheduled post requires its audience');
END;
