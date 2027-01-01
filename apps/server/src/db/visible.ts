import {
  ApiError,
  type ChapterKind,
  type EntityMap,
  type Id,
  LIBRARY_TYPES,
  type Rev,
  SYNC_TYPES,
  type SyncRow,
  type SyncRowOf,
  type SyncType,
} from '@epigraph/shared';
import type { Db } from './index';
import { type Scope, selectChanged, selectIds, selectOne } from './visible-rows';
import { activeBookSql, type DepEntity, POSITION, visibleImageSql } from './visible-sql';

/**
 * The only module that selects derived content for a response or a prompt.
 *
 * A derived row is visible when it has at least one row in `deps` and every chapter there is in `reads`.
 * Rows written by the reader (origin 'user', notes, theories) and images with `always_visible` need no deps.
 * Every function takes the owner and filters by it. The conditions are in `visible-sql.ts` and the rows of a
 * device are built in `visible-rows.ts`.
 */

export { type DepEntity, visibleSql } from './visible-sql';

/** Replaces the dependencies of one row. */
export const setDeps = (db: Db, entity: DepEntity, entityId: Id, chapterIds: Iterable<Id>): void => {
  db.prepare('DELETE FROM deps WHERE entity = ? AND entity_id = ?').run(entity, entityId);
  const insert = db.prepare('INSERT OR IGNORE INTO deps (entity, entity_id, chapter_id) VALUES (?, ?, ?)');
  for (const chapterId of chapterIds) insert.run(entity, entityId, chapterId);
};

const findScope = (db: Db, ownerId: Id, bookId: Id): Scope => {
  const book = db
    .prepare<[{ ownerId: Id; bookId: Id }], { series_id: Id | null }>(
      `SELECT b.series_id FROM books b WHERE b.id = :bookId AND ${activeBookSql('b')}`,
    )
    .get({ ownerId, bookId });
  if (!book) throw new ApiError('not_found');
  return { bookId, seriesId: book.series_id };
};

const typesOf = (scope: Scope | null): readonly SyncType[] => (scope ? SYNC_TYPES : LIBRARY_TYPES);

/**
 * Rows changed after `since`, as a device may see them. Without a book only the library types. Throws
 * not_found for a book that is not in the library.
 */
export const changedRows = (
  db: Db,
  ownerId: Id,
  { bookId, since }: { bookId: Id | null; since: Rev },
): SyncRow[] => {
  const scope = bookId === null ? null : findScope(db, ownerId, bookId);
  return typesOf(scope).flatMap((type) => selectChanged(db, ownerId, type, scope, since));
};

/** Every id the owner may see, by type. Lists each type of the scope, also when it is empty. */
export const visibleIds = (db: Db, ownerId: Id, bookId: Id | null): Partial<Record<SyncType, Id[]>> => {
  const scope = bookId === null ? null : findScope(db, ownerId, bookId);
  return Object.fromEntries(typesOf(scope).map((type) => [type, selectIds(db, ownerId, type, scope)]));
};

/** One row as a device sees it, or null when it does not exist or is not visible. */
export const visibleRow = <T extends SyncType>(db: Db, ownerId: Id, type: T, id: Id): SyncRowOf<T> | null =>
  selectOne(db, ownerId, type, id);

/** Finds ids for one list of ids, and gives rows a new rev. Table names and SQL come from the code below. */
const createToucher = (db: Db, ownerId: Id, rev: Rev) => ({
  find: (sql: string, ids: Iterable<Id>): Id[] =>
    db
      .prepare<[{ ids: string }], Id>(sql.replaceAll('$IDS', '(SELECT value FROM json_each(:ids))'))
      .pluck()
      .all({ ids: JSON.stringify([...ids]) }),
  touch: (table: string, ids: Iterable<Id>): void => {
    db.prepare(
      `UPDATE ${table} SET rev = ? WHERE owner_id = ? AND id IN (SELECT value FROM json_each(?)) AND rev < ?`,
    ).run(rev, ownerId, JSON.stringify([...ids]), rev);
  },
});

/**
 * Gives `rev` to the cards and to the relationships and mysteries that show them. Call it when a card can
 * appear or disappear without a tick, for example with a name from the reader.
 */
export const touchCards = (db: Db, ownerId: Id, cardIds: Id[], rev: Rev): void => {
  const { find, touch } = createToucher(db, ownerId, rev);
  touch('cards', cardIds);
  touch(
    'relationships',
    find('SELECT id FROM relationships WHERE from_card_id IN $IDS OR to_card_id IN $IDS', cardIds),
  );
  touch('mysteries', find('SELECT DISTINCT mystery_id FROM mystery_cards WHERE card_id IN $IDS', cardIds));
};

