import { z } from 'zod';
import { AnswerBody, RecapBody, Source } from './content';
import {
  CardKind,
  ChapterKind,
  ImageOrigin,
  MysteryStatus,
  NoteTarget,
  Origin,
  PICTURE_FAULTS,
  PICTURES_SHOWN,
  PictureFault,
  RelationshipType,
} from './enums';
import { ErrorCode } from './errors';
import { Id, SeriesPlace, Timestamp } from './ids';

/**
 * Rows exactly as a device receives and stores them. The server builds them from visible data only.
 *
 * `deps` lists the chapters a row was made from. All of them are ticked at the time of the sync. The
 * device uses it for one thing: hiding the row at once when one of these chapters is unticked, before
 * the server has answered.
 */

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);

/** Page colours taken from a picture. Always dark enough for light text on `background`. */
export const Palette = z.object({
  background: Hex,
  glow: Hex,
  accent: Hex,
});
export type Palette = z.infer<typeof Palette>;

export const BACKDROP_MAX_LENGTH = 4096;
export const Backdrop = z
  .string()
  .max(BACKDROP_MAX_LENGTH)
  .regex(/^data:image\/(webp|jpeg|png);base64,/);

/**
 * File ids of one picture, for `/img/<file id>`. A picture that may be a spoiler has only `blur`: the ids of
 * the clear copies are not sent, and the server refuses them until the reader confirms.
 */
export const ImageFiles = z.object({
  blur: Id,
  thumb: Id.nullable(),
  screen: Id.nullable(),
  original: Id.nullable(),
});
export type ImageFiles = z.infer<typeof ImageFiles>;

export const Settings = z.object({
  id: Id,
  /** Show titles of chapters and parts that are not read yet. */
  showUnreadTitles: z.boolean(),
  /** Which pictures the screens show. A copy on a device from before this setting has none, which means all. */
  pictures: z.enum(PICTURES_SHOWN),
});
export type Settings = z.infer<typeof Settings>;

export const Series = z.object({
  id: Id,
  name: z.string().min(1).max(200),
});
export type Series = z.infer<typeof Series>;

/** Enough to show a picture without its image row, because Library lists books whose images are not synced. */
export const BookPicture = z.object({
  imageId: Id,
  files: ImageFiles,
  width: z.int().min(1),
  height: z.int().min(1),
});
export type BookPicture = z.infer<typeof BookPicture>;

/** A photo of the real spine, for the shelf. All sizes are the same file. */
export const BookSpine = BookPicture.omit({ imageId: true });
export type BookSpine = z.infer<typeof BookSpine>;

/** What happened in a book, for a reader who begins a later one of its series. */
export const StoryBody = z.object({
  /** The last chapter it knows, for example "Chapter 46". */
  upTo: z.string().min(1),
  /** In the order of the story. */
  parts: z.array(z.object({ title: z.string().min(1), text: z.string().min(1) })).min(1),
  /** Who matters most, and where they are now. */
  people: z.array(z.object({ cardId: Id, text: z.string().min(1) })),
});
export type StoryBody = z.infer<typeof StoryBody>;

export const BookStory = StoryBody.extend({
  /** `recaps`: the summaries of the last chapters, until the AI has written the whole story. */
  writtenBy: z.enum(['ai', 'recaps']),
  deps: z.array(Id).min(1),
});
export type BookStory = z.infer<typeof BookStory>;

export const Book = z.object({
  id: Id,
  seriesId: Id.nullable(),
  /** Null for a book without a series. */
  seriesNumber: SeriesPlace.nullable(),
  title: z.string().min(1),
  author: z.string().nullable(),
  cover: BookPicture.nullable(),
  /** Null when no photo of it was found. Missing in a copy from before there were any. */
  spine: BookSpine.nullable().optional(),
  /** Chosen with `Change picture`. Null while its chapter is unticked, and then the cover is used. */
  hero: BookPicture.nullable(),
  /** Colours of the hero picture, or of the cover. Null means the default palette. */
  palette: Palette.nullable(),
  /** The same picture, tiny and blurred, as the page background. Stored here so it never loads late. */
  backdrop: Backdrop.nullable(),
  chaptersTotal: z.int().min(0),
  chaptersRead: z.int().min(0),
  /** The last read chapter in reading order. Null when nothing is read. */
  furthestChapterId: Id.nullable(),
  /** Null without a later book in the series, and while one of its chapters is unticked. */
  story: BookStory.nullable(),
  addedAt: Timestamp,
});
export type Book = z.infer<typeof Book>;

export const RecapState = z.enum(['none', 'queued', 'running', 'ready', 'failed', 'held']);
export type RecapState = z.infer<typeof RecapState>;

