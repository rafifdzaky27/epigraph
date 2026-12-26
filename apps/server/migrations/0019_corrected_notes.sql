-- Sentences of recaps that say something else than the chapter: a wrong reason, a wrong order, or two people who
-- changed places. Only the wrong words change, and the names behind them stay links.
CREATE TEMP TABLE correction (recap_id TEXT NOT NULL, wrong TEXT NOT NULL, better TEXT NOT NULL);
CREATE TEMP TRIGGER correct_recap AFTER INSERT ON correction BEGIN
  UPDATE recaps SET body = (
    SELECT CASE WHEN t.path = '$' THEN json_set(recaps.body, t.fullkey, replace(t.atom, new.wrong, new.better))
    ELSE json_set(
      recaps.body,
      t.fullkey, replace(t.atom, new.wrong, new.better),
      t.path || '.marks', json((
        SELECT json_group_array(json(
          CASE WHEN json_extract(m.value, '$.start') >= instr(t.atom, new.wrong) - 1 + length(new.wrong)
          THEN json_set(m.value,
            '$.start', json_extract(m.value, '$.start') + length(new.better) - length(new.wrong),
            '$.end', json_extract(m.value, '$.end') + length(new.better) - length(new.wrong))
          ELSE m.value END
        ) ORDER BY m.key)
        FROM json_each(recaps.body, t.path || '.marks') m
        -- A link inside the words that change is made again from the cards.
        WHERE json_extract(m.value, '$.end') <= instr(t.atom, new.wrong) - 1
          OR json_extract(m.value, '$.start') >= instr(t.atom, new.wrong) - 1 + length(new.wrong)
      ))
    ) END
    FROM json_tree(recaps.body) t
    WHERE t.type = 'text' AND t.key IN ('text', 'summary') AND instr(t.atom, new.wrong) > 0
    LIMIT 1
  )
  WHERE id = new.recap_id AND EXISTS (
    SELECT 1 FROM json_tree(recaps.body) t
    WHERE t.type = 'text' AND t.key IN ('text', 'summary') AND instr(t.atom, new.wrong) > 0
  );
END;
UPDATE users SET rev = rev + 1;
INSERT INTO correction VALUES
  ('01a2ad81-9b76-767a-b0ae-169e9d9142b2', 'asks Jasnah about Urithiru and the Voidbringers, but gets no real answer.', 'asks Jasnah about Urithiru and the Voidbringers. Jasnah explains only Urithiru.'),
  ('01a2ad81-9b76-767a-b0ae-169e9d9142b2', 'She says she cannot explain her own actions, and he takes this as a refusal.', 'He sees it in her face and takes it as a refusal. She says she cannot explain her own actions.'),
  ('01a2ad81-9b76-767a-b0ae-169e9d9142b2', 'Shallan starts a ten-heartbeat process with her Soulcaster.', 'Shallan reaches for the Soulcaster, but she does not know how to use it. She begins something else that takes ten heartbeats.'),
  ('01a2ad81-9b76-767a-b0ae-169e9d9142b2', 'She screams and tries to use the Soulcaster.', 'She screams, gives up on the Soulcaster and begins something that takes ten heartbeats.'),
  ('01a2ad81-9b76-767a-b0ae-169e9d9142b2', 'She will not discuss why she cares about the Shattered Plains, and she gives', 'She gives'),
  ('01a2ad84-4d42-7671-953d-b59176d77844', 'He suggests she stop her training and go home.', 'He suggests a pause in her training. Shallan says that perhaps she should go home, and he agrees.'),
  ('01a2ad84-4d42-7671-953d-b59176d77844', 'Jasnah comes in, finely dressed, and sits on the king''s stool.', 'Jasnah comes in, finely dressed, and sits down by the bed.'),
  ('01a2ad84-4d42-7671-953d-b59176d77844', 'Shallan tries to stop her and pours her pouch out onto the floor.', 'Shallan warns her that she cannot Soulcast, and empties her pouch onto the floor so that Jasnah finds what she needs.'),
  ('01a2ad83-42e2-717d-b5ec-d73d8339f4d9', 'One year before the bridge crews, Kaladin leads', 'One year ago, Kaladin leads'),
  ('01a2ad83-42e2-717d-b5ec-d73d8339f4d9', 'Kaladin kills the Shardbearer to save Amaram, then', 'Kaladin kills the Shardbearer, then'),
  ('01a2ad83-42e2-717d-b5ec-d73d8339f4d9', 'Soldiers greet him, because he is the youngest squadleader in the army.', 'Soldiers greet him and make way. He is the youngest squadleader in the army.'),
  ('01a2ad7f-c984-7e78-88b7-c770061f44dc', ' Kaladin keeps seeing the dead bridgeman in the line.', ''),
  ('01a2ad7e-5466-7ff7-8e8b-984025620c84', 'He decides some things, like a ruined leg, just need to be removed.', 'He decides that some people, like a ruined leg, just need to be removed.'),
  ('01a2ad7d-dccb-76c0-b76e-ce97e7c27953', 'because they need Soulcasters to make food.', 'because they have Soulcasters and make food with them.'),
  ('01a2ad7d-dccb-76c0-b76e-ce97e7c27953', 'Sadeas has more untrained men than trained ones.', 'Untrained men are easier to replace than trained ones.'),
  ('01a2ad78-bb10-70c4-ae2d-ac8210e22946', ', and the lamps are part of the royal treasury.', '. The emeralds are part of the royal treasury.'),
  ('01a2ad78-bb10-70c4-ae2d-ac8210e22946', 'but Jasnah does not appear to notice.', 'and wonders whether Jasnah knows.'),
  ('01a2ad76-686f-756c-994d-67b5a68e5bc6', 'Men who gave her father a Soulcaster want it back. The family''s own one is broken.', 'Her family has large debts, and a Soulcaster would pay them. The family''s own one is broken. Now the men who gave it want it back.'),
  ('01a2ad76-686f-756c-994d-67b5a68e5bc6', 'are about the Heraldic Epochs and wild speculators.', 'are about the Heraldic Epochs, some of them by wild speculators.'),
  ('01a2ad6f-6956-7a53-94f9-19878b3e587b', 'asks to talk in private in a week.', 'asks to talk in private. They will meet in a week, in a public place.'),
  ('01a2ad68-2ca9-76e9-a1dd-75336a844506', 'Sadeas praises the king and then takes', 'Sadeas flatters the king and then takes'),
  ('01a2ad75-48f9-7c33-bdd5-00329c1dbf50', 'His servants killed Makkek', 'The servants of Szeth''s new master killed Makkek');
