-- The order for this card did not tell how the people look, because only the card of one of them says it. The card
-- is drawn again. The old drawing stays until there is a better one.
UPDATE images SET drawn_by = 'codex without looks of members'
WHERE id = '01a2b427-637e-7241-b4a0-133159e47c7a' AND origin = 'ai' AND drawn_by = 'codex';
