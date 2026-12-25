import type { Id } from '@epigraph/shared';
import { allOrds, fixtureIds, fixtureImage } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { visibleRow } from '../db/visible';
import { storeTinyNovel } from '../db/visible-fixture';
import { temporaryFolder } from '../epub/test-epub';
import { createTestServices } from '../testing/index';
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

it('goes on with recaps that still look for pictures, only in read chapters', async () => {
  const { services, db, ownerId } = createTestServices({ dataDir: temp.folder });
  storeTinyNovel(db, ownerId, allOrds(4));
  db.prepare("UPDATE recaps SET pictures_state = 'searching'").run();
  await resumePictureWork(services);
  const read = db.prepare<[], Id>('SELECT chapter_id FROM reads').pluck().all();
  const queued = services.jobs.added.map((job) => job.chapterId);
  expect(queued.length).toBeGreaterThan(0);
  expect(queued.every((id) => id && read.includes(id))).toBe(true);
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
