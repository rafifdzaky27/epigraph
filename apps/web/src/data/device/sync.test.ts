import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ApiError, api, newId, type OpInput } from '@epigraph/shared';
import {
  allOrds,
  fixtureCardId,
  fixtureIds,
  fixtureMysteryId,
  LAMP_MYSTERY,
} from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../../server/src/app';
import { openDb } from '../../../../server/src/db/index';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import { PICTURE_CACHE } from '../../pwa/picture-cache';
import { selectChapters } from '../select';
import type { DeviceRows } from '../types';
import { createBrowser, type Server, see } from './testing';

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

  it('stays online for an address that cannot be a book', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.chapter.size).toBe(0), 'nope');
    await device.sync();
    expect(device.link.get().state).toBe('online');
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

it('reads the rows again only when something changed', async () => {
  const browser = newBrowser();
  const device = browser.start();
  let updates = 0;
  await see(device, (rows) => expect(rows.recap.size).toBe(11));
  await device.sync();
  device.view(book).subscribe(() => {
    updates += 1;
  });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
  await settled();
  updates = 0;
  await device.sync();
  await settled();
  expect(updates).toBe(0);
  await device.dispatch(note('New'));
  await settled();
  // Stored, answered by the server, and replaced by the row of the server.
  expect(updates).toBe(3);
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
    await a.dispatch({
      type: 'card.edit_summary',
      payload: { cardId, summary: 'My own words', chapterIds: [] },
    });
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

  it('are not sent after somebody else has signed in in another window', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    await device.sync();
    server = createTestServices();
    // The page of the second user stores its session and starts again.
    await browser.start().sync();
    browser.reload.mockClear();
    browser.sent.length = 0;
    await device.dispatch({ type: 'settings.update', payload: { showUnreadTitles: true } });
    expect(browser.sent).not.toContain('POST /api/ops');
    expect(browser.sent).not.toContain('GET /api/sync');
    expect(browser.reload).toHaveBeenCalled();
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

describe('a server that fails', () => {
  const failAt =
    (...texts: string[]) =>
    (url: string, init: RequestInit) =>
      url.startsWith('/api/ops') && texts.some((text) => String(init.body).includes(text))
        ? Response.json({ error: { code: 'internal', message: 'Fault' } }, { status: 500 })
        : undefined;
  const textsOnServer = () => server.db.prepare('SELECT text FROM notes ORDER BY text').pluck().all();
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('at one operation does not hold up the others, and that one waits', async () => {
    const [here, there] = [newBrowser(), newBrowser()];
    const device = here.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    await there.start().dispatch(note('From the laptop'));

    here.network = 'offline';
    const noteId = newId();
    for (const text of ['One', 'Two']) await device.dispatch(note(text));
    await device.dispatch(note('Bad', noteId));
    await device.dispatch({ type: 'note.edit', payload: { noteId, text: 'Edited' } });
    for (const text of ['Three', 'Four']) await device.dispatch(note(text));
    here.intercept = failAt('Bad');
    here.network = 'online';
    await device.sync();
    expect(textsOnServer()).toEqual(['Four', 'From the laptop', 'One', 'Three', 'Two']);
    expect(device.link.get().state).toBe('online');
    expect(device.isBehind()).toBe(true);
    const expected = ['Edited', 'Four', 'From the laptop', 'One', 'Three', 'Two'];
    await see(device, (rows) => expect(notesOf(rows)).toEqual(expected));

    here.intercept = () => undefined;
    await device.sync();
    expect(textsOnServer()).toEqual(expected);
    expect(device.isBehind()).toBe(false);
  });

  it('at everything is not asked without end', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    browser.network = 'offline';
    for (let count = 0; count < 20; count += 1) await device.dispatch(note(`Note ${count}`));
    browser.network = 'online';
    browser.intercept = failAt('Note');
    browser.sent.length = 0;
    await device.sync();
    expect(browser.sent.filter((line) => line === 'POST /api/ops').length).toBeLessThan(15);
    browser.intercept = () => undefined;
    await device.sync();
    expect(textsOnServer()).toHaveLength(20);
  });

  it('once is asked again, also while the event stream is open', async () => {
    const browser = newBrowser();
    const device = browser.start();
    await see(device, (rows) => expect(rows.recap.size).toBe(11));
    browser.network = 'offline';
    await device.dispatch(note('In the train'));
    // `connect` repeats the sync while this is true.
    expect(device.isBehind()).toBe(true);
    browser.network = 'online';
    await device.sync();
    expect(device.isBehind()).toBe(false);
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
