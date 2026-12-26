-- The orders for the cards of things put people beside the thing, and then every drawing was refused. The orders name
-- the thing alone now. Cards whose drawings were all refused get another try when a fact tells how they look. Without
-- such a fact a drawing would be invented.
UPDATE picture_rounds SET undrawn = NULL
WHERE undrawn IS NOT NULL AND card_id IN (SELECT card_id FROM card_facts WHERE visual = 1);
