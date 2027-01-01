-- A blocked search waits 30 minutes now. The jobs that were told to wait six hours start at once.
UPDATE jobs SET run_after = NULL, error = NULL WHERE kind = 'book_spine' AND state = 'queued';