export const Chapter = z.object({
  id: Id,
  bookId: Id,
  /** Reading order inside the book, starting at 0. Gaps are possible. */
  ord: z.int().min(0),
  kind: ChapterKind,
  /** The number printed in the book. Null for a prologue and for unnumbered sections. */
  number: z.int().min(0).nullable(),
  /** Null while the title is hidden or when the chapter has none. `titleHidden` tells which. */
  title: z.string().nullable(),
  titleHidden: z.boolean(),
  /** 1 for Part One. Null outside of parts. */
  part: z.int().min(1).nullable(),
  partTitle: z.string().nullable(),
  partTitleHidden: z.boolean(),
  read: z.boolean(),
  readAt: Timestamp.nullable(),
  /** `none` for unread chapters. */
  recapState: RecapState,
  recapError: ErrorCode.nullable(),
  /** For `Try again` on a failed recap. */
  recapJobId: Id.nullable(),
});
export type Chapter = z.infer<typeof Chapter>;

export const Recap = z.object({
  id: Id,
  bookId: Id,
  chapterId: Id,
  deps: z.array(Id).min(1),
  /** Null while the spoiler check holds the recap back. The reader can ask for it with `held.reveal`. */
  body: RecapBody.nullable(),
  picturesState: z.enum(['searching', 'done']),
  createdAt: Timestamp,
});
export type Recap = z.infer<typeof Recap>;

export const CardFact = z.object({
  id: Id,
  chapterId: Id,
  deps: z.array(Id).min(1),
  text: z.string().min(1),
  quote: z.string().nullable(),
  addedAt: Timestamp,
});
export type CardFact = z.infer<typeof CardFact>;

export const CardImage = z.object({
  imageId: Id,
  /** `reference` pictures were used to generate another picture of this card. */
  role: z.enum(['gallery', 'reference']),
});
export type CardImage = z.infer<typeof CardImage>;

export const Card = z.object({
  id: Id,
  seriesId: Id.nullable(),
  bookId: Id.nullable(),
  kind: CardKind,
  /** The reader's name for the card, or else the newest visible name from the book. */
  name: z.string().min(1),
  aliases: z.array(z.string().min(1)),
  /** The reader's text, or else the newest visible summary. */
  summary: z.string(),
  /** Which of the three fields above hold the reader's own text. */
  edited: z.object({ name: z.boolean(), aliases: z.boolean(), summary: z.boolean() }),
  /**
   * The chapters behind the same three fields, used like `deps`. They can be chapters that no fact of the
   * card comes from. Text of the reader needs the chapters of the book text that it holds or was made from.
   */
  textDeps: z
    .object({ name: z.array(Id), aliases: z.array(Id), summary: z.array(Id) })
    .default(() => ({ name: [], aliases: [], summary: [] })),
  heroImageId: Id.nullable(),
  images: z.array(CardImage),
  /** In reading order. Never empty. */
  facts: z.array(CardFact).min(1),
  /** The chapter of the newest fact in reading order. */
  latestChapterId: Id,
  updatedAt: Timestamp,
  /** `updatedAt` later than `seenAt` means "updated". */
  seenAt: Timestamp.nullable(),
});
export type Card = z.infer<typeof Card>;

export const Relationship = z.object({
  id: Id,
  seriesId: Id.nullable(),
  bookId: Id.nullable(),
  fromCardId: Id,
  toCardId: Id,
  type: RelationshipType,
  /** Shown on the line, for example "brother" or "serves". Read from `from` to `to`. */
  label: z.string().min(1).max(60),
  chapterId: Id,
  quote: z.string().nullable(),
  deps: z.array(Id).min(1),
});
export type Relationship = z.infer<typeof Relationship>;

export const Clue = z.object({
  id: Id,
  chapterId: Id,
  /** Empty for clues written by the reader. Those stay visible when their chapter is unticked. */
  deps: z.array(Id),
  text: z.string().min(1),
  quote: z.string().nullable(),
  origin: Origin,
  addedAt: Timestamp,
});
export type Clue = z.infer<typeof Clue>;

export const MysteryAnswer = z.object({
  id: Id,
  text: z.string().min(1),
  sources: z.array(Source).min(1),
  deps: z.array(Id).min(1),
  state: z.enum(['proposed', 'accepted']),
  addedAt: Timestamp,
});
export type MysteryAnswer = z.infer<typeof MysteryAnswer>;

