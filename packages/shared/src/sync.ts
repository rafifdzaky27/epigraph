import { z } from 'zod';
import {
  Book,
  Card,
  Chapter,
  Image,
  Mystery,
  Note,
  Question,
  ReadingPosition,
  Recap,
  Relationship,
  Series,
  Settings,
} from './entities';
import { Id } from './ids';
import { Bookmark, ReadingPlace } from './reader';
import { ServerStatus } from './status';

/** Sent with every sync, so that Library and Settings work without an open book. */
export const LIBRARY_TYPES = ['settings', 'series', 'book'] as const;

/**
 * Sent only for the requested book. Cards, relationships and mysteries belong to its whole series, so the
 * images they use and the chapters of the other books in the series are included. Recaps, questions, notes
 * and positions are those of the requested book.
 */
export const BOOK_TYPES = [
  'chapter',
  'recap',
  'card',
  'relationship',
  'mystery',
  'question',
  'note',
  'image',
  'position',
  'place',
  'bookmark',
] as const;

export const SYNC_TYPES = [...LIBRARY_TYPES, ...BOOK_TYPES] as const;
export const SyncType = z.enum(SYNC_TYPES);
export type SyncType = z.infer<typeof SyncType>;
export type LibraryType = (typeof LIBRARY_TYPES)[number];
export type BookType = (typeof BOOK_TYPES)[number];

/**
 * Which types a device knows. An app that is open during an update refuses the whole answer when it holds a type
 * that it does not know, so it says its shape and newer types are left out. Raise it with every new type.
 */
export const SYNC_SHAPE = 2;
/** The shape that brought each type. The others were there from the start. */
export const SHAPE_OF_TYPE: Partial<Record<SyncType, number>> = { place: 2, bookmark: 2 };

export const ENTITY_SCHEMAS = {
  settings: Settings,
  series: Series,
  book: Book,
  chapter: Chapter,
  recap: Recap,
  card: Card,
  relationship: Relationship,
  mystery: Mystery,
  question: Question,
  note: Note,
  image: Image,
  position: ReadingPosition,
  place: ReadingPlace,
  bookmark: Bookmark,
} as const satisfies Record<SyncType, z.ZodType>;

export type EntityMap = { [T in SyncType]: z.infer<(typeof ENTITY_SCHEMAS)[T]> };

export const Rev = z.int().min(0);
export type Rev = z.infer<typeof Rev>;

const upsert = <T extends SyncType, S extends z.ZodType>(type: T, data: S) =>
  z.object({ type: z.literal(type), id: Id, rev: Rev, data });

export const SyncRow = z.discriminatedUnion('type', [
  upsert('settings', Settings),
  upsert('series', Series),
  upsert('book', Book),
  upsert('chapter', Chapter),
  upsert('recap', Recap),
  upsert('card', Card),
  upsert('relationship', Relationship),
  upsert('mystery', Mystery),
  upsert('question', Question),
  upsert('note', Note),
  upsert('image', Image),
  upsert('position', ReadingPosition),
  upsert('place', ReadingPlace),
  upsert('bookmark', Bookmark),
]);
export type SyncRow = z.infer<typeof SyncRow>;

/** The upsert of one type, for example `SyncRowOf<'card'>`. */
export type SyncRowOf<T extends SyncType> = Extract<SyncRow, { type: T }>;

export const SyncQuery = z.object({
  /** Leave out to sync the library only. */
  book: Id.optional(),
  /** The `rev` of the last sync with the same `book`. 0 asks for everything. */
  since: z.coerce.number().int().min(0).default(0),
  /** See `SYNC_SHAPE`. The first released apps do not say it. */
  shape: z.coerce.number().int().min(1).default(1),
});
export type SyncQuery = z.infer<typeof SyncQuery>;

export const SyncResponse = z.object({
  /** The book this answer covers. Null for the library only. */
  bookId: Id.nullable(),
  rev: Rev,
  upserts: z.array(SyncRow),
  /**
   * All ids that exist for the reader, by type. The device deletes every stored id of the listed types
   * that is missing here. Types that are not listed stay untouched: without a book only
   * `LIBRARY_TYPES` are listed. Null when `rev` equals `since`, which means that nothing changed.
   */
  visible: z.partialRecord(SyncType, z.array(Id)).nullable(),
  status: ServerStatus,
});
export type SyncResponse = z.infer<typeof SyncResponse>;
