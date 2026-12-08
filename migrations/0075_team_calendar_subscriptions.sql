-- The active link is signed by Pages. D1 keeps its public lookup ID only.
CREATE TABLE team_calendar_subscriptions (
  team_id TEXT NOT NULL PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  version TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_team_calendar_subscription_version
  ON team_calendar_subscriptions (version);
