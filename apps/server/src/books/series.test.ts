import { type SeriesChoice, SeriesInLibrary } from '@epigraph/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { setDeps } from '../db/visible';
import { insertRow } from '../db/visible-fixture';
import { createSeriesLibrary } from '../testing/series';

const setUp = () => {
  const library = createSeriesLibrary();
  const { app } = library;
  const change = async (bookId: string, series: SeriesChoice) => {
    const response = await app.request(`/api/books/${bookId}/series`, {
      method: 'POST',
      body: JSON.stringify({ series }),
    });
    const body = (await response.json()) as { error?: { code: string; message: string } };
    return body.error ?? null;
  };
  const list = async () =>
    z.object({ series: z.array(SeriesInLibrary) }).parse(await (await app.request('/api/series')).json())
      .series;
  const at = (seriesId: string, number: number): SeriesChoice => ({ kind: 'existing', seriesId, number });
  return { ...library, change, list, at };
};

describe('the place of a book in its series', () => {
  it('can be a fraction or zero, and the list is in that order', async () => {
    const { addSeries, addBook, list, change, at } = setUp();
    const seriesId = addSeries();
    const [three, one] = [addBook(seriesId, 3, 'Third'), addBook(seriesId, 1, 'First')];
    const [novella, prequel] = [addBook(null, null, 'Novella'), addBook(null, null, 'Prequel')];
    expect(await change(novella.id, at(seriesId, 2.5))).toBeNull();
    expect(await change(prequel.id, at(seriesId, 0))).toBeNull();
    const [series] = await list();
    expect(series?.books).toEqual([
      { id: prequel.id, title: 'Prequel', number: 0 },
      { id: one.id, title: 'First', number: 1 },
      { id: novella.id, title: 'Novella', number: 2.5 },
      { id: three.id, title: 'Third', number: 3 },
    ]);
    expect(series?.nextNumber).toBe(4);
  });

  it('suggests 3 after a novella at 2.5', async () => {
    const { addSeries, addBook, list } = setUp();
    const seriesId = addSeries();
    addBook(seriesId, 2.5);
    expect((await list())[0]?.nextNumber).toBe(3);
  });

  it.each([-1, 2.555, 10_000])('is not %d', async (number) => {
    const { addSeries, addBook, change, at } = setUp();
    const seriesId = addSeries();
    expect((await change(addBook(seriesId, 1).id, at(seriesId, number)))?.code).toBe('bad_request');
  });

  it('belongs to one book only, and two books change places over a free number', async () => {
    const { addSeries, addBook, change, at, db } = setUp();
    const seriesId = addSeries();
    const [one, two] = [addBook(seriesId, 1, 'First'), addBook(seriesId, 2, 'Second')];
    expect(await change(one.id, at(seriesId, 2))).toEqual(
      expect.objectContaining({ code: 'place_taken', message: '“Second” is already number 2.' }),
    );
    expect(await change(one.id, at(seriesId, 99))).toBeNull();
    expect(await change(two.id, at(seriesId, 1))).toBeNull();
    expect(await change(one.id, at(seriesId, 2))).toBeNull();
    expect(db.prepare('SELECT title FROM books ORDER BY series_place').pluck().all()).toEqual([
      'Second',
      'First',
    ]);
  });

  it('is free again after its book was removed', async () => {
    const { addSeries, addBook, change, at, app } = setUp();
    const seriesId = addSeries();
    const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
    expect((await app.request(`/api/books/${one.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(await change(two.id, at(seriesId, 1))).toBeNull();
  });
});

describe('a book that moves', () => {
  it('takes its cards, ties and mysteries into the series, and a device gets all of it', async () => {
    const { addSeries, addBook, addCard, addFact, chapter, tick, change, at, rows, db, ownerId, services } =
      setUp();
    const seriesId = addSeries();
    const one = addBook(seriesId, 1);
    const alone = addBook(null, null);
    tick(one, 1);
    tick(alone, 1);
    const corvin = addCard({ seriesId }, 'Corvin', chapter(one, 1));
    addFact(corvin, chapter(one, 1), 'He is a rower');
    const [again, odile] = ['Corvin', 'Odile'].map((name) => {
      const id = addCard({ seriesId: null, bookId: alone.id }, name, chapter(alone, 1));
      addFact(id, chapter(alone, 1), `${name} is here`);
      return id;
    }) as [string, string];
    const tie = '019c0000-0001-7000-8000-000000000001';
    insertRow(db, 'relationships', {
      id: tie,
      owner_id: ownerId,
      book_id: alone.id,
      from_card_id: again,
      to_card_id: odile,
      type: 'ally',
      label: 'friend of',
      chapter_id: chapter(alone, 1),
      rev: 1,
      created_at: '2026-01-01T00:00:00.000Z',
    });
    setDeps(db, 'relationship', tie, [chapter(alone, 1)]);
    const before = db.prepare('SELECT max(rev) FROM cards').pluck().get() as number;

    expect(await change(alone.id, at(seriesId, 2))).toBeNull();
    // Two cards with one name both stay, because nobody can say that they are the same person.
    for (const book of [one, alone]) {
      const got = rows(book, before);
      const cards = got.flatMap((row) => (row.type === 'card' ? [row.id] : []));
      expect(cards.sort()).toEqual([corvin, again, odile].sort());
      expect(got.some((row) => row.type === 'relationship' && row.id === tie)).toBe(true);
      // A fact of the other book names its chapter, so the device needs that one too.
      const shown = got.flatMap((row) => (row.type === 'chapter' ? [row.id] : []));
      expect(shown).toEqual(expect.arrayContaining([chapter(one, 1), chapter(alone, 1)]));
    }
    expect(services.jobs.restarted).toEqual(expect.arrayContaining([one.id, alone.id]));
  });

  it('leaves alone and takes everything with it when it was the only one', async () => {
    const { addSeries, addBook, addCard, addFact, chapter, tick, change, row, list } = setUp();
    const one = addBook(addSeries(), 1);
    tick(one, 1);
    const series = (await list())[0]?.id ?? '';
    const corvin = addCard({ seriesId: series }, 'Corvin', chapter(one, 1));
    addFact(corvin, chapter(one, 1), 'He is a rower');
    expect(await change(one.id, { kind: 'none' })).toBeNull();
    expect(row('card', corvin)).toMatchObject({ seriesId: null, bookId: one.id, name: 'Corvin' });
    expect(await list()).toEqual([]);
  });

  it('cannot leave cards that other books stand on, but may leave before its first recap', async () => {
    const { addSeries, addBook, addRecap, tick, change, list } = setUp();
    const seriesId = addSeries();
    const [one, two] = [addBook(seriesId, 1), addBook(seriesId, 2)];
    tick(one, 1);
    addRecap(one, 1, 'Corvin rows.');
    expect((await change(one.id, { kind: 'none' }))?.code).toBe('series_shared');
    expect((await list())[0]?.books).toHaveLength(2);
    expect(await change(two.id, { kind: 'none' })).toBeNull();
    expect((await list())[0]?.books.map(({ id }) => id)).toEqual([one.id]);
  });

  it('finds a series again that is written in another way', async () => {
    const { addSeries, addBook, change, list } = setUp();
    addBook(addSeries('The Harrow Quay Saga'), 1);
    const two = addBook(null, null);
    expect(await change(two.id, { kind: 'new', name: 'harrow quay', number: 2 })).toBeNull();
    expect(await list()).toHaveLength(1);
  });

  it('is not found for somebody else, and changes nothing after a mistake', async () => {
    const { addSeries, addBook, change, at, list } = setUp();
    const seriesId = addSeries();
    const one = addBook(seriesId, 1);
    expect((await change('019c0000-0001-7000-8000-00000000ffff', { kind: 'none' }))?.code).toBe('not_found');
    expect((await change(one.id, at('019c0000-0001-7000-8000-00000000ffff', 2)))?.code).toBe('not_found');
    expect((await list())[0]?.books[0]?.number).toBe(1);
  });
});
