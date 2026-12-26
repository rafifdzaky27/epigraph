-- The order for this drawing added a man whom the scene does not have, with the portrait of somebody else. The
-- scene is drawn again. The old drawing stays until there is a better one.
UPDATE recaps SET pictures_state = 'searching', wishes = (
  SELECT json_group_array(json(
    CASE WHEN json_extract(w.value, '$.blockId') = '01a2b0ba-0a78-7191-afe4-e81b845c20bd'
    THEN json_remove(w.value, '$.drawn') ELSE w.value END
  ) ORDER BY w.key)
  FROM json_each(recaps.wishes) w
)
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.wishes) w
  WHERE json_extract(w.value, '$.blockId') = '01a2b0ba-0a78-7191-afe4-e81b845c20bd'
);
