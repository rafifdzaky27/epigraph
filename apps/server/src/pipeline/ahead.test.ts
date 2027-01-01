import { type AiRecap, type Id, newId, SYNC_SHAPE } from '@epigraph/shared';
import { describe, expect, it } from 'vitest';
import { asIfRead } from '../db/as-if-read';
import { transact } from '../db/index';
import type { JobRun } from '../jobs/index';
import { applyOps } from '../ops/index';
import { runRecapPicturesJob } from '../pictures/index';
import { pullChanges } from '../sync/index';
import { createSeriesLibrary, type TestBook } from '../testing/series';
import { planNextChapter, withNextChapter } from './ahead';
import { withOnly } from './context';
import { runRecapJob } from './recap';

const QUOTE = 'Corvin walked along the harbour wall';
const SECRET = 'Maristane';
const RECAP: AiRecap = {
  summary: `${SECRET} meets Corvin.`,
  points: [
    {
      title: 'On the wall',
      text: `${SECRET} walks along the wall with Corvin.`,
      quotes: [{ chapter: 'ch-2', quote: QUOTE }],
      mentions: [],
      visual: null,
    },
  ],
  explained: [],
  missed: [],
  scenes: [],
  cards: [
    {
      ref: 'Corvin',
      name: 'Corvin',
      kind: 'character',
      aliases: [],
      summary: `He knows ${SECRET}.`,
      facts: [{ text: `He met ${SECRET}.`, quote: QUOTE, visual: false }],
    },
  ],
  relationships: [],
  mysteries: [],
  proposedAnswers: [],
  suggestedQuestions: [],
};

const setUp = () => {
  const library = createSeriesLibrary({
    engine: {
      answer: ({ task }) => (task === 'recap' ? RECAP : task === 'audit' ? { items: [] } : undefined),
    },
  });
  const { services, ownerId, db, addSeries, addBook, chapter, addCard, addFact, tick } = library;
  const seriesId = addSeries();
  const book = addBook(seriesId, 1);
  tick(book, 1, 2);
  db.prepare('UPDATE chapters SET text = ? WHERE id = ?').run(
    `${SECRET} came by. ${QUOTE}.`,
    chapter(book, 3),
  );
  const corvin = addCard({ seriesId }, 'Corvin', chapter(book, 1));
  addFact(corvin, chapter(book, 1), 'He carries a lantern');
  const store = (of: TestBook, number: number) =>
    db
      .prepare(
        `INSERT INTO recaps (id, owner_id, book_id, chapter_id, body, pictures_state, rev, created_at)
         VALUES (?, ?, ?, ?, '{"version":9,"blocks":[],"cardIds":[]}', 'done', 1, '2026-01-01')`,
      )
      .run(newId(), ownerId, of.id, chapter(of, number));
  const job = (chapterId: Id, more: Partial<JobRun> = {}): JobRun => ({
    id: newId(),
    ownerId,
    kind: 'recap',
    bookId: book.id,
    chapterId,
    targetId: null,
    attempt: 1,
    signal: new AbortController().signal,
    ...more,
  });
  const prepare = (chapterId: Id) => withNextChapter(runRecapJob)(job(chapterId), services);
  /** Everything a new device would get. */
  const device = () => pullChanges(services, ownerId, { since: 0, book: book.id, shape: SYNC_SHAPE });
  const reads = () => db.prepare('SELECT count(*) FROM reads').pluck().get();
  const send = (type: 'read.tick' | 'read.untick', ...chapterIds: Id[]) =>
    applyOps(services, ownerId, [
      { opId: newId(), type, payload: { bookId: book.id, chapterIds }, at: '2026-02-01T10:00:00.000Z' },
    ]);
  return { ...library, seriesId, book, corvin, store, job, prepare, device, reads, send };
};

