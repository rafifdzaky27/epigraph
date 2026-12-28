-- What the check said about drawings that it refused, to see which faults come again. The reader never sees it.
CREATE TABLE refused_drawings (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  -- Null for a moment of a recap.
  card_id TEXT REFERENCES cards (id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  -- The words that the painter got.
  ordered TEXT NOT NULL,
  verdict TEXT NOT NULL,
  fit INTEGER NOT NULL,
  reason TEXT,
  ai_logic INTEGER NOT NULL,
  refused_at TEXT NOT NULL
) STRICT;
CREATE INDEX refused_drawings_book ON refused_drawings (book_id);
CREATE INDEX refused_drawings_card ON refused_drawings (card_id);
