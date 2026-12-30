import {
  type Book,
  type BookStory,
  type EntityMap,
  type Id,
  newId,
  now,
  type Op,
  type OpInput,
  SYNC_SHAPE,
  SYNC_TYPES,
} from '@epigraph/shared';
import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { setDeps, visibleRow } from '../../../server/src/db/visible';
import { insertRow, storeTinyNovel } from '../../../server/src/db/visible-fixture';
import { applyOps } from '../../../server/src/ops/index';
import { pullChanges } from '../../../server/src/sync/index';
import { libraryShape, storeLibrary } from '../../../server/src/sync/random-library';
import { createTestServices } from '../../../server/src/testing/index';
import { applyOp } from './apply-op';
import {
  addOps,
  forgetSettledOps,
  openDatabase,
  readView,
  settleOps,
  storedScopes,
  storePull,
  unsentOps,
} from './device/storage';
import type { DeviceRows } from './types';

type Server = ReturnType<typeof createTestServices>;
const op = (input: OpInput) => ({ opId: newId(), at: now(), ...input }) as Op;

/** The rows of one book on a device that has just synced. */
const pull = ({ services, ownerId }: Server, book: Id): DeviceRows => {
  const rows = Object.fromEntries(SYNC_TYPES.map((type) => [type, new Map()])) as DeviceRows;
  for (const { type, id, data } of pullChanges(services, ownerId, { book, since: 0, shape: SYNC_SHAPE })
    .upserts) {
    (rows[type] as Map<Id, EntityMap[typeof type]>).set(id, data);
  }
  return rows;
};
const textOf = (rows: DeviceRows) => JSON.stringify(Object.values(rows).map((map) => [...map.values()]));

