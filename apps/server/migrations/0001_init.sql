-- Rules for all tables:
-- * Ids are UUIDv7 text. Times are ISO 8601 text in UTC.
-- * Every table with reader data has owner_id, and every query filters by it.
-- * `rev` comes from users.rev, which only grows. A row that looks different on a device gets a new rev.
-- * Derived content (made from chapters by the AI or the importer) lists its chapters in `deps`.
-- * Text written by the reader lives in columns that start with user_ or in rows with origin 'user'.
-- * Rows with deleted_at are never sent and never removed.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 0),
  kosync_username TEXT UNIQUE,
  -- SHA-256 of the key that reading apps send in X-Auth-Key.
  kosync_key_hash TEXT,
  kosync_seen_at TEXT,
  kosync_device TEXT,
  created_at TEXT NOT NULL,
  CHECK ((kosync_username IS NULL) = (kosync_key_hash IS NULL))
) STRICT;

CREATE TABLE settings (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE REFERENCES users (id),
  show_unread_titles INTEGER NOT NULL DEFAULT 0 CHECK (show_unread_titles IN (0, 1)),
  rev INTEGER NOT NULL
) STRICT;

-- One row per stored file. The file lies in DATA_DIR/files under its SHA-256 and never changes.
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX files_sha256 ON files (sha256);

