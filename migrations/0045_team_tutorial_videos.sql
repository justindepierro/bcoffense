-- Tutorial videos — Cloudflare Stream pointers (Phase 1 of the Stream rollout).
--
-- Bytes and transcoding live in Cloudflare Stream; this table is the sole
-- pointer authority, mirroring the diagram model: a permanent play media ID
-- plus team scoping selects the video, never a name or display signature.
-- `stream_uid` is Stream's immutable video identifier. Rows are created in
-- `uploading` state when a direct-upload URL is minted and advanced by the
-- signature-verified Stream webhook (`ready` / `error`).

CREATE TABLE IF NOT EXISTS team_tutorial_videos (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  stream_uid TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  -- 'portrait' | 'landscape' | '' until the webhook reports dimensions.
  orientation TEXT NOT NULL DEFAULT '',
  duration_seconds REAL NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  -- 'uploading' | 'processing' | 'ready' | 'error'
  status TEXT NOT NULL DEFAULT 'uploading',
  error_detail TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ready_at TEXT,
  PRIMARY KEY (team_id, stream_uid)
);

CREATE INDEX IF NOT EXISTS idx_team_tutorial_videos_media
  ON team_tutorial_videos(team_id, media_id);

-- The webhook receives only the Stream UID, so it must resolve the row
-- without a team in hand.
CREATE INDEX IF NOT EXISTS idx_team_tutorial_videos_uid
  ON team_tutorial_videos(stream_uid);
