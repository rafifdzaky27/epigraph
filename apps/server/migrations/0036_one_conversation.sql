-- A question shows in every book of its series. Devices ask only for rows that changed.
UPDATE users SET rev = rev + 1 WHERE id IN (SELECT owner_id FROM questions);
UPDATE questions SET rev = (SELECT u.rev FROM users u WHERE u.id = questions.owner_id)
WHERE book_id IN (SELECT id FROM books WHERE series_id IS NOT NULL);

-- 1 while a recap was made before its chapter is ticked.
ALTER TABLE recaps ADD COLUMN ahead INTEGER NOT NULL DEFAULT 0 CHECK (ahead IN (0, 1));
