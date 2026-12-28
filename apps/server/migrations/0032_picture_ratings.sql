-- What the reader thinks of a picture. A liked one stays, and a disliked one can be drawn again with the reasons.
CREATE TABLE picture_ratings (
  image_id TEXT PRIMARY KEY REFERENCES images (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users (id),
  -- JSON `PictureTarget`: the card or the recap in which it was rated.
  target TEXT NOT NULL CHECK (json_valid(target)),
  liked INTEGER NOT NULL CHECK (liked IN (0, 1)),
  -- JSON array of `PictureFault`.
  faults TEXT NOT NULL CHECK (json_valid(faults)),
  note TEXT,
  -- The request for a picture in its place.
  request_id TEXT REFERENCES picture_requests (id) ON DELETE SET NULL,
  -- `AI_LOGIC` at that time, to see whether a new one is better.
  ai_logic INTEGER NOT NULL,
  rated_at TEXT NOT NULL
) STRICT;
CREATE INDEX picture_ratings_request ON picture_ratings (request_id);

ALTER TABLE picture_requests ADD COLUMN instead_of TEXT REFERENCES images (id) ON DELETE SET NULL;
