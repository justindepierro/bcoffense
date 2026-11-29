-- Existing internal/test transitions predate request receipts and remain
-- readable, but cannot be replayed as idempotent requests.
ALTER TABLE team_season_transitions ADD COLUMN intent_checksum TEXT
  CHECK (intent_checksum IS NULL OR (
    length(intent_checksum) = 64 AND intent_checksum NOT GLOB '*[^0-9a-f]*'
  ));

CREATE TRIGGER IF NOT EXISTS season_transition_receipt_immutable
BEFORE UPDATE OF team_id, transition_id, previous_season_id, previous_season_name,
  next_season_id, next_season_name, previous_workspace_revision,
  previous_release_revision, next_workspace_revision, next_release_revision,
  transitioned_at, intent_checksum ON team_season_transitions
BEGIN
  SELECT RAISE(ABORT, 'Season transition receipts are immutable');
END;

CREATE TRIGGER IF NOT EXISTS season_transition_receipt_no_replace
BEFORE INSERT ON team_season_transitions
WHEN EXISTS (
  SELECT 1 FROM team_season_transitions
  WHERE team_id = NEW.team_id
    AND (transition_id = NEW.transition_id OR next_season_id = NEW.next_season_id)
)
BEGIN
  SELECT RAISE(ABORT, 'Season transition receipts are immutable');
END;
