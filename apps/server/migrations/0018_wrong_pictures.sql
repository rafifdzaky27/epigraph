-- Pictures that were found wrong by eye: screenshots, a logo, photos of craft work, a 3D model, a plan or a map under a
-- caption about people, armour of the wrong colour, and the same painting in several recaps.
CREATE TEMP TABLE wrong_scene (block_id TEXT PRIMARY KEY, image_id TEXT NOT NULL);
INSERT INTO wrong_scene VALUES
  ('01a2b0ba-0a73-7bad-9f33-c6d37257a137', '01a2acae-5f1c-7522-bf13-0b2fe985b2da'),
  ('01a2b0ae-a9e6-77dc-888a-fd811c692536', '01a2af8c-8974-7cc5-914a-c079e1ff0b1e'),
  ('01a2b0c5-8836-739b-b50c-b30499cc89fb', '01a2b1e7-6e49-70a3-b2ea-0ab7985f3a03'),
  ('01a2afa2-abdf-7f65-a123-391f345a5420', '01a2b0d4-fff9-7f57-83af-51229bfed280'),
  ('01a2afb5-199d-72b4-8f88-faafa749b926', '01a2af8c-0098-7de4-85d7-d4e28e260ae0'),
  ('01a2afaa-040a-7c9b-b2c9-3f9cf49c5bda', '01a2b0ed-08e3-7a56-9772-859cb8ecebd4'),
  ('01a2b0ba-0a7b-7955-b264-a23c2ed8136f', '01a2b1d7-90ee-7732-8e29-54b87722f174'),
  ('01a2b038-1f69-72c5-a4c0-9b5b56518e05', '01a2b147-277a-7516-8fed-e172fe34bb02'),
  ('01a2b099-084c-7bdc-90f5-ea0d63446ac5', '01a2af8f-8aaa-771b-859b-7e0d50ba587b'),
  ('01a2b095-175d-7aed-9623-5a057a0bfbbc', '01a2af8f-8aaa-771b-859b-7e0d50ba587b'),
  ('01a2b0c0-2291-7e18-8cea-fd3362dea879', '01a2ae15-d100-7bb7-b4b8-02e675af1a69'),
  ('01a2b095-17ec-737a-b916-56523db48551', '01a2ae15-d100-7bb7-b4b8-02e675af1a69'),
  ('01a2afab-6dd7-78b6-a063-5178fe9b1aa8', '01a2ae15-d0eb-71f4-a4ee-ceeabfe03e8c'),
  ('01a2b09a-93c2-727a-9782-7a77d2bf985e', '01a2b11b-21c8-725d-beb2-df18f8dffb71'),
  ('01a2afb7-b3f7-7f7d-923a-2592f049e729', '01a2b11b-21c8-725d-beb2-df18f8dffb71'),
  ('01a2afab-6dd1-750d-a3c8-a22c10f419bd', '01a2ad87-0e90-7800-a816-9d3d67cac3d4'),
  ('01a2afa7-0565-7e4a-bf75-ae6e64743741', '01a2ae20-dac5-7943-b5f6-39ca5f1c0061'),
  ('01a2afa9-801e-714a-b3df-f598bff42cc5', '01a2afb6-191c-764e-b7d1-5a251a587b4b'),
  ('01a2b09a-93bd-7af6-9c4b-144e0e26b501', '01a2b190-d61c-7080-8d15-f2c1e3d7a4a4');
-- The title page of a part.
CREATE TEMP TABLE title_page (block_id TEXT PRIMARY KEY, image_id TEXT NOT NULL);
INSERT INTO title_page VALUES
  ('01a2ae1e-8df9-7c53-a86a-abe42da0aaa0', '01a2acae-5c81-7753-901c-65ec88d84276');
-- What the reader changed meanwhile stays.
DELETE FROM wrong_scene WHERE block_id IN (SELECT block_id FROM recap_edits WHERE block_id IS NOT NULL);
DELETE FROM title_page WHERE block_id IN (SELECT block_id FROM recap_edits WHERE block_id IS NOT NULL);
UPDATE users SET rev = rev + 1;

