-- "The story so far": what happened in a book, for a reader who begins a later one of its series. A row that the AI wrote
-- rests on every chapter it tells about. The one from the recaps stands in while there is none.
CREATE TABLE book_stories (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  written_by TEXT NOT NULL CHECK (written_by IN ('ai', 'recaps')),
  -- JSON `StoryBody`.
  body TEXT NOT NULL CHECK (json_valid(body)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX book_stories_book ON book_stories (book_id);

-- The same table with one more entity. SQLite cannot change a CHECK in place.
CREATE TABLE deps_new (
  entity TEXT NOT NULL CHECK (entity IN (
    'recap', 'card_name', 'card_fact', 'card_summary', 'relationship',
    'mystery', 'clue', 'mystery_answer', 'question', 'image', 'book_story'
  )),
  entity_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  PRIMARY KEY (entity, entity_id, chapter_id)
) STRICT, WITHOUT ROWID;
INSERT INTO deps_new (entity, entity_id, chapter_id) SELECT entity, entity_id, chapter_id FROM deps;
DROP TABLE deps;
ALTER TABLE deps_new RENAME TO deps;
CREATE INDEX deps_chapter ON deps (chapter_id, entity, entity_id);
