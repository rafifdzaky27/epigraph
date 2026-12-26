import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeriesLibrary } from '../testing/series';
import { findSeries, seriesInPages } from './find-series';

const open: { close(): void }[] = [];
afterEach(() => {
  for (const server of open.splice(0)) server.close();
  vi.restoreAllMocks();
});

type Row = { title: string; author: string; series: string; place?: string };

/** Both services in one: the catalogue, and the search on the web. A number is the status of an error. */
const setUp = async (catalogue: Row[] | number, pages: string[] | number = []) => {
  const asked: { path: string; url: URL; agent: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '', 'http://localhost');
    asked.push({ path: url.pathname, url, agent: request.headers['user-agent'] });
    const answer = url.pathname === '/sparql' ? catalogue : pages;
    if (typeof answer === 'number') {
      response.writeHead(answer).end('no');
      return;
    }
    const cell = (value: string | undefined) => (value === undefined ? undefined : { value });
    const body =
      url.pathname === '/sparql'
        ? {
            results: {
              bindings: (catalogue as Row[]).map((row) => ({
                title: cell(row.title),
                author: cell(row.author),
                series: cell(row.series),
                place: cell(row.place),
              })),
            },
          }
        : { results: (pages as string[]).map((title) => ({ title, content: null })) };
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const library = createSeriesLibrary();
  const { services, ownerId, addBook } = library;
  services.config.wikidataUrl = `${base}/sparql`;
  services.config.pictures.searxngUrl = base;
  const book = addBook(null, null, 'Harbour Light: A Novel');
  return { asked, find: () => findSeries(services, ownerId, book.id), ...library };
};

const RIGHT = { title: 'Harbour Light', author: 'Mara Lind', series: 'Harrow Quay' };

describe('looking up a series', () => {
  it('asks the catalogue, and nobody else when it knows the number', async () => {
    const { find, asked } = await setUp([{ ...RIGHT, place: '2.5' }]);
    expect(await find()).toEqual({ name: 'Harrow Quay', number: 2.5 });
    expect(asked.map(({ path }) => path)).toEqual(['/sparql']);
    expect(asked[0]?.agent).toBe('book-series-lookup/1.0');
  });

  it('does not take a book of the same name by somebody else, or another book', async () => {
    const { find } = await setUp([
      { ...RIGHT, author: 'Jon Berg', place: '7' },
      { ...RIGHT, title: 'Harbour Lights Out', place: '3' },
    ]);
    expect(await find()).toBeNull();
  });

  it('does not take the collection of a publisher for the series', async () => {
    const collections = [
      { ...RIGHT, series: 'Blue Paperbacks', place: '580' },
      { ...RIGHT, series: 'Tales of Tomorrow', place: '67' },
    ];
    const both = await setUp([...collections, { ...RIGHT, place: '1' }]);
    expect(await both.find()).toEqual({ name: 'Harrow Quay', number: 1 });
    const alone = await setUp(collections);
    expect(await alone.find()).toBeNull();
  });

  it('asks the web for a number that the catalogue does not have', async () => {
    const { find, asked } = await setUp([RIGHT], ['Harbour Light (Harrow Quay, #3.5) by Mara Lind']);
    expect(await find()).toEqual({ name: 'Harrow Quay', number: 3.5 });
    expect(asked[1]?.url.searchParams.get('q')).toBe('"Harbour Light" Mara Lind goodreads series');
  });

  it('keeps the series without a number when the web knows nothing', async () => {
    const { find } = await setUp([RIGHT], ['Lighthouses of the north']);
    expect(await find()).toEqual({ name: 'Harrow Quay', number: null });
  });

  it('is no error when both are down', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { find } = await setUp(500, 429);
    expect(await find()).toBeNull();
  });

  it('answers only to the owner of the book', async () => {
    const { services, ownerId } = await setUp([]);
    await expect(findSeries(services, ownerId, 'nothing')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('a series in the titles of web pages', () => {
  it('is the one that most of them name', () => {
    const texts = [
      'Harbour Light (Harrow Quay, #2) by Mara Lind | Goodreads',
      'Harbour Light: A Novel (The Harrow Quay Book 2) - Shop',
      'Harbour Light (Classics, #14)',
    ];
    expect(seriesInPages(texts, 'Harbour Light')).toEqual({ name: 'Harrow Quay', number: 2 });
  });

  it('is never that of another book on the same page', () => {
    expect(
      seriesInPages(['Night Tide (Harrow Quay, #4)', 'Harbour Light Returns (Other, #9)'], 'Harbour Light'),
    ).toBeNull();
  });

  it('takes no year, page count or box of several books for a number', () => {
    const texts = [
      'Harbour Light (Paperback, 2019)',
      'Harbour Light (Harrow Quay, #1-3)',
      'Harbour Light (#2)',
    ];
    expect(seriesInPages(texts, 'Harbour Light')).toBeNull();
  });
});
