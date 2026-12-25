import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ApiError, api, type Id, newId, type OpInput } from '@epigraph/shared';
import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
} from '@epigraph/shared/fixtures/tiny-novel';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../../server/src/app';
import { openDb } from '../../../../server/src/db/index';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import { PICTURE_CACHE } from '../../pwa/picture-cache';
import { createRequest } from '../api';
import { selectChapters } from '../select';
import type { DeviceRows } from '../types';
import { createDevice, type Device } from './device';
import { type Database, openDatabase, type View } from './storage';

const { book } = fixtureIds;
/** A sentence that only Chapter 9, with `ord` 10, tells. */
const SECRET = 'did not drown';
const untick = (...ords: number[]): OpInput => ({
  type: 'read.untick',
  payload: { bookId: book, chapterIds: ords.map(fixtureIds.chapter) },
});
const tick = (...ords: number[]): OpInput => ({
  type: 'read.tick',
  payload: { bookId: book, chapterIds: ords.map(fixtureIds.chapter) },
});
const note = (text: string, noteId = newId()): OpInput => ({
  type: 'note.add',
  payload: { noteId, bookId: book, targetType: 'book', targetId: book, text },
});

/** Cache Storage with only what the device uses. */
const createCaches = () => {
  const stores = new Map<string, Map<string, Request>>();
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Request>();
    stores.set(name, store);
    return {
      put: async (url: string) => void store.set(url, new Request(url)),
      keys: async () => [...store.values()],
      delete: async (request: Request) => store.delete(request.url),
    };
  };
  const storage = {
    open,
    has: async (name: string) => stores.has(name),
    delete: async (name: string) => stores.delete(name),
  };
  return storage as typeof storage & CacheStorage;
};

type Server = ReturnType<typeof createTestServices>;
type Network = 'online' | 'offline' | 'expired' | 'loses answers';

/** One browser: its storage lasts, and `start` opens the page again. */
const createBrowser = (server: () => Server) => {
  const factory = new IDBFactory();
  const memory = new Map<string, string>();
  const caches = createCaches();
  const pages: Device[] = [];
  const browser = {
    network: 'online' as Network,
    sent: [] as string[],
    caches,
    memory,
    reload: vi.fn(),
    databases: [] as Database[],
    async open(id: Id): Promise<Database> {
      const db = await openDatabase(id, { indexedDB: factory, IDBKeyRange });
      browser.databases.push(db);
      return db;
    },
    /** The text of everything in the database, as somebody would find it on the device. */
    async stored(): Promise<string> {
      const db = await browser.open(userOf(server()));
      const tables = await Promise.all(db.tables.map((table) => table.toArray()));
      db.close();
      return JSON.stringify(tables);
    },
    start(): Device {
      const device = createDevice({
        request: createRequest(async (url, init) => {
          if (browser.network === 'offline') throw new TypeError('Failed to fetch');
          if (browser.network === 'expired') return new Response(null, { status: 401 });
          browser.sent.push(`${init.method} ${url.split('?')[0]}`);
          // The signal of jsdom and the requests of Node do not fit together.
          const response = await server().app.request(url, { ...init, signal: undefined });
          if (browser.network === 'loses answers') throw new TypeError('Failed to fetch');
          return response;
        }),
        memory: {
          getItem: (key) => memory.get(key) ?? null,
          setItem: (key, value) => void memory.set(key, value),
        },
        caches,
        open: browser.open,
        reload: browser.reload,
      });
      pages.push(device);
      device.start();
      return device;
    },
    close() {
      for (const page of pages.splice(0)) page.close();
    },
  };
  return browser;
};

const userOf = ({ ownerId }: Server) => ownerId;

/** Waits until a book on the device looks as expected. */
const see = async (device: Device, check: (rows: DeviceRows) => void, bookId: Id | null = book) => {
  const value = device.view(bookId);
  const stop = value.subscribe(() => undefined);
  await vi.waitFor(() => {
    const view = value.get() as View;
    expect(view?.ready).toBe(true);
    check(view.rows);
  });
  return { rows: () => (value.get() as View).rows, stop };
};
const notesOf = (rows: DeviceRows) => [...rows.note.values()].map((row) => row.text).sort();
const readOrds = (rows: DeviceRows) =>
  selectChapters(rows, book)
    .filter((chapter) => chapter.read)
    .map((chapter) => chapter.ord);
