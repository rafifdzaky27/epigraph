-- Colours are chosen in a new way. Without a palette, a picture gets a new one at the next start.
UPDATE images SET palette = NULL;

-- Every recap searches again: for illustrations of the book, for the cards that it names, and for a first
-- picture of each of its cards. Where the reader removed a picture, the recap stays as it is.
UPDATE recaps SET pictures_state = 'searching'
WHERE id NOT IN (SELECT recap_id FROM recap_edits WHERE removed = 1);
