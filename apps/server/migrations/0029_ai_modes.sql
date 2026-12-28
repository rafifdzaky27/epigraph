-- How much AI work a book gets. Chosen once, when the book is added, so that a whole book is made in one way.
-- Books from before there was a choice were made with everything.
ALTER TABLE books ADD COLUMN ai_mode TEXT NOT NULL DEFAULT 'high' CHECK (ai_mode IN ('low', 'medium', 'high'));
-- The `AI_LOGIC` that a book was added with. Later ones never change what it has already.
ALTER TABLE books ADD COLUMN ai_logic INTEGER NOT NULL DEFAULT 1;

-- What a recap was made with. Null for those from before.
ALTER TABLE recaps ADD COLUMN ai_mode TEXT;
ALTER TABLE recaps ADD COLUMN ai_logic INTEGER;

-- The use of the AI for each book. Without a reference, because it outlives a removed book.
ALTER TABLE ai_calls ADD COLUMN book_id TEXT;
ALTER TABLE ai_calls ADD COLUMN ai_mode TEXT;
ALTER TABLE ai_calls ADD COLUMN ai_logic INTEGER;
ALTER TABLE ai_calls ADD COLUMN effort TEXT;
UPDATE ai_calls SET book_id = (SELECT j.book_id FROM jobs j WHERE j.id = ai_calls.job_id);
CREATE INDEX ai_calls_book ON ai_calls (book_id);

-- How the subject of a card looks, as read from these chapters. Reading them again costs as much as a recap.
CREATE TABLE card_looks (
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  -- The name in the question and the ids of the chapters that were read, as JSON.
  asked TEXT NOT NULL CHECK (json_valid(asked)),
  facts TEXT NOT NULL CHECK (json_valid(facts)),
  PRIMARY KEY (card_id, asked)
) STRICT, WITHOUT ROWID;
