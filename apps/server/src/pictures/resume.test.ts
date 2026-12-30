import { type Id, newId, RECAP_VERSION, type RecapBody } from '@epigraph/shared';
import { allOrds, fixtureCardId, fixtureIds, fixtureImage } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_LOGIC } from '../ai-modes';
import type { Db } from '../db/index';
import { setDeps, visibleRow } from '../db/visible';
import { insertRow, storeTinyNovel } from '../db/visible-fixture';
import { temporaryFolder } from '../epub/test-epub';
import { planOutdated } from '../pipeline/outdated';
import { resumeReviews } from '../pipeline/review-plan';
import { JUDGE_VERSION } from '../pipeline/wishes';
import { createTestServices } from '../testing/index';
import { nextRequestAt, pictureQuota } from './quota';
import { resumePictureWork } from './resume';
import { storeImage } from './store';

let temp: ReturnType<typeof temporaryFolder>;
beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

it('gives colours to pictures without them, and to the book that shows one', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds());
  const id = await storeImage(services, ownerId, {
    bookId: fixtureIds.book,
    origin: 'book',
    data: fixtureImage('cover'),
    alwaysVisible: true,
    doubtful: false,
    chapterId: null,
    deps: [],
    description: null,
    artist: null,
    sourceName: null,
    sourceUrl: null,
  });
  db.prepare('UPDATE images SET palette = NULL WHERE id = ?').run(id);
  db.prepare('UPDATE books SET palette = NULL, cover_image_id = ?, user_hero_image_id = NULL').run(id);
  const before = visibleRow(db, ownerId, 'book', fixtureIds.book)?.rev ?? 0;
  await resumePictureWork(services);
  const book = visibleRow(db, ownerId, 'book', fixtureIds.book);
  expect(book?.data).toMatchObject({ palette: { accent: expect.stringMatching(/^#[0-9a-f]{6}$/) } });
  expect(book?.rev).toBeGreaterThan(before);
});

it('starts no AI work for a book that was added with an earlier logic', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds());
  // Everything that a new version would like to do better: no faces, and searches of an older kind.
  db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
  db.prepare("UPDATE recaps SET pictures_state = 'done', body = json_set(body, '$.version', 1)").run();
  const plan = async (logic: number) => {
    db.prepare('UPDATE books SET ai_logic = ?').run(logic);
    services.jobs.added.length = 0;
    planOutdated(services);
    resumeReviews(services);
    await resumePictureWork(services);
    return services.jobs.added.length;
  };
  expect(await plan(AI_LOGIC - 1)).toBe(0);
  expect(await plan(AI_LOGIC)).toBeGreaterThan(0);
});

it('takes the remark of a checker off a caption, shortens one that cannot be sent, and nothing else', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds(4));
  const captions = [
    [
      'Three people sit on a wet roof, which fits Tessa, Pim and Odile on the roof.',
      'Three people sit on a wet roof.',
    ],
    ['A bearded man in a green coat, matching Orrin the smith.', 'A bearded man in a green coat.'],
    ['Two riders look over green fields, which suits Ostrel.', 'Two riders look over green fields.'],
    ['A girl, matching Tessa, sits by a window.', 'A girl, matching Tessa, sits by a window.'],
    ['Pim lights a lamp, and Odile watches.', 'Pim lights a lamp, and Odile watches.'],
    [`Tessa ${'reads '.repeat(40)}`, `Tessa${' reads'.repeat(32)}…`],
  ];
  const { id, body } = db.prepare('SELECT id, body FROM recaps LIMIT 1').get() as { id: Id; body: string };
  const blocks = captions.map(([caption]) => ({
    type: 'picture',
    id: newId(),
    imageId: newId(),
    caption,
    cardId: null,
  }));
  db.prepare('UPDATE recaps SET body = ? WHERE id = ?').run(
    JSON.stringify({ ...JSON.parse(body), blocks }),
    id,
  );
  await resumePictureWork(services);
  const after = JSON.parse(
    db.prepare('SELECT body FROM recaps WHERE id = ?').pluck().get(id) as string,
  ) as RecapBody;
  expect(after.blocks.map((block) => block.type === 'picture' && block.caption)).toEqual(
    captions.map(([, clean]) => clean),
  );
});

