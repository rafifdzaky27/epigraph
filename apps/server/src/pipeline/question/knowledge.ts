import {
  type Card,
  type ChapterKind,
  chapterKey,
  chapterLabel,
  type Id,
  type Mystery,
  type Relationship,
  scopeLabel,
} from '@epigraph/shared';
import type { Db } from '../../db/index';
import { promptContext, readChapterTexts, visibleIds, visibleRow } from '../../db/visible';
import { withOnly } from '../context';

/** A ticked chapter that an answer may use. */
export interface ScopeChapter {
  id: Id;
  /** Name in prompts, for example "ch-7". */
  key: string;
  label: string;
  text: string;
}

export interface KnownPicture {
  id: Id;
  /** Already checked against the read chapters. Used as the caption, so no caption needs a check. */
  description: string;
  cardId: Id | null;
  deps: Id[];
}

/** Everything an answer may be made from. Only ticked chapters of this book and of earlier ones. */
export interface Knowledge {
  /** In reading order, earlier books of the series first. Never empty. */
  chapters: ScopeChapter[];
  /** The last read chapter of the book itself. */
  asOf: ScopeChapter;
  /** True when a chapter before it is not ticked. */
  skipped: boolean;
  scope: string;
  cards: Card[];
  relationships: Relationship[];
  mysteries: Mystery[];
  recaps: { chapterId: Id; summary: string }[];
  pictures: KnownPicture[];
}

interface ChapterRow {
  id: Id;
  ord: number;
  kind: ChapterKind;
  number: number | null;
  series_number: number | null;
  current: 0 | 1;
  read: 0 | 1;
}

const chapterRows = (db: Db, ownerId: Id, bookId: Id): ChapterRow[] =>
  db
    .prepare<{ ownerId: Id; bookId: Id }, ChapterRow>(
      `SELECT c.id, c.ord, c.kind, c.number, b.series_number, b.id = asked.id AS current,
         EXISTS (SELECT 1 FROM reads r WHERE r.owner_id = :ownerId AND r.chapter_id = c.id) AS read
       FROM books asked
       JOIN books b ON b.id = asked.id
         OR (b.series_id = asked.series_id AND b.series_number < asked.series_number)
       JOIN chapters c ON c.book_id = b.id
       WHERE asked.id = :bookId AND asked.owner_id = :ownerId AND b.owner_id = :ownerId
         AND b.state = 'active' AND b.deleted_at IS NULL AND c.included = 1
       ORDER BY current, b.series_number, c.ord`,
    )
    .all({ ownerId, bookId });

const ofBook = (rows: ChapterRow[]) =>
  rows.filter((row) => row.current).map((row) => ({ ...row, read: row.read === 1 }));

/** For example "Prologue to Chapter 46". Null when no chapter of this book is ticked. */
export const questionScope = (db: Db, ownerId: Id, bookId: Id): string | null =>
  scopeLabel(ofBook(chapterRows(db, ownerId, bookId)));

/** Null when no chapter of this book is ticked. */
export const loadKnowledge = (db: Db, ownerId: Id, bookId: Id): Knowledge | null => {
  const rows = chapterRows(db, ownerId, bookId);
  const scope = scopeLabel(ofBook(rows));
  const read = rows.filter((row) => row.read);
  const texts = new Map(
    readChapterTexts(
      db,
      ownerId,
      read.map((row) => row.id),
    ).map((chapter) => [chapter.id, chapter.text]),
  );
  const chapters = read.map(
    (row): ScopeChapter => ({
      id: row.id,
      key: row.current ? chapterKey(row.ord) : chapterKey(row.ord, row.series_number ?? 1),
      label: row.current ? chapterLabel(row) : `Book ${row.series_number}, ${chapterLabel(row)}`,
      text: texts.get(row.id) ?? '',
    }),
  );
  const asOf = chapters.at(-1);
  if (!asOf || scope === null) return null;

  // Cards belong to the whole series, so a later book could speak through them. Its ticks do not count here.
  const { cards, relationships, mysteries, recaps, images } = withOnly(
    db,
    ownerId,
    chapters.map((chapter) => chapter.id),
    () => ({
      ...promptContext(db, ownerId, bookId),
      images: (visibleIds(db, ownerId, bookId).image ?? [])
        .map((id) => visibleRow(db, ownerId, 'image', id)?.data)
        .filter((image) => image !== undefined),
    }),
  );
  return {
    chapters,
    asOf,
    skipped: rows
      .slice(
        0,
        rows.findIndex((row) => row.id === asOf.id),
      )
      .some((row) => !row.read),
    scope,
    cards,
    relationships,
    mysteries,
    recaps: recaps.flatMap(({ chapterId, body }) => (body ? [{ chapterId, summary: body.summary }] : [])),
    // A cover has no chapter and explains nothing. A blurred picture would interrupt the answer.
    pictures: images.flatMap(({ id, blurOnly, description, deps }) =>
      blurOnly || !description || deps.length === 0
        ? []
        : [
            {
              id,
              description,
              deps,
              cardId: cards.find((c) => c.images.some((i) => i.imageId === id))?.id ?? null,
            },
          ],
    ),
  };
};
