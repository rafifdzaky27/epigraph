import { type Id, SYNC_SHAPE, SyncResponse } from '@epigraph/shared';
import { tinyNovelStatus } from '@epigraph/shared/fixtures/tiny-novel';
import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureUser } from '../auth/index';
import type { Db } from '../db/index';
import { promptContext, readChapterTexts, searchPassages, visibleFile } from '../db/visible';
import { applyOps } from '../ops/index';
import { resumeStories } from '../pipeline/index';
import { createTestServices } from '../testing/index';
import { pullChanges } from './index';
import {
  applySync,
  buildOps,
  type Device,
  type Library,
  type LibraryShape,
  libraryShape,
  opShapes,
  storeLibrary,
} from './random-library';

// The status belongs to other modules and is the same for every row.
vi.mock('../settings/index', async (original) => ({
  ...(await original<typeof import('../settings/index')>()),
  serverStatus: () => tinyNovelStatus(),
}));

// For a longer hunt: RUNS=600 npx vitest run apps/server/src/sync
const RUNS = { numRuns: Number(process.env.RUNS ?? 60) };

let lastDb: Db | null = null;
const closeLast = () => {
  lastDb?.close();
  lastDb = null;
};
afterEach(closeLast);

const setUp = async (shapes: [LibraryShape, LibraryShape]) => {
  closeLast();
  // Memory of SQLite is given back between two turns of the event loop, never inside a long one.
  await new Promise((resolve) => setImmediate(resolve));
  const { services, db, ownerId } = createTestServices();
  lastDb = db;
  const other = ensureUser(db, 'other@localhost', 'Other');
  const mine = storeLibrary(db, ownerId, 1, shapes[0]);
  const theirs = storeLibrary(db, other.id, 2, shapes[1]);
  const pull = (library: Library, book: Id | null, since = 0) =>
    pullChanges(services, library.ownerId, { book: book ?? undefined, since, shape: SYNC_SHAPE });
  const scopes = (library: Library) => [null, ...library.books];
  return { services, db, mine, theirs, pull, scopes };
};

const readIndexes = (db: Db, { ownerId, chapters }: Library): Set<number> => {
  const ids = new Set(db.prepare('SELECT chapter_id FROM reads WHERE owner_id = ?').pluck().all(ownerId));
  return new Set(chapters.filter((chapter) => ids.has(chapter.id)).map((chapter) => chapter.index));
};

const matches = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1] ?? '');