describe('an untick without a connection', () => {
  const book = fixtureIds.book;
  const six = fixtureIds.chapter(6);
  const start = () => {
    const server = createTestServices();
    storeTinyNovel(server.db, server.ownerId, allOrds(6));
    const cardId = [...pull(server, book).card.values()].find(
      (card) => !card.facts.some((fact) => fact.deps.includes(six)),
    )?.id as Id;
    const add = (table: 'card_names' | 'card_summaries', values: Record<string, string>) => {
      const row = { id: newId(), owner_id: server.ownerId, card_id: cardId, created_at: now(), ...values };
      insertRow(server.db, table, row);
      setDeps(server.db, table === 'card_names' ? 'card_name' : 'card_summary', row.id, [six]);
    };
    const untick = op({ type: 'read.untick', payload: { bookId: book, chapterIds: [six] } });
    return { server, cardId, add, untick };
  };

  it('takes away a summary and an alias that no fact of the card stands for', () => {
    const { server, cardId, add, untick } = start();
    add('card_names', { name: 'Zephyrine', role: 'alias' });
    add('card_summaries', { text: 'She lit the lamp.' });
    const before = pull(server, book);
    expect(before.card.get(cardId)).toMatchObject({ summary: 'She lit the lamp.' });
    const after = applyOp(before, untick);
    expect(textOf(after)).not.toMatch(/Zephyrine|lit the lamp/);
    expect(after.card.get(cardId)).toMatchObject({ name: before.card.get(cardId)?.name, summary: '' });
  });

  it('takes away a card whose name came from the chapter, until the server sends the older name', () => {
    const { server, cardId, add, untick } = start();
    add('card_names', { name: 'Zephyrine', role: 'name' });
    const before = pull(server, book);
    expect(before.card.get(cardId)?.name).toBe('Zephyrine');
    expect(applyOp(before, untick).card.has(cardId)).toBe(false);
    applyOps(server.services, server.ownerId, [untick]);
    expect(pull(server, book).card.get(cardId)?.name).not.toBe('Zephyrine');
  });

  it('takes away the story of a book with any chapter it tells about', () => {
    const { server, untick } = start();
    const before = pull(server, book);
    const story: BookStory = {
      writtenBy: 'ai',
      upTo: 'Chapter 5',
      deps: [six],
      parts: [{ title: 'The end', text: 'She lit the lamp.' }],
      people: [],
    };
    before.book.set(book, { ...(before.book.get(book) as Book), story });
    expect(applyOp(before, untick).book.get(book)?.story).toBeNull();
    const five = op({ type: 'read.untick', payload: { bookId: book, chapterIds: [fixtureIds.chapter(5)] } });
    expect(applyOp(before, five).book.get(book)?.story).toEqual(story);
  });

  it('takes away the title of a part with its last ticked chapter', () => {
    const { server } = start();
    const before = pull(server, book);
    const part = [...before.chapter.values()].filter((chapter) => chapter.part === 1);
    const read = part.filter((chapter) => chapter.read).map((chapter) => chapter.id);
    expect(part[0]?.partTitle).toBeTruthy();
    const untick = (chapterIds: Id[]) => op({ type: 'read.untick', payload: { bookId: book, chapterIds } });
    const almost = applyOp(before, untick(read.slice(1)));
    expect(almost.chapter.get(part[0]?.id ?? '')?.partTitle).toBe(part[0]?.partTitle);
    const none = untick(read);
    const after = applyOp(before, none);
    applyOps(server.services, server.ownerId, [none]);
    for (const { id } of part) {
      const { partTitle, partTitleHidden } = visibleRow(server.db, server.ownerId, 'chapter', id)?.data ?? {};
      expect(after.chapter.get(id)).toMatchObject({ partTitle, partTitleHidden });
      expect(partTitleHidden).toBe(true);
    }
  });

  it('leaves nothing of the chapter in any library, also after the reader saved a card again', async () => {
    await fc.assert(
      fc.asyncProperty(libraryShape, fc.nat(), async (shape, pick) => {
        // SQLite gives its memory back only between two turns of the event loop.
        await new Promise((resolve) => setImmediate(resolve));
        const server = createTestServices();
        const library = storeLibrary(server.db, server.ownerId, 1, shape);
        for (const bookId of library.books) {
          const rows = pull(server, bookId);
          const read = library.chapters.filter((chapter) => rows.chapter.get(chapter.id)?.read);
          const gone = read[pick % Math.max(read.length, 1)];
          if (!gone) continue;
          const edits = [...rows.card.values()].flatMap(
            ({ id: cardId, name, aliases, summary, textDeps }) => [
              op({ type: 'card.edit_name', payload: { cardId, name: `Old ${name}` } }),
              op({ type: 'card.edit_aliases', payload: { cardId, aliases: [...aliases, 'mine'] } }),
              op({
                type: 'card.edit_summary',
                payload: { cardId, summary: `${summary} and more`, chapterIds: textDeps.summary },
              }),
            ],
          );
          const untick = op({
            type: 'read.untick',
            payload: { bookId: gone.bookId, chapterIds: [gone.id] },
          });
          for (const before of [rows, edits.reduce(applyOp, rows)]) {
            const text = textOf(applyOp(before, untick));
            expect(text).not.toContain(`dep#1-${gone.index}#`);
            expect(text).not.toContain(`title#1-${gone.index}#`);
          }
        }
        server.db.close();
      }),
      { numRuns: Number(process.env.RUNS ?? 60) },
    );
  }, 200_000);
});

/** The stored data of a device, with the same steps as its sync but in an order that the test chooses. */
const openDevice = async (server: Server, book: Id, clock: number) => {
  const db = await openDatabase(newId(), { indexedDB: new IDBFactory(), IDBKeyRange });
  const pullNow = async () => {
    for (let isStored = false; !isStored; ) {
      const since = (await storedScopes(db)).get(book) ?? 0;
      isStored = await storePull(
        db,
        book,
        since,
        pullChanges(server.services, server.ownerId, { book, since, shape: SYNC_SHAPE }),
      );
    }
    await forgetSettledOps(db);
  };
  await pullNow();
  return {
    pull: pullNow,
    change: (input: OpInput, at: number) =>
      addOps(db, [{ op: { ...op(input), at: new Date(at + clock).toISOString() }, ackRev: null }]),
    send: async ({ isAnswerLost = false } = {}) => {
      const ops = await unsentOps(db, []);
      if (ops.length === 0) return;
      const { rev, results } = applyOps(server.services, server.ownerId, ops);
      if (!isAnswerLost) await settleOps(db, rev, results);
    },
    rows: async () => (await readView(db, book, [])).rows,
    close: () => db.close(),
  };
};

