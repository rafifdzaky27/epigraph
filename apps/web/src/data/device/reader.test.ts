import { type BookText, bookPictureUrls, newId, type OpInput, TEXT_VERSION } from '@epigraph/shared';
import { allOrds, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storeTinyNovel } from '../../../../server/src/db/visible-fixture';
import { createTestServices } from '../../../../server/src/testing/index';
import { BOOK_PICTURE_CACHE, PICTURE_CACHE } from '../../pwa/picture-cache';
import { selectBookmarks } from '../select';
import { createBrowser, type Server, see } from './testing';

const { book } = fixtureIds;
const textOf = (version: number): BookText => ({
  bookId: book,
  version,
  chapters: [
    {
      chapterId: fixtureIds.chapter(1),
      title: null,
      subtitles: [],
      part: null,
      pieces: [
        { type: 'text', text: `Words of version ${version}` },
        { type: 'picture', file: 0, alt: null, width: 10, height: 10 },
        { type: 'picture', file: 1, alt: null, width: 10, height: 10 },
        { type: 'picture', file: 0, alt: null, width: 10, height: 10 },
      ],
    },
  ],
});
const place = (offset: number): OpInput => ({
  type: 'place.save',
  payload: {
    bookId: book,
    chapterId: fixtureIds.chapter(2),
    offset,
    share: 0.1,
    deviceId: newId(),
    deviceName: 'iPad',
  },
});

let server: Server;
let browser: ReturnType<typeof createBrowser>;
let version: number;
beforeEach(() => {
  server = createTestServices();
  storeTinyNovel(server.db, server.ownerId, allOrds(4));
  browser = createBrowser(() => server);
  version = TEXT_VERSION;
  browser.intercept = (url) => (url.endsWith('/text') ? Response.json(textOf(version)) : undefined);
});
afterEach(() => {
  browser.close();
  vi.restoreAllMocks();
});
const loads = () => browser.sent.filter((line) => line.endsWith('/text')).length;

describe('the text of a book', () => {
  it('is loaded once and then read from the device, also without a connection', async () => {
    const device = browser.start();
    const [first, second] = await Promise.all([device.bookText(book), device.bookText(book)]);
    expect([first, second]).toEqual([textOf(TEXT_VERSION), textOf(TEXT_VERSION)]);
    expect(loads()).toBe(1);
    browser.close();
    browser.network = 'offline';
    expect(await browser.start().bookText(book)).toEqual(first);
  });

  it('says that there is no connection when it was never loaded', async () => {
    browser.start();
    await vi.waitFor(() => expect(browser.memory.size).toBeGreaterThan(0));
    browser.close();
    browser.network = 'offline';
    await expect(browser.start().bookText(book)).rejects.toMatchObject({ code: 'offline' });
  });

  it('of an older version is replaced, and stays while there is no connection', async () => {
    version = TEXT_VERSION - 1;
    await browser.start().bookText(book);
    browser.close();
    version = TEXT_VERSION;
    browser.network = 'offline';
    const device = browser.start();
    expect((await device.bookText(book)).version).toBe(TEXT_VERSION - 1);
    browser.network = 'online';
    expect((await device.bookText(book)).version).toBe(TEXT_VERSION);
  });

  it('comes with its pictures when the book is open, and both go with the book', async () => {
    const wanted = bookPictureUrls(textOf(TEXT_VERSION));
    expect(wanted).toHaveLength(2);
    browser.loadPicture = async (address) => {
      const cache = await browser.caches.open(
        address.startsWith('/img/books/') ? BOOK_PICTURE_CACHE : PICTURE_CACHE,
      );
      await cache.put(`http://localhost${address}`);
      return true;
    };
    const device = browser.start();
    await see(device, () => undefined);
    const stored = async () =>
      (await (await browser.caches.open(BOOK_PICTURE_CACHE)).keys()).map(({ url }) => new URL(url).pathname);
    await vi.waitFor(async () => expect(await stored()).toEqual(wanted));
    // Ticks sweep the other pictures and leave these.
    await device.dispatch({
      type: 'read.untick',
      payload: { bookId: book, chapterIds: [fixtureIds.chapter(4)] },
    });
    expect(await stored()).toEqual(wanted);
    expect(loads()).toBe(1);

    await server.app.request(`/api/books/${book}`, { method: 'DELETE' });
    await device.sync();
    await vi.waitFor(async () => expect(await stored()).toEqual([]));
    expect(await browser.stored()).not.toContain('Words of version');
  });
});

describe('the place and the bookmarks', () => {
  it('without a connection show at once, and only the last place is sent', async () => {
    const device = browser.start();
    await see(device, (rows) => expect(rows.chapter.size).toBeGreaterThan(0));
    browser.network = 'offline';
    const bookmarkId = newId();
    for (const offset of [10, 20, 30]) await device.dispatch(place(offset));
    await device.dispatch({
      type: 'bookmark.add',
      payload: { bookmarkId, bookId: book, chapterId: fixtureIds.chapter(9), offset: 5, text: 'A line' },
    });
    await see(device, (rows) => {
      expect(rows.place.get(book)?.offset).toBe(30);
      expect(selectBookmarks(rows, book).map(({ id }) => id)).toEqual([bookmarkId]);
    });
    browser.network = 'online';
    await device.sync();
    expect(server.db.prepare('SELECT offset FROM reading_places').pluck().all()).toEqual([30]);
    expect(server.db.prepare('SELECT count(*) FROM ops').pluck().get()).toBe(2);

    const other = createBrowser(() => server);
    await see(other.start(), (rows) => {
      expect(rows.place.get(book)?.offset).toBe(30);
      expect(rows.bookmark.size).toBe(1);
    });
    other.close();
  });
});
