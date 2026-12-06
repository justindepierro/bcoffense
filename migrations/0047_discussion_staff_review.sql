-- A comment's follow-up state is shared by the staff of its discussion team.
-- Notification read receipts remain personal and never change this state.
CREATE TABLE discussion_comment_reviews (
  post_id TEXT PRIMARY KEY REFERENCES discussion_posts(id) ON DELETE CASCADE,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at INTEGER NOT NULL DEFAULT (unixepoch())
);