const plain = (rows: DeviceRows) =>
  Object.fromEntries(
    Object.entries(rows).map(([type, map]) => [
      type,
      Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1))),
    ]),
  );

let server: Server;
const browsers: ReturnType<typeof createBrowser>[] = [];
const newBrowser = () => {
  const browser = createBrowser(() => server);
  browsers.push(browser);
  return browser;
};

beforeEach(() => {
  server = createTestServices();
  storeTinyNovel(server.db, server.ownerId, allOrds(10));
});
afterEach(() => {
  for (const browser of browsers.splice(0)) browser.close();
});

describe('loading', () => {
  it('stores a book on first use and then opens it without a connection', async () => {
    const browser = newBrowser();
    await see(browser.start(), (rows) => expect(rows.recap.size).toBe(11));
    browser.close();
    browser.network = 'offline';
    const again = browser.start();
    const { rows } = await see(again, (now) => expect(now.recap.size).toBe(11));
    expect(rows().book.get(book)?.chaptersRead).toBe(11);
    expect(again.session.get()?.user.name).toBe('Reader');
    await vi.waitFor(() => expect(again.link.get().state).toBe('offline'));
  });

  it('asks only once per change when nothing else is open', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    await device.sync();
    browser.sent.length = 0;
    await device.sync();
    expect(browser.sent).toEqual(['GET /api/sync']);
    // Another window has loaded this state already.
    await device.hear(1);
    expect(browser.sent).toHaveLength(1);
  });

  it('answers with nothing for a book that does not exist', async () => {
    const browser = newBrowser();
    await see(browser.start(), (rows) => expect(rows.chapter.size).toBe(0), newId());
  });

  it('starts from the beginning after the server went back to a backup', async () => {
    const backup = join(mkdtempSync(join(tmpdir(), 'epigraph-')), 'backup.db');
    server.db.exec(`VACUUM INTO '${backup}'`);
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    await device.dispatch(untick(10));
    await see(device, (rows) => expect(rows.recap.size).toBe(10));
    const db = openDb(backup);
    server = { ...server, db, app: createApp({ ...server.services, db }) };
    await device.sync();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    db.close();
    rmSync(dirname(backup), { recursive: true });
  });
});

describe('unticking', () => {
  it('on another device deletes everything of the chapter here', async () => {
    const [here, there] = [newBrowser(), newBrowser()];
    const device = here.start();
    await see(device, (rows) => expect(rows.recap.has(fixtureIds.recap(10))).toBe(true));
    expect(await here.stored()).toContain(SECRET);
    await there.start().dispatch(untick(10));
    await device.sync();
    expect(await here.stored()).not.toContain(SECRET);
    await see(device, (rows) => expect(readOrds(rows)).toEqual(allOrds(9)));
  });

  it('without a connection deletes the text and the pictures at once, and a tick brings them back', async () => {
    const browser = newBrowser();
    const device = browser.start();
    const { rows } = await see(device, (now) => expect(now.recap.size).toBe(11));
    const files = (name: 'cover' | 'keeper') =>
      `http://localhost${api.imageFile.path.replace(':id', rows().image.get(fixtureIds.image(name))?.files.original ?? '')}`;
    const [cover, keeper] = [files('cover'), files('keeper')];
    const cache = await browser.caches.open(PICTURE_CACHE);
    await cache.put(cover);
    await cache.put(keeper);

    browser.network = 'offline';
    await device.dispatch(untick(8, 9, 10));
    const stored = await browser.stored();
    expect(stored).not.toContain(SECRET);
    expect(stored).not.toContain(fixtureIds.image('keeper'));
    expect((await cache.keys()).map((request) => request.url)).toEqual([cover]);
    await see(device, (now) => expect(readOrds(now)).toEqual(allOrds(7)));
    // The library shows the progress too, although it holds no chapters.
    await see(device, (now) => expect(now.book.get(book)?.chaptersRead).toBe(8), null);

    browser.network = 'online';
    await device.dispatch(tick(8, 9, 10));
    await see(device, (now) => expect(now.recap.size).toBe(11));
    expect(await browser.stored()).toContain(SECRET);
  });
});