-- The moments are searched again, and drawn when no fan art shows them. The refused picture does not come back.
UPDATE recaps SET
  pictures_state = 'searching',
  wishes = (
    SELECT json_group_array(json(
      CASE WHEN s.block_id IS NULL THEN w.value ELSE json_set(
        json_remove(w.value, '$.found', '$.searched'),
        '$.refused',
        json_insert(coalesce(json_extract(w.value, '$.refused'), json('[]')), '$[#]', s.image_id)
      ) END
    ) ORDER BY w.key)
    FROM json_each(recaps.wishes) w LEFT JOIN wrong_scene s ON s.block_id = json_extract(w.value, '$.blockId')
  )
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.body, '$.blocks') b JOIN wrong_scene s
    ON s.block_id = json_extract(b.value, '$.id') AND s.image_id = json_extract(b.value, '$.imageId')
);
UPDATE recaps SET
  rev = (SELECT rev FROM users WHERE users.id = recaps.owner_id),
  -- Without json() around it, the list from the subquery would be stored as a text.
  body = json_set(body, '$.blocks', json((
    SELECT json_group_array(json(b.value) ORDER BY b.key) FROM json_each(recaps.body, '$.blocks') b
    WHERE NOT EXISTS (
      SELECT 1 FROM (SELECT * FROM wrong_scene UNION ALL SELECT * FROM title_page) s
      WHERE s.block_id = json_extract(b.value, '$.id') AND s.image_id = json_extract(b.value, '$.imageId')
    )
  )))
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.body, '$.blocks') b
    JOIN (SELECT * FROM wrong_scene UNION ALL SELECT * FROM title_page) s
    ON s.block_id = json_extract(b.value, '$.id') AND s.image_id = json_extract(b.value, '$.imageId')
);
UPDATE images SET
  deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  rev = (SELECT rev FROM users WHERE users.id = images.owner_id)
WHERE id IN (SELECT image_id FROM title_page) AND deleted_at IS NULL;

-- Cards show the best of their other pictures, and are drawn when there is none.
CREATE TEMP TABLE wrong_face (card_id TEXT NOT NULL, image_id TEXT NOT NULL, PRIMARY KEY (card_id, image_id));
INSERT INTO wrong_face VALUES
  ('01a2ad6e-8c83-7334-9e6e-14195d8ff6ba', '01a2ae98-2ae9-703a-aedd-d88572d691ad'),
  ('01a2ad68-2cc2-78e9-ae92-9e0409a0127b', '01a2ae83-e28b-7cb1-905c-7438cd21e56b'),
  ('01a2ad6c-f172-7979-96e3-ed03dcd235c1', '01a2ae3b-7df0-7c71-bb58-5cac9c068b4f'),
  ('01a2ad6f-f33c-7e1f-a02a-0f098e3b6871', '01a2ae19-bf73-7351-b301-59c83c68d2fd'),
  ('01a2ad5e-7a2e-77fe-a0dc-69ab115cca76', '01a2ae31-b513-7d9f-b634-c6fc39f92771'),
  ('01a2ad5f-2bc8-7236-bb38-da175261d156', '01a2b201-8292-7e85-8d21-144ffca4cbda'),
  ('01a2ad6c-152c-7234-aec6-a5b9e45a3442', '01a2b204-3a2b-7983-8060-1da9068d7fd5'),
  ('01a2ad71-729d-7af5-9392-6320e74e021c', '01a2ae37-8b1c-7401-bccb-5ea58d7ac4f4'),
  ('01a2ad61-5205-7793-875f-145c88610886', '01a2af8c-0098-7de4-85d7-d4e28e260ae0'),
  ('01a2ad61-5205-7793-875f-145c88610886', '01a2af8c-00b0-751d-b5cc-2550ed9a4f2a'),
  ('01a2ad6c-f183-782e-bd94-43ce00e60c7e', '01a2b20c-e21f-716c-bccb-bd839949ac24'),
  ('01a2ad6c-f183-782e-bd94-43ce00e60c7e', '01a2b20c-e239-74a3-93ae-b3db022f742f');
DELETE FROM wrong_face WHERE EXISTS (
  SELECT 1 FROM cards c WHERE c.id = wrong_face.card_id AND c.user_hero_image_id = wrong_face.image_id
);
DELETE FROM card_images WHERE (card_id, image_id) IN (SELECT card_id, image_id FROM wrong_face);
UPDATE cards SET
  rev = (SELECT rev FROM users WHERE users.id = cards.owner_id),
  hero_image_id = (
    SELECT x.image_id FROM card_images x JOIN images i ON i.id = x.image_id AND i.deleted_at IS NULL
    WHERE x.card_id = cards.id AND x.role = 'gallery' AND (x.fit IS NULL OR x.fit >= 3)
    ORDER BY x.fit IS NULL, x.fit DESC, x.created_at LIMIT 1
  )
WHERE (id, hero_image_id) IN (SELECT card_id, image_id FROM wrong_face);
UPDATE picture_rounds SET undrawn = NULL
WHERE card_id IN (SELECT card_id FROM wrong_face) AND card_id <> '01a2ad6c-f183-782e-bd94-43ce00e60c7e';
-- The book has not said yet what this one looks like.
UPDATE picture_rounds SET undrawn = 1 WHERE card_id = '01a2ad6c-f183-782e-bd94-43ce00e60c7e';

DROP TABLE wrong_scene;
DROP TABLE title_page;
DROP TABLE wrong_face;
