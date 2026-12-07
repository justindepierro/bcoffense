ALTER TABLE team_stream_posts ADD COLUMN notify_team INTEGER NOT NULL DEFAULT 0 CHECK (notify_team IN (0, 1));

CREATE TABLE team_stream_reactions (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  PRIMARY KEY (team_id, post_id, actor_key),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);

CREATE TABLE team_stream_messages (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  id TEXT NOT NULL,
  parent_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('question', 'answer')),
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  play_id TEXT,
  play_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  moderation_status TEXT NOT NULL CHECK (moderation_status IN ('approved', 'pending_review', 'blocked', 'rejected')),
  mod_reason TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at INTEGER,
  PRIMARY KEY (team_id, id),
  UNIQUE (team_id, post_id, id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, post_id, parent_id) REFERENCES team_stream_messages(team_id, post_id, id) ON DELETE CASCADE,
  CHECK ((kind = 'question' AND parent_id IS NULL AND author_role = 'player') OR
    (kind = 'answer' AND parent_id IS NOT NULL AND author_role IN ('admin', 'coach', 'assistant', 'assistant_coach'))),
  CHECK ((play_id IS NULL AND play_label IS NULL) OR
    (kind = 'question' AND play_id IS NOT NULL AND play_label IS NOT NULL))
);

CREATE INDEX idx_team_stream_messages_page ON team_stream_messages(team_id, post_id, created_at DESC, id DESC);
CREATE INDEX idx_team_stream_messages_parent ON team_stream_messages(team_id, post_id, parent_id, moderation_status);
CREATE INDEX idx_team_stream_messages_inbox ON team_stream_messages(team_id, kind, moderation_status, created_at DESC, id DESC);
CREATE INDEX idx_team_stream_messages_author ON team_stream_messages(team_id, author_id, created_at DESC);
CREATE INDEX idx_team_stream_messages_review ON team_stream_messages(team_id, created_at, id)
  WHERE moderation_status IN ('pending_review', 'blocked');
