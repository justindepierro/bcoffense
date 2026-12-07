CREATE TABLE team_event_rsvps (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('going', 'not_going', 'unsure')),
  event_sequence INTEGER NOT NULL CHECK (event_sequence >= 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  operation_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, post_id, player_id),
  FOREIGN KEY (team_id, post_id) REFERENCES team_stream_posts(team_id, id) ON DELETE CASCADE
);

CREATE TABLE team_event_rsvp_receipts (
  team_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('going', 'not_going', 'unsure')),
  event_sequence INTEGER NOT NULL CHECK (event_sequence >= 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  PRIMARY KEY (team_id, post_id, player_id, operation_id),
  FOREIGN KEY (team_id, post_id, player_id) REFERENCES team_event_rsvps(team_id, post_id, player_id) ON DELETE CASCADE
);

CREATE TRIGGER team_event_rsvp_record_insert AFTER INSERT ON team_event_rsvps
BEGIN
  INSERT INTO team_event_rsvp_receipts (team_id, post_id, player_id, operation_id, status, event_sequence, revision)
  VALUES (NEW.team_id, NEW.post_id, NEW.player_id, NEW.operation_id, NEW.status, NEW.event_sequence, NEW.revision);
END;

CREATE TRIGGER team_event_rsvp_record_update AFTER UPDATE OF revision ON team_event_rsvps
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO team_event_rsvp_receipts (team_id, post_id, player_id, operation_id, status, event_sequence, revision)
  VALUES (NEW.team_id, NEW.post_id, NEW.player_id, NEW.operation_id, NEW.status, NEW.event_sequence, NEW.revision);
END;