describe('a chapter that is made ready before its tick', () => {
  it('reaches no device, no question and no count before the tick', async () => {
    const { book, chapter, prepare, device, reads, corvin, row, db, services } = setUp();
    const before = JSON.stringify(device().upserts);
    await prepare(chapter(book, 3));
    expect(db.prepare('SELECT ahead FROM recaps').pluck().all()).toEqual([1]);
    expect(reads()).toBe(2);
    expect(JSON.stringify(device())).not.toContain(SECRET);
    const withoutRevs = (text: string) => text.replace(/"rev":\d+/g, '');
    expect(withoutRevs(JSON.stringify(device().upserts))).toBe(withoutRevs(before));
    expect(row('card', corvin)?.facts).toHaveLength(1);
    expect(row('chapter', chapter(book, 3))).toMatchObject({ read: false, recapState: 'none' });
    expect(services.jobs.added.filter(({ kind }) => kind === 'recap_pictures')).toMatchObject([
      { chapterId: chapter(book, 3), isLast: true },
    ]);
  });

  it('is there at once with the tick, as news and without AI', async () => {
    const { book, chapter, prepare, send, corvin, row, db, services } = setUp();
    await prepare(chapter(book, 3));
    db.prepare("UPDATE card_facts SET created_at = '2026-01-05' WHERE chapter_id = ?").run(chapter(book, 3));
    const calls = services.engine.calls.length;
    send('read.tick', chapter(book, 3));
    expect(services.engine.calls).toHaveLength(calls);
    const recapId = db.prepare<[], Id>('SELECT id FROM recaps').pluck().get() as Id;
    expect(JSON.stringify(row('recap', recapId))).toContain(SECRET);
    expect(row('card', corvin)?.facts).toHaveLength(2);
    const updatedAt = row('card', corvin)?.updatedAt as string;
    expect(updatedAt > '2026-02').toBe(true);
    // A second tick brings it back as it was.
    send('read.untick', chapter(book, 3));
    send('read.tick', chapter(book, 3));
    expect(row('card', corvin)?.updatedAt).toBe(updatedAt);
  });

  it('is only the one after the last ticked chapter', async () => {
    const { book, chapter, prepare, services, db, send } = setUp();
    await prepare(chapter(book, 4));
    expect(services.engine.calls).toEqual([]);
    send('read.untick', chapter(book, 2));
    await prepare(chapter(book, 3));
    expect(services.engine.calls).toEqual([]);
    expect(db.prepare('SELECT count(*) FROM recaps').pluck().get()).toBe(0);
  });

  it('is planned after each tick, behind everything else, in the book that is read now', () => {
    const { book, chapter, services, send, store, addBook, seriesId, db, ownerId } = setUp();
    const other = addBook(seriesId, 2);
    store(book, 3);
    send('read.tick', chapter(book, 3));
    const planned = () => services.jobs.added.filter(({ isLast }) => isLast).map((job) => job.chapterId);
    expect(planned()).toEqual([chapter(book, 4)]);
    db.prepare("INSERT INTO reads (owner_id, chapter_id, at) VALUES (?, ?, '2026-03-01')").run(
      ownerId,
      chapter(other, 1),
    );
    planNextChapter(services);
    expect(planned()).toEqual([chapter(book, 4), chapter(other, 2)]);
  });

  it('finishes as usual when the tick comes while it is made', async () => {
    const { book, chapter, job, services, db, send, row } = setUp();
    await withNextChapter((run, own) => {
      send('read.tick', chapter(book, 3));
      return runRecapJob(run, own);
    })(job(chapter(book, 3)), services);
    const recap = db.prepare<[], { id: Id; ahead: number }>('SELECT id, ahead FROM recaps').get();
    expect(recap?.ahead).toBe(0);
    expect(row('recap', recap?.id as Id)).not.toBeNull();
  });

  it('gets its pictures too, and a card that is known already gets one from what is read', async () => {
    const { book, chapter, prepare, job, services, db, corvin } = setUp();
    await prepare(chapter(book, 3));
    const recapId = db.prepare<[], Id>('SELECT id FROM recaps').pluck().get() as Id;
    const run = (targetId: Id) =>
      withNextChapter(runRecapPicturesJob)(
        job(chapter(book, 3), { kind: 'recap_pictures', targetId }),
        services,
      );
    await run(recapId);
    expect(db.prepare('SELECT pictures_state FROM recaps').pluck().get()).toBe('done');
    services.engine.calls.length = 0;
    await run(corvin);
    expect(JSON.stringify(services.engine.calls)).not.toContain(SECRET);
  });
});

describe('the database of such a job', () => {
  it('shows the tick inside each call and leaves nothing behind, also after an error', () => {
    const { book, chapter, db, ownerId, reads } = setUp();
    const own = asIfRead(db, ownerId, chapter(book, 3));
    const count = (from = own) => from.prepare('SELECT count(*) FROM reads').pluck().get();
    expect([count(), reads()]).toEqual([3, 2]);
    expect(transact(own, () => [count(), count()])).toEqual([3, 3]);
    expect(reads()).toBe(2);
    expect(() =>
      transact(own, () => {
        own.prepare("UPDATE chapters SET title = 'changed'").run();
        throw new Error('stop');
      }),
    ).toThrow('stop');
    expect(() => own.prepare('INSERT INTO reads (owner_id) VALUES (1)').run()).toThrow();
    expect([count(), reads()]).toEqual([3, 2]);
    expect(db.prepare("SELECT 1 FROM chapters WHERE title = 'changed'").get()).toBeUndefined();
    expect(db.inTransaction).toBe(false);
  });

  it('works with the views of earlier chapters', () => {
    const { book, chapter, db, ownerId, reads } = setUp();
    const own = asIfRead(db, ownerId, chapter(book, 3));
    const count = () => own.prepare('SELECT count(*) FROM reads').pluck().get();
    expect(withOnly(own, ownerId, [chapter(book, 1)], count)).toBe(1);
    expect(transact(own, () => [withOnly(own, ownerId, [chapter(book, 1)], count), count()])).toEqual([1, 3]);
    expect([count(), reads()]).toEqual([3, 2]);
    expect(db.inTransaction).toBe(false);
  });
});
