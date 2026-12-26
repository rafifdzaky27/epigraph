-- A picture that was found while the reader was far in the book needs all the chapters that it was judged with. A
-- reader who begins again sees the card for a long time without it. This remembers the cards for which a picture that
-- can be seen from the first chapter on was looked for, so that it is not tried again and again.
CREATE TABLE early_pictures (
  card_id TEXT PRIMARY KEY REFERENCES cards (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  tried_at TEXT NOT NULL
) STRICT;
