-- Books that write the I of "I-3: Green Wax" as a one had their interludes stored as sections without a number.
UPDATE users SET rev = rev + 1;

UPDATE chapters SET
  kind = 'interlude',
  number = CAST(substr(title, 3, instr(title, ':') - 3) AS INTEGER),
  title = trim(substr(title, instr(title, ':') + 1)),
  rev = (SELECT u.rev FROM users u WHERE u.id = chapters.owner_id)
WHERE kind = 'other' AND number IS NULL
  AND (title GLOB '1-[0-9]: ?*' OR title GLOB '1-[0-9][0-9]: ?*')
  AND EXISTS (SELECT 1 FROM chapters n
    WHERE n.book_id = chapters.book_id AND n.kind = 'chapter' AND n.number IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM chapters n
    WHERE n.book_id = chapters.book_id AND n.title GLOB '[2-9]-[0-9]*: ?*');
