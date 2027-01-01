-- The place of the kind in `JOB_PRIORITY` has changed, and jobs keep the one they were queued with.
UPDATE jobs SET priority = 25 WHERE kind = 'book_spine' AND priority = 50;