export const Mystery = z.object({
  id: Id,
  seriesId: Id.nullable(),
  bookId: Id.nullable(),
  question: z.string().min(1),
  origin: Origin,
  /** Empty for mysteries written by the reader. */
  deps: z.array(Id),
  /** Solved when the reader said so, or when a visible answer was accepted. */
  status: MysteryStatus,
  /** What the reader set by hand. It wins over accepted answers. */
  statusSetByReader: MysteryStatus.nullable(),
  /** The answer the reader typed when marking it solved. */
  readerAnswer: z.string().nullable(),
  theory: z.string().nullable(),
  cardIds: z.array(Id),
  /** In reading order. */
  clues: z.array(Clue),
  /** Visible proposed or accepted answers, newest first. A proposal shows "This may be solved. Review?". */
  answers: z.array(MysteryAnswer),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** A clue with `addedAt` later than `seenAt` is new. */
  seenAt: Timestamp.nullable(),
});
export type Mystery = z.infer<typeof Mystery>;

export const QuestionState = z.enum(['queued', 'running', 'done', 'failed', 'held', 'hidden']);
export type QuestionState = z.infer<typeof QuestionState>;

export const Question = z.object({
  id: Id,
  bookId: Id,
  text: z.string().min(1).max(1000),
  /**
   * `held`: the spoiler check stopped the answer and `held.reveal` asks for it.
   * `hidden`: the answer uses a chapter that is no longer ticked. It returns with the tick.
   */
  state: QuestionState,
  /** Present only when `state` is `done`. */
  answer: AnswerBody.nullable(),
  deps: z.array(Id),
  /** What the answer was allowed to use, from `scopeLabel`. */
  scope: z.string(),
  /** The mystery this question was saved as, or an existing one that asks the same. */
  mysteryId: Id.nullable(),
  error: ErrorCode.nullable(),
  /** When a paused question continues. */
  resumesAt: Timestamp.nullable(),
  jobId: Id.nullable(),
  askedAt: Timestamp,
});
export type Question = z.infer<typeof Question>;

export const Note = z.object({
  id: Id,
  bookId: Id,
  targetType: NoteTarget,
  /** The target may be missing on the device. Then the note is shown without the target's name. */
  targetId: Id,
  text: z.string().min(1),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Note = z.infer<typeof Note>;

export const PictureTarget = z.discriminatedUnion('type', [
  z.object({ type: z.literal('card'), cardId: Id }),
  z.object({ type: z.literal('book'), bookId: Id }),
  /** Replaces one picture in a recap. */
  z.object({ type: z.literal('recap_block'), recapId: Id, blockId: Id }),
]);
export type PictureTarget = z.infer<typeof PictureTarget>;

/** Why the reader dislikes a picture. */
export const PictureComplaint = z.object({
  faults: z.array(PictureFault).max(PICTURE_FAULTS.length),
  note: z.string().trim().min(1).max(500).nullable(),
});
export type PictureComplaint = z.infer<typeof PictureComplaint>;

export const PictureRating = PictureComplaint.extend({
  /** A liked picture stays, also when the app could find or draw another one. */
  liked: z.boolean(),
  /** How far the picture is that was asked for in its place. Null when none was, or when one was chosen. */
  redraw: z.enum(['drawing', 'ready', 'failed']).nullable(),
});
export type PictureRating = z.infer<typeof PictureRating>;

export const Image = z.object({
  id: Id,
  bookId: Id,
  origin: ImageOrigin,
  /** True while only the blurred copy may be shown. `held.reveal` asks for the clear one. */
  blurOnly: z.boolean(),
  files: ImageFiles,
  /** Empty for the cover and for pictures the reader pasted. */
  deps: z.array(Id),
  /** For pictures from the book: the chapter that unlocks them. */
  chapterId: Id.nullable(),
  /** What it shows. This, the artist and the web address are null while `blurOnly` is true. */
  description: z.string().nullable(),
  artist: z.string().nullable(),
  sourceName: z.string().nullable(),
  sourceUrl: z.url().nullable(),
  width: z.int().min(1),
  height: z.int().min(1),
  palette: Palette.nullable(),
  /** Only for generated pictures. */
  generated: z
    .object({
      referenceImageIds: z.array(Id),
      /** Shows "Very close to the reference". */
      closeToReference: z.boolean(),
      /** Shows "Made from the book text only". */
      textOnly: z.boolean(),
    })
    .nullable(),
  /** What the reader thinks of it. */
  rating: PictureRating.nullable().default(null),
  addedAt: Timestamp,
});
export type Image = z.infer<typeof Image>;

/** The last position another reading app sent for a book. One row per book. */
export const ReadingPosition = z.object({
  id: Id,
  bookId: Id,
  /** The chapter the position lies in. Earlier unread chapters are the suggestion, see `suggestTicks`. */
  chapterId: Id,
  /** Progress through the whole book, 0 to 1. */
  percentage: z.number().min(0).max(1),
  device: z.string().nullable(),
  at: Timestamp,
  /** True after the reader dismissed the suggestion for this position. */
  dismissed: z.boolean(),
});
export type ReadingPosition = z.infer<typeof ReadingPosition>;
