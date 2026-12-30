import { api, newId, type OpInput } from '@epigraph/shared';
import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import { isBusy } from '../../pwa/busy';
import { PICTURE_CACHE } from '../../pwa/picture-cache';
import type { DeviceRows } from '../types';
import { createBrowser, loseConnection, type Server, see } from './testing';

const { book } = fixtureIds;
/** A sentence that only Chapter 9, with `ord` 10, tells. */
const SECRET = 'did not drown';
const note = (text: string, noteId = newId()): OpInput => ({
  type: 'note.add',
  payload: { noteId, bookId: book, targetType: 'book', targetId: book, text },
});
const untick = (ord: number): OpInput => ({
  type: 'read.untick',
  payload: { bookId: book, chapterIds: [fixtureIds.chapter(ord)] },
});
const notesOf = (rows: DeviceRows) => [...rows.note.values()].map((row) => row.text).sort();
const notesOnServer = () => server.db.prepare('SELECT text FROM notes ORDER BY text').pluck().all();
const hasAllRecaps = (rows: DeviceRows) => expect(rows.recap.size).toBe(11);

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

/** An open book without a connection to the server. */
const openOffline = async () => {
  const device = browser.start();
  await see(device, hasAllRecaps);
  await device.sync();
  browser.network = 'offline';
  return device;
};

describe('a lost connection to the database', () => {
  it('is repaired once for everything that was running, and nothing is lost', async () => {
    const device = await openOffline();
    loseConnection(browser.databases[0] as (typeof browser.databases)[0]);
    await Promise.all([
      device.dispatch(note('One')),
      device.dispatch(note('Two')),
      device.dispatch(note('Three')),
      device.hear(99),
    ]);
    const { rows } = await see(device, (now) => expect(notesOf(now)).toEqual(['One', 'Three', 'Two']));
    hasAllRecaps(rows());
    expect(device.link.get().storage).toBe('device');
    // They are on the device itself, not only on the screen.
    browser.close();
    await see(browser.start(), (now) => {
      hasAllRecaps(now);
      expect(notesOf(now)).toEqual(['One', 'Three', 'Two']);
    });
  });

  it('may happen again a moment later', async () => {
    const device = await openOffline();
    for (const text of ['One', 'Two', 'Three', 'Four']) {
      loseConnection(browser.databases[0] as (typeof browser.databases)[0]);
      await device.dispatch(note(text));
    }
    await see(device, (rows) => {
      hasAllRecaps(rows);
      expect(notesOf(rows)).toHaveLength(4);
    });
    expect(device.link.get().storage).toBe('device');
  });

  it('that cannot be repaired leaves what is on the screen, in memory', async () => {
    const device = await openOffline();
    const [db] = browser.databases as [(typeof browser.databases)[0]];
    vi.spyOn(db, 'open').mockRejectedValue(new DOMException('Lost', 'UnknownError'));
    loseConnection(db);
    await device.dispatch(note('Written after it'));
    await see(device, (rows) => {
      hasAllRecaps(rows);
      expect(notesOf(rows)).toEqual(['Written after it']);
    });
    expect(device.link.get().storage).toBe('memory');
    await device.dispatch(untick(10));
    await see(device, (rows) => expect(rows.recap.size).toBe(10));
    browser.network = 'online';
    await device.sync();
    expect(notesOnServer()).toEqual(['Written after it']);
  });
});

describe('a full disk', () => {
  it('keeps everything readable, and what is written meanwhile is stored later', async () => {
    const device = await openOffline();
    browser.isFull = true;
    await device.dispatch(note('No space'));
    const { rows } = await see(device, (now) => expect(notesOf(now)).toEqual(['No space']));
    hasAllRecaps(rows());
    // `memory` tells the reader that new changes are lost when the page closes.
    expect(device.link.get()).toMatchObject({ state: 'offline', storage: 'memory' });
    // Nothing may start the page again without asking.
    expect(isBusy()).toBe(true);

    await device.dispatch(untick(10));
    await see(device, (now) => expect(now.recap.size).toBe(10));
    expect(await browser.stored()).not.toContain(SECRET);

    browser.isFull = false;
    await device.dispatch(note('Space again'));
    expect(device.link.get().storage).toBe('device');
    expect(isBusy()).toBe(false);
    browser.close();
    const again = browser.start();
    await see(again, (now) => {
      expect(now.recap.size).toBe(10);
      expect(notesOf(now)).toEqual(['No space', 'Space again']);
    });
    browser.network = 'online';
    await again.sync();
    await again.sync();
    expect(notesOnServer()).toEqual(['No space', 'Space again']);
  });

  it('does not keep changes from the server', async () => {
    const device = await openOffline();
    browser.network = 'online';
    browser.isFull = true;
    await device.dispatch(note('No space'));
    expect(notesOnServer()).toEqual(['No space']);
    expect(device.link.get()).toMatchObject({ state: 'online', storage: 'memory' });
    await see(device, (rows) => {
      hasAllRecaps(rows);
      expect(notesOf(rows)).toEqual(['No space']);
    });
  });

  it('gives up the stored pictures first', async () => {
    const device = await openOffline();
    const cache = await browser.caches.open(PICTURE_CACHE);
    await cache.put(`http://localhost${api.imageFile.path.replace(':id', newId())}`);
    browser.isFull = true;
    vi.spyOn(browser.caches, 'delete').mockImplementation(async () => {
      browser.isFull = false;
      return true;
    });
    await device.dispatch(note('Fits now'));
    expect(await browser.stored()).toContain('Fits now');
    expect(device.link.get().storage).toBe('device');
  });
});

it('syncs in a browser that refuses to remember who is signed in', async () => {
  browser.memory.set = () => {
    throw new DOMException('No space', 'QuotaExceededError');
  };
  browser.memory.get = () => {
    throw new DOMException('Not allowed', 'SecurityError');
  };
  const device = browser.start();
  await see(device, hasAllRecaps);
  await device.dispatch(note('Sent'));
  expect(device.link.get().state).toBe('online');
  expect(notesOnServer()).toEqual(['Sent']);
});

describe('what the reader is told about the connection', () => {
  const answer = (status: number, body: string) => {
    browser.intercept = () => new Response(body, { status });
  };
  const fault = JSON.stringify({ error: { code: 'internal', message: 'x' } });

  it.each([
    ['a proxy without a server behind it', 502, '<html>Bad gateway</html>', 'down'],
    ['a server that fails', 500, fault, 'fault'],
  ])('tells %s from a missing connection', async (_name, status, body, state) => {
    const device = await openOffline();
    await device.sync().catch(() => undefined);
    expect(device.link.get().state).toBe('offline');
    browser.network = 'online';
    answer(status, body);
    await device.sync().catch(() => undefined);
    expect(device.link.get().state).toBe(state);
    browser.intercept = () => undefined;
    await device.sync();
    expect(device.link.get().state).toBe('online');
  });
});

it('loads the pictures of the open book before somebody looks at them', async () => {
  const loaded = new Set<string>();
  browser.loadPicture = async (address) => {
    loaded.add(address);
    return true;
  };
  const device = browser.start();
  const { rows } = await see(device, hasAllRecaps);
  const thumbs = [...rows().image.values()].flatMap(({ files }) => files.thumb ?? []);
  expect(thumbs.length).toBeGreaterThan(0);
  const all = thumbs.map((id) => api.imageFile.path.replace(':id', id));
  await vi.waitFor(() => expect([...loaded]).toEqual(expect.arrayContaining(all)));
});
