-- What the reader said about the replaced picture when they asked, because the rating keeps only the last words.
ALTER TABLE picture_requests ADD COLUMN complaint TEXT CHECK (complaint IS NULL OR json_valid(complaint));
