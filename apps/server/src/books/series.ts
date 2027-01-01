import {
  ApiError,
  type Id,
  isSameSeries,
  newId,
  now,
  type Rev,
  type SeriesChoice,
  type SeriesInLibrary,
} from '@epigraph/shared';
import { type Db, nextRev, transact } from '../db/index';
import { planStories } from '../pipeline/story-plan';
import type { Services } from '../services';

const ACTIVE = "state = 'active' AND deleted_at IS NULL";

/** The id of the chosen series, which is created when its name is new. */
export const chooseSeries = (db: Db, ownerId: Id, choice: SeriesChoice, rev: Rev): Id | null => {
  if (choice.kind === 'none') return null;
  const known = db
    .prepare<[Id], { id: Id; name: string }>(
      'SELECT id, name FROM series WHERE owner_id = ? AND deleted_at IS NULL',
    )
    .all(ownerId);
  if (choice.kind === 'existing') {
    if (!known.some(({ id }) => id === choice.seriesId)) throw new ApiError('not_found');
    return choice.seriesId;
  }
  const same =
    known.find(({ name }) => name.toLowerCase() === choice.name.toLowerCase()) ??
    known.find(({ name }) => isSameSeries(name, choice.name));
  if (same) return same.id;
  const id = newId();
  db.prepare('INSERT INTO series (id, owner_id, name, rev, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    ownerId,
    choice.name,
    rev,
    now(),
  );
  return id;
};

/**
 * Writes the series and the place of a book. Two books cannot share a place: which one comes first decides what a
 * recap may know.
 */
export const placeBook = (
  db: Db,
  ownerId: Id,
  bookId: Id,
  seriesId: Id | null,
  place: number | null,
  rev: Rev,
): void => {
  const taken = db
    .prepare<[Id | null, number | null, Id], string>(
      `SELECT title FROM books WHERE series_id = ? AND series_place = ? AND id <> ? AND ${ACTIVE}`,
    )
    .pluck()
    .get(seriesId, place, bookId);
  if (taken !== undefined) throw new ApiError('place_taken', `“${taken}” is already number ${place}.`);
  db.prepare(
    'UPDATE books SET series_id = ?, series_place = ?, series_number = ?, rev = ? WHERE id = ? AND owner_id = ?',
  ).run(seriesId, place, place === null ? null : Math.max(1, Math.floor(place)), rev, bookId, ownerId);
};

/** Cards, relationships and mysteries belong to the series, or to the book when it has none. */
const HOMED = ['cards', 'relationships', 'mysteries'] as const;
const IN_HOME = 'owner_id = :ownerId AND series_id IS :seriesId AND book_id IS :bookId';

const homeOf = (ownerId: Id, seriesId: Id | null, bookId: Id) => ({
  ownerId,
  seriesId,
  bookId: seriesId ? null : bookId,
});

/**
 * Puts a book into another series, or at another place in its own one. Its cards, relationships and mysteries go with
 * it. That cannot work while other books stand on the same cards. Recaps stay as they are: what they say is still
 * right, only what a book at an earlier place told is not in them.
 */
export const changeSeries = (services: Services, ownerId: Id, bookId: Id, choice: SeriesChoice): void => {
  const { db, jobs, events } = services;
  const { rev, books } = transact(db, () => {
    const book = db
      .prepare<[Id, Id], { seriesId: Id | null; place: number | null }>(
        `SELECT series_id AS seriesId, series_place AS place FROM books WHERE id = ? AND owner_id = ? AND ${ACTIVE}`,
      )
      .get(bookId, ownerId);
    if (!book) throw new ApiError('not_found');
    const next = nextRev(db, ownerId);
    const seriesId = chooseSeries(db, ownerId, choice, next);
    const place = choice.kind === 'none' ? null : choice.number;
    const othersIn = db
      .prepare<[Id | null, Id], Id>(`SELECT id FROM books WHERE series_id = ? AND id <> ? AND ${ACTIVE}`)
      .pluck();
    const left = othersIn.all(book.seriesId, bookId);
    placeBook(db, ownerId, bookId, seriesId, place, next);

    const home = homeOf(ownerId, seriesId, bookId);
    if (seriesId !== book.seriesId) {
      const hasRecaps = db.prepare('SELECT 1 FROM recaps WHERE book_id = ?').get(bookId) !== undefined;
      if (left.length > 0 && hasRecaps) throw new ApiError('series_shared');
      if (left.length === 0) {
        const old = homeOf(ownerId, book.seriesId, bookId);
        for (const table of HOMED) {
          db.prepare(`UPDATE ${table} SET series_id = :toSeries, book_id = :toBook WHERE ${IN_HOME}`).run({
            ...old,
            toSeries: home.seriesId,
            toBook: home.bookId,
          });
        }
        db.prepare('UPDATE series SET deleted_at = ?, rev = ? WHERE id = ?').run(now(), next, book.seriesId);
      }
    }

    // A device asks only for rows that changed. The order of facts and names in a row follows the books, and in
    // another series each book shows the rows of all others too.
    for (const table of HOMED) {
      db.prepare(`UPDATE ${table} SET rev = :rev WHERE ${IN_HOME}`).run({ ...home, rev: next });
    }
    const together = [bookId, ...othersIn.all(seriesId, bookId)];
    for (const table of ['chapters', 'images', 'questions']) {
      db.prepare(
        `UPDATE ${table} SET rev = ? WHERE owner_id = ? AND book_id IN (SELECT value FROM json_each(?))`,
      ).run(next, ownerId, JSON.stringify(together));
    }
    planStories(services, ownerId);
    return { rev: next, books: [...new Set([...together, ...left])] };
  });
  // Work that runs now started with the old order, so it knows too much or too little.
  jobs.restart(ownerId, books);
  events.publish(ownerId, { type: 'sync', rev });
  events.publish(ownerId, { type: 'status' });
};

export const listSeries = ({ db }: Services, ownerId: Id): SeriesInLibrary[] => {
  const books = db
    .prepare<[Id], { seriesId: Id; id: Id; title: string; number: number }>(
      `SELECT series_id AS seriesId, id, title, series_place AS number FROM books
       WHERE owner_id = ? AND series_id IS NOT NULL AND ${ACTIVE} ORDER BY series_place`,
    )
    .all(ownerId);
  return db
    .prepare<[Id], { id: Id; name: string }>(
      'SELECT id, name FROM series WHERE owner_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE',
    )
    .all(ownerId)
    .map((series) => {
      const own = books
        .filter(({ seriesId }) => seriesId === series.id)
        .map(({ id, title, number }) => ({ id, title, number }));
      // After a novella at 2.5 comes book 3.
      return { ...series, nextNumber: Math.floor(own.at(-1)?.number ?? 0) + 1, books: own };
    });
};