UPDATE recaps SET rev = (SELECT rev FROM users WHERE users.id = recaps.owner_id)
WHERE id IN (SELECT recap_id FROM correction);
DROP TRIGGER correct_recap;
DROP TABLE correction;

-- Facts and summaries of cards.
CREATE TEMP TABLE correction (table_name TEXT NOT NULL, id TEXT NOT NULL, wrong TEXT NOT NULL, better TEXT NOT NULL);
INSERT INTO correction VALUES
  ('fact', '01a2ad75-4907-7158-b3ca-1f81c6f75c76', 'he accepts as his master', 'he accepts the new master behind the man'),
  ('fact', '01a2ad83-42e5-7429-99fb-157a3d028cc5', 'A year before the bridge crews', 'A year ago'),
  ('fact', '01a2ad84-4df3-7af5-a1a3-a908c8be57fd', 'He suggests Shallan stop her training and go home', 'He suggests that Shallan pause her training'),
  ('summary', '01a2afa1-6dec-7772-b1a9-f2075b0d83ed', ', moved to Bridge Four as punishment', ' in Bridge Four');
UPDATE card_facts SET text = (SELECT replace(card_facts.text, c.wrong, c.better) FROM correction c WHERE c.id = card_facts.id)
WHERE id IN (SELECT id FROM correction WHERE table_name = 'fact');
UPDATE card_summaries SET text = (SELECT replace(card_summaries.text, c.wrong, c.better) FROM correction c WHERE c.id = card_summaries.id)
WHERE id IN (SELECT id FROM correction WHERE table_name = 'summary');
UPDATE cards SET rev = (SELECT rev FROM users WHERE users.id = cards.owner_id)
WHERE id IN (
  SELECT card_id FROM card_facts WHERE id IN (SELECT id FROM correction)
  UNION SELECT card_id FROM card_summaries WHERE id IN (SELECT id FROM correction)
);
DROP TABLE correction;

-- Ties that the writer left out or that changed later. Only the first word for a pair was kept until now.
CREATE TEMP TABLE tie (id TEXT, from_id TEXT, to_id TEXT, type TEXT, label TEXT, chapter_id TEXT);
INSERT INTO tie VALUES
  ('01a2b300-0000-7000-8000-000000000001', '01a2ad60-0127-7eab-9944-bee0a81b0b7f', '01a2ad60-0133-7d56-a392-7770c62c32f9', 'other', 'ward of', '01a2acad-5602-7052-b0ac-7258df26da6d'),
  ('01a2b300-0000-7000-8000-000000000002', '01a2ad62-750d-79da-86d5-c94554c53efa', '01a2ad62-750e-791a-97cc-9d1085d37c3d', 'serves', 'bridge crew of', '01a2acad-55ed-7b05-8de6-5639f86fbcca'),
  ('01a2b300-0000-7000-8000-000000000003', '01a2ad62-750a-7580-8dae-e3a785667f2d', '01a2ad62-750e-791a-97cc-9d1085d37c3d', 'serves', 'bridge sergeant of', '01a2acad-55ed-7b05-8de6-5639f86fbcca'),
  ('01a2b300-0000-7000-8000-000000000004', '01a2ad6e-8c83-7334-9e6e-141daef20463', '01a2ad62-750e-791a-97cc-9d1085d37c3d', 'serves', 'officer of', '01a2acad-5628-771d-afe9-e90aa385acf9'),
  ('01a2b300-0000-7000-8000-000000000005', '01a2ad6e-8c83-7334-9e6e-141daef20463', '01a2ad62-750e-791a-97cc-9d1085d37c3d', 'serves', 'former officer of', '01a2acad-565f-7895-9459-e570d22903f0'),
  ('01a2b300-0000-7000-8000-000000000006', '01a2ad6e-8c83-7334-9e6e-141daef20463', '01a2ad62-750a-7580-8dae-e3a785667f2d', 'leads', 'former superior of', '01a2acad-565f-7895-9459-e570d22903f0'),
  ('01a2b300-0000-7000-8000-000000000007', '01a2ad62-750e-791a-97cc-9d1085d37c3d', '01a2ad68-2cbd-7050-968a-37e153b61d5a', 'serves', 'Highprince of Information of', '01a2acad-562a-7b29-8eac-b2865fd2a940'),
  ('01a2b300-0000-7000-8000-000000000008', '01a2ad5e-7a26-7d4f-acb7-a57b693e1820', '01a2ad5f-2bc8-7236-bb38-da175261d156', 'other', 'slave of', '01a2acad-55e2-7429-8602-95e28fbc372c'),
  ('01a2b300-0000-7000-8000-000000000009', '01a2ad5e-7a26-7d4f-acb7-a57b693e1820', '01a2ad5f-2bc8-7236-bb38-da175261d156', 'other', 'former slave of', '01a2acad-55ed-7b05-8de6-5639f86fbcca');