describe('changes of the reader', () => {
  it('from two devices without a connection meet on the server and on both devices', async () => {
    const [ipad, laptop] = [newBrowser(), newBrowser()];
    const a = ipad.start();
    const b = laptop.start();
    const onA = await see(a, (rows) => expect(rows.recap.size).toBe(11));
    const onB = await see(b, (rows) => expect(rows.recap.size).toBe(11));
    ipad.network = 'offline';
    laptop.network = 'offline';

    const cardId = fixtureCardId('Isolde Venn');
    const mysteryId = fixtureMysteryId(LAMP_MYSTERY);
    await a.dispatch(note('From the iPad'));
    await a.dispatch({ type: 'card.edit_summary', payload: { cardId, summary: 'My own words' } });
    await a.dispatch({ type: 'mystery.write_theory', payload: { mysteryId, theory: 'First theory' } });
    await b.dispatch(note('From the laptop'));
    await b.dispatch(untick(10));
    await b.dispatch({ type: 'mystery.write_theory', payload: { mysteryId, theory: 'Second theory' } });
    // Both see their own changes at once.
    await see(a, (rows) => expect(rows.card.get(cardId)?.summary).toBe('My own words'));
    await see(b, (rows) => expect(rows.mystery.get(mysteryId)?.theory).toBe('Second theory'));

    ipad.network = 'online';
    await a.sync();
    laptop.network = 'online';
    await b.sync();
    await a.sync();
    const fresh = await see(newBrowser().start(), (rows) => expect(rows.recap.size).toBe(10));
    await vi.waitFor(() => {
      expect(plain(onA.rows())).toEqual(plain(fresh.rows()));
      expect(plain(onB.rows())).toEqual(plain(fresh.rows()));
    });
    expect(notesOf(fresh.rows())).toEqual(['From the iPad', 'From the laptop']);
    expect(fresh.rows().card.get(cardId)?.summary).toBe('My own words');
    expect(fresh.rows().mystery.get(mysteryId)?.theory).toBe('Second theory');
    expect(readOrds(fresh.rows())).toEqual(allOrds(9));
  });

  it('are sent once when the answer got lost, also after a restart', async () => {
    const browser = newBrowser();
    await see(browser.start(), (rows) => expect(rows.recap.size).toBe(11));
    browser.close();
    browser.network = 'offline';
    const first = browser.start();
    await first.dispatch(note('Only once'));
    browser.close();

    browser.network = 'loses answers';
    // The session answer is lost too, so this attempt has to get past it.
    const second = browser.start();
    await second.sync();
    browser.network = 'online';
    await second.sync();
    expect(server.db.prepare('SELECT count(*) FROM notes').pluck().get()).toBe(1);
    await see(second, (rows) => expect(notesOf(rows)).toEqual(['Only once']));
    await vi.waitFor(() => expect(second.info.get()?.pending ?? 0).toBe(0));
  });

  it('wait while the login has ended, and everything stays readable', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    browser.network = 'expired';
    await device.dispatch(note('Written later'));
    expect(device.link.get().state).toBe('login');
    const { rows } = await see(device, (now) => expect(notesOf(now)).toEqual(['Written later']));
    expect(rows().recap.size).toBe(11);
    browser.network = 'online';
    await device.wake();
    expect(device.link.get().state).toBe('online');
    expect(server.db.prepare('SELECT text FROM notes').pluck().all()).toEqual(['Written later']);
  });

  it('that the server rejects disappear again', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    const mysteryId = fixtureMysteryId(LAMP_MYSTERY);
    // Only the reader's own mysteries can be reworded.
    const input: OpInput = { type: 'mystery.edit_question', payload: { mysteryId, question: 'Changed?' } };
    browser.network = 'offline';
    await device.dispatch(input);
    await see(device, (rows) => expect(rows.mystery.get(mysteryId)?.question).toBe('Changed?'));
    browser.network = 'online';
    await device.sync();
    await see(device, (rows) => expect(rows.mystery.get(mysteryId)?.question).toBe(LAMP_MYSTERY));
  });

  it('in two windows of one browser arrive once each', async () => {
    const browser = newBrowser();
    const [one, two] = [browser.start(), browser.start()];
    await see(one, (rows) => expect(rows.recap.size).toBe(11));
    await see(two, (rows) => expect(rows.recap.size).toBe(11));
    await Promise.all([one.dispatch(note('One')), two.dispatch(note('Two'))]);
    await Promise.all([one.sync(), two.sync()]);
    for (const window of [one, two]) {
      await see(window, (rows) => expect(notesOf(rows)).toEqual(['One', 'Two']));
    }
    expect(server.db.prepare('SELECT count(*) FROM notes').pluck().get()).toBe(2);
  });

  it('are never sent for another user', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    browser.network = 'offline';
    await device.dispatch(note('Mine'));
    browser.close();
    server = createTestServices();
    browser.network = 'online';
    browser.sent.length = 0;
    await browser.start().sync();
    expect(browser.reload).toHaveBeenCalled();
    expect(browser.sent).not.toContain('POST /api/ops');
  });
});

