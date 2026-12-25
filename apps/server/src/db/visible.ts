import type { ChapterKind, Id, Rev, SyncRow, SyncRowOf, SyncType } from '@epigraph/shared';
import { notImplemented } from '../http/not-implemented';
import type { Db } from './index';

/**
 * The only module that selects derived content for a response or a prompt.
 *
 * A derived row is visible when it has at least one row in `deps` and every chapter there is in `reads`.
 * Rows written by the reader (origin 'user', notes, theories) and images with `always_visible` need no deps.
 * Every function takes the owner first and filters by it.
 */

/** Tables with derived rows, as named in `deps.entity`. */
export type DepEntity =
  | 'recap'
  | 'card_name'
  | 'card_fact'
  | 'card_summary'
  | 'relationship'
  | 'mystery'
  | 'clue'
  | 'mystery_answer'
  | 'question'
  | 'image';

/** SQL condition that is true when the row is visible. `idColumn` is code, never input. */
export const visibleSql = (entity: DepEntity, idColumn: string): string => `(
  EXISTS (SELECT 1 FROM deps d WHERE d.entity = '${entity}' AND d.entity_id = ${idColumn})
  AND NOT EXISTS (
    SELECT 1 FROM deps d
    WHERE d.entity = '${entity}' AND d.entity_id = ${idColumn}
      AND NOT EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = d.chapter_id)
  )
)`;

/** Replaces the dependencies of one row. */
export const setDeps = (_db: Db, _entity: DepEntity, _entityId: Id, _chapterIds: Iterable<Id>): void =>
  notImplemented('db/visible setDeps');

/** Rows changed after `since`, as a device may see them. Without a book only the library types. */
export const changedRows = (_db: Db, _ownerId: Id, _scope: { bookId: Id | null; since: Rev }): SyncRow[] =>
  notImplemented('db/visible changedRows');

/** Every id the owner may see, by type. Lists each type of the scope, also when it is empty. */
export const visibleIds = (_db: Db, _ownerId: Id, _bookId: Id | null): Partial<Record<SyncType, Id[]>> =>
  notImplemented('db/visible visibleIds');

/** One row as a device sees it, or null when it does not exist or is not visible. */
export const visibleRow = <T extends SyncType>(
  _db: Db,
  _ownerId: Id,
  _type: T,
  _id: Id,
): SyncRowOf<T> | null => notImplemented('db/visible visibleRow');

/**
 * Gives `rev` to every row whose look depends on these chapters: the chapters and their book, rows with a
 * dependency on them, and the cards and mysteries that contain such rows. Call it after ticks change.
 */
export const touchChapterDependents = (_db: Db, _ownerId: Id, _chapterIds: Id[], _rev: Rev): void =>
  notImplemented('db/visible touchChapterDependents');

export interface VisibleChapter {
  id: Id;
  bookId: Id;
  ord: number;
  kind: ChapterKind;
  number: number | null;
  title: string | null;
  /** Position of the book in the series. Null for the requested book itself. */
  seriesNumber: number | null;
  text: string;
}

/** Text of ticked chapters only. An unticked id in `chapterIds` throws chapter_not_read. */
export const readChapterTexts = (_db: Db, _ownerId: Id, _chapterIds: Id[]): VisibleChapter[] =>
  notImplemented('db/visible readChapterTexts');

export interface Passage {
  chapterId: Id;
  text: string;
  /** Higher is better. */
  score: number;
}

/** Full text search in the ticked chapters of a book and of the earlier books of its series. */
export const searchPassages = (
  _db: Db,
  _ownerId: Id,
  _bookId: Id,
  _query: string,
  _limit: number,
): Passage[] => notImplemented('db/visible searchPassages');

export interface PromptContext {
  /** Everything the reader can see now. The pipeline shortens it to what a prompt needs. */
  cards: SyncRowOf<'card'>['data'][];
  relationships: SyncRowOf<'relationship'>['data'][];
  mysteries: SyncRowOf<'mystery'>['data'][];
  recaps: SyncRowOf<'recap'>['data'][];
}

/** The visible knowledge about a book and its series, for prompts. */
export const promptContext = (_db: Db, _ownerId: Id, _bookId: Id): PromptContext =>
  notImplemented('db/visible promptContext');

/** The stored file behind `/img/<file id>`, or null when no visible picture may show it. */
export const visibleFile = (_db: Db, _ownerId: Id, _fileId: Id): { sha256: string; mime: string } | null =>
  notImplemented('db/visible visibleFile');
