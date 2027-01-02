-- Notifications on the phone. None of these tables goes to a device.
-- The pair of keys that names this server to the push services. Made when the first device asks for it.
CREATE TABLE push_keys (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL
) STRICT;
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX push_subscriptions_owner ON push_subscriptions (owner_id);
-- One row for each limit that a reader was told about, until it resets.
CREATE TABLE push_notices (
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  engine TEXT NOT NULL,
  window TEXT NOT NULL,
  resets_at TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, engine, window)
) STRICT;
