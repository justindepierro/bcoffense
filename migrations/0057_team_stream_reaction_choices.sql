ALTER TABLE team_stream_reactions ADD COLUMN reaction TEXT NOT NULL DEFAULT 'like'
  CHECK (reaction IN ('like', 'love', 'nice', 'fire', 'ready'));