it('goes on with recaps that still look for pictures, only in read chapters', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds(4));
  db.prepare("UPDATE recaps SET pictures_state = 'searching'").run();
  await resumePictureWork(services);
  const read = db.prepare<[], Id>('SELECT chapter_id FROM reads').pluck().all();
  const queued = services.jobs.added.map((job) => job.chapterId);
  expect(queued.length).toBeGreaterThan(0);
  expect(queued.every((id) => id && read.includes(id))).toBe(true);
  // The newest chapter first, and one that waits at the end already moves up.
  const places = services.jobs.added.map((job) => job.ord ?? 0);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(places[0]).toBeLessThan(-1000);
  const [job] = services.jobs.added;
  db.prepare(
    `INSERT INTO jobs (id, owner_id, kind, priority, ord, state, dedupe_key, created_at)
     VALUES ('waiting', ?, 'recap_pictures', 1, 0, 'queued', ?, '2026-01-01T00:00:00.000Z')`,
  ).run(ownerId, job?.dedupeKey);
  await resumePictureWork(services);
  expect(db.prepare("SELECT ord FROM jobs WHERE id = 'waiting'").pluck().get()).toBe(places[0]);
});

it('puts characters first, and those with the most facts before the others', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds());
  const cards = db
    .prepare<[], { id: Id; kind: string; facts: number }>(
      `SELECT c.id, c.kind, count(f.id) AS facts FROM cards c LEFT JOIN card_facts f ON f.card_id = c.id
       GROUP BY c.id`,
    )
    .all();
  const add = db.prepare(
    `INSERT INTO jobs (id, owner_id, kind, priority, state, target_id, dedupe_key, created_at)
     VALUES (?, ?, 'recap_pictures', 1, 'queued', ?, ?, '2026-01-01T00:00:00.000Z')`,
  );
  for (const { id } of cards) add.run(`job-${id}`, ownerId, id, id);
  await resumePictureWork(services);
  const order = db
    .prepare<[], Id>("SELECT target_id FROM jobs WHERE id LIKE 'job-%' ORDER BY priority, ord, id")
    .pluck()
    .all()
    .map((id) => cards.find((card) => card.id === id));
  const weight = (card?: { kind: string; facts: number }) =>
    card ? (card.kind === 'character' ? 1000 : 0) + card.facts : 0;
  expect(order.map(weight)).toEqual(order.map(weight).sort((a, b) => b - a));
  expect(new Set(order.map((card) => card?.kind)).size).toBeGreaterThan(1);
});

it('lets cards that waited for the quota start over', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  const add = db.prepare(
    `INSERT INTO jobs (id, owner_id, kind, priority, state, dedupe_key, run_after, error, created_at)
     VALUES (?, ?, 'recap_pictures', 1, 'queued', ?, '2999-01-01T00:00:00.000Z', ?, '2026-01-01T00:00:00.000Z')`,
  );
  add.run('quota', ownerId, 'a', 'picture_quota');
  add.run('blocked', ownerId, 'b', 'search_blocked');
  await resumePictureWork(services);
  const waiting = db.prepare('SELECT id FROM jobs WHERE run_after IS NOT NULL').pluck().all();
  expect(waiting).toEqual(['blocked']);
});

it('counts the requests of the last 24 hours, whatever the date is', () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const add = db.prepare('INSERT INTO picture_uses (owner_id, at) VALUES (?, ?)');
  for (const hours of [30, 23, 5]) add.run(ownerId, ago(hours));
  const quota = pictureQuota(services, ownerId);
  expect(quota).toMatchObject({ used: 2, refusedUntil: null });
  const hoursLeft = (time: string) => Math.round((Date.parse(time) - Date.now()) / 3_600_000);
  expect(hoursLeft(quota.resetsAt)).toBe(19);
  // The older one makes room first.
  expect(hoursLeft(nextRequestAt(services, ownerId, 2))).toBe(1);
  expect(hoursLeft(nextRequestAt(services, ownerId, 1))).toBe(19);
});

