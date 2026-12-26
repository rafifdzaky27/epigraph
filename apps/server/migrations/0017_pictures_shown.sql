-- Which pictures the reader wants to see. The new revision brings the setting to every device.
ALTER TABLE settings ADD COLUMN pictures TEXT NOT NULL DEFAULT 'all' CHECK (pictures IN ('all', 'no_ai', 'none'));
UPDATE users SET rev = rev + 1;
UPDATE settings SET rev = (SELECT rev FROM users WHERE users.id = settings.owner_id);

-- The search named whoever saved a picture on Pinterest, as "Name (handle)", as its artist. A handle has no
-- space. ArtStation gives "handle (Full Name)", which keeps the name.
UPDATE users SET rev = rev + 1;
UPDATE images SET
  artist = CASE WHEN artist LIKE '% (% %)' AND instr(artist, ' (') = instr(artist, ' ')
    THEN rtrim(substr(artist, instr(artist, ' (') + 2), ')') END,
  rev = (SELECT rev FROM users WHERE users.id = images.owner_id)
WHERE origin = 'fanart' AND (artist LIKE '% (%)' OR (artist IS NOT NULL AND source_url LIKE '%pinterest.%'));
UPDATE picture_candidates SET artist = NULL WHERE artist LIKE '% (%)' AND artist NOT LIKE '% (% %)';
-- The same names in the answers that are kept for the next search.
UPDATE picture_searches SET results = (
  SELECT json_group_array(json(
    CASE WHEN json_extract(h.value, '$.artist') LIKE '% (%)' AND json_extract(h.value, '$.artist') NOT LIKE '% (% %)'
      THEN json_set(h.value, '$.artist', NULL) ELSE h.value END
  ) ORDER BY h.key)
  FROM json_each(picture_searches.results) h
)
WHERE json_valid(results);
