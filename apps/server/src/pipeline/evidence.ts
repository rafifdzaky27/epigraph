import {
  type AiQuote,
  chapterKey,
  createQuoteFinder,
  type Id,
  normalizeText,
  type QuoteMatch,
  type Source,
} from '@epigraph/shared';
import type { Db } from '../db/index';
import { readChapterTexts, type VisibleChapter } from '../db/visible';

/** Shorter quotes match almost any text, so they prove nothing. */
const MIN_QUOTE_WORDS = 3;
const MAX_QUOTE_LENGTH = 400;

/** What the reader had read when they finished this chapter: earlier ticked chapters and the chapter itself. */
export interface ReadScope {
  ownerId: Id;
  bookId: Id;
  seriesId: Id | null;
  chapterId: Id;
  /** The key of the chapter itself. */
  key: string;
  /** Every chapter of the scope by the key that prompts use, in reading order. */
  chapters: ReadonlyMap<string, Id>;
  /** True when a chapter before this one is not ticked. */
  skipped: boolean;
}

export const areTicked = (db: Db, ownerId: Id, chapterIds: Id[]): boolean => {
  const wanted = new Set(chapterIds);
  const found = db
    .prepare<[Id, string], number>(
      'SELECT count(*) FROM reads WHERE owner_id = ? AND chapter_id IN (SELECT value FROM json_each(?))',
    )
    .pluck()
    .get(ownerId, JSON.stringify([...wanted]));
  return found === wanted.size;
};

/** The chapter of the book that the reader has come to. */
export const lastTicked = (db: Db, ownerId: Id, bookId: Id): Id | undefined =>
  db
    .prepare<[Id, Id], Id>(
      `SELECT c.id FROM chapters c JOIN reads r ON r.chapter_id = c.id AND r.owner_id = c.owner_id
       WHERE c.owner_id = ? AND c.book_id = ? AND c.included = 1 ORDER BY c.ord DESC LIMIT 1`,
    )
    .pluck()
    .get(ownerId, bookId);

interface ScopeRow {
  id: Id;
  ord: number;
  bookId: Id;
  seriesId: Id | null;
  seriesNumber: number | null;
  current: 0 | 1;
  ticked: 0 | 1;
}

/** Null when the chapter does not exist or is not ticked. */
export const readScope = (db: Db, ownerId: Id, chapterId: Id): ReadScope | null => {
  const all = db
    .prepare<{ ownerId: Id; chapterId: Id }, ScopeRow>(
      `SELECT c.id, c.ord, b.id AS bookId, b.series_id AS seriesId, b.series_place AS seriesNumber,
              b.id = here.book_id AS current,
              EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = c.id) AS ticked
       FROM (SELECT c0.ord, c0.book_id, b0.series_id, b0.series_place
             FROM chapters c0 JOIN books b0 ON b0.id = c0.book_id
             WHERE c0.id = :chapterId AND c0.owner_id = :ownerId AND b0.deleted_at IS NULL) here
       JOIN books b ON b.owner_id = :ownerId AND b.deleted_at IS NULL
        AND (b.id = here.book_id OR (b.series_id = here.series_id AND b.series_place < here.series_place))
       JOIN chapters c ON c.book_id = b.id AND c.included = 1 AND (b.id <> here.book_id OR c.ord <= here.ord)
       ORDER BY b.id = here.book_id, b.series_place, c.ord`,
    )
    .all({ ownerId, chapterId });
  const rows = all.filter((row) => row.ticked === 1);
  const here = rows.find((row) => row.id === chapterId);
  if (!here) return null;
  return {
    ownerId,
    bookId: here.bookId,
    seriesId: here.seriesId,
    chapterId,
    key: chapterKey(here.ord),
    chapters: new Map(
      rows.map((row) => [chapterKey(row.ord, row.current ? undefined : (row.seriesNumber ?? 0)), row.id]),
    ),
    skipped: rows.length < all.length,
  };
};

export interface Evidence {
  /** The chapter the recap is about. */
  chapter: VisibleChapter;
  /** The checked source of a quote, in the words of the book, or null when no read chapter contains it. */
  source: (quote: AiQuote) => Source | null;
  /** The same check for a prompt or an output: the right chapter key and the words of the book. */
  checked: (quote: AiQuote) => AiQuote | null;
  /** A quote from the chapter itself, in the words of the book. */
  here: (quote: string) => string | null;
  /** All chapters of the scope with their texts, in reading order. */
  chapters: () => VisibleChapter[];
}

/** Looks quotes up in ticked chapters only. Reads each chapter once, when it is first needed. */
export const createEvidence = (db: Db, scope: ReadScope): Evidence => {
  const read = (id: Id) => {
    const chapter = readChapterTexts(db, scope.ownerId, [id], scope.bookId)[0];
    if (!chapter) throw new Error('A ticked chapter has no text');
    return chapter;
  };
  const chapter = read(scope.chapterId);
  const finders = new Map<Id, (quote: string) => QuoteMatch | null>([
    [scope.chapterId, createQuoteFinder(chapter.text)],
  ]);
  const find = (id: Id, quote: string): string | null => {
    if (normalizeText(quote).split(' ').length < MIN_QUOTE_WORDS) return null;
    let finder = finders.get(id);
    if (!finder) {
      finder = createQuoteFinder(read(id).text);
      finders.set(id, finder);
    }
    const text = finder(quote)?.text ?? null;
    return text !== null && text.length <= MAX_QUOTE_LENGTH ? text : null;
  };
  const here = (quote: string) => find(scope.chapterId, quote);
  const checked = ({ chapter: key, quote }: AiQuote): AiQuote | null => {
    const id = scope.chapters.get(key.trim());
    const text = id === undefined ? null : find(id, quote);
    if (text !== null) return { chapter: key.trim(), quote: text };
    // Models sometimes name the wrong chapter for words of the new one.
    const own = here(quote);
    return own === null ? null : { chapter: scope.key, quote: own };
  };
  return {
    chapter,
    here,
    checked,
    chapters: () => readChapterTexts(db, scope.ownerId, [...scope.chapters.values()], scope.bookId),
    source: (quote) => {
      const found = checked(quote);
      const chapterId = found && scope.chapters.get(found.chapter);
      return found && chapterId ? { chapterId, quote: found.quote } : null;
    },
  };
};