/**
 * Gives `rev` to every row whose look depends on these chapters: the chapters and their book, rows with a
 * dependency on them, and the cards and mysteries that contain such rows. Call it after ticks change.
 */
export const touchChapterDependents = (db: Db, ownerId: Id, chapterIds: Id[], rev: Rev): void => {
  const { find, touch } = createToucher(db, ownerId, rev);
  const dependents = (entity: DepEntity) =>
    find(`SELECT DISTINCT entity_id FROM deps WHERE entity = '${entity}' AND chapter_id IN $IDS`, chapterIds);

  // The title of a part appears with the first of its chapters, in all of them.
  const chapters = find(
    `SELECT id FROM chapters WHERE id IN $IDS UNION
     SELECT other.id FROM chapters ch JOIN chapters other
       ON other.book_id = ch.book_id AND other.part_ord = ch.part_ord WHERE ch.id IN $IDS`,
    chapterIds,
  );
  const images = dependents('image');
  const books = [
    ...find('SELECT DISTINCT book_id FROM chapters WHERE id IN $IDS', chapterIds),
    ...find('SELECT id FROM books WHERE user_hero_image_id IN $IDS OR cover_image_id IN $IDS', images),
    ...find('SELECT DISTINCT book_id FROM book_stories WHERE id IN $IDS', dependents('book_story')),
  ];
  const cards = [
    ...find('SELECT DISTINCT card_id FROM card_facts WHERE id IN $IDS', dependents('card_fact')),
    ...find('SELECT DISTINCT card_id FROM card_names WHERE id IN $IDS', dependents('card_name')),
    ...find('SELECT DISTINCT card_id FROM card_summaries WHERE id IN $IDS', dependents('card_summary')),
    ...find('SELECT DISTINCT card_id FROM card_images WHERE image_id IN $IDS', images),
    ...find('SELECT id FROM cards WHERE user_hero_image_id IN $IDS OR hero_image_id IN $IDS', images),
  ];
  const mysteries = [
    ...dependents('mystery'),
    ...find('SELECT DISTINCT mystery_id FROM clues WHERE id IN $IDS', dependents('clue')),
    ...find("SELECT DISTINCT mystery_id FROM clues WHERE origin = 'user' AND chapter_id IN $IDS", chapterIds),
    ...find('SELECT DISTINCT mystery_id FROM mystery_answers WHERE id IN $IDS', dependents('mystery_answer')),
    ...find('SELECT DISTINCT mystery_id FROM mystery_cards WHERE chapter_id IN $IDS', chapterIds),
  ];
  const questions = [
    ...dependents('question'),
    ...find('SELECT id FROM questions WHERE mystery_id IN $IDS', mysteries),
  ];

  touch('chapters', chapters);
  touch('books', books);
  touch('images', images);
  touch('recaps', dependents('recap'));
  touchCards(db, ownerId, cards, rev);
  touch('relationships', dependents('relationship'));
  touch('mysteries', mysteries);
  touch('questions', questions);
};

export interface VisibleChapter {
  id: Id;
  bookId: Id;
  ord: number;
  kind: ChapterKind;
  number: number | null;
  title: string | null;
  /** Position of the book in the series. Null for the requested book itself and for a book without a series. */
  seriesNumber: number | null;
  text: string;
}

/**
 * Text of ticked chapters only, in reading order. An unticked id in `chapterIds` throws chapter_not_read.
 * Chapters of `requestedBookId`, the book a prompt is about, get no `seriesNumber`.
 */
export const readChapterTexts = (
  db: Db,
  ownerId: Id,
  chapterIds: Id[],
  requestedBookId?: Id,
): VisibleChapter[] => {
  const wanted = new Set(chapterIds);
  const chapters = db
    .prepare<[{ ownerId: Id; ids: string }], VisibleChapter>(
      `SELECT ch.id, ch.book_id AS bookId, ch.ord, ch.kind, ch.number, ch.title,
         b.series_place AS seriesNumber, ch.text
       FROM chapters ch JOIN books b ON b.id = ch.book_id
       JOIN reads r ON r.chapter_id = ch.id AND r.owner_id = :ownerId
       WHERE ch.owner_id = :ownerId AND ch.id IN (SELECT value FROM json_each(:ids)) ORDER BY ${POSITION}`,
    )
    .all({ ownerId, ids: JSON.stringify([...wanted]) });
  if (chapters.length < wanted.size) throw new ApiError('chapter_not_read');
  return chapters.map((chapter) =>
    chapter.bookId === requestedBookId ? { ...chapter, seriesNumber: null } : chapter,
  );
};

export interface Passage {
  chapterId: Id;
  text: string;
  /** Higher is better. */
  score: number;
}

const MAX_SEARCH_WORDS = 40;

