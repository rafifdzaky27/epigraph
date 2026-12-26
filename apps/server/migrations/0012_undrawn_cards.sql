-- The `CARD_DRAWING_VERSION` whose drawings of a card were all refused. Null when nobody tried.
ALTER TABLE picture_rounds ADD COLUMN undrawn INTEGER;
