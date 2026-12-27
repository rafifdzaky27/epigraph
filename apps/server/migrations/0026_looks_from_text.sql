-- Many cards of small parts hold no fact about looks, although the chapter describes the person. Drawings made from
-- such a card could contradict the book. This remembers which drawings were compared with the text of the chapters.
CREATE TABLE checked_looks (
  image_id TEXT PRIMARY KEY REFERENCES images (id) ON DELETE CASCADE,
  checked_at TEXT NOT NULL
) STRICT;
