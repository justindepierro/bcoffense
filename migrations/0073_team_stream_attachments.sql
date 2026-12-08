ALTER TABLE team_stream_posts ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(attachments_json) AND json_type(attachments_json) = 'array' AND json_array_length(attachments_json) <= 4);

ALTER TABLE team_stream_posts ADD COLUMN attachment_only INTEGER NOT NULL DEFAULT 0 CHECK (attachment_only IN (0, 1));

CREATE TABLE team_stream_attachments (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  season_id TEXT,
  author_key TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 140),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= CASE content_type WHEN 'application/pdf' THEN 10485760 ELSE 5242880 END),
  checksum TEXT NOT NULL CHECK (length(checksum) = 64 AND checksum NOT GLOB '*[^0-9a-f]*'),
  created_at INTEGER NOT NULL,
  ready_at INTEGER,
  PRIMARY KEY (team_id, id)
);

CREATE INDEX idx_team_stream_attachments_author_created
  ON team_stream_attachments (team_id, author_key, created_at);
