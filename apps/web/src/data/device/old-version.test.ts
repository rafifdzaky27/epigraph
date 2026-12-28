import { type Book, newId, type OpInput, Session } from '@epigraph/shared';
import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import { selectLibrary } from '../select';
import type { DeviceRows } from '../types';
import { createBrowser, type Server, see } from './testing';

const { book } = fixtureIds;
/** A sentence that only Chapter 9, with `ord` 10, tells. */
const SECRET = 'did not drown';
const note = (text: string): OpInput => ({
  type: 'note.add',
  payload: { noteId: newId(), bookId: book, targetType: 'book', targetId: book, text },
});
const untick = (ord: number): OpInput => ({
  type: 'read.untick',
  payload: { bookId: book, chapterIds: [fixtureIds.chapter(ord)] },
});
const notesOf = (rows: DeviceRows) => [...rows.note.values()].map((row) => row.text).sort();
const notesOnServer = () => server.db.prepare('SELECT text FROM notes ORDER BY text').pluck().all();
/** Without what version 1 does not know. */
const shownOf = (rows: DeviceRows) => ({
  library: selectLibrary(rows),
  books: [...rows.book.values()],
  recaps: [...rows.recap.values()],
  cards: [...rows.card.values()].map(({ textDeps, ...card }) => card),
  mysteries: [...rows.mystery.values()],
});

let server: Server;
let browser: ReturnType<typeof createBrowser>;
beforeEach(() => {
  server = createTestServices();
  storeTinyNovel(server.db, server.ownerId, allOrds(10));
  browser = createBrowser(() => server);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  browser.close();
  vi.restoreAllMocks();
});

/** Leaves the database behind as the first released version did, with `ops` that were not sent. */
const useVersion1 = async (...ops: OpInput[]) => {
  const device = browser.start();
  const { rows } = await see(device, (now) => expect(now.recap.size).toBe(11));
  await device.sync();
  const before = shownOf(rows());
  browser.close();
  const db = await browser.open(server.ownerId);
  await db.rows
    .where('type')
    .equals('card')
    .modify((row) => {
      delete (row.data as { textDeps?: unknown }).textDeps;
    });
  await db.rows
    .where('type')
    .equals('book')
    .modify((row) => {
      delete (row.data as { story?: unknown }).story;
    });
  await db.values.put({ key: 'rowsVersion', value: 1 });
  for (const op of ops) {
    await db.outbox.add({
      op: { opId: newId(), at: new Date().toISOString(), ...op },
      ackRev: null,
    } as never);
  }
  db.close();
  return before;
};

it('still knows the reader without a connection when the session was saved by an earlier version', () => {
  const saved = {
    user: { id: newId(), name: 'Reader', email: 'reader@example.org' },
    authMode: 'access',
    features: { ask: true, upload: true, generatePictures: true },
    version: 'abc',
  };
  expect(Session.parse(saved)).toMatchObject(saved);
});

describe('the first start after an update from version 1', () => {
  it('shows the same library without a connection, and keeps and sends what was waiting', async () => {
    const before = await useVersion1(note('Not sent yet'));
    browser.network = 'offline';
    const device = browser.start();
    const { rows } = await see(device, (now) => expect(notesOf(now)).toEqual(['Not sent yet']));
    expect(shownOf(rows())).toEqual(before);
    expect(device.link.get().storage).toBe('device');

    // Also after another start, and changes work on the old rows.
    browser.close();
    const again = browser.start();
    await again.dispatch(note('Written now'));
    await see(again, (now) => {
      expect(shownOf(now)).toEqual(before);
      expect(notesOf(now)).toEqual(['Not sent yet', 'Written now']);
    });

    browser.network = 'online';
    await again.sync();
    expect(notesOnServer()).toEqual(['Not sent yet', 'Written now']);
    const db = await browser.open(server.ownerId);
    const cards = await db.rows.where('type').equals('card').toArray();
    const books = await db.rows.where('type').equals('book').toArray();
    db.close();
    expect(cards.length).toBeGreaterThan(0);
    for (const { data } of cards) expect(data).toHaveProperty('textDeps');
    expect(books.map(({ data }) => (data as Book).story)).toEqual([null]);
  });

  it('hides every name that may come from a chapter which is unticked before the server answers', async () => {
    await useVersion1();
    browser.network = 'offline';
    const device = browser.start();
    await see(device, (rows) => expect(rows.card.size).toBeGreaterThan(0));
    await device.dispatch(untick(10));
    await see(device, (rows) => {
      expect(rows.recap.size).toBe(10);
      expect(rows.card.size).toBe(0);
    });
    expect(await browser.stored()).not.toContain(SECRET);

    browser.network = 'online';
    await device.sync();
    await see(device, (rows) => expect(rows.card.size).toBeGreaterThan(0));
    expect(await browser.stored()).not.toContain(SECRET);
  });

  it('hides them too when the old version has unticked the chapter', async () => {
    await useVersion1(untick(10));
    browser.network = 'offline';
    await see(browser.start(), (rows) => {
      expect(rows.recap.size).toBe(10);
      expect(rows.card.size).toBe(0);
    });
  });

  it('works on a full disk', async () => {
    const before = await useVersion1();
    browser.network = 'offline';
    browser.isFull = true;
    const device = browser.start();
    const { rows } = await see(device, (now) => expect(now.recap.size).toBe(11));
    expect(shownOf(rows())).toEqual(before);
  });
});

it('starts in memory when a new device has no space at all', async () => {
  browser.isFull = true;
  const device = browser.start();
  await see(device, (rows) => expect(rows.recap.size).toBe(11));
  expect(device.link.get().storage).toBe('memory');
});
