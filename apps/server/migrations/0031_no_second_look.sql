-- Drawings that passed their check are no longer compared with the book again when the rules change. The reader can
-- say what is wrong with a picture instead. `checked_looks` stays, so that the version before this one still runs.

-- One people was drawn with ordinary skin. Without its maker a drawing counts as a poor one and is drawn again.
UPDATE images SET drawn_by = NULL WHERE id = '01a2bafe-7970-78e9-a571-06ea028f9fa4';

-- Jobs that only wait to compare. The start of the app queues a card again when something else is open for it.
DELETE FROM jobs WHERE kind = 'recap_pictures' AND state = 'queued' AND target_id IN (
  SELECT c.id FROM cards c
  JOIN images hero ON hero.id = c.hero_image_id AND hero.drawn_by IS NOT NULL
  JOIN card_images x ON x.card_id = c.id AND x.role = 'gallery'
  JOIN images i ON i.id = x.image_id AND i.origin = 'ai' AND i.deleted_at IS NULL AND i.drawn_by IS NOT NULL
  WHERE NOT EXISTS (SELECT 1 FROM checked_looks l WHERE l.image_id = i.id)
);