/** Full text search in the ticked chapters of a book and of the other books of its series. */
export const searchPassages = (db: Db, ownerId: Id, bookId: Id, query: string, limit: number): Passage[] => {
  // Quoted words are never read as search operators.
  const words = new Set(query.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  if (words.size === 0) return [];
  const match = [...words]
    .slice(0, MAX_SEARCH_WORDS)
    .map((word) => `"${word}"`)
    .join(' OR ');
  return db
    .prepare<[{ ownerId: Id; bookId: Id; match: string; limit: number }], Passage>(
      `SELECT p.chapter_id AS chapterId, p.text, -bm25(passages_fts) AS score
       FROM passages_fts JOIN passages p ON p.id = passages_fts.rowid
       JOIN chapters ch ON ch.id = p.chapter_id
       JOIN reads r ON r.chapter_id = p.chapter_id AND r.owner_id = :ownerId
       JOIN books b ON b.id = p.book_id
       JOIN books wanted ON wanted.id = :bookId
       WHERE passages_fts MATCH :match AND p.owner_id = :ownerId AND ch.included = 1
         AND ${activeBookSql('b')} AND ${activeBookSql('wanted')}
         AND (b.id = wanted.id OR b.series_id = wanted.series_id)
       ORDER BY score DESC, p.id LIMIT :limit`,
    )
    .all({ ownerId, bookId, match, limit });
};

export interface PromptContext {
  /** Everything the reader can see now. The pipeline shortens it to what a prompt needs. */
  cards: SyncRowOf<'card'>['data'][];
  relationships: SyncRowOf<'relationship'>['data'][];
  mysteries: SyncRowOf<'mystery'>['data'][];
  /** Of all books in the series, in reading order. Recaps held back by the spoiler check are left out. */
  recaps: SyncRowOf<'recap'>['data'][];
}

/** The visible knowledge about a book and its series, for prompts. Throws not_found like `changedRows`. */
export const promptContext = (db: Db, ownerId: Id, bookId: Id): PromptContext => {
  const scope = findScope(db, ownerId, bookId);
  const all = <T extends SyncType>(type: T, inScope = scope): EntityMap[T][] =>
    selectChanged(db, ownerId, type, inScope, 0).map((row) => row.data as EntityMap[T]);
  const books = db
    .prepare<[{ ownerId: Id; bookId: Id; seriesId: Id | null }], Id>(
      `SELECT b.id FROM books b WHERE ${activeBookSql('b')} AND (b.id = :bookId OR b.series_id = :seriesId)
       ORDER BY b.series_place`,
    )
    .pluck()
    .all({ ownerId, bookId, seriesId: scope.seriesId });
  const place = new Map(all('chapter').map((chapter) => [chapter.id, chapter.ord]));
  return {
    cards: all('card'),
    relationships: all('relationship'),
    mysteries: all('mystery'),
    recaps: books.flatMap((id) =>
      all('recap', { ...scope, bookId: id })
        .filter((recap) => recap.body !== null)
        .sort((a, b) => (place.get(a.chapterId) ?? 0) - (place.get(b.chapterId) ?? 0)),
    ),
  };
};

/**
 * The stored file behind `/img/<file id>`, or null when no visible picture may show it. Pictures offered in
 * the picker count too: they need all their chapters, like a stored picture.
 */
export const visibleFile = (db: Db, ownerId: Id, fileId: Id): { sha256: string; mime: string } | null => {
  const shows = (picture: string) => `(
    ${picture}.blur_file_id = f.id OR (
      (${picture}.doubtful = 0 OR ${picture}.user_revealed_at IS NOT NULL)
      AND f.id IN (${picture}.thumb_file_id, ${picture}.screen_file_id, ${picture}.original_file_id)
    )
  )`;
  return (
    db
      .prepare<[{ ownerId: Id; fileId: Id }], { sha256: string; mime: string }>(
        `SELECT f.sha256, f.mime FROM files f WHERE f.id = :fileId AND f.owner_id = :ownerId AND (
           EXISTS (
             SELECT 1 FROM images i WHERE i.owner_id = :ownerId AND ${shows('i')} AND ${visibleImageSql('i')}
           )
           OR EXISTS (
             SELECT 1 FROM books b WHERE b.owner_id = :ownerId AND b.spine_file_id = f.id AND b.deleted_at IS NULL
           )
           OR EXISTS (
             SELECT 1 FROM picture_candidates c WHERE c.owner_id = :ownerId AND ${shows('c')}
               AND json_array_length(c.chapter_ids) > 0
               AND NOT EXISTS (
                 SELECT 1 FROM json_each(c.chapter_ids) needed WHERE NOT EXISTS (
                   SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = needed.value
                 )
               )
           )
         )`,
      )
      .get({ ownerId, fileId }) ?? null
  );
};
