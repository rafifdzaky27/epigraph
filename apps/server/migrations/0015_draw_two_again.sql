-- Two of the drawings of 0014 were refused three times, because no try was told what was wrong with the one before.
UPDATE recaps SET pictures_state = 'searching', wishes = (
  SELECT json_group_array(json(
    CASE WHEN json_extract(w.value, '$.blockId') IN (
      '01a2afaa-9bc0-71d6-aa02-5106e44745a1',
      '01a2afb5-d7c2-78b5-b123-f3d80307d090'
    ) THEN json_remove(w.value, '$.drawn') ELSE w.value END
  ) ORDER BY w.key)
  FROM json_each(recaps.wishes) w
)
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.wishes) w
  WHERE json_extract(w.value, '$.blockId') IN (
    '01a2afaa-9bc0-71d6-aa02-5106e44745a1',
    '01a2afb5-d7c2-78b5-b123-f3d80307d090'
  )
);
