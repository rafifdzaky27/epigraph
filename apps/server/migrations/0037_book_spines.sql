-- A photo of the real spine for the shelf. `spine_searched_at` stays null until the search has ended, also without one.
ALTER TABLE books ADD COLUMN spine_file_id TEXT REFERENCES files (id);
ALTER TABLE books ADD COLUMN spine_width INTEGER;
ALTER TABLE books ADD COLUMN spine_height INTEGER;
ALTER TABLE books ADD COLUMN spine_source_url TEXT;
ALTER TABLE books ADD COLUMN spine_searched_at TEXT;

-- The list of kinds can only grow in a new table. Nothing refers to this one with a foreign key.
CREATE TABLE jobs_new (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  kind TEXT NOT NULL CHECK (kind IN (
    'question', 'picture_search', 'picture_generate', 'recap', 'recap_pictures', 'book_images', 'book_spine'
  )),
  priority INTEGER NOT NULL,
  -- Reading order for recaps, 0 for other kinds.
  ord INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'paused', 'failed', 'done', 'cancelled')),
  book_id TEXT REFERENCES books (id) ON DELETE CASCADE,
  chapter_id TEXT REFERENCES chapters (id) ON DELETE CASCADE,
  target_id TEXT,
  -- Two unfinished jobs never share a key.
  dedupe_key TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  -- The earliest time to run, for retries and paused jobs.
  run_after TEXT,
  error TEXT,
  -- For the log only. Never contains story text.
  error_detail TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
) STRICT;
INSERT INTO jobs_new (id, owner_id, kind, priority, ord, state, book_id, chapter_id, target_id, dedupe_key, attempts,
  run_after, error, error_detail, created_at, started_at, finished_at)
SELECT id, owner_id, kind, priority, ord, state, book_id, chapter_id, target_id, dedupe_key, attempts,
  run_after, error, error_detail, created_at, started_at, finished_at FROM jobs;
DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;
CREATE UNIQUE INDEX jobs_dedupe ON jobs (owner_id, dedupe_key) WHERE state IN ('queued', 'running', 'paused');
CREATE INDEX jobs_next ON jobs (priority, ord, id) WHERE state IN ('queued', 'paused');
CREATE INDEX jobs_open ON jobs (owner_id, state);
