-- What the land, plants, animals and buildings of a book look like, with a quote from its text. A program that draws
-- fills everything that nobody told it with the countryside of old Europe. For the server only.
CREATE TABLE world_facts (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  -- The place for which it holds, or 'everywhere'.
  place TEXT NOT NULL,
  text TEXT NOT NULL,
  quote TEXT NOT NULL
) STRICT;
CREATE INDEX world_facts_chapter ON world_facts (chapter_id);

-- Chapters that were read for it, also those that tell nothing.
CREATE TABLE world_reads (
  chapter_id TEXT PRIMARY KEY REFERENCES chapters (id) ON DELETE CASCADE,
  read_at TEXT NOT NULL
) STRICT;

-- Every drawing of a card is compared once more, now also with its world.
DELETE FROM checked_looks;
