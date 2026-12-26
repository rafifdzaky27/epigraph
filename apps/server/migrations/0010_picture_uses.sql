-- The image service frees its quota about 24 hours after it was used, not at midnight UTC as it documents.
-- So each request is kept with its time. `picture_usage` counted by day and is not used any more.
CREATE TABLE picture_uses (
  id INTEGER PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX picture_uses_time ON picture_uses (owner_id, at);

-- One row while the image service refuses.
CREATE TABLE picture_refusal (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  until TEXT NOT NULL
) STRICT;

-- One request made four pictures.
INSERT INTO picture_uses (owner_id, at)
SELECT owner_id, max(created_at) FROM (
  SELECT owner_id, created_at, (row_number() OVER (PARTITION BY owner_id ORDER BY created_at) - 1) / 4 AS request
  FROM images WHERE origin = 'ai'
) GROUP BY owner_id, request;
