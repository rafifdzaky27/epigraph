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