CREATE TABLE series (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  name TEXT NOT NULL CHECK (name <> ''),
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE UNIQUE INDEX series_name ON series (owner_id, name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE books (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  series_id TEXT REFERENCES series (id),
  series_number INTEGER CHECK (series_number >= 1),
  -- A draft waits for the chapter check and is not synced.
  state TEXT NOT NULL CHECK (state IN ('draft', 'active')),
  title TEXT NOT NULL,
  author TEXT,
  language TEXT,
  file_id TEXT NOT NULL REFERENCES files (id),
  file_sha256 TEXT NOT NULL,
  -- Partial MD5 as KOReader computes it. Reading apps name a document by this value.
  kosync_document TEXT NOT NULL,
  suggested_series TEXT,
  suggested_series_number INTEGER,
  cover_image_id TEXT REFERENCES images (id) DEFERRABLE INITIALLY DEFERRED,
  user_hero_image_id TEXT REFERENCES images (id) DEFERRABLE INITIALLY DEFERRED,
  -- JSON `Palette` and data URL of the hero picture, or of the cover.
  palette TEXT CHECK (palette IS NULL OR json_valid(palette)),
  backdrop TEXT CHECK (length(backdrop) <= 4096),
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK ((series_id IS NULL) = (series_number IS NULL))
) STRICT;
CREATE UNIQUE INDEX books_file ON books (owner_id, file_sha256) WHERE deleted_at IS NULL;
CREATE INDEX books_series ON books (series_id, series_number);
CREATE INDEX books_kosync ON books (owner_id, kosync_document);

CREATE TABLE chapters (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  -- Reading order of all sections, the excluded ones too.
  ord INTEGER NOT NULL CHECK (ord >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('prelude', 'prologue', 'chapter', 'interlude', 'epilogue', 'other')),
  number INTEGER CHECK (number >= 0),
  title TEXT,
  part_ord INTEGER CHECK (part_ord >= 1),
  part_title TEXT,
  -- 0 for title pages and similar sections. They are not synced and do not count.
  included INTEGER NOT NULL DEFAULT 1 CHECK (included IN (0, 1)),
  -- 1 after the reader asked for this title.
  title_revealed INTEGER NOT NULL DEFAULT 0 CHECK (title_revealed IN (0, 1)),
  words INTEGER NOT NULL CHECK (words >= 0),
  -- Where the chapter begins: index in the EPUB spine and the id of an element in that file.
  spine_index INTEGER NOT NULL CHECK (spine_index >= 0),
  anchor TEXT,
  recap_state TEXT NOT NULL DEFAULT 'none'
    CHECK (recap_state IN ('none', 'queued', 'running', 'ready', 'failed', 'held')),
  recap_error TEXT,
  recap_job_id TEXT,
  rev INTEGER NOT NULL,
  -- Plain text, paragraphs separated by one empty line. Last column, because it is long and rarely read.
  text TEXT NOT NULL,
  UNIQUE (book_id, ord)
) STRICT;

CREATE TABLE reads (
  owner_id TEXT NOT NULL REFERENCES users (id),
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  PRIMARY KEY (owner_id, chapter_id)
) STRICT, WITHOUT ROWID;

-- A row is visible when it has at least one dependency and all of them are in `reads`.
CREATE TABLE deps (
  entity TEXT NOT NULL CHECK (entity IN (
    'recap', 'card_name', 'card_fact', 'card_summary', 'relationship',
    'mystery', 'clue', 'mystery_answer', 'question', 'image'
  )),
  entity_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  PRIMARY KEY (entity, entity_id, chapter_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX deps_chapter ON deps (chapter_id, entity, entity_id);

-- Full text search for questions. One passage is one or a few paragraphs of a chapter.
CREATE TABLE passages (
  id INTEGER PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  text TEXT NOT NULL,
  UNIQUE (chapter_id, ord)
) STRICT;
CREATE INDEX passages_book ON passages (book_id);
CREATE VIRTUAL TABLE passages_fts USING fts5 (
  text, content = 'passages', content_rowid = 'id', tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE TRIGGER passages_insert AFTER INSERT ON passages BEGIN
  INSERT INTO passages_fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER passages_delete AFTER DELETE ON passages BEGIN
  INSERT INTO passages_fts (passages_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER passages_update AFTER UPDATE OF text ON passages BEGIN
  INSERT INTO passages_fts (passages_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO passages_fts (rowid, text) VALUES (new.id, new.text);
END;

CREATE TABLE recaps (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  -- JSON `RecapBody`, without the reader's changes from recap_edits.
  body TEXT NOT NULL CHECK (json_valid(body)),
  -- 1 while the spoiler check holds it back. The body is sent only after user_revealed_at is set.
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
  user_revealed_at TEXT,
  pictures_state TEXT NOT NULL CHECK (pictures_state IN ('searching', 'done')),
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (owner_id, chapter_id)
) STRICT;
CREATE INDEX recaps_book ON recaps (book_id);

-- What the reader changed in a recap. Applied to the body whenever it is sent.
CREATE TABLE recap_edits (
  recap_id TEXT NOT NULL REFERENCES recaps (id) ON DELETE CASCADE,
  block_id TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  image_id TEXT REFERENCES images (id),
  at TEXT NOT NULL,
  PRIMARY KEY (recap_id, block_id)
) STRICT, WITHOUT ROWID;

-- Cards, relationships and mysteries belong to a series, or to a book without one: exactly one is set.
CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  series_id TEXT REFERENCES series (id),
  book_id TEXT REFERENCES books (id),
  kind TEXT NOT NULL CHECK (kind IN ('character', 'place', 'group', 'creature', 'object', 'term')),
  user_name TEXT,
  user_aliases TEXT CHECK (user_aliases IS NULL OR json_valid(user_aliases)),
  user_summary TEXT,
  user_hero_image_id TEXT REFERENCES images (id),
  -- 1 after the reader removed the picture, so that no picture is chosen automatically again.
  user_hero_removed INTEGER NOT NULL DEFAULT 0 CHECK (user_hero_removed IN (0, 1)),
  hero_image_id TEXT REFERENCES images (id),
  seen_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK ((series_id IS NULL) <> (book_id IS NULL))
) STRICT;
CREATE INDEX cards_series ON cards (series_id) WHERE series_id IS NOT NULL;
CREATE INDEX cards_book ON cards (book_id) WHERE book_id IS NOT NULL;

-- A name can be a spoiler of its own, so each one has dependencies. The newest visible 'name' is shown and
-- all other visible ones are aliases.
CREATE TABLE card_names (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name <> ''),
  role TEXT NOT NULL CHECK (role IN ('name', 'alias')),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX card_names_card ON card_names (card_id);
CREATE INDEX card_names_name ON card_names (owner_id, name COLLATE NOCASE);

CREATE TABLE card_facts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (text <> ''),
  quote TEXT,
  -- 1 when an illustrator could draw it.
  visual INTEGER NOT NULL DEFAULT 0 CHECK (visual IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX card_facts_card ON card_facts (card_id);
CREATE INDEX card_facts_chapter ON card_facts (chapter_id);

CREATE TABLE card_summaries (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (text <> ''),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX card_summaries_card ON card_summaries (card_id, id);

CREATE TABLE relationships (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  series_id TEXT REFERENCES series (id),
  book_id TEXT REFERENCES books (id),
  from_card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  to_card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN (
    'parent', 'sibling', 'spouse', 'relative', 'serves', 'member', 'leads', 'ally', 'enemy', 'same_as', 'other'
  )),
  label TEXT NOT NULL CHECK (label <> ''),
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  quote TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (from_card_id <> to_card_id),
  CHECK ((series_id IS NULL) <> (book_id IS NULL))
) STRICT;
CREATE INDEX relationships_from ON relationships (from_card_id);
CREATE INDEX relationships_to ON relationships (to_card_id);
CREATE INDEX relationships_series ON relationships (series_id);
CREATE INDEX relationships_book ON relationships (book_id);

CREATE TABLE mysteries (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  series_id TEXT REFERENCES series (id),
  book_id TEXT REFERENCES books (id),
  question TEXT NOT NULL CHECK (question <> ''),
  -- Mysteries with origin 'user' are always visible and have no deps.
  origin TEXT NOT NULL CHECK (origin IN ('ai', 'user')),
  user_status TEXT CHECK (user_status IN ('open', 'solved')),
  user_answer TEXT,
  user_theory TEXT,
  seen_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK ((series_id IS NULL) <> (book_id IS NULL))
) STRICT;
CREATE INDEX mysteries_series ON mysteries (series_id);
CREATE INDEX mysteries_book ON mysteries (book_id);

CREATE TABLE mystery_cards (
  mystery_id TEXT NOT NULL REFERENCES mysteries (id) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  -- The chapter that made the connection. Null when the reader made it.
  chapter_id TEXT REFERENCES chapters (id) ON DELETE CASCADE,
  PRIMARY KEY (mystery_id, card_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX mystery_cards_card ON mystery_cards (card_id);

CREATE TABLE clues (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  mystery_id TEXT NOT NULL REFERENCES mysteries (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (text <> ''),
  quote TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('ai', 'user')),
  created_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE INDEX clues_mystery ON clues (mystery_id);
CREATE INDEX clues_chapter ON clues (chapter_id);

CREATE TABLE mystery_answers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  mystery_id TEXT NOT NULL REFERENCES mysteries (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (text <> ''),
  -- JSON `Source[]`.
  sources TEXT NOT NULL CHECK (json_valid(sources)),
  user_state TEXT NOT NULL DEFAULT 'proposed' CHECK (user_state IN ('proposed', 'accepted', 'rejected')),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX mystery_answers_mystery ON mystery_answers (mystery_id);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (text <> ''),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'done', 'failed', 'held')),
  -- JSON `AnswerBody`. Its chapters are in deps.
  answer TEXT CHECK (answer IS NULL OR json_valid(answer)),
  user_revealed_at TEXT,
  scope TEXT NOT NULL,
  mystery_id TEXT REFERENCES mysteries (id),
  error TEXT,
  job_id TEXT,
  asked_at TEXT NOT NULL,
  rev INTEGER NOT NULL,
  CHECK (state NOT IN ('done', 'held') OR answer IS NOT NULL)
) STRICT;
CREATE INDEX questions_book ON questions (book_id, asked_at);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id),
  target_type TEXT NOT NULL CHECK (target_type IN ('book', 'chapter', 'card', 'mystery')),
  target_id TEXT NOT NULL,
  text TEXT NOT NULL CHECK (text <> ''),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  rev INTEGER NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE INDEX notes_book ON notes (book_id, updated_at);
CREATE INDEX notes_target ON notes (target_type, target_id);

CREATE TABLE images (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  origin TEXT NOT NULL CHECK (origin IN ('book', 'fanart', 'ai', 'link')),
  -- 1 for the cover and for pictures the reader pasted. They need no deps.
  always_visible INTEGER NOT NULL DEFAULT 0 CHECK (always_visible IN (0, 1)),
  -- 1 when it may be a spoiler. Only the blurred file is sent until user_revealed_at is set.
  doubtful INTEGER NOT NULL DEFAULT 0 CHECK (doubtful IN (0, 1)),
  user_revealed_at TEXT,
  -- For pictures from the book: the chapter that unlocks them.
  chapter_id TEXT REFERENCES chapters (id) ON DELETE CASCADE,
  description TEXT,
  artist TEXT,
  source_name TEXT,
  source_url TEXT,
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  palette TEXT CHECK (palette IS NULL OR json_valid(palette)),
  -- Perceptual hash, for finding doubles and results close to a reference.
  phash TEXT,
  blur_file_id TEXT NOT NULL REFERENCES files (id),
  thumb_file_id TEXT NOT NULL REFERENCES files (id),
  screen_file_id TEXT NOT NULL REFERENCES files (id),
  original_file_id TEXT NOT NULL REFERENCES files (id),
  close_to_reference INTEGER NOT NULL DEFAULT 0 CHECK (close_to_reference IN (0, 1)),
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE INDEX images_book ON images (book_id);
CREATE INDEX images_chapter ON images (chapter_id);

CREATE TABLE image_references (
  image_id TEXT NOT NULL REFERENCES images (id) ON DELETE CASCADE,
  reference_image_id TEXT NOT NULL REFERENCES images (id) ON DELETE CASCADE,
  PRIMARY KEY (image_id, reference_image_id),
  CHECK (image_id <> reference_image_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE card_images (
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  image_id TEXT NOT NULL REFERENCES images (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('gallery', 'reference')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (card_id, image_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX card_images_image ON card_images (image_id);

CREATE TABLE picture_requests (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'generate')),
  -- JSON `PictureTarget`, and the same as "type:id" or "recap_block:recap:block" for lookups.
  target TEXT NOT NULL CHECK (json_valid(target)),
  target_key TEXT NOT NULL,
  another_angle_of TEXT REFERENCES picture_requests (id),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'done', 'failed')),
  error TEXT,
  job_id TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX picture_requests_target ON picture_requests (owner_id, target_key, kind, id);

CREATE TABLE picture_references (
  request_id TEXT NOT NULL REFERENCES picture_requests (id) ON DELETE CASCADE,
  image_id TEXT NOT NULL REFERENCES images (id) ON DELETE CASCADE,
  PRIMARY KEY (request_id, image_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE picture_candidates (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  request_id TEXT NOT NULL REFERENCES picture_requests (id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('book', 'fanart', 'ai', 'link')),
  doubtful INTEGER NOT NULL DEFAULT 0 CHECK (doubtful IN (0, 1)),
  user_revealed_at TEXT,
  description TEXT,
  artist TEXT,
  source_name TEXT,
  source_url TEXT,
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  phash TEXT,
  blur_file_id TEXT NOT NULL REFERENCES files (id),
  thumb_file_id TEXT NOT NULL REFERENCES files (id),
  screen_file_id TEXT NOT NULL REFERENCES files (id),
  original_file_id TEXT NOT NULL REFERENCES files (id),
  close_to_reference INTEGER NOT NULL DEFAULT 0 CHECK (close_to_reference IN (0, 1)),
  -- JSON array of the chapter ids that support the picture. Copied to deps when it is chosen.
  chapter_ids TEXT NOT NULL CHECK (json_valid(chapter_ids)),
  image_id TEXT REFERENCES images (id),
  created_at TEXT NOT NULL,
  UNIQUE (request_id, ord)
) STRICT;

-- Results of web image searches, kept so that the same search is not sent twice.
CREATE TABLE picture_searches (
  query TEXT PRIMARY KEY,
  results TEXT NOT NULL CHECK (json_valid(results)),
  fetched_at TEXT NOT NULL
) STRICT;

CREATE TABLE picture_usage (
  owner_id TEXT NOT NULL REFERENCES users (id),
  -- UTC date, because the free quota resets at midnight UTC.
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
  PRIMARY KEY (owner_id, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  kind TEXT NOT NULL CHECK (kind IN (
    'question', 'picture_search', 'picture_generate', 'recap', 'recap_pictures', 'book_images'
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
CREATE UNIQUE INDEX jobs_dedupe ON jobs (owner_id, dedupe_key) WHERE state IN ('queued', 'running', 'paused');
CREATE INDEX jobs_next ON jobs (priority, ord, id) WHERE state IN ('queued', 'paused');
CREATE INDEX jobs_open ON jobs (owner_id, state);

-- Last known state of each AI engine, so that a restart does not forget a reached limit.
CREATE TABLE engine_state (
  engine TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('ok', 'usage_limit', 'login_required', 'access_denied', 'unavailable')),
  resets_at TEXT,
  windows TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(windows)),
  checked_at TEXT NOT NULL
) STRICT;

CREATE TABLE ai_calls (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  job_id TEXT,
  engine TEXT NOT NULL,
  task TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('main', 'light')),
  -- Null when the call succeeded.
  failure TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL,
  at TEXT NOT NULL
) STRICT;
CREATE INDEX ai_calls_at ON ai_calls (owner_id, at);

-- Operations from devices. An op_id that is already here is not applied again.
CREATE TABLE ops (
  op_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  type TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  status TEXT NOT NULL CHECK (status IN ('applied', 'rejected')),
  error TEXT,
  at TEXT NOT NULL,
  applied_at TEXT NOT NULL
) STRICT;

CREATE TABLE kosync_progress (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  document TEXT NOT NULL,
  -- Null while no book in the library has this document value.
  book_id TEXT REFERENCES books (id) ON DELETE SET NULL,
  chapter_id TEXT REFERENCES chapters (id) ON DELETE SET NULL,
  progress TEXT NOT NULL,
  percentage REAL NOT NULL,
  device TEXT,
  device_id TEXT,
  at TEXT NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1)),
  rev INTEGER NOT NULL,
  UNIQUE (owner_id, document)
) STRICT;
CREATE INDEX kosync_progress_book ON kosync_progress (book_id);