/** Finds any text that the ticks of the owner do not allow, and any trace of the other owner. */
const expectNoLeak = (db: Db, library: Library, other: Library, content: unknown) => {
  const text = JSON.stringify(content);
  const read = readIndexes(db, library);
  expect(text).not.toContain(other.mark);
  expect(text).not.toContain(other.ownerId);
  for (const index of matches(text, /dep#\d-(\d+)#/g))
    expect(read, `text of ${index}`).toContain(Number(index));

  const flag = (sql: string, id: Id) => db.prepare(sql).pluck().get(id);
  if (flag('SELECT show_unread_titles FROM settings WHERE owner_id = ?', library.ownerId) === 0) {
    const revealed = 'SELECT title_revealed FROM chapters WHERE id = ?';
    const open = new Set(
      library.chapters
        .filter((ch) => ch.included && (read.has(ch.index) || flag(revealed, ch.id) === 1))
        .map((ch) => ch.index),
    );
    for (const index of matches(text, /title#\d-(\d+)#/g)) expect(open).toContain(Number(index));
    const parts = new Set(
      [...open].map((index) => `${Math.floor(index / 4)}-${1 + Math.floor((index % 4) / 2)}`),
    );
    for (const part of matches(text, /part#\d-(\d+-\d+)#/g)) expect(parts).toContain(part);
  }
  for (const id of matches(text, /secret#([^#]+)#/g)) {
    const revealedAt = ['recaps', 'questions', 'images'].map((table) =>
      flag(`SELECT user_revealed_at FROM ${table} WHERE id = ?`, id),
    );
    expect(
      revealedAt.some((value) => typeof value === 'string'),
      `secret of ${id}`,
    ).toBe(true);
  }
};

const dump = (db: Db): string => {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'passages_fts%'")
    .pluck()
    .all() as string[];
  return JSON.stringify(tables.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
};

/** Without revs and reading times, which a new tick changes. */
const look = (device: Device) =>
  JSON.stringify([...device].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row.data)).replace(
    /"readAt":"[^"]+"/g,
    '"readAt":"-"',
  );

describe('any library, ticks and operations', { timeout: 200_000 }, () => {
  it('never send anything that depends on an unticked chapter or belongs to somebody else', async () => {
    await fc.assert(
      fc.asyncProperty(fc.tuple(libraryShape, libraryShape), opShapes, async (shapes, opList) => {
        const { services, db, mine, theirs, pull, scopes } = await setUp(shapes);
        const before = scopes(theirs).map((book) => pull(theirs, book));

        const checkAll = () => {
          for (const book of scopes(mine)) {
            const response = SyncResponse.parse(pull(mine, book));
            expectNoLeak(db, mine, theirs, response);
            for (const row of response.upserts) expect(response.visible?.[row.type]).toContain(row.id);
          }
          for (const book of mine.books) {
            expectNoLeak(db, mine, theirs, promptContext(db, mine.ownerId, book));
            expectNoLeak(db, mine, theirs, searchPassages(db, mine.ownerId, book, 'common words', 50));
          }
          const read = readIndexes(db, mine);
          for (const { id, index } of mine.chapters) {
            const load = () => readChapterTexts(db, mine.ownerId, [id]);
            if (read.has(index)) expect(load()).toHaveLength(1);
            else expect(load).toThrow();
          }
          // A device can load exactly the picture files that its rows name.
          const named = JSON.stringify(scopes(mine).map((book) => pull(mine, book)));
          for (const id of mine.ids.file) {
            expect(visibleFile(db, mine.ownerId, id) !== null).toBe(named.includes(id));
            expect(visibleFile(db, theirs.ownerId, id)).toBeNull();
          }
        };
        checkAll();
        for (const op of buildOps(opList, mine, theirs)) {
          expectNoLeak(
            db,
            mine,
            theirs,
            applyOps(services, mine.ownerId, [op]).results.map(({ error }) => error),
          );
          checkAll();
        }
        expect(scopes(theirs).map((book) => pull(theirs, book))).toEqual(before);
      }),
      RUNS,
    );
  });

  it('show everything whose chapters are all ticked', async () => {
    await fc.assert(
      fc.asyncProperty(libraryShape, async (shape) => {
        const { db, mine, pull } = await setUp([shape, shape]);
        const read = readIndexes(db, mine);
        const shown = (deps: number[]) => deps.length > 0 && deps.every((index) => read.has(index));
        const { visible } = pull(mine, mine.books[0] ?? null);
        const expected = (ids: Id[], isVisible: (index: number) => boolean) =>
          ids.filter((_, index) => isVisible(index));

        expect(visible?.image).toEqual(
          expected(mine.ids.image, (n) => {
            const image = shape.images[n];
            return image !== undefined && (image.alwaysVisible || shown(image.deps));
          }),
        );
        expect(visible?.card).toEqual(
          expected(mine.ids.card, (n) => {
            const card = shape.cards[n];
            return (
              (card?.facts.some((fact) => shown([fact.chapter, ...fact.deps])) &&
                card.names.some((name) => shown(name.deps))) ??
              false
            );
          }),
        );
        expect(visible?.mystery).toEqual(
          expected(mine.ids.mystery, (n) => {
            const mystery = shape.mysteries[n];
            return mystery !== undefined && (mystery.byReader || shown(mystery.deps));
          }),
        );
        expect(visible?.recap).toEqual(
          expected(mine.ids.recap, (n) => {
            const recap = shape.recaps[n];
            return recap !== undefined && recap.chapter < 4 && shown([recap.chapter, ...recap.deps]);
          }),
        );
      }),
      RUNS,
    );
  });

  it('bring a device from any older revision to the state of a fresh one', async () => {
    await fc.assert(
      fc.asyncProperty(fc.tuple(libraryShape, libraryShape), opShapes, async (shapes, opList) => {
        const { services, mine, theirs, pull, scopes } = await setUp(shapes);
        const fresh = (book: Id | null) => {
          const response = pull(mine, book);
          return { book, rev: response.rev, device: applySync(new Map(), response) };
        };
        const history = scopes(mine).map(fresh);
        for (const op of buildOps(opList, mine, theirs)) {
          applyOps(services, mine.ownerId, [op]);
          history.push(...scopes(mine).map(fresh));
        }
        const now = new Map(scopes(mine).map((book) => [book, fresh(book).device]));
        for (const { book, rev, device } of history) {
          expect(applySync(device, pull(mine, book, rev))).toEqual(now.get(book));
        }
      }),
      RUNS,
    );
  });

  it('change nothing but the revs when the same operations arrive again', async () => {
    // An untick that arrives again sends its chapters once more, because the device had hidden them.
    const withoutRevs = (text: string) => text.replace(/"rev":\d+/g, '"rev":0');
    await fc.assert(
      fc.asyncProperty(fc.tuple(libraryShape, libraryShape), opShapes, async (shapes, opList) => {
        const { services, db, mine, theirs } = await setUp(shapes);
        const ops = buildOps(opList, mine, theirs);
        const first = applyOps(services, mine.ownerId, ops);
        // The next chapter is planned after every change. The real queue keeps one job of each kind.
        const wanted = () => services.jobs.added.filter(({ isLast }) => !isLast);
        const jobs = wanted().length;
        const state = dump(db);
        expect(applyOps(services, mine.ownerId, ops).results).toEqual(first.results);
        applyOps(services, mine.ownerId, [...ops].reverse());
        expect(withoutRevs(dump(db))).toBe(withoutRevs(state));
        expect(wanted()).toHaveLength(jobs);
        const isUntickKept = ops.some((op) => op.type === 'read.untick');
        if (!isUntickKept) expect(dump(db)).toBe(state);
      }),
      RUNS,
    );
  });

  it('get everything back after unticking and ticking again, without AI work', async () => {
    await fc.assert(
      fc.asyncProperty(libraryShape, async (shape) => {
        const { services, db, mine, pull } = await setUp([shape, shape]);
        const read = readIndexes(db, mine);
        const done = new Set(
          db.prepare('SELECT chapter_id FROM recaps WHERE owner_id = ?').pluck().all(mine.ownerId),
        );
        // Only chapters whose recap exists, because the others would rightly start one.
        const chapters = mine.chapters.filter((ch) => read.has(ch.index) && done.has(ch.id));
        const views = () => mine.books.map((book) => look(applySync(new Map(), pull(mine, book))));
        const send = (type: 'read.tick' | 'read.untick', n: number) =>
          applyOps(
            services,
            mine.ownerId,
            chapters.map(({ id, bookId }, index) => ({
              opId: `019f000${n}-0000-7000-8000-${String(index).padStart(12, '0')}`,
              type,
              payload: { bookId, chapterIds: [id] },
              at: '2026-02-01T00:00:00.000Z',
            })),
          );
        // The app plans the stories of the earlier books whenever something changes, and this library is new.
        resumeStories(services);
        const planned = new Set(services.jobs.added.splice(0).map(({ dedupeKey }) => dedupeKey));
        const before = views();
        send('read.untick', 1);
        for (const book of mine.books) {
          const recapChapters = pull(mine, book).upserts.flatMap((row) =>
            row.type === 'recap' ? [row.data.chapterId] : [],
          );
          for (const { id } of chapters) expect(recapChapters).not.toContain(id);
        }
        send('read.tick', 2);
        expect(views()).toEqual(before);
        // Work that waits already is not added twice, and the next chapter is made ready in any case.
        const added = services.jobs.added.filter(
          ({ isLast, dedupeKey }) => !isLast && !planned.has(dedupeKey),
        );
        expect(added).toEqual([]);
      }),
      RUNS,
    );
  });
});
