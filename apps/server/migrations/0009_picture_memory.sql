-- What the AI said about a picture from the web as the picture of a card, so that it does not look at it twice.
-- `is_final` means that it shows somebody or something else. A doubtful one can become fine with more chapters,
-- so it is looked at again when the card has more facts. Pictures that were taken are not listed here.
CREATE TABLE picture_verdicts (
  card_id TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  is_final INTEGER NOT NULL CHECK (is_final IN (0, 1)),
  facts INTEGER NOT NULL,
  judged_at TEXT NOT NULL,
  PRIMARY KEY (card_id, address)
) STRICT;

-- How often fan art of a card was searched, and what was known about the card then. `names` is null when that
-- was not written down.
CREATE TABLE picture_rounds (
  card_id TEXT PRIMARY KEY REFERENCES cards (id) ON DELETE CASCADE,
  rounds INTEGER NOT NULL,
  facts INTEGER NOT NULL,
  names TEXT,
  searched_at TEXT NOT NULL
) STRICT;

-- Cards that were searched before. Those that found nothing were judged by stricter rules, so zero facts give
-- them one more search when a new recap names them. Nothing starts by itself.
INSERT INTO picture_rounds (card_id, rounds, facts, names, searched_at)
SELECT c.id, 1, 0, NULL, max(coalesce(j.finished_at, j.created_at))
FROM cards c JOIN jobs j ON j.dedupe_key = 'card_picture:' || c.id AND j.state = 'done'
GROUP BY c.id;
