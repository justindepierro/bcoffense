-- Both new tables reference each other only through the new message table.
-- Copy existing messages and dispatch state before dropping their old tables;
-- deferring foreign keys alone would still allow cascading deletions.
CREATE TABLE team_stream_messages_v55 (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  id TEXT NOT NULL,
  parent_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'question', 'answer', 'reply')),
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL CHECK (author_role IN ('player', 'admin', 'coach', 'assistant', 'assistant_coach')),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  play_id TEXT,
  play_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  moderation_status TEXT NOT NULL CHECK (moderation_status IN ('approved', 'pending_review', 'blocked', 'rejected')),
  mod_reason TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at INTEGER,
  understood_at INTEGER,
  understood_reply_id TEXT,
  PRIMARY KEY (team_id, id),
  UNIQUE (team_id, post_id, id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, post_id, parent_id) REFERENCES team_stream_messages_v55(team_id, post_id, id) ON DELETE CASCADE,
  CHECK ((kind IN ('comment', 'question') AND parent_id IS NULL) OR
    (kind IN ('answer', 'reply') AND parent_id IS NOT NULL AND parent_id != id)),
  CHECK ((play_id IS NULL AND play_label IS NULL) OR
    (kind = 'question' AND play_id IS NOT NULL AND play_label IS NOT NULL)),
  CHECK ((understood_at IS NULL AND understood_reply_id IS NULL) OR
    (kind = 'question' AND understood_at IS NOT NULL AND understood_reply_id IS NOT NULL))
);

INSERT INTO team_stream_messages_v55 (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role,
  body, play_id, play_label, created_at, updated_at, moderation_status, mod_reason, reviewed_by, reviewed_at)
SELECT team_id, post_id, id, parent_id, kind, author_id, author_name, author_role,
  body, play_id, play_label, created_at, updated_at, moderation_status, mod_reason, reviewed_by, reviewed_at
FROM team_stream_messages;

CREATE TABLE team_stream_notification_events_v55 (
  event_key TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  message_id TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('post', 'question', 'answer', 'reply')),
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, message_id) REFERENCES team_stream_messages_v55(team_id, id) ON DELETE CASCADE,
  CHECK ((event_type = 'post') = (message_id IS NULL))
);

INSERT INTO team_stream_notification_events_v55 (event_key, team_id, post_id, message_id, event_type, created_at, processed_at, retry_at)
SELECT event_key, team_id, post_id, message_id, event_type, created_at, processed_at, retry_at
FROM team_stream_notification_events;

DROP TRIGGER team_stream_notify_post;
DROP TRIGGER team_stream_notify_message;
DROP TRIGGER team_stream_notify_approved_message;
DROP TABLE team_stream_notification_events;
DROP TABLE team_stream_messages;
ALTER TABLE team_stream_messages_v55 RENAME TO team_stream_messages;
ALTER TABLE team_stream_notification_events_v55 RENAME TO team_stream_notification_events;

CREATE INDEX idx_team_stream_messages_page ON team_stream_messages(team_id, post_id, created_at DESC, id DESC);
CREATE INDEX idx_team_stream_messages_parent ON team_stream_messages(team_id, post_id, parent_id, moderation_status);
CREATE INDEX idx_team_stream_messages_inbox ON team_stream_messages(team_id, kind, moderation_status, created_at DESC, id DESC);
CREATE INDEX idx_team_stream_messages_author ON team_stream_messages(team_id, author_id, created_at DESC);
CREATE INDEX idx_team_stream_messages_review ON team_stream_messages(team_id, created_at, id)
  WHERE moderation_status IN ('pending_review', 'blocked');
CREATE INDEX idx_team_stream_notification_events_pending
  ON team_stream_notification_events(retry_at, created_at, event_key) WHERE processed_at IS NULL;
CREATE INDEX idx_team_stream_notification_events_post_pending
  ON team_stream_notification_events(team_id, post_id, retry_at) WHERE processed_at IS NULL;

CREATE TRIGGER team_stream_notify_post AFTER INSERT ON team_stream_posts
WHEN NEW.notify_team = 1
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, event_type, created_at)
  VALUES ('bulletin:post:' || NEW.team_id || ':' || NEW.id, NEW.team_id, NEW.id, 'post', NEW.created_at);
END;

CREATE TRIGGER team_stream_notify_message AFTER INSERT ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND
  (NEW.kind IN ('answer', 'reply') OR (NEW.kind = 'question' AND NEW.author_role = 'player'))
BEGIN
  INSERT INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.created_at);
END;

CREATE TRIGGER team_stream_notify_approved_message AFTER UPDATE OF moderation_status ON team_stream_messages
WHEN NEW.moderation_status = 'approved' AND OLD.moderation_status <> 'approved' AND
  (NEW.kind IN ('answer', 'reply') OR (NEW.kind = 'question' AND NEW.author_role = 'player'))
BEGIN
  INSERT OR IGNORE INTO team_stream_notification_events (event_key, team_id, post_id, message_id, event_type, created_at)
  VALUES ('bulletin:' || NEW.kind || ':' || NEW.team_id || ':' || NEW.id,
          NEW.team_id, NEW.post_id, NEW.id, NEW.kind, NEW.updated_at);
END;