describe('the database', () => {
  it('is replaced by memory when it does not open, and the app works', async () => {
    const browser = newBrowser();
    browser.open = () => Promise.reject(new Error('No storage'));
    const device = browser.start();
    await device.dispatch(note('Still works'));
    await see(device, (rows) => {
      expect(rows.recap.size).toBe(11);
      expect(notesOf(rows)).toEqual(['Still works']);
    });
    expect(device.link.get().storage).toBe('memory');
    expect(server.db.prepare('SELECT count(*) FROM notes').pluck().get()).toBe(1);
  });

  it('is repaired when the browser closes it', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    browser.databases.at(-1)?.close();
    await device.dispatch(note('After the break'));
    await see(device, (rows) => expect(notesOf(rows)).toEqual(['After the break']));
    expect(device.link.get().storage).toBe('device');
  });

  it('loads the rows again after their shape changed, and keeps what was not sent', async () => {
    const browser = newBrowser();
    await see(browser.start(), (rows) => expect(rows.recap.size).toBe(11));
    browser.network = 'offline';
    browser.close();
    const offline = browser.start();
    await offline.dispatch(note('Not sent yet'));
    browser.close();
    const db = await browser.open(server.ownerId);
    await db.values.put({ key: 'rowsVersion', value: 0 });
    await db.rows.toCollection().modify((row) => {
      Object.assign(row, { data: { id: row.id } });
    });
    db.close();
    browser.network = 'online';
    await see(browser.start(), (rows) => {
      expect(rows.recap.size).toBe(11);
      expect(notesOf(rows)).toEqual(['Not sent yet']);
    });
  });
});

it('does not keep a question that never reached the server', async () => {
  const browser = newBrowser();
  const device = browser.start();
  const { rows } = await see(device, (now) => expect(now.recap.size).toBe(11));
  browser.network = 'offline';
  await expect(device.ask(book, 'Who is it?')).rejects.toBeInstanceOf(ApiError);
  expect(rows().question.size).toBe(0);
});

it('stops a question and asks it again', async () => {
  const browser = newBrowser();
  const device = browser.start();
  await see(device, (rows) => expect(rows.recap.size).toBe(11));
  const { id } = await device.ask(book, 'Who is it?');
  await see(device, (rows) => expect(rows.question.get(id)?.state).toBe('queued'));
  await device.cancelQuestion(id);
  await see(device, (rows) =>
    expect(rows.question.get(id)).toMatchObject({ state: 'failed', error: 'ai_cancelled' }),
  );
  await device.retryQuestion(id);
  await see(device, (rows) => expect(rows.question.get(id)).toMatchObject({ state: 'queued', error: null }));
});
