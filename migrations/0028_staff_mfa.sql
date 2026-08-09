-- Phase 0D: staff authenticator-app MFA.
-- Only encrypted TOTP material is retained; raw secrets never enter D1.
CREATE TABLE IF NOT EXISTS staff_mfa_credentials (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  enabled_at INTEGER,
  last_used_step INTEGER NOT NULL DEFAULT -1,
  pending_expires_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_staff_mfa_pending
  ON staff_mfa_credentials(pending_expires_at)
  WHERE enabled_at IS NULL;

CREATE TABLE IF NOT EXISTS mfa_login_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_mfa_login_challenges_user_expires
  ON mfa_login_challenges(user_id, expires_at);
