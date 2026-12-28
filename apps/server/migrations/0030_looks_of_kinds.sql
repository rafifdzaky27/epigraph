-- Looks are read from every chapter up to the last one of a card, and a drawing without a lasting look is refused.
-- No book had been finished with the first logic, so those that were added with it go on with this one.
UPDATE books SET ai_logic = 2 WHERE ai_logic = 1;

-- Drawings of a people, a kind of animal or an idea are compared once more. For a person this went well.
DELETE FROM checked_looks WHERE image_id IN (
  SELECT x.image_id FROM card_images x JOIN cards c ON c.id = x.card_id WHERE c.kind IN ('group', 'creature', 'term')
);

-- One animal has its legs in a strange order. Without its maker a drawing counts as a poor one and is drawn again.
UPDATE images SET drawn_by = NULL WHERE id = '01a2bb0c-646d-710d-9930-3d3d27507236';

-- Three scenes show a flat wooden bridge as a roof or as an arch with railings. They are drawn again, and the old
-- drawings stay until there are better ones.
UPDATE recaps SET pictures_state = 'searching', wishes = (
  SELECT json_group_array(json(
    CASE WHEN json_extract(w.value, '$.blockId') IN (
      '01a2b0ba-0a7b-7955-b264-a23c2ed8136f',
      '01a2b09a-93bd-7af6-9c4b-144e0e26b501',
      '01a2afab-6dd1-750d-a3c8-a22c10f419bd'
    ) THEN json_remove(w.value, '$.drawn') ELSE w.value END
  ) ORDER BY w.key)
  FROM json_each(recaps.wishes) w
)
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.wishes) w WHERE json_extract(w.value, '$.blockId') IN (
    '01a2b0ba-0a7b-7955-b264-a23c2ed8136f',
    '01a2b09a-93bd-7af6-9c4b-144e0e26b501',
    '01a2afab-6dd1-750d-a3c8-a22c10f419bd'
  )
);
