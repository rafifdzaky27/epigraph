-- The first version of the picture rules left a chapter about a death without any. It is asked once more.
UPDATE recaps SET body = json_set(body, '$.version', 1) WHERE wishes = '[]';

-- Drawings that were found wrong by eye and that the present rules refuse or avoid: a wounded man who sits and
-- watches, a see-through dress, and two people drawn as cartoons. Each stays until there is a better one.
UPDATE recaps SET wishes = (
  SELECT json_group_array(json(
    CASE WHEN json_extract(w.value, '$.blockId') IN (
      '01a2afaa-9bc0-71d6-aa02-5106e44745a1',
      '01a2afb1-7555-786d-9294-ce2a58118a5a',
      '01a2afb5-d7c2-78b5-b123-f3d80307d090',
      '01a2afbb-b5ec-7180-9e8f-9d94d929ad9b'
    ) THEN json_remove(w.value, '$.drawn') ELSE w.value END
  ) ORDER BY w.key)
  FROM json_each(recaps.wishes) w
)
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.wishes) w
  WHERE json_extract(w.value, '$.blockId') IN (
    '01a2afaa-9bc0-71d6-aa02-5106e44745a1',
    '01a2afb1-7555-786d-9294-ce2a58118a5a',
    '01a2afb5-d7c2-78b5-b123-f3d80307d090',
    '01a2afbb-b5ec-7180-9e8f-9d94d929ad9b'
  )
);
