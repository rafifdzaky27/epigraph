-- What a call really cost, and how full the limits were after it. Before this nobody could tell which part of
-- the limit belongs to this app. `windows` is the JSON list that the engine reported, or null.
ALTER TABLE ai_calls ADD COLUMN model TEXT;
ALTER TABLE ai_calls ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_calls ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_calls ADD COLUMN windows TEXT CHECK (windows IS NULL OR json_valid(windows));
