-- The painter did not get the summary of a card, which for a small part is the only place that tells how somebody
-- looks. A stout man with curly hair came out thin, and a lord came out as a farmer. Such cards are drawn again.
-- Each keeps its drawing until there is a better one. The card in the condition was looked at and is right.
UPDATE images SET drawn_by = 'codex without summary'
WHERE origin = 'ai' AND drawn_by = 'codex' AND id IN (
  SELECT c.hero_image_id FROM cards c
  WHERE c.kind = 'character' AND c.id <> '01a2ad67-68ce-74b0-81b4-5413fc9914ef'
    AND NOT EXISTS (SELECT 1 FROM card_facts f WHERE f.card_id = c.id AND f.visual = 1)
);

-- One scene shows the same man with the wrong build.
UPDATE recaps SET pictures_state = 'searching', wishes = (
  SELECT json_group_array(json(
    CASE WHEN json_extract(w.value, '$.blockId') = '01a2b09a-93c2-727a-9782-7a77d2bf985e'
    THEN json_remove(w.value, '$.drawn') ELSE w.value END
  ) ORDER BY w.key)
  FROM json_each(recaps.wishes) w
)
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.wishes) w
  WHERE json_extract(w.value, '$.blockId') = '01a2b09a-93c2-727a-9782-7a77d2bf985e'
);