describe('ticks and unticks on two devices', () => {
  const book = fixtureIds.book;
  const [tick, untick, upTo] = (['read.tick', 'read.untick', 'read.tick_up_to'] as const).map(
    (type) =>
      (ord: number): OpInput =>
        type === 'read.tick_up_to'
          ? { type, payload: { bookId: book, chapterId: fixtureIds.chapter(ord) } }
          : { type, payload: { bookId: book, chapterIds: [fixtureIds.chapter(ord)] } },
  ) as [(ord: number) => OpInput, (ord: number) => OpInput, (ord: number) => OpInput];
  const steps = fc.array(
    fc.record({
      device: fc.nat(1),
      action: fc.constantFrom('tick', 'untick', 'upTo', 'send', 'lostSend', 'pull'),
      // Few chapters, so that the changes meet.
      ord: fc.integer({ min: 3, max: 4 }),
    }),
    { minLength: 4, maxLength: 20 },
  );
  const START = Date.parse('2026-02-01T10:00:00.000Z');
  const MINUTE = 60_000;

  it('end in the same state on the devices and the server, whatever arrives first', async () => {
    const clocks = fc.constantFrom(-3 * MINUTE, 0, 3 * MINUTE);
    await fc.assert(
      fc.asyncProperty(steps, fc.tuple(clocks, clocks), async (list, [first, second]) => {
        const server = createTestServices();
        storeTinyNovel(server.db, server.ownerId, allOrds(3));
        const devices = [await openDevice(server, book, first), await openDevice(server, book, second)];
        for (const [index, { device: n, action, ord }] of list.entries()) {
          const device = devices[n];
          if (!device) continue;
          const at = START + index * MINUTE;
          if (action === 'send') await device.send();
          else if (action === 'lostSend') await device.send({ isAnswerLost: true });
          else if (action === 'pull') await device.pull();
          else await device.change({ tick, untick, upTo }[action](ord), at);
        }
        for (const device of devices) await device.send();
        const fresh = pull(server, book);
        for (const device of devices) {
          await device.pull();
          expect(await device.rows()).toEqual(fresh);
          device.close();
        }
        server.db.close();
      }),
      { numRuns: Number(process.env.RUNS ?? 60) },
    );
  }, 200_000);

  it('hide a chapter everywhere when one device unticks it with a slow clock', async () => {
    const server = createTestServices();
    storeTinyNovel(server.db, server.ownerId, allOrds(5));
    const device = await openDevice(server, book, -2 * MINUTE);
    applyOps(server.services, server.ownerId, [{ ...op(tick(6)), at: new Date(START).toISOString() }]);
    await device.pull();
    await device.change(untick(6), START + 1000);
    await device.send();
    expect(pull(server, book).chapter.get(fixtureIds.chapter(6))?.read).toBe(false);
    await device.pull();
    expect(await device.rows()).toEqual(pull(server, book));
    device.close();
  });

  it('hide a chapter everywhere when its untick arrives after changes made later elsewhere', async () => {
    const server = createTestServices();
    storeTinyNovel(server.db, server.ownerId, allOrds(5));
    const device = await openDevice(server, book, 0);
    await device.change(untick(5), START);
    for (const [index, input] of [untick(5), tick(5)].entries()) {
      const at = new Date(START + (index + 1) * 1000).toISOString();
      applyOps(server.services, server.ownerId, [{ ...op(input), at }]);
    }
    // The device hides the rows that it gets, because its own untick is still waiting.
    await device.pull();
    await device.send();
    await device.pull();
    expect(pull(server, book).chapter.get(fixtureIds.chapter(5))?.read).toBe(false);
    expect(await device.rows()).toEqual(pull(server, book));
    device.close();
  });

  it('show a chapter again that was ticked elsewhere while the answer to its untick was lost', async () => {
    const server = createTestServices();
    storeTinyNovel(server.db, server.ownerId, allOrds(5));
    const device = await openDevice(server, book, 0);
    await device.change(untick(5), START);
    await device.send({ isAnswerLost: true });
    applyOps(server.services, server.ownerId, [{ ...op(tick(5)), at: new Date(START + 1000).toISOString() }]);
    await device.pull();
    await device.send();
    await device.pull();
    expect(await device.rows()).toEqual(pull(server, book));
    device.close();
  });
});
