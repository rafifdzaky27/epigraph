-- A novella stands between two books, for example at 2.5, and a prequel before the first one. `series_number` takes
-- whole numbers from 1 only. A new table for books would touch every row that refers to one, so the place gets its
-- own column. The old column stays filled because of its check, and nothing reads it any more.
ALTER TABLE books ADD COLUMN series_place REAL CHECK (series_place >= 0);
UPDATE books SET series_place = series_number;

ALTER TABLE books ADD COLUMN suggested_series_place REAL CHECK (suggested_series_place >= 0);
UPDATE books SET suggested_series_place = suggested_series_number;

-- Two books at one place would share the keys that prompts use for their chapters.
CREATE UNIQUE INDEX books_place ON books (series_id, series_place)
  WHERE series_id IS NOT NULL AND state = 'active' AND deleted_at IS NULL;