INSERT INTO relationships (id, owner_id, series_id, book_id, from_card_id, to_card_id, type, label, chapter_id, quote, rev, created_at)
SELECT t.id, c.owner_id, c.series_id, c.book_id, t.from_id, t.to_id, t.type, t.label, t.chapter_id, NULL, u.rev,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM tie t JOIN cards c ON c.id = t.from_id JOIN cards o ON o.id = t.to_id JOIN chapters h ON h.id = t.chapter_id
  JOIN users u ON u.id = c.owner_id;
INSERT INTO deps (entity, entity_id, chapter_id)
SELECT 'relationship', r.id, r.chapter_id FROM relationships r WHERE r.id IN (SELECT id FROM tie);
DROP TABLE tie;
UPDATE relationships SET label = 'former recruit of', rev = (SELECT rev FROM users WHERE users.id = relationships.owner_id)
WHERE id = '01a2ad5e-7a34-7281-9235-e43595df8a7b';

-- What the pictures printed in the book show. Until now they had no words of their own.
CREATE TEMP TABLE plate (block_id TEXT PRIMARY KEY, caption TEXT NOT NULL);
INSERT INTO plate VALUES
  ('01a2b1fd-e67f-7b08-ae29-7afcbc5d167a', 'Map of the world, western half'),
  ('01a2b1fd-e67f-7b08-ae29-7afd7d4b53f7', 'Map of the world, eastern half'),
  ('01a2b1fa-1856-7468-8f9a-42d98f7dd44f', 'Map of Alethkar'),
  ('01a2b1de-d910-748d-b3b7-1ee78666fed0', 'Sketchbook page about skyeels'),
  ('01a2b1cc-30bf-7e0b-b92d-d5869a292cc6', 'Sketchbook page about chulls'),
  ('01a2b1ae-ffe2-75f1-b2c5-e88dab750f01', 'The Shattered Plains seen from above'),
  ('01a2b194-9043-7223-beca-47b6cc080000', 'The Alethi Codes of War'),
  ('01a2b18f-dcff-745d-8b46-ec49ebacbe93', 'Map of the Alethi warcamps beside the Shattered Plains'),
  ('01a2b173-101b-7c22-9178-a767b1bb3185', 'An old picture of a giant shelled monster above a crowd'),
  ('01a2b123-6b5e-7c49-bbe3-0c0d2f5cb5b5', 'View of Kharbranth, the City of Bells, from the port'),
  ('01a2b10b-d6bf-7e40-b60e-379f98dceee0', 'Notes on the patterns of four cities'),
  ('01a2b0b8-6ba6-77af-be8e-53ee08460837', 'Sketchbook page about shalebark and cremlings'),
  ('01a2b0a0-5993-73dd-b0d8-8d2af664759a', 'Sketchbook page about axehounds'),
  ('01a2afb4-800d-769f-880e-d31b677f8176', 'The History of Man, a timeline of the ages');
UPDATE recaps SET
  rev = (SELECT rev FROM users WHERE users.id = recaps.owner_id),
  body = json_set(body, '$.blocks', json((
    SELECT json_group_array(json(
      CASE WHEN p.block_id IS NULL THEN b.value ELSE json_set(b.value, '$.caption', p.caption) END
    ) ORDER BY b.key)
    FROM json_each(recaps.body, '$.blocks') b LEFT JOIN plate p ON p.block_id = json_extract(b.value, '$.id')
  )))
WHERE id IN (
  SELECT x.id FROM recaps x, json_each(x.body, '$.blocks') b JOIN plate p ON p.block_id = json_extract(b.value, '$.id')
);
DROP TABLE plate;
