-- Which service drew a picture. Null for pictures that the app did not draw.
ALTER TABLE images ADD COLUMN drawn_by TEXT;
ALTER TABLE picture_candidates ADD COLUMN drawn_by TEXT;
UPDATE images SET drawn_by = 'cloudflare' WHERE origin = 'ai';
UPDATE picture_candidates SET drawn_by = 'cloudflare' WHERE origin = 'ai';
