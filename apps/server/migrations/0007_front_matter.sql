-- Acknowledgments and the captions of maps were read as sections of the story. They leave the list, with what was
-- written about them. The ticks stay, because later texts depend on them.
UPDATE users SET rev = rev + 1;

CREATE TEMP TABLE no_story AS
SELECT c.id FROM chapters c
WHERE c.kind = 'other' AND c.included = 1 AND c.number IS NULL AND c.title IS NULL
  AND (c.words < 40 OR lower(substr(c.text, 1, 12)) IN ('acknowledgme', 'acknowledgem'))
  AND EXISTS (SELECT 1 FROM chapters n WHERE n.book_id = c.book_id AND n.kind = 'chapter' AND n.number IS NOT NULL);

UPDATE cards SET rev = (SELECT u.rev FROM users u WHERE u.id = cards.owner_id)
WHERE id IN (SELECT card_id FROM card_facts WHERE chapter_id IN (SELECT id FROM no_story));
DELETE FROM deps WHERE entity = 'card_fact'
  AND entity_id IN (SELECT id FROM card_facts WHERE chapter_id IN (SELECT id FROM no_story));
DELETE FROM card_facts WHERE chapter_id IN (SELECT id FROM no_story);
UPDATE recaps SET rev = (SELECT u.rev FROM users u WHERE u.id = recaps.owner_id)
WHERE chapter_id IN (SELECT id FROM no_story);
UPDATE books SET rev = (SELECT u.rev FROM users u WHERE u.id = books.owner_id)
WHERE id IN (SELECT book_id FROM chapters WHERE id IN (SELECT id FROM no_story));
UPDATE chapters SET included = 0, rev = (SELECT u.rev FROM users u WHERE u.id = chapters.owner_id)
WHERE id IN (SELECT id FROM no_story);

DROP TABLE no_story;
