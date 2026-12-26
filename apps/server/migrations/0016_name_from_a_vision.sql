-- An early recap took the name that a person is called in a vision for another name of that person. The present
-- prompt leaves such names out.
UPDATE users SET rev = rev + 1
WHERE id IN (SELECT owner_id FROM card_names WHERE id = '01a2ad6c-f184-795b-b1a4-2469bfbc47ae');

UPDATE cards SET rev = (SELECT u.rev FROM users u WHERE u.id = cards.owner_id)
WHERE id IN (SELECT card_id FROM card_names WHERE id = '01a2ad6c-f184-795b-b1a4-2469bfbc47ae');

DELETE FROM deps WHERE entity = 'card_name' AND entity_id = '01a2ad6c-f184-795b-b1a4-2469bfbc47ae';
DELETE FROM card_names WHERE id = '01a2ad6c-f184-795b-b1a4-2469bfbc47ae';
