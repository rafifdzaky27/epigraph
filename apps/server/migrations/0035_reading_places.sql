-- Where the reader is in the text of a book, on whichever device that was last. The id is the id of the book.
CREATE TABLE reading_places (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  -- Characters of the chapter before the place. Pictures and breaks between scenes do not count.
  offset INTEGER NOT NULL,
  share REAL NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  at TEXT NOT NULL,
  rev INTEGER NOT NULL
) STRICT;
CREATE INDEX reading_places_owner ON reading_places (owner_id, rev);
CREATE INDEX reading_places_book ON reading_places (book_id);
CREATE INDEX reading_places_chapter ON reading_places (chapter_id);

CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  offset INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  rev INTEGER NOT NULL
) STRICT;
CREATE INDEX bookmarks_owner ON bookmarks (owner_id, rev);
CREATE INDEX bookmarks_book ON bookmarks (book_id);
CREATE INDEX bookmarks_chapter ON bookmarks (chapter_id);
