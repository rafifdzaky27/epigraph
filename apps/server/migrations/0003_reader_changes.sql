-- Summaries with origin 'user' are the text of the reader. They depend on the chapters of the summary that the
-- reader changed, so they are hidden and come back with them. They replace cards.user_summary, which the app
-- does not read any more. An existing text may repeat any summary of its card, so it depends on all of them.
ALTER TABLE card_summaries ADD COLUMN origin TEXT NOT NULL DEFAULT 'ai' CHECK (origin IN ('ai', 'user'));
INSERT INTO deps (entity, entity_id, chapter_id)
  SELECT DISTINCT 'card_summary', 'user-' || c.id, d.chapter_id
  FROM cards c JOIN card_summaries s ON s.card_id = c.id
  JOIN deps d ON d.entity = 'card_summary' AND d.entity_id = s.id
  WHERE c.user_summary IS NOT NULL;
INSERT INTO card_summaries (id, owner_id, card_id, text, created_at, origin)
  SELECT 'user-' || id, owner_id, id, user_summary, created_at, 'user' FROM cards
  WHERE coalesce(user_summary, '') <> '';

-- When the reader last changed one thing, by the clock of the device. A device can send its changes much later,
-- and one that is older than the last does nothing. `change` is the type of the operation. For chapters only
-- 'read.untick' is noted: a tick that is older does nothing, and an untick always counts.
CREATE TABLE last_changes (
  owner_id TEXT NOT NULL REFERENCES users (id),
  change TEXT NOT NULL,
  target_id TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (owner_id, change, target_id)
) STRICT, WITHOUT ROWID;