describe('pictures of cards in recaps', () => {
  const tessa = fixtureCardId('Tessa Venn');
  const odile = fixtureCardId('Odile Venn');

  /** A book in which every recap has the same text and no picture. The cards have no picture either. */
  const setUp = (text: string, read = allOrds()) => {
    const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
    storeTinyNovel(db, ownerId, read);
    db.prepare('DELETE FROM card_images').run();
    db.prepare('UPDATE cards SET hero_image_id = NULL, user_hero_image_id = NULL').run();
    const recaps = db
      .prepare<[], { id: Id; body: string }>(
        'SELECT x.id, x.body FROM recaps x JOIN chapters ch ON ch.id = x.chapter_id ORDER BY ch.ord',
      )
      .all();
    const textId = newId();
    const write = (id: Id, pictures: { id: Id; imageId: Id; caption: string; cardId: Id }[]) => {
      const old = JSON.parse(recaps.find((recap) => recap.id === id)?.body as string) as RecapBody;
      const body: RecapBody = {
        ...old,
        // The first recaps showed faces, and are the only ones in which they are exchanged.
        version: undefined,
        cardIds: [odile, tessa],
        blocks: [
          { type: 'text', id: textId, body: { text, marks: [] }, sources: [] },
          ...pictures.map((picture) => ({ type: 'picture' as const, ...picture })),
          { type: 'text', id: newId(), body: { text, marks: [] }, sources: [] },
        ],
      };
      db.prepare("UPDATE recaps SET body = ?, wishes = '[]' WHERE id = ?").run(JSON.stringify(body), id);
    };
    for (const { id } of recaps) write(id, []);

    const picture = db.prepare('SELECT * FROM images LIMIT 1').get() as Record<string, string | number>;
    let count = 0;
    const give = (cardId: Id, { fit = 5, chapter = 0 } = {}): Id => {
      const id = newId();
      // Far apart from each other, so that no two count as the same picture.
      const phash = ['0000000000000000', 'ffffffffffffffff', '00000000ffffffff'][count++] ?? null;
      const more = { id, phash, origin: 'fanart', doubtful: 0, always_visible: 0, deleted_at: null };
      insertRow(db, 'images', { ...picture, ...more });
      setDeps(db, 'image', id, [fixtureIds.chapter(chapter)]);
      const at = '2026-01-01T00:00:00.000Z';
      insertRow(db, 'card_images', { card_id: cardId, image_id: id, role: 'gallery', fit, created_at: at });
      return id;
    };
    const shown = () =>
      recaps.map(({ id }) => {
        const blocks = visibleRow(db, ownerId, 'recap', id)?.data.body?.blocks ?? [];
        return blocks.flatMap((block) => (block.type === 'picture' ? [block] : []));
      });
    const addFacts = (cardId: Id) => {
      const fact = db.prepare('SELECT * FROM card_facts WHERE card_id = ? LIMIT 1').get(cardId) as object;
      for (let n = 0; n < 10; n += 1) {
        const id = newId();
        insertRow(db, 'card_facts', { ...fact, id });
        setDeps(db, 'card_fact', id, [fixtureIds.chapter(0)]);
      }
    };
    return { services, db, ownerId, recaps, write, give, shown, addFacts };
  };
  /** Turns a recap into one of the current version, in which a caption tells what is to be seen. */
  const renew = (db: Db, id: Id, wishes: object[]) =>
    db
      .prepare("UPDATE recaps SET body = json_set(body, '$.version', ?), wishes = ? WHERE id = ?")
      .run(RECAP_VERSION, JSON.stringify(wishes), id);
  const placesOf = (shown: { imageId: Id }[][], imageId: Id) =>
    shown.flatMap((blocks, place) => (blocks.some((block) => block.imageId === imageId) ? [place] : []));

  it('exchanges repeated pictures, names what they show and changes nothing twice', async () => {
    const { services, db, recaps, write, give, shown } = setUp('Tessa opens the door.');
    const [first, second] = [give(tessa), give(tessa)];
    for (const { id } of recaps) {
      write(id, [{ id: newId(), imageId: first, caption: 'The door', cardId: tessa }]);
    }
    await resumePictureWork(services);
    const after = shown();
    expect(placesOf(after, first)[0]).toBe(0);
    expect(placesOf(after, second)[0]).toBe(1);
    for (const id of [first, second]) {
      const places = placesOf(after, id);
      expect(places.slice(1).every((place, index) => place - (places[index] as number) > 6)).toBe(true);
    }
    expect(new Set(after.flat().map(({ caption }) => caption))).toEqual(new Set(['Tessa']));
    const bodies = () => db.prepare('SELECT body, rev FROM recaps ORDER BY id').all();
    const before = bodies();
    await resumePictureWork(services);
    expect(bodies()).toEqual(before);
  });

  it('keeps what the reader chose or removed, and what was found for the words of a recap', async () => {
    const { services, db, recaps, write, give, shown } = setUp('Tessa opens the door.');
    const [stored, chosen] = [give(tessa), give(odile)];
    const ids = recaps.slice(0, 3).map(({ id }) => {
      const block = { id: newId(), imageId: stored, caption: 'The door', cardId: tessa };
      write(id, [block]);
      return { recap_id: id, block_id: block.id };
    });
    const at = '2026-01-01T00:00:00.000Z';
    insertRow(db, 'recap_edits', { ...(ids[0] as object), removed: 0, image_id: chosen, at });
    insertRow(db, 'recap_edits', { ...(ids[1] as object), removed: 1, image_id: null, at });
    db.prepare('UPDATE recaps SET wishes = ? WHERE id = ?').run(
      JSON.stringify([{ blockId: ids[2]?.block_id, cardId: tessa, found: stored }]),
      ids[2]?.recap_id,
    );
    await resumePictureWork(services);
    const [first, second, third] = shown();
    expect(first).toMatchObject([{ imageId: chosen, caption: 'The door' }]);
    expect(second).toEqual([]);
    expect(third).toMatchObject([{ imageId: stored, caption: 'The door' }]);
  });

  it('never puts another picture above the caption of a moment', async () => {
    const { services, db, recaps, write, give, shown } = setUp('Tessa opens the door.');
    const [ofCard, other, ofMoment] = [give(tessa), give(tessa), give(odile)];
    db.prepare('UPDATE images SET description = ? WHERE id = ?').run('A girl on a rock', other);
    const [first, second] = recaps.map(({ id }) => id) as [Id, Id];
    const block = (imageId: Id) => ({ id: newId(), imageId, caption: 'The door', cardId: tessa });
    const found = block(ofMoment);
    write(first, [block(ofCard), found]);
    renew(db, first, [{ blockId: found.id, cardId: tessa, found: ofMoment }]);
    // The same picture of the card again, one chapter later.
    write(second, [block(ofCard)]);
    renew(db, second, []);
    await resumePictureWork(services);
    expect(shown().slice(0, 2)).toMatchObject([
      [
        { imageId: ofCard, caption: 'The door' },
        { imageId: ofMoment, caption: 'The door' },
      ],
      [{ imageId: other, caption: 'A girl on a rock' }],
    ]);
  });

  it('searches once more for a recap that an older search left with a drawing or nothing', async () => {
    const { services, db, recaps, write, give, shown } = setUp('Tessa opens the door.');
    const [drawing, painting] = [give(tessa), give(odile)];
    db.prepare("UPDATE images SET origin = 'ai' WHERE id = ?").run(drawing);
    const block = (imageId: Id) => ({ id: newId(), imageId, caption: 'The door', cardId: tessa });
    const [poor, rich, edited] = recaps.map(({ id }) => id) as [Id, Id, Id];
    const fill = (id: Id, blocks: ReturnType<typeof block>[]) => {
      write(id, blocks);
      renew(
        db,
        id,
        blocks.map((item) => ({
          blockId: item.id,
          cardId: null,
          searched: true,
          found: item.imageId,
          judged: JUDGE_VERSION,
        })),
      );
    };
    fill(poor, [block(drawing), block(painting)]);
    fill(rich, [block(painting), block(painting)]);
    const own = block(drawing);
    fill(edited, [own]);
    const at = '2026-01-01T00:00:00.000Z';
    insertRow(db, 'recap_edits', { recap_id: edited, block_id: own.id, removed: 0, image_id: painting, at });
    db.prepare("UPDATE recaps SET pictures_state = 'done'").run();
    await resumePictureWork(services);
    expect(shown().slice(0, 3)).toMatchObject([
      [{ imageId: painting }],
      [{ imageId: painting }, { imageId: painting }],
      [{ imageId: painting }],
    ]);
    const searching = () =>
      db.prepare<[], Id>("SELECT id FROM recaps WHERE pictures_state = 'searching'").pluck().all();
    expect(searching()).toEqual([poor]);
    expect(services.jobs.added.map((job) => job.targetId)).toContain(poor);

    // The new search may end without a picture too. Then it is over.
    db.prepare(
      "UPDATE recaps SET pictures_state = 'done', wishes = json_set(wishes, '$[0].searched', 2) WHERE id = ?",
    ).run(poor);
    await resumePictureWork(services);
    expect(searching()).toEqual([]);
  });

  it('adds no face to a recap, because it explains nothing there', async () => {
    const { services, give, shown, addFacts } = setUp('Odile and Tessa open the door.', allOrds(4));
    addFacts(tessa);
    give(odile);
    give(tessa);
    await resumePictureWork(services);
    expect(shown().flat()).toEqual([]);
  });
});
