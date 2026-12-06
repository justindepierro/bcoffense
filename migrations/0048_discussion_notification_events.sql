-- Commit the discussion event with the post or approval. Pages can fan it
-- out immediately, and the notification Worker can repair an interrupted
-- dispatch without scanning or re-announcing historical messages.
CREATE TABLE discussion_notification_events (
  event_key    TEXT PRIMARY KEY,
  post_id      TEXT NOT NULL REFERENCES discussion_posts(id) ON DELETE CASCADE,
  event_type   TEXT NOT NULL CHECK (event_type IN ('posted', 'resolved', 'reopened', 'official')),
  created_at   INTEGER NOT NULL,
  retry_at     INTEGER NOT NULL DEFAULT 0,
  processed_at INTEGER
);

CREATE INDEX idx_discussion_notification_events_post
  ON discussion_notification_events (post_id, event_type);
CREATE INDEX idx_discussion_notification_events_pending
  ON discussion_notification_events (retry_at, created_at, event_key) WHERE processed_at IS NULL;

-- SQLite requires a table rebuild to widen an existing CHECK constraint.
-- The outbox is not the parent of any foreign key. Copy existing deliveries
-- and registry rows before replacing the original tables, with the inserts
-- and deletes kept clear of delivery triggers. Previously written bell and
-- homework receipts retain their existing UUIDs and read state.
DROP TRIGGER trg_notification_outbox_insert_notification;
DROP TRIGGER trg_notification_outbox_insert_homework_receipt;
DROP TRIGGER trg_notification_outbox_delete_notification;

CREATE TABLE notification_outbox_v48 (
  id                     TEXT PRIMARY KEY,
  event_key              TEXT NOT NULL,
  team_id                TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  recipient_user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delivery_kind          TEXT NOT NULL CHECK (delivery_kind IN ('team_broadcast', 'quiz_homework', 'discussion')),
  notification_type      TEXT NOT NULL,
  title                  TEXT NOT NULL,
  body                   TEXT,
  deep_link              TEXT,
  tag                    TEXT,
  homework_assignment_id TEXT REFERENCES quiz_assignments(id) ON DELETE CASCADE,
  homework_delivery_event_type TEXT
                         CHECK (homework_delivery_event_type IN ('assigned', 'reminded')),
  state                  TEXT NOT NULL DEFAULT 'pending'
                         CHECK (state IN ('pending', 'queued', 'processing', 'delivered', 'cancelled', 'dead')),
  attempt_count          INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  available_at           INTEGER NOT NULL DEFAULT (unixepoch()),
  lease_token            TEXT,
  lease_expires_at       INTEGER,
  last_error             TEXT,
  push_sent              INTEGER NOT NULL DEFAULT 0 CHECK (push_sent >= 0),
  push_total             INTEGER NOT NULL DEFAULT 0 CHECK (push_total >= 0),
  created_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  queued_at              INTEGER,
  delivered_at           INTEGER,
  cancelled_at           INTEGER,
  dead_at                INTEGER,
  updated_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (
    (delivery_kind IN ('team_broadcast', 'discussion') AND homework_assignment_id IS NULL)
    OR
    (delivery_kind = 'quiz_homework' AND homework_assignment_id IS NOT NULL
     AND homework_delivery_event_type IN ('assigned', 'reminded'))
  )
);

-- Claim a stable event key once, before recipient fan-out. The per-recipient
-- index below prevents duplicates, while this registry prevents an accidental
-- reuse of the same source event key for a different team/kind when recipient
-- sets do not overlap. Every outbox insert checks this scope in its own SQL,
-- so a concurrent conflicting caller cannot partially write deliveries.
CREATE TABLE notification_outbox_events_v48 (
  event_key              TEXT PRIMARY KEY,
  team_id                TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  delivery_kind          TEXT NOT NULL CHECK (delivery_kind IN ('team_broadcast', 'quiz_homework', 'discussion')),
  homework_assignment_id TEXT REFERENCES quiz_assignments(id) ON DELETE CASCADE,
  created_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (
    (delivery_kind IN ('team_broadcast', 'discussion') AND homework_assignment_id IS NULL)
    OR
    (delivery_kind = 'quiz_homework' AND homework_assignment_id IS NOT NULL)
  )
);

INSERT INTO notification_outbox_v48 SELECT * FROM notification_outbox;
INSERT INTO notification_outbox_events_v48 SELECT * FROM notification_outbox_events;
DROP TABLE notification_outbox;
DROP TABLE notification_outbox_events;
ALTER TABLE notification_outbox_v48 RENAME TO notification_outbox;
ALTER TABLE notification_outbox_events_v48 RENAME TO notification_outbox_events;

-- This is the durable idempotency boundary. Replaying a producer request with
-- the same stable event key cannot create a second delivery for a recipient.
CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_outbox_event_recipient
  ON notification_outbox(event_key, recipient_user_id);

-- The producer/cron repair loop looks only for intents that still need their
-- opaque Queue reference sent. The separate lease index makes abandoned Queue
-- consumer work recoverable without scanning delivery history.
CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
  ON notification_outbox(state, available_at, created_at);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_lease
  ON notification_outbox(state, lease_expires_at);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_recipient
  ON notification_outbox(recipient_user_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_notification_outbox_insert_notification
AFTER INSERT ON notification_outbox
BEGIN
  INSERT OR IGNORE INTO notifications
    (id, user_id, type, title, body, deep_link, created_at, expires_at)
  VALUES
    (NEW.id, NEW.recipient_user_id, NEW.notification_type, NEW.title,
     NEW.body, NEW.deep_link, NEW.created_at, NEW.created_at + 2592000);
END;

CREATE TRIGGER IF NOT EXISTS trg_notification_outbox_insert_homework_receipt
AFTER INSERT ON notification_outbox
WHEN NEW.delivery_kind = 'quiz_homework'
 AND NEW.homework_delivery_event_type IN ('assigned', 'reminded')
BEGIN
  INSERT OR IGNORE INTO quiz_assignment_delivery_events
    (id, assignment_id, user_id, event_type, created_at, notification_outbox_id)
  VALUES
    (lower(hex(randomblob(16))), NEW.homework_assignment_id,
     NEW.recipient_user_id, NEW.homework_delivery_event_type,
     NEW.created_at, NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS trg_notification_outbox_delete_notification
AFTER DELETE ON notification_outbox
BEGIN
  DELETE FROM notifications WHERE id = OLD.id;
END;
