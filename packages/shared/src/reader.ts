import { z } from 'zod';
import { Id, Timestamp } from './ids';

/** The text of a book as the reader sees it, and where they are in it. */

/** Raise it when the same file gives other pieces or pictures. Devices then load the text again. */
export const TEXT_VERSION = 1;

export const TEXT_STYLES = ['italic', 'bold', 'caps', 'super', 'sub'] as const;
export const TextStyle = z.enum(TEXT_STYLES);
export type TextStyle = z.infer<typeof TextStyle>;

const Flag = z.literal(true).optional();

/** One piece of a page. What is usual is left out, because a book has thousands of them. */
export const BookPiece = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string().min(1),
    /** Start, end and style. Offsets are UTF-16 code units, and different styles may overlap. */
    styles: z.array(z.tuple([z.int().min(0), z.int().min(1), TextStyle])).optional(),
    align: z.enum(['center', 'end']).optional(),
    heading: Flag,
    /** Set further in, such as a letter. */
    inset: Flag,
    /** Empty space above it. */
    gap: Flag,
    /** The first line starts at the margin. */
    flush: Flag,
  }),
  /** Stars or a line between two scenes. */
  z.object({ type: z.literal('break') }),
  z.object({
    type: z.literal('picture'),
    /** Its number in the book, for `bookPictureUrl`. */
    file: z.int().min(0),
    alt: z.string().nullable(),
    width: z.int().min(1),
    height: z.int().min(1),
  }),
]);
export type BookPiece = z.infer<typeof BookPiece>;

export const ChapterPages = z.object({
  chapterId: Id,
  /** The chapter row on the device hides the title until the chapter is ticked. On its own page it shows. */
  title: z.string().nullable(),
  subtitles: z.array(z.string()),
  /** Set on the first chapter of a part. */
  part: z.object({ number: z.int(), title: z.string().nullable() }).nullable(),
  pieces: z.array(BookPiece),
});
export type ChapterPages = z.infer<typeof ChapterPages>;

export const BookText = z.object({
  bookId: Id,
  version: z.int(),
  /** The chapters of the story, in reading order. */
  chapters: z.array(ChapterPages),
});
export type BookText = z.infer<typeof BookText>;

/** Counts the characters of the text pieces before a place. It stays the same when pictures or breaks change. */
export const Offset = z.int().min(0);

/** Where the reader stopped, on whichever device that was last. One per book, under the id of the book. */
export const ReadingPlace = z.object({
  id: Id,
  bookId: Id,
  chapterId: Id,
  offset: Offset,
  /** Progress through the whole book, 0 to 1. */
  share: z.number().min(0).max(1),
  deviceId: Id,
  /** "iPad" */
  deviceName: z.string().max(60),
  at: Timestamp,
});
export type ReadingPlace = z.infer<typeof ReadingPlace>;

/** What a device remembers itself about the page that it showed last. */
export const LocalPlace = ReadingPlace.pick({ chapterId: true, offset: true, share: true, at: true }).extend({
  /** Page of the book as this screen shows it. */
  page: z.number().int().positive().optional(),
});
export type LocalPlace = z.infer<typeof LocalPlace>;

export const Bookmark = z.object({
  id: Id,
  bookId: Id,
  chapterId: Id,
  offset: Offset,
  /** The words at the top of the page. */
  text: z.string().max(300),
  createdAt: Timestamp,
});
export type Bookmark = z.infer<typeof Bookmark>;

/** How many characters of text a chapter has, as `Offset` counts them. */
export const lengthOf = (pieces: readonly BookPiece[]): number =>
  pieces.reduce((sum, piece) => sum + (piece.type === 'text' ? piece.text.length : 0), 0);
